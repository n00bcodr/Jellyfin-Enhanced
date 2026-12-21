// What the TV layout needs of a grouped menu (the Filters) beyond a list's plain Up and Down: rows of controls side by
// side, fields its on-screen keyboard opens for only on OK, and what is held in sight kept from Jellyfin's focus scroll.
// Used by menu.ts (and the fields' builders); upstream keeps this code inside discovery-menu.js.

/**
 * On a TV Jellyfin scrolls every element that takes focus into place a moment later (a focus listener of its own on
 * the window, then a timer), by where it stands among the rows: what is held over the list would have the list
 * scrolled back to its start. While the keys are on what is held in sight, the list takes no scroll to a place (a
 * row's focus is still Jellyfin's to bring into sight; the menu itself scrolls by scrollTop and scrollBy).
 */
export function holdInSight(scroller: HTMLElement, heldInSight: (target: Element | null) => boolean): void {
    if (typeof scroller.scrollTo !== 'function') return;
    const scrollTo = scroller.scrollTo.bind(scroller);
    Object.defineProperty(scroller, 'scrollTo', {
        configurable: true, writable: true,
        value: (first?: ScrollToOptions | number, y?: number): void => {
            if (heldInSight(document.activeElement)) return;
            if (typeof first === 'number') scrollTo(first, y ?? 0); else scrollTo(first);
        }
    });
}

/** Whether new fields of the menu start closed to typing: on a TV they are typed in once OK is pressed on them (unlock). */
export const fieldsStartLocked = (): boolean => document.documentElement.classList.contains('layout-tv');

/** Whether a key or a click is on one of the menu's fields still closed to typing (a TV's, until OK). */
export const isLockedField = (target: EventTarget | null): target is HTMLInputElement =>
    target instanceof HTMLInputElement && target.readOnly && target.classList.contains('jellyseerr-menu-input');

/**
 * On a TV a field is made to type in by OK on it (focus alone would bring up the TV's keyboard on the way past
 * it): read-only until then, and again once focus leaves it (not when the window loses focus, as it may to the
 * keyboard). It is focused again once editable, which is what brings up the keyboard.
 */
export function unlock(field: HTMLInputElement, focus: (field: HTMLInputElement) => void): void {
    field.blur();
    field.readOnly = false;
    const lock = (): void => {
        if (document.activeElement === field) field.addEventListener('blur', lock, { once: true });
        else field.readOnly = true;
    };
    field.addEventListener('blur', lock, { once: true });
    focus(field);
}

/**
 * OK on a field closed to typing opens it and does nothing else: it neither applies nor searches nor saves, held down
 * included (a held OK's repeats would go to the field it just opened). Whether the key was taken.
 */
export function takeFieldKey(event: KeyboardEvent, active: HTMLElement | null, tv: boolean, focus: (field: HTMLInputElement) => void): boolean {
    if (!(active instanceof HTMLInputElement) || !active.classList.contains('jellyseerr-menu-input')) return false;
    if (event.key === 'Enter' && (active.readOnly || event.repeat)) {
        event.preventDefault(); event.stopImmediatePropagation();
        if (!event.repeat) unlock(active, focus);
        return true;
    }
    // The TV's keyboard closed by its Done or Cancel leaves the field focused: read-only again, so OK reopens it.
    if (tv && (event.keyCode === 65376 || event.keyCode === 65385)) {
        active.readOnly = true;
        return true;
    }
    return false;
}

/** On a TV, the row of controls side by side (From and To, a saved filter's name and Save) an item is in. */
export const rowOf = (tv: boolean, item: Element | null | undefined): Element | null =>
    tv ? item?.closest('.jellyseerr-menu-range') ?? null : null;

/**
 * On a TV a row of controls side by side is one stop on the way up or down, entered at its start; left and right move
 * along it (in a field being typed in, from its edge). The control Left or Right moves to, when that stays in the row.
 */
export function alongRow(tv: boolean, key: string, towardsEnd: string, active: HTMLElement | null, list: readonly HTMLElement[]): HTMLElement | undefined {
    const row = rowOf(tv, active);
    if (!row || !active || (key !== 'ArrowLeft' && key !== 'ArrowRight')) return undefined;
    const forward = key === towardsEnd;
    const typing = active instanceof HTMLInputElement && !active.readOnly;
    const atEdge = !typing || (forward ? active.selectionEnd === active.value.length : active.selectionStart === 0);
    if (!atEdge) return undefined;
    const controls = list.filter(item => row.contains(item));
    return controls[controls.indexOf(active) + (forward ? 1 : -1)];
}

/** The stop after `from`, `step` one way, from the focused `active`: its row is passed whole, and a row is entered at its start. */
export function nextStop(tv: boolean, list: readonly HTMLElement[], from: number, step: number, active: Element | null): number {
    const row = rowOf(tv, active);
    let to = from + step;
    while (row && rowOf(tv, list[to]) === row) to += step;
    const there = rowOf(tv, list[(to + list.length) % list.length]);
    return there ? list.findIndex(item => there.contains(item)) : to;
}
