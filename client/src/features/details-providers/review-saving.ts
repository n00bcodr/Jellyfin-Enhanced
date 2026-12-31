/** Sending what somebody wrote or deleted, without taking back what another tab or device has saved since. */
import { saveOnStored } from '../shared/saved-answer';
import type { PluginApi } from './host';
import { pathSegment } from './links';
import type { UserReview } from './review-domain';
import type { ReviewDraft } from './review-form';
import { errorShape, field, str } from './wire';

export interface ReviewTarget { tmdbKey: string; apiMediaType: 'movie' | 'tv' }
/** Where the reviews of a title are asked for and saved; the composite review key is encoded part by part. */
export const reviewsPath = ({ tmdbKey, apiMediaType }: ReviewTarget, of = '') => `/reviews/${of}${apiMediaType}/${tmdbKey.split(':').map(pathSegment).join(':')}`;

/** Not done: another tab or device has saved `newer` (null: deleted it) since, and one of the two would be lost. `draft`: what was written, for the form. */
export class ReviewConflict extends Error {
    constructor(readonly newer: UserReview | null, readonly draft: ReviewDraft | null) { super('The review changed in another tab or on another device'); }
}

/** What a change begins with. Taken when its form opens, or the question before a deletion, and kept until that closes, whatever arrives meanwhile. */
export interface Origin {
    /** The review as the page showed it; null: there was none. */
    readonly seen: UserReview | null;
    /** The one the server has, as far as this page knows. Another one when the page showed a change that was still on its way. */
    readonly stored: UserReview | null;
    /** What was sent from it already and got no answer: any of these may be stored. */
    readonly tried: readonly UserReview[];
}
/** A change on its way to the server. `leaves`: what one begun behind it, on a page that showed it already, is made from; there once it was answered. */
export interface ReviewPress { leaves?: Origin }
export function originOf(seen: UserReview | null, behind?: ReviewPress): () => Origin {
    const known = { seen, stored: seen, tried: [] };
    return behind && !behind.leaves ? () => behind.leaves ?? known : () => known;
}
/** What a change begun behind `sent` (null: a deletion) is made from after that one failed. */
export const afterFailure = (error: unknown, from: Origin, sent: UserReview | null): Origin =>
    error instanceof ReviewConflict ? { ...from, stored: error.newer } : sent ? { ...from, tried: [...from.tried, sent] } : from;
/** What `draft` changes in the review its form began with, or in what was tried since, put on the one that is stored. */
function onStored(draft: ReviewDraft, { seen, tried }: Origin, stored: UserReview | null): ReviewDraft {
    if (!stored && !seen) return draft;
    if (!stored) throw new ReviewConflict(null, draft);
    const text = stored.content ?? '', texts = [seen, ...tried].map(review => review?.content ?? ''), wrote = texts.some(before => before !== draft.content);
    const rated = [seen, ...tried].some(review => (review?.rating || null) !== draft.rating);
    const made = { content: wrote ? draft.content : text, rating: rated ? draft.rating : stored.rating || null };
    // (Nothing would be left when one side took the text away and the other the stars.)
    if ((wrote && text !== draft.content && !texts.includes(text)) || (!made.content && !made.rating)) throw new ReviewConflict(stored, { content: draft.content, rating: made.rating });
    return made;
}

/**
 * Creates or updates the user's review, as it is stored with what `draft` changes. The server refuses it (409) when another one is stored by
 * now, which `read` asks for. Not idempotent: never retried. Returns what is stored.
 */
export function saveReview(api: PluginApi, target: ReviewTarget, draft: ReviewDraft, from: Origin, read: () => Promise<UserReview | null>): Promise<ReviewDraft & { updatedAt: string | undefined }> {
    let { stored } = from;
    return saveOnStored(async refused => {
        if (refused) stored = await read();
        const made = onStored(draft, from, stored);
        const answer = await api.plugin(reviewsPath(target), { method: 'POST', body: { ...made, madeFrom: stored ? stored.updatedAt : '' }, skipRetry: true });
        return { ...made, updatedAt: str(field(answer, 'updatedAt')) };
    });
}
/**
 * Deletes the review that was seen and no other: neither one this page has saved meanwhile, nor a newer one (409), which `read` asks for. `author`: an administrator removes that user's (server-gated on
 * IsAdministrator); a 404 means there was no matching review to delete.
 */
export async function removeReview(api: PluginApi, target: ReviewTarget, { seen, stored }: Origin, author: string | null, read: () => Promise<UserReview | null>): Promise<null> {
    if (stored && (stored.content !== seen?.content || (stored.rating || null) !== (seen?.rating || null))) throw new ReviewConflict(stored, null);
    const headers = stored?.updatedAt ? { 'X-JE-Made-From': stored.updatedAt } : {};
    try {
        await api.plugin(reviewsPath(target, author === null ? '' : `admin/${pathSegment(author.replace(/-/g, ''))}/`), { method: 'DELETE', headers, skipRetry: true });
    } catch (e) {
        const { status } = errorShape(e);
        if (status === 409) throw new ReviewConflict(await read(), null);
        if (author !== null && status === 404) throw new Error('No matching review to delete (it may have already been removed).');
        throw e;
    }
    return null;
}
