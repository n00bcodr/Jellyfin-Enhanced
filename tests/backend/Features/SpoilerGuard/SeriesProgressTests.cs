using Jellyfin.Data;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Persistence;
using MediaBrowser.Model.Configuration;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Querying;
using MediaBrowser.Model.Search;
using Moq;
using Database = JE.Tests.Features.Calendar.IntegrationCalendarTests.CalendarDatabase;
using Fixture = JE.Tests.Features.SpoilerGuard.PrivacyFieldFilterTests.Fixture;

namespace JE.Tests.Features.SpoilerGuard;

/// <summary>
/// How far a user is in a series: what is read from Jellyfin's database, how often, and what makes a kept answer go.
/// </summary>
[Collection("Plugin singleton")]
public class SeriesProgressTests
{
    // ---- What is read --------------------------------------------------------------------------------------------

    /// <summary>A database with a viewer, read as in production except for Jellyfin's access filter, which a test sets.</summary>
    private sealed class Library
    {
        private readonly Database _database = new();
        private readonly ServerConfiguration _server = new();

        public User Viewer { get; } = new("viewer", "default", "default") { Id = Guid.NewGuid() };

        public bool SpecialsWithinSeasons { set => _server.DisplaySpecialsWithinSeasons = value; }

        public Func<IQueryable<BaseItemEntity>, IQueryable<BaseItemEntity>> Access { get; set; } = items => items;

        /// <summary>Saves the viewer as Jellyfin's database has them.</summary>
        public void SaveViewer()
        {
            using var db = _database.CreateDbContext();
            if (db.Users.Any(user => user.Id == Viewer.Id)) db.Update(Viewer); else db.Add(Viewer);
            db.SaveChanges();
        }

        public Guid AddSeries(string key) => Add(new BaseItemEntity { Id = Guid.NewGuid(), Type = typeof(Series).FullName!, PresentationUniqueKey = key });

        public Guid AddSeason(Guid series, int? number, string? key = null)
            => Add(new BaseItemEntity { Id = Guid.NewGuid(), Type = typeof(Season).FullName!, SeriesId = series, IndexNumber = number, PresentationUniqueKey = key ?? series + "-" + number });

        public Guid AddEpisode(Guid series, Guid? season, int? seasonNumber, int? number, bool? watched = null, Action<BaseItemEntity>? change = null)
        {
            var episode = new BaseItemEntity { Id = Guid.NewGuid(), Type = typeof(Episode).FullName!, SeriesId = series, SeasonId = season, ParentIndexNumber = seasonNumber, IndexNumber = number, SortName = $"{number:000}" };
            change?.Invoke(episode);
            Add(episode);
            if (watched is { } played) Mark(episode.Id, Viewer.Id, played);
            return episode.Id;
        }

        public void Mark(Guid item, Guid user, bool played, string key = "id", long position = 0)
        {
            using var db = _database.CreateDbContext();
            db.UserData.Add(new UserData { ItemId = item, UserId = user, CustomDataKey = key, Played = played, PlaybackPositionTicks = position, Item = null, User = null });
            db.SaveChanges();
        }

        /// <summary>What another service calls the title.</summary>
        public void Name(Guid item, string service, string id)
        {
            using var db = _database.CreateDbContext();
            db.BaseItemProviders.Add(new BaseItemProvider { ItemId = item, Item = null!, ProviderId = service, ProviderValue = id });
            db.SaveChanges();
        }

        public IReadOnlySet<Guid> Started(params Guid[] series) => Reader().ReadStartedSeasons(Viewer, series).Values.SelectMany(answer => answer.Seasons).ToHashSet();

        public IReadOnlyDictionary<Guid, SpoilerNextUnwatchedService.NextUnwatchedBoundary> Next(params Guid[] series) => Reader().ReadNextEpisodes(Viewer, series);

        public SeriesProgressReader Reader()
        {
            var queries = new Mock<IItemQueryHelpers>();
            queries.Setup(q => q.ApplyAccessFiltering(It.IsAny<JellyfinDbContext>(), It.IsAny<IQueryable<BaseItemEntity>>(), It.Is<InternalItemsQuery>(query => query.User == Viewer || query.User == null)))
                .Returns((JellyfinDbContext _, IQueryable<BaseItemEntity> items, InternalItemsQuery query) => query.User == null ? items : Access(items));
            // Where a special airs is in the part of the item only Jellyfin can read.
            queries.Setup(q => q.DeserializeBaseItem(It.IsAny<BaseItemEntity>(), false))
                .Returns((BaseItemEntity item, bool _) => new Episode { Id = item.Id, ParentIndexNumber = item.ParentIndexNumber, AirsBeforeSeasonNumber = int.Parse(item.Data!) });
            return new SeriesProgressReader(_database, queries.Object, Mock.Of<IServerConfigurationManager>(c => c.Configuration == _server));
        }

