import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, jsonResponse, deferred, plain } from '../../helpers/harness.mjs';
import { liveFixture } from '../../helpers/live.mjs';
import { rivalWindow } from '../../helpers/rival-window.mjs';

const MOVIE = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const EPISODE = 'dddddddddddddddddddddddddddddddd';

/** Off: not to be pressed at all (`disabled`), or while it works, when it keeps the focus. */
const off = control => control.disabled || control.getAttribute('aria-disabled') === 'true';

/** A context answer for a tracked movie (overrides merged in). */
const movieCtx = (over = {}) => ({
  kind: 'movie', service: 'radarr', name: 'The Movie', seasonNumber: null, episodeNumber: null, hasIdentity: true,
  serviceConfigured: true, supportsInteractive: true, canManage: true,
  targets: [{ instanceName: 'movies', service: 'radarr', monitored: true, hasFile: false }], addableInstances: [], errors: [], ...over,
});

/** One release as the server lists it. */
const rel = (key, over = {}) => ({
  key, indexer: 'Indexer', title: `Release ${key}`, quality: 'Bluray-1080p', qualityWeight: 1, size: 2 * 1024 ** 3, ageHours: 48,
  seeders: null, leechers: null, protocol: 'usenet', approved: true, downloadAllowed: true, rejections: [], seasonNumber: null,
  fullSeason: false, releaseGroup: null, customFormatScore: 0, languages: [], indexerFlags: [], ...over,
});

/** A fetch that only ends when its signal aborts (as a browser's does). */
const hang = ({ signal }) => new Promise((resolve, reject) => {
  signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
});

/**
 * The Interactive Search dialog over the real UI kit, API client and arr Search core, with fetch
 * faked (`routes` by path after /JellyfinEnhanced: a value, a Response or a function of the
 * request); requests are recorded with their signal.
 */
function setup(t, { config = {}, routes = {}, html = '<button id="opener">⋮</button>', live } = {}) {
  const requests = [];
  const auth = { user: 'user-a' };
  const pages = [];
  const h = createHarness({
    html,
    JE: {
      pluginConfig: { ArrSearchEnabled: true, ArrSearchManageEnabled: true, ToastDuration: 1500, RadarrInstances: [{ Name: 'movies', Url: 'http://r', Enabled: true }], SonarrInstances: [{ Name: 'tv', Url: 'http://s', Enabled: true }], ...config },
      live: live?.live,
      t: (key, params) => params ? `${key}:${Object.values(params).join('|')}` : key,
      helpers: { isAdmin: () => true },
      loader: { openPage: (...args) => pages.push(args) },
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
  for (const file of ['enhanced/config.js', 'core/navigation.js', 'core/session.js', 'core/ui-kit.js', 'core/api-client.js', 'arr/search/arr-search-core.js', 'arr/search/arr-search-interactive.js']) h.load(file);
  const P = h.JE.internals.arrSearch;
  P.interactiveTiming.filterMs = 0;
  const settle = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise(resolve => setTimeout(resolve, 0)); };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const $ = sel => h.document.querySelector(sel);
  const $$ = sel => Array.from(h.document.querySelectorAll(sel));
  const click = el => el.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const change = (el, value) => { el.value = value; el.dispatchEvent(new h.window.Event('change', { bubbles: true })); };
  const type = (el, value) => { el.value = value; el.dispatchEvent(new h.window.Event('input', { bubbles: true })); };
  /** Enter on what has the focus, or its repeat while it is held: whether it arrives there. */
  const enter = repeat => {
    let arrives = false;
    h.document.addEventListener('keydown', () => { arrives = true; }, { capture: true, once: true });
    h.document.activeElement.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true }));
    return arrives;
  };
  const toasts = () => $$('.jellyfin-enhanced-toast').map(el => el.innerHTML);
  const switchUser = () => { auth.user += '-next'; h.JE.session.checkNow('test'); };
  /** Open the dialog for an item and let its first load finish. */
  const open = async (itemId = MOVIE) => {
    const handle = await P.openInteractive(itemId, $('#opener'));
    await settle();
    return handle;
  };
  const titles = () => $$('.je-as-rel .je-as-rel-title').map(el => el.textContent);
  const status = () => ({ text: $('.je-as-status .je-as-status-text')?.textContent || '', cls: $('.je-as-status')?.className || '', action: $('.je-as-status .je-as-status-action')?.textContent || '' });
  const of = path => requests.filter(r => r.path === path);
  const sortSelect = () => $$('.je-as-toolbar select').at(-1);
  return { ...h, P, requests, pages, settle, wait, $, $$, click, change, type, enter, toasts, switchUser, open, titles, status, of, sortSelect };
}

test('the dialog: titled, loading, then the subtitle names the season or the episode', async t => {
  let ctx = movieCtx({ kind: 'season', service: 'sonarr', name: 'Show', seasonNumber: 2, targets: [{ instanceName: 'tv', service: 'sonarr' }] });
  const gate = deferred();
  const h = setup(t, { routes: { '/arr/search/context': async () => { await gate.promise; return ctx; }, '/arr/search/releases': { releases: [] } } });
  const pending = h.P.openInteractive(EPISODE, h.$('#opener'));
  assert.equal(h.$('.je-as-title').textContent, 'travel_explorearr_search_interactive');
  assert.equal(h.$('.je-as-subtitle').textContent, 'arr_search_loading');
  assert.ok(h.$('.je-as-body .je-as-spinner'));
  gate.resolve();
  await pending;
  await h.settle();
  assert.equal(h.$('.je-as-subtitle').textContent, 'Show · arr_search_season:2');
  assert.deepEqual(h.of('/arr/search/releases').map(r => r.query), [{ itemId: EPISODE, instanceName: 'tv' }]);
  assert.equal(h.$('.je-as-list .je-as-msg').textContent, 'infoarr_search_no_releases');

  ctx = movieCtx({ kind: 'episode', service: 'sonarr', name: 'Show', seasonNumber: 1, episodeNumber: 2, targets: [{ instanceName: 'tv', service: 'sonarr' }] });
  h.P.forgetOpening();
  await h.open(EPISODE);
  assert.equal(h.$('.je-as-subtitle').textContent, 'Show · S01E02');
  assert.equal(h.$$('.je-as-backdrop').length, 1, 'the second open replaced the first');
});

