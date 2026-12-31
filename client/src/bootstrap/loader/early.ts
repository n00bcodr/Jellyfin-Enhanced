import { elementUpgrades, type TabBar } from '../../host/tab-bar-host';
import { client, optionalClient, read, type JsonRecord, type LoaderClient, type LoaderNamespace } from '../../host/bootstrap-pages-host';
import type { BootstrapResponse } from '../../contracts/generated';
import { hasServerIdMismatch, loadTranslationsModule, type BootDependencies } from './boot';
import { createGroupRules } from './group-rules';
import { currentUserId } from './identity';
import { isRecord } from './keys';
import { addressOf } from './script-tag';
import { followSignInPage, publicConfig, watchSignInPage } from './sign-in-page';

const HOST_POLL_MS = 50;

/**
 * The tag layout moves group containers onto whole pixels through custom properties that are registered as not
 * inherited (features/media-tags/layout/snap.ts). Registering a property has the browser work out the
 * style of every element again, so it is done as the loader starts, while the page is still empty, and costs
 * nothing; done when the first card was drawn it was a whole page restyled in that frame. Chromium's family only,
 * as there: the others get no nudges. (The names are the layout's SNAP_PROPERTIES, which registers any that
 * this did not.)
 */
export function registerWholePixelProperties(): void {
    if (navigator.vendor !== 'Google Inc.') return;
    for (const name of ['--je-snap-x', '--je-snap-y', '--je-band-left']) {
        try { CSS.registerProperty({ name, syntax: '*', inherits: false }); } catch { /* registered already, or this browser cannot */ }
    }
}

/**
 * An address may name a tab of Home that JE or Custom Tabs adds (`#/home?tab=3`). Jellyfin selects it in the moment it has
 * made its tab bar, with only its own two tabs in it, fails, and leaves its Home half set up. Such a tab is only noted here,
 * as Jellyfin does first; whoever adds it selects it (features/chrome/native-tabs.ts). The bar's own code is reached
 * through what Jellyfin calls between the two, once.
 */
export function letLaterTabsWait(): void {
    const elements = elementUpgrades();
    const upgrade = elements?.upgradeSubtree;
    if (!elements || !upgrade) return;
    elements.upgradeSubtree = (root, attached) => {
        upgrade.call(elements, root, attached);
        const bar = root.querySelector<TabBar>('[is="emby-tabs"]');
        const select = bar?.selectedIndex;
        if (!bar || !select) return;
        elements.upgradeSubtree = upgrade;
        const bars: TabBar = Object.getPrototypeOf(bar);
        bars.selectedIndex = function (index, ...rest) {
            if (index == null || this.querySelectorAll('.emby-tab-button')[index]) return select.call(this, index, ...rest);
            this.selectedTabIndex = index;
            return undefined;
        };
    };
}

/**
 * Nobody is signed in: the login page is coming. Download, while the user types, what is asked for right after the sign-in
 * and is nobody's: the validator, the strings in the page's language, and the groups the public configuration and the administrator's
 * defaults need. What the user's own settings or an administrator's rights add is asked for then.
 */
async function prepareForSignIn({ JE, contracts, groups }: BootDependencies, publicConfig: JsonRecord): Promise<void> {
    const api = client();
    void contracts.loadBootstrapContract().catch(() => { /* The boot asks again. */ });
    prefetchTranslations(JE, api);
    const [ComponentScripts, file] = await Promise.all(['component-scripts', 'component-groups'].map(name =>
        read(addressOf(`${name}.json`), api)));
    if (currentUserId(api) || !isRecord(file)) return;
    groups.prepare(api, { ComponentScripts, ComponentGroups: file.groups }, createGroupRules({ ...JE, pluginConfig: publicConfig }, () => null));
}

/** Load the strings for a client's user; the boot takes them once the host has signed in as that user (features/shared/translations.ts). */
export function prefetchTranslations(JE: LoaderNamespace, api: LoaderClient): void {
    void loadTranslationsModule(JE, api).then(() => { JE.loadTranslations?.prefetch?.(api); });
}

/**
 * Load the login image (checking config first) and show the maintenance banner
 * when active. A signed-in load, or one about to be (`early`), shares the bootstrap
 * initialize() needs anyway; pre-login there is no token, so the anonymous endpoint is used.
 */
export function loadLoginImageEarly(dependencies: BootDependencies, early: Promise<BootstrapResponse> | null): void {
    const { JE, contracts, live } = dependencies;
    const api = optionalClient();
    if (!api) { setTimeout(() => loadLoginImageEarly(dependencies, early), HOST_POLL_MS); return; }
    const fetchPublicConfig = async (): Promise<unknown> => {
        const config = await publicConfig(api);
        if (isRecord(config) && !currentUserId(client())) prepareForSignIn(dependencies, config).catch(() => { /* The boot asks for everything itself. */ });
        return config;
    };
    const userId = currentUserId(api);
    const server = api.getUrl('/');
    const bootstrap = userId && !hasServerIdMismatch() ? contracts.getBootstrap(userId) : early;
    const configPromise: Promise<unknown> = bootstrap?.then(answer => answer.PublicConfig).catch(() => fetchPublicConfig()) ?? fetchPublicConfig();
    configPromise.then(config => {
        // Both notices are the server's own, the same for everyone on it.
        if (server !== client().getUrl('/') || !isRecord(config)) return;
        followSignInPage(JE, config);
    }).catch(() => {
        console.warn('🪼 Jellyfin Enhanced: Failed to fetch public config');
    });
    watchSignInPage(JE, live.signal);
}
