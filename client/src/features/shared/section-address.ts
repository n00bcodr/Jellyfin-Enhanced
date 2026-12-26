// What a details or list page's address names: the item, or the genre, studio or tag the list is of. The Seerr
// discovery sections read their page with these, and so does the component loader, which loads the sections for
// exactly the pages they draw on (client/src/bootstrap/loader/route.ts).
function hashParams(hash: string): URLSearchParams | null {
    // (The query ends where the page's own fragment starts, see seerr/discovery/address.ts.)
    try { return new URLSearchParams((hash.split('?')[1] || '').split('#')[0]); }
    catch { return null; }
}
export function parseDetailId(hash: string): string | null {
    if (!hash.includes('/details') || !hash.includes('id=')) return null;
    return hashParams(hash)?.get('id') ?? null;
}
export function parseListParam(hash: string, param: string): string | null {
    if (!hash.includes('/list') || !hash.includes(`${param}=`)) return null;
    return hashParams(hash)?.get(param) ?? null;
}
/** URLSearchParams already decoded the value; a literal `%` must not lose the tag page. */
export function parseTagName(hash: string): string | null {
    if (!hash.includes('/list') || !hash.includes('type=tag') || !hash.includes('tag=')) return null;
    const params = hashParams(hash);
    if (params?.get('type') !== 'tag') return null;
    const tag = params.get('tag') || '';
    try { return decodeURIComponent(tag); }
    catch { return tag; }
}
