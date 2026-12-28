import { readItems } from './model';
import type { CatchRuntime, Item } from './types';

export type Season = Item & { IndexNumber: number };
/** The numbered seasons of a show, and whether it has specials that are not all watched: they are marked with the whole show, but not offered. */
export interface Seasons { numbered: Season[]; specials: boolean }
/** How many episodes of it are not watched. */
export const unwatchedIn = (season: Item): number => season.UserData?.UnplayedItemCount ?? season.ChildCount ?? 0;
/** How long the counts of a show's seasons can be shown without asking again. */
const KEEP_MS = 5 * 60_000;

/** The seasons of the shows on the stage, asked for before somebody says which ones were watched. */
export function createSeasons(S: Pick<CatchRuntime, 'jf' | 'userId'>) {
    const asked = new Map<string, { at: number; answer: Promise<Seasons>; now?: Seasons }>();
    return {
        /** `now` is there once the answer is. */
        of(item: Item): { answer: Promise<Seasons>; now?: Seasons } {
            const known = asked.get(item.Id);
            if (known && performance.now() - known.at < KEEP_MS) return known;
            const entry: { at: number; answer: Promise<Seasons>; now?: Seasons } = { at: performance.now(), answer: S.jf(`/Shows/${item.Id}/Seasons?userId=${S.userId()}&Fields=ChildCount`).then(readItems).then(all => entry.now = {
                numbered: all.flatMap(one => one.IndexNumber !== undefined && one.IndexNumber > 0 ? [{ ...one, IndexNumber: one.IndexNumber }] : []).sort((a, b) => a.IndexNumber - b.IndexNumber),
                specials: all.some(one => one.IndexNumber === 0 && unwatchedIn(one) > 0)
            }) };
            asked.set(item.Id, entry);
            // Whoever asks next asks the server again.
            entry.answer.catch(() => { if (asked.get(item.Id) === entry) asked.delete(item.Id); });
            return entry;
        },
        forget(item?: Item): void { if (item) asked.delete(item.Id); else asked.clear(); }
    };
}
