/** Pure logic for "Jellyfin Elsewhere" streaming-provider lookups. */
import { field, int, isRecord, list, str, text } from './wire';
import { ignoredProviders } from '../shared/ignored-providers';

export interface StreamingService { provider_id?: number; provider_name: string; logo_path: string }
export interface RegionProviders { link?: string; flatrate?: StreamingService[] }
/** TMDB `/watch/providers`: region code → that region's offers. */
export interface WatchProviders { results: Record<string, RegionProviders> }

/** Admin provider lists: comma/newline separated, quotes stripped. */
export function parseProviderList(raw: string | undefined): string[] {
    return raw ? raw.replace(/'/g, '').replace(/\n/g, ',').split(',').map(s => s.trim()).filter(s => s) : [];
}

function decodeService(value: unknown): StreamingService | null {
    if (!isRecord(value)) return null;
    const service: StreamingService = { provider_name: str(value.provider_name) ?? '', logo_path: str(value.logo_path) ?? '' };
    const id = int(value.provider_id);
    if (id !== undefined) service.provider_id = id;
    return service;
}
function decodeRegion(value: unknown): RegionProviders {
    const region: RegionProviders = {};
    const link = text(field(value, 'link'));
    if (link !== undefined) region.link = link;
    const flatrate = field(value, 'flatrate');
    if (Array.isArray(flatrate)) region.flatrate = flatrate.map(decodeService).filter((service): service is StreamingService => service !== null);
    return region;
}
export function decodeWatchProviders(value: unknown): WatchProviders {
    const results: Record<string, RegionProviders> = {};
    const raw = field(value, 'results');
    if (isRecord(raw)) for (const [code, region] of Object.entries(raw)) results[code] = decodeRegion(region);
    return { results };
}
/**
 * Seerr's movie/tv detail lists `watchProviders` as
 * `[{ iso_3166_1, link, flatrate: [{ id, name, logoPath }] }]`; read it as TMDB's
 * `{ results: { REGION: { link, flatrate: [{ provider_id, provider_name, logo_path }] } } }`.
 */
export function seerrWatchProviders(detail: unknown): WatchProviders {
    const results: Record<string, unknown> = {};
    for (const regional of list(field(detail, 'watchProviders'))) {
        const code = str(field(regional, 'iso_3166_1'));
        if (!code || !/^[A-Z]{2}$/.test(code)) continue;
        results[code] = {
            link: field(regional, 'link'),
            flatrate: list(field(regional, 'flatrate')).filter(isRecord).map(provider => ({
                provider_id: field(provider, 'id'), provider_name: field(provider, 'name'), logo_path: field(provider, 'logoPath')
            }))
        };
    }
    return decodeWatchProviders({ results });
}
export function regionOf(data: WatchProviders | null, region: string): RegionProviders | undefined {
    return data && Object.prototype.hasOwnProperty.call(data.results, region) ? data.results[region] : undefined;
}

export interface ProviderFilters { defaults: readonly string[]; ignore: readonly string[] }
/** The admin's default services only, if any are named, then without the ignored ones. */
export function applyProviderFilters(services: StreamingService[] | undefined, filters: ProviderFilters): StreamingService[] {
    const { defaults } = filters, ignored = ignoredProviders(filters.ignore);
    return (services || []).filter(({ provider_name: name }) => (!defaults.length || defaults.includes(name)) && !ignored(name));
}

export function isDefaultSeasonOrder(order: string | undefined): boolean {
    const value = (order || '').toString().trim().toLowerCase();
    return value === '' || value === 'aired' || value === 'airdate' || value === 'default';
}

/** As long as the answer about the show itself is kept (core/api/api.ts). */
const KEPT_MS = 30 * 60_000;
export interface Kept<T> { answer: Promise<T | null>; until: number }
/** One answer per key, for half an hour. A failure is null and asked again; one that comes late leaves alone what has taken its place since. */
export function askOnce<T>(kept: Map<string, Kept<T>>, key: string, ask: () => Promise<T | null>): Promise<T | null> {
    const now = Date.now();
    for (const [old, { until }] of kept) if (now >= until) kept.delete(old);
    const known = kept.get(key);
    if (known) return known.answer;
    const mine: Kept<T> = { until: now + KEPT_MS, answer: ask().catch(() => {
        if (kept.get(key) === mine) kept.delete(key);
        return null;
    }) };
    kept.set(key, mine);
    return mine.answer;
}

/** Concurrency-limited ordered map. */
export async function mapWithLimit<T, R>(items: readonly T[], limit: number, mapper: (item: T) => Promise<R>): Promise<R[]> {
    const results = new Array<R>(items.length);
    let next = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (next < items.length) {
            const index = next++;
            const item = items[index];
            if (item !== undefined) results[index] = await mapper(item);
        }
    });
    await Promise.all(workers);
    return results;
}

