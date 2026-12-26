import { LOG } from '../host';
import { routeKey } from './item-id';

/** The key of a dialog's token in the state of the history entry it adds, so a phone's Back closes the dialog. */
const STATE_KEY = 'jeArrSearch';
/** How long the item menu may take to leave before the entry is added anyway. */
const SHEET_WAIT_MS = 1500;
/** How long to wait for the popstate of our own Back, for a browser that sends none. */
const POP_WAIT_MS = 1000;
const ROUTE_EVENTS = ['popstate', 'hashchange', 'je:navigate'] as const;

/** Our own Backs whose popstate has not arrived yet: a new dialog adds its entry after them. */
let pendingBacks = 0;

function goBack(): Promise<void> {
    pendingBacks += 1;
    return new Promise(resolve => {
        const done = (): void => {
            window.removeEventListener('popstate', done);
            window.clearTimeout(timer);
            pendingBacks -= 1;
            resolve();
        };
        const timer = window.setTimeout(done, POP_WAIT_MS);
        window.addEventListener('popstate', done);
        window.history.back();
    });
}
function historyState(): Record<string, unknown> {
    const state: unknown = window.history.state;
    return typeof state === 'object' && state !== null ? { ...state } : {};
}

export interface DialogHistory {
    /** Stop watching. With `takeBack`, also remove the dialog's entry when it is the current one. */
    dispose(takeBack: boolean): Promise<void>;
}

/**
 * Ties an open dialog to the page it was opened on: it gets a history entry of its own, and `onLeave` runs when that
 * entry is gone (Back) or the address becomes another page or item. The entry is added only after the item menu that
 * opened the dialog has left with its own history step, which must neither close the dialog nor remove its entry.
 */
export function watchHistory(token: string, onLeave: () => void): DialogHistory {
    const page = routeKey(window.location.href);
    const opened = Date.now();
    let disposed = false;
    /** The address the entry was added at; null until then. */
    let entryHref: string | null = null;
    let timer = window.setTimeout(waitForSheet, 0);
    const ownEntry = (): boolean => entryHref !== null && historyState()[STATE_KEY] === token;

    function waitForSheet(): void {
        const busy = pendingBacks > 0 || document.querySelector('.actionSheet') !== null;
        timer = busy && Date.now() - opened < SHEET_WAIT_MS ? window.setTimeout(waitForSheet, 50) : window.setTimeout(addEntry, 0);
    }
    function addEntry(): void {
        entryHref = window.location.href;
        try {
            window.history.pushState({ ...historyState(), [STATE_KEY]: token }, '', entryHref);
        } catch (error) { console.warn(LOG, 'no history entry for the dialog:', error); }
    }
    const onRoute = (event: Event): void => {
        const popped = event.type === 'popstate' && entryHref !== null && !ownEntry();
        const moved = event.type === 'hashchange' && entryHref !== null && window.location.href !== entryHref;
        if (popped || moved || routeKey(window.location.href) !== page) onLeave();
    };
    for (const type of ROUTE_EVENTS) window.addEventListener(type, onRoute);
    return {
        dispose(takeBack) {
            if (disposed) return Promise.resolve();
            disposed = true;
            window.clearTimeout(timer);
            for (const type of ROUTE_EVENTS) window.removeEventListener(type, onRoute);
            return takeBack && ownEntry() ? goBack() : Promise.resolve();
        },
    };
}
