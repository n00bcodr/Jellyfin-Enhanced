import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../../helpers/harness.mjs';

// What the Manage dialog and the Hidden Content page list, and where their cards lead.
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve)); };
const SHOW = '646003098f4dc870953118d252d50fb6', DASHED = '64600309-8f4d-c870-9531-18d252d50fb6';

function setup(t, items, { seerrOn = true, results = [], getItem = async () => { throw { status: 404 }; } } = {}) {
  const lookups = [], seerrCalls = [], opened = [];
  const seerr = name => async (...args) => { seerrCalls.push([name, args[0]]); return name === 'search' ? { results } : {}; };
  const h = createHarness({ html: '<div id="page"></div>', globals: { requestAnimationFrame: fn => fn(), setTimeout: () => 0, clearTimeout: () => {} },
    apiClient: { getCurrentUserId: () => 'me', getItem: async (user, id) => { lookups.push([user, id]); return getItem(user, id); }, ajax: async () => ({ success: true }) },
    JE: { userConfig: { hiddenContent: { items, settings: {} } }, pluginConfig: { HiddenContentEnabled: true, JellyseerrEnabled: seerrOn }, currentSettings: {}, state: {},
      session: { getEpoch: () => 0, isCurrent: () => true, onUserChange: () => () => {}, userScopedKey: key => key },
      t: key => key, toast: () => {}, escapeHtml: String, helpers: { isAdmin: () => false, addCSS: () => {}, onViewPage: () => {}, onBodyMutation: () => {} }, core: { api: {}, ui: {} },
      jellyseerrAPI: { search: seerr('search'), fetchMovieDetails: seerr('movie'), fetchTvShowDetails: seerr('tv') },
      jellyseerrMoreInfo: { open: (...args) => opened.push(args) } } });
  t.after(() => h.close());
  h.load('core/lifecycle.js');
  for (const name of ['data', 'save', 'dialogs', 'filter', 'buttons', 'styles', 'panel', 'init', 'page-state', 'page-styles', 'page-cards', 'page-admin', 'page-render', 'page-nav', 'page-init', 'page-entry']) h.load(`enhanced/hiddencontent/hidden-content-${name}.js`);
  h.JE.initializeHiddenContent();
  const { document, window } = h;
  return { ...h, hc: h.JE.hiddenContent, lookups, seerrCalls, opened,
    page() { const root = document.querySelector('#page'); h.JE.internals.hiddenContentPage.renderForCustomTab(root); return root; },
    type(input, text) { input.value = text; input.dispatchEvent(new window.Event('input', { bubbles: true })); },
    fail(img) { img.dispatchEvent(new window.Event('error')); },
    click(el) { const event = new window.Event('click', { bubbles: true, cancelable: true }); el.dispatchEvent(event); return event.defaultPrevented; } };
}
const film = (id, name) => ({ itemId: id, name, type: 'Movie', hideScope: 'global' });
const names = root => [...root.querySelectorAll('.je-hidden-item-name')].map(el => el.textContent);

function dialog(h) {
  h.hc.showManagementPanel();
  const root = h.document.querySelector('.je-hidden-management-overlay');
  return { root, search: root.querySelector('input'), title: () => root.querySelector('h2').textContent, empty: () => root.querySelector('.je-hidden-management-empty')?.textContent };
}

test('the Manage dialog does not bring an unhidden item back when its search is used', async t => {
  const h = setup(t, { a: film('a', 'Alpha one'), b: film('b', 'Alpha two') });
  const { root, search, title, empty } = dialog(h);
  root.querySelector('.je-hidden-item-unhide').click();
  h.type(search, 'alpha');
  assert.equal(names(root).length, 1);
  assert.equal(title(), 'hidden_content_manage_title (1)');
  root.querySelector('.je-hidden-management-toolbar button').click();
  h.document.querySelector('.je-question-yes').click();
  await new Promise(resolve => setImmediate(resolve));
  h.type(search, 'alph');
  assert.deepEqual([names(root), title(), empty()], [[], 'hidden_content_manage_title (0)', 'hidden_content_manage_empty']);
});

