// What the Requests page asks the server for, and what it changes on screen. Counted, not timed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../../helpers/harness.mjs';
import { keptFixture, liveFixture } from '../../helpers/live.mjs';
import { nameless } from '../../helpers/names.mjs';
import { settle } from '../../helpers/runtime/clock.mjs';

const FILES = ['styles', 'data', 'render-helpers', 'render-cards', 'render', 'actions', 'init'];
const film = (id, more = {}) => ({ id, title: `Film ${id}`, type: 'movie', requestStatus: 2, mediaStatus: 'Approved', ...more });
const listOf = (requests, more = {}) => ({ requests, totalPages: 1, canApproveRequests: true, ...more });

/** The page over a server that answers `answers[kind]` (a value, a function or a promise). */
function start(t, { answers = {}, config = {}, admin = false, saved, browser } = {}) {
  let epoch = 0, user = 'alice';
  const asked = [], changedUser = new Map(), timers = [];
  const defaults = {
    queue: { items: [] }, requests: listOf([film(1)]), issues: { results: [], pageInfo: { pages: 1 } },
    history: { items: [], totalPages: 1, visible: true }, links: {}, media: { title: 'Named film' },
  };
  const answer = async (kind, address) => {
    asked.push([kind, address]);
    const value = answers[kind] ?? defaults[kind];
    return structuredClone(await (typeof value === 'function' ? value(new URL(address, 'http://test').searchParams, address) : value));
  };
  const h = createHarness({ html: '<div id="je-downloads-container"></div>', JE: {
    ...(browser && { live: { ...liveFixture().live, kept: browser } }),
    internals: {}, t: key => key, escapeHtml: value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'),
    pluginConfig: { JellyseerrEnabled: true, DownloadsShowHistory: true, DownloadsPageShowIssues: true, DownloadsPageEnabled: true, ...config },
    cdn: { selfhst: () => '' }, toast() {},
    session: { getEpoch: () => epoch, isCurrent: value => value === epoch, onUserChange: (id, callback) => { changedUser.set(id, callback); return () => {}; } },
    helpers: { clearAvatarObjectUrlCache() {}, hydrateAvatarImages() {}, isAdmin: () => admin, onSidebarRebuilt() {}, onNavigate: () => () => {} },
    core: {
      ui: { injectCss() {}, skeletonGridHtml: count => `<div class="placeholders">${'<i></i>'.repeat(count)}</div>`, isTvLayout: () => false },
      lifecycle: { register: () => ({ track: resource => resource, untrack() {} }) },
      api: { plugin: (path, options) => {
        if (options?.method) { asked.push(['write', path]); return Promise.resolve({ success: true }); }
        const kind = path.startsWith('/arr/queue') ? 'queue' : path.startsWith('/arr/requests') ? 'requests' : path.startsWith('/arr/history') ? 'history' : 'links';
        return answer(kind, path);
      } },
    },
  }, apiClient: {
    getCurrentUserId: () => user, serverAddress: () => 'http://server', accessToken: () => 'token', serverId: () => 'server',
    getUrl: (path, query) => path + (query ? `?${new URLSearchParams(query)}` : ''),
    ajax: ({ url }) => answer(url.includes('/jellyseerr/issue') ? 'issues' : 'media', url),
  } });
  t.after(() => h.close());
  if (saved) h.window.localStorage.setItem('je-requests-view:alice', JSON.stringify(saved));
  const realTimeout = h.window.setTimeout;
  h.window.setTimeout = (callback, ms) => { timers.push([callback, ms]); return timers.length; };
  h.window.clearTimeout = id => { if (timers[id - 1]) timers[id - 1] = [() => {}, 0]; };
  t.after(() => { h.window.setTimeout = realTimeout; });
  for (const file of FILES) h.load(`arr/requests/requests-page-${file}.js`);
  const P = h.JE.internals.requestsPage, box = h.document.getElementById('je-downloads-container');
  const changes = [];
  new h.window.MutationObserver(records => changes.push(...records)).observe(box, { childList: true, subtree: true, attributes: true, characterData: true });
  return {
    ...h, P, box, asked, changes, page: h.JE.downloadsPage, answers,
    count: kind => asked.filter(([asking]) => asking === kind).length,
    text: section => box.querySelector(`.je-${section}-section`)?.textContent ?? '',
    placeholders: section => box.querySelectorAll(`.je-${section}-section .placeholders i`).length,
    press: selector => box.querySelector(selector).click(),
    rest(selector) {
      box.querySelector(selector).dispatchEvent(new h.window.Event('pointerover', { bubbles: true }));
      for (const [callback] of timers.splice(0)) callback();
    },
    switchUser() { epoch++; user = 'bob'; changedUser.forEach(callback => callback()); },
  };
}

test('every control of the page has a name, with the search open too', async t => {
  const h = start(t, { answers: { queue: { items: [{ id: 1, title: 'One', status: 'Downloading', source: 'Sonarr' }] } } });
  await h.P.loadAllData(); await settle();
  assert.deepEqual(nameless(h.box), []);
  h.P.state.downloadsSearchVisible = true; h.P.renderPage();
  assert.ok(h.box.querySelector('.je-downloads-search-input'));
  assert.deepEqual(nameless(h.box), []);
});

