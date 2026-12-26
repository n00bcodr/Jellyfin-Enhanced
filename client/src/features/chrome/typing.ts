/** Parts of a page in which a letter goes to the entry that starts with it, as in the lists and menus of Jellyfin's React pages. */
const TAKES_LETTERS = '[role="combobox"], [role="listbox"], [role="menu"], [role="menubar"], [role="tree"], [role="textbox"], [role="searchbox"]';

/** Whether letters belong to the focused element: a field, a dropdown or menu (they pick an entry) or editable text. */
export function isTyping(focused: Element | null = document.activeElement): boolean {
    return ['INPUT', 'TEXTAREA', 'SELECT'].includes(focused?.tagName ?? '') || (focused instanceof HTMLElement && focused.isContentEditable)
        || !!focused?.closest(TAKES_LETTERS);
}
