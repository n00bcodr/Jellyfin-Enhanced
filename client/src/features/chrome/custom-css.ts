/** "Custom CSS code" of the user's display settings in Jellyfin. */
import { createModuleFinder, isObject } from '../../core/jellyfin-modules';

/** jellyfin-web's settings of the signed-in user (scripts/settings/userSettings). */
interface HostUserSettings { customCss(): unknown; disableCustomCss(): unknown }
interface HostWindow extends Window { Events?: { trigger(target: object, name: string, given: unknown[]): void } }
const isUserSettings = (value: unknown): value is HostUserSettings => isObject(value) && typeof value['customCss'] === 'function' && typeof value['disableCustomCss'] === 'function';

/** The longest a new sheet is waited for, with the old look on the page. */
const SHEET_WAIT = 10_000;
/** ...and the sheets around it, which the page had already. */
const REST_WAIT = 2000;
/** How a style says that the browser is through with it. */
const SETTLED = ['load', 'error'] as const;

const hostModule = createModuleFinder('je-custom-css');
let settings: HostUserSettings | null | undefined;

export interface Redraw {
    /** What localStorage holds now. */
    readonly css: string;
    /** Whether it imports sheets: without any the browser needs nothing to draw it. */
    readonly imports: boolean;
    /** The sheet that is new in it, if there is one. */
    readonly sheet: string | null;
    /** The page has the new look. */
    shown(): void;
    /** The sheet did not come: the page has the look it had. */
    failed(): void;
}

/**
 * Draws the user's CSS anew while the page is open. A browser takes the old rules away before it has the sheets of the new
 * ones, and would show the page with neither: so the new CSS stands over Jellyfin's until Jellyfin's own is complete.
 */
export function createCustomCss() {
    const sheets = new Map<string, { link: HTMLLinkElement; there: Promise<boolean> }>();
    /** The change whose sheets are on their way. */
    let loading: AbortController | null = null;
    /** The style that stands over Jellyfin's; aborted, it is gone. */
    let covering: AbortController | null = null;

    /** Has the browser load a sheet without using it; whether it came. */
    function load(url: string): Promise<boolean> {
        const known = sheets.get(url);
        if (known) return known.there;
        const link = document.createElement('link');
        const there = new Promise<boolean>(resolve => {
            link.addEventListener('load', () => { resolve(true); });
            link.addEventListener('error', () => {
                link.remove();
                sheets.delete(url); // asked for again next time
                resolve(false);
            });
        });
        sheets.set(url, { link, there });
        link.rel = 'stylesheet';
        link.media = 'not all';
        link.href = url;
        document.head.appendChild(link);
        return there;
    }

    /** Whether Jellyfin can be asked to draw its CSS again. Not every version can: that one needs the page loaded anew. */
    function available(): boolean {
        const host: HostWindow = window;
        settings ??= hostModule('"disableCustomCss"', isUserSettings);
        return !!settings && !!host.Events;
    }
    /** As after a save of Jellyfin's own form. */
    function draw(): void {
        const host: HostWindow = window;
        if (settings) host.Events?.trigger(settings, 'change', ['customCss']);
    }

    function coverWith(style: HTMLStyleElement, css: string): void {
        const cover = covering = new AbortController(), { signal } = cover;
        const limit = setTimeout(() => { cover.abort(); }, SHEET_WAIT);
        for (const name of SETTLED) {
            document.addEventListener(name, ({ target }) => {
                if (target instanceof HTMLStyleElement && target !== style && target.textContent === css) cover.abort();
            }, { capture: true, signal });
        }
        signal.addEventListener('abort', () => { clearTimeout(limit); style.remove(); });
    }

    /** A change that is still on its way gives way to this one, and is not heard of again. */
    function redraw({ css, imports, sheet, shown, failed }: Redraw): void {
        loading?.abort();
        const change = loading = new AbortController(), { signal } = change;
        let next: HTMLStyleElement | null = null;
        let limit: number | undefined;
        signal.addEventListener('abort', () => { clearTimeout(limit); next?.remove(); });
        const end = (step: () => void) => (): void => {
            if (loading !== change) return;
            loading = null;
            clearTimeout(limit);
            step();
        };
        const fail = end(() => { next?.remove(); failed(); });
        const show = end(() => {
            covering?.abort();
            if (next) coverWith(next, css);
            draw();
            shown();
        });
        limit = setTimeout(fail, SHEET_WAIT);
        const there = sheet ? load(sheet) : Promise.resolve(true);
        if (!imports) { show(); return; }
        next = document.createElement('style');
        next.textContent = css;
        next.addEventListener('load', show);
        // An error can be about another sheet of the user's, one that did not come before either.
        next.addEventListener('error', () => { void there.then(came => { (came ? show : fail)(); }); });
        // Not only once the sheet is there: the browser then takes it out of turn, before those that are read ahead.
        document.body.appendChild(next);
        void there.then(came => {
            if (loading !== change) return;
            if (!came) { fail(); return; }
            clearTimeout(limit);
            limit = setTimeout(show, REST_WAIT);
        });
    }

    /** Leaves the page to Jellyfin's own style alone. True: a change was not drawn yet. */
    function forget(): boolean {
        const unfinished = loading !== null;
        loading?.abort();
        covering?.abort();
        loading = covering = null;
        for (const { link } of sheets.values()) link.remove();
        sheets.clear();
        return unfinished;
    }

    return { available, draw, forget, load, redraw };
}
