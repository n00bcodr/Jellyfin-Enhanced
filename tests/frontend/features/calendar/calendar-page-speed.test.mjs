// What the Calendar page asks for: months it knows are shown without asking, and read again behind the page. Counted, not timed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, plain } from '../../helpers/harness.mjs';
import { keptFixture } from '../../helpers/live.mjs';
import { people, scrolling } from '../../helpers/on-screen.mjs';
import { advance } from '../../helpers/runtime/clock.mjs';

const monthOf = path => new URLSearchParams(path.split('?')[1]).get('start').slice(0, 10);
const FEBRUARY = [new Date(2026, 1, 1), new Date(2026, 1, 28, 23, 59, 59, 999)];
function calendar(t, answer, { browser, config = {} } = {}) {
  const calls = [], who = people();
  const h = createHarness({ JE: { ...(browser && { live: { kept: browser } }), currentSettings: {}, pluginConfig: config, t: key => key, toast() {}, session: who.session,
    core: { api: { plugin: async path => { calls.push(path); return structuredClone(await answer(path)); } } } } });
  t.after(() => h.close());
  h.load('arr/calendar/calendar-page-data.js');
  const P = h.JE.internals.calendarPage;
  return { ...h, P, calls, changeUser: who.change, ids: () => Array.from(P.state.events, event => event.id) };
}
const release = (id, day) => ({ events: [{ id, releaseDate: `2026-02-${day}T12:00:00` }], errors: [] });

