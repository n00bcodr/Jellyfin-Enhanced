import type { JsonRecord } from './dto';

export interface TagHot {
    get(itemId: string): unknown;
    set(itemId: string, payload: unknown): TagHot;
    delete(itemId: string): boolean;
    clear(): void;
    readonly size: number;
}
/** What one renderer receives from the factory; payloads stay unknown until the renderer narrows them. */
export interface TagCtx {
    readonly name: string;
    readonly logPrefix: string;
    readonly containerClass: string;
    readonly taggedAttr: string;
    readonly hot: TagHot | null;
    readonly cacheTtl: number;
    readonly localStorageEnabled: boolean;
    getPersistent(itemId: string): unknown;
    setPersistent(itemId: string, value: unknown): void;
    deletePersistent(itemId: string): void;
    clearPersistent(): void;
    isTagged(el: HTMLElement): boolean;
    markTagged(el: HTMLElement): void;
    shouldIgnore(el: HTMLElement): boolean;
    injectCss(): void;
    removeExistingOverlay(el: HTMLElement): void;
    commitOverlay(el: HTMLElement, overlay: HTMLElement): boolean;
}
export interface TagCacheSpec {
    key: string;
    legacyPrefix: string | readonly string[];
    hotBucket?: string;
    saveOnUnload?: boolean;
}
export interface RenderExtras {
    firstEpisode?: JsonRecord | null;
    parentSeries?: JsonRecord | null;
    ratingParentSeries?: JsonRecord | null;
    renderTarget?: HTMLElement;
    stripRevision?: string | null;
}
/** Whether render() reads extras.parentSeries (or ratingParentSeries) for this season or episode. */
export type NeedsParentSeries = (item: JsonRecord) => boolean;
/** `letGo`: the entries are not held any more, to save memory; what the cards were drawn from is as true as before. */
export interface RefreshInfo { replaced?: boolean; letGo?: boolean }
export interface TagPipelineSpec {
    render(ctx: TagCtx, el: HTMLElement, item: JsonRecord, extras: RenderExtras): void;
    renderFromCache?(ctx: TagCtx, el: HTMLElement, itemId: string): boolean;
    renderFromServerCache?(ctx: TagCtx, el: HTMLElement, entry: JsonRecord, itemId: string): void;
    /** The tags drawn from this entry are back on the page in a new card: bring up to date what depends on more than the entry, the card's spot and the settings. */
    returned?(ctx: TagCtx, el: HTMLElement, entry: JsonRecord, itemId: string): void;
    onServerCacheRefresh?(ctx: TagCtx, updatedIds: readonly string[] | null, info?: RefreshInfo): void;
    cleanup?(ctx: TagCtx): void;
    needsFirstEpisode?: boolean;
    needsParentSeries?: NeedsParentSeries | undefined;
    needsLatestEpisode?: boolean;
}
export interface TagPositionSpec { userKey: string; pluginKey: string; fallback: string }
export interface TagSpec {
    logPrefix: string;
    settingKey: string;
    containerClass: string;
    taggedAttr: string;
    styleId?: string;
    buildCss?(ctx?: TagCtx): string;
    position?: TagPositionSpec;
    cache?: TagCacheSpec;
    ignoreSelectors?: readonly string[];
    searchPageIgnoreSelector?: string;
    shouldIgnore?(el: HTMLElement, defaultMatcher: (el: HTMLElement) => boolean): boolean;
    pipeline?: TagPipelineSpec;
}
/** The renderer as the pipeline drives it. */
export interface PipelineRendererConfig {
    render(el: HTMLElement, item: JsonRecord, extras: RenderExtras): void;
    renderFromCache?: ((el: HTMLElement, itemId: string) => boolean) | undefined;
    renderFromServerCache?: ((el: HTMLElement, entry: JsonRecord, itemId: string) => void) | undefined;
    returned?: ((el: HTMLElement, entry: JsonRecord, itemId: string) => void) | undefined;
    onServerCacheRefresh?: ((updatedIds: readonly string[] | null, info?: RefreshInfo) => void) | undefined;
    /** Take its tags off one card that is about to be drawn again: `changed`, or because they have no place there any more. */
    undraw?: ((el: HTMLElement, changed: boolean) => void) | undefined;
    cleanup?: (() => void) | undefined;
    isEnabled(): boolean;
    needsFirstEpisode?: boolean;
    needsParentSeries?: NeedsParentSeries | undefined;
    needsLatestEpisode?: boolean;
    injectCss?: (() => void) | undefined;
}
export interface PipelineRenderer {
    render: PipelineRendererConfig['render'];
    renderFromCache: ((el: HTMLElement, itemId: string) => boolean) | null;
    renderFromServerCache: ((el: HTMLElement, entry: JsonRecord, itemId: string) => void) | null;
    returned: ((el: HTMLElement, entry: JsonRecord, itemId: string) => void) | null;
    onServerCacheRefresh: ((updatedIds: readonly string[] | null, info?: RefreshInfo) => void) | null;
    undraw: ((el: HTMLElement, changed: boolean) => void) | null;
    isEnabled(): boolean;
    needsFirstEpisode: boolean;
    needsParentSeries: NeedsParentSeries | null;
    needsLatestEpisode: boolean;
    injectCss: (() => void) | null;
    cleanup: (() => void) | null;
}
export interface PipelineApi {
    registerRenderer(name: string, config: PipelineRendererConfig): void;
    initialize(): void;
    getFirstEpisode(userId: string, parentId: string, firstEpisodeId?: string | null): Promise<JsonRecord | null>;
    getParentSeries(userId: string, seriesId: string): Promise<JsonRecord | null>;
    rememberItemFacts(entry: JsonRecord, id?: unknown, fetchedAt?: number): void;
    peekItemFacts(id: string): JsonRecord | null;
    /** Until when peekItemFacts answers for an item: Infinity while its tag entry is held, a fetched projection's expiry, 0 for none. */
    itemFactsExpiry(id: string): number;
    lookupItemFacts(ids: readonly string[]): Promise<void>;
    peekSeasonFacts(seriesId: string, season: number): JsonRecord | null;
    peekServerEntry(itemId: string): JsonRecord | null;
    getRenderer(name: string): PipelineRenderer | undefined;
    /** The renderers in the order they draw a card, which is how the tags of one corner stand. */
    rendererNames(): string[];
    itemLookFacts(itemId: string, whole?: boolean): Promise<JsonRecord | null>;
    itemExtras(item: JsonRecord): Promise<RenderExtras>;
    serverEntries(): Iterable<JsonRecord>;
    waitForServerCache(ready: (entries: Iterable<JsonRecord>) => boolean, options?: { delays?: readonly number[] }): Promise<boolean>;
    stopWaitingForServerCache(): void;
    getReviewRatings(): Promise<Map<string, number> | null>;
    peekReviewRatings(): Map<string, number> | null;
    getReviewRatingsRequestedAt(): number;
    tagStripRevision(): string | null;
    onReviewRatingsChanged(listener: (changed: Set<string> | null) => void): void;
    clearProcessed(): void;
    invalidateServerCache(): Promise<void>;
    /** Look through the page in the next idle moment, and draw what has no tags yet. */
    scheduleScan(): void;
    /** Do that now, if it is due; what `redraw` was asked for too. */
    scanIfDue(): void;
    /**
     * Settings changed what these renderers show, or where (none named): draw the cards that have tags again, on screen
     * before the next paint, the others in idle time. Each keeps what it shows until then, and the other groups stay.
     */
    redraw(renderers: readonly string[]): void;
    /** What the server answered may be different now: ask again for the cards near the screen, and draw the ones that changed. */
    askAnew(): Promise<void>;
}
export interface RendererApi {
    chipBaseCss(selector: string, code?: boolean): string;
    registerStyles(spec: TagSpec): void;
    ensureStyles(settings: unknown, owner: object): void;
    releaseStyles(owner: object): void;
    register(name: string, spec: TagSpec): TagCtx;
    reinitialize(name: string, spec?: TagSpec): void;
    resolvePosition(userKey: string, pluginKey: string, fallback: string): ResolvedPosition;
    isIgnoredContext(el: HTMLElement | null | undefined): boolean;
    applyCornerStacking(hostOrHosts: HTMLElement | readonly HTMLElement[]): void;
    scheduleCornerStacking(host: HTMLElement | null | undefined): void;
}
export interface ResolvedPosition {
    pos: string;
}
export interface DirectPlayResult {
    directPlay: boolean;
    remux: boolean;
    reasons: string[];
    container: string | null;
    video: string | null;
    audio: string | null;
}
