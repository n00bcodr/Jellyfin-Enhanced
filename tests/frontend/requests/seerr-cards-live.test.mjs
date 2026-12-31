// Seerr's cards while an administrator changes what they look like and lead to, and while the user hides titles
// (docs/rewrite/live.md): each card where it is, with nothing asked of Seerr.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';
import { liveFixture } from '../helpers/live.mjs';
import { advance } from '../helpers/runtime/clock.mjs';

const movie = { id: 1, mediaType: 'movie', title: 'New', overview: 'Text' };
const owned = { id: 2, mediaType: 'movie', title: 'Mine', mediaInfo: { status: 5, jellyfinMediaId: 'a'.repeat(32) } };
const series = { id: 3, mediaType: 'tv', name: 'Show' };
const collection = { id: 4, mediaType: 'collection', name: 'Trilogy' };

function cards(t, { config = {}, hidden = null, words = {} } = {}) {
  const { live, change } = liveFixture();
  const asked = [], region = { now: 'US' };
  const h = createHarness({ JE: {
    live, pluginConfig: { JellyseerrEnabled: true, ...config }, t: key => words[key] ?? key, toast() {}, escapeHtml: String,
    session: { getEpoch: () => 0, isCurrent: () => true, onUserChange() {} },
    jellyseerrMoreInfo: { open() {} }, cdn: { url: (_host, path) => `/cdn/${path}`, selfhst: path => `/${path}` },
    core: { ui: { addTouchTapListener() {}, addDelegatedTouchTapListener() {} }, api: { manager: { cacheStamp: () => 0 }, plugin: async path => {
      asked.push(path);
      const { searchParams } = new URL(path, 'http://a');
      return { results: Object.fromEntries(searchParams.get('items').split(',').map(key => [key, [{ provider_name: `On ${searchParams.get('region')}`, logo_path: '/logo.jpg' }, { provider_name: 'Ads', logo_path: '/ads.jpg' }]])) };
    } } },
    ...(hidden && { hiddenContent: hidden }),
  } });
  t.after(() => h.close());
  const { JE, document } = h;
  JE.jellyseerrAPI = { shouldShowAdvanced: () => false, resolveJellyseerrBaseUrl: () => JE.pluginConfig.JellyseerrBaseUrl ?? '', streamingRegion: null, async getStreamingRegion() { return this.streamingRegion = region.now; } };
  for (const file of ['seerr-status.js', 'ui/ui-icons.js', 'ui/ui-popover.js', 'ui/ui-badges.js', 'ui/ui-buttons.js', 'ui/ui-cards.js']) h.load(`jellyseerr/${file}`);
  document.body.innerHTML = '<div class="row"></div>';
  const row = document.querySelector('.row');
  for (const item of [movie, owned, series, collection]) row.append(JE.jellyseerrUI.createJellyseerrCard(structuredClone(item), true, true));
  const card = title => [...row.children].find(el => el.querySelector('.cardText-first').textContent === title);
  const over = (el, type = 'mouseover') => el.querySelector('.cardImageContainer').dispatchEvent(new h.window.MouseEvent(type, { bubbles: true, relatedTarget: document.body }));
  return {
    ...h, row, card, over, asked, region, link: title => card(title).querySelector('.cardText-first a'),
    icons: title => [...card(title).querySelectorAll('.jellyseerr-elsewhere-icons img')].map(img => img.title),
    async set(values) { Object.assign(JE.pluginConfig, values); asked.length = 0; change({ config: Object.keys(values) }); await advance(5000); },
    async tell(what) { change(what); await advance(5000); },
  };
}

test('a card leads to More Info, to Seerr or to Jellyfin as the settings of now say, and stays the element it was', async t => {
  const h = cards(t, { config: { JellyseerrUseMoreInfoModal: true, JellyseerrBaseUrl: 'https://seerr.example' } });
  const elements = [...h.row.children];
  assert.equal(h.link('New').getAttribute('href'), '#');
  await h.set({ JellyseerrUseMoreInfoModal: false });
  assert.equal(h.link('New').getAttribute('href'), 'https://seerr.example/movie/1');
  assert.equal(h.link('New').target, '_blank');
  assert.equal(h.link('Mine').getAttribute('href'), `#!/details?id=${'a'.repeat(32)}`);
  h.JE.pluginConfig.JellyseerrBaseUrl = 'https://other.example';
  await h.tell({ config: ['JellyseerrBaseUrl'], answers: true });
  assert.equal(h.link('New').getAttribute('href'), 'https://other.example/movie/1');
  await h.set({ JellyseerrUseMoreInfoModal: true });
  assert.equal(h.link('New').getAttribute('href'), '#');
  assert.equal(h.link('New').hasAttribute('target'), false);
  assert.equal(h.link('New').title, 'New');

  h.over(h.card('Mine'));
  assert.ok(h.card('Mine').querySelector('.jellyseerr-overview'));
  await h.set({ JellyseerrAvailablePosterLinksToJellyfin: true });
  assert.equal(h.card('Mine').querySelector('.jellyseerr-overview'), null, 'its poster is a link now');
  h.over(h.card('Mine'));
  assert.equal(h.card('Mine').querySelector('.jellyseerr-overview'), null);
  await h.set({ JellyseerrAvailablePosterLinksToJellyfin: false });
  h.over(h.card('Mine'));
  assert.ok(h.card('Mine').querySelector('.jellyseerr-overview'));
  assert.deepEqual([...h.row.children], elements);
});