test('the buttons for the pages of the three lists say where they lead', async t => {
  const h = start(t, { answers: { requests: listOf([film(1)], { totalPages: 3 }), issues: { results: [], pageInfo: { pages: 3 } }, history: { items: [], totalPages: 3, visible: true } } });
  await h.P.loadAllData(); await settle();
  assert.deepEqual([...h.box.querySelectorAll('.je-pagination button')].map(button => [button.dataset.action, button.getAttribute('aria-label')]),
    ['requests', 'issues', 'history'].flatMap(list => [[`${list}-prev`, 'header_previous_page'], [`${list}-next`, 'header_next_page']]));
  assert.deepEqual(nameless(h.box), []);
});

test('each section is drawn when its own answer arrives, whatever the others take', async t => {
  const queue = deferred(), issues = deferred();
  const h = start(t, { answers: { queue: queue.promise, issues: issues.promise } });
  const loading = h.P.loadAllData();
  assert.equal(h.placeholders('requests'), 6, 'the first visit starts with placeholders');
  await settle();
  assert.match(h.text('requests'), /Film 1/);
  assert.match(h.text('history'), /requests_no_history_found/);
  assert.equal(h.placeholders('active-downloads'), 6);
  assert.doesNotMatch(h.text('active-downloads'), /requests_no_active_downloads/, 'what is not known is not called empty');
  queue.resolve({ items: [] }); await settle();
  assert.match(h.text('active-downloads'), /requests_no_active_downloads/);
  issues.resolve({ results: [] }); await loading;
  assert.match(h.text('issues'), /jellyseerr_no_issues_yet/);
});

// The server has what somebody was told before: `last=true` gives it at once, marked as older.
const either = (older, current) => query => query.get('last') ? { ...older, older: true } : current;

test('a page that opens shows what Sonarr and Seerr said last, and what they say now as soon as that is there', async t => {
  const queue = deferred(), requests = deferred();
  const h = start(t, { answers: {
    queue: either({ items: [{ id: '1', source: 'Radarr', title: 'Older download', status: 'downloading' }] }, queue.promise),
    requests: either(listOf([film(1, { title: 'Older film', requestStatus: 1, canRemove: true })]), requests.promise),
  } });
  const loading = h.P.loadAllData(); await settle();
  assert.match(h.text('active-downloads'), /Older download/);
  assert.match(h.text('requests'), /Older film/);
  // Somebody else may have decided on it since: no button of an older list works.
  const buttons = () => [...h.box.querySelectorAll('.je-requests-section button[data-request-id]')];
  assert.deepEqual([buttons().length, buttons().every(button => button.disabled)], [4, true]);
  buttons().forEach(button => button.click()); await settle();
  assert.equal(h.count('write'), 0);

  queue.resolve({ items: [] }); requests.resolve(listOf([film(1, { title: 'Older film', requestStatus: 1, canRemove: true }), film(2, { title: 'Newer film' })])); await loading;
  assert.match(h.text('active-downloads'), /requests_no_active_downloads/);
  assert.match(h.text('requests'), /Older film.*Newer film/s);
  assert.deepEqual([buttons().length, buttons().some(button => button.disabled)], [4, false]);
  assert.deepEqual([h.count('queue'), h.count('requests')], [2, 2]);

  h.asked.length = 0; await h.P.loadAllData();
  assert.ok(h.asked.every(([, path]) => !path.includes('last=true')), 'a page with something on it asks for the current answers only');
});

test('the first list ever is there before its titles, which take their place in the same cards', async t => {
  const whole = deferred();
  const h = start(t, { answers: { requests: query => query.get('last') ? listOf([film(9, { title: null, requestStatus: 1, untitled: true, requestedBy: 'Ann' })], { older: true }) : whole.promise } });
  const loading = h.P.loadAllData(); await settle();
  const card = h.box.querySelector('.je-request-card');
  assert.match(card.textContent, /Ann/);
  assert.doesNotMatch(card.textContent, /Unknown/);
  assert.ok(card.querySelector('.je-issue-untitled'));
  assert.equal([...card.querySelectorAll('button')].every(button => button.disabled), true, 'nobody decides on a request whose title is not there');
  whole.resolve(listOf([film(9, { requestStatus: 1, requestedBy: 'Ann' })])); await loading;
  assert.equal(h.box.querySelector('.je-request-card'), card, 'the card stays');
  assert.match(card.textContent, /Film 9/);
  assert.equal(card.querySelector('.je-issue-untitled'), null);
});

test('an older list stays when the current one cannot be read, says so, and lets nobody decide on a request', async t => {
  const h = start(t, { answers: { requests: query => { if (query.get('last')) return { ...listOf([film(1, { requestStatus: 1, canRemove: true })]), older: true }; throw new Error('Seerr is away'); } } });
  h.expectConsoleError('Failed to fetch requests');
  await h.P.loadAllData();
  assert.match(h.text('requests'), /requests_requests_load_failed.*Film 1/s);
  assert.equal([...h.box.querySelectorAll('.je-requests-section button[data-request-id]')].every(button => button.disabled), true);
});

