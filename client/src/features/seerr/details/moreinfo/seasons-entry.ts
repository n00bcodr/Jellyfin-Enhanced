import { apiClient, bridge, identityLease, moreInfoRegistry, SEERR_LOG, translator, type FollowUpOptions, type MoreInfoModalElement, type TmdbId } from '../../host-details';
import { calendarYear, isIsoDate } from '../domain/dates';
import { filled, idText, isRecord, num, record, records, str, type JsonRecord } from '../domain/json';
import { detailsHref, isPosterPath, tmdbImage } from '../domain/links';
import { createSeasonQuestion, type SeasonPresence } from '../domain/request-more';
import { jellyfinSeasonMap, seasonDisplayName, seasonJellyfinId, seasonNumberOf, seasonPresence, seasonStatus, seasonYear } from '../domain/seasons';
import { createModalScope, isLive } from './scope';
import { ASK_AGAIN, isAway } from '../../../shared/last-shown';
import { escapeHtml } from '../../../../core/ui/escape-html';

const JE = bridge();
const internal = moreInfoRegistry(JE);
const { state } = internal;
const logPrefix = `${SEERR_LOG} Jellyseerr More Info:`;
const t = translator(JE);
const episodeCount = (season: JsonRecord): string => t('jellyseerr_modal_season_episodes', '{count} Episodes', { count: num(season.episodeCount) ?? 0 });

/** One row of the season maps a lookup returned; each source has its own field names. */
interface SeasonLookup { seasonNumber: number; firstEpDate: string; firstEpYear: string; detail: unknown }

async function lookupSeason(tmdbId: TmdbId, seasonNumber: number, options: FollowUpOptions | undefined): Promise<SeasonLookup> {
    try {
        const detail = await JE.jellyseerrAPI?.fetchTvSeasonDetails?.(tmdbId, seasonNumber, options);
        const first = records(record(detail)?.episodes)[0];
        return { seasonNumber, firstEpDate: filled(first?.airDate) ?? '', firstEpYear: idText(first?.jeYear) ?? '', detail };
    } catch {
        return { seasonNumber, firstEpDate: '', firstEpYear: '', detail: undefined };
    }
}

/** Fills one card from what the lookups found. TMDB's fields are snake_case, Seerr's are not. */
function backfillCard(card: Element, season: JsonRecord, details: JsonRecord, tmdbSeason: JsonRecord | undefined,
    own: JsonRecord | null, episode: SeasonLookup | undefined): void {
    // On a protected title a started season can come back whole here, through an id the
    // details don't carry. The server has decided, so what it sent can show.
    const ownName = filled(own?.name);
    if (ownName && ownName !== season.name) {
        season.name = ownName;
        const nameEl = card.querySelector('.season-name');
        if (nameEl) nameEl.textContent = ownName;
    }

    // Validated, so a reply cannot point the poster anywhere else. Season art first, then the show's.
    if (!season.posterPath) {
        const candidate = filled(tmdbSeason?.poster_path) ?? filled(own?.posterPath);
        const fallback = isPosterPath(candidate) ? candidate : details.posterPath;
        if (isPosterPath(fallback)) {
            season.posterPath = fallback;
            const posterEl = card.querySelector('.season-poster');
            if (posterEl) {
                const source = tmdbImage('w185', fallback);
                const image = posterEl.querySelector('img') ?? document.createElement('img');
                image.referrerPolicy = 'no-referrer';
                if (image.src !== source) image.src = source;
                if (!image.parentNode) {
                    image.alt = card.querySelector('.season-name')?.textContent ?? '';
                    posterEl.appendChild(image);
                }
            }
        }
    }

    const overview = filled(tmdbSeason?.overview) ?? filled(own?.overview);
    if (!season.overview && overview) {
        season.overview = overview;
        const infoEl = card.querySelector('.season-info');
        if (infoEl && !infoEl.querySelector('.season-overview')) {
            const overviewEl = document.createElement('div');
            overviewEl.className = 'season-overview';
            overviewEl.textContent = overview;
            infoEl.appendChild(overviewEl);
        }
    }

    // The first episode's date, then TMDB's. Spoiler Guard leaves only the year of a date it hides.
    if (!season.airDate) {
        const episodeDate = episode?.firstEpDate && isIsoDate(episode.firstEpDate) ? episode.firstEpDate : '';
        const tmdbDate = filled(tmdbSeason?.air_date) ?? '';
        const best = episodeDate || (isIsoDate(tmdbDate) ? tmdbDate : '');
        const year = best ? calendarYear(best) : idText(season.jeYear) ?? (episode?.firstEpYear || idText(tmdbSeason?.jeYear));
        if (best) season.airDate = best;
        if (year) {
            const metaEl = card.querySelector('.season-meta');
            if (metaEl && !(metaEl.textContent ?? '').includes(String(year))) {
                metaEl.textContent = `${episodeCount(season)} • ${year}`;
            }
        }
    }
}

