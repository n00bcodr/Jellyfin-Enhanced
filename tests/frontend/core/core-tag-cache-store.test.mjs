import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';

/**
 * A minimal in-memory IndexedDB: one database, object stores with out-of-line keys or a key path, get, put,
 * delete and getAllKeys/getAll by key or key range, and transactions that complete once their requests (and
 * the ones those issue) have run. Enough of the API for tags/tag-cache-store.js; values are cloned on the way
 * in and out, as IndexedDB does.
 * @returns {{indexedDB: object, IDBKeyRange: Function, data: Map<string, {keyPath?: string, records: Map<string, *>}>}}
 */
function fakeIndexedDB() {
  const data = new Map();
  class KeyRange {
    constructor(lower, upper, lowerOpen, upperOpen) { Object.assign(this, { lower, upper, lowerOpen, upperOpen }); }
    static bound(lower, upper, lowerOpen = false, upperOpen = false) { return new KeyRange(lower, upper, lowerOpen, upperOpen); }
    static upperBound(upper, open = false) { return new KeyRange(undefined, upper, false, open); }
    static lowerBound(lower, open = false) { return new KeyRange(lower, undefined, open, false); }
    includes(key) {
      if (this.lower !== undefined && (this.lowerOpen ? key <= this.lower : key < this.lower)) return false;
      return !(this.upper !== undefined && (this.upperOpen ? key >= this.upper : key > this.upper));
    }
  }
  const matches = (query, key) => query === undefined || (query instanceof KeyRange ? query.includes(key) : key === query);
  const sortedKeys = (records, query) => [...records.keys()].filter(key => matches(query, key)).sort();
  const db = {
    objectStoreNames: { contains: name => data.has(name) },
    createObjectStore(name, options = {}) { data.set(name, { keyPath: options.keyPath, records: new Map() }); },
    close() {},
    transaction() {
      const tx = { oncomplete: null, onerror: null, onabort: null, error: null };
      let pending = 0;
      let done = false;
      // Completes in a later task, once no request is pending (requests run as microtasks, as IDB's do before it commits).
      const finish = () => setTimeout(() => { if (pending === 0 && !done) { done = true; tx.oncomplete?.(); } }, 0);
      const request = run => {
        const req = { result: undefined, error: null, onsuccess: null, onerror: null };
        pending++;
        queueMicrotask(() => {
          req.result = run();
          pending--;
          req.onsuccess?.({ target: req });
          if (pending === 0) finish();
        });
        return req;
      };
      tx.objectStore = name => {
        const { keyPath, records } = data.get(name);
        return {
          get: key => request(() => structuredClone(records.get(key))),
          put: (value, key) => request(() => { records.set(key ?? value[keyPath], structuredClone(value)); }),
          delete: query => request(() => { for (const key of sortedKeys(records, query)) records.delete(key); }),
          getAllKeys: query => request(() => sortedKeys(records, query)),
          getAll: query => request(() => sortedKeys(records, query).map(key => structuredClone(records.get(key)))),
        };
      };
      finish();
      return tx;
    },
  };
  const indexedDB = {
    open() {
      const req = { result: db, error: null, onsuccess: null, onerror: null, onblocked: null, onupgradeneeded: null };
      setTimeout(() => { if (data.size === 0) req.onupgradeneeded?.(); req.onsuccess?.(); }, 0);
      return req;
    },
  };
  return { indexedDB, IDBKeyRange: KeyRange, data };
}

