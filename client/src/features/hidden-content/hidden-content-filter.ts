import { installOnce } from './host';
import { lease, policyLease } from './host';
import { record, decodeLibraryItem } from './model';
import { host, registry, type HiddenHost } from './host';
import { hidingKey, REMOVED_FROM, removalKey } from './home-model';
import { cardsShown, hideCard } from './hide-card';
/**
 * @file Hidden Content — the client-side filter engine: scope-aware surface
 * detection, native card filtering, parent-series cascading, and the
 * navigation/mutation observers that drive it.
 * Split from hidden-content.js (code motion; bodies verbatim). This module is
 * jank-sensitive: setupNativeObserver registers one onViewPage hook and one
 * priority-10 body-mutation subscriber, which filters cards as they come.
 */
(function (JE: HiddenHost) {
    if(!installOnce(JE,'hidden-content-filter'))return;
    'use strict';
    const internal = registry(JE, 'hiddenContent');

    const { hiddenIdSet, hiddenIdsByScope, normalizeId, getSettings, shouldFilterSurface, getHiddenData, getHiddenCount, refresh } = internal;
    // Late-bound cross-module reference (defined in hidden-content-buttons.js).
    const addLibraryHideButtonsSoon = () => internal.addLibraryHideButtonsSoon();

    const parentSeriesCache = new Map<string,string|null>();
    const parentSeriesRequestMap = new Map<string,Promise<string|null|undefined>>();
    /** Set by the eyes on the cards: the server has named shows. */
    let showsLearnt = () => {};

    // Item lookups were fetched as the previous user (library access and
    // spoiler stripping differ per user) — drop them on a user switch, and
    // un-hide + un-mark every card the previous user's policy touched so the
    // new user's list is re-evaluated from scratch (the "checked" marker
    // would otherwise keep the old verdict until a full re-render).
    host.JellyfinEnhanced.session?.onUserChange('hidden-content-filter', () => {
        parentSeriesCache.clear();
        parentSeriesRequestMap.clear();
        ofUnknownShow.clear();
        asking.clear();
        try {
            document.querySelectorAll('.je-hidden').forEach((el) => el.classList.remove('je-hidden'));
            cardsShown();
            document.querySelectorAll(`[${PROCESSED_ATTR}]`).forEach((el) => {
                el.removeAttribute(PROCESSED_ATTR);
                el.removeAttribute(HIDDEN_PARENT_ATTR);
                el.removeAttribute(HIDDEN_DIRECT_ATTR);
            });
        } catch (e) {
            console.warn('🪼 Jellyfin Enhanced: hidden-content DOM reset on user switch failed', e);
        }
    });
    const sectionSurfaceCache = new WeakMap<Element,string|null>();

    /** Delay for first detail-page rescan (async episode loading). */
    const DETAIL_RESCAN_DELAY_MS = 500;
    /** Delay for final detail-page rescan. */
    const DETAIL_FINAL_RESCAN_DELAY_MS = 1200;
    /** How long the page has to stop adding cards before the shows of its episodes are asked for. */
    const SHOW_LOOKUP_DEBOUNCE_MS = 50;
    /** Data attribute marking a card as already scanned. */
    const PROCESSED_ATTR = 'data-je-hidden-checked';
    /** Data attribute storing the parent series ID that caused hiding. */
    const HIDDEN_PARENT_ATTR = 'data-je-hidden-parent-series-id';
    /** Data attribute marking a directly-hidden card. */
    const HIDDEN_DIRECT_ATTR = 'data-je-hidden-direct';
    /** Selector for any hideable card/list-item. */
    const CARD_SEL = '.card[data-id], .card[data-itemid], .listItem[data-id]';
    /** Selector for cards that are hidden, or say why they were. */
    const CARD_SEL_HIDDEN = CARD_SEL.split(', ').flatMap((sel) => [`${sel}.je-hidden`, `${sel}[${HIDDEN_PARENT_ATTR}]`]).join(', ');
    /** Selector for not-yet-scanned cards only. */
    const CARD_SEL_NEW = '.card[data-id]:not([data-je-hidden-checked]), .card[data-itemid]:not([data-je-hidden-checked]), .listItem[data-id]:not([data-je-hidden-checked])';

    /**
     * Fetches the parent series ID for an episode/season item from the API.
     * Results are cached in `parentSeriesCache`; in-flight requests are
     * de-duplicated via `parentSeriesRequestMap`.
     * @param {string} itemId Jellyfin item ID (episode or season).
     * @returns {Promise<string|null>} The series ID, or `null` if unavailable.
     */
    async function getParentSeriesId(itemId: string) {
        if (parentSeriesCache.has(itemId)) {
            return parentSeriesCache.get(itemId);
        }
        if (parentSeriesRequestMap.has(itemId)) {
            return parentSeriesRequestMap.get(itemId);
        }
        const requestToken=lease(JE,true), api=requestToken.api;
        const requestEpoch = JE.session ? JE.session.getEpoch() : 0;
        const request = (async () => {
            try {
                const userId = api.getCurrentUserId();
                const item = await api.ajax({
                    type: 'GET',
                    url: api.getUrl(`/Items/${itemId}`, { userId, Fields: 'SeriesId' }),
                    dataType: 'json'
                });
                if (!requestToken.current() || (JE.session && !JE.session.isCurrent(requestEpoch))) return null;
                const seriesId = normalizeId(decodeLibraryItem(item).SeriesId) || null;
                parentSeriesCache.set(itemId, seriesId);
                return seriesId;
            } catch (e) {
                if (!requestToken.current() || (JE.session && !JE.session.isCurrent(requestEpoch))) return null;
                console.warn('🪼 Jellyfin Enhanced: Failed to fetch parent series for', itemId, e);
                return null;
            } finally {
                if (!JE.session || JE.session.isCurrent(requestEpoch)) parentSeriesRequestMap.delete(itemId);
            }
        })();
        parentSeriesRequestMap.set(itemId, request);
        return request;
    }

    // ============================================================
    // Scope-aware filtering
    // ============================================================

    /**
     * Detects which home surface a card is displayed on.
     *
     * Delegates to the Remove feature's row detector, so a card is classified the same way
     * when it is hidden and when it is filtered back out. The two used to disagree: this one
     * matched only the English headings "Next Up" / "Continue Watching", so on a translated
     * client it classified nothing and scope-hidden items came back on the next render.
     * Note this is the strict, row-gated detector — a Continue Watching hide must not blank
     * the same item where it also appears in, say, a Recently Added row.
     * @param {HTMLElement} card The card element to check.
     * @returns {'nextup'|'continuewatching'|null} The detected surface or null.
     */
    function getCardSurface(card: HTMLElement) {
        if (typeof JE.detectCardRowSurface === 'function') return JE.detectCardRowSurface(card) ?? card.getAttribute(REMOVED_FROM);

        // Fallback for the (unsupported) case of the Remove module not being loaded.
        const section = card.closest('.section, .verticalSection, .homeSection');
        if (!section) return null;
        if (sectionSurfaceCache.has(section)) return sectionSurfaceCache.get(section) ?? null;
        const titleEl = section.querySelector('.sectionTitle, h2, .headerText, .sectionTitle-sectionTitle');
        const title = (titleEl?.textContent || '').toLowerCase();
        let surface: string | null = null;
        if (title.includes('next up')) surface = 'nextup';
        else if (title.includes('continue watching')) surface = 'continuewatching';
        sectionSurfaceCache.set(section, surface);
        return surface;
    }

    /**
     * Checks if an item should be hidden on a specific surface, respecting hide scope.
     * Items with scope 'global' are hidden everywhere.
     * Items with scope 'nextup' or 'continuewatching' are only hidden on their respective surfaces.
     * The 'homesections' scope matches both 'nextup' and 'continuewatching'.
     * @param {string} itemId The Jellyfin item ID.
     * @param {string} surface The surface to check ('nextup', 'continuewatching', or 'library').
     * @returns {boolean} `true` if the item is hidden on this surface.
     */
    function isHiddenOnSurface(itemId: string, surface: string) {
        if (!itemId) return false;
        const settings = getSettings();
        if (!settings.enabled) return false;

        const id = normalizeId(itemId);
        return hiddenIdSet.has(id) || !!hiddenIdsByScope.get(surface)?.has(id)
            || ((surface === 'nextup' || surface === 'continuewatching') && !!hiddenIdsByScope.get('homesections')?.has(id));
    }

    // ============================================================
    // Native card filtering
    // ============================================================

    /**
     * Extracts the Jellyfin item ID from a card or list-item element.
     * @param {HTMLElement} el The card element.
     * @returns {string|null} The item ID, or null if not found.
     */
    function getCardItemId(el: HTMLElement) {
        // Normalised so it can be compared against store keys directly — the store
        // holds dashed GUIDs when the server wrote the entry, undashed when the client did.
        if (el.dataset && el.dataset.id) return normalizeId(el.dataset.id);
        if (el.dataset && el.dataset.itemid) return normalizeId(el.dataset.itemid);
        return null;
    }

    /**
     * Determines the current native Jellyfin surface from the URL hash.
     * @returns {'details'|'search'|'upcoming'|'library'} The current surface name.
     */
    function getCurrentNativeSurface() {
        const hash = (window.location.hash || '').toLowerCase();
        if (hash.indexOf('/details') !== -1) return 'details';
        if (hash.indexOf('/search') !== -1) return 'search';
        if (hash.indexOf('/upcoming') !== -1) return 'upcoming';
        return 'library';
    }

    /**
     * Which surface's page a card is on. Jellyfin keeps the pages somebody came from, hidden, and shows them again as they
     * were: a card there follows its own page, not the one the address names.
     */
    function getPageSurface(card: HTMLElement) {
        const page = card.closest('.page'), shown = getCurrentNativeSurface();
        if (!page) return shown;
        if (page.id === 'itemDetailPage') return 'details';
        return shown === 'details' || page.classList.contains('hide') ? 'library' : shown;
    }

    /**
     * Whether the user's filters cover the place a card is in: its home row's filter when it is in Continue Watching or
     * Next Up, else its page's. The pictures in Jellyfin's "Edit images" and the scenes on a film's page carry the id of
     * their title and are never covered.
     */
    function filtersCard(card: HTMLElement) {
        return !card.hasAttribute('data-imagetype') && !card.classList.contains('chapterCard') && shouldFilterSurface(getCardSurface(card) ?? getPageSurface(card));
    }

    /** Whether a card is an episode or season that goes with its hidden show. (The show's own page still lists them.) */
    function goesWithShow(card: HTMLElement) {
        return (card.dataset.type === 'Episode' || card.dataset.type === 'Season') && getPageSurface(card) !== 'details';
    }

    /** Whether any card of the page can be filtered: its own filter is on, or one of the home rows'. */
    function filtersAnyCard() {
        return [getCurrentNativeSurface(), 'library', 'nextup', 'continuewatching'].some(shouldFilterSurface);
    }

    /** Whether no card can be hidden: the list is empty, and nothing removed a moment ago is still on its way to the server. */
    function hidesNothing() {
        return getHiddenCount() === 0 && JE.core?.answerFirst?.busy() !== true;
    }

    /** Whether the hidden list covers a card's item where the card is, or will once a removal or a hide just made is through. */
    function isHiddenCard(card: HTMLElement, itemId: string) {
        const row = getCardSurface(card);
        return hiddenIdSet.has(itemId) || (row !== null && isHiddenOnSurface(itemId, row))
            || [removalKey, hidingKey].some(key => JE.core?.answerFirst?.unconfirmed(key(row ?? 'library', itemId)) !== undefined);
    }

    /**
     * Asynchronously checks whether a card's parent series is hidden and,
     * if so, hides the card.  Used for episode/season cards in library views.
     * @param {HTMLElement} card The card element.
     * @param {string} itemId The episode/season's Jellyfin item ID.
     */
    function checkAndHideByParentSeries(card: HTMLElement, itemId: string) {
        if (!card || !itemId || !filtersCard(card)) return;
        if (hiddenIdSet.size === 0) return;

        const requestToken=lease(JE,true);
        const requestEpoch = JE.session ? JE.session.getEpoch() : 0;
        getParentSeriesId(itemId).then((seriesId) => {
            if (!requestToken.current() || (JE.session && !JE.session.isCurrent(requestEpoch))) return;
            if (!seriesId) return;
            if (!card.isConnected || getCardItemId(card)!==normalizeId(itemId)) return;
            if (!filtersCard(card)) return;

            if (hiddenIdSet.has(seriesId)) {
                markHiddenByShow(card, seriesId);
            } else if (card.getAttribute(HIDDEN_PARENT_ATTR) === seriesId && card.classList.contains('je-hidden')) {
                card.classList.remove('je-hidden');
                card.removeAttribute(HIDDEN_PARENT_ATTR);
                cardsShown();
            }
        }).catch((e) => {
            console.warn('🪼 Jellyfin Enhanced: Parent series check failed for', itemId, e);
        });
    }

    interface CardOfItem { card: HTMLElement; itemId: string }
    /** Episodes and seasons on the page whose show is not known yet: asked for together, once the page has stopped adding cards. */
    const ofUnknownShow = new Map<HTMLElement, CardOfItem>();
    /** The items whose show the server is being asked for. */
    const asking = new Set<string>();
    const askForShows = () => {
        const asked = [...ofUnknownShow.values()];
        ofUnknownShow.clear();
        for (const { itemId } of asked) asking.add(itemId);
        void batchCheckParentSeries(asked).finally(() => { for (const { itemId } of asked) asking.delete(itemId); });
    };
    const askForShowsSoon = JE.helpers?.debounce ? JE.helpers.debounce(askForShows, SHOW_LOOKUP_DEBOUNCE_MS) : askForShows;

    /**
     * Hides the episodes and seasons of hidden shows. A show that is known is applied at once: the caller may just
     * have shown these cards, or they have just come, and they must not be painted that way.
     */
    function hideByShow(cards: CardOfItem[]) {
        if (hiddenIdSet.size === 0) return;
        for (const entry of cards) {
            const seriesId = getCardShow(entry.card, entry.itemId);
            if (seriesId === undefined) ofUnknownShow.set(entry.card, entry);
            else if (seriesId && hiddenIdSet.has(seriesId)) markHiddenByShow(entry.card, seriesId);
        }
        if (ofUnknownShow.size > 0) askForShowsSoon();
    }

    /**
     * The show of an episode's or a season's card, as far as nobody has to ask the server: remembered, or read off the page.
     * Outside the TV layout Jellyfin writes the show into the card, as a link. The cards on the page of a show or of an
     * episode name none, but belong to that show or to the one named above the episode.
     * `null`: the server knew none, or the card is something else. `undefined`: not known.
     */
    function getCardShow(card: HTMLElement, itemId: string) {
        if (card.dataset.type !== 'Episode' && card.dataset.type !== 'Season') return null;
        if (!parentSeriesCache.get(itemId)) {
            const link = 'a[data-type="Series"][data-id]';
            const named = card.querySelector<HTMLElement>(link)
                ?? card.closest('#itemDetailPage')?.querySelector<HTMLElement>(`.nameContainer ${link}, .btnPlaystate[data-type="Series"][data-id]`);
            if (named?.dataset.id) rememberShow(itemId, named.dataset.id);
        }
        return parentSeriesCache.get(itemId);
    }

    /** For the eye of a card that `getCardShow` does not know the show of. The answer brings the eyes in line. */
    function askForCardShow(card: HTMLElement, itemId: string) {
        if (hiddenIdSet.size === 0 || asking.has(itemId)) return;
        ofUnknownShow.set(card, { card, itemId });
        askForShowsSoon();
    }

    /** Known from elsewhere: hiding that show leaves the item's card hidden, without a look at it in between. */
    function rememberShow(itemId: string, seriesId: string) { parentSeriesCache.set(normalizeId(itemId), normalizeId(seriesId)); }

    function markHiddenByShow(card: HTMLElement, seriesId: string) {
        hideCard(card);
        card.setAttribute(HIDDEN_PARENT_ATTR, seriesId);
        card.removeAttribute(HIDDEN_DIRECT_ATTR);
    }

    /**
     * Asks for the shows of episodes and seasons, 50 in a request, hides those of hidden shows where they go with them, and
     * tells the eyes.
     * @param {Array<{card: HTMLElement, itemId: string}>} uncached Cards needing lookup.
     */
    async function batchCheckParentSeries(uncached: CardOfItem[]) {
        if (hiddenIdSet.size === 0) return;

        // Not bound to the page: an item's show is the same on every page, and Jellyfin brings the page that asked back as it was.
        const requestToken=lease(JE), api=requestToken.api;
        const requestEpoch = JE.session ? JE.session.getEpoch() : 0;
        const canApply = () => requestToken.current() && (!JE.session || JE.session.isCurrent(requestEpoch));
        const mayHide = (card: HTMLElement) => filtersCard(card) && goesWithShow(card);

        const BATCH_SIZE = 50;
        const userId = api.getCurrentUserId();

        for (let start = 0; start < uncached.length; start += BATCH_SIZE) {
            if(!canApply())return;
            const chunk = uncached.slice(start, start + BATCH_SIZE);
            const ids = chunk.map(e => e.itemId).join(',');

            try {
                const result = await api.ajax({
                    type: 'GET',
                    url: api.getUrl('/Items', { userId, Ids: ids, Fields: 'SeriesId' }),
                    dataType: 'json'
                });

                if (!canApply()) return;
                const itemsById = new Map();
                const responseItems = record(result).Items;
                if (!Array.isArray(responseItems)) throw new Error("Invalid item list");
                for (let i = 0; i < responseItems.length; i++) {
                    const item = decodeLibraryItem(responseItems[i]);
                    if(!item.Id)throw new Error("Missing parent lookup item ID");
                    const itemId = normalizeId(item.Id);
                    const seriesId = normalizeId(item.SeriesId) || null;
                    itemsById.set(itemId, seriesId);
                    parentSeriesCache.set(itemId, seriesId);
                }

                // Also cache items that weren't in the response (deleted, etc.)
                for (const entry of chunk) {
                    if (!itemsById.has(entry.itemId)) {
                        parentSeriesCache.set(entry.itemId, null);
                    }
                }

                // Batch apply hiding
                requestAnimationFrame(() => {
                    if (!canApply()) return;
                    for (const { card, itemId } of chunk) {
                        if (!card.isConnected || getCardItemId(card)!==normalizeId(itemId) || !mayHide(card)) continue;
                        const seriesId = parentSeriesCache.get(itemId);
                        if (seriesId && hiddenIdSet.has(seriesId)) markHiddenByShow(card, seriesId);
                    }
                    showsLearnt();
                });
            } catch (e) {
                if (!canApply()) return;
                console.warn('🪼 Jellyfin Enhanced: Batch parent series check failed', e);
                // Fall back to individual lookups for this chunk
                for (const entry of chunk) {
                    if (mayHide(entry.card)) checkAndHideByParentSeries(entry.card, entry.itemId);
                }
            }
        }
    }

    /**
     * Restores visibility for cards matching a set of item IDs.
     * Used when un-hiding items to immediately show them again.
     * @param {Set<string>} idsToRestore Set of item IDs to restore.
     */
    function restoreNativeCardsForIds(idsToRestore: Set<string>) {
        if (!idsToRestore || idsToRestore.size === 0) return;
        // Callers pass IDs straight from the store or from an unhide argument, so they may be
        // dashed; the IDs they are matched against here are not. Canonicalise once, up front.
        const wanted = new Set<string>();
        idsToRestore.forEach((id) => {
            const norm = normalizeId(id);
            if (norm) wanted.add(norm);
        });
        if (wanted.size === 0) return;
        document.querySelectorAll<HTMLElement>(CARD_SEL).forEach((card) => {
            card.removeAttribute(PROCESSED_ATTR);
            const cardId = getCardItemId(card);
            const hiddenBySeriesId = normalizeId(card.getAttribute(HIDDEN_PARENT_ATTR));
            if (hiddenBySeriesId && wanted.has(hiddenBySeriesId) && card.classList.contains('je-hidden')) {
                card.classList.remove('je-hidden');
                card.removeAttribute(HIDDEN_PARENT_ATTR);
                card.removeAttribute(HIDDEN_DIRECT_ATTR);
            } else if (cardId && wanted.has(cardId)) {
                card.classList.remove('je-hidden');
                card.removeAttribute(HIDDEN_DIRECT_ATTR);
            }
        });
        cardsShown();
    }

    /**
     * Triggers a full re-filter of all native cards.  If the user turned filtering off
     * altogether, restores any previously-hidden cards instead.
     */
    function refreshNativeCardVisibility() {
        const frameToken=policyLease(JE);
        if (!getSettings().enabled) {
            document.querySelectorAll(CARD_SEL).forEach(card=>{card.classList.remove("je-hidden");card.removeAttribute(HIDDEN_DIRECT_ATTR);card.removeAttribute(HIDDEN_PARENT_ATTR);card.removeAttribute(PROCESSED_ATTR);});
            cardsShown();
            return;
        }
        requestAnimationFrame(() => {
            if (!frameToken.current()) return;
            filterAllNativeCards();

        });
    }

    /**
     * Filters only newly-added (not yet scanned) native cards. Called as they come, before they are painted: the page
     * can hold a title the server would not send any more (a list Jellyfin kept from before it was hidden, a row the
     * server does not filter), and it must not be seen.
     */
    function filterNativeCards() {
        if (!filtersAnyCard() || hidesNothing()) return;

        const toHide: HTMLElement[] = [];
        const toShow: HTMLElement[] = [];
        const pendingParentChecks = [];
        const cards = document.querySelectorAll<HTMLElement>(CARD_SEL_NEW);
        for (const card of cards) {
            // Not marked as scanned: the filter of the place it is in may be turned on later.
            if (!filtersCard(card)) continue;
            const itemId = getCardItemId(card);
            card.setAttribute(PROCESSED_ATTR, '1');
            card.removeAttribute(HIDDEN_PARENT_ATTR);
            if (!itemId) continue;

            if (isHiddenCard(card, itemId)) {
                toHide.push(card);
                card.setAttribute(HIDDEN_DIRECT_ATTR, '1');
            } else {
                if (card.getAttribute(HIDDEN_DIRECT_ATTR) === '1' && card.classList.contains('je-hidden')) {
                    toShow.push(card);
                    card.removeAttribute(HIDDEN_DIRECT_ATTR);
                }
                if (goesWithShow(card)) pendingParentChecks.push({ card, itemId });
            }
        }

        // All at once, in this frame: a frame later the cards would be painted as they were.
        for (const card of toHide) hideCard(card);
        for (const card of toShow) card.classList.remove('je-hidden');
        cardsShown();

        hideByShow(pendingParentChecks);
    }

    /**
     * Filters ALL native cards on the page (including previously scanned ones).
     * Used after settings changes or when the hidden-items set has been modified.
     */
    function filterAllNativeCards() {
        if (!getSettings().enabled) return;

        const toHide: HTMLElement[] = [];
        const toShow: HTMLElement[] = [];
        const pendingParentChecks = [];
        // With nothing on the list only cards that still are hidden have to change; every page of a film comes by here twice.
        const cards = document.querySelectorAll<HTMLElement>(hidesNothing() ? CARD_SEL_HIDDEN : CARD_SEL);
        for (const card of cards) {
            const itemId = getCardItemId(card), filtered = filtersCard(card);
            card.toggleAttribute(PROCESSED_ATTR, filtered);
            card.removeAttribute(HIDDEN_PARENT_ATTR);
            if (!itemId) continue;

            if (filtered && isHiddenCard(card, itemId)) {
                toHide.push(card);
                card.setAttribute(HIDDEN_DIRECT_ATTR, '1');
                continue;
            }
            if (card.classList.contains('je-hidden')) {
                toShow.push(card);
                card.removeAttribute(HIDDEN_DIRECT_ATTR);
            }
            if (filtered && goesWithShow(card)) pendingParentChecks.push({ card, itemId });
        }

        // All at once, in this frame: a frame later the cards would be painted as they were.
        for (const card of toHide) hideCard(card);
        for (const card of toShow) card.classList.remove('je-hidden');
        cardsShown();

        hideByShow(pendingParentChecks);
    }

    // ============================================================
    // Native observer setup
    // ============================================================

    const isHomePage = () => /^!?\/?(home(\.html)?)?(\?.*)?$/i.test(window.location.hash.replace(/^#/, ''));

    /**
     * Starting playback makes the server drop a Continue Watching hide, or keep only its Next Up half. So Home reads the
     * list again when it is shown and the list holds such a hide; else the resumed title would stay hidden there.
     */
    async function rereadContinueWatchingHides() {
        const held = Object.values(getHiddenData().items).some(item => ['continuewatching', 'homesections'].includes((item.hideScope || '').toLowerCase()));
        if (!held) return;
        const token = lease(JE);
        // A list that changed while it was read is not applied: read it once more.
        if (!(await refresh()) && token.current()) await refresh();
    }

    /**
     * Sets up page-navigation and MutationObserver hooks to trigger card
     * filtering and button injection when new cards appear in the DOM.
     */
    let observerInstalled=false;
    function setupNativeObserver() {
        if(observerInstalled)return;observerInstalled=true;
        // Use onViewPage for page navigation — much cheaper than a body MutationObserver
        if (JE.helpers?.onViewPage) {
            JE.helpers.onViewPage(() => {
                // Detail pages load episodes asynchronously — staggered re-scans catch late-rendered cards
                if (getCurrentNativeSurface() === 'details') {
                    const rescan = () => {
                        refreshNativeCardVisibility();
                        addLibraryHideButtonsSoon(); // for the cards the user chose: library, cast or both
                    };
                    setTimeout(rescan, DETAIL_RESCAN_DELAY_MS);
                    setTimeout(rescan, DETAIL_FINAL_RESCAN_DELAY_MS);
                }
                if (isHomePage()) void rereadContinueWatchingHides();
            });
        }

        // Lightweight observer for card/list containers
        if (typeof JE?.helpers?.onBodyMutation === 'function') {
            // Priority 10: hidden-content must run before other subscribers (tags, bookmarks, etc.)
            // so it can filter/hide cards before other modules waste time processing them
            JE.helpers.onBodyMutation('hidden-content', (mutations) => {
                const settings = getSettings();
                if (!settings.enabled) return;
                const shouldFilter = !hidesNothing();
                const shouldAddButtons = settings.showHideButtons && (settings.showButtonLibrary || settings.showButtonCast);
                if (!shouldFilter && !shouldAddButtons) return;
                let hasNewItems = false;
                for (let i = 0; i < mutations.length; i++) {
                    const added = mutations[i]?.addedNodes;
                    if (!added) continue;
                    for (let j = 0; j < added.length; j++) {
                        const node = added[j];
                        if (node instanceof Element && (
                            node.classList?.contains('card') ||
                            node.classList?.contains('listItem') ||
                            node.querySelector?.('.card[data-id], .listItem[data-id]')
                        )) {
                            hasNewItems = true;
                            break;
                        }
                    }
                    if (hasNewItems) break;
                }
                if (hasNewItems) {
                    if (shouldFilter) filterNativeCards();
                    if (shouldAddButtons) addLibraryHideButtonsSoon();
                }
            }, { priority: 10 });
        }
    }

    Object.assign(internal, {
        getCardSurface,
        getCardItemId,
        isHiddenOnSurface,
        rememberShow,
        getCardShow,
        askForCardShow,
        onShowsLearnt: (told: () => void) => { showsLearnt = told; },
        restoreNativeCardsForIds,
        refreshNativeCardVisibility,
        filterNativeCards,
        filterAllNativeCards,
        setupNativeObserver,
    });

})(host.JellyfinEnhanced);
