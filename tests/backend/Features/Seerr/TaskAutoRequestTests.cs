using System.Globalization;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Model.Configuration;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using Moq;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;

namespace JE.Tests.Features.Seerr;

[Collection("Plugin singleton")]
public class TaskAutoRequestTests
{
    [Theory]
    [InlineData(2, false, false, 0)]
    [InlineData(3, false, false, 0)]
    [InlineData(5, false, false, 0)]
    [InlineData(1, true, false, 0)]
    [InlineData(1, false, false, 1)]
    [InlineData(1, false, true, 2)]
    public async Task MovieCollectionDecisionsDeduplicateSuccessAndRetryFailure(int status, bool futureRelease, bool failFirst, int expectedPosts)
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        config.AutoMovieRequestEnabled = true;
        config.JellyseerrEnabled = true;
        config.TMDB_API_KEY = "test-tmdb";
        config.JellyseerrUrls = "http://seerr.test";
        config.JellyseerrApiKey = "test-seerr";
        config.AutoMovieRequestCheckReleaseDate = true;
        config.AutoMovieRequestQualityMode = "custom";
        config.AutoMovieRequestCustomServerId = 0;
        config.AutoMovieRequestCustomProfileId = 7;
        config.AutoMovieRequestCustomRootFolder = "/movies";
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(user.Id)).Returns(user);
        var movie = new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "123" } };
        var posts = new List<(string? Identity, string Body)>();
        var lookups = 0;
        using var transport = new IntegrationTransport(async (request, ct) =>
        {
            switch (request.RequestUri!.AbsolutePath)
            {
                case "/3/movie/123": return IntegrationTransport.Response("{\"belongs_to_collection\":{\"id\":9,\"name\":\"Saga\"}}");
                case "/api/v1/collection/9": return IntegrationTransport.Response(JsonSerializer.Serialize(new { parts = new[] { new { id = 123, title = "First", releaseDate = "2000-01-01", mediaInfo = new { status = 5 } }, new { id = 124, title = "Second", releaseDate = futureRelease ? "2999-01-01" : "2001-01-01", mediaInfo = new { status } } } }));
                case "/api/v1/service/radarr": return IntegrationTransport.Response("[{\"id\":0,\"name\":\"Radarr\",\"is4k\":false,\"isDefault\":true}]");
                case "/api/v1/user":
                    lookups++;
                    return IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] { new { id = 22, jellyfinUserId = user.Id.ToString("N").ToUpperInvariant() } } }));
                case "/api/v1/request":
                    posts.Add((request.Headers.GetValues("X-Api-User").Single(), await request.Content!.ReadAsStringAsync(ct)));
                    return IntegrationTransport.Response("{\"id\":1}", failFirst && posts.Count == 1 ? 500 : 201);
                default: throw new InvalidOperationException("Unexpected URL " + request.RequestUri);
            }
        });
        var service = new AutoMovieRequestService(transport, f.Core.Logger, users.Object, Parental(transport, users.Object, f.Core.Logger));
        await service.CheckMovieForCollectionRequestAsync(movie, user.Id);
        await service.CheckMovieForCollectionRequestAsync(movie, user.Id);
        Assert.Equal(expectedPosts, posts.Count);
        Assert.Equal(expectedPosts > 0 ? 1 : 0, lookups);
        foreach (var post in posts)
        {
            Assert.Equal("22", post.Identity);
            using var payload = JsonDocument.Parse(post.Body);
            Assert.Equal("movie", payload.RootElement.GetProperty("mediaType").GetString());
            Assert.Equal(124, payload.RootElement.GetProperty("mediaId").GetInt32());
            Assert.Equal(0, payload.RootElement.GetProperty("serverId").GetInt32());
            Assert.Equal(7, payload.RootElement.GetProperty("profileId").GetInt32());
            Assert.Equal("/movies", payload.RootElement.GetProperty("rootFolder").GetString());
            Assert.False(payload.RootElement.TryGetProperty("is4k", out _));
        }
        if (expectedPosts == 1)
        {
            service.ClearRequestCache();
            await service.CheckMovieForCollectionRequestAsync(movie, user.Id);
            Assert.Equal(2, posts.Count);
            Assert.Equal(1, lookups);
        }
    }

    [Theory]
    [InlineData("fa-IR", true)][InlineData("fa-IR", false)]
    [InlineData("th-TH", true)][InlineData("th-TH", false)]
    public async Task MovieCollectionReleaseDateIsReadAsGregorianUnderNonGregorianCulture(string culture, bool released)
    {
        // A year either side of today: read as a Persian year a past date lands centuries ahead,
        // and read as a Thai Buddhist year a future date lands centuries ago.
        var releaseDate = DateTime.UtcNow.AddYears(released ? -1 : 1).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        Assert.Equal(released ? 1 : 0, await NextCollectionMovieRequests(releaseDate, CultureInfo.GetCultureInfo(culture)));
    }

    [Fact]
    public async Task MovieCollectionReleasedTodayInServerTimeIsRequested()
    {
        // A date-only release day starts at the server's local midnight. A UTC cutoff would treat this
        // title as unreleased when the test runs ahead of UTC in the hours after local midnight.
        var today = DateTime.Now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        Assert.Equal(1, await NextCollectionMovieRequests(today, CultureInfo.CurrentCulture));
    }

    [Theory]
    [InlineData("R", 0)]
    [InlineData("PG", 1)]
    public async Task NextCollectionMovieIsRequestedOnlyWithinTheWatchersParentalLimit(string certification, int expectedPosts)
    {
        // A watcher limited to PG-13 starts the first film; the sequel's own rating decides, as for a manual request.
        Assert.Equal(expectedPosts, await NextCollectionMovieRequests("2001-01-01", CultureInfo.InvariantCulture, certification));
    }

    /// <summary>The shared parental filter over the test's transport; US certifications score as in Jellyfin.</summary>
    private static SeerrParentalFilter Parental(IntegrationTransport transport, IUserManager users, Jellyfin.Plugin.JellyfinEnhanced.Logger logger)
    {
        var localization = new Mock<ILocalizationManager>();
        localization.Setup(l => l.GetRatingScore(It.IsAny<string>(), It.IsAny<string?>())).Returns((string rating, string? _) => rating switch
        {
            "PG" or "TV-PG" => new ParentalRatingScore(10, null),
            "PG-13" or "TV-14" => new ParentalRatingScore(13, null),
            "R" or "TV-MA" => new ParentalRatingScore(17, null),
            _ => null,
        });
        var server = new Mock<IServerConfigurationManager>();
        server.Setup(s => s.Configuration).Returns(new ServerConfiguration { MetadataCountryCode = "US" });
        return new SeerrParentalFilter(transport, users, localization.Object, server.Object, logger);
    }

    // Runs the collection check for an available first movie whose sequel has the given release date,
    // under the given culture, and returns how many requests reached Seerr. With a certification, the
    // watcher has a PG-13 limit and that is the sequel's US rating.
    private static async Task<int> NextCollectionMovieRequests(string releaseDate, CultureInfo culture, string? certification = null)
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        config.AutoMovieRequestEnabled = true;
        config.JellyseerrEnabled = true;
        config.TMDB_API_KEY = "test-tmdb";
        config.JellyseerrUrls = "http://seerr.test";
        config.JellyseerrApiKey = "test-seerr";
        config.AutoMovieRequestCheckReleaseDate = true;
        config.AutoMovieRequestQualityMode = "custom";
        config.AutoMovieRequestCustomServerId = 0;
        config.AutoMovieRequestCustomProfileId = 7;
        config.AutoMovieRequestCustomRootFolder = "/movies";
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid(), MaxParentalRatingScore = certification == null ? null : 13 };
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(user.Id)).Returns(user);
        var movie = new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "123" } };
        var posts = 0;
        using var transport = new IntegrationTransport((request, _) =>
        {
            switch (request.RequestUri!.AbsolutePath)
            {
                case "/3/movie/123": return Task.FromResult(IntegrationTransport.Response("{\"belongs_to_collection\":{\"id\":9,\"name\":\"Saga\"}}"));
                case "/3/movie/124" when certification != null:
                    return Task.FromResult(IntegrationTransport.Response(JsonSerializer.Serialize(new { id = 124, adult = false, release_dates = new { results = new[] { new { iso_3166_1 = "US", release_dates = new[] { new { certification, type = 3 } } } } } })));
                case "/api/v1/collection/9": return Task.FromResult(IntegrationTransport.Response(JsonSerializer.Serialize(new { parts = new[] { new { id = 123, title = "First", releaseDate = "2000-01-01", mediaInfo = new { status = 5 } }, new { id = 124, title = "Second", releaseDate, mediaInfo = new { status = 1 } } } })));
                case "/api/v1/service/radarr": return Task.FromResult(IntegrationTransport.Response("[{\"id\":0,\"name\":\"Radarr\",\"is4k\":false,\"isDefault\":true}]"));
                case "/api/v1/user": return Task.FromResult(IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] { new { id = 22, jellyfinUserId = user.Id.ToString("N") } } })));
                case "/api/v1/request":
                    Interlocked.Increment(ref posts);
                    return Task.FromResult(IntegrationTransport.Response("{\"id\":1}", 201));
                default: throw new InvalidOperationException("Unexpected URL " + request.RequestUri);
            }
        });
        var old = CultureInfo.CurrentCulture;
        try
        {
            CultureInfo.CurrentCulture = culture;
            await new AutoMovieRequestService(transport, f.Core.Logger, users.Object, Parental(transport, users.Object, f.Core.Logger)).CheckMovieForCollectionRequestAsync(movie, user.Id);
        }
        finally { CultureInfo.CurrentCulture = old; }
        return posts;
    }

    // Seerr's /service/radarr list for the quality-mode tests: server 0 is the default non-4K server,
    // server 1 is a 4K server.
    private const string RadarrServers = "[{\"id\":0,\"name\":\"Radarr\",\"is4k\":false,\"isDefault\":true},{\"id\":1,\"name\":\"Radarr 4K\",\"is4k\":true,\"isDefault\":true}]";

    [Theory]
    // 4K server: the request carries is4k with the chosen server, profile and root folder.
    [InlineData("custom", 1, "ok", "{\"mediaType\":\"movie\",\"mediaId\":124,\"serverId\":1,\"profileId\":7,\"rootFolder\":\"/movies\",\"is4k\":true}", 1)]
    // Non-4K server, unknown id: the body is the one sent before is4k was resolved.
    [InlineData("custom", 0, "ok", "{\"mediaType\":\"movie\",\"mediaId\":124,\"serverId\":0,\"profileId\":7,\"rootFolder\":\"/movies\"}", 1)]
    [InlineData("custom", 5, "ok", "{\"mediaType\":\"movie\",\"mediaId\":124,\"serverId\":5,\"profileId\":7,\"rootFolder\":\"/movies\"}", 2)] // looked for again: it may be new
    // Failed or unreadable lookup: nobody knows whether it is a 4K server, so nothing is requested yet.
    [InlineData("custom", 1, "error", null, 2)]
    [InlineData("custom", 1, "throw", null, 2)]
    [InlineData("custom", 1, "html", null, 2)]
    // Custom mode without a server, and the other modes, never read the server list.
    [InlineData("custom", -1, "ok", "{\"mediaType\":\"movie\",\"mediaId\":124,\"profileId\":7,\"rootFolder\":\"/movies\"}", 0)]
    [InlineData("default", 1, "ok", "{\"mediaType\":\"movie\",\"mediaId\":124}", 0)]
    [InlineData("original", 1, "ok", "{\"mediaType\":\"movie\",\"mediaId\":124,\"serverId\":3,\"profileId\":4,\"rootFolder\":\"/hd\"}", 0)]
    public async Task QualityModeRequestBodyRoutesCustom4kServerAsA4kRequest(string mode, int serverId, string lookup, string? expectedBody, int expectedListReads)
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        config.AutoMovieRequestEnabled = true;
        config.JellyseerrEnabled = true;
        config.TMDB_API_KEY = "test-tmdb";
        config.JellyseerrUrls = "http://seerr.test";
        config.JellyseerrApiKey = "test-seerr";
        config.AutoMovieRequestCheckReleaseDate = false;
        config.AutoMovieRequestQualityMode = mode;
        config.AutoMovieRequestCustomServerId = serverId;
        config.AutoMovieRequestCustomProfileId = 7;
        config.AutoMovieRequestCustomRootFolder = "/movies";
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(user.Id)).Returns(user);
        var movie = new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "123" } };
        var bodies = new List<string>();
        var listReads = 0;
        using var transport = new IntegrationTransport(async (request, ct) =>
        {
            switch (request.RequestUri!.AbsolutePath)
            {
                case "/3/movie/123": return IntegrationTransport.Response("{\"belongs_to_collection\":{\"id\":9,\"name\":\"Saga\"}}");
                case "/api/v1/collection/9": return IntegrationTransport.Response(JsonSerializer.Serialize(new { parts = new[] { new { id = 123, title = "First", releaseDate = "2000-01-01", mediaInfo = new { status = 5 } }, new { id = 124, title = "Second", releaseDate = "2001-01-01", mediaInfo = new { status = 1 } } } }));
                // The watched movie's own request, read by "original" mode.
                case "/api/v1/movie/123": return IntegrationTransport.Response("{\"id\":123,\"mediaInfo\":{\"requests\":[{\"serverId\":3,\"profileId\":4,\"rootFolder\":\"/hd\",\"is4k\":false}]}}");
                case "/api/v1/service/radarr":
                    listReads++;
                    return lookup switch
                    {
                        "ok" => IntegrationTransport.Response(RadarrServers),
                        "error" => IntegrationTransport.Response("{}", 500),
                        "html" => IntegrationTransport.Response("<html></html>", 200, "text/html"),
                        _ => throw new HttpRequestException("connection refused"),
                    };
                case "/api/v1/user": return IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] { new { id = 22, jellyfinUserId = user.Id.ToString("N") } } }));
                case "/api/v1/request":
                    bodies.Add(await request.Content!.ReadAsStringAsync(ct));
                    return IntegrationTransport.Response("{\"id\":1}", 201);
                default: throw new InvalidOperationException("Unexpected URL " + request.RequestUri);
            }
        });
        var service = new AutoMovieRequestService(transport, f.Core.Logger, users.Object, Parental(transport, users.Object, f.Core.Logger));
        await service.CheckMovieForCollectionRequestAsync(movie, user.Id);
        // A second request within the cache window reuses a server list it read successfully.
        service.ClearRequestCache();
        await service.CheckMovieForCollectionRequestAsync(movie, user.Id);
        Assert.Equal(expectedBody == null ? [] : [expectedBody, expectedBody], bodies);
        Assert.Equal(expectedListReads, listReads);
    }

    [Fact]
    public async Task OriginalMode4kRequestStillFollowsFallbackSetting()
    {
        // "original" copies is4k from the watched movie's request, and AutoMovieRequestFallbackOn4k
        // still turns that into a default request; neither path reads the Radarr server list.
        // Seerr's plain 4K button names neither a server nor a profile.
        // A declined request (status 3) stays in Seerr's list; it is not the quality of the film.
        const string Uhd = "\"serverId\":1,\"profileId\":9,\"rootFolder\":\"/uhd\",\"is4k\":true";
        const string PlainUhd = "\"serverId\":null,\"profileId\":null,\"is4k\":true";
        const string Plain = "\"serverId\":null,\"profileId\":null,\"is4k\":false";
        foreach (var (requests, copied) in new[]
        {
            ($"{{{Uhd}}}", "," + Uhd),
            ($"{{{PlainUhd}}}", ",\"is4k\":true"),
            ($"{{\"status\":5,{PlainUhd}}}", ",\"is4k\":true"),
            ($"{{\"status\":3,{PlainUhd}}}", ""),
            ($"{{\"status\":3,{Uhd}}}", ""),
            ($"{{\"status\":3,{PlainUhd}}},{{\"status\":5,{Plain}}}", ""),
            ($"{{\"status\":3,{Plain}}},{{\"status\":2,{PlainUhd}}}", ",\"is4k\":true"),
        })
        foreach (var fallback in new[] { true, false })
        {
            using var f = new ApiPluginFixture();
            var config = f.Plugin.Configuration;
            config.AutoMovieRequestEnabled = true;
            config.JellyseerrEnabled = true;
            config.TMDB_API_KEY = "test-tmdb";
            config.JellyseerrUrls = "http://seerr.test";
            config.JellyseerrApiKey = "test-seerr";
            config.AutoMovieRequestCheckReleaseDate = false;
            config.AutoMovieRequestQualityMode = "original";
            config.AutoMovieRequestFallbackOn4k = fallback;
            var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
            var users = new Mock<IUserManager>();
            users.Setup(u => u.GetUserById(user.Id)).Returns(user);
            var movie = new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "123" } };
            string? body = null;
            using var transport = new IntegrationTransport(async (request, ct) =>
            {
                switch (request.RequestUri!.AbsolutePath)
                {
                    case "/3/movie/123": return IntegrationTransport.Response("{\"belongs_to_collection\":{\"id\":9,\"name\":\"Saga\"}}");
                    case "/api/v1/collection/9": return IntegrationTransport.Response(JsonSerializer.Serialize(new { parts = new[] { new { id = 123, title = "First", releaseDate = "2000-01-01", mediaInfo = new { status = 5 } }, new { id = 124, title = "Second", releaseDate = "2001-01-01", mediaInfo = new { status = 1 } } } }));
                    case "/api/v1/movie/123": return IntegrationTransport.Response($"{{\"id\":123,\"mediaInfo\":{{\"requests\":[{requests}]}}}}");
                    case "/api/v1/user": return IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] { new { id = 22, jellyfinUserId = user.Id.ToString("N") } } }));
                    case "/api/v1/request":
                        body = await request.Content!.ReadAsStringAsync(ct);
                        return IntegrationTransport.Response("{\"id\":1}", 201);
                    default: throw new InvalidOperationException("Unexpected URL " + request.RequestUri);
                }
            });
            await new AutoMovieRequestService(transport, f.Core.Logger, users.Object, Parental(transport, users.Object, f.Core.Logger)).CheckMovieForCollectionRequestAsync(movie, user.Id);
            Assert.Equal((requests, "{\"mediaType\":\"movie\",\"mediaId\":124" + (fallback ? "" : copied) + "}"), (requests, body));
        }
    }

    private const string Custom4kBody = "{\"mediaType\":\"movie\",\"mediaId\":124,\"serverId\":1,\"profileId\":7,\"rootFolder\":\"/movies\",\"is4k\":true}";
    private const string Original4kBody = "{\"mediaType\":\"movie\",\"mediaId\":124,\"serverId\":1,\"profileId\":9,\"rootFolder\":\"/uhd\",\"is4k\":true}";
    private const string DefaultBody = "{\"mediaType\":\"movie\",\"mediaId\":124}";

    [Theory]
    // A 4K request is blocked by a pending, processing or available 4K copy (status4k), like status blocks
    // today; once the 4K copy is gone the next check sends the expected body.
    [InlineData("custom", 1, 2, false, true, Custom4kBody)]
    [InlineData("custom", 1, 3, false, true, Custom4kBody)]
    [InlineData("custom", 1, 5, false, true, Custom4kBody)]
    [InlineData("original", -1, 2, false, true, Original4kBody)]
    [InlineData("original", -1, 5, false, true, Original4kBody)]
    // Other 4K states still request.
    [InlineData("custom", 1, 1, false, false, Custom4kBody)]
    [InlineData("custom", 1, 4, false, false, Custom4kBody)]
    // A non-4K request ignores status4k by default.
    [InlineData("custom", 0, 2, false, false, "{\"mediaType\":\"movie\",\"mediaId\":124,\"serverId\":0,\"profileId\":7,\"rootFolder\":\"/movies\"}")]
    [InlineData("custom", 0, 5, false, false, "{\"mediaType\":\"movie\",\"mediaId\":124,\"serverId\":0,\"profileId\":7,\"rootFolder\":\"/movies\"}")]
    [InlineData("default", -1, 2, false, false, DefaultBody)]
    [InlineData("default", -1, 5, false, false, DefaultBody)]
    // The 4K fallback turns an original 4K request into a default one, so status4k doesn't block it.
    [InlineData("original", -1, 2, true, false, DefaultBody)]
    // "Skip movies already in 4K": the same three states block a request in every mode.
    [InlineData("default", -1, 2, false, true, DefaultBody, true)]
    [InlineData("default", -1, 3, false, true, DefaultBody, true)]
    [InlineData("default", -1, 5, false, true, DefaultBody, true)]
    [InlineData("custom", 0, 5, false, true, "{\"mediaType\":\"movie\",\"mediaId\":124,\"serverId\":0,\"profileId\":7,\"rootFolder\":\"/movies\"}", true)]
    [InlineData("custom", 1, 5, false, true, Custom4kBody, true)]
    [InlineData("original", -1, 5, true, true, DefaultBody, true)]
    // Any other state is no copy in 4K, and neither is none at all: Seerr has not said that there is one.
    [InlineData("default", -1, 1, false, false, DefaultBody, true)]
    [InlineData("default", -1, 4, false, false, DefaultBody, true)]
    [InlineData("default", -1, null, false, false, DefaultBody, true)]
    public async Task FourKRequestHonoursCollectionStatus4k(string mode, int serverId, int? status4k, bool fallback, bool blocked, string expectedBody, bool skipIf4k = false)
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        config.AutoMovieRequestEnabled = true;
        config.JellyseerrEnabled = true;
        config.TMDB_API_KEY = "test-tmdb";
        config.JellyseerrUrls = "http://seerr.test";
        config.JellyseerrApiKey = "test-seerr";
        config.AutoMovieRequestCheckReleaseDate = false;
        config.AutoMovieRequestQualityMode = mode;
        config.AutoMovieRequestFallbackOn4k = fallback;
        config.AutoMovieRequestCustomServerId = serverId;
        config.AutoMovieRequestCustomProfileId = 7;
        config.AutoMovieRequestCustomRootFolder = "/movies";
        if (skipIf4k) Save(f, "skip what is there in 4K");
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(user.Id)).Returns(user);
        var movie = new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "123" } };
        var nextStatus4k = status4k;
        var bodies = new List<string>();
        using var transport = new IntegrationTransport(async (request, ct) =>
        {
            switch (request.RequestUri!.AbsolutePath)
            {
                case "/3/movie/123": return IntegrationTransport.Response("{\"belongs_to_collection\":{\"id\":9,\"name\":\"Saga\"}}");
                case "/api/v1/collection/9": return IntegrationTransport.Response(JsonSerializer.Serialize(new { parts = new object[] { new { id = 123, title = "First", releaseDate = "2000-01-01", mediaInfo = new { status = 5 } }, new { id = 124, title = "Second", releaseDate = "2001-01-01", mediaInfo = new { status = 1, status4k = nextStatus4k } } } }));
                // The watched movie's own 4K request, read by "original" mode.
                case "/api/v1/movie/123": return IntegrationTransport.Response("{\"id\":123,\"mediaInfo\":{\"requests\":[{\"serverId\":1,\"profileId\":9,\"rootFolder\":\"/uhd\",\"is4k\":true}]}}");
                case "/api/v1/service/radarr": return IntegrationTransport.Response(RadarrServers);
                case "/api/v1/user": return IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] { new { id = 22, jellyfinUserId = user.Id.ToString("N") } } }));
                case "/api/v1/request":
                    bodies.Add(await request.Content!.ReadAsStringAsync(ct));
                    return IntegrationTransport.Response("{\"id\":1}", 201);
                default: throw new InvalidOperationException("Unexpected URL " + request.RequestUri);
            }
        });
        var service = new AutoMovieRequestService(transport, f.Core.Logger, users.Object, Parental(transport, users.Object, f.Core.Logger));
        await service.CheckMovieForCollectionRequestAsync(movie, user.Id);
        if (blocked)
        {
            Assert.Empty(bodies);
            // A blocked request leaves no per-user cache entry, so once the 4K copy or request is gone the next check
            // requests. (AutoMovieRequestMonitor checks one viewer and film once an hour.)
            nextStatus4k = null;
            await service.CheckMovieForCollectionRequestAsync(movie, user.Id);
        }
        Assert.Equal(new[] { expectedBody }, bodies);
    }

    // Seerr says "deleted" (7) of a film until its new file is in the library, also while Radarr downloads that.
    [Theory]
    [InlineData("status", "downloadStatus", "default", false)]
    [InlineData("status", "downloadStatus", "default", true)]
    [InlineData("status4k", "downloadStatus4k", "custom", false)]
    [InlineData("status4k", "downloadStatus4k", "custom", true)]
    public async Task ADeletedMovieIsRequestedAgainUnlessItIsDownloadingAlready(string status, string downloads, string mode, bool downloading)
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        config.AutoMovieRequestEnabled = config.JellyseerrEnabled = true;
        (config.TMDB_API_KEY, config.JellyseerrUrls, config.JellyseerrApiKey) = ("test-tmdb", "http://seerr.test", "test-seerr");
        (config.AutoMovieRequestQualityMode, config.AutoMovieRequestCustomServerId, config.AutoMovieRequestCustomProfileId, config.AutoMovieRequestCustomRootFolder) = (mode, 1, 7, "/movies");
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(user.Id)).Returns(user);
        var requests = 0;
        var next = new Dictionary<string, object> { ["status"] = 1, ["status4k"] = 1, ["downloadStatus"] = Array.Empty<object>(), ["downloadStatus4k"] = Array.Empty<object>() };
        next[status] = 7;
        if (downloading) next[downloads] = new[] { new { title = "Release", status = "downloading", size = 100, sizeLeft = 40 } };
        using var transport = new IntegrationTransport((request, _) => Task.FromResult(request.RequestUri!.AbsolutePath switch
        {
            "/3/movie/123" => IntegrationTransport.Response("{\"belongs_to_collection\":{\"id\":9,\"name\":\"Saga\"}}"),
            "/api/v1/collection/9" => IntegrationTransport.Response(JsonSerializer.Serialize(new { parts = new object[] { new { id = 123, title = "First" }, new { id = 124, title = "Second", mediaInfo = next } } })),
            "/api/v1/service/radarr" => IntegrationTransport.Response(RadarrServers),
            "/api/v1/user" => IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] { new { id = 22, jellyfinUserId = user.Id.ToString("N") } } })),
            "/api/v1/request" => IntegrationTransport.Response("{\"id\":1}", 200 + (++requests)),
            _ => throw new InvalidOperationException("Unexpected URL " + request.RequestUri),
        }));
        await new AutoMovieRequestService(transport, f.Core.Logger, users.Object, Parental(transport, users.Object, f.Core.Logger))
            .CheckMovieForCollectionRequestAsync(new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "123" } }, user.Id);
        Assert.Equal(downloading ? 0 : 1, requests);
    }

    [Fact]
    public async Task RadarrServerListCacheFollowsApiKeyAndKeepsSeerrDetailsOutOfTheLog()
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        config.AutoMovieRequestEnabled = true;
        config.JellyseerrEnabled = true;
        config.TMDB_API_KEY = "test-tmdb";
        config.JellyseerrUrls = "http://seerr-admin:url-secret@seerr.test";
        config.JellyseerrApiKey = "seerr-key-one";
        config.AutoMovieRequestCheckReleaseDate = false;
        config.AutoMovieRequestQualityMode = "custom";
        config.AutoMovieRequestCustomServerId = 1;
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(user.Id)).Returns(user);
        var movie = new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "123" } };
        var listKeys = new List<string>();
        var lookup = "ok";
        var bodies = new List<string>();
        using var transport = new IntegrationTransport(async (request, ct) =>
        {
            switch (request.RequestUri!.AbsolutePath)
            {
                case "/3/movie/123": return IntegrationTransport.Response("{\"belongs_to_collection\":{\"id\":9,\"name\":\"Saga\"}}");
                case "/api/v1/collection/9": return IntegrationTransport.Response(JsonSerializer.Serialize(new { parts = new[] { new { id = 123, title = "First", releaseDate = "2000-01-01", mediaInfo = new { status = 5 } }, new { id = 124, title = "Second", releaseDate = "2001-01-01", mediaInfo = new { status = 1 } } } }));
                case "/api/v1/service/radarr":
                    listKeys.Add(request.Headers.GetValues("X-Api-Key").Single());
                    return lookup switch
                    {
                        "ok" => IntegrationTransport.Response(RadarrServers),
                        "unexpected" => IntegrationTransport.Response("{}"),
                        // The real .NET form: the host and port without a scheme.
                        _ => throw new HttpRequestException(HttpRequestError.ConnectionError, "Connection refused (seerr.test:80)"),
                    };
                case "/api/v1/user": return IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] { new { id = 22, jellyfinUserId = user.Id.ToString("N") } } }));
                case "/api/v1/request":
                    bodies.Add(await request.Content!.ReadAsStringAsync(ct));
                    return IntegrationTransport.Response("{\"id\":1}", 201);
                default: throw new InvalidOperationException("Unexpected URL " + request.RequestUri);
            }
        });
        var service = new AutoMovieRequestService(transport, f.Core.Logger, users.Object, Parental(transport, users.Object, f.Core.Logger));
        async Task Play()
        {
            service.ClearRequestCache();
            await service.CheckMovieForCollectionRequestAsync(movie, user.Id);
        }

        await Play();
        await Play();
        Assert.Equal(new[] { "seerr-key-one" }, listKeys);
        // A new key behind the same URL reads the list again instead of reusing the old key's entry.
        config.JellyseerrApiKey = "seerr-key-two";
        await Play();
        Assert.Equal(new[] { "seerr-key-one", "seerr-key-two" }, listKeys);
        // Failed reads are not cached and log neither the Seerr URL nor the key.
        config.JellyseerrApiKey = "seerr-key-three";
        lookup = "throw";
        await Play();
        lookup = "unexpected";
        await Play();
        Assert.Equal(new[] { "seerr-key-one", "seerr-key-two", "seerr-key-three", "seerr-key-three" }, listKeys);
        Assert.Equal(3, bodies.Count); // (Nothing is requested on a server nobody told about.)
        var log = string.Concat(Directory.GetFiles(f.Core.Root, "JellyfinEnhanced_*.log").Select(File.ReadAllText));
        Assert.Contains("Error reading Radarr server list from Seerr URL #1: HttpRequestException error=ConnectionError", log, StringComparison.Ordinal);
        Assert.DoesNotContain("Connection refused", log, StringComparison.Ordinal);
        Assert.Contains("Unexpected Radarr server list from Seerr URL #1", log, StringComparison.Ordinal);
        Assert.DoesNotContain("seerr.test", log, StringComparison.Ordinal);
        Assert.DoesNotContain("url-secret", log, StringComparison.Ordinal);
        Assert.DoesNotContain("seerr-key-", log, StringComparison.Ordinal);
    }

    private const string Former = "http://seerr.test";
    private const string FormerKey = "test-seerr";
    private const string Another = "http://another.test";
    private const string AnotherKey = "another-seerr";
    private const string ChosenBody = "{\"mediaType\":\"movie\",\"mediaId\":124,\"serverId\":1,\"profileId\":7,\"rootFolder\":\"/uhd\",\"is4k\":true}";

    /// <summary>
    /// Saves settings as the settings page does. "choose": a server, a quality and a folder. "choose in X" says like the page
    /// which Seerr it read them from. "older" is a choice stored by a release that did not note the Seerr. Every Seerr makes
    /// its own API key.
    /// </summary>
    private static void Save(ApiPluginFixture f, string step)
    {
        var chosen = new Dictionary<string, object>
        {
            ["AutoMovieRequestQualityMode"] = "custom", ["AutoMovieRequestCustomServerId"] = 1, ["AutoMovieRequestCustomProfileId"] = 7, ["AutoMovieRequestCustomRootFolder"] = "/uhd",
        };
        static Dictionary<string, object> Seerr(string address, string key) => new() { ["JellyseerrUrls"] = address, ["JellyseerrApiKey"] = key };
        static string NotedFor(string address, string key)
        {
            var config = new PluginConfiguration { JellyseerrUrls = address, JellyseerrApiKey = key, AutoMovieRequestCustomServerId = 1 };
            new AutoMovieChoice(config).Keep(config);
            return config.AutoMovieRequestCustomSeerr;
        }

        Dictionary<string, object> changes;
        switch (step)
        {
            case "older":
                var config = f.Plugin.Configuration;
                (config.AutoMovieRequestQualityMode, config.AutoMovieRequestCustomServerId, config.AutoMovieRequestCustomProfileId, config.AutoMovieRequestCustomRootFolder) = ("custom", 1, 7, "/uhd");
                return;
            case "all of it":
                // Jellyfin's own route, by which other tools and backups store the settings: whole, and without what they do not know.
                var whole = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(JsonSerializer.Serialize(f.Plugin.Configuration))!;
                whole.Remove("AutoMovieRequestCustomSeerr");
                foreach (var (name, value) in Seerr(Another, AnotherKey)) whole[name] = JsonSerializer.SerializeToElement(value);
                f.Plugin.UpdateConfiguration(JsonSerializer.Deserialize<PluginConfiguration>(JsonSerializer.Serialize(whole))!);
                return;
            case "choose": changes = chosen; break;
            case "choose in another": changes = new(chosen) { ["AutoMovieRequestCustomSeerr"] = NotedFor(Another, AnotherKey) }; break;
            case "choose in former": changes = new(chosen) { ["AutoMovieRequestCustomProfileId"] = 8, ["AutoMovieRequestCustomSeerr"] = NotedFor(Former, FormerKey) }; break;
            case "clear": changes = new() { ["AutoMovieRequestCustomServerId"] = -1, ["AutoMovieRequestCustomProfileId"] = 0, ["AutoMovieRequestCustomRootFolder"] = "" }; break;
            case "another": changes = Seerr(Another, AnotherKey); break;
            case "another key": changes = new() { ["JellyseerrApiKey"] = AnotherKey }; break;
            case "another address": changes = new() { ["JellyseerrUrls"] = Another }; break;
            case "former": changes = Seerr(Former, FormerKey); break;
            case "skip what is there in 4K": changes = new() { ["AutoMovieRequestSkipIf4k"] = true }; break;
            case "both at once": changes = new(chosen.Concat(Seerr(Another, AnotherKey))); break;
            default: throw new ArgumentOutOfRangeException(nameof(step), step, null);
        }

        var saved = PluginConfigurationPatch.ApplyPageSettings(f.Plugin, changes.ToDictionary(change => change.Key, change => JsonSerializer.SerializeToElement(change.Value)), null);
        Assert.Null(saved.Error);
    }

    // Plays the first film of a collection; returns the address and the body of each request for the second.
    private static async Task<List<(string Seerr, string Body)>> PlayFirstFilm(ApiPluginFixture f, int times, Action? whileTheServersAreRead = null)
    {
        var config = f.Plugin.Configuration;
        (config.AutoMovieRequestEnabled, config.JellyseerrEnabled, config.AutoMovieRequestCheckReleaseDate, config.TMDB_API_KEY) = (true, true, false, "test-tmdb");
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(user.Id)).Returns(user);
        var sent = new List<(string, string)>();
        using var transport = new IntegrationTransport(async (request, ct) =>
        {
            switch (request.RequestUri!.AbsolutePath)
            {
                case "/3/movie/123": return IntegrationTransport.Response("{\"belongs_to_collection\":{\"id\":9,\"name\":\"Saga\"}}");
                case "/api/v1/collection/9": return IntegrationTransport.Response(JsonSerializer.Serialize(new { parts = new[] { new { id = 123, title = "First", releaseDate = "2000-01-01", mediaInfo = new { status = 5 } }, new { id = 124, title = "Second", releaseDate = "2001-01-01", mediaInfo = new { status = 1 } } } }));
                case "/api/v1/service/radarr":
                    whileTheServersAreRead?.Invoke();
                    return IntegrationTransport.Response(RadarrServers);
                case "/api/v1/user": return IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] { new { id = 22, jellyfinUserId = user.Id.ToString("N") } } }));
                case "/api/v1/request":
                    sent.Add((request.RequestUri.GetLeftPart(UriPartial.Authority), await request.Content!.ReadAsStringAsync(ct)));
                    return IntegrationTransport.Response("{\"id\":1}", 201);
                default: throw new InvalidOperationException("Unexpected URL " + request.RequestUri);
            }
        });
        var service = new AutoMovieRequestService(transport, f.Core.Logger, users.Object, Parental(transport, users.Object, f.Core.Logger));
        for (var i = 0; i < times; i++)
        {
            service.ClearRequestCache();
            await service.CheckMovieForCollectionRequestAsync(new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "123" } }, user.Id);
        }

        return sent;
    }

    [Theory]
    // Another Seerr, or the same one with a new key, also with the settings of a release that did not note which one they were of.
    [InlineData("choose, another", DefaultBody)]
    [InlineData("choose, another key", DefaultBody)]
    [InlineData("older, another", DefaultBody)]
    [InlineData("choose, all of it", DefaultBody)]
    // The settings page was open in a second tab and still had the lists of the former one.
    [InlineData("another, choose in former", DefaultBody)]
    // Cleared in the former one, and undone in the new one.
    [InlineData("choose, clear, another, choose", DefaultBody)]
    // Chosen again in the new one, although the numbers are the same there.
    [InlineData("choose, another, choose in another", ChosenBody)]
    [InlineData("both at once", ChosenBody)]
    // The same Seerr: nothing changed, it has moved to another address, or it is the one set again.
    [InlineData("older", ChosenBody)]
    [InlineData("choose, another address", ChosenBody)]
    [InlineData("choose, another, former", ChosenBody)]
    public async Task WhatWasChosenForAutomaticFilmsIsOnlySentToTheSeerrItWasChosenIn(string steps, string expectedBody)
    {
        using var f = new ApiPluginFixture();
        (f.Plugin.Configuration.JellyseerrUrls, f.Plugin.Configuration.JellyseerrApiKey) = (Former, FormerKey);
        foreach (var step in steps.Split(", ")) Save(f, step);

        var sent = await PlayFirstFilm(f, times: 2);

        Assert.Equal($"{expectedBody} {expectedBody}", string.Join(' ', sent.Select(request => request.Body)));
        var log = string.Concat(Directory.GetFiles(f.Core.Root, "JellyfinEnhanced_*.log").Select(File.ReadAllText));
        Assert.Equal(expectedBody == DefaultBody ? 2 : 1, log.Split("chosen with another API key of Seerr").Length);
    }

    [Fact]
    public async Task AnotherSeerrSavedWhileAFilmIsRequestedDoesNotGetTheNumbersOfTheFormer()
    {
        using var f = new ApiPluginFixture();
        (f.Plugin.Configuration.JellyseerrUrls, f.Plugin.Configuration.JellyseerrApiKey) = (Former, FormerKey);
        Save(f, "choose");

        var (seerr, body) = Assert.Single(await PlayFirstFilm(f, times: 1, whileTheServersAreRead: () => Save(f, "another")));
        Assert.Equal($"{Former} {ChosenBody}", $"{seerr} {body}");
    }

    [Theory]
    [InlineData(false, true)][InlineData(true, false)][InlineData(true, true)]
    public async Task DisabledAutomaticRequestsDoNotConsultUsersOrNetwork(bool feature, bool seerr)
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        config.AutoMovieRequestEnabled = feature;
        config.AutoSeasonRequestEnabled = feature;
        config.JellyseerrEnabled = seerr;
        // Everything else a request needs is configured, so only the switches can stop it.
        config.TMDB_API_KEY = "test-tmdb";
        config.JellyseerrUrls = "http://seerr.test";
        config.JellyseerrApiKey = "test-seerr";
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(user.Id)).Returns(user);
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response("{}", 404)));
        var movie = new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "123" } };
        await new AutoMovieRequestService(transport, f.Core.Logger, users.Object, Parental(transport, users.Object, f.Core.Logger)).CheckMovieForCollectionRequestAsync(movie, user.Id);
        var movieCalls = transport.Calls;
        await new AutoSeasonRequestService(transport, f.Core.Logger, users.Object, null!, null!, Parental(transport, users.Object, f.Core.Logger)).CheckEpisodeCompletionAsync(new Episode(), user.Id);
        var enabled = feature && seerr;
        // The enabled control proves this setup reaches the user lookup and the TMDB request.
        users.Verify(u => u.GetUserById(user.Id), enabled ? Times.Exactly(2) : Times.Never());
        Assert.Equal(enabled ? 1 : 0, movieCalls);
        Assert.Equal(movieCalls, transport.Calls);
    }
    [Theory]
    [InlineData(7, 10, 1, false, 0)]
    [InlineData(8, 10, 1, false, 1)]
    [InlineData(10, 0, 1, false, 0)]
    // The season's own state in Seerr: pending, processing, partly or fully available, blocklisted; a deleted one is requested again.
    [InlineData(10, 10, 2, false, 0)]
    [InlineData(10, 10, 3, false, 0)]
    [InlineData(10, 10, 4, false, 0)]
    [InlineData(10, 10, 5, false, 0)]
    [InlineData(10, 10, 6, false, 0)]
    [InlineData(10, 10, 7, false, 1)]
    // It is downloading again already; another season's download says nothing about it.
    [InlineData(10, 10, 7, false, 0, false, false, false, null, 2, false, 2)]
    [InlineData(10, 10, 7, false, 1, false, false, false, null, 2, false, 1)]
    [InlineData(10, 10, 1, true, 0)]
    // A request for the 4K copy only is another request.
    [InlineData(10, 10, 1, true, 1, false, false, false, null, 2, true)]
    [InlineData(8, 10, 1, false, 0, true, false)]
    [InlineData(8, 10, 1, false, 1, true, true)]
    [InlineData(8, 10, 1, false, 2, false, false, true)]
    // A watcher limited to PG-13: the series' own rating decides, as for a manual request.
    [InlineData(8, 10, 1, false, 0, false, false, false, "TV-MA")]
    [InlineData(8, 10, 1, false, 1, false, false, false, "TV-PG")]
    // Upstream 87c20b8c: a stored threshold below the page's 1..20 range counts as 1, so the last-but-one episode still requests.
    [InlineData(9, 10, 1, false, 1, false, false, false, null, 0)]
    public async Task SeasonThresholdAvailabilityAndExistingRequestsControlAutomaticRequest(int episodeNumber, int nextEpisodeCount, int nextStatus, bool existingRequest, int expectedPosts, bool requireWatched = false, bool priorPlayed = false, bool failFirst = false, string? rating = null, int threshold = 2, bool existingIs4k = false, int? downloading = null)
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        config.AutoSeasonRequestEnabled = true;
        config.JellyseerrEnabled = true;
        config.JellyseerrUrls = "http://seerr.test";
        config.JellyseerrApiKey = "test";
        config.AutoSeasonRequestThresholdValue = threshold;
        config.AutoSeasonRequestRequireAllWatched = requireWatched;
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid(), MaxParentalRatingScore = rating == null ? null : 13 };
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(user.Id)).Returns(user);
        var series = new Series { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "42" } };
        var episode = new Episode { Id = Guid.NewGuid(), SeriesId = series.Id, ParentIndexNumber = 1, IndexNumber = episodeNumber };
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemById(series.Id)).Returns(series);
        var priorEpisode = new Episode { Id = Guid.NewGuid(), SeriesId = series.Id, ParentIndexNumber = 1, IndexNumber = 1 };
        library.Setup(l => l.GetItemsResult(It.IsAny<InternalItemsQuery>())).Returns(new MediaBrowser.Model.Querying.QueryResult<BaseItem> { Items = new BaseItem[] { priorEpisode, episode } });
        var data = new Mock<IUserDataManager>();
        data.Setup(d => d.GetUserData(user, priorEpisode)).Returns(new UserItemData { Key = "prior", Played = priorPlayed });
        data.AnswersBatches();
        var previousLibrary = BaseItem.LibraryManager;
        BaseItem.LibraryManager = library.Object;
        try
        {
            var posts = new List<string>();
            using var transport = new IntegrationTransport(async (request, ct) =>
            {
                if (request.RequestUri!.AbsolutePath == "/api/v1/tv/42")
                    return IntegrationTransport.Response(JsonSerializer.Serialize(new
                    {
                        id = 42,
                        numberOfSeasons = 2,
                        // Seerr's shape: TMDB's seasons carry no status, what Seerr knows about them is in mediaInfo.
                        seasons = new[] { new { seasonNumber = 1, episodeCount = 10 }, new { seasonNumber = 2, episodeCount = nextEpisodeCount } },
                        mediaInfo = new
                        {
                            seasons = new[] { new { seasonNumber = 1, status = 5, status4k = 1 }, new { seasonNumber = 2, status = nextStatus, status4k = 1 } },
                            requests = existingRequest ? new[] { new { is4k = existingIs4k, seasons = new[] { new { seasonNumber = 2 } } } } : Array.Empty<object>(),
                            downloadStatus = downloading is null ? Array.Empty<object>() : [new { title = "Release", status = "downloading", episode = new { seasonNumber = downloading, episodeNumber = 1 } }],
                        },
                        contentRatings = new { results = rating == null ? Array.Empty<object>() : new object[] { new { iso_3166_1 = "US", rating } } },
                    }));
                if (request.RequestUri.AbsolutePath == "/api/v1/user")
                    return IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] { new { id = 22, jellyfinUserId = user.Id.ToString() } } }));
                if (request.Method == HttpMethod.Post)
                {
                    posts.Add(await request.Content!.ReadAsStringAsync(ct));
                    return IntegrationTransport.Response("{\"id\":1}", failFirst && posts.Count == 1 ? 500 : 201);
                }
                throw new InvalidOperationException("Unexpected URL " + request.RequestUri);
            });
            var service = new AutoSeasonRequestService(transport, f.Core.Logger, users.Object, data.Object, library.Object, Parental(transport, users.Object, f.Core.Logger));
            await service.CheckEpisodeCompletionAsync(episode, user.Id);
            await service.CheckEpisodeCompletionAsync(episode, user.Id);
            Assert.Equal(expectedPosts, posts.Count);
            foreach (var post in posts)
            {
                using var payload = JsonDocument.Parse(post);
                Assert.Equal("tv", payload.RootElement.GetProperty("mediaType").GetString());
                Assert.Equal(42, payload.RootElement.GetProperty("mediaId").GetInt32());
                Assert.Equal(2, Assert.Single(payload.RootElement.GetProperty("seasons").EnumerateArray()).GetInt32());
            }
        }
        finally { BaseItem.LibraryManager = previousLibrary; }
    }

    // Seerr keeps a finished request (5) in its list and takes a new one for a season that was deleted (7) since. One that waits
    // (1, 2) still brings the season, and what somebody declined (3) is not asked for again by itself.
    [Theory]
    [InlineData(5, 7, 1)]
    [InlineData(5, 5, 0)]
    [InlineData(1, 7, 0)]
    [InlineData(2, 7, 0)]
    [InlineData(3, 7, 0)]
    // With several, the newest one for the season decides, wherever it is in the list; one for another season says nothing.
    [InlineData(3, 7, 1, 5)]
    [InlineData(3, 7, 1, 5, 2, true)]
    [InlineData(5, 7, 0, 3)]
    [InlineData(5, 7, 0, 1, 2, true)]
    [InlineData(3, 7, 0, 5, 1)]
    public async Task AFinishedRequestDoesNotHoldBackASeasonDeletedSince(int requestStatus, int seasonStatus, int expectedPosts, int? newerStatus = null, int newerSeason = 2, bool newerFirst = false)
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        config.AutoSeasonRequestEnabled = config.JellyseerrEnabled = true;
        (config.JellyseerrUrls, config.JellyseerrApiKey) = ("http://seerr.test", "test");
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(user.Id)).Returns(user);
        var series = new Series { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "42" } };
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemById(series.Id)).Returns(series);
        var posts = 0;
        object Request(int id, int status, int season) => new { id, is4k = false, status, seasons = new[] { new { seasonNumber = season, status } } };
        var requests = new List<object> { Request(8, requestStatus, 2) };
        if (newerStatus is { } newer) requests.Insert(newerFirst ? 0 : 1, Request(11, newer, newerSeason));
        using var transport = new IntegrationTransport((request, _) => Task.FromResult(request.RequestUri!.AbsolutePath switch
        {
            "/api/v1/tv/42" => IntegrationTransport.Response(JsonSerializer.Serialize(new
            {
                id = 42,
                seasons = new[] { new { seasonNumber = 1, episodeCount = 10 }, new { seasonNumber = 2, episodeCount = 10 } },
                mediaInfo = new
                {
                    seasons = new[] { new { seasonNumber = 1, status = 5 }, new { seasonNumber = 2, status = seasonStatus } },
                    requests,
                },
            })),
            "/api/v1/user" => IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] { new { id = 22, jellyfinUserId = user.Id.ToString() } } })),
            "/api/v1/request" => IntegrationTransport.Response("{\"id\":1}", 200 + (++posts)),
            _ => throw new InvalidOperationException("Unexpected URL " + request.RequestUri),
        }));
        var previousLibrary = BaseItem.LibraryManager;
        BaseItem.LibraryManager = library.Object;
        try
        {
            await new AutoSeasonRequestService(transport, f.Core.Logger, users.Object, Mock.Of<IUserDataManager>(), library.Object, Parental(transport, users.Object, f.Core.Logger))
                .CheckEpisodeCompletionAsync(new Episode { Id = Guid.NewGuid(), SeriesId = series.Id, ParentIndexNumber = 1, IndexNumber = 10 }, user.Id);
        }
        finally { BaseItem.LibraryManager = previousLibrary; }
        Assert.Equal(expectedPosts, posts);
    }
}
