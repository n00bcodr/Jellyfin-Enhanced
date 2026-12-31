import { abortable, cancellation } from './cancellation';
import { abortCause, HttpError, isAbort, MutationUncertainError, TimeoutError, type ApiDependencies, type IdentityLease, type RetryConfig } from './types';
export interface RequestMetric { url: string; attempt: number; status: number; duration: number }
/** Pure backoff calculation; randomness is supplied by the host/test. */
function backoff(attempt: number, config: RetryConfig, random: number): number {
    const delay = Math.min(config.baseDelayMs * 2 ** (attempt - 1), config.maxDelayMs);
    return Math.max(0, Math.round(delay + delay * config.jitterFactor * (random * 2 - 1)));
}
function sleep(deps: ApiDependencies, ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal.aborted) { reject(abortCause(signal)); return; }
        const abort = () => { deps.clearTimer(timer); reject(abortCause(signal)); };
        const timer = deps.setTimer(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
        signal.addEventListener('abort', abort, { once: true });
    });
}
/** Whether sending the request again cannot do its work twice. */
export function isReplaySafe(method = 'GET', retrySafe = false): boolean {
    return retrySafe || ['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
}
/** The server has asked the service behind it several times already (SeerrProxyErrorResponse): one place repeats, not both. */
const wasRepeated = (body: unknown): boolean => typeof body === 'object' && body !== null && 'repeated' in body && body.repeated === true;
const BODY_READERS = ['text', 'json', 'blob', 'arrayBuffer', 'formData', 'bytes'] as const;
/**
 * The deadline and the cancellation of a request reach to the end of its answer's body: they are let go when the body has
 * been read. A body nobody reads is given up at the deadline.
 */
function untilRead(response: Response, cancel: ReturnType<typeof cancellation>, safe: boolean): Response {
    for (const name of BODY_READERS) {
        const read: unknown = Reflect.get(response, name);
        if (typeof read !== 'function') continue;
        Object.defineProperty(response, name, { configurable: true, value: async (): Promise<unknown> => {
            // Ended before anybody read it: the browser knows whether the body had arrived.
            const signal = cancel.signal.aborted ? null : cancel.signal;
            try { return await abortable(Promise.resolve(Reflect.apply(read, response, [])), signal); }
            // The server took the write; what it answered is lost. (An answer that is not JSON has arrived.)
            catch (error) { throw safe || isAbort(error) || error instanceof SyntaxError ? error : new MutationUncertainError(error); }
            finally { cancel.dispose(); }
        } });
    }
    return response;
}
/** Credentials/options are captured once. Every attempt must still own its identity lease. */
export async function retryFetch(deps: ApiDependencies, url: string, options: RequestInit,
    config: RetryConfig, lease: IdentityLease, record: (metric: RequestMetric) => void, retrySafe = false): Promise<Response> {
    const started = deps.now();
    const safe = isReplaySafe(options.method, retrySafe);
    const attempts = safe ? Math.max(1, config.maxAttempts) : 1;
    const cancel = cancellation(deps, [lease.signal, options.signal], config.timeoutBudgetMs);
    const init: RequestInit = { ...options, signal: cancel.signal };
    let lastError: unknown = new Error('No request attempts');
    try {
        for (let attempt = 1; attempt <= attempts; attempt++) {
            lease.throwIfStale();
            if (cancel.signal.aborted) throw abortCause(cancel.signal);
            if (deps.now() - started > config.timeoutBudgetMs) throw new TimeoutError(config.timeoutBudgetMs);
            try {
                const response = await abortable(deps.fetch(url, init), cancel.signal);
                lease.throwIfStale();
                if (response.ok) {
                    record({ url, attempt, status: response.status, duration: deps.now() - started });
                    return untilRead(response, cancel, safe);
                }
                const error = new HttpError(response.status);
                try {
                    const text = await abortable(response.clone().text(), cancel.signal);
                    if (text) {
                        error.responseText = text;
                        try { const data: unknown = JSON.parse(text); error.responseJSON = data; }
                        catch (parseError) { deps.debug('Error body not JSON:', parseError); }
                    }
                } catch (readError) { if (isAbort(readError) || cancel.signal.aborted) throw readError; deps.debug('Failed to read error body:', readError); }
                throw error;
            } catch (error) {
                lease.throwIfStale();
                // Cancelled or out of time: no second attempt. A browser's fetch rejects with the abort's own reason.
                const ended = cancel.signal.aborted ? abortCause(cancel.signal) : error;
                if (isAbort(ended)) throw ended;
                if (ended instanceof TimeoutError) throw safe ? ended : new MutationUncertainError(ended);
                if (error instanceof HttpError && !(safe && config.retryableStatuses.includes(error.status) && !wasRepeated(error.responseJSON))) throw error;
                if (!safe) throw new MutationUncertainError(error);
                lastError = error;
            }
            if (attempt < attempts) await sleep(deps, backoff(attempt, config, deps.random()), cancel.signal);
        }
        throw lastError;
    } catch (error) { cancel.dispose(); throw error; }
}
