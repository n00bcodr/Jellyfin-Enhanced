// Seerr core group (TypeScript rewrite): runtime validation, request identity,
// uncertain outcomes, lifecycle and facade compatibility, exercised through the
// emitted production scripts. SEERR-CORE-* ids refer to docs/rewrite/seerr-core.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred, plain } from '../helpers/harness.mjs';

const flush = () => new Promise(resolve => setImmediate(resolve));
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Seerr with nothing to say but that the account is linked: whatever draws a card asks for that. */
const linkedOnly = async url => (String(url).endsWith('/user-status') ? { active: true, userFound: true } : {});
function setup(t, { get = linkedOnly, post = async () => ({ id: 7 }), config = {}, files = [], JE = {} } = {}) {
  const calls = [], gets = [], events = [], toasts = [];
  let epoch = 0;
  const resets = new Map();
  const h = createHarness({ JE: {
    pluginConfig: config, t: (key, args) => key + (args ? JSON.stringify(args) : ''), escapeHtml,
    toast: (...args) => toasts.push(args), helpers: { trackUsage() {} },
    session: { getEpoch: () => epoch, isCurrent: value => value === epoch, onUserChange: (name, fn) => { resets.set(name, fn); } },
    requestManager: { clearCacheMatching() {} },
    cdn: { url: () => 'https://cdn.test/none.png', selfhst: () => 'https://cdn.test/seerr.svg' },
    core: { api: { fetch: (url, options) => { gets.push(url); return get(url, options); },
      plugin: (url, options) => { calls.push([url, plain(options)]); return post(url, options); } },
      ui: { addTouchTapListener() {}, addDelegatedTouchTapListener() {}, isTvLayout: () => false } },
    ...JE
  } });
  t.after(() => h.close());
  for (const file of ['seerr-status.js', 'api.js', ...files]) h.load(`jellyseerr/${file}`);
  for (const event of ['jellyseerr-media-requested', 'jellyseerr-tv-requested']) h.document.addEventListener(event, e => events.push([event, plain(e.detail)]));
  return { ...h, api: h.JE.jellyseerrAPI, calls, gets, events, toasts,
    switchUser() { epoch++; for (const fn of resets.values()) fn(); } };
}
const UI = ['ui/ui-icons.js', 'ui/ui-popover.js', 'ui/ui-badges.js', 'ui/ui-cards.js', 'ui/ui-buttons.js', 'ui/ui-quota.js', 'ui/ui-results.js'];

test('the status facade keeps every status mapping of the baseline', t => {
  const h = setup(t); const s = h.JE.seerrStatus;
  assert.deepEqual(plain(s.MEDIA), { UNKNOWN: 1, PENDING: 2, PROCESSING: 3, PARTIALLY_AVAILABLE: 4, AVAILABLE: 5, BLOCKED: 6, DELETED: 7 });
  assert.deepEqual(plain(s.REQUEST), { PENDING: 1, APPROVED: 2, DECLINED: 3, FAILED: 4, COMPLETED: 5 });
  assert.deepEqual([undefined, 0, 1, 2, 3, 4, 5, 6, 7].map(v => s.isRequestable(v)), [true, true, true, false, false, false, false, false, true]);
  // Upstream 06a03de3: a deleted title that is downloading again is in flight, and reads as processing.
  assert.equal(s.isRequestable(7, true), false);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(v => s.resolveDisplayStatus(v, true)), ['none', 'pending', 'processing', 'partial', 'available-updating', 'blocked', 'processing']);
  assert.equal(s.resolveDisplayStatus(7, false), 'deleted');
  assert.equal(s.resolveDisplayStatus(3, false), 'requested');
  assert.equal(s.effectiveMediaStatus(5, null), 7);
  assert.equal(s.effectiveMediaStatus(5, 'x', { 1: true }, 2), 7);
  assert.equal(s.effectiveMediaStatus(5, 'x', { 2: true }, 2), 5);
  assert.deepEqual(plain(s.getButtonConfig('processing')), { labelKey: 'jellyseerr_btn_processing', cssClass: 'jellyseerr-button-processing', disabled: true, showSpinner: true, iconKey: '' });
  assert.equal(s.getBadgeConfig('none'), null);
  assert.equal(s.getChipConfig('deleted').cssClass, 'chip-deleted');
  assert.deepEqual(plain(s.getDisplayInfo(2, true)), { labelKey: 'jellyseerr_season_status_processing', cssClass: 'processing' });
});

test('a re-evaluated bundle keeps one API owner and one set of user-change handlers', t => {
  const h = setup(t); const first = h.api;
  h.load('jellyseerr/api.js'); h.load('jellyseerr/seerr-status.js');
  assert.equal(h.JE.jellyseerrAPI, first);
});

test('everything that asks for the Seerr account while it is being looked up shares one request', async t => {
  const answers = [deferred(), deferred()]; let reads = 0;
  const h = setup(t, { get: () => answers[reads++].promise });
  const asked = [h.api.checkUserStatus(), h.api.checkUserStatus(), h.api.checkUserStatus()];
  assert.equal(h.gets.length, 1);
  // The next account never shares the former one's lookup.
  h.switchUser();
  const next = h.api.checkUserStatus();
  assert.equal(h.gets.length, 2);
  answers[0].resolve({ active: true, userFound: true, canRequestAdvanced: true });
  for (const status of await Promise.all(asked)) assert.equal(status.canRequestAdvanced, true);
  answers[1].resolve({ active: true, userFound: true, canRequestAdvanced: false });
  assert.equal((await next).canRequestAdvanced, false);
  assert.equal((await h.api.checkUserStatus()).canRequestAdvanced, false);
  assert.equal(h.gets.length, 2);
});

test('a Seerr address becomes a link only as a web address, configured or mapped, with its sub-path kept', t => {
  const base = config => setup(t, { config }).api.resolveJellyseerrBaseUrl();
  assert.equal(base({ JellyseerrBaseUrl: 'https://seerr.example/requests/' }), 'https://seerr.example/requests');
  assert.equal(base({ JellyseerrBaseUrl: '/seerr' }), '/seerr');
  assert.equal(base({ JellyseerrBaseUrl: 'javascript:alert(1)//' }), '');
  // Without a scheme it would be a page beside Jellyfin's own.
  assert.equal(base({ JellyseerrBaseUrl: 'seerr.example:5055' }), '');
  assert.equal(base({ JellyseerrBaseUrl: 'seerr.example' }), '');
  const here = setup(t).window.location.origin;
  assert.equal(base({ JellyseerrUrlMappings: `${here}|java\tscript:alert(1)`, JellyseerrBaseUrl: 'https://seerr.example' }), '');
  assert.equal(base({ JellyseerrUrlMappings: `${here}|http://192.0.2.1:5055/` }), 'http://192.0.2.1:5055');
});

