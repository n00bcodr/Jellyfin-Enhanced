/**
 * The keys under which the core client keeps what this feature read, and which of them a request makes stale. Both are
 * here so that a key cannot change without the invalidation.
 */
const SEERR_ROUTE = '/JellyfinEnhanced/jellyseerr';

/** A read of the Seerr API facade; `path` is below the plugin's Seerr route. */
export const seerrKey = (path: string): string => `jellyseerr:${path}`;
export const tmdbKey = (path: string): string => `tmdb:${path}`;
/** A read of a discovery section or the Recommendations page (`prefix`: which one); `path` is the whole address. */
export const managedKey = (prefix: string, path: string): string => `${prefix}:${path}`;

/** Lists of titles that carry each title's request state, below the Seerr route; either kind of read may hold them. */
const TITLE_LISTS = ['/search?', '/discover/', '/collection/', '/person/'];

/** Parts of the keys of everything a request for this title can have changed: the title, every list, requests and quota. */
export function requestStatePatterns(mediaType: 'movie' | 'tv', id: string): string[] {
    return [
        seerrKey(`/${mediaType}/${id}`),
        ...TITLE_LISTS.flatMap(path => [seerrKey(path), managedKey('', SEERR_ROUTE + path)]),
        '/similar', '/recommendations',
        seerrKey('/request?'), seerrKey('/watchlist?'), seerrKey('/quota'),
        // Movie requests can affect collection rendering.
        ...(mediaType === 'movie' ? [tmdbKey(`/movie/${id}`)] : [])
    ];
}
