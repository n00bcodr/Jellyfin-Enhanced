import type { ArrivalPage, Signature } from './arrival-types';

/** How many items and folders are remembered. */
const KEPT = 50;

/** Sets an entry as the most recent one, dropping the oldest past the limit. */
function setRecent<V>(map: Map<string, V>, key: string, value: V): void {
    map.delete(key);
    map.set(key, value);
    const oldest = map.size > KEPT ? map.keys().next().value : undefined;
    if (oldest !== undefined) map.delete(oldest);
}

/** What a details view was last drawn with. */
interface Drawn { readonly id: string; readonly base: Signature | null; readonly reloadedAt: number; readonly removed: number }

/** What stays known of details pages after the viewer leaves them, for when they come back. */
export function createArrivalMemory() {
    /**
     * The key and parent each item's page read last: a page shown again after its item was deleted (the viewer was
     * elsewhere meanwhile) still finds its successor.
     */
    const keys = new Map<string, { readonly key: string; readonly parent: string | null }>();
    /**
     * Jellyfin restores a view it showed before as it was drawn, without reading its item again (Back from an episode
     * to its season): that view's first read is compared with this, not taken as what it shows.
     */
    let drawn = new WeakMap<HTMLElement, Drawn>();
    /**
     * Folder id -> a running number of the last time Jellyfin removed something from it: a season or series view drawn
     * before that still shows the row (an episode a renamed upgrade replaced), even with as many episodes ready.
     */
    const removals = new Map<string, number>();
    let removalCount = 0;

    return {
        keyOf: (id: string) => keys.get(id) ?? null,
        rememberKey({ id, key, parent }: ArrivalPage): void { if (key) setRecent(keys, id, { key, parent }); },
        noteRemoval(folder: string): void { setRecent(removals, folder, ++removalCount); },
        /** Records what a page is drawn with now, with the last removal from its item it shows. */
        drew({ view, id, base, reloadedAt }: ArrivalPage): void {
            drawn.set(view, { id, base, reloadedAt, removed: removals.get(id) ?? 0 });
        },
        /** What a view was drawn with before for the same item, and whether a row of it was removed since. */
        lastDrawn(view: HTMLElement, id: string): { readonly base: Signature | null; readonly reloadedAt: number; readonly removedSince: boolean } | null {
            const last = drawn.get(view);
            return last?.id === id ? { base: last.base, reloadedAt: last.reloadedAt, removedSince: (removals.get(id) ?? 0) > last.removed } : null;
        },
        clear(): void {
            keys.clear();
            removals.clear();
            drawn = new WeakMap();
        },
    };
}
