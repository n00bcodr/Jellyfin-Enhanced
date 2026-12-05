import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred, jsonResponse, plain } from '../helpers/harness.mjs';

const ITEM = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

const EPISODE_CTX = {
  kind: 'episode', service: 'sonarr', name: 'Show', seasonNumber: 1, episodeNumber: 2, hasIdentity: true, serviceConfigured: true,
  supportsInteractive: true, canManage: true, addableInstances: [], errors: [],
  targets: [
    { instanceName: 'TV', service: 'sonarr', monitored: true, hasFile: false },
    { instanceName: 'Backup TV', service: 'sonarr', monitored: false, hasFile: true },
  ],
};
const MOVIE_CTX = {
  kind: 'movie', service: 'radarr', name: 'The Movie', seasonNumber: null, episodeNumber: null, hasIdentity: true, serviceConfigured: true,
  supportsInteractive: true, canManage: true, addableInstances: ['4k'], errors: [],
  targets: [{ instanceName: 'movies', service: 'radarr', monitored: true, hasFile: true }],
};
const PARTIAL = {
  items: [{ instanceName: 'TV', service: 'sonarr', status: 'importing', progress: 42.37, timeRemaining: '00:05:09', seasonNumber: 1, episodeNumber: 2, title: 'PRIVATE.DOWNLOADER.RELEASE.NAME' }],
  errors: [{ instanceName: 'Backup TV', reason: 'page 1: network error' }],
  isComplete: false,
};
const EMPTY = { items: [], errors: [], isComplete: true };
const RADARR_OPTIONS = {
  service: 'radarr', instanceName: '4k', error: null,
  qualityProfiles: [{ id: 4, name: 'HD' }, { id: 6, name: 'UHD' }],
  rootFolders: [{ path: '/movies', freeSpace: 5 * 1024 ** 3 }, { path: '/m2', freeSpace: 0 }],
  minimumAvailabilityOptions: ['announced', 'inCinemas', 'released'],
};

/** A fetch that only ends when its signal aborts (as a browser's does). */
const hang = ({ signal }) => new Promise((resolve, reject) => {
  signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
});

/**
 * Manage over the real UI kit, API client and arr Search core, with fetch faked: `routes` maps a
 * path (after /JellyfinEnhanced) to a response or a function of the request; requests are recorded.
 * Polling is slow unless a test sets `timing`.
 */
function setup(t, { config = {}, routes = {}, timing = { pollMs: 60000, maxPolls: 60 }, html = '' } = {}) {
  const requests = [];
  const userChange = new Map();
  const session = { epoch: 1 };
  const openedPages = [];
  const h = createHarness({
    html,
    JE: {
      pluginConfig: { ArrSearchEnabled: true, ArrSearchManageEnabled: true, ToastDuration: 1500, RadarrInstances: [{ Name: 'movies', Url: 'http://r', Enabled: true }], SonarrInstances: [{ Name: 'TV', Url: 'http://s', Enabled: true }], ...config },
      t: (key, params) => params ? `${key}:${Object.values(params).join('|')}` : key,
      helpers: { isAdmin: () => true },
      session: { getEpoch: () => session.epoch, isCurrent: e => e === session.epoch, onUserChange: (name, fn) => userChange.set(name, fn) },
      loader: { openPage: (id, resolver) => openedPages.push([id, typeof resolver]) },
      internals: { features: {} },
    },
    fetch: async (url, init = {}) => {
      const u = new URL(url);
      const path = u.pathname.replace(/^\/JellyfinEnhanced/, '');
      const request = { path, query: Object.fromEntries(u.searchParams), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null, signal: init.signal };
      requests.push(request);
      const route = routes[path];
      if (route === undefined) return jsonResponse({ error: 'no route' }, 404);
      const value = typeof route === 'function' ? await route(request) : route;
      return value instanceof Response ? value : jsonResponse(value);
    },
  });
  t.after(() => h.close());
  for (const file of ['enhanced/config.js', 'core/navigation.js', 'core/ui-kit.js', 'core/api-client.js', 'arr/search/arr-search-core.js', 'arr/search/arr-search-manage.js']) h.load(file);
  const P = h.JE.internals.arrSearch;
  P.timing = { ...timing };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  /** Wait until cond() holds (polling every 2 ms), failing after a second. */
  const until = async (cond, what = 'condition') => {
    for (let i = 0; i < 500; i++) { if (cond()) return; await wait(2); }
    assert.fail(`timed out waiting for ${what}`);
  };
  const dialog = () => h.document.querySelector('.je-as-dialog');
  const body = () => dialog().querySelector('.je-as-body');
  const foot = () => dialog().querySelector('.je-as-foot');
  const status = () => dialog().querySelector('.je-as-status');
  const calls = path => requests.filter(r => r.path === path);
  const toasts = () => Array.from(h.document.querySelectorAll('.jellyfin-enhanced-toast')).map(el => el.innerHTML);
  const footTexts = () => Array.from(foot().querySelectorAll('button')).map(b => b.textContent);
  /** Open Manage and wait until the first load has drawn something other than the spinner. */
  const open = async (opener = null) => {
    const handle = P.openManage(ITEM, opener);
    await until(() => !handle.body.querySelector('.je-as-spinner'), 'Manage to load');
    return handle;
  };
  const setVisibility = value => {
    Object.defineProperty(h.document, 'visibilityState', { configurable: true, get: () => value });
    h.document.dispatchEvent(new h.window.Event('visibilitychange'));
  };
  const click = el => el.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  /** Close every dialog and let its history step settle. */
  const done = async () => { P.closeAll(); await wait(30); };
  const switchUser = () => { session.epoch += 1; for (const fn of userChange.values()) fn(); };
  return { ...h, P, requests, wait, until, dialog, body, foot, status, calls, toasts, footTexts, open, setVisibility, click, done, openedPages, switchUser };
}

