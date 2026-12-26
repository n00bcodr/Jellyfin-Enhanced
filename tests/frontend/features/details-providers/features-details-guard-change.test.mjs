import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../../helpers/harness.mjs';
import { liveFixture } from '../../helpers/live.mjs';
import { settle, until } from '../../helpers/runtime/clock.mjs';
import { spoilerState } from '../../helpers/spoiler-state.mjs';

// Spoiler Guard is switched while a details page is open: the real guard state beside the blocks that depend on it.
const GUARD = ['ids', 'state', 'image-refresh', 'snooze', 'dialog', 'identity', 'styles', 'settings-tab', 'seerr-toggle', 'detail-button', 'watched-refresh', 'index'];
const ITEMS = {
  film: { Id: 'film', Type: 'Movie', ProviderIds: { Tmdb: '7' } },
  show: { Id: 'show', Type: 'Series', ProviderIds: { Tmdb: '9' } },
  episode: { Id: 'episode', Type: 'Episode', SeriesId: 'show', IndexNumber: 2, ParentIndexNumber: 1, ProviderIds: {}, SeriesProviderIds: { Tmdb: '9' } }
};
async function detailsPage(t, id, { script, start, pluginConfig, prefs = {}, answer }) {
  let hook; const asked = [], { live, change } = liveFixture();
  const h = createHarness({
    html: '<div id="itemDetailPage"><div class="detailButtons"></div><div class="mediaInfoItems"></div><div class="itemExternalLinks"></div><div class="tagline"></div></div>',
    url: `http://jellyfin.test/web/index.html#!/details?id=${id}`,
    apiClient: { getItem: async (_user, item) => ITEMS[item], getCurrentUser: async () => ({ Id: 'user-a', Policy: { IsAdministrator: false } }) },
    JE: {
      live, escapeHtml: String, t: key => key, toast() {}, icon: () => '<span>star</span>', IconName: { STAR: 'star', BLUR_ON: 'b' }, cdn: { url: (source, file) => `https://cdn.test/${source}/${file}` },
      pluginConfig: { SpoilerBlurEnabled: true, ...pluginConfig },
      helpers: { onViewPage: fn => { hook = fn; return () => {}; }, onBodyMutation: () => ({ unsubscribe() {} }), createExternalLink: (href, options) => { const a = Object.assign(h.document.createElement('a'), { href }); options.setup?.(a); return a; } },
      core: { ui: { injectCss() {} }, api: { fetch: async () => ({ results: [] }), manager: { clearCacheMatching() {} }, async plugin(path, options = {}) {
        if (path === '/spoiler-blur/series') return spoilerState({ Prefs: prefs });
        if (path === '/spoiler-blur/user-prefs') return { prefs: options.body };
        if (path.startsWith('/spoiler-blur/')) return path.endsWith('/in-scope') ? { inScope: false } : { success: true };
        asked.push(path); return answer(asked.length);
      } } }
    }
  });
  t.after(() => h.close());
  for (const file of GUARD) h.load(`enhanced/spoilerguard/${file}.js`);
  h.load(script); h.JE[start]();
  await hook(null, h.document.querySelector('#itemDetailPage'), h.window.location.hash);
  return { ...h, asked, set(values) { Object.assign(h.JE.pluginConfig, values); change({ config: Object.keys(values) }); }, visit: () => hook(null, h.document.querySelector('#itemDetailPage'), h.window.location.hash), guard: h.JE.spoilerBlur, text: () => h.document.querySelector('.tmdb-reviews-section')?.textContent ?? '', chip: () => h.document.querySelector('.je-avg-user-rating-chip') };
}
const REVIEW = { reviews: [{ userId: 'x', userName: 'Reviewer', content: 'the butler did it', rating: 4 }] };
const reviews = { script: 'elsewhere/reviews.js', start: 'initializeReviewsScript', pluginConfig: { ShowUserReviews: true }, answer: async () => REVIEW };
const enable = { film: guard => guard.enableForMovie('film'), show: guard => guard.enableForSeries('show'), episode: guard => guard.enableForSeries('show') };

