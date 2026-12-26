// The state machine behind every Seerr discovery section (genre, tag, network, person, collection):
// processed-page dedup, re-entry guard, abort swap, metrics, error handling and lifecycle wiring,
// plus the pagination machines:
//   'dual-feed'    server-paginated TV + Movie feeds, interleaved, filter/sort, infinite scroll
//   'client-paged' one fetched list chunk-rendered client-side, filter/sort, infinite scroll
//   'one-shot'     a single render, no pagination
import { bindToSession, entryOf, filterOf, type SeerrDiscoveryHost } from '../host-discovery';
import {
    abortError, clampPages, decodeFeedPage, estimateYield, isAbortError, isStatusUnknown, isUserActive, pageRange, planPagesPerFeed, resultKey,
    throwIfAborted, unseenResults, type YieldStats
} from './domain';
import { createClientList } from './client-list';
import { createOpening, newCursor, startCursor, type FeedCursor, type TypedPage } from './first-page';
import { createNavigationRecord } from './navigation-record';
import { inShownOrder, rereadPages } from './reread';
import { createSectionAddress } from './section-address';
import { createSectionChassis } from './section-chassis';
import { sectionEnabled } from './section-loader';
import type { LiveChange } from '../../../core/live';
import type {
    DiscoveryController, DiscoverySpec, FeedKind, FeedPage, FilterMode, ManagedFetchOptions,
    ResolvedFeeds, ScrollHint, ScrollResult, ScrollState, SeerrResult
} from './types';

/** Prefetch per feed stays below the shared 8-slot request pool so demand never queues behind it. */
const MAX_PREFETCH_PER_FEED = 3;
const LOAD_YIELD_COLD = 0.8;
const LOAD_YIELD_FLOOR = 0.05;

