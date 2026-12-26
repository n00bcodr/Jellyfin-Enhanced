/** @file Bookmarks of one title stored under several item ids (Find Duplicates), and what merging them copies. */
import { normalizeMediaType } from './domain';
import type { BookmarkMap, Details, IdentifiedBookmark } from './types';

type ItemGroups = Record<string, IdentifiedBookmark[]>;
export interface DuplicateGroup { itemGroups: ItemGroups; totalBookmarks: number; name: string }
/** Whether the server has an item: `unknown` when it could not be asked. */
export type ItemState = 'present' | 'missing' | 'unknown';

/** Finds the titles (same TMDB/TVDB number, kind and episode) with bookmarks under more than one item id. */
export function findDuplicateBookmarks(bookmarks: BookmarkMap): DuplicateGroup[] {
  const records = Object.entries(bookmarks).flatMap(([id, bm]) => {
    // Episodes share their series' TMDB number, so the episode is part of the key; records from before episodes were
    // stored are matched by the number alone.
    const episode = bm.episodeNumber != null ? `:s${bm.seasonNumber ?? 'x'}e${bm.episodeNumber}` : '';
    const kind = bm.mediaType ? normalizeMediaType(bm.mediaType) : '';
    return [bm.tmdbId ? `tmdb:${bm.tmdbId}` : '', bm.tvdbId ? `tvdb:${bm.tvdbId}` : ''].filter(Boolean)
      .map(provider => ({ number: provider + episode, kind, episode, bookmark: { ...bm, id } }));
  });
  // Providers number movies and series separately. A record without a stored kind joins the only kind with its number.
  const kinds = new Map<string, Set<string>>();
  for (const { number, kind } of records) if (kind) kinds.set(number, (kinds.get(number) ?? new Set()).add(kind));
  const byTitle = new Map<string, { episode: string; items: Map<string, IdentifiedBookmark[]> }>();
  for (const { number, kind, episode, bookmark } of records) {
    const known = [...kinds.get(number) ?? []];
    const key = `${kind || (known.length === 1 ? known[0] : '')}:${number}`;
    const title = byTitle.get(key) ?? { episode, items: new Map<string, IdentifiedBookmark[]>() };
    byTitle.set(key, title);
    title.items.set(bookmark.itemId, [...title.items.get(bookmark.itemId) ?? [], bookmark]);
  }
  // A title with both provider ids is found twice: one group per set of item ids.
  const groups = new Map<string, Map<string, Map<string, IdentifiedBookmark>>>();
  for (const { episode, items } of byTitle.values()) {
    if (items.size < 2) continue;
    const key = JSON.stringify([episode, [...items.keys()].sort()]);
    const group = groups.get(key) ?? new Map<string, Map<string, IdentifiedBookmark>>();
    groups.set(key, group);
    for (const [itemId, list] of items) group.set(itemId, new Map([...group.get(itemId) ?? [], ...list.map(bm => [bm.id, bm] as const)]));
  }
  return [...groups.values()].map(group => {
    const itemGroups: ItemGroups = Object.assign(Object.create(null), Object.fromEntries([...group].map(([itemId, list]) => [itemId, [...list.values()]])));
    const all = Object.values(itemGroups).flat();
    return { itemGroups, totalBookmarks: all.length, name: all[0]?.name || '' };
  });
}

/** An episode by its number. What its bookmark calls it may be what the Spoiler Guard hides now, so only the server's name is shown. */
const episodeNumber = ({ seasonNumber, episodeNumber }: Partial<Details>): string =>
  seasonNumber == null && episodeNumber == null ? '' : `S${seasonNumber ?? '?'}:E${episodeNumber ?? '?'}`;

/**
 * What to call a bookmarked item. A film, and what is gone, as its bookmark does; anything else as the server does now, and by
 * its number while that says nothing: the second file of an episode, an extra, and what has no kind stored may carry the
 * episode's title too.
 */
export const bookmarkName = (bookmark: Partial<Details>, now: string | null | undefined, gone: boolean): string =>
  gone || normalizeMediaType(bookmark.mediaType) === 'movie' ? bookmark.name || now || '' : now || episodeNumber(bookmark);

/** What to call a group. `names`: of the items that are there. */
export function groupName({ itemGroups, name }: DuplicateGroup, names: Map<string, string>, states: Map<string, ItemState>): string {
  const itemIds = Object.keys(itemGroups), bookmark = Object.values(itemGroups)[0]?.[0];
  return bookmark ? bookmarkName(bookmark, itemIds.map(id => names.get(id)).find(Boolean), itemIds.every(id => states.get(id) === 'missing')) : name;
}

/** The primary version is the first item the server still has, listed first; null when none is known to be there. */
export function orderVersions(itemIds: string[], states: Map<string, ItemState>): { itemIds: string[]; primaryItemId: string | null } {
  const primaryItemId = itemIds.find(id => states.get(id) === 'present') ?? null;
  return { primaryItemId, itemIds: primaryItemId === null ? itemIds : [primaryItemId, ...itemIds.filter(id => id !== primaryItemId)] };
}

export const itemState = (itemId: string, primaryItemId: string | null, states: Map<string, ItemState>): ItemState | 'primary' =>
  itemId === primaryItemId ? 'primary' : states.get(itemId) ?? 'unknown';

/** The other versions' bookmarks the primary does not have yet (same time and label), each once. */
export function recordsToMerge(itemGroups: ItemGroups, primaryItemId: string): IdentifiedBookmark[] {
  const mark = (bm: IdentifiedBookmark) => JSON.stringify([bm.timestamp, bm.label || '']);
  const seen = new Set((itemGroups[primaryItemId] ?? []).map(mark));
  return Object.entries(itemGroups).flatMap(([itemId, list]) => itemId === primaryItemId ? [] : list)
    .filter(bm => !seen.has(mark(bm)) && !!seen.add(mark(bm)));
}
