import type { PipelineApi, PipelineRenderer, PipelineRendererConfig, RenderExtras } from './contract';
import { isRecord, type JsonRecord } from './dto';
import type { HeldEntry } from './held-entries';
import type { FirstEpisodeRef } from './series-lookup';
import type { TagApiClient, TagRuntimeBridge } from './tag-pipeline';

export interface ItemFacts { entry: JsonRecord; fetchedAt: number; expires: number; seasonKey: string | null }
/** The token a card waits on while its look needs item data. */
export type CardWait = false | undefined | { cardId: string; generation: number };
export interface ScannedCard { el: HTMLElement; itemId: string; itemType: string | null; reuse: number }
/**
 * `clear`: takes off what it shows from before, in one step with drawing its new tags. `was`: the tag data these are from,
 * when nothing else is to be found out than whether the server still says the same. `answered`: the server said what it shows.
 * `queuedAt`: performance.now().
 */
export interface QueuedCard extends ScannedCard { renderTarget: HTMLElement; cardId: string; awaiting: CardWait; queuedAt: number; clear?: () => void; was?: JsonRecord | undefined; answered?: boolean }

/** A response's first item. A later item never stands in for a first one that is not an item. */
export function firstItem(response: JsonRecord): JsonRecord | null {
    const first: unknown = Array.isArray(response.Items) ? response.Items[0] : null;
    return isRecord(first) ? first : null;
}

// ── Configuration ──────────────────────────────────────────────────

const MEDIA_TYPES = new Set(['Movie', 'Episode', 'Series', 'Season', 'BoxSet', 'Video']);
/** The user's switch of each poster tag type. */
export const TAG_SETTING_KEYS = ['qualityTagsEnabled', 'genreTagsEnabled', 'ratingTagsEnabled', 'ageRatingTagsEnabled', 'statusTagsEnabled', 'languageTagsEnabled', 'awardsTagsEnabled', 'logoTagsEnabled', 'customTagsEnabled'];
export const isMediaType = (type: unknown): boolean => typeof type === 'string' && MEDIA_TYPES.has(type);
export const logPrefix = '🪼 Jellyfin Enhanced [TagPipeline]:';
/** Ids in one /tag-data request; the server refuses more. */
export const SERVER_BATCH_LIMIT = 200;
/**
 * Card images whose item id lives on an ancestor's data-id / data-itemid. The link jellyfin-web lays over a card (at
 * once in its React libraries, elsewhere when the card is hovered) has the same class, and is not another card. (Said of its
 * parent: engines before Chrome 88 take no path in a :not().)
 */
export const CARD_IMAGE_SELECTOR = ':not(.cardOverlayContainer) > .cardImageContainer, div.listItemImage';

/** The groups the renderers put on a card, and the marks they leave on it. */
export const OVERLAYS = ['quality', 'rating', 'genre', 'language', 'age-rating', 'status', 'awards', 'logo', 'custom'];
export const TAGGED_ATTRIBUTES = OVERLAYS.map(name => `data-je-${name}-tagged`);