/** What a group of seasons is called: "Season 2", or ranges of consecutive ones ("Seasons 1–3, 5"), the specials last. */
export function seasonLabel(seasonNumbers: readonly number[], t: (key: string, params?: Record<string, string | number>) => string): string {
    const numbers = seasonNumbers.filter(n => n > 0);
    const ranges: string[] = [];
    for (let i = 0; i < numbers.length;) {
        let j = i;
        while (j + 1 < numbers.length && numbers[j + 1] === (numbers[j] ?? NaN) + 1) j++;
        ranges.push(j > i ? `${numbers[i]}–${numbers[j]}` : String(numbers[i]));
        i = j + 1;
    }
    const specials = seasonNumbers.includes(0) ? [t('jellyseerr_season_specials')] : [];
    if (numbers.length === 1 && !specials.length) return t('elsewhere_season_label', { number: numbers[0] ?? '' });
    return ranges.length === 0 && specials[0] ? specials[0] : t('elsewhere_seasons_label', { range: [...ranges, ...specials].join(', ') });
}

export interface SeasonEntry { number: number; services: StreamingService[]; link: string | undefined }
export interface SeasonGroup { numbers: number[]; services: StreamingService[] }
/** Seasons grouped by identical provider sets; null when every season matches. */
export function groupSeasonsByProviders(seasons: readonly SeasonEntry[]): SeasonGroup[] | null {
    const byProviders = new Map<string, SeasonGroup>();
    for (const season of seasons) {
        const key = season.services.map(service => service.provider_id ?? NaN).sort((a, b) => a - b).join(',');
        let group = byProviders.get(key);
        if (!group) byProviders.set(key, group = { services: season.services, numbers: [] });
        group.numbers.push(season.number);
    }
    if (byProviders.size <= 1) return null;
    const groups = [...byProviders.values()].filter(group => group.services.length > 0);
    return groups.length > 0 ? groups : null;
}

/** "A", "A and B", "A, B and C", as `locale` writes a list; only commas where the browser cannot say. */
export function joinRegionNames(names: readonly string[], locale: string | undefined): string {
    // British English has no comma before "and".
    try { return new Intl.ListFormat(/^en\b/i.test(locale ?? 'en') ? 'en-GB' : locale).format(names); } catch { return names.join(', '); }
}

/** regions.txt: `CODE<TAB>Name` lines, `#` comments. */
export function parseRegions(textContent: string): Record<string, string> {
    const regions: Record<string, string> = {};
    for (const line of textContent.trim().split('\n')) {
        if (line.startsWith('#')) continue;
        const [code, name] = line.split('\t');
        if (code && name) regions[code] = name;
    }
    return regions;
}
export function parseProviders(textContent: string): string[] {
    return textContent.trim().split('\n').filter(line => !line.startsWith('#') && line.trim() !== '');
}
export const FALLBACK_REGIONS: Readonly<Record<string, string>> = {
    US: 'United States', GB: 'United Kingdom', IN: 'India', CA: 'Canada',
    DE: 'Germany', FR: 'France', JP: 'Japan', AU: 'Australia',
    BR: 'Brazil', MX: 'Mexico', IE: 'Ireland', IT: 'Italy',
    ES: 'Spain', NL: 'Netherlands', SE: 'Sweden', NO: 'Norway',
    DK: 'Denmark', FI: 'Finland'
};
export const FALLBACK_PROVIDERS: readonly string[] = [
    'Netflix', 'Amazon Prime Video', 'Disney Plus', 'HBO Max',
    'Hulu', 'Apple TV Plus', 'Paramount Plus', 'Peacock',
    'JioCinema', 'Disney+ Hotstar', 'ZEE5', 'SonyLIV'
];

/** Why a TMDB lookup failed, in the user's language. Only an administrator can do something about a refused key or a status. */
export function streamingErrorText(error: unknown, translate: (key: string) => string, isAdmin: boolean): string {
    const status = Number(field(error, 'status')) || Number(/^HTTP (\d{3})/.exec(str(field(error, 'message')) || '')?.[1]) || null;
    if (status === 404) return translate('elsewhere_error_not_found');
    if (status === 429) return translate('elsewhere_error_busy');
    if (status === 401 && isAdmin) return translate('elsewhere_error_key');
    return translate('elsewhere_error_no_answer') + (status && isAdmin ? ` (HTTP ${status})` : '');
}

/** Saved per-user settings, with the admin region as the default. */
export interface UserElsewhere { region: string; regions: string[]; services: string[]; seasonProviders: boolean }
export function readUserElsewhere(value: unknown, defaultRegion: string): UserElsewhere {
    return {
        region: text(field(value, 'Region')) || defaultRegion,
        regions: Array.isArray(field(value, 'Regions')) ? list(field(value, 'Regions')).filter((code): code is string => typeof code === 'string') : [],
        services: Array.isArray(field(value, 'Services')) ? list(field(value, 'Services')).filter((name): name is string => typeof name === 'string') : [],
        seasonProviders: field(value, 'SeasonProviders') !== false
    };
}