test('status rows show the lifecycle chip, a labelled progress bar and meta under the context name; never a release title; degraded notice for tracking instances', async t => {
  const s = setup(t, { routes: { '/arr/search/context': EPISODE_CTX, '/arr/search/status': PARTIAL } });
  const handle = s.P.openManage(ITEM);
  assert.equal(s.dialog().querySelector('.je-as-title').textContent, 'dnsarr_search_manage');
  assert.equal(s.dialog().querySelector('.je-as-subtitle').textContent, 'arr_search_loading');
  assert.ok(handle.body.querySelector('.je-as-spinner'));
  await s.until(() => !handle.body.querySelector('.je-as-spinner'));
  assert.equal(s.dialog().querySelector('.je-as-subtitle').textContent, 'Show · S01E02', 'U4: the shared subtitle');
  assert.deepEqual(s.calls('/arr/search/context').map(r => r.query.itemId), [ITEM]);
  assert.deepEqual(s.calls('/arr/search/status').map(r => r.query.itemId), [ITEM]);

  const progress = s.body().querySelector('.je-as-progress');
  assert.equal(progress.querySelector('.je-as-section-title').textContent, 'requests_downloads');
  const row = progress.querySelector('.je-as-q');
  assert.equal(row.querySelector('.je-as-q-title').textContent, 'S01E02');
  assert.equal(row.querySelector('.je-as-chip').textContent, 'downloads_status_importing');
  const bar = row.querySelector('[role="progressbar"]');
  assert.deepEqual(['aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-label'].map(a => bar.getAttribute(a)), ['0', '100', '42.4', 'arr_search_progress:42.4']);
  assert.equal(bar.querySelector('.je-as-bar-fill').style.width, '42.37%');
  assert.deepEqual(Array.from(row.querySelectorAll('.je-as-q-meta span')).map(e => e.textContent), ['42%', 'arr_search_time_remaining:5m 9s', 'Sonarr · TV']);
  assert.ok(!s.dialog().textContent.includes('PRIVATE'), 'no downloader title is ever shown');

  const notice = progress.querySelector('.je-as-notice');
  assert.equal(notice.getAttribute('role'), 'status');
  assert.match(notice.textContent, /arr_search_status_degraded/);
  assert.deepEqual(Array.from(notice.querySelectorAll('.je-as-errors div')).map(e => e.textContent), ['Backup TV: page 1: network error']);

  // Tracked instances: scope label (U4), per-instance aria-label (U9), file badge (U13).
  const targets = Array.from(s.body().querySelectorAll('.je-as-target'));
  assert.equal(targets.length, 2);
  const sw = targets[0].querySelector('input[role="switch"]');
  assert.equal(sw.checked, true);
  assert.equal(sw.getAttribute('aria-label'), 'arr_search_monitored_in:TV');
  assert.equal(targets[0].querySelector('.je-as-switch').textContent, 'arr_search_monitor_scope_episode');
  assert.equal(targets[0].querySelector('.je-as-badge'), null);
  assert.equal(targets[1].querySelector('.je-as-badge-ok').textContent, 'arr_search_has_file');
  assert.equal(targets[1].querySelector('input[role="switch"]').checked, false);
  assert.deepEqual(s.footTexts(), ['searcharr_search_search_now'], 'View in Downloads needs the Downloads page');
  assert.equal(s.document.activeElement, sw, 'focus moves to the first control once loaded');
  await s.done();
});

