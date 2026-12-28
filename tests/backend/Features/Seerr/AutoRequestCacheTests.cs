using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Configuration;
using MediaBrowser.Model.Globalization;
using Moq;

namespace JE.Tests.Features.Seerr;

/// <summary>
/// What the two auto-request services remember between playbacks (the watcher's Seerr user id and the series details), whom they
/// ask for, and which Seerr address gets the request.
/// </summary>
[Collection("Plugin singleton")]
public class AutoRequestCacheTests
{
    /// <summary>One watcher and the two services, against Seerrs that number their users differently.</summary>
    private sealed class Lab : IDisposable
    {
        private readonly ILibraryManager previousLibrary = BaseItem.LibraryManager;
        private readonly ApiPluginFixture plugin = new();
        private readonly Mock<ILibraryManager> library = new();
        private readonly User watcher = new("viewer", "default", "default") { Id = Guid.NewGuid() };
        private readonly IntegrationTransport transport;
        private readonly AutoMovieRequestService movies;
        private readonly AutoSeasonRequestService seasons;
        public List<string> Requesters { get; } = [];
        /// <summary>The addresses that got a request, in order.</summary>
        public List<string> Asked { get; } = [];
        /// <summary>Every call to Seerr or TMDB.</summary>
        public int Calls { get; private set; }
        /// <summary>What an address does with a request; by default it answers with RequestStatus.</summary>
        public Func<string, HttpResponseMessage>? OnRequest { get; set; }
        /// <summary>The watcher's id at an address, or null when it does not list them; by default 22 on the old Seerr and 33 on any other.</summary>
        public Func<string, int?>? WatcherIdAt { get; set; }
        /// <summary>The answer for one page of the user list, by its query; by default one page that lists the watcher.</summary>
        public Func<string, HttpResponseMessage>? UserPage { get; set; }
        /// <summary>What an address says instead of a series' details; null for the details.</summary>
        public Func<string, HttpResponseMessage?>? OnDetails { get; set; }
        public Guid Watcher => watcher.Id;
        public List<string> DetailReads { get; } = [];
        public int UserLists { get; private set; }
        /// <summary>When Seerr's first account was made: each database says another time. The watcher is number 22 in the first, 23 in the next.</summary>
        public string FirstMade { get; set; } = FirstDatabase;
        public const string FirstDatabase = "2026-01-01T08:00:00.000Z";
        public VirtualClock Clock { get; } = new(DateTimeOffset.UnixEpoch);
        public int RequestStatus { get; set; } = 201;
        /// <summary>The seasons of every series, as TMDB numbers them; its count leaves the specials out.</summary>
        public int[] SeasonNumbers { get; set; } = [1, 2];
        /// <summary>What was requested, as sent.</summary>
        public List<string> Bodies { get; } = [];
        /// <summary>Added to every series' details, as a real one carries its cast, videos and ratings.</summary>
        public string Padding { get; set; } = "";
        public Jellyfin.Plugin.JellyfinEnhanced.Configuration.PluginConfiguration Config => plugin.Plugin.Configuration;

        public Lab()
        {
            Config.JellyseerrEnabled = Config.AutoMovieRequestEnabled = Config.AutoSeasonRequestEnabled = true;
            Config.TMDB_API_KEY = "test-tmdb";
            Config.JellyseerrUrls = "http://old-seerr.test";
            Config.JellyseerrApiKey = "old-key";
            SeerrCaches.ClearAllSeerrCachesOnConfigChange();
            SeerrDatabases.Clock = Clock;
            BaseItem.LibraryManager = library.Object;
            var users = new Mock<IUserManager>();
            users.Setup(u => u.GetUserById(watcher.Id)).Returns(watcher);
            transport = new IntegrationTransport((request, _) => Task.FromResult(Answer(request))) { SeerrDatabase = null };
            var server = Mock.Of<IServerConfigurationManager>(s => s.Configuration == new ServerConfiguration());
            var parental = new SeerrParentalFilter(transport, users.Object, Mock.Of<ILocalizationManager>(), server, plugin.Core.Logger);
            movies = new AutoMovieRequestService(transport, plugin.Core.Logger, users.Object, parental);
            seasons = new AutoSeasonRequestService(transport, plugin.Core.Logger, users.Object, Mock.Of<IUserDataManager>(), library.Object, parental);
        }

