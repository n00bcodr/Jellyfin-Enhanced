// The Recommendations page, its Home tab and an open category while an administrator changes Seerr or what the page leaves
// out (docs/rewrite/live.md). Shipped modules on the real core runtime; Seerr's answers and, unless a test wants the real cards, its card renderer are fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred, englishT, jsonResponse } from '../helpers/harness.mjs';
import { liveFixture } from '../helpers/live.mjs';
import { advance } from '../helpers/runtime/clock.mjs';

const RUNTIME = ['core/navigation.js', 'core/session.js', 'core/lifecycle.js', 'core/dom-observer.js', 'core/ui-kit.js', 'core/api-client.js',
  'enhanced/helpers.js', 'jellyseerr/seerr-status.js', 'jellyseerr/request-manager.js', 'jellyseerr/seamless-scroll.js',
  'jellyseerr/discovery/discovery-entry.js', 'jellyseerr/discovery/discovery-filter-utils.js'];
const RECOMMENDATIONS = ['styles', 'catalog', 'data', 'render', 'page', 'category', 'init'].map(name => `jellyseerr/recommendations/recommendations-${name}.js`);
const ORIGIN = 'http://jellyfin.test', DISCOVER = '/JellyfinEnhanced/jellyseerr/discover', TAB = '#/home?tab=2&jeTab=recommendations';
const ACCOUNT = '/JellyfinEnhanced/jellyseerr/user-status', TRENDING = `${DISCOVER}/trending`, MOVIES = `${DISCOVER}/movies`, SERIES = `${DISCOVER}/tv`;
const HOME = '<div class="mainAnimatedPages"><div class="page mainAnimatedPage" id="indexPage"><div id="tab"></div></div></div>';
const film = (id, more = {}) => ({ id, mediaType: 'movie', title: `Film ${id}`, ...more });
const show = (id, more = {}) => ({ id, mediaType: 'tv', title: `Show ${id}`, ...more });
const feed = (...results) => ({ results, totalPages: 1 });
const inLibrary = { mediaInfo: { status: 5, jellyfinMediaId: 'jf' } }, blocklisted = { mediaInfo: { status: 6 } };

/**
 * `now`: what Seerr says by address (without its query: every query of it); `asked`: what it was asked since the last change.
 * `cards`: Seerr's real cards and the real client of Seerr. `who.user` is signed in.
 */
