import { awaitsRows, watchRows } from '../../host/jellyfin-pages-host';
import { createFirstPictures } from './first-pictures';
import { currentRoute, isDetailsRoute, isHomeRoute } from './route';

/**
 * Jellyfin's first view of a page load: the posters of Home's first screen with their pictures, the first poster of a list, the title on an item's page. Until they are
 * on the screen JE takes only the time the browser has left over (component-loader.ts), and draws nothing on posters: work
 * done before them, or in the frame that shows them, is time the user looks at an empty page.
 */
export interface FirstView {
    /**
     * Whether it is on the screen, and nobody is about to open another page: a tap takes a phone several turns, and JE's start would come in between.
     * So while somebody presses something JE waits as before the view, and then for the first view of the page that has opened.
     */
    shown(): boolean;
    /** The next moment of which `shown` is true. */
    readonly whenShown: Promise<void>;
    /** JE has started: presses are nothing to it any more. */
    over(): void;
    /**
     * Home's first posters are on the screen, though not yet all of them with their pictures; at once on every other page. Until
     * then nothing of JE runs, for a second at most: on a page with no poster nobody waits long for JE. Its scripts come meanwhile.
     */
    readonly posters: Promise<void>;
    /** Home has put up its rows, still empty, and is about to fill them: from what Jellyfin kept, or from the server. */
    readonly rowsDue: Promise<void>;
    /**
     * Whether the posters may have their pictures at once (first-pictures.ts), asked before each: for as long as the user is there of whom it is
     * known. Not known at first, and no view of posters is complete until it is: where titles are hidden or guarded, JE has to have seen a
     * poster before its picture is there.
     */
    allowPictures(allowed: () => boolean): void;
}

/** A page on which nothing comes (an empty library) has shown its view after this long. */
const FIRST_VIEW_LIMIT_MS = 3000;
const POSTERS_LIMIT_MS = 1000;
/** How long the pictures of the first screen are waited for after its first posters, on a slow line. Set once: somebody who scrolls on brings new posters all the time. */
const PICTURES_LIMIT_MS = 1000;
/** How long its other rows are: they mostly come together, but Next Up takes the server of a large library seconds. */
const ROWS_LIMIT_MS = 200;
/** How long after a finger came down, and after it has pressed something, Jellyfin has to open that. */
const PRESS_MS = 300, PRESSES = ['pointerdown', 'click', 'pointercancel'];
/** Home and the lists of a library, by their router path. The other pages are not waited for. */
const isPosterRoute = (path: string): boolean => /^(list|movies|tv|mixed|boxsets|homevideos|music|musicvideos|books|playlists|livetv)$/.test(path);

/** What the view of the present address shows first; null when it is not waited for. */
function firstContent(): string | null {
    const route = currentRoute();
    if (isDetailsRoute(route)) return '.itemName';
    // Home's tabs after Jellyfin's own two are JE's or another plugin's.
    if (isHomeRoute(route) && Number(new URLSearchParams(route.query).get('tab')) > 1) return null;
    return isHomeRoute(route) || isPosterRoute(route.path) ? '.card' : null;
}

/** The page the address names, whatever follows that; of a title also which one: each has a page of its own. */
const routePath = (route = currentRoute()): string => (route.path || 'home') + (isDetailsRoute(route) ? new URLSearchParams(route.query).get('id') : '');

/** Whether this browser can tell when something has been drawn. */
const canWatch = (): boolean => typeof MessageChannel === 'function';

/** Whether the present address is Home with posters of Jellyfin's own, and JE can see them come. (Most lists are drawn another way, some without any poster.) */
export const showsPosters = (): boolean => canWatch() && isHomeRoute(currentRoute()) && firstContent() !== null;

/** Runs in the next task, so once this frame has been painted when it is called in a frame's callback. */
export function afterThisFrame(run: () => void): void {
    if (!canWatch()) { setTimeout(run); return; }
    const channel = new MessageChannel();
    channel.port1.onmessage = run;
    channel.port2.postMessage(null);
}

/** Jellyfin's pages are drawn in here; it is there before the sign-in is through. The TV layout and the older two have no <main>. */
export const pagesHost = (): HTMLElement | null => document.querySelector('main') ?? document.querySelector('.mainAnimatedPages')?.parentElement ?? null;