test('a server that does not answer takes nothing off the screen; once it does the notices about that go', async t => {
  const from = { source: 'Radarr', instanceName: 'Films' };
  const answers = { queue: { items: [{ id: '1', ...from, title: 'A download', status: 'downloading' }] }, history: { items: [{ id: 'h', ...from, title: 'An import' }], totalPages: 1, visible: true },
    issues: { results: [{ id: 1, media: { mediaType: 'movie', tmdbId: 7 } }], pageInfo: { pages: 1 } } };
  const h = start(t, { answers: { ...answers } });
  await h.P.loadAllData();
  const cards = () => [...h.box.querySelectorAll('.je-download-card, .je-request-card, .je-issue-card, .je-history-card')];
  const before = cards();
  assert.equal(before.length, 4);
  for (const kind of ['queue', 'requests', 'issues', 'history']) { h.answers[kind] = () => { throw Object.assign(new Error('away'), { status: 504 }); }; h.expectConsoleError(`Failed to fetch ${kind === 'queue' ? 'downloads' : kind}`); }
  await h.P.loadAllData();
  assert.deepEqual(cards(), before, 'the very same cards');
  assert.deepEqual([...h.box.querySelectorAll('.je-not-updated:not([hidden])')].map(line => [line.firstChild.textContent.trim(), line.querySelector('button').dataset.action]).sort(),
    ['jellyseerr_load_issues_error', 'requests_downloads_load_failed', 'requests_history_load_failed', 'requests_requests_load_failed'].map(text => [text, 'retry']));
  Object.assign(h.answers, answers, { requests: undefined });
  await h.P.loadAllData();
  assert.deepEqual([cards().length, h.box.querySelectorAll('.je-not-updated:not([hidden])').length], [4, 0]);
});

test('what was said before a right or a setting changed does not outlast a failure', async t => {
  const browser = keptFixture(), h = start(t, { browser });
  await h.P.loadAllData();
  browser.since = Infinity;
  h.answers.requests = () => { throw Object.assign(new Error('away'), { status: 503 }); };
  h.expectConsoleError('Failed to fetch requests');
  await h.P.loadAllData();
  assert.doesNotMatch(h.text('requests'), /Film 1/);
});

for (const status of [401, 403]) test(`what the account may no longer see does not stay (${status}), nor is it there after a reload`, async t => {
  const browser = keptFixture(), h = start(t, { browser }), kept = () => [...browser.rows.keys()].filter(question => question.includes('/arr/requests')).length;
  await h.P.loadAllData();
  assert.ok(kept() > 0);
  h.answers.requests = () => { throw Object.assign(new Error('no'), { status }); };
  h.expectConsoleError('Failed to fetch requests');
  await h.P.loadAllData();
  assert.doesNotMatch(h.text('requests'), /Film 1/);
  assert.equal(kept(), 0);
});

test('the first frame after a reload has all four lists, while every service still thinks', async t => {
  const browser = keptFixture(), said = {
    queue: { items: [{ id: '1', source: 'Radarr', title: 'A download', status: 'downloading' }] }, requests: listOf([film(1, { requestStatus: 1, canRemove: true })]),
    issues: { results: [{ id: 1, media: { mediaType: 'movie', tmdbId: 7 } }], pageInfo: { pages: 1 } }, history: { items: [{ id: 'h', title: 'An import' }], totalPages: 1, visible: true } };
  const first = start(t, { browser, answers: said }); await first.P.loadAllData(); await settle(); first.close();

  const never = deferred().promise, h = start(t, { browser, answers: { queue: never, requests: never, issues: never, history: never } });
  void h.P.loadAllData();
  // Nothing has been awaited: this is what the browser paints first.
  assert.match(h.text('active-downloads'), /A download/); assert.match(h.text('requests'), /Film 1/); assert.match(h.text('issues'), /Named film/); assert.match(h.text('history'), /An import/);
  assert.equal(h.box.querySelectorAll('.placeholders').length, 0);
  assert.equal([...h.box.querySelectorAll('.je-requests-section button[data-request-id]')].every(button => button.disabled), true, 'nobody decides on a list of before');
  assert.equal(h.box.querySelectorAll('.je-not-updated:not([hidden])').length, 0, 'nothing has failed');
  assert.deepEqual(h.asked.filter(([, path]) => path.includes('last=true')), [], 'what the server was told last is no better');
});

test('after a reload issues keep their titles while Seerr\'s list comes without them, and when a title cannot be read', async t => {
  const issue = { id: 1, media: { mediaType: 'movie', tmdbId: 7 } }, issues = { results: [issue], pageInfo: { pages: 1 } };
  const browser = keptFixture(), text = () => [...browser.rows].find(([question]) => question.startsWith('requests issues'))[1].text;
  const first = start(t, { browser, answers: { issues, media: { title: 'Named film', posterPath: '/poster.jpg' } } }); await first.P.loadAllData(); first.close();

  const media = deferred(), h = start(t, { browser, answers: { issues, media: media.promise.then(() => { throw Object.assign(new Error('away'), { status: 503 }); }) } });
  const loading = h.P.loadAllData(), card = () => [h.box.querySelector('.je-issue-title')?.textContent, h.box.querySelector('.je-issue-card img.je-request-poster')?.getAttribute('src').endsWith('/poster.jpg')];
  assert.deepEqual(card(), ['Named film', true], 'before anything was answered');
  await settle();
  assert.deepEqual([h.count('media'), card()], [1, ['Named film', true]], 'its list is there, its titles are not');
  media.resolve(); await loading;
  assert.deepEqual(card(), ['Named film', true]);
  assert.match(text(), /Named film/, 'nor does the next page load lose them');
});