async function open(t, { answers = {}, config = {}, genres = [], hash = TAB, expectedConsoleErrors, cards = false } = {}) {
  const { live, change } = liveFixture();
  const now = { ...answers }, asked = [], words = {}, who = { user: 'user-a' }, accounts = [];
  const h = createHarness({ html: HOME, url: `${ORIGIN}/web/index.html${hash}`, expectedConsoleErrors,
    JE: { live, internals: {}, t: (key, params) => words[key] ?? englishT(key, params),
      pluginConfig: { JellyseerrEnabled: true, RecommendationsPageEnabled: true, RecommendationsUseNativeTab: true, ...config } },
    apiClient: { getCurrentUserId: () => who.user },
    fetch: async url => {
      const path = url.replace(ORIGIN, '');
      asked.push(path);
      if (path === ACCOUNT) accounts.push(who.user);
      const answer = now[path] ?? now[path.split('?')[0]] ?? (path.includes('/genreslider/') ? genres : feed());
      const value = typeof answer === 'function' ? await answer() : answer;
      return value instanceof Error ? jsonResponse({ message: value.message }, 502) : jsonResponse(value);
    } });
  t.after(() => h.close());
  h.window.scrollTo = () => {};
  for (const file of RUNTIME) h.load(file);
  h.JE.requestManager.CONFIG.retry.maxAttempts = 1;
  h.JE.escapeHtml = value => String(value ?? '');
  h.JE.cdn = { selfhst: path => `http://cdn.test/${path}` };
  const seerr = { genres, asked: 0 };
  if (!cards) h.JE.jellyseerrAPI = { checkUserStatus: async () => ({ active: true }), fetchGenreSlider: async () => { seerr.asked++; return seerr.genres; } };
  if (cards) {
    Object.assign(h.JE.cdn, { url: (_host, path) => `http://cdn.test/${path}` });
    for (const file of ['api.js', 'ui/ui-icons.js', 'ui/ui-popover.js', 'ui/ui-badges.js', 'ui/ui-buttons.js', 'ui/ui-cards.js']) h.load(`jellyseerr/${file}`);
  } else h.JE.jellyseerrUI = { releasePosters() {}, createJellyseerrCard(item) {
    const card = h.document.createElement('div');
    card.className = 'card portraitCard'; card.dataset.id = String(item.id); card.textContent = `${item.title} ${item.mediaInfo?.status ?? ''}`.trim();
    return card;
  } };
  const engine = { load: null };
  h.JE.discoveryFilter.setupInfiniteScroll = (_state, _selector, load) => { engine.load = load; };
  h.JE.discoveryFilter.cleanupScrollObserver = () => { engine.load = null; };
  for (const file of RECOMMENDATIONS) h.load(file);
  const P = h.JE.internals.recommendationsPage, tab = h.document.getElementById('tab');
  P.renderInto(tab).catch(() => {});
  await advance(500);
  const idsIn = root => [...root.querySelectorAll('.card[data-id]')].map(card => Number(card.dataset.id));
  const list = () => h.document.getElementById('je-recommendations-category-container');
  const page = {
    ...h, P, tab, now, asked, words, seerr, engine, accounts,
    /** Seerr's real card of a title, on the page or in the open category. */
    real: (id, root = tab) => root.querySelector(`.jellyseerr-card:has([data-tmdb-id="${id}"])`),
    point: card => card.querySelector('.cardScalable').dispatchEvent(new h.window.MouseEvent('mouseover', { bubbles: true, relatedTarget: h.document.body })),
    async signIn(user) { await advance(500); who.user = user; h.JE.session.checkNow('test'); await advance(500); P.renderInto(tab).catch(() => {}); await advance(500); },
    titles: () => [...tab.querySelectorAll('.je-recommendations-section h2')].map(title => title.textContent),
    row: name => [...tab.querySelectorAll('.je-recommendations-section')].find(row => row.querySelector('h2')?.textContent === name) ?? null,
    ids: name => idsIn(page.row(name) ?? h.document.createElement('div')),
    list, listed: () => idsIn(list()), listedCard: id => list().querySelector(`.card[data-id="${id}"]`),
    categoryOpen: () => !!h.document.querySelector('#je-recommendations-category-page:not(.hide)'),
    async category(key) { await P.showCategoryPage(key); await advance(500); asked.length = 0; },
    async tell(what) {
      asked.length = 0; seerr.asked = 0;
      if (what.answers) h.JE.requestManager.clearCache();
      change(what);
      await advance(500);
    },
    async set(values, more = {}) { Object.assign(h.JE.pluginConfig, values); await page.tell({ config: Object.keys(values), ...more }); }
  };
  asked.length = 0; seerr.asked = 0;
  return page;
}

test('the page: titles in the library and blocklisted ones go and come where they are, without a request', async t => {
  const page = await open(t, { answers: { [TRENDING]: feed(film(1), film(2, inLibrary), show(3)), [MOVIES]: feed(film(4, blocklisted), film(5)) } });
  assert.deepEqual([page.ids('Trending'), page.ids('Popular Movies')], [[1, 2, 3], [4, 5]]);
  const row = page.row('Trending'), first = row.querySelector('[data-id="1"]');
  await page.set({ JellyseerrExcludeLibraryItems: true });
  assert.deepEqual([page.ids('Trending'), page.ids('Popular Movies')], [[1, 3], [4, 5]]);
  await page.set({ JellyseerrExcludeBlocklistedItems: true });
  assert.deepEqual(page.ids('Popular Movies'), [5]);
  await page.set({ JellyseerrExcludeLibraryItems: false, JellyseerrExcludeBlocklistedItems: false });
  assert.deepEqual([page.ids('Trending'), page.ids('Popular Movies')], [[1, 2, 3], [4, 5]]);
  assert.equal(page.row('Trending'), row, 'the row is the same one');
  assert.equal(row.querySelector('[data-id="1"]'), first, 'and so is a card that stays');
  assert.deepEqual(page.asked, []);
});

test('the page: a row somebody is in lets go of what is to be left out', async t => {
  const page = await open(t, { answers: { [TRENDING]: feed(film(1), film(2, inLibrary)) } });
  page.row('Trending').querySelector('.sectionTitleTextButton').focus();
  await page.set({ JellyseerrExcludeLibraryItems: true });
  assert.deepEqual(page.ids('Trending'), [1]);
  assert.ok(page.row('Trending').contains(page.document.activeElement), 'the focus stays');
});

