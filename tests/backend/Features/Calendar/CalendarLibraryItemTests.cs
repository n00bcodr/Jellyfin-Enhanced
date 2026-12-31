using Jellyfin.Data;
using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Calendar;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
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
    /// <summary>A library whose titles carry numbers, with a Sonarr, a Radarr and a Shoko beside it. The Downloads page is tried on it too.</summary>
    internal sealed class Lab : IDisposable
    {
        public ApiPluginFixture F { get; } = new();
        public User Viewer { get; } = new("viewer", "default", "default") { Id = Guid.NewGuid() };
        public string Movies { get; set; } = "[]";
        public string Episodes { get; set; } = "[]";
        /// <summary>What the second Radarr and Sonarr answer (<see cref="AddSecondInstances"/>).</summary>
        public string SecondMovies { get; set; } = "[]";
        public string SecondEpisodes { get; set; } = "[]";
        /// <summary>What Shoko answers, once it is configured.</summary>
        public string Shoko { get; set; } = "[]";
        public string Role { get; set; } = "User";
        /// <summary>False: the caller has no user record, like a user removed meanwhile.</summary>
        public bool UserKnown { get; set; } = true;
        /// <summary>The caller is a program with an API key: its id is empty, and Jellyfin throws when asked for that user.</summary>
        public bool ApiKey { get; set; }
        private readonly IntegrationCalendarTests.CalendarDatabase database = new();
        private readonly Mock<ILibraryManager> library = new Mock<ILibraryManager>().ListsWhatItOpens();
        private readonly Mock<IUserDataManager> marks = new();
        private readonly IntegrationTransport transport;
        private readonly Dictionary<Episode, bool> episodes = [];
        private SpoilerUserResolver? guards;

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
                if (path.StartsWith("/shoko/", StringComparison.Ordinal)) return Task.FromResult(IntegrationTransport.Response(Shoko));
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
            library.Setup(l => l.GetItemById(item.Id)).Returns(item);
            library.Setup(l => l.GetItemById<BaseItem>(item.Id)).Returns(item);
            library.Setup(l => l.GetItemById<BaseItem>(item.Id, Viewer)).Returns(open ? item : null);
            // As Jellyfin does once it is saved.
            item.ProviderIds = ids.ToDictionary(id => id.Provider, id => id.Value);
            library.Raise(l => l.ItemAdded += null, library.Object, new ItemChangeEventArgs { Item = item });
            return item.Id;
        }

        /// <summary>Turns Spoiler Guard on for a viewer who guards what <paramref name="guarded"/> says. A title added after that is a new one.</summary>
        public void Guard(Action<UserSpoilerBlur> guarded)
        {
            F.Plugin.Configuration.SpoilerBlurEnabled = true;
            library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.ItemIds.Length == 0))).Returns((InternalItemsQuery q) => [.. episodes.Keys.Where(episode => episode.SeriesId == q.ParentId)]);
            library.Setup(l => l.GetItemIds(It.Is<InternalItemsQuery>(q => q.ItemIds.Length == 0))).Returns([]);
            library.Setup(l => l.GetItemIds(It.Is<InternalItemsQuery>(q => q.IsPlayed == true))).Returns((InternalItemsQuery q) => [.. episodes.Where(episode => episode.Value && q.ItemIds.Contains(episode.Key.Id)).Select(episode => episode.Key.Id)]);
            var state = new UserSpoilerBlur();
            guarded(state);
            F.Core.Manager.SaveUserConfiguration(Viewer.Id.ToString("N"), "spoilerblur.json", state);
            guards ??= new(F.Core.Manager, library.Object, F.Core.Logger, null!);
        }

        /// <summary>Puts an episode of a show into the library.</summary>
        public void AddEpisode(Guid show, string number, bool watched, string provider = "Tvdb")
        {
            var episode = (Episode)library.Object.GetItemById(Add<Episode>(open: true, (provider, number)))!;
            episode.SeriesId = show;
            episodes[episode] = watched;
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

        /// <summary>A controller on this library that the viewer asks.</summary>
        public T Controller<T>() where T : ControllerBase
        {
            var users = new Mock<IUserManager>();
            users.Setup(u => u.GetUserById(Viewer.Id)).Returns(UserKnown ? Viewer : null);
            users.Setup(u => u.GetUserById(Guid.Empty)).Throws(new ArgumentException("Guid can't be empty"));
            var controller = (T)ApiAssetTests.Controller(typeof(T), F.Core, transport, database, users.Object, library.Object,
                new Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental.SeerrParentalFilter(Mock.Of<IHttpClientFactory>(), users.Object,
                    Mock.Of<MediaBrowser.Model.Globalization.ILocalizationManager>(), Mock.Of<MediaBrowser.Controller.Configuration.IServerConfigurationManager>(), F.Core.Logger), marks.Object,
                guards == null ? null! : new SpoilerSeerrRedactor(guards, library.Object, users.Object, marks.Object, SeriesProgressFake.Service(library.Object, users.Object, marks.Object, F.Core.Logger)));
            controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", (ApiKey ? Guid.Empty : Viewer.Id).ToString()), new Claim(ClaimTypes.Role, Role)], "test"));
            return controller;
        }

        public async Task<JsonElement> Answer(string more = "")
        {
            var controller = Controller<JeCalendarController>();
            controller.Request.QueryString = new Microsoft.AspNetCore.Http.QueryString("?start=2026-10-01&end=2026-11-01" + more);
            var root = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await controller.GetCalendarEvents()).Value);
            Assert.Equal(0, root.GetProperty("errors").GetArrayLength());
            return root;
        }

        public void Dispose() { guards?.Dispose(); transport.Dispose(); F.Dispose(); }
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

    // A film that is not downloaded yet is shown to somebody with chosen libraries when they can open one beside it. Sonarr and
    // Radarr on Windows write "\" between folders. On Linux it is part of a name, and a path nobody can read stands for itself.
    // Only Windows takes two folders whose names differ in capitals for one.
    [Theory]
    [InlineData(@"D:\Movies\Movie 1", @"D:\Movies\Movie 2", true)]
    [InlineData(@"D:/Movies\Movie 1", @"D:\Movies/Movie 2\", true)]
    [InlineData(@"D:\Movie 1", @"D:\Movie 2", true)]
    [InlineData(@"\\nas\films\Movie 1", @"\\nas\films\Movie 2", true)]
    [InlineData(@"D:\Movies\Movie 1", @"D:\Private\Movie 2", false)]
    [InlineData(@"D:\Movie 1", @"D:\Private\Movie 2", false)]
    [InlineData(@"D:\Movie 1", @"E:\Movie 2", false)]
    [InlineData(@"D:\Movie 1", @"D:\", false)]
    [InlineData(@"\\nas\films\Movie 1", @"\\nas\private\Movie 2", false)]
    [InlineData(@"\\nas\films", @"\\nas\private", false)]
    [InlineData(@"/films/AC\DC", "/films/Movie 2", true)]
    [InlineData(@"/films/private\Movie 1", "/films/private/Movie 2", false)]
    [InlineData("/films/private/Movie 1", @"/films/private\Movie 2", false)]
    [InlineData(@"films\Movie 1", @"films\Movie 2", false)]
    [InlineData("/films/Kids/Movie 1", "/films/kids/Movie 2", false)]
    [InlineData(@"D:\Kids\Movie 1", @"d:\kids\Movie 2", true)]
    [InlineData(@"\\nas\Kids\Movie 1", @"\\NAS\kids\Movie 2", true)]
    public async Task AFilmToComeIsShownWithTheOpenOneInTheSameFolder(string open, string toCome, bool shown)
    {
        using var lab = new Lab { Movies = JsonSerializer.Serialize(new[] { open, toCome }.Select((path, i) =>
            new { id = i + 1, title = "Movie", tmdbId = i + 1, digitalRelease = "2026-10-10", path })) };
        lab.Viewer.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllFolders, false);
        lab.Add<Movie>(open: true, ("Tmdb", "1"));
        Assert.Equal(shown ? [1, 2] : [1], (await lab.Events()).Select(e => e.TmdbId!.Value).Order());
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

    // Sonarr names the show by its TVDB and its IMDb number; Jellyfin may know only one of them, or none and the episode's own.
    // A guard can be on the user's list, or still to come for a show that was just added or was asked for at Seerr.
    [Theory]
    [InlineData("list", "Tvdb", "100")]
    [InlineData("list", "Imdb", "tt100")]
    [InlineData("list", "", "")]
    [InlineData("added", "Tvdb", "100")]
    [InlineData("added", "Imdb", "tt100")]
    [InlineData("added", "", "")]
    [InlineData("requested", "Imdb", "tt100")]
    public async Task AGuardedShowsEpisodeIsNotNamedWhicheverNumberTheLibraryKnowsTheShowBy(string guard, string provider, string number)
    {
        using var lab = new Lab { Episodes = Sonarr((200, "Pilot"), (201, "Finale")) };
        lab.F.Plugin.Configuration.SpoilerAutoEnableOnLibraryAdd = guard == "added";
        lab.Viewer.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllFolders, true);
        List<(string, string)> numbers = provider.Length > 0 ? [(provider, number)] : [];
        if (guard == "requested") numbers.Add(("Tmdb", "981400"));
        var show = guard == "list" ? lab.Add<Series>(open: true, [.. numbers]) : Guid.Empty;
        lab.Guard(state =>
        {
            if (guard == "list") state.Series[show.ToString("N")] = new();
            if (guard == "requested") state.PendingTmdb["tv:981400"] = new();
        });
        if (guard != "list") show = lab.Add<Series>(open: true, [.. numbers]);
        lab.AddEpisode(show, "200", watched: true);
        lab.AddEpisode(show, "201", watched: false);

        var events = await lab.Events();
        Assert.All(events, e => Assert.Equal(numbers.Count > 0 ? show : null, e.ItemId));
        Assert.Equal((null, "S01E02", null), (events[1].EpisodeTitle, events[1].Subtitle, events[1].Overview));
        // What the viewer has watched on their list keeps its name.
        if (guard == "list") Assert.Equal(("Pilot", "S01E01 - Pilot", "About Pilot"), (events[0].EpisodeTitle, events[0].Subtitle, events[0].Overview));

        // Nobody else's calendar changes, nor another show's.
        lab.F.Plugin.Configuration.SpoilerAutoEnableOnLibraryAdd = false;
        lab.Guard(state => state.Series[Guid.NewGuid().ToString("N")] = new());
        Assert.Equal(["S01E01 - Pilot", "S01E02 - Finale"], (await lab.Events()).Select(e => e.Subtitle));
    }

    /// <summary>
    /// A title that is in two libraries, say one in 4K, and guarded in one of them: the numbers of the guarded copy, those of
    /// the other, and whether the guarded one was there first. For shows "episode" is a copy known by its episode's number alone.
    /// </summary>
    public static TheoryData<string, string, bool> OneGuardedCopy => new()
    {
        { "Imdb", "Imdb", true }, { "Imdb", "Imdb", false },
        { "Imdb", "Tvdb+Imdb", true }, { "Imdb", "Tvdb+Imdb", false },
        { "Tmdb+Imdb", "Tvdb+Imdb", true }, { "Tmdb+Imdb", "Tvdb+Imdb", false },
        { "episode", "Tvdb+Imdb", true }, { "episode", "Tvdb+Imdb", false },
    };

    /// <summary>The numbers of a copy of the show or film that Sonarr and Radarr send.</summary>
    internal static (string, string)[] NumbersOf(string copy, string tvdb, string tmdb, string imdb)
        => [.. copy.Split('+').Where(provider => provider != "episode").Select(provider => (provider, provider == "Imdb" ? imdb : provider == "Tmdb" ? tmdb : tvdb))];

    /// <summary>Puts two copies of a show into the library, each with both episodes, and guards one. A copy known by its episode's number has that one alone.</summary>
    internal static void AddTwoCopies(Lab lab, string guarded, string other, bool guardedFirst)
    {
        Guid Show(string copy) => lab.Add<Series>(open: true, NumbersOf(copy, "100", "981400", "tt100"));
        var first = Show(guardedFirst ? guarded : other);
        var second = Show(guardedFirst ? other : guarded);
        lab.Guard(state => state.Series[(guardedFirst ? first : second).ToString("N")] = new());
        foreach (var show in new[] { first, second })
        {
            lab.AddEpisode(show, "200", watched: false);
            lab.AddEpisode(show, "201", watched: false);
        }
    }

    [Theory]
    [MemberData(nameof(OneGuardedCopy))]
    public async Task OneGuardedCopyOfAShowIsEnough(string guarded, string other, bool guardedFirst)
    {
        using var lab = new Lab { Episodes = Sonarr((200, "Pilot"), (201, "Finale")) };
        lab.Viewer.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllFolders, true);
        AddTwoCopies(lab, guarded, other, guardedFirst);
        Assert.Equal([(null, "S01E01", null), (null, "S01E02", null)], (await lab.Events()).Select(e => (e.EpisodeTitle, e.Subtitle, e.Overview)));
    }

    [Fact]
    public async Task ACopyThatIsOnlyJustArrivingIsAGuardedOne()
    {
        using var lab = new Lab { Episodes = Sonarr((200, "Pilot")) };
        lab.F.Plugin.Configuration.SpoilerAutoEnableOnLibraryAdd = true;
        lab.Viewer.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllFolders, true);
        var old = lab.Add<Series>(open: true, ("Tvdb", "100"), ("Imdb", "tt100"));
        lab.Guard(_ => { });
        lab.Library.Setup(l => l.GetItemIds(It.Is<InternalItemsQuery>(q => q.ItemIds.Length == 0))).Returns([old]);
        lab.Add<Series>(open: true, ("Tvdb", "100"));
        Assert.Equal("S01E01", Assert.Single(await lab.Events()).Subtitle);
    }

    // What was watched in one guarded copy is no secret in the other, and the copy without a guard may be found first.
    [Theory]
    [InlineData(true, 0)]
    [InlineData(true, 1)]
    [InlineData(false, 1)]
    public async Task AnEpisodeWatchedInOneOfTwoCopiesKeepsItsName(bool bothGuarded, int watched)
    {
        using var lab = new Lab { Episodes = Sonarr((200, "Pilot"), (201, "Finale")) };
        lab.Viewer.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllFolders, true);
        Guid[] shows = [lab.Add<Series>(open: true, ("Imdb", "tt100")), lab.Add<Series>(open: true, ("Imdb", "tt100"))];
        lab.Guard(state => { foreach (var show in bothGuarded ? shows : shows[1..]) state.Series[show.ToString("N")] = new(); });
        for (var copy = 0; copy < 2; copy++)
        {
            lab.AddEpisode(shows[copy], "tt200", watched: copy == watched, "Imdb");
            lab.AddEpisode(shows[copy], "tt201", watched: false, "Imdb");
        }

        Assert.Equal(["S01E01 - Pilot", "S01E02"], (await lab.Events()).Select(e => e.Subtitle));
    }

    // Shoko has a series of its own for each season, and Shokofin writes its number on the season: the show in the library has another.
    [Theory]
    [InlineData(false, "list")]
    [InlineData(true, "list")]
    [InlineData(false, "added")]
    public async Task ASeasonThatIsASeriesOfItsOwnAtShokoIsOfTheGuardedShow(bool watched, string guard)
    {
        using var lab = new Lab { Shoko = """[{"Date":"2026-10-10","Episodes":[{"Lead":{"IsAllDay":true,"Airing":{"Type":"Episode","Number":3,"EpisodeTitle":"Pilot","Series":{"Title":"Show 2"},"IDs":{"ShokoSeries":7,"ShokoEpisode":42}}}}]}]""" };
        var config = lab.F.Plugin.Configuration;
        (config.ShokoUrl, config.ShokoApiKey, config.SpoilerAutoEnableOnLibraryAdd) = ("http://127.0.0.1/shoko", "shoko-secret", guard == "added");
        var show = guard == "list" ? lab.Add<Series>(open: true, ("Shoko Series", "6")) : Guid.Empty;
        lab.Guard(state => { if (guard == "list") state.Series[show.ToString("N")] = new(); });
        if (guard == "added") show = lab.Add<Series>(open: true, ("Shoko Series", "6"));
        var season = lab.Add<Season>(open: true, ("Shoko Series", "7"));
        ((Season)lab.Library.Object.GetItemById(season)!).SeriesId = show;
        if (watched) lab.AddEpisode(show, "42", watched: true, "Shoko Episode");

        var row = Assert.Single(await lab.Events());
        Assert.Equal(season, row.ItemId);
        Assert.Equal(watched ? ("Pilot", "Episode 3 - Pilot") : (null, "Episode 3"), (row.EpisodeTitle, row.Subtitle));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(1)]
    public async Task OneGuardedCopyOfAShowIsEnoughForItsSeasonAtShoko(int guarded)
    {
        using var lab = new Lab { Shoko = """[{"Date":"2026-10-10","Episodes":[{"Lead":{"IsAllDay":true,"Airing":{"Type":"Episode","Number":3,"EpisodeTitle":"Pilot","Series":{"Title":"Show 2"},"IDs":{"ShokoSeries":7,"ShokoEpisode":42}}}}]}]""" };
        (lab.F.Plugin.Configuration.ShokoUrl, lab.F.Plugin.Configuration.ShokoApiKey) = ("http://127.0.0.1/shoko", "shoko-secret");
        Guid[] shows = [lab.Add<Series>(open: true, ("Shoko Series", "6")), lab.Add<Series>(open: true, ("Shoko Series", "6"))];
        lab.Guard(state => state.Series[shows[guarded].ToString("N")] = new());
        foreach (var show in shows) ((Season)lab.Library.Object.GetItemById(lab.Add<Season>(open: true, ("Shoko Series", "7")))!).SeriesId = show;
        Assert.Equal("Episode 3", Assert.Single(await lab.Events()).Subtitle);
    }

    private static string Sonarr(params (int Tvdb, string Title)[] episodes) => JsonSerializer.Serialize(episodes.Select((episode, index) => new
    {
        id = index + 1, title = episode.Title, overview = "About " + episode.Title, seasonNumber = 1, episodeNumber = index + 1, tvdbId = episode.Tvdb, imdbId = "tt" + episode.Tvdb,
        airDateUtc = "2026-10-10T12:00:00Z", series = new { title = "Series", tvdbId = 100, imdbId = "tt100", path = "/tv/Series" },
    }));

    [Theory]
    [InlineData("list", "Tmdb", "550")]
    [InlineData("list", "Imdb", "tt550")]
    [InlineData("added", "Tmdb", "550")]
    public async Task AGuardedFilmsPicturesAreHiddenWhicheverNumberTheLibraryKnowsItBy(string guard, string provider, string number)
    {
        using var lab = new Lab { Movies = Movie(550, "tt550").Replace("\"title\"", "\"images\":[{\"coverType\":\"poster\",\"remoteUrl\":\"https://image.invalid/p.jpg\"},{\"coverType\":\"fanart\",\"remoteUrl\":\"https://image.invalid/b.jpg\"}],\"title\"") };
        var config = lab.F.Plugin.Configuration;
        (config.SpoilerKeepMoviePosters, config.SpoilerBlurArtwork, config.SpoilerAutoEnableOnLibraryAdd) = (false, true, guard == "added");
        var film = Guid.Empty;
        if (guard == "list") film = lab.Add<Movie>(open: true, (provider, number));
        lab.Guard(state => { if (guard == "list") state.Movies[film.ToString("N")] = new(); });
        if (guard == "added") film = lab.Add<Movie>(open: true, (provider, number));
        var row = Assert.Single(await lab.Events());
        Assert.Equal(film, row.ItemId);
        Assert.Equal((null, null), (row.PosterUrl, row.BackdropUrl));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task OneGuardedCopyOfAFilmIsEnough(bool guardedFirst)
    {
        using var lab = new Lab { Movies = Movie(550, "tt550").Replace("\"title\"", "\"images\":[{\"coverType\":\"poster\",\"remoteUrl\":\"https://image.invalid/p.jpg\"},{\"coverType\":\"fanart\",\"remoteUrl\":\"https://image.invalid/b.jpg\"}],\"title\"") };
        (lab.F.Plugin.Configuration.SpoilerKeepMoviePosters, lab.F.Plugin.Configuration.SpoilerBlurArtwork) = (false, true);
        AddTwoFilms(lab, guardedFirst);
        var row = Assert.Single(await lab.Events());
        Assert.Equal((null, null), (row.PosterUrl, row.BackdropUrl));
    }

    /// <summary>Puts two copies of the film into the library, and guards the one known by its IMDb number alone.</summary>
    internal static void AddTwoFilms(Lab lab, bool guardedFirst)
    {
        Guid Guarded() => lab.Add<Movie>(open: true, ("Imdb", "tt550"));
        var film = guardedFirst ? Guarded() : Guid.Empty;
        lab.Add<Movie>(open: true, ("Tmdb", "550"), ("Imdb", "tt550"));
        if (!guardedFirst) film = Guarded();
        lab.Guard(state => state.Movies[film.ToString("N")] = new());
    }
}
