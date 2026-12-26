const { test, expect, openPreview, PREVIEW_FILES } = require('./helpers/tag-page.cjs');

// Standing guard (round 21): in every layout with a wrapping slot (caption strip, bottom band, hover
// reveal, centre rows), turning a group off or removing one chip never hides MORE of the other chips nor
// gives up a row it could still fill, and turning it back on restores the exact DOM. The admin preview once
// collapsed the Caption strip to one row when Age rating was switched off.
// A slot shows a priority-ordered prefix of its chips with room for "+N" kept on its last row, so it may show
// fewer rows only when the chip that next in order would have to take the freed row is wider than that row's
// room beside "+N" (a later, smaller chip never jumps ahead of it). CI's fonts found that case in Bands: with
// DejaVu Sans the series' "★ 8.7" chip (85.5px) cannot share its 114px row with "+5" once DD+ 5.1 is removed.
const GROUPS = { quality: 'qualityTagsEnabled', rating: 'ratingTagsEnabled', ageRating: 'ageRatingTagsEnabled', language: 'languageTagsEnabled',
  genre: 'genreTagsEnabled', status: 'statusTagsEnabled', awards: 'awardsTagsEnabled', logos: 'logoTagsEnabled' };
// Chip-level removals inside a group.
const CHIPS = { 'quality: sound': 'showAudioInfoTag', 'quality: HDR': 'showDynamicRangeTag', 'language: subtitles': 'languageTagsShowSubtitles' };
const BASE = { tagLayoutSettingsVersion: 1, statusTagsTrending: true, statusTagsSchedule: true, languageTagsShowSubtitles: true, showAudioInfoTag: true, showDynamicRangeTag: true,
  ...Object.fromEntries(Object.values(GROUPS).map((key) => [key, true])) };

// The groups' chips come from every renderer the preview knows, logos and awards included.
const FILES = [...PREVIEW_FILES.slice(0, -2), 'tags/logotags.js', 'tags/awardstags.js', ...PREVIEW_FILES.slice(-2)];
const WRAPPING = '.je-tag-caption, .je-tag-slot[data-je-slot="bottom"], .je-tag-slot[data-je-slot="hover"], .je-tag-slot[data-je-slot="tc"], .je-tag-slot[data-je-slot="bc"]';

