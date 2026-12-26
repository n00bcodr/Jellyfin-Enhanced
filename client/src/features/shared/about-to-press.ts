/** How long the pointer or the focus rests on something before it counts as on the way to press it. */
const REST_MS = { pointer: 60, focus: 200 };

/**
 * Calls `ask` when somebody is about to press `row`: the pointer or the focus rests on it, or it is being pressed. What the
 * press needs can be asked for then. Crossing it on the way to another row does not count, and neither does a menu that opens
 * under a pointer nobody moves: browsers say "enter" for that, too. `ask` can be called several times.
 */
export function aboutToPress(row: HTMLElement, ask: () => void): void {
    let resting: number | undefined;
    /** Where the pointer was when the row came under it, until it moves. */
    let still: string | null = null;
    const at = (event: PointerEvent): string => `${event.clientX},${event.clientY}`;
    const rest = (ms: number): void => { window.clearTimeout(resting); resting = window.setTimeout(ask, ms); };
    const leave = (): void => { window.clearTimeout(resting); still = null; };
    row.addEventListener('pointerenter', event => { still = at(event); });
    row.addEventListener('pointermove', event => {
        // The movement that brought the pointer here can also be its last one.
        if (still === null || (still === at(event) && !event.movementX && !event.movementY)) return;
        still = null;
        rest(REST_MS.pointer);
    });
    row.addEventListener('focus', () => { rest(REST_MS.focus); });
    row.addEventListener('pointerdown', () => { leave(); ask(); });
    row.addEventListener('pointerleave', leave);
    row.addEventListener('blur', leave);
}
