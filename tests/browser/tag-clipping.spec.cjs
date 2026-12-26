const { test, expect, openPreview, PREVIEW_PAGE } = require('./helpers/tag-page.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { detectTagClipping, clippingConfigurations, isCornerStacks } = require('./helpers/tag-clipping.cjs');

/** Every group the sweep inspects, as the user had them: Trending and Schedule status, codes with subtitles. */
const GROUPS_ON = { statusTagsEnabled: true, statusTagsTrending: true, statusTagsSchedule: true, qualityTagsEnabled: true,
  ratingTagsEnabled: true, languageTagsEnabled: true, languageTagsStyle: 'codes', languageTagsShowSubtitles: true,
  genreTagsEnabled: true, ageRatingTagsEnabled: true };

/** A lab administrator's own choices: every rating source, uncapped, and Corners centre rows. */
const CENTRES = { ratingTagsSources: ['imdb', 'tmdb', 'rtCritic', 'community', 'critic'], tagGroupCaps: { rating: 0 },
  tagLayouts: { corners: { groups: [{ group: 'quality', slot: 'tc' }, { group: 'rating', slot: 'bc' }] } } };

// That Bands' bottom rows stay below its top band on a short still needs no test of its own: a fault there fails these.

/**
 * The production preview (hub panel or admin page column) at a given mount width.
 * @param {import('@playwright/test').Page} page
 * @param {'hub'|'admin'} surface
 * @param {number} width - The preview mount's width (the hub's default panel gives ~126px poster samples).
 * @param {object} [extra] - Settings over GROUPS_ON.
 */
const setup = (page, surface, width, extra = {}) => openPreview(page, { width, settings: { ...GROUPS_ON, ...extra },
  css: `${PREVIEW_PAGE}body{font-family:Arial,sans-serif;background:#111;color:#fff}*,*::before,*::after{transition:none!important}`,
  wrap: surface === 'admin' ? 'class="je-tag-admin"' : undefined });

/**
 * Redraw the preview in every configuration, settle its fitting pass and inspect it. A configuration's Resting and
 * Hover views are one drawing: the reveal only adds a class to its cards.
 * Everything found stays in the page (`fullReport`); what comes back is what the test judges. (As text: thousands of
 * small objects cost more to pass through the browser's protocol than to find.)
 * @param {import('@playwright/test').Page} page
 */
async function inspectAll(page) {
  const views = Object.values(Object.groupBy(clippingConfigurations(), ({ hover, ...look }) => JSON.stringify(look)));
  return JSON.parse(await page.evaluate(async ({ views, source }) => {
    const JE = window.JellyfinEnhanced;
    const detect = new Function(`return ${source}`)();
    const cards = document.querySelectorAll('.je-mtp-card');
    const results = [];
    for (const confs of views) {
      const [{ layout, scale, density, edge }] = confs;
      Object.assign(JE.currentSettings, { tagLayout: layout, tagScale: scale, tagLabelDensity: density, tagEdgeSpacing: edge });
      cards.forEach((card) => card.classList.remove('je-tag-reveal'));
      await window.jeTest.resettle();
      for (const conf of confs) {
        cards.forEach((card) => card.classList.toggle('je-tag-reveal', conf.hover));
        results.push({ conf, ...detect({ root: '.je-mtp' }) });
      }
    }
    window.clippingReport = results;
    return JSON.stringify(results.map(({ intentional, ...judged }) => judged));
  }, { views, source: detectTagClipping.toString() }));
}

/** The whole matrix, what is hidden or cut on purpose included. */
const fullReport = page => page.evaluate(() => JSON.stringify(window.clippingReport, null, 1));

const SURFACES = [
  // The hub at its default panel width, and widened so the posters are ~270px like the user's phone screenshot.
  { name: 'hub', surface: 'hub', width: 262 },
  { name: 'hub-wide', surface: 'hub', width: 550 },
  { name: 'admin', surface: 'admin', width: 300 },
  { name: 'hub-centres', surface: 'hub', width: 262, extra: CENTRES },
];

for (const { name, surface, width, extra } of SURFACES) {
  test(`${name} preview: no chip is clipped, spilled, wrapped, overlapping or outside its card`, async ({ page }, testInfo) => {
    await setup(page, surface, width, extra);
    const results = await inspectAll(page);
    expect(results).toHaveLength(clippingConfigurations().length);
    if (process.env.JE_CLIPPING_REPORT) fs.writeFileSync(path.join(process.env.JE_CLIPPING_REPORT, `${name}-${testInfo.project.name}.json`), await fullReport(page));
    expect(results.every((r) => r.chips > 0)).toBe(true);
    const all = results.flatMap((r) => r.findings.map((f) => ({ conf: `${r.conf.layout}/${r.conf.scale}/${r.conf.density}/${r.conf.edge}/${r.conf.hover ? 'hover' : 'rest'}`, ...f })));
    const legacy = (f) => isCornerStacks(f.conf.split('/')[0], f);
    const failures = all.filter((f) => !legacy(f));
    const report = testInfo.outputPath(`${name}-clipping.json`);
    if (failures.length) fs.writeFileSync(report, await fullReport(page));
    expect(failures.slice(0, 8), `${failures.length} findings (full matrix in ${report})`).toEqual([]);
    expect(all.filter(legacy).every((f) => ['slot-overlap', 'ancestor-clip', 'outside-card', 'container-trim'].includes(f.type))).toBe(true);
  });
}
