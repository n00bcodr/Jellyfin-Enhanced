import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, englishT } from '../../helpers/harness.mjs';
import { liveFixture } from '../../helpers/live.mjs';
import { everyPageCore } from '../../helpers/every-page-core.mjs';

// Letterboxd links and Awards on a details page that stays open while an administrator changes their settings
// (docs/rewrite/live.md): the pattern for what is added to a details page.
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(done => setImmediate(done)); };

async function details(t, script, start, config, more = {}) {
  const { live, change } = liveFixture();
  const h = createHarness({ url: 'http://jellyfin.test/web/#/details?id=one', html: '<div id="itemDetailPage"><div class="tagline"></div><div class="itemExternalLinks"></div></div>',
    apiClient: { getItem: async () => ({ Type: 'Movie', ProviderIds: { Tmdb: 7, Imdb: 'tt1' } }) }, globals: { requestIdleCallback: fn => fn() },
    JE: { live, pluginConfig: { ...config }, cdn: { url: (_source, path) => `/cdn/${path}`, selfhst: path => `/cdn/${path}` }, t: (key, args) => args ? `${key} ${args.count ?? ''}` : key, escapeHtml: String,
      helpers: { getItemCached: async () => ({ Type: 'Movie', ProviderIds: { Tmdb: 7, Imdb: 'tt1' } }), onBodyMutation: () => ({ unsubscribe() {} }),
        onViewPage: (fn, options) => { if (options?.immediate) fn(null, h?.document.querySelector('#itemDetailPage')); return () => {}; } }, ...more } });
  t.after(() => h.close());
  h.load(script);
  h.JE[start]();
  await settle();
  return { ...h, page: h.document.querySelector('#itemDetailPage'), async tell(what) { change(what); await settle(); },
    async set(values) { Object.assign(h.JE.pluginConfig, values); change({ config: Object.keys(values) }); await settle(); } };
}

test('Letterboxd links come, change from text to icon and go with their settings, one at a time', async t => {
  const h = await details(t, 'others/letterboxd-links.js', 'initializeLetterboxdLinksScript', { LetterboxdEnabled: false, ShowLetterboxdLinkAsText: true });
  const links = () => [...h.page.querySelectorAll('.letterboxd-link')];
  assert.equal(links().length, 0);
  await h.set({ LetterboxdEnabled: true });
  assert.equal(links().length, 1);
  assert.equal(links()[0].style.getPropertyValue('--je-icon-size'), '');
  await h.set({ ShowLetterboxdLinkAsText: false });
  assert.equal(links().length, 1);
  assert.equal(links()[0].style.getPropertyValue('--je-icon-size'), '18px', 'none of Jellyfin\'s own links is there to match');
  // As high as what is in Jellyfin's own link, without what is around it. (Not as JE's own, which comes first here.)
  links()[0].after(Object.assign(h.document.createElement('a'), { href: '#', id: 'imdb', style: 'padding: 4px 0 3px; border: 1px solid' }));
  h.window.Element.prototype.getBoundingClientRect = function () { return { height: this.id === 'imdb' ? 31 : 99 }; };
  await h.set({ ShowLetterboxdLinkAsText: true }); await h.set({ ShowLetterboxdLinkAsText: false });
  assert.equal(links()[0].style.getPropertyValue('--je-icon-size'), '22px');
  await h.set({ LetterboxdEnabled: false });
  assert.equal(links().length, 0);
});

test('Awards come and go with their setting, and stay on screen while newer answers are read', async t => {
  let wins = 1, h;
  const whileAsked = [];
  h = await details(t, 'awards/awards.js', 'initializeAwardsScript', { ShowAwards: true },
    { core: { api: { plugin: async () => {
      whileAsked.push(h?.page.querySelectorAll('.je-awards-section').length ?? 0);
      return { Found: true, Wins: wins, Nominations: 0, Awards: [{ Name: 'Academy Award', Result: 'Won', Year: 2025 }] };
    } } } });
  const banners = () => h.page.querySelectorAll('.je-awards-section');
  if (!banners().length) await h.tell({ answers: true });
  assert.equal(banners().length, 1);
  wins = 2;
  await h.tell({ answers: true });
  assert.equal(whileAsked.at(-1), 1, 'the banner is there while the server is asked');
  assert.equal(banners().length, 1);
  assert.match(banners()[0].textContent, /2/);
  await h.set({ ShowAwards: false });
  assert.equal(banners().length, 0);
});

