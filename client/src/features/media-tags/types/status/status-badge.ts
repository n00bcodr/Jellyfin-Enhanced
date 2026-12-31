// Which status badge a card shows: the badge switches, the date windows and the rules, from the facts of the item
// (status-facts.ts) and the live data statustags.ts holds. Mirrors StatusRules.cs. It fetches and draws nothing.
//
// One badge per card, first match wins (Leaving soon, when on, before all of
// them; the direct-play warning, when on, after all of them):
//   Movie   Trending → Coming Soon → New Movie → Just Added
//   Series  Trending → Airing Today → Series Finale → New Season → Airs {date}
//           → Returns {date} → New Episode → Coming Soon → New Series
//           → Just Added → Returning / Ended / Cancelled
//   Season  Complete Season → Season Premiere → Season Finale → New Episode
//           → Just Added
//   Episode Season Premiere → Series Finale / Season Finale → New Episode
//           → Just Added
//   BoxSet: Just Added (its newest member's added date); Video: Just Added
import type { TagRuntimeBridge } from '../../host';
import { own, type JsonRecord } from '../../pipeline/dto';
import { addedDate, normId, readFacts, releasedInOneDrop, toInt, toMs, type EpisodeFacts, type LeavingFacts, type StatusData } from './status-facts';

interface BadgeDefinition { kind: string; style: string; label: string; compact?: string }
export interface StatusBadge { kind: string; key: string; label: string; compact?: string; rank?: number; title?: string }
export interface EpisodeRef { date: string; season: number | null; episode: number | null; type?: string | null }
export interface SeriesFacts {
    /** TMDB status ("Returning Series", "Ended", "Canceled", ...). */
    status: string | null;
    last: EpisodeRef | null;
    regular: EpisodeRef | null;
    next: EpisodeRef | null;
    /** TMDB's episode count per regular season. */
    seasonEpisodes: JsonRecord | null;
}
export interface TrendingList { source: string | null; movies: JsonRecord; series: JsonRecord }
/** The live data the rules read, when it has arrived. */
export interface StatusLiveData {
    trending(): TrendingList | null;
    /** TMDB's schedule facts of a series (normalised item id). */
    series(seriesId: string): SeriesFacts | null;
    /** Whether the viewer has watched all of a card's item, asked only when its badge goes by that (check-watch.ts). */
    check: { picking(el: HTMLElement | null | undefined): void; watched(el: HTMLElement | null | undefined, itemId: string | null): boolean };
}

// Placeholder for the rank inside the translated trending label, so the
// number can sit in its own span whatever the locale's word order.
export const RANK_TOKEN = '\u0001';
// TMDB series statuses that mean no more episodes.
export const TMDB_ENDED: ReadonlySet<string> = new Set(['Ended', 'Canceled']);

