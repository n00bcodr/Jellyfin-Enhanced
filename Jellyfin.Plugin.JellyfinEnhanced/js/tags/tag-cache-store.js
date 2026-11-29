// /js/tags/tag-cache-store.js
// Persisted copy of the server tag cache, in IndexedDB, so a page load renders
// tags from the browser's own copy and only fetches what changed since
// (tags/tag-pipeline.js owns the loading and refresh logic; this module is the
// storage). Entries are stored one record per item under a scope of
// `${serverId}:${userId}`: the server strips the payload for the user who
// fetched it (Spoiler Guard), so one user's copy must never serve another, and
// other scopes are deleted when a scope opens so a shared browser doesn't keep
// another account's data around.
//
// Several tabs can share one copy. Every write that depends on what is stored
// checks it inside the same transaction: snapshots are ordered by when the
// server captured them (servedAt, the server's clock — the cache version can
// go back after a restart restores an older on-disk cache, the capture time
// doesn't); a full rewrite only replaces a snapshot that isn't newer and
// claims the scope with a token (a "pending" meta record) that
// each of its slices and its final meta check, and a delta only applies on top
// of exactly the cursor, version and filter revision it was fetched against. A
// tab holding older data therefore can never roll the copy back, and readers
// get the meta record with their entries to check they match what they confirmed.
//
// Every operation resolves to "nothing stored" or rejects on failure, and the
// first failure (no IndexedDB, private mode, quota, corrupt database) marks the
// store unavailable for the rest of the session — the pipeline then behaves
// exactly as it did before this module existed: one full download per page
// load, held in memory only.
//
// It also keeps the Poster Tag Styles preset's artwork colours
// (tags/tag-poster-colours.js) and the direct-play answers
// (tags/tag-direct-play.js): one small record per artwork or item and device
// profile, in the same scopes, capped, and cleared with the other scopes' data.
//
// Public surface: JE.tagCacheStore { ENTRY_SCHEMA, available, getMeta, getMany,
// beginFullWrite, putManyIfOwner, commitFullWrite, applyDelta, reconcileAccess, clearScope,
// clearOtherScopes, getPosterColours, putPosterColours, getDirectPlay,
// putDirectPlay }.
(function(JE) {
    'use strict';

    const logPrefix = '🪼 Jellyfin Enhanced [TagCacheStore]:';
    const DB_NAME = 'JellyfinEnhanced';
    // 2 added the poster colour store, 3 the direct-play store (older databases upgrade in place).
    const DB_VERSION = 3;
    // One record per scope: { scope, version, timestamp, filterRevision, count,
    // clearStamp, servedAt, savedAt, stripState?, stripSavedAt? } once complete, or { scope, pending,
    // servedAt } while a full rewrite owns it (never restored). stripState: see applyDelta.
    const META_STORE = 'tagCacheMeta';
    // One record per entry, keyed `${scope}|${itemId}` so a scope is one key range.
    const ITEM_STORE = 'tagCacheItems';
    // Poster preset colours: { d: [r, g, b] | null, t: savedAt }, keyed
    // `${scope}|${algorithm}|${artwork key}`.
    const COLOUR_STORE = 'posterColours';
    // Direct-play answers: { r: result, t: savedAt }, keyed
    // `${scope}|${profile hash}|${itemId}`.
    const DIRECT_PLAY_STORE = 'directPlay';
    const KEY_SEP = '|';
    // The server's tag-cache entry schema (TagCacheService
    // CurrentCacheSchemaVersion) the stored entries were written with; a copy
    // from another schema is never restored.
    const ENTRY_SCHEMA = 52;
    // A budgeted slice (putManyIfOwner) always writes this many entries, and
    // looks at the clock every few puts after that.
    const BUDGET_MIN_PUTS = 16;
    const BUDGET_CHECK_EVERY = 4;

    /** @type {Promise<IDBDatabase>|null} */
    let dbPromise = null;
    let unavailable = false;

    /**
     * Whether the store can be used at all: IndexedDB exists and nothing has
     * failed yet this session.
     * @returns {boolean}
     */
    function available() {
        if (unavailable) return false;
        try {
            return typeof indexedDB !== 'undefined' && indexedDB !== null;
        } catch {
            return false;
        }
    }

    /**
     * Give up on the store for this session. Logged once; callers fall back to
     * memory-only behaviour from here on.
     * @param {*} err
     */
    function markUnavailable(err) {
        if (unavailable) return;
        unavailable = true;
        dbPromise = null;
        console.warn(`${logPrefix} IndexedDB unavailable, keeping the tag cache in memory only:`, err);
    }

    /**
     * Open (and on first use create) the database.
     * @returns {Promise<IDBDatabase>}
     */
    function openDb() {
        if (!available()) return Promise.reject(new Error('IndexedDB unavailable'));
        if (dbPromise) return dbPromise;
        dbPromise = new Promise((resolve, reject) => {
            let request;
            try {
                request = indexedDB.open(DB_NAME, DB_VERSION);
            } catch (err) {
                reject(err);
                return;
            }
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE, { keyPath: 'scope' });
                if (!db.objectStoreNames.contains(ITEM_STORE)) db.createObjectStore(ITEM_STORE);
                if (!db.objectStoreNames.contains(COLOUR_STORE)) db.createObjectStore(COLOUR_STORE);
                if (!db.objectStoreNames.contains(DIRECT_PLAY_STORE)) db.createObjectStore(DIRECT_PLAY_STORE);
            };
            request.onsuccess = () => {
                const db = request.result;
                // Another tab upgrading the schema: let go of this connection so
                // it can; the next call reopens.
                db.onversionchange = () => {
                    db.close();
                    dbPromise = null;
                };
                resolve(db);
            };
            request.onerror = () => reject(request.error || new Error('IndexedDB open failed'));
            request.onblocked = () => reject(new Error('IndexedDB open blocked'));
        });
        dbPromise.catch((err) => {
            dbPromise = null;
            markUnavailable(err);
        });
        return dbPromise;
    }

    /**
     * Promise wrapper for one IDBRequest.
     * @param {IDBRequest} request
     * @returns {Promise<*>}
     */
    function settle(request) {
        return new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error || new Error('IndexedDB request failed'));
        });
    }

    /**
     * Resolve when a transaction commits; reject when it aborts (a quota error
     * surfaces here). A failure marks the store unavailable.
     * @param {IDBTransaction} tx
     * @returns {Promise<void>}
     */
    function committed(tx) {
        return new Promise((resolve, reject) => {
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
            tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
        }).catch((err) => {
            markUnavailable(err);
            throw err;
        });
    }

    /**
     * Key range covering every entry of one scope.
     * @param {string} scope
     * @returns {IDBKeyRange}
     */
    function scopeRange(scope) {
        return IDBKeyRange.bound(scope + KEY_SEP, scope + KEY_SEP + '￿');
    }

    /**
     * The scope's meta record, or null when nothing (complete) is stored.
     * @param {string} scope
     * @returns {Promise<object|null>}
     */
    async function getMeta(scope) {
        const db = await openDb();
        const tx = db.transaction(META_STORE, 'readonly');
        const meta = await settle(tx.objectStore(META_STORE).get(scope));
        return meta || null;
    }

    /**
     * Read the entries for the given item ids, and the scope's meta record, in
     * one transaction (so the caller can check the entries belong to the
     * snapshot it confirmed). Ids with no stored entry are simply absent.
     * @param {string} scope
     * @param {string[]} ids
     * @returns {Promise<{entries: Map<string, object>, meta: object|null}>}
     */
    async function getMany(scope, ids) {
        const found = new Map();
        const db = await openDb();
        const tx = db.transaction([META_STORE, ITEM_STORE], 'readonly');
        const metaRequest = tx.objectStore(META_STORE).get(scope);
        const store = tx.objectStore(ITEM_STORE);
        const prefix = scope + KEY_SEP;
        for (const id of ids) {
            const request = store.get(prefix + id);
            request.onsuccess = () => {
                if (request.result) found.set(id, request.result);
            };
        }
        await committed(tx);
        return { entries: found, meta: metaRequest.result || null };
    }

    /**
     * Whether snapshot `a` was captured by the server strictly after `b`.
     * Neither arrival time (a slow response carries older data) nor the cache
     * version (it can go back after a server restart) can order them.
     * @param {{servedAt?: number}} a
     * @param {{servedAt?: number}} b
     * @returns {boolean}
     */
    function isNewer(a, b) {
        return (a.servedAt || 0) > (b.servedAt || 0);
    }

    /**
     * Start a full rewrite of a scope with the given snapshot: in one
     * transaction, unless the stored snapshot (complete or being written) is
     * newer, delete its entries and claim the scope with `token` (a pending
     * meta record, which restore ignores). A later claim by a writer with
     * newer data takes the scope over.
     * @param {string} scope
     * @param {string} token - Unique to this writer.
     * @param {{servedAt: number}} snapshot - When the server captured this writer's data.
     * @returns {Promise<boolean>} false when a newer snapshot is already stored
     */
    async function beginFullWrite(scope, token, snapshot) {
        const db = await openDb();
        const tx = db.transaction([META_STORE, ITEM_STORE], 'readwrite');
        const metaStore = tx.objectStore(META_STORE);
        const request = metaStore.get(scope);
        let claimed = false;
        request.onsuccess = () => {
            const meta = request.result;
            if (meta && isNewer(meta, snapshot)) return;
            claimed = true;
            tx.objectStore(ITEM_STORE).delete(scopeRange(scope));
            metaStore.put({ scope, pending: token, servedAt: snapshot.servedAt });
        };
        await committed(tx);
        return claimed;
    }

    /**
     * Write one slice of a full rewrite, only while `token` still owns the
     * scope (checked in the same transaction). Each put clones its entry on
     * the calling thread, so the pipeline writes a full cache in idle slices;
     * with `budgetMs` the slice also ends once that much time has gone into
     * its puts (after at least BUDGET_MIN_PUTS of them), so a slow device
     * writes shorter slices instead of blocking for a whole one.
     * @param {string} scope
     * @param {string} token
     * @param {Array<[string, object]>} entries - [itemId, entry] pairs
     * @param {number} [budgetMs] - Stop after this long; omitted, every entry is written.
     * @returns {Promise<boolean|number>} false when another writer took the scope
     *   over; true when every entry was written; otherwise how many of the
     *   leading entries were (the budget ran out, at least one was).
     */
    async function putManyIfOwner(scope, token, entries, budgetMs) {
        const db = await openDb();
        const tx = db.transaction([META_STORE, ITEM_STORE], 'readwrite');
        const request = tx.objectStore(META_STORE).get(scope);
        let owned = false;
        let written = 0;
        request.onsuccess = () => {
            owned = !!request.result && request.result.pending === token;
            if (!owned) return;
            const items = tx.objectStore(ITEM_STORE);
            const prefix = scope + KEY_SEP;
            const until = budgetMs > 0 ? performance.now() + budgetMs : 0;
            for (const [id, entry] of entries) {
                items.put(entry, prefix + id);
                written++;
                if (until && written >= BUDGET_MIN_PUTS && written % BUDGET_CHECK_EVERY === 0 && performance.now() >= until) break;
            }
        };
        await committed(tx);
        if (!owned) return false;
        return written >= entries.length ? true : written;
    }

    /**
     * Finish a full rewrite: replace the pending record with the complete meta
     * record, only while `token` still owns the scope. Its presence is what
     * marks the stored copy restorable.
     * @param {string} scope
     * @param {string} token
     * @param {object} meta - version, timestamp, filterRevision, count, clearStamp, savedAt
     * @returns {Promise<boolean>} false when another writer took the scope over
     */
    async function commitFullWrite(scope, token, meta) {
        const db = await openDb();
        const tx = db.transaction(META_STORE, 'readwrite');
        const store = tx.objectStore(META_STORE);
        const request = store.get(scope);
        let owned = false;
        request.onsuccess = () => {
            owned = !!request.result && request.result.pending === token;
            if (owned) store.put({ ...meta, scope, entrySchema: ENTRY_SCHEMA });
        };
        await committed(tx);
        return owned;
    }

    /**
     * Apply delta entries and advance the cursor, in one transaction and only
     * when the complete stored copy is exactly the one the delta was fetched
     * against (same cursor, version and strip revision). Otherwise nothing is
     * written: another tab moved the copy on, or a rewrite is in progress.
     *
     * Under Spoiler Guard every guarded entry rides along with a delta, and
     * `strip.state` is the server's digest of them as sent. The meta record
     * keeps that digest (`stripState`, with `stripSavedAt`, the `savedAt` of
     * the write that recorded it) only while the copy holds every guarded
     * entry exactly as it describes: set when the delta carried them all,
     * kept when the server left the unchanged ones out (`strip.omitted`) and
     * the copy already had that digest, dropped otherwise. Any other write
     * stamps a new `savedAt` and so unbinds it: a full rewrite, a reconcile,
     * or a tab still running a client from before the digest, which writes
     * riders and keeps meta fields it does not know. While the copy's digest
     * is bound and equals the delta's, a rider (an entry not updated since
     * the cursor, so present only because it is guarded) is the very value
     * already stored and is not written again.
     * @param {string} scope
     * @param {{timestamp: number, version: number, filterRevision: string}} base - What the delta was requested against.
     * @param {Array<[string, object]>} entries - [itemId, entry] pairs
     * @param {number} timestamp - The delta response's timestamp (the new cursor).
     * @param {number} servedAt - When the server captured the delta (ms, server clock).
     * @param {string[]} [removed] - Item ids the delta removes.
     * @param {{state: string|null, omitted: boolean}|null} [strip] - The delta's rider digest, and whether
     *   unchanged riders may have been left out of it.
     * @returns {Promise<boolean>} whether the delta was applied
     */
    async function applyDelta(scope, base, entries, timestamp, servedAt, removed = [], strip = null) {
        const db = await openDb();
        const tx = db.transaction([META_STORE, ITEM_STORE], 'readwrite');
        const metaStore = tx.objectStore(META_STORE);
        const request = metaStore.get(scope);
        let applied = false;
        request.onsuccess = () => {
            const meta = request.result;
            if (!meta || meta.pending
                || meta.timestamp !== base.timestamp
                || meta.version !== base.version
                || meta.filterRevision !== base.filterRevision) {
                return;
            }
            applied = true;
            const items = tx.objectStore(ITEM_STORE);
            const prefix = scope + KEY_SEP;
            const stripState = typeof strip?.state === 'string' && strip.state ? strip.state : null;
            const sameRiders = stripState !== null && meta.stripState === stripState && meta.stripSavedAt === meta.savedAt;
            for (const [id, entry] of entries) {
                if (sameRiders && typeof entry?.LastUpdated === 'number' && entry.LastUpdated <= base.timestamp) continue;
                items.put(entry, prefix + id);
            }
            for (const id of removed) items.delete(prefix + id);
            const next = { ...meta, timestamp, servedAt: Math.max(meta.servedAt || 0, servedAt || 0), savedAt: Date.now() };
            if (stripState !== null && (!strip.omitted || sameRiders)) {
                next.stripState = stripState;
                next.stripSavedAt = next.savedAt;
            } else {
                delete next.stripState;
                delete next.stripSavedAt;
            }
            metaStore.put(next);
        };
        await committed(tx);
        return applied;
    }

    /**
     * Apply a delta whose only filter change is access (see tag-pipeline.js
     * reconcileAccess), in one transaction and only on exactly the copy it was
     * fetched against: drop every stored entry the user can no longer see,
     * apply the delta, and record the new filter revision. Nothing is written
     * when the copy moved on, or when the user can now see an item the copy
     * lacks (only a full download brings that).
     * @param {string} scope
     * @param {{timestamp: number, version: number, filterRevision: string}} base - What the delta was requested against.
     * @param {{timestamp: number, servedAt: number, filterRevision: string, filterBase: string}} next - The delta response's cursor and filter.
     * @param {Array<[string, object]>} entries - [itemId, entry] pairs
     * @param {string[]} removed - Item ids the delta removes.
     * @param {Set<string>} visible - Every item id the user can see now.
     * @returns {Promise<{applied: boolean, dropped: string[]}>}
     */
    async function reconcileAccess(scope, base, next, entries, removed, visible) {
        const db = await openDb();
        const tx = db.transaction([META_STORE, ITEM_STORE], 'readwrite');
        const metaStore = tx.objectStore(META_STORE);
        const items = tx.objectStore(ITEM_STORE);
        const prefix = scope + KEY_SEP;
        const meta = await settle(metaStore.get(scope));
        const result = { applied: false, dropped: [] };
        if (meta && !meta.pending && meta.timestamp === base.timestamp && meta.version === base.version
            && meta.filterRevision === base.filterRevision) {
            const held = new Set((await settle(items.getAllKeys(scopeRange(scope)))).map(key => String(key).slice(prefix.length)));
            for (const [id] of entries) held.add(id);
            let complete = true;
            for (const id of visible) {
                if (!held.has(id)) { complete = false; break; }
            }
            if (complete) {
                result.applied = true;
                for (const id of held) {
                    if (!visible.has(id)) { items.delete(prefix + id); result.dropped.push(id); }
                }
                for (const [id, entry] of entries) items.put(entry, prefix + id);
                for (const id of removed) items.delete(prefix + id);
                const reconciled = { ...meta, timestamp: next.timestamp, servedAt: Math.max(meta.servedAt || 0, next.servedAt || 0),
                    filterRevision: next.filterRevision, filterBase: next.filterBase, count: held.size - result.dropped.length, savedAt: Date.now() };
                // The guarded entries were rewritten from this delta: the rider digest no longer describes them.
                delete reconciled.stripState;
                delete reconciled.stripSavedAt;
                metaStore.put(reconciled);
            }
        }
        await committed(tx);
        return result;
    }

    /**
     * Delete a scope's entries and meta record.
     * @param {string} scope
     * @returns {Promise<void>}
     */
    async function clearScope(scope) {
        const db = await openDb();
        const tx = db.transaction([META_STORE, ITEM_STORE], 'readwrite');
        tx.objectStore(META_STORE).delete(scope);
        tx.objectStore(ITEM_STORE).delete(scopeRange(scope));
        await committed(tx);
    }

    /**
     * Delete everything stored for scopes other than the given one (all other
     * users and servers), including entries left by an interrupted write that
     * never got a meta record.
     * @param {string} scope - The scope to keep.
     * @returns {Promise<void>}
     */
    async function clearOtherScopes(scope) {
        const db = await openDb();
        const tx = db.transaction([META_STORE, ITEM_STORE, COLOUR_STORE, DIRECT_PLAY_STORE], 'readwrite');
        const meta = tx.objectStore(META_STORE);
        const keys = await settle(meta.getAllKeys());
        for (const key of keys) {
            if (key !== scope) meta.delete(key);
        }
        // Everything before and after this scope's own key range.
        for (const store of [tx.objectStore(ITEM_STORE), tx.objectStore(COLOUR_STORE), tx.objectStore(DIRECT_PLAY_STORE)]) {
            store.delete(IDBKeyRange.upperBound(scope + KEY_SEP, true));
            store.delete(IDBKeyRange.lowerBound(scope + KEY_SEP + '￿', true));
        }
        await committed(tx);
    }

    /**
     * The Poster preset colours stored for a scope and algorithm version.
     * @param {string} scope
     * @param {number} algorithm - tags/tag-poster-colours.js ALGORITHM.
     * @returns {Promise<Map<string, number[]|null>>} Artwork key → dominant colour.
     */
    async function getPosterColours(scope, algorithm) {
        const prefix = `${scope}${KEY_SEP}${algorithm}${KEY_SEP}`;
        const db = await openDb();
        const tx = db.transaction(COLOUR_STORE, 'readonly');
        const range = IDBKeyRange.bound(prefix, prefix + '￿');
        const store = tx.objectStore(COLOUR_STORE);
        const keysRequest = store.getAllKeys(range);
        const valuesRequest = store.getAll(range);
        await committed(tx);
        const out = new Map();
        keysRequest.result.forEach((key, i) => {
            const value = valuesRequest.result[i];
            if (value && (value.d === null || (Array.isArray(value.d) && value.d.length === 3))) out.set(String(key).slice(prefix.length), value.d);
        });
        return out;
    }

    /**
     * Store Poster preset colours, then drop the oldest of the scope beyond
     * the cap (one transaction).
     * @param {string} scope
     * @param {number} algorithm
     * @param {Map<string, number[]|null>} colours - Artwork key → dominant colour.
     * @param {number} cap - Most records kept for the scope.
     * @returns {Promise<void>}
     */
    async function putPosterColours(scope, algorithm, colours, cap) {
        const prefix = `${scope}${KEY_SEP}${algorithm}${KEY_SEP}`;
        const db = await openDb();
        const tx = db.transaction(COLOUR_STORE, 'readwrite');
        const store = tx.objectStore(COLOUR_STORE);
        const now = Date.now();
        for (const [key, d] of colours) store.put({ d, t: now }, prefix + key);
        const range = scopeRange(scope);
        const keys = await settle(store.getAllKeys(range));
        if (keys.length > cap) {
            const values = await settle(store.getAll(range));
            keys.map((key, i) => ({ key, t: values[i]?.t || 0 }))
                .sort((a, b) => a.t - b.t)
                .slice(0, keys.length - cap)
                .forEach(({ key }) => store.delete(key));
        }
        await committed(tx);
    }

    /**
     * The direct-play answers stored for a scope and device profile.
     * @param {string} scope
     * @param {string} hash - tags/tag-direct-play.js profile hash.
     * @returns {Promise<Map<string, {r: Object, t: number}>>} Item id → answer.
     */
    async function getDirectPlay(scope, hash) {
        const prefix = `${scope}${KEY_SEP}${hash}${KEY_SEP}`;
        const db = await openDb();
        const tx = db.transaction(DIRECT_PLAY_STORE, 'readonly');
        const range = IDBKeyRange.bound(prefix, prefix + '￿');
        const store = tx.objectStore(DIRECT_PLAY_STORE);
        const keysRequest = store.getAllKeys(range);
        const valuesRequest = store.getAll(range);
        await committed(tx);
        const out = new Map();
        keysRequest.result.forEach((key, i) => {
            const value = valuesRequest.result[i];
            if (value && value.r && typeof value.r === 'object' && typeof value.t === 'number') out.set(String(key).slice(prefix.length), value);
        });
        return out;
    }

    /**
     * Store direct-play answers, then drop the oldest of the scope beyond the
     * cap (one transaction).
     * @param {string} scope
     * @param {string} hash
     * @param {Map<string, {r: Object, t: number}>} answers - Item id → answer.
     * @param {number} cap - Most records kept for the scope.
     * @returns {Promise<void>}
     */
    async function putDirectPlay(scope, hash, answers, cap) {
        const prefix = `${scope}${KEY_SEP}${hash}${KEY_SEP}`;
        const db = await openDb();
        const tx = db.transaction(DIRECT_PLAY_STORE, 'readwrite');
        const store = tx.objectStore(DIRECT_PLAY_STORE);
        for (const [id, value] of answers) store.put({ r: value.r, t: value.t }, prefix + id);
        const range = scopeRange(scope);
        const keys = await settle(store.getAllKeys(range));
        if (keys.length > cap) {
            const values = await settle(store.getAll(range));
            keys.map((key, i) => ({ key, t: values[i]?.t || 0 }))
                .sort((a, b) => a.t - b.t)
                .slice(0, keys.length - cap)
                .forEach(({ key }) => store.delete(key));
        }
        await committed(tx);
    }

    JE.tagCacheStore = {
        ENTRY_SCHEMA,
        available,
        getMeta,
        getMany,
        beginFullWrite,
        putManyIfOwner,
        commitFullWrite,
        applyDelta,
        reconcileAccess,
        clearScope,
        clearOtherScopes,
        getPosterColours,
        putPosterColours,
        getDirectPlay,
        putDirectPlay,
    };

})(window.JellyfinEnhanced);
