// A first page the server still has from an earlier visit (X-JE-Accept-Past, answered with 203) is shown at once and
// corrected when Seerr answers. Through the shipped scripts on the real core runtime; Seerr's card renderer is a fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHarness, deferred, englishT, jsonResponse, jsRoot, plain } from '../helpers/harness.mjs';

const ORDER = JSON.parse(readFileSync(resolve(jsRoot, 'component-scripts.json'), 'utf8'));
const RECOMMENDATIONS = ORDER.filter(path => path.startsWith('jellyseerr/recommendations/'));
const RUNTIME = ['core/navigation.js', 'core/session.js', 'core/lifecycle.js', 'core/dom-observer.js', 'core/ui-kit.js',
  'core/api-client.js', 'enhanced/helpers.js', 'jellyseerr/seerr-status.js', 'jellyseerr/request-manager.js',
  'jellyseerr/seamless-scroll.js', 'jellyseerr/discovery/discovery-entry.js', 'jellyseerr/discovery/discovery-filter-utils.js',
  'jellyseerr/discovery/discovery-base.js'];
const ORIGIN = 'http://jellyfin.test';
const SEERR = '/JellyfinEnhanced/jellyseerr/discover';
const LIST_PAGE = '<div class="page libraryPage" id="list"><div class="verticalSection"><div class="itemsContainer"><div class="card"></div></div></div></div>';
const RECO_PAGE = '<div class="mainAnimatedPages"><div class="page mainAnimatedPage" id="indexPage"><div class="tabContent is-active" id="tab"></div></div></div>';
const ROW_PATHS = ['trending', 'movies', 'tv', 'movies/upcoming', 'tv/upcoming'].map(path => `${SEERR}/${path}?page=1`);
const MOVIES = `${SEERR}/movies/genre/36?page=1`;