// The page has them under their show; here "Season 2" alone could be anybody's.
test('the Manage dialog says which show a season or an episode is of, and finds it by that', t => {
  const of = (id, name, type, seriesName) => ({ itemId: id, name, type, seriesName, hideScope: 'global' });
  const h = setup(t, { a: of('a', 'Season 2', 'Season', 'Dark'), b: of('b', 'Pilot', 'Episode', 'Lost'), c: film('c', 'Gamma') });
  const { root, search } = dialog(h), said = () => [...root.querySelectorAll('.je-hidden-item-card')].map(card => ['.je-hidden-item-name', '.je-hidden-item-meta'].map(part => card.querySelector(part).textContent)).sort();
  assert.deepEqual(said(), [['Gamma', 'jellyseerr_card_badge_movie'], ['Pilot', 'Lost · calendar_episode'], ['Season 2', 'Dark · requests_season']]);
  h.type(search, 'dark');
  assert.deepEqual(names(root), ['Season 2']);
});

test('unhiding the only match of a search leaves the count of everything still hidden', t => {
  const h = setup(t, { a: film('a', 'Alpha'), b: film('b', 'Beta'), c: film('c', 'Gamma') });
  const { root, search, title, empty } = dialog(h);
  h.type(search, 'beta');
  assert.equal(title(), 'hidden_content_manage_title (3)');
  root.querySelector('.je-hidden-item-unhide').click();
  assert.equal(title(), 'hidden_content_manage_title (2)');
  assert.equal(empty(), 'hidden_content_admin_add_none');
  h.type(search, '');
  assert.deepEqual(names(root).sort(), ['Alpha', 'Gamma']);
});

test('episodes of one show share a card whichever way its id is written', t => {
  const episode = (id, seriesId, number) => ({ itemId: id, name: id, type: 'Episode', seriesId, seriesName: 'The Show', seasonNumber: 1, episodeNumber: number });
  const h = setup(t, { e1: episode('e1', DASHED, 1), e2: episode('e2', SHOW, 2), [SHOW]: { itemId: SHOW, name: 'The Show', type: 'Series' } });
  const root = h.page();
  assert.equal(root.querySelectorAll('.je-hidden-group-card').length, 1);
  h.click(root.querySelector('.je-hidden-group-expand'));
  assert.equal(root.querySelectorAll('.je-hidden-group-item-unhide').length, 3);
});

// An address that changes by itself is Back to Jellyfin, which then shows the page as it was left: buttons and all.
test('a title in the list opens through Jellyfin\'s router, as from its poster', t => {
  const h = setup(t, { m: film('m', 'Film'), e: { itemId: 'e', name: 'Pilot', type: 'Episode', seriesId: SHOW, seriesName: 'The Show' } });
  const shown = []; h.window.Emby = { Page: { show: path => { shown.push(path); } } };
  const press = link => { link.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true })); };
  // The page Jellyfin left as this one opened. (The other windows of Hidden Content close with it.)
  h.document.dispatchEvent(new h.window.Event('viewhide', { bubbles: true }));
  const page = h.page(), links = [...page.querySelectorAll('.je-hidden-item-name, .je-hidden-group-poster-link')];
  for (const link of links) press(link);
  assert.deepEqual([...shown].sort(), [`#/details?id=${SHOW}`, '#/details?id=m']);
  shown.length = 0;
  press(dialog(h).root.querySelector('.je-hidden-item-poster-link[href$="=m"]'));
  assert.deepEqual(shown, ['#/details?id=m']);
});

