import { client } from '../../host/bootstrap-pages-host';
import { broughtIntoOldPage, isCacheKey, standsInForOldScript } from '../../host/component-groups-host';
import { addressOf } from './script-tag';

/** Insert a classic script. Load and error stay property handlers, as the host's loaders use. Its element is of no use after either. */
export function appendScript(src: string, configure?: (script: HTMLScriptElement) => void,
    onLoad?: () => void, onError?: (error: unknown) => void): void {
    const script = document.createElement('script');
    script.src = src;
    configure?.(script);
    script.onload = () => {
        script.remove();
        onLoad?.();
    };
    script.onerror = error => {
        script.remove();
        onError?.(error);
    };
    document.head.appendChild(script);
}

/** Resolves true on load and false on failure, so callers decide about the fallback. */
export const scriptLoaded = (src: string, configure?: (script: HTMLScriptElement) => void): Promise<boolean> =>
    new Promise(resolve => { appendScript(src, configure, () => resolve(true), () => resolve(false)); });

const scriptUrl = (name: string): string => client().getUrl(addressOf(name));
const reportFailed = (name: string, error: unknown): void => { console.error(`🪼 Jellyfin Enhanced: Failed to load script '${name}'`, error); };

/**
 * 'gone': refused, as a file the server does not have. 'silent': no answer, or somebody else's (a web page, sent with success). 'failed': the server is there and in trouble, or starting.
 * 'replaced': the plugin was updated since the page was opened, and the server sent what brings the page up to date.
 */
export type FetchedScript = 'here' | 'gone' | 'silent' | 'failed' | 'replaced';
/** A file with all of its text, not only its beginning. */
async function bring(url: string, how?: RequestInit): Promise<{ response: Response; text: string }> {
    const response = await fetch(url, how);
    return { response, text: await response.text() };
}
const isPage = (response: Response, text: string): boolean => response.ok && /^\s*</.test(text);
/**
 * Load a script and tell whether it ran, by what it leaves behind (`ran`, asked once after each load). To the browser a web page of a
 * proxy or of a filter is a script that has loaded, or one that failed (when it comes with "nosniff"), and it may have kept that page
 * from an earlier time: past the kept copy, once.
 */
export async function scriptRan(src: string, ran: () => boolean, configure?: (script: HTMLScriptElement) => void): Promise<boolean> {
    for (let again = false; ; again = true) {
        if (await scriptLoaded(src, configure) && ran()) return true;
        if (again || broughtIntoOldPage() || !await bring(src, { cache: 'reload' }).then(({ response }) => response.ok, () => false)) return false;
    }
}
/** Bring scripts into the browser's cache without running any, and say of each whether it arrived. */
export function fetchScripts(scripts: readonly string[]): Promise<FetchedScript[]> {
    return Promise.all(scripts.map(async (name): Promise<FetchedScript> => {
        try {
            let { response, text } = await bring(scriptUrl(name));
            // A web page, of a proxy or of a filter. The browser may have kept it from an earlier time: past that copy, once.
            if (isPage(response, text)) ({ response, text } = await bring(scriptUrl(name), { cache: 'reload' }));
            if (isPage(response, text)) throw new Error('a web page came in its place');
            if (response.ok) return standsInForOldScript(text) ? 'replaced' : 'here';
            reportFailed(name, new Error(`HTTP ${response.status}`));
            return response.status < 500 && response.status !== 408 && response.status !== 429 ? 'gone' : 'failed';
        } catch (error) {
            reportFailed(name, error);
            return 'silent';
        }
    }));
}
/** Whether Jellyfin itself answers now. A script that arrived says nothing of that: it may come from the browser's cache. */
export async function serverAnswers(): Promise<boolean> {
    try {
        const response = await fetch(client().getUrl('/JellyfinEnhanced/cache-key'), { cache: 'no-store' });
        return response.ok && isCacheKey((await response.text()).trim());
    } catch { return false; }
}

/**
 * Load scripts in parallel with execution forced into array order (async=false),
 * so js/core/* runs before dependents. One failure never stops the others; the
 * result says, per script, whether it loaded.
 */
export function loadScripts(scripts: readonly string[]): Promise<boolean[]> {
    return Promise.all(scripts.map(name => new Promise<boolean>(resolve => {
        appendScript(scriptUrl(name), script => { script.async = false; },
            () => resolve(true), error => {
                reportFailed(name, error);
                resolve(false);
            });
    })));
}
