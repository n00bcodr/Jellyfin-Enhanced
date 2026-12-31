import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, plain } from '../../helpers/harness.mjs';

// Which titles an entry of the hidden list covers, and which entry a Hidden button takes away again.
// TMDB numbers films, shows, episodes and people separately: 1396 is one film and another show.
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve)); };
const entries = (...list) => Object.fromEntries(list.map(([key, type, more]) => [key, { itemId: key.startsWith('tmdb-') ? '' : key, tmdbId: '1396', name: key, type, hideScope: 'global', ...more }]));

function setup(t, items = {}, { url, html = '', getItem, scripts = [], JE = {} } = {}) {
  const h = createHarness({ url, html, globals: { requestAnimationFrame: fn => fn(), setTimeout: () => 0 }, apiClient: { ajax: async () => ({}), getItem },
    JE: { userConfig: { hiddenContent: { items, settings: {} } }, t: key => key, currentSettings: {}, pluginConfig: {}, escapeHtml: String,
      jellyseerrAPI: { resolveJellyseerrBaseUrl: () => 'http://seerr:5055' }, cdn: { url: path => path, selfhst: path => path },
      session: { getEpoch: () => 0, isCurrent: () => true, onUserChange: () => () => {}, userScopedKey: key => key }, ...JE } });
  t.after(() => h.close());
  // Every confirmation is skipped, as after "Don't ask again for 15 minutes".
  h.window.localStorage.setItem('je_hide_confirm_suppressed_until', new Date(Date.now() + 3600000).toISOString());
  for (const name of ['data', 'save', 'dialogs', 'filter', 'buttons', 'styles', 'panel', 'init']) h.load(`enhanced/hiddencontent/hidden-content-${name}.js`);
  h.JE.initializeHiddenContent();
  for (const script of scripts) h.load(script);
  return { ...h, hc: h.JE.hiddenContent };
}
const film = { id: 1396, mediaType: 'movie' }, show = { id: 1396, mediaType: 'tv' };

test('a hidden film does not hide the show with the same TMDB number, nor the reverse', t => {
  for (const [type, hiddenOne, other] of [['Movie', film, show], ['Series', show, film]]) {
    const { hc } = setup(t, entries(['tmdb-1396', type]));
    assert.deepEqual(plain(hc.filterJellyseerrResults([hiddenOne, other], 'discovery')), [other]);
    assert.equal(hc.isHiddenByTmdbId(1396, hiddenOne.mediaType), true);
    assert.equal(hc.isHiddenByTmdbId(1396, other.mediaType), false);
    const event = item => ({ tmdbId: 1396, title: item.mediaType, type: item.mediaType === 'tv' ? 'Series' : 'Movie' });
    assert.deepEqual(plain(hc.filterCalendarEvents([event(hiddenOne), event(other)])), [event(other)]);
    const request = item => ({ id: 1, tmdbId: 1396, type: item.mediaType });
    assert.deepEqual(plain(hc.filterRequestItems([request(hiddenOne), request(other)])), [request(other)]);
  }
});

test('a hidden film leaves the download of the show with the same TMDB number on the Requests page, and the reverse', async t => {
  // As the server sends them: a row of the queue names the service it is from.
  const queue = [['Sonarr', 'The show'], ['Radarr', 'The film']].map(([source, title], id) => ({ id, source, title, tmdbId: 1396, status: 'downloading' }));
  for (const [type, left] of [['Movie', 'The show'], ['Series', 'The film']]) {
    const h = setup(t, entries(['tmdb-1396', type]), { html: '<div id="je-downloads-container"></div>',
      JE: { helpers: { hydrateAvatarImages() {} }, core: { api: { plugin: async () => ({ items: queue, errors: [], requests: [] }) }, ui: { injectCss() {}, skeletonGridHtml: () => '' } } },
      scripts: ['styles', 'data', 'render-helpers', 'render-cards', 'render'].map(name => `arr/requests/requests-page-${name}.js`) });
    await h.JE.internals.requestsPage.loadAllData();
    assert.deepEqual(Array.from(h.document.querySelectorAll('.je-download-title'), title => title.textContent), [left]);
    assert.match(h.document.querySelector('.je-downloads-tab').textContent, /1/, 'its tab counts it');
  }
});

test('the TMDB number of a hidden episode, season or person hides no film or show', t => {
  const { hc } = setup(t, entries(['e', 'Episode'], ['s', 'Season'], ['p', 'Person']));
  assert.deepEqual(plain(hc.filterJellyseerrResults([film, show], 'discovery')), [film, show]);
  assert.equal(hc.isHidden('e'), true);
});

test('an entry stored without its type, and a title that does not say what it is, match by number alone', t => {
  const untyped = setup(t, entries(['tmdb-1396', ''])).hc;
  assert.deepEqual(plain(untyped.filterJellyseerrResults([film, show], 'discovery')), []);
  assert.equal(setup(t, entries(['tmdb-1396', 'Series'])).hc.isHiddenByTmdbId(1396), true);
});