test('progress null shows no bar and no 0 %; a movie row is titled by the context; A7 states; errors of instances that do not track the item are not shown (K18)', async t => {
  let answer = { items: [{ instanceName: 'movies', service: 'radarr', status: 'queued', progress: null, timeRemaining: null }], errors: [], isComplete: true };
  const s = setup(t, { routes: { '/arr/search/context': MOVIE_CTX, '/arr/search/status': () => answer } });
  await s.open();
  const row = s.body().querySelector('.je-as-q');
  assert.equal(row.querySelector('.je-as-q-title').textContent, 'The Movie');
  assert.equal(row.querySelector('[role="progressbar"]'), null);
  assert.ok(!s.body().textContent.includes('0%'));
  assert.deepEqual(Array.from(row.querySelectorAll('.je-as-q-meta span')).map(e => e.textContent), ['Radarr · movies']);
  assert.equal(s.body().querySelector('.je-as-notice'), null);
  assert.equal(s.body().querySelector('.je-as-target .je-as-switch').textContent, 'arr_search_monitor_scope_movie');

  // An instance that does not track the movie failed: the answer still counts as complete (K18).
  answer = { items: [{ instanceName: 'movies', service: 'radarr', status: 'importBlocked', progress: 100 }], errors: [{ instanceName: 'other', reason: 'down' }], isComplete: false };
  await s.open();
  assert.equal(s.body().querySelector('.je-as-chip').textContent, 'arr_search_status_import_blocked');
  assert.equal(s.body().querySelector('.je-as-notice'), null);
  assert.ok(!s.body().textContent.includes('other: down'));

  // An aggregate row (named after the service) and a missing isComplete are degraded.
  answer = { items: [{ instanceName: 'movies', service: 'radarr', status: 'importpending', progress: 100 }], errors: [{ instanceName: 'Radarr', reason: 'status response is limited to 500 rows' }], isComplete: false };
  await s.open();
  assert.equal(s.body().querySelector('.je-as-chip').textContent, 'arr_search_status_import_pending');
  assert.deepEqual(Array.from(s.body().querySelectorAll('.je-as-notice .je-as-errors div')).map(e => e.textContent), ['Radarr: status response is limited to 500 rows']);
  answer = { items: [] };
  await s.open();
  assert.ok(s.body().querySelector('.je-as-notice'), 'missing isComplete is not a success');
  assert.ok(!s.body().textContent.includes('arr_search_queue_empty'));
  await s.done();
});

test('a season pack folds into one row (K19); season scope, episode counts (U13)', async t => {
  const ep = e => ({ instanceName: 'TV', service: 'sonarr', status: 'downloading', progress: 30, seasonNumber: 1, episodeNumber: e, timeRemaining: '01:02:03' });
  const ctx = { ...EPISODE_CTX, kind: 'season', episodeNumber: null, targets: [{ instanceName: 'TV', service: 'sonarr', monitored: true, hasFile: true, episodeFileCount: 4, episodeCount: 10 }] };
  const s = setup(t, { routes: { '/arr/search/context': ctx, '/arr/search/status': { items: [ep(3), ep(1), ep(2), ep(4)], errors: [], isComplete: true } } });
  await s.open();
  assert.equal(s.dialog().querySelector('.je-as-subtitle').textContent, 'Show · arr_search_season:1');
  const rows = s.body().querySelectorAll('.je-as-q');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].querySelector('.je-as-q-title').textContent, 'arr_search_season_pack:1|4');
  const target = s.body().querySelector('.je-as-target');
  assert.equal(target.querySelector('.je-as-badge').textContent, 'arr_search_episode_counts:4|10');
  assert.equal(target.querySelector('.je-as-badge-ok'), null, 'not every episode is there');
  assert.equal(target.querySelector('.je-as-switch').textContent, 'arr_search_monitor_scope_season');
  await s.done();
});

