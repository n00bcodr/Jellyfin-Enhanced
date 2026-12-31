import { bridge } from '../../host-details';

export const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Focuses a More Info modal's first enabled action, else its Close button. A dialog drawn over the modal (the TV
 * layout's QR code or trailer) keeps focus; the actions bundle redraws the actions while one can be open.
 */
export function focusFirstAction(modal: HTMLElement): void {
    if (modal.querySelector('.je-phone, .je-tv-clip')) return;
    (modal.querySelector<HTMLElement>('.je-more-info-actions button:not([disabled])') ?? modal.querySelector<HTMLElement>('.modal-close'))?.focus();
}

/**
 * Where the focus goes when its control is gone: to the window, or with a remote, which needs a control, to Close. Never to an
 * action: an OK that was meant for the control before would ask for the film.
 */
export function leaveFocus(modal: HTMLElement): void {
    if (modal.querySelector('.je-phone, .je-tv-clip')) return;
    const close = bridge().core?.ui?.isTvLayout?.() ? modal.querySelector<HTMLElement>('.modal-close') : null;
    (close ?? modal).focus({ preventScroll: true });
}

/** What a control does, whatever its text: Request and Request in 4K are two. */
const kindOf = (control: HTMLElement): string => `${control.classList[0] ?? ''} ${control.dataset.request4k ?? ''}`;

/**
 * Keeps in mind which control of the window has the focus, while it or a part of it is drawn anew. What this returns gives the
 * focus back to the same one of its kind, else as `leaveFocus` does; false: none had it.
 */
export function holdFocus(modal: HTMLElement): () => boolean {
    const held = document.activeElement;
    if (!(held instanceof HTMLElement) || held === modal || !modal.contains(held)) return () => false;
    const kind = kindOf(held);
    const alike = (): HTMLElement[] => Array.from(modal.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(control => kindOf(control) === kind);
    const nth = alike().indexOf(held);
    return () => {
        if (document.activeElement === held) return true;
        const again = alike()[nth];
        if (again) again.focus({ preventScroll: true });
        else leaveFocus(modal);
        return true;
    };
}