test('the queue of more than ten minutes ago is not shown as if it were now; an answer that lacks something is not kept', async t => {
  const browser = keptFixture({ 'requests /arr/queue': { items: [{ id: '1', source: 'Radarr', title: 'A download', status: 'downloading' }] } });
  browser.rows.get('requests /arr/queue').at -= 11 * 60_000;
  const h = start(t, { browser, answers: { queue: { items: [], errors: [{ source: 'Radarr', instanceName: 'R', reason: 'timeout' }] }, requests: listOf([film(1)], { partial: true }) } });
  const loading = h.P.loadAllData();
  assert.doesNotMatch(h.text('active-downloads'), /A download/);
  await loading;
  assert.deepEqual([...browser.rows.keys()].filter(key => /requests|queue\?/.test(key.slice(9))), []);
});

test('an approval takes the lists of before out of the browser too', async t => {
  const browser = keptFixture(), h = start(t, { browser, answers: { requests: listOf([film(1, { requestStatus: 1 })]) } });
  await h.P.loadAllData();
  h.answers.requests = deferred().promise;
  h.press('.je-request-approve-btn'); await settle();
  assert.deepEqual([...browser.rows.keys()], []);
});

test('issues are listed before Seerr has told their titles', async t => {
  const media = deferred();
  const h = start(t, { answers: { media: media.promise, issues: { results: [{ id: 7, media: { mediaType: 'movie', tmdbId: 42 }, createdBy: { displayName: 'Reporter' } }], pageInfo: { pages: 1 } } } });
  const loading = h.P.loadAllData(); await settle();
  const card = h.box.querySelector('.je-issue-card');
  assert.match(card.textContent, /Reporter/);
  assert.ok(card.querySelector('.je-issue-untitled'));
  assert.doesNotMatch(card.textContent, /Unknown/);
  media.resolve({ title: 'Named film' }); await loading;
  assert.equal(h.box.querySelector('.je-issue-card'), card);
  assert.match(card.querySelector('.je-issue-title').textContent, /^Named film/);
});

test('the window about an issue opens with the picture of its title, and without one when Seerr or the Spoiler Guard gives none', async t => {
  for (const [details, picture] of [[{ backdropPath: '/back.jpg' }, 'https://image.tmdb.org/t/p/w1280/back.jpg'], [{ backdrop_path: '/other.jpg' }, 'https://image.tmdb.org/t/p/w1280/other.jpg'],
    [{}, null], [{ backdropPath: '/../elsewhere"onload=' }, null]]) {
    const opened = [], h = start(t, { answers: { media: { title: 'Named film', ...details }, issues: { results: [{ id: 7, media: { mediaType: 'movie', tmdbId: 42 } }], pageInfo: { pages: 1 } } } });
    h.JE.jellyseerrIssueReporter = { showReportModal: (...args) => { opened.push(args); } };
    await h.P.loadAllData();
    h.press('.je-issue-view-btn');
    assert.deepEqual(opened, [['42', 'Named film', 'movie', picture, null]]);
  }
});

test('a picture that Seerr\'s answer no longer has does not come back into the window from the list kept in the browser', async t => {
  const browser = keptFixture(), issues = { results: [{ id: 7, media: { mediaType: 'movie', tmdbId: 42 } }], pageInfo: { pages: 1 } }, opened = [];
  const first = start(t, { browser, answers: { issues, media: { title: 'Named film', backdropPath: '/back.jpg' } } }); await first.P.loadAllData(); first.close();
  const h = start(t, { browser, answers: { issues, media: { title: 'Named film' } } });
  h.JE.jellyseerrIssueReporter = { showReportModal: (...args) => { opened.push(args[3]); } };
  await h.P.loadAllData();
  h.press('.je-issue-view-btn');
  assert.deepEqual(opened, [null]);
});

