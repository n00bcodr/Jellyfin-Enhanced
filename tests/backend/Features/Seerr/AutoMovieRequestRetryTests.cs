using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Configuration;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using Moq;

namespace JE.Tests.Features.Seerr;

/// <summary>
/// The next film of a collection is asked for once in the hour somebody plays the film before it. When TMDB or Seerr gave no
/// answer to the question which film that is, nothing was settled: it is asked again soon, a few times, while the film plays.
/// </summary>
[Collection("Plugin singleton")]
public sealed class AutoMovieRequestRetryTests : IDisposable
{
    private readonly ApiPluginFixture plugin = new();
    private readonly VirtualClock clock = new(new DateTimeOffset(2026, 12, 24, 20, 0, 0, TimeSpan.Zero));
    private readonly Mock<ISessionManager> sessions = new();
    private readonly User watcher = new("viewer", "default", "default") { Id = Guid.NewGuid() };
    private readonly Movie film = new() { Id = Guid.NewGuid(), Name = "First", RunTimeTicks = TimeSpan.FromMinutes(100).Ticks, ProviderIds = new() { ["Tmdb"] = "123" } };
    private readonly IntegrationTransport transport;
    private readonly AutoMovieRequestMonitor monitor;
    // When TMDB and Seerr's collection were asked, and how many requests were made.
    private readonly List<DateTimeOffset> tmdb = [];
    private readonly List<DateTimeOffset> collection = [];
    private readonly List<string> keys = [];
    private readonly List<string> bodies = [];
    private int requests;
    private int ratings;
    private Func<HttpResponseMessage> tmdbSays = () => IntegrationTransport.Response("{\"belongs_to_collection\":{\"id\":9,\"name\":\"Saga\"}}");
    // The film's age rating, asked for when the watcher has a parental limit.
    private Func<HttpResponseMessage> ratingSays = () => Rated("G");
    private Func<HttpResponseMessage> seerrSays = () => IntegrationTransport.Response("{\"parts\":[{\"id\":123,\"title\":\"First\"},{\"id\":124,\"title\":\"Second\"}]}");

    // The film that plays, with the request it came from.
    private Func<HttpResponseMessage> qualitySays = () => IntegrationTransport.Response("{\"id\":123,\"mediaInfo\":{\"requests\":[{\"serverId\":3,\"profileId\":4,\"rootFolder\":\"/hd\",\"is4k\":false}]}}");

