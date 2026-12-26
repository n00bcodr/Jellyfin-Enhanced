/**
 * @file The page behind an open window of JE's is out of reach: the window is a dialog, and has the focus, the pointer
 * and the screen reader until it closes.
 */
import { focusKeeper } from './focus-keeper';

const POINTER_EVENTS = ['pointerdown', 'mousedown', 'click'] as const;

export interface PageHold {
    /** Hold the page and give the dialog the focus. */
    hold(): void;
    /** Release what this dialog held, and remove every listener. */
    release(): void;
}

/**
 * Not by `inert`, nor by `showModal()`, which does the same: setting it and taking it away each restyle every element of
 * the page (300 to 1000 ms on a phone with a full home page). A sheet over the page takes the pointer, the listeners
 * below keep the focus and reject what gets past the sheet, late additions too, and assistive tech skips what is aria-hidden.
 * @param help The dialog. It lies at z-index 999999, on its sheet.
 * @param pressed Called when the page beside the dialog is pressed.
 */
export function createPageHold(help: HTMLElement, sheetId: string, pressed?: () => void): PageHold {
    const sheet = document.createElement('div');
    sheet.id = sheetId;
    sheet.style.cssText = 'position:fixed;top:0;right:0;bottom:0;left:0;z-index:999998'; // (`inset`: not before Chrome 87)
    // An iPhone makes a click of a tap only where the element itself listens for one (guardPointer hears it at the document).
    if (pressed) sheet.addEventListener('click', () => { /* heard already */ });
    /** Body children this dialog hid from assistive tech. */
    const hiddenBackground: Element[] = [];
    /** The last control focused inside the dialog. */
    let lastFocusInside: HTMLElement | null = null;
    const isInside = (target: EventTarget | null) => target instanceof Node && help.contains(target);
    /** Restore focus after an outside press, script focus or destinationless blur. */
    const focus = focusKeeper(() => {
        if (!help.isConnected || isInside(document.activeElement)) return;
        // A control that is gone, hidden or disabled since it had the focus cannot take it again.
        if (isInside(lastFocusInside)) lastFocusInside?.focus({ preventScroll: true });
        if (!isInside(document.activeElement)) help.focus({ preventScroll: true });
    });
    /** Remember the most recent control inside the active dialog. */
    const trackFocusInside = (e: FocusEvent) => {
        if (e.target instanceof HTMLElement) lastFocusInside = e.target;
    };
    /** Reject focus into any element outside the dialog, including late additions. */
    const guardFocus = (e: FocusEvent) => {
        if (!isInside(e.target)) focus.take();
    };
    /** A blur to body need not emit focusin; wait for the browser's focus move to finish. */
    const guardBlur = (e: FocusEvent) => {
        if (!focus.taking && !isInside(e.relatedTarget)) queueMicrotask(focus.take);
    };
    /**
     * Prevent outside activation and the default pointer action that blurs to body. What a script clicks goes through, as
     * past a modal dialog of the browser: JE's keys press buttons of the page, and a download is the click on a link.
     */
    const guardPointer = (e: Event) => {
        if (isInside(e.target) || (!e.isTrusted && e.target !== sheet && e.target !== document.body)) return;
        e.preventDefault();
        e.stopPropagation();
        focus.take();
        if (e.type === 'click') pressed?.();
    };
    return {
        hold() {
            help.before(sheet);
            help.addEventListener('focusin', trackFocusInside);
            help.addEventListener('focusout', guardBlur);
            document.addEventListener('focusin', guardFocus, true);
            for (const type of POINTER_EVENTS) document.addEventListener(type, guardPointer, true);
            // The dialog itself takes focus (no ring: it is not a control) if none of its controls has it, and only then is
            // the page hidden: it held it.
            const active = document.activeElement;
            if (active instanceof HTMLElement && isInside(active)) lastFocusInside = active;
            else help.focus({ preventScroll: true });
            for (const node of Array.from(document.body.children)) {
                // (JE's messages are read while it is open.)
                if (node === help || node === sheet || node.id === 'je-messages' || node.hasAttribute('aria-hidden')) continue;
                node.setAttribute('aria-hidden', 'true');
                hiddenBackground.push(node);
            }
        },
        release() {
            sheet.remove();
            lastFocusInside = null;
            for (const node of hiddenBackground.splice(0)) node.removeAttribute('aria-hidden');
            help.removeEventListener('focusin', trackFocusInside);
            help.removeEventListener('focusout', guardBlur);
            document.removeEventListener('focusin', guardFocus, true);
            for (const type of POINTER_EVENTS) document.removeEventListener(type, guardPointer, true);
        },
    };
}
