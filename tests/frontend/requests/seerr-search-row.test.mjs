// The Seerr row of the search page from one search to the next. Jellyfin takes its whole list out of the page while it
// loads the next one (`jellyfin` below does as its React page does), and the row inside it goes along. The shipped search
// integration, row and cards; Seerr's answers are held by the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred, jsonResponse } from '../helpers/harness.mjs';
import { nameless } from '../helpers/names.mjs';
import { advance } from '../helpers/runtime/clock.mjs';

const film = id => ({ id, mediaType: 'movie', title: `Film ${id}` });
/** Seerr is asked, and has not answered; Jellyfin asks later. */
const ASKED = 202, JELLYFIN_WAITS = 500;

const html = '<div id="searchPage"><div class="searchFields"><div class="inputContainer"><input id="searchTextInput"></div></div></div>';

/** `fetch`: the search goes through JE's own requests, to this. */
async function searchPage(t, { box = '', answer, seamlessScroll, fetch } = {}) {
  let navigate, bodyChanged;
  const resets = [], calls = [];
  const h = createHarness({
    html, ...(fetch && { fetch }),
    JE: {
      pluginConfig: { JellyseerrEnabled: true, JellyseerrShowGenreDiscovery: false, ShowCollectionsInSearch: false }, ...(seamlessScroll && { seamlessScroll }),
      t: (key, values) => values?.query ? `${key}:${values.query}` : key, toast() {}, escapeHtml: value => String(value),
      ...(!fetch && { session: { getEpoch: () => 0, isCurrent: () => true, onUserChange: (_name, fn) => resets.push(fn) } }),
      helpers: { onBodyMutation: (_name, fn) => { bodyChanged = fn; }, onNavigate: fn => { navigate = fn; }, trackUsage() {} },
      cdn: { selfhst: path => `/${path}` }, core: { ui: { addTouchTapListener() {} }, ...(!fetch && { api: { fetch: async () => ({}), plugin: async path => path.endsWith('/request') ? { id: 7 } : {} } }) },
      jellyseerrAPI: {
        checkUserStatus: async () => ({ active: true, userFound: true }), resolveJellyseerrBaseUrl: () => '',
        search(query, page, options = {}) {
          const call = { query, page, options, ...deferred() };
          calls.push(call);
          if (answer) call.resolve(answer(query));
          return call.promise;
        },
      },
    },
  });
  t.after(() => h.close());
  const { document } = h, page = document.getElementById('searchPage');
  document.getElementById('searchTextInput').value = box;
  const { checkUserStatus, resolveJellyseerrBaseUrl, search } = h.JE.jellyseerrAPI;
  if (fetch) for (const file of ['core/navigation.js', 'core/session.js', 'core/api-client.js', 'jellyseerr/request-manager.js']) h.load(file);
  h.load('jellyseerr/api.js');
  Object.assign(h.JE.jellyseerrAPI, { checkUserStatus, resolveJellyseerrBaseUrl, ...(!fetch && { search }) });
  for (const file of ['seerr-status.js', 'ui/ui-icons.js', 'ui/ui-styles.js', 'ui/ui-cards.js', 'ui/ui-buttons.js', 'ui/ui-results.js', 'jellyseerr.js']) h.load(`jellyseerr/${file}`);
  h.JE.initializeJellyseerrScript();
  await advance(0);

  const section = (title, type) => `<div class="verticalSection" id="${title}"><h2>${title}</h2><div is="emby-scroller" class="emby-scroller"><div class="card" data-type="${type}"></div></div></div>`;
  const jellyfin = {
    list: () => page.querySelector('.searchResults, .noItemsMessage:not(.jellyseerr-no-results-message)'),
    loading() { this.list()?.remove(); },
    results(...sections) {
      this.loading();
      page.insertAdjacentHTML('beforeend', `<div class="searchResults">${sections.map(title => section(title, { movies: 'Movie', people: 'Person' }[title])).join('')}</div>`);
    },
    nothing(query) { this.loading(); page.insertAdjacentHTML('beforeend', `<div class="noItemsMessage centerMessage">none for ${query}</div>`); },
  };
  const shown = el => !!el && h.window.getComputedStyle(el).display !== 'none';
  const row = () => document.querySelector('.jellyseerr-section');
  return {
    ...h, page, jellyfin, calls, shown, row,
    titles: () => shown(row()) ? [...row().querySelectorAll('.jellyseerr-card .cardText-first')].map(el => el.textContent) : [],
    places: () => shown(row()) ? row().querySelectorAll('.jellyseerr-card-placeholder').length : 0,
    /** What the list shows from top to bottom. */
    order: () => [...(page.querySelector('.searchResults')?.children ?? [])].filter(shown).map(el => el.id || 'seerr'),
    /** (Half a second after the last key: a new search, not someone typing on.) */
    async type(text) { await advance(500); const input = document.getElementById('searchTextInput'); input.value = text; input.dispatchEvent(new h.window.Event('input', { bubbles: true })); },
    reply: (query, ...items) => { calls.findLast(call => call.query === query).resolve({ results: items, page: 1, totalPages: 1 }); return advance(1); },
    navigate: () => navigate(), changeUser: () => resets.forEach(fn => fn()),
    /** Jellyfin draws the page anew, with what the box holds. */
    reopen(text) { page.outerHTML = html.replace('<input', `<input value="${text}"`); },
    bodyChanged: () => bodyChanged(),
  };
}

