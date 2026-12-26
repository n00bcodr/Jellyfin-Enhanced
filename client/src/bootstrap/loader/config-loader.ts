import type { BootstrapResponse } from '../../contracts/generated';
import { client, read, type LoaderClient, type LoaderNamespace } from '../../host/bootstrap-pages-host';
import { sessionUnchanged, type BootstrapClient } from './bootstrap-client';
import type { IdentityScope } from './identity';
import { requireObject } from './identity';
import { isRecord } from './keys';
import { keptFor } from './kept-note';
import { emptyUserConfig } from './namespace';
import { buildUserConfigFromBootstrap, fetchUserScopedConfig } from './user-config';

/** Per-caller public config fields; item looks are projected to what that user can see, Seerr's address is for whom may use it. */
const USER_SCOPED_PUBLIC_KEYS = ['TagLookItemOverrides', 'JellyseerrBaseUrl', 'JellyseerrUrlMappings'];
const CUSTOM_TAB_FLAGS = ['BookmarksUseCustomTabs', 'CalendarUseCustomTabs', 'HiddenContentUseCustomTabs',
    'DownloadsUseCustomTabs', 'RecommendationsUseCustomTabs', 'ActivityFeedUseCustomTabs', 'CatchUpUseCustomTabs', 'LeavingSoonPageUseCustomTabs'];
const PLUGIN_PAGE_FLAGS = ['BookmarksUsePluginPages', 'HiddenContentUsePluginPages', 'DownloadsUsePluginPages', 'CalendarUsePluginPages'];
const NOT_RUNNING = ['Disabled', 'NotSupported', 'Malfunctioned'];

