import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { createHarness, deferred } from '../helpers/harness.mjs';

// Which batches of the shared body observer make the tag pipeline scan the
// page again, and which scanned cards a scan resumes (core/tag-layout.js
// resumePresentation). The real body observer, card identity observer,
// pipeline and layout controller run over a page whose frames, timers and
// idle periods the test hands out, so a render slice's own tag hosts reach
// the pipeline's subscriber the way they do in a browser.

const CARD_IMAGES = '.cardImageContainer, div.listItemImage';
const SERIES = 'cccccccccccccccccccccccccccccccc';
const idOf = i => (i + 1).toString(16).padStart(32, '0');
const card = (id, { hidden = false, type = 'Movie' } = {}) => `<div class="card overflowPortraitCard${hidden ? ' je-hidden' : ''}"${id ? ` data-id="${id}"` : ''} data-type="${type}">`
  + '<div class="cardBox"><div class="cardScalable"><div class="cardImageContainer"></div><div class="cardOverlayContainer"></div></div><div class="cardText">Title</div></div></div>';

/**
 * Boot the pipeline (batch mode; every item's quality chip comes from the
 * renderer's local cache) on a page with an empty row, and count its walks
 * of the page and the cards it resumes from then on.
 */
async function page(t, { settings = {}, identityObserver = true, renderFromCache = null } = {}) {
  const idle = [], frames = [], timers = new Map(), errors = [], requests = [];
  let seq = 0;
  const h = createHarness({
    html: '<div class="itemsContainer"></div>',
    globals: {
      requestIdleCallback: fn => { idle.push(fn); return idle.length; },
      requestAnimationFrame: fn => { frames.push(fn); return frames.length; },
      setTimeout: (fn, ms = 0) => { timers.set(++seq, { fn, ms }); return seq; },
      clearTimeout: id => timers.delete(id),
    },
    // /tag-data never answers: a card waiting for its item data keeps waiting.
    apiClient: { ajax: options => { requests.push(options.url); return deferred().promise; } },
    JE: {
      pluginConfig: { TagCacheServerMode: false },
      currentSettings: { qualityTagsEnabled: true, tagLayoutSettingsVersion: 1, tagLayout: 'corners', ...settings },
      session: { onUserChange() {}, getUserId: () => 'a', getServerId: () => 's', getEpoch: () => 0, isCurrent: () => true },
      core: { tagRenderer: { applyCornerStacking() {}, scheduleCornerStacking() {} } },
      _cacheManager: { register() {}, markDirty() {} },
    },
  });
  t.after(() => h.close());
  for (const file of ['core/dom-observer.js', 'core/tag-layout.js', 'core/tag-look.js', 'tags/tag-pipeline.js']) h.load(file);
  const JE = h.JE;
  JE.helpers = { onBodyMutation: (...args) => JE.core.dom.onBodyMutation(...args), onNavigate() {}, addCSS() {} };
  // A host without a card identity observer (no dedicated observers).
  if (!identityObserver) delete JE.core.dom.createObserver;
  const layout = JE.core.tagLayout;
  const chip = () => { const g = h.document.createElement('div'); g.className = 'quality-overlay-container'; g.innerHTML = '<span class="quality-overlay-label">4K</span>'; return g; };
  JE.tagPipeline.registerRenderer('quality', {
    isEnabled: () => true,
    renderFromCache: (target, id) => { renderFromCache?.(target, id); layout.commitGroup(target, 'quality', chip()); return true; },
    render: target => { layout.commitGroup(target, 'quality', chip()); },
  });
  JE.tagPipeline.initialize();

  /** Deliver what the body observer heard: observer callbacks, then frames and short timers (its after-paint flush). */
  async function deliver() {
    await tick();
    for (const fn of frames.splice(0)) fn(0);
    for (const [id, timer] of [...timers]) if (timer.ms <= 250) { timers.delete(id); timer.fn(); }
    await tick();
  }
  /** Run the idle periods queued so far (not the ones they queue). Errors they throw are kept. */
  function idleNow() {
    for (const fn of idle.splice(0)) {
      try { fn({ timeRemaining: () => 50, didTimeout: false }); } catch (err) { errors.push(err); }
    }
  }
  /** Run everything the page queues, in a browser's order, one idle period at a time, until nothing is left. */
  async function settle() {
    for (let i = 0; i < 400; i++) {
      await deliver();
      const fn = idle.shift();
      if (fn) {
        try { fn({ timeRemaining: () => 50, didTimeout: false }); } catch (err) { errors.push(err); }
        continue;
      }
      if (!frames.length && ![...timers.values()].some(timer => timer.ms <= 250)) return;
    }
    throw new Error('the page never settled');
  }
  await settle();

  // From here on: each walk of the page for unscanned cards, and each card resumed.
  const counts = { walks: 0, resumed: [] };
  const query = h.document.querySelectorAll;
  h.document.querySelectorAll = function (selector) {
    if (selector === CARD_IMAGES) counts.walks++;
    return query.call(this, selector);
  };
  const resume = layout.resumePresentation;
  layout.resumePresentation = target => { counts.resumed.push(target); return resume(target); };

  const container = h.document.querySelector('.itemsContainer');
  const cards = () => Array.from(h.document.querySelectorAll('.card'));
  return Object.assign(h, {
    layout, counts, errors, requests, settle, deliver, idleNow,
    /** Jellyfin rendering a row of cards: one record adding them all. */
    addRow(html) { container.insertAdjacentHTML('beforeend', html); },
    cards,
    shown: el => !!el.querySelector('[data-je-group="quality"]'),
    /** Run the 8 s timers (a card's wait for its item data runs out). */
    timeout() { for (const [id, timer] of [...timers]) if (timer.ms === 8000) { timers.delete(id); timer.fn(); } },
    reset() { counts.walks = 0; counts.resumed.length = 0; },
  });
}

