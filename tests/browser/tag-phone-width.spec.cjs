const { test, expect, openPreview, PREVIEW_PAGE } = require('./helpers/tag-page.cjs');
const { detectTagClipping, isCornerStacks } = require('./helpers/tag-clipping.cjs');

// The other specs' pages have no viewport of their own, so the phone project lays them out 980px wide, as a desktop
// browser would. These are as wide as the phone's screen, or a tablet's, where the tags have rules of their own.
const GROUPS_ON = { statusTagsEnabled: true, statusTagsTrending: true, qualityTagsEnabled: true, ratingTagsEnabled: true, ageRatingTagsEnabled: true,
  languageTagsEnabled: true, languageTagsStyle: 'codes', languageTagsShowSubtitles: true, genreTagsEnabled: true };

/** The preview, its posters 126px wide as three to a row on a phone, on a page as wide as the device says. */
async function open(page, settings = {}) {
  await page.evaluate(() => { document.head.append(Object.assign(document.createElement('meta'), { name: 'viewport', content: 'width=device-width, initial-scale=1' })); });
  await openPreview(page, { width: 262, css: `${PREVIEW_PAGE}*,*::before,*::after{transition:none!important}`, settings: { ...GROUPS_ON, ...settings } });
}

test('on a phone, in Jellyfin\'s mobile layout, no chip is clipped, spilled, wrapped, overlapping or outside its card', async ({ page, viewport }) => {
  await open(page);
  expect(await page.evaluate(() => innerWidth), 'the page is as wide as the phone').toBe(viewport.width);
  const { looks, chips, findings } = await page.evaluate(async (source) => {
    const JE = window.JellyfinEnhanced;
    const detect = new Function(`return ${source}`)();
    const cards = document.querySelectorAll('.je-mtp-card');
    document.documentElement.classList.add('layout-mobile');
    const out = { looks: 0, chips: [], findings: [] };
    for (const tagLayout of ['corners', 'bands', 'caption', 'summary', 'minimal']) {
      for (const tagScale of ['default', 'largest']) {
        for (const tagLabelDensity of ['full', 'compact']) {
          Object.assign(JE.currentSettings, { tagLayout, tagScale, tagLabelDensity });
          cards.forEach((card) => card.classList.remove('je-tag-reveal'));
          await window.jeTest.resettle();
          for (const hover of [false, true]) {
            cards.forEach((card) => card.classList.toggle('je-tag-reveal', hover));
            const found = detect({ root: '.je-mtp' });
            out.looks++;
            out.chips.push(found.chips);
            out.findings.push(...found.findings.map((finding) => ({ look: `${tagLayout}/${tagScale}/${tagLabelDensity}/${hover ? 'hover' : 'rest'}`, ...finding })));
          }
        }
      }
    }
    return out;
  }, detectTagClipping.toString());
  expect([looks, Math.min(...chips) > 0]).toEqual([40, true]);
  const failures = findings.filter((finding) => !isCornerStacks(finding.look.split('/')[0], finding));
  expect(failures.slice(0, 8), `${failures.length} findings`).toEqual([]);
});

