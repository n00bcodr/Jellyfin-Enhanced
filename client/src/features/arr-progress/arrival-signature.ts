import type { Signature } from './arrival-types';
import type { ItemKind, ItemRead } from './types';

/** A season or series page: its arrivals are episodes, not versions of its own file. */
export const isList = (kind: ItemKind | null): boolean => kind === 'season' || kind === 'series';

/** What a read says is available: a movie or episode in so many versions, a season or series with so many ready episodes. */
export function signatureOf(read: ItemRead): Signature {
    const at = Date.now();
    if (isList(read.kind)) return { ready: false, count: read.readyEpisodes, versions: null, set: null, at };
    const versions = read.ready ? read.versions : null;
    return { ready: read.ready, count: null, versions, set: versions === null ? null : read.fp, at };
}

const exceeds = (now: number | null, before: number | null): boolean => now !== null && before !== null && now > before;

/** Whether `now` names another set of as many versions (a same-path replacement, or a removal and an arrival). */
const otherSet = (now: Signature, before: Signature): boolean => now.versions !== null && now.versions === before.versions
    && now.set !== null && before.set !== null && now.set !== before.set;

/** Whether `now` has more of the title: it arrived, more episodes did, or Jellyfin added a version. */
export const hasMore = (now: Signature, before: Signature): boolean =>
    (now.ready && !before.ready) || exceeds(now.count, before.count) || exceeds(now.versions, before.versions);

/** Whether `now` is something a page drawn with `before` doesn't show yet. */
export const differs = (now: Signature, before: Signature): boolean => hasMore(now, before) || otherSet(now, before);

export const isSame = (a: Signature, b: Signature): boolean =>
    a.ready === b.ready && a.count === b.count && a.versions === b.versions && !otherSet(a, b);

const larger = (a: number | null, b: number | null): number | null => a === null ? b : b === null ? a : Math.max(a, b);

/** The most of the title of two signatures. */
export function highest(a: Signature, b: Signature): Signature {
    const { set, at } = (b.versions ?? -1) >= (a.versions ?? -1) ? b : a;
    return { ready: a.ready || b.ready, count: larger(a.count, b.count), versions: larger(a.versions, b.versions), set, at };
}