/**
 * Jellyfin's row element and the pair of arrows it gets for a mouse, as in elements/emby-scroller, elements/emby-scrollbuttons
 * and webcomponents.js, which tells them both that they entered or left the page: a row asks for its arrows each time it
 * enters, and puts them before itself when their file is there. `come` is that file, for the asking rows it is given.
 */
function jellyfinArrows({ document, window }) {
  const errors = [], asking = [], inPage = new Set();
  const attempt = act => { try { act(); } catch (error) { errors.push(error.message); } };
  const kinds = {
    'emby-scroller': {
      made: { addScrollEventListener(fn) { this.scroller?.add(fn); }, removeScrollEventListener(fn) { this.scroller?.delete(fn); } },
      enter() { this.scroller = new Set(); asking.push(() => this.insertAdjacentHTML('beforebegin', '<div is="emby-scrollbuttons" class="emby-scrollbuttons padded-right"></div>')); },
      leave() { this.scroller = null; },
    },
    'emby-scrollbuttons': {
      enter() {
        this.scroller = this.nextSibling;
        this.parentNode.classList.add('emby-scroller-container');
        this.innerHTML = '<button data-direction="left"></button><button data-direction="right"></button>';
        this.scrollHandler = () => {};
        this.scroller.addScrollEventListener(this.scrollHandler);
        window.requestAnimationFrame(() => attempt(() => this.scrollHandler()));
      },
      leave() { if (this.scroller && this.scrollHandler) this.scroller.removeScrollEventListener(this.scrollHandler); this.scroller = this.scrollHandler = null; },
    },
  };
  const each = (nodes, act) => { for (const node of nodes) if (node.localName) for (const el of [node, ...node.querySelectorAll('*')]) if (kinds[el.getAttribute('is')]) act(el, kinds[el.getAttribute('is')]); };
  // (One failure ends the whole batch, as there.)
  new window.MutationObserver(records => attempt(() => records.forEach(({ addedNodes, removedNodes }) => {
    each(addedNodes, (el, kind) => { if (inPage.has(el)) return; inPage.add(el); Object.assign(el, kind.made); kind.enter.call(el); });
    each(removedNodes, (el, kind) => { if (inPage.delete(el)) kind.leave.call(el); });
  }))).observe(document, { childList: true, subtree: true });
  return {
    errors,
    async come(count = asking.length) { asking.splice(0, count).forEach(put => put()); await advance(0); },
    /** For every row on the page: its pairs of arrows, and whether they follow it. */
    pairs: () => Object.fromEntries([...document.querySelectorAll('.searchResults .emby-scroller')].map(row => [row.parentElement.id || 'seerr',
      [...row.parentElement.querySelectorAll('.emby-scrollbuttons')].map(pair => pair.childElementCount === 2 && pair.nextSibling === row && row.scroller.has(pair.scrollHandler) ? 'works' : 'dead')])),
  };
}

