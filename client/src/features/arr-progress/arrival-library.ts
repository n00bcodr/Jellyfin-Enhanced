import type { JellyfinClient } from './host';
import { norm } from './ids';

/** What a LibraryChanged message says that matters to an open details page (normalised ids). */
export interface LibraryChange {
    /** Every item and folder it names. */
    readonly ids: ReadonlySet<string>;
    /** Folders something was removed from (and that were not removed themselves). */
    readonly removedFrom: ReadonlySet<string>;
}

const FIELDS = ['ItemsAdded', 'ItemsUpdated', 'ItemsRemoved', 'FoldersAddedTo', 'FoldersRemovedFrom'] as const;

function readChange(data: unknown): LibraryChange | null {
    if (typeof data !== 'object' || data === null) return null;
    const fields = data as Readonly<Partial<Record<(typeof FIELDS)[number], unknown>>>;
    const listed = (field: (typeof FIELDS)[number]): string[] => {
        const ids: unknown = fields[field];
        return Array.isArray(ids) ? ids.map(norm).filter(id => id !== '') : [];
    };
    const removed = new Set(listed('ItemsRemoved'));
    return { ids: new Set(FIELDS.flatMap(listed)), removedFrom: new Set(listed('FoldersRemovedFrom').filter(id => !removed.has(id))) };
}

/** Jellyfin's own LibraryChanged message (its API client's `subscribe`), one subscription per API client. */
export function createLibraryWatch(client: () => JellyfinClient | undefined, changed: (change: LibraryChange) => void) {
    let subscription: { readonly client: JellyfinClient; readonly off: unknown } | null = null;

    function end(): void {
        const ending = subscription;
        subscription = null;
        if (typeof ending?.off !== 'function') return;
        try { ending.off(); } catch { /* the client is gone */ }
    }

    return {
        end,
        start(): void {
            const now = client();
            if (!now?.subscribe || subscription?.client === now) return;
            end();
            let off: unknown = null;
            try {
                off = now.subscribe(['LibraryChanged'], message => {
                    const change = readChange(message?.Data);
                    if (change) changed(change);
                });
            } catch (error) { console.warn('🪼 Jellyfin Enhanced [arr progress]: no library messages; rev alone is followed:', error); }
            subscription = { client: now, off };
        },
    };
}