/** Owns which config keys are admin-only, so an identity reset can strip exactly those. */
export function createConfigLoader(JE: LoaderNamespace, contracts: BootstrapClient, identity: IdentityScope) {
    // Admin-gated, so an admin's private config (arr URLs etc.) must never survive
    // into a non-admin's session.
    let privateConfigKeys: string[] = [];
    /** Whether the Plugin Pages plugin is installed: null until the boot has checked, and while it could not tell. */
    let pluginPagesInstalled: boolean | null = null;

    function stripPrivateConfig(): void {
        for (const key of privateConfigKeys) delete JE.pluginConfig[key];
        privateConfigKeys = [];
    }
    /** Replace whatever private keys were merged before; null leaves none behind. */
    function applyPrivateConfig(privateConfig: unknown): void {
        stripPrivateConfig();
        const value = requireObject(privateConfig) ?? {};
        privateConfigKeys = Object.keys(value);
        Object.assign(JE.pluginConfig, value);
    }
    function applyUserPublicConfig(publicConfig: unknown): void {
        const value = requireObject(publicConfig);
        for (const key of USER_SCOPED_PUBLIC_KEYS) JE.pluginConfig[key] = value ? (value[key] ?? null) : null;
    }
    /** Wipe every per-user global the moment an identity ends. */
    function resetUserScopedGlobals(): void {
        JE.userConfig = emptyUserConfig();
        JE.currentSettings = {};
        // Cleared rather than merged over, so A's extra shortcuts don't survive into B's session.
        JE.state.activeShortcuts = {};
        stripPrivateConfig();
        applyUserPublicConfig(null); // Item looks were projected for the previous user's access.
        // Whether the previous user may read Active Streams says nothing about the next one.
        JE.activeStreamsAllowed = false;
        contracts.clearPrefetched();
        keptFor(JE.live!, '');
    }

    async function loadUserPublicConfig(api: LoaderClient, isCurrent: () => boolean): Promise<void> {
        try {
            const config = await read(`/JellyfinEnhanced/public-config?_=${Date.now()}`, api);
            if (isCurrent()) applyUserPublicConfig(config);
        } catch (error) {
            // Left cleared: the user's per-item looks wait for the next load.
            console.warn('🪼 Jellyfin Enhanced: Could not reload the per-user public configuration.', error);
        }
    }

    /**
     * Settings persist after uninstall, which would otherwise leave sidebar
     * injection skipped when the delivery plugin is gone.
     */
    function applyDeliveryPluginFlags(hasCustomTabs: boolean, hasPluginPages: boolean): void {
        JE.hasCustomTabs = hasCustomTabs;
        pluginPagesInstalled = hasPluginPages;
        if (!hasCustomTabs) for (const flag of CUSTOM_TAB_FLAGS) JE.pluginConfig[flag] = false;
        if (!hasPluginPages) for (const flag of PLUGIN_PAGE_FLAGS) JE.pluginConfig[flag] = false;
    }

    /** Fallback for a failed bootstrap: derive the delivery flags from /Plugins. */
    async function loadDeliveryPluginFlags(): Promise<void> {
        try {
            const installed = await read('/Plugins');
            if (!Array.isArray(installed)) throw new Error('Unexpected /Plugins response');
            // Approximates "running right now" (the bootstrap checks that directly). "Disabled"
            // appears only once a restart unloads the plugin; until then it shows "Restart" and
            // keeps serving, as does one deleted or superseded but not yet restarted.
            const running = (name: string) => installed.some(plugin => isRecord(plugin) && plugin.Name === name
                && !NOT_RUNNING.includes(String(plugin.Status)));
            applyDeliveryPluginFlags(running('Custom Tabs'), running('Plugin Pages'));
        } catch (error) {
            console.warn('🪼 Jellyfin Enhanced: Could not verify installed plugins:', error);
        }
    }

    /**
     * Fallback private config. A response resolving after a switch was authorized as
     * the PREVIOUS user; merging it would leak admin config into the next session.
     */
    async function loadPrivateConfig(): Promise<void> {
        const api = client();
        const started = identity.key(api);
        const requestEpoch = JE.session?.getEpoch() ?? 0;
        try {
            const privateConfig = await read('/JellyfinEnhanced/private-config', api);
            if (!sessionUnchanged(api, identity, started) || (JE.session && !JE.session.isCurrent(requestEpoch))) return;
            applyPrivateConfig(privateConfig);
        } catch (error) {
            console.warn('🪼 Jellyfin Enhanced: Could not load private configuration:', error);
        }
    }

    /** The server's answer for this user; without a bootstrap there is none, and the widget stays hidden. */
    function applyActiveStreamsAnswer(bootstrap: BootstrapResponse | null): void {
        JE.activeStreamsAllowed = bootstrap?.ActiveStreamsAllowed === true;
    }

    /** Everything of the configuration an answer holds, put into the object features already have. */
    function applyAnswer(bootstrap: BootstrapResponse): void {
        stripPrivateConfig();
        for (const key of Object.keys(JE.pluginConfig)) if (!(key in bootstrap.PublicConfig)) delete JE.pluginConfig[key];
        Object.assign(JE.pluginConfig, bootstrap.PublicConfig);
        applyPrivateConfig(bootstrap.PrivateConfig);
        applyActiveStreamsAnswer(bootstrap);
        applyDeliveryPluginFlags(bootstrap.HasCustomTabs === true, bootstrap.HasPluginPages === true);
    }

    /**
     * Load the signed-in user's scoped data, by one bootstrap request when possible,
     * else per endpoint. `isCurrent` is consulted before every write, so a result
     * arriving after another switch is dropped. The answer (null when it came per endpoint) once the globals are
     * updated; undefined when they were not.
     */
    async function reloadUserScopedData(userId: string, callerIsCurrent: () => boolean): Promise<BootstrapResponse | null | undefined> {
        const api = client();
        const started = identity.key(api);
        const isCurrent = () => callerIsCurrent() && sessionUnchanged(api, identity, started);
        const bootstrap = await contracts.fetchBootstrap(userId).catch((error: unknown) => {
            console.warn('🪼 Jellyfin Enhanced: Bootstrap request failed, reloading user data per endpoint.', error);
            return null;
        });
        if (!isCurrent()) return undefined;
        if (bootstrap) {
            JE.userConfig = buildUserConfigFromBootstrap(bootstrap.UserSettings);
            applyAnswer(bootstrap);
            return bootstrap;
        }
        applyActiveStreamsAnswer(null);
        const [userConfig] = await Promise.all([fetchUserScopedConfig(userId, contracts, identity), loadUserPublicConfig(api, isCurrent)]);
        if (!isCurrent() || !userConfig) return undefined;
        JE.userConfig = userConfig;
        await loadPrivateConfig(); // Internally identity- and epoch-guarded.
        return isCurrent() ? null : undefined;
    }

    return { applyAnswer, applyPrivateConfig, applyActiveStreamsAnswer, applyDeliveryPluginFlags, pluginPagesInstalled: (): boolean | null => pluginPagesInstalled, loadDeliveryPluginFlags, loadPrivateConfig, reloadUserScopedData, resetUserScopedGlobals };
}
export type ConfigLoader = ReturnType<typeof createConfigLoader>;
