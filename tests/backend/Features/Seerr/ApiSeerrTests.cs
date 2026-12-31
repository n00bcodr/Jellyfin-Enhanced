using System.Collections.Concurrent;
using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Calendar;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Mvc;
using Moq;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Tmdb;

namespace JE.Tests.Features.Seerr;

[Collection("Plugin singleton")]
public class ApiSeerrTests
{
    internal sealed class SeerrFixture : IDisposable
    {
        public ApiPluginFixture Plugin { get; } = new();
        public Guid UserId { get; } = Guid.NewGuid();
        public Guid OtherUserId { get; } = Guid.NewGuid();
        public JellyseerrPermission Permissions { get; set; } = JellyseerrPermission.REQUEST;
        // The API key every call to Seerr must carry.
        public string Key { get; set; } = "test-secret";
        public ConcurrentQueue<(string Path, string Method, string? User, string? Body)> Calls { get; } = new();
        public Func<HttpRequestMessage, HttpResponseMessage> Reply { get; set; } = Shaped;
        // When set, answers instead of Reply, for upstream calls that have to stay open for a while.
        public Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>>? ReplyAsync { get; set; }
        // Awaited before Reply, so a test can keep a call open while others arrive.
        public Func<HttpRequestMessage, Task> Hold { get; set; } = _ => Task.CompletedTask;
        // Called when Seerr's user list is asked for, before it is answered.
        public Action OnUserList { get; set; } = () => { };
        // The number UserId has in the Seerr at an address: 27 or 38. OtherUserId has the other one.
        public Func<Uri, int> Number { get; set; } = _ => 27;
        public IntegrationTransport Transport { get; }
        /// <summary>JE knows which database Seerr has: the next request goes on at once instead of on another thread.</summary>
        public Task KnowsDatabase() => SeerrDatabases.IsStillAsync(Transport, Plugin.Plugin.Configuration.JellyseerrUrls, Plugin.Plugin.Configuration.JellyseerrApiKey, forWrite: false);
        public JeSeerrController Controller { get; }
        private readonly object[] services;
        private readonly TimeSpan batchWindow = SeerrUserListDownloads.UserListBatchWindow;
        public SeerrFixture(Func<SeerrFixture, IUserManager, object[]>? extraServices = null)
        {
            SeerrCaches.ClearAllSeerrCachesOnConfigChange();
            // Each user lookup is sent at once; how lookups share a download is ApiSeerrUserLookupTests' subject.
            SeerrUserListDownloads.UserListBatchWindow = TimeSpan.Zero;
            Plugin.Plugin.Configuration.JellyseerrEnabled = true;
            Plugin.Plugin.Configuration.JellyseerrAutoImportUsers = false;
            Plugin.Plugin.Configuration.JellyseerrUrls = "http://private-seerr.invalid";
            Plugin.Plugin.Configuration.JellyseerrApiKey = Key;
            Plugin.Plugin.Configuration.SpoilerAutoEnableOnSeerrRequest = false;
            Transport = new IntegrationTransport(async (request, ct) =>
            {
                var path = request.RequestUri!.PathAndQuery;
                var body = request.Content == null ? null : await request.Content.ReadAsStringAsync();
                var user = request.Headers.TryGetValues("X-Api-User", out var values) ? values.Single() : null;
                Calls.Enqueue((path, request.Method.Method, user, body));
                Assert.Equal(Key, Assert.Single(request.Headers.GetValues("X-Api-Key")));
                if (path.StartsWith("/api/v1/user?")) OnUserList();
                if (path.StartsWith("/api/v1/user?")) return IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] {
                    new { id = Number(request.RequestUri), jellyfinUserId = UserId.ToString("N"), permissions = (int)Permissions },
                    new { id = 27 + 38 - Number(request.RequestUri), jellyfinUserId = OtherUserId.ToString("N"), permissions = (int)Permissions }
                } }));
                await Hold(request);
                return ReplyAsync != null ? await ReplyAsync(request, ct) : Reply(request);
            });
            var users = Mock.Of<IUserManager>();
            var server = Mock.Of<IServerConfigurationManager>(s => s.Configuration == new MediaBrowser.Model.Configuration.ServerConfiguration());
            var filter = new SeerrParentalFilter(Transport, users, Mock.Of<ILocalizationManager>(), server, Plugin.Core.Logger);
            var services = new List<object> { Transport, users, filter, Plugin.Core.Manager };
            if (extraServices != null) services.AddRange(extraServices(this, users));
            this.services = services.ToArray();
            Controller = (JeSeerrController)ApiAssetTests.Controller(typeof(JeSeerrController), Plugin.Core, this.services);
            SetUser(UserId);
        }
        /// <summary>Saves another Seerr: its address, or its API key.</summary>
        public void SaveAnother(string what)
        {
            if (what == "key") Plugin.Plugin.Configuration.JellyseerrApiKey = Key = "another-secret";
            else Plugin.Plugin.Configuration.JellyseerrUrls = "http://second-seerr.invalid";
            SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        }
        /// <summary>Which Seerr this is, as the user status names it to a page; null when it does not.</summary>
        public async Task<string?> Seerr()
            => JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await Controller.GetJellyseerrUserStatus()).Value).TryGetProperty("seerr", out var seerr) ? seerr.GetString() : null;
        /// <summary>The least that has the shape of Seerr's answer at an address: JE hands nothing else on.</summary>
        internal static HttpResponseMessage Shaped(HttpRequestMessage request)
        {
            var path = request.RequestUri!.AbsolutePath["/api/v1/".Length..];
            var parts = path.Split('/');
            return IntegrationTransport.Response(request.Method != HttpMethod.Get ? "{\"id\":99}" : parts switch
            {
                ["genres" or "languages" or "watchproviders" or "overrideRule", ..] or ["discover", "genreslider", _] or ["service", _] or ["service", _, "lookup", _] => "[{\"id\":99}]",
                ["service", ..] => "{\"id\":99,\"server\":{\"id\":99}}",
                ["certifications", ..] => "{\"id\":99,\"certifications\":{}}",
                ["discover" or "search", ..] or ["user" or "request" or "issue"] or [.., "similar" or "recommendations"] => "{\"id\":99,\"results\":[]}",
                [.., "combined_credits"] => "{\"id\":99,\"cast\":[]}",
                [.., "ratingscombined"] => "{\"id\":99,\"rt\":{}}",
                [.., "ratings"] => "{\"id\":99,\"title\":\"Film\"}",
                [.., "quota"] => "{\"id\":99,\"movie\":{},\"tv\":{}}",
                _ => "{\"id\":99}"
            });
        }
        // The calendar actions live on JeCalendarController (restructure S2.5); same services, same HTTP context.
        public JeCalendarController Calendar()
        {
            var calendar = (JeCalendarController)ApiAssetTests.Controller(typeof(JeCalendarController), Plugin.Core, [.. services, Mock.Of<ILibraryManager>()]);
            calendar.ControllerContext = Controller.ControllerContext;
            return calendar;
        }
        // The SpoilerGuard actions live on JeSpoilerGuardController (restructure S2.13); same services, same HTTP context.
        public JeSpoilerGuardController SpoilerGuard()
        {
            var spoiler = (JeSpoilerGuardController)ApiAssetTests.Controller(typeof(JeSpoilerGuardController), Plugin.Core, services);
            spoiler.ControllerContext = Controller.ControllerContext;
            return spoiler;
        }
        // The DetailsProviders actions live on JeDetailsProvidersController (restructure S2.12); same services, same HTTP context.
        public JeDetailsProvidersController DetailsProviders()
        {
            var details = (JeDetailsProvidersController)ApiAssetTests.Controller(typeof(JeDetailsProvidersController), Plugin.Core, services);
            details.ControllerContext = Controller.ControllerContext;
            return details;
        }
        // The Downloads actions live on JeDownloadsController (restructure S2.10); same services, same HTTP context.
        public JeDownloadsController Downloads()
        {
            var downloads = (JeDownloadsController)ApiAssetTests.Controller(typeof(JeDownloadsController), Plugin.Core, services);
            downloads.ControllerContext = Controller.ControllerContext;
            return downloads;
        }
        public void SetUser(Guid user, bool admin = false) => SetUser(Controller, user, admin);
        // Another request to the same plugin, for calls that overlap the main controller's.
        public JeSeerrController NewController(Guid user, bool admin = false) => NewRequest<JeSeerrController>(user, admin);
        public JeDownloadsController NewDownloads(Guid user, bool admin = false) => NewRequest<JeDownloadsController>(user, admin);
        private T NewRequest<T>(Guid user, bool admin) where T : ControllerBase
        {
            var controller = (T)ApiAssetTests.Controller(typeof(T), Plugin.Core, services);
            SetUser(controller, user, admin);
            return controller;
        }
        private static void SetUser(ControllerBase controller, Guid user, bool admin) => controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([
            new Claim("Jellyfin-UserId", user.ToString()), new Claim(ClaimTypes.Role, admin ? "Administrator" : "User")], "test"));
        public void Dispose()
        {
            Transport.Dispose();
            SeerrUserListDownloads.UserListBatchWindow = batchWindow;
            SeerrCaches.ClearAllSeerrCachesOnConfigChange();
            Plugin.Dispose();
        }
    }
    private static JsonElement Body(string json) => JsonSerializer.Deserialize<JsonElement>(json);

    internal static int Status(IActionResult result) => result switch
    {
        OkObjectResult => 200,
        ObjectResult o => o.StatusCode ?? 200,
        StatusCodeResult s => s.StatusCode,
        _ => 0
    };

    [Theory]
    [InlineData(JellyseerrPermission.REQUEST, false, false)]
    [InlineData(JellyseerrPermission.REQUEST_MOVIE, false, false)]
    [InlineData(JellyseerrPermission.REQUEST_TV, false, false)]
    [InlineData(JellyseerrPermission.REQUEST | JellyseerrPermission.REQUEST_ADVANCED, false, true)]
    [InlineData(JellyseerrPermission.REQUEST | JellyseerrPermission.MANAGE_REQUESTS, false, true)]
    [InlineData(JellyseerrPermission.ADMIN, false, true)]
    [InlineData(JellyseerrPermission.NONE, true, true)]
    public async Task RequestsUsePrincipalIdentityPreserveSeasonSelectionAndGateAdvancedOptions(JellyseerrPermission permissions, bool jellyfinAdmin, bool advanced)
    {
        using var f = new SeerrFixture { Permissions = permissions };
        f.SetUser(f.UserId, jellyfinAdmin);
        f.Controller.Request.Headers["X-Api-User"] = "1";
        f.Controller.Request.Headers["X-Emby-UserId"] = f.OtherUserId.ToString();
        var result = await f.Controller.JellyseerrRequest(Body("{\"mediaType\":\"tv\",\"mediaId\":101,\"seasons\":[1,3],\"is4k\":false,\"serverId\":9,\"profileId\":8,\"rootFolder\":\"/media\",\"languageProfileId\":7,\"tags\":[6]}"));
        Assert.IsType<ContentResult>(result);
        var call = Assert.Single(f.Calls, c => c.Method == "POST");
        Assert.Equal("/api/v1/request", call.Path);
        Assert.Equal("27", call.User);
        using var request = JsonDocument.Parse(call.Body!);
        Assert.Equal(new[] { 1, 3 }, request.RootElement.GetProperty("seasons").EnumerateArray().Select(v => v.GetInt32()));
        Assert.Equal(101, request.RootElement.GetProperty("mediaId").GetInt32());
        foreach (var field in new[] { "serverId", "profileId", "rootFolder", "languageProfileId", "tags" })
            Assert.Equal(advanced, request.RootElement.TryGetProperty(field, out _));
        Assert.Single(f.Calls, c => c.Path.StartsWith("/api/v1/user?"));
    }

    [Theory]
    [InlineData("all", "filter=all")]
    [InlineData("pending", "filter=pending")]
    [InlineData("all&requestedBy=1&sort=modified", "filter=all%26requestedBy%3D1%26sort%3Dmodified")]
    [InlineData("all#x", "filter=all%23x")]
    public async Task RequestListFilterReachesSeerrAsOneValue(string filter, string expected)
    {
        using var f = new SeerrFixture { Reply = _ => IntegrationTransport.Response("{\"results\":[]}") };
        Assert.IsType<ContentResult>(await f.Controller.GetJellyseerrRequests(filter: filter));
        var call = Assert.Single(f.Calls, c => c.Path.StartsWith("/api/v1/request?"));
        Assert.Equal("/api/v1/request?take=500&skip=0&" + expected, call.Path);
    }

    // Seerr 3.5 and Jellyseerr 2.7 let only their admins read override rules (GET /api/v1/overrideRule is
    // isAuthenticated(Permission.ADMIN)), and apply the rules themselves when a request is created. The proxy
    // acts as the linked Seerr user, so for anyone else Seerr answered 403 and the client logged an error.
    private static Func<HttpRequestMessage, HttpResponseMessage> SeerrGatesOverrideRules(SeerrFixture f) => request =>
        request.RequestUri!.AbsolutePath != "/api/v1/overrideRule" ? IntegrationTransport.Response("{\"id\":99}")
        : (f.Permissions & JellyseerrPermission.ADMIN) != 0 ? IntegrationTransport.Response("[{\"id\":4,\"profileId\":7}]")
        : IntegrationTransport.Response("{\"message\":\"You do not have permission to access this endpoint.\"}", 403);

    [Theory]
    [InlineData(JellyseerrPermission.REQUEST, false)]
    [InlineData(JellyseerrPermission.REQUEST | JellyseerrPermission.REQUEST_ADVANCED, false)]
    [InlineData(JellyseerrPermission.REQUEST | JellyseerrPermission.MANAGE_REQUESTS, false)]
    [InlineData(JellyseerrPermission.REQUEST, true)]
    public async Task OverrideRulesAreNotAskedOfSeerrForAUserWhoMayNotReadThem(JellyseerrPermission permissions, bool jellyfinAdmin)
    {
        using var f = new SeerrFixture { Permissions = permissions };
        f.Reply = SeerrGatesOverrideRules(f);
        f.SetUser(f.UserId, jellyfinAdmin);
        var result = Assert.IsType<ContentResult>(await f.Controller.GetOverrideRules());
        Assert.Equal("[]", result.Content);
        Assert.DoesNotContain(f.Calls, c => c.Path.StartsWith("/api/v1/overrideRule"));
    }

    [Fact]
    public async Task ASeerrAdminStillReadsTheOverrideRulesFromSeerr()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.ADMIN };
        f.Reply = SeerrGatesOverrideRules(f);
        var result = Assert.IsType<ContentResult>(await f.Controller.GetOverrideRules());
        Assert.Equal(4, Body(result.Content!)[0].GetProperty("id").GetInt32());
        Assert.Equal("27", Assert.Single(f.Calls, c => c.Path == "/api/v1/overrideRule").User);
    }

    [Fact]
    public async Task OverrideRulesStillNeedRequestPermissionBeforeAnything()
    {
        // The existing gate is unchanged: without a request permission the caller gets JE's 403, not an empty list.
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.VIEW_ISSUES };
        f.Reply = SeerrGatesOverrideRules(f);
        var denied = Assert.IsType<ObjectResult>(await f.Controller.GetOverrideRules());
        Assert.Equal(403, denied.StatusCode);
        Assert.Contains("no_request_permission", JsonSerializer.Serialize(denied.Value));
        Assert.DoesNotContain(f.Calls, c => c.Path.StartsWith("/api/v1/overrideRule"));
    }

    // A non-admin's proxied title used to read the caller from the database twice: for the admin
    // check and again for the parental check. A request (one controller) now reads each user once.
    [Fact]
    public async Task ANonAdminSeerrTitleReadsTheCallerOnce()
    {
        IUserManager? users = null;
        using var f = new SeerrFixture((_, u) => { users = u; return []; });
        Mock.Get(users!).Setup(u => u.GetUserById(f.UserId)).Returns(new Jellyfin.Database.Implementations.Entities.User("caller", "default", "default") { Id = f.UserId });
        f.Reply = _ => IntegrationTransport.Response("{\"id\":603,\"title\":\"Film\"}");
        var result = Assert.IsType<ContentResult>(await f.Controller.GetMovie(603));
        Assert.Equal(603, Body(result.Content!).GetProperty("id").GetInt32());
        Mock.Get(users!).Verify(u => u.GetUserById(f.UserId), Times.Once);
    }

    // Upstream 2e1f123d (#1032): POST jellyseerr/watchlist.
    [Fact]
    public async Task AddingToTheSeerrWatchlistSendsOnlyTheTwoFieldsAsTheCallingUser()
    {
        using var f = new SeerrFixture();
        f.Plugin.Plugin.Configuration.AddRequestedMediaToWatchlist = true;
        f.Controller.Request.Headers["X-Api-User"] = "1"; // a client-supplied identity must be ignored
        var result = await f.Controller.AddJellyseerrWatchlist(Body("{\"tmdbId\":603,\"mediaType\":\"movie\",\"title\":\"ignored\",\"extra\":true}"));
        Assert.IsType<ContentResult>(result);
        var call = Assert.Single(f.Calls, c => c.Method == "POST");
        Assert.Equal("/api/v1/watchlist", call.Path);
        Assert.Equal("27", call.User);
        Assert.Equal("{\"tmdbId\":603,\"mediaType\":\"movie\"}", call.Body);
    }

    [Fact]
    public async Task AddingToTheSeerrWatchlistFailsBeforeCallingSeerrWhenOffOrInvalid()
    {
        using var f = new SeerrFixture();
        f.Plugin.Plugin.Configuration.AddRequestedMediaToWatchlist = false;
        var off = Assert.IsType<BadRequestObjectResult>(await f.Controller.AddJellyseerrWatchlist(Body("{\"tmdbId\":603,\"mediaType\":\"movie\"}")));
        Assert.Contains("watchlist_disabled", JsonSerializer.Serialize(off.Value));

        f.Plugin.Plugin.Configuration.AddRequestedMediaToWatchlist = true;
        foreach (var body in new[] { "{}", "[]", "{\"tmdbId\":0,\"mediaType\":\"movie\"}", "{\"tmdbId\":\"603\",\"mediaType\":\"movie\"}", "{\"tmdbId\":603,\"mediaType\":\"person\"}", "{\"tmdbId\":603}" })
        {
            var bad = Assert.IsType<BadRequestObjectResult>(await f.Controller.AddJellyseerrWatchlist(Body(body)));
            Assert.Contains("invalid_watchlist_item", JsonSerializer.Serialize(bad.Value));
        }
        Assert.Empty(f.Calls);
    }

    [Fact]
    public async Task MissingRequestPermissionFailsBeforePostingAndMissingIdentityFailsBeforeLookup()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.NONE };
        var denied = Assert.IsType<ObjectResult>(await f.Controller.JellyseerrRequest(Body("{\"mediaType\":\"movie\",\"mediaId\":5}")));
        Assert.Equal(403, denied.StatusCode);
        Assert.Contains("no_request_permission", JsonSerializer.Serialize(denied.Value));
        Assert.DoesNotContain(f.Calls, c => c.Method == "POST");
        f.Calls.Clear();
        f.Controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity());
        Assert.IsType<ForbidResult>(await f.Controller.JellyseerrRequest(Body("{}")));
        Assert.Empty(f.Calls);
    }

    [Theory]
    [InlineData(403)]
    [InlineData(409)]
    [InlineData(429)]
    [InlineData(500)]
    public async Task RequestErrorsPreserveStatusDoNotRetryWritesOrExposePrivateUpstream(int status)
    {
        using var f = new SeerrFixture();
        f.Reply = _ => IntegrationTransport.Response("{\"error\":\"upstream details\"}", status);
        var result = Assert.IsType<ObjectResult>(await f.Controller.JellyseerrRequest(Body("{\"mediaType\":\"movie\",\"mediaId\":5}")));
        Assert.Equal(status, result.StatusCode);
        Assert.Single(f.Calls, c => c.Method == "POST");
        var json = JsonSerializer.Serialize(result.Value);
        Assert.DoesNotContain("private-seerr", json);
        Assert.DoesNotContain("test-secret", json);
        Assert.DoesNotContain("upstream details", json);
    }

    [Fact]
    public async Task DetailCacheIsPerUserAndSuccessfulRequestInvalidatesMatchingTitleForEveryUser()
    {
        using var f = new SeerrFixture();
        var sequence = 0;
        f.Reply = request => IntegrationTransport.Response(JsonSerializer.Serialize(new { id = 1, sequence = ++sequence, user = request.Headers.GetValues("X-Api-User").Single() }));
        var first = Assert.IsType<ContentResult>(await f.Controller.GetTvSeason(101, 1)).Content;
        Assert.Equal(first, Assert.IsType<ContentResult>(await f.Controller.GetTvSeason(101, 1)).Content);
        f.SetUser(f.OtherUserId);
        var second = Assert.IsType<ContentResult>(await f.Controller.GetTvSeason(101, 1)).Content;
        Assert.NotEqual(first, second);
        Assert.Contains("38", second!);
        Assert.Equal(2, f.Calls.Count(c => c.Path == "/api/v1/tv/101/season/1"));
        var unrelated = Assert.IsType<ContentResult>(await f.Controller.GetTvShow(1010)).Content;
        await f.Controller.JellyseerrRequest(Body("{\"mediaType\":\"tv\",\"mediaId\":101,\"seasons\":[1]}"));
        Assert.NotEqual(second, Assert.IsType<ContentResult>(await f.Controller.GetTvSeason(101, 1)).Content);
        f.SetUser(f.UserId);
        Assert.NotEqual(first, Assert.IsType<ContentResult>(await f.Controller.GetTvSeason(101, 1)).Content);
        f.SetUser(f.OtherUserId);
        Assert.Equal(unrelated, Assert.IsType<ContentResult>(await f.Controller.GetTvShow(1010)).Content);
        Assert.Equal(4, f.Calls.Count(c => c.Path == "/api/v1/tv/101/season/1"));
        Assert.Single(f.Calls, c => c.Path == "/api/v1/tv/1010");
    }

    // Which proxied Seerr reads the server keeps, and for whom. How the cache stores them must not change any of it.
    [Fact]
    public async Task ResponseCacheKeepsAnAnswerPerUserSkipsMutableOnesAndFollowsTheSwitchAndConfigSaves()
    {
        using var f = new SeerrFixture();
        var sequence = 0;
        // (A genre list is a list: anything else is not kept.)
        f.Reply = r => IntegrationTransport.Response(r.RequestUri!.AbsolutePath.Contains("/genres/", StringComparison.Ordinal)
            ? JsonSerializer.Serialize(new[] { new { id = ++sequence } })
            : JsonSerializer.Serialize(new { id = 1, sequence = ++sequence }));
        int Upstream(string path) => f.Calls.Count(c => c.Path == path);

        // Every path is fetched once per user: Seerr answers even a genre list in the caller's own language.
        var genres = Assert.IsType<ContentResult>(await f.Controller.GetTmdbTvGenres()).Content;
        var movie = Assert.IsType<ContentResult>(await f.Controller.GetMovie(603)).Content;
        Assert.Equal(movie, Assert.IsType<ContentResult>(await f.Controller.GetMovie(603)).Content);
        f.SetUser(f.OtherUserId);
        genres = Assert.IsType<ContentResult>(await f.Controller.GetTmdbTvGenres()).Content;
        Assert.Equal(genres, Assert.IsType<ContentResult>(await f.Controller.GetTmdbTvGenres()).Content);
        Assert.NotEqual(movie, Assert.IsType<ContentResult>(await f.Controller.GetMovie(603)).Content);
        Assert.Equal(2, Upstream("/api/v1/genres/tv"));
        Assert.Equal(2, Upstream("/api/v1/movie/603"));

        // Mutable per-user state is never kept.
        await f.Controller.GetJellyseerrWatchlist(1);
        await f.Controller.GetJellyseerrWatchlist(1);
        Assert.Equal(2, Upstream("/api/v1/discover/watchlist?page=1"));

        // A configuration save drops every kept response.
        SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        Assert.NotEqual(genres, Assert.IsType<ContentResult>(await f.Controller.GetTmdbTvGenres()).Content);
        Assert.Equal(3, Upstream("/api/v1/genres/tv"));

        // With the cache switched off every read goes to Seerr.
        f.Plugin.Plugin.Configuration.JellyseerrDisableCache = true;
        await f.Controller.GetTmdbTvGenres();
        await f.Controller.GetTmdbTvGenres();
        Assert.Equal(5, Upstream("/api/v1/genres/tv"));
    }

    // Seerr answers these in the display language of the account that asks, and credits with that account's watchlist state.
    [Fact]
    public async Task GenreAndPersonAnswersAreNotSharedBetweenUsers()
    {
        using var f = new SeerrFixture();
        f.Reply = request =>
        {
            var language = request.Headers.GetValues("X-Api-User").Single() == "27" ? "de" : "en";
            return IntegrationTransport.Response(request.RequestUri!.AbsolutePath.EndsWith("/combined_credits", StringComparison.Ordinal)
                ? $$"""{"cast":[],"language":"{{language}}"}""" : $$"""[{"id":1,"name":"{{language}}"}]""");
        };
        foreach (var read in new Func<Task<IActionResult>>[]
        {
            () => f.Controller.GetTmdbTvGenres(), () => f.Controller.GetTvGenreSlider(), () => f.Controller.GetMovieGenreSlider(),
            () => f.Controller.GetJellyseerrPersonCredits(287),
        })
        {
            f.SetUser(f.UserId);
            Assert.Contains("\"de\"", Assert.IsType<ContentResult>(await read()).Content!);
            f.SetUser(f.OtherUserId);
            Assert.Contains("\"en\"", Assert.IsType<ContentResult>(await read()).Content!);
        }
    }

    [Fact]
    public async Task OnlyVerifiedJsonSeerrAnswersAreKept()
    {
        using var f = new SeerrFixture();
        var replies = new Queue<HttpResponseMessage>(new[]
        {
            IntegrationTransport.Response("{\"message\":\"missing\"}", 404),
            IntegrationTransport.Response("<html>challenge</html>", 200, "text/html"),
            IntegrationTransport.Response("{\"id\":603}")
        });
        f.Reply = _ => replies.Dequeue();
        Assert.Equal(404, Status(await f.Controller.GetMovie(603)));
        Assert.Equal(502, Status(await f.Controller.GetMovie(603)));
        Assert.Equal("{\"id\":603}", Assert.IsType<ContentResult>(await f.Controller.GetMovie(603)).Content);
        Assert.Equal("{\"id\":603}", Assert.IsType<ContentResult>(await f.Controller.GetMovie(603)).Content);
        Assert.Equal(3, f.Calls.Count(c => c.Path == "/api/v1/movie/603"));
    }

    [Fact]
    public async Task QuotaResetUsesOldestNondeclinedRequestInsideWindowAndCurrentUser()
    {
        using var f = new SeerrFixture();
        var created = DateTime.UtcNow.AddDays(-2);
        f.Reply = request => request.RequestUri!.AbsolutePath.EndsWith("/quota")
            ? IntegrationTransport.Response("{\"movie\":{\"limit\":4,\"used\":2,\"days\":7},\"tv\":null}")
            : IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] {
                new { status = 2, createdAt = created.ToString("o") },
                new { status = 3, createdAt = created.AddDays(-1).ToString("o") },
                new { status = 2, createdAt = created.AddDays(-20).ToString("o") },
                new { status = 2, createdAt = created.AddDays(1).ToString("o") }
            } }));
        var result = Assert.IsType<ContentResult>(await f.Controller.GetJellyseerrQuota());
        using var quota = JsonDocument.Parse(result.Content!);
        Assert.Equal(created.AddDays(7), quota.RootElement.GetProperty("movie").GetProperty("nextResetAt").GetDateTime());
        Assert.Equal(JsonValueKind.Null, quota.RootElement.GetProperty("tv").ValueKind);
        Assert.Contains(f.Calls, c => c.Path == "/api/v1/user/27/quota" && c.User == "27");
        Assert.Contains(f.Calls, c => c.Path.Contains("requestedBy=27") && c.Path.Contains("mediaType=movie") && c.User == "27");
    }

    // Seerr's request list for one user: newest first unless asked otherwise, a page at a time, of any age and status.
    private static HttpResponseMessage RequestPage(HttpRequestMessage request, IReadOnlyList<object> newestFirst)
    {
        var query = Microsoft.AspNetCore.WebUtilities.QueryHelpers.ParseQuery(request.RequestUri!.Query);
        var rows = query["sortDirection"] == "asc" ? newestFirst.Reverse() : newestFirst;
        return IntegrationTransport.Response(JsonSerializer.Serialize(new { results = rows.Skip(int.Parse(query["skip"]!)).Take(int.Parse(query["take"]!)) }));
    }

    [Theory]
    [InlineData(3, 25)]    // more old requests than one page used to hold
    [InlineData(250, 25)]  // the oldest that counts is some pages in
    [InlineData(300, 0)]   // nothing older than the window at all
    public async Task QuotaResetIsFoundHoweverManyRequestsTheUserMade(int inWindow, int older)
    {
        using var f = new SeerrFixture();
        var now = DateTime.UtcNow;
        // The oldest three do not count: declined, made outside the quota, and declined again.
        var rows = Enumerable.Range(1, inWindow).Select(n => (object)new { status = 2, ignoreQuota = false, createdAt = now.AddMinutes(-n).ToString("o") })
            .Append(new { status = 3, ignoreQuota = false, createdAt = now.AddMinutes(-inWindow - 1).ToString("o") })
            .Append(new { status = 2, ignoreQuota = true, createdAt = now.AddMinutes(-inWindow - 2).ToString("o") })
            .Append(new { status = 3, ignoreQuota = false, createdAt = now.AddMinutes(-inWindow - 3).ToString("o") })
            .Concat(Enumerable.Range(1, older).Select(n => (object)new { status = 2, ignoreQuota = false, createdAt = now.AddDays(-30 - n).ToString("o") }))
            .ToList();
        f.Reply = request => request.RequestUri!.AbsolutePath.EndsWith("/quota")
            ? IntegrationTransport.Response("{\"movie\":{\"limit\":4,\"used\":4,\"days\":7},\"tv\":null}")
            : RequestPage(request, rows);
        var result = Assert.IsType<ContentResult>(await f.Controller.GetJellyseerrQuota());
        using var quota = JsonDocument.Parse(result.Content!);
        Assert.Equal(now.AddMinutes(-inWindow).AddDays(7), quota.RootElement.GetProperty("movie").GetProperty("nextResetAt").GetDateTime());
    }

    [Fact]
    public async Task AQuotaHistoryTooLongToReadGivesNoResetTimeRatherThanAWrongOne()
    {
        using var f = new SeerrFixture();
        var now = DateTime.UtcNow;
        var rows = Enumerable.Range(1, 3000).Select(n => (object)new { status = 2, createdAt = now.AddSeconds(-n).ToString("o") }).ToList();
        f.Reply = request => request.RequestUri!.AbsolutePath.EndsWith("/quota")
            ? IntegrationTransport.Response("{\"movie\":{\"limit\":4,\"used\":4,\"days\":7},\"tv\":null}")
            : RequestPage(request, rows);
        using var quota = JsonDocument.Parse(Assert.IsType<ContentResult>(await f.Controller.GetJellyseerrQuota()).Content!);
        Assert.False(quota.RootElement.GetProperty("movie").TryGetProperty("nextResetAt", out _));
    }

    [Theory]
    [InlineData("{\"movie\":null,\"tv\":null}")]
    [InlineData("{\"movie\":{\"limit\":0,\"used\":9,\"days\":7},\"tv\":{\"limit\":2,\"used\":0,\"days\":7}}")]
    public async Task UnlimitedAndUnusedQuotasDoNotFetchHistory(string body)
    {
        using var f = new SeerrFixture();
        f.Reply = _ => IntegrationTransport.Response(body);
        var result = Assert.IsType<ContentResult>(await f.Controller.GetJellyseerrQuota());
        Assert.Equal(body, result.Content);
        Assert.DoesNotContain(f.Calls, c => c.Path.StartsWith("/api/v1/request"));
    }

    [Theory]
    [InlineData(JellyseerrPermission.NONE, false)]
    [InlineData(JellyseerrPermission.VIEW_ISSUES, false)]
    [InlineData(JellyseerrPermission.CREATE_ISSUES, false)]
    [InlineData(JellyseerrPermission.AUTO_APPROVE, false)]
    [InlineData(JellyseerrPermission.REQUEST, true)]
    [InlineData(JellyseerrPermission.REQUEST_ADVANCED, true)]
    [InlineData(JellyseerrPermission.ADMIN, true)]
    public async Task ServiceReadRequiresRequestOrAdvancedPermission(JellyseerrPermission permission, bool allowed)
    {
        using var f = new SeerrFixture { Permissions = permission, Reply = _ => IntegrationTransport.Response("[{\"id\":0,\"name\":\"Sonarr\"}]") };
        var result = await f.Controller.GetSonarrInstances();
        if (allowed) Assert.IsType<ContentResult>(result);
        else Assert.Equal(403, Assert.IsType<ObjectResult>(result).StatusCode);
        Assert.Equal(allowed, f.Calls.Any(c => c.Path == "/api/v1/service/sonarr"));
        var invalid = Assert.IsType<BadRequestObjectResult>(await f.Controller.GetServiceDetails("../settings", 1));
        Assert.Equal(400, invalid.StatusCode);
    }
    [Theory]
    [InlineData(JellyseerrPermission.NONE, false, false)]
    [InlineData(JellyseerrPermission.CREATE_ISSUES, false, true)]
    [InlineData(JellyseerrPermission.VIEW_ISSUES, true, false)]
    [InlineData(JellyseerrPermission.MANAGE_ISSUES, true, true)]
    [InlineData(JellyseerrPermission.ADMIN, true, true)]
    public async Task IssueReadAndWritePermissionsAreIndependentIncludingDirectId(JellyseerrPermission permission, bool read, bool write)
    {
        using var f = new SeerrFixture { Permissions = permission };
        var detail = await f.Controller.GetJellyseerrIssueById(42);
        if (read) Assert.IsType<ContentResult>(detail);
        else Assert.Equal(403, Assert.IsType<ObjectResult>(detail).StatusCode);
        var report = await f.Controller.ReportJellyseerrIssue(Body("{\"issueType\":1,\"mediaId\":42,\"message\":\"test\"}"));
        if (write) Assert.IsType<OkObjectResult>(report);
        else Assert.Equal(403, Assert.IsType<ObjectResult>(report).StatusCode);
        Assert.Equal(read, f.Calls.Any(c => c.Path == "/api/v1/issue/42"));
        Assert.Equal(write, f.Calls.Any(c => c.Path == "/api/v1/issue" && c.Method == "POST"));
        Assert.IsType<BadRequestObjectResult>(await f.Controller.GetJellyseerrIssueById(0));
        Assert.IsType<BadRequestObjectResult>(await f.Controller.GetJellyseerrIssueById(-1));
    }

    // Seerr answers a new issue with the whole record, media included, which has passed none of the filters a read does.
    [Fact]
    public async Task ReportingAnIssueReturnsOnlySuccess()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.CREATE_ISSUES };
        f.Reply = _ => IntegrationTransport.Response("{\"id\":42,\"media\":{\"title\":\"upstream-only\"}}", 201);
        var result = await f.Controller.ReportJellyseerrIssue(Body("{\"issueType\":1,\"mediaId\":42,\"message\":\"test\"}"));
        Assert.Equal("{\"success\":true}", JsonSerializer.Serialize(Assert.IsType<OkObjectResult>(result).Value));
        Assert.Single(f.Calls, c => c.Path == "/api/v1/issue" && c.Method == "POST");
    }

    [Theory]
    [InlineData(JellyseerrPermission.CREATE_ISSUES, false)]
    [InlineData(JellyseerrPermission.VIEW_ISSUES, false)]
    [InlineData(JellyseerrPermission.VIEW_ISSUES | JellyseerrPermission.CREATE_ISSUES, true)]
    [InlineData(JellyseerrPermission.MANAGE_ISSUES, true)]
    [InlineData(JellyseerrPermission.ADMIN, true)]
    public async Task IssueReplyNeedsViewingAndWritingAndReturnsOnlySuccess(JellyseerrPermission permission, bool allowed)
    {
        using var f = new SeerrFixture { Permissions = permission };
        f.Reply = _ => IntegrationTransport.Response("{\"id\":42,\"media\":{\"title\":\"upstream-only\"}}");
        var result = await f.Controller.ReplyToJellyseerrIssue(42, Body("{\"message\":\"  fixed now \",\"userId\":1}"));
        var posts = f.Calls.Where(c => c.Method == "POST").ToArray();
        if (!allowed)
        {
            Assert.Equal(403, Assert.IsType<ObjectResult>(result).StatusCode);
            Assert.Empty(posts);
            return;
        }
        Assert.DoesNotContain("upstream-only", JsonSerializer.Serialize(Assert.IsType<OkObjectResult>(result).Value));
        var post = Assert.Single(posts);
        Assert.Equal("/api/v1/issue/42/comment", post.Path);
        Assert.Equal("27", post.User);
        Assert.Equal("{\"message\":\"fixed now\"}", post.Body);
    }

    // The issue is read before it is changed: a failure of that read is no change that may have gone through.
    [Theory]
    [InlineData(null, 502)]
    [InlineData(500, 500)]
    [InlineData(404, 404)]
    public async Task AnIssueThatCannotBeReadIsNotChangedAndTheAnswerSaysSo(int? upstream, int expected)
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.ADMIN };
        f.SetUser(f.UserId, admin: true);
        f.Reply = _ => upstream is { } status
            ? new HttpResponseMessage((System.Net.HttpStatusCode)status) { Content = new StringContent("{\"message\":\"no\"}", System.Text.Encoding.UTF8, "application/json") }
            : throw new HttpRequestException("refused");
        foreach (var result in new[] { await f.Controller.ReplyToJellyseerrIssue(42, Body("{\"message\":\"hi\"}")), await f.Controller.SetJellyseerrIssueStatus(42, Body("{\"status\":\"open\"}")) })
        {
            var failure = Assert.IsType<ObjectResult>(result);
            Assert.Equal(expected, failure.StatusCode);
            var body = JsonSerializer.SerializeToElement(failure.Value);
            Assert.Equal("not_sent", body.GetProperty("requestOutcome").GetString());
            Assert.True(body.GetProperty("error").GetBoolean());
            Assert.False(string.IsNullOrEmpty(body.GetProperty("message").GetString()));
        }

        Assert.DoesNotContain(f.Calls, c => c.Method == "POST");
    }

    [Theory]
    [InlineData(0, "{\"message\":\"hi\"}")]
    [InlineData(42, "{\"message\":\"   \"}")]
    [InlineData(42, "{\"message\":5}")]
    [InlineData(42, "[]")]
    public async Task IssueReplyRejectsABadIdOrAnEmptyMessageWithoutCallingSeerr(int id, string body)
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.ADMIN };
        Assert.IsType<BadRequestObjectResult>(await f.Controller.ReplyToJellyseerrIssue(id, Body(body)));
        Assert.Empty(f.Calls);
    }

    [Theory]
    [InlineData("open")]
    [InlineData("resolved")]
    public async Task IssueStatusChangePostsToSeerrAsTheCaller(string status)
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.MANAGE_ISSUES };
        f.SetUser(f.UserId, admin: true);
        Assert.IsType<OkObjectResult>(await f.Controller.SetJellyseerrIssueStatus(42, Body($"{{\"status\":\"{status}\"}}")));
        var post = Assert.Single(f.Calls, c => c.Method == "POST");
        Assert.Equal($"/api/v1/issue/42/{status}", post.Path);
        Assert.Equal("27", post.User);
    }

    [Theory]
    [InlineData("{\"status\":\"comment\"}")]
    [InlineData("{\"status\":\"../../user\"}")]
    [InlineData("{}")]
    public async Task IssueStatusChangeAcceptsOnlyOpenOrResolved(string body)
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.ADMIN };
        f.SetUser(f.UserId, admin: true);
        Assert.IsType<BadRequestObjectResult>(await f.Controller.SetJellyseerrIssueStatus(42, Body(body)));
        Assert.Empty(f.Calls);
    }

    [Theory]
    [InlineData(JellyseerrPermission.VIEW_ISSUES, 27, false)]
    [InlineData(JellyseerrPermission.VIEW_ISSUES | JellyseerrPermission.CREATE_ISSUES, 27, true)]
    [InlineData(JellyseerrPermission.VIEW_ISSUES | JellyseerrPermission.CREATE_ISSUES, 38, false)]
    [InlineData(JellyseerrPermission.MANAGE_ISSUES, 38, true)]
    [InlineData(JellyseerrPermission.ADMIN, 38, true)]
    public async Task IssueDetailSaysWhetherSeerrWouldAcceptTheCallersComment(JellyseerrPermission permission, int reporter, bool expected)
    {
        using var f = new SeerrFixture { Permissions = permission };
        f.Reply = _ => IntegrationTransport.Response($"{{\"id\":42,\"createdAt\":\"2026-01-02T10:00:00.000Z\",\"createdBy\":{{\"id\":{reporter}}},\"canComment\":true}}");
        var result = Assert.IsType<ContentResult>(await f.Controller.GetJellyseerrIssueById(42));
        using var issue = JsonDocument.Parse(result.Content!);
        Assert.Equal(expected, issue.RootElement.GetProperty("canComment").GetBoolean());
        Assert.Contains("2026-01-02T10:00:00.000Z", result.Content);
    }

    [Fact]
    public async Task IssueStatusChangeIsForAdministratorsOnly()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.MANAGE_ISSUES };
        Assert.IsType<ForbidResult>(await f.Controller.SetJellyseerrIssueStatus(42, Body("{\"status\":\"resolved\"}")));
        Assert.Empty(f.Calls);
    }

    [Fact]
    public async Task SeerrRefusingAnIssueChangeIsForbiddenNotSignedOut()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.VIEW_ISSUES | JellyseerrPermission.CREATE_ISSUES };
        f.SetUser(f.UserId, admin: true);
        f.Reply = request => request.Method == HttpMethod.Post
            ? IntegrationTransport.Response("{\"message\":\"no\"}", 401)
            : IntegrationTransport.Response("{\"id\":42}");
        var result = await f.Controller.SetJellyseerrIssueStatus(42, Body("{\"status\":\"resolved\"}"));
        Assert.Equal(403, Assert.IsType<ObjectResult>(result).StatusCode);
    }

    [Fact]
    public async Task SecretBearingArrSettingsRequireJellyfinAdministratorEvenForSeerrAdmin()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.ADMIN };
        Assert.IsType<ForbidResult>(await f.Controller.GetJellyseerrArrSettings("sonarr"));
        Assert.Empty(f.Calls);
        f.SetUser(f.UserId, admin: true);
        Assert.IsType<BadRequestObjectResult>(await f.Controller.GetJellyseerrArrSettings("../users"));
        Assert.Empty(f.Calls);
        f.Reply = _ => IntegrationTransport.Response("[{\"apiKey\":\"expected-admin-secret\"}]");
        var result = Assert.IsType<ContentResult>(await f.Controller.GetJellyseerrArrSettings("sonarr"));
        Assert.Contains("expected-admin-secret", result.Content!);
        Assert.Single(f.Calls, c => c.Path == "/api/v1/settings/sonarr");
    }

    [Fact]
    public async Task BrowserDisconnectCancelsReadsButRequestWritesStillComplete()
    {
        using var f = new SeerrFixture();
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();
        f.Controller.HttpContext.RequestAborted = cancellation.Token;
        var read = Assert.IsType<StatusCodeResult>(await f.Controller.GetTvShow(333));
        Assert.Equal(499, read.StatusCode);
        var write = await f.Controller.JellyseerrRequest(Body("{\"mediaType\":\"tv\",\"mediaId\":333,\"seasons\":[1]}"));
        Assert.IsType<ContentResult>(write);
        Assert.Single(f.Calls, c => c.Method == "POST");
    }

    [Theory]
    [InlineData(nameof(JeSeerrController.GetSeerrFilterLanguages), "jellyseerr/filters/languages")]
    [InlineData(nameof(JeSeerrController.GetSeerrFilterCertifications), "jellyseerr/filters/certifications/{mediaType}")]
    [InlineData(nameof(JeSeerrController.GetSeerrFilterWatchProviders), "jellyseerr/filters/watchproviders/{mediaType}")]
    public void DiscoveryFilterListsNeedASignedInUser(string method, string route)
    {
        var action = typeof(JeSeerrController).GetMethod(method)!;
        Assert.Equal(route, Assert.Single(action.GetCustomAttributes(typeof(HttpGetAttribute), false).Cast<HttpGetAttribute>()).Template);
        Assert.Single(action.GetCustomAttributes(typeof(Microsoft.AspNetCore.Authorization.AuthorizeAttribute), false));
    }

    [Fact]
    public async Task DiscoveryFilterListsAskSeerrOnlyForAKnownTypeAndRegion()
    {
        using var f = new SeerrFixture();
        f.Reply = r => IntegrationTransport.Response(r.RequestUri!.AbsolutePath.Contains("/certifications/", StringComparison.Ordinal) ? "{\"certifications\":{}}" : "[]");
        f.Plugin.Plugin.Configuration.DEFAULT_REGION = " gb ";
        Assert.IsType<ContentResult>(await f.Controller.GetSeerrFilterLanguages());
        Assert.IsType<ContentResult>(await f.Controller.GetSeerrFilterCertifications("movie"));
        Assert.IsType<ContentResult>(await f.Controller.GetSeerrFilterWatchProviders("tv", "AU"));
        // No region sent: the admin's Default Region, made valid.
        Assert.IsType<ContentResult>(await f.Controller.GetSeerrFilterWatchProviders("movie"));
        Assert.Equal(new[] { "/api/v1/languages", "/api/v1/certifications/movie", "/api/v1/watchproviders/tv?watchRegion=AU", "/api/v1/watchproviders/movies?watchRegion=GB" },
            f.Calls.Where(c => !c.Path.StartsWith("/api/v1/user?", StringComparison.Ordinal)).Select(c => c.Path).ToArray());
        var before = f.Calls.Count;
        // Denied: anything else is refused before Seerr is asked.
        foreach (var type in new[] { "person", "../settings", "MOVIE", "" })
        {
            Assert.IsType<BadRequestObjectResult>(await f.Controller.GetSeerrFilterCertifications(type));
            Assert.IsType<BadRequestObjectResult>(await f.Controller.GetSeerrFilterWatchProviders(type, "US"));
        }
        foreach (var region in new[] { "us", "USA", "U", "US&page=2", "../" })
        {
            Assert.IsType<BadRequestObjectResult>(await f.Controller.GetSeerrFilterWatchProviders("movie", region));
        }
        Assert.Equal(before, f.Calls.Count);
    }

    [Fact]
    public async Task ADiscoverFeedPassesOnTheFiltersSeerrTakesAndJoinsItsOwnGenre()
    {
        using var f = new SeerrFixture();
        f.Reply = _ => IntegrationTransport.Response("{\"page\":1,\"totalPages\":1,\"results\":[]}");
        f.Controller.Request.QueryString = new Microsoft.AspNetCore.Http.QueryString("?page=4&genre=35&voteCountGte=100&excludeKeywords=9715&withCompanies=1");
        await f.Controller.DiscoverTvByGenre(16);
        Assert.Contains(f.Calls, c => c.Path == "/api/v1/discover/tv?page=1&genre=16%2C35&voteCountGte=100&excludeKeywords=9715");
    }

    [Fact]
    public async Task SeriesByStudioAskTmdbWithTheFiltersUnderTmdbsNames()
    {
        var asked = new ConcurrentQueue<string>();
        using var tmdb = new TmdbResponseCache(new IntegrationTransport((request, _) =>
        {
            asked.Enqueue(request.RequestUri!.PathAndQuery);
            return Task.FromResult(IntegrationTransport.Response("{\"page\":1,\"total_pages\":1,\"total_results\":0,\"results\":[]}"));
        }), TimeProvider.System);
        using var f = new SeerrFixture((_, _) => [tmdb]);
        f.Plugin.Plugin.Configuration.TMDB_API_KEY = "tmdb-secret";
        f.Controller.Request.QueryString = new Microsoft.AspNetCore.Http.QueryString("?firstAirDateGte=2000-01-01&genre=16&voteAverageGte=8;drop&watchRegion=usa");
        Assert.IsType<ContentResult>(await f.Controller.DiscoverTvByStudio(3, 1, "vote_count.desc"));
        var query = Assert.Single(asked);
        Assert.Contains("with_companies=3&page=1&sort_by=vote_count.desc&first_air_date.gte=2000-01-01&with_genres=16", query);
        // A value not of its parameter's shape never reaches TMDB.
        Assert.DoesNotContain("vote_average", query);
        Assert.DoesNotContain("watch_region", query);
    }

    // Series by studio read the caller for its library lookup and again for the parental filter:
    // both now go through the request's one read.
    [Fact]
    public async Task SeriesByStudioReadTheCallerOnce()
    {
        IUserManager? users = null;
        using var tmdb = new TmdbResponseCache(new IntegrationTransport((_, _) =>
            Task.FromResult(IntegrationTransport.Response("{\"page\":1,\"total_pages\":1,\"total_results\":1,\"results\":[{\"id\":1399,\"name\":\"Show\"}]}"))), TimeProvider.System);
        using var f = new SeerrFixture((_, u) => { users = u; return [tmdb]; });
        f.Plugin.Plugin.Configuration.TMDB_API_KEY = "tmdb-secret";
        Mock.Get(users!).Setup(u => u.GetUserById(f.UserId)).Returns(new Jellyfin.Database.Implementations.Entities.User("caller", "default", "default") { Id = f.UserId });
        var result = Assert.IsType<ContentResult>(await f.Controller.DiscoverTvByStudio(3, 1, null));
        Assert.Equal(1399, Body(result.Content!).GetProperty("results")[0].GetProperty("id").GetInt32());
        Mock.Get(users!).Verify(u => u.GetUserById(f.UserId), Times.Once);
    }

    private const string TmdbBody = "{\"id\":603,\"title\":\"Film\",\"overview\":\"Secret plot\"}";

    internal static SeerrFixture GuardedSeerr(out Guid movieId, IUserDataManager? marks = null)
    {
        var library = new Mock<ILibraryManager>();
        object[] film = marks == null ? [] : [marks];
        marks ??= Mock.Of<IUserDataManager>();
        var movie = new MediaBrowser.Controller.Entities.Movies.Movie { Id = Guid.NewGuid() };
        movie.ProviderIds["Tmdb"] = "603";
        library.Setup(l => l.GetItemById(movie.Id)).Returns(movie);
        movieId = movie.Id;
        var series = new MediaBrowser.Controller.Entities.TV.Series { Id = Guid.NewGuid() };
        series.ProviderIds["Tmdb"] = "1433"; series.ProviderIds["Tvdb"] = "71663";
        library.Setup(l => l.GetItemById(series.Id)).Returns(series);
        var f = new SeerrFixture((fixture, users) =>
        {
            if (film.Length > 0) Mock.Get(users).Setup(u => u.GetUserById(fixture.UserId)).Returns(new User("viewer", "default", "default") { Id = fixture.UserId });
            var identities = new RequestIdentityService(Mock.Of<MediaBrowser.Controller.Session.ISessionManager>(), users,
                new SpoilerIdentityService(users, fixture.Plugin.Core.Logger, fixture.Plugin.Core.Paths.Object), fixture.Plugin.Core.Logger);
            var resolver = new SpoilerUserResolver(fixture.Plugin.Core.Manager, library.Object, fixture.Plugin.Core.Logger, identities);
            return [fixture.Plugin.Core.Manager, resolver, library.Object, new JE.Tests.Features.Calendar.IntegrationCalendarTests.CalendarDatabase(), .. film, new SpoilerSeerrRedactor(resolver, library.Object, users, marks, SeriesProgressFake.Service(library.Object, users, marks, fixture.Plugin.Core.Logger)), new TmdbResponseCache(new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response(TmdbBody))), TimeProvider.System)];
        });
        f.Plugin.Plugin.Configuration.SpoilerBlurEnabled = true;
        var state = new Jellyfin.Plugin.JellyfinEnhanced.Configuration.UserSpoilerBlur();
        state.Movies[movie.Id.ToString("N")] = new();
        state.Series[series.Id.ToString("N")] = new();
        f.Plugin.Core.Manager.SaveUserConfiguration(f.UserId.ToString("N"), "spoilerblur.json", state);
        f.Plugin.Plugin.Configuration.SonarrInstances = JsonSerializer.Serialize(new[] { new { Name = "Sonarr", Url = "http://sonarr.invalid", ApiKey = "test-secret", Enabled = true } });
        return f;
    }

    // The response cache is keyed on the Seerr path and shared, so redaction has to run on the way out of it.
    [Fact]
    public async Task SeerrSearchDetailsAndRequestsRespectEachViewersCurrentAllowedTags()
    {
        using var f = new SeerrFixture((fixture, users) =>
        {
            var alice = new User("alice", "default", "default") { Id = fixture.UserId };
            var bob = new User("bob", "default", "default") { Id = fixture.OtherUserId };
            alice.Preferences.Add(new Preference(PreferenceKind.AllowedTags, "JE Arr Tag: 42-alice"));
            bob.Preferences.Add(new Preference(PreferenceKind.AllowedTags, "family"));
            Mock.Get(users).Setup(u => u.GetUserById(alice.Id)).Returns(alice);
            Mock.Get(users).Setup(u => u.GetUserById(bob.Id)).Returns(bob);
            return [];
        });
        f.Reply = request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath switch
        {
            "/api/v1/search" => """{"results":[{"mediaType":"movie","id":603}]}""",
            "/api/v1/movie/603" => """{"id":603,"keywords":[],"genres":[{"name":"Family"}]}""",
            _ => """{"id":99}"""
        });

        async Task<int> CountResults(Guid viewer)
        {
            var result = await f.NewController(viewer).JellyseerrSearch("film");
            return Body(Assert.IsType<ContentResult>(result).Content!).GetProperty("results").GetArrayLength();
        }

        var config = f.Plugin.Plugin.Configuration;
        Assert.Equal(0, await CountResults(f.UserId));
        config.JellyseerrAllowedTagExclusionPatterns = @"^JE Arr Tag: \d+-.+$";
        Assert.Equal(1, await CountResults(f.UserId));
        Assert.Equal(0, await CountResults(f.OtherUserId));
        Assert.Equal(1, await CountResults(f.UserId));
        Assert.IsType<ContentResult>(await f.Controller.GetMovie(603));
        var bob = f.NewController(f.OtherUserId);
        Assert.Equal(403, Assert.IsType<ObjectResult>(await bob.GetMovie(603)).StatusCode);
        var request = Body("""{"mediaType":"movie","mediaId":603}""");
        Assert.Equal(403, Assert.IsType<ObjectResult>(await bob.JellyseerrRequest(request)).StatusCode);
        Assert.IsType<ContentResult>(await f.Controller.JellyseerrRequest(request));
        Assert.Equal("27", Assert.Single(f.Calls, c => c.Method == "POST").User);
        config.JellyseerrAllowedTagExclusionPatterns = "";
        Assert.Equal(0, await CountResults(f.UserId));
    }

    [Fact]
    public async Task SpoilerGuardRedactsPerUserOnTopOfTheSharedResponseCache()
    {
        using var f = GuardedSeerr(out _);
        f.Reply = _ => IntegrationTransport.Response("{\"id\":603,\"title\":\"Film\",\"overview\":\"Secret plot\",\"tagline\":\"Secret\"}");
        var guarded = Body(Assert.IsType<ContentResult>(await f.Controller.GetMovie(603)).Content!);
        Assert.Equal("Spoiler Guard activated", guarded.GetProperty("overview").GetString());
        Assert.False(guarded.TryGetProperty("tagline", out _));
        f.SetUser(f.OtherUserId);
        var other = Body(Assert.IsType<ContentResult>(await f.Controller.GetMovie(603)).Content!);
        Assert.Equal("Secret plot", other.GetProperty("overview").GetString());
        f.SetUser(f.UserId);
        var again = Body(Assert.IsType<ContentResult>(await f.Controller.GetMovie(603)).Content!);
        Assert.Equal("Spoiler Guard activated", again.GetProperty("overview").GetString());
    }

    // Fresh or from the cache: a failure that says so, never the body, and no further question to Seerr.
    [Fact]
    public async Task ASeerrAnswerTheGuardCannotCheckIsAnUnexpectedResponse()
    {
        using var f = GuardedSeerr(out _);
        f.Reply = request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/api/v1/movie/603"
            ? "{\"id\":603,\"overview\":\"Secret plot\",\"overview\":\"Secret plot\"}" : "{\"results\":[]}");
        for (var time = 0; time < 2; time++)
        {
            var answer = Assert.IsType<ObjectResult>(await f.Controller.GetMovie(603));
            Assert.Equal(502, answer.StatusCode);
            var text = JsonSerializer.Serialize(answer.Value);
            Assert.Contains("ParseError", text);
            Assert.DoesNotContain("Secret", text);
        }

        Assert.Single(f.Calls, c => c.Path == "/api/v1/movie/603");
    }

    [Fact]
    public async Task SpoilerGuardReachesTheListRoutes()
    {
        using var f = GuardedSeerr(out _);
        f.Reply = _ => IntegrationTransport.Response("{\"results\":[{\"mediaType\":\"movie\",\"id\":603,\"overview\":\"Secret plot\"}]}");
        var result = Assert.IsType<ContentResult>(await f.Controller.JellyseerrSearch("film"));
        Assert.Equal("Spoiler Guard activated", Body(result.Content!).GetProperty("results")[0].GetProperty("overview").GetString());
    }

    [Fact]
    public async Task MdblistAnswersNotFoundForAGuardedTitleWithoutLookingItUp()
    {
        using var f = GuardedSeerr(out _);
        f.Plugin.Plugin.Configuration.MdblistRatingsEnabled = true;
        var ok = Assert.IsType<OkObjectResult>(await f.DetailsProviders().GetMdblistRatings("movie", "603", CancellationToken.None));
        var body = Body(JsonSerializer.Serialize(ok.Value));
        Assert.False(body.GetProperty("Found").GetBoolean());
        // Not confirmed, so no cache keeps it past the guard.
        Assert.False(body.GetProperty("Confirmed").GetBoolean());
        Assert.False(f.Controller.Response.Headers.ContainsKey("Cache-Control"));
    }

    // The ETag describes the raw body, so honouring it would hand back a copy from before the guard.
    [Fact]
    public async Task TmdbPassthroughIgnoresARawCopysETagForAGuardedTitle()
    {
        using var f = GuardedSeerr(out _);
        f.Plugin.Plugin.Configuration.TMDB_API_KEY = "tmdb-key";
        f.SetUser(f.OtherUserId);
        var raw = Assert.IsType<ContentResult>(await f.Controller.ProxyTmdbRequest("movie/603"));
        Assert.Contains("Secret plot", raw.Content);
        var etag = f.Controller.Response.Headers["ETag"].ToString();
        Assert.False(string.IsNullOrEmpty(etag));

        // Control: the same validator earns another user a 304.
        f.Controller.Request.Headers["If-None-Match"] = etag;
        Assert.Equal(304, Assert.IsType<StatusCodeResult>(await f.Controller.ProxyTmdbRequest("movie/603")).StatusCode);

        f.SetUser(f.UserId);
        f.Controller.Response.Headers.Remove("ETag");
        var guarded = Assert.IsType<ContentResult>(await f.Controller.ProxyTmdbRequest("movie/603"));
        Assert.Equal("Spoiler Guard activated", Body(guarded.Content!).GetProperty("overview").GetString());
        Assert.Equal("no-store", f.Controller.Response.Headers["Cache-Control"].ToString());
        Assert.False(f.Controller.Response.Headers.ContainsKey("ETag"));
    }

    [Fact]
    public void SpoilerMovieScopeAnswersForTheCallersOwnStateAndValidatesTheId()
    {
        using var f = GuardedSeerr(out var movieId);
        var ok = Assert.IsType<OkObjectResult>(f.SpoilerGuard().GetSpoilerMovieScope(movieId.ToString("N")));
        Assert.True(Body(JsonSerializer.Serialize(ok.Value)).GetProperty("inScope").GetBoolean());
        f.SetUser(f.OtherUserId);
        var other = Assert.IsType<OkObjectResult>(f.SpoilerGuard().GetSpoilerMovieScope(movieId.ToString("N")));
        Assert.False(Body(JsonSerializer.Serialize(other.Value)).GetProperty("inScope").GetBoolean());
        Assert.IsType<BadRequestObjectResult>(f.SpoilerGuard().GetSpoilerMovieScope("not-a-guid"));
        Assert.IsType<BadRequestObjectResult>(f.SpoilerGuard().GetSpoilerMovieScope(Guid.Empty.ToString("N")));
    }

    // Jellyfin shares a watched mark only among the versions that exist when it is set. The film's page opens by any of them, and
    // asks here when the version it shows has no mark itself.
    [Fact]
    public void SpoilerMovieScopeSaysWhetherTheFilmWasWatched()
    {
        var marks = new Mock<IUserDataManager>();
        using var f = GuardedSeerr(out var movieId, marks.Object);
        bool? Watched() => Body(JsonSerializer.Serialize(Assert.IsType<OkObjectResult>(f.SpoilerGuard().GetSpoilerMovieScope(movieId.ToString("N"))).Value)).TryGetProperty("watched", out var said) ? said.GetBoolean() : null;
        Assert.False(Watched());
        marks.Setup(m => m.GetUserData(It.Is<User>(u => u.Id == f.UserId), It.IsAny<MediaBrowser.Controller.Entities.BaseItem>())).Returns(new MediaBrowser.Controller.Entities.UserItemData { Key = "film", Played = true });
        Assert.True(Watched());
        marks.Setup(m => m.GetUserData(It.IsAny<User>(), It.IsAny<MediaBrowser.Controller.Entities.BaseItem>())).Throws(new InvalidOperationException("The marks cannot be read."));
        Assert.False(Watched());
    }

    internal static JsonElement Rows(IActionResult result, string name) => JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value).GetProperty(name);

    [Fact]
    public async Task CalendarHidesGuardedEpisodeTitlesAndKeepsTheirDates()
    {
        using var f = GuardedSeerr(out _);
        f.Plugin.Plugin.Configuration.CalendarFilterByLibraryAccess = false;
        f.Plugin.Plugin.Configuration.CalendarPageEnabled = true;
        f.Reply = _ => IntegrationTransport.Response("[{\"id\":1,\"seriesId\":3,\"seasonNumber\":2,\"episodeNumber\":5,\"title\":\"Secret title\",\"overview\":\"Secret plot\",\"airDateUtc\":\"2026-11-10T00:00:00Z\",\"series\":{\"title\":\"Show\",\"tvdbId\":71663}},"
            + "{\"id\":2,\"seriesId\":4,\"seasonNumber\":1,\"episodeNumber\":1,\"title\":\"Open title\",\"airDateUtc\":\"2026-11-10T00:00:00Z\",\"series\":{\"title\":\"Other\",\"tvdbId\":7}}]");
        var calendar = f.Calendar();
        calendar.Request.QueryString = new Microsoft.AspNetCore.Http.QueryString("?start=2026-11-01&end=2026-11-30");
        var events = Rows(await calendar.GetCalendarEvents(), "events").EnumerateArray().ToList();
        var guarded = events.Single(e => e.GetProperty("title").GetString() == "Show");
        Assert.Equal("S02E05", guarded.GetProperty("subtitle").GetString());
        Assert.False(string.IsNullOrEmpty(guarded.GetProperty("releaseDate").GetString()));
        Assert.Equal("S01E01 - Open title", events.Single(e => e.GetProperty("title").GetString() == "Other").GetProperty("subtitle").GetString());
    }
}
