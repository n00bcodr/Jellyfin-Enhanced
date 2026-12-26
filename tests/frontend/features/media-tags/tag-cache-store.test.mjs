import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../../helpers/harness.mjs';

/**
 * IndexedDB as far as the tag store uses it: databases with a version and named stores, a refusal to open one with
 * a lower version than it has, and upgrades. `databases` is what the browser keeps when the page or the plugin changes.
 */
function browserDatabases(databases = new Map()) {
  const later = (request, event) => { queueMicrotask(() => request[event]?.()); return request; };
  const below = (range, key) => (range.lower === undefined || key >= range.lower) && (range.upper === undefined || (range.open ? key < range.upper : key <= range.upper));
  const open = (name, version) => {
    const kept = databases.get(name) ?? { version: 0, stores: {} }, request = {};
    if (version < kept.version) { request.error = Object.assign(new Error(`The requested version (${version}) is less than the existing version (${kept.version}).`), { name: 'VersionError' }); return later(request, 'onerror'); }
    request.result = {
      objectStoreNames: { contains: store => store in kept.stores },
      createObjectStore: (store, options = {}) => { kept.stores[store] = { keyPath: options.keyPath ?? null, rows: new Map() }; },
      deleteObjectStore: store => { delete kept.stores[store]; },
      transaction: names => {
        for (const store of [names].flat()) if (!(store in kept.stores)) throw new Error(`NotFoundError: ${store}`);
        const tx = { objectStore: store => ({
          clear: () => kept.stores[store].rows.clear(),
          put: (value, key) => kept.stores[store].rows.set(key ?? value[kept.stores[store].keyPath], value),
          delete: range => { for (const key of [...kept.stores[store].rows.keys()]) if (below(range, key)) kept.stores[store].rows.delete(key); },
        }) };
        return later(tx, 'oncomplete');
      },
    };
    const upgrade = version > kept.version; kept.version = version; databases.set(name, kept);
    queueMicrotask(() => { if (upgrade) request.onupgradeneeded?.(); request.onsuccess?.(); });
    return request;
  };
  return { databases, indexedDB: { open }, IDBKeyRange: { upperBound: (upper, isOpen) => ({ upper, open: isOpen }), lowerBound: lower => ({ lower }) } };
}

/** The four stores of 12.19 (js/tags/tag-cache-store.js, version 3), opened and used as its client does. */
async function openAs1219({ indexedDB }) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('JellyfinEnhanced', 3);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('tagCacheMeta')) db.createObjectStore('tagCacheMeta', { keyPath: 'scope' });
      for (const name of ['tagCacheItems', 'posterColours', 'directPlay']) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function visit(browser) {
  const h = createHarness({ globals: { indexedDB: browser.indexedDB, IDBKeyRange: browser.IDBKeyRange } });
  try {
    h.load('tags/tag-cache-store.js');
    await h.JE.tagCacheStore.clearOtherScopes('server:user');
    assert.equal(h.JE.tagCacheStore.available(), true);
  } finally { h.close(); }
}

test('after going back to 12.19 the browser opens its tag store again, with every store that release uses', async () => {
  const browser = browserDatabases();
  await visit(browser);
  const db = await openAs1219(browser);
  db.transaction(['tagCacheMeta', 'tagCacheItems'], 'readwrite').objectStore('tagCacheMeta').put({ scope: 'server:user', version: 1 });
  assert.deepEqual([...browser.databases.get('JellyfinEnhanced').stores.tagCacheMeta.rows.keys()], ['server:user']);
});

test('the copy of the whole library that 12.19 left in the browser is emptied, what is still used stays', async () => {
  const browser = browserDatabases();
  const db = await openAs1219(browser);
  const write = db.transaction(['tagCacheMeta', 'tagCacheItems', 'posterColours'], 'readwrite');
  write.objectStore('tagCacheMeta').put({ scope: 'server:user' });
  write.objectStore('tagCacheItems').put({ Type: 'Movie' }, 'server:user|item');
  write.objectStore('posterColours').put({ d: null, t: 1 }, 'server:user|1|art');
  await visit(browser);
  const { stores } = browser.databases.get('JellyfinEnhanced');
  assert.equal(stores.tagCacheMeta?.rows.size ?? 0, 0);
  assert.equal(stores.tagCacheItems?.rows.size ?? 0, 0);
  assert.deepEqual([...stores.posterColours.rows.keys()], ['server:user|1|art']);
});
