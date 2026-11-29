import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { createHarness, deferred } from '../helpers/harness.mjs';

// Two movie cards on the page, and a series only the stored copy knows (a status tag's parent).
const ids = ['a'.repeat(32), 'b'.repeat(32)];
const series = 'c'.repeat(32);
const cards = ids.map(id => `<div class="card" data-id="${id}" data-type="Movie"><div class="cardScalable"><div class="cardImageContainer"></div><div class="cardOverlayContainer"></div></div></div>`).join('');
// The complete stored copy's meta record (the stub store's own entry schema).
const copy = { schema: 7, entrySchema: 7, version: 3, timestamp: 40, filterRevision: 'all', count: 3, clearStamp: 0, servedAt: 45, savedAt: 1 };
const storedEntries = { [ids[0]]: { Type: 'Movie', CommunityRating: 7 }, [ids[1]]: { Type: 'Movie', CommunityRating: 8 }, [series]: { Type: 'Series', Status: 'Ended' } };

/**
 * The real pipeline in server cache mode over a stub IndexedDB store whose
 * getMeta answers when the test says (`meta`), with controlled idle slices
 * and timers. Records every request and how each card was drawn.
 * @param {import('node:test').TestContext} t
 * @param {{clearScope?: Promise<void>, full?: Promise<object>, delta?: () => object|Promise<object>, tagData?: Object<string, object>,
 *   pluginConfig?: object, local?: string[]}} [options] - Answers for the store's clearScope, the full download, the
 *   confirming delta and POST /tag-data (by id); extra plugin config; ids the renderer's local (localStorage) copy holds.
 */
function restoreHarness(t, options = {}) {
  const idle = [], timers = new Map(), calls = [], drawn = [], changes = new Map();
  const meta = deferred();
  const session = { epoch: 0 };
  let seq = 0;
  const h = createHarness({
    html: cards,
    globals: {
      requestIdleCallback: fn => { idle.push(fn); return idle.length; },
      setTimeout: (fn, ms) => { timers.set(++seq, { fn, ms }); return seq; },
      clearTimeout: id => { timers.delete(id); },
    },
    apiClient: {
      getCurrentUserId: () => 'user-a',
      ajax: async request => {
        calls.push(request);
        if (request.url.includes('since=')) return options.delta ? options.delta() : { items: {}, count: 0, version: 3, timestamp: 50, filterRevision: 'all', servedAt: 60 };
        if (request.url.includes('/tag-cache/')) return options.full ?? { items: {}, count: 0, version: 3, timestamp: 50, filterRevision: 'all', servedAt: 60 };
        return { Items: JSON.parse(request.data).map(Id => ({ Id, Type: 'Movie', ...options.tagData?.[Id] })) };
      },
    },
    JE: {
      pluginConfig: { TagCacheServerMode: true, ...options.pluginConfig }, currentSettings: { qualityTagsEnabled: true },
      helpers: { onBodyMutation() {}, onNavigate() {}, addCSS() {} },
      core: { tagRenderer: { applyCornerStacking() {}, scheduleCornerStacking() {} } },
      session: {
        getUserId: () => 'user-a', getServerId: () => 'server-a', getEpoch: () => session.epoch,
        isCurrent: epoch => epoch === session.epoch, onUserChange: (id, fn) => changes.set(id, fn),
      },
      tagCacheStore: {
        ENTRY_SCHEMA: 7,
        available: () => true,
        getMeta: () => meta.promise,
        getMany: async (scope, wanted) => ({ entries: new Map(wanted.filter(id => storedEntries[id]).map(id => [id, storedEntries[id]])), meta: copy }),
        clearScope: () => options.clearScope ?? Promise.resolve(),
        clearOtherScopes: async () => {},
        beginFullWrite: async () => false, putManyIfOwner: async () => false, commitFullWrite: async () => false,
        applyDelta: async () => true,
      },
    },
  });
  t.after(() => h.close());
  h.load('tags/tag-pipeline.js');
  const pipeline = h.JE.tagPipeline;
  pipeline.registerRenderer('probe', {
    isEnabled: () => true,
    render: (host, item) => drawn.push(['batch', item.Id]),
    renderFromServerCache: (host, entry, id) => drawn.push(['cache', id]),
    ...(options.local ? { renderFromCache: (host, id) => options.local.includes(id) && drawn.push(['local', id]) > 0 } : {}),
  });
  /** Run every idle slice queued so far. */
  const runIdle = () => { for (let i = 0; i < 50 && idle.length; i++) idle.shift()({ timeRemaining: () => 50, didTimeout: false }); };
  return {
    pipeline, meta, calls, timers, changes, session,
    runIdle,
    /** Let promise chains and the idle slices they queue run out. */
    async flush() { for (let i = 0; i < 10; i++) { runIdle(); await settle(); } },
    /** Fire the pending timers of one delay (150: the batch fetch debounce; 750: the restore hold's bound). */
    fire(ms) { for (const [id, timer] of [...timers]) if (timer.ms === ms) { timers.delete(id); timer.fn(); } },
    /** @returns {boolean} Whether a timer of this delay is pending. */
    pending(ms) { return [...timers.values()].some(timer => timer.ms === ms); },
    /** @returns {string[][]} The ids of each POST /tag-data. */
    tagDataPosts() { return calls.filter(c => c.url.includes('/tag-data/')).map(c => JSON.parse(c.data)); },
    /** @param {'batch'|'cache'|'local'} how @returns {string[]} The distinct ids drawn that way. */
    drawnBy(how) { return [...new Set(drawn.filter(([way]) => way === how).map(([, id]) => id))].sort(); },
  };
}