test('guards: unknown, no identity, a whole series, no instance, not tracked (with each instance error as text); none lists releases', async t => {
  let ctx;
  const h = setup(t, { routes: { '/arr/search/context': () => ctx, '/arr/search/releases': { releases: [rel('k')] } } });
  const cases = [
    [movieCtx({ kind: 'unknown', service: null }), 'arr_search_not_arr_item'],
    [movieCtx({ hasIdentity: false }), 'arr_search_no_identity'],
    [movieCtx({ kind: 'series', service: 'sonarr', supportsInteractive: false }), 'arr_search_interactive_unsupported'],
    [movieCtx({ serviceConfigured: false }), 'arr_search_service_not_configured'],
    [movieCtx({ targets: [] }), 'arr_search_not_tracked'],
  ];
  for (const [answer, key] of cases) {
    ctx = answer;
    h.P.forgetOpening();
    await h.open();
    assert.equal(h.$('.je-as-body .je-as-msg').textContent, `info${key}`, key);
    assert.equal(h.$('.je-as-toolbar'), null);
  }
  // An older server (no resolutionComplete) and a complete resolution keep "not tracked".
  for (const extra of [{}, { resolutionComplete: true }]) {
    ctx = movieCtx({ targets: [], errors: [{ instanceName: '<img src=x onerror=alert(1)>', reason: 'HTTP 500' }, { instanceName: 'b', reason: 'season not found' }], ...extra });
    await h.open();
    assert.equal(h.$('.je-as-body .je-as-msg').textContent, 'infoarr_search_not_tracked');
    assert.deepEqual(h.$$('.je-as-errors > div').map(el => el.textContent), ['<img src=x onerror=alert(1)>: HTTP 500', 'b: season not found']);
    assert.equal(h.$('.je-as-body img'), null, 'server strings are text');
    assert.equal(h.$('.je-as-foot button'), null);
  }
  // Not configured with the server's reason (S3): the reason is listed, as text; no Try again.
  ctx = movieCtx({ serviceConfigured: false, resolutionComplete: false, targets: [], errors: [{ instanceName: 'Radarr', reason: 'config <b>corrupt</b>' }] });
  await h.open();
  assert.equal(h.$('.je-as-body .je-as-msg').textContent, 'infoarr_search_service_not_configured');
  assert.deepEqual(h.$$('.je-as-errors > div').map(el => el.textContent), ['Radarr: config <b>corrupt</b>']);
  assert.equal(h.$('.je-as-body b'), null);
  assert.equal(h.$('.je-as-foot button'), null);
  assert.equal(h.of('/arr/search/releases').length, 0);
});

test('a refusal lists the instance errors whenever there is no target, whatever the refusal', async t => {
  let ctx;
  const h = setup(t, { routes: { '/arr/search/context': () => ctx } });
  // The server reports the errors of its instance list before it resolves the item.
  const errors = [{ instanceName: 'Radarr', reason: 'two instances share <b>this name</b>' }];
  const cases = [
    [{ kind: 'unknown', service: null }, 'arr_search_not_arr_item'],
    [{ hasIdentity: false }, 'arr_search_no_identity'],
    [{ kind: 'series', service: 'sonarr', supportsInteractive: false }, 'arr_search_interactive_unsupported'],
  ];
  for (const [fields, key] of cases) {
    ctx = movieCtx({ ...fields, targets: [], errors });
    await h.open();
    assert.equal(h.$('.je-as-body .je-as-msg').textContent, `info${key}`, key);
    assert.deepEqual(h.$$('.je-as-errors > div').map(el => el.textContent), ['Radarr: two instances share <b>this name</b>'], key);
    assert.equal(h.$('.je-as-body b'), null, 'server strings are text');
  }
  // With a target and a configured service they do not explain the refusal.
  ctx = movieCtx({ kind: 'series', service: 'sonarr', supportsInteractive: false, errors });
  await h.open();
  assert.equal(h.$('.je-as-body .je-as-msg').textContent, 'infoarr_search_interactive_unsupported');
  assert.equal(h.$('.je-as-errors'), null);
});

test('a context failure shows the server\'s reason; a context timeout says so (K1); closing while it loads shows nothing', async t => {
  let mode = 'error';
  const h = setup(t, { routes: { '/arr/search/context': req => mode === 'error' ? jsonResponse({ error: 'Unknown item.' }, 400) : hang(req) } });
  await h.open();
  assert.equal(h.$('.je-as-body .je-as-msg-error').textContent, 'errorUnknown item.');
  assert.equal(h.$('.je-as-subtitle').textContent, '');
  mode = 'hang';
  h.P.TIMEOUTS.context = 10;
  await h.open();
  await h.wait(40);
  await h.settle();
  assert.equal(h.$('.je-as-body .je-as-msg-error').textContent, 'errorarr_search_timeout', 'a timeout is not a silent abort');
  h.P.TIMEOUTS.context = 30000;
  const handle = h.P.openInteractive(MOVIE);
  await h.settle(2);
  const req = h.requests.at(-1);
  h.click(h.$('.je-as-x'));
  assert.equal((await handle).isActive(), false);
  assert.equal(req.signal.aborted, true, 'closing aborts the context request');
  await h.wait(30);
});

test('one instance has no picker; two get a labelled emby-select (U8), and switching loads that instance', async t => {
  let ctx = movieCtx();
  const h = setup(t, { routes: { '/arr/search/context': () => ctx, '/arr/search/releases': ({ query }) => ({ instanceName: query.instanceName, releases: [rel(`${query.instanceName}-1`)] }) } });
  await h.open();
  assert.equal(h.$$('.je-as-toolbar select').length, 1, 'only the sort');
  ctx = movieCtx({ targets: [{ instanceName: 'movies' }, { instanceName: '4K' }, { instanceName: '  ' }, { instanceName: 'movies' }] });
  h.P.forgetOpening();
  await h.open();
  const select = h.$('.je-as-toolbar select');
  assert.deepEqual(h.$$('.je-as-toolbar select')[0].querySelectorAll('option').length, 2, 'blank and repeated names are dropped');
  assert.equal(select.getAttribute('is'), 'emby-select');
  const label = h.$(`label[for="${select.id}"]`);
  assert.equal(label.textContent, 'arr_search_instance');
  const sort = h.sortSelect();
  assert.equal(h.$(`label[for="${sort.id}"]`).textContent, 'arr_search_sort');
  assert.equal(h.document.activeElement, select, 'focus goes to the first control, never the text field');
  h.change(select, '4K');
  await h.settle();
  assert.deepEqual(h.of('/arr/search/releases').slice(-2).map(r => r.query.instanceName), ['movies', '4K']);
  assert.deepEqual(h.titles(), ['Release 4K-1']);
});

