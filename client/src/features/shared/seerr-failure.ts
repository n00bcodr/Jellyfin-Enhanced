/** What a failed call to a Seerr route says: read from the thrown error, for every feature that writes to Seerr. */

/** A property of a thrown value (an Error or a plain rejection object), unknown until checked. */
function property(value: unknown, key: string): unknown {
    if (typeof value !== 'object' || value === null) return undefined;
    const found: unknown = Reflect.get(value, key);
    return found;
}
const text = (value: unknown): string | null => typeof value === 'string' && value ? value : null;

export function errorStatus(error: unknown): number | null {
    const status = property(error, 'status');
    return typeof status === 'number' ? status : null;
}
export interface SeerrErrorBody { message: string | null; code: string | null; requestOutcome: 'unknown' | 'rejected' | 'not_sent' | null }
/** The server's JSON error body ({ message, code }) as the core client attached it. */
export function errorBody(error: unknown): SeerrErrorBody {
    const body = property(error, 'responseJSON');
    const outcome = property(body, 'requestOutcome');
    return {
        message: text(property(body, 'message')),
        code: text(property(body, 'code')),
        requestOutcome: outcome === 'unknown' || outcome === 'rejected' || outcome === 'not_sent' ? outcome : null
    };
}
/**
 * Whether a failed write may have been applied all the same: the server says that it does not know, or nothing that
 * knows has answered (a lost connection, a timeout, a proxy's error page). Such a write is never reported as failed and
 * never repeated without looking (docs/rewrite/seerr-proxy-outcomes.md).
 */
export function mayHaveGoneThrough(error: unknown): boolean {
    const { requestOutcome } = errorBody(error);
    if (requestOutcome !== null) return requestOutcome === 'unknown';
    const status = errorStatus(error);
    return status === null || status >= 500;
}
/** Whether a write was not sent because the number in it is from another database than the one Seerr has now. */
export const seerrHasChanged = (error: unknown): boolean => errorBody(error).code === 'seerr_changed';
/**
 * Says with a write that names something by a number of Seerr's which database the number is from: the `seerrDatabase` that
 * was read with it. Each one counts from one, so in another the same number is something else. The read of a film or a series
 * gets that mark only when it asks with the same header, whatever is in it.
 */
export const fromDatabase = (mark: unknown): { headers?: Record<string, string> } => typeof mark === 'string' && mark ? { headers: { 'X-JE-Seerr': mark } } : {};
/**
 * Why something could not be read from Seerr, as plain text in the user's language. A refusal keeps the server's own reason
 * (no permission, not allowed for this account). A 401 without that body is Jellyfin's: the sign-in has ended. For
 * everything else Seerr is what failed, and an administrator is told where the reason is.
 */
export function readFailureText(error: unknown, translate: (key: string) => string, isAdmin: boolean): string {
    const status = errorStatus(error);
    const { message, code } = errorBody(error);
    if (status === 401 && !message && !code) return translate('error_signed_out');
    if (message && status !== null && status >= 400 && status < 500 && status !== 401 && status !== 429) return message;
    return translate('discovery_load_failed') + (isAdmin ? ` ${translate('seerr_reason_in_log')}` : '');
}
