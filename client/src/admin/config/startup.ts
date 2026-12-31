import {
    apiClient, clientOrigin, discardEngine, engine, engineKey, publishAssetVersion, publishCdnRoute, publishEngineKey, publishStartup,
    pluginVersion, type AdminApiClient, type AdminStartup, type EarlySettings,
} from '../../host/admin-config-host';
import { isCacheKey } from '../../host/component-groups-host';
import type { AdminEngine } from './engine/api';
import { PLUGIN_ID } from './plugin-id';
import { isCopySaving, PAGE_PARKED, PAGE_PARKING, type PageCopy } from './page-copy';
import { keepRoom, ROOM } from './whats-new-room';

/** How long the engine may take before the page reports it could not load. */
const ENGINE_LOAD_TIMEOUT_MS = 30000;

/**
 * The ?v= of the page's immutable assets (jeAdmin.css/.js, the icon font, the Media Tags files): the key of the
 * build the server runs now. The script tag in index.html keeps the key from when this browser tab loaded, so after
 * an update it names the old copies, which do not match this page (#1150). Asked without blocking (the page never
 * makes a synchronous request); the tag, or a one-off value, is used only when the server cannot say.
 */
async function runningCacheKey(client: AdminApiClient): Promise<string> {
    try {
        const response = await fetch(client.getUrl('/JellyfinEnhanced/cache-key'), { cache: 'no-store' });
        const key = response.status === 200 ? (await response.text()).trim() : '';
        if (isCacheKey(key)) return key;
    } catch (error) {
        console.warn('🪼 Jellyfin Enhanced: could not read the asset cache key', error);
    }
    return pluginVersion() || String(Date.now());
}

/** Whether a loaded script really was the settings engine with its sections. */
function usable(candidate: AdminEngine | undefined): candidate is AdminEngine {
    return !!candidate && typeof candidate.mount === 'function' && Object.keys(candidate.sections).length > 0;
}

/**
 * Load jeAdmin.js with a script element; resolves only once it has defined the engine and its sections. An engine
 * already in memory is used only when it was loaded under the same key: one from before an update is replaced.
 */
function loadEngine(url: string, key: string): Promise<AdminEngine> {
    const running = engine();
    if (usable(running) && engineKey() === key) return Promise.resolve(running);
    if (running) discardEngine();
    return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        const timer = window.setTimeout(() => {
            script.remove();
            reject(new Error('the settings engine did not load in time'));
        }, ENGINE_LOAD_TIMEOUT_MS);
        script.async = true;
        script.src = url;
        script.onload = () => {
            window.clearTimeout(timer);
            const loaded = engine();
            if (usable(loaded)) {
                publishEngineKey(key);
                resolve(loaded);
            }
            else reject(new Error('the settings engine script defined no sections'));
        };
        script.onerror = () => {
            window.clearTimeout(timer);
            script.remove();
            reject(new Error('the settings engine script could not be loaded'));
        };
        document.head.appendChild(script);
    });
}

/** Add the element, or keep an earlier visit's copy only if it is the same: the head outlives the page. */
function addCurrent(id: string, create: () => HTMLElement): void {
    const element = create();
    element.id = id;
    const earlier = document.getElementById(id);
    if (earlier && earlier.outerHTML === element.outerHTML) return;
    earlier?.remove();
    document.head.appendChild(element);
}

/**
 * jellyfin-web keeps up to three views, so an earlier copy of this page can still be in the document (opening it at a
 * second address does that). Every id would then exist twice and lookups would hit the hidden copy: no new layout,
 * and Save did nothing. Only one copy keeps its content; the others are set aside until jellyfin-web shows them
 * again. The page elements themselves stay, as jellyfin-web removes them itself. The held content is kept on the
 * element, so the script of whichever copy is shown can bring its own back; boot.ts then starts that copy anew.
 */
function keepOneLiveCopy(): void {
    const copies = document.querySelectorAll<PageCopy>('[data-je-config-page]');
    const mine = copies[copies.length - 1];
    if (!mine) return;
    const park = (copy: PageCopy): void => {
        if (copy.jeParked) return;
        copy.dispatchEvent(new Event(PAGE_PARKING));
        const held = document.createDocumentFragment();
        while (copy.firstChild) held.appendChild(copy.firstChild);
        copy.jeParked = held;
        copy.removeAttribute('id');
        copy.dispatchEvent(new Event(PAGE_PARKED));
    };
    const show = (): void => {
        document.querySelectorAll<PageCopy>('[data-je-config-page]').forEach(copy => { if (copy !== mine) park(copy); });
        if (!mine.jeParked) return;
        mine.id = 'JellyfinEnhancedPage';
        mine.appendChild(mine.jeParked);
        mine.jeParked = null;
    };
    show();
    mine.addEventListener('viewbeforeshow', show);
}

/**
 * Ask for the stored settings together with the page's own files. The page needs them the moment it is built; asked for
 * only then, they came a round trip and all of that work later. Not while another copy of the page saves its last change:
 * the answer could be from before it.
 */
function readSettingsEarly(client: AdminApiClient): EarlySettings | null {
    if (isCopySaving()) return null;
    const settings = { origin: clientOrigin(), at: performance.now(), answer: client.getPluginConfiguration(PLUGIN_ID) };
    settings.answer.catch(() => { /* The page asks again itself, and reports it when that fails too. */ });
    return settings;
}

/**
 * The page's first script: one live copy of the page, CDN route, the asset cache key, then stylesheet, icon font and the start of the engine
 * load. The page script waits for that load, so nothing here blocks the main thread while the view is being inserted.
 */
export function beginStartup(): void {
    keepOneLiveCopy();
    keepRoom(document.querySelector<HTMLElement>(`#JellyfinEnhancedPage ${ROOM}`));
    const client = apiClient();

    // Every external CDN asset this page used to load directly is served from the plugin's own route.
    publishCdnRoute(subpath => client.getUrl('/JellyfinEnhanced/cdn/' + subpath));

    const assets = runningCacheKey(client).then(version => {
        publishAssetVersion(version);
        const query = { v: version };

        addCurrent('jeAdminCss', () => {
            const css = document.createElement('link');
            css.rel = 'stylesheet';
            css.href = client.getUrl('/JellyfinEnhanced/Configuration/jeAdmin.css', query);
            return css;
        });

        // JE's icon subset, under a private family name so a theme's own 'Material Symbols Rounded' is never shadowed.
        addCurrent('jeAdminIconFont', () => {
            const style = document.createElement('style');
            style.textContent = "@font-face{font-family:'JE Material Symbols Rounded';font-style:normal;font-weight:100 700;font-display:block;src:url("
                + client.getUrl('/JellyfinEnhanced/fonts/materialsymbolsrounded-subset.woff2', query) + ") format('woff2');}";
            return style;
        });

        return { version, engineUrl: client.getUrl('/JellyfinEnhanced/Configuration/jeAdmin.js', query) };
    });
    const load = () => assets.then(({ version, engineUrl }) => loadEngine(engineUrl, version));
    const state: AdminStartup = {
        settings: readSettingsEarly(client),
        engine: load(),
        pageShown: false,
        retry() {
            state.engine = load();
            return state.engine;
        },
    };
    // The page may be shown before the engine arrives; the page script replays that once it starts.
    document.querySelector('#JellyfinEnhancedPage')?.addEventListener('pageshow', () => { state.pageShown = true; }, { once: true });
    state.engine.catch(() => { /* The page script reports this; it may start after the rejection. */ });
    publishStartup(state);
}
