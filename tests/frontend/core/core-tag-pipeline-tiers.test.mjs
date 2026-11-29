import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { createHarness, deferred, englishT } from '../helpers/harness.mjs';

// The scan draws the cards on screen first (tags/tag-pipeline.js orderByTier): then those a swipe or a scroll away,
// then the rest, then cards that are not laid out; each tier in document order, cards above the screen with the
// visible ones. jsdom lays nothing out, so these tests give each card image a box of its own (data-rect) and the
// viewport is jsdom's 1024 x 768.

/** A card id (32 hex digits, as Jellyfin's) for a label such as "r1c3". */
const idOf = label => Buffer.from(label).toString('hex').padEnd(32, '0');
const labelOf = id => Buffer.from(id.replace(/(00)+$/, ''), 'hex').toString();

/**
 * A card whose image lies at [left, top] with the given size (none: not laid out).
 * @param {string} label
 * @param {number[]|null} box - [left, top, width, height]
 */
const card = (label, box) => `<div class="card" data-id="${idOf(label)}" data-type="Movie"><div class="cardScalable">`
  + `<div class="cardImageContainer"${box ? ` data-rect="${box.join(',')}"` : ''}></div><div class="cardOverlayContainer"></div></div></div>`;
/** A horizontal row of `count` cards 200 px apart, the first at `left`, all at `top`. */
const row = (name, top, count, left = 0) => Array.from({ length: count }, (_, i) => card(`${name}c${i}`, [left + i * 200, top, 180, 200]));
const labels = (name, from, to) => Array.from({ length: to - from + 1 }, (_, i) => `${name}c${from + i}`);

/** Boxes from data-rect; anything else has none, as in jsdom. `onRead` runs for each card image's box read. */
function layOut(h, onRead) {
  let reads = 0;
  h.window.Element.prototype.getBoundingClientRect = function () {
    const rect = this.dataset?.rect;
    if (rect === 'throws') throw new Error('no box');
    if (this.classList.contains('cardImageContainer')) { reads++; onRead?.(); }
    if (!rect) return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    const [left, top, width, height] = rect.split(',').map(Number);
    return { left, top, width, height, right: left + width, bottom: top + height };
  };
  return { get reads() { return reads; } };
}

/**
 * The pipeline alone, with one renderer that draws every card from its local cache (order: what it drew, in
 * order) or, with `cache: false`, has nothing cached, so every card goes to the batch fetch. Each card costs
 * 1.5 ms of the stubbed clock, the cost a first slice assumes, so every slice takes five cards. Reading a
 * card's box costs `readMs` of it. `ajax` answers the batch fetch (default: never).
 */
function setup(t, html, { cache = true, readMs = 0, ajax } = {}) {
  const idle = [], timers = new Map(), calls = [], order = [];
  let seq = 0;
  const clock = { now: 1000 };
  const h = createHarness({ html,
    globals: { requestIdleCallback: fn => { idle.push(fn); return idle.length; },
      setTimeout: (fn, ms) => { timers.set(++seq, { fn, ms }); return seq; }, clearTimeout: id => timers.delete(id) },
    apiClient: { ajax: options => { calls.push(options); return ajax ? ajax(options) : deferred().promise; } },
    JE: { pluginConfig: { TagCacheServerMode: false }, currentSettings: {},
      core: { tagRenderer: { applyCornerStacking() {}, scheduleCornerStacking() {} } }, session: { onUserChange() {} } } });
  t.after(() => h.close());
  h.window.performance.now = () => clock.now;
  const boxes = layOut(h, () => { clock.now += readMs; });
  h.load('tags/tag-pipeline.js');
  h.JE.tagPipeline.registerRenderer('probe', { isEnabled: () => true, render() {},
    renderFromCache: (el, id) => { clock.now += 1.5; if (cache) order.push(labelOf(id)); return cache; } });
  return Object.assign(h, { idle, timers, calls, order, clock, boxes,
    /** Run the next idle callback (one slice of the scan). */
    slice() { idle.shift()?.({ timeRemaining: () => 50, didTimeout: false }); },
    /** Run idle callbacks until none is left. */
    scanAll() { for (let i = 0; i < 100 && idle.length; i++) this.slice(); },
    /** Start the debounced batch fetch. */
    fetch() { for (const [id, timer] of [...timers]) if (timer.ms === 150) { timers.delete(id); timer.fn(); } },
  });
}