test('SEERR-CORE-08: malformed search results are dropped and a malformed page is a failure, not an empty answer', async t => {
  let answer = { page: 1, totalPages: 3, results: [
    { id: 1, mediaType: 'movie', title: 'Kept' }, { id: 2, mediaType: 'person', name: 'Person' },
    { id: 'x', mediaType: 'movie' }, { id: 3, mediaType: 'tv', voteAverage: 'NaN-as-text' }, null
  ] };
  const h = setup(t, { get: async () => answer });
  const page = await h.api.search('q');
  assert.deepEqual(plain(page.results.map(item => item.title)), ['Kept']);
  assert.equal(page.totalPages, 3); assert.equal(page.totalResults, 1);
  answer = { results: 'not a list' };
  h.expectConsoleError(/Search failed/);
  assert.deepEqual(plain(await h.api.search('q', 1, { skipCache: true })), { results: [], totalResults: 0 });
  await assert.rejects(h.api.search('q', 2, { skipCache: true, throwOnError: true }), { name: 'SeerrDecodeError' });
});

test('an answer of Seerr that cannot be read is not kept: the next look asks again, and a good one is kept', async t => {
  const kept = new Map(); let bad = true;
  const good = { results: [{ id: 1, mediaType: 'movie', title: 'Kept' }], pageInfo: { pages: 1 } };
  // As the core client keeps an answer: before anybody has read it.
  const get = async (url, { cacheKey } = {}) => { if (!kept.has(cacheKey)) kept.set(cacheKey, bad ? { message: 'Login required' } : url.includes('/season/') ? { episodes: [] } : good); return kept.get(cacheKey); };
  const h = setup(t, { get, JE: { requestManager: { clearCacheMatching: part => { for (const key of kept.keys()) if (key.includes(part)) kept.delete(key); } } } });
  for (const said of [/Search failed/, /Failed to fetch similar movie/, /Failed to fetch recommendations tv/]) h.expectConsoleError(said);
  const reads = [() => h.api.search('q'), () => h.api.fetchSimilarMovies(5), () => h.api.fetchRecommendedTvShows(5), () => h.api.fetchIssuesForMedia(5, 'movie').catch(() => ({ results: [] }))];
  for (const read of reads) assert.deepEqual(plain((await read()).results), []);
  assert.equal(kept.size, 0);
  bad = false;
  for (const read of reads.slice(0, 3)) assert.equal((await read()).results.length, 1);
  await reads[3]();
  const asked = kept.size;
  for (const read of reads) await read();
  assert.deepEqual([asked, kept.size], [4, 4]);
  for (const answer of ['a page of a proxy', { message: 'Login required' }]) {
    h.JE.core.api.fetch = async (_url, { cacheKey }) => { kept.set(cacheKey, answer); return answer; };
    for (const name of ['fetchMovieDetails', 'fetchTvShowDetails', 'fetchCollectionDetails', 'fetchTvSeasonDetails', 'fetchIssueById', 'fetchMovieCollection', 'fetchUserQuota']) {
      kept.clear();
      assert.equal(await h.api[name](5, 1), null);
      assert.equal(kept.size, 0, name);
    }
    // Failures of these reach the window that asked: it says so, instead of drawing empty lists.
    for (const [name, asked] of [['fetchAdvancedRequestData', 'movie'], ['fetchSonarrLookup', 5]]) {
      kept.clear();
      await assert.rejects(h.api[name](asked), { name: 'SeerrDecodeError' });
      assert.equal(kept.size, 0, name);
    }
    kept.clear();
    assert.deepEqual(plain(await h.api.fetchOverrideRules()), []);
    assert.equal(kept.size, 0, 'fetchOverrideRules');
  }
});

test('the server options of a request: no server at all is an answer, a server that cannot be read is asked for again', async t => {
  const kept = new Map(), answers = { '/radarr': [], '/radarr/1': { message: 'Login required' } };
  const get = async (url, { cacheKey } = {}) => { if (!kept.has(cacheKey)) kept.set(cacheKey, answers[url.split('/jellyseerr')[1]] ?? []); return kept.get(cacheKey); };
  const h = setup(t, { get, JE: { requestManager: { clearCacheMatching: part => { for (const key of kept.keys()) if (key.includes(part)) kept.delete(key); } } } });
  assert.deepEqual(plain((await h.api.fetchAdvancedRequestData('movie')).servers), []);
  assert.equal(kept.size, 1, 'an empty list is kept');
  kept.clear(); answers['/radarr'] = [{ id: 1, name: 'Films', is4k: false, isDefault: true }, { id: 2, name: 'Films 4K', is4k: true, isDefault: true }];
  const server = id => ({ server: { id }, profiles: [{ id: 4, name: 'HD' }], rootFolders: [], tags: [] });
  answers['/radarr/2'] = server(2);
  const servers = async () => plain((await h.api.fetchAdvancedRequestData('movie')).servers.map(({ unread, qualityProfiles }) => [!!unread, qualityProfiles.length]));
  h.expectConsoleError(/Could not fetch details for radarr server ID 1/);
  assert.deepEqual(await servers(), [[true, 0], [false, 1]], 'the window is told which one could not be read');
  answers['/radarr/1'] = server(1);
  assert.deepEqual(await servers(), [[false, 1], [false, 1]]);
});

test('what is read ahead for the request rules and the people of "Request as" is asked for again after a message instead of a list', async t => {
  const kept = new Map(); let bad = true;
  const good = { '/overrideRule': [{ id: 1, radarrServiceId: 1, profileId: 9 }], '/radarr': [{ id: 1, name: 'Films', is4k: false, isDefault: true }], '/radarr/1': { server: { id: 1 }, profiles: [] },
    '/user?take=1000': { results: [{ id: 3, displayName: 'Ann' }] } };
  const get = async (url, { cacheKey } = {}) => {
    const path = url.split('/jellyseerr')[1];
    if (!kept.has(cacheKey)) kept.set(cacheKey, bad && (path === '/radarr' || path.startsWith('/user?')) ? { message: 'Login required' } : good[path]);
    return kept.get(cacheKey);
  };
  const h = setup(t, { get, JE: { helpers: { isAdmin: () => true, trackUsage() {} }, requestManager: { clearCacheMatching: part => { for (const key of kept.keys()) if (key.includes(part)) kept.delete(key); } } } });
  h.api.readRequestDefaults('movie');
  for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual([...kept.values()].filter(answer => answer.message), [], 'the message is not kept');
  bad = false;
  assert.equal((await h.api.evaluateOverrideRules({ id: 5 }, 'movie'))?.profileId, 9, 'the first request has its rule');
  bad = true; kept.clear();
  await h.api.fetchAdvancedRequestData('movie').catch(() => undefined);
  bad = false;
  assert.deepEqual(plain((await h.api.fetchAdvancedRequestData('movie')).users.map(user => user.id)), [3]);
});