const row = (count, options = () => ({})) => Array.from({ length: count }, (_, i) => card(idOf(i), options(i))).join('');

test('drawing a row\'s tags does not make the pipeline walk the page again or resume its cards', async t => {
  const h = await page(t);
  h.addRow(row(24));
  await h.settle();
  assert.ok(h.cards().every(h.shown), 'every card is drawn');
  assert.ok(h.document.querySelectorAll('.je-tag-host').length >= 24, 'by slices that each added tag hosts');
  assert.equal(h.counts.walks, 1, 'one walk: the one the row\'s arrival asked for');
  assert.deepEqual(h.counts.resumed, [], 'nothing scanned was in what was added, and no card waits to be taken up again');
});

test('a card put back on the page is resumed; the cards that never left are not', async t => {
  const h = await page(t);
  h.addRow(row(12));
  await h.settle();
  const moved = h.cards()[5];
  const parent = moved.parentNode;
  moved.remove();
  await h.settle();
  h.reset();
  parent.append(moved);
  await h.settle();
  assert.deepEqual(h.counts.resumed, [moved.querySelector('.cardScalable')]);
  assert.equal(h.counts.walks, 1);
  assert.ok(h.shown(moved), 'it keeps its tags');
});

test('an explicit scan still resumes every scanned card', async t => {
  const h = await page(t);
  h.addRow(row(12));
  await h.settle();
  h.reset();
  h.JE.tagPipeline.scheduleScan();
  await h.settle();
  assert.equal(h.counts.walks, 1);
  assert.equal(h.counts.resumed.length, 12);
});

test('a batch adding more than 256 nodes resumes every scanned card', async t => {
  const h = await page(t);
  h.addRow(row(6));
  await h.settle();
  const drawn = h.cards().map(el => el.querySelector('.cardScalable'));
  h.reset();
  h.addRow(Array.from({ length: 260 }, (_, i) => card(idOf(100 + i))).join(''));
  await h.settle();
  for (const scalable of drawn) assert.ok(h.counts.resumed.includes(scalable), 'a card drawn before the batch is resumed');
  assert.ok(h.cards().every(h.shown), 'and the new cards are drawn');
});

test('a reset that scans nothing itself (a user switch) leaves a walk to the next batch, JE\'s own nodes included', async t => {
  const rendered = [];
  const h = await page(t, { renderFromCache: (target, id) => rendered.push(id) });
  h.addRow(row(6));
  await h.settle();
  h.JE.tagPipeline.clearProcessed();
  h.reset();
  rendered.length = 0;
  // A tag host lands outside any card: a batch of JE's own nodes only.
  const host = h.document.createElement('div');
  host.className = 'je-tag-host';
  h.document.querySelector('.itemsContainer').append(host);
  await h.settle();
  assert.ok(h.counts.walks >= 1, 'that batch walks the page');
  assert.deepEqual([...rendered].sort(), Array.from({ length: 6 }, (_, i) => idOf(i)), 'and every card is drawn again');
});

test('without the card identity observer every batch scans in full, as before', async t => {
  const h = await page(t, { identityObserver: false });
  h.addRow(row(24));
  await h.settle();
  assert.ok(h.cards().every(h.shown));
  assert.ok(h.counts.walks > 1, `the slices' own tag hosts start walks (${h.counts.walks})`);
  assert.ok(h.counts.resumed.length > 0, 'and those walks resume every scanned card');
});

/** Deliver and idle until the row's first slice is drawn, with slices still to come. */
async function firstSlice(h) {
  for (let i = 0; i < 20 && !h.document.querySelector('.je-tag-host'); i++) {
    await h.deliver();
    h.idleNow();
  }
  assert.ok(h.document.querySelector('.je-tag-host'), 'a first slice was drawn');
  assert.ok(h.cards().filter(el => !h.shown(el)).length > 1, 'with slices still to come');
}

