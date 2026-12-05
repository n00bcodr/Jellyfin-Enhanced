import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { createHarness, deferred } from '../helpers/harness.mjs';

const card = id => `<div class="card" data-id="${id}" data-type="Movie"><div class="cardScalable"><div class="cardImageContainer"></div><div class="cardOverlayContainer"></div></div></div>`;
const itemIds = count => Array.from({ length: count }, (_, i) => (i + 1).toString(16).padStart(32, '0'));
const storedEntry = id => ({ Type: 'Movie', CommunityRating: 6, from: 'store', id });

/**
 * A page of `cards` movie cards over the production pipeline restored from a stubbed stored copy of `stored` items
 * (all of the page's items but `absent`). The stub answers each read with what it holds when the read is made, and
 * records every read; `state` changes what later reads see (`meta`, `fail`) or holds them (`gate`), and `stored` is
 * what it holds. Each card costs `cost` ms to draw on a fake clock: at 1.5 ms every scan slice is the five cards a
 * first slice takes, and a cheaper card makes later slices larger. start() initializes the
 * pipeline with no tag type on, then registers the renderer (a tag type that comes on later, as quality tags do once
 * Jellyfin's audio preference is known): that starts the load, and the load starts the page's one scan.
 */
function restoredPage(t, { cards = 150, absent = [], cost = 1.5 } = {}) {
  const pageIds = itemIds(Math.max(cards, 150));
  const idle = [], timers = new Map(), reads = [], requests = [], rendered = new Map();
  const stored = new Map(pageIds.filter(id => !absent.includes(id)).map(id => [id, storedEntry(id)]));
  const meta = { scope: 'server-a:user-a', schema: 10, entrySchema: 10, version: 1, timestamp: 100, filterRevision: 'all', filterBase: 'base', servedAt: 100, count: stored.size };
  const state = { meta, gate: null, fail: false, confirm: null, delta: null, onReconcile: null };
  let timerId = 0, now = 0, navigated = null;
  const h = createHarness({
    html: pageIds.slice(0, cards).map(card).join(''),
    globals: {
      requestIdleCallback: fn => { idle.push(fn); return idle.length; },
      // Zero-delay timers (waitForServerCache) run; the batch debounce and persistence delays wait for runTimers().
      setTimeout: (fn, ms) => { timerId++; if (!ms) setImmediate(fn); else timers.set(timerId, { fn, ms }); return timerId; },
      clearTimeout: id => timers.delete(id),
    },
    apiClient: {
      ajax: async options => {
        requests.push(options);
        if (options.url.includes('/tag-data/')) return { Items: [] };
        assert.ok(options.url.includes('since='), `only deltas, never a full download: ${options.url}`);
        if (state.confirm) await state.confirm.promise;
        const delta = state.delta || { items: {}, removed: [], timestamp: 100 };
        return { count: stored.size, version: 1, filterRevision: 'all', filterBase: 'base', servedAt: 110, ...delta };
      },
    },
    JE: {
      pluginConfig: { TagCacheServerMode: true }, currentSettings: {},
      helpers: { onBodyMutation() {}, onNavigate(fn) { navigated = fn; }, addCSS() {} },
      core: { tagRenderer: { applyCornerStacking() {}, scheduleCornerStacking() {} } },
      session: { getUserId: () => 'user-a', getServerId: () => 'server-a', getEpoch: () => 0, isCurrent: () => true, onUserChange() {} },
      tagCacheStore: {
        ENTRY_SCHEMA: 10,
        available: () => true,
        getMeta: async () => state.meta,
        getMany: (scope, wanted) => {
          assert.equal(scope, 'server-a:user-a');
          reads.push([...wanted]);
          // A rewrite in progress (pending meta) has cleared the scope's entries.
          const held = state.meta.pending ? new Map() : stored;
          const answer = state.fail ? null : { entries: new Map(wanted.filter(id => held.has(id)).map(id => [id, held.get(id)])), meta: { ...state.meta } };
          const gate = state.gate;
          return (async () => {
            if (gate) await gate.promise;
            if (!answer) throw new Error('stored copy read failed');
            return answer;
          })();
        },
        clearScope: async () => {}, clearOtherScopes: async () => {}, applyDelta: async () => true,
        reconcileAccess: async () => { state.onReconcile?.(); return { applied: true, dropped: [] }; },
      },
    },
  });
  t.after(() => h.close());
  h.window.performance.now = () => now;
  h.load('tags/tag-pipeline.js');
  /** Let promises settle without running idle slices. */
  const settleOnly = async () => { for (let i = 0; i < 5; i++) await settle(); };
  /** Run idle slices and settle until nothing is left to do. */
  const drain = async () => {
    for (let turn = 0; turn < 500; turn++) {
      await settleOnly();
      if (!idle.length) return;
      while (idle.length) idle.shift()({ timeRemaining: () => 50, didTimeout: false });
    }
    assert.fail('the scan never settled');
  };
  return {
    h, pageIds, reads, requests, rendered, state, stored, settleOnly, drain,
    pipeline: h.JE.tagPipeline,
    start() {
      h.JE.tagPipeline.initialize();
      h.JE.tagPipeline.registerRenderer('probe', {
        isEnabled: () => true, render() {},
        renderFromServerCache: (host, entry, id) => { now += cost; rendered.set(id, entry); },
      });
    },
    /** Move the fake clock on. */
    advance(ms) { now += ms; },
    /** Navigate to another page (a hash route), as jellyfin-web's router reports it. */
    navigate(hash) { h.window.location.hash = hash; navigated(); },
    /** Fire the batch debounce (the fallback for cards the server cache has no entry for). */
    async runTimers() {
      for (const [id, timer] of [...timers]) if (timer.ms === 150) { timers.delete(id); timer.fn(); }
      await drain();
    },
    batchIds() {
      return requests.filter(options => options.url.includes('/tag-data/')).flatMap(options => JSON.parse(options.data));
    },
  };
}

