const { test, expect, loadScripts, finishTransitions } = require('./helpers/tag-page.cjs');
const fs = require('node:fs');
const path = require('node:path');
// Shared with the backend (native pixels) and frontend suites.
const fixture = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../fixtures/genre-styles.json'), 'utf8'));

/** `rgba(r, g, b, a)` as a browser reports a computed colour. */
const rgb = (css) => {
  const [r, g, b, a] = css.match(/[\d.]+/g).map(Number);
  return a === 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${a})`;
};

test.beforeEach(async ({ page }) => {
  await page.setContent('<div id="cards"></div>');
  await page.evaluate(() => {
    window.JellyfinEnhanced = {
      currentSettings: { genreTagsEnabled: true }, pluginConfig: {}, t: key => key,
      tagPipeline: { registerRenderer(name, renderer) { this[name] = renderer; }, clearProcessed() {}, scheduleScan() {} }
    };
  });
  await loadScripts(page, ['core/ui-kit.js', 'core/tag-renderer-base.js', 'tags/tag-styles.js', 'tags/genretags.js']);
  await page.evaluate((genres) => {
    const JE = window.JellyfinEnhanced;
    JE.initializeGenreTags();
    JE.tagPipeline.genre.injectCss();
    genres.forEach((genre, i) => {
      document.getElementById('cards').insertAdjacentHTML('beforeend', `<div class="card" style="width:180px;height:270px"><div class="cardScalable"><div class="je-tag-host" id="c${i}"></div></div></div>`);
      JE.tagPipeline.genre.renderFromServerCache(document.getElementById(`c${i}`), { Genres: [genre] });
    });
  }, fixture.cases.map(c => c.genre));
});

/** What every case's chip draws, read at once: thousands of single reads would each be a round trip to the browser. */
async function drawnChips(page) {
  await finishTransitions(page);
  return page.evaluate((count) => Array.from({ length: count }, (_, i) => {
    const chips = document.querySelectorAll(`#c${i} .genre-tag`);
    const chip = chips[0], icon = chip.querySelector('.je-msym-outlined'), name = chip.querySelector('.genre-text');
    const s = getComputedStyle(chip), n = getComputedStyle(name);
    return { chips: chips.length, label: chip.dataset.jeGenre, icon: icon.textContent.replace(/\s+/g, ' ').trim(), background: s.backgroundColor, border: s.borderTopColor, text: s.color,
      nameBackground: n.backgroundColor, nameText: n.color };
  }), fixture.cases.length);
}

test('each genre chip draws the colours native posters resolve for its label', async ({ page }) => {
  await page.evaluate((web) => {
    const JE = window.JellyfinEnhanced;
    JE.core.ui.injectCss('je-tag-style-overrides', JE.tagStyles.buildCss({ genre: web }));
  }, fixture.web);
  const drawn = await drawnChips(page);
  for (const [i, c] of fixture.cases.entries()) {
    expect(drawn[i], c.genre).toMatchObject({ chips: 1, label: c.label, icon: c.icon, background: rgb(c.drawn.background), border: rgb(c.drawn.border), text: rgb(c.drawn.text) });
  }
  // The name that floats out on hover takes the chip's colours when its genre has colours of its own.
  const horror = fixture.cases.findIndex(c => c.label === 'horror');
  expect(drawn[horror].nameBackground).toBe(rgb(fixture.cases[horror].drawn.background));
  expect(drawn[horror].nameText).toBe(rgb(fixture.cases[horror].drawn.text));
  // Science fiction has none: the every-genre border only, and its name as it always was.
  const scifi = drawn[fixture.cases.findIndex(c => c.label === 'science fiction')];
  expect(scifi.nameBackground).toBe('rgba(10, 10, 10, 0.85)');
  expect(scifi.nameText).toBe('rgb(224, 224, 224)');
});

test('whole-group genre colours and presets colour every chip but leave the names as they were', async ({ page }) => {
  for (const entry of fixture.legacy.filter(e => e.preset !== 'poster')) {
    // The chip colour as the browser rounds it (0.161 alpha reads back as 0.16).
    const background = await page.evaluate(({ preset, genre }) => {
      const JE = window.JellyfinEnhanced;
      JE.core.ui.injectCss('je-tag-style-overrides', JE.tagStyles.buildCss({ preset, genre }));
      const probe = document.createElement('i');
      probe.style.backgroundColor = genre['*'].background;
      document.body.appendChild(probe);
      const drawn = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return drawn;
    }, entry);
    for (const [i, chip] of (await drawnChips(page)).entries()) {
      expect(chip, `${entry.name}, ${fixture.cases[i].genre}`).toMatchObject({ chips: 1, background, nameText: 'rgb(224, 224, 224)', nameBackground: 'rgba(10, 10, 10, 0.85)' });
    }
  }
});