        private Guid Add(BaseItemEntity item)
        {
            using var db = _database.CreateDbContext();
            db.BaseItems.Add(item);
            db.SaveChanges();
            return item.Id;
        }
    }

    [Fact]
    public void ASeasonIsStartedOnceOneOfItsOwnEpisodesIsWatchedByThisUser()
    {
        var library = new Library();
        var (show, other) = (library.AddSeries("show"), library.AddSeries("other"));
        var seasons = Enumerable.Range(1, 5).Select(number => library.AddSeason(show, number)).ToArray();
        var otherSeason = library.AddSeason(other, 2);
        library.AddEpisode(show, seasons[0], 1, 1, watched: true);
        library.AddEpisode(show, seasons[1], 2, 1, watched: false);
        library.AddEpisode(show, seasons[1], 2, 2, watched: true);
        // Another user's mark, a missing episode, and marks that contradict each other.
        library.Mark(library.AddEpisode(show, seasons[2], 3, 1), Guid.NewGuid(), true);
        library.AddEpisode(show, seasons[3], 4, 1, watched: true, item => item.IsVirtualItem = true);
        library.Mark(library.AddEpisode(show, seasons[4], 5, 1, watched: true), library.Viewer.Id, false, "older id");
        library.AddEpisode(other, otherSeason, 2, 1, watched: false);

        Assert.Equal(new HashSet<Guid> { seasons[0], seasons[1] }, library.Started(show, other));
        // Watched, but no longer for this user to see.
        library.Access = items => items.Where(item => item.SeasonId != seasons[1]);
        Assert.Equal(new HashSet<Guid> { seasons[0] }, library.Started(show, other));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void AWatchedSpecialStartsTheSeasonItAiredInWhereSeasonsShowTheirSpecials(bool within)
    {
        var library = new Library { SpecialsWithinSeasons = within };
        var show = library.AddSeries("show");
        var (specials, second, third) = (library.AddSeason(show, 0), library.AddSeason(show, 2), library.AddSeason(show, 3));
        library.AddEpisode(show, specials, 0, 1, watched: true, item => item.Data = "2");
        library.AddEpisode(show, specials, 0, 2, watched: false, item => item.Data = "3");
        var started = library.Started(show);
        Assert.Contains(specials, started);
        Assert.Equal(within, started.Contains(second));
        Assert.DoesNotContain(third, started);
    }

    [Fact]
    public void AnEpisodeWithoutANumberStartsTheSeasonItIsFiledUnder()
    {
        var library = new Library();
        var show = library.AddSeries("show");
        var (unnumbered, second) = (library.AddSeason(show, null), library.AddSeason(show, 2));
        library.AddEpisode(show, unnumbered, null, null, watched: true);
        Assert.Equal(new HashSet<Guid> { unnumbered }, library.Started(show));
        library.AddEpisode(show, second, null, null, watched: true);
        Assert.Equal(new HashSet<Guid> { unnumbered, second }, library.Started(show));
    }

    // One series in two folders, which Jellyfin shows as one: watching it in one of them starts the season in both.
    [Fact]
    public void ASeriesInTwoFoldersIsStartedInBoth()
    {
        var library = new Library();
        var (hd, uhd) = (library.AddSeries("same"), library.AddSeries("same"));
        var (hdSeason, uhdSeason) = (library.AddSeason(hd, 2, "same-002"), library.AddSeason(uhd, 2, "same-002"));
        library.AddEpisode(uhd, uhdSeason, 2, 1, watched: true);
        var answer = library.Reader().ReadStartedSeasons(library.Viewer, [hd])[hd];
        Assert.Contains(hdSeason, answer.Seasons);
        // So that a mark in either folder makes the answer go.
        Assert.Equal(new HashSet<Guid> { hd, uhd }, answer.Series.ToHashSet());
    }

    [Fact]
    public void TheNextEpisodeIsTheFirstUnwatchedRegularOne()
    {
        var library = new Library();
        var (show, done, daily) = (library.AddSeries("show"), library.AddSeries("done"), library.AddSeries("daily"));
        library.AddEpisode(show, null, 0, 1);
        library.AddEpisode(show, null, 2, 1);
        var next = library.AddEpisode(show, null, 1, 3, watched: false);
        library.AddEpisode(show, null, 1, 1, watched: true);
        library.AddEpisode(show, null, 1, 4);
        // Watched in another version.
        var versioned = library.AddEpisode(show, null, 1, 2);
        library.AddEpisode(show, null, 1, 2, watched: true, item => item.PrimaryVersionId = versioned);
        library.AddEpisode(done, null, 1, 1, watched: true);
        // Without a number nothing says what comes next.
        library.AddEpisode(daily, null, 1, 1);
        library.AddEpisode(daily, null, null, null);
        library.Access = items => items.Where(item => item.PrimaryVersionId == null);

        var found = library.Next(show, done, daily);
        Assert.Equal(new(next, 1, 3), Assert.Single(found).Value);
        Assert.Equal(show, found.Keys.Single());
    }

    // What Jellyfin's "is played" filter says of a film or an episode.
    [Fact]
    public void ATitleIsPlayedInAnyOfItsVersionsByThisUserWhereTheyMaySeeIt()
    {
        var library = new Library();
        var show = library.AddSeries("show");
        var (played, open, primary, denied) = (library.AddEpisode(show, null, 1, 1, watched: true), library.AddEpisode(show, null, 1, 2, watched: false), library.AddEpisode(show, null, 1, 3), library.AddEpisode(show, null, 1, 4, watched: true));
        library.Mark(open, Guid.NewGuid(), true, "someone else");
        var second = library.AddEpisode(show, null, 1, 3, watched: true, item => item.PrimaryVersionId = primary);
        var third = library.AddEpisode(show, null, 1, 3, change: item => item.PrimaryVersionId = primary);
        library.Access = items => items.Where(item => item.Id != denied);
        Assert.Equal(new HashSet<Guid> { played, primary, second, third }, library.Reader().ReadPlayed(library.Viewer, [played, open, primary, second, third, denied]).ToHashSet());
        Assert.Equal(new HashSet<Guid> { primary }, library.Reader().ReadPlayed(library.Viewer, [open, primary]).ToHashSet());
    }

    // The films of the whole library are read by another statement than some titles: both say the same of each.
    [Fact]
    public void EveryPlayedFilmIsReadWithoutNamingTheFilms()
    {
        var library = new Library();
        var films = new List<Guid>();
        Guid Film(bool? watched, Guid? of = null)
        {
            films.Add(library.AddEpisode(Guid.Empty, null, null, null, watched, item => { item.Type = typeof(MediaBrowser.Controller.Entities.Movies.Movie).FullName!; item.SeriesId = null; item.PrimaryVersionId = of; }));
            return films[^1];
        }

        Film(null);
        Film(false);
        var denied = Film(true);
        foreach (var (primary, first, second) in new (bool?, bool, bool)[] { (null, false, false), (true, false, false), (false, true, false), (null, false, true) })
        {
            var film = Film(primary);
            Film(first, film);
            Film(second, film);
        }

        library.Mark(films[0], Guid.NewGuid(), true);
        library.AddEpisode(library.AddSeries("show"), null, 1, 1, watched: true);
        library.Access = items => items.Where(item => item.Id != denied);
        var played = library.Reader().ReadPlayedFilms(library.Viewer).ToHashSet();
        Assert.Equal(9, played.Count);
        Assert.Equal(library.Reader().ReadPlayed(library.Viewer, films).ToHashSet(), played);
    }

    [Fact]
    public void AnEpisodeIsReadWithItsPlaceAndWhetherItWasPlayedInAnyVersion()
    {
        var library = new Library();
        var (show, other) = (library.AddSeries("show"), library.AddSeries("other"));
        var season = library.AddSeason(show, 2);
        var (first, second) = (library.AddEpisode(show, season, 2, 1), library.AddEpisode(show, null, null, null, watched: false));
        library.AddEpisode(show, season, 2, 1, watched: true, item => { item.PrimaryVersionId = first; item.IsVirtualItem = true; });
        var elsewhere = library.AddEpisode(other, null, 1, 1, watched: true);
        EpisodeProgress[] own = [new(first, show, season, 2, 1, true), new(second, show, null, null, null, false)];
        Assert.Equal(own.ToHashSet(), library.Reader().ReadEpisodesOf(library.Viewer, [show]).ToHashSet());
        Assert.Equal([own[0], new(elsewhere, other, null, 1, 1, true)], library.Reader().ReadEpisodes(library.Viewer, [first, elsewhere, show]).OrderBy(episode => episode.Id == elsewhere));
        library.Access = items => items.Where(item => item.Id != first);
        Assert.Equal([own[1]], library.Reader().ReadEpisodesOf(library.Viewer, [show]));
    }

    [Fact]
    public void EpisodesAreCountedPerSeriesAndThoseOfOneUserApart()
    {
        var library = new Library();
        var (show, other, empty) = (library.AddSeries("show"), library.AddSeries("other"), library.AddSeries("empty"));
        library.AddEpisode(show, null, 1, 1, watched: true);
        library.AddEpisode(show, null, 1, 2, watched: true);
        library.Mark(library.AddEpisode(show, null, 1, 3), Guid.NewGuid(), true);
        library.AddEpisode(show, null, 1, 4, watched: true, item => item.IsVirtualItem = true);
        library.AddEpisode(other, null, 1, 1);
        Assert.Equal(new() { [show] = 3, [other] = 1 }, library.Reader().CountEpisodes(null).ToDictionary());
        Assert.Equal(new() { [show] = 2 }, library.Reader().CountEpisodes(library.Viewer).ToDictionary());
        Assert.Equal(new() { [show] = 2 }, library.Reader().CountEpisodes(library.Viewer, show).ToDictionary());
        Assert.Empty(library.Reader().CountEpisodes(library.Viewer, other));
        Assert.Empty(library.Reader().CountEpisodes(library.Viewer, empty));
    }

    // The whole library is counted by another statement than one series: both follow the same rule for versions of an episode.
    [Fact]
    public void AnEpisodeWatchedInAnyVersionCountsWhetherOneSeriesIsAskedAboutOrAll()
    {
        var library = new Library();
        var show = library.AddSeries("show");
        Guid Version(Guid of, bool? watched) => library.AddEpisode(show, null, 1, 1, watched, item => item.PrimaryVersionId = of);
        foreach (var (primary, first, second, counted) in new (bool? Primary, bool First, bool Second, int Counted)[]
                 {
                     (null, false, false, 0), (true, false, false, 3), (false, true, false, 3), (null, false, true, 3), (true, true, true, 3),
                 })
        {
            var before = library.Reader().CountEpisodes(library.Viewer, show).GetValueOrDefault(show);
            var episode = library.AddEpisode(show, null, 1, 1, primary);
            Version(episode, first);
            Version(episode, second);
            Assert.Equal(before + counted, library.Reader().CountEpisodes(library.Viewer, show).GetValueOrDefault(show));
            Assert.Equal(before + counted, library.Reader().CountEpisodes(library.Viewer).GetValueOrDefault(show));
        }

        library.Mark(library.AddEpisode(show, null, 1, 2), Guid.NewGuid(), true);
        Assert.Equal(12, library.Reader().CountEpisodes(library.Viewer)[show]);
    }

    [Fact]
    public void ATitleInProgressIsReadWithItsSeries()
    {
        var library = new Library();
        var show = library.AddSeries("show");
        var (half, begun) = (library.AddEpisode(show, null, 1, 1), library.AddEpisode(show, null, 1, 2));
        library.Mark(half, library.Viewer.Id, false, position: 5);
        library.Mark(begun, library.Viewer.Id, false);
        library.Mark(library.AddEpisode(library.AddSeries("other"), null, 1, 1), Guid.NewGuid(), false, position: 5);
        Assert.Equal(new HashSet<Guid> { half, show }, library.Reader().ReadInProgress(library.Viewer).ToHashSet());
    }

    // What the access filter reads of a user, and nothing else: activity moves their row version every minute.
    [Fact]
    public void TheLimitsOfAUserAreReadAsTheUserHasThem()
    {
        var library = new Library();
        Assert.Null(library.Reader().ReadLimits(library.Viewer.Id));
        library.Viewer.AddDefaultPermissions();
        library.Viewer.AddDefaultPreferences();
        library.SaveViewer();
        string Limits() { library.SaveViewer(); var read = library.Reader().ReadLimits(library.Viewer.Id)!; Assert.Equal(SeriesProgressReader.LimitsOf(library.Viewer), read); return read; }
        var seen = new List<string> { Limits() };
        library.Viewer.LastActivityDate = DateTime.UnixEpoch;
        library.Viewer.SetPreference(PreferenceKind.OrderedViews, ["one"]);
        Assert.Equal(seen[0], Limits());
        foreach (var change in new Action<User>[]
        {
            user => user.MaxParentalRatingScore = 10, user => user.MaxParentalRatingSubScore = 1, user => user.SetPreference(PreferenceKind.BlockedTags, ["gore"]),
            user => user.SetPreference(PreferenceKind.AllowedTags, ["gore"]), user => user.SetPreference(PreferenceKind.BlockUnratedItems, ["Series"]), user => user.SetPreference(PreferenceKind.BlockedTags, Array.Empty<string>()),
        })
        {
            change(library.Viewer);
            seen.Add(Limits());
        }

        Assert.Equal(seen.Count, seen.Distinct().Count());
    }

    [Fact]
    public void ATitlesOutsideIdsAreReadHoweverTheServiceIsSpelled()
    {
        var library = new Library();
        var (show, other) = (library.AddSeries("show"), library.AddSeries("other"));
        foreach (var (title, service, id) in new[] { (show, "Tmdb", "1433"), (show, "TVDB", "71663"), (show, "Imdb", "tt1"), (show, "Shoko Series", ""), (other, "Tmdb", "7") }) library.Name(title, service, id);
        var ids = library.Reader().ReadProviderIds([show], ["tmdb", "tvdb", "shoko series"]);
        Assert.Equal(new() { ["tmdb"] = "1433", ["tvdb"] = "71663" }, Assert.Single(ids).Value.ToDictionary());
        Assert.Equal(show, Assert.Single(ids).Key);
    }

    [Fact]
    public void SeasonOneAndTheSpecialsShowWithoutBeingStarted()
    {
        var library = new Library();
        var show = library.AddSeries("show");
        var seasons = new int?[] { 0, 1, 2, 3, null }.Select(number => library.AddSeason(show, number)).ToArray();
        library.AddEpisode(show, seasons[3], 3, 1, watched: true);
        var answer = library.Reader().ReadStartedSeasons(library.Viewer, [show])[show];
        Assert.Equal(new HashSet<Guid> { seasons[3] }, answer.Seasons.ToHashSet());
        Assert.Equal(new HashSet<Guid> { seasons[0], seasons[1], seasons[3] }, answer.Shown.ToHashSet());
    }

    // ---- How often it is read, and what makes a kept answer go --------------------------------------------------

    /// <summary>The filter over a guarded library of several series, each with a started second and an unstarted third season.</summary>
    private sealed class Page : IDisposable
    {
        public Page(int series)
        {
            F.Users.Setup(u => u.GetUserById(F.User)).Returns(() => Viewer);
            F.Library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
                q.ItemIds.Length > 0 ? Items.Where(item => q.ItemIds.Contains(item.Id)).ToList() : Items.Where(item => item is Season s ? s.SeriesId == q.ParentId : item is Episode e && e.SeriesId == q.ParentId).ToList());
            F.Data.Setup(d => d.GetUserData(It.IsAny<User>(), It.IsAny<BaseItem>())).Returns((User _, BaseItem item) => new UserItemData { Key = "k", Played = Watched.Contains(item.Id) });
            var state = new Jellyfin.Plugin.JellyfinEnhanced.Configuration.UserSpoilerBlur();
            for (var i = 0; i < series; i++)
            {
                var show = Guid.NewGuid();
                Series.Add(show);
                state.Series[show.ToString("N")] = new();
                foreach (var number in new[] { 2, 3 })
                {
                    var season = new Season { Id = Guid.NewGuid(), SeriesId = show, IndexNumber = number, Name = "The Fall of X" };
                    Items.Add(season);
                    for (var index = 1; index <= 3; index++) Items.Add(new Episode { Id = Guid.NewGuid(), SeriesId = show, SeasonId = season.Id, ParentIndexNumber = number, IndexNumber = index, Name = "Secret" });
                }

                Watched.Add(Episodes(show, 2)[0].Id);
            }

            F.Save(state);
        }

        public Fixture F { get; } = new();

        public User Viewer { get; } = new("viewer", "default", "default");

        public List<Guid> Series { get; } = [];

        public List<BaseItem> Items { get; } = [];

        public HashSet<Guid> Watched { get; } = [];

        public int Reads => F.Progress.Reads.Count;

        public Episode[] Episodes(Guid series, int season) => [.. Items.OfType<Episode>().Where(e => e.SeriesId == series && e.ParentIndexNumber == season)];

        /// <summary>Every unwatched episode as one list answer; the names of the seasons it shows.</summary>
        public async Task<ILookup<Guid, string>> List(Guid[]? series = null)
        {
            var page = Items.OfType<Episode>().Where(e => !Watched.Contains(e.Id) && (series ?? [.. Series]).Contains(e.SeriesId)).Select(e => new BaseItemDto
            {
                Id = e.Id, Type = BaseItemKind.Episode, SeriesId = e.SeriesId, SeasonId = e.SeasonId, SeasonName = "The Fall of X", Name = e.Name, ParentIndexNumber = e.ParentIndexNumber, IndexNumber = e.IndexNumber,
                UserData = new UserItemDataDto { Key = "k", Played = false },
            }).ToArray();
            await F.Invoke(new QueryResult<BaseItemDto> { Items = page, TotalRecordCount = page.Length });
            return page.ToLookup(dto => dto.SeriesId!.Value, dto => dto.SeasonName);
        }

        public void Mark(BaseItem item, bool watched, Guid? user = null)
        {
            if (watched) Watched.Add(item.Id); else Watched.Remove(item.Id);
            F.Data.Raise(d => d.UserDataSaved += null, F.Data.Object, new UserDataSaveEventArgs { UserId = user ?? F.User, Item = item });
        }

        public void Dispose() => F.Dispose();
    }

