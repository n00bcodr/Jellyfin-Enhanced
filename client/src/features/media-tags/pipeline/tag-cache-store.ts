import { isRecord, type JsonRecord } from './dto';

export type Colour = readonly [number, number, number];
export interface DirectPlayRecord { r: JsonRecord; t: number; m?: unknown }
// /js/tags/tag-cache-store.js
// What the tags keep in the browser between page loads in IndexedDB: the Poster preset's artwork colours
// (tags/tag-poster-colours.js) and the direct-play answers (tags/tag-direct-play.js). Every store is capped by its
// writer. (The tag entries of the last visit are in localStorage: pipeline/recent-entries.ts.)
//
// Everything is kept under a scope of `${serverId}:${userId}`: what one user was told must never serve another, and
// other scopes are deleted when a scope opens so a shared browser doesn't keep another account's data around.
//
// Every operation resolves to "nothing stored" or rejects on failure, and the first failure (no IndexedDB,
// private mode, quota, corrupt database) marks the store unavailable for the rest of the session.
//
// Public surface: JE.tagCacheStore { available, clearOtherScopes, getPosterColours, putPosterColours, getDirectPlay,
// putDirectPlay }.
export function createTagCacheStore() {

    const logPrefix = '🪼 Jellyfin Enhanced [TagCacheStore]:';
    const DB_NAME = 'JellyfinEnhanced';
    // 2 added the poster colour store, 3 the direct-play store (older databases upgrade in place). Never raise it, nor
    // leave a store out, for what 12.19 also opens: a browser refuses a lower version than it has, so whoever goes
    // back to 12.19 would download the tags of the whole library on every page load until the site data is cleared.
    const DB_VERSION = 3;
    // The copy of the whole library's tag entries, which is no longer kept: emptied, and empty in a new browser.
    const OLD_STORES = { tagCacheMeta: { keyPath: 'scope' }, tagCacheItems: undefined };
    // Poster preset colours: { d: [r, g, b] | null, t: savedAt }, keyed
    // `${scope}|${algorithm}|${artwork key}`.
    const COLOUR_STORE = 'posterColours';
    // Direct-play answers: { r: result, t: savedAt }, keyed
    // `${scope}|${profile hash}|${itemId}`.
    const DIRECT_PLAY_STORE = 'directPlay';
    const KEY_SEP = '|';
    let dbPromise: Promise<IDBDatabase>|null = null;
    let unavailable = false;

    /**
     * Whether the store can be used at all: IndexedDB exists and nothing has
     * failed yet this session.
     * */
    function available(): boolean {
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
     */
    function markUnavailable(err: unknown): void {
        if (unavailable) return;
        unavailable = true;
        dbPromise = null;
        console.warn(`${logPrefix} IndexedDB unavailable, keeping poster colours and direct-play answers in memory only:`, err);
    }

    /**
     * Open (and on first use create) the database.
     * */
    function openDb(): Promise<IDBDatabase> {
        if (!available()) return Promise.reject(new Error('IndexedDB unavailable'));
        if (dbPromise) return dbPromise;
        const opening = new Promise<IDBDatabase>((resolve, reject) => {
            let request: IDBOpenDBRequest;
            try {
                request = indexedDB.open(DB_NAME, DB_VERSION);
            } catch (err) {
                reject(err);
                return;
            }
            request.onupgradeneeded = () => {
                const db = request.result;
                for (const [name, options] of Object.entries({ ...OLD_STORES, [COLOUR_STORE]: undefined, [DIRECT_PLAY_STORE]: undefined }))
                    if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, options);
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
        dbPromise = opening;
        opening.catch((err) => {
            dbPromise = null;
            markUnavailable(err);
        });
        return opening;
    }

    /**
     * Promise wrapper for one IDBRequest.
     * */
    function settle<T>(request: IDBRequest<T>): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error || new Error('IndexedDB request failed'));
        });
    }

    /**
     * Resolve when a transaction commits; reject when it aborts (a quota error
     * surfaces here). A failure marks the store unavailable.
     * */
    function committed(tx: IDBTransaction): Promise<void> {
        return new Promise<void>((resolve, reject) => {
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
     * */
    function scopeRange(scope: string): IDBKeyRange {
        return IDBKeyRange.bound(scope + KEY_SEP, scope + KEY_SEP + '￿');
    }

    /**
     * Delete everything stored for scopes other than the given one (all other users and servers), and the old copy.
     * @param scope - The scope to keep.
     * */
    async function clearOtherScopes(scope: string): Promise<void> {
        const db = await openDb();
        const old = Object.keys(OLD_STORES);
        const tx = db.transaction([COLOUR_STORE, DIRECT_PLAY_STORE, ...old], 'readwrite');
        for (const name of old) tx.objectStore(name).clear();
        // Everything before and after this scope's own key range.
        for (const store of [tx.objectStore(COLOUR_STORE), tx.objectStore(DIRECT_PLAY_STORE)]) {
            store.delete(IDBKeyRange.upperBound(scope + KEY_SEP, true));
            store.delete(IDBKeyRange.lowerBound(scope + KEY_SEP + '￿', true));
        }
        await committed(tx);
    }

    /** Drop a scope's oldest records beyond the cap, in the caller's transaction. */
    async function dropOldest(store: IDBObjectStore, scope: string, cap: number): Promise<void> {
        const range = scopeRange(scope);
        const keys = await settle(store.getAllKeys(range));
        if (keys.length <= cap) return;
        const values: unknown[] = await settle(store.getAll(range));
        keys.map((key, i) => {
            const value = values[i];
            return { key, t: isRecord(value) ? Number(value.t) || 0 : 0 };
        }).sort((a, b) => a.t - b.t)
            .slice(0, keys.length - cap)
            .forEach(({ key }) => store.delete(key));
    }

    /**
     * The Poster preset colours stored for a scope and algorithm version.
     * @param algorithm - tags/tag-poster-colours.js ALGORITHM.
     * @returns Artwork key → dominant colour.
     */
    async function getPosterColours(scope: string, algorithm: number): Promise<Map<string, Colour|null>> {
        const prefix = `${scope}${KEY_SEP}${algorithm}${KEY_SEP}`;
        const db = await openDb();
        const tx = db.transaction(COLOUR_STORE, 'readonly');
        const range = IDBKeyRange.bound(prefix, prefix + '￿');
        const store = tx.objectStore(COLOUR_STORE);
        const keysRequest = store.getAllKeys(range);
        const valuesRequest = store.getAll(range);
        await committed(tx);
        const out = new Map<string, Colour|null>();
        keysRequest.result.forEach((key, i) => {
            const value: unknown = valuesRequest.result[i];
            if (!isRecord(value)) return;
            const colour = readColour(value.d);
            if (colour !== undefined) out.set(String(key).slice(prefix.length), colour);
        });
        return out;
    }

    /**
     * Store Poster preset colours, then drop the oldest of the scope beyond
     * the cap (one transaction).
     * @param colours - Artwork key → dominant colour.
     * @param cap - Most records kept for the scope.
     * */
    async function putPosterColours(scope: string, algorithm: number, colours: ReadonlyMap<string, Colour|null>, cap: number): Promise<void> {
        const prefix = `${scope}${KEY_SEP}${algorithm}${KEY_SEP}`;
        const db = await openDb();
        const tx = db.transaction(COLOUR_STORE, 'readwrite');
        const store = tx.objectStore(COLOUR_STORE);
        const now = Date.now();
        for (const [key, d] of colours) store.put({ d, t: now }, prefix + key);
        await dropOldest(store, scope, cap);
        await committed(tx);
    }

    /**
     * The direct-play answers stored for a scope and device profile.
     * @param hash - tags/tag-direct-play.js profile hash.
     * @returns Item id → answer.
     */
    async function getDirectPlay(scope: string, hash: string): Promise<Map<string, DirectPlayRecord>> {
        const prefix = `${scope}${KEY_SEP}${hash}${KEY_SEP}`;
        const db = await openDb();
        const tx = db.transaction(DIRECT_PLAY_STORE, 'readonly');
        const range = IDBKeyRange.bound(prefix, prefix + '￿');
        const store = tx.objectStore(DIRECT_PLAY_STORE);
        const keysRequest = store.getAllKeys(range);
        const valuesRequest = store.getAll(range);
        await committed(tx);
        const out = new Map<string, DirectPlayRecord>();
        keysRequest.result.forEach((key, i) => {
            const value: unknown = valuesRequest.result[i];
            if (!isRecord(value) || !isRecord(value.r) || typeof value.t !== 'number') return;
            out.set(String(key).slice(prefix.length), { ...value, r: value.r, t: value.t });
        });
        return out;
    }

    /**
     * Store direct-play answers, then drop the oldest of the scope beyond the
     * cap (one transaction).
     * @param answers - Item id → answer.
     * @param cap - Most records kept for the scope.
     * */
    async function putDirectPlay(scope: string, hash: string, answers: ReadonlyMap<string, { r: unknown; t: number; m?: unknown }>, cap: number): Promise<void> {
        const prefix = `${scope}${KEY_SEP}${hash}${KEY_SEP}`;
        const db = await openDb();
        const tx = db.transaction(DIRECT_PLAY_STORE, 'readwrite');
        const store = tx.objectStore(DIRECT_PLAY_STORE);
        // The media fingerprint travels with the answer: a reloaded answer without it could never match.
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
        putDirectPlay,
    };
}
export type TagCacheStore = ReturnType<typeof createTagCacheStore>;
/** A stored colour: undefined when unreadable, null when the artwork had none. */
function readColour(value: unknown): Colour | null | undefined {
    if (value === null) return null;
    if (!Array.isArray(value) || value.length !== 3) return undefined;
    const [r, g, b]: unknown[] = value;
    return typeof r === 'number' && typeof g === 'number' && typeof b === 'number' ? [r, g, b] : undefined;
}
