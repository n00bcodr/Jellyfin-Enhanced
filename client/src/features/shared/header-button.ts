/** What a feature with a button in JE's header tray needs of it (chrome/header-actions.ts). */
export interface HeaderButtons { headerActions?: { find?(id: string): HTMLElement | null } }

/**
 * Something of JE's in the header by its id, also while the page has no header: the tray waits off the page while the
 * player is open and comes back with all that was in it, so what is renamed or switched off meanwhile is looked for there too.
 */
export const headerButton = (JE: HeaderButtons, id: string): HTMLElement | null =>
    document.getElementById(id) ?? JE.headerActions?.find?.(id) ?? null;