/** Fills in seasons Seerr left bare from TMDB and each season's episodes, then updates their cards. */
async function backfillSeasonMetadata(tmdbId: TmdbId, details: unknown): Promise<void> {
    try {
        const modal = state.currentModal;
        if (!modal || !isRecord(details) || !Array.isArray(details.seasons)) return;
        const api = JE.jellyseerrAPI;
        const followUp = api?.followUpOptions?.(details);
        const seasons = records(details.seasons);
        const missing = seasons.filter(season => (num(season.episodeCount) ?? 0) > 0 && (!season.airDate || !season.posterPath || !season.overview));
        if (missing.length === 0) return;

        const tmdbLookup: Promise<unknown> = JE.pluginConfig?.TmdbEnabled && api?.fetchTmdbTvDetails
            ? api.fetchTmdbTvDetails(tmdbId, followUp).catch(() => null)
            : Promise.resolve(null);
        const episodeLookups = api?.fetchTvSeasonDetails
            ? missing.map(season => lookupSeason(tmdbId, seasonNumberOf(season) ?? 0, followUp))
            : [];
        const [tmdbData, episodes] = await Promise.all([tmdbLookup, Promise.all(episodeLookups)]);

        // A modal closed, replaced or reopened on another title has different cards.
        if (state.currentModal !== modal || modal._isClosing || String(modal.dataset?.tmdbId) !== String(tmdbId)) return;

        const tmdbSeasons = new Map<number, JsonRecord>();
        for (const season of records(record(tmdbData)?.seasons)) {
            const number = num(season.season_number);
            if (number !== undefined) tmdbSeasons.set(number, season);
        }
        const episodesBySeason = new Map(episodes.map(result => [result.seasonNumber, result]));
        for (const season of seasons) {
            const number = seasonNumberOf(season);
            if (number === undefined) continue;
            const card = modal.querySelector(`.season-card[data-season-number="${CSS.escape(String(number))}"]`);
            if (!card) continue;
            const episode = episodesBySeason.get(number);
            backfillCard(card, season, details, tmdbSeasons.get(number), details.jeSpoilerGuard ? record(episode?.detail) : null, episode);
        }
    } catch (error) {
        console.debug(`${logPrefix} Failed to backfill season metadata:`, error);
    }
}

/** Whether the server says that this user cannot open the series, and so none of its seasons. */
const isHiddenSeries = (details: JsonRecord): boolean => record(details.mediaInfo)?.jellyfinMediaIdHidden === true;

function seasonChip(className: string, itemId: string | null, label: string): string {
    if (!itemId) return `<span class="season-link-chip ${className}">${label}</span>`;
    return `<a is="emby-linkbutton" class="season-link-chip ${className}" href="${escapeHtml(detailsHref(itemId))}">${label}</a>`;
}