test('all the people of "Request as" are kept once they are all there; a list that broke off is asked for again', async t => {
  const kept = new Map(), ann = { id: 3, displayName: 'Ann' }, bob = { id: 4, displayName: 'Bob' };
  let results = [ann], asked = 0;
  const get = async (url, { cacheKey } = {}) => {
    if (!kept.has(cacheKey)) { asked++; kept.set(cacheKey, { pageInfo: { results: 2 }, results }); }
    return kept.get(cacheKey);
  };
  const h = setup(t, { get, JE: { requestManager: { clearCacheMatching: part => { for (const key of kept.keys()) if (key.includes(part)) kept.delete(key); } } } });
  const people = async () => { const { users, whole } = await h.api.fetchRequestableUsers(); return [plain(users.map(user => user.id)), whole, asked]; };
  assert.deepEqual(await people(), [[3], false, 1]);
  results = [ann, bob];
  assert.deepEqual(await people(), [[3, 4], true, 2]);
  assert.deepEqual(await people(), [[3, 4], true, 2]);
});

// Firefox with no configured locale reports navigator.language as the string "undefined"; Seerr then got language=undefined.
// TMDB reads a bare "pt" as Portugal and "zh" as simplified Chinese, so the region is kept (upstream d33904bc): a Brazilian
// browser got Portuguese (Portugal) titles, "Sacanas Sem Lei" instead of "Bastardos Inglórios".
test('search asks Seerr for titles in the browser language, region included, and English when it is not a language tag', async t => {
  const h = setup(t, { get: async () => ({ page: 1, totalPages: 1, results: [] }) });
  const searchLanguage = async (value, query) => {
    Object.defineProperty(h.window.navigator, 'language', { value, configurable: true });
    await h.api.search(query, 1, { skipCache: true });
    return new URL(h.gets.at(-1), 'http://jellyfin.test').searchParams.get('language');
  };
  assert.equal(await searchLanguage('undefined', 'a'), 'en');
  assert.equal(await searchLanguage('pt-BR', 'Bastardos'), 'pt-BR', 'the region is kept');
  assert.equal(await searchLanguage('zh-Hant-TW', 'c'), 'zh-Hant-TW');
  assert.equal(await searchLanguage('de', 'd'), 'de');
  assert.equal(await searchLanguage('en-US&page=9', 'e'), 'en', 'not a language tag');
});

test('SEERR-CORE-08: a malformed status, quota or settings answer is not trusted', async t => {
  let status = { active: 'yes', userFound: true };
  const answers = { '/user-status': () => status, '/quota': () => ({ movie: 'unlimited' }), '/settings/partial-requests': () => 'html' };
  const h = setup(t, { get: async url => answers[url.slice(url.indexOf('/jellyseerr') + 11)]() });
  const fallback = await h.api.checkUserStatus();
  assert.equal(fallback.active, false); assert.equal(fallback.reason, 'unreachable');
  assert.equal(await h.api.fetchUserQuota(), null);
  assert.deepEqual(plain(await h.api.fetchRequestSettings()), { partialRequestsEnabled: false, enableSpecialEpisodes: false });
  status = { active: true, userFound: true, canRequestAdvanced: true }; h.switchUser();
  assert.equal((await h.api.checkUserStatus()).active, true);
});

test('an account nobody could say anything about is asked again at once only for whoever asks for that', async t => {
  let status = { active: false, userFound: false, reason: 'unreachable' };
  const h = setup(t, { get: async () => status });
  const reason = async options => (await h.api.checkUserStatus(options)).reason;
  assert.equal(await reason(), 'unreachable');
  status = { active: false, userFound: false, reason: 'unlinked' };
  assert.equal(await reason(), 'unreachable', 'kept for a while');
  // The page that follows goes by the new answer, also when it asks before it is there.
  const again = h.api.checkUserStatus({ again: true });
  assert.deepEqual([await reason(), (await again).reason, await reason()], ['unlinked', 'unlinked', 'unlinked']);
  status = { active: true, userFound: true };
  assert.equal(await reason({ again: true }), 'unlinked', 'that was an answer');
});

test('how Seerr takes requests is known once it was read, for that person only', async t => {
  const h = setup(t, { get: async () => ({ partialRequestsEnabled: true }) });
  assert.equal(h.api.knownRequestSettings(), null);
  await h.api.fetchRequestSettings();
  assert.deepEqual(plain(h.api.knownRequestSettings()), { partialRequestsEnabled: true, enableSpecialEpisodes: false });
  h.switchUser();
  assert.equal(h.api.knownRequestSettings(), null);
});

test('only the documented request settings are forwarded, and is4k inside them still requests 4K', async t => {
  const h = setup(t);
  // userId is "Request as" (upstream a66d70c5); Seerr itself checks that the caller may request for someone else.
  await h.api.requestMedia(42, 'movie', { serverId: 2, userId: 99, requestedBy: 5, seasons: [1], is4k: true, rootFolder: '/m', tags: [1, 'x'] });
  assert.deepEqual(h.calls[0][1].body, { mediaType: 'movie', mediaId: 42, serverId: 2, is4k: true, rootFolder: '/m', tags: [1], userId: 99 });
});

test('an invalid request target or season list is never sent', async t => {
  const h = setup(t);
  await assert.rejects(h.api.requestMedia('abc', 'movie'), { name: 'SeerrRequestNotSent' });
  await assert.rejects(h.api.requestMedia(42, 'person'), { name: 'SeerrRequestNotSent' });
  await assert.rejects(h.api.requestTvSeasons(42, [1, Number.NaN]), { name: 'SeerrRequestNotSent' });
  await assert.rejects(h.api.requestTvSeasons(42, []), { name: 'SeerrRequestNotSent' });
  assert.equal(h.calls.length, 0);
  assert.deepEqual(plain(h.JE.internals.jellyseerrUi.outcomes.map(o => o.kind)), ['not-sent', 'not-sent', 'not-sent', 'not-sent']);
});

