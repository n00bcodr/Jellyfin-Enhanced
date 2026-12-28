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
  season: { Id: 'season', Type: 'Season', SeriesId: 'show', IndexNumber: 1, ProviderIds: {}, SeriesProviderIds: { Tmdb: '9' } },
  episode: { Id: 'episode', Type: 'Episode', SeriesId: 'show', IndexNumber: 2, ParentIndexNumber: 1, ProviderIds: {}, SeriesProviderIds: { Tmdb: '9' } }
};
async function detailsPage(t, id, { script, start, pluginConfig, prefs = {}, answer, items = ITEMS, scope = { inScope: false }, api = {} }) {
  let hook; const asked = [], scopes = [], { live, change } = liveFixture();
  const h = createHarness({
    html: '<div id="itemDetailPage"><div class="detailButtons"></div><div class="mediaInfoItems"></div><div class="itemExternalLinks"></div><div class="tagline"></div></div>',
    url: `http://jellyfin.test/web/index.html#!/details?id=${id}`,
    apiClient: { getItem: async (_user, item) => items[item], getCurrentUser: async () => ({ Id: 'user-a', Policy: { IsAdministrator: false } }) },
    JE: {
      live, escapeHtml: String, t: key => key, toast() {}, icon: () => '<span>star</span>', IconName: { STAR: 'star', BLUR_ON: 'b' }, cdn: { url: (source, file) => `https://cdn.test/${source}/${file}` },
      pluginConfig: { SpoilerBlurEnabled: true, ...pluginConfig },
      helpers: { onViewPage: fn => { hook = fn; return () => {}; }, onBodyMutation: () => ({ unsubscribe() {} }), createExternalLink: (href, options) => { const a = Object.assign(h.document.createElement('a'), { href }); options.setup?.(a); return a; } },
      core: { ui: { injectCss() {} }, api: { fetch: async () => ({ results: [] }), manager: { clearCacheMatching() {} }, ...api, async plugin(path, options = {}) {
        if (path === '/spoiler-blur/series') return spoilerState({ Prefs: prefs });
        if (path === '/spoiler-blur/user-prefs') return { prefs: options.body };
        if (path.startsWith('/spoiler-blur/')) { if (path.endsWith('/in-scope')) { scopes.push(path); return scope; } return { success: true }; }
        asked.push(path); return answer(asked.length);
      } } }
    }
  });
  t.after(() => h.close());
  for (const file of GUARD) h.load(`enhanced/spoilerguard/${file}.js`);
  h.load(script); h.JE[start]();
  await hook(null, h.document.querySelector('#itemDetailPage'), h.window.location.hash);
  return { ...h, asked, scopes, watched: () => h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-watched-changed')), set(values) { Object.assign(h.JE.pluginConfig, values); change({ config: Object.keys(values) }); }, visit: () => hook(null, h.document.querySelector('#itemDetailPage'), h.window.location.hash), guard: h.JE.spoilerBlur, text: () => h.document.querySelector('.tmdb-reviews-section')?.textContent ?? '', chip: () => h.document.querySelector('.je-avg-user-rating-chip') };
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
// The server opens them by the same rule (ItemPageTests.AGuardedFilmsAndEpisodesReviewsOpenOnceTheyWereWatchedAndCloseWithTheMark).
for (const [id, seen, unseen] of [['film', { Played: true }, { Played: false }], ['episode', { Played: true }, { Played: false }], ['season', { Played: false, PlayedPercentage: 7.7 }, { Played: false, PlayedPercentage: 0 }]]) {
  test(`the reviews of a guarded title come once it is watched and go with the mark, on the open page (${id})`, async t => {
    const item = { ...ITEMS[id], UserData: unseen }, h = await detailsPage(t, id, { ...reviews, items: { ...ITEMS, [id]: item } });
    await (enable[id] ?? enable.show)(h.guard); await settle();
    assert.equal(h.text(), ''); const before = h.asked.length;
    item.UserData = seen; h.watched();
    await until(() => h.chip(), 'the reviews are shown'); assert.match(h.text(), /butler/); assert.ok(h.asked.length > before);
    item.UserData = unseen; h.watched(); await settle();
    assert.equal(h.text(), ''); assert.equal(h.chip(), null);
    const after = h.asked.length; h.watched(); await h.visit(); await settle();
    assert.equal(h.text(), ''); assert.equal(h.asked.length, after, 'nor are they asked for in vain');
  });
}
test('the reviews of a guarded series stay hidden, whatever was watched of it', async t => {
  const h = await detailsPage(t, 'show', { ...reviews, items: { show: { ...ITEMS.show, UserData: { Played: true, PlayedPercentage: 100 } } } });
  await enable.show(h.guard); await settle(); h.watched(); await h.visit(); await settle();
  assert.equal(h.text(), ''); assert.equal(h.chip(), null);
});
test('guarding a film that was watched leaves its reviews where they are', async t => {
  const h = await detailsPage(t, 'film', { ...reviews, items: { film: { ...ITEMS.film, UserData: { Played: true } } } });
  await until(() => h.chip(), 'the reviews are shown'); await enable.film(h.guard); await settle();
  assert.match(h.text(), /butler/); assert.ok(h.chip());
});
test('a film watched in another of its versions shows its reviews, on the word of the server', async t => {
  const film = { ...ITEMS.film, UserData: { Played: false }, MediaSources: [{ Id: 'film' }, { Id: 'other' }] }, scope = { inScope: true, watched: false };
  const h = await detailsPage(t, 'film', { ...reviews, items: { film }, scope });
  await enable.film(h.guard); await settle();
  assert.equal(h.text(), ''); assert.equal(h.scopes.length > 0, true);
  scope.watched = true; h.watched();
  await until(() => h.chip(), 'the reviews are shown'); assert.match(h.text(), /butler/);
  const one = await detailsPage(t, 'film', { ...reviews, scope });
  await enable.film(one.guard); await settle();
  assert.equal(one.text(), ''); assert.deepEqual(one.scopes, [], 'a film with one file has no other version to ask about');
});
test('an answer the server left empty before the film was watched is not used after it', async t => {
  const kept = new Map(), film = { ...ITEMS.film, UserData: { Played: true } }; let results = [];
  const api = {
    manager: { clearCacheMatching(part) { for (const key of kept.keys()) if (key.includes(part)) kept.delete(key); } },
    async fetch(url, { cacheKey }) {
      if (!kept.has(cacheKey)) kept.set(cacheKey, url.includes('anilist') ? { Reviews: results.map(({ content: Content }) => ({ Content })) } : { results });
      return kept.get(cacheKey);
    }
  };
  film.ProviderIds = { Tmdb: '7', AniList: '21' };
  const h = await detailsPage(t, 'film', { ...reviews, pluginConfig: { ShowReviews: true, TmdbEnabled: true, ShowAnilistReviews: true }, items: { film }, api });
  await enable.film(h.guard); await until(() => kept.size === 2, 'both services are asked'); await settle();
  assert.doesNotMatch(h.text(), /yeti/);
  results = [{ author: 'A', content: 'the yeti gets home' }];
  film.UserData = { Played: false }; h.watched(); await settle();
  film.UserData = { Played: true }; h.watched();
  await until(() => /yeti.*yeti/s.test(h.text()), 'the reviews of both services are shown');
});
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
