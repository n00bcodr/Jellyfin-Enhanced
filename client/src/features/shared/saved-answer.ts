import type { SaveOptions } from '../../host/context';

interface WholeAnswer { headers: { get(name: string): string | null }; json(): Promise<unknown> }
const isWhole = (answer: unknown): answer is WholeAnswer => !!answer && typeof answer === 'object' && 'headers' in answer && 'json' in answer && typeof answer.json === 'function';

/**
 * What a save was answered, with the stamp it carried (docs/rewrite/live.md). ApiClient hands out the whole answer when no
 * `dataType` is asked for.
 */
export async function readSaved(answer: unknown): Promise<{ body: unknown; stamp: string | null }> {
    return isWhole(answer) ? { body: await answer.json(), stamp: answer.headers.get('X-JE-Live') } : { body: answer, stamp: null };
}

/** For `JE.saveUserSettings` with a document that is written whole. */
export interface SaveOnStored extends SaveOptions {
    /** The stamp of what it was made from: the server refuses it (409) when something was saved since. */
    madeFrom?: string | null;
}
/** How often a save is made anew because somebody else's went through in between. */
const CONFLICT_LIMIT = 4;
/**
 * Saves a document that is written whole: `save` puts this page's change on what is stored and says in `X-JE-Live` which stamp
 * that had (docs/rewrite/live.md). When another tab or device saved in between, the server refuses it (409) and it is made anew at
 * once, on what is stored by then. `refused`: how often that was. A document that changes on and on is left to whoever asked.
 */
export async function saveOnStored<T>(save: (refused: number) => Promise<T>): Promise<T> {
    for (let refused = 0; ; refused++) {
        try { return await save(refused); }
        catch (error) { if (Object(error).status !== 409 || refused === CONFLICT_LIMIT) throw error; }
    }
}
export const sameList = <T>(a: readonly T[], b: readonly T[]): boolean => a.length === b.length && a.every((entry, index) => entry === b[index]);
/** The stored list with what was added and removed here: `now` was made from `before`. */
export function withChanges<T>(stored: readonly T[], before: readonly T[], now: readonly T[]): T[] {
    return sameList(before, now) ? [...stored] : [...now.filter(entry => stored.includes(entry) || !before.includes(entry)), ...stored.filter(entry => !before.includes(entry) && !now.includes(entry))];
}
/**
 * What somebody chose here, as what it does to what is stored: another tab or device can have chosen since, and only what was
 * changed here may be put over that. `saved` once the server has it.
 */
export interface Choice<Stored, Made extends Stored = Stored> { on(stored: Stored): Made; saved: boolean }
/** `earlier`: chosen here before and not stored, still on its way or refused. This goes on top, until the server has that one. */
export const choice = <Stored, Made extends Stored>(earlier: Choice<Stored, Made> | null, change: (stored: Stored) => Made): Choice<Stored, Made> =>
    ({ saved: false, on: stored => change(earlier && !earlier.saved ? earlier.on(stored) : stored) });