/** The real store over the in-memory IndexedDB, holding a complete copy of three entries at cursor 50 (filter r1). */
async function storeWithCopy(t) {
  const fake = fakeIndexedDB();
  const h = createHarness({ globals: { indexedDB: fake.indexedDB, IDBKeyRange: fake.IDBKeyRange } });
  t.after(() => h.close());
  h.load('tags/tag-cache-store.js');
  const store = h.JE.tagCacheStore;
  const scope = 'server-a:user-a';
  assert.equal(await store.beginFullWrite(scope, 'full', { servedAt: 60 }), true);
  assert.equal(await store.putManyIfOwner(scope, 'full', [['g1', episode(0)], ['g2', episode(0)], ['m', { Type: 'Movie', LastUpdated: 30, v: 0 }]]), true);
  assert.equal(await store.commitFullWrite(scope, 'full', { schema: 1, version: 4, timestamp: 50, filterRevision: 'r1', filterBase: 'b1', count: 3, clearStamp: 0, servedAt: 60, savedAt: 1 }), true);
  let cursor = 50;
  return {
    store, scope,
    meta: () => fake.data.get('tagCacheMeta').records.get(scope),
    stored: id => fake.data.get('tagCacheItems').records.get(`${scope}|${id}`),
    cursor: () => cursor,
    /** Apply a delta on top of the current cursor; on success the cursor moves on by 10. */
    async delta(entries, strip, base = { timestamp: cursor, version: 4, filterRevision: 'r1' }) {
      const applied = await store.applyDelta(scope, base, entries, base.timestamp + 10, 100 + base.timestamp, [], strip);
      if (applied) cursor = base.timestamp + 10;
      return applied;
    },
  };
}

/** A guarded episode: LastUpdated 10, before every cursor here, so it is in a delta only as a rider. */
function episode(version, extra = {}) {
  return { Type: 'Episode', SeriesId: 's', LastUpdated: 10, v: version, ...extra };
}

test('a full write states no rider digest, and a delta written in full records its own', async t => {
  const copy = await storeWithCopy(t);
  assert.equal(copy.meta().stripState, undefined);
  // An older delta answer (no digest): written as before, nothing recorded.
  assert.equal(await copy.delta([['g1', episode(1)], ['g2', episode(1)]], undefined), true);
  assert.equal(copy.stored('g1').v, 1);
  assert.equal(copy.meta().stripState, undefined);
  assert.equal(copy.meta().timestamp, 60);
  // Every rider under a digest: all written, the digest recorded with the cursor.
  assert.equal(await copy.delta([['g1', episode(2)], ['g2', episode(2)]], { state: 's1:a', omitted: false }), true);
  assert.deepEqual([copy.stored('g1').v, copy.stored('g2').v], [2, 2]);
  assert.equal(copy.meta().stripState, 's1:a');
  assert.equal(copy.meta().timestamp, 70);
});

test('riders the copy already holds under the same digest are not written again; what changed since the cursor is', async t => {
  const copy = await storeWithCopy(t);
  await copy.delta([['g1', episode(1)], ['g2', episode(1)]], { state: 's1:a', omitted: false });
  // The next page load's first delta carries every rider again under the same digest (the same bytes; marked
  // here so a write would show), plus a guarded entry and a movie updated since the cursor.
  const since = copy.cursor();
  assert.equal(await copy.delta([['g1', episode(9)], ['g2', episode(2, { LastUpdated: since + 5 })], ['m', { Type: 'Movie', LastUpdated: since + 5, v: 2 }]], { state: 's1:a', omitted: false }), true);
  assert.equal(copy.stored('g1').v, 1, 'the rider already held is not written again');
  assert.equal(copy.stored('g2').v, 2, 'a guarded entry updated since the cursor is written');
  assert.equal(copy.stored('m').v, 2);
  assert.equal(copy.meta().stripState, 's1:a');
  // Riders left out by the server under the digest the copy has: the digest stays.
  assert.equal(await copy.delta([['m', { Type: 'Movie', LastUpdated: copy.cursor() + 5, v: 3 }]], { state: 's1:a', omitted: true }), true);
  assert.equal(copy.stored('m').v, 3);
  assert.equal(copy.meta().stripState, 's1:a');
});

