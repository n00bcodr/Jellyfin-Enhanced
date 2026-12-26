import { api, currentUserId, hasApi } from './host';
import type { DetailsSession, ItemCacheHelper } from './host';
import { decodeDetailsItem } from './wire';
import type { DetailsItem } from './wire';
import { visibleDetailPage } from '../shared/details-drawn';

// Not the rest of that module: the first page of a session loads this one, and only details pages place anything.
export { visibleDetailPage };

/** The `id` query parameter of the current SPA route, or null. */
export function hashItemId(hash: string = window.location.hash): string | null {
    try {
        return new URLSearchParams(hash.split('?')[1] ?? '').get('id');
    } catch {
        return null;
    }
}

/**
 * Looks an item up through the shared short-TTL cache (one request per item
 * for every details module) or, before helpers load, straight from Jellyfin.
 * `withUser` preserves which legacy call sites passed `{ userId }`.
 */
export function lookupItem(helpers: ItemCacheHelper | undefined, itemId: string, withUser: boolean, userId: string | null = currentUserId()): Promise<unknown> {
    if (helpers?.getItemCached) {
        return withUser ? helpers.getItemCached(itemId, { userId }) : helpers.getItemCached(itemId);
    }
    return api().getItem(userId, itemId);
}
export async function lookupDetailsItem(helpers: ItemCacheHelper | undefined, itemId: string, withUser: boolean, userId: string | null = currentUserId()): Promise<DetailsItem | null> {
    return decodeDetailsItem(await lookupItem(helpers, itemId, withUser, userId));
}
/**
 * Whether asynchronous work started for one details visit may still write.
 * Jellyfin can reuse one view element for the next item and swaps signed-in
 * users without reloading, so a result is applied only while the route still
 * names the same item, the same page is the visible one, and neither the
 * session epoch nor the signed-in user changed.
 */
export interface DetailsLease { readonly itemId: string; readonly page: Element; current(): boolean }
export function detailsLease(session: DetailsSession | undefined, itemId: string, page: Element): DetailsLease {
    const sameSession = sessionLease(session);
    return {
        itemId, page,
        current: () => sameSession()
            && hashItemId() === itemId
            && page.isConnected
            && visibleDetailPage() === page
    };
}
/** Session-only lease, for work that is not tied to one page. */
export function sessionLease(session: DetailsSession | undefined): () => boolean {
    const epoch = session?.getEpoch();
    const userId = currentUserId();
    const client = api();
    const root = client.getUrl('/');
    const token = client.accessToken();
    return () => hasApi() && api() === client && client.getUrl('/') === root && client.accessToken() === token
        && (!session || epoch === undefined || session.isCurrent(epoch)) && currentUserId() === userId;
}

/** Removes the first matching section in the page (or visible page / document). */
export function removeFirst(page: ParentNode | null | undefined, selector: string): void {
    const root: ParentNode = page || visibleDetailPage() || document;
    const section = root.querySelector(selector);
    section?.parentNode?.removeChild(section);
}
