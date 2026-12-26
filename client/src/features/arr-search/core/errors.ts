import type { ArrSearchHost } from '../host';
import { isRecord } from '../decode';
import type { DispatchError, WriteFailure } from '../types';

/** Our own deadline passed. */
export class ArrTimeoutError extends Error {
    override readonly name = 'TimeoutError';
    readonly isTimeout = true;
}
/** A write was answered with a success that is not the server's acknowledgement, so whether it went through is unknown. */
export class ArrUnacknowledgedError extends Error {
    readonly outcomeUnknown = true;
}

/**
 * The statuses of a proxy that stopped waiting for Jellyfin, which may have sent the write on already: 408, 504, and
 * Cloudflare's 520 (the origin reset the connection) and 524 (it took too long).
 */
const GATEWAY_TIMEOUTS: readonly unknown[] = [408, 504, 520, 524];
/** An error without a status: the connection failed, or a success could not be read. core/api wraps either on a write. */
const LOST_ANSWERS: readonly unknown[] = ['TypeError', 'SyntaxError', 'MutationUncertainError'];

const field = (error: unknown, name: string): unknown => (typeof error === 'object' && error !== null ? (error as Record<string, unknown>)[name] : undefined);
const statusOf = (error: unknown): unknown => field(error, 'status');
function bodyOf(error: unknown): Record<string, unknown> {
    const body = field(error, 'responseJSON');
    return isRecord(body) ? body : {};
}

/** Whether the caller cancelled the request: its own signal decides when given, since a timeout aborts too. */
export const isAbort = (error: unknown, signal?: AbortSignal): boolean => (signal ? signal.aborted : field(error, 'name') === 'AbortError');
/** core/api's word for a deadline that passed; on a write it is the cause of an unknown outcome. */
export const ranOutOfTime = (error: unknown): boolean => field(error, 'name') === 'TimeoutError' || field(field(error, 'cause'), 'name') === 'TimeoutError';
export const isTimeout = (error: unknown): boolean => field(error, 'isTimeout') === true;

/**
 * Whether a failed write may still have been carried out: no answer in time (ours, a proxy's or the arr's), a lost
 * connection, or a success nobody acknowledged. Such a write is never reported as failed, since a second try could
 * grab or add twice. A 502 is a definite failure only with the server's own mark (`outcomeUnknown: false` and an
 * `error` text): a proxy sends one, also as JSON, when Jellyfin closed the connection after reading the request.
 */
export function isOutcomeUnknown(error: unknown): boolean {
    if (field(error, 'outcomeUnknown') === true || isTimeout(error)) return true;
    const status = statusOf(error);
    const body = bodyOf(error);
    if (GATEWAY_TIMEOUTS.includes(status) || body.outcomeUnknown === true) return true;
    if (status === 502) return !(body.outcomeUnknown === false && typeof body.error === 'string');
    return !status && LOST_ANSWERS.includes(field(error, 'name'));
}

const CONFIGURATION_CHANGED = 'configurationChanged';
/** The server refused a write because the instance's settings changed since the dialog read it; nothing was sent. */
export const isConfigurationChanged = (error: unknown): boolean => statusOf(error) === 400 && bodyOf(error).code === CONFIGURATION_CHANGED;
/** The same refusal as one instance's entry in a dispatch answer. */
export const isConfigurationChangedError = (error: Pick<DispatchError, 'code' | 'outcomeUnknown'>): boolean =>
    error.code === CONFIGURATION_CHANGED && error.outcomeUnknown !== true;

/** What a failure is logged as: never the server's text, which can hold a release's or an instance's name. */
const failureKind = (error: unknown): string => (isTimeout(error) ? 'timeout' : String(statusOf(error) || field(error, 'name') || ''));

export function createErrors(JE: ArrSearchHost) {
    /** The words for a failed request: an ended sign-in, no permission, a timeout, the server's own reason, else the error's message. */
    function errorMessage(error: unknown): string {
        const status = statusOf(error);
        if (status === 401) return JE.t('error_signed_out');
        if (status === 403) return JE.t('arr_search_error_forbidden');
        if (isTimeout(error)) return JE.t('arr_search_timeout');
        const body = bodyOf(error);
        for (const reason of [body.error, body.title, field(error, 'message')]) if (typeof reason === 'string' && reason) return reason;
        return JE.t('unknown_error');
    }
    function describeWriteError(error: unknown): WriteFailure {
        if (isOutcomeUnknown(error)) return { text: JE.t('arr_search_outcome_unknown'), tone: 'warning', unknown: true, expired: false };
        // 410: the release list the key came from has expired.
        if (statusOf(error) === 410) return { text: JE.t('arr_search_grab_expired'), tone: 'error', unknown: false, expired: true };
        return { text: errorMessage(error), tone: 'error', unknown: false, expired: false };
    }
    return { isAbort, isTimeout, isOutcomeUnknown, isConfigurationChanged, isConfigurationChangedError, failureKind, errorMessage, describeWriteError };
}
export type Errors = ReturnType<typeof createErrors>;
