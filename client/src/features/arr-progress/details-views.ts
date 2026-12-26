import { libraryId } from './ids';

const PAGE_ID = 'itemDetailPage';

/** The details page shown now, or null. */
export const visiblePage = (): HTMLElement | null => document.querySelector<HTMLElement>(`#${PAGE_ID}:not(.hide)`);

/**
 * The item each details view was made for. jellyfin-web makes a new view element for every address it loads and restores
 * it only for that address, and announces it with that address's own params (viewbeforeshow, viewshow). The address
 * changes first, so for a moment the view on screen is still the outgoing item's: a read for the new item then is not
 * this view's.
 */
export function createViewItems() {
    const items = new WeakMap<Element, string>();
    return {
        /** Records the item of a view from jellyfin-web's own announcement of it. */
        bind(event: Event): void {
            const view = event.target;
            if (!(view instanceof Element) || view.id !== PAGE_ID || !(event instanceof CustomEvent)) return;
            const id = libraryId((event.detail as { params?: { id?: unknown } } | null)?.params?.id);
            if (id) items.set(view, id);
        },
        /** Records the item of a view shown before anyone listened: the first one read for its address. */
        assume(view: Element, id: string): void { if (!items.has(view)) items.set(view, id); },
        /** Whether a view may show an item: it was made for it, or nothing is known of it yet. */
        madeFor(view: Element, id: string): boolean { return (items.get(view) ?? id) === id; },
    };
}