    [Fact]
    public async Task AListOfManySeriesIsReadOnceAndTheNextOneNotAtAll()
    {
        using var page = new Page(40);
        page.Viewer.Id = page.F.User;
        page.F.Plugin.Plugin.Configuration.SpoilerAdvancedMode = true;
        var names = await page.List();
        // Which seasons are started and which episode is next: one read each for all forty series.
        Assert.Equal(2, page.Reads);
        Assert.All(page.F.Progress.Reads, read => Assert.Equal(40, read.Length));
        Assert.All(names, series => Assert.Equal(["The Fall of X", "The Fall of X", "Season 3", "Season 3", "Season 3"], series));
        await page.List();
        Assert.Equal(2, page.Reads);
    }

    [Fact]
    public async Task AMarkIsReadAgainForItsSeriesOnly()
    {
        using var page = new Page(3);
        page.Viewer.Id = page.F.User;
        await page.List();
        var (changed, kept) = (page.Series[0], page.Series[1]);
        page.Mark(page.Episodes(changed, 3)[0], true);
        var names = await page.List();
        Assert.DoesNotContain("Season 3", names[changed]);
        Assert.Contains("Season 3", names[kept]);
        Assert.Equal([changed], page.F.Progress.Reads[^1]);
        // Taken back, the name goes with it.
        page.Mark(page.Episodes(changed, 3)[0], false);
        Assert.Contains("Season 3", (await page.List())[changed]);
        // Another user's marks and a film change nothing.
        var reads = page.Reads;
        page.Mark(page.Episodes(changed, 2)[1], true, Guid.NewGuid());
        page.Mark(new MediaBrowser.Controller.Entities.Movies.Movie { Id = Guid.NewGuid() }, true);
        await page.List();
        Assert.Equal(reads, page.Reads);
    }

