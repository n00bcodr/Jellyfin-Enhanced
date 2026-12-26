import { keptPages } from '../../../core/kept-pages';
import type { Live } from '../../../core/live';
import { isIdle, setIdle } from '../../shared/idle-control';
import { listOf, type LeavingList } from './leaving-soon-list';

/** The list among what the browser keeps between two page loads. */
const KEPT = 'leaving soon';

/** Switches a button off without taking the focus from it (`shared/idle-control.ts`), or back on. */
export function lockButton(button: HTMLButtonElement, off: boolean): void {
    setIdle(button, off && button === document.activeElement);
    button.disabled = off && !isIdle(button);
}

/**
 * The list of the last visit, for the first frame of the page. What is drawn from it can be read, but nothing can be done to
 * it: its buttons wait until the server has said the same part of the list in this page load.
 */
export function createKeptList(live: () => Live | undefined) {
    const before = { leaving: false, requests: false }, waiting = { leaving: new Set<HTMLButtonElement>(), requests: new Set<HTMLButtonElement>() };
    const known = () => keptPages(live());
    known();
    /** The part on screen is the server's of now, or nothing is on screen. */
    function isNow(...parts: (keyof typeof before)[]): void {
        for (const part of parts) {
            before[part] = false;
            for (const button of waiting[part]) lockButton(button, false);
            waiting[part].clear();
        }
    }
    /** Buttons that act on a part wait until the server has said it again. */
    function waits(part: keyof typeof before, ...buttons: HTMLButtonElement[]): void {
        if (!before[part]) return;
        for (const button of buttons) { lockButton(button, true); waiting[part].add(button); }
    }
    return {
        /** Which parts on screen are from before the current settings or page load. */
        before, isNow, waits,
        /** Both parts on screen are from before a setting change: their buttons wait until the server has said them again. */
        notNow(leaving: Iterable<HTMLButtonElement>, requests: Iterable<HTMLButtonElement>): void {
            before.leaving = before.requests = true;
            waits('leaving', ...leaving);
            waits('requests', ...requests);
        },
        /** What was kept, about to be drawn, and when the server said it. */
        take(): { readonly list: LeavingList; readonly at: number } | null {
            const last = known()?.last(KEPT);
            if (!last) return null;
            before.leaving = before.requests = true;
            return { list: { ...listOf(last.value), older: true }, at: last.at };
        },
        /** Taken as the list is asked for: keeps the answer. (Without its requests it is not what the next page load opens with.) */
        keeper(): (list: LeavingList) => void {
            const keep = known()?.asks(KEPT);
            return list => { if (!list.older && !list.requestsUnavailable) keep?.(list); };
        },
        /** The user changed what it says, or was refused it. */
        forget(): void { known()?.forget(KEPT); }
    };
}
