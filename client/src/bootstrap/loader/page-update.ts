/**
 * The plugin was updated while this page is open: its scripts are the old ones. They keep working with the new server;
 * the page loads itself again when nobody notices, on the next page change or while it is hidden (docs/rewrite/live.md).
 */
import { liveNamespace, settingsWait } from '../../host/bootstrap-pages-host';
import { UNSAVED_QUESTION, questionTheyKnow } from '../../core/unsaved';
import { scriptAddress } from './script-tag';

/** The server runs a version from before this, or none: it cannot say which. */
export const UNKNOWN_BUILD = 'none';
const RELOADED_FOR = 'je-live-build';
/** The page does not wait longer for the file it asks for before it goes. */
const FETCH_MS = 2000;
/** What somebody pressed ends by itself, and nobody sees it end: it is asked for again this often. */
const PRESS_MS = 1000;

/** How long a hidden page stays before it loads itself again: a glance at another tab is over by then. */
const HIDDEN_FOR_MS = 30_000;

export interface PageSurroundings {
    after(ms: number, callback: () => void): () => void;
    visible(): boolean;
    /** Whether somebody would notice: something plays or is paused, a dialog is open, something is typed or being saved. */
    inUse(leaving: boolean): boolean;
    /** The build this page last loaded itself again for; null when that cannot be remembered. */
    tried(): string | null;
    remember(build: string): boolean;
    reload(build: string): void;
}

export function createPageUpdate(around: PageSurroundings) {
    let build = '';
    let cancel: (() => void) | null = null;

    /** Whether there is nothing left to wait for. */
    function load(leaving: boolean): boolean {
        // Once per build: a page that a proxy keeps giving out old would otherwise load itself for ever.
        if (!build || around.tried() === build) return true;
        if (around.inUse(leaving)) return false;
        if (around.remember(build)) around.reload(build);
        return true;
    }
    function hidden(): void {
        cancel?.();
        cancel = null;
        if (!build || around.visible()) return;
        cancel = around.after(HIDDEN_FOR_MS, () => {
            cancel = null;
            if (!around.visible() && !load(false)) hidden(); // Something plays or is being saved: ask again.
        });
    }

    return {
        otherBuild(now: string): void {
            if (build === now) return;
            build = now;
            hidden();
        },
        /** The address has changed: the page that was shown is gone either way. */
        navigated: (): void => { load(true); },
        /** What the page needs next cannot come: at once, unless somebody would notice. */
        needed: (): void => { load(false); },
        visibilityChanged: hidden,
        /** Whether another build is known to run on the server. */
        due: (): boolean => build !== ''
    };
}

export const after = (ms: number, callback: () => void): (() => void) => {
    const timer = window.setTimeout(callback, ms);
    return () => { window.clearTimeout(timer); };
};
export const visible = (): boolean => document.visibilityState !== 'hidden';

/** Whether what somebody pressed is on its way to the server: a page that goes now takes it along, and says nothing of it. */
const pressed = (): boolean => liveNamespace()?.core?.answerFirst?.busy() === true;

/** The surroundings of this browser tab. `leave`: what has to end before the page goes. */
export const browserPage = (inUse: (leaving: boolean) => boolean, leave?: () => void): PageSurroundings => ({
    after, visible, inUse,
    tried() { try { return sessionStorage.getItem(RELOADED_FOR); } catch { return null; } },
    remember(build) { try { sessionStorage.setItem(RELOADED_FOR, build); return true; } catch { return false; } },
    reload(build) {
        leave?.();
        // Should a proxy hand out the page as it was, with the old address of plugin.js, the browser has the old file kept
        // under it for good. Asked for anew, that address brings the right one (OtherBuildScript.cs). A version that does
        // not know this would answer with its own file, to be kept there for good: this one's address is left alone then.
        if (build === UNKNOWN_BUILD) { location.reload(); return; }
        let gone = false, waited = false;
        const again = (): void => {
            if (gone) return;
            // Pressed while the file was on its way. That can last: by then somebody may be watching or writing something.
            if (waited ? inUse(false) : pressed()) {
                waited = true;
                after(PRESS_MS, again);
                return;
            }
            gone = true;
            location.reload();
        };
        after(FETCH_MS, again);
        fetch(scriptAddress(), { cache: 'reload' }).then(again, again);
    }
});

/**
 * This file came into a page of an older build, which had asked this server for a script it cannot have. That page runs
 * its own copy of everything; here it is only brought up to date.
 */
export function renewPage(build: string): void {
    const listening = new AbortController();
    const page = createPageUpdate(browserPage(leaving => pageInUse(leaving, questionTheyKnow()), () => { listening.abort(); }));
    page.otherBuild(build);
    document.addEventListener('visibilitychange', page.visibilityChanged, { signal: listening.signal });
    liveNamespace()?.core?.navigation?.onNavigate?.(page.navigated);
    const ask = (): void => {
        // Mostly the user has just gone to a page whose part was asked for. One that is being read stays as it is.
        if (listening.signal.aborted || window.scrollY >= window.innerHeight / 2) return;
        const later = pressed();
        page.needed();
        if (later) after(PRESS_MS, ask);
    };
    ask();
}

/** Jellyfin's closed menus stay on the page, laid out but not visible. */
const isShown = (element: HTMLElement): boolean => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
const visibleOne = (selector: string): boolean => [...document.querySelectorAll<HTMLElement>(selector)].some(isShown);

/** The plugin's configuration pages. They fill their fields themselves, and say when asked whether something is unsaved, or was left waiting for Apply. */
const OWN_FORMS = '#JellyfinEnhancedPage, #JellyfinEnhancedMediaTagsPage';

/** See PageSurroundings `inUse`. `leaving`: the user is on the way to another page, so what was typed on this one is left behind anyway. */
export function pageInUse(leaving: boolean, question = UNSAVED_QUESTION): boolean {
    if (pressed()) return true;
    // Playback: the video page is opened before there is a video, and a paused one is somebody's place in a film.
    if (/^#\/?video/.test(location.hash) || document.querySelector('video, audio[src]')) return true;
    if (visibleOne('.dialog.opened, dialog[open], .MuiDialog-root, .MuiPopover-root, [aria-modal="true"], #jellyfin-enhanced-panel')) return true;
    // With this file's `reload` the browser would ask the user.
    if ((document.querySelector(OWN_FORMS) || settingsWait()) && !window.dispatchEvent(new Event(question, { cancelable: true }))) return true;
    if (leaving) return false;
    const active = document.activeElement;
    if (active instanceof HTMLElement && (active.isContentEditable || active.matches('input, textarea, select'))) return true;
    return [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea, input:not([type="hidden"])')]
        .some(field => isShown(field) && field.value !== field.defaultValue && !field.closest(OWN_FORMS)
            && !(field instanceof HTMLInputElement && /^(checkbox|radio|range|button|submit)$/.test(field.type)));
}
