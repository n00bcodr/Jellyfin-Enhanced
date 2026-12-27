import { errorBody, mayHaveGoneThrough, seerrHasChanged } from '../shared/seerr-failure';

/**
 * How long the page waits for approve, decline, remove and the options of a request. Longer than the server takes at worst
 * (SeerrRequestActions.LongestAction, 75 s: it may try several Seerr addresses), or the page would report on an action that
 * is still going on.
 */
export const ACTION_TIMEOUT_MS = 90_000;

export interface ActionFailure {
    /** The action may have been carried out all the same. */
    unknown: boolean;
    /** Plain text: escape it before it goes into HTML. */
    text: string;
}
/**
 * What to say about an action that did not succeed.
 * @param failed - The page's own words for a definite failure.
 * @param withReason - Prefer the server's reason for a definite failure over the page's own words.
 */
export function describeFailure(error: unknown, translate: ((key: string) => string) | undefined, failed: string, withReason = false): ActionFailure {
    if (mayHaveGoneThrough(error)) {
        return { unknown: true, text: translate?.('requests_action_outcome_unknown') || "Couldn't confirm the result. The action may have gone through. Refresh to check." };
    }
    if (seerrHasChanged(error)) return { unknown: false, text: translate?.('seerr_changed') || errorBody(error).message || failed };
    return { unknown: false, text: (withReason && errorBody(error).message) || failed };
}
