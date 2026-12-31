import type { AdminConfig, JsonObject, JsonValue } from '../admin/config/domain/config';
import type { AdminEngine, DashboardSource } from '../admin/config/engine/api';
import type { WriteOrigin, WriteScope } from '../admin/config/domain/write-scope';
import type { Live } from '../core/live';

/** Query values ApiClient.getUrl serializes into the address. */
export type UrlQuery = Readonly<Record<string, string | number | boolean | undefined>>;

/** One ApiClient.ajax request; responses stay unknown until a reader validates them. */
export interface AdminAjaxRequest {
    type: 'GET' | 'POST' | 'PUT' | 'DELETE';
    url: string;
    dataType?: 'json' | 'text';
    contentType?: string;
    data?: string | FormData;
    headers?: Readonly<Record<string, string>>;
}

export interface AdminFetchRequest {
    type?: string;
    url: string;
    dataType?: string;
    headers?: Readonly<Record<string, string>>;
}

/** The members of Jellyfin's ApiClient the administrator page calls. */
export interface AdminApiClient {
    getUrl(path: string, query?: UrlQuery): string;
    ajax(request: AdminAjaxRequest): Promise<unknown>;
    fetch(request: AdminFetchRequest): Promise<unknown>;
    getJSON(url: string): Promise<unknown>;
    getUsers(): Promise<unknown>;
    accessToken(): string;
    getCurrentUserId?(): string | null | undefined;
    serverId?(): string | null | undefined;
    serverAddress?(): string | null | undefined;
    serverVersion?(): string;
    getPluginConfiguration(pluginId: string): Promise<AdminConfig>;
}

export type { AlertInput as AlertOptions } from '../admin/config/engine/dialogs';

/** The stored settings, asked for before the page that shows them is built. */
export interface EarlySettings {
    readonly answer: Promise<AdminConfig>;
    /** Who asked: what one account read is not for another. */
    readonly origin: WriteOrigin;
    /** When, by performance.now(). */
    readonly at: number;
}

/** Where the startup script publishes the engine load it began for the current view. */
export interface AdminStartup {
    /** For the first load of this view only, which takes it. */
    settings: EarlySettings | null;
    /** Resolves with the engine, or rejects when it could not be loaded. */
    engine: Promise<AdminEngine>;
    /** The page view this load belongs to. */
    pageShown: boolean;
    /** Starts the load again after a failure. */
    retry(): Promise<AdminEngine>;
}

/** Settings that wait for Apply, each with the value it was changed from. */
export interface KeptChanges {
    readonly values: AdminConfig;
    readonly over: Readonly<Record<string, JsonValue>>;
}

/** Everything the administrator scripts read from the browser's global scope. */
interface AdminGlobals {
    ApiClient?: AdminApiClient;
    Dashboard?: DashboardSource;
    JEAdmin?: AdminEngine;
    JEAdminStartup?: AdminStartup;
    KefinTweaksConfig?: unknown;
    JellyfinEnhanced?: MediaTagsHostSurface;
    jeCdnUrl?: (subpath: string) => string;
    jeCssVersion?: string | null;
    /** The asset key jeAdmin.js was loaded under: an engine kept from before an update is replaced. */
    jeAdminEngineKey?: string;
    /** The asset key admin-tags.js was loaded under: its modules stay in memory for the life of the browser tab. */
    jeAdminTagsKey?: string | null;
    testCustomPluginLinks?: readonly CustomPluginLink[];
    /** What waits for Apply, for the account that changed it. In memory only: it can hold keys. */
    jeKeptChanges?: (KeptChanges & Pick<WriteOrigin, 'userId' | 'serverId'>) | null;
    /** Whether something on this page asks before what waits for Apply is lost. */
    jeKeptGuarded?: boolean;
    /** What copies of the settings page that are out of sight still save. */
    jeSettingsSaves?: Set<Promise<void>>;
}

export interface CustomPluginLink { name: string; icon: string }

/** JE.adminTags as the page uses it: the tab's own module owns everything else. */
export interface MediaTagsContext { openTab(section: string, options: { group: string | null; focus: boolean }): void }
/** A Media Tags section as its module declares it (drawn or not): what the settings search reads. */
export interface AdminTagsSectionSurface {
    readonly tab: string;
    readonly title?: string;
    readonly hint?: string;
    readonly group?: { readonly id: string };
    readonly fields?: ReadonlyArray<{ readonly id: string; readonly label?: string; readonly desc?: string; readonly descParams?: Readonly<Record<string, unknown>> }>;
}
export interface AdminTagsSurface {
    loadSections?(version: string): Promise<void>;
    /** Put the icon that `badge` makes on each of the tab's settings that the usage report carries. */
    markAnalytics?(properties: ReadonlySet<string>, badge: () => Element): void;
    mountTab?(tab: HTMLElement, version: string): Promise<MediaTagsContext | null>;
    /** Runs work in the tab's save queue; the scope it hands over expires on a session change or on completion. */
    holdSaves?<T>(work: (scope: WriteScope) => Promise<T>): Promise<T>;
    /** The tab as it is drawn now, or null. */
    current?(): MediaTagsContext | null;
    readonly sections?: readonly AdminTagsSectionSurface[];
    /** What the tab calls a setting, drawn or not; undefined for one that is not the tab's. */
    settingLabel?(name: string): string | undefined;
    /** The tab's text formatter (its English text with parameters filled in). */
    fmt?(text: string, params?: Readonly<Record<string, unknown>>): string;
}
export interface MediaTagsHostSurface {
    t?: unknown;
    core?: { tagLayout?: unknown };
    /** media-tags' facade (features/media-tags/public-api.ts `MediaTagsSettingsUiFacade`, step C4), typed structurally here. The two members are there once the group "settings-media-tags" has run. */
    mediaTagsSettingsUi?: { readonly registry?: { readonly createTagPreview?: unknown; readonly tagPortable?: unknown } | undefined };
    adminTags?: AdminTagsSurface;
    live?: Pick<Live, 'feature'>;
    customPlugins?: { refresh?(): void };
    /** The component-group loader (bootstrap/loader), absent when the client modules were loaded directly. */
    loader?: { ensure?(ids: readonly string[]): Promise<void>; state?(): Record<string, 'loading' | 'ready'> };
}

