const { test, expect, loadScripts } = require('./helpers/tag-page.cjs');

// Large award images: their size, the corner they sit in, and the tags that move clear of them, as a browser draws them.
// The choices themselves: tests/frontend/features/media-tags/features-large-award-images.test.mjs. Native posters:
// tests/backend/Features/MediaTags/PosterTags/LargeAwardImageTests.cs.

const ID = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const AWARDS = { oscar: { Slug: 'oscar', Version: 'a', Width: 60, Height: 60 }, imdbTop250: { Slug: 'imdbtop250', Version: 'b', Width: 60, Height: 30 } };

async function open(page, { position = 'bottom-right', arrangement = 'stack', size = 30, width = 180, height = 270, indicator = false, edge = 'default', shape = 'portraitCard', mobile = false, images = AWARDS, fail = false, bar = false, style = '' } = {}) {
  await page.setViewportSize({ width: mobile ? 420 : 1400, height: 900 });
  await page.setContent(`<html class="${mobile ? 'layout-mobile' : ''}"><body style="margin:0"><style>
    .cardScalable { position:relative; width:${width}px; height:${height}px }
    .cardImageContainer { position:absolute; inset:0; border-radius:20px; overflow:hidden }
    .je-tag-host { position:absolute; inset:0; z-index:0 }
    .cardIndicators { position:absolute; top:6px; right:6px }
    .playedIndicator { width:28px; height:28px; border-radius:50% }
    .itemProgressBar { position:absolute; left:0; right:0; bottom:0; height:6px } ${style}
    .cardOverlayContainer { position:absolute; inset:0; z-index:1 }
    .cardOverlayContainer button { position:absolute; right:4px; bottom:4px; width:30px; height:30px }
    </style><div class="card ${shape}" data-id="${ID}" data-type="Movie"><div class="cardBox"><div class="cardScalable"><div class="cardImageContainer">${indicator ? '<div class="cardIndicators"><div class="indicator playedIndicator"></div></div>' : ''}</div>${bar ? '<div class="itemProgressBar"></div>' : ''}<div class="je-tag-host"></div><div class="cardOverlayContainer"><button></button></div></div></div></div></body></html>`);
  const body = await page.evaluate(() => { const c = document.createElement('canvas'); return [60, 30].map((h) => { c.width = 60; c.height = h; const g = c.getContext('2d'); g.fillStyle = '#fc0'; g.fillRect(0, 0, 60, h); return c.toDataURL().split(',')[1]; }); });
  await page.route('http://je.test/**', (route) => (fail && route.request().url().includes('awards-tag-image') ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from(body[route.request().url().includes('imdbtop250') ? 1 : 0], 'base64') })));
  await page.evaluate(({ position, arrangement, size, edge, images }) => {
    window.ApiClient = { getUrl: (p, q) => `http://je.test/${p}?v=${q?.v || ''}` };
    window.JellyfinEnhanced = { currentSettings: { awardsTagsEnabled: true, awardsTagsPosition: position, tagEdgeSpacing: edge, tagLayoutSettingsVersion: 1, tagLayout: 'corners', tagScale: 'default', tagLabelDensity: 'full', tagGroupCaps: { awards: 0 } },
      pluginConfig: { AwardsTagsEnabled: true, AwardsTagImages: images, AwardsTagImageSizes: JSON.stringify(typeof size === 'number' ? { oscar: size, imdbTop250: size } : size), AwardsTagImageArrangement: arrangement }, t: (k) => (k.includes('Top250') ? 'Top 250' : k.split('_').pop()),
      cdn: { url: (source, file) => `http://je.test/cdn/${source}/${file}` },
      tagPipeline: { registerRenderer(name, renderer) { this[name] = renderer; }, clearProcessed() {}, scheduleScan() {} } };
  }, { position, arrangement, size, edge, images });
  await loadScripts(page, ['core/ui-kit.js', 'core/media-language.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'tags/tag-layout-styles.js', 'tags/awardstags.js']);
  await page.evaluate((id) => {
    const JE = window.JellyfinEnhanced;
    JE.initializeAwardsTags(); JE.tagPipeline.awards.injectCss();
    JE.tagPipeline.awards.renderFromServerCache(document.querySelector('.je-tag-host'), { Type: 'Movie', Awards: { OscarWinner: true, ImdbRank: 7, EmmyWinner: true } }, id);
    JE.core.tagLayout.flushFit();
  }, ID);
  await page.waitForFunction(() => [...document.querySelectorAll('.je-award-large img')].every((i) => i.complete));
}

/** Boxes as distances from the card's edges: l, t, r, b, and their size. */
const boxes = (page) => page.evaluate(() => {
  const card = document.querySelector('.cardScalable').getBoundingClientRect();
  const box = (el) => { const r = el.getBoundingClientRect(); return { l: r.left - card.left, t: r.top - card.top, r: card.right - r.right, b: card.bottom - r.bottom, w: r.width, h: r.height }; };
  const indicator = document.querySelector('.cardIndicators');
  return { large: Object.fromEntries([...document.querySelectorAll('.je-award-large-item')].map((el) => [el.dataset.jeAward, box(el)])),
    tags: Object.fromEntries([...document.querySelectorAll('.je-tag-slot .awards-tag')].filter((el) => el.getBoundingClientRect().width).map((el) => [el.dataset.jeAward, box(el)])),
    indicator: indicator ? box(indicator) : null };
});
const near = (actual, expected, what) => expect(Math.abs(actual - expected), `${what}: ${actual}, not ${expected}`).toBeLessThan(1);

const CORNERS = { 'top-left': ['l', 't'], 'top-right': ['r', 't'], 'bottom-left': ['l', 'b'], 'bottom-right': ['r', 'b'] };
for (const [position, [x, y]] of Object.entries(CORNERS)) for (const arrangement of ['stack', 'row']) for (const edge of ['default', 'flush']) {
  test(`large award images: ${arrangement} in the ${position} corner, ${edge} edges`, async ({ page }) => {
    await open(page, { position, arrangement, edge });
    const { large, tags } = await boxes(page);
    expect(Object.keys(large)).toEqual(['oscar', 'imdbTop250']);
    near(large.oscar.w, 54, 'share of the width'); near(large.oscar.h, 54, 'square');
    near(large.imdbTop250.w, 54, 'wide image'); near(large.imdbTop250.h, 27, 'its own shape');
    near(large.oscar[x], 0, 'side edge'); near(large.oscar[y], 0, 'top or bottom edge');
    if (arrangement === 'row') { near(large.imdbTop250[y], 0, 'same edge'); expect(large.imdbTop250[x]).toBeGreaterThanOrEqual(54); }
    else { near(large.imdbTop250[x], 0, 'same side'); expect(large.imdbTop250[y]).toBeGreaterThanOrEqual(54); }
    const reach = arrangement === 'row' ? 54 : 81;
    expect(tags.emmy[y], 'the tag without an image starts after the images').toBeGreaterThanOrEqual(reach);
    const radius = await page.evaluate((corner) => getComputedStyle(document.querySelector('.je-award-large'))[`border${corner}Radius`], position.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(''));
    expect(radius, "the poster's own corner").toBe('20px');
  });
}

test('large award images: each award has its own size', async ({ page }) => {
  await open(page, { size: { oscar: 50, imdbTop250: 20 } });
  const { large } = await boxes(page);
  near(large.oscar.w, 90, 'half the poster'); near(large.imdbTop250.w, 36, 'small');
  near(large.imdbTop250.r, 0, 'same side');
});

test('large award images: only the first is large, the others are text tags after it', async ({ page }) => {
  await open(page, { arrangement: 'single' });
  const { large, tags } = await boxes(page);
  expect(Object.keys(large)).toEqual(['oscar']);
  expect(Object.keys(tags).sort()).toEqual(['emmy', 'imdbTop250']);
  for (const tag of Object.values(tags)) expect(tag.b).toBeGreaterThanOrEqual(54);
  expect(await page.evaluate(() => !!document.querySelector('.je-tag-slot .awards-tag.je-quality-image-chip'))).toBe(false);
});

for (const edge of ['default', 'flush']) test(`large award images: clear of the watched mark at the top right, ${edge} edges`, async ({ page }) => {
  await open(page, { position: 'top-right', indicator: true, edge });
  const { large, indicator } = await boxes(page);
  expect(large.oscar.t).toBeGreaterThanOrEqual(indicator.t + indicator.h);
  near(large.oscar.r, 0, 'side edge');
});

test('large award images: a landscape card takes its height as the measure, and a phone card keeps the share', async ({ page }) => {
  await open(page, { width: 320, height: 180, arrangement: 'row', shape: 'backdropCard' });
  let { large } = await boxes(page);
  near(large.oscar.h, 54, 'share of the height');
  await open(page, { mobile: true, width: 120, height: 180 });
  ({ large } = await boxes(page));
  near(large.oscar.w, 36, 'share of the phone card'); near(large.oscar.r, 0, 'edge'); near(large.oscar.b, 0, 'edge');
});

test('large award images: tags the images leave no room for are not drawn past the card', async ({ page }) => {
  await open(page, { size: 50, width: 180, height: 200, position: 'top-left' });
  const shown = () => page.evaluate(() => { const card = document.querySelector('.cardScalable').getBoundingClientRect(); return [...document.querySelectorAll('.je-tag-slot .awards-tag')].map((el) => { const r = el.getBoundingClientRect(); return { inside: r.bottom <= card.bottom + 1, visible: getComputedStyle(el).visibility === 'visible' }; }); });
  for (const tag of await shown()) expect(tag.visible).toBe(tag.inside);
  await page.evaluate(() => { const c = document.querySelector('.cardScalable'); c.style.height = '140px'; });
  await page.waitForFunction(() => [...document.querySelectorAll('.je-tag-slot .awards-tag')].some((el) => getComputedStyle(el).visibility === 'hidden'));
  for (const tag of await shown()) expect(tag.visible).toBe(tag.inside);
});

test("large award images: above Jellyfin's progress bar, and under its buttons whatever other tags ask for", async ({ page }) => {
  await open(page, { bar: true, style: '.je-tag-host[data-je-layout="corners"][data-je-layout]:has(.awards-tag) { z-index:3; }' });
  const { large } = await boxes(page);
  near(large.oscar.b, 6, 'the height of the bar'); near(large.oscar.r, 0, 'side edge');
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.je-tag-host')).zIndex)).toBe('0');
});

test("large award images: side by side from the top left stop short of the watched mark", async ({ page }) => {
  const images = { ...AWARDS, emmy: { Slug: 'emmy', Version: 'c', Width: 60, Height: 60 } };
  const size = { oscar: 30, emmy: 30, imdbTop250: 30 };
  await open(page, { position: 'top-left', arrangement: 'row', images, size });
  expect(Object.keys((await boxes(page)).large)).toEqual(['oscar', 'emmy', 'imdbTop250']);
  await open(page, { position: 'top-left', arrangement: 'row', images, size, indicator: true });
  const { large, indicator } = await boxes(page);
  expect(Object.keys(large)).toEqual(['oscar', 'emmy']);
  expect(large.emmy.r).toBeGreaterThan(indicator.r + indicator.w);
});

test("large award images: Jellyfin's own button under the pointer stays clickable", async ({ page }) => {
  await open(page);
  expect(await page.evaluate(() => { const r = document.querySelector('.cardOverlayContainer button').getBoundingClientRect(); return document.elementFromPoint(r.left + 10, r.top + 10).tagName; })).toBe('BUTTON');
});

test('large award images: one that does not load leaves the award its own tag', async ({ page }) => {
  await open(page, { fail: true });
  await page.waitForFunction(() => !document.querySelector('.je-award-large-item'));
  const { tags } = await boxes(page);
  expect(Object.keys(tags).sort()).toEqual(['emmy', 'imdbTop250', 'oscar']);
  for (const tag of Object.values(tags)) for (const side of ['l', 't', 'r', 'b']) expect(tag[side]).toBeGreaterThanOrEqual(0);
});