test('Calendar: a month that was read is shown without asking, and read again behind the page after a minute', async t => {
  let answer = release('a', '10');
  const h = calendar(t, () => answer), [start, end] = FEBRUARY;
  assert.equal(h.P.showRange(start, end), false, 'a month never read is not called empty');
  await h.P.fetchCalendarEvents(start, end, 'missing');
  assert.equal(h.P.showRange(start, end), true);
  await h.P.fetchCalendarEvents(start, end, 'missing'); await h.P.fetchCalendarEvents(start, end, 'stale');
  assert.deepEqual([h.ids(), h.calls.length], [['a'], 1]);

  // A week inside it, from the same answer.
  assert.equal(h.P.showRange(new Date(2026, 1, 1), new Date(2026, 1, 7, 23, 59, 59, 999)), true);
  assert.deepEqual([h.ids(), h.calls.length], [[], 1]);

  await advance(60_000);
  assert.equal(await h.P.fetchCalendarEvents(start, end, 'stale'), false, 'nothing new to draw');
  answer = release('b', '11'); await advance(60_000);
  assert.equal(await h.P.fetchCalendarEvents(start, end, 'stale'), true);
  assert.deepEqual([h.ids(), h.calls.length], [['b'], 3]);
});
test('Calendar: what the user did with the titles of a month comes with them: one question, and none for it when nothing is marked', async t => {
  const h = calendar(t, path => ({ ...release('a', '10'), ...(path.includes('states=true') && { userData: [{ id: 'a', isFavorite: true, isWatched: false }, { id: 'of another month', isFavorite: true }] }) }));
  h.P.state.settings.highlightFavorites = h.P.state.settings.highlightWatchedSeries = false;
  await h.P.fetchCalendarEvents(...FEBRUARY);
  assert.deepEqual([h.calls.length, h.calls[0].includes('states'), h.P.state.userDataMap.size], [1, false, 0]);
  h.P.state.settings.highlightWatchedSeries = true;
  await h.P.fetchCalendarEvents(...FEBRUARY);
  assert.equal(h.calls.length, 2, 'one question for the month and its marks');
  assert.deepEqual(plain([...h.P.state.userDataMap]), [['a', { isFavorite: true, isWatched: false }]]);
});
test('Calendar: a month nobody has on screen may come as it was some hours ago, and is due at once', async t => {
  const h = calendar(t, path => path.includes('last=true') ? { ...release('a', '10'), older: true } : release('b', '11')), [start, end] = FEBRUARY;
  await h.P.fetchCalendarEvents(start, end, 'missing');
  assert.deepEqual([h.ids(), h.P.months.older(start, end)], [['a'], true]);
  assert.equal(await h.P.fetchCalendarEvents(start, end, 'stale'), true);
  assert.deepEqual([h.ids(), h.P.months.older(start, end)], [['b'], false]);
  await h.P.fetchCalendarEvents(start, end); await advance(60_000); await h.P.fetchCalendarEvents(start, end, 'stale');
  h.P.months.readNeighbours(start, end);
  assert.deepEqual(h.calls.map(path => path.includes('last=true')), [true, false, false, false, false, false], 'only the first time somebody waits for it');
});
test('Calendar: a month as it was some hours ago stays when it cannot be read now, and says so', async t => {
  const h = calendar(t, path => { if (path.includes('last=true')) return { ...release('a', '10'), older: true }; throw new TypeError('offline'); }), [start, end] = FEBRUARY;
  await h.P.fetchCalendarEvents(start, end, 'missing');
  h.expectConsoleError('Calendar Page: Failed to fetch calendar events: TypeError: offline');
  assert.equal(await h.P.fetchCalendarEvents(start, end, 'stale'), null);
  assert.deepEqual([h.ids(), h.P.state.error, h.P.state.notUpdated], [['a'], null, 'calendar_load_failed']);
});
test('Calendar: the month of the last visit is there after a reload before anything was asked, and is corrected once', async t => {
  const browser = keptFixture(), [start, end] = FEBRUARY, first = calendar(t, () => release('a', '10'), { browser });
  await first.P.fetchCalendarEvents(start, end, 'missing');
  first.close();

  let answer = release('a', '10');
  const h = calendar(t, () => answer, { browser });
  assert.equal(h.P.showRange(start, end), true);
  assert.deepEqual([h.ids(), h.calls.length], [['a'], 0]);
  assert.equal(await h.P.fetchCalendarEvents(start, end, 'stale'), false, 'the same again: nothing is drawn anew');
  assert.equal(h.P.months.older(start, end), false);
  answer = release('b', '11'); await advance(60_000);
  await h.P.fetchCalendarEvents(start, end, 'stale');
  assert.match(browser.rows.get('calendar 2026-1').text, /"b"/, 'the next page load shows this one');
});
test('Calendar: an answer without the releases of one service is shown as it is, and the next page load has the whole one', async t => {
  let answer = { events: [...release('a', '10').events, ...release('b', '12').events], errors: [] };
  const browser = keptFixture(), h = calendar(t, () => answer, { browser }), [start, end] = FEBRUARY;
  await h.P.fetchCalendarEvents(start, end, 'missing');
  const text = browser.rows.get('calendar 2026-1').text;
  answer = { ...release('b', '12'), errors: [{ source: 'Sonarr', instanceName: 'Shows', reason: 'timeout' }] };
  await advance(60_000); await h.P.fetchCalendarEvents(start, end, 'stale');
  assert.deepEqual([h.ids(), h.P.state.error, h.P.state.notUpdated, browser.rows.get('calendar 2026-1').text], [['b'], 'calendar_sources_failed', null, text]);
});
for (const [what, error, later] of [['a refusal takes', Object.assign(new Error('no'), { status: 403 }), 0], ['after a right or a setting changed, a failure takes', new TypeError('offline'), Infinity]]) {
  test(`Calendar: ${what} the month off the page`, async t => {
    let fails = false;
    const browser = keptFixture(), h = calendar(t, () => { if (fails) throw error; return release('a', '10'); }, { browser }), [start, end] = FEBRUARY;
    await h.P.fetchCalendarEvents(start, end, 'missing');
    await advance(60_000); fails = true; browser.since = later;
    h.expectConsoleError('Calendar Page: Failed to fetch calendar events');
    await h.P.fetchCalendarEvents(start, end, 'stale');
    assert.deepEqual([h.ids(), h.P.state.error, h.P.showRange(start, end)], [[], 'calendar_load_failed', false]);
  });
}
test('Calendar: what the user had requested is known after a reload, and read again behind the page', async t => {
  const browser = keptFixture({ 'calendar requested': ['movie:7'] }), h = calendar(t, () => ({ requests: [{ type: 'movie', tmdbId: 8 }], totalPages: 1 }), { browser, config: { JellyseerrEnabled: true } });
  const refreshed = h.P.refreshRequestData();
  assert.deepEqual([[...h.P.state.requestedItems], h.P.state.requestedLoaded], [['movie:7'], true]);
  await refreshed; await advance(10);
  assert.deepEqual([[...h.P.state.requestedItems], browser.known.last('calendar requested').value], [['movie:8'], ['movie:8']]);
});
test('Calendar: a month read right after a title was added is due again after five seconds, not after a minute', async t => {
  let answer = { ...release('a', '10'), settling: true };
  const h = calendar(t, () => answer), [start, end] = FEBRUARY;
  await h.P.fetchCalendarEvents(start, end, 'missing');
  await h.P.fetchCalendarEvents(start, end, 'stale');
  assert.deepEqual([h.calls.length, h.P.months.settling(start, end)], [1, true]);
  answer = release('b', '11'); await advance(5_000);
  assert.equal(await h.P.fetchCalendarEvents(start, end, 'stale'), true);
  assert.deepEqual([h.ids(), h.P.months.settling(start, end)], [['b'], false]);
  await advance(5_000); await h.P.fetchCalendarEvents(start, end, 'stale');
  assert.equal(h.calls.length, 2, 'the usual minute again');
});
test('Calendar: when the sign-in has ended it says so', async t => {
  const h = calendar(t, () => { throw Object.assign(new Error('refused'), { status: 401 }); }), [start, end] = FEBRUARY;
  h.expectConsoleError('Calendar Page: Failed to fetch calendar events');
  await h.P.fetchCalendarEvents(start, end, 'missing');
  assert.equal(h.P.state.error, 'error_signed_out');
});
test('Calendar: a failed background read keeps the month; one half an hour old is not shown any more', async t => {
  let fails = false;
  const h = calendar(t, () => { if (fails) throw new TypeError('offline'); return release('a', '10'); }), [start, end] = FEBRUARY;
  await h.P.fetchCalendarEvents(start, end, 'missing');
  await advance(60_000); fails = true;
  h.expectConsoleError('Calendar Page: Failed to fetch calendar events: TypeError: offline');
  await h.P.fetchCalendarEvents(start, end, 'stale');
  assert.deepEqual([h.ids(), h.P.state.error], [['a'], null]);
  await advance(30 * 60_000);
  assert.equal(h.P.showRange(start, end), false);
});
test('Calendar: another user gets nothing of what was read before', async t => {
  const h = calendar(t, () => release('a', '10')), [start, end] = FEBRUARY;
  await h.P.fetchCalendarEvents(start, end, 'missing');
  h.changeUser();
  assert.equal(h.P.showRange(start, end), false);
  assert.deepEqual(h.ids(), []);
});
test('Calendar: the months beside the open one are read ahead once, and the arrow joins that read', async t => {
  const h = calendar(t, () => ({ events: [], errors: [] })), [start, end] = FEBRUARY;
  await h.P.fetchCalendarEvents(start, end, 'missing');
  h.P.months.readNeighbours(start, end); h.P.months.readNeighbours(start, end);
  await h.P.fetchCalendarEvents(new Date(2026, 2, 1), new Date(2026, 2, 31, 23, 59, 59, 999), 'missing');
  assert.deepEqual(h.calls.map(monthOf).sort(), [new Date(2026, 0, 1), new Date(2026, 1, 1), new Date(2026, 2, 1)].map(day => day.toISOString().slice(0, 10)));
});
test('Calendar: an episode of the 1st that Shoko answers for both months is in a range over both once', async t => {
  const h = calendar(t, () => ({ events: [{ id: 'episode', source: 'Shoko', releaseDate: '2026-03-01T02:00:00' }], errors: [] }));
  const start = new Date(2026, 1, 23), end = new Date(2026, 2, 8, 23, 59, 59, 999);
  await h.P.fetchCalendarEvents(start, end, 'missing');
  assert.deepEqual([h.ids(), h.calls.length], [['episode'], 2]);
});
test('Calendar: only Try again asks Sonarr and Radarr anew', async t => {
  const h = calendar(t, () => release('a', '10')), [start, end] = FEBRUARY;
  await h.P.fetchCalendarEvents(start, end, 'missing'); await h.P.fetchCalendarEvents(start, end);
  assert.deepEqual(h.calls.map(path => path.includes('anew=true')), [false, true]);
});

