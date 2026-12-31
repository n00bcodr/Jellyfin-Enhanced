import type { BootstrapResponse } from '../../contracts/generated';
import { client, optionalClient, read, type LoaderClient, type LoaderNamespace, type Translations, type UserConfigView } from '../../host/bootstrap-pages-host';
import { aliasNamespace } from '../../host/component-groups-host';
import { switchHostLanguage } from '../../host/language-host';
import { createBootstrapClient, type BootstrapClient } from './bootstrap-client';
import { createConfigLoader, type ConfigLoader } from './config-loader';
import { hideEarly } from './early-hiding';
import { startFeature } from './features';
import { showsPosters, watchFirstView, type FirstView } from './first-view';
import { createGroupRules } from './group-rules';
import { CORE_UNAVAILABLE } from './group-loader';
import { createComponentGroups, type ComponentGroupsRuntime } from './group-triggers';
import { createLiveLoader, type LiveLoader } from './live';
import type { WordsChange } from './live-update';
import { followSignInPage, publicConfig } from './sign-in-page';
import { followSplashSetting } from './splash';
import { createIdentityScope, currentUserId, type IdentityScope } from './identity';
import { isRecord } from './keys';
import { followPluginMenus } from './plugin-menus';
import { scriptRan, serverAnswers } from './script-loader';
import { addressOf, scriptTagVersion } from './script-tag';
import { loadTranslations, registerSessionIntegration } from './session-integration';
import { followDisplayLanguage } from './language';
import { buildUserConfigFromBootstrap, fetchUserScopedConfig } from './user-config';

const INIT_POLL_INTERVAL_MS = 50;
/** While the host is restoring a stored session and everything asked for it is on its way. */
const SIGN_IN_POLL_INTERVAL_MS = 10;
const MAX_MISMATCH_RETRIES = 600; // ~30s at 50ms intervals.
/** The pause before a server that is away is asked again: 1 s, doubling to a minute. */
const retryPause = (attempt: number): number => Math.min(60_000, 1000 * 2 ** attempt);

/** Whether the stored credentials belong to another server (stale from a previous one). */
export function hasServerIdMismatch(): boolean {
    try {
        const api = optionalClient();
        if (!api) return false;
        const credentials = localStorage.getItem('jellyfin_credentials');
        if (!credentials) return false;
        const parsed: unknown = JSON.parse(credentials);
        const servers = isRecord(parsed) ? parsed.Servers : null;
        if (!Array.isArray(servers) || servers.length === 0) return false;
        const currentServerId = api._serverInfo?.Id || (typeof api.serverId === 'function' ? api.serverId() : api.serverId);
        if (!currentServerId) return false;
        return !servers.some(server => isRecord(server) && (server.Id === currentServerId || server.ServerId === currentServerId));
    } catch {
        return false;
    }
}

/** The load of the translation module, which exposes JE.loadTranslations: once per page, and again only after a failure. */
let translationsModule: Promise<void> | null = null;
export function loadTranslationsModule(JE: LoaderNamespace, api: LoaderClient = client()): Promise<void> {
    // Lets translations.js skip its /version fetch.
    if (!JE.pluginVersion || JE.pluginVersion === 'unknown') JE.pluginVersion = scriptTagVersion() || 'unknown';
    return translationsModule ??= scriptRan(api.getUrl(addressOf('enhanced/translations.js')), () => !!JE.loadTranslations).then(ran => {
        if (ran) return;
        console.error('🪼 Jellyfin Enhanced: Failed to load translations module');
        translationsModule = null;
    });
}

const words = (JE: LoaderNamespace): Promise<Translations> => loadTranslationsModule(JE).then(() => loadTranslations(JE));

/**
 * Download the component groups an answer's first plan needs, as soon as it is there, and return them. The plan is made
 * over a copy of the namespace: nothing of the answer reaches the live one before the host has signed in as its user.
 */