test('a slower first load that answers after the switch is dropped, and was aborted', async t => {
  const first = deferred();
  const h = setup(t, {
    routes: {
      '/arr/search/context': movieCtx({ targets: [{ instanceName: 'a' }, { instanceName: 'b' }] }),
      '/arr/search/releases': ({ query }) => query.instanceName === 'a' ? first.promise : { releases: [rel('b1')] },
    },
  });
  await h.open();
  const [reqA] = h.of('/arr/search/releases');
  h.change(h.$('.je-as-toolbar select'), 'b');
  await h.settle();
  assert.equal(reqA.signal.aborted, true);
  assert.deepEqual(h.titles(), ['Release b1']);
  first.resolve(jsonResponse({ releases: [rel('a1')] }));
  await h.settle();
  assert.deepEqual(h.titles(), ['Release b1'], 'the stale answer never shows');
});

test('an error after a switch clears the list: no Grab can act on the previous instance\'s releases', async t => {
  const h = setup(t, {
    routes: {
      '/arr/search/context': movieCtx({ targets: [{ instanceName: 'a' }, { instanceName: 'b' }] }),
      '/arr/search/releases': ({ query }) => query.instanceName === 'a' ? { releases: [rel('a1'), rel('a2')] } : { releases: [], error: 'b: <b>HTTP 502</b>' },
      '/arr/search/grab': { ok: true },
    },
  });
  await h.open();
  assert.equal(h.$$('.je-as-grab').length, 2);
  const stale = h.$('.je-as-grab');
  h.change(h.$('.je-as-toolbar select'), 'b');
  await h.settle();
  assert.equal(h.$$('.je-as-grab').length, 0);
  assert.equal(h.$('.je-as-list .je-as-msg-error').textContent, 'errorb: <b>HTTP 502</b>');
  assert.equal(h.$('.je-as-list b'), null);
  assert.equal(h.$('.je-as-count').textContent, '');
  h.click(stale);
  await h.settle();
  assert.equal(h.of('/arr/search/grab').length, 0, 'a detached row of the old listing grabs nothing');
});

test('hide rejected is on by default; filter, sorts, counts and empty texts; all-rejected offers Show (U12)', async t => {
  const releases = [
    rel('a', { title: 'Alpha 1080p', size: 3, ageHours: 50, seeders: 5, customFormatScore: 10, protocol: 'torrent' }),
    rel('b', { title: 'Beta 2160p', size: 9, ageHours: 5, seeders: null, customFormatScore: 30 }),
    rel('c', { title: 'Gamma 720p', size: 1, ageHours: 500, seeders: 40, customFormatScore: -5, protocol: 'torrent', rejections: ['Not wanted'] }),
    rel('d', { title: 'Delta 1080p', size: 6, ageHours: null, seeders: 12, customFormatScore: 0, protocol: 'torrent' }),
  ];
  const h = setup(t, { routes: { '/arr/search/context': movieCtx(), '/arr/search/releases': { releases } } });
  await h.open();
  const hide = h.$('.je-as-check input');
  assert.equal(hide.checked, true);
  assert.deepEqual(h.titles(), ['Alpha 1080p', 'Beta 2160p', 'Delta 1080p'], 'server order, rejected hidden');
  assert.equal(h.$('.je-as-count').textContent, 'arr_search_release_count:3|4');
  const sort = h.sortSelect();
  const orders = { size: ['Beta 2160p', 'Delta 1080p', 'Alpha 1080p'], age: ['Beta 2160p', 'Alpha 1080p', 'Delta 1080p'], seeders: ['Delta 1080p', 'Alpha 1080p', 'Beta 2160p'], score: ['Beta 2160p', 'Alpha 1080p', 'Delta 1080p'], default: ['Alpha 1080p', 'Beta 2160p', 'Delta 1080p'] };
  for (const [key, order] of Object.entries(orders)) {
    h.change(sort, key);
    assert.deepEqual(h.titles(), order, key);
  }
  h.click(hide);
  assert.equal(hide.checked, false);
  assert.deepEqual(h.titles(), ['Alpha 1080p', 'Beta 2160p', 'Gamma 720p', 'Delta 1080p']);
  assert.ok(h.$$('.je-as-rel')[2].classList.contains('je-as-rejected'));
  h.click(hide);

  const filter = h.$('.je-as-filter input');
  assert.equal(filter.type, 'search');
  assert.equal(filter.getAttribute('aria-label'), 'arr_search_filter_label');
  assert.equal(filter.placeholder, 'arr_search_filter_placeholder');
  h.type(filter, '  1080P ');
  await h.wait(5);
  assert.deepEqual(h.titles(), ['Alpha 1080p', 'Delta 1080p']);
  assert.equal(h.$('.je-as-count').textContent, 'arr_search_release_count:2|4');
  h.type(filter, 'zzz');
  await h.wait(5);
  assert.equal(h.$('.je-as-list .je-as-msg').textContent, 'infoarr_search_no_matches');
  h.type(filter, 'gamma');
  await h.wait(5);
  assert.equal(h.$('.je-as-hidden-note .je-as-msg').textContent, 'arr_search_rejected_hidden:1');
  h.click(h.$('.je-as-hidden-note button'));
  assert.equal(hide.checked, false, 'Show turns hide rejected off');
  assert.deepEqual(h.titles(), ['Gamma 720p']);
  assert.equal(h.document.activeElement, hide);
});

test('a burst of typing in the filter renders once, after the pause (U12 debounce)', async t => {
  const h = setup(t, { routes: { '/arr/search/context': movieCtx(), '/arr/search/releases': { releases: [rel('a', { title: 'One' }), rel('b', { title: 'Two' })] } } });
  h.P.interactiveTiming.filterMs = 40;
  await h.open();
  const filter = h.$('.je-as-filter input');
  h.type(filter, 'o');
  h.type(filter, 'on');
  h.type(filter, 'one');
  assert.deepEqual(h.titles(), ['One', 'Two'], 'not yet');
  await h.wait(70);
  assert.deepEqual(h.titles(), ['One']);
  h.type(filter, '');
  h.click(h.$('.je-as-x'));
  await h.wait(70);
  assert.equal(h.$('.je-as-list'), null, 'a pending filter after close renders nothing');
});

