import { apiClient, bridge, identityLease, SEERR_LOG, translator, type MediaType, type UnrequestedSeasonsCheck } from '../../host-details';
import { detailOf, filled, idText, isRecord, record, records, str, type JsonRecord } from '../domain/json';
import { anyTitle, tmdbIdOf } from '../domain/media';
import { MEDIA_ASKED } from '../../core/ask';
import { createDetailRows, detailsItemIdFromHash, findDetailPage, type DetailPage } from './rows';
import { ASK_AGAIN, isAway } from '../../../shared/last-shown';
import { liveFeature } from '../../../shared/live-feature';
import { pressOnce } from '../../../../core/ui/held-key';
import type { LiveChange, Undo } from '../../../../core/live';

/**
 * Adds the Similar and Recommended rows to item details pages (Movie and Series pages; Season and
 * Episode pages show their series' rows, upstream c451730b), and a "Request More" button by the
 * Seasons heading of a Series with unrequested seasons in Seerr.
 */
const JE = bridge();
const t = translator(JE);
const logPrefix = `${SEERR_LOG} Seerr Item Details:`;
const requestMoreLogPrefix = `${SEERR_LOG} Series Request More:`;
const REQUEST_MORE_BTN_CLASS = 'je-series-request-more-btn';
const REQUEST_MORE_HEADING_CLASS = 'je-series-request-more-heading';
const REQUEST_MORE_STYLE = 'je-series-request-more-styles';
let running = false;

// Processed items, to avoid duplicate renders.
const processedItems = new Set<string>();
const processedRequestMoreItems = new Set<string>();
// Request More checks in flight, by item id. onNavigate and onViewPage both start one for
// the same page; the second joins the first instead of aborting it and repeating its lookups.
const requestMoreInFlight = new Map<string, Promise<void>>();
/** The show the last check was about. */
let requestMoreShow: { itemId: string; tmdbId: string } | null = null;
// Separate controllers keep the slower rows fetch and the Request More check from
// cancelling each other when the user moves between detail pages.
let currentAbortController: AbortController | null = null;
let requestMoreAbortController: AbortController | null = null;
// The item whose Similar and Recommended are being loaded. onNavigate and onViewPage both start a run for
// the same page; the second leaves it to the first instead of aborting it and asking Seerr again.
let loadingItemId: string | null = null;
const rowsAgain = createAsker(itemId => {
    // (The row that is there counts as done.)
    processedItems.delete(itemId);
    void renderSimilarAndRecommended(itemId, true);
});
const requestMoreAgain = createAsker(itemId => { void renderSeriesRequestMoreButton(itemId); });
/** What the open page is about, and its lists as far as Seerr gave them: only the others are asked for again. */
let known: { itemId: string; sameAccount: () => boolean; tmdbId: number; type: MediaType; similar?: unknown; recommended?: unknown } | null = null;

const rows = createDetailRows(JE, processedItems, scheduleSimilarAndRecommended);

function abortError(): DOMException {
    return new DOMException('Aborted', 'AbortError');
}
function isAbort(error: unknown): boolean {
    return record(error)?.name === 'AbortError' || (error instanceof DOMException && error.name === 'AbortError');
}

/**
 * The series a Season or Episode belongs to, loaded as the current user, or null when it has no series id or
 * the user cannot load it. Throws when nobody answered. Seerr knows TV media only by the series' TMDB ID; a Season or Episode carries its
 * own TMDB season/episode ID (see the issue reporter's TMDB source item).
 */
async function getParentSeries(item: JsonRecord, userId: string): Promise<JsonRecord | null> {
    // An Episode's ParentId is its season, so only a Season may fall back to it.
    const seriesId = idText(item.SeriesId) ?? (item.Type === 'Season' ? idText(item.ParentId) : null);
    if (!seriesId) return null;
    try {
        const client = apiClient();
        const series = record(JE.helpers?.getItemCached ? await JE.helpers.getItemCached(seriesId, { userId }) : await client.getItem(userId, seriesId));
        return series?.Type === 'Series' ? series : null;
    } catch (error) {
        if (isAway(error)) throw error;
        console.debug(`${logPrefix} Could not load series ${seriesId} for ${str(item.Name) ?? ''}:`, error);
        return null;
    }
}

