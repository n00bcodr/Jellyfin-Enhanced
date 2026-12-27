using Jellyfin.Data;
using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Calendar;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests.Features.Calendar;

/// <summary>GET arr/calendar: each event has an id of its own and links the library item it is about.</summary>
[Collection("Plugin singleton")]
public class CalendarLibraryItemTests
{
    private sealed class Lab : IDisposable
    {
        public ApiPluginFixture F { get; } = new();
        public User Viewer { get; } = new("viewer", "default", "default") { Id = Guid.NewGuid() };
        public string Movies { get; set; } = "[]";
        public string Episodes { get; set; } = "[]";
        /// <summary>What the second Radarr and Sonarr answer (<see cref="AddSecondInstances"/>).</summary>
        public string SecondMovies { get; set; } = "[]";
        public string SecondEpisodes { get; set; } = "[]";
        public string Role { get; set; } = "User";
        /// <summary>False: the caller has no user record, like a user removed meanwhile.</summary>
        public bool UserKnown { get; set; } = true;
        /// <summary>The caller is a program with an API key: its id is empty, and Jellyfin throws when asked for that user.</summary>
        public bool ApiKey { get; set; }
        private readonly IntegrationCalendarTests.CalendarDatabase database = new();
        private readonly Mock<ILibraryManager> library = new Mock<ILibraryManager>().ListsWhatItOpens();
        private readonly Mock<IUserDataManager> marks = new();
        private readonly IntegrationTransport transport;

        public Lab()
        {
            var c = F.Plugin.Configuration;
            c.CalendarPageEnabled = true;
            c.CalendarFilterByLibraryAccess = true;
            c.RadarrUrl = "http://127.0.0.1/radarr"; c.RadarrApiKey = "arr-secret";
            c.SonarrUrl = "http://127.0.0.1/sonarr"; c.SonarrApiKey = "arr-secret";
            transport = new IntegrationTransport((request, _) =>
            {
                var path = request.RequestUri!.AbsolutePath;
                var second = path.Contains("/second/", StringComparison.Ordinal);
                return Task.FromResult(IntegrationTransport.Response(path.StartsWith("/radarr/", StringComparison.Ordinal)
                    ? (second ? SecondMovies : Movies) : (second ? SecondEpisodes : Episodes)));
            });
        }

        /// <summary>Two Radarr and two Sonarr servers; the two of a kind have the same name.</summary>
        public void AddSecondInstances()
        {
            static string Two(string name) => JsonSerializer.Serialize(new[] { "first", "second" }.Select(place =>
                new { Name = name, Url = $"http://127.0.0.1/{name.ToLowerInvariant()}/{place}", ApiKey = "k", Enabled = true }));
            F.Plugin.Configuration.RadarrInstances = Two("Radarr");
            F.Plugin.Configuration.SonarrInstances = Two("Sonarr");
        }

        /// <summary>Puts an item into the library; the viewer can open it only when <paramref name="open"/>.</summary>
        public Guid Add<T>(bool open, params (string Provider, string Value)[] ids) where T : BaseItem, new()
        {
            var item = new T { Id = Guid.NewGuid() };
            using var db = database.CreateDbContext();
            db.BaseItems.Add(new BaseItemEntity { Id = item.Id, Type = typeof(T).FullName! });
            db.BaseItemProviders.AddRange(ids.Select(id => new BaseItemProvider { Item = null!, ItemId = item.Id, ProviderId = id.Provider, ProviderValue = id.Value }));
            db.SaveChanges();
            library.Setup(l => l.GetItemById<BaseItem>(item.Id)).Returns(item);
            library.Setup(l => l.GetItemById<BaseItem>(item.Id, Viewer)).Returns(open ? item : null);
            // As Jellyfin does once it is saved.
            item.ProviderIds = ids.ToDictionary(id => id.Provider, id => id.Value);
            library.Raise(l => l.ItemAdded += null, library.Object, new ItemChangeEventArgs { Item = item });
            return item.Id;
        }

        public Mock<ILibraryManager> Library => library;
        public int Lookups => database.Lookups;