test('row: title (wraps; text only), then quality, size, age, indexer, seeders or protocol, group, CF (0 by default), languages; rejections; labelled Grab', async t => {
  const h = setup(t, {
    routes: {
      '/arr/search/context': movieCtx(),
      '/arr/search/releases': { releases: [
        rel('t', { title: '<img src=x onerror=alert(1)>', quality: 'WEBDL-2160p', size: 5 * 1024 ** 3, ageHours: 5, indexer: 'Tracker', protocol: 'torrent', seeders: 12, leechers: null, releaseGroup: 'GRP', customFormatScore: undefined, languages: ['English', 'French', 7], rejections: [] }),
        rel('u', { title: '', quality: null, protocol: 'usenet', customFormatScore: 25, rejections: ['Quality not wanted', 'Size too big'] }),
      ] },
    },
  });
  await h.open();
  h.click(h.$('.je-as-check input'));
  const [first, second] = h.$$('.je-as-rel');
  assert.equal(first.getAttribute('role'), 'listitem');
  assert.equal(h.$('.je-as-list').getAttribute('role'), 'list');
  assert.equal(first.querySelector('.je-as-rel-title').textContent, '<img src=x onerror=alert(1)>');
  assert.equal(first.querySelector('.je-as-rel-title').title, '<img src=x onerror=alert(1)>');
  assert.equal(h.$('.je-as-list img'), null);
  assert.deepEqual(Array.from(first.querySelectorAll('.je-as-rel-meta > span')).map(el => el.textContent), ['WEBDL-2160p', '5.00 GB', '5h', 'Tracker', 'arr_search_seeders:12|0', 'GRP', 'arr_search_cf:0', 'English, French']);
  assert.equal(first.querySelector('.je-as-cf').title, 'arr_search_cf_title');
  assert.equal(first.querySelector('.je-as-rel-rej'), null);
  assert.deepEqual(Array.from(second.querySelectorAll('.je-as-rel-meta > span')).map(el => el.textContent), ['2.00 GB', '2d', 'Indexer', 'usenet', 'arr_search_cf:25']);
  assert.equal(second.querySelector('.je-as-rel-title').textContent, '—');
  assert.equal(second.querySelector('.je-as-rel-rej').textContent, 'warningQuality not wanted · Size too big');
  const grab = first.querySelector('button.je-as-grab');
  assert.equal(grab.getAttribute('aria-label'), 'arr_search_grab_release:<img src=x onerror=alert(1)>');
  assert.equal(grab.title, 'arr_search_grab');
  assert.equal(grab.querySelector('.material-icons').textContent, 'download');
  assert.equal(off(grab), false, 'a rejected release stays grabbable too (Q9)');
  assert.equal(off(second.querySelector('button.je-as-grab')), false);
});

test('grab: one POST {itemId, key}; pending and grabbed survive re-renders (U3); success goes to the status line, not a toast (U1)', async t => {
  const gate = deferred();
  const h = setup(t, {
    config: { DownloadsPageEnabled: true },
    routes: { '/arr/search/context': movieCtx(), '/arr/search/releases': { releases: [rel('k1', { size: 1 }), rel('k2', { size: 9 })] }, '/arr/search/grab': async () => { await gate.promise; return { ok: true }; } },
  });
  const handle = await h.open();
  const button = () => h.$$('.je-as-grab')[h.titles().indexOf('Release k1')];
  h.click(button());
  h.click(button());
  await h.settle();
  assert.equal(h.of('/arr/search/grab').length, 1, 'a second click while pending sends nothing');
  assert.deepEqual(h.of('/arr/search/grab')[0].body, { itemId: MOVIE, key: 'k1' });
  assert.equal(off(button()), true);
  assert.equal(button().getAttribute('aria-busy'), 'true');
  h.change(h.sortSelect(), 'size');
  assert.deepEqual(h.titles(), ['Release k2', 'Release k1']);
  assert.equal(off(button()), true, 'still pending after a re-sort');
  assert.equal(button().querySelector('.material-icons').textContent, 'hourglass_empty');
  gate.resolve();
  await h.settle();
  assert.ok(button().classList.contains('je-as-grabbed'));
  assert.equal(button().querySelector('.material-icons').textContent, 'check');
  assert.equal(button().title, 'arr_search_grabbed');
  h.change(h.sortSelect(), 'default');
  h.type(h.$('.je-as-filter input'), 'k1');
  await h.wait(5);
  assert.equal(off(button()), true, 'grabbed stays grabbed after sort and filter');
  assert.ok(button().classList.contains('je-as-grabbed'));
  assert.equal(h.$$('.je-as-grab').filter(b => !off(b)).length, 0);
  assert.deepEqual(h.status(), { text: 'arr_search_grab_sent_downloads', cls: 'je-as-status je-as-status-success', action: 'downloadarr_search_view_downloads' });
  assert.deepEqual(h.toasts(), []);
  h.click(h.$('.je-as-status-action'));
  await h.wait(30);
  assert.equal(handle.isActive(), false, 'View in Downloads closes the dialog');
  assert.equal(h.pages.length, 1);
  assert.equal(h.pages[0][0], 'requests-page');
});

test('Downloads switched off and on again after a grab: the way to it comes back to that message, and to no later one', async t => {
  const live = liveFixture(), h = setup(t, { live, config: { DownloadsPageEnabled: true }, routes: { '/arr/search/context': movieCtx(), '/arr/search/releases': { releases: [rel('k1'), rel('k2')] }, '/arr/search/grab': { ok: true } } });
  const save = on => { h.JE.pluginConfig.DownloadsPageEnabled = on; live.change({ config: ['DownloadsPageEnabled'] }); };
  await h.open();
  h.click(h.$$('.je-as-grab')[0]); await h.settle();
  const said = h.status();
  assert.equal(said.action, 'downloadarr_search_view_downloads');
  save(false);
  assert.equal(h.status().action, '');
  save(true);
  assert.deepEqual(h.status(), said);
  save(false); h.click(h.$$('.je-as-grab')[1]); await h.settle(); save(true);
  assert.deepEqual([h.status().text, h.status().action], ['arr_search_grab_sent', '']);
});

test('a failed grab (502) is sent once, reports the reason and re-enables the button', async t => {
  const h = setup(t, { routes: { '/arr/search/context': movieCtx(), '/arr/search/releases': { releases: [rel('k1')] }, '/arr/search/grab': () => jsonResponse({ error: 'Grab failed: <i>HTTP 500</i>', outcomeUnknown: false }, 502) } });
  await h.open();
  h.click(h.$('.je-as-grab'));
  await h.settle();
  assert.equal(h.of('/arr/search/grab').length, 1, 'never retried');
  assert.deepEqual(h.status(), { text: 'Grab failed: <i>HTTP 500</i>', cls: 'je-as-status je-as-status-error', action: '' });
  assert.equal(h.$('.je-as-status i'), null);
  const button = h.$('.je-as-grab');
  assert.equal(off(button), false);
  assert.equal(button.querySelector('.material-icons').textContent, 'download');
  assert.equal(h.$('.je-as-grab.je-as-grabbed'), null);
});

