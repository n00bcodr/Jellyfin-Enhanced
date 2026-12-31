import { settingDescriptions } from '../setting-descriptions';

/** What the sections of one mount drew, found once. */
export interface DrawnSections {
    /** Each section with the main switch that folds it, if it has one. */
    readonly sections: ReadonlyArray<{ readonly section: HTMLElement; readonly main: HTMLInputElement | null }>;
    /** Each corner picker with its corners. */
    readonly positions: ReadonlyArray<{ readonly group: HTMLElement; readonly cells: readonly HTMLElement[] }>;
    /** Markup that is shown only while a condition holds. */
    readonly conditional: readonly HTMLElement[];
    /** Each setting's description row, by the setting's id. */
    readonly descriptions: ReadonlyMap<string, HTMLElement>;
}

/**
 * Find what a mount drew. A mount draws each section once, and afterwards the page fills, shows and hides these parts
 * but never adds or replaces one, so what is found holds until the next mount. It is asked for on every keystroke in a
 * setting: searching the page's nine thousand elements each time is what made typing lag on a phone.
 */
export function drawnSections(): DrawnSections {
    return {
        sections: Array.from(document.querySelectorAll<HTMLElement>('.jea-section'), section => ({ section, main: section.querySelector<HTMLInputElement>(':scope:not([data-jea-keep-open]) .je-main-feature input') })),
        positions: Array.from(document.querySelectorAll<HTMLElement>('.jea-pos'), group => ({ group, cells: Array.from(group.querySelectorAll<HTMLElement>('.jea-pos-cell')) })),
        conditional: Array.from(document.querySelectorAll<HTMLElement>('[data-jea-showif]')),
        descriptions: settingDescriptions(),
    };
}
