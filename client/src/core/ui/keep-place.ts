/** Keeps the viewer's scroll position and focus over a redraw of Jellyfin's page. */

/** Jellyfin's and JE's dialogs, sheets and menus. */
export const DIALOGS = '.dialogContainer .dialog, .dialog.opened, [role="dialog"], [aria-modal="true"], .actionSheet, #jellyfin-enhanced-panel';

/** Viewer actions that mean they moved the page themselves: their scroll position and focus are theirs to keep. */
const MOVES = ['wheel', 'touchmove', 'keydown', 'mousedown'];
/**
 * Actions that may move only their focus: a tap (which sends no mousedown first), and pointer hover and movement
 * (jellyfin-web focuses what the pointer is over in the TV layout, any TV browser with a pointer).
 */
const FOCUS_ONLY = ['pointerdown', 'touchstart', 'pointermove', 'mousemove', 'pointerover', 'mouseover'];
const FOCUSABLE = 'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
const ROW = '[data-id], [data-index]';

/** What a control is, to find its like again: tag, Jellyfin's action and first class. */
const roleOf = (element: Element): string =>
    JSON.stringify([element.tagName, element.getAttribute('data-action'), element.classList[0] ?? '']);

const alike = (root: Element, tag: string, role: string): HTMLElement[] =>
    [...root.querySelectorAll<HTMLElement>(tag)].filter(element => roleOf(element) === role);

/** The control `element` is in a row or card of, with the containers of that row up to the view. */
function rowOf(view: HTMLElement, element: Element): { readonly row: HTMLElement; readonly containers: readonly Element[] } | null {
    const row = element.closest<HTMLElement>(ROW);
    if (!row || !view.contains(row)) return null;
    const containers: Element[] = [];
    for (let node = row.parentElement; node && node !== view; node = node.parentElement) containers.push(node);
    return { row, containers };
}

/**
 * Remembers a focused control, and finds it in the page as it is later: the node itself while it stays; else the
 * control of the same role inside the row or card it belongs to; else, outside any row, the one at the same place.
 *
 * A row or card is found by its item id: cardBuilder's data-index is the card's position, which a card added before it
 * moves (a new season). The position only picks among cards of the same id, or finds one with no id.
 */
function rememberControl(view: HTMLElement, control: HTMLElement): () => HTMLElement | null {
    const tag = control.tagName;
    const role = roleOf(control);
    const place = alike(view, tag, role).indexOf(control);
    const held = rowOf(view, control);
    const id = held?.row.getAttribute('data-id') ?? null;
    const index = held?.row.getAttribute('data-index') ?? null;

    function findRow(containers: readonly Element[]): HTMLElement | null {
        const rows = [...view.querySelectorAll<HTMLElement>(ROW)].filter(row => id !== null
            ? row.getAttribute('data-id') === id
            : !row.hasAttribute('data-id') && row.getAttribute('data-index') === index);
        // The same row in the same list: the nearest of its old containers Jellyfin kept.
        const kept = containers.find(node => node.isConnected && view.contains(node));
        const inList = kept ? rows.filter(row => kept.contains(row)) : rows;
        return inList.find(row => row.getAttribute('data-index') === index) ?? inList[0] ?? null;
    }

    return () => {
        if (control.isConnected && view.contains(control)) return control;
        if (!held) return alike(view, tag, role)[place] ?? null;
        const row = findRow(held.containers);
        if (!row || held.row === control) return row;
        return alike(row, tag, role)[0] ?? (row.matches(FOCUSABLE) ? row : row.querySelector<HTMLElement>(FOCUSABLE));
    };
}

/**
 * Remembers where the viewer is on the page now.
 * @param signal Ends the watch for what the viewer does meanwhile.
 * @returns Puts the scroll position and focus back, unless the viewer moved them meanwhile.
 */
export function keepPlace(view: HTMLElement, signal: AbortSignal): () => void {
    const scroller = document.scrollingElement ?? document.documentElement;
    const top = scroller.scrollTop;
    const focused = document.activeElement;
    const control = focused instanceof HTMLElement && focused !== document.body && view.contains(focused) ? rememberControl(view, focused) : null;
    let moved = false;
    let acted = false;
    const options = { capture: true, passive: true, signal };
    for (const type of MOVES) window.addEventListener(type, () => { moved = acted = true; }, options);
    for (const type of FOCUS_ONLY) window.addEventListener(type, () => { acted = true; }, options);
    return () => {
        if (!moved && scroller.scrollTop !== top) scroller.scrollTop = top;
        const target = control?.();
        const active = document.activeElement;
        if (!target || target === active) return;
        // Focus lost with the node Jellyfin replaced (or moved by Jellyfin, not the viewer) goes back to its control.
        const lost = !active || active === document.body;
        if (lost || (!acted && !active.closest(DIALOGS))) target.focus({ preventScroll: true });
    };
}
