using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Querying;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// Selects a representative episode for Series/Season quality and language tags.
    /// Shared by the persisted cache and the user-scoped batch endpoint.
    /// </summary>
    internal static class TagEpisodeSelector
    {
        /// <summary>
        /// Page size of <see cref="ScanEpisodes"/>. The full cache build needs it
        /// to tell which containers' scans it can reproduce from one ordered
        /// list (see <c>TagCacheService.BuildContainerEpisodeIndex</c>).
        /// </summary>
        public const int ScanPageSize = 50;

        /// <summary>
        /// What <see cref="ScanEpisodes"/> loads per episode: the stored columns
        /// (numbers, dates, names, path, genres, and the version data
        /// <c>GetMediaSources</c> starts from) plus provider ids. No caller reads
        /// an episode's images, user data or locked fields, and the default
        /// options join every image row and every user's user-data row into each
        /// page as well. The provider join stays: with a collection joined,
        /// Entity Framework orders a page by the item id after the requested
        /// keys, which is the tie order <c>TagCacheService.BuildContainerEpisodeIndex</c>
        /// reproduces. A fresh instance per query: Jellyfin may adjust a query's
        /// options.
        /// </summary>
        private static DtoOptions ScanDtoOptions => new(false)
        {
            Fields = new[] { ItemFields.ProviderIds },
            EnableImages = false,
            EnableUserData = false
        };

        /// <summary>
        /// Finds a non-virtual episode with audio/video streams, preferring regular
        /// episodes over specials. Returns null when no episode has usable streams.
        /// The optional user keeps batch lookups subject to Jellyfin's access filters.
        /// </summary>
        public static BaseItem? GetFirstEpisode(ILibraryManager libraryManager, BaseItem container, User? user = null)
            => GetFirstEpisode(libraryManager, container, user, LikelyFirst(libraryManager, container, user), episode => HasAudioOrVideoStreams(libraryManager.FilesFor(episode, user)));

        /// <summary>The same for a <see cref="LikelyFirst"/> asked for before, so the caller can read the media of many at once.</summary>
        /// <param name="libraryManager">The library.</param>
        /// <param name="container">The Series or Season.</param>
        /// <param name="user">The viewer.</param>
        /// <param name="likely">The likely answer, or null.</param>
        /// <param name="hasStreams">Whether an episode has a usable stream (<see cref="HasAudioOrVideoStreams"/>).</param>
        /// <returns>The episode, or null.</returns>
        public static BaseItem? GetFirstEpisode(ILibraryManager libraryManager, BaseItem container, User? user, BaseItem? likely, Func<BaseItem, bool> hasStreams)
            => likely != null && hasStreams(likely) ? likely : ScanEpisodes(libraryManager, container, user, hasStreams, stopAtFirstRegular: true);

        /// <summary>
        /// The episode that is the first of a Series or Season if it has streams, from one short question; null when only the
        /// walk through all of them can say.
        /// </summary>
        public static BaseItem? LikelyFirst(ILibraryManager libraryManager, BaseItem container, User? user)
        {
            // Nearly always the first regular episode has streams. Asked for by the series' own key it is read from an index,
            // where the walk below, by ancestor, reads the library's whole ancestor table for its first page. The walk still
            // answers when that episode is another copy's of the series (copies in several libraries share the key), or when
            // a second one ranks equal (versions kept as separate items): it says which of them comes first.
            var season = container as Season;
            var seriesKey = season?.SeriesPresentationUniqueKey ?? (container as Series)?.PresentationUniqueKey;
            if (!string.IsNullOrEmpty(seriesKey) && (season == null || season.IndexNumber.HasValue))
            {
                var query = CreateEpisodeQuery(user);
                query.SeriesPresentationUniqueKey = seriesKey;
                query.ParentIndexNumber = season?.IndexNumber;
                query.ParentIndexNumberNotEquals = season == null ? 0 : null;
                query.Limit = 2;
                query.DtoOptions = ScanDtoOptions;
                var firstTwo = libraryManager.GetItemList(query);
                if (firstTwo.FirstOrDefault() is Episode first
                    && (season == null ? first.SeriesId : first.SeasonId) == container.Id
                    && !firstTwo.Skip(1).Any(second => second.PremiereDate == first.PremiereDate && second.SortName == first.SortName))
                {
                    return first;
                }
            }

            return null;
        }

        /// <summary>
        /// Whether an episode has at least one audio or video stream. A source can
        /// exist for a disc stub or an unprobed file while containing no streams,
        /// so source count alone cannot supply tags.
        /// </summary>
        public static bool HasAudioOrVideoStreams(BaseItem episode) => HasAudioOrVideoStreams(episode.GetMediaSources(false));

        /// <summary>Whether one of an episode's media sources has at least one audio or video stream.</summary>
        public static bool HasAudioOrVideoStreams(IEnumerable<MediaSourceInfo> sources)
        {
            return sources.Any(source => source.MediaStreams?.Any(
                stream => stream.Type == MediaStreamType.Video || stream.Type == MediaStreamType.Audio) == true);
        }

        /// <summary>
        /// Walks the container's non-virtual episodes in PremiereDate/SortName
        /// order and returns the representative episode: the first regular one
        /// (or, within a Specials season, the first of any kind) that
        /// <paramref name="hasUsableStreams"/> accepts, falling back to the first
        /// accepted special. The callback is where callers do their per-episode
        /// work — the persisted cache aggregates audio languages across every
        /// episode in it — and it reports whether the episode had streams so
        /// the representative pick stays consistent with the aggregate. With
        /// <paramref name="stopAtFirstRegular"/> the walk ends as soon as the
        /// representative is known; otherwise every page is read.
        /// </summary>
        public static BaseItem? ScanEpisodes(
            ILibraryManager libraryManager,
            BaseItem container,
            User? user,
            Func<BaseItem, bool> hasUsableStreams,
            bool stopAtFirstRegular)
        {
            const int pageSize = ScanPageSize;
            var query = CreateEpisodeQuery(user);
            query.ParentId = container.Id;
            query.Limit = pageSize;
            query.DtoOptions = ScanDtoOptions;

            BaseItem? firstRegular = null;
            BaseItem? firstSpecial = null;
            for (var offset = 0; ; offset += pageSize)
            {
                query.StartIndex = offset;
                var episodes = offset == 0 ? ListInSeries(libraryManager, query, SeriesKeyOf(container)) : libraryManager.GetItemList(query);
                foreach (var episode in episodes)
                {
                    if (!hasUsableStreams(episode))
                    {
                        continue;
                    }

                    if (CountsAsRegular(episode.ParentIndexNumber, container is Season))
                    {
                        if (stopAtFirstRegular)
                        {
                            return episode;
                        }

                        firstRegular ??= episode;
                    }
                    else
                    {
                        firstSpecial ??= episode;
                    }
                }

                // Do not stop at a fixed candidate count: missing streams and long
                // runs of specials can precede the first usable regular episode.
                if (episodes.Count < pageSize)
                {
                    return firstRegular ?? firstSpecial;
                }
            }
        }

        /// <summary>The key Jellyfin gives the episodes of a Series, or of the Series a Season is in; null when there is none yet.</summary>
        public static string? SeriesKeyOf(BaseItem container)
            => container is Season season ? season.SeriesPresentationUniqueKey : container.PresentationUniqueKey;

        /// <summary>
        /// Runs a query for episodes of one Series or Season, with their series' key beside its own filters. The key
        /// adds nothing but speed: Jellyfin's database has an index on it, and with the container alone it reads every
        /// episode of the library for each query (67,000 episodes: about half a second, against a millisecond). An
        /// episode can carry an older key until Jellyfin has refreshed it, so when none is found the query runs
        /// without; <paramref name="query"/> is left as it was answered, for the pages after the first.
        /// </summary>
        public static IReadOnlyList<BaseItem> ListInSeries(ILibraryManager libraryManager, InternalItemsQuery query, string? seriesKey)
        {
            query.SeriesPresentationUniqueKey = string.IsNullOrEmpty(seriesKey) ? null : seriesKey;
            var episodes = libraryManager.GetItemList(query);
            if (episodes.Count > 0 || query.SeriesPresentationUniqueKey == null)
            {
                return episodes;
            }

            query.SeriesPresentationUniqueKey = null;
            return libraryManager.GetItemList(query);
        }

        /// <summary>
        /// The same pick as <see cref="ScanEpisodes"/> (with
        /// <c>stopAtFirstRegular: false</c>) over episodes the caller already
        /// holds in scan order, for the full cache build, which groups every
        /// episode of the library under its containers from one ordered query
        /// (<see cref="GetOrderedEpisodeIds"/>) instead of querying each
        /// container. <paramref name="hasUsableStreams"/> is called for every
        /// episode, in order, exactly as the scan's callback is.
        /// </summary>
        public static T? SelectRepresentative<T>(
            IEnumerable<T> orderedEpisodes,
            bool containerIsSeason,
            Func<T, int?> parentIndexNumber,
            Func<T, bool> hasUsableStreams)
            where T : class
        {
            T? firstRegular = null;
            T? firstSpecial = null;
            foreach (var episode in orderedEpisodes)
            {
                if (!hasUsableStreams(episode))
                {
                    continue;
                }

                if (CountsAsRegular(parentIndexNumber(episode), containerIsSeason))
                {
                    firstRegular ??= episode;
                }
                else
                {
                    firstSpecial ??= episode;
                }
            }

            return firstRegular ?? firstSpecial;
        }

        /// <summary>
        /// Every non-virtual episode in the library, in the order
        /// <see cref="ScanEpisodes"/> walks a container's episodes. That scan is
        /// this same query plus <c>ParentId</c> (which Jellyfin rewrites into an
        /// ancestor filter for a recursive query on a Series or Season) and
        /// paging, so the episodes of one container appear here in the same
        /// relative order as in its own scan. Only episodes tied on both sort
        /// keys (same or no premiere date AND same sort name) have no defined
        /// order in either query.
        /// </summary>
        /// <param name="libraryManager">Jellyfin's library manager.</param>
        /// <param name="topParentIds">Libraries to list episodes from (the tag cache's
        /// included libraries); null or empty for every library.</param>
        public static IReadOnlyList<Guid> GetOrderedEpisodeIds(ILibraryManager libraryManager, Guid[]? topParentIds = null)
        {
            var query = CreateEpisodeQuery(null);
            if (topParentIds is { Length: > 0 })
            {
                query.TopParentIds = topParentIds;
            }

            return libraryManager.GetItemIds(query);
        }

        /// <summary>
        /// Filter and sort shared by the per-container scan and the library-wide
        /// ordered episode list, so the two can't drift apart.
        /// </summary>
        private static InternalItemsQuery CreateEpisodeQuery(User? user)
        {
            return new InternalItemsQuery(user)
            {
                IncludeItemTypes = new[] { BaseItemKind.Episode },
                Recursive = true,
                IsVirtualItem = false,
                OrderBy = new[]
                {
                    (ItemSortBy.PremiereDate, JSortOrder.Ascending),
                    (ItemSortBy.SortName, JSortOrder.Ascending)
                }
            };
        }

        /// <summary>
        /// Whether an episode can be a container's regular (non-special)
        /// representative. Within a season there is no other season to prefer;
        /// in particular, a Specials season can stop at its first match.
        /// </summary>
        private static bool CountsAsRegular(int? parentIndexNumber, bool containerIsSeason)
        {
            return parentIndexNumber != 0 || containerIsSeason;
        }
    }
}
