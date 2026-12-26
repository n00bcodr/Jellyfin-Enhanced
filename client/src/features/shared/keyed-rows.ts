/** A row of a list: `key` is everything the row shows, so equal keys are the same row. */
export interface KeyedRow {
    readonly key: string;
    make(): HTMLElement;
    /** Bring up to date what may differ under the same key (an age, a progress bar). */
    touch?(row: HTMLElement): void;
}
/** The rows a list shows, by key: what {@link drawRows} returned last. */
export type DrawnRows = ReadonlyMap<string, HTMLElement>;

/**
 * Makes `parent` show `rows` and nothing else. A row it already shows keeps its element, so its image, focus,
 * selection and open menus stay, and a list that did not change is not touched.
 * @param drawn What the last call for this list returned.
 */
export function drawRows(parent: HTMLElement, rows: Iterable<KeyedRow>, drawn: DrawnRows = new Map()): DrawnRows {
    const now = new Map<string, HTMLElement>();
    for (const row of rows) {
        let key = row.key;
        while (now.has(key)) key += '+';
        const kept = drawn.get(key);
        if (kept) row.touch?.(kept);
        now.set(key, kept ?? row.make());
    }
    const wanted = new Set<ChildNode>(now.values());
    for (const child of [...parent.childNodes]) if (!wanted.has(child)) child.remove();
    let next = parent.firstChild;
    for (const row of wanted) {
        if (row === next) next = next.nextSibling;
        else parent.insertBefore(row, next);
    }
    return now;
}

/** Sets an element's text only when it differs, so an unchanged row costs no layout. */
export function setText(element: Element | null, text: string): void {
    if (element && element.textContent !== text) element.textContent = text;
}