/**
 * The TMDB id and media type of a Jellyfin item, or nulls for anything else. With `viaSeries`, a Season or
 * Episode resolves to its series (for the Similar and Recommended rows).
 */
async function getTmdbIdFromItem(itemId: string, signal: AbortSignal, { viaSeries = false }: { viaSeries?: boolean } = {}): Promise<{ tmdbId: number | null; type: MediaType | null; unanswered?: boolean }> {
    const none = { tmdbId: null, type: null };
    try {
        if (signal.aborted) throw abortError();
        const client = apiClient();
        const userId = client.getCurrentUserId() ?? '';
        const item = record(JE.helpers?.getItemCached ? await JE.helpers.getItemCached(itemId, { userId }) : await client.getItem(userId, itemId));
        if (signal.aborted) throw abortError();
        if (!item) {
            console.warn(`${logPrefix} Item not found:`, itemId);
            return none;
        }
        let source: JsonRecord | null = item;
        if (viaSeries && (item.Type === 'Season' || item.Type === 'Episode')) {
            source = await getParentSeries(item, userId);
            if (signal.aborted) throw abortError();
            if (!source) return none;
        }
        if (source.Type !== 'Movie' && source.Type !== 'Series') return none;
        const tmdbId = idText(record(source.ProviderIds)?.Tmdb);
        if (!tmdbId) {
            console.warn(`${logPrefix} No TMDB ID found for item:`, str(source.Name));
            return none;
        }
        return { tmdbId: parseInt(tmdbId, 10), type: source.Type === 'Movie' ? 'movie' : 'tv' };
    } catch (error) {
        if (isAbort(error)) throw error;
        console.error(`${logPrefix} Error getting TMDB ID:`, error);
        return { ...none, unanswered: isAway(error) };
    }
}

/** Waits up to 3 seconds for the details content, or null when cancelled or not there. */
function waitForDetailPageReady(signal: AbortSignal): Promise<DetailPage | null> {
    return new Promise(resolve => {
        if (signal.aborted) {
            resolve(null);
            return;
        }
        const immediate = findDetailPage();
        if (immediate) {
            resolve(immediate);
            return;
        }
        let subscription: { unsubscribe(): void } | null | undefined = null;
        let timer: number | undefined;
        const cleanup = () => {
            subscription?.unsubscribe();
            subscription = null;
            clearTimeout(timer);
        };
        signal.addEventListener('abort', () => {
            cleanup();
            resolve(null);
        }, { once: true });
        subscription = JE.helpers?.onBodyMutation?.('jellyseerr-item-details-page-detect', () => {
            const found = findDetailPage();
            if (found) {
                cleanup();
                resolve(found);
            }
        });
        timer = window.setTimeout(() => {
            cleanup();
            resolve(findDetailPage());
        }, 3000);
    });
}

/**
 * Starts the rows for an item in the next frame, unless the URL has moved on by then:
 * cleanup has already run for that navigation, so nothing would stop this run.
 */
function scheduleSimilarAndRecommended(itemId: string): void {
    requestAnimationFrame(() => {
        if (running && detailsItemIdFromHash() === itemId) void renderSimilarAndRecommended(itemId);
    });
}

/** Asks again by itself, for as long as the page shows the item. */
function createAsker(ask: (itemId: string) => void) {
    let times = 0, timer: number | undefined;
    return {
        /** Whether this visit has asked again already. */
        asked: () => times > 0,
        later(itemId: string): void {
            const wait = ASK_AGAIN[times];
            if (wait === undefined) return;
            clearTimeout(timer);
            timer = window.setTimeout(() => {
                if (!running || detailsItemIdFromHash() !== itemId) return;
                times++;
                ask(itemId);
            }, wait);
        },
        stop(): void { clearTimeout(timer); times = 0; },
    };
}

