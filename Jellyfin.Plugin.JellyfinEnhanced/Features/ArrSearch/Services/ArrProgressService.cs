using System.Globalization;
using System.Text.Json;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services.Acquire;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Querying;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services;

/// <summary>Builds administrator progress and arrival responses from one in-memory snapshot and local library facts.</summary>
public sealed class ArrProgressService(ArrQueueSnapshot queue, BridgeImportReadiness readiness, ILibraryManager library,
    ILogger<ArrProgressService> logger)
{
    private readonly BoundedMap<Guid, bool> _loggedItems = new(4096);

    /// <summary>Returns the current queue/hold revision without querying the library.</summary>
    internal object Revision(PluginConfiguration config, bool arrival, DateTimeOffset now)
    {
        var view = Read(config, arrival, now);
        var fast = view.Queues.Any(destination => destination.HasLiveRows) || (arrival && readiness.HasActive)
            || ArrQueueSnapshot.HasRecentWrite(now, queue.WriteTicks);
        return new { rev = view.Revision, next = fast ? 3 : ArrProgressConfiguration.PollSeconds(config) };
    }

    /// <summary>Returns progress for visible requested items that still have activity.</summary>
    internal object Batch(IEnumerable<Guid> ids, PluginConfiguration config, bool arrival, DateTimeOffset now,
        Func<BaseItem, bool> canSee)
    {
        var view = Read(config, arrival, now);
        var holds = arrival ? readiness.Active().ToLookup(hold => hold.Key) : null;
        var copies = new Dictionary<(bool Movie, int Provider), BaseItem[]>();
        var result = new List<ArrProgressCard>();
        var live = false;
        var finishing = false;
        foreach (var id in ids)
        {
            if (id == Guid.Empty) continue;
            try
            {
                if (library.GetItemById(id) is not { } item || !canSee(item)) continue;
                var series = LibrarySeriesResolver.FindSeries(item, library);
                if (series == null && item is Episode or Season)
                {
                    LogSkipped(id);
                    continue;
                }

                var title = ArrItemResolver.ResolveWithSeries(item, series);
                if (title.Kind == ArrMediaKind.Unknown) continue;
                var activity = Activity(item, title, series, view, holds, copies, now);
                var upgrade = item is Video && Playable(item) && !activity.FirstIndexed;
                if (activity.Aggregate && series != null && (activity.Rows.Count > 0 || activity.Held))
                    upgrade = AggregateUpgrade(activity, CoveredEpisodes(item, series, activity, canSee));
                if (Compose(activity, upgrade, title.IsRadarr) is { } progress)
                {
                    live |= activity.Rows.Any(row => row.Live);
                    finishing |= progress.Mode == "almost" && (activity.Held || activity.Rows.Any(row => row.ImportDue));
                    result.Add(new(item.Id.ToString("N"), progress.Mode, progress.Pct, progress.Upgrade));
                }
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                LogSkipped(id, exception);
            }
        }

        var poll = ArrProgressConfiguration.PollSeconds(config);
        var next = finishing ? 2 : live ? ArrProgressConfiguration.LivePollSeconds(poll) : poll;
        return new { rev = view.Revision, next, items = result };
    }

    /// <summary>
    /// Returns the details page's readiness, version fingerprint, and optional progress; null when the page is gone.
    /// </summary>
    internal object? Item(BaseItem item, PluginConfiguration config, bool ring, bool arrival, DateTimeOffset now,
        Func<BaseItem, bool> canSee)
    {
        // A kind JE does not follow (a person, collection, album, folder, plain video) gets an empty read: never "gone",
        // and it does not renew the queue's interest.
        if (ArrItemResolver.ResolveWithSeries(item, null).Kind == ArrMediaKind.Unknown)
        {
            return new
            {
                id = item.Id.ToString("N"),
                kind = (string?)null,
                key = (string?)null,
                parentId = (string?)null,
                ready = false,
                versions = 0,
                fp = ArrInstanceConfiguration.Hash(string.Empty),
                readyEpisodes = (int?)null,
                progress = (ArrProgressIndicator?)null,
                next = (int?)null,
                rev = Read(config, arrival, now, interest: false).Revision,
            };
        }

        var view = Read(config, arrival, now);
        var series = LibrarySeriesResolver.FindSeries(item, library);
        var title = ArrItemResolver.ResolveWithSeries(item, series);
        if (item is Movie movie && OwnedMoviePrimary(movie, Key(title), canSee) != null) return null;
        // Jellyfin keeps a missing episode until a series refresh, even once its file is indexed as another item. Such a
        // page is gone, so the client asks the arrival route, which opens the playable twin. A twin the bridge is still
        // reading is not opened yet: the bridge removes the missing episode once it is ready.
        if (item is Episode && !Playable(item) && series != null
            && Successor(item.Id, series.Id, Key(title), canSee) is { } successor && Guid.TryParse(successor, out var twinId)
            && !(arrival && library.GetItemById(twinId) is { } twin && readiness.Pending(twin.Id, twin.Path)))
            return null;

        var holds = arrival ? readiness.Active().ToLookup(hold => hold.Key) : null;
        var activity = Activity(item, title, series, view, holds, new(), now);
        var aggregate = item is Season or Series;
        var playable = Playable(item);
        var upgrade = item is Video && playable && !activity.FirstIndexed;
        var (versions, fp) = VersionFacts(item);
        int? readyEpisodes = null;
        if (aggregate && series != null)
        {
            var titleHolds = holds?[TitleKey(title)].ToArray() ?? [];
            var episodes = PlayableEpisodes(item, series, activity.Rows, canSee).ToArray();
            readyEpisodes = episodes.Count(episode => !arrival || (!readiness.Pending(episode.Id, episode.Path)
                && !titleHolds.Any(hold => EpisodeHoldMatches(hold, episode, series.Path))));
            upgrade = AggregateUpgrade(activity, episodes);
        }

        var progress = Compose(activity, upgrade, title.IsRadarr);
        var poll = ArrProgressConfiguration.PollSeconds(config);
        return new
        {
            id = item.Id.ToString("N"),
            kind = title.Kind.ToString().ToLowerInvariant(),
            key = Key(title),
            parentId = FormatId(item is Movie ? item.ParentId : item is Series ? Guid.Empty : series?.Id ?? Guid.Empty),
            ready = aggregate || (playable && !activity.Held),
            versions,
            fp,
            readyEpisodes,
            progress = ring ? progress : null,
            next = activity.Held || (progress?.Mode == "almost" && activity.Rows.Any(row => row.ImportDue)) ? 2
                : progress != null ? (activity.Rows.Any(row => row.Live) ? ArrProgressConfiguration.LivePollSeconds(poll) : poll)
                : activity.Recent ? 3 : (int?)null,
            rev = view.Revision,
        };
    }

    /// <summary>Finds a uniquely visible successor under the original physical parent.</summary>
    internal string? Successor(Guid itemId, Guid parentId, string? key, Func<BaseItem, bool> canSee)
    {
        if (itemId == Guid.Empty || string.IsNullOrEmpty(key)) return null;
        var old = library.GetItemById(itemId);
        var parts = key.Split(':');
        if (parts is ["movie", "tmdb", _] && Positive(parts[2]) is int movieId)
        {
            if (old is Movie movie)
            {
                return OwnedMoviePrimary(movie, key, canSee)?.Id.ToString("N");
            }

            if (old != null || parentId == Guid.Empty) return null;
            return Unique(TitleCopies(true, movieId).OfType<Movie>().Where(item => item.Id != itemId
                && item.ParentId == parentId && IsPrimary(item) && Playable(item) && canSee(item)
                && Key(ArrItemResolver.Resolve(item, library)) == key));
        }

        if (parts is not ["tv", "tvdb", _, _, _] || Positive(parts[2]) is not int tvdb
            || !TryNumber(parts[3], 's', out var season) || !TryNumber(parts[4], 'e', out var number)
            || parentId == Guid.Empty || library.GetItemById(parentId) is not Series series || !canSee(series)
            || ArrItemResolver.ResolveWithSeries(series, series).SeriesTvdbId != tvdb
            || (old != null && (old is not Episode episode || !InSeries(episode, parentId)
                || !canSee(episode) || Key(ArrItemResolver.ResolveWithSeries(episode, series)) != key)))
            return null;

        return Unique(Episodes(parentId, season).Where(episode => episode.Id != itemId && Playable(episode)
            && episode.ParentIndexNumber == season && episode.ContainsEpisodeNumber(number) && canSee(episode)));
    }

    private Movie? OwnedMoviePrimary(Movie movie, string? key, Func<BaseItem, bool> canSee)
    {
        var owner = movie.PrimaryVersionId ?? movie.OwnerId;
        return key != null && owner is Guid id && id != Guid.Empty && id != movie.Id
            && library.GetItemById(id) is Movie primary && IsPrimary(primary) && Playable(primary) && canSee(primary)
            && Key(ArrItemResolver.Resolve(primary, library)) == key ? primary : null;
    }

    private void LogSkipped(Guid id, Exception? exception = null)
    {
        if (logger.IsEnabled(LogLevel.Debug) && _loggedItems.TryAdd(id, true))
            logger.LogDebug(exception, "[Arr Search] Could not resolve arr progress for item {ItemId}", id);
    }

    private ArrProgressQueueView Read(PluginConfiguration config, bool arrival, DateTimeOffset now, bool interest = true)
    {
        if (interest) queue.MarkInterest(now);
        return queue.Read(ArrInstanceConfiguration.Capture(config).Generation, readiness, arrival, config);
    }

    private ItemActivity Activity(BaseItem item, ArrResolvedItem title, Series? series, ArrProgressQueueView view,
        ILookup<string?, ImportReadinessEntry>? holds, Dictionary<(bool Movie, int Provider), BaseItem[]> copies, DateTimeOffset now)
    {
        var provider = title.IsRadarr ? title.TmdbId : title.SeriesTvdbId;
        var copyPath = title.IsRadarr ? item.Path : series?.Path;
        var titleKey = TitleKey(title);
        var matchedHolds = titleKey == null || holds == null ? []
            : holds[titleKey].Where(hold => HoldMatches(hold, item, title, copyPath)).ToArray();
        var held = matchedHolds.Length > 0 || (holds != null && readiness.Pending(item.Id, item.Path));
        var rows = new List<ArrProgressRow>();
        var recent = false;
        if (provider is > 0)
        {
            foreach (var destination in view.Queues.Where(entry => entry.Movie == title.IsRadarr))
            {
                foreach (var row in destination.ByTitle[provider.Value])
                {
                    if (Matches(title, row) && CopyMatches(row.TitlePath)
                        && !(row.ImportBlocked && item is Video && Playable(item)))
                        rows.Add(row);
                }

                recent |= destination.RecentByTitle[provider.Value].Any(entry => entry.Until > now
                    && Matches(title, entry.Row) && CopyMatches(entry.Row.TitlePath));
            }
        }

        // A movie or episode Jellyfin first indexed at a new file's path during its hold is not an upgrade.
        var firstIndexed = item is Video && !string.IsNullOrEmpty(item.Path) && titleKey != null && holds != null
            && holds[titleKey].Any(hold => hold.NewFile && BridgePaths.SamePath(hold.Path, item.Path));
        return new(rows, matchedHolds, held, recent, item is Season or Series, firstIndexed);

        bool CopyMatches(string? arrPath)
        {
            if (string.IsNullOrEmpty(arrPath)) return true;
            if (!string.IsNullOrEmpty(copyPath) && BridgePaths.IsUnder(copyPath, arrPath)) return true;
            var identity = (title.IsRadarr, provider!.Value);
            if (!copies.TryGetValue(identity, out var all))
                copies[identity] = all = TitleCopies(identity.IsRadarr, identity.Value);
            return !all.Any(copy => !string.IsNullOrEmpty(copy.Path) && BridgePaths.IsUnder(copy.Path, arrPath));
        }
    }

    private static bool HoldMatches(ImportReadinessEntry hold, BaseItem item, ArrResolvedItem title, string? path)
    {
        if (string.IsNullOrEmpty(path)) return false;
        if (title.IsRadarr)
            return BridgePaths.SamePath(hold.Path, path)
                || (BridgePaths.Parent(hold.Path) is { } folder && BridgePaths.Parent(path) is { } current
                    && BridgePaths.SamePath(current, folder));
        if (!BridgePaths.IsUnder(hold.Path, path)) return false;
        return item switch
        {
            Series => true,
            Season => hold.Season == title.SeasonNumber,
            Episode episode => EpisodeHoldMatches(hold, episode, path),
            _ => false,
        };
    }

    private static bool EpisodeHoldMatches(ImportReadinessEntry hold, Episode episode, string? seriesPath) =>
        !string.IsNullOrEmpty(seriesPath) && BridgePaths.IsUnder(hold.Path, seriesPath) &&
        Overlaps(episode.ParentIndexNumber, episode.IndexNumber, TagEpisodeIndex.EndOf(episode.IndexNumber, episode.IndexNumberEnd), hold.Season, hold.Episode, hold.EpisodeEnd);

    private static bool Matches(ArrResolvedItem item, ArrProgressRow row) => item.Kind switch
    {
        ArrMediaKind.Movie or ArrMediaKind.Series => true,
        ArrMediaKind.Season => row.Season.HasValue && row.Season == item.SeasonNumber,
        ArrMediaKind.Episode => (row.EpisodeTvdbId is > 0 && row.EpisodeTvdbId == item.EpisodeTvdbId)
            || Overlaps(item.SeasonNumber, item.EpisodeNumber, item.EpisodeNumberEnd, row.Season, row.Episode, row.EpisodeEnd),
        _ => false,
    };

    private static bool Overlaps(int? leftSeason, int? leftStart, int? leftEnd, int? rightSeason, int? rightStart, int? rightEnd)
        => leftSeason.HasValue && leftSeason == rightSeason && leftStart is int left && rightStart is int right
            && right <= (leftEnd ?? left) && (rightEnd ?? right) >= left;

    private IEnumerable<Episode> PlayableEpisodes(BaseItem item, Series series, List<ArrProgressRow> rows,
        Func<BaseItem, bool> canSee) =>
        Episodes(series, (item as Season)?.IndexNumber, rows.Any(row => row.EpisodeTvdbId is > 0))
            .Where(episode => (item is not Season season || episode.ParentIndexNumber == season.IndexNumber)
                && Playable(episode) && canSee(episode));

    private IEnumerable<Episode> CoveredEpisodes(BaseItem item, Series series, ItemActivity activity, Func<BaseItem, bool> canSee)
    {
        if (item is Season) return PlayableEpisodes(item, series, activity.Rows, canSee);

        // Numbered rows and holds are answered by their seasons. A Sonarr row's episode provider ID that its season did
        // not find (no usable numbering, or Sonarr numbers the episode differently from Jellyfin) shares one lookup per
        // series card. A season pack's rows never do: a pack the season does not have is new episodes.
        var packs = activity.Rows.Where(row => row.Season != null && !string.IsNullOrEmpty(row.DownloadId))
            .GroupBy(row => (row.Season, Download: row.DownloadId!.ToUpperInvariant()))
            .Where(download => download.Count() > 1).SelectMany(download => download).ToHashSet();
        var unmatched = activity.Rows.Where(row => row.EpisodeTvdbId is > 0 && !packs.Contains(row)
                && row.EpisodeEnd.GetValueOrDefault() <= row.Episode.GetValueOrDefault())
            .Select(row => row.EpisodeTvdbId!.Value).ToHashSet();
        var seasons = activity.Rows.Select(row => row.Season).Concat(activity.Holds.Select(hold => hold.Season))
            .OfType<int>().Distinct();
        var episodes = seasons.SelectMany(season => Episodes(series, season, activity.Rows.Any(row => row.EpisodeTvdbId is > 0)))
            .Where(episode => Playable(episode) && canSee(episode)).ToList();
        foreach (var episode in episodes)
            if (ArrItemResolver.ProviderInt(episode, "Tvdb") is int id) unmatched.Remove(id);

        if (unmatched.Count > 0)
        {
            episodes.AddRange(Episodes(series, includeProviderIds: true, tvdbId: unmatched.Count == 1 ? unmatched.Single() : null)
                .Where(episode => ArrItemResolver.ProviderInt(episode, "Tvdb") is int id && unmatched.Contains(id)
                    && Playable(episode) && canSee(episode)));
        }
        return episodes;
    }

    private static bool AggregateUpgrade(ItemActivity activity, IEnumerable<Episode> episodes)
    {
        var bySeason = episodes.OrderBy(episode => episode.IndexNumber).ToLookup(episode => episode.ParentIndexNumber);
        var providers = activity.Rows.Any(row => row.EpisodeTvdbId is > 0)
            ? bySeason.SelectMany(season => season).Select(episode => ArrItemResolver.ProviderInt(episode, "Tvdb")).ToHashSet()
            : null;
        // A blocked import that covers only playable episodes contributes nothing, so Compose never sees it (P13).
        activity.Rows.RemoveAll(row => row.ImportBlocked && RowUpgrades(row));
        return (activity.Rows.Count > 0 || activity.Holds.Length > 0) && activity.Rows.All(RowUpgrades)
            && activity.Holds.All(hold => CoversRange(hold.Season, hold.Episode, hold.EpisodeEnd, hold.NewFile ? hold.Path : null));

        bool RowUpgrades(ArrProgressRow row) =>
            (row.EpisodeTvdbId is > 0 && providers?.Contains(row.EpisodeTvdbId) == true
                && row.EpisodeEnd.GetValueOrDefault() <= row.Episode.GetValueOrDefault())
            || CoversRange(row.Season, row.Episode, row.EpisodeEnd);

        bool CoversRange(int? season, int? start, int? end, string? newPath = null)
        {
            if (season == null || start is not int first) return false;
            var last = end ?? first;
            long next = first;
            foreach (var episode in bySeason[season])
            {
                if (episode.IndexNumber is not int number) continue;
                if (number > next) break;
                if (newPath != null && episode.Path != null && BridgePaths.SamePath(episode.Path, newPath)) continue;
                next = Math.Max(next, (long)TagEpisodeIndex.LastOf(number, episode.IndexNumberEnd) + 1);
                if (next > last) return true;
            }
            return false;
        }
    }

    private static readonly string[] WaitingModes = ["warning", "unavailable", "paused", "delayed"];

    private static ArrProgressIndicator? Compose(ItemActivity activity, bool upgrade, bool movie)
    {
        var rows = activity.Rows;
        // A readiness hold is almost for the movie or episode it covers. A season or series keeps its downloads' rollup:
        // a hold on one episode never turns another episode's download into a spinner.
        var heldItem = activity.Held && !activity.Aggregate;
        if (rows.Count >= 2)
        {
            var downloading = rows.Any(row => row.Mode == "pct" || (row.Mode == "busy" && !row.Queued));
            if (rows.All(row => row.Mode == "almost") || (heldItem && !downloading)) return new("almost", null, upgrade);
            if (!movie && !heldItem && rows[0].DownloadId is { Length: > 0 } id &&
                rows.All(row => row.Mode == "pct" && row.Pct.HasValue && string.Equals(id, row.DownloadId, StringComparison.OrdinalIgnoreCase)))
                return new("pct", rows.Min(row => row.Pct), upgrade);
            // With nothing downloading, the state that most needs attention speaks for the rows.
            var waiting = downloading ? null : WaitingModes.FirstOrDefault(mode => rows.Any(row => row.Mode == mode));
            return new(waiting ?? "busy", null, upgrade);
        }
        if (heldItem || (activity.Held && rows.All(row => row.Mode == "almost")))
            return new("almost", null, upgrade);
        return rows.Count == 0 ? null : new(rows[0].Mode!, rows[0].Pct, upgrade);
    }

    private BaseItem[] TitleCopies(bool movie, int provider) => library.GetItemList(new InternalItemsQuery
    {
        HasAnyProviderId = new Dictionary<string, string> { [movie ? "Tmdb" : "Tvdb"] = provider.ToString(CultureInfo.InvariantCulture) },
        IncludeItemTypes = [movie ? BaseItemKind.Movie : BaseItemKind.Series],
        Recursive = true,
        GroupByPresentationUniqueKey = false,
        DtoOptions = LibraryReads.WithProviderIds,
    }).ToArray();

    /// <summary>
    /// A series' episodes as Jellyfin's own pages list them, by the key each carries of its series, which is an index;
    /// by ancestor the library's whole ancestor table is read.
    /// </summary>
    private IEnumerable<Episode> Episodes(Series series, int? seasonNumber = null, bool includeProviderIds = false, int? tvdbId = null) =>
        Episodes(series.Id, seasonNumber, includeProviderIds, tvdbId, series.PresentationUniqueKey);

    /// <summary>Without <paramref name="seriesKey"/> an episode is found from the moment it is indexed, before it has that key.</summary>
    private IEnumerable<Episode> Episodes(Guid seriesId, int? seasonNumber = null, bool includeProviderIds = false, int? tvdbId = null, string? seriesKey = null)
    {
        if (seriesId == Guid.Empty) return [];
        return library.GetItemList(new InternalItemsQuery
        {
            IncludeItemTypes = [BaseItemKind.Episode],
            AncestorIds = string.IsNullOrEmpty(seriesKey) ? [seriesId] : [],
            SeriesPresentationUniqueKey = seriesKey,
            ParentIndexNumber = seasonNumber,
            HasAnyProviderId = tvdbId is int id ? new Dictionary<string, string> { ["Tvdb"] = id.ToString(CultureInfo.InvariantCulture) } : null,
            Recursive = true,
            IsVirtualItem = false,
            GroupByPresentationUniqueKey = false,
            DtoOptions = new DtoOptions(false)
            {
                EnableImages = false,
                EnableUserData = false,
                Fields = includeProviderIds ? [ItemFields.ProviderIds] : [],
            },
        }).OfType<Episode>().Where(episode => InSeries(episode, seriesId) && IsPrimary(episode)).DistinctBy(episode => episode.Id);
    }

    private static bool IsPrimary(Video video)
    {
        return (video.PrimaryVersionId ?? video.OwnerId) == Guid.Empty;
    }

    private (int Count, string Fingerprint) VersionFacts(BaseItem item)
    {
        if (item is not Video) return (0, ArrInstanceConfiguration.Hash(string.Empty));
        var sources = item.GetMediaSources(false);
        var facts = sources.Select(source =>
        {
            var id = Guid.TryParse(source.Id, out var parsed) ? parsed : Guid.Empty;
            var version = id == item.Id ? item : id != Guid.Empty ? library.GetItemById(id) : null;
            if (version == null && !string.IsNullOrEmpty(source.Path))
                version = BridgePaths.SamePath(item.Path ?? string.Empty, source.Path) ? item : library.FindByPath(source.Path, false);
            return new { id = source.Id, source.Path, size = version?.Size ?? source.Size, modified = version?.DateModified.Ticks };
        }).OrderBy(source => source.id, StringComparer.Ordinal).ThenBy(source => source.Path, StringComparer.Ordinal);
        return (sources.Count, ArrInstanceConfiguration.Hash(JsonSerializer.Serialize(facts)));
    }

    private static string? TitleKey(ArrResolvedItem item) => item.Kind switch
    {
        ArrMediaKind.Movie when item.TmdbId is int tmdb => FormattableString.Invariant($"movie:tmdb:{tmdb}"),
        ArrMediaKind.Series or ArrMediaKind.Season or ArrMediaKind.Episode when item.SeriesTvdbId is int tvdb
            => FormattableString.Invariant($"tv:tvdb:{tvdb}"),
        _ => null,
    };

    private static string? Key(ArrResolvedItem item)
    {
        var key = TitleKey(item);
        if (item.Kind is ArrMediaKind.Movie or ArrMediaKind.Series || key == null) return key;
        if (item.SeasonNumber is not int season) return null;
        var seasonKey = FormattableString.Invariant($"{key}:s{season}");
        return item.Kind == ArrMediaKind.Season ? seasonKey
            : item.EpisodeNumber is int episode ? FormattableString.Invariant($"{seasonKey}:e{episode}") : null;
    }

    private static bool InSeries(Episode episode, Guid seriesId) =>
        episode.SeriesId == seriesId || (episode.SeriesId == Guid.Empty && episode.FindParent<Series>()?.Id == seriesId);

    private static string? Unique(IEnumerable<BaseItem> candidates)
    {
        var ids = candidates.Select(candidate => candidate.Id).Distinct().Take(2).ToArray();
        return ids.Length == 1 ? ids[0].ToString("N") : null;
    }

    private static bool Playable(BaseItem item) => !item.IsVirtualItem && !string.IsNullOrWhiteSpace(item.Path);
    private static string? FormatId(Guid id) => id == Guid.Empty ? null : id.ToString("N");
    private static int? Positive(string value) => int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var id) && id > 0 ? id : null;
    private static bool TryNumber(string value, char prefix, out int number)
    {
        number = default;
        return value.Length > 1 && value[0] == prefix
            && int.TryParse(value.AsSpan(1), NumberStyles.None, CultureInfo.InvariantCulture, out number);
    }

    private sealed record ItemActivity(List<ArrProgressRow> Rows, ImportReadinessEntry[] Holds, bool Held, bool Recent, bool Aggregate,
        bool FirstIndexed);

    /// <summary>Artwork progress, without upstream identity or title data.</summary>
    internal sealed record ArrProgressIndicator(string Mode, double? Pct, bool Upgrade);

    /// <summary>One requested item with active artwork progress.</summary>
    internal sealed record ArrProgressCard(string Id, string Mode, double? Pct, bool Upgrade);
}