    [Fact]
    public async Task AChangedEpisodeIsReadAgainForItsSeriesOnly()
    {
        using var page = new Page(3);
        page.Viewer.Id = page.F.User;
        await page.List();
        var changed = page.Series[0];
        // The watched episode that started the season is deleted.
        var watched = page.Episodes(changed, 2)[0];
        page.Items.Remove(watched);
        page.F.Library.Raise(l => l.ItemRemoved += null, page.F.Library.Object, new ItemChangeEventArgs { Item = watched });
        Assert.Contains("Season 2", (await page.List())[changed]);
        Assert.Equal([changed], page.F.Progress.Reads[^1]);
        var added = new Episode { Id = Guid.NewGuid(), SeriesId = changed, SeasonId = watched.SeasonId, ParentIndexNumber = 2, IndexNumber = 9 };
        page.Items.Add(added);
        page.Watched.Add(added.Id);
        page.F.Library.Raise(l => l.ItemAdded += null, page.F.Library.Object, new ItemChangeEventArgs { Item = added });
        Assert.DoesNotContain("Season 2", (await page.List())[changed]);
        Assert.Equal(3, page.Reads);
    }

    [Fact]
    public async Task AUserWhoseLimitsAnAdministratorChangedIsReadAgain()
    {
        using var page = new Page(3);
        page.Viewer.Id = page.F.User;
        await page.List();
        // Jellyfin saves the user every minute they are active.
        page.Viewer.OnSavingChanges();
        await page.List();
        Assert.Equal(1, page.Reads);
        // Some plugins save the user without an event, and only the tags: that leaves the row version as it was.
        page.Viewer.AddDefaultPreferences();
        page.Viewer.SetPreference(PreferenceKind.BlockedTags, ["gore"]);
        await page.List();
        Assert.Equal(2, page.Reads);
        await page.List();
        Assert.Equal(2, page.Reads);
    }