/** Watch for the first view from now on; null when the page has none to wait for. */
export function watchFirstView(): FirstView | null {
    let content = firstContent(), home = showsPosters(), path = routePath();
    const pages = home ? pagesHost() : document.querySelector('main');
    if (!content || !pages || !canWatch()) return null;
    /** `shown` once the view is complete and nobody presses anything (`pressed`), until JE has started (`ended`). */
    let complete = false, shown = false, ended = false, frame = 0;
    let pressed: ReturnType<typeof setTimeout> | null = null;
    let allowed = (): boolean => false;
    /** Set while the other rows are waited for. */
    let rows: ReturnType<typeof setTimeout> | null = null, rowsOver = false;
    /** The page of the first posters, and the one somebody has left: that stands there while the next is built. */
    let page: Element | null = null, before: Element | null = null, picturesTimed = false;
    let show = (): void => {};
    const next = (): Promise<void> => new Promise(resolve => { show = resolve; });
    let whenShown = next();
    const watch = (): void => { observer.observe(pages, { childList: true, subtree: true }); };
    const hold = (): void => {
        if (!shown) return;
        shown = false;
        whenShown = next();
        watch();
    };
    const settle = (): void => {
        if (!complete || pressed) return;
        shown = true;
        observer.disconnect();
        show();
    };
    let drawn = (): void => {};
    const posters = new Promise<void>(resolve => { drawn = resolve; });
    let due = (): void => {};
    const rowsDue = new Promise<void>(resolve => { due = resolve; });
    const headStart = setTimeout(drawn, home ? POSTERS_LIMIT_MS : 0);
    /**
     * Somebody has opened another page before JE has started. Its start would fall into the moment in which the browser builds that page, whose first
     * content is the view to wait for now.
     */
    const goneOn = (): boolean => {
        if (routePath() === path) return false;
        hold();
        if (pressed) clearTimeout(pressed);
        pressed = null;
        complete = false;
        [path, content, home, before, page, picturesTimed] = [routePath(), firstContent(), showsPosters(), page, null, false];
        if (!home) { due(); drawn(); }
        clearTimeout(limit);
        cancelAnimationFrame(frame);
        frame = 0;
        limit = setTimeout(finish, FIRST_VIEW_LIMIT_MS);
        if (content) look(); else finish();
        return true;
    };
    const finish = (): void => {
        if (goneOn() || complete) return;
        complete = true;
        clearTimeout(limit);
        clearTimeout(headStart);
        if (rows) clearTimeout(rows);
        due();
        drawn();
        settle();
    };
    const press = ({ type }: Event): void => {
        hold();
        if (pressed) clearTimeout(pressed);
        // Cancelled: the page is being scrolled, and nothing opens.
        pressed = setTimeout(() => { pressed = null; if (!goneOn()) settle(); }, type === 'pointercancel' ? 0 : PRESS_MS);
    };
    const pictures = createFirstPictures(pages, () => { look(); });
    /** In the next frame, before it is drawn: the layout read here is the one it needs anyway. */
    const inFrame = (): void => {
        frame = 0;
        if (goneOn() || complete) return;
        const on = path;
        if (!home) { afterThisFrame(() => { if (on === path) finish(); }); return; }
        afterThisFrame(drawn);
        rows ??= setTimeout(() => { rowsOver = true; look(); }, ROWS_LIMIT_MS);
        const rest = !rowsOver && awaitsRows(pages);
        if (!allowed()) return;
        pictures.take();
        if (!picturesTimed) {
            picturesTimed = true;
            clearTimeout(limit);
            limit = setTimeout(finish, PICTURES_LIMIT_MS);
        }
        // What was added meanwhile has a frame of its own, which decides again.
        afterThisFrame(() => { if (on === path && !frame && !rest && !pictures.loading()) finish(); });
    };
    const look = (): void => {
        if (goneOn() || complete) return;
        if (home) {
            watchRows(pages, look);
            if (pages.querySelector('.itemsContainer')) due();
        }
        const first = !frame && content && [...pages.querySelectorAll(content)].find(element => !before?.contains(element));
        if (!first) return;
        page = first.closest('.page') ?? first;
        frame = requestAnimationFrame(inFrame);
    };
    const observer = new MutationObserver(look);
    let limit = setTimeout(finish, FIRST_VIEW_LIMIT_MS);
    watch();
    for (const type of PRESSES) document.addEventListener(type, press, true);
    look();
    return {
        shown() { if (!ended) goneOn(); return shown; },
        get whenShown() { return whenShown; },
        over() { ended = true; for (const type of PRESSES) document.removeEventListener(type, press, true); },
        posters, rowsDue, allowPictures(value) { allowed = value; look(); }
    };
}