test('two shows with the same name, hidden from Seerr, have a card each', t => {
  const show = tmdbId => ({ itemId: '', tmdbId, name: 'The Office', type: 'Series' });
  const h = setup(t, { 'tmdb-2996': show('2996'), 'tmdb-2316': show('2316'), x: { itemId: 'x', name: 'constructor', type: 'Episode' } });
  const root = h.page(), cards = [...root.querySelectorAll('.je-hidden-group-card')].filter(card => card.textContent.includes('The Office'));
  assert.equal(cards.length, 2);
  for (const card of cards) h.click(card.querySelector('.je-hidden-group-poster-link'));
  assert.deepEqual(h.opened.map(([id, type]) => [id, type]).sort((a, b) => a[0] - b[0]), [[2316, 'tv'], [2996, 'tv']]);
  assert.equal(root.querySelectorAll('.je-hidden-group-card').length, 3);
});

test('a hidden episode leads to its show, never to the film that has its TMDB number', async t => {
  const h = setup(t, { e: { itemId: 'e', name: 'Pilot', type: 'Episode', tmdbId: '603', seriesId: SHOW, seriesName: 'The Show' } },
    { results: [{ id: 5, mediaType: 'movie', title: 'The Show: the film' }, { id: 7, mediaType: 'tv', name: 'The Show' }] });
  const { root: manage } = dialog(h);
  for (const [root, poster] of [[h.page(), '.je-hidden-group-poster'], [manage, '.je-hidden-item-poster']]) {
    h.seerrCalls.length = h.opened.length = 0;
    const img = root.querySelector(poster);
    h.fail(img); await settle();
    assert.deepEqual(h.seerrCalls, [['search', 'The Show']]);
    h.click(img.parentElement);
    assert.deepEqual(h.opened.map(args => [...args]), [[7, 'tv']]);
  }
});