test('without boxes (nothing laid out) the cards are drawn in document order, and the fetch asks in that order', t => {
  // Holds on main before the change and after it: jsdom gives every element an empty box.
  const html = [...row('r1', 0, 6), ...row('r2', 300, 6)].join('').replace(/ data-rect="[^"]*"/g, '');
  const drawn = setup(t, html);
  drawn.scanAll();
  assert.deepEqual(drawn.order, [...labels('r1', 0, 5), ...labels('r2', 0, 5)]);

  const missed = setup(t, html, { cache: false });
  missed.scanAll();
  missed.fetch();
  assert.equal(missed.calls.length, 1);
  assert.deepEqual(JSON.parse(missed.calls[0].data).map(labelOf), [...labels('r1', 0, 5), ...labels('r2', 0, 5)]);
});

test('the cards on screen are drawn first, then those a screen away, then the rest, each tier in document order', t => {
  // Two Home rows on screen (six cards of each visible, four beyond the right edge), a row just below the
  // screen, a row far down, and a card in a view that is not shown (no box) at the top of the document.
  const html = [card('hidden', null), ...row('r1', 100, 10), ...row('r2', 400, 10), ...row('r3', 900, 10), ...row('r4', 3000, 6)].join('');
  const h = setup(t, html);
  h.slice();
  assert.deepEqual(h.order, labels('r1', 0, 4), 'the first slice draws visible cards only');
  h.scanAll();
  assert.deepEqual(h.order, [
    ...labels('r1', 0, 5), ...labels('r2', 0, 5),
    ...labels('r1', 6, 9), ...labels('r2', 6, 9), ...labels('r3', 0, 9),
    ...labels('r4', 0, 5),
    'hidden',
  ]);
});

test('cards above the screen are drawn with the visible ones and ahead of them, even beyond the right edge', t => {
  // A page restored to a scroll position: a caption strip reserved on a card above the screen makes it
  // taller, and must not push the visible cards down after they were drawn.
  const html = [...row('up', -600, 8), ...row('on', 100, 8), ...row('down', 5000, 8)].join('');
  const h = setup(t, html);
  h.scanAll();
  assert.deepEqual(h.order, [...labels('up', 0, 7), ...labels('on', 0, 5), ...labels('on', 6, 7), ...labels('down', 0, 7)]);
});

test('a card scrolled out of a row narrower than the screen waits with the cards a swipe away', t => {
  // A details page's rows start at the page's left padding, and a theme can inset a row on either side: a card
  // scrolled out of its row is clipped away by it, though its box still lies inside the screen. A row as wide as
  // the screen changes nothing.
  const html = `<div class="emby-scroller" data-rect="200,100,624,200">${row('r1', 100, 10).join('')}</div>`
    + `<div class="emby-scroller" data-rect="0,400,1024,200">${row('r2', 400, 10).join('')}</div>`;
  const h = setup(t, html);
  h.slice();
  assert.deepEqual(h.order, [...labels('r1', 1, 4), 'r2c0'], 'the first slice draws visible cards only');
  h.scanAll();
  assert.deepEqual(h.order, [...labels('r1', 1, 4), ...labels('r2', 0, 5), 'r1c0', ...labels('r1', 5, 9), ...labels('r2', 6, 9)]);
  assert.equal(h.boxes.reads, 20, 'each card image read once');
});

