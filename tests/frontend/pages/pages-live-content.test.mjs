import test from 'node:test';
import assert from 'node:assert/strict';
import { liveFixture } from '../helpers/live.mjs';
import { deferred } from '../helpers/harness.mjs';
import { advance, settle } from '../helpers/runtime/clock.mjs';
import { changesIn } from '../helpers/on-screen.mjs';
import { PAGES, groupModules, inManifestOrder, realm } from '../helpers/standalone-pages.mjs';

// What the Calendar and Requests pages show follows their settings while somebody has them open (docs/rewrite/live.md): the
// week, filter, page and place they are at stay, nothing is asked for a setting that needs no answer, and what is on screen
// stays until a new answer is there. The server is `answers`; every question is counted.

async function openPage(t, name, answers, config, settings = {}) {
  const page = PAGES[name], live = liveFixture(), asked = [];
  const reply = async (path, options) => {
    const kind = Object.keys(answers).find(each => path.includes(each));
    asked.push(`${options?.method ?? 'GET'} ${path}`);
    if (!kind) throw new Error(`Unexpected question ${path}`);
    const value = answers[kind];
    return structuredClone(await (typeof value === 'function' ? value(path, options) : value));
  };
  const h = realm(t, { JE: {
    live: live.live, currentSettings: settings, hiddenContent: undefined, toast(message) { assert.fail(`said: ${message}`); },
    nativeTabs: { register() {}, unregister() {} }, core: { api: { plugin: reply, manager: {} } },
  } });
  h.window.ApiClient.ajax = ({ url }) => reply(url);
  h.JE.loader = { state: () => ({ [page.group]: 'ready' }), prefetch() {}, openPage: async (_id, show) => { show()?.(); return true; } };
  Object.assign(h.JE.pluginConfig, Object.fromEntries(Object.values(PAGES).map(each => [each.flag, each === page])), config);
  for (const file of inManifestOrder([...groupModules(page.group), ...groupModules(`${page.group}-entry`)])) h.load(file);
  page.startEntry(h.JE); page.start(h.JE);
  h.window.location.hash = page.address;
  page.show(h.JE);
  await settle();
  const box = h.document.getElementById(name === 'calendar' ? 'je-calendar-container' : 'je-downloads-container');
  asked.length = 0;
  return { ...h, live, asked, answers, box, text: (selector = '*') => [...box.querySelectorAll(selector)].map(each => each.textContent.trim()),
    /** An administrator saved `values`; `answers`: what the server answers may be another now. */
    async save(values, { answers: anew = false } = {}) {
      Object.assign(h.JE.pluginConfig, values);
      live.change({ config: Object.keys(values), answers: anew });
      await settle();
    } };
}

const refuse = status => () => { throw Object.assign(new Error('refused'), { status }); };
const today = new Date();
const at = (hour, day = 15) => new Date(today.getFullYear(), today.getMonth(), day, hour, 0, 0).toISOString();
const episode = (id, more = {}) => ({ id, type: 'Series', title: `Show ${id}`, releaseType: 'Episode', releaseDate: at(17), monitored: true, hasFile: false, source: 'Sonarr', ...more });
const eventsOf = (...events) => ({ events, errors: [] });
const calendar = (t, answers, config) => openPage(t, 'calendar', { '/arr/calendar?': eventsOf(episode('a')), '/arr/requests': { requests: [], totalPages: 1 }, ...answers }, config, { calendarDefaultViewMode: 'month' });
const titles = h => [...new Set([...h.box.querySelectorAll('[data-event-id]')].map(each => each.dataset.eventId))].sort();

test('calendar: how it looks changes without a question, in the month, view and filter the user is at', async t => {
  const h = await calendar(t, { '/arr/calendar?': path => eventsOf(...(path.includes(`start=${encodeURIComponent(new Date(today.getFullYear(), today.getMonth(), 1).toISOString())}`) ? [episode('a'), episode('b', { hasFile: true })] : [])) });
  h.JE.calendarPage.toggleFilter('Available'); await settle();
  assert.deepEqual(titles(h), ['b']);
  h.asked.length = 0;
  const month = h.text('.je-calendar-title'), first = () => h.text('.je-calendar-day-name, .je-calendar-weekday, .je-calendar-day-header')[0];
  const before = first(), clock = h.box.textContent;
  await h.save({ CalendarFirstDayOfWeek: 'Sunday' });
  assert.notEqual(first(), before);
  await h.save({ CalendarTimeFormat: '17:00/17:30' });
  assert.notEqual(h.box.textContent, clock); assert.match(h.box.textContent, /17:00/);
  assert.deepEqual([h.asked, titles(h), h.text('.je-calendar-title'), h.box.querySelector('.je-calendar-view-btn.active').textContent.trim()], [[], ['b'], month, 'calendar_month']);
});

