using System;
using System.Collections.Generic;
using System.Linq;
using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Persistence;
using Microsoft.EntityFrameworkCore;
using NextUnwatchedBoundary = Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard.SpoilerNextUnwatchedService.NextUnwatchedBoundary;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    /// <summary>The seasons of a series a user has watched an episode of.</summary>
    /// <param name="Seasons">Their ids.</param>
    /// <param name="Shown">Those, and the ones that show without being started.</param>
    /// <param name="Series">The series whose episodes counted: more than the one asked about where Jellyfin shows several folders as one series.</param>
    internal sealed record StartedSeasons(IReadOnlySet<Guid> Seasons, IReadOnlySet<Guid> Shown, IReadOnlyCollection<Guid> Series);

    /// <summary>An episode of a user's library and whether Jellyfin counts it as played by them.</summary>
    internal sealed record EpisodeProgress(Guid Id, Guid SeriesId, Guid? SeasonId, int? Season, int? Number, bool Played);

    /// <summary>Reads how far a user is in any number of series at once, and by what other names guarded titles are known.</summary>
    internal interface ISeriesProgressReader
    {
        /// <summary>
        /// What an administrator set that decides which titles the user may see, as text to compare
        /// (<see cref="SeriesProgressReader.LimitsOf"/>); null when there is no such user. Throws when it cannot be read.
        /// </summary>
        string? ReadLimits(Guid userId);

        /// <summary>The seasons the user has started, for every series asked about. Throws when they cannot be read.</summary>
        IReadOnlyDictionary<Guid, StartedSeasons> ReadStartedSeasons(User user, IReadOnlyCollection<Guid> seriesIds);

        /// <summary>The next episode for the user in each series; a series without one is left out. Throws when they cannot be read.</summary>
        IReadOnlyDictionary<Guid, NextUnwatchedBoundary> ReadNextEpisodes(User user, IReadOnlyCollection<Guid> seriesIds);

        /// <summary>Which of these films and episodes Jellyfin counts as played by the user: they or another version of them. Throws when that cannot be read.</summary>
        IReadOnlySet<Guid> ReadPlayed(User user, IReadOnlyCollection<Guid> titleIds);

        /// <summary>The same for every film of the library, from what the user has played: most have played few of them.</summary>
        IReadOnlySet<Guid> ReadPlayedFilms(User user);

        /// <summary>The episodes of these series the user may see. Throws when they cannot be read.</summary>
        IReadOnlyList<EpisodeProgress> ReadEpisodesOf(User user, IReadOnlyCollection<Guid> seriesIds);

        /// <summary>Those of these episodes the user may see. Throws when they cannot be read.</summary>
        IReadOnlyList<EpisodeProgress> ReadEpisodes(User user, IReadOnlyCollection<Guid> episodeIds);

        /// <summary>
        /// How many episodes of each series are there, or how many of them Jellyfin counts as played by the user; a series
        /// without any is left out. Throws when they cannot be read.
        /// </summary>
        /// <param name="playedBy">The user, or null for all episodes.</param>
        /// <param name="seriesId">The series, or null for every one.</param>
        IReadOnlyDictionary<Guid, int> CountEpisodes(User? playedBy, Guid? seriesId = null);

        /// <summary>The titles the user is in the middle of: films, episodes, and the series of those. Throws when they cannot be read.</summary>
        IReadOnlySet<Guid> ReadInProgress(User user);

        /// <summary>The ids other services know the titles by, by the name of the service in lower case. Throws when they cannot be read.</summary>
        IReadOnlyDictionary<Guid, IReadOnlyDictionary<string, string>> ReadProviderIds(IReadOnlyCollection<Guid> titleIds, IReadOnlyCollection<string> providers);
    }

    /// <summary>
    /// The reader over Jellyfin's database. It reads the few columns the answers need, for all the series of a page
    /// together: Jellyfin's own item queries load whole episodes, one season or series at a time, and their
    /// "is played" filter alone takes over half a second in a library of 66,000 episodes. What the user may not see
    /// is left out by Jellyfin's own access filter. Ids go as one parameter: SQLite takes 32,766 of them at most.
    /// </summary>
    internal sealed class SeriesProgressReader(IDbContextFactory<JellyfinDbContext> databases, IItemQueryHelpers queries, IServerConfigurationManager configuration) : ISeriesProgressReader
    {
        // Jellyfin stores an item's kind as the name of its class.
        private static readonly string SeriesType = typeof(Series).FullName!;
        private static readonly string SeasonType = typeof(Season).FullName!;
        private static readonly string EpisodeType = typeof(Episode).FullName!;
        private static readonly string MovieType = typeof(Movie).FullName!;

        /// <summary>
        /// The part of a user that Jellyfin's access filter looks at. The user's row version would not do: it moves every
        /// minute the user is active, and stays when only the tags change.
        /// </summary>
        /// <param name="user">The user.</param>
        /// <returns>Text that differs when the limits do.</returns>
        public static string LimitsOf(User user)
            => Limits(user.MaxParentalRatingScore, user.MaxParentalRatingSubScore, user.Preferences.Select(list => ((PreferenceKind?)list.Kind, (string?)list.Value)));

        /// <inheritdoc />
        public string? ReadLimits(Guid userId)
        {
            using var db = databases.CreateDbContext();
            var rows = db.Users
                .Where(user => user.Id == userId)
                .SelectMany(
                    user => user.Preferences.Where(list => list.Kind == PreferenceKind.BlockedTags || list.Kind == PreferenceKind.AllowedTags || list.Kind == PreferenceKind.BlockUnratedItems).DefaultIfEmpty(),
                    (user, list) => new { user.MaxParentalRatingScore, user.MaxParentalRatingSubScore, Kind = (PreferenceKind?)list!.Kind, Value = (string?)list.Value })
                .ToList();
            return rows.Count == 0 ? null : Limits(rows[0].MaxParentalRatingScore, rows[0].MaxParentalRatingSubScore, rows.Select(row => (row.Kind, row.Value)));
        }

        /// <inheritdoc />
        public IReadOnlyDictionary<Guid, StartedSeasons> ReadStartedSeasons(User user, IReadOnlyCollection<Guid> seriesIds)
        {
            var asked = seriesIds.ToList();
            using var db = databases.CreateDbContext();
            var merged = (
                from own in db.BaseItems
                join other in db.BaseItems on own.PresentationUniqueKey equals other.PresentationUniqueKey
                where EF.Parameter(asked).Contains(own.Id) && other.Type == SeriesType
                select new { own.Id, Other = other.Id }).ToList().ToLookup(pair => pair.Id, pair => pair.Other);
            var folders = asked.ToDictionary(id => id, id => (IReadOnlyCollection<Guid>)merged[id].Append(id).ToHashSet());
            var all = folders.Values.SelectMany(ids => ids).Distinct().ToList();
            var seasons = db.BaseItems
                .Where(season => season.Type == SeasonType && season.SeriesId != null && EF.Parameter(all).Contains(season.SeriesId.Value))
                .Select(season => new { season.Id, Series = season.SeriesId!.Value, season.IndexNumber, Key = season.PresentationUniqueKey })
                .ToList();
            var watched = Watched(db, user, all)
                .Select(episode => new { Series = episode.SeriesId!.Value, episode.SeasonId, Number = episode.ParentIndexNumber })
                .Distinct()
                .ToList();
            // As a season page lists them: by default a season holds every episode of its number, and the specials that aired in it.
            var byNumber = configuration.Configuration.DisplaySpecialsWithinSeasons;
            var aired = new List<(Guid Series, int Number)>();
            if (byNumber && watched.Where(episode => episode.Number == 0).Select(episode => episode.Series).Distinct().ToList() is { Count: > 0 } withSpecials)
            {
                foreach (var special in Watched(db, user, withSpecials).Where(episode => episode.ParentIndexNumber == 0).AsEnumerable())
                {
                    if (queries.DeserializeBaseItem(special) is Episode { AiredSeasonNumber: { } number }) aired.Add((special.SeriesId!.Value, number));
                }
            }

            var seasonsOf = seasons.ToLookup(season => season.Series);
            var watchedOf = watched.ToLookup(episode => episode.Series);
            var airedOf = aired.ToLookup(special => special.Series, special => special.Number);
            return folders.ToDictionary(series => series.Key, series =>
            {
                var own = series.Value.SelectMany(id => seasonsOf[id]).ToList();
                var episodes = series.Value.SelectMany(id => watchedOf[id]).ToList();
                var filedIn = episodes.Select(episode => episode.SeasonId).OfType<Guid>().ToHashSet();
                var sameSeason = own.Where(season => filedIn.Contains(season.Id) && season.Key != null).Select(season => season.Key).ToHashSet();
                var numbers = byNumber
                    ? episodes.Select(episode => episode.Number).OfType<int>().Concat(series.Value.SelectMany(id => airedOf[id])).ToHashSet()
                    : [];
                var started = own
                    .Where(season => filedIn.Contains(season.Id) || sameSeason.Contains(season.Key) || (season.IndexNumber is { } number && numbers.Contains(number)))
                    .Select(season => season.Id)
                    .ToHashSet();
                return new StartedSeasons(started, own.Where(season => SpoilerUserResolver.SeasonAlwaysShows(season.IndexNumber)).Select(season => season.Id).Concat(started).ToHashSet(), series.Value);
            });
        }

        /// <inheritdoc />
        public IReadOnlyDictionary<Guid, NextUnwatchedBoundary> ReadNextEpisodes(User user, IReadOnlyCollection<Guid> seriesIds)
        {
            var asked = seriesIds.ToList();
            var userId = user.Id;
            using var db = databases.CreateDbContext();
            // The specials are left out, or a pile of unwatched ones would hold the next episode in season 0. Episodes
            // without a number come first and leave the series without a next episode.
            return Episodes(db, user, asked)
                .Where(episode => episode.ParentIndexNumber != 0
                    && !episode.UserData!.Any(mark => mark.UserId == userId && mark.Played)
                    && !db.BaseItems.Any(version => version.PrimaryVersionId == episode.Id && version.UserData!.Any(mark => mark.UserId == userId && mark.Played)))
                .Select(episode => new { Series = episode.SeriesId!.Value, episode.Id, Season = episode.ParentIndexNumber, Number = episode.IndexNumber, episode.SortName })
                .ToList()
                .GroupBy(episode => episode.Series)
                .Select(series => series.OrderBy(episode => episode.Season).ThenBy(episode => episode.Number).ThenBy(episode => episode.SortName, StringComparer.Ordinal).First())
                .Where(first => first.Season > 0 && first.Number != null)
                .ToDictionary(first => first.Series, first => new NextUnwatchedBoundary(first.Id, first.Season!.Value, first.Number!.Value));
        }

        /// <inheritdoc />
        public IReadOnlySet<Guid> ReadPlayed(User user, IReadOnlyCollection<Guid> titleIds)
        {
            var asked = titleIds.ToList();
            using var db = databases.CreateDbContext();
            return Played(db, user, queries.ApplyAccessFiltering(
                    db,
                    db.BaseItems.AsNoTracking().Where(title => EF.Parameter(asked).Contains(title.Id)),
                    new InternalItemsQuery(user) { IncludeOwnedItems = true }))
                .Select(title => title.Id)
                .ToHashSet();
        }

        /// <inheritdoc />
        public IReadOnlySet<Guid> ReadPlayedFilms(User user)
        {
            using var db = databases.CreateDbContext();
            return PlayedOfMany(db, user, queries.ApplyAccessFiltering(
                    db,
                    db.BaseItems.AsNoTracking().Where(film => film.Type == MovieType),
                    new InternalItemsQuery(user) { IncludeOwnedItems = true }))
                .Select(film => film.Id)
                .ToHashSet();
        }

        /// <inheritdoc />
        public IReadOnlyList<EpisodeProgress> ReadEpisodesOf(User user, IReadOnlyCollection<Guid> seriesIds)
        {
            using var db = databases.CreateDbContext();
            return WithProgress(db, user, Episodes(db, user, seriesIds.ToList()));
        }

        /// <inheritdoc />
        public IReadOnlyList<EpisodeProgress> ReadEpisodes(User user, IReadOnlyCollection<Guid> episodeIds)
        {
            var asked = episodeIds.ToList();
            using var db = databases.CreateDbContext();
            return WithProgress(db, user, queries.ApplyAccessFiltering(
                db,
                db.BaseItems.AsNoTracking().Where(episode => EF.Parameter(asked).Contains(episode.Id) && episode.Type == EpisodeType && !episode.IsVirtualItem && episode.SeriesId != null),
                new InternalItemsQuery(user)));
        }

        /// <inheritdoc />
        public IReadOnlyDictionary<Guid, int> CountEpisodes(User? playedBy, Guid? seriesId = null)
        {
            using var db = databases.CreateDbContext();
            var episodes = queries.ApplyAccessFiltering(
                db,
                db.BaseItems.AsNoTracking().Where(episode => episode.Type == EpisodeType && !episode.IsVirtualItem && (seriesId == null ? episode.SeriesId != null : episode.SeriesId == seriesId)),
                playedBy == null ? new InternalItemsQuery() : new InternalItemsQuery(playedBy));
            return (playedBy == null ? episodes : seriesId == null ? PlayedOfMany(db, playedBy, episodes) : Played(db, playedBy, episodes))
                .GroupBy(episode => episode.SeriesId!.Value)
                .Select(series => new { series.Key, Count = series.Count() })
                .ToDictionary(series => series.Key, series => series.Count);
        }

        /// <inheritdoc />
        public IReadOnlySet<Guid> ReadInProgress(User user)
        {
            var userId = user.Id;
            using var db = databases.CreateDbContext();
            return db.UserData
                .Where(mark => mark.UserId == userId && mark.PlaybackPositionTicks > 0)
                .Join(db.BaseItems, mark => mark.ItemId, title => title.Id, (_, title) => new { title.Id, title.SeriesId })
                .AsEnumerable()
                .SelectMany(title => title.SeriesId is { } series ? new[] { title.Id, series } : [title.Id])
                .ToHashSet();
        }

        /// <inheritdoc />
        public IReadOnlyDictionary<Guid, IReadOnlyDictionary<string, string>> ReadProviderIds(IReadOnlyCollection<Guid> titleIds, IReadOnlyCollection<string> providers)
        {
            var asked = titleIds.ToList();
            var names = providers.Select(provider => provider.ToLowerInvariant()).ToList();
            using var db = databases.CreateDbContext();
            return db.BaseItemProviders
                .Where(id => EF.Parameter(asked).Contains(id.ItemId) && names.Contains(id.ProviderId.ToLower()) && id.ProviderValue != "")
                .Select(id => new { id.ItemId, Provider = id.ProviderId.ToLower(), id.ProviderValue })
                .AsEnumerable()
                .GroupBy(id => id.ItemId)
                .ToDictionary(title => title.Key, title => (IReadOnlyDictionary<string, string>)title.DistinctBy(id => id.Provider).ToDictionary(id => id.Provider, id => id.ProviderValue));
        }

        private static string Limits(int? score, int? subScore, IEnumerable<(PreferenceKind? Kind, string? Value)> lists)
            => string.Join('\n', lists
                .Where(list => list.Kind is PreferenceKind.BlockedTags or PreferenceKind.AllowedTags or PreferenceKind.BlockUnratedItems && !string.IsNullOrEmpty(list.Value))
                .OrderBy(list => list.Kind)
                .Select(list => $"{list.Kind}={list.Value}")
                .Prepend($"{score}.{subScore}"));

        private static List<EpisodeProgress> WithProgress(JellyfinDbContext db, User user, IQueryable<BaseItemEntity> episodes)
        {
            var played = Played(db, user, episodes).Select(episode => episode.Id).ToHashSet();
            return episodes
                .Select(episode => new { episode.Id, Series = episode.SeriesId!.Value, episode.SeasonId, Season = episode.ParentIndexNumber, Number = episode.IndexNumber })
                .AsEnumerable()
                .Select(episode => new EpisodeProgress(episode.Id, episode.Series, episode.SeasonId, episode.Season, episode.Number, played.Contains(episode.Id)))
                .ToList();
        }

        // Jellyfin's own rule for a film or an episode, watched in any of its versions, without the part about folders that
        // makes its filter slow.
        private static IQueryable<BaseItemEntity> Played(JellyfinDbContext db, User user, IQueryable<BaseItemEntity> titles)
        {
            var userId = user.Id;
            return titles.Where(title =>
                title.UserData!.Any(mark => mark.UserId == userId && mark.Played)
                || db.BaseItems.Any(version => version.PrimaryVersionId == title.Id && version.UserData!.Any(mark => mark.UserId == userId && mark.Played))
                || (title.PrimaryVersionId != null && db.BaseItems.Any(version =>
                    (version.Id == title.PrimaryVersionId || version.PrimaryVersionId == title.PrimaryVersionId) && version.UserData!.Any(mark => mark.UserId == userId && mark.Played))));
        }

        // The same rule for the whole library: what the user has played is looked up once, not again for each title.
        private static IQueryable<BaseItemEntity> PlayedOfMany(JellyfinDbContext db, User user, IQueryable<BaseItemEntity> titles)
        {
            var userId = user.Id;
            var marked = db.UserData.Where(mark => mark.UserId == userId && mark.Played).Select(mark => mark.ItemId);
            var markedVersions = db.BaseItems.Where(version => version.PrimaryVersionId != null && marked.Contains(version.Id)).Select(version => version.PrimaryVersionId!.Value);
            return titles.Where(title =>
                marked.Contains(title.Id)
                || markedVersions.Contains(title.Id)
                || (title.PrimaryVersionId != null && (marked.Contains(title.PrimaryVersionId.Value) || markedVersions.Contains(title.PrimaryVersionId.Value))));
        }

        // Marks that contradict each other (Jellyfin keeps one per metadata id) do not count as watched.
        private IQueryable<BaseItemEntity> Watched(JellyfinDbContext db, User user, List<Guid> seriesIds)
        {
            var userId = user.Id;
            return Episodes(db, user, seriesIds)
                .Where(episode => episode.UserData!.Any(mark => mark.UserId == userId && mark.Played) && !episode.UserData!.Any(mark => mark.UserId == userId && !mark.Played));
        }

        private IQueryable<BaseItemEntity> Episodes(JellyfinDbContext db, User user, List<Guid> seriesIds)
            => queries.ApplyAccessFiltering(
                db,
                db.BaseItems.AsNoTracking().Where(episode => episode.Type == EpisodeType && !episode.IsVirtualItem && episode.SeriesId != null && EF.Parameter(seriesIds).Contains(episode.SeriesId.Value)),
                new InternalItemsQuery(user));
    }
}
