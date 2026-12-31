/**
 * The rating source ids and settings normalization read by settings/defaults.ts (in core)
 * and media-tags/types/ratings/rating-sources.ts (in the tags group). Kept here so every page
 * can normalize saved rating settings without loading the rating chip renderer and SVG logos.
 */
export const RATING_SOURCE_IDS = [
    'community', 'critic', 'imdb', 'tmdb', 'rtCritic', 'rtAudience', 'metacritic',
    'letterboxd', 'trakt', 'myAnimeList', 'metacriticUser', 'rogerEbert', 'mdblist',
] as const;

export type RatingSourceId = typeof RATING_SOURCE_IDS[number];

function isRatingSource(value: unknown): value is RatingSourceId {
    return typeof value === 'string' && RATING_SOURCE_IDS.some(id => id === value);
}

/** Keeps known source ids in order without duplicates; null for non-arrays so callers inherit. */
export function normalizeRatingSources(value: unknown): RatingSourceId[] | null {
    return Array.isArray(value) ? [...new Set(value.filter(isRatingSource))] : null;
}

/** Clamped 0–10 minimum score from user settings, falling back to the administrator's default. */
export function resolveRatingMinScore(userValue: unknown, adminValue: unknown): number {
    const minimum = Number(userValue ?? adminValue ?? 0);
    return Number.isFinite(minimum) ? Math.max(0, Math.min(10, minimum)) : 0;
}

/** Whether poster ratings are coloured by score, from user settings or the administrator's default. */
export function resolveRatingColorByScore(userValue: unknown, adminValue: unknown): boolean {
    return (userValue ?? adminValue) === true;
}
