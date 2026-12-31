// Request More's season check (client/src/features/seerr/details: moreinfo/seasons-entry.ts and domain/request-more.ts),
// behind the Series details page's Request More button (item-details-entry.ts) and More Info's Request More (renderActions).
// Which seasons are taken is in the show's own details, which hold everybody's requests for every account, as the window
// behind the button reads it. Jellyfin's seasons are read only when they decide. Real shipped scripts on the real core
// API client; only the Jellyfin and Seerr answers are fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { createHarness, deferred, englishT, jsonResponse } from '../helpers/harness.mjs';
import { advance } from '../helpers/runtime/clock.mjs';

const TMDB = 100;
const SERIES = 'series-1';
const REQUEST_LIST = '/JellyfinEnhanced/jellyseerr/request?take=500&skip=0&filter=all';
const SEASON_LOOKUP = `/Items?userId=user-a&ParentId=${SERIES}&IncludeItemTypes=Season&Recursive=false&Fields=IndexNumber`;
const MORE_INFO = ['data', 'seasons', 'badges', 'actions-tv', 'actions', 'init'].map(part => `jellyseerr/moreinfo/more-info-modal-${part}.js`);
const DETAILS_PAGE = `<div id="itemDetailPage" class="page libraryPage itemDetailPage"><div id="listChildrenCollapsible" class="verticalSection">
  <h2 class="sectionTitle sectionTitle-cards"><span>Seasons</span></h2></div></div>`;

/** A request in the show's details: `seasons` maps season number to its request status; `own` is the request's own status and is4k. */
const tvRequest = (seasons, own = {}) => ({
  type: 'tv', ...own, seasons: Object.entries(seasons).map(([n, status]) => ({ seasonNumber: Number(n), status }))
});
/** Seerr's MediaRequestStatus, which has other numbers than the library's MediaStatus. */
const REQUESTED = { PENDING: 1, APPROVED: 2, DECLINED: 3, FAILED: 4, COMPLETED: 5 };
/**
 * Seerr's TV details: specials and a season without episodes (never counted) besides `seasons`,
 * `media` as mediaInfo.seasons (season number to status; an `undefined` status is sent as such), and `requests`,
 * whoever made them: Seerr gives every account all of them here.
 */
function show({ seasons = [1, 2], media = { 1: 5, 2: 5 }, jellyfinMediaId = SERIES, status = 5, requests = [] } = {}) {
  return {
    id: TMDB, name: 'Show', mediaType: 'tv',
    seasons: [{ seasonNumber: 0, episodeCount: 4 }, ...seasons.map(n => ({ seasonNumber: n, episodeCount: 10 })), { seasonNumber: 9, episodeCount: 0 }],
    mediaInfo: { status, jellyfinMediaId, seasons: Object.entries(media).map(([n, s]) => ({ seasonNumber: Number(n), status: s })), requests }
  };
}

/**
 * Jellyfin and Seerr as an ordinary account meets them; `calls` counts each question (`anew`: for the show's details, past what
 * the browser keeps and shares with the rest of the page), `cancelled` the season lookups aborted
 * while held, `other` lists anything else asked. `tv` is what Seerr's details of the show say now, `kept` what the browser
 * keeps of them from before. Seerr's request list gives such an account its own requests only, here one for another show.
 * `hold` keeps Jellyfin's season lookups waiting until it resolves or the request is aborted.
 */
function server(tv) {
  const s = { tv, kept: null, jellyfinSeasons: [0, 1, 2], seerrFails: false, jellyfinFails: false, hold: null,
    calls: { list: 0, seasons: 0, anew: 0 }, cancelled: 0, other: [] };
  const held = (hold, init) => new Promise((resolve, reject) => {
    hold.promise.then(resolve);
    init?.signal?.addEventListener('abort', () => { s.cancelled++; reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); });
  });
  s.details = async (_id, { skipCache = false } = {}) => {
    if (skipCache) s.calls.anew++;
    if (s.seerrFails) throw Object.assign(new Error('Seerr is away'), { status: 502 });
    return skipCache ? s.tv : s.kept ?? s.tv;
  };
  s.fetch = async (url, init) => {
    const path = url.replace('http://jellyfin.test', '');
    if (path === REQUEST_LIST) {
      s.calls.list++;
      return jsonResponse({ results: [{ ...tvRequest({ 1: 1 }, { status: 1, is4k: false }), media: { tmdbId: 999 } }] });
    }
    if (path === SEASON_LOOKUP) {
      s.calls.seasons++;
      if (s.hold) await held(s.hold, init);
      return s.jellyfinFails ? jsonResponse({}, s.jellyfinFails === true ? 500 : s.jellyfinFails) : jsonResponse({ Items: s.jellyfinSeasons.map(n => ({ IndexNumber: n })) });
    }
    s.other.push(path);
    throw new Error(`Unexpected network request: ${url}`);
  };
  return s;
}

