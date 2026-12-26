/** Jellyfin item ids as the progress routes and the page write them: with or without dashes, in either case. */

const LIBRARY_ID = /^[0-9a-f]{32}$/;

/** An item id in one form (lower case, no dashes), or '' for anything that is not text. */
export function norm(id: unknown): string {
    return typeof id === 'string' ? id.replace(/-/g, '').toLowerCase() : '';
}

/** A Jellyfin library item id in one form (32 hex digits), or null. */
export function libraryId(id: unknown): string | null {
    const normalised = norm(id);
    return LIBRARY_ID.test(normalised) ? normalised : null;
}