test('a request is matched by its TMDB number, never by its own number', t => {
  const { hc } = setup(t, entries(['tmdb-1396', 'Movie']));
  assert.equal(hc.filterRequestItems([{ id: 1396, type: 'movie' }]).length, 1);
});

test('hiding a show keeps the hidden film with the same TMDB number, and each is found again', t => {
  const { hc } = setup(t, entries(['tmdb-1396', 'Movie', { name: 'The film' }]));
  const hideShow = () => hc.hideItem({ itemId: '', tmdbId: 1396, type: 'Series', name: 'The show' });
  hideShow(); hideShow();
  assert.deepEqual(plain(hc.getAllHiddenItems().map(item => [item._key, item.name, item.type])), [['tmdb-1396', 'The film', 'Movie'], ['tmdb-tv-1396', 'The show', 'Series']]);
  assert.equal(hc.unhideTitle({ tmdbId: 1396, mediaType: 'movie' }), true);
  hideShow();
  assert.deepEqual(plain(hc.getAllHiddenItems().map(item => item._key)), ['tmdb-tv-1396']);
});

test('the Hidden button of a Seerr card shows a title hidden before it was in the library', async t => {
  const cards = ['core/ui-kit.js', 'jellyseerr/seerr-status.js', 'jellyseerr/ui/ui-icons.js', 'jellyseerr/ui/ui-badges.js', 'jellyseerr/ui/ui-cards.js'];
  const h = setup(t, entries(['tmdb-1396', 'Movie'], ['tmdb-tv-1396', 'Series']), { scripts: cards });
  const card = h.JE.jellyseerrUI.createJellyseerrCard({ ...film, title: 'Film', mediaInfo: { status: 5, jellyfinMediaId: 'abc' } }, true, true);
  h.document.body.append(card);
  const button = card.querySelector('.je-hide-btn');
  assert.ok(button.classList.contains('je-already-hidden'));
  button.click();
  assert.deepEqual(plain(h.hc.getAllHiddenItems().map(item => item._key)), ['tmdb-tv-1396']);
  assert.equal(button.classList.contains('je-already-hidden'), false);
});

test('the Hidden button on an episode shows the show again that it hid', async t => {
  const items = { ep: { Id: 'ep', Type: 'Episode', SeriesId: 'show', SeriesName: 'Show', ProviderIds: {} }, show: { Id: 'show', Type: 'Series', ProviderIds: { Tmdb: '99' } } };
  const debounced = {};
  const h = setup(t, {}, { url: 'http://jellyfin.test/web/index.html#!/details?id=ep', getItem: async (_user, id) => items[id], scripts: ['enhanced/itemdetails/features-details-page.js'],
    html: '<div id="itemDetailPage"><h1 class="itemName">Pilot</h1><div class="itemMiscInfo itemMiscInfo-primary"><div class="mediaInfoItem">2020</div></div><div class="detailButtons"></div></div>',
    JE: { helpers: { debounce: (fn, wait) => { debounced[wait] = fn; return () => {}; }, onBodyMutation() {}, onViewPage() {} }, core: { navigation: { onViewPage() {}, onNavigate() {} } } } });
  debounced[100](); await settle();
  const button = h.document.querySelector('.je-detail-hide-btn');
  button.click(); await settle();
  [...h.document.querySelectorAll('.je-hide-confirm-hide')].at(-1).click(); // the episode, or the whole show
  await settle();
  assert.equal(h.hc.isHidden('show'), true);
  assert.ok(button.classList.contains('je-already-hidden'));
  button.click();
  assert.equal(h.hc.isHidden('show'), false);
  assert.equal(button.classList.contains('je-already-hidden'), false);
});

for (const type of ['Episode', 'Season']) test(`the button on the page of ${type === 'Season' ? 'a season' : 'an episode'} says that its show is hidden, and shows it again`, async t => {
  const items = { ep: { Id: 'ep', Type: type, SeriesId: 'show', SeriesName: 'Show', ProviderIds: {} } }, debounced = {};
  const h = setup(t, entries(['show', 'Series'], ['ep', type]), { url: 'http://jellyfin.test/web/index.html#/details?id=ep', getItem: async (_user, id) => items[id], scripts: ['enhanced/itemdetails/features-details-page.js'],
    html: '<div id="itemDetailPage"><h1 class="itemName">Pilot</h1><div class="itemMiscInfo itemMiscInfo-primary"><div class="mediaInfoItem">2020</div></div><div class="detailButtons"></div></div>',
    JE: { helpers: { debounce: (fn, wait) => { debounced[wait] = fn; return () => {}; }, onBodyMutation() {}, onViewPage() {} }, core: { navigation: { onViewPage() {}, onNavigate() {} } } } });
  debounced[100](); await settle();
  const button = h.document.querySelector('.je-detail-hide-btn'), crossed = () => button.classList.contains('je-already-hidden');
  assert.equal(crossed(), true, 'opened afresh');
  button.click();
  assert.deepEqual([h.hc.isHidden('ep'), h.hc.isHidden('show'), crossed()], [false, true, true], 'its show is still hidden');
  button.click();
  assert.deepEqual([h.hc.isHidden('show'), crossed()], [false, false]);
  h.hc.hideItem({ itemId: 'show', name: 'Show', type: 'Series' }); await settle();
  assert.equal(crossed(), true, 'the show was hidden elsewhere');
});