/** With `renew` the rows on the page stay until it is known what is to be there now. */
async function renderSimilarAndRecommended(itemId: string, renew = false): Promise<void> {
    // Rows still waiting on a view Jellyfin has since left go to the shown one now.
    if (processedItems.has(itemId)) {
        rows.retargetWaiting(itemId);
        return;
    }
    if (loadingItemId === itemId) return;
    currentAbortController?.abort();
    const controller = new AbortController();
    currentAbortController = controller;
    loadingItemId = itemId;
    const { signal } = controller;
    // The rows are not inserted for a user who signed in meanwhile.
    const sameAccount = identityLease(JE);
    const metrics = JE.requestManager;
    if (metrics?.metrics?.enabled) metrics.startMeasurement?.('similar-recommended');
    let placed = false;
    // A row that is there stays when JE asks again by itself: it was answered.
    let toGo = renew && !rowsAgain.asked();

    try {
        const showSimilar = JE.pluginConfig?.JellyseerrShowSimilar === true;
        const showRecommended = JE.pluginConfig?.JellyseerrShowRecommended === true;
        if (!showSimilar && !showRecommended) {
            console.debug(`${logPrefix} Both similar and recommended sections are disabled in settings`);
            return;
        }
        const api = JE.jellyseerrAPI;
        if (!api) return;
        const status = record(await api.checkUserStatus({ again: rowsAgain.asked() }));
        if (signal.aborted) return;
        // (`active` is Seerr itself; an account it does not know, or that is blocked, says so beside it.)
        if (!status?.active || status.userFound === false) {
            console.debug(`${logPrefix} Jellyseerr is not active, or has no such account, skipping`);
            // Nobody could say whether they have an account.
            if (status?.reason === 'unreachable') rowsAgain.later(itemId);
            else toGo = renew;
            return;
        }
        // A Season or Episode shows its series' rows.
        const former = known?.itemId === itemId && known.sameAccount() ? known : null;
        const { tmdbId, type, unanswered } = former ? { ...former, unanswered: false } : await getTmdbIdFromItem(itemId, signal, { viaSeries: true });
        if (signal.aborted) return;
        if (!tmdbId || !type) {
            console.debug(`${logPrefix} No valid TMDB ID found for item, skipping`);
            if (unanswered) rowsAgain.later(itemId);
            return;
        }
        const about = known = former ?? { itemId, sameAccount, tmdbId, type };
        console.debug(`${logPrefix} Fetching similar and recommended content for TMDB ID ${tmdbId} (${type})`);

        // Only what is enabled, in parallel with the page becoming ready.
        const options = { signal, throwOnError: true };
        let missing = false;
        const list = async (name: 'similar' | 'recommended', wanted: boolean, films: typeof api.fetchSimilarMovies, shows: typeof api.fetchSimilarTvShows): Promise<unknown> => {
            if (!wanted) return null;
            try {
                return about[name] ??= await (type === 'movie' ? films : shows)(tmdbId, options);
            } catch (error) {
                if (isAbort(error)) throw error;
                console.warn(`${logPrefix} Similar or recommended titles could not be read:`, error);
                missing ||= isAway(error);
                return null;
            }
        };
        const [similarData, recommendedData, pageReady] = await Promise.all([
            list('similar', showSimilar, api.fetchSimilarMovies, api.fetchSimilarTvShows),
            list('recommended', showRecommended, api.fetchRecommendedMovies, api.fetchRecommendedTvShows),
            waitForDetailPageReady(signal),
        ]);
        if (signal.aborted) return;
        if (missing) rowsAgain.later(itemId);

        const similarResults: readonly unknown[] = records(record(similarData)?.results);
        const recommendedResults: readonly unknown[] = records(record(recommendedData)?.results);
        if (similarResults.length === 0 && recommendedResults.length === 0) {
            console.debug(`${logPrefix} No similar or recommended content to display`);
            return;
        }
        if (!pageReady) {
            console.warn(`${logPrefix} Page not ready for insertion`);
            return;
        }

        // Library and blocklisted titles leave the rows when the admin says so.
        const excludeLibrary = JE.pluginConfig?.JellyseerrExcludeLibraryItems === true;
        const excludeBlocklisted = JE.pluginConfig?.JellyseerrExcludeBlocklistedItems === true;
        const blocked = JE.seerrStatus?.MEDIA.BLOCKED;
        const keep = (item: unknown): boolean => {
            const info = record(record(item)?.mediaInfo);
            if (excludeLibrary && filled(info?.jellyfinMediaId)) return false;
            return !(excludeBlocklisted && blocked !== undefined && info?.status === blocked);
        };
        const similar = similarResults.filter(keep);
        const recommended = recommendedResults.filter(keep);
        if (similar.length === 0 && recommended.length === 0) {
            console.debug(`${logPrefix} No content to display after filtering library items`);
            return;
        }
        if (signal.aborted) return;

        placed = rows.placeRows(rows.newRun(itemId, signal, { page: pageReady, recommended, similar, sameAccount, late: rowsAgain.asked() }), renew);
        // The data is ready and the rows placed or scheduled.
        if (placed && metrics?.metrics?.enabled) metrics.endMeasurement?.('similar-recommended');
    } catch (error) {
        // Not marked as processed, so a retry is possible.
        if (isAbort(error)) {
            console.debug(`${logPrefix} Request aborted for item ${itemId}`);
            return;
        }
        console.error(`${logPrefix} Error rendering similar and recommended sections:`, error);
    } finally {
        if (currentAbortController === controller) loadingItemId = null;
        if (toGo && !placed && !signal.aborted) rows.removeRows();
    }
}

