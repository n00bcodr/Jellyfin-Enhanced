// The titles of a feed that are shown, asked for again after a change of the settings.
import { clampPages, pageRange, resultKey, throwIfAborted, unseenResults } from './domain';
import { newCursor, type FeedCursor } from './first-page';
import type { FeedPage, SeerrResult } from './types';

/** How many pages of a feed are asked for again; what was read beyond them comes back as it is scrolled to. */
const MAX_REREAD = 8;

/**
 * The pages shown of a feed, as they read now; its cursor is put after them. `read` gives a failed page instead of
 * failing: the pages up to the first of those count, and the list is read on from there.
 */
export async function rereadPages(cursor: FeedCursor, read: (page: number) => Promise<FeedPage>, signal: AbortSignal): Promise<SeerrResult[]> {
    const answers = await Promise.all(pageRange(1, Math.min(MAX_REREAD, Math.max(1, cursor.page)), cursor.total).map(read));
    throwIfAborted(signal);
    const failed = answers.findIndex(answer => answer.failed);
    const pages = failed < 0 ? answers : answers.slice(0, failed);
    Object.assign(cursor, newCursor(), { page: pages.length });
    const last = pages[pages.length - 1];
    if (last) cursor.total = clampPages(last.totalPages);
    cursor.hasMore = cursor.page < cursor.total;
    return pages.flatMap(page => page.results);
}

/** What there is now in the order it is shown in: a title still there keeps its place, and one that is new follows at the end. */
export function inShownOrder(shown: ReadonlyMap<string, SeerrResult>, results: readonly SeerrResult[]): SeerrResult[] {
    const now = new Map(results.map(item => [resultKey(item), item]));
    return [...[...shown.keys()].flatMap(key => now.get(key) ?? []), ...unseenResults(results, shown)];
}
