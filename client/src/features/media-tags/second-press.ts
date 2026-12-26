// One press counts once: what it changes or opens is not pressed by its second half.

/** Within this time a press is the second one of a double press. */
const DOUBLE_MS = 500;
/** About the size of a button: a second tap this near is meant for what the first one was on. */
const NEAR_PX = 40;
/** What presses the control that has the focus: OK or Enter, the space bar, and a controller as jellyfin-web names it. */
const KEYS: ReadonlySet<string> = new Set(['Enter', ' ', 'GamepadA']);
/** The same button in the Xbox app, which jellyfin-web knows by its number. */
const XBOX_A = 195;

/** Longer than any system waits for the second click of a double click. */
const LONGEST_DOUBLE_MS = 1000;

const near = (a: { x: number; y: number }, b: { x: number; y: number }): boolean => Math.abs(a.x - b.x) < NEAR_PX && Math.abs(a.y - b.y) < NEAR_PX;
const drop = (event: Event): void => { event.preventDefault(); event.stopImmediatePropagation(); };

/** The keys press nothing in `root` while `soon` says so, nor does one that presses again and again while it is held down. */
function holdKeys(root: HTMLElement, soon: () => boolean): void {
    let dropped = '';
    root.addEventListener('keydown', event => {
        const { key, repeat, target } = event;
        dropped = '';
        if (!(KEYS.has(key) || event.keyCode === XBOX_A) || (key === ' ' && target instanceof Element && target.matches('input, textarea, select'))) return;
        if (!soon() && !(repeat && key !== ' ')) return;
        dropped = key;
        drop(event);
    }, true);
    // The space bar and a controller press when they are let go.
    root.addEventListener('keyup', event => { if (event.key === dropped) drop(event); }, true);
}

/**
 * A press that changes what lies under the finger, or where the focus is, counts once: the second click of a double click, a
 * second tap or press of OK, and what a key held down repeats, would reach the title that took the place.
 */
export function secondPresses() {
    let last: { x: number; y: number } | null = null, changed: { x: number; y: number; at: number } | null = null;
    const soon = (): boolean => changed !== null && Date.now() - changed.at < DOUBLE_MS;
    return {
        /** The press that is being answered moved things. */
        moved(): void { changed = last && { ...last, at: Date.now() }; },
        guard(root: HTMLElement): void {
            holdKeys(root, soon);
            root.addEventListener('click', event => {
                const { clientX: x, clientY: y, detail } = event;
                // (A click made by a key has no place and a detail of 0: the key was judged above.)
                const here = changed && detail > 0 && near(changed, { x, y });
                if (here && (detail > 1 || soon())) { drop(event); return; }
                last = { x, y };
                changed = null;
            }, true);
        },
    };
}

/** The second half of a press with a pointer `at` this place presses nothing on the whole page; a press elsewhere counts. */
function dropSecondHalf(at: { x: number; y: number }): void {
    const pressed = Date.now();
    const onClick = (event: MouseEvent): void => {
        if (event.detail > 0 && near(at, { x: event.clientX, y: event.clientY }) && (event.detail > 1 || Date.now() - pressed < DOUBLE_MS)) drop(event);
    };
    window.addEventListener('click', onClick, true);
    setTimeout(() => { window.removeEventListener('click', onClick, true); }, LONGEST_DOUBLE_MS);
}

/**
 * A window that opens over the page with the focus on its first answer. The press that opened it, held down or doubled, gives no
 * answer. Returns what to call as it closes: when a pointer closes it, the rest of that press does not reach what lay under it.
 */
export function guardWindow(root: HTMLElement): () => void {
    const opened = Date.now(), soon = (): boolean => Date.now() - opened < DOUBLE_MS;
    /** The click that is being answered: until everything that listens to it has had it, also on the window's own edge. */
    let click: MouseEvent | null = null;
    holdKeys(root, soon);
    root.addEventListener('click', event => {
        if (event.detail > 0 && soon()) { drop(event); return; }
        click = event;
        setTimeout(() => { if (click === event) click = null; });
    }, true);
    return () => { if (click && click.detail > 0) dropSecondHalf({ x: click.clientX, y: click.clientY }); };
}