test('a proxy\'s JSON 502 {"error":"Bad Gateway"} after a grab is an unknown outcome: the Grab stays off and a second click sends nothing (S2/C1)', async t => {
  const h = setup(t, { routes: { '/arr/search/context': movieCtx(), '/arr/search/releases': { releases: [rel('k1')] }, '/arr/search/grab': () => jsonResponse({ error: 'Bad Gateway' }, 502) } });
  await h.open();
  h.click(h.$('.je-as-grab'));
  await h.settle();
  assert.equal(h.of('/arr/search/grab').length, 1);
  assert.equal(h.status().text, 'arr_search_outcome_unknown');
  assert.equal(h.status().cls, 'je-as-status je-as-status-warning');
  const button = h.$('.je-as-grab');
  assert.equal(off(button), true, 'no blind second grab');
  assert.ok(button.classList.contains('je-as-unknown'));
  h.click(button);
  await h.settle();
  assert.equal(h.of('/arr/search/grab').length, 1, 'a click on the unknown release sends nothing');
});

test('no target because an instance did not answer (resolutionComplete false): "couldn\'t check", never "not tracked"; Try again reads the context again in the same dialog (S4/C3)', async t => {
  let ctx = movieCtx({ targets: [], resolutionComplete: false, errors: [{ instanceName: '<i>movies</i>', reason: 'timeout' }] });
  const h = setup(t, { routes: { '/arr/search/context': () => ctx, '/arr/search/releases': { releases: [rel('k')] } } });
  await h.open();
  assert.equal(h.$('.je-as-body .je-as-msg').textContent, 'errorarr_search_tracking_unknown');
  assert.ok(h.$('.je-as-body .je-as-msg-error'));
  assert.deepEqual(h.$$('.je-as-errors > div').map(el => el.textContent), ['<i>movies</i>: timeout']);
  assert.equal(h.$('.je-as-body i'), null, 'server strings are text');
  assert.equal(h.$('.je-as-toolbar'), null);
  assert.equal(h.of('/arr/search/releases').length, 0);
  const retry = () => h.$('.je-as-foot button');
  assert.equal(retry().textContent, 'refresharr_search_try_again');

  // Still down: the same view again, from a second read.
  h.click(retry());
  await h.settle();
  assert.equal(h.of('/arr/search/context').length, 2);
  assert.equal(h.$('.je-as-body .je-as-msg').textContent, 'errorarr_search_tracking_unknown');

  // Back: the release view mounts in the same dialog, and Try again is gone.
  ctx = movieCtx({ resolutionComplete: true });
  h.click(retry());
  await h.settle();
  assert.equal(h.of('/arr/search/context').length, 3);
  assert.equal(h.$$('.je-as-backdrop').length, 1, 'no second dialog');
  assert.ok(h.$('.je-as-toolbar'), 'the release view');
  assert.deepEqual(h.titles(), ['Release k']);
  assert.equal(h.$('.je-as-foot button'), null);
  assert.ok(h.$('.je-as-dialog').contains(h.document.activeElement), 'focus stays in the dialog');
});

test('Try again in Interactive: a read that settles after close draws nothing; a failed read shows the error (S4)', async t => {
  let ctx = movieCtx({ targets: [], resolutionComplete: false, errors: [{ instanceName: 'movies', reason: 'timeout' }] });
  let gate = null;
  const h = setup(t, { routes: { '/arr/search/context': async () => { if (gate) await gate.promise; return typeof ctx === 'function' ? ctx() : ctx; }, '/arr/search/releases': { releases: [rel('k')] } } });
  const handle = await h.open();
  gate = deferred();
  h.click(h.$('.je-as-foot button'));
  await h.settle();
  assert.ok(h.$('.je-as-body .je-as-spinner'), 'loading');
  assert.equal(h.$('.je-as-foot button'), null, 'Try again goes while it reads');
  handle.close();
  ctx = movieCtx();
  gate.resolve();
  await h.settle();
  await h.wait(30);
  assert.equal(h.$('.je-as-dialog'), null);
  assert.equal(h.of('/arr/search/releases').length, 0, 'nothing loads for a closed dialog');

  gate = null;
  ctx = movieCtx({ targets: [], resolutionComplete: false, errors: [{ instanceName: 'movies', reason: 'timeout' }] });
  await h.open();
  ctx = () => jsonResponse({ error: 'Server <b>down</b>' }, 400);
  h.click(h.$('.je-as-foot button'));
  await h.settle();
  assert.equal(h.$('.je-as-body .je-as-msg').textContent, 'errorServer <b>down</b>');
  assert.equal(h.$('.je-as-body b'), null);
});

test('an empty 2xx after a grab (a proxy\'s made-up success) is an unknown outcome, not "sent": the Grab stays off and points to Downloads (S7)', async t => {
  const h = setup(t, { config: { DownloadsPageEnabled: true }, routes: { '/arr/search/context': movieCtx(), '/arr/search/releases': { releases: [rel('k1')] }, '/arr/search/grab': () => new Response(null, { status: 200 }) } });
  await h.open();
  h.click(h.$('.je-as-grab'));
  await h.settle();
  assert.equal(h.of('/arr/search/grab').length, 1);
  assert.deepEqual(h.status(), { text: 'arr_search_outcome_unknown', cls: 'je-as-status je-as-status-warning', action: 'downloadarr_search_view_downloads' });
  const button = h.$('.je-as-grab');
  assert.equal(off(button), true, 'no blind second grab');
  assert.ok(button.classList.contains('je-as-unknown'));
  assert.ok(!button.classList.contains('je-as-grabbed'));
  h.click(button);
  await h.settle();
  assert.equal(h.of('/arr/search/grab').length, 1, 'a click on the unknown release sends nothing');
});

test('410: the list expired: status line with Search again, no automatic reload, every Grab off until it reloads (K11, U10)', async t => {
  let round = 0;
  const h = setup(t, {
    routes: {
      '/arr/search/context': movieCtx(),
      '/arr/search/releases': () => ({ releases: [rel(`r${++round}a`), rel(`r${round}b`)] }),
      '/arr/search/grab': ({ body }) => body.key.startsWith('r1') ? jsonResponse({ error: 'This release list has expired. Search again.' }, 410) : { ok: true },
    },
  });
  await h.open();
  h.click(h.$('.je-as-grab'));
  await h.settle();
  await h.wait(20);
  assert.equal(h.of('/arr/search/releases').length, 1, 'no automatic reload');
  assert.deepEqual(h.status(), { text: 'arr_search_grab_expired', cls: 'je-as-status je-as-status-error', action: 'refresharr_search_search_again' });
  assert.ok(h.$$('.je-as-grab').every(b => off(b) && b.title === 'arr_search_grab_expired'));
  h.click(h.$('.je-as-status-action'));
  await h.settle();
  assert.equal(h.of('/arr/search/releases').length, 2);
  assert.deepEqual(h.titles(), ['Release r2a', 'Release r2b']);
  assert.equal(h.status().text, '', 'the expiry note goes with the old list');
  assert.ok(h.$$('.je-as-grab').every(b => !off(b)));
  h.click(h.$('.je-as-grab'));
  await h.settle();
  assert.deepEqual(h.of('/arr/search/grab').at(-1).body, { itemId: MOVIE, key: 'r2a' });
  assert.equal(h.status().text, 'arr_search_grab_sent');
});

