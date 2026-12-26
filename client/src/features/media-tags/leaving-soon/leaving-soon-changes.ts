import type { LeavingItem, LeavingRequest } from './leaving-soon-list';

// What an administrator has just changed on the Leaving soon page, over a list that does not say it yet.

/** A title that is kept (it leaves the list), or leaves on another day. */
export type Moved = Readonly<{ id: string; kept: true } | { id: string; kept: false; deleteAt: number | null }>;
/** A request that was approved or denied, as its card says it, and where that card stood. */
export type Decided = Readonly<{ row: LeavingRequest; place: number }>;

/** An item whose day was changed. A film that goes with several files stands at the last one's day, and it is the first one's that changed. */
function onDay(item: LeavingItem, day: number | null): LeavingItem {
    if (item.movesFrom == null) return { ...item, deleteAt: day };
    return { ...item, movesFrom: day, deleteAt: day === null || item.deleteAt == null ? day : Math.max(day, item.deleteAt) };
}

/** What is leaving with those changes made, soonest first like the server's list. */
export function withMoved(items: readonly LeavingItem[], changes: readonly Moved[]): readonly LeavingItem[] {
    let now = items;
    for (const change of changes) {
        now = change.kept ? now.filter(item => item.id !== change.id)
            : now.map(item => item.id === change.id ? onDay(item, change.deleteAt) : item)
                .sort((a, b) => (a.deleteAt ?? Infinity) - (b.deleteAt ?? Infinity) || 0);
    }
    return now;
}

/** The requests with those decisions made. One the list has dropped stays where it was: the next one's buttons do not slide under the pointer. */
export function withDecided(requests: readonly LeavingRequest[], decisions: readonly Decided[]): LeavingRequest[] {
    const rows = requests.map(row => decisions.find(made => made.row.id === row.id)?.row ?? row);
    for (const { row, place } of [...decisions].sort((a, b) => a.place - b.place)) if (!rows.includes(row)) rows.splice(place, 0, row);
    return rows;
}
