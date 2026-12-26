// The Seerr sections on a genre's list page, a person's page and a collection's page, while an administrator changes
// their settings or Seerr itself (docs/rewrite/live.md). Shipped modules on the real core runtime; Seerr's card renderer,
// its user status and the scroll engine are fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred, englishT, jsonResponse } from '../helpers/harness.mjs';
import { liveFixture } from '../helpers/live.mjs';
import { advance } from '../helpers/runtime/clock.mjs';

const RUNTIME = ['core/navigation.js', 'core/session.js', 'core/lifecycle.js', 'core/dom-observer.js', 'core/ui-kit.js', 'core/api-client.js',
  'enhanced/helpers.js', 'jellyseerr/seerr-status.js', 'jellyseerr/request-manager.js', 'jellyseerr/seamless-scroll.js',
  'jellyseerr/discovery/discovery-entry.js', 'jellyseerr/discovery/discovery-filter-utils.js', 'jellyseerr/discovery/discovery-base.js'];
const ORIGIN = 'http://jellyfin.test', API = '/JellyfinEnhanced', SEERR = `${API}/jellyseerr`;
const LIST = '<div class="page libraryPage" id="list"><div class="verticalSection"><div class="itemsContainer"><div class="card" data-id="host"></div></div></div></div>';
const DETAIL = '<div class="page itemDetailPage" id="detail"><div class="detailPageSecondaryContainer"></div></div>';
const TV = `${SEERR}/discover/tv/genre/35`, MOVIES = `${SEERR}/discover/movies/genre/36`, CREDITS = `${SEERR}/person/7/combined_credits`;

/** `answers`: what the server says now, by address (without its query: every query of it); `asked`: what it was asked since the last change. */
async function open(t, { hash, html = LIST, script, answers = {}, config = {}, types = {}, expectedConsoleErrors }) {
  const { live, change } = liveFixture();
  const now = { ...answers }, asked = [];
  const words = {};
  const h = createHarness({ html, url: `${ORIGIN}/web/index.html${hash}`, expectedConsoleErrors,
    JE: { live, internals: {}, pluginConfig: { JellyseerrEnabled: true, JellyseerrShowNetworkDiscovery: true, ...config },
      t: (key, params) => words[key] ?? englishT(key, params) },
    apiClient: { getCurrentUserId: () => 'user-a', serverId: () => 'server-a', accessToken: () => 'token-a', getItem: async (_user, id) => ({ Id: id, Type: types[id] ?? 'Other' }) },
    fetch: async url => {
      const path = url.replace(ORIGIN, '');
      asked.push(path);
      const answer = now[path] ?? now[path.split('?')[0]];
      const value = typeof answer === 'function' ? await answer() : answer;
      return value === undefined ? jsonResponse({ message: `no fixture for ${path}` }, 404) : jsonResponse(value);
    } });
  t.after(() => h.close());
  for (const file of RUNTIME) h.load(file);
  h.JE.requestManager.CONFIG.retry.maxAttempts = 1;
  h.JE.jellyseerrAPI = { streamingRegion: null, checkUserStatus: async () => ({ active: true }), getStreamingRegion: async () => h.JE.jellyseerrAPI.streamingRegion,
    fetchCollectionDetails: async () => now.collection };
  h.JE.jellyseerrUI = { releasePosters() {}, createJellyseerrCard(item) {
    const card = h.document.createElement('div');
    card.className = 'card portraitCard'; card.dataset.id = String(item.id); card.dataset.mediaType = item.mediaType;
    card.textContent = item.title ?? '';
    return card;
  } };
  const engine = { load: null, armed: 0 };
  h.JE.discoveryFilter.setupInfiniteScroll = (_state, _selector, load) => { engine.load = load; engine.armed++; };
  h.JE.discoveryFilter.cleanupScrollObserver = () => { engine.load = null; };
  h.load(`jellyseerr/discovery/${script}.js`);
  await advance(2500);
  const key = script.split('-')[0];
  const page = {
    ...h, now, asked, engine, words,
    section: () => h.document.querySelector(`.jellyseerr-${key}-discovery-section`),
    cards: () => [...(page.section()?.querySelectorAll('.card:not(.jellyseerr-card-placeholder)') ?? [])],
    ids: () => page.cards().map(card => Number(card.dataset.id)),
    find: selector => page.section()?.querySelector(selector) ?? null,
    async tell(what) {
      asked.length = 0;
      if (what.answers) h.JE.requestManager.clearCache();
      change(what);
      await advance(2500);
    },
    async set(values, more = {}) { Object.assign(h.JE.pluginConfig, values); await page.tell({ config: Object.keys(values), ...more }); },
    /** Opens the Filters menu; what its groups are called. */
    groups() {
      page.find('.jellyseerr-filters-btn').click();
      return [...h.document.querySelectorAll('.jellyseerr-menu-group')].map(row => row.dataset.toggle);
    },
    closeMenu() { h.document.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); }
  };
  return page;
}
const feed = (mediaType, totalPages, ...items) => ({ totalPages, results: items.map(item => typeof item === 'number' ? { id: item, mediaType } : { mediaType, ...item }) });
const GENRE = {
  [`${API}/genre/g1`]: { id: 'g1', name: 'Comedy', type: 'Genre' }, [`${API}/tmdb/genres/tv`]: [{ id: 35, name: 'Comedy' }], [`${API}/tmdb/genres/movie`]: [{ id: 36, name: 'Comedy' }],
  [`${TV}?page=1`]: feed('tv', 3, 1, 2), [`${MOVIES}?page=1`]: feed('movie', 3, 11, 12),
  [`${TV}?page=2`]: feed('tv', 3, 3), [`${MOVIES}?page=2`]: feed('movie', 3, 13), [`${TV}?page=3`]: feed('tv', 3), [`${MOVIES}?page=3`]: feed('movie', 3)
};
const genre = (t, options = {}) => open(t, { hash: '#/list?genreId=g1', script: 'genre-discovery', ...options, answers: { ...GENRE, ...options.answers } });
const person = (t, options = {}) => open(t, { hash: '#/details?id=p1', html: DETAIL, script: 'person-discovery', types: { p1: 'Person' }, ...options,
  answers: { [`${API}/person/p1`]: { name: 'Ann', tmdbId: '7' }, [CREDITS]: { cast: [{ id: 1, mediaType: 'movie' }, { id: 2, mediaType: 'tv' }, { id: 3, mediaType: 'movie' }], crew: [] }, ...options.answers } });
