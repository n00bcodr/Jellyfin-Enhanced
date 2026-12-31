import { seerrCoreContext, type SeerrCoreBridge, type SeerrCoreHost } from '../host-core';
import type { RequestOutcome, SeerrUiInternals } from './contract';
import { captureOrigin, type Origin } from '../origin';
import { errorBody, errorStatus, mayHaveGoneThrough } from '../../shared/seerr-failure';

export { captureOrigin, errorBody, errorStatus, type Origin };

export const LOG_UI = '🪼 Jellyfin Enhanced: Seerr UI:';

/**
 * The group's shared internals object (one per page, whichever entry runs
 * first creates it). The default literal lives only here, so no sibling can
 * seed a diverging shape.
 */
export function groupInternals(JE: SeerrCoreBridge): SeerrUiInternals {
    const own = seerrCoreContext(JE).own;
    return own.jellyseerrUi ||= { state: { jellyseerrHoverPopover: null, jellyseerrHoverLock: false, active4KPopup: null } };
}
/** True the first time an entry installs on this page; a re-evaluated bundle installs nothing twice. */
export function firstInstall(JE: SeerrCoreBridge, name: string): boolean {
    const internals = groupInternals(JE);
    const installed = internals.installed ||= new Set<string>();
    if (installed.has(name)) return false;
    installed.add(name);
    return true;
}

/** A translation, or the English fallback when the key has no translation. */
export function translated(JE: Pick<SeerrCoreBridge, 't'>, key: string, fallback: string, params?: Readonly<Record<string, string | number>>): string {
    const text = params ? JE.t(key, params) : JE.t(key);
    return text && text !== key ? text : fallback;
}

// Kept in the shared facade registry because classic-script bundles have separate module copies.
export function bindViewOrigin(host: SeerrCoreHost, element: Element): void {
    const internals = groupInternals(host.JE);
    const owners = internals.viewOrigins ||= new WeakMap<Element, Origin>();
    owners.set(element, captureOrigin(host));
}
export function isViewCurrent(host: SeerrCoreHost, element: Element): boolean {
    const owners = groupInternals(host.JE).viewOrigins;
    for (let node: Element | null = element; node; node = node.parentElement) {
        if (owners?.get(node)?.current() === false) return false;
    }
    return true;
}

/**
 * A request dialog that loads before it opens: it still may until another request dialog is asked for or the page
 * changes. Kept in the shared registry like the view origins: the dialogs come from separate bundles.
 */
export function dialogTurn(JE: SeerrCoreBridge): () => boolean {
    const internals = groupInternals(JE);
    const turn = internals.dialogTurns = (internals.dialogTurns ?? 0) + 1;
    const page = window.location.hash;
    return () => internals.dialogTurns === turn && window.location.hash === page;
}

/** A property of a thrown value (an Error or a plain rejection object), unknown until checked. */
function thrownProperty(error: unknown, key: string): unknown {
    if (typeof error !== 'object' || error === null) return undefined;
    const value: unknown = Reflect.get(error, key);
    return value;
}
export function isAbortError(error: unknown): boolean {
    return thrownProperty(error, 'name') === 'AbortError';
}

/**
 * How a request write failed, from the client's point of view. A response
 * from the proxy may carry an uncertain upstream outcome even with an HTTP
 * status. Transport loss, a timeout or an unreadable success leaves it unknown:
 * the request may have been applied and must not be retried automatically.
 */
export type FailureKind = 'not-sent' | 'quota' | 'permission' | 'user-not-found' | 'rejected' | 'uncertain';
export class RequestNotSentError extends Error {
    override readonly name = 'SeerrRequestNotSent';
    /** `unread`: what had to be known first could not be read; `status`: the answer to that. */
    constructor(readonly reason: 'identity-changed' | 'invalid-input' | 'unread', detail: string, readonly status: number | null = null) { super(detail); }
}
/** Nothing was sent because another account signed in meanwhile: that account is shown nothing of it. */
export function isIdentityChange(error: unknown): boolean {
    return thrownProperty(error, 'name') === 'SeerrRequestNotSent' && thrownProperty(error, 'reason') === 'identity-changed';
}
export function classifyFailure(error: unknown, quotaEnabled: boolean): FailureKind {
    if (error instanceof RequestNotSentError || (error instanceof Error && error.name === 'SeerrRequestNotSent')) return 'not-sent';
    const status = errorStatus(error);
    const { message, requestOutcome } = errorBody(error);
    if (requestOutcome === 'not_sent') return 'not-sent';
    if (mayHaveGoneThrough(error)) return 'uncertain';
    if (status === 403 && quotaEnabled && /quota\s+exceeded/i.test(message || '')) return 'quota';
    if (status === 404) return 'user-not-found';
    if (status === 403) return 'permission';
    return 'rejected';
}
/** The plugin's own refusals that have a locale string (jellyseerr_err_<code>). */
const REQUEST_ERROR_CODES: readonly string[] = ['request_as_unknown', 'folder_unknown', 'no_request_permission', 'no_issue_permission', 'no_issue_view_permission'];
/**
 * Text for a refused request (upstream 616ed621): a known plugin code first, then Seerr's own explanation
 * (quota, no 4K permission, already requested), then a generic line. Any other code is skipped so a missing
 * locale key never reaches the screen. Plain text: escape it before it goes into HTML.
 */
export function requestErrorText(JE: Pick<SeerrCoreBridge, 't'>, error: unknown): string {
    const status = errorStatus(error);
    if (status === 404) return JE.t('jellyseerr_btn_user_not_found');
    const { code, message } = errorBody(error);
    if (code && REQUEST_ERROR_CODES.includes(code)) return JE.t(`jellyseerr_err_${code}`);
    if (message) return message;
    return status === 403 ? JE.t('jellyseerr_err_no_request_permission') : JE.t('jellyseerr_btn_error');
}
/** Whether a refused request has a reason worth showing instead of the caller's own generic line. */
export function hasRequestReason(error: unknown): boolean {
    const status = errorStatus(error);
    const { code, message } = errorBody(error);
    return status === 404 || status === 403 || !!message || (!!code && REQUEST_ERROR_CODES.includes(code));
}
/** Shown when a sent request's outcome is unknown; no automatic retry follows. */
export function uncertainMessage(JE: Pick<SeerrCoreBridge, 't'>): string {
    return translated(JE, 'jellyseerr_request_outcome_unknown', 'Request status unknown. Check Seerr before requesting again.');
}

const OUTCOME_LIMIT = 50;
/** Bounded in-memory journal of request writes (diagnostics; never replayed). */
export function recordOutcome(JE: SeerrCoreBridge, outcome: RequestOutcome): void {
    const internals = groupInternals(JE);
    const outcomes = internals.outcomes ||= [];
    outcomes.push(outcome);
    if (outcomes.length > OUTCOME_LIMIT) outcomes.splice(0, outcomes.length - OUTCOME_LIMIT);
}
