// The Seerr icon's three search modes (upstream 8abc9132 and eeb0ae82, features-seerr-search-modes.test.mjs),
// on this tree's search page: the real controller, icon and styles; the Seerr calls are stubbed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';

const flush = () => new Promise(resolve => setImmediate(resolve));

async function searchPage(t, { plugin = async () => ({}), fetch, objectUrl, revokeUrl, status = async () => ({ active: true, userFound: true }) } = {}) {
  const toasts = [];
  const resets = new Map();
  const h = createHarness({
    fetch,
    html: `<div id="searchPage"><div class="searchFields"><div class="inputContainer"><input id="searchTextInput"></div></div><div class="searchResults">
      <div class="verticalSection" id="movies"></div>
      <div class="noItemsMessage" id="empty"></div>
    </div></div>`,
    JE: {
      pluginConfig: { JellyseerrEnabled: true, JellyseerrShowGenreDiscovery: false }, t: k => k, toast: text => toasts.push(text), escapeHtml: value => String(value),
      session: { getEpoch: () => 0, isCurrent: e => e === 0, onUserChange: (name, fn) => resets.set(name, fn) },
      helpers: { onBodyMutation() {}, onNavigate() {}, trackUsage() {} },
      cdn: { selfhst: path => `/${path}` }, core: { ui: { addTouchTapListener() {} }, api: { fetch: async () => ({ active: true, userFound: true }), plugin } },
      jellyseerrAPI: { checkUserStatus: status, search: async () => ({ results: [], totalPages: 1 }), fetchCollectionsForSearchResults: async () => [] },
    },
  });
  t.after(() => h.close());
  if (objectUrl) h.window.URL.createObjectURL = objectUrl;
  if (revokeUrl) h.window.URL.revokeObjectURL = revokeUrl;
  for (const file of ['seerr-status.js', 'ui/ui-icons.js', 'ui/ui-styles.js', 'ui/ui-results.js', 'jellyseerr.js']) h.load(`jellyseerr/${file}`);
  h.JE.initializeJellyseerrScript();
  await flush();
  const input = h.document.getElementById('searchTextInput');
  input.value = 'film';
  // The Seerr row as the search renders it, after startup has cleared the page.
  h.document.querySelector('.searchResults').insertAdjacentHTML('beforeend', '<div class="verticalSection jellyseerr-section"><h2 class="sectionTitle">Discover<button id="refresh"></button></h2></div>');
  const icon = h.document.getElementById('jellyseerr-search-icon');
  const cycle = () => icon.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  const shown = selector => {
    const el = h.document.querySelector(selector);
    return !!el && h.window.getComputedStyle(el).display !== 'none';
  };
  const visible = () => ['#movies', '#empty', '.jellyseerr-section'].filter(shown);
  const changeAccount = () => { for (const fn of resets.values()) fn(); };
  return { h, input, icon, cycle, visible, toasts, changeAccount };
}

test('a TV remote gets to the icon: Jellyfin stops at it, and it stands above the field, not in it', async t => {
  const { h, icon, input } = await searchPage(t);
  const style = () => h.window.getComputedStyle(icon);
  assert.ok(icon.classList.contains('focusable'), 'Jellyfin moves a TV remote only to such elements');
  assert.equal(style().position, 'absolute');
  h.document.documentElement.classList.add('layout-tv');
  // Left and right stay in a text field, so what stands in or beside it cannot be reached from it.
  assert.equal(style().position, 'static');
  assert.equal(h.window.getComputedStyle(input.parentElement).flexDirection, 'column');
  assert.equal(style().order, '-1');
  assert.equal(style().transform, 'none');
  // A game controller's A comes as a key, and Jellyfin adds a click unless that is taken.
  const press = new h.window.KeyboardEvent('keydown', { key: 'GamepadA', bubbles: true, cancelable: true });
  icon.dispatchEvent(press);
  assert.equal(icon.title, 'jellyseerr_icon_seerr_only_tooltip');
  assert.ok(press.defaultPrevented);
});