export function createDiscoveryController(spec: DiscoverySpec, JE: SeerrDiscoveryHost): DiscoveryController {
    const { key } = spec;
    const logPrefix = `🪼 Jellyfin Enhanced: ${spec.logLabel}:`;
    const sectionSelector = `.jellyseerr-${key}-discovery-section`;
    const isDualFeed = spec.mode === 'dual-feed';
    const isClientPaged = spec.mode === 'client-paged';
    const cardClass = isDualFeed ? 'portraitCard' : 'overflowPortraitCard';
    const pageSize = (spec.mode === 'client-paged' && spec.pageSize) || 40;
    const filter = () => filterOf(JE);
    // The page's own card: a list page's grid uses portraitCard, a detail page's lists overflowPortraitCard.
    const chassis = createSectionChassis(JE, { key, page: isDualFeed ? 'list' : 'detail', personScope: isClientPaged });
    // The section's filters in its page's address; the page itself is its address without them.
    const address = createSectionAddress(JE, spec, isClientPaged);

    // ---- Chassis state (all modes) -------------------------------------------
    const processedPages = new Set<string>();
    // Which page was showing when the navigation started and which one the router showed. The sections can load after
    // the navigation that brought the viewer here (a Person's page reached from a Movie's), so each starts from what
    // discovery-entry.js recorded and keeps its own from then on.
    const navigation = createNavigationRecord(address.pageHash, entryOf(JE).navigationState());
    let currentAbortController: AbortController | null = null;
    let currentRenderingPageKey: string | null = null;
    let initialized = false;
    let disposed = false;
    let pendingFrame = 0;
    /** What the section on the page is about. */
    let heading: { readonly title: string; readonly name?: string | undefined } = { title: '' };
    const disposers: Array<() => void> = [];

    // ---- Pagination state (dual-feed + client-paged) --------------------------
    let isLoading = false;
    let hasMorePages = true;
    const scrollState: ScrollState = { activeScrollObserver: null };
    const cursors: Record<FeedKind, FeedCursor> = { tv: newCursor(), movie: newCursor() };
    // Items fetched vs cards rendered (after library/hidden/dedup filtering); sizes parallel loads.
    const yieldStats: YieldStats = { fetched: 0, rendered: 0 };
    let lastBatchPages = 0;
    let lastBatchRendered = -1;
    // Bumped on every sort / filter change and cleanup: an older batch must not write counters.
    let loadGeneration = 0;
    // isLoading belongs to whichever load set it last; a stale finally must not release a newer flag.
    let loadingOwner = 0;
    const takeLoading = () => { isLoading = true; return ++loadingOwner; };
    const releaseLoading = (owner: number) => { if (loadingOwner === owner) isLoading = false; };
    let currentFeeds: ResolvedFeeds | null = null;
    let cachedTvResults: SeerrResult[] = [];
    let cachedMovieResults: SeerrResult[] = [];
    // What the section shows, so TMDB's overlapping pages render once. Marked after rendering:
    // a batch that fails to build must come back on retry.
    const shownResults = new Map<string, SeerrResult>();
    const clientList = createClientList(JE, { key, pageSize, cardClass });

    const managed = (path: string, options?: ManagedFetchOptions) => filter().fetchWithManagedRequest(path, key, options);
    const itemsContainerNow = () => document.querySelector<HTMLElement>(`${sectionSelector} .itemsContainer`);

    const isEnabled = (): boolean => sectionEnabled(JE.pluginConfig, spec.configKey, spec.defaultEnabled !== false);
    function resetPagination(): void {
        Object.assign(cursors.tv, newCursor());
        Object.assign(cursors.movie, newCursor());
        yieldStats.fetched = 0;
        yieldStats.rendered = 0;
        lastBatchPages = 0;
        lastBatchRendered = -1;
    }
    function endMeasurement(): void {
        if (JE.requestManager?.metrics?.enabled) JE.requestManager.endMeasurement?.(`${key}-discovery`);
    }
    function markProcessed(pageKey: string): void {
        processedPages.add(pageKey);
        endMeasurement();
    }

    // ---- dual-feed ------------------------------------------------------------
    /** One feed page. `tolerant` turns a failure into a failed empty page (initial render only). */
    async function fetchFeedPage(kind: FeedKind, feedId: number, page: number, signal: AbortSignal | undefined,
        tolerant = false, onFresh?: (page: FeedPage) => void): Promise<FeedPage> {
        try {
            throwIfAborted(signal);
            if (spec.mode !== 'dual-feed' || !currentFeeds) throw abortError();
            // The page, then what the section's controls ask for (the order, then the further filters).
            const request = address.feed(spec.buildDiscoverPath(kind, feedId, currentFeeds), page, kind);
            const read = (response: unknown) => request.keep(decodeFeedPage(response));
            const response = await managed(request.path, { signal, check: decodeFeedPage, onFresh: onFresh && (fresh => onFresh(read(fresh))) });
            throwIfAborted(signal);
            return read(response);
        } catch (error) {
            if (isAbortError(error) || !tolerant) throw error;
            // The caller keeps the feed open so the engine re-fetches page 1 instead of ending it.
            return { results: [], failed: true };
        }
    }
    /** Warms the request cache; errors surface (with retry) when the page is actually needed. */
    function prefetchAhead(filterMode: string, pagesPerFeed: number, signal: AbortSignal | undefined): void {
        const feeds = currentFeeds;
        if (!feeds) return;
        const count = Math.max(1, Math.min(MAX_PREFETCH_PER_FEED, pagesPerFeed));
        const warm = (kind: FeedKind, id: number, ahead: number) => {
            for (const page of pageRange(cursors[kind].page + ahead, 1, cursors[kind].total)) {
                void fetchFeedPage(kind, id, page, signal).catch(() => { /* retried on demand */ });
            }
        };
        // A page of each feed in turn: the next batch needs the same page of both.
        for (let ahead = 1; ahead <= count; ahead++) {
            if (feeds.tvId && (filterMode === 'mixed' || filterMode === 'tv') && cursors.tv.hasMore) warm('tv', feeds.tvId, ahead);
            if (feeds.movieId && (filterMode === 'mixed' || filterMode === 'movies') && cursors.movie.hasMore) warm('movie', feeds.movieId, ahead);
        }
    }
    function updateHasMorePages(mode: string): void {
        if (mode === 'tv') hasMorePages = cursors.tv.hasMore;
        else if (mode === 'movies') hasMorePages = cursors.movie.hasMore;
        else hasMorePages = cursors.tv.hasMore || cursors.movie.hasMore;
    }
    /** Page 1 renders every type: the filter hides by class, and All must not find a type missing. */
    const interleavedResults = () => filter().interleaveArrays(cachedTvResults, cachedMovieResults);
    /** Page 1 of each feed; `drawn` is called when they are in the page. One from an earlier visit is corrected after that. */
    function pageOneFetches(feeds: ResolvedFeeds, signal: AbortSignal): { fetches: Array<Promise<TypedPage>>; drawn(): void; current(pages: readonly TypedPage[]): TypedPage[] } {
        // Cards that changed are drawn again where they are; nothing else moves, so titles that are new follow at the end.
        const opening = createOpening<FeedPage>(({ results }) => {
            const itemsContainer = itemsContainerNow();
            if (signal.aborted || !itemsContainer) return;
            filter().correctCards(itemsContainer, results, { cardClass });
            const unseen = unseenResults(results, shownResults);
            itemsContainer.appendChild(createCardsFragment(unseen));
            markShown(unseen);
        });
        const withRequests = JE.jellyseerrAPI?.answerFromNow?.(), open = (kind: FeedKind, id: number | null) => id
            ? [fetchFeedPage(kind, id, 1, signal, true, opening.corrected).then((data): TypedPage => ({ kind, data }))] : [];
        return { fetches: [...open('tv', feeds.tvId), ...open('movie', feeds.movieId)], drawn: opening.drawn, current: pages => (withRequests ? pages.map(page => ({ ...page, data: withRequests(page.data) })) : [...pages]) };
    }
    /** Applies page 1 of each feed. @returns Whether any feed failed */
    function commitPageOne(pages: readonly TypedPage[]): boolean {
        for (const { kind, data } of pages) {
            if (kind === 'tv') cachedTvResults = data.results;
            else cachedMovieResults = data.results;
            startCursor(cursors[kind], data);
        }
        return pages.some(({ data }) => data.failed);
    }

    const createCardsFragment = (results: SeerrResult[]) => filter().createCardsFragment(results, { cardClass });
    function markShown(results: readonly SeerrResult[]): void {
        for (const item of results) shownResults.set(resultKey(item), item);
    }

    // ---- client-paged ---------------------------------------------------------
    async function loadMoreClientPaged(hint?: ScrollHint): Promise<ScrollResult | void> {
        if (isLoading || !hasMorePages || !clientList.fetched()) return undefined;
        isLoading = true;
        const epoch = clientList.epoch();
        try {
            const itemsContainer = itemsContainerNow();
            const chunk = Math.max(pageSize, JE.seamlessScroll?.cardsNeeded?.(itemsContainer, hint, pageSize) || pageSize);
            const before = clientList.drawn();
            hasMorePages = await clientList.append(itemsContainer, filter().getFilterMode(key), chunk, currentAbortController?.signal) ?? hasMorePages;
            return { pages: 1, rendered: clientList.drawn() - before };
        } catch (error) {
            if (isAbortError(error)) return undefined;
            console.error(`${logPrefix} Error loading more items:`, error);
            throw error; // Re-throw for the scroll engine's retry handling.
        } finally {
            isLoading = false;
            // A filter / sort change re-armed the engine during the build, found isLoading set and stopped.
            if (epoch !== clientList.epoch()) scrollState.fill?.();
        }
    }
    /** Takes away the places held for a first page that was still being asked for. */
    function clearHeld(itemsContainer: HTMLElement | null): void {
        if (itemsContainer) JE.discoverySection?.clearPlaceholders?.(itemsContainer);
    }
    /** Says so when the filters leave the type shown with nothing, or takes that note away again. */
    function sayIfEmpty(itemsContainer: HTMLElement | null): void {
        if (!itemsContainer) return;
        if (!hasMorePages) clearHeld(itemsContainer);
        filter().noteIfEmpty(key, itemsContainer, hasMorePages);
    }
    /**
     * Fetches the next server page(s) for the active mode, several per feed in parallel when the
     * buffer deficit (or a low post-filter yield) calls for it, then prefetches the ones after.
     */
    async function loadMoreDualFeed(hint?: ScrollHint): Promise<ScrollResult | void> {
        const feeds = currentFeeds;
        if (isLoading || !hasMorePages || !feeds || (!feeds.tvId && !feeds.movieId)) return undefined;
        const filterMode = filter().getFilterMode(key);
        const generation = loadGeneration;
        const owner = takeLoading();
        const previous = {
            tv: { ...cursors.tv }, movie: { ...cursors.movie }, tvResults: cachedTvResults, movieResults: cachedMovieResults
        };
        try {
            const signal = currentAbortController?.signal;
            const itemsContainer = itemsContainerNow();
            const needTv = !!feeds.tvId && (filterMode === 'mixed' || filterMode === 'tv') && cursors.tv.hasMore;
            let needMovies = !!feeds.movieId && (filterMode === 'mixed' || filterMode === 'movies') && cursors.movie.hasMore;
            // With less budget left than feeds, fetch one so the empty-page valve is exact.
            const pageBudget = Number.isFinite(hint?.pageBudget) ? Math.max(0, hint?.pageBudget ?? 0) : Infinity;
            if (needTv && needMovies && pageBudget < 2) needMovies = false;
            const feedCount = (needTv ? 1 : 0) + (needMovies ? 1 : 0);
            if (feedCount === 0) { hasMorePages = false; sayIfEmpty(itemsContainer); return undefined; }

            const wantCards = JE.seamlessScroll?.cardsNeeded?.(itemsContainer, hint, 40) || 40;
            const yieldRatio = estimateYield(yieldStats, LOAD_YIELD_COLD, LOAD_YIELD_FLOOR);
            const pagesPerFeed = planPagesPerFeed({ wantCards, feedCount, yieldRatio, lastBatchRendered, lastBatchPages, pageBudget });
            console.debug(`${logPrefix} load: deficit=${Math.round(hint?.deficitPx || 0)}px want=${wantCards} yield=${yieldRatio.toFixed(2)} pagesPerFeed=${pagesPerFeed} budget=${pageBudget}`);

            const tvPages = needTv ? pageRange(cursors.tv.page + 1, pagesPerFeed, cursors.tv.total) : [];
            const moviePages = needMovies ? pageRange(cursors.movie.page + 1, pagesPerFeed, cursors.movie.total) : [];
            if (tvPages.length === 0 && moviePages.length === 0) {
                cursors.tv.hasMore &&= cursors.tv.page < cursors.tv.total;
                cursors.movie.hasMore &&= cursors.movie.page < cursors.movie.total;
                updateHasMorePages(filterMode);
                if (!hasMorePages) sayIfEmpty(itemsContainer);
                return { pages: 0, rendered: 0 };
            }
            const pagesFetched = tvPages.length + moviePages.length, withRequests = JE.jellyseerrAPI?.answerFromNow?.();
            const fetchAll = (kind: FeedKind, id: number | null, pages: readonly number[]) =>
                Promise.allSettled(id ? pages.map(page => fetchFeedPage(kind, id, page, signal)) : []);
            const [tvSettled, movieSettled] = await Promise.all([fetchAll('tv', feeds.tvId, tvPages), fetchAll('movie', feeds.movieId, moviePages)]);
            if (signal?.aborted) return undefined;
            // Sort / filter changed in flight: the pages are cached for reuse, the bookkeeping is stale.
            if (generation !== loadGeneration) return undefined;

            // Commit each feed's pages in order up to its first failure: a flaky upstream must not
            // throw away the pages that arrived. The cursor stops before it, so it is re-fetched next.
            const failures: unknown[] = [];
            let committedPages = 0;
            const commit = (kind: FeedKind, settled: Array<PromiseSettledResult<FeedPage>>, pages: readonly number[]) => {
                const rows: SeerrResult[] = [];
                const cursor = cursors[kind];
                for (const [index, outcome] of settled.entries()) {
                    if (outcome.status !== 'fulfilled') {
                        if (isAbortError(outcome.reason)) throw outcome.reason;
                        failures.push(outcome.reason);
                        break;
                    }
                    rows.push(...(withRequests ? withRequests(outcome.value) : outcome.value).results);
                    cursor.total = clampPages(outcome.value.totalPages);
                    cursor.page = pages[index] ?? cursor.page;
                    cursor.hasMore = cursor.page < cursor.total;
                    committedPages++;
                }
                return rows;
            };
            const newTvResults = commit('tv', tvSettled, tvPages);
            if (newTvResults.length > 0) cachedTvResults = [...cachedTvResults, ...newTvResults];
            const newMovieResults = commit('movie', movieSettled, moviePages);
            if (newMovieResults.length > 0) cachedMovieResults = [...cachedMovieResults, ...newMovieResults];
            if (failures.length > 0) {
                if (committedPages === 0) throw failures[0]; // Nothing arrived: the engine retries with backoff.
                console.debug(`${logPrefix} ${committedPages} of ${pagesFetched} page(s) arrived; the rest will be retried on the next load`, failures[0]);
            }

            updateHasMorePages(filterMode);
            lastBatchPages = pagesPerFeed;
            let itemsToAdd: SeerrResult[] = filterMode === 'tv' ? newTvResults
                : filterMode === 'movies' ? newMovieResults
                : filter().interleaveArrays(newTvResults, newMovieResults);
            yieldStats.fetched += itemsToAdd.length;
            lastBatchRendered = 0;
            itemsToAdd = unseenResults(itemsToAdd, shownResults);
            if (itemsToAdd.length > 0 || failures.length === 0) clearHeld(itemsContainer);

            if (itemsContainer && itemsToAdd.length > 0) {
                // Resolves (and the engine measures) only once every card is in; a sort change or
                // navigation aborts the signal and drops the cards not in yet.
                const rendering = filter().appendCards(itemsContainer, itemsToAdd, {
                    cardClass, isCurrent: () => !signal?.aborted
                });
                ensureFilterControl(itemsContainer);
                const rendered = await rendering;
                // Given up for a new order or page: what is shown is no longer this batch's to say.
                if (signal?.aborted) return undefined;
                markShown(itemsToAdd);
                // A filter change during the build started fresh statistics; these counts are the old mode's.
                if (generation !== loadGeneration) return { pages: committedPages, rendered };
                yieldStats.rendered += rendered;
                lastBatchRendered = rendered;
            }
            if (!hasMorePages) sayIfEmpty(itemsContainer);
            // Keep the cache warm: twice as deep after a productive batch; after an empty one only
            // what the remaining empty-page budget still allows.
            const remainingBudget = pageBudget === Infinity ? Infinity : Math.max(0, pageBudget - pagesFetched);
            const prefetchPerFeed = lastBatchRendered > 0
                ? pagesPerFeed * 2
                : Math.min(pagesPerFeed, Math.floor(remainingBudget / feedCount));
            if (prefetchPerFeed > 0) prefetchAhead(filterMode, prefetchPerFeed, signal);
            return { pages: committedPages, rendered: lastBatchRendered };
        } catch (error) {
            if (generation === loadGeneration) {
                // Roll the batch back so the retry fetches and renders the same pages.
                Object.assign(cursors.tv, previous.tv);
                Object.assign(cursors.movie, previous.movie);
                cachedTvResults = previous.tvResults;
                cachedMovieResults = previous.movieResults;
                updateHasMorePages(filterMode);
            }
            if (isAbortError(error)) return undefined;
            console.error(`${logPrefix} Error loading more items:`, error);
            throw error; // Re-throw for the scroll engine's retry handling.
        } finally {
            releaseLoading(owner);
            // A filter change re-armed the engine during this load, found isLoading true and stopped.
            if (generation !== loadGeneration) scrollState.fill?.();
        }
    }
    const loadMoreItems = (hint?: ScrollHint) => isClientPaged ? loadMoreClientPaged(hint) : loadMoreDualFeed(hint);
    function setupInfiniteScroll(): void {
        filter().setupInfiniteScroll(scrollState, sectionSelector, loadMoreItems, () => hasMorePages, () => isLoading, {
            onGiveUp: () => clearHeld(itemsContainerNow())
        });
    }
    function cleanupScrollObserver(): void { filter().cleanupScrollObserver(scrollState); }

    const createSectionContainer = (about: typeof heading, showFilter: boolean): HTMLElement => {
        heading = about;
        return chassis.createSectionContainer(about.title, showFilter, handleFilterChange, () => { void handleSortChange(); }, about.name);
    };
    /** Ends what is under way for the page and gives what comes now a signal of its own. */
    function takeOver(): AbortController {
        currentAbortController?.abort();
        const controller = new AbortController();
        bindToSession(JE, controller);
        currentAbortController = controller;
        return controller;
    }

    function redrawClientPaged(itemsContainer: HTMLElement, mode: string): void {
        hasMorePages = clientList.restart(itemsContainer, mode);
        cleanupScrollObserver();
        if (hasMorePages) setupInfiniteScroll();
        filter().noteIfEmpty(key, itemsContainer, hasMorePages);
    }
    /** While the list is being replaced, what is on screen stays (dimmed, taking no pointer or keys) until the new page is in. */
    function replacing(list: HTMLElement, on: boolean): void {
        if (on) list.setAttribute('aria-busy', 'true'); else list.removeAttribute('aria-busy');
        list.inert = on;
        JE.discoveryBusy?.show?.();
    }
    /** dual-feed re-fetches page 1 with the new sortBy; client-paged re-sorts its cached list. */
    async function handleSortChange(): Promise<void> {
        // (Also a further filter's change: the Filters menu reloads through here.)
        address.write();
        const itemsContainer = itemsContainerNow();
        if (isClientPaged) return itemsContainer ? redrawClientPaged(itemsContainer, filter().getFilterMode(key)) : undefined;
        const feeds = currentFeeds;
        if (!itemsContainer || !feeds || (!feeds.tvId && !feeds.movieId)) return;
        const empty = () => { JE.jellyseerrUI?.releasePosters?.(itemsContainer); itemsContainer.replaceChildren(); };
        replacing(itemsContainer, true);
        cleanupScrollObserver();

        loadGeneration++;
        resetPagination();
        // This re-fetch owns the loading flag until its page 1 lands, so a filter change meanwhile
        // can't start page 2 ahead of it. Its own staleness is its abort signal; the generation only
        // says whether a filter change means the engine needs waking afterwards.
        const generation = loadGeneration;
        let owner = 0;
        cachedTvResults = [];
        cachedMovieResults = [];
        shownResults.clear();

        const controller = takeOver();
        const { signal } = controller;
        const { fetches, drawn, current } = pageOneFetches(feeds, signal);
        try {
            owner = takeLoading();
            const results = await Promise.all(fetches);
            // Superseded (another sort change, navigation): nothing here is ours.
            if (signal.aborted) return;
            empty();
            // Read the filter at commit time; it may have changed meanwhile.
            const filterMode = filter().getFilterMode(key);
            commitPageOne(current(results));
            updateHasMorePages(filterMode);
            const displayResults = interleavedResults();
            if (displayResults.length > 0) {
                const fragment = createCardsFragment(displayResults);
                yieldStats.fetched += displayResults.length;
                yieldStats.rendered += fragment.childNodes.length;
                itemsContainer.appendChild(fragment);
                markShown(displayResults);
            }
            drawn();
            filter().applyFilterVisibility(itemsContainer, filterMode);
            if (hasMorePages) setupInfiniteScroll();
            filter().noteIfEmpty(key, itemsContainer, hasMorePages);
        } catch (error) {
            if (!isAbortError(error)) {
                // (The old cards are not left as if they were the new.)
                empty();
                console.error(`${logPrefix} Sort change error:`, error);
            }
        } finally {
            // (A later re-fetch keeps the mark.)
            if (currentAbortController === controller || !currentAbortController) {
                replacing(itemsContainer, false);
            }
            releaseLoading(owner);
            // A filter change re-armed the engine while page 1 was in flight; wake it.
            if (generation !== loadGeneration) scrollState.fill?.();
        }
    }
    function handleFilterChange(newMode: FilterMode): void {
        address.write();
        const itemsContainer = itemsContainerNow();
        if (!itemsContainer) return;
        if (isClientPaged) return redrawClientPaged(itemsContainer, newMode);
        filter().applyFilterVisibility(itemsContainer, newMode);
        // A batch still in flight belongs to the old mode: retire its bookkeeping.
        loadGeneration++;
        yieldStats.fetched = 0;
        yieldStats.rendered = 0;
        lastBatchPages = 0;
        lastBatchRendered = -1;
        updateHasMorePages(newMode);
        if (hasMorePages) setupInfiniteScroll();
        // (A list being asked for again says it itself, once its page 1 is in.)
        if (itemsContainer.getAttribute('aria-busy') !== 'true') sayIfEmpty(itemsContainer);
    }
    /** dual-feed targets list pages, the other modes detail pages. */
    function waitForPageReady(signal?: AbortSignal): Promise<HTMLElement | null> {
        return filter().waitForPageReady(signal, {
            type: isDualFeed ? 'list' : 'detail',
            getView: navigation.shownNow, isStalePage: navigation.isStale
        });
    }
    /** Adds the All / Movies / Series control once both media types have appeared. */
    function ensureFilterControl(itemsContainer: HTMLElement): void {
        if (!isDualFeed) return;
        const header = itemsContainer.closest(sectionSelector)?.querySelector('.jellyseerr-discovery-header');
        // (A type its page's address asked for is shown on the tabs from the start, where both feeds exist.)
        const typed = filter().getFilterMode(key) !== 'mixed' && !!currentFeeds?.tvId && !!currentFeeds.movieId;
        if (!header || !(typed || filter().hasBothTypes(cachedTvResults, cachedMovieResults))) return;
        filter().addFilterControl(header, key, handleFilterChange);
    }
    async function renderDualFeed(id: string, signal: AbortSignal, pageKey: string): Promise<void> {
        if (spec.mode !== 'dual-feed') return;
        // The page wait runs alongside the resolution on its own controller: an early exit must
        // stop its polling rather than leave it running until the next navigation.
        const pageReadyAbort = new AbortController();
        const stopPageWait = () => pageReadyAbort.abort();
        signal.addEventListener('abort', stopPageWait, { once: true });
        const pageReadyPromise = waitForPageReady(pageReadyAbort.signal);

        const resolved = await spec.resolveFeeds({ id, signal }).catch((error: unknown) => { stopPageWait(); throw error; });
        if (signal.aborted) return;
        if (!resolved || (!resolved.tvId && !resolved.movieId)) { stopPageWait(); return; }

        resetPagination();
        isLoading = false;
        hasMorePages = true;
        loadGeneration++;
        const feeds: ResolvedFeeds = { ...resolved, tvId: resolved.tvId || null, movieId: resolved.movieId || null };
        currentFeeds = feeds;
        cachedTvResults = [];
        cachedMovieResults = [];
        shownResults.clear();
        // The section starts on what its page's address says (else on defaults) before page 1 is asked for: the order
        // and the further filters are part of that request.
        address.start(!!(feeds.tvId && feeds.movieId));

        // (No prefetch alongside page 1: extra requests slow it down at Seerr, and the engine's
        // first fill fetches pages 2-3 the moment page 1 has rendered.)
        const { fetches, drawn, current } = pageOneFetches(feeds, signal);
        // A navigation aborting the render returns before Promise.all handles these; without this
        // their AbortError surfaced as an unhandled rejection (only an abort can reject them).
        fetches.forEach(fetch => { fetch.catch(() => { /* handled by Promise.all below */ }); });

        // Show the section as soon as the page can hold it: the header goes in now and the cards
        // stream in when page 1 lands, so the first visit doesn't sit on a blank page.
        const listPage = await pageReadyPromise;
        signal.removeEventListener('abort', stopPageWait);
        if (signal.aborted) return;
        let section: HTMLElement | null = null;
        let itemsContainer: HTMLElement | null = null;
        if (listPage) {
            document.querySelector(sectionSelector)?.remove();
            const built = createSectionContainer(resolved, false);
            // (The kinds its feeds have, for the filters that are one kind's own: a content rating.)
            built.querySelector('.jellyseerr-discovery-header')?.setAttribute('data-je-kinds', [feeds.movieId ? 'movie' : '', feeds.tvId ? 'tv' : ''].filter(Boolean).join(','));
            if (chassis.place(listPage, built)) {
                section = built;
                itemsContainer = built.querySelector<HTMLElement>('.itemsContainer');
                // The section's place is held from now on; the cards land in these boxes.
                itemsContainer?.appendChild(chassis.placeholders(cardClass));
                chassis.keepAttached(built, listPage, signal, navigation.shownNow);
            }
        }
        // A failure here tears the section down only while this render still owns it: an abort means
        // a sort change took it over or a cleanup removed it, and removing it would delete a successor's.
        let fetchResults: TypedPage[];
        try {
            fetchResults = await Promise.all(fetches);
        } catch (error) {
            if (!signal.aborted) section?.remove();
            throw error;
        }
        if (signal.aborted) return;

        const anyFailed = commitPageOne(current(fetchResults));
        // (A type its page's address asked for: page 1 of both kinds goes in with the other kind hidden, as choosing it
        // does, and its own feed is read on from there even when its page 1 came back empty.)
        const filterMode = filter().getFilterMode(key);
        updateHasMorePages(filterMode);
        const displayResults = interleavedResults();
        if (!section || !itemsContainer) return;
        if (filterMode !== 'mixed') filter().applyFilterVisibility(itemsContainer, filterMode);
        // An empty page 1 is not an empty feed: the parental, in-library and hidden filters can strip
        // a page bare while later pages hold titles. Give up only when the feed says nothing is left.
        // (Narrowed by the filters its address gave, it stays, to say nothing matches them.)
        const fragment = createCardsFragment(displayResults);
        const narrowed = filter().hasMoreFilters(key);
        // A failed first page is retried by the scroll engine: the held places stay until it lands or gives up,
        // or until there are cards to see instead.
        const inSight = fragment.querySelector(filterMode === 'mixed' ? '.card' : `.card[data-media-type="${filterMode === 'tv' ? 'tv' : 'movie'}"]`);
        if (!anyFailed || inSight) clearHeld(itemsContainer);
        if (fragment.childNodes.length === 0 && !anyFailed && !hasMorePages && !narrowed) {
            section.remove();
            return;
        }
        ensureFilterControl(itemsContainer);
        yieldStats.fetched += displayResults.length;
        yieldStats.rendered += fragment.childNodes.length;
        itemsContainer.appendChild(fragment);
        markShown(displayResults);
        drawn();
        if (hasMorePages) setupInfiniteScroll();
        // Filters its address gave: the line of what is set, or the note that nothing matches them.
        if (narrowed) filter().noteIfEmpty(key, itemsContainer, hasMorePages);
        markProcessed(pageKey);
    }
    async function renderClientPaged(id: string, signal: AbortSignal, pageKey: string): Promise<void> {
        if (spec.mode !== 'client-paged') return;
        const withRequests = JE.jellyseerrAPI?.answerFromNow?.(), resolved = await spec.resolveItems({ id, signal });
        if (signal.aborted) return;
        if (!resolved || resolved.items.length === 0) return;
        clientList.take(resolved.items, withRequests);
        const hasBoth = filter().resultHasBothTypes(resolved.items);
        // The section starts on what its page's address says (else on defaults); the type only where the tabs are offered.
        address.start(hasBoth);
        // (Further filters its address gave: what they keep is shown, even nothing, said so below.)
        const narrowed = filter().hasMoreFilters(key);

        const detailSection = await waitForPageReady(signal);
        if (signal.aborted) return;
        if (!detailSection) {
            console.debug(`${logPrefix} Could not find detail section to insert into`);
            return;
        }
        document.querySelector(sectionSelector)?.remove();
        const section = createSectionContainer(resolved, hasBoth);
        const itemsContainer = section.querySelector<HTMLElement>('.itemsContainer');
        const { fragment, more } = clientList.start(filter().getFilterMode(key));
        if (!itemsContainer || (fragment.childNodes.length === 0 && !narrowed)) {
            console.debug(`${logPrefix} No cards created from results`);
            return;
        }
        const cardCount = fragment.childNodes.length;
        itemsContainer.appendChild(fragment);
        hasMorePages = more;
        chassis.place(detailSection, section);
        console.debug(`${logPrefix} Section added with ${cardCount} cards`);
        if (hasMorePages) setupInfiniteScroll();
        if (narrowed) filter().noteIfEmpty(key, itemsContainer, hasMorePages);
        markProcessed(pageKey);
    }
    /** Offers a retry when a discovery fails before the scroll engine has cards to offer one on. */
    async function showRetry(signal: AbortSignal): Promise<void> {
        const status = await JE.jellyseerrAPI?.checkUserStatus?.(), pageReady = isStatusUnknown(status) || isUserActive(status) ? await waitForPageReady(signal) : null;
        if (signal.aborted || !pageReady) return;
        document.querySelector(sectionSelector)?.remove();
        let retrying = false;
        const section = chassis.buildRetrySection(() => {
            if (signal.aborted || retrying) return;
            retrying = true;
            // render() starts a fresh controller and repeats the lookup; failures were not cached as empty, or are asked again here.
            void JE.jellyseerrAPI?.checkUserStatus?.({ again: true }); void render().finally(() => section.remove());
        });
        if (chassis.placeInPage(pageReady, section) && spec.mode === 'dual-feed') chassis.keepAttached(section, pageReady, signal, navigation.shownNow);
        signal.addEventListener('abort', () => section.remove(), { once: true });
    }
    async function render(): Promise<void> {
        const id = disposed ? null : spec.getIdFromUrl();
        if (!id) return;
        const pageKey = spec.pageKey ? spec.pageKey(id) : `${key}-${id}-${address.pageHash()}`;
        if (processedPages.has(pageKey)) return;
        if (currentRenderingPageKey === pageKey) return;
        if (!isEnabled()) return;
        currentRenderingPageKey = pageKey;
        const controller = takeOver();
        const { signal } = controller;
        if (JE.requestManager?.metrics?.enabled) JE.requestManager.startMeasurement?.(`${key}-discovery`);
        try {
            if (spec.mode === 'dual-feed') {
                await renderDualFeed(id, signal, pageKey);
            } else if (spec.mode === 'client-paged') {
                await renderClientPaged(id, signal, pageKey);
            } else {
                const rendered = await spec.renderOneShot({ id, pageKey, signal, waitForPageReady });
                if (signal.aborted) return;
                if (rendered) markProcessed(pageKey);
            }
        } catch (error) {
            // Not marked as processed, so a retry is possible.
            if (isAbortError(error)) {
                console.debug(`${logPrefix} Request aborted`);
                return;
            }
            console.error(`${logPrefix} Error rendering ${key} discovery:`, error);
            if (!signal.aborted) await showRetry(signal);
        } finally {
            // An aborted render can settle after its successor started and must not clear its key.
            if (currentAbortController === controller) {
                currentRenderingPageKey = null;
                // Only the session ends a render without replacing it: nothing of it may stay.
                if (signal.aborted) cleanup();
            }
        }
    }
    // ---- after a change of the settings ----------------------------------------
    async function rereadFeeds(feeds: ResolvedFeeds, signal: AbortSignal): Promise<void> {
        const withRequests = JE.jellyseerrAPI?.answerFromNow?.(), read = (kind: FeedKind, id: number | null) =>
            id ? rereadPages(cursors[kind], page => fetchFeedPage(kind, id, page, signal, true), signal) : [];
        const [tv, movie] = await Promise.all([read('tv', feeds.tvId), read('movie', feeds.movieId)]);
        [cachedTvResults, cachedMovieResults] = withRequests ? [withRequests({ results: tv }).results, withRequests({ results: movie }).results] : [tv, movie];
        const now = inShownOrder(shownResults, interleavedResults());
        shownResults.clear();
        markShown(now);
    }
    /** Asks again what the page is about, and with `answers` for what is shown. False: the section is not what it was. */
    async function reread(id: string, signal: AbortSignal, answers: boolean): Promise<boolean> {
        if (spec.mode === 'client-paged') {
            const withRequests = JE.jellyseerrAPI?.answerFromNow?.(), resolved = await spec.resolveItems({ id, signal });
            if (!resolved?.items.length) return false;
            clientList.take(resolved.items, withRequests);
            heading = resolved;
        } else if (spec.mode === 'dual-feed') {
            const resolved = await spec.resolveFeeds({ id, signal });
            const feeds = currentFeeds;
            if (!resolved || !feeds || (resolved.tvId || null) !== feeds.tvId || (resolved.movieId || null) !== feeds.movieId || resolved.tvSource !== feeds.tvSource) return false;
            heading = resolved;
            if (answers) await rereadFeeds(feeds, signal);
        }
        return true;
    }
    async function follow(change: LiveChange): Promise<void> {
        if (!initialized || disposed) return;
        const section = document.querySelector<HTMLElement>(sectionSelector);
        const itemsContainer = section?.querySelector<HTMLElement>('.itemsContainer');
        const id = spec.getIdFromUrl();
        if (!isEnabled() || !id || !section || !itemsContainer || processedPages.size === 0) {
            cleanup();
            return render();
        }
        if (spec.mode === 'one-shot') {
            // The new one takes the place of the one there.
            processedPages.clear();
            spec.onCleanup?.();
            await render();
            if (section.isConnected && processedPages.size === 0 && currentRenderingPageKey === null) cleanup();
            return;
        }
        // (A list being asked for again in a new order has nothing to go by yet: this asks in its place.)
        const answers = change.answers || itemsContainer.getAttribute('aria-busy') === 'true';
        loadGeneration++;
        cleanupScrollObserver();
        const { signal } = takeOver();
        const owner = takeLoading();
        let known = true;
        try {
            if (answers || change.words) known = await reread(id, signal, answers);
        } catch (error) {
            if (!isAbortError(error)) console.error(`${logPrefix} Error after a change of the settings:`, error);
            known = false;
        } finally {
            releaseLoading(owner);
        }
        if (signal.aborted) return;
        if (!known) {
            cleanup();
            return render();
        }
        replacing(itemsContainer, false);
        const mode = filter().getFilterMode(key);
        if (isClientPaged) hasMorePages = clientList.align(itemsContainer, mode);
        else {
            filter().correctCards(itemsContainer, [...shownResults.values()], { cardClass, whole: true });
            updateHasMorePages(mode);
        }
        if (!hasMorePages && !filter().hasMoreFilters(key) && !itemsContainer.querySelector('.card')) {
            cleanup();
            return;
        }
        chassis.renewHeader(section, heading.title, handleFilterChange, () => { void handleSortChange(); }, heading.name);
        ensureFilterControl(itemsContainer);
        if (hasMorePages) setupInfiniteScroll();
        filter().noteIfEmpty(key, itemsContainer, hasMorePages);
    }

    /** Aborts in-flight work and resets state. Runs on every navigation and identity change. */
    function cleanup(): void {
        loadGeneration++;
        // Leaving the route: take the section along, so a page element the router reuses for the
        // next route never shows the previous one's.
        document.querySelectorAll(sectionSelector).forEach(element => element.remove());
        JE.discoveryMenu?.closeOrphan?.();
        currentAbortController?.abort();
        currentAbortController = null;
        // The section is gone; the root-less call sweeps every poster no longer in the document.
        JE.jellyseerrUI?.releasePosters?.();
        if (spec.mode !== 'one-shot') cleanupScrollObserver();
        processedPages.clear();
        isLoading = false;
        hasMorePages = true;
        resetPagination();
        currentFeeds = null;
        clientList.clear();
        currentRenderingPageKey = null;
        cachedTvResults = [];
        cachedMovieResults = [];
        shownResults.clear();
        if (spec.mode !== 'one-shot') {
            filter().resetFilterMode(key);
            filter().resetSortMode(key);
        }
        spec.onCleanup?.();
    }
    /**
     * Renders when the URL matches. Called from the navigate pipeline with no arguments, and from
     * the view pipeline as (view, element); the element is the page shown, the section's anchor.
     */
    function handlePageNavigation(_view?: unknown, element?: unknown): void {
        if (disposed || !spec.getIdFromUrl()) return;
        navigation.showed(element);
        pendingFrame = requestAnimationFrame(() => { void render(); });
    }
    /** Lifecycle teardown goes first: cleanup always runs before handlePageNavigation on a navigation. */
    function initialize(): void {
        if (initialized || disposed) return;
        const core = JE.core;
        if (!core?.lifecycle || !core.navigation) throw new Error('Discovery needs the core lifecycle and navigation');
        initialized = true;
        const lifecycle = core.lifecycle.register(`jellyseerr-${key}-discovery`);
        lifecycle.onTeardown(cleanup);
        disposers.push(lifecycle.teardownOn('navigate'));
        disposers.push(navigation.listen());
        const navigated = () => handlePageNavigation();
        disposers.push(core.navigation.onNavigate(navigated));
        handlePageNavigation();
        disposers.push(core.navigation.onViewPage(handlePageNavigation));
    }
    function start(): void {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true });
        else initialize();
    }
    /** Removes everything this controller installed; a replacement starts from nothing. */
    function dispose(): void {
        if (disposed) return;
        disposed = true;
        document.removeEventListener('DOMContentLoaded', initialize);
        cancelAnimationFrame(pendingFrame);
        disposers.splice(0).forEach(stop => stop());
        cleanup();
    }
    // Cached Seerr results carry per-user availability and request state. Navigation normally runs
    // cleanup before a logout can complete; this covers every other identity transition.
    const stopSession = JE.session?.onUserChange(`discovery-${key}`, cleanup);
    if (stopSession) disposers.push(stopSession);

    return { configKey: spec.configKey, follow, initialize, cleanup, render, handlePageNavigation, start, dispose };
}
