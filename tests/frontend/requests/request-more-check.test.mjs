// Request More's season check (client/src/features/seerr/details: moreinfo/seasons-entry.ts and domain/request-more.ts),
// behind the Series details page's Request More button (item-details-entry.ts) and More Info's Request More (renderActions).
// The check reads Jellyfin's seasons for the series and Seerr's request list (up to 500 requests, not cached
// by the server). The request list can only raise a season's status, so when no request could leave a season
// requestable the check answers false without downloading it. Real shipped scripts on the real core API
// client; only the Jellyfin and Seerr answers are fixtures.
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

/** A TV request in Seerr's list: `seasons` maps season number to its request status. */
const tvRequest = (seasons, tmdbId = TMDB) => ({
  type: 'tv', media: { tmdbId }, seasons: Object.entries(seasons).map(([n, status]) => ({ seasonNumber: Number(n), status }))
});
// In every list: another show's request, and a movie that shares the show's TMDB id. Neither counts.
const DECOYS = [tvRequest({ 1: 1, 2: 1, 3: 1 }, 999), { type: 'movie', media: { tmdbId: TMDB }, seasons: [{ seasonNumber: 1, status: 1 }] }];

/**
 * Seerr's TV details: specials and a season without episodes (never counted) besides `seasons`, and
 * `media` as mediaInfo.seasons (season number to status; an `undefined` status is sent as such).
 */
function show({ seasons = [1, 2], media = { 1: 5, 2: 5 }, jellyfinMediaId = SERIES, status = 5 } = {}) {
  return {
    id: TMDB, name: 'Show', mediaType: 'tv',
    seasons: [{ seasonNumber: 0, episodeCount: 4 }, ...seasons.map(n => ({ seasonNumber: n, episodeCount: 10 })), { seasonNumber: 9, episodeCount: 0 }],
    mediaInfo: { status, jellyfinMediaId, seasons: Object.entries(media).map(([n, s]) => ({ seasonNumber: Number(n), status: s })) }
  };
}

/**
 * The Jellyfin and Seerr answers the check reads; `calls` counts each, `cancelled` each one aborted while
 * held, `other` lists anything else asked. `hold` keeps Jellyfin's season lookups waiting, `listHold`
 * Seerr's request list (each until it resolves or the request is aborted); each answer is built from the
 * fixture as it stands when it is sent.
 */
