const { test, expect, loadScripts, VIRTUAL_TIME } = require('./helpers/tag-page.cjs');
const path = require('node:path');
const root = path.resolve(__dirname, '../../Jellyfin.Plugin.JellyfinEnhanced/js');

// The seven group containers used to have layout and style containment, which makes Chromium paint a box
// from a whole pixel. They no longer have it: the layout controller moves each container by the fraction
// of a pixel it is off instead (core/tag-layout.js flushSnap). These cases prove, in a real browser, that
// a card then paints exactly the pixels it painted with contained containers, on cards that sit between
// pixels the way Jellyfin's do.

const CONTAINED = ':is(.genre-overlay-container,.quality-overlay-container,.language-overlay-container,.rating-overlay-container,.age-rating-overlay-container,.status-overlay-container,.logo-overlay-container)';
const ID = n => String(n).repeat(32);
const card = n => `<div class="card" data-id="${ID(n)}" data-type="Movie"><div class="cardBox"><div class="cardScalable"><div class="cardImageContainer"></div><div class="je-tag-host"></div></div></div></div>`;

/**
 * Three cards at fractional offsets, as in a row of Jellyfin's, with the real renderers and layout controller.
 * (The row is not a compositor layer of its own here, as Jellyfin's sliding rows are. In one that sits between
 * pixels the browser may raster contained containers apart from the rest and resample each on its own, which
 * changes pixels where translucent things overlap, whatever the containers' positions: that is the
 * compositor's doing, and not what this pins.)
 */