test('cards scanned while the restore reads the stored copy\'s record wait for it and draw from the copy, without /tag-data', async t => {
  const h = restoreHarness(t);
  h.pipeline.initialize();
  // The page's cards are scanned before getMeta answers (a full page load).
  h.pipeline.scheduleScan(); h.runIdle(); await settle();
  h.fire(150);
  assert.deepEqual(h.tagDataPosts(), [], 'no batch request while the restore decides');
  assert.ok(h.pending(750), 'the hold is bounded');
  h.meta.resolve(copy);
  await h.flush(); h.fire(150); await h.flush();
  assert.ok(h.calls.some(c => c.url.includes('since=40')), 'the delta confirmed the copy');
  assert.deepEqual(h.tagDataPosts(), [], 'no card was sent to the batch route');
  assert.deepEqual(h.drawnBy('batch'), []);
  assert.deepEqual(h.drawnBy('cache'), ids, 'every card drawn from the stored copy');
  assert.equal(h.pending(750), false, 'the decision cleared the bound');
});

test('parent facts asked for while the restore decides come from the stored copy, without /tag-data', async t => {
  const h = restoreHarness(t);
  h.pipeline.initialize();
  const facts = h.pipeline.lookupItemFacts([series]);
  await h.flush();
  assert.deepEqual(h.tagDataPosts(), [], 'nothing fetched before the decision');
  h.meta.resolve(copy);
  await facts;
  assert.deepEqual(h.tagDataPosts(), [], 'the restore\'s own generation bump is not a replacement');
  assert.equal(h.pipeline.peekItemFacts(series)?.Status, 'Ended');
});

test('a restore that never answers holds the cards for at most its bound, then they take the batch route', async t => {
  const h = restoreHarness(t);
  h.pipeline.initialize();
  h.pipeline.scheduleScan(); h.runIdle(); await settle();
  h.fire(150);
  assert.deepEqual(h.tagDataPosts(), []);
  h.fire(750);
  await h.flush(); h.fire(150); await h.flush();
  assert.deepEqual(h.tagDataPosts().flat().sort(), ids, 'fetched exactly as without a stored copy');
  assert.deepEqual(h.drawnBy('batch'), ids);
});

test('without a stored copy, cards scanned during the full download still take the batch route', async t => {
  const h = restoreHarness(t, { full: deferred().promise });
  h.pipeline.initialize();
  h.pipeline.scheduleScan(); h.runIdle(); await settle();
  h.meta.resolve(null);
  await h.flush(); h.fire(150); await h.flush();
  assert.ok(h.calls.some(c => c.url.includes('/tag-cache/') && !c.url.includes('since=')), 'the full download is on its way');
  assert.deepEqual(h.tagDataPosts().flat().sort(), ids);
  assert.deepEqual(h.drawnBy('batch'), ids);
  assert.equal(h.pending(750), false);
});

