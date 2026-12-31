import type { JsonValue } from '../../contracts/generated';
import type { StillSaving } from '../../core/answer-first';
import type { Live } from '../../core/live';
import { featureContext, type FeatureContext, type SaveOptions, type SettingsDocument } from '../../host/context';
import type { SaveOnStored } from '../shared/saved-answer';
// Declared in host/context.ts (the core settings service's types, frontend.md §2.3); re-exported for this feature.
export type { SaveOptions, SettingsDocument };
import type { NewerSettings } from './newer';
interface Shortcut { Name: string; Key: string }
export interface SettingsBridge {
    CONFIG: { readonly TOAST_DURATION: JsonValue; readonly HELP_PANEL_AUTOCLOSE_DELAY: JsonValue };
    state: { activeShortcuts: Record<string, string>; removeContext: unknown };
    pluginConfig?: SettingsDocument & { Shortcuts?: Shortcut[] };
    userConfig?: { settings?: SettingsDocument; settingsRevision?: string | null; shortcuts?: { Shortcuts?: Shortcut[] }; bookmark?: SettingsDocument; elsewhere?: SettingsDocument; hiddenContent?: SettingsDocument };
    currentSettings?: SettingsDocument;
    core?: { mediaLanguage?: { priorityList(value: unknown): string[] | null } };
    toast?(message: string, duration?: number, options?: { failed?: boolean }): HTMLElement | null | undefined;
    t?(key: string): string;
    live?: Live;
    stillSaving?: StillSaving;
    toCamelCase(value: object): SettingsDocument;
    toPascalCase?(value: SettingsDocument): SettingsDocument;
    inheritedSettingKeys: readonly string[];
    isSettingInherited(settings: SettingsDocument, key: string): boolean;
    setSettingInherited(settings: SettingsDocument, key: string, inherit: boolean): boolean;
    inheritedSettingDefault(settings: SettingsDocument, key: string): JsonValue | undefined;
    loadSettings(): SettingsDocument;
    /**
     * Put the settings another tab or device saved in place of the loaded ones (without them: the administrator's defaults as
     * they are now), under what was changed here and is not saved yet. Returns the names of those that are different now.
     */
    adoptSettings?(document?: NewerSettings, also?: SettingsDocument): ReadonlySet<string>;
    getSettingsSaveState?(): { version: number; pending: number; current: boolean };
    /**
     * Keep the saves of settings.json asked for from now on waiting until `until` settles, a few seconds at most: the
     * settings may be put in place of newer ones by then, and are saved from what they hold after it. Says whether they still wait.
     */
    holdSettingsSaves?(until: Promise<unknown>): () => boolean;
    saveUserSettings(file: string, settings: SettingsDocument, options?: SaveOnStored): Promise<void>;
    keyCombo(event: KeyboardEvent): string;
    normalizeShortcutKey(key: string): string;
    initializeShortcuts(): void;
}
export interface SettingsClient {
    getCurrentUserId(): string;
    getUrl(path: string): string;
    accessToken?(): string;
    serverId?: string | (() => string);
    ajax(request: { type: string; url: string; data?: string; contentType?: string; dataType?: string; headers?: Record<string, string> }): Promise<unknown>;
}
/** What Jellyfin's own buttons call (its utils/dashboard.js). */
export interface JellyfinActions { logout?(): unknown; showLoadingMsg?(): void; hideLoadingMsg?(): void }
/** settings converts no own slot: the settings service it installs (loadSettings, saveUserSettings, …) is the injected core bridge. */
export type SettingsOwn = Record<never, never>;
/** Other features' facades settings reads, read at call time (media-tags' status tags may load later or not at all). */
export interface SettingsPeers { getStatusDateContext(): { locale: string; timeZone: string } }
export type SettingsContext = FeatureContext<SettingsOwn, SettingsPeers, SettingsBridge>;
export function settingsHost(): { JE: SettingsBridge; ctx: SettingsContext; apiClient(): SettingsClient | undefined; actions: JellyfinActions | undefined } {
    const host: Window & { JellyfinEnhanced?: SettingsBridge; ApiClient?: SettingsClient; Dashboard?: JellyfinActions } = window;
    const JE = host.JellyfinEnhanced;
    if (!JE) throw new Error('Settings require Jellyfin Enhanced');
    const ctx: SettingsContext = featureContext<SettingsOwn, SettingsPeers, SettingsBridge>('settings', JE, {});
    return { JE, ctx, apiClient: () => host.ApiClient, actions: host.Dashboard };
}
