import { liveNamespace } from '../../host/bootstrap-pages-host';

const scriptTag = () => document.querySelector<HTMLScriptElement>('script[plugin="Jellyfin Enhanced"]');

/** The address of the server this page's script tag came from, without a trailing slash; '' when it names none. */
export function scriptServerUrl(): string {
    const src = scriptTag()?.src ?? '';
    return src.slice(0, Math.max(0, src.lastIndexOf('/JellyfinEnhanced/script')));
}

/** Where this page has plugin.js from, with the cache key of its build. */
export const scriptAddress = (): string => scriptTag()?.src ?? '';

/** The server was still starting when the page asked for this first (BuildScriptTag asks again): the page has been there for a while. */
export const cameLate = (): boolean => scriptTag()?.hasAttribute('data-try') === true;

/** The server has no splash screen of JE's to show (BuildScriptTag). A tag that says nothing leaves it open. */
export const splashIsOff = (): boolean => scriptTag()?.getAttribute('splash') === 'off';

/** Whether the server injected dev mode: component scripts then load file by file. */
export const isDevMode = (): boolean => scriptTag()?.getAttribute('dev') === 'true';

let apart = '';
/**
 * The server runs a version that answers this build's addresses with its own files, to be kept for good. From now on it
 * is asked at addresses this build never uses: after the next update the browser would run those files otherwise.
 */
export function useOtherAddresses(): void { apart = '-other'; }

/**
 * Cache-busting value. The tag's version attribute holds the full cache key
 * (version + DLL timestamp) baked in at server startup, unlike JE.pluginVersion.
 */
export function getScriptVersion(): string | number {
    if (isDevMode()) return Date.now();
    return `${scriptTag()?.getAttribute('version') || liveNamespace()?.pluginVersion || Date.now()}${apart}`;
}

/** Where one of JE's own files is on the server, for this build. The loader for old browsers (old-entry.ts) has the scripts in older JavaScript. */
export const addressOf = (file: string): string => `/JellyfinEnhanced/js/${file}?v=${getScriptVersion()}${import.meta.oldEngine ? '&old=1' : ''}`;

/** The cache key's version part is what /version returns, so translations.js skips that request. */
export function scriptTagVersion(): string {
    return (scriptTag()?.getAttribute('version') || '').split('-')[0] ?? '';
}

/**
 * Whether the browser had this script already: then it has the rest of this version too, as a rule. Not on a first visit, nor on
 * the first one after an update. (A download is larger than its body, by the headers; without the numbers it counts as had.)
 */
export function scriptWasCached(): boolean {
    const src = scriptTag()?.src;
    const [timing] = src && typeof performance.getEntriesByName === 'function' ? performance.getEntriesByName(src, 'resource') : [];
    return !timing || !('transferSize' in timing) || Number(timing.transferSize) <= Number(Reflect.get(timing, 'encodedBodySize'));
}