test('calendar: the page has its name over the month, and Refresh there asks again', async t => {
  const h = await calendar(t, {});
  assert.deepEqual(h.text('h1 > *'), ['calendar_today', 'Kalender']);
  assert.deepEqual([...h.box.querySelectorAll('h2')].map(month => month.className), ['je-calendar-title']);
  const refresh = h.box.querySelector('.je-page-refresh'), late = deferred();
  h.answers['/arr/calendar?'] = late.promise;
  refresh.focus(); refresh.click(); await settle();
  assert.equal(h.asked.filter(path => path.includes('/arr/calendar?')).length, 1);
  assert.deepEqual([h.document.activeElement === refresh, refresh.classList.contains('je-page-refresh-spin')], [true, true], 'the same button turns until the answer is there');
  late.resolve(eventsOf(episode('a'), episode('b'))); await settle();
  assert.deepEqual([titles(h), refresh.getAttribute('aria-disabled')], [['a', 'b'], null]);
});

test('calendar: what the server answers may be another now: it asks once, shows what it had until then, and draws only what is new', async t => {
  const answer = { now: eventsOf(episode('a')) };
  const h = await calendar(t, { '/arr/calendar?': () => answer.now }, { CalendarFilterByLibraryAccess: true });
  const changes = changesIn(h, h.box);
  await h.save({}, { answers: true });
  assert.equal(changes.length, 0, 'the same answer: nothing is drawn');
  assert.equal(h.asked.filter(path => path.includes('/arr/calendar?')).length, 1, 'only the month on screen');
  const late = deferred(); answer.now = late.promise; h.asked.length = 0;
  await h.save({ CalendarFilterByLibraryAccess: false });
  assert.deepEqual(titles(h), ['a']);
  late.resolve(eventsOf(episode('a'), episode('other'))); await settle();
  assert.deepEqual(titles(h), ['a', 'other']);
});

test('calendar: marking what the user did asks for it, and the mark and its filter go with the setting', async t => {
  const h = await calendar(t, { '/arr/calendar?': path => ({ ...eventsOf(episode('a')), ...(path.includes('states=true') && { userData: [{ id: 'a', isFavorite: true, isWatched: false }] }) }) },
    { CalendarHighlightFavorites: false });
  const mark = () => h.text('.je-calendar-legend-item').some(text => /calendar_watchlist/.test(text));
  assert.equal(mark(), false);
  await h.save({ CalendarHighlightFavorites: true });
  assert.ok(h.asked.length && h.asked.filter(path => path.startsWith('GET /arr/calendar?')).every(path => path.includes('states=true')));
  assert.equal(mark(), true);
  await h.save({ CalendarHighlightFavorites: false });
  assert.equal(mark(), false);
});

test('calendar: requests that cannot be read are no reason to show nothing once Seerr is switched off', async t => {
  const h = await calendar(t, { '/arr/requests': refuse(502) }, { JellyseerrEnabled: true });
  h.expectConsoleWarn?.('Failed to fetch user requests');
  h.JE.calendarPage.toggleFilter('Requests'); await settle();
  assert.ok(h.box.querySelector('.je-calendar-error'));
  await h.save({ JellyseerrEnabled: false });
  assert.deepEqual([h.box.querySelector('.je-calendar-error'), titles(h)], [null, ['a']]);
});

test('calendar: somebody without a Seerr account who may see only what was requested is told why there is nothing, without Retry', async t => {
  const h = await calendar(t, { '/arr/requests': refuse(404) }, { JellyseerrEnabled: true, CalendarForceOnlyRequested: true });
  const said = () => [h.box.querySelector('.je-calendar-error').firstChild.textContent, h.box.querySelectorAll('.je-calendar-error button').length];
  assert.deepEqual(said(), ['jellyseerr_icon_no_user_tooltip', 0]);
  h.answers['/arr/requests'] = refuse(502); h.expectConsoleWarn?.('Failed to fetch user requests');
  await h.JE.calendarPage.refresh(); await settle();
  assert.deepEqual(said(), ['requests_requests_load_failed', 1]);
});

