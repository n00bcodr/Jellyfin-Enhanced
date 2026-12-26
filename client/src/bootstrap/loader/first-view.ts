import { awaitsRows, watchRows } from '../../host/jellyfin-pages-host';
import { createFirstPictures } from './first-pictures';
import { currentRoute, isDetailsRoute, isHomeRoute } from './route';

/**
 * Jellyfin's first view of a page load: the posters of Home's first screen with their pictures, the first poster of a list, the title on an item's page. Until they are
 * on the screen JE takes only the time the browser has left over (component-loader.ts), and draws nothing on posters: work
 * done before them, or in the frame that shows them, is time the user looks at an empty page.
 */
export interface FirstView {
    /** Whether it is on the screen. */
    shown(): boolean;
    readonly whenShown: Promise<void>;
    /**
     * Home's first posters are on the screen, though not yet all of them with their pictures; at once on every other page. Until
     * then JE takes neither the processor nor the connection, for a second at most: on a page with no poster nobody waits long for JE.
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
    const content = firstContent(), home = showsPosters();
    const pages = home ? pagesHost() : document.querySelector('main');
    if (!content || !pages || !canWatch()) return null;
    let shown = false, frame = 0;
    let allowed = (): boolean => false;
    /** Set while the other rows are waited for. */
    let rows: ReturnType<typeof setTimeout> | null = null, rowsOver = false;
    /** The page the first posters came on. */
    let postersOn: string | null = null;
    let show = (): void => {};
    const whenShown = new Promise<void>(resolve => { show = resolve; });
    let drawn = (): void => {};
    const posters = new Promise<void>(resolve => { drawn = resolve; });
    let due = (): void => {};
    const rowsDue = new Promise<void>(resolve => { due = resolve; });
    const headStart = setTimeout(drawn, home ? POSTERS_LIMIT_MS : 0);
    const finish = (): void => {
        if (shown) return;
        shown = true;
        observer.disconnect();
        clearTimeout(limit);
        clearTimeout(headStart);
        if (rows) clearTimeout(rows);
        due();
        drawn();
        show();
    };
    const pictures = createFirstPictures(pages, () => { look(); });
    /** In the next frame, before it is drawn: the layout read here is the one it needs anyway. */
    const inFrame = (): void => {
        frame = 0;
        if (shown) return;
        if (!home) { afterThisFrame(finish); return; }
        afterThisFrame(drawn);
        rows ??= setTimeout(() => { rowsOver = true; look(); }, ROWS_LIMIT_MS);
        const rest = !rowsOver && awaitsRows(pages);
        if (!allowed()) return;
        pictures.take();
        if (postersOn === null) {
            postersOn = currentRoute().path;
            clearTimeout(limit);
            limit = setTimeout(finish, PICTURES_LIMIT_MS);
        }
        // What was added meanwhile has a frame of its own, which decides again.
        afterThisFrame(() => { if (!frame && !rest && !pictures.loading()) finish(); });
    };
    const look = (): void => {
        if (shown) return;
        if (home) {
            watchRows(pages, look);
            if (pages.querySelector('.itemsContainer')) due();
        }
        if (frame) return;
        // Somebody has opened another page already: that one waits for JE, and nothing more comes here.
        if (postersOn !== null && currentRoute().path !== postersOn) finish();
        else if (pages.querySelector(content)) frame = requestAnimationFrame(inFrame);
    };
    const observer = new MutationObserver(look);
    let limit = setTimeout(finish, FIRST_VIEW_LIMIT_MS);
    observer.observe(pages, { childList: true, subtree: true });
    look();
    return { shown: () => shown, whenShown, posters, rowsDue, allowPictures(value) { allowed = value; look(); } };
}