test('SEERR-CORE-02: an account change while override rules load cancels the request before it is sent', async t => {
  const rules = deferred();
  const h = setup(t, { get: url => url.endsWith('/overrideRule') ? rules.promise : Promise.resolve({}) });
  const pending = h.api.requestMedia(42, 'movie', {}, false, { originalLanguage: 'ja' });
  await flush(); h.switchUser();
  rules.resolve([{ radarrServiceId: 1, users: '7' }]);
  await assert.rejects(pending, { name: 'SeerrRequestNotSent' });
  assert.equal(h.calls.length, 0); assert.deepEqual(h.events, []);
  assert.deepEqual(plain(h.JE.internals.jellyseerrUi.outcomes.at(-1)), { mediaType: 'movie', tmdbId: 42, is4k: false, kind: 'not-sent', stale: true });
});

test('SEERR-CORE-03: an acknowledged answer for a previous account reaches its caller but not the next account\'s surfaces', async t => {
  const sent = deferred();
  const h = setup(t, { post: () => sent.promise });
  const pending = h.api.requestMedia(42, 'movie');
  await flush(); h.switchUser(); sent.resolve({ id: 9 });
  assert.equal((await pending).id, 9);
  assert.deepEqual(h.events, []);
  assert.equal(h.JE.internals.jellyseerrUi.outcomes.at(-1).stale, true);
  assert.equal(h.JE.internals.jellyseerrUi.outcomes.at(-1).kind, 'acknowledged');
});

test('an accepted request is answered at once: the watchlist write that follows holds nothing up and cannot fail it', async t => {
  for (const outcome of ['pending', 'refused']) {
    const watchlist = deferred();
    const h = setup(t, {
      config: { JellyseerrEnabled: true, AddRequestedMediaToWatchlist: true },
      post: async path => path.endsWith('/watchlist') ? watchlist.promise : { id: 9 }
    });
    if (outcome === 'refused') { h.expectConsoleError('Seerr watchlist'); watchlist.reject(new Error('down')); }
    assert.equal((await h.api.requestMedia(42, 'movie')).id, 9);
    assert.deepEqual(h.calls.map(([path]) => path), ['/jellyseerr/request', '/jellyseerr/watchlist']);
    await flush();
  }
});

test('SEERR-CORE-06: a request lost in transport is reported as unknown, re-enabled for an explicit retry, never retried', async t => {
  const lost = Object.assign(new Error('Mutation outcome is unknown'), { name: 'MutationUncertainError' });
  let fail = true;
  const h = setup(t, { post: async () => { if (fail) throw lost; return { id: 1 }; }, files: UI });
  const button = h.document.createElement('button'); h.document.body.append(button);
  h.JE.jellyseerrUI.configureRequestButton(button, { id: 42, mediaType: 'movie', title: 'Film' }, true, true);
  button.click(); await flush(); await flush();
  assert.equal(h.calls.length, 1); assert.equal(button.disabled, false);
  assert.equal(button.textContent.trim(), 'jellyseerr_btn_request');
  assert.match(h.toasts.at(-1)[0], /^Film: Request status unknown/);
  assert.equal(h.JE.internals.jellyseerrUi.outcomes.at(-1).kind, 'uncertain');
  fail = false; button.click(); await flush(); await flush();
  assert.equal(h.calls.length, 2); assert.match(button.textContent, /jellyseerr_btn_requested/);
});

test('SEERR-CORE-02: a card request answered after an account change leaves the button idle, not requested or failed', async t => {
  for (const succeed of [true, false]) {
    const sent = deferred();
    const h = setup(t, { post: () => sent.promise, files: UI });
    const button = h.document.createElement('button'); h.document.body.append(button);
    const item = { id: 42, mediaType: 'movie', title: 'Film' };
    h.JE.jellyseerrUI.configureRequestButton(button, item, true, true);
    button.click(); await flush(); h.switchUser();
    if (succeed) sent.resolve({ id: 1 }); else sent.reject({ status: 500, responseJSON: { message: 'old account failure' } });
    await flush(); await flush();
    assert.equal(button.disabled, false); assert.equal(button.textContent.trim(), 'jellyseerr_btn_request');
    assert.equal(item.mediaInfo, undefined, 'the cached result does not record a request for the next account');
  }
});

test('SEERR-CORE-04: a request shown elsewhere marks every matching button of that media type, and ignores malformed ids', async t => {
  const h = setup(t, { files: UI });
  h.document.body.innerHTML = `
    <div class="jellyseerr-card"><div class="jellyseerr-status-badge"></div><button class="jellyseerr-request-button" data-tmdb-id="42" data-media-type="movie">a</button></div>
    <div class="jellyseerr-card"><div class="jellyseerr-status-badge"></div><button class="jellyseerr-request-button" data-tmdb-id="42" data-media-type="tv">b</button></div>
    <div class="jellyseerr-card"><div class="jellyseerr-status-badge"></div><button class="jellyseerr-request-button" data-tmdb-id="42" data-media-type="tv">c</button></div>`;
  h.document.dispatchEvent(new h.window.CustomEvent('jellyseerr-media-requested', { detail: { tmdbId: '42', mediaType: 'tv', is4k: false } }));
  const [movie, tv1, tv2] = h.document.querySelectorAll('.jellyseerr-request-button');
  assert.equal(movie.disabled, false); assert.equal(tv1.disabled, true); assert.equal(tv2.disabled, true);
  assert.equal(h.document.querySelectorAll('.status-requested').length, 2);
  h.document.dispatchEvent(new h.window.CustomEvent('jellyseerr-media-requested', { detail: { tmdbId: '42"],x', mediaType: 'movie' } }));
  assert.equal(movie.disabled, false);
});

test('SEERR-CORE-05: a collection that cannot be loaded is not reported as an empty collection', async t => {
  const h = setup(t, { files: ['ui/ui-icons.js', 'ui/ui-quota.js', 'ui/ui-request-modals.js'] });
  h.JE.jellyseerrModal = { createAdvancedOptionsHTML: () => '', populateAdvancedOptions() {}, create: () => ({ modalElement: h.document.createElement('div'), show() {} }) };
  h.api.fetchCollectionDetails = async () => null;
  await h.JE.jellyseerrUI.showCollectionRequestModal(9, 'Saga');
  assert.equal(h.toasts.at(-1)[0], 'jellyseerr_toast_collection_fetch_failed');
  h.api.fetchCollectionDetails = async () => ({ parts: [] });
  await h.JE.jellyseerrUI.showCollectionRequestModal(9, 'Saga');
  assert.equal(h.toasts.at(-1)[0], 'jellyseerr_toast_no_movies_in_collection');
});

