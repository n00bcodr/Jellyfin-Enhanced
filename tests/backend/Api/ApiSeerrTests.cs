using System.Collections.Concurrent;
using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Controllers;
using Jellyfin.Plugin.JellyfinEnhanced.Model.Jellyseerr;
using Jellyfin.Plugin.JellyfinEnhanced.Services;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests;

[Collection("Plugin singleton")]
public class ApiSeerrTests
{
    internal sealed class SeerrFixture : IDisposable
    {
        public ApiPluginFixture Plugin { get; } = new();
        public Guid UserId { get; } = Guid.NewGuid();
        public Guid OtherUserId { get; } = Guid.NewGuid();
        public JellyseerrPermission Permissions { get; set; } = JellyseerrPermission.REQUEST;
        public ConcurrentQueue<(string Path, string Method, string? User, string? Body)> Calls { get; } = new();
        public Func<HttpRequestMessage, HttpResponseMessage> Reply { get; set; } = _ => IntegrationTransport.Response("{\"id\":99}");
        // When set, answers instead of Reply, for upstream calls that have to stay open for a while.
        public Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>>? ReplyAsync { get; set; }
        // Awaited before Reply, so a test can keep a call open while others arrive.
        public Func<HttpRequestMessage, Task> Hold { get; set; } = _ => Task.CompletedTask;
        public IntegrationTransport Transport { get; }
        public JellyfinEnhancedController Controller { get; }
        private readonly object[] services;
        public SeerrFixture(Func<SeerrFixture, IUserManager, object[]>? extraServices = null)
        {
            JellyfinEnhancedController.ClearAllSeerrCachesOnConfigChange();
            Plugin.Plugin.Configuration.JellyseerrEnabled = true;
            Plugin.Plugin.Configuration.JellyseerrAutoImportUsers = false;
            Plugin.Plugin.Configuration.JellyseerrUrls = "http://private-seerr.invalid";
            Plugin.Plugin.Configuration.JellyseerrApiKey = "test-secret";
            Plugin.Plugin.Configuration.SpoilerAutoEnableOnSeerrRequest = false;
            Transport = new IntegrationTransport(async (request, ct) =>
            {
                var path = request.RequestUri!.PathAndQuery;
                var body = request.Content == null ? null : await request.Content.ReadAsStringAsync();
                var user = request.Headers.TryGetValues("X-Api-User", out var values) ? values.Single() : null;
                Calls.Enqueue((path, request.Method.Method, user, body));
                Assert.Equal("test-secret", Assert.Single(request.Headers.GetValues("X-Api-Key")));
                if (path.StartsWith("/api/v1/user?")) return IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] {
                    new { id = 27, jellyfinUserId = UserId.ToString("N"), permissions = (int)Permissions },
                    new { id = 38, jellyfinUserId = OtherUserId.ToString("N"), permissions = (int)Permissions }
                } }));
                await Hold(request);
                return ReplyAsync != null ? await ReplyAsync(request, ct) : Reply(request);
            });
            var users = Mock.Of<IUserManager>();
            var server = Mock.Of<IServerConfigurationManager>(s => s.Configuration == new MediaBrowser.Model.Configuration.ServerConfiguration());
            var filter = new SeerrParentalFilter(Transport, users, Mock.Of<ILocalizationManager>(), server, Plugin.Core.Logger);
            var list = new List<object> { Transport, users, filter, Plugin.Core.Manager };
            if (extraServices != null) list.AddRange(extraServices(this, users));
            services = list.ToArray();
            Controller = ApiAssetTests.Controller(Plugin.Core, services);
            SetUser(UserId);
        }
        public void SetUser(Guid user, bool admin = false) => SetUser(Controller, user, admin);
        // Another request to the same plugin, for calls that overlap the main controller's.
        public JellyfinEnhancedController NewController(Guid user, bool admin = false)
        {
            var controller = ApiAssetTests.Controller(Plugin.Core, services);
            SetUser(controller, user, admin);
            return controller;
        }
        private static void SetUser(JellyfinEnhancedController controller, Guid user, bool admin) => controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([
            new Claim("Jellyfin-UserId", user.ToString()), new Claim(ClaimTypes.Role, admin ? "Administrator" : "User")], "test"));
        public void Dispose() { Transport.Dispose(); JellyfinEnhancedController.ClearAllSeerrCachesOnConfigChange(); Plugin.Dispose(); }
    }
    private static JsonElement Body(string json) => JsonSerializer.Deserialize<JsonElement>(json);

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

    // Seerr 3.4/3.5 and Jellyseerr 2.7 let only their admins read override rules (GET /api/v1/overrideRule is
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

    [Theory]
    [InlineData("all", "filter=all")]
    [InlineData("pending", "filter=pending")]
    [InlineData("all&requestedBy=1&sort=modified", "filter=all%26requestedBy%3D1%26sort%3Dmodified")]
    [InlineData("all#x", "filter=all%23x")]
    public async Task RequestListFilterReachesSeerrAsOneValue(string filter, string expected)
    {
        using var f = new SeerrFixture { Reply = _ => IntegrationTransport.Response("{\"results\":[]}") };
        Assert.IsType<ContentResult>(await f.Controller.GetJellyseerrRequests(filter: filter));
        var call = Assert.Single(f.Calls, c => c.Path.StartsWith("/api/v1/request"));
        Assert.Equal("/api/v1/request?take=500&skip=0&" + expected, call.Path);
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
        f.Reply = request => IntegrationTransport.Response(JsonSerializer.Serialize(new { sequence = ++sequence, user = request.Headers.GetValues("X-Api-User").Single() }));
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
    public async Task ResponseCacheSharesOnlyPublicPathsSkipsMutableOnesAndFollowsTheSwitchAndConfigSaves()
    {
        using var f = new SeerrFixture();
        var sequence = 0;
        f.Reply = _ => IntegrationTransport.Response(JsonSerializer.Serialize(new { sequence = ++sequence }));
        int Upstream(string path) => f.Calls.Count(c => c.Path == path);

        // A public path is fetched once for everyone, a per-user one once per user.
        var genres = Assert.IsType<ContentResult>(await f.Controller.GetTmdbTvGenres()).Content;
        var movie = Assert.IsType<ContentResult>(await f.Controller.GetMovie(603)).Content;
        Assert.Equal(movie, Assert.IsType<ContentResult>(await f.Controller.GetMovie(603)).Content);
        f.SetUser(f.OtherUserId);
        Assert.Equal(genres, Assert.IsType<ContentResult>(await f.Controller.GetTmdbTvGenres()).Content);
        Assert.NotEqual(movie, Assert.IsType<ContentResult>(await f.Controller.GetMovie(603)).Content);
        Assert.Equal(1, Upstream("/api/v1/genres/tv"));
        Assert.Equal(2, Upstream("/api/v1/movie/603"));

        // Mutable per-user state is never kept.
        await f.Controller.GetJellyseerrWatchlist(1);
        await f.Controller.GetJellyseerrWatchlist(1);
        Assert.Equal(2, Upstream("/api/v1/discover/watchlist?page=1"));

        // A configuration save drops every kept response.
        JellyfinEnhancedController.ClearAllSeerrCachesOnConfigChange();
        Assert.NotEqual(genres, Assert.IsType<ContentResult>(await f.Controller.GetTmdbTvGenres()).Content);
        Assert.Equal(2, Upstream("/api/v1/genres/tv"));

        // With the cache switched off every read goes to Seerr.
        f.Plugin.Plugin.Configuration.JellyseerrDisableCache = true;
        await f.Controller.GetTmdbTvGenres();
        await f.Controller.GetTmdbTvGenres();
        Assert.Equal(4, Upstream("/api/v1/genres/tv"));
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
        using var f = new SeerrFixture { Permissions = permission };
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
        if (write) Assert.IsType<ContentResult>(report);
        else Assert.Equal(403, Assert.IsType<ObjectResult>(report).StatusCode);
        Assert.Equal(read, f.Calls.Any(c => c.Path == "/api/v1/issue/42"));
        Assert.Equal(write, f.Calls.Any(c => c.Path == "/api/v1/issue" && c.Method == "POST"));
        Assert.IsType<BadRequestObjectResult>(await f.Controller.GetJellyseerrIssueById(0));
        Assert.IsType<BadRequestObjectResult>(await f.Controller.GetJellyseerrIssueById(-1));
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
    [InlineData(nameof(JellyfinEnhancedController.GetSeerrFilterLanguages), "jellyseerr/filters/languages")]
    [InlineData(nameof(JellyfinEnhancedController.GetSeerrFilterCertifications), "jellyseerr/filters/certifications/{mediaType}")]
    [InlineData(nameof(JellyfinEnhancedController.GetSeerrFilterWatchProviders), "jellyseerr/filters/watchproviders/{mediaType}")]
    public void DiscoveryFilterListsNeedASignedInUser(string method, string route)
    {
        var action = typeof(JellyfinEnhancedController).GetMethod(method)!;
        Assert.Equal(route, Assert.Single(action.GetCustomAttributes(typeof(HttpGetAttribute), false).Cast<HttpGetAttribute>()).Template);
        Assert.Single(action.GetCustomAttributes(typeof(Microsoft.AspNetCore.Authorization.AuthorizeAttribute), false));
    }

    [Fact]
    public async Task DiscoveryFilterListsAskSeerrOnlyForAKnownTypeAndRegion()
    {
        using var f = new SeerrFixture();
        f.Reply = _ => IntegrationTransport.Response("[]");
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

    private static SeerrFixture GuardedSeerr(out Guid movieId)
    {
        var library = new Mock<ILibraryManager>();
        var movie = new MediaBrowser.Controller.Entities.Movies.Movie { Id = Guid.NewGuid() };
        movie.ProviderIds["Tmdb"] = "603";
        library.Setup(l => l.GetItemById(movie.Id)).Returns(movie);
        movieId = movie.Id;
        var series = new MediaBrowser.Controller.Entities.TV.Series { Id = Guid.NewGuid() };
        series.ProviderIds["Tmdb"] = "1433"; series.ProviderIds["Tvdb"] = "71663";
        library.Setup(l => l.GetItemById(series.Id)).Returns(series);
        var f = new SeerrFixture((fixture, users) =>
        {
            var identities = new RequestIdentityService(Mock.Of<MediaBrowser.Controller.Session.ISessionManager>(), users,
                new SpoilerIdentityService(users, fixture.Plugin.Core.Logger), fixture.Plugin.Core.Logger);
            var resolver = new SpoilerUserResolver(fixture.Plugin.Core.Manager, library.Object, fixture.Plugin.Core.Logger, identities);
            return [fixture.Plugin.Core.Manager, resolver, new IntegrationCalendarTests.CalendarDatabase(), new SpoilerSeerrRedactor(resolver, library.Object, users, Mock.Of<IUserDataManager>(), new SpoilerNextUnwatchedService(library.Object, users, Mock.Of<IUserDataManager>(), fixture.Plugin.Core.Logger)), new TmdbResponseCache(new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response(TmdbBody))), TimeProvider.System)];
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
        var ok = Assert.IsType<OkObjectResult>(await f.Controller.GetMdblistRatings("movie", "603", CancellationToken.None));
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
        var ok = Assert.IsType<OkObjectResult>(f.Controller.GetSpoilerMovieScope(movieId.ToString("N")));
        Assert.True(Body(JsonSerializer.Serialize(ok.Value)).GetProperty("inScope").GetBoolean());
        f.SetUser(f.OtherUserId);
        var other = Assert.IsType<OkObjectResult>(f.Controller.GetSpoilerMovieScope(movieId.ToString("N")));
        Assert.False(Body(JsonSerializer.Serialize(other.Value)).GetProperty("inScope").GetBoolean());
        Assert.IsType<BadRequestObjectResult>(f.Controller.GetSpoilerMovieScope("not-a-guid"));
        Assert.IsType<BadRequestObjectResult>(f.Controller.GetSpoilerMovieScope(Guid.Empty.ToString("N")));
    }

    private static JsonElement Rows(IActionResult result, string name) => JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value).GetProperty(name);

    // The Downloads caches are shared between users, so a guard can only be applied on the way out.
    [Fact]
    public async Task DownloadsHideGuardedEpisodeTitlesPerUserOverTheSharedCache()
    {
        using var f = GuardedSeerr(out _);
        f.Reply = _ => IntegrationTransport.Response("{\"records\":[{\"id\":1,\"series\":{\"title\":\"Show\",\"tvdbId\":71663},\"episode\":{\"seasonNumber\":2,\"episodeNumber\":5,\"title\":\"Secret title\"},\"status\":\"downloading\",\"size\":100,\"sizeleft\":50}]}");
        f.SetUser(f.UserId, admin: true);
        var guarded = Rows(await f.Controller.GetDownloadQueue(), "items")[0];
        Assert.Equal("S02E05", guarded.GetProperty("subtitle").GetString());
        Assert.Equal("Show", guarded.GetProperty("title").GetString());
        f.SetUser(f.OtherUserId, admin: true);
        Assert.Equal("S02E05 - Secret title", Rows(await f.Controller.GetDownloadQueue(), "items")[0].GetProperty("subtitle").GetString());
        f.SetUser(f.UserId, admin: true);
        Assert.Equal("S02E05", Rows(await f.Controller.GetDownloadQueue(), "items")[0].GetProperty("subtitle").GetString());
    }

    // A finished transfer the arr refuses to import, or one it flags as an error, is not "Completed".
    [Fact]
    public async Task DownloadsReportBlockedAndErroredImportsAsWarnings()
    {
        using var f = GuardedSeerr(out _);
        f.Reply = _ => IntegrationTransport.Response("{\"records\":["
            + "{\"id\":1,\"series\":{\"title\":\"A\",\"tvdbId\":1},\"episode\":{\"seasonNumber\":1,\"episodeNumber\":1},\"status\":\"completed\",\"trackedDownloadState\":\"importBlocked\",\"trackedDownloadStatus\":\"ok\",\"size\":100,\"sizeleft\":0},"
            + "{\"id\":2,\"series\":{\"title\":\"B\",\"tvdbId\":2},\"episode\":{\"seasonNumber\":1,\"episodeNumber\":2},\"status\":\"completed\",\"trackedDownloadState\":\"importPending\",\"trackedDownloadStatus\":\"error\",\"size\":100,\"sizeleft\":0},"
            + "{\"id\":3,\"series\":{\"title\":\"C\",\"tvdbId\":3},\"episode\":{\"seasonNumber\":1,\"episodeNumber\":3},\"status\":\"completed\",\"trackedDownloadState\":\"importPending\",\"trackedDownloadStatus\":\"ok\",\"size\":100,\"sizeleft\":0},"
            + "{\"id\":4,\"series\":{\"title\":\"D\",\"tvdbId\":4},\"episode\":{\"seasonNumber\":1,\"episodeNumber\":4},\"status\":\"downloading\",\"trackedDownloadState\":\"downloading\",\"trackedDownloadStatus\":\"ok\",\"size\":100,\"sizeleft\":50},"
            + "{\"id\":5,\"series\":{\"title\":\"E\",\"tvdbId\":5},\"episode\":{\"seasonNumber\":1,\"episodeNumber\":5},\"status\":\"completed\",\"trackedDownloadState\":\"failedPending\",\"trackedDownloadStatus\":\"error\",\"size\":100,\"sizeleft\":0}"
            + "]}");
        f.SetUser(f.UserId, admin: true);
        var items = Rows(await f.Controller.GetDownloadQueue(), "items");
        var byTitle = new Dictionary<string, string?>();
        for (var i = 0; i < items.GetArrayLength() && i < 16; i++)
            byTitle[items[i].GetProperty("title").GetString()!] = items[i].GetProperty("status").GetString();
        Assert.Equal("warning", byTitle["A"]);
        Assert.Equal("warning", byTitle["B"]);
        Assert.Equal("importing", byTitle["C"]);
        Assert.Equal("downloading", byTitle["D"]);
        Assert.Equal("failed", byTitle["E"]);
    }

    [Fact]
    public async Task HistoryHidesGuardedEpisodeTitlesAndLeavesOtherRowsWhole()
    {
        using var f = GuardedSeerr(out _);
        f.Plugin.Plugin.Configuration.DownloadsShowHistory = true;
        f.Reply = _ => IntegrationTransport.Response("{\"records\":["
            + "{\"eventType\":\"downloadFolderImported\",\"date\":\"2026-11-01T00:00:00Z\",\"downloadId\":\"a\",\"series\":{\"title\":\"Show\",\"tvdbId\":71663},\"episode\":{\"seasonNumber\":2,\"episodeNumber\":5,\"title\":\"Secret title\"}},"
            + "{\"eventType\":\"downloadFolderImported\",\"date\":\"2026-10-01T00:00:00Z\",\"downloadId\":\"b\",\"series\":{\"title\":\"Other\",\"tvdbId\":7},\"episode\":{\"seasonNumber\":1,\"episodeNumber\":1,\"title\":\"Open title\"}}]}");
        f.SetUser(f.UserId, admin: true);
        var rows = Rows(await f.Controller.GetDownloadHistory(), "items");
        Assert.Equal("S02E05", rows[0].GetProperty("subtitle").GetString());
        Assert.Equal("S01E01 - Open title", rows[1].GetProperty("subtitle").GetString());
        Assert.False(string.IsNullOrEmpty(rows[0].GetProperty("date").GetString()));
    }

    [Fact]
    public async Task CalendarHidesGuardedEpisodeTitlesAndKeepsTheirDates()
    {
        using var f = GuardedSeerr(out _);
        f.Plugin.Plugin.Configuration.CalendarFilterByLibraryAccess = false;
        f.Reply = _ => IntegrationTransport.Response("[{\"id\":1,\"seriesId\":3,\"seasonNumber\":2,\"episodeNumber\":5,\"title\":\"Secret title\",\"overview\":\"Secret plot\",\"airDateUtc\":\"2026-11-10T00:00:00Z\",\"series\":{\"title\":\"Show\",\"tvdbId\":71663}},"
            + "{\"id\":2,\"seriesId\":4,\"seasonNumber\":1,\"episodeNumber\":1,\"title\":\"Open title\",\"airDateUtc\":\"2026-11-10T00:00:00Z\",\"series\":{\"title\":\"Other\",\"tvdbId\":7}}]");
        f.Controller.Request.QueryString = new Microsoft.AspNetCore.Http.QueryString("?start=2026-11-01&end=2026-11-30");
        var events = Rows(await f.Controller.GetCalendarEvents(), "events").EnumerateArray().ToList();
        var guarded = events.Single(e => e.GetProperty("title").GetString() == "Show");
        Assert.Equal("S02E05", guarded.GetProperty("subtitle").GetString());
        Assert.False(string.IsNullOrEmpty(guarded.GetProperty("releaseDate").GetString()));
        Assert.Equal("S01E01 - Open title", events.Single(e => e.GetProperty("title").GetString() == "Other").GetProperty("subtitle").GetString());
    }

    [Fact]
    public async Task RequestRowsHideGuardedDatesWhileComingSoonStillWorks()
    {
        using var f = GuardedSeerr(out _);
        const string Requests = "{\"pageInfo\":{\"results\":1},\"results\":[{\"id\":1,\"type\":\"tv\",\"status\":2,\"createdAt\":\"2026-01-01T00:00:00Z\",\"media\":{\"tmdbId\":1433,\"tvdbId\":71663,\"status\":4},\"requestedBy\":{\"displayName\":\"A\"}}]}";
        const string Show = "{\"name\":\"Show\",\"firstAirDate\":\"2005-02-06\",\"posterPath\":\"/p.jpg\",\"nextEpisodeToAir\":{\"airDate\":\"2099-01-01\"}}";
        f.Reply = request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/api/v1/tv/1433" ? Show : Requests);
        f.SetUser(f.UserId, admin: true);
        var row = Rows(await f.Controller.GetRequests(), "requests")[0];
        Assert.Equal(JsonValueKind.Null, row.GetProperty("nextAirDate").ValueKind);
        Assert.Equal(JsonValueKind.Null, row.GetProperty("initialAirDate").ValueKind);
        Assert.True(row.GetProperty("isComingSoon").GetBoolean());
        Assert.Equal("Show", row.GetProperty("title").GetString());
        f.SetUser(f.OtherUserId, admin: true);
        Assert.Equal("2099-01-01", Rows(await f.Controller.GetRequests(), "requests")[0].GetProperty("nextAirDate").GetString());
    }

    private const string ShowRequest = "{\"pageInfo\":{\"results\":1},\"results\":[{\"id\":1,\"type\":\"tv\",\"status\":2,\"createdAt\":\"2026-01-01T00:00:00Z\",\"media\":{\"tmdbId\":1433,\"tvdbId\":71663,\"status\":4},\"requestedBy\":{\"displayName\":\"A\"}}]}";

    private static void Sonarr(SeerrFixture f, params string[] hosts) => f.Plugin.Plugin.Configuration.SonarrInstances =
        JsonSerializer.Serialize(hosts.Select(h => new { Name = h, Url = $"http://{h}.invalid", ApiKey = "test-secret", Enabled = true }));

    private static HttpResponseMessage ShowReply(HttpRequestMessage request, Func<string, HttpResponseMessage> sonarr) => request.RequestUri!.AbsolutePath switch
    {
        "/api/v3/series" => sonarr(request.RequestUri.Host),
        "/api/v1/tv/1433" => IntegrationTransport.Response("{\"name\":\"Show\",\"nextEpisodeToAir\":{\"airDate\":\"2099-04-26\"}}"),
        _ => IntegrationTransport.Response(ShowRequest)
    };

    [Theory]
    [InlineData("[{\"tvdbId\":71663,\"nextAiring\":\"2099-04-27T01:00:00Z\"}]", 200, 1)]
    [InlineData("[]", 200, 1)]
    [InlineData("{}", 500, 2)] // a failed read is asked for again
    [InlineData("{\"message\":\"unexpected\"}", 200, 2)]
    public async Task SonarrsSeriesListIsReadOnceForLoadsInARow(string series, int status, int reads)
    {
        using var f = GuardedSeerr(out _);
        Sonarr(f, "sonarr");
        f.Reply = request => ShowReply(request, _ => IntegrationTransport.Response(series, status));
        f.SetUser(f.OtherUserId, admin: true);
        var first = Rows(await f.Controller.GetRequests(), "requests")[0].GetProperty("nextAirDate").GetString();
        Assert.Equal(first, Rows(await f.Controller.GetRequests(), "requests")[0].GetProperty("nextAirDate").GetString());
        Assert.Equal(reads, f.Calls.Count(c => c.Path == "/api/v3/series"));
        // Another instance is never answered from this one's list.
        Sonarr(f, "other");
        await f.Controller.GetRequests();
        Assert.Equal(reads + 1, f.Calls.Count(c => c.Path == "/api/v3/series"));
    }

    [Theory]
    [InlineData("[{\"tvdbId\":71663,\"nextAiring\":\"2099-04-27T01:00:00Z\"}]", "2099-04-27T01:00:00Z")]
    [InlineData("[{\"tvdbId\":71663,\"nextAiring\":\"2099-04-26T21:00:00-04:00\"}]", "2099-04-27T01:00:00Z")]
    [InlineData("[{\"tvdbId\":7,\"nextAiring\":\"2099-04-27T01:00:00Z\"}]", "2099-04-26")] // Sonarr lacks the show
    [InlineData("[{\"tvdbId\":71663}]", "2099-04-26")] // nothing monitored still to air
    [InlineData("{\"message\":\"unexpected\"}", "2099-04-26")]
    [InlineData(null, "2099-04-26")] // Sonarr down
    public async Task RequestRowsTakeTheNextAirTimeFromSonarrElseKeepTmdbsDate(string? series, string expected)
    {
        using var f = GuardedSeerr(out _);
        Sonarr(f, "sonarr");
        f.Reply = request => ShowReply(request, _ => series == null ? IntegrationTransport.Response("{}", 500) : IntegrationTransport.Response(series));
        f.SetUser(f.OtherUserId, admin: true);
        var row = Rows(await f.Controller.GetRequests(), "requests")[0];
        Assert.Equal(expected, row.GetProperty("nextAirDate").GetString());
        Assert.True(row.GetProperty("isComingSoon").GetBoolean());
        // Spoiler Guard hides Sonarr's time as it does TMDB's date.
        f.SetUser(f.UserId, admin: true);
        Assert.Equal(JsonValueKind.Null, Rows(await f.Controller.GetRequests(), "requests")[0].GetProperty("nextAirDate").ValueKind);
    }

    [Fact]
    public async Task RequestRowsTakeTheEarliestAirTimeAcrossSonarrsAndAskNoneWhenNoneIsConnected()
    {
        using var f = GuardedSeerr(out _);
        Sonarr(f, "later", "sooner");
        f.Reply = request => ShowReply(request, host => IntegrationTransport.Response(
            "[{\"tvdbId\":71663,\"nextAiring\":\"2099-0" + (host == "sooner.invalid" ? "5" : "6") + "-01T01:00:00Z\"}]"));
        f.SetUser(f.OtherUserId, admin: true);
        Assert.Equal("2099-05-01T01:00:00Z", Rows(await f.Controller.GetRequests(), "requests")[0].GetProperty("nextAirDate").GetString());

        Sonarr(f);
        f.Calls.Clear();
        Assert.Equal("2099-04-26", Rows(await f.Controller.GetRequests(), "requests")[0].GetProperty("nextAirDate").GetString());
        Assert.DoesNotContain(f.Calls, c => c.Path.StartsWith("/api/v3/"));
    }

    private static string Country(string iso, params (int Type, string Date)[] dates) => JsonSerializer.Serialize(new
    {
        iso_3166_1 = iso,
        release_dates = dates.Select(d => new { type = d.Type, release_date = d.Date + "T00:00:00.000Z" })
    });

    private static async Task<string?> DigitalDate(SeerrFixture f) =>
        Rows(await f.Controller.GetRequests(), "requests")[0].GetProperty("digitalReleaseDate").GetString();

    // FR comes first and is earliest, so neither TMDB's order nor "earliest anywhere" can pass for the region order.
    [Theory]
    [InlineData("GB", "2026-03-01")]
    [InlineData(" gb ", "2026-03-01")]
    [InlineData("DE", "2026-02-01")] // listed without a digital date: US
    [InlineData("JP", "2026-02-01")] // not listed: US
    [InlineData("", "2026-02-01")]
    public async Task RequestRowsTakeTheDigitalDateOfTheConfiguredRegionThenUs(string region, string expected)
    {
        using var f = GuardedSeerr(out _);
        f.Plugin.Plugin.Configuration.DEFAULT_REGION = region;
        var movie = "{\"title\":\"Film\",\"releases\":{\"results\":["
            + Country("FR", (4, "2026-01-01")) + ","
            + Country("DE", (3, "2025-12-01")) + ","
            + Country("US", (4, "2026-02-01")) + ","
            + Country("GB", (4, "2026-04-01"), (4, "2026-03-01")) + "]}}";
        f.Reply = request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/api/v1/movie/603" ? movie : MovieRequest);
        f.SetUser(f.OtherUserId, admin: true);
        Assert.Equal(expected, await DigitalDate(f));
    }

    [Fact]
    public async Task RequestRowsFallBackToTheFirstCountryWithADigitalDateAndFollowARegionChange()
    {
        using var f = GuardedSeerr(out _);
        f.Plugin.Plugin.Configuration.DEFAULT_REGION = "GB";
        var movie = "{\"title\":\"Film\",\"releases\":{\"results\":["
            + Country("GB", (3, "2025-12-01")) + ","
            + Country("US", (5, "2025-12-02")) + ","
            + Country("FR", (4, "2026-05-01")) + ","
            + Country("DE", (4, "2026-01-01")) + "]}}";
        f.Reply = request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/api/v1/movie/603" ? movie : MovieRequest);
        f.SetUser(f.OtherUserId, admin: true);
        Assert.Equal("2026-05-01", await DigitalDate(f));

        // The cached answer for GB is not reused for DE.
        f.Plugin.Plugin.Configuration.DEFAULT_REGION = "DE";
        Assert.Equal("2026-01-01", await DigitalDate(f));
    }

    [Theory]
    [InlineData("ie", false, "{}", "2026-02-01")]                      // the user's own country beats the admin's
    [InlineData("", false, "{}", "2026-01-01")]                        // none picked: the admin's
    [InlineData("Ireland", false, "{}", "2026-01-01")]                 // not a country code: the admin's
    [InlineData("IE", false, "{\"streamingRegion\":\"FR\"}", "2026-02-01")] // Seerr's counts only when the admin follows it
    [InlineData("IE", true, "{\"streamingRegion\":\"FR\"}", "2026-03-01")]
    [InlineData("IE", true, null, "2026-02-01")]                       // Seerr unreadable: the user's own
    public async Task RequestRowsTakeTheDigitalDateOfTheUsersRegion(string picked, bool followSeerr, string? seerrSettings, string expected)
    {
        using var f = GuardedSeerr(out _);
        f.Plugin.Plugin.Configuration.DEFAULT_REGION = "IN";
        f.Plugin.Plugin.Configuration.ElsewhereUseSeerrRegion = followSeerr;
        f.Plugin.Core.Manager.SaveUserConfiguration(f.OtherUserId.ToString("N"), "elsewhere.json",
            new Jellyfin.Plugin.JellyfinEnhanced.Configuration.ElsewhereSettings { Region = picked });
        var movie = "{\"title\":\"Film\",\"releases\":{\"results\":["
            + Country("IN", (4, "2026-01-01")) + ","
            + Country("IE", (4, "2026-02-01")) + ","
            + Country("FR", (4, "2026-03-01")) + "]}}";
        f.Reply = request => request.RequestUri!.AbsolutePath switch
        {
            "/api/v1/movie/603" => IntegrationTransport.Response(movie),
            "/api/v1/request" => IntegrationTransport.Response(MovieRequest),
            _ => seerrSettings == null ? IntegrationTransport.Response("{}", 500) : IntegrationTransport.Response(seerrSettings)
        };
        f.SetUser(f.OtherUserId, admin: true);
        Assert.Equal(expected, await DigitalDate(f));

        // Dropping the pick takes effect on the next load, cached lookups notwithstanding.
        f.Plugin.Core.Manager.SaveUserConfiguration(f.OtherUserId.ToString("N"), "elsewhere.json",
            new Jellyfin.Plugin.JellyfinEnhanced.Configuration.ElsewhereSettings());
        Assert.Equal(followSeerr && seerrSettings != null ? "2026-03-01" : "2026-01-01", await DigitalDate(f));
    }

    private const string MovieRequest = "{\"pageInfo\":{\"results\":1},\"results\":[{\"id\":1,\"type\":\"movie\",\"status\":2,\"media\":{\"tmdbId\":603,\"status\":3},\"requestedBy\":{\"displayName\":\"A\"}}]}";

    // Seerr request 5 belongs to Seerr user 27 (f.UserId); request 6 to user 38 (f.OtherUserId).
    private static Func<HttpRequestMessage, HttpResponseMessage> RequestOwners(int getStatus = 200, int deleteStatus = 204) => request =>
    {
        if (request.Method == HttpMethod.Delete) return new HttpResponseMessage((System.Net.HttpStatusCode)deleteStatus);
        if (getStatus != 200) return IntegrationTransport.Response("{\"message\":\"Request not found.\"}", getStatus);
        var owner = request.RequestUri!.AbsolutePath.EndsWith("/5") ? 27 : 38;
        return IntegrationTransport.Response(JsonSerializer.Serialize(new { id = 1, status = 2, requestedBy = new { id = owner } }));
    };

    private static int Status(IActionResult result) => result switch
    {
        OkObjectResult => 200,
        ObjectResult o => o.StatusCode ?? 200,
        StatusCodeResult s => s.StatusCode,
        _ => 0
    };

    // Seerr's edit-request validator requires mediaType and rejects null numbers and strings (#1122).
    [Theory]
    [InlineData("movie", "{\"mediaType\":\"movie\",\"serverId\":0,\"tags\":[],\"userId\":38}")]
    [InlineData("tv", "{\"mediaType\":\"tv\",\"serverId\":0,\"tags\":[],\"userId\":38,\"seasons\":[2]}")]
    public async Task ApprovingWithOptionsSendsSeerrTheMediaTypeAndNoNulls(string type, string expected)
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.MANAGE_REQUESTS };
        f.Reply = request => IntegrationTransport.Response(request.Method != HttpMethod.Get ? "{}"
            : "{\"type\":\"" + type + "\",\"requestedBy\":{\"id\":38},\"serverId\":null,\"profileId\":null,\"rootFolder\":null,\"languageProfileId\":null,\"tags\":null,\"seasons\":[{\"seasonNumber\":2}]}");
        var body = System.Text.Encoding.UTF8.GetBytes("{\"serverId\":0}");
        f.Controller.Request.Path = "/JellyfinEnhanced/arr/requests/6/approve";
        f.Controller.Request.Body = new MemoryStream(body);
        f.Controller.Request.ContentLength = body.Length;
        Assert.Equal(200, Status(await f.Controller.ActOnRequest(6)));
        Assert.Equal(expected, Assert.Single(f.Calls, c => c.Method == "PUT").Body);
        Assert.Single(f.Calls, c => c.Path == "/api/v1/request/6/approve");
    }

    [Fact]
    public async Task ARequesterRemovesTheirOwnApprovedRequestWithoutManagePermission()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST, Reply = RequestOwners() };
        Assert.Equal(200, Status(await f.Controller.RemoveRequest(5)));
        var delete = Assert.Single(f.Calls, c => c.Method == "DELETE");
        Assert.Equal("/api/v1/request/5", delete.Path);
        // Sent as the Seerr admin: Seerr itself would refuse an owner's approved request.
        Assert.Null(delete.User);
    }

    [Fact]
    public async Task SomeoneElsesRequestNeedsManagePermission()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST, Reply = RequestOwners() };
        Assert.Equal(403, Status(await f.Controller.RemoveRequest(6)));
        Assert.DoesNotContain(f.Calls, c => c.Method == "DELETE");

        f.Permissions = JellyseerrPermission.REQUEST | JellyseerrPermission.MANAGE_REQUESTS;
        JellyfinEnhancedController.ClearAllSeerrCachesOnConfigChange();
        Assert.Equal(200, Status(await f.Controller.RemoveRequest(6)));
        Assert.Single(f.Calls, c => c.Method == "DELETE" && c.Path == "/api/v1/request/6");
    }

    [Fact]
    public async Task AJellyfinAdminRemovesAnyRequest()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.NONE, Reply = RequestOwners() };
        f.SetUser(f.UserId, admin: true);
        Assert.Equal(200, Status(await f.Controller.RemoveRequest(6)));
        Assert.Single(f.Calls, c => c.Method == "DELETE");
    }

    [Fact]
    public async Task ARequestDeletedBetweenTheReadAndTheDeleteCountsAsRemoved()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST, Reply = RequestOwners(deleteStatus: 404) };
        Assert.Equal(200, Status(await f.Controller.RemoveRequest(5)));
    }

    [Fact]
    public async Task AMissingRequestCountsAsRemovedForManagersOnly()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST | JellyseerrPermission.MANAGE_REQUESTS, Reply = RequestOwners(getStatus: 404) };
        Assert.Equal(200, Status(await f.Controller.RemoveRequest(5)));

        // A plain user gets the answer they would get for someone else's request, so the ids
        // of existing requests cannot be probed.
        f.Permissions = JellyseerrPermission.REQUEST;
        JellyfinEnhancedController.ClearAllSeerrCachesOnConfigChange();
        Assert.Equal(403, Status(await f.Controller.RemoveRequest(5)));
        Assert.DoesNotContain(f.Calls, c => c.Method == "DELETE");
    }

    [Fact]
    public async Task AFailedDeleteIsReported()
    {
        using var f = new SeerrFixture { Reply = RequestOwners(deleteStatus: 500) };
        Assert.NotEqual(200, Status(await f.Controller.RemoveRequest(5)));
    }

    [Fact]
    public async Task AnUnlinkedUserCannotRemoveRequests()
    {
        using var f = new SeerrFixture { Reply = RequestOwners() };
        f.SetUser(Guid.NewGuid());
        Assert.Equal(404, Status(await f.Controller.RemoveRequest(5)));
        Assert.DoesNotContain(f.Calls, c => c.Method == "DELETE");
    }

    [Theory]
    [InlineData(JellyseerrPermission.REQUEST, false, true, false)]
    [InlineData(JellyseerrPermission.REQUEST | JellyseerrPermission.MANAGE_REQUESTS, false, true, true)]
    [InlineData(JellyseerrPermission.NONE, true, true, true)]
    public async Task RequestRowsSayWhichRequestsTheCallerMayRemove(JellyseerrPermission permissions, bool admin, bool own, bool others)
    {
        using var f = GuardedSeerr(out _);
        f.Permissions = permissions;
        const string Requests = "{\"pageInfo\":{\"results\":2},\"results\":["
            + "{\"id\":5,\"type\":\"movie\",\"status\":2,\"media\":{\"tmdbId\":603,\"status\":5},\"requestedBy\":{\"id\":27,\"displayName\":\"Me\"}},"
            + "{\"id\":6,\"type\":\"movie\",\"status\":2,\"media\":{\"tmdbId\":604,\"status\":5},\"requestedBy\":{\"id\":38,\"displayName\":\"Them\"}}]}";
        f.Reply = request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/api/v1/request" ? Requests : TmdbBody);
        f.SetUser(f.UserId, admin);
        var rows = Rows(await f.Controller.GetRequests(), "requests").EnumerateArray().ToList();
        Assert.Equal(own, rows.Single(r => r.GetProperty("id").GetInt32() == 5).GetProperty("canRemove").GetBoolean());
        Assert.Equal(others, rows.Single(r => r.GetProperty("id").GetInt32() == 6).GetProperty("canRemove").GetBoolean());
    }

    // Seerr keeps the 4K copy's state and library item apart from the HD copy's.
    [Theory]
    [InlineData(true, "\"status\":1,\"status4k\":5,\"jellyfinMediaId4k\":\"uhd\"", "Available", "uhd")]
    [InlineData(true, "\"status\":5,\"status4k\":1,\"jellyfinMediaId\":\"hd\"", "Completed", null)]
    [InlineData(false, "\"status\":1,\"status4k\":5,\"jellyfinMediaId4k\":\"uhd\"", "Completed", null)]
    [InlineData(false, "\"status\":5,\"status4k\":1,\"jellyfinMediaId\":\"hd\"", "Available", "hd")]
    public async Task RequestRowsReadTheStateOfTheRequestedQuality(bool is4k, string media, string status, string? item)
    {
        using var f = GuardedSeerr(out _);
        var requests = "{\"pageInfo\":{\"results\":1},\"results\":[{\"id\":5,\"type\":\"movie\",\"status\":5,\"is4k\":"
            + (is4k ? "true" : "false") + ",\"media\":{\"tmdbId\":603," + media + "},\"requestedBy\":{\"id\":27}}]}";
        f.Reply = request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/api/v1/request" ? requests : TmdbBody);
        f.SetUser(f.UserId, admin: true);
        var row = Rows(await f.Controller.GetRequests(), "requests")[0];
        Assert.Equal(status, row.GetProperty("mediaStatus").GetString());
        Assert.Equal(item, row.GetProperty("jellyfinMediaId").GetString());
        Assert.Equal(is4k, row.GetProperty("is4k").GetBoolean());
    }

    // The orphan answers are cached process-wide for 5 minutes, so each test asks about its own titles.
    private static int nextTitleId = 930_000;
    private static int NewTitleId() => Interlocked.Add(ref nextTitleId, 10);
    private static int NewTitleIds(int count) => Interlocked.Add(ref nextTitleId, count + 10) - count;

    private static void WithArrInstances(SeerrFixture f)
    {
        f.Plugin.Plugin.Configuration.RadarrInstances = JsonSerializer.Serialize(new[] { new { Name = "Radarr", Url = "http://radarr.invalid", ApiKey = "test-secret", Enabled = true } });
        f.Plugin.Plugin.Configuration.SonarrInstances = JsonSerializer.Serialize(new[] { new { Name = "Sonarr", Url = "http://sonarr.invalid", ApiKey = "test-secret", Enabled = true } });
    }

    // A Seerr request page of 45 (20 per page): an approved movie and an approved show, both past the
    // 10-minute orphan grace period; a pending movie; and a row without media. Seerr user 27 is the
    // fixture's caller, 38 the other user.
    private static string RequestPage(int movie, int show, int showTvdb, int pending) => "{\"pageInfo\":{\"results\":45},\"results\":["
        + $"{{\"id\":71,\"type\":\"movie\",\"status\":2,\"createdAt\":\"2026-01-01T00:00:00Z\",\"media\":{{\"tmdbId\":{movie},\"mediaType\":\"movie\",\"status\":3}},\"requestedBy\":{{\"id\":27,\"displayName\":\"Me\"}}}},"
        + $"{{\"id\":72,\"type\":\"tv\",\"status\":2,\"createdAt\":\"2026-01-01T00:00:00Z\",\"media\":{{\"tmdbId\":{show},\"tvdbId\":{showTvdb},\"mediaType\":\"tv\",\"status\":3}},\"requestedBy\":{{\"id\":38,\"displayName\":\"Them\"}}}},"
        + $"{{\"id\":73,\"type\":\"movie\",\"status\":1,\"createdAt\":\"2026-01-01T00:00:00Z\",\"media\":{{\"tmdbId\":{pending},\"mediaType\":\"movie\",\"status\":2}},\"requestedBy\":{{\"id\":27}}}},"
        + "{\"id\":74,\"type\":\"movie\",\"status\":2,\"media\":null,\"requestedBy\":{\"id\":27}}]}";

    // Seerr answers the list and the title details; Radarr has every movie, Sonarr no show.
    private static Func<HttpRequestMessage, HttpResponseMessage> RequestUpstream(string page) => request => request.RequestUri!.AbsolutePath switch
    {
        "/api/v1/request" => IntegrationTransport.Response(page),
        var p when p.StartsWith("/api/v1/movie/") => IntegrationTransport.Response("{\"title\":\"Film\",\"releaseDate\":\"2099-05-01\",\"posterPath\":\"/m.jpg\"}"),
        var p when p.StartsWith("/api/v1/tv/") => IntegrationTransport.Response("{\"name\":\"Show\",\"firstAirDate\":\"2020-01-01\",\"posterPath\":\"/t.jpg\",\"nextEpisodeToAir\":{\"airDate\":\"2099-01-01\"}}"),
        "/api/v3/movie" => IntegrationTransport.Response("[{\"hasFile\":false,\"path\":\"/movies/Film\"}]"),
        _ => IntegrationTransport.Response("[]")
    };

    private static JsonElement Answer(IActionResult result) => JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value);
    // One title asked of an *arr instance; a full load also reads Sonarr's whole /api/v3/series list for the next air times.
    private static bool IsOrphanCheck(string path) => path.StartsWith("/api/v3/series?") || path.StartsWith("/api/v3/movie?");
    private static bool IsLookup(string path) => path.StartsWith("/api/v1/movie/") || path.StartsWith("/api/v1/tv/") || path.StartsWith("/api/v3/");

    // What a full request row is built from; unchanged by #23.
    [Fact]
    public async Task FullRequestRowsCarryTitlesDatesAndOrphanState()
    {
        int movie = NewTitleId(), show = movie + 1, tvdb = movie + 2, pending = movie + 3;
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST_VIEW, Reply = RequestUpstream(RequestPage(movie, show, tvdb, pending)) };
        WithArrInstances(f);
        var full = Answer(await f.Controller.GetRequests());
        Assert.Equal(3, full.GetProperty("totalPages").GetInt32());
        Assert.Equal(45, full.GetProperty("totalResults").GetInt32());
        var rows = full.GetProperty("requests").EnumerateArray().ToList();
        Assert.Equal(new[] { 71, 72, 73, 74 }, rows.Select(r => r.GetProperty("id").GetInt32()));
        Assert.Equal(new[] { "Film", "Show", "Film", "Unknown" }, rows.Select(r => r.GetProperty("title").GetString()));
        Assert.Equal("2099-05-01", rows[0].GetProperty("theatricalReleaseDate").GetString());
        Assert.Equal("2099-01-01", rows[1].GetProperty("nextAirDate").GetString());
        Assert.Equal(JsonValueKind.Null, rows[3].GetProperty("tmdbId").ValueKind);
        // Radarr has the movie, Sonarr lacks the show; the pending request and the row without media are not checked.
        Assert.Equal(new[] { false, true, false, false }, rows.Select(r => r.GetProperty("isOrphaned").GetBoolean()));
        Assert.Contains(f.Calls, c => c.Path == $"/api/v3/movie?tmdbId={movie}");
        Assert.Contains(f.Calls, c => c.Path == $"/api/v3/series?tvdbId={tvdb}");
        Assert.DoesNotContain(f.Calls, c => c.Path == $"/api/v3/movie?tmdbId={pending}");
    }

    [Theory]
    [InlineData("processing", new[] { 73, 74 })]
    [InlineData("Processing", new[] { 73, 74 })]
    [InlineData("comingsoon", new[] { 71 })]
    public async Task ProcessingAndComingSoonSplitOneWindowAndLeaveOrphansOut(string filter, int[] ids)
    {
        // Coming Soon holds the movie with a future release that Radarr has; Processing the pending
        // movie and the row without media. The show is orphaned (Sonarr lacks it), so in neither.
        int movie = NewTitleId();
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST_VIEW, Reply = RequestUpstream(RequestPage(movie, movie + 1, movie + 2, movie + 3)) };
        WithArrInstances(f);
        var answer = Answer(await f.Controller.GetRequests(filter: filter));
        Assert.Equal(ids, answer.GetProperty("requests").EnumerateArray().Select(r => r.GetProperty("id").GetInt32()));
        Assert.Equal(ids.Length, answer.GetProperty("totalResults").GetInt32());
        Assert.Single(f.Calls, c => c.Path.StartsWith("/api/v1/request?take=500&skip=0&filter=processing"));
    }

    // A row whose status is not a number fails the whole list.
    private const string UnreadableRequestPage = "{\"pageInfo\":{\"results\":1},\"results\":[{\"id\":1,\"type\":\"movie\",\"status\":\"approved\",\"media\":{\"tmdbId\":603}}]}";

    private static void AssertRequestsFetchFailed(IActionResult answer)
    {
        var result = Assert.IsAssignableFrom<ObjectResult>(answer);
        Assert.Equal(502, result.StatusCode);
        Assert.Contains("requests_fetch_failed", JsonSerializer.Serialize(result.Value));
    }

    [Fact]
    public async Task ARequestRowThatCannotBeReadAnswers502()
    {
        using var f = new SeerrFixture { Reply = _ => IntegrationTransport.Response(UnreadableRequestPage) };
        AssertRequestsFetchFailed(await f.Controller.GetRequests());
    }

    // A show requested season by season has one request row per season, all about the same series.
    private static string SeasonRequests(int show, int tvdb) => "{\"pageInfo\":{\"results\":3},\"results\":["
        + string.Join(",", Enumerable.Range(1, 3).Select(n =>
            $"{{\"id\":{80 + n},\"type\":\"tv\",\"status\":2,\"createdAt\":\"2026-01-0{n}T00:00:00Z\",\"media\":{{\"tmdbId\":{show},\"tvdbId\":{tvdb},\"mediaType\":\"tv\",\"status\":3}},\"requestedBy\":{{\"id\":27}}}}"))
        + "]}";

    [Fact]
    public async Task SeasonRequestsForAShowSonarrLacksAreAllOrphaned()
    {
        int show = NewTitleId(), tvdb = show + 1;
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST_VIEW, Reply = RequestUpstream(SeasonRequests(show, tvdb)) };
        WithArrInstances(f);
        var rows = Rows(await f.Controller.GetRequests(), "requests").EnumerateArray().ToList();
        Assert.Equal(3, rows.Count);
        Assert.All(rows, r => Assert.True(r.GetProperty("isOrphaned").GetBoolean()));
        // Within five minutes the answer is reused, for this and any other title row.
        var asked = f.Calls.Count(c => IsOrphanCheck(c.Path));
        Assert.All(Rows(await f.Controller.GetRequests(), "requests").EnumerateArray(), r => Assert.True(r.GetProperty("isOrphaned").GetBoolean()));
        Assert.Equal(asked, f.Calls.Count(c => IsOrphanCheck(c.Path)));
    }

    // #23: the calendar's Requests filter reads only type and tmdbId of each of the caller's requests.
    // Scopes: own only (no view permission), everyone's, own only (admin setting), own only (asked), administrator asking for own.
    [Theory]
    [InlineData(JellyseerrPermission.REQUEST, false, false, false, true)]
    [InlineData(JellyseerrPermission.REQUEST_VIEW, false, false, false, false)]
    [InlineData(JellyseerrPermission.REQUEST_VIEW, false, false, true, true)]
    [InlineData(JellyseerrPermission.REQUEST_VIEW, false, true, false, true)]
    [InlineData(JellyseerrPermission.NONE, true, true, true, true)]
    public async Task KeysRowsAreTheFullRowsKeysWithoutTitleOrArrLookups(JellyseerrPermission permissions, bool admin, bool userOnly, bool filterByUser, bool ownOnly)
    {
        int movie = NewTitleId(), show = movie + 1, tvdb = movie + 2, pending = movie + 3;
        using var f = new SeerrFixture { Permissions = permissions, Reply = RequestUpstream(RequestPage(movie, show, tvdb, pending)) };
        WithArrInstances(f);
        f.Plugin.Plugin.Configuration.DownloadsFilterByUserRequests = filterByUser;
        f.SetUser(f.UserId, admin);

        var keys = Answer(await f.Controller.GetRequests(userOnly: userOnly, fields: "keys"));
        var keysCalls = f.Calls.Select(c => c.Path).ToList();
        f.Calls.Clear();
        var full = Answer(await f.Controller.GetRequests(userOnly: userOnly));
        var fullCalls = f.Calls.Select(c => c.Path).ToList();

        // The same Seerr page, so the same permission scope.
        var page = Assert.Single(keysCalls, p => p.StartsWith("/api/v1/request"));
        Assert.Equal(Assert.Single(fullCalls, p => p.StartsWith("/api/v1/request")), page);
        Assert.Equal(ownOnly, page.Contains("requestedBy=27"));
        Assert.DoesNotContain(keysCalls, IsLookup);
        // Control: the full rows did look the titles up and ask Radarr and Sonarr about the old approvals.
        Assert.Contains($"/api/v1/movie/{movie}", fullCalls);
        Assert.Contains($"/api/v3/movie?tmdbId={movie}", fullCalls);
        Assert.Contains($"/api/v3/series?tvdbId={tvdb}", fullCalls);

        foreach (var field in new[] { "totalPages", "totalResults", "canApproveRequests" })
            Assert.Equal(full.GetProperty(field).ToString(), keys.GetProperty(field).ToString());
        Assert.Equal(3, keys.GetProperty("totalPages").GetInt32());
        Assert.Equal(45, keys.GetProperty("totalResults").GetInt32());

        var fullRows = full.GetProperty("requests").EnumerateArray().ToList();
        var keyRows = keys.GetProperty("requests").EnumerateArray().ToList();
        Assert.Equal(4, keyRows.Count);
        Assert.Equal(fullRows.Select(r => (r.GetProperty("type").ToString(), r.GetProperty("tmdbId").ToString())),
            keyRows.Select(r => (r.GetProperty("type").ToString(), r.GetProperty("tmdbId").ToString())));
        Assert.All(keyRows, r => Assert.Equal(new[] { "type", "tmdbId" }, r.EnumerateObject().Select(p => p.Name)));
        Assert.Equal(JsonValueKind.Null, keyRows[3].GetProperty("tmdbId").ValueKind);
    }

    [Theory]
    [InlineData("processing")]
    [InlineData("Processing")]
    [InlineData("comingsoon")]
    public async Task ProcessingAndComingSoonAnswerFullRowsEvenWhenAskedForKeys(string filter)
    {
        int movie = NewTitleId();
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST_VIEW, Reply = RequestUpstream(RequestPage(movie, movie + 1, movie + 2, movie + 3)) };
        WithArrInstances(f);
        var full = Answer(await f.Controller.GetRequests(filter: filter));
        var keys = Answer(await f.Controller.GetRequests(filter: filter, fields: "keys"));
        Assert.Equal(full.ToString(), keys.ToString());
        Assert.NotEmpty(keys.GetProperty("requests").EnumerateArray());
        Assert.All(keys.GetProperty("requests").EnumerateArray(), r => Assert.True(r.TryGetProperty("title", out _)));
    }

    [Fact]
    public async Task ARequestRowThatCannotBeReadStillAnswers502AsKeys()
    {
        using var f = new SeerrFixture { Reply = _ => IntegrationTransport.Response(UnreadableRequestPage) };
        AssertRequestsFetchFailed(await f.Controller.GetRequests(fields: "keys"));
    }

    [Fact]
    public async Task AnyOtherFieldsValueAnswersFullRowsAndKeysIgnoresCase()
    {
        int movie = NewTitleId();
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST_VIEW, Reply = RequestUpstream(RequestPage(movie, movie + 1, movie + 2, movie + 3)) };
        var rows = Answer(await f.Controller.GetRequests(fields: "title")).GetProperty("requests");
        Assert.Equal("Film", rows[0].GetProperty("title").GetString());
        var keys = Answer(await f.Controller.GetRequests(fields: "KEYS")).GetProperty("requests");
        Assert.Equal(new[] { "type", "tmdbId" }, keys[0].EnumerateObject().Select(p => p.Name));
    }

    [Fact]
    public async Task SeasonRequestsForOneShowShareOneSonarrLookup()
    {
        int show = NewTitleId(), tvdb = show + 1;
        var upstream = RequestUpstream(SeasonRequests(show, tvdb));
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST_VIEW };
        f.ReplyAsync = async (request, _) =>
        {
            // Sonarr answers slowly enough that every row asks before the first answer is back.
            if (IsOrphanCheck(request.RequestUri!.PathAndQuery)) await Task.Delay(200);
            return upstream(request);
        };
        WithArrInstances(f);
        var rows = Rows(await f.Controller.GetRequests(), "requests").EnumerateArray().ToList();
        Assert.Equal(3, rows.Count);
        Assert.All(rows, r => Assert.True(r.GetProperty("isOrphaned").GetBoolean()));
        Assert.Equal($"/api/v3/series?tvdbId={tvdb}", Assert.Single(f.Calls, c => IsOrphanCheck(c.Path)).Path);
    }

    [Fact]
    public async Task ACallerThatGoesAwayLeavesTheSharedSonarrLookupToTheOthers()
    {
        int show = NewTitleId(), tvdb = show + 1;
        var upstream = RequestUpstream(SeasonRequests(show, tvdb));
        var sonarr = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST_VIEW };
        f.ReplyAsync = async (request, _) =>
        {
            if (IsOrphanCheck(request.RequestUri!.PathAndQuery)) await sonarr.Task;
            return upstream(request);
        };
        WithArrInstances(f);

        using var aborted = new CancellationTokenSource();
        f.Controller.HttpContext.RequestAborted = aborted.Token;
        var leaving = f.Controller.GetRequests();
        var staying = f.NewController(f.OtherUserId).GetRequests();
        for (var waited = 0; !f.Calls.Any(c => IsOrphanCheck(c.Path)) && waited < 10_000; waited += 10)
            await Task.Delay(10);

        // The browser that left gets the error answer an aborted load always got.
        aborted.Cancel();
        Assert.Equal(502, Status(await leaving.WaitAsync(TimeSpan.FromSeconds(10))));
        // The lookup it started keeps going for the other caller.
        sonarr.SetResult();
        var rows = Rows(await staying, "requests").EnumerateArray().ToList();
        Assert.Equal(3, rows.Count);
        Assert.All(rows, r => Assert.True(r.GetProperty("isOrphaned").GetBoolean()));
        Assert.Single(f.Calls, c => IsOrphanCheck(c.Path));

        // And its answer is kept: the next load asks Sonarr nothing.
        f.Controller.HttpContext.RequestAborted = CancellationToken.None;
        Assert.All(Rows(await f.Controller.GetRequests(), "requests").EnumerateArray(), r => Assert.True(r.GetProperty("isOrphaned").GetBoolean()));
        Assert.Single(f.Calls, c => IsOrphanCheck(c.Path));
    }

    // Seerr's list of `count` pending movie requests, one title each from `first` on.
    private static string PendingMovies(int first, int count) => $"{{\"pageInfo\":{{\"results\":{count}}},\"results\":["
        + string.Join(",", Enumerable.Range(0, count).Select(n =>
            $"{{\"id\":{n + 1},\"type\":\"movie\",\"status\":1,\"createdAt\":\"2026-01-01T00:00:00Z\",\"media\":{{\"tmdbId\":{first + n},\"mediaType\":\"movie\",\"status\":2}},\"requestedBy\":{{\"id\":27}}}}"))
        + "]}";

    // Seerr's title-detail answers, counting how many are open at once.
    private sealed class DetailSends
    {
        private int open;
        private int most;
        public int Most => Volatile.Read(ref most);
        public async Task<HttpResponseMessage> Hold(int milliseconds, CancellationToken ct)
        {
            var now = Interlocked.Increment(ref open);
            for (var seen = Volatile.Read(ref most); now > seen; seen = Volatile.Read(ref most))
                if (Interlocked.CompareExchange(ref most, now, seen) == seen) break;
            try
            {
                await Task.Delay(milliseconds, ct);
                return IntegrationTransport.Response("{\"title\":\"Film\",\"releaseDate\":\"2099-05-01\",\"posterPath\":\"/m.jpg\"}");
            }
            finally
            {
                Interlocked.Decrement(ref open);
            }
        }
    }

    // #23: Processing and Coming Soon enrich a 500-request window. At most 16 detail sends go to one Seerr
    // at a time, across overlapping loads, and every title still gets its details.
    [Fact]
    public async Task TitleDetailSendsToOneSeerrStayWithin16AcrossOverlappingLoads()
    {
        int mine = NewTitleIds(30), theirs = NewTitleIds(30);
        var sends = new DetailSends();
        using var f = new SeerrFixture();
        f.ReplyAsync = (request, ct) => request.RequestUri!.AbsolutePath.StartsWith("/api/v1/movie/")
            ? sends.Hold(30, ct)
            : Task.FromResult(IntegrationTransport.Response(PendingMovies(request.RequestUri.Query.Contains("requestedBy=38") ? theirs : mine, 30)));

        var first = f.Controller.GetRequests(take: 200);
        var second = f.NewController(f.OtherUserId).GetRequests(take: 200);
        var loads = new[] { await first, await second };
        Assert.All(loads, load =>
        {
            var rows = Rows(load, "requests").EnumerateArray().ToList();
            Assert.Equal(30, rows.Count);
            Assert.All(rows, r => Assert.Equal("Film", r.GetProperty("title").GetString()));
        });
        Assert.Equal(60, f.Calls.Count(c => c.Path.StartsWith("/api/v1/movie/")));
        Assert.Equal(16, sends.Most);
    }

    // A Seerr whose title details never come back: the load still answers after one client timeout, as
    // when every detail went out at once, not after one per 16 titles, and its rows fall back.
    [Fact]
    public async Task AStalledTitleDetailUpstreamStillAnswersWithinOneTimeout()
    {
        int first = NewTitleIds(40);
        var sends = new DetailSends();
        using var f = new SeerrFixture();
        f.ReplyAsync = (request, ct) => request.RequestUri!.AbsolutePath.StartsWith("/api/v1/movie/")
            ? sends.Hold(Timeout.Infinite, ct)
            : Task.FromResult(IntegrationTransport.Response(PendingMovies(first, 40)));

        var clock = System.Diagnostics.Stopwatch.StartNew();
        var rows = Rows(await f.Controller.GetRequests(take: 200), "requests").EnumerateArray().ToList();
        Assert.InRange(clock.Elapsed, TimeSpan.FromSeconds(14), TimeSpan.FromSeconds(25));
        Assert.Equal(40, rows.Count);
        Assert.All(rows, r => Assert.Equal("Unknown", r.GetProperty("title").GetString()));
        Assert.Equal(16, sends.Most);
    }

    // Seerr's list of `count` approved movie requests, one title each from `first` on, made just now (no
    // orphan check yet).
    private static string ApprovedMovies(int first, int count) => $"{{\"pageInfo\":{{\"results\":{count}}},\"results\":["
        + string.Join(",", Enumerable.Range(0, count).Select(n =>
            $"{{\"id\":{n + 1},\"type\":\"movie\",\"status\":2,\"createdAt\":\"{DateTime.UtcNow:o}\",\"media\":{{\"tmdbId\":{first + n},\"mediaType\":\"movie\",\"status\":3}},\"requestedBy\":{{\"id\":27}}}}"))
        + "]}";

    // A Seerr that answers every title detail, slowly (6 s each, as on a cold cache behind a slow TMDB):
    // the queue behind the 16 sends runs past one client timeout, and every row still gets its title and
    // dates, so every future title stays in Coming Soon, as when the details all went out at once.
    [Fact]
    public async Task ASlowSeerrStillFillsEveryRowOfTheComingSoonWindow()
    {
        int first = NewTitleIds(40);
        var sends = new DetailSends();
        using var f = new SeerrFixture();
        f.ReplyAsync = (request, ct) => request.RequestUri!.AbsolutePath.StartsWith("/api/v1/movie/")
            ? sends.Hold(6000, ct)
            : Task.FromResult(IntegrationTransport.Response(ApprovedMovies(first, 40)));

        var answer = Answer(await f.Controller.GetRequests(take: 200, filter: "comingsoon"));
        var rows = answer.GetProperty("requests").EnumerateArray().ToList();
        Assert.Equal(40, rows.Count);
        Assert.Equal(40, answer.GetProperty("totalResults").GetInt32());
        Assert.All(rows, r =>
        {
            Assert.Equal("Film", r.GetProperty("title").GetString());
            Assert.Equal("2099-05-01", r.GetProperty("theatricalReleaseDate").GetString());
        });
        Assert.Equal(16, sends.Most);
    }

    // One detail send through the gate, as the controller makes it: true when it got a slot and went out.
    // A send that doesn't answer holds its slot for the whole timeout.
    private static async Task<bool> SendThroughGate(JellyfinEnhancedController.SeerrDetailGate gate, TimeSpan timeout, int answersAfterMs)
    {
        if (!await gate.EnterAsync(timeout)) return false;
        var sentAt = Environment.TickCount64;
        try
        {
            if (answersAfterMs < 0)
            {
                await Task.Delay(timeout);
                gate.TimedOut(sentAt);
            }
            else
            {
                await Task.Delay(answersAfterMs);
                gate.Answered();
            }
            return true;
        }
        finally
        {
            gate.Slots.Release();
        }
    }

    private static readonly TimeSpan GateTimeout = TimeSpan.FromSeconds(1);

    // The gate on its own, with a 1 s timeout for the client's 15 s: a queue that drains slowly but steadily
    // runs well past one timeout and every send still goes out, at most 16 at once.
    [Fact]
    public async Task ASlowButAnsweringSeerrLetsEveryQueuedDetailSendGoOut()
    {
        var gate = new JellyfinEnhancedController.SeerrDetailGate();
        var clock = System.Diagnostics.Stopwatch.StartNew();
        var sent = await Task.WhenAll(Enumerable.Range(0, 64).Select(_ => SendThroughGate(gate, GateTimeout, 300)));
        Assert.True(clock.Elapsed > GateTimeout);
        Assert.DoesNotContain(false, sent);
    }

    // One title that never answers, among titles that do, is not a stall: the sends queued when it times
    // out still go out.
    [Fact]
    public async Task OneDetailThatTimesOutAmongAnsweringOnesCutsNoQueuedSend()
    {
        var gate = new JellyfinEnhancedController.SeerrDetailGate();
        var hung = SendThroughGate(gate, GateTimeout, -1);
        var others = Enumerable.Range(0, 79).Select(_ => SendThroughGate(gate, GateTimeout, 300)).ToList();
        Assert.True(await hung);
        Assert.DoesNotContain(false, await Task.WhenAll(others));
    }

    // A stalled Seerr: the queued sends give up when the first 16 time out, not after another timeout each,
    // and sends that arrive after the stall still go out.
    [Fact]
    public async Task QueuedDetailSendsGiveUpWhenSeerrStallsAndLaterOnesStillGoOut()
    {
        var gate = new JellyfinEnhancedController.SeerrDetailGate();
        var clock = System.Diagnostics.Stopwatch.StartNew();
        var sent = await Task.WhenAll(Enumerable.Range(0, 24).Select(_ => SendThroughGate(gate, GateTimeout, -1)));
        Assert.True(clock.Elapsed < GateTimeout * 1.8, $"took {clock.Elapsed}");
        Assert.Equal(16, sent.Count(s => s));
        Assert.DoesNotContain(false, await Task.WhenAll(Enumerable.Range(0, 20).Select(_ => SendThroughGate(gate, GateTimeout, 50))));
    }

    // A guarded caller's rows read the 4K Jellyfin id for Spoiler Guard, so an unreadable one fails the
    // list as keys as it does as full rows; a caller without guards reads it in neither.
    [Fact]
    public async Task AnUnreadable4kJellyfinIdFailsKeysRowsWhereItFailsFullRows()
    {
        int movie = NewTitleId();
        using var f = GuardedSeerr(out _);
        f.Permissions = JellyseerrPermission.REQUEST_VIEW;
        f.Reply = RequestUpstream("{\"pageInfo\":{\"results\":1},\"results\":[{\"id\":1,\"type\":\"movie\",\"status\":1,"
            + $"\"media\":{{\"tmdbId\":{movie},\"mediaType\":\"movie\",\"status\":2,\"jellyfinMediaId4k\":{{\"id\":1}}}},\"requestedBy\":{{\"id\":27}}}}]}}");
        AssertRequestsFetchFailed(await f.Controller.GetRequests());
        AssertRequestsFetchFailed(await f.Controller.GetRequests(fields: "keys"));
        f.SetUser(f.OtherUserId);
        Assert.Single(Rows(await f.Controller.GetRequests(), "requests").EnumerateArray());
        Assert.Single(Rows(await f.Controller.GetRequests(fields: "keys"), "requests").EnumerateArray());
    }

    // A full row reads the media object's own title only when Seerr's details have none, and always for
    // a row it can't look up (no type). Keys rows read it only in the second case.
    [Fact]
    public async Task KeysRowsReadTheMediaTitleOnlyWhereFullRowsAlwaysDo()
    {
        int movie = NewTitleId();
        string Page(string type) => "{\"pageInfo\":{\"results\":1},\"results\":[{\"id\":1," + type + "\"status\":1,"
            + $"\"media\":{{\"tmdbId\":{movie},\"mediaType\":\"movie\",\"status\":2,\"title\":{{\"en\":\"Film\"}}}},\"requestedBy\":{{\"id\":27}}}}]}}";
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST_VIEW, Reply = RequestUpstream(Page("\"type\":\"movie\",")) };
        Assert.Equal("Film", Rows(await f.Controller.GetRequests(), "requests")[0].GetProperty("title").GetString());
        Assert.Equal(movie, Rows(await f.Controller.GetRequests(fields: "keys"), "requests")[0].GetProperty("tmdbId").GetInt32());

        f.Reply = RequestUpstream(Page(""));
        AssertRequestsFetchFailed(await f.Controller.GetRequests());
        AssertRequestsFetchFailed(await f.Controller.GetRequests(fields: "keys"));
    }

    private static int OrphanLookupsInFlight() => ((System.Collections.ICollection)typeof(JellyfinEnhancedController)
        .GetField("OrphanCheckInFlight", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static)!.GetValue(null)!).Count;

    // An admin points Sonarr at another instance while a lookup on the old one runs: a load after the
    // change asks the new instance, and the old answer is not kept for it.
    [Fact]
    public async Task OrphanAnswersFromBeforeASonarrChangeAreNotUsedAfterIt()
    {
        int show = NewTitleId(), tvdb = show + 1;
        var upstream = RequestUpstream(SeasonRequests(show, tvdb));
        var oldSonarr = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST_VIEW };
        f.ReplyAsync = async (request, _) =>
        {
            // The old instance lacks the show, the new one has it.
            if (request.RequestUri!.Host == "sonarr.invalid" && IsOrphanCheck(request.RequestUri.PathAndQuery)) { await oldSonarr.Task; return IntegrationTransport.Response("[]"); }
            if (request.RequestUri!.Host == "sonarr-new.invalid") return IntegrationTransport.Response("[{\"titleSlug\":\"show\",\"path\":\"/tv/Show\"}]");
            return upstream(request);
        };
        WithArrInstances(f);
        var before = f.Controller.GetRequests();
        for (var waited = 0; !f.Calls.Any(c => IsOrphanCheck(c.Path)) && waited < 10_000; waited += 10)
            await Task.Delay(10);

        f.Plugin.Plugin.Configuration.SonarrInstances = JsonSerializer.Serialize(new[] { new { Name = "Sonarr", Url = "http://sonarr-new.invalid", ApiKey = "test-secret", Enabled = true } });
        var after = f.NewController(f.OtherUserId).GetRequests();
        var first = await Task.WhenAny(after, Task.Delay(TimeSpan.FromSeconds(10)));
        oldSonarr.SetResult();
        Assert.Same(after, first);
        Assert.All(Rows(await after, "requests").EnumerateArray(), r => Assert.False(r.GetProperty("isOrphaned").GetBoolean()));
        // The load that started on the old instance keeps its answer.
        Assert.All(Rows(await before, "requests").EnumerateArray(), r => Assert.True(r.GetProperty("isOrphaned").GetBoolean()));

        // The old answer, finished after the change, isn't what the next load gets: it reuses the new one.
        var asked = f.Calls.Count(c => IsOrphanCheck(c.Path));
        Assert.All(Rows(await f.Controller.GetRequests(), "requests").EnumerateArray(), r => Assert.False(r.GetProperty("isOrphaned").GetBoolean()));
        Assert.Equal(asked, f.Calls.Count(c => IsOrphanCheck(c.Path)));
    }

    // A browser that goes away while Seerr answers the title details: its rows start no *arr lookup.
    [Fact]
    public async Task ACallerThatLeftDuringTheTitleLookupStartsNoArrLookup()
    {
        int show = NewTitleId(), tvdb = show + 1;
        var upstream = RequestUpstream(SeasonRequests(show, tvdb));
        using var aborted = new CancellationTokenSource();
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST_VIEW };
        f.ReplyAsync = (request, _) =>
        {
            if (request.RequestUri!.AbsolutePath.StartsWith("/api/v1/tv/")) aborted.Cancel();
            return Task.FromResult(upstream(request));
        };
        WithArrInstances(f);
        f.Controller.HttpContext.RequestAborted = aborted.Token;
        Assert.Equal(502, Status(await f.Controller.GetRequests()));
        await Task.Delay(300);
        Assert.DoesNotContain(f.Calls, c => IsOrphanCheck(c.Path));
    }

    // Sonarr fails a lookup after its only caller left. Nobody saw that unsettled answer, so it isn't
    // kept: the next load asks again (before the lookup was shared, the aborted one cached nothing).
    [Fact]
    public async Task AnUnsettledOrphanCheckEveryCallerLeftIsAskedAgain()
    {
        int show = NewTitleId(), tvdb = show + 1;
        var upstream = RequestUpstream(SeasonRequests(show, tvdb));
        var sonarr = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var failing = true;
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST_VIEW };
        f.ReplyAsync = async (request, _) =>
        {
            if (IsOrphanCheck(request.RequestUri!.PathAndQuery) && failing)
            {
                await sonarr.Task;
                return IntegrationTransport.Response("{}", 503);
            }
            return upstream(request);
        };
        WithArrInstances(f);

        using var aborted = new CancellationTokenSource();
        f.Controller.HttpContext.RequestAborted = aborted.Token;
        var leaving = f.Controller.GetRequests();
        for (var waited = 0; !f.Calls.Any(c => IsOrphanCheck(c.Path)) && waited < 10_000; waited += 10)
            await Task.Delay(10);
        aborted.Cancel();
        Assert.Equal(502, Status(await leaving.WaitAsync(TimeSpan.FromSeconds(10))));
        failing = false;
        sonarr.SetResult();
        for (var waited = 0; OrphanLookupsInFlight() > 0 && waited < 10_000; waited += 10)
            await Task.Delay(10);

        f.Controller.HttpContext.RequestAborted = CancellationToken.None;
        Assert.All(Rows(await f.Controller.GetRequests(), "requests").EnumerateArray(), r => Assert.True(r.GetProperty("isOrphaned").GetBoolean()));
        Assert.Equal(2, f.Calls.Count(c => IsOrphanCheck(c.Path)));
    }

    // A non-admin's Downloads rows are scoped to their own Seerr requests. In these Seerr answers user 27
    // (f.UserId) requested series 1433 ("Mine") unless a test says otherwise, and user 38 (f.OtherUserId)
    // requested series 999 ("Theirs"); Sonarr has a queue row and a history row for each.
    private const string DownloadsRequestList = "/api/v1/request?take=500&skip=0&sort=added";

    private static string SeerrRequests(int mine = 1433) => JsonSerializer.Serialize(new { results = new object[] {
        new { id = 1, requestedBy = new { id = 27 }, media = new { tmdbId = mine, mediaType = "tv" } },
        new { id = 2, requestedBy = new { id = 38 }, media = new { tmdbId = 999, mediaType = "tv" } } } });

    private const string SonarrQueue = "{\"records\":["
        + "{\"id\":1,\"series\":{\"title\":\"Mine\",\"tmdbId\":1433,\"tvdbId\":71663},\"episode\":{\"seasonNumber\":1,\"episodeNumber\":1,\"title\":\"A\"},\"status\":\"downloading\",\"size\":100,\"sizeleft\":50},"
        + "{\"id\":2,\"series\":{\"title\":\"Theirs\",\"tmdbId\":999,\"tvdbId\":7},\"episode\":{\"seasonNumber\":1,\"episodeNumber\":2,\"title\":\"B\"},\"status\":\"downloading\",\"size\":100,\"sizeleft\":50}]}";

    private const string SonarrHistory = "{\"records\":["
        + "{\"eventType\":\"downloadFolderImported\",\"date\":\"2026-11-02T00:00:00Z\",\"downloadId\":\"a\",\"series\":{\"title\":\"Mine\",\"tmdbId\":1433,\"tvdbId\":71663},\"episode\":{\"seasonNumber\":1,\"episodeNumber\":1,\"title\":\"A\"}},"
        + "{\"eventType\":\"downloadFolderImported\",\"date\":\"2026-11-01T00:00:00Z\",\"downloadId\":\"b\",\"series\":{\"title\":\"Theirs\",\"tmdbId\":999,\"tvdbId\":7},\"episode\":{\"seasonNumber\":1,\"episodeNumber\":2,\"title\":\"B\"}}]}";

    private static SeerrFixture DownloadsSeerr(Func<string>? requests = null)
    {
        var f = new SeerrFixture();
        var list = requests ?? (() => SeerrRequests());
        f.Plugin.Plugin.Configuration.SonarrInstances = JsonSerializer.Serialize(new[] { new { Name = "Sonarr", Url = "http://sonarr.invalid", ApiKey = "test-secret", Enabled = true } });
        f.Reply = request => request.RequestUri!.PathAndQuery == DownloadsRequestList ? IntegrationTransport.Response(list())
            : request.RequestUri.AbsolutePath == "/api/v3/queue" ? IntegrationTransport.Response(SonarrQueue)
            : request.RequestUri.AbsolutePath == "/api/v3/history" ? IntegrationTransport.Response(SonarrHistory)
            : IntegrationTransport.Response("{}", 404);
        return f;
    }

    private static string?[] Titles(IActionResult result) => Rows(result, "items").EnumerateArray().Select(r => r.GetProperty("title").GetString()).ToArray();

    private static string?[] RequestListUsers(SeerrFixture f) => f.Calls.Where(c => c.Path == DownloadsRequestList).Select(c => c.User).ToArray();

    /// <summary>Holds every Downloads request-list call open until <see cref="Release"/>, and says when the given number have arrived.</summary>
    private sealed class RequestListGate
    {
        private readonly TaskCompletionSource release = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private readonly TaskCompletionSource[] arrived;
        private int count;
        public RequestListGate(SeerrFixture f, int calls = 2)
        {
            arrived = Enumerable.Range(0, calls).Select(_ => new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously)).ToArray();
            f.Hold = request =>
            {
                if (request.RequestUri!.PathAndQuery != DownloadsRequestList) return Task.CompletedTask;
                var n = Interlocked.Increment(ref count);
                if (n <= arrived.Length) arrived[n - 1].TrySetResult();
                return release.Task;
            };
        }
        public Task Signal(int n) => arrived[n - 1].Task;
        public Task Arrived(int n) => Signal(n).WaitAsync(TimeSpan.FromSeconds(10));
        public void Release() => release.TrySetResult();
    }

    // One poll sends queue and history together: the second joins the fetch the first started.
    [Fact]
    public async Task OnePollsQueueAndHistoryShareOneSeerrRequestListFetch()
    {
        using var f = DownloadsSeerr();
        var gate = new RequestListGate(f);
        var queue = f.NewController(f.UserId).GetDownloadQueue();
        await gate.Arrived(1);
        var history = f.NewController(f.UserId).GetDownloadHistory();
        // Time for the history request to reach Seerr if it was going to ask on its own.
        await Task.WhenAny(gate.Signal(2), Task.Delay(200));
        gate.Release();

        Assert.Equal(new[] { "Mine" }, Titles(await queue));
        Assert.Equal(new[] { "Mine" }, Titles(await history));
        Assert.Equal(new[] { "27" }, RequestListUsers(f));
    }

    // Preservation: nothing is kept once a fetch finishes, so every poll asks Seerr again and sees new requests.
    [Fact]
    public async Task EveryPollAsksSeerrAgainAndSeesChangedRequests()
    {
        var mine = 1433;
        using var f = DownloadsSeerr(() => SeerrRequests(mine));
        Assert.Equal(new[] { "Mine" }, Titles(await f.NewController(f.UserId).GetDownloadQueue()));
        Assert.Equal(new[] { "Mine" }, Titles(await f.NewController(f.UserId).GetDownloadHistory()));
        mine = 999;
        Assert.Equal(new[] { "Theirs" }, Titles(await f.NewController(f.UserId).GetDownloadQueue()));
        Assert.Equal(new[] { "Theirs" }, Titles(await f.NewController(f.UserId).GetDownloadHistory()));
        Assert.Equal(new[] { "27", "27", "27", "27" }, RequestListUsers(f));
    }

    // Preservation: two users polling at once each get their own fetch and their own rows.
    [Fact]
    public async Task UsersPollingAtOnceEachFetchTheirOwnRequests()
    {
        using var f = DownloadsSeerr();
        var gate = new RequestListGate(f);
        var mine = f.NewController(f.UserId).GetDownloadQueue();
        await gate.Arrived(1);
        var theirs = f.NewController(f.OtherUserId).GetDownloadHistory();
        await gate.Arrived(2);
        gate.Release();

        Assert.Equal(new[] { "Mine" }, Titles(await mine));
        Assert.Equal(new[] { "Theirs" }, Titles(await theirs));
        Assert.Equal(new[] { "27", "38" }, RequestListUsers(f));
    }

    // Preservation: with the Seerr cache disabled, every request fetches its own list, as before.
    [Fact]
    public async Task WithTheSeerrCacheDisabledEachRequestFetchesItsOwnList()
    {
        using var f = DownloadsSeerr();
        f.Plugin.Plugin.Configuration.JellyseerrDisableCache = true;
        var gate = new RequestListGate(f);
        var queue = f.NewController(f.UserId).GetDownloadQueue();
        await gate.Arrived(1);
        var history = f.NewController(f.UserId).GetDownloadHistory();
        await gate.Arrived(2);
        gate.Release();

        Assert.Equal(new[] { "Mine" }, Titles(await queue));
        Assert.Equal(new[] { "Mine" }, Titles(await history));
        Assert.Equal(new[] { "27", "27" }, RequestListUsers(f));
    }

    // A config save or user import clears the user caches: a request after it does not join a fetch from before it.
    [Fact]
    public async Task ARequestAfterAUserCacheClearDoesNotJoinAnEarlierFetch()
    {
        using var f = DownloadsSeerr();
        var gate = new RequestListGate(f);
        var queue = f.NewController(f.UserId).GetDownloadQueue();
        await gate.Arrived(1);
        JellyfinEnhancedController.ClearUserCaches();
        var history = f.NewController(f.UserId).GetDownloadHistory();
        await gate.Arrived(2);
        gate.Release();

        Assert.Equal(new[] { "Mine" }, Titles(await queue));
        Assert.Equal(new[] { "Mine" }, Titles(await history));
        Assert.Equal(new[] { "27", "27" }, RequestListUsers(f));
    }

    // Preservation: a failed fetch shows nothing (not the unfiltered queue) and is not remembered.
    [Fact]
    public async Task AFailedRequestListShowsNothingAndTheNextPollAsksAgain()
    {
        var status = 500;
        using var f = DownloadsSeerr();
        f.Reply = request => request.RequestUri!.PathAndQuery == DownloadsRequestList
            ? IntegrationTransport.Response(status == 200 ? SeerrRequests() : "{\"message\":\"down\"}", status)
            : request.RequestUri.AbsolutePath == "/api/v3/queue" ? IntegrationTransport.Response(SonarrQueue)
            : IntegrationTransport.Response(SonarrHistory);
        var gate = new RequestListGate(f, calls: 1);
        var queue = f.NewController(f.UserId).GetDownloadQueue();
        await gate.Arrived(1);
        var history = f.NewController(f.UserId).GetDownloadHistory();
        gate.Release();
        Assert.Empty(Titles(await queue));
        Assert.Empty(Titles(await history));

        status = 200;
        Assert.Equal(new[] { "Mine" }, Titles(await f.NewController(f.UserId).GetDownloadQueue()));
        Assert.Equal(new[] { "Mine" }, Titles(await f.NewController(f.UserId).GetDownloadHistory()));
    }

    // Preservation: every gate in front of the fetch still decides alone, without asking Seerr for the list.
    [Theory]
    [InlineData("admin")]
    [InlineData("filter-off")]
    [InlineData("history-admin-only")]
    [InlineData("history-trusted")]
    [InlineData("unlinked")]
    [InlineData("seerr-off")]
    public async Task DownloadsGatesStillDecideBeforeTheRequestList(string gate)
    {
        using var f = DownloadsSeerr();
        var config = f.Plugin.Plugin.Configuration;
        var user = gate == "unlinked" ? Guid.NewGuid() : f.UserId;
        if (gate == "filter-off") config.DownloadsFilterByUserRequests = false;
        if (gate is "history-admin-only" or "history-trusted") config.DownloadsHistoryAdminOnly = true;
        // The list names the same user the history-admin-only case locks out: only the list differs.
        if (gate == "history-trusted") config.TrustedUsers = user.ToString("N");
        if (gate == "seerr-off") config.JellyseerrEnabled = false;
        string?[] expectedQueue = gate is "admin" or "filter-off" ? ["Mine", "Theirs"] : gate is "history-admin-only" or "history-trusted" ? ["Mine"] : [];
        // A trusted user passes the admin-only gate, then the same own-requests filter as any non-admin.
        string?[] expectedHistory = gate is "admin" or "filter-off" ? ["Mine", "Theirs"] : gate == "history-trusted" ? ["Mine"] : [];

        Assert.Equal(expectedQueue, Titles(await f.NewController(user, admin: gate == "admin").GetDownloadQueue()));
        var history = await f.NewController(user, admin: gate == "admin").GetDownloadHistory();
        Assert.Equal(expectedHistory, Titles(history));
        Assert.Equal(gate != "history-admin-only", Rows(history, "visible").GetBoolean());
        // Only the queue asks for the list when history is admin-only; history answers before it.
        string?[] expectedLists = gate == "history-admin-only" ? ["27"] : gate == "history-trusted" ? ["27", "27"] : [];
        Assert.Equal(expectedLists, RequestListUsers(f));
    }

    // #1181: the Requests tab badge. Only people who can approve get a number, from Seerr's own count.
    private static SeerrFixture PendingCountSeerr(JellyseerrPermission permissions, Func<HttpResponseMessage>? count = null)
    {
        JellyfinEnhancedController.ClearUserCaches();
        var f = new SeerrFixture { Permissions = permissions };
        f.Plugin.Plugin.Configuration.DownloadsPageEnabled = true;
        f.Plugin.Plugin.Configuration.DownloadsTabBadgeEnabled = true;
        f.Plugin.Plugin.Configuration.DownloadsFilterByUserRequests = false;
        f.Reply = request => request.RequestUri!.AbsolutePath == "/api/v1/request/count"
            ? (count?.Invoke() ?? IntegrationTransport.Response("{\"total\":40,\"pending\":7,\"approved\":3}"))
            : IntegrationTransport.Response("{}", 404);
        return f;
    }

    private static (bool? CanApprove, int? Count) PendingCount(IActionResult result)
    {
        var json = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value);
        var count = json.GetProperty("count");
        var can = json.GetProperty("canApprove");
        return (can.ValueKind == JsonValueKind.Null ? null : can.GetBoolean(), count.ValueKind == JsonValueKind.Null ? null : count.GetInt32());
    }

    // A manager who is not a Jellyfin admin only gets the number while the Requests page would list every request for them.
    [Theory]
    [InlineData(JellyseerrPermission.MANAGE_REQUESTS, false, false, true, 7)]
    [InlineData(JellyseerrPermission.ADMIN, false, false, true, 7)]
    [InlineData(JellyseerrPermission.REQUEST, true, true, true, 7)]
    [InlineData(JellyseerrPermission.MANAGE_REQUESTS, false, true, false, 0)]
    [InlineData(JellyseerrPermission.REQUEST, false, false, false, 0)]
    [InlineData(JellyseerrPermission.REQUEST_VIEW, false, false, false, 0)]
    public async Task PendingCountIsOnlyForPeopleWhoCanApprove(JellyseerrPermission permissions, bool jellyfinAdmin, bool filterByUserRequests, bool canApprove, int count)
    {
        using var f = PendingCountSeerr(permissions);
        f.Plugin.Plugin.Configuration.DownloadsFilterByUserRequests = filterByUserRequests;
        Assert.Equal(((bool?)canApprove, (int?)count), PendingCount(await f.NewController(f.UserId, admin: jellyfinAdmin).GetPendingRequestCount()));
        // Someone who cannot approve costs Seerr nothing.
        Assert.Equal(canApprove ? 1 : 0, f.Calls.Count(c => c.Path == "/api/v1/request/count"));
    }

    [Fact]
    public async Task PendingCountIsOffUnlessTheAdminTurnedItOn()
    {
        using var f = PendingCountSeerr(JellyseerrPermission.MANAGE_REQUESTS);
        f.Plugin.Plugin.Configuration.DownloadsTabBadgeEnabled = false;
        Assert.Equal(((bool?)false, (int?)0), PendingCount(await f.NewController(f.UserId).GetPendingRequestCount()));
        Assert.DoesNotContain(f.Calls, c => c.Path == "/api/v1/request/count");
    }

    [Fact]
    public async Task PendingCountIsUnknownNotZeroWhenSeerrIsDown()
    {
        using var f = PendingCountSeerr(JellyseerrPermission.MANAGE_REQUESTS, () => IntegrationTransport.Response("{\"message\":\"down\"}", 500));
        Assert.Equal(((bool?)true, (int?)null), PendingCount(await f.NewController(f.UserId).GetPendingRequestCount()));
    }

    [Fact]
    public async Task PendingCountIsKeptBrieflyForEveryApproverAndDroppedWithTheUserCaches()
    {
        var pending = 7;
        using var f = PendingCountSeerr(JellyseerrPermission.MANAGE_REQUESTS, () => IntegrationTransport.Response("{\"pending\":" + pending + "}"));
        Assert.Equal(((bool?)true, (int?)7), PendingCount(await f.NewController(f.UserId).GetPendingRequestCount()));
        pending = 9;
        Assert.Equal(((bool?)true, (int?)7), PendingCount(await f.NewController(f.OtherUserId).GetPendingRequestCount()));
        Assert.Single(f.Calls, c => c.Path == "/api/v1/request/count");
        JellyfinEnhancedController.ClearUserCaches();
        Assert.Equal(((bool?)true, (int?)9), PendingCount(await f.NewController(f.UserId).GetPendingRequestCount()));
    }

    [Fact]
    public async Task PendingCountIsUnknownNotNoWhenTheSeerrUserCannotBeFound()
    {
        using var f = PendingCountSeerr(JellyseerrPermission.MANAGE_REQUESTS);
        Assert.Equal(((bool?)null, (int?)0), PendingCount(await f.NewController(Guid.NewGuid()).GetPendingRequestCount()));
        Assert.DoesNotContain(f.Calls, c => c.Path == "/api/v1/request/count");
    }

    [Theory]
    [InlineData("approve")]
    [InlineData("decline")]
    public async Task ApprovingOrDecliningDropsTheKeptCountSoTheBadgeRecountsAtOnce(string action)
    {
        var pending = 7;
        using var f = PendingCountSeerr(JellyseerrPermission.MANAGE_REQUESTS, () => IntegrationTransport.Response("{\"pending\":" + pending + "}"));
        var baseReply = f.Reply;
        f.Reply = request => request.RequestUri!.AbsolutePath == $"/api/v1/request/5/{action}" ? IntegrationTransport.Response("{}") : baseReply(request);
        Assert.Equal(((bool?)true, (int?)7), PendingCount(await f.NewController(f.UserId).GetPendingRequestCount()));
        pending = 6;
        var controller = f.NewController(f.UserId);
        controller.Request.Path = $"/JellyfinEnhanced/arr/requests/5/{action}";
        Assert.Equal(200, Status(await controller.ActOnRequest(5)));
        Assert.Equal(((bool?)true, (int?)6), PendingCount(await f.NewController(f.UserId).GetPendingRequestCount()));
    }

    // #1182: the requester's half of the badge. Each row is one of the user's own requests in Seerr's list.
    private const string OwnRequestList = "/api/v1/request?take=100&skip=0&sort=modified&requestedBy=27";

    private static object OwnRequest(int id, int status, int media, string type = "movie", int? by = 1, bool is4k = false, string updated = "2026-12-01T10:00:00.000Z") => new
    {
        id, status, type, is4k, updatedAt = updated,
        modifiedBy = by == null ? null : new { id = by },
        requestedBy = new { id = 27 },
        media = new { tmdbId = 1000 + id, status = is4k ? 1 : media, status4k = is4k ? media : 1 },
    };

    private static SeerrFixture StatusChangesSeerr(Func<object[]> requests, Func<bool>? down = null)
    {
        JellyfinEnhancedController.ClearUserCaches();
        var f = new SeerrFixture();
        f.Plugin.Plugin.Configuration.DownloadsPageEnabled = true;
        f.Plugin.Plugin.Configuration.DownloadsStatusBadgeEnabled = true;
        f.Reply = request => down?.Invoke() == true ? IntegrationTransport.Response("{\"message\":\"down\"}", 500)
            : request.RequestUri!.PathAndQuery == OwnRequestList ? IntegrationTransport.Response(JsonSerializer.Serialize(new { results = requests() }))
            : IntegrationTransport.Response("{}", 404);
        return f;
    }

    private static (bool? Tracked, int? Count) StatusChanges(IActionResult result)
    {
        var json = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value);
        var count = json.GetProperty("count");
        var tracked = json.GetProperty("tracked");
        return (tracked.ValueKind == JsonValueKind.Null ? null : tracked.GetBoolean(), count.ValueKind == JsonValueKind.Null ? null : count.GetInt32());
    }

    private static async Task<int?> ChangeCount(SeerrFixture f)
    {
        var (tracked, count) = StatusChanges(await f.NewController(f.UserId).GetRequestStatusChanges());
        Assert.True(tracked);
        return count;
    }

    private static async Task OpenRequestsPage(SeerrFixture f)
        => Assert.Equal(((bool?)true, (int?)0), StatusChanges(await f.NewController(f.UserId).MarkRequestStatusChangesSeen()));

    [Fact]
    public async Task StatusChangesStartAtZeroCountWhatChangedAndClearWhenThePageOpens()
    {
        object[] now = [OwnRequest(1, 1, 2), OwnRequest(2, 1, 2), OwnRequest(3, 2, 3), OwnRequest(4, 5, 5), OwnRequest(5, 1, 2)];
        using var f = StatusChangesSeerr(() => now);
        // Existing history is not news.
        Assert.Equal(0, await ChangeCount(f));
        now = [OwnRequest(1, 2, 3), OwnRequest(2, 3, 1), OwnRequest(3, 5, 5), OwnRequest(4, 5, 5), OwnRequest(5, 1, 2)];
        Assert.Equal(3, await ChangeCount(f));
        // Asking does not clear it; opening the page does.
        Assert.Equal(3, await ChangeCount(f));
        await OpenRequestsPage(f);
        Assert.Equal(0, await ChangeCount(f));
        // Approved and then available before the next look is still one request.
        now = [OwnRequest(1, 5, 5), OwnRequest(5, 5, 5)];
        Assert.Equal(2, await ChangeCount(f));
    }

    // Seen as (status, media, modifiedBy) before and after: only an approval, a decline or an arrival by someone else counts.
    [Theory]
    [InlineData("movie", 1, 2, 2, 3, 1, 1)]
    [InlineData("movie", 1, 2, 2, 3, 27, 0)] // approved by the requester
    [InlineData("movie", 1, 2, 3, 1, 27, 0)] // declined by the requester
    [InlineData("movie", 2, 3, 5, 5, 27, 1)] // auto-approved earlier, available now
    [InlineData("movie", 2, 3, 2, 5, 1, 1)] // a Seerr that does not complete requests
    [InlineData("movie", 2, 3, 4, 3, 1, 0)] // failed to reach Radarr: still approved
    [InlineData("movie", 5, 5, 5, 7, 1, 0)] // the file was deleted
    [InlineData("movie", 2, 3, 5, 7, 1, 0)] // completed only because it was deleted
    [InlineData("movie", 5, 5, 2, 3, 1, 0)] // back to approved after a removal
    [InlineData("movie", 5, 7, 5, 2, 1, 0)] // deleted, and somebody asked for it again
    [InlineData("movie", 5, 7, 5, 3, 1, 0)]
    [InlineData("tv", 5, 7, 5, 3, 1, 0)]
    [InlineData("movie", 5, 7, 5, 5, 1, 0)] // back, through the newer request
    [InlineData("tv", 2, 3, 2, 4, 1, 0)] // some episodes are in
    [InlineData("tv", 2, 5, 2, 5, 1, 0)] // the show was available, the new season is not
    [InlineData("tv", 2, 4, 5, 4, 1, 1)] // the requested seasons are all in
    public async Task StatusChangesCountOnlyWhatIsNewsToTheRequester(string type, int status, int media, int newStatus, int newMedia, int by, int count)
    {
        foreach (var is4k in new[] { false, true })
        {
            object[] now = [OwnRequest(1, status, media, type, by, is4k)];
            using var f = StatusChangesSeerr(() => now);
            await OpenRequestsPage(f);
            // A later updatedAt alone (an edit) is not a change of status.
            now = [OwnRequest(1, status, media, type, by, is4k, "2026-12-02T10:00:00.000Z")];
            Assert.Equal(0, await ChangeCount(f));
            now = [OwnRequest(1, newStatus, newMedia, type, by, is4k, "2026-12-02T10:00:00.000Z")];
            Assert.Equal(count, await ChangeCount(f));
        }
    }

    [Fact]
    public async Task StatusChangesOnRequestsMadeSinceSkipAutoApprovalAndOldRowsReturningToTheWindow()
    {
        object[] now = [OwnRequest(50, 1, 2, updated: "2026-12-01T10:00:00.000Z")];
        using var f = StatusChangesSeerr(() => now);
        await OpenRequestsPage(f);
        now =
        [
            OwnRequest(51, 2, 3, by: 27, updated: "2026-12-02T10:00:00.000Z"),   // auto-approved
            OwnRequest(52, 2, 3, by: null, updated: "2026-12-02T10:00:00.000Z"), // nobody is named
            OwnRequest(53, 1, 2, by: null, updated: "2026-12-02T10:00:00.000Z"), // waiting
            OwnRequest(54, 2, 3, by: 1, updated: "2026-12-02T10:00:00.000Z"),    // approved
            OwnRequest(55, 3, 1, by: 1, updated: "2026-12-02T10:00:00.000Z"),    // declined
            OwnRequest(56, 5, 5, by: 27, updated: "2026-12-02T10:00:00.000Z"),   // auto-approved, already here
            OwnRequest(3, 5, 5, updated: "2026-11-01T10:00:00.000Z"),            // old, pulled in as others were removed
        ];
        Assert.Equal(3, await ChangeCount(f));
    }

    [Fact]
    public async Task StatusChangesAreUnknownWhileSeerrIsDownAndNothingIsMarkedSeen()
    {
        var down = false;
        object[] now = [OwnRequest(1, 1, 2)];
        using var f = StatusChangesSeerr(() => now, () => down);
        await OpenRequestsPage(f);
        now = [OwnRequest(1, 2, 3)];
        down = true;
        Assert.Equal(((bool?)true, (int?)null), StatusChanges(await f.NewController(f.UserId).GetRequestStatusChanges()));
        Assert.Equal(((bool?)true, (int?)null), StatusChanges(await f.NewController(f.UserId).MarkRequestStatusChangesSeen()));
        down = false;
        Assert.Equal(1, await ChangeCount(f));
    }

    [Fact]
    public async Task StatusChangesAreOffByDefaultAndUnknownWithoutASeerrUser()
    {
        using var f = StatusChangesSeerr(() => []);
        Assert.Equal(((bool?)null, (int?)0), StatusChanges(await f.NewController(Guid.NewGuid()).GetRequestStatusChanges()));
        f.Plugin.Plugin.Configuration.DownloadsStatusBadgeEnabled = new Jellyfin.Plugin.JellyfinEnhanced.Configuration.PluginConfiguration().DownloadsStatusBadgeEnabled;
        Assert.Equal(((bool?)false, (int?)0), StatusChanges(await f.NewController(f.UserId).GetRequestStatusChanges()));
        Assert.Equal(((bool?)false, (int?)0), StatusChanges(await f.NewController(f.UserId).MarkRequestStatusChangesSeen()));
        Assert.DoesNotContain(f.Calls, c => c.Path.StartsWith("/api/v1/request"));
    }

    // An administrator sees everyone's requests on the page, but only their own can be news to them.
    [Fact]
    public async Task StatusChangesAskOnlyForTheCallersOwnRequestsAlsoAsAdministrator()
    {
        using var f = StatusChangesSeerr(() => []);
        Assert.Equal(((bool?)true, (int?)0), StatusChanges(await f.NewController(f.UserId, admin: true).GetRequestStatusChanges()));
        Assert.Equal(OwnRequestList, Assert.Single(f.Calls, c => c.Path.StartsWith("/api/v1/request")).Path);
    }
}