for (const [what, choice, hiddenId] of [['a film', 0, 'film'], ['an episode', 0, 'ep'], ["an episode's whole show", -1, 'show']]) test(`Undo after hiding ${what} on its page brings the button back to Hide`, async t => {
  const items = { film: { Id: 'film', Type: 'Movie', ProviderIds: {} }, ep: { Id: 'ep', Type: 'Episode', SeriesId: 'show', SeriesName: 'Show', ProviderIds: {} }, show: { Id: 'show', Type: 'Series', ProviderIds: {} } };
  const debounced = {}, page = hiddenId === 'film' ? 'film' : 'ep';
  const h = setup(t, {}, { url: `http://jellyfin.test/web/index.html#/details?id=${page}`, getItem: async (_user, id) => items[id], scripts: ['enhanced/itemdetails/features-details-page.js'],
    html: '<div id="itemDetailPage"><h1 class="itemName">Pilot</h1><div class="itemMiscInfo itemMiscInfo-primary"><div class="mediaInfoItem">2020</div></div><div class="detailButtons"></div></div>',
    JE: { helpers: { debounce: (fn, wait) => { debounced[wait] = fn; return () => {}; }, onBodyMutation() {}, onViewPage() {} }, core: { navigation: { onViewPage() {}, onNavigate() {} } } } });
  debounced[100](); await settle();
  const button = h.document.querySelector('.je-detail-hide-btn');
  button.click(); await settle();
  [...h.document.querySelectorAll('.je-hide-confirm-hide')].at(choice).click(); await settle();
  assert.equal(h.hc.isHidden(hiddenId), true); assert.equal(button.title, 'Hidden');
  h.document.querySelector('.je-undo-btn').click(); await settle();
  assert.equal(h.hc.isHidden(hiddenId), false);
  assert.equal(button.title, 'Hide'); assert.equal(button.classList.contains('je-already-hidden'), false);
  // And the button hides again, as if nothing had happened.
  button.click(); await settle();
  [...h.document.querySelectorAll('.je-hide-confirm-hide')].at(choice).click(); await settle();
  assert.equal(h.hc.isHidden(hiddenId), true);
});

test('a browser whose store is full hides the title all the same when "Don\'t ask again for 15 minutes" is ticked', async t => {
  const items = { film: { Id: 'film', Type: 'Movie', ProviderIds: {} } }, debounced = {};
  const h = setup(t, {}, { url: 'http://jellyfin.test/web/index.html#/details?id=film', getItem: async (_user, id) => items[id], scripts: ['enhanced/itemdetails/features-details-page.js'],
    html: '<div id="itemDetailPage"><h1 class="itemName">Heat</h1><div class="itemMiscInfo itemMiscInfo-primary"><div class="mediaInfoItem">1995</div></div><div class="detailButtons"></div></div>',
    JE: { helpers: { debounce: (fn, wait) => { debounced[wait] = fn; return () => {}; }, onBodyMutation() {}, onViewPage() {} }, core: { navigation: { onViewPage() {}, onNavigate() {} } } } });
  h.window.localStorage.clear();
  h.window.Storage.prototype.setItem = () => { throw new h.window.DOMException('full', 'QuotaExceededError'); };
  debounced[100](); await settle();
  h.document.querySelector('.je-detail-hide-btn').click(); await settle();
  h.document.querySelector('.je-hide-confirm-options input').checked = true;
  h.document.querySelector('.je-hide-confirm-hide').click(); await settle();
  assert.deepEqual([h.document.querySelector('.je-hide-confirm-overlay'), h.hc.isHidden('film')], [null, true]);
});

test('a Hidden button on a card shows the item again under whichever ID it was stored', t => {
  const id = '0123456789abcdef0123456789abcdef', dashed = '01234567-89ab-cdef-0123-456789abcdef';
  const h = setup(t, { [dashed]: { itemId: dashed, name: 'A', hideScope: 'global' }, [id]: { itemId: id, name: 'A', hideScope: 'nextup' } }, { html: `<div class="card" data-id="${id}" data-type="Movie"><div class="cardBox"></div></div>` });
  h.hc.updateSettings({ showButtonLibrary: true });
  h.hc.addLibraryHideButtons();
  h.document.querySelector('.je-hide-btn').click();
  assert.equal(h.hc.isHidden(id), false);
  assert.deepEqual(plain(h.hc.getAllHiddenItems().map(item => item.hideScope)), ['nextup'], 'its Next Up hide is a separate entry');
});
