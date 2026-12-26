/** The address mappings of the *arr services, Bazarr and Shoko (Seerr reads its own, features/seerr/core/api.ts: there a line
 * may have more parts after the second, and a mapping to nothing falls back to the configured address). */
export interface UrlMapping { jellyfinUrl: string; arrUrl: string }
/** `jellyfinUrl|arrUrl` lines; any other line is left out. */
export function parseUrlMappings(mappingsString: string | undefined): UrlMapping[] {
    const mappings: UrlMapping[] = [];
    if (!mappingsString) return mappings;
    for (const line of mappingsString.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const parts = trimmed.split('|').map(part => part.trim());
        const [jellyfinUrl, arrUrl] = parts;
        if (parts.length === 2 && jellyfinUrl && arrUrl) mappings.push({ jellyfinUrl, arrUrl });
    }
    return mappings;
}
/**
 * The service's URL for the address Jellyfin is being accessed through: a mapped one without its trailing slash, else
 * `defaultUrl` as it is. The scheme is not checked here; the code that makes the link does that.
 */
export function mappedUrl(mappings: readonly UrlMapping[], defaultUrl: string | undefined | null, serverAddress: string): string | null {
    if (!defaultUrl) return null;
    const currentUrl = serverAddress.replace(/\/+$/, '').toLowerCase();
    for (const mapping of mappings) {
        if (currentUrl === mapping.jellyfinUrl.replace(/\/+$/, '').toLowerCase()) return mapping.arrUrl.replace(/\/$/, '');
    }
    return defaultUrl;
}