test('the icon cycles mixed, Seerr-only and library-only results, including rows that arrive later', async t => {
  const { h, icon, cycle, visible, toasts } = await searchPage(t);
  const lateRow = () => {
    h.document.querySelector('.searchResults').insertAdjacentHTML('beforeend', '<div class="verticalSection" id="late"></div>');
    return h.document.getElementById('late');
  };
  const title = () => h.document.querySelector('.sectionTitle').firstChild.textContent;
  // Seerr's own empty-results message stands in for Jellyfin's.
  h.document.getElementById('empty').classList.add('jellyseerr-native-message-hidden');
  assert.deepEqual(visible(), ['#movies', '.jellyseerr-section']);

  cycle();
  assert.deepEqual(visible(), ['.jellyseerr-section']);
  assert.equal(title(), 'jellyseerr_results_title');
  assert.equal(icon.title, 'jellyseerr_icon_seerr_only_tooltip');
  assert.equal(toasts.at(-1), 'jellyseerr_toast_filter_on');
  assert.ok(icon.classList.contains('is-filter-active'));
  // A library row that loads or redraws after the switch stays hidden too.
  const late = lateRow();
  assert.equal(h.window.getComputedStyle(late).display, 'none');
  // The Seerr row stays where the results put it.
  assert.equal(h.document.querySelector('.searchResults').lastElementChild, late);
  assert.equal(late.previousElementSibling, h.document.querySelector('.jellyseerr-section'));

  cycle();
  assert.deepEqual(visible(), ['#movies', '#empty'], 'the library rows and Jellyfin\'s own message, without the Seerr row');
  assert.notEqual(h.window.getComputedStyle(late).display, 'none');
  assert.equal(title(), 'jellyseerr_discover_title');
  assert.ok(h.document.getElementById('refresh'), 'the refresh button stays in the heading');
  assert.equal(icon.getAttribute('src'), '/svg/jellyfin.svg');
  assert.equal(icon.alt, 'Jellyfin');
  assert.equal(icon.title, 'jellyseerr_icon_library_only_tooltip');
  assert.equal(toasts.at(-1), 'jellyseerr_toast_filter_library');
  assert.ok(icon.classList.contains('is-filter-active'));

  cycle();
  assert.deepEqual(visible(), ['#movies', '.jellyseerr-section']);
  assert.equal(icon.getAttribute('src'), '/svg/seerr.svg');
  assert.equal(icon.alt, 'Seerr');
  assert.equal(icon.title, 'jellyseerr_icon_active_tooltip');
  assert.equal(toasts.at(-1), 'jellyseerr_toast_filter_off');
  assert.equal(icon.classList.contains('is-filter-active'), false);
});

test('clearing the search box returns to mixed results', async t => {
  const { h, input, icon, cycle, visible } = await searchPage(t);
  cycle();
  cycle();
  assert.equal(icon.alt, 'Jellyfin');

  input.value = '';
  input.dispatchEvent(new h.window.Event('input', { bubbles: true }));

  assert.equal(icon.alt, 'Seerr');
  assert.equal(icon.classList.contains('is-filter-active'), false);
  assert.equal(h.document.getElementById('searchPage').classList.contains('je-search-library'), false);
  assert.deepEqual(visible(), ['#movies', '#empty']);
});

test('a row rendered in Seerr-only mode still finds Jellyfin\'s empty message and stands in for it', async t => {
  const { h, cycle } = await searchPage(t);
  cycle();
  h.JE.jellyseerrUI.renderJellyseerrResults([], 'film', true, true, true);
  const empty = h.document.getElementById('empty');
  assert.ok(empty.classList.contains('jellyseerr-native-message-hidden'), 'the page\'s own message counts although the mode hides it');
  const message = h.document.querySelector('.jellyseerr-no-results-message');
  assert.ok(message, 'Seerr\'s message replaces it');
  assert.equal(h.document.getElementById('searchPage').classList.contains('je-search-seerr'), true, 'the mode is still on afterwards');
});

