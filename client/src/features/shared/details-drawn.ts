/** When an item's details page has its content, for the features that add to it. */
import { bridge } from './host';

interface ViewHelper {
    onViewPage(callback: () => void, options?: { pages?: readonly string[] | null; fetchItem?: boolean; immediate?: boolean }): (() => void) | undefined | void;
}

/** Jellyfin keeps hidden, cached detail views in the DOM; only one is visible. */
export function visibleDetailPage(): HTMLElement | null {
    return document.querySelector<HTMLElement>('#itemDetailPage:not(.hide)');
}

/** Whether Jellyfin has put the item's content on the page: it fills the title in the same pass as everything else it knows. */
export function isDrawn(page: Element): boolean {
    const title = page.querySelector('.nameContainer');
    return !title || title.childElementCount > 0;
}
/**
 * Resolves when the page is drawn. An observer's callback comes before the browser paints, so what is put on the page
 * then is painted together with Jellyfin's own content, and moves nothing afterwards.
 */
export function whenDrawn(page: Element): Promise<void> {
    const title = page.querySelector('.nameContainer');
    if (!title || isDrawn(page)) return Promise.resolve();
    return new Promise(resolve => {
        const observer = new MutationObserver(() => {
            if (!isDrawn(page)) return;
            observer.disconnect();
            resolve();
        });
        observer.observe(title, { childList: true });
    });
}

/**
 * Runs `place` for each details page shown, the one shown now included, once it is drawn. Ends, after `ended`, when
 * `enabled` says no as a page is shown. Returns what ends it. `opening` is false for a page that was there before the
 * feature was switched on: nobody waits for its content any more.
 */
export function onDetailsDrawn(helpers: ViewHelper, place: (page: HTMLElement, opening: boolean) => void, enabled = () => true, ended = () => {}): () => void {
    let unregister: (() => void) | undefined | void;
    const stop = () => unregister?.();
    const shown = async (opening = true) => {
        if (!enabled()) {
            stop();
            ended();
            return;
        }
        const page = visibleDetailPage();
        if (!page) return;
        await whenDrawn(page);
        if (visibleDetailPage() === page) place(page, opening);
    };
    let late = bridge<{ initialized?: boolean }>().initialized === true;
    unregister = helpers.onViewPage(() => { void shown(!late); }, { pages: null, fetchItem: false, immediate: true });
    late = false;
    return stop;
}

interface ChangeHelpers {
    onBodyMutation?(name: string, callback: () => void, options: { outsideCards: boolean }): { unsubscribe(): void } | undefined | void;
    onNavigate?(callback: () => void): (() => void) | undefined | void;
}
/**
 * Runs `redrawn` whenever something on an item's page changed, for parts Jellyfin draws again in place (another version is
 * chosen, the item was refreshed). It listens only while such a page is open: the features of the details page are there
 * from soon after the start on, and every other page changes with each row of cards. Returns what ends it.
 */
export function onDetailsRedrawn(helpers: ChangeHelpers, name: string, redrawn: () => void): () => void {
    let listening: (() => void) | null = null;
    const follow = () => {
        if (/^#!?\/?details(?:[/?]|$)/i.test(window.location.hash) === !!listening) return;
        if (listening) {
            listening();
            listening = null;
            return;
        }
        const subscription = helpers.onBodyMutation?.(name, redrawn, { outsideCards: true });
        listening = () => { subscription?.unsubscribe(); };
    };
    const unfollow = helpers.onNavigate?.(follow);
    follow();
    return () => {
        unfollow?.();
        listening?.();
        listening = null;
    };
}

/**
 * Takes from a part that stands for one yet to come what could be pressed. Other code reads it all the same, so it has no
 * links, which would lead to a title nobody has, and nothing Jellyfin's TV remote stops at: that asks for a size only, and
 * does not get past what cannot take the focus.
 */
function unpressable<T extends HTMLElement>(part: T): T {
    for (const stop of [part, ...part.querySelectorAll<HTMLElement>('a, button, input, select, .focusable')]) {
        stop.removeAttribute('href');
        stop.classList.remove('focusable');
        stop.tabIndex = -1;
    }
    return part;
}
/** Makes a part the unseen room for one that is yet to come. */
export function asRoom<T extends HTMLElement>(part: T): T {
    part.style.visibility = 'hidden';
    return unpressable(part);
}

/**
 * Keeps room for a part while an outside service is asked about it, so that nothing below moves when the answer comes:
 * `build` makes the part without its answer, which stays unseen. Nothing to do when the page already has the part, or has
 * been open without it (`opening`). Returns what to call when there turns out to be nothing to show; once the room has been
 * painted it stays, empty. With `seen` the part is shown while it waits, and leaves when there is nothing.
 */
export function holdPlace(page: Element, selector: string, build: () => HTMLElement, insert: (part: HTMLElement) => void, opening = true, seen = false): () => void {
    // Room that has been on the screen stays: only what somebody sees, or nobody saw yet, is taken away.
    const nothing = (part: HTMLElement) => { if (part.style.visibility !== 'hidden' || part.dataset.unpainted) part.remove(); };
    const shown = page.querySelector<HTMLElement>(selector);
    if (shown) return () => { nothing(shown); };
    if (!opening) return () => {};
    const place = seen ? unpressable(build()) : asRoom(build());
    place.toggleAttribute('inert', seen);
    place.dataset.unpainted = 'true';
    insert(place);
    requestAnimationFrame(() => { delete place.dataset.unpainted; });
    return () => { nothing(place); };
}
