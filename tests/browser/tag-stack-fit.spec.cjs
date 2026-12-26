const { test, expect, openPreview } = require('./helpers/tag-page.cjs');

// Minimal's top and corner stacks and Caption's poster stack hold whole chips
// with no fitting of their own: a chip wider than the card must keep its box
// inside the 6px slot inset and end its label with an ellipsis, not slide
// past the card edge or lose its last letters.
test('an oversized chip in a Minimal or Caption stack ellipsizes at the slot edge', async ({ page }) => {
  // 150px of preview: about 70px posters, narrower than "#3 Today" at the largest size.
  await openPreview(page, { width: 150, settings: { statusTagsEnabled: true, statusTagsTrending: true, statusTagsSchedule: true },
    files: ['core/ui-kit.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'core/tag-look.js', 'tags/tag-layout-styles.js',
      'tags/status-vocabulary.js', 'tags/statustags.js', 'enhanced/settingspanel/ui-panel-tag-preview.js'] });
  const drawn = await page.evaluate(async () => {
    const out = [];
    for (const [layout, slot] of [['minimal', 'top'], ['minimal', 'corner'], ['caption', 'poster']]) {
      for (const scale of ['default', 'largest']) {
        const JE = window.JellyfinEnhanced;
        Object.assign(JE.currentSettings, { tagLayout: layout, tagScale: scale, tagLayouts: { [layout]: { groups: [{ group: 'status', slot }] } } });
        window.preview.refresh();
        await window.jeTest.settle();
        const chips = Array.from(document.querySelectorAll('[data-sample="movie"], [data-sample="series"]')).map((sample) => {
          const chip = sample.querySelector(`.je-tag-slot[data-je-slot="${slot}"] .status-tag`);
          const host = sample.querySelector('.je-tag-host').getBoundingClientRect();
          const r = chip.getBoundingClientRect();
          const label = chip.querySelector('.je-tag-fit-text');
          const style = label && getComputedStyle(label);
          return { card: sample.dataset.sample, text: chip.textContent, left: r.left - host.left, right: host.right - r.right, width: r.width, cardWidth: host.width,
            spills: chip.scrollWidth > chip.clientWidth + 1,
            // A label wider than its box must be cut with an ellipsis; one that fits the capped chip
            // exactly (CI's Firefox fonts are narrower) has nothing to cut.
            overflows: !!label && label.scrollWidth > label.clientWidth,
            ellipsis: !!label && label.scrollWidth > label.clientWidth && style.textOverflow === 'ellipsis' && style.overflowX === 'hidden' };
        });
        out.push({ layout, slot, scale, chips });
      }
    }
    return out;
  });
  expect(drawn).toHaveLength(6);
  const failures = [];
  let fitted = 0;
  for (const { layout, slot, scale, chips } of drawn) {
    expect(chips).toHaveLength(2);
    for (const c of chips) {
      const where = `${layout}/${slot}/${scale} ${c.card} "${c.text}" (${Math.round(c.width)}px on a ${Math.round(c.cardWidth)}px card)`;
      if (c.left < 6 - 0.5 || c.right < 6 - 0.5) failures.push(`${where}: outside the 6px inset (${c.left.toFixed(1)} / ${c.right.toFixed(1)})`);
      if (c.spills) failures.push(`${where}: label spills out of the chip`);
      if (c.overflows && !c.ellipsis) failures.push(`${where}: no ellipsis`);
      if (c.ellipsis) fitted++;
    }
  }
  expect(failures).toEqual([]);
  // The largest size really is too wide for these posters: every stack ellipsized something.
  expect(fitted).toBeGreaterThanOrEqual(3);
});
