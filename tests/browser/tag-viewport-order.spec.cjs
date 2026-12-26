const { test, expect } = require('@playwright/test');
const path = require('node:path');
const plugin = path.resolve(__dirname, '../../Jellyfin.Plugin.JellyfinEnhanced');

/** A card id (32 hex digits, as Jellyfin's) for a label such as "r1c3". */
const idOf = label => Buffer.from(label).toString('hex').padEnd(32, '0');
const cards = (row, count) => Array.from({ length: count }, (_, i) => `<div class="card" data-id="${idOf(`${row}c${i}`)}" data-type="Movie">`
  + '<div class="cardScalable"><div class="cardImageContainer"></div><div class="cardOverlayContainer"></div></div></div>').join('');
const labels = (row, from, to) => Array.from({ length: to - from + 1 }, (_, i) => `${row}c${from + i}`);

// The tag scan draws the cards on screen first (client/src/features/media-tags/pipeline/scan-order.ts), with real layout and clipping.
// Two rows start at the page's left padding, as a details page's rows do: the first is scrolled along, so a card
// scrolled out of it lies inside the screen, left of the row, where the row clips it away. Only the pipeline and
// a renderer recording what it draws run; the scan's idle slices run one after another.
test('the tag scan draws the cards a row shows before one scrolled out of it', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.route('**/je-viewport-order', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>
      body { margin: 0; background: #222; }
      .section { padding-left: 200px; margin-bottom: 20px; }
      .emby-scroller { overflow-x: hidden; white-space: nowrap; }
      .card { display: inline-block; width: 150px; margin-right: 20px; vertical-align: top; }
      .cardScalable { position: relative; height: 200px; background: #444; }
      .cardImageContainer { position: absolute; inset: 0; }
    </style></head><body><div class="section"><div class="emby-scroller" id="r1">${cards('r1', 10)}</div></div>
    <div class="section"><div class="emby-scroller" id="r2">${cards('r2', 10)}</div></div></body></html>` }));
  await page.route('**/favicon.ico', route => route.fulfill({ status: 204 }));
  await page.goto('/je-viewport-order');
  // Cards are 170 px apart from x = 200. Scrolled by 425 px, card 1 spans x -55 to 95: inside the screen, but left
  // of its row (which starts at 200) and so not shown; cards 2 to 7 show, card 7 in part.
  const shown = await page.evaluate(() => {
    document.getElementById('r1').scrollLeft = 425;
    const row = document.getElementById('r1').getBoundingClientRect();
    return [...document.querySelectorAll('#r1 .cardImageContainer')].map(el => {
      const r = el.getBoundingClientRect();
      return r.right > row.left && r.left < row.right && r.left < innerWidth;
    });
  });
  expect(shown).toEqual([false, false, true, true, true, true, true, true, false, false]);
  expect(await page.evaluate(() => {
    const r = document.querySelectorAll('#r1 .cardImageContainer')[1].getBoundingClientRect();
    return r.right > 0 && r.left < innerWidth;
  })).toBe(true);

  await page.evaluate(() => {
    window.idle = [];
    window.requestIdleCallback = fn => { idle.push(fn); return idle.length; };
    window.ApiClient = { getCurrentUserId: () => 'fixture-user', getUrl: url => url, ajax: () => new Promise(() => {}) };
    window.JellyfinEnhanced = { pluginConfig: { TagCacheServerMode: false }, currentSettings: {},
      core: { tagRenderer: { applyCornerStacking() {}, scheduleCornerStacking() {} } }, session: { onUserChange() {} } };
  });
  // The pipeline's shared modules come with the kit and the tag renderer base (client/shared-modules.json).
  for (const file of ['core/ui-kit.js', 'core/tag-renderer-base.js', 'tags/tag-pipeline.js']) {
    await page.addScriptTag({ path: path.join(plugin, 'js', file) });
  }
  const drawn = await page.evaluate(async () => {
    const order = [], painted = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const labelOf = id => String.fromCharCode(...id.replace(/(00)+$/, '').match(/../g).map(hex => parseInt(hex, 16)));
    JellyfinEnhanced.tagPipeline.registerRenderer('probe', { isEnabled: () => true, render() {},
      renderFromCache: (el, id) => { order.push(labelOf(id)); return true; } });
    // Where the cards lie is read when the browser has laid the page out for the next frame.
    for (let frame = 0; frame < 5; frame++) {
      for (let i = 0; i < 100 && idle.length; i++) idle.shift()({ timeRemaining: () => 50, didTimeout: false });
      await painted();
    }
    return order;
  });
  expect(drawn).toEqual([
    ...labels('r1', 2, 7), ...labels('r2', 0, 4),
    'r1c0', 'r1c1', 'r1c8', 'r1c9', ...labels('r2', 5, 9),
  ]);
  expect(errors).toEqual([]);
});
