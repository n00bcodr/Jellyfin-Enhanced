/** How long a menu stays unseen after its use: its closing animation. */
const CLOSING_MS = 400;
const OWN = 'data-je-unseen', THEIRS = 'data-je-seen';
const unseen = (...which: string[]): string => `${which.join(', ')} { opacity:0 !important; transition:none !important; }`;
const ANY_NEW = unseen(`.dialogContainer:not([${THEIRS}])`, `.dialogBackdrop:not([${THEIRS}])`, `.dialogContainer:not([${THEIRS}]) .actionSheet`), ONLY_OWN = unseen(`[${OWN}]`, `[${OWN}] .actionSheet`);

/**
 * For using a menu of jellyfin-web without showing it. All dialogs are unseen only until the awaited one is there, and
 * then that one alone: a dialog that is open already, or that somebody opens in the same moment, is seen.
 */
export function createUnseenMenus() {
    const style = document.createElement('style'), marked = new Set<Element>();
    const show = (): void => { for (const element of marked) { element.removeAttribute(OWN); element.removeAttribute(THEIRS); } marked.clear(); };
    const mark = (container: Element | null, name: string): void => {
        // jellyfin-web puts the dark layer behind a dialog right before it. A dialog without one may follow another dialog.
        const before = container?.previousElementSibling, layer = before?.matches('.dialogBackdrop') ? before : null;
        for (const element of [container, layer]) {
            if (!element) continue;
            element.setAttribute(name, '');
            marked.add(element);
        }
    };
    return {
        /** Before the press that opens a menu. */
        awaitNext(): void {
            for (const open of document.querySelectorAll(`.dialogContainer:not([${OWN}])`)) mark(open, THEIRS);
            style.textContent = ANY_NEW;
            if (!style.isConnected) document.head.appendChild(style);
        },
        /** The awaited menu, or null when it did not come. */
        found<T extends Element | null>(container: T): T {
            mark(container, OWN);
            style.textContent = ONLY_OWN;
            return container;
        },
        /** One that came while the awaited one is still to come. */
        theirs(container: Element): void { mark(container, THEIRS); },
        /** The menu that came is somebody else's. */
        show,
        /** The menu has been used. A plain timer, not a lifetime one: a menu that did not close must not stay unseen. */
        done(): void { window.setTimeout(() => { style.remove(); show(); }, CLOSING_MS); },
    };
}
