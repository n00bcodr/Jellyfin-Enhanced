using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Moq;
using NextUnwatchedBoundary = Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard.SpoilerNextUnwatchedService.NextUnwatchedBoundary;

namespace JE.Tests;

/// <summary>
/// Reads how far a user is in a series from the test's own library and watched marks instead of Jellyfin's database
/// (<see cref="SeriesProgressReader"/> has its own tests). The library lists the seasons and episodes when it is asked
/// for the items of a series; a season it does not list is found by the id its episodes carry.
/// </summary>
internal sealed class SeriesProgressFake(ILibraryManager library, IUserManager users, IUserDataManager marks) : ISeriesProgressReader
{
    /// <summary>The next episode of a series, where a test sets it; else the first the library lists as unwatched.</summary>
    public Func<User, Guid, NextUnwatchedBoundary?>? Next { get; set; }

    /// <summary>The series asked about, one entry per read.</summary>
    public List<Guid[]> Reads { get; } = [];

    /// <summary>The titles asked about, one entry per read.</summary>
    public List<Guid[]> PlayedReads { get; } = [];

    /// <summary>The series or episodes whose episodes were asked for, one entry per read.</summary>
    public List<Guid[]> EpisodeReads { get; } = [];

    /// <summary>Whose played episodes were counted, null for all episodes there are; one entry per count.</summary>
    public List<Guid?> Counts { get; } = [];

    /// <summary>The titles whose outside ids were asked for, one entry per read.</summary>
    public List<Guid[]> ProviderIdReads { get; } = [];

    /// <summary>What a read runs into, when it fails.</summary>
    public Exception? Failure { get; set; }

    /// <summary>Runs during each read.</summary>
    public Action? OnRead { get; set; }

    /// <summary>The folders Jellyfin shows as one series.</summary>
    public IReadOnlyCollection<Guid>? Merged { get; set; }

    /// <summary>The service over such a reader.</summary>
    public static SpoilerNextUnwatchedService Service(ILibraryManager library, IUserManager users, IUserDataManager marks, Jellyfin.Plugin.JellyfinEnhanced.Logger logger)
        => Service(library, users, marks, logger, out _);

    /// <summary>As above, with the reader.</summary>
    public static SpoilerNextUnwatchedService Service(ILibraryManager library, IUserManager users, IUserDataManager marks, Jellyfin.Plugin.JellyfinEnhanced.Logger logger, out SeriesProgressFake reader)
        => new(library, users, marks, logger, reader = new SeriesProgressFake(library, users, marks));

    /// <summary>The tag strip over such a service.</summary>
    public static SpoilerTagDataStripper Stripper(ILibraryManager library, IUserDataManager marks, SpoilerUserResolver resolver)
        => new(library, marks, resolver, Service(library, Mock.Of<IUserManager>(), marks, null!));

    /// <summary>How often the limits of a user were read.</summary>
    public int LimitReads { get; private set; }

    /// <summary>The user whose limits are read, where a test counts how often the whole user is read; else the user manager's.</summary>
    public Func<Guid, User?>? Limited { get; set; }

    public string? ReadLimits(Guid userId)
    {
        LimitReads++;
        return (Limited ?? users.GetUserById)(userId) is { } user ? SeriesProgressReader.LimitsOf(user) : null;
    }

    public IReadOnlyDictionary<Guid, StartedSeasons> ReadStartedSeasons(User user, IReadOnlyCollection<Guid> seriesIds)
    {
        Begin(seriesIds);
        return seriesIds.ToDictionary(id => id, id =>
        {
            var items = (Merged ?? [id]).SelectMany(folder => Items(user, folder)).ToList();
            var watched = items.OfType<Episode>().Where(episode => marks.GetUserData(user, episode)?.Played == true).ToList();
            var started = items.OfType<Season>().Where(season => watched.Exists(episode => episode.SeasonId == season.Id || (season.IndexNumber != null && episode.ParentIndexNumber == season.IndexNumber)))
                .Select(season => season.Id).Concat(watched.Select(episode => episode.SeasonId)).ToHashSet();
            return new StartedSeasons(started, items.OfType<Season>().Where(season => season.IndexNumber <= 1).Select(season => season.Id).Concat(started).ToHashSet(), Merged ?? [id]);
        });
    }

    public IReadOnlyDictionary<Guid, NextUnwatchedBoundary> ReadNextEpisodes(User user, IReadOnlyCollection<Guid> seriesIds)
    {
        Begin(seriesIds);
        var found = new Dictionary<Guid, NextUnwatchedBoundary>();
        foreach (var id in seriesIds)
        {
            if ((Next != null ? Next(user, id) : FirstUnwatched(user, id)) is { } next) found[id] = next;
        }

        return found;
    }