const part = (id, more = {}) => ({ id, mediaType: 'movie', title: `Part ${id}`, ...more });
const collection = (t, options = {}) => open(t, { hash: '#/details?id=b1', html: DETAIL, script: 'collection-discovery', types: { b1: 'BoxSet' }, ...options,
  answers: { [`${API}/boxset/b1`]: { name: 'Saga', tmdbId: '9' }, collection: { parts: [part(1, { mediaInfo: { status: 5 } }), part(2), part(3)] }, ...options.answers } });

for (const [name, start, setting, shown] of [
  ['genre', genre, 'JellyseerrShowGenreDiscovery', [1, 11, 2, 12]],
  ['person', person, 'JellyseerrShowPersonDiscovery', [2, 1, 3]],
  ['collection', collection, 'JellyseerrShowCollectionDiscovery', [2, 3]]
]) {
  test(`a ${name}'s section goes with its setting and with Seerr, asks nothing while off, and comes back`, async t => {
    const h = await start(t, { config: { [setting]: true } });
    assert.deepEqual(h.ids(), shown);
    for (const switched of [setting, 'JellyseerrEnabled']) {
      await h.set({ [switched]: false });
      assert.equal(h.section(), null);
      assert.equal(h.document.querySelector('.jellyseerr-discovery-section, .je-join'), null);
      assert.deepEqual(h.asked, []);
      await h.set({ [switched]: true });
      assert.deepEqual(h.ids(), shown);
      assert.equal(h.document.querySelectorAll('.jellyseerr-discovery-section').length, 1);
    }
  });
  test(`another section's setting leaves a ${name}'s section alone`, async t => {
    const h = await start(t, { config: { [setting]: true } });
    const section = h.section(), header = h.find('.jellyseerr-discovery-header');
    await h.set({ JellyseerrShowTagDiscovery: false });
    assert.equal(h.section(), section);
    assert.equal(h.find('.jellyseerr-discovery-header'), header);
    assert.deepEqual(h.asked, []);
  });
}