        /// <summary>Puts a film into the library that the viewer has watched and has on the watchlist.</summary>
        public Guid AddWatched(string tmdb)
        {
            var id = Add<Movie>(open: true, ("Tmdb", tmdb));
            library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.ItemIds.Contains(id)))).Returns([new PlacedMovie(true) { Id = id }]);
            marks.Setup(m => m.GetUserDataBatch(It.IsAny<IReadOnlyList<BaseItem>>(), Viewer)).Returns((IReadOnlyList<BaseItem> items, User _) =>
                items.ToDictionary(item => item.Id, item => new UserItemData { Key = item.Id.ToString(), Played = true, Likes = true }));
            return id;
        }

        public async Task<List<ArrItem>> Events() => JsonSerializer.Deserialize<List<ArrItem>>((await Answer()).GetProperty("events"))!;

        public async Task<JsonElement> Answer(string more = "")
        {
            var users = new Mock<IUserManager>();
            users.Setup(u => u.GetUserById(Viewer.Id)).Returns(UserKnown ? Viewer : null);
            users.Setup(u => u.GetUserById(Guid.Empty)).Throws(new ArgumentException("Guid can't be empty"));
            var controller = (JeCalendarController)ApiAssetTests.Controller(typeof(JeCalendarController), F.Core, transport, database, users.Object, library.Object,
                new Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental.SeerrParentalFilter(Mock.Of<IHttpClientFactory>(), users.Object,
                    Mock.Of<MediaBrowser.Model.Globalization.ILocalizationManager>(), Mock.Of<MediaBrowser.Controller.Configuration.IServerConfigurationManager>(), F.Core.Logger), marks.Object);
            controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", (ApiKey ? Guid.Empty : Viewer.Id).ToString()), new Claim(ClaimTypes.Role, Role)], "test"));
            controller.Request.QueryString = new Microsoft.AspNetCore.Http.QueryString("?start=2026-10-01&end=2026-11-01" + more);
            var root = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await controller.GetCalendarEvents()).Value);
            Assert.Equal(0, root.GetProperty("errors").GetArrayLength());
            return root;
        }

        public void Dispose() { transport.Dispose(); F.Dispose(); }
    }

    private static string Movie(int tmdb, string? imdb = null) => JsonSerializer.Serialize(new[] { new { id = 1, title = "Movie", tmdbId = tmdb, imdbId = imdb, digitalRelease = "2026-10-10", path = "/movies/Movie" } });
    private static string Episode(int seriesTvdb, int episodeTvdb) => JsonSerializer.Serialize(new[] { new { id = 1, title = "Pilot", seasonNumber = 1, episodeNumber = 1, tvdbId = episodeTvdb, airDateUtc = "2026-10-10T12:00:00Z", series = new { title = "Series", tvdbId = seriesTvdb, path = "/tv/Series" } } });

    [Fact]
    public async Task NoKeyAddressOrFolderIsAmongWhatABrowserKeepsOfAMonth()
    {
        using var lab = new Lab { Role = "Administrator" };
        var c = lab.F.Plugin.Configuration;
        (c.RadarrUrl, c.SonarrUrl) = ("http://marked.invalid/radarr", "http://marked.invalid/sonarr");
        lab.Movies = Movie(550).Replace("/movies/", "/marked/").Replace("\"title\"", "\"images\":[{\"coverType\":\"poster\",\"url\":\"/marked/poster.jpg\"}],\"title\"");
        lab.Episodes = Episode(100, 200).Replace("/tv/", "/marked/");
        var month = await lab.Answer("&states=true");
        Assert.Equal(2, month.GetProperty("events").GetArrayLength());
        await KeptAnswers.HoldNoneOf(["arr-secret", "marked"], "Pilot", month);
    }

    // 0 is what an arr sends for an id it does not know: it must not find a library item that was saved with a 0 as well.
    [Fact]
    public async Task TheIdZeroFindsNoLibraryItem()
    {
        using var lab = new Lab();
        var item = lab.Add<MediaBrowser.Controller.Entities.Movies.Movie>(open: true, ("Tmdb", "0"));
        lab.Movies = Movie(0);
        Assert.DoesNotContain(await lab.Events(), e => e.ItemId == item);
    }

    [Fact]
    public async Task EventsOfTwoInstancesNeverShareAnId()
    {
        using var lab = new Lab();
        var c = lab.F.Plugin.Configuration;
        c.CalendarFilterByLibraryAccess = false;
        // Two instances may even have the same name.
        static string Two(string name) => JsonSerializer.Serialize(new[] { new { Name = name, Url = $"http://127.0.0.1/{name.ToLowerInvariant()}/a", ApiKey = "k", Enabled = true }, new { Name = name, Url = $"http://127.0.0.1/{name.ToLowerInvariant()}/b", ApiKey = "k", Enabled = true } });
        c.SonarrInstances = Two("Sonarr");
        c.RadarrInstances = Two("Radarr");
        using var transport = new IntegrationTransport((request, _) =>
        {
            var path = request.RequestUri!.AbsolutePath;
            var number = path.Contains("/a/", StringComparison.Ordinal) ? 1 : 2;
            return Task.FromResult(IntegrationTransport.Response(path.StartsWith("/radarr/", StringComparison.Ordinal) ? Movie(number) : Episode(number, number + 100)));
        });
        var controller = (JeCalendarController)ApiAssetTests.Controller(typeof(JeCalendarController), lab.F.Core, transport, new IntegrationCalendarTests.CalendarDatabase(), Mock.Of<ILibraryManager>(),
            new Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental.SeerrParentalFilter(Mock.Of<IHttpClientFactory>(), Mock.Of<IUserManager>(),
                Mock.Of<MediaBrowser.Model.Globalization.ILocalizationManager>(), Mock.Of<MediaBrowser.Controller.Configuration.IServerConfigurationManager>(), lab.F.Core.Logger));
        controller.Request.QueryString = new Microsoft.AspNetCore.Http.QueryString("?start=2026-10-01&end=2026-11-01");
        var root = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await controller.GetCalendarEvents()).Value);
        var ids = root.GetProperty("events").EnumerateArray().Select(e => e.GetProperty("id").GetString()).ToList();
        Assert.Equal(4, ids.Count);
        Assert.Equal(4, ids.Distinct().Count());
    }

    [Fact]
    public async Task AMovieIsNotTakenForTheSeriesWithItsTmdbNumber()
    {
        using var lab = new Lab { Movies = Movie(550, "tt0137523") };
        lab.Viewer.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllFolders, true);
        lab.Add<Series>(open: true, ("Tmdb", "550"));
        // Alone in the library, the series is not this movie.
        Assert.Null(Assert.Single(await lab.Events()).ItemId);

        var movie = lab.Add<Movie>(open: true, ("Imdb", "tt0137523"));
        Assert.Equal(movie, Assert.Single(await lab.Events()).ItemId);
    }

    [Fact]
    public async Task ATitleKnownOnlyByAnotherTitlesNumberIsStillUnknownToTheAccessCheck()
    {
        using var lab = new Lab { Movies = Movie(550) };
        lab.Viewer.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllFolders, false);
        lab.Add<Series>(open: true, ("Tmdb", "550"));
        Assert.Empty(await lab.Events());
    }

    [Fact]
    public async Task ACopyTheViewerCanOpenIsPreferred()
    {
        using var lab = new Lab { Movies = Movie(550, "tt0137523") };
        lab.Add<Movie>(open: false, ("Tmdb", "550"), ("Imdb", "tt0137523"));
        // Nothing the viewer can open: the release stays hidden.
        Assert.Empty(await lab.Events());

        var open = lab.Add<Movie>(open: true, ("Tmdb", "550"));
        Assert.Equal(open, Assert.Single(await lab.Events()).ItemId);
    }

    [Fact]
    public async Task AnEpisodeIsNotTakenForTheSeriesWithItsTvdbNumber()
    {
        using var lab = new Lab { Episodes = Episode(seriesTvdb: 100, episodeTvdb: 200) };
        // TheTVDB numbers series and episodes separately too.
        lab.Add<Series>(open: true, ("Tvdb", "200"));
        lab.Add<Episode>(open: true, ("Tvdb", "100"));
        var series = lab.Add<Series>(open: true, ("Tvdb", "100"));
        var episode = lab.Add<Episode>(open: true, ("Tvdb", "200"));
        var found = Assert.Single(await lab.Events());
        Assert.Equal(series, found.ItemId);
        Assert.Equal(episode, found.ItemEpisodeId);
    }

    private static string Releases(string root, params int[] tmdbIds) => JsonSerializer.Serialize(tmdbIds.Select(tmdb =>
        new { id = tmdb, title = "Movie " + tmdb, tmdbId = tmdb, digitalRelease = "2026-10-10", path = $"{root}/Movie {tmdb}" }));

    // Two containers may each call their folder /movies: a film the viewer can open in one says nothing about the other's.
    [Fact]
    public async Task AFolderOfOneInstanceSaysNothingAboutTheSameFolderOfAnother()
    {
        using var lab = new Lab { Movies = Releases("/movies", 1, 2), SecondMovies = Releases("/movies", 3) };
        lab.AddSecondInstances();
        lab.Viewer.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllFolders, false);
        lab.Add<Movie>(open: true, ("Tmdb", "1"));
        Assert.Equal([1, 2], (await lab.Events()).Select(e => e.TmdbId!.Value).Order());

        // Nor does a film the viewer cannot open there hide this one's releases.
        lab.Add<Movie>(open: false, ("Tmdb", "4"));
        lab.SecondMovies = Releases("/movies", 3, 4);
        Assert.Equal([1, 2], (await lab.Events()).Select(e => e.TmdbId!.Value).Order());
    }

    // Services are often named after who may see what they hold. With two of a kind, which one a release comes from is told
    // only to somebody from whom nothing is kept: neither for a release in both nor for one that only one of them has.
    [Theory]
    [InlineData("chosen libraries", false)]
    [InlineData("age limit", false)]
    [InlineData("allowed tag", false)]
    [InlineData("every library", true)]
    [InlineData("administrator", true)]
    [InlineData("calendar not filtered", true)]
    public async Task WithTwoServicesOfAKindOnlySomebodyWhoSeesEverythingReadsWhichOneItIs(string viewer, bool told)
    {
        using var lab = new Lab { Movies = Releases("/movies", 1, 5), SecondMovies = Releases("/private", 4, 5).Replace("\"title\"", "\"hasFile\":true,\"title\"") };
        lab.F.Plugin.Configuration.RadarrInstances = Services("Radarr", "Radarr for adults");
        lab.F.Plugin.Configuration.CalendarFilterByLibraryAccess = viewer != "calendar not filtered";
        lab.Viewer.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllFolders, viewer is "age limit" or "allowed tag" or "every library");
        if (viewer == "age limit") lab.Viewer.MaxParentalRatingScore = 10;
        if (viewer == "allowed tag")
        {
            // Seerr's titles may be told to ignore such a tag. The library does not.
            lab.Viewer.SetPreference(Jellyfin.Database.Implementations.Enums.PreferenceKind.AllowedTags, ["kids"]);
            lab.F.Plugin.Configuration.JellyseerrAllowedTagExclusionPatterns = "kids";
        }

        if (viewer == "administrator") lab.Role = "Administrator";
        foreach (var tmdb in new[] { "1", "4", "5" }) lab.Add<Movie>(open: true, ("Tmdb", tmdb));

        var shown = (await lab.Events()).ToDictionary(e => e.TmdbId!.Value);
        Assert.Equal(told ? ["Radarr"] : [], Names(shown[1]));
        Assert.Equal(told ? ["Radarr for adults"] : [], Names(shown[4]));
        Assert.Equal(told ? ["Radarr", "Radarr for adults"] : [], Names(shown[5]));
        // The film is there, whichever of them fetched it.
        Assert.Equal((false, true, true), (shown[1].HasFile, shown[4].HasFile, shown[5].HasFile));

        // The releases are kept for a minute: a service that was removed meanwhile is not named either.
        lab.F.Plugin.Configuration.RadarrInstances = Services("Radarr");
        Assert.Equal(told, (await lab.Events()).Any(e => Names(e).Length > 0));

        static string[] Names(ArrItem e) => [.. new[] { e.InstanceName }.Concat(e.AlsoInInstances ?? []).OfType<string>().Order()];
    }

    private static string Services(params string[] names) => JsonSerializer.Serialize(names.Select((name, i) =>
        new { Name = name, Url = $"http://127.0.0.1/radarr/{(i == 0 ? "first" : "second")}", ApiKey = "k", Enabled = true }));

    // One service alone has nothing to be told apart from: its name stays for everybody.
    [Fact]
    public async Task TheOnlyServiceOfAKindKeepsItsName()
    {
        using var lab = new Lab { Movies = Releases("/movies", 1) };
        lab.F.Plugin.Configuration.RadarrInstances = Services("Our films");
        lab.Viewer.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllFolders, false);
        lab.Add<Movie>(open: true, ("Tmdb", "1"));
        Assert.Equal("Our films", Assert.Single(await lab.Events()).InstanceName);
    }

    [Fact]
    public async Task ARadarrFolderSaysNothingAboutTheSameFolderOfSonarr()
    {
        using var lab = new Lab { Movies = Releases("/tv", 1), Episodes = Episode(seriesTvdb: 100, episodeTvdb: 200) };
        lab.Viewer.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllFolders, false);
        lab.Add<Movie>(open: true, ("Tmdb", "1"));
        Assert.Equal("Movie", Assert.Single(await lab.Events()).Type);
    }

    [Fact]
    public async Task AnEpisodeTheViewerCannotOpenIsNotShownThroughItsSeries()
    {
        using var lab = new Lab { Episodes = Episode(seriesTvdb: 100, episodeTvdb: 200) };
        var series = lab.Add<Series>(open: true, ("Tvdb", "100"));
        // Not in the library yet: the open series decides.
        var upcoming = Assert.Single(await lab.Events());
        Assert.Equal((series, null), (upcoming.ItemId, upcoming.ItemEpisodeId));

        var denied = lab.Add<Episode>(open: false, ("Tvdb", "200"));
        Assert.Empty(await lab.Events());

        // An administrator sees it as before, and so does everyone with the library filter off.
        lab.Role = "Administrator";
        Assert.Equal(denied, Assert.Single(await lab.Events()).ItemEpisodeId);
        lab.Role = "User";
        lab.F.Plugin.Configuration.CalendarFilterByLibraryAccess = false;
        Assert.Equal(denied, Assert.Single(await lab.Events()).ItemEpisodeId);
    }

    // An age limit on a series hides its episodes too, and Jellyfin's lists do not say so: only opening the episode does.
    [Fact]
    public async Task AnEpisodeThatOnlyItsSeriesHidesIsNotShown()
    {
        using var lab = new Lab { Episodes = Episode(seriesTvdb: 100, episodeTvdb: 200) };
        lab.Viewer.MaxParentalRatingScore = 10;
        lab.Add<Series>(open: true, ("Tvdb", "100"));
        lab.Add<Episode>(open: false, ("Tvdb", "200"));
        lab.Library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) => [.. query.ItemIds]);
        Assert.Empty(await lab.Events());
    }

    /// <summary>Each title of the month was opened alone, which reads it whole when Jellyfin has it not in memory.</summary>
    [Fact]
    public async Task TheTitlesOfAMonthAreOneQuestionToTheLibrary()
    {
        using var lab = new Lab();
        var titles = Enumerable.Range(1, 30).Select(tmdb => lab.Add<Movie>(open: true, ("Tmdb", $"{tmdb}"))).ToHashSet();
        lab.Movies = Releases("/movies", [.. Enumerable.Range(1, 30)]);
        lab.Library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) => [.. query.ItemIds]);
        Assert.Equal(titles, (await lab.Events()).Select(e => e.ItemId!.Value).ToHashSet());
        lab.Library.Verify(l => l.GetItemIds(It.IsAny<InternalItemsQuery>()), Times.AtMost(2));
        lab.Library.Verify(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<User?>()), Times.Never);
    }

    /// <summary>Finding them goes through every number of the library, so it is done again only when the library changed.</summary>
    [Fact]
    public async Task TheTitlesOfAMonthAreLookedUpAgainOnlyAfterAChangeOfTheLibrary()
    {
        using var lab = new Lab();
        var first = lab.Add<Movie>(open: true, ("Tmdb", "1"));
        lab.Movies = Releases("/movies", 1, 2);
        Assert.Contains(await lab.Events(), e => e.ItemId == first);
        var lookups = lab.Lookups;
        Assert.Contains(await lab.Events(), e => e.ItemId == first);
        Assert.Equal(lookups, lab.Lookups);

        var second = lab.Add<Movie>(open: true, ("Tmdb", "2"));
        Assert.Equal([first, second], (await lab.Events()).Select(e => e.ItemId!.Value).ToHashSet());
        Assert.Equal(lookups + 1, lab.Lookups);
    }

    [Fact]
    public async Task ACopyOfAnEpisodeTheViewerCannotOpenDoesNotReplaceTheOneTheyCan()
    {
        using var lab = new Lab { Episodes = Episode(seriesTvdb: 100, episodeTvdb: 200), SecondEpisodes = Episode(seriesTvdb: 100, episodeTvdb: 201) };
        lab.AddSecondInstances();
        lab.Add<Series>(open: true, ("Tvdb", "100"));
        lab.Add<Episode>(open: false, ("Tvdb", "200"));
        var open = lab.Add<Episode>(open: true, ("Tvdb", "201"));
        Assert.Equal(open, Assert.Single(await lab.Events()).ItemEpisodeId);
    }

    // Without a user there is nothing to check the library with: an administrator (an API key) sees everything, anyone
    // else nothing, whether the library knows the title or not.
    [Theory]
    [InlineData("User", 0, false)]
    [InlineData("Administrator", 3, false)]
    [InlineData("Administrator", 3, true)]
    public async Task WithoutAUserRecordOnlyAnAdministratorSeesTheCalendar(string role, int shown, bool apiKey)
    {
        using var lab = new Lab { Movies = Releases("/movies", 1, 2), Episodes = Episode(seriesTvdb: 100, episodeTvdb: 200), Role = role, UserKnown = false, ApiKey = apiKey };
        lab.Add<Movie>(open: true, ("Tmdb", "1"));
        lab.Add<Series>(open: true, ("Tvdb", "100"));
        lab.Add<Episode>(open: true, ("Tvdb", "200"));
        Assert.Equal(shown, (await lab.Events()).Count);

        lab.F.Plugin.Configuration.CalendarFilterByLibraryAccess = false;
        Assert.Equal(3, (await lab.Events()).Count);
    }

    /// <summary>A film in a library the viewer may open, or in one they may not.</summary>
    private sealed class PlacedMovie(bool open) : Movie
    {
        public override bool IsVisibleStandalone(User user) => open;
    }

    [Fact]
    public async Task WhatTheViewerDidWithTheTitlesComesWithThemWhenAskedFor()
    {
        using var lab = new Lab { Movies = Movie(550), Episodes = Episode(1, 2) };
        lab.F.Plugin.Configuration.CalendarFilterByLibraryAccess = false;
        var film = lab.AddWatched("550");

        var answer = await lab.Answer("&states=true");
        var events = answer.GetProperty("events").EnumerateArray().ToDictionary(e => e.GetProperty("id").GetString()!, e => e.TryGetProperty("itemId", out var id) && id.ValueKind == JsonValueKind.String);
        var marks = answer.GetProperty("userData").EnumerateArray().ToDictionary(m => m.GetProperty("id").GetString()!, m => (m.GetProperty("isWatched").GetBoolean(), m.GetProperty("isFavorite").GetBoolean()));
        Assert.Equal(2, marks.Count);
        Assert.All(events, e => Assert.Equal((e.Value, e.Value), marks[e.Key]));
        Assert.Single(events, e => e.Value);
        Assert.Contains(await lab.Events(), e => e.ItemId == film);

        Assert.False((await lab.Answer()).TryGetProperty("userData", out _));
        lab.UserKnown = false;
        Assert.Empty((await lab.Answer("&states=true")).GetProperty("userData").EnumerateArray());
    }

    // Jellyfin leaves the viewer's libraries out of a query that names its titles.
    [Fact]
    public void MarksComeBackOnlyForTitlesTheViewerMayOpen()
    {
        using var f = new ApiPluginFixture();
        var viewer = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        BaseItem open = new PlacedMovie(true) { Id = Guid.NewGuid() }, closed = new PlacedMovie(false) { Id = Guid.NewGuid() };
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(viewer.Id)).Returns(viewer);
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) => [.. new[] { open, closed }.Where(item => query.ItemIds.Contains(item.Id))]);
        var marks = new Mock<IUserDataManager>();
        marks.Setup(m => m.GetUserDataBatch(It.IsAny<IReadOnlyList<BaseItem>>(), viewer)).Returns((IReadOnlyList<BaseItem> items, User _) => items.ToDictionary(item => item.Id, item => new UserItemData { Key = item.Id.ToString(), Played = true, Likes = true }));
        var controller = (JeCalendarController)ApiAssetTests.Controller(typeof(JeCalendarController), f.Core, users.Object, library.Object, marks.Object);
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", viewer.Id.ToString())], "test"));

        var answer = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(controller.GetCalendarUserDataForEvents(new()
        {
            Events = [new() { Id = "open", Type = "Movie", ItemId = open.Id }, new() { Id = "closed", Type = "Movie", ItemId = closed.Id }],
        })).Value).GetProperty("results");

        Assert.Equal([("open", true, true), ("closed", false, false)], answer.EnumerateArray().Select(row =>
            (row.GetProperty("id").GetString()!, row.GetProperty("isWatched").GetBoolean(), row.GetProperty("isFavorite").GetBoolean())));

        // An API key has no marks of its own, and nobody else's are for it.
        users.Setup(u => u.GetUserById(Guid.Empty)).Throws(new ArgumentException("Guid can't be empty"));
        controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.Empty, true);
        Assert.IsType<UnauthorizedObjectResult>(controller.GetCalendarUserDataForEvents(new() { Events = [new() { Id = "open", Type = "Movie", ItemId = open.Id }] }));
    }
}