/**
 * A season is available only if Seerr says so and a Jellyfin id backs it up: a
 * status of 5 with no id means the library entry was deleted and Seerr is stale.
 */
function buildSeasonAvailabilityLinks(season: JsonRecord | null, seasonId: string | null = null, seasonId4k: string | null = null, hidden = false): string {
    const media = JE.seerrStatus?.MEDIA;
    const status = num(season?.status);
    const status4k = num(season?.status4k);
    const available = (status === media?.AVAILABLE && !!seasonId) || status === media?.PARTIALLY_AVAILABLE || (!status && !!seasonId);
    const available4k = (status4k === media?.AVAILABLE && !!seasonId4k) || status4k === media?.PARTIALLY_AVAILABLE || (!status4k && !!seasonId4k);
    const pills: string[] = [];
    if (available) pills.push(seasonChip('available', hidden ? null : seasonId, 'Available'));
    if (available4k) pills.push(seasonChip('available-4k', hidden ? null : seasonId4k ?? seasonId, '4K Available'));
    return pills.length ? `<div class="season-links">${pills.join('')}</div>` : '';
}

type SeasonLinkMap = Record<number, { id: string; name: string | null }>;

/** Jellyfin's seasons of a series by number; rejects when Jellyfin cannot answer, so a caller tells that from "no seasons". */
async function fetchJellyfinSeasonMap(seriesId: string): Promise<SeasonLinkMap> {
    const client = apiClient();
    const userId = client.getCurrentUserId();
    if (!userId || !seriesId) return {};
    const reply = await client.ajax({
        type: 'GET', dataType: 'json',
        url: client.getUrl('/Items', { userId, ParentId: seriesId, IncludeItemTypes: 'Season', Recursive: false, Fields: 'ParentIndexNumber,IndexNumber,Name' }),
    });
    return jellyfinSeasonMap(reply);
}

/** Per details object: a refresh of the same title asks again, and a failed lookup is never kept. */
const seasonMaps = new WeakMap<object, { seriesId: string; map: SeasonLinkMap }>();
/** Each modal's latest season-link lookup; a newer one (or close) cancels any retry it armed. */
const seasonLinkLoads = new WeakMap<MoreInfoModalElement, { dispose(): void }>();

function applySeasonLinks(modal: MoreInfoModalElement, details: JsonRecord, map: SeasonLinkMap): void {
    modal.querySelectorAll<HTMLElement>('[data-season-number]').forEach(card => {
        const number = Number(card.dataset.seasonNumber);
        const mount = card.querySelector('[data-season-links]');
        if (!mount || !Number.isFinite(number)) return;
        const season = seasonStatus(details, number);
        const entry = map[number];
        mount.innerHTML = buildSeasonAvailabilityLinks(season, entry?.id ?? seasonJellyfinId(season), seasonJellyfinId(season, true), isHiddenSeries(details));
        // Jellyfin's own name, so TVDB subtitles like "Beast Hunters" read "Season 3".
        if (entry?.name) {
            const nameEl = card.querySelector('.season-name');
            if (nameEl) nameEl.textContent = entry.name;
        }
    });
}