async function setup(page, tagLayout) {
  await openPreview(page, { width: 550, settings: { ...BASE, tagLayout }, plugin: { AwardsTagsEnabled: true }, files: FILES });
  await page.evaluate((wrapping) => {
    const JE = window.JellyfinEnhanced;
    /** Every wrapping slot of the preview: its shown chips, how many are hidden, its rows, and the room its last row has beside "+N". */
    const readSlots = () => Array.from(document.querySelectorAll(wrapping)).map((slot) => {
      const chips = Array.from(slot.querySelectorAll(':scope > [data-je-group] > *')).filter((c) => !c.classList.contains('je-tag-more'));
      // Shown: not marked overflowing, laid out, and inside the slot's box (the caption strip clips the rest).
      const box = slot.getBoundingClientRect();
      const style = getComputedStyle(slot);
      const clips = style.overflow !== 'visible';
      const rects = new Map(chips.map((c) => [c, c.getBoundingClientRect()]));
      const shown = chips.filter((c) => {
        const r = rects.get(c);
        return !c.closest('[data-je-overflow]') && r.height > 0 && (!clips || (r.bottom <= box.bottom + 0.5 && r.top >= box.top - 0.5));
      });
      // Rows: chips overlap vertically within a row (chips of different heights are centred in it).
      let rows = 0;
      let rowBottom = -Infinity;
      for (const r of shown.map((c) => rects.get(c)).sort((a, b) => a.top - b.top)) {
        if (r.top >= rowBottom - 1) { rows++; rowBottom = r.bottom; } else rowBottom = Math.max(rowBottom, r.bottom);
      }
      const more = slot.querySelector('.je-tag-more');
      const lastRowRoom = slot.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0)
        - (parseFloat(style.columnGap) || 0) - (more ? more.getBoundingClientRect().width : 0);
      return { slot, next: chips.find((c) => !shown.includes(c)), key: `${slot.closest('[data-sample]')?.dataset.sample}/${slot.dataset.jeSlot}`,
        ids: shown.map((c) => `${c.closest('[data-je-group]').dataset.jeGroup}:${c.textContent.trim()}`),
        hidden: chips.length - shown.length, rows, lastRowRoom };
    });
    /**
     * How wide the slot's next chip in order that is hidden would be drawn: a clone in the same slot, removed at once.
     * (To be asked while the preview is as the slot was read.)
     */
    const nextWidth = ({ slot, next }) => {
      if (!next) return 0;
      const holder = document.createElement('div');
      holder.dataset.jeGroup = next.closest('[data-je-group]').dataset.jeGroup;
      holder.style.display = 'contents';
      const clone = /** @type {HTMLElement} */ (next.cloneNode(true));
      clone.removeAttribute('data-je-overflow');
      holder.append(clone);
      slot.append(holder);
      const { width } = clone.getBoundingClientRect();
      holder.remove();
      return width;
    };
    /** The preview's DOM (`whole`) or its cards' alone, without the numbers the layout gives out anew with every drawing and the empty style attribute that taking back an inline style leaves. */
    const readHtml = (whole) => (whole ? document.querySelector('#preview').innerHTML : Array.from(document.querySelectorAll('.je-mtp-card'), (card) => card.outerHTML).join('\n'))
      .replace(/ id="je-tag-more-\d+"| aria-describedby="je-tag-more-\d+"| data-je-owner="\d+"| style=""/g, '');
    /**
     * Apply settings, redraw the preview and take it through `views`, [look, width] pairs, `read(view, drawn)` in each.
     * The preview draws the first itself (`drawn`), and every look if `redraw`. Else another look (size, density)
     * presents its cards again, as the preview's own drawing ends with: the words around them then stay the drawn
     * look's. Another width of a look resizes the cards, as a panel that changes width does. In each, the fitting and
     * the whole-pixel pass have run: the DOM is the one the page comes to rest in.
     */
    window.show = async (settings, views, read, { hover = false, redraw = false } = {}) => {
      const preview = document.querySelector('#preview');
      for (const [i, [look, width]] of views.entries()) {
        preview.style.width = `${width}px`;
        if (!i || look !== views[i - 1][0]) {
          Object.assign(JE.currentSettings, settings, look);
          if (i && !redraw) window.jeTest.present();
          else {
            window.preview.refresh();
            await null;
          }
          if (hover) document.querySelector('.je-mtp-view [data-view="hover"]').click();
          await window.jeTest.settle({ snap: true });
        }
        // The cards' sizes are reported, as with the browser's next frame: a resized card is fitted now.
        window.jeTest.resized();
        JE.core.tagLayout.flushFit();
        JE.core.tagLayout.flushSnap();
        read(views[i], redraw || look === views[0][0]);
      }
    };
    window.readSlots = readSlots;
    window.nextWidth = nextWidth;
    window.readHtml = readHtml;
    /** The same nodes with the same attributes (whose order says only which was written first). */
    window.sameDom = (one, other) => {
      if (one === other) return true;
      const [a, b] = [one, other].map((html) => Object.assign(document.createElement('template'), { innerHTML: html }).content);
      return a.isEqualNode(b);
    };
  }, WRAPPING);
  // The first draw starts the whole-pixel pass's watch of the pixel grid: from here on every pass is run by the test.
  // (The cards' first sizes are reported too: the layout takes a card's first report for the size it has just been fitted at.)
  await page.evaluate(async () => {
    await window.jeTest.gridKnown();
    await window.jeTest.settle();
    window.jeTest.resized();
  });
}

const LAYOUTS = [['caption', null], ['bands', null], ['summary', 'hover'], ['minimal', 'hover'], ['corners', null]];
/**
 * The sizes, densities and widths every switch is thrown at. Of 74 faults planted in the fitting code 12 failed these
 * sweeps, each of them (in both engines) at one of these four of the eight combinations. JE_TAG_SWEEP=all runs all eight:
 * use it after a change to that code.
 */
const LOOKS = process.env.JE_TAG_SWEEP === 'all'
  ? ['default', 'larger'].flatMap((tagScale) => ['full', 'compact'].map((tagLabelDensity) => ({ look: { tagScale, tagLabelDensity }, widths: [262, 550] })))
  : [{ look: { tagScale: 'default', tagLabelDensity: 'full' }, widths: [262] }, { look: { tagScale: 'larger', tagLabelDensity: 'compact' }, widths: [262] },
    { look: { tagScale: 'larger', tagLabelDensity: 'full' }, widths: [262, 550] }];
