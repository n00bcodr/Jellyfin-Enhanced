/**
 * @file Back is not always a key: the browsers of phones and TVs, and some apps, go back one step in the history. So the
 * open settings have a step of their own there, at the address of the page behind them, as Jellyfin's dialogs do. Without
 * it that Back leaves the page, and the settings go with it. (Not on a desktop: a new step takes away what Forward goes to.)
 *
 * What lies over them, on a phone a section over the list of sections, has one more. Each is added by the press that opens it,
 * never by a Back: the Back button of Chrome and Safari passes over what a page adds by itself, and over the page with it.
 */
const MARK = 'jeSettings';
/** (A page of JE's at its own address keeps the browser's event to itself and tells it by the second name.) */
const STEPS = ['popstate', 'je:popstate'] as const;
/** What opens over something takes the focus, in the press that opens it; and a search is typed. */
const OPENS = ['focusin', 'input'] as const;

/**
 * Pages that Jellyfin leaves by itself, one step back, when nothing plays there any more, and whether that is so. The player of a
 * film is taken out of the page then; the one of music stays, empty. (Without one the music plays on another device.)
 */
const PLAYERS = [['#/video', () => !document.querySelector('.videoPlayerContainer, .youtubePlayerContainer')], ['#/queue', () => !!document.querySelector('.mediaPlayerAudio:not([src]):empty')]] as const;
const isOver = (): boolean => PLAYERS.some(([page, over]) => window.location.hash.startsWith(page) && over());

const stateNow = (): object => {
    const state: unknown = window.history.state;
    return typeof state === 'object' && state !== null ? state : {};
};
/** Which of the steps of the settings the current one is: 1 is the first, 0 is none of them. */
const depth = (): number => Number(Reflect.get(stateNow(), MARK)) || 0;
/** Go back to before the steps of the settings, and `more` steps further. */
export const leaveSteps = (more = 0): void => { if (depth() + more) window.history.go(-depth() - more); };

export interface BackStep {
    /**
     * The settings are open.
     * @param back Closes what is on top; with no step left, all of them: the next Back is the page's.
     * @param levels How many Backs there are from here to the page.
     */
    open(back: (left: number) => void, levels: () => number): void;
    /** They are closed, however that came. */
    close(): void;
}

export function createBackStep(): BackStep {
    let back: ((left: number) => void) | null = null;
    let levels = (): number => 1;
    let address = '';
    /** The step the settings were on when last looked at. */
    let at = 0;
    /** This way back is our own, and not heard of yet. */
    let returning = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const closeTop = (left: number): void => { back?.(left); };
    /** A step for each level (more are no harm). Not in the middle of a Back, nor on the step of a window of Jellyfin's. */
    const grow = (): void => {
        if (!back || returning || window.location.href !== address || depth() !== at) return;
        while (at < levels()) window.history.pushState({ ...stateNow(), [MARK]: ++at }, '', address);
    };
    /** No step once they are closed. (Those that a page opened from them has left behind it: ui-entry-points.ts.) */
    const settle = (): void => {
        clearTimeout(timer);
        if (back || returning) return;
        if (depth()) {
            returning = true;
            leaveSteps();
        } else {
            for (const step of STEPS) window.removeEventListener(step, heard);
            for (const type of OPENS) window.removeEventListener(type, grow, true);
        }
    };
    function heard(): void {
        if (returning) returning = false;
        else if (back && window.location.href === address) {
            // The film ended or was stopped: Jellyfin goes back only once, and that took a step of ours. The page is left with the settings.
            if (depth() < at && isOver()) { back = null; leaveSteps(1); return; }
            // (Two quick ones may arrive as one.)
            for (; at > depth(); at--) closeTop(at - 1);
        }
        at = depth();
        settle();
    }
    return {
        open(answer, count) {
            for (const step of STEPS) window.addEventListener(step, heard);
            for (const type of OPENS) window.addEventListener(type, grow, true);
            back = answer;
            levels = count;
            address = window.location.href;
            at = depth();
            grow();
        },
        // Not at once: the press that closed them may open a page next, and must not be taken back from it.
        close() {
            if (!back) return;
            back = null;
            clearTimeout(timer);
            timer = setTimeout(settle);
        },
    };
}