/** The pipeline's mutable state, shared by every module (one object per createTagPipeline call). */
export interface PipelineState {
    /** What the server said of each item asked for (held-entries.ts), the last answered at the end. */
    readonly held: Map<string, HeldEntry>;
    entryGeneration: number; // bumped when they are all forgotten: answers still on their way are then not for this user or guard
    indexOff: boolean; // the server answered that its tag index is off: cards use tag-data for the rest of this session
    serverCacheWait: number; // bumped to end the running waitForServerCache()
    lastNavigationRoute: string | null; // route key of the last navigation the pipeline acted on (see navigationRoute)
    reviewRatings: Map<string, number> | null; // Map<"mediaType:tmdbKey", average> from the payload; null = unavailable
    reviewRevision: string | null; // the server's name for them: asked with, they are not sent again
    reviewRatingsRequestedAt: number; // performance.now() when the request behind reviewRatings started
    readonly reviewRatingsListeners: Set<(changed: Set<string> | null) => void>; // called with the changed keys (Set, or null = all) when averages change
    // ── State ──────────────────────────────────────────────────────────
    readonly renderers: Map<string, PipelineRenderer>; // name → { render, isEnabled, needsFirstEpisode, needsParentSeries }
    processedCards: WeakSet<Element>; // let, not const — needs reassignment on reinit
    readonly firstEpisodeCache: Map<string, Promise<JsonRecord | null>>; // seriesId → Promise<item|null>
    // Caller-filtered Series/Season facts from /tag-data, shared with server-cache readers.
    readonly seasonFactIds: Map<string, string>; // seriesId:season → normalized season id
    readonly itemFacts: Map<string, ItemFacts>; // normalized id → { entry, fetchedAt, expires, seasonKey }
    readonly parentSeriesCache: Map<string, Promise<JsonRecord | null>>; // seriesId → Promise<item|null>
    fetchTimer: ReturnType<typeof setTimeout> | null;
    pipelineStarted: boolean; // initialize() has wired the observers
    startWhenRendererRegisters: boolean; // initialize() ran with no tag type enabled
    isProcessing: boolean;
    batchGeneration: number; // Incremented on navigation to cancel stale in-flight batches
    /** Release a retired drain even if a first-episode request is still pending. */
    cancelBatchWait: (() => void) | null;
    activeBatch: QueuedCard[]; // entries whose request is currently in flight
    requestQueue: QueuedCard[];
    /** Card images whose tag data could not be had, until they are asked for again (ask-again.ts); and how many questions failed since the last answer. */
    readonly failed: Set<HTMLElement>;
    failures: number;
    readonly cardReuse: WeakMap<Element, number>; // card image → invalidations from reuse or updated metadata (scan.ts release)
    // The server's effective data-affecting strip policy for this user's tag entries and /tag-data answers
    // ("none": nothing; SpoilerTagDataStripper.TagStripRevision): the page-load bootstrap's value, then that of
    // the latest answer. Null while unknown: after a user switch or Spoiler Guard change until the next answer.
    // Renderers keeping /tag-data results across page loads stamp them with it
    // and fetch again when it differs (core/tag-renderer-base.js).
    tagStripRevision: string | null;
    /** itemId → { Type, SeriesId, LibraryId, Genres, OfficialRating, at }; null = not loaded */
    lookFacts: Map<string, JsonRecord>|null;
    lookFactsSaveRegistered: boolean;
}

/**
 * The initial state.
 * @param JE - The tag runtime bridge.
 */
export function createPipelineState(JE: TagRuntimeBridge): PipelineState {
    let prefetchedStripRevision: unknown;
    try { prefetchedStripRevision = JE.takePrefetched?.('TagStripRevision'); } catch { /* Unknown until an authoritative answer. */ }
    return {
        held: new Map<string, HeldEntry>(),
        entryGeneration: 0,
        indexOff: false,
        serverCacheWait: 0,
        lastNavigationRoute: null,
        reviewRatings: null,
        reviewRevision: null,
        reviewRatingsRequestedAt: 0,
        reviewRatingsListeners: new Set<(changed: Set<string> | null) => void>(),
        renderers: new Map<string, PipelineRenderer>(),
        processedCards: new WeakSet<Element>(),
        firstEpisodeCache: new Map<string, Promise<JsonRecord | null>>(),
        seasonFactIds: new Map<string, string>(),
        itemFacts: new Map<string, ItemFacts>(),
        parentSeriesCache: new Map<string, Promise<JsonRecord | null>>(),
        fetchTimer: null,
        pipelineStarted: false,
        startWhenRendererRegisters: false,
        isProcessing: false,
        batchGeneration: 0,
        cancelBatchWait: null,
        activeBatch: [],
        requestQueue: [],
        failed: new Set<HTMLElement>(),
        failures: 0,
        cardReuse: new WeakMap<Element, number>(),
        tagStripRevision: typeof prefetchedStripRevision === 'string' ? prefetchedStripRevision : null,
        lookFacts: null,
        lookFactsSaveRegistered: false,
    };
}