export function prepareComponents({ JE, contracts, identity, groups }: BootDependencies, api: LoaderClient, bootstrap: BootstrapResponse, had = true): string[] | null {
    const planned: LoaderNamespace = { ...JE, pluginConfig: { ...bootstrap.PublicConfig }, userConfig: buildUserConfigFromBootstrap(bootstrap.UserSettings, api) };
    const config = createConfigLoader(planned, contracts, identity);
    config.applyPrivateConfig(bootstrap.PrivateConfig);
    config.applyDeliveryPluginFlags(bootstrap);
    return groups.prepare(api, bootstrap, createGroupRules(planned, config.pluginPagesInstalled), had || protectsTitles(bootstrap.PublicConfig, bootstrap.UserSettings.HiddenContent, bootstrap));
}

/**
 * Whether JE leaves the processor to the first posters of the page (its scripts come meanwhile): where it has nothing to do on them
 * (protectsTitles), and where no splash screen of its own stands over them until it is ready.
 */
const postersComeFirst = (answer: BootstrapResponse): boolean => showsPosters() && !answer.PublicConfig.EnableCustomSplashScreen
    && !protectsTitles(answer.PublicConfig, answer.UserSettings.HiddenContent, answer);

/** Fallback config and version; a failed config is null (unknown), a failed version is 'unknown'. */
function loadPluginData(): Promise<[unknown, unknown]> {
    const configPromise = publicConfig(client()).catch((error: unknown) => {
        console.error('🪼 Jellyfin Enhanced: Failed to fetch public config', error);
        return null;
    });
    const versionPromise = read('/JellyfinEnhanced/version', undefined, 'text').catch((error: unknown) => {
        console.error('🪼 Jellyfin Enhanced: Failed to fetch version', error);
        return 'unknown';
    });
    return Promise.all([configPromise, versionPromise]);
}

/** Has the Druidblack metadata icons sheet while it is `enabled`, and marks the page for JE's own links (features/shared/flat-link.ts). */
function injectMetadataIcons(JE: LoaderNamespace, enabled: boolean): void {
    const link = document.getElementById('metadataIconsCss') ?? Object.assign(document.createElement('link'), { id: 'metadataIconsCss', rel: 'stylesheet', href: JE.cdn.url('icon-metadata', 'public-icon.css') });
    document.documentElement.toggleAttribute('data-je-metadata-icons', enabled);
    if (!enabled) link.remove(); else if (!link.isConnected) document.head.appendChild(link);
}

/**
 * When the server last had the translation cache cleared, as this browser has handled it. Not a name of the cache's own
 * (JE_translation_…): everything that empties the cache goes by that prefix and would delete the marker with it.
 */
const TRANSLATIONS_CLEARED_KEY = 'JE_translations_cleared_ts';

/**
 * Only entries cached BEFORE the server's clear are stale. Entries written after it,
 * such as the locale a fresh browser profile fetched moments ago, are already current.
 */
async function applyTranslationCacheClear(JE: LoaderNamespace): Promise<void> {
    const serverClear = Number(JE.pluginConfig.ClearTranslationCacheTimestamp) || 0;
    let removedAny = false;
    try {
        if (serverClear <= parseInt(localStorage.getItem(TRANSLATIONS_CLEARED_KEY) || '0', 10)) return;
        console.log(`🪼 Jellyfin Enhanced: Server-triggered translation cache clear (${new Date(serverClear).toISOString()})`);
        for (let index = localStorage.length - 1; index >= 0; index--) {
            const key = localStorage.key(index);
            if (!key || !key.startsWith('JE_translation_')) continue;
            const timestampKey = key.startsWith('JE_translation_ts_') ? key : `JE_translation_ts_${key.slice('JE_translation_'.length)}`;
            if (parseInt(localStorage.getItem(timestampKey) || '0', 10) > serverClear) continue;
            localStorage.removeItem(key);
            removedAny = true;
        }
        localStorage.setItem(TRANSLATIONS_CLEARED_KEY, serverClear.toString());
    } catch { /* The store is full or not allowed: JE starts all the same, and the next page looks again. */ }
    if (removedAny) JE.translations = await loadTranslations(JE) || {};
}

/** The words of the language in use; when none came, the page keeps those it has. */
async function loadWords(JE: LoaderNamespace): Promise<void> {
    const words = await loadTranslations(JE);
    if (Object.keys(words).length) JE.translations = words;
}

