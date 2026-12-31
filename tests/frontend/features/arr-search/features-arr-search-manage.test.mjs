import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred, jsonResponse, plain } from '../../helpers/harness.mjs';
import { liveFixture } from '../../helpers/live.mjs';

const ITEM = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

/** Off: not to be pressed at all (`disabled`), or while it works, when it keeps the focus. */
const off = control => control.disabled || control.getAttribute('aria-disabled') === 'true';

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
  items: [{ instanceName: 'TV', service: 'sonarr', status: 'importing', progress: 42.37, timeRemaining: '00:05:09', seasonNumber: 1, episodeNumber: 2, title: 'PRIVATE.DOWNLOADER.RELEASE.NAME', releaseTitle: 'PRIVATE.DOWNLOADER.RELEASE.NAME' }],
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
function setup(t, { config = {}, routes = {}, timing = { pollMs: 60000, maxPolls: 60 }, html = '', live, opens = async () => true } = {}) {
  const requests = [];
  const auth = { user: 'user-a' };
  const openedPages = [];
  const h = createHarness({
    html,
    JE: {
      pluginConfig: { ArrSearchEnabled: true, ArrSearchManageEnabled: true, ToastDuration: 1500, RadarrInstances: [{ Name: 'movies', Url: 'http://r', Enabled: true }], SonarrInstances: [{ Name: 'TV', Url: 'http://s', Enabled: true }], ...config },
      live: live?.live,
      t: (key, params) => params ? `${key}:${Object.values(params).join('|')}` : key,
      helpers: { isAdmin: () => true },
      loader: { openPage: (id, resolver) => { openedPages.push([id, typeof resolver]); return opens(); } },
      internals: { features: {} },
    },
    apiClient: { getCurrentUserId: () => auth.user },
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
  for (const file of ['enhanced/config.js', 'core/navigation.js', 'core/session.js', 'core/ui-kit.js', 'core/api-client.js', 'arr/search/arr-search-core.js', 'arr/search/arr-search-manage.js']) h.load(file);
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
  /** Open Manage and wait until the first load has drawn the context and its status read has settled. */
  const open = async (opener = null) => {
    const handle = P.openManage(ITEM, opener);
    await until(() => !handle.body.querySelector('.je-as-spinner, .je-as-q-loading'), 'Manage to load');
    return handle;
  };
  const setVisibility = value => {
    Object.defineProperty(h.document, 'visibilityState', { configurable: true, get: () => value });
    h.document.dispatchEvent(new h.window.Event('visibilitychange'));
  };
  const click = el => el.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  /** Close every dialog and let its history step settle. */
  const done = async () => { P.closeAll(); await wait(30); };
  const switchUser = () => { auth.user += '-next'; h.JE.session.checkNow('test'); };
  return { ...h, P, requests, wait, until, dialog, body, foot, status, calls, toasts, footTexts, open, setVisibility, click, done, openedPages, switchUser };
}

test('status rows show the lifecycle chip, a labelled progress bar and meta under the context name; no release title on a row nothing else looks like; degraded notice for tracking instances', async t => {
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
  assert.ok(!s.dialog().textContent.includes('PRIVATE'), 'a release title only shows to tell alike rows apart (N5)');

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

test('progress null shows no bar and no 0 %; a movie row is titled by the context; A7 states; every status error is shown, also for an instance that does not track the item (N1)', async t => {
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

  // The server sends an error only when it could not tell what an instance has: the answer is incomplete,
  // whichever instance it names (N1; this used to be hidden for instances the context did not list).
  answer = { items: [{ instanceName: 'movies', service: 'radarr', status: 'importBlocked', progress: 100 }], errors: [{ instanceName: 'other', reason: 'down' }], isComplete: false };
  await s.open();
  assert.equal(s.body().querySelector('.je-as-chip').textContent, 'arr_search_status_import_blocked');
  assert.deepEqual(Array.from(s.body().querySelectorAll('.je-as-notice .je-as-errors div')).map(e => e.textContent), ['other: down']);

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

test('an instance renamed while Manage is open: its status error is shown and the empty queue is not called empty (N1)', async t => {
  // The context was read while the instance was "TV"; the admin then renamed it, and its queue read failed.
  let answer = { items: [{ instanceName: 'TV', service: 'sonarr', status: 'downloading', progress: 10, seasonNumber: 1, episodeNumber: 2 }], errors: [], isComplete: true };
  const s = setup(t, { timing: { pollMs: 5, maxPolls: 60 }, routes: { '/arr/search/context': EPISODE_CTX, '/arr/search/status': () => answer } });
  await s.open();
  assert.equal(s.body().querySelectorAll('.je-as-q').length, 1);
  answer = { items: [], errors: [{ instanceName: 'TV (rig)', reason: 'HTTP 500' }], isComplete: false };
  await s.until(() => s.body().querySelector('.je-as-notice'), 'the degraded notice');
  assert.deepEqual(Array.from(s.body().querySelectorAll('.je-as-notice .je-as-errors div')).map(e => e.textContent), ['TV (rig): HTTP 500']);
  assert.ok(!s.body().textContent.includes('arr_search_queue_empty'), 'an incomplete answer never reads as an empty queue');
  // An error the context already lists is not listed twice, but the answer still reads as incomplete.
  answer = { items: [], errors: [{ instanceName: 'Backup TV', reason: 'two instances share this name; rename one in the *arr settings' }], isComplete: false };
  await s.done();
  const dup = setup(t, { routes: { '/arr/search/context': { ...EPISODE_CTX, errors: [{ instanceName: 'Backup TV', reason: 'two instances share this name; rename one in the *arr settings' }] }, '/arr/search/status': () => answer } });
  await dup.open();
  const notice = dup.body().querySelector('.je-as-notice');
  assert.ok(notice, 'incomplete');
  assert.equal(notice.querySelector('.je-as-errors'), null, 'the line is in the context errors below');
  assert.equal(Array.from(dup.body().querySelectorAll('.je-as-errors div')).filter(e => e.textContent.startsWith('Backup TV: two')).length, 1);
  assert.ok(!dup.body().textContent.includes('arr_search_queue_empty'));
  await dup.done();
});

test('two downloads that read alike (two packs of one season) show their release titles; each row shows its quality; titles stay text (N5)', async t => {
  const pack = (e, groupKey, quality, releaseTitle) => ({ instanceName: 'Sonarr (rig)', service: 'sonarr', status: 'importBlocked', progress: 100, seasonNumber: 1, episodeNumber: e, groupKey, quality, releaseTitle });
  const blu = [1, 2, 3, 4, 5, 6].map(e => pack(e, 'aaaaaaaaaaaaaaaa', 'Bluray-1080p', 'Show.S01.1080p.BluRay.x264-GRP'));
  const web = [1, 2, 3, 4, 5, 6].map(e => pack(e, 'bbbbbbbbbbbbbbbb', 'WEBDL-1080p', 'Show.S01.1080p.WEB-DL<img src=x onerror=alert(1)>'));
  const lone = { instanceName: 'Sonarr (rig)', service: 'sonarr', status: 'downloading', progress: 5, seasonNumber: 1, episodeNumber: 7, groupKey: null, quality: 'HDTV-720p', releaseTitle: 'Show.S01E07.720p.HDTV' };
  const ctx = { ...EPISODE_CTX, kind: 'season', episodeNumber: null, targets: [{ instanceName: 'Sonarr (rig)', service: 'sonarr', monitored: true, hasFile: true, episodeFileCount: 0, episodeCount: 7 }] };
  const s = setup(t, { routes: { '/arr/search/context': ctx, '/arr/search/status': { items: [...blu, ...web, lone], errors: [], isComplete: true } } });
  await s.open();
  const rows = Array.from(s.body().querySelectorAll('.je-as-q'));
  assert.equal(rows.length, 3);
  const packs = rows.filter(r => r.querySelector('.je-as-q-title').textContent === 'arr_search_season_pack:1|6');
  assert.equal(packs.length, 2, 'two packs, not one');
  assert.deepEqual(packs.map(r => r.querySelector('.je-as-q-release').textContent).sort(), ['Show.S01.1080p.BluRay.x264-GRP', 'Show.S01.1080p.WEB-DL<img src=x onerror=alert(1)>']);
  assert.equal(s.body().querySelector('img'), null, 'a release title is text, never markup');
  assert.deepEqual(packs.map(r => r.querySelector('.je-as-q-meta .je-as-badge').textContent).sort(), ['Bluray-1080p', 'WEBDL-1080p']);
  const single = rows.find(r => r.querySelector('.je-as-q-title').textContent === 'S01E07');
  assert.equal(single.querySelector('.je-as-q-release'), null, 'a row nothing else looks like keeps one line');
  assert.equal(single.querySelector('.je-as-q-meta .je-as-badge').textContent, 'HDTV-720p');
  await s.done();
});

test('a season pack folds into one row (K19); season scope, episode counts (U13)', async t => {
  const ep = e => ({ instanceName: 'TV', service: 'sonarr', status: 'downloading', progress: 30, seasonNumber: 1, episodeNumber: e, timeRemaining: '01:02:03', groupKey: 'a1b2c3d4e5f60718' });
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

test('every tracking instance unreadable at open: the status read failing for the same reason adds no second notice (S9/C3)', async t => {
  const err = { instanceName: 'movies', reason: 'HTTP 503' };
  const down = { ...MOVIE_CTX, targets: [], addableInstances: [], resolutionComplete: false, errors: [err] };
  const s = setup(t, { routes: { '/arr/search/context': () => down, '/arr/search/status': () => ({ items: [], errors: [err], isComplete: false }) } });
  await s.open();
  await s.wait(40);
  const text = s.body().textContent;
  assert.match(text, /arr_search_tracking_unknown/);
  assert.doesNotMatch(text, /arr_search_status_degraded/, 'one message, not two');
  assert.deepEqual(Array.from(s.body().querySelectorAll('.je-as-errors div')).map(e => e.textContent), ['movies: HTTP 503']);
  await s.done();
});

test('every tracking instance unreadable at open: not called untracked, Try again reads the context again and draws the target it finds (S9/C3)', async t => {
  const down = { ...MOVIE_CTX, targets: [], addableInstances: [], resolutionComplete: false, errors: [{ instanceName: 'movies', reason: 'Connection <b>refused</b>' }] };
  let ctx = down;
  const s = setup(t, { routes: { '/arr/search/context': () => ctx, '/arr/search/status': EMPTY } });
  await s.open();
  const text = s.body().textContent;
  assert.doesNotMatch(text, /arr_search_not_tracked/);
  assert.match(text, /arr_search_tracking_unknown/);
  assert.equal(s.body().querySelector('.je-as-hint'), null, 'no add hint');
  assert.deepEqual(Array.from(s.body().querySelectorAll('.je-as-errors div')).map(e => e.textContent), ['movies: Connection <b>refused</b>']);
  assert.equal(s.body().querySelector('b'), null);
  assert.deepEqual(s.footTexts(), ['refresharr_search_try_again']);

  ctx = { ...MOVIE_CTX, resolutionComplete: true };
  s.click(s.foot().querySelector('button'));
  await s.until(() => s.calls('/arr/search/context').length === 2 && s.body().querySelector('.je-as-target'), 'the context read again');
  assert.deepEqual(s.footTexts(), ['searcharr_search_search_now']);
  assert.doesNotMatch(s.body().textContent, /arr_search_tracking_unknown/);
  await s.done();
});

test('while not every instance could be checked, the context is retried on the poll timer within its budget and visibility, then the view redraws (S9/C3)', async t => {
  const down = { ...EPISODE_CTX, kind: 'season', episodeNumber: null, targets: [], resolutionComplete: false, errors: [{ instanceName: 'TV', reason: 'timeout' }] };
  let ctx = down;
  const s = setup(t, { timing: { pollMs: 2, maxPolls: 3 }, routes: { '/arr/search/context': () => ctx, '/arr/search/status': EMPTY } });
  await s.open();
  // Budget: three retries, then nothing more; status is not polled meanwhile (no targets to follow).
  await s.until(() => s.calls('/arr/search/context').length === 4, 'three context retries');
  await s.wait(30);
  assert.equal(s.calls('/arr/search/context').length, 4, 'the budget stops the retries');
  assert.equal(s.calls('/arr/search/status').length, 1);
  assert.match(s.body().textContent, /arr_search_tracking_unknown/, 'the view stays while nothing changed');

  // A fresh load (Try again) gets a fresh budget; hidden, nothing is retried; visible again, it retries at once.
  s.setVisibility('hidden');
  s.click(s.foot().querySelector('button'));
  await s.until(() => s.calls('/arr/search/context').length === 5 && !s.body().querySelector('.je-as-spinner, .je-as-q-loading'));
  await s.wait(30);
  assert.equal(s.calls('/arr/search/context').length, 5, 'no retries while hidden');
  ctx = { ...down, targets: [{ instanceName: 'TV', service: 'sonarr', monitored: true, hasFile: false }], resolutionComplete: true, errors: [] };
  s.setVisibility('visible');
  // The retry sees the instance back and draws the view with a full load (context and status), and status polling runs.
  await s.until(() => s.body().querySelector('.je-as-target') && s.calls('/arr/search/status').length >= 3, 'the redraw and a status poll');
  assert.equal(s.calls('/arr/search/context').length, 7, 'one retry, then the load');
  assert.deepEqual(s.footTexts(), ['searcharr_search_search_now']);
  await s.done();
});

test('unresolved context: an instance that answers the retry but not the reload cannot extend the poll budget (r5 S5, C3)', async t => {
  const down = { ...EPISODE_CTX, kind: 'season', episodeNumber: null, targets: [], resolutionComplete: false, errors: [{ instanceName: 'TV', reason: 'timeout' }] };
  const up = { ...down, targets: [{ instanceName: 'TV', service: 'sonarr', monitored: true, hasFile: false }], resolutionComplete: true, errors: [] };
  let n = 0;
  // Read 1 (open) is down; every poll retry (even reads) answers; every reload after it (odd reads) is down again.
  const s = setup(t, { timing: { pollMs: 2, maxPolls: 3 }, routes: { '/arr/search/context': () => (++n % 2 === 0 ? up : down), '/arr/search/status': EMPTY } });
  await s.open();
  await s.until(() => s.calls('/arr/search/context').length >= 7, 'three retries, each answered and each followed by a failing reload');
  await s.wait(60);
  assert.equal(s.calls('/arr/search/context').length, 7, 'the reloads do not refill the budget');
  assert.match(s.body().textContent, /arr_search_tracking_unknown/);
  await s.done();
});

test('tracked on one instance while another did not answer: Try again beside Search now; each poll reads the context too and redraws only when it changed, focus kept (S5)', async t => {
  const TV = EPISODE_CTX.targets[0];
  const down = { ...EPISODE_CTX, targets: [TV], resolutionComplete: false, errors: [{ instanceName: 'Backup TV', reason: 'timeout' }, { instanceName: 'Anime', reason: 'season not found' }] };
  let ctx = down;
  let status = { items: [], errors: [{ instanceName: 'Backup TV', reason: 'timeout' }], isComplete: false };
  const s = setup(t, { timing: { pollMs: 2, maxPolls: 60 }, routes: { '/arr/search/context': () => ctx, '/arr/search/status': () => status } });
  await s.open();
  assert.deepEqual(s.footTexts(), ['searcharr_search_search_now', 'refresharr_search_try_again']);
  const switches = () => Array.from(s.body().querySelectorAll('input[role="switch"]'));
  const first = switches()[0];
  // While nothing changes the context is read again on every poll, and the view is left alone.
  await s.until(() => s.calls('/arr/search/context').length >= 4, 'context re-reads on the poll');
  assert.equal(switches()[0], first, 'no redraw while the answer is the same');
  assert.ok(Math.abs(s.calls('/arr/search/status').length - s.calls('/arr/search/context').length) <= 1, 'one context read per status poll');
  first.focus();

  // Backup TV answers again: one full load draws its switch, drops its error and keeps focus on TV's switch.
  ctx = { ...EPISODE_CTX, resolutionComplete: true, errors: [{ instanceName: 'Anime', reason: 'season not found' }] };
  status = { items: [{ instanceName: 'Backup TV', service: 'sonarr', status: 'downloading', progress: 10, seasonNumber: 1, episodeNumber: 2 }], errors: [], isComplete: true };
  await s.until(() => switches().length === 2 && !s.body().querySelector('.je-as-spinner, .je-as-q-loading'), 'Backup TV\'s switch');
  assert.equal(switches()[1].getAttribute('aria-label'), 'arr_search_monitored_in:Backup TV');
  assert.doesNotMatch(s.body().textContent, /timeout/, 'the stale error is gone');
  assert.equal(s.document.activeElement, switches()[0], 'focus on the switch it was on');
  assert.deepEqual(s.footTexts(), ['searcharr_search_search_now']);
  // Complete now: status polls go on, the context is not read again.
  const contexts = s.calls('/arr/search/context').length;
  const polls = s.calls('/arr/search/status').length;
  await s.until(() => s.calls('/arr/search/status').length >= polls + 3, 'status polls');
  assert.equal(s.calls('/arr/search/context').length, contexts, 'no context re-read once complete');
  await s.done();
});

test('partial context: Try again reloads it; a hidden tab reads nothing; a flapping instance cannot extend the poll budget (S5)', async t => {
  const TV = EPISODE_CTX.targets[0];
  let n = 0;
  // Each read names a different unreadable instance: always "changed".
  const flapping = () => ({ ...EPISODE_CTX, targets: [TV], resolutionComplete: false, errors: [{ instanceName: `B${++n}`, reason: 'timeout' }] });
  let context = () => ({ ...EPISODE_CTX, targets: [TV], resolutionComplete: false, errors: [{ instanceName: 'Backup TV', reason: 'timeout' }] });
  const s = setup(t, { timing: { pollMs: 2, maxPolls: 4 }, routes: { '/arr/search/context': () => context(), '/arr/search/status': EMPTY } });
  s.setVisibility('hidden');
  await s.open();
  await s.wait(30);
  assert.equal(s.calls('/arr/search/context').length, 1, 'hidden: no re-read');

  // Try again: a fresh load in place.
  context = () => ({ ...EPISODE_CTX, resolutionComplete: true });
  s.click(s.foot().querySelectorAll('button')[1]);
  await s.until(() => s.calls('/arr/search/context').length === 2 && s.body().querySelectorAll('input[role="switch"]').length === 2, 'Try again');
  assert.deepEqual(s.footTexts(), ['searcharr_search_search_now']);

  // Budget: 4 polls, each reading the context and reloading on the change, and no more.
  context = flapping;
  s.setVisibility('hidden');
  await s.open();
  s.setVisibility('visible');
  const start = s.calls('/arr/search/context').length;
  await s.until(() => s.calls('/arr/search/context').length >= start + 8, 'four polls, each with a reload');
  await s.wait(40);
  assert.equal(s.calls('/arr/search/context').length, start + 8, 'the budget is not reset by the reloads');
  await s.done();
});

test('an older server (no resolutionComplete) and a complete resolution keep "not tracked" and never poll', async t => {
  for (const extra of [{}, { resolutionComplete: true }]) {
    const ctx = { ...MOVIE_CTX, targets: [], addableInstances: [], errors: [{ instanceName: 'movies', reason: 'x' }], ...extra };
    const s = setup(t, { timing: { pollMs: 2, maxPolls: 5 }, routes: { '/arr/search/context': ctx, '/arr/search/status': EMPTY } });
    await s.open();
    await s.wait(30);
    assert.match(s.body().textContent, /arr_search_not_tracked/);
    assert.doesNotMatch(s.body().textContent, /arr_search_tracking_unknown/);
    assert.deepEqual(s.footTexts(), []);
    assert.equal(s.calls('/arr/search/context').length, 1);
    assert.equal(s.calls('/arr/search/status').length, 1);
    await s.done();
  }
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

test('not configured with the server\'s reason (corrupt list, every instance disabled): the reason is listed as text, no Try again, no polling (S3)', async t => {
  for (const reason of ['config corrupt — see server logs', 'all Radarr instances are <b>disabled</b>']) {
    const ctx = { ...MOVIE_CTX, serviceConfigured: false, resolutionComplete: false, targets: [], addableInstances: [], errors: [{ instanceName: 'Radarr', reason }] };
    const s = setup(t, { timing: { pollMs: 2, maxPolls: 5 }, routes: { '/arr/search/context': ctx, '/arr/search/status': EMPTY } });
    await s.open();
    await s.wait(30);
    assert.match(s.body().textContent, /^infoarr_search_service_not_configured/);
    assert.deepEqual(Array.from(s.body().querySelectorAll('.je-as-errors div')).map(e => e.textContent), [`Radarr: ${reason}`]);
    assert.equal(s.body().querySelector('b'), null, 'server strings are text');
    assert.doesNotMatch(s.body().textContent, /arr_search_tracking_unknown/);
    assert.deepEqual(s.footTexts(), [], 'no Try again: only a settings edit changes this');
    assert.equal(s.calls('/arr/search/context').length, 1, 'no polling');
    await s.done();
  }
});

test('the Monitored switch: named instance and explicit boolean (A2), success in the status line, failure reverts, unknown outcome keeps the switch and reloads, a late result is a toast (U11)', async t => {
  let monitor = null;
  // What the arr has: the context reads it, so a reload shows the arr's real value.
  const arr = { TV: true, 'Backup TV': false };
  const context = () => ({ ...EPISODE_CTX, targets: EPISODE_CTX.targets.map(x => ({ ...x, monitored: arr[x.instanceName] })) });
  const s = setup(t, { routes: { '/arr/search/context': context, '/arr/search/status': EMPTY, '/arr/search/monitor': req => monitor(req) } });
  await s.open();
  const switches = () => Array.from(s.body().querySelectorAll('input[role="switch"]'));
  const gate = deferred();
  monitor = () => gate.promise;
  switches()[0].click();
  assert.equal(off(switches()[0]), true, 'disabled while the write is out');
  arr.TV = false;
  gate.resolve({ dispatched: [{ instanceName: 'TV', commandName: 'unmonitor' }], errors: [] });
  await s.until(() => !off(switches()[0]));
  assert.deepEqual(s.calls('/arr/search/monitor').map(r => r.body), [{ itemId: ITEM, monitored: false, instanceName: 'TV' }]);
  assert.equal(switches()[0].checked, false);
  assert.ok(s.status().classList.contains('je-as-status-success'));
  assert.equal(s.status().querySelector('.je-as-status-text').textContent, 'arr_search_monitor_off');
  assert.deepEqual(s.toasts(), [], 'no toast while the dialog is open (U1)');
  assert.equal(s.calls('/arr/search/context').length, 1, 'a confirmed write on the same view needs no reload');

  // Every instance failed: revert and say why (escaped).
  monitor = () => ({ dispatched: [], errors: [{ instanceName: 'Backup TV', reason: '<b>HTTP 500</b>', outcomeUnknown: false }] });
  switches()[1].click();
  await s.until(() => s.status().classList.contains('je-as-status-error'));
  assert.equal(switches()[1].checked, false, 'reverted');
  assert.equal(off(switches()[1]), false);
  assert.equal(s.status().querySelector('.je-as-status-text').textContent, 'Backup TV: <b>HTTP 500</b>');
  assert.equal(s.status().querySelector('b'), null);
  assert.deepEqual(s.calls('/arr/search/monitor').at(-1).body, { itemId: ITEM, monitored: true, instanceName: 'Backup TV' });

  // Unknown outcomes (contract item 1): a client timeout (A8), the instance's outcomeUnknown error, and the
  // server's 504 outcomeUnknown answer. The switch is never rolled back to a guess: the context is read again
  // and the switch shows what the arr has (the write went through on the first and third, not the second).
  const unknownCases = [
    { label: 'client timeout', applied: true, answer: hang },
    { label: 'instance outcomeUnknown', applied: false, answer: () => ({ dispatched: [], errors: [{ instanceName: 'Backup TV', reason: 'No answer in time.', outcomeUnknown: true }] }) },
    { label: '504 outcomeUnknown', applied: true, answer: () => jsonResponse({ error: 'No answer in time.', outcomeUnknown: true }, 504) },
    // S7: an empty 2xx (a proxy's made-up success) is no acknowledgement: never "monitor on".
    { label: 'empty 200', applied: true, answer: () => new Response(null, { status: 200 }) },
    { label: 'empty 204', applied: false, answer: () => new Response(null, { status: 204 }) },
  ];
  s.P.TIMEOUTS.monitor = 5;
  for (const c of unknownCases) {
    arr['Backup TV'] = false;
    const contexts = s.calls('/arr/search/context').length;
    const writes = s.calls('/arr/search/monitor').length;
    monitor = req => { if (c.applied) arr['Backup TV'] = true; return c.answer(req); };
    switches()[1].click();
    await s.until(() => s.calls('/arr/search/context').length === contexts + 1 && !s.body().querySelector('.je-as-spinner, .je-as-q-loading'), `${c.label}: the context reload`);
    assert.equal(s.calls('/arr/search/monitor').length, writes + 1, `${c.label}: sent once`);
    assert.ok(s.status().classList.contains('je-as-status-warning'), c.label);
    assert.equal(s.status().querySelector('.je-as-status-text').textContent, 'arr_search_monitor_outcome_unknown:Backup TV');
    assert.equal(switches()[1].checked, c.applied, `${c.label}: the switch shows the arr's value`);
    assert.equal(off(switches()[1]), false);
    assert.equal(s.document.activeElement, switches()[1], `${c.label}: focus back on that switch`);
  }
  s.P.TIMEOUTS.monitor = 60000;

  // Closed before the answer: the result arrives as a toast.
  const late = deferred();
  monitor = () => late.promise;
  switches()[0].click();
  await s.until(() => s.calls('/arr/search/monitor').length === 8);
  s.dialog().querySelector('.je-as-x').dispatchEvent(new s.window.MouseEvent('click', { bubbles: true }));
  assert.equal(s.dialog(), null);
  late.resolve({ dispatched: [{ instanceName: 'TV', commandName: 'monitor' }], errors: [] });
  await s.until(() => s.toasts().length === 1, 'the late toast');
  assert.deepEqual(s.toasts(), ['arr_search_monitor_on']);
  await s.done();
});

test('the Monitored switch sends its target\'s revision; a configurationChanged refusal reloads the context, focus kept, and says nothing was changed (r4 S1, C4)', async t => {
  let revision = 'aaaa';
  let monitored = true;
  const context = () => ({ ...EPISODE_CTX, targets: [{ ...EPISODE_CTX.targets[0], monitored, revision }, EPISODE_CTX.targets[1]] });
  let monitor = () => ({ dispatched: [], errors: [{ instanceName: 'TV', reason: 'instance configuration changed; try again', outcomeUnknown: false, code: 'configurationChanged' }] });
  const s = setup(t, { routes: { '/arr/search/context': context, '/arr/search/status': EMPTY, '/arr/search/monitor': () => monitor() } });
  await s.open();
  const switches = () => Array.from(s.body().querySelectorAll('input[role="switch"]'));

  // "TV" now points at another Sonarr, where the item is not monitored.
  revision = 'bbbb';
  monitored = false;
  switches()[0].click();
  await s.until(() => s.calls('/arr/search/context').length === 2 && !s.body().querySelector('.je-as-spinner, .je-as-q-loading'), 'the context reload');
  assert.deepEqual(s.calls('/arr/search/monitor').map(r => r.body), [{ itemId: ITEM, monitored: false, instanceName: 'TV', revision: 'aaaa' }]);
  assert.ok(s.status().classList.contains('je-as-status-warning'), 'not a failure');
  assert.equal(s.status().querySelector('.je-as-status-text').textContent, 'arr_search_monitor_config_changed:TV');
  assert.equal(switches()[0].checked, false, 'the switch shows the instance the name stands for now');
  assert.equal(off(switches()[0]), false);
  assert.equal(s.document.activeElement, switches()[0], 'focus back on that instance\'s switch');
  assert.deepEqual(s.toasts(), []);

  // The next flip carries the new revision; a target without one (an older server) sends none.
  monitor = () => ({ dispatched: [{ instanceName: 'TV' }], errors: [] });
  switches()[0].click();
  await s.until(() => s.status().classList.contains('je-as-status-success'));
  switches()[1].click();
  await s.until(() => s.calls('/arr/search/monitor').length === 3);
  assert.deepEqual(s.calls('/arr/search/monitor').slice(1).map(r => r.body), [
    { itemId: ITEM, monitored: true, instanceName: 'TV', revision: 'bbbb' },
    { itemId: ITEM, monitored: true, instanceName: 'Backup TV' },
  ]);
  await s.done();
});

test('a status poll showing that a tracked instance\'s name now stands for another destination reloads the context, within the poll budget, and keeps no last known row from the old one (r4 S6, C4)', async t => {
  const row = (revision) => ({ instanceName: 'TV', service: 'sonarr', status: 'downloading', progress: 40, seasonNumber: 1, episodeNumber: 2, groupKey: null, revision });
  let ctxRevision = 'aaaa';
  let status = { items: [row('aaaa')], errors: [], isComplete: true };
  const context = () => ({ ...EPISODE_CTX, targets: [{ ...EPISODE_CTX.targets[0], revision: ctxRevision }, EPISODE_CTX.targets[1]] });
  const s = setup(t, { routes: { '/arr/search/context': context, '/arr/search/status': () => status } });
  await s.open();
  const poll = async (expected) => {
    s.setVisibility('hidden');
    s.setVisibility('visible');
    await s.until(() => s.calls('/arr/search/status').length >= expected, `poll ${expected}`);
    await s.wait(10);
  };
  // Same destination, or a row or error without a revision: no context read.
  status = { items: [{ ...row('aaaa'), revision: undefined }], errors: [], isComplete: true };
  await poll(2);
  status = { items: [row('aaaa')], errors: [{ instanceName: 'Backup TV', reason: 'x' }], isComplete: false };
  await poll(3);
  assert.equal(s.calls('/arr/search/context').length, 1);

  // TV now points at an unreachable server: its error carries the new revision.
  status = { items: [], errors: [{ instanceName: 'TV', reason: 'connection refused', revision: 'bbbb' }], isComplete: false };
  ctxRevision = 'bbbb';
  s.body().querySelector('input[role="switch"]').focus();
  await poll(4);
  await s.until(() => s.calls('/arr/search/context').length === 2 && !s.body().querySelector('.je-as-spinner, .je-as-q-loading'), 'the context reload');
  assert.equal(s.body().querySelector('.je-as-q'), null, 'the old server\'s download is not shown as TV\'s last known');
  assert.equal(s.document.activeElement, s.body().querySelector('input[role="switch"]'), 'focus kept on the switch');
  // Converged: the next poll reads no context.
  await poll(s.calls('/arr/search/status').length + 1);
  assert.equal(s.calls('/arr/search/context').length, 2);
  await s.done();

  // A row under the new revision while the context keeps the old one: each poll reloads, but the budget is not reset.
  ctxRevision = 'aaaa';
  status = { items: [row('cccc')], errors: [], isComplete: true };
  const f = setup(t, { timing: { pollMs: 2, maxPolls: 3 }, routes: { '/arr/search/context': context, '/arr/search/status': () => status } });
  await f.open();
  await f.until(() => f.calls('/arr/search/context').length >= 4, 'three polls, each with a reload');
  await f.wait(40);
  assert.equal(f.calls('/arr/search/context').length, 4, 'the reloads do not extend the poll budget');
  await f.done();
});

test('a status poll whose tracking set no longer matches the context reloads it, also with an empty queue: a repoint, a removed instance, a newly tracking one; within the poll budget (r5 S1, C6)', async t => {
  const tv = (revision, monitored = true) => ({ ...EPISODE_CTX.targets[0], revision, monitored });
  const backup = { ...EPISODE_CTX.targets[1], revision: 'cccc' };
  let targets = [tv('aaaa'), backup];
  let status = { items: [], errors: [], isComplete: true, targets: [{ instanceName: 'TV', revision: 'aaaa' }, { instanceName: 'Backup TV', revision: 'cccc' }] };
  const s = setup(t, { routes: { '/arr/search/context': () => ({ ...EPISODE_CTX, targets }), '/arr/search/status': () => status } });
  await s.open();
  const switches = () => Array.from(s.body().querySelectorAll('input[role="switch"]'));
  const poll = async () => {
    const expected = s.calls('/arr/search/status').length + 1;
    s.setVisibility('hidden');
    s.setVisibility('visible');
    await s.until(() => s.calls('/arr/search/status').length >= expected, `poll ${expected}`);
    await s.wait(10);
  };
  const settled = (contexts, what) => s.until(() => s.calls('/arr/search/context').length === contexts && !s.body().querySelector('.je-as-spinner, .je-as-q-loading'), what);

  // Same set, same revisions (in any order): no context read.
  status = { ...status, targets: [...status.targets].reverse() };
  await poll();
  // An older server (no targets): today's rule, no context read for an empty queue.
  status = EMPTY;
  await poll();
  // TV did not answer this poll: its absence from the set is not a change (the answer is incomplete).
  status = { items: [], errors: [{ instanceName: 'TV', reason: 'connection refused', revision: 'aaaa' }], isComplete: false, targets: [{ instanceName: 'Backup TV', revision: 'cccc' }] };
  await poll();
  assert.equal(s.calls('/arr/search/context').length, 1, 'no reload while the tracking set matches or is unknown');

  // TV repointed to a healthy server whose queue is empty: reloads, focus kept, the new destination's switch.
  status = { items: [], errors: [], isComplete: true, targets: [{ instanceName: 'TV', revision: 'bbbb' }, { instanceName: 'Backup TV', revision: 'cccc' }] };
  targets = [tv('bbbb', false), backup];
  switches()[0].focus();
  await poll();
  await settled(2, 'the reload after the repoint');
  assert.equal(switches()[0].checked, false, 'the new destination\'s monitored state');
  assert.equal(s.document.activeElement, switches()[0], 'focus kept on TV\'s switch');
  await poll();
  assert.equal(s.calls('/arr/search/context').length, 2, 'converged: no further reload');

  // TV removed: reloads and its switch is gone.
  status = { items: [], errors: [], isComplete: true, targets: [{ instanceName: 'Backup TV', revision: 'cccc' }] };
  targets = [backup];
  await poll();
  await settled(3, 'the reload after the removal');
  assert.deepEqual(switches().map(x => x.getAttribute('aria-label')), ['arr_search_monitored_in:Backup TV']);
  await s.done();

  // A newly tracking instance the context keeps missing: each poll reloads, but the budget is not reset.
  const f = setup(t, { timing: { pollMs: 2, maxPolls: 3 }, routes: {
    '/arr/search/context': () => ({ ...EPISODE_CTX, targets: [backup] }),
    '/arr/search/status': () => ({ items: [], errors: [], isComplete: true, targets: [{ instanceName: 'Backup TV', revision: 'cccc' }, { instanceName: 'Anime', revision: 'dddd' }] }),
  } });
  await f.open();
  await f.until(() => f.calls('/arr/search/context').length >= 4, 'three polls, each with a reload');
  await f.wait(40);
  assert.equal(f.calls('/arr/search/context').length, 4, 'the reloads do not extend the poll budget');
  await f.done();
});

test('a monitor write that settles after the view was rebuilt is reconciled with the switch on screen, never a detached one (S8)', async t => {
  let monitor = null;
  const arr = { movies: true };
  const context = () => ({ ...MOVIE_CTX, targets: [{ ...MOVIE_CTX.targets[0], monitored: arr.movies }] });
  const s = setup(t, { routes: { '/arr/search/context': context, '/arr/search/status': EMPTY, '/arr/search/add-options': RADARR_OPTIONS, '/arr/search/monitor': () => monitor() } });
  await s.open();
  const sw = () => s.body().querySelector('input[role="switch"]');
  const addButton = () => s.body().querySelector('.je-as-section:last-child .je-as-btn');
  const cancel = () => s.click(s.foot().querySelectorAll('button')[0]);

  // Success: turn monitoring off, open another instance's add form and cancel it (a reload that reads the
  // context before the write lands), then the write succeeds.
  const gate = deferred();
  monitor = () => gate.promise;
  sw().click();
  s.click(addButton());
  await s.until(() => s.body().querySelector('.je-as-form'));
  cancel();
  await s.until(() => s.calls('/arr/search/context').length === 2 && sw(), 'the reload after Cancel');
  assert.equal(sw().checked, true, 'the reload read the arr before the write landed');
  assert.equal(off(sw()), true, "the instance's write is still out");
  arr.movies = false;
  gate.resolve({ dispatched: [{ instanceName: 'movies', commandName: 'unmonitor' }], errors: [] });
  await s.until(() => s.calls('/arr/search/context').length === 3 && sw() && !s.body().querySelector('.je-as-q-loading'), 'the reconciling reload');
  assert.equal(sw().checked, false, 'the switch on screen shows the confirmed value');
  assert.equal(off(sw()), false);
  assert.equal(s.status().querySelector('.je-as-status-text').textContent, 'arr_search_monitor_off');

  // Refused after a rebuild: the context on screen is right; its switch is freed, unchanged, with no reload.
  const refused = deferred();
  monitor = () => refused.promise;
  sw().click();
  s.click(addButton());
  await s.until(() => s.body().querySelector('.je-as-form'));
  cancel();
  await s.until(() => s.calls('/arr/search/context').length === 4 && sw() && off(sw()), 'the reload after Cancel');
  refused.resolve(jsonResponse({ error: 'HTTP 500' }, 500));
  await s.until(() => !off(sw()), 'the switch is freed');
  assert.equal(sw().checked, false);
  assert.equal(s.status().querySelector('.je-as-status-text').textContent, 'HTTP 500');
  await s.wait(20);
  assert.equal(s.calls('/arr/search/context').length, 4, 'no reload for a refusal');

  // A success that lands while the add form is open changes nothing there; leaving the form reads the arr.
  const inForm = deferred();
  monitor = () => inForm.promise;
  sw().click();
  s.click(addButton());
  await s.until(() => s.body().querySelector('.je-as-form'));
  arr.movies = true;
  inForm.resolve({ dispatched: [{ instanceName: 'movies', commandName: 'monitor' }], errors: [] });
  await s.until(() => s.status().querySelector('.je-as-status-text')?.textContent === 'arr_search_monitor_on');
  await s.wait(20);
  assert.ok(s.body().querySelector('.je-as-form'), 'the form stays');
  assert.equal(s.calls('/arr/search/context').length, 4);
  cancel();
  await s.until(() => s.calls('/arr/search/context').length === 5 && sw() && !s.body().querySelector('.je-as-q-loading'));
  assert.equal(sw().checked, true);
  assert.equal(off(sw()), false);
  await s.done();
});

test('the context shows as soon as it is read; the queue section loads, fails and fills in on its own (S7)', async t => {
  let status = deferred();
  const s = setup(t, { config: { DownloadsPageEnabled: true }, routes: { '/arr/search/context': EPISODE_CTX, '/arr/search/status': () => status.promise } });
  const handle = s.P.openManage(ITEM);
  await s.until(() => s.body().querySelector('.je-as-target'), 'the context');
  assert.equal(s.body().querySelector('.je-as-spinner'), null, 'no dialog-wide spinner');
  assert.equal(s.body().querySelectorAll('.je-as-target').length, 2);
  assert.equal(off(s.body().querySelector('input[role="switch"]')), false, 'the switches work meanwhile');
  assert.deepEqual(s.footTexts(), ['searcharr_search_search_now'], 'Search now is there at once');
  const loading = s.body().querySelector('.je-as-progress .je-as-q-loading');
  assert.equal(loading.textContent, 'arr_search_queue_loading');
  assert.equal(loading.getAttribute('role'), 'status');
  assert.doesNotMatch(s.body().querySelector('.je-as-progress').textContent, /arr_search_queue_empty|arr_search_status_degraded|arr_search_status_refresh_failed/, 'nothing claimed about the queue yet');
  assert.equal(s.document.activeElement, s.body().querySelector('input[role="switch"]'), 'focus moves in with the context');

  status.resolve(PARTIAL);
  await s.until(() => s.body().querySelector('.je-as-q'), 'the queue rows');
  assert.equal(s.body().querySelector('.je-as-q-loading'), null);
  assert.equal(s.body().querySelector('.je-as-chip').textContent, 'downloads_status_importing');
  assert.match(s.body().querySelector('.je-as-notice').textContent, /arr_search_status_degraded/);
  assert.deepEqual(s.footTexts(), ['searcharr_search_search_now', 'downloadarr_search_view_downloads'], 'rows bring View in Downloads');
  assert.equal(s.document.activeElement, s.body().querySelector('input[role="switch"]'), 'focus stays where it was');
  await handle.close();

  // A status failure after the context: the context stays, the queue section says the read failed.
  status = deferred();
  const second = s.P.openManage(ITEM);
  await s.until(() => s.body().querySelector('.je-as-q-loading'), 'the loading queue section');
  status.resolve(jsonResponse({ error: 'nope' }, 400));
  await s.until(() => !s.body().querySelector('.je-as-q-loading'));
  assert.equal(s.body().querySelectorAll('.je-as-target').length, 2);
  assert.match(s.body().querySelector('.je-as-progress').textContent, /arr_search_status_refresh_failed/);
  assert.doesNotMatch(s.body().querySelector('.je-as-progress').textContent, /arr_search_queue_empty/);
  await second.close();
  await s.done();
});

test('an incomplete status keeps the last rows of the instances it could not read; never "nothing in the queue" (contract item 2)', async t => {
  const row = { instanceName: 'TV', service: 'sonarr', status: 'downloading', progress: 40, seasonNumber: 1, episodeNumber: 2, groupKey: null };
  let answer = { items: [row], errors: [], isComplete: true };
  const s = setup(t, { config: { DownloadsPageEnabled: true }, routes: { '/arr/search/context': EPISODE_CTX, '/arr/search/status': () => answer } });
  await s.open();
  assert.equal(s.body().querySelector('.je-as-chip').textContent, 'downloads_status_downloading');
  const poll = async (expected) => {
    s.setVisibility('hidden');
    s.setVisibility('visible');
    await s.until(() => s.calls('/arr/search/status').length === expected, `poll ${expected}`);
    await s.wait(5);
  };
  const progress = () => s.body().querySelector('.je-as-progress');

  // TV could not be read this time: its last row stays (marked last known), with the degraded notice.
  answer = { items: [], errors: [{ instanceName: 'TV', reason: 'lookup timed out' }], isComplete: false };
  await poll(2);
  const rows = progress().querySelectorAll('.je-as-q');
  assert.equal(rows.length, 1, 'the known row stays');
  assert.ok(rows[0].classList.contains('je-as-q-stale'));
  assert.equal(rows[0].querySelector('.je-as-chip').textContent, 'downloads_status_downloading');
  assert.deepEqual(Array.from(rows[0].querySelectorAll('.je-as-q-meta span')).map(e => e.textContent), ['arr_search_status_last_known', '40%', 'Sonarr · TV']);
  assert.match(progress().querySelector('.je-as-notice').textContent, /arr_search_status_degraded/);
  assert.deepEqual(Array.from(progress().querySelectorAll('.je-as-notice .je-as-errors div')).map(e => e.textContent), ['TV: lookup timed out']);
  assert.doesNotMatch(progress().textContent, /arr_search_queue_empty/);
  assert.deepEqual(s.footTexts(), ['searcharr_search_search_now', 'downloadarr_search_view_downloads']);

  // Still failing: the same last row, still not "empty".
  await poll(3);
  assert.equal(progress().querySelectorAll('.je-as-q').length, 1);
  assert.doesNotMatch(progress().textContent, /arr_search_queue_empty/);

  // TV answers again, complete: the answer replaces the last-known row.
  answer = { items: [], errors: [], isComplete: true };
  await poll(4);
  assert.equal(progress().querySelector('.je-as-q'), null);
  assert.equal(progress().querySelector('.je-as-notice'), null);
  assert.match(progress().textContent, /arr_search_queue_empty/);
  await s.done();
});

test('Search now: one POST to every instance, the result in the status line, then "waiting for the arr" until a row appears or three polls pass (U5)', async t => {
  let rows = [];
  const s = setup(t, { routes: { '/arr/search/context': EPISODE_CTX, '/arr/search/status': () => ({ items: rows, errors: [], isComplete: true }), '/arr/search/auto': { dispatched: [{ instanceName: 'TV', commandName: 'EpisodeSearch' }], errors: [] } } });
  await s.open();
  assert.match(s.body().querySelector('.je-as-progress').textContent, /arr_search_queue_empty/);
  const button = s.foot().querySelector('.je-as-btn-primary');
  s.click(button);
  assert.equal(off(button), true);
  await s.until(() => s.calls('/arr/search/status').length === 2, 'the immediate poll');
  await s.until(() => !off(button));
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

test('View in Downloads says so when the page cannot be loaded, and nothing to somebody who has gone elsewhere meanwhile', async t => {
  let shown = null;
  const s = setup(t, { config: { DownloadsPageEnabled: true }, routes: { '/arr/search/context': EPISODE_CTX, '/arr/search/status': PARTIAL }, opens: async () => shown });
  const press = async () => { await s.open(); const before = s.openedPages.length; s.click(s.foot().querySelectorAll('button')[1]); await s.until(() => s.openedPages.length > before, 'the page to be asked for'); await s.wait(5); };
  await press();
  assert.deepEqual(s.toasts(), []);
  shown = false;
  await press();
  assert.deepEqual(s.toasts(), ['page_load_failed']);
  const said = [];
  s.JE.homeRemoval = { showNotification: (...words) => said.push(words) };
  s.JE.pluginConfig.ToastDuration = 0;
  await press();
  assert.deepEqual(said, [['page_load_failed', 'error']], 'with toasts switched off Jellyfin says it');
});
test('View in Downloads opens the page through the link of Plugin Pages where that plugin has it', async t => {
  const link = '<a is="emby-linkbutton" data-itemid="Jellyfin.Plugin.JellyfinEnhanced.DownloadsPage" href="#/plugin-page"></a>';
  const s = setup(t, { config: { DownloadsPageEnabled: true, DownloadsUsePluginPages: true }, routes: { '/arr/search/context': EPISODE_CTX, '/arr/search/status': PARTIAL }, html: `<div class="mainDrawer-scrollContainer">${link}</div>` });
  let pressed = 0;
  const drawer = s.document.querySelector('.mainDrawer-scrollContainer');
  drawer.firstElementChild.addEventListener('click', () => { pressed++; });
  const press = async () => { await s.open(); s.click(s.foot().querySelectorAll('button')[1]); await s.until(() => pressed + s.openedPages.length > 0, 'the page to be opened'); };
  await press();
  assert.deepEqual([pressed, s.openedPages], [1, []]);
  drawer.replaceChildren(); pressed = 0;
  await press();
  assert.deepEqual([pressed, s.openedPages.length], [0, 1], 'without that link the page has its own address');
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
  const s = setup(t, { routes: { '/arr/search/context': MOVIE_CTX, '/arr/search/status': EMPTY, '/arr/search/add-options': () => options(), '/arr/search/add': ({ body }) => ({ ok: true, arrId: 9, echo: body }) } });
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
  assert.equal(off(submit), false, 'a refusal leaves the form to fix');
  assert.equal(s.calls('/arr/search/add')[0].body.seriesType, null);
  assert.equal(s.calls('/arr/search/add')[0].body.minimumAvailability, null);

  add = () => ({ ok: true });
  type.value = 'anime';
  s.click(submit);
  await s.until(() => s.calls('/arr/search/context').length === 2 && s.body().querySelector('.je-as-section'));
  assert.equal(s.calls('/arr/search/add')[1].body.seriesType, 'anime');
  await s.done();
});

test('Add answered by an empty 2xx (a proxy\'s made-up success) is an unknown outcome: a warning and a reload, never "added" (S7)', async t => {
  let tracked = false;
  const context = () => (tracked
    ? { ...MOVIE_CTX, addableInstances: [], targets: [...MOVIE_CTX.targets, { instanceName: '4k', service: 'radarr', monitored: true, hasFile: false }] }
    : MOVIE_CTX);
  const s = setup(t, { routes: { '/arr/search/context': context, '/arr/search/status': EMPTY, '/arr/search/add-options': RADARR_OPTIONS, '/arr/search/add': () => { tracked = true; return new Response(null, { status: 200 }); } } });
  await s.open();
  s.click(s.body().querySelector('.je-as-section:last-child .je-as-btn'));
  await s.until(() => s.body().querySelector('.je-as-form'));
  s.click(s.foot().querySelectorAll('button')[1]);
  await s.until(() => s.calls('/arr/search/context').length === 2 && s.body().querySelector('.je-as-target') && !s.body().querySelector('.je-as-spinner, .je-as-q-loading'), 'the reload');
  assert.equal(s.calls('/arr/search/add').length, 1, 'sent once');
  assert.ok(s.status().classList.contains('je-as-status-warning'));
  assert.equal(s.status().querySelector('.je-as-status-text').textContent, 'arr_search_outcome_unknown');
  await s.done();
});

test('Add with an unknown outcome warns and reloads the context, also when the form was left while the add was out (contract item 1)', async t => {
  let tracked = false;
  let add = null;
  const context = () => (tracked
    ? { ...MOVIE_CTX, addableInstances: [], targets: [...MOVIE_CTX.targets, { instanceName: '4k', service: 'radarr', monitored: true, hasFile: false }] }
    : MOVIE_CTX);
  const s = setup(t, { routes: { '/arr/search/context': context, '/arr/search/status': EMPTY, '/arr/search/add-options': RADARR_OPTIONS, '/arr/search/add': () => add() } });
  await s.open();
  const addButton = () => s.body().querySelector('.je-as-section:last-child .je-as-btn');
  const targets = () => Array.from(s.body().querySelectorAll('.je-as-target-name > span:first-child')).map(e => e.textContent);

  // On the form: 504 outcomeUnknown → warning, no retryable form, the view shows what the arr has.
  add = () => { tracked = true; return jsonResponse({ error: 'No answer in time.', outcomeUnknown: true }, 504); };
  s.click(addButton());
  await s.until(() => s.body().querySelector('.je-as-form'));
  s.click(s.foot().querySelectorAll('button')[1]);
  await s.until(() => s.calls('/arr/search/context').length === 2 && s.body().querySelector('.je-as-target'), 'the reload');
  assert.equal(s.calls('/arr/search/add').length, 1, 'sent once');
  assert.ok(s.status().classList.contains('je-as-status-warning'));
  assert.equal(s.status().querySelector('.je-as-status-text').textContent, 'arr_search_outcome_unknown');
  assert.ok(targets().includes('4k'), 'the reload shows the add went through');

  // Left the form (Cancel) while the add was out: Cancel's reload predates the add, so the answer reloads again.
  tracked = false;
  const gate = deferred();
  add = () => gate.promise;
  await s.open();
  s.click(addButton());
  await s.until(() => s.body().querySelector('.je-as-form'));
  s.click(s.foot().querySelectorAll('button')[1]);
  await s.until(() => s.calls('/arr/search/add').length === 2);
  const contexts = s.calls('/arr/search/context').length;
  s.click(s.foot().querySelectorAll('button')[0]);
  await s.until(() => s.calls('/arr/search/context').length === contexts + 1 && s.body().querySelector('.je-as-target'), 'the Cancel reload');
  assert.ok(!targets().includes('4k'));
  tracked = true;
  gate.resolve(jsonResponse({ error: 'No answer in time.', outcomeUnknown: true }, 504));
  await s.until(() => s.calls('/arr/search/context').length === contexts + 2 && targets().includes('4k'), 'the reload after the unknown answer');
  assert.equal(s.status().querySelector('.je-as-status-text').textContent, 'arr_search_outcome_unknown');
  await s.done();
});

test('Add sends the options\' revision; a configurationChanged refusal reloads that instance\'s options and says nothing was added (S5/C2)', async t => {
  let revision = 'aaaaaaaaaaaaaaaa';
  let add = () => jsonResponse({ error: 'instance configuration changed; try again', code: 'configurationChanged' }, 400);
  const s = setup(t, {
    routes: {
      '/arr/search/context': MOVIE_CTX,
      '/arr/search/status': EMPTY,
      '/arr/search/add-options': () => ({ ...RADARR_OPTIONS, revision, qualityProfiles: revision === 'aaaaaaaaaaaaaaaa' ? RADARR_OPTIONS.qualityProfiles : [{ id: 4, name: 'Remux' }] }),
      '/arr/search/add': () => add(),
    },
  });
  await s.open();
  s.click(s.body().querySelector('.je-as-section:last-child .je-as-btn'));
  await s.until(() => s.body().querySelector('.je-as-form'));
  revision = 'bbbbbbbbbbbbbbbb';
  s.click(s.foot().querySelectorAll('button')[1]);
  await s.until(() => s.calls('/arr/search/add-options').length === 2 && s.body().querySelector('.je-as-form'), 'the form reloads from the current instance');
  assert.deepEqual(s.calls('/arr/search/add').map(r => r.body), [{ itemId: ITEM, instanceName: '4k', qualityProfileId: 4, rootFolderPath: '/movies', monitored: true, searchOnAdd: true, minimumAvailability: 'released', seriesType: null, revision: 'aaaaaaaaaaaaaaaa' }]);
  assert.deepEqual(plain(s.calls('/arr/search/add-options')[1].query), { itemId: ITEM, instanceName: '4k' });
  assert.ok(s.status().classList.contains('je-as-status-warning'));
  assert.equal(s.status().querySelector('.je-as-status-text').textContent, 'arr_search_add_config_changed:4k');
  assert.deepEqual(Array.from(s.body().querySelectorAll('.je-as-form select')[0].options).map(o => o.textContent), ['Remux'], 'the replacement\'s profiles');
  assert.equal(s.calls('/arr/search/context').length, 1, 'stays on the form, no reload of the main view');

  // The next add carries the new revision.
  add = () => ({ ok: true });
  s.click(s.foot().querySelectorAll('button')[1]);
  await s.until(() => s.calls('/arr/search/context').length === 2 && s.body().querySelector('.je-as-target'));
  assert.equal(s.calls('/arr/search/add')[1].body.revision, 'bbbbbbbbbbbbbbbb');
  assert.equal(s.status().querySelector('.je-as-status-text').textContent, 'arr_search_add_success:4k');

  // A plain 400 (no code) is still an ordinary refusal: the form stays to fix, no options reload.
  add = () => jsonResponse({ error: 'Already in 4k.' }, 400);
  s.click(s.body().querySelector('.je-as-section:last-child .je-as-btn'));
  await s.until(() => s.calls('/arr/search/add-options').length === 3 && s.body().querySelector('.je-as-form'));
  const submit = s.foot().querySelectorAll('button')[1];
  s.click(submit);
  await s.until(() => s.status().classList.contains('je-as-status-error'));
  assert.equal(s.status().querySelector('.je-as-status-text').textContent, 'Already in 4k.');
  assert.equal(off(submit), false);
  assert.equal(s.calls('/arr/search/add-options').length, 3);
  await s.done();
});

test('Add from an older server\'s options (no revision) sends none', async t => {
  const s = setup(t, { routes: { '/arr/search/context': MOVIE_CTX, '/arr/search/status': EMPTY, '/arr/search/add-options': RADARR_OPTIONS, '/arr/search/add': { ok: true } } });
  await s.open();
  s.click(s.body().querySelector('.je-as-section:last-child .je-as-btn'));
  await s.until(() => s.body().querySelector('.je-as-form'));
  s.click(s.foot().querySelectorAll('button')[1]);
  await s.until(() => s.calls('/arr/search/add').length === 1 && s.calls('/arr/search/context').length === 2);
  assert.equal('revision' in s.calls('/arr/search/add')[0].body, false);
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

for (const off of ['ArrSearchManageEnabled', 'ArrSearchEnabled']) test(`${off} switched off while Manage is open: it closes, once, and reads nothing more`, async t => {
  const live = liveFixture(), s = setup(t, { config: { DownloadsPageEnabled: true }, routes: { '/arr/search/context': EPISODE_CTX, '/arr/search/status': PARTIAL }, live, timing: { pollMs: 5, maxPolls: 60 } });
  const save = values => { Object.assign(s.JE.pluginConfig, values); live.change({ config: Object.keys(values) }); };
  const handle = await s.open();
  save({ CalendarPageEnabled: true });
  assert.equal(handle.isActive(), true, 'another setting leaves it alone');
  assert.deepEqual(s.footTexts(), ['searcharr_search_search_now', 'downloadarr_search_view_downloads']);
  save({ DownloadsPageEnabled: false });
  assert.deepEqual([handle.isActive(), s.footTexts()], [true, ['searcharr_search_search_now']], 'the way to a page that is off goes with it');
  save({ [off]: false });
  assert.equal(s.dialog(), null);
  const asked = s.requests.length;
  await s.wait(40);
  assert.deepEqual([s.requests.length, s.toasts()], [asked, []]);
});
for (const before of [true, false]) test(`Downloads switched on under an open Manage has its button there at once${before ? ', also when it was on before' : ''}`, async t => {
  let gone = false;
  const live = liveFixture(), s = setup(t, { config: { DownloadsPageEnabled: before }, live, routes: { '/arr/search/status': PARTIAL,
    '/arr/search/context': () => gone ? jsonResponse({ error: 'no' }, 400) : EPISODE_CTX,
    '/arr/search/monitor': { dispatched: [], errors: [{ instanceName: 'TV', reason: 'timeout', outcomeUnknown: true }] } } });
  const save = on => { s.JE.pluginConfig.DownloadsPageEnabled = on; live.change({ config: ['DownloadsPageEnabled'] }); };
  await s.open();
  if (before) save(false);
  assert.deepEqual(s.footTexts(), ['searcharr_search_search_now']);
  const search = s.foot().querySelector('button'); search.focus();
  save(true);
  assert.deepEqual(s.footTexts(), ['searcharr_search_search_now', 'downloadarr_search_view_downloads']);
  assert.equal(s.document.activeElement, search);
  gone = true; s.body().querySelector('input[role="switch"]').click();
  await s.until(() => !s.body().querySelector('.je-as-target, .je-as-spinner'), 'the read that fails');
  save(false); save(true);
  assert.deepEqual(s.footTexts(), [], 'no button comes into a window that could not be read');
  await s.done();
});
test('a search dialog stays when only Manage is switched off', async t => {
  const live = liveFixture(), s = setup(t, { live });
  const handle = s.P.openDialog({ title: 'Interactive Search' });
  s.JE.pluginConfig.ArrSearchManageEnabled = false; live.change({ config: ['ArrSearchManageEnabled'] });
  assert.equal(handle.isActive(), true);
  await s.done();
});

test('Manage opens complete with what was asked for on the way to it, asks for nothing twice, and opens again at once', async t => {
  const s = setup(t, { routes: { '/arr/search/context': { ...MOVIE_CTX, resolutionComplete: true }, '/arr/search/status': PARTIAL } });
  s.P.aboutToOpen(ITEM, true); s.P.aboutToOpen(ITEM, true);
  await s.until(() => s.requests.length === 2); await s.wait(5);
  let handle = s.P.openManage(ITEM);
  for (let i = 0; i < 30; i++) await null;
  assert.equal(handle.body.querySelector('.je-as-spinner, .je-as-q-loading'), null, 'complete before the browser draws it');
  assert.ok(s.body().querySelector('.je-as-q')); assert.equal(s.body().querySelectorAll('input[role="switch"]').length, 1);
  assert.equal(s.requests.length, 2);
  await s.done();
  handle = s.P.openManage(ITEM);
  for (let i = 0; i < 30; i++) await null;
  assert.equal(s.body().querySelectorAll('input[role="switch"]').length, 1, 'opened again: the instances are there');
  await s.until(() => !handle.body.querySelector('.je-as-q-loading'));
  assert.deepEqual(s.requests.map(r => r.path.split('/').pop()), ['context', 'status', 'status'], 'the queue moves on and is asked for');
  await s.done();
});
test('after a change, for another item or another user, Manage opens with what the server says now', async t => {
  const s = setup(t, { routes: { '/arr/search/context': { ...MOVIE_CTX, resolutionComplete: true }, '/arr/search/status': EMPTY, '/arr/search/monitor': { dispatched: ['movies'], errors: [] } } });
  await s.open(); await s.done();
  await s.P.setMonitored(ITEM, false, 'movies');
  await s.open(); await s.done();
  assert.equal(s.calls('/arr/search/context').length, 2, 'after a change');
  const other = 'b'.repeat(32), handle = s.P.openManage(other);
  await s.until(() => !handle.body.querySelector('.je-as-spinner')); await s.done();
  assert.equal(s.calls('/arr/search/context').at(-1).query.itemId, other);
  s.P.aboutToOpen(other, false); assert.equal(s.calls('/arr/search/context').length, 3, 'known already');
  s.switchUser();
  const next = s.P.openManage(other);
  await s.until(() => s.calls('/arr/search/context').length === 4, 'the next user to ask');
  await next.close(); await s.done();
});
test('after a change of the settings or of what the server answers, Manage opens with what it says now', async t => {
  const live = liveFixture(), context = { ...MOVIE_CTX, resolutionComplete: true, canManage: false, addableInstances: [] };
  const s = setup(t, { live, routes: { '/arr/search/context': () => context, '/arr/search/status': EMPTY } });
  s.P.aboutToOpen(ITEM, false); await s.until(() => s.requests.length === 1); await s.wait(5);
  Object.assign(context, { canManage: true, addableInstances: ['4k'] }); live.change({ config: ['ArrSearchManageEnabled'] });
  await s.open();
  assert.equal(off(s.body().querySelector('input[role="switch"]')), false); assert.equal(s.calls('/arr/search/context').length, 2);
  await s.done(); live.change({ answers: true });
  await s.open(); assert.equal(s.calls('/arr/search/context').length, 3);
  await s.done();
});
test('a read that was out when something was sent is neither joined nor kept', async t => {
  const slow = deferred(); let first = true, monitored = true;
  const s = setup(t, { routes: { '/arr/search/monitor': () => { monitored = false; return { dispatched: ['movies'], errors: [] }; }, '/arr/search/status': EMPTY,
    '/arr/search/context': () => { const answer = { ...MOVIE_CTX, resolutionComplete: true, targets: [{ ...MOVIE_CTX.targets[0], monitored }] }; if (!first) return answer; first = false; return slow.promise.then(() => answer); } } });
  s.P.aboutToOpen(ITEM, false); await s.until(() => s.requests.length === 1);
  await s.P.setMonitored(ITEM, false, 'movies');
  const opened = s.open(); await s.until(() => s.calls('/arr/search/context').length === 2, 'the window to ask anew');
  slow.resolve(); await opened;
  assert.equal(s.body().querySelector('input[role="switch"]').checked, false);
  await s.done(); await s.open(); assert.equal(s.body().querySelector('input[role="switch"]').checked, false);
  await s.done();
});
test('a first answer about the queue that comes after a newer one does not take the new download away', async t => {
  const slow = deferred(); let asked = 0;
  const row = { instanceName: 'TV', service: 'sonarr', status: 'queued', progress: 0, seasonNumber: 1, episodeNumber: 2 };
  const s = setup(t, { routes: { '/arr/search/context': { ...EPISODE_CTX, resolutionComplete: true }, '/arr/search/auto': { dispatched: [{ instanceName: 'TV', commandName: 'EpisodeSearch' }], errors: [] },
    '/arr/search/status': () => ++asked === 1 ? slow.promise.then(() => EMPTY) : { items: [row], errors: [], isComplete: true } } });
  s.P.aboutToOpen(ITEM, true); await s.until(() => s.requests.length === 2);
  s.P.openManage(ITEM); await s.until(() => s.foot()?.querySelector('.je-as-btn-primary')); s.click(s.foot().querySelector('.je-as-btn-primary'));
  await s.until(() => s.body().querySelector('.je-as-q'), 'the new download');
  slow.resolve(); await s.wait(20);
  assert.ok(s.body().querySelector('.je-as-q')); assert.equal(asked, 2);
  await s.done();
});
test('ten seconds later the files are asked about again; whoever comes while a slow answer is out waits for it', async t => {
  let now = Date.now(); const slow = deferred();
  const s = setup(t, { routes: { '/arr/search/context': () => slow.promise.then(() => ({ ...MOVIE_CTX, resolutionComplete: true })), '/arr/search/status': EMPTY } });
  s.window.Date.now = () => now;
  s.P.aboutToOpen(ITEM, false); await s.until(() => s.requests.length === 1);
  now += 15_000; const opened = s.open(); slow.resolve(); await opened; await s.done();
  assert.equal(s.calls('/arr/search/context').length, 1);
  now += 9_000; await s.open(); await s.done(); assert.equal(s.calls('/arr/search/context').length, 1);
  now += 1_500; await s.open(); await s.done(); assert.equal(s.calls('/arr/search/context').length, 2);
});
test('a failure on the way to Manage is not shown: the window asks again', async t => {
  let fails = true;
  const s = setup(t, { routes: { '/arr/search/context': () => fails ? jsonResponse({ error: 'no' }, 400) : MOVIE_CTX, '/arr/search/status': () => fails ? jsonResponse({ error: 'no' }, 400) : EMPTY } });
  s.P.aboutToOpen(ITEM, true); await s.until(() => s.requests.length === 2); await s.wait(10);
  fails = false;
  await s.open();
  assert.equal(s.body().querySelectorAll('input[role="switch"]').length, 1);
  await s.done();
});

for (const old of [false, true]) test(`Monitored, Search now and Add keep the focus while they work, and no press on them arrives meanwhile${old ? ' (browsers before Chromium 89)' : ''}`, async t => {
  const gates = { monitor: deferred(), auto: deferred(), add: deferred() };
  const s = setup(t, { routes: { '/arr/search/context': MOVIE_CTX, '/arr/search/status': EMPTY, '/arr/search/add-options': RADARR_OPTIONS,
    '/arr/search/monitor': () => gates.monitor.promise, '/arr/search/auto': () => gates.auto.promise, '/arr/search/add': () => gates.add.promise } });
  // Those call the listeners of the pressed element itself in the order they were added, capturing or not.
  if (old) for (const { prototype } of [s.window.HTMLButtonElement, s.window.HTMLInputElement]) {
    const { addEventListener } = prototype;
    prototype.addEventListener = function (type, listener) { addEventListener.call(this, type, listener); };
  }
  /** The control has the focus as a browser would have it: one that is `disabled` loses it there. */
  const has = control => s.document.activeElement === control && !control.disabled;
  await s.open();
  const input = s.body().querySelector('input[role="switch"]'), search = s.foot().querySelector('.je-as-btn-primary');
  input.focus(); input.click();
  assert.deepEqual([has(input), off(input)], [true, true]);
  input.click(); input.closest('label').querySelector('span').click();
  assert.equal(input.checked, false, 'it does not turn back');
  gates.monitor.resolve({ dispatched: [{ instanceName: 'movies' }], errors: [] });
  await s.until(() => !off(input)); assert.equal(has(input), true);
  search.focus(); search.click(); search.click();
  assert.deepEqual([has(search), off(search)], [true, true]);
  gates.auto.resolve({ dispatched: [{ instanceName: 'movies' }], errors: [] });
  await s.until(() => !off(search)); assert.equal(has(search), true);
  s.body().querySelector('.je-as-section:last-child .je-as-btn').click();
  await s.until(() => s.body().querySelector('.je-as-form'));
  const submit = s.foot().querySelector('.je-as-btn-primary');
  submit.focus(); submit.click(); submit.click();
  assert.deepEqual([has(submit), off(submit)], [true, true]);
  gates.add.resolve(jsonResponse({ error: 'Already there.' }, 400));
  await s.until(() => !off(submit)); assert.equal(has(submit), true);
  assert.deepEqual(['monitor', 'auto', 'add'].map(path => s.calls(`/arr/search/${path}`).length), [1, 1, 1]);
  await s.done();
});

test('Search now keeps the focus when its download comes in and the footer gets another button', async t => {
  let rows = [];
  const s = setup(t, { config: { DownloadsPageEnabled: true }, routes: { '/arr/search/context': MOVIE_CTX, '/arr/search/status': () => ({ items: rows, errors: [], isComplete: true }), '/arr/search/auto': { dispatched: [{ instanceName: 'movies' }], errors: [] } } });
  await s.open();
  const search = s.foot().querySelector('.je-as-btn-primary'), before = s.footTexts().length;
  rows = [{ instanceName: 'movies', service: 'radarr', status: 'downloading', progress: 3 }];
  search.focus(); search.click();
  await s.until(() => s.footTexts().length > before, 'the button to the downloads');
  assert.equal(s.document.activeElement, search);
  await s.done();
});