test('Calendar: the arrow between the first and the last day has a font family of its own', t => {
  const h = calendar(t, () => ({ events: [], errors: [] }));
  h.JE.core.ui = { injectCss: (id, css) => { const style = h.document.createElement('style'); style.id = id; style.textContent = css; h.document.head.append(style); }, skeletonGridHtml: () => '' }; h.JE.cdn = { selfhst: () => '' };
  for (const file of ['styles', 'render-events']) h.load(`arr/calendar/calendar-page-${file}.js`);
  h.P.injectStyles();
  Object.assign(h.P.state, { viewMode: 'agenda', rangeStart: FEBRUARY[0], rangeEnd: FEBRUARY[1] });
  h.document.body.innerHTML = `<h1 class="je-calendar-title">${h.P.formatRangeLabel()}</h1>`;
  assert.match(h.document.body.textContent, /^calendar_agenda • Feb 1 → Feb 28$/);
  const title = h.document.querySelector('h1'), arrow = [...h.document.querySelectorAll('*')].find(node => node.textContent === '→');
  // Without it the browser looks through every CJK font of Jellyfin's list before it draws the month (features/shared/icons.ts).
  assert.equal(arrow && h.window.getComputedStyle(arrow).fontFamily, 'sans-serif');
  assert.doesNotMatch([...title.childNodes].filter(node => node.nodeType === 3).map(node => node.data).join(''), /→/);
});

