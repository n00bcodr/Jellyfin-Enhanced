// /js/jellyseerr/moreinfo/more-info-modal-seasons.js
// Season-level logic: metadata backfill from TMDB, Jellyfin season links,
// availability chips, unrequested-season detection and the seasons section.
(function(JE) {
    'use strict';

    JE.internals = JE.internals || {};
    // Shared state is seeded by more-info-modal-data.js, which plugin.js loads
    // first in this group.
    const internal = JE.internals.moreInfoModal;
    const state = internal.state;
    const logPrefix = '🪼 Jellyfin Enhanced: Jellyseerr More Info:';
    const escapeHtml = JE.escapeHtml;
    const MediaStatus = JE.seerrStatus.MEDIA;
    const RequestStatus = JE.seerrStatus.REQUEST;
    // How long checkForUnrequestedSeasons waits for Jellyfin's seasons, once
    // that lookup has started, before it reads Seerr's request list without
    // them (ms; time queued behind the core client's other requests comes on
    // top). A lookup that never answers must not hold back the list, whose
    // failure answers the check.
    const SEASON_LOOKUP_HEAD_START_MS = 3000;

    /**
     * Validates that a string starts with an ISO date format (YYYY-MM-DD).
     * @param {string} d - The date string to validate.
     * @returns {boolean} True if the string matches the date pattern.
     */
    const isValidDate = (d) => /^\d{4}-\d{2}-\d{2}/.test(d);

    /** Validates that a TMDB poster path matches the expected format (e.g., /abc123.jpg). */
    const isValidPosterPath = (p) => /^\/[a-zA-Z0-9._-]+\.[a-zA-Z]+$/.test(p);

/**
 * Backfills missing season metadata (posterPath, overview, airDate) from TMDB and episode data.
 * Fetches data asynchronously, then updates DOM season cards in-place.
 * @param {number} tmdbId - The TMDB ID of the TV show.
 * @param {object} data - The Seerr TV show details object (seasons are mutated with backfilled values).
 */
async function backfillSeasonMetadata(tmdbId, data) {
    try {
        if (!state.currentModal || !data?.seasons) return;
        // Bound to this modal: a reopen of the same title can show different data.
        const modal = state.currentModal;

        const api = JE.jellyseerrAPI;
        const followUp = api?.followUpOptions?.(data);
        const seasonsMissingData = data.seasons.filter(s => s.episodeCount > 0 && (!s.airDate || !s.posterPath || !s.overview));
        if (seasonsMissingData.length === 0) return;

        // Fetch TMDB data + per-season episode data in parallel
        const tmdbPromise = (JE.pluginConfig?.TmdbEnabled && api?.fetchTmdbTvDetails)
            ? api.fetchTmdbTvDetails(tmdbId, followUp).catch(() => null)
            : Promise.resolve(null);

        const episodePromises = (api?.fetchTvSeasonDetails)
            ? seasonsMissingData.map(s =>
                api.fetchTvSeasonDetails(tmdbId, s.seasonNumber, followUp)
                    .then(detail => ({ seasonNumber: s.seasonNumber, firstEpDate: detail?.episodes?.[0]?.airDate || '', firstEpYear: detail?.episodes?.[0]?.jeYear || '', detail }))
                    .catch(() => ({ seasonNumber: s.seasonNumber, firstEpDate: '', firstEpYear: '' }))
            )
            : [];

        const [tmdbData, ...episodeResults] = await Promise.all([tmdbPromise, ...episodePromises]);

        // Build TMDB season lookup
        const tmdbMap = {};
        if (tmdbData?.seasons) {
            tmdbData.seasons.forEach(s => { tmdbMap[s.season_number] = s; });
        }

        // Build episode air date lookup
        const epDateMap = {};
        const epYearMap = {};
        const seasonDetailMap = {};
        episodeResults.forEach(r => {
            if (r.firstEpDate && isValidDate(r.firstEpDate)) {
                epDateMap[r.seasonNumber] = r.firstEpDate;
            }
            if (r.firstEpYear) epYearMap[r.seasonNumber] = r.firstEpYear;
            seasonDetailMap[r.seasonNumber] = r.detail;
        });

        // Bail if modal was closed/replaced during async fetch
        if (state.currentModal !== modal || modal._isClosing || String(modal.dataset?.tmdbId) !== String(tmdbId)) return;

        // Update each season card in the DOM
        data.seasons.forEach(season => {
            const sNum = season.seasonNumber;
            const card = modal.querySelector(`.season-card[data-season-number="${CSS.escape(String(sNum))}"]`);
            if (!card) return;

            const tmdbSeason = tmdbMap[sNum];
            // On a protected title a started season can come back whole here, through an id
            // the details don't carry. The server has decided, so what it sent can show.
            const ownSeason = data.jeSpoilerGuard ? seasonDetailMap[sNum] : null;

            if (ownSeason?.name && ownSeason.name !== season.name) {
                season.name = ownSeason.name;
                const nameEl = card.querySelector('.season-name');
                if (nameEl) nameEl.textContent = season.name;
            }

            // Backfill posterPath (validate format to prevent loading from unexpected URLs)
            // Try TMDB season poster first, then fall back to the show poster
            if (!season.posterPath) {
                const tmdbPoster = tmdbSeason?.poster_path || ownSeason?.posterPath;
                const fallbackPoster = (tmdbPoster && isValidPosterPath(tmdbPoster)) ? tmdbPoster : data.posterPath;
                if (fallbackPoster && isValidPosterPath(fallbackPoster)) {
                    season.posterPath = fallbackPoster;
                    const posterEl = card.querySelector('.season-poster');
                    if (posterEl) {
                        const newSrc = `https://image.tmdb.org/t/p/w185${season.posterPath}`;
                        const existingImg = posterEl.querySelector('img');
                        if (existingImg) {
                            // Update src if it changed (e.g., replacing show poster with season poster)
                            if (existingImg.src !== newSrc) existingImg.src = newSrc;
                        } else {
                            const img = document.createElement('img');
                            img.src = newSrc;
                            img.alt = card.querySelector('.season-name')?.textContent || '';
                            posterEl.appendChild(img);
                        }
                    }
                }
            }

            // Backfill overview (textContent is safe from XSS)
            const backfilledOverview = tmdbSeason?.overview || ownSeason?.overview;
            if (!season.overview && backfilledOverview) {
                season.overview = backfilledOverview;
                const infoEl = card.querySelector('.season-info');
                if (infoEl && !infoEl.querySelector('.season-overview')) {
                    const overviewEl = document.createElement('div');
                    overviewEl.className = 'season-overview';
                    overviewEl.textContent = season.overview;
                    infoEl.appendChild(overviewEl);
                }
            }

            // Backfill airDate (episode date first, then TMDB fallback)
            if (!season.airDate) {
                const epDate = epDateMap[sNum];
                const tmdbDate = tmdbSeason?.air_date || '';
                const bestDate = epDate || (isValidDate(tmdbDate) ? tmdbDate : '');
                // Spoiler Guard leaves only the year of a date it hides.
                const year = bestDate ? new Date(bestDate).getFullYear() : (season.jeYear || epYearMap[sNum] || tmdbSeason?.jeYear);
                if (bestDate) season.airDate = bestDate;
                if (year) {
                    const metaEl = card.querySelector('.season-meta');
                    if (metaEl) {
                        const currentText = metaEl.textContent || '';
                        if (!currentText.includes(String(year))) {
                            metaEl.textContent = `${season.episodeCount} Episodes \u2022 ${year}`;
                        }
                    }
                }
            }
        });
    } catch (e) {
        console.debug(`${logPrefix} Failed to backfill season metadata:`, e);
    }
}

function getSeasonStatusInfo(data, seasonNumber) {
    const seasons = data?.mediaInfo?.seasons;
    if (!Array.isArray(seasons) || !seasonNumber) return null;
    return seasons.find(s => Number(s?.seasonNumber) === Number(seasonNumber)) || null;
}

function getSeasonJellyfinId(seasonInfo, is4k = false) {
    if (!seasonInfo || typeof seasonInfo !== 'object') return null;
    if (is4k) {
        return seasonInfo.jellyfinMediaId4k || seasonInfo.jellyfinSeasonId4k || seasonInfo.jellyfinId4k || null;
    }
    return seasonInfo.jellyfinMediaId || seasonInfo.jellyfinSeasonId || seasonInfo.jellyfinId || null;
}

function buildSeasonAvailabilityLinks(seasonInfo, jellyfinSeasonId = null, jellyfinSeasonId4k = null) {
    const normalStatus = seasonInfo?.status;
    const status4k = seasonInfo?.status4k;
    // A season is only "available" if Jellyseerr says so AND we have a real Jellyfin ID to back it up.
    // If Jellyseerr reports status 5 (available) but there's no jellyfinSeasonId, the library entry
    // was deleted and Jellyseerr's status is stale — don't show the Available chip.
    const isNormalAvailable = (normalStatus === MediaStatus.AVAILABLE && !!jellyfinSeasonId)
        || normalStatus === MediaStatus.PARTIALLY_AVAILABLE
        || (!normalStatus && !!jellyfinSeasonId);
    const is4kAvailable = (status4k === MediaStatus.AVAILABLE && !!jellyfinSeasonId4k)
        || status4k === MediaStatus.PARTIALLY_AVAILABLE
        || (!status4k && !!jellyfinSeasonId4k);

    const pills = [];

    if (isNormalAvailable) {
        if (jellyfinSeasonId) {
            pills.push(`<a is="emby-linkbutton" class="season-link-chip available" href="#!/details?id=${encodeURIComponent(jellyfinSeasonId)}">Available</a>`);
        } else {
            pills.push('<span class="season-link-chip available">Available</span>');
        }
    }

    if (is4kAvailable) {
        if (jellyfinSeasonId4k) {
            pills.push(`<a is="emby-linkbutton" class="season-link-chip available-4k" href="#!/details?id=${encodeURIComponent(jellyfinSeasonId4k)}">4K Available</a>`);
        } else if (jellyfinSeasonId) {
            pills.push(`<a is="emby-linkbutton" class="season-link-chip available-4k" href="#!/details?id=${encodeURIComponent(jellyfinSeasonId)}">4K Available</a>`);
        } else {
            pills.push('<span class="season-link-chip available-4k">4K Available</span>');
        }
    }

    if (!pills.length) return '';
    return `<div class="season-links">${pills.join('')}</div>`;
}

async function fetchJellyfinSeasonMap(seriesId) {
    const userId = ApiClient.getCurrentUserId?.();
    if (!userId || !seriesId) return {};

    try {
        const response = await ApiClient.ajax({
            type: 'GET',
            url: ApiClient.getUrl(`/Users/${userId}/Items`, {
                ParentId: seriesId,
                IncludeItemTypes: 'Season',
                Recursive: false,
                Fields: 'ParentIndexNumber,IndexNumber,Name'
            }),
            dataType: 'json'
        });

        const map = {};
        const items = Array.isArray(response?.Items) ? response.Items : [];
        for (const season of items) {
            const seasonNumber = Number(season?.IndexNumber);
            if (season?.Id && Number.isFinite(seasonNumber) && seasonNumber > 0) {
                map[seasonNumber] = { id: season.Id, name: season.Name || null };
            }
        }
        return map;
    } catch (error) {
        console.debug(`${logPrefix} Could not load Jellyfin season links:`, error);
        return {};
    }
}

async function enrichSeasonCardsWithJellyfinLinks(data, modal = state.currentModal) {
    if (!modal || data?.mediaType === 'movie') return;

    const cards = modal.querySelectorAll('[data-season-number]');
    if (!cards.length) return;

    const seriesId = data?.mediaInfo?.jellyfinMediaId;
    if (!seriesId) return;

    if (!data._jellyfinSeasonIdMap) {
        data._jellyfinSeasonIdMap = await fetchJellyfinSeasonMap(seriesId);
    }

    cards.forEach(card => {
        const seasonNumber = Number(card.dataset.seasonNumber);
        const mount = card.querySelector('[data-season-links]');
        if (!mount || !Number.isFinite(seasonNumber)) return;

        const seasonInfo = getSeasonStatusInfo(data, seasonNumber);
        const jellyfinEntry = data._jellyfinSeasonIdMap?.[seasonNumber];
        const jellyfinId = typeof jellyfinEntry === 'object' ? jellyfinEntry?.id : jellyfinEntry;
        const seasonId = jellyfinId || getSeasonJellyfinId(seasonInfo, false) || null;
        const seasonId4k = getSeasonJellyfinId(seasonInfo, true) || null;
        mount.innerHTML = buildSeasonAvailabilityLinks(seasonInfo, seasonId, seasonId4k);

        // Override the season display name with what Jellyfin actually calls it,
        // so TVDB subtitles like "Beast Hunters" are replaced with "Season 3".
        const jellyfinName = typeof jellyfinEntry === 'object' ? jellyfinEntry?.name : null;
        if (jellyfinName) {
            const nameEl = card.querySelector('.season-name');
            if (nameEl) nameEl.textContent = jellyfinName;
        }
    });
}

/**
 * Folds season statuses into a per-season map, the way checkForUnrequestedSeasons
 * combines request and library statuses: a status replaces an empty entry, and
 * otherwise only a lower one.
 * @param {Object<string, number|undefined>} statusMap - Season number to merged status; updated in place.
 * @param {Array<{seasonNumber: number, status: (number|undefined)}>} seasons - Seasons to fold in, in order.
 */
function mergeSeasonStatuses(statusMap, seasons) {
    for (const season of seasons) {
        const seasonNum = season.seasonNumber;
        const status = season.status;
        if (!statusMap[seasonNum] || status > statusMap[seasonNum]) {
            statusMap[seasonNum] = status;
        }
    }
}

/**
 * Whether any of the show's seasons is requestable for a given merged status map.
 * @param {Array<{seasonNumber: number}>} tmdbSeasons - Regular seasons with episodes.
 * @param {Object<string, number|undefined>} statusMap - Season number to merged status.
 * @param {string|null} jellyfinMediaId - The series' Jellyfin id from Seerr, if any.
 * @param {Object<number, boolean>|null} jellyfinSeasonPresenceMap - Seasons Jellyfin has, or null when unknown.
 * @returns {boolean} True if at least one season can be requested.
 */
function hasRequestableSeason(tmdbSeasons, statusMap, jellyfinMediaId, jellyfinSeasonPresenceMap) {
    for (const tmdbSeason of tmdbSeasons) {
        const rawStatus = statusMap[tmdbSeason.seasonNumber];
        const effectiveStatus = JE.seerrStatus.effectiveMediaStatus(
            rawStatus, jellyfinMediaId, jellyfinSeasonPresenceMap, tmdbSeason.seasonNumber
        );
        if (JE.seerrStatus.isRequestable(effectiveStatus)) {
            return true;
        }
    }
    return false;
}

/**
 * Whether the show's Seerr requests could still make a season requestable, given
 * only its library statuses and Jellyfin's seasons. A request gives a season one of
 * Seerr's request statuses (1-5), merged before the library's. However many
 * requests there are, each season ends as it would with no request or with a
 * single one of those statuses, so trying each covers every possible request list.
 * @param {Array<{seasonNumber: number}>} tmdbSeasons - Regular seasons with episodes.
 * @param {Array|null|undefined} mediaSeasons - Seerr's mediaInfo.seasons.
 * @param {string|null} jellyfinMediaId - The series' Jellyfin id from Seerr, if any.
 * @param {Object<number, boolean>|null} jellyfinSeasonPresenceMap - Seasons Jellyfin has, or null when unknown.
 * @returns {boolean} False only when no request list could make any season requestable.
 */
function requestsCouldMakeSeasonRequestable(tmdbSeasons, mediaSeasons, jellyfinMediaId, jellyfinSeasonPresenceMap) {
    for (const requestStatus of [undefined, ...Object.values(RequestStatus)]) {
        const statusMap = {};
        if (requestStatus !== undefined) {
            mergeSeasonStatuses(statusMap, tmdbSeasons.map(s => ({ seasonNumber: s.seasonNumber, status: requestStatus })));
        }
        if (mediaSeasons) mergeSeasonStatuses(statusMap, mediaSeasons);
        if (hasRequestableSeason(tmdbSeasons, statusMap, jellyfinMediaId, jellyfinSeasonPresenceMap)) {
            return true;
        }
    }
    return false;
}

/**
 * A season presence map in which Jellyfin has every one of the show's seasons.
 * @param {Array<{seasonNumber: number}>} tmdbSeasons - Regular seasons with episodes.
 * @returns {Object<number, boolean>} Season number to true for each season.
 */
function allSeasonsPresent(tmdbSeasons) {
    const allPresent = {};
    for (const tmdbSeason of tmdbSeasons) allPresent[tmdbSeason.seasonNumber] = true;
    return allPresent;
}

/**
 * Whether Jellyfin's seasons could change the answer for a merged status map.
 * They can only turn an Available season into a requestable one (missing from
 * Jellyfin), so they decide exactly when the answer differs between Jellyfin
 * having none of the seasons and having all of them.
 * @param {Array<{seasonNumber: number}>} tmdbSeasons - Regular seasons with episodes.
 * @param {Object<string, number|undefined>} statusMap - Season number to merged status.
 * @param {string|null} jellyfinMediaId - The series' Jellyfin id from Seerr, if any.
 * @returns {boolean} True when the answer depends on which seasons Jellyfin has.
 */
function seasonPresenceCouldDecide(tmdbSeasons, statusMap, jellyfinMediaId) {
    return hasRequestableSeason(tmdbSeasons, statusMap, jellyfinMediaId, {})
        !== hasRequestableSeason(tmdbSeasons, statusMap, jellyfinMediaId, allSeasonsPresent(tmdbSeasons));
}

/**
 * Reads which seasons Jellyfin has for a series, as the current user sees it.
 * @param {string} jellyfinMediaId - The series' Jellyfin id.
 * @param {AbortSignal} [signal] - Cancels the lookup.
 * @param {number} [timeoutMs] - Gives up after this long; no limit when omitted.
 * @returns {Promise<Object<number, boolean>|null>} Season number to true for each season
 *   Jellyfin has, or null when unknown (no user, or the lookup failed, timed out or was cancelled).
 */
async function fetchJellyfinSeasonPresence(jellyfinMediaId, signal, timeoutMs) {
    let jellyfinSeasonPresenceMap = null;
    try {
        const userId = ApiClient.getCurrentUserId?.();
        if (userId) {
            const resp = await JE.core.api.fetch(ApiClient.getUrl(`/Users/${userId}/Items`, {
                ParentId: jellyfinMediaId,
                IncludeItemTypes: 'Season',
                Recursive: false,
                Fields: 'IndexNumber'
            }), { skipRetry: true, signal, timeoutMs });
            jellyfinSeasonPresenceMap = {};
            for (const s of (resp?.Items || [])) {
                const idx = Number(s?.IndexNumber);
                if (Number.isFinite(idx) && idx >= 0) jellyfinSeasonPresenceMap[idx] = true;
            }
        }
    } catch (_) {}
    return jellyfinSeasonPresenceMap;
}

/**
 * Check if a TV show has any unrequested seasons by querying the request endpoint
 * @param {object} data - The TV show data from Jellyseerr
 * @param {AbortSignal} [signal] - Cancels the lookups (a details page left
 *   before they answered); the result is then meaningless and false.
 * @returns {Promise<boolean>} - True if there are seasons that can be requested
 */
async function checkForUnrequestedSeasons(data, signal) {
    // Get all seasons from TMDB data that have episodes (excluding specials and unaired seasons)
    const tmdbSeasons = (data.seasons || []).filter(s => s.seasonNumber > 0 && s.episodeCount > 0);
    if (tmdbSeasons.length === 0) return false;

    const tmdbId = data.id;

    try {
        // Check if any TMDB season is unrequested. Status 0/undefined and 1
        // (Unknown) mean it has never been requested. Status 7 (Deleted) means
        // a prior request was removed and the season can be re-requested.
        // Status 5 (Available) can be stale: Seerr keeps showing a season as
        // available after it was deleted from the library. The show-level check
        // (!jellyfinMediaId) only catches full-show deletions; for partial
        // deletions (one missing season in an otherwise-present show) the show
        // still has a jellyfinMediaId so the old check misses them. Query
        // Jellyfin directly to get the authoritative per-season presence map.
        const jellyfinMediaId = data.mediaInfo?.jellyfinMediaId || null;
        const mediaSeasons = data.mediaInfo && data.mediaInfo.seasons;
        let jellyfinSeasonPresenceMap = null;

        // The request list (up to 500 requests, not cached by the server) can
        // only raise a season's merged status, and Jellyfin's seasons can only
        // turn an Available season into a requestable one. When no request
        // could leave any season requestable, the answer is false whatever the
        // list holds, so it is not downloaded. Whether a request could:
        // - not even with Jellyfin lacking every season (every season blocked,
        //   say): no, so answer false and ask neither;
        // - even with Jellyfin having every season: yes, so read the list first,
        //   as before, and Jellyfin's seasons after it if they decide;
        // - otherwise (a show the library already has in full, say) Jellyfin's
        //   seasons settle it: read them first, but wait no longer than
        //   SEASON_LOOKUP_HEAD_START_MS once the lookup starts, so a hung lookup
        //   can't hold back the list. Without them (none in time, or the
        //   lookup failed) assume Jellyfin lacks them all.
        // Never the other way round: true always needs the list, and a failed
        // download answers false below.
        if (!requestsCouldMakeSeasonRequestable(tmdbSeasons, mediaSeasons, jellyfinMediaId, {})) {
            return false;
        }
        if (jellyfinMediaId
            && !requestsCouldMakeSeasonRequestable(tmdbSeasons, mediaSeasons, jellyfinMediaId, allSeasonsPresent(tmdbSeasons))) {
            jellyfinSeasonPresenceMap = await fetchJellyfinSeasonPresence(jellyfinMediaId, signal, SEASON_LOOKUP_HEAD_START_MS);
            if (signal?.aborted) return false; // cancelled by the caller
            if (!requestsCouldMakeSeasonRequestable(tmdbSeasons, mediaSeasons, jellyfinMediaId, jellyfinSeasonPresenceMap ?? {})) {
                return false;
            }
        }

        // Query the request endpoint to get ALL requests for this show. Through
        // the core client (single attempt, like ApiClient.ajax) so the caller's
        // signal really cancels the request instead of only its result.
        const response = await JE.core.api.plugin('/jellyseerr/request?take=500&skip=0&filter=all', { skipRetry: true, signal });

        // Collect all season statuses from all requests for this TMDB ID
        const statusMap = {};

        if (response.results) {
            for (const request of response.results) {
                if (request.type === 'tv' && request.media && request.media.tmdbId === tmdbId) {
                    if (request.seasons) {
                        mergeSeasonStatuses(statusMap, request.seasons);
                    }
                }
            }
        }

        // Also check mediaInfo.seasons for available seasons
        if (mediaSeasons) {
            mergeSeasonStatuses(statusMap, mediaSeasons);
        }

        // When Jellyfin's seasons decide the answer, read them after the list
        // (again, if they were read above), so a season added to or removed
        // from Jellyfin while it loaded counts. Otherwise any Jellyfin answer,
        // or none, gives the same result.
        if (jellyfinMediaId && seasonPresenceCouldDecide(tmdbSeasons, statusMap, jellyfinMediaId)) {
            jellyfinSeasonPresenceMap = await fetchJellyfinSeasonPresence(jellyfinMediaId, signal);
            if (signal?.aborted) return false; // cancelled by the caller
        }

        return hasRequestableSeason(tmdbSeasons, statusMap, jellyfinMediaId, jellyfinSeasonPresenceMap);
    } catch (error) {
        if (signal?.aborted) return false; // cancelled by the caller, not a failure
        console.error(`[More Info Modal] Error checking unrequested seasons:`, error);
        return false;
    }
}

/**
 * Build seasons section (TV shows only)
 */
function buildSeasonsSection(data) {
    if (!data.seasons || !data.seasons.length) return '';

    return `
        <div class="seasons-section">
            <h3>Seasons</h3>
            <div class="seasons-grid">
                ${data.seasons.map(season => {
                    const seasonInfo = getSeasonStatusInfo(data, season.seasonNumber);
                    const seasonJellyfinId = getSeasonJellyfinId(seasonInfo, false);
                    const seasonJellyfinId4k = getSeasonJellyfinId(seasonInfo, true);
                    const seasonPosterPath = season.posterPath
                        || (data.posterPath && isValidPosterPath(data.posterPath) ? data.posterPath : null);
                    const posterUrl = seasonPosterPath
                        ? `https://image.tmdb.org/t/p/w185${seasonPosterPath}`
                        : '';

                    // Derive a display name: if the API returns just the number (TheTVDB), generate a proper label.
                    // The numeric regex catches bare numbers and zero-padded variants (e.g., "01");
                    // this may also match year-named seasons, which is an acceptable tradeoff.
                    const sNum = season.seasonNumber;
                    const trimmedName = (season.name || '').trim();
                    const isNumericOnly = trimmedName === String(sNum) || /^0*\d+$/.test(trimmedName);
                    const displayName = (trimmedName && !isNumericOnly)
                        ? trimmedName
                        : (sNum === 0 ? JE.t('jellyseerr_season_specials') : JE.t('jellyseerr_season_name', { number: sNum }));
                    const seasonYear = season.jeYear || (season.airDate && isValidDate(season.airDate) ? season.airDate.substring(0, 4) : '');

                    return `
                        <div class="season-card" data-season-number="${escapeHtml(String(sNum))}">
                            <div class="season-poster">
                                ${posterUrl ? `<img src="${escapeHtml(posterUrl)}" alt="${escapeHtml(displayName)}" />` : ''}
                            </div>
                            <div class="season-info">
                                <div class="season-name">${escapeHtml(displayName)}</div>
                                <div class="season-meta">
                                    ${escapeHtml(season.episodeCount || 0)} Episodes
                                    ${seasonYear ? ` \u2022 ${escapeHtml(seasonYear)}` : ''}
                                </div>
                                <div data-season-links>${buildSeasonAvailabilityLinks(seasonInfo, seasonJellyfinId, seasonJellyfinId4k)}</div>
                                ${season.overview ? `<div class="season-overview">${escapeHtml(season.overview)}</div>` : ''}
                            </div>
                        </div>
                    `;
                }).join('')}
            </div>
        </div>
    `;
}
    internal.backfillSeasonMetadata = backfillSeasonMetadata;
    internal.getSeasonStatusInfo = getSeasonStatusInfo;
    internal.getSeasonJellyfinId = getSeasonJellyfinId;
    internal.buildSeasonAvailabilityLinks = buildSeasonAvailabilityLinks;
    internal.fetchJellyfinSeasonMap = fetchJellyfinSeasonMap;
    internal.enrichSeasonCardsWithJellyfinLinks = enrichSeasonCardsWithJellyfinLinks;
    internal.checkForUnrequestedSeasons = checkForUnrequestedSeasons;
    internal.buildSeasonsSection = buildSeasonsSection;

})(window.JellyfinEnhanced);