test('a collection batch sends each movie once, reports unknown outcomes apart from failures and stops on an account change', async t => {
  let posts = 0; let switchAfter = Infinity;
  const h = setup(t, { files: ['ui/ui-icons.js', 'ui/ui-quota.js', 'ui/ui-request-modals.js'],
    post: async () => { posts++; if (posts === switchAfter) h.switchUser(); if (posts === 1) throw { status: 409, responseJSON: { message: 'exists' } };
      if (posts === 2) throw Object.assign(new Error('lost'), { name: 'MutationUncertainError' }); return { id: posts }; } });
  h.expectConsoleError(/Failed to request movie/);
  let current;
  h.JE.jellyseerrModal = { createAdvancedOptionsHTML: () => '', populateAdvancedOptions() {}, create(o) {
    const el = h.document.createElement('div'); el.innerHTML = o.bodyHtml; h.document.body.append(el); current = { el, o }; return { modalElement: el, show() {} }; } };
  const parts = [{ id: 1, title: 'One' }, { id: 1, title: 'One again' }, { id: 2, title: 'Two' }, { id: 3, title: 'Three' }];
  h.api.fetchCollectionDetails = async () => ({ parts });
  await h.JE.jellyseerrUI.showCollectionRequestModal(9, 'Saga');
  const button = h.document.createElement('button');
  let closed = 0;
  current.o.onSave(current.el, button, () => { closed++; });
  assert.equal(closed, 1, 'the dialog closes with the press');
  for (let i = 0; i < 5; i++) await flush();
  assert.deepEqual(h.calls.map(call => call[1].body.mediaId), [1, 2, 3]);
  // Definite failures and unknown outcomes are counted apart (the second has an English fallback until translated).
  assert.equal(h.toasts.at(-1)[0], 'jellyseerr_toast_collection_requested_count{"success":1,"count":3} jellyseerr_toast_collection_failed_count{"count":1} jellyseerr_toast_collection_uncertain_count{"count":1}');
  // An account change after the first movie: nothing more is sent and nothing is reported to the next account.
  posts = 10; switchAfter = 11; const before = h.calls.length;
  await h.JE.jellyseerrUI.showCollectionRequestModal(9, 'Saga');
  current.o.onSave(current.el, button, () => {});
  const toasts = h.toasts.length;
  for (let i = 0; i < 5; i++) await flush();
  assert.equal(h.calls.length, before + 1); assert.equal(h.toasts.length, toasts);
});

test('SEERR-CORE-07: the season modal stops polling and closes once the account changes', async t => {
  const polls = [];
  const h = setup(t, { files: ['ui/ui-icons.js', 'ui/ui-quota.js', 'ui/ui-season-modal.js'] });
  h.window.setInterval = callback => { polls.push(callback); return polls.length; };
  let fetches = 0, closed = 0;
  Object.assign(h.api, { fetchRequestSettings: async () => ({ partialRequestsEnabled: true, enableSpecialEpisodes: false }),
    fetchTvShowDetails: async () => { fetches++; return { seasons: [{ seasonNumber: 1, episodeCount: 2, airDate: '2020-01-01' }], externalIds: { tvdbId: 5 } }; },
    fetchUserQuota: async () => null });
  let current;
  h.JE.jellyseerrModal = { createAdvancedOptionsHTML: () => '', populateAdvancedOptions() {}, create(o) {
    const el = h.document.createElement('div'); el.innerHTML = `<div class="jellyseerr-modal-body">${o.bodyHtml}</div>`; h.document.body.append(el);
    current = { el, o }; return { modalElement: el, show() {}, close() { closed++; } }; } };
  await h.JE.jellyseerrUI.showSeasonSelectionModal(42, 'tv', 'Show');
  assert.equal(fetches, 1);
  h.switchUser(); await polls.at(-1)();
  assert.equal(fetches, 1, 'no refresh is fetched for the next account'); assert.equal(closed, 1);
  // A Request clicked in the stale modal sends nothing.
  current.el.querySelector('.jellyseerr-season-checkbox[data-season-number="1"]').checked = true;
  let closedBySave = 0; await current.o.onSave(current.el, h.document.createElement('button'), () => { closedBySave++; });
  assert.equal(h.calls.length, 0); assert.equal(closedBySave, 1);
});

test('the season modal reports an unknown outcome instead of a failure', async t => {
  const h = setup(t, { files: ['ui/ui-icons.js', 'ui/ui-quota.js', 'ui/ui-season-modal.js'],
    post: async () => { throw Object.assign(new Error('timeout'), { name: 'AbortError' }); } });
  h.window.setInterval = () => 1;
  h.JE.internals.jellyseerrUi.markCardRequested = () => {};
  Object.assign(h.api, { fetchRequestSettings: async () => ({ partialRequestsEnabled: true, enableSpecialEpisodes: false }),
    fetchTvShowDetails: async () => ({ seasons: [{ seasonNumber: 1, episodeCount: 2, airDate: '2020-01-01' }], externalIds: { tvdbId: 5 } }),
    fetchUserQuota: async () => null });
  let current;
  h.JE.jellyseerrModal = { createAdvancedOptionsHTML: () => '', populateAdvancedOptions() {}, create(o) {
    const el = h.document.createElement('div'); el.innerHTML = `<div class="jellyseerr-modal-body">${o.bodyHtml}</div>`; h.document.body.append(el);
    current = { el, o }; return { modalElement: el, show() {} }; } };
  await h.JE.jellyseerrUI.showSeasonSelectionModal(42, 'tv', 'Show');
  current.el.querySelector('.jellyseerr-season-checkbox[data-season-number="1"]').checked = true;
  current.o.onSave(current.el, h.document.createElement('button'), () => {}); await flush();
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.toasts.map(([text]) => /^Show: Request status unknown/.test(text)), [true]);
});

test('SEERR-CORE-08: a malformed result builds no card instead of a broken one', async t => {
  const h = setup(t, { files: ['ui/ui-icons.js', 'ui/ui-badges.js', 'ui/ui-cards.js', 'ui/ui-buttons.js'] });
  const ui = h.JE.jellyseerrUI;
  assert.equal(ui.createJellyseerrCard({ id: '1', mediaType: 'movie' }, true, true), null);
  assert.equal(ui.createJellyseerrCard({ id: 1, mediaType: 'movie', voteAverage: '7' }, true, true), null);
  assert.equal(typeof ui.cardInputsKey([{ id: 1, mediaType: 'movie' }, 'junk']), 'string');
  assert.equal(ui.isInLibrary({ nonsense: true }), false);
});

