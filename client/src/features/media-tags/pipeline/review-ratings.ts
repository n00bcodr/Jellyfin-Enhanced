import { isRecord, type JsonRecord, text } from './dto';
import { logPrefix, type PipelineState } from './state';

/**
 * The review rating averages that come with tag entries, for the user review chips.
 * @param s - The pipeline's shared mutable state (state.ts).
 */
export function createReviewRatings(s: PipelineState) {
    /**
     * Take the averages of an answer. None (chips off) means the user review tags ask /reviews/ratings
     * themselves. An answer whose request started before the one behind the current averages is older data
     * and is ignored; the start time also tells the review tags whether they can reflect a review the
     * viewer just edited (see getReviewRatingsRequestedAt).
     * @param answer - `reviewRevision` names the averages; `reviewRatings` holds them, unless they are the ones already here.
     * @param requestedAt - performance.now() when its request started.
     */
    function applyReviewRatings(answer: JsonRecord, requestedAt: number): void {
        const revision = text(answer.reviewRevision);
        // It names averages it does not carry, and another answer has replaced those here meanwhile: the next one brings them.
        const missing = revision !== null && revision !== s.reviewRevision && !isRecord(answer.reviewRatings);
        if (requestedAt < s.reviewRatingsRequestedAt || missing) return;
        s.reviewRatingsRequestedAt = requestedAt;
        const previous = s.reviewRatings;
        const unchanged = revision !== null && revision === s.reviewRevision && previous !== null;
        if (!unchanged) {
            const averages = isRecord(answer.reviewRatings) ? Object.entries(answer.reviewRatings) : [];
            s.reviewRatings = revision === null ? null : new Map(averages.flatMap(([key, value]): Array<[string, number]> =>
                (isRecord(value) && typeof value.average === 'number' && Number.isFinite(value.average) ? [[key, value.average]] : [])));
            s.reviewRevision = revision;
        }
        notifyReviewRatingsChanged(previous, s.reviewRatings);
    }

    /**
     * Tell the review tags newer averages were accepted and which of them
     * changed, so chips already on cards are updated in place. Called
     * even when none changed: the newer averages can still supersede values the
     * review tags looked up on their own (they decide; usually nothing to do).
     */
    function notifyReviewRatingsChanged(previous: Map<string, number>|null, next: Map<string, number>|null) {
        if (s.reviewRatingsListeners.size === 0 || (!previous && !next)) return;
        let changed: Set<string> | null = null; // null = every key (one side unavailable)
        if (previous && next) {
            changed = new Set();
            if (previous !== next) {
                for (const [key, value] of next) if (previous.get(key) !== value) changed.add(key);
                for (const key of previous.keys()) if (!next.has(key)) changed.add(key);
            }
        }
        for (const listener of s.reviewRatingsListeners) {
            try { listener(changed); } catch (err) { console.warn(`${logPrefix} review ratings listener failed:`, err); }
        }
    }

    return { applyReviewRatings };
}
