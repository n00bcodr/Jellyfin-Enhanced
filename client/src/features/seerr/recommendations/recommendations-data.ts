// /js/jellyseerr/recommendations/recommendations-data.js
// Recommendations Page: shared state, Seerr fetch helpers and the identity reset.
import { keptPages } from '../../../core/kept-pages';
import { filterOf, identityKey } from '../host-discovery';
import { errorBody } from '../../shared/seerr-failure';
import { decodeFeedPage, decodeGenreSlider } from '../discovery/domain';
import type { FeedKind, FeedPage, GenreSliderEntry, ManagedFetchOptions, SeerrResult } from '../discovery/types';
import { FILTER_MODULE, LOG_PREFIX, part, recommendationsHost, SORT_MODULE } from './stage';
import type { CategoryState, RecommendationsState, RowDefinition, RowResult } from './types';

/** A failed (or empty) slider is retried after this, so one outage can't blank genres until a reload. */
const EMPTY_SLIDER_RETRY_MS = 60 * 1000;
// Pages of Trending read for its row while filters narrow it, and the titles that are enough to stop at.
const TRENDING_FILTERED_PAGES = 3;
const TRENDING_FILTERED_ENOUGH = 12;

/** Today in the viewer's calendar, as Seerr's dates are written. */
function localDay(now = new Date()): string {
    const two = (value: number) => String(value).padStart(2, '0');
    return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}
/** Whether a row or feed of this kind (none: both kinds) shows under All | Movies | Series ('mixed', 'movies' or 'tv'). */
function shownForType(kind: FeedKind | null | undefined, mode: string): boolean {
    return !kind || mode === 'mixed' || (mode === 'movies' ? kind === 'movie' : kind === 'tv');
}
/** Seerr's Trending feed takes no filters: its titles are kept as they come, by what each says of itself. */
const isTrendingPath = (path: string): boolean => /\/discover\/trending$/.test(path);
/**
 * The request for one page of a feed with the page's filters (`filterQuery`: the `&name=value` pairs the controls give,
 * '' for none). Seerr takes no filters on its upcoming feeds either, so with filters set an upcoming feed is asked as
 * discover from today (`today`, YYYY-MM-DD), which is what its upcoming titles are; a later lower date in the filters is
 * kept. Trending is asked plainly.
 */
function feedRequest(path: string, page: number, filterQuery: string, today: string): string {
    if (!filterQuery || isTrendingPath(path)) return `${path}?page=${page}`;
    const upcoming = /\/discover\/(movies|tv)\/upcoming$/.exec(path);
    if (!upcoming) return `${path}?page=${page}${filterQuery}`;
    const name = upcoming[1] === 'movies' ? 'primaryReleaseDateGte' : 'firstAirDateGte';
    const own = new RegExp(`&${name}=([^&]*)`).exec(filterQuery)?.[1];
    let given = '';
    try { given = own ? decodeURIComponent(own) : ''; } catch { given = ''; }
    const from = given > today ? given : today;
    const rest = filterQuery.replace(new RegExp(`&${name}=[^&]*`, 'g'), '');
    return `${path.replace(/\/upcoming$/, '')}?page=${page}&${name}=${encodeURIComponent(from)}${rest}`;
}

const idleCategory = (): CategoryState => ({
    activeScrollObserver: null, isLoading: false, filtered: false, sort: '', feeds: [], controller: null,
    yieldStats: { fetched: 0, rendered: 0 }, shown: new Map()
});

