using System;
using System.Collections.Generic;

namespace Jellyfin.Plugin.JellyfinEnhanced.Model
{
    /// <summary>
    /// A tag-cache delta entry whose only change since the caller's cursor is its facets
    /// (<see cref="TagCacheEntry.FacetsEqual"/>), sent instead of the whole entry when the caller asks for
    /// <c>facets=1</c>. Besides the five facets it carries the latest-episode and Status facts, which the
    /// per-user projection hides when one of their source episodes is hidden from the user
    /// (TagCacheService.WithoutHiddenLatestEpisode): the copy's entry may have been projected when a source was
    /// hidden (or visible) and the same filter revision does not pin that (a source need not have a cache entry),
    /// so the patch hands over the current answer instead of trusting the copy's. The caller applies it to the
    /// entry it holds when that entry's <see cref="TagCacheEntry.LastUpdated"/> equals <see cref="ContentStamp"/>,
    /// or is at least <see cref="ContentStamp"/> and the response's <c>facetFloor</c> (and at most
    /// <see cref="LastUpdated"/>): it replaces every field the patch has a property for (an absent one is removed)
    /// and the stamp, and keeps the rest. Any other caller asks again without the flag. Every value is the user's
    /// projection of the entry, exactly what the whole entry would carry. The client's list of these fields is
    /// <c>FACET_PATCH_KEYS</c> in js/tags/tag-pipeline.js (a frontend test pins the two together).
    /// </summary>
    public sealed class TagCacheFacetPatch
    {
        /// <summary>Gets the entry's <see cref="TagCacheEntry.LastUpdated"/>.</summary>
        public long LastUpdated { get; init; }

        /// <summary>Gets the stamp since which every field but the facets is unchanged (see <see cref="TagCacheEntry.ContentStamp"/>).</summary>
        public long ContentStamp { get; init; }

        /// <summary>Gets the entry's <see cref="TagCacheEntry.Ratings"/>.</summary>
        public TagSourceRatings? Ratings { get; init; }

        /// <summary>Gets the entry's <see cref="TagCacheEntry.Awards"/>.</summary>
        public TagAwards? Awards { get; init; }

        /// <summary>Gets the entry's <see cref="TagCacheEntry.Logos"/>.</summary>
        public TagLogo[]? Logos { get; init; }

        /// <summary>Gets the entry's <see cref="TagCacheEntry.Scenes"/>.</summary>
        public TagScenes? Scenes { get; init; }

        /// <summary>Gets the entry's <see cref="TagCacheEntry.Leaving"/>.</summary>
        public TagLeaving? Leaving { get; init; }

        /// <summary>Gets the entry's <see cref="TagCacheEntry.LatestEpisodeAdded"/> (hidden with its source episode).</summary>
        public long? LatestEpisodeAdded { get; init; }

        /// <summary>Gets the entry's <see cref="TagCacheEntry.EpisodeIndex"/> (a Status fact).</summary>
        public TagEpisodeIndex? EpisodeIndex { get; init; }

        /// <summary>Gets the entry's <see cref="TagCacheEntry.LatestEpisodeAired"/> (a Status fact).</summary>
        public long? LatestEpisodeAired { get; init; }

        /// <summary>Gets the entry's <see cref="TagCacheEntry.LatestEpisodeIndex"/> (a Status fact).</summary>
        public TagEpisodeIndex? LatestEpisodeIndex { get; init; }

        /// <summary>Gets the entry's <see cref="TagCacheEntry.SeasonPremiere"/> (a Status fact).</summary>
        public TagSeasonPremiere? SeasonPremiere { get; init; }

        /// <summary>Gets the entry's <see cref="TagCacheEntry.SeasonAddedSpan"/> (a Status fact).</summary>
        public TagAddedSpan? SeasonAddedSpan { get; init; }

        /// <summary>The patch carrying <paramref name="entry"/>'s facets and its latest-episode and Status facts.</summary>
        /// <param name="entry">The entry as the caller may see it (projected and stripped).</param>
        /// <param name="contentStamp">The raw entry's effective content stamp.</param>
        /// <returns>The patch.</returns>
        public static TagCacheFacetPatch From(TagCacheEntry entry, long contentStamp) => new()
        {
            LastUpdated = entry.LastUpdated,
            ContentStamp = contentStamp,
            Ratings = entry.Ratings,
            Awards = entry.Awards,
            Logos = entry.Logos,
            Scenes = entry.Scenes,
            Leaving = entry.Leaving,
            LatestEpisodeAdded = entry.LatestEpisodeAdded,
            EpisodeIndex = entry.EpisodeIndex,
            LatestEpisodeAired = entry.LatestEpisodeAired,
            LatestEpisodeIndex = entry.LatestEpisodeIndex,
            SeasonPremiere = entry.SeasonPremiere,
            SeasonAddedSpan = entry.SeasonAddedSpan,
        };
    }

    /// <summary>
    /// What a delta walk found a facet patch can carry (TagCacheService.GetCacheForUser): the keys of its
    /// entries whose only change since the cursor is their facets, each with its effective content stamp, and
    /// the facet floor of the generation it read (see <see cref="TagCacheFacetPatch"/>).
    /// </summary>
    public sealed class TagCacheFacetCandidates
    {
        /// <summary>Gets the candidate keys and their content stamps.</summary>
        public Dictionary<string, long> ContentStamps { get; } = new(StringComparer.Ordinal);

        /// <summary>Gets or sets the floor of the generation the walk read.</summary>
        public long Floor { get; set; }
    }
}
