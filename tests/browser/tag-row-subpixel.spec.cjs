const { test, expect, openPreview, PREVIEW_PAGE } = require('./helpers/tag-page.cjs');

// Grid cards are rarely a whole number of pixels wide, but clientWidth is
// rounded. The fitting pass planned rows against the rounded width, so when
// the last chip or "+N" fitted only in that extra fraction of a pixel, flex
// wrapped it onto a third row: below the caption strip (cut) or above the
// bottom band's two rows. Sweep the sample cards over fractional widths and
// require every wrapping slot to keep its rows, whole, inside its box.
const SLOTS = { caption: '.je-tag-caption', bands: '.je-tag-slot:is([data-je-slot="top"], [data-je-slot="bottom"])',
  summary: '.je-tag-slot[data-je-slot="hover"]', minimal: '.je-tag-slot[data-je-slot="hover"]' };

test('wrapping slots keep their chip rows inside their box at fractional card widths', async ({ page }) => {
  await openPreview(page, { width: 420, css: `${PREVIEW_PAGE}*,*::before,*::after{transition:none!important}`, settings: {
    statusTagsEnabled: true, statusTagsTrending: true, statusTagsSchedule: true, qualityTagsEnabled: true, ratingTagsEnabled: true, ageRatingTagsEnabled: true,
    languageTagsEnabled: true, languageTagsStyle: 'codes', languageTagsShowSubtitles: true, genreTagsEnabled: true } });
  const { slots, failures } = await page.evaluate(async (SLOTS) => {
    const JE = window.JellyfinEnhanced;
    const preview = document.querySelector('#preview');
    const cards = Array.from(document.querySelectorAll('.je-mtp-card'));
    const slots = {};
    const failures = [];
    // The hover rows are shown for the whole sweep: showing them changes no slot's place or size.
    for (const card of cards) card.classList.add('je-tag-reveal');
    for (const [layout, selector] of Object.entries(SLOTS)) {
      slots[layout] = 0;
      for (const scale of ['smaller', 'default']) {
        Object.assign(JE.currentSettings, { tagLayout: layout, tagScale: scale, tagLabelDensity: 'full' });
        preview.style.width = '420px';
        await window.jeTest.resettle();
        // 0.13px steps: every fraction of a pixel, over a few whole pixels of card width. Each step is a resize as a
        // library page has it: the size observer reports the cards, and they are fitted again.
        for (let width = 420; width < 436; width += 0.13) {
          preview.style.width = `${width}px`;
          window.jeTest.resized();
          JE.core.tagLayout.flushFit();
          for (const slot of document.querySelectorAll(selector)) {
            const box = slot.getBoundingClientRect();
            const chips = Array.from(slot.querySelectorAll(':scope > [data-je-group] > *, :scope > .je-tag-more'))
              .filter((c) => !c.closest('[data-je-overflow]')).map((c) => c.getBoundingClientRect()).filter((r) => r.height > 0);
            if (!chips.length) continue;
            slots[layout]++;
            // Chips of one row overlap vertically (a row aligns chips of different heights).
            const tops = [];
            for (const r of [...chips].sort((a, b) => a.top - b.top)) {
              const row = tops.find((t) => r.top < t.bottom - 1 && r.bottom > t.top + 1);
              if (row) row.bottom = Math.max(row.bottom, r.bottom); else tops.push({ top: r.top, bottom: r.bottom });
            }
            const cut = chips.filter((r) => r.bottom > box.bottom + 0.5 || r.top < box.top - 0.5 || r.right > box.right + 0.5).length;
            if (tops.length > 2 || cut) {
              failures.push(`${layout}/${scale} at ${width.toFixed(2)}px, ${slot.closest('[data-sample]').dataset.sample} ${slot.dataset.jeSlot || 'caption'}: ${tops.length} rows, ${cut} of ${chips.length} chips outside the slot`);
            }
          }
        }
      }
    }
    return { slots, failures };
  }, SLOTS);
  for (const [layout, count] of Object.entries(slots)) expect(count, `${layout} drew wrapping slots`).toBeGreaterThan(0);
  expect(failures.slice(0, 10), `${failures.length} slots overflowed`).toEqual([]);
});
