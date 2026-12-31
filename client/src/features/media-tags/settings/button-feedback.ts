import { focusElement, setDisabled } from '../../shared/dom';

/** Button → the timer that gives it its own label back. */
const timers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

/** Show a passing label ("Copied") for a moment; pressed again meanwhile, for a moment from then. */
export function flashLabel(button: HTMLElement, passing: string, own: string): void {
    clearTimeout(timers.get(button));
    button.textContent = passing;
    timers.set(button, setTimeout(() => { button.textContent = own; }, 1500));
}

/** Keep a button from being pressed again while what it started runs. */
export async function whileDisabled(button: HTMLElement, work: () => Promise<void>): Promise<void> {
    const hadFocus = document.activeElement === button;
    setDisabled(button, true);
    try {
        await work();
    } finally {
        setDisabled(button, false);
        // Disabling took the focus away; it goes back unless the user or the next step moved it.
        if (hadFocus && button.isConnected && document.activeElement === document.body) focusElement(button);
    }
}