/** "dark" searched, answered and on the page beside Jellyfin's results. */
async function searched(t, options) {
  const s = await searchPage(t, options);
  await s.type('dark');
  await advance(ASKED);
  s.jellyfin.results('movies', 'people');
  await s.reply('dark', film(1), film(2));
  assert.deepEqual(s.titles(), ['Film 1', 'Film 2']);
  assert.deepEqual(s.order(), ['movies', 'seerr', 'people']);
  return s;
}

test('every control of the row has a name', async t => {
  const s = await searched(t);
  assert.ok(s.row().querySelector('.jellyseerr-refresh-btn'));
  assert.deepEqual(nameless(s.row()), []);
});

test('one more word: the row stays until the new answer is here, and what is below it does not move', async t => {
  const s = await searched(t);
  const without = [];                       // every state of the page in which Jellyfin shows results and Seerr's row is missing
  const look = label => { if (s.jellyfin.list() && s.titles().length === 0) without.push(label); };
  const watcher = new s.window.MutationObserver(() => look('between'));
  watcher.observe(s.page, { childList: true, subtree: true });

  await s.type('dark kn');
  await advance(ASKED);
  look('the search has started');
  assert.equal(s.row().getAttribute('aria-busy'), 'true', 'it says that it is not the answer yet');
  await advance(JELLYFIN_WAITS - ASKED);
  s.jellyfin.loading();
  await advance(0);
  assert.equal(s.titles().length, 0, 'nothing jumps to the top while Jellyfin has no list');
  s.jellyfin.results('movies', 'people');
  await advance(0);
  look('Jellyfin has the new list');
  assert.deepEqual(s.order(), ['movies', 'seerr', 'people']);
  await s.reply('dark kn', film(3));
  look('Seerr has answered');
  watcher.disconnect();

  assert.deepEqual(without, []);
  assert.deepEqual(s.titles(), ['Film 3']);
  assert.equal(s.row().hasAttribute('aria-busy'), false);
  assert.deepEqual(s.order(), ['movies', 'seerr', 'people']);
  assert.equal(s.document.querySelectorAll('.jellyseerr-section').length, 1);
});

test('the first search: empty cards hold the row\'s place in Jellyfin\'s list until Seerr answers', async t => {
  const s = await searchPage(t);
  await s.type('dark');
  await advance(ASKED);
  assert.equal(s.places(), 0, 'no place is held where Jellyfin shows nothing yet');
  s.jellyfin.results('movies', 'people');
  await advance(0);
  assert.ok(s.places() > 0);
  assert.deepEqual(s.order(), ['movies', 'seerr', 'people']);
  await s.reply('dark', film(1));
  assert.deepEqual([s.places(), s.titles()], [0, ['Film 1']]);
  assert.deepEqual(s.order(), ['movies', 'seerr', 'people']);
});

test('an answer that is kept is drawn at once: no waiting row in between', async t => {
  const s = await searchPage(t, { answer: query => ({ results: [film(query.length)], page: 1, totalPages: 1 }) });
  s.jellyfin.results('movies');
  let waited = 0;
  new s.window.MutationObserver(() => { if (s.row()?.hasAttribute('aria-busy')) waited++; }).observe(s.page, { childList: true, subtree: true, attributes: true });
  await s.type('dark knight');
  await advance(ASKED);
  assert.deepEqual([s.titles(), waited], [['Film 11'], 0]);
});

