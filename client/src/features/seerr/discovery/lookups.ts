import { discoveryHost, filterOf, type SeerrDiscoveryHost } from '../host-discovery';
import { ASK_AGAIN, isAway } from '../../shared/last-shown';
import { hasItemType, isAbortError, throwIfAborted } from './domain';
import type { ManagedFetchOptions } from './types';

/** A discovery module's managed fetch, with its section key as the cache prefix. */
export function managedFetch(JE: SeerrDiscoveryHost, prefix: string) {
    return (path: string, options?: ManagedFetchOptions) => filterOf(JE).fetchWithManagedRequest(path, prefix, options);
}
/**
 * Whether the item of a page is of `type`. A failed lookup counts as no, an abort does not. Every details page is asked
 * about, so nothing is said when Jellyfin gave no answer: `render` runs again by itself, until the render that asked is
 * replaced or its page is left.
 */
export function createTypeQuestion(JE: SeerrDiscoveryHost, type: string, render: () => void) {
    let times = 0;
    return async (itemId: string, signal: AbortSignal): Promise<boolean> => {
        try {
            throwIfAborted(signal);
            const client = discoveryHost().api();
            const item: unknown = JE.helpers?.getItemCached
                ? await JE.helpers.getItemCached(itemId)
                : await client?.getItem?.(client.getCurrentUserId(), itemId);
            throwIfAborted(signal);
            times = 0;
            return hasItemType(item, type);
        } catch (error) {
            // (Left, or asked anew, while the question was on its way.)
            if (signal.aborted) times = 0;
            if (isAbortError(error)) throw error;
            const wait = isAway(error) && !signal.aborted ? ASK_AGAIN[times] : undefined;
            let asking = false;
            const timer = wait === undefined ? undefined : window.setTimeout(() => { asking = true; times++; render(); }, wait);
            signal.addEventListener('abort', () => { clearTimeout(timer); if (!asking) times = 0; }, { once: true });
            return false;
        }
    };
}
/** A lookup for what a section is about: null when it is refused. Without an answer nobody knows, and the section says so. */
export async function lookUp<T>(signal: AbortSignal, fetch: () => Promise<T | null>): Promise<T | null> {
    try {
        throwIfAborted(signal);
        const value = await fetch();
        throwIfAborted(signal);
        return value;
    } catch (error) {
        if (isAbortError(error) || isAway(error)) throw error;
        return null;
    }
}