test('a card that is not laid out, or whose box cannot be read, is drawn after the others and still drawn', t => {
  const html = [card('gone', null), card('broken', [0, 0, 0, 0]).replace('data-rect="0,0,0,0"', 'data-rect="throws"'),
    ...row('far', 4000, 4), ...row('on', 0, 5)].join('');
  const h = setup(t, html);
  h.scanAll();
  assert.deepEqual(h.order, [...labels('on', 0, 4), ...labels('far', 0, 3), 'gone', 'broken']);
});

test('four cards or fewer, which one slice takes whatever their order, are drawn in document order and no box is read', t => {
  const h = setup(t, [...row('far', 4000, 2), ...row('on', 0, 2)].join(''));
  h.scanAll();
  assert.deepEqual(h.order, [...labels('far', 0, 1), ...labels('on', 0, 1)]);
  assert.equal(h.boxes.reads, 0);
  // Five can take two slices on a slow device: they are ordered.
  const five = setup(t, [...row('far', 4000, 3), ...row('on', 0, 2)].join(''));
  five.scanAll();
  assert.deepEqual(five.order, [...labels('on', 0, 1), ...labels('far', 0, 2)]);
  assert.equal(five.boxes.reads, 5);
});

test('a scan of more than 500 cards keeps document order and reads no box; one of 500 is ordered', t => {
  // A library grid with paging off: reading thousands of boxes every TIER_TTL_MS would cost several slices'
  // budget, and a grid's document order already runs top to bottom.
  const big = setup(t, [...row('far', 4000, 496), ...row('on', 0, 5)].join(''));
  big.slice();
  assert.deepEqual(big.order, labels('far', 0, 4));
  assert.equal(big.boxes.reads, 0);
  const most = setup(t, [...row('far', 4000, 495), ...row('on', 0, 5)].join(''));
  most.slice();
  assert.deepEqual(most.order, labels('on', 0, 4));
  assert.equal(most.boxes.reads, 500);
});

test('reading the boxes comes out of the budget of the slice it starts, in whole cards', t => {
  const html = [...row('r1', 0, 16), ...row('r2', 3000, 10)].join('');
  // 26 boxes at 0.1 ms each take 2.6 ms of the 8 ms budget, more than one card's 1.5 ms: the first slice draws
  // four cards, not five.
  const h = setup(t, html, { readMs: 0.1 });
  h.slice();
  assert.deepEqual(h.order, labels('r1', 0, 3));
  // The next slice reads no box (the tiers are fresh), so it draws five again.
  h.slice();
  assert.equal(h.boxes.reads, 26);
  assert.deepEqual(h.order.slice(4), labels('r1', 4, 8));
  // 1.3 ms of reading, less than a card costs, leaves the slice as it was.
  const quick = setup(t, html, { readMs: 0.05 });
  quick.slice();
  assert.deepEqual(quick.order, labels('r1', 0, 4));
});

test('a navigation forgets the boxes read for the page left: its cards not drawn yet go after the new page', async t => {
  // The page left stays in the document, not shown (a cached view): its cards have no box any more. Read
  // moments before, their tiers would otherwise put the ones that were on screen ahead of the new page's.
  const h = setup(t, `<div id="old">${row('a', 100, 10).join('')}</div>`);
  let navigate;
  h.JE.helpers = { onBodyMutation() {}, onNavigate(fn) { navigate = fn; }, addCSS() {} };
  h.JE.tagPipeline.initialize();
  await settle();
  assert.deepEqual(h.order, labels('a', 0, 4), 'the scan after the cache load drew its first slice');
  for (const el of h.document.querySelectorAll('#old .cardImageContainer')) delete el.dataset.rect;
  h.document.body.insertAdjacentHTML('beforeend', `<div id="new">${row('b', 100, 10).join('')}</div>`);
  h.clock.now += 50;
  h.window.location.hash = '#/details?id=other';
  navigate();
  h.scanAll();
  assert.deepEqual(h.order.slice(5), [...labels('b', 0, 9), ...labels('a', 5, 9)]);
});