        private HttpResponseMessage Answer(HttpRequestMessage request)
        {
            Calls++;
            var path = request.RequestUri!.AbsolutePath;
            if (path.StartsWith("/3/movie/")) return Json(new { belongs_to_collection = new { id = int.Parse(path["/3/movie/".Length..]), name = "Saga" } });
            if (path.StartsWith("/api/v1/collection/"))
            {
                var first = int.Parse(path["/api/v1/collection/".Length..]);
                return Json(new { parts = new object[] {
                    new { id = first, title = "First", releaseDate = "2000-01-01", mediaInfo = new { status = 5 } },
                    new { id = first + 1, title = "Second", releaseDate = "2001-01-01" } } });
            }
            if (path.StartsWith("/api/v1/tv/"))
            {
                DetailReads.Add(path["/api/v1/tv/".Length..]);
                if (OnDetails?.Invoke(request.RequestUri.Host) is { } instead) return instead;
                return Json(new { id = int.Parse(path["/api/v1/tv/".Length..]), numberOfSeasons = SeasonNumbers.Count(number => number > 0), padding = Padding, seasons = SeasonNumbers.Select(seasonNumber => new { seasonNumber, episodeCount = 10 }) });
            }
            if (request.RequestUri.PathAndQuery == "/api/v1/user?take=1") return IntegrationTransport.Database(FirstMade);
            if (path == "/api/v1/user")
            {
                UserLists++;
                if (UserPage != null) return UserPage(request.RequestUri.Query);
                if (WatcherIdAt != null)
                {
                    return Json(new { results = WatcherIdAt(request.RequestUri.Host) is { } id ? new[] { new { id, jellyfinUserId = watcher.Id.ToString("N") } } : [] });
                }
                var old = request.RequestUri.Host == "old-seerr.test" && request.Headers.GetValues("X-Api-Key").Single() == "old-key";
                return Json(new { results = new[] { new { id = !old ? 33 : FirstMade == FirstDatabase ? 22 : 23, jellyfinUserId = watcher.Id.ToString("N") } } });
            }
            if (path == "/api/v1/request" && request.Method == HttpMethod.Post)
            {
                Requesters.Add(request.Headers.GetValues("X-Api-User").Single());
                Asked.Add(request.RequestUri.Host);
                Bodies.Add(request.Content!.ReadAsStringAsync().Result);
                if (OnRequest != null) return OnRequest(request.RequestUri.Host);
                return RequestStatus == 201 ? Json(new { id = 5 }, 201) : Json(new { message = "No seasons available to request" }, RequestStatus);
            }
            throw new InvalidOperationException("Unexpected URL " + request.RequestUri);
        }

        /// <summary>A proxy in front of Seerr asks for a new sign-in, and calls it a success.</summary>
        public static HttpResponseMessage ProxysMessage() => Json(new { message = "Login required" });

        private static HttpResponseMessage Json(object body, int status = 200) => IntegrationTransport.Response(JsonSerializer.Serialize(body), status);

        /// <summary>Stores one setting as the settings page does.</summary>
        public void Save(string setting, object value) => Assert.Null(PluginConfigurationPatch.ApplyPageSettings(
            plugin.Plugin, new Dictionary<string, JsonElement> { [setting] = JsonSerializer.SerializeToElement(value) }, null).Error);

