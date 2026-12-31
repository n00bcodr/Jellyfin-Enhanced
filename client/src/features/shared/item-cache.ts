/** Item payloads by server, user and item: a request on its way (`promise`), or its answer and when it came. */
export type ItemCache = Map<string, { item: Record<string, unknown> | null; ts: number; promise: Promise<Record<string, unknown> | null> | null }>;

/** Answers held at once: an item's whole payload each, and a screen asks for a handful. */
const MAX_ANSWERS = 200;

/** Let go of the answers past their time, then of the oldest beyond the limit. A request still on its way stays: its callers share it. */
export function trimItemCache(cache: ItemCache, ttlMs: number): void {
    const now = Date.now();
    const kept: string[] = [];
    for (const [key, entry] of cache) {
        if (entry.promise) continue;
        if (now - entry.ts >= ttlMs) cache.delete(key);
        else kept.push(key);
    }
    for (const key of kept.slice(0, Math.max(0, kept.length - MAX_ANSWERS))) cache.delete(key);
}
