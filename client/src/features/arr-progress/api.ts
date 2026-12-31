import type { ArrProgressHost, PluginRequest } from './host';
import type { Gates } from './gates';
import type { SessionGuard } from './session-guard';
import { decodeArrival, decodeBatch, decodeItem, decodeRev, type Decoder } from './wire';
import type { Answer, ArrivalAnswer, CoreTiming, FailedOutcome, FeatureSwitches, ItemRead, ProgressBatch, RevAnswer } from './types';

/** Ids the batch route takes in one call. */
const BATCH_MAX = 200;

type CallOptions = Pick<PluginRequest, 'body' | 'signal' | 'priority'> & { readonly method?: 'POST' };

const failed = (outcome: FailedOutcome): Answer<never> => ({ outcome, data: null });

/**
 * The outcome of a failed call: a 404 that carries code "gone" is gone; any other 404 (code "disabled", or a server
 * without these routes) and a 403 are disabled; the caller's own abort is aborted; everything else (5xx, network,
 * timeout, 400) is unavailable.
 */
function classify(error: unknown, signal: AbortSignal | undefined): FailedOutcome {
    if (signal?.aborted) return 'aborted';
    const { status, responseJSON } = (error ?? {}) as { status?: unknown; responseJSON?: { code?: unknown } | null };
    if (status === 404) return responseJSON?.code === 'gone' ? 'gone' : 'disabled';
    return status === 403 ? 'disabled' : 'unavailable';
}

interface ApiDependencies {
    readonly JE: ArrProgressHost;
    readonly timing: CoreTiming;
    readonly gates: Gates;
    readonly guard: SessionGuard;
    /** Told the `rev` an R1/R3 answer was drawn at. */
    noteRev(rev: string | null): void;
}

/** The calls to the admin-only /JellyfinEnhanced/arr/progress routes. None of them throws. */
export function createProgressApi({ JE, timing, gates, guard, noteRev }: ApiDependencies) {
    /** One request, checked and decoded. */
    async function request<T>(path: string, decode: Decoder<T>, options: CallOptions): Promise<Answer<T>> {
        const api = JE.core?.api;
        if (!api) return failed('unavailable');
        try {
            const body = await api.plugin(path, {
                method: options.method ?? 'GET',
                ...(options.body ? { body: options.body } : {}),
                ...(options.signal ? { signal: options.signal } : {}),
                ...(options.priority ? { priority: options.priority } : {}),
                skipRetry: true,
                skipCache: true,
                timeoutMs: timing.request,
            });
            const data = decode(body);
            return data === null ? failed('unavailable') : { outcome: 'ok', data };
        } catch (error) {
            return failed(classify(error, options.signal));
        }
    }

    /**
     * A request on behalf of the session that asked. An answer that lands after a user or server switch changes nothing
     * kept for the session after it and comes back as `aborted`, which every caller drops.
     * @param offWhenDisabled The features a "disabled" answer switches off.
     * @param revOf The `rev` the answer was drawn at (R1 and R3), noted for the poller.
     */
    async function sessionCall<T>(path: string, decode: Decoder<T>, options: CallOptions, offWhenDisabled: Partial<FeatureSwitches>,
        revOf?: (data: T) => string | null): Promise<Answer<T>> {
        const current = guard.responseGuard();
        const answer = await request(path, decode, options);
        if (!current()) return failed('aborted');
        if (answer.outcome === 'disabled') gates.markOff(offWhenDisabled);
        if (answer.outcome === 'ok' && revOf) noteRev(revOf(answer.data));
        return answer;
    }

    return {
        /** R1: the progress of up to 200 cards. */
        fetchProgress: (ids: readonly string[]): Promise<Answer<ProgressBatch>> => sessionCall('/arr/progress', decodeBatch,
            { method: 'POST', body: { ids: ids.slice(0, BATCH_MAX) }, priority: 'low' }, { ring: true }, batch => batch.rev),
        /** R2: the server's `rev`, and when to ask again. The poller keeps its own record of the answer. */
        fetchRev: (): Promise<Answer<RevAnswer>> => sessionCall('/arr/progress/rev', decodeRev, { priority: 'low' }, { ring: true, arrival: true }),
        /** R3: one item's arrival facts and progress. */
        fetchItem: (id: string, signal?: AbortSignal): Promise<Answer<ItemRead>> => sessionCall(
            `/arr/progress/item/${encodeURIComponent(id)}`, decodeItem, signal ? { signal } : {}, { ring: true, arrival: true }, item => item.rev),
        /** R4: the item a page whose item is gone should show now. `parentId` and `key` are the last R3 read's. */
        fetchArrival(itemId: string, parentId: string | null, key: string | null): Promise<Answer<ArrivalAnswer>> {
            const query = [`itemId=${encodeURIComponent(itemId)}`];
            if (parentId) query.push(`parentId=${encodeURIComponent(parentId)}`);
            if (key) query.push(`key=${encodeURIComponent(key)}`);
            return sessionCall(`/arr/progress/arrival?${query.join('&')}`, decodeArrival, {}, { arrival: true });
        },
    };
}

