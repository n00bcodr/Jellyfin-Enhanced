// Upstream ee1c92dc (#1029): cards already drawn redraw when their item's metadata changed.
const { test, expect, loadScripts, BLANK } = require('./helpers/tag-page.cjs');
const path = require('node:path');
const { readFileSync } = require('node:fs');
const plugin = path.resolve(__dirname, '../../Jellyfin.Plugin.JellyfinEnhanced');
const flags = Object.fromEntries(['gb', 'fr', 'jp'].map(code => [code,
  `data:image/webp;base64,${readFileSync(path.join(plugin, 'Assets/PosterTags/flags', `${code}.webp`)).toString('base64')}`]));
const movie = 'a'.repeat(32), other = 'b'.repeat(32);

// Exercise the production pipeline and layout in the mock host, including real
// browser scheduling. Only the server's tag entries and media artwork are fixtures.
test('language flags of a poster seen again follow its changed metadata, and no other poster is touched', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.route('**/favicon.ico', route => route.fulfill({ status: 204 }));
  await page.goto(BLANK);
  await page.setContent(`<style>
    body { background: #222; color: white; font-family: Arial, sans-serif; margin: 20px; }
    #cards { display: flex; flex-wrap: wrap; gap: 20px; margin-top: 20px; }
    .card { width: 150px; }
    .cardScalable { position: relative; height: 220px; background: #444; }
    .cardImageContainer { position: absolute; inset: 0; }
    .cardText { margin-top: 8px; }
  </style><div id="cards">${[movie, movie, other].map((id, index) =>
    `<div class="card" data-id="${id}" data-type="Movie"><div class="cardScalable"><div class="cardImageContainer"></div><div class="cardOverlayContainer"></div></div><div class="cardText">Fixture ${index + 1}</div></div>`).join('')}</div>`);
  await page.evaluate(({ movie, other, flags }) => {
    let texts, later = 0;
    const en = key => (texts ??= JSON.parse(window.jeSources.english))[key];
    const now = performance.now.bind(performance);
    performance.now = () => now() + later;
    window.entries = { [movie]: { Type: 'Movie', AudioLanguages: ['en', 'fr'] }, [other]: { Type: 'Movie', AudioLanguages: ['ja'] } };
    window.asked = [];
    window.ApiClient = {
      getCurrentUserId: () => 'fixture-user', getUrl: (path, params) => `http://fixture${path}?${new URLSearchParams(params)}`,
      ajax: async ({ url }) => {
        const ids = new URL(url).searchParams.get('ids').split(',');
        asked.push(ids);
        return { items: Object.fromEntries(ids.map(id => [id, structuredClone(entries[id])])), stripRevision: null, confirm: [] };
      }
    };
    window.JellyfinEnhanced = {
      pluginConfig: { TagCacheServerMode: true }, currentSettings: { languageTagsEnabled: true },
      helpers: { onBodyMutation() {}, onNavigate() {}, addCSS(id, css) {
        let style = document.getElementById(id);
        if (!style) { style = document.createElement('style'); style.id = id; document.head.append(style); }
        style.textContent = css;
      } },
      t: key => en(key) || key, cdn: { flagSvg: code => flags[code] },
      session: { getUserId: () => 'fixture-user', getServerId: () => 'fixture-server', getEpoch: () => 0, isCurrent: () => true, onUserChange() {} },
      _cacheManager: { register() {}, markDirty() {} }
    };
    // What the page was last told of each card: near the screen or not.
    const near = new Map(), Observer = window.IntersectionObserver;
    window.IntersectionObserver = class extends Observer {
      constructor(told, options) { super((entries, observer) => { told(entries, observer); for (const entry of entries) near.set(entry.target, entry.isIntersecting); }, options); }
    };
    /**
     * The library is left and opened again more than 20 s later, as jellyfin-web does it: hidden, then shown. Away until the page
     * was told so: the browser does not look in every frame (`delay`, pipeline/scan.ts), and nobody is away for two of them.
     */
    window.comeBack = async () => {
      const cards = document.getElementById('cards'), frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      window.flagsBefore = [...document.querySelectorAll('.language-flag')];
      cards.style.display = 'none';
      do await frame(); while ([...near.values()].some(Boolean));
      later += 21_000;
      cards.style.display = '';
      await frame();
    };
  }, { movie, other, flags });
  await loadScripts(page, ['english', 'core/ui-kit.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'tags/tag-layout-styles.js',
    'core/media-language.js', 'tags/tag-pipeline.js', 'tags/languagetags.js']);
  await page.evaluate(() => {
    JellyfinEnhanced.initializeLanguageTags();
    JellyfinEnhanced.tagPipeline.initialize();
  });
  const readFlags = () => page.locator('.card').evaluateAll(cards => cards.map(card =>
    [...card.querySelectorAll('.language-flag')].map(flag => flag.dataset.lang)));
  const kept = () => page.evaluate(() => { const now = [...document.querySelectorAll('.language-flag')]; return flagsBefore.map(flag => now.includes(flag)); });
  await expect.poll(readFlags).toEqual([['gb', 'fr'], ['gb', 'fr'], ['jp']]);
  await expect(page.locator('.language-flag').first()).toBeVisible();
  await page.evaluate(() => comeBack());
  await expect.poll(() => page.evaluate(() => asked)).toEqual([[movie, other], [movie, other]]);
  expect(await kept(), 'a confirming answer touches nothing').toEqual([true, true, true, true, true]);
  await page.evaluate(movie => { entries[movie].AudioLanguages = ['en']; return comeBack(); }, movie);
  await expect.poll(readFlags).toEqual([['gb'], ['gb'], ['jp']]);
  await expect(page.locator('.language-flag').first()).toBeVisible();
  expect((await kept())[4], 'the unaffected poster keeps its flag').toBe(true);
  expect(await page.evaluate(() => asked.length)).toBe(3);
  expect(errors).toEqual([]);
});