test('coloured ratings: Jellyfin\'s own text and labels are back when they are switched off, and colours when they are on again', async t => {
  const { live, change } = liveFixture(), observing = new Set();
  const h = createHarness({ html: '<div class="mediaInfoItem mediaInfoOfficialRating" title="Theirs">DE-16</div>', JE: {
    live, t: englishT, pluginConfig: { ColoredRatingsEnabled: false }, cdn: { url: (_source, path) => `/cdn/${path}` },
    helpers: { onBodyMutation: name => { observing.add(name); return { unsubscribe() { observing.delete(name); } }; }, onNavigate: () => { observing.add('navigation'); return () => observing.delete('navigation'); }, onViewPage: () => { observing.add('views'); return () => observing.delete('views'); } } } });
  t.after(() => h.close());
  const rating = h.document.querySelector('.mediaInfoOfficialRating'), before = rating.outerHTML;
  h.load('extras/colored-ratings.js'); h.JE.initializeColoredRatings();
  const set = async on => { h.JE.pluginConfig.ColoredRatingsEnabled = on; change({ config: ['ColoredRatingsEnabled'] }); await settle(); };
  assert.equal(rating.outerHTML, before);
  for (let time = 0; time < 2; time++) {
    await set(true);
    assert.equal(rating.getAttribute('rating'), 'FSK-16'); assert.equal(rating.textContent, 'FSK-16'); assert.equal(rating.title, 'Theirs');
    assert.equal(h.document.querySelectorAll('#jellyfin-ratings-style').length, 1); assert.equal(observing.size, 3);
    await set(false);
    assert.equal(rating.outerHTML, before);
    assert.equal(h.document.querySelector('#jellyfin-ratings-style'), null); assert.equal(observing.size, 0);
  }
});

test('coloured ratings are named in another language at once', async t => {
  const { live, change } = liveFixture(); let language = 'en';
  const h = createHarness({ html: '<div class="mediaInfoItem mediaInfoOfficialRating">DE-16</div>', JE: {
    live, t: (key, params) => `${language}:${key}:${params.rating}`, pluginConfig: { ColoredRatingsEnabled: true }, cdn: { url: (_source, path) => `/cdn/${path}` } } });
  t.after(() => h.close());
  const rating = h.document.querySelector('.mediaInfoOfficialRating');
  h.load('extras/colored-ratings.js'); h.JE.initializeColoredRatings();
  assert.deepEqual([rating.title, rating.getAttribute('aria-label')], ['en:age_rating_tooltip:FSK-16', 'en:age_rating_label:FSK-16']);
  language = 'de'; change({ words: true }); await settle();
  assert.deepEqual([rating.title, rating.getAttribute('aria-label'), rating.textContent], ['de:age_rating_tooltip:FSK-16', 'de:age_rating_label:FSK-16', 'FSK-16']);
});

test('the random button comes and goes with its setting, behind the active streams, and has the new words', async t => {
  const { live, change } = liveFixture();
  const h = createHarness({ html: '<div id="tray"><div id="je-active-streams"></div><div id="search"></div></div>', JE: { live, core: everyPageCore(), currentSettings: { randomButtonEnabled: false }, t: key => key, helpers: { getHeaderButtonTray: () => h.document.querySelector('#tray') } } });
  t.after(() => h.close());
  h.load('enhanced/features-random-button.js'); h.JE.addRandomButton();
  const tray = () => [...h.document.querySelector('#tray').children].map(element => element.id), without = ['je-active-streams', 'search'], withButton = ['je-active-streams', 'randomItemButtonContainer', 'search'];
  const set = on => { h.JE.currentSettings.randomButtonEnabled = on; change({ settings: ['randomButtonEnabled'] }); };
  assert.deepEqual(tray(), without);
  for (let time = 0; time < 2; time++) { set(true); assert.deepEqual(tray(), withButton); set(false); assert.deepEqual(tray(), without); }
  set(true); h.JE.t = key => `${key} (de)`; change({ words: true });
  assert.deepEqual(tray(), withButton); assert.equal(h.document.querySelector('#randomItemButton').title, 'random_button_tooltip (de)');
});