async function open(page, settings, css = '', sized = true, standards = false, flow = true) {
  if (sized) await page.setViewportSize({ width: 900, height: 420 });
  // (`standards`: with a doctype, as Jellyfin's pages have. Without one :hover does not match here. `flow`: as in settled().)
  await page.setContent(`${standards ? '<!doctype html>' : ''}<style>
    body { margin: 0; background: #223; font-family: sans-serif }
    .row { position: absolute; left: 20.796875px; top: 10.640625px; white-space: nowrap }
    .card { display: inline-block; width: 181.34375px; margin-right: 17.84375px; contain: content }
    .cardBox { container-type: inline-size }
    .cardScalable { position: relative; contain: layout style; height: 272.015625px }
    /* Square artwork. (Where a chip's shadow reaches an anti-aliased rounded corner of the artwork, Chromium
       rasters those few pixels differently from one run to the next, however the containers are placed.) */
    .cardImageContainer { position: absolute; inset: 0; background: linear-gradient(135deg, #a63, #36a 60%, #3a6) }
    .je-tag-host { position: absolute !important; inset: 0; pointer-events: none }
    /* The icon font is not on this page: without it a genre icon is a long word that runs out of its circle and across the card's edge. */
    .je-msym-outlined { font-size: 0 !important }
    .status-tag { display: inline-flex; padding: 2.3px 7.3px; border-radius: 999px; background: rgba(0, 0, 0, .55); color: #fff; font-size: 11.3px; line-height: 1.3 }
    .custom-tag { display: inline-flex; padding: 2px 6.6px; border-radius: 4px; background: rgba(30, 60, 90, .8); color: #fff; font-size: 10.7px }
    ${css}
    </style><div class="row">${[1, 2, 3].map(card).join('')}</div>`);
  await page.evaluate(VIRTUAL_TIME);
  await page.evaluate((settings) => {
    window.JellyfinEnhanced = {
      currentSettings: { qualityTagsEnabled: true, genreTagsEnabled: true, ratingTagsEnabled: true, ageRatingTagsEnabled: true, qualityTagsPreferredAudioLanguage: 'none', tagLayoutSettingsVersion: 1, ...settings },
      pluginConfig: { TagCacheServerMode: true }, t: k => k,
      cdn: { flagSvg: () => 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E' },
      session: { getUserId: () => 'a', getServerId: () => 's', getEpoch: () => 0, isCurrent: () => true, onUserChange() {} },
      _cacheManager: { register() {}, markDirty() {} },
      tagPipeline: { renderers: {}, registerRenderer(name, renderer) { this.renderers[name] = renderer; }, getRenderer(name) { return this.renderers[name]; }, clearProcessed() {}, scheduleScan() {},
        peekReviewRatings: () => null, getReviewRatingsRequestedAt: () => 1, getReviewRatings: async () => null, onReviewRatingsChanged() {} },
    };
  }, settings);
  await loadScripts(page, ['core/ui-kit.js', 'core/media-language.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'tags/tag-layout-styles.js', 'tags/rating-sources.js',
    'tags/qualitytags.js', 'tags/genretags.js', 'tags/ratingtags.js', 'tags/ageratingtags.js']);
  await page.evaluate(() => {
    const JE = JellyfinEnhanced;
    JE.initializeQualityTags(); JE.initializeGenreTags(); JE.initializeRatingTags(); JE.initializeAgeRatingTags();
    for (const renderer of Object.values(JE.tagPipeline.renderers)) renderer.injectCss?.();
    /** Draw every card's tags: what the tag renderers make, a status badge and a custom tag (which never was contained). */
    window.draw = () => {
      document.querySelectorAll('.je-tag-host').forEach((host, i) => {
        const id = host.closest('.card').dataset.id;
        const entry = { Type: 'Movie', TmdbId: '42', Genres: ['Drama', 'Crime'].slice(0, 1 + (i % 2)), CommunityRating: 7.4 + i / 10, CriticRating: 88 + i, OfficialRating: ['PG-13', 'R', 'TV-MA'][i], AudioLanguages: ['en'],
          StreamData: { Streams: [{ Type: 'Video', Codec: 'hevc', Height: 2160, DisplayTitle: '4K HEVC' }], Sources: [{ Path: 'Movie (2020).mkv', Name: 'Movie (2020)' }], ItemName: 'Movie', ItemPath: 'Movie (2020).mkv' } };
        for (const renderer of Object.values(JE.tagPipeline.renderers)) if (renderer.isEnabled() && renderer.renderFromServerCache) renderer.renderFromServerCache(host, entry, id);
        const make = (cls, chip, text) => { const el = document.createElement('div'); el.className = cls; el.innerHTML = `<div class="${chip}">${text}</div>`; return el; };
        JE.core.tagLayout.commitGroup(host, 'status', make('status-overlay-container', 'status-tag', ['New Season', 'Ended', 'Returning'][i]));
        JE.core.tagLayout.commitGroup(host, 'custom', make('custom-overlay-container', 'custom-tag', 'Director\'s cut'.slice(0, 8 + i * 3)));
      });
    };
    window.draw();
  });
  await settled(page, flow);
}

/**
 * Every pass has run: the fit, the resting layout (idle) and the whole-pixel pass, and the frames after them are painted.
 * `flow`: every card rests in flow (the default), or none does (the page's CSS makes something on the cards a layer).
 */
async function settled(page, flow = true) {
  const state = await page.evaluate(async () => {
    await window.jeTest.rest();
    const L = JellyfinEnhanced.core.tagLayout;
    return { cards: document.querySelectorAll('.je-tag-host').length, resting: document.querySelectorAll('.je-tag-host[data-je-flow]').length, snap: L.snapStats().waiting, idle: L.idleStats().waiting };
  });
  expect(state).toEqual({ cards: 3, resting: flow ? 3 : 0, snap: 0, idle: 0 });
}

/** How far each contained container's corner is from a whole pixel of its image box's grid, for those that are off. */
const offGrid = page => page.evaluate((contained) => {
  const scale = JellyfinEnhanced.core.tagLayout.snapStats().scale || 1;
  const out = [];
  for (const el of document.querySelectorAll(`.je-tag-host > .je-tag-slot > ${contained}`)) {
    const r = el.getBoundingClientRect(), o = el.closest('.cardScalable').getBoundingClientRect();
    if (!(r.width > 0)) continue;
    const off = Math.max(...[r.left - o.left, r.top - o.top].map(v => Math.abs(v * scale - Math.round(v * scale))));
    out.push({ group: el.dataset.jeGroup, slot: el.parentElement.dataset.jeSlot, off: +off.toFixed(4) });
  }
  return out;
}, CONTAINED);

const shot = page => page.screenshot({ clip: { x: 0, y: 0, width: 640, height: 300 }, animations: 'disabled', caret: 'hide' });

/** The two pictures are the same, byte for byte (attached when they are not). */
async function samePixels(info, now, was) {
  if (!now.equals(was)) {
    await info.attach('now.png', { body: now, contentType: 'image/png' });
    await info.attach('contained.png', { body: was, contentType: 'image/png' });
  }
  expect(now.equals(was), 'the same pixels as with contained containers').toBe(true);
}

/** The card as it was painted before: every container contained, none nudged. */
// (The sheet goes in before the cards are drawn again, so the layout controller asks the page's CSS with it, as it does
// for a sheet that arrives before a card is placed. Contained containers are layers of the page's making, which keep
// the cards positioned: positioned and in flow paint the same pixels, and the sheet's arrival is always seen. Added
// after the draw, whether the cards were asked again before the screenshot depended on timing, and under load they
// were, so waiting for flow could not end.)
async function contained(page, on) {
  await page.evaluate(([on, rule]) => {
    document.getElementById('was')?.remove();
    if (on) { const style = document.createElement('style'); style.id = 'was'; style.textContent = rule; document.head.appendChild(style); }
    const L = JellyfinEnhanced.core.tagLayout; L.wholePixels = false; L.refreshPresentation(); window.draw();
  }, [on, `.je-tag-host ${CONTAINED} { contain: layout style }`]);
  await settled(page, !on);
}

for (const [name, settings] of [['Corners', {}], ['Corners, Tight edge and larger tags', { tagEdgeSpacing: 'tight', tagScale: 'larger', tagGap: 'roomy' }], ['Bands', { tagLayout: 'bands' }], ['Caption', { tagLayout: 'caption' }]]) {
  test(`${name}: a card paints the pixels it painted when its group containers were contained`, async ({ page, browserName }, info) => {
    await open(page, settings);
    const chromium = browserName === 'chromium';
    const before = await offGrid(page);
    expect(before.length).toBeGreaterThan(0);
    const nudged = await page.evaluate(() => [...document.querySelectorAll('.je-tag-host [data-je-group]')].filter(el => el.style.getPropertyValue('--je-snap-x') || el.style.getPropertyValue('--je-snap-y')).length);
    if (chromium) {
      // Chromium's family: every container that was contained lies on whole pixels of its image box's grid.
      expect(before.filter(c => c.off > 0.001)).toEqual([]);
      expect(nudged).toBeGreaterThan(0);
    } else {
      // Firefox paints a contained box where it paints a plain one: nothing is moved.
      expect(nudged).toBe(0);
    }
    const now = await shot(page);
    await contained(page, true);
    if (chromium) expect((await offGrid(page)).filter(c => c.off > 0.001).length, 'the cards do sit between pixels').toBeGreaterThan(0);
    const was = await shot(page);
    await samePixels(info, now, was);
    // And the nudge is what makes it so: neither contained nor nudged, Chromium paints the chips a fraction of a pixel off
    // (seen on the corner stacks, which are aligned to the right and bottom edges of a card of fractional size).
    if (chromium && info.project.name === 'chromium' && name.startsWith('Corners')) {
      await contained(page, false);
      expect((await shot(page)).equals(was)).toBe(false);
    }
  });
}

// The pixel grid a card's containers are snapped to starts at the nearest box that starts one (Jellyfin's image
// box does). Where a theme takes that box's containment away, the grid starts further up, and a box in between
// that is moved by a fraction of a pixel moves the grid with it: by `transform`, or by `translate`, which is not
// part of the computed transform. A `scale` or `rotate` that changes nothing starts no grid of its own.
// (At one device pixel to a CSS pixel only. Under an emulated ratio a box moved by a fraction is rastered through
// one more transform when it is contained, and a handful of anti-aliased pixels in a million come out a level
// apart wherever a plain box is put: 9 here with the nudge, 44,000 without it.)
for (const [name, css] of [
  ['transform: translate()', '.cardBox { transform: translate(0.296875px, 0.703125px) }'],
  ['translate', '.cardBox { translate: 0.296875px 0.703125px }'],
  ['translate and transform together', '.cardBox { translate: 0.296875px 0.203125px; transform: translateY(0.5px) }'],
  ['scale: 1', '.cardBox { scale: 1 }'],
  ['rotate: 0deg', '.cardBox { rotate: 0deg }'],
]) {
  test(`a card whose pixel grid starts above a box moved by ${name} paints the pixels it painted contained`, async ({ page }, info) => {
    test.skip(info.project.name !== 'chromium', 'pixel for pixel at a device scale of 1; nothing is nudged outside Chromium\'s family');
    // (The moved box itself sits a fraction of a pixel into the card, so a grid started at it is not the card's.)
    await open(page, {}, `.cardScalable { contain: none } .cardBox { margin: 0.390625px 0 0 0.296875px } ${css}`);
    const now = await shot(page);
    await contained(page, true);
    const was = await shot(page);
    await samePixels(info, now, was);
    await contained(page, false);
    expect((await shot(page)).equals(was), 'and the nudge is what makes it so').toBe(false);
  });
}

// A screen of more than one device pixel to a CSS pixel (and a zoomed page) lays out and snaps in device pixels:
// the grid is finer than a CSS pixel, and a nudge is a fraction of a device pixel. A device scale the test
// runner emulates does not do that (it snaps in CSS pixels, which the mobile project covers), so these launch a
// browser with real ones (scaledPage in helpers/tag-page.cjs).
function paintsAtScale(scale, name, settings) {
  test(`${name} at a real device scale of ${scale}: containers lie on whole device pixels and paint what they painted contained`, async ({ scaledPage }, info) => {
    test.setTimeout(120000); // (A hang guard, as the shared page has.)
    test.skip(info.project.name !== 'chromium', 'one browser of Chromium\'s family is enough');
    const page = await scaledPage(scale, 1200, 900);
    await open(page, settings, '', false);
    // Every card was measured, the second time as well (checked in flow, once the size observer had reported its
    // box): on a dense screen a reported size and a measured box differ in the last digits, and that is no scale.
    const { stats, nudges } = await page.evaluate(() => ({ stats: JellyfinEnhanced.core.tagLayout.snapStats(),
      nudges: [...document.querySelectorAll('.je-tag-host [data-je-group]')].flatMap(el => ['--je-snap-x', '--je-snap-y'].map(name => parseFloat(el.style.getPropertyValue(name)) || 0)).filter(Boolean) }));
    expect(stats.scale).toBe(scale);
    expect([stats.deferred, stats.cards >= 6]).toEqual([0, true]);
    expect(nudges.length).toBeGreaterThan(0);
    // Each is a whole number of layout units (64ths of a device pixel), and at most half a device pixel.
    for (const value of nudges) {
      expect(Math.abs(value * scale * 64 - Math.round(value * scale * 64))).toBeLessThan(1e-6);
      expect(Math.abs(value * scale)).toBeLessThanOrEqual(0.5);
    }
    expect((await offGrid(page)).filter(c => c.off > 0.001)).toEqual([]);
    const now = await shot(page);
    await contained(page, true);
    expect((await offGrid(page)).filter(c => c.off > 0.001).length, 'the cards do sit between device pixels').toBeGreaterThan(0);
    const was = await shot(page);
    await samePixels(info, now, was);
    await page.context().close();
  });
}

// A theme that zooms the card under the pointer: distances read from a scaled card are not the layout's, so it
// is measured when that is over. Not while the pointer moves about the card, and not on the card's way back,
// when it is a hair larger than its own size and reads as not scaled.
test('a card a theme zooms under the pointer is left alone while the pointer is about it, and is on its pixels once it is back', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium', 'a pointer over a desktop page; nothing is nudged outside Chromium\'s family');
  // (The way back is drawn out here: the card is within a tenth of a pixel of its size after 50 ms and stays there
  // for most of a second, which is when a card that only waited for the pointer to leave would be measured. So
  // close, it does not read as scaled.)
  await open(page, {}, `.card:hover .cardBox { transform: scale(1.06) }
    .cardBox { transition: transform 1s linear(0, 0.99 5%, 0.992 95%, 1) }
    .probe { position: absolute; top: 45%; width: 26px; height: 26px; padding: 0; border: 0; opacity: 0; pointer-events: auto }`, true, true);
  await page.evaluate(() => {
    document.querySelectorAll('.cardScalable').forEach((box) => { for (let i = 0; i < 3; i++) { const button = document.createElement('button'); button.className = 'probe'; button.style.left = `${24 + i * 46}px`; box.appendChild(button); } });
  });
  await settled(page);
  const { centres, transitions } = await page.evaluate(() => {
    window.first = () => document.querySelector('.card');
    /** The card's zoom, held where the test wants it: the browser's own transition, running, with its end in the test's hands. */
    window.zoom = () => {
      const [transition, ...rest] = window.first().getAnimations({ subtree: true }).filter(a => a.transitionProperty === 'transform');
      if (!transition || rest.length) throw new Error('the card has one zoom under way');
      transition.updatePlaybackRate(1e-9);
      return transition;
    };
    window.redraw = (text) => {
      const el = document.createElement('div'); el.className = 'status-overlay-container'; el.innerHTML = `<div class="status-tag">${text}</div>`;
      JellyfinEnhanced.core.tagLayout.commitGroup(document.querySelector('.je-tag-host'), 'status', el);
    };
    const middle = (el) => { const box = el.getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2]; };
    return { centres: [...window.first().querySelectorAll('.probe')].map(middle), transitions: window.first().getAnimations({ subtree: true }).length };
  });
  expect(transitions).toBe(0);
  const first = () => offGrid(page).then(list => list.slice(0, 5).filter(c => c.off > 0.001));
  /** The pointer comes onto the card, the card grows to its hover size, and a tag is drawn again on it: it cannot be measured now. */
  const zoomIn = async (text) => {
    await page.mouse.move(...centres[0]);
    return page.evaluate(async (text) => {
      await window.jeTest.frame();
      window.zoom().finish();
      await window.jeTest.rest();
      window.redraw(text);
      await window.jeTest.rest();
      const { width } = window.first().querySelector('.cardBox').getBoundingClientRect();
      return { ...JellyfinEnhanced.core.tagLayout.snapStats(), grown: width / window.first().getBoundingClientRect().width };
    }, text);
  };
  /** The pointer leaves; the card is held most of the way back (a hair larger than its own size), then let go. */
  const zoomOut = async () => {
    await page.mouse.move(820, 380);
    return page.evaluate(async () => {
      await window.jeTest.frame();
      const zoom = window.zoom();
      zoom.currentTime = 500;
      await window.jeTest.rest();
      const { width } = window.first().querySelector('.cardBox').getBoundingClientRect();
      const back = { cards: JellyfinEnhanced.core.tagLayout.snapStats().cards, larger: width / window.first().getBoundingClientRect().width - 1 };
      zoom.finish();
      await window.jeTest.rest();
      return { back, ...JellyfinEnhanced.core.tagLayout.snapStats() };
    });
  };
  const zoomed = await zoomIn('Ended');
  expect(zoomed.grown, 'the card has grown').toBeCloseTo(1.06, 3);
  expect(zoomed.deferred, 'the zoomed card waits').toBeGreaterThan(0);
  // The pointer leaves at once: the card is measured when it is back at its size, not on its way there.
  const left = await zoomOut();
  expect(left.back.larger, 'on its way back the card is a hair larger than its size').toBeGreaterThan(0);
  expect(left.back.larger).toBeLessThan(0.001);
  expect(left.back.cards, 'no card measured on the way back').toBe(zoomed.cards);
  expect(left.cards, 'measured once it is back').toBeGreaterThan(zoomed.cards);
  await settled(page);
  expect(await first(), 'every container of the card on its pixel once it is back').toEqual([]);
  // Again, and this time the pointer goes from button to button on the card first.
  const waiting = await zoomIn('Returning');
  const targets = await page.evaluate(() => {
    window.entered = 0;
    for (const probe of window.first().querySelectorAll('.probe')) probe.addEventListener('pointerenter', () => { window.entered++; });
    return [...window.first().querySelectorAll('.probe')].map((el) => { const box = el.getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2]; });
  });
  for (let i = 1; i <= 24; i++) {
    await page.mouse.move(...targets[i % 3], { steps: 2 });
    // (What a move had asked for would run now.)
    if (i % 6 === 0) await page.evaluate(() => window.jeTest.rest());
  }
  const about = await page.evaluate(() => ({ ...JellyfinEnhanced.core.tagLayout.snapStats(), entered: window.entered }));
  expect(about.entered, 'the pointer went from button to button').toBeGreaterThanOrEqual(24);
  expect([about.passes, about.deferred], 'nothing measured while the pointer was about the card').toEqual([waiting.passes, waiting.deferred]);
  const gone = await zoomOut();
  expect(gone.back.cards, 'nor on its way back').toBe(about.cards);
  await settled(page);
  expect(gone.passes).toBeGreaterThan(about.passes);
  expect((await offGrid(page)).filter(c => c.off > 0.001), 'every container on its pixel once the card is back').toEqual([]);
});