async function enrichSeasonCardsWithJellyfinLinks(details: unknown, modal: MoreInfoModalElement | null = state.currentModal, options: { refresh?: boolean } = {}): Promise<void> {
    if (!modal) return;
    const target = modal;
    const previous = seasonLinkLoads.get(target);
    previous?.dispose();
    if (!isRecord(details) || details.mediaType === 'movie') return;
    const data = details;
    const rawSeriesId = filled(record(data.mediaInfo)?.jellyfinMediaId);
    if (!rawSeriesId || !target.querySelector('[data-season-number]')) return;
    const seriesId: string = rawSeriesId;

    const titleId = target.dataset?.tmdbId;
    const expectedId = idText(data.id);
    const sameTitle = (): boolean =>
        target.dataset?.tmdbId === titleId
        && (expectedId === null || titleId === undefined || titleId === expectedId)
        && (target.dataset?.mediaType === undefined || target.dataset.mediaType === 'tv');
    if (!isLive(state, target) || !sameTitle()) return;

    if (options.refresh) seasonMaps.delete(data);
    const cached = seasonMaps.get(data);
    if (cached && cached.seriesId === seriesId) {
        applySeasonLinks(target, data, cached.map);
        return;
    }

    const client = apiClient();
    if (!client.getCurrentUserId() || typeof client.ajax !== 'function') return;

    const loadScope = createModalScope();
    seasonLinkLoads.set(target, loadScope);
    if (!previous) target._scope?.onDispose(() => seasonLinkLoads.get(target)?.dispose());

    const sameAccount = identityLease(JE);
    const current = (): boolean => isLive(state, target) && !loadScope.signal.aborted && sameAccount() && sameTitle();
    let timer: number | undefined;
    loadScope.onDispose(() => clearTimeout(timer));

    async function load(times: number): Promise<void> {
        if (!current()) return;
        try {
            const map = await fetchJellyfinSeasonMap(seriesId);
            if (!current()) return;
            seasonMaps.set(data, { seriesId, map });
            applySeasonLinks(target, data, map);
        } catch (error) {
            if (!current()) return;
            console.debug(`${logPrefix} Could not load Jellyfin season links:`, error);
            if (times < ASK_AGAIN.length && isAway(error)) {
                timer = window.setTimeout(() => { void load(times + 1); }, ASK_AGAIN[times]);
            } else if (!isAway(error)) {
                seasonMaps.delete(data);
                applySeasonLinks(target, data, {});
            }
        }
    }

    await load(0);
}

/**
 * Which seasons Jellyfin has of a series, as this user sees it; null when that is unknown (no user, a lookup that failed, ran out of
 * time or was cancelled). `throwAway`: throws when Jellyfin gave no answer, for a caller that asks again; its refusal stays null.
 */
async function fetchSeasonPresence(seriesId: string, signal: AbortSignal | undefined, { timeoutMs, throwAway }: { timeoutMs?: number; throwAway?: boolean } = {}): Promise<SeasonPresence | null> {
    const client = apiClient();
    const userId = client.getCurrentUserId();
    if (!userId || !JE.core?.api) return null;
    try {
        return seasonPresence(await JE.core.api.fetch(client.getUrl('/Items', {
            userId, ParentId: seriesId, IncludeItemTypes: 'Season', Recursive: false, Fields: 'IndexNumber',
        }), { skipRetry: true, ...(signal && { signal }), ...(timeoutMs && { timeoutMs }) }));
    } catch (error) {
        if (throwAway && isAway(error)) throw error;
        // Without presence data the show-level id decides, as for any other title.
        return null;
    }
}

/**
 * How long the check waits for Jellyfin's seasons before it reads Seerr's requests without them: a lookup that never
 * answers must not hold back the list, whose failure answers the check.
 */
const SEASON_LOOKUP_HEAD_START_MS = 3000;

/**
 * Whether a show has seasons left to request; false as well when the signal cancelled the check. Seerr's request list
 * is read only when it can still make a season requestable (domain/request-more.ts).
 */
