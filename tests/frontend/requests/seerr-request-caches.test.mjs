// What a request makes stale: every kept answer that carries a title's request state, over the real core cache, Seerr API
// and discovery reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createHarness, deferred, jsonResponse, plain } from '../helpers/harness.mjs';
import { until } from '../helpers/runtime/clock.mjs';

const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve)); };

/** The addresses the discovery sections and the Recommendations page read from Seerr, as their sources write them. */
function managedPaths() {
  const paths = new Set();
  for (const folder of ['discovery', 'recommendations']) {
    const base = new URL(`../../../client/src/features/seerr/${folder}/`, import.meta.url);
    for (const file of readdirSync(base).filter(name => name.endsWith('.ts'))) {
      // Interpolations hold quotes of their own (`${isMovie ? 'movies' : 'tv'}`): they become an id first.
      const source = readFileSync(new URL(file, base), 'utf8').replace(/\$\{[^{}]*\}/g, '7');
      for (const [, path] of source.matchAll(/['"`](\/JellyfinEnhanced\/jellyseerr\/[^'"`]*)['"`]/g)) paths.add(path);
    }
  }
  // The filter panel's lists (services, languages): the same whatever is requested.
  return [...paths].filter(path => path !== '/JellyfinEnhanced/jellyseerr/filters');
}

/** `answer`: Seerr's to a request; `list`: its to a read, by address (null: an empty one). */
function setup(t, answer, list = async () => null, { html = '', url = 'http://jellyfin.test/web/index.html#!/home', config = {} } = {}) {
  const sent = [], events = [];
  const h = createHarness({ html, url, JE: { pluginConfig: config, t: key => key, helpers: { trackUsage() {} } },
    fetch: async (url, options) => {
      const path = String(url).replace('http://jellyfin.test', '');
      sent.push([options.method, path]);
      return options.method === 'POST' ? answer() : await list(path) ?? jsonResponse({ id: 42, results: [], mediaInfo: { id: 1 }, movie: {}, tv: {} });
    } });
  t.after(() => h.close());
  for (const file of ['core/navigation.js', 'core/session.js', 'core/api-client.js', 'jellyseerr/seerr-status.js', 'jellyseerr/request-manager.js', 'jellyseerr/api.js',
    'jellyseerr/discovery/discovery-entry.js']) h.load(file);
  Object.assign(h.JE.core.api.manager.CONFIG.retry, { baseDelayMs: 0, jitterFactor: 0 });
  h.document.addEventListener('jellyseerr-media-requested', event => events.push(event.type));
  const reads = path => sent.filter(([method, address]) => method === 'GET' && address === path).length;
  return { ...h, events, reads, posts: () => sent.filter(([method]) => method === 'POST').map(([, path]) => path) };
}

const OUTCOMES = {
  acknowledged: [() => jsonResponse({ id: 7 }), 1],
  'of unknown outcome (the proxy says so)': [() => jsonResponse({ requestOutcome: 'unknown' }, 502), 0],
  'of unknown outcome (the connection was lost)': [() => { throw new TypeError('network'); }, 0]
};
for (const [name, [answer, events]] of Object.entries(OUTCOMES)) test(`a request ${name} makes every feed, person, title and quota be read again`, async t => {
  const h = setup(t, answer);
  const paths = managedPaths();
  assert.ok(paths.length >= 12 && paths.some(path => path.includes('/person/')) && paths.some(path => path.includes('/discover/')), paths.join());
  const warm = async () => {
    for (const path of paths) for (const prefix of ['genre', 'person', 'recommendations']) await h.JE.discoveryEntry.fetchWithManagedRequest(`${path}?page=1&for=${prefix}`, prefix);
    await h.JE.jellyseerrAPI.fetchMovieDetails(42);
    await h.JE.core.api.fetch('http://jellyfin.test/JellyfinEnhanced/jellyseerr/quota', { cacheKey: 'jellyseerr:/quota' });
  };
  const addresses = [...paths.flatMap(path => ['genre', 'person', 'recommendations'].map(prefix => `${path}?page=1&for=${prefix}`)),
    '/JellyfinEnhanced/jellyseerr/movie/42', '/JellyfinEnhanced/jellyseerr/quota'];
  await warm(); await warm();
  assert.deepEqual(addresses.filter(path => h.reads(path) !== 1), [], 'each is kept until the request');
  const request = h.JE.jellyseerrAPI.requestMedia(42, 'movie');
  if (events) await request; else await assert.rejects(request);
  await settle();
  await warm();
  assert.deepEqual(addresses.filter(path => h.reads(path) !== 2), [], 'each is read again after it');
  assert.deepEqual(h.posts(), ['/JellyfinEnhanced/jellyseerr/request'], 'sent once');
  assert.equal(h.events.length, events, 'only an acknowledged request is announced');
});

const SEERR = '/JellyfinEnhanced/jellyseerr';
for (const [list, path, read, titlesOf, title] of [
  ['a row of Recommendations or the titles of a genre, studio or tag', '/discover/trending?page=1', h => h.JE.discoveryEntry.fetchWithManagedRequest(`${SEERR}/discover/trending?page=1`, 'recommendations'), answer => answer.results, { mediaType: 'movie' }],
  ['the similar titles on a film\'s page', '/movie/7/similar?page=1', h => h.JE.jellyseerrAPI.fetchSimilarMovies(7), answer => answer.results, { mediaType: 'movie' }],
  ['what a collection lacks', '/collection/9', h => h.JE.jellyseerrAPI.fetchCollectionDetails(9), answer => answer.parts, {}],
  ['an actor\'s cast', '/person/7/combined_credits', h => h.JE.discoveryEntry.fetchWithManagedRequest(`${SEERR}/person/7/combined_credits`, 'person'), answer => answer.cast, { mediaType: 'movie' }],
  ['an actor\'s crew', '/person/7/combined_credits', h => h.JE.discoveryEntry.fetchWithManagedRequest(`${SEERR}/person/7/combined_credits`, 'person'), answer => answer.crew, { mediaType: 'movie' }],
]) test(`a film requested while ${list} was on its way is not offered again in it`, async t => {
  // Seerr gave the list before it had the request; the answer comes after it.
  const film = id => ({ id, title: `Film ${id}`, ...title }), entries = [film(42), film(43), { id: 42, mediaType: 'tv', name: 'A show' }];
  const all = { id: 9, page: 1, totalPages: 1, totalResults: 3, results: entries, cast: entries, crew: entries, parts: [film(42), film(43)] };
  const late = deferred(), h = setup(t, () => jsonResponse({ id: 7, status: 2 }), async address => (address === SEERR + path ? late.promise.then(() => jsonResponse(all)) : null));
  const asked = read(h);
  await settle();
  await h.JE.jellyseerrAPI.requestMedia(42, 'movie');
  late.resolve();
  const titles = plain(titlesOf(await asked));
  assert.deepEqual(titles.map(({ id, mediaType, mediaInfo }) => [id, mediaType ?? 'movie', mediaInfo?.status]), [[42, 'movie', 3], [43, 'movie', undefined], ...(titles.length > 2 ? [[42, 'tv', undefined]] : [])]);
  // The next page that shows the list has what Seerr says now.
  await read(h);
  assert.equal(h.reads(SEERR + path), 2);
});

test("a film requested after Trending's first page came under a filter is not offered again in it", async t => {
  const page2 = deferred();
  const routes = {
    [`${SEERR}/discover/trending?page=1`]: () => jsonResponse({ results: [{ id: 42, mediaType: 'movie', title: 'Film 42', voteAverage: 8 }, { id: 42, mediaType: 'tv', name: 'A show', voteAverage: 8 }], totalPages: 2 }),
    [`${SEERR}/discover/trending?page=2`]: () => page2.promise.then(() => jsonResponse({ results: [{ id: 43, mediaType: 'movie', title: 'Film 43', voteAverage: 8 }], totalPages: 2 })),
    [`${SEERR}/discover/genreslider/movie`]: () => jsonResponse([]),
    [`${SEERR}/discover/genreslider/tv`]: () => jsonResponse([]),
  };
  const h = setup(t, () => jsonResponse({ id: 7, status: 2 }), async path => routes[path]?.() ?? null, {
    html: '<div class="mainAnimatedPages"></div>',
    url: 'http://jellyfin.test/web/index.html#/recommendations#jeScore=7..',
    config: { RecommendationsPageEnabled: true }
  });
  h.JE.escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  h.JE.jellyseerrUI = {
    createJellyseerrCard(item) {
      const card = h.document.createElement('div');
      card.className = 'card';
      Object.assign(card.dataset, { id: String(item.id), mediaType: String(item.mediaType ?? ''), status: String(item.mediaInfo?.status ?? '') });
      return card;
    },
    releasePosters() {}
  };
  for (const file of ['core/lifecycle.js', 'core/dom-observer.js', 'core/ui-kit.js', 'enhanced/helpers.js', 'jellyseerr/seamless-scroll.js',
    'jellyseerr/discovery/discovery-filter-utils.js', ...['styles', 'catalog', 'data', 'render', 'page', 'category', 'init'].map(name => `jellyseerr/recommendations/recommendations-${name}.js`)]) h.load(file);
  await until(() => h.reads(`${SEERR}/discover/trending?page=2`) === 1, 'Trending page 2 asked');
  await h.JE.jellyseerrAPI.requestMedia(42, 'movie');
  page2.resolve();
  const trending = await until(() => [...h.document.querySelectorAll('#je-recommendations-page .je-recommendations-section')]
    .find(section => section.querySelector('h2')?.textContent === 'recommendations_trending'), 'Trending row');
  assert.deepEqual([...trending.querySelectorAll('.card')].map(({ dataset }) => [Number(dataset.id), dataset.mediaType, dataset.status ? Number(dataset.status) : undefined]),
    [[42, 'movie', 3], [42, 'tv', undefined], [43, 'movie', undefined]]);
});

test('a refused request keeps what was read', async t => {
  const h = setup(t, () => jsonResponse({ message: 'quota' }, 403));
  const feed = '/JellyfinEnhanced/jellyseerr/discover/trending?page=1';
  await h.JE.discoveryEntry.fetchWithManagedRequest(feed, 'recommendations');
  await assert.rejects(h.JE.jellyseerrAPI.requestMedia(42, 'movie'));
  await h.JE.discoveryEntry.fetchWithManagedRequest(feed, 'recommendations');
  assert.equal(h.reads(feed), 1);
});

const LIST_HTML = '<div class="page libraryPage" id="list"><div class="verticalSection"><div class="itemsContainer"><div class="card" data-id="host"></div></div></div></div>';
const DETAIL_HTML = '<div class="page itemDetailPage" id="detail"><div class="detailPageSecondaryContainer"></div></div>';
const RECO_HTML = '<div class="mainAnimatedPages"><div class="page mainAnimatedPage" id="indexPage"></div></div>';

/**
 * A real Seerr list (category page, genre discovery or actor's page) with real cards, real infinite scroll and the real
 * movie request window. `onPost` answers POST /request with `(body, user)` (default: approved); `routes` answers GETs.
 */
function realList(t, { html, url, config = {}, routes = {}, items = {}, onPost = () => jsonResponse({ id: 7, status: 2 }), scripts = [] }) {
  const who = { user: 'user-a', server: 'server-a' };
  const sent = [];
  let sentinelTop = 5000;
  const table = {
    [`${SEERR}/user-status`]: () => jsonResponse({ active: true, userFound: true }),
    [`${SEERR}/radarr`]: () => jsonResponse([{ id: 1, name: 'Radarr', isDefault: true, is4k: false, activeProfileId: 1, activeDirectory: '/movies' }]),
    [`${SEERR}/radarr/1`]: () => jsonResponse({ server: { id: 1, activeProfileId: 1, activeDirectory: '/movies' }, profiles: [{ id: 1, name: 'HD' }], rootFolders: [{ id: 1, path: '/movies' }], tags: [] }),
    [`${SEERR}/quota`]: () => jsonResponse({}),
    [`${SEERR}/overrideRule`]: () => jsonResponse([]),
    [`${SEERR}/discover/genreslider/movie`]: () => jsonResponse([]),
    [`${SEERR}/discover/genreslider/tv`]: () => jsonResponse([]),
    ...routes,
  };
  const h = createHarness({
    html, url,
    JE: { pluginConfig: { JellyseerrEnabled: true, ...config }, t: key => key, toast() {}, helpers: { trackUsage() {}, isAdmin: () => false }, cdn: { url: () => '', selfhst: file => `/cdn/${file}` } },
    apiClient: {
      getCurrentUserId: () => who.user, serverId: () => who.server, accessToken: () => `token-${who.user}`,
      getItem: async (_user, id) => items[id] ?? { Id: id, Type: 'Other' }
    },
    globals: {
      IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
      ResizeObserver: class { observe() {} disconnect() {} },
      Image: class {},
    },
    fetch: async (address, options = {}) => {
      const path = String(address).replace('http://jellyfin.test', '');
      const method = options.method || 'GET';
      const body = options.body ? JSON.parse(options.body) : undefined;
      sent.push({ method, path, body, user: who.user });
      if (method === 'POST' && path === `${SEERR}/request`) return onPost(body, who.user);
      const handler = table[path];
      if (!handler) return jsonResponse({ id: 1, results: [] });
      return typeof handler === 'function' ? await handler(who.user) : handler;
    },
  });
  t.after(() => h.close());
  h.window.scrollTo = () => {};
  const proto = h.window.HTMLElement.prototype;
  proto.getClientRects = function () { return this.closest('.hide') ? [] : [{ width: 100, height: 100 }]; };
  proto.getBoundingClientRect = function () {
    if (this.classList.contains('je-scroll-sentinel')) return { top: sentinelTop, bottom: sentinelTop + 1, left: 0, right: 800, width: 800, height: 1, x: 0, y: sentinelTop };
    return { top: 0, bottom: 250, left: 0, right: 180, width: 180, height: 250, x: 0, y: 0 };
  };
  for (const file of [
    'core/navigation.js', 'core/session.js', 'core/lifecycle.js', 'core/dom-observer.js', 'core/ui-kit.js', 'core/api-client.js', 'enhanced/helpers.js',
    'jellyseerr/seerr-status.js', 'jellyseerr/request-manager.js', 'jellyseerr/api.js',
    'jellyseerr/ui/ui-icons.js', 'jellyseerr/ui/ui-quota.js', 'jellyseerr/ui/ui-badges.js', 'jellyseerr/ui/ui-cards.js', 'jellyseerr/ui/ui-buttons.js', 'jellyseerr/ui/ui-results.js',
    'jellyseerr/modal.js', 'jellyseerr/ui/ui-request-modals.js',
    'jellyseerr/seamless-scroll.js', 'jellyseerr/discovery/discovery-entry.js', 'jellyseerr/discovery/discovery-filter-utils.js', 'jellyseerr/discovery/discovery-base.js',
    ...scripts,
  ]) h.load(file);
  Object.assign(h.JE.core.api.manager.CONFIG.retry, { baseDelayMs: 0, jitterFactor: 0, maxAttempts: 1 });
  const reads = path => sent.filter(call => call.method === 'GET' && call.path === path).length;
  const posts = () => sent.filter(call => call.method === 'POST' && call.path === `${SEERR}/request`);
  /** Opens the real movie request window, presses Request and waits for the request to settle (unless `wait` is false). */
  async function requestInWindow(id, { wait = true } = {}) {
    const before = posts().length;
    await h.JE.jellyseerrUI.showMovieRequestModal(id, `Film ${id}`, { id, mediaType: 'movie', title: `Film ${id}` });
    h.document.querySelector('.jellyseerr-season-modal:not([aria-hidden="true"]) .jellyseerr-modal-button-primary').click();
    await until(() => posts().length > before, `request for film ${id} sent`);
    if (wait) await until(() => h.JE.core.answerFirst.unconfirmed(`seerr:movie:${id}:hd`) === undefined, `request for film ${id} settled`);
  }
  /** Scrolls the list into the buffer so the real scroll engine loads more. */
  function scrollForMore() {
    sentinelTop = 500;
    h.window.dispatchEvent(new h.window.Event('scroll'));
  }
  function pushSentinelDown() { sentinelTop = 5000; }
  /** Opens a real card's overview and reports whether its badge and request button show it as requested. */
  function cardRequested(root, id, mediaType = 'movie') {
    const link = root.querySelector(`.jellyseerr-card [data-tmdb-id="${id}"][data-media-type="${mediaType}"]`);
    assert.ok(link, `card ${mediaType} ${id} is drawn`);
    const card = link.closest('.jellyseerr-card');
    const badge = card.querySelector('.jellyseerr-status-badge');
    const marked = !!badge && badge.style.display !== 'none' && (badge.classList.contains('status-requested') || badge.classList.contains('status-pending'));
    card.querySelector('.cardScalable').dispatchEvent(new h.window.MouseEvent('mouseover', { bubbles: true, relatedTarget: h.document.body }));
    const button = card.querySelector('.jellyseerr-request-button');
    assert.ok(button, `request button for ${mediaType} ${id}`);
    return { marked, disabled: button.disabled };
  }
  function switchUser(user, server = who.server) {
    who.user = user;
    who.server = server;
    h.JE.session.checkNow('test');
  }
  return { ...h, who, sent, reads, posts, requestInWindow, scrollForMore, pushSentinelDown, cardRequested, switchUser };
}

const movie = id => ({ id, mediaType: 'movie', title: `Film ${id}` });
const show = id => ({ id, mediaType: 'tv', name: `Show ${id}` });

test('View all of a category: a film from an earlier page requested while another page is still loading is not offered again', async t => {
  const page3 = deferred();
  const h = realList(t, {
    html: RECO_HTML,
    url: 'http://jellyfin.test/web/index.html#/recommendations',
    config: { RecommendationsPageEnabled: true },
    scripts: ['styles', 'catalog', 'data', 'render', 'page', 'category', 'init'].map(name => `jellyseerr/recommendations/recommendations-${name}.js`),
    onPost: body => body.mediaId === 43 ? jsonResponse({ message: 'quota' }, 403) : jsonResponse({ id: 7, status: 2 }),
    routes: {
      [`${SEERR}/discover/trending?page=1`]: () => jsonResponse({ results: [movie(1)], totalPages: 3 }),
      [`${SEERR}/discover/trending?page=2`]: () => jsonResponse({ results: [movie(42), show(42), movie(43)], totalPages: 3 }),
      [`${SEERR}/discover/trending?page=3`]: () => page3.promise.then(() => jsonResponse({ results: [movie(44)], totalPages: 3 })),
    },
  });
  const viewAll = await until(() => [...h.document.querySelectorAll('#je-recommendations-page .je-recommendations-section')]
    .find(section => section.querySelector('h2')?.textContent === 'recommendations_trending')?.querySelector('a.more'), 'Trending View all');
  viewAll.click();
  const container = await until(() => {
    const el = h.document.querySelector('#je-recommendations-category-container');
    return el?.querySelector('.jellyseerr-card [data-tmdb-id="1"]') ? el : null;
  }, 'category page 1');
  h.scrollForMore();
  await until(() => h.reads(`${SEERR}/discover/trending?page=2`) === 1 && h.reads(`${SEERR}/discover/trending?page=3`) === 1, 'pages 2 and 3 asked');
  await settle();
  await h.requestInWindow(42);
  await h.requestInWindow(43);
  h.pushSentinelDown();
  page3.resolve();
  await until(() => container.querySelector('.jellyseerr-card [data-tmdb-id="44"]'), 'pages 2 and 3 drawn');
  assert.deepEqual(h.cardRequested(container, 42, 'movie'), { marked: true, disabled: true });
  assert.deepEqual(h.cardRequested(container, 42, 'tv'), { marked: false, disabled: false });
  assert.deepEqual(h.cardRequested(container, 43, 'movie'), { marked: false, disabled: false });
  assert.deepEqual(h.cardRequested(container, 44, 'movie'), { marked: false, disabled: false });
});

test('a genre list: a film from an earlier page requested while another page is still loading is not offered again', async t => {
  const moviePage3 = deferred();
  const h = realList(t, {
    html: LIST_HTML,
    url: 'http://jellyfin.test/web/index.html#/list?genreId=g1',
    scripts: ['jellyseerr/discovery/genre-discovery.js'],
    onPost: body => body.mediaId === 43 ? jsonResponse({ message: 'quota' }, 403) : jsonResponse({ id: 7, status: 2 }),
    routes: {
      '/JellyfinEnhanced/genre/g1': () => jsonResponse({ id: 'g1', name: 'Comedy', type: 'Genre' }),
      '/JellyfinEnhanced/tmdb/genres/tv': () => jsonResponse([{ id: 35, name: 'Comedy' }]),
      '/JellyfinEnhanced/tmdb/genres/movie': () => jsonResponse([{ id: 36, name: 'Comedy' }]),
      [`${SEERR}/discover/tv/genre/35?page=1`]: () => jsonResponse({ results: [show(1)], totalPages: 3 }),
      [`${SEERR}/discover/movies/genre/36?page=1`]: () => jsonResponse({ results: [movie(11)], totalPages: 3 }),
      [`${SEERR}/discover/tv/genre/35?page=2`]: () => jsonResponse({ results: [show(42)], totalPages: 3 }),
      [`${SEERR}/discover/tv/genre/35?page=3`]: () => jsonResponse({ results: [show(45)], totalPages: 3 }),
      [`${SEERR}/discover/movies/genre/36?page=2`]: () => jsonResponse({ results: [movie(42), movie(43)], totalPages: 3 }),
      [`${SEERR}/discover/movies/genre/36?page=3`]: () => moviePage3.promise.then(() => jsonResponse({ results: [movie(44)], totalPages: 3 })),
    },
  });
  const container = await until(() => {
    const el = h.document.querySelector('.jellyseerr-genre-discovery-section .itemsContainer');
    return el?.querySelector('.jellyseerr-card [data-tmdb-id="11"]') ? el : null;
  }, 'genre page 1');
  h.scrollForMore();
  await until(() => h.reads(`${SEERR}/discover/movies/genre/36?page=2`) === 1 && h.reads(`${SEERR}/discover/movies/genre/36?page=3`) === 1, 'movie pages 2 and 3 asked');
  await settle();
  await h.requestInWindow(42);
  await h.requestInWindow(43);
  h.pushSentinelDown();
  moviePage3.resolve();
  await until(() => container.querySelector('.jellyseerr-card [data-tmdb-id="44"]'), 'pages 2 and 3 drawn');
  assert.deepEqual(h.cardRequested(container, 42, 'movie'), { marked: true, disabled: true });
  assert.deepEqual(h.cardRequested(container, 42, 'tv'), { marked: false, disabled: false });
  assert.deepEqual(h.cardRequested(container, 43, 'movie'), { marked: false, disabled: false });
  assert.deepEqual(h.cardRequested(container, 44, 'movie'), { marked: false, disabled: false });
});

test("an actor's list of more than 40 titles: a film further down requested meanwhile is not offered again when scrolled to", async t => {
  const cast = [
    ...Array.from({ length: 20 }, (_, i) => show(1001 + i)),
    ...Array.from({ length: 20 }, (_, i) => movie(2001 + i)),
    show(42), movie(42), movie(43), movie(44),
  ];
  const h = realList(t, {
    html: DETAIL_HTML,
    url: 'http://jellyfin.test/web/index.html#/details?id=p1',
    items: { p1: { Id: 'p1', Type: 'Person' } },
    scripts: ['jellyseerr/discovery/person-discovery.js'],
    onPost: body => body.mediaId === 43 ? jsonResponse({ message: 'quota' }, 403) : jsonResponse({ id: 7, status: 2 }),
    routes: {
      '/JellyfinEnhanced/person/p1': () => jsonResponse({ name: 'Ann', tmdbId: '7' }),
      [`${SEERR}/person/7/combined_credits`]: () => jsonResponse({ cast, crew: [] }),
    },
  });
  const container = await until(() => {
    const el = h.document.querySelector('.jellyseerr-person-discovery-section .itemsContainer');
    return el?.querySelectorAll('.jellyseerr-card').length === 40 ? el : null;
  }, 'actor first 40 cards');
  assert.equal(container.querySelector('[data-tmdb-id="42"]'), null, 'titles past 40 are not drawn yet');
  await h.requestInWindow(42);
  await h.requestInWindow(43);
  h.scrollForMore();
  await until(() => container.querySelector('.jellyseerr-card [data-tmdb-id="44"]'), 'actor next chunk drawn');
  assert.deepEqual(h.cardRequested(container, 42, 'movie'), { marked: true, disabled: true });
  assert.deepEqual(h.cardRequested(container, 42, 'tv'), { marked: false, disabled: false });
  assert.deepEqual(h.cardRequested(container, 43, 'movie'), { marked: false, disabled: false });
  assert.deepEqual(h.cardRequested(container, 44, 'movie'), { marked: false, disabled: false });
});

test('a film that was requested and refused again does not stay marked when the list reads it anew', async t => {
  let batch = 1, p3 = deferred();
  const asked = { p3: 0 };
  const h = realList(t, {
    html: RECO_HTML,
    url: 'http://jellyfin.test/web/index.html#/recommendations',
    config: { RecommendationsPageEnabled: true },
    scripts: ['styles', 'catalog', 'data', 'render', 'page', 'category', 'init'].map(name => `jellyseerr/recommendations/recommendations-${name}.js`),
    routes: {
      [`${SEERR}/discover/trending?page=1`]: () => jsonResponse({ results: [movie(1)], totalPages: 3 }),
      [`${SEERR}/discover/trending?page=2`]: () => jsonResponse({ results: batch === 1 ? [movie(42)] : [movie(42), movie(50)], totalPages: 3 }),
      [`${SEERR}/discover/trending?page=3`]: () => {
        asked.p3++;
        const wait = p3.promise;
        return wait.then(() => jsonResponse({ results: [movie(batch === 1 ? 44 : 51)], totalPages: 3 }));
      },
    },
  });
  const openTrending = async () => {
    const viewAll = await until(() => [...h.document.querySelectorAll('#je-recommendations-page .je-recommendations-section')]
      .find(section => section.querySelector('h2')?.textContent === 'recommendations_trending')?.querySelector('a.more'), 'Trending View all');
    viewAll.click();
    return until(() => {
      const el = h.document.querySelector('#je-recommendations-category-container');
      return el?.querySelector('.jellyseerr-card [data-tmdb-id="1"]') ? el : null;
    }, 'category page 1');
  };

  // First visit: film 42 is requested while page 3 is still loading, so it is marked.
  const container = await openTrending();
  h.scrollForMore();
  await until(() => asked.p3 === 1, 'first visit page 3 asked');
  await settle();
  await h.requestInWindow(42);
  h.pushSentinelDown();
  p3.resolve();
  await until(() => container.querySelector('.jellyseerr-card [data-tmdb-id="44"]'), 'first visit drawn');
  assert.deepEqual(h.cardRequested(container, 42, 'movie'), { marked: true, disabled: true });

  // Film 42 was refused/declined in Seerr afterwards, so Seerr sends it unrequested again on the next visit,
  // while film 50 is requested during that visit's scroll load.
  batch = 2;
  p3 = deferred();
  h.document.querySelector('#je-recommendations-category-back').click();
  await until(() => h.document.querySelector('#je-recommendations-category-page').classList.contains('hide'), 'category closed');
  await openTrending();
  h.scrollForMore();
  await until(() => asked.p3 === 2, 'second visit page 3 asked');
  await settle();
  await h.requestInWindow(50);
  h.pushSentinelDown();
  p3.resolve();
  await until(() => container.querySelector('.jellyseerr-card [data-tmdb-id="51"]'), 'second visit drawn');
  assert.deepEqual(h.cardRequested(container, 42, 'movie'), { marked: false, disabled: false }, 'declined film does not stay marked');
  assert.deepEqual(h.cardRequested(container, 50, 'movie'), { marked: true, disabled: true }, 'newly requested film is marked');
});

test("a request of another person's session does not mark anything", async t => {
  const cast = [...Array.from({ length: 40 }, (_, i) => movie(2001 + i)), movie(42), movie(60), movie(61)];
  let postAnswer = () => jsonResponse({ id: 7, status: 2 });
  const h = realList(t, {
    html: DETAIL_HTML,
    url: 'http://jellyfin.test/web/index.html#/details?id=p1',
    items: { p1: { Id: 'p1', Type: 'Person' } },
    scripts: ['jellyseerr/discovery/person-discovery.js'],
    onPost: (body, user) => postAnswer(body, user),
    routes: {
      '/JellyfinEnhanced/person/p1': () => jsonResponse({ name: 'Ann', tmdbId: '7' }),
      [`${SEERR}/person/7/combined_credits`]: () => jsonResponse({ cast, crew: [] }),
    },
  });
  await until(() => h.document.querySelectorAll('.jellyseerr-person-discovery-section .jellyseerr-card').length === 40, 'user-a first 40');

  // 1. A capture from user-a marks nothing once user-b signs in (neither user-a's prior request nor user-b's new one).
  const fromA = h.JE.jellyseerrAPI.answerFromNow();
  await h.requestInWindow(60);
  // 2. An in-flight request started by user-a that resolves after user-b signs in marks nothing on user-b's list.
  const latePost = deferred();
  postAnswer = () => latePost.promise.then(() => jsonResponse({ id: 8, status: 2 }));
  await h.requestInWindow(42, { wait: false });
  h.switchUser('user-b');
  postAnswer = () => jsonResponse({ id: 9, status: 2 });
  await h.JE.jellyseerrAPI.requestMedia(61, 'movie');
  assert.deepEqual(fromA({ results: [movie(60), movie(61)] }).results.map(item => item.mediaInfo?.status), [undefined, undefined]);

  // User-b opens the actor's list; user-a's late request finishes before user-b scrolls for more.
  h.window.location.hash = '#/home';
  await settle();
  h.window.location.hash = '#/details?id=p1';
  const container = await until(() => {
    const el = h.document.querySelector('.jellyseerr-person-discovery-section .itemsContainer');
    return el?.querySelectorAll('.jellyseerr-card').length === 40 ? el : null;
  }, 'user-b first 40');
  latePost.resolve();
  await settle();
  h.scrollForMore();
  await until(() => container.querySelector('.jellyseerr-card [data-tmdb-id="42"]'), 'user-b next chunk drawn');
  assert.deepEqual(h.cardRequested(container, 42, 'movie'), { marked: false, disabled: false }, 'user-a late request does not mark user-b card');
  assert.deepEqual(h.cardRequested(container, 60, 'movie'), { marked: false, disabled: false }, 'user-a earlier request does not mark user-b card');
});