/** The only stored-copy read so far (held) is the first slice's own five cards. */
function assertFirstSliceOnly(page) {
  assert.deepEqual(page.reads, [page.pageIds.slice(0, 5)]);
}

test('a restored copy reads the next cards ahead: a page of 150 cards takes a few stored-copy reads, not one per slice', async t => {
  const absent = [itemIds(150)[60], itemIds(150)[149]];
  const page = restoredPage(t, { absent });
  page.state.confirm = deferred();
  page.state.gate = deferred();
  page.start();
  await page.drain();
  assert.deepEqual(page.reads, [], 'nothing is read from the copy before the delta confirms it');
  assert.equal(page.rendered.size, 0);
  page.state.confirm.resolve();
  await page.drain();
  // The first slice reads its own cards, alone: the read-ahead is issued only once that read is back.
  assertFirstSliceOnly(page);
  const first = page.state.gate;
  page.state.gate = null;
  first.resolve();
  await page.drain();

  const read = page.reads.flat();
  assert.equal(new Set(read).size, read.length, 'no item is read twice');
  assert.deepEqual([...read].sort(), [...page.pageIds].sort(), 'every card\'s entry is read');
  assert.ok(page.reads.length <= 6, `${page.reads.length} stored-copy reads for 150 cards in five-card slices (one per slice is 30)`);
  for (const id of page.pageIds) {
    if (absent.includes(id)) assert.equal(page.rendered.has(id), false, `${id} has no stored entry`);
    else assert.deepEqual(page.rendered.get(id), storedEntry(id), `${id} is drawn from its stored entry`);
  }
  await page.runTimers();
  assert.deepEqual(page.batchIds().sort(), [...absent].sort(), 'only the items the copy lacks are asked for per batch');
});

