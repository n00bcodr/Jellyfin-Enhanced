import type { ArrSearchHost } from '../host';
import type { ArrContext, ArrTarget, ItemKind } from '../types';
import { dateLocale } from '../../shared/date-locale';

const UNKNOWN = '—';
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const positive = (value: number | null | undefined): value is number => isNumber(value) && value > 0;

/** A number with exactly this many decimals, as the user's language writes it. */
const fixed = (value: number, decimals: number): string =>
    new Intl.NumberFormat(dateLocale(), { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value);

const SIZE_UNITS = [['B', 0], ['KB', 0], ['MB', 1], ['GB', 2], ['TB', 2], ['PB', 2]] as const;
/** Bytes as Sonarr and Radarr show them: base 1024, whole up to KB, MB with one decimal, larger with two. */
export function formatSize(bytes: number | null | undefined): string {
    if (!positive(bytes)) return UNKNOWN;
    const power = Math.min(Math.floor(Math.log2(bytes) / 10), SIZE_UNITS.length - 1);
    const [unit, decimals] = SIZE_UNITS[Math.max(0, power)] ?? SIZE_UNITS[0];
    return `${fixed(bytes / 1024 ** Math.max(0, power), decimals)} ${unit}`;
}

/** A release's age from hours: 5h, 3d, 2w, 4mo, 1.1y. */
export function formatAge(hours: number | null | undefined): string {
    if (!positive(hours)) return UNKNOWN;
    const days = hours / 24;
    if (days < 1) return `${Math.round(hours)}h`;
    if (days < 14) return `${Math.round(days)}d`;
    if (days < 60) return `${Math.round(days / 7)}w`;
    return days < 365 ? `${Math.round(days / 30)}mo` : `${fixed(days / 365, 1)}y`;
}

/** An arr's "timeleft" (hh:mm:ss, or d.hh:mm:ss) as the Requests page writes it: 1h 2m 3s. Another format stays as it is. */
export function formatTimeRemaining(text: string | null | undefined): string {
    if (!text) return '';
    const match = /^(?:(\d+)\.)?(\d+):(\d+):(\d+)(?:\.\d+)?$/.exec(text);
    if (!match) return text;
    const [days = 0, hours = 0, minutes = 0, seconds = 0] = match.slice(1).map(part => parseInt(part || '0', 10));
    if (days > 0) return `${days}d ${hours}h ${minutes}m`;
    if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
    return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

/** S01E02, or S01 without an episode; '' without a season. */
export function episodeCode(season: number | null | undefined, episode?: number | null): string {
    if (!isNumber(season)) return '';
    const two = (value: number): string => String(value).padStart(2, '0');
    return `S${two(season)}${isNumber(episode) ? `E${two(episode)}` : ''}`;
}

export function createFormatters(JE: ArrSearchHost) {
    /** The dialogs' subtitle: the item's name, with its season or episode. */
    function subtitle(context: Partial<ArrContext> | null | undefined): string {
        if (!context) return '';
        const { name, kind, seasonNumber, episodeNumber } = context;
        const scope = kind === 'season' && isNumber(seasonNumber) ? JE.t('arr_search_season', { number: seasonNumber })
            : kind === 'episode' ? episodeCode(seasonNumber, episodeNumber) : '';
        return [name, scope].filter(Boolean).join(' · ');
    }
    /** What a Monitored switch acts on, by the item's kind. */
    function monitorScopeLabel(kind: ItemKind): string {
        switch (kind) {
            case 'movie': return JE.t('arr_search_monitor_scope_movie');
            case 'series': return JE.t('arr_search_monitor_scope_series');
            case 'season': return JE.t('arr_search_monitor_scope_season');
            case 'episode': return JE.t('arr_search_monitor_scope_episode');
            default: return JE.t('arr_search_monitored');
        }
    }
    /** What an instance has on disk: "Downloaded" for a movie or episode, a count for a series or season; '' when unknown. */
    function targetFileLabel(kind: ItemKind, target: Pick<ArrTarget, 'hasFile'> & Partial<ArrTarget>): string {
        if (kind === 'movie' || kind === 'episode') return target.hasFile ? JE.t('arr_search_has_file') : '';
        if (!positive(target.episodeCount)) return '';
        const have = positive(target.episodeFileCount) ? target.episodeFileCount : 0;
        return JE.t('arr_search_episode_counts', { have, total: target.episodeCount });
    }
    /** An untracked season or episode is managed by adding its series first; '' for a movie or series. */
    function addSeriesHint(kind: ItemKind): string {
        if (kind === 'season') return JE.t('arr_search_add_series_hint_season');
        return kind === 'episode' ? JE.t('arr_search_add_series_hint_episode') : '';
    }
    return { formatSize, formatAge, formatTimeRemaining, episodeCode, subtitle, monitorScopeLabel, targetFileLabel, addSeriesHint };
}
export type Formatters = ReturnType<typeof createFormatters>;