for (const [layout, view] of LAYOUTS) test(`removing a group or a chip never hides more chips in ${layout}${view ? ' (hover reveal)' : ''}`, async ({ page }) => {
  await setup(page, layout);
  // The whole sweep in one page task: nothing but the test runs the page's passes between two redraws.
  const { failures, compared } = await page.evaluate(async ({ settings, switches, view, LOOKS }) => {
    const failures = [];
    let compared = 0;
    /**
     * Every look, from the nth on. A drawing starts in the look and at the width the one before ended in, as when one
     * switch is thrown; over the switches it is thrown in every look. A look comes to a width by being drawn at it one
     * time and by being resized to it another.
     */
    const show = (settings, n, read, options) => window.show(settings,
      LOOKS.map((_, i) => LOOKS[(n + i) % LOOKS.length]).flatMap(({ look, widths }, i) => (i % 2 ? widths : widths.toReversed()).map((width) => [look, width])),
      ([look, width], drawn) => read(`${width}px ${look.tagScale}/${look.tagLabelDensity}`, drawn), { hover: view === 'hover', ...options });
    const before = new Map();
    await show(settings, 0, (where) => before.set(where, { slots: window.readSlots(), cards: window.readHtml(false), whole: window.readHtml(true) }), { redraw: true });
    for (const [n, [name, key]] of Object.entries(switches).entries()) {
      await show({ ...settings, [key]: false }, n, (where) => {
        for (const slot of window.readSlots()) {
          const was = before.get(where).slots.find((s) => s.key === slot.key);
          if (!was) continue;
          compared++;
          const at = `${where} ${slot.key} without ${name}`;
          // The chips of the removed group or category no longer exist: compare the others.
          if (slot.hidden > was.hidden) failures.push(`${at}: ${slot.hidden} hidden, was ${was.hidden}`);
          // Fewer rows with chips still hidden: only when the next chip in order cannot take the freed row beside "+N".
          if (slot.hidden > 0 && slot.rows < was.rows) {
            const width = window.nextWidth(slot);
            if (!(width > slot.lastRowRoom + 0.01)) failures.push(`${at}: ${slot.rows} rows with chips hidden, was ${was.rows}, although the next chip (${width.toFixed(1)}px) fits the freed row (${slot.lastRowRoom.toFixed(1)}px beside +N)`);
          }
          const lost = was.ids.filter((id) => !slot.ids.includes(id) && !id.startsWith(`${name.split(':')[0]}:`));
          if (!name.includes(':') && lost.length) failures.push(`${at}: lost ${lost.join(', ')}`);
        }
      });
      await show(settings, n + 2, (where, drawn) => {
        const html = before.get(where)[drawn ? 'whole' : 'cards'], again = window.readHtml(drawn);
        if (window.sameDom(again, html)) return;
        let i = 0; while (i < again.length && again[i] === html[i]) i++;
        failures.push(`${where}: turning ${name} off and on again changed the preview at …${html.slice(Math.max(0, i - 120), i + 80)} ⇒ ${again.slice(i, i + 80)}`);
      });
    }
    return { failures, compared };
  }, { settings: { ...BASE, tagLayout: layout }, switches: { ...GROUPS, ...CHIPS }, view, LOOKS });
  expect(failures).toEqual([]);
  // (Corners has no wrapping slot unless a group is moved to a centre anchor: there the sweep is the restored DOM's.)
  if (layout !== 'corners') expect(compared).toBeGreaterThan(0);
});

test('a card whose caption groups are all switched off for its type keeps no empty caption strip', async ({ page }) => {
  await setup(page, 'caption');
  const off = { episodes: false };
  const scopes = Object.fromEntries(['quality', 'language', 'rating', 'ageRating', 'awards', 'logos', 'custom'].map((g) => [g, off]));
  const strips = (extra) => page.evaluate(async (settings) => {
    await window.show(settings, [[{}, 550]], () => null);
    return Object.fromEntries(['movie', 'series', 'episode'].map((sample) => {
      const strip = document.querySelector(`[data-sample="${sample}"] .je-tag-caption`);
      return [sample, strip ? Math.round(strip.getBoundingClientRect().height) : 0];
    }));
  }, { ...BASE, tagLayout: 'caption', ...extra });
  const before = await strips({});
  expect(before.episode).toBeGreaterThan(0);
  // Rating's own switches and everyone else's, all off for episodes.
  const after = await strips({ tagGroupScopes: scopes });
  expect(after).toEqual({ movie: before.movie, series: before.series, episode: 0 });
  expect(await strips({ tagGroupScopes: null })).toEqual(before);
});
