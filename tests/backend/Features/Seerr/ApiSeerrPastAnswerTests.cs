using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Infrastructure;
using Moq;

namespace JE.Tests.Features.Seerr;

/// <summary>
/// A first page whose TTL has passed is given at once to a client that says it corrects what it shows
/// (X-JE-Accept-Past), as 203 and without asking Seerr. It is the reader's own answer, under the limit and
/// the guards of now, and goes with whatever would have dropped a fresh one.
/// </summary>
[Collection("Plugin singleton")]
public sealed class ApiSeerrPastAnswerTests : IDisposable
{
    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now = DateTimeOffset.UtcNow;
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private const string Page = """{"results":[{"mediaType":"movie","id":603,"title":"Film","overview":"Secret plot"}]}""";
    private static readonly TimeSpan PastTheTtl = TimeSpan.FromMinutes(11);

    private readonly SeerrResponseCache _previous = SeerrCaches.SeerrResponses;
    private readonly Clock _clock = new();

    public ApiSeerrPastAnswerTests() => SeerrCaches.SeerrResponses = new SeerrResponseCache(timeProvider: _clock);

    public void Dispose() => SeerrCaches.SeerrResponses = _previous;

    // The reads of one user, as a client that takes a past answer or one that does not.
    private static async Task<(int Status, string Body)> Ask(ApiSeerrTests.SeerrFixture f, Func<JeSeerrController, Task<IActionResult>> read, bool past, Guid? viewer = null)
    {
        var controller = f.NewController(viewer ?? f.UserId);
        if (past) controller.Request.Headers["X-JE-Accept-Past"] = "1";
        var answer = Assert.IsType<ContentResult>(await read(controller));
        return (answer.StatusCode ?? 200, answer.Content!);
    }

    private static int Asked(ApiSeerrTests.SeerrFixture f) => f.Calls.Count(c => !c.Path.StartsWith("/api/v1/user?", StringComparison.Ordinal));

    private static Task<IActionResult> Trending(JeSeerrController c) => c.DiscoverTrending();

    [Fact]
    public async Task APageWhoseTtlPassedIsGivenAtOnceToAClientThatAsksAgainAndToNoOther()
    {
        using var f = new ApiSeerrTests.SeerrFixture();
        var sequence = 0;
        static string Answer(int number) => JsonSerializer.Serialize(new { sequence = number, results = new[] { new { mediaType = "movie", id = 603 } } });
        f.Reply = _ => IntegrationTransport.Response(Answer(++sequence));
        Assert.Equal((200, Answer(1)), await Ask(f, Trending, past: true));
        Assert.Equal((200, Answer(1)), await Ask(f, Trending, past: true));

        _clock.Now += PastTheTtl;
        Assert.Equal((203, Answer(1)), await Ask(f, Trending, past: true));
        Assert.Equal(1, Asked(f));

        // The same client asking again, and every client that does not know of past answers, gets Seerr's.
        Assert.Equal((200, Answer(2)), await Ask(f, Trending, past: false));
        Assert.Equal((200, Answer(2)), await Ask(f, Trending, past: true));
        Assert.Equal(2, Asked(f));

        // It is there the next evening too, however much later the page is opened then, and a day and a half after it was
        // stored it is nobody's any more.
        _clock.Now += TimeSpan.FromHours(26);
        Assert.Equal((203, Answer(2)), await Ask(f, Trending, past: true));
        _clock.Now += TimeSpan.FromHours(10);
        Assert.Equal((200, Answer(3)), await Ask(f, Trending, past: true));
    }

    [Fact]
    public async Task OnlyWhatAPageOpensWithIsKeptPastItsTtl()
    {
        using var f = new ApiSeerrTests.SeerrFixture { Reply = _ => IntegrationTransport.Response(Page) };
        async Task<int> StatusAfterTheTtl(Func<JeSeerrController, Task<IActionResult>> read)
        {
            await Ask(f, read, past: true);
            _clock.Now += PastTheTtl;
            return (await Ask(f, read, past: true)).Status;
        }

        Assert.Equal(203, await StatusAfterTheTtl(c => c.DiscoverMovies()));
        Assert.Equal(203, await StatusAfterTheTtl(c => c.DiscoverMoviesByGenre(18)));
        f.Reply = _ => IntegrationTransport.Response("""[{"id":18,"name":"Drama"}]""");
        Assert.Equal(203, await StatusAfterTheTtl(c => c.GetTmdbMovieGenres()));
        f.Reply = _ => IntegrationTransport.Response("""[{"id":18,"name":"Drama","backdrops":["/a.jpg"]}]""");
        Assert.Equal(203, await StatusAfterTheTtl(c => c.GetMovieGenreSlider()));
        f.Reply = _ => IntegrationTransport.Response(Page);
        // A later page belongs to the first page of its time; search and a title's details are asked for as they are now.
        Assert.Equal(200, await StatusAfterTheTtl(c => c.DiscoverMovies(2)));
        Assert.Equal(200, await StatusAfterTheTtl(c => c.DiscoverMovies(10)));
        Assert.Equal(200, await StatusAfterTheTtl(c => c.JellyseerrSearch("film")));
        f.Reply = _ => IntegrationTransport.Response("""{"id":603}""");
        Assert.Equal(200, await StatusAfterTheTtl(c => c.GetMovie(603)));
        // A page without a title may have been Seerr's trouble of that moment.
        f.Reply = _ => IntegrationTransport.Response("""{"page":1,"results":[]}""");
        Assert.Equal(200, await StatusAfterTheTtl(c => c.DiscoverTv()));
        f.Reply = _ => IntegrationTransport.Response("[]");
        Assert.Equal(200, await StatusAfterTheTtl(c => c.GetTvGenreSlider()));
    }