const turns = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0)); };
async function until(condition, label) {
  const deadline = performance.now() + 3000;
  while (!condition() && performance.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(condition(), `${label} was not reached`);
}
const film = (id, more = {}) => ({ id, mediaType: 'movie', title: `Film ${id}`, ...more });
const page = (...results) => ({ results, totalPages: 1 });

/** `past`: what the server has from before, by path; `now`: what Seerr answers, a value, a promise or a function. */
function setup(t, { hash = '#/home', html = LIST_PAGE, past = {}, now = {}, config = {}, expectedConsoleErrors } = {}) {
  const who = { user: 'user-a' };
  const calls = [];
  const h = createHarness({
    html, url: `${ORIGIN}/web/index.html${hash}`, expectedConsoleErrors,
    JE: { internals: {}, loader: { state: () => ({ recommendations: 'loading' }) }, pluginConfig: config, t: englishT },
    globals: { ResizeObserver: class { observe() {} disconnect() {} } },
    apiClient: { getCurrentUserId: () => who.user, serverId: () => 'server-a', accessToken: () => `token-${who.user}`,
      getItem: async (_user, id) => ({ Id: id, Type: 'Other' }) },
    fetch: async (url, options) => {
      const path = url.replace(ORIGIN, '');
      const acceptsPast = new Headers(options.headers).has('X-JE-Accept-Past');
      calls.push({ path, acceptsPast, user: who.user });
      if (acceptsPast && past[path]) return jsonResponse(past[path], 203);
      const answer = now[path];
      if (answer === undefined) return jsonResponse({ message: `no fixture for ${path}` }, 404);
      const value = typeof answer === 'function' ? await answer() : await answer;
      if (value instanceof Error) throw value;
      return jsonResponse(value);
    }
  });
  t.after(() => h.close());
  h.JE.nativeTabs = { register() {} };
  for (const file of RUNTIME) h.load(file);
  h.JE.requestManager.CONFIG.retry.maxAttempts = 1;
  h.JE.jellyseerrAPI = { checkUserStatus: async () => ({ active: true }), fetchGenreSlider: async () => [] };
  h.JE.jellyseerrUI = {
    createJellyseerrCard(item) {
      const card = h.document.createElement('div');
      card.className = 'card portraitCard';
      card.dataset.id = String(item.id);
      card.textContent = `${item.title} ${item.mediaInfo?.status ?? ''}`.trim();
      return card;
    },
    releasePosters() {}
  };
  h.JE.discoveryFilter.setupInfiniteScroll = () => {};
  h.JE.discoveryFilter.cleanupScrollObserver = () => {};
  const asked = path => calls.filter(call => call.path === path).map(call => call.acceptsPast ? 'past or now' : 'now');
  return { ...h, who, calls, asked, past, now, fetch: (path, options) => h.JE.discoveryFilter.fetchWithManagedRequest(path, 'test', options) };
}
const cardsOf = root => [...root.querySelectorAll('.card:not(.jellyseerr-card-placeholder)')];
const texts = root => cardsOf(root).map(card => card.textContent);
const openGenre = async (t, options) => {
  const h = setup(t, { hash: '#/list?genreId=genre-1', ...options,
    now: { '/JellyfinEnhanced/tmdb/genres/tv': [], '/JellyfinEnhanced/tmdb/genres/movie': [{ id: 36, name: 'Comedy' }],
      '/JellyfinEnhanced/genre/genre-1': { name: 'Comedy' }, ...options.now } });
  h.load('jellyseerr/discovery/genre-discovery.js');
  return h;
};
const section = h => h.document.querySelector('.jellyseerr-genre-discovery-section .itemsContainer');

test('a page opens with what the server has from before, without waiting for Seerr, and is corrected in place', async t => {
  const seerr = deferred();
  const h = await openGenre(t, {
    past: { [MOVIES]: page(film(1, { popularity: 10 }), film(2), film(3)) }, now: { [MOVIES]: () => seerr.promise }
  });
  await until(() => section(h) && cardsOf(section(h)).length, 'the page');
  assert.deepEqual(texts(section(h)), ['Film 1', 'Film 2', 'Film 3']);
  assert.deepEqual(h.asked(MOVIES), ['past or now', 'now'], 'Seerr is asked at once, and once');
  const before = cardsOf(section(h));
  // Film 2 was requested by someone, 3 moved to a later page, 4 came up from one, and 1 is more popular than it was.
  seerr.resolve(page(film(4), film(1, { popularity: 11 }), film(2, { mediaInfo: { status: 2 } })));
  await until(() => cardsOf(section(h)).length === 4, 'the correction');
  assert.deepEqual(texts(section(h)), ['Film 1', 'Film 2 2', 'Film 3', 'Film 4'], 'nothing moved');
  const after = cardsOf(section(h));
  assert.equal(after[0], before[0], 'a card that reads the same is the same card');
  assert.notEqual(after[1], before[1]);
  assert.equal(after[2], before[2]);
});

test('a correction that is there before the page is drawn is in it', async t => {
  const other = deferred(), tv = `${SEERR}/tv/genre/35?page=1`;
  const h = await openGenre(t, {
    past: { [MOVIES]: page(film(1)) },
    now: { '/JellyfinEnhanced/tmdb/genres/tv': [{ id: 35, name: 'Comedy' }], [MOVIES]: page(film(1, { mediaInfo: { status: 5 } })), [tv]: () => other.promise }
  });
  await until(() => h.asked(MOVIES).length === 2, 'both reads');
  await turns();
  other.resolve(page());
  await until(() => section(h) && cardsOf(section(h)).length, 'the page');
  assert.deepEqual(texts(section(h)), ['Film 1 5']);
});

test('what is hidden now is not shown from before, and what Seerr says is in the library leaves when that is asked for', async t => {
  const seerr = deferred();
  const h = await openGenre(t, {
    config: { JellyseerrExcludeLibraryItems: true },
    past: { [MOVIES]: page(film(1), film(2), film(3)) }, now: { [MOVIES]: () => seerr.promise }
  });
  h.JE.hiddenContent = { filterJellyseerrResults: results => results.filter(item => item.id !== 1) };
  const seen = new Set();
  const watch = new h.window.MutationObserver(() => { for (const card of h.document.querySelectorAll('.card[data-id]')) seen.add(card.dataset.id); });
  watch.observe(h.document.body, { childList: true, subtree: true });
  await until(() => section(h) && cardsOf(section(h)).length, 'the page');
  seerr.resolve(page(film(1), film(2, { mediaInfo: { status: 5, jellyfinMediaId: 'abc' } }), film(3)));
  await until(() => cardsOf(section(h)).length === 1, 'the correction');
  assert.deepEqual(texts(section(h)), ['Film 3']);
  assert.deepEqual([...seen].sort(), ['2', '3'], 'the hidden title was never in the page');
});

test('a card in use is not taken from under the pointer or the keys', async t => {
  const seerr = deferred();
  const h = await openGenre(t, { past: { [MOVIES]: page(film(1), film(2)) }, now: { [MOVIES]: () => seerr.promise } });
  await until(() => section(h) && cardsOf(section(h)).length, 'the page');
  const [open, focused] = cardsOf(section(h));
  open.innerHTML = '<div class="jellyseerr-overview"></div>';
  focused.tabIndex = 0; focused.focus();
  seerr.resolve(page(film(1, { mediaInfo: { status: 2 } }), film(2, { mediaInfo: { status: 2 } }), film(3)));
  await until(() => cardsOf(section(h)).length === 3, 'the correction');
  assert.deepEqual(cardsOf(section(h)).slice(0, 2), [open, focused]);
});

test('an answer from before is never kept as Seerr\'s, and a page that could not correct it never gets it', async t => {
  const h = setup(t, { past: { [MOVIES]: page(film(1)) }, now: { [MOVIES]: page(film(2)) } });
  const fresh = [];
  assert.equal((await h.fetch(MOVIES, { onFresh: data => fresh.push(data) })).results[0].id, 1);
  assert.equal((await h.fetch(MOVIES)).results[0].id, 2);
  await turns();
  assert.deepEqual(plain(fresh), [page(film(2))]);
  // The next visit in this tab has Seerr's answer already.
  assert.equal((await h.fetch(MOVIES, { onFresh: () => assert.fail('nothing to correct') })).results[0].id, 2);
  assert.deepEqual(h.asked(MOVIES), ['past or now', 'now']);
});

test('Seerr not answering leaves the page as it is, and the next visit asks again', async t => {
  let down = true;
  const h = setup(t, { past: { [MOVIES]: page(film(1)) }, now: { [MOVIES]: () => down ? new Error('down') : page(film(2)) } });
  const fresh = [];
  const open = () => h.fetch(MOVIES, { onFresh: data => fresh.push(data) });
  await open(); await turns();
  assert.deepEqual(fresh, []);
  down = false;
  await open(); await turns();
  assert.deepEqual(plain(fresh), [page(film(2))]);
});

test('an answer that says the same corrects nothing', async t => {
  const h = setup(t, { past: { [MOVIES]: page(film(1)) }, now: { [MOVIES]: page(film(1)) } });
  await h.fetch(MOVIES, { onFresh: () => assert.fail('nothing changed') });
  await turns();
  assert.deepEqual(h.asked(MOVIES), ['past or now', 'now']);
});

test('an answer from before the user\'s own request does not take it back: Seerr is asked again', async t => {
  const early = deferred(), answers = [() => early.promise, () => page(film(1, { mediaInfo: { status: 2 } }))];
  const h = setup(t, { past: { [MOVIES]: page(film(1)) }, now: { [MOVIES]: () => answers.shift()() } });
  const fresh = [];
  await h.fetch(MOVIES, { onFresh: data => fresh.push(data) });
  await turns();
  // What submitRequest does once Seerr has the request.
  h.JE.requestManager.clearCacheMatching(`:${SEERR}/`);
  early.resolve(page(film(1, { title: 'Not requested' })));
  await turns();
  assert.deepEqual(plain(fresh), [page(film(1, { mediaInfo: { status: 2 } }))]);
  assert.deepEqual(h.asked(MOVIES), ['past or now', 'now', 'now']);
});

test('nothing of one user\'s answers reaches the next', async t => {
  const seerr = deferred();
  const h = setup(t, { past: { [MOVIES]: page(film(1)) }, now: { [MOVIES]: () => seerr.promise } });
  await h.fetch(MOVIES, { onFresh: () => assert.fail('another user is signed in') });
  await turns();
  h.who.user = 'user-b';
  h.JE.session.checkNow('test');
  seerr.resolve(page(film(666)));
  await turns();
  assert.deepEqual(h.asked(MOVIES), ['past or now', 'now']);
  assert.equal((await h.fetch(MOVIES)).results[0].id, 666);
  assert.equal(h.calls.at(-1).user, 'user-b', 'asked for the new user');
});

function openRows(t, past, now) {
  const all = answers => Object.fromEntries(ROW_PATHS.map((path, i) => [path, answers[i]]));
  const h = setup(t, { html: RECO_PAGE, config: { RecommendationsPageEnabled: true }, past: all(past), now: all(now) });
  for (const file of RECOMMENDATIONS) h.load(file);
  h.JE.internals.recommendationsPage.renderForCustomTab(h.document.querySelector('#tab'));
  const rows = () => [...h.document.querySelectorAll('.je-recommendations-section')].filter(row => row.querySelector('.card[data-id]'));
  return { ...h, rows, shown: () => rows().map(row => [row.querySelector('h2').textContent, ...texts(row)]) };
}

test('every row of Recommendations is there without Seerr, and takes its titles and order when it answers', async t => {
  const seerr = ROW_PATHS.map(() => deferred());
  const h = openRows(t, [page(film(1), film(2), film(3)), page(film(4)), page(film(5)), page(film(6)), page(film(7))], seerr.map(answer => () => answer.promise));
  await until(() => h.rows().length === 5, 'the rows');
  const [trending] = h.rows(), [one, two] = cardsOf(trending);
  // Seerr's: another order, one title gone and one new; a row that is the same; one that failed; one that is empty now.
  seerr[0].resolve(page(film(8), film(2), film(1)));
  seerr[1].resolve(page(film(4)));
  await until(() => h.asked(ROW_PATHS[3]).length === 2, 'the later rows asked again');
  seerr[2].resolve(new Error('down'));
  seerr[3].resolve(page());
  await until(() => h.rows().length === 4, 'the correction');
  assert.deepEqual(h.shown(), [['Trending', 'Film 8', 'Film 2', 'Film 1'], ['Popular Movies', 'Film 4'], ['Popular TV Shows', 'Film 5'], ['Upcoming TV Shows', 'Film 7']]);
  assert.equal(h.rows()[0], trending, 'the row stays');
  assert.deepEqual(cardsOf(trending).slice(1), [two, one]);
  assert.deepEqual(ROW_PATHS.slice(0, 4).map(h.asked), Array(4).fill(['past or now', 'now']));
});

test('a row someone is in keeps its titles where they are, and shows their state', async t => {
  const seerr = deferred();
  const h = openRows(t, [page(film(1), film(2), film(3))], [() => seerr.promise, page(), page(), page(), page()]);
  await until(() => h.rows().length === 1, 'the row');
  const [row] = h.rows();
  row.querySelector('.sectionTitleTextButton').focus();
  assert.ok(row.contains(h.document.activeElement));
  seerr.resolve(page(film(3), film(2, { mediaInfo: { status: 2 } }), film(9)));
  await until(() => texts(row).includes('Film 2 2'), 'the correction');
  assert.deepEqual(texts(row), ['Film 1', 'Film 2 2', 'Film 3']);
});

test('the genre tiles are there without Seerr, and its own are for the next page that shows them', async t => {
  const seerr = deferred(), tiles = `${SEERR}/genreslider/movie`, genre = (id, name) => ({ id, name, backdrops: [] });
  const h = setup(t, { html: RECO_PAGE, config: { RecommendationsPageEnabled: true },
    past: { [tiles]: [genre(1, 'Comedy')] },
    now: { ...Object.fromEntries(ROW_PATHS.map(path => [path, page(film(1))])), [tiles]: () => seerr.promise, [`${SEERR}/genreslider/tv`]: [] } });
  for (const file of ['jellyseerr/api.js', ...RECOMMENDATIONS]) h.load(file);
  h.JE.jellyseerrAPI.checkUserStatus = async () => ({ active: true });
  const names = () => [...h.document.querySelectorAll('.je-genre-tile-title')].map(title => title.textContent);
  h.JE.internals.recommendationsPage.renderForCustomTab(h.document.querySelector('#tab'));
  await until(() => names().length, 'the tiles');
  assert.deepEqual(names(), ['Comedy']);
  assert.deepEqual(h.asked(tiles), ['past or now', 'now'], 'Seerr is asked at once, and once');
  seerr.resolve([genre(1, 'Comedy'), genre(2, 'Drama')]);
  await turns();
  assert.deepEqual(names(), ['Comedy'], 'nothing moves under the pointer');
  assert.deepEqual(plain(await h.JE.internals.recommendationsPage.fetchGenreSlider('movie')).map(entry => entry.name), ['Comedy', 'Drama']);
  assert.deepEqual(h.asked(tiles), ['past or now', 'now']);
});
