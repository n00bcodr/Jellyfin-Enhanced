import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHarness, jsonResponse, plain } from '../../helpers/harness.mjs';
import { pressEnter } from '../../helpers/window-keys.mjs';

const MOVIE = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

/**
 * The arr Search core over the real UI kit and API client, with fetch faked: `routes` maps a
 * path (after /JellyfinEnhanced) to a response or a function of the request; requests are recorded.
 */
function setup(t, { config = {}, routes = {}, admin = true, html = '' } = {}) {
  const requests = [];
  const auth = { user: 'user-a' };
  const h = createHarness({
    html,
    JE: {
      pluginConfig: { ArrSearchEnabled: true, ArrSearchManageEnabled: true, ToastDuration: 1500, RadarrInstances: [{ Name: 'movies', Url: 'http://r', Enabled: true }], SonarrInstances: [{ Name: 'tv', Url: 'http://s', Enabled: true }], ...config },
      t: (key, params) => params ? `${key}:${Object.values(params).join('|')}` : key,
      helpers: { isAdmin: () => admin },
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
  for (const file of ['enhanced/config.js', 'core/navigation.js', 'core/session.js', 'core/ui-kit.js', 'core/api-client.js', 'arr/search/arr-search-core.js']) h.load(file);
  const P = h.JE.internals.arrSearch;
  const settle = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(resolve => setTimeout(resolve, 0)); };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  /** Until the open dialog has its history entry: two timers on, which a fixed wait can overtake on a busy machine. */
  const armed = async () => { for (const end = Date.now() + 5000; !h.window.history.state?.jeArrSearch && Date.now() < end;) await wait(5); };
  const shown = [], toast = h.JE.toast;
  h.JE.toast = (...args) => { const el = toast(...args); if (el) shown.push(el); return el; };
  /** In the order they came up (one that tells of a failure lies elsewhere in the page). */
  const toasts = () => shown.filter(el => el.isConnected).map(el => el.innerHTML);
  const switchUser = () => { auth.user += '-next'; h.JE.session.checkNow('test'); };
  return { ...h, P, requests, settle, wait, armed, shown, toasts, switchUser };
}

/** A fetch that only ends when its signal aborts (as a browser's does). */
const hang = ({ signal }) => new Promise((resolve, reject) => {
  signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
});

test('formatSize and formatAge match the arr UIs (base 1024; compact ages); unknown is a dash', t => {
  const { P } = setup(t);
  const sizes = [[0, '—'], [512, '512 B'], [2048, '2 KB'], [5 * 1024 ** 2, '5.0 MB'], [1.5 * 1024 ** 3, '1.50 GB'], [21128010988, '19.68 GB'], [-1, '—'], [NaN, '—'], [null, '—']];
  for (const [bytes, text] of sizes) assert.equal(P.formatSize(bytes), text, `size ${bytes}`);
  const ages = [[5, '5h'], [24, '1d'], [240, '10d'], [21 * 24, '3w'], [90 * 24, '3mo'], [400 * 24, '1.1y'], [0, '—'], [-3, '—']];
  for (const [hours, text] of ages) assert.equal(P.formatAge(hours), text, `age ${hours}`);
  assert.equal(P.formatTimeRemaining('00:05:09'), '5m 9s');
  assert.equal(P.formatTimeRemaining('01:02:03'), '1h 2m 3s');
  assert.equal(P.formatTimeRemaining('2.03:04:05'), '2d 3h 4m');
  assert.equal(P.formatTimeRemaining('00:00:07.1234567'), '7s');
  assert.equal(P.formatTimeRemaining(''), '');
  assert.equal(P.formatTimeRemaining('soon'), 'soon');
});

test('queueStatus labels, colours and ranks every lifecycle state, any case, unknown last', t => {
  const { P } = setup(t);
  const expected = {
    downloading: 'downloads_status_downloading', queued: 'downloads_status_queued', paused: 'downloads_status_paused', delay: 'downloads_status_delayed',
    importpending: 'arr_search_status_import_pending', importing: 'downloads_status_importing', importblocked: 'arr_search_status_import_blocked',
    failed: 'downloads_status_failed', downloadclientunavailable: 'downloads_status_client_unavailable', unknown: 'downloads_status_unknown',
    completed: 'downloads_status_completed', warning: 'downloads_status_warning', fallback: 'downloads_status_fallback',
  };
  for (const [status, key] of Object.entries(expected)) {
    const s = P.queueStatus(status);
    assert.equal(s.key, key, status);
    assert.equal(s.label, key);
    assert.match(s.color, /^(#|rgba)/, `${status} has a colour`);
  }
  assert.equal(P.queueStatus('downloadClientUnavailable').key, 'downloads_status_client_unavailable');
  assert.equal(P.queueStatus('Unknown').key, 'downloads_status_unknown');
  assert.equal(P.queueStatus(null).key, 'downloads_status_unknown');
  assert.equal(P.queueStatus('somethingNew').key, 'downloads_status_unknown');
  assert.equal(P.queueStatus('somethingNew').color, P.queueStatus('unknown').color);
  assert.ok(P.queueStatus('downloading').rank < P.queueStatus('queued').rank);
  assert.ok(P.queueStatus('failed').rank < P.queueStatus('unknown').rank);
  assert.equal(P.queueStatus('downloading').color, '#00a4dc', 'active transfers use the accent');
});

test('groupQueue folds three or more same-state rows of one download into one, sorted by state; titles never use release names', t => {
  const { P } = setup(t);
  const ep = (e, status = 'downloading', progress = 40) => ({ instanceName: 'tv', service: 'sonarr', status, progress, seasonNumber: 1, episodeNumber: e, groupKey: status === 'failed' ? `f${e}` : 'pack1' });
  const rows = [ep(3), ep(1), { instanceName: 'movies', service: 'radarr', status: 'queued', progress: null }, ep(2), ep(4, 'failed', 0), ep(5, 'failed', 0)];
  const groups = P.groupQueue(rows);
  assert.deepEqual(plain(groups.map(g => [g.type, g.count, g.item.status])), [['seasonPack', 3, 'downloading'], ['single', 1, 'queued'], ['single', 1, 'failed'], ['single', 1, 'failed']]);
  assert.deepEqual(plain(groups[0].episodes.map(r => r.episodeNumber)), [1, 2, 3]);
  assert.equal(P.queueTitle(groups[0], 'Show'), 'arr_search_season_pack:1|3');
  assert.equal(P.queueTitle(groups[1], 'The Movie'), 'The Movie');
  assert.equal(P.queueTitle(groups[2], 'Show'), 'S01E04');
  assert.equal(P.queueTitle({ type: 'single', item: { service: 'radarr' }, count: 1 }, ''), '—');
  assert.deepEqual(plain(P.groupQueue(null)), []);
});

test('groupQueue merges only rows of one download: equal non-null groupKey on one instance (contract 3, R1 S10)', t => {
  const { P } = setup(t);
  const ep = (e, groupKey, instanceName = 'tv') => ({ instanceName, service: 'sonarr', status: 'queued', progress: 0, seasonNumber: 1, episodeNumber: e, groupKey });
  const shape = rows => plain(P.groupQueue(rows).map(g => [g.type, g.count]));
  // Three episodes queued one by one, same state and 0 %: three transfers, three rows.
  assert.deepEqual(shape([ep(1, 'a'), ep(2, 'b'), ep(3, 'c')]), [['single', 1], ['single', 1], ['single', 1]]);
  // No download identity from the arr: never merged.
  assert.deepEqual(shape([ep(1, null), ep(2, null), ep(3, null)]), [['single', 1], ['single', 1], ['single', 1]]);
  assert.deepEqual(shape([ep(1, ''), ep(2, undefined), ep(3, null)]), [['single', 1], ['single', 1], ['single', 1]]);
  // The same key on two instances is two downloads.
  assert.deepEqual(shape([ep(1, 'k'), ep(2, 'k'), ep(3, 'k', 'tv4k')]), [['single', 1], ['single', 1], ['single', 1]]);
  // One download: one row, its episodes in order (packs after single rows of the same state, as before).
  const groups = P.groupQueue([ep(3, 'k'), ep(1, 'k'), ep(2, 'k'), ep(4, null)]);
  assert.deepEqual(plain(groups.map(g => [g.type, g.count])), [['single', 1], ['seasonPack', 3]]);
  groups.reverse();
  assert.deepEqual(plain(groups[0].episodes.map(r => r.episodeNumber)), [1, 2, 3]);
  assert.equal(P.queueTitle(groups[0], 'Show'), 'arr_search_season_pack:1|3');
});

test('mergeStatus keeps the last known rows of instances an incomplete answer could not read (contract 2)', t => {
  const { P } = setup(t);
  const row = (instanceName, progress) => ({ instanceName, service: 'sonarr', status: 'downloading', progress, seasonNumber: 1, episodeNumber: 1, groupKey: null });
  const prev = [row('a', 10), row('b', 20), row('c', 30)];
  // Complete: the answer replaces everything.
  assert.deepEqual(plain(P.mergeStatus(prev, { items: [row('a', 15)], errors: [], isComplete: true })), { items: [row('a', 15)], errors: [], isComplete: true, kept: [] });
  // Incomplete: b could not be read, so its row stays; c was read and is gone.
  const merged = P.mergeStatus(prev, { items: [row('a', 15)], errors: [{ instanceName: 'b', reason: 'HTTP 503' }], isComplete: false });
  assert.deepEqual(plain(merged.items), [row('a', 15), row('b', 20)]);
  assert.deepEqual(plain(merged.kept), ['b']);
  assert.equal(merged.isComplete, false);
  // An instance that errored but still sent rows: the new rows win.
  assert.deepEqual(plain(P.mergeStatus(prev, { items: [row('b', 25)], errors: [{ instanceName: 'b', reason: 'partial' }], isComplete: false }).items), [row('b', 25)]);
  // Nothing known before, or junk: nothing invented.
  assert.deepEqual(plain(P.mergeStatus(null, { items: null, errors: [{ instanceName: 'b' }, null], isComplete: false })), { items: [], errors: [{ instanceName: 'b' }], isComplete: false, kept: [] });
});

test('mergeStatus keeps a last known row only for the same destination: equal revisions, or a revision missing on either side (r4 S6, C4)', t => {
  const { P } = setup(t);
  const row = (revision) => ({ instanceName: '4K', service: 'radarr', status: 'downloading', progress: 45, seasonNumber: null, episodeNumber: null, groupKey: null, ...(revision ? { revision } : {}) });
  const failing = (revision) => ({ items: [], errors: [{ instanceName: '4K', reason: 'connection refused', ...(revision ? { revision } : {}) }], isComplete: false });
  // The name now stands for another server: the old server's download is not its last known state.
  const moved = P.mergeStatus([row('aaa')], failing('bbb'));
  assert.deepEqual(plain(moved.items), []);
  assert.deepEqual(plain(moved.kept), []);
  // Same destination, or no revision on either side (an older server, a pool error): today's name-only rule.
  for (const [prev, err] of [['aaa', 'aaa'], [null, 'bbb'], ['aaa', null], [null, null]]) {
    const merged = P.mergeStatus([row(prev)], failing(err));
    assert.deepEqual(plain(merged.items), [row(prev)], `${prev} / ${err}`);
    assert.deepEqual(plain(merged.kept), ['4K'], `${prev} / ${err}`);
  }
});

test('setMonitored sends the switch\'s revision only when it has one (r4 S1, C4)', async t => {
  const h = setup(t, { routes: { '/arr/search/monitor': { dispatched: [{ instanceName: 'TV' }], errors: [] } } });
  await h.P.setMonitored(MOVIE, false, 'TV', 'abc123');
  await h.P.setMonitored(MOVIE, true, 'TV');
  await h.P.setMonitored(MOVIE, true, 'TV', '');
  assert.deepEqual(h.requests.map(r => r.body), [
    { itemId: MOVIE, monitored: false, instanceName: 'TV', revision: 'abc123' },
    { itemId: MOVIE, monitored: true, instanceName: 'TV' },
    { itemId: MOVIE, monitored: true, instanceName: 'TV' },
  ]);
  assert.equal(h.P.isConfigurationChangedError({ instanceName: 'TV', reason: 'x', outcomeUnknown: false, code: 'configurationChanged' }), true);
  assert.equal(h.P.isConfigurationChangedError({ instanceName: 'TV', reason: 'x', outcomeUnknown: false }), false);
});

test('routeKey tells pages and items apart, not a dialog\'s own history step', t => {
  const { P } = setup(t);
  const base = 'http://jf/web/index.html';
  const a = P.routeKey(`${base}#!/details?id=${MOVIE}&serverId=s`);
  assert.equal(P.routeKey(`${base}#!/details?id=${MOVIE}&serverId=s&dlg=12`), a);
  assert.equal(P.routeKey(`${base}#!/details?serverId=s&id=AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA#jeCategory=x`), a);
  assert.notEqual(P.routeKey(`${base}#!/details?id=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb`), a);
  assert.notEqual(P.routeKey(`${base}#!/movies?topParentId=1`), P.routeKey(`${base}#!/tv?topParentId=1`));
  assert.equal(P.routeKey(`${base}#/home?tab=1`), P.routeKey(`${base}#/home`));
});

test('the subtitle, scope labels and file labels say what the dialog acts on', t => {
  const { P } = setup(t);
  assert.equal(P.subtitle({ kind: 'season', name: 'Show', seasonNumber: 2 }), 'Show · arr_search_season:2');
  assert.equal(P.subtitle({ kind: 'episode', name: 'Show', seasonNumber: 1, episodeNumber: 2 }), 'Show · S01E02');
  assert.equal(P.subtitle({ kind: 'episode', name: 'Show', seasonNumber: 1, episodeNumber: null }), 'Show · S01');
  assert.equal(P.subtitle({ kind: 'movie', name: 'Film' }), 'Film');
  assert.equal(P.subtitle(null), '');
  assert.equal(P.monitorScopeLabel('season'), 'arr_search_monitor_scope_season');
  assert.equal(P.monitorScopeLabel('movie'), 'arr_search_monitor_scope_movie');
  assert.equal(P.targetFileLabel('movie', { hasFile: true }), 'arr_search_has_file');
  assert.equal(P.targetFileLabel('episode', { hasFile: false }), '');
  assert.equal(P.targetFileLabel('series', { hasFile: true, episodeFileCount: 4, episodeCount: 10 }), 'arr_search_episode_counts:4|10');
  assert.equal(P.targetFileLabel('season', { hasFile: false, episodeFileCount: null, episodeCount: 8 }), 'arr_search_episode_counts:0|8');
  assert.equal(P.targetFileLabel('series', { hasFile: true, episodeFileCount: null, episodeCount: null }), '', 'no "Downloaded" for a series (U13)');
  assert.equal(P.addSeriesHint('episode'), 'arr_search_add_series_hint_episode');
  assert.equal(P.addSeriesHint('movie'), '');
});

test('serviceConfigured needs an enabled instance with an address (a legacy one has no Enabled flag); gates follow the switches and admin', t => {
  const h = setup(t, { config: { RadarrInstances: [{ Name: 'Radarr', Url: 'http://legacy' }], SonarrInstances: [{ Name: 'a', Url: 'http://s', Enabled: false }, { Name: 'b', Url: '  ', Enabled: true }] } });
  const { P } = h;
  assert.equal(P.serviceConfigured('radarr'), true);
  assert.equal(P.serviceConfigured('sonarr'), false);
  h.JE.pluginConfig.SonarrInstances = null;
  assert.equal(P.serviceConfigured('sonarr'), false);
  assert.equal(P.serviceForType('Movie'), 'radarr');
  assert.equal(P.serviceForType('Episode'), 'sonarr');
  assert.equal(P.serviceForType('BoxSet'), null);
  assert.equal(P.supportsInteractive('Series'), false);
  assert.equal(P.searchEnabled() && P.manageEnabled() && P.isAdmin(), true);
  h.JE.pluginConfig.ArrSearchEnabled = false;
  assert.equal(P.manageEnabled(), false, 'Manage needs Search on');
});

test('fetchStatus never reports a convincing success from a partial answer', async t => {
  const h = setup(t, { routes: { '/arr/search/status': { items: 'nope' } } });
  assert.deepEqual(JSON.parse(JSON.stringify(await h.P.fetchStatus(MOVIE))), { items: [], errors: [], isComplete: false });
  assert.deepEqual(h.requests.map(r => [r.path, r.query.itemId]), [['/arr/search/status', MOVIE]]);
});

test('a read cut off by the client timeout is a timeout (K1), the caller\'s own abort is an abort', async t => {
  const h = setup(t, { routes: { '/arr/search/context': hang } });
  h.P.TIMEOUTS.context = 5;
  await assert.rejects(h.P.fetchContext(MOVIE), err => { assert.equal(h.P.isTimeout(err), true); assert.equal(h.P.errorMessage(err), 'arr_search_timeout'); return true; });
  h.P.TIMEOUTS.context = 30000;
  const ctl = new h.window.AbortController();
  const pending = h.P.fetchContext(MOVIE, ctl.signal);
  ctl.abort();
  await assert.rejects(pending, err => { assert.equal(h.P.isAbort(err, ctl.signal), true); assert.equal(h.P.isTimeout(err), false); return true; });
});

test('a proxy gateway timeout (408, 504, 520, 524), a proxy 502, a dropped connection or an unreadable success on a write is an unknown outcome; JE\'s own 502 and a 500 stay failures (N2)', async t => {
  let reply = null;
  const h = setup(t, { routes: { '/arr/search/grab': () => reply(), '/arr/search/add': () => reply(), '/arr/search/monitor': () => reply(), '/arr/search/auto': () => reply() } });
  const { P } = h;
  const writes = [
    () => P.grab(MOVIE, 'k'),
    () => P.addItem({ itemId: MOVIE, instanceName: 'tv', qualityProfileId: 4, rootFolderPath: '/tv' }),
    () => P.setMonitored(MOVIE, true, 'tv'),
    () => P.autoSearch(MOVIE),
  ];
  /** Every write fails with `make()`; `unknown` is what describeWriteError must say. */
  const expect = async (make, unknown, what) => {
    reply = make;
    for (const write of writes) {
      const before = h.requests.length;
      await assert.rejects(write(), err => {
        assert.equal(P.isOutcomeUnknown(err), unknown, what);
        assert.equal(plain(P.describeWriteError(err)).tone, unknown ? 'warning' : 'error', what);
        return true;
      });
      assert.equal(h.requests.length - before, 1, `${what}: sent once`);
    }
  };
  const html = status => () => new Response('<html>proxy</html>', { status, headers: { 'Content-Type': 'text/html' } });
  await expect(html(524), true, 'Cloudflare 524');
  await expect(html(520), true, 'Cloudflare 520');
  await expect(html(408), true, '408 request timeout');
  await expect(html(504), true, 'a bare 504');
  await expect(() => { throw new TypeError('Failed to fetch'); }, true, 'the connection failed with no answer');
  await expect(() => new Response('<html>signed in</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }), true, 'a 200 that is not JSON');
  // S7: a 2xx without JE's acknowledgement (api-client reads an empty body as {}) may follow a write that went through.
  await expect(() => new Response(null, { status: 200 }), true, 'an empty 200');
  await expect(() => new Response(null, { status: 204 }), true, 'a 204');
  await expect(() => jsonResponse({}), true, 'a 200 without JE\'s answer');
  await expect(() => jsonResponse([]), true, 'a 200 with a JSON array');
  await expect(() => jsonResponse({ ok: 'true', dispatched: {}, errors: null }), true, 'a 200 whose fields have the wrong types');
  // nginx answers 502 when Jellyfin closes the connection after reading the write: no JE body, so unknown.
  await expect(html(502), true, 'a proxy 502 with an HTML body');
  await expect(() => new Response(null, { status: 502 }), true, 'a proxy 502 with no body');
  await expect(() => jsonResponse({ message: 'Bad Gateway' }, 502), true, 'a 502 whose JSON is not JE\'s {error}');
  // S2/C1: a proxy or gateway that writes JSON with a string error (Spring Cloud Gateway, Fastify, hapi) carries
  // no JE marker, so the write may have gone through.
  await expect(() => jsonResponse({ error: 'Bad Gateway' }, 502), true, 'a proxy 502 with JSON {error}');
  await expect(() => jsonResponse({ timestamp: '2026-12-06T00:00:00Z', status: 502, error: 'Bad Gateway', path: '/JellyfinEnhanced/arr/search/grab' }, 502), true, 'a Spring-style gateway 502');
  await expect(() => jsonResponse({ statusCode: 502, error: 'Bad Gateway', message: 'upstream reset' }, 502), true, 'a Fastify/hapi gateway 502');
  await expect(() => jsonResponse({ error: 'Add failed: HTTP 500', outcomeUnknown: 'false' }, 502), true, 'a marker that is not the boolean false');
  await expect(() => jsonResponse({ outcomeUnknown: false }, 502), true, 'a marker with no error string');
  // JE's own failures (Grab failed / Add failed) are 502 with {error, outcomeUnknown: false}: definite.
  await expect(() => jsonResponse({ error: 'Add failed: HTTP 500', outcomeUnknown: false }, 502), false, 'JE\'s marked 502 is a failure');
  await expect(() => jsonResponse({ error: 'Bad gateway', outcomeUnknown: true }, 502), true, 'a 502 whose body says outcomeUnknown');
  await expect(() => jsonResponse({ error: 'Grab failed: HTTP 500' }, 500), false, 'a 500 is a failure');
  await expect(() => jsonResponse({ error: 'bad' }, 400), false, 'a 400 is a refusal');
  // A refusal JE raises itself before sending is not unknown either.
  await assert.rejects(P.setMonitored(MOVIE, 'yes', 'tv'), err => { assert.equal(P.isOutcomeUnknown(err), false); return true; });
  // JE's own acknowledgements are successes.
  reply = () => jsonResponse({ ok: true, arrId: 3, dispatched: [{ instanceName: 'tv', commandName: 'x' }], errors: [] });
  for (const write of writes) await write();
  // Grab and add need ok === true; monitor and auto need both arrays.
  reply = () => jsonResponse({ ok: true });
  await P.grab(MOVIE, 'k');
  await assert.rejects(P.setMonitored(MOVIE, true, 'tv'), err => P.isOutcomeUnknown(err));
  reply = () => jsonResponse({ dispatched: [], errors: [] });
  await P.setMonitored(MOVIE, true, 'tv');
  await assert.rejects(P.grab(MOVIE, 'k'), err => P.isOutcomeUnknown(err));
  reply = () => jsonResponse({ dispatched: [] });
  await assert.rejects(P.autoSearch(MOVIE), err => P.isOutcomeUnknown(err));
  // The marker on the error itself counts first.
  assert.equal(P.isOutcomeUnknown(Object.assign(new Error('x'), { outcomeUnknown: true, status: 500 })), true);
});

test('writes go once (no retry on a 502); a write timeout is an unknown outcome (A8); 410 is an expired list', async t => {
  let grabStatus = 502;
  const routesRef = { grab: null };
  const h = setup(t, {
    routes: {
      '/arr/search/auto': () => jsonResponse({ error: 'boom' }, 502),
      '/arr/search/grab': req => routesRef.grab ? routesRef.grab(req) : grabStatus ? jsonResponse({ error: grabStatus === 410 ? 'This release list has expired. Search again.' : 'Grab failed: HTTP 500', outcomeUnknown: false }, grabStatus) : hang(req),
      '/arr/search/add': ({ body }) => ({ ok: true, arrId: 7, echo: body }),
      '/arr/search/monitor': { dispatched: [{ instanceName: 'tv', commandName: 'monitor' }], errors: [] },
    },
  });
  const { P } = h;
  await assert.rejects(P.autoSearch(MOVIE), err => err.status === 502);
  assert.equal(h.requests.filter(r => r.path === '/arr/search/auto').length, 1, 'never retried');
  assert.deepEqual(h.requests[0].body, { itemId: MOVIE, instanceName: null });

  await assert.rejects(P.grab(MOVIE, 'k1'), err => { assert.deepEqual(plain(P.describeWriteError(err)), { text: 'Grab failed: HTTP 500', tone: 'error', unknown: false, expired: false }); return true; });
  grabStatus = 410;
  await assert.rejects(P.grab(MOVIE, 'k1'), err => { const d = P.describeWriteError(err); assert.equal(d.expired, true); assert.equal(d.text, 'arr_search_grab_expired'); return true; });
  grabStatus = 0;
  P.TIMEOUTS.grab = 5;
  await assert.rejects(P.grab(MOVIE, 'k1'), err => { assert.deepEqual(plain(P.describeWriteError(err)), { text: 'arr_search_outcome_unknown', tone: 'warning', unknown: true, expired: false }); return true; });
  assert.equal(h.requests.filter(r => r.path === '/arr/search/grab').length, 3);
  assert.deepEqual(h.requests.at(-1).body, { itemId: MOVIE, key: 'k1' });

  // Contract 1: the server's 504 with outcomeUnknown is an unknown outcome too, sent once. So is a bare 504
  // (a reverse proxy's gateway timeout can follow a grab that went through), but JE's own 502 with {error} stays a failure.
  grabStatus = 504;
  h.P.TIMEOUTS.grab = 45000;
  let unknownBody = true;
  const grabRoute = h.requests.length;
  routesRef.grab = () => jsonResponse({ error: 'No answer', outcomeUnknown: unknownBody }, 504);
  await assert.rejects(P.grab(MOVIE, 'k2'), err => { assert.equal(err.status, 504); assert.deepEqual(plain(P.describeWriteError(err)), { text: 'arr_search_outcome_unknown', tone: 'warning', unknown: true, expired: false }); return true; });
  assert.equal(h.requests.length - grabRoute, 1, 'a 504 is not retried');
  unknownBody = false;
  await assert.rejects(P.grab(MOVIE, 'k2'), err => { assert.deepEqual(plain(P.describeWriteError(err)), { text: 'arr_search_outcome_unknown', tone: 'warning', unknown: true, expired: false }); return true; });
  routesRef.grab = () => new Response('<html>Gateway Timeout</html>', { status: 504, headers: { 'Content-Type': 'text/html' } });
  await assert.rejects(P.grab(MOVIE, 'k2'), err => { assert.equal(plain(P.describeWriteError(err)).unknown, true, 'a proxy 504 with no JSON body'); return true; });
  routesRef.grab = () => jsonResponse({ error: 'Grab failed: HTTP 500', outcomeUnknown: false }, 502);
  await assert.rejects(P.grab(MOVIE, 'k2'), err => { assert.deepEqual(plain(P.describeWriteError(err)), { text: 'Grab failed: HTTP 500', tone: 'error', unknown: false, expired: false }, 'JE\'s 502 is a failure'); return true; });
  routesRef.grab = () => new Response('<html>502 Bad Gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } });
  await assert.rejects(P.grab(MOVIE, 'k2'), err => { assert.equal(plain(P.describeWriteError(err)).unknown, true, 'a proxy 502 with no JSON body'); return true; });
  assert.equal(h.requests.length - grabRoute, 5, 'no 502 is retried');
  routesRef.grab = null;

  // A9: "auto" (or nothing) is null, an explicit type is sent; numbers and flags are normalised.
  await P.addItem({ itemId: MOVIE, instanceName: 'tv', qualityProfileId: '4', rootFolderPath: '/tv', seriesType: 'auto', monitored: false });
  assert.deepEqual(h.requests.at(-1).body, { itemId: MOVIE, instanceName: 'tv', qualityProfileId: 4, rootFolderPath: '/tv', monitored: false, searchOnAdd: true, minimumAvailability: null, seriesType: null });
  await P.addItem({ itemId: MOVIE, instanceName: 'tv', qualityProfileId: 4, rootFolderPath: '/tv', seriesType: 'anime' });
  assert.equal(h.requests.at(-1).body.seriesType, 'anime');
  // C2: the add options' revision goes back with the add; an empty or missing one is not sent.
  await P.addItem({ itemId: MOVIE, instanceName: 'tv', qualityProfileId: 4, rootFolderPath: '/tv', revision: '0123456789abcdef' });
  assert.equal(h.requests.at(-1).body.revision, '0123456789abcdef');
  await P.addItem({ itemId: MOVIE, instanceName: 'tv', qualityProfileId: 4, rootFolderPath: '/tv', revision: '' });
  assert.equal('revision' in h.requests.at(-1).body, false);
  assert.equal(P.isConfigurationChanged({ status: 400, responseJSON: { error: 'x', code: 'configurationChanged' } }), true);
  assert.equal(P.isConfigurationChanged({ status: 400, responseJSON: { error: 'x' } }), false);
  assert.equal(P.isConfigurationChanged({ status: 502, responseJSON: { error: 'x', code: 'configurationChanged' } }), false);
  assert.equal(P.isConfigurationChanged(null), false);

  // A2: monitor needs an instance and an explicit boolean; nothing is sent otherwise.
  const before = h.requests.length;
  await assert.rejects(P.setMonitored(MOVIE, true, ''));
  await assert.rejects(P.setMonitored(MOVIE, 'yes', 'tv'));
  assert.equal(h.requests.length, before);
  await P.setMonitored(MOVIE, false, 'tv');
  assert.deepEqual(h.requests.at(-1).body, { itemId: MOVIE, monitored: false, instanceName: 'tv' });
});

test('a grab cut short by a change of user may have gone through: its outcome is unknown, not a failure', async t => {
  const h = setup(t, { routes: { '/arr/search/grab': hang } });
  const failed = assert.rejects(h.P.grab(MOVIE, 'k1'), err => { assert.equal(plain(h.P.describeWriteError(err)).unknown, true); return true; });
  await h.settle();
  assert.equal(h.requests.length, 1);
  h.switchUser();
  await failed;
});

test('errorMessage: permission, the server\'s error, a ProblemDetails title, then the message', t => {
  const { P } = setup(t);
  assert.equal(P.errorMessage({ status: 403 }), 'arr_search_error_forbidden');
  assert.equal(P.errorMessage({ status: 401 }), 'error_signed_out', 'an ended sign-in is not a missing permission');
  assert.equal(P.errorMessage({ status: 400, responseJSON: { error: 'instanceName is required.' }, message: 'HTTP 400' }), 'instanceName is required.');
  assert.equal(P.errorMessage({ status: 400, responseJSON: { title: 'One or more validation errors occurred.' } }), 'One or more validation errors occurred.');
  assert.equal(P.errorMessage({ message: 'HTTP 500' }), 'HTTP 500');
  assert.equal(P.errorMessage(null), 'unknown_error');
});

test('runAutoSearch toasts the outcome, escaped; nothing for a user who signed out meanwhile', async t => {
  let answer = { dispatched: [{ instanceName: 'a' }, { instanceName: 'b' }], errors: [] };
  const h = setup(t, { routes: { '/arr/search/auto': () => answer } });
  await h.P.runAutoSearch(MOVIE);
  assert.deepEqual(h.toasts(), ['arr_search_started:2']);
  const role = () => h.shown.at(-1).getAttribute('role');
  assert.equal(role(), null, 'read when the screen reader has finished its sentence');
  h.JE.pluginConfig.DownloadsPageEnabled = true;
  await h.P.runAutoSearch(MOVIE);
  assert.equal(h.toasts().at(-1), 'arr_search_started_downloads:2');
  answer = { dispatched: [], errors: [{ instanceName: 'movies', reason: '<b>HTTP 500</b>' }] };
  await h.P.runAutoSearch(MOVIE);
  assert.equal(h.toasts().at(-1), 'arr_search_none_started: movies: &lt;b&gt;HTTP 500&lt;/b&gt;');
  assert.equal(role(), 'alert', 'nothing was started: a screen reader says it at once');
  answer = { dispatched: [], errors: [] };
  await h.P.runAutoSearch(MOVIE);
  assert.equal(h.toasts().at(-1), 'arr_search_not_tracked');
  const late = h.P.runAutoSearch(MOVIE);
  h.switchUser();
  assert.equal(await late, null);
  assert.deepEqual(h.toasts(), [], 'neither it nor those before are there for the next user');
});

test('Search reports instances that got the request but did not answer in time as "may have started", never as failures (contract 1)', async t => {
  let answer = { dispatched: [], errors: [{ instanceName: 'tv', reason: 'Sonarr did not answer in time.', outcomeUnknown: true }] };
  const h = setup(t, { routes: { '/arr/search/auto': () => answer } });
  const handle = h.P.openDialog({ title: 'Manage' });
  const status = () => [h.document.querySelector('.je-as-status').className, h.document.querySelector('.je-as-status-text')?.textContent];
  await h.P.runAutoSearch(MOVIE, handle);
  assert.deepEqual(status(), ['je-as-status je-as-status-warning', 'arr_search_outcome_unknown_on:tv']);
  answer = { dispatched: [{ instanceName: 'a' }], errors: [{ instanceName: 'tv', reason: 'x', outcomeUnknown: true }, { instanceName: 'tv4k', reason: 'y', outcomeUnknown: true }] };
  await h.P.runAutoSearch(MOVIE, handle);
  assert.deepEqual(status(), ['je-as-status je-as-status-warning', 'arr_search_started:1 arr_search_outcome_unknown_on:tv, tv4k']);
  answer = { dispatched: [], errors: [{ instanceName: 'other', reason: 'HTTP 500', outcomeUnknown: false }, { instanceName: 'tv', reason: 'x', outcomeUnknown: true }] };
  await h.P.runAutoSearch(MOVIE, handle);
  assert.deepEqual(status(), ['je-as-status je-as-status-warning', 'arr_search_outcome_unknown_on:tv arr_search_not_started_on:other|HTTP 500']);
  // outcomeUnknown false is an ordinary failure.
  answer = { dispatched: [], errors: [{ instanceName: 'other', reason: 'HTTP 500', outcomeUnknown: false }] };
  await h.P.runAutoSearch(MOVIE, handle);
  assert.deepEqual(status(), ['je-as-status je-as-status-error', 'arr_search_none_started: other: HTTP 500']);
  // S7: an empty 2xx (a proxy's made-up success) is not "not tracked": a search may have started.
  answer = new Response(null, { status: 200 });
  assert.equal(await h.P.runAutoSearch(MOVIE, handle), null);
  assert.deepEqual(status(), ['je-as-status je-as-status-warning', 'arr_search_outcome_unknown']);
  answer = { dispatched: [], errors: [{ instanceName: 'other', reason: 'HTTP 500', outcomeUnknown: false }] };
  await h.P.runAutoSearch(MOVIE, handle);
  assert.deepEqual(status(), ['je-as-status je-as-status-error', 'arr_search_none_started: other: HTTP 500']);
  // The whole request answered 504 with outcomeUnknown.
  answer = jsonResponse({ error: 'No answer', outcomeUnknown: true }, 504);
  await h.P.runAutoSearch(MOVIE, handle);
  assert.deepEqual(status(), ['je-as-status je-as-status-warning', 'arr_search_outcome_unknown']);
  assert.equal(h.requests.filter(r => r.path === '/arr/search/auto').length, 7);
  handle.close();
  await h.wait(30);
});

test('unknown-outcome wording never claims a timeout: a proxy\'s 502/520 or a lost connection answers at once (r5 S6)', () => {
  const en = JSON.parse(readFileSync(new URL('../../../../Jellyfin.Plugin.JellyfinEnhanced/js/locales/en.json', import.meta.url)));
  for (const key of ['arr_search_outcome_unknown', 'arr_search_outcome_unknown_on', 'arr_search_monitor_outcome_unknown', 'arr_search_grab_unknown']) {
    assert.match(en[key], /^Couldn't confirm/, key);
    assert.doesNotMatch(en[key], /in time|No answer/i, key);
  }
  assert.match(en.arr_search_outcome_unknown_on, /\{instance\}/);
});

test('Search reports every outcome by instance: started, may have started, and each definite failure on its own instance (r4 S8)', async t => {
  let answer = null;
  const h = setup(t, { routes: { '/arr/search/auto': () => answer } });
  const handle = h.P.openDialog({ title: 'Manage' });
  const status = () => [h.document.querySelector('.je-as-status').className.replace('je-as-status je-as-status-', ''), h.document.querySelector('.je-as-status-text')?.textContent];
  const run = async (value) => { answer = value; await h.P.runAutoSearch(MOVIE, handle); return status(); };
  const refused = (instanceName, reason = 'HTTP 500') => ({ instanceName, reason, outcomeUnknown: false });
  const unknown = instanceName => ({ instanceName, reason: 'no answer', outcomeUnknown: true });

  // A may have started, B refused: B's refusal is B's, not a failure of the whole search.
  assert.deepEqual(await run({ dispatched: [], errors: [unknown('a'), refused('b')] }), ['warning', 'arr_search_outcome_unknown_on:a arr_search_not_started_on:b|HTTP 500']);
  // A started, B refused: a warning that names B, not a success.
  assert.deepEqual(await run({ dispatched: [{ instanceName: 'a' }], errors: [refused('b')] }), ['warning', 'arr_search_started:1 arr_search_not_started_on:b|HTTP 500']);
  // C started, A may have, B refused: all three outcomes.
  assert.deepEqual(await run({ dispatched: [{ instanceName: 'c' }], errors: [unknown('a'), refused('b', 'refused')] }), ['warning', 'arr_search_started:1 arr_search_outcome_unknown_on:a arr_search_not_started_on:b|refused']);
  // Every instance refused: the all-failed words, each refusal named.
  assert.deepEqual(await run({ dispatched: [], errors: [refused('b', 'r1'), refused('d', 'r2')] }), ['error', 'arr_search_none_started: b: r1; d: r2']);
  // More than three: three named, then "+N more".
  assert.deepEqual(await run({ dispatched: [], errors: ['b', 'd', 'e', 'f', 'g'].map(n => refused(n)) }), ['error', 'arr_search_none_started: b: HTTP 500; d: HTTP 500; e: HTTP 500; arr_search_more_failed:2']);
  assert.deepEqual(await run({ dispatched: [{ instanceName: 'a' }], errors: ['b', 'd', 'e', 'f'].map(n => refused(n)) }), ['warning', 'arr_search_started:1 arr_search_not_started_on:b|HTTP 500 arr_search_not_started_on:d|HTTP 500 arr_search_not_started_on:e|HTTP 500 arr_search_more_failed:1']);
  // Success only when everything started.
  assert.deepEqual(await run({ dispatched: [{ instanceName: 'a' }, { instanceName: 'b' }], errors: [] }), ['success', 'arr_search_started:2']);
  handle.close();

  // From the menu (no dialog) the toast names the refused instance too, escaped.
  answer = { dispatched: [{ instanceName: 'a' }], errors: [refused('<b>4k</b>')] };
  await h.P.runAutoSearch(MOVIE);
  assert.equal(h.toasts().at(-1), 'arr_search_started:1 arr_search_not_started_on:&lt;b&gt;4k&lt;/b&gt;|HTTP 500');
  await h.wait(30);
});

test('with toasts off, a report the user would otherwise miss falls back to a Jellyfin notification (K17)', async t => {
  const h = setup(t, { config: { ToastDuration: 0 }, routes: { '/arr/search/auto': { dispatched: [{}], errors: [] } } });
  const shown = [];
  h.load('core/dom-observer.js');
  h.load('enhanced/homeremoval/features-remove-home.js'); // publishes JE.homeRemoval, which forwards the member below
  h.JE.internals.features.showNotification = (message, type) => shown.push([message, type]);
  await h.P.runAutoSearch(MOVIE);
  assert.deepEqual(h.toasts(), []);
  assert.deepEqual(shown, [['arr_search_started:1', 'success']]);
});

test('the dialog shell: labelled modal above the sheet, own keys, TV focus container; X, Escape and the backdrop close and return focus', async t => {
  const h = setup(t, { html: '<button id="opener">⋮</button>' });
  const { P } = h;
  const opener = h.document.getElementById('opener');
  const handle = P.openDialog({ title: 'Manage', icon: 'dns', opener });
  const dialog = h.document.querySelector('.je-as-dialog');
  assert.equal(dialog.getAttribute('role'), 'dialog');
  assert.equal(dialog.getAttribute('aria-modal'), 'true');
  assert.equal(h.document.getElementById(dialog.getAttribute('aria-labelledby')).textContent, 'dnsManage');
  assert.ok(dialog.hasAttribute('data-je-own-keys'), 'K5');
  assert.ok(dialog.classList.contains('focuscontainer'), 'K6');
  assert.match(h.document.getElementById('je-arr-search').textContent, /\.je-as-backdrop\{[^}]*z-index:1000001/, 'U2');
  assert.equal(h.document.activeElement, dialog);
  assert.equal(h.document.querySelector('.je-as-x').getAttribute('aria-label'), 'arr_search_close');
  handle.setSubtitle('<img src=x onerror=alert(1)>');
  assert.equal(h.document.querySelector('.je-as-subtitle').textContent, '<img src=x onerror=alert(1)>');
  assert.equal(h.document.querySelector('.je-as-subtitle img'), null);
  let closes = 0;
  handle.onClose(() => closes++);
  h.document.querySelector('.je-as-x').dispatchEvent(new h.window.MouseEvent('click', { bubbles: true }));
  assert.equal(h.document.querySelector('.je-as-backdrop'), null);
  assert.equal(closes, 1);
  assert.equal(handle.isActive(), false);
  assert.equal(h.document.activeElement, opener, 'focus returns to the opener');
  handle.close();
  assert.equal(closes, 1, 'close is idempotent');

  P.openDialog({ title: 'A', opener });
  h.document.querySelector('.je-as-dialog').dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(h.document.querySelector('.je-as-backdrop'), null, 'Escape closes');

  P.openDialog({ title: 'B', opener });
  h.document.querySelector('.je-as-dialog').dispatchEvent(new h.window.MouseEvent('click', { bubbles: true }));
  assert.ok(h.document.querySelector('.je-as-backdrop'), 'a click inside stays open');
  h.document.querySelector('.je-as-backdrop').dispatchEvent(new h.window.MouseEvent('click', { bubbles: true }));
  assert.equal(h.document.querySelector('.je-as-backdrop'), null, 'the backdrop closes');

  const first = P.openDialog({ title: 'first' });
  const second = P.openDialog({ title: 'second' });
  assert.equal(first.isActive(), false, 'a second dialog closes the first');
  assert.equal(h.document.querySelectorAll('.je-as-backdrop').length, 1);
  h.switchUser();
  assert.equal(second.isActive(), false, 'a user switch closes it');
  assert.equal(h.document.querySelector('.je-as-backdrop'), null);
  await h.wait(30);
});

test('Tab wraps inside the dialog and focus that escapes is pulled back', async t => {
  const h = setup(t, { html: '<button id="outside">x</button>' });
  const handle = h.P.openDialog({ title: 'T' });
  const a = h.P.button({ text: 'A' });
  const b = h.P.button({ text: 'B' });
  handle.body.append(a);
  handle.foot.append(b);
  const x = h.document.querySelector('.je-as-x');
  b.focus();
  b.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  assert.equal(h.document.activeElement, x, 'Tab from the last control wraps to the first');
  x.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
  assert.equal(h.document.activeElement, b, 'Shift+Tab from the first wraps to the last');
  h.document.getElementById('outside').focus();
  assert.equal(h.document.activeElement, b, 'focus outside is pulled back to where it was');
  b.remove(); h.document.getElementById('outside').focus();
  assert.equal(h.document.activeElement, handle.dialog, 'and to the dialog when that control is gone');
  handle.close();
  await h.wait(30);
});

test('the status line reports in the dialog (U1), a late result becomes a toast (U11), another user\'s is dropped', async t => {
  const h = setup(t);
  const handle = h.P.openDialog({ title: 'T' });
  let again = 0;
  assert.equal(h.P.report(handle, 'arr_search_grab_expired', 'error', { action: { label: 'arr_search_search_again', icon: 'refresh', onClick: () => again++ } }), 'status');
  const status = h.document.querySelector('.je-as-status');
  assert.equal(status.getAttribute('role'), 'status');
  assert.equal(status.getAttribute('aria-live'), 'polite');
  assert.ok(status.classList.contains('je-as-status-error'));
  assert.equal(status.querySelector('.je-as-status-text').textContent, 'arr_search_grab_expired');
  status.querySelector('.je-as-status-action').dispatchEvent(new h.window.MouseEvent('click', { bubbles: true }));
  assert.equal(again, 1);
  assert.deepEqual(h.toasts(), []);
  handle.clearStatus();
  assert.equal(status.textContent, '');
  handle.close();
  assert.equal(h.P.report(handle, 'Added <b>', 'success'), 'toast');
  assert.deepEqual(h.toasts(), ['Added &lt;b&gt;']);
  h.switchUser();
  assert.equal(h.P.report(handle, 'late', 'success'), 'dropped');
  await h.wait(30);
});

test('phone Back closes the dialog: its history entry is pushed only after the item menu has gone (U6, K10)', async t => {
  const h = setup(t, { html: '<div class="dialog actionSheet" id="sheet"></div>' });
  h.window.history.replaceState(null, '', '#!/details?id=1');
  const startHref = h.window.location.href;
  const handle = h.P.openDialog({ title: 'T' });
  await h.wait(80);
  assert.equal(h.window.history.state?.jeArrSearch, undefined, 'nothing pushed while the sheet is still there');
  // The closing sheet's own history step changes the address: that must not close the dialog.
  h.window.location.hash = '#!/details?id=1&dlg=1';
  await h.wait(10);
  assert.equal(handle.isActive(), true);
  h.window.history.replaceState(null, '', startHref);
  h.document.getElementById('sheet').remove();
  await h.wait(80);
  assert.ok(h.window.history.state?.jeArrSearch, 'pushed once the sheet is gone');
  assert.equal(h.window.location.href, startHref, 'same address');
  h.window.history.back();
  await h.wait(30);
  assert.equal(handle.isActive(), false, 'Back closed it');
  assert.equal(h.document.querySelector('.je-as-backdrop'), null);

  // X with our entry on top takes the entry back off.
  const second = h.P.openDialog({ title: 'U' });
  await h.armed();
  assert.ok(h.window.history.state?.jeArrSearch);
  const length = h.window.history.length;
  await second.close();
  assert.equal(h.window.history.state?.jeArrSearch, undefined);
  assert.equal(h.window.history.length, length, 'back, not a new entry');

  // Navigating elsewhere once armed closes it.
  const third = h.P.openDialog({ title: 'V' });
  await h.wait(30);
  h.window.location.hash = '#!/movies';
  await h.wait(10);
  assert.equal(third.isActive(), false);
});

test('a navigation closes the dialog before its history entry is armed, and a router pushState closes it after (R1 S3)', async t => {
  const h = setup(t, { html: '<div class="dialog actionSheet" id="sheet"></div>' });
  h.window.history.replaceState(null, '', `#!/details?id=${MOVIE}`);
  const first = h.P.openDialog({ title: 'T' });
  await h.wait(30);
  assert.equal(h.window.history.state?.jeArrSearch, undefined, 'not armed while the sheet is there');
  h.window.history.pushState({}, '', '#!/details?id=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
  await h.wait(10);
  assert.equal(first.isActive(), false, 'another item before arming closes it');
  assert.equal(h.document.querySelector('.je-as-backdrop'), null);
  assert.equal(h.window.history.state?.jeArrSearch, undefined, 'and it never arms');

  h.document.getElementById('sheet').remove();
  const second = h.P.openDialog({ title: 'U' });
  await h.armed();
  assert.ok(h.window.history.state?.jeArrSearch, 'armed');
  h.window.history.pushState({}, '', '#!/movies');
  await h.wait(10);
  assert.equal(second.isActive(), false, 'the router\'s pushState (no hashchange) closes it once armed');
});

test('on the TV layout focus rests on a real control, so the remote\'s arrows can move from it; elsewhere on the dialog', async t => {
  const h = setup(t, { html: '<button id="outside">x</button>' });
  h.document.documentElement.classList.add('layout-tv');
  const handle = h.P.openDialog({ title: 'T' });
  assert.equal(h.document.activeElement, h.document.querySelector('.je-as-x'), 'opens on the close button while the body loads');
  const enter = repeat => { const event = new h.window.KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true }); h.document.activeElement.dispatchEvent(event); return event.defaultPrevented; };
  assert.deepEqual([enter(true), enter(false)], [true, false], 'the press that opened it, held too long, does not close it again; the next one may');
  const a = h.P.button({ text: 'A' });
  handle.body.append(a);
  h.document.getElementById('outside').focus();
  assert.equal(h.document.activeElement, h.document.querySelector('.je-as-x'), 'the closing menu takes it: a second press of OK must not hit what has been drawn meanwhile');
  const last = h.P.button({ text: 'B' }); handle.body.append(last); last.focus(); h.document.getElementById('outside').focus();
  assert.equal(h.document.activeElement, last, 'focus that escapes comes back to where it was');
  last.remove(); h.document.getElementById('outside').focus();
  assert.equal(h.document.activeElement, a, 'and to the first control in the body when that is gone');
  handle.dialog.focus(); h.document.getElementById('outside').focus();
  assert.equal(h.document.activeElement, a, 'not to the dialog itself, from which the arrows reach nothing');
  handle.close();
  h.document.documentElement.classList.remove('layout-tv');
  h.P.openDialog({ title: 'U' });
  assert.equal(h.document.activeElement, h.document.querySelector('.je-as-dialog'), 'not on the TV layout: the dialog itself (no phone keyboard pops up)');
  await h.wait(30);
});

test('OK held too long on Close of an Arr dialog does not press its opener; letting go or clicking works at once', async t => {
  const h = setup(t, { html: '<button id="opener">Search</button>' });
  const opener = h.document.getElementById('opener');
  let clicks = 0;
  opener.addEventListener('click', () => { clicks++; });
  const press = (repeat = false) => {
    const event = new h.window.KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true });
    h.document.activeElement.dispatchEvent(event);
    if (!event.defaultPrevented) h.document.activeElement.click();
    return event;
  };
  opener.focus();
  h.P.openDialog({ title: 'T', opener });
  // Release the open press before closing.
  h.document.activeElement.dispatchEvent(new h.window.KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
  h.document.querySelector('.je-as-x').focus();
  press();
  assert.equal(h.document.querySelector('.je-as-dialog'), null);
  assert.equal(h.document.activeElement, opener);
  assert.equal(press(true).defaultPrevented, true, 'held Enter does not press the opener');
  assert.equal(clicks, 0);
  opener.dispatchEvent(new h.window.KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
  press();
  assert.equal(clicks, 1, 'letting go works at once');
  h.P.openDialog({ title: 'T2', opener });
  h.document.querySelector('.je-as-x').click();
  opener.click();
  assert.equal(clicks, 2, 'pointer click works at once');
  await h.wait(30);
});

test('OK on a remote ticks a box and moves a switch, once per press; a keyboard has the space bar for it', async t => {
  const h = setup(t), handle = h.P.openDialog({ title: 'T' }), changes = [];
  const { field, input } = h.P.buildCheck({ label: 'Monitored', checked: false, isSwitch: true, onChange: on => changes.push(on) });
  handle.body.append(field);
  const ok = (repeat = false) => { const event = new h.window.KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true }); input.dispatchEvent(event); return event.defaultPrevented; };
  assert.equal(ok(), false); assert.deepEqual(changes, []);
  h.document.documentElement.classList.add('layout-tv');
  assert.equal(ok(), true); assert.equal(ok(true), true, 'held down'); assert.deepEqual(changes, [true]);
  ok(); assert.deepEqual(changes, [true, false]);
  h.document.documentElement.classList.remove('layout-tv');
  handle.close(); await h.wait(30);
});

test('buildSelect makes a labelled emby-select; on the TV layout it opens an in-dialog picker that Back closes alone (U8)', async t => {
  const h = setup(t);
  h.document.documentElement.classList.add('layout-tv');
  const handle = h.P.openDialog({ title: 'T' });
  const changes = [];
  const { field, select } = h.P.buildSelect({ label: 'arr_search_sort', options: [{ value: 'default', label: 'Best' }, { value: 'size', label: 'Size <b>' }], value: 'default', onChange: v => changes.push(v) });
  handle.body.append(field);
  assert.equal(select.getAttribute('is'), 'emby-select');
  assert.ok(select.classList.contains('emby-select'), 'class set first, so emby-select adds no label of its own');
  assert.equal(field.querySelector('label').htmlFor, select.id);
  assert.equal(select.options[1].textContent, 'Size <b>');
  select.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const picker = h.document.querySelector('.je-as-tv-picker');
  assert.ok(picker, 'picker opened');
  assert.deepEqual(Array.from(picker.querySelectorAll('button')).map(b => [b.textContent, b.getAttribute('aria-selected')]), [['Best', 'true'], ['Size <b>', 'false']]);
  picker.querySelectorAll('button')[1].dispatchEvent(new h.window.MouseEvent('click', { bubbles: true }));
  assert.equal(select.value, 'size');
  assert.deepEqual(changes, ['size']);
  assert.equal(h.document.querySelector('.je-as-tv-picker'), null);
  select.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  assert.ok(h.document.querySelector('.je-as-tv-picker'));
  h.document.activeElement.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(h.document.querySelector('.je-as-tv-picker'), null, 'Back closed the picker');
  assert.equal(handle.isActive(), true, 'and not the dialog');
  assert.equal(h.document.activeElement, select);
  handle.close();
  await h.wait(30);
});

test('on the TV layout OK held too long on a select neither chooses from the list it opened nor opens the list again', async t => {
  const h = setup(t);
  h.document.documentElement.classList.add('layout-tv');
  const handle = h.P.openDialog({ title: 'T' }), list = () => h.document.querySelector('.je-as-tv-picker');
  const { field, select } = h.P.buildSelect({ label: 'arr_search_sort', options: [{ value: 'a', label: 'a' }, { value: 'b', label: 'b' }] });
  handle.body.append(field);
  select.focus();
  pressEnter(h);
  pressEnter(h, true);
  assert.ok(list(), 'the list stays open');
  list().children[1].focus();
  pressEnter(h);
  assert.deepEqual([select.value, h.document.activeElement], ['b', select]);
  pressEnter(h, true);
  assert.equal(list(), null, 'the list stays closed');
  handle.close();
  await h.wait(30);
});

test('on the TV layout only Enter opens the picker: any other key passes the select, also one that is no KeyboardEvent', async t => {
  const h = setup(t);
  h.document.documentElement.classList.add('layout-tv');
  const handle = h.P.openDialog({ title: 'T' });
  const { field, select } = h.P.buildSelect({ label: 'arr_search_sort', options: [{ value: 'a', label: 'a' }, { value: 'b', label: 'b' }] });
  handle.body.append(field);
  const reached = [];
  h.document.addEventListener('keydown', event => { reached.push(event.key); });
  const init = { bubbles: true, cancelable: true };
  const plain = fields => Object.assign(new h.window.Event('keydown', init), fields);
  const moves = {
    'a KeyboardEvent': new h.window.KeyboardEvent('keydown', { key: 'ArrowDown', ...init }),
    'a TV shell\'s plain Event': plain({ key: 'ArrowDown', keyCode: 40 }),
    'a plain Event without a key': plain({ keyCode: 40 }),
  };
  for (const [name, event] of Object.entries(moves)) {
    select.focus();
    select.dispatchEvent(event);
    assert.equal(h.document.querySelector('.je-as-tv-picker'), null, `${name}: no picker`);
    assert.equal(event.defaultPrevented, false, `${name}: not prevented`);
  }
  assert.deepEqual(reached, ['ArrowDown', 'ArrowDown', undefined], 'jellyfin-web, which moves the focus, sees each of them');
  const enter = plain({ key: 'Enter', keyCode: 13 });
  select.dispatchEvent(enter);
  assert.ok(h.document.querySelector('.je-as-tv-picker'), 'a plain Enter opens it');
  assert.equal(enter.defaultPrevented, true);
  handle.close();
  await h.wait(30);
});

test('JE\'s shortcuts skip keys typed in the dialog (K5)', async t => {
  const h = setup(t);
  const handle = h.P.openDialog({ title: 'T' });
  const { field, select } = h.P.buildSelect({ label: 'x', options: [{ value: 'a', label: 'a' }] });
  handle.body.append(field);
  assert.ok(select.closest('[data-je-own-keys]'), 'a select inside is under data-je-own-keys');
  handle.close();
  await h.wait(30);
});

test('phone width: a Manage target row keeps its Monitored switch beside the name, badge or not (L3)', t => {
  const { P, document } = setup(t);
  P.openDialog({ title: 'x' });
  const css = document.getElementById('je-arr-search')?.textContent || '';
  const at = css.indexOf('@media (max-width:640px){');
  assert.ok(at >= 0, 'phone block present');
  let depth = 0;
  let end = at;
  for (let i = css.indexOf('{', at); i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) { end = i; break; }
  }
  const phone = css.slice(at, end);
  // A badge made the row wrap the switch onto its own left-aligned line; the name block wraps instead.
  assert.match(phone, /\.je-as-target\{flex-wrap:nowrap\}/);
  assert.match(phone, /\.je-as-target-name\{flex:1 1 0\}/);
  assert.match(phone, /\.je-as-target>\.je-as-switch,\.je-as-target>\.je-as-btn\{flex:0 1 auto\}/);
});