/**
 * Polls until `predicate` is truthy, the signal fires or the timeout passes. For conditions
 * that depend on attribute or text changes, which the shared body observer does not report.
 */
function pollUntil<T>(predicate: () => T | null, signal: AbortSignal, intervalMs: number, timeoutMs: number): Promise<T | null> {
    return new Promise(resolve => {
        if (signal.aborted) {
            resolve(null);
            return;
        }
        const immediate = predicate();
        if (immediate) {
            resolve(immediate);
            return;
        }
        const deadline = Date.now() + timeoutMs;
        let timer: number | undefined;
        const finish = (value: T | null) => {
            clearTimeout(timer);
            signal.removeEventListener('abort', onAbort);
            resolve(value);
        };
        const onAbort = () => finish(null);
        signal.addEventListener('abort', onAbort, { once: true });
        const tick = () => {
            if (signal.aborted) {
                finish(null);
                return;
            }
            const result = predicate();
            if (result) {
                finish(result);
                return;
            }
            if (Date.now() >= deadline) {
                finish(null);
                return;
            }
            timer = window.setTimeout(tick, intervalMs);
        };
        timer = window.setTimeout(tick, intervalMs);
    });
}

/**
 * The Seasons heading of the shown Series page, once visible. Jellyfin renders the list in
 * #listChildrenCollapsible; its h2 holds an initially empty span. A view still shown for
 * another item is not this item's: Jellyfin adds a new view before hiding the old one.
 */
function waitForSeasonsHeading(itemId: string, signal: AbortSignal): Promise<HTMLElement | null> {
    return pollUntil(() => {
        const activePage = document.querySelector('.libraryPage:not(.hide)');
        if (!activePage || rows.shownForOther(activePage, itemId)) return null;
        const collapsible = activePage.querySelector('#listChildrenCollapsible');
        if (!collapsible || collapsible.classList.contains('hide')) return null;
        const heading = collapsible.querySelector<HTMLElement>('h2.sectionTitle.sectionTitle-cards');
        if (!heading || heading.classList.contains('hide')) return null;
        return heading.querySelector('span')?.textContent?.trim() ? heading : null;
    }, signal, 100, 5000);
}

/** The season check. more-info-entry.ts publishes it before this script runs; the poll guards a load in which it is not there yet. */
function waitForChecker(signal: AbortSignal): Promise<UnrequestedSeasonsCheck | null> {
    return pollUntil(() => {
        const check = JE.jellyseerrMoreInfo?.checkForUnrequestedSeasons;
        return typeof check === 'function' ? check : null;
    }, signal, 50, 3000);
}