    public IReadOnlySet<Guid> ReadPlayed(User user, IReadOnlyCollection<Guid> titleIds)
    {
        PlayedReads.Add([.. titleIds]);
        if (Failure != null) throw Failure;
        return (library.GetItemIds(new InternalItemsQuery(user) { ItemIds = [.. titleIds], IsPlayed = true, IncludeOwnedItems = true }) ?? []).ToHashSet();
    }

    public IReadOnlySet<Guid> ReadPlayedFilms(User user)
    {
        if (Failure != null) throw Failure;
        return (library.GetItemIds(new InternalItemsQuery(user) { IncludeItemTypes = [BaseItemKind.Movie], IsPlayed = true, IncludeOwnedItems = true }) ?? []).ToHashSet();
    }

    public IReadOnlyList<EpisodeProgress> ReadEpisodesOf(User user, IReadOnlyCollection<Guid> seriesIds)
        => Episodes(user, seriesIds, seriesIds.SelectMany(id => library.GetItemList(new InternalItemsQuery(user) { ParentId = id, Recursive = true, IncludeItemTypes = [BaseItemKind.Episode] }) ?? []));

    public IReadOnlyList<EpisodeProgress> ReadEpisodes(User user, IReadOnlyCollection<Guid> episodeIds)
        => Episodes(user, episodeIds, library.GetItemList(new InternalItemsQuery(user) { ItemIds = [.. episodeIds], IncludeItemTypes = [BaseItemKind.Episode] }) ?? []);

    private List<EpisodeProgress> Episodes(User user, IReadOnlyCollection<Guid> asked, IEnumerable<BaseItem> items)
    {
        EpisodeReads.Add([.. asked]);
        if (Failure != null) throw Failure;
        var episodes = items.OfType<Episode>().ToList();
        var played = (library.GetItemIds(new InternalItemsQuery(user) { ItemIds = [.. episodes.Select(episode => episode.Id)], IsPlayed = true }) ?? []).ToHashSet();
        return [.. episodes.Select(episode => new EpisodeProgress(episode.Id, episode.SeriesId, episode.SeasonId == Guid.Empty ? null : episode.SeasonId, episode.ParentIndexNumber, episode.IndexNumber, played.Contains(episode.Id)))];
    }

    public IReadOnlyDictionary<Guid, int> CountEpisodes(User? playedBy, Guid? seriesId = null)
    {
        Counts.Add(playedBy?.Id);
        if (Failure != null) throw Failure;
        return (library.GetItemList(new InternalItemsQuery(playedBy) { IncludeItemTypes = [BaseItemKind.Episode], IsPlayed = playedBy == null ? null : true, ParentId = seriesId ?? Guid.Empty }) ?? [])
            .OfType<Episode>().GroupBy(episode => episode.SeriesId).ToDictionary(series => series.Key, series => series.Count());
    }

    public IReadOnlySet<Guid> ReadInProgress(User user)
        => (library.GetItemList(new InternalItemsQuery(user) { IsResumable = true }) ?? []).SelectMany(item => item is Episode episode ? new[] { item.Id, episode.SeriesId } : [item.Id]).ToHashSet();

    public IReadOnlyDictionary<Guid, IReadOnlyDictionary<string, string>> ReadProviderIds(IReadOnlyCollection<Guid> titleIds, IReadOnlyCollection<string> providers)
    {
        ProviderIdReads.Add([.. titleIds]);
        return titleIds.Select(library.GetItemById).OfType<BaseItem>().DistinctBy(item => item.Id).ToDictionary(item => item.Id, item => (IReadOnlyDictionary<string, string>)(item.ProviderIds ?? [])
            .Where(id => providers.Contains(id.Key.ToLowerInvariant()) && !string.IsNullOrEmpty(id.Value)).ToDictionary(id => id.Key.ToLowerInvariant(), id => id.Value));
    }

    private void Begin(IReadOnlyCollection<Guid> seriesIds)
    {
        Reads.Add([.. seriesIds]);
        OnRead?.Invoke();
        if (Failure != null) throw Failure;
    }

    private NextUnwatchedBoundary? FirstUnwatched(User user, Guid seriesId)
        => library.GetItemList(new InternalItemsQuery(user) { ParentId = seriesId, Recursive = true, IncludeItemTypes = [BaseItemKind.Episode], IsPlayed = false })
            ?.OfType<Episode>().FirstOrDefault() is { ParentIndexNumber: { } season and > 0, IndexNumber: { } number } first ? new(first.Id, season, number) : null;

    private List<BaseItem> Items(User user, Guid seriesId)
        => (library.GetItemList(new InternalItemsQuery(user) { ParentId = seriesId, Recursive = true, IncludeItemTypes = [BaseItemKind.Season, BaseItemKind.Episode] }) ?? [])
            .Where(item => item is Season season ? season.SeriesId == seriesId : item is Episode episode && episode.SeriesId == seriesId).ToList();
}
