import type { DiscoveryApiClient, SeerrDiscoveryHost } from '../host-discovery';
import { serviceOf } from '../../../core/api/outside';
import { managedKey } from '../cache-keys';
import { outlasts } from '../../shared/last-shown';
import { abortError, decodeGenreList, isGenreEntry, isRecord, throwIfAborted } from './domain';
import type { FeedKind, GenreListEntry, ManagedFetchOptions } from './types';

const userChanged = () => abortError('User changed during request');

/** Identity epoch at request start: a response landing after a switch was fetched under old permissions. */
function currentCheck(JE: SeerrDiscoveryHost): () => boolean {
    const session = JE.session;
    if (!session) return () => true;
    const epoch = session.getEpoch();
    return () => session.isCurrent(epoch);
}

/** Managed GET through the shared request manager: cached, deduplicated and pool-limited. */
export function createManagedFetch(JE: SeerrDiscoveryHost, client: () => DiscoveryApiClient | undefined) {
    return async function fetchWithManagedRequest(path: string, cachePrefix: string,
        options: ManagedFetchOptions = {}): Promise<unknown> {
        const api = client();
        if (!api) throw new Error('Jellyfin ApiClient is unavailable');
        const url = api.getUrl(path);
        const { signal, onFresh, check, onRefused, onAway } = options;
        const manager = JE.requestManager;
        const stillCurrent = currentCheck(JE);
        if (!manager) {
            if (!api.ajax) throw new Error('Jellyfin ApiClient cannot issue requests');
            const data = await api.ajax({
                type: 'GET', url, headers: { 'X-Jellyfin-User-Id': api.getCurrentUserId() }, dataType: 'json'
            });
            if (!stillCurrent()) throw userChanged();
            throwIfAborted(signal);
            return data;
        }
        const cacheKey = managedKey(cachePrefix, path);
        const cached = manager.getCached(cacheKey);
        if (cached) return cached;

        const known = options.kept && onFresh ? JE.live?.kept.known : undefined, question = `seerr ${path}`, started = Date.now();
        const fetchPage = async (acceptPast: boolean): Promise<unknown> => {
            const keep = known?.asks(question), withRequests = JE.jellyseerrAPI?.answerFromNow?.();
            const requestedAt = manager.cacheStamp?.();
            const token = api.accessToken();
            const response = await manager.fetchWithRetry(url, {
                method: 'GET',
                headers: {
                    'X-Jellyfin-User-Id': api.getCurrentUserId(),
                    Authorization: `MediaBrowser Token="${token}"`,
                    Accept: 'application/json',
                    ...(acceptPast ? { 'X-JE-Accept-Past': '1' } : {})
                },
                ...(signal ? { signal } : {})
            });
            const data: unknown = await response.json();
            if (!stillCurrent()) throw userChanged();
            check?.(data);
            // 203: from before the server's cache expired, for what this user may see now. Shown, never kept.
            if (acceptPast && response.status === 203) void correct(data);
            else { manager.setCache(cacheKey, data, requestedAt); keep?.(data); }
            return withRequests ? withRequests(data) : data;
        };
        /**
         * Seerr's answer now, for a page that shows a past one. When it cannot be had the page keeps what it shows and says
         * so, and the next visit asks again. `at`: when that was said, where it is known.
         */
        const correct = async (shown: unknown, at?: number, again = false): Promise<void> => {
            try {
                const data = await manager.deduplicatedFetch(cacheKey,
                    () => manager.withConcurrencyLimit(() => fetchPage(false), { priority: 'low', outside: serviceOf(path) }), signal);
                throwIfAborted(signal);
                // Not kept: the user requested a title meanwhile, and this may be from before that.
                if (manager.getCached(cacheKey) !== data) { if (!again) await correct(shown, at, true); return; }
                if (JSON.stringify(data) !== JSON.stringify(shown)) onFresh?.(data);
            } catch (error) {
                if (signal?.aborted || !stillCurrent()) return;
                if (!outlasts(JE.live?.kept, error, at ?? started)) { known?.forget(question); onRefused?.(error); return; }
                onAway?.();
                console.debug('🪼 Jellyfin Enhanced: Seerr did not confirm what is shown from before', error);
            }
        };
        // (The page draws itself as its code runs, which can be before the browser has been read.)
        const reading = known?.ready;
        if (reading) {
            await reading;
            if (!stillCurrent()) throw userChanged();
            throwIfAborted(signal);
        }
        const last = known?.last(question);
        if (last) {
            try { check?.(last.value); void correct(last.value, last.at); return last.value; } catch { known?.forget(question); }
        }
        // Dedup outside the pool (only the unique fetch holds a slot) and re-check the cache
        // after acquiring the slot, so a prefetch that finished while we queued is not repeated.
        // (A caller that takes no past answer must not join a request that does.)
        return manager.deduplicatedFetch(onFresh ? `${cacheKey}|past` : cacheKey, () => manager.withConcurrencyLimit(() => {
            if (!stillCurrent()) return Promise.reject(userChanged());
            const hit = manager.getCached(cacheKey);
            return hit ? Promise.resolve(hit) : fetchPage(!!onFresh);
        }, { outside: serviceOf(path) }), signal);
    };
}