/** The page's own drawing, on a month of films; `ids` are the entries on screen by day. */
function drawing(t, more = {}, session = undefined) {
  const h = createHarness({ JE: { session, currentSettings: {}, pluginConfig: {}, t: key => key, toast() {}, escapeHtml: text => String(text ?? ''), cdn: { selfhst: path => `https://icons.test/${path}` },
    helpers: { onNavigate: () => () => {}, onSidebarRebuilt: () => () => {}, isActiveTabContainer: el => el.isConnected },
    core: { api: { plugin: async () => ({ events: [] }) }, ui: { injectCss() {}, skeletonGridHtml: () => '<div class="wait">loading</div>' }, lifecycle: { register: () => ({ track: r => r, untrack() {}, teardown() {}, addListener() {} }) } } } });
  t.after(() => h.close());
  for (const part of ['styles', 'data', 'render-events', 'render-views', 'actions']) h.load(`arr/calendar/calendar-page-${part}.js`);
  const P = h.JE.internals.calendarPage, box = h.document.createElement('div');
  h.document.body.append(box); P.loadSettings();
  Object.assign(P.state, { viewMode: 'month', currentDate: new Date(2026, 1, 10), isLoading: false, ...more });
  P.state.settings.collapseEpisodes = false;
  const days = () => [...box.querySelectorAll('.je-calendar-day:not(.je-calendar-day-placeholder)')].map(day => [...day.querySelectorAll('[data-row]')].map(entry => entry.dataset.eventId));
  return { ...h, P, box, days, entry: id => box.querySelector(`[data-row="${id}"]`), draw: () => P.renderPage(box) };
}
const entry = (id, day, type = 'Series', more = {}) => ({ id, title: `Title ${id}`, type, releaseType: type === 'Series' ? 'Episode' : 'DigitalRelease', source: type === 'Series' ? 'Sonarr' : 'Radarr',
  releaseDate: `2026-02-${day}T12:00:00`, posterUrl: `https://pictures.test/${id}.jpg`, ...more });

