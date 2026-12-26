/**
 * Routes whose answer the server itself has to fetch: it takes as long as Seerr, Sonarr, TMDB and the like do, or until the
 * server gives up on them. The first group are Seerr's; what else is below arr/ is Sonarr's, Radarr's and Shoko's.
 */
const OUTSIDE = /\/JellyfinEnhanced\/(?:(jellyseerr|arr\/(?:requests|issues)(?![^/?]))|(arr|tmdb|watch-providers|mdblist-ratings|ddd|anilist|translate|maintainerr|reclaimerr|studio|genre|boxset|person|people)\/)/;

/** The service beside the server a request waits for, undefined for one the server answers itself (see {@link createScheduler}). */
export function serviceOf(url: string): string | undefined {
    const [, seerr, other] = OUTSIDE.exec(url) ?? [];
    return seerr ? 'seerr' : other;
}
