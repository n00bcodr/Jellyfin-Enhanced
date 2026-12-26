import { clampPages } from './domain';
import type { FeedKind, FeedPage } from './types';

/** Where a feed is: the last page shown of `total`. */
export interface FeedCursor { page: number; hasMore: boolean; total: number }
export interface TypedPage { readonly kind: FeedKind; readonly data: FeedPage }
export const newCursor = (): FeedCursor => ({ page: 1, hasMore: true, total: Infinity });
/**
 * Puts a feed's cursor after its first page. A page that failed leaves it at 0 with more to come, so the scroll engine's
 * first fill fetches page 1 again with backoff (and then a retry button) rather than ending the feed.
 */
export function startCursor(cursor: FeedCursor, page: FeedPage): void {
    if (page.failed) { cursor.page = 0; cursor.hasMore = true; return; }
    cursor.total = clampPages(page.totalPages);
    cursor.hasMore = 1 < cursor.total;
}

/**
 * A list that can open with a first page from before and is corrected when Seerr answers (ManagedFetchOptions.onFresh).
 * A correction that comes before the list is drawn waits for that.
 */
export function createOpening<T>(correct: (answer: T) => void): { corrected(answer: T): void; drawn(): void } {
    const waiting: T[] = [];
    let isDrawn = false;
    return {
        corrected(answer) { if (isDrawn) correct(answer); else waiting.push(answer); },
        drawn() { isDrawn = true; waiting.splice(0).forEach(correct); }
    };
}