test('titles in the library and blocklisted ones go and come back in their places, without a request', async t => {
  const h = await genre(t, { answers: { [`${TV}?page=1`]: feed('tv', 3, 1, { id: 2, mediaInfo: { status: 5, jellyfinMediaId: 'j2' } }), [`${MOVIES}?page=1`]: feed('movie', 3, { id: 11, mediaInfo: { status: 6 } }, 12) } });
  assert.deepEqual(h.ids(), [1, 11, 2, 12]);
  const [first] = h.cards(), section = h.section();
  const says = () => h.find('.jellyseerr-discovery-summary')?.textContent ?? null;
  assert.equal(says(), null);
  await h.set({ JellyseerrExcludeLibraryItems: true });
  assert.deepEqual(h.ids(), [1, 11, 12]);
  assert.equal(says(), 'Not in the library');
  await h.set({ JellyseerrExcludeBlocklistedItems: true });
  assert.deepEqual(h.ids(), [1, 12]);
  await h.set({ JellyseerrExcludeLibraryItems: false, JellyseerrExcludeBlocklistedItems: false });
  assert.deepEqual(h.ids(), [1, 11, 2, 12]);
  assert.equal(says(), null);
  assert.equal(h.cards()[0], first, 'a title that stays is the same card');
  assert.equal(h.section(), section);
  assert.deepEqual(h.asked, []);
  assert.ok(h.engine.load, 'and the list is read on');
});

test('a person\'s titles in the library go and come back too', async t => {
  const h = await person(t, { answers: { [CREDITS]: { cast: [{ id: 1, mediaType: 'movie', mediaInfo: { status: 5, jellyfinMediaId: 'j1' } }, { id: 2, mediaType: 'tv' }, { id: 3, mediaType: 'movie' }], crew: [] } } });
  const kept = h.cards().find(card => card.dataset.id === '3');
  await h.set({ JellyseerrExcludeLibraryItems: true });
  assert.deepEqual(h.ids(), [2, 3]);
  await h.set({ JellyseerrExcludeLibraryItems: false });
  assert.deepEqual(h.ids(), [2, 1, 3]);
  assert.equal(h.cards()[2], kept);
  assert.deepEqual(h.asked, []);
});

test('with other answers of Seerr the pages that are read say what they say now, in place', async t => {
  const h = await genre(t);
  await h.engine.load({ deficitPx: 10, pageBudget: 2 });
  assert.deepEqual(h.ids(), [1, 11, 2, 12, 3, 13]);
  const [first] = h.cards(), section = h.section();
  // One title is excluded by its tag now, one has a new state, and one is new.
  h.now[`${TV}?page=1`] = feed('tv', 3, 4, 1);
  h.now[`${MOVIES}?page=1`] = feed('movie', 3, 11, { id: 12, mediaInfo: { status: 2 }, title: 'Requested' });
  await h.tell({ answers: true });
  assert.deepEqual(h.ids(), [1, 11, 12, 3, 13, 4]);
  assert.equal(h.cards()[2].textContent, 'Requested');
  assert.equal(h.cards()[0], first);
  assert.equal(h.section(), section);
  assert.deepEqual(h.asked.filter(path => /page=/.test(path)).sort(), [`${MOVIES}?page=1`, `${MOVIES}?page=2`, `${TV}?page=1`, `${TV}?page=2`]);
  assert.ok(h.engine.load);
});

