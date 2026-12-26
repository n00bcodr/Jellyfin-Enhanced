/**
 * Brings files past the copies the browser has kept of them. A web page that came in their place, from a proxy or a filter, is
 * kept like the file itself, and would come again with every load of the page. Fails when one of them cannot be had.
 */
export async function fetchPastKept(addresses: readonly string[]): Promise<void> {
    for (const response of await Promise.all(addresses.map(address => fetch(address, { cache: 'reload' })))) {
        if (!response.ok) throw new Error(`HTTP ${response.status} for ${response.url}`);
    }
}
