const { test, expect, openPreview } = require('./helpers/tag-page.cjs');

// The group containers' legacy max-width (calc(100% - 12px) of the card) must
// not trim their own chips in slots that size themselves to those chips
// (Minimal top / corner, Caption poster): the user's "#3 Today" and "Airs Fri"
// were cut there. Every layout × slot that holds a group box is checked.
const SLOTS = { corners: ['tl', 'tr', 'bl', 'br'], bands: ['top'], caption: ['poster'], minimal: ['top', 'corner'] };
const SINGLE = { status: 'statusTagsEnabled', ageRating: 'ageRatingTagsEnabled' };

test('a single-chip group fits inside its container and slot in every layout slot', async ({ page }) => {
  await openPreview(page, { width: 262, settings: { statusTagsTrending: true, statusTagsSchedule: true },
    files: ['core/ui-kit.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'core/tag-look.js', 'tags/tag-layout-styles.js',
      'tags/status-vocabulary.js', 'tags/statustags.js', 'tags/ageratingtags.js', 'enhanced/settingspanel/ui-panel-tag-preview.js'] });
  const drawn = await page.evaluate(async ({ SLOTS, SINGLE }) => {
    const out = [];
    for (const [layout, slots] of Object.entries(SLOTS)) {
      for (const slot of slots) {
        for (const [group, enabled] of Object.entries(SINGLE)) {
          for (const scale of ['smaller', 'default', 'largest']) {
            const JE = window.JellyfinEnhanced;
            Object.assign(JE.currentSettings, { tagLayout: layout, tagScale: scale, statusTagsEnabled: false, ageRatingTagsEnabled: false, [enabled]: true,
              tagLayouts: { [layout]: { groups: [{ group, slot }] } } });
            window.preview.refresh();
            await window.jeTest.settle();
            const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
            const boxes = Array.from(document.querySelectorAll(`.je-tag-slot[data-je-slot="${slot}"] > [data-je-group="${group}"]`)).map((container) => {
              const chips = Array.from(container.children).filter((c) => !c.hasAttribute('data-je-overflow'));
              return { card: container.closest('[data-sample]').dataset.sample, count: chips.length, text: chips[0]?.textContent,
                chip: chips[0] && rect(chips[0]), container: rect(container), slot: rect(container.parentElement) };
            });
            out.push({ layout, slot, group, scale, boxes });
          }
        }
      }
    }
    return out;
  }, { SLOTS, SINGLE });
  expect(drawn).toHaveLength(48);
  const failures = [];
  let checked = 0;
  for (const { layout, slot, group, scale, boxes } of drawn) {
    expect(boxes.length, `${layout} ${slot} ${group}`).toBeGreaterThan(0);
    for (const box of boxes) {
      expect(box.count, `${layout} ${slot} ${group} ${box.card}`).toBe(1);
      checked++;
      for (const outer of ['container', 'slot']) {
        const o = box[outer], c = box.chip;
        if (c.left < o.left - 0.5 || c.right > o.right + 0.5 || c.top < o.top - 0.5 || c.bottom > o.bottom + 0.5) {
          failures.push(`${layout}/${slot}/${scale} ${box.card} "${box.text}" ${Math.round(c.right - c.left)}px outside its ${outer} (${Math.round(o.right - o.left)}px)`);
        }
      }
    }
  }
  expect(checked).toBeGreaterThan(100);
  expect(failures).toEqual([]);
});