test('the page: another Seerr answers into the rows that are there, and gives its own genres', async t => {
  const page = await open(t, { answers: { [TRENDING]: feed(film(1), film(2)), [MOVIES]: feed(film(5)) }, genres: [{ id: 18, name: 'Drama' }] });
  const row = page.row('Trending'), kept = row.querySelector('[data-id="2"]');
  assert.match(page.row('Movie Genres').textContent, /Drama/);
  Object.assign(page.now, { [TRENDING]: feed(film(2), film(9)), [MOVIES]: feed(), [SERIES]: feed(show(7)) });
  page.seerr.genres = [{ id: 35, name: 'Comedy' }];
  await page.tell({ answers: true });
  assert.deepEqual(page.ids('Trending'), [2, 9]);
  assert.equal(page.row('Trending'), row);
  assert.equal(row.querySelector('[data-id="2"]'), kept);
  assert.equal(page.row('Popular Movies'), null, 'a row the new one has nothing for goes');
  assert.deepEqual(page.ids('Popular TV Shows'), [7], 'and one it has something for comes');
  assert.match(page.row('Movie Genres').textContent, /Comedy/);
  assert.doesNotMatch(page.row('Movie Genres').textContent, /Drama/);
  assert.equal(page.asked.length, 5, 'each row is asked for once');
  assert.equal(page.seerr.asked, 2);
});

test('the page: an answer of the former Seerr that comes late is not drawn over the new one', async t => {
  const page = await open(t, { answers: { [TRENDING]: feed(film(1)) } });
  const former = deferred();
  page.now[TRENDING] = () => former.promise;
  await page.tell({ answers: true });
  page.now[TRENDING] = feed(film(9));
  await page.tell({ answers: true });
  assert.deepEqual(page.ids('Trending'), [9]);
  former.resolve(feed(film(1), film(2)));
  await advance(500);
  assert.deepEqual(page.ids('Trending'), [9]);
});

test('the page: a setting changed while the new Seerr is still being asked does not lose its answer', async t => {
  const page = await open(t, { answers: { [TRENDING]: feed(film(1)) } });
  const slow = deferred();
  page.now[TRENDING] = () => slow.promise;
  await page.tell({ answers: true });
  await page.set({ JellyseerrExcludeLibraryItems: true });
  slow.resolve(feed(film(8), film(9, inLibrary)));
  await advance(500);
  assert.deepEqual(page.ids('Trending'), [8]);
});

test('the page: an address that is wrong for a while is asked once per save, and the right one brings the rows back', async t => {
  const page = await open(t, { answers: { [TRENDING]: feed(film(1)) } });
  const good = page.now[TRENDING];
  const paths = [TRENDING, MOVIES, SERIES, `${MOVIES}/upcoming`, `${SERIES}/upcoming`];
  for (const path of paths) page.now[path] = new Error('no Seerr there');
  await page.tell({ answers: true });
  assert.deepEqual(page.ids('Trending'), [], 'nothing of the former Seerr stays');
  const once = page.asked.length;
  await advance(60_000);
  assert.equal(page.asked.length, once, 'an open page does not ask again by itself');
  assert.equal(once, 5);
  for (const path of paths) delete page.now[path];
  page.now[TRENDING] = good;
  await page.tell({ answers: true });
  assert.deepEqual(page.ids('Trending'), [1]);
});

test('the page: Seerr off empties it, on fills it', async t => {
  const page = await open(t, { answers: { [TRENDING]: feed(film(1)) }, genres: [{ id: 18, name: 'Drama' }] });
  await page.set({ JellyseerrEnabled: false }, { answers: true });
  assert.deepEqual([page.titles(), page.tab.querySelectorAll('.card, a').length], [[], 0]);
  assert.deepEqual([page.asked, page.seerr.asked], [[], 0]);
  await page.set({ JellyseerrEnabled: true }, { answers: true });
  assert.deepEqual(page.ids('Trending'), [1]);
  assert.ok(page.titles().includes('Movie Genres'));
});

