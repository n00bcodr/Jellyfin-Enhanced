// The status tags' own fallback cache (localStorage and the hot bucket), used when a card has no server entry.
import type { TagCtx } from '../../pipeline/contract';
import { finite, isRecord, stringList, text } from '../../pipeline/dto';
import { readLeaving, type StatusData } from './status-facts';

// A cached entry's dates (a series' latest episode above all) can move, so
// the persistent cache only answers for this long before a re-fetch.
const CACHE_FRESH_MS = 60 * 60 * 1000;
// Shape of the fallback cache entries; older entries count as misses (7: a collection's newest member's added date).
const CACHE_ENTRY_VERSION = 7;

/**
 * Retrieve a fresh cached entry from localStorage or hot cache.
 * @param ctx - Factory context.
 * @param itemId - Jellyfin item ID.
 * @returns Cached data, or null when unknown, too old to
 *   trust, or stored in an older shape.
 */
export function getCachedEntry(ctx: TagCtx, itemId: string): StatusData | null {
    const entry = ctx.getPersistent(itemId) ?? ctx.hot?.get(itemId);
    if (!isRecord(entry) || entry.v !== CACHE_ENTRY_VERSION) return null;
    if (typeof entry.timestamp !== 'number' || Date.now() - entry.timestamp > CACHE_FRESH_MS) return null;
    return {
        fetchedAt: entry.timestamp,
        type: text(entry.t),
        tmdb: text(entry.m),
        created: finite(entry.c),
        premiere: finite(entry.p),
        latest: finite(entry.l),
        status: text(entry.st),
        scenes: isRecord(entry.sc) ? entry.sc : null,
        latestAired: finite(entry.la),
        isLast: typeof entry.il === 'boolean' ? entry.il : null,
        latestIndex: Array.isArray(entry.li) ? { s: Number(entry.li[0]), e: Number(entry.li[1]), isLast: entry.li[2] === true } : null,
        seasonPremiere: Array.isArray(entry.sp) ? { s: Number(entry.sp[0]), aired: Number(entry.sp[1]) } : null,
        addedSpan: Array.isArray(entry.as) ? { first: Number(entry.as[0]), last: Number(entry.as[1]), count: Number(entry.as[2]), coveredThrough: finite(entry.as[3]) } : null,
        season: finite(entry.sn),
        episode: finite(entry.en),
        episodeEnd: finite(entry.ee),
        media: text(entry.mk) ?? '',
        // Whether a direct-play lookup may probe this item, and which versions it can ask about.
        probed: typeof entry.pr === 'boolean' ? entry.pr : null,
        strm: entry.sm === true,
        versions: stringList(entry.vs),
        seriesId: text(entry.si),
        // Stored only when known (null and undefined both mean "unknown" here).
        seriesTmdb: text(entry.stm) ?? (entry.t === 'Series' ? null : undefined),
        leaving: Array.isArray(entry.lv) ? readLeaving({ DeleteAt: typeof entry.lv[0] === 'number' ? entry.lv[0] : null }) : null,
    };
}

/**
 * Store an entry in both localStorage cache and hot cache. Null fields are
 * left out to keep the stored copy small.
 * @param ctx - Factory context.
 * @param itemId - Jellyfin item ID.
 * */
export function setCachedEntry(ctx: TagCtx, itemId: string, data: StatusData): void {
    const entry: Record<string, unknown> = { v: CACHE_ENTRY_VERSION, t: data.type, timestamp: data.fetchedAt ?? Date.now() };
    if (data.tmdb) entry.m = data.tmdb;
    if (data.created !== null) entry.c = data.created;
    if (data.premiere !== null) entry.p = data.premiere;
    if (data.latest !== null) entry.l = data.latest;
    if (data.status) entry.st = data.status;
    if (data.scenes) entry.sc = data.scenes;
    if (data.latestAired !== null) entry.la = data.latestAired;
    if (data.isLast !== null) entry.il = data.isLast;
    if (data.latestIndex) entry.li = [data.latestIndex.s, data.latestIndex.e, data.latestIndex.isLast];
    if (data.seasonPremiere) entry.sp = [data.seasonPremiere.s, data.seasonPremiere.aired];
    if (data.addedSpan) entry.as = [data.addedSpan.first, data.addedSpan.last, data.addedSpan.count, data.addedSpan.coveredThrough];
    if (data.season !== null) entry.sn = data.season;
    if (data.episode !== null) entry.en = data.episode;
    if (data.episodeEnd != null) entry.ee = data.episodeEnd;
    if (data.media) entry.mk = data.media;
    if (typeof data.probed === 'boolean') entry.pr = data.probed;
    if (data.strm) entry.sm = true;
    if (data.versions?.length) entry.vs = data.versions;
    if (data.seriesId) entry.si = data.seriesId;
    if (data.seriesTmdb) entry.stm = data.seriesTmdb;
    if (data.leaving) entry.lv = [data.leaving.deleteAt];
    ctx.setPersistent(itemId, entry);
    ctx.hot?.set(itemId, entry);
}