    // The whole user is a join of some three hundred rows.
    [Fact]
    public async Task ThePageReadsTheWholeUserOnlyToReadTheirProgress()
    {
        using var page = new Page(3);
        page.Viewer.Id = page.F.User;
        page.F.Progress.Limited = _ => page.Viewer;
        for (var load = 1; load <= 3; load++)
        {
            await page.List();
            page.F.Users.Verify(u => u.GetUserById(It.IsAny<Guid>()), Times.Once);
            Assert.Equal(load, page.F.Progress.LimitReads);
        }
    }

    [Fact]
    public async Task AUserWhoIsGoneHasStartedNothing()
    {
        using var page = new Page(2);
        page.F.Progress.Limited = _ => null;
        Assert.All(await page.List(), series => Assert.All(series, name => Assert.StartsWith("Season ", name)));
        Assert.Equal(0, page.Reads);
    }

    [Fact]
    public async Task AnAnswerIsUsedForFiveMinutesAtMost()
    {
        using var page = new Page(1);
        page.Viewer.Id = page.F.User;
        var now = DateTime.UtcNow.Ticks;
        page.F.Next.ClockTicksForTest = () => now;
        await page.List();
        now += TimeSpan.FromMinutes(5).Ticks - 1;
        await page.List();
        Assert.Equal(1, page.Reads);
        now += 1;
        await page.List();
        Assert.Equal(2, page.Reads);
    }