test('a delta that lands after the next cards were read ahead still wins over the stored copy, and so does a removal', async t => {
  const page = restoredPage(t);
  const [updated, removed] = [page.pageIds[100], page.pageIds[120]];
  page.state.gate = deferred();
  page.start();
  await page.drain();
  assertFirstSliceOnly(page);
  const first = page.state.gate;
  page.state.gate = null;
  first.resolve();
  // The next cards' entries are read (ahead, where the pipeline reads ahead) before the scan goes on.
  await page.settleOnly();
  page.state.delta = { items: { [updated]: { Type: 'Movie', CommunityRating: 9, from: 'delta' } }, removed: [removed], timestamp: 200 };
  assert.equal(await page.pipeline.waitForServerCache(() => true, { delays: [0] }), true);
  assert.equal(page.pipeline.peekServerEntry(updated)?.from, 'delta');
  await page.drain();
  assert.equal(page.rendered.get(updated)?.from, 'delta', 'the update the delta brought is drawn, not the stored entry read before it');
  assert.equal(page.rendered.has(removed), false, 'the removed item is never drawn from the stored entry read before its removal');
  assert.equal(page.pipeline.peekServerEntry(removed), null);
  for (const id of page.pageIds) {
    if (id !== updated && id !== removed) assert.deepEqual(page.rendered.get(id), storedEntry(id));
  }
});

for (const trouble of ['another tab rewriting the copy', 'a failed read']) test(`entries read while the copy was unusable (${trouble}) are never counted as missing: the cards read them again`, async t => {
  const page = restoredPage(t);
  page.state.gate = deferred();
  page.start();
  await page.drain();
  assertFirstSliceOnly(page);
  // The first slice's read was answered by the confirmed copy; whatever is read until the scan goes on is not.
  const confirmed = page.state.meta;
  if (trouble === 'a failed read') page.state.fail = true;
  else page.state.meta = { scope: confirmed.scope, pending: 'other-tab', servedAt: 120 };
  const first = page.state.gate;
  page.state.gate = null;
  first.resolve();
  await page.settleOnly();
  // The other tab committed the same data (same version and filter, captured later); the store reads again.
  page.state.fail = false;
  page.state.meta = { ...confirmed, servedAt: 120 };
  await page.drain();
  for (const id of page.pageIds) assert.deepEqual(page.rendered.get(id), storedEntry(id), `${id} is drawn from its stored entry`);
  await page.runTimers();
  assert.deepEqual(page.batchIds(), [], 'nothing falls back to a batch lookup');
});

test('lookups outside a scan read exactly the ids they ask for, never ahead', async t => {
  const page = restoredPage(t, { cards: 0 });
  page.start();
  await page.drain();
  const [a, b, c] = page.pageIds;
  const pairs = map => Array.from(map, ([id, entry]) => [id, entry]);
  assert.deepEqual(pairs(await page.pipeline.lookupServerEntries([a, b])), [[a, storedEntry(a)], [b, storedEntry(b)]]);
  assert.deepEqual(pairs(await page.pipeline.lookupServerEntries([c])), [[c, storedEntry(c)]]);
  assert.deepEqual(page.reads, [[a, b], [c]]);
  assert.equal(page.pipeline.lookupServerEntries([a, c]) instanceof page.h.window.Map, true, 'entries already read are answered from memory');
});

/** Let the first slice's read (held by `gate`) come back, and the read-ahead it starts be read (unless held). */
async function firstSliceRead(page) {
  page.state.gate = deferred();
  page.start();
  await page.drain();
  assertFirstSliceOnly(page);
  const first = page.state.gate;
  return {
    async release(next = null) {
      page.state.gate = next;
      first.resolve();
      await page.settleOnly();
    },
  };
}

test('a slice that reaches a part still being read waits for it instead of reading its own', async t => {
  const page = restoredPage(t);
  const parts = deferred();
  await (await firstSliceRead(page)).release(parts);
  await page.drain();
  assert.equal(page.reads.length, 5, 'the first slice\'s read and the four parts, nothing more while they are read');
  assert.equal(page.rendered.size, 5, 'the next slice waits for its part');
  page.state.gate = null;
  parts.resolve();
  await page.drain();
  assert.equal(page.reads.length, 5);
  for (const id of page.pageIds) assert.deepEqual(page.rendered.get(id), storedEntry(id), `${id} is drawn from its stored entry`);
});

