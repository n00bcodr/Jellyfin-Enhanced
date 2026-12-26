import type { ArrRelease } from '../types';

export type ReleaseSort = 'default' | 'size' | 'age' | 'seeders' | 'score';
/** The toolbar's choices. `filter` is lower case; "default" keeps the server's order, the best match first. */
export interface ReleaseFilter { filter: string; sort: ReleaseSort; hideRejected: boolean }

/** Largest first, or smallest first for the age; a release without the number goes last. */
const RANK: Readonly<Record<Exclude<ReleaseSort, 'default'>, (release: ArrRelease) => number>> = {
    size: release => release.size ?? 0,
    age: release => -(release.ageHours ?? Infinity),
    seeders: release => release.seeders ?? -1,
    score: release => release.customFormatScore,
};
/** b - a, except that two missing ages (both -Infinity) are equal and not NaN. */
const descending = (a: number, b: number): number => (a === b ? 0 : b > a ? 1 : -1);

/** The releases to show, and how many that match the filter are hidden for being rejected. Equal ones keep their order. */
export function selectReleases(releases: readonly ArrRelease[], view: ReleaseFilter): { visible: ArrRelease[]; hiddenRejected: number } {
    const matching = releases.filter(release => release.title.toLowerCase().includes(view.filter));
    const visible = view.hideRejected ? matching.filter(release => !release.rejections.length) : matching;
    const hiddenRejected = matching.length - visible.length;
    if (view.sort === 'default') return { visible, hiddenRejected };
    const rank = RANK[view.sort];
    return { visible: [...visible].sort((a, b) => descending(rank(a), rank(b))), hiddenRejected };
}