    [Fact]
    public async Task WhatCannotBeReadIsHiddenAskedOnceAndAskedAgainByTheNextRequest()
    {
        using var page = new Page(5);
        page.Viewer.Id = page.F.User;
        page.F.Progress.Failure = new InvalidOperationException("fixture: database is locked");
        Assert.All(await page.List(), series => Assert.All(series, name => Assert.StartsWith("Season ", name)));
        Assert.Equal(1, page.Reads);
        page.F.Progress.Failure = null;
        Assert.All(await page.List(), series => Assert.Contains("The Fall of X", series));
        Assert.Equal(2, page.Reads);
    }

    // Home sends its rows at the same moment.
    [Fact]
    public async Task RequestsThatArriveDuringAReadUseItsAnswer()
    {
        using var page = new Page(4);
        page.Viewer.Id = page.F.User;
        using var reading = new ManualResetEventSlim();
        using var finish = new ManualResetEventSlim();
        page.F.Progress.OnRead = () => { reading.Set(); Assert.True(finish.Wait(Until.Hang)); };
        var rows = Enumerable.Range(0, 6).Select(_ => Task.Run(() => page.List())).ToArray();
        Assert.True(reading.Wait(Until.Hang));
        finish.Set();
        foreach (var row in await Task.WhenAll(rows).WaitAsync(Until.Hang)) Assert.All(row, series => Assert.Contains("The Fall of X", series));
        Assert.Equal(1, page.Reads);
    }

