import { seerrCoreContext, type Deduplicator, type ScrollHint, type ScrollState, type SeerrCoreHost } from '../host-core';
import type { SeerrApiFacade, SeerrSearchMode, SeerrUiFacade } from './contract';
import {
    TMDB_MAX_PAGE, createTypingRhythm, filterResultsByYear, pagesToLoad, parseYearedQuery, withCollectionCards
} from './search-query';
import type { SearchPage, SeerrMediaItem } from './types';
import { firstInstall, isAbortError } from './runtime';
import { installRequestClicks } from './request-clicks';
import type { LiveChange, Undo } from '../../../core/live';
import { liveFeature } from '../../shared/live-feature';
import { measureAgain } from '../../shared/scroller';
import { escapeHtml } from '../../../core/ui/escape-html';

const LOG = '🪼 Jellyfin Enhanced: Seerr:';
// How long a rendered query must stand before its collection lookup starts.
const COLLECTION_SETTLE_MS = 300;
// A search starts once the box has been quiet this long.
const SEARCH_DEBOUNCE_MS = 200;
const USER_WAIT_TIMEOUT_MS = 20000;
// The Seerr icon's double-click moves on to the next mode, and says which one it is now.
const NEXT_SEARCH_MODE: Record<SeerrSearchMode, SeerrSearchMode> = { all: 'seerr', seerr: 'library', library: 'all' };
const SEARCH_MODE_TOASTS: Record<SeerrSearchMode, string> = { all: 'jellyseerr_toast_filter_off', seerr: 'jellyseerr_toast_filter_on', library: 'jellyseerr_toast_filter_library' };

interface CollectionBatch { results: SeerrMediaItem[]; query: string; rowId: number; epoch: number; generation: number }

/**
 * The Seerr search integration (JE.initializeJellyseerrScript). The facades
 * (JE.jellyseerrAPI, JE.jellyseerrUI) are read when used, as before, so the
 * UI group may load after this entry.
 */