test('a search that finds nothing takes the last row away; one that fails does not leave the last answer standing', async t => {
  const s = await searched(t);
  await s.type('darkx');
  await advance(ASKED);
  await s.reply('darkx');
  assert.equal(s.row(), null);
  assert.deepEqual(s.order(), ['movies', 'people']);

  await s.type('dark');
  await advance(ASKED);
  await s.reply('dark', film(1));
  await s.type('dark kn');
  await advance(ASKED);
  s.calls.at(-1).reject(new Error('Seerr is down'));
  await advance(1);
  assert.deepEqual(s.titles(), []);
  assert.equal(s.row()?.hasAttribute('aria-busy') ?? false, false);
});

test('a waiting row leaves Jellyfin\'s own message as it is; the answer\'s row stands in for it', async t => {
  const s = await searched(t);
  await s.type('dark kn');
  await advance(ASKED);
  s.jellyfin.nothing('dark kn');
  await advance(0);
  assert.ok(s.shown(s.jellyfin.list()));
  assert.equal(s.document.querySelector('.jellyseerr-no-results-message'), null);
  assert.equal(s.row().previousElementSibling, s.jellyfin.list());
  await s.reply('dark kn', film(3));
  assert.equal(s.shown(s.jellyfin.list()), false);
  assert.equal(s.document.querySelector('.jellyseerr-no-results-message').textContent, 'jellyseerr_no_results_jellyfin:dark kn');
  assert.equal(s.row().previousElementSibling.className, 'noItemsMessage centerMessage jellyseerr-no-results-message');
});

for (const [name, leave] of [
  ['the emptied box', s => s.type('')],
  ['another account', s => s.changeUser()],
  ['leaving the page', async s => { s.page.classList.add('hide'); s.navigate(); await advance(ASKED); }],
]) test(`a waiting row goes at once with ${name}, and a list that Jellyfin draws later does not bring it back`, async t => {
  const s = await searched(t);
  await s.type('dark kn');
  await advance(ASKED);
  s.jellyfin.loading();
  await advance(0);
  const [late] = s.calls.splice(-1);
  await leave(s);
  assert.equal(s.row(), null);
  s.jellyfin.results('movies', 'people');
  await advance(2000);
  late.resolve({ results: [film(3)], page: 1, totalPages: 1 });
  await advance(1);
  assert.deepEqual(s.titles(), [], 'nor does the late answer');
  // (The next account's own search holds its place; the others show Jellyfin's results alone.)
  assert.deepEqual(s.order(), s.calls.length > 1 ? ['movies', 'seerr', 'people'] : ['movies', 'people']);
});

test('a search page that lost its search shows no row beside Jellyfin\'s suggestions', async t => {
  const s = await searched(t);
  // Jellyfin empties the box itself: its address has no search any more, and no key was pressed.
  s.document.getElementById('searchTextInput').value = '';
  s.jellyfin.loading();
  s.page.insertAdjacentHTML('beforeend', '<div class="verticalSection searchSuggestions"></div>');
  await advance(0);
  assert.deepEqual(s.titles(), []);
  s.navigate();
  await advance(2000);
  assert.equal(s.row(), null);
});

test('an answer before Jellyfin\'s own list waits for it, and shows alone when that takes long', async t => {
  const s = await searchPage(t);
  await s.type('dark');
  await advance(ASKED);
  await s.reply('dark', film(1));
  assert.deepEqual(s.titles(), []);
  s.jellyfin.results('movies', 'people');
  await advance(0);
  assert.deepEqual([s.titles(), s.order()], [['Film 1'], ['movies', 'seerr', 'people']]);

  await s.type('dark kn');
  await advance(ASKED);
  s.jellyfin.loading();
  await s.reply('dark kn', film(3));
  assert.deepEqual(s.titles(), []);
  await advance(1500);
  assert.deepEqual(s.titles(), ['Film 3']);
  s.jellyfin.results('movies', 'people');
  await advance(0);
  assert.deepEqual(s.order(), ['movies', 'seerr', 'people']);
});