declare global {
    interface Window {
        /** The settings engine. Spelled out where it is published: the server tests read the served script as text. */
        JEAdmin?: AdminEngine;
    }
}

function globals(): Window & AdminGlobals {
    return window;
}

export function apiClient(): AdminApiClient {
    const client = globals().ApiClient;
    if (!client) throw new Error('Jellyfin ApiClient is not available');
    return client;
}

/** One identity field, or null when this client cannot say. */
function originField(read: () => string | null | undefined): string | null {
    try {
        return read() ?? null;
    } catch {
        return null;
    }
}

/** Who requests sent now would run as. Read from the live global, so a replaced client counts too. */
export function clientOrigin(): WriteOrigin {
    const client = globals().ApiClient;
    return {
        client: client ?? null,
        serverAddress: originField(() => client?.serverAddress?.()),
        serverId: originField(() => client?.serverId?.()),
        userId: originField(() => client?.getCurrentUserId?.()),
        token: originField(() => client?.accessToken?.()),
    };
}

/**
 * Keep what waits for Apply, or forget it (null): Jellyfin drops the page when the administrator goes elsewhere, and the
 * next copy of it shows these again.
 */
export function keepChanges(changes: KeptChanges | null): void {
    const { userId, serverId } = clientOrigin();
    globals().jeKeptChanges = changes && { ...changes, userId, serverId };
}

/** What the account that is signed in left waiting for Apply. Another account's is forgotten. */
export function keptChanges(): KeptChanges | null {
    const kept = globals().jeKeptChanges;
    if (!kept) return null;
    const { userId, serverId } = clientOrigin();
    if (kept.userId === userId && kept.serverId === serverId) return kept;
    if (userId !== null) globals().jeKeptChanges = null;
    return null;
}

/** True for the first copy of the settings page only: what waits for Apply outlives the copy it was changed in, so one guard serves them all. */
export function guardsKeptChanges(): boolean {
    if (globals().jeKeptGuarded) return false;
    return globals().jeKeptGuarded = true;
}

/** Saves of copies of the settings page that are out of sight. The page's scripts run anew in each copy, so they meet here. */
export function settingsSaves(): Set<Promise<void>> {
    return globals().jeSettingsSaves ??= new Set();
}

export function hostDashboard(): DashboardSource {
    return globals().Dashboard ?? {};
}

export function engine(): AdminEngine | undefined {
    return globals().JEAdmin;
}

export function publishEngine(value: AdminEngine): void {
    window.JEAdmin = value;
}

export function engineKey(): string | undefined {
    return globals().jeAdminEngineKey;
}

export function publishEngineKey(key: string): void {
    globals().jeAdminEngineKey = key;
}

/** Drop an engine loaded under another build's key, so the next jeAdmin.js defines its own. */
export function discardEngine(): void {
    delete globals().JEAdmin;
}

export function requireEngine(): AdminEngine {
    const value = engine();
    if (!value) throw new Error('The Jellyfin Enhanced settings engine has not loaded');
    return value;
}

export function startup(): AdminStartup | undefined {
    return globals().JEAdminStartup;
}

export function publishStartup(value: AdminStartup): void {
    globals().JEAdminStartup = value;
}

export function pluginVersion(): string | null {
    return document.querySelector('script[plugin="Jellyfin Enhanced"]')?.getAttribute('version') ?? null;
}

export function assetVersion(): string | null {
    return globals().jeCssVersion ?? null;
}

export function publishAssetVersion(version: string | null): void {
    globals().jeCssVersion = version;
}

export function mediaTagsModulesKey(): string | null {
    return globals().jeAdminTagsKey ?? null;
}

export function publishMediaTagsModulesKey(key: string | null): void {
    globals().jeAdminTagsKey = key;
}

export function publishCdnRoute(route: (subpath: string) => string): void {
    globals().jeCdnUrl = route;
}

export function cdnUrl(subpath: string): string {
    const route = globals().jeCdnUrl;
    return route ? route(subpath) : apiClient().getUrl('/JellyfinEnhanced/cdn/' + subpath);
}

export function kefinTweaksConfig(): unknown {
    return globals().KefinTweaksConfig;
}

export function mediaTagsSurface(): MediaTagsHostSurface | undefined {
    return globals().JellyfinEnhanced;
}

/**
 * Be told when settings were stored, here, in another tab, by another administrator or by the server. Returns what ends
 * that. Without the loader (its script did not run) nobody tells.
 */
export function whenSettingsChange(told: () => void): () => void {
    return globals().JellyfinEnhanced?.live?.feature({ name: 'settings-page', config: ['*'], answers: true, apply: told }) ?? (() => {});
}

export function publishTestedPluginLinks(links: readonly CustomPluginLink[]): void {
    globals().testCustomPluginLinks = links;
}

export type { AdminConfig, JsonObject };