test('a context failure aborts the status sibling and shows the error (A11); a context timeout is an error, not a spinner (K1); closing shows nothing', async t => {
  let context = () => jsonResponse({ error: 'context unavailable' }, 400);
  const s = setup(t, { routes: { '/arr/search/context': req => context(req), '/arr/search/status': hang } });
  const handle = await s.open();
  const statusReq = s.calls('/arr/search/status')[0];
  assert.equal(statusReq.signal.aborted, true, 'the status read was aborted');
  assert.equal(handle.body.querySelector('.je-as-msg-error').textContent, 'errorcontext unavailable');
  assert.deepEqual(s.footTexts(), []);

  context = hang;
  s.P.TIMEOUTS.context = 5;
  const second = await s.open();
  assert.equal(second.body.querySelector('.je-as-msg-error').textContent, 'errorarr_search_timeout');
  assert.equal(s.calls('/arr/search/status').at(-1).signal.aborted, true);
  s.P.TIMEOUTS.context = 30000;

  // Closed while loading: both reads are aborted and nothing is drawn.
  const third = s.P.openManage(ITEM);
  await s.until(() => s.calls('/arr/search/context').length === 3 && s.calls('/arr/search/status').length === 3);
  await third.close();
  await s.wait(10);
  assert.equal(s.calls('/arr/search/context').at(-1).signal.aborted, true);
  assert.equal(s.calls('/arr/search/status').at(-1).signal.aborted, true);
  assert.equal(third.body.querySelector('.je-as-msg-error'), null);
  await s.done();
});

test('a status read that times out on load still shows the context, with the refresh-failed notice', async t => {
  const s = setup(t, { routes: { '/arr/search/context': EPISODE_CTX, '/arr/search/status': hang } });
  s.P.TIMEOUTS.status = 5;
  await s.open();
  assert.equal(s.body().querySelectorAll('.je-as-target').length, 2);
  assert.match(s.body().querySelector('.je-as-progress').textContent, /arr_search_status_refresh_failed/);
  assert.doesNotMatch(s.body().querySelector('.je-as-progress').textContent, /arr_search_status_degraded|arr_search_queue_empty/, 'one notice, and no empty-queue claim');
  await s.done();
});

test('polling pauses while the tab is hidden, polls at once when visible again, and close aborts and stops it', async t => {
  let n = 0;
  const s = setup(t, { timing: { pollMs: 5, maxPolls: 60 }, routes: { '/arr/search/context': EPISODE_CTX, '/arr/search/status': req => (++n === 1 ? PARTIAL : hang(req)) } });
  s.setVisibility('hidden');
  const handle = await s.open();
  await s.wait(60);
  assert.equal(s.calls('/arr/search/status').length, 1, 'no polls while hidden');
  s.setVisibility('visible');
  await s.until(() => s.calls('/arr/search/status').length === 2, 'the immediate poll');
  const active = s.calls('/arr/search/status')[1].signal;
  assert.equal(active.aborted, false);
  await handle.close();
  assert.equal(active.aborted, true, 'close aborts the poll in flight');
  await s.wait(60);
  assert.equal(s.calls('/arr/search/status').length, 2, 'and no poll follows');
  await s.done();
});

test('a failed poll keeps the last rows and says the refresh failed', async t => {
  let n = 0;
  const s = setup(t, { timing: { pollMs: 5, maxPolls: 1 }, routes: { '/arr/search/context': EPISODE_CTX, '/arr/search/status': () => (++n === 1 ? PARTIAL : jsonResponse({ error: 'nope' }, 400)) } });
  await s.open();
  await s.until(() => s.body().textContent.includes('arr_search_status_refresh_failed'), 'the refresh-failed notice');
  assert.equal(s.calls('/arr/search/status').length, 2);
  assert.equal(s.body().querySelector('.je-as-chip').textContent, 'downloads_status_importing', 'the last rows stay');
  assert.equal(s.body().querySelector('.je-as-progress [role="status"]').textContent, 'errorarr_search_status_refresh_failed');
  await s.done();
});

test('the poll budget is maxPolls after the initial read, then nothing', async t => {
  const s = setup(t, { timing: { pollMs: 2, maxPolls: 3 }, routes: { '/arr/search/context': EPISODE_CTX, '/arr/search/status': EMPTY } });
  await s.open();
  await s.until(() => s.calls('/arr/search/status').length === 4, 'four status reads');
  await s.wait(60);
  assert.equal(s.calls('/arr/search/status').length, 4);
  await s.done();
});

test('an untracked season never polls, has no Search now, and points to the series (U13)', async t => {
  const ctx = { ...EPISODE_CTX, kind: 'season', episodeNumber: null, targets: [], errors: [{ instanceName: 'TV', reason: 'Series not found' }] };
  const s = setup(t, { timing: { pollMs: 2, maxPolls: 5 }, routes: { '/arr/search/context': ctx, '/arr/search/status': EMPTY } });
  await s.open();
  await s.wait(40);
  assert.equal(s.calls('/arr/search/status').length, 1);
  assert.match(s.body().textContent, /arr_search_not_tracked/);
  assert.equal(s.body().querySelector('.je-as-hint').textContent, 'arr_search_add_series_hint_season');
  assert.deepEqual(Array.from(s.body().querySelectorAll('.je-as-errors div')).map(e => e.textContent), ['TV: Series not found']);
  assert.ok(!s.body().textContent.includes('arr_search_queue_empty'));
  assert.deepEqual(s.footTexts(), []);
  await s.done();
});