test('the page: its texts follow', async t => {
  const page = await open(t, { answers: { [TRENDING]: feed(film(1)) } });
  page.words.recommendations_trending = 'Im Trend';
  await page.tell({ words: true });
  assert.deepEqual(page.ids('Im Trend'), [1]);
  assert.equal(page.row('Trending'), null);
});

test('a page that was left is not asked for', async t => {
  const page = await open(t, { answers: { [TRENDING]: feed(film(1)) } });
  page.tab.remove();
  await page.tell({ answers: true });
  assert.deepEqual(page.asked, []);
});

test('an open category: titles in the library go and come where they are, without a request', async t => {
  const page = await open(t, { answers: { [TRENDING]: feed(film(1), film(2, inLibrary), show(3)) } });
  await page.category('trending');
  const first = page.listedCard(1);
  await page.set({ JellyseerrExcludeLibraryItems: true });
  assert.deepEqual(page.listed(), [1, 3]);
  await page.set({ JellyseerrExcludeLibraryItems: false });
  assert.deepEqual(page.listed(), [1, 2, 3]);
  assert.equal(page.listedCard(1), first);
  assert.deepEqual(page.asked, []);
});

test('an open category: its arrow says that it leads back, in the language of now', async t => {
  const page = await open(t, { answers: { [TRENDING]: feed(film(1)) } });
  await page.category('trending');
  const arrow = page.document.querySelector('#je-recommendations-category-back');
  assert.equal(arrow.getAttribute('aria-label'), 'Back');
  page.words.arr_search_back = 'Zurück';
  await page.tell({ words: true });
  assert.equal(arrow.getAttribute('aria-label'), 'Zurück');
});

test('an open category: another Seerr answers for the pages that were read, titles that stay keep their place', async t => {
  const page = await open(t, { answers: { [`${MOVIES}?page=1`]: { results: [film(1), film(2)], totalPages: 3 }, [`${MOVIES}?page=2`]: { results: [film(3)], totalPages: 3 } } });
  await page.category('movies');
  await page.engine.load({ pageBudget: 1 });
  await advance(100);
  assert.deepEqual(page.listed(), [1, 2, 3]);
  const kept = page.listedCard(3);
  Object.assign(page.now, { [`${MOVIES}?page=1`]: { results: [film(3), film(8)], totalPages: 3 }, [`${MOVIES}?page=2`]: { results: [film(1, { mediaInfo: { status: 2 } })], totalPages: 3 },
    [`${MOVIES}?page=3`]: { results: [film(9)], totalPages: 3 } });
  await page.tell({ answers: true });
  assert.deepEqual(page.listed(), [1, 3, 8]);
  assert.equal(page.listedCard(3), kept);
  assert.equal(page.listedCard(1).textContent, 'Film 1 2', 'with its state of now');
  await page.engine.load({ pageBudget: 1 });
  await advance(100);
  assert.deepEqual(page.listed(), [1, 3, 8, 9], 'and scrolling reads on from there');
});

test('the page switched off while a category is open over it leaves nothing of it behind', async t => {
  const page = await open(t, { hash: '#/recommendations', answers: { [MOVIES]: feed(film(1)) } });
  const cards = () => page.document.querySelectorAll('#je-recommendations-page .card').length, before = cards();
  assert.ok(before > 0);
  await page.category('movies');
  assert.equal(cards(), before, 'kept for Back');
  await page.set({ RecommendationsPageEnabled: false });
  assert.equal(page.categoryOpen(), false);
  assert.equal(cards(), 0);
});

const back = async page => { page.document.querySelector('#je-recommendations-category-back').click(); await advance(500); };
const ownRow = (page, name) => [...page.document.querySelectorAll('#je-recommendations-page .je-recommendations-section')].find(row => row.querySelector('h2')?.textContent === name);
const idsOf = row => [...row?.querySelectorAll('.card') ?? []].map(card => Number(card.dataset.id));

