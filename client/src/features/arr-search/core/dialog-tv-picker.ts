import { pressOnce } from '../../../core/ui/held-key';
import type { ArrSearchHost } from '../host';
import { el } from './dom';

const EVENTS = ['mousedown', 'click', 'keydown'] as const;

export interface TvPicker { isOpen(): boolean; close(): void; dispose(): void }

/** A TV shell can send a key event that is not a KeyboardEvent, so the key is read defensively. */
function isEnter(event: Event): boolean {
    return 'key' in event && event.key === 'Enter';
}

/**
 * On the TV layout a select in the dialog opens a list of buttons below it. Jellyfin's own list closes through
 * history.back(), which would close the dialog with it.
 */
export function createTvPicker(JE: ArrSearchHost, dialog: HTMLElement): TvPicker {
    let open: { list: HTMLElement; select: HTMLSelectElement } | null = null;

    function close(): void {
        const closing = open;
        open = null;
        if (!closing) return;
        closing.list.remove();
        pressOnce();
        closing.select.focus();
    }
    function show(select: HTMLSelectElement): void {
        close();
        const list = el('div', 'je-as-tv-picker');
        list.setAttribute('role', 'listbox');
        for (const { value, text } of select.options) {
            const choice = el('button', 'je-as-tv-picker-option focusable', text);
            choice.type = 'button';
            choice.setAttribute('role', 'option');
            choice.setAttribute('aria-selected', String(value === select.value));
            choice.addEventListener('click', () => {
                select.value = value;
                select.dispatchEvent(new Event('change', { bubbles: true }));
                close();
            });
            list.append(choice);
        }
        open = { list, select };
        select.after(list);
        pressOnce(); // The key that opened the list must not choose from it.
        (list.querySelector<HTMLElement>('[aria-selected="true"]') ?? list.querySelector<HTMLElement>('button'))?.focus();
    }
    function intercept(event: Event): void {
        if (!JE.core.ui?.isTvLayout?.()) return;
        const select = event.target instanceof Element ? event.target.closest('select') : null;
        if (!select || (event.type === 'keydown' && !isEnter(event))) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        // The click that follows the mousedown opens the list.
        if (event.type !== 'mousedown') show(select);
    }
    for (const type of EVENTS) dialog.addEventListener(type, intercept, true);
    return {
        isOpen: () => open !== null,
        close,
        dispose() { for (const type of EVENTS) dialog.removeEventListener(type, intercept, true); },
    };
}