// Bands' top band wraps whole groups. A group pushed from its right is that much narrower when the browser
// breaks the band into lines, so a nudge could pull a group that only just wrapped back up onto the line
// above: the band would change height, the nudge would come off, the group would go down again, and so on.

/** A page of Bands cards of given widths, with the real layout controller and stylesheet; each top band holds `groups`. */
async function bandsPage(page, groups, { rtl = false, slot = 'top', css = '' } = {}) {
  await page.setContent(`<!doctype html><html${rtl ? ' dir="rtl"' : ''}><style>${css}
    body { margin: 0; background: #223; font-family: sans-serif }
    #cards { position: absolute; left: 10.3px; top: 10.7px; width: 1150px }
    .card { display: inline-block; margin: 0 6.3px 6.3px 0; contain: content }
    .cardBox { container-type: inline-size }
    .cardScalable { position: relative; contain: layout style; height: 150px }
    .cardImageContainer { position: absolute; inset: 0; background: #456 }
    .je-tag-host { position: absolute !important; inset: 0; pointer-events: none }
    .status-tag, .plain-tag { display: inline-flex; padding: 2.3px 7.3px; border-radius: 999px; background: rgba(0, 0, 0, .55); color: #fff; font-size: 11.3px; line-height: 1.3; white-space: nowrap }
    </style><div id="cards"></div></html>`);
  await page.evaluate(VIRTUAL_TIME);
  await page.evaluate(([groups, slot]) => {
    window.JellyfinEnhanced = {
      currentSettings: { ageRatingTagsEnabled: true, tagLayoutSettingsVersion: 1, tagLayout: 'bands', tagLayouts: { bands: { groups: groups.map(group => ({ group, slot })) } } },
      pluginConfig: { TagCacheServerMode: true }, t: k => k,
      session: { getUserId: () => 'a', getServerId: () => 's', getEpoch: () => 0, isCurrent: () => true, onUserChange() {} },
      _cacheManager: { register() {}, markDirty() {} },
      tagPipeline: { renderers: {}, registerRenderer(name, renderer) { this.renderers[name] = renderer; }, getRenderer(name) { return this.renderers[name]; }, clearProcessed() {}, scheduleScan() {} },
    };
  }, [groups, slot]);
  await loadScripts(page, ['core/ui-kit.js', 'core/media-language.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'tags/tag-layout-styles.js', 'tags/ageratingtags.js']);
  await page.evaluate(() => {
    const JE = JellyfinEnhanced;
    JE.initializeAgeRatingTags();
    for (const renderer of Object.values(JE.tagPipeline.renderers)) renderer.injectCss?.();
    const make = (cls, text) => { const el = document.createElement('div'); el.className = cls; el.innerHTML = `<div class="${cls.startsWith('status') ? 'status-tag' : 'plain-tag'}">${text}</div>`; return el; };
    /** One more group in a card's top band (a group the layout was told of). */
    window.addGroup = (host, group) => {
      if (group === 'status') JE.core.tagLayout.commitGroup(host, 'status', make('status-overlay-container', 'Returning Series'));
      else if (group === 'ageRating') { for (const renderer of Object.values(JE.tagPipeline.renderers)) if (renderer.isEnabled() && renderer.renderFromServerCache) renderer.renderFromServerCache(host, { Type: 'Series', OfficialRating: 'TV-MA' }, host.closest('.card').dataset.id); }
      else if (group === 'quality') JE.core.tagLayout.commitGroup(host, 'quality', make('quality-overlay-container', '4K DV'));
      else if (group === 'language') JE.core.tagLayout.commitGroup(host, 'language', make('language-overlay-container', 'EN FR'));
      else if (group === 'custom') JE.core.tagLayout.commitGroup(host, 'custom', make('custom-overlay-container', 'Cut'));
      else if (group === 'rating') {
        // Two ratings, the second with an icon drawn by a font (a word until the font has come).
        const el = make('rating-overlay-container', '8.1');
        el.insertAdjacentHTML('beforeend', '<div class="plain-tag"><span class="late-icon">favorite</span>9</div>');
        JE.core.tagLayout.commitGroup(host, 'rating', el);
      }
    };
    /** Cards of the given widths, each with the given groups in its top band (a custom group is one that never was contained). */
    window.cards = (widths, groups) => {
      const box = document.getElementById('cards');
      box.innerHTML = widths.map((w, i) => `<div class="card" style="width:${w}px" data-id="${String(i).padStart(32, '0')}" data-type="Series"><div class="cardBox"><div class="cardScalable"><div class="cardImageContainer"></div><div class="je-tag-host"></div></div></div></div>`).join('');
      box.querySelectorAll('.je-tag-host').forEach((host) => { for (const group of groups) window.addGroup(host, group); });
    };
    /** The line each item of each card's top band is on ("0011": two on the first line, two on the second). */
    window.lines = () => [...document.querySelectorAll('.je-tag-slot[data-je-slot="top"]')].map((slot) => {
      let line = 0, bottom = -1e9;
      return [...slot.children].map((item) => {
        const r = item.getBoundingClientRect();
        if (!(r.height > 0)) return '-';
        if (r.top >= bottom - 2) { if (bottom > -1e9) line++; bottom = r.bottom; } else bottom = Math.max(bottom, r.bottom);
        return String(line);
      }).join('');
    });
    /** How many cards have a contained container of their top band off its pixel, and how many have one moved across. */
    window.bands = () => {
      const scale = JE.core.tagLayout.snapStats().scale || 1;
      let off = 0, across = 0;
      for (const host of document.querySelectorAll('.je-tag-host')) {
        const o = host.closest('.cardScalable').getBoundingClientRect();
        const groups = [...host.querySelectorAll('.je-tag-slot[data-je-slot="top"] > [data-je-group]:not([data-je-group="custom"])')];
        if (groups.some((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && [r.left - o.left, r.top - o.top].some(v => Math.abs(v * scale - Math.round(v * scale)) > 0.001); })) off++;
        if (groups.some(el => el.style.getPropertyValue('--je-snap-x') || el.style.getPropertyValue('--je-band-left'))) across++;
      }
      return { off, across };
    };
  });
}

/**
 * Cards of the given widths drawn, fitted and left there: the bands as they are without a nudge. The whole-pixel pass
 * comes with the page's next frames (bandsRest), so one drawing shows a band's lines before it and after it.
 */
async function drawBare(page, widths, groups) {
  const { lines, moved } = await page.evaluate(([widths, groups]) => {
    window.cards(widths, groups);
    JellyfinEnhanced.core.tagLayout.flushFit();
    return { lines: window.lines(), moved: document.querySelectorAll('.je-tag-host :is([style*="--je-snap"], [style*="--je-band"])').length };
  }, [widths, groups]);
  expect(moved, 'nothing is nudged yet').toBe(0);
  return lines;
}

/** Every pass of a Bands page has run and the frames after them are painted. */
async function bandsRest(page) {
  expect(await page.evaluate(async () => {
    await window.jeTest.rest();
    const L = JellyfinEnhanced.core.tagLayout;
    return [!!document.querySelector('.je-tag-host'), L.snapStats().waiting, L.idleStats().waiting];
  })).toEqual([true, 0, 0]);
}

/**
 * Watch a settled Bands page: nothing is queued on it, and a new watch of the bands' sizes hears of nothing but their
 * first sizes. A band that changes size, or a pass that runs, is a page that has not come to rest.
 */
const bandsWatch = page => page.evaluate(async () => {
  const L = JellyfinEnhanced.core.tagLayout;
  const before = L.snapStats().passes;
  const queued = window.jeTest.pending();
  let changes = -document.querySelectorAll('.je-tag-slot[data-je-slot="top"]').length;
  const watch = new ResizeObserver((entries) => { changes += entries.length; });
  document.querySelectorAll('.je-tag-slot[data-je-slot="top"]').forEach(slot => watch.observe(slot));
  for (let i = 0; i < 6; i++) await window.jeTest.frame();
  await window.jeTest.rest();
  watch.disconnect();
  return { changes: changes + queued, passes: L.snapStats().passes - before, held: L.snapStats().held, lines: window.lines(), ...window.bands() };
});

test('Bands: a group that only just wraps onto the band\'s second line stays there, and the page comes to rest', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1200, height: 900 });
  const groups = ['status', 'ageRating'];
  await bandsPage(page, groups);
  // Without nudges first: the card width at which the age rating comes up beside the badge (chips scale with the
  // card, so it is found by laying cards out), then eighty cards from just under half a pixel short of it to a
  // quarter of a pixel past it, a hundredth of a pixel apart.
  await page.evaluate(() => { JellyfinEnhanced.core.tagLayout.wholePixels = false; });
  const coarse = Array.from({ length: 320 }, (_, k) => 140 + k * 0.25);
  await page.evaluate(([widths, groups]) => window.cards(widths, groups), [coarse, groups]);
  await bandsRest(page);
  const turn = coarse[(await page.evaluate(() => window.lines())).lastIndexOf('01')];
  expect(turn).toBeGreaterThan(141);
  expect(turn).toBeLessThan(219);
  const widths = Array.from({ length: 80 }, (_, k) => +(turn - 0.55 + k * 0.01).toFixed(3));
  await page.evaluate(() => { JellyfinEnhanced.core.tagLayout.wholePixels = true; });
  const bare = await drawBare(page, widths, groups);
  expect(bare.filter(l => l === '01').length, 'cards whose age rating only just wraps').toBeGreaterThan(40);
  expect(bare.filter(l => l === '00').length, 'and cards where it only just fits').toBeGreaterThan(0);
  // With whole pixels on, every band has the lines it had, and nothing keeps being measured.
  await bandsRest(page);
  const rest = await bandsWatch(page);
  expect(rest.lines).toEqual(bare);
  expect(rest.changes).toBe(0);
  expect(rest.passes).toBe(0);
  // No band had to be left alone because its margins had changed its lines: the check that keeps a group on its line did it.
  expect(rest.held).toBe(0);
  // And it is not done by leaving every band near the turn alone: the cards far enough from it that no margin
  // could bring the age rating up are moved across. (The rest keep their place: a band the group only just fits
  // has no room to give either.)
  if (browserName === 'chromium') expect(rest.across).toBeGreaterThan(8);
});

