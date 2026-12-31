import { queryElements } from '../shared/dom';
import { isTextEntryType } from './panel-refresh';

export const isEditableKeyboardTarget = (target: EventTarget | null): boolean => target instanceof HTMLElement
    && isTextEntryType(target.tagName, target instanceof HTMLInputElement ? target.type : '', target.isContentEditable);

/** A list or a colour: what it opens stays open after the pointer or the key was let go. */
const isPicker = (target: EventTarget | null): boolean => target instanceof HTMLSelectElement || (target instanceof HTMLInputElement && target.type === 'color');
const opensPicker = ({ key, altKey }: KeyboardEvent): boolean => ['Enter', ' ', 'F4'].includes(key) || (altKey && ['ArrowDown', 'ArrowUp'].includes(key));

/**
 * Whether somebody is in the middle of something in the panel: a control, a new key, or a dialog of the panel. All other
 * windows lie behind it, whenever they come.
 * @param search The search box: what is typed there is there again in a panel built anew.
 * @param keysCanBeSet Without the saved keys a key only has the focus, and waits for nothing.
 */
export function watchUse(panel: HTMLElement, search: () => EventTarget | null, keysCanBeSet: boolean): { inUse(): boolean; watch(): void; stop(): void } {
    /** The control that is held with the pointer, has its list or colours open, or has text in it that is not taken yet. */
    let held: EventTarget | null = null;
    const staysOpen = (target: EventTarget | null) => isEditableKeyboardTarget(target) || isPicker(target);
    const hold = (e: Event) => { if (e.target !== search() && (e.type === 'pointerdown' || staysOpen(e.target))) held = e.target; };
    // (A colour picker that is a window of the system takes the focus from the page, and its control keeps it there.)
    const letGo = (e: Event) => { if (e.target === held && !(e.type === 'focusout' && document.activeElement === held)) held = null; };
    const pressed = (e: Event) => {
        if (!(e instanceof KeyboardEvent) || !isPicker(e.target)) return;
        // The same key may open a list or close it, and a browser may keep the keys of an open one to itself. So one that was
        // closed without a choice counts as open until it is left: that only lets newer settings wait a little longer.
        if (e.key === 'Escape') held = null;
        else if (opensPicker(e)) held = e.target;
    };
    const pointerGone = () => { if (!staysOpen(held)) held = null; };
    for (const type of ['pointerdown', 'input']) panel.addEventListener(type, hold, true);
    for (const type of ['change', 'focusout']) panel.addEventListener(type, letGo, true);
    panel.addEventListener('keydown', pressed, true);
    return {
        inUse: () => (held instanceof Node && panel.contains(held)) || (keysCanBeSet && !!document.activeElement?.matches('.shortcut-key'))
            || queryElements(panel, '[aria-modal="true"]').some(dialog => dialog.getClientRects().length > 0),
        /** While the panel is on the screen. */
        watch() { for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, pointerGone, true); },
        stop() { for (const type of ['pointerup', 'pointercancel']) document.removeEventListener(type, pointerGone, true); },
    };
}
