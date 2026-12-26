import type { CardController } from './layout-runtime-types';
import type { LayoutFns, LayoutState } from './state';

// A setting changes how every card looks: a tag type switched on or off, another layout. The cards on screen are laid
// out anew at once, before the page paints; the others, on a long page most of them, follow in idle time. A card that
// is drawn or comes back to the page meanwhile is laid out then (presentAll clears the mark), and never twice.

/** One idle slice presents this many cards, and more while it has not taken this long. */
const SLICE = { cards: 4, ms: 8 };
/** Idle time comes at the latest after this long. */
const IDLE_TIMEOUT_MS = 100;
/** Cards this far above and below the screen count as on it, in screen heights: what a small scroll shows. */
const MARGIN = 0.25;

/**
 * Presenting the cards that are off screen later.
 * @param s - The layout's shared mutable state (state.ts).
 * @param deps - The other layout modules' functions, filled in by createTagLayout.
 */
export function createPresentLater(s: LayoutState, deps: LayoutFns) {
    const waiting = new Set<CardController>();
    let scheduled = false;
    /** The hosts on screen as one change of the settings found them; read before it wrote anything, so reading costs no layout. */
    let seen: ReadonlySet<HTMLElement> | null = null;

    /**
     * Which of the page's tag hosts are on screen (or just beside it).
     * @returns Null when none can be measured: then all are to be done at once.
     */
    function hostsOnScreen(hosts: Iterable<HTMLElement>): ReadonlySet<HTMLElement> | null {
        if (seen) return seen;
        const height = window.innerHeight, width = window.innerWidth, shown = new Set<HTMLElement>();
        let measured = false;
        for (const host of hosts) {
            const box = host.getBoundingClientRect();
            if (!(box.width > 0 && box.height > 0)) continue;
            measured = true;
            if (box.bottom > -height * MARGIN && box.top < height * (1 + MARGIN) && box.right > 0 && box.left < width) shown.add(host);
        }
        if (!measured) return null;
        seen = shown;
        setTimeout(() => { seen = null; }, 0);
        return shown;
    }

    /** Lay a card out anew in idle time. It keeps what it shows until then. */
    function presentLater(ctrl: CardController): void {
        ctrl.pendingPresentation = true;
        waiting.add(ctrl);
        schedule();
    }

    function schedule(): void {
        if (scheduled) return;
        scheduled = true;
        if (typeof requestIdleCallback === 'function') requestIdleCallback(presentSlice, { timeout: IDLE_TIMEOUT_MS });
        else setTimeout(presentSlice, 16);
    }

    function presentSlice(): void {
        scheduled = false;
        const started = performance.now();
        let done = 0;
        for (const ctrl of waiting) {
            waiting.delete(ctrl);
            // Laid out since, or forgotten.
            if (!ctrl.pendingPresentation || s.controllers.get(ctrl.host) !== ctrl) continue;
            if (!ctrl.host.isConnected) {
                deps.presentWhenBack(ctrl);
                continue;
            }
            deps.presentAll(ctrl);
            if (++done >= SLICE.cards && performance.now() - started >= SLICE.ms) break;
        }
        if (waiting.size > 0) schedule();
    }

    return { hostsOnScreen, presentLater };
}
