using System;
using System.Collections.Generic;
using System.Linq;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Querying;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// What the library knows about the titles of one Leaving soon answer: the size of their files, and whether a
    /// show is kept in another library too. Made for one request, so nothing goes stale: the episodes of all the
    /// shows are read together, and so are the other copies of them. Only what the
    /// viewer can open counts: a copy in a library they do not have is not mentioned, in words or in bytes.
    /// </summary>
    internal sealed class LeavingSoonLibraryFacts
    {
        // Shows whose episodes one query reads, so a long list never holds every episode of the library at once.
        private const int ShowsPerQuery = 50;

        private readonly ILibraryManager _library;
        private readonly Logger _logger;
        private readonly JUser _viewer;
        // Bytes per series and per season id. An id is missing when no size is known.
        private readonly Dictionary<Guid, long> _sizes = new();
        private readonly HashSet<Guid> _keptTwice = [];

        /// <summary>Reads the sizes of the shows and seasons among <paramref name="unsized"/>, and which shows of <paramref name="whole"/> there are twice.</summary>
        /// <param name="library">Jellyfin's library.</param>
        /// <param name="logger">The plugin log.</param>
        /// <param name="viewer">Who the answer is for.</param>
        /// <param name="unsized">The listed items whose removal tool gave no size.</param>
        /// <param name="whole">The listed items that do not leave as one version anyway.</param>
        public LeavingSoonLibraryFacts(ILibraryManager library, Logger logger, JUser viewer, IEnumerable<BaseItem> unsized, IEnumerable<BaseItem> whole)
        {
            _library = library;
            _logger = logger;
            _viewer = viewer;
            // A season's episodes are found through the show: a season with no folder of its own is no ancestor of them.
            var shows = unsized.Select(item => item switch { Series => item.Id, Season season => season.SeriesId, _ => Guid.Empty })
                .Where(id => id != Guid.Empty).Distinct();
            foreach (var some in shows.Chunk(ShowsPerQuery)) ReadSizes(some);
            foreach (var some in whole.Select(ShowOf).OfType<Series>().DistinctBy(show => show.Id).Chunk(ShowsPerQuery)) ReadCopies(some);
        }

        /// <summary>
        /// What leaving frees, from the library's own file sizes: a movie's or episode's file, or all of a series' or season's
        /// episode files. Null when no size is known. Used when the removal tool gives none (Maintainerr never does).
        /// </summary>
        /// <param name="item">One of the items given to the constructor.</param>
        /// <returns>The bytes, or null.</returns>
        public long? SizeOf(BaseItem item)
        {
            var size = item is Series or Season ? _sizes.GetValueOrDefault(item.Id) : (item as Video)?.Size ?? 0;
            return size > 0 ? size : null;
        }

        /// <summary>
        /// A series or season of a show that is also in another library of the viewer (a 4K and an HD copy): what leaves is one version of it, as with a
        /// movie kept in several versions.
        /// </summary>
        /// <param name="item">A listed item.</param>
        /// <returns>True when the viewer has the show a second time.</returns>
        public bool IsOneCopy(BaseItem item) => ShowOf(item) is { } show && _keptTwice.Contains(show.Id);

        private static Series? ShowOf(BaseItem item) => item as Series ?? (item as Season)?.Series;

        private void ReadSizes(Guid[] shows)
        {
            try
            {
                var episodes = _library.GetItemList(new InternalItemsQuery(_viewer)
                {
                    AncestorIds = shows,
                    IncludeItemTypes = new[] { BaseItemKind.Episode },
                    Recursive = true,
                    IsVirtualItem = false,
                    GroupByPresentationUniqueKey = false,
                    DtoOptions = LibraryReads.StoredColumns,
                });
                foreach (var episode in episodes.OfType<Episode>())
                {
                    if (episode.Size is not { } size) continue;
                    _sizes[episode.SeriesId] = _sizes.GetValueOrDefault(episode.SeriesId) + size;
                    if (episode.SeasonId != Guid.Empty) _sizes[episode.SeasonId] = _sizes.GetValueOrDefault(episode.SeasonId) + size;
                }
            }
            catch (Exception ex)
            {
                _logger.Warning($"Leaving soon: the sizes of {shows.Length} shows could not be read: {ex.Message}");
            }
        }

        private void ReadCopies(Series[] shows)
        {
            // The names as Jellyfin stores them ("Tvdb"): its database compares them letter by letter.
            static IEnumerable<(string Provider, string Value)> IdsOf(BaseItem show)
                => (show.ProviderIds ?? []).Where(p => !string.IsNullOrWhiteSpace(p.Value)).Select(p => (p.Key, p.Value));
            try
            {
                var asked = shows.SelectMany(IdsOf).GroupBy(id => id.Provider, id => id.Value).ToDictionary(ids => ids.Key, ids => ids.Distinct().ToArray(), StringComparer.Ordinal);
                if (asked.Count == 0) return;
                var holders = _library.GetItemList(new InternalItemsQuery(_viewer)
                {
                    IncludeItemTypes = new[] { BaseItemKind.Series },
                    HasAnyProviderIds = asked,
                    Recursive = true,
                    // Two copies in one library count as two, whatever Jellyfin shows as one.
                    GroupByPresentationUniqueKey = false,
                    DtoOptions = LibraryReads.WithProviderIds,
                }).SelectMany(show => IdsOf(show).Select(id => (Id: id, Show: show.Id))).ToLookup(held => held.Id, held => held.Show);
                _keptTwice.UnionWith(shows.Where(show => IdsOf(show).Any(id => holders[id].Any(other => other != show.Id))).Select(show => show.Id));
            }
            catch (Exception ex)
            {
                _logger.Warning($"Leaving soon: other copies of {shows.Length} shows could not be looked up: {ex.Message}");
            }
        }
    }
}
