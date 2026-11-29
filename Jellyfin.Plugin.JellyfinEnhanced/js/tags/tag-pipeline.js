/**
 * @file Unified tag pipeline for Jellyfin Enhanced
 * Replaces the 5 independent scan/fetch/queue loops in the tag systems with a single
 * pipeline: ONE scan → ONE batch fetch → shared first-episode/series cache → fan out to renderers.
 *
 * Each tag module (genre, language, quality, rating) registers a pure renderer function.
 * The pipeline handles all scanning, fetching, caching, and scheduling.
 */
(function(JE) {
    'use strict';

    // ── Configuration ──────────────────────────────────────────────────

    const MEDIA_TYPES = new Set(['Movie', 'Episode', 'Series', 'Season', 'BoxSet', 'Video']);
    const FETCH_DEBOUNCE_MS = 150; // Debounce only the batch API call, not the scan
    // Minimum spacing between the `?since=` deltas that navigations trigger.
    // Each delta is a full walk of the server's cache for this user, and a
    // browsing burst (a few pages in quick succession) can't have new library
    // items on every step: one delta per 20 s picks them up within a page or
    // two of being added, while rapid navigation collapses to a single
    // request. Explicit refreshes (invalidation, user switch, a cache that was
    // empty at startup) are not spaced out — see the navigation handler.
    const NAV_REFRESH_MIN_INTERVAL_MS = 20000;
    // waitForServerCache: milliseconds before each delta (about five minutes in
    // all; the server's background warm is rate-limited, so a large library
    // takes a while).
    const SERVER_CACHE_WAIT_DELAYS = [2000, 3000, 5000, 5000, 10000, 10000, 15000, 15000, 30000, 30000, 30000, 30000, 60000, 60000];
    const logPrefix = '🪼 Jellyfin Enhanced [TagPipeline]:';

    // ── Server cache state ─────────────────────────────────────────────
    //
    // Entries come from the server's pre-computed cache and live in two places:
    // `serverCache` in memory and, when the browser allows it, a per-user copy
    // in IndexedDB (tags/tag-cache-store.js). The first load downloads the
    // whole cache — memory then holds every entry (serverCacheComplete) — and
    // persists it in idle slices. Every later page load restores from the
    // stored copy instead: memory starts empty and fills from IndexedDB as
    // cards ask for entries, while a `?since=` request fetches only what
    // changed. The stored copy is scoped to server + user because the payload
    // is filtered (library access) and spoiler-stripped for the user who
    // fetched it, and it records the filter revision it was made under: a
    // restored copy renders nothing until that first `?since=` answer confirms
    // the revision (and version) still match — access or Spoiler Guard changed
    // (possibly elsewhere) means a full download instead, so a stale filter or
    // strip never reaches a card. Without IndexedDB
    // (private mode, quota, errors) this is exactly the old behaviour: one full
    // download per page load, memory only.

    let serverCache = null;          // Map<itemId, TagCacheEntry>; null = not in use (batch fallback)
    let serverCacheComplete = false; // memory holds every entry the server has for this user
    let serverCacheVersion = 0;
    let serverCacheTimestamp = 0;
    let serverFilterRevision = null; // filter revision memory was made under (access + Spoiler Guard, from the server)
    let serverFilterBase = '';       // the same without access: equal across an access-only change, which a delta can reconcile
    let cacheGeneration = 0;         // bumped whenever memory is replaced or dropped
    let storeGate = null;            // Promise while a restored copy awaits confirmation; lookups wait on it
    let openStoreGate = null;        // resolves storeGate
    // { promise, expired, release } while restoreStoredCache() reads the stored copy's record and memory is
    // empty: lookups wait for its decision instead of sending their cards to the batch route, then are
    // answered from the copy once confirmed, or the batch route as before. RESTORE_GATE_MS bounds the
    // whole wait of the lookups it held, the copy's confirmation included (see lookupAfterRestore).
    let restoreGate = null;
    const RESTORE_GATE_MS = 750;
    const deltaIds = new Set();      // ids memory holds from a delta (newer than the stored copy until persisted)
    // Spoiler Guard rider digest ({state, generation}): the `stripState` of the last delta memory applied, under
    // which memory holds every guarded entry. Sent back as `knownStrip` only for that memory generation, so the
    // server leaves out the guarded entries that did not change (their bytes follow played state, not LastUpdated).
    // Never taken from the stored copy: another tab may have rewritten its entries.
    let riderStrip = null;
    let deltaInFlight = null;        // { promise, epoch, generation } of the running fetchDelta(), shared by load and refresh
    let storeBaseServedAt = 0;       // capture time of the stored snapshot this page restored and confirmed
    let storeScope = null;           // `${serverId}:${userId}` while the stored copy backs lookups/writes
    let persistGeneration = 0;       // bumped whenever queued stored-copy writes must stop
    let persistChain = Promise.resolve(); // stored-copy writes run one after another
    const storeMisses = new Set();   // ids the stored copy has no entry for (never ask IndexedDB twice)
    /** @type {{scope: string, generation: number, parts: ReadAheadPart[]}|null} */
    let readAhead = null;            // stored entries read ahead for the cards a scan reaches next (see lookupServerEntries)
    let skipStoreThisSession = false; // server answered empty or disabled: don't restore a stored copy
    let perCardThisSession = false;   // a full load could not stay bounded (no stored copy for a large library): cards ask per batch
    let loadInFlight = null;         // Promise of the running loadServerCache(), shared by concurrent callers
    let loadInFlightEpoch = 0;       // session epoch that load was started for
    let refreshInFlight = null;      // Promise of the running refreshServerCache()
    let serverCacheWait = 0;         // bumped to end the running waitForServerCache()
    let lastNavigationRoute = null;  // route key of the last navigation the pipeline acted on (see navigationRoute)
    let lastNavRefreshAt = -Infinity; // performance.now() of the last navigation-triggered delta
    let navRefreshTimer = null;      // trailing delta for navigations that fell inside the minimum interval
    let reviewRatings = null;        // Map<"mediaType:tmdbKey", average> from the payload; null = unavailable
    let reviewRatingsRequestedAt = 0; // performance.now() when the request behind reviewRatings started
    const reviewRatingsListeners = new Set(); // called with the changed keys (Set, or null = all) when averages change
    const PERSIST_SLICE = 250;       // most entries per idle-slice write (each put clones its entry on this thread)
    const PERSIST_BUDGET_MS = 4;     // a background slice ends early once its puts took this long (slow devices write less per slice)
    const PERSIST_START_DELAY_MS = 1500; // let the page's first tag scans have the idle time before persisting
    // Shape of the stored entries (the server's tag cache schema they were
    // written under). A stored copy of another shape is dropped on restore and
    // downloaded in full, so new entry fields never wait for a server rebuild
    // that happens to change the cache version. Current schema: Awards, Logos and Custom matches.
    // Use the store identity in the bundle; standalone fallback has the same entry schema.
    const STORED_ENTRY_SCHEMA = JE.tagCacheStore?.ENTRY_SCHEMA ?? 52;
    const MEMORY_SOFT_CAP = 20000;
    // A full load comes in pages of this many entries (GET tag-cache?limit=&after=): no response, parse or
    // string holds the whole library. A server without paging answers the first request in full.
    const FULL_LOAD_PAGE = 2000;
    // Every page must come from one cache generation and filter; a load that saw them change starts over at
    // most this many times (after a short pause), then leaves the cards to the batch route until the next
    // navigation tries again. It never asks for the whole cache in one response.
    const FULL_LOAD_RESTARTS = 2;
    const FULL_LOAD_RESTART_DELAYS = [0, 1500, 4000];
    const TAG_SETTING_KEYS = ['qualityTagsEnabled', 'genreTagsEnabled', 'ratingTagsEnabled', 'ageRatingTagsEnabled', 'statusTagsEnabled', 'languageTagsEnabled', 'awardsTagsEnabled', 'logoTagsEnabled', 'customTagsEnabled'];   // entries kept in memory on the stored-copy path before it is reset

    // ── State ──────────────────────────────────────────────────────────

    const renderers = new Map();        // name → { render, isEnabled, needsFirstEpisode, needsParentSeries }
    let processedCards = new WeakSet(); // let, not const — needs reassignment on reinit
    const firstEpisodeCache = new Map(); // seriesId → Promise<item|null>
    // Caller-filtered Series/Season facts from /tag-data, shared with server-cache readers.
    const seasonFactIds = new Map(); // seriesId:season → normalized season id
    const itemFacts = new Map(); // normalized id → { entry, fetchedAt, expires, seasonKey }
    const ITEM_FACTS_TTL_MS = 10 * 60 * 1000;
    const parentSeriesCache = new Map(); // seriesId → Promise<item|null>
    let fetchTimer = null;
    let pipelineStarted = false;           // initialize() has wired the observers and loaded the server cache
    let startWhenRendererRegisters = false; // initialize() ran with no tag type enabled
    let deferredLoad = null;               // { forceDownload } of an invalidation that skipped its reload (no tag type on)
    let loadStartedForEpoch = null;        // session epoch in which a renderer registration started the load
    let isProcessing = false;
    let batchGeneration = 0; // Incremented on navigation to cancel stale in-flight batches
    /** @type {Function|null} Release a retired drain even if a first-episode request is still pending. */
    let cancelBatchWait = null;
    function advanceBatchGeneration() {
        batchGeneration++;
        cancelBatchWait?.();
    }
    let activeBatch = [];               // entries whose request is currently in flight
    let requestQueue = [];               // { el, renderTarget, itemId, itemType, cardId, awaiting, reuse }
    const cardReuse = new WeakMap();     // card image → invalidations from reuse or updated metadata
    // The server's effective data-affecting strip policy for /tag-data answers
    // ("none": nothing; SpoilerTagDataStripper.TagStripRevision): the page-load
    // bootstrap's value, then that of the latest batch answer (batches run one
    // at a time, and a cancelled one's answer is dropped). Null while unknown:
    // after a user switch or Spoiler Guard change until the next answer.
    // Renderers keeping /tag-data results across page loads stamp them with it
    // and fetch again when it differs (core/tag-renderer-base.js).
    let prefetchedStripRevision;
    try { prefetchedStripRevision = JE.takePrefetched?.('TagStripRevision'); } catch { /* Unknown until an authoritative answer. */ }
    let tagStripRevision = typeof prefetchedStripRevision === 'string' ? prefetchedStripRevision : null;

    /**
     * Remove a container fact and the season lookup owned by it.
     * @param {string} id - Normalized item id.
     * @returns {void}
     */
    function forgetItemFacts(id) {
        const saved = itemFacts.get(id);
        if (saved?.seasonKey && seasonFactIds.get(saved.seasonKey) === id) seasonFactIds.delete(saved.seasonKey);
        itemFacts.delete(id);
    }

    /**
     * Retain only caller-filtered container projections, including stripped facts.
     * @param {Object} entry - A server entry or /tag-data item.
     * @param {string} id - Its item id.
     * @param {number} [fetchedAt] - Original fetch time; cached redraws retain it.
     * @returns {void}
     */
    function rememberItemFacts(entry, id = entry.Id, fetchedAt = Date.now()) {
        if (!id || (entry.Type !== 'Series' && entry.Type !== 'Season')) return;
        const itemId = String(id).replace(/-/g, '').toLowerCase();
        // A redraw cannot revive an expired fetch or replace newer shared facts.
        if (!Number.isFinite(fetchedAt) || fetchedAt + ITEM_FACTS_TTL_MS <= Date.now()
            || (itemFacts.get(itemId)?.fetchedAt ?? -Infinity) > fetchedAt) return;
        forgetItemFacts(itemId);
        const seriesId = entry.SeriesId ? String(entry.SeriesId).replace(/-/g, '').toLowerCase() : null;
        const seasonKey = entry.Type === 'Season' && seriesId ? `${seriesId}:${entry.SeasonNumber ?? entry.IndexNumber}` : null;
        if (seasonKey) {
            const previousId = seasonFactIds.get(seasonKey);
            if (previousId) forgetItemFacts(previousId);
            seasonFactIds.set(seasonKey, itemId);
        }
        itemFacts.set(itemId, { entry, fetchedAt, expires: fetchedAt + ITEM_FACTS_TTL_MS, seasonKey });
        // Map insertion order implements oldest-first eviction for each store.
        while (itemFacts.size > MEMORY_SOFT_CAP) forgetItemFacts(itemFacts.keys().next().value);
        while (seasonFactIds.size > MEMORY_SOFT_CAP) {
            const [key, seasonId] = seasonFactIds.entries().next().value;
            seasonFactIds.delete(key);
            forgetItemFacts(seasonId);
        }
    }

    /** @param {string} id @returns {Object|null} A fresh, caller-filtered projection. */
    function peekItemFacts(id) {
        const entry = serverCache?.get(id);
        if (entry) return entry;
        const saved = itemFacts.get(id);
        if (saved && saved.expires > Date.now()) return saved.entry;
        forgetItemFacts(id);
        return null;
    }

    /**
     * Until when peekItemFacts answers for an item, as far as that is known
     * ahead: Infinity while the server cache holds its entry (a replaced cache
     * tells its renderers), the expiry of a fetched projection, 0 for none.
     * @param {string} id - Normalized item id.
     * @returns {number} Ms since the epoch, Infinity or 0.
     */
    function itemFactsExpiry(id) {
        if (serverCache?.get(id)) return Infinity;
        const saved = itemFacts.get(id);
        return saved && saved.expires > Date.now() ? saved.expires : 0;
    }

    /**
     * Warm parent facts through the confirmed server cache or the same filtered
     * /tag-data projection used for cards. Native parent DTOs lack these aggregates.
     * @param {string[]} ids - Normalized parent ids.
     * @returns {Promise<void>}
     */
    async function lookupItemFacts(ids) {
        const epoch = JE.session?.getEpoch?.();
        // A restore still deciding bumps the generation as it installs the copy: take the generation
        // after its decision, or a restore would read as a replacement and nothing would be fetched.
        let held = null;
        while (restoreGate) {
            held = restoreGate;
            await held.promise;
        }
        const generation = cacheGeneration;
        await (held ? lookupAfterRestore(ids, held) : lookupServerEntries(ids));
        if (generation !== cacheGeneration || (JE.session && !JE.session.isCurrent(epoch))) return;
        const missing = [...new Set(ids)].filter(id => !peekItemFacts(id));
        const userId = ApiClient.getCurrentUserId();
        if (!userId) return;
        for (let i = 0; i < missing.length; i += 200) {
            try {
                const response = await ApiClient.ajax({
                    type: 'POST',
                    url: ApiClient.getUrl(`/JellyfinEnhanced/tag-data/${userId}`, { latestEpisode: true }),
                    data: JSON.stringify(missing.slice(i, i + 200)),
                    contentType: 'application/json', dataType: 'json'
                });
                if (generation !== cacheGeneration || (JE.session && !JE.session.isCurrent(epoch))) return;
                for (const entry of response?.Items || []) rememberItemFacts(entry);
            } catch { /* Missing or inaccessible parents never supply a fallback. */ }
        }
    }

    /**
     * A season aggregate already fetched for this caller, as a local fallback.
     * @param {string} seriesId @param {number} season
     * @returns {Object|null}
     */
    function peekSeasonFacts(seriesId, season) {
        const id = seasonFactIds.get(`${seriesId}:${season}`);
        return id ? peekItemFacts(id) : null;
    }

    // ── Pipeline-level exclusions ─────────────────────────────────────
    // Elements matching these selectors are skipped before any renderer runs.
    // This catches contexts where tags should never appear regardless of which
    // renderers are enabled, and avoids the cardScalable vs cardImageContainer
    // mismatch that can cause renderer-level shouldIgnoreElement to miss.
    const PIPELINE_SKIP_SELECTORS = [
        '.chapterCardImageContainer',           // Scenes / chapters
        '#indexPage .verticalSection.MyMedia .cardImageContainer', // My Media row
        '.formDialog .cardImageContainer',       // Modal dialogs
        '#pluginsPage .cardImageContainer',      // Admin pages
        '#pluginCatalogPage .cardImageContainer',
        '#devicesPage .cardImageContainer',
        '#mediaLibraryPage .cardImageContainer',
        '.listItemImage:not(.listItemImage-large)', // Small list rows (Playlists, Albums); listItemImage-large (e.g. episode lists) is big enough for overlays
        '.jellyseerr-card .cardImageContainer',  // Seerr cards (search, discovery, recommendations): TMDB posters, no Jellyfin item id, so they can never get tags — mark them processed instead of re-walking them on every scan
    ];
    // One ancestor walk per card: closest() with a selector list matches the
    // element itself or any ancestor against every selector in one pass, which
    // is what matches()||closest() per selector did in eight passes.
    const PIPELINE_SKIP_SELECTOR = PIPELINE_SKIP_SELECTORS.join(', ');

    /**
     * Check if an element should be skipped by the pipeline entirely.
     * @param {HTMLElement} el - The cardImageContainer element.
     * @returns {boolean}
     */
    function shouldSkipElement(el) {
        return el.closest(PIPELINE_SKIP_SELECTOR) !== null;
    }

    // ── Renderer Registration ──────────────────────────────────────────

    /**
     * Register a tag renderer with the pipeline.
     * @param {string} name - Unique renderer name (e.g., 'genre', 'quality')
     * @param {Object} config
     * @param {Function} config.render - (el, item, extras) => void. Renders the overlay.
     *   `extras` contains: { firstEpisode, parentSeries, ratingParentSeries, renderTarget,
     *   stripRevision } (stripRevision: the answer's Spoiler Guard tag strip revision, null
     *   when the item did not come from /tag-data)
     * @param {Function} config.isEnabled - () => boolean. Checked before rendering.
     * @param {Function} [config.renderFromCache] - (el, itemId) => boolean. Try to render from
     *   localStorage/hot cache without any API call. Returns true if rendered successfully.
     *   This is called BEFORE any batch fetch to handle revisited pages instantly.
     * @param {boolean} [config.needsFirstEpisode=false] - Whether Series/Season items need first episode data.
     * @param {boolean} [config.needsParentSeries=false] - Whether Season items need parent Series data.
     * @param {boolean} [config.needsLatestEpisode=false] - Whether the /tag-data batch should resolve
     *   Series/Season LatestEpisodeAdded (one extra server query per container, so only on request).
     * @param {Function} [config.injectCss] - Called once on registration to inject styles.
     * @param {Function} [config.cleanup] - Called to clean up old overlays before re-render.
     */
    function registerRenderer(name, config) {
        renderers.set(name, {
            render: config.render,
            renderFromCache: config.renderFromCache || null,
            renderFromServerCache: config.renderFromServerCache || null,
            onServerCacheRefresh: config.onServerCacheRefresh || null,
            isEnabled: config.isEnabled,
            needsFirstEpisode: config.needsFirstEpisode || false,
            needsParentSeries: config.needsParentSeries || false,
            needsLatestEpisode: config.needsLatestEpisode || false,
            injectCss: config.injectCss || null,
            cleanup: config.cleanup || null,
        });
        if (config.injectCss) {
            try { config.injectCss(); } catch (e) {
                console.warn(`${logPrefix} Failed to inject CSS for ${name}:`, e);
            }
        }
        console.log(`${logPrefix} Renderer registered: ${name} (total: ${renderers.size})`);
        // Starting now: initialize() scans once the server cache is loaded.
        // (A renderer can register late, after its user switched to one with
        // every tag type off: then there is still nothing to start.)
        if (startWhenRendererRegisters && anyTagTypeEnabled()) {
            loadStartedForEpoch = JE.session?.getEpoch?.() ?? null;
            initialize();
            return;
        }
        // The last invalidation skipped its reload while every tag type was off:
        // run it now, as that invalidation (scans held, fresh download if needed).
        if (deferredLoad && anyTagTypeEnabled()) {
            const { forceDownload } = deferredLoad;
            deferredLoad = null;
            loadStartedForEpoch = JE.session?.getEpoch?.() ?? null;
            JE.tagPipeline.invalidateServerCache({ reuseStored: !forceDownload }).catch(() => {});
            return;
        }

        // If cards are already on the page (renderer registered after initial scan),
        // clear processed set and rescan so existing cards get this renderer's tags.
        if (processedCards && typeof scheduleScan === 'function') {
            processedCards = new WeakSet();
            scheduleScan();
        }
    }

    // ── Shared Data Fetching ───────────────────────────────────────────

    /**
     * Get the first episode of a series/season (cached, shared across all renderers).
     * @param {string} userId The user ID.
     * @param {string} parentId The series or season ID.
     * @param {string|null} [firstEpisodeId=null] Known first episode ID, when available.
     * @returns {Promise<object|null>} The first episode item or null.
     */
    async function getFirstEpisode(userId, parentId, firstEpisodeId = null) {
        if (firstEpisodeCache.has(parentId)) return firstEpisodeCache.get(parentId);

        const promise = (async () => {
            // /tag-data already returns the first episode ID for Series/Season.
            // Use it directly so the normal path stays entirely inside the
            // region-aware Enhanced projection and avoids an extra /Items call.
            if (firstEpisodeId) {
                try {
                    const enriched = await ApiClient.ajax({
                        type: 'POST',
                        url: ApiClient.getUrl(`/JellyfinEnhanced/tag-data/${userId}`),
                        data: JSON.stringify([firstEpisodeId]),
                        contentType: 'application/json',
                        dataType: 'json'
                    });

                    const episode = enriched?.Items?.[0];
                    if (episode) return episode;
                } catch {
                    // Fall through to the native Jellyfin lookup below.
                }
            }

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
                        Fields: 'MediaStreams,MediaSources,Genres',
                        userId: userId
                    }),
                    dataType: 'json'
                });

                const episode = response?.Items?.[0] || null;
                if (!episode?.Id) return episode;

                // Native Jellyfin may have reduced an explicit Matroska BCP-47
                // language to its base ISO-639 code. Enrich it when possible.
                try {
                    const enriched = await ApiClient.ajax({
                        type: 'POST',
                        url: ApiClient.getUrl(`/JellyfinEnhanced/tag-data/${userId}`),
                        data: JSON.stringify([episode.Id]),
                        contentType: 'application/json',
                        dataType: 'json'
                    });

                    return enriched?.Items?.[0] || episode;
                } catch {
                    return episode;
                }
            } catch {
                return null;
            }
        })();

        firstEpisodeCache.set(parentId, promise);
        return promise;
    }

    /**
     * Get the parent series item (cached, shared across all renderers).
     */
    async function getParentSeries(userId, seriesId) {
        if (parentSeriesCache.has(seriesId)) return parentSeriesCache.get(seriesId);

        const promise = (async () => {
            try {
                return JE.helpers?.getItemCached
                    ? await JE.helpers.getItemCached(seriesId, { userId })
                    : await ApiClient.getItem(userId, seriesId);
            } catch {
                return null;
            }
        })();

        parentSeriesCache.set(seriesId, promise);
        return promise;
    }

    // ── Server Cache ───────────────────────────────────────────────────

    /**
     * Storage scope of the signed-in user's cache copy.
     * @returns {string|null} `${serverId}:${userId}`, or null before sign-in.
     */
    function cacheScope() {
        const userId = JE.session?.getUserId() || ApiClient.getCurrentUserId();
        if (!userId) return null;
        return `${JE.session?.getServerId() || ''}:${userId}`;
    }

    /**
     * Take the review rating averages that ride on a tag-cache response
     * (full or delta). Absent (chips off, or an older server) means the user
     * review tags ask /reviews/ratings themselves. A response whose request
     * started before the one behind the current map is older data and is
     * ignored; the start time also tells the review tags whether the map can
     * reflect a review the viewer just edited (see getReviewRatingsRequestedAt).
     * @param {object} resp - Tag-cache response body.
     * @param {number} requestedAt - performance.now() when its request started.
     */
    function applyReviewRatings(resp, requestedAt) {
        if (requestedAt < reviewRatingsRequestedAt) return;
        reviewRatingsRequestedAt = requestedAt;
        const previous = reviewRatings;
        const raw = resp && resp.reviewRatings;
        if (!raw || typeof raw !== 'object') {
            reviewRatings = null;
        } else {
            const map = new Map();
            for (const key in raw) {
                const value = raw[key];
                if (value && typeof value.average === 'number' && Number.isFinite(value.average)) {
                    map.set(key, value.average);
                }
            }
            reviewRatings = map;
        }
        notifyReviewRatingsChanged(previous, reviewRatings);
    }

    /**
     * Tell the review tags a newer averages map was accepted and which of its
     * values changed, so chips already on cards are updated in place. Called
     * even when no value changed: the newer map can still supersede values the
     * review tags looked up on their own (they decide; usually nothing to do).
     * @param {Map<string, number>|null} previous
     * @param {Map<string, number>|null} next
     */
    function notifyReviewRatingsChanged(previous, next) {
        if (reviewRatingsListeners.size === 0 || (!previous && !next)) return;
        let changed = null; // null = every key (one side unavailable)
        if (previous && next) {
            changed = new Set();
            for (const [key, value] of next) {
                if (previous.get(key) !== value) changed.add(key);
            }
            for (const key of previous.keys()) {
                if (!next.has(key)) changed.add(key);
            }
        }
        for (const listener of reviewRatingsListeners) {
            try { listener(changed); } catch (err) { console.warn(`${logPrefix} review ratings listener failed:`, err); }
        }
    }

    /**
     * Forget the server cache (memory and the stored copy as a lookup source).
     * Queued stored-copy writes stop at their next slice.
     */
    function dropServerCache() {
        itemFacts.clear();
        seasonFactIds.clear();
        serverCache = null;
        serverCacheComplete = false;
        serverCacheVersion = 0;
        serverCacheTimestamp = 0;
        serverFilterRevision = null;
        cacheGeneration++;
        storeBaseServedAt = 0;
        storeScope = null;
        storeMisses.clear();
        deltaIds.clear();
        readAhead = null;
        persistGeneration++;
        releaseStoreGate();
        releaseRestoreGate();
    }

    /**
     * Let lookups waiting on a restored copy proceed (it was confirmed,
     * replaced or dropped).
     */
    function releaseStoreGate(gate) {
        // A confirmation only ever releases the gate it was confirming.
        if (gate !== undefined && gate !== storeGate) return;
        const open = openStoreGate;
        storeGate = null;
        openStoreGate = null;
        if (open) open();
    }

    /**
     * Hold lookups while a restore reads the stored copy's record: it releases
     * this gate once it decides, and so does RESTORE_GATE_MS passing (a slow
     * or stuck IndexedDB) or dropServerCache(). The same bound also ends the
     * wait of the lookups it held for the copy's confirmation: `expired`
     * resolves once it passes, unless the copy was confirmed or dropped first.
     * @returns {{promise: Promise<void>, expired: Promise<void>, release: (confirmation?: Promise<void>|null) => void}} The new gate.
     */
    function openRestoreGate() {
        releaseRestoreGate();
        let open;
        let expire;
        let timer = null;
        const end = () => {
            if (timer !== null) clearTimeout(timer);
            timer = null;
        };
        const gate = {
            promise: new Promise((resolve) => { open = resolve; }),
            expired: new Promise((resolve) => { expire = resolve; }),
            release(confirmation) {
                open();
                // A restored copy awaiting confirmation: the bound runs on until it is confirmed or dropped.
                if (confirmation && timer !== null) confirmation.then(end);
                else end();
            },
        };
        timer = setTimeout(() => { timer = null; expire(); releaseRestoreGate(gate); }, RESTORE_GATE_MS);
        restoreGate = gate;
        return gate;
    }

    /**
     * Let lookups waiting for a restore's decision proceed. Always opens the
     * given gate; clears the current one only when it is that gate, so a late
     * decision or timer never releases a newer restore's gate.
     * @param {{promise: Promise<void>, expired: Promise<void>, release: (confirmation?: Promise<void>|null) => void}} [gate] - Omitted: the current gate.
     * @param {Promise<void>|null} [confirmation] - The restored copy's storeGate, when the decision restored one.
     * @returns {void}
     */
    function releaseRestoreGate(gate = restoreGate, confirmation = null) {
        if (!gate) return;
        if (gate === restoreGate) restoreGate = null;
        gate.release(confirmation);
    }

    /**
     * Queue a stored-copy write after the ones already queued. A failure gives
     * up on persistence (the store marks itself unavailable); memory is
     * unaffected either way.
     * @param {() => Promise<void>} work
     */
    function queuePersist(work) {
        persistChain = persistChain.then(work).catch((err) => {
            console.warn(`${logPrefix} Could not persist the server cache; keeping it in memory only:`, err);
        });
    }

    /**
     * Write a freshly downloaded full cache to the stored copy in idle slices:
     * clear the scope, put the entries a slice at a time, then the meta record
     * (its presence is what marks the stored copy complete, so an interrupted
     * write is never restored). Memory already holds everything, so nothing
     * waits for this.
     * @param {string} scope
     * @param {object} resp - Full tag-cache response body.
     */
    function persistFullCache(scope, resp, entries = Object.entries(resp.items)) {
        const servedAt = typeof resp.servedAt === 'number' ? resp.servedAt : 0;
        if (!JE.tagCacheStore?.available()) return;
        const store = JE.tagCacheStore;
        const memoryGeneration = cacheGeneration;
        const meta = {
            schema: STORED_ENTRY_SCHEMA,
            version: resp.version,
            timestamp: resp.timestamp,
            filterRevision: typeof resp.filterRevision === 'string' ? resp.filterRevision : '',
            filterBase: typeof resp.filterBase === 'string' ? resp.filterBase : '',
            count: entries.length,
            clearStamp: JE.pluginConfig?.ClearLocalStorageTimestamp || 0,
            servedAt,
            savedAt: Date.now(),
        };
        storeScope = scope;
        const generation = ++persistGeneration;
        queuePersist(async () => {
            // Not urgent: the page's own tag scans get the idle slices first.
            // A page closed before this runs simply downloads in full next time.
            await new Promise((resolve) => setTimeout(resolve, PERSIST_START_DELAY_MS));
            if (generation !== persistGeneration) return;
            // Claim the scope; another tab rewriting it later takes it over and
            // this write stops (every slice and the final meta check the claim).
            const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
            // Another tab already stored newer data: keep it.
            if (!await store.beginFullWrite(scope, token, { servedAt })) return;
            for (let i = 0; i < entries.length;) {
                await idleYield();
                if (generation !== persistGeneration) return;
                const slice = entries.slice(i, i + PERSIST_SLICE);
                // true: the whole slice; a number: the budget ended it early.
                const wrote = await store.putManyIfOwner(scope, token, slice, PERSIST_BUDGET_MS);
                if (!wrote) return;
                i += wrote === true ? slice.length : wrote;
            }
            if (generation !== persistGeneration) return;
            if (await store.commitFullWrite(scope, token, meta)) {
                console.log(`${logPrefix} Server cache persisted: ${entries.length} items`);
                if (generation === persistGeneration && memoryGeneration === cacheGeneration) releaseCompleteMemory(scope, servedAt);
            }
        });
    }

    /**
     * Once the stored copy holds everything memory holds, a large library need not stay in memory: keep at
     * most MEMORY_SOFT_CAP entries (those deltas installed, then the most recently read) and read the rest
     * from the stored copy on demand, exactly as after a restore. Small libraries stay whole in memory.
     * @param {string} scope - The stored copy's scope, just committed.
     * @param {number} servedAt - Its capture time.
     */
    function releaseCompleteMemory(scope, servedAt) {
        if (!serverCacheComplete || !serverCache || serverCache.size <= MEMORY_SOFT_CAP || storeScope !== scope) return;
        const keep = new Map();
        for (const id of deltaIds) {
            const entry = serverCache.get(id);
            if (entry) keep.set(id, entry);
        }
        serverCache = keep;
        serverCacheComplete = false;
        storeBaseServedAt = servedAt;
        storeMisses.clear();
        console.log(`${logPrefix} Server cache kept in the stored copy; memory holds ${keep.size} entries`);
    }

    /**
     * Write delta entries to the stored copy and advance its cursor. Runs after
     * any full persist still queued, and applies only on top of exactly the
     * copy the delta was fetched against (see tagCacheStore.applyDelta): if
     * another tab moved the copy on, or a rewrite is in progress, nothing is
     * written and memory alone carries this delta.
     * @param {Array<[string, object]>} entries - [itemId, entry] pairs
     * @param {{timestamp: number, version: number, filterRevision: string}} base - What the delta was requested against.
     * @param {number} timestamp - The delta response's timestamp.
     * @param {number} servedAt - When the server captured the delta (ms, server clock).
     * @param {string[]} [removed] - Item ids the delta removes.
     * @param {{state: string|null, omitted: boolean}|null} [strip] - The delta's Spoiler Guard rider digest and
     *   whether the server may have left unchanged riders out (see tagCacheStore.applyDelta).
     */
    function persistDelta(entries, base, timestamp, servedAt, removed = [], strip = null) {
        const scope = storeScope;
        if (!scope || !JE.tagCacheStore?.available()) return;
        const store = JE.tagCacheStore;
        const generation = persistGeneration;
        queuePersist(async () => {
            if (generation !== persistGeneration) return;
            await store.applyDelta(scope, base, entries, timestamp, servedAt, removed, strip);
        });
    }

    /**
     * Restore the stored copy for the current user, if there is a complete one
     * (other users' copies are deleted on the way). Lookups then read from it;
     * the caller fetches the delta.
     * @returns {Promise<boolean>} true when lookups now run against the stored copy
     */
    async function restoreStoredCache() {
        const store = JE.tagCacheStore;
        if (!store?.available() || skipStoreThisSession) return false;
        const scope = cacheScope();
        if (!scope) return false;
        const requestEpoch = JE.session ? JE.session.getEpoch() : 0;
        // Nothing in memory answers a lookup until this decides: hold lookups
        // (scans of the cards already on the page) for the decision rather
        // than send their cards to the batch route and redraw them from the copy.
        // Not while the renderers keep their localStorage copies beside the
        // server cache (turning the server cache off turns that on, and turning
        // it on again leaves it on): those draw such cards at once, without a request.
        const gate = serverCache || JE.pluginConfig?.EnableTagsLocalStorageFallback === true ? null : openRestoreGate();
        let confirmation = null;
        try {
            const meta = await store.getMeta(scope);
            // Other users' copies go in the background (queued ahead of any
            // persist, and only ever touching keys outside this scope), so a
            // first load isn't held up by a second transaction before its
            // full download can start.
            queuePersist(() => store.clearOtherScopes(scope));
            if (JE.session && !JE.session.isCurrent(requestEpoch)) return false;
            // Complete copies only (a pending record is a rewrite in progress),
            // written with a filter revision and capture time (older copies
            // predate them).
            if (!meta || meta.pending || !(meta.count > 0) || !meta.timestamp
                || typeof meta.filterRevision !== 'string' || typeof meta.servedAt !== 'number') return false;
            // Entries stored before the entry fields last changed (server
            // schema) lack fields the renderers and tag look rules read.
            if (meta.entrySchema !== store.ENTRY_SCHEMA) return false;
            // The admin's "Clear All Client Caches" applies to this copy too.
            const clearStamp = JE.pluginConfig?.ClearLocalStorageTimestamp || 0;
            if (clearStamp > (meta.clearStamp || 0)) {
                console.log(`${logPrefix} Server triggered cache clear; dropping the stored copy`);
                if (gate) releaseRestoreGate(gate);
                await store.clearScope(scope);
                return false;
            }
            // Written under an older entry shape (missing fields a renderer reads).
            if (meta.schema !== STORED_ENTRY_SCHEMA) {
                console.log(`${logPrefix} Stored copy has entry schema ${meta.schema ?? 'none'}, expected ${STORED_ENTRY_SCHEMA}; dropping it`);
                if (gate) releaseRestoreGate(gate);
                await store.clearScope(scope);
                return false;
            }
            serverCache = new Map();
            serverCacheComplete = false;
            serverCacheVersion = meta.version;
            serverCacheTimestamp = meta.timestamp;
            storeBaseServedAt = meta.servedAt || 0;
            serverFilterRevision = meta.filterRevision;
            serverFilterBase = typeof meta.filterBase === 'string' ? meta.filterBase : '';
            cacheGeneration++;
            storeScope = scope;
            storeMisses.clear();
            deltaIds.clear();
            readAhead = null;
            // Nothing renders from the copy until the first delta confirms its
            // strip revision and version (fetchDelta releases the gate).
            releaseStoreGate();
            storeGate = new Promise((resolve) => { openStoreGate = resolve; });
            confirmation = storeGate;
            console.log(`${logPrefix} Server cache restored from IndexedDB: ${meta.count} items (v${meta.version}), awaiting confirmation`);
            return true;
        } catch (err) {
            console.warn(`${logPrefix} Could not read the stored server cache:`, err);
            return false;
        } finally {
            // Decided: lookups held for it go on, to the copy's confirmation when
            // one was restored (for what is left of the bound; see lookupAfterRestore).
            if (gate) releaseRestoreGate(gate, confirmation);
        }
    }

    /**
     * Download the whole cache for the current user and make it the live copy.
     * Up to MEMORY_SOFT_CAP entries memory holds every entry and the stored
     * copy is rewritten in the background; a larger library is streamed into
     * the stored copy as it arrives and read from there as cards ask (see
     * fetchFullPages). Resolves once lookups can be answered.
     * @param {{fresh?: boolean}} [options] - fresh bypasses HTTP revalidation (always done when IndexedDB is available).
     * @returns {Promise<boolean>} true when the server had entries
     */
    async function downloadFullCache(options) {
        const userId = ApiClient.getCurrentUserId();
        if (!userId) return false;
        const scope = cacheScope();

        // The response is spoiler-stripped for THIS user — drop it if the
        // signed-in user changed while the request was in flight.
        const requestEpoch = JE.session ? JE.session.getEpoch() : 0;
        const requestedAt = performance.now();
        // A download that will be persisted must carry a current capture time
        // (servedAt): revalidating the browser's HTTP-cached body (304) hands
        // back the capture time of an identical older response, and a stored
        // copy (complete or an interrupted write) could look newer and refuse
        // it on every reload. With IndexedDB, full downloads are rare (first
        // load, replacements), so they always bypass revalidation; without it
        // the cache downloads on every page load and revalidation still pays.
        const fresh = (options?.fresh || JE.tagCacheStore?.available()) ? Date.now() : 0;
        const loaded = await fetchFullPages(userId, fresh, requestEpoch, scope);
        if (!loaded) return false;
        // The account changed while the load ran (its last page, or the stored copy's commit, was still on its
        // way): nothing it read or wrote may become the incoming account's memory, review averages or fallback.
        // A copy it committed stays in the outgoing account's own scope.
        if (JE.session && !JE.session.isCurrent(requestEpoch)) return false;
        if (loaded.unbounded) {
            // More than MEMORY_SOFT_CAP entries and no stored copy to put them in (private mode, storage
            // refused or full): holding the whole library would be unbounded, so cards ask per batch instead
            // for the rest of this session.
            console.log(`${logPrefix} Server cache too large to hold without a stored copy; tags load per card this session`);
            dropServerCache();
            perCardThisSession = true;
            return false;
        }
        const { resp, entries, pages } = loaded;

        applyReviewRatings(resp, requestedAt);
        if (loaded.stored) {
            // Streamed into the stored copy as it arrived: memory starts empty and fills from the copy as cards
            // ask, exactly as after a restore (the copy is this page's own, so no confirmation is needed).
            persistGeneration++;
            itemFacts.clear();
            seasonFactIds.clear();
            serverCache = new Map();
            serverCacheComplete = false;
            serverCacheVersion = resp.version;
            serverCacheTimestamp = resp.timestamp;
            serverFilterRevision = typeof resp.filterRevision === 'string' ? resp.filterRevision : '';
            serverFilterBase = typeof resp.filterBase === 'string' ? resp.filterBase : '';
            storeScope = loaded.stored.scope;
            storeBaseServedAt = loaded.stored.servedAt;
            cacheGeneration++;
            storeMisses.clear();
            deltaIds.clear();
            readAhead = null;
            skipStoreThisSession = false;
            releaseStoreGate();
            console.log(`${logPrefix} Server cache loaded into the stored copy: ${loaded.stored.count} items (v${serverCacheVersion}, ${pages} pages); memory holds what cards read`);
            if (pages > 1) fetchDelta().catch(() => {});
            return true;
        }
        if (!(resp && entries.length > 0)) {
            console.log(`${logPrefix} Server cache empty, using batch fallback`);
            dropServerCache();
            skipStoreThisSession = true;
            return false;
        }

        persistGeneration++;
        itemFacts.clear();
        seasonFactIds.clear();
        serverCache = new Map(entries);
        serverCacheComplete = true;
        serverCacheVersion = resp.version;
        serverCacheTimestamp = resp.timestamp;
        serverFilterRevision = typeof resp.filterRevision === 'string' ? resp.filterRevision : '';
        serverFilterBase = typeof resp.filterBase === 'string' ? resp.filterBase : '';
        cacheGeneration++;
        storeMisses.clear();
        deltaIds.clear();
        readAhead = null;
        skipStoreThisSession = false;
        // Memory is complete and current: nothing needs the stored copy now.
        releaseStoreGate();
        console.log(`${logPrefix} Server cache loaded: ${serverCache.size} items (v${serverCacheVersion}${pages > 1 ? `, ${pages} pages` : ''})`);
        if (scope) persistFullCache(scope, resp, entries);
        // Entries changed or removed while later pages were read come with a delta since the first page.
        if (pages > 1) fetchDelta().catch(() => {});
        return true;
    }

    /**
     * Read the whole cache in pages of FULL_LOAD_PAGE (one response when the server does not page).
     * Every page must carry the first page's version and filter revision; otherwise the generation or
     * the user's filter changed underneath and the load starts over (at most FULL_LOAD_RESTARTS times,
     * after FULL_LOAD_RESTART_DELAYS; then null, and the cards use the batch route). Memory is bounded
     * throughout: pages accumulate up to MEMORY_SOFT_CAP entries, then the load streams what it holds and
     * every later page into the stored copy (a claimed rewrite, committed after the last page) and holds
     * none of them; without a usable stored copy it stops there ({unbounded: true}). The result carries
     * the first page's cursor (timestamp, capture time), so the caller's delta since then picks up whatever
     * changed during the load.
     * @param {string} userId
     * @param {number} fresh - Cache-busting stamp (0: allow HTTP revalidation).
     * @param {number} requestEpoch - Session epoch the load belongs to.
     * @param {string|null} scope - The stored copy's scope for this user, if any.
     * @returns {Promise<{resp: object, entries: Array<[string, object]>, pages: number, stored?: {scope: string, servedAt: number, count: number}}|{unbounded: true}|null>}
     *   null when the user changed or every try saw the cache change.
     */
    async function fetchFullPages(userId, fresh, requestEpoch, scope) {
        const get = async (params) => {
            const resp = await ApiClient.ajax({ type: 'GET', url: ApiClient.getUrl(`/JellyfinEnhanced/tag-cache/${userId}`, params), dataType: 'json' });
            return JE.session && !JE.session.isCurrent(requestEpoch) ? null : resp;
        };
        // lean=true: entries without the stream facts no renderer reads (see leanWireForm). The server binds a
        // bool, so it must be "true", never 1.
        const base = { lean: true, ...(fresh ? { fresh } : {}) };
        for (let attempt = 0; attempt <= FULL_LOAD_RESTARTS; attempt++) {
            if (FULL_LOAD_RESTART_DELAYS[attempt]) await new Promise((resolve) => setTimeout(resolve, FULL_LOAD_RESTART_DELAYS[attempt]));
            let entries = [];
            /** @type {{token: string, count: number}|null} The stored copy this load writes into, once past the cap. */
            let stream = null;
            let first = null;
            let last = null;
            let pages = 0;
            let after = '';
            let consistent = true;
            for (;;) {
                const resp = await get({ ...base, limit: FULL_LOAD_PAGE, ...(after ? { after } : {}) });
                if (resp === null) return null;
                pages++;
                if (!first) first = resp;
                else if (resp?.version !== first.version || resp?.filterRevision !== first.filterRevision) { consistent = false; break; }
                last = resp;
                const pairs = resp?.items ? Object.entries(resp.items) : [];
                if (stream) {
                    if (!await streamEntries(scope, stream, pairs)) return { unbounded: true };
                } else {
                    for (const pair of pairs) entries.push(pair);
                    if (entries.length > MEMORY_SOFT_CAP) {
                        // Past the cap: what memory holds goes into the stored copy, and so does every later page.
                        stream = await beginStream(scope, first);
                        if (!stream || !await streamEntries(scope, stream, entries)) return { unbounded: true };
                        entries = [];
                    }
                }
                if (typeof resp?.next !== 'string' || !resp.next) break;
                after = resp.next;
            }
            if (!consistent) continue;
            // The first page's cursor; the review averages of the last page read.
            const resp = { ...first, items: null, count: stream ? stream.count : entries.length, reviewRatings: last?.reviewRatings ?? first?.reviewRatings };
            if (!stream) return { resp, entries, pages };
            const committed = await commitStream(scope, stream, first);
            if (!committed) return { unbounded: true };
            return { resp, entries: [], pages, stored: { scope: /** @type {string} */ (scope), servedAt: typeof first.servedAt === 'number' ? first.servedAt : 0, count: stream.count } };
        }
        return null;
    }

    /**
     * Claim the stored copy for a full load streamed into it (pending until commitStream), after any write
     * already queued; writes queued for older memory stop. Null when there is no usable stored copy, or
     * another tab has stored newer data.
     * @param {string|null} scope
     * @param {object} first - The load's first page.
     * @returns {Promise<{token: string, count: number}|null>}
     */
    async function beginStream(scope, first) {
        const store = JE.tagCacheStore;
        if (!scope || !store?.available() || skipStoreThisSession) return null;
        persistGeneration++;
        await persistChain;
        const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
        try {
            return await store.beginFullWrite(scope, token, { servedAt: typeof first.servedAt === 'number' ? first.servedAt : 0 }) ? { token, count: 0 } : null;
        } catch (err) {
            console.warn(`${logPrefix} Could not start the stored copy:`, err);
            return null;
        }
    }

    /**
     * Put entries into the claimed stored copy, PERSIST_SLICE at a time.
     * @param {string|null} scope
     * @param {{token: string, count: number}} stream
     * @param {Array<[string, object]>} pairs
     * @returns {Promise<boolean>} false when the claim was lost or the write failed (quota).
     */
    async function streamEntries(scope, stream, pairs) {
        try {
            for (let i = 0; i < pairs.length; i += PERSIST_SLICE) {
                if (!await JE.tagCacheStore.putManyIfOwner(scope, stream.token, pairs.slice(i, i + PERSIST_SLICE))) return false;
            }
            stream.count += pairs.length;
            return true;
        } catch (err) {
            console.warn(`${logPrefix} Could not write the stored copy:`, err);
            return false;
        }
    }

    /**
     * Commit a streamed full load: the meta record that makes the stored copy complete and restorable.
     * @param {string|null} scope
     * @param {{token: string, count: number}} stream
     * @param {object} first - The load's first page (its cursor and capture time).
     * @returns {Promise<boolean>}
     */
    async function commitStream(scope, stream, first) {
        const servedAt = typeof first.servedAt === 'number' ? first.servedAt : 0;
        try {
            const ok = await JE.tagCacheStore.commitFullWrite(scope, stream.token, {
                schema: STORED_ENTRY_SCHEMA,
                version: first.version,
                timestamp: first.timestamp,
                filterRevision: typeof first.filterRevision === 'string' ? first.filterRevision : '',
                filterBase: typeof first.filterBase === 'string' ? first.filterBase : '',
                count: stream.count,
                clearStamp: JE.pluginConfig?.ClearLocalStorageTimestamp || 0,
                servedAt,
                savedAt: Date.now(),
            });
            if (ok) console.log(`${logPrefix} Server cache persisted: ${stream.count} items`);
            return ok;
        } catch (err) {
            console.warn(`${logPrefix} Could not commit the stored copy:`, err);
            return false;
        }
    }

    /**
     * Load the pre-computed tag cache from the server: restore the stored copy
     * and catch up with a delta, or download it in full. Tags then render
     * entirely from the cache with zero batch API calls; falls back to the
     * existing batch POST pipeline if the cache is empty or unavailable.
     * Concurrent callers share one load, unless the one in flight was started
     * for another user or the caller needs a full download; then it is
     * allowed to finish (its identity guards discard its result) before the
     * new one starts, rather than racing it.
     * @param {{forceDownload?: boolean}} [options] - forceDownload skips the
     *   stored copy (its per-user strip may be stale, e.g. after a Spoiler
     *   Guard toggle) and rewrites it from a full download.
     * @returns {Promise<void>}
     */
    function loadServerCache(options) {
        if (!JE.pluginConfig?.TagCacheServerMode) {
            console.log(`${logPrefix} Server cache mode disabled`);
            return Promise.resolve();
        }
        // A large library without a stored copy: cards ask per batch until the session changes.
        if (perCardThisSession) return Promise.resolve();
        const epoch = JE.session ? JE.session.getEpoch() : 0;
        if (loadInFlight && !options?.forceDownload && loadInFlightEpoch === epoch) return loadInFlight;
        const previous = loadInFlight;
        const load = (async () => {
            if (previous) await previous; // never rejects
            try {
                if (!ApiClient.getCurrentUserId()) return;
                if (!options?.forceDownload && await restoreStoredCache()) {
                    // Cards render from the stored copy once the delta confirms
                    // it (what changed since, and the review ratings, come with
                    // it). The delta is fetched directly, never through
                    // refreshServerCache: a refresh may itself be waiting for
                    // this load.
                    await fetchDelta();
                    return;
                }
                // A forced download replaces a copy (a Spoiler Guard toggle, a
                // filter change noticed mid-session): it needs a current servedAt.
                await downloadFullCache({ fresh: !!options?.forceDownload });
            } catch (err) {
                releaseStoreGate();
                console.warn(`${logPrefix} Failed to load server cache, using batch fallback:`, err);
                if (!serverCache) skipStoreThisSession = true;
                // Server-side cache switched off (404): the stored copy has
                // nothing to catch up to any more, so don't keep it around.
                if (err && err.status === 404 && JE.tagCacheStore?.available()) {
                    const scope = cacheScope();
                    if (scope) JE.tagCacheStore.clearScope(scope).catch(() => {});
                }
            }
        })();
        loadInFlight = load;
        loadInFlightEpoch = epoch;
        load.finally(() => { if (loadInFlight === load) loadInFlight = null; });
        return load;
    }

    /**
     * Fetch incremental server cache updates since last load (navigation).
     * @returns {Promise<void>}
     */
    function refreshServerCache() {
        if (refreshInFlight) return refreshInFlight;
        const refresh = refreshServerCacheCore();
        refreshInFlight = refresh;
        refresh.finally(() => { if (refreshInFlight === refresh) refreshInFlight = null; });
        return refresh;
    }

    /**
     * Wait until the server tag cache in memory satisfies `ready`, fetching a
     * delta now and then (a full download when the server's cache version
     * moved): for data the server fills in after a setting changed, such as
     * the logos it looks up and republishes once the first user turns the
     * Logos group on. Bounded by SERVER_CACHE_WAIT_DELAYS; a later call or
     * stopWaitingForServerCache() ends an earlier wait, and so does a user
     * switch. Accepted deltas refresh the affected cards already on the page.
     * @param {(entries: Iterable<object>) => boolean} ready - Checked after each delta.
     * @param {{delays?: number[]}} [options] - Milliseconds before each delta (tests).
     * @returns {Promise<boolean>} True once `ready` holds; false when the server
     *   cache is off, the wait ended, or the bound ran out.
     */
    async function waitForServerCache(ready, options) {
        if (!JE.pluginConfig?.TagCacheServerMode) return false;
        const wait = ++serverCacheWait;
        const epoch = JE.session ? JE.session.getEpoch() : 0;
        const ended = () => wait !== serverCacheWait || (JE.session && !JE.session.isCurrent(epoch));
        for (const delay of options?.delays || SERVER_CACHE_WAIT_DELAYS) {
            await new Promise(resolve => setTimeout(resolve, delay));
            if (ended()) return false;
            try { await refreshServerCache(); } catch { /* the next attempt retries */ }
            if (ended()) return false;
            if (serverCache && ready(serverCache.values())) return true;
        }
        return false;
    }

    /**
     * Key identifying the page the current URL shows, for telling a page
     * change from the search page rewriting its `query` parameter: path and
     * hash route plus every query parameter except `query`, which only the
     * search box uses (a details page's identity lives in `id`, a list's in
     * `parentId`/`genreId`/..., so those still count as a change).
     * @returns {string}
     */
    function navigationRoute() {
        const url = new URL(window.location.href);
        const [hashPath, hashQuery = ''] = url.hash.split('?');
        const params = new URLSearchParams(hashQuery);
        for (const [name, value] of url.searchParams) params.append(name, value);
        params.delete('query');
        params.sort();
        return `${url.pathname}${hashPath}?${params}`;
    }

    /**
     * The navigation-triggered delta, at most once per
     * NAV_REFRESH_MIN_INTERVAL_MS: a navigation inside the interval arms one
     * trailing delta for when it ends, so every navigation is still followed
     * by a delta within the interval. Not spaced out while the server cache
     * is not loaded (empty at startup): that path retries the full load, and
     * each navigation is its chance to do so.
     * @returns {void}
     */
    function scheduleNavigationRefresh() {
        // Every tag type is off: nothing reads the cache until one is turned on.
        if (!anyTagTypeEnabled()) return;
        // Monotonic: a system clock change must not stretch the interval.
        const now = performance.now();
        const elapsed = now - lastNavRefreshAt;
        if (!serverCache || elapsed >= NAV_REFRESH_MIN_INTERVAL_MS) {
            if (navRefreshTimer) { clearTimeout(navRefreshTimer); navRefreshTimer = null; }
            lastNavRefreshAt = now;
            refreshServerCache();
            return;
        }
        if (navRefreshTimer) return;
        navRefreshTimer = setTimeout(() => {
            navRefreshTimer = null;
            if (!anyTagTypeEnabled()) return;
            lastNavRefreshAt = performance.now();
            refreshServerCache();
        }, Math.min(NAV_REFRESH_MIN_INTERVAL_MS, NAV_REFRESH_MIN_INTERVAL_MS - elapsed));
    }

    async function refreshServerCacheCore() {
        // If server cache was never loaded (e.g. cache was empty at startup),
        // retry the full load — the scheduled task may have built it since then.
        if (!serverCache) {
            // A load already in flight (boot, user switch) brings the cache and
            // its own delta.
            if (loadInFlight) return;
            await loadServerCache();
            if (serverCache) {
                // Cache is now available — rescan cards to render from it
                processedCards = new WeakSet();
                runScan();
            }
            return;
        }
        await fetchDelta();
    }

    /**
     * Fetch what changed since the cursor and apply it; shared by concurrent
     * callers. Never waits for a load or a refresh (both wait for this), so
     * they can't deadlock. Also the confirmation step for a restored copy:
     * whatever the outcome, the store gate is released at the end.
     * @returns {Promise<void>}
     */
    function fetchDelta() {
        // Only share a fetch made for this session and this memory: one from
        // before a sign-out or a restore answers for a cursor that's gone (and
        // can't confirm the new copy), so it's left to discard its own result.
        const epoch = JE.session ? JE.session.getEpoch() : 0;
        if (deltaInFlight && deltaInFlight.epoch === epoch && deltaInFlight.generation === cacheGeneration) {
            return deltaInFlight.promise;
        }
        const entry = { promise: null, epoch, generation: cacheGeneration };
        entry.promise = fetchDeltaCore();
        deltaInFlight = entry;
        entry.promise.finally(() => { if (deltaInFlight === entry) deltaInFlight = null; });
        return entry.promise;
    }

    /**
     * Apply a delta whose only filter change is access, when it can correct the copy: the response
     * carries the same filter base and every id the user can see (`visible`), and the copy already
     * holds each of them or the delta carries it (otherwise fetchDeltaCore asks once more for every
     * access-dependent entry, then downloads in full). Entries the user can no longer see are dropped
     * from memory and the stored copy; the cursor and filter move on.
     * @param {object} resp - The delta response.
     * @param {{timestamp: number, version: number, filterRevision: string}} base - What the delta was requested against.
     * @param {number} generation - cacheGeneration when the delta was requested.
     * @returns {Promise<boolean>} whether the copy was reconciled (false: memory was not reconciled)
     */
    async function reconcileAccess(resp, base, generation) {
        const revision = typeof resp.filterRevision === 'string' ? resp.filterRevision : '';
        if (!Array.isArray(resp.visible) || !serverFilterBase || resp.filterBase !== serverFilterBase || !revision) return false;
        const visible = new Set(resp.visible.filter(id => typeof id === 'string'));
        const newEntries = Object.entries(resp.items);
        const removed = Array.isArray(resp.removed) ? resp.removed.filter(id => typeof id === 'string' && !(id in resp.items)) : [];
        const next = { timestamp: resp.timestamp, servedAt: typeof resp.servedAt === 'number' ? resp.servedAt : 0, filterRevision: revision, filterBase: resp.filterBase };
        let dropped;
        if (serverCacheComplete) {
            const held = new Set(serverCache.keys());
            for (const [id] of newEntries) held.add(id);
            for (const id of visible) if (!held.has(id)) return false;
            dropped = [...serverCache.keys()].filter(id => !visible.has(id));
            const scope = storeScope;
            if (scope && JE.tagCacheStore?.available()) {
                const store = JE.tagCacheStore;
                const persistAt = persistGeneration;
                queuePersist(async () => {
                    if (persistAt !== persistGeneration) return;
                    await store.reconcileAccess(scope, base, next, newEntries, removed, visible);
                });
            }
        } else {
            // A restored copy lives in the store: it decides, in one transaction, after any write still queued.
            const scope = storeScope;
            if (!scope || !JE.tagCacheStore?.available()) return false;
            const store = JE.tagCacheStore;
            const outcome = await new Promise((resolve) => {
                queuePersist(async () => {
                    try { resolve(await store.reconcileAccess(scope, base, next, newEntries, removed, visible)); }
                    catch (err) { resolve({ applied: false, dropped: [] }); throw err; }
                });
            });
            if (!outcome.applied || generation !== cacheGeneration || !serverCache) return false;
            dropped = [...new Set([...outcome.dropped, ...[...serverCache.keys()].filter(id => !visible.has(id))])];
        }
        for (const id of dropped) {
            forgetItemFacts(id);
            serverCache.delete(id);
            deltaIds.delete(id);
            storeMisses.add(id);
        }
        const redrawn = [];
        for (const [id, entry] of newEntries) {
            if (entryChanged(serverCache.get(id), entry)) redrawn.push(id);
            forgetItemFacts(id);
            serverCache.set(id, entry);
            storeMisses.delete(id);
            deltaIds.add(id);
        }
        for (const id of removed) {
            forgetItemFacts(id);
            serverCache.delete(id);
            deltaIds.delete(id);
            storeMisses.add(id);
        }
        serverCacheTimestamp = resp.timestamp;
        serverFilterRevision = revision;
        const changedIds = newEntries.map(e => e[0]).concat(removed, dropped);
        if (changedIds.length > 0) {
            for (const [, renderer] of renderers) {
                if (renderer.onServerCacheRefresh) {
                    try { renderer.onServerCacheRefresh(changedIds); } catch {}
                }
            }
            refreshVisibleCards(redrawn.concat(removed, dropped), dropped);
        }
        console.log(`${logPrefix} Access changed: +${newEntries.length} items, -${removed.length + dropped.length} no longer visible`);
        return true;
    }

    // The fields a facet patch replaces (Model/TagCacheFacetPatch.cs on the server, pinned to it by a test): the
    // five facets a delta can send alone, and the latest-episode and Status facts, which the patch carries as the
    // user may see them now (hidden with a source episode they cannot see), whatever the held entry shows.
    const FACET_PATCH_KEYS = ['Ratings', 'Awards', 'Logos', 'Scenes', 'Leaving',
        'LatestEpisodeAdded', 'EpisodeIndex', 'LatestEpisodeAired', 'LatestEpisodeIndex', 'SeasonPremiere', 'SeasonAddedSpan'];

    /**
     * Whether a facet patch applies to the entry this copy holds: the entry must be a version whose other
     * fields the server vouches for, i.e. the version they date from (ContentStamp) or a later one, no newer
     * than the patch, that the server issued since its last restart (facetFloor). A later version from before
     * the restart may be one the server lost with an unsaved change.
     * @param {object|undefined} held - The entry this copy holds.
     * @param {object} patch - The patch.
     * @param {number} floor - The response's facetFloor.
     * @returns {boolean}
     */
    function facetBaseFits(held, patch, floor) {
        const stamp = held?.LastUpdated;
        if (typeof stamp !== 'number' || typeof patch?.LastUpdated !== 'number' || typeof patch.ContentStamp !== 'number') return false;
        return stamp <= patch.LastUpdated && (stamp === patch.ContentStamp || stamp >= Math.max(patch.ContentStamp, floor));
    }

    /**
     * The whole entry a facet patch makes of the entry this copy holds: its other fields, the patch's facets and
     * latest-episode and Status facts (one the patch leaves out is removed, as the whole entry would leave it out)
     * and the patch's stamp. A new object: held entries are never changed in place.
     * @param {object} held - The entry this copy holds.
     * @param {object} patch - The patch.
     * @returns {object}
     */
    function applyFacetPatch(held, patch) {
        const merged = { ...held };
        for (const key of FACET_PATCH_KEYS) {
            if (Object.prototype.hasOwnProperty.call(patch, key)) merged[key] = patch[key];
            else delete merged[key];
        }
        merged.LastUpdated = patch.LastUpdated;
        return merged;
    }

    /**
     * Turn a delta's facet patches (`resp.facets`, sent only to a copy current under its filter) into the whole
     * entries the delta would otherwise have carried, applied to the entries this copy holds: from memory, else
     * from the stored copy. The stored copy is read directly, not through lookupServerEntries, whose lookups
     * wait for a restored copy's confirmation, which this very delta gives; its entries count only under the
     * same rule lookups apply.
     * @param {object} resp - The delta response.
     * @param {number} requestEpoch - Session epoch the delta was asked in.
     * @param {number} generation - cacheGeneration the delta was asked against.
     * @returns {Promise<Array<[string, object]>|null|false>} [itemId, entry] pairs; null when a patch has no
     *   entry here to apply to (ask for the delta without patches); false when memory or the user changed
     *   meanwhile (drop the answer).
     */
    async function mergeFacetPatches(resp, requestEpoch, generation) {
        const floor = typeof resp.facetFloor === 'number' ? resp.facetFloor : Infinity;
        const merged = [];
        const unread = [];
        for (const [id, patch] of Object.entries(resp.facets)) {
            // A whole entry for the same id wins.
            if (id in resp.items) continue;
            const held = serverCache.get(id);
            if (held) {
                if (!facetBaseFits(held, patch, floor)) return null;
                merged.push([id, applyFacetPatch(held, patch)]);
            } else if (!serverCacheComplete && storeScope && !storeMisses.has(id) && JE.tagCacheStore?.available()) {
                unread.push(id);
            } else {
                return null;
            }
        }
        if (unread.length === 0) return merged;
        const scope = storeScope;
        let read;
        try {
            read = await JE.tagCacheStore.getMany(scope, unread);
        } catch (err) {
            console.warn(`${logPrefix} Stored server cache read failed:`, err);
            return null;
        }
        if (JE.session && !JE.session.isCurrent(requestEpoch)) return false;
        if (!serverCache || generation !== cacheGeneration || storeScope !== scope) return false;
        const meta = read?.meta;
        const usable = !!meta && !meta.pending
            && meta.version === serverCacheVersion
            && meta.filterRevision === serverFilterRevision
            && (meta.servedAt || 0) >= storeBaseServedAt;
        if (!usable) return null;
        for (const id of unread) {
            // A lookup may have read it into memory meanwhile (from the same copy).
            const held = serverCache.get(id) || (storeMisses.has(id) ? undefined : read.entries.get(id));
            const patch = resp.facets[id];
            if (!facetBaseFits(held, patch, floor)) return null;
            merged.push([id, applyFacetPatch(held, patch)]);
        }
        return merged;
    }

    /**
     * A delta's facet patches (`facets`), or null when it carries none.
     * @param {object} resp - The delta response.
     * @returns {object|null}
     */
    function facetsOf(resp) {
        return resp.facets && typeof resp.facets === 'object' && Object.keys(resp.facets).length > 0 ? resp.facets : null;
    }

    /**
     * Ask the server for what changed since the copy's cursor, naming the filter the copy was made under.
     * @param {string} userId - The signed-in user.
     * @param {{timestamp: number, filterRevision: string}} base - The copy's cursor and filter revision.
     * @param {{projected?: boolean, facets?: boolean}} [options] - `projected`: ask an access reconcile to carry every
     *   visible entry whose facts depend on access, not only those the copy may hold differently; `facets`: accept facet
     *   patches (see mergeFacetPatches); `knownStrip`: the Spoiler Guard rider digest memory holds its guarded entries under.
     * @returns {Promise<object>} The delta response.
     */
    function requestDelta(userId, base, { projected = false, facets = false, knownStrip = null } = {}) {
        return ApiClient.ajax({
            type: 'GET',
            url: ApiClient.getUrl(`/JellyfinEnhanced/tag-cache/${userId}?since=${base.timestamp}&known=${encodeURIComponent(base.filterRevision || '')}&lean=true${facets ? '&facets=1' : ''}${projected ? '&projected=true' : ''}${knownStrip ? `&knownStrip=${encodeURIComponent(knownStrip)}` : ''}`),
            dataType: 'json'
        });
    }

    async function fetchDeltaCore() {
        const gate = storeGate;
        const confirming = !!gate;
        const startGeneration = cacheGeneration;
        // Set once the restored copy is confirmed current or replaced; any
        // other exit drops the unconfirmed copy from memory (finally below).
        let settled = false;
        try {
            if (!serverCache || !serverCacheTimestamp) return;
            const userId = ApiClient.getCurrentUserId();
            if (!userId) return;

            // Same identity guard as loadServerCache: incremental entries are
            // spoiler-stripped for the user that requested them.
            const requestEpoch = JE.session ? JE.session.getEpoch() : 0;
            const generation = cacheGeneration;
            const base = { timestamp: serverCacheTimestamp, version: serverCacheVersion, filterRevision: serverFilterRevision };
            // Memory holds every guarded entry under this digest (a delta of this generation brought them):
            // the server then sends only the guarded entries that changed.
            const knownStrip = riderStrip && riderStrip.generation === generation ? riderStrip.state : null;
            // An entry whose only change is its facets may come as a patch (`facets`, see mergeFacetPatches);
            // when one finds nothing here to apply to, the same delta is asked again without patches.
            let askFacets = true;
            let resp;
            let patched = [];
            // The final answer's rider digest (see below).
            let stripState = null;
            for (;;) {
                let requestedAt = performance.now();
                resp = await requestDelta(userId, base, { facets: askFacets, knownStrip });
                if (JE.session && !JE.session.isCurrent(requestEpoch)) return;
                // Memory was replaced while this was in flight (full download,
                // invalidation): the answer is relative to a cursor that's gone.
                if (!resp || !resp.items || !serverCache || generation !== cacheGeneration) return;

                applyReviewRatings(resp, requestedAt);
                let facets = facetsOf(resp);

                // Full rebuild (a new generation, or more removals than the server
                // keeps for deltas), or this user's filter changed since memory was made
                // (library access revoked, Spoiler Guard list or policy changed,
                // possibly on another device): the copy can't be patched — replace it.
                let revision = typeof resp.filterRevision === 'string' ? resp.filterRevision : '';
                // A cursor older than the one asked about means the server's cache
                // went back (restored from an older save or backup): entries this
                // copy got since may disagree with it, and a delta can't say which.
                let rolledBack = typeof resp.timestamp === 'number' && resp.timestamp < base.timestamp;
                // The delta's rider digest: every guarded entry it describes is in memory once the delta is applied
                // (a reconcile always carries them all; a plain delta leaves out only those memory holds unchanged).
                stripState = typeof resp.stripState === 'string' && resp.stripState ? resp.stripState : null;
                // Only access changed (an item this user cannot see was added, or one they could see was
                // hidden): drop what they can no longer see instead of downloading everything again.
                // (Never with facet patches: the server sends them only to a copy current under its filter.)
                if (!facets && resp.version === serverCacheVersion && !rolledBack && revision !== serverFilterRevision) {
                    if (await reconcileAccess(resp, base, generation)) {
                        riderStrip = stripState ? { state: stripState, generation } : null;
                        settled = true;
                        if (confirming) console.log(`${logPrefix} Stored copy confirmed current after an access change`);
                        return;
                    }
                    // The copy lacks an item the user can see now (access granted to an existing item), and the
                    // delta carried only entries the copy may hold differently. Ask once more for every visible entry
                    // whose facts depend on access, so a granted episode, season, series or collection is still
                    // reconciled in place; only what that leaves out (a movie) needs the full download below.
                    if (Array.isArray(resp.visible) && serverFilterBase && resp.filterBase === serverFilterBase) {
                        requestedAt = performance.now();
                        resp = await requestDelta(userId, base, { projected: true, facets: askFacets, knownStrip });
                        if (JE.session && !JE.session.isCurrent(requestEpoch)) return;
                        if (!resp || !resp.items || !serverCache || generation !== cacheGeneration) return;
                        applyReviewRatings(resp, requestedAt);
                        facets = facetsOf(resp);
                        revision = typeof resp.filterRevision === 'string' ? resp.filterRevision : '';
                        rolledBack = typeof resp.timestamp === 'number' && resp.timestamp < base.timestamp;
                        stripState = typeof resp.stripState === 'string' && resp.stripState ? resp.stripState : null;
                        if (!facets && resp.version === serverCacheVersion && !rolledBack && revision !== serverFilterRevision
                            && await reconcileAccess(resp, base, generation)) {
                            riderStrip = stripState ? { state: stripState, generation } : null;
                            settled = true;
                            if (confirming) console.log(`${logPrefix} Stored copy confirmed current after an access change`);
                            return;
                        }
                    }
                }
                if (resp.version !== serverCacheVersion || revision !== serverFilterRevision || rolledBack) {
                    const why = resp.version !== serverCacheVersion ? 'Cache version changed'
                        : rolledBack ? 'Server cache went back in time' : 'Access or Spoiler Guard filter changed';
                    if (confirming) {
                        // A restored copy that never rendered: download instead.
                        // Cards may still show what the batch fallback drew while
                        // the copy was being restored, so this is a replacement
                        // under them too.
                        console.log(`${logPrefix} ${why}; replacing the stored copy with a full download`);
                        await downloadFullCache({ fresh: true });
                        settled = true;
                        for (const [, renderer] of renderers) {
                            if (renderer.onServerCacheRefresh) {
                                try { renderer.onServerCacheRefresh(null, { replaced: true }); } catch {}
                            }
                        }
                        refreshVisibleCards();
                    } else if (revision !== serverFilterRevision) {
                        // Cards already show entries stripped the old way: the full
                        // invalidation also removes their overlays. Not awaited — it
                        // runs its own load, which may wait for this delta.
                        console.log(`${logPrefix} ${why}; reloading the full cache`);
                        setTimeout(() => { JE.tagPipeline.invalidateServerCache().catch(() => {}); }, 0);
                    } else {
                        console.log(`${logPrefix} ${why}, reloading full cache`);
                        await downloadFullCache({ fresh: true });
                        // Clear derived caches and redraw cards from the replacement.
                        for (const [, renderer] of renderers) {
                            if (renderer.onServerCacheRefresh) {
                                try { renderer.onServerCacheRefresh(null, { replaced: true }); } catch {}
                            }
                        }
                        refreshVisibleCards();
                    }
                    return;
                }

                if (facets) {
                    const merged = await mergeFacetPatches(resp, requestEpoch, generation);
                    // Memory or the user changed while the stored entries were read, or while the merge's answer
                    // was handed back: the answer is for a copy that's gone.
                    if (merged === false) return;
                    if (JE.session && !JE.session.isCurrent(requestEpoch)) return;
                    if (!serverCache || generation !== cacheGeneration) return;
                    if (merged === null) {
                        if (!askFacets) return;
                        console.log(`${logPrefix} A facet patch has no matching entry here; asking for the delta in full`);
                        askFacets = false;
                        continue;
                    }
                    patched = merged;
                }
                break;
            }

            const newEntries = Object.entries(resp.items).concat(patched);
            // Items removed after the cursor (the server leaves out any stored again since).
            const removed = Array.isArray(resp.removed) ? resp.removed.filter(id => typeof id === 'string' && !(id in resp.items)
                && !(resp.facets && typeof resp.facets === 'object' && id in resp.facets)) : [];
            if (newEntries.length > 0 || removed.length > 0) {
                const redrawn = [];
                for (const [id, entry] of newEntries) {
                    if (entryChanged(serverCache.get(id), entry)) redrawn.push(id);
                    forgetItemFacts(id);
                    serverCache.set(id, entry);
                    storeMisses.delete(id);
                    deltaIds.add(id);
                }
                for (const id of removed) {
                    forgetItemFacts(id);
                    serverCache.delete(id);
                    deltaIds.delete(id);
                    // Never read back from the stored copy, which may not have the removal yet.
                    storeMisses.add(id);
                }
                serverCacheTimestamp = resp.timestamp;
                persistDelta(newEntries, base, resp.timestamp, typeof resp.servedAt === 'number' ? resp.servedAt : 0, removed,
                    { state: stripState, omitted: !!knownStrip && stripState === knownStrip });
                // Notify renderers to invalidate derived caches for updated and removed items
                const changedIds = newEntries.map(e => e[0]).concat(removed);
                for (const [, renderer] of renderers) {
                    if (renderer.onServerCacheRefresh) {
                        try { renderer.onServerCacheRefresh(changedIds); } catch {}
                    }
                }
                refreshVisibleCards(redrawn.concat(removed));
                console.log(`${logPrefix} Server cache updated: +${newEntries.length} items${patched.length ? ` (${patched.length} from facet patches)` : ''}, -${removed.length} removed`);
            }
            riderStrip = stripState ? { state: stripState, generation } : null;
            settled = true;
            if (confirming) console.log(`${logPrefix} Stored copy confirmed current`);
        } catch (err) {
            console.warn(`${logPrefix} Failed to refresh server cache:`, err);
        } finally {
            if (confirming) {
                // Unconfirmed (request failed, empty answer, signed out): its
                // strip may be stale, so drop it from memory and let cards use
                // the batch path. The copy itself stays for the next page load
                // to confirm. Memory someone else replaced meanwhile is theirs.
                if (!settled && cacheGeneration === startGeneration) dropServerCache();
                releaseStoreGate(gate);
            }
        }
    }

    // Read-ahead of the stored copy for the cards a scan reaches next. A slice
    // reading its own entries costs one IndexedDB transaction, and the next
    // slice only begins once that read is back. So a slice whose own read the
    // copy answered as confirmed also reads the entries of the next
    // READ_AHEAD_IDS cards, in parts of READ_AHEAD_PART (the next slice waits
    // for its part only), and later slices take theirs from what was read
    // ahead, topping it up as they go.
    // Only scan slices use it (processChunk). What a slice takes goes through
    // the same install step as a read of its own; the meta each part was read
    // with is checked against this page's current state then, and a part read
    // under a snapshot the page no longer confirms is dropped, never counted
    // as entries the copy lacks. Another tab can change the copy after a part
    // was read, so a part is used only within READ_AHEAD_MAX_AGE_MS of its
    // read, and the read-ahead is dropped on a page change.
    const READ_AHEAD_IDS = 160;
    const READ_AHEAD_PART = 40;
    const READ_AHEAD_MAX_AGE_MS = 10000;
    /**
     * @typedef {Object} ReadAheadPart
     * @property {Set<string>} ids - Ids read and not yet taken by a slice.
     * @property {{entries: Map<string, object>, meta: object|null}|null} read - The answer; null while reading.
     * @property {number} readAt - performance.now() when the answer came back.
     * @property {Promise<void>} done - Settles when the read is back (a failed part is dropped).
     */

    /**
     * Whether entries read from the stored copy may be used: the snapshot
     * they were read from is the one this page confirmed (same version and
     * filter revision, complete). Another tab may be rewriting it or may have
     * replaced it with data filtered differently. Never captured before the
     * snapshot this page restored (older entries could miss updates its
     * deltas already skipped).
     * @param {object|null} meta - The scope's meta record, read with the entries.
     * @returns {boolean}
     */
    function storedUsable(meta) {
        return !!meta && !meta.pending
            && meta.version === serverCacheVersion
            && meta.filterRevision === serverFilterRevision
            && (meta.servedAt || 0) >= storeBaseServedAt;
    }

    /**
     * Put what the stored copy holds for ids memory lacked into memory and
     * `found`. A delta or removal that landed since they were asked for wins;
     * an id the copy has no entry for is never asked for again.
     * @param {string[]} missing - The ids memory lacked.
     * @param {Map<string, object>} stored - Their stored entries; empty when the read is not usable.
     * @param {Map<string, object>} found - The lookup's answer, filled in.
     */
    function installStored(missing, stored, found) {
        if (serverCache.size + stored.size > MEMORY_SOFT_CAP) {
            // Reset, but keep what deltas installed: the stored copy may
            // not have those yet (its write is queued, or another tab owns it).
            const keep = [];
            for (const id of deltaIds) {
                const entry = serverCache.get(id);
                if (entry) keep.push([id, entry]);
            }
            serverCache.clear();
            for (const [id, entry] of keep) serverCache.set(id, entry);
        }
        for (const id of missing) {
            // A delta that landed while reading is newer than the copy.
            const current = serverCache.get(id);
            if (current) {
                found.set(id, current);
                continue;
            }
            // So is a removal that landed while reading.
            if (storeMisses.has(id)) continue;
            const entry = stored.get(id);
            if (entry) {
                found.set(id, entry);
                serverCache.set(id, entry);
            } else {
                storeMisses.add(id);
            }
        }
    }

    /**
     * The read-ahead of this copy and memory, without the parts read more
     * than READ_AHEAD_MAX_AGE_MS ago (another tab may have changed the copy
     * since); null when the read-ahead is of other memory or there is none.
     * @param {string} scope - The copy the lookup reads.
     * @param {number} generation - The memory it reads for.
     * @returns {{scope: string, generation: number, parts: ReadAheadPart[]}|null}
     */
    function currentReadAhead(scope, generation) {
        if (!readAhead || readAhead.scope !== scope || readAhead.generation !== generation) return null;
        const now = performance.now();
        readAhead.parts = readAhead.parts.filter((part) => !part.read || now - part.readAt <= READ_AHEAD_MAX_AGE_MS);
        return readAhead;
    }

    /**
     * The read-ahead parts holding every one of `ids`, or null when one of
     * them was not read ahead (or the read-ahead is of other memory).
     * @param {string[]} ids
     * @param {string} scope - The copy the lookup reads.
     * @param {number} generation - The memory it reads for.
     * @returns {ReadAheadPart[]|null}
     */
    function readAheadParts(ids, scope, generation) {
        const current = currentReadAhead(scope, generation);
        if (!current) return null;
        const parts = [];
        for (const id of ids) {
            const part = current.parts.find((p) => p.ids.has(id));
            if (!part) return null;
            if (!parts.includes(part)) parts.push(part);
        }
        return parts;
    }

    /**
     * Take what the (read) parts hold for `ids` out of the read-ahead.
     * @param {string[]} ids
     * @param {ReadAheadPart[]} parts - From readAheadParts, every one read.
     * @returns {Map<string, object>} The stored entries among them.
     */
    function takeReadAhead(ids, parts) {
        const stored = new Map();
        for (const part of parts) {
            for (const id of ids) {
                if (!part.ids.delete(id)) continue;
                const entry = part.read.entries.get(id);
                if (entry) stored.set(id, entry);
                part.read.entries.delete(id);
            }
        }
        readAhead.parts = readAhead.parts.filter((part) => part.ids.size > 0);
        return stored;
    }

    /**
     * Keep the read-ahead READ_AHEAD_IDS cards ahead of a scan: forget the
     * ids it holds that the scan no longer reaches, then read the entries of
     * the next cards memory lacks, in parts of READ_AHEAD_PART. Unless
     * `force`, nothing happens while it still holds more than a part short of
     * the window, and it reads whole parts only (a smaller one would cost a
     * transaction of its own for a few ids) until fewer cards are left; when
     * forced, the window has a gap, so it fills up to READ_AHEAD_IDS.
     * @param {string} scope - The copy the slice read.
     * @param {number} generation - The memory it read for.
     * @param {() => (string[]|null)} upcoming - The scan's next card ids; null once a newer scan took over.
     * @param {boolean} force - The slice had to read its own entries.
     */
    function topUpReadAhead(scope, generation, upcoming, force) {
        const current = currentReadAhead(scope, generation);
        if (!force && current) {
            let held = 0;
            for (const part of current.parts) held += part.ids.size;
            if (held > READ_AHEAD_IDS - READ_AHEAD_PART) return;
        }
        const next = upcoming();
        if (!next) return;
        const target = current || (readAhead = { scope, generation, parts: [] });
        const ahead = new Set(next);
        const held = new Set();
        for (const part of target.parts) {
            for (const id of part.ids) {
                if (ahead.has(id)) held.add(id);
                else {
                    part.ids.delete(id);
                    part.read?.entries.delete(id);
                }
            }
        }
        target.parts = target.parts.filter((part) => part.ids.size > 0);
        const room = READ_AHEAD_IDS - held.size;
        const wanted = force ? room : room - (room % READ_AHEAD_PART);
        const ids = [];
        for (const id of ahead) {
            if (ids.length >= wanted) break;
            if (held.has(id) || serverCache.has(id) || storeMisses.has(id)) continue;
            ids.push(id);
        }
        for (let i = 0; i < ids.length; i += READ_AHEAD_PART) {
            /** @type {ReadAheadPart} */
            const part = { ids: new Set(ids.slice(i, i + READ_AHEAD_PART)), read: null, readAt: 0, done: null };
            part.done = JE.tagCacheStore.getMany(scope, [...part.ids]).then((read) => {
                // Ids forgotten while it read are never taken.
                for (const id of [...read.entries.keys()]) if (!part.ids.has(id)) read.entries.delete(id);
                part.read = read;
                part.readAt = performance.now();
            }, () => {
                // A failed read loses only the read-ahead: slices read their own.
                target.parts = target.parts.filter((p) => p !== part);
            });
            target.parts.push(part);
        }
    }

    /**
     * Answer a lookup that waited for a restore's decision. A copy it restored
     * renders nothing until confirmed, which can take a whole replacement
     * download (the copy was outdated) or never come (the delta hangs): a
     * lookup held since before the decision waits for that only until the
     * gate's bound passes, then answers with nothing, so its cards take the
     * batch route as they would have without the hold. Anything else is
     * answered like any other lookup.
     * @param {string[]} ids
     * @param {{expired: Promise<void>}} gate - The restore gate the lookup waited for.
     * @param {() => (string[]|null)} [upcoming] - As for lookupServerEntries (scan slices only).
     * @returns {Map<string, object>|Promise<Map<string, object>>}
     */
    function lookupAfterRestore(ids, gate, upcoming) {
        const confirming = storeGate;
        if (restoreGate || !confirming) return lookupServerEntries(ids, upcoming);
        return Promise.race([confirming.then(() => true), gate.expired.then(() => false)])
            .then((confirmed) => (confirmed ? lookupServerEntries(ids, upcoming) : new Map()));
    }

    /**
     * Server cache entries for a set of item ids: from memory, then from the
     * stored copy for ids memory hasn't seen. Ids without an entry are absent
     * from the result. Returns the Map itself when no IndexedDB read is needed
     * (the common case once entries are in memory, and a scan slice whose
     * entries were read ahead) so the caller can render synchronously, and a
     * Promise of it otherwise.
     * @param {string[]} ids
     * @param {() => (string[]|null)} [upcoming] - Scan slices only: the item ids
     *   of the cards the scan reaches next, null once a newer scan took over.
     *   With it the slice reads ahead for them and takes its own from what was.
     * @returns {Map<string, object>|Promise<Map<string, object>>}
     */
    function lookupServerEntries(ids, upcoming) {
        // A restore still deciding whether there is a copy to read from.
        if (restoreGate) {
            const gate = restoreGate;
            return gate.promise.then(() => lookupAfterRestore(ids, gate, upcoming));
        }
        // A restored copy renders nothing until the delta confirms it.
        if (storeGate) return storeGate.then(() => lookupServerEntries(ids, upcoming));
        const found = new Map();
        if (!serverCache) return found;
        let missing = null;
        for (const id of ids) {
            const entry = serverCache.get(id);
            if (entry) {
                found.set(id, entry);
            } else if (!serverCacheComplete && storeScope && !storeMisses.has(id)) {
                (missing = missing || []).push(id);
            }
        }
        if (!missing) return found;

        const scope = storeScope;
        const generation = cacheGeneration;
        if (upcoming) {
            const parts = readAheadParts(missing, scope, generation);
            if (parts) {
                const pending = parts.filter((part) => !part.read);
                if (pending.length) return Promise.all(pending.map((part) => part.done)).then(() => lookupServerEntries(ids, upcoming));
                // Rechecked now: the filter may have moved on since (an access change).
                if (parts.every((part) => storedUsable(part.read.meta))) {
                    installStored(missing, takeReadAhead(missing, parts), found);
                    topUpReadAhead(scope, generation, upcoming, false);
                    return found;
                }
                // Read under a snapshot the page no longer confirms: drop it.
                // The slice reads its own, as it always did.
                readAhead = null;
            }
        }
        return JE.tagCacheStore.getMany(scope, missing).then(({ entries: read, meta }) => {
            // Memory was replaced (user switch, full download, invalidation)
            // while reading: what was read may predate it. Answer again from
            // the current state instead.
            if (storeScope !== scope || !serverCache || generation !== cacheGeneration) {
                return lookupServerEntries(ids, upcoming);
            }
            // Only use the stored entries while the stored snapshot is the one
            // this page confirmed; anything else counts as not stored.
            const usable = storedUsable(meta);
            installStored(missing, usable ? read : new Map(), found);
            // The copy answered as confirmed: read the next cards' entries ahead.
            if (usable && upcoming) topUpReadAhead(scope, generation, upcoming, true);
            return found;
        }).catch((err) => {
            console.warn(`${logPrefix} Stored server cache read failed:`, err);
            return found;
        });
    }

    // ── Card Scanning ──────────────────────────────────────────────────

    /**
     * Check whether at least one registered renderer is currently enabled.
     * @returns {boolean} True if any renderer reports enabled.
     */
    /**
     * Whether the user has any poster tag type on. Read from the settings as
     * well as the registered renderers, because a renderer can register after
     * the pipeline starts (quality tags wait for Jellyfin's audio preference).
     * @returns {boolean}
     */
    function anyTagTypeEnabled() {
        return TAG_SETTING_KEYS.some((key) => !!JE.currentSettings?.[key]) || hasAnyEnabledRenderer();
    }

    function hasAnyEnabledRenderer() {
        for (const [, r] of renderers) {
            if (r.isEnabled()) return true;
        }
        return false;
    }

    let scanScheduled = false;
    // Cards per idle slice are sized from the measured render cost so a slice
    // stays around CHUNK_BUDGET_MS on this device: a fast desktop renders
    // dozens per slice, a slow phone a handful. The first slice assumes the
    // pre-measurement cost.
    const CHUNK_BUDGET_MS = 8;
    const CHUNK_MIN_CARDS = 4;
    const CHUNK_MAX_CARDS = 40;
    let msPerCard = 1.5;
    // Separate, much larger threshold for yielding during batch render (see processBatch).
    const RENDER_YIELD_CHUNK = 40;
    let scanGeneration = 0; // Incremented on each new scan to cancel stale chunk chains

    /**
     * Schedule scan. Coalesces multiple mutations into a single scan start.
     */
    // Use requestIdleCallback for all tag work so it never competes with
    // user interactions (hover, scroll, click). Falls back to setTimeout
    // for browsers without requestIdleCallback support.
    const scheduleIdle = typeof requestIdleCallback === 'function'
        ? (fn) => requestIdleCallback(fn, { timeout: 500 })
        : (fn) => setTimeout(fn, 16);

    /**
     * Resolves on the next idle slot. Used to break up long synchronous
     * render loops (e.g. a batch fetch response covering many search
     * results) so they don't block the main thread in one tick.
     * @returns {Promise<void>}
     */
    function idleYield() {
        return new Promise((resolve) => scheduleIdle(resolve));
    }

    // What the next scan owes (see queueScan). A scan scheduled by anything
    // but the body subscriber (scheduleScan, runScan) walks the whole page and
    // resumes every scanned card, as every scan once did. A batch that adds
    // something other than JE's own tag nodes owes the walk too, and resumes
    // only the scanned cards in what it added (takeResumeRoots). A batch of JE's
    // own tag hosts and caption strips owes neither: the chain that drew them
    // is still going through the page.
    let walkOwed = false;       // look for unscanned cards on the whole page
    let resumeAllOwed = false;  // resume every scanned card (resumePresentation)
    /** @type {Node[]} Nodes the page added since the last walk, other than JE's own tag nodes. */
    let addedRoots = [];
    let addedRootsOverflow = false;
    // Past this many added roots a scan resumes every scanned card instead
    // (one page-wide pass then costs less than a query per root).
    const ADDED_ROOTS_MAX = 256;
    // What JE itself adds to a card when it draws its tags: the tag host
    // (resolveRenderTarget, core/tag-layout.js ensureHost) and the caption strip
    // under the image (core/tag-layout.js ensureOutlet), with the chips in them.
    const OWN_TAG_NODES = '.je-tag-host, .je-tag-caption';
    /**
     * Card images the scan chain went past without marking them scanned: a
     * hidden card or row (je-hidden), or one nothing names the item of yet.
     * Only a class or attribute change makes them due, which no batch of added
     * nodes reports, so a batch of JE's own tag nodes looks at them
     * (passedOverDue). Emptied by each walk, which goes past them again.
     * @type {Set<HTMLElement>}
     */
    let passedOver = new Set();

    /**
     * Scan the page (walk it for unscanned cards and resume every scanned
     * one) once the browser is idle. Coalesces with any scan already queued.
     */
    function scheduleScan() {
        walkOwed = true;
        resumeAllOwed = true;
        queueScan();
    }

    /**
     * Queue the idle pass that does what is owed by then: the walk (a scan)
     * when one is owed or a card the chain passed over is due, else only
     * the resume pass. Coalesces multiple batches into one pass.
     */
    function queueScan() {
        if (scanScheduled) return;
        scanScheduled = true;
        scheduleIdle(() => {
            scanScheduled = false;
            if (walkOwed || passedOverDue()) runScan(true);
            else resumeOnly();
        });
    }

    /**
     * Whether a card image the chain passed over would now be scanned: back
     * in view (no longer je-hidden) or named (an item id arrived on its
     * card). Ones gone from the page or scanned since are forgotten (a card
     * put back on the page is added, which owes a walk).
     * @returns {boolean}
     */
    function passedOverDue() {
        for (const el of passedOver) {
            if (!el.isConnected || processedCards.has(el)) {
                passedOver.delete(el);
                continue;
            }
            if (isHiddenCard(el)) continue;
            if (awaitingIdentity.has(el) && !getItemId(el)) continue;
            return true;
        }
        return false;
    }

    /**
     * Whether a card image is in a card or list row hidden by Hidden Content.
     * @param {HTMLElement} el - Card image or list row image.
     * @returns {boolean}
     */
    function isHiddenCard(el) {
        const card = el.closest('.card');
        if (card && card.classList.contains('je-hidden')) return true;
        const listItem = el.closest('.listItem');
        return !!(listItem && listItem.classList.contains('je-hidden'));
    }

    /**
     * Whether a mutation record only added JE's own tag nodes: every added
     * node is a tag host or caption strip, or the record is inside one.
     * @param {MutationRecord} record
     * @returns {boolean}
     */
    function addsOnlyOwnTagNodes(record) {
        for (const node of record.addedNodes) {
            if (node.nodeType !== 1 || !(/** @type {Element} */ (node)).matches(OWN_TAG_NODES)) {
                const target = /** @type {Element} */ (record.target);
                return target.nodeType === 1 && !!target.closest(OWN_TAG_NODES);
            }
        }
        return true;
    }

    /**
     * Add the elements a batch added, other than JE's own tag nodes, to
     * `into` (nothing but an element holds a card).
     * @param {MutationRecord[]} records
     * @param {Node[]} into
     * @returns {boolean} False when they did not fit under ADDED_ROOTS_MAX (`into` is then incomplete).
     */
    function collectAddedRoots(records, into) {
        for (const record of records) {
            if (record.addedNodes.length === 0 || addsOnlyOwnTagNodes(record)) continue;
            for (const node of record.addedNodes) {
                if (node.nodeType !== 1) continue;
                if (into.length >= ADDED_ROOTS_MAX) return false;
                into.push(node);
            }
        }
        return true;
    }

    /**
     * Take what the coming resume pass resumes: null for every scanned card
     * on the page, else the roots added since the last pass. Every card is
     * resumed when the pass is not the body subscriber's, when too much was
     * added, without the card identity observer (a card rewritten in place
     * for another item is then only found by resuming it), and when the
     * layout controller has a card to take up again that came back on the
     * page (core/tag-layout.js resumeDue). Otherwise resuming is only needed
     * for a card that came back showing another item, which came back in
     * something added: the batches heard so far, and the ones the body
     * observer holds for its next flush.
     * @param {boolean} gated - The pass comes from the body subscriber.
     * @returns {Node[]|null}
     */
    function takeResumeRoots(gated) {
        const roots = addedRoots;
        const all = !gated || resumeAllOwed || addedRootsOverflow;
        addedRoots = [];
        addedRootsOverflow = false;
        resumeAllOwed = false;
        if (all || !identityObserver || JE.core.tagLayout?.resumeDue?.() !== false) return null;
        const pending = JE.core.dom?.pendingMutations?.();
        if (pending?.length && !collectAddedRoots(pending, roots)) return null;
        return roots;
    }

    /**
     * Resume the scanned card images in the given added roots (see runScan).
     * @param {Node[]} roots
     */
    function resumeIn(roots) {
        const layout = JE.core.tagLayout;
        if (!layout?.resumePresentation) return;
        for (const root of roots) {
            if (root.nodeType !== 1 || !root.isConnected) continue;
            const el = /** @type {HTMLElement} */ (root);
            if (el.matches(CARD_IMAGE_SELECTOR) && processedCards.has(el)) layout.resumePresentation(el.closest('.cardScalable') || el);
            for (const image of el.querySelectorAll(CARD_IMAGE_SELECTOR)) {
                if (processedCards.has(image)) layout.resumePresentation(image.closest('.cardScalable') || image);
            }
        }
    }

    /**
     * The idle pass after a batch of JE's own tag nodes, with no walk owed and
     * no passed-over card due: only the resume pass a scan starts with (every
     * scanned card when the layout controller has one to take up again).
     */
    function resumeOnly() {
        if (isInvalidating || !hasAnyEnabledRenderer() || typeof ApiClient === 'undefined') return;
        const roots = takeResumeRoots(true);
        if (roots) {
            resumeIn(roots);
            return;
        }
        const layout = JE.core.tagLayout;
        if (!layout?.resumePresentation) return;
        for (const el of document.querySelectorAll(CARD_IMAGE_SELECTOR)) {
            if (processedCards.has(el)) layout.resumePresentation(el.closest('.cardScalable') || el);
        }
    }

    /**
     * Fold a measured per-card render cost into the running estimate that
     * sizes the next slice.
     * @param {number} elapsedMs
     * @param {number} cards
     */
    function recordRenderCost(elapsedMs, cards) {
        if (cards <= 0) return;
        msPerCard = msPerCard * 0.5 + (elapsedMs / cards) * 0.5;
    }

    // ── Tag look facts ─────────────────────────────────────────────────
    //
    // What item data said about an item that tag look rules and locks match
    // on (type, series, library, genres, official rating; see factsFrom in
    // core/tag-look.js), remembered from every /tag-data answer. A card
    // rendered later from the renderers' local caches alone (no fetch) is
    // matched on these, so library/genre/age rules apply to it and a season
    // or episode inherits its series' lock. Kept in memory, and in
    // localStorage alongside the renderers' caches when those persist (same
    // server:user owner rule and admin clear). A card with nothing
    // remembered is fetched when a rule or lock needs its data.

    const LOOK_FACTS_KEY = 'JE_tagLookFacts';
    const LOOK_FACTS_MAX = 3000;
    const LOOK_FACT_FIELDS = ['Type', 'SeriesId', 'LibraryId', 'Genres', 'OfficialRating'];
    /** @type {Map<string, object>|null} itemId → { Type, SeriesId, LibraryId, Genres, OfficialRating, at }; null = not loaded */
    let lookFacts = null;
    let lookFactsSaveRegistered = false;

    /** @returns {boolean} The renderers' local caches persist, so the facts do too. */
    function lookFactsPersist() {
        return JE.pluginConfig?.TagCacheServerMode === false || JE.pluginConfig?.EnableTagsLocalStorageFallback === true;
    }

    /** @returns {Map<string, object>} The remembered facts, loaded on first use. */
    function lookFactsMap() {
        if (lookFacts) return lookFacts;
        lookFacts = new Map();
        if (!lookFactsPersist()) return lookFacts;
        try {
            const ownerKey = `${LOOK_FACTS_KEY}:identity-owner`;
            const userId = JE.session?.getUserId?.()
                || (typeof ApiClient !== 'undefined' ? ApiClient.getCurrentUserId?.() : null) || '';
            const owner = `${JE.session?.getServerId?.() || ''}:${userId}`;
            if (localStorage.getItem(ownerKey) !== owner) {
                localStorage.removeItem(LOOK_FACTS_KEY);
                localStorage.setItem(ownerKey, owner);
                return lookFacts;
            }
            const stored = JSON.parse(localStorage.getItem(LOOK_FACTS_KEY) || '{}');
            const clearedAt = JE.pluginConfig?.ClearLocalStorageTimestamp || 0;
            if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
                for (const [id, facts] of Object.entries(stored)) {
                    if (facts && typeof facts === 'object' && Number(facts.at) > clearedAt) lookFacts.set(id, facts);
                }
                // Admin clears must erase the stored payload now, even when
                // every renderer hits its cache and no later save is scheduled.
                if (lookFacts.size !== Object.keys(stored).length) saveLookFacts();
            }
        } catch (err) {
            console.warn(`${logPrefix} Ignoring unreadable tag look facts`, err);
        }
        return lookFacts;
    }

    /** Write the remembered facts (registered with JE._cacheManager). */
    function saveLookFacts() {
        if (!lookFacts || !lookFactsPersist()) return;
        try {
            localStorage.setItem(LOOK_FACTS_KEY, JSON.stringify(Object.fromEntries(lookFacts)));
        } catch (err) {
            console.warn(`${logPrefix} Failed to save tag look facts`, err);
        }
    }

    /**
     * Remember what an item's data says for tag looks (newest last; past
     * LOOK_FACTS_MAX the oldest go).
     * @param {string} itemId - Normalised item id.
     * @param {object} item - /tag-data or /Items item.
     * @param {'tag-data'|'item'} [source] - Whether library membership was resolved.
     */
    function rememberLookFacts(itemId, item, source = 'tag-data') {
        if (!itemId || !item) return;
        /** @type {Object<string, *>} */
        const facts = { at: Date.now(), source };
        for (const field of LOOK_FACT_FIELDS) {
            if (item[field] !== undefined && item[field] !== null) facts[field] = item[field];
        }
        const map = lookFactsMap();
        map.delete(itemId);
        map.set(itemId, facts);
        while (map.size > LOOK_FACTS_MAX) map.delete(map.keys().next().value);
        if (!lookFactsPersist() || !JE._cacheManager) return;
        if (!lookFactsSaveRegistered) {
            JE._cacheManager.register(saveLookFacts);
            lookFactsSaveRegistered = true;
        }
        JE._cacheManager.markDirty();
    }

    /**
     * Whether remembered data came from the enriched endpoint. Older facts
     * without provenance are complete only when they include a library id.
     * @param {object|undefined} facts
     * @returns {boolean}
     */
    function enrichedLookFacts(facts) {
        return !!facts && (facts.source === 'tag-data' || (facts.source == null && /^[a-f0-9]{32}$/i.test(facts.LibraryId || '')));
    }

    /** @returns {boolean} An enabled rule needs enriched library membership. */
    function needsLibraryFacts() {
        return !!JE.core.tagLook?.read().rules.some((rule) => rule.enabled && rule.when.some((cond) => cond.field === 'library'));
    }

    /**
     * An item's data for tag look rules and locks, the way its cards are
     * matched: its server tag-cache entry, else the remembered facts, else
     * fetched from /tag-data (and remembered).
     * @param {string} itemId - Normalised item id.
     * @returns {Promise<object|null>} Null when the server has no such item.
     */
    async function itemLookFacts(itemId) {
        const serverEntry = serverCache?.get(itemId);
        if (serverEntry) return serverEntry;
        const known = lookFactsMap().get(itemId);
        if (enrichedLookFacts(known)) return known;
        const userId = ApiClient.getCurrentUserId();
        const epoch = JE.session?.getEpoch?.();
        const response = await ApiClient.ajax({
            type: 'POST',
            // With the episode and collection-member dates: the Status renderer draws (and keeps) this answer.
            url: ApiClient.getUrl(`/JellyfinEnhanced/tag-data/${userId}`, { latestEpisode: true }),
            data: JSON.stringify([itemId]),
            contentType: 'application/json',
            dataType: 'json'
        });
        if (userId !== ApiClient.getCurrentUserId() || epoch !== JE.session?.getEpoch?.()) return null;
        const item = (response?.Items || []).find((i) => String(i?.Id ?? '').replace(/-/g, '').toLowerCase() === itemId) || null;
        if (item) rememberLookFacts(itemId, item);
        return item;
    }

    /**
     * Render one classified card from its server entry, or from the local
     * caches with a batch-fetch fallback. The host is collected for one
     * corner-stacking pass over the whole slice instead of a layout per card.
     * @param {{el: HTMLElement, itemId: string, itemType: string|null, reuse: number}} card
     * @param {object|undefined} serverEntry
     * @param {HTMLElement[]} hosts
     * @returns {boolean} Whether there was anything to draw it from (the server entry, or a local cache).
     */
    function renderCard(card, serverEntry, hosts) {
        const { el, itemId, itemType } = card;
        const renderTarget = resolveRenderTarget(el);
        const layout = JE.core.tagLayout;
        // Tag look rules match on the item data (library, genres, age
        // rating, series): the server entry, else what an earlier fetch
        // said. Without either, a card a rule or lock could restyle waits
        // for the batch fetch below before showing its tags.
        const cardId = layout?.cardIdentity?.(renderTarget) ?? '';
        const remembered = lookFactsMap().get(itemId);
        const known = serverEntry || (!needsLibraryFacts() || enrichedLookFacts(remembered) ? remembered : null);
        let awaiting = false;
        if (known) layout?.setCardContext?.(renderTarget, known, itemId, cardId);
        else awaiting = layout?.awaitCardContext?.(renderTarget, cardId, itemType);
        // Caption layout: reserve the strip below the image now, before the
        // tag data (possibly a batch fetch away) arrives.
        JE.core.tagLayout?.prepareCard(renderTarget);

        // Server cache first (all tag data pre-computed in one object)
        if (serverEntry) {
            for (const [, renderer] of renderers) {
                if (!renderer.isEnabled()) continue;
                if (renderer.renderFromServerCache) {
                    try { renderer.renderFromServerCache(renderTarget, serverEntry, itemId); } catch {}
                }
            }
            hosts.push(renderTarget);
            return true; // Fully rendered from server cache, skip queue
        }

        // Fall back to localStorage/hot cache, then batch fetch for misses
        let allCacheHits = true;
        let anyCacheHit = false;
        for (const [, renderer] of renderers) {
            if (!renderer.isEnabled()) continue;
            if (renderer.renderFromCache) {
                if (renderer.renderFromCache(renderTarget, itemId)) anyCacheHit = true;
                else allCacheHits = false;
            } else {
                allCacheHits = false;
            }
        }
        hosts.push(renderTarget);

        if (!allCacheHits || awaiting) {
            requestQueue.push({ el, renderTarget, itemId, itemType, cardId, awaiting, reuse: card.reuse });
        }
        return anyCacheHit;
    }

    // ── Viewport tiers ─────────────────────────────────────────────────
    //
    // A scan draws the cards on screen first, then those a swipe or a scroll
    // away, then the rest. In document order a Home row's offscreen cards
    // came before every card of the rows below it, so the visible cards of
    // the second and third rows waited for all of them, slice after slice
    // on a slow device. Within a tier the cards keep document order, and
    // cards above the screen are drawn with the visible ones, ahead of them,
    // as they always were: a caption strip reserved on one makes it taller,
    // and drawn later it would push the visible cards down after they were
    // drawn. (A row on screen can still grow after the rows below it are
    // drawn when only its cards off the side reserve a strip, which "Where to
    // show" can make so; it moves them no further than in document order.)
    // A card is on screen when it is inside the screen and inside the
    // scrolling row that holds it, which clips the cards scrolled out of it.
    // Only the order changes: which cards are drawn, and everything checked
    // before one is, stays as it was.

    /**
     * This many cards or fewer are left in document order, and no box is read for them: a slice takes at least
     * this many (CHUNK_MIN_CARDS), so they are drawn in one slice whatever their order. The same holds for the
     * last cards of a longer scan, which are not read again either.
     */
    const TIER_MIN_CARDS = CHUNK_MIN_CARDS;
    /**
     * More cards than this are left in document order too, and no box is read for them: every remaining
     * card's box is read again each TIER_TTL_MS, which for thousands of cards takes several slices' budget
     * on a slow device. Pages that big are library grids and lists (paging off), whose document order
     * already runs top to bottom; a Home page holds far fewer.
     */
    const TIER_MAX_CARDS = 500;
    /** Tiers are read again once they are this old (ms): the page may have scrolled, or a row been swiped, since. */
    const TIER_TTL_MS = 250;
    /** The tier of a card image that is not laid out (display: none: a cached view, an inactive tab) or cannot be measured: after every other. */
    const TIER_UNSEEN = 3;
    /** Sort key of a card: its tier times this, plus its place in document order (a page holds far fewer cards). */
    const TIER_STRIDE = 1e7;
    /** @type {WeakMap<Element, number>} card image → its tier, as read since tiersReadAt (shared by every scan: it holds no item or user) */
    let cardTiers = new WeakMap();
    let tiersReadAt = -Infinity;
    /**
     * jellyfin-web's scrolling rows (Home sections, a details page's rows, in both layouts): each clips the cards
     * in it to its own box, natively scrolled or slid by a transform.
     */
    const TIER_ROW_SELECTOR = '.emby-scroller';

    /**
     * Where a card image lies against the screen.
     * @param {Element} el
     * @param {number} vw - The viewport's width (CSS px).
     * @param {number} vh - The viewport's height (CSS px).
     * @param {Map<Element, DOMRect|null>} rows - The boxes of the rows read so far in this pass (see besideRow).
     * @returns {number} 0 on screen or above it, 1 within one screen more (either side, or below), 2 further, TIER_UNSEEN not laid out.
     */
    function viewportTier(el, vw, vh, rows) {
        let r;
        try { r = el.getBoundingClientRect(); } catch { return TIER_UNSEEN; }
        if (!r || (r.width === 0 && r.height === 0)) return TIER_UNSEEN;
        if (r.bottom <= 0) return 0;
        if (r.top < vh && r.right > 0 && r.left < vw && !besideRow(el, r, rows)) return 0;
        if (r.top < 2 * vh && r.right > -vw && r.left < 2 * vw) return 1;
        return 2;
    }

    /**
     * Whether a card image lies wholly to one side of the scrolling row that
     * holds it, which clips it away. A row narrower than the screen (a
     * details page's rows start at the page's left padding; a theme can
     * inset any row) leaves room on the screen for cards scrolled out of it:
     * such a card is a swipe away, not on screen.
     * @param {Element} el - A card image inside the screen.
     * @param {{left: number, right: number}} r - Its box.
     * @param {Map<Element, DOMRect|null>} rows - Row boxes read so far in this pass; one read per row.
     * @returns {boolean}
     */
    function besideRow(el, r, rows) {
        const row = el.closest(TIER_ROW_SELECTOR);
        if (!row) return false;
        let box = rows.get(row);
        if (box === undefined) {
            try { box = row.getBoundingClientRect(); } catch { box = null; }
            rows.set(row, box || null);
        }
        if (!box || (box.width === 0 && box.height === 0)) return false;
        return r.right <= box.left || r.left >= box.right;
    }

    /**
     * Put the cards a scan has still to take in drawing order: by tier, and
     * by place in document order within a tier (never by the order they are
     * in now, which an earlier sort made). Boxes are read all in one go,
     * before the slice writes anything; those read less than TIER_TTL_MS ago
     * (by this scan or an earlier one) are not read again. TIER_MIN_CARDS or
     * fewer left go in one slice, and are left as they are.
     * @param {Element[]} cards - The scan's card images; reordered in place from `from` on.
     * @param {number} from - The first one the scan has not taken yet.
     * @param {Map<Element, number>} position - Each one's place in document order.
     * @returns {number} The time it took (ms): the slice it starts counts it against its budget.
     */
    function orderByTier(cards, from, position) {
        if (cards.length - from <= TIER_MIN_CARDS) return 0;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        if (!(vw > 0 && vh > 0)) return 0;
        const now = performance.now();
        if (now - tiersReadAt >= TIER_TTL_MS) {
            cardTiers = new WeakMap();
            tiersReadAt = now;
        }
        /** @type {Array<[number, Element]>} */
        const keyed = [];
        /** @type {Map<Element, DOMRect|null>} */
        const rows = new Map();
        for (let i = from; i < cards.length; i++) {
            const el = cards[i];
            let tier = cardTiers.get(el);
            if (tier === undefined) {
                tier = viewportTier(el, vw, vh, rows);
                cardTiers.set(el, tier);
            }
            keyed.push([tier * TIER_STRIDE + /** @type {number} */ (position.get(el)), el]);
        }
        keyed.sort((a, b) => a[0] - b[0]);
        for (let i = 0; i < keyed.length; i++) cards[from + i] = keyed[i][1];
        return performance.now() - now;
    }

    /**
     * Scan all unprocessed cards. Uses chunked processing to avoid jank:
     * each idle slice classifies a chunk of cards (cheap DOM reads), looks up
     * their server entries (synchronously from memory, or from the stored copy)
     * and renders them, then yields. The cards are taken in viewport-tier
     * order (orderByTier, when there are more than TIER_MIN_CARDS and at most
     * TIER_MAX_CARDS): those on screen first, each tier in document order,
     * read again as the scan goes on. A generation counter ensures stale chunk
     * chains from previous scans are cancelled when a new scan starts (e.g.,
     * rapid page changes); a chain cancelled while waiting for the stored copy
     * releases its cards so the newer scan picks them up.
     *
     * Before that, scanned cards are resumed (core/tag-layout.js
     * resumePresentation): every one of them, or with `gated` only those
     * takeResumeRoots names.
     * @param {boolean} [gated=false] - Called for the body subscriber's batches (queueScan).
     */
    let isInvalidating = false;
    function runScan(gated = false) {
        // While a server-cache invalidation is in flight (after a Spoiler Guard
        // toggle), suppress concurrent scans so cards aren't processed against a
        // half-loaded cache and marked done before the fresh data arrives.
        // A scan that cannot run now is owed in full by the next one, whatever
        // starts it (a batch of JE's own tag nodes included), as it always was.
        if (isInvalidating || !hasAnyEnabledRenderer() || typeof ApiClient === 'undefined') {
            walkOwed = true;
            resumeAllOwed = true;
            return;
        }

        const roots = takeResumeRoots(gated);
        walkOwed = false;
        passedOver = new Set();
        const elements = document.querySelectorAll(CARD_IMAGE_SELECTOR);
        const unprocessed = [];
        for (const el of elements) {
            if (!processedCards.has(el)) unprocessed.push(el);
            else if (!roots) JE.core.tagLayout?.resumePresentation?.(el.closest('.cardScalable') || el);
        }
        if (roots) resumeIn(roots);
        if (unprocessed.length === 0) return;

        // Cancel any in-progress chunk chain from a previous scan
        const myGeneration = ++scanGeneration;
        let index = 0;

        // The cards on screen first (orderByTier). Their places in document
        // order break ties, now and whenever the tiers are read again.
        /** @type {Map<Element, number>|null} */
        const position = unprocessed.length > TIER_MIN_CARDS && unprocessed.length <= TIER_MAX_CARDS
            ? new Map(unprocessed.map((el, i) => [el, i])) : null;
        /** Time spent reading the tiers since the last slice began (ms): the next slice counts it against its budget. */
        let tierMs = position ? orderByTier(unprocessed, 0, position) : 0;

        /**
         * Run a step of this chain. A step that throws ends the chain: the
         * cards it had left are owed a walk, which the next batch of anything
         * added then starts (as every batch once did).
         * @param {Function} step
         */
        function guard(step) {
            try {
                step();
            } catch (err) {
                walkOwed = true;
                throw err;
            }
        }

        /**
         * Item ids of the cards this scan reaches next, for the stored copy's
         * read-ahead (see lookupServerEntries): up to READ_AHEAD_IDS from
         * where the scan stands, or null once a newer scan took over. It
         * leaves out the cards processChunk skips without a lookup (hidden,
         * skipped contexts, non-media types), but only reads: nothing is
         * marked or watched.
         * @returns {string[]|null}
         */
        function upcomingIds() {
            if (myGeneration !== scanGeneration) return null;
            const upcoming = [];
            for (let i = index; i < unprocessed.length && upcoming.length < READ_AHEAD_IDS; i++) {
                const el = unprocessed[i];
                if (processedCards.has(el) || !el.isConnected) continue;
                if (el.closest('.card')?.classList.contains('je-hidden')) continue;
                if (el.closest('.listItem')?.classList.contains('je-hidden')) continue;
                if (shouldSkipElement(el)) continue;
                const itemId = getItemId(el);
                if (!itemId) continue;
                const itemType = getItemType(el);
                if (itemType && !MEDIA_TYPES.has(itemType)) continue;
                upcoming.push(itemId);
            }
            return upcoming;
        }

        /** Continue with the next slice, or schedule the batch fetch once every card is done. */
        function continueScan() {
            if (index < unprocessed.length) {
                // More cards to process — yield and continue when browser is idle
                scheduleIdle(() => guard(processChunk));
            } else {
                // All cards processed — schedule batch fetch for cache misses
                scheduleFetch();
            }
        }

        /**
         * Render a classified chunk from the looked-up entries.
         * @param {Array<{el: HTMLElement, itemId: string, itemType: string|null, reuse: number}>} chunk
         * @param {Map<string, object>} entries
         */
        function renderChunk(chunk, entries) {
            const started = performance.now();
            const hosts = [];
            let drawn = 0;
            for (const card of chunk) {
                // Gone since classification (page changed): release it in case
                // it comes back, exactly like a card skipped before marking.
                if (!card.el.isConnected) {
                    processedCards.delete(card.el);
                    continue;
                }
                // Reused for another item while its entry was looked up: it was
                // released then, and the next scan renders the new item.
                if (!stillShows(card)) continue;
                if (renderCard(card, entries.get(card.itemId), hosts)) drawn++;
            }
            // One coalesced layout pass for the slice instead of one per card.
            JE.core.tagRenderer.applyCornerStacking(hosts);
            // What a card costs is learnt from the cards that were drawn. A slice with nothing to draw from
            // takes next to no time. While the server's tag data is still on its way (a first load) that
            // says nothing of what its cards will cost: counted, it made the cost look like nothing, and the
            // slice that then drew the page's cards took forty of them. With no data to wait for, cards
            // that draw nothing are all there is to do, and are gone through as fast as they go.
            if (drawn) recordRenderCost(performance.now() - started, drawn);
            else if (!loadInFlight) recordRenderCost(performance.now() - started, chunk.length);
            continueScan();
        }

        function processChunk() {
            // Abort if a newer scan has started
            if (myGeneration !== scanGeneration) return;
            // The page may have moved since the tiers were read (a scroll, a swipe, a D-pad move):
            // read the rest again before this slice writes anything. Reading them comes out of its budget,
            // in whole cards: a read that took less than a card costs leaves the slice as it was.
            if (position && performance.now() - tiersReadAt >= TIER_TTL_MS) tierMs += orderByTier(unprocessed, index, position);
            const perCard = Math.max(msPerCard, 0.05);
            const forReading = Math.floor(tierMs / perCard);
            tierMs = 0;

            const limit = Math.max(CHUNK_MIN_CARDS, Math.min(CHUNK_MAX_CARDS, Math.floor(CHUNK_BUDGET_MS / perCard) - forReading));
            const chunk = [];
            const ids = [];

            for (; index < unprocessed.length && chunk.length < limit; index++) {
                const el = unprocessed[index];
                if (processedCards.has(el)) continue;
                // Skip elements no longer in the DOM (page changed)
                if (!el.isConnected) continue;

                if (isHiddenCard(el)) {
                    passedOver.add(el);
                    continue;
                }

                // Skip contexts that should never have tags
                if (shouldSkipElement(el)) {
                    markProcessed(el);
                    continue;
                }

                const itemId = getItemId(el);
                if (!itemId) {
                    // Its artwork arriving brings the scan back to it (releaseReusedCards), an item id
                    // arriving on its card the next batch of anything added (passedOverDue).
                    awaitingIdentity.add(el);
                    watchArtwork(el);
                    passedOver.add(el);
                    continue;
                }

                const itemType = getItemType(el);
                if (itemType && !MEDIA_TYPES.has(itemType)) {
                    markProcessed(el);
                    continue;
                }

                markProcessed(el);
                chunk.push({ el, itemId, itemType, reuse: cardReuse.get(el) || 0 });
                ids.push(itemId);
            }

            if (chunk.length === 0) {
                continueScan();
                return;
            }

            const lookup = lookupServerEntries(ids, upcomingIds);
            if (lookup instanceof Map) {
                renderChunk(chunk, lookup);
                return;
            }
            lookup.then((entries) => guard(() => {
                if (myGeneration !== scanGeneration) {
                    // Superseded while waiting: release the cards and scan again.
                    // The newer scan took its snapshot while these were still
                    // marked processed, so it won't pick them up by itself.
                    // Cards since invalidated by reuse or metadata have a new owner.
                    for (const card of chunk) if (stillShows(card)) processedCards.delete(card.el);
                    scheduleScan();
                    return;
                }
                renderChunk(chunk, entries);
            }));
        }

        guard(processChunk);
    }

    /**
     * Resolves the element tags should render into for a given card: a
     * `.je-tag-host` div inserted before the card's hover-overlay container
     * (so Jellyfin's own overlay naturally covers tags in DOM order), falling
     * back to `.cardScalable` or the card element itself when no overlay
     * container exists. Never render into `.cardImageContainer` directly —
     * it triggers Jellyfin's lazy-load to reset opacity:0, breaking the image.
     * Cheap (a couple of DOM queries) and idempotent, so it's safe to call
     * again later to re-resolve a card whose subtree Jellyfin rebuilt.
     * @param {HTMLElement} el - Card image container element.
     * @returns {HTMLElement} The element to render tags into.
     */
    function resolveRenderTarget(el) {
        const scalable = el.closest('.cardScalable');
        if (!scalable) return el;
        const overlay = scalable.querySelector('.cardOverlayContainer');
        if (!overlay) return scalable;
        let tagHost = scalable.querySelector('.je-tag-host');
        if (!tagHost) {
            tagHost = document.createElement('div');
            tagHost.className = 'je-tag-host';
            scalable.insertBefore(tagHost, overlay);
        }
        return tagHost;
    }

    /**
     * Whether a scanned or queued card still belongs to the item and metadata
     * it was scanned for (neither reuse nor a cache refresh invalidated it).
     * @param {{el: HTMLElement, reuse: number}} card
     * @returns {boolean}
     */
    function stillShows(card) {
        return (cardReuse.get(card.el) || 0) === card.reuse;
    }

    /** Card images whose item id lives on an ancestor's data-id / data-itemid. */
    const CARD_IMAGE_SELECTOR = '.cardImageContainer, div.listItemImage';

    /** How the identity observer watches one scanned card image: its artwork (the inline style), with the old value. */
    const ARTWORK_WATCH = { attributes: true, attributeFilter: ['style'], attributeOldValue: true };
    /** @type {MutationObserver|null} The page's card identity observer (see releaseReusedCards). */
    let identityObserver = null;
    /** @type {WeakSet<HTMLElement>} Card images the identity observer watches the artwork of. */
    let artworkWatched = new WeakSet();
    /**
     * Card images a scan passed over because nothing named their item yet: no
     * item id on the card and no artwork to read one from. Their artwork is
     * watched so the scan runs again when it arrives (see releaseReusedCards).
     * @type {WeakSet<HTMLElement>}
     */
    let awaitingIdentity = new WeakSet();

    /**
     * Watch a scanned card image's artwork for a reuse in place. Only scanned
     * images are watched, each on its own: a page-wide watch of `style` also
     * heard every other inline style write on the page, such as a scroller
     * moving its row on each wheel event and each animation frame.
     * @param {HTMLElement} el - Card image or list row image.
     */
    function watchArtwork(el) {
        if (!identityObserver || artworkWatched.has(el)) return;
        artworkWatched.add(el);
        identityObserver.observe(el, ARTWORK_WATCH);
    }

    /**
     * Mark a card image scanned (see runScan) and watch its artwork.
     * @param {HTMLElement} el - Card image or list row image.
     */
    function markProcessed(el) {
        processedCards.add(el);
        watchArtwork(el);
    }

    /**
     * The item id in an image URL (".../Items/<id>/Images/..."), or ''.
     * @param {string|null} text - A style attribute or background-image value.
     * @returns {string}
     */
    function imageItemId(text) {
        const match = text ? /Items\/([a-f0-9]{32})\//i.exec(text) : null;
        return match ? match[1].toLowerCase() : '';
    }

    /**
     * Whether an attribute record says a card now shows another item: its
     * data-id / data-itemid changed, or the artwork of a card image or list
     * row image (a list row can be reused with only its artwork rewritten)
     * moved from one item's image to another's. The artwork's first load
     * (from no image) is not a change: the scan may have read the id from
     * data-id before it, and the artwork can name the series of an episode
     * card.
     * @param {MutationRecord} record
     * @returns {boolean}
     */
    function isIdentityChange(record) {
        const target = /** @type {HTMLElement} */ (record.target);
        if (target.nodeType !== 1 || !record.attributeName) return false;
        if (record.attributeName === 'style') {
            if (!target.matches(CARD_IMAGE_SELECTOR)) return false;
            const before = imageItemId(record.oldValue);
            const after = imageItemId(target.getAttribute('style'));
            return !!before && !!after && before !== after;
        }
        const norm = (value) => (value || '').replace(/-/g, '').toLowerCase();
        return norm(target.getAttribute(record.attributeName)) !== norm(record.oldValue);
    }

    /**
     * A virtualised list reuses a card for another item by rewriting it in
     * place: no node is added, so the body subscriber never hears of it and
     * the card stays processed with the previous item's tags. Release every
     * scanned card under a changed identity (its layout controller, slots,
     * caption outlet and review key go with it, and lookups still in flight
     * for it are dropped by stillShows), then scan again so the new item
     * renders. The records are data-id / data-itemid changes anywhere on the
     * page and artwork changes of the scanned card images (watchArtwork). A
     * card image scanned before anything named its item (awaitingIdentity) is
     * scanned again when its artwork arrives.
     * @param {MutationRecord[]} mutations - Attribute records with old values.
     */
    function releaseReusedCards(mutations) {
        let released = false;
        for (const record of mutations) {
            const target = /** @type {HTMLElement} */ (record.target);
            // A card image scanned before anything named its item: its first artwork may (to
            // isIdentityChange a first load is no change, rightly so for a card that had an id).
            if (record.attributeName === 'style' && awaitingIdentity.has(target) && getItemId(target)) {
                awaitingIdentity.delete(target);
                released = true;
                continue;
            }
            if (!isIdentityChange(record)) continue;
            const images = target.matches(CARD_IMAGE_SELECTOR)
                ? [target]
                : Array.from(target.querySelectorAll(CARD_IMAGE_SELECTOR));
            for (const el of images) {
                const owner = /** @type {HTMLElement} */ (el.closest('.cardScalable') || el);
                const hasHost = Array.from(owner.children).some((c) => c.classList.contains('je-tag-host'));
                if (!processedCards.has(el) && !hasHost) continue;
                processedCards.delete(el);
                cardReuse.set(el, (cardReuse.get(el) || 0) + 1);
                JE.core.tagLayout?.clearCard(owner);
                released = true;
            }
        }
        if (released) scheduleScan();
    }

    /**
     * Whether a delta entry differs from the one memory holds. For a user under
     * Spoiler Guard every guarded entry rides along with each delta, mostly
     * unchanged; their cards must not be torn down and redrawn every time.
     * An entry memory does not hold (a restored copy not yet read) counts as changed.
     * A held entry read from a copy stored from a full-form response, against the
     * lean form the delta brings with the same LastUpdated, is compared in the lean
     * form: that difference is one of form only, and nothing drawn reads it.
     * @param {object|undefined} held - The entry in memory before the delta.
     * @param {object} entry - The entry the delta brought.
     * @returns {boolean}
     */
    function entryChanged(held, entry) {
        if (!held) return true;
        // Every update carries a new stamp: only a copy that already holds this version compares the rest,
        // field by field (an entry made from a facet patch keeps its fields in another order), in the lean
        // form (a stored full-form copy and a lean answer of the same version are the same entry).
        if (held.LastUpdated !== entry.LastUpdated) return true;
        try {
            if (JSON.stringify(held) === JSON.stringify(entry)) return false;
            const a = leanWireForm(held);
            const b = leanWireForm(entry);
            const keys = Object.keys(a);
            if (keys.length !== Object.keys(b).length) return true;
            return keys.some(key => !Object.prototype.hasOwnProperty.call(b, key) || JSON.stringify(a[key]) !== JSON.stringify(b[key]));
        } catch { return true; }
    }

    /**
     * An entry as GET tag-cache with lean=true writes it (Services/TagCacheLeanWire.cs):
     * no subtitle streams (the subtitle chips read SubtitleLanguages), and inside a
     * stream no IsHearingImpaired, IsInterlaced only when true, Language only on audio
     * and CodecTag only on video. Key order is kept, so equal entries stringify equally.
     * @param {object} entry - A server tag-cache entry, full or lean.
     * @returns {object} The entry itself when it has no streams, else a lean copy.
     */
    function leanWireForm(entry) {
        const streams = entry?.StreamData?.Streams;
        if (!Array.isArray(streams)) return entry;
        const leanStream = (stream) => {
            if (!stream || typeof stream !== 'object') return stream;
            const lean = {};
            for (const key of Object.keys(stream)) {
                if (key === 'IsHearingImpaired'
                    || (key === 'IsInterlaced' && stream[key] !== true)
                    || (key === 'Language' && stream.Type !== 'Audio')
                    || (key === 'CodecTag' && stream.Type !== 'Video')) continue;
                lean[key] = stream[key];
            }
            return lean;
        };
        return { ...entry, StreamData: { ...entry.StreamData, Streams: streams.filter(stream => stream?.Type !== 'Subtitle').map(leanStream) } };
    }

    /**
     * Metadata updates invalidate both cached facts and the cards already drawn
     * from them. Releasing only affected cards keeps unrelated overlays intact;
     * advancing their reuse stamp also rejects an older batch still in flight.
     * A card whose item left the cache is released like an updated one: the
     * batch lookup, which enforces access, draws whatever the server still has
     * for it (an item in a library excluded from the tag cache keeps its tags).
     * @param {string[]|null} [updatedIds] - null means the server cache was replaced.
     * @param {string[]} [hiddenIds] - Items the user can no longer see: cleared, never looked up.
     */
    function refreshVisibleCards(updatedIds = null, hiddenIds = []) {
        const changed = updatedIds ? new Set(updatedIds) : null;
        const hidden = new Set(hiddenIds);
        let released = false;
        for (const el of document.querySelectorAll(CARD_IMAGE_SELECTOR)) {
            const itemId = getItemId(el);
            if (!itemId || (changed && !changed.has(itemId))) continue;
            cardReuse.set(el, (cardReuse.get(el) || 0) + 1);
            JE.core.tagLayout?.clearCard(el.closest('.cardScalable') || el);
            if (hidden.has(itemId)) markProcessed(el);
            else {
                processedCards.delete(el);
                released = true;
            }
        }
        if (released) scheduleScan();
    }

    /**
     * Extract the Jellyfin item ID from a card element.
     * @param {HTMLElement} el - Card image container element.
     * @returns {string|null} The item ID or null if not found.
     */
    function getItemId(el) {
        // The card identifies the item; an episode can borrow a season or
        // series poster. Keep that identity stable as lazy artwork loads.
        const parent = el.closest('[data-id]') || el.closest('[data-itemid]');
        const attrId = parent?.getAttribute('data-id') || parent?.getAttribute('data-itemid');
        const itemId = attrId ? attrId.replace(/-/g, '').toLowerCase() : null;
        if (itemId && /^[a-f0-9]{32}$/.test(itemId)) return itemId;
        // Cards without a valid item attribute can still identify their artwork.
        return imageItemId(el.style?.backgroundImage) || itemId;
    }

    /**
     * Extract the item type from a card element's data-type attribute.
     * @param {HTMLElement} el - Card image container element.
     * @returns {string|null} The item type or null if not found.
     */
    function getItemType(el) {
        const parent = el.closest('[data-type]');
        return parent?.getAttribute('data-type') || null;
    }

    // ── Queue Processing ───────────────────────────────────────────────

    const SERVER_BATCH_LIMIT = 200;

    /**
     * Debounce a drain of the request queue. No-op while a drain is running:
     * that drain picks the queued cards up itself, or, when it was cancelled
     * by a generation bump, schedules the next one as it exits.
     * @returns {void}
     */
    function scheduleFetch() {
        if (requestQueue.length === 0 || isProcessing) return;
        if (fetchTimer) clearTimeout(fetchTimer);
        fetchTimer = setTimeout(() => {
            fetchTimer = null;
            processQueue();
        }, FETCH_DEBOUNCE_MS);
    }

    /**
     * Put queued cards in document order. The sort is stable: cards no longer
     * on the page keep their order, after the others (the drain drops them).
     * @param {Array<{el: HTMLElement}>} queue - Reordered in place.
     * @returns {void}
     */
    function inDocumentOrder(queue) {
        /** @type {Map<Element, number>} */
        const rank = new Map();
        for (const el of document.querySelectorAll(CARD_IMAGE_SELECTOR)) rank.set(el, rank.size);
        const gone = rank.size;
        queue.sort((a, b) => (rank.get(a.el) ?? gone) - (rank.get(b.el) ?? gone));
    }

    /**
     * Drain the request queue in SERVER_BATCH_LIMIT-sized chunks.
     * @returns {Promise<void>}
     */
    async function processQueue() {
        if (isProcessing || requestQueue.length === 0) return;
        isProcessing = true;
        let cancel;
        const cancelled = new Promise(resolve => { cancel = resolve; });
        cancelBatchWait = cancel;

        try {
            const myGeneration = batchGeneration;

            // Chunk into batches of SERVER_BATCH_LIMIT to avoid 400 errors
            while (requestQueue.length > 0) {
                if (myGeneration !== batchGeneration) break; // navigation happened
                // More than one batch's worth is split in document order, the order the scan queued
                // cards in before it took the visible ones first: which cards share a batch decides
                // which series its response already carries, and so which parent-series lookups
                // follow (and what a card shows if one fails).
                if (requestQueue.length > SERVER_BATCH_LIMIT) inDocumentOrder(requestQueue);
                const batch = requestQueue.splice(0, SERVER_BATCH_LIMIT)
                    // Drop cards invalidated or removed from the DOM since they were queued (e.g. a
                    // page like search re-renders its whole result set on every
                    // keystroke, on the same generation). Skipping them here avoids
                    // fetching and rendering tag data nobody will ever see.
                    .filter((entry) => entry.el.isConnected && stillShows(entry));
                if (batch.length === 0) continue;
                activeBatch = batch;
                // The transport can finish in the background, but a retired
                // generation must not hold fresh guard/user work behind it.
                // processBatch checks its generation after every await and before writes.
                await Promise.race([processBatch(batch, myGeneration), cancelled]);
                if (myGeneration !== batchGeneration) break;
                activeBatch = [];
                // Cards still waiting for item data the batch didn't bring
                // (failed, or no such item) show their tags without it.
                for (const entry of batch) {
                    if (entry.awaiting) JE.core.tagLayout?.releaseCardContext?.(entry.renderTarget, entry.awaiting);
                }
            }
        } finally {
            if (cancelBatchWait === cancel) cancelBatchWait = null;
            activeBatch = [];
            isProcessing = false;
            // Cancelled by a generation bump (a reinitialize or navigation
            // while a batch was in flight): the scan that followed queued its
            // cache misses but could not start a drain while this one ran.
            scheduleFetch();
        }
    }

    /**
     * Fetch item data for a batch of cards and fan out to all enabled renderers.
     * @param {Array<{el: HTMLElement, renderTarget: HTMLElement, itemId: string, itemType: string, cardId: string, reuse: number}>} batch - Queued card entries.
     * @param {number} generation - Batch generation counter to detect stale navigations.
     * @returns {Promise<void>}
     */
    async function processBatch(batch, generation) {
        const userId = ApiClient.getCurrentUserId();
        if (!userId) return;
        const epoch = JE.session?.getEpoch?.();
        /** @returns {boolean} This batch still belongs to the active navigation and session. */
        const isCurrent = () => generation === batchGeneration
            && userId === ApiClient.getCurrentUserId() && epoch === JE.session?.getEpoch?.();

        // Use arrays per ID to handle duplicate items (same movie in multiple rows)
        const elMap = new Map();
        for (const b of batch) {
            if (!elMap.has(b.itemId)) elMap.set(b.itemId, []);
            elMap.get(b.itemId).push(b);
        }
        const ids = [...elMap.keys()];

        // Series/Season "latest episode added" costs the server a query per
        // container, so it is only asked for when an enabled renderer reads it.
        let needsLatestEpisode = false;
        for (const [, r] of renderers) {
            if (r.isEnabled() && r.needsLatestEpisode) { needsLatestEpisode = true; break; }
        }

        try {
            // Single API call for ALL cache-miss items via POST (no URL length limit)
            const response = await ApiClient.ajax({
                type: 'POST',
                url: ApiClient.getUrl(`/JellyfinEnhanced/tag-data/${userId}`, needsLatestEpisode ? { latestEpisode: true } : undefined),
                data: JSON.stringify(ids),
                contentType: 'application/json',
                dataType: 'json'
            });

            const items = response?.Items || [];

            // Abort if navigation happened while we were waiting for the API response
            if (!isCurrent()) return;
            if (needsLatestEpisode) items.forEach(item => rememberItemFacts(item));
            const stripRevision = typeof response?.StripRevision === 'string' ? response.StripRevision : null;
            tagStripRevision = stripRevision;

            // Build parent series lookup for rating fallback
            const parentSeriesNeeded = new Set();
            for (const item of items) {
                if ((item.Type === 'Season' || item.Type === 'Episode') && item.SeriesId &&
                    !item.CommunityRating && !item.CriticRating) {
                    parentSeriesNeeded.add(item.SeriesId);
                }
                // Genre also needs parent series for Season items
                if (item.Type === 'Season' && item.SeriesId) {
                    parentSeriesNeeded.add(item.SeriesId);
                }
            }

            // Batch-fetch any parent series items we need (these are likely already in the same response)
            const parentSeriesMap = new Map();
            for (const item of items) {
                parentSeriesMap.set(item.Id.toString().replace(/-/g, '').toLowerCase(), item);
            }
            // For parent series not in this batch, fetch individually
            for (const seriesId of parentSeriesNeeded) {
                const normalizedId = seriesId.toString().replace(/-/g, '').toLowerCase();
                if (!parentSeriesMap.has(normalizedId)) {
                    try {
                        const parent = await getParentSeries(userId, seriesId);
                        if (!isCurrent()) return;
                        if (parent) parentSeriesMap.set(normalizedId, parent);
                    } catch {}
                }
            }

            // Render each item as soon as its data is ready.
            // Items that DON'T need first-episode data (Movies, Episodes) render immediately.
            // Items that DO (Series, Season) render after their first-episode fetch completes.
            // This way a slow first-episode lookup doesn't block everything else.

            // Hosts rendered since the last corner-stacking pass: measured once
            // per yield chunk (below) rather than once per card.
            let pendingHosts = [];
            const stackPendingHosts = () => {
                if (pendingHosts.length === 0) return;
                JE.core.tagRenderer.applyCornerStacking(pendingHosts);
                pendingHosts = [];
            };

            const renderItem = (item, firstEpisode) => {
                // Re-check per render: first-episode/parent-series awaits can
                // span a navigation OR a user switch (clearProcessed bumps the
                // generation) — stale data must not be rendered or persisted.
                if (!isCurrent()) return;
                const itemId = item.Id.toString().replace(/-/g, '').toLowerCase();
                const batchEntries = elMap.get(itemId);
                if (!batchEntries || batchEntries.length === 0) return;
                if (!MEDIA_TYPES.has(item.Type)) return;
                rememberLookFacts(itemId, item);

                let parentSeries = null;
                let ratingParentSeries = null;
                if (item.SeriesId) {
                    const parentId = item.SeriesId.toString().replace(/-/g, '').toLowerCase();
                    parentSeries = parentSeriesMap.get(parentId) || null;
                    if ((item.Type === 'Season' || item.Type === 'Episode') &&
                        !item.CommunityRating && !item.CriticRating) {
                        ratingParentSeries = parentSeries;
                    }
                }

                // Render to ALL cards with this ID (same item can appear in multiple rows)
                for (const entry of batchEntries) {
                    let { el, renderTarget } = entry;
                    if (!stillShows(entry)) continue; // the card now shows another item
                    // The queued renderTarget can go stale between scan and render
                    // (Series/Season wait on a first-episode fetch first, giving
                    // Jellyfin time to rebuild the card's subtree). Re-resolve from
                    // the still-tracked card element rather than dropping the tag —
                    // resolveRenderTarget is a couple of cheap DOM queries, not a fetch.
                    if (!renderTarget.isConnected) {
                        if (!el.isConnected) continue; // card itself is gone
                        renderTarget = resolveRenderTarget(el);
                    }
                    const extras = { firstEpisode, parentSeries, ratingParentSeries, renderTarget, stripRevision };
                    // Dropped by the layout when the card shows another item by now.
                    if (JE.core.tagLayout?.setCardContext?.(renderTarget, item, itemId, entry.cardId) === false) continue;
                    for (const [name, renderer] of renderers) {
                        if (!renderer.isEnabled()) continue;
                        try {
                            renderer.render(renderTarget, item, extras);
                        } catch (err) {
                            console.warn(`${logPrefix} Renderer "${name}" failed for item ${itemId}:`, err);
                        }
                    }
                    pendingHosts.push(renderTarget);
                }
            };

            // Check if ANY enabled renderer actually needs first-episode data
            let anyNeedsFirstEp = false;
            for (const [, r] of renderers) {
                if (r.isEnabled() && r.needsFirstEpisode) { anyNeedsFirstEp = true; break; }
            }

            // Process all items: render immediately what we can, fetch first episodes in parallel.
            // Yield every RENDER_YIELD_CHUNK items so a large batch (e.g. a
            // broad search) can't block the main thread in one long synchronous stretch.
            const pendingFirstEps = [];
            let renderedSinceYield = 0;
            for (const item of items) {
                if (anyNeedsFirstEp && item.FirstEpisode?.NeedsStreamFetch) {
                    // Series/Season: fetch first episode in background, render when ready.
                    // These land one at a time, so their hosts are stacked in one
                    // batched frame rather than measured individually.
                    pendingFirstEps.push(
                        getFirstEpisode(userId, item.Id, item.FirstEpisode.Id)
                            .then(ep => renderItem(item, ep))
                            .catch(() => renderItem(item, null))
                            .then(() => {
                                for (const host of pendingHosts) JE.core.tagRenderer.scheduleCornerStacking(host);
                                pendingHosts = [];
                            })
                    );
                } else {
                    // Movies, Episodes, etc: render immediately (no extra fetch needed)
                    renderItem(item, item.FirstEpisode || null);
                    if (++renderedSinceYield >= RENDER_YIELD_CHUNK) {
                        renderedSinceYield = 0;
                        stackPendingHosts();
                        await idleYield();
                        if (!isCurrent()) return; // navigation or user switch while yielded
                    }
                }
            }
            stackPendingHosts();

            // Wait for all first-episode renders to complete before marking batch done
            if (pendingFirstEps.length > 0) {
                await Promise.all(pendingFirstEps);
            }
        } catch (err) {
            if (!isCurrent()) return;
            console.warn(`${logPrefix} Batch fetch failed, falling back to individual fetches:`, err);
            // Fallback: process items individually
            for (const queued of batch) {
                const { el, renderTarget: queuedRenderTarget, itemId, cardId } = queued;
                if (!isCurrent()) break; // navigation or user switch
                try {
                    const item = JE.helpers?.getItemCached
                        ? await JE.helpers.getItemCached(itemId, { userId })
                        : await ApiClient.getItem(userId, itemId);
                    if (!isCurrent()) return;
                    if (!item || !MEDIA_TYPES.has(item.Type)) continue;
                    rememberLookFacts(itemId, item, 'item');

                    const firstEpisode = (item.Type === 'Series' || item.Type === 'Season')
                        ? await getFirstEpisode(userId, item.Id) : null;
                    if (!isCurrent()) break; // switched during the awaits above
                    if (!stillShows(queued)) continue; // the card now shows another item
                    let renderTarget = queuedRenderTarget;
                    if (!renderTarget.isConnected) {
                        if (!el.isConnected) continue; // card itself is gone
                        renderTarget = resolveRenderTarget(el);
                    }
                    const extras = { firstEpisode, parentSeries: null, ratingParentSeries: null, renderTarget, stripRevision: null };
                    const layout = JE.core.tagLayout;
                    if (layout?.cardIdentity && layout.cardIdentity(renderTarget) !== cardId) continue;
                    if (!needsLibraryFacts() && layout?.setCardContext?.(renderTarget, item, itemId, cardId) === false) continue;

                    for (const [, renderer] of renderers) {
                        if (!renderer.isEnabled()) continue;
                        try { renderer.render(renderTarget, item, extras); } catch {}
                    }
                    JE.core.tagRenderer.applyCornerStacking(renderTarget);
                } catch {}
            }
        }
    }

    // ── Lifecycle ──────────────────────────────────────────────────────

    /**
     * Initialize the tag pipeline: register mutation observer, navigation handler, and inject base CSS.
     * @returns {void}
     */
    function initialize() {
        if (!JE.helpers?.onBodyMutation) {
            console.warn(`${logPrefix} helpers.onBodyMutation not available, retrying...`);
            setTimeout(initialize, 100);
            return;
        }
        if (pipelineStarted) return;
        // No tag type is enabled, so nothing would ever be drawn: don't download
        // the server cache, store it, or refresh it on every navigation. Turning
        // a tag type on later registers its renderer, which starts the pipeline.
        if (!anyTagTypeEnabled()) {
            startWhenRendererRegisters = true;
            console.log(`${logPrefix} No tag renderers enabled; idle until one is`);
            return;
        }
        startWhenRendererRegisters = false;
        pipelineStarted = true;

        // Register as body mutation subscriber at priority 0 (after hidden-content and prefetch).
        // Only trigger scans when nodes were actually added to the DOM — ignore attribute
        // changes, text changes, and hover/focus effects which cause jank if we scan on each.
        // The tag hosts and caption strips each render slice adds are JE's own: they owe no
        // walk of the page (the chain that drew them goes on through it), only a look at the
        // cards it passed over and the resume pass (queueScan). Anything else added owes a
        // walk, and resuming the scanned cards inside it.
        JE.helpers.onBodyMutation('tag-pipeline', (mutations) => {
            let added = false;
            for (let i = 0; i < mutations.length; i++) {
                if (mutations[i].addedNodes.length > 0) {
                    added = true;
                    break;
                }
            }
            if (!added) return;
            // Without the identity observer a card rewritten in place for another item is
            // only found by resuming every scanned card: every batch scans in full.
            if (!identityObserver) {
                scheduleScan();
                return;
            }
            for (let i = 0; i < mutations.length; i++) {
                if (mutations[i].addedNodes.length === 0 || addsOnlyOwnTagNodes(mutations[i])) continue;
                walkOwed = true;
                if (!addedRootsOverflow && !collectAddedRoots(mutations.slice(i), addedRoots)) {
                    addedRootsOverflow = true;
                    addedRoots = [];
                }
                break;
            }
            queueScan();
        }, { priority: 0 });

        // Cards reused in place for another item (see releaseReusedCards):
        // one attribute observer for the page, never one per card. It hears
        // the item id attributes page-wide, and the artwork of each scanned
        // card image through that image's own registration (watchArtwork).
        const createObserver = JE.core?.dom?.createObserver || JE.helpers?.createObserver;
        if (typeof createObserver === 'function') {
            const observer = createObserver('tag-pipeline-card-identity', releaseReusedCards, document.body, {
                subtree: true, attributes: true, attributeFilter: ['data-id', 'data-itemid'], attributeOldValue: true,
            });
            if (observer && typeof observer.observe === 'function') {
                identityObserver = observer;
                artworkWatched = new WeakSet();
                // Images scanned before the observer existed, and ones a reset released that still hold tags.
                for (const el of document.querySelectorAll(CARD_IMAGE_SELECTOR)) {
                    const owner = el.closest('.cardScalable') || el;
                    if (processedCards.has(el) || awaitingIdentity.has(/** @type {HTMLElement} */ (el))
                        || Array.from(owner.children).some((c) => c.classList.contains('je-tag-host'))) watchArtwork(/** @type {HTMLElement} */ (el));
                }
            }
        }

        // Also trigger on navigation
        if (JE.helpers.onNavigate) {
            lastNavigationRoute = navigationRoute();
            JE.helpers.onNavigate(() => {
                // jellyfin-web rewrites the URL's `query` parameter on every
                // keystroke in the search box (#/search?query=a → ?query=ab),
                // which the navigation layer reports like any other navigation.
                // Nothing below is needed for that: the page is the same, its
                // new result cards reach the scan through the body observer,
                // and the batch in flight for cards still on screen may as well
                // finish. Anything else (another path, another item id) is a
                // real page change.
                const route = navigationRoute();
                if (route === lastNavigationRoute) return;
                lastNavigationRoute = route;
                // Invalidate any in-flight batch processing (don't reset isProcessing
                // directly — let stale batches finish naturally and discard results)
                advanceBatchGeneration();
                scanGeneration++;
                // Another page lies elsewhere: its cards' tiers are read afresh.
                tiersReadAt = -Infinity;
                // What was read ahead for the old page's cards is not reused
                // when they come back: the copy may have changed since.
                readAhead = null;
                // Cancelled work is not processed: surviving/re-attached cards
                // must be eligible for the scan scheduled below.
                for (const entry of [...requestQueue, ...activeBatch]) processedCards.delete(entry.el);
                firstEpisodeCache.clear();
                parentSeriesCache.clear();
                requestQueue = [];
                // The discarded queue must not leave a debounce behind. The
                // next scan schedules a fresh fetch for its released cards.
                if (fetchTimer) clearTimeout(fetchTimer);
                fetchTimer = null;
                // Pick up any new items added since last load
                scheduleNavigationRefresh();
                scheduleScan();
            });
        }

        // Base CSS for the tag host and the group containers inside it.
        // The containers used to carry `contain: layout style` (from when cards
        // scaled on hover). It made each one a stacking context of its own,
        // around six a card, which cost more to paint, composite and hit-test
        // on every frame than it saved: they are flex containers positioned by
        // their slot, so nothing about their layout or paint order needs it.
        if (JE.helpers?.addCSS) {
            // Base CSS: tag host
            JE.helpers.addCSS('je-tag-pipeline-perf', `
                .je-tag-host {
                    position: absolute !important;
                    top: 0; left: 0; right: 0; bottom: 0;
                    pointer-events: none;
                    overflow: visible;
                    z-index: 0;
                }
                .je-tag-host .genre-overlay-container,
                .je-tag-host .quality-overlay-container,
                .je-tag-host .language-overlay-container,
                .je-tag-host .rating-overlay-container,
                .je-tag-host .age-rating-overlay-container,
                .je-tag-host .status-overlay-container,
                .je-tag-host .logo-overlay-container {
                    pointer-events: none;
                    z-index: auto !important;
                }
                /* The top-right indicator offset (unwatched count, played check) is a
                   stable slot rule in tags/tag-layout-styles.js. */
            `);

            // Card-width sizing; mobile layout and browsers without container queries keep the per-tag rules.
            const scaleCss = `
                @supports (container-type: inline-size) {
                    .je-tag-host { container-type: inline-size; }
                    html:not(.layout-mobile) .je-tag-host .quality-overlay-container { gap: calc(clamp(1px, 1.8cqw, 4px) * var(--je-tag-scale, 1) * var(--je-tag-gap, 1)); }
                    html:not(.layout-mobile) .je-tag-host :is(.quality-overlay-label, .language-chip) {
                        font-size: calc(clamp(9px, 6.6cqw, 13.6px) * var(--je-tag-scale, 1));
                        padding: calc(clamp(0px, 0.6cqw, 2px) * var(--je-tag-scale, 1)) calc(clamp(4px, 4.2cqw, 10px) * var(--je-tag-scale, 1));
                        border-radius: calc(clamp(2px, 2.4cqw, 5px) * var(--je-tag-scale, 1));
                    }
                    html:not(.layout-mobile) .je-tag-host .language-overlay-container { gap: calc(clamp(1px, 1.8cqw, 3px) * var(--je-tag-scale, 1) * var(--je-tag-gap, 1)); }
                    html:not(.layout-mobile) .je-tag-host .language-flag { width: calc(clamp(16px, 15cqw, 32px) * var(--je-tag-scale, 1)); }
                    html:not(.layout-mobile) .je-tag-host .rating-overlay-container { gap: calc(clamp(2px, 1.8cqw, 3px) * var(--je-tag-scale, 1) * var(--je-tag-gap, 1)); }
                    html:not(.layout-mobile) .je-tag-host .rating-tag {
                        font-size: calc(clamp(9px, 6.8cqw, 13px) * var(--je-tag-scale, 1));
                        padding: calc(clamp(2px, 2cqw, 4px) * var(--je-tag-scale, 1)) calc(clamp(4px, 4.5cqw, 8px) * var(--je-tag-scale, 1));
                        gap: calc(clamp(2px, 2.2cqw, 4px) * var(--je-tag-scale, 1));
                    }
                    html:not(.layout-mobile) .je-tag-host .rating-star-icon { font-size: calc(clamp(9px, 7cqw, 14px) * var(--je-tag-scale, 1)) !important; }
                    html:not(.layout-mobile) .je-tag-host .rating-tomato-icon { width: calc(clamp(9px, 7cqw, 14px) * var(--je-tag-scale, 1)); height: calc(clamp(9px, 7cqw, 14px) * var(--je-tag-scale, 1)); }
                    html:not(.layout-mobile) .je-tag-host .genre-overlay-container { gap: calc(clamp(2px, 1.8cqw, 4px) * var(--je-tag-scale, 1) * var(--je-tag-gap, 1)); }
                    html:not(.layout-mobile) .je-tag-host .genre-tag {
                        width: calc(clamp(18px, 15cqw, 30px) * var(--je-tag-scale, 1));
                        height: calc(clamp(18px, 15cqw, 30px) * var(--je-tag-scale, 1));
                        min-width: calc(clamp(18px, 15cqw, 30px) * var(--je-tag-scale, 1));
                    }
                    html:not(.layout-mobile) .je-tag-host .genre-tag .je-msym-outlined { font-size: calc(clamp(11px, 9.5cqw, 20px) * var(--je-tag-scale, 1)); }
                }
            `;
            JE.helpers.addCSS('je-tag-card-scale', JE.core.tagLayout?.preserveLegacySizing?.(scaleCss) || scaleCss);

            // "Hide Tags on Hover" setting: fully hides the tag layer on hover.
            // Without this, Jellyfin's overlay already covers tags (they're behind it).
            // This setting makes them completely invisible for users who want zero clutter.
            // Summary and minimal reveal their full chips on hover instead, so
            // there it hides every slot but that reveal (tag-layout-styles.js).
            JE.helpers.addCSS('je-tag-hover-fade', `
                body.je-tags-hide-on-hover .card:hover .je-tag-host:not([data-je-layout="summary"]):not([data-je-layout="minimal"]) {
                    opacity: 0 !important;
                    transition: opacity 0.15s ease;
                }
            `);
            // Apply the class based on current setting
            if (JE.currentSettings?.tagsHideOnHover) {
                document.body.classList.add('je-tags-hide-on-hover');
            }
        }

        // Load server cache then do initial scan.
        // Cards may have been processed during the async load (via mutation observer),
        // so clear processedCards after load to rescan with the server cache available.
        loadServerCache().then(() => {
            processedCards = new WeakSet();
            runScan();
        });

        console.log(`${logPrefix} Initialized`);
    }

    // ── Expose API ─────────────────────────────────────────────────────

    JE.tagPipeline = {
        registerRenderer,
        initialize,
        getFirstEpisode,
        getParentSeries,
        lookupServerEntries,
        rememberItemFacts,
        peekItemFacts,
        itemFactsExpiry,
        lookupItemFacts,
        peekSeasonFacts,
        /**
         * The caller-filtered server tag-cache entry already in memory for an
         * item, without fetching (the status renderer reads parent facts, the
         * tag look lock reads an item's library and genres). The shared entry
         * is read-only; a memory miss is null.
         * @param {string} itemId - Normalised item id.
         * @returns {object|null}
         */
        peekServerEntry(itemId) { return serverCache?.get(itemId) || null; },
        /** @param {string} name - Renderer name (e.g. 'quality'). */
        getRenderer(name) { return renderers.get(name); },
        /** The item data an item's cards are matched on by tag look rules (server entry, remembered, else fetched). */
        itemLookFacts,
        /**
         * Every server tag-cache entry in memory (empty without one).
         * @returns {Iterable<object>}
         */
        serverEntries() { return serverCache ? serverCache.values() : []; },
        waitForServerCache,
        /** End the running waitForServerCache() (it resolves false). */
        stopWaitingForServerCache() { serverCacheWait++; },
        /**
         * Review rating averages that came with the server cache, once the
         * load or refresh in flight has settled: Map<"mediaType:tmdbKey",
         * average>, or null when the server cache (or the poster chips) is
         * off — the user review tags then ask /reviews/ratings themselves.
         * @returns {Promise<Map<string, number>|null>}
         */
        getReviewRatings() {
            return (loadInFlight || refreshInFlight || Promise.resolve()).then(() => reviewRatings);
        },
        /**
         * The review rating averages already at hand, without waiting.
         * @returns {Map<string, number>|null}
         */
        peekReviewRatings() { return reviewRatings; },
        /** @returns {number} Bumped each time the review rating averages are replaced. */
        /** @returns {number} performance.now() when the request behind the current review averages started (0 = none). */
        getReviewRatingsRequestedAt() { return reviewRatingsRequestedAt; },
        /**
         * What Spoiler Guard's Hide tags strips from this user's /tag-data
         * answers: "none" for nothing, another string for a guard set, null
         * while unknown (before the first answer when the bootstrap did not
         * say, and after a user switch or Spoiler Guard change).
         * @returns {string|null}
         */
        tagStripRevision() { return tagStripRevision; },
        /**
         * Subscribe to accepted review averages maps.
         * @param {(changed: Set<string>|null) => void} listener - Receives the "mediaType:tmdbKey" keys whose value changed (possibly none), or null for all.
         */
        onReviewRatingsChanged(listener) { reviewRatingsListeners.add(listener); },
        // For reinitialize support
        clearProcessed() {
            processedCards = new WeakSet(); // Create fresh WeakSet so all cards get re-scanned
            // Every card is unscanned and the chain is cancelled below: the next scan, whatever
            // starts it, walks the page (a batch of JE's own tag nodes included).
            walkOwed = true;
            requestQueue = [];
            advanceBatchGeneration();
            scanGeneration++; // a scan chain waiting on the stored copy would render into the old set
            readAhead = null; // read for the scan it replaces
            firstEpisodeCache.clear();
            parentSeriesCache.clear();
        },
        // Bust the server cache so the next scan re-fetches everything through the
        // spoiler-strip pipeline. Used after toggling Spoiler Guard so newly-eligible
        // items lose their cached unstripped tag data.
        /**
         * @param {{reuseStored?: boolean}} [options] - reuseStored keeps the
         *   browser's stored copy as the source (a user switch: the incoming
         *   user's own copy is still theirs); by default the copy is dropped
         *   and rewritten from a full download, because its per-user strip is
         *   what a Spoiler Guard toggle just changed.
         */
        async invalidateServerCache(options) {
            // Not started (no tag type enabled): no cache or overlays to replace.
            tagStripRevision = null;
            if (!pipelineStarted) return;
            // Hold a flag for the duration of the reload so concurrent scheduleScan()
            // calls (from the body MutationObserver during the await) no-op instead of
            // processing cards against the empty cache. processedCards is reset a
            // SECOND time after load so cards partially marked during await re-scan.
            isInvalidating = true;
            try {
                dropServerCache();
                tagStripRevision = null;
                processedCards = new WeakSet();
                walkOwed = true;
                requestQueue = [];
                advanceBatchGeneration();
                scanGeneration++;
                firstEpisodeCache.clear();
                parentSeriesCache.clear();
                // Clear each renderer's derived cache (e.g. quality's serverQualityCache)
                // so it recomputes from the refreshed, spoiler-stripped server data.
                for (const [, renderer] of renderers) {
                    if (renderer.onServerCacheRefresh) {
                        try { renderer.onServerCacheRefresh(null); } catch {}
                    }
                }
                // Remove overlays ALREADY in the DOM and clear the per-card "tagged"
                // markers. Without this the re-scan skips cards it considers processed,
                // so genre/quality/rating overlays inserted BEFORE Spoiler Guard was
                // enabled linger on unwatched-episode cards until a full page reload.
                // Mirrors what each feature's own reinitialize does.
                try {
                    document.querySelectorAll(
                        '.quality-overlay-container, .rating-overlay-container, '
                        + '.genre-overlay-container, .language-overlay-container, '
                        + '.age-rating-overlay-container, .status-overlay-container, .awards-overlay-container, .logo-overlay-container, .custom-overlay-container'
                    ).forEach(function (el) { el.remove(); });
                    document.querySelectorAll(
                        '[data-je-quality-tagged], [data-je-rating-tagged], '
                        + '[data-je-genre-tagged], [data-je-language-tagged], '
                        + '[data-je-age-rating-tagged], [data-je-status-tagged], [data-je-awards-tagged], [data-je-logo-tagged], [data-je-custom-tagged]'
                    ).forEach(function (el) {
                        delete el.dataset.jeQualityTagged;
                        delete el.dataset.jeRatingTagged;
                        delete el.dataset.jeGenreTagged;
                        delete el.dataset.jeLanguageTagged;
                        delete el.dataset.jeAgeRatingTagged;
                        delete el.dataset.jeStatusTagged;
                        delete el.dataset.jeAwardsTagged;
                        delete el.dataset.jeLogoTagged;
                        delete el.dataset.jeCustomTagged;
                    });
                    // Pills, dots, hover copies and caption outlets carry no
                    // group wrapper class: the layout controller drops them.
                    JE.core.tagLayout?.clearAll();
                } catch (domErr) {
                    console.warn(`${logPrefix} overlay cleanup during invalidate failed:`, domErr);
                }
                const forceDownload = !options?.reuseStored;
                if (anyTagTypeEnabled()) {
                    deferredLoad = null;
                    await loadServerCache({ forceDownload });
                    processedCards = new WeakSet();
                } else {
                    // Every tag type is off: load when one is turned on (registerRenderer),
                    // still as a fresh download if any skipped reload needed one.
                    deferredLoad = { forceDownload: forceDownload || !!deferredLoad?.forceDownload };
                }
            } catch (e) {
                console.warn(`${logPrefix} invalidateServerCache failed:`, e);
            } finally {
                isInvalidating = false;
            }
            try {
                runScan();
            } catch (e) {
                console.warn(`${logPrefix} post-invalidate scan failed:`, e);
            }
        },
        scheduleScan,
    };

    // The server tag cache is fetched per user (spoiler-stripped for that
    // user), so it must not survive a user switch. Reset synchronously here;
    // the full invalidate-and-reload (which also strips stale DOM overlays)
    // runs once the new user's data is live — reloading at reset time would
    // race the credential swap. The stored copy is per user as well: the
    // outgoing user's is deleted when the incoming user's opens.
    JE.session?.onUserChange('tag-pipeline', () => {
        dropServerCache();
        tagStripRevision = null;
        // The outgoing user's remembered tag look facts; the incoming user's
        // stored copy loads (owner checked) on first use.
        lookFacts = null;
        reviewRatings = null;
        reviewRatingsRequestedAt = 0;
        skipStoreThisSession = false;
        perCardThisSession = false;
        JE.tagPipeline.clearProcessed();
    });
    document.addEventListener('je:user-data-loaded', () => {
        // The incoming user's layout, density and hide-on-hover choice.
        JE.reinitializeTagLayout?.();
        // The incoming user's tag types registered during the switch and
        // already started loading their cache: don't drop it and load again.
        const startedThisSwitch = loadStartedForEpoch !== null && loadStartedForEpoch === JE.session?.getEpoch?.();
        loadStartedForEpoch = null;
        if (startedThisSwitch) return;
        JE.tagPipeline.invalidateServerCache({ reuseStored: true }).catch(() => {});
    });

    console.log(`${logPrefix} Module loaded`);

})(window.JellyfinEnhanced);
