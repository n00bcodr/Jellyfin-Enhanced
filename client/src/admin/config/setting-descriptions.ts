/**
 * Each setting's description row on the page, by the setting's id. A pass over many settings reads the page once with
 * this: looking each row up on its own searches the whole document every time.
 */
export function settingDescriptions(): Map<string, HTMLElement> {
    const rows = new Map<string, HTMLElement>();
    document.querySelectorAll<HTMLElement>('.je-setting-description[data-desc-for]').forEach(row => {
        const id = row.dataset.descFor;
        if (id && !rows.has(id)) rows.set(id, row);
    });
    return rows;
}