/** ApiClient.getUrl with its query parameters, as jellyfin-web builds them. */
const getUrl = (path, params) => {
  const query = new URLSearchParams(Object.entries(params || {}).map(([k, v]) => [k, String(v)])).toString();
  return `http://jellyfin.test${path.startsWith('/') ? '' : '/'}${path}${query ? `${path.includes('?') ? '&' : '?'}${query}` : ''}`;
};

/**
 * The real API client, Seerr status helpers and More Info modules (and, with `details`, item-details.js on a
 * Series details page for SERIES, with the rows switched off). `tv` is what Seerr's TV details return, and
 * `session` is JE.session. `canRequest`: what the account may ask Seerr for, over JE's real client of Seerr.
 */
function setup(t, { details = false, tv = show(), jellyfinSeasons = [0, 1, 2], config = {}, session, canRequest } = {}) {
  const srv = Object.assign(server(tv), { jellyfinSeasons });
  const views = [];
  const h = createHarness({
    html: details ? DETAILS_PAGE : '', url: `http://jellyfin.test/web/index.html#!/details?id=${SERIES}`,
    apiClient: { getUrl }, fetch: (url, init) => srv.fetch(url, init),
    globals: { requestAnimationFrame: fn => { queueMicrotask(() => fn(0)); return 1; } },
    JE: {
      ...(session ? { session } : {}),
      t: englishT, escapeHtml: value => String(value ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`),
      pluginConfig: { JellyseerrEnabled: true, JellyseerrShowSimilar: false, JellyseerrShowRecommended: false, ...config },
      helpers: { getItemCached: async id => ({ Id: id, Type: 'Series', Name: 'Show', ProviderIds: { Tmdb: String(TMDB) } }) },
      jellyseerrAPI: { checkUserStatus: async () => ({ active: true }), fetchTvShowDetails: srv.details },
      core: { lifecycle: { register: () => ({ onTeardown() {}, teardownOn() {}, addListener() {} }) },
        navigation: { onNavigate() {}, onViewPage: fn => views.push(fn) } }
    }
  });
  t.after(() => h.close());
  for (const file of ['core/api-client.js', 'jellyseerr/seerr-status.js', ...MORE_INFO]) h.load(file);
  if (canRequest) {
    const stubs = { fetchTvShowDetails: srv.details }, other = srv.fetch;
    srv.fetch = async (url, init) => (url.endsWith('/jellyseerr/user-status') ? jsonResponse({ active: true, userFound: true, canRequest }) : other(url, init));
    delete h.JE.jellyseerrAPI;
    h.load('jellyseerr/api.js');
    Object.assign(h.JE.jellyseerrAPI, stubs);
  }
  if (details) h.load('jellyseerr/item-details.js');
  return {
    ...h, srv, internal: h.JE.internals.moreInfoModal, answers: { true: 0, false: 0 },
    check: (data, signal) => h.JE.jellyseerrMoreInfo.checkForUnrequestedSeasons(data, signal),
    async flush() { for (let i = 0; i < 12; i++) await settle(); },
    async viewshow() { for (const fn of views) fn(); await this.flush(); },
    button: () => h.document.querySelector('#listChildrenCollapsible .je-series-request-more-btn')
  };
}

/**
 * What the check has to answer, written out as Seerr decides on a new request: a season is taken by a normal
 * (not 4K) request of the show that is neither declined nor completed, going by the request's own status and
 * by the season row's where it has none. Any other goes by Seerr's library status: Available (5) counts as
 * Deleted (7) when Jellyfin's seasons lack it (or, without that list, when Seerr has no Jellyfin id); never
 * requested (empty, 0, 1) and Deleted are requestable.
 */
function expectedAnswer(c) {
  const open = [REQUESTED.PENDING, REQUESTED.APPROVED, REQUESTED.FAILED];
  const { jellyfinMediaId: jellyfinId, requests, seasons } = c.tv.mediaInfo;
  const taken = requests.filter(r => !r.is4k).flatMap(r => r.seasons.filter(s => open.includes(r.status ?? s.status)).map(s => s.seasonNumber));
  const listed = jellyfinId && !c.jellyfinFails ? new Set(c.jellyfinSeasons) : null;
  return c.tv.seasons.filter(s => s.seasonNumber > 0 && s.episodeCount > 0).some(({ seasonNumber }) => {
    if (taken.includes(seasonNumber)) return false;
    let status = seasons.find(s => s.seasonNumber === seasonNumber)?.status;
    if (status === 5) status = (listed ? listed.has(seasonNumber) : !!jellyfinId) ? 5 : 7;
    return !status || status === 1 || status === 7;
  });
}

/** Runs one case through the real check and compares its answer. Jellyfin is asked once, and only when what it has decides. */
async function expectAnswer(h, c, label) {
  Object.assign(h.srv, { jellyfinSeasons: c.jellyfinSeasons, jellyfinFails: c.jellyfinFails });
  const before = h.srv.calls.seasons;
  const answer = await h.check(c.tv);
  assert.equal(answer, expectedAnswer(c), label);
  h.answers[answer]++;
  const [none, all] = [[], [1, 2, 3]].map(jellyfinSeasons => expectedAnswer({ tv: c.tv, jellyfinSeasons }));
  assert.equal(h.srv.calls.seasons - before, c.tv.mediaInfo.jellyfinMediaId && none !== all ? 1 : 0, `${label}: Jellyfin asked`);
}

test('every status combination for one season: requests, library status, Jellyfin seasons and failures', async t => {
  const h = setup(t);
  const MEDIA = ['absent', undefined, 0, 1, 2, 3, 4, 5, 6, 7];
  // Each request by its season's status; Seerr gives the request itself the same one, or (older) none.
  const LISTS = [[], [1], [2], [3], [4], [5], [2, 5], [5, 1], [3, 1], [undefined], [undefined, 3]];
  const OWN = [status => ({ status, is4k: false }), () => ({}), status => ({ status, is4k: true })];
  let cases = 0;
  for (const media of MEDIA) for (const requested of LISTS) for (const [shape, own] of OWN.entries()) for (const jellyfinMediaId of [SERIES, null])
    for (const inJellyfin of [true, false]) for (const jellyfinFails of [false, true]) {
      const c = {
        tv: show({ seasons: [1], media: media === 'absent' ? {} : { 1: media }, jellyfinMediaId, requests: requested.map(status => tvRequest({ 1: status }, own(status))) }),
        jellyfinSeasons: inJellyfin ? [0, 1] : [0], jellyfinFails
      };
      cases++;
      await expectAnswer(h, c, JSON.stringify({ media: media ?? 'undefined', requested, shape, jellyfinMediaId, inJellyfin, jellyfinFails }));
    }
  assert.deepEqual([h.srv.calls.list, h.srv.other], [0, []]);
  t.diagnostic(`${cases} cases (${h.answers.true} requestable), ${h.srv.calls.seasons} Jellyfin reads`);
});

test('several seasons, requests and Jellyfin lists (seeded sample)', async t => {
  const h = setup(t);
  let seed = 22;
  const rand = n => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const pick = list => list[rand(list.length)];
  const STATUSES = ['absent', undefined, 1, 2, 3, 4, 5, 5, 5, 6, 7];
  for (let i = 0; i < 400; i++) {
    const seasons = [1, 2, 3].slice(0, 1 + rand(3));
    const media = {};
    for (const n of [...seasons, 9]) { const status = pick(STATUSES); if (status !== 'absent') media[n] = status; }
    const requests = [];
    for (let r = rand(3); r > 0; r--) {
      const covered = {};
      const status = pick([undefined, 1, 2, 3, 4, 5]);
      for (const n of seasons) if (rand(2)) covered[n] = status ?? pick([undefined, 1, 2, 3, 4, 5]);
      requests.push(tvRequest(covered, { status, is4k: !rand(4) }));
    }
    const c = { tv: show({ seasons, media, jellyfinMediaId: rand(5) ? SERIES : null, requests }), jellyfinSeasons: [0, ...seasons.filter(() => rand(4))], jellyfinFails: !rand(8) };
    await expectAnswer(h, c, `case ${i}: ${JSON.stringify({ seasons, media, requests, jellyfinSeasons: c.jellyfinSeasons, jellyfinFails: c.jellyfinFails })}`);
  }
  assert.deepEqual([h.srv.calls.list, h.srv.other], [0, []]);
  t.diagnostic(`400 cases (${h.answers.true} requestable), ${h.srv.calls.seasons} Jellyfin reads`);
});

test('only an available season depends on what Jellyfin has: for the others it is not asked', async t => {
  const h = setup(t);
  for (const [media, answer, asked] of [
    [{ 1: 5, 2: 5 }, false, 1], [{ 1: 4, 2: 5 }, false, 1], [{ 1: 3, 2: 2 }, false, 0], [{ 1: 6, 2: 4 }, false, 0], [{ 1: 6, 2: 6 }, false, 0],
    // A season nobody asked for is left whatever Jellyfin has.
    [{ 1: 5 }, true, 0], [{ 1: 5, 2: 1 }, true, 0]
  ]) {
    h.srv.calls.seasons = 0;
    assert.deepEqual([await h.check(show({ media })), h.srv.calls.seasons], [answer, asked], JSON.stringify(media));
  }
  // Downloading and not in Jellyfin yet: it stays taken, also when its request says completed.
  h.srv.jellyfinSeasons = [0, 1];
  for (const status of [REQUESTED.APPROVED, REQUESTED.COMPLETED]) {
    assert.equal(await h.check(show({ media: { 1: 5, 2: 3 }, requests: [tvRequest({ 2: status }, { status, is4k: false })] })), false, `request ${status}`);
  }
  // Seerr calls a season available that Jellyfin lacks: requestable again, unless somebody asked for it again.
  for (const [status, answer] of [[REQUESTED.COMPLETED, true], [REQUESTED.APPROVED, false]]) {
    assert.equal(await h.check(show({ requests: [tvRequest({ 2: status }, { status, is4k: false })] })), answer, `request ${status}`);
  }
});

test('what Seerr says of the show cannot be read: every season is left, as in the window', async t => {
  const h = setup(t), tv = show();
  assert.equal(await h.check(tv), false);
  tv.mediaInfo.seasons = 'none';
  assert.equal(await h.check(tv), true);
});

test('a check cancelled while Jellyfin\'s seasons load answers false', async t => {
  const h = setup(t);
  h.srv.hold = deferred();
  // Jellyfin lacks season 2, which Seerr calls available: had the lookup answered, it would be left to request.
  h.srv.jellyfinSeasons = [0, 1];
  const controller = new h.window.AbortController();
  const answer = h.check(show(), controller.signal);
  await h.flush();
  assert.equal(h.srv.calls.seasons, 1);
  controller.abort();
  assert.equal(await answer, false);
  h.srv.hold.resolve();
  await h.flush();
  assert.deepEqual([h.srv.calls.seasons, h.srv.cancelled], [1, 1]);
});

test('details page: the show is asked for anew, once, unless the library has every season; another viewshow repeats nothing', async t => {
  const cases = [
    ['in the library in full', {}, '', { list: 0, seasons: 1, anew: 0 }],
    ['in the library, the last season in part', { media: { 1: 5, 2: 4 } }, '', { list: 0, seasons: 1, anew: 0 }],
    ['in the library, the last season on its way', { media: { 1: 5, 2: 3 } }, '', { list: 0, seasons: 1, anew: 1 }],
    ['on its way', { media: { 1: 3, 2: 3 } }, '', { list: 0, seasons: 0, anew: 1 }],
    // Season 3 is left whatever Jellyfin has.
    ['with a season nobody asked for', { seasons: [1, 2, 3], media: { 1: 5, 2: 5, 3: 1 } }, 'downloadRequest More', { list: 0, seasons: 0, anew: 1 }]
  ];
  for (const [what, tv, button, calls] of cases) {
    const h = setup(t, { details: true, tv: show(tv) });
    await h.flush();
    assert.deepEqual([h.button()?.textContent ?? '', h.srv.calls], [button, calls], what);
    await h.viewshow();
    assert.deepEqual([h.document.querySelectorAll('.je-series-request-more-btn').length, h.srv.calls, h.srv.other], [button ? 1 : 0, calls, []], what);
  }
});

test('details page, a series Jellyfin lost a season of: its seasons are read once, though the show is asked for anew', async t => {
  const h = setup(t, { details: true, jellyfinSeasons: [0, 1] });
  await h.flush();
  assert.ok(h.button());
  assert.deepEqual(h.srv.calls, { list: 0, seasons: 1, anew: 1 });
});

test('details page: the season that somebody asked for since the browser kept the show\'s details is taken, as in the window behind the button', async t => {
  const media = { 1: 5, 2: 1 };
  for (const [now, before, offered] of [[[REQUESTED.PENDING], [], false], [[REQUESTED.DECLINED], [REQUESTED.PENDING], true]]) {
    const [tv, kept] = [now, before].map(states => show({ media, status: 4, requests: states.map(status => tvRequest({ 2: status }, { status, is4k: false })) }));
    const h = setup(t, { details: true, tv });
    h.srv.kept = kept;
    await h.flush();
    assert.equal(!!h.button(), offered, `request ${now}`);
  }
});

test('details page: no Request More for who may not request series, and nothing is read for it', async t => {
  const tv = show({ seasons: [1, 2, 3], media: { 1: 5, 2: 5, 3: 1 } });
  for (const [canRequest, offered] of [[{ movie: true, tv: false, movie4k: true, tv4k: true }, false], [{ movie: false, tv: true, movie4k: false, tv4k: false }, true]]) {
    const h = setup(t, { details: true, tv, canRequest });
    await h.flush();
    assert.deepEqual([!!h.button(), h.srv.calls.anew, h.srv.other], [offered, offered ? 1 : 0, []], JSON.stringify(canRequest));
  }
});

/** Opens More Info's action area for `tv` and renders its actions; `closing` marks the modal as closing first. */
async function moreInfoActions(h, tv, { closing = false } = {}) {
  const modal = h.document.createElement('div');
  modal.innerHTML = ['je-actions', 'je-status-chip', 'je-downloads', 'je-secondary-actions', 'je-requested-by'].map(m => `<div data-mount="${m}"></div>`).join('');
  h.document.body.appendChild(modal);
  // What showModal gives every modal (createModalScope): closing it cancels what its renders started.
  const cancels = new Set();
  modal._scope = { signal: new h.window.AbortController().signal, requests: 0, onDispose: cancel => cancels.add(cancel), dispose() { for (const cancel of cancels) cancel(); } };
  if (closing) modal._isClosing = true;
  h.internal.state.currentModal = modal;
  h.internal.renderActions(tv, 'tv');
  await h.flush();
  return modal.querySelector('[data-mount="je-actions"]');
}

test('Request More, on the series\' page and in More Info, goes by what each request for the last season is, whoever made it: declined, 4K only, completed, or still open', async t => {
  const cases = [
    ['declined', { status: REQUESTED.DECLINED, is4k: false }, true],
    ['approved, in 4K only', { status: REQUESTED.APPROVED, is4k: true }, true],
    ['completed, and gone from the library since', { status: REQUESTED.COMPLETED, is4k: false }, true],
    ['waiting for approval', { status: REQUESTED.PENDING, is4k: false }, false],
    ['approved', { status: REQUESTED.APPROVED, is4k: false }, false],
    // Seerr takes no second request for a season while a failed one is there.
    ['failed', { status: REQUESTED.FAILED, is4k: false }, false]
  ];
  const seen = [];
  for (const [what, own] of cases) {
    const tv = show({ seasons: [1, 2, 3], media: { 1: 5, 2: 5, 3: 1 }, status: 4, requests: [tvRequest({ 3: own.status }, own)] });
    const h = setup(t, { details: true, tv });
    await h.flush();
    const actions = await moreInfoActions(h, tv);
    seen.push([what, !!h.button(), actions.textContent === 'downloadRequest More']);
  }
  assert.deepEqual(seen, cases.map(([what, , offered]) => [what, offered, offered]));
});

test('More Info for a series the library has in full: the Available chip and no Request More', async t => {
  const h = setup(t);
  const actions = await moreInfoActions(h, show());
  assert.equal(actions.textContent, '');
  assert.equal(h.internal.state.currentModal.querySelector('[data-mount="je-status-chip"]').textContent, 'Available');
  assert.deepEqual([h.srv.calls.list, h.srv.calls.seasons], [0, 1]);
});

test('More Info for a series Jellyfin lost a season of: Request More', async t => {
  const h = setup(t);
  h.srv.jellyfinSeasons = [0, 1];
  const actions = await moreInfoActions(h, show());
  assert.equal(actions.querySelector('.jellyseerr-request-button')?.textContent, 'downloadRequest More');
  assert.deepEqual([h.srv.calls.list, h.srv.calls.seasons], [0, 1]);
});

test('More Info for a show whose 4K copy, or that itself while it downloads again, is deleted in Seerr: Request More only when a season is left', async t => {
  const deleted4k = { status4k: 7 }, downloading = { status: 7, downloadStatus: [{ downloadId: 'a', size: 4, sizeLeft: 3 }] };
  const oneLeft = { seasons: [1, 2, 3], status: 4 }, taken = { media: { 1: 3, 2: 3 } };
  for (const [what, tv, info, with4k, words] of [
    ['4K deleted, the library in full', {}, deleted4k, false, ''],
    ['4K deleted, the library in full, 4K requests on', {}, deleted4k, true, 'downloadRequest in 4K'],
    ['4K deleted, a season left', oneLeft, deleted4k, false, 'downloadRequest More'],
    ['downloading again, all of it', taken, downloading, false, ''],
    ['downloading again, a season left', { ...oneLeft, ...taken }, downloading, false, 'downloadRequest More']
  ]) {
    const h = setup(t, { config: { JellyseerrEnable4KTvRequests: with4k } }), details = show(tv);
    Object.assign(details.mediaInfo, info);
    assert.equal((await moreInfoActions(h, details)).textContent, words, what);
  }
});

test('More Info with 4K TV requests: Jellyfin never answering for its seasons does not hold back Request in 4K for good', async t => {
  const h = setup(t, { config: { JellyseerrEnable4KTvRequests: true } });
  h.expectConsoleError(/Error checking unrequested seasons/);
  h.srv.hold = deferred();
  const actions = await moreInfoActions(h, show());
  assert.equal(actions.textContent, '');
  // The core client gives one attempt 15 seconds.
  await advance(15_100);
  await h.flush();
  assert.equal(actions.textContent, 'downloadRequest in 4K');
});

test('More Info closed, or another account signing in, cancels its season check', async t => {
  for (const how of ['close', 'user switch']) {
    const userChange = new Map();
    const h = setup(t, { session: { onUserChange: (name, fn) => userChange.set(name, fn), getEpoch: () => 0, isCurrent: () => true,
      checkNow() {}, createLease: () => ({ throwIfStale() {} }) } });
    // Jellyfin lacks season 2, which Seerr calls available: once its seasons answer, Request More would be shown.
    h.srv.hold = deferred();
    h.srv.jellyfinSeasons = [0, 1];
    const actions = await moreInfoActions(h, show());
    assert.deepEqual([h.srv.calls.seasons, h.srv.cancelled], [1, 0], how);
    if (how === 'close') h.JE.jellyseerrMoreInfo.close();
    else for (const reset of userChange.values()) reset();
    assert.equal(h.srv.cancelled, 1, how);
    h.srv.hold.resolve();
    await h.flush();
    assert.deepEqual([h.srv.calls.seasons, actions.textContent], [1, ''], how);
  }
});

test('More Info rendering its actions on a closing modal starts its season check cancelled: nothing is read', async t => {
  const h = setup(t);
  // Seerr calls every season available: on an open modal Jellyfin's seasons are read.
  const actions = await moreInfoActions(h, show(), { closing: true });
  assert.deepEqual([h.srv.calls.list, h.srv.calls.seasons], [0, 0]);
  assert.equal(actions.textContent, '');
  assert.deepEqual(h.srv.other, []);
});

test('More Info rendering its actions again cancels the earlier season check: one Request More', async t => {
  const h = setup(t);
  h.srv.hold = deferred();
  // Jellyfin lacks season 2, which Seerr calls available: each check reads Jellyfin's seasons first.
  h.srv.jellyfinSeasons = [0, 1];
  const tv = show();
  const actions = await moreInfoActions(h, tv);
  h.internal.renderActions(tv, 'tv');
  await h.flush();
  assert.deepEqual([h.srv.calls.seasons, h.srv.cancelled], [2, 1]);
  h.srv.hold.resolve();
  await h.flush();
  assert.equal(h.srv.calls.seasons, 2);
  assert.deepEqual([...actions.querySelectorAll('.jellyseerr-request-button')].map(b => b.textContent), ['downloadRequest More']);
});

test('the button on the page comes when Seerr answers for the show again', async t => {
  const h = setup(t, { details: true, tv: show({ media: {}, status: 1 }) });
  h.expectConsoleError(/Error rendering button/);
  h.srv.seerrFails = true;
  await h.viewshow();
  assert.equal(h.button(), null);
  h.srv.seerrFails = false;
  await advance(5100);
  await h.flush();
  assert.ok(h.button());
});

test('the button on the page comes when Jellyfin answers for its seasons again; More Info takes them for unknown, as before', async t => {
  const h = setup(t, { details: true });
  h.expectConsoleError(/Error rendering button/);
  // Seerr calls every season available, and season 2 is gone from the library.
  Object.assign(h.srv, { jellyfinSeasons: [0, 1], jellyfinFails: true });
  await h.viewshow();
  assert.equal(h.button(), null);
  assert.equal(await h.check(show()), false);
  h.srv.jellyfinFails = false;
  await advance(5100);
  await h.flush();
  assert.ok(h.button());
});

test('seasons Jellyfin refuses to name are not asked for again', async t => {
  const h = setup(t, { details: true });
  Object.assign(h.srv, { jellyfinSeasons: [0, 1], jellyfinFails: 403 });
  await h.viewshow();
  assert.equal(h.button(), null);
  const { seasons } = h.srv.calls;
  assert.ok(seasons > 0);
  h.srv.jellyfinFails = false;
  await advance(200_000);
  await h.flush();
  assert.deepEqual([h.button(), h.srv.calls.seasons], [null, seasons]);
});

/** Opens the real More Info modal for `tv` through JE.jellyseerrMoreInfo.open. */
async function openMoreInfo(h) {
  h.load('jellyseerr/moreinfo/more-info-modal-render.js');
  h.internal.fetchRatings = async () => null;
  h.window.ApiClient.ajax = async () => ({ Items: [] });
  await h.JE.jellyseerrMoreInfo.open(TMDB, 'tv');
  await h.flush();
  return h.internal.state.currentModal.querySelector('[data-mount="je-actions"]');
}

/** Seerr calls every season available, and Jellyfin, which lacks season 2, does not answer (or refuses, with `fails` as its status). */
function jellyfinAway(t, options, fails = true) {
  const h = setup(t, options);
  Object.assign(h.srv, { jellyfinSeasons: [0, 1], jellyfinFails: fails });
  return h;
}
const buttonsOf = actions => [...actions.querySelectorAll('.jellyseerr-request-button')].map(button => button.textContent);

test('More Info: Request More comes when Jellyfin answers for its seasons again', async t => {
  const h = jellyfinAway(t);
  h.expectConsoleError(/Error checking unrequested seasons/);
  const actions = await openMoreInfo(h);
  assert.deepEqual([buttonsOf(actions), h.srv.calls.seasons], [[], 1]);
  await advance(4900);
  await h.flush();
  assert.equal(h.srv.calls.seasons, 1, 'not before its time');
  h.srv.jellyfinFails = false;
  await advance(200);
  await h.flush();
  assert.deepEqual(buttonsOf(actions), ['downloadRequest More']);
  await advance(600_000);
  await h.flush();
  assert.deepEqual([buttonsOf(actions).length, h.srv.calls.seasons], [1, 2], 'nothing more is asked');
});

test('More Info: Request More asks at most three times (5s, 30s, 2m) and does not ask again on a refusal or when nothing is left', async t => {
  const away = jellyfinAway(t);
  away.expectConsoleError(/Error checking unrequested seasons/);
  const awayActions = await openMoreInfo(away);
  assert.equal(away.srv.calls.seasons, 1);
  for (const [wait, asked, what] of [[5100, 2, 'first retry after 5s'], [29_000, 2, 'second retry waits 30s'], [1100, 3, 'second retry after 30s'],
    [119_000, 3, 'third retry waits 2m'], [1100, 4, 'third retry after 2m'], [600_000, 4, 'stops after the third retry']]) {
    await advance(wait);
    await away.flush();
    assert.equal(away.srv.calls.seasons, asked, what);
  }
  assert.deepEqual(buttonsOf(awayActions), []);

  // A refusal from Jellyfin is an answer: not asked again.
  const refused = jellyfinAway(t, {}, 403);
  const refusedActions = await openMoreInfo(refused);
  assert.equal(refused.srv.calls.seasons, 1);
  refused.srv.jellyfinFails = false;
  await advance(200_000);
  await refused.flush();
  assert.deepEqual([refused.srv.calls.seasons, buttonsOf(refusedActions)], [1, []]);

  // Jellyfin comes back and has every season: no button and no further retries.
  const noneLeft = jellyfinAway(t);
  noneLeft.expectConsoleError(/Error checking unrequested seasons/);
  const noneActions = await openMoreInfo(noneLeft);
  Object.assign(noneLeft.srv, { jellyfinFails: false, jellyfinSeasons: [0, 1, 2] });
  await advance(5100);
  await noneLeft.flush();
  assert.deepEqual([noneLeft.srv.calls.seasons, buttonsOf(noneActions)], [2, []]);
  await advance(600_000);
  await noneLeft.flush();
  assert.equal(noneLeft.srv.calls.seasons, 2);
});

test('More Info: stops asking for Request More when the window closes, another person signs in, or actions are redrawn', async t => {
  for (const how of ['close', 'user switch', 'silent user switch', 'redraw', 'request in flight']) {
    const userChange = new Map();
    const h = jellyfinAway(t, {
      session: { onUserChange: (name, fn) => userChange.set(name, fn), getEpoch: () => 0, isCurrent: () => true,
        checkNow() {}, createLease: () => ({ throwIfStale() {} }) }
    });
    h.expectConsoleError(/Error checking unrequested seasons/);
    const actions = await openMoreInfo(h);
    // First retry runs while the window is open; the second (30s) is armed next.
    await advance(5100);
    await h.flush();
    assert.equal(h.srv.calls.seasons, 2, `${how}: first retry ran while open`);
    h.srv.jellyfinFails = false;
    if (how === 'close') h.JE.jellyseerrMoreInfo.close();
    else if (how === 'user switch') for (const reset of userChange.values()) reset();
    else if (how === 'silent user switch') h.window.ApiClient.getCurrentUserId = () => 'user-b';
    else if (how === 'redraw') {
      h.internal.renderActions(h.srv.tv, 'tv');
      await h.flush();
    } else if (how === 'request in flight') {
      h.document.dispatchEvent(new h.window.CustomEvent('jellyseerr-media-asked', { detail: { mediaType: 'tv', tmdbId: String(TMDB), is4k: false, step: 'asked' } }));
    }
    await advance(600_000);
    await h.flush();
    // A redraw checks once, and has cancelled the earlier timer.
    assert.deepEqual([h.srv.calls.seasons, buttonsOf(actions)], how === 'redraw' ? [3, ['downloadRequest More']] : [2, []], how);
  }
});

test('More Info with 4K TV requests: Request in 4K stays offered while Jellyfin is away, and becomes Request More once Jellyfin answers', async t => {
  const h = jellyfinAway(t, { config: { JellyseerrEnable4KTvRequests: true } });
  h.expectConsoleError(/Error checking unrequested seasons/);
  const actions = await openMoreInfo(h);
  assert.deepEqual(buttonsOf(actions), ['downloadRequest in 4K']);
  // Still away at 5s: Request in 4K is not duplicated.
  await advance(5100);
  await h.flush();
  assert.deepEqual([buttonsOf(actions), h.srv.calls.seasons], [['downloadRequest in 4K'], 2]);
  // Focus on Request in 4K moves to Request More when it replaces it.
  actions.querySelector('button').focus();
  h.srv.jellyfinFails = false;
  await advance(30_100);
  await h.flush();
  assert.deepEqual([buttonsOf(actions), h.srv.calls.seasons], [['downloadRequest More'], 3]);
  assert.ok(actions.querySelector('.jellyseerr-split-arrow'));
  assert.equal(h.document.activeElement, actions.querySelector('button'));

  // When Jellyfin has every season, Request in 4K stays once.
  const none = jellyfinAway(t, { config: { JellyseerrEnable4KTvRequests: true } });
  none.expectConsoleError(/Error checking unrequested seasons/);
  const noneActions = await openMoreInfo(none);
  Object.assign(none.srv, { jellyfinFails: false, jellyfinSeasons: [0, 1, 2] });
  await advance(5100);
  await none.flush();
  assert.deepEqual([buttonsOf(noneActions), none.srv.calls.seasons], [['downloadRequest in 4K'], 2]);
});