test('a grab cut off by the client timeout is an unknown outcome, not a failure (A8); its button stays off', async t => {
  const h = setup(t, { routes: { '/arr/search/context': movieCtx(), '/arr/search/releases': { releases: [rel('k1')] }, '/arr/search/grab': hang } });
  await h.open();
  h.P.TIMEOUTS.grab = 10;
  h.click(h.$('.je-as-grab'));
  await h.wait(40);
  await h.settle();
  assert.deepEqual(h.status(), { text: 'arr_search_outcome_unknown', cls: 'je-as-status je-as-status-warning', action: '' }, 'no Downloads page, no action');
  assert.equal(off(h.$('.je-as-grab')), true, 'no blind retry');
  assert.equal(h.$('.je-as-grab').title, 'arr_search_grab_unknown');
  h.P.TIMEOUTS.grab = 30000;
});

test('a grab the server answers 504 outcomeUnknown: warning with View in Downloads, the release stays off over re-renders; JE\'s own 502 is a failure', async t => {
  let unknown = true;
  const h = setup(t, {
    config: { DownloadsPageEnabled: true },
    routes: {
      '/arr/search/context': movieCtx(),
      '/arr/search/releases': { releases: [rel('k1', { size: 1 }), rel('k2', { size: 9 })] },
      '/arr/search/grab': () => unknown ? jsonResponse({ error: 'No answer in time.', outcomeUnknown: true }, 504) : jsonResponse({ error: 'Gateway <b>error</b>', outcomeUnknown: false }, 502),
    },
  });
  const handle = await h.open();
  const button = title => h.$$('.je-as-grab')[h.titles().indexOf(title)];
  h.click(button('Release k1'));
  await h.settle();
  assert.equal(h.of('/arr/search/grab').length, 1, 'sent once');
  assert.deepEqual(h.status(), { text: 'arr_search_outcome_unknown', cls: 'je-as-status je-as-status-warning', action: 'downloadarr_search_view_downloads' });
  const check = () => {
    const b = button('Release k1');
    assert.equal(off(b), true);
    assert.ok(b.classList.contains('je-as-unknown'));
    assert.ok(!b.classList.contains('je-as-grabbed'));
    assert.equal(b.getAttribute('aria-busy'), null);
    assert.equal(b.querySelector('.material-icons').textContent, 'help_outline');
    assert.equal(b.title, 'arr_search_grab_unknown');
  };
  check();
  h.change(h.sortSelect(), 'size');
  assert.deepEqual(h.titles(), ['Release k2', 'Release k1']);
  check();
  h.click(button('Release k1'));
  await h.settle();
  assert.equal(h.of('/arr/search/grab').length, 1, 'a click on the unknown release sends nothing');
  assert.equal(off(button('Release k2')), false, 'another release stays grabbable');

  unknown = false;
  h.click(button('Release k2'));
  await h.settle();
  assert.deepEqual(h.status(), { text: 'Gateway <b>error</b>', cls: 'je-as-status je-as-status-error', action: '' }, 'JE\'s own 502 with {error} is a failure');
  assert.equal(off(button('Release k2')), false);
  assert.ok(!button('Release k2').classList.contains('je-as-unknown'));

  unknown = true;
  h.click(button('Release k2'));
  await h.settle();
  h.click(h.$('.je-as-status-action'));
  await h.wait(30);
  assert.equal(handle.isActive(), false, 'View in Downloads opens the Downloads page');
  assert.equal(h.pages.at(-1)[0], 'requests-page');

  await h.open();
  assert.ok(h.$$('.je-as-grab').every(b => !off(b)), 'a new listing starts clean');
});

test('a grab result that settles after a switch to another instance names its instance and offers no Search again (S9)', async t => {
  const gates = [];
  const h = setup(t, {
    config: { DownloadsPageEnabled: true },
    routes: {
      '/arr/search/context': movieCtx({ targets: [{ instanceName: 'a' }, { instanceName: 'b' }] }),
      '/arr/search/releases': ({ query }) => ({ releases: [rel(`${query.instanceName}1`)] }),
      '/arr/search/grab': async () => { const g = deferred(); gates.push(g); return g.promise; },
    },
  });
  await h.open();
  const pick = async name => { h.change(h.$('.je-as-toolbar select'), name); await h.settle(); };
  const grabAThenSwitch = async () => {
    await pick('a');
    h.click(h.$('.je-as-grab'));
    await h.settle();
    await pick('b');
    assert.deepEqual(h.titles(), ['Release b1']);
  };

  await grabAThenSwitch();
  const releasesBefore = h.of('/arr/search/releases').length;
  gates.at(-1).resolve(jsonResponse({ error: 'This release list has expired. Search again.' }, 410));
  await h.settle();
  assert.deepEqual(h.status(), { text: 'arr_search_result_on:a|arr_search_grab_expired', cls: 'je-as-status je-as-status-error', action: '' }, 'no Search again against b\'s list');
  assert.ok(h.$$('.je-as-grab').every(b => !off(b) && b.title === 'arr_search_grab'), 'b\'s list stays valid');
  await h.wait(20);
  assert.equal(h.of('/arr/search/releases').length, releasesBefore, 'nothing reloads');

  await grabAThenSwitch();
  gates.at(-1).resolve(jsonResponse({ error: 'No answer in time.', outcomeUnknown: true }, 504));
  await h.settle();
  assert.deepEqual(h.status(), { text: 'arr_search_result_on:a|arr_search_outcome_unknown', cls: 'je-as-status je-as-status-warning', action: 'downloadarr_search_view_downloads' });
  assert.equal(off(h.$('.je-as-grab')), false, 'b\'s release is not the unknown one');

  await grabAThenSwitch();
  gates.at(-1).resolve(jsonResponse({ error: 'Grab failed: <i>x</i>', outcomeUnknown: false }, 502));
  await h.settle();
  assert.deepEqual(h.status(), { text: 'arr_search_result_on:a|Grab failed: <i>x</i>', cls: 'je-as-status je-as-status-error', action: '' });
  assert.equal(h.$('.je-as-status i'), null);

  await grabAThenSwitch();
  gates.at(-1).resolve(jsonResponse({ ok: true }));
  await h.settle();
  assert.deepEqual(h.status(), { text: 'arr_search_result_on:a|arr_search_grab_sent_downloads', cls: 'je-as-status je-as-status-success', action: 'downloadarr_search_view_downloads' });
  assert.equal(off(h.$('.je-as-grab')), false);
});

