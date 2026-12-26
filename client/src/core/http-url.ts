/**
 * The client's one rule for a web address: it parses and its scheme is http or https. A configured or received address
 * is checked with this before it becomes a link: escaping alone does not stop `javascript:`, and the URL parser also
 * sees through the control characters a scheme can be hidden with. A relative address counts when `base` is given.
 */
export function parseHttpUrl(value: string, base?: string): URL | null {
    try {
        const url = new URL(value, base);
        return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
    } catch {
        return null;
    }
}

/** The address when it is one of this site or its subdomains: a link under a site's name leads there, whoever sent it. */
export function addressOn(site: string, value: unknown): string | null {
    const url = typeof value === 'string' ? parseHttpUrl(value) : null;
    return url && (url.hostname === site || url.hostname.endsWith(`.${site}`)) ? value as string : null;
}

/** An address of the page's own server, relative or whole. `//host` and `/\host` begin with a slash and lead elsewhere. */
export const isOwnAddress = (value: string): boolean => parseHttpUrl(value, window.location.href)?.origin === window.location.origin;