test('library-only mode shows the custom branding icon an admin uploaded, loaded once with the auth header', async t => {
  const plugin = [], images = [];
  const { h, input, icon, cycle } = await searchPage(t, {
    plugin: async path => { plugin.push(path); return { 'icon-transparent.png': true, 'banner-light.png': false }; },
    fetch: async (url, init) => { images.push({ url: String(url), auth: init?.headers?.Authorization }); return { ok: true, blob: async () => 'png' }; },
    objectUrl: blob => `blob:branding-${blob}`,
  });
  await flush();
  cycle();
  cycle();
  assert.equal(icon.getAttribute('src'), 'blob:branding-png');
  assert.equal(icon.alt, 'Jellyfin');
  assert.deepEqual(plugin, ['/BrandingStatus']);
  assert.equal(images.length, 1);
  assert.match(images[0].url, /\/JellyfinEnhanced\/BrandingImage/);
  assert.equal(images[0].auth, 'MediaBrowser Token="test-token"');

  cycle();
  assert.equal(icon.getAttribute('src'), '/svg/seerr.svg');
  input.value = '';
  input.dispatchEvent(new h.window.Event('input', { bubbles: true }));
  cycle();
  cycle();
  assert.equal(icon.getAttribute('src'), 'blob:branding-png');
  assert.deepEqual(plugin, ['/BrandingStatus'], 'loaded once');
  assert.equal(images.length, 1);
});

test('library-only mode keeps the Jellyfin logo without a branding icon or when the lookup fails', async t => {
  for (const plugin of [async () => ({ 'icon-transparent.png': false }), async () => { throw new Error('offline'); }]) {
    const { icon, cycle } = await searchPage(t, { plugin });
    await flush();
    cycle();
    cycle();
    assert.equal(icon.getAttribute('src'), '/svg/jellyfin.svg');
  }
});

test('an account change, maybe on another server, releases the branding icon and loads it again', async t => {
  let images = 0;
  const revoked = [];
  const { h, icon, cycle, changeAccount } = await searchPage(t, {
    plugin: async () => ({ 'icon-transparent.png': true }),
    fetch: async () => ({ ok: true, blob: async () => `png${++images}` }),
    objectUrl: blob => `blob:${blob}`,
    revokeUrl: url => revoked.push(url),
  });
  await flush();
  changeAccount();
  assert.deepEqual(revoked, ['blob:png1']);
  await new Promise(resolve => h.window.setTimeout(resolve, 20));
  cycle();
  cycle();
  assert.equal(icon.getAttribute('src'), 'blob:png2');
  assert.deepEqual(revoked, ['blob:png1']);
});

/** The search page with the real scroll engine; `search` answers for Seerr, and each card shows its title's number. */
async function searchRow(t, search) {
  const page = await searchPage(t);
  const { h } = page;
  h.document.querySelector('.jellyseerr-section').remove(); // (The fixture's own: here the search renders it.)
  h.window.IntersectionObserver = class { observe() {} disconnect() {} };
  h.window.Element.prototype.getClientRects = () => [{}];
  h.load('jellyseerr/seamless-scroll.js');
  Object.assign(h.JE.seamlessScroll.CONFIG.retry, { baseDelayMs: 1, maxDelayMs: 1 });
  const asked = [];
  // As core/api.ts answers: a failure is an empty page unless the caller asks to be told.
  h.JE.jellyseerrAPI.search = async (query, number, options = {}) => {
    asked.push(number);
    try { return await search(number); } catch (error) {
      if (options.throwOnError) throw error;
      return { results: [], totalResults: 0 };
    }
  };
  h.JE.jellyseerrAPI.addCollections = async results => results;
  const card = item => Object.assign(h.document.createElement('div'), { className: 'card', id: `title-${item.id}` });
  h.JE.jellyseerrUI.createJellyseerrCard = h.JE.internals.jellyseerrUi.createJellyseerrCard = card;
  const until = async condition => { for (let i = 0; i < 200 && !condition(); i++) await new Promise(resolve => setTimeout(resolve, 2)); return !!condition(); };
  return { ...page, asked, until, cards: () => [...h.document.querySelectorAll('.jellyseerr-section .card')].map(el => el.id),
    retry: () => h.document.querySelector('.jellyseerr-section .je-retry-row button') };
}
const found = (...ids) => ({ results: ids.map(id => ({ id, mediaType: 'movie', title: 'Film' })), page: 1, totalPages: 1 });

