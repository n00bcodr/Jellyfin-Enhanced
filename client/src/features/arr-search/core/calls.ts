import type { ArrSearchHost, PluginRequest } from '../host';
import { decodeAddOptions, decodeContext, decodeDispatch, decodeReleases, decodeStatus, isAcknowledged } from '../decode';
import type { AddOptions, AddRequest, ArrContext, DispatchResult, ReleaseList, StatusAnswer } from '../types';
import { ArrTimeoutError, ArrUnacknowledgedError, isAbort, isOutcomeUnknown, ranOutOfTime } from './errors';

/** The `document` event that tells the progress rings and the calendar that a write (`detail.write`) for an item reached Sonarr or Radarr, or may have. */
const TOUCHED_EVENT = 'je-arr-touched';

interface WriteBody { itemId: string; [field: string]: unknown }

/**
 * The /arr/search routes. A write is sent once and never retried. An answer that is not the server's own is a failure,
 * and for a write one whose outcome is unknown (errors.ts). `written` hears of every write, as it goes and as it ends.
 */
export function createCalls(JE: ArrSearchHost, written: () => void) {
    /** How long to wait: each route's own limit on the server plus 15 seconds, so the server's answer comes first. */
    const TIMEOUTS = { context: 30000, auto: 60000, releases: 125000, grab: 45000, monitor: 60000, addOptions: 30000, add: 75000, status: 30000 };

    async function call(path: string, options: PluginRequest, signal?: AbortSignal): Promise<unknown> {
        const api = JE.core.api;
        if (!api) throw new Error(JE.t('unknown_error'));
        try {
            return await api.plugin(`/arr/search/${path}`, signal ? { ...options, signal } : options);
        } catch (error) {
            // Cancelled, but not by the caller: someone else signed in, or the page closed. A write may have arrived all the same.
            if ((ranOutOfTime(error) || isAbort(error)) && !signal?.aborted) throw new ArrTimeoutError(JE.t('arr_search_timeout'));
            throw error;
        }
    }
    /** Sends a write and hands its answer to `reached`, which says whether it got through to an instance. */
    async function write<T>(path: 'auto' | 'grab' | 'monitor' | 'add', body: WriteBody, timeoutMs: number, read: (value: unknown) => T, reached: (result: T) => boolean): Promise<T> {
        const touched = (): void => { document.dispatchEvent(new CustomEvent(TOUCHED_EVENT, { detail: { itemId: body.itemId, write: path } })); };
        written();
        try {
            const result = read(await call(path, { method: 'POST', body, skipRetry: true, timeoutMs }));
            if (reached(result)) touched();
            return result;
        } catch (error) {
            if (isOutcomeUnknown(error)) touched();
            throw error;
        } finally { written(); }
    }
    const unacknowledged = (): Error => new ArrUnacknowledgedError(JE.t('arr_search_outcome_unknown'));
    /** A read's decoded answer; one the server never sends is an error, not an empty result. */
    function answer<T>(decoded: T | null): T {
        if (decoded === null) throw new Error(JE.t('unknown_error'));
        return decoded;
    }
    const dispatch = (path: 'auto' | 'monitor', body: WriteBody, timeoutMs: number): Promise<DispatchResult> => write(path, body, timeoutMs, value => {
        const result = decodeDispatch(value);
        if (!result) throw unacknowledged();
        return result;
    }, result => result.dispatched.length > 0 || result.errors.some(error => error.outcomeUnknown));
    const send = (path: 'grab' | 'add', body: WriteBody, timeoutMs: number): Promise<void> => write(path, body, timeoutMs, value => {
        if (!isAcknowledged(value)) throw unacknowledged();
    }, () => true);
    const itemQuery = (itemId: string): string => `itemId=${encodeURIComponent(itemId)}`;
    const instanceQuery = (itemId: string, instanceName: string): string => `${itemQuery(itemId)}&instanceName=${encodeURIComponent(instanceName)}`;
    const revisionField = (revision: string | null | undefined): { revision?: string } => (revision ? { revision } : {});

    return {
        TIMEOUTS,
        /** Which instances track the item, and what can be done with it. */
        async fetchContext(itemId: string, signal?: AbortSignal): Promise<ArrContext> {
            return answer(decodeContext(await call(`context?${itemQuery(itemId)}`, { timeoutMs: TIMEOUTS.context }, signal)));
        },
        /** Start an automatic search on one named instance, or on every one that tracks the item. */
        async autoSearch(itemId: string, instanceName: string | null = null): Promise<DispatchResult> {
            return dispatch('auto', { itemId, instanceName: instanceName || null }, TIMEOUTS.auto);
        },
        /** The releases one instance's indexers return. Not retried: one sweep of the indexers can take over a minute. */
        async fetchReleases(itemId: string, instanceName: string, signal?: AbortSignal): Promise<ReleaseList> {
            return answer(decodeReleases(await call(`releases?${instanceQuery(itemId, instanceName)}`, { skipRetry: true, timeoutMs: TIMEOUTS.releases }, signal)));
        },
        /** Grab one listed release by its key. A 410 means the listing it came from has expired. */
        async grab(itemId: string, key: string): Promise<void> {
            await send('grab', { itemId, key }, TIMEOUTS.grab);
        },
        /**
         * Turn monitoring on or off on one named instance, never on all of them. `revision` is the target's own: when
         * the name stands for another server by now, the server sends nothing and says so.
         */
        async setMonitored(itemId: string, monitored: boolean, instanceName: string, revision: string | null = null): Promise<DispatchResult> {
            if (typeof monitored !== 'boolean' || !instanceName.trim()) throw new Error(JE.t('unknown_error'));
            return dispatch('monitor', { itemId, monitored, instanceName, ...revisionField(revision) }, TIMEOUTS.monitor);
        },
        /** One instance's quality profiles and root folders, and Radarr's availability choices. */
        async fetchAddOptions(itemId: string, instanceName: string, signal?: AbortSignal): Promise<AddOptions> {
            return answer(decodeAddOptions(await call(`add-options?${instanceQuery(itemId, instanceName)}`, { timeoutMs: TIMEOUTS.addOptions }, signal)));
        },
        /**
         * Add the movie or series to one instance. The series type "auto" is sent as null (the server keeps the one
         * the lookup found), and `revision` is the add options' own, so an instance replaced meanwhile gets nothing.
         */
        async addItem(request: AddRequest): Promise<void> {
            await send('add', {
                itemId: request.itemId,
                instanceName: request.instanceName,
                qualityProfileId: Number(request.qualityProfileId) || 0,
                rootFolderPath: request.rootFolderPath || '',
                monitored: request.monitored !== false,
                searchOnAdd: request.searchOnAdd !== false,
                minimumAvailability: request.minimumAvailability || null,
                seriesType: request.seriesType && request.seriesType !== 'auto' ? request.seriesType : null,
                ...revisionField(request.revision),
            }, TIMEOUTS.add);
        },
        /** The item's rows in the download queues of the instances that track it. */
        async fetchStatus(itemId: string, signal?: AbortSignal): Promise<StatusAnswer> {
            return decodeStatus(await call(`status?${itemQuery(itemId)}`, { timeoutMs: TIMEOUTS.status }, signal));
        },
    };
}
export type Calls = ReturnType<typeof createCalls>;
