import { apiClient, hasApiClient, type TagApiClient, type TagRuntimeBridge, type UrlParams } from '../host';
import { createAskAgain } from './ask-again';
import type { PipelineApi } from './contract';
import type { JsonRecord } from './dto';
import { createHeldEntries } from './held-entries';
import { createItemFacts } from './item-facts';
import { createKeptCards } from './kept-cards';
import { followSettings } from './live-tags';
import { createLookFacts } from './look-facts';
import { createQueue } from './queue';
import { createRecentEntries } from './recent-entries';
import { createRenderers } from './renderers';
import { createReviewRatings } from './review-ratings';
import { createScan } from './scan';
import { createSeriesLookup } from './series-lookup';
import { createPipelineState, logPrefix, OVERLAYS, type PipelineFns, TAGGED_ATTRIBUTES } from './state';

// The pipeline modules reach the feature host (../host.ts) only through this file: they import these types from
// here and get apiClient/hasApiClient through `deps` (feature-boundaries rule 1).
export type { TagApiClient, TagRuntimeBridge, UrlParams };

/** How often a start waits for the shared body observer, and how many times: a minute in all. */
const START_RETRY_MS = 100;
const MAX_POSTPONED_STARTS = 600;
/**
 * Among the subscribers that hear of new cards before they are painted: after Hidden Content (10), which hides
 * cards that then get no tags.
 */
const BODY_PRIORITY = 5;

const OVERLAY_SELECTOR = OVERLAYS.map(name => `.${name}-overlay-container`).join(', ');
const TAGGED_SELECTOR = TAGGED_ATTRIBUTES.map(name => `[${name}]`).join(', ');

/**
 * Key identifying the page the current URL shows, for telling a page
 * change from the search page rewriting its `query` parameter: path and
 * hash route plus every query parameter except `query`, which only the
 * search box uses (a details page's identity lives in `id`, a list's in
 * `parentId`/`genreId`/..., so those still count as a change).
 * */
function navigationRoute(): string {
    const url = new URL(window.location.href);
    const [hashPath, hashQuery = ''] = url.hash.split('?');
    const params = new URLSearchParams(hashQuery);
    for (const [name, value] of url.searchParams) params.append(name, value);
    params.delete('query');
    params.sort();
    return `${url.pathname}${hashPath}?${params}`;
}

/**
 * @file Unified tag pipeline for Jellyfin Enhanced
 * Replaces the 5 independent scan/fetch/queue loops in the tag systems with a single
 * pipeline: find the cards on screen → ask the server for their items in one request → fan out to renderers.
 *
 * Each tag module (genre, language, quality, rating) registers a pure renderer function.
 * The pipeline handles all scanning, fetching, caching, and scheduling.
 *
 * The pipeline is split by concern (frontend.md §1b): state.ts holds the shared mutable state and
 * constants; scan (with scan-order) finds cards and draws them from held-entries, which asks the server and hands the
 * last visit's to recent-entries, while kept-cards carries finished tags from a page to the next one that shows the card; queue, with series-lookup and item-facts, is the way for items the server's index
 * does not have; ask-again plans the next question when one failed. Each is a `create*(s, JE, deps)` factory over that state. A call into another module goes through `deps`, which
 * createTagPipeline fills before any of them runs, so the modules never import each other.
 * @param JE - The tag runtime bridge.
 */
