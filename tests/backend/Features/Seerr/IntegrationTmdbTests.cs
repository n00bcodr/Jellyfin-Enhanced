using System.Collections.Concurrent;
using System.Globalization;
using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Configuration;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Moq;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Tmdb;

namespace JE.Tests.Features.Seerr;

[Collection("Plugin singleton")]
public class IntegrationTmdbTests
{
    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now = DateTimeOffset.UtcNow;
        public override DateTimeOffset GetUtcNow() => Now;
    }

    [Fact]
    public async Task CacheSeparatesCredentialsQueryAndPathAndExpiresAtBoundary()
    {
        var clock = new Clock();
        using var transport = new IntegrationTransport((request, _) => Task.FromResult(IntegrationTransport.Response("{\"url\":\"" + request.RequestUri + "\"}")));
        using var cache = new TmdbResponseCache(transport, clock);
        var first = await cache.GetAsync("search/movie", "?query=a", "key", default);
        Assert.Same(first, await cache.GetAsync("search/movie", "?query=a", "key", default));
        await cache.GetAsync("search/movie", "?query=b", "key", default);
        await cache.GetAsync("search/tv", "?query=a", "key", default);
        await cache.GetAsync("search/movie", "?query=a", "other", default);
        Assert.Equal(4, transport.Calls);
        clock.Now += TimeSpan.FromMinutes(30) - TimeSpan.FromTicks(1);
        Assert.Same(first, await cache.GetAsync("search/movie", "?query=a", "key", default));
        Assert.Equal(4, transport.Calls);
        clock.Now += TimeSpan.FromTicks(1);
        Assert.NotSame(first, await cache.GetAsync("search/movie", "?query=a", "key", default));
        Assert.Equal(5, transport.Calls);
    }

    [Theory]
    [InlineData(200, "application/json", true)]
    [InlineData(404, "application/json", true)]
    [InlineData(401, "application/json", false)]
    [InlineData(429, "application/json", false)]
    [InlineData(503, "application/json", false)]
    [InlineData(200, "text/html", false)]
    public async Task OnlySuccessfulJsonAndNotFoundAreCached(int status, string type, bool cached)
    {
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response("{}", status, type)));
        using var cache = new TmdbResponseCache(transport, TimeProvider.System);
        Assert.Equal(status, (await cache.GetAsync("movie/1", "", "key", default)).StatusCode);
        await cache.GetAsync("movie/1", "", "key", default);
        Assert.Equal(cached ? 1 : 2, transport.Calls);
    }

    // TMDB answers every one of these paths with an object or a list. Anything else came from something in between, or
    // broke off: kept, it would be the title's details for six hours after TMDB answers again.
    [Theory]
    [InlineData("", false)][InlineData("null", false)][InlineData("{\"id\":1,\"title\":\"Cut o", false)][InlineData("<html></html>", false)]
    [InlineData("{\"id\":1}", true)]
    public async Task ABrokenAnswerIsNotKept(string body, bool cached)
    {
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response(body)));
        using var cache = new TmdbResponseCache(transport, TimeProvider.System);
        Assert.Equal(200, (await cache.GetAsync("configuration/countries", "", "key", default)).StatusCode);
        await cache.GetAsync("configuration/countries", "", "key", default);
        Assert.Equal(cached ? 1 : 2, transport.Calls);

        // The details page's lookups, which arrive as one answer.
        await cache.GetAsync("movie/2", "", "key", default, bundle: true);
        var before = transport.Calls;
        await cache.GetAsync("movie/2", "", "key", default, bundle: true);
        Assert.Equal(!cached, transport.Calls > before);
    }

    [Fact]
    public async Task ConcurrentMissesShareFetchAndOneCancelledWaiterCannotCancelOthers()
    {
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var transport = new IntegrationTransport(async (_, ct) => { await release.Task.WaitAsync(ct); return IntegrationTransport.Response(); });
        using var cache = new TmdbResponseCache(transport, TimeProvider.System);
        using var cancelled = new CancellationTokenSource();
        var abandoned = cache.GetAsync("person/1", "", "key", cancelled.Token);
        var waiters = Enumerable.Range(0, 15).Select(_ => cache.GetAsync("person/1", "", "key", default)).ToArray();
        cancelled.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => abandoned);
        release.SetResult();
        var results = await Task.WhenAll(waiters);
        Assert.All(results, result => Assert.Equal("{}", result.Content));
        Assert.Equal(1, transport.Calls);
    }

    [Fact]
    public async Task FailedInFlightCallIsRemovedAndRetried()
    {
        var calls = 0;
        using var transport = new IntegrationTransport((_, _) => ++calls == 1 ? throw new HttpRequestException("offline") : Task.FromResult(IntegrationTransport.Response()));
        using var cache = new TmdbResponseCache(transport, TimeProvider.System);
        await Assert.ThrowsAsync<HttpRequestException>(() => cache.GetAsync("movie/1", "", "key", default));
        Assert.True((await cache.GetAsync("movie/1", "", "key", default)).IsSuccess);
        Assert.Equal(2, transport.Calls);
    }

    [Fact]
    public async Task MovieBundlePopulatesIndependentResourcesAndDoesNotLeakSiblingsIntoTitle()
    {
        using var transport = new IntegrationTransport((request, _) =>
        {
            Assert.Contains("append_to_response=", request.RequestUri!.Query);
            return Task.FromResult(IntegrationTransport.Response("{\"id\":12,\"title\":\"test\",\"release_dates\":{\"results\":[]},\"watch/providers\":{\"results\":{}},\"reviews\":{\"results\":[],\"page\":1}}"));
        });
        using var cache = new TmdbResponseCache(transport, TimeProvider.System);
        var title = await cache.GetAsync("movie/12", "", "key", default, true);
        Assert.DoesNotContain("watch/providers", title.Content);
        Assert.Contains("test", title.Content);
        var reviews = await cache.GetAsync("movie/12/reviews", "?language=en-US&page=1", "key", default, true);
        Assert.Contains("page", reviews.Content);
        Assert.DoesNotContain("title", reviews.Content);
        await cache.GetAsync("movie/12/watch/providers", "", "key", default);
        await cache.GetAsync("movie/12/release_dates", "", "key", default);
        Assert.Equal(1, transport.Calls);
    }

    [Theory]
    [InlineData("*", true)]
    [InlineData("\"tag\"", true)]
    [InlineData("W/\"tag\"", true)]
    [InlineData("\"other\", W/\"tag\"", true)]
    [InlineData("tag", false)]
    [InlineData("\"other\"", false)]
    [InlineData("", false)]
    public void ConditionalGetUsesWeakComparisonAndRejectsMalformedValidators(string header, bool matches) =>
        Assert.Equal(matches, TmdbResponseCache.IfNoneMatchMatches(header, "\"tag\""));

    // Upstream 79b9f611: an unquoted or empty tag from a caller never matches, and does not throw mid-request.
    [Theory]
    [InlineData("tag")]
    [InlineData("")]
    public void ConditionalGetWithAnUnquotedTagIsNoMatch(string etag) =>
        Assert.False(TmdbResponseCache.IfNoneMatchMatches("\"tag\"", etag));

    [Theory]
    [InlineData("{")]
    [InlineData("{\"V\":1,\"Entries\":null}")]
    [InlineData("{\"V\":1,\"Entries\":[null]}")]
    [InlineData("{\"V\":1,\"Entries\":[{\"K\":\"key\",\"C\":null,\"E\":1800000000000}]}")]
    [InlineData("{\"V\":1,\"Entries\":[{\"K\":\"key\",\"S\":200,\"C\":\"{}\",\"E\":9223372036854775807}]}")]
    public async Task CorruptPersistedCacheCannotPreventStartup(string persisted)
    {
        using var env = new IntegrationEnvironment();
        var path = Path.Combine(env.Root, "configurations/Jellyfin.Plugin.JellyfinEnhanced/tmdb-cache.json");
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, persisted);
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response()));
        using var cache = new TmdbResponseCache(transport, env.Paths.Object, env.Logger);
        Assert.True((await cache.GetAsync("movie/1", "", "key", default)).IsSuccess);
        Assert.Equal(1, transport.Calls);
    }

    [Fact]
    public async Task CorruptRecordDoesNotDiscardLaterValidPersistedResponse()
    {
        using var env = new IntegrationEnvironment();
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response("{\"id\":1}")));
        using (var cache = new TmdbResponseCache(transport, env.Paths.Object, env.Logger))
            await cache.GetAsync("movie/1", "", "key", default);
        var path = Path.Combine(env.Root, "configurations/Jellyfin.Plugin.JellyfinEnhanced/tmdb-cache.json");
        var file = System.Text.Json.Nodes.JsonNode.Parse(File.ReadAllText(path))!;
        file["Entries"]!.AsArray().Insert(0, System.Text.Json.Nodes.JsonNode.Parse("{\"K\":\"broken\",\"C\":\"{}\",\"E\":9223372036854775807}"));
        File.WriteAllText(path, file.ToJsonString());
        using var reloaded = new TmdbResponseCache(transport, env.Paths.Object, env.Logger);
        Assert.Equal("{\"id\":1}", (await reloaded.GetAsync("movie/1", "", "key", default)).Content);
        Assert.Equal(1, transport.Calls);
    }

    [Fact]
    public async Task DisposePersistsResponsesAcrossRestartWithoutPlaintextApiKey()
    {
        using var env = new IntegrationEnvironment();
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response("{\"id\":1}")));
        using (var first = new TmdbResponseCache(transport, env.Paths.Object, env.Logger))
            await first.GetAsync("movie/1", "", "top-secret-key", default);
        var persisted = File.ReadAllText(Path.Combine(env.Root, "configurations/Jellyfin.Plugin.JellyfinEnhanced/tmdb-cache.json"));
        Assert.DoesNotContain("top-secret-key", persisted);
        using var reloaded = new TmdbResponseCache(transport, env.Paths.Object, env.Logger);
        Assert.Equal("{\"id\":1}", (await reloaded.GetAsync("movie/1", "", "top-secret-key", default)).Content);
        Assert.Equal(1, transport.Calls);
    }

    [Fact]
    public async Task WhatSomebodySearchedForIsAnsweredFromMemoryAndNeverWrittenDown()
    {
        using var env = new IntegrationEnvironment();
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response("{\"id\":1}")));
        using (var cache = new TmdbResponseCache(transport, env.Paths.Object, env.Logger))
        {
            await cache.GetAsync("search/person", "?query=somebody+private", "key", default);
            await cache.GetAsync("movie/1", "", "key", default);
            Assert.True((await cache.GetAsync("search/person", "?query=somebody+private", "key", default)).IsSuccess);
            Assert.Equal(2, transport.Calls);
        }

        var persisted = File.ReadAllText(Path.Combine(env.Root, "configurations/Jellyfin.Plugin.JellyfinEnhanced/tmdb-cache.json"));
        Assert.DoesNotContain("private", persisted);
        Assert.Contains("movie/1", persisted);
    }

    /// <summary>The TMDB passthrough as one signed-in user calls it, and what reached TMDB.</summary>
    private sealed class Passthrough : IDisposable
    {
        private readonly ApiPluginFixture _plugin = new();
        private readonly IntegrationTransport _transport;
        private readonly TmdbResponseCache _cache;
        private readonly SeerrParentalFilter _filter;
        private readonly User _user;

        public ConcurrentQueue<Uri> Upstream { get; } = new();

        /// <summary>What the call to TMDB ends with instead of an answer.</summary>
        public Exception? Failure { get; init; }

        /// <summary>The plugin log's lines at a level.</summary>
        public string[] Logged(string level) => Directory.GetFiles(_plugin.Core.Paths.Object.LogDirectoryPath, "JellyfinEnhanced_*.log")
            .SelectMany(File.ReadAllLines).Where(line => line.Contains($"[{level}]", StringComparison.Ordinal)).ToArray();

        public Passthrough(bool restricted = false, string key = "server-key")
        {
            OutageLog.Clear();
            _plugin.Plugin.Configuration.TMDB_API_KEY = key;
            _user = new User("viewer", "default", "default") { Id = Guid.NewGuid(), MaxParentalRatingScore = restricted ? 12 : null };
            _transport = new IntegrationTransport((request, _) =>
            {
                Upstream.Enqueue(request.RequestUri!);
                if (Failure != null) throw Failure;
                return Task.FromResult(IntegrationTransport.Response("{\"id\":1,\"adult\":false}"));
            });
            _cache = new TmdbResponseCache(_transport, TimeProvider.System);
            var users = new Mock<IUserManager>();
            users.Setup(u => u.GetUserById(_user.Id)).Returns(_user);
            users.Setup(u => u.GetUserById(Guid.Empty)).Throws(new ArgumentException("Guid can't be empty"));
            var server = new Mock<IServerConfigurationManager>();
            server.Setup(s => s.Configuration).Returns(new ServerConfiguration { MetadataCountryCode = "US" });
            _filter = new SeerrParentalFilter(_transport, users.Object, Mock.Of<ILocalizationManager>(), server.Object, _plugin.Core.Logger);
            Users = users.Object;
        }

        private IUserManager Users { get; }

        /// <summary>The caller is a program with a Jellyfin API key: an administrator without a user, whose id is empty.</summary>
        public bool ApiKey { get; init; }

        public Task<IActionResult> Get(string? path, string query = "")
        {
            var controller = (JeSeerrController)ApiAssetTests.Controller(typeof(JeSeerrController), _plugin.Core, Users, _filter, _cache);
            controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(ApiKey ? Guid.Empty : _user.Id, ApiKey);
            controller.Request.QueryString = new QueryString(query);
            return controller.ProxyTmdbRequest(path!);
        }

        public void Dispose() { _cache.Dispose(); _transport.Dispose(); _plugin.Dispose(); }
    }

    [Theory]
    [InlineData(false)][InlineData(true)]
    public async Task ATmdbThatCannotBeReachedIsABadGatewayAndOneLogLine(bool timeout)
    {
        Exception failure = timeout
            ? new TaskCanceledException("The request was canceled due to the configured HttpClient.Timeout.", new TimeoutException())
            : new HttpRequestException("Connection refused (api.themoviedb.org:443)", new System.Net.Sockets.SocketException(111));
        using var tmdb = new Passthrough { Failure = failure };
        var answer = Assert.IsType<ObjectResult>(await tmdb.Get("movie/603", "?language=de"));
        Assert.Equal((502, "Failed to connect to TMDB."), (answer.StatusCode, answer.Value));
        var line = Assert.Single(tmdb.Logged("ERROR").Concat(tmdb.Logged("WARN")), line => line.Contains("TMDB", StringComparison.Ordinal));
        Assert.Contains("[WARN]", line);
        Assert.Contains(timeout ? "timed out" : failure.Message, line);
        Assert.DoesNotContain("   at ", line);
        Assert.DoesNotContain("server-key", line);
    }

    // It has no parental limit because it is no person, and there is nobody to ask Jellyfin for.
    [Fact]
    public async Task AProgramWithAJellyfinApiKeyIsAnswered()
    {
        using var tmdb = new Passthrough { ApiKey = true };
        Assert.IsType<ContentResult>(await tmdb.Get("search/movie", "?query=a"));
    }

    // Older settings may hold the key with the space it was pasted with.
    [Fact]
    public async Task ASpaceAroundTheKeyIsNoPartOfIt()
    {
        using var tmdb = new Passthrough(key: " server-key ");
        Assert.IsType<ContentResult>(await tmdb.Get("search/movie", "?query=a"));
        Assert.Equal("?query=a&api_key=server-key", Assert.Single(tmdb.Upstream).Query);
    }

    // The path as Kestrel hands it over: decoded, apart from an encoded slash.
    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("../4/list/1")]
    [InlineData("configuration/../search/movie")]
    [InlineData("./movie/603")]
    [InlineData("movie//603")]
    [InlineData("/movie/603")]
    [InlineData("movie/603/")]
    [InlineData("movie/603?append_to_response=credits")]
    [InlineData("movie/603&language=de")]
    [InlineData("movie/603#x")]
    [InlineData("movie/603;x=1")]
    [InlineData("movie%2F603")]
    [InlineData("movie\\603")]
    [InlineData("movie/6 03")]
    [InlineData("movie/٦٠٣")]
    public async Task APathThatIsNotPlainTmdbIsRefusedToEveryCaller(string? path)
    {
        foreach (var restricted in new[] { false, true })
        {
            using var tmdb = new Passthrough(restricted);
            Assert.IsType<BadRequestObjectResult>(await tmdb.Get(path));
            Assert.Empty(tmdb.Upstream);
        }
    }

    // Every shape client/src asks the passthrough for.
    [Theory]
    [InlineData("tv/1399", "")]
    [InlineData("movie/603/watch/providers", "")]
    [InlineData("tv/1399/season/1/watch/providers", "")]
    [InlineData("movie/603/reviews", "?language=en-US&page=1")]
    [InlineData("movie/603/release_dates", "")]
    [InlineData("tv/1399/season/1/episode/2", "")]
    [InlineData("search/keyword", "?query=time%20travel")]
    [InlineData("search/company", "?query=A24%20%26%20Co")]
    [InlineData("search/movie", "?query=a&year=1999")]
    public async Task ThePathsOfTheClientReachTmdbWithTheirQuery(string path, string query)
    {
        using var tmdb = new Passthrough();
        Assert.IsType<ContentResult>(await tmdb.Get(path, query));
        // A title and its parts come in one call; this transport leaves the parts out, so they are asked for again.
        var sent = tmdb.Upstream.First();
        Assert.StartsWith("/3/" + (path.EndsWith("reviews", StringComparison.Ordinal) || path.StartsWith("movie/", StringComparison.Ordinal) ? "movie/603" : path), sent.AbsolutePath);
        if (path.StartsWith("search/", StringComparison.Ordinal)) Assert.Equal(query + "&api_key=server-key", sent.Query);
    }

    [Theory]
    [InlineData("?query=a&api_key=mine", "?query=a&api_key=server-key")]
    [InlineData("?api%5Fkey=mine&query=a", "?query=a&api_key=server-key")]
    [InlineData("?API_KEY=mine&api_key=other&query=a", "?query=a&api_key=server-key")]
    [InlineData("?query=a;api_key=mine", "?query=a%3Bapi_key%3Dmine&api_key=server-key")]
    [InlineData("?with=1&with=2", "?with=1&with=2&api_key=server-key")]
    public async Task ACallersApiKeyNeverReachesTmdb(string query, string sent)
    {
        using var tmdb = new Passthrough();
        Assert.IsType<ContentResult>(await tmdb.Get("search/movie", query));
        Assert.Equal(sent, Assert.Single(tmdb.Upstream).Query);
    }

    [Theory]
    [InlineData("fa-IR")][InlineData("th-TH")]
    public async Task PersonDatesStayGregorianUnderNonGregorianCulture(string culture)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TMDB_API_KEY = "key";
        using var transport = new IntegrationTransport((request, _) => request.RequestUri!.AbsolutePath == "/3/person/7"
            ? Task.FromResult(IntegrationTransport.Response("{\"birthday\":\"1950-06-15\",\"deathday\":\"2020-03-01\",\"place_of_birth\":\"Here\"}"))
            : throw new InvalidOperationException("Unexpected URL " + request.RequestUri));
        using var cache = new TmdbResponseCache(transport, TimeProvider.System);
        // TMDB supplies one person's dates as text; Jellyfin stores the other's as a DateTime.
        var fromTmdb = new Person { Id = Guid.NewGuid(), Name = "From TMDB", ProviderIds = new() { ["Tmdb"] = "7" } };
        var fromJellyfin = new Person { Id = Guid.NewGuid(), Name = "From Jellyfin", PremiereDate = new DateTime(1980, 2, 29, 0, 0, 0, DateTimeKind.Utc) };
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemById(fromTmdb.Id)).Returns(fromTmdb);
        library.Setup(l => l.GetItemById(fromJellyfin.Id)).Returns(fromJellyfin);
        var controller = (JeSeerrController)ApiAssetTests.Controller(typeof(JeSeerrController), f.Core, library.Object, cache);
        // person/{id} answers only for an item its caller may see; an administrator may see any.
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Role, "Administrator")], "test"));
        JsonElement tmdb, jellyfin;
        var old = CultureInfo.CurrentCulture;
        try
        {
            // fa-IR reads ISO years as Persian and th-TH formats them as Thai Buddhist years.
            CultureInfo.CurrentCulture = CultureInfo.GetCultureInfo(culture);
            tmdb = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await controller.GetPersonInfo(fromTmdb.Id)).Value);
            jellyfin = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await controller.GetPersonInfo(fromJellyfin.Id)).Value);
        }
        finally { CultureInfo.CurrentCulture = old; }
        Assert.Equal("1950-06-15", tmdb.GetProperty("birthDate").GetString());
        Assert.Equal("2020-03-01", tmdb.GetProperty("deathDate").GetString());
        Assert.True(tmdb.GetProperty("isDeceased").GetBoolean());
        Assert.Equal(69, tmdb.GetProperty("ageAtDeath").GetInt32());
        Assert.Equal("1980-02-29", jellyfin.GetProperty("birthDate").GetString());
        Assert.False(jellyfin.GetProperty("isDeceased").GetBoolean());
    }
}