/** The pipeline modules' functions other modules call (through `deps`), the published api and the host's ApiClient readers. */
export interface PipelineFns {
    /** media-tags/host.ts's ApiClient readers, injected by createTagPipeline (the pipeline's only import of host/). */
    apiClient: () => TagApiClient;
    hasApiClient: () => boolean;
    adoptIdentityObserver: (observer: MutationObserver) => void;
    advanceBatchGeneration: () => void;
    anyTagTypeEnabled: () => boolean;
    api: PipelineApi;
    applyReviewRatings: (answer: JsonRecord, requestedAt: number) => void;
    askEntries: (ids: Iterable<string>) => Promise<void>;
    askAnew: () => Promise<void>;
    askLater: (cards: Iterable<HTMLElement>) => void;
    lookAgain: (cards: ReadonlySet<HTMLElement>, now: number) => void;
    planQuestion: (now?: number, asked?: number) => void;
    unansweredDueAt: (id: string) => number;
    asksAnswered: () => Promise<void>;
    drawableEntry: (id: string) => JsonRecord | null | undefined;
    dropKept: () => void;
    dropRecent: (signedOut?: boolean) => void;
    enrichedLookFacts: (facts: JsonRecord | undefined) => boolean;
    drawnFrom: (itemId: string) => { readonly entry: JsonRecord | null } | undefined;
    entriesArrived: (changed?: readonly string[], tagData?: ReadonlyMap<string, JsonRecord>, own?: ReadonlySet<HTMLElement>) => void;
    entriesServed: () => boolean;
    entryDue: (id: string) => boolean;
    entryDueAt: (id: string) => number;
    itemReadAgain: (id: string) => void;
    isEntryGone: (id: string, from: JsonRecord | null | undefined) => boolean;
    isOlderTagData: (item: JsonRecord | undefined, from: JsonRecord | null | undefined) => boolean;
    isTagDataPast: (item: JsonRecord) => boolean;
    sameTagData: (before: JsonRecord | null | undefined, now: JsonRecord | undefined) => boolean;
    forgetDrawnTags: (signedOut?: boolean) => void;
    forgetEntries: () => void;
    forgetItemFacts: (id: string) => void;
    getFirstEpisode: (userId: string, parentId: string, firstEpisodeId?: string | null) => Promise<JsonRecord | null>;
    getParentSeries: (userId: string, seriesId: string) => Promise<JsonRecord | null>;
    hasAnyEnabledRenderer: () => boolean;
    drawWithRenderers: (draw: (renderer: PipelineRenderer, name: string) => void) => void;
    heldEntries: () => JsonRecord[];
    heldEntry: (id: string) => HeldEntry | undefined;
    idleYield: () => Promise<void>;
    idsNearScreen: () => string[];
    initialize: () => void;
    itemFactsExpiry: (id: string) => number;
    itemExtras: (item: JsonRecord) => Promise<RenderExtras>;
    itemLookFacts: (itemId: string, whole?: boolean) => Promise<JsonRecord | null>;
    keepLeaving: (records: readonly MutationRecord[]) => void;
    keepRecent: (ids: readonly string[], news: boolean) => void;
    loadRecent: () => void;
    lookFactsMap: () => Map<string, JsonRecord>;
    lookupItemFacts: (ids: readonly string[]) => Promise<void>;
    needsLibraryFacts: () => boolean;
    noteDrawn: (image: HTMLElement, host: HTMLElement, itemId: string, entry: JsonRecord) => void;
    noteMadeFrom: (image: HTMLElement, item: JsonRecord | null) => void;
    noteSpots: (images: readonly HTMLElement[]) => void;
    noteStripRevision: (revision: string | null) => boolean;
    noteTagData: (item: JsonRecord, at: number) => void;
    onPageAdditions: (mutations: readonly MutationRecord[]) => void;
    pageLeft: (cancelled: readonly HTMLElement[]) => void;
    peekItemFacts: (id: string) => JsonRecord | null;
    peekSeasonFacts: (seriesId: string, season: number) => JsonRecord | null;
    putBack: (image: HTMLElement, itemId: string) => boolean;
    redraw: (renderers: readonly string[]) => void;
    outdateAll: () => void;
    recentEntry: (id: string) => JsonRecord | null;
    registerRenderer: (name: string, config: PipelineRendererConfig) => void;
    releaseReusedCards: (mutations: MutationRecord[]) => void;
    rememberItemFacts: (entry: JsonRecord, id?: unknown, fetchedAt?: number) => void;
    rememberLookFacts: (itemId: string, item: JsonRecord, source?: "tag-data" | "item") => void;
    resetCards: () => void;
    resolveRenderTarget: (el: HTMLElement) => HTMLElement;
    scanPage: () => void;
    holdDrawing: (shown: Promise<void>) => void;
    scheduleFetch: () => void;
    scheduleScan: () => void;
    scanIfDue: () => void;
    shouldSkipElement: (el: HTMLElement) => boolean;
    stillShows: (card: { el: HTMLElement; reuse: number; }) => boolean;
    waitForServerCache: (ready: (entries: Iterable<JsonRecord>) => boolean, options?: { delays?: readonly number[]; }) => Promise<boolean>;
    warmFirstEpisodes: (userId: string, containers: readonly FirstEpisodeRef[]) => void;
    warmParentSeries: (userId: string, seriesIds: readonly string[]) => void;
    wipe: (el: HTMLElement) => void;
}
