/**
 * @file The Back of a phone, and of some TVs and apps, is no key: it goes back one step in the browser's history. So each of JE's
 * smaller windows has a step of its own there, at the address of the page behind it, as Jellyfin's dialogs do. Without it that
 * Back leaves the page, and the window goes with it. (Not on a desktop: a new step takes away what Forward goes to.)
 *
 * A step comes with the press that opens its window, never with a Back: the Back button of Chrome and Safari passes over what a
 * page adds by itself, and over the page with it. It names every window that is open on it, so a Back closes those that the step it
 * lands on does not name.
 *
 * What is known of a step is written on the step itself and never remembered: nobody tells when a page is opened, so only the
 * current step can say what it is. A window that is closed in another way gives its step back at once, and only while that is the
 * current one. A step that stays behind is taken over by the next window or skipped on the way back from another page, and else
 * costs one Back that does nothing. (The one thing remembered is that a way back of JE's own is under way. If that is ever wrong,
 * a player page without a film stays for a second.)
 *
 * (The settings and the Seerr windows have steps of their own. What they and Jellyfin keep in a step stays in the ones added here.)
 */
import type { UiHost } from '../../host/ui-host';
import { isOver } from './player-over';

const MARK = 'jeWindows';
const SETTINGS = 'jellyfin-enhanced-panel';
/** No way back that has begun takes this long. */
const SURELY_BACK_MS = 1000;

interface OpenWindow { readonly id: string; readonly address: string; readonly dialogs: number; close(): void; placed: boolean }
interface Mark {
    /** The windows open on this step, the last one on top. */
    readonly ids: readonly unknown[];
    /** How many steps of windows lie on each other here, this one included. None: it is the page's, or somebody took the mark along. */
    readonly steps: number;
    /** A way back over it has begun. */
    readonly leaving?: boolean;
    /** The page under a window: the browser would scroll it to where it was when the window opened, and is told not to. */
    readonly still?: boolean;
    /** What lay beside the mark when it was made. */
    readonly beside?: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isMark = (value: unknown): value is Mark => isRecord(value) && Array.isArray(value.ids);
const stateNow = (): Record<string, unknown> => { const state: unknown = history.state; return isRecord(state) ? state : {}; };
/** What others keep in the current step, and its address. */
const beside = (): string => JSON.stringify([location.href, { ...stateNow(), [MARK]: undefined }]);
function markNow(): Mark {
    const mark = stateNow()[MARK], known = isMark(mark);
    return known && mark.beside === beside() ? mark : { ids: known ? mark.ids : [], steps: 0 };
}
/** Marks the current step, or a new one on top of it. */
function write(mark: Mark, how: 'pushState' | 'replaceState' = 'replaceState'): void {
    const { [MARK]: before, ...others } = stateNow();
    history[how](mark.ids.length || mark.still ? { ...others, [MARK]: { ...mark, beside: beside() } } : others, '', location.href);
}
/** How many of Jellyfin's own dialogs are open on the current step. */
const dialogsNow = (): number => { const { usr } = stateNow(); return isRecord(usr) && Array.isArray(usr.dialogs) ? usr.dialogs.length : 0; };
/** The settings are closed and on their way back over their own steps. */
const settingsLeave = (): boolean => !!stateNow().jeSettings && !document.getElementById(SETTINGS);

/**
 * Gives a window that has just opened its step.
 * @param close Closes the window: Back was pressed.
 * @returns To be called when the window is closed, however that came; with `true` when what closed it may open a page or another
 * window, now or later: a way back at the same moment would take that away again, so the step stays.
 */
export type WindowStep = (element: HTMLElement, close: () => void) => (goesOn?: unknown) => void;

export function createWindowSteps(host: Pick<UiHost, 'onHistoryStep'>): { windowStep: WindowStep; onWindowStep(): boolean } {
    const open: OpenWindow[] = [];
    let count = 0, ours = false;
    const isOpen = (id: unknown): boolean => open.some(one => one.id === id);

    /** How many steps, from the current one down, belong to windows that are closed. */
    function left(): number {
        const { ids, steps } = markNow();
        let closed = 0;
        while (closed < steps && !isOpen(ids[ids.length - 1 - closed])) closed++;
        return closed;
    }
    /** While somebody is on the way back this waits: what is added now would be taken instead. */
    function place(): void {
        for (const one of open) {
            const mark = markNow(), { ids, steps } = mark;
            if (one.placed || mark.leaving || settingsLeave() || one.address !== location.href || dialogsNow() > one.dialogs) continue;
            one.placed = true;
            if (left()) { write({ ids: [...ids.slice(0, -1), one.id], steps }); continue; }
            const still = mark.still || history.scrollRestoration === 'auto';
            if (still) { write({ ...mark, still }); history.scrollRestoration = 'manual'; }
            write({ ids: [...ids, one.id], steps: steps + 1 }, 'pushState');
            if (still) history.scrollRestoration = 'auto'; // (The new step has taken it along.)
        }
    }
    const leavePlayer = (): void => { if (isOver()) history.back(); };
    /** (Not on a player page without a film: Jellyfin goes back from that by itself, and Safari makes one of two at once.) */
    function giveBack(): void {
        const steps = left(), mark = markNow();
        if (!steps || mark.leaving || settingsLeave() || isOver()) return;
        ours = true;
        write({ ...mark, leaving: true });
        history.go(-steps);
    }
    /** The page is the browser's to scroll again, once it has done so for this step: some do it after they have told of the step. */
    function letScroll(): void {
        history.scrollRestoration = 'auto';
        const mark = markNow();
        if (mark.still) write({ ...mark, still: false });
    }
    /** (On JE's own pages it is told of a step twice: the second time changes nothing.) */
    function heard(event: Event): void {
        // Told after the step itself: it came from another page. (Else a menu was closed here, by a press that may open a page.)
        if (event.type.endsWith('hashchange')) { giveBack(); return; }
        const mark = markNow(), gone = open.filter(({ id, placed }) => placed && !mark.ids.includes(id)).reverse(), theirs = !ours;
        ours = false;
        if (mark.leaving) write({ ...mark, leaving: false }); // (Another page came in between.)
        if (mark.still) setTimeout(letScroll);
        for (const one of gone) one.close();
        if (!(gone.length || mark.still) || !isOver()) { place(); return; }
        // Jellyfin's one Back for a film that has ended took the step of a window, open or not, and was meant for what is under it.
        if (theirs) leavePlayer();
        // JE's own took it: Jellyfin's is still to come. (Safari makes one of two at once, and then nobody goes further.)
        else setTimeout(leavePlayer, SURELY_BACK_MS);
    }
    host.onHistoryStep(heard);

    return {
        windowStep(element, close) {
            // (What lies in the settings has a step of theirs.)
            if (!/\blayout-(?:tv|mobile)\b/.test(document.documentElement.className) || element.closest(`#${SETTINGS}`)) return () => {};
            const own: OpenWindow = {
                id: `${Date.now()}:${++count}`, address: location.href, close, placed: false,
                // A menu it was opened from closes a moment later, with a step back of its own.
                dialogs: Math.max(0, dialogsNow() - (document.querySelector('.actionSheet') ? 1 : 0)),
            };
            open.push(own);
            place();
            return goesOn => {
                const at = open.indexOf(own);
                if (at < 0) return;
                open.splice(at, 1);
                // In a task of its own: whoever closes one window to open the next leaves it this step.
                if (goesOn !== true) setTimeout(giveBack);
            };
        },
        /** Whether Back closes a window now: one of this page, not one that still stands there from another. */
        onWindowStep: () => markNow().ids.some(isOpen),
    };
}