test('after a change of the Spoiler Guard an issue\'s title and poster are asked for again, also when they were on their way', async t => {
  const late = deferred(), media = [{ title: 'Named film', releaseDate: '2020-05-01' }, late.promise, { title: 'Named film' }, { title: 'Named film' }];
  const h = start(t, { answers: { media: () => media.shift(), issues: { results: [{ id: 7, media: { mediaType: 'movie', tmdbId: 42 }, createdBy: { displayName: 'Reporter' } }], pageInfo: { pages: 1 } } } });
  const change = () => { h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed')); };
  await h.P.loadAllData(); await settle();
  assert.match(h.text('issues'), /2020/);
  change();
  const loading = h.P.loadAllData(); await settle();
  assert.equal(h.count('media'), 2);
  assert.doesNotMatch(h.text('issues'), /2020/, 'the guard hides the year now');
  change();
  late.resolve({ title: 'Named film', releaseDate: '2020-05-01' }); await loading;
  await h.P.loadAllData(); await settle();
  assert.equal(h.count('media'), 3, 'an answer from before is not kept');
  assert.doesNotMatch(h.text('issues'), /2020/);
});

test('twelve titles that arrive together are drawn together, and only their section', async t => {
  const media = deferred(), drawn = [];
  const results = Array.from({ length: 12 }, (_, i) => ({ id: i, media: { mediaType: 'movie', tmdbId: 100 + i }, createdBy: { displayName: 'Reporter' } }));
  const h = start(t, { answers: { media: media.promise, issues: { results, pageInfo: { pages: 1 } } } });
  const { renderSection, renderPage } = h.P;
  const loading = h.P.loadAllData(); await settle();
  h.P.renderSection = section => { drawn.push(section); renderSection(section); };
  h.P.renderPage = () => { drawn.push('page'); renderPage(); };
  media.resolve({ title: 'Named film' }); await loading;
  assert.deepEqual(drawn, ['issues']);
  assert.equal([...h.box.querySelectorAll('.je-issue-title')].filter(title => title.textContent.startsWith('Named film')).length, 12);
});

test('sections the page does not show are not asked for', async t => {
  const h = start(t, { config: { JellyseerrEnabled: false, ShowDownloadsInRequests: true, DownloadsShowHistory: false } });
  await h.P.loadAllData();
  assert.deepEqual(h.asked.map(([kind]) => kind), ['queue']);
});

test('a refresh changes the progress of the row that moved and nothing else, and asks for no links again', async t => {
  let progress = 10;
  const h = start(t, { admin: true, config: { ArrLinksEnabled: true }, answers: {
    queue: () => ({ items: [{ id: '1', source: 'Radarr', title: 'A', status: 'downloading', progress }, { id: '2', source: 'Radarr', title: 'B', status: 'paused', progress: 5 }] }),
    requests: listOf([film(1, { tmdbId: 42 })]), links: { movies: { 42: { matches: [{ instanceUrl: 'https://radarr.example' }] } } },
  } });
  await h.P.loadAllData(); await settle();
  assert.equal(h.count('links'), 1); assert.equal(h.box.querySelectorAll('.je-request-external-link').length, 1);
  h.changes.length = 0;
  await h.P.loadAllData(); await settle();
  assert.equal(h.changes.length, 0, 'an unchanged page is not touched');
  progress = 20;
  await h.P.loadAllData(); await settle();
  assert.ok(h.changes.length > 0);
  const [moved] = h.box.querySelectorAll('.je-download-card');
  assert.ok(h.changes.every(record => moved.contains(record.target)), 'only the row that moved');
  assert.match(moved.textContent, /20%/);
  assert.equal(h.count('links'), 1);
  assert.equal(h.box.querySelectorAll('.je-request-external-link').length, 1);
});

test('a filter that was seen is there at once and is read again; one that was not shows placeholders for as many cards', async t => {
  const pending = deferred(); let answered = false;
  const h = start(t, { answers: { requests: query => query.get('filter') === 'pending' ? (answered ? listOf([film(9)]) : pending.promise) : listOf(Array.from({ length: 9 }, (_, i) => film(i + 1))) } });
  await h.P.loadAllData();
  h.press('[data-value="pending"]');
  assert.equal(h.placeholders('requests'), 9);
  assert.ok(h.box.querySelector('[data-value="pending"]').classList.contains('active'), 'the filter is shown as chosen at once');
  answered = true; pending.resolve(listOf([film(9)])); await settle();
  assert.match(h.text('requests'), /Film 9/);
  h.answers.requests = query => query.get('filter') === 'pending' ? listOf([film(9)]) : listOf([film(1), film(22)]);
  const before = h.count('requests');
  h.press('[data-action="requests-filter"][data-value="all"]');
  assert.match(h.text('requests'), /Film 1.*Film 9/s, 'the last answer is there in the frame of the click');
  assert.equal(h.count('requests'), before + 1);
  await settle();
  assert.match(h.text('requests'), /Film 22/, 'and is corrected by the server');
  assert.doesNotMatch(h.text('requests'), /Film 9/);
});

// Seerr lists a filter in the order of the whole list, so the pages of that one tell how the filter's begins.
const mixed = () => listOf([
  film(9, { requestStatus: 1, mediaStatus: 'Pending', canRemove: true }), film(8), film(7, { requestStatus: 5, mediaStatus: 'Available' }), film(6, { requestStatus: 1, mediaStatus: 'Partially Available' }),
  film(5, { isComingSoon: true }), film(4, { isOrphaned: true }), film(3, { requestStatus: 3, mediaStatus: 'Declined' }), film(2, { mediaStatus: 'Partially Available' }),
], { totalPages: 2 });
const titles = h => [...h.box.querySelectorAll('.je-request-title')].map(title => title.textContent);

for (const [filter, known] of [['pending', ['Film 9', 'Film 6']], ['processing', ['Film 8']], ['available', ['Film 7']]]) {
  test(`the filter "${filter}" shows what the requests on screen tell about it in the frame of the click, and then Seerr's own list`, async t => {
    const own = deferred();
    const h = start(t, { answers: { requests: query => query.get('filter') === filter ? own.promise : Number(query.get('skip')) ? deferred().promise : mixed() } });
    await h.P.loadAllData();
    assert.equal(h.box.querySelectorAll('.je-chip-coming-soon').length, 1, 'as the server says, also without a date');
    h.press(`[data-action="requests-filter"][data-value="${filter}"]`);
    assert.deepEqual(titles(h), known);
    assert.ok(h.placeholders('requests') > 0, 'more may follow');
    assert.doesNotMatch(h.text('requests'), /requests_no_requests_found/);
    // They are as old as the list on screen: nobody decides on one before Seerr has told how it is now.
    const buttons = () => [...h.box.querySelectorAll('.je-requests-section button[data-request-id]')];
    buttons().forEach(button => button.click()); await settle();
    assert.equal(h.count('write'), 0);
    assert.equal(h.asked.filter(([, path]) => path.includes(`filter=${filter}`)).length, 1, 'asked once');
    own.resolve(listOf([film(9, { requestStatus: 1 }), film(1)])); await settle();
    assert.deepEqual([titles(h), h.placeholders('requests'), buttons().some(button => button.disabled)], [['Film 9', 'Film 1'], 0, false]);
  });
}

test('what the requests on screen do not tell is not called empty, nor is a failure hidden behind what they told', async t => {
  const h = start(t, { answers: { requests: query => { if (query.get('filter')) throw new Error('Seerr is away'); return Number(query.get('skip')) ? deferred().promise : mixed(); } } });
  h.expectConsoleError('Failed to fetch requests'); h.expectConsoleError('Failed to fetch requests');
  await h.P.loadAllData();
  h.press('[data-action="requests-filter"][data-value="comingsoon"]');
  assert.deepEqual([titles(h), h.placeholders('requests') > 0], [[], true], 'Coming Soon is sorted by date: a part of it is not its beginning');
  await settle();
  h.press('[data-action="requests-filter"][data-value="pending"]');
  assert.deepEqual(titles(h), ['Film 9', 'Film 6']); await settle();
  assert.deepEqual([titles(h), /requests_requests_load_failed/.test(h.text('requests'))], [[], true]);
});

test('a filter seen before that can no longer be read says so and shows what it said', async t => {
  const h = start(t); await h.P.loadAllData();
  h.press('[data-value="pending"]'); await settle();
  h.answers.requests = () => { throw new Error('offline'); };
  h.expectConsoleError('Failed to fetch requests');
  h.press('[data-action="requests-filter"][data-value="all"]'); await settle();
  assert.match(h.text('requests'), /requests_requests_load_failed.*Film 1/s);
});

test('nothing remembered is shown to another user, or after an action on a request', async t => {
  const h = start(t, { answers: { requests: query => listOf([film(query.get('filter') ? 2 : 1, { requestStatus: 1 })]) } });
  await h.P.loadAllData();
  h.press('[data-value="pending"]'); await settle();
  h.press('.je-request-approve-btn'); await settle();
  assert.equal(h.count('write'), 1);
  h.press('[data-action="requests-filter"][data-value="all"]');
  assert.equal(h.placeholders('requests') > 0, true, 'the list from before the approval is not shown');
  await settle();
  h.switchUser();
  assert.doesNotMatch(h.box.textContent, /Film/);
  h.answers.requests = deferred().promise;
  void h.P.loadAllData(); h.P.filterRequests('pending');
  assert.doesNotMatch(h.box.textContent, /Film/);
  await settle(); // the other lists still arrive: not after the page of this test is gone
  assert.doesNotMatch(h.box.textContent, /Film/);
});

test('what was read more than half an hour ago is not shown before it is read again', async t => {
  const h = start(t); let now = Date.now(); h.window.Date.now = () => now;
  await h.P.loadAllData();
  now += 29 * 60_000; h.page.renderForCustomTab(h.box);
  assert.match(h.text('requests'), /Film 1/); await settle();
  now += 31 * 60_000; h.page.renderForCustomTab(h.box);
  assert.doesNotMatch(h.text('requests'), /Film 1/); assert.equal(h.placeholders('requests'), 6);
  await settle(); assert.match(h.text('requests'), /Film 1/);
});

test('a list that could not be read again for more than half an hour is not shown when the page is opened again', async t => {
  const h = start(t, { answers: { issues: { results: [{ id: 1, media: { mediaType: 'movie', tmdbId: 7 } }], pageInfo: { pages: 1 } } } }); let now = Date.now(); h.window.Date.now = () => now;
  h.page.renderForCustomTab(h.box); await settle();
  h.answers.requests = () => { throw Object.assign(new Error('away'), { status: 503 }); };
  h.expectConsoleError('Failed to fetch requests');
  now += 31 * 60_000; await h.page.refresh(); await settle();
  assert.match(h.text('requests'), /Film 1/, 'whoever has the page open keeps it, with the notice');
  now += 60_000; h.page.renderForCustomTab(h.box);
  assert.doesNotMatch(h.text('requests'), /Film 1/); assert.equal(h.placeholders('requests'), 6);
  assert.match(h.text('issues'), /Named film/, 'what was read a minute ago is there at once');
  await settle();
});

test('a page left open in the background for more than half an hour goes on where it was', async t => {
  const page = query => Number(query.get('skip')) / Number(query.get('take')) + 1;
  const h = start(t, { answers: { requests: query => listOf([film(page(query))], { totalPages: 3 }) } });
  let now = Date.now(); h.window.Date.now = () => now;
  h.page.renderForCustomTab(h.box); await settle();
  h.P.nextPage(); await settle();
  assert.match(h.text('requests'), /Film 2/);
  now += 31 * 60_000; h.asked.length = 0;
  void h.page.refresh(); // as its timer does, once the browser's tab is looked at again
  assert.match(h.text('requests'), /Film 2/); assert.equal(h.placeholders('requests'), 0);
  await settle();
  assert.equal(page(new URL(h.asked.find(([kind]) => kind === 'requests')[1], 'http://test').searchParams), 2);
  assert.match(h.text('requests'), /Film 2/);
});

test('everything is asked for once when the page is approached, with the filters it will open with', async t => {
  const h = start(t, { saved: { requestsFilter: 'pending', issuesFilter: 'resolved' } });
  h.page.prepare(); h.page.prepare();
  assert.deepEqual(h.asked.map(([kind]) => kind).sort(), ['history', 'issues', 'queue', 'requests']);
  assert.match(h.asked.find(([kind]) => kind === 'requests')[1], /filter=pending/);
  assert.match(h.asked.find(([kind]) => kind === 'issues')[1], /filter=resolved/);
  await h.P.loadAllData();
  assert.equal(h.asked.length, 4, 'opening the page uses those answers');
  await h.P.loadAllData();
  assert.equal(h.asked.length, 8, 'once: the next refresh asks the server');
});

test('the pointer over the link of the page that is open does not empty its lists, however old they are', async t => {
  const h = start(t, { answers: { requests: listOf([film(1, { requestStatus: 1, mediaStatus: 'Pending' })]) } }); let now = Date.now(); h.window.Date.now = () => now;
  h.page.renderForCustomTab(h.box); await settle(); h.asked.length = 0;
  now += 31 * 60_000; h.page.prepare();
  assert.deepEqual(h.asked, [], 'nothing is about to be opened');
  h.press('.je-request-approve-btn'); await settle();
  assert.deepEqual(h.asked.filter(([kind]) => kind === 'write').map(([, path]) => path), ['/arr/requests/1/approve']);
  // Off screen it is about to be opened, and what is that old is read again first.
  h.box.classList.add('hide'); now += 31 * 60_000; h.asked.length = 0; h.page.prepare();
  assert.equal(h.count('requests'), 1);
});

test('answers prepared for one user are not used for the next', async t => {
  const h = start(t); h.page.prepare(); h.switchUser();
  h.answers.requests = listOf([film(77)]);
  await h.P.loadAllData();
  assert.equal(h.asked.length, 8);
  assert.match(h.text('requests'), /Film 77/); assert.doesNotMatch(h.text('requests'), /Film 1\b/);
});

test('a prepared answer that failed is asked for again when the page opens', async t => {
  let fail = true;
  const h = start(t, { answers: { requests: () => { if (fail) throw new Error('offline'); return listOf([film(1)]); } } });
  h.page.prepare(); await settle(); fail = false;
  await h.P.loadAllData();
  assert.equal(h.count('requests'), 2); assert.match(h.text('requests'), /Film 1/);
});

test('the pointer resting on a filter asks for its list once, and pressing it shows it without asking again', async t => {
  const h = start(t, { answers: { requests: query => listOf([film(query.get('filter') === 'pending' ? 9 : 1)]) } });
  const pending = () => h.asked.filter(([, path]) => /filter=pending&?/.test(path) && /skip=0/.test(path)).length, button = '[data-action="requests-filter"][data-value="pending"]';
  await h.P.loadAllData();
  h.rest(button); h.rest(button); await settle();
  assert.equal(pending(), 1);
  h.press(button);
  assert.match(h.text('requests'), /Film 9/, 'in the frame of the click'); assert.equal(h.placeholders('requests'), 0);
  await settle();
  assert.equal(pending(), 1);
});

test('typing in the search box filters the queue at once and leaves the box and the other sections alone', async t => {
  const h = start(t, { answers: { queue: { items: ['Alpha', 'Beta'].map((title, i) => ({ id: String(i), source: 'Radarr', title, status: 'paused' })) } } });
  await h.P.loadAllData(); h.press('.je-downloads-search-toggle');
  const box = h.box.querySelector('.je-downloads-search-input'), kept = h.box.querySelectorAll('.je-download-card')[1];
  box.focus(); box.value = 'bet'; box.setSelectionRange(1, 1);
  await settle(); h.changes.length = 0;
  box.dispatchEvent(new h.window.Event('input', { bubbles: true }));
  assert.deepEqual([...h.box.querySelectorAll('.je-download-card')], [kept]);
  assert.equal(h.document.activeElement, box); assert.equal(box.value, 'bet'); assert.equal(box.selectionStart, 1);
  await settle();
  const downloads = h.box.querySelector('.je-active-downloads-section');
  assert.ok(h.changes.every(record => downloads.contains(record.target)));
  assert.equal(h.count('queue'), 1);
});

test('the next page of a list is known before it is asked for, and is asked for once', async t => {
  const pageOf = query => Number(query.get('skip')) / Number(query.get('take')) + 1;
  const h = start(t, { answers: { requests: query => listOf([film(pageOf(query))], { totalPages: 3 }) } });
  const pages = () => h.asked.filter(([kind]) => kind === 'requests').map(([, path]) => pageOf(new URL(path, 'http://test').searchParams));
  await h.P.loadAllData(); await settle();
  assert.deepEqual(pages(), [1, 2]);
  assert.match(h.text('requests'), /Film 1/);
  await h.P.loadAllData(); await settle();
  assert.deepEqual(pages(), [1, 2, 1], 'a refresh reads only the page shown');
  h.press('[data-action="requests-next"]');
  assert.match(h.text('requests'), /Film 2/, 'in the frame of the click');
  await settle();
  assert.deepEqual(pages(), [1, 2, 1, 3], 'it was read a moment ago; the one after it is asked for');
  h.press('[data-action="requests-next"]'); await settle();
  assert.match(h.text('requests'), /Film 3/);
  assert.deepEqual(pages(), [1, 2, 1, 3], 'there is no page after the last');
});

test('lists of one page ask for nothing ahead', async t => {
  const h = start(t);
  await h.P.loadAllData(); await settle();
  assert.deepEqual([h.count('requests'), h.count('issues'), h.count('history')], [1, 1, 1]);
});

test('after a change of the spoiler guard the next visit starts with placeholders, not with what was shown before', async t => {
  const queue = [{ items: [{ id: '1', source: 'Sonarr', title: 'Show', subtitle: 'Who did it', status: 'downloading', progress: 5 }] }], late = deferred();
  const h = start(t, { answers: { queue: () => queue.shift() ?? late.promise } });
  await h.P.loadAllData();
  assert.match(h.text('active-downloads'), /Who did it/);
  h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed'));
  void h.P.loadAllData(); await settle();
  assert.doesNotMatch(h.text('active-downloads'), /Who did it/);
  assert.equal(h.placeholders('active-downloads'), 6);
});

const refused = (status, code) => () => { throw Object.assign(Error('refused'), { status, responseJSON: { code, message: 'No.' } }); };
for (const [who, answer] of [['somebody who may not view issues', refused(403, 'no_issue_view_permission')], ['somebody without a Seerr account', refused(404, 'unlinked')]])
  test(`${who} gets the page without them: no message, no filter, and nothing asked again until something changed`, async t => {
    const h = start(t, { answers: { issues: answer } });
    h.JE.toast = message => { assert.fail(`said: ${message}`); };
    await h.P.loadAllData(); await settle();
    const without = when => { assert.equal(h.box.querySelector('.je-issues-section'), null, when); assert.match(h.text('requests'), /Film 1/, when); };
    without('opened');
    await h.P.loadAllData(); await settle(); without('read again');
    h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed'));
    await h.P.loadAllData(); await settle(); without('after a change of the guard');
    assert.equal(h.count('issues'), 1);
    h.answers.issues = { results: [], pageInfo: { pages: 1 } };
    h.switchUser(); await h.P.loadAllData(); await settle();
    assert.match(h.text('issues'), /jellyseerr_no_issues_yet/, 'another user is asked for');
  });

test('the next visit of somebody who may not view issues starts without the section, and has it again once they may', async t => {
  const issues = deferred();
  const h = start(t, { answers: { issues: issues.promise }, saved: { requestsFilter: 'all', issuesFilter: 'open', noIssues: true } });
  void h.P.loadAllData(); await settle();
  assert.equal(h.box.querySelector('.je-issues-section'), null, 'no placeholders that go again');
  issues.resolve({ results: [], pageInfo: { pages: 1 } }); await settle();
  assert.match(h.text('issues'), /jellyseerr_no_issues_yet/);
  assert.equal(JSON.parse(h.window.localStorage.getItem('je-requests-view:alice')).noIssues, undefined);
});

test('somebody without a Seerr account is told so in the place of the requests: no filters, and no Try again, which could not help', async t => {
  const h = start(t, { answers: { requests: refused(404), issues: refused(404, 'unlinked') } });
  await h.P.loadAllData(); await settle();
  const section = h.box.querySelector('.je-requests-section');
  assert.equal(section.querySelector('.je-empty-state').textContent.trim(), 'jellyseerr_icon_no_user_tooltip');
  assert.equal(section.querySelectorAll('button').length, 0);
  h.answers.requests = refused(502, 'unreachable'); h.expectConsoleError('Failed to fetch requests');
  await h.P.loadAllData(); await settle();
  assert.match(h.text('requests'), /requests_requests_load_failed/);
  assert.ok(h.box.querySelector('.je-requests-section [data-action="retry"]'), 'a failure can be tried again');
  h.answers.requests = listOf([film(1)]);
  await h.P.loadAllData(); await settle();
  assert.match(h.text('requests'), /Film 1/, 'linked meanwhile');
});