const film = (id, more = {}) => ({ id, title: `Film ${id}`, type: 'movie', requestStatus: 2, mediaStatus: 'Approved', ...more });
const requests = (t, answers, config) => openPage(t, 'requests', {
  '/arr/queue': { items: [{ id: 1, title: 'Coming down', status: 'Downloading', source: 'Sonarr' }] }, '/arr/history': { items: [{ id: 2, title: 'Came down', eventType: 'imported', date: at(1) }], totalPages: 1, visible: true },
  '/arr/requests': { requests: [film(1)], totalPages: 3, canApproveRequests: false }, '/jellyseerr/issue': { results: [], pageInfo: { pages: 1 } }, ...answers,
}, { JellyseerrEnabled: true, DownloadsShowHistory: true, DownloadsPageShowIssues: true, ShowDownloadsInRequests: true, DownloadsPagePollingEnabled: false, ...config });
const sections = h => [...h.box.querySelectorAll('.je-downloads-section')].map(each => /je-(\w+(?:-\w+)*)-section/.exec(each.className.replace('je-downloads-section', ''))[1]);

test('requests: its sections come and go with their settings; the others stay as they are and are not asked for', async t => {
  const h = await requests(t);
  const all = sections(h);
  assert.equal(all.length, 4);
  const card = h.box.querySelector('.je-requests-grid .je-request-card');
  for (const [name, section, question] of [['DownloadsShowHistory', 'history', '/arr/history'], ['DownloadsPageShowIssues', 'issues', '/jellyseerr/issue']]) {
    h.asked.length = 0;
    await h.save({ [name]: false });
    assert.deepEqual([sections(h), h.asked], [all.filter(each => each !== section), []], name);
    await h.save({ [name]: true });
    assert.deepEqual(sections(h), all, name);
    assert.deepEqual(h.asked.map(path => path.includes(question)), [true], `${name}: only what is new is asked for`);
  }
  assert.equal(h.box.querySelector('.je-requests-grid .je-request-card'), card);
});

test('requests: a section that is switched on after the page was open for long does not leave the others empty', async t => {
  const h = await requests(t, {}, { DownloadsShowHistory: false });
  const all = sections(h);
  await advance(31 * 60_000);
  assert.deepEqual(h.asked, [], 'Auto-Refresh is off');
  await h.save({ DownloadsShowHistory: true });
  assert.deepEqual(sections(h).sort(), [...all, 'history'].sort());
  assert.equal(h.box.querySelectorAll('.je-requests-grid .je-request-card').length, 1);
  assert.match(h.box.textContent, /Coming down[^]*Came down/);
});

test('requests: whose requests are shown changes in the filter and page the user is at, without an empty moment', async t => {
  const answer = { now: { requests: [film(1), film(2)], totalPages: 3, canApproveRequests: false } };
  const h = await requests(t, { '/arr/requests': () => answer.now });
  h.JE.downloadsPage.filterRequests('pending'); await settle();
  // (jsdom counts other columns once there is a grid, so the first step starts the list again.)
  for (let step = 0; step < 2; step++) { h.JE.downloadsPage.nextPage(); await settle(); }
  const late = deferred(); answer.now = late.promise; h.asked.length = 0;
  await h.save({ DownloadsFilterByUserRequests: true }, { answers: true });
  assert.equal(h.box.querySelectorAll('.je-requests-grid .je-request-card').length, 2);
  assert.equal(h.box.querySelector('.placeholders, .je-skeleton, [class*="skeleton"]'), null);
  late.resolve({ requests: [film(1)], totalPages: 3, canApproveRequests: false }); await settle();
  assert.equal(h.box.querySelectorAll('.je-requests-grid .je-request-card').length, 1);
  assert.match(h.asked.find(path => path.includes('/arr/requests')), /skip=(?!0&)\d+&filter=pending/);
  assert.equal(h.box.querySelector('.je-requests-tab.active').dataset.value, 'pending');
});

test('requests: the same answers after a change draw nothing', async t => {
  const h = await requests(t), changes = changesIn(h, h.box);
  await h.save({}, { answers: true });
  assert.equal(changes.length, 0);
});

test('requests: reading again by itself starts, stops and changes its pace with the settings', async t => {
  const h = await requests(t), reads = () => h.asked.filter(path => path.includes('/arr/queue')).length;
  await h.save({ DownloadsPollIntervalSeconds: 60 });
  await advance(300_000); assert.equal(reads(), 0);
  await h.save({ DownloadsPagePollingEnabled: true });
  assert.equal(reads(), 0, 'nothing is read for the setting itself');
  await advance(60_000); assert.equal(reads(), 1);
  await h.save({ DownloadsPollIntervalSeconds: 10 });
  await advance(10_000); assert.equal(reads(), 2);
  await h.save({ DownloadsPagePollingEnabled: false });
  await advance(300_000); assert.equal(reads(), 2);
});

