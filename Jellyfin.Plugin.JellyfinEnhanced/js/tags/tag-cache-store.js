(() => {
"use strict";
(() => {
  // client/src/host/context.ts
  function sharedModule(id) {
    const namespace = window.JellyfinEnhanced?.core?.sharedModules?.[id];
    if (!namespace) throw new Error(`${id} is not in JE.core.sharedModules: load its provider first (client/shared-modules.json)`);
    return namespace;
  }
  function sharedExport(namespace, name) {
    return namespace[name];
  }

  // client/generated-shared/stub/client/src/features/media-tags/host.ts
  var shared = /* @__PURE__ */ sharedModule("features/media-tags/host");
  var export5 = /* @__PURE__ */ sharedExport(shared, "tagRuntimeHost");

  // client/generated-shared/stub/client/src/features/media-tags/pipeline/dto.ts
  var shared2 = /* @__PURE__ */ sharedModule("features/media-tags/pipeline/dto");
  var export52 = /* @__PURE__ */ sharedExport(shared2, "isRecord");

  // client/src/features/media-tags/pipeline/tag-cache-store.ts
  function createTagCacheStore() {
    const logPrefix = "🪼 Jellyfin Enhanced [TagCacheStore]:";
    const DB_NAME = "JellyfinEnhanced";
    const DB_VERSION = 3;
    const OLD_STORES = { tagCacheMeta: { keyPath: "scope" }, tagCacheItems: void 0 };
    const COLOUR_STORE = "posterColours";
    const DIRECT_PLAY_STORE = "directPlay";
    const KEY_SEP = "|";
    let dbPromise = null;
    let unavailable = false;
    function available() {
      if (unavailable) return false;
      try {
        return typeof indexedDB !== "undefined" && indexedDB !== null;
      } catch {
        return false;
      }
    }
    function markUnavailable(err) {
      if (unavailable) return;
      unavailable = true;
      dbPromise = null;
      console.warn(`${logPrefix} IndexedDB unavailable, keeping poster colours and direct-play answers in memory only:`, err);
    }
    function openDb() {
      if (!available()) return Promise.reject(new Error("IndexedDB unavailable"));
      if (dbPromise) return dbPromise;
      const opening = new Promise((resolve, reject) => {
        let request;
        try {
          request = indexedDB.open(DB_NAME, DB_VERSION);
        } catch (err) {
          reject(err);
          return;
        }
        request.onupgradeneeded = () => {
          const db = request.result;
          for (const [name, options] of Object.entries({ ...OLD_STORES, [COLOUR_STORE]: void 0, [DIRECT_PLAY_STORE]: void 0 }))
            if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, options);
        };
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => {
            db.close();
            dbPromise = null;
          };
          resolve(db);
        };
        request.onerror = () => reject(request.error || new Error("IndexedDB open failed"));
        request.onblocked = () => reject(new Error("IndexedDB open blocked"));
      });
      dbPromise = opening;
      opening.catch((err) => {
        dbPromise = null;
        markUnavailable(err);
      });
      return opening;
    }
    function settle(request) {
      return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("IndexedDB request failed"));
      });
    }
    function committed(tx) {
      return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed"));
        tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
      }).catch((err) => {
        markUnavailable(err);
        throw err;
      });
    }
    function scopeRange(scope) {
      return IDBKeyRange.bound(scope + KEY_SEP, scope + KEY_SEP + "￿");
    }
    async function clearOtherScopes(scope) {
      const db = await openDb();
      const old = Object.keys(OLD_STORES);
      const tx = db.transaction([COLOUR_STORE, DIRECT_PLAY_STORE, ...old], "readwrite");
      for (const name of old) tx.objectStore(name).clear();
      for (const store of [tx.objectStore(COLOUR_STORE), tx.objectStore(DIRECT_PLAY_STORE)]) {
        store.delete(IDBKeyRange.upperBound(scope + KEY_SEP, true));
        store.delete(IDBKeyRange.lowerBound(scope + KEY_SEP + "￿", true));
      }
      await committed(tx);
    }
    async function dropOldest(store, scope, cap) {
      const range = scopeRange(scope);
      const keys = await settle(store.getAllKeys(range));
      if (keys.length <= cap) return;
      const values = await settle(store.getAll(range));
      keys.map((key, i) => {
        const value = values[i];
        return { key, t: export52(value) ? Number(value.t) || 0 : 0 };
      }).sort((a, b) => a.t - b.t).slice(0, keys.length - cap).forEach(({ key }) => store.delete(key));
    }
    async function getPosterColours(scope, algorithm) {
      const prefix = `${scope}${KEY_SEP}${algorithm}${KEY_SEP}`;
      const db = await openDb();
      const tx = db.transaction(COLOUR_STORE, "readonly");
      const range = IDBKeyRange.bound(prefix, prefix + "￿");
      const store = tx.objectStore(COLOUR_STORE);
      const keysRequest = store.getAllKeys(range);
      const valuesRequest = store.getAll(range);
      await committed(tx);
      const out = /* @__PURE__ */ new Map();
      keysRequest.result.forEach((key, i) => {
        const value = valuesRequest.result[i];
        if (!export52(value)) return;
        const colour = readColour(value.d);
        if (colour !== void 0) out.set(String(key).slice(prefix.length), colour);
      });
      return out;
    }
    async function putPosterColours(scope, algorithm, colours, cap) {
      const prefix = `${scope}${KEY_SEP}${algorithm}${KEY_SEP}`;
      const db = await openDb();
      const tx = db.transaction(COLOUR_STORE, "readwrite");
      const store = tx.objectStore(COLOUR_STORE);
      const now = Date.now();
      for (const [key, d] of colours) store.put({ d, t: now }, prefix + key);
      await dropOldest(store, scope, cap);
      await committed(tx);
    }
    async function getDirectPlay(scope, hash) {
      const prefix = `${scope}${KEY_SEP}${hash}${KEY_SEP}`;
      const db = await openDb();
      const tx = db.transaction(DIRECT_PLAY_STORE, "readonly");
      const range = IDBKeyRange.bound(prefix, prefix + "￿");
      const store = tx.objectStore(DIRECT_PLAY_STORE);
      const keysRequest = store.getAllKeys(range);
      const valuesRequest = store.getAll(range);
      await committed(tx);
      const out = /* @__PURE__ */ new Map();
      keysRequest.result.forEach((key, i) => {
        const value = valuesRequest.result[i];
        if (!export52(value) || !export52(value.r) || typeof value.t !== "number") return;
        out.set(String(key).slice(prefix.length), { ...value, r: value.r, t: value.t });
      });
      return out;
    }
    async function putDirectPlay(scope, hash, answers, cap) {
      const prefix = `${scope}${KEY_SEP}${hash}${KEY_SEP}`;
      const db = await openDb();
      const tx = db.transaction(DIRECT_PLAY_STORE, "readwrite");
      const store = tx.objectStore(DIRECT_PLAY_STORE);
      for (const [id, value] of answers) store.put({ r: value.r, t: value.t, m: value.m }, prefix + id);
      await dropOldest(store, scope, cap);
      await committed(tx);
    }
    return {
      available,
      clearOtherScopes,
      getPosterColours,
      putPosterColours,
      getDirectPlay,
      putDirectPlay
    };
  }
  function readColour(value) {
    if (value === null) return null;
    if (!Array.isArray(value) || value.length !== 3) return void 0;
    const [r, g, b] = value;
    return typeof r === "number" && typeof g === "number" && typeof b === "number" ? [r, g, b] : void 0;
  }

  // client/src/features/media-tags/pipeline/tag-cache-store-entry.ts
  export5().tagCacheStore = createTagCacheStore();
})();
})();
//# sourceMappingURL=tag-cache-store.js.map