test('answers that change under a filtered category leave the rows of the page behind it unfiltered', async t => {
  for (const hash of ['#/recommendations', TAB]) {
    const page = await open(t, { hash, answers: { [`${MOVIES}?page=1&language=ko`]: feed(film(4)), [`${MOVIES}?page=1`]: feed(film(4), film(5)) } });
    const row = () => hash === TAB ? page.row('Popular Movies') : ownRow(page, 'Popular Movies');
    assert.deepEqual(idsOf(row()), [4, 5]);
    await page.category('movies');
    page.JE.discoveryFilter.setFilters('recommendations', { language: [{ id: 'ko', name: 'Korean' }] });
    await page.tell({ answers: true });
    assert.deepEqual(idsOf(row()), [4], 'read under the filter of the category meanwhile');
    if (hash === TAB) { page.JE.discoveryFilter.setFilters('recommendations', {}); page.P.hideCategoryPage(); await advance(500); }
    else await back(page);
    assert.deepEqual(idsOf(row()), [4, 5], hash);
  }
});

test('Back before another Seerr has answered: a row somebody is in does not keep the titles of the former one', async t => {
  const page = await open(t, { hash: '#/recommendations', answers: { [MOVIES]: feed(film(1)) } });
  const slow = deferred(), row = ownRow(page, 'Popular Movies');
  await page.category('trending');
  page.now[MOVIES] = () => slow.promise;
  await page.tell({ answers: true });
  await back(page);
  row.querySelector('.sectionTitleTextButton').focus();
  slow.resolve(feed(film(2)));
  await advance(500);
  assert.deepEqual([ownRow(page, 'Popular Movies') === row, idsOf(row)], [true, [2]]);
});

test('Seerr off closes an open category and takes it out of the address; the tab under it fills again when it is on', async t => {
  const page = await open(t, { answers: { [TRENDING]: feed(film(1)) } });
  await page.category('trending');
  assert.match(page.window.location.hash, /trending/);
  await page.set({ JellyseerrEnabled: false }, { answers: true });
  assert.equal(page.categoryOpen(), false);
  assert.doesNotMatch(page.window.location.hash, /trending/);
  assert.deepEqual(page.asked, []);
  await page.P.showCategoryPage('trending');
  assert.equal(page.categoryOpen(), false, 'nothing opens one while Seerr is off');
  await page.set({ JellyseerrEnabled: true }, { answers: true });
  assert.deepEqual(page.ids('Trending'), [1]);
  await page.category('trending');
  assert.deepEqual(page.listed(), [1]);
});

test('a filter that is switched off narrows neither the open category nor the tab under it any more', async t => {
  const page = await open(t, { hash: `${TAB}#jeLanguage=ko`, answers: { [`${MOVIES}?page=1&language=ko`]: feed(film(4)), [`${MOVIES}?page=1`]: feed(film(4), film(5)) } });
  assert.deepEqual(page.ids('Popular Movies'), [4]);
  await page.category('movies');
  assert.deepEqual(page.listed(), [4]);
  await page.set({ JellyseerrFilterLanguage: false });
  assert.deepEqual(page.listed(), [4, 5]);
  assert.doesNotMatch(page.window.location.hash, /jeLanguage/);
  page.P.hideCategoryPage();
  await advance(500);
  assert.deepEqual(page.ids('Popular Movies'), [4, 5]);
});

/** What Seerr takes of an account that may request only what is named here. */
const mayRequest = (...kinds) => ({ active: true, userFound: true, reason: 'linked', canRequest: Object.fromEntries(['movie', 'tv', 'movie4k', 'tv4k'].map(kind => [kind, kinds.includes(kind)])) });
const NO_SEARCH = { JellyseerrShowSearchResults: false };
const offered = card => [...card.querySelectorAll('.jellyseerr-overview button')].map(button => button.querySelector('span')?.textContent ?? button.title);

test('Seerr left out of search: what an account may not request is not offered on this page either, and one question tells it for all titles', async t => {
  const answers = { [TRENDING]: feed(film(1), show(2)), [MOVIES]: feed(film(3)) };
  for (const [may, film1, show2] of [[[], [], []], [['tv'], [], ['Request']], [['movie', 'tv'], ['Request'], ['Request']]]) {
    const page = await open(t, { cards: true, config: NO_SEARCH, answers: { ...answers, [ACCOUNT]: mayRequest(...may) } });
    for (const id of [1, 2, 3]) page.point(page.real(id));
    assert.deepEqual([1, 2, 3].map(id => offered(page.real(id))), [film1, show2, film1], JSON.stringify(may));
    await page.category('trending');
    page.point(page.real(1, page.list()));
    assert.deepEqual(offered(page.real(1, page.list())), film1);
    assert.equal(page.accounts.length, 1);
  }
  const empty = await open(t, { cards: true, config: NO_SEARCH, answers: { [ACCOUNT]: mayRequest() } });
  assert.deepEqual(empty.accounts, [], 'no title, no button, no question');
});

