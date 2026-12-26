const { test, expect, loadScripts, BLANK } = require('./helpers/tag-page.cjs');

const load = async (page, files) => { await page.addScriptTag({ url: '/tests/browser/shared-modules.js' }); await loadScripts(page, files); }; // canopy K1b: shared modules (client/shared-modules.json) whose providers these fixtures do not load
const A = 'a0000000000000000000000000000000';
const B = 'b0000000000000000000000000000000';
const card = id => `<div class="card" data-id="${id}" data-type="Movie"><div class="cardBox"><div class="cardScalable"><div class="cardImageContainer" style="background:#334"></div><div class="cardOverlayContainer"></div></div></div></div>`;

test('stored direct-play answers come back with the media they were asked about', async ({ page }) => {
  await page.goto(BLANK);
  await page.evaluate(() => { window.JellyfinEnhanced = {}; });
  await load(page, ['tags/tag-cache-store.js']);
  const stored = await page.evaluate(async () => {
    const store = window.JellyfinEnhanced.tagCacheStore;
    await store.putDirectPlay('server:user', 'hash', new Map([['item', { r: { directPlay: false }, t: 100, m: 'media-1' }]]), 10);
    return (await store.getDirectPlay('server:user', 'hash')).get('item');
  });
  expect(stored).toMatchObject({ t: 100, m: 'media-1', r: { directPlay: false } });
});

test('a library page draws real tags from the server\'s tag entries, and a user switch leaves nothing of the old account', async ({ page }) => {
  await page.goto(BLANK);
  await page.evaluate(({ html, A, B }) => {
    document.body.innerHTML = html;
    const hooks = new Map();
    const css = (id, text) => { const style = document.createElement('style'); style.id = id; style.textContent = text; document.head.append(style); };
    const session = { user: 'user-a', epoch: 1 };
    const entries = {
      'user-a': { [A]: { Type: 'Movie', Genres: ['Drama'], OfficialRating: 'PG-13', CommunityRating: 7.5, StreamData: { Streams: [{ Type: 'Video', Height: 2160, Width: 3840, Codec: 'hevc' }] } } },
      'user-b': { [A]: { Type: 'Movie', Genres: ['Comedy'], StreamData: { Streams: [{ Type: 'Video', Height: 720, Width: 1280, Codec: 'h264' }] } } },
    };
    window.__session = session;
    window.__hooks = hooks;
    window.JellyfinEnhanced = {
      core: {}, internals: {}, t: key => key, escapeHtml: value => String(value),
      pluginConfig: { TagCacheServerMode: true, TagLayout: 'corners' },
      currentSettings: { tagLayoutSettingsVersion: 1, tagLayout: 'corners', genreTagsEnabled: true, qualityTagsEnabled: true, ratingTagsEnabled: true, ageRatingTagsEnabled: true, qualityTagsPreferredAudioLanguage: 'none' },
      cdn: { url: (bucket, file) => `/${bucket}/${file}`, flagSvg: code => `/${code}.svg` },
      session: { getUserId: () => session.user, getServerId: () => 'server', getEpoch: () => session.epoch, isCurrent: epoch => epoch === session.epoch, onUserChange: (name, fn) => hooks.set(name, fn) },
      helpers: { onBodyMutation() {}, onNavigate() {}, addCSS: css },
    };
    window.ApiClient = {
      getCurrentUserId: () => session.user, serverId: () => 'server',
      getUrl: (url, params) => (params ? `${url}?${new URLSearchParams(params)}` : url),
      ajax: async ({ url }) => {
        const ids = new URLSearchParams(url.split('?')[1]).get('ids').split(',');
        return { items: Object.fromEntries(ids.map(id => [id, entries[session.user][id]])), stripRevision: 'none', confirm: [] };
      },
    };
  }, { html: card(A), A, B });
  await load(page, ['core/ui-kit.js', 'core/dom-observer.js', 'core/media-language.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'core/tag-look.js', 'tags/rating-sources.js',
    'tags/tag-cache-store.js', 'tags/tag-pipeline.js', 'tags/tag-layout-styles.js', 'tags/genretags.js', 'tags/qualitytags.js', 'tags/ratingtags.js', 'tags/ageratingtags.js']);
  await page.evaluate(() => {
    const JE = window.JellyfinEnhanced;
    for (const init of ['initializeGenreTags', 'initializeQualityTags', 'initializeRatingTags', 'initializeAgeRatingTags']) JE[init]();
    JE.tagPipeline.initialize();
  });
  await expect(page.locator('.genre-tag').first()).toHaveAttribute('title', 'Drama');
  await expect(page.locator('.quality-overlay-label[data-quality="4K"]').first()).toBeAttached();
  await expect(page.locator('.age-rating-tag[rating="PG-13"]').first()).toBeAttached();
  await expect(page.locator('.rating-tag').first()).toBeAttached();

  await page.evaluate(() => {
    window.__session.user = 'user-b';
    window.__session.epoch = 2;
    for (const hook of window.__hooks.values()) hook({ userId: 'user-b', serverId: 'server' });
    document.dispatchEvent(new Event('je:user-data-loaded'));
  });
  await expect(page.locator('.genre-tag').first()).toHaveAttribute('title', 'Comedy');
  await expect(page.locator('.quality-overlay-label[data-quality="720p"]').first()).toBeAttached();
  await expect(page.locator('.quality-overlay-label[data-quality="4K"]')).toHaveCount(0);
  await expect(page.locator('.age-rating-tag')).toHaveCount(0);
  await expect(page.locator('.rating-tag')).toHaveCount(0);
});