    [Theory]
    [InlineData("""{"results":"not rows"}""", """{"results":[{"mediaType":"movie","id":603}]}""", false)]
    [InlineData("""{"message":"not a list"}""", """[{"id":18,"name":"Drama"}]""", true)]
    public async Task AnAnswerNoClientCanReadIsNotKeptSoARetryAsksSeerrAgain(string unreadable, string good, bool genres)
    {
        using var f = new ApiSeerrTests.SeerrFixture();
        Task<IActionResult> Read(JeSeerrController c) => genres ? c.GetTmdbMovieGenres() : c.DiscoverMoviesByGenre(18);
        f.Reply = _ => IntegrationTransport.Response(unreadable);
        await Read(f.NewController(f.UserId));
        f.Reply = _ => IntegrationTransport.Response(good);
        Assert.Equal((200, good), await Ask(f, Read, past: true));
        Assert.Equal(2, Asked(f));
        // The readable answer is kept as ever.
        await Ask(f, Read, past: true);
        Assert.Equal(2, Asked(f));
    }

    // What a proxy in front of Seerr says for a moment, as JSON and with status 200, is no list, no filmography and no title.
    // Handed on, each reader would take it for "nothing there" and keep it: the browser does so for half an hour.
    [Theory]
    [InlineData("feed", Page)]
    [InlineData("search", Page)]
    [InlineData("keywords", """{"results":[{"id":9,"name":"heist"}]}""")]
    [InlineData("similar", Page)]
    [InlineData("recommended", Page)]
    [InlineData("credits", """{"cast":[{"mediaType":"movie","id":603}],"crew":[]}""")]
    [InlineData("person", """{"id":7,"name":"Actor"}""")]
    [InlineData("movie", """{"id":603,"title":"Film"}""")]
    [InlineData("show", """{"id":5,"name":"Show"}""")]
    [InlineData("season", """{"id":9,"seasonNumber":1,"episodes":[]}""")]
    [InlineData("collection", """{"id":10,"parts":[]}""")]
    [InlineData("scores", """{"imdb":{"title":"Film","criticsScore":8.1}}""")]
    [InlineData("show scores", """{"title":"Show","year":2020,"criticsScore":91}""")]
    [InlineData("genres", """[{"id":18,"name":"Drama"}]""")]
    [InlineData("languages", """[{"iso_639_1":"de","english_name":"German","name":"Deutsch"}]""")]
    [InlineData("age ratings", """{"certifications":{"DE":[{"certification":"12","order":3}]}}""")]
    [InlineData("services", """[{"id":8,"name":"Netflix"}]""")]
    [InlineData("servers", """[{"id":1,"name":"Radarr","isDefault":true}]""")]
    [InlineData("server", """{"server":{"id":1},"profiles":[],"rootFolders":[],"tags":[]}""")]
    [InlineData("lookup", """[{"title":"Show","tvdbId":3}]""")]
    [InlineData("quota", """{"movie":{"used":0,"restricted":false},"tv":{"used":0,"restricted":false}}""")]
    [InlineData("requests", """{"pageInfo":{"results":0},"results":[]}""")]
    [InlineData("issues", """{"pageInfo":{"results":0},"results":[]}""")]
    [InlineData("issue", """{"id":4,"issueType":1}""")]
    public async Task AProxysMessageIsAFailureSoARetryAsksSeerrAgain(string kind, string good)
    {
        using var f = new ApiSeerrTests.SeerrFixture { Permissions = JellyseerrPermission.REQUEST | JellyseerrPermission.VIEW_ISSUES };
        Task<IActionResult> Read(JeSeerrController c) => kind switch
        {
            "feed" => c.DiscoverTrending(),
            "search" => c.JellyseerrSearch("film"),
            "keywords" => c.SearchTmdbKeyword("heist"),
            "similar" => c.GetSimilarMovies(603),
            "recommended" => c.GetRecommendedTvShows(5),
            "credits" => c.GetJellyseerrPersonCredits(7),
            "person" => c.GetJellyseerrPerson(7),
            "movie" => c.GetMovie(603),
            "show" => c.GetTvShow(5),
            "season" => c.GetTvSeason(5, 1),
            "scores" => c.GetMovieRatingsCombined(603),
            "show scores" => c.GetTvRatingsCombined(5),
            "genres" => c.GetTmdbMovieGenres(),
            "languages" => c.GetSeerrFilterLanguages(),
            "age ratings" => c.GetSeerrFilterCertifications("movie"),
            "services" => c.GetSeerrFilterWatchProviders("movie", "DE"),
            "servers" => c.GetRadarrInstances(),
            "server" => c.GetServiceDetails("radarr", 1),
            "lookup" => c.GetSonarrLookup(5),
            "quota" => c.GetJellyseerrQuota(),
            "requests" => c.GetJellyseerrRequests(),
            "issues" => c.GetJellyseerrIssues(null),
            "issue" => c.GetJellyseerrIssueById(4),
            _ => c.GetCollection(10)
        };
        f.Reply = _ => IntegrationTransport.Response("""{"message":"Login required"}""");
        Assert.Equal(502, Assert.IsAssignableFrom<IStatusCodeActionResult>(await Read(f.NewController(f.UserId))).StatusCode);
        f.Reply = _ => IntegrationTransport.Response(good);
        Assert.Equal(200, (await Ask(f, Read, past: true)).Status);
    }