(function () {
    'use strict';
    const { JE, P } = recommendationsHost();
    keptPages(JE.live);
    const state: RecommendationsState = {
        pageVisible: false, previousPage: null, currentAbortController: null,
        categoryPageVisible: false, categoryPreviousPage: null, categoryReturnsToPage: false,
        categoryState: idleCategory(), renders: new Map()
    };
    const fetchWithManagedRequest = (path: string, options?: ManagedFetchOptions) =>
        filterOf(JE).fetchWithManagedRequest(path, 'recommendations', options);
    const filters = () => filterOf(JE);

    /** The page's filters as a feed's request takes them (kind none: Trending). */
    function routedFilters(path: string, kind: FeedKind | null | undefined) {
        const query = kind ? (filters().feedQuery?.(FILTER_MODULE, kind) ?? '') : '';
        // (A genre's category names its genre itself: the other genres are asked, or kept, as routeFeed says.)
        return kind && JE.discoveryFilters?.routeFeed
            ? JE.discoveryFilters.routeFeed(path, kind, filters().getFilters?.(FILTER_MODULE) ?? {}, query)
            : { query, keep: null };
    }
    /**
     * The order a feed's request asks Seerr (or TMDB) for, so the whole feed comes sorted (`sort`: a value of the sort
     * control, '' for the feed's own order). '' where none is taken: Trending, and an upcoming feed unless filters turn its
     * request into a discover one. Otherwise a `&sortBy=` pair.
     */
    function sortQuery(path: string, kind: FeedKind | null | undefined, sort: string): string {
        if (!sort || !kind || (/\/upcoming$/.test(path) && !routedFilters(path, kind).query)) return '';
        const value = sort.replace('release_date', kind === 'tv' ? 'first_air_date' : 'primary_release_date');
        return `&sortBy=${encodeURIComponent(value)}`;
    }
    /** One page of a feed under the page's filters, asked as the feed's kind takes them (none: Trending), in `sort`'s order. */
    async function feedPage(path: string, kind: FeedKind | null | undefined, page: number,
        { signal, onFresh, kept, onRefused, onAway }: ManagedFetchOptions<FeedPage> = {}, sort = ''): Promise<FeedPage> {
        if (kept) keptPages(JE.live); // Another user has a store of their own.
        const routed = routedFilters(path, kind);
        const query = sortQuery(path, kind, sort) + routed.query;
        // (A narrowed copy of the answer: the request cache keeps Seerr's own.)
        const keep = routed.keep;
        const read = (data: unknown): FeedPage => {
            const answer = decodeFeedPage(data);
            return keep ? { ...answer, results: answer.results.filter(keep) } : answer;
        };
        return read(await fetchWithManagedRequest(feedRequest(path, page, query, localDay()),
            { signal, check: decodeFeedPage, kept, onRefused, onAway, onFresh: onFresh && (fresh => onFresh(read(fresh))) }));
    }
    /**
     * Titles of a feed that takes no filters (Trending), kept by All | Movies | Series and by the filters a title can be
     * checked against; null when a filter is set that it can't be (runtime, rating, services, keywords), so nothing of
     * it can be said to match.
     */
    function keepLoaded(results: SeerrResult[]): SeerrResult[] | null {
        const selection = filters().getFilters(FILTER_MODULE);
        if (JE.discoveryFilters?.checkableOnLoaded && !JE.discoveryFilters.checkableOnLoaded(selection)) return null;
        return filters().filterByMediaType(filters().keepByFilters(FILTER_MODULE, results), filters().getFilterMode(FILTER_MODULE));
    }
    /** Whether anything narrows the page: a type other than All, or a further filter. */
    const isNarrowed = (): boolean => (filters().getFilterMode?.(FILTER_MODULE) ?? 'mixed') !== 'mixed' || !!filters().hasMoreFilters?.(FILTER_MODULE);
    /** What the rows are filled for: All | Movies | Series and the further filters. */
    const filterSignature = (): string => JSON.stringify([filters().getFilterMode(FILTER_MODULE), filters().getFilters(FILTER_MODULE)]);
    /** Back to everything: All, and no further filter. */
    function clearFilters(): void {
        filters().clearFilters(FILTER_MODULE);
        filters().setFilterMode(FILTER_MODULE, filters().MODES.MIXED);
    }
    /** Whether the page's address holds its filters: on Home (its tab) or on its own page. */
    const addressHoldsFilters = (): boolean => !!JE.discoveryAddress?.isRecommendationsHash(window.location.hash);
    /** One media row's titles under the page's filters: its first page, or for Trending while filters narrow it as many of its first pages as give a row. */
    async function fetchRowResults(row: RowDefinition, signal: AbortSignal, { onFresh, onRefused, onAway }: Pick<ManagedFetchOptions<SeerrResult[]>, 'onFresh' | 'onRefused' | 'onAway'> = {}): Promise<SeerrResult[]> {
        if (!isTrendingPath(row.path) || !isNarrowed()) {
            return (await feedPage(row.path, row.kind, 1, { signal, onFresh: onFresh && (fresh => onFresh(fresh.results)), kept: true, onRefused, onAway })).results;
        }
        const withRequests = JE.jellyseerrAPI?.answerFromNow?.();
        const kept: SeerrResult[] = [];
        for (let page = 1; page <= TRENDING_FILTERED_PAGES && kept.length < TRENDING_FILTERED_ENOUGH; page++) {
            const answer = decodeFeedPage(await fetchWithManagedRequest(`${row.path}?page=${page}`, { signal, check: decodeFeedPage }));
            const fit = keepLoaded(answer.results);
            if (fit === null) break;
            kept.push(...fit);
            if (page >= (Number(answer.totalPages) || 1)) break;
        }
        return withRequests ? withRequests({ results: kept }).results : kept;
    }
    /**
     * The media rows of the kinds All | Movies | Series shows, in parallel, under the page's filters. One failing or empty
     * category never blanks the whole page. `onRow` gets each row as its own answer comes, and again when that was one
     * from an earlier visit and Seerr's reads differently, or this user may not see it any more. `onAway`: Seerr did not say.
     */
    function fetchAllRows(signal: AbortSignal, onRow?: (result: RowResult) => void, onAway?: ManagedFetchOptions['onAway']): Promise<RowResult[]> {
        const mode = filters().getFilterMode?.(FILTER_MODULE) ?? 'mixed';
        const load = async (row: RowDefinition): Promise<RowResult> => {
            const at = Date.now();
            const onFresh = onRow && ((results: SeerrResult[]) => onRow({ row, results, failed: false, at }));
            const failure = (error: unknown): RowResult => ({ row, results: [], failed: true, noAccount: errorBody(error).code === 'unlinked', at });
            try { return { row, results: await fetchRowResults(row, signal, { onFresh, onRefused: error => onRow?.(failure(error)), onAway }), failed: false, at }; }
            catch (error) { return { ...failure(error), error }; }
        };
        return Promise.all(part(P, 'ROWS').filter(row => shownForType(row.kind, mode)).map(async row => {
            const result = await load(row);
            onRow?.(result);
            return result;
        }));
    }
    // The genre slider per identity and media type, so switching between the standalone page and
    // the custom tab doesn't re-fetch, and no list outlives the account it was fetched for.
    const genreSliders = new Map<string, { promise: Promise<GenreSliderEntry[] | null>; retryAt: number; failed: boolean }>();
    function fetchGenreSlider(mediaType: FeedKind, again = false): Promise<GenreSliderEntry[] | null> {
        const key = `${identityKey(JE)}|${mediaType}`;
        const cached = genreSliders.get(key);
        if (cached && Date.now() < cached.retryAt && !(again && cached.failed)) return cached.promise;
        const entry = { promise: Promise.resolve<GenreSliderEntry[] | null>(null), retryAt: Date.now() + EMPTY_SLIDER_RETRY_MS, failed: false };
        entry.promise = Promise.resolve()
            // (Seerr's own of now are for the next page that shows them: the tiles on screen lead to the same genres.)
            .then(() => JE.jellyseerrAPI?.fetchGenreSlider?.(mediaType, fresh => {
                const list = decodeGenreSlider(fresh);
                if (list?.length) entry.promise = Promise.resolve(list);
            }))
            .then(decodeGenreSlider)
            .catch(() => null)
            .then(list => {
                entry.failed = list === null;
                if (list?.length) entry.retryAt = Infinity;
                return list;
            });
        genreSliders.set(key, entry);
        return entry.promise;
    }
    /** Ends a container's render and empties it: nothing it held stays in the page. */
    function disposeRender(container: HTMLElement): void {
        const owner = state.renders.get(container);
        if (!owner) return;
        state.renders.delete(container);
        owner.controller.abort();
        if (state.currentAbortController === owner.controller) state.currentAbortController = null;
        owner.disposers.splice(0).forEach(stop => stop());
        JE.jellyseerrUI?.releasePosters?.(container);
        container.replaceChildren();
    }
    /** A host may drop its container without telling us (Plugin Pages): nothing outlives it. */
    function sweepRenders(): void {
        for (const container of [...state.renders.keys()]) if (!container.isConnected) disposeRender(container);
    }
    /** Cards carry per-user availability and request state: none of it reaches the next identity. */
    function resetIdentity(): void {
        P.hideCategoryPage?.();
        P.hidePage?.();
        for (const container of [...state.renders.keys()]) disposeRender(container);
        genreSliders.clear();
        P.MOVIE_GENRES = [];
        P.TV_GENRES = [];
        JE.discoveryFilter?.resetFilterMode(FILTER_MODULE);
        JE.discoveryFilter?.resetSortMode(SORT_MODULE);
    }
    JE.session?.onUserChange('recommendations-page', resetIdentity);

    P.logPrefix = LOG_PREFIX;
    P.state = state;
    P.fetchWithManagedRequest = fetchWithManagedRequest;
    P.localDay = localDay;
    P.shownForType = shownForType;
    P.isTrendingPath = isTrendingPath;
    P.feedRequest = feedRequest;
    P.feedPage = feedPage;
    P.sortQuery = sortQuery;
    P.keepLoaded = keepLoaded;
    P.isNarrowed = isNarrowed;
    P.filterSignature = filterSignature;
    P.clearFilters = clearFilters;
    P.addressHoldsFilters = addressHoldsFilters;
    P.fetchAllRows = fetchAllRows;
    P.fetchRowResults = fetchRowResults;
    P.fetchGenreSlider = fetchGenreSlider;
    P.forgetGenres = () => { genreSliders.clear(); };
    P.disposeRender = disposeRender;
    P.sweepRenders = sweepRenders;
})();
