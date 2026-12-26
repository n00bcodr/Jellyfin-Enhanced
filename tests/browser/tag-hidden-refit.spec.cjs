const { test, expect, loadScripts, give, TOOLS, VIRTUAL_TIME } = require('./helpers/tag-page.cjs');

/**
 * Production Awards (ml) opposite production Status (mr) on a 12vw Corners
 * card (or `cards` of them, wrapping) inside a view Jellyfin can hide with
 * display:none and keep cached.
 */
async function setup(page, cards = 1) {
  await page.setViewportSize({ width: 1400, height: 800 });
  await page.setContent(`<meta name="viewport" content="width=device-width, initial-scale=1"><style>
    html { opacity:0 } body { margin:0 } #view.hide { display:none }
    #wrap { width:100% }
    .cardBox { container-type:inline-size; width:12vw }
    .cardScalable { position:relative; width:12vw; aspect-ratio:2/3 }
    .cardImageContainer { position:absolute; inset:0; border-radius:8px }
    .je-tag-host { position:absolute!important; inset:0 }
  </style><div id="view"><div id="wrap"${cards > 1 ? ' style="display:flex;flex-wrap:wrap"' : ''}>${'<div class="card" data-type="Movie"><div class="cardBox"><div class="cardScalable"><a class="cardImageContainer" href="#/details?id=0123456789abcdef0123456789abcdef"></a><div class="je-tag-host"></div></div><div class="cardText">Fixture</div></div></div>'.repeat(cards)}</div></div>`);
  await page.evaluate(TOOLS);
  await give(page, ['icons']);
  await page.evaluate(() => window.jeTest.icons());
  await page.evaluate(() => {
    let texts;
    const en = key => (texts ??= JSON.parse(window.jeSources.english))[key];
    window.JellyfinEnhanced = { pluginConfig:{}, currentSettings:{tagLayoutSettingsVersion:1,tagLayout:'corners',
      statusTagsEnabled:true,statusTagsShowJustAdded:true,statusTagsJustAddedDays:30,
      tagLayouts:{corners:{groups:[{group:'awards',slot:'ml'},{group:'status',slot:'mr'}]}}},
      t:key=>en(key) || key, tagPipeline:{registerRenderer(name, renderer){ this[name]=renderer; renderer.injectCss?.(); },clearProcessed(){},scheduleScan(){}} };
  });
  await loadScripts(page, ['english','core/ui-kit.js','core/dom-observer.js','core/tag-renderer-base.js','core/tag-layout.js','tags/tag-layout-styles.js',
    'tags/tag-styles.js','tags/status-vocabulary.js','tags/statustags.js','tags/awardstags.js']);
  await page.evaluate(async () => {
    const JE=JellyfinEnhanced;
    JE.initializeStatusTags(); JE.initializeAwardsTags(); JE.core.tagLayout.invalidateSettings();
    for (const h of document.querySelectorAll('.je-tag-host')) {
      JE.tagPipeline.awards.renderFromServerCache(h,{Awards:{CertifiedFresh:true}});
      JE.tagPipeline.status.renderFromServerCache(h,{Type:'Movie',DateCreated:new Date().toISOString()});
    }
  });
  await frames(page);
}

/** Let the page run a few frames (ResizeObserver callbacks, then the queued fitting pass). */
async function frames(page, n = 4) {
  await page.evaluate(n => new Promise(r => { const step = k => k ? requestAnimationFrame(() => step(k - 1)) : setTimeout(r, 0); step(n); }), n);
}

/**
 * Narrow every card from one width to another in half-pixel steps, as an animated or resizable container does: at each
 * step the size observer's report, then the fitting pass if that asked for one, as in a frame of its own.
 */
function narrow(page, from, to) {
  return page.evaluate(([from, to]) => {
    for (let width = from; width >= to; width -= 0.5) {
      for (const el of document.querySelectorAll('.cardBox, .cardScalable')) el.style.width = `${width}px`;
      window.jeTest.resized();
      JellyfinEnhanced.core.tagLayout.flushFit();
    }
  }, [from, to]);
}

/** Card width, the Awards budget and how far Awards overlaps the Status chip. */
function measure(page) {
  return page.evaluate(() => {
    const h=document.querySelector('.je-tag-host'),c=h.querySelector('.awards-tag'),a=c.parentElement;
    return {card:Math.round(h.getBoundingClientRect().width),budget:a.style.getPropertyValue('--je-chip-fit-width'),
      overlap:Math.round(c.getBoundingClientRect().right-h.querySelector('.status-tag').getBoundingClientRect().left)};
  });
}

/** What a fresh fit at the current size gives. */
async function fresh(page) {
  await page.evaluate(() => { const L=JellyfinEnhanced.core.tagLayout;L.refreshPresentation(document.querySelector('.je-tag-host'));L.flushFit(); });
  return measure(page);
}