test('guards: not an arr item, no identity, not configured', async t => {
  let ctx = { ...MOVIE_CTX, kind: 'unknown', service: null };
  const s = setup(t, { routes: { '/arr/search/context': () => ctx, '/arr/search/status': EMPTY } });
  await s.open();
  assert.equal(s.body().textContent, 'infoarr_search_not_arr_item');
  ctx = { ...MOVIE_CTX, hasIdentity: false };
  await s.open();
  assert.equal(s.body().textContent, 'infoarr_search_no_identity');
  ctx = { ...MOVIE_CTX, serviceConfigured: false };
  await s.open();
  assert.equal(s.body().textContent, 'infoarr_search_service_not_configured');
  assert.deepEqual(s.footTexts(), []);
  await s.done();
});

test('the Monitored switch: named instance and explicit boolean (A2), success in the status line, failure and unknown outcome revert, a late result is a toast (U11)', async t => {
  let monitor = null;
  const s = setup(t, { routes: { '/arr/search/context': EPISODE_CTX, '/arr/search/status': EMPTY, '/arr/search/monitor': req => monitor(req) } });
  await s.open();
  const switches = () => Array.from(s.body().querySelectorAll('input[role="switch"]'));
  const gate = deferred();
  monitor = () => gate.promise;
  switches()[0].click();
  assert.equal(switches()[0].disabled, true, 'disabled while the write is out');
  gate.resolve({ dispatched: [{ instanceName: 'TV', commandName: 'unmonitor' }], errors: [] });
  await s.until(() => !switches()[0].disabled);
  assert.deepEqual(s.calls('/arr/search/monitor').map(r => r.body), [{ itemId: ITEM, monitored: false, instanceName: 'TV' }]);
  assert.equal(switches()[0].checked, false);
  assert.ok(s.status().classList.contains('je-as-status-success'));
  assert.equal(s.status().querySelector('.je-as-status-text').textContent, 'arr_search_monitor_off');
  assert.deepEqual(s.toasts(), [], 'no toast while the dialog is open (U1)');

  // Every instance failed: revert and say why (escaped).
  monitor = () => ({ dispatched: [], errors: [{ instanceName: 'Backup TV', reason: '<b>HTTP 500</b>' }] });
  switches()[1].click();
  await s.until(() => s.status().classList.contains('je-as-status-error'));
  assert.equal(switches()[1].checked, false, 'reverted');
  assert.equal(switches()[1].disabled, false);
  assert.equal(s.status().querySelector('.je-as-status-text').textContent, 'Backup TV: <b>HTTP 500</b>');
  assert.equal(s.status().querySelector('b'), null);
  assert.deepEqual(s.calls('/arr/search/monitor').at(-1).body, { itemId: ITEM, monitored: true, instanceName: 'Backup TV' });

  // A client timeout is an unknown outcome (A8): a warning, and the switch shows the last confirmed state.
  monitor = hang;
  s.P.TIMEOUTS.monitor = 5;
  switches()[1].click();
  await s.until(() => s.status().classList.contains('je-as-status-warning'));
  assert.equal(s.status().querySelector('.je-as-status-text').textContent, 'arr_search_outcome_unknown');
  assert.equal(switches()[1].checked, false);
  s.P.TIMEOUTS.monitor = 60000;

  // Closed before the answer: the result arrives as a toast.
  const late = deferred();
  monitor = () => late.promise;
  switches()[0].click();
  await s.until(() => s.calls('/arr/search/monitor').length === 4);
  s.dialog().querySelector('.je-as-x').dispatchEvent(new s.window.MouseEvent('click', { bubbles: true }));
  assert.equal(s.dialog(), null);
  late.resolve({ dispatched: [{ instanceName: 'TV', commandName: 'monitor' }], errors: [] });
  await s.until(() => s.toasts().length === 1, 'the late toast');
  assert.deepEqual(s.toasts(), ['arr_search_monitor_on']);
  await s.done();
});