// The same over the whole range of widths, with more groups (so three and four lines, a line that holds a group
// that never was contained, a band's first group alone on its line), on dense screens and from right to left.
function linesAtScale(scale, groups, rtl) {
  test(`Bands with ${groups.length} groups at a device scale of ${scale}${rtl ? ', right to left' : ''}: no nudge moves a group to another line`, async ({ scaledPage }, info) => {
    test.setTimeout(120000); // (A hang guard, as the shared page has.)
    test.skip(info.project.name !== 'chromium', 'nothing is nudged outside Chromium\'s family; one browser of it is enough');
    const page = await scaledPage(scale, 1200, 900);
    await bandsPage(page, groups, { rtl });
    const widths = Array.from({ length: 640 }, (_, k) => +(128 + k * 0.1771).toFixed(4));
    const bare = await drawBare(page, widths, groups);
    expect(new Set(bare).size, 'bands of two, three and more lines').toBeGreaterThan(2);
    await bandsRest(page);
    // (The cards were measured a slice at a time, not all 640 in one go, and none was taken for scaled.)
    const stats = await page.evaluate(() => JellyfinEnhanced.core.tagLayout.snapStats());
    expect(stats.scale).toBe(scale);
    expect(stats.passes).toBeGreaterThan(8);
    expect(stats.deferred).toBe(0);
    const rest = await bandsWatch(page);
    expect(rest.lines).toEqual(bare);
    expect([rest.changes, rest.passes, rest.held]).toEqual([0, 0, 0]);
    // Bands with no room to spare on a line stay as they are across; the rest are on their pixels.
    expect(rest.off).toBeLessThan(widths.length / 5);
    expect(rest.across).toBeGreaterThan(widths.length / 2);
    await page.context().close();
  });
}

