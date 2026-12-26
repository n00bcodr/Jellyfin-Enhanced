import { pressOnce } from '../../core/ui/held-key';

type Control = HTMLButtonElement | HTMLInputElement;

/**
 * Whether a control is switched off by `setIdle`. A button's own click listener asks this first: browsers before Chromium
 * 89 (TVs of 2022) call the listeners of the pressed element in the order they were added, so it can come before `swallow`.
 */
export const isIdle = (control: Control): boolean => control.getAttribute('aria-disabled') === 'true';

function swallow(event: Event): void {
    if (!isIdle(event.currentTarget as Control)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
}

/**
 * Switches a control off while it works, or for good once its work is done, and on again. A press on it does nothing
 * meanwhile, and it says so to a screen reader, but it keeps the focus: one that is `disabled` loses it, and a remote
 * then starts again at the top of the page. `disabled` is for a control that cannot be used from the start.
 * The key that pressed it, held too long, does not press it again when it works again: that would send a message twice.
 */
export function setIdle(control: Control, off: boolean): void {
    // A switch does not turn, whatever comes first. The same listener is added only once.
    control.addEventListener('click', swallow, true);
    if (off) {
        control.setAttribute('aria-disabled', 'true');
        pressOnce();
    } else control.removeAttribute('aria-disabled');
}