test('Search now: one POST to every instance, the result in the status line, then "waiting for the arr" until a row appears or three polls pass (U5)', async t => {
  let rows = [];
  const s = setup(t, { routes: { '/arr/search/context': EPISODE_CTX, '/arr/search/status': () => ({ items: rows, errors: [], isComplete: true }), '/arr/search/auto': { dispatched: [{ instanceName: 'TV', commandName: 'EpisodeSearch' }], errors: [] } } });
  await s.open();
  assert.match(s.body().querySelector('.je-as-progress').textContent, /arr_search_queue_empty/);
  const button = s.foot().querySelector('.je-as-btn-primary');
  s.click(button);
  assert.equal(button.disabled, true);
  await s.until(() => s.calls('/arr/search/status').length === 2, 'the immediate poll');
  await s.until(() => !button.disabled);
  assert.deepEqual(s.calls('/arr/search/auto').map(r => r.body), [{ itemId: ITEM, instanceName: null }]);
  assert.equal(s.status().querySelector('.je-as-status-text').textContent, 'arr_search_started:1');
  const progress = () => s.body().querySelector('.je-as-progress').textContent;
  await s.until(() => s.calls('/arr/search/status').length === 2 && progress().includes('arr_search_waiting_for_arr'));
  // Drive the next polls by hand: a tab that becomes visible polls at once.
  for (const expected of [3, 4]) {
    s.setVisibility('hidden');
    s.setVisibility('visible');
    await s.until(() => s.calls('/arr/search/status').length === expected);
    await s.wait(5);
  }
  assert.match(progress(), /arr_search_queue_empty/, 'three empty polls later the queue is empty');
  assert.ok(!progress().includes('arr_search_waiting_for_arr'));

  s.click(s.foot().querySelector('.je-as-btn-primary'));
  await s.until(() => progress().includes('arr_search_waiting_for_arr'));
  rows = [{ instanceName: 'TV', service: 'sonarr', status: 'queued', progress: 0, seasonNumber: 1, episodeNumber: 2 }];
  s.setVisibility('hidden');
  s.setVisibility('visible');
  await s.until(() => s.body().querySelector('.je-as-q'), 'the queue row');
  assert.ok(!progress().includes('arr_search_waiting_for_arr'));
  assert.equal(s.body().querySelector('.je-as-chip').textContent, 'downloads_status_queued');
  await s.done();
});

test('View in Downloads shows only with the Downloads page and rows; it closes the dialog and opens that page', async t => {
  let answer = EMPTY;
  const s = setup(t, { config: { DownloadsPageEnabled: true }, routes: { '/arr/search/context': EPISODE_CTX, '/arr/search/status': () => answer } });
  await s.open();
  assert.deepEqual(s.footTexts(), ['searcharr_search_search_now']);
  answer = PARTIAL;
  const handle = await s.open();
  assert.deepEqual(s.footTexts(), ['searcharr_search_search_now', 'downloadarr_search_view_downloads']);
  s.click(Array.from(s.foot().querySelectorAll('button'))[1]);
  await s.until(() => s.openedPages.length === 1, 'the Downloads page');
  assert.deepEqual(s.openedPages, [['requests-page', 'function']]);
  assert.equal(handle.isActive(), false);
  assert.equal(s.dialog(), null);

  s.JE.pluginConfig.DownloadsPageEnabled = false;
  await s.open();
  assert.deepEqual(s.footTexts(), ['searcharr_search_search_now']);
  await s.done();
});

