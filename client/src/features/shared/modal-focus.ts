import { pressOnce } from '../../core/ui/held-key';
import { isTvBackKey } from '../../core/ui/tv-back';
import type { WindowStep } from '../../core/ui/window-step';

export interface FocusUi { isTvLayout?(): boolean; swallowTvBack?(): void; windowStep?: WindowStep }
interface FocusHost { core?: { ui?: FocusUi | undefined } | undefined }

const CONTROLS = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex="0"]';
const OPEN = '[data-je-window]';

/** What Tab moves between, in order. Where nothing is laid out (a test's page), every control counts as shown. */
function controlsOf(root: HTMLElement): HTMLElement[] {
    const laidOut = document.body.getClientRects().length > 0;
    return [...root.querySelectorAll<HTMLElement>(CONTROLS)].filter(control => control.tabIndex >= 0 && (!laidOut || control.getClientRects().length > 0));
}

/**
 * Puts the focus into a window that has it no longer or not yet. Jellyfin moves a remote's focus by position, and from
 * the whole window no control lies in any direction, so there it is the first control. Elsewhere the window itself has
 * it, which keeps the keyboard of a phone shut. The press that brought the focus here, held too long, presses nothing in it.
 */
export function focusWindow(JE: FocusHost, dialog: HTMLElement): void {
    const active = document.activeElement, first = JE.core?.ui?.isTvLayout?.() ? controlsOf(dialog)[0] : undefined;
    if (active !== dialog && dialog.contains(active) || active === dialog && !first) return;
    pressOnce();
    (first ?? dialog).focus({ preventScroll: true });
}

/**
 * Makes a window drawn over the page a dialog for people without a mouse. Its heading names it, the focus goes into it
 * and stays there, and Escape or a remote's Back closes it and nothing behind it, as a phone's Back does (window-step.ts).
 * Going back in the browser of a desktop closes it with the page it stands on. Call this once the window is in the page; call
 * what it returns when the window closes: the focus goes back to where it was. (With `true` when what closes it may open a page.)
 * @param opener What to give the focus back to when the control that had it was drawn anew meanwhile.
 */
export function holdFocus(JE: FocusHost, dialog: HTMLElement, close: () => void, opener?: () => HTMLElement | null): (goesOn?: unknown) => void {
    const before = document.activeElement, ui = JE.core?.ui, address = window.location.href;
    const heading = dialog.querySelector('h1, h2, h3');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('data-je-window', '');
    // JE's keyboard shortcuts leave the keys pressed in here alone.
    dialog.setAttribute('data-je-own-keys', '');
    if (heading && !dialog.hasAttribute('aria-label')) {
        heading.id ||= `je-window-title-${Math.random().toString(36).slice(2)}`;
        dialog.setAttribute('aria-labelledby', heading.id);
    }
    // Jellyfin's remote navigation stays inside a focuscontainer.
    dialog.classList.add('focuscontainer');
    dialog.tabIndex = -1;
    dialog.style.outline = 'none';

    const onKey = (event: KeyboardEvent) => {
        if ([...document.querySelectorAll(OPEN)].pop() !== dialog) return;
        if (isTvBackKey(event)) {
            // An open list of suggestions takes the first one.
            if (document.activeElement?.matches('[role="combobox"][aria-expanded="true"]')) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            close();
            ui?.swallowTvBack?.();
            return;
        }
        if (event.key !== 'Tab') return;
        const controls = controlsOf(dialog), first = controls[0] ?? dialog, last = controls[controls.length - 1] ?? dialog;
        const active = document.activeElement, outside = !dialog.contains(active);
        const target = event.shiftKey ? (active === first || active === dialog || outside ? last : null) : active === last || outside ? first : null;
        if (!target) return;
        event.preventDefault();
        target.focus();
    };
    const onLeave = () => { if (window.location.href !== address) close(); };
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('popstate', onLeave);
    const leaveStep = ui?.windowStep?.(dialog, close);
    focusWindow(JE, dialog);

    return goesOn => {
        document.removeEventListener('keydown', onKey, true);
        window.removeEventListener('popstate', onLeave);
        leaveStep?.(goesOn);
        dialog.removeAttribute('data-je-window');
        const active = document.activeElement;
        if (active && active !== document.body && !dialog.contains(active)) return;
        const back = before instanceof HTMLElement && before !== document.body && before.isConnected ? before : opener?.();
        if (!back) return;
        pressOnce();
        back.focus({ preventScroll: true });
    };
}
