import { abortCause, abortFor, TimeoutError, type ApiDependencies } from './types';
/** One operation's cancellation: its callers' signals and its own deadline, until it is disposed. */
export function cancellation(deps: ApiDependencies, signals: readonly (AbortSignal | null | undefined)[], timeoutMs?: number) {
    const controller = deps.controller();
    const inputs: AbortSignal[] = [controller.signal];
    for (const signal of signals) if (signal) inputs.push(signal);
    const { signal, detach } = deps.combineSignals(inputs);
    const timer = timeoutMs && timeoutMs > 0 ? deps.setTimer(() => abortFor(controller, new TimeoutError(timeoutMs)), timeoutMs) : undefined;
    return { controller, signal,
        /** The operation is over, its answer read to the end: no deadline and no upstream signal reaches it any more. */
        dispose() {
            if (timer !== undefined) deps.clearTimer(timer);
            detach();
        }
    };
}
/** Reject promptly, but keep handlers on the underlying promise to consume late failures. */
export function abortable<T>(promise: Promise<T>, signal?: AbortSignal | null): Promise<T> {
    if (!signal) return promise;
    return new Promise((resolve, reject) => {
        const onAbort = () => { signal.removeEventListener('abort', onAbort); reject(abortCause(signal)); };
        if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true });
        promise.then(value => { signal.removeEventListener('abort', onAbort); if (signal.aborted) reject(abortCause(signal)); else resolve(value); },
            error => { signal.removeEventListener('abort', onAbort); reject(error); });
    });
}