test('without Tag Styles the genre chips keep their built-in colours', async ({ page }) => {
  for (const [i, chip] of (await drawnChips(page)).entries()) {
    expect(chip, fixture.cases[i].genre).toMatchObject({ chips: 1, background: rgb(fixture.builtin.background), text: rgb(fixture.builtin.text), nameText: 'rgb(224, 224, 224)', nameBackground: 'rgba(10, 10, 10, 0.85)' });
  }
});

test('the hover reveal writes the name inline in the chip colour without its own background', async ({ page }) => {
  await page.evaluate((web) => {
    const JE = window.JellyfinEnhanced;
    JE.core.ui.injectCss('je-tag-style-overrides', JE.tagStyles.buildCss({ genre: web }));
    // A reveal slot as the layout controller builds it: a copy of the genre group.
    const master = document.querySelector('#c0 .genre-overlay-container');
    const slot = document.createElement('div');
    slot.className = 'je-tag-slot';
    slot.dataset.jeSlot = 'hover';
    slot.id = 'reveal';
    slot.appendChild(master.cloneNode(true));
    document.querySelector('#c0').appendChild(slot);
    JE.core.ui.injectCss('reveal-test', '.je-tag-slot[data-je-slot="hover"] .genre-tag .genre-text { position: static; opacity: 1; background: none; }');
  }, fixture.web);
  const name = page.locator('#reveal .genre-text');
  await expect(name).toHaveCSS('color', rgb(fixture.cases[0].drawn.text));
  await expect(name).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
});

// The icons are words that a font draws as pictures. Until it is there, and for good when it cannot be fetched, the words
// lay across the posters ("theater_comedy"), and pushed what stands beside an icon away.
test('an icon whose font is not there keeps to its own square', async ({ page }) => {
  await page.evaluate(() => { window.JellyfinEnhanced.cdn = { font: file => `about:invalid#${file}` }; });
  await loadScripts(page, ['enhanced/ui-styles.js']);
  const wide = await page.evaluate(() => {
    window.JellyfinEnhanced.injectGlobalStyles();
    const square = icon => Math.abs(icon.getBoundingClientRect().width - parseFloat(getComputedStyle(icon).fontSize)) < 0.5 && getComputedStyle(icon).overflowX === 'clip';
    const wrong = [...document.querySelectorAll('.genre-tag .je-msym-outlined')].filter(icon => !square(icon)).map(icon => icon.textContent);
    // The other icons of that font, in the element each of them is.
    for (const name of ['je-msym-rounded', 'je-userreview-icon', 'je-release-date-icon', 'custom-tag-icon', 'je-mth-chip-glyph']) {
      const chip = document.body.appendChild(Object.assign(document.createElement('div'), { style: 'display: flex' }));
      const icon = chip.appendChild(Object.assign(document.createElement('span'), { className: name, textContent: 'person_heart' }));
      if (!square(icon)) wrong.push(name);
    }
    return wrong;
  });
  expect(wide).toEqual([]);
});

// A browser reads a stylesheet anew when a width in it is crossed. With the fonts in it they were new ones, too, and all of the page was laid out again.
test('turning a phone leaves the icon fonts the ones they were', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.evaluate(() => { window.JellyfinEnhanced.cdn = { font: file => `about:invalid#${file}` }; });
  await loadScripts(page, ['enhanced/ui-styles.js']);
  const fonts = () => page.evaluate(() => {
    const before = window.fontsBefore, now = window.fontsBefore = [...document.fonts].filter(face => face.family.includes('Material Symbols'));
    return { count: now.length, same: now.every((face, i) => face === before?.[i]) };
  });
  await page.evaluate(() => window.JellyfinEnhanced.injectGlobalStyles());
  expect((await fonts()).count).toBe(4);
  await page.setViewportSize({ width: 915, height: 412 });
  expect(await fonts()).toEqual({ count: 4, same: true });
  await page.setViewportSize({ width: 412, height: 915 });
  expect(await fonts()).toEqual({ count: 4, same: true });
});
