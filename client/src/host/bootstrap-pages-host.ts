import type { BookmarkDocumentResponse, BootstrapResponse, RevisionedSettingsResponse } from '../contracts/generated';
import type { ComponentGroupLoader, LoaderCore, LoaderHelpers } from './component-groups-host';
import type { Live } from '../core/live';

export type JsonRecord = Record<string, unknown>;
export type TranslationParams = Record<string, unknown>;
export type Translations = Record<string, string>;
export type Translate = (key: string, params?: TranslationParams | null) => string;

/** The Jellyfin 12 ApiClient members the loader and page scripts consume. */
export interface LoaderClient {
    ajax(request: { type: 'GET'; url: string; dataType: 'json' | 'text' }): Promise<unknown>;
    getUrl(path: string): string;
    getCurrentUserId?(): unknown;
    getCurrentUser?(): Promise<unknown>;
    accessToken?(): unknown;
    serverId?: unknown;
    _serverInfo?: { Id?: unknown };
    _currentUser?: unknown;
}

/**
 * Jellyfin 12's client keeps the first `getCurrentUser` answer for as long as the tab is open and no longer hears that the
 * account changed. Dropping it makes the next call ask the server, for Jellyfin itself too. False when nothing was kept.
 */
export function forgetHostUser(api: LoaderClient): boolean {
    if (!api._currentUser) return false;
    api._currentUser = null;
    return true;
}

/** Whether a settings page that Jellyfin has dropped since left changes waiting for Apply (host/admin-config-host.ts keepChanges). */
export const settingsWait = (): boolean => !!(window as Window & { jeKeptChanges?: object | null }).jeKeptChanges;

/** Exactly what js/contracts/bootstrap.js publishes; verified before use. */
export interface BootstrapValidator {
    parseBootstrap(value: unknown, expectedUserId: string, isAdmin: boolean): BootstrapResponse;
    parseSettingsDocument(value: unknown, isAdmin: boolean): RevisionedSettingsResponse;
    parseBookmarkDocument(value: unknown): BookmarkDocumentResponse;
}

export interface LoaderSession {
    getEpoch(): number;
    isCurrent(epoch: number): boolean;
    onUserChange(name: string, callback: () => void): unknown;
    /** Absent in copies of the scripts from before it. */
    booted?(): void;
}

/** Settings the loader reads; every other field belongs to the settings feature. */
export interface LoaderSettings {
    /** The component-group rules read further switches by name (statusTagsDirectPlay, isAdmin). */
    [setting: string]: unknown;
    displayLanguage?: string;
    qualityTagsEnabled?: boolean; genreTagsEnabled?: boolean; ratingTagsEnabled?: boolean;
    ageRatingTagsEnabled?: boolean; statusTagsEnabled?: boolean; awardsTagsEnabled?: boolean;
    customTagsEnabled?: boolean; languageTagsEnabled?: boolean; logoTagsEnabled?: boolean; peopleTagsEnabled?: boolean;
}

export interface UserConfigView {
    settings: JsonRecord; shortcuts: unknown; elsewhere: unknown; hiddenContent: unknown;
    bookmark?: unknown; bookmarks?: unknown; settingsRevision?: string | null;
    bookmarkRevision?: string | null; bookmarkBinding?: BookmarkBinding;
}
/** Binds a loaded bookmark document to the host session that read it. */
export interface BookmarkBinding { client: LoaderClient; userId: unknown; token: unknown; baseUrl: string }

export interface CacheManager {
    callbacks: Set<() => void>; dirty: boolean; scheduleId: number | null;
    register(saveCallback: () => void): void;
    unregister(saveCallback: () => void): void;
    markDirty(): void;
    _flush(): void;
    forceSave(): void;
}

export interface LocalCdn {
    url(source: string, path?: string | null): string;
    selfhst(file: string): string;
    flagPng(code: string, size?: string): string;
    flagSvg(code: string): string;
    font(name: string): string;
}

