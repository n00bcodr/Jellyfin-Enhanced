import type { MoreInfoModalElement, MoreInfoRegistry, SeerrDetailsBridge } from '../../host-details';
import { pressOnce } from '../../../../core/ui/held-key';
import { isTvBackKey } from '../../../../core/ui/tv-back';
import { focusFirstAction } from './focus';

/**
 * The one dialog that can be drawn over the More Info modal on the TV layout: a QR code or the trailer player. It owns
 * every key and the way back: Back, a page change, or the modal closing.
 */
export interface ChildDialog {
    /** Closes it and focuses `focus`, by default what opened it. `null` leaves focus where it is. */
    dismiss(focus?: HTMLElement | null): void;
}
export interface ChildDialogOptions {
    modal: MoreInfoModalElement;
    /** The dialog's own element; it gets the dialog role. */
    panel: HTMLElement;
    /** What opened it, which gets the focus back. */
    opener: HTMLElement;
    /** Every key except Back. The modal and the page never see one while the dialog is open. */
    onKey(event: KeyboardEvent): void;
    onDismiss?(): void;
}

let activeChild: ChildDialog | null = null;

/** Closes the open child dialog, if any. `null` leaves focus where it is (the modal is closing or being replaced). */
export function dismissChildDialog(focus?: HTMLElement | null): boolean {
    if (!activeChild) return false;
    activeChild.dismiss(focus);
    return true;
}

/** Only one at a time, over the live modal, on the TV layout, with no request dialog on top. */
export function canOpenChildDialog(JE: SeerrDetailsBridge, internal: MoreInfoRegistry, modal: MoreInfoModalElement): boolean {
    return !activeChild && internal.state.currentModal === modal && !modal._isClosing && JE.core?.ui?.isTvLayout?.() === true
        && !document.body.classList.contains('jellyseerr-modal-is-open');
}

/** Draws `panel` over the modal in place of its content. Check canOpenChildDialog first; the caller sets the first focus. */
export function openChildDialog(JE: SeerrDetailsBridge, { modal, panel, opener, onKey, onDismiss }: ChildDialogOptions): ChildDialog {
    const overlay = modal.querySelector<HTMLElement>('.modal-overlay');
    const display = overlay?.style.display ?? '';
    const owner: ChildDialog = {
        dismiss(focus: HTMLElement | null = opener) {
            if (activeChild !== owner) return;
            activeChild = null;
            window.removeEventListener('keydown', handleKey, true);
            window.removeEventListener('pagehide', leave);
            window.removeEventListener('hashchange', leave);
            onDismiss?.();
            panel.remove();
            if (overlay) overlay.style.display = display;
            if (focus) pressOnce();
            if (focus?.isConnected) focus.focus({ preventScroll: focus === opener });
            else if (focus) focusFirstAction(modal);
        },
    };
    const leave = (): void => owner.dismiss(null);
    // Capture on window, before the modal's and the page's own key handling.
    const handleKey = (event: KeyboardEvent): void => {
        event.stopImmediatePropagation();
        if (!isTvBackKey(event)) {
            onKey(event);
            return;
        }
        event.preventDefault();
        JE.core?.ui?.swallowTvBack?.();
        owner.dismiss();
    };
    activeChild = owner;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    if (overlay) overlay.style.display = 'none';
    modal.appendChild(panel);
    window.addEventListener('keydown', handleKey, true);
    window.addEventListener('pagehide', leave);
    window.addEventListener('hashchange', leave);
    return owner;
}

/** A remote's OK, a keyboard's Enter or Space; some TV shells send only the key code. */
export function isActivateKey(event: KeyboardEvent): boolean {
    return event.key === 'Enter' || event.key === ' ' || event.keyCode === 13;
}