/** Another language, other translations of it, other icons in them, or another user: whether the interface's words are different now. */
async function updateWords(JE: LoaderNamespace, { config, settings, user }: WordsChange): Promise<boolean> {
    const chosen = settings.has('displayLanguage'), language = user || chosen;
    const icons = config.has('UseIcons') || config.has('IconStyle');
    if (!language && !config.has('ClearTranslationCacheTimestamp')) return icons;
    // With the language itself: two of them can have the same words, but not the same dates and numbers.
    const before = JE.translationsFor + JSON.stringify(JE.translations), userId = currentUserId(client());
    await applyTranslationCacheClear(JE);
    if (language && userId && (followDisplayLanguage(JE, userId) || chosen)) switchHostLanguage();
    await loadWords(JE);
    return icons || JE.translationsFor + JSON.stringify(JE.translations) !== before;
}

export interface BootDependencies {
    JE: LoaderNamespace; identity: IdentityScope; contracts: BootstrapClient; config: ConfigLoader; groups: ComponentGroupsRuntime; live: LiveLoader;
}
export function createBootDependencies(JE: LoaderNamespace): BootDependencies {
    const identity = createIdentityScope(document);
    const contracts = createBootstrapClient(JE, identity);
    const config = createConfigLoader(JE, contracts, identity);
    const groups = createComponentGroups(JE, config.pluginPagesInstalled);
    return { JE, identity, contracts, config, groups, live: createLiveLoader({ JE, contracts, config, groups, identity, updateWords: change => updateWords(JE, change) }) };
}

/**
 * A switch during the early stages happens before the session module exists, so it was
 * adopted silently with no reset: everything fetched belongs to the previous session.
 * Reload for whoever is signed in now; with nobody signed in, keep nothing of theirs.
 */
async function recoverSessionChangedDuringBoot(dependencies: BootDependencies): Promise<string | null> {
    const { JE, config } = dependencies;
    const liveUserId = currentUserId(client());
    console.warn('🪼 Jellyfin Enhanced: User changed during boot — reloading user-scoped data.');
    config.resetUserScopedGlobals();
    if (!liveUserId) return null;
    // The session exists now, so another switch during these fetches can't restore this
    // user's data over the next user's reset. That re-bootstrap then owns the repair.
    const recoveryEpoch = JE.session?.getEpoch() ?? 0;
    await config.reloadUserScopedData(liveUserId, () => !JE.session || JE.session.isCurrent(recoveryEpoch));
    return liveUserId;
}

/** Main initialization, retried until the host has a signed-in client. */
/**
 * Load the boot groups, asking again with a growing pause while the server cannot be reached for JE's words or for any of core:
 * no later step can do that. The page is Jellyfin's meanwhile, without JE's splash screen over it.
 */
async function loadBootGroups({ JE, groups }: BootDependencies, planned: readonly string[] | null, view: FirstView | null): Promise<void> {
    for (let attempt = 0; ; attempt++) {
        try {
            // An outage that began after the bootstrap may have kept JE's words away, while the scripts are in the browser's cache:
            // nothing runs without words before the server is back, as the first of it names the tabs on Home.
            const wordless = () => !Object.keys(JE.translations).length;
            if (wordless()) JE.translations = await words(JE);
            if (wordless() && !await serverAnswers()) throw CORE_UNAVAILABLE;
            return await groups.loadBootGroups(planned, view);
        } catch (error) { if (error !== CORE_UNAVAILABLE) throw error; }
        JE.hideSplashScreen?.();
        console.warn('🪼 Jellyfin Enhanced: The server does not answer; retrying.');
        await new Promise<void>(resolve => { setTimeout(resolve, retryPause(attempt)); });
    }
}

/**
 * Whether JE takes titles off this user's pages, or guards some of them. The server does both to its own answers. What the browser adds
 * to that (its filter, whose picture is asked for) has to be there with the posters, so this user's JE does not wait for them.
 */
function protectsTitles(config: { HiddenContentEnabled?: unknown; SpoilerBlurEnabled?: unknown }, hidden: unknown, bootstrap: BootstrapResponse | null): boolean {
    const some = (list: unknown): boolean => isRecord(list) && Object.keys(list).length > 0;
    const guarded = bootstrap?.Prefetched.SpoilerBlurSeries;
    return (!!config.HiddenContentEnabled && isRecord(hidden) && (some(hidden.Items) || some(hidden.items)))
        || (!!config.SpoilerBlurEnabled && (!guarded || [guarded.Series, guarded.Movies, guarded.Collections, guarded.PendingTmdb].some(some)));
}