test('a person\'s titles and a collection\'s missing films are those of now', async t => {
  const h = await person(t);
  h.now[CREDITS] = { cast: [{ id: 3, mediaType: 'movie' }, { id: 5, mediaType: 'movie' }], crew: [] };
  await h.tell({ answers: true });
  assert.deepEqual(h.ids(), [3, 5]);
  const b = await collection(t);
  assert.match(b.section().textContent, /Missing from Saga \(1\/3\)/);
  const answer = deferred();
  const { collection: before } = b.now;
  b.JE.jellyseerrAPI.fetchCollectionDetails = () => answer.promise;
  await b.tell({ answers: true });
  assert.deepEqual(b.ids(), [2, 3], 'the one there stays until the new one is in');
  answer.resolve({ parts: before.parts.map(one => one.id === 2 ? part(2, { mediaInfo: { status: 5 } }) : one) });
  await advance(2500);
  assert.deepEqual(b.ids(), [3]);
  assert.match(b.section().textContent, /Missing from Saga \(2\/3\)/);
  b.JE.jellyseerrAPI.fetchCollectionDetails = async () => ({ parts: [part(1, { mediaInfo: { status: 5 } })] });
  await b.tell({ answers: true });
  assert.equal(b.section(), null, 'nothing is missing now');
});

test('a section Seerr has nothing for any more goes, and one it had nothing for comes', async t => {
  const h = await genre(t, { answers: { [`${TV}?page=1`]: feed('tv', 1), [`${MOVIES}?page=1`]: feed('movie', 1) } });
  assert.equal(h.section(), null);
  h.now[`${TV}?page=1`] = feed('tv', 1, 1);
  await h.tell({ answers: true });
  assert.deepEqual(h.ids(), [1]);
  h.now[`${TV}?page=1`] = feed('tv', 1);
  await h.tell({ answers: true });
  assert.equal(h.section(), null);
});

test('answers of two changes: the later ones are shown, whichever come last', async t => {
  const h = await genre(t);
  const slow = deferred();
  h.now[`${TV}?page=1`] = () => slow.promise;
  await h.tell({ answers: true });
  h.now[`${TV}?page=1`] = feed('tv', 3, 7);
  await h.tell({ answers: true });
  assert.deepEqual(h.ids(), [11, 12, 7]);
  slow.resolve(feed('tv', 3, 99));
  await advance(2500);
  assert.deepEqual(h.ids(), [11, 12, 7]);
});

test('a change while the list is asked for in a new order leaves it usable', async t => {
  const h = await genre(t);
  const slow = deferred();
  h.now[TV] = () => slow.promise; h.now[MOVIES] = feed('movie', 1, 12, 11);
  h.find('.jellyseerr-sort-btn').click();
  h.document.querySelector('.jellyseerr-sort-menu .actionSheetMenuItem[data-id="vote_average.desc"]').click();
  await advance(100);
  const list = h.find('.itemsContainer');
  assert.equal(list.getAttribute('aria-busy'), 'true');
  h.now[TV] = feed('tv', 1, 2, 1);
  await h.set({ JellyseerrExcludeLibraryItems: true });
  assert.equal(list.getAttribute('aria-busy'), null);
  assert.ok(!list.inert);
  assert.deepEqual(h.ids(), [2, 12, 1, 11]);
});

test('the words of a section are those of the new language, and its titles stay', async t => {
  const h = await genre(t);
  const cards = h.cards();
  h.words.discovery_more_in_genre = 'Mehr Komödie';
  h.words.discovery_filters = 'Filter (de)';
  await h.tell({ words: true });
  assert.equal(h.find('.jellyseerr-filters-name').textContent, 'Filter (de)');
  assert.equal(h.document.querySelectorAll('.jellyseerr-discovery-header').length, 1);
  assert.equal(h.section().querySelectorAll('.jellyseerr-filter-btn').length, 3);
  assert.deepEqual(h.cards(), cards);
});

// The filters.
const SWITCHES = { JellyseerrFilterYear: 'year', JellyseerrFilterScore: 'score', JellyseerrFilterVotes: 'votes', JellyseerrFilterRuntime: 'runtime', JellyseerrFilterGenres: 'genres',
  JellyseerrFilterLanguage: 'language', JellyseerrFilterContentRating: 'rating', JellyseerrFilterStreaming: 'services', JellyseerrFilterKeywords: 'keywords' };
