/** A Jellyfin item id as 32 lower-case hex digits, or null when the text is not one. */
export function normalizeItemId(id: string | null | undefined): string | null {
    const clean = String(id ?? '').replace(/-/g, '').toLowerCase();
    return /^[0-9a-f]{32}$/.test(clean) ? clean : null;
}

/**
 * The page an address shows as far as an arr action is concerned: its route and the item id, without the rest of the
 * query (a dialog's own history step may add to it or correct it) and without the fragment a page keeps its state in.
 * Two addresses with different keys are different pages or items.
 */
export function routeKey(href: string): string {
    const text = String(href || '');
    const at = text.indexOf('#');
    const head = at < 0 ? text.split('?')[0] ?? '' : text.slice(0, at);
    const tail = at < 0 ? text.slice(head.length) : text.slice(at + 1).split('#')[0] ?? '';
    const mark = tail.indexOf('?');
    const id = mark < 0 ? null : new URLSearchParams(tail.slice(mark + 1)).get('id');
    return `${head}#${mark < 0 ? tail : tail.slice(0, mark)}?id=${(id ?? '').replace(/-/g, '').toLowerCase()}`;
}