test('the row moves without the arrows Jellyfin gave it: its scroller adds them again', async t => {
  const s = await searched(t);
  s.row().querySelector('.emby-scroller').insertAdjacentHTML('beforebegin', '<div class="emby-scrollbuttons"></div>');
  s.jellyfin.loading();
  s.jellyfin.results('movies', 'people');
  await advance(0);
  assert.deepEqual(s.order(), ['movies', 'seerr', 'people']);
  assert.equal(s.row().querySelectorAll('.emby-scrollbuttons').length, 0);
});

for (const [name, come] of [
  ['at once', arrows => arrows.come()],
  ['one after the other', async arrows => { for (let i = 0; i < 6; i++) await arrows.come(1); }],
]) test(`a row that moves before Jellyfin has its arrows gets one pair, and no row beside it is left without: they come ${name}`, async t => {
  const s = await searchPage(t), arrows = jellyfinArrows(s);
  await s.type('dark');
  await advance(ASKED);
  await s.reply('dark', film(1), film(2));
  s.jellyfin.results('movies', 'people');
  await advance(0);
  assert.deepEqual(s.order(), ['movies', 'seerr', 'people']);
  await come(arrows);
  await advance(100);
  assert.deepEqual(arrows.errors, []);
  assert.deepEqual(arrows.pairs(), { movies: ['works'], seerr: ['works'], people: ['works'] });
});

test('Seerr answers in the moment the waiting row gets its arrows: they go with it, and the page reports no error', async t => {
  const s = await searchPage(t), arrows = jellyfinArrows(s);
  await s.type('dark');
  await advance(ASKED);
  await arrows.come();
  await advance(100);
  s.jellyfin.results('movies', 'people');
  await advance(0);
  await arrows.come();
  await s.reply('dark', film(1));
  await arrows.come();
  await advance(100);
  assert.deepEqual(arrows.errors, []);
  assert.deepEqual(arrows.pairs().seerr, ['works']);
});

test('the collections that join a search of one page, and a refresh with fewer titles: Jellyfin measures the row again, so that its arrows end with the last card', async t => {
  const s = await searchPage(t);
  s.JE.pluginConfig.ShowCollectionsInSearch = true;
  s.JE.jellyseerrAPI.addCollections = async items => items.map(item => ({ ...item, collection: { id: item.id + 100, name: `Set ${item.id}` } }));
  await s.type('dark');
  await advance(ASKED);
  s.jellyfin.results('movies');
  await s.reply('dark', film(1), film(2));
  // Jellyfin (elements/emby-scroller, lib/scroller) measures a row as it enters the page, not when cards come.
  const row = s.row().querySelector('.emby-scroller'), cards = () => row.querySelectorAll('.jellyseerr-card').length;
  let knows = cards();
  Object.defineProperty(row, 'clientWidth', { value: 900 });
  row.getScrollEventName = () => 'scrollanimate';
  row.scroller = { reload() { knows = cards(); } };
  assert.equal(knows, 2);
  await advance(1000);
  assert.deepEqual([cards(), knows], [4, 4]);
  s.row().querySelector('.jellyseerr-refresh-btn').click();
  await s.reply('dark', film(1));
  assert.deepEqual([cards(), knows], [2, 2]);
});

test('a page that opens with a search in its box asks for it before any time has passed', async t => {
  const s = await searched(t);
  s.calls.length = 0;
  s.reopen('dark');
  s.bodyChanged();
  assert.deepEqual(s.calls.map(call => call.query), ['dark']);
});

test('while a search is on its way the refresh button starts no other, and a request made meanwhile is not lost', async t => {
  const s = await searched(t);
  await s.type('dark kn');
  await advance(ASKED);
  s.calls.length = 0;
  s.row().querySelector('.jellyseerr-refresh-btn').click();
  assert.equal(s.calls.length, 0);
  // The state after a request is asked for again, past every cache, although the row still is the last search's.
  void s.JE.jellyseerr.fetchAndRenderResults('dark kn', { skipCache: true });
  assert.deepEqual(s.calls.map(call => [call.query, call.options.skipCache]), [['dark kn', true]]);
  await s.reply('dark kn', film(3));
  assert.deepEqual(s.titles(), ['Film 3']);
});