// One browser has a screen of each scale: these tests stay with one worker, one after another.
const FIVE = ['status', 'ageRating', 'quality', 'language', 'custom'];
test.describe(() => {
  test.describe.configure({ mode: 'default' });
  linesAtScale(1, FIVE, false);
  paintsAtScale(1.25, 'Corners', {});
  paintsAtScale(1.25, 'Bands', { tagLayout: 'bands' });
  linesAtScale(1.25, ['status', 'ageRating', 'quality', 'custom'], true);
  paintsAtScale(1.5, 'Bands', { tagLayout: 'bands' });
  paintsAtScale(1.5, 'Caption', { tagLayout: 'caption' });
  linesAtScale(1.5, FIVE, false);
  paintsAtScale(2, 'Corners, Tight edge and larger tags', { tagEdgeSpacing: 'tight', tagScale: 'larger' });
});

// A tag drawn a moment after a pass gives its band another line. That is no doing of the band's margins: the
// band is measured again like any band that changed, and ends on its pixels, as if it had been drawn whole.
test('Bands: a group drawn just after the cards were measured leaves no band off its pixels', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1200, height: 900 });
  const groups = ['status', 'ageRating', 'quality'];
  await bandsPage(page, groups);
  const widths = Array.from({ length: 40 }, (_, k) => +(150 + k * 0.53).toFixed(2));
  // Drawn whole: what every card should end as.
  await page.evaluate(([widths, groups]) => window.cards(widths, groups), [widths, groups]);
  await bandsRest(page);
  const whole = await page.evaluate(() => ({ lines: window.lines(), ...window.bands() }));
  // Drawn without the quality group, which comes a tenth of a second after the pass that measured the cards.
  const [before, after, nudged] = await page.evaluate(async ([widths, groups, nudges]) => {
    const L = JellyfinEnhanced.core.tagLayout;
    const before = L.snapStats().passes;
    window.cards(widths, groups);
    // Up to the pass that moves the first containers (where whole pixels are done), and a tenth of a second on: not to
    // the end of what the page has queued.
    const measured = () => L.snapStats().passes > before && !!document.querySelector('.je-tag-host [style*="--je-snap"]');
    await window.jeTest.rest({ until: () => nudges && measured() });
    await window.jeTest.advance(100);
    const state = [before, L.snapStats().passes, measured()];
    document.querySelectorAll('.je-tag-host').forEach(host => window.addGroup(host, 'quality'));
    return state;
  }, [widths, groups.slice(0, 2), browserName === 'chromium']);
  if (browserName === 'chromium') {
    expect(after).toBeGreaterThan(before);
    expect(nudged).toBe(true);
  }
  await bandsRest(page);
  const late = await bandsWatch(page);
  expect(late.lines).toEqual(whole.lines);
  expect(late.held).toBe(0);
  expect([late.off, late.across]).toEqual([whole.off, whole.across]);
  expect([late.changes, late.passes]).toEqual([0, 0]);
});

