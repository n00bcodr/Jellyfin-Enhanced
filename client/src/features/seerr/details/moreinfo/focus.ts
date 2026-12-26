/**
 * Focuses a More Info modal's first enabled action, else its Close button. A dialog drawn over the modal (the TV
 * layout's QR code or trailer) keeps focus; the actions bundle redraws the actions while one can be open.
 */
export function focusFirstAction(modal: HTMLElement): void {
    if (modal.querySelector('.je-phone, .je-tv-clip')) return;
    (modal.querySelector<HTMLElement>('.je-more-info-actions button:not([disabled])') ?? modal.querySelector<HTMLElement>('.modal-close'))?.focus();
}