        /// <summary>The watcher plays a title whose successor Seerr does not have yet.</summary>
        public Task Watch(bool season, int tmdbId) => season
            ? WatchEpisode(tmdbId, 9)
            : movies.CheckMovieForCollectionRequestAsync(new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = tmdbId.ToString() } }, watcher.Id);

        public Task WatchEpisode(int tmdbId, int episode, int season = 1)
        {
            var series = new Series { Id = Guid.NewGuid(), Name = $"Show {tmdbId}", ProviderIds = new() { ["Tmdb"] = tmdbId.ToString() } };
            library.Setup(l => l.GetItemById(series.Id)).Returns(series);
            return seasons.CheckEpisodeCompletionAsync(new Episode { Id = Guid.NewGuid(), SeriesId = series.Id, ParentIndexNumber = season, IndexNumber = episode }, watcher.Id);
        }

        public string Log() => string.Concat(Directory.GetFiles(plugin.Core.Root, "JellyfinEnhanced_*.log").Select(File.ReadAllText));

        public void Dispose()
        {
            BaseItem.LibraryManager = previousLibrary;
            SeerrDatabases.Clock = TimeProvider.System;
            transport.Dispose();
            plugin.Dispose();
        }
    }

    // User ids belong to one Seerr database: the id from the old server is another person, or nobody, on the new one.
    [Theory]
    [InlineData(false, "http://new-seerr.test", "old-key")]
    [InlineData(false, "http://old-seerr.test", "new-key")]
    [InlineData(true, "http://new-seerr.test", "old-key")]
    [InlineData(true, "http://old-seerr.test", "new-key")]
    public async Task ARequestAfterTheSeerrSettingsChangedIsMadeAsTheNewSeerrsUser(bool season, string url, string apiKey)
    {
        using var lab = new Lab();
        await lab.Watch(season, 100);
        await lab.Watch(season, 200);
        Assert.Equal(["22", "22"], lab.Requesters);
        Assert.Equal(1, lab.UserLists);

        lab.Config.JellyseerrUrls = url;
        lab.Config.JellyseerrApiKey = apiKey;
        await lab.Watch(season, 300);
        await lab.Watch(season, 400);
        Assert.Equal(["22", "22", "33", "33"], lab.Requesters);
        Assert.Equal(2, lab.UserLists);
    }

    // The same after a new database took over the address and the key: nobody saved any settings then.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ARequestIsMadeAsTheUserOfTheDatabaseThatAnswers(bool season)
    {
        using var lab = new Lab();
        await lab.Watch(season, 100);
        lab.FirstMade = "2026-02-02T08:00:00.000Z";
        lab.Clock.Advance(SeerrDatabases.GoodForWrite);
        await lab.Watch(season, 200);
        await lab.Watch(season, 300);
        Assert.Equal(["22", "23", "23"], lab.Requesters);
    }

    [Fact]
    public async Task AProxysMessageIsNotKeptAsTheDetailsOfAShow()
    {
        using var lab = new Lab { OnDetails = _ => Lab.ProxysMessage() };
        await lab.WatchEpisode(100, 9);
        Assert.Empty(lab.Requesters);

        lab.OnDetails = null;
        await lab.WatchEpisode(100, 10);
        Assert.Single(lab.Requesters);
    }

    // The details are read when the episode is judged, and once more right before the request.
    [Theory]
    [InlineData(1)]
    [InlineData(2)]
    public async Task AProxysMessageHasTheNextAddressAskedForAShow(int read)
    {
        var reads = 0;
        using var lab = new Lab { OnDetails = host => host == "old-seerr.test" && ++reads == read ? Lab.ProxysMessage() : null };
        lab.Config.JellyseerrUrls = "http://old-seerr.test\nhttp://second-seerr.test";
        await lab.WatchEpisode(100, 9);
        Assert.Single(lab.Requesters);
        Assert.Equal(3, lab.DetailReads.Count);
    }

    [Theory]
    [InlineData(false, 201)]
    [InlineData(true, 201)]
    [InlineData(false, 500)] // it may have been made
    public async Task AnAutomaticRequestIsMissingFromNoKeptQuota(bool season, int status)
    {
        using var lab = new Lab { RequestStatus = status };
        await SeerrQuotas.ReadAsync("quota", () => Task.FromResult<string?>("{}"));
        await lab.Watch(season, 100);
        Assert.Single(lab.Requesters);
        Assert.Null(SeerrQuotas.Last("quota"));
    }

    [Theory]
    [InlineData(201, true)]
    [InlineData(500, true)] // it may have been made
    [InlineData(202, false)]
    [InlineData(403, false)]
    public async Task AnAutomaticRequestForgetsTheKeptAnswersThatShowTheTitle(int status, bool forgets)
    {
        using var lab = new Lab { RequestStatus = status };
        KeptSeerrAnswers.Keep();
        await lab.Watch(season: false, 602);
        Assert.Single(lab.Requesters);
        Assert.Equal(forgets ? KeptSeerrAnswers.OfTheFilm : [], KeptSeerrAnswers.Gone());
    }

    // How many episodes a season has is what the Seerr in use says.
    [Theory]
    [InlineData("http://new-seerr.test", "old-key")]
    [InlineData("http://old-seerr.test", "new-key")]
    public async Task TheSeriesDetailsOfAFormerSeerrAreNotUsedAfterTheSettingsChanged(string url, string apiKey)
    {
        using var lab = new Lab();
        await lab.WatchEpisode(1, 1);
        await lab.WatchEpisode(1, 2);
        Assert.Equal(["1"], lab.DetailReads);

        lab.Config.JellyseerrUrls = url;
        lab.Config.JellyseerrApiKey = apiKey;
        await lab.WatchEpisode(1, 3);
        await lab.WatchEpisode(1, 4);
        Assert.Equal(["1", "1"], lab.DetailReads);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task WithTheSeerrCacheSwitchedOffTheUserIsLookedUpForEveryRequest(bool season)
    {
        using var lab = new Lab();
        await lab.Watch(season, 100);
        lab.Config.JellyseerrDisableCache = true;
        await lab.Watch(season, 200);
        await lab.Watch(season, 300);
        Assert.Equal(["22", "22", "22"], lab.Requesters);
        Assert.Equal(3, lab.UserLists);
    }

    // Seerr answers 202 when it had nothing to request, and makes no request.
    [Fact]
    public async Task ASeasonSeerrHadNothingToRequestForIsNotReportedAsRequestedNorAskedForAgain()
    {
        using var lab = new Lab { RequestStatus = 202 };
        await lab.Watch(season: true, 100);
        await lab.Watch(season: true, 100);
        Assert.Single(lab.Requesters);
        var log = lab.Log();
        Assert.DoesNotContain("✓ Requested", log);
        Assert.Contains("nothing to request", log);
    }

    // Seasons can carry the year they aired in, and a series can begin on TMDB with a later one: how many there are is no
    // season's number.
    [Fact]
    public async Task TheNextSeasonIsRequestedWhateverItsNumber()
    {
        using var lab = new Lab { SeasonNumbers = [0, 2025, 2026] };
        await lab.WatchEpisode(100, 9, season: 2025);
        Assert.Equal([2026], JsonDocument.Parse(Assert.Single(lab.Bodies)).RootElement.GetProperty("seasons").EnumerateArray().Select(number => number.GetInt32()));
        // Nothing comes after the last one.
        await lab.WatchEpisode(100, 9, season: 2026);
        Assert.Single(lab.Bodies);
    }

    [Fact]
    public async Task AYearWithoutASeasonIsPassedOver()
    {
        using var lab = new Lab { SeasonNumbers = [0, 2023, 2026, 2025] };
        await lab.WatchEpisode(100, 9, season: 2023);
        Assert.Equal([2025], JsonDocument.Parse(Assert.Single(lab.Bodies)).RootElement.GetProperty("seasons").EnumerateArray().Select(number => number.GetInt32()));
    }

    [Fact]
    public async Task TheLastSpecialDoesNotRequestTheFirstSeason()
    {
        using var lab = new Lab { SeasonNumbers = [0, 1, 2] };
        await lab.WatchEpisode(100, 10, season: 0);
        Assert.Empty(lab.Bodies);
    }

    // The details are kept to answer the next episodes of the same series, not of every series ever watched.
    [Fact]
    public async Task TheKeptSeriesDetailsStayWithinABudget()
    {
        using var lab = new Lab { Padding = new string('x', 200_000) };
        await lab.WatchEpisode(1, 1);
        await lab.WatchEpisode(1, 2);
        Assert.Equal(["1"], lab.DetailReads);
        for (var series = 2; series <= 100; series++) await lab.WatchEpisode(series, 1);
        lab.DetailReads.Clear();

        await lab.WatchEpisode(100, 2);
        Assert.Empty(lab.DetailReads);
        await lab.WatchEpisode(1, 3);
        Assert.Equal(["1"], lab.DetailReads);
    }

    private const string TwoAddresses = "http://first.test\nhttp://second.test";

    private static HttpResponseMessage Unsent() => throw new HttpRequestException(HttpRequestError.ConnectionError, "Connection refused (first.test:80)",
        new System.Net.Sockets.SocketException((int)System.Net.Sockets.SocketError.ConnectionRefused));

    private static HttpResponseMessage Answer(string how) => how switch
    {
        "timeout" => throw new TaskCanceledException("The request was canceled due to the configured HttpClient.Timeout.", new TimeoutException()),
        "lost" => throw new HttpRequestException(HttpRequestError.ResponseEnded, "The response ended prematurely."),
        "500" => IntegrationTransport.Response("{\"message\":\"internal\"}", 500),
        "gateway page" => IntegrationTransport.Response("<html>504</html>", 504, "text/html"),
        "cut short" => IntegrationTransport.Response("{\"id\":5,\"sta", 201),
        "empty" => IntegrationTransport.Response("", 201),
        "a proxy's message" => Lab.ProxysMessage(),
        _ => IntegrationTransport.Response("{\"message\":\"Movie Quota exceeded.\"}", 403),
    };

    // The addresses usually lead to one Seerr: a request it may have taken, or refused, is not made again at the next address.
    [Theory]
    [InlineData(false, "timeout")][InlineData(true, "timeout")]
    [InlineData(false, "lost")][InlineData(true, "lost")]
    [InlineData(false, "500")][InlineData(true, "500")]
    [InlineData(false, "gateway page")][InlineData(true, "gateway page")]
    [InlineData(false, "cut short")][InlineData(true, "cut short")]
    [InlineData(false, "empty")][InlineData(true, "empty")]
    [InlineData(false, "a proxy's message")][InlineData(true, "a proxy's message")]
    [InlineData(false, "refused")][InlineData(true, "refused")]
    public async Task ARequestThatReachedAnAddressIsNotSentToTheNext(bool season, string how)
    {
        using var lab = new Lab { OnRequest = _ => Answer(how) };
        lab.Config.JellyseerrUrls = TwoAddresses;
        await lab.Watch(season, 100);
        Assert.Equal(["first.test"], lab.Asked);
        // Nobody knows whether an unanswered request was made, so the log does not say that it failed.
        Assert.Equal(how == "refused", lab.Log().Contains("✗ Failed to request"));
        Assert.Equal(how != "refused", lab.Log().Contains("may have been made"));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ARequestThatCouldNotBeSentGoesToTheNextAddress(bool season)
    {
        using var lab = new Lab { OnRequest = host => host == "first.test" ? Unsent() : IntegrationTransport.Response("{\"id\":5}", 201) };
        lab.Config.JellyseerrUrls = TwoAddresses;
        await lab.Watch(season, 100);
        Assert.Equal(["first.test", "second.test"], lab.Asked);
        Assert.Contains("✓ Requested", lab.Log());
    }

    // Two addresses can lead to two Seerrs, where one number is two people: nobody's request is made in another's name.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ARequestIsMadeWithTheIdTheAddressItselfGivesTheWatcher(bool season)
    {
        using var lab = new Lab
        {
            WatcherIdAt = host => host == "first.test" ? null : 7,
            OnRequest = _ => IntegrationTransport.Response("{\"id\":5}", 201),
        };
        lab.Config.JellyseerrUrls = TwoAddresses;
        await lab.Watch(season, 100);
        await lab.Watch(season, 200);
        Assert.Equal([("second.test", "7"), ("second.test", "7")], lab.Asked.Zip(lab.Requesters));

        // The remembered id of an address that has gone away is not used at the next one.
        lab.WatcherIdAt = host => host == "first.test" ? 5 : 7;
        await lab.Watch(season, 300);
        lab.OnRequest = host => host == "first.test" ? Unsent() : IntegrationTransport.Response("{\"id\":5}", 201);
        await lab.Watch(season, 400);
        Assert.Equal([("first.test", "5"), ("first.test", "5"), ("second.test", "7")], lab.Asked.Zip(lab.Requesters).Skip(2));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task NothingIsRequestedNorLookedUpForABlockedUser(bool season)
    {
        using var lab = new Lab();
        lab.Config.JellyseerrImportBlockedUsers = $"someone-else\n{lab.Watcher}";
        await lab.Watch(season, 100);
        Assert.Equal(0, lab.Calls);

        lab.Config.JellyseerrImportBlockedUsers = "someone-else";
        await lab.Watch(season, 100);
        Assert.Single(lab.Requesters);
    }

    // Saved while Seerr is asked who the watcher is, the last question before the request.
    [Theory]
    [InlineData(false, "JellyseerrImportBlockedUsers", 0)][InlineData(true, "JellyseerrImportBlockedUsers", 0)]
    [InlineData(false, "JellyseerrEnabled", 0)][InlineData(true, "JellyseerrEnabled", 0)]
    [InlineData(false, "AutoMovieRequestEnabled", 0)][InlineData(true, "AutoMovieRequestEnabled", 1)]
    [InlineData(false, "AutoSeasonRequestEnabled", 1)][InlineData(true, "AutoSeasonRequestEnabled", 0)]
    public async Task ARequestThatIsForbiddenWhileItIsPreparedIsNotMade(bool season, string setting, int requests)
    {
        using var lab = new Lab();
        var blocks = setting == "JellyseerrImportBlockedUsers";
        lab.WatcherIdAt = _ =>
        {
            lab.Save(setting, blocks ? lab.Watcher.ToString("N") : false);
            return 22;
        };
        await lab.Watch(season, 100);
        Assert.Equal(requests, lab.Requesters.Count);

        // Allowed again, it is made the next time.
        lab.WatcherIdAt = null;
        lab.Save(setting, blocks ? "" : true);
        await lab.Watch(season, 100);
        Assert.Single(lab.Requesters);
    }

    private static HttpResponseMessage Users(int total, IEnumerable<(int Id, Guid JellyfinId)> users) => IntegrationTransport.Response(JsonSerializer.Serialize(
        new { pageInfo = new { results = total }, results = users.Select(u => new { id = u.Id, jellyfinUserId = u.JellyfinId.ToString("N") }) }));

    // Seerr lists a thousand users at a time. When the rest cannot be read, that address is passed over as unreadable, not as
    // one that does not know the watcher.
    [Theory]
    [InlineData(false, true)]
    [InlineData(true, true)]
    [InlineData(false, false)]
    [InlineData(true, false)]
    public async Task AWatcherAfterTheFirstThousandUsersIsFound(bool season, bool readable)
    {
        using var lab = new Lab { OnRequest = _ => IntegrationTransport.Response("{\"id\":5}", 201) };
        lab.UserPage = query => !query.Contains("skip=1000") ? Users(1001, Enumerable.Range(1, 1000).Select(id => (id, Guid.NewGuid())))
            : readable ? Users(1001, [(1027, lab.Watcher)]) : IntegrationTransport.Response("{\"message\":\"busy\"}", 503);
        await lab.Watch(season, 100);
        Assert.Equal(readable ? ["1027"] : [], lab.Requesters);
        Assert.Equal(2, lab.UserLists);
        Assert.DoesNotContain("No Jellyseerr user found", lab.Log());
        Assert.Equal(!readable, lab.Log().Contains("Failed to fetch users"));
    }
}