// An icon is a word until its font has come, several times as wide. Cards fitted before that hide chips there is
// room for behind a "+N"; when the font has arrived they are fitted again, and end as cards drawn with the font.
test('Bands: cards fitted before an icon font arrived are fitted again when it has', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 });
  let served = 0;
  let send;
  const sent = new Promise((r) => { send = r; });
  await page.route('**/late-icons.woff2', async (route) => {
    served++;
    await sent;
    await route.fulfill({ path: path.join(root, 'fonts/materialsymbolsoutlined.woff2'), contentType: 'font/woff2', headers: { 'access-control-allow-origin': '*' } });
  });
  const groups = ['quality', 'rating'];
  await bandsPage(page, groups, { slot: 'bottom', css: `
    @font-face { font-family: 'Late Icons'; src: url('http://fonts.test/late-icons.woff2') format('woff2'); font-display: block }
    .late-icon { font-family: 'Late Icons'; font-size: 13px; line-height: 1; margin-right: 2px }` });
  /** What each card shows in its bottom band: how many chips, and its "+N". */
  const shown = () => page.evaluate(() => [...document.querySelectorAll('.je-tag-slot[data-je-slot="bottom"]')].map((slot) => {
    const chips = [...slot.querySelectorAll(':scope > [data-je-group] > *')].filter(c => !c.classList.contains('je-tag-more') && c.getBoundingClientRect().width > 0 && getComputedStyle(c).visibility !== 'hidden');
    const more = slot.querySelector('.je-tag-more');
    return `${chips.length}${more && more.getBoundingClientRect().width > 0 ? more.textContent.trim() : ''}`;
  }));
  const widths = Array.from({ length: 60 }, (_, k) => 56 + k * 1.1);
  await page.evaluate(([widths, groups]) => window.cards(widths, groups), [widths, groups]);
  await bandsRest(page);
  // The font is still on its way: the icon is the word "favorite", and narrower cards hide the chip that holds it.
  expect(await page.evaluate(() => document.fonts.status)).toBe('loading');
  const early = await shown();
  const arrived = page.evaluate(() => new Promise((r) => { document.fonts.addEventListener('loadingdone', () => r(document.fonts.check('13px "Late Icons"')), { once: true }); }));
  send();
  expect(await arrived).toBe(true);
  await bandsRest(page);
  const late = await shown();
  // The same cards drawn now, with the font there.
  await page.evaluate(([widths, groups]) => window.cards(widths, groups), [widths, groups]);
  await bandsRest(page);
  const fresh = await shown();
  expect(served).toBe(1);
  expect(early.filter((state, i) => state !== fresh[i]).length, 'cards whose fit the word spoilt').toBeGreaterThan(3);
  expect(late).toEqual(fresh);
});

