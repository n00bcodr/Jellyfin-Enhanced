import type { DispatchResult } from '../types';

/** `JE.arrSearch`: the item menu's Sonarr/Radarr rows and what they do, for tests and other callers. */
export interface ArrSearchFacade {
    /** Add the rows to the item menu on screen, for the item whose menu button was pressed last. */
    inject(): Promise<void>;
    /** The rows' data-ids. */
    ROWS: Readonly<{ search: string; interactive: string; manage: string }>;
    runAutoSearch(itemId: string): Promise<DispatchResult | null>;
    /** Load the dialogs if they are not there yet, then open one. Resolves to whether it opened. */
    openInteractive(itemId: string, opener?: HTMLElement | null): Promise<boolean>;
    openManage(itemId: string, opener?: HTMLElement | null): Promise<boolean>;
}