function buildSeriesRequestMoreButton(itemId: string, tvDetails: JsonRecord, stale: () => boolean): HTMLButtonElement {
    const label = t('jellyseerr_btn_request_more', 'Request More');
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.series = itemId;
    button.className = `jellyseerr-request-button jellyseerr-button-request ${REQUEST_MORE_BTN_CLASS}`;
    button.title = label;
    // So the button sits next to the h2 text without its font size or block layout.
    button.style.display = 'inline-flex';
    button.style.alignItems = 'center';
    button.style.verticalAlign = 'middle';
    button.style.fontSize = '0.85rem';
    button.style.padding = '0.4em 0.9em';
    button.style.marginLeft = '1em';

    const icon = document.createElement('span');
    icon.className = 'material-icons';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = 'download';
    icon.style.marginRight = '0.4em';
    icon.style.fontSize = '1.1em';
    const text = document.createElement('span');
    text.textContent = label;
    button.appendChild(icon);
    button.appendChild(text);

    button.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        if (stale()) return;
        JE.jellyseerrUI?.showSeasonSelectionModal?.(tmdbIdOf(tvDetails), 'tv', filled(tvDetails.name) ?? anyTitle(tvDetails), tvDetails);
    });
    return button;
}

/** Takes the button off every page, or off those of one show. Who stood on it goes on from the first season: with a remote there is no way on from nowhere. */
function removeRequestMoreButtons(itemId?: string): void {
    document.querySelectorAll<HTMLElement>(`.${REQUEST_MORE_BTN_CLASS}`).forEach(button => {
        if (itemId !== undefined && button.dataset.series !== itemId) return;
        const heading = button.parentElement, held = button === document.activeElement;
        heading?.classList.remove(REQUEST_MORE_HEADING_CLASS);
        button.remove();
        // Its window, when it is still open, gives the focus back to the button as it closes.
        button.focus = options => heading?.parentElement?.querySelector<HTMLElement>('.itemsContainer button, .itemsContainer a[href]')?.focus(options);
        if (!held) return;
        pressOnce();
        button.focus({ preventScroll: true });
    });
}

