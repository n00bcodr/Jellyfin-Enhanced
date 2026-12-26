/**
 * The one reading of a stored bookmark document, for the loader (start of a session) and for the re-read after a save
 * conflict (features/bookmarks/host.ts). The server stores a record's own fields in PascalCase and the page uses
 * camelCase, so only those are renamed: record ids, unknown fields and what they hold stay exactly as stored.
 */
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const BOOKMARK_FIELDS = ['itemId', 'tmdbId', 'tvdbId', 'mediaType', 'name', 'timestamp', 'label', 'createdAt', 'updatedAt', 'syncedFrom', 'seasonNumber', 'episodeNumber', 'progress'];

/** Throws when the text is no JSON or its records are no dictionary: a page never shows that as "no bookmarks". */
export function decodeBookmarkDocument(text: string): { bookmarks: Record<string, unknown>; [field: string]: unknown } {
    const document: unknown = JSON.parse(text);
    const fields = isObject(document) ? document : {};
    const records = Object.entries(fields).find(([key]) => key.toLowerCase() === 'bookmarks')?.[1] ?? {};
    if (!isObject(records)) throw new Error('Invalid bookmarks');
    return {
        ...fields,
        bookmarks: Object.fromEntries(Object.entries(records).map(([id, record]) => [id, isObject(record)
            ? Object.fromEntries(Object.entries(record).map(([key, value]) => [
                BOOKMARK_FIELDS.find(f => f.toLowerCase() === key.toLowerCase() && (key.slice(1) === f.slice(1) || !(f in record || f.charAt(0).toUpperCase() + f.slice(1) in record))) ?? key,
                value
            ]))
            : record]))
    };
}
