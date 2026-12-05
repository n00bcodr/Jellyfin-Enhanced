/**
 * @file Details-page media-info chips: watch progress, file size, bitrate and audio languages.
 * Split from features.js (code motion; bodies verbatim).
 */
(function(JE) {
    'use strict';

    JE.internals = JE.internals || {};
    const internal = JE.internals.features = JE.internals.features || {};

    // In-memory cache to avoid repeated fetches when data is unavailable or unchanged
    const WATCHPROGRESS_CACHE_TTL = 60 * 60 * 1000; // 1 hour
    const FILESIZE_CACHE_TTL = 60 * 60 * 1000; // 1 hour
    const LANGUAGE_CACHE_TTL = 60 * 60 * 1000; // 1 hour
    const watchProgressCache = new Map(); // Map<itemId, { progress: number, totalPlaybackTicks: number, totalRuntimeTicks: number, ts: number }>
    const fileSizeCache = new Map(); // Map<itemId, { size: number|null, unavailable: boolean, ts: number }>
    const audioLanguageCache = new Map(); // Map<itemId, { languages: Array, unavailable: boolean, ts: number }>
    // The watch-progress and file-size chips of one page share a single
    // /item-stats request (both values come from the same server-side walk).
    const ITEMSTATS_CACHE_TTL = 60 * 60 * 1000; // 1 hour
    // Map<`${itemId}|${mediaSourceId}`, { promise: Promise<object>, ts: number,
    //   prefetched: boolean, visit: object|null, ctl: AbortController|null }>.
    // `prefetched` marks a details-visit prefetch (see prefetchItemStats).
    // `visit` and `ctl` are only kept until a chip takes it over: the entry
    // outlives the visit, and the visit holds its view and item.
    const itemStatsRequests = new Map();

    // Watch progress is per-user (and item metadata is fetched with the
    // signed-in user's access) — never carry it across a user switch.
    JE.session?.onUserChange('details-media-info', () => {
        watchProgressCache.clear();
        fileSizeCache.clear();
        audioLanguageCache.clear();
        // A prefetch no chip has taken over belongs to the previous user.
        for (const entry of itemStatsRequests.values()) {
            if (entry.visit) entry.ctl?.abort();
        }
        itemStatsRequests.clear();
    });

    /**
     * Fetches the size and watch progress of an item (and its children) in one
     * request. The same in-flight or recent request is handed to every caller
     * asking for the same item and media source, so the two chips of a details
     * page cost one round trip instead of two.
     * @param {string} itemId The ID of the item.
     * @param {string|null} mediaSourceId Optional selected media source (only affects the size).
     * @param {object|null} [prefetchVisit=null] The details visit when called as a prefetch.
     * @returns {Promise<object>} `{ size, progress, totalPlaybackTicks, totalRuntimeTicks }`; rejects on a failed request.
     */
    function fetchItemStats(itemId, mediaSourceId, prefetchVisit = null) {
        const key = `${itemId}|${mediaSourceId || ''}`;
        const now = Date.now();
        const existing = itemStatsRequests.get(key);
        if (existing && (now - existing.ts) < ITEMSTATS_CACHE_TTL) {
            if (existing.prefetched && !prefetchVisit) {
                // A chip takes over a details-visit prefetch. A failed prefetch
                // is never shown: the chip asks again, as it would have without
                // the prefetch (the failed entry is already gone, so the second
                // chip shares that request). Not after a user switch, where
                // the chip discards the answer anyway.
                existing.visit = null;
                existing.ctl = null;
                const claimEpoch = JE.session ? JE.session.getEpoch() : 0;
                return existing.promise.catch((error) => {
                    if (JE.session && !JE.session.isCurrent(claimEpoch)) throw error;
                    return fetchItemStats(itemId, mediaSourceId);
                });
            }
            return existing.promise;
        }

        const path = `/item-stats/${ApiClient.getCurrentUserId()}/${itemId}${mediaSourceId ? `?mediaSourceId=${encodeURIComponent(mediaSourceId)}` : ''}`;
        // Through JE's request limiter, which keeps sockets free for
        // jellyfin-web's own requests (the chips start fetching as soon as
        // they are placed, while the page is still loading). A prefetch can
        // be aborted, so one still queued when its visit ends is never sent.
        const ctl = prefetchVisit ? new AbortController() : null;
        const promise = JE.core?.api?.plugin
            ? JE.core.api.plugin(path, ctl ? { skipRetry: true, signal: ctl.signal } : { skipRetry: true })
            : ApiClient.ajax({ type: 'GET', url: ApiClient.getUrl(`/JellyfinEnhanced${path}`), dataType: 'json' });
        const entry = { promise, ts: now, prefetched: !!prefetchVisit, visit: prefetchVisit, ctl };
        itemStatsRequests.set(key, entry);
        // A failed request is not kept: the next visit may try again.
        promise.catch(() => {
            if (itemStatsRequests.get(key) === entry) itemStatsRequests.delete(key);
        });
        return promise;
    }

    /**
     * Starts the item-stats request of a details visit before the chips are
     * placed (they take it over through fetchItemStats). Only when a chip that
     * is on would request: the same cache checks as displayWatchProgress and
     * displayItemSize.
     * @param {string} itemId The ID of the item.
     * @param {string|null} mediaSourceId The source the chips will be given.
     * @param {{watchProgress: boolean, fileSize: boolean}} chips Which chips are on.
     * @param {object} visit The details visit (see discardItemStatsPrefetch).
     */
    function prefetchItemStats(itemId, mediaSourceId, { watchProgress, fileSize }, visit) {
        if (!JE.core?.api?.plugin) return;
        const now = Date.now();
        const progress = watchProgressCache.get(itemId);
        const size = fileSizeCache.get(`${itemId}|${mediaSourceId || ''}`);
        const needed = (watchProgress && !(progress && (now - progress.ts) < WATCHPROGRESS_CACHE_TTL))
            || (fileSize && !(size && (now - size.ts) < FILESIZE_CACHE_TTL));
        if (needed) fetchItemStats(itemId, mediaSourceId, visit).catch(() => {});
    }

    /**
     * Drops a visit's prefetches no chip took over, successful or not, so a
     * later visit asks again exactly as it would have without them; one still
     * queued is aborted and never sent.
     * @param {object} visit The details visit that ended.
     */
    function discardItemStatsPrefetch(visit) {
        for (const [key, entry] of itemStatsRequests) {
            if (entry.visit !== visit) continue; // taken over, or another visit's
            entry.ctl?.abort();
            itemStatsRequests.delete(key);
        }
    }

    /**
     * Resolves in the next animation frame, so a chip's DOM write lands with
     * the frame's own style/layout pass instead of forcing an extra one (the
     * write itself is a few characters). In a hidden tab frames pause, and
     * the write waits until the tab is shown.
     * @returns {Promise<void>}
     */
    function nextFrame() {
        return new Promise((resolve) => requestAnimationFrame(() => resolve()));
    }

    /**
     * Converts bytes into a human-readable format (e.g., KB, MB, GB).
     * @param {number} bytes The size in bytes.
     * @returns {string} The human-readable file size.
     */
    function formatSize(bytes) {
        if (bytes === 0) return '0 Bytes';
        const k = 1024;
        const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB', 'PB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        const formattedSize = parseFloat((bytes / Math.pow(k, i)).toFixed(2));
        return `${formattedSize} ${sizes[i]}`;
    }

    /**
     * Shows the total watch progress (in %) of an item (and its children) on its details page.
     * @param {string} itemId The ID of the item.
     * @param {HTMLElement} container The DOM element to append the info to.
     * @param {string|null} [mediaSourceId=null] The page's selected media source, so the
     *   request is shared with the file-size chip (the progress itself ignores it).
     */
    async function displayWatchProgress(itemId, container, mediaSourceId = null) {
        // show itemMiscInfo if hidden like on season pages
        if (container.classList.contains('hide')) {
            container.classList.remove('hide')
        }

        const existing = container.querySelector('.mediaInfoItem-watchProgress');
        if (existing) {
            // If already rendered for this itemId, do nothing
            if (existing.dataset.itemId === itemId) return;
            // Different item now; replace the element
            existing.remove();
        }

        // Check cache first to avoid repeated network calls
        const now = Date.now();
        const cached = watchProgressCache.get(itemId);

        const placeholder = document.createElement('div');
        placeholder.className = 'mediaInfoItem mediaInfoItem-watchProgress';
        placeholder.dataset.itemId = itemId;
        placeholder.title = JE.t('watch_progress_tooltip');
        placeholder.style.display = 'flex';
        placeholder.style.verticalAlign = 'middle';
        placeholder.style.alignItems = 'center';
        placeholder.style.margin = '0 1em 0 0 !important';
        placeholder.style.cursor = 'pointer';
        const getWatchProgressDisplay = (watchProgress, mode) => {
            const safeTotal = Math.max(0, watchProgress.totalRuntimeTicks || 0);
            const safePlayed = Math.max(0, Math.min(safeTotal, watchProgress.totalPlaybackTicks || 0));

            if (mode === 'time') {
                return `${getTimeString(safePlayed)} / ${getTimeString(safeTotal)}`;
            }

            if (mode === 'remaining') {
                const remaining = Math.max(0, safeTotal - safePlayed);
                return `-${getTimeString(remaining)} / ${getTimeString(safeTotal)}`;
            }

            return `${watchProgress.progress}%`;
        };

        const persistWatchProgressMode = (mode) => {
            if (!window.JellyfinEnhanced) return;
            window.JellyfinEnhanced.currentSettings = window.JellyfinEnhanced.currentSettings || {};
            window.JellyfinEnhanced.currentSettings.watchProgressMode = mode;
            if (typeof window.JellyfinEnhanced.saveUserSettings === 'function') {
                window.JellyfinEnhanced.saveUserSettings('settings.json', window.JellyfinEnhanced.currentSettings);
            }
        };

        const nextWatchProgressMode = (currentMode) => {
            if (currentMode === 'percentage') return 'time';
            if (currentMode === 'time') return 'remaining';
            return 'percentage';
        };

        // onClick handler to toggle between percentage and time-based display
        placeholder.addEventListener('click', () => {
            const watchProgress = watchProgressCache.get(itemId);
            if (!watchProgress) return;

            const div = document.querySelector(`.mediaInfoItem-watchProgress[data-item-id="${itemId}"]`)
                .querySelector('.mediaInfoItem-watchProgress-value');
            if (!div) return;

            const currentMode = div.dataset.type || 'percentage';
            const newMode = nextWatchProgressMode(currentMode);
            div.dataset.type = newMode;
            div.innerHTML = getWatchProgressDisplay(watchProgress, newMode);
            persistWatchProgressMode(newMode);
        });
        // Show loading indicator
        placeholder.innerHTML = `<span class="material-icons" style="font-size: inherit; margin-right: 0.3em;">hourglass_empty</span> ...`;
        // Insert first so subsequent observer runs are triggered
        container.appendChild(placeholder);

        const getIconSpan = (progress) => {
            const circumference = 2 * Math.PI * 8; // radius = 8
            const offset = circumference - (progress / 100) * circumference;

            if (progress >= 100) {
                // Check circle for fully completed items
                return `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" style="margin-right: 0.3em; display: inline-block; vertical-align: middle;">
                    <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/>
                    <path d="M9.5 15.5l-3-3 1.4-1.4L9.5 12.7l5.6-5.6 1.4 1.4z" fill="currentColor"/>
                </svg>`;
            }

            // For all other progress values (0-99%), use custom SVG
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" style="margin-right: 0.3em; display: inline-block; vertical-align: middle;">
                <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2" opacity="0.2"/>
                <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"
                    style="stroke-dasharray: ${circumference}; stroke-dashoffset: ${offset}; transform: rotate(-90deg); transform-origin: 50% 50%; transition: stroke-dashoffset 0.3s ease;"/>
            </svg>`;
            return `${svg}`;
        }

        // Helper to get time string from ticks
        const getTimeString = (ticks) => {
            const seconds = ticks / 10_000_000;
            const totalMinutes = Math.floor(seconds / 60);
            const totalHours = Math.floor(totalMinutes / 60);
            const totalDays = Math.floor(totalHours / 24);
            const totalMonths = Math.floor(totalDays / 30);
            const totalYears = Math.floor(totalDays / 365);

            let result = '';
            const format = (window.JellyfinEnhanced?.currentSettings?.watchProgressTimeFormat || 'hours');
            if (format === 'hours') {
                // Show hours and minutes (or just minutes if under an hour)
                if (totalHours >= 1) {
                    result += `${totalHours}h`;
                    const minutes = totalMinutes % 60;
                    if (minutes > 0) result += ` ${minutes}m`;
                } else if (totalMinutes > 0) {
                    result = `${totalMinutes}m`;
                } else {
                    result = '0m';
                }
            } else {
                if (totalYears >= 1) {
                    result += `${totalYears}y`;
                    const months = Math.floor((totalDays % 365) / 30);
                    if (months > 0) result += ` ${months}mo`;
                } else if (totalMonths >= 1) {
                    result += `${totalMonths}mo`;
                    const days = totalDays % 30;
                    if (days > 0) result += ` ${days}d`;
                } else if (totalDays >= 1) {
                    result += `${totalDays}d`;
                    const hours = totalHours % 24;
                    if (hours > 0) result += ` ${hours}h`;
                } else if (totalHours >= 1) {
                    result += `${totalHours}h`;
                    const minutes = totalMinutes % 60;
                    if (minutes > 0) result += ` ${minutes}m`;
                } else if (totalMinutes > 0) {
                    result = `${totalMinutes}m`;
                } else {
                    result = '0m';
                }
            }

            return result;
        }

        const getWatchProgressValue = (watchProgress) => {
            const valueDiv = document.createElement('div');
            valueDiv.className = 'mediaInfoItem-watchProgress-value';
            const defaultMode = (window.JellyfinEnhanced?.currentSettings?.watchProgressMode || 'percentage');
            const resolvedMode = (defaultMode === 'time' || defaultMode === 'remaining') ? defaultMode : 'percentage';
            valueDiv.dataset.type = resolvedMode;
            valueDiv.innerHTML = getWatchProgressDisplay(watchProgress, resolvedMode);

            return valueDiv;
        }

        // Helper to render the 0 state
        const renderUnavailable = () => {
            placeholder.innerHTML = getIconSpan(0);
            placeholder.appendChild(getWatchProgressValue({ progress: 0, totalPlaybackTicks: 0, totalRuntimeTicks: 0 }));
        };

        // The request starts right away (it costs the main thread nothing
        // while in flight); only the tiny DOM write waits for a frame. Waiting
        // for an idle period before even asking left the chip blank for up
        // to ~1.2 s on a busy details page.
        const useCached = !!(cached && (now - cached.ts) < WATCHPROGRESS_CACHE_TTL);
        const statsPromise = useCached ? null : fetchItemStats(itemId, mediaSourceId);
        // Handled below; this only keeps an early failure from being reported
        // as unhandled before the await is reached.
        statsPromise?.catch(() => {});
        const performFetch = async () => {
            if (useCached) {
                // Known value: fill it in straight away, so a chip re-placed
                // after Jellyfin re-renders the row never flashes "...".
                if (!cached.progress) {
                    renderUnavailable();
                    return;
                }
                placeholder.innerHTML = getIconSpan(cached.progress);
                placeholder.appendChild(getWatchProgressValue(cached));
                return;
            }

            // Watch progress is per-user: a response resolving after a user
            // switch must not repopulate the cache that was just reset.
            const requestEpoch = JE.session ? JE.session.getEpoch() : 0;
            const isCurrent = () => !JE.session || JE.session.isCurrent(requestEpoch);
            try {
                const itemResult = await statsPromise;
                await nextFrame();

                const watchProgress = {
                    progress: itemResult?.progress ?? 0,
                    totalPlaybackTicks: itemResult?.totalPlaybackTicks ?? 0,
                    totalRuntimeTicks: itemResult?.totalRuntimeTicks ?? 0,
                    ts: now
                };
                // A stale response must neither render (the DOM now belongs
                // to the new user's session) nor be cached.
                if (!isCurrent()) return;
                placeholder.innerHTML = getIconSpan(watchProgress.progress);
                placeholder.appendChild(getWatchProgressValue(watchProgress));

                watchProgressCache.set(itemId, watchProgress);
            } catch (error) {
                console.error('🪼 Jellyfin Enhanced: Error fetching watch progress for ID %s:', itemId, error);
                if (!isCurrent()) return;
                // Keep placeholder with 0 to prevent repeated calls
                renderUnavailable();
                watchProgressCache.set(itemId, { progress: 0, totalPlaybackTicks: 0, totalRuntimeTicks: 0, ts: now });
            }
        };

        performFetch();
    }

    /**
     * Shows the total file size of an item on its details page.
     * @param {string} itemId The ID of the item.
     * @param {HTMLElement} container The DOM element to append the info to.
     */
    async function displayItemSize(itemId, container, mediaSourceId = null) {
        const requestEpoch = JE.session ? JE.session.getEpoch() : 0;
        const isCurrent = () => !JE.session || JE.session.isCurrent(requestEpoch);
        const cacheKey = `${itemId}|${mediaSourceId || ''}`;
        const existing = container.querySelector('.mediaInfoItem-fileSize');
        if (existing) {
            if (existing.dataset.itemId === itemId && existing.dataset.sourceId === (mediaSourceId || '')) return;
            existing.remove();
        }

        // Check cache first to avoid repeated network calls
        const now = Date.now();
        const cached = fileSizeCache.get(cacheKey);

        const placeholder = document.createElement('div');
        placeholder.className = 'mediaInfoItem mediaInfoItem-fileSize';
        placeholder.dataset.itemId = itemId;
        placeholder.dataset.sourceId = mediaSourceId || '';
        placeholder.title = JE.t('file_size_tooltip');
        placeholder.style.display = 'flex';
        placeholder.style.alignItems = 'center';
        placeholder.style.margin = '0 1em 0 0 !important';
        // Show loading indicator
        placeholder.innerHTML = `<span class="material-icons" style="font-size: inherit; margin-right: 0.3em;">hourglass_empty</span> ...`;
        // Insert first so subsequent observer runs are triggered
        container.appendChild(placeholder);

        // Helper to render a dash (no data) but keep the element
        const renderUnavailable = () => {
            placeholder.innerHTML = `<span class="material-icons" style="font-size: inherit; margin-right: 0.3em;">save</span> -`;
        };

        // The request starts right away (shared with the watch-progress chip);
        // only the tiny DOM write waits for a frame (see displayWatchProgress).
        const useCached = !!(cached && (now - cached.ts) < FILESIZE_CACHE_TTL);
        const statsPromise = useCached ? null : fetchItemStats(itemId, mediaSourceId);
        statsPromise?.catch(() => {});
        const performFetch = async () => {
            if (useCached) {
                // Known value: fill it in straight away (see displayWatchProgress).
                if (cached.unavailable || !cached.size) {
                    renderUnavailable();
                    return;
                }
                placeholder.style.verticalAlign = 'middle';
                placeholder.innerHTML = `<span class="material-icons" style="font-size: inherit; margin-right: 0.3em;">save</span>${formatSize(cached.size)}`;
                return;
            }

            try {
                const itemResult = await statsPromise;
                await nextFrame();
                if (!isCurrent()) return;
                const totalSize = itemResult?.size ?? 0;

                if (totalSize > 0) {
                    placeholder.style.verticalAlign = 'middle';
                    placeholder.innerHTML = `<span class="material-icons" style="font-size: inherit; margin-right: 0.3em;">save</span>${formatSize(totalSize)}`;
                    fileSizeCache.set(cacheKey, { size: totalSize, unavailable: false, ts: now });
                } else {
                    renderUnavailable();
                    fileSizeCache.set(cacheKey, { size: null, unavailable: true, ts: now });
                }
            } catch (error) {
                if (!isCurrent()) return;
                console.error('🪼 Jellyfin Enhanced: Error fetching item size for ID %s:', itemId, error);
                // Keep placeholder with dash to prevent repeated calls
                renderUnavailable();
                fileSizeCache.set(cacheKey, { size: null, unavailable: true, ts: now });
            }
        };

        performFetch();
    }

    /** Total bitrate in Mbps with one decimal, or in kbps below 1 Mbps (as the Bitrate quality tag). */
    function formatBitrate(bitsPerSecond) {
        const value = Number(bitsPerSecond);
        if (!Number.isFinite(value) || value < 1000) return null;
        return value >= 1000000 ? `${(value / 1000000).toFixed(1)} Mbps` : `${Math.round(value / 1000)} kbps`;
    }

    const BITRATE_MODES = {
        video: { icon: 'videocam', title: 'bitrate_video_tooltip' },
        total: { icon: 'speed', title: 'bitrate_total_tooltip' }
    };

    /**
     * Shows the selected version's bitrate on a movie or episode page: the video stream's, with the
     * whole file's on click. A value Jellyfin does not know is left out of the cycle.
     * @param {string} itemId The ID of the item.
     * @param {HTMLElement} container The DOM element to append the info to.
     * @param {string|null} [mediaSourceId=null] The page's selected version.
     */
    async function displayItemBitrate(itemId, container, mediaSourceId = null) {
        const sourceKey = mediaSourceId || '';
        const existing = container.querySelector('.mediaInfoItem-bitrate');
        if (existing) {
            if (existing.dataset.itemId === itemId && existing.dataset.sourceId === sourceKey) return;
            existing.remove();
        }

        const requestEpoch = JE.session ? JE.session.getEpoch() : 0;
        const chip = document.createElement('div');
        chip.className = 'mediaInfoItem mediaInfoItem-bitrate';
        chip.dataset.itemId = itemId;
        chip.dataset.sourceId = sourceKey;
        chip.style.display = 'flex';
        chip.style.alignItems = 'center';
        // Insert first so subsequent observer runs are deduplicated
        container.appendChild(chip);

        let item = null;
        try {
            item = await JE.helpers.getItemCached(itemId, { userId: ApiClient.getCurrentUserId() });
        } catch (error) {
            console.error('🪼 Jellyfin Enhanced: Error fetching bitrate for ID %s:', itemId, error);
        }
        await nextFrame();
        if (JE.session && !JE.session.isCurrent(requestEpoch)) return;

        const sources = item?.MediaSources || [];
        const source = sources.find((s) => s.Id === mediaSourceId) || sources[0];
        const values = {
            video: formatBitrate(source?.MediaStreams?.find((s) => s.Type === 'Video')?.BitRate),
            total: formatBitrate(source?.Bitrate)
        };
        const modes = Object.keys(BITRATE_MODES).filter((mode) => values[mode]);
        if (!modes.length) {
            chip.style.display = 'none';
            return;
        }

        const render = (mode) => {
            const { icon, title } = BITRATE_MODES[mode];
            chip.dataset.type = mode;
            chip.title = JE.t(title);
            chip.innerHTML = `<span class="material-icons" style="font-size: inherit; margin-right: 0.3em;">${icon}</span>${values[mode]}`;
        };
        const saved = JE.currentSettings?.itemBitrateMode;
        render(modes.includes(saved) ? saved : modes[0]);
        if (modes.length < 2) return;
        chip.style.cursor = 'pointer';
        chip.addEventListener('click', () => {
            const next = modes[(modes.indexOf(chip.dataset.type) + 1) % modes.length];
            render(next);
            JE.currentSettings.itemBitrateMode = next;
            JE.saveUserSettings?.('settings.json', JE.currentSettings);
        });
    }

    // Flag resolution is shared with the Language Tags overlay via
    // js/core/media-language.js — one map, one region-aware resolver
    // (pt-BR → Brazilian flag, es-419 → Mexican, bare pt/es stay default).

    /**
     * Fetches one item through Enhanced's region-aware tag-data projection.
     * Without the Series/Season quality summary, which these chips never read
     * and which walks every episode's media when the server tag cache holds
     * no entry for the container (cache off or idle).
     * @param {string} userId The user ID.
     * @param {string} itemId The item ID.
     * @param {string|null} [mediaSourceId=null] Optional selected media source.
     * @returns {Promise<object|null>} The projected item or null.
     */
    async function fetchTagDataItem(userId, itemId, mediaSourceId = null) {
        try {
            const response = await ApiClient.ajax({
                type: 'POST',
                url: ApiClient.getUrl(
                    `/JellyfinEnhanced/tag-data/${userId}`,
                    mediaSourceId ? { mediaSourceId, qualitySummary: false } : { qualitySummary: false }
                ),
                data: JSON.stringify([itemId]),
                contentType: 'application/json',
                dataType: 'json'
            });
            return response?.Items?.[0] || null;
        } catch {
            return null;
        }
    }

    /**
     * Fetches the first episode of a series or season for language detection.
     * @param {string} userId The user ID.
     * @param {string} parentId The series or season ID.
     * @param {string|null} [firstEpisodeId=null] Known first episode ID, when available.
     * @returns {Promise<object|null>} The first episode item or null.
     */
    async function fetchFirstEpisodeForLanguage(userId, parentId, firstEpisodeId = null) {
        // The parent /tag-data response normally already identifies its first
        // episode. Stay on the Enhanced path when that ID is available.
        if (firstEpisodeId) {
            const enriched = await fetchTagDataItem(userId, firstEpisodeId);
            if (enriched) return enriched;
        }

        // Native lookup is retained only as a compatibility fallback.
        try {
            const response = await ApiClient.ajax({
                type: 'GET',
                url: ApiClient.getUrl('/Items', {
                    ParentId: parentId,
                    IncludeItemTypes: 'Episode',
                    IsVirtualItem: false,
                    Recursive: true,
                    SortBy: 'PremiereDate',
                    SortOrder: 'Ascending',
                    Limit: 1,
                    Fields: 'MediaStreams,MediaSources',
                    userId: userId
                }),
                dataType: 'json'
            });

            const episode = response.Items?.[0] || null;
            if (!episode?.Id) return episode;

            return await fetchTagDataItem(userId, episode.Id) || episode;
        } catch {
            return null;
        }
    }

    // Language code -> { baseTag, variantTag }
    const languageTagNameCache = new Map();

    /**
     * Resolves the audio-language tag each chip links to: the regional tag if the
     * item has it, else the base tag, else none.
     * @param {string} itemId The item ID.
     * @param {Array<{code: string}>} languages The chips about to be rendered.
     * @returns {Promise<Map<string, string>>} Language code to full tag; empty when the feature is off.
     */
    async function loadLanguageTagMap(itemId, languages) {
        const map = new Map();
        const cfg = JE.pluginConfig;
        if (!cfg?.AudioLanguageTagSyncEnabled || !cfg?.AudioLanguageTagShowAsLinks) return map;
        try {
            const codes = [...new Set(languages.map((l) => l.code))];
            const unknown = codes.filter((c) => !languageTagNameCache.has(c));
            const [item, names] = await Promise.all([
                JE.helpers?.getItemCached
                    ? JE.helpers.getItemCached(itemId)
                    : ApiClient.getItem(ApiClient.getCurrentUserId(), itemId),
                unknown.length
                    ? ApiClient.ajax({
                        type: 'GET',
                        url: ApiClient.getUrl('/JellyfinEnhanced/audio-language-tags', { codes: unknown.join(',') }),
                        dataType: 'json'
                    })
                    : Promise.resolve({})
            ]);
            Object.entries(names || {}).forEach(([code, tags]) => {
                languageTagNameCache.set(code, {
                    baseTag: tags.baseTag ?? tags.BaseTag ?? null,
                    variantTag: tags.variantTag ?? tags.VariantTag ?? null
                });
            });

            const itemTags = new Map((item?.Tags || []).map((t) => [t.toLowerCase(), t]));
            codes.forEach((code) => {
                const tags = languageTagNameCache.get(code);
                if (!tags) return;
                const found = [tags.variantTag, tags.baseTag]
                    .filter(Boolean)
                    .map((t) => itemTags.get(t.toLowerCase()))
                    .find(Boolean);
                if (found) map.set(code, found);
            });
        } catch {
            // Chips render as plain text without links
        }
        return map;
    }

    /**
     * Builds a link to Jellyfin's tag list page.
     * @param {string} tag The full tag, prefix included.
     * @returns {HTMLAnchorElement}
     */
    function createLanguageTagLink(tag) {
        const serverId = ApiClient.serverId();
        const url = `list.html?type=tag&tag=${encodeURIComponent(tag)}&serverId=${serverId}`;
        const link = document.createElement('a');
        link.className = 'audio-language-link';
        link.href = `#!/${url}`;
        link.title = tag;
        link.style.color = 'inherit';
        link.style.textDecoration = 'none';
        link.addEventListener('mouseenter', () => { link.style.textDecoration = 'underline'; });
        link.addEventListener('mouseleave', () => { link.style.textDecoration = 'none'; });
        link.addEventListener('click', (e) => {
            e.preventDefault();
            if (window.Dashboard && typeof window.Dashboard.navigate === 'function') {
                window.Dashboard.navigate(url);
            } else {
                window.location.hash = `!/${url}`;
            }
        });
        return link;
    }

    /**
     * Displays the audio languages of an item (and its children) on its details page.
     * @param {string} itemId The ID of the item.
     * @param {HTMLElement} container The DOM element to append the info to.
     */
    async function displayAudioLanguages(itemId, container, mediaSourceId = null) {
        const requestEpoch = JE.session ? JE.session.getEpoch() : 0;
        const isCurrent = () => !JE.session || JE.session.isCurrent(requestEpoch);
        const cacheKey = `${itemId}|${mediaSourceId || ''}`;
        // show itemMiscInfo if hidden like on season pages
        if (container.classList.contains('hide')) {
            container.classList.remove('hide')
        }

        const existing = container.querySelector('.mediaInfoItem-audioLanguage');
        if (existing) {
            if (existing.dataset.itemId === itemId && existing.dataset.sourceId === (mediaSourceId || '')) return;
            existing.remove();
        }

        const placeholder = document.createElement('div');
        placeholder.className = 'mediaInfoItem mediaInfoItem-audioLanguage';
        placeholder.dataset.itemId = itemId;
        placeholder.dataset.sourceId = mediaSourceId || '';
        placeholder.title = JE.t('audio_language_tooltip');
        placeholder.style.display = 'flex';
        placeholder.style.verticalAlign = 'middle';
        placeholder.style.alignItems = 'center';
        placeholder.style.margin = '0 1em 0 0 !important';
        // Show loading indicator
        placeholder.innerHTML = `<span class="material-icons" style="font-size: inherit; margin-right: 0.3em;">hourglass_empty</span> ...`;
        container.appendChild(placeholder);

        const applyLangStyles = (el) => {
            el.title = JE.t('audio_language_tooltip');
            el.style.display = 'flex';
            el.style.verticalAlign = 'middle';
            el.style.alignItems = 'center';
            el.style.flexDirection = 'row';
            el.style.justifyContent = 'center';
            el.style.flexWrap = 'wrap';
            el.style.textAlign = 'center';
            el.style.gap = '0.1em';
            try { el.style.setProperty('white-space', 'normal', 'important'); } catch (_) { el.style.whiteSpace = 'normal'; }
        };

        // Helper to render unavailable/no data with dash
        const renderUnavailable = () => {
            applyLangStyles(placeholder);
            placeholder.innerHTML = `<span class="material-icons" style="font-size: inherit; margin-right: 0.3em;">translate</span> -`;
        };

        // Helper to render language items with proper DOM elements
        const renderLanguages = (languages, tagMap = new Map()) => {
            // Clear the loading indicator
            placeholder.innerHTML = '';
            placeholder.style.display = 'flex';
            placeholder.style.alignItems = 'center';
            placeholder.style.gap = '0.5em';
            placeholder.title = JE.t('audio_language_tooltip');

            // Add icon
            const icon = document.createElement('span');
            icon.className = 'material-icons';
            icon.style.fontSize = 'inherit';
            icon.style.flexShrink = '0';
            icon.textContent = 'translate';
            placeholder.appendChild(icon);

            const scrollContainer = document.createElement('div');
            scrollContainer.className = 'audio-languages-container';
            scrollContainer.style.display = 'flex';
            scrollContainer.style.flexWrap = 'nowrap';
            scrollContainer.style.gap = '0.1em';
            scrollContainer.style.alignItems = 'center';
            scrollContainer.style.overflowY = 'hidden';

            if (languages.length > 3) { //if there are more than 3 languages, make it scrollable
                scrollContainer.style.overflowX = 'auto';
                scrollContainer.style.scrollBehavior = 'smooth';
                scrollContainer.style.whiteSpace = 'nowrap';
                scrollContainer.style.maxWidth = '20em';
                scrollContainer.style.paddingBottom = '2px';
                scrollContainer.style.touchAction = 'pan-x';
                scrollContainer.style.webkitOverflowScrolling = 'touch';

                // Hide scrollbar
                scrollContainer.style.scrollbarWidth = 'none';
                scrollContainer.style.msOverflowStyle = 'none';
                scrollContainer.style.overflowY = 'hidden';
                scrollContainer.addEventListener('wheel', (e) => {
                    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                        scrollContainer.scrollLeft += e.deltaY;
                        e.preventDefault();
                    }
                }, { passive: false });
                // Inject inline webkit scrollbar hide
                scrollContainer.style.setProperty('::-webkit-scrollbar', 'display: none');

                // Add indicator showing scrollable content
                const indicator = document.createElement('span');
                indicator.className = 'scroll-indicator';
                indicator.style.display = 'inline-block';
                indicator.style.opacity = '0.7';
                indicator.style.fontSize = '0.9em';
                // Glyph is outside Jellyfin's web fonts; a direct generic family
                // avoids the body stack's CJK fallback walk (see icons.js).
                indicator.style.fontFamily = 'sans-serif';
                indicator.textContent = '⇆';
                placeholder.appendChild(indicator);
            }

            languages.forEach((lang, index) => {
                // Create container span with data-lang attribute
                const langSpan = document.createElement('span');
                langSpan.className = 'audio-language-item';
                langSpan.dataset.lang = lang.code;
                langSpan.dataset.langName = lang.name;
                langSpan.style.whiteSpace = 'nowrap';

                const countryCode = JE.core.mediaLanguage.resolveFlag(lang);
                if (countryCode) {
                    const flag = document.createElement('img');
                    flag.src = JE.core.mediaLanguage.flagSrc(countryCode);
                    flag.alt = `${lang.name} flag`;
                    flag.style.width = '18px';
                    flag.style.marginRight = '0.3em';
                    flag.style.borderRadius = '2px';
                    // An unknown region subtag would 404 on the flag CDN;
                    // drop the broken image rather than showing it.
                    flag.onerror = () => flag.remove();
                    langSpan.appendChild(flag);
                }

                const languageTag = tagMap.get(lang.code);
                if (languageTag) {
                    const link = createLanguageTagLink(languageTag);
                    link.textContent = lang.name;
                    langSpan.appendChild(link);
                } else {
                    langSpan.appendChild(document.createTextNode(lang.name));
                }

                scrollContainer.appendChild(langSpan);

                if (index < languages.length - 1) {
                    const separator = document.createElement('span');
                    separator.style.margin = '0 0.25em';
                    separator.textContent = ', ';
                    separator.style.whiteSpace = 'nowrap';
                    scrollContainer.appendChild(separator);
                }
            });

            placeholder.appendChild(scrollContainer);
        };

        // The lookups start right away (they cost the main thread nothing
        // while in flight); the chip is built in the next animation frame so
        // its small DOM write lands with that frame's own layout pass.
        const renderUnavailableInFrame = () => nextFrame().then(() => { if (isCurrent() && placeholder.isConnected) renderUnavailable(); });
        const renderLanguagesInFrame = async (languages) => {
            const tagMap = await loadLanguageTagMap(itemId, languages);
            await nextFrame();
            if (isCurrent() && placeholder.isConnected) renderLanguages(languages, tagMap);
        };
        const performFetch = async () => {
            // Check cache first
            const now = Date.now();
            const cached = audioLanguageCache.get(cacheKey);
            if (cached && (now - cached.ts) < LANGUAGE_CACHE_TTL) {
                // Known value: fill it in straight away (see displayWatchProgress).
                if (cached.unavailable || !cached.languages || cached.languages.length === 0) {
                    renderUnavailable();
                    return;
                }
                // Render from cache
                const tagMap = await loadLanguageTagMap(itemId, cached.languages);
                if (isCurrent() && placeholder.isConnected) renderLanguages(cached.languages, tagMap);
                return;
            }

            try {
                const userId = ApiClient.getCurrentUserId();

                // Always prefer Enhanced's region-aware projection, including
                // when a media version is selected. Native Jellyfin MediaStreams
                // can reduce Matroska LanguageBCP47 / LanguageIETF values such as
                // en-US to their base language (eng). The selected source is
                // therefore filtered server-side before the same resolver used by
                // language tags projects its streams.
                //
                // Keep the native item only as a compatibility fallback if the
                // Enhanced endpoint itself is unavailable.
                const item = await fetchTagDataItem(userId, itemId, mediaSourceId)
                    || (JE.helpers?.getItemCached
                        ? await JE.helpers.getItemCached(itemId, { userId })
                        : await ApiClient.getItem(userId, itemId));

                if (!isCurrent()) return;
                let sourceItem = item;

                // For Series/Season, fetch the first episode to get language info.
                // fetchFirstEpisodeForLanguage enriches that episode through
                // /tag-data before returning it.
                if (item.Type === 'Series' || item.Type === 'Season') {
                    const episode = await fetchFirstEpisodeForLanguage(
                        userId,
                        item.Id,
                        item.FirstEpisode?.Id
                    );
                    if (!isCurrent()) return;
                    if (episode) {
                        sourceItem = episode;
                    } else {
                        // No episodes found
                        await renderUnavailableInFrame();
                        if (!isCurrent()) return;
                        audioLanguageCache.set(cacheKey, { languages: [], unavailable: true, ts: Date.now() });
                        return;
                    }
                }

                const languages = new Set();

                const collectAudioLanguages = (streams) => {
                    streams?.filter(stream => stream.Type === 'Audio').forEach(stream => {
                        const langCode = stream.Language;
                        if (langCode && !JE.core.mediaLanguage.isLanguageless(langCode)) {
                            try {
                                const langName = JE.core.mediaLanguage.displayName(langCode);
                                languages.add(JSON.stringify({ name: langName, code: langCode }));
                            } catch (e) {
                                languages.add(JSON.stringify({ name: langCode.toUpperCase(), code: langCode }));
                            }
                        }
                    });
                };

                // /tag-data exposes its trimmed stream projection directly on
                // MediaStreams. Native Jellyfin items keep streams inside each
                // MediaSource, so support both shapes for graceful fallback.
                const mediaSources = sourceItem?.MediaSources;
                const selectedSource = mediaSourceId && Array.isArray(mediaSources)
                    ? mediaSources.find(source => source.Id === mediaSourceId)
                    : null;
                if (selectedSource?.MediaStreams) {
                    collectAudioLanguages(selectedSource.MediaStreams);
                } else if (selectedSource) {
                    // /tag-data lists each MediaSource by Id only and puts the
                    // streams of the requested source on the top level.
                    collectAudioLanguages(sourceItem?.MediaStreams);
                } else {
                    collectAudioLanguages(sourceItem?.MediaStreams);
                    mediaSources?.forEach(source => {
                        collectAudioLanguages(source.MediaStreams);
                    });
                }

                const uniqueLanguages = Array.from(languages).map(JSON.parse);
                if (uniqueLanguages.length > 0) {
                    await renderLanguagesInFrame(uniqueLanguages);
                    // Cache the successful result
                    if (!isCurrent()) return;
                    audioLanguageCache.set(cacheKey, { languages: uniqueLanguages, unavailable: false, ts: Date.now() });
                } else {
                    await renderUnavailableInFrame();
                    if (!isCurrent()) return;
                    audioLanguageCache.set(cacheKey, { languages: [], unavailable: true, ts: Date.now() });
                }
            } catch (error) {
                if (!isCurrent()) return;
                console.error('🪼 Jellyfin Enhanced: Error fetching audio languages for %s:', itemId, error);
                await renderUnavailableInFrame();
                if (!isCurrent()) return;
                audioLanguageCache.set(cacheKey, { languages: [], unavailable: true, ts: Date.now() });
            }
        };

        performFetch();
    }

    // Shared with the details-page dispatcher (features-details-page.js).
    internal.displayWatchProgress = displayWatchProgress;
    internal.displayItemSize = displayItemSize;
    internal.displayItemBitrate = displayItemBitrate;
    internal.displayAudioLanguages = displayAudioLanguages;
    internal.prefetchItemStats = prefetchItemStats;
    internal.discardItemStatsPrefetch = discardItemStatsPrefetch;

})(window.JellyfinEnhanced);