type Hook = () => void;
type FeatureInitializer = 'initializePluginRevisions' | 'initializeEnhancedScript' | 'initializeElsewhereScript'
    | 'initializeJellyseerrScript' | 'initializePauseScreen' | 'initializeBookmarks' | 'initializeQualityTags'
    | 'initializeGenreTags' | 'initializeRatingTags' | 'initializeAgeRatingTags' | 'initializeStatusTags'
    | 'initializeAwardsTags' | 'initializeCustomTags' | 'initializeTagStyles' | 'initializeUserReviewTags'
    | 'initializeArrLinksScript' | 'initializeArrTagLinksScript' | 'initializeSeerrDetailLinkScript'
    | 'initializeLetterboxdLinksScript' | 'initializeReviewsScript' | 'initializeAwardsScript'
    | 'initializeDoesTheDogDieScript' | 'initializeMdblistRatingsScript' | 'initializeLanguageTags'
    | 'initializeLogoTags' | 'initializePeopleTags' | 'initializeOsdRating' | 'initializePlaybackRatingBadge'
    | 'initializeHiddenContent' | 'initializeColoredRatings' | 'initializeThemeSelector' | 'initializeActivityIcons'
    | 'initializePluginIcons' | 'initializeDownloadsPage' | 'initializeCalendarPage' | 'initializeHiddenContentPage'
    | 'initializeSplashScreen' | 'hideSplashScreen' | 'initializeLoginImage' | 'stopLoginImage';

/**
 * The live namespace plugin.js creates. Later scripts extend it; the loader
 * only names the slots it reads or calls.
 */
export interface LoaderNamespace extends Partial<Record<FeatureInitializer, Hook>> {
    core: LoaderCore;
    pluginConfig: JsonRecord;
    userConfig: UserConfigView;
    translations: Translations;
    translationsLang?: string;
    /** Jellyfin's language when `translations` was loaded: several share en.json. */
    translationsFor?: string;
    translationsFromEnglish?: ReadonlySet<string> | null;
    pluginVersion: string;
    cdn: LocalCdn;
    icon(name?: string): string;
    IconName: Record<string, string>;
    state: { activeShortcuts: object; removeContext: unknown };
    _cacheManager: CacheManager;
    escapeHtml(value: unknown): string;
    t: Translate;
    loadSettings(): LoaderSettings;
    /** Put these settings (without: the loaded ones, with the administrator's defaults of now) under what was changed here and is not saved yet. */
    adoptSettings?(document?: { settings: JsonRecord; settingsRevision: string }): ReadonlySet<string>;
    initializeShortcuts(): void;
    saveUserSettings(fileName: string, ...more: unknown[]): Promise<void>;
    toCamelCase: (value: unknown) => unknown;
    toPascalCase: (value: unknown) => unknown;
    takePrefetched(name: string, maxAgeMs?: number): unknown;
    hasCustomTabs?: boolean;
    /** The server's answer whether the signed-in user may read active-streams/sessions; false without one. */
    activeStreamsAllowed: boolean;
    currentSettings?: LoaderSettings;
    session?: LoaderSession;
    initialized?: boolean;
    /** `prefetch` loads the strings of a session the host is about to restore; the next call takes them if it is that one. */
    loadTranslations?: { (): Promise<Translations>; prefetch?(host: LoaderClient): void };
    themer?: { init?(): void };
    tagPipeline?: { initialize?(): void };
    spoilerBlur?: { init?(): void };
    activeStreams?: { initialize?(): void };
    /** There once it has gone over the page. */
    hiddenContent?: object;
    jellyseerrIssueReporter?: { initialize?(): void };
    loader?: ComponentGroupLoader;
    discoveryEntry?: { isSectionPage?(): boolean };
    helpers?: LoaderHelpers;
    nativeTabs?: { register?(id: string, title: string, render: (panel: HTMLElement) => void, icon?: string, prepare?: (opened: boolean) => void): void; unregister?(id: string): void };
    /** features/chrome/plugin-menus.ts, of the `dashboard` group. */
    redrawPluginMenus?: (tabs: { placed: boolean; leave(): void } | null, links: boolean) => void;
    /** How the page follows a change (docs/rewrite/live.md). */
    live?: Live;
    /** features/settings/inheritance.ts: settings that follow the administrator until the user sets them. */
    inheritedSettingKeys?: readonly string[];
    isSettingInherited?(settings: object, key: string): boolean;
    setSettingInherited?(settings: object, key: string, inherit: boolean): boolean;
}

/** (The bundle globals are host/component-groups-host.ts's.) */
interface LoaderWindow extends Window {
    JellyfinEnhanced?: LoaderNamespace;
    ApiClient?: LoaderClient;
    __JE_BOOTSTRAP_CONTRACT__?: Partial<BootstrapValidator>;
}