test('a hidden card shown again mid-row is drawn by the slices still to come (their tag hosts are JE\'s own nodes)', async t => {
  // Hidden Content shows a card again by taking its class away: no node is added.
  const h = await page(t);
  h.addRow(row(30, i => ({ hidden: i === 0 })));
  const [first] = h.cards();
  await firstSlice(h);
  assert.equal(h.shown(first), false, 'passed over while hidden');
  first.classList.remove('je-hidden');
  await h.settle();
  assert.ok(h.cards().every(h.shown), 'the shown-again card is drawn with the rest');
});

test('a card whose item id arrives mid-row (no artwork) is drawn by the slices still to come', async t => {
  const h = await page(t);
  h.addRow(card(null) + row(30));
  const [first] = h.cards();
  await firstSlice(h);
  assert.equal(h.shown(first), false, 'passed over without an item id');
  first.setAttribute('data-id', idOf(50));
  await h.settle();
  assert.ok(h.cards().every(h.shown));
});

test('a card still passed over does not make the slices walk the page again', async t => {
  const h = await page(t);
  h.addRow(card(null) + row(30, i => ({ hidden: i === 0 })));
  await h.settle();
  assert.equal(h.cards().filter(el => !h.shown(el)).length, 2, 'the hidden card and the one without an item id');
  assert.equal(h.counts.walks, 1);
});

const SERIES_LOCK = { [SERIES]: { layout: 'bands', density: 'compact', lockedAt: 1 } };

/** A row with an episode card waiting for its item data (a series lock could move its chips), taken off the page until its wait runs out. */
async function waitingCardGone(t) {
  const h = await page(t, { settings: { tagLayoutLocks: SERIES_LOCK } });
  h.addRow(card(idOf(0), { type: 'Episode' }) + card(idOf(1)));
  await h.settle();
  const [episode] = h.cards();
  assert.equal(h.shown(episode), false, 'its chips wait for the item data');
  assert.ok(h.requests.length > 0, 'which was asked for');
  const parent = episode.parentNode;
  episode.remove();
  h.timeout();
  return { h, episode, parent };
}

test('a card left waiting for its item data while off the page is presented when it comes back', async t => {
  const { h, episode, parent } = await waitingCardGone(t);
  assert.equal(h.shown(episode), false);
  parent.append(episode);
  await h.settle();
  assert.ok(h.shown(episode), 'presented once it is back, without the data');
});

test('the layout controller says when a card it has to take up again is back on the page', async t => {
  const { h, episode, parent } = await waitingCardGone(t);
  assert.equal(h.layout.resumeDue(), false, 'off the page: nothing to take up yet');
  parent.append(episode);
  assert.equal(h.layout.resumeDue(), true);
  await h.settle();
  assert.ok(h.counts.resumed.length >= 2, 'so the scan its return started resumed every scanned card');
  assert.equal(h.layout.resumeDue(), false, 'and nothing is left to take up');
});

/** A row of eight drawn cards, one taken off the page and given another item while away (the identity observer does not see it). */
async function reusedOffPage(t) {
  const h = await page(t);
  h.addRow(row(8));
  await h.settle();
  const reused = h.cards()[3];
  const parent = reused.parentNode;
  reused.remove();
  await h.settle();
  reused.setAttribute('data-id', idOf(60));
  return { h, reused, parent };
}

test('a card that came back showing another item drops the old item\'s tags', async t => {
  const { h, reused, parent } = await reusedOffPage(t);
  parent.append(reused);
  await h.settle();
  assert.equal(h.shown(reused), false, 'the previous item\'s chips are gone');
  assert.ok(h.cards().filter(el => el !== reused).every(h.shown), 'the other cards keep theirs');
});

test('a card that came back showing another item is resumed by a scan that runs before its batch is delivered', async t => {
  const { h, reused, parent } = await reusedOffPage(t);
  // Another card arrives and its batch is delivered: a scan waits for the next idle period.
  h.addRow(card(idOf(61)));
  await h.deliver();
  // The reused card comes back: its batch waits for the next paint, and the idle period comes first.
  parent.append(reused);
  await tick();
  h.idleNow();
  assert.equal(h.shown(reused), false, 'that scan already dropped the previous item\'s chips');
});

test('a slice that throws leaves the rest of the row to the walk the next batch starts', async t => {
  let thrown = false;
  const h = await page(t, { renderFromCache: () => { if (!thrown) { thrown = true; throw new Error('renderer failed'); } } });
  h.addRow(row(24));
  await h.settle();
  assert.equal(h.errors.length, 1, 'the slice failed');
  // The failed slice was the first five cards (the slice size before any card was measured).
  assert.ok(h.cards().slice(5).every(h.shown), 'every card after the failed slice is drawn');
});
