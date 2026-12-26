// The placeholders JE's pages mount into on Home: each is in a tab panel, made by JE's own native tabs or by the
// Custom Tabs plugin, that Jellyfin toggles with .is-active.

import type { Live } from '../../core/live';

/** JE.helpers.observeTabContainers (features/shared/helpers.ts). `passMatches`: hand the callback the watcher's own query. */
export type ObserveTabContainers<T> = (id: string, selector: string, callback: (matches?: NodeListOf<Element>) => void,
    options?: { passMatches?: boolean }) => T;

/** What this module uses of JE.helpers. */
export interface TabContainerHelpers {
    isActiveTabContainer?(element: HTMLElement): boolean;
}

/**
 * The placeholder in the visible Home tab, the last one when there are more, or null: never a stale copy on a page
 * Jellyfin keeps hidden.
 * @param matches What the tab watcher has just queried for this selector; without it the document is queried.
 */
export function findActiveTabContainer(helpers: TabContainerHelpers | undefined, selector: string, matches?: NodeListOf<Element>): HTMLElement | null {
    const all = matches ?? document.querySelectorAll(selector);
    for (let i = all.length - 1; i >= 0; i--) {
        const element = all[i];
        if (element instanceof HTMLElement && helpers?.isActiveTabContainer?.(element)) return element;
    }
    return null;
}

/** Whether an address is Home's, where the tabs are. (Or only the Recommendations filters' fragment after it: seerr/discovery/address.ts.) */
export const isHomeAddress = (hash: string): boolean => /^(?:#!?\/home(?:\.html)?(?:[?#].*)?)?$/.test(hash);

/** What {@link watchTabPage} uses of the bridge. */
export interface TabPageHost {
    session?: { onUserChange?(id: string, callback: () => void): unknown } | undefined;
    helpers?: TabContainerHelpers & { observeTabContainers?: ObserveTabContainers<unknown> } | undefined;
    live?: Pick<Live, 'kept'> | undefined;
}
/** One of JE's pages delivered as a Home tab. */
export interface TabPage {
    /** The id its tab watcher and user-change callback register under. */
    readonly id: string;
    /** The placeholder in the tab's panel. */
    readonly selector: string;
    /** The id of the element the page is drawn into. */
    readonly childId: string;
    /** The tab is on screen: draw the page into `child`. `again`: it still holds what an earlier visit drew, only bring that up to date. */
    show(child: HTMLElement, again: boolean): void;
    /** The tab is no longer on screen: stop polling. */
    hide?(): void;
}
export interface TabPageWatch {
    /** Something it shows changed: bring what is on screen up to date, or draw it `anew` (now, or when it is next shown). */
    update(anew: boolean): void;
    /** Stop watching and drop the page. */
    teardown(): void;
}
/** How long what a page drew may be shown again before it has been checked: as long as JE.core.api keeps an answer. */
const KEEP_MS = 30 * 60_000;

/**
 * Draws a page while its tab is on screen. What it drew is kept while the user is on another tab or page, also when
 * Jellyfin builds Home anew, so coming back shows it at once and `show` corrects it. It belongs to the user who saw
 * it: a user change empties and drops it before anything else is shown, and after a change of their Spoiler Guard the
 * next visit draws it anew.
 */
export function watchTabPage(JE: TabPageHost, page: TabPage): TabPageWatch {
    let child: HTMLElement | null = null;
    let shown = false;
    let leftAt = 0;
    let ended = false;
    /** The Spoiler Guard changed since the page was drawn: it may name what the guard now hides. */
    let outdated = false;
    const drop = (): void => {
        child?.replaceChildren();
        child?.remove();
        child = null;
    };
    const leave = (): void => {
        if (!shown) return;
        shown = false;
        leftAt = Date.now();
        page.hide?.();
        if (outdated) drop();
    };
    const forget = (): void => {
        // Emptied before the page hears of it: whatever the page does then, nothing of this user is left on screen.
        drop();
        leave();
    };
    /** Drawn anew the next time it is shown. Its tab would show what is left in it for a moment first, so nothing is. */
    const outdate = (): void => {
        outdated = true;
        if (!shown) drop();
    };
    const reconcile = (matches?: NodeListOf<Element>): void => {
        const container = isHomeAddress(window.location.hash) ? findActiveTabContainer(JE.helpers, page.selector, matches) : null;
        if (!container) { leave(); return; }
        if (ended || (shown && child?.parentElement === container)) return;
        // The code may arrive with the tab on screen already: what the page showed last has to be read from the browser first.
        const reading = JE.live?.kept.known?.ready;
        if (reading) { void reading.then(() => { reconcile(); }); return; }
        const again = child !== null && !outdated && (shown || Date.now() - leftAt < KEEP_MS);
        if (!child || !again) {
            child = document.createElement('div');
            child.id = page.childId;
        }
        outdated = false;
        if (child.parentElement !== container) container.replaceChildren(child);
        container.classList.remove('hide');
        container.style.display = '';
        shown = true;
        page.show(child, again);
    };
    const onAddress = (): void => { reconcile(); };
    window.addEventListener('hashchange', onAddress);
    window.addEventListener('je:spoiler-state-changed', outdate);
    const stopListening = JE.session?.onUserChange?.(page.id, forget);
    const watcher = JE.helpers?.observeTabContainers?.(page.id, page.selector, reconcile, { passMatches: true });
    reconcile();
    return { update(anew) {
        if (anew) {
            outdate();
            if (!shown) return;
            leave();
            reconcile();
        } else if (shown && child) page.show(child, true);
    }, teardown() {
        ended = true;
        window.removeEventListener('hashchange', onAddress);
        window.removeEventListener('je:spoiler-state-changed', outdate);
        if (typeof stopListening === 'function') stopListening();
        if (typeof watcher === 'function') watcher();
        else if (typeof watcher === 'object' && watcher !== null && 'teardown' in watcher && typeof watcher.teardown === 'function') watcher.teardown();
        forget();
    } };
}