/** Publish the namespace; everything else receives it as an explicit dependency. */
export function installNamespace(namespace: LoaderNamespace): LoaderNamespace {
    (window as LoaderWindow).JellyfinEnhanced = namespace;
    return namespace;
}
/** The live global, because the translator must follow a replaced namespace. */
export const liveNamespace = (): LoaderNamespace | undefined => (window as LoaderWindow).JellyfinEnhanced;
export const optionalClient = (): LoaderClient | undefined => (window as LoaderWindow).ApiClient;
export function client(): LoaderClient {
    const api = optionalClient();
    if (!api) throw new Error('Jellyfin ApiClient is not available');
    return api;
}
/** What the server has at `path`. */
export const read = (path: string, api: LoaderClient = client(), dataType: 'json' | 'text' = 'json'): Promise<unknown> =>
    api.ajax({ type: 'GET', url: api.getUrl(path), dataType });

/** The validator global is untrusted until all three parsers are present. */
export function readBootstrapValidator(): BootstrapValidator | null {
    const contract = (window as LoaderWindow).__JE_BOOTSTRAP_CONTRACT__;
    const { parseBootstrap, parseSettingsDocument, parseBookmarkDocument } = contract ?? {};
    if (typeof parseBootstrap !== 'function' || typeof parseSettingsDocument !== 'function'
        || typeof parseBookmarkDocument !== 'function') return null;
    return { parseBootstrap, parseSettingsDocument, parseBookmarkDocument };
}

// ---- Standalone Plugin Pages ------------------------------------------------

export type ActivityFacade = {
    injectStyles(): void; renderForCustomTab(host: HTMLElement, again?: boolean): Promise<void> | void; stopPolling?(): void;
};
// Step C4: the three page facades below are declared here, structurally (host/ may not import features/), with the
// signatures of their owners' types: features/calendar/types.ts CalendarFacade, features/downloads/types.ts
// PublicPage and State, features/seerr/recommendations/types.ts RecommendationsFacade. Types only.
export type CalendarPageFacade = {
    injectStyles(): void; loadSettings(): void; renderPage(target?: HTMLElement): void; refresh(): Promise<void>;
    handleEventClick(event: Event): void;
};
export type CatchUpFacade = { injectStyles(): void; renderPage(container?: HTMLElement): void; leave?(): void };
/** features/media-tags/leaving-soon/leaving-soon-page.ts LeavingSoonPage (upstream da0ea773), the members the page reads. */
export type LeavingSoonFacade = { injectStyles(): void; renderForCustomTab(host: HTMLElement): void; stopPolling(): void };
/** The members of the downloads page state (`State`) the page script reads and writes. */
export interface DownloadsPageState { pageVisible: boolean; _customTabMode?: boolean; _pluginPageVisible?: boolean }
export type DownloadsPageFacade = { injectStyles(): void; renderPage(target?: HTMLElement): void; refresh(): Promise<void> }
    & { beginVisit?(): void; startPolling?(): void; stopPolling?(): void; _state?: DownloadsPageState }
    & { _pluginPageVisible?: boolean };
export type HiddenContentPageFacade = { injectStyles?(): void; renderPage?(target?: HTMLElement): void };
export type RecommendationsPageFacade = { renderForCustomTab(element: HTMLElement | null): void };

/** What the eight page scripts may read; each facade stays owned by its feature. */
export interface PagesBridge {
    userConfig?: object;
    pluginConfig?: JsonRecord & { DownloadsPagePollingEnabled?: boolean; DownloadsPollIntervalSeconds?: number };
    /** The scripts come with their page and can meet a tab from before an update, which has no `kept`. */
    live?: Omit<Live, 'kept'> & Partial<Pick<Live, 'kept'>>;
    activityPage?: ActivityFacade;
    bookmarks?: object;
    calendarPage?: CalendarPageFacade;
    catchUpPage?: CatchUpFacade;
    downloadsPage?: DownloadsPageFacade;
    hiddenContent?: object;
    hiddenContentPage?: HiddenContentPageFacade;
    leavingSoonPage?: LeavingSoonFacade;
    recommendationsPage?: RecommendationsPageFacade;
}
export interface PagesClient { getCurrentUserId?(): unknown; getUrl?(path: string): string; accessToken?(): unknown; serverId?: unknown }
interface PagesWindow extends Window {
    JellyfinEnhanced?: PagesBridge;
    ApiClient?: PagesClient;
    Emby?: { Page?: { showItem?(id: string): void } };
}
const pagesWindow = (): PagesWindow => window;
/** Read at every use: the namespace may appear after the page script starts. */
export const pagesBridge = (): PagesBridge | undefined => pagesWindow().JellyfinEnhanced;
export const pagesClient = (): PagesClient | undefined => pagesWindow().ApiClient;
export function showItem(id: string): void {
    pagesWindow().Emby?.Page?.showItem?.(id);
}
