/**
 * So often in so short a time nobody loses the focus by hand: then the other side insists on it, too. An arrow key of a
 * remote held at the edge of a window loses it some thirty times a second, each heard twice, and that stays below it.
 */
const TIMES = 100, WITHIN_MS = 1000;

/**
 * For a window that takes the focus back when it loses it: `take` calls `takeBack`, and gives way to anybody else who
 * insists on the focus. Jellyfin's menus and dialogs do while they close, and each answers at once: two that never give
 * way call each other without end, and the page stands still.
 *
 * So nothing is answered while the focus is being taken back. The other side has it then and gives it up as it closes,
 * which is heard as any loss. One that answers later, in a task of its own, gets the focus after some rounds.
 */
export function focusKeeper(takeBack: () => void): { readonly taking: boolean; take(): void } {
    let taking = false, since = -Infinity, times = 0;
    return {
        get taking() { return taking; },
        take() {
            if (taking) return;
            const now = performance.now();
            if (now - since > WITHIN_MS) { since = now; times = 0; }
            if (++times > TIMES) return;
            taking = true;
            try { takeBack(); } finally { taking = false; }
        }
    };
}