test('Seerr left out of search: the next person to sign in is asked about anew', async t => {
  let account = mayRequest('movie', 'tv');
  const page = await open(t, { cards: true, config: NO_SEARCH, answers: { [TRENDING]: feed(film(1)), [ACCOUNT]: () => account } });
  page.point(page.real(1));
  assert.deepEqual(offered(page.real(1)), ['Request']);
  account = mayRequest();
  await page.signIn('user-b');
  page.point(page.real(1));
  assert.deepEqual([offered(page.real(1)), page.accounts], [[], ['user-a', 'user-b']]);
});

test('titles that were drawn before Seerr said what the account may do: none waits, and the open one is put right where it is', async t => {
  for (const [may, before, after] of [[[], ['Request', 'Request in 4K'], []], [['movie'], ['Request', 'Request in 4K'], ['Request']], [['movie4k'], ['Request', 'Request in 4K'], ['Request in 4K']]]) {
    const answer = deferred();
    const page = await open(t, { cards: true, config: { ...NO_SEARCH, JellyseerrEnable4KRequests: true }, answers: { [TRENDING]: feed(film(1), film(2)), [ACCOUNT]: () => answer.promise } });
    const cards = [1, 2].map(id => page.real(id)), [card, other] = cards;
    page.point(card);
    assert.deepEqual(offered(card), before);
    card.querySelector('.jellyseerr-split-arrow').click();
    assert.ok(page.document.querySelector('.jellyseerr-4k-popup'));
    card.querySelector('.jellyseerr-request-button').focus();
    answer.resolve(mayRequest(...may));
    await advance(500);
    assert.deepEqual([offered(card), card.querySelectorAll('.jellyseerr-overview').length, offered(other)], [after, 1, []], JSON.stringify(may));
    assert.ok(card.contains(page.document.activeElement), 'the focus stays on the card');
    assert.equal(page.document.querySelector('.jellyseerr-4k-popup'), null);
    assert.deepEqual([1, 2].map(id => page.real(id)), cards);
    assert.equal(page.accounts.length, 1);
  }
});

test('an answer that changes no button leaves the card as it is, so a press that is held on it is not lost', async t => {
  // Nothing is refused; 4K is, which this server does not offer; series are, and this is a film.
  for (const [fourK, may] of [[false, ['movie', 'tv', 'movie4k', 'tv4k']], [false, ['movie', 'tv']], [true, ['movie', 'movie4k']]]) {
    const answer = deferred(), page = await open(t, { cards: true, config: { ...NO_SEARCH, JellyseerrEnable4KRequests: fourK }, answers: { [TRENDING]: feed(film(1)), [ACCOUNT]: () => answer.promise } });
    page.point(page.real(1));
    page.real(1).querySelector('.jellyseerr-split-arrow')?.click();
    const pressed = () => [page.real(1).querySelector('.jellyseerr-request-button'), page.document.querySelector('.jellyseerr-4k-popup button')], before = pressed();
    assert.deepEqual(before.map(Boolean), [true, fourK]);
    answer.resolve(mayRequest(...may));
    await advance(500);
    pressed().forEach((button, at) => assert.equal(button, before[at], JSON.stringify(may)));
  }
});

test('the 4K button that is open under a card the pointer has left goes when that is refused', async t => {
  const answer = deferred(), page = await open(t, { cards: true, config: { ...NO_SEARCH, JellyseerrEnable4KRequests: true }, answers: { [TRENDING]: feed(film(1)), [ACCOUNT]: () => answer.promise } });
  const card = page.real(1), popup = () => page.document.querySelector('.jellyseerr-4k-popup');
  page.point(card);
  card.querySelector('.jellyseerr-split-arrow').click();
  card.querySelector('.cardScalable').dispatchEvent(new page.window.MouseEvent('mouseout', { bubbles: true, relatedTarget: popup() }));
  assert.deepEqual([offered(card), !!popup()], [[], true]);
  answer.resolve(mayRequest('movie', 'tv'));
  await advance(500);
  assert.deepEqual([offered(card), popup()], [[], null]);
});