test('a stored copy dropped as outdated lets held cards go before its clear finishes', async t => {
  // The clear never finishes: only the decision itself may release the cards.
  const h = restoreHarness(t, { clearScope: deferred().promise });
  h.pipeline.initialize();
  h.pipeline.scheduleScan(); h.runIdle(); await settle();
  h.meta.resolve({ ...copy, schema: 6 });
  await h.flush(); h.fire(150); await h.flush();
  assert.deepEqual(h.tagDataPosts().flat().sort(), ids);
  assert.deepEqual(h.drawnBy('batch'), ids);
  assert.equal(h.pending(750), false);
});

test('a user switch while the restore decides answers held lookups at once and discards the old copy', async t => {
  const h = restoreHarness(t);
  h.pipeline.initialize();
  const lookup = h.pipeline.lookupServerEntries([ids[0]]);
  h.session.epoch++;
  h.changes.get('tag-pipeline')({ userId: 'user-b' });
  assert.equal((await lookup).size, 0, 'answered without the outgoing user\'s copy');
  assert.equal(h.pending(750), false, 'without waiting for the bound');
  h.meta.resolve(copy);
  await h.flush();
  assert.equal(h.calls.some(c => c.url.includes('since=40')), false, 'the outgoing user\'s copy is never confirmed');
  assert.equal(h.pipeline.peekServerEntry(ids[0]), null);
});

test('cards scanned after the copy is restored still wait for its confirmation and draw from it', async t => {
  const h = restoreHarness(t);
  h.meta.resolve(copy);
  h.pipeline.initialize();
  // The decision lands before the first scan (registering the renderer queued one).
  await settle();
  await h.flush(); h.fire(150); await h.flush();
  assert.deepEqual(h.tagDataPosts(), []);
  assert.deepEqual(h.drawnBy('cache'), ids);
  assert.deepEqual(h.drawnBy('batch'), []);
});

// Review round 1: what happens to cards held since before the decision when the copy is not confirmed quickly.
/** A delta saying the server rebuilt its cache since the stored copy (version 3 there). */
const rebuilt = () => ({ items: {}, count: 0, version: 4, timestamp: 50, filterRevision: 'all', servedAt: 60 });

test('cards held before the decision take the batch route once the bound passes while an outdated copy is replaced', async t => {
  // The replacement download is still on its way (seconds on a large library).
  const h = restoreHarness(t, { delta: rebuilt, full: deferred().promise });
  h.pipeline.initialize();
  h.pipeline.scheduleScan(); h.runIdle(); await settle();
  h.meta.resolve(copy);
  await h.flush(); h.fire(150); await h.flush();
  assert.ok(h.calls.some(c => c.url.includes('since=40')), 'the delta answered');
  assert.ok(h.calls.some(c => c.url.includes('/tag-cache/') && !c.url.includes('since=')), 'the replacement download is on its way');
  assert.deepEqual(h.tagDataPosts(), [], 'still within the bound');
  h.fire(750);
  await h.flush(); h.fire(150); await h.flush();
  assert.deepEqual(h.tagDataPosts().flat().sort(), ids, 'fetched as without the hold');
  assert.deepEqual(h.drawnBy('batch'), ids);
});

test('cards held before the decision take the batch route once the bound passes when the confirming delta never answers', async t => {
  const h = restoreHarness(t, { delta: () => deferred().promise });
  h.pipeline.initialize();
  h.pipeline.scheduleScan(); h.runIdle(); await settle();
  h.meta.resolve(copy);
  await h.flush(); h.fire(150); await h.flush();
  assert.ok(h.calls.some(c => c.url.includes('since=40')));
  assert.deepEqual(h.tagDataPosts(), []);
  h.fire(750);
  await h.flush(); h.fire(150); await h.flush();
  assert.deepEqual(h.tagDataPosts().flat().sort(), ids);
  assert.deepEqual(h.drawnBy('batch'), ids);
});