test('a capped release list (truncated) carries a standing notice; count and no-matches speak of the returned releases (S11)', async t => {
  const h = setup(t, {
    routes: {
      '/arr/search/context': movieCtx({ targets: [{ instanceName: 'big' }, { instanceName: 'small' }] }),
      '/arr/search/releases': ({ query }) => query.instanceName === 'big'
        ? { releases: [rel('a', { title: 'Alpha 1080p' }), rel('b', { title: 'Beta 2160p' }), rel('c', { title: 'Gamma 1080p' })], truncated: true }
        : { releases: [rel('d', { title: 'Delta 1080p' })], truncated: false },
    },
  });
  await h.open();
  const notice = () => h.$('.je-as-truncated:not([hidden])');
  assert.equal(notice()?.textContent, 'infoarr_search_releases_truncated:3');
  assert.equal(notice().getAttribute('role'), 'note');
  assert.equal(h.$('.je-as-count').textContent, 'arr_search_release_count_partial:3|3');
  const filter = h.$('.je-as-filter input');
  h.type(filter, '1080p');
  await h.wait(5);
  assert.equal(h.$('.je-as-count').textContent, 'arr_search_release_count_partial:2|3');
  h.change(h.sortSelect(), 'size');
  assert.ok(notice(), 'the notice stays over filter and sort changes');
  h.type(filter, 'zzz');
  await h.wait(5);
  assert.equal(h.$('.je-as-list .je-as-msg').textContent, 'infoarr_search_no_matches_partial:3');
  assert.ok(notice());

  h.type(filter, '');
  await h.wait(5);
  h.change(h.$('.je-as-toolbar select'), 'small');
  await h.settle();
  assert.equal(notice(), null, 'a complete list has no notice');
  assert.equal(h.$('.je-as-count').textContent, 'arr_search_release_count:1|1');
  h.type(filter, 'zzz');
  await h.wait(5);
  assert.equal(h.$('.je-as-list .je-as-msg').textContent, 'infoarr_search_no_matches');
});

test('a grab that settles after the dialog closed is a toast (U11), escaped; after a user switch it is dropped', async t => {
  let gate = deferred();
  const h = setup(t, { routes: { '/arr/search/context': movieCtx(), '/arr/search/releases': { releases: [rel('k1')] }, '/arr/search/grab': async () => { await gate.promise; return jsonResponse({ error: 'Grab failed: <b>x</b>', outcomeUnknown: false }, 502); } } });
  await h.open();
  h.click(h.$('.je-as-grab'));
  await h.settle();
  const req = h.of('/arr/search/grab')[0];
  h.click(h.$('.je-as-x'));
  assert.equal(req.signal?.aborted ?? false, false, 'a write is not aborted on close');
  gate.resolve();
  await h.settle();
  assert.deepEqual(h.toasts(), ['Grab failed: &lt;b&gt;x&lt;/b&gt;']);

  gate = deferred();
  await h.open();
  h.click(h.$('.je-as-grab'));
  await h.settle();
  h.switchUser();
  gate.resolve();
  await h.settle();
  assert.deepEqual(h.toasts(), [], 'neither it nor the one before is shown to the next user');
  await h.wait(30);
});

test('a releases timeout shows the timeout (K1); a slow search shows the hint and Cancel after a while (U12)', async t => {
  const h = setup(t, { routes: { '/arr/search/context': movieCtx(), '/arr/search/releases': hang } });
  // Room for opening under coverage instrumentation in the full suite: 15 ms was flaky there.
  h.P.interactiveTiming.slowMs = 150;
  const handle = await h.open();
  assert.ok(h.$('.je-as-list .je-as-spinner'));
  assert.equal(h.$('.je-as-slow'), null);
  await h.wait(200);
  assert.equal(h.$('.je-as-slow .je-as-hint').textContent, 'arr_search_slow_hint');
  const req = h.of('/arr/search/releases')[0];
  h.click(h.$('.je-as-slow button'));
  assert.equal(handle.isActive(), false, 'Cancel closes the dialog');
  assert.equal(req.signal.aborted, true);
  await h.wait(30);

  h.P.TIMEOUTS.releases = 10;
  h.P.interactiveTiming.slowMs = 5000;
  await h.open();
  await h.wait(40);
  await h.settle();
  assert.equal(h.$('.je-as-list .je-as-msg-error').textContent, 'errorarr_search_timeout');
});

test('long lists render in chunks with Show more', async t => {
  const releases = Array.from({ length: 7 }, (_, i) => rel(`k${i}`));
  const h = setup(t, { routes: { '/arr/search/context': movieCtx(), '/arr/search/releases': { releases } } });
  h.P.interactiveTiming.chunk = 3;
  await h.open();
  assert.equal(h.$$('.je-as-rel').length, 3);
  assert.equal(h.$('.je-as-count').textContent, 'arr_search_release_count:7|7');
  const more = () => h.$('.je-as-more:not([hidden]) button');
  more().focus(); assert.ok(h.enter(false)); h.click(more());
  assert.equal(h.$$('.je-as-rel').length, 6);
  assert.equal(h.document.activeElement, h.$$('.je-as-grab')[3], 'focus moves to the first new row');
  assert.deepEqual([h.enter(true), h.enter(true), h.enter(false)], [false, false, true], 'the same press, held too long, does not grab that release');
  h.click(more());
  assert.equal(h.$$('.je-as-rel').length, 7);
  assert.equal(more(), null);
  h.change(h.sortSelect(), 'size');
  assert.equal(h.$$('.je-as-rel').length, 3, 'a toolbar change starts from the first chunk');
});

test('X, Escape, the backdrop and leaving the page each close the dialog and abort its releases request', async t => {
  const h = setup(t, { routes: { '/arr/search/context': movieCtx(), '/arr/search/releases': hang } });
  const ways = {
    x: () => h.click(h.$('.je-as-x')),
    escape: () => h.$('.je-as-filter input').dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })),
    backdrop: () => h.click(h.$('.je-as-backdrop')),
    navigation: async () => { await h.wait(40); h.window.location.hash = `#!/details?id=${MOVIE}`; await h.wait(10); },
  };
  for (const [name, close] of Object.entries(ways)) {
    const handle = await h.open();
    const req = h.of('/arr/search/releases').at(-1);
    assert.equal(req.signal.aborted, false);
    await close();
    assert.equal(handle.isActive(), false, name);
    assert.equal(req.signal.aborted, true, `${name} aborts the request`);
    assert.equal(h.$('.je-as-backdrop'), null);
    assert.equal(h.document.activeElement, h.$('#opener'), `${name}: focus returns to the opener`);
    await h.wait(30);
  }
});

