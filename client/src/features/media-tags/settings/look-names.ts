/** What the rules of the tag looks are said with: the names of the user's libraries and genres. `failed` hears when one could not be read. */

type GetJson = (path: string, query: Record<string, string | number | boolean>) => Promise<unknown>;

/** A field of an untrusted API object. */
export const field = (value: unknown, key: string): unknown => value !== null && typeof value === 'object' ? Reflect.get(value, key) : undefined;
/** The Items array of a Jellyfin list response (untrusted). */
export const itemsOf = (response: unknown): unknown[] => { const items = field(response, 'Items'); return Array.isArray(items) ? items : []; };

/** The user's libraries (id → name); none when the request fails. */
export async function libraryNames(getJson: GetJson, userId: string, normalizeId: (id: string) => string, failed?: () => void): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    try {
        for (const view of itemsOf(await getJson('UserViews', { userId }))) {
            const id = normalizeId(String(field(view, 'Id') || ''));
            if (id) names.set(id, String(field(view, 'Name') || id));
        }
    } catch (err) {
        console.warn('🪼 Jellyfin Enhanced: could not load libraries for tag look rules', err);
        failed?.();
    }
    return names;
}

/** The names of the genres; none when the request fails: the form then offers a text box. */
export async function genreNames(getJson: GetJson, userId: string, failed?: () => void): Promise<string[]> {
    const names = new Set<string>();
    try {
        for (const genre of itemsOf(await getJson('Genres', { userId, SortBy: 'SortName', SortOrder: 'Ascending', Recursive: true, EnableImages: false, EnableTotalRecordCount: false }))) {
            const name = field(genre, 'Name');
            if (name) names.add(String(name));
        }
    } catch (err) {
        console.warn('🪼 Jellyfin Enhanced: could not load genres for tag look rules', err);
        failed?.();
    }
    return [...names];
}

type Control = HTMLSelectElement | HTMLInputElement;
/**
 * The names a rule's value is chosen from arrived while its form was open: `next` is the control with them (what was
 * chosen in it), `control` the one in the form. An open list takes them in and keeps the focus; a text box becomes the
 * list, unless somebody is typing in it.
 * @returns The control that is in the form now.
 */
export function withNames(control: Control, next: Control): Control {
    if (control instanceof HTMLSelectElement) {
        const { value } = next;
        control.replaceChildren(...next.childNodes);
        control.value = value;
        return control;
    }
    if (next instanceof HTMLInputElement || control === document.activeElement) return control;
    control.replaceWith(next);
    return next;
}
