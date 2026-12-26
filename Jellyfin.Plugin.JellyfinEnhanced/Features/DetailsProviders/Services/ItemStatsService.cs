using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations;
using Jellyfin.Extensions.Json;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Audio;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Microsoft.EntityFrameworkCore;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services
{
    /// <summary>
    /// Total file size and watch progress of an item and everything playable
    /// under it, for the details-page media-info chips (file-size,
    /// watch-progress and the combined item-stats endpoint).
    ///
    /// The playable leaves are resolved with the same user-scoped queries
    /// Jellyfin's own listings use (a series' seasons and episodes, a
    /// collection's linked children, a folder's children), so library access
    /// and parental rules apply exactly as in the client. Unlike the previous
    /// tree walk this never materialises a media source per episode: the
    /// size and runtime a media source reports are the item's own
    /// <see cref="BaseItem.Size"/> and <see cref="BaseItem.RunTimeTicks"/>,
    /// so a series is a handful of questions to the database, however many
    /// episodes it has, and the series of a collection are read together.
    /// An episode is read with the few columns the sums need
    /// (<see cref="ShortEpisode"/>), not as the whole item.
    /// Only videos that actually have alternate versions still go through
    /// <see cref="BaseItem.GetMediaSources"/>, because their size is the sum
    /// of every version (and a mediaSourceId may select just one).
    /// </summary>
    public sealed class ItemStatsService
    {
        private readonly ILibraryManager _libraryManager;
        private readonly IUserDataManager _userDataManager;
        private readonly IDbContextFactory<JellyfinDbContext> _database;

        // Series read together: at 50 episodes each, 10,000 ids in one statement.
        private const int SeriesPageSize = 200;

        // Jellyfin stores an item's kind as the name of its class.
        private static readonly string SeasonType = typeof(Season).FullName!;
        private static readonly string EpisodeType = typeof(Episode).FullName!;

        public ItemStatsService(ILibraryManager libraryManager, IUserDataManager userDataManager, IDbContextFactory<JellyfinDbContext> database)
        {
            _libraryManager = libraryManager;
            _userDataManager = userDataManager;
            _database = database;
        }

        /// <summary>What a series holds for the user: its seasons as Jellyfin lists them, and all its episodes.</summary>
        private readonly record struct SeriesContent(IReadOnlyList<BaseItem> Seasons, IReadOnlyList<ShortEpisode> Episodes);

        /// <summary>
        /// An episode with what the sums and Jellyfin's rule for the episodes of a season need, and nothing else. It never
        /// leaves this class: Jellyfin would take the rest of it for empty.
        /// </summary>
        private sealed class ShortEpisode : Episode;

        /// <summary>Result of <see cref="Compute"/>: the same numbers the two legacy endpoints returned.</summary>
        /// <param name="Size">Summed size in bytes of every media source (or the selected one).</param>
        /// <param name="Progress">Watched share in whole percent, clamped to 0-100.</param>
        /// <param name="TotalPlaybackTicks">Watched ticks: full runtime for played items, else the resume position.</param>
        /// <param name="TotalRuntimeTicks">Summed runtime of every leaf's primary media source.</param>
        public sealed record ItemStats(long Size, int Progress, long TotalPlaybackTicks, long TotalRuntimeTicks);

        /// <summary>
        /// Computes size and watch progress for <paramref name="root"/> as seen
        /// by <paramref name="user"/> (the item must already have been resolved
        /// with that user, so a hidden root never gets here).
        /// </summary>
        /// <param name="user">The requesting user; scopes every child lookup.</param>
        /// <param name="root">Any library item: a movie/episode, season, series, collection or folder.</param>
        /// <param name="mediaSourceId">Optional media source to restrict the file size to (the watch progress ignores it, as before).</param>
        public ItemStats Compute(JUser user, BaseItem root, string? mediaSourceId)
        {
            var leaves = CollectLeaves(user, root);
            var multiVersionSources = GetMultiVersionSources(leaves);
            var size = SumSize(leaves, multiVersionSources, mediaSourceId);

            long totalRuntimeTicks = 0;
            foreach (var leaf in leaves)
            {
                // The runtime of the leaf's first media source, as before. A
                // single-version item's only source is the item itself; a
                // multi-version item keeps Jellyfin's own source order, so the
                // first is not necessarily this item.
                totalRuntimeTicks += multiVersionSources.TryGetValue(leaf.Id, out var sources)
                    ? sources.FirstOrDefault()?.RunTimeTicks ?? 0
                    : leaf.RunTimeTicks ?? 0;
            }

            long totalPlaybackTicks = 0;
            var states = ReadWatchStates(leaves, user);
            foreach (var leaf in leaves)
            {
                if (!states.TryGetValue(leaf.Id, out var state))
                {
                    continue;
                }

                totalPlaybackTicks += state.Played
                    // The position is 0 once an item is marked watched.
                    ? leaf.RunTimeTicks ?? 0
                    : state.Position;
            }

            var progress = totalRuntimeTicks == 0 ? 0 : (double)totalPlaybackTicks / totalRuntimeTicks * 100;
            // Floating point numbers are not needed in the frontend UI.
            return new ItemStats(size, (int)Math.Clamp(progress, 0, 100), totalPlaybackTicks, totalRuntimeTicks);
        }

        /// <summary>
        /// Every playable item under <paramref name="root"/> (including the
        /// root itself when it is playable), deduplicated by id. Membership
        /// matches the previous user-scoped GetChildren walk exactly: a series'
        /// seasons as Jellyfin lists them for the user, and every episode of
        /// each season including missing (virtual) ones, which contribute their
        /// metadata runtime and no size.
        /// </summary>
        private List<BaseItem> CollectLeaves(JUser user, BaseItem root)
        {
            var leaves = new List<BaseItem>();
            var seen = new HashSet<Guid>();
            var visitedFolders = new HashSet<Guid>();
            Collect(user, root, leaves, seen, visitedFolders);
            return leaves;
        }

        private void Collect(JUser user, BaseItem item, List<BaseItem> leaves, HashSet<Guid> seen, HashSet<Guid> visitedFolders, SeriesContent? read = null)
        {
            switch (item)
            {
                case Series series:
                    if (!visitedFolders.Add(series.Id))
                    {
                        return;
                    }

                    if (series.SourceType == SourceType.Channel)
                    {
                        // Channel series load their episodes through the channel
                        // (Season.GetEpisodes does), not from the library: keep
                        // Jellyfin's own per-season path for them.
                        foreach (var child in ((Folder)series).GetChildren(user, true))
                        {
                            Collect(user, child, leaves, seen, visitedFolders);
                        }

                        return;
                    }

                    // The series' seasons exactly as Series.GetChildren lists
                    // them for this user (missing seasons only when the user
                    // displays missing episodes), and each season's episodes as
                    // Season.GetChildren returns them (missing included). The
                    // series' episodes are read together and Jellyfin's own rule
                    // assigns them to seasons in memory: left to itself, each
                    // season re-queries the whole series (with specials shown
                    // within seasons), seasons x episodes rows.
                    var content = read ?? ReadTogether(user, [series])[series.Id];
                    foreach (var listed in content.Seasons.OfType<Season>())
                    {
                        if (visitedFolders.Add(listed.Id))
                        {
                            AddLeaves(Series.FilterEpisodesBySeason(content.Episodes.AsEnumerable<BaseItem>(), listed, SpecialsWithinSeasons), leaves, seen);
                        }
                    }

                    return;

                case Season season:
                    if (!visitedFolders.Add(season.Id))
                    {
                        return;
                    }

                    // What Season.GetChildren returns: every episode the user
                    // can see, missing ones included. With specials shown within
                    // seasons Jellyfin looks for them in the whole series.
                    if (SpecialsWithinSeasons && season.Series is { } parent && parent.SourceType != SourceType.Channel)
                    {
                        AddLeaves(Series.FilterEpisodesBySeason(ReadTogether(user, [parent], withSeasons: false)[parent.Id].Episodes.AsEnumerable<BaseItem>(), season, true), leaves, seen);
                        return;
                    }

                    AddLeaves(season.GetEpisodes(user, LibraryReads.StoredColumns, shouldIncludeMissingEpisodes: true), leaves, seen);
                    return;

                case Folder folder:
                    // Collections (linked children filtered per user), plain
                    // folders, and any other container: the user-scoped
                    // children, recursing into nested containers.
                    if (!visitedFolders.Add(folder.Id))
                    {
                        return;
                    }

                    var children = folder.GetChildren(user, true);
                    var contents = ReadTogether(user, children.OfType<Series>().Where(child => child.SourceType != SourceType.Channel && !visitedFolders.Contains(child.Id)).ToList());
                    foreach (var child in children)
                    {
                        if (child is Series together && contents.TryGetValue(together.Id, out var held))
                        {
                            Collect(user, child, leaves, seen, visitedFolders, held);
                        }
                        else if (child is Folder)
                        {
                            Collect(user, child, leaves, seen, visitedFolders);
                        }
                        else
                        {
                            AddLeaf(child, leaves, seen);
                        }
                    }

                    return;

                default:
                    AddLeaf(item, leaves, seen);
                    return;
            }
        }

        private static bool SpecialsWithinSeasons => BaseItem.ConfigurationManager.Configuration.DisplaySpecialsWithinSeasons;

        /// <summary>
        /// What each of these series holds for the user, by series id. What JE reads itself is a few columns of all their
        /// seasons and episodes; which of them the user gets to see is Jellyfin's answer to the same ids.
        /// </summary>
        private Dictionary<Guid, SeriesContent> ReadTogether(JUser user, IReadOnlyCollection<Series> series, bool withSeasons = true)
        {
            var contents = new Dictionary<Guid, SeriesContent>();
            foreach (var page in series.Chunk(SeriesPageSize))
            {
                var keys = page.Select(show => show.GetPresentationUniqueKey()).Distinct().ToArray();
                var seasonKeys = new Dictionary<Guid, string>();
                var episodes = new Dictionary<Guid, (string Key, ShortEpisode Episode)>();
                using (var db = _database.CreateDbContext())
                {
                    var held = db.BaseItems
                        .Where(item => (item.Type == SeasonType || item.Type == EpisodeType) && EF.Parameter(keys).Contains(item.SeriesPresentationUniqueKey))
                        .Select(item => new
                        {
                            item.Id,
                            item.Type,
                            Key = item.SeriesPresentationUniqueKey!,
                            item.ParentId,
                            item.SeriesId,
                            item.SeasonId,
                            item.ChannelId,
                            item.PrimaryVersionId,
                            item.ParentIndexNumber,
                            item.IndexNumber,
                            item.RunTimeTicks,
                            item.Size,
                            // Jellyfin keeps the season a special aired in among the facts without a column, and only when there is one.
                            Aired = item.Data != null && item.Data.Contains("SeasonNumber\"") ? item.Data : null,
                        });
                    foreach (var item in held)
                    {
                        if (item.Type == SeasonType)
                        {
                            seasonKeys[item.Id] = item.Key;
                            continue;
                        }

                        var aired = AiredIn(item.Aired);
                        episodes[item.Id] = (item.Key, new ShortEpisode
                        {
                            Id = item.Id,
                            ParentId = item.ParentId ?? Guid.Empty,
                            SeriesId = item.SeriesId ?? Guid.Empty,
                            SeasonId = item.SeasonId ?? Guid.Empty,
                            ChannelId = item.ChannelId ?? Guid.Empty,
                            PrimaryVersionId = item.PrimaryVersionId,
                            ParentIndexNumber = item.ParentIndexNumber,
                            IndexNumber = item.IndexNumber,
                            RunTimeTicks = item.RunTimeTicks,
                            Size = item.Size,
                            AirsBeforeSeasonNumber = aired.AirsBeforeSeasonNumber,
                            AirsAfterSeasonNumber = aired.AirsAfterSeasonNumber,
                        });
                    }
                }

                var seasons = (!withSeasons || seasonKeys.Count == 0 ? [] : _libraryManager.GetItemList(Asked(BaseItemKind.Season, seasonKeys.Keys, user.DisplayMissingEpisodes ? null : false)))
                    .ToLookup(season => seasonKeys[season.Id]);
                var visible = (episodes.Count == 0 ? [] : _libraryManager.GetItemIds(Asked(BaseItemKind.Episode, episodes.Keys, null)))
                    .Select(id => episodes[id]).ToLookup(episode => episode.Key, episode => episode.Episode);
                foreach (var show in page)
                {
                    var key = show.GetPresentationUniqueKey();
                    contents[show.Id] = new SeriesContent(seasons[key].ToList(), visible[key].ToList());
                }
            }

            return contents;

            InternalItemsQuery Asked(BaseItemKind kind, IEnumerable<Guid> ids, bool? missing) => new(user)
            {
                ItemIds = ids.ToArray(),
                IncludeItemTypes = new[] { kind },
                IsMissing = missing,
                DtoOptions = LibraryReads.StoredColumns,
            };
        }

        /// <summary>Read as Jellyfin reads it: text that is damaged says nothing.</summary>
        private static AiredFacts AiredIn(string? facts)
        {
            try
            {
                return (facts == null ? null : JsonSerializer.Deserialize<AiredFacts>(facts, JsonDefaults.Options)) ?? AiredFacts.None;
            }
            catch (JsonException)
            {
                return AiredFacts.None;
            }
        }

        private sealed record AiredFacts(int? AirsBeforeSeasonNumber, int? AirsAfterSeasonNumber)
        {
            public static readonly AiredFacts None = new(null, null);
        }

        /// <summary>
        /// What the user has watched of the leaves. An episode's marks are read as two columns. Jellyfin keeps one mark for
        /// each number a title is known by; should they contradict each other, Jellyfin says which one counts.
        /// </summary>
        private Dictionary<Guid, (bool Played, long Position)> ReadWatchStates(List<BaseItem> leaves, JUser user)
        {
            var states = new Dictionary<Guid, (bool Played, long Position)>(leaves.Count);
            var whole = leaves.Where(leaf => leaf is not ShortEpisode).ToList();
            var ids = leaves.OfType<ShortEpisode>().Select(episode => episode.Id).ToArray();
            if (ids.Length > 0)
            {
                using var db = _database.CreateDbContext();
                var userId = user.Id;
                var marks = db.UserData
                    .Where(mark => mark.UserId == userId && EF.Parameter(ids).Contains(mark.ItemId))
                    .Select(mark => new { mark.ItemId, mark.Played, mark.PlaybackPositionTicks })
                    .Distinct()
                    .ToList();
                foreach (var title in marks.GroupBy(mark => mark.ItemId))
                {
                    if (title.Skip(1).Any())
                    {
                        if (_libraryManager.FindItem(title.Key) is { } item) whole.Add(item);
                        continue;
                    }

                    states[title.Key] = (title.First().Played, title.First().PlaybackPositionTicks);
                }
            }

            if (whole.Count == 0) return states;
            // One query for the whole batch (Jellyfin 12 API).
            foreach (var (id, data) in _userDataManager.GetUserDataBatch(whole, user))
            {
                if (data != null) states[id] = (data.Played, data.PlaybackPositionTicks);
            }

            return states;
        }

        private static void AddLeaves(IEnumerable<BaseItem> items, List<BaseItem> leaves, HashSet<Guid> seen)
        {
            foreach (var item in items)
            {
                AddLeaf(item, leaves, seen);
            }
        }

        private static void AddLeaf(BaseItem item, List<BaseItem> leaves, HashSet<Guid> seen)
        {
            // Videos and audio are the item kinds that expose media sources
            // (the previous walk kept exactly the leaves with a source).
            // Missing (virtual) episodes are kept, as before: no file, so no
            // size, but their metadata runtime counts towards progress.
            if ((item is Video || item is Audio) && seen.Add(item.Id))
            {
                leaves.Add(item);
            }
        }

        /// <summary>
        /// Sum of the leaves' sizes, restricted to one media source when
        /// <paramref name="mediaSourceId"/> is given. A media source id is the
        /// owning item's id in "N" format, so for the common single-version
        /// item this is just the item's own size. Videos with alternate
        /// versions (linked or local, or being one themselves) still resolve
        /// their media sources so every version counts, exactly as before.
        /// </summary>
        private static long SumSize(List<BaseItem> leaves, Dictionary<Guid, List<MediaBrowser.Model.Dto.MediaSourceInfo>> multiVersionSources, string? mediaSourceId)
        {
            long total = 0;
            foreach (var leaf in leaves)
            {
                if (multiVersionSources.TryGetValue(leaf.Id, out var sources))
                {
                    foreach (var source in sources)
                    {
                        if (string.IsNullOrEmpty(mediaSourceId)
                            || string.Equals(source.Id, mediaSourceId, StringComparison.OrdinalIgnoreCase))
                        {
                            total += source.Size ?? 0;
                        }
                    }

                    continue;
                }

                if (string.IsNullOrEmpty(mediaSourceId)
                    || string.Equals(leaf.Id.ToString("N", CultureInfo.InvariantCulture), mediaSourceId, StringComparison.OrdinalIgnoreCase))
                {
                    total += leaf.Size ?? 0;
                }
            }

            return total;
        }

        /// <summary>
        /// Media sources of the leaves that have more than the item itself
        /// (alternate versions), resolved once and shared by the size and
        /// runtime sums. Every other leaf's only source is the item.
        /// </summary>
        private Dictionary<Guid, List<MediaBrowser.Model.Dto.MediaSourceInfo>> GetMultiVersionSources(List<BaseItem> leaves)
        {
            var result = new Dictionary<Guid, List<MediaBrowser.Model.Dto.MediaSourceInfo>>();
            var ids = FindMultiVersionIds(leaves);
            if (ids.Count == 0)
            {
                return result;
            }

            foreach (var leaf in leaves)
            {
                if (ids.Contains(leaf.Id))
                {
                    var whole = leaf is ShortEpisode ? _libraryManager.FindItem(leaf.Id) : leaf;
                    result[leaf.Id] = whole?.GetMediaSources(false).ToList() ?? [];
                }
            }

            return result;
        }

        /// <summary>
        /// Ids of the leaves whose media sources are not simply the item itself:
        /// videos with alternate versions, and channel items (their sources come
        /// from the channel, with their own ids, sizes and runtimes).
        /// </summary>
        private HashSet<Guid> FindMultiVersionIds(List<BaseItem> leaves)
        {
            var result = new HashSet<Guid>();
            var videoIds = new List<Guid>(leaves.Count);
            foreach (var leaf in leaves)
            {
                if (leaf.SourceType == SourceType.Channel)
                {
                    result.Add(leaf.Id);
                    continue;
                }

                if (leaf is not Video video)
                {
                    continue;
                }

                // A secondary version lists its primary (and that one's
                // versions) among its media sources.
                if (video.PrimaryVersionId.HasValue)
                {
                    result.Add(video.Id);
                    continue;
                }

                videoIds.Add(video.Id);
            }

            if (videoIds.Count > 0)
            {
                // One query for the whole batch (Jellyfin 12 API): the subset
                // that owns a linked or local alternate version.
                result.UnionWith(_libraryManager.GetItemIdsWithAlternateVersions(videoIds));
            }

            return result;
        }
    }
}