test('a part that fails while a slice waits for it sends the slice to a read of its own, never to the batch fallback', async t => {
  const page = restoredPage(t);
  const parts = deferred();
  const first = await firstSliceRead(page);
  page.state.fail = true;
  await first.release(parts);
  await page.drain();
  assert.equal(page.rendered.size, 5, 'the next slice waits for its part');
  page.state.fail = false;
  page.state.gate = null;
  parts.resolve();
  await page.drain();
  for (const id of page.pageIds) assert.deepEqual(page.rendered.get(id), storedEntry(id), `${id} is drawn from its stored entry`);
  await page.runTimers();
  assert.deepEqual(page.batchIds(), [], 'nothing falls back to a batch lookup');
});

test('parts read before an access change are not used after it: the cards read the copy again under the new filter', async t => {
  const page = restoredPage(t);
  await (await firstSliceRead(page)).release();
  // Only access changed (same version, a new filter revision): the store reconciles the copy under it, and what it
  // holds from then on is what the new filter lets through.
  page.state.delta = { items: {}, removed: [], timestamp: 200, filterRevision: 'r2', visible: page.pageIds };
  page.state.onReconcile = () => {
    page.state.meta = { ...page.state.meta, filterRevision: 'r2', timestamp: 200 };
    for (const id of page.pageIds) page.stored.set(id, { ...storedEntry(id), from: 'r2' });
  };
  assert.equal(await page.pipeline.waitForServerCache(() => true, { delays: [0] }), true);
  await page.drain();
  for (const id of page.pageIds.slice(5)) assert.equal(page.rendered.get(id)?.from, 'r2', `${id} is drawn from the copy as the new filter left it`);
});

for (const [what, change] of [
  ['the page changed and came back', page => { page.navigate('#!/details?id=other'); page.navigate('#!/home'); }],
  ['the parts were read too long ago', page => page.advance(10001)],
]) test(`parts are read again once ${what}: another tab may have changed the copy since`, async t => {
  const page = restoredPage(t);
  await (await firstSliceRead(page)).release();
  // Another tab writes a newer delta into the copy.
  for (const id of page.pageIds) page.stored.set(id, { ...storedEntry(id), from: 'other-tab' });
  change(page);
  await page.drain();
  for (const id of page.pageIds.slice(5)) assert.equal(page.rendered.get(id)?.from, 'other-tab', `${id} is drawn from the copy as it is now`);
});

test('a long page in slices that do not line up with the parts reads each item once, in whole parts of the window', async t => {
  const page = restoredPage(t, { cards: 400, cost: 1.1 });
  page.start();
  await page.drain();
  const read = page.reads.flat();
  assert.equal(new Set(read).size, read.length, 'no item is read twice');
  assert.deepEqual([...read].sort(), [...page.pageIds].sort(), 'every card\'s entry is read');
  for (const id of page.pageIds) assert.deepEqual(page.rendered.get(id), storedEntry(id), `${id} is drawn from its stored entry`);
  const sizes = page.reads.map(ids => ids.length);
  assert.ok(sizes.slice(1, -1).every(size => size === 40), `every read ahead but the last is a whole part: ${sizes}`);
  assert.equal(page.reads.length, 11, `the first slice, then whole parts of 40 for the other 395 cards: ${sizes}`);
});

test('the read-ahead leaves out cards the scan skips without a lookup', async t => {
  const page = restoredPage(t);
  const skipped = [page.pageIds[20], page.pageIds[30]];
  const hidden = page.h.window.document.querySelector(`.card[data-id="${skipped[0]}"]`);
  hidden.classList.add('je-hidden');
  page.h.window.document.querySelector(`.card[data-id="${skipped[1]}"]`).setAttribute('data-type', 'Person');
  page.start();
  await page.drain();
  const read = page.reads.flat();
  for (const id of skipped) assert.equal(read.includes(id), false, `${id} is never read`);
  for (const id of page.pageIds) {
    if (skipped.includes(id)) assert.equal(page.rendered.has(id), false);
    else assert.deepEqual(page.rendered.get(id), storedEntry(id), `${id} is drawn from its stored entry`);
  }
});