test('refreshing the Seerr row while Seerr is down keeps its titles and says so; the next refresh replaces them', async t => {
  let answer = () => found(1, 2);
  const row = await searchRow(t, () => answer());
  row.h.window.console.warn = () => {};
  await row.h.JE.jellyseerr.fetchAndRenderResults('film');
  assert.ok(await row.until(() => row.cards().length === 2));
  const refresh = () => row.h.document.querySelector('.jellyseerr-refresh-btn').click();
  answer = () => { throw new Error('Seerr is down'); };
  refresh();
  assert.ok(await row.until(() => row.asked.length === 2));
  await flush();
  assert.deepEqual(row.cards(), ['title-1', 'title-2']);
  assert.deepEqual(row.toasts, ['discovery_load_failed']);
  // The reload after a request is the same row again, unasked for.
  await row.h.JE.jellyseerr.fetchAndRenderResults('film', { skipCache: true });
  assert.deepEqual(row.cards(), ['title-1', 'title-2']);
  assert.equal(row.toasts.length, 1);
  answer = () => found(3);
  refresh();
  assert.ok(await row.until(() => String(row.cards()) === 'title-3'));
  assert.equal(row.toasts.length, 1);
});

test('a first search that fails shows the Seerr row with a retry, not nothing', async t => {
  let down = true;
  const row = await searchRow(t, () => { if (down) throw new Error('Seerr is down'); return found(7); });
  row.h.window.console.warn = () => {};
  await row.h.JE.jellyseerr.fetchAndRenderResults('film');
  assert.ok(await row.until(row.retry), 'a retry in the row');
  assert.deepEqual(row.cards(), []);
  down = false;
  row.retry().click();
  assert.ok(await row.until(() => String(row.cards()) === 'title-7'));
  assert.equal(row.retry(), null);
});

test('a first search that fails and then finds nothing leaves no row, as a search that finds nothing', async t => {
  let down = true;
  const row = await searchRow(t, () => { if (down) throw new Error('Seerr is down'); return found(); });
  row.h.window.console.warn = () => {};
  await row.h.JE.jellyseerr.fetchAndRenderResults('film');
  assert.ok(await row.until(row.retry), 'a retry in the row');
  down = false;
  row.retry().click();
  assert.ok(await row.until(() => !row.h.document.querySelector('.jellyseerr-section')));
});

test('refreshing a row whose titles Seerr no longer finds takes the row away', async t => {
  let answer = () => found(1);
  const row = await searchRow(t, () => answer());
  await row.h.JE.jellyseerr.fetchAndRenderResults('film');
  assert.ok(await row.until(() => row.cards().length === 1));
  answer = () => found();
  row.h.document.querySelector('.jellyseerr-refresh-btn').click();
  assert.ok(await row.until(() => !row.h.document.querySelector('.jellyseerr-section')));
});

test('without a Seerr account nothing is searched and no row offers a retry; once the account is linked the search goes out', async t => {
  let userFound = false;
  const page = await searchPage(t, { status: async () => ({ active: true, userFound }) });
  const { h } = page;
  h.document.querySelector('.jellyseerr-section').remove();
  const asked = [];
  h.JE.jellyseerrAPI.search = async title => { asked.push(title); throw Object.assign(new Error('not linked'), { status: 404 }); };
  h.window.console.warn = () => {};
  await h.JE.jellyseerr.fetchAndRenderResults('film');
  for (let i = 0; i < 100; i++) await new Promise(resolve => setTimeout(resolve, 2));
  assert.deepEqual(asked, []);
  assert.equal(h.document.querySelector('.jellyseerr-section'), null);
  assert.ok(page.icon.classList.contains('is-no-user'), 'the icon says why');
  userFound = true;
  h.JE.jellyseerrAPI.search = async title => { asked.push(title); return { results: [], page: 1, totalPages: 1 }; };
  await h.JE.jellyseerr.fetchAndRenderResults('film');
  assert.deepEqual(asked, ['film']);
  assert.ok(page.icon.classList.contains('is-active'));
});
