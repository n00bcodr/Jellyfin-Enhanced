/** @file A person's bookmarks: read, matched with a title, and changed. A change shows at once and is saved behind that (changes.ts). */
import { bookmarkOperation, inTime, lease, readItems, type BookmarkApiClient, type BookmarkHost } from './host';
import { createChanges } from './changes';
import { formatTimestamp, normalizeMediaType } from './domain';
import { askForItems } from './item-answers';
import type { Bookmark, BookmarkMap, Details, IdentifiedBookmark, Owner } from './types';
export function createBookmarkState(JE: BookmarkHost, getApi: () => BookmarkApiClient, getCurrentItemData: () => {itemId: string} | null, keep: (release: unknown) => void) {
 const logPrefix = '🪼 Jellyfin Enhanced: Bookmarks:';
  const change = createChanges(JE, getApi, keep);
  const recordsNow = (): BookmarkMap => JE.userConfig?.bookmark?.bookmarks ?? {};

  /**
   * New bookmark data structure:
   * {
   *   "unique-bookmark-id": {
   *     itemId: "jellyfin-item-id",
   *     tmdbId: "12345",
   *     tvdbId: "67890",
   *     mediaType: "movie" | "tv",
   *     name: "Item Name",
   *     timestamp: 123.45,
   *     label: "Epic scene" (optional),
   *     createdAt: ISO date string,
   *     updatedAt: ISO date string
   *   }
   * }
   */

  /**
   * Get current video item data (similar to osd-rating.js)
   */
  let itemDetailsCache: {owner: Owner; epoch: number; itemId: string; data: Details | null; pending: Promise<Details | null> | null} | null = null;

  /** What the server calls an item may be another name now. (A read under way fills only its own entry.) */
  const forgetItemDetails = (): void => { itemDetailsCache = null; };

  /** What was asked about this item for the signed-in user, if it was the last one asked for. */
  function knownDetails(itemId: string): Details | null {
    const cache = itemDetailsCache;
    return cache && cache.itemId === itemId && cache.owner === JE.userConfig && cache.epoch === (JE.session?.getEpoch() ?? 0) ? cache.data : null;
  }

  /**
   * Fetch full item details including TMDB/TVDB IDs (the last item's are kept)
   */
  async function fetchItemDetails(itemId: string): Promise<Details | null> {
    const owner = JE.userConfig;
    const epoch = JE.session ? JE.session.getEpoch() : 0;
    if (!itemDetailsCache || itemDetailsCache.owner !== owner
        || itemDetailsCache.epoch !== epoch || itemDetailsCache.itemId !== itemId) {
      itemDetailsCache = { owner, epoch, itemId, data: null, pending: null };
    }
    // Keep each in-flight lookup attached to its original owner and item.
    const cache = itemDetailsCache;
    if (cache.itemId === itemId && cache.data) {
      return cache.data;
    }

    if (cache.pending && cache.itemId === itemId) {
      return cache.pending;
    }

    const fetchPromise = (async () => {
      try {
        const userId = getApi().getCurrentUserId?.();
        if (!userId) return null;

        const result = readItems(await inTime(getApi().ajax({
          type: 'GET',
          url: getApi().getUrl('/Items', {
            userId,
            Ids: itemId,
            Fields: 'ProviderIds,Type,Name,SeriesId,ParentIndexNumber,IndexNumber'
          }),
          dataType: 'json'
        })));

        if (JE.userConfig !== owner || (JE.session && !JE.session.isCurrent(epoch))) return null;
        const item = result[0];
        if (!item) return null;

        // For episodes/seasons, also get series TMDB/TVDB
        let sourceItem = item;
        if ((item.Type === 'Season' || item.Type === 'Episode') && item.SeriesId) {
          try {
            const seriesResult = readItems(await inTime(getApi().ajax({
              type: 'GET',
              url: getApi().getUrl('/Items', {
                userId,
                Ids: item.SeriesId,
                Fields: 'ProviderIds,Type,Name'
              }),
              dataType: 'json'
            })));
            const seriesItem = seriesResult[0];
            if (seriesItem) {
              // TMDB has no per-episode ID, so fall back to the series' ID. TVDB does
              // have a unique per-episode ID, so prefer the episode's own.
              sourceItem = {
                ...item,
                ProviderIds: {
                  ...(item.ProviderIds || {}),
                  Tmdb: seriesItem.ProviderIds?.Tmdb || item.ProviderIds?.Tmdb,
                  Tvdb: item.ProviderIds?.Tvdb || seriesItem.ProviderIds?.Tvdb
                }
              };
            }
          } catch (e) {
            console.warn(`${logPrefix} Failed to fetch series info:`, e);
          }
        }

        const tmdbId = sourceItem.ProviderIds?.Tmdb || null;
        const tvdbId = sourceItem.ProviderIds?.Tvdb || null;
        const mediaType = item.Type === 'Movie' ? 'movie'
          : (item.Type === 'Series' || item.Type === 'Episode' || item.Type === 'Season') ? 'tv'
          : (item.Type || '').toString().toLowerCase();

        // tmdbId is series-level for episodes, so track season/episode too for fallback matching.
        const seasonNumber = item.Type === 'Episode' ? (item.ParentIndexNumber ?? null) : null;
        const episodeNumber = item.Type === 'Episode' ? (item.IndexNumber ?? null) : null;

        const details = {
          itemId: item.Id,
          tmdbId,
          tvdbId,
          mediaType,
          name: item.Name || '',
          type: item.Type,
          seasonNumber,
          episodeNumber
        };

        if (JE.userConfig !== owner || (JE.session && !JE.session.isCurrent(epoch))) return null;
        cache.data = details;
        return details;
      } catch (e) {
        console.warn(`${logPrefix} Error fetching item details:`, e);
        return null;
      } finally {
        cache.pending = null;
      }
    })();

    cache.itemId = itemId;
    cache.pending = fetchPromise;
    return fetchPromise;
  }

  /**
   * Generate unique bookmark ID
   */
  function generateBookmarkId() {
    return `bm_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  /**
   * Find bookmarks for current item (by itemId or TMDB/TVDB fallback)
   * Returns both exact matches and provider ID matches separately, and both in `bookmarks`: the ones of a file that was
   * replaced stay in sight when the new one has its own, except those that are on it too.
   * @param mediaType The item's: providers number movies and series separately, so an equal number of another kind is
   *   another title. A record without a stored kind matches either.
   */
  function findBookmarksForItem(itemId: string, tmdbId?: string | null, tvdbId?: string | null, seasonNumber: number | null = null, episodeNumber: number | null = null, mediaType: string | null = null) {
    const allBookmarks = recordsNow();
    const exactMatches: IdentifiedBookmark[] = [];
    const providerMatches: IdentifiedBookmark[] = [];
    // tmdbId is series-level for episodes, so fallback matching must also require the
    // same episode number or it pulls in bookmarks from unrelated episodes.
    const isEpisode = episodeNumber !== null;

    for (const [bookmarkId, bookmark] of Object.entries(allBookmarks)) {
      // Skip invalid bookmarks
      if (typeof bookmark !== 'object' || bookmark === null) continue;

      // Direct itemId match (preferred)
      if (bookmark.itemId === itemId) {
        exactMatches.push({ ...bookmark, id: bookmarkId, exactMatch: true });
        continue;
      }

      if (mediaType && bookmark.mediaType && normalizeMediaType(bookmark.mediaType) !== normalizeMediaType(mediaType)) continue;

      // Only bookmarks with episode metadata get the stricter check; legacy bookmarks
      // (no episodeNumber) fall back to the old provider-only matching behavior.
      if (isEpisode && bookmark.episodeNumber != null) {
        const bookmarkIsSameEpisode = bookmark.episodeNumber === episodeNumber
          && (bookmark.seasonNumber ?? null) === (seasonNumber ?? null);
        if (!bookmarkIsSameEpisode) continue;
      }

      // Fallback: TMDB/TVDB match (different item ID)
      if (tmdbId && bookmark.tmdbId === tmdbId) {
        providerMatches.push({ ...bookmark, id: bookmarkId, exactMatch: false });
        continue;
      }

      if (tvdbId && bookmark.tvdbId === tvdbId) {
        providerMatches.push({ ...bookmark, id: bookmarkId, exactMatch: false });
      }
    }

    // A copy has the creation time of its original. Where an old original has none, it is taken for copied when the title has one
    // from there with its label. That the title has others from there says nothing about a bookmark that was made since.
    const isCopied = (old: IdentifiedBookmark) => exactMatches.some(own => (old.createdAt ? own.createdAt === old.createdAt : !!own.syncedFrom && own.syncedFrom === old.itemId && (own.label || '') === (old.label || ''))
      || (own.timestamp === old.timestamp && (own.label || '') === (old.label || '')));
    const bookmarks = [...exactMatches, ...providerMatches.filter(old => !isCopied(old))];
    const hasIdMismatch = exactMatches.length === 0 && providerMatches.length > 0;

    return { bookmarks, hasIdMismatch, exactMatches, providerMatches };
  }

  /**
   * Add a new bookmark. It shows at once, also while the item's details are still being asked for.
   * @param itemId The item it is of; the playing one when it is left out.
   * @returns Null when there is no item, nothing could be found out about it, or the user changed; rejects when the save fails.
   */
  async function addBookmark(timestamp: number, label = '', itemId: string | null = getCurrentItemData()?.itemId ?? null): Promise<IdentifiedBookmark | null> {
    if (!Number.isFinite(timestamp) || timestamp < 0) throw new Error('Invalid bookmark timestamp');
    if (!itemId) {
      JE.toast(JE.t('toast_bookmark_no_item'), 3000, { failed: true });
      return null;
    }
    const id = generateBookmarkId(), now = new Date().toISOString();
    let details = knownDetails(itemId);
    try {
      return await change<IdentifiedBookmark | null>({
        reason: 'add',
        operations: () => [bookmarkOperation('create', id, {
          itemId: details?.itemId || itemId,
          tmdbId: details?.tmdbId || '',
          tvdbId: details?.tvdbId || '',
          mediaType: details?.mediaType || '',
          name: details?.name || '',
          timestamp,
          label: label || '',
          createdAt: now,
          updatedAt: now,
          syncedFrom: '',
          seasonNumber: details?.seasonNumber ?? null,
          episodeNumber: details?.episodeNumber ?? null
        })],
        before: details ? undefined : async () => {
          details = await fetchItemDetails(itemId);
          if (!details) throw new Error('No details of the item');
        },
        result: records => identified(records, id),
        nothing: () => null,
        failure: () => details ? 'toast_bookmark_save_failed' : 'toast_bookmark_fetch_failed'
      });
    } catch (e) {
      if (!details) return null;
      console.error(`${logPrefix} Failed to save bookmark:`, e);
      throw e;
    }
  }
  function identified(records: BookmarkMap, id: string): IdentifiedBookmark | null {
    const record = records[id];
    return record ? { ...record, id } : null;
  }

  /**
   * Update an existing bookmark
   * @returns False when the save failed, which was said, and the record is as it was; null when there is none (any more), or
   *   the user changed.
   */
  async function updateBookmark(bookmarkId: string, updates: Partial<Bookmark>): Promise<boolean | null> {
    if (updates.timestamp !== undefined && (!Number.isFinite(updates.timestamp) || updates.timestamp < 0)) return false;
    try {
      return await change<boolean | null>({
        reason: 'update',
        operations: records => {
          const original = records[bookmarkId];
          return original ? [bookmarkOperation('edit', bookmarkId, updates, original.itemId)] : null;
        },
        result: () => true,
        nothing: () => {
          console.warn(`${logPrefix} Bookmark not found:`, bookmarkId);
          return null;
        },
        failure: () => 'toast_bookmark_save_failed'
      });
    } catch (e) {
      console.error(`${logPrefix} Failed to update bookmark:`, e);
      return false;
    }
  }

  /**
   * Delete a bookmark.
   * @param {string} bookmarkId - The bookmark record ID.
   * @returns {Promise<boolean|null>} true once the deletion is saved; false when the save
   *   failed and the record was restored; null when there was nothing to delete (already
   *   gone, e.g. a double-clicked delete, or the user changed).
   */
  async function deleteBookmark(bookmarkId: string): Promise<boolean | null> {
    try {
      return await change<boolean | null>({
        reason: 'delete',
        operations: records => {
          const original = records[bookmarkId];
          return original ? [bookmarkOperation('delete', bookmarkId, undefined, original.itemId)] : null;
        },
        result: () => true,
        nothing: () => {
          console.warn(`${logPrefix} Bookmark not found:`, bookmarkId);
          return null;
        },
        failure: () => 'toast_bookmark_delete_failed'
      });
    } catch (e) {
      console.error(`${logPrefix} Failed to delete bookmark:`, e);
      return false;
    }
  }

  /**
   * Delete every bookmark of the current user, queued behind the user's other mutations.
   * @returns {Promise<boolean>} true once saved; false if the user changed before it ran.
   *   Rejects after restoring the previous bookmarks when the save fails.
   */
  async function deleteAllBookmarks(): Promise<boolean> {
    try {
      return await change<boolean>({
        reason: 'delete-all',
        operations: () => [bookmarkOperation('delete-all')],
        result: () => true,
        nothing: () => false,
        failure: () => 'bookmark_delete_failed'
      });
    } catch (e) {
      console.error(`${logPrefix} Failed to delete all bookmarks:`, e);
      throw e;
    }
  }

  /**
   * Sync bookmarks from old item ID to new item ID.
   * Creates duplicates with the new item ID and keeps the old ones, unless
   * `replaceOriginals` is set: then the old records are removed in the same save,
   * and a failed save restores them along with removing the new copies.
   * @param {Array<{id?: string}>} oldBookmarks - Bookmarks to copy, with their record IDs.
   * @param {object} newItemDetails - Item fields for the copies, as far as they are known now.
   * @param {number} [timeOffset=0] - Seconds added to each copied timestamp.
   * @param {{replaceOriginals?: boolean, complete?: () => Promise<Details>, failure?: string}} [options] `complete` asks
   *   for the rest of the item's fields before the save; `failure` is the text for a save that failed.
   * @returns {Promise<Array<object>>} The new bookmarks; rejects if the save fails.
   */
  async function syncBookmarks(oldBookmarks: IdentifiedBookmark[], newItemDetails: Details, timeOffset = 0, { replaceOriginals = false, complete, failure = 'bookmark_merge_failed' }: {replaceOriginals?: boolean; complete?: () => Promise<Details>; failure?: string} = {}): Promise<IdentifiedBookmark[]> {
    if (!Number.isFinite(timeOffset)) throw new Error('Invalid bookmark offset');
    if (oldBookmarks.some(bookmark => !bookmark.id)) throw new Error('Stored bookmark identity required for copying');
    // What was on screen can predate an edit that was saved since: a record that is gone or belongs to another item now cannot be moved.
    const selection = oldBookmarks.map(({ id, itemId }) => ({ id, itemId, copyId: generateBookmarkId() }));
    let target = newItemDetails;
    try {
      return await change<IdentifiedBookmark[]>({
        reason: 'sync',
        operations: records => selection.map(({ id, itemId, copyId }) => {
          const current = records[id];
          if (!current || current.itemId !== itemId) throw new Error('Bookmark selection changed before sync');
          if (!Number.isFinite(current.timestamp) || !Number.isFinite(current.timestamp + timeOffset)) throw new Error('Invalid bookmark offset');
          return {...bookmarkOperation(replaceOriginals ? 'replace' : 'copy', copyId, {
            itemId: target.itemId, tmdbId: target.tmdbId ?? null, tvdbId: target.tvdbId ?? null, mediaType: target.mediaType ?? '',
            name: target.name ?? '', seasonNumber: target.seasonNumber ?? null, episodeNumber: target.episodeNumber ?? null
          }, itemId), SourceId: id, Offset: timeOffset};
        }),
        before: complete && (async () => { target = await complete(); }),
        // After a conflict the copies were made from newer records than the ones this page had.
        result: records => selection.flatMap(({ copyId }) => identified(records, copyId) ?? []),
        nothing: left => {
          if (left) throw new Error('Bookmark owner changed before sync');
          return [];
        },
        failure: () => failure
      });
    } catch (e) {
      console.error(`${logPrefix} Failed to sync bookmarks:`, e);
      throw e;
    }
  }

  /** Moves these bookmarks in time. @returns How many were moved; rejects if the save fails. */
  async function adjustOffsets(selected: IdentifiedBookmark[], offset: number): Promise<number> {
    if (!Number.isFinite(offset)) throw new Error('Invalid offset');
    const wanted = selected.map(({ id, itemId }) => ({ id, itemId }));
    return change<number>({
      reason: 'offset',
      operations: records => wanted.flatMap(({ id, itemId }) => {
        const original = records[id];
        if (!original || original.itemId !== itemId || !Number.isFinite(original.timestamp)) return [];
        if (!Number.isFinite(original.timestamp + offset)) throw new Error('Invalid bookmark offset');
        return [{...bookmarkOperation('offset', id, undefined, itemId), Offset: offset}];
      }),
      result: (_records, moved) => moved.length,
      nothing: left => {
        if (left) throw new Error('Bookmark owner changed before offset adjustment');
        return 0;
      },
      failure: () => 'bookmark_offset_failed'
    });
  }

  /**
   * One-time backfill for TV bookmarks saved before per-episode tracking existed:
   * populates seasonNumber/episodeNumber and corrects tvdbId to the episode's own
   * per-episode ID (previously stored as the series-level value).
   */
  async function backfillEpisodeMetadata() {
    const owner = JE.userConfig;
    const isCurrentOwner = lease(JE);
    const allBookmarks = owner?.bookmark?.bookmarks || {};
    const candidates = Object.entries(allBookmarks).filter(
      ([, bm]) => bm?.mediaType === 'tv' && bm.itemId && bm.episodeNumber == null
    );
    if (candidates.length === 0) return;

    // Look the episodes up first; only the apply and save run in the mutation queue.
    const found: [string, string, Details][] = [];
    for (const [id, bm] of candidates) {
      if (!isCurrentOwner()) return;
      try {
        const details = await fetchItemDetails(bm.itemId);
        if (!isCurrentOwner()) return;
        if (details?.episodeNumber != null) found.push([id, bm.itemId, details]);
      } catch (e) {
        // Item may no longer exist; leave it for cleanupOrphanedBookmarks() to handle
      }
    }
    if (found.length === 0) return;

    try {
      const count = await change<number>({
        // An earlier change may have deleted, replaced or already filled the record.
        operations: records => found.flatMap(([id, itemId, details]) => {
          const original = records[id];
          return original && original.itemId === itemId && original.episodeNumber == null ? [bookmarkOperation('backfill', id, {
            seasonNumber: details.seasonNumber, episodeNumber: details.episodeNumber, ...(details.tvdbId ? { tvdbId: details.tvdbId } : {})
          }, itemId)] : [];
        }),
        result: (_records, filled) => filled.length,
        nothing: () => 0
      });
      if (count) console.log(`${logPrefix} Backfilled episode metadata for ${count} bookmark(s)`);
    } catch (e) {
      console.warn(`${logPrefix} Failed to save backfilled episode metadata:`, e);
    }
  }

  /**
   * Delete bookmarks for items that no longer exist in Jellyfin: all of them in one save.
   * @returns `errors`: items that could not be asked for, and bookmarks whose deletion was not saved. `told`: that it was
   *   not saved has been said.
   */
  async function cleanupOrphanedBookmarks(): Promise<{cleaned: number; errors: number; told?: true}> {
    const isCurrentOwner = lease(JE);
    const itemIds = new Set(Object.values(recordsNow()).flatMap(bookmark => bookmark?.itemId || []));
    if (!getApi().getCurrentUserId?.()) return { cleaned: 0, errors: 0 };

    const answers = await askForItems(JE, getApi(), itemIds);
    if (!isCurrentOwner()) return { cleaned: 0, errors: 0 };
    let errors = [...answers.values()].filter(answer => answer.loadFailed).length;
    const isGone = (itemId: string | undefined): boolean => !!itemId && answers.get(itemId)?.orphaned === true;
    const gone = Object.entries(recordsNow()).flatMap(([id, bookmark]) => isGone(bookmark?.itemId) ? [id] : []);
    let cleaned = 0, told = false;
    try {
      cleaned = await change<number>({
        reason: 'delete',
        // One that another change gave an item that is there stays.
        operations: records => gone.flatMap(id => {
          const itemId = records[id]?.itemId;
          return isGone(itemId) ? [bookmarkOperation('delete', id, undefined, itemId)] : [];
        }),
        result: (_records, deleted) => deleted.length,
        nothing: () => 0,
        failure: () => 'bookmark_cleanup_failed'
      });
    } catch (e) {
      console.error(`${logPrefix} Failed to delete bookmarks of missing items:`, e);
      errors += gone.length;
      told = true;
    }

    console.log(`${logPrefix} Cleanup: ${cleaned} orphaned bookmarks removed, ${errors} errors`);
    return { cleaned, errors, ...(told ? { told } : {}) };
  }

 return {addBookmark, updateBookmark, deleteBookmark, deleteAllBookmarks, syncBookmarks, backfillEpisodeMetadata, cleanupOrphanedBookmarks, findBookmarksForItem, fetchItemDetails, forgetItemDetails, knownDetails, formatTimestamp, adjustOffsets};
}