test('SEERR-CORE-14: an upstream media type cannot leave its attribute in the card overview', async t => {
  const h = setup(t, { files: ['ui/ui-icons.js', 'ui/ui-badges.js', 'ui/ui-cards.js', 'ui/ui-buttons.js'] });
  const card = h.JE.jellyseerrUI.createJellyseerrCard({ id: 5, mediaType: 'x" onclick="evil()', title: 'T' }, true, true);
  const container = h.document.createElement('div'); container.append(card); h.document.body.append(container);
  card.querySelector('.cardScalable').dispatchEvent(new h.window.MouseEvent('mouseover', { bubbles: true }));
  card.querySelector('.cardScalable').dispatchEvent(new h.window.MouseEvent('mouseenter'));
  assert.ok(card.querySelector('.jellyseerr-overview'));
  assert.equal(card.querySelector('[onclick]'), null);
});

test('a reconfigured button keeps one hover listener set, showing its current downloads', async t => {
  const h = setup(t, { files: UI, JE: { core: { api: { fetch: async () => ({}), plugin: async () => ({}) }, ui: { addTouchTapListener() {} } } } });
  const button = h.document.createElement('button'); h.document.body.append(button);
  const item = title => ({ id: 1, mediaType: 'movie', mediaInfo: { status: 3, downloadStatus: [{ title, size: 100, sizeLeft: 50, status: 'downloading' }] } });
  h.JE.jellyseerrUI.configureRequestButton(button, item('Old'), true, true);
  h.JE.jellyseerrUI.configureRequestButton(button, item('New'), true, true);
  let fills = 0; const fill = h.JE.internals.jellyseerrUi.fillHoverPopover;
  h.JE.internals.jellyseerrUi.fillHoverPopover = value => { fills++; return fill(value); };
  button.dispatchEvent(new h.window.MouseEvent('mouseenter'));
  const popover = h.document.querySelector('.jellyseerr-hover-popover');
  assert.match(popover.textContent, /New/); assert.doesNotMatch(popover.textContent, /Old/);
  // A warning without size data shows 0%, never "NaN%".
  h.JE.jellyseerrUI.configureRequestButton(button, { id: 1, mediaType: 'movie', mediaInfo: { status: 3, downloadStatus: [{ title: 'W', status: 'warning' }] } }, true, true);
  button.dispatchEvent(new h.window.MouseEvent('mouseenter'));
  assert.doesNotMatch(popover.innerHTML, /NaN/);
  // Reconfigured without downloads: the old item's downloads are no longer shown.
  h.JE.jellyseerrUI.configureRequestButton(button, { id: 1, mediaType: 'movie', mediaInfo: { status: 3 } }, true, true);
  popover.innerHTML = ''; button.dispatchEvent(new h.window.MouseEvent('mouseenter'));
  assert.equal(popover.innerHTML, '');
});

function searchPage(t, status) {
  const h = setup(t, { config: { JellyseerrEnabled: true }, files: [...UI, 'ui/ui-styles.js', 'jellyseerr.js'],
    get: async url => url.endsWith('/user-status') ? status() : {},
    JE: { helpers: { onBodyMutation() {}, onNavigate() {}, trackUsage() {} } } });
  h.document.body.innerHTML = '<div id="searchPage"><div class="searchFields"><div class="inputContainer"><input id="searchTextInput"></div></div><div class="searchResults"></div></div>';
  return h;
}
const settle = async h => { await new Promise(resolve => h.window.setTimeout(resolve, 5)); for (let i = 0; i < 5; i++) await flush(); };

test('SEERR-CORE-09: initializing the search integration twice adds no second set of listeners', async t => {
  const h = searchPage(t, () => ({ active: true, userFound: true }));
  let adds = 0; const add = h.document.addEventListener.bind(h.document);
  h.document.addEventListener = (...args) => { adds++; return add(...args); };
  h.JE.initializeJellyseerrScript(); const first = adds;
  h.JE.initializeJellyseerrScript();
  assert.equal(adds, first);
  h.JE.jellyseerrUI.addSeasonModalStyles();
  assert.deepEqual([...h.document.querySelectorAll('style[id^="jellyseerr"]')].map(style => style.id).sort(), ['jellyseerr-season-styles', 'jellyseerr-styles'], 'each stylesheet once');
});

test('SEERR-CORE-01: the search integration checks Seerr again for the next account', async t => {
  let status = { active: true, userFound: false };
  const h = searchPage(t, () => status);
  h.JE.initializeJellyseerrScript(); await settle(h);
  const icon = h.document.getElementById('jellyseerr-search-icon');
  assert.ok(icon.classList.contains('is-no-user'));
  status = { active: true, userFound: true }; h.switchUser(); await settle(h);
  assert.ok(icon.classList.contains('is-active'), 'the next account\'s link is shown');
});

test('SEERR-CORE-15: the Seerr-only filter keeps the section\'s refresh button', async t => {
  const h = searchPage(t, () => ({ active: true, userFound: true }));
  h.JE.initializeJellyseerrScript(); await settle(h);
  h.JE.jellyseerrUI.renderJellyseerrResults([{ id: 1, mediaType: 'movie', title: 'Film' }], 'q', false, true, true);
  const icon = h.document.getElementById('jellyseerr-search-icon');
  icon.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  const title = h.document.querySelector('.jellyseerr-section .sectionTitle');
  assert.match(title.textContent, /jellyseerr_results_title/);
  assert.ok(title.querySelector('.jellyseerr-refresh-btn'));
});

test('SEERR-CORE-17: an ended sign-in to Jellyfin is neither an account Seerr does not know nor a Seerr that does not answer', async t => {
  const read = async error => {
    const h = setup(t, { get: async () => { throw error; } });
    return [plain(await h.api.checkUserStatus()), h.toasts.map(([text]) => text)];
  };
  assert.deepEqual(await read({ status: 401 }), [{ active: false, userFound: false, reason: 'signed_out', message: 'error_signed_out' }, ['error_signed_out']]);
  assert.equal((await read({ status: 401, responseJSON: { code: 'no_user' } }))[0].reason, 'no_user', 'what the server says of the account counts');
  assert.equal((await read({ status: 503 }))[0].reason, 'unreachable');
});

test('SEERR-CORE-18: the last good request settings belong to the account (and server) that read them', async t => {
  let fail = false;
  const h = setup(t, { get: async () => { if (fail) throw { status: 503 }; return { partialRequestsEnabled: true, enableSpecialEpisodes: true }; } });
  assert.equal((await h.api.fetchRequestSettings()).partialRequestsEnabled, true);
  fail = true; assert.equal((await h.api.fetchRequestSettings()).partialRequestsEnabled, true, 'an outage keeps this account\'s answer');
  h.switchUser(); assert.equal((await h.api.fetchRequestSettings()).partialRequestsEnabled, false);
});