test('the tiers are read again as the scan goes on: a row swiped between slices puts its cards now on screen next', t => {
  const html = [...row('r1', 0, 10), ...row('r2', 300, 10), ...row('r3', 3000, 10)].join('');
  const h = setup(t, html);
  h.slice();
  assert.deepEqual(h.order, labels('r1', 0, 4));
  const read = h.boxes.reads;
  // Row 2 swiped to the left by six cards: its cards 6-9 are on screen now, 0-5 just off its left edge.
  for (const el of h.document.querySelectorAll('.cardImageContainer')) {
    const [left, top, width, height] = el.dataset.rect.split(',').map(Number);
    if (top === 300) el.dataset.rect = [left - 1200, top, width, height].join(',');
  }
  // Within TIER_TTL_MS of the last read the tiers stand: the next slice reads no box.
  h.clock.now += 100;
  h.slice();
  assert.equal(h.boxes.reads, read, 'no box read again while the tiers are fresh');
  assert.deepEqual(h.order.slice(5), ['r1c5', ...labels('r2', 0, 3)]);
  // Once they are older, the next slice reads the rest again and takes what is on screen first. Within a
  // tier the order is the document's (r1c6-9 before r2c4-5), not the order the first sort left them in.
  h.clock.now += 200;
  h.scanAll();
  assert.ok(h.boxes.reads > read, 'the boxes are read again');
  assert.deepEqual(h.order.slice(10), [...labels('r2', 6, 9), ...labels('r1', 6, 9), 'r2c4', 'r2c5', ...labels('r3', 0, 9)]);
  assert.equal(new Set(h.order).size, 30, 'every card drawn once');
});

test('the last cards of a scan are read again too: a row swiped on screen near the end is drawn next', t => {
  // Six cards are left after two slices, more than one slice is sure to take. A row far off the right edge is
  // swiped on screen; once the tiers are old the next slice draws its cards first, not the stale order.
  const h = setup(t, [...row('r1', 0, 12), ...row('r2', 300, 4, 2400)].join(''));
  h.slice();
  h.slice();
  assert.deepEqual(h.order, labels('r1', 0, 9));
  for (const el of h.document.querySelectorAll('.cardImageContainer')) {
    const [left, top, width, height] = el.dataset.rect.split(',').map(Number);
    if (top === 300) el.dataset.rect = [left - 2400, top, width, height].join(',');
  }
  h.clock.now += 300;
  h.slice();
  assert.deepEqual(h.order.slice(10), [...labels('r2', 0, 3), 'r1c10']);
  h.scanAll();
  assert.deepEqual(h.order.slice(15), ['r1c11']);
});

test('a scan that supersedes another places the cards that came since by their own boxes', t => {
  // Jellyfin adds a Home section while the scan runs: the scan it starts reads the new cards' boxes (the
  // others', read moments before, stand) and draws the new visible ones before older offscreen ones.
  const html = `<div id="top">${row('r1', 0, 16).join('')}</div><div id="bottom">${row('r2', 3000, 10).join('')}</div>`;
  const h = setup(t, html);
  h.slice();
  assert.deepEqual(h.order, labels('r1', 0, 4));
  assert.equal(h.boxes.reads, 26);
  h.document.getElementById('bottom').insertAdjacentHTML('beforebegin', row('new', 300, 8).join(''));
  h.JE.tagPipeline.scheduleScan();
  // The running scan's next slice was asked for first.
  h.slice();
  assert.deepEqual(h.order.slice(5), labels('r1', 5, 9));
  h.scanAll();
  assert.equal(h.boxes.reads, 26 + 8, 'only the new cards were read');
  assert.deepEqual(h.order.slice(10), [...labels('new', 0, 5), 'r1c10', 'newc6', 'newc7', ...labels('r1', 11, 15), ...labels('r2', 0, 9)]);
});