test('a digest the copy does not hold its riders under is never recorded or used to skip a write', async t => {
  const copy = await storeWithCopy(t);
  await copy.delta([['g1', episode(1)], ['g2', episode(1)]], { state: 's1:a', omitted: false });
  // Riders left out under another digest (another tab's memory): the copy's riders are not what it describes.
  assert.equal(await copy.delta([['m', { Type: 'Movie', LastUpdated: copy.cursor() + 5, v: 2 }]], { state: 's1:b', omitted: true }), true);
  assert.equal(copy.meta().stripState, undefined);
  // So a later delta under that digest writes every rider again, then records it.
  assert.equal(await copy.delta([['g1', episode(3)], ['g2', episode(3)]], { state: 's1:b', omitted: false }), true);
  assert.deepEqual([copy.stored('g1').v, copy.stored('g2').v], [3, 3]);
  assert.equal(copy.meta().stripState, 's1:b');
  // A different digest with every rider: all written, the new digest recorded.
  assert.equal(await copy.delta([['g1', episode(4)], ['g2', episode(4)]], { state: 's1:c', omitted: false }), true);
  assert.deepEqual([copy.stored('g1').v, copy.stored('g2').v], [4, 4]);
  assert.equal(copy.meta().stripState, 's1:c');
  // A delta for another cursor writes nothing and leaves the digest.
  assert.equal(await copy.delta([['g1', episode(5)]], { state: 's1:c', omitted: false }, { timestamp: 1, version: 4, filterRevision: 'r1' }), false);
  assert.equal(copy.stored('g1').v, 4);
  assert.equal(copy.meta().stripState, 's1:c');
  // A delta with no digest drops it.
  assert.equal(await copy.delta([], null), true);
  assert.equal(copy.meta().stripState, undefined);
});

test('a write that did not record the digest (a tab still running an older client) unbinds it', async t => {
  const copy = await storeWithCopy(t);
  await copy.delta([['g1', episode(1)], ['g2', episode(1)]], { state: 's1:a', omitted: false });
  assert.equal(copy.meta().stripSavedAt, copy.meta().savedAt);
  // An older client's delta: it writes riders of its own and keeps the fields it does not know, at the same cursor.
  copy.stored('g1').v = 7;
  copy.meta().savedAt += 1;
  assert.equal(copy.meta().stripState, 's1:a');
  // So the next delta under that digest writes every rider again, and binds the digest to its own write.
  assert.equal(await copy.delta([['g1', episode(2)], ['g2', episode(2)]], { state: 's1:a', omitted: false }), true);
  assert.deepEqual([copy.stored('g1').v, copy.stored('g2').v], [2, 2]);
  assert.equal(copy.meta().stripState, 's1:a');
  assert.equal(copy.meta().stripSavedAt, copy.meta().savedAt);
  // Riders left out against an unbound digest drop it.
  copy.meta().savedAt += 1;
  assert.equal(await copy.delta([], { state: 's1:a', omitted: true }), true);
  assert.equal(copy.meta().stripState, undefined);
  assert.equal(copy.meta().stripSavedAt, undefined);
});

test('an access reconcile rewrites the guarded entries and drops the digest', async t => {
  const copy = await storeWithCopy(t);
  await copy.delta([['g1', episode(1)], ['g2', episode(1)]], { state: 's1:a', omitted: false });
  const base = { timestamp: copy.cursor(), version: 4, filterRevision: 'r1' };
  const outcome = await copy.store.reconcileAccess(copy.scope, base, { timestamp: base.timestamp + 10, servedAt: 200, filterRevision: 'r2', filterBase: 'b1' },
    [['g1', episode(2)], ['g2', episode(2)]], [], new Set(['g1', 'g2']));
  assert.equal(outcome.applied, true);
  // Copied out of the harness's realm, whose arrays have another prototype.
  assert.deepEqual([...outcome.dropped], ['m']);
  assert.equal(copy.stored('g1').v, 2);
  assert.equal(copy.meta().filterRevision, 'r2');
  assert.equal(copy.meta().stripState, undefined);
  assert.equal(copy.meta().stripSavedAt, undefined);
});
