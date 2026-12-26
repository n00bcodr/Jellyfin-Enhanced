const { test, expect, loadScripts } = require('./helpers/tag-page.cjs');

const ID = 'a'.repeat(32);
const FLAG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480"><path fill="#36c" d="M0 0h640v480H0z"/></svg>';

/** An episode still (16:9) with a quality row, flags and an age rating in Bands, whose flags come when the test says so. */
async function setup(page, { fail = false } = {}) {
  let release;
  const held = new Promise((done) => { release = done; });
  await page.route('**/flags/*.svg', async (route) => {
    await held;
    await (fail ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ contentType: 'image/svg+xml', body: FLAG }));
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.setContent(`<style>.je-tag-host { position:absolute!important; inset:0 }</style><body style="font-family:Arial">
    <div class="card" data-type="Episode" data-id="${ID}" style="width:260px"><div class="cardBox"><div class="cardScalable" style="position:relative;height:146px"><div class="je-tag-host"></div></div></div></div>`);
  await page.evaluate(() => {
    const renderers = {};
    window.JellyfinEnhanced = { currentSettings: { tagLayoutSettingsVersion: 1, tagLayout: 'bands', qualityTagsEnabled: true, languageTagsEnabled: true, languageTagsStyle: 'flags', ageRatingTagsEnabled: true, showVideoCodecTag: false, showAudioInfoTag: false },
      pluginConfig: {}, t: (key) => key, helpers: {}, cdn: { flagSvg: (code) => `${location.origin === 'null' ? 'http://jellyfin.test' : location.origin}/flags/${code}.svg` },
      tagPipeline: { renderers, registerRenderer(name, renderer) { renderers[name] = renderer; renderer.injectCss?.(); }, clearProcessed() {}, scheduleScan() {} } };
  });
  await loadScripts(page, ['core/ui-kit.js', 'core/media-language.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'tags/tag-layout-styles.js', 'tags/qualitytags.js', 'tags/languagetags.js', 'tags/ageratingtags.js']);
  await page.evaluate((id) => {
    const JE = JellyfinEnhanced, host = document.querySelector('.je-tag-host');
    JE.initializeQualityTags(); JE.initializeLanguageTags(); JE.initializeAgeRatingTags();
    const entry = { Type: 'Episode', OfficialRating: 'TV-MA', AudioLanguages: ['en', 'fr', 'de'], StreamData: { Streams: [{ Type: 'Video', Codec: 'hevc', Height: 2160, VideoRangeType: 'DOVIWithHDR10', DisplayTitle: '4K HEVC Dolby Vision' }, { Type: 'Audio', Codec: 'eac3', Channels: 6, DisplayTitle: 'DD+ 5.1' }], Sources: [] } };
    for (const renderer of Object.values(JE.tagPipeline.renderers)) renderer.renderFromServerCache(host, entry, id);
    const layout = JE.core.tagLayout;
    window.rows = () => [...document.querySelectorAll('.je-tag-slot')].map((slot) => `${slot.dataset.jeSlot}: ${[...slot.querySelectorAll('[data-je-group] > *, :scope > .je-tag-more')]
      .filter((chip) => !chip.closest('[data-je-overflow]')).map((chip) => chip.textContent.trim() || chip.dataset.lang || chip.className).join(' ')}`);
    /** What is due now, done now: the fitting pass, then the whole-pixel pass. */
    window.pass = () => { layout.flushFit(); layout.flushSnap(); return window.rows(); };
    /** The same card fitted for another size, a pixel wider: its images are there from the start. */
    window.resized = async () => {
      document.querySelector('.card').style.width = '261px';
      for (let i = 0; i < 2; i++) await new Promise((done) => requestAnimationFrame(done));
      return window.pass();
    };
  }, ID);
  return {
    release,
    /** Listens for every flag to load or fail, after the card's own listeners. Before `release`: a broken image is complete before its event. */
    listen: () => page.evaluate(() => {
      window.heard = Promise.all([...document.querySelectorAll('.je-tag-host img')].map((img) => new Promise((done) => {
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
      })));
    }),
    heard: () => page.evaluate(() => window.heard),
  };
}

test('no tag moves when the flags of a card come: their room is kept from the start', async ({ page }) => {
  const flags = await setup(page);
  const boxes = () => page.evaluate(() => [...document.querySelectorAll('.je-tag-slot [data-je-group] > *')].map((chip) => {
    const { x, y, width, height } = chip.getBoundingClientRect();
    return `${chip.dataset.lang || chip.textContent.trim()}: ${[x, y, width, height].map((n) => Math.round(n * 100) / 100).join(' ')}`;
  }));
  const early = await page.evaluate(() => window.pass());
  const before = await boxes();
  await flags.listen();
  flags.release();
  await flags.heard();
  expect(await boxes()).toEqual(before);
  expect(await page.evaluate(() => window.pass())).toEqual(early);
  expect(await boxes()).toEqual(before);
});

test('a card whose flags failed is fitted again without them', async ({ page }) => {
  const flags = await setup(page, { fail: true });
  const early = await page.evaluate(() => window.pass());
  await flags.listen();
  flags.release();
  await flags.heard();
  const settled = await page.evaluate(() => window.pass());
  expect(settled).toEqual(await page.evaluate(() => window.resized()));
  expect(settled).not.toEqual(early);
});

test('a card fitted between the failures of two flags is fitted again after the last one', async ({ page }) => {
  const flags = await setup(page, { fail: true });
  await page.evaluate(() => {
    window.pass();
    // Flags that fail together are all broken before the first of their events. Those are held back here, to come one by one.
    window.failed = [];
    window.holding = (event) => { event.stopImmediatePropagation(); window.failed.push(event.target); };
    window.addEventListener('error', window.holding, true);
  });
  flags.release();
  await expect.poll(() => page.evaluate(() => window.failed.length)).toBe(3);
  const settled = await page.evaluate(() => {
    window.removeEventListener('error', window.holding, true);
    const [first, ...others] = window.failed;
    first.dispatchEvent(new Event('error'));
    window.pass();
    for (const img of others) img.dispatchEvent(new Event('error'));
    return window.pass();
  });
  expect(settled).toEqual(await page.evaluate(() => window.resized()));
});