test('an untrusted modal subtitle is shown as text', t => {
  const hostile = '<img src=x onerror="window.compromised=true"> & 日本語';
  const h = setup(t, { files: ['modal.js'], JE: { core: { api: { fetch: async () => ({}), plugin: async () => ({}) }, ui: { isTvLayout: () => false } } } });
  h.JE.jellyseerrModal.create({ title: 'T', subtitle: hostile, bodyHtml: '', onSave() {} }).show();
  const subtitle = h.document.querySelector('.jellyseerr-season-subtitle');
  assert.equal(subtitle.textContent.trim(), hostile);
  assert.equal(subtitle.childElementCount, 0);
});

for (const is4k of [false, true]) test(`advanced request options select the matching ${is4k ? '4K' : 'regular'} default and follow the chosen server`, async t => {
  const h = setup(t, { files: ['modal.js'], JE: { core: { api: { fetch: async () => ({}), plugin: async () => ({}) }, ui: { isTvLayout: () => false } } } });
  const modal = h.JE.jellyseerrModal;
  const { modalElement } = modal.create({ title: 'T', subtitle: 'S', bodyHtml: modal.createAdvancedOptionsHTML('movie'), onSave() {} });
  modal.populateAdvancedOptions(modalElement, { servers: [
    { id: 2, name: 'Zulu 4K', isDefault: true, is4k: true, activeProfileId: 20, activeDirectory: '/4k', qualityProfiles: [{ id: 20, name: 'Ultra HD' }], rootFolders: [{ path: '/4k', freeSpace: 1073741824 }] },
    { id: 3, name: 'Yankee 4K', isDefault: false, is4k: true, activeProfileId: 30, activeDirectory: '/4k-b', qualityProfiles: [{ id: 30, name: 'Remux' }], rootFolders: [{ path: '/4k-b', freeSpace: 0 }] },
    { id: 1, name: 'Alpha regular', isDefault: true, is4k: false, activeProfileId: 10, activeDirectory: '/movies', qualityProfiles: [{ id: 10, name: 'HD' }], rootFolders: [{ path: '/movies', freeSpace: 0 }] },
    { id: 4, name: 'Bravo regular', isDefault: false, is4k: false, activeProfileId: 40, activeDirectory: '/movies-b', qualityProfiles: [{ id: 40, name: 'SD' }], rootFolders: [{ path: '/movies-b', freeSpace: 1073741824 }] }
  ] }, 'movie', is4k);
  await new Promise(resolve => h.window.setTimeout(resolve, 200)); // it looks for its fields at intervals
  const field = name => modalElement.querySelector(`#movie-${name}`), options = name => [...field(name).options].map(option => option.textContent);
  const choose = value => { field('server').value = value; field('server').dispatchEvent(new h.window.Event('change', { bubbles: true })); };
  assert.deepEqual(['server', 'quality', 'folder'].map(name => field(name).value), is4k ? ['2', '20', '/4k'] : ['1', '10', '/movies']);
  // Only servers whose 4K mode matches the request are listed (Seerr ignores any other one), alphabetically.
  assert.deepEqual(options('server'), ['jellyseerr_server_placeholder', ...(is4k ? ['Yankee 4K', 'Zulu 4K'] : ['Alpha regular', 'Bravo regular'])]);
  choose(is4k ? '3' : '4');
  assert.deepEqual(options('quality'), ['jellyseerr_quality_placeholder', is4k ? 'Remux' : 'SD']);
  assert.deepEqual(options('folder'), ['jellyseerr_folder_placeholder', is4k ? '/4k-b (0 Bytes)' : '/movies-b (1 GB)']);
  choose('');
  assert.equal(options('quality').length, 1);
  assert.equal(options('folder').length, 1);
});

test('advanced options from any caller are validated before they reach the selects', async t => {
  const h = setup(t, { files: ['modal.js'], JE: { core: { api: { fetch: async () => ({}), plugin: async () => ({}) }, ui: { isTvLayout: () => false } } } });
  const modal = h.JE.jellyseerrModal;
  const created = modal.create({ title: 'T', subtitle: 'S', bodyHtml: modal.createAdvancedOptionsHTML('movie'), onSave() {} });
  modal.populateAdvancedOptions(created.modalElement, { servers: [{ id: 1, name: 'A', isDefault: true, qualityProfiles: 'bad', rootFolders: [{ path: '/m', freeSpace: 2048 }, { path: 7 }] }, { id: 'x' }] }, 'movie');
  await new Promise(resolve => h.window.setTimeout(resolve, 150));
  const options = id => [...created.modalElement.querySelectorAll(`#${id} option`)].map(o => o.textContent);
  assert.deepEqual(options('movie-server'), ['jellyseerr_server_placeholder', 'A']);
  assert.deepEqual(options('movie-quality'), ['jellyseerr_quality_placeholder']);
  assert.deepEqual(options('movie-folder'), ['jellyseerr_folder_placeholder', '/m (2 KB)']);
  modal.populateAdvancedOptions(created.modalElement, {}, 'movie"],x');
  modal.populateAdvancedOptions(created.modalElement, undefined, 'movie');
});

test('the 4K popover states come from the translations', t => {
  const h = setup(t, { files: UI });
  const label = status4k => {
    const group = h.document.createElement('div'); h.document.body.append(group);
    h.JE.internals.jellyseerrUi.show4KPopup(group, { id: 5, mediaType: 'movie', mediaInfo: { status: 1, status4k } });
    return h.document.querySelector('.jellyseerr-4k-popup .jellyseerr-4k-popup-item span').textContent;
  };
  assert.equal(label(5), 'jellyseerr_btn_available_4k');
  assert.equal(label(2), 'jellyseerr_btn_requested_4k');
});