/** The Request More check itself; see renderSeriesRequestMoreButton. With `renew` a button on the page stays until it is known whether there is one now. */
async function runSeriesRequestMoreCheck(itemId: string, renew = false): Promise<void> {
    requestMoreAbortController?.abort();
    const controller = new AbortController();
    requestMoreAbortController = controller;
    const { signal } = controller;
    const sameAccount = identityLease(JE);
    const stale = () => signal.aborted || !sameAccount();
    let placed = false;
    try {
        if (!JE.pluginConfig?.JellyseerrEnabled || JE.pluginConfig.JellyseerrShowRequestMoreOnSeries === false) return;
        const api = JE.jellyseerrAPI;
        if (!api) return;
        const status = record(await api.checkUserStatus({ again: requestMoreAgain.asked() }));
        if (stale()) return;
        if (!status?.active) {
            if (status?.reason === 'unreachable') requestMoreAgain.later(itemId);
            return;
        }
        if (api.mayRequest?.('tv') === false) return;
        const { tmdbId, type, unanswered } = await getTmdbIdFromItem(itemId, signal);
        if (stale()) return;
        if (unanswered) requestMoreAgain.later(itemId);
        if (!tmdbId || type !== 'tv') return;
        requestMoreShow = { itemId, tmdbId: String(tmdbId) };
        let tvDetails = await api.fetchTvShowDetails(tmdbId, { skipCache: false, throwOnError: true });
        if (stale() || !isRecord(tvDetails)) return;

        const checker = await waitForChecker(signal);
        if (stale()) return;
        if (!checker) {
            console.warn(`${requestMoreLogPrefix} checkForUnrequestedSeasons unavailable after 3s, skipping`);
            return;
        }
        const hasUnrequested = await checker(tvDetails, signal, {
            throwOnError: true,
            // The browser keeps the details for half an hour; the window behind the button does not go by those either.
            anew: async () => tvDetails = await api.fetchTvShowDetails(tmdbId, { skipCache: true, throwOnError: true })
        });
        if (stale() || !isRecord(tvDetails)) return;
        const name = filled(tvDetails.name) ?? anyTitle(tvDetails);
        if (!hasUnrequested) {
            // Negative results count too: a viewshow for this item would ask Seerr and Jellyfin again. Navigation clears this set.
            processedRequestMoreItems.add(itemId);
            // (A page that comes back has the button it had.)
            removeRequestMoreButtons(itemId);
            console.debug(`${requestMoreLogPrefix} No unrequested seasons for "${name}"`);
            return;
        }
        const heading = await waitForSeasonsHeading(itemId, signal);
        if (stale()) return;
        if (!heading) {
            // Jellyfin shows it when it has its own seasons, which can take longer than this waits.
            console.debug(`${requestMoreLogPrefix} Seasons heading not found, skipping`);
            requestMoreAgain.later(itemId);
            return;
        }
        processedRequestMoreItems.add(itemId);
        placed = true;
        const former = heading.querySelector<HTMLElement>(`.${REQUEST_MORE_BTN_CLASS}`);
        if (former && !renew) return;
        const button = buildSeriesRequestMoreButton(itemId, tvDetails, () => !sameAccount());
        if (former) {
            const focused = document.activeElement === former;
            former.replaceWith(button);
            if (focused) button.focus();
            return;
        }
        // A class rather than heading.style: discoverable in CSS, and Jellyfin's inline
        // display value on the heading stays as it was.
        heading.classList.add(REQUEST_MORE_HEADING_CLASS);
        heading.appendChild(button);
        console.debug(`${requestMoreLogPrefix} Added Request More button for "${name}"`);
    } catch (error) {
        if (isAbort(error)) {
            console.debug(`${requestMoreLogPrefix} Aborted for item ${itemId}`);
            return;
        }
        console.error(`${requestMoreLogPrefix} Error rendering button:`, error);
        if (!stale() && isAway(error)) requestMoreAgain.later(itemId);
    } finally {
        if (renew && !placed && !stale()) removeRequestMoreButtons();
    }
}

/** Renders the button when a show has unrequested seasons, once per page. */
function renderSeriesRequestMoreButton(itemId: string, renew = false): Promise<void> {
    if (processedRequestMoreItems.has(itemId)) return Promise.resolve();
    // Already being checked for this page: share it rather than abort and repeat its lookups.
    const inFlight = requestMoreInFlight.get(itemId);
    if (inFlight) return inFlight;
    const run: Promise<void> = runSeriesRequestMoreCheck(itemId, renew).finally(() => {
        if (requestMoreInFlight.get(itemId) === run) requestMoreInFlight.delete(itemId);
    });
    requestMoreInFlight.set(itemId, run);
    return run;
}

/** The page's show was requested in JE, or may have been (`unsure`): is a season left? The button stays until that is known. */
function followRequest(event: Event): void {
    const detail = detailOf(event), itemId = detailsItemIdFromHash();
    if (!detail || detail.mediaType !== 'tv' || detail.is4k || (detail.step ?? 'unsure') !== 'unsure') return;
    if (!itemId || requestMoreShow?.itemId !== itemId || requestMoreShow.tmdbId !== detail.tmdbId) return;
    stopRequestMore();
    void renderSeriesRequestMoreButton(itemId);
}

function handleItemDetailsPage(): void {
    const itemId = detailsItemIdFromHash();
    if (!itemId) return;
    // In sync with the rendering cycle rather than after a fixed delay.
    requestAnimationFrame(() => {
        // Not for an item the user has already left: cleanup ran for that navigation before this frame.
        if (!running || detailsItemIdFromHash() !== itemId) return;
        void renderSimilarAndRecommended(itemId);
        void renderSeriesRequestMoreButton(itemId);
    });
}

function stopRows(): void {
    currentAbortController?.abort();
    currentAbortController = null;
    loadingItemId = null;
    rowsAgain.stop();
    known = null;
    processedItems.clear();
}