test('cache misses are fetched in drawing order: the cards on screen head the batch', t => {
  const html = [...row('r1', 100, 10), ...row('r2', 400, 10)].join('');
  const h = setup(t, html, { cache: false });
  h.scanAll();
  h.fetch();
  assert.equal(h.calls.length, 1, 'still one batch for the page');
  assert.deepEqual(JSON.parse(h.calls[0].data).map(labelOf),
    [...labels('r1', 0, 5), ...labels('r2', 0, 5), ...labels('r1', 6, 9), ...labels('r2', 6, 9)]);
});

test('more misses than one request takes are split in document order, as before: cards share a request as on main', async t => {
  // Which cards share a request decides which series its response already carries, and so which parent-series
  // lookups follow. With 201 misses the visible card, last in the document, goes in the second request, as on
  // main, not in the first ahead of an offscreen one (holds on main too).
  const html = [...row('far', 4000, 200), card('on', [0, 100, 180, 200])].join('');
  const h = setup(t, html, { cache: false, ajax: async () => ({ Items: [] }) });
  h.scanAll();
  h.fetch();
  for (let turn = 0; turn < 5; turn++) await settle();
  assert.equal(h.calls.length, 2);
  assert.deepEqual(JSON.parse(h.calls[0].data).map(labelOf), labels('far', 0, 199));
  assert.deepEqual(JSON.parse(h.calls[1].data).map(labelOf), ['on']);
});

test('with the production renderer and layout, the first slice after the tag cache loads tags the visible cards', async t => {
  // initialize() loads the server tag cache, then scans every card on the page (its first slice at once).
  // The first row is scrolled along by five cards: in document order the first slice drew those, off screen.
  const rows = [...row('r1', 100, 10, -1000), ...row('r2', 400, 10)];
  const ids = [...labels('r1', 0, 9), ...labels('r2', 0, 9)].map(idOf);
  const idle = [];
  const h = createHarness({ html: rows.join(''),
    globals: { requestIdleCallback: fn => { idle.push(fn); return idle.length; }, setTimeout: () => 0, clearTimeout() {} },
    apiClient: { ajax: async options => {
      assert.ok(options.url.includes('/tag-cache'), options.url);
      return { items: Object.fromEntries(ids.map(id => [id, { Type: 'Movie', AudioLanguages: ['fr'] }])), removed: [], count: ids.length,
        version: 1, timestamp: 100, filterRevision: 'all', filterBase: 'base' };
    } },
    JE: { pluginConfig: { TagCacheServerMode: true }, currentSettings: { languageTagsEnabled: true },
      helpers: { onBodyMutation() {}, onNavigate() {}, addCSS() {} },
      t: englishT, cdn: { flagSvg: code => `/flags/${code}.svg` },
      session: { getUserId: () => 'user-a', getServerId: () => 'server-a', getEpoch: () => 0, isCurrent: () => true, onUserChange() {} },
      _cacheManager: { register() {}, markDirty() {} } } });
  t.after(() => h.close());
  h.window.performance.now = () => 1000;
  layOut(h);
  for (const file of ['core/ui-kit.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'core/media-language.js', 'tags/tag-pipeline.js', 'tags/languagetags.js']) h.load(file);
  h.JE.initializeLanguageTags();
  h.JE.tagPipeline.initialize();
  for (let turn = 0; turn < 5; turn++) await settle();
  const tagged = () => [...h.document.querySelectorAll('.card')].filter(el => el.querySelector('.language-flag')).map(el => labelOf(el.dataset.id));
  assert.deepEqual(tagged(), labels('r1', 5, 9), 'the first slice: the visible cards of the first row');
  for (let i = 0; i < 100 && idle.length; i++) { idle.shift()({ timeRemaining: () => 50, didTimeout: false }); await settle(); }
  assert.equal(tagged().length, 20, 'and every card in the end');
});
