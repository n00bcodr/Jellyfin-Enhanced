import { readItems } from './model';
import type { CatchRuntime, Item } from './types';

export type Season = Item & { IndexNumber: number };
/** How long the counts of a show's seasons can be shown without asking again. */
const KEEP_MS = 5 * 60_000;

/** The seasons of the shows on the stage, asked for before somebody says which ones were watched. */
export function createSeasons(S: Pick<CatchRuntime, 'jf' | 'userId'>) {
    const asked = new Map<string, { at: number; answer: Promise<Season[]>; now?: Season[] }>();
    return {
        /** `now` is there once the answer is. */
        of(item: Item): { answer: Promise<Season[]>; now?: Season[] } {
            const known = asked.get(item.Id);
            if (known && performance.now() - known.at < KEEP_MS) return known;
            const entry: { at: number; answer: Promise<Season[]>; now?: Season[] } = { at: performance.now(), answer: S.jf(`/Shows/${item.Id}/Seasons?userId=${S.userId()}&Fields=ChildCount`).then(value => entry.now = readItems(value)
                .flatMap(one => one.IndexNumber !== undefined && one.IndexNumber > 0 ? [{ ...one, IndexNumber: one.IndexNumber }] : [])
                .sort((a, b) => a.IndexNumber - b.IndexNumber)) };
            asked.set(item.Id, entry);
            // Whoever asks next asks the server again.
            entry.answer.catch(() => { if (asked.get(item.Id) === entry) asked.delete(item.Id); });
            return entry;
        },
        forget(item?: Item): void { if (item) asked.delete(item.Id); else asked.clear(); }
    };
}