test('Calendar: a filter takes entries out and puts them back; what stays keeps its element, picture and focus', t => {
  const h = drawing(t, { events: [entry('a', '03'), entry('b', '03', 'Movie'), entry('c', '05', 'Movie'), entry('d', '09')] });
  h.P.state.settings.displayMode = 'cards'; h.draw();
  assert.deepEqual([h.days()[2], h.days()[4], h.days()[8]], [['a', 'b'], ['c'], ['d']]);
  const kept = ['a', 'd'].map(h.entry), pictures = kept.map(card => card.querySelector('img')), chip = h.box.querySelector(`.je-calendar-legend-item[onclick*="toggleFilter('Episode')"]`);
  chip.focus();
  h.P.state.activeFilters.add('Episode'); h.draw();
  assert.deepEqual(h.days().flat(), ['a', 'd'], 'a day whose entries all went is empty');
  assert.deepEqual(['a', 'd'].map(h.entry), kept);
  assert.deepEqual(kept.map(card => card.querySelector('img')), pictures);
  assert.equal(h.document.activeElement, chip);
  assert.equal(chip.getAttribute('aria-pressed'), 'true');
  h.P.state.activeFilters.delete('Episode'); h.draw();
  assert.deepEqual([h.days()[2], h.days()[4], h.days()[8]], [['a', 'b'], ['c'], ['d']]);
  assert.deepEqual(['a', 'd'].map(h.entry), kept);
  // The same page as one drawn from nothing.
  const fresh = drawing(t, { events: h.P.state.events }); fresh.P.state.settings.displayMode = 'cards'; fresh.draw();
  const text = box => box.innerHTML.replace(/\s+/g, '');
  assert.equal(text(h.box), text(fresh.box));
});
test('Calendar: the answer of now changes the entry it is about and leaves the others alone', t => {
  const h = drawing(t, { events: [entry('a', '03'), entry('b', '03')] });
  h.draw();
  const [a, b] = ['a', 'b'].map(h.entry);
  h.P.state.events = [entry('a', '03'), entry('b', '03', 'Series', { title: 'Another name', hasFile: true }), entry('e', '03')]; h.draw();
  assert.deepEqual(h.days()[2], ['a', 'b', 'e']);
  assert.equal(h.entry('a'), a);
  assert.equal(h.entry('b'), b);
  assert.match(b.textContent, /Another name/);
  assert.ok(b.classList.contains('je-has-file'));
  // Another view, a page that waits and another month are what they are from nothing, too.
  for (const change of [{ viewMode: 'agenda' }, { viewMode: 'day', currentDate: new Date(2026, 1, 3) }, { isLoading: true }, { isLoading: false, viewMode: 'week' }, { viewMode: 'month', events: [] }, { events: [entry('f', '07')] }]) {
    Object.assign(h.P.state, change); h.draw();
    const fresh = drawing(t, { events: h.P.state.events, viewMode: h.P.state.viewMode, currentDate: h.P.state.currentDate, isLoading: h.P.state.isLoading }); fresh.draw();
    const text = box => box.innerHTML.replace(/\s+/g, '');
    assert.equal(text(h.box), text(fresh.box), JSON.stringify(change));
  }
});
test('Calendar: another month or view is drawn in one piece, and the first filter after it still keeps what stays', t => {
  const h = drawing(t, { events: [entry('a', '03'), entry('b', '03', 'Movie')] });
  h.draw();
  let changes = 0;
  const copy = h.document.importNode.bind(h.document); h.document.importNode = (...args) => { changes++; return copy(...args); };
  const head = h.box.querySelector('.je-calendar-header');
  Object.assign(h.P.state, { currentDate: new Date(2026, 2, 10), events: [entry('c', '03', 'Series', { releaseDate: '2026-03-03T12:00:00' }), entry('d', '03', 'Movie', { releaseDate: '2026-03-03T12:00:00' })] }); h.draw();
  assert.deepEqual(h.days().flat(), ['c', 'd']);
  assert.ok(changes <= 1, `${changes} pieces were copied into the page`);
  assert.equal(h.box.querySelector('.je-calendar-header'), head, 'the buttons stay');
  const c = h.entry('c');
  h.P.state.activeFilters.add('Episode'); h.draw();
  assert.deepEqual(h.days().flat(), ['c']);
  assert.equal(h.entry('c'), c);
});
/** The page on a phone: two days beside each other, three rows of them on the screen at most. */
function onPhone(t, more, session) {
  const h = drawing(t, more, session), view = scrolling();
  Object.assign(h.window, { innerWidth: 390, innerHeight: 844, IntersectionObserver: view.IntersectionObserver });
  return { ...h, view };
}
const everyDay = ids => Array.from({ length: 28 }, (_, day) => ids.map(id => entry(`${id}${day + 1}`, String(day + 1).padStart(2, '0'), id === 'm' ? 'Movie' : 'Series'))).flat();
for (const viewMode of ['month', 'agenda']) test(`Calendar: ${viewMode === 'month' ? 'a month' : 'the agenda'} makes the days on the screen at once and the others as somebody scrolls down to them`, t => {
  const h = onPhone(t, { viewMode, events: everyDay(['a', 'b', 'c', 'm']) });
  const shown = () => h.box.querySelectorAll('.je-calendar-day:not(.je-calendar-day-placeholder), .je-calendar-agenda-row').length;
  h.draw();
  const first = shown(), a1 = h.entry('a1');
  assert.ok(first >= 3 && first <= 8, `${first} days were made for a screen of three rows`);
  // A filter changes the days that are there, and those that come later come filtered.
  h.P.state.activeFilters.add('Episode'); h.draw();
  assert.equal(h.entry('a1'), a1);
  assert.equal(h.entry('m1'), null);
  while (h.view.watching) h.view.scroll();
  assert.equal(h.box.querySelectorAll('[data-row]').length, 28 * 3, 'every episode is there at the end');
  assert.equal(h.box.querySelector('[data-row^="m"]'), null);
  // Drawn again under somebody's eyes, all that was there still is.
  h.P.state.activeFilters.clear(); h.draw();
  assert.equal(h.box.querySelectorAll('[data-row]').length, 28 * 4);
  const fresh = drawing(t, { viewMode, events: h.P.state.events }); fresh.draw();
  const text = box => box.innerHTML.replace(/\s+/g, '');
  assert.equal(text(h.box), text(fresh.box));
  // As cards the whole month would be made again: only the screen is.
  if (viewMode === 'agenda') return;
  h.P.state.settings.displayMode = 'cards'; h.draw();
  assert.ok(shown() >= 1 && shown() <= first, `${shown()} days were made as cards`);
  // Another month, too, however far down the one before was read. (Both begin with empty places.)
  while (h.view.watching) h.view.scroll();
  Object.assign(h.P.state, { currentDate: new Date(2026, 3, 10), events: h.P.state.events.map(event => ({ ...event, releaseDate: event.releaseDate.replace('-02-', '-04-') })) }); h.draw();
  assert.ok(shown() >= 1 && shown() <= first, `${shown()} days were made of the next month`);
});
test('Calendar: after somebody has read down to the end, only days that change are drawn, and those below the screen as they come near again', t => {
  const h = onPhone(t, { events: everyDay(['a', 'b', 'c', 'm']) }), grid = () => h.box.querySelector('.je-calendar-month-grid'), days = () => h.box.querySelectorAll('.je-calendar-day:not(.je-calendar-day-placeholder)').length;
  h.draw();
  while (h.view.watching) h.view.scroll();
  const [near, far] = ['a1', 'a28'].map(h.entry);
  // Two days beside each other, 400 px high: the third row begins below the screen of 844 px.
  h.window.HTMLElement.prototype.getBoundingClientRect = function () { const top = 200 + Math.floor([...this.parentNode?.children ?? []].indexOf(this) / 2) * 400; return { top, bottom: top + 400, left: 0, width: 200, height: 400 }; };
  // Opened again, and nothing is new: nothing is touched.
  const watch = new h.window.MutationObserver(() => {}); watch.observe(grid(), { childList: true, subtree: true, attributes: true, characterData: true });
  h.draw();
  assert.equal(watch.takeRecords().length, 0);
  // A day on the screen is new: those below it stay.
  h.P.state.events = h.P.state.events.map(event => (event.id === 'b1' ? { ...event, title: 'Another name' } : event)); h.draw();
  assert.match(h.entry('b1').textContent, /Another name/);
  assert.equal(days(), 28);
  assert.equal(watch.takeRecords().some(({ target }) => target === grid()), false, 'no day left the page');
  h.P.state.activeFilters.add('Episode'); h.draw();
  assert.ok(days() >= 2 && days() <= 9, `${days()} days were drawn for the screen`);
  assert.equal(h.entry('a1'), near);
  while (h.view.watching) h.view.scroll();
  assert.equal(days(), 28);
  assert.equal(h.entry('a28'), far, 'with its element and picture');
  assert.equal(h.box.querySelector('[data-row^="m"]'), null);
});
test('Calendar: in the agenda a filter takes the dates without a match out and leaves the others in the page', t => {
  const h = onPhone(t, { viewMode: 'agenda', events: everyDay(['a']).map((event, at) => (at % 2 ? { ...event, type: 'Movie', source: 'Radarr', releaseType: 'CinemaRelease' } : event)) });
  h.draw();
  while (h.view.watching) h.view.scroll();
  const row = id => h.entry(id).closest('.je-calendar-agenda-row'), kept = ['a1', 'a3', 'a5'].map(row), list = kept[0].parentNode, watch = new h.window.MutationObserver(() => {});
  watch.observe(list, { childList: true });
  h.P.state.activeFilters.add('Episode'); h.draw();
  assert.deepEqual(['a1', 'a3', 'a5'].map(row), kept);
  const moved = watch.takeRecords().flatMap(({ addedNodes, removedNodes }) => [...addedNodes, ...removedNodes]);
  // A browser holds the place of what is read only as long as that stays in the page.
  assert.ok(moved.length > 0 && kept.every(each => !moved.includes(each)));
  assert.equal(h.entry('a2'), null);
});
test('Calendar: a filter that leaves little of a long day makes the days that come onto the screen', t => {
  const long = Array.from({ length: 30 }, (_, at) => entry(`m0${at}`, '01', 'Movie')), h = onPhone(t, { viewMode: 'agenda', events: [entry('a0', '01'), ...long, ...everyDay(['a']).slice(1)] });
  h.draw();
  while (h.view.watching) h.view.scroll();
  // Read from 1200 px down in the first day; all the others are far below.
  h.window.HTMLElement.prototype.getBoundingClientRect = function () { const at = [...this.parentNode?.children ?? []].indexOf(this), top = this.matches('.je-calendar-agenda-row') && at ? 1050 + at * 100 : -1200; return { top, bottom: at ? top + 100 : 1150, left: 0, width: 390, height: 100 }; };
  h.P.state.events = h.P.state.events.map(event => ({ ...event, title: `${event.title}!` })); h.P.state.activeFilters.add('Episode'); h.draw();
  const made = h.box.querySelectorAll('.je-calendar-agenda-row').length;
  // 96 px a day at least, from 1200 px above the screen to 844 px down.
  assert.ok(made >= 20 && made <= 24, `${made} days were made`);
});
test('Calendar: a message that was on its way when the days changed takes none of them out', t => {
  const h = onPhone(t, { events: everyDay(['a', 'b', 'c', 'm']) }), sent = [];
  const Observer = h.window.IntersectionObserver;
  h.window.IntersectionObserver = class extends Observer { constructor(callback) { super(callback); sent.push(() => { callback([{ isIntersecting: true }], this); }); } };
  const days = () => [...h.box.querySelectorAll('.je-calendar-day:not(.je-calendar-day-placeholder)')];
  h.draw();
  const before = days().length, [late] = sent;
  h.P.state.activeFilters.add('Episode'); h.draw();
  const now = days();
  assert.ok(now.length > before, 'shorter days: more of them are on the screen');
  late();
  assert.deepEqual(days(), now);
});
test('Calendar: after another user has signed in, no day of the one before is made any more', t => {
  const who = people(), h = onPhone(t, { events: everyDay(['a', 'b', 'c', 'm']) }, who.session);
  h.draw();
  const grid = h.box.querySelector('.je-calendar-month-grid'), before = grid.querySelectorAll('[data-row]').length;
  h.document.body.append(grid); // whatever still holds it
  who.change(); h.view.scroll();
  assert.equal(h.view.watching, 0);
  assert.equal(grid.querySelectorAll('[data-row]').length, before);
});