test('requests: after the sign-in ended the open page says so, and shows its lists again after the next sign-in', async t => {
  const h = await requests(t, {}, { DownloadsPagePollingEnabled: true, DownloadsPollIntervalSeconds: 30 });
  const answers = { ...h.answers };
  for (const list of ['downloads', 'requests', 'issues', 'history']) h.expectConsoleError?.(`Failed to fetch ${list}`);
  for (const name of Object.keys(h.answers)) h.answers[name] = refuse(401);
  await advance(31_000);
  assert.deepEqual(h.text('.je-page-state').map(text => text.replace(/discovery_retry|Try again/, '')), Array(4).fill('error_signed_out'));
  Object.assign(h.answers, answers);
  await advance(31_000);
  assert.equal(h.box.textContent.includes('error_signed_out'), false);
  assert.equal(h.box.querySelectorAll('.je-requests-grid .je-request-card').length, 1);
});

const pendingList = (id, title) => ({ requests: [film(id, { title, requestStatus: 1, mediaStatus: 'Pending', canRemove: true })], totalPages: 1, canApproveRequests: true });
const requestButtons = h => [...h.box.querySelectorAll('.je-requests-section button[data-request-id]')];
const requestWrites = h => h.asked.filter(call => call.includes('/arr/requests') && !call.startsWith('GET /arr/requests?'));
const buttonLocked = button => button.getAttribute('aria-disabled') === 'true' && !button.disabled && button.hasAttribute('data-older');
const buttonFree = button => !button.disabled && button.getAttribute('aria-disabled') !== 'true' && !button.hasAttribute('data-older');

test('requests: after a setting changes what the server answers, the old list\'s buttons are locked until the new list is there', async t => {
  const answer = { now: () => pendingList(1, 'Old Seerr') };
  const h = await requests(t, { '/arr/requests': (path, options) => (options?.method ? { success: true } : answer.now(path, options)) });
  h.window.confirm = () => true;
  assert.deepEqual([requestButtons(h).length, requestButtons(h).every(buttonFree)], [4, true]);
  // Even with focus on an old button, locking happens at once and the new list is not held back.
  h.box.querySelector('.je-request-approve-btn').focus();

  const late = deferred();
  answer.now = () => late.promise;
  h.asked.length = 0;
  await h.save({}, { answers: true });
  assert.match(h.box.textContent, /Old Seerr/);
  assert.deepEqual([requestButtons(h).length, requestButtons(h).every(buttonLocked)], [4, true]);
  requestButtons(h).forEach(button => button.click());
  await settle();
  assert.deepEqual(requestWrites(h), []);

  late.resolve(pendingList(1, 'New Seerr'));
  await settle();
  assert.match(h.box.textContent, /New Seerr/);
  assert.deepEqual([requestButtons(h).length, requestButtons(h).every(buttonFree)], [4, true]);
  answer.now = () => pendingList(1, 'New Seerr');
  h.box.querySelector('.je-request-approve-btn').click();
  await settle();
  assert.deepEqual(requestWrites(h), ['POST /arr/requests/1/approve']);
});

test('requests: when the new list after a setting change cannot be read, the old buttons stay locked and come back once it is', async t => {
  const answer = { now: () => pendingList(1, 'Old Seerr') };
  const h = await requests(t, { '/arr/requests': (path, options) => (options?.method ? { success: true } : answer.now(path, options)) });
  h.window.confirm = () => true;

  // When the old list stays under the notice, its buttons stay locked until a new list is read.
  answer.now = refuse(503);
  h.expectConsoleError('Failed to fetch requests');
  h.asked.length = 0;
  await h.save({}, { answers: true });
  assert.match(h.box.querySelector('.je-requests-section').textContent, /requests_requests_load_failed.*Old Seerr/s);
  assert.deepEqual([requestButtons(h).length, requestButtons(h).every(buttonLocked)], [4, true]);
  requestButtons(h).forEach(button => button.click());
  await settle();
  assert.deepEqual(requestWrites(h), []);

  answer.now = () => pendingList(2, 'After retry');
  h.box.querySelector('.je-requests-section [data-action="retry"]').click();
  await settle();
  assert.equal(h.box.querySelectorAll('.je-requests-section .je-not-updated:not([hidden])').length, 0);
  assert.match(h.box.textContent, /After retry/);
  assert.deepEqual([requestButtons(h).length, requestButtons(h).every(buttonFree)], [4, true]);
  h.box.querySelector('.je-request-approve-btn').click();
  await settle();
  assert.deepEqual(requestWrites(h), ['POST /arr/requests/2/approve']);

  // Once the loader marks earlier answers outdated, a failed read replaces the old list and Try again brings the buttons back.
  h.live.live.kept.since = Infinity;
  answer.now = refuse(503);
  h.expectConsoleError('Failed to fetch requests');
  h.asked.length = 0;
  await h.save({}, { answers: true });
  assert.doesNotMatch(h.box.textContent, /After retry/);
  assert.match(h.box.querySelector('.je-requests-section').textContent, /requests_requests_load_failed/);
  assert.equal(requestButtons(h).length, 0);

  answer.now = () => pendingList(3, 'New Seerr');
  h.box.querySelector('.je-requests-section [data-action="retry"]').click();
  await settle();
  assert.match(h.box.textContent, /New Seerr/);
  assert.deepEqual([requestButtons(h).length, requestButtons(h).every(buttonFree)], [4, true]);
  h.box.querySelector('.je-request-approve-btn').click();
  await settle();
  assert.deepEqual(requestWrites(h), ['POST /arr/requests/3/approve']);
});