test('parent facts held before the decision are fetched once the bound passes while an outdated copy is replaced', async t => {
  const h = restoreHarness(t, { delta: rebuilt, full: deferred().promise, tagData: { [series]: { Type: 'Series', Status: 'Continuing' } } });
  h.pipeline.initialize();
  const facts = h.pipeline.lookupItemFacts([series]);
  h.meta.resolve(copy);
  await h.flush();
  assert.deepEqual(h.tagDataPosts(), []);
  h.fire(750);
  await facts;
  assert.deepEqual(h.tagDataPosts(), [[series]]);
  assert.equal(h.pipeline.peekItemFacts(series)?.Status, 'Continuing');
});

test('a failed confirming delta sends the held cards to the batch route at once', async t => {
  const h = restoreHarness(t, { delta: () => Promise.reject(Object.assign(new Error('offline'), { status: 0 })) });
  h.pipeline.initialize();
  h.pipeline.scheduleScan(); h.runIdle(); await settle();
  h.meta.resolve(copy);
  await h.flush(); h.fire(150); await h.flush();
  assert.deepEqual(h.tagDataPosts().flat().sort(), ids, 'without waiting for the bound');
  assert.deepEqual(h.drawnBy('batch'), ids);
  assert.equal(h.pending(750), false);
});

test('with the browser tag cache kept beside the server cache, early cards still draw from it at once, without /tag-data', async t => {
  // Turning the server cache off turns this on, and turning the server cache back on leaves it on.
  const h = restoreHarness(t, { pluginConfig: { EnableTagsLocalStorageFallback: true }, local: ids });
  h.pipeline.initialize();
  h.pipeline.scheduleScan(); h.runIdle(); await settle();
  assert.deepEqual(h.drawnBy('local'), ids, 'drawn before the restore decides');
  assert.equal(h.pending(750), false, 'nothing held');
  h.fire(150);
  h.meta.resolve(copy);
  await h.flush(); h.fire(150); await h.flush();
  assert.deepEqual(h.tagDataPosts(), []);
  assert.deepEqual(h.drawnBy('batch'), []);
});

test('a parent the stored copy lacks is fetched once, after the copy is confirmed', async t => {
  const parent = 'd'.repeat(32);
  const h = restoreHarness(t, { tagData: { [parent]: { Type: 'Series', Status: 'Continuing' } } });
  h.pipeline.initialize();
  const facts = h.pipeline.lookupItemFacts([parent]);
  await h.flush();
  assert.deepEqual(h.tagDataPosts(), [], 'nothing fetched before the decision');
  h.meta.resolve(copy);
  await facts;
  assert.ok(h.calls.some(c => c.url.includes('since=40')), 'the copy was confirmed first');
  assert.deepEqual(h.tagDataPosts(), [[parent]], 'the restore\'s own install is not taken for a replacement');
  assert.equal(h.pipeline.peekItemFacts(parent)?.Status, 'Continuing');
});

test('an admin clear lets held cards go before the stored copy\'s clear finishes', async t => {
  const h = restoreHarness(t, { clearScope: deferred().promise, pluginConfig: { ClearLocalStorageTimestamp: 100 } });
  h.pipeline.initialize();
  h.pipeline.scheduleScan(); h.runIdle(); await settle();
  h.meta.resolve(copy);
  await h.flush(); h.fire(150); await h.flush();
  assert.deepEqual(h.tagDataPosts().flat().sort(), ids);
  assert.deepEqual(h.drawnBy('batch'), ids);
  assert.equal(h.pending(750), false);
});

test('a restore that decides after the bound confirms its copy without fetching the batch-drawn cards again', async t => {
  const h = restoreHarness(t);
  h.pipeline.initialize();
  h.pipeline.scheduleScan(); h.runIdle(); await settle();
  h.fire(750);
  await h.flush(); h.fire(150); await h.flush();
  assert.deepEqual(h.tagDataPosts().flat().sort(), ids);
  h.meta.resolve(copy);
  await h.flush(); h.fire(150); await h.flush();
  assert.ok(h.calls.some(c => c.url.includes('since=40')), 'the late restore installed and confirmed the copy');
  assert.equal(h.tagDataPosts().length, 1, 'no second batch request');
  assert.equal(h.pending(750), false);
});