export function createInitializer(dependencies: BootDependencies): () => Promise<void> {
    const { JE, identity, contracts, config, groups, live } = dependencies;
    let mismatchRetryCount = 0;
    let configRetryCount = 0;
    const retry = () => { setTimeout(() => { void initialize(); }, INIT_POLL_INTERVAL_MS); };

    async function initialize(): Promise<void> {
        // Stop retrying once credentials are stale, to allow re-authentication.
        if (hasServerIdMismatch()) {
            mismatchRetryCount++;
            if (mismatchRetryCount >= MAX_MISMATCH_RETRIES) {
                console.warn('🪼 Jellyfin Enhanced: Server ID mismatch detected - stopping to allow re-authentication');
                JE.hideSplashScreen?.();
                return;
            }
            retry();
            return;
        }
        const api = optionalClient();
        let userId = api ? currentUserId(api) : null;
        if (!api || !userId) {
            if (contracts.awaitsSignIn()) setTimeout(() => { void initialize(); }, SIGN_IN_POLL_INTERVAL_MS);
            else retry();
            return;
        }
        mismatchRetryCount = 0;
        live.listen();
        const firstView = watchFirstView();

        try {
            // Stage 1+2: one bootstrap request, in parallel with the translations module and locale.
            // Per-endpoint fallback when the bootstrap fails, so nothing regresses.
            const bootIdentity = identity.key(api);
            const unchanged = () => bootIdentity === identity.key(client());
            let planned: string[] | null = null;
            const wording = words(JE);
            // Jellyfin is about to draw what it kept: Home once its rows stand there, any other page now. (An answer that was asked for in advance comes before.)
            const drawing = (): void => { if (userId && unchanged()) live.awaited(userId); };
            if (firstView && showsPosters()) void firstView.rowsDue.then(drawing); else setTimeout(drawing);
            const bootstrap = await contracts.getBootstrap(userId).then(async answer => {
                if (unchanged()) {
                    live.answered(answer);
                    hideEarly(JE, answer, unchanged);
                    if (firstView && postersComeFirst(answer)) {
                        firstView.allowPictures(unchanged);
                        await firstView.posters;
                    }
                }
                if (unchanged()) planned = prepareComponents(dependencies, api, answer);
                return answer;
            }).catch((error: unknown) => {
                console.warn('🪼 Jellyfin Enhanced: Bootstrap request failed, falling back to individual requests.', error);
                return null;
            });
            const translations = await wording;
            if (!unchanged()) { retry(); return; }
            if (bootstrap) {
                JE.pluginConfig = { ...bootstrap.PublicConfig };
                JE.pluginVersion = bootstrap.Version || 'unknown';
            } else {
                const [publicConfig, version] = await loadPluginData();
                if (!unchanged()) { retry(); return; }
                // No configuration is not "every feature off": nothing starts until one arrives.
                if (!isRecord(publicConfig)) {
                    setTimeout(() => { void initialize(); }, retryPause(configRetryCount++));
                    return;
                }
                JE.pluginConfig = publicConfig;
                JE.pluginVersion = typeof version === 'string' && version ? version : 'unknown';
            }
            config.applyActiveStreamsAnswer(bootstrap);
            JE.translations = translations;
            if (bootstrap) config.applyPrivateConfig(bootstrap.PrivateConfig); // Null for non-admins.
            else await config.loadPrivateConfig();

            // Clear stale delivery flags; settings persist after the plugins are uninstalled.
            if (bootstrap) config.applyDeliveryPluginFlags(bootstrap);
            else await config.loadDeliveryPluginFlags();

            await applyTranslationCacheClear(JE);

            const metadataIcons = (): void => { injectMetadataIcons(JE, !!JE.pluginConfig.MetadataIconsEnabled); };
            metadataIcons();
            JE.live?.feature({ name: 'metadata-icons', config: ['MetadataIconsEnabled'], apply: metadataIcons });
            const signInPage = (): void => { followSignInPage(JE, JE.pluginConfig); };
            signInPage();
            JE.live?.feature({ name: 'sign-in-page', config: ['EnableLoginImage', 'MaintenanceMode*'], apply: signInPage });
            followPluginMenus(JE, config.pluginPagesInstalled, live.outdated);

            // User-specific settings, from the bootstrap, else fetched per file.
            if (!unchanged()) { retry(); return; }
            const loadedUserConfig: UserConfigView | null = bootstrap
                ? buildUserConfigFromBootstrap(bootstrap.UserSettings)
                : await fetchUserScopedConfig(userId, contracts, identity);
            if (!loadedUserConfig || !unchanged()) { retry(); return; }
            JE.userConfig = loadedUserConfig;

            JE.initializeSplashScreen?.();
            followSplashSetting(JE);
            JE.live?.feature({ name: 'splash-script', config: ['EnableCustomSplashScreen'], apply: () => { followSplashSetting(JE); } });

            let view = protectsTitles(JE.pluginConfig, JE.userConfig.hiddenContent, bootstrap) ? null : firstView;
            view?.allowPictures(unchanged);

            // Stage 3: the component groups this page needs. The module list lives in js/component-scripts.json
            // and its split into groups in js/component-groups.json; production loads the groups as one
            // server-side bundle, dev mode as individual files. Modules read JE.pluginConfig/JE.userConfig at
            // eval time, so this stays after config.
            await groups.setGroups(bootstrap);
            await loadBootGroups(dependencies, planned, view);
            console.log('🪼 Jellyfin Enhanced: Component scripts loaded.');

            // window.JE has named the plugin on every page whenever Bookmarks was enabled: the Bookmarks library
            // view set it as soon as the component scripts had run, and scripts outside JE came to use it. That
            // view loads on demand now, so the alias is set here, at the same point of the boot, with nothing
            // loaded for it.
            if (JE.pluginConfig.BookmarksEnabled) aliasNamespace(JE);

            // User-switch detection needs JE.session, so it must follow the component scripts.
            registerSessionIntegration(dependencies);
            if (!unchanged()) {
                userId = await recoverSessionChangedDuringBoot(dependencies);
                view = null; // Whoever is there now may guard titles.
                firstView?.allowPictures(() => false);
                // The first plan decided the Bookmarks fix-up from the previous user's bookmarks; the next plan
                // decides it for this one, as stage 6 (which ran it) comes after this recovery.
                groups.forgetBookmarkPlan();
            }

            // Stage 4: settings and shortcuts, now that config.js has loaded.
            JE.currentSettings = JE.loadSettings();
            JE.initializeShortcuts();
            // A language chosen on another device: before anything is drawn in the one of before.
            if (userId && followDisplayLanguage(JE, userId)) {
                switchHostLanguage();
                await loadWords(JE);
            }

            groups.installLazyExports();

            // Stage 5: the theme system comes first.
            startFeature(JE, 'themer.init');
            window.addEventListener('beforeunload', () => { JE._cacheManager.forceSave(); });

            // Stage 6: the feature modules of every group loaded so far, in FEATURE_INITIALIZERS order.
            await groups.startLoadedFeatures(view);
            firstView?.over();
            // Only now ask the rules again. The first plan was made before enhanced/config.js had resolved the
            // personal settings, and the address or the user may have changed since (a sign-in redirect lands
            // on its page after boot began). Whatever that adds loads as its own batch, AFTER the features
            // above have started: Hidden Content and Spoiler Guard must never wait on another download.
            await groups.watchTriggers();
            console.log('🪼 Jellyfin Enhanced: All components initialized successfully.');

            // Every component script this page needs has executed and every enabled initializer of theirs has
            // run. Automation waits on this instead of racing individual JE.* properties; for a feature that
            // loads on demand, await JE.loader.ensure([group]) or JE.loader.settled().
            JE.initialized = true;
            JE.hideSplashScreen?.();
            followSplashSetting(JE);
            live.start(bootstrap);
        } catch (error) {
            console.error('🪼 Jellyfin Enhanced: CRITICAL INITIALIZATION FAILURE:', error);
            JE.hideSplashScreen?.();
        } finally {
            firstView?.over(); // Given up, too: the next attempt has a view of its own.
        }
    }
    return initialize;
}
