// @ts-check
// /js/jellyseerr/discovery/discovery-entry.js
// What the Seerr discovery sections need before their own modules have loaded. The sections
// (discovery-styles.js to collection-discovery.js) are their own component group,
// 'seerr-discovery': plugin.js loads it on the list pages they draw on (a genre's, a studio's or a
// tag's), and this module asks for it on the details pages they draw on, once the item is known to
// be a Person or a BoxSet. A Movie, Series, Season or Episode page, Seerr search and a plain list
// page do without them.
//
// - The address parsers the sections read their page from (idFromDetailUrl, idFromListParam).
// - What the sections' stale-page check needs from the navigations made before they loaded: the
//   page showing when a navigation started, what its list held, and the view the router showed
//   (see discovery-base.js). These are the listeners every section had, from the first Seerr page on;
//   a section created later starts from what they recorded.
// - The sweep of the posters of cards no longer in the page, which every section ran on each
//   navigation.
// - The managed fetch and the TMDB genre lists, which Seerr's start-up fetches ahead for the genre
//   sections (jellyseerr.js).
//
// Public surface: JE.discoveryEntry { idFromDetailUrl, idFromListParam, listSignature,
//   navigationState, isSectionPage, fetchWithManagedRequest, fetchTmdbGenreList }.
(function(JE) {
    'use strict';

    const GROUP = 'seerr-discovery';

    /**
     * Extracts the item id from a detail-page URL (#!/details?id=...).
     * @returns {string|null}
     */
    function idFromDetailUrl() {
        const hash = window.location.hash;
        if (!hash.includes('/details') || !hash.includes('id=')) {
            return null;
        }
        try {
            // (The query ends where the page's own fragment starts, see discovery-address.js.)
            const params = new URLSearchParams((hash.split('?')[1] || '').split('#')[0]);
            return params.get('id');
        } catch (error) {
            return null;
        }
    }

    /**
     * Builds a parser that extracts a query param from a list-page URL
     * (#!/list?<param>=...).
     * @param {string} param - e.g. 'genreId', 'studioId'
     * @returns {() => string|null}
     */
    function idFromListParam(param) {
        return function() {
            const hash = window.location.hash;
            if (!hash.includes('/list') || !hash.includes(param + '=')) {
                return null;
            }
            try {
                const params = new URLSearchParams((hash.split('?')[1] || '').split('#')[0]);
                return params.get(param);
            } catch (error) {
                return null;
            }
        };
    }

    /**
     * Cheap signature of what a list page currently shows; React may reuse
     * the same child nodes for a new route, so compare content, not identity.
     * @param {Element|null} pageEl
     */
    function listSignature(pageEl) {
        const container = pageEl?.querySelector('.itemsContainer');
        if (!container) return '';
        const first = container.firstElementChild;
        return `${container.childElementCount}|${first?.getAttribute('data-id') || first?.getAttribute('data-index') || first?.textContent?.trim().slice(0, 40) || ''}`;
    }

    // ---- The navigations before the sections loaded ------------------------------
    // The same records every section keeps (discovery-base.js createDiscovery), made by the same
    // listeners: the page that was visible when a navigation started and the first item its list
    // held, and the view element the router showed with the address it was shown for.
    const seen = {
        /** @type {Element|null} */
        visibleAtNavigation: null,
        visibleContentAtNavigation: '',
        /** @type {string|null} */
        snapshotHash: null,
        /** @type {HTMLElement|null} */
        shownView: null,
        /** @type {string|null} */
        shownViewHash: null
    };

    /**
     * The page's address without a section's filter pairs (discovery-address.js, which loads with this
     * module): which page this is, as the sections key it.
     * @returns {string}
     */
    const pageHash = () => JE.discoveryAddress?.withoutOwn?.(window.location.hash) ?? window.location.hash;

    /**
     * Records which page is showing the moment a navigation is announced, on the raw events, before
     * the router has reacted (discovery-base.js snapshotVisiblePage).
     */
    function snapshotVisiblePage() {
        if (pageHash() === seen.snapshotHash) return; // same navigation, second event
        seen.snapshotHash = pageHash();
        seen.visibleAtNavigation = document.querySelector('.page:not(.hide)');
        seen.visibleContentAtNavigation = listSignature(seen.visibleAtNavigation);
    }

    /**
     * The view the router showed, with the address it was shown for (discovery-base.js
     * rememberShownView; on Back 'viewshow' fires before popstate).
     * @param {Event} e
     */
    function rememberShownView(e) {
        const target = /** @type {HTMLElement|null} */ (e.target instanceof HTMLElement ? e.target : null);
        if (!target) return;
        seen.shownView = target;
        seen.shownViewHash = pageHash();
    }

    /**
     * The view element the view pipeline names (discovery-base.js handlePageNavigation records it on
     * the pages its section is for; a section only reads it for the address it was recorded with).
     * @param {string} [view]
     * @param {HTMLElement} [element]
     */
    function rememberViewPage(view, element) {
        if (!(element instanceof HTMLElement)) return;
        seen.shownView = element;
        seen.shownViewHash = pageHash();
    }

    /**
     * What the listeners above have recorded so far, for a section that starts now.
     * @returns {{visibleAtNavigation: (Element|null), visibleContentAtNavigation: string, snapshotHash: (string|null), shownView: (HTMLElement|null), shownViewHash: (string|null)}}
     */
    function navigationState() {
        return Object.assign({}, seen);
    }

    ['je:navigate', 'hashchange', 'popstate'].forEach(type => window.addEventListener(type, snapshotVisiblePage, true));
    document.addEventListener('viewshow', rememberShownView, true);
    JE.core?.navigation?.onViewPage?.(rememberViewPage);

    // ---- Person and BoxSet pages -------------------------------------------------
    // Which details page is a Person's or a BoxSet's is only known from the item. The lookup is the
    // one the person and collection sections make (the shared item cache, so the same request).
    let detailsCheck = 0;
    // The id of the details page last found to be one a section draws on.
    let sectionPageId = null;

    /**
     * Whether the address is the details page last found to be a Person's or a BoxSet's whose section
     * is on. plugin.js's rule for the sections reads it, so the loader treats that page as needing them
     * (a load of which nothing arrived is asked for again after the pause, as on a list page).
     * @returns {boolean}
     */
    function isSectionPage() {
        return sectionPageId !== null && idFromDetailUrl() === sectionPageId;
    }

    /**
     * Whether a section is on, as discovery-base.js isEnabled reads it.
     * @param {string} configKey
     * @param {boolean} defaultEnabled
     * @returns {boolean}
     */
    function sectionOn(configKey, defaultEnabled) {
        const config = JE.pluginConfig || {};
        return defaultEnabled ? config[configKey] !== false : !!config[configKey];
    }

    /**
     * Loads the sections when the details page shown is a Person's (person section on) or a BoxSet's
     * (collection section on). Nothing to do once the sections have loaded or are loading; a lookup
     * that fails is tried again on the next navigation or view.
     * @returns {Promise<void>}
     */
    async function loadForDetailsPage() {
        const loader = JE.loader;
        if (!loader || JE.discoveryBase || (loader.state?.() || {})[GROUP]) return;
        const person = sectionOn('JellyseerrShowPersonDiscovery', true);
        const collection = sectionOn('JellyseerrShowCollectionDiscovery', true);
        if (!person && !collection) return;
        const id = idFromDetailUrl();
        if (!id) return;
        const check = ++detailsCheck;
        let item;
        try {
            item = JE.helpers?.getItemCached
                ? await JE.helpers.getItemCached(id)
                : await ApiClient.getItem(ApiClient.getCurrentUserId(), id);
        } catch (error) {
            return;
        }
        // A later page asks for itself.
        if (check !== detailsCheck || idFromDetailUrl() !== id) return;
        if ((person && item?.Type === 'Person') || (collection && item?.Type === 'BoxSet')) {
            sectionPageId = id;
            loader.ensure([GROUP], { pace: 'background' });
        }
    }

    JE.core?.navigation?.onNavigate?.(() => { loadForDetailsPage(); });
    JE.core?.navigation?.onViewPage?.(() => { loadForDetailsPage(); });
    loadForDetailsPage();

    // ---- Posters of cards that left the page -------------------------------------
    // Every section's cleanup sweeps them (discovery-base.js), on each navigation and on a user
    // switch, the cards of Seerr search and of the details rows included; that sweep keeps running
    // on every Seerr page, whether the sections have loaded or not.
    const releaseDetachedPosters = () => JE.jellyseerrUI?.releasePosters?.();
    const lifecycle = JE.core?.lifecycle?.register?.('jellyseerr-discovery-entry');
    if (lifecycle) {
        lifecycle.onTeardown(releaseDetachedPosters);
        lifecycle.teardownOn('navigate');
    }
    JE.session?.onUserChange?.('jellyseerr-discovery-entry', releaseDetachedPosters);

    /**
     * Managed fetch helper using request manager when available
     * @param {string} path - API path
     * @param {string} cachePrefix - Cache key prefix (e.g., 'genre', 'network')
     * @param {object} [options] - Fetch options including signal
     * @returns {Promise<any>}
     */
    async function fetchWithManagedRequest(path, cachePrefix, options = {}) {
        const url = ApiClient.getUrl(path);
        const { signal } = options;

        if (JE.requestManager) {
            const cacheKey = `${cachePrefix}:${path}`;
            const cached = JE.requestManager.getCached(cacheKey);
            if (cached) return cached;

            // Identity epoch at request start. Cache keys carry no user id and the
            // cache is flushed on a user switch, so a response that lands after the
            // switch must neither be cached nor handed back: it was fetched under
            // the previous user's permissions (and their parental filter).
            const requestEpoch = JE.session ? JE.session.getEpoch() : 0;
            const stillCurrent = () => !JE.session || JE.session.isCurrent(requestEpoch);

            const fetchFn = async () => {
                const requestedAt = JE.requestManager.cacheStamp?.();
                const response = await JE.requestManager.fetchWithRetry(url, {
                    method: 'GET',
                    headers: {
                        'X-Jellyfin-User-Id': ApiClient.getCurrentUserId(),
                        // Jellyfin 12 authenticates from the Authorization header; the
                        // legacy X-Emby-Token is kept for 10.11 back-compat.
                        'Authorization': 'MediaBrowser Token="' + ApiClient.accessToken() + '"',
                        'X-Emby-Token': ApiClient.accessToken(),
                        'Accept': 'application/json'
                    },
                    signal
                });
                const data = await response.json();
                if (!stillCurrent()) {
                    throw new DOMException('User changed during request', 'AbortError');
                }
                JE.requestManager.setCache(cacheKey, data, requestedAt);
                return data;
            };

            // Dedup outside the pool (only the unique fetch holds a slot) and
            // re-check the cache after acquiring the slot, so a prefetch that
            // finished while we queued is not fetched again.
            return JE.requestManager.deduplicatedFetch(cacheKey, () =>
                JE.requestManager.withConcurrencyLimit(() => {
                    if (!stillCurrent()) {
                        return Promise.reject(new DOMException('User changed during request', 'AbortError'));
                    }
                    const hit = JE.requestManager.getCached(cacheKey);
                    return hit ? Promise.resolve(hit) : fetchFn();
                }),
                signal
            );
        }

        // Fallback to ApiClient.ajax
        return ApiClient.ajax({
            type: 'GET',
            url: url,
            headers: { 'X-Jellyfin-User-Id': ApiClient.getCurrentUserId() },
            dataType: 'json'
        });
    }

    // The TMDB genre lists ({id, name} per genre, one list for TV and one for
    // movies) are prefetched at startup so genre discovery has them at once.
    // They rarely change, so they are also kept in sessionStorage, per server
    // and user, for as long as the in-memory response cache keeps them (30
    // minutes): a reload in the same tab then reuses them instead of asking
    // the server again on every page load.
    const GENRE_LIST_STORAGE_PREFIX = 'je-tmdb-genres:';
    const GENRE_LIST_STORAGE_TTL_MS = 30 * 60 * 1000;

    /**
     * Builds the sessionStorage key for one TMDB genre list.
     * @param {'tv'|'movie'} mediaType - Which list
     * @returns {string|null} The key, or null while the server or user is unknown
     */
    function genreListStorageKey(mediaType) {
        const serverId = JE.session?.getServerId?.();
        const userId = JE.session?.getUserId?.();
        if (!serverId || !userId) return null;
        return `${GENRE_LIST_STORAGE_PREFIX}${serverId}:${userId}:${mediaType}`;
    }

    /**
     * Reads a stored TMDB genre list. Anything missing, expired, unreadable or
     * not shaped like a genre list counts as absent.
     * @param {string} key - Key from genreListStorageKey
     * @returns {Array<{id: number, name: string}>|null} The list, or null when absent
     */
    function readStoredGenreList(key) {
        try {
            const raw = sessionStorage.getItem(key);
            if (!raw) return null;
            const entry = JSON.parse(raw);
            const age = Date.now() - (typeof entry?.storedAt === 'number' ? entry.storedAt : NaN);
            if (!(age >= 0 && age < GENRE_LIST_STORAGE_TTL_MS)) return null;
            const genres = entry.genres;
            if (!Array.isArray(genres) || genres.length === 0) return null;
            const wellFormed = genres.every(g => g && typeof g.id === 'number' && typeof g.name === 'string');
            return wellFormed ? genres : null;
        } catch (_) {
            return null;
        }
    }

    /**
     * Fetches one TMDB genre list, from sessionStorage when this tab already
     * has a fresh copy, otherwise through fetchWithManagedRequest (shared
     * cache and in-flight dedup under the 'genre' prefix, as before) and then
     * stores it.
     * @param {'tv'|'movie'} mediaType - Which list
     * @param {object} [options] - Fetch options including signal
     * @returns {Promise<any>} The genre list (the endpoint's body when fetched)
     */
    async function fetchTmdbGenreList(mediaType, options = {}) {
        const storageKey = genreListStorageKey(mediaType);
        const stored = storageKey ? readStoredGenreList(storageKey) : null;
        if (stored) return stored;

        // Only keep a list fetched for the identity it was keyed under.
        const requestEpoch = JE.session ? JE.session.getEpoch() : 0;
        const data = await fetchWithManagedRequest(`/JellyfinEnhanced/tmdb/genres/${mediaType}`, 'genre', options);
        if (storageKey && Array.isArray(data) && data.length > 0
            && (!JE.session || JE.session.isCurrent(requestEpoch))) {
            try {
                sessionStorage.setItem(storageKey, JSON.stringify({ storedAt: Date.now(), genres: data }));
            } catch (_) {
                // Storage full or unavailable: the next page load fetches again.
            }
        }
        return data;
    }

    JE.discoveryEntry = {
        idFromDetailUrl,
        idFromListParam,
        listSignature,
        navigationState,
        isSectionPage,
        fetchWithManagedRequest,
        fetchTmdbGenreList
    };

})(window.JellyfinEnhanced || (window.JellyfinEnhanced = {}));