const WIDTHS = [769, 768, 481, 480];
/** What the chips and groups are at each of WIDTHS: wider than a tablet, a tablet, wider than a phone, a phone. */
const SIZES = {
  'quality chip': [
    '13.6px, 2px 10px, rgba(0, 0, 0, 0.4) 0px 1px 4px 0px',
    '10.4px, 0px 6px, rgba(0, 0, 0, 0.4) 0px 1px 4px 0px',
    '10.4px, 0px 6px, rgba(0, 0, 0, 0.4) 0px 1px 4px 0px',
    '9.6px, 0px 5px, rgba(0, 0, 0, 0.4) 0px 1px 3px 0px',
  ],
  'rating chip': [
    '13px, 4px 8px, rgba(0, 0, 0, 0.3) 0px 2px 4px 0px',
    '12px, 3px 6px, rgba(0, 0, 0, 0.3) 0px 2px 4px 0px',
    '12px, 3px 6px, rgba(0, 0, 0, 0.3) 0px 2px 4px 0px',
    '10px, 2px 4px, rgba(0, 0, 0, 0.4) 0px 1px 2px 0px',
  ],
  'age rating chip': [
    '13px, 4px 8px, rgba(0, 0, 0, 0.3) 0px 2px 4px 0px',
    '12px, 3px 6px, rgba(0, 0, 0, 0.3) 0px 2px 4px 0px',
    '12px, 3px 6px, rgba(0, 0, 0, 0.3) 0px 2px 4px 0px',
    '10px, 2px 4px, rgba(0, 0, 0, 0.4) 0px 1px 2px 0px',
  ],
  'status chip': [
    '13px, 4px 10px, rgba(0, 0, 0, 0.3) 0px 2px 6px 0px',
    '12px, 3px 8px, rgba(0, 0, 0, 0.3) 0px 2px 6px 0px',
    '12px, 3px 8px, rgba(0, 0, 0, 0.3) 0px 2px 6px 0px',
    '10px, 2px 6px, rgba(0, 0, 0, 0.4) 0px 1px 2px 0px',
  ],
  'genre chip': [
    '30px, 0px, rgba(0, 0, 0, 0.4) 0px 1px 4px 0px',
    '26px, 26px, rgba(0, 0, 0, 0.4) 0px 1px 4px 0px',
    '21px, 21px, rgba(0, 0, 0, 0.4) 0px 1px 4px 0px',
    '20px, 20px, rgba(0, 0, 0, 0.4) 0px 1px 3px 0px',
  ],
  flag: ['32px', '26px', '24.0469px', '19.1875px'],
  'quality group': ['90%', '90%', '90%', '85%'],
  'genre group': ['90%', '90%', '90%', '85%'],
  'quality in Corners': ['4px, calc(90% + 10.8px)', '1px, calc(90% + 10.8px)', '1px, calc(90% + 10.8px)', '1px, calc(85% + 10.2px)'],
  'language in Corners': ['3px, calc(90% + 10.8px)', '3px, calc(90% + 10.8px)', '3px, calc(90% + 10.8px)', '2px, calc(90% + 10.8px)'],
  'rating in Corners': ['4px', '3px', '3px', '2px'],
  'genre in Corners': ['3px, calc(90% + 10.8px)', '2px, calc(90% + 10.8px)', '2px, calc(90% + 10.8px)', '2px, calc(85% + 10.2px)'],
};

test('at a tablet\'s width and at a phone\'s the chips and groups take their narrower sizes', async ({ page }) => {
  await open(page, { tagLayout: 'corners' });
  await page.evaluate(() => {
    const shadowed = ['font-size', 'padding', 'box-shadow'];
    const add = (className) => document.body.appendChild(Object.assign(document.createElement('div'), { className }));
    const group = (name) => document.querySelector(`[data-sample="movie"] .${name}-overlay-container`);
    // Chips outside a card have the sizes every chip has in a browser that cannot size them by their card, and groups
    // outside one the height they have in every layout but Corners.
    const parts = {
      'quality chip': [add('quality-overlay-label'), ...shadowed], 'rating chip': [add('rating-tag'), ...shadowed],
      'age rating chip': [add('age-rating-tag'), ...shadowed], 'status chip': [add('status-tag'), ...shadowed],
      'genre chip': [add('genre-tag'), 'height', 'min-width', 'box-shadow'], flag: [add('language-flag'), 'width'],
      'quality group': [add('quality-overlay-container'), 'max-height'], 'genre group': [add('genre-overlay-container'), 'max-height'],
      'quality in Corners': [group('quality'), 'row-gap', 'max-height'], 'language in Corners': [group('language'), 'row-gap', 'max-height'],
      'rating in Corners': [group('rating'), 'row-gap'], 'genre in Corners': [group('genre'), 'row-gap', 'max-height'],
    };
    window.sizes = () => ({ width: `${innerWidth}px`, ...Object.fromEntries(Object.entries(parts).map(([name, [el, ...properties]]) => {
      const style = getComputedStyle(el);
      return [name, properties.map((property) => style.getPropertyValue(property)).join(', ')];
    })) });
  });
  const at = [];
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    at.push(await page.evaluate(() => window.sizes()));
  }
  const sizes = Object.fromEntries(Object.keys(at[0]).map((name) => [name, at.map((sizes) => sizes[name])]));
  expect(sizes).toEqual({ width: WIDTHS.map((width) => `${width}px`), ...SIZES });
});