/** A title is requested on this page, and Seerr has taken it. */
const requested = (s, id, type = 'movie') => s.JE.jellyseerrAPI.requestMedia(id, type);
/** What the overview of the film's card offers, opened anew. */
function offered(s, title) {
  const card = [...s.row().querySelectorAll('.jellyseerr-card')].find(el => el.querySelector('.cardText-first').textContent === title);
  const pointer = type => card.querySelector('.cardScalable').dispatchEvent(new s.window.MouseEvent(type, { bubbles: true, relatedTarget: s.page }));
  pointer('mouseout'); pointer('mouseover');
  const button = card.querySelector('.jellyseerr-request-button');
  return [button.textContent.trim(), button.disabled];
}

test('a film requested while the next search is on its way is not offered again in the new row', async t => {
  const s = await searched(t);
  assert.deepEqual(offered(s, 'Film 1'), ['jellyseerr_btn_request', false]);
  await s.type('dark kn');
  await advance(ASKED);
  await requested(s, 1);
  await s.reply('dark kn', film(1), film(2));
  assert.deepEqual(s.titles(), ['Film 1', 'Film 2']);
  assert.notEqual(offered(s, 'Film 1')[0], 'jellyseerr_btn_request');
  assert.equal(offered(s, 'Film 1')[1], true);
  assert.deepEqual(offered(s, 'Film 2'), ['jellyseerr_btn_request', false], 'the others can be requested');

  // An answer asked for after it says itself how the request stands: here somebody has deleted it.
  await s.type('dark');
  await advance(ASKED);
  await s.reply('dark', film(1));
  assert.deepEqual(offered(s, 'Film 1'), ['jellyseerr_btn_request', false]);
});

test('the same while the row is refreshed, and a series with the number of the film stays as it is', async t => {
  const s = await searched(t);
  s.calls.length = 0;
  s.row().querySelector('.jellyseerr-refresh-btn').click();
  assert.equal(s.calls.length, 1);
  await requested(s, 1);
  await requested(s, 2, 'tv');
  await s.reply('dark', film(1), film(2));
  assert.equal(offered(s, 'Film 1')[1], true);
  assert.deepEqual(offered(s, 'Film 2'), ['jellyseerr_btn_request', false]);
});

test('a film whose request is confirmed while the cards of a further page are being built is not offered again there', async t => {
  const build = deferred();
  let more;
  const s = await searchPage(t, { seamlessScroll: {
    setupInfiniteScroll: (_state, _row, load) => { more = load; }, cleanupInfiniteScroll() {}, cardsNeeded: () => 1,
    async appendInSlices(row, items, create) { const cards = items.map(create); await build.promise; row.append(...cards); },
  } });
  await s.type('dark');
  await advance(ASKED);
  s.jellyfin.results('movies', 'people');
  s.calls.at(-1).resolve({ results: [film(3)], page: 1, totalPages: 2 });
  await advance(1);
  const page = more({});
  s.calls.at(-1).resolve({ results: [film(1), film(2)], page: 2, totalPages: 2 });
  await advance(1);
  await requested(s, 1);
  build.resolve();
  await page;
  assert.equal(offered(s, 'Film 1')[1], true);
  assert.deepEqual(offered(s, 'Film 2'), ['jellyseerr_btn_request', false]);
});