test('a cached view shown again after a resize refits its cards', async ({ page }) => {
  await setup(page);
  const wide = await measure(page);
  expect(wide.card).toBe(168);
  expect(wide.overlap).toBeLessThan(0);
  await page.evaluate(() => document.getElementById('view').classList.add('hide'));
  await frames(page);
  await page.setViewportSize({ width: 700, height: 800 });
  await frames(page);
  await page.evaluate(() => document.getElementById('view').classList.remove('hide'));
  await frames(page);
  const shown = await measure(page);
  expect(shown.card).toBe(84);
  expect(shown.budget).not.toBe(wide.budget);
  expect(shown.overlap).toBeLessThan(0);
  expect(shown).toEqual(await fresh(page));
});

test('a card width change without a window resize refits the card, then settles', async ({ page }) => {
  await setup(page);
  const wide = await measure(page);
  await page.evaluate(() => { document.getElementById('wrap').style.width='50%';
    for (const el of document.querySelectorAll('.cardBox, .cardScalable')) el.style.width='6vw'; });
  await frames(page);
  const small = await measure(page);
  expect(small.card).toBe(84);
  expect(small.budget).not.toBe(wide.budget);
  expect(small.overlap).toBeLessThan(0);
  // The fit's own writes never re-trigger it: nothing is queued once it settled.
  const settled = await page.evaluate(async () => {
    const host=document.querySelector('.je-tag-host'),before=host.innerHTML;
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    return host.innerHTML===before;
  });
  expect(settled).toBe(true);
  expect(small).toEqual(await fresh(page));
});

test('many sub-pixel width changes add up to a refit', async ({ page }) => {
  await setup(page);
  const before = await measure(page);
  // An animated or resizable container: every step is under a pixel, with no window resize.
  await narrow(page, 167.5, 84);
  await frames(page);
  const after = await measure(page);
  expect(after.card).toBe(84);
  expect(after.budget).not.toBe(before.budget);
  expect(after.overlap).toBeLessThan(0);
  expect(after).toEqual(await fresh(page));
});

test('a cached view shown again at the width it was fitted for runs no fitting pass', async ({ page }) => {
  await setup(page, 300);
  // Count the fitting passes scheduled from here on (scheduleFit queues flushFit after the next paint).
  await page.evaluate(() => {
    const dom = JellyfinEnhanced.core.dom, schedule = dom.afterNextPaint;
    window.__passes = 0;
    dom.afterNextPaint = fn => { if (fn.name === 'flushFit') window.__passes++; return schedule(fn); };
  });
  const toggle = async hidden => { await page.evaluate(h => document.getElementById('view').classList.toggle('hide', h), hidden); await frames(page, 6); };
  await toggle(true);
  await toggle(false);
  expect(await page.evaluate(() => window.__passes)).toBe(0);
  // Shown again at another width (changed while hidden, no window resize): one pass for all the cards.
  const wide = await measure(page);
  await toggle(true);
  await page.evaluate(() => { for (const el of document.querySelectorAll('.cardBox, .cardScalable')) el.style.width = '84px'; });
  await toggle(false);
  expect(await page.evaluate(() => window.__passes)).toBe(1);
  const shown = await measure(page);
  expect(shown.card).toBe(84);
  expect(shown.budget).not.toBe(wide.budget);
  expect(shown.overlap).toBeLessThan(0);
});

for (const cards of [1, 300]) test(`card widths that change after the frame's observation but before the pass cost one pass, not two (${cards} card${cards > 1 ? 's' : ''})`, async ({ page }) => {
  await setup(page, cards);
  // A task queued before the fitting pass (a network answer adding a section, a scrollbar)
  // narrows every card after the frame delivered its observations.
  await page.evaluate(() => {
    const dom = JellyfinEnhanced.core.dom, schedule = dom.afterNextPaint;
    window.__passes = 0;
    dom.afterNextPaint = fn => schedule(fn.name !== 'flushFit' ? fn : () => {
      if (window.__arm) { window.__arm = false; for (const el of document.querySelectorAll('.cardBox, .cardScalable')) el.style.width = '150px'; }
      window.__passes++;
      return fn();
    });
    window.__arm = true;
    JellyfinEnhanced.core.tagLayout.refreshPresentation();
  });
  await frames(page, 8);
  expect(await page.evaluate(() => window.__passes)).toBe(1);
  const after = await measure(page);
  expect(after.card).toBe(150);
  expect(after.overlap).toBeLessThan(0);
  expect(after).toEqual(await fresh(page));
  if (cards > 1) return;
  // Later sub-pixel changes still add up from the width the pass measured.
  await narrow(page, 149.5, 84);
  await frames(page);
  const least = await measure(page);
  expect(least.card).toBe(84);
  expect(least.budget).not.toBe(after.budget);
  expect(least).toEqual(await fresh(page));
});

