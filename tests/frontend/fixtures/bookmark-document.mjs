// One stored bookmark document and what the page must make of it, for both ways it is read: the loader's start
// (bootstrap/bootstrap.test.mjs) and the re-read after a save conflict (features/bookmarks/features-bookmark-documents.test.mjs).
export const storedBookmarks = JSON.stringify({
  Version: 3, Extension: { KeptKey: { InnerKey: 1 } },
  Bookmarks: {
    Bm_UPPER: { ItemId: 'movie', TmdbId: '1', TvdbId: '2', MediaType: 'movie', Name: 'N', Timestamp: 2.5, Label: 'L', CreatedAt: 'c', UpdatedAt: 'u',
      SyncedFrom: 's', SeasonNumber: 1, EpisodeNumber: 2, Progress: 0.5, FutureField: { InnerKey: [{ ItemId: 'kept' }] } },
    bm_upper: { itemId: 'already-camel', timestamp: 0 },
    caps: { ITEMID: 'movie', TIMESTAMP: 12, LABEL: 'Caps' },
    shadowProgress: { ItemId: 'movie', Timestamp: 12, Progress: 0.5, PROGRESS: 'custom' },
    shadowTime: { ItemId: 'movie', Timestamp: 12, TIMESTAMP: 'abc' },
    shadowCamel: { itemId: 'movie', timestamp: 14, TIMESTAMP: 'abc' },
    Broken: null, List: [{ ItemId: 'kept' }],
  },
});
export const readBookmarks = {
  Bm_UPPER: { itemId: 'movie', tmdbId: '1', tvdbId: '2', mediaType: 'movie', name: 'N', timestamp: 2.5, label: 'L', createdAt: 'c', updatedAt: 'u',
    syncedFrom: 's', seasonNumber: 1, episodeNumber: 2, progress: 0.5, FutureField: { InnerKey: [{ ItemId: 'kept' }] } },
  bm_upper: { itemId: 'already-camel', timestamp: 0 },
  caps: { itemId: 'movie', timestamp: 12, label: 'Caps' },
  shadowProgress: { itemId: 'movie', timestamp: 12, progress: 0.5, PROGRESS: 'custom' },
  shadowTime: { itemId: 'movie', timestamp: 12, TIMESTAMP: 'abc' },
  shadowCamel: { itemId: 'movie', timestamp: 14, TIMESTAMP: 'abc' },
  Broken: null, List: [{ ItemId: 'kept' }],
};
export const readExtras = { Version: 3, Extension: { KeptKey: { InnerKey: 1 } } };
/** Documents without a dictionary of records: neither path may take them for "no bookmarks". */
export const unreadableBookmarks = ['{"Bookmarks":[]}', '{"bookmarks":"x"}', '{"Bookmarks":7}', '{'];