test('requests: another section switched on while the new requests are still loading does not leave the buttons locked', async t => {
  const answer = { now: () => pendingList(1, 'Old Seerr') };
  const h = await requests(t, { '/arr/requests': (path, options) => (options?.method ? { success: true } : answer.now(path, options)) }, { DownloadsShowHistory: false });
  const late = deferred();
  answer.now = () => late.promise;
  h.asked.length = 0;

  await h.save({}, { answers: true });
  assert.match(h.box.textContent, /Old Seerr/);
  // Second setting change turns History on while /arr/requests is still open.
  await h.save({ DownloadsShowHistory: true });
  assert.match(h.box.textContent, /Came down/);

  answer.now = () => pendingList(1, 'New Seerr');
  late.resolve(pendingList(1, 'New Seerr'));
  await settle();
  assert.match(h.box.textContent, /New Seerr/);
  assert.deepEqual([requestButtons(h).length, requestButtons(h).every(buttonFree)], [4, true]);
  h.box.querySelector('.je-request-approve-btn').click();
  await settle();
  assert.deepEqual(requestWrites(h), ['POST /arr/requests/1/approve']);
});

test('requests: a focused Approve button keeps focus while locked by a live setting change and once unlocked', async t => {
  const answer = { now: () => pendingList(1, 'Old Seerr') };
  const h = await requests(t, { '/arr/requests': (path, options) => (options?.method ? { success: true } : answer.now(path, options)) });
  const approve = h.box.querySelector('.je-request-approve-btn');
  approve.focus();
  assert.equal(h.document.activeElement, approve);

  const late = deferred();
  answer.now = () => late.promise;
  h.asked.length = 0;
  await h.save({}, { answers: true });
  assert.equal(h.document.activeElement, approve, 'focus stays on the locked Approve button');
  assert.deepEqual([requestButtons(h).length, requestButtons(h).every(buttonLocked)], [4, true]);
  approve.click();
  await settle();
  assert.deepEqual(requestWrites(h), []);

  answer.now = () => pendingList(1, 'New Seerr');
  late.resolve(pendingList(1, 'New Seerr'));
  await settle();
  assert.equal(h.document.activeElement, approve, 'focus stays on the same Approve button once unlocked');
  assert.deepEqual([requestButtons(h).length, requestButtons(h).every(buttonFree)], [4, true]);
  approve.click();
  await settle();
  assert.deepEqual(requestWrites(h), ['POST /arr/requests/1/approve']);
});

test('requests: changing only DownloadsHistoryAdminOnly does not lock the request buttons', async t => {
  const answer = { now: () => pendingList(1, 'Current Seerr') };
  const h = await requests(t, { '/arr/requests': (path, options) => (options?.method ? { success: true } : answer.now(path, options)) });
  const late = deferred();
  answer.now = () => late.promise;
  h.asked.length = 0;

  await h.save({ DownloadsHistoryAdminOnly: true });
  assert.deepEqual([requestButtons(h).length, requestButtons(h).every(buttonFree)], [4, true]);
  h.box.querySelector('.je-request-approve-btn').click();
  await settle();
  assert.deepEqual(requestWrites(h), ['POST /arr/requests/1/approve']);
  late.resolve(pendingList(1, 'Current Seerr'));
  await settle();
});