export function createStatusBadges(JE: TagRuntimeBridge, live: StatusLiveData) {
    const vocabulary = JE.statusVocabulary;
    const badgeDefinitions: Readonly<Record<string, BadgeDefinition>> = vocabulary.badges;
    const DAY_MS = vocabulary.thresholds.dayMs;
    // Schedule badge windows: "Airs {date}" up to a week ahead; "Returns {date}"
    // when the next episode is more than two weeks after the last one and at
    // most a month ahead.
    const AIRS_WITHIN_DAYS = vocabulary.thresholds.airsWithinDays;
    const WEEKDAY_WITHIN_DAYS = vocabulary.thresholds.weekdayWithinDays;
    const RETURN_GAP_DAYS = vocabulary.thresholds.returnGapDays;
    const RETURNS_WITHIN_DAYS = vocabulary.thresholds.returnsWithinDays;
    /** Shorter label for compact density, per badge key (the layout controller swaps it in). */
    const COMPACT_LABEL_KEYS: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(badgeDefinitions)
        .flatMap(([key, badge]) => (badge.compact ? [[key, badge.compact]] : [])));

    // Which badges may show. Each resolves user override -> admin default ->
    // its built-in default, like the rating tag scope switches.
    const BADGE_SCOPES = {
        trending: { userKey: 'statusTagsTrending', pluginKey: 'StatusTagsTrending', fallback: true },
        newRelease: { userKey: 'statusTagsNewRelease', pluginKey: 'StatusTagsNewRelease', fallback: true },
        justAdded: { userKey: 'statusTagsJustAdded', pluginKey: 'StatusTagsJustAdded', fallback: true },
        schedule: { userKey: 'statusTagsSchedule', pluginKey: 'StatusTagsSchedule', fallback: true },
        milestones: { userKey: 'statusTagsMilestones', pluginKey: 'StatusTagsMilestones', fallback: true },
        scenes: { userKey: 'statusTagsScenes', pluginKey: 'StatusTagsScenes', fallback: false },
        seriesStatus: { userKey: 'statusTagsSeriesStatus', pluginKey: 'StatusTagsSeriesStatus', fallback: false },
        leaving: { userKey: 'statusTagsLeaving', pluginKey: 'StatusTagsLeaving', fallback: false },
        directPlay: { userKey: 'statusTagsDirectPlay', pluginKey: 'StatusTagsDirectPlay', fallback: false },
    };
    /** Item types the Leaving soon badge shows on (Maintainerr collects movies, shows, seasons and episodes). */
    const LEAVING_TYPES = new Set(['Movie', 'Series', 'Season', 'Episode']);
    /** Item types that play, and so can have a direct-play warning. */
    const PLAYABLE_TYPES = new Set(['Movie', 'Episode', 'Video', 'MusicVideo']);

    /**
     * Resolve one badge switch: user override, then admin default, then its
     * built-in default.
     * */
    function isScopeEnabled(scope: {userKey: string, pluginKey: string, fallback: boolean}): boolean {
        const u = JE.currentSettings?.[scope.userKey];
        if (typeof u === 'boolean') return u;
        const a = JE.pluginConfig?.[scope.pluginKey];
        return typeof a === 'boolean' ? a : scope.fallback;
    }

    /**
     * Whether the trending badge can show at all: the user's switch, and the
     * admin's Status Tags + trending switches, which also gate the endpoint.
     * */
    function isTrendingWanted(): boolean {
        return JE.pluginConfig?.StatusTagsEnabled === true
            && JE.pluginConfig?.StatusTagsTrending !== false
            && isScopeEnabled(BADGE_SCOPES.trending);
    }

    /**
     * Whether the Leaving soon badge can show: the user's switch, while the
     * server has a Leaving soon source (it resolves the facts).
     * */
    function isLeavingWanted(): boolean {
        return JE.pluginConfig?.LeavingSoonAvailable === true && isScopeEnabled(BADGE_SCOPES.leaving);
    }

    /**
     * Whether a card can get a direct-play warning: the user's switch and a
     * playable item type that Jellyfin's PlaybackInfo would not probe
     * (tags/tag-direct-play.js does the lookups). Jellyfin refreshes the item
     * with a remote probe when its file is a .strm, probed before or not, or
     * when its first source lists no video stream; those are skipped.
     * */
    function wantsDirectPlay(data: StatusData): boolean {
        return !!JE.tagDirectPlay && PLAYABLE_TYPES.has(data.type || '') && data.probed !== false && !data.strm && isScopeEnabled(BADGE_SCOPES.directPlay);
    }

    /**
     * Whether a card's badge can depend on its series' TMDB schedule: the
     * admin's Status Tags switch and a TMDB key (both gate the endpoint), a
     * known series, and a badge switch that reads it for this card type.
     * */
    function wantsSeriesFacts(data: StatusData): boolean {
        if (JE.pluginConfig?.StatusTagsEnabled !== true || JE.pluginConfig?.TmdbEnabled !== true) return false;
        if (!data.seriesId || data.seriesTmdb === null) return false;
        if (data.type === 'Series') {
            return isScopeEnabled(BADGE_SCOPES.schedule) || isScopeEnabled(BADGE_SCOPES.milestones)
                || isScopeEnabled(BADGE_SCOPES.seriesStatus);
        }
        return (data.type === 'Season' || data.type === 'Episode') && isScopeEnabled(BADGE_SCOPES.milestones);
    }

    /**
     * Translate a badge label through the shared locale loader.
     * @param key - Translation key.
     * @param [params] - Placeholder values, e.g. { rank }.
     * */
    function label(key: string, params?: JsonRecord): string {
        return JE.t(key, params);
    }

    /**
     * An admin day window in ms, clamped to 1-365 days.
     * @param pluginKey - e.g. 'StatusTagsJustAddedDays'.
     * @param fallback - Default in days.
     * */
    function windowMs(pluginKey: string, fallback: number): number {
        const raw = parseInt(String(JE.pluginConfig?.[pluginKey]), 10);
        const days = Number.isFinite(raw) ? Math.min(vocabulary.thresholds.maxWindowDays, Math.max(vocabulary.thresholds.minWindowDays, raw)) : fallback;
        return days * DAY_MS;
    }

    /**
     * The version a card stands for: the user's pick (qualitytags.js) when it is one of the item's versions,
     * else '' (the default one Jellyfin plays).
     * */
    function versionOf(data: StatusData, itemId: string): string {
        const picked = JE.selectedMediaSource?.(itemId) || '';
        return picked && (data.versions || []).includes(picked) ? picked : '';
    }

    /**
     * Whether a date lies within the last `windowLength` ms. A date slightly in
     * the future (server/browser clock skew) still counts; a premiere date in
     * the future does not (see isNewRelease).
     * */
    function isWithin(ms: number|null, now: number, windowLength: number): boolean {
        return ms !== null && ms <= now + DAY_MS && now - ms <= windowLength;
    }

    /**
     * A local calendar day as a day number (days since 1970-01-01), so two
     * days compare without time zones.
     * */
    function localDay(ms: number): number {
        const d = new Date(ms);
        return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
    }

    /**
     * A TMDB air date ("2026-10-04", a calendar date) as a day number, or null.
     * */
    function airDay(date: unknown): number | null {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
        return m ? Math.round(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS) : null;
    }

    /**
     * The locale dates are written in: the one chosen for dates in Jellyfin's
     * display settings, else the display language
     * (the one JE's strings follow), else JE's display language setting, else
     * the page's, else the browser's.
     * */
    function dateLocale(): string|undefined {
        let dateLanguage = null, uiLanguage = null;
        try {
            const userId = JE.session?.getUserId?.();
            if (userId) {
                dateLanguage = localStorage.getItem(`${userId}-datetimelocale`);
                uiLanguage = localStorage.getItem(`${userId}-language`);
            }
        } catch {
            // Storage blocked: fall through to the other sources.
        }
        const candidates: unknown[] = [dateLanguage, uiLanguage, JE.currentSettings?.displayLanguage, document.documentElement?.getAttribute('lang')];
        for (const candidate of candidates) {
            if (typeof candidate !== 'string' || !candidate) continue;
            try {
                if (Intl.DateTimeFormat.supportedLocalesOf(candidate).length > 0) return candidate;
            } catch {
                // Not a valid language tag; try the next one.
            }
        }
        return undefined;
    }

    /** The web user's date context, for static native posters on a personal save. */
    function dateContext(): {locale: string, timeZone: string} {
        const options = new Intl.DateTimeFormat(dateLocale()).resolvedOptions();
        return { locale: options.locale, timeZone: options.timeZone };
    }

    /**
     * The {date} of "Airs {date}" / "Returns {date}": "Tomorrow", a weekday
     * name up to WEEKDAY_WITHIN_DAYS days ahead, else a short date ("Oct 4"),
     * in the user's locale.
     * @param day - The air date as a day number.
     * @param daysAhead - Days from today (1 or more).
     * */
    function formatAirDay(day: number, daysAhead: number): string {
        if (daysAhead === 1) return label('calendar_tomorrow');
        // The day number is a UTC midnight, so format it in UTC.
        const date = new Date(day * DAY_MS);
        const options: Intl.DateTimeFormatOptions = daysAhead <= WEEKDAY_WITHIN_DAYS
            ? { weekday: 'long', timeZone: 'UTC' }
            : { month: 'short', day: 'numeric', timeZone: 'UTC' };
        try {
            return new Intl.DateTimeFormat(dateLocale(), options).format(date);
        } catch {
            return new Intl.DateTimeFormat('en', options).format(date);
        }
    }

    /**
     * The trending rank of an item, when the list has it.
     * */
    function trendingRank(data: {type: string|null, tmdb: string|null}): number|null {
        const list = live.trending();
        if (!list || !data.tmdb) return null;
        const map = data.type === 'Movie' ? list.movies : data.type === 'Series' ? list.series : null;
        const rank = map ? own(map, data.tmdb) : null;
        return typeof rank === 'number' && rank > 0 ? rank : null;
    }

    /**
     * The TMDB schedule facts of a card's series, when they have arrived.
     * */
    function seriesFactsFor(data: StatusData): SeriesFacts|null {
        return data.seriesId ? live.series(data.seriesId) : null;
    }

    /**
     * Complete Season needs proof (StatusRules.SeasonComplete): TMDB's episode count for the season, every one of
     * them aired (no next episode in it), and the library covering every episode number 1..N.
     * */
    function seasonComplete(data: StatusData, facts: SeriesFacts|null): boolean {
        const season = data.season ?? data.latestIndex?.s ?? null;
        const expected = season !== null ? toInt(facts?.seasonEpisodes?.[season]) : null;
        if (season === null || !facts || !expected || expected <= 0) return false;
        if (facts.next && facts.next.season !== null && facts.next.season <= season) return false;
        const last = facts.last;
        if (!last || last.season === null || last.season < season || (last.season === season && (last.episode ?? 0) < expected)) return false;
        // Duplicates and extra numbers cannot fill a gap; a multi-episode file covers its range.
        return (data.addedSpan?.coveredThrough ?? 0) >= expected;
    }

    /**
     * Whether TMDB's newest aired episode ended its season: TMDB marks it a
     * finale (episode_type, since 2023), or, without a type, nothing more is
     * scheduled in that season and the local episode is its season’s last.
     * @param isLast - Local season-boundary confirmation for the fallback.
     * */
    function lastAiredEndsSeason(facts: SeriesFacts, isLast: boolean|null): boolean {
        const last = facts.last;
        if (!last) return false;
        if (last.type) return last.type === 'finale';
        return isLast === true && (!facts.next || (facts.next.season !== null && last.season !== null && facts.next.season > last.season));
    }

    /** The vocabulary row of a badge the rules below name. */
    function badgeDefinition(key: string): BadgeDefinition {
        const definition = own(badgeDefinitions, key);
        if (!definition) throw new Error(`Unknown status badge ${key}`);
        return definition;
    }

    /**
     * A badge from its key ('new_season', 'airs_date', ...): the en.json key is
     * `status_tag_<key>`, the compact label comes from COMPACT_LABEL_KEYS.
     * @param kind - Chip modifier class.
     * */
    function makeBadge(key: string, params?: Readonly<Record<string, unknown>>): StatusBadge {
        const definition = badgeDefinition(key);
        const badge: StatusBadge = { kind: definition.kind, key, label: label(definition.label, params) };
        const compact = own(COMPACT_LABEL_KEYS, key);
        if (compact) badge.compact = label(compact, params);
        return badge;
    }

    /**
     * The Leaving soon badge: "Leaving in {days}d" by local calendar days (a
     * DST day is not 24 hours), "Leaving tomorrow", "Leaving today", and
     * "Leaving soon" without a date or once it has passed (Maintainerr
     * removes it on its next run). Mirrors StatusRules.LeavingBadge.
     * */
    function leavingBadge(leaving: LeavingFacts, now: number): StatusBadge {
        if (leaving.deleteAt === null) return makeBadge('leaving_soon');
        const days = localDay(leaving.deleteAt) - localDay(now);
        if (days < 0) return makeBadge('leaving_soon');
        if (days === 0) return makeBadge('leaving_today');
        if (days === 1) return makeBadge('leaving_tomorrow');
        return makeBadge('leaving_days', { days });
    }

    /**
     * The direct-play warning for a playable card, once its lookup answered.
     * */
    function directPlayBadge(data: StatusData, itemId: string | null | undefined): StatusBadge | null {
        const player = JE.tagDirectPlay;
        if (!player || !itemId || !wantsDirectPlay(data)) return null;
        const result = player.peek(String(itemId), data.media || '', versionOf(data, String(itemId)));
        if (!result || result.directPlay) return null;
        const badge = makeBadge(result.remux ? 'direct_play_remux' : 'direct_play_transcode');
        badge.title = player.describe(result, badge.label);
        return badge;
    }

    /**
     * Resolve one regular finale for both card types: caller-filtered series
     * aggregate, regular TMDB last episode, season enrichment, local aggregate.
     * Never infer a series boundary from an episode's season-local IsLast flag.
     * */
    function finalRegularEpisode(data: StatusData, facts: SeriesFacts | null): EpisodeRef | null {
        if (!facts) return null;
        const seriesId = data.seriesId;
        const parent = seriesId ? JE.tagPipeline?.peekItemFacts?.(seriesId) || JE.tagPipeline?.peekServerEntry?.(seriesId) : null;
        const aggregate: EpisodeFacts = parent ? readFacts(parent) : data.type === 'Series' ? data : readFacts({});
        // The library's latest episode only stands in for TMDB's finale when TMDB's per-season counts show it is the
        // last episode of the last season (StatusRules.FinalRegularEpisode).
        const counts = facts.seasonEpisodes || {};
        const lastSeason = Math.max(0, ...Object.keys(counts).map(Number).filter(Number.isFinite));
        /** @param local */
        const regular = (local: EpisodeFacts): EpisodeRef | null => {
            if (!local.latestIndex || !(local.latestIndex.s > 0) || local.latestAired === null) return null;
            if (local.latestIndex.s !== lastSeason || toInt(counts[lastSeason]) !== local.latestIndex.e) return null;
            // The air date is a calendar date (stored at midnight UTC): keep its day, as TMDB's own dates are kept.
            const date = new Date(local.latestAired);
            const day = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
            return { date: day, season: local.latestIndex.s, episode: local.latestIndex.e, type: null };
        };
        // TMDB's final regular episode first: local S1E3 is not the finale of a ten-episode season TMDB has ended.
        const regularSeason = (episode: EpisodeRef | null) => ((episode?.season ?? 0) > 0 ? episode : null);
        return regularSeason(facts.last)
            || regularSeason(facts.regular)
            || regular(aggregate)
            || regular(readFacts((seriesId && data.season !== null ? JE.tagPipeline?.peekSeasonFacts?.(seriesId, data.season) : null) || {}))
            || regular(data);
    }

    /**
     * Pick the one badge a card shows (first match wins), or null.
     * @param data - Card snapshot, refreshed from shared facts when available.
     * @param itemId - The card's own item id (never its parent id).
     * @param [el] - The card, whose played check says the viewer has watched it all.
     * */
    function pickBadge(data: StatusData, itemId: string | null | undefined, el?: HTMLElement | null): StatusBadge | null {
        live.check.picking(el);
        const normalizedId = normId(itemId);
        const current = normalizedId ? JE.tagPipeline?.peekItemFacts?.(normalizedId) : null;
        // Shared caller-filtered facts are authoritative, including removed fields.
        if (current) Object.assign(data, readFacts(current), { latest: toMs(current.LatestEpisodeAdded) });
        // An admin switch: no status badge on collections at all.
        if (data.type === 'BoxSet' && JE.pluginConfig?.StatusTagsOnCollections === false) return null;
        const now = Date.now();
        const today = localDay(now);
        const justAddedMs = windowMs('StatusTagsJustAddedDays', vocabulary.thresholds.justAddedDays);
        const newReleaseMs = windowMs('StatusTagsNewReleaseDays', vocabulary.thresholds.newReleaseDays);
        const showNew = isScopeEnabled(BADGE_SCOPES.newRelease);
        const showAdded = isScopeEnabled(BADGE_SCOPES.justAdded);
        const showSchedule = isScopeEnabled(BADGE_SCOPES.schedule);
        const showMilestones = isScopeEnabled(BADGE_SCOPES.milestones);
        const showStatus = isScopeEnabled(BADGE_SCOPES.seriesStatus);
        const facts = wantsSeriesFacts(data) ? seriesFactsFor(data) : null;

        if (data.leaving && LEAVING_TYPES.has(data.type || '') && isLeavingWanted()) return leavingBadge(data.leaving, now);

        // Match the series aggregate: specials never identify a final regular episode.
        const finalRegular = finalRegularEpisode(data, facts);
        const finalDay = airDay(finalRegular?.date);
        const finalAiredRecently = finalDay !== null && finalDay <= today && (today - finalDay) * DAY_MS <= newReleaseMs;
        // A premiere date is a calendar day (Jellyfin stores it at midnight UTC): it is compared with
        // the viewer's own today, so release day starts at local midnight in every time zone.
        const premiereDay = (ms: number | null | undefined) => (ms === null || ms === undefined ? null : Math.floor(ms / DAY_MS));
        const airedWithin = (ms: number | null, windowMs: number) => { const day = premiereDay(ms); return day !== null && day <= today && (today - day) * DAY_MS <= windowMs; };
        const isNewRelease = airedWithin(data.premiere, newReleaseMs);
        const releaseDay = premiereDay(data.premiere);
        const comingSoon = releaseDay !== null && releaseDay > today;
        const addedRecently = isWithin(addedDate(data), now, justAddedMs);
        // "New Episode" on a container: an episode arrived recently in a container that was itself already there
        // before the window (else it is just added), unless the viewer has watched all of it (the played check).
        const newEpisode = () => isWithin(data.latest, now, justAddedMs)
            && data.created !== null && now - data.created > justAddedMs && !live.check.watched(el, normalizedId);
        // TMDB's next/last episode, as day numbers and days from today.
        const nextDay = airDay(facts?.next?.date);
        const lastDay = airDay(facts?.last?.date);
        const daysToNext = nextDay === null ? null : nextDay - today;
        // TMDB's newest aired episode aired within the new-release window.
        const lastAiredRecently = lastDay !== null && lastDay <= today && (today - lastDay) * DAY_MS <= newReleaseMs;

        if ((data.type === 'Movie' || data.type === 'Series') && isTrendingWanted()) {
            const rank = trendingRank(data);
            if (rank !== null) {
                const key = live.trending()?.source === 'seerr-week' ? 'trending_week' : 'trending_today';
                return { kind: 'trending', key, label: label(badgeDefinition(key).label, { rank: RANK_TOKEN }), rank };
            }
        }
        switch (data.type) {
            case 'Movie':
                if (showSchedule && comingSoon) return makeBadge('coming_soon');
                if (showNew && isNewRelease) return makeBadge('new_movie');
                break;
            case 'Series': {
                if (showSchedule && daysToNext === 0) return makeBadge('airing_today');
                // The finale of an ended show, aired recently and in the library; binge ready when it was one drop.
                if (showMilestones && finalRegular && TMDB_ENDED.has(facts?.status || '') && finalAiredRecently
                    && data.latestIndex && data.latestIndex.s === finalRegular.season && data.latestIndex.e === finalRegular.episode) {
                    return makeBadge(releasedInOneDrop(releaseDay, finalDay) ? 'binge_ready' : 'series_finale');
                }
                const sp = data.seasonPremiere;
                if (showMilestones && sp && sp.s > 1 && airedWithin(sp.aired, newReleaseMs)) return makeBadge('new_season');
                if (showSchedule && nextDay !== null && daysToNext !== null && daysToNext >= 1 && daysToNext <= AIRS_WITHIN_DAYS) {
                    return makeBadge('airs_date', { date: formatAirDay(nextDay, daysToNext) });
                }
                if (showSchedule && nextDay !== null && daysToNext !== null && daysToNext >= 1 && daysToNext <= RETURNS_WITHIN_DAYS
                    && lastDay !== null && nextDay - lastDay > RETURN_GAP_DAYS) {
                    return makeBadge('returns_date', { date: formatAirDay(nextDay, daysToNext) });
                }
                if (showNew && newEpisode()) return makeBadge('new_episode');
                if (showSchedule && comingSoon) return makeBadge('coming_soon');
                if (showNew && isNewRelease) return makeBadge('new_series');
                break;
            }
            case 'Season': {
                const span = data.addedSpan;
                // Every available episode arrived within the just-added window, and they are the whole season.
                if (showMilestones && span && span.count > 0 && span.first <= span.last && isWithin(span.first, now, justAddedMs) && isWithin(span.last, now, justAddedMs)
                    && seasonComplete(data, facts)) {
                    return makeBadge('complete_season');
                }
                if (showMilestones && data.seasonPremiere && airedWithin(data.seasonPremiere.aired, newReleaseMs)) {
                    return makeBadge('season_premiere');
                }
                const season = data.season ?? data.seasonPremiere?.s ?? data.latestIndex?.s ?? null;
                if (showMilestones && facts?.last && lastAiredRecently && season !== null && facts.last.season === season
                    && data.latestIndex && data.latestIndex.s === season && data.latestIndex.e === facts.last.episode
                    && lastAiredEndsSeason(facts, data.latestIndex.isLast)) {
                    return makeBadge('season_finale');
                }
                if (showNew && newEpisode()) return makeBadge('new_episode');
                break;
            }
            case 'Episode': {
                // Its own air date: a guarded (stripped) episode has none.
                const airedRecently = releaseDay !== null && releaseDay <= today;
                if (showMilestones && airedRecently && data.episode === 1 && data.season !== null && data.season > 0
                    && airedWithin(data.premiere, justAddedMs)) {
                    return makeBadge('season_premiere');
                }
                // A combined file (S01E09-E10) is the finale when it holds the final episode.
                const holds = (number: number | null | undefined) => data.episode !== null && typeof number === 'number' && number >= data.episode && number <= (data.episodeEnd ?? data.episode);
                if (showMilestones && airedRecently && finalRegular && finalAiredRecently
                    && data.season === finalRegular.season && holds(finalRegular.episode)
                    && TMDB_ENDED.has(facts?.status || '')) return makeBadge('series_finale');
                if (showMilestones && airedRecently && facts?.last && lastAiredRecently
                    && data.season === facts.last.season && holds(facts.last.episode)) {
                    if (lastAiredEndsSeason(facts, data.isLast)) return makeBadge('season_finale');
                }
                if (showNew && airedWithin(data.premiere, justAddedMs)) return makeBadge('new_episode');
                break;
            }
            case 'BoxSet':
            case 'Video':
                break;
            default:
                return null;
        }
        if (showAdded && addedRecently) return makeBadge('just_added');
        if (data.type === 'Movie' && isScopeEnabled(BADGE_SCOPES.scenes)) {
            if (data.scenes?.PostCredits === true) return makeBadge('post_credits');
            if (data.scenes?.MidCredits === true) return makeBadge('mid_credits');
        }
        if (data.type === 'Series' && showStatus) return seriesStatusBadge(data, facts);
        return directPlayBadge(data, itemId);
    }

    /**
     * The lowest-priority Series badge: Jellyfin first, with TMDB refining
     * an ended series to cancelled or supplying an absent Jellyfin status.
     * */
    function seriesStatusBadge(data: StatusData, facts: SeriesFacts | null): StatusBadge | null {
        if (data.status === 'Continuing') return makeBadge('returning');
        if (data.status === 'Ended') return makeBadge(facts?.status === 'Canceled' ? 'cancelled' : 'ended');
        switch (facts?.status || '') {
            case 'Returning Series': return makeBadge('returning');
            case 'Ended': return makeBadge('ended');
            case 'Canceled': return makeBadge('cancelled');
            default: break;
        }
        return null;
    }

    return { pickBadge, badgeDefinition, dateContext, isTrendingWanted, wantsDirectPlay, wantsSeriesFacts, versionOf, localDay, airDay };
}