test('each filter goes from the menu with its setting and comes back, without the list being asked for again', async t => {
  const h = await genre(t);
  const all = h.groups(); h.closeMenu();
  assert.ok(all.length >= 9, String(all));
  for (const [name, group] of Object.entries(SWITCHES)) {
    assert.ok(all.includes(group), group);
    await h.set({ [name]: false });
    const left = h.groups(); h.closeMenu();
    assert.ok(!left.includes(group), `${group} with ${name} off`);
    await h.set({ [name]: true });
    assert.deepEqual(h.groups(), all); h.closeMenu();
    assert.deepEqual(h.asked, []);
  }
  assert.deepEqual(h.ids(), [1, 11, 2, 12]);
});

test('a filter that is set and then switched off narrows nothing any more: the list, the line and the address say so', async t => {
  const h = await genre(t, { hash: '#/list?genreId=g1&serverId=s&jeScore=7..&jeVotes=100..' , answers: { [TV]: feed('tv', 1, 2), [MOVIES]: feed('movie', 1, 12) } });
  delete h.now[`${TV}?page=1`]; delete h.now[`${MOVIES}?page=1`];
  assert.equal(h.section().querySelectorAll('.jellyseerr-filters-token').length, 2);
  assert.match(h.window.location.hash, /jeScore/);
  await h.set({ JellyseerrFilterScore: false });
  assert.equal(h.section().querySelectorAll('.jellyseerr-filters-token').length, 1);
  assert.equal(h.window.location.hash.split('#').at(-1), 'jeVotes=100..');
  assert.ok(h.asked.some(path => path.startsWith(TV)) && h.asked.every(path => !/voteAverage/.test(path)));
  await h.set({ JellyseerrFilterYear: false });
  assert.deepEqual(h.asked, [], 'one that is not set changes nothing in the list');
});

test('a person\'s roles go with their setting', async t => {
  const h = await person(t, { answers: { [CREDITS]: { cast: [{ id: 1, mediaType: 'movie' }], crew: [{ id: 3, mediaType: 'movie', department: 'Directing', job: 'Director' }] } } });
  assert.ok(h.groups().includes('role')); h.closeMenu();
  await h.set({ JellyseerrFilterRole: false });
  assert.ok(!h.groups().includes('role')); h.closeMenu();
  await h.set({ JellyseerrFilterRole: true });
  assert.ok(h.groups().includes('role'));
});

test('an open Filters menu stays while its settings change, and goes with Seerr', async t => {
  const h = await genre(t);
  h.groups();
  const menu = h.document.querySelector('.jellyseerr-menu-group');
  await h.set({ JellyseerrFilterScore: false, JellyseerrExcludeLibraryItems: true });
  assert.ok(menu.isConnected);
  h.closeMenu();
  await h.set({ JellyseerrExcludeBlocklistedItems: true });
  assert.ok(h.find('.jellyseerr-discovery-summary'), 'taken up once it is closed');
  assert.ok(!h.groups().includes('score'));
  await h.set({ JellyseerrEnabled: false });
  assert.equal(h.section(), null);
  assert.equal(h.document.querySelector('.jellyseerr-menu-group'), null);
});

test('titles narrowed to a service are asked for again when the region is another', async t => {
  const h = await genre(t, { hash: '#/list?genreId=g1&serverId=s&jeServices=8:Netflix', config: { DEFAULT_REGION: 'US' }, answers: { [TV]: feed('tv', 1, 2), [MOVIES]: feed('movie', 1, 12) } });
  await h.set({ DEFAULT_REGION: 'DE' });
  assert.ok(h.asked.length > 0 && h.asked.every(path => /watchRegion=DE/.test(path)), String(h.asked));
  h.JE.jellyseerrAPI.streamingRegion = 'FR';
  await h.set({ ElsewhereUseSeerrRegion: true });
  assert.ok(h.asked.length > 0 && h.asked.every(path => /watchRegion=FR/.test(path)), String(h.asked));
  await h.set({ DEFAULT_REGION: 'US' });
  assert.deepEqual(h.asked, []);
});
