import type { ArrSearchHost } from '../host';

const CONTROLS = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex="0"]';

/** The controls Tab moves between, in order. Where nothing is laid out (a test's DOM), every one counts as shown. */
function focusables(root: HTMLElement): HTMLElement[] {
    const laidOut = document.body.getClientRects().length > 0;
    return [...root.querySelectorAll<HTMLElement>(CONTROLS)]
        .filter(control => !control.closest('[hidden]') && (!laidOut || control.getClientRects().length > 0));
}

/**
 * Rest the focus in the dialog. On the TV layout that is its first control: jellyfin-web moves a remote's focus by
 * position, and from the whole dialog no control lies in any direction. (Not a text field: that opens the TV's
 * keyboard.) Elsewhere it is the dialog itself, so a phone keyboard stays shut.
 */
export function focusHome(JE: ArrSearchHost, dialog: HTMLElement, body: HTMLElement): void {
    const first = JE.core.ui?.isTvLayout?.() ? [...focusables(body), ...focusables(dialog)].find(control => !control.matches('[type="search"]')) : undefined;
    (first ?? dialog).focus();
}

/** Tab and Shift+Tab stay inside the dialog. */
export function wrapTab(event: KeyboardEvent, dialog: HTMLElement): void {
    const controls = focusables(dialog);
    const first = controls[0];
    const last = controls[controls.length - 1];
    const active = document.activeElement;
    const outside = !dialog.contains(active);
    const target = !first || !last ? dialog
        : event.shiftKey ? (active === first || active === dialog || outside ? last : null)
            : active === last || outside ? first : null;
    if (!target) return;
    event.preventDefault();
    target.focus();
}