test('a film whose request is confirmed before its card on a further page is built has its mark there', async t => {
  const turn = deferred();
  let more;
  const s = await searchPage(t, { seamlessScroll: {
    setupInfiniteScroll: (_state, _row, load) => { more = load; }, cleanupInfiniteScroll() {}, cardsNeeded: () => 1,
    async appendInSlices(row, items, create) { row.append(create(items[0])); await turn.promise; row.append(...items.slice(1).map(create)); },
  } });
  s.load('jellyseerr/ui/ui-badges.js');
  await s.type('dark');
  await advance(ASKED);
  s.jellyfin.results('movies', 'people');
  s.calls.at(-1).resolve({ results: [film(3)], page: 1, totalPages: 2 });
  await advance(1);
  const page = more({});
  s.calls.at(-1).resolve({ results: [film(1), film(2), film(4)], page: 2, totalPages: 2 });
  await advance(1);
  await requested(s, 2);
  turn.resolve();
  await page;
  const marked = title => [...s.row().querySelectorAll('.jellyseerr-card')].find(el => el.querySelector('.cardText-first').textContent === title).querySelector('.jellyseerr-status-badge').style.display !== 'none';
  assert.deepEqual(['Film 1', 'Film 2', 'Film 4'].map(marked), [false, true, false]);
});

test('a film requested while a further page is on its way is not offered again there', async t => {
  let more;
  const s = await searchPage(t, { seamlessScroll: { setupInfiniteScroll: (_state, _row, load) => { more = load; }, cleanupInfiniteScroll() {}, cardsNeeded: () => 1 } });
  await s.type('dark');
  await advance(ASKED);
  s.jellyfin.results('movies', 'people');
  s.calls.at(-1).resolve({ results: [film(3)], page: 1, totalPages: 2 });
  await advance(1);
  const page = more({});
  assert.equal(s.calls.at(-1).page, 2);
  await requested(s, 1);
  s.calls.at(-1).resolve({ results: [film(1), film(2)], page: 2, totalPages: 2 });
  await page;
  assert.deepEqual(s.titles(), ['Film 3', 'Film 1', 'Film 2']);
  assert.equal(offered(s, 'Film 1')[1], true);
  assert.deepEqual(offered(s, 'Film 2'), ['jellyseerr_btn_request', false]);
});

// The box is emptied and the same search put in again at once (a suggestion of the keyboard, a paste): it starts anew, from
// page 1, which JE still has. With JE's own requests, because it is their order that counts: page 1 is there before the old
// page knows that it was given up.
test('the same search again while its fourth page is on its way: no page is passed over', async t => {
  let more;
  const asked = [], away = [];
  const s = await searchPage(t, {
    seamlessScroll: { setupInfiniteScroll: (_state, _row, load) => { more = load; }, cleanupInfiniteScroll() {}, cardsNeeded: () => 1 },
    fetch: (url, { signal } = {}) => {
      if (!String(url).includes('/jellyseerr/search?')) return Promise.resolve(jsonResponse({}));
      const page = Number(new URL(url).searchParams.get('page'));
      asked.push(page);
      if (page !== 4 || away.length) return Promise.resolve(jsonResponse({ results: [film(page)], page, totalPages: 9 }));
      return new Promise((_resolve, reject) => { away.push(signal); signal.addEventListener('abort', () => reject(signal.reason), { once: true }); });
    },
  });
  await s.type('dark');
  await advance(ASKED);
  s.jellyfin.results('movies', 'people');
  await advance(JELLYFIN_WAITS);
  await more({});
  await more({});
  assert.deepEqual([s.titles(), asked], [['Film 1', 'Film 2', 'Film 3'], [1, 2, 3]]);
  const old = more({}).catch(() => undefined);
  await advance(1);
  assert.deepEqual(asked, [1, 2, 3, 4]);

  await s.type('');
  assert.deepEqual(s.titles(), []);
  await s.type('dark');
  await advance(ASKED);
  await old;
  await advance(JELLYFIN_WAITS);
  assert.equal(away[0].aborted, true);
  assert.deepEqual(s.titles(), ['Film 1']);
  await more({});
  await more({});
  assert.deepEqual(s.titles(), ['Film 1', 'Film 2', 'Film 3']);
});
