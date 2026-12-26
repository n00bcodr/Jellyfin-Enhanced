import type { Shortcut } from './host';

/** Theme constants resolved when the panel opens (themer values may be absent). */
export interface PanelTheme {
    panelBgColor: string | undefined;
    headerFooterBg: string | undefined;
    detailsBackground: string | undefined;
    primaryAccentColor: string | undefined;
    toggleAccentColor: string | undefined;
    kbdBackground: string | undefined;
    presetBoxBackground: string | undefined;
    githubButtonBg: string;
    releaseNotesBg: string | undefined;
    checkUpdatesBorder: string;
    releaseNotesTextColor: string | undefined;
    logoUrl: string | undefined;
}

/** A control a section lets the settings search find by name. */
export interface SearchHit { label: string; path: string; run(): void }
export interface SearchProvider {
    pane: string;
    search(query: string): SearchHit[] | null | undefined;
    /** Letters stand in the search from `begin` to `end`: what is looked through stays the same, until something in a section changes. */
    begin?(): void;
    end?(): void;
}

/**
 * The one dialog contract every section relies on (built by ui-panel.ts).
 * Sections written for partial mounts (tests, admin pages) call the optional
 * members through `?.` exactly as the legacy modules did.
 */
export interface PanelContext extends PanelTheme {
    help: HTMLElement;
    pluginShortcuts: Shortcut[];
    resetAutoCloseTimer(): void;
    /** Register a teardown that runs when the panel is taken down for good. A closed panel is kept for a while, to be shown again as it is. */
    onClose(fn: () => void): void;
    /** Runs each time the panel leaves the screen, while it is still there. */
    onHide?(fn: () => void): void;
    /** Runs each time a kept panel is on the screen again: what it cannot have been told meanwhile is looked up here. */
    onShowAgain?(fn: () => void): void;
    /** Something the section shows could not be loaded: the panel is not kept, so the next opening asks for it again. */
    incomplete?(): void;
    /** Runs once in each opening, as soon as somebody goes for this section (points at it, presses it, has it open): what only it shows is asked for here. */
    whenWanted?(pane: string, fn: () => void): void;
    /** Save the settings in a moment nobody waits for: with the next change, or as the panel leaves the screen. */
    saveLater?(): void;
    /** Close the panel through its full teardown. */
    closePanel(): void;
    registerSearch(provider: SearchProvider): () => void;
    /** Show a pane by its data-pane slug; false when no such pane exists. */
    openPane(slug: string): boolean;
    /** Search again for the text in the settings search, after a section arrived late. */
    refreshSearch(): void;
    /** The Media Tags section is a placeholder until somebody goes for it (media-tags-section.ts). */
    mediaTagsPending: boolean;
    /** The Media Tags section is shown: build it if it is still a placeholder. */
    mediaTagsShown?(): void;
}
