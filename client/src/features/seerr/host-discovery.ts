import type { Live } from '../../core/live';
import type { PageLoader } from '../shared/standalone-page';
import type { ObserveTabContainers } from '../shared/tab-container';
import type {
    DiscoveryAddressFacade, DiscoveryBaseFacade, DiscoveryBusyFacade, DiscoveryConfigKey, DiscoveryEntryFacade, DiscoveryFilterFacade, DiscoveryFiltersFacade,
    DiscoveryMenuFacade, DiscoveryRolesFacade, DiscoverySectionFacade, FeedKind, LoadMore, ScrollHint,
    ScrollOptions, ScrollState, SeerrResult
} from './discovery/types';
import type { RecommendationsFacade, RecommendationsStage } from './recommendations/types';
import type { CardBatches } from './details/scroll/card-batches';
import { featureContext, type FeatureContext } from '../../host/context';

type DiscoverySwitches = { readonly [K in DiscoveryConfigKey]?: boolean };
export interface DiscoveryConfig extends DiscoverySwitches {
    readonly JellyseerrExcludeLibraryItems?: boolean;
    readonly JellyseerrExcludeBlocklistedItems?: boolean;
    readonly TmdbEnabled?: boolean;
    readonly RecommendationsPageEnabled?: boolean;
    readonly RecommendationsUsePluginPages?: boolean;
    readonly RecommendationsUseCustomTabs?: boolean;
    readonly RecommendationsUseNativeTab?: boolean;
    /** The admin's default region: the region whose streaming services and content ratings the filters offer. */
    readonly DEFAULT_REGION?: string;
    readonly JellyseerrEnabled?: boolean;
    /** The region is instead the user's Seerr streaming region, once known. */
    readonly ElsewhereUseSeerrRegion?: boolean;
}
export interface DiscoveryLease { readonly signal: AbortSignal; isCurrent(): boolean }
export interface DiscoverySession {
    getEpoch(): number;
    isCurrent(epoch: number): boolean;
    getUserId?(): string | null;
    getServerId?(): string | null;
    onUserChange(name: string, callback: () => void): (() => void) | void;
    createLease?(): DiscoveryLease;
}
export interface DiscoveryRequestManager {
    getCached(key: string): unknown;
    setCache(key: string, data: unknown, requestedAt?: number): void;
    cacheStamp?(): number;
    fetchWithRetry(url: string, options: RequestInit): Promise<Response>;
    deduplicatedFetch(key: string, fetcher: () => Promise<unknown>, signal?: AbortSignal): Promise<unknown>;
    withConcurrencyLimit<T>(work: () => Promise<T>, options?: { readonly priority?: 'low'; readonly outside?: string | undefined }): Promise<T>;
    metrics?: { readonly enabled: boolean };
    startMeasurement?(name: string): void;
    endMeasurement?(name: string): void;
}
export interface DiscoveryApi {
    checkUserStatus?(options?: { again?: boolean }): Promise<unknown>;
    /** The user's Seerr streaming region once read (core contract `SeerrApiFacade.streamingRegion`). */
    streamingRegion?: string | null;
    getStreamingRegion?(): Promise<string | null>;
    fetchCollectionDetails?(collectionId: number, options?: { throwOnError?: boolean }): Promise<unknown>;
    /** For an answer that may be from before a request (core/movie-requests.ts). */
    answerFromNow?(): <T>(answer: T) => T;
    fetchGenreSlider?(mediaType: FeedKind, onFresh?: (slider: unknown) => void): Promise<unknown>;
}
export interface DiscoveryCardUi {
    createJellyseerrCard?(item: SeerrResult, active: boolean, userFound: boolean): HTMLElement | null;
    releasePosters?(root?: HTMLElement | DocumentFragment): void;
}
export interface DiscoveryScrollEngine {
    cardsNeeded?(container: HTMLElement | null, hint: ScrollHint | null | undefined, fallback?: number): number;
    setupInfiniteScroll(state: ScrollState, sectionSelector: string, loadMore: LoadMore, hasMore: () => boolean,
        isLoading: () => boolean, options?: ScrollOptions): void;
    cleanupInfiniteScroll(state: ScrollState): void;
    readonly appendInSlices?: CardBatches['appendInSlices'];
    readonly cardsInView?: CardBatches['cardsInView'];
}
/** What the discovery group uses of the component loader (`JE.loader`). */
export interface DiscoveryLoader extends PageLoader {
    ensure(ids: readonly string[], options?: { readonly pace?: 'background' }): Promise<void>;
}
export interface BodySubscription { unsubscribe(): void }
export interface DiscoveryHelpers {
    getItemCached?(itemId: string): unknown;
    onBodyMutation?(id: string, callback: () => void): BodySubscription;
    onSidebarRebuilt?(id: string, selector: string, inject: () => void): () => void;
    onNavigate?(callback: () => void): () => void;
    getHeaderElement?(): Element | null;
    getHeaderBottom?(): number;
    isActiveTabContainer?(element: HTMLElement): boolean;
    observeTabContainers?: ObserveTabContainers<{ teardown(): void }>;
}
export interface DiscoveryLifecycle {
    onTeardown(callback: () => void): unknown;
    teardownOn(event: 'navigate'): () => void;
}
export type ViewListener = (view: string | null | undefined, element: Element | null | undefined) => void;
export interface DiscoveryCore {
    lifecycle?: { register(name: string): DiscoveryLifecycle };
    navigation?: {
        onNavigate(callback: () => void): () => void;
        onViewPage(callback: ViewListener): () => void;
        /** Changes the address without it being a navigation for the plugin (the filters a page keeps in its address). */
        setAddressQuietly?(state: unknown, url: string, push?: boolean): void;
    };
    ui?: { createSkeletonRows(titles: Array<string | null>, cards?: number, tiles?: boolean): HTMLElement; isTvLayout?(): boolean; rememberFocus?(): () => void };
}
export interface SeerrDiscoveryHost {
    live?: Live;
    pluginConfig?: DiscoveryConfig;
    t?(key: string, params?: Record<string, string | number>): string;
    toast?(message: string, duration?: number, options?: { failed?: boolean }): void;
    session?: DiscoverySession;
    requestManager?: DiscoveryRequestManager;
    jellyseerrAPI?: DiscoveryApi;
    jellyseerrUI?: DiscoveryCardUi;
    seerrStatus?: { readonly MEDIA: { readonly BLOCKED: number } };
    seamlessScroll?: DiscoveryScrollEngine;
    helpers?: DiscoveryHelpers;
    core?: DiscoveryCore;
    loader?: DiscoveryLoader;
    cdn?: { selfhst(file: string): string };
    nativeTabs?: { register(id: string, title: string, mount: (panel: HTMLElement) => void, icon: string): void };
    discoveryFilter?: DiscoveryFilterFacade;
    /** The section's parts, published by discovery-filter-utils.js and read at call time by every entry. */
    discoveryStyles?: { inject(): void };
    discoveryBusy?: DiscoveryBusyFacade;
    discoveryMenu?: DiscoveryMenuFacade;
    discoveryRoles?: DiscoveryRolesFacade;
    discoverySection?: DiscoverySectionFacade;
    discoveryFilters?: DiscoveryFiltersFacade;
    /** Published by discovery-entry.js, in the seerr group; the rest load with the sections. */
    discoveryAddress?: DiscoveryAddressFacade;
    discoveryEntry?: DiscoveryEntryFacade;
    discoveryBase?: DiscoveryBaseFacade;
    recommendationsPage?: RecommendationsFacade;
    internals?: { recommendationsPage?: RecommendationsStage };
}
export interface DiscoveryApiClient {
    getUrl(path: string): string;
    getCurrentUserId(): string;
    accessToken(): string;
    getItem?(userId: string, itemId: string): Promise<unknown>;
    ajax?(request: {
        type: string; url: string; headers?: Record<string, string>; dataType?: string; data?: string; contentType?: string;
    }): Promise<unknown>;
}
interface DiscoveryWindow extends Window {
    JellyfinEnhanced?: SeerrDiscoveryHost;
    ApiClient?: DiscoveryApiClient;
}