// Upstream 79a90422 (#1058): Seerr's watch-provider data stands in for TMDB on posters, and an
// admin option makes the provider country each user's Seerr streaming region.
const regionCalls = h => h.gets.filter(url => String(url).includes('/JellyfinEnhanced/jellyseerr/streaming-region')).length;
test('the Seerr streaming region is read once per user when the admin option is on, and only then', async t => {
  let answer = { region: 'DE', source: 'user' };
  const pending = [];
  const get = async url => {
    if (!String(url).includes('streaming-region')) return {};
    if (answer === 'hold') { const d = deferred(); pending.push(d); return d.promise; }
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const h = setup(t, { config: { JellyseerrEnabled: true, ElsewhereUseSeerrRegion: true }, get });
  await flush();
  assert.equal(regionCalls(h), 1, 'asked as the API loads');
  assert.equal(await h.api.getStreamingRegion(), 'DE');
  assert.equal(h.api.streamingRegion, 'DE');
  assert.equal(regionCalls(h), 1, 'asked once per user');
  // The next user's region is their own.
  h.switchUser();
  assert.equal(h.api.streamingRegion, null);
  answer = { region: 'FR', source: 'seerr' };
  assert.equal(await h.api.getStreamingRegion(), 'FR');
  assert.equal(regionCalls(h), 2);
  // A failure is no region, nor is an answer that is not a country or says that Seerr could not be read. Nobody waits for
  // it a second time within the minute; then it is asked again.
  const now = h.window.Date.now; let later = 0;
  h.window.Date.now = () => now() + later;
  h.switchUser();
  for (const unread of [new Error('HTTP 503'), { region: 'de<script>', source: 'user' }, { region: null, source: null }]) {
    const asked = regionCalls(h);
    answer = unread;
    assert.equal(await h.api.getStreamingRegion(), null);
    answer = { region: 'AT', source: 'seerr' }; later += 59_000;
    assert.equal(await h.api.getStreamingRegion(), null);
    assert.equal(regionCalls(h), asked + 1);
    later += 1_500;
  }
  assert.equal(await h.api.getStreamingRegion(), 'AT', 'Seerr is back');
  // Another person, or saved settings, ask at once.
  h.switchUser(); answer = { region: null, source: null };
  assert.equal(await h.api.getStreamingRegion(), null);
  h.switchUser(); answer = { region: 'CH', source: 'user' };
  assert.equal(await h.api.getStreamingRegion(), 'CH');
  // An answer for the previous user never becomes the next user's region.
  h.switchUser(); answer = 'hold';
  const stale = h.api.getStreamingRegion(); await flush();
  assert.equal(pending.length, 1);
  h.switchUser();
  pending[0].resolve({ region: 'DE', source: 'user' });
  await stale; await flush();
  assert.equal(h.api.streamingRegion, null);
  const off = setup(t, { config: { JellyseerrEnabled: true }, get });
  await flush();
  assert.equal(regionCalls(off), 0, 'nothing is asked without the option');
});

function posterSetup(t, config, region) {
  const asked = [];
  const providers = { region: 'GB', results: { 'movie:7': [{ provider_id: 8, provider_name: 'Netflix', logo_path: '/n.png' }] } };
  const h = setup(t, { files: UI, config: { ShowElsewhereOnJellyseerr: true, DEFAULT_REGION: 'GB', ...config },
    get: async url => String(url).includes('streaming-region') ? region : linkedOnly(url),
    post: async url => { asked.push(url); return String(url).startsWith('/watch-providers') ? providers : { id: 7 }; } });
  return { ...h, asked };
}
const iconsSettle = () => new Promise(resolve => setTimeout(resolve, 120));
test('poster provider icons come from Seerr when there is no TMDB key', async t => {
  const h = posterSetup(t, { TmdbEnabled: false, JellyseerrEnabled: true });
  const card = h.JE.jellyseerrUI.createJellyseerrCard({ id: 7, mediaType: 'movie', title: 'T' }, true, true);
  h.document.body.append(card);
  await iconsSettle();
  assert.deepEqual(h.asked, ['/watch-providers?items=movie:7&region=GB']);
  assert.equal(card.querySelector('img[title="Netflix"]').getAttribute('src'), 'https://image.tmdb.org/t/p/w92/n.png');
  // Neither TMDB nor Seerr: no icons are asked for.
  const none = posterSetup(t, { TmdbEnabled: false, JellyseerrEnabled: false });
  none.document.body.append(none.JE.jellyseerrUI.createJellyseerrCard({ id: 7, mediaType: 'movie', title: 'T' }, true, true));
  await iconsSettle();
  assert.deepEqual(none.asked, []);
});
test('poster provider icons follow the user\'s Seerr streaming region when the admin option is on', async t => {
  const h = posterSetup(t, { TmdbEnabled: true, JellyseerrEnabled: true, ElsewhereUseSeerrRegion: true }, { region: 'DE', source: 'user' });
  h.document.body.append(h.JE.jellyseerrUI.createJellyseerrCard({ id: 7, mediaType: 'movie', title: 'T' }, true, true));
  await iconsSettle();
  assert.deepEqual(h.asked, ['/watch-providers?items=movie:7&region=DE']);
  // No region from Seerr: the admin's Default Region.
  const fallback = posterSetup(t, { TmdbEnabled: true, JellyseerrEnabled: true, ElsewhereUseSeerrRegion: true }, { region: null, source: null });
  fallback.document.body.append(fallback.JE.jellyseerrUI.createJellyseerrCard({ id: 7, mediaType: 'movie', title: 'T' }, true, true));
  await iconsSettle();
  assert.deepEqual(fallback.asked, ['/watch-providers?items=movie:7&region=GB']);
});

test('the download popover says the state and the time left in the user\'s language, and in English only what has no text yet', async t => {
  const words = { downloads_status_queued: 'In der Warteschlange', downloads_status_downloading: 'Lädt', jellyseerr_eta: 'Voraussichtlich {time}' };
  const show = (extra, missing, lang = 'de') => {
    const h = setup(t, { files: UI, JE: { translationsLang: lang, core: { api: { fetch: async () => ({}), plugin: async () => ({}) }, ui: { addTouchTapListener() {} }, mediaLanguage: { uiLocale: () => 'de', dateLocale: () => 'de' } }, ...extra } });
    h.JE.t = (key, params) => (words[key] ?? key).replace('{time}', params?.time ?? '');
    h.JE.translationsFromEnglish = missing;
    const button = h.document.createElement('button'); h.document.body.append(button);
    h.JE.jellyseerrUI.configureRequestButton(button, { id: 1, mediaType: 'movie', mediaInfo: { status: 3, downloadStatus: [
      { title: 'A', size: 100, sizeLeft: 50, status: 'downloading', estimatedCompletionTime: new Date(Date.now() + 2 * 3600000).toISOString() },
      { title: 'B', size: null, status: 'queued' }, { title: 'C', size: 10, sizeLeft: 5, status: 'stalled' }] } }, true, true);
    button.dispatchEvent(new h.window.MouseEvent('mouseenter'));
    const popover = h.document.querySelector('.jellyseerr-hover-popover');
    return { status: [...popover.querySelectorAll('.status')].map(e => e.textContent), eta: popover.querySelector('.eta').textContent };
  };
  assert.deepEqual(show({}, null), { status: ['Lädt', 'In der Warteschlange', 'Stalled'], eta: 'Voraussichtlich in 2 Stunden' });
  assert.equal(show({}, new Set(['jellyseerr_eta'])).eta, 'Voraussichtlich in 2 hours', 'the time is in the language of the sentence');
  words.jellyseerr_eta = 'Estimated {time}';
  for (const english of ['en', 'en-GB']) assert.equal(show({}, null, english).eta, 'Estimated in 2 hours', `${english}: also where all texts are English and only the dates are German`);
});
