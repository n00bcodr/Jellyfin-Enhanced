import { libraryId } from './ids';

/** The details page's address (`#/details?id=…&serverId=…`). */

/** The parameters of the address shown now. */
export function addressParams(): URLSearchParams {
    return new URLSearchParams((window.location.hash || '').split('?')[1] ?? '');
}

/** The item of the details page in the address, or null on any other page. */
export function addressItem(): string | null {
    return /details/i.test(window.location.hash || '') ? libraryId(addressParams().get('id')) : null;
}

/** Shows another item in the page's history entry (Back goes where it went before), keeping the address's server and context. */
export function replaceAddressItem(id: string, serverId: string | undefined): void {
    const params = addressParams();
    params.set('id', id);
    if (!params.get('serverId') && serverId) params.set('serverId', serverId);
    const route = (window.location.hash || '').split('?')[0] || '#/details';
    window.location.replace(`${route}?${params.toString()}`);
}