// The TMDB genre lists are prefetched at startup so genre discovery has them at once. They rarely
// change, so they are also kept in sessionStorage, per server and user, for as long as the in-memory
// response cache keeps them: a reload in the same tab reuses them instead of asking again.
const GENRE_LIST_PREFIX = 'je-tmdb-genres:';
const GENRE_LIST_TTL_MS = 30 * 60 * 1000;

export interface GenreListDependencies {
    storage(): Storage;
    now(): number;
    fetchWithManagedRequest(path: string, cachePrefix: string, options?: ManagedFetchOptions): Promise<unknown>;
}
function readStoredGenreList(deps: GenreListDependencies, key: string): GenreListEntry[] | null {
    try {
        const raw = deps.storage().getItem(key);
        if (!raw) return null;
        const entry: unknown = JSON.parse(raw);
        if (!isRecord(entry) || typeof entry.storedAt !== 'number') return null;
        const age = deps.now() - entry.storedAt;
        if (!(age >= 0 && age < GENRE_LIST_TTL_MS)) return null;
        const { genres } = entry;
        if (!Array.isArray(genres) || genres.length === 0 || !genres.every(isGenreEntry)) return null;
        return genres;
    } catch { return null; }
}
/**
 * One genre list, from this tab's fresh copy, otherwise fetched and stored for its own identity. The request does not
 * end with the caller's signal: it is the same one for the page being opened and for the start-up that asked before it.
 */
export function createGenreListFetch(JE: SeerrDiscoveryHost, deps: GenreListDependencies) {
    return async function fetchTmdbGenreList(mediaType: FeedKind, options: ManagedFetchOptions = {}): Promise<GenreListEntry[]> {
        const serverId = JE.session?.getServerId?.();
        const userId = JE.session?.getUserId?.();
        const key = serverId && userId ? `${GENRE_LIST_PREFIX}${serverId}:${userId}:${mediaType}` : null;
        const stored = key ? readStoredGenreList(deps, key) : null;
        if (stored) return stored;
        const stillCurrent = currentCheck(JE);
        const keep = (data: unknown): GenreListEntry[] => {
            const list = decodeGenreList(data);
            if (key && list.length > 0 && stillCurrent()) {
                try { deps.storage().setItem(key, JSON.stringify({ storedAt: deps.now(), genres: list })); }
                catch { /* Storage full or unavailable: the next page load fetches again. */ }
            }
            return list;
        };
        const genres = keep(await deps.fetchWithManagedRequest(`/JellyfinEnhanced/tmdb/genres/${mediaType}`, 'genre', { onFresh: keep, check: decodeGenreList }));
        throwIfAborted(options.signal);
        return genres;
    };
}