test('Add (Radarr): footer cleared while options load, defaults and associated labels, Cancel reloads, success reports and reloads (U9)', async t => {
  let options = () => RADARR_OPTIONS;
  const s = setup(t, { routes: { '/arr/search/context': MOVIE_CTX, '/arr/search/status': EMPTY, '/arr/search/add-options': req => options(req), '/arr/search/add': ({ body }) => ({ ok: true, arrId: 9, echo: body }) } });
  await s.open();
  const addButton = () => s.body().querySelector('.je-as-section:last-child .je-as-btn');
  assert.equal(addButton().getAttribute('aria-label'), 'arr_search_add_to_named:4k');
  const gate = deferred();
  options = () => gate.promise.then(() => RADARR_OPTIONS);
  s.click(addButton());
  await s.until(() => s.calls('/arr/search/add-options').length === 1);
  assert.ok(s.body().querySelector('.je-as-spinner'), 'spinner while the options load');
  assert.deepEqual(s.footTexts(), [], 'footer cleared while the options load');
  assert.deepEqual(plain(s.calls('/arr/search/add-options')[0].query), { itemId: ITEM, instanceName: '4k' });
  gate.resolve();
  await s.until(() => s.body().querySelector('.je-as-form'));

  const form = s.body().querySelector('.je-as-form');
  assert.equal(form.querySelector('.je-as-form-title').textContent, 'arr_search_add_to_named:4k');
  const fields = Array.from(form.querySelectorAll('.je-as-field'));
  assert.deepEqual(fields.map(f => f.querySelector('label').textContent), ['arr_search_quality_profile', 'arr_search_root_folder', 'arr_search_min_availability']);
  for (const f of fields) assert.equal(f.querySelector('label').htmlFor, f.querySelector('select').id, 'label associated');
  const [quality, root, avail] = fields.map(f => f.querySelector('select'));
  assert.equal(quality.value, '4');
  assert.equal(root.value, '/movies');
  assert.deepEqual(Array.from(root.options).map(o => o.textContent), ['arr_search_root_folder_free:/movies|5.00 GB', '/m2']);
  assert.equal(avail.value, 'released');
  assert.deepEqual(Array.from(avail.options).map(o => o.textContent), ['arr_search_availability_announced', 'arr_search_availability_in_cinemas', 'arr_search_availability_released']);
  assert.equal(form.querySelectorAll('input[type="checkbox"]').length, 2);
  assert.ok(Array.from(form.querySelectorAll('input[type="checkbox"]')).every(c => c.checked));
  assert.deepEqual(s.footTexts(), ['arrow_backarr_search_cancel', 'addarr_search_add']);
  assert.equal(s.document.activeElement, quality, 'focus on the first field');

  // Cancel goes back to the main view (a fresh load).
  s.click(s.foot().querySelectorAll('button')[0]);
  await s.until(() => s.calls('/arr/search/context').length === 2 && s.body().querySelector('.je-as-target'));

  options = () => RADARR_OPTIONS;
  s.click(addButton());
  await s.until(() => s.body().querySelector('.je-as-form'));
  const q = s.body().querySelector('.je-as-form select');
  q.value = '6';
  q.dispatchEvent(new s.window.Event('change', { bubbles: true }));
  s.click(s.foot().querySelectorAll('button')[1]);
  await s.until(() => s.calls('/arr/search/context').length === 3 && s.body().querySelector('.je-as-target'), 'the reload after the add');
  assert.deepEqual(s.calls('/arr/search/add').map(r => r.body), [{ itemId: ITEM, instanceName: '4k', qualityProfileId: 6, rootFolderPath: '/movies', monitored: true, searchOnAdd: true, minimumAvailability: 'released', seriesType: null }]);
  assert.equal(s.status().querySelector('.je-as-status-text').textContent, 'arr_search_add_success:4k');
  assert.match(s.body().querySelector('.je-as-progress').textContent, /arr_search_waiting_for_arr/, 'search on add: waiting for the arr (U5)');
  await s.done();
});

test('Add: "released" missing picks the first availability; missing fields stop the add; an options error has a Back button', async t => {
  let options = () => ({ ...RADARR_OPTIONS, qualityProfiles: [], minimumAvailabilityOptions: ['announced', 'inCinemas'] });
  const s = setup(t, { routes: { '/arr/search/context': MOVIE_CTX, '/arr/search/status': EMPTY, '/arr/search/add-options': () => options(), '/arr/search/add': { ok: true } } });
  await s.open();
  s.click(s.body().querySelector('.je-as-section:last-child .je-as-btn'));
  await s.until(() => s.body().querySelector('.je-as-form'));
  const selects = s.body().querySelectorAll('.je-as-form select');
  assert.equal(selects[2].value, 'announced');
  s.click(s.foot().querySelectorAll('button')[1]);
  assert.equal(s.status().querySelector('.je-as-status-text').textContent, 'arr_search_add_missing_fields');
  assert.equal(s.calls('/arr/search/add').length, 0);

  s.click(s.foot().querySelectorAll('button')[0]);
  await s.until(() => s.body().querySelector('.je-as-target'));
  options = () => ({ error: '<img src=x onerror=alert(1)>' });
  s.click(s.body().querySelector('.je-as-section:last-child .je-as-btn'));
  await s.until(() => s.body().querySelector('.je-as-msg-error'));
  assert.equal(s.body().querySelector('.je-as-msg-error span:last-child').textContent, '<img src=x onerror=alert(1)>');
  assert.equal(s.dialog().querySelector('img'), null);
  assert.deepEqual(s.footTexts(), ['arrow_backarr_search_back']);
  s.click(s.foot().querySelector('button'));
  await s.until(() => s.body().querySelector('.je-as-target'), 'Back reloads the main view');

  options = () => jsonResponse({ error: 'instanceName is required.' }, 400);
  s.click(s.body().querySelector('.je-as-section:last-child .je-as-btn'));
  await s.until(() => s.body().querySelector('.je-as-msg-error'));
  assert.equal(s.body().querySelector('.je-as-msg-error').textContent, 'errorinstanceName is required.');
  assert.deepEqual(s.footTexts(), ['arrow_backarr_search_back']);
  await s.done();
});