/** Only this adapter touches the legacy namespace; each entry reads what it declares above. */
export function discoveryHost(): { JE: SeerrDiscoveryHost; api(): DiscoveryApiClient | undefined } {
    const host: DiscoveryWindow = window;
    const JE = host.JellyfinEnhanced ?? (host.JellyfinEnhanced = {});
    return { JE, api: () => host.ApiClient };
}

/** The discovery group's own `JE.internals` slot (frontend.md §2.3). Its `JE.<name>` facades stay on the typed bridge. */
export type SeerrDiscoveryOwn = { recommendationsPage?: RecommendationsStage };
/** Other features' facades the discovery group reads (published by their owners; optional, they may load later). */
export interface SeerrDiscoveryPeers { hiddenContent: { filterJellyseerrResults(results: SeerrResult[], surface: string): SeerrResult[] } }
export type SeerrDiscoveryContext = FeatureContext<SeerrDiscoveryOwn, SeerrDiscoveryPeers, SeerrDiscoveryHost>;
const discoveryContexts = new WeakMap<SeerrDiscoveryHost, SeerrDiscoveryContext>();
/** The feature context around a discovery-group bridge, one per bridge object. */
export function discoveryContext(JE: SeerrDiscoveryHost): SeerrDiscoveryContext {
    let ctx = discoveryContexts.get(JE);
    if (!ctx) {
        ctx = featureContext<SeerrDiscoveryOwn, SeerrDiscoveryPeers, SeerrDiscoveryHost>('seerr', JE, {
            internalSlots: ['recommendationsPage'],
            internalsObject: () => JE.internals ?? (JE.internals = {}),
        });
        discoveryContexts.set(JE, ctx);
    }
    return ctx;
}

