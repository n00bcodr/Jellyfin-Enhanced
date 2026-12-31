import { abortError, type ApiConfig, type ConcurrencyOptions, type Priority } from './types';
interface Queued {
    options: ConcurrencyOptions; enqueuedAt: number;
    start(lane: Priority): void; cancel(): void;
}
/**
 * One scheduler instance owns all slots, including reservations awaiting a microtask. While every slot waits for the same
 * service beside the server (one that hangs keeps its slot for 15 seconds), one request that does not wait for it has a slot
 * more, and while they all wait for some service one that the server answers itself has: the calendar never waits for Seerr,
 * and a page of JE's own for neither. DoesTheDogDie takes seconds for a title nobody has opened yet: one request to it at a
 * time has a slot of its own, so that it waits for no other service and none waits for it.
 */
export function createScheduler(config: ApiConfig['concurrency'], now: () => number,
    recordWait: (priority: Priority, waitMs: number) => void) {
    let activeLow = 0, ownSlot = false;
    /** What each slot in use waits for; `undefined`: the server itself. */
    const active: (string | undefined)[] = [];
    const normal: Queued[] = [], low: Queued[] = [], stale: Queued[] = [];
    const queues = [normal, low, stale];
    /** Whether a request for this service (undefined: for the server itself) may start now. */
    const room = (service: string | undefined): boolean => {
        const beside = active.filter(Boolean);
        return active.length < config.maxConcurrent || (service
            ? beside.length === config.maxConcurrent && beside.every(other => other === beside[0] && other !== service)
            : beside.length === active.length);
    };
    const take = (queue: Queued[], wanted: (entry: Queued) => boolean): Queued | undefined => {
        const index = queue.findIndex(wanted);
        return index < 0 ? undefined : queue.splice(index, 1)[0];
    };
    /** The first request of a queue there is room for. */
    const next = (queue: Queued[]) => take(queue, entry => room(entry.options.outside));
    const occupy = (lane: Priority, options: ConcurrencyOptions): void => { active.push(options.outside); if (lane === 'low') activeLow++; };
    const cap = () => normal.length === 0 && active.length === activeLow
        ? Math.max(config.maxLowConcurrent, config.maxConcurrent - 1) : config.maxLowConcurrent;
    function drain(): void {
        for (;;) {
            let lane: Priority = 'normal';
            let entry = next(normal);
            if (!entry) {
                if (activeLow >= cap()) break;
                entry = next(low) || next(stale); lane = 'low';
            }
            if (!entry) break;
            occupy(lane, entry.options);
            recordWait(lane, now() - entry.enqueuedAt); entry.start(lane);
        }
    }
    function enqueue(options: ConcurrencyOptions): Promise<Priority> {
        const decorative = options.priority === 'low';
        const queue = decorative ? low : normal;
        const size = decorative ? low.length + stale.length : normal.length;
        if (size >= (decorative ? config.maxLowQueueSize : config.maxQueueSize)) {
            const evicted = decorative ? stale.shift() : undefined;
            if (!evicted) return Promise.reject(new Error('Request queue full - too many pending requests'));
            evicted.cancel();
        }
        return new Promise((resolve, reject) => {
            const signal = options.signal;
            const onAbort = () => {
                for (const list of queues) {
                    const index = list.indexOf(entry); if (index >= 0) list.splice(index, 1);
                }
                entry.cancel(); drain();
            };
            const cleanup = () => signal?.removeEventListener('abort', onAbort);
            const entry: Queued = { options, enqueuedAt: now(),
                start(lane) { cleanup(); resolve(lane); },
                cancel() { cleanup(); reject(abortError()); }
            };
            if (signal?.aborted) { entry.cancel(); return; }
            signal?.addEventListener('abort', onAbort, { once: true }); queue.push(entry);
        });
    }
    async function run<T>(fn: () => Promise<T>, options: ConcurrencyOptions = {}): Promise<T> {
        if (options.signal?.aborted) throw abortError();
        if (options.outside === 'ddd' && !ownSlot) {
            ownSlot = true;
            try { return await fn(); } finally { ownSlot = false; }
        }
        let lane: Priority = options.priority === 'low' ? 'low' : 'normal';
        if (active.length < config.maxConcurrent && normal.length === 0 &&
            (lane === 'normal' || (low.length === 0 && activeLow < cap()))) occupy(lane, options);
        else {
            const turn = enqueue(options);
            drain();
            lane = await turn;
        }
        try {
            // Cancellation can happen after a slot is reserved but before this continuation.
            if (options.signal?.aborted) throw abortError();
            return await fn();
        } finally { active.splice(active.indexOf(options.outside), 1); if (lane === 'low') activeLow--; drain(); }
    }
    function promote(options: ConcurrencyOptions): void {
        if (options.priority !== 'low') return;
        options.priority = 'normal';
        for (const queue of [low, stale]) {
            const entry = take(queue, waiting => waiting.options === options);
            if (entry) { normal.push(entry); drain(); return; }
        }
    }
    return { run, promote,
        demote() { stale.push(...low.splice(0)); },
        cancelAll() { for (const queue of queues) for (const entry of queue.splice(0)) entry.cancel(); }
    };
}
