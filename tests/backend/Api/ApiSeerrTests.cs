using System.Collections.Concurrent;
using System.Security.Claims;
using System.Text.Json;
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
    private sealed class SeerrFixture : IDisposable
    {
        public ApiPluginFixture Plugin { get; } = new();
        public Guid UserId { get; } = Guid.NewGuid();
        public Guid OtherUserId { get; } = Guid.NewGuid();
        public JellyseerrPermission Permissions { get; set; } = JellyseerrPermission.REQUEST;
        public ConcurrentQueue<(string Path, string Method, string? User, string? Body)> Calls { get; } = new();
        public Func<HttpRequestMessage, HttpResponseMessage> Reply { get; set; } = _ => IntegrationTransport.Response("{\"id\":99}");
        public IntegrationTransport Transport { get; }
        public JellyfinEnhancedController Controller { get; }
        public SeerrFixture(Func<SeerrFixture, IUserManager, object[]>? extraServices = null)
        {
            JellyfinEnhancedController.ClearAllSeerrCachesOnConfigChange();
            Plugin.Plugin.Configuration.JellyseerrEnabled = true;
            Plugin.Plugin.Configuration.JellyseerrAutoImportUsers = false;
            Plugin.Plugin.Configuration.JellyseerrUrls = "http://private-seerr.invalid";
            Plugin.Plugin.Configuration.JellyseerrApiKey = "test-secret";
            Plugin.Plugin.Configuration.SpoilerAutoEnableOnSeerrRequest = false;
            Transport = new IntegrationTransport(async (request, _) =>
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
                return Reply(request);
            });
            var users = Mock.Of<IUserManager>();
            var filter = new SeerrParentalFilter(Transport, users, Mock.Of<ILocalizationManager>(), Mock.Of<IServerConfigurationManager>(), Plugin.Core.Logger);
            var services = new List<object> { Transport, users, filter };
            if (extraServices != null) services.AddRange(extraServices(this, users));
            Controller = ApiAssetTests.Controller(Plugin.Core, services.ToArray());
            SetUser(UserId);
        }
        public void SetUser(Guid user, bool admin = false) => Controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([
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
}
