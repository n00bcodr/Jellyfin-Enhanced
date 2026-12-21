import { IDS, COLORS } from './rating-data';
import type { RatingSourceId } from './rating-data';
import { createRatingView, sourceName } from './rating-view';
import type { RatingViewHost } from './rating-view';
export interface RatingSettings {
    ratingTagsSources?: unknown;
    ratingTagsShowCommunity?: unknown;
    ratingTagsShowCritic?: unknown;
    ratingTagsMinScore?: unknown;
    ratingTagsColorByScore?: unknown;
}
export interface RatingConfig {
    RatingTagsSources?: unknown;
    RatingTagsShowCommunity?: unknown;
    RatingTagsShowCritic?: unknown;
    RatingTagsMinScore?: unknown;
    RatingTagsColorByScore?: unknown;
    MdblistRatingsScaleOnPosters?: unknown;
    MdblistRatingsScale?: unknown;
    MdblistRatingsSourceScales?: unknown;
    MdblistRatingsShowPercentSymbol?: unknown;
}
/** The administrator's MDBList scales per poster source id; a missing id keeps its poster format. */
export interface RatingScales {
    max: Partial<Record<RatingSourceId, number>>;
    percent: boolean;
}
export interface RatingPolicy {
    sources: RatingSourceId[];
    minimum: number;
    color: boolean;
    scales?: RatingScales;
}
export interface RatingFact {
    id: RatingSourceId;
    value: number;
    text: string;
    color: string | null;
}
export function isRatingSource(value: unknown): value is RatingSourceId {
    return typeof value === 'string' && IDS.some(id => id === value);
}
export function normalizeSources(value: unknown): RatingSourceId[] | null {
    return Array.isArray(value) ? [...new Set(value.filter(isRatingSource))] : null;
}
export function settings(user: RatingSettings = {}, admin: RatingConfig = {}): RatingPolicy {
    const enabled = (personal: unknown, server: unknown) => typeof personal === 'boolean' ? personal : server !== false;
    const minimum = Number(user.ratingTagsMinScore ?? admin.RatingTagsMinScore ?? 0);
    return {
        sources: normalizeSources(user.ratingTagsSources) ?? (['critic', 'community'] as const).filter(id => id === 'community'
            ? enabled(user.ratingTagsShowCommunity, admin.RatingTagsShowCommunity)
            : enabled(user.ratingTagsShowCritic, admin.RatingTagsShowCritic)),
        minimum: Number.isFinite(minimum) ? Math.max(0, Math.min(10, minimum)) : 0,
        color: (user.ratingTagsColorByScore ?? admin.RatingTagsColorByScore) === true,
        ...(admin.MdblistRatingsScaleOnPosters === true ? { scales: posterScales(admin) } : {}),
    };
}
// Poster source id -> MDBList source key, as the item-details ratings row spells it (upstream 1ea8f8c2).
const MDBLIST_KEYS: ReadonlyArray<readonly [RatingSourceId, string]> = [['imdb', 'imdb'], ['tmdb', 'tmdb'], ['rtCritic', 'tomatoes'], ['rtAudience', 'popcorn'],
    ['metacritic', 'metacritic'], ['letterboxd', 'letterboxd'], ['trakt', 'trakt'], ['myAnimeList', 'myanimelist'], ['metacriticUser', 'metacriticuser'],
    ['rogerEbert', 'rogerebert'], ['mdblist', 'master']];
/**
 * The administrator's MDBList scales (MdblistRatingsScaleOnPosters), resolved per poster source id. Community,
 * critic and Roger Ebert without its own scale keep their poster format. Same rules as the details ratings row.
 */
function posterScales(admin: RatingConfig): RatingScales {
    const own: Record<string, number> = {};
    for (const pair of String(admin.MdblistRatingsSourceScales || '').split(',')) {
        const [key = '', value = ''] = pair.split(':').map(part => part.trim().toLowerCase());
        if (value === '100' || value === '10' || value === '5') own[key] = Number(value);
    }
    const scale = admin.MdblistRatingsScale;
    const max: Partial<Record<RatingSourceId, number>> = {};
    for (const [id, key] of MDBLIST_KEYS) {
        const chosen = Object.prototype.hasOwnProperty.call(own, key) ? own[key] : undefined;
        if (chosen) max[id] = chosen;
        else if (id !== 'rogerEbert') max[id] = scale === 'source' ? maximum(id) : scale === '10' ? 10 : scale === '5' ? 5 : 100;
    }
    return { max, percent: admin.MdblistRatingsShowPercentSymbol === true };
}
/** A native-unit score written on the chosen scale: whole numbers out of 100, else one decimal. */
function scaledText(id: RatingSourceId, value: number, max: number, percent: boolean): string {
    // Rounded so 4.25 stays 4.25 after the trip through the source's native unit.
    const normalized = Math.round(value * 100 / maximum(id) * 1e6) / 1e6;
    return max === 100 ? Math.round(normalized) + (percent ? '%' : '') : (normalized * max / 100).toFixed(1);
}
export function maximum(id: RatingSourceId): number {
    return id === 'community' || id === 'imdb' || id === 'myAnimeList' || id === 'metacriticUser' ? 10 : id === 'letterboxd' ? 5 : id === 'rogerEbert' ? 4 : 100;
}
export function scoreColor(score: number): string {
    if (score < 5)
        return '#ef5350';
    if (score >= 7.5)
        return '#66bb6a';
    const t = (score - 5) / 2.5;
    return '#' + [255 - 153 * t, 179 + 8 * t, 106 * t].map(n => Math.round(n).toString(16).padStart(2, '0')).join('');
}
function valueOf(ratings: unknown, id: RatingSourceId): unknown {
    if (!ratings || typeof ratings !== 'object')
        return null;
    const values: Record<string, unknown> = Object.fromEntries(Object.entries(ratings));
    return values[id] ?? values[id.charAt(0).toUpperCase() + id.slice(1)] ?? null;
}
export function resolve(community: unknown, critic: unknown, ratings: unknown, conf: RatingPolicy, localNumber: (text: string) => string = String): RatingFact[] {
    return conf.sources.flatMap(id => {
        const raw = id === 'community' ? community : id === 'critic' ? critic : valueOf(ratings, id);
        if (raw === null || raw === undefined || raw === '' || !Number.isFinite(Number(raw)))
            return [];
        const value = Math.max(0, Math.min(maximum(id), Number(raw)));
        const score = value * 10 / maximum(id);
        if (score < conf.minimum)
            return [];
        const scaleMax = conf.scales?.max[id];
        const text = id === 'community' && value === 0 ? '—' : localNumber(scaleMax ? scaledText(id, value, scaleMax, conf.scales?.percent === true)
            : maximum(id) <= 10 ? value.toFixed(1) : Math.round(value) + (id === 'metacritic' ? '' : '%'));
        return [{ id, value, text, color: conf.color ? scoreColor(score) : null }];
    });
}
export interface RatingHost extends RatingViewHost {
    settings(): RatingSettings;
    config(): RatingConfig;
    localNumber(text: string): string;
}
export function createRatingSources(host: RatingHost) {
    const policy = (user = host.settings(), admin = host.config()) => settings(user, admin);
    return {
        IDS, COLORS, normalizeSources, settings: policy, scoreColor,
        name: (id: RatingSourceId) => sourceName(id, host.translate),
        resolve: (community: unknown, critic: unknown, ratings: unknown, conf = policy()) => resolve(community, critic, ratings, conf, host.localNumber),
        chip: createRatingView(host).chip,
    };
}
export type RatingSources = ReturnType<typeof createRatingSources>;