async function checkForUnrequestedSeasons(details: unknown, signal?: AbortSignal, options?: { throwOnError?: boolean }): Promise<boolean> {
    if (!isRecord(details)) return false;
    try {
        const { seerrStatus } = JE;
        const coreApi = JE.core?.api;
        if (!seerrStatus || !coreApi) throw new Error('Seerr status or core API unavailable');
        const question = createSeasonQuestion(seerrStatus, details);
        const { seasons, jellyfinMediaId } = question;
        if (seasons.length === 0 || signal?.aborted) return false;
        // Not even with every season missing from Jellyfin: neither is asked.
        if (!question.needsRequests(null)) return false;
        // Jellyfin's seasons can settle it: a show the library has in full, say.
        if (jellyfinMediaId && !question.needsRequestsWhateverJellyfinHas()) {
            const presence = await fetchSeasonPresence(jellyfinMediaId, signal, { timeoutMs: SEASON_LOOKUP_HEAD_START_MS });
            if (signal?.aborted || !question.needsRequests(presence)) return false;
        }

        // Through the core client (one attempt, like ApiClient.ajax) so the signal cancels the request itself.
        const reply = await coreApi.plugin('/jellyseerr/request?take=500&skip=0&filter=all', { skipRetry: true, ...(signal && { signal }) });
        const statuses = question.statusesWith(records(record(reply)?.results));

        // Available can be stale: Seerr keeps a season available after it left the library, and the show-level id only
        // catches a whole show going. So when Jellyfin's seasons decide, they are read (again) after the list: a season
        // added or removed while it loaded counts.
        const decides = jellyfinMediaId !== null && question.presenceDecides(statuses);
        const presence = decides ? await fetchSeasonPresence(jellyfinMediaId, signal, { throwAway: options?.throwOnError === true }) : null;
        return !signal?.aborted && question.requestable(statuses, presence);
    } catch (error) {
        if (signal?.aborted) return false;
        if (options?.throwOnError) throw error;
        console.error('[More Info Modal] Error checking unrequested seasons:', error);
        return false;
    }
}

function buildSeasonCard(details: JsonRecord, season: JsonRecord): string {
    const number = seasonNumberOf(season) ?? 0;
    const status = seasonStatus(details, number);
    const poster = filled(season.posterPath) ?? (isPosterPath(details.posterPath) ? details.posterPath : null);
    const posterUrl = poster ? tmdbImage('w185', poster) : '';
    const name = seasonDisplayName(season, t('jellyseerr_season_specials'), value => t('jellyseerr_season_name', '', { number: value }));
    const year = seasonYear(season);
    return `
                        <div class="season-card" data-season-number="${escapeHtml(String(number))}">
                            <div class="season-poster">
                                ${posterUrl ? `<img referrerpolicy="no-referrer" src="${escapeHtml(posterUrl)}" alt="${escapeHtml(name)}" />` : ''}
                            </div>
                            <div class="season-info">
                                <div class="season-name">${escapeHtml(name)}</div>
                                <div class="season-meta">
                                    ${escapeHtml(episodeCount(season))}
                                    ${year ? ` • ${escapeHtml(year)}` : ''}
                                </div>
                                <div data-season-links>${buildSeasonAvailabilityLinks(status, seasonJellyfinId(status), seasonJellyfinId(status, true), isHiddenSeries(details))}</div>
                                ${season.overview ? `<div class="season-overview">${escapeHtml(str(season.overview))}</div>` : ''}
                            </div>
                        </div>
                    `;
}

/** The seasons grid of a TV show. */
function buildSeasonsSection(details: unknown): string {
    if (!isRecord(details)) return '';
    const seasons = records(details.seasons);
    if (!seasons.length) return '';
    return `
        <div class="seasons-section">
            <h3>${escapeHtml(t('panel_settings_ui_rating_tags_scope_seasons', 'Seasons'))}</h3>
            <div class="seasons-grid">
                ${seasons.map(season => buildSeasonCard(details, season)).join('')}
            </div>
        </div>
    `;
}

internal.backfillSeasonMetadata = backfillSeasonMetadata;
internal.getSeasonStatusInfo = seasonStatus;
internal.getSeasonJellyfinId = seasonJellyfinId;
internal.buildSeasonAvailabilityLinks = buildSeasonAvailabilityLinks;
internal.fetchJellyfinSeasonMap = fetchJellyfinSeasonMap;
internal.enrichSeasonCardsWithJellyfinLinks = enrichSeasonCardsWithJellyfinLinks;
internal.checkForUnrequestedSeasons = checkForUnrequestedSeasons;
internal.buildSeasonsSection = buildSeasonsSection;
