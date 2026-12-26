import type { MountLifecycle } from '../engine/lifecycle';

/** How long one task may go on starting parts: short enough that the page still answers at once. */
const BUDGET_MS = 25;

/** The browser paints within this, unless its tab is in the background, where it never would. */
const PAINTED_BY_MS = 100;

/** What an administrator may do with a page that is still being put together. */
const TOUCHES = ['pointerdown', 'click', 'keydown', 'focusin', 'input', 'change', 'submit'];

/**
 * Run the parts of a start in order, with room between them for the browser to paint and to answer: the first one after
 * what is there now was painted. The page is not put together before the last part has run, so the first touch of it
 * runs what is left before anything else hears of that touch.
 * @param failed Told what a part threw; the parts after it do not run.
 */
export function inSlices(page: HTMLElement, lifecycle: MountLifecycle, parts: ReadonlyArray<() => void>, failed: (error: unknown) => void): void {
    const waiting = [...parts];
    const touched = new AbortController();
    lifecycle.onDispose(() => touched.abort());

    let running = false;

    /** Run parts until the time is over; whether some are left. */
    function runUntil(end: number): boolean {
        // A part that clicks or focuses something itself.
        if (running) return true;
        running = true;
        try {
            for (let part = waiting.shift(); part; part = waiting.shift()) {
                part();
                if (performance.now() >= end) break;
            }
        } catch (error) {
            waiting.length = 0;
            failed(error);
        } finally {
            running = false;
        }
        if (!waiting.length) touched.abort();
        return waiting.length > 0;
    }

    function slice(): void {
        // Jellyfin dropped the page meanwhile and inserts a new one when it is opened again.
        if (page.isConnected && runUntil(performance.now() + BUDGET_MS)) lifecycle.timeout(slice, 0);
    }

    let begun = false;
    const begin = (): void => {
        if (begun) return;
        begun = true;
        slice();
    };
    lifecycle.frame(() => lifecycle.timeout(begin, 0));
    lifecycle.timeout(begin, PAINTED_BY_MS);
    for (const type of TOUCHES) page.addEventListener(type, () => { runUntil(Infinity); }, { signal: touched.signal, capture: true });
}
