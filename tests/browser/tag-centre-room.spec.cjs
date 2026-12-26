const { test, expect, openPreview, PREVIEW_PAGE } = require('./helpers/tag-page.cjs');

// Corners' centre rows reserved room only against the stacks of their own
// edge. On short images (episode stills, list rows) a tall column of the other
// edge reaches into the row's band: quality at top-centre ran into the bottom-
// left languages, ratings at bottom-centre into the top-right status column.
// With Flush edges the top row moved below the top stacks even where that was
// the image's bottom edge. Every centre chip must stay inside the image and
// clear of every other slot's chips.
// The short cards are 140px wide at either width of the preview: at one a tall bottom-left column with the widest chip
// (the status badge, last in the order) on top reaches into the top row's band, at the other a tall top-right column
// with that chip at its foot reaches into the bottom row's. The corners on the row's own edge are narrower than that.
const COLUMNS = { 262: { status: 'bl' }, 550: { genre: 'tl', language: 'tr', status: 'tr' } };

test('Corners centre rows stay inside the image and clear of the corner stacks', async ({ page }) => {
  await openPreview(page, { width: 262, css: `${PREVIEW_PAGE}*,*::before,*::after{transition:none!important}`, settings: { tagLayout: 'corners',
    tagGroupOrder: ['quality', 'rating', 'language', 'genre', 'ageRating', 'status', 'awards', 'logos', 'custom'],
    ratingTagsSources: ['imdb', 'tmdb', 'rtCritic', 'community', 'critic'], tagGroupCaps: { rating: 0 },
    statusTagsEnabled: true, statusTagsTrending: true, statusTagsSchedule: true, qualityTagsEnabled: true, ratingTagsEnabled: true, ageRatingTagsEnabled: true,
    languageTagsEnabled: true, languageTagsStyle: 'codes', languageTagsShowSubtitles: true, genreTagsEnabled: true } });
  const { rows, failures } = await page.evaluate(async (COLUMNS) => {
    const out = { rows: 0, failures: [] };
    for (const [width, columns] of Object.entries(COLUMNS)) {
      for (const scale of ['smaller', 'default']) {
        for (const density of ['full', 'compact']) {
          for (const edge of ['default', 'tight', 'flush']) {
            const JE = window.JellyfinEnhanced;
            document.querySelector('#preview').style.width = `${width}px`;
            Object.assign(JE.currentSettings, { tagScale: scale, tagLabelDensity: density, tagEdgeSpacing: edge,
              tagLayouts: { corners: { groups: Object.entries({ quality: 'tc', rating: 'bc', ...columns }).map(([group, slot]) => ({ group, slot })) } } });
            await window.jeTest.resettle();
            const shown = (el) => Array.from(el.querySelectorAll(':scope > [data-je-group] > *, :scope > .je-tag-more'))
              .filter((c) => !c.closest('[data-je-overflow]')).map((c) => ({ c, r: c.getBoundingClientRect() })).filter(({ r }) => r.width > 0 && r.height > 0);
            for (const host of document.querySelectorAll('.je-mtp-card .je-tag-host')) {
              const box = host.getBoundingClientRect();
              const slots = Array.from(host.children).filter((el) => el.matches('.je-tag-slot'));
              for (const centre of slots.filter((el) => ['tc', 'bc'].includes(el.dataset.jeSlot))) {
                const chips = shown(centre);
                if (!chips.length) continue;
                out.rows++;
                const where = `${width}px ${scale}/${density}/${edge} ${host.closest('[data-sample]').dataset.sample} ${centre.dataset.jeSlot}`;
                for (const { c, r } of chips) {
                  const text = (c.textContent || '').trim().slice(0, 16);
                  if (r.left < box.left - 0.5 || r.right > box.right + 0.5 || r.top < box.top - 0.5 || r.bottom > box.bottom + 0.5) out.failures.push(`${where}: "${text}" outside the image`);
                  for (const other of slots.filter((el) => el !== centre)) {
                    for (const o of shown(other)) {
                      if (Math.min(r.right, o.r.right) - Math.max(r.left, o.r.left) > 0.5 && Math.min(r.bottom, o.r.bottom) - Math.max(r.top, o.r.top) > 0.5) {
                        out.failures.push(`${where}: "${text}" over ${other.dataset.jeSlot} "${(o.c.textContent || '').trim().slice(0, 16)}"`);
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    return out;
  }, COLUMNS);
  expect(rows).toBeGreaterThan(0);
  expect(failures.slice(0, 12), `${failures.length} centre chips collide`).toEqual([]);
});
