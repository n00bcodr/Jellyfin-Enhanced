const { test, expect, openPreview } = require('./helpers/tag-page.cjs');

// Minimal puts the quality dots bottom-left and the score stack bottom-right.
// On the hub's ~126px sample posters five dots and a score chip are wider
// than the card at the default size and up: the stack must clear the dots,
// not paint over them. With several rating sources the stack is taller than
// the room above the dots on a short episode still: it keeps the chips that
// fit inside the image, below the top stack, and the rest wait for the hover
// reveal.
// (With one source the stack is a single chip: no planted fault failed only then.)
test('Minimal keeps its score stack clear of the quality dots on narrow cards (five rating sources)', async ({ page }) => {
  await openPreview(page, { width: 262, settings: { tagLayout: 'minimal', statusTagsEnabled: true,
    statusTagsTrending: true, statusTagsSchedule: true, qualityTagsEnabled: true, ratingTagsEnabled: true,
    ratingTagsSources: ['imdb', 'tmdb', 'rtCritic', 'community', 'critic'], tagGroupCaps: { rating: 0 } } });
  const drawn = await page.evaluate(async () => {
    const out = [];
    for (const scale of ['smaller', 'default', 'larger', 'largest']) {
      for (const width of [262, 550]) {
        const JE = window.JellyfinEnhanced;
        document.querySelector('#preview').style.width = `${width}px`;
        JE.currentSettings.tagScale = scale;
        await window.jeTest.resettle();
        const cards = Array.from(document.querySelectorAll('[data-sample]')).map((sample) => {
          const host = sample.querySelector('.je-tag-host');
          const dots = host.querySelector('.je-tag-slot[data-je-slot="dots"]');
          const corner = host.querySelector('.je-tag-slot[data-je-slot="corner"]');
          if (!dots || !corner) return null;
          const d = dots.getBoundingClientRect(), h = host.getBoundingClientRect();
          const rects = (el) => Array.from(el?.querySelectorAll('[data-je-group] > *') || []).map((c) => c.getBoundingClientRect()).filter((r) => r.width);
          const meets = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
          const chips = rects(corner);
          const top = rects(host.querySelector('.je-tag-slot[data-je-slot="top"]'));
          return { card: sample.dataset.sample,
            overlap: chips.some((r) => meets(r, d)),
            top: chips.some((r) => top.some((t) => meets(r, t))),
            inside: chips.every((r) => r.top >= h.top - 0.5 && r.bottom <= h.bottom + 0.5),
            lifted: corner.getBoundingClientRect().bottom < d.top };
        }).filter(Boolean);
        out.push({ scale, width, cards });
      }
    }
    return out;
  });
  expect(drawn).toHaveLength(8);
  const failures = [];
  let lifted = 0;
  for (const { scale, width, cards } of drawn) {
    expect(cards.length).toBeGreaterThan(0);
    for (const c of cards) {
      if (c.overlap) failures.push(`${scale} ${width}px ${c.card}: score stack over the dots`);
      if (c.top) failures.push(`${scale} ${width}px ${c.card}: score stack over the top stack`);
      if (!c.inside) failures.push(`${scale} ${width}px ${c.card}: score stack outside the card`);
      if (c.lifted) lifted++;
    }
  }
  expect(failures).toEqual([]);
  expect(lifted, 'narrow posters really needed to clear the dots').toBeGreaterThan(0);
  // Wide posters keep the stack in its corner, level with the dots.
  const wide = await page.evaluate(async () => {
    const JE = window.JellyfinEnhanced;
    document.querySelector('#preview').style.width = '550px';
    JE.currentSettings.tagScale = 'default';
    await window.jeTest.resettle();
    const host = document.querySelector('[data-sample="movie"] .je-tag-host');
    return host.getBoundingClientRect().bottom - host.querySelector('.je-tag-slot[data-je-slot="corner"]').getBoundingClientRect().bottom;
  });
  expect(wide).toBeCloseTo(6, 1);
});