// Flush chips end at the card's own edge. On a card of fractional size a whole-pixel move left the chips at its right or
// bottom a pixel short of it, and a clip that ends between two pixels faded a chip's last one: a line of artwork showed.
for (const scale of [1, 1.5]) {
  test(`Flush chips cover the artwork up to the card's edge at any card size, at a device scale of ${scale}`, async ({ page: usual, scaledPage, isMobile }, info) => {
    test.skip(isMobile, 'the page is zoomed there: a pixel of the screenshot is no pixel of the layout');
    test.skip(scale !== 1 && info.project.name !== 'chromium', 'one browser of Chromium\'s family is enough');
    const page = scale === 1 ? usual : await scaledPage(scale, 1200, 900);
    const CHIPS = ':is(.quality-overlay-label, .rating-tag, .age-rating-tag, .status-tag, .custom-tag)';
    // Firefox draws a middle anchor, which a transform centres, from its own corner: on some cards its last pixel is short there.
    const middle = info.project.name === 'firefox' ? [] : [{ group: 'custom', slot: 'mr' }];
    // Black chips on white artwork, on a dark page: any light pixel across the edge a chip touches is artwork left open.
    await open(page, { tagLayout: 'corners', tagEdgeSpacing: 'flush',
      tagLayouts: { corners: { groups: [{ group: 'quality', slot: 'br' }, { group: 'rating', slot: 'tr' }, { group: 'ageRating', slot: 'bl' }, { group: 'status', slot: 'tl' }, ...middle] } } }, `
      .cardImageContainer { background: #fff !important }
      .je-tag-host :is(#over, ${CHIPS}) { background: #000 !important; color: #000 !important; box-shadow: none !important; text-shadow: none !important }
      .je-tag-host :is(#over, ${CHIPS}) * { visibility: hidden !important }`, scale === 1, false, false);
    const uncovered = [];
    let edges = 0;
    for (const [width, height] of [[181.34375, 272.015625], [177.5, 266.25], [184.21875, 276.328125], [190.59375, 285.890625], [169.8125, 254.71875], [186.6875, 280.03125], [173.28125, 259.921875], [195.4375, 293.15625]]) {
      await page.addStyleTag({ content: `.card { width: ${width}px !important } .cardScalable { height: ${height}px !important }` });
      await settled(page, false);
      const png = (await page.screenshot({ clip: { x: 0, y: 0, width: 680, height: 320 }, animations: 'disabled', caret: 'hide' })).toString('base64');
      const result = await page.evaluate(async ([png, chips]) => {
        const image = new Image();
        image.src = `data:image/png;base64,${png}`;
        await image.decode();
        const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
        const g = canvas.getContext('2d');
        g.drawImage(image, 0, 0);
        const density = image.width / 680;
        const at = (x, y) => Math.max(...g.getImageData(x, y, 1, 1).data.slice(0, 3));
        const out = [], count = { left: 0, top: 0, right: 0, bottom: 0 };
        for (const host of document.querySelectorAll('.je-tag-host')) {
          const h = host.getBoundingClientRect();
          for (const chip of host.querySelectorAll(chips)) {
            const r = chip.getBoundingClientRect();
            if (!(r.width > 0) || getComputedStyle(chip).visibility === 'hidden') continue;
            const x = Math.round((r.left + r.right) / 2 * density), y = Math.round((r.top + r.bottom) / 2 * density);
            for (const side of Object.keys(count)) {
              if (Math.abs(r[side] - h[side]) > 1) continue;
              count[side]++;
              const wall = Math.round(h[side] * density);
              const line = [-4, -3, -2, -1, 0, 1, 2, 3].map(d => (side === 'left' || side === 'right' ? at(wall + d, y) : at(x, wall + d)));
              if (Math.max(...line) > 55) out.push(`${chip.className} ${side} ${line}`);
            }
          }
        }
        return { out, count };
      }, [png, CHIPS]);
      expect(Math.min(...Object.values(result.count)), JSON.stringify(result.count)).toBeGreaterThanOrEqual(3);
      edges += Object.values(result.count).reduce((sum, n) => sum + n, 0);
      uncovered.push(...result.out.map(line => `${width}x${height}: ${line}`));
    }
    expect(edges).toBeGreaterThan(100);
    expect(uncovered).toEqual([]);
  });
}
