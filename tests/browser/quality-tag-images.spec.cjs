const { test, expect } = require('@playwright/test');
const path = require('node:path');
const root = path.resolve(__dirname, '../../Jellyfin.Plugin.JellyfinEnhanced/js');

// Quality tag images (#958): an image chip keeps the text chip's own box (padding, border, line height), so it is
// exactly as tall as the text chips beside it in every layout, tag size, density and viewport rule, and as wide as
// the image's shape gives at that height. Native posters: tests/backend/PosterTags/QualityTagImageTests.cs.

// 3:1 and 2:1 images; the server's QualityTagImages entries carry these sizes.
const IMAGES = { '4K': { Slug: '4k', Version: 'a', Width: 120, Height: 40 }, HEVC: { Slug: 'hevc', Version: 'b', Width: 80, Height: 40 } };
const ENTRY = { Type: 'Movie', StreamData: { Sources: [], ItemName: 'Movie', Streams: [
  { Type: 'Video', Codec: 'hevc', Width: 3840, Height: 2160, VideoRangeType: 'HDR10' },
  { Type: 'Audio', Codec: 'eac3', Channels: 6, ChannelLayout: '5.1' }] } };

/** A solid PNG of the given size, drawn in the page. */
async function png(page, width, height) {
  const data = await page.evaluate(([w, h]) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = '#c0f'; g.fillRect(0, 0, w, h); return c.toDataURL('image/png').split(',')[1]; }, [width, height]);
  return Buffer.from(data, 'base64');
}

const CASES = [
  { layout: 'corners', tagScale: 'default', density: 'full', width: 180, viewport: 1400 },
  { layout: 'corners', tagScale: 'largest', density: 'compact', width: 220, viewport: 1400 },
  { layout: 'corners', tagScale: 'smaller', density: 'full', width: 120, viewport: 1600 },
  { layout: 'bands', tagScale: 'default', density: 'full', width: 180, viewport: 1400 },
  { layout: 'caption', tagScale: 'larger', density: 'full', width: 180, viewport: 1400 },
  { layout: 'corners', tagScale: 'default', density: 'full', width: 150, viewport: 420, mobile: true },
];

for (const c of CASES) {
  test(`image chips are as tall as text chips: ${c.layout}, ${c.tagScale}, ${c.density}, ${c.width}px card, ${c.viewport}px${c.mobile ? ' phone layout' : ''}`, async ({ page }) => {
    test.setTimeout(30000);
    await page.setViewportSize({ width: c.viewport, height: 900 });
    await page.setContent(`<html class="${c.mobile ? 'layout-mobile' : ''}"><body><style>
      .cardScalable { position:relative; width:${c.width}px; height:${Math.round(c.width * 1.5)}px }
      .je-tag-host { position:absolute; inset:0 }
      </style><div class="card" data-id="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" data-type="Movie"><div class="cardBox"><div class="cardScalable"><div class="cardImageContainer"></div><div class="je-tag-host"></div></div><div class="cardText">Movie</div></div></div></body></html>`);
    const bytes = { '4k': await png(page, 120, 40), hevc: await png(page, 80, 40) };
    await page.route('http://je.test/**', (route) => {
      const slug = new URL(route.request().url()).pathname.split('/').pop();
      return bytes[slug] ? route.fulfill({ status: 200, contentType: 'image/png', body: bytes[slug] }) : route.fulfill({ status: 404, body: '' });
    });
    await page.evaluate(({ c, images }) => {
      window.ApiClient = { getUrl: (p, q) => `http://je.test/${p}?v=${q?.v || ''}` };
      window.JellyfinEnhanced = { currentSettings: { qualityTagsEnabled: true, qualityTagsPreferredAudioLanguage: 'none', tagLayoutSettingsVersion: 1,
        tagLayout: c.layout, tagScale: c.tagScale, tagLabelDensity: c.density, tagGroupCaps: { quality: 0 } },
        pluginConfig: { QualityTagImages: images }, t: (k) => k,
        tagPipeline: { registerRenderer(name, renderer) { this[name] = renderer; }, clearProcessed() {}, scheduleScan() {} } };
    }, { c, images: IMAGES });
    for (const f of ['core/ui-kit.js', 'core/media-language.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'tags/tag-layout-styles.js', 'tags/qualitytags.js']) await page.addScriptTag({ path: path.join(root, f) });
    await page.evaluate((entry) => {
      const JE = window.JellyfinEnhanced;
      JE.initializeQualityTags(); JE.tagPipeline.quality.injectCss();
      JE.tagPipeline.quality.renderFromServerCache(document.querySelector('.je-tag-host'), entry, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
      JE.core.tagLayout.flushFit();
    }, ENTRY);
    await page.waitForFunction(() => [...document.querySelectorAll('.je-quality-image')].every((i) => i.complete));
    const chips = await page.evaluate(() => [...document.querySelectorAll('.je-tag-slot:not([data-je-slot="hover"]) .quality-overlay-label')].map((el) => {
      const r = el.getBoundingClientRect();
      return { label: el.dataset.quality, image: el.classList.contains('je-quality-image-box'), width: r.width, height: r.height, text: el.textContent,
        background: getComputedStyle(el).backgroundImage, size: getComputedStyle(el).backgroundSize, border: getComputedStyle(el).borderTopColor };
    }));
    // A band that runs out of room hides its last chips (their count shows instead): measure the drawn ones.
    const drawn = chips.filter((ch) => ch.width > 0);
    const images = drawn.filter((ch) => ch.image);
    const texts = drawn.filter((ch) => !ch.image);
    expect(images.map((ch) => ch.label).sort(), JSON.stringify(chips)).toEqual(['4K', 'HEVC']);
    expect(texts.length, JSON.stringify(chips)).toBeGreaterThan(0);
    const height = texts[0].height;
    expect(height).toBeGreaterThan(8);
    for (const ch of drawn) expect(ch.height, JSON.stringify(chips)).toBeCloseTo(height, 1);
    for (const ch of images) {
      expect(ch.width, JSON.stringify(ch)).toBeCloseTo(ch.height * (ch.label === '4K' ? 3 : 2), 0);
      expect(ch.background).toContain('http://je.test/JellyfinEnhanced/quality-tag-image/');
      expect(ch.size, 'fills the box, so no pixel stays open at an edge').toBe('100% 100%');
      expect(ch.border).toBe('rgba(0, 0, 0, 0)');
      expect(ch.text.length, 'the text stays for readers').toBeGreaterThan(0);
    }
  });
}
