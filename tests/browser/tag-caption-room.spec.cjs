const { test, expect, openPreview, PREVIEW_FILES } = require('./helpers/tag-page.cjs');

// The caption strip reserves a fixed two-row height and clips what is below
// it. Language codes on desktop (sized by the viewport, not the strip) made a
// row taller than the strip's own chips, so on ~270px posters the second row
// was cut at the bottom. Logos and awards keep chips of their own size too:
// the fitting pass must measure rows against the reserved height and keep
// only those that fit (then "+N").
const CASES = { 'boxed groups': {}, 'logos and awards too': { logoTagsEnabled: true, awardsTagsEnabled: true } };
for (const [name, extra] of Object.entries(CASES)) test(`the caption strip shows only whole rows of chips within its reserved height (${name})`, async ({ page }) => {
  await openPreview(page, { width: 550, settings: { tagLayout: 'caption', statusTagsEnabled: true, statusTagsTrending: true, statusTagsSchedule: true, qualityTagsEnabled: true, ratingTagsEnabled: true, ageRatingTagsEnabled: true,
    languageTagsEnabled: true, languageTagsStyle: 'codes', languageTagsShowSubtitles: true, genreTagsEnabled: true, ...extra },
    files: [...PREVIEW_FILES.slice(0, -2), 'tags/logotags.js', 'tags/awardstags.js', ...PREVIEW_FILES.slice(-2)] });
  const { strips, failures } = await page.evaluate(async () => {
    const failures = [];
    let strips = 0;
    for (const width of [262, 550]) {
      for (const scale of ['smaller', 'default', 'larger', 'largest']) {
        for (const density of ['full', 'compact']) {
          const JE = window.JellyfinEnhanced;
          document.querySelector('#preview').style.width = `${width}px`;
          Object.assign(JE.currentSettings, { tagScale: scale, tagLabelDensity: density });
          await window.jeTest.resettle();
          const captions = Array.from(document.querySelectorAll('.je-tag-caption')).map((caption) => {
            const box = caption.getBoundingClientRect();
            const chips = Array.from(caption.querySelectorAll(':scope > [data-je-group] > *, :scope > .je-tag-more'))
              .filter((c) => !c.closest('[data-je-overflow]')).map((c) => c.getBoundingClientRect()).filter((r) => r.height > 0);
            return { card: caption.closest('[data-sample]').dataset.sample, chips: chips.length,
              cut: chips.filter((r) => r.bottom > box.bottom + 0.5 || r.top < box.top - 0.5).length };
          });
          for (const c of captions) {
            strips++;
            if (c.cut) failures.push(`${width}px ${scale}/${density} ${c.card}: ${c.cut} of ${c.chips} chips cut by the strip`);
          }
        }
      }
    }
    return { strips, failures };
  });
  expect(strips).toBeGreaterThan(0);
  expect(failures).toEqual([]);
});