function server() {
  const s = { requests: [...DECOYS], jellyfinSeasons: [0, 1, 2], seerrFails: false, jellyfinFails: false, hold: null, listHold: null,
    calls: { requests: 0, seasons: 0 }, cancelled: { requests: 0, seasons: 0 }, other: [] };
  /** Waits for `hold` unless `init`'s signal aborts first, which counts against `kind` and rejects as fetch does. */
  const held = (hold, init, kind) => new Promise((resolve, reject) => {
    hold.promise.then(resolve);
    init?.signal?.addEventListener('abort', () => { s.cancelled[kind]++; reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); });
  });
  s.fetch = async (url, init) => {
    const path = url.replace('http://jellyfin.test', '');
    if (path === REQUEST_LIST) {
      s.calls.requests++;
      if (s.listHold) await held(s.listHold, init, 'requests');
      return s.seerrFails ? jsonResponse({ error: true, code: 'unreachable' }, s.seerrFails === true ? 502 : s.seerrFails) : jsonResponse({ results: s.requests });
    }
    if (path === SEASON_LOOKUP) {
      s.calls.seasons++;
      if (s.hold) await held(s.hold, init, 'seasons');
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
 * Holds the season lookup's head start until `runAll`; shorter timers run, and so does the core client's own
 * deadline for one attempt (15 s), which every request has here.
 * @returns {{held: Map<number, Function>, globals: object, runAll: () => void}}
 */
function heldTimers() {
  const held = new Map();
  let next = 0;
  return {
    held,
    globals: {
      setTimeout: (fn, ms, ...args) => { if (!(ms >= 1000 && ms < 15000)) return setTimeout(fn, ms, ...args); held.set(--next, fn); return next; },
      clearTimeout: id => { if (!held.delete(id)) clearTimeout(id); }
    },
    runAll() { const due = [...held.values()]; held.clear(); for (const fn of due) fn(); }
  };
}

/**
 * The real API client, Seerr status helpers and More Info modules (and, with `details`, item-details.js on a
 * Series details page for SERIES, with the rows switched off). `tv` is what Seerr's TV details return;
 * `globals` replace browser globals, and `session` is JE.session.
 */
function setup(t, { details = false, tv = show(), config = {}, globals = {}, session } = {}) {
  const srv = server();
  const views = [];
  const h = createHarness({
    html: details ? DETAILS_PAGE : '', url: `http://jellyfin.test/web/index.html#!/details?id=${SERIES}`,
    apiClient: { getUrl }, fetch: srv.fetch,
    globals: { requestAnimationFrame: fn => { queueMicrotask(() => fn(0)); return 1; }, ...globals },
    JE: {
      ...(session ? { session } : {}),
      t: englishT, escapeHtml: value => String(value ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`),
      pluginConfig: { JellyseerrEnabled: true, JellyseerrShowSimilar: false, JellyseerrShowRecommended: false, ...config },
      helpers: { getItemCached: async id => ({ Id: id, Type: 'Series', Name: 'Show', ProviderIds: { Tmdb: String(TMDB) } }) },
      jellyseerrAPI: { checkUserStatus: async () => ({ active: true }), fetchTvShowDetails: async () => tv },
      core: { lifecycle: { register: () => ({ onTeardown() {}, teardownOn() {}, addListener() {} }) },
        navigation: { onNavigate() {}, onViewPage: fn => views.push(fn) } }
    }
  });
  t.after(() => h.close());
  for (const file of ['core/api-client.js', 'jellyseerr/seerr-status.js', ...MORE_INFO]) h.load(file);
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
 * What the check answered before it could skip the request list (base e16cc10b), written out: per season,
 * the show's requests' statuses and then Seerr's library statuses, each replacing an empty entry or a lower
 * one; Available (5) counts as Deleted (7) when Jellyfin's seasons lack it (or, without that list, when Seerr
 * has no Jellyfin id); never requested (empty, 0, 1) and Deleted are requestable. A failed request list
 * answers false.
 */
function baseAnswer(c) {
  const regular = c.tv.seasons.filter(s => s.seasonNumber > 0 && s.episodeCount > 0);
  if (!regular.length || c.seerrFails) return false;
  const merged = {};
  const fold = ({ seasonNumber, status }) => { if (!merged[seasonNumber] || status > merged[seasonNumber]) merged[seasonNumber] = status; };
  for (const r of c.requests) if (r.type === 'tv' && r.media?.tmdbId === TMDB) (r.seasons || []).forEach(fold);
  (c.tv.mediaInfo.seasons || []).forEach(fold);
  const jellyfinId = c.tv.mediaInfo.jellyfinMediaId;
  const listed = jellyfinId && !c.jellyfinFails ? new Set(c.jellyfinSeasons) : null;
  return regular.some(({ seasonNumber }) => {
    let status = merged[seasonNumber] ?? 1;
    if (status === 5) status = (listed ? listed.has(seasonNumber) : !!jellyfinId) ? 5 : 7;
    return !status || status === 1 || status === 7;
  });
}

/**
 * Whether some request list leaves a season requestable even with Jellyfin having every season (by base's
 * rule): then only the list can tell, whatever Jellyfin says.
 */
function listDecidesWhateverJellyfinHas(c) {
  const numbers = c.tv.seasons.filter(s => s.seasonNumber > 0 && s.episodeCount > 0).map(s => s.seasonNumber);
  const lists = [[], ...[1, 2, 3, 4, 5].map(status => [tvRequest(Object.fromEntries(numbers.map(n => [n, status])))])];
  return lists.some(requests => baseAnswer({ ...c, requests, jellyfinSeasons: [0, ...numbers], jellyfinFails: false, seerrFails: false }));
}

/** Runs one case through the real check and compares it with base's answer. */
async function expectBaseAnswer(h, c, label) {
  Object.assign(h.srv, { requests: c.requests, jellyfinSeasons: c.jellyfinSeasons, seerrFails: c.seerrFails, jellyfinFails: c.jellyfinFails });
  const before = h.srv.calls.requests;
  const seasonsBefore = h.srv.calls.seasons;
  const answer = await h.check(c.tv);
  assert.equal(answer, baseAnswer(c), label);
  h.answers[answer]++;
  // Whenever the request list could change the answer, it is downloaded.
  if (!c.seerrFails && baseAnswer(c) !== baseAnswer({ ...c, requests: [] })) assert.equal(h.srv.calls.requests, before + 1, `${label}: list read`);
  // Jellyfin is asked at most twice (before and after the list), and only after it when the list decides
  // whatever Jellyfin has, as base did.
  const seasonReads = h.srv.calls.seasons - seasonsBefore;
  assert.ok(seasonReads <= (listDecidesWhateverJellyfinHas(c) ? 1 : 2), `${label}: ${seasonReads} Jellyfin reads`);
  h.seasonReads = (h.seasonReads || 0) + seasonReads;
  return h.srv.calls.requests - before;
}

test('every status combination for one season answers as before: requests, library status, Jellyfin seasons and failures', async t => {
  const h = setup(t);
  h.allowConsoleError(/Error checking unrequested seasons/);
  const MEDIA = ['absent', undefined, 0, 1, 2, 3, 4, 5, 6, 7];
  const REQUESTED = [[], [1], [2], [3], [4], [5], [2, 5], [5, 1], [undefined], [undefined, 3]];
  let cases = 0, skipped = 0;
  for (const media of MEDIA) for (const requested of REQUESTED) for (const jellyfinMediaId of [SERIES, null])
    for (const inJellyfin of [true, false]) for (const jellyfinFails of [false, true]) for (const seerrFails of [false, true]) {
      const c = {
        tv: show({ seasons: [1], media: media === 'absent' ? {} : { 1: media }, jellyfinMediaId }),
        requests: [...DECOYS, ...requested.map(status => tvRequest({ 1: status }))],
        jellyfinSeasons: inJellyfin ? [0, 1] : [0], jellyfinFails, seerrFails
      };
      cases++;
      if (!await expectBaseAnswer(h, c, JSON.stringify({ media: media ?? 'undefined', requested, jellyfinMediaId, inJellyfin, jellyfinFails, seerrFails }))) skipped++;
    }
  assert.deepEqual(h.srv.other, []);
  t.diagnostic(`${cases} cases (${h.answers.true} requestable), request list skipped in ${skipped}, ${h.seasonReads} Jellyfin reads`);
});

test('several seasons, requests and Jellyfin lists answer as before (seeded sample)', async t => {
  const h = setup(t);
  h.allowConsoleError(/Error checking unrequested seasons/);
  let seed = 22, skipped = 0;
  const rand = n => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const pick = list => list[rand(list.length)];
  const STATUSES = ['absent', undefined, 1, 2, 3, 4, 5, 5, 5, 6, 7];
  for (let i = 0; i < 400; i++) {
    const seasons = [1, 2, 3].slice(0, 1 + rand(3));
    const media = {};
    for (const n of [...seasons, 9]) { const status = pick(STATUSES); if (status !== 'absent') media[n] = status; }
    const requests = [...DECOYS];
    for (let r = rand(3); r > 0; r--) {
      const covered = {};
      for (const n of seasons) if (rand(2)) covered[n] = pick([undefined, 1, 2, 3, 4, 5]);
      requests.push(tvRequest(covered));
    }
    const c = {
      tv: show({ seasons, media, jellyfinMediaId: rand(5) ? SERIES : null }), requests,
      jellyfinSeasons: [0, ...seasons.filter(() => rand(4))], jellyfinFails: !rand(8), seerrFails: !rand(8)
    };
    if (!await expectBaseAnswer(h, c, `case ${i}: ${JSON.stringify({ seasons, media, requests: requests.slice(DECOYS.length), c: { ...c, tv: undefined, requests: undefined } })}`)) skipped++;
  }
  assert.deepEqual(h.srv.other, []);
  t.diagnostic(`400 cases (${h.answers.true} requestable), request list skipped in ${skipped}, ${h.seasonReads} Jellyfin reads`);
});

test('a show the library has in full: Jellyfin\'s seasons are read and the 500-request list is not', async t => {
  const h = setup(t);
  h.srv.requests = [...DECOYS, tvRequest({ 1: 5, 2: 5 })];
  assert.equal(await h.check(show()), false);
  assert.deepEqual(h.srv.calls, { requests: 0, seasons: 1 });
  // Seerr being down changes nothing, and logs nothing, when the list is not needed.
  h.srv.seerrFails = true;
  assert.equal(await h.check(show()), false);
  assert.deepEqual(h.srv.calls, { requests: 0, seasons: 2 });
});

test('nothing a request could say makes these requestable, so the list is not read: partly available, blocked and downloading seasons Jellyfin has', async t => {
  const h = setup(t);
  for (const media of [{ 1: 4, 2: 5 }, { 1: 3, 2: 2 }, { 1: 6, 2: 4 }]) {
    assert.equal(await h.check(show({ media })), false, JSON.stringify(media));
  }
  assert.deepEqual(h.srv.calls, { requests: 0, seasons: 3 });
  // Blocked seasons stay unrequestable whatever Jellyfin has: neither Jellyfin nor Seerr is asked.
  assert.equal(await h.check(show({ media: { 1: 6, 2: 6 } })), false);
  assert.deepEqual(h.srv.calls, { requests: 0, seasons: 3 });
  // Without Jellyfin's list (the lookup failed) any season could be missing, so the list is read. Jellyfin is
  // asked again after it and, failing again, Seerr's Jellyfin id still vouches for available seasons, as before.
  h.srv.jellyfinFails = true;
  assert.equal(await h.check(show()), false);
  assert.deepEqual(h.srv.calls, { requests: 1, seasons: 5 });
});

test('the list is still read whenever it could decide, and decides as before', async t => {
  const h = setup(t);
  h.allowConsoleError(/Error checking unrequested seasons/);
  const cases = [
    // A season Seerr has never seen requested: Request More, unless a request covers it.
    { media: { 1: 5 }, requests: [], answer: true },
    { media: { 1: 5 }, requests: [tvRequest({ 2: 2 })], answer: false },
    { media: { 1: 5, 2: 1 }, requests: [], answer: true },
    { media: { 1: 5, 2: 1 }, requests: [tvRequest({ 2: 1 })], answer: true },
    // Seerr calls a season available that Jellyfin lacks: requestable again.
    { media: { 1: 5, 2: 5 }, jellyfinSeasons: [0, 1], requests: [], answer: true },
    // Downloading and not in Jellyfin yet: a completed request would make it requestable; a pending one does not.
    { media: { 1: 5, 2: 3 }, jellyfinSeasons: [0, 1], requests: [tvRequest({ 2: 2 })], answer: false },
    { media: { 1: 5, 2: 3 }, jellyfinSeasons: [0, 1], requests: [tvRequest({ 2: 5 })], answer: true },
    // Seerr has no Jellyfin id for the show: available seasons count as deleted.
    { media: { 1: 5, 2: 5 }, jellyfinMediaId: null, requests: [], answer: true },
    // Seerr's list failing answers false, as before.
    { media: { 1: 5 }, requests: [], seerrFails: true, answer: false }
  ];
  for (const { media, requests, jellyfinSeasons = [0, 1, 2], jellyfinMediaId = SERIES, seerrFails = false, answer } of cases) {
    Object.assign(h.srv, { requests: [...DECOYS, ...requests], jellyfinSeasons, seerrFails });
    const before = h.srv.calls.requests;
    const label = JSON.stringify({ media, requests, jellyfinSeasons, jellyfinMediaId, seerrFails });
    assert.equal(await h.check(show({ media, jellyfinMediaId })), answer, label);
    assert.equal(h.srv.calls.requests, before + 1, `${label}: list read`);
  }
});

test('a check cancelled while Jellyfin\'s seasons load answers false and never asks Seerr', async t => {
  const h = setup(t);
  h.srv.hold = deferred();
  // Jellyfin lacks season 2, which Seerr calls available: had the lookup answered, the list would be read.
  h.srv.jellyfinSeasons = [0, 1];
  const controller = new h.window.AbortController();
  const answer = h.check(show(), controller.signal);
  await h.flush();
  assert.equal(h.srv.calls.seasons, 1);
  controller.abort();
  assert.equal(await answer, false);
  h.srv.hold.resolve();
  await h.flush();
  assert.deepEqual(h.srv.calls, { requests: 0, seasons: 1 });
  assert.deepEqual(h.srv.cancelled, { requests: 0, seasons: 1 });
});

test('details page, a series the library has in full: no Request More and no request list; another viewshow repeats nothing', async t => {
  const h = setup(t, { details: true });
  await h.flush();
  assert.equal(h.button(), null);
  assert.deepEqual(h.srv.calls, { requests: 0, seasons: 1 });
  await h.viewshow();
  assert.deepEqual(h.srv.calls, { requests: 0, seasons: 1 });
  assert.deepEqual(h.srv.other, []);
});

test('details page, a series with a season left to request: Request More beside the seasons, from one read of the request list', async t => {
  const h = setup(t, { details: true, tv: show({ seasons: [1, 2, 3], media: { 1: 5, 2: 5, 3: 1 } }) });
  await h.flush();
  assert.equal(h.button()?.textContent, 'downloadRequest More');
  // Season 3 is requestable whatever Jellyfin has, unless a request covers it: only the list can tell, and
  // with none covering it Jellyfin's seasons cannot change the answer, so they are not read.
  assert.deepEqual(h.srv.calls, { requests: 1, seasons: 0 });
  await h.viewshow();
  assert.equal(h.document.querySelectorAll('.je-series-request-more-btn').length, 1);
  assert.deepEqual(h.srv.calls, { requests: 1, seasons: 0 });
  // A season every request already covers: no button, as before.
  const covered = setup(t, { details: true, tv: show({ seasons: [1, 2, 3], media: { 1: 5, 2: 5, 3: 1 } }) });
  covered.srv.requests = [...DECOYS, tvRequest({ 3: 2 })];
  await covered.flush();
  assert.equal(covered.button(), null);
  // Only available seasons are left, so Jellyfin's seasons decide: read once the list is in, as before.
  assert.deepEqual(covered.srv.calls, { requests: 1, seasons: 1 });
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

test('More Info for a series the library has in full: the Available chip, no Request More and no request list', async t => {
  const h = setup(t);
  const actions = await moreInfoActions(h, show());
  assert.equal(actions.textContent, '');
  assert.equal(h.internal.state.currentModal.querySelector('[data-mount="je-status-chip"]').textContent, 'Available');
  assert.deepEqual(h.srv.calls, { requests: 0, seasons: 1 });
});

test('More Info for a series Jellyfin lost a season of: Request More, from the request list', async t => {
  const h = setup(t);
  h.srv.jellyfinSeasons = [0, 1];
  const actions = await moreInfoActions(h, show());
  assert.equal(actions.querySelector('.jellyseerr-request-button')?.textContent, 'downloadRequest More');
  // Jellyfin's seasons decide, so they are read again after the list.
  assert.deepEqual(h.srv.calls, { requests: 1, seasons: 2 });
});

test('when Jellyfin\'s seasons decide, they are read again after the request list, so a change while it loads counts', async t => {
  const h = setup(t);
  // Seerr calls both seasons available. Jellyfin lacks season 2 when first asked and has it again once the list is in.
  h.srv.jellyfinSeasons = [0, 1];
  h.srv.listHold = deferred();
  const back = h.check(show());
  await h.flush();
  assert.deepEqual(h.srv.calls, { requests: 1, seasons: 1 });
  h.srv.jellyfinSeasons = [0, 1, 2];
  h.srv.listHold.resolve();
  assert.equal(await back, false);
  assert.deepEqual(h.srv.calls, { requests: 1, seasons: 2 });

  // The other way round: the list is read for season 2, which a request covers, and Jellyfin loses season 1 meanwhile.
  // Season 2 is requestable whatever Jellyfin has unless a request covers it, so the list comes first and
  // Jellyfin is asked only once it is in, as before.
  h.srv.listHold = deferred();
  h.srv.requests = [...DECOYS, tvRequest({ 2: 2 })];
  const lost = h.check(show({ media: { 1: 5, 2: 1 } }));
  await h.flush();
  assert.deepEqual(h.srv.calls, { requests: 2, seasons: 2 });
  h.srv.jellyfinSeasons = [0, 2];
  h.srv.listHold.resolve();
  assert.equal(await lost, true);
  assert.deepEqual(h.srv.calls, { requests: 2, seasons: 3 });

  // A season no request covers decides on its own: Jellyfin is not asked at all.
  h.srv.listHold = null;
  h.srv.requests = [...DECOYS];
  assert.equal(await h.check(show({ media: { 1: 5, 2: 1 } })), true);
  assert.deepEqual(h.srv.calls, { requests: 3, seasons: 3 });

  // A first lookup that fails leaves the list to be read; the lookup after it answers, and decides.
  for (const [jellyfinSeasons, answer] of [[[0, 1, 2], false], [[0, 1], true]]) {
    h.srv.listHold = deferred();
    h.srv.jellyfinFails = true;
    const failedFirst = h.check(show());
    await h.flush();
    Object.assign(h.srv, { jellyfinFails: false, jellyfinSeasons });
    h.srv.listHold.resolve();
    assert.equal(await failedFirst, answer, JSON.stringify(jellyfinSeasons));
  }
  assert.deepEqual(h.srv.calls, { requests: 5, seasons: 7 });
});

test('More Info with 4K TV requests: a Jellyfin lookup that never answers no longer holds back the request list, so its failure still offers Request in 4K', async t => {
  const timers = heldTimers();
  const h = setup(t, { config: { JellyseerrEnable4KTvRequests: true }, globals: timers.globals });
  h.expectConsoleError(/Error checking unrequested seasons/);
  h.srv.hold = deferred();
  h.srv.seerrFails = true;
  const actions = await moreInfoActions(h, show());
  assert.equal(actions.textContent, '');
  assert.deepEqual(h.srv.calls, { requests: 0, seasons: 1 });
  assert.equal(timers.held.size, 1, 'the lookup\'s head start');
  timers.runAll();
  await h.flush();
  assert.deepEqual(h.srv.calls, { requests: 1, seasons: 1 });
  assert.equal(actions.textContent, 'downloadRequest in 4K');
  h.srv.hold.resolve();
  await h.flush();
  assert.equal(actions.textContent, 'downloadRequest in 4K');
  assert.deepEqual(h.srv.calls, { requests: 1, seasons: 1 });
});

test('a Jellyfin lookup past its head start: a working request list is read and Jellyfin asked again after it', async t => {
  const timers = heldTimers();
  const h = setup(t, { globals: timers.globals });
  h.srv.hold = deferred();
  h.srv.jellyfinSeasons = [0, 1];
  const answer = h.check(show());
  await h.flush();
  timers.runAll();
  await h.flush();
  assert.deepEqual(h.srv.calls, { requests: 1, seasons: 2 });
  h.srv.hold.resolve();
  // Season 2, which Seerr calls available, is missing from Jellyfin: as before.
  assert.equal(await answer, true);
  assert.deepEqual(h.srv.calls, { requests: 1, seasons: 2 });
});

test('More Info closed, or another account signing in, cancels its season check: no request list after Jellyfin\'s seasons, and one already loading is cancelled', async t => {
  for (const loading of ['Jellyfin\'s seasons', 'the request list']) for (const how of ['close', 'user switch']) {
    const label = `${how} while ${loading} load`;
    const userChange = new Map();
    const h = setup(t, { session: { onUserChange: (name, fn) => userChange.set(name, fn), getEpoch: () => 0, isCurrent: () => true,
      checkNow() {}, createLease: () => ({ throwIfStale() {} }) } });
    let tv, pending;
    if (loading === 'the request list') {
      // Season 2 has never been requested: the list is read first, and would show Request More.
      h.srv.listHold = deferred();
      tv = show({ media: { 1: 5, 2: 1 } });
      pending = { requests: 1, seasons: 0 };
    } else {
      // Jellyfin lacks season 2, which Seerr calls available: once its seasons answer, the list would be read.
      h.srv.hold = deferred();
      h.srv.jellyfinSeasons = [0, 1];
      tv = show();
      pending = { requests: 0, seasons: 1 };
    }
    const actions = await moreInfoActions(h, tv);
    assert.deepEqual(h.srv.calls, pending, label);
    if (how === 'close') h.JE.jellyseerrMoreInfo.close();
    else for (const reset of userChange.values()) reset();
    assert.deepEqual(h.srv.cancelled, pending, label);
    (h.srv.hold || h.srv.listHold).resolve();
    await h.flush();
    assert.deepEqual(h.srv.calls, pending, label);
    assert.equal(actions.textContent, '', label);
  }
});

test('More Info rendering its actions on a closing modal starts its season check cancelled: nothing is read', async t => {
  const h = setup(t);
  // Season 2 has never been requested: on an open modal the list is read and Request More shown.
  const actions = await moreInfoActions(h, show({ media: { 1: 5, 2: 1 } }), { closing: true });
  assert.deepEqual(h.srv.calls, { requests: 0, seasons: 0 });
  assert.equal(actions.textContent, '');
  assert.deepEqual(h.srv.other, []);
});

test('More Info rendering its actions again cancels the earlier season check: one request list and one Request More', async t => {
  const h = setup(t);
  h.srv.hold = deferred();
  // Jellyfin lacks season 2, which Seerr calls available: each check reads Jellyfin's seasons first.
  h.srv.jellyfinSeasons = [0, 1];
  const tv = show();
  const actions = await moreInfoActions(h, tv);
  h.internal.renderActions(tv, 'tv');
  await h.flush();
  assert.deepEqual(h.srv.calls, { requests: 0, seasons: 2 });
  assert.deepEqual(h.srv.cancelled, { requests: 0, seasons: 1 });
  h.srv.hold.resolve();
  await h.flush();
  // The second check reads the list, then Jellyfin's seasons again because they decide.
  assert.deepEqual(h.srv.calls, { requests: 1, seasons: 3 });
  assert.deepEqual([...actions.querySelectorAll('.jellyseerr-request-button')].map(b => b.textContent), ['downloadRequest More']);
});

test('the button on the page comes when Seerr answers for its requests again; More Info takes a list it could not read for "nothing left", as before', async t => {
  const h = setup(t, { details: true, tv: show({ media: {}, status: 1 }) });
  h.allowConsoleError(/Error checking unrequested seasons|Error rendering button/);
  h.srv.seerrFails = true;
  await h.viewshow();
  assert.equal(h.button(), null);
  assert.equal(await h.check(show({ media: {}, status: 1 })), false);
  h.srv.seerrFails = false;
  await advance(5100);
  await h.flush();
  assert.ok(h.button());
});

test('the button on the page comes when Jellyfin answers for its seasons again; More Info takes them for unknown, as before', async t => {
  const h = setup(t, { details: true });
  h.expectConsoleError(/Error rendering button/);
  // Seerr calls every season available, and season 2 is gone from the library.
  Object.assign(h.srv, { requests: [], jellyfinSeasons: [0, 1], jellyfinFails: true });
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
  Object.assign(h.srv, { requests: [], jellyfinSeasons: [0, 1], jellyfinFails: 403 });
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

test('More Info: Request More comes when Seerr answers for its requests again, or when Jellyfin answers for its seasons again', async t => {
  const h = setup(t, { tv: show({ media: { 1: 5, 2: 1 }, status: 4 }) });
  h.expectConsoleError(/Error checking unrequested seasons/);
  h.srv.seerrFails = true;
  const actions = await openMoreInfo(h);
  assert.equal(actions.querySelector('.jellyseerr-request-button'), null);
  assert.equal(h.srv.calls.requests, 1);
  await advance(4900);
  await h.flush();
  assert.equal(h.srv.calls.requests, 1, 'not before its time');
  h.srv.seerrFails = false;
  await advance(200);
  await h.flush();
  assert.equal(actions.querySelector('.jellyseerr-request-button')?.textContent, 'downloadRequest More');
  await advance(600_000);
  await h.flush();
  assert.equal(h.srv.calls.requests, 2, 'nothing more is asked');
  assert.equal(actions.querySelectorAll('.jellyseerr-request-button').length, 1);

  // Jellyfin's seasons failing when they decide: Seerr calls every season available, and season 2 is gone from the library.
  const jf = setup(t, { tv: show() });
  jf.expectConsoleError(/Error checking unrequested seasons/);
  Object.assign(jf.srv, { requests: [], jellyfinSeasons: [0, 1], jellyfinFails: true });
  const jfActions = await openMoreInfo(jf);
  assert.equal(jfActions.querySelector('.jellyseerr-request-button'), null);
  jf.srv.jellyfinFails = false;
  await advance(5100);
  await jf.flush();
  assert.equal(jfActions.querySelector('.jellyseerr-request-button')?.textContent, 'downloadRequest More');
});

test('More Info: Request More asks at most three times (5s, 30s, 2m) and does not ask again on a refusal or when nothing is left', async t => {
  const tv = show({ media: { 1: 5, 2: 1 }, status: 4 });
  const away = setup(t, { tv });
  away.expectConsoleError(/Error checking unrequested seasons/);
  away.srv.seerrFails = true;
  const awayActions = await openMoreInfo(away);
  assert.equal(away.srv.calls.requests, 1);
  await advance(5100);
  await away.flush();
  assert.equal(away.srv.calls.requests, 2, 'first retry after 5s');
  await advance(29_000);
  await away.flush();
  assert.equal(away.srv.calls.requests, 2, 'second retry waits 30s');
  await advance(1100);
  await away.flush();
  assert.equal(away.srv.calls.requests, 3, 'second retry after 30s');
  await advance(119_000);
  await away.flush();
  assert.equal(away.srv.calls.requests, 3, 'third retry waits 2m');
  await advance(1100);
  await away.flush();
  assert.equal(away.srv.calls.requests, 4, 'third retry after 2m');
  await advance(600_000);
  await away.flush();
  assert.equal(away.srv.calls.requests, 4, 'stops after the third retry');
  assert.equal(awayActions.querySelector('.jellyseerr-request-button'), null);

  // Refusal from Seerr is an answer: not asked again.
  const refused = setup(t, { tv });
  refused.expectConsoleError(/Error checking unrequested seasons/);
  refused.srv.seerrFails = 403;
  const refusedActions = await openMoreInfo(refused);
  assert.equal(refused.srv.calls.requests, 1);
  refused.srv.seerrFails = false;
  await advance(200_000);
  await refused.flush();
  assert.deepEqual([refused.srv.calls.requests, refusedActions.querySelector('.jellyseerr-request-button')], [1, null]);

  // Refusal from Jellyfin is an answer: not asked again.
  const jfRefused = setup(t, { tv: show() });
  Object.assign(jfRefused.srv, { requests: [], jellyfinSeasons: [0, 1], jellyfinFails: 403 });
  const jfRefusedActions = await openMoreInfo(jfRefused);
  const { seasons } = jfRefused.srv.calls;
  assert.ok(seasons > 0);
  jfRefused.srv.jellyfinFails = false;
  await advance(200_000);
  await jfRefused.flush();
  assert.deepEqual([jfRefused.srv.calls.seasons, jfRefusedActions.querySelector('.jellyseerr-request-button')], [seasons, null]);

  // Seerr comes back and says nothing is left: no button and no further retries.
  const noneLeft = setup(t, { tv });
  noneLeft.expectConsoleError(/Error checking unrequested seasons/);
  noneLeft.srv.seerrFails = true;
  noneLeft.srv.requests = [...DECOYS, tvRequest({ 2: 2 })];
  const noneActions = await openMoreInfo(noneLeft);
  noneLeft.srv.seerrFails = false;
  await advance(5100);
  await noneLeft.flush();
  assert.equal(noneLeft.srv.calls.requests, 2);
  assert.equal(noneActions.querySelector('.jellyseerr-request-button'), null);
  await advance(600_000);
  await noneLeft.flush();
  assert.equal(noneLeft.srv.calls.requests, 2);
});

test('More Info: stops asking for Request More when the window closes, another person signs in, or actions are redrawn', async t => {
  const tv = show({ media: { 1: 5, 2: 1 }, status: 4 });
  for (const how of ['close', 'user switch', 'silent user switch', 'redraw', 'request in flight']) {
    const userChange = new Map();
    const h = setup(t, {
      tv,
      session: { onUserChange: (name, fn) => userChange.set(name, fn), getEpoch: () => 0, isCurrent: () => true,
        checkNow() {}, createLease: () => ({ throwIfStale() {} }) }
    });
    h.expectConsoleError(/Error checking unrequested seasons/);
    h.srv.seerrFails = true;
    const actions = await openMoreInfo(h);
    // First retry runs while the window is open; the second (30s) is armed next.
    await advance(5100);
    await h.flush();
    assert.equal(h.srv.calls.requests, 2, `${how}: first retry ran while open`);
    h.srv.seerrFails = false;
    if (how === 'close') h.JE.jellyseerrMoreInfo.close();
    else if (how === 'user switch') for (const reset of userChange.values()) reset();
    else if (how === 'silent user switch') h.window.ApiClient.getCurrentUserId = () => 'user-b';
    else if (how === 'redraw') {
      h.internal.renderActions(tv, 'tv');
      await h.flush();
    } else if (how === 'request in flight') {
      h.document.dispatchEvent(new h.window.CustomEvent('jellyseerr-media-asked', { detail: { mediaType: 'tv', tmdbId: String(TMDB), is4k: false, step: 'asked' } }));
    }
    await advance(600_000);
    await h.flush();
    if (how === 'redraw') {
      assert.equal(h.srv.calls.requests, 3, 'redraw checked once and cancelled the earlier timer');
      assert.equal(actions.querySelectorAll('.jellyseerr-request-button').length, 1);
    } else {
      assert.equal(h.srv.calls.requests, 2, `${how}: no further request after stopping`);
      assert.equal(actions.querySelector('.jellyseerr-request-button'), null, `${how}: no button added`);
    }
  }
});

test('More Info with 4K TV requests: Request in 4K stays offered while Seerr is away, and becomes Request More once Seerr answers', async t => {
  const tv = show({ media: { 1: 5, 2: 1 }, status: 4 });
  const h = setup(t, { tv, config: { JellyseerrEnable4KTvRequests: true } });
  h.expectConsoleError(/Error checking unrequested seasons/);
  h.srv.seerrFails = true;
  const actions = await openMoreInfo(h);
  assert.deepEqual([...actions.querySelectorAll('.jellyseerr-request-button')].map(b => b.textContent), ['downloadRequest in 4K']);
  // Still away at 5s: Request in 4K is not duplicated.
  await advance(5100);
  await h.flush();
  assert.equal(h.srv.calls.requests, 2);
  assert.deepEqual([...actions.querySelectorAll('.jellyseerr-request-button')].map(b => b.textContent), ['downloadRequest in 4K']);
  // Focus on Request in 4K moves to Request More when it replaces it.
  actions.querySelector('button').focus();
  h.srv.seerrFails = false;
  await advance(30_100);
  await h.flush();
  assert.equal(h.srv.calls.requests, 3);
  assert.deepEqual([...actions.querySelectorAll('.jellyseerr-request-button')].map(b => b.textContent), ['downloadRequest More']);
  assert.ok(actions.querySelector('.jellyseerr-split-arrow'));
  assert.equal(h.document.activeElement, actions.querySelector('button'));

  // When Seerr answers that nothing is left, Request in 4K stays once.
  const none = setup(t, { tv, config: { JellyseerrEnable4KTvRequests: true } });
  none.expectConsoleError(/Error checking unrequested seasons/);
  none.srv.seerrFails = true;
  none.srv.requests = [...DECOYS, tvRequest({ 2: 2 })];
  const noneActions = await openMoreInfo(none);
  none.srv.seerrFails = false;
  await advance(5100);
  await none.flush();
  assert.equal(none.srv.calls.requests, 2);
  assert.deepEqual([...noneActions.querySelectorAll('.jellyseerr-request-button')].map(b => b.textContent), ['downloadRequest in 4K']);
});