    public AutoMovieRequestRetryTests()
    {
        var config = plugin.Plugin.Configuration;
        config.AutoMovieRequestEnabled = config.JellyseerrEnabled = true;
        config.AutoMovieRequestTriggerType = "OnStart";
        config.TMDB_API_KEY = "test-tmdb";
        config.JellyseerrUrls = "http://seerr.test";
        config.JellyseerrApiKey = "test-seerr";
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(watcher.Id)).Returns(watcher);
        transport = new IntegrationTransport(async (request, ct) =>
        {
            if (request.RequestUri!.Host == "api.themoviedb.org") keys.Add(System.Web.HttpUtility.ParseQueryString(request.RequestUri.Query)["api_key"]!);
            switch (request.RequestUri.AbsolutePath)
            {
                case "/3/movie/123": tmdb.Add(clock.GetUtcNow()); return tmdbSays();
                case "/api/v1/collection/9": collection.Add(clock.GetUtcNow()); return seerrSays();
                case "/api/v1/user": return IntegrationTransport.Response("{\"results\":[{\"id\":22,\"jellyfinUserId\":\"" + watcher.Id.ToString("N") + "\"}]}");
                case "/api/v1/movie/123" or "/api/v1/service/radarr": return qualitySays();
                case "/api/v1/request":
                    bodies.Add(await request.Content!.ReadAsStringAsync(ct));
                    Interlocked.Increment(ref requests);
                    return IntegrationTransport.Response("{\"id\":1}", 201);
                case "/3/movie/124" or "/3/movie/124/release_dates" or "/api/v1/movie/124": ratings++; return ratingSays();
                default: throw new InvalidOperationException("Unexpected URL " + request.RequestUri);
            }
        });
        var server = Mock.Of<IServerConfigurationManager>(s => s.Configuration == new ServerConfiguration());
        var ages = new Mock<ILocalizationManager>();
        ages.Setup(l => l.GetRatingScore("G", It.IsAny<string?>())).Returns(new ParentalRatingScore(0, null));
        ages.Setup(l => l.GetRatingScore("R", It.IsAny<string?>())).Returns(new ParentalRatingScore(17, null));
        var parental = new SeerrParentalFilter(transport, users.Object, ages.Object, server, plugin.Core.Logger);
        monitor = new AutoMovieRequestMonitor(sessions.Object, new AutoMovieRequestService(transport, plugin.Core.Logger, users.Object, parental), plugin.Core.Logger) { Clock = clock };
        monitor.Initialize();
    }

    public void Dispose()
    {
        monitor.Dispose();
        transport.Dispose();
        plugin.Dispose();
    }

    /// <summary>The player tells the server where it is, as it does every few seconds. Ends when JE is done with it.</summary>
    private async Task Report(int minute = 1)
    {
        var handling = new Handling();
        var before = SynchronizationContext.Current;
        SynchronizationContext.SetSynchronizationContext(handling);
        try
        {
            sessions.Raise(s => s.PlaybackProgress += null, new PlaybackProgressEventArgs
            {
                Item = film,
                PlaybackPositionTicks = TimeSpan.FromMinutes(minute).Ticks,
                Session = new SessionInfo(sessions.Object, Microsoft.Extensions.Logging.Abstractions.NullLogger.Instance) { UserId = watcher.Id },
            });
        }
        finally { SynchronizationContext.SetSynchronizationContext(before); }
        await Until.True(() => handling.Done, "the end of a playback report");
    }

    /// <summary>Knows when an event handler nobody can await has ended.</summary>
    private sealed class Handling : SynchronizationContext
    {
        private int open;
        public bool Done => Volatile.Read(ref open) == 0;
        public override void OperationStarted() => Interlocked.Increment(ref open);
        public override void OperationCompleted() => Interlocked.Decrement(ref open);
    }

    /// <summary>The film plays on for so long, with a report every ten seconds.</summary>
    private async Task PlaysOn(TimeSpan length, int minute = 1)
    {
        for (var end = clock.GetUtcNow() + length; clock.GetUtcNow() < end;)
        {
            clock.Advance(TimeSpan.FromSeconds(10));
            await Report(minute);
        }
    }

    public static TheoryData<string> NoAnswers => new() { "unreachable", "500", "429", "not json" };

    // What stands in front of Seerr says no: it is not Seerr that said it.
    public static TheoryData<string> SeerrsNoAnswers => new() { "unreachable", "500", "429", "not json", "a proxy's message", "401", "403", "a page with 404" };

    // As TMDB ("release_dates") and Seerr ("releases") write it.
    private static HttpResponseMessage Rated(string certification)
    {
        var countries = "{\"results\":[{\"iso_3166_1\":\"US\",\"release_dates\":[{\"certification\":\"" + certification + "\",\"type\":3}]}]}";
        return IntegrationTransport.Response("{\"id\":124,\"adult\":false,\"release_dates\":" + countries + ",\"releases\":" + countries + "}");
    }

    private static HttpResponseMessage No(string answer) => answer switch
    {
        "unreachable" => throw new HttpRequestException("unreachable"),
        "not json" => IntegrationTransport.Response("<html>one moment</html>"),
        "a proxy's message" => IntegrationTransport.Response("{\"message\":\"Login required\"}"),
        "a page with 404" => IntegrationTransport.Response("<html>nothing here</html>", 404, "text/html"),
        _ => IntegrationTransport.Response("{}", int.Parse(answer)),
    };

    [Theory]
    [MemberData(nameof(NoAnswers))]
    public async Task AFilmTmdbSaidNothingAboutIsAskedForAgainSoon(string answer)
    {
        var works = tmdbSays;
        tmdbSays = () => No(answer);
        await Report();
        tmdbSays = works;
        await PlaysOn(TimeSpan.FromSeconds(20));
        Assert.Single(tmdb); // not with each report

        // Past the first five minutes by then: the film was started all the same.
        await PlaysOn(TimeSpan.FromHours(0.9), minute: 8);
        Assert.Equal([TimeSpan.FromSeconds(30)], Waits(tmdb));
        Assert.Equal(1, requests);
    }

    [Theory]
    [MemberData(nameof(SeerrsNoAnswers))]
    public async Task AFilmSeerrSaidNothingAboutIsAskedForAgainSoon(string answer)
    {
        var works = seerrSays;
        seerrSays = () => No(answer);
        await Report();
        seerrSays = works;
        await PlaysOn(TimeSpan.FromHours(0.9));
        Assert.Equal([TimeSpan.FromSeconds(30)], Waits(collection));
        Assert.Equal(1, requests);
    }

    // In the quality of the film before: without Seerr's answer the request would ask for the usual one, and stay that way.
    [Theory]
    [MemberData(nameof(SeerrsNoAnswers))]
    public async Task AFilmWhoseQualityWasNotAnsweredIsRequestedInItLater(string answer)
    {
        plugin.Plugin.Configuration.AutoMovieRequestQualityMode = "original";
        var works = qualitySays;
        qualitySays = () => No(answer);
        await Report();
        Assert.Empty(bodies);

        qualitySays = works;
        await PlaysOn(TimeSpan.FromHours(0.9));
        Assert.Equal([TimeSpan.FromSeconds(30)], Waits(tmdb));
        Assert.Contains("\"profileId\":4", Assert.Single(bodies), StringComparison.Ordinal);
    }

    // On a chosen 4K server: sent as an ordinary request, Seerr would look for that server among the others.
    [Theory]
    [MemberData(nameof(SeerrsNoAnswers))]
    public async Task AFilmForAServerNobodyAnsweredAboutIsRequestedLater(string answer)
    {
        plugin.Plugin.Configuration.AutoMovieRequestQualityMode = "custom";
        plugin.Plugin.Configuration.AutoMovieRequestCustomServerId = 1;
        qualitySays = () => No(answer);
        await Report();
        Assert.Empty(bodies);

        qualitySays = () => IntegrationTransport.Response("[{\"id\":1,\"is4k\":true}]");
        await PlaysOn(TimeSpan.FromHours(0.9));
        Assert.Equal([TimeSpan.FromSeconds(30)], Waits(tmdb));
        Assert.Contains("\"serverId\":1,\"is4k\":true", Assert.Single(bodies), StringComparison.Ordinal);
    }

    // A film that nobody requested, or that Seerr does not know, has no quality of its own: that is an answer.
    [Theory]
    [InlineData("{\"id\":123}", 200)]
    [InlineData("{\"message\":\"Unable to retrieve movie.\"}", 404)]
    public async Task AFilmNobodyRequestedHasTheNextOneRequestedInTheUsualQuality(string body, int status)
    {
        plugin.Plugin.Configuration.AutoMovieRequestQualityMode = "original";
        qualitySays = () => IntegrationTransport.Response(body, status);
        await Report();
        Assert.DoesNotContain("profileId", Assert.Single(bodies), StringComparison.Ordinal);
    }

    // An outage: a few times, each later than the one before, and then the hour counts as after any other check.
    [Fact]
    public async Task AnOutageIsAskedAboutAFewTimesAnHour()
    {
        tmdbSays = () => No("unreachable");
        await Report();
        await PlaysOn(TimeSpan.FromHours(1));
        Assert.Equal([TimeSpan.FromSeconds(30), TimeSpan.FromMinutes(2), TimeSpan.FromMinutes(10)], Waits(tmdb));
        await PlaysOn(TimeSpan.FromMinutes(13));
        Assert.Equal(TimeSpan.FromSeconds(3610), Waits(tmdb)[3]);
        Assert.Equal(0, requests);
    }

    // An answer settles it: a film in no collection, one TMDB does not know, a key it refuses, or a finished request.
    [Theory]
    [InlineData("{\"belongs_to_collection\":null}", 200, 0)]
    [InlineData("{}", 404, 0)]
    [InlineData("{}", 401, 0)]
    [InlineData("{\"belongs_to_collection\":{\"id\":9,\"name\":\"Saga\"}}", 200, 1)]
    public async Task AnAnswerIsNotAskedForAgain(string body, int status, int requested)
    {
        tmdbSays = () => IntegrationTransport.Response(body, status);
        await Report();
        await PlaysOn(TimeSpan.FromHours(1));
        Assert.Single(tmdb);
        Assert.Equal(requested, requests);
    }

    // A film longer than an hour was started once. Played again later on, it is a new start.
    [Theory]
    [InlineData("OnStart")]
    [InlineData("OnMinutesWatched")]
    [InlineData("Both")]
    public async Task AFilmIsCheckedOnceHoweverLongItPlays(string trigger)
    {
        plugin.Plugin.Configuration.AutoMovieRequestTriggerType = trigger;
        plugin.Plugin.Configuration.AutoMovieRequestMinutesWatched = 1;
        await Report();
        await PlaysOn(TimeSpan.FromHours(2.5), minute: 60);
        Assert.Single(tmdb);

        clock.Advance(TimeSpan.FromMinutes(61));
        await Report();
        Assert.Equal(2, tmdb.Count);
    }

    // Somebody with a parental limit: a film whose age rating nobody told is not requested, but not given up for an hour either.
    [Fact]
    public async Task AFilmWhoseAgeRatingWasNotAnsweredIsAskedForAgain()
    {
        watcher.MaxParentalRatingScore = 12;
        ratingSays = () => No("unreachable");
        await Report();
        await PlaysOn(TimeSpan.FromHours(0.9));
        Assert.Equal([TimeSpan.FromSeconds(30), TimeSpan.FromMinutes(2), TimeSpan.FromMinutes(10)], Waits(tmdb));
        Assert.Equal(0, requests);
    }

    [Fact]
    public async Task AFilmWithinTheLimitIsRequested()
    {
        watcher.MaxParentalRatingScore = 12;
        await Report();
        await PlaysOn(TimeSpan.FromHours(0.9));
        Assert.Single(tmdb);
        Assert.Equal(1, requests);
    }

    // A key saved with a space around it by an older version is still the key.
    [Fact]
    public async Task ASpaceAroundTheSavedKeyIsNotPartOfIt()
    {
        plugin.Plugin.Configuration.TMDB_API_KEY = " test-tmdb ";
        watcher.MaxParentalRatingScore = 12;
        await Report();
        Assert.Equal(1, requests);
        Assert.Equal(2, keys.Count);
        Assert.All(keys, key => Assert.Equal("test-tmdb", key));
    }

    // One above the limit is an answer.
    [Fact]
    public async Task AFilmAboveTheLimitIsNotAskedForAgain()
    {
        watcher.MaxParentalRatingScore = 12;
        ratingSays = () => Rated("R");
        await Report();
        await PlaysOn(TimeSpan.FromHours(1));
        Assert.Single(tmdb);
        Assert.Equal(1, ratings);
        Assert.Equal(0, requests);
    }

    private static TimeSpan[] Waits(List<DateTimeOffset> asked) => asked.Zip(asked.Skip(1), (one, next) => next - one).ToArray();
}