export function createTagPipeline(JE: TagRuntimeBridge) {
    const s = createPipelineState(JE);
    const deps = {} as PipelineFns;
    Object.assign(deps,
        { apiClient, hasApiClient },
        createItemFacts(s, JE, deps),
        createRenderers(s, JE, deps),
        createSeriesLookup(s, JE, deps),
        createHeldEntries(s, JE, deps),
        createRecentEntries(s, JE, deps),
        createReviewRatings(s),
        createLookFacts(s, JE, deps),
        createKeptCards(s, JE, deps),
        createScan(s, JE, deps),
        createQueue(s, JE, deps),
        createAskAgain(s, deps),
    );

    // ── Lifecycle ──────────────────────────────────────────────────────

    /** Starts already put off because the shared body observer was not there yet. */
    let postponedStarts = 0;

    /**
     * Initialize the tag pipeline: register mutation observer, navigation handler, and inject base CSS.
     * */
    function initialize(): void {
        if (!JE.helpers?.onBodyMutation) {
            postponedStarts++;
            if (postponedStarts > MAX_POSTPONED_STARTS) {
                console.error(`${logPrefix} helpers.onBodyMutation never became available; tags stay off`);
                return;
            }
            if (postponedStarts === 1) console.warn(`${logPrefix} helpers.onBodyMutation not available, retrying...`);
            setTimeout(initialize, START_RETRY_MS);
            return;
        }
        if (s.pipelineStarted) return;
        // No tag type is enabled, so nothing would ever be drawn: don't download
        // the server cache, store it, or refresh it on every navigation. Turning
        // a tag type on later registers its renderer, which starts the pipeline.
        if (!deps.anyTagTypeEnabled()) {
            s.startWhenRendererRegisters = true;
            console.log(`${logPrefix} No tag renderers enabled; idle until one is`);
            return;
        }
        s.startWhenRendererRegisters = false;
        s.pipelineStarted = true;

        JE.helpers.onBodyMutation('tag-pipeline', deps.onPageAdditions, { priority: BODY_PRIORITY });

        // Cards reused in place for another item (see releaseReusedCards):
        // one attribute observer for the page, never one per card. It hears
        // the item id attributes page-wide, and the artwork of each scanned
        // card image through that image's own registration (scan.ts watchArtwork).
        const createObserver = JE.core?.dom?.createObserver || JE.helpers?.createObserver;
        if (typeof createObserver === 'function') {
            const observer: unknown = createObserver('tag-pipeline-card-identity', deps.releaseReusedCards, document.body, {
                subtree: true, attributes: true, attributeFilter: ['data-id', 'data-itemid'], attributeOldValue: true,
            });
            if (observer instanceof MutationObserver) deps.adoptIdentityObserver(observer);
        }

        if (JE.helpers.onNavigate) {
            s.lastNavigationRoute = navigationRoute();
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
                if (route === s.lastNavigationRoute) return;
                s.lastNavigationRoute = route;
                // Invalidate any in-flight batch processing (don't reset isProcessing
                // directly — let stale batches finish naturally and discard results)
                deps.advanceBatchGeneration();
                s.firstEpisodeCache.clear();
                s.parentSeriesCache.clear();
                const cancelled = [...[...s.requestQueue, ...s.activeBatch].map(({ el }) => el), ...s.failed];
                s.requestQueue = [];
                s.failed.clear();
                // The discarded queue must not leave a debounce behind.
                if (s.fetchTimer) clearTimeout(s.fetchTimer);
                s.fetchTimer = null;
                deps.pageLeft(cancelled);
            });
        }

        // Base CSS for the tag host and the group containers inside it. The containers used
        // to carry `contain: layout style` (from when cards scaled on hover). It made each one
        // a stacking context of its own, around six a card, which cost more to paint, composite
        // and hit-test on every frame than it saved: they are flex containers positioned by
        // their slot, so nothing about their layout or paint order needs it. (Chromium painted
        // a contained box from a whole pixel; layout/snap.ts moves the containers there instead.)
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
                    html:not(.layout-mobile) .je-tag-host .quality-overlay-label, html:not(.layout-mobile) .je-tag-host .language-chip {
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

        const firstPosters = JE.loader?.firstView?.();
        if (firstPosters) deps.holdDrawing(firstPosters);
        start();
        console.log(`${logPrefix} Initialized`);
    }


    /** Take in the cards on the page: drawn from the last visit where it knows them, and asked for. */
    function start(): void {
        deps.loadRecent();
        deps.scanPage();
    }

    /**
     * Forget every tag entry, here and in the browser's store, and take the tags drawn from them off the page: what
     * they were stripped by has changed. The next scan asks for the cards on the page again.
     * @param signedOut - Their user is gone.
     */
    function forgetDrawnTags(signedOut = false): void {
        deps.dropRecent(signedOut);
        forgetFacts();
        clearProcessed();
        // The markers go too: a scan skips a card that says it is tagged.
        try {
            document.querySelectorAll(OVERLAY_SELECTOR).forEach((el) => el.remove());
            document.querySelectorAll(TAGGED_SELECTOR).forEach((el) => { for (const name of TAGGED_ATTRIBUTES) el.removeAttribute(name); });
            // Pills, dots, hover copies and caption outlets carry no
            // group wrapper class: the layout controller drops them.
            JE.core.tagLayout?.clearAll();
        } catch (err) {
            console.warn(`${logPrefix} Could not clear the tags on the page:`, err);
        }
    }

    /** Forget every tag entry and what the renderers made from one (e.g. quality's serverQualityCache). */
    function forgetFacts(): void {
        deps.forgetEntries();
        for (const renderer of s.renderers.values()) {
            try { renderer.onServerCacheRefresh?.(null); } catch (err) { console.warn(`${logPrefix} A renderer could not drop its tag data:`, err); }
        }
    }

    /** Take every card as new, and give up what was on its way for them. */
    function clearProcessed(): void {
        deps.resetCards();
        s.requestQueue = [];
        s.failed.clear();
        deps.advanceBatchGeneration();
        s.firstEpisodeCache.clear();
        s.parentSeriesCache.clear();
    }

    // ── Expose API ─────────────────────────────────────────────────────

    const api: PipelineApi = {
        registerRenderer: deps.registerRenderer,
        initialize,
        getFirstEpisode: deps.getFirstEpisode,
        getParentSeries: deps.getParentSeries,
        rememberItemFacts: deps.rememberItemFacts,
        peekItemFacts: deps.peekItemFacts,
        itemFactsExpiry: deps.itemFactsExpiry,
        lookupItemFacts: deps.lookupItemFacts,
        peekSeasonFacts: deps.peekSeasonFacts,
        /**
         * The user's tag entry already in memory for an
         * item, without fetching (the status renderer reads parent facts, the
         * tag look lock reads an item's library and genres). The shared entry
         * is read-only; a memory miss is null.
         * @param itemId - Normalised item id.
         * */
        peekServerEntry(itemId: string): JsonRecord|null { return deps.heldEntry(itemId)?.entry ?? null; },
        /** @param name - Renderer name (e.g. 'quality'). */
        getRenderer(name: string) { return s.renderers.get(name); },
        rendererNames: () => [...s.renderers.keys()],
        /** The item data an item's cards are matched on by tag look rules (server entry, remembered, else fetched). */
        itemLookFacts: deps.itemLookFacts,
        /** What a /tag-data item's tags are drawn with besides itself: its first episode, its series. */
        itemExtras: deps.itemExtras,
        /** Every tag entry in memory: those of the cards seen last. */
        serverEntries: deps.heldEntries,
        waitForServerCache: deps.waitForServerCache,
        /** End the running waitForServerCache() (it resolves false). */
        stopWaitingForServerCache() { s.serverCacheWait++; },
        /**
         * Review rating averages that came with the tag entries, once the
         * requests in flight are answered: Map<"mediaType:tmdbKey",
         * average>, or null when none came (the server's index or the poster chips are
         * off) — the user review tags then ask /reviews/ratings themselves.
         * */
        getReviewRatings(): Promise<Map<string, number>|null> {
            return deps.asksAnswered().then(() => s.reviewRatings);
        },
        /**
         * The review rating averages already at hand, without waiting.
         * */
        peekReviewRatings(): Map<string, number>|null { return s.reviewRatings; },
        /** @returns performance.now() when the request behind the current review averages started (0 = none). */
        getReviewRatingsRequestedAt(): number { return s.reviewRatingsRequestedAt; },
        /**
         * What Spoiler Guard's Hide tags strips from this user's /tag-data
         * answers: "none" for nothing, another string for a guard set, null
         * while unknown (before the first answer when the bootstrap did not
         * say, and after a user switch or Spoiler Guard change).
         * */
        tagStripRevision(): string|null { return s.tagStripRevision; },
        /**
         * Subscribe to accepted review averages maps.
         * @param listener - Receives the "mediaType:tmdbKey" keys whose value changed (possibly none), or null for all.
         */
        onReviewRatingsChanged(listener: (changed: Set<string>|null) => void) { s.reviewRatingsListeners.add(listener); },
        // For reinitialize support
        clearProcessed,
        /**
         * Ask for every card's tags anew, and take the ones on the page off meanwhile: this user just changed what
         * Spoiler Guard strips from them.
         */
        async invalidateServerCache() {
            s.tagStripRevision = null;
            // Not started (no tag type enabled): nothing asked for or drawn.
            if (!s.pipelineStarted) return;
            forgetDrawnTags();
            deps.scanPage();
        },
        scheduleScan: deps.scheduleScan,
        scanIfDue: deps.scanIfDue,
        redraw: deps.redraw,
        askAnew: deps.askAnew,
    };

    Object.assign(deps, { initialize, forgetDrawnTags, api });
    JE.tagPipeline = api;
    followSettings(JE, (anew) => {
        s.indexOff = false;
        if (!s.pipelineStarted) return;
        // An entry of the server's index and the item's own tag data can differ. Each card keeps what it shows until its
        // new tags are there: the renderers, which register again now, have every card looked at.
        if (anew) {
            forgetFacts();
            s.lookFacts = null;
            deps.outdateAll();
        }
        deps.loadRecent();
    });


    // Tag entries are one user's: they, what the store keeps of them, the tags on the page and everything on its way
    // go before the credentials change. Cards are looked at again once the new user's settings are live (below).
    JE.session?.onUserChange('tag-pipeline', () => {
        forgetDrawnTags(true);
        s.tagStripRevision = null;
        s.indexOff = false;
        // The outgoing user's remembered tag look facts; the incoming user's
        // stored copy loads (owner checked) on first use.
        s.lookFacts = null;
        s.reviewRatings = null;
        s.reviewRevision = null;
        s.reviewRatingsRequestedAt = 0;
    });

    document.addEventListener('je:user-data-loaded', () => {
        // The incoming user's layout, density and hide-on-hover choice.
        JE.reinitializeTagLayout?.();
        if (s.pipelineStarted) start();
    });


    console.log(`${logPrefix} Module loaded`);
}
