export { isSafeTmdbImagePath as isPosterPath, tmdbImage } from '../../../../core/tmdb-image';

/**
 * A trailer's page on an external site, checked without rewriting it (signed paths, queries and fragments stay as
 * sent): http(s), no credentials, port-less host or a port, no control characters or broken escapes, and a public DNS
 * name rather than a literal address or a local alias.
 */
export function isExternalTrailerUrl(value: unknown): value is string {
    if (typeof value !== 'string' || !/^https?:\/\/[^/?#]+/i.test(value)
        || /[\s\x00-\x1f\x7f\\<>"`]|%(?![\da-f]{2})/i.test(value)) return false;
    const authority = value.split(/[/?#]/)[2] ?? '';
    if (/[@%]|:$/.test(authority)) return false;
    try {
        const { hostname } = new URL(value);
        return hostname.length <= 253 && !/\.(?:localhost|local|internal|lan|\d+)$/.test(hostname)
            && hostname.includes('.') && hostname.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
    } catch {
        return false;
    }
}

/** The id of a YouTube video: the only part of a trailer that reaches YouTube's address. */
export function isYouTubeVideoId(value: unknown): value is string {
    return typeof value === 'string' && /^[A-Za-z0-9_-]{11}$/.test(value);
}

/** The attributes of a link out of the app, to a new window. Not for the TV layout, whose app has only the one window. */
export function externalLinkAttrs(href: string, escapeHtml: (value: string) => string): string {
    return `href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer"`;
}

/** The hash route of a Jellyfin item; relative to the page, so it keeps any server base path. */
export function detailsHref(itemId: string): string {
    return `#!/details?id=${encodeURIComponent(itemId)}`;
}

/** Seerr's own page for a title. The base can carry a sub-path, which `new URL` would drop. */
export function seerrPage(base: string, mediaType: string, tmdbId: string | number): string {
    return `${base}/${mediaType}/${tmdbId}`;
}