test('Add (Sonarr): series type "Automatic" by default is sent as null, a refusal re-enables Add, an explicit type is sent (A9)', async t => {
  const ctx = { ...EPISODE_CTX, kind: 'series', seasonNumber: null, episodeNumber: null, targets: [], addableInstances: ['anime-tv'] };
  let add = () => jsonResponse({ error: 'Already in anime-tv.' }, 400);
  const s = setup(t, { routes: { '/arr/search/context': ctx, '/arr/search/status': EMPTY, '/arr/search/add-options': { service: 'sonarr', instanceName: 'anime-tv', qualityProfiles: [{ id: 1, name: 'Any' }], rootFolders: [{ path: '/tv', freeSpace: 0 }], minimumAvailabilityOptions: null, error: null }, '/arr/search/add': () => add() } });
  await s.open();
  s.click(s.body().querySelector('.je-as-section:last-child .je-as-btn'));
  await s.until(() => s.body().querySelector('.je-as-form'));
  const fields = Array.from(s.body().querySelectorAll('.je-as-form .je-as-field'));
  assert.deepEqual(fields.map(f => f.querySelector('label').textContent), ['arr_search_quality_profile', 'arr_search_root_folder', 'arr_search_series_type']);
  const type = fields[2].querySelector('select');
  assert.equal(type.value, 'auto');
  assert.deepEqual(Array.from(type.options).map(o => [o.value, o.textContent]), [['auto', 'arr_search_series_type_auto'], ['standard', 'arr_search_series_type_standard'], ['daily', 'arr_search_series_type_daily'], ['anime', 'arr_search_series_type_anime']]);
  const submit = s.foot().querySelectorAll('button')[1];
  s.click(submit);
  await s.until(() => s.status().classList.contains('je-as-status-error'));
  assert.equal(s.status().querySelector('.je-as-status-text').textContent, 'Already in anime-tv.');
  assert.equal(submit.disabled, false, 'a refusal leaves the form to fix');
  assert.equal(s.calls('/arr/search/add')[0].body.seriesType, null);
  assert.equal(s.calls('/arr/search/add')[0].body.minimumAvailability, null);

  add = () => ({ ok: true });
  type.value = 'anime';
  s.click(submit);
  await s.until(() => s.calls('/arr/search/context').length === 2 && s.body().querySelector('.je-as-section'));
  assert.equal(s.calls('/arr/search/add')[1].body.seriesType, 'anime');
  await s.done();
});

test('every server and arr string goes in as text', async t => {
  const evil = '<img src=x onerror=alert(1)>';
  const ctx = { ...EPISODE_CTX, name: `<b>${evil}</b>`, targets: [{ instanceName: evil, service: 'sonarr', monitored: true, hasFile: true }], addableInstances: [], errors: [{ instanceName: 'Backup TV', reason: `<i>${evil}</i>` }] };
  const status = { items: [{ instanceName: evil, service: 'sonarr', status: '<script>x</script>', progress: 10, timeRemaining: '<b>soon</b>', seasonNumber: null, episodeNumber: null }], errors: [{ instanceName: evil, reason: `<u>${evil}</u>` }], isComplete: false };
  const s = setup(t, { routes: { '/arr/search/context': ctx, '/arr/search/status': status } });
  await s.open();
  const d = s.dialog();
  for (const tag of ['img', 'b', 'i', 'u', 'script']) assert.equal(d.querySelector(tag), null, `no <${tag}>`);
  assert.ok(d.querySelector('.je-as-target-name').textContent.includes(evil));
  assert.equal(d.querySelector('.je-as-q-title').textContent, `<b>${evil}</b>`);
  assert.equal(d.querySelector('.je-as-chip').textContent, 'downloads_status_unknown');
  assert.ok(d.textContent.includes(`Backup TV: <i>${evil}</i>`));
  assert.ok(d.textContent.includes(`${evil}: <u>${evil}</u>`));
  assert.ok(d.textContent.includes('arr_search_time_remaining:<b>soon</b>'));
  assert.equal(d.querySelector('input[role="switch"]').getAttribute('aria-label'), `arr_search_monitored_in:${evil}`);
  await s.done();
});

test('a user switch closes Manage and stops its polling', async t => {
  const s = setup(t, { timing: { pollMs: 5, maxPolls: 60 }, routes: { '/arr/search/context': EPISODE_CTX, '/arr/search/status': EMPTY } });
  const handle = await s.open();
  s.switchUser();
  assert.equal(handle.isActive(), false);
  assert.equal(s.dialog(), null);
  const count = s.calls('/arr/search/status').length;
  await s.wait(40);
  assert.equal(s.calls('/arr/search/status').length, count);
  await s.done();
});