    [Fact]
    public async Task AMarkInTheOtherFolderOfASeriesMakesTheAnswerGo()
    {
        using var page = new Page(2);
        page.Viewer.Id = page.F.User;
        page.F.Progress.Merged = page.Series;
        await page.List([page.Series[0]]);
        page.Mark(page.Episodes(page.Series[1], 3)[0], true);
        await page.List([page.Series[0]]);
        Assert.Equal(2, page.Reads);
    }

    [Fact]
    public async Task ASearchLooksItsHintsUpTogetherAndOnlyThoseThatCanBeGuarded()
    {
        using var page = new Page(20);
        page.Viewer.Id = page.F.User;
        var lists = 0;
        page.F.Library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.ItemIds.Length > 0))).Returns((InternalItemsQuery q) => { lists++; return page.Items.Where(item => q.ItemIds.Contains(item.Id)).ToList(); });
        SearchHint Hint(BaseItem item) => new() { Id = item.Id, Type = item.GetBaseItemKind(), Name = item.Name, MatchedTerm = "Secret", IndexNumber = item.IndexNumber, ParentIndexNumber = item.ParentIndexNumber };
        var hints = page.Items.Select(Hint).ToArray();
        var film = new SearchHint { Id = Guid.NewGuid(), Type = BaseItemKind.Movie, Name = "Film", MatchedTerm = "Fi" };
        await page.F.Invoke(new SearchHintResult([.. hints, film], hints.Length + 1), "Search", "GetSearchHints");
        Assert.Equal(1, lists);
        page.F.Library.Verify(l => l.GetItemById(It.IsAny<Guid>()), Times.Never);
        Assert.Equal(1, page.Reads);
        Assert.All(hints.Where(h => h.Type == BaseItemKind.Season), h => Assert.Equal(h.IndexNumber == 2 ? "The Fall of X" : "Season 3", h.Name));
        Assert.All(hints.Where(h => h.Type == BaseItemKind.Episode), h => Assert.Equal(page.Watched.Contains(h.Id) ? "Secret" : $"Season {h.ParentIndexNumber}, Episode {h.IndexNumber}", h.Name));
        Assert.Equal(("Film", "Fi"), (film.Name, film.MatchedTerm));
    }

    [Fact]
    public async Task SearchHintsThatCannotBeLookedUpAreHiddenAfterOneTry()
    {
        using var page = new Page(5);
        page.Viewer.Id = page.F.User;
        var lists = 0;
        page.F.Library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns(() => { lists++; throw new InvalidOperationException("fixture: database is locked"); });
        var hints = page.Items.Select(item => new SearchHint { Id = item.Id, Type = item.GetBaseItemKind(), Name = item.Name, MatchedTerm = "Secret" }).ToArray();
        await page.F.Invoke(new SearchHintResult(hints, hints.Length), "Search", "GetSearchHints");
        Assert.All(hints, hint => Assert.DoesNotContain("Secret", hint.Name + hint.MatchedTerm));
        Assert.All(hints, hint => Assert.DoesNotContain("The Fall", hint.Name));
        Assert.Equal(1, lists);
    }

    // ---- The tags of a guarded library ----------------------------------------------------------------------------

    private static (SpoilerTagDataStripper Stripper, SpoilerTagStripPolicy Policy, Dictionary<string, TagCacheEntry> Entries) Tags(Page page)
    {
        var config = page.F.Plugin.Plugin.Configuration;
        (config.SpoilerStripTags, config.SpoilerStripRatings) = (true, false);
        var state = new Jellyfin.Plugin.JellyfinEnhanced.Configuration.UserSpoilerBlur();
        foreach (var show in page.Series) state.Series[show.ToString("N")] = new();
        var resolver = new SpoilerUserResolver(page.F.Plugin.Core.Manager, page.F.Library.Object, page.F.Plugin.Core.Logger, null!);
        page.F.Library.Setup(l => l.GetItemIds(It.Is<InternalItemsQuery>(q => q.IsPlayed == true))).Returns((InternalItemsQuery q) => [.. q.ItemIds.Where(page.Watched.Contains)]);
        return (new(page.F.Library.Object, page.F.Data.Object, resolver, page.F.Next), SpoilerTagDataStripper.CreatePolicy(config, state)!, page.Items.ToDictionary(item => item.Id.ToString("N"), item => new TagCacheEntry
        {
            Type = item.GetBaseItemKind().ToString(), SeriesId = (item is Season season ? season.SeriesId : ((Episode)item).SeriesId).ToString("N"), Genres = ["Secret"],
        }));
    }

    [Fact]
    public void TheTagsOfAGuardedLibraryTakeOneReadOfItsSeasonsAndOneOfWhatWasPlayed()
    {
        using var page = new Page(40);
        var (stripper, policy, stored) = Tags(page);
        for (var load = 1; load <= 2; load++)
        {
            var entries = new Dictionary<string, TagCacheEntry>(stored);
            stripper.StripTagCache(policy, page.Viewer, entries);
            // Season 2 of each series is started, by the one episode that was watched.
            Assert.All(page.Items, item => Assert.Equal(item is Season ? item.IndexNumber == 2 : page.Watched.Contains(item.Id), entries[item.Id.ToString("N")].Genres is ["Secret"]));
            Assert.Equal(40, Assert.Single(page.F.Progress.Reads).Length);
            Assert.Equal(load, page.F.Progress.PlayedReads.Count);
        }

        page.F.Library.Verify(l => l.GetItemById(It.IsAny<Guid>()), Times.Never);
        page.F.Library.Verify(l => l.GetItemById<BaseItem>(It.IsAny<Guid>()), Times.Never);
    }

    [Fact]
    public void TheTagsAreAllHiddenWhenProgressCannotBeRead()
    {
        using var page = new Page(3);
        var (stripper, policy, entries) = Tags(page);
        page.F.Progress.Failure = new InvalidOperationException("fixture: database is locked");
        stripper.StripTagCache(policy, page.Viewer, entries);
        Assert.All(entries.Values, entry => Assert.Empty(entry.Genres!));
        page.F.Progress.Failure = null;
        var (_, _, again) = Tags(page);
        stripper.StripTagCache(policy, page.Viewer, again);
        Assert.Contains(again.Values, entry => entry.Genres is ["Secret"]);
    }

    [Fact]
    public void ABatchOfSeasonsIsReadOnce()
    {
        using var page = new Page(12);
        var (stripper, policy, _) = Tags(page);
        var seasons = page.Items.OfType<Season>().ToList();
        // One whose series is not guarded is left out.
        var open = new Season { Id = Guid.NewGuid(), SeriesId = Guid.NewGuid(), IndexNumber = 2 };
        var batch = new MovieScopeBatch(policy.State);
        SpoilerTagDataStripper.NameSeries(policy, [.. seasons, open], batch);
        Assert.All(seasons, season => Assert.Equal(season.IndexNumber == 2 ? SpoilerTagDataStub.None : SpoilerTagDataStub.Season, stripper.GetTagDataStub(policy, page.Viewer, season, batch)));
        Assert.Equal(SpoilerTagDataStub.None, stripper.GetTagDataStub(policy, page.Viewer, open, batch));
        Assert.Equal(page.Series.ToHashSet(), Assert.Single(page.F.Progress.Reads).ToHashSet());
    }
}