for (const id of ['film', 'show', 'episode']) {
  test(`reviews under way when the guard is enabled are not put on the page (${id})`, async t => {
    const answer = deferred(), h = await detailsPage(t, id, { ...reviews, answer: () => answer.promise });
    await until(() => h.asked.length === 1, 'the reviews are asked for');
    await enable[id](h.guard); await settle();
    answer.resolve(REVIEW); await settle();
    assert.equal(h.text(), ''); assert.equal(h.chip(), null);
  });
  test(`enabling the guard takes the reviews and the rating chip away, disabling brings them back (${id})`, async t => {
    const h = await detailsPage(t, id, reviews);
    await until(() => h.chip(), 'the reviews are shown'); assert.match(h.text(), /butler/);
    await enable[id](h.guard); await settle();
    assert.equal(h.text(), ''); assert.equal(h.chip(), null);
    await (id === 'film' ? h.guard.disableForMovie('film') : h.guard.disableForSeries('show'));
    await until(() => h.chip(), 'the reviews are back'); assert.match(h.text(), /butler/);
  });
}
test('a user who asked to see reviews of guarded titles keeps them, and the review being written', async t => {
  const h = await detailsPage(t, 'film', { ...reviews, prefs: { HideReviews: false } });
  await until(() => h.chip(), 'the reviews are shown');
  h.document.querySelector('.je-review-write-btn').click(); const field = h.document.querySelector('.je-review-textarea'); field.value = 'my draft';
  await enable.film(h.guard); await settle();
  assert.match(h.text(), /butler/); assert.ok(h.chip()); assert.ok(field.isConnected);
});
test('reviews under way still come for a user who asked to see them', async t => {
  const answer = deferred(), h = await detailsPage(t, 'film', { ...reviews, prefs: { HideReviews: false }, answer: () => answer.promise });
  await until(() => h.asked.length === 1, 'the reviews are asked for');
  await enable.film(h.guard); answer.resolve(REVIEW);
  await until(() => h.chip(), 'the reviews are shown'); assert.match(h.text(), /butler/);
});
test('the HideReviews choice applies to the open page', async t => {
  const h = await detailsPage(t, 'film', { ...reviews, prefs: { HideReviews: false } });
  await enable.film(h.guard); await until(() => h.chip(), 'the reviews are shown');
  await h.guard.setUserPrefs({ HideReviews: true }); await settle();
  assert.equal(h.text(), ''); assert.equal(h.chip(), null);
});

const mdblist = { script: 'others/mdblist-ratings.js', start: 'initializeMdblistRatingsScript', pluginConfig: { MdblistRatingsEnabled: true, MdblistRatingsShowOnItemDetails: true } };
const RATINGS = { Found: true, Confirmed: true, Ratings: [{ Source: 'imdb', Score: 72 }], Ids: { imdb: 'tt1' } }, NONE = { Found: false, Confirmed: false };
test('the ratings row goes when the guard is enabled, and an answer from before does not bring it back', async t => {
  const h = await detailsPage(t, 'film', { ...mdblist, answer: async n => n === 1 ? RATINGS : NONE }), row = () => h.document.querySelector('.je-mdblist-ratings-section');
  await until(row, 'the ratings are shown');
  await enable.film(h.guard); await settle(); assert.equal(row(), null);

  const old = deferred(), late = await detailsPage(t, 'film', { ...mdblist, answer: n => n === 1 ? old.promise : Promise.resolve(NONE) });
  await until(() => late.asked.length === 1, 'the ratings are asked for');
  await enable.film(late.guard); await settle(); old.resolve(RATINGS); await settle();
  assert.equal(late.document.querySelector('.je-mdblist-ratings-section'), null);
  assert.equal(late.asked.length, 2, 'the server is asked what it shows now');
});

for (const [name, block, flag] of [['reviews', reviews, 'ShowUserReviews'], ['ratings', { ...mdblist, answer: async () => RATINGS }, 'MdblistRatingsEnabled']]) {
  test(`${name} switched off by the administrator follow the guard no more, until they are switched on again`, async t => {
    const h = await detailsPage(t, 'film', block);
    await until(() => h.asked.length === 1, 'asked for once');
    h.set({ [flag]: false });
    await enable.film(h.guard); await settle();
    await h.guard.disableForMovie('film'); await settle();
    assert.equal(h.asked.length, 1);
    h.set({ [flag]: true }); await h.visit(); await settle();
    const again = h.asked.length;
    assert.ok(again > 1, 'on again: asked again');
    await enable.film(h.guard); await settle();
    await h.guard.disableForMovie('film'); await settle();
    assert.ok(h.asked.length > again, 'and follows the guard again');
  });
}