test('Tab wraps inside the dialog; a user switch closes it', async t => {
  const h = setup(t, { routes: { '/arr/search/context': movieCtx(), '/arr/search/releases': { releases: [rel('k1')] } } });
  const handle = await h.open();
  const grab = h.$('.je-as-grab');
  grab.focus();
  grab.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  assert.equal(h.document.activeElement, h.$('.je-as-x'), 'Tab from the last Grab wraps to Close');
  h.switchUser();
  assert.equal(handle.isActive(), false);
  assert.equal(h.$('.je-as-backdrop'), null);
  await h.wait(30);
});

test('context errors for other instances show above the toolbar when the item is tracked', async t => {
  const h = setup(t, { routes: { '/arr/search/context': movieCtx({ errors: [{ instanceName: 'old', reason: 'an instance has no name' }] }), '/arr/search/releases': { releases: [] } } });
  await h.open();
  assert.deepEqual(h.$$('.je-as-body > .je-as-errors > div').map(el => el.textContent), ['old: an instance has no name']);
  assert.ok(h.$('.je-as-toolbar'));
  assert.deepEqual(plain(h.of('/arr/search/releases').map(r => r.query)), [{ itemId: MOVIE, instanceName: 'movies' }]);
});

test('the indexers are searched as the window opens when its item was asked about on the way to it', async t => {
  const h = setup(t, { routes: { '/arr/search/context': { ...movieCtx(), resolutionComplete: true }, '/arr/search/releases': { releases: [rel('k')] } } });
  h.P.aboutToOpen(MOVIE, false); await h.settle();
  assert.deepEqual(h.requests.map(r => r.path), ['/arr/search/context'], 'nothing is searched before the window is asked for');
  void h.P.openInteractive(MOVIE, h.$('#opener'));
  for (let i = 0; i < 30; i++) await null;
  assert.equal(h.$('.je-as-body > .je-as-spinner'), null); assert.ok(h.$('.je-as-toolbar'));
  await h.settle();
  assert.deepEqual(h.requests.map(r => r.path), ['/arr/search/context', '/arr/search/releases']);
});

test('an instance that did not answer on the way to the window is asked again when it opens the next time', async t => {
  let away = true;
  const h = setup(t, { routes: { '/arr/search/releases': { releases: [rel('k')] },
    '/arr/search/context': () => away ? movieCtx({ targets: [], resolutionComplete: false, errors: [{ instanceName: 'movies', reason: 'HTTP 502' }] }) : movieCtx({ resolutionComplete: true }) } });
  h.P.aboutToOpen(MOVIE, false); await h.settle();
  await h.open();
  assert.deepEqual([h.of('/arr/search/context').length, h.$('.je-as-errors > div').textContent], [1, 'movies: HTTP 502'], 'the window it was asked for shows it');
  h.P.closeAll(); await h.wait(30);
  away = false;
  await h.open();
  assert.deepEqual([h.of('/arr/search/context').length, h.titles()], [2, ['Release k']]);
});

test('Interactive Search does not fight over the focus with a menu that closes, and has it once the menu is gone', async t => {
  const h = setup(t, { routes: { '/arr/search/context': movieCtx(), '/arr/search/releases': { releases: [rel('k')] } } });
  const menu = rivalWindow(h.document, h.$('#opener'));
  await h.open();
  assert.ok(menu.answers < 10, `the menu had to take the focus back ${menu.answers} times`);
  menu.close();
  assert.ok(h.$('.je-as-dialog').contains(h.document.activeElement), 'the dialog has the focus');
});

test('a Grab button keeps the focus while it works, when it is done and when the listing has expired, and takes no press meanwhile', async t => {
  const gates = [deferred(), deferred()];
  const h = setup(t, { routes: { '/arr/search/context': movieCtx(), '/arr/search/releases': { releases: [rel('a'), rel('b'), rel('c')] }, '/arr/search/grab': request => gates[request.body.key === 'a' ? 0 : 1].promise } });
  await h.open();
  const [a, b, c] = h.$$('.je-as-grab');
  /** The button has the focus as a browser would have it: one that is `disabled` loses it there. */
  const has = button => h.document.activeElement === button && !button.disabled;
  a.focus(); a.click();
  assert.deepEqual([has(a), off(a)], [true, true]);
  a.click(); await h.settle();
  gates[0].resolve({ ok: true }); await h.settle();
  assert.deepEqual([has(a), off(a), a.title], [true, true, 'arr_search_grabbed']);
  a.click(); b.focus(); b.click();
  gates[1].resolve(jsonResponse({ error: 'gone' }, 410)); await h.settle();
  assert.deepEqual([has(b), off(b), b.title], [true, true, 'arr_search_grab_expired']);
  c.click(); await h.settle();
  assert.deepEqual(h.of('/arr/search/grab').map(r => r.body.key), ['a', 'b']);
});

test('on a TV the highlight is on the close button when there is nothing to choose from, and in the window when the button that had it goes', async t => {
  for (const [answer, shown] of [[() => movieCtx({ targets: [], resolutionComplete: true }), '.je-as-msg-info'], [() => jsonResponse({ error: 'no' }, 500), '.je-as-msg-error']]) {
    const h = setup(t, { routes: { '/arr/search/context': answer } });
    h.document.documentElement.classList.add('layout-tv');
    await h.open();
    assert.ok(h.$(shown)); assert.equal(h.document.activeElement, h.$('.je-as-x'), shown);
    h.P.closeAll(); await h.wait(30);
  }
  const h = setup(t, { routes: { '/arr/search/context': movieCtx(), '/arr/search/releases': { releases: [rel('a')] }, '/arr/search/grab': () => jsonResponse({ error: 'gone' }, 410) } });
  h.document.documentElement.classList.add('layout-tv');
  await h.open();
  const first = h.document.activeElement;
  assert.ok(h.$('.je-as-toolbar').contains(first));
  h.$('.je-as-grab').click(); await h.settle();
  const again = h.$('.je-as-status-action'); again.focus();
  assert.ok(h.enter(false)); again.click(); await h.settle();
  assert.equal(again.isConnected, false); assert.equal(h.document.activeElement, first);
  assert.equal(h.enter(true), false, 'the same press, held too long, presses nothing there');
});
