using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// Since when the rest of an entry has been what it is, so a delta can send a change of its facets alone
    /// (<see cref="TagCacheFacetPatch"/>).
    /// </summary>
    public partial class TagCacheService
    {
        // Facet patches (see TagCacheFacetPatch): every stamp this process issues after the last disk load is
        // above it, and every version loaded or issued before that load is below it. A loaded entry's content
        // stamp vouches for exactly its own version (a version newer than the snapshot may have been lost with
        // an unsaved change), so a browser's copy of it qualifies as a patch base only at that exact stamp or at
        // a stamp from this process. Set by each load, under _publishLock (see CaptureGeneration).
        private long _facetFloor;

        /// <summary>
        /// An entry's effective <see cref="TagCacheEntry.ContentStamp"/>: since when every field but its facets
        /// has been what it is (its own <see cref="TagCacheEntry.LastUpdated"/> when nothing older is known).
        /// </summary>
        internal static long EffectiveContentStamp(TagCacheEntry entry) => entry.ContentStamp != 0 ? entry.ContentStamp : entry.LastUpdated;

        /// <summary>
        /// The <see cref="TagCacheEntry.ContentStamp"/> for <paramref name="entry"/> replacing
        /// <paramref name="old"/> under the same key: the old entry's when only facets changed, else 0 (its own stamp).
        /// </summary>
        private static long ContentStampAfter(TagCacheEntry old, TagCacheEntry entry)
        {
            if (ReferenceEquals(old, entry)) return entry.ContentStamp;
            var kept = EffectiveContentStamp(old);
            return kept <= entry.LastUpdated && TagCacheEntry.NonFacetEquals(old, entry) ? kept : 0;
        }

        /// <summary>
        /// Whether a delta since <paramref name="since"/> may carry <paramref name="entry"/> (the published entry)
        /// as a facet patch: it changed after the cursor, every field but its facets is as it was at the cursor,
        /// and what a user receives for the fields a patch does not carry is the entry's own value. Not a series'
        /// or season's quality (it reads the episodes' entries, which can change without restamping it), nor a title of several
        /// files (which of them a user is told of depends on their access), nor a
        /// collection-made Custom Tag (it reads collection membership): those go whole, freshly projected, as
        /// before. Its latest-episode and Status facts depend on whether their source episodes are visible, which
        /// the filter revision does not pin for a source without a cache entry, so the patch carries them as the
        /// user receives them now (<see cref="TagCacheFacetPatch"/>). The caller also leaves out Spoiler-Guarded
        /// entries.
        /// </summary>
        /// <param name="entry">The published entry.</param>
        /// <param name="since">The delta cursor.</param>
        internal static bool FacetPatchable(TagCacheEntry entry, long since)
            => entry.LastUpdated > since
                && EffectiveContentStamp(entry) <= since
                && entry.QualityEpisodeIds == null
                && entry.OtherFileIds == null
                && !(entry.CustomTags is { } tags && Array.Exists(tags, Configuration.CustomTagRuleSet.IsCollectionId));
    }
}