test('one service to ignore that is no pattern is taken by its letters, and the others count all the same', async t => {
  const h = cards(t, { config: { ShowElsewhereOnJellyseerr: true, IGNORE_PROVIDERS: '*, +Plus, Ads' } });
  await advance(5000);
  assert.deepEqual(h.icons('New'), ['On US']);
});

test('the 4K buttons come and go on a card that is open, and its focus stays', async t => {
  const h = cards(t);
  for (const [title, name] of [['New', 'JellyseerrEnable4KRequests'], ['Show', 'JellyseerrEnable4KTvRequests']]) {
    const card = h.card(title), arrow = () => card.querySelector('.jellyseerr-split-arrow');
    h.over(card);
    assert.equal(arrow(), null);
    card.querySelector('.jellyseerr-request-button').focus();
    await h.set({ [name]: true });
    assert.ok(arrow(), name);
    assert.equal(card.querySelectorAll('.jellyseerr-overview').length, 1);
    assert.ok(card.contains(h.document.activeElement));
    arrow().click();
    assert.ok(h.document.querySelector('.jellyseerr-4k-popup'));
    await h.set({ [name]: false });
    assert.equal(arrow(), null);
    assert.equal(h.document.querySelector('.jellyseerr-4k-popup'), null);
    h.over(card, 'mouseout');
  }
});

test('the streaming services on the posters follow their switch, the region and the lists, once each', async t => {
  const h = cards(t, { config: { ShowElsewhereOnJellyseerr: false } });
  await advance(5000);
  assert.deepEqual(h.asked, []);
  await h.set({ ShowElsewhereOnJellyseerr: true });
  assert.deepEqual(h.icons('New'), ['On US', 'Ads']);
  assert.equal(h.asked.length, 1);
  await h.set({ IGNORE_PROVIDERS: 'Ads' });
  assert.deepEqual(h.icons('New'), ['On US']);
  await h.set({ DEFAULT_REGION: 'DE' });
  assert.deepEqual(h.icons('Show'), ['On DE']);
  h.region.now = 'FR';
  await h.set({ ElsewhereUseSeerrRegion: true });
  assert.deepEqual(h.icons('Show'), ['On FR']);
  assert.deepEqual(h.icons('Trilogy'), []);
  await h.set({ JellyseerrUseMoreInfoModal: true });
  assert.deepEqual(h.asked, [], 'only what changes the icons asks for them');
  await h.set({ ShowElsewhereOnJellyseerr: false });
  assert.deepEqual(h.icons('New'), []);
  assert.equal(h.document.querySelector('.has-icons, .jellyseerr-has-provider-icons'), null);
});

test('the hide button follows Hidden Content, and a title hidden elsewhere leaves the row until it is shown again', async t => {
  const settings = { enabled: true, showHideButtons: true, showButtonJellyseerr: true }, titles = new Set();
  const hidden = { getSettings: () => settings, isHiddenByTmdbId: id => titles.has(id), filterJellyseerrResults: items => items.filter(item => !titles.has(item.id)), confirmAndHide() {} };
  const h = cards(t, { hidden });
  const buttons = () => [...h.row.children].map(card => !!card.querySelector('.je-hide-btn'));
  const say = () => h.window.dispatchEvent(new h.window.CustomEvent('je-hidden-content-changed'));
  assert.deepEqual(buttons(), [true, true, true, false]);
  settings.showButtonJellyseerr = false;
  say();
  assert.deepEqual(buttons(), [false, false, false, false]);
  settings.showButtonJellyseerr = true;
  titles.add(1);
  say();
  assert.deepEqual(buttons(), [true, true, true, false]);
  assert.equal(h.card('New').style.display, 'none');
  assert.equal(h.card('Mine').style.display, '');
  titles.clear();
  say();
  assert.equal(h.card('New').style.display, '');
  delete h.JE.hiddenContent;
  await h.set({ HiddenContentEnabled: false });
  assert.deepEqual(buttons(), [false, false, false, false]);
  h.JE.hiddenContent = hidden;
  await h.set({ HiddenContentEnabled: true });
  assert.deepEqual(buttons(), [true, true, true, false]);
});

test('the words on a card are those of the language of now', async t => {
  const words = {};
  const h = cards(t, { words });
  words.jellyseerr_card_badge_movie = 'Film';
  words.jellyseerr_btn_request = 'Anfragen';
  h.over(h.card('New'));
  await h.tell({ words: true });
  assert.equal(h.card('New').querySelectorAll('.jellyseerr-media-badge').length, 1);
  assert.equal(h.card('New').querySelector('.jellyseerr-media-badge').textContent, 'Film');
  assert.equal(h.card('New').querySelector('.jellyseerr-request-button').textContent.trim(), 'Anfragen');
});
