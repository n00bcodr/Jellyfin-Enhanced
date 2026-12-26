import { DIALOGS } from '../../core/ui/keep-place';
import type { BusyReason } from './arrival-types';

/** How long after a press or scroll the viewer still counts as moving the page. */
const QUIET = 350;
const NOT_TYPING: ReadonlySet<string> = new Set(['button', 'checkbox', 'radio', 'submit', 'reset', 'range', 'color', 'file', 'image', 'hidden']);

/** Whether an element is on screen: in the page, not hidden, and (where the browser lays pages out) with a box. */
export function isVisible(element: Element): boolean {
    if (!element.isConnected || element.closest('.hide, [hidden], [aria-hidden="true"]')) return false;
    const { display, visibility } = window.getComputedStyle(element);
    if (display === 'none' || visibility === 'hidden') return false;
    return document.body.getClientRects().length === 0 || element.getClientRects().length > 0;
}

const anyVisible = (selector: string): boolean => [...document.querySelectorAll(selector)].some(isVisible);

function isTyping(): boolean {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || active === document.body) return false;
    return active.isContentEditable || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement
        || (active instanceof HTMLInputElement && !NOT_TYPING.has(active.type.toLowerCase()));
}

function isPlaying(): boolean {
    const bar = document.querySelector('.nowPlayingBar');
    return (bar !== null && !bar.classList.contains('nowPlayingBar-hidden') && isVisible(bar)) || anyVisible('.videoPlayerContainer, #videoOsdPage');
}

/**
 * Whether the viewer is doing something a page change would get in the way of. Pointer, touch and scroll activity is
 * recorded passively (nothing is cancelled) while a page is followed.
 */
export function createBusyWatch() {
    /** What is held down now: pointer ids, and the mouse. */
    const pressed = new Set<number | 'mouse'>();
    let touching = false;
    let quietUntil = 0;
    let listening: AbortController | null = null;

    const quiet = (): void => { quietUntil = Date.now() + QUIET; };

    function released(what: number | 'mouse'): void {
        pressed.delete(what);
        quiet();
    }

    function touchEnded(event: TouchEvent): void {
        touching = (event.touches?.length ?? 0) > 0;
        quiet();
    }

    function forget(): void {
        pressed.clear();
        touching = false;
    }

    return {
        start(): void {
            if (listening) return;
            listening = new AbortController();
            const options = { capture: true, passive: true, signal: listening.signal };
            window.addEventListener('pointerdown', event => { pressed.add(event.pointerId); }, options);
            window.addEventListener('pointerup', event => released(event.pointerId), options);
            window.addEventListener('pointercancel', event => released(event.pointerId), options);
            window.addEventListener('touchstart', () => { touching = true; }, options);
            window.addEventListener('touchend', touchEnded, options);
            window.addEventListener('touchcancel', touchEnded, options);
            window.addEventListener('mousedown', () => { pressed.add('mouse'); }, options);
            window.addEventListener('mouseup', () => released('mouse'), options);
            window.addEventListener('scroll', quiet, options);
            window.addEventListener('wheel', quiet, options);
            // Only the window losing focus ends a press (its release goes elsewhere); an element losing focus to a
            // press, which this capture listener hears too, does not.
            window.addEventListener('blur', event => {
                if (event.target !== window) return;
                forget();
                quiet();
            }, options);
        },
        stop(): void {
            listening?.abort();
            listening = null;
            forget();
            quietUntil = 0;
        },
        busy(): BusyReason | null {
            if (pressed.size > 0 || touching || Date.now() < quietUntil) return 'interaction';
            if (isTyping()) return 'typing';
            if (anyVisible(DIALOGS)) return 'dialog';
            return isPlaying() ? 'playing' : null;
        },
    };
}