// A picture that does not load says nothing about the library: only the server's "not found" for this user does.
const listed = { s: { itemId: SHOW, name: 'The Show', type: 'Series', tmdbId: '7' }, m: { ...film('m', 'Film'), tmdbId: '603' }, n: film('n', 'No number') };
for (const [what, getItem] of [['is still in Jellyfin', async (_user, id) => ({ Id: id })], ['cannot be asked for', async () => { throw new TypeError('Failed to fetch'); }],
  ['is asked for at a failing server', async () => { throw { status: 503 }; }], ['is refused to this user', async () => { throw { status: 403 }; }]]) {
  test(`a title whose poster does not load and that ${what} keeps its Jellyfin page`, async t => {
    const h = setup(t, listed, { getItem, results: [{ id: 9, mediaType: 'movie', posterPath: '/found.jpg' }] });
    const { root: manage } = dialog(h), root = h.page();
    const images = [...manage.querySelectorAll('img'), ...root.querySelectorAll('img')];
    assert.equal(images.length, 6);
    for (const img of images) h.fail(img);
    await settle();
    for (const link of [...manage.querySelectorAll('a'), ...root.querySelectorAll('a')]) {
      assert.match(link.getAttribute('href'), /^#\/details\?id=/);
      assert.equal(h.click(link), false, link.outerHTML);
    }
    assert.deepEqual(h.opened, []);
    assert.ok(images.some(img => img.src.endsWith('/found.jpg')), 'other artwork is still looked for');
  });
}

test('a title the server no longer has opens in Seerr once its poster fails, and is looked up for the user who sees the list', async t => {
  const h = setup(t, listed, { results: [{ id: 9, mediaType: 'movie' }] });
  const { root: manage } = dialog(h), root = h.page();
  for (const [scope, expected] of [[manage, [[7, 'tv'], [603, 'movie'], [9, 'movie']]], [root, [[7, 'tv'], [603, 'movie'], [9, 'movie']]]]) {
    h.opened.length = 0;
    for (const img of scope.querySelectorAll('img')) h.fail(img);
    await settle();
    for (const link of scope.querySelectorAll('.je-hidden-item-poster-link, .je-hidden-group-poster-link')) assert.equal(h.click(link), true);
    assert.deepEqual(h.opened.map(args => [...args]).sort((a, b) => a[0] - b[0]), expected.sort((a, b) => a[0] - b[0]));
  }
  assert.deepEqual(new Set(h.lookups.map(([user]) => user)), new Set(['me']));
});

test('an answer that comes after the view was left marks nothing', async t => {
  let answer; const pending = new Promise((_, reject) => { answer = reject; });
  const h = setup(t, { m: { ...film('m', 'Film'), tmdbId: '603' } }, { getItem: () => pending });
  const root = h.page(), link = root.querySelector('.je-hidden-item-poster-link');
  h.fail(root.querySelector('img')); await settle();
  h.window.location.hash = '#/details?id=x'; h.window.dispatchEvent(new h.window.Event('hashchange'));
  answer({ status: 404 }); await settle();
  h.click(link);
  assert.deepEqual(h.opened, []);
});

test('a show Seerr does not know is not replaced by a film or a person it found instead', async t => {
  const h = setup(t, { e: { itemId: 'e', name: 'Pilot', type: 'Episode', seriesId: SHOW, seriesName: 'The Show' } }, { results: [{ id: 5, mediaType: 'movie', title: 'The Show' }] });
  const { root: manage } = dialog(h);
  for (const [root, poster] of [[h.page(), '.je-hidden-group-poster'], [manage, '.je-hidden-item-poster']]) {
    const img = root.querySelector(poster);
    h.fail(img); await settle();
    h.click(img.parentElement);
  }
  assert.deepEqual(h.opened, []);
});

test('with the Seerr integration off the lists ask Seerr nothing and open none of its windows', async t => {
  const h = setup(t, { e: { itemId: 'e', name: 'Pilot', type: 'Episode', seriesId: SHOW, seriesName: 'The Show' }, s: { itemId: 's', name: 'Series', type: 'Series', tmdbId: '7' },
    m: { ...film('m', 'Film'), tmdbId: '603' }, n: film('n', 'No number'), 'tmdb-8': { itemId: '', name: 'Only in Seerr', type: 'Series', tmdbId: '8' } }, { seerrOn: false, results: [{ id: 7, mediaType: 'tv' }] });
  const { root: manage } = dialog(h), root = h.page();
  for (const img of [...manage.querySelectorAll('img'), ...root.querySelectorAll('img')]) h.fail(img);
  await settle();
  assert.deepEqual(h.seerrCalls, []);
  for (const link of [...manage.querySelectorAll('a'), ...root.querySelectorAll('a')])
    // A title without a Jellyfin page leads nowhere: its "#" must not take the user Home.
    assert.equal(h.click(link), link.getAttribute('href') === '#');
  assert.deepEqual(h.opened, []);
});

test('the page search keeps the focus when it is cleared, and the cursor where it was', t => {
  const h = setup(t, { a: film('a', 'Alpha'), b: film('b', 'Beta') });
  const root = h.page(), box = () => root.querySelector('.je-hidden-content-page-search');
  box().focus(); h.type(box(), 'a'); h.type(box(), '');
  assert.equal(h.document.activeElement, box());
  box().value = 'alha'; box().setSelectionRange(3, 3); h.type(box(), 'alpha'); // sets the value again, so place the cursor after it
  box().setSelectionRange(3, 3); box().dispatchEvent(new h.window.Event('input', { bubbles: true }));
  assert.deepEqual([h.document.activeElement === box(), box().selectionStart, box().selectionEnd], [true, 3, 3]);
});

test('a redraw while the search box is not in use does not move the focus into it', t => {
  const h = setup(t, { a: film('a', 'Alpha'), b: film('b', 'Alpha two') });
  const root = h.page(), box = () => root.querySelector('.je-hidden-content-page-search');
  box().focus(); h.type(box(), 'alpha'); box().blur();
  h.hc.unhideItem('b');
  h.page();
  assert.notEqual(h.document.activeElement, box());
});
