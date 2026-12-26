const { test, expect, openPreview } = require('./helpers/tag-page.cjs');

// A list row has no title block, so Caption shows the caption groups in the
// poster's top-left stack. On a 92px row image that column ran off the bottom
// of the image; it must keep the whole chips that fit and count the rest in "+N".
test('Caption\'s poster stack on a list row keeps whole chips inside the image, then "+N"', async ({ page }) => {
  await openPreview(page, { width: 262, settings: { tagLayout: 'caption', statusTagsEnabled: true, statusTagsTrending: true, statusTagsSchedule: true, qualityTagsEnabled: true, ratingTagsEnabled: true, ageRatingTagsEnabled: true,
    languageTagsEnabled: true, languageTagsStyle: 'codes', languageTagsShowSubtitles: true } });
  const failures = [];
  const rows = await page.evaluate(async () => {
    const out = [];
    for (const scale of ['smaller', 'default', 'larger', 'largest']) {
      for (const density of ['full', 'compact']) {
        const JE = window.JellyfinEnhanced;
        Object.assign(JE.currentSettings, { tagScale: scale, tagLabelDensity: density });
        await window.jeTest.resettle();
        const host = document.querySelector('[data-sample="list"] .je-tag-host');
        const slot = host.querySelector('.je-tag-slot[data-je-slot="poster"]');
        const shown = (el) => !el.closest('[data-je-overflow]') && el.getBoundingClientRect().height > 0;
        const all = Array.from(slot.querySelectorAll(':scope > [data-je-group] > *'));
        const visible = [...all.filter(shown), ...Array.from(slot.querySelectorAll(':scope > .je-tag-more')).filter(shown)];
        const h = host.getBoundingClientRect();
        out.push({ where: `${scale}/${density}`, total: all.length, hidden: all.filter((c) => !shown(c)).length, more: slot.querySelector(':scope > .je-tag-more:not([data-je-overflow])')?.textContent || '',
          lowest: Math.max(...visible.map((c) => c.getBoundingClientRect().bottom)) - h.top, height: h.height });
      }
    }
    return out;
  });
  expect(rows).toHaveLength(8);
  for (const row of rows) {
    const { where } = row;
    if (row.lowest > row.height - 6 + 0.5) failures.push(`${where}: the stack ends ${(row.lowest - row.height).toFixed(1)}px past the ${row.height}px image`);
    if (row.hidden && row.more !== `+${row.hidden}`) failures.push(`${where}: ${row.hidden} hidden chips but "${row.more}"`);
    if (row.total - row.hidden < 2) failures.push(`${where}: only ${row.total - row.hidden} chips shown`);
  }
  expect(failures).toEqual([]);
});
