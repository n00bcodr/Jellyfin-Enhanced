import type { RandomSettings } from './host';
import type { DetailsItem } from './wire';

// Lucide dice-1..dice-6 faces, 24px to match the header's other icons: where each has its dots.
const DOTS: readonly (readonly (readonly [number, number])[])[] = [[[12, 12]], [[15, 9], [9, 15]], [[16, 8], [12, 12], [8, 16]], [[16, 8], [8, 8], [8, 16], [16, 16]],
    [[16, 8], [8, 8], [8, 16], [16, 16], [12, 12]], [[16, 8], [16, 12], [16, 16], [8, 8], [8, 12], [8, 16]]];
export const DICE_FACES: readonly string[] = DOTS.map(dots => '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="je-dice-icon">'
    + `<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/>${dots.map(([x, y]) => `<path d="M${Number(x)} ${Number(y)}h.01"/>`).join('')}</svg>`);

/** A random dice face index, optionally excluding one (to avoid repeats). */
export function randomDiceFace(random: () => number, excludeIndex?: number): number {
    let face: number;
    do { face = Math.floor(random() * DICE_FACES.length); } while (face === excludeIndex);
    return face;
}

// Containers the button can be scoped to.
const CONTAINER_TYPES: readonly string[] = ['Playlist', 'BoxSet'];
export function isContainer(item: DetailsItem | null): item is DetailsItem {
    return item !== null && item.Type !== undefined && CONTAINER_TYPES.includes(item.Type);
}

/**
 * Item types the user opted into, as an IncludeItemTypes value. Inside a
 * container, episodes count as "shows" so an episode playlist is not empty.
 */
function includeItemTypes(settings: RandomSettings, inContainer: boolean): string {
    const types: string[] = [];
    if (settings.randomIncludeMovies) types.push('Movie');
    if (settings.randomIncludeShows) types.push('Series', ...(inContainer ? ['Episode'] : []));
    return types.join(',');
}

/**
 * Candidate query path: a container's direct children, else the whole library. The server picks among unwatched
 * titles only: 100 random ones of a mostly watched library may hold none. It need not count them all: that takes a
 * large library longer than finding them.
 */
export function candidatesPath(userId: string, settings: RandomSettings, parentId: string | null): string {
    const scope = parentId ? `ParentId=${encodeURIComponent(parentId)}` : 'Recursive=true';
    const unwatched = settings.randomUnwatchedOnly ? '&Filters=IsUnplayed' : '';
    return `/Items?userId=${userId}&IncludeItemTypes=${includeItemTypes(settings, !!parentId)}&${scope}${unwatched}&SortBy=Random&Limit=100&Fields=ExternalUrls&EnableTotalRecordCount=false`;
}

/** Series need unplayed episodes; everything else must simply not be played. */
export function filterUnwatched(settings: RandomSettings, items: DetailsItem[]): DetailsItem[] {
    if (!settings.randomUnwatchedOnly) return items;
    return items.filter(item => item.Type === 'Series'
        ? (item.UnplayedItemCount ?? 0) > 0
        : !item.Played);
}

/** The same entries in random order. */
export function shuffled<T>(entries: readonly T[], random: () => number): T[] {
    const left = [...entries], drawn: T[] = [];
    while (left.length) drawn.push(...left.splice(Math.floor(random() * left.length), 1));
    return drawn;
}

/** Details route for an item, with the server id when known. */
export function detailsRoute(itemId: string, serverId: string): string {
    return `/details?id=${itemId}${serverId ? `&serverId=${serverId}` : ''}`;
}
