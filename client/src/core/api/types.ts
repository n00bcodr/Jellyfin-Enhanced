/** JSON enters as unknown; a consumer earns its result type by decoding it. */
export type Decoder<T> = (value: unknown) => T;
export type Priority = 'low' | 'normal';
export interface ConcurrencyOptions {
    priority?: Priority; signal?: AbortSignal | null;
    /** The service beside the server its answer comes from, if any: it may take long (outside.ts). */
    outside?: string | undefined;
}
export interface RetryConfig {
    maxAttempts: number; baseDelayMs: number; maxDelayMs: number;
    jitterFactor: number; retryableStatuses: number[]; timeoutBudgetMs: number;
}
export interface ApiConfig {
    retry: RetryConfig;
    cache: { ttlMs: number; maxEntries: number };
    concurrency: { maxConcurrent: number; maxQueueSize: number; maxLowConcurrent: number; maxLowQueueSize: number };
}
export interface RequestOptions {
    method?: string; headers?: Record<string, string>; body?: unknown;
    signal?: AbortSignal; cacheKey?: string; skipCache?: boolean; skipRetry?: boolean;
    auth?: boolean; timeoutMs?: number; priority?: Priority;
    /** Opt in only when the endpoint guarantees replay safety. Writes default to one attempt. */
    retrySafe?: boolean;
    /** A GET nobody waits for: broken off while a page of JE is being opened, and sent again afterwards (give-way.ts). */
    givesWay?: boolean;
}
export interface IdentityLease {
    readonly signal: AbortSignal;
    readonly headers: Readonly<Record<string, string>>;
    resolve(path: string): string;
    throwIfStale(): void;
}
export interface ApiDependencies {
    acquireLease(): IdentityLease;
    onIdentityChange(callback: () => void): void;
    onNavigate(callback: () => void): void;
    fetch(url: string, options: RequestInit): Promise<Response>;
    controller(): AbortController;
    /** One signal that aborts with the first of several; `detach` lets go of them once the operation is over. */
    combineSignals(signals: AbortSignal[]): { signal: AbortSignal; detach(): void };
    now(): number;
    wallNow(): number;
    random(): number;
    setTimer(callback: () => void, ms: number): number;
    clearTimer(timer: number): void;
    clone<T>(value: T): T;
    debug(...values: unknown[]): void;
}
export function abortError(): Error {
    const error = new Error('Request aborted'); error.name = 'AbortError'; return error;
}
export function isAbort(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError';
}
/** The request's own time ran out: a failure to report, unlike a cancellation, which callers drop on purpose. */
export class TimeoutError extends Error {
    override readonly name = 'TimeoutError';
    constructor(ms: number) { super(`No answer within ${ms} ms`); }
}
/** The timeout that aborted a signal: browsers from before 2022 (Chrome 98, Safari 15.4) have no AbortSignal.reason. */
const timeouts = new WeakMap<AbortSignal, TimeoutError>();
export function abortFor(controller: AbortController, timeout: TimeoutError): void {
    timeouts.set(controller.signal, timeout);
    controller.abort(timeout);
}
/** Abort for the same cause as another signal. */
export function abortLike(controller: AbortController, aborted: AbortSignal): void {
    const timeout = timeouts.get(aborted);
    if (timeout) timeouts.set(controller.signal, timeout);
    controller.abort(aborted.reason);
}
/** What an operation whose signal was aborted ends with: the timeout that aborted it, else a cancellation. */
export function abortCause(signal: AbortSignal): Error {
    return timeouts.get(signal) ?? (signal.reason instanceof TimeoutError ? signal.reason : abortError());
}
export class HttpError extends Error {
    override readonly name = 'HttpError';
    responseText?: string;
    responseJSON?: unknown;
    constructor(readonly status: number) { super(`HTTP ${status}`); }
}
/** The answer to a GET that is held or on its way: null when it is not one of those, undefined when it turned out not to be. */
export type PreparedAnswers = (url: string) => Promise<unknown> | null;
/** A failed write may have reached the server; automatic replay could duplicate it. */
export class MutationUncertainError extends Error {
    override readonly name = 'MutationUncertainError';
    constructor(readonly cause: unknown) { super('Mutation outcome is unknown; verify the server state before retrying'); }
}
export class DecodeError extends Error {
    override readonly name = 'DecodeError';
    constructor(readonly cause: unknown) { super('Response did not match the expected payload'); }
}
