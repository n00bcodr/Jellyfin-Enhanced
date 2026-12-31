// Recommendations through their shipped scripts in component order, on the real core runtime and
// shared helpers. Only Seerr's card renderer, status and slider calls are fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHarness, deferred, englishT, jsonResponse, jsRoot, plain } from '../helpers/harness.mjs';
import { keptFixture, liveFixture } from '../helpers/live.mjs';

const ORDER = JSON.parse(readFileSync(resolve(jsRoot, 'component-scripts.json'), 'utf8'));
const FEATURE = ORDER.filter(path => path.startsWith('jellyseerr/recommendations/'));
const RUNTIME = ['core/navigation.js', 'core/session.js', 'core/lifecycle.js', 'core/dom-observer.js', 'core/ui-kit.js',
  'core/api-client.js', 'enhanced/helpers.js', 'jellyseerr/seerr-status.js', 'jellyseerr/request-manager.js',
  'jellyseerr/seamless-scroll.js', 'jellyseerr/discovery/discovery-entry.js', 'jellyseerr/discovery/discovery-filter-utils.js'];
const ORIGIN = 'http://jellyfin.test';
const DISCOVER = '/JellyfinEnhanced/jellyseerr/discover';
const HOME = '<div class="mainAnimatedPages"><div class="page mainAnimatedPage" id="indexPage"><div class="tabContent is-active" id="tab"></div><div class="tabContent" id="other"></div></div></div><div class="jellyfinEnhancedSection"></div>';
const ROW_PATHS = ['trending', 'movies', 'tv', 'movies/upcoming', 'tv/upcoming'].map(path => `${DISCOVER}/${path}?page=1`);

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
async function until(condition, label = 'condition') {
  const deadline = performance.now() + 3000;
  while (!condition() && performance.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(condition(), `${label} was not reached`);
}
const feed = (ids, mediaType, totalPages = 3) => ({ results: ids.map(id => ({ id, mediaType })), totalPages });

function setup(t, { hash = '#/home', config = {}, routes = [], genres = async () => [{ id: 7, name: 'Comedy', backdrops: ['/b.jpg'] }], html = HOME, expectedConsoleErrors } = {}) {
  const who = { user: 'user-a', server: 'server-a' };
  const calls = [];
  const observers = [];
  const table = new Map([...ROW_PATHS.map(path => [path, feed([1], 'movie')]), ...routes]);
  class ResizeObserverFixture {
    constructor() { this.connected = false; observers.push(this); }
    observe() { this.connected = true; }
    disconnect() { this.connected = false; }
  }
  const h = createHarness({
    html, url: `${ORIGIN}/web/index.html${hash}`, expectedConsoleErrors,
    // The page's own modules are being loaded, as when the loader runs their group: they show the page themselves.
    JE: { internals: {}, loader: { state: () => ({ recommendations: 'loading' }), openPage: async (id, show) => { show()(); return true; }, prefetch() {} }, pluginConfig: { RecommendationsPageEnabled: true, ...config }, t: englishT, cdn: { selfhst: file => `/cdn/${file}` } },
    globals: { ResizeObserver: ResizeObserverFixture },
    apiClient: { getCurrentUserId: () => who.user, serverId: () => who.server, accessToken: () => `token-${who.user}` },
    fetch: async (url, options) => {
      const path = url.replace(ORIGIN, '');
      calls.push({ path, user: who.user, signal: options.signal });
      const answer = table.get(path);
      if (answer === undefined) return jsonResponse({ message: `no fixture for ${path}` }, 404);
      const value = typeof answer === 'function' ? await answer(who) : await answer;
      if (value instanceof Error) throw value;
      if (typeof value?.text === 'function') return value;
      return jsonResponse(value);
    }
  });
  t.after(() => h.close());
  h.window.scrollTo = () => {};
  // Component order puts native tabs and helpers first; the fixture stands in for the tab strip.
  const tabs = [];
  h.JE.nativeTabs = { register: (...args) => tabs.push(args) };
  for (const file of RUNTIME) h.load(file);
  h.JE.requestManager.CONFIG.retry.maxAttempts = 1;
  const sliders = [];
  h.JE.jellyseerrAPI = { fetchGenreSlider: async (type, onFresh) => { sliders.push({ type, user: who.user }); return genres(type, onFresh); } };
  h.JE.jellyseerrUI = {
    createJellyseerrCard(item) {
      const card = h.document.createElement('div');
      card.className = 'card';
      card.dataset.id = String(item.id);
      return card;
    },
    releasePosters() {}
  };
  const armed = { count: 0, load: null, state: null };
  h.JE.discoveryFilter.setupInfiniteScroll = (state, selector, load) => { armed.count++; armed.load = load; armed.state = state; armed.selector = selector; };
  h.JE.discoveryFilter.cleanupScrollObserver = () => { armed.load = null; };
  const load = (files = FEATURE) => { for (const file of files) h.load(file); return h.JE.internals.recommendationsPage; };
  const switchUser = (user, server = who.server) => { who.user = user; who.server = server; h.JE.session.checkNow('test'); };
  return { ...h, who, calls, table, tabs, sliders, armed, observers, load, switchUser,
    page: () => h.document.querySelector('#je-recommendations-page'),
    category: () => h.document.querySelector('#je-recommendations-category-page'),
    categoryCards: () => [...h.document.querySelectorAll('#je-recommendations-category-container .card')].map(card => Number(card.dataset.id)) };
}
/** Every row of a page has its answer: nothing says any more that it is loading. */
const allThere = container => !!container?.querySelector('.je-recommendations-section') && !container.querySelector('.je-reco-rows > [role="status"][aria-label]');
const sections = root => [...root.querySelectorAll('.je-recommendations-section h2')].map(heading => heading.textContent);

test('the standalone page renders every row, genre row and tile row in order, and skips empty rows', async t => {
  const h = setup(t, { hash: '#/recommendations', routes: [[ROW_PATHS[4], feed([], 'tv')]] });
  h.load();
  await until(() => h.page()?.querySelector('.je-recommendations-section'), 'rows');
  const root = h.document.querySelector('#je-recommendations-container');
  assert.deepEqual(sections(root), ['Trending', 'Popular Movies', 'Popular TV Shows', 'Upcoming Movies', 'Movie Genres', 'TV Show Genres', 'Studios', 'Networks']);
  assert.equal(root.querySelector('h1 .je-page-name').textContent, 'Seerr Recommendations');
  assert.match(root.querySelector('h1 img.je-page-icon').getAttribute('src'), /seerr\.svg/, 'the logo of its link in the menu');
  assert.equal(root.querySelector('[role="status"]:not([hidden])'), null, 'the skeleton is gone');
  assert.equal(h.document.querySelector('.je-nav-recommendations-item .navMenuOptionText').textContent, 'Seerr Recommendations');
  assert.equal(h.document.querySelector('#indexPage').classList.contains('hide'), true);
});

test('each row is drawn in its place when its own answer is there, and the page waits for none of them', async t => {
  const rows = ROW_PATHS.map(() => deferred()), genres = { movie: deferred(), tv: deferred() };
  const h = setup(t, { hash: '#/recommendations', routes: ROW_PATHS.map((path, i) => [path, () => rows[i].promise]), genres: type => genres[type].promise });
  h.load();
  await until(() => h.calls.filter(call => ROW_PATHS.includes(call.path)).length >= 4, 'the rows asked for');
  const root = h.document.querySelector('.je-reco-rows');
  const headings = () => [...root.querySelectorAll('h2')].map(heading => heading.textContent);
  const drawn = () => sections(root);
  const all = headings();
  assert.deepEqual(all, ['Trending', 'Popular Movies', 'Popular TV Shows', 'Upcoming Movies', 'Upcoming TV Shows', 'Movie Genres', 'TV Show Genres', 'Studios', 'Networks']);
  // A failed row and a list of genres alone are not a page yet.
  rows[1].resolve(new Error('down'));
  genres.tv.resolve([{ id: 7, name: 'Comedy', backdrops: [] }]);
  await tick(); await tick();
  assert.deepEqual(drawn(), []);
  // The first titles: they are shown, with everything else that is known, while the others still shimmer in their places.
  rows[2].resolve(feed([33], 'tv'));
  await until(() => root.querySelector('.card[data-id="33"]'), 'the first row');
  assert.deepEqual(drawn(), ['Popular Movies', 'Popular TV Shows', 'TV Show Genres', 'Studios', 'Networks']);
  assert.deepEqual(headings(), all, 'nothing moved');
  assert.ok(root.querySelector('[role="status"][aria-label]'), 'still said to be loading');
  const kept = root.querySelector('.card[data-id="33"]');
  rows[0].resolve(feed([1], 'movie')); rows[3].resolve(feed([4], 'movie')); rows[4].resolve(feed([], 'tv')); genres.movie.resolve([{ id: 8, name: 'Drama', backdrops: [] }]);
  await until(() => !root.querySelector('[role="status"][aria-label]'), 'everything');
  assert.deepEqual(drawn(), all.filter(title => title !== 'Upcoming TV Shows'));
  assert.equal(root.querySelector('.je-skeleton-row'), null);
  assert.equal(root.querySelector('.card[data-id="33"]'), kept, 'a drawn row is not drawn again');
});

test('rows answered together come into the page together, and are measured before any of them is changed', async t => {
  const rows = ROW_PATHS.map(() => deferred());
  const h = setup(t, { hash: '#/recommendations', routes: ROW_PATHS.map((path, i) => [path, () => rows[i].promise]) });
  const steps = [];
  const { HTMLElement: element, DOMTokenList: tokens } = h.window;
  Object.defineProperty(element.prototype, 'clientWidth', { configurable: true, get() { if (this.classList.contains('emby-scroller')) steps.push('measure'); return 0; } });
  const toggle = tokens.prototype.toggle;
  tokens.prototype.toggle = function (name, ...rest) { if (name === 'je-fade-r') steps.push('change'); return toggle.call(this, name, ...rest); };
  h.load();
  await until(() => h.calls.filter(call => ROW_PATHS.includes(call.path)).length >= 4, 'the rows asked for');
  // One delivery of records is one time the page was changed, and laid out by Jellyfin's scrollers.
  const deliveries = [];
  const root = h.document.querySelector('.je-reco-rows');
  new h.window.MutationObserver(records => {
    const added = records.flatMap(record => [...record.addedNodes]).filter(node => node.querySelector?.('.card[data-id]'));
    if (added.length) deliveries.push(added.length);
  }).observe(root, { childList: true });
  rows.forEach((row, i) => row.resolve(feed([i + 1], 'movie')));
  await until(() => !root.querySelector('[role="status"][aria-label]') && steps.filter(step => step === 'change').length === 9, 'the page');
  assert.equal(deliveries.reduce((sum, count) => sum + count, 0), 5);
  // (The fifth is asked for when one of the first four has its answer.)
  assert.ok(deliveries.length <= 2, `the five rows came in ${deliveries.length} steps`);
  const changes = steps.join(' ').match(/measure change/g).length;
  assert.ok(changes <= deliveries.length + 1, `nine rows were laid out ${changes} times`);
});

test('a row whose answer comes after another user signed in is not drawn', async t => {
  const late = deferred();
  const h = setup(t, { hash: '#/recommendations', routes: [[ROW_PATHS[0], who => (who.user === 'user-a' ? late.promise : feed([2], 'movie'))]] });
  h.load();
  await until(() => h.page()?.querySelector('.je-recommendations-section .card'), 'the first rows');
  h.switchUser('user-b');
  late.resolve(feed([666], 'movie'));
  await tick(); await tick();
  assert.equal(h.document.querySelector('.card'), null);
});

test('DISCOVERY-RECOMMENDATIONS-001: an identity change empties every surface and forgets the account', async t => {
  const h = setup(t, { hash: '#/recommendations' });
  const P = h.load();
  await until(() => h.page()?.querySelector('.je-recommendations-section'), 'rows');
  const tab = h.document.createElement('div');
  h.document.querySelector('#tab').appendChild(tab);
  P.renderForCustomTab(tab);
  await until(() => tab.querySelector('.card[data-id="1"]'), 'second host');
  assert.equal(P.MOVIE_GENRES.length, 1);
  h.switchUser('user-b');
  assert.equal(P.state.pageVisible, false);
  assert.equal(h.document.querySelector('#je-recommendations-container').children.length, 0);
  assert.equal(tab.children.length, 0, 'no previous-account card stays in a retained container');
  assert.deepEqual(plain(P.MOVIE_GENRES), []);
  await P.fetchGenreSlider('movie');
  assert.deepEqual(h.sliders.map(call => call.user), ['user-a', 'user-a', 'user-b'], 'the slider is fetched again for the new account');
});

test('rows landing after the identity changed render nothing, even when the account returns', async t => {
  const pending = deferred();
  const h = setup(t, { hash: '#/recommendations', routes: [[ROW_PATHS[0], pending.promise]] });
  const P = h.load();
  await until(() => h.calls.length >= 5, 'rows requested');
  h.switchUser('user-b');
  h.switchUser('user-a');
  pending.resolve(feed([666], 'movie'));
  await tick();
  await tick();
  assert.equal(h.document.querySelector('[data-id="666"]'), null);
  assert.equal(P.state.renders.size, 0);
});

test('an identity change closes the category page, ends its requests and resets its filter and sort', async t => {
  const pending = deferred();
  const h = setup(t, { routes: [[`${DISCOVER}/trending?page=1`, pending.promise]] });
  const P = h.load();
  // (The page's filters are one module, shared by its categories: upstream d617312f.)
  h.JE.discoveryFilter.setFilterMode('recommendations', 'tv');
  h.JE.discoveryFilter.setSortMode('recommendationsCategory', 'release_date.asc');
  P.showCategoryPage('trending');
  await until(() => h.calls.some(call => call.path.endsWith('trending?page=1')), 'page 1');
  const { signal } = h.calls.find(call => call.path.endsWith('trending?page=1'));
  h.switchUser('user-b');
  assert.equal(signal.aborted, true);
  assert.equal(P.state.categoryPageVisible, false);
  assert.equal(h.category().classList.contains('hide'), true);
  assert.equal(h.JE.discoveryFilter.getFilterMode('recommendations'), 'mixed');
  assert.equal(h.JE.discoveryFilter.getSortMode('recommendationsCategory'), '');
  pending.resolve(feed([666], 'movie'));
  await tick();
  assert.equal(h.document.querySelector('[data-id="666"]'), null);
});

test('DISCOVERY-RECOMMENDATIONS-002: opening the page does not cancel the tab rendering beside it', async t => {
  const rows = deferred();
  const h = setup(t, { routes: [[ROW_PATHS[0], rows.promise]] });
  const P = h.load();
  const tab = h.document.createElement('div');
  h.document.querySelector('#tab').appendChild(tab);
  P.renderForCustomTab(tab);
  await until(() => h.calls.length >= 5, 'tab rows requested');
  P.showPage();
  await tick();
  P.hidePage();
  rows.resolve(feed([5], 'movie'));
  await until(() => tab.querySelector('.card[data-id="5"]'), 'the tab finishes its own render');
  assert.equal(tab.querySelector('[role="status"]:not([hidden])'), null, 'no skeleton is left behind');
});

test('DISCOVERY-RECOMMENDATIONS-003: hiding the page ends its render, observers and sticky tracking', async t => {
  const h = setup(t, { hash: '#/recommendations' });
  const P = h.load();
  await until(() => h.page()?.querySelector('.je-recommendations-section'), 'rows');
  const connected = () => h.observers.filter(observer => observer.connected).length;
  assert.ok(connected() > 0);
  P.hidePage();
  assert.equal(connected(), 0);
  assert.equal(P.state.renders.size, 0);
  assert.equal(h.document.querySelector('#je-recommendations-container').children.length, 0);
});

test('a render bound to a removed container ends instead of filling it, and the next render clears it', async t => {
  const rows = deferred();
  const h = setup(t, { routes: [[ROW_PATHS[0], rows.promise]] });
  const P = h.load();
  const gone = h.document.createElement('div');
  h.document.body.appendChild(gone);
  P.renderInto(gone);
  await until(() => h.calls.length >= 5, 'rows requested');
  gone.remove();
  rows.resolve(feed([5], 'movie'));
  await tick();
  await tick();
  assert.equal(gone.querySelector('.card'), null);
  assert.equal(P.state.renders.size, 0);
  assert.doesNotThrow(() => P.renderForCustomTab(null));
});

test('DISCOVERY-RECOMMENDATIONS-017: navigation ends a render whose host dropped its container, and two hosts keep their own results', async t => {
  const h = setup(t);
  const P = h.load();
  const plugin = h.document.createElement('div');
  plugin.id = 'je-recommendations-container';
  h.document.body.prepend(plugin);
  P.renderInto(plugin);
  await until(() => plugin.querySelector('.je-recommendations-section'), 'plugin host');
  P.showPage();
  await until(() => h.page().querySelector('.je-recommendations-section'), 'standalone page');
  assert.ok(plugin.querySelector('.je-recommendations-section'), 'the page renders into its own container, not the first with that id');
  assert.equal(P.state.renders.size, 2);
  plugin.remove();
  h.window.location.hash = '#/home';
  await until(() => P.state.renders.size === 0, 'both renders ended');
});

function customTab(t, config, options = {}) {
  const h = setup(t, { config: { RecommendationsUseCustomTabs: true, ...config }, ...options });
  h.document.querySelector('#tab').innerHTML = '<div class="jellyfinenhanced recommendations hide"></div>';
  h.load();
  return h;
}
const marker = h => h.document.querySelector('#tab .jellyfinenhanced.recommendations');
/** Two after-paint turns: the tab observer and the reconciliation it schedules have run. */
const settled = h => new Promise(resolve => h.JE.core.dom.afterNextPaint(() => h.JE.core.dom.afterNextPaint(resolve)));

test('custom tab mounts into the active container and keeps the sidebar link out of the way', async t => {
  const h = customTab(t);
  await until(() => marker(h).querySelector('.je-recommendations-section'), 'rows');
  assert.equal(marker(h).classList.contains('hide'), false);
  assert.equal(marker(h).firstElementChild.id, 'je-recommendations-container-tab');
  assert.equal(h.document.querySelector('.je-nav-recommendations-item'), null);
});

// Upstream c165a07b (#1064): selecting another Home tab and coming back reloaded every row.
test('a tab hidden behind another Home tab keeps its rows and does not load them again', async t => {
  const h = customTab(t);
  await until(() => marker(h).querySelector('.je-recommendations-section'), 'first mount');
  const P = h.JE.internals.recommendationsPage;
  const tab = h.document.querySelector('#tab');
  const child = marker(h).firstElementChild;
  const requests = h.calls.length;
  tab.classList.remove('is-active');
  await settled(h);
  assert.equal(marker(h).firstElementChild, child);
  assert.ok(child.querySelector('.je-recommendations-section'), 'rows stay in the hidden tab');
  assert.equal(P.state.renders.size, 1);
  tab.classList.add('is-active');
  await settled(h);
  assert.equal(marker(h).firstElementChild, child);
  assert.equal(h.document.querySelectorAll('#je-recommendations-container-tab').length, 1);
  assert.equal(h.calls.length, requests, 'no row is requested again');
});

test('DISCOVERY-RECOMMENDATIONS-003: a tab whose page was dropped holds no work, and a new page mounts again', async t => {
  const h = customTab(t);
  await until(() => marker(h).querySelector('.je-recommendations-section'), 'first mount');
  const P = h.JE.internals.recommendationsPage;
  const old = marker(h);
  const tab = h.document.querySelector('#tab');
  old.remove();
  await until(() => P.state.renders.size === 0, 'dropped tab disposed');
  assert.equal(old.children.length, 0);
  assert.equal(h.observers.filter(observer => observer.connected).length, 0);
  tab.innerHTML = '<div class="jellyfinenhanced recommendations hide"></div>';
  await until(() => marker(h).querySelector('.je-recommendations-section'), 'remount');
  assert.equal(h.document.querySelectorAll('#je-recommendations-container-tab').length, 1);
});

test('DISCOVERY-RECOMMENDATIONS-003: leaving home ends a tab render still in flight', async t => {
  const rows = deferred();
  const h = customTab(t, {}, { routes: [[ROW_PATHS[0], rows.promise]] });
  await until(() => h.calls.length >= 5, 'rows requested');
  const { signal } = h.calls.find(call => call.path === ROW_PATHS[0]);
  h.window.location.hash = '#/list';
  await until(() => signal.aborted, 'request ended');
  rows.resolve(feed([5], 'movie'));
  await tick();
  assert.equal(h.document.querySelector('[data-id="5"]'), null);
});

test('a category opened from a tab keeps the tab rows behind it, and Back shows them without loading again', async t => {
  const h = customTab(t, {}, { routes: [[`${DISCOVER}/trending?page=1`, feed([1], 'movie', 1)]] });
  await until(() => marker(h).querySelector('.je-recommendations-section'), 'first mount');
  const P = h.JE.internals.recommendationsPage;
  const child = marker(h).firstElementChild;
  await P.showCategoryPage('trending');
  await settled(h);
  assert.equal(h.document.querySelector('#indexPage').classList.contains('hide'), true);
  assert.equal(marker(h).firstElementChild, child);
  const requests = h.calls.length;
  h.document.querySelector('#je-recommendations-category-back').click();
  await until(() => !h.document.querySelector('#indexPage').classList.contains('hide'), 'home shown after Back');
  await settled(h);
  assert.equal(marker(h).firstElementChild, child);
  assert.ok(child.querySelector('.je-recommendations-section'));
  assert.equal(h.calls.length, requests, 'no row is requested again');
});

test('a tab mounted for one account remounts for the next', async t => {
  const h = customTab(t);
  await until(() => marker(h).querySelector('.je-recommendations-section'), 'first mount');
  const before = h.calls.length;
  h.switchUser('user-b');
  assert.equal(marker(h).children.length, 0);
  h.document.body.appendChild(h.document.createElement('div')); // The router's next change.
  await until(() => marker(h).querySelector('.je-recommendations-section'), 'second mount');
  assert.ok(h.calls.slice(before).every(call => call.user === 'user-b'));
});

test('a native tab registers its own panel with the page title and icon', async t => {
  const h = setup(t, { config: { RecommendationsUseNativeTab: true } });
  h.load();
  assert.equal(h.tabs.length, 1);
  const [id, title, mount, icon] = h.tabs[0];
  assert.deepEqual([id, title, icon], ['recommendations', 'Seerr Recommendations', 'auto_awesome']);
  const panel = h.document.createElement('div');
  mount(panel);
  assert.equal(panel.firstElementChild.className, 'jellyfinenhanced recommendations');
  h.document.querySelector('#tab').appendChild(panel);
  await until(() => panel.querySelector('.je-recommendations-section'), 'native tab rows');
  assert.equal(h.document.querySelector('.je-nav-recommendations-item'), null);
});

test('the custom tab entry stays inert unless the page and one host are enabled', t => {
  const h = setup(t, {});
  h.load();
  assert.equal(h.tabs.length, 0);
  assert.equal([...h.document.head.querySelectorAll('style')].some(style => style.textContent.includes('.jellyfinenhanced.recommendations')), false);
});

test('Plugin Pages keep the page link hidden from the sidebar and render through the public facade', async t => {
  const html = `${HOME}<div class="mainDrawer-scrollContainer"><a is="emby-linkbutton" data-itemid="Jellyfin.Plugin.JellyfinEnhanced.RecommendationsPage"></a></div><div id="host"></div>`;
  const h = setup(t, { html, config: { RecommendationsUsePluginPages: true } });
  const P = h.load();
  assert.equal(h.document.querySelector('.je-nav-recommendations-item'), null);
  P.showPage();
  assert.equal(h.page(), null, 'the Plugin Page owns this route');
  const host = h.document.querySelector('#host');
  h.JE.recommendationsPage.renderForCustomTab(host);
  await until(() => host.querySelector('.je-recommendations-section'), 'plugin page rows');
});

test('the sidebar link opens the standalone page, also beside a Plugin Pages link the settings do not ask for', async t => {
  const html = `${HOME}<div class="mainDrawer-scrollContainer"><a is="emby-linkbutton" data-itemid="Jellyfin.Plugin.JellyfinEnhanced.RecommendationsPage"></a></div>`;
  const h = setup(t, { html });
  h.JE.pluginConfig.RecommendationsUsePluginPages = false;
  h.load();
  h.document.querySelector('.je-nav-recommendations-item').click();
  assert.equal(h.window.location.hash, '#/recommendations');
  await until(() => h.page()?.querySelector('.je-recommendations-section'), 'rows');
});

test('DISCOVERY-RECOMMENDATIONS-019: closing the page announces one viewhide and one viewshow', async t => {
  const h = setup(t, { hash: '#/recommendations' });
  const P = h.load();
  await until(() => h.page()?.querySelector('.je-recommendations-section'), 'rows');
  const events = [];
  h.page().addEventListener('viewhide', () => events.push('page hide'));
  h.document.querySelector('#indexPage').addEventListener('viewshow', () => events.push('home show'));
  P.hidePage();
  assert.deepEqual(events, ['page hide', 'home show']);
});

test('DISCOVERY-RECOMMENDATIONS-013: when every row failed the page offers a retry, not an empty catalogue', async t => {
  let failing = true;
  const answer = () => failing ? new Error('seerr down') : feed([9], 'movie');
  const h = setup(t, { hash: '#/recommendations', routes: ROW_PATHS.map(path => [path, answer]) });
  h.load();
  await until(() => h.page()?.querySelector('.je-recommendations-empty'), 'failure state');
  assert.equal(h.page().querySelector('.je-recommendations-empty').textContent, "Seerr didn't answer.");
  assert.equal(h.page().querySelector('.je-retry-row button').textContent, 'Try again');
  failing = false;
  h.page().querySelector('.je-retry-row button').click();
  await until(() => h.page().querySelector('.card[data-id="9"]'), 'retried rows');
  assert.equal(h.page().querySelector('.je-recommendations-empty'), null);
});

test('a user without a Seerr account is told so, not that Seerr did not answer', async t => {
  const answer = () => jsonResponse({ error: true, code: 'unlinked', message: 'Current Jellyfin user is not linked to a Jellyseerr user.' }, 404);
  const h = setup(t, { hash: '#/recommendations', routes: ROW_PATHS.map(path => [path, answer]) });
  h.load();
  await until(() => h.page()?.querySelector('.je-recommendations-empty'), 'the message');
  assert.equal(h.page().querySelector('.je-recommendations-empty').textContent, 'User not found on Seerr');
});

test('an honestly empty catalogue has no retry, and one failing row keeps its heading with a retry of its own', async t => {
  const empty = setup(t, { hash: '#/recommendations', routes: ROW_PATHS.map(path => [path, feed([], 'movie')]) });
  empty.load();
  await until(() => empty.page()?.querySelector('.je-recommendations-empty'), 'empty state');
  assert.equal(empty.page().querySelector('.je-retry-row'), null);
  let answer = new Error('one row down');
  const partial = setup(t, { hash: '#/recommendations', routes: [[ROW_PATHS[1], () => answer]] });
  partial.load();
  await until(() => partial.page()?.querySelector('.je-recommendations-section'), 'other rows');
  const titles = sections(partial.page());
  assert.deepEqual(titles.slice(0, 3), ['Trending', 'Popular Movies', 'Popular TV Shows']);
  const failed = () => partial.page().querySelectorAll('.je-recommendations-section')[1];
  assert.equal(failed().querySelector('[role="status"] span').textContent, "Seerr didn't answer.");
  assert.equal(partial.page().querySelectorAll('.je-retry-row').length, 1);
  const before = partial.calls.length;
  const told = []; partial.JE.toast = message => told.push(message);
  failed().querySelector('.je-retry-row button').click();
  assert.ok(failed().querySelector('.je-retry-row button .jellyseerr-button-spinner'), 'seen to be asking');
  await until(() => partial.calls.length === before + 1, 'asked again');
  await until(() => told.length === 1, 'said to have failed again');
  assert.equal(failed().querySelector('.jellyseerr-button-spinner'), null);
  assert.ok(failed().querySelector('.je-retry-row button'), 'still down: still there to press');
  answer = feed([42], 'movie');
  failed().querySelector('.je-retry-row button').click();
  await until(() => failed().querySelector('.card[data-id="42"]'), 'the row');
  assert.deepEqual(sections(partial.page()), titles, 'in its place');
  assert.equal(partial.page().querySelector('.je-retry-row'), null);
  assert.deepEqual(partial.calls.slice(before).map(call => call.path), [ROW_PATHS[1], ROW_PATHS[1]], 'no other row is asked again');
});

test('the retry of a row whose answer was malformed asks again', async t => {
  let answer = { results: 'not rows' };
  const h = setup(t, { hash: '#/recommendations', routes: [[ROW_PATHS[1], () => answer]] });
  h.load();
  await until(() => h.page()?.querySelector('.je-retry-row button'), 'the failed row');
  answer = feed([42], 'movie');
  h.page().querySelector('.je-retry-row button').click();
  await until(() => h.page().querySelector('.card[data-id="42"]'), 'the row');
  assert.equal(h.calls.filter(call => call.path === ROW_PATHS[1]).length, 2);
});

test('a genre list that failed keeps its heading with a retry, one that is empty has no row', async t => {
  let movies = async () => { throw new Error('offline'); };
  const h = setup(t, { hash: '#/recommendations', genres: type => (type === 'movie' ? movies() : []) });
  h.load();
  await until(() => h.page()?.querySelector('.je-recommendations-section'), 'rows');
  assert.ok(sections(h.page()).includes('Movie Genres'));
  assert.equal(sections(h.page()).includes('TV Show Genres'), false);
  movies = async () => [{ id: 1, name: 'Comedy', backdrops: [] }];
  h.page().querySelector('.je-retry-row button').click();
  await until(() => h.page().querySelector('.je-genre-tile-title'), 'the tiles');
  assert.equal(h.page().querySelector('.je-retry-row'), null);
  assert.equal(sections(h.page()).filter(title => title === 'Movie Genres').length, 1);
});

test('DISCOVERY-RECOMMENDATIONS-014: a failed slider is retried after a minute, a good one is kept', async t => {
  let answer = async () => { throw new Error('offline'); };
  const h = setup(t, { genres: type => answer(type) });
  const P = h.load();
  assert.equal(await P.fetchGenreSlider('movie'), null, 'a failure is not an empty list');
  assert.equal(await P.fetchGenreSlider('movie'), null);
  assert.equal(h.sliders.length, 1);
  answer = async () => [{ id: 1, name: 'Comedy', backdrops: ['/a.jpg', 7] }, { id: 'x', name: 'Bad' }, null];
  const realNow = h.window.Date.now;
  h.window.Date.now = () => realNow() + 61 * 1000;
  assert.deepEqual(plain(await P.fetchGenreSlider('movie')), [{ id: 1, name: 'Comedy', backdrops: ['/a.jpg'] }]);
  h.window.Date.now = () => realNow() + 1000 * 1000;
  await P.fetchGenreSlider('movie');
  assert.equal(h.sliders.length, 2);
  h.window.Date.now = realNow;
});

test('DISCOVERY-RECOMMENDATIONS-015: slider data cannot inject markup into a genre tile', async t => {
  const h = setup(t);
  const P = h.load();
  const row = P.createGenreTileRow('Genres', [
    { id: 1, name: '<b>x</b>', backdrops: ['/x.jpg" onerror="window.pwned=1'] },
    { id: 2, name: 'constructor', backdrops: [] }
  ], 'movie');
  const [hostile, plainTile] = row.querySelectorAll('.je-genre-tile-image');
  const image = hostile.querySelector('img');
  assert.equal(image.hasAttribute('onerror'), false);
  assert.equal(image.getAttribute('alt'), '');
  assert.equal(hostile.querySelector('b'), null);
  assert.equal(hostile.querySelector('.je-genre-tile-title').textContent, '<b>x</b>');
  assert.equal(plainTile.style.backgroundColor, 'rgb(67, 56, 202)', 'an inherited property name is not a colour');
  assert.equal(plainTile.querySelector('img'), null);
  image.dispatchEvent(new h.window.Event('error'));
  assert.equal(hostile.querySelector('img'), null);
});

test('a genre row avoids repeating a backdrop and a tile opens its category', async t => {
  const h = setup(t);
  const P = h.load();
  P.MOVIE_GENRES = [{ id: 1, name: 'A', backdrops: ['/same.jpg'] }, { id: 2, name: 'B', backdrops: ['/same.jpg', '/other.jpg'] }];
  h.table.set(`${DISCOVER}/movies/genre/2?page=1`, feed([4], 'movie', 1));
  const row = P.createGenreTileRow('Genres', P.MOVIE_GENRES, 'movie');
  h.document.querySelector('#tab').appendChild(row);
  assert.deepEqual([...row.querySelectorAll('img')].map(img => img.getAttribute('src')),
    ['https://image.tmdb.org/t/p/w500/same.jpg', 'https://image.tmdb.org/t/p/w500/other.jpg']);
  row.querySelectorAll('.je-genre-tile-image')[1].click();
  await until(() => h.categoryCards().length === 1, 'genre category');
  assert.equal(h.document.querySelector('#je-recommendations-category-title').textContent, 'B');
});

test('every category key resolves to its feeds, with series only where a TMDB key provides them', t => {
  const h = setup(t);
  const P = h.load();
  // (Each feed names the kind the page's filters are asked for; Trending, which takes none, names none: upstream d617312f.)
  assert.deepEqual(plain(P.resolveCategory('trending')), { title: 'Trending', feeds: [{ path: `${DISCOVER}/trending` }] });
  assert.deepEqual(plain(P.resolveCategory('studio-420')), { title: 'Marvel Studios', feeds: [{ path: `${DISCOVER}/movies/studio/420`, mediaType: 'movie', kind: 'movie' }] });
  h.JE.pluginConfig.TmdbEnabled = true;
  assert.deepEqual(plain(P.resolveCategory('studio-420').feeds.map(feedSource => feedSource.mediaType)), ['movie', 'tv']);
  assert.deepEqual(plain(P.resolveCategory('network-213').feeds), [
    { path: `${DISCOVER}/tv/network/213`, mediaType: 'tv', kind: 'tv' }, { path: `${DISCOVER}/movies/studio/178464`, mediaType: 'movie', kind: 'movie' }]);
  assert.deepEqual(plain(P.resolveCategory('network-2739').feeds), [{ path: `${DISCOVER}/tv/network/2739`, mediaType: 'tv', kind: 'tv' }]);
  P.TV_GENRES = [{ id: 9, name: 'Soap', backdrops: [] }];
  assert.deepEqual(plain(P.resolveCategory('genre-tv-9')), { title: 'Soap', feeds: [{ path: `${DISCOVER}/tv/genre/9`, kind: 'tv' }] });
  for (const key of ['genre-movie-9', 'studio-999', 'network-999', 'nonsense', 'studio-420x', 'genre-tv-']) assert.equal(P.resolveCategory(key), null);
  assert.equal(P.ROWS.length, 5);
  assert.equal(P.STUDIOS.length, 16);
  assert.equal(P.NETWORKS.length, 16);
});

test('a two-feed category reads both, interleaves them and offers the filter once both answered', async t => {
  const h = setup(t, { config: { TmdbEnabled: true }, routes: [
    [`${DISCOVER}/movies/studio/420?page=1`, feed([1, 2], 'movie')],
    [`${DISCOVER}/tv/studio/420?page=1`, feed([11], 'tv')],
    [`${DISCOVER}/movies/studio/420?page=2`, feed([3], 'movie')]
  ] });
  const P = h.load();
  await P.showCategoryPage('studio-420');
  assert.deepEqual(h.categoryCards(), [1, 11, 2]);
  assert.equal(h.document.querySelector('#je-recommendations-category-title').textContent, 'Marvel Studios');
  assert.equal(h.document.querySelectorAll('#je-recommendations-category-filter button').length, 3);
  assert.equal(h.armed.selector, '#je-recommendations-category-page .content-primary');
  h.document.querySelector('#je-recommendations-category-filter [data-mode="movies"]').click();
  assert.ok(h.document.querySelector('#je-recommendations-category-container').classList.contains('filter-movies'));
  const result = await h.armed.load({ deficitPx: 10, pageBudget: 1 });
  assert.deepEqual(plain(result), { pages: 1, rendered: 1 });
  assert.deepEqual(h.categoryCards(), [1, 11, 2, 3]);
  assert.equal(h.calls.some(call => call.path.includes('tv/studio/420?page=2')), false, 'the filtered-out feed is not read');
  h.document.querySelector('#je-recommendations-category-filter [data-mode="mixed"]').click();
});

test('a category batch asks for as many pages as are read at once, and is drawn when those are there', async t => {
  const pages = new Map();
  const later = kind => [2, 3, 4, 5, 6, 7].map(page => [`${DISCOVER}/${kind}/studio/420?page=${page}`, () => {
    const answer = deferred(); pages.set(`${kind} ${page}`, () => answer.resolve(feed([(kind === 'tv' ? 100 : 200) + page], kind === 'tv' ? 'tv' : 'movie', 9))); return answer.promise; }]);
  const h = setup(t, { config: { TmdbEnabled: true }, routes: [...later('movies'), ...later('tv'),
    [`${DISCOVER}/movies/studio/420?page=1`, feed([1], 'movie', 9)], [`${DISCOVER}/tv/studio/420?page=1`, feed([11], 'tv', 9)]] });
  const P = h.load();
  await P.showCategoryPage('studio-420');
  h.JE.seamlessScroll.cardsNeeded = () => 120;
  const loading = h.armed.load({ deficitPx: 3000 });
  await until(() => pages.size === 4, 'the first four pages');
  assert.deepEqual([...pages.keys()].sort(), ['movies 2', 'movies 3', 'tv 2', 'tv 3']);
  [...pages.values()].forEach(answer => answer());
  await loading; // Seerr has answered nothing that was asked for later.
  assert.deepEqual(h.categoryCards(), [1, 11, 202, 102, 203, 103]);
  await until(() => pages.size === 8, 'the pages read ahead');
  assert.deepEqual([...pages.keys()].slice(4), ['movies 4', 'tv 4', 'movies 5', 'tv 5'], 'the next batch needs the same page of both');
});

test('a category feed that failed page 1 is retried from page 1 and does not hold the other back', async t => {
  let failing = true;
  const h = setup(t, { config: { TmdbEnabled: true }, expectedConsoleErrors: ['Failed to load category page 1'], routes: [
    [`${DISCOVER}/movies/studio/420?page=1`, feed([1], 'movie')],
    [`${DISCOVER}/movies/studio/420?page=2`, feed([2], 'movie')],
    [`${DISCOVER}/tv/studio/420?page=1`, () => failing ? new Error('tmdb down') : feed([11], 'tv')]
  ] });
  const P = h.load();
  await P.showCategoryPage('studio-420');
  assert.deepEqual(h.categoryCards(), [1]);
  assert.equal(h.document.querySelector('#je-recommendations-category-filter').children.length, 0);
  failing = false;
  h.JE.seamlessScroll.cardsNeeded = () => 20;
  await h.armed.load({ deficitPx: 10, pageBudget: 4 });
  assert.ok(h.categoryCards().includes(11));
  assert.equal(h.document.querySelectorAll('#je-recommendations-category-filter button').length, 3, 'filter appears once both answered');
});

test('a load that finds nothing arriving rolls back so the retry fetches the same page', async t => {
  let failing = true;
  const h = setup(t, { routes: [
    [`${DISCOVER}/trending?page=1`, feed([1], 'movie')],
    [`${DISCOVER}/trending?page=2`, () => failing ? new Error('hiccup') : feed([2], 'movie')]
  ] });
  const P = h.load();
  await P.showCategoryPage('trending');
  await assert.rejects(h.armed.load({ deficitPx: 10, pageBudget: 1 }), /hiccup/);
  await tick();
  failing = false;
  await h.armed.load({ deficitPx: 10, pageBudget: 1 });
  assert.deepEqual(h.categoryCards(), [1, 2]);
});

test('DISCOVERY-RECOMMENDATIONS-022: a card that fails to build in a category batch comes back on retry', async t => {
  const h = setup(t, { routes: [
    [`${DISCOVER}/trending?page=1`, feed([1], 'movie', 2)],
    [`${DISCOVER}/trending?page=2`, feed([2], 'movie', 2)]
  ] });
  const P = h.load();
  await P.showCategoryPage('trending');
  const build = h.JE.jellyseerrUI.createJellyseerrCard;
  let failNext = true;
  h.JE.jellyseerrUI.createJellyseerrCard = item => {
    if (failNext && item.id === 2) { failNext = false; throw new Error('controlled card failure'); }
    return build(item);
  };
  await assert.rejects(h.armed.load({ deficitPx: 10, pageBudget: 1 }), /controlled card failure/);
  const [cursor] = P.state.categoryState.feeds;
  assert.deepEqual([cursor.page, cursor.hasMore], [1, true], 'the last page is owed again');
  assert.deepEqual(plain(await h.armed.load({ deficitPx: 10, pageBudget: 1 })), { pages: 1, rendered: 1 });
  assert.deepEqual(h.categoryCards(), [1, 2]);
});

test('an empty category page is not the end of the feed and repeats are dropped', async t => {
  const h = setup(t, { routes: [
    [`${DISCOVER}/trending?page=1`, feed([1], 'movie', 4)],
    [`${DISCOVER}/trending?page=2`, feed([], 'movie', 4)],
    [`${DISCOVER}/trending?page=3`, feed([1, 2], 'movie', 4)]
  ] });
  const P = h.load();
  await P.showCategoryPage('trending');
  assert.deepEqual(plain(await h.armed.load({ deficitPx: 10, pageBudget: 1 })), { pages: 1, rendered: 0 });
  assert.deepEqual(plain(await h.armed.load({ deficitPx: 10, pageBudget: 1 })), { pages: 1, rendered: 1 });
  assert.deepEqual(h.categoryCards(), [1, 2]);
  assert.equal(P.state.categoryState.feeds[0].hasMore, true);
});

test('a category never asks past TMDB page 500, whatever the feed reports', async t => {
  const h = setup(t, { routes: [
    [`${DISCOVER}/trending?page=1`, feed([1], 'movie', 90000)],
    [`${DISCOVER}/trending?page=500`, feed([2], 'movie', 90000)]
  ] });
  const P = h.load();
  await P.showCategoryPage('trending');
  const [cursor] = P.state.categoryState.feeds;
  assert.equal(cursor.totalPages, 500);
  cursor.page = 499;
  h.JE.seamlessScroll.cardsNeeded = () => 80;
  assert.deepEqual(plain(await h.armed.load({ deficitPx: 10 })), { pages: 1, rendered: 1 });
  await tick();
  assert.equal(cursor.hasMore, false);
  assert.equal(h.calls.some(call => call.path.endsWith('page=501')), false);
});

// From upstream's tests/frontend/pages/pages-discovery.test.mjs (ec470d75): the category's sort is the discovery
// sections' quiet button and menu, with Most votes, which keeps a Spoiler-Guarded title by its hidden count.
test('the Recommendations category sorts through the same button and menu, "Most votes" included', async t => {
  const h = setup(t, { routes: [[`${DISCOVER}/trending?page=1`, { totalPages: 1, results: [
    { id: 1, mediaType: 'movie', voteCount: 5 }, { id: 2, mediaType: 'movie', voteCount: 50 }, { id: 3, mediaType: 'movie', jeSortVotes: 20 }
  ] }]] });
  const P = h.load();
  await P.showCategoryPage('trending');
  assert.deepEqual(h.categoryCards(), [1, 2, 3]);
  const sort = h.document.querySelector('#je-recommendations-category-sort .jellyseerr-sort-btn');
  assert.equal(sort.textContent, 'Popular');
  sort.click();
  h.document.querySelector('.jellyseerr-sort-menu .actionSheetMenuItem[data-id="vote_count.desc"]').click();
  assert.equal(sort.textContent, 'Most votes');
  await until(() => String(h.categoryCards()) === '2,3,1', 'sorted by votes');
  P.hideCategoryPage();
});

test('DISCOVERY-RECOMMENDATIONS-004: a sort reload ends the previous sort\'s requests; late pages land nowhere', async t => {
  const pageTwo = deferred();
  const h = setup(t, { routes: [
    [`${DISCOVER}/trending?page=1`, feed([1, 2], 'movie')],
    [`${DISCOVER}/trending?page=2`, pageTwo.promise]
  ] });
  const P = h.load();
  await P.showCategoryPage('trending');
  const load = h.armed.load({ deficitPx: 10, pageBudget: 1 });
  await until(() => h.calls.some(call => call.path.endsWith('trending?page=2')), 'page 2');
  const { signal } = h.calls.find(call => call.path.endsWith('trending?page=2'));
  h.document.querySelector('#je-recommendations-category-sort .jellyseerr-sort-btn').click();
  h.document.querySelector('.jellyseerr-sort-menu .actionSheetMenuItem[data-id="vote_average.desc"]').click();
  assert.equal(signal.aborted, true);
  pageTwo.resolve(feed([99], 'movie'));
  assert.deepEqual(plain(await load), { pages: 0, rendered: 0 });
  await until(() => h.armed.load, 'engine for the new sort');
  assert.equal(h.categoryCards().includes(99), false);
});

test('page 1 of a superseded category neither lands nor arms an engine', async t => {
  const first = deferred();
  const h = setup(t, { routes: [
    [`${DISCOVER}/movies?page=1`, first.promise],
    [`${DISCOVER}/tv?page=1`, feed([2], 'tv', 1)]
  ] });
  const P = h.load();
  const opening = P.showCategoryPage('movies');
  await until(() => h.calls.some(call => call.path.endsWith('/movies?page=1')), 'first category');
  const { signal } = h.calls.find(call => call.path.endsWith('/movies?page=1'));
  await P.showCategoryPage('tv');
  assert.equal(signal.aborted, true);
  first.resolve(feed([1], 'movie'));
  await opening;
  assert.deepEqual(h.categoryCards(), [2]);
});

test('DISCOVERY-RECOMMENDATIONS-012: Back from a category returns to the page it was opened from', async t => {
  const h = setup(t, { hash: '#/recommendations', routes: [[`${DISCOVER}/trending?page=1`, feed([1], 'movie', 1)]] });
  const P = h.load();
  await until(() => h.page()?.querySelector('.je-recommendations-section'), 'rows');
  await P.showCategoryPage('trending');
  assert.equal(h.page().classList.contains('hide'), true);
  h.document.querySelector('#je-recommendations-category-back').click();
  await until(() => !P.state.categoryPageVisible, 'category closed by Back');
  assert.equal(P.state.pageVisible, true);
  assert.equal(h.page().classList.contains('hide'), false);
  assert.equal(h.document.querySelector('#indexPage').classList.contains('hide'), true);
  assert.equal(h.window.location.hash, '#/recommendations');
  await until(() => h.page().querySelector('.je-recommendations-section'), 'rows again');
});

test('Back from a category over Home restores Home\'s tab name and header logo without sending pageshow', async t => {
  const h = setup(t, {
    hash: '#/home',
    html: `<div class="skinHeader"><div class="headerLeft"><h3 class="pageTitle pageTitleWithLogo pageTitleWithDefaultLogo"></h3></div></div>${HOME}`,
    routes: [[`${DISCOVER}/trending?page=1`, feed([1], 'movie', 1)]]
  });
  const heading = h.document.querySelector('.headerLeft .pageTitle');
  const serverName = 'My Server';
  const libraryMenu = {
    setDefaultTitle() { heading.classList.add('pageTitleWithLogo', 'pageTitleWithDefaultLogo'); heading.textContent = ''; h.document.title = serverName; },
    setTitle(title) { if (title == null) { libraryMenu.setDefaultTitle(); return; } heading.classList.remove('pageTitleWithLogo', 'pageTitleWithDefaultLogo'); heading.textContent = title; h.document.title = title || serverName; }
  };
  h.window.LibraryMenu = libraryMenu;
  libraryMenu.setDefaultTitle();
  h.document.addEventListener('pageshow', event => {
    const title = event.target.getAttribute?.('data-title');
    if (title) libraryMenu.setTitle(title);
  });
  let homePageshows = 0;
  h.document.getElementById('indexPage').addEventListener('pageshow', () => { homePageshows++; });

  const P = h.load();
  await P.showCategoryPage('trending');
  assert.equal(h.document.title, 'Seerr Recommendations');
  assert.equal(heading.classList.contains('pageTitleWithLogo'), false);

  h.document.querySelector('#je-recommendations-category-back').click();
  await until(() => !P.state.categoryPageVisible, 'category closed by Back');
  assert.deepEqual({
    title: h.document.title,
    header: heading.textContent,
    logo: heading.classList.contains('pageTitleWithLogo'),
    defaultLogo: heading.classList.contains('pageTitleWithDefaultLogo'),
    pageshows: homePageshows
  }, { title: serverName, header: '', logo: true, defaultLogo: true, pageshows: 0 });
});

test('Back from a category shows the rows of the page of its own as they were, and reads them again behind that', async t => {
  const again = deferred();
  const reads = [];
  const h = setup(t, { hash: '#/recommendations', routes: [
    [ROW_PATHS[2], () => { reads.push('tv'); return reads.length === 1 ? feed([3], 'tv') : again.promise; }],
    [`${DISCOVER}/trending?page=1`, feed([1], 'movie', 1)]] });
  const P = h.load();
  await until(() => sections(h.page()).length === 9 && h.page().querySelector('.card[data-id="3"]'), 'rows');
  const rows = () => [...h.page().querySelectorAll('.je-recommendations-section, .je-recommendations-section .card')];
  const before = rows(), same = () => rows().length === before.length && rows().every((element, index) => element === before[index]);
  const scrolled = [];
  h.window.scrollTo = (_x, y) => { scrolled.push([y, h.page().classList.contains('hide')]); };
  h.document.addEventListener('pageshow', () => { scrolled.length = 0; }); // (Jellyfin scrolls to the top then.)
  Object.defineProperty(h.window, 'scrollY', { configurable: true, value: 640 });
  await P.showCategoryPage('trending');
  assert.equal(h.page().classList.contains('hide'), true);
  Object.defineProperty(h.window, 'scrollY', { configurable: true, value: 0 });
  // (What a category narrows is the category's: the page keeps the filters its own address has.)
  h.JE.discoveryFilter.setFilterMode('recommendations', 'tv');
  h.document.querySelector('#je-recommendations-category-back').click();
  await until(() => !P.state.categoryPageVisible, 'category closed by Back');
  assert.equal(h.page().classList.contains('hide'), false);
  assert.ok(same(), 'the rows are there with the page, and are the ones that were');
  assert.deepEqual(scrolled, [[640, false]], 'and it stands where it stood');
  assert.equal(h.page().querySelector('[role="status"]:not([hidden])'), null, 'nothing says it is loading');
  await tick();
  assert.deepEqual([reads.length, same()], [1, true], 'an answer that is fresh is not asked for again');
  // Back from another one half an hour later: what is new since is put into the rows that are there.
  await P.showCategoryPage('trending');
  h.JE.requestManager.clearCache();
  h.document.querySelector('#je-recommendations-category-back').click();
  await until(() => reads.length === 2, 'read again behind it');
  assert.ok(same());
  again.resolve(feed([3, 4], 'tv'));
  await until(() => h.page().querySelector('.card[data-id="4"]'), 'what is new since');
  assert.equal(h.page().querySelectorAll('.je-recommendations-section').length, before.filter(element => !element.matches('.card')).length);
});

test('Back from a category: a row that Seerr does not answer for now stays as it is', async t => {
  let down = false;
  const answers = id => () => down ? new Error('Seerr is away') : feed([id], 'movie');
  const h = setup(t, { hash: '#/recommendations', routes: ROW_PATHS.map((path, index) => [path, answers(index + 1)]) });
  const P = h.load(), asked = () => h.calls.filter(call => call.path === ROW_PATHS[2]).length;
  await until(() => allThere(h.document.querySelector('#je-recommendations-container')), 'rows');
  const all = () => [...h.page().querySelectorAll('.je-recommendations-section, .card')], before = all();
  await P.showCategoryPage('trending');
  h.JE.requestManager.clearCache();
  down = true;
  h.document.querySelector('#je-recommendations-category-back').click();
  await until(() => asked() === 2, 'read again behind it');
  await tick();
  assert.deepEqual(all(), before, 'neither one row nor all of them give way to a message');
  const line = () => h.page().querySelector('.je-not-updated:not([hidden])');
  assert.match(line().textContent, /^Seerr didn't answer\./, 'and the page says that they may be old');
  line().querySelector('button').click();
  await until(() => asked() === 3, 'asked once more');
  await tick();
  assert.deepEqual([all(), !!line()], [before, true], 'Try again takes nothing away either');
  down = false;
  line().querySelector('button').click();
  await until(() => asked() === 4, 'answered now');
  await tick();
  assert.deepEqual([all().length, line()], [before.length, null]);
  assert.equal(h.page().querySelector('.je-recommendations-empty'), null);
});

for (const [what, status, code, since, says] of [['the account is not linked any more', 404, 'unlinked', 0, /User not found on Seerr/],
  ['what this person may see is in doubt, and Seerr does not answer', 502, 'unreachable', Infinity, /Seerr didn't answer/]]) {
  test(`Back from a category: ${what}: the rows go, and come with the next Back once Seerr gives them`, async t => {
    let refused = false;
    const rows = () => refused ? jsonResponse({ code }, status) : feed([5], 'movie');
    const h = setup(t, { hash: '#/recommendations', routes: ROW_PATHS.map(path => [path, rows]) });
    const P = h.load(), container = () => h.document.querySelector('#je-recommendations-container');
    await until(() => allThere(container()), 'rows');
    const back = async () => {
      await P.showCategoryPage('trending');
      h.JE.requestManager.clearCache();
      h.document.querySelector('#je-recommendations-category-back').click();
      await until(() => P.state.pageVisible, 'page again');
    };
    refused = true;
    const kept = keptFixture();
    h.JE.live = { ...liveFixture().live, kept };
    kept.since = since;
    await back();
    await until(() => !container().querySelector('.card[data-id]'), 'no title of before');
    assert.match(container().textContent, says);
    refused = false;
    kept.since = 0;
    await back();
    await until(() => container().querySelectorAll('.card[data-id="5"]').length === ROW_PATHS.length, 'the rows again');
  });
}

for (const how of ['Back', 'Try again']) {
  test(`${how}: what is refused goes at once, also while another row has no answer yet`, async t => {
    let answer = () => feed([5], 'movie');
    const h = setup(t, { hash: '#/recommendations', routes: ROW_PATHS.map((path, index) => [path, () => answer(index)]) });
    const P = h.load(), container = () => h.document.querySelector('#je-recommendations-container');
    await until(() => allThere(container()), 'rows');
    h.JE.live = { ...liveFixture().live, kept: keptFixture() };
    const back = async () => {
      await P.showCategoryPage('trending');
      h.JE.requestManager.clearCache();
      h.document.querySelector('#je-recommendations-category-back').click();
      await until(() => P.state.pageVisible, 'page again');
    };
    const line = () => container().querySelector('.je-not-updated:not([hidden])');
    if (how === 'Try again') {
      answer = () => new Error('Seerr is away');
      await back();
      await until(line, 'the rows stay, and the page says so');
    }
    const silent = deferred(), refusal = index => index === 4 ? silent.promise : jsonResponse({ code: 'forbidden' }, 403);
    // (The category itself opens before that.)
    answer = refusal;
    if (how === 'Back') await back(); else line().querySelector('button').click();
    await until(() => container().querySelectorAll('.card[data-id="5"]').length === 1, 'only the row that has no answer yet has its titles');
    silent.resolve(jsonResponse({ code: 'forbidden' }, 403));
    await until(() => !container().querySelector('.card[data-id]'), 'nothing of before');
  });
}

test('Back from a category: a row that came with its own Retry is brought up to date like the others', async t => {
  let answer = new Error('Seerr is away');
  const h = setup(t, { hash: '#/recommendations', routes: [[ROW_PATHS[2], () => answer], [`${DISCOVER}/trending?page=1`, feed([1], 'movie', 1)]] });
  const P = h.load(), container = () => h.document.querySelector('#je-recommendations-container');
  await until(() => allThere(container()), 'rows');
  const back = async next => {
    await P.showCategoryPage('trending');
    h.JE.requestManager.clearCache();
    answer = next;
    h.document.querySelector('#je-recommendations-category-back').click();
    await until(() => P.state.pageVisible, 'page again');
    await tick();
  };
  const count = sections(h.page()).length;
  answer = feed([30], 'tv');
  h.page().querySelector('.je-retry-row button').click();
  await until(() => h.page().querySelector('.card[data-id="30"]'), 'the row after its Retry');
  await back(new Error('Seerr is away'));
  assert.ok(h.page().querySelector('.card[data-id="30"]'), 'a failure takes nothing away from it either');
  await back(feed([31], 'tv'));
  await until(() => h.page().querySelector('.card[data-id="31"]'), 'what is new since');
  assert.deepEqual([h.page().querySelector('.card[data-id="30"]'), sections(h.page()).length], [null, count]);
});

test('on a TV Back from a category gives the focus back to what opened it', async t => {
  const h = setup(t, { hash: '#/recommendations', routes: [[`${DISCOVER}/trending?page=1`, feed([1], 'movie', 1)]] });
  const P = h.load(), container = () => h.document.querySelector('#je-recommendations-container');
  await until(() => allThere(container()), 'rows');
  h.document.body.classList.add('layout-tv');
  h.document.documentElement.classList.add('layout-tv');
  const link = h.page().querySelectorAll('.sectionTitleTextButton')[1];
  link.focus();
  await P.showCategoryPage('trending');
  link.blur(); // (As a browser does with what is hidden.)
  h.document.querySelector('#je-recommendations-category-back').click();
  await until(() => P.state.pageVisible, 'page again');
  assert.equal(h.document.activeElement, link);
});

test('Back from a genre keeps the tile that opened it, also when Seerr has other pictures for the genres since', async t => {
  let down = false;
  const genre = picture => ({ id: 7, name: 'Comedy', backdrops: [picture] });
  const h = setup(t, { hash: '#/recommendations', routes: [[`${DISCOVER}/movies/genre/7?page=1`, feed([1], 'movie', 1)]],
    genres: async (_kind, onFresh) => { if (down) throw new Error('Seerr is away'); onFresh?.([genre('/today.jpg')]); return [genre('/yesterday.jpg')]; } });
  const P = h.load(), container = () => h.document.querySelector('#je-recommendations-container');
  await until(() => allThere(container()), 'rows');
  h.document.documentElement.classList.add('layout-tv');
  h.document.body.classList.add('layout-tv');
  const tile = h.page().querySelector('.je-genre-tile-image').closest('.card');
  const back = async () => {
    tile.focus();
    assert.equal(h.document.activeElement, tile);
    await P.showCategoryPage('genre-movie-7');
    tile.blur();
    h.document.querySelector('#je-recommendations-category-back').click();
    await until(() => P.state.pageVisible, 'page again');
    await tick(); await tick();
    assert.equal(h.document.activeElement, tile);
  };
  await back();
  down = true;
  P.forgetGenres();
  await back();
});

test('a genre row that came with its own Retry stays when the genres are read again behind it', async t => {
  let down = true;
  const h = setup(t, { hash: '#/recommendations', routes: [[`${DISCOVER}/trending?page=1`, feed([1], 'movie', 1)]],
    genres: async () => { if (down) throw new Error('Seerr is away'); return [{ id: 7, name: 'Comedy', backdrops: ['/b.jpg'] }]; } });
  const P = h.load(), container = () => h.document.querySelector('#je-recommendations-container');
  await until(() => allThere(container()), 'rows');
  const row = () => h.page().querySelectorAll('.je-recommendations-section')[5];
  down = false;
  row().querySelector('.je-retry-row button').click();
  await until(() => row().querySelector('.itemsContainer'), 'the tiles after its Retry');
  const came = row();
  await P.showCategoryPage('trending');
  h.document.querySelector('#je-recommendations-category-back').click();
  await until(() => P.state.pageVisible, 'page again');
  await tick(); await tick();
  assert.equal(row(), came);
});

test('on a TV Back from a category to the Home tab gives the focus back to what opened it', async t => {
  const h = customTab(t, {}, { routes: [[`${DISCOVER}/trending?page=1`, feed([1], 'movie', 1)]] });
  await until(() => marker(h).querySelector('.je-recommendations-section'), 'first mount');
  const P = h.JE.internals.recommendationsPage;
  h.document.documentElement.classList.add('layout-tv');
  h.document.body.classList.add('layout-tv');
  const link = marker(h).querySelectorAll('.sectionTitleTextButton')[1];
  link.focus();
  await P.showCategoryPage('trending');
  link.blur(); // (As a browser does with what is hidden.)
  h.document.querySelector('#je-recommendations-category-back').click();
  await until(() => !P.state.categoryPageVisible, 'category closed by Back');
  await settled(h);
  assert.equal(h.document.activeElement, link);
});

for (const genresAnswer of [true, false]) {
  test(`a category opened while ${genresAnswer ? 'a row has' : 'a row and the genres have'} no answer: it goes first, and Back shows the rows that were there where the page stood`, async t => {
    const silent = deferred(), again = deferred(), asks = [];
    const h = setup(t, { hash: '#/recommendations', routes: [[ROW_PATHS[4], () => (asks.push(1), asks.length === 1 ? silent : again).promise], [`${DISCOVER}/trending?page=1`, feed([1], 'movie', 1)]],
      ...(genresAnswer ? {} : { genres: () => deferred().promise }) });
    const P = h.load();
    const asked = path => h.calls.filter(call => call.path === path);
    await until(() => asked(ROW_PATHS[4]).length === 1 && h.page()?.querySelectorAll('.card[data-id]').length === 4, 'the other rows');
    h.document.documentElement.classList.add('layout-tv');
    h.document.body.classList.add('layout-tv');
    const before = [...h.page().querySelectorAll('.je-recommendations-section')], link = h.page().querySelectorAll('.sectionTitleTextButton')[1], scrolled = [];
    link.focus();
    Object.defineProperty(h.window, 'scrollY', { configurable: true, value: 640 });
    await P.showCategoryPage('trending');
    link.blur();
    assert.equal(asked(ROW_PATHS[4])[0].signal.aborted, true, 'it does not stand in the way of the category');
    h.window.scrollTo = (_x, y) => { scrolled.push(y); };
    h.document.querySelector('#je-recommendations-category-back').click();
    await until(() => P.state.pageVisible, 'page again');
    assert.deepEqual([scrolled, h.document.activeElement === link], [[640], true]);
    await until(() => asked(ROW_PATHS[4]).length === 2, 'what is missing is asked for again');
    assert.ok(before.every(section => section.isConnected), 'the rows are the ones that were there');
    assert.equal(asked(ROW_PATHS[2]).length, 1, 'and they are not asked for twice');
    again.resolve(feed([5], 'tv'));
    await until(() => h.page().querySelector('.card[data-id="5"]'), 'the row that was missing');
    assert.ok(before.every(section => section.isConnected));
  });
}

test('a category opened while the rows are read after a change of the settings: that goes on, and Back shows what counts now', async t => {
  const now = deferred(), asks = [];
  const h = setup(t, { hash: '#/recommendations', routes: [[ROW_PATHS[2], () => (asks.push(1), asks.length === 1 ? feed([5], 'tv') : now.promise)], [`${DISCOVER}/trending?page=1`, feed([1], 'movie', 1)]] });
  const P = h.load(), container = () => h.document.querySelector('#je-recommendations-container');
  await until(() => allThere(container()), 'rows');
  h.JE.requestManager.clearCache();
  P.renewRows({ answers: true, words: false });
  await until(() => asks.length === 2, 'read again');
  await P.showCategoryPage('trending');
  assert.equal(h.calls.filter(call => call.path === ROW_PATHS[2])[1].signal.aborted, false);
  now.resolve(feed([6], 'tv'));
  await until(() => container().querySelector('.card[data-id="6"]'), 'what counts now, behind the category');
  h.document.querySelector('#je-recommendations-category-back').click();
  await until(() => P.state.pageVisible, 'page again');
  assert.deepEqual([!!container().querySelector('.card[data-id="5"]'), !!container().querySelector('.card[data-id="6"]')], [false, true]);
});

test('a category left for another page takes the rows behind it along', async t => {
  const h = setup(t, { hash: '#/recommendations', routes: [[`${DISCOVER}/trending?page=1`, feed([1], 'movie', 1)]] });
  const P = h.load();
  await until(() => allThere(h.document.querySelector('#je-recommendations-container')), 'rows');
  await P.showCategoryPage('trending');
  assert.ok(h.page().querySelector('.card'), 'kept for Back');
  h.window.location.hash = '#/home';
  await until(() => !P.state.categoryPageVisible, 'category closed');
  assert.equal(h.document.querySelector('#je-recommendations-container').children.length, 0);
  assert.equal(P.state.renders.size, 0);
  assert.equal(h.observers.filter(observer => observer.connected).length, 0);
});

test('Back from a category opened on home returns home, and closing it leaves no cards behind', async t => {
  const h = setup(t, { routes: [[`${DISCOVER}/trending?page=1`, feed([1], 'movie', 1)]] });
  const P = h.load();
  await P.showCategoryPage('trending');
  assert.equal(h.document.querySelector('#indexPage').classList.contains('hide'), true);
  assert.deepEqual(h.categoryCards(), [1]);
  h.document.querySelector('#je-recommendations-category-back').click();
  await until(() => !P.state.categoryPageVisible, 'category closed by Back');
  assert.equal(h.document.querySelector('#indexPage').classList.contains('hide'), false);
  assert.equal(h.category().classList.contains('hide'), true);
  assert.deepEqual(h.categoryCards(), []);
  assert.equal(P.state.pageVisible, false);
  assert.equal(h.window.location.hash, '#/home');
});

// Upstream c165a07b: the category page holds one history entry, so Back (the Android back button too) closes it.
// Off Home (upstream d617312f) that entry is a copy of the address (on Home it names the category: see
// pages-recommendations-filters.test.mjs).
test('an open category page holds one same-URL history entry, and Back closes it', async t => {
  const offHome = '#/list?parentId=p1';
  const h = setup(t, { hash: offHome, routes: [[`${DISCOVER}/trending?page=1`, feed([1], 'movie', 1)], [`${DISCOVER}/movies?page=1`, feed([2], 'movie', 1)]] });
  const P = h.load();
  const entries = h.window.history.length;
  await P.showCategoryPage('trending');
  assert.equal(h.window.history.length, entries + 1);
  assert.deepEqual(plain(h.window.history.state), { jeCategory: true });
  assert.equal(h.window.location.hash, offHome);
  // Another category opened over the first reuses the entry.
  await P.showCategoryPage('movies');
  assert.equal(h.window.history.length, entries + 1);
  h.window.history.back();
  await until(() => !P.state.categoryPageVisible, 'category closed by Back');
  assert.equal(h.document.querySelector('#indexPage').classList.contains('hide'), false);
  assert.equal(h.category().classList.contains('hide'), true);
  assert.equal(h.window.location.hash, offHome);
});

test('a pop that lands back on the category entry (More Info closing above it) keeps the page open', async t => {
  const h = setup(t, { routes: [[`${DISCOVER}/trending?page=1`, feed([1], 'movie', 1)]] });
  const P = h.load();
  await P.showCategoryPage('trending');
  h.window.history.pushState({ jeMoreInfo: 1 }, '', h.window.location.href);
  let popped = 0;
  h.window.addEventListener('popstate', () => popped++);
  h.window.history.back();
  await until(() => popped === 1, 'popstate');
  assert.equal(P.state.categoryPageVisible, true);
  assert.equal(h.category().classList.contains('hide'), false);
  h.window.history.back();
  await until(() => !P.state.categoryPageVisible, 'category closed by the second Back');
});

test('a category closed by navigating away gives up its history entry: its button no longer goes Back', async t => {
  const h = setup(t, { routes: [[`${DISCOVER}/trending?page=1`, feed([1], 'movie', 1)]] });
  const P = h.load();
  await P.showCategoryPage('trending');
  h.document.querySelector('#indexPage').dispatchEvent(new h.window.CustomEvent('viewshow', { bubbles: true }));
  assert.equal(P.state.categoryPageVisible, false);
  let backs = 0;
  h.window.history.back = () => { backs++; };
  h.document.querySelector('#je-recommendations-category-back').click();
  assert.equal(backs, 0);
});

test('the row edge masks apply only where the pointer can hover (touch scrolling dropped rows under a mask)', async t => {
  const h = setup(t);
  h.load();
  const css = h.document.getElementById('je-recommendations-tile-styles').textContent;
  const masked = [...css.matchAll(/mask-image/g)].map(match => match.index);
  assert.ok(masked.length >= 6);
  const start = css.indexOf('@media (hover: hover) {\n        .je-recommendations-section .emby-scroller.je-fade-r');
  assert.ok(start >= 0, 'the fade rules sit in a hover media block');
  const end = css.indexOf('.je-scroll-btn {', start);
  for (const index of masked) assert.ok(index > start && index < end, 'no mask outside the hover block');
});

test('navigating and another view showing close both pages', async t => {
  const h = setup(t, { hash: '#/recommendations', routes: [[`${DISCOVER}/trending?page=1`, feed([1], 'movie', 1)]] });
  const P = h.load();
  await until(() => h.page()?.querySelector('.je-recommendations-section'), 'rows');
  h.window.location.hash = '#/home';
  await until(() => !P.state.pageVisible, 'page closed');
  await P.showCategoryPage('trending');
  assert.equal(P.state.categoryPageVisible, true);
  h.document.querySelector('#indexPage').dispatchEvent(new h.window.CustomEvent('viewshow', { bubbles: true }));
  assert.equal(P.state.categoryPageVisible, false);
});

test('the disabled feature publishes its facade but touches nothing', async t => {
  const h = setup(t, { hash: '#/recommendations', config: { RecommendationsPageEnabled: false } });
  const P = h.load();
  await tick();
  assert.equal(h.page(), null);
  assert.equal(h.document.querySelector('.je-nav-recommendations-item'), null);
  await P.showCategoryPage('trending');
  assert.equal(h.category(), null);
  assert.equal(h.calls.length, 0);
  assert.deepEqual(Object.keys(h.JE.recommendationsPage).sort(), ['hidePage', 'renderForCustomTab', 'showPage']);
});

test('the rows that another type takes away leave nothing behind that watches them', async t => {
  let genres = async () => { throw new Error('Seerr is away'); };
  const h = setup(t, { genres: type => (type === 'movie' ? genres() : [{ id: 7, name: 'Comedy', backdrops: [] }]) });
  let listening = 0;
  for (const [name, by] of [['addEventListener', 1], ['removeEventListener', -1]]) {
    const own = h.window[name];
    h.window[name] = function (type, ...rest) { if (type === 'je-hidden-content-changed') listening += by; return own.call(this, type, ...rest); };
  }
  const P = h.load(), tab = h.document.getElementById('tab');
  const sized = () => h.observers.filter(observer => observer.connected).length;
  const others = [sized(), listening];
  /** The watchers there are beside one for each row that is up. */
  const left = () => { const up = tab.querySelectorAll('.je-recommendations-section .itemsContainer').length; return [sized() - others[0] - up, listening - others[1] - up]; };
  const choose = async mode => { tab.querySelector(`.je-reco-tools [data-mode="${mode}"]`).click(); await until(() => allThere(tab), `the rows of ${mode}`); };
  void P.renderInto(tab);
  await until(() => allThere(tab), 'the rows');
  assert.deepEqual(left(), [0, 0], 'one each');
  // Another type fills the page again.
  for (const mode of ['tv', 'mixed', 'movies']) { await choose(mode); assert.deepEqual(left(), [0, 0], `after ${mode}`); }
  // Asked for again by its own button, the row comes after the page was filled for another type: it is not shown.
  const late = deferred(), asked = h.sliders.length;
  genres = () => late.promise;
  [...tab.querySelectorAll('.je-retry-row button')].at(-1).click();
  await until(() => h.sliders.length > asked, 'the genres asked for again');
  tab.querySelector('.je-reco-tools [data-mode="tv"]').click();
  late.resolve([{ id: 8, name: 'Drama', backdrops: [] }]);
  await until(() => allThere(tab), 'the rows of tv');
  assert.deepEqual([sections(tab).includes('Movie Genres'), ...left()], [false, 0, 0], 'the late one');
  P.disposeRender(tab);
  assert.deepEqual([sized(), listening], others, 'the page left');
});

for (const [dir, start, end, on] of [['ltr', 'left', 'right', 1], ['rtl', 'right', 'left', -1]]) test(`a row's arrow and its fading edge are on the side where more titles are, and the arrow goes there (${dir})`, async t => {
  const h = setup(t);
  h.document.documentElement.dir = dir;
  // As browsers count it: 0 where the row begins, and from right to left less with every step on.
  const sizes = { scrollWidth: 1200, clientWidth: 600, scrollLeft: 0 };
  for (const name of Object.keys(sizes)) Object.defineProperty(h.window.Element.prototype, name, { configurable: true, get() { return this.classList.contains('emby-scroller') ? sizes[name] : 0; }, set() {} });
  h.window.Element.prototype.scrollBy = function ({ left }) { sizes.scrollLeft += left; this.dispatchEvent(new h.window.Event('scroll')); };
  const P = h.load(), tab = h.document.getElementById('tab');
  void P.renderInto(tab);
  await until(() => allThere(tab), 'the rows');
  const row = tab.querySelector('.je-recommendations-section'), strip = row.querySelector('.emby-scroller');
  const sides = () => ['left', 'right'].filter(side => row.querySelector(`.je-scroll-btn.${side}`).classList.contains('show'));
  const fades = () => ['left', 'right'].filter(side => strip.classList.contains(`je-fade-${side[0]}`));
  const says = async (...expected) => { await settled(h); assert.deepEqual([sides(), fades()], [expected, expected]); };
  await says(end);
  row.querySelector('.je-scroll-btn.show').click();
  assert.equal(sizes.scrollLeft, on * 480);
  await says('left', 'right');
  sizes.scrollLeft = on * 600;
  strip.dispatchEvent(new h.window.Event('scroll'));
  await says(start);
  row.querySelector('.je-scroll-btn.show').click();
  assert.equal(sizes.scrollLeft, on * 120);
});

test('the sticky title reads the host header and stops with its page', async t => {
  const h = setup(t, { hash: '#/recommendations' });
  const P = h.load();
  await until(() => h.page()?.querySelector('.je-recommendations-section'), 'rows');
  const bar = h.document.createElement('div');
  h.document.body.appendChild(bar);
  h.JE.helpers.getHeaderBottom = () => 64;
  const stop = P.trackStickyBar(bar);
  assert.equal(bar.style.getPropertyValue('--je-sticky-top'), '64px');
  // Hidden behind a category every place reads as 0: that is not the top of the page.
  bar.getBoundingClientRect = () => ({ top: bar.closest('.hide') ? 0 : 200 });
  h.document.body.classList.add('hide');
  bar.classList.remove('je-stuck');
  h.document.dispatchEvent(new h.window.Event('scroll'));
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(bar.classList.contains('je-stuck'), false);
  h.document.body.classList.remove('hide');
  h.JE.helpers.getHeaderBottom = () => 80;
  stop();
  h.window.dispatchEvent(new h.window.Event('resize'));
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(bar.style.getPropertyValue('--je-sticky-top'), '64px');
});
