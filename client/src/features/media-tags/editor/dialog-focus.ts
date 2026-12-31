import { pressOnce } from '../../../core/ui/held-key';
import { isTvBackKey } from '../../../core/ui/tv-back';
import { focusKeeper } from '../../shared/focus-keeper';
import type { FocusUi } from '../../shared/modal-focus';

/** Escape and a remote's Back close the window; the page behind it hears nothing of that press. */
export function closeOnBack(event: KeyboardEvent, close: () => void, ui?: FocusUi): void {
    if (!isTvBackKey(event)) return;
    event.preventDefault();
    event.stopPropagation();
    close();
    ui?.swallowTvBack?.();
}

/**
 * Keep the keyboard focus inside a modal dialog: Tab goes round its controls, a remote's arrows stay in it, and focus the page
 * behind takes comes back: on a TV to a control, for from the whole dialog no arrow reaches one. The key that opened the
 * dialog, held too long, presses nothing in it.
 * @param backdrop - The mounted element that holds the dialog.
 * @param dialog - The dialog itself; focusable (tabindex="-1").
 * @param focusables - Its controls in Tab order, read at each Tab.
 * @param close - Closes the dialog: a phone's Back does (window-step.ts).
 * @returns Lets the focus go; call it when the dialog closes.
 */
export function holdFocus(backdrop: HTMLElement, dialog: HTMLElement, focusables: () => readonly HTMLElement[], ui: FocusUi | undefined, close: () => void): () => void {
    // Jellyfin's remote navigation stays inside a focuscontainer.
    dialog.classList.add('focuscontainer');
    pressOnce();
    const focus = focusKeeper(() => { ((ui?.isTvLayout?.() ? focusables()[0] : null) ?? dialog).focus({ preventScroll: true }); });
    const onFocusIn = (e: FocusEvent): void => {
        // Jellyfin's closing action sheet hands focus back to its button: keep it here.
        if (backdrop.isConnected && !(e.target instanceof Node && backdrop.contains(e.target))) focus.take();
    };
    const onKeydown = (e: KeyboardEvent): void => {
        if (e.key !== 'Tab') return;
        const list = focusables();
        if (!list.length) return;
        e.stopPropagation();
        const focused = document.activeElement;
        const at = focused instanceof HTMLElement ? list.indexOf(focused) : -1;
        const outside = !dialog.contains(focused);
        if (e.shiftKey ? at > 0 : at !== list.length - 1 && !outside) return;
        e.preventDefault();
        list[e.shiftKey ? list.length - 1 : 0]?.focus();
    };
    const leaveStep = ui?.windowStep?.(dialog, close);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('keydown', onKeydown, true);
    return () => {
        leaveStep?.();
        document.removeEventListener('focusin', onFocusIn, true);
        document.removeEventListener('keydown', onKeydown, true);
    };
}