for (const hidden of [false, true]) test(`a height-only change refits a card whose shape is measured (${hidden ? 'while its view is hidden' : 'on screen'})`, async ({ page }) => {
  await setup(page);
  // A landscape look: the card (no Jellyfin shape class) is shaped by its rendered aspect.
  await page.evaluate(() => {
    const JE = JellyfinEnhanced;
    JE.currentSettings.tagShapeOverrides = { landscape: { layout: 'bands', density: 'compact' } };
    JE.core.tagLayout.invalidateSettings();
    JE.core.tagLayout.refreshPresentation();
  });
  await frames(page, 8);
  const state = () => page.evaluate(() => {
    const h = document.querySelector('.je-tag-host');
    return { w: h.clientWidth, h: h.clientHeight, shape: h.dataset.jeShape, layout: h.dataset.jeLayout };
  });
  expect(await state()).toEqual({ w: 168, h: 252, shape: 'portrait', layout: 'corners' });
  await page.evaluate(() => {
    const dom = JellyfinEnhanced.core.dom, schedule = dom.afterNextPaint;
    window.__passes = 0;
    dom.afterNextPaint = fn => { if (fn.name === 'flushFit') window.__passes++; return schedule(fn); };
  });
  if (hidden) { await page.evaluate(() => document.getElementById('view').classList.add('hide')); await frames(page, 6); }
  // A responsive image or container: the same width, much shorter, with no window resize.
  await page.evaluate(() => { document.querySelector('.cardScalable').style.height = '80px'; });
  if (hidden) await page.evaluate(() => document.getElementById('view').classList.remove('hide'));
  await frames(page, 8);
  const after = await state();
  expect(after).toEqual({ w: 168, h: 80, shape: 'landscape', layout: 'bands' });
  expect(await page.evaluate(() => window.__passes)).toBe(1);
  // What a fresh fit at this size gives.
  await page.evaluate(() => { const L = JellyfinEnhanced.core.tagLayout; L.refreshPresentation(document.querySelector('.je-tag-host')); L.flushFit(); });
  await frames(page, 8);
  expect(await state()).toEqual(after);
  // Hidden and shown again at that size: no pass.
  await page.evaluate(() => { window.__passes = 0; document.getElementById('view').classList.add('hide'); });
  await frames(page, 6);
  await page.evaluate(() => document.getElementById('view').classList.remove('hide'));
  await frames(page, 6);
  expect(await page.evaluate(() => window.__passes)).toBe(0);
});

test('legacy cards that never needed a fit are not watched for fitting; the whole-pixel pass has a watch of its own', async ({ page, browserName }) => {
  await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1"><div class="card"><div class="cardBox"><div class="cardScalable" style="position:relative;width:180px;height:270px"><div class="je-tag-host"></div></div></div></div>');
  await page.evaluate(VIRTUAL_TIME);
  await page.evaluate(() => {
    let texts;
    const en = key => (texts ??= JSON.parse(window.jeSources.english))[key];
    window.JellyfinEnhanced = { pluginConfig:{}, currentSettings:{}, t:key=>en(key) || key,
      tagPipeline:{registerRenderer(name, renderer){ this[name]=renderer; renderer.injectCss?.(); },clearProcessed(){},scheduleScan(){}} };
    const Real=window.ResizeObserver;window.__observed=0;
    window.ResizeObserver=class extends Real{observe(el){window.__observed++;return super.observe(el);}};
  });
  await loadScripts(page, ['english','core/ui-kit.js','core/dom-observer.js','core/tag-renderer-base.js','core/tag-layout.js','tags/tag-layout-styles.js',
    'tags/tag-styles.js','tags/status-vocabulary.js','tags/statustags.js']);
  const observed = await page.evaluate(async () => {
    const JE=JellyfinEnhanced,L=JE.core.tagLayout,h=document.querySelector('.je-tag-host');
    Object.assign(JE.currentSettings,{statusTagsEnabled:true,statusTagsShowJustAdded:true,statusTagsJustAddedDays:30});
    JE.initializeStatusTags();L.invalidateSettings();
    const frames=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    // The fitting pass on its own (whole pixels off): nothing to fit, so nothing is watched.
    L.wholePixels=false;
    JE.tagPipeline.status.renderFromServerCache(h,{Type:'Movie',DateCreated:new Date().toISOString()});
    await frames();
    const fitting=window.__observed;
    // With whole pixels on, Chromium's family watches the page's pixel grid and the host that pass measured, so
    // that the card is measured again when it changes size (its containers are not watched one by one).
    L.wholePixels=true;L.refreshPresentation();
    await frames();
    // (That pass runs in idle time.)
    await window.jeTest.rest();
    return {legacy:h.dataset.jeLegacy,chips:h.querySelectorAll('.status-tag').length,fitting,watched:window.__observed-fitting,
      nudged:!!h.querySelector('[data-je-group]').style.getPropertyValue('--je-snap-x'),passes:L.snapStats().passes,waiting:L.snapStats().waiting};
  });
  expect(observed.waiting, 'every pass has run').toBe(0);
  expect(observed.chips).toBe(1);
  expect(observed.fitting).toBe(0);
  if (browserName === 'chromium') {
    expect(observed.passes).toBeGreaterThan(0);
    // The root (for the pixel grid) and the host.
    expect(observed.watched).toBe(2);
  } else {
    expect(observed.watched).toBe(0);
    expect(observed.passes).toBe(0);
  }
});