    [Fact]
    public async Task AnotherUserGetsNeitherAPastAnswerNorASignOfOne()
    {
        using var f = new ApiSeerrTests.SeerrFixture { Reply = _ => IntegrationTransport.Response(Page) };
        await Ask(f, Trending, past: true);
        _clock.Now += PastTheTtl;
        Assert.Equal(200, (await Ask(f, Trending, past: true, viewer: f.OtherUserId)).Status);
        Assert.Equal(2, Asked(f));
    }

    [Fact]
    public async Task ARequestAndAConfigurationSaveDropPastAnswersToo()
    {
        using var f = new ApiSeerrTests.SeerrFixture { Reply = _ => IntegrationTransport.Response(Page) };
        async Task KeepOne()
        {
            await Ask(f, Trending, past: false);
            _clock.Now += PastTheTtl;
            Assert.Equal(203, (await Ask(f, Trending, past: true)).Status);
        }

        await KeepOne();
        // Someone else's request: the title is requested for everyone.
        await f.NewController(f.OtherUserId).JellyseerrRequest(JsonSerializer.SerializeToElement(new { mediaType = "movie", mediaId = 603 }));
        Assert.Equal(200, (await Ask(f, Trending, past: true)).Status);

        _clock.Now += PastTheTtl;
        await KeepOne();
        SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        Assert.Equal(200, (await Ask(f, Trending, past: true)).Status);
    }

    [Fact]
    public async Task APastAnswerIsUnderTheLimitOfNow()
    {
        User? viewer = null;
        using var f = new ApiSeerrTests.SeerrFixture((fixture, users) =>
        {
            viewer = new User("alice", "default", "default") { Id = fixture.UserId };
            Mock.Get(users).Setup(u => u.GetUserById(viewer.Id)).Returns(viewer);
            return [];
        });
        f.Reply = request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/api/v1/movie/603"
            ? """{"id":603,"keywords":[],"genres":[{"name":"Horror"}]}""" : Page);
        Assert.Contains("Film", (await Ask(f, Trending, past: true)).Body);

        _clock.Now += PastTheTtl;
        viewer!.Preferences.Add(new Preference(PreferenceKind.AllowedTags, "family"));
        var (status, body) = await Ask(f, Trending, past: true);
        Assert.Equal(203, status);
        Assert.DoesNotContain("Film", body);
    }

    [Fact]
    public async Task APastAnswerIsUnderTheGuardsOfNow()
    {
        using var f = ApiSeerrTests.GuardedSeerr(out _);
        f.Reply = _ => IntegrationTransport.Response(Page);
        await Ask(f, Trending, past: true);
        _clock.Now += PastTheTtl;
        var (status, body) = await Ask(f, Trending, past: true);
        Assert.Equal(203, status);
        Assert.Contains("Film", body);
        Assert.DoesNotContain("Secret plot", body);
    }

    [Fact]
    public void PastAnswersHaveABudgetOfTheirOwnAndTheOldestGoFirst()
    {
        static TimeSpan Ttl() => TimeSpan.FromMinutes(10);
        var body = new string('x', 1_000);
        // Room for two bodies.
        var cache = new SeerrResponseCache(timeProvider: _clock, maxPastBytes: 5_000);
        foreach (var key in new[] { "a", "b", "c" }) cache.Set(key, body, Ttl, keepPast: true);
        cache.Set("not kept", body, Ttl);
        _clock.Now += PastTheTtl;
        Assert.False(cache.TryGet("a", Ttl, out _));
        Assert.Equal((0, 0L), (cache.Count, cache.Bytes));

        Assert.False(cache.TryGetPast("a", out _));
        Assert.True(cache.TryGetPast("b", out _));
        Assert.True(cache.TryGetPast("c", out _));
        Assert.False(cache.TryGetPast("not kept", out _));

        // A newer answer takes the place of the past one.
        cache.Set("b", "new", Ttl, keepPast: true);
        Assert.False(cache.TryGetPast("b", out _));
        _clock.Now += PastTheTtl;
        Assert.False(cache.TryGet("b", Ttl, out _));
        Assert.True(cache.TryGetPast("b", out var kept));
        Assert.Equal("new", kept);
    }
}
