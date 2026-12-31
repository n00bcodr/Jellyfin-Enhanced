/** @file The genres, age ratings and tags an administrator can choose from: those of every library on the server. */
import type { AdminApiClient } from './host';

const member = (value: unknown, key: string): unknown => (value && typeof value === 'object' ? Reflect.get(value, key) : undefined);

/**
 * Each list sorted, a name once however it is written. Asked library by library: without one Jellyfin 12 answers
 * Items/Filters with empty lists, and its Items/Filters2 knows no age ratings and leaves out the libraries the
 * administrator's own account does not see. Rejects when a library does not answer: the lists would look whole.
 * @param folders The answer of Library/VirtualFolders.
 * @param types Only of these item types.
 */
export async function libraryFilters(client: AdminApiClient, folders: unknown, types: readonly string[] = []): Promise<{ genres: string[]; ratings: string[]; tags: string[] }> {
    if (!Array.isArray(folders)) throw new TypeError('The library list is not an array');
    // A library Jellyfin has not read yet has no id, and nothing in it.
    const libraries = folders.map((folder: unknown) => member(folder, 'ItemId')).filter(Boolean).map(String);
    const answers = await Promise.all(libraries.map((ParentId) => client.getJSON(client.getUrl('Items/Filters', { userId: client.getCurrentUserId?.(), ParentId, IncludeItemTypes: types.join(',') }))));
    const names = (key: string): string[] => {
        const found = new Map<string, string>();
        for (const answer of answers) {
            const list = member(answer, key);
            for (const value of Array.isArray(list) ? list : []) {
                const name = String(value || '').trim();
                if (name && !found.has(name.toLowerCase())) found.set(name.toLowerCase(), name);
            }
        }
        return Array.from(found.values()).sort((a, b) => a.localeCompare(b));
    };
    return { genres: names('Genres'), ratings: names('OfficialRatings'), tags: names('Tags') };
}