/** Consumers read the facade at call time: it is the published owner, and it may be replaced. */
export function filterOf(JE: SeerrDiscoveryHost): DiscoveryFilterFacade {
    if (!JE.discoveryFilter) throw new Error('Discovery filter utilities are not loaded');
    return JE.discoveryFilter;
}
export function sectionOf(JE: SeerrDiscoveryHost): DiscoverySectionFacade {
    if (!JE.discoverySection) throw new Error('Discovery section parts are not loaded');
    return JE.discoverySection;
}
export function entryOf(JE: SeerrDiscoveryHost): DiscoveryEntryFacade {
    if (!JE.discoveryEntry) throw new Error('Discovery entry is not loaded');
    return JE.discoveryEntry;
}
export function baseOf(JE: SeerrDiscoveryHost): DiscoveryBaseFacade {
    if (!JE.discoveryBase) throw new Error('Discovery base is not loaded');
    return JE.discoveryBase;
}
export function translate(JE: SeerrDiscoveryHost, key: string, params?: Record<string, string | number>): string {
    return JE.t?.(key, params) ?? key;
}
/** Cancels `controller` with the session epoch it was created in, including silent adoption. */
export function bindToSession(JE: SeerrDiscoveryHost, controller: AbortController): void {
    const lease = JE.session?.createLease?.();
    if (!lease) return;
    if (lease.signal.aborted) { controller.abort(); return; }
    lease.signal.addEventListener('abort', () => controller.abort(), { once: true, signal: controller.signal });
}
/** The identity a cache entry belongs to. Empty only on a host without a session. */
export function identityKey(JE: SeerrDiscoveryHost): string {
    const session = JE.session;
    if (!session) return '';
    return `${session.getServerId?.() ?? ''}:${session.getUserId?.() ?? ''}:${session.getEpoch()}`;
}