export function installSearch(host: SeerrCoreHost): void {
    const { JE, document, window } = host;
    if (!firstInstall(JE, 'search')) return;
    const seerr = seerrCoreContext(JE);
    installRequestClicks(host);

    JE.initializeJellyseerrScript = liveFeature(JE, {
        name: 'seerr-search', answers: true, words: true,
        config: ['JellyseerrEnabled', 'JellyseerrShowSearchResults', 'JellyseerrAutoImportUsers', 'JellyseerrSearchExcludeLibraryItems', 'ShowCollectionsInSearch'],
        enabled: () => !!JE.pluginConfig?.JellyseerrEnabled && JE.pluginConfig.JellyseerrShowSearchResults !== false,
        start(undo) {
            const { jellyseerrAPI: api, jellyseerrUI: ui } = JE;
            if (api && ui) return start(api, ui, undo);
            console.warn(`${LOG} Seerr API/UI not loaded; search integration unavailable.`);
            return undefined;
        }
    });

    function start(api: SeerrApiFacade, ui: Partial<SeerrUiFacade>, undo: Undo): (change: LiveChange) => void {
        console.log(`${LOG} Initializing...`);
        let stopped = false;
        /** Takes the listeners off the search box they are on: the last one that the page had. */
        let detachInput: () => void = () => undefined;
        undo(() => { detachInput(); });
        const listen = (target: EventTarget, type: string, listener: () => void): void => {
            target.addEventListener(type, listener);
            undo(() => { target.removeEventListener(type, listener); });
        };
        const session = JE.session;
        const epochNow = () => session ? session.getEpoch() : 0;
        const epochCurrent = (epoch: number) => !session || session.isCurrent(epoch);

        let lastProcessedQuery: string | null = null;
        // The query whose page-1 fetch is in flight, so a navigation rebuild does not search it twice.
        let fetchingQuery: string | null = null;
        // The query the row on the page answers; the row of the one before stays until the next answer is here.
        let rowQuery: string | null = null;
        let pendingRender: { query: string; apply: () => void } | null = null;
        let pendingRenderTimer: number | null = null;
        const typing = createTypingRhythm();
        let collectionsSettleAt = 0;
        let collectionQueue: Promise<void> = Promise.resolve();
        // The row a collection lookup belongs to: bumped whenever a search starts or the row is rebuilt.
        let collectionRowId = 0;
        let unfinishedCollections: CollectionBatch[] = [];
        let batchRendering: Promise<number> | null = null;
        let debounceTimeout: number | null = null;
        let isJellyseerrActive = false;
        let jellyseerrUserFound = false;
        // Nobody could say so far whether Seerr is there and has the account: that is not a no.
        let statusUnanswered = false;
        let searchMode: SeerrSearchMode = 'all';
        // Bumped on every change of the account or of Seerr's settings: no answer from before it renders afterwards.
        let generation = 0;

        let searchCurrentPage = 0;
        let searchTotalPages = 0;
        let searchIsLoading = false;
        let searchHasMore = false;
        const searchScrollState: ScrollState = {};
        let searchDeduplicator: Deduplicator | null = null;
        let searchSignal: AbortSignal | null = null;
        // From a navigation's start until its settle check ran: no search load may start or re-arm.
        let searchSuspended = false;
        let navigateSettleTimer: number | null = null;
        const searchYield = { fetched: 0, rendered: 0 };

        const clearTimer = (timer: number | null) => { if (timer !== null) window.clearTimeout(timer); };
        const searchInput = (visibleOnly = false): HTMLInputElement | null => {
            const input = document.querySelector(visibleOnly ? '#searchPage:not(.hide) #searchTextInput' : '#searchPage #searchTextInput');
            return input instanceof HTMLInputElement ? input : null;
        };
        const updateIcon = () => ui.updateJellyseerrIcon?.(isJellyseerrActive, jellyseerrUserFound, searchMode, cycleSearchMode);
        const hidden = <T>(items: T[]): T[] => {
            const hiddenContent = seerr.peer('hiddenContent');
            return hiddenContent?.filterJellyseerrResults ? hiddenContent.filterJellyseerrResults(items, 'search') : items;
        };
        const abortSignal = (): AbortSignal | null => JE.requestManager?.getAbortSignal?.('jellyseerr-search') || null;
        const createCard = (item: SeerrMediaItem) => ui.createJellyseerrCard?.(item, isJellyseerrActive, jellyseerrUserFound) ?? null;

        /** Adds to an answer that is asked for now what is requested until it is drawn, so that no film is offered twice. */
        const requestsFromNow = () => api.requestsFromNow?.() ?? ((results: SeerrMediaItem[]) => results);

        /** Back to mixed results: a new query, an emptied box, navigation away or an account change. */
        function resetSearchMode(): void {
            searchMode = 'all';
            document.querySelectorAll('.je-search-seerr, .je-search-library').forEach(el => el.classList.remove('je-search-seerr', 'je-search-library'));
        }

        /** Double-click on the Seerr icon: mixed results, then only Seerr's, then only the library's. */
        function cycleSearchMode(): void {
            const searchPage = document.querySelector('#searchPage');
            if (!searchPage) { resetSearchMode(); updateIcon(); return; }
            searchMode = NEXT_SEARCH_MODE[searchMode];
            // Classes on the page, so rows rendered or rebuilt later stay hidden too.
            searchPage.classList.toggle('je-search-seerr', searchMode === 'seerr');
            searchPage.classList.toggle('je-search-library', searchMode === 'library');
            JE.toast?.(JE.t(SEARCH_MODE_TOASTS[searchMode]), 3000);
            const title = searchPage.querySelector('.jellyseerr-section .sectionTitle');
            if (title) {
                // The title also holds the refresh button: replace only its text.
                const text = searchMode === 'seerr' ? JE.t('jellyseerr_results_title') : JE.t('jellyseerr_discover_title');
                const node = title.firstChild;
                if (node && node.nodeType === Node.TEXT_NODE) node.nodeValue = text;
                else title.insertBefore(document.createTextNode(text), title.firstChild);
            }
            updateIcon();
        }

        function resetSearchPagination(): void {
            searchCurrentPage = 0;
            searchTotalPages = 0;
            searchIsLoading = false;
            searchHasMore = false;
            searchYield.fetched = 0;
            searchYield.rendered = 0;
            searchDeduplicator?.clear();
            JE.seamlessScroll?.cleanupInfiniteScroll(searchScrollState);
        }
        /** "Exclude search items already in library": drops the cards that would show "in library". */
        function filterLibraryItems(results: SeerrMediaItem[]): SeerrMediaItem[] {
            if (JE.pluginConfig?.JellyseerrSearchExcludeLibraryItems !== true) return results;
            return results.filter(item => !ui.isInLibrary?.(item));
        }
        const applyFilters = (results: SeerrMediaItem[]): SeerrMediaItem[] => filterLibraryItems(hidden(results));
        /** Warms the cache with the next pages (fire-and-forget). */
        function prefetchSearchPages(query: string, count: number, signal: AbortSignal | null): void {
            if (!searchHasMore || signal?.aborted) return;
            const { title } = parseYearedQuery(query);
            const last = Math.min(searchTotalPages, searchCurrentPage + Math.max(1, count));
            for (let page = searchCurrentPage + 1; page <= last; page++) api.search(title, page, { signal }).catch(() => undefined);
        }
        /** Slots collection cards into the existing row after their movies (no rebuild). */
        function insertCollectionCards(enriched: SeerrMediaItem[]): void {
            const container = document.querySelector('.jellyseerr-section .itemsContainer');
            if (!container) return;
            enriched.forEach((item, i) => {
                if (item.mediaType !== 'collection') return;
                if (searchDeduplicator && !searchDeduplicator.add(item)) return;
                const prev = enriched[i - 1];
                const anchor = prev
                    ? container.querySelector(`.jellyseerr-more-info-link[data-tmdb-id="${prev.id}"][data-media-type="${escapeHtml(prev.mediaType)}"]`)?.closest('.card')
                    : null;
                const card = () => createCard(item);
                if (anchor) {
                    const built = card();
                    if (built) anchor.after(built);
                } else if (batchRendering) {
                    // A batch still being built goes in first, as one appended in one go would have.
                    const rowId = collectionRowId;
                    const append = () => {
                        const built = rowId === collectionRowId && container.isConnected ? card() : null;
                        if (built) container.appendChild(built);
                    };
                    batchRendering.then(append, append);
                } else {
                    const built = card();
                    if (built) container.appendChild(built);
                }
            });
            measureAgain(container);
        }
        function renderWhenQuiet(query: string, apply: () => void): void {
            pendingRender = { query, apply };
            flushPendingRender();
        }
        function flushPendingRender(): void {
            clearTimer(pendingRenderTimer);
            pendingRenderTimer = null;
            const pending = pendingRender;
            if (!pending) return;
            if (lastProcessedQuery !== pending.query) { pendingRender = null; return; }
            let wait = typing.holdRemaining();
            // Moved on since: its debounce replaces these results, or keeps them if typed back.
            const input = searchInput();
            if (input && input.value !== pending.query) wait = Math.max(wait, typing.holdFor(SEARCH_DEBOUNCE_MS));
            if (wait > 0) { pendingRenderTimer = window.setTimeout(flushPendingRender, wait); return; }
            pendingRender = null;
            pending.apply();
        }
        function dropPendingRender(): void {
            clearTimer(pendingRenderTimer);
            pendingRenderTimer = null;
            pendingRender = null;
        }
        function isRowMissing(query: string): boolean {
            return fetchingQuery !== query && pendingRender?.query !== query && (rowQuery !== query || !document.querySelector('.jellyseerr-section'));
        }
        /**
         * The signal follow-up requests (more pages, collection lookups) run under,
         * re-armed after a navigation abort while the visible page still shows the
         * query; false once it does not (the row is stale and must stop).
         */
        function liveSearchSignal(query: string): AbortSignal | null | false {
            if (!searchSignal?.aborted) return searchSignal;
            const visible = searchInput(true);
            if (!visible || visible.value !== query) return false;
            searchSignal = abortSignal();
            return searchSignal;
        }
        function enrichWithCollections(results: SeerrMediaItem[], query: string): void {
            if (JE.pluginConfig?.ShowCollectionsInSearch === false || !results.some(item => item.mediaType === 'movie')) return;
            queueCollectionLookup({ results, query, rowId: collectionRowId, epoch: epochNow(), generation }, collectionsSettleAt);
        }
        function queueCollectionLookup(batch: CollectionBatch, settleAt: number): void {
            collectionQueue = collectionQueue.then(async () => {
                const wait = Math.min(COLLECTION_SETTLE_MS, settleAt - performance.now());
                if (wait > 0) await new Promise<void>(resolve => window.setTimeout(resolve, wait));
                await lookUpCollections(batch);
            }).catch(() => undefined);
        }
        function isCollectionRowCurrent(batch: CollectionBatch): boolean {
            return batch.rowId === collectionRowId && lastProcessedQuery === batch.query
                && batch.generation === generation && epochCurrent(batch.epoch);
        }
        async function lookUpCollections(batch: CollectionBatch): Promise<void> {
            if (!isCollectionRowCurrent(batch)) return;
            // Typed past (or a navigation settling, or an earlier batch kept): keep it for later, in order.
            unfinishedCollections = unfinishedCollections.filter(isCollectionRowCurrent);
            const visible = searchInput(true);
            if ((visible && visible.value !== batch.query) || searchSuspended || unfinishedCollections.length > 0) {
                unfinishedCollections.push(batch);
                return;
            }
            const signal = liveSearchSignal(batch.query);
            if (signal === false) return;
            let enriched = await prepareResultsWithCollections(batch.results, signal);
            if (!isCollectionRowCurrent(batch)) return;
            // A navigation abort cut it short while the row stands: retry later (answers are remembered).
            if (signal?.aborted) { unfinishedCollections.push(batch); return; }
            enriched = hidden(enriched);
            if (enriched.length > batch.results.length) insertCollectionCards(enriched);
        }
        function resumeCollections(): void {
            if (unfinishedCollections.length === 0) return;
            const visible = searchInput(true);
            if (!visible || visible.value !== lastProcessedQuery) return;
            const batches = unfinishedCollections;
            unfinishedCollections = [];
            for (const batch of batches) queueCollectionLookup(batch, 0);
        }
        function forgetCollections(): void {
            collectionRowId++;
            unfinishedCollections = [];
        }
        async function prepareResultsWithCollections(raw: SeerrMediaItem[], signal: AbortSignal | null): Promise<SeerrMediaItem[]> {
            let results = raw || [];
            if (JE.pluginConfig?.ShowCollectionsInSearch === false) return results;
            try {
                results = await api.addCollections(results, { signal });
            } catch (error) {
                console.debug(`${LOG} Collection addition failed:`, error);
            }
            return withCollectionCards(results);
        }

        // Public modal refresh path. Restrict it to the mounted active query;
        // closing a request modal after leaving search cannot restart that search.
        JE.jellyseerr = {
            async fetchAndRenderResults(query, options = {}) {
                if (!isJellyseerrActive || !searchInput(true) || searchInput(true)?.value !== query) return;
                await fetchAndRenderResults(query, options);
            }
        };

        /** Page 1 for a query, rendered once the viewer pauses typing. */
        async function fetchAndRenderResults(query: string, options: { skipCache?: boolean } = {}): Promise<void> {
            const { skipCache = false } = options;
            // (After a request: the same row again. When that fails its cards stay, as they were already marked.)
            if (skipCache && rowQuery === query && document.querySelector('.jellyseerr-section .card')) return manualRefreshJellyseerrData(query, true);
            lastProcessedQuery = query;
            fetchingQuery = query;
            dropPendingRender();
            forgetCollections();
            resetSearchPagination();
            // Without a Seerr account every search is refused, so none is sent; it may have been linked since (checkUserStatus
            // asks again after a minute, and straight away when nobody could say).
            if (!isJellyseerrActive || !jellyseerrUserFound) {
                await refreshStatus();
                updateIcon();
                if (!jellyseerrUserFound || lastProcessedQuery !== query) { if (fetchingQuery === query) fetchingQuery = null; return; }
            }
            searchDeduplicator = JE.seamlessScroll?.createDeduplicator?.() || null;
            const { title, year } = parseYearedQuery(query);
            // Cancels the previous keystroke's search and collection requests.
            const signal = abortSignal();
            searchSignal = signal;
            const startedGeneration = generation;
            const withRequests = requestsFromNow();
            let data: SearchPage | null = null;
            // (An answer kept from before comes sooner than this and is drawn straight away.)
            const holding = window.setTimeout(() => { if (lastProcessedQuery === query) ui.holdSearchRow?.(); }, 0);
            try {
                data = await api.search(title, 1, { skipCache, signal, throwOnError: true });
            } catch (error) {
                if (isAbortError(error)) return;
                console.warn(`${LOG} Search failed:`, error);
            } finally {
                window.clearTimeout(holding);
                if (fetchingQuery === query) fetchingQuery = null;
            }
            if (lastProcessedQuery !== query || startedGeneration !== generation) return;
            renderWhenQuiet(query, () => renderFirstPage(query, data && { ...data, results: withRequests(data.results) }, year));
        }
        /** (Without `data` page 1 failed: the scroll engine asks for it again in an empty row, then offers a retry.) */
        function renderFirstPage(query: string, data: SearchPage | null, yearFilter: string | null): void {
            let results = filterResultsByYear(data?.results || [], yearFilter);
            rowQuery = query;
            searchCurrentPage = data ? data.page || 1 : 0;
            searchTotalPages = Math.min(data?.totalPages || 1, TMDB_MAX_PAGE);
            searchHasMore = searchCurrentPage < searchTotalPages;
            searchYield.fetched += results.length;
            results = applyFilters(results);
            if (searchDeduplicator) results = searchDeduplicator.filter(results);
            searchYield.rendered += results.length;
            // Even an empty first page gets a row while pages remain: filtering may have removed it all.
            if (results.length > 0 || searchHasMore) ui.renderJellyseerrResults?.(results, query, searchMode === 'seerr', isJellyseerrActive, jellyseerrUserFound);
            else ui.clearInjectedSearchResults?.();
            if (results.length > 0) {
                collectionsSettleAt = performance.now() + COLLECTION_SETTLE_MS;
                collectionQueue = Promise.resolve();
                enrichWithCollections(results, query);
            }
            // The engine fills the row buffer at once, so it starts before the collection lookups compete.
            if (searchHasMore) setupSearchInfiniteScroll(query);
        }
        /** The next page(s), several in parallel when the row's deficit or a low yield calls for it. */
        async function loadMoreSearchResults(query: string, hint?: ScrollHint): Promise<{ pages: number; rendered: number } | undefined> {
            if (searchIsLoading || !searchHasMore || lastProcessedQuery !== query) return undefined;
            if (searchSuspended) return undefined;
            const liveSignal = liveSearchSignal(query);
            if (liveSignal === false) { searchHasMore = false; return undefined; }
            searchIsLoading = true;
            const signal = liveSignal || null;
            const firstPage = searchCurrentPage + 1;
            const { title, year } = parseYearedQuery(query);
            const startedGeneration = generation;
            // (The same search can have started anew: the paging is the new row's then.)
            const rowId = collectionRowId;
            const isCurrent = () => rowId === collectionRowId && lastProcessedQuery === query && startedGeneration === generation;
            const withRequests = requestsFromNow();
            try {
                const found = document.querySelector('.jellyseerr-section .itemsContainer');
                const itemsContainer = found instanceof HTMLElement ? found : null;
                const wantCards = JE.seamlessScroll?.cardsNeeded?.(itemsContainer, hint, 20) || 20;
                const budget = hint?.pageBudget;
                const pageBudget = typeof budget === 'number' && Number.isFinite(budget) ? Math.max(1, budget) : Infinity;
                const count = pagesToLoad(wantCards, searchYield.fetched, searchYield.rendered, searchTotalPages - searchCurrentPage, pageBudget);
                const pages: number[] = [];
                for (let page = firstPage; page < firstPage + count; page++) pages.push(page);
                const settled = await Promise.allSettled(pages.map(page => api.search(title, page, { signal, throwOnError: true })));
                if (!isCurrent()) return undefined;
                // Pages commit in order up to the first failure; a flaky page does not discard the others.
                let results: SeerrMediaItem[] = [];
                let committed = 0;
                let firstError: unknown = null;
                for (let i = 0; i < settled.length; i++) {
                    const outcome = settled[i];
                    if (!outcome) break;
                    if (outcome.status !== 'fulfilled') {
                        if (isAbortError(outcome.reason)) throw outcome.reason;
                        firstError = outcome.reason;
                        break;
                    }
                    results.push(...(outcome.value.results || []));
                    searchCurrentPage = outcome.value.page || pages[i] || searchCurrentPage;
                    if (outcome.value.totalPages) searchTotalPages = Math.min(outcome.value.totalPages, TMDB_MAX_PAGE);
                    committed++;
                }
                if (firstError && committed === 0) throw firstError;
                searchHasMore = searchCurrentPage < searchTotalPages;
                results = filterResultsByYear(results, year);
                searchYield.fetched += results.length;
                results = applyFilters(withRequests(results));
                if (searchDeduplicator) results = searchDeduplicator.filter(results);
                searchYield.rendered += results.length;
                // Keep the cache warm once the viewer reads the row, within the empty-page budget.
                if (hint?.engaged) {
                    const remainingBudget = pageBudget === Infinity ? Infinity : Math.max(0, pageBudget - pages.length);
                    const prefetch = results.length > 0 ? count : Math.min(count, remainingBudget);
                    if (prefetch > 0) prefetchSearchPages(query, prefetch, signal);
                }
                if (results.length > 0 && itemsContainer) {
                    const slices = JE.seamlessScroll?.appendInSlices;
                    if (slices) {
                        const withRequest = (item: SeerrMediaItem): SeerrMediaItem => Object.assign(item, withRequests([item])[0]);
                        // Cards in view go in at once; the rest in short slices, dropped by a new search.
                        const wanted = () => isCurrent() && itemsContainer.isConnected;
                        const rendering = slices(itemsContainer, results, item => createCard(withRequest(item)), {
                            syncCount: JE.seamlessScroll?.cardsInView?.(itemsContainer, { horizontal: true }) ?? 0,
                            isCurrent: wanted
                        });
                        batchRendering = rendering;
                        try {
                            await rendering;
                        } finally {
                            if (batchRendering === rendering) batchRendering = null;
                        }
                        if (!wanted()) return undefined;
                        // (Confirmed while the cards were built: it found neither their results nor all of them on the page.)
                        results.forEach(withRequest);
                    } else {
                        const fragment = document.createDocumentFragment();
                        for (const item of results) {
                            const card = createCard(item);
                            if (card) fragment.appendChild(card);
                        }
                        itemsContainer.appendChild(fragment);
                    }
                    enrichWithCollections(results, query);
                }
                // (A first page that was asked for again and has nothing: no row, as when it says so at once.)
                if (!searchHasMore && firstPage === 1 && results.length === 0) ui.clearInjectedSearchResults?.();
                return { pages: committed, rendered: itemsContainer ? results.length : 0 };
            } catch (error) {
                if (!isAbortError(error)) console.warn(`${LOG} Failed to load more search results:`, error);
                // Roll back so the next load fetches the same pages; a newer search has its own.
                if (isCurrent()) {
                    searchCurrentPage = firstPage - 1;
                    searchHasMore = true;
                }
                throw error; // seamlessScroll's retry handling
            } finally {
                if (rowId === collectionRowId) searchIsLoading = false;
            }
        }
        function setupSearchInfiniteScroll(query: string): void {
            JE.seamlessScroll?.setupInfiniteScroll(searchScrollState, '.jellyseerr-section',
                hint => loadMoreSearchResults(query, hint), () => searchHasMore && !searchSuspended, () => searchIsLoading,
                { horizontal: true, trackSelector: '.itemsContainer', scrollerSelector: '.emby-scroller' });
        }
        /**
         * The refresh button: fresh page 1, cards rebuilt in place. Until it is in, and when it fails, the row stays as it is
         * (`outdated`: when it fails the cards go, they are what another Seerr said).
         */
        async function manualRefreshJellyseerrData(query: string | null, quiet = false, outdated = false): Promise<void> {
            const section = document.querySelector('.jellyseerr-section');
            const itemsContainer = section?.querySelector('.itemsContainer');
            if (!query || !(itemsContainer instanceof HTMLElement)) return;
            console.log(`${LOG} Refreshing data for query: "${query}"`);
            const shown = { query: lastProcessedQuery, page: searchCurrentPage, more: searchHasMore };
            const startedGeneration = generation;
            // (Ends a further page still being asked for; the engine waits.)
            JE.seamlessScroll?.cleanupInfiniteScroll(searchScrollState);
            const signal = searchSignal = abortSignal();
            const superseded = () => startedGeneration !== generation || searchSignal !== signal || lastProcessedQuery !== shown.query || !itemsContainer.isConnected;
            try {
                const { title, year } = parseYearedQuery(query);
                const withRequests = requestsFromNow();
                const data = await api.search(title, 1, { signal, skipCache: true, throwOnError: true });
                let results = await prepareResultsWithCollections(filterResultsByYear(data.results || [], year), signal);
                if (superseded()) return;
                // The rebuilt row carries page 1's collections itself.
                forgetCollections();
                resetSearchPagination();
                searchDeduplicator = JE.seamlessScroll?.createDeduplicator?.() || null;
                results = applyFilters(withRequests(results));
                searchCurrentPage = data.page || 1;
                searchTotalPages = Math.min(data.totalPages || 1, TMDB_MAX_PAGE);
                searchHasMore = searchCurrentPage < searchTotalPages;
                searchDeduplicator?.filter(results);
                ui.releasePosters?.(itemsContainer);
                while (itemsContainer.firstChild) itemsContainer.removeChild(itemsContainer.firstChild);
                for (const item of results) {
                    const card = createCard(item);
                    if (card) itemsContainer.appendChild(card);
                }
                ui.updateJellyseerrResults?.(results, isJellyseerrActive, jellyseerrUserFound, itemsContainer);
                measureAgain(itemsContainer);
                if (searchHasMore) setupSearchInfiniteScroll(query);
                else if (results.length === 0) ui.clearInjectedSearchResults?.(); // no row, as for a search that finds nothing
            } catch (error) {
                if (superseded()) return;
                if (outdated && !isAbortError(error)) { forgetCollections(); resetSearchPagination(); renderFirstPage(query, null, null); return; }
                searchCurrentPage = shown.page;
                searchHasMore = shown.more;
                if (searchHasMore && shown.query) setupSearchInfiniteScroll(shown.query);
                resumeCollections();
                if (isAbortError(error)) return;
                console.warn(`${LOG} Failed to refresh Seerr data:`, error);
                if (!quiet) JE.toast?.(JE.t('discovery_load_failed'), 4000, { failed: true });
            }
        }

        /** Leaves the search row empty and idle (navigation away, emptied box, account change). */
        function teardownRow(): void {
            clearTimer(debounceTimeout);
            debounceTimeout = null;
            dropPendingRender();
            forgetCollections();
            lastProcessedQuery = null;
            rowQuery = null;
            resetSearchMode();
            resetSearchPagination();
            ui.clearInjectedSearchResults?.();
            updateIcon();
        }
        function initializePageObserver(): void {
            const search = (input: HTMLInputElement) => {
                if (!isJellyseerrActive && !statusUnanswered) {
                    teardownRow();
                    return;
                }
                const latestQuery = input.value;
                // Already processed and its row is here or on its way: finish its skipped collections.
                if (latestQuery === lastProcessedQuery && !isRowMissing(latestQuery)) {
                    resumeCollections();
                    return;
                }
                if (searchMode !== 'all') {
                    resetSearchMode();
                    updateIcon();
                }
                void fetchAndRenderResults(latestQuery).catch(error => console.warn(`${LOG} Search failed:`, error));
            };
            const handleSearch = () => {
                const input = searchInput();
                const currentQuery = input ? input.value : null;
                typing.note();
                // Typed past a query whose first page is on its way: abort it now.
                if (fetchingQuery !== null && fetchingQuery !== currentQuery) JE.requestManager?.abortRequest?.('jellyseerr-search');
                if (input && currentQuery?.trim()) {
                    clearTimer(debounceTimeout);
                    debounceTimeout = window.setTimeout(() => search(input), SEARCH_DEBOUNCE_MS);
                } else {
                    teardownRow();
                }
            };
            /** Attaches the input listener once per search input (idempotent). */
            const tryAttachSearchListener = () => {
                updateIcon();
                const input = searchInput();
                if (!input || input.dataset.jellyseerrListener) return;
                console.debug(`${LOG} Search input found, attaching listener.`);
                detachInput();
                input.addEventListener('input', handleSearch);
                input.dataset.jellyseerrListener = 'true';
                // The alphabet picker updates the box shortly after its click.
                const picker = document.querySelector('.alphaPicker');
                const picked = () => { window.setTimeout(() => { if (!stopped) handleSearch(); }, 100); };
                picker?.addEventListener('click', picked);
                detachInput = () => {
                    input.removeEventListener('input', handleSearch);
                    delete input.dataset.jellyseerrListener;
                    picker?.removeEventListener('click', picked);
                };
                // A page that loads with a query already in the box: nobody is typing, so there is nothing to wait for.
                if (input.value.trim()) search(input);
                else teardownRow();
            };
            /** Every navigation: tear the row down off the (visible) search page, else rebuild a lost row. */
            const handleNavigate = () => {
                const input = searchInput(true);
                // (Jellyfin empties the box itself, with no input event, when its address loses the search.)
                if (!input?.value.trim()) { teardownRow(); if (!input) return; }
                tryAttachSearchListener();
                // A view re-render removed the row while the query is unchanged: no input event rebuilds it.
                if (isJellyseerrActive && input.value.trim() && input.value === lastProcessedQuery && isRowMissing(input.value)) {
                    resetSearchPagination();
                    void fetchAndRenderResults(input.value).catch(error => console.warn(`${LOG} Search failed:`, error));
                    return;
                }
                resumeCollections();
            };
            listen(document, 'jellyseerr-manual-refresh', () => {
                // (While a search is on its way the row still is the last one's; that answer is fresh.)
                if (fetchingQuery === null) void manualRefreshJellyseerrData(searchInput()?.value ?? null);
            });
            undo(JE.helpers?.onBodyMutation?.('jellyseerr-search-listener', tryAttachSearchListener, { outsideCards: true }));
            // The search page may already be rendered (direct navigation before init).
            tryAttachSearchListener();
            const onNav = () => {
                searchSuspended = true;
                // Only the latest of overlapping navigations settles.
                clearTimer(navigateSettleTimer);
                navigateSettleTimer = window.setTimeout(() => {
                    searchSuspended = false;
                    handleNavigate();
                    searchScrollState.fill?.();
                }, 200);
            };
            if (JE.helpers?.onNavigate) {
                undo(JE.helpers.onNavigate(onNav));
            } else {
                listen(window, 'popstate', onNav);
                listen(window, 'hashchange', onNav);
            }
        }

        /** Seerr reachability and the account link for the current user; a stale answer is dropped. */
        async function refreshStatus(): Promise<void> {
            const startedGeneration = generation;
            const status = await api.checkUserStatus({ again: statusUnanswered });
            if (startedGeneration !== generation) return;
            isJellyseerrActive = status.active;
            jellyseerrUserFound = status.userFound;
            statusUnanswered = status.reason === 'unreachable';
            console.debug(`${LOG} Status: active=${isJellyseerrActive}, userFound=${jellyseerrUserFound}`);
        }
        function waitForUserAndInitialize(): void {
            const startTime = Date.now();
            const checkForUser = async () => {
                if (stopped) return;
                const client = host.apiClient();
                if (client?.getCurrentUserId?.() && client.accessToken?.()) {
                    console.log(`${LOG} User session found. Initializing...`);
                    await refreshStatus();
                    if (stopped) return;
                    initializePageObserver();
                    // Genre lists for instant discovery (no request when this tab keeps fresh copies).
                    if (isJellyseerrActive && JE.pluginConfig?.JellyseerrShowGenreDiscovery !== false) {
                        void Promise.all([
                            JE.discoveryEntry?.fetchTmdbGenreList?.('tv', {})?.catch(() => undefined),
                            JE.discoveryEntry?.fetchTmdbGenreList?.('movie', {})?.catch(() => undefined)
                        ]).catch(() => undefined);
                    }
                } else if (Date.now() - startTime > USER_WAIT_TIMEOUT_MS) {
                    console.warn(`${LOG} Timed out waiting for user session. Features may be limited.`);
                    initializePageObserver();
                } else {
                    window.setTimeout(() => { void checkForUser(); }, 300);
                }
            };
            void checkForUser();
        }
        /** What the search in the box finds, under the account and the settings of now. */
        async function follow(change?: LiveChange): Promise<void> {
            const mine = ++generation;
            await refreshStatus();
            if (mine !== generation) return;
            updateIcon();
            const query = searchInput(true)?.value;
            if (!isJellyseerrActive || !jellyseerrUserFound || !query?.trim()) { if (change) teardownRow(); return; }
            // The row that is there stays until the new one is: in place, so that it does not scroll back. (New words are in all of it.)
            if (change && !change.words && rowQuery === query && document.querySelector('.jellyseerr-section .card')) await manualRefreshJellyseerrData(query, true, change.answers);
            else await fetchAndRenderResults(query);
        }
        // Another account (or server): the row, the filter and the Seerr status are not its own.
        undo(session?.onUserChange('jellyseerr-search', () => {
            generation++;
            isJellyseerrActive = false;
            jellyseerrUserFound = false;
            statusUnanswered = false;
            teardownRow();
            // After the transition completes (leases taken inside the reset callback are already stale).
            window.setTimeout(() => { if (!stopped) void follow().catch(() => undefined); }, 0);
        }));
        undo(() => {
            stopped = true;
            generation++;
            clearTimer(navigateSettleTimer);
            JE.requestManager?.abortRequest?.('jellyseerr-search');
            teardownRow();
            document.getElementById('jellyseerr-search-icon')?.remove();
            Reflect.deleteProperty(JE, 'jellyseerr');
        });

        ui.addMainStyles?.();
        ui.addSeasonModalStyles?.();
        waitForUserAndInitialize();

        return change => { void follow(change).catch(error => console.warn(`${LOG} Search failed:`, error)); };
    }
}