function stopRequestMore(): void {
    requestMoreAgain.stop();
    requestMoreAbortController?.abort();
    requestMoreAbortController = null;
    processedRequestMoreItems.clear();
    // The aborted check would otherwise be joined by a run for the same item started before it unwound.
    requestMoreInFlight.clear();
}

/** Stops the page's work. A pending row build is kept for the view being left (see deferRows). */
function cleanup(): void {
    stopRows();
    stopRequestMore();
}

/** Takes everything off the pages, those kept in the background included, and what is on its way there. */
function removeAll(): void {
    rows.dropWaiting();
    cleanup();
    rows.removeRows();
    removeRequestMoreButtons();
}

function injectRequestMoreStyles(): void {
    if (document.getElementById(REQUEST_MORE_STYLE)) return;
    const style = document.createElement('style');
    style.id = REQUEST_MORE_STYLE;
    style.textContent = `
            h2.sectionTitle.sectionTitle-cards.${REQUEST_MORE_HEADING_CLASS} {
                display: flex;
                align-items: center;
                flex-wrap: wrap;
            }
        `;
    document.head.appendChild(style);
}

/** The settings the rows depend on; the others here are the Request More button's. */
const ROW_SETTINGS = ['JellyseerrShowSimilar', 'JellyseerrShowRecommended', 'JellyseerrExcludeLibraryItems', 'JellyseerrExcludeBlocklistedItems'];

/** Brings the shown page up to date in place. A page kept in the background is filled again when it is shown. */
function refresh(change: LiveChange): void {
    const itemId = detailsItemIdFromHash();
    if (change.answers || ROW_SETTINGS.some(name => change.config.has(name))) {
        rows.dropWaiting();
        stopRows();
        rows.removeRows({ hidden: true });
        if (itemId) void renderSimilarAndRecommended(itemId, true);
    } else if (change.words) {
        rows.retitle();
    }
    if (change.answers || change.words || change.config.has('JellyseerrShowRequestMoreOnSeries')) {
        stopRequestMore();
        if (itemId) void renderSeriesRequestMoreButton(itemId, true);
    }
}

const lifecycle = JE.core?.lifecycle?.register('jellyseerr-item-details');
lifecycle?.onTeardown(cleanup);
// Everything on the page and in flight belongs to the account that started it.
JE.session?.onUserChange?.('jellyseerr-item-details', removeAll);

function start(undo: Undo): ((change: LiveChange) => void) | void {
    console.debug(`${logPrefix} Initializing Recommendations and Similar sections`);
    const navigation = JE.core?.navigation;
    if (!lifecycle || !navigation) return;
    running = true;
    undo(() => {
        running = false;
        removeAll();
        document.getElementById(REQUEST_MORE_STYLE)?.remove();
    });
    injectRequestMoreStyles();
    for (const type of ['jellyseerr-tv-requested', MEDIA_ASKED]) {
        document.addEventListener(type, followRequest);
        undo(() => document.removeEventListener(type, followRequest));
    }

    // Teardown runs on every navigation, hashchange, popstate and pushState alike, and is
    // wired first so cleanup always runs before handleItemDetailsPage.
    undo(lifecycle.teardownOn('navigate'));
    undo(navigation.onNavigate(() => handleItemDetailsPage()));

    handleItemDetailsPage();

    undo(navigation.onViewPage((_view, _element, _hash, _item, rawEvent) => {
        rows.noteViewItem(rawEvent);
        handleItemDetailsPage();
    }));
    return refresh;
}

const initialize = liveFeature(JE, {
    name: 'seerr-details-rows', answers: true, words: true,
    config: ['JellyseerrEnabled', 'JellyseerrShowSimilar', 'JellyseerrShowRecommended', 'JellyseerrExcludeLibraryItems', 'JellyseerrExcludeBlocklistedItems', 'JellyseerrShowRequestMoreOnSeries'],
    enabled: () => !!JE.pluginConfig?.JellyseerrEnabled,
    start,
});
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true });
else initialize();
