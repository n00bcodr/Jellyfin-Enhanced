using System.Collections.Concurrent;
using System.Net;
using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Mvc;
using Moq;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads;

namespace JE.Tests.Features.Seerr;

// Every Seerr user lookup reads the whole user list (GET /api/v1/user?take=1000) of each
// configured URL in turn. These drive the routes that look a user up (jellyseerr/user-status,
// a proxied Seerr read, request removal, jellyseerr/permission-audit) against a scripted Seerr:
// lookups that miss together share one download, lookups that miss while a download is on its
// way share one sent after them (never one Seerr may have answered before they asked), a lookup
// from before a cache clear does not cache its answer, the audit reads each usable list once,
// and the matching, fall-through, log lines and cache rules stay as they were.
[Collection("Plugin singleton")]
public class ApiSeerrUserLookupTests
{
    private const string UrlA = "http://seerr-a.invalid";
    private const string UrlB = "http://seerr-b.invalid";

    private sealed class Fixture : IDisposable
    {
        public ApiPluginFixture Plugin { get; } = new();
        public Mock<IUserManager> Users { get; } = new();
        public ConcurrentQueue<(string Host, string Path, string Key, HttpMethod Method)> Calls { get; } = new();
        // The calls made in a Seerr user's name: the address, and the user as X-Api-User.
        public ConcurrentQueue<(string Host, string User)> CallsAs { get; } = new();
        // The Seerr users each host lists: (Jellyfin user id as Seerr stores it, Seerr id, permissions).
        public Dictionary<string, List<(string JellyfinUserId, int Id, JellyseerrPermission Permissions)>> Lists { get; } = new()
        {
            ["seerr-a.invalid"] = [],
            ["seerr-b.invalid"] = [],
        };
        // A host's user-list answer instead of its list: (call number at that host, host) -> response, or null for the list.
        public Func<int, string, HttpResponseMessage?> ListAnswer { get; set; } = (_, _) => null;
        // A host's answer to an import, instead of one that is no user list.
        public Func<string, HttpResponseMessage> ImportAnswer { get; set; } = _ => IntegrationTransport.Response("{\"id\":99}");
        // A host's answer for the users after the first thousand: (how many were read before, host) -> response.
        public Func<int, string, HttpResponseMessage> LaterPage { get; set; } = (skip, host) => throw new InvalidOperationException($"unexpected page {skip} at {host}");
        // While set, user-list downloads wait for it before answering.
        public TaskCompletionSource? Gate { get; set; }
        // User-list download number n at a host also waits for Holds[(host, n)] before answering.
        public ConcurrentDictionary<(string Host, int Call), TaskCompletionSource> Holds { get; } = new();
        public IntegrationTransport Transport { get; }
        private readonly SeerrParentalFilter filter;
        private readonly ConcurrentDictionary<string, int> listCalls = new();
        private readonly Timer hang;
        // The clock the downloads wait on: a queued one stays queued until its test passes the time.
        public VirtualClock Clock { get; } = new(DateTimeOffset.UnixEpoch);
        // How long production waits before it sends a download with none ahead. Off (sent at once) unless a test puts it back.
        public TimeSpan BatchWindow { get; } = SeerrUserListDownloads.UserListBatchWindow;

        public Fixture(string urls = UrlA)
        {
            SeerrCaches.ClearAllSeerrCachesOnConfigChange();
            SeerrUserListDownloads.Clock = Clock;
            SeerrUserListDownloads.UserListBatchWindow = TimeSpan.Zero;
            // A lookup that waits by mistake would wait for ever.
            hang = new Timer(_ => Clock.Advance(TimeSpan.FromHours(1)), null, Until.Hang, Timeout.InfiniteTimeSpan);
            var config = Plugin.Plugin.Configuration;
            config.JellyseerrEnabled = true;
            config.JellyseerrAutoImportUsers = false;
            config.JellyseerrUrls = urls;
            config.JellyseerrApiKey = "test-secret";
            config.SpoilerAutoEnableOnSeerrRequest = false;
            Transport = new IntegrationTransport(async (request, _) =>
            {
                var host = request.RequestUri!.Host;
                var path = request.RequestUri.PathAndQuery;
                var key = request.Headers.GetValues("X-Api-Key").Single();
                if (path == "/api/v1/user?take=1000")
                {
                    var call = listCalls.AddOrUpdate(host, 1, (_, n) => n + 1);
                    // Seerr reads its users when the request arrives, whatever changes while it answers.
                    var body = JsonSerializer.Serialize(new
                    {
                        pageInfo = new { pages = 1, pageSize = 1000, page = 1, results = Lists[host].Count },
                        results = Lists[host].Select(u => new { id = u.Id, jellyfinUserId = u.JellyfinUserId, permissions = (int)u.Permissions, email = $"u{u.Id}@example.invalid" }),
                    });
                    Calls.Enqueue((host, path, key, request.Method));
                    var gate = Gate;
                    if (gate != null) await gate.Task;
                    if (Holds.TryGetValue((host, call), out var hold)) await hold.Task;
                    return ListAnswer(call, host) ?? IntegrationTransport.Response(body);
                }
                if (path.StartsWith("/api/v1/user?take=1000&skip="))
                {
                    Calls.Enqueue((host, path, key, request.Method));
                    return LaterPage(int.Parse(path["/api/v1/user?take=1000&skip=".Length..]), host);
                }
                Calls.Enqueue((host, path, key, request.Method));
                if (request.Headers.TryGetValues("X-Api-User", out var asUser)) CallsAs.Enqueue((host, asUser.Single()));
                if (path == "/api/v1/user/import-from-jellyfin") return ImportAnswer(host);
                if (path == "/api/v1/status") return IntegrationTransport.Response("{\"version\":\"3.0.0\"}");
                // Seerr request 5 was made by Seerr user 27.
                if (path == "/api/v1/request/5")
                {
                    return request.Method == HttpMethod.Delete
                        ? new HttpResponseMessage(HttpStatusCode.NoContent)
                        : IntegrationTransport.Response("{\"id\":5,\"status\":2,\"requestedBy\":{\"id\":27}}");
                }
                return IntegrationTransport.Response("{\"id\":99}");
            });
            filter = new SeerrParentalFilter(Transport, Users.Object, Mock.Of<ILocalizationManager>(), Mock.Of<IServerConfigurationManager>(), Plugin.Core.Logger);
        }

        public UserTable People { get; private set; } = new();

        public void SetJellyfinUsers(params User[] all) => People = new UserTable(all);

        // A controller for one request, as ASP.NET creates one per request.
        public JeSeerrController Controller(Guid user, bool admin = false) => Request<JeSeerrController>(user, admin);

        public JeDownloadsController Downloads(Guid user, bool admin = false) => Request<JeDownloadsController>(user, admin);

        private T Request<T>(Guid user, bool admin) where T : ControllerBase
        {
            var controller = (T)ApiAssetTests.Controller(typeof(T), Plugin.Core, Transport, Users.Object, filter, People);
            controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([
                new Claim("Jellyfin-UserId", user.ToString()), new Claim(ClaimTypes.Role, admin ? "Administrator" : "User")], "test"));
            return controller;
        }

        public int ListCalls(string url) => Calls.Count(c => c.Host == new Uri(url).Host && c.Path == "/api/v1/user?take=1000");

        public string Log() => string.Concat(Directory.GetFiles(Plugin.Core.Root, "JellyfinEnhanced_*.log").Select(File.ReadAllText));

        public int LogCount(string text)
        {
            var log = Log();
            var count = 0;
            for (var at = log.IndexOf(text, StringComparison.Ordinal); at >= 0; at = log.IndexOf(text, at + text.Length, StringComparison.Ordinal)) count++;
            return count;
        }

        public Task WaitForListCalls(int count)
            => Until.True(() => Calls.Count(c => c.Path == "/api/v1/user?take=1000") >= count, $"{count} user-list downloads");

        public void Dispose()
        {
            hang.Dispose();
            Gate?.TrySetResult();
            foreach (var hold in Holds.Values) hold.TrySetResult();
            Transport.Dispose();
            SeerrUserListDownloads.UserListBatchWindow = BatchWindow;
            SeerrUserListDownloads.Clock = TimeProvider.System;
            SeerrCaches.ClearAllSeerrCachesOnConfigChange();
            Plugin.Dispose();
        }
    }

    // The audit goes through the users by id, so here in the order they were made.
    private static int _made;

    private static User JellyfinUser(string name) => new(name, "default", "default") { Id = new Guid(Interlocked.Increment(ref _made), 1, 1, new byte[8]) };

    private static JsonElement Status(IActionResult result) =>
        JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value);

    private static JsonElement[] Audit(IActionResult result) =>
        JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value).EnumerateArray().OrderBy(row => row.GetProperty("jellyfinUsername").GetString(), StringComparer.Ordinal).ToArray();

    private static int Code(IActionResult result) => result switch
    {
        OkObjectResult => 200,
        ObjectResult o => o.StatusCode ?? 200,
        StatusCodeResult s => s.StatusCode,
        _ => 0
    };

    // ── Preserved: the same answers, fall-through, log lines and cache rules ──

    // Today's behaviour, not a goal: the proxy takes the user's id from the first address that lists them and uses it at the
    // first address. That is right only while all addresses lead to one Seerr, as the settings page's guide asks for.
    [Fact]
    public async Task AProxiedCallUsesTheIdFromOneAddressAtAnother()
    {
        using var f = new Fixture($"{UrlA}\n{UrlB}");
        var user = Guid.NewGuid();
        f.Lists["seerr-b.invalid"].Add((user.ToString("N"), 27, JellyseerrPermission.REQUEST));
        await f.Controller(user).GetMovie(603);
        Assert.Equal(("seerr-a.invalid", "27"), f.CallsAs.First());
    }

    [Fact]
    public async Task TheAuditMatchesEachUserAtTheFirstUrlThatListsThem()
    {
        using var f = new Fixture($"{UrlA}\n{UrlB}");
        var alice = JellyfinUser("alice");
        var bob = JellyfinUser("bob");
        var carol = JellyfinUser("carol");
        f.SetJellyfinUsers(alice, bob, carol);
        f.Plugin.Plugin.Configuration.JellyseerrAutoImportUsers = true;
        // Seerr keeps dashless ids; case does not matter. Bob is only on the second Seerr.
        f.Lists["seerr-a.invalid"].Add((alice.Id.ToString("N").ToUpperInvariant(), 27, JellyseerrPermission.REQUEST));
        f.Lists["seerr-b.invalid"].Add((bob.Id.ToString("N"), 38, JellyseerrPermission.ADMIN));
        f.Lists["seerr-b.invalid"].Add((alice.Id.ToString("N"), 99, JellyseerrPermission.NONE));

        var rows = Audit(await f.Controller(Guid.NewGuid(), admin: true).GetPermissionAudit());

        Assert.Equal(["alice", "bob", "carol"], rows.Select(r => r.GetProperty("jellyfinUsername").GetString()));
        Assert.True(rows[0].GetProperty("linked").GetBoolean());
        Assert.Equal((int)JellyseerrPermission.REQUEST, rows[0].GetProperty("permissions").GetInt32());
        Assert.True(rows[1].GetProperty("linked").GetBoolean());
        Assert.Equal((int)JellyseerrPermission.ADMIN, rows[1].GetProperty("permissions").GetInt32());
        Assert.Empty(rows[1].GetProperty("issues").EnumerateArray());
        Assert.False(rows[2].GetProperty("linked").GetBoolean());
        Assert.Equal(["Not linked to a Seerr account"], rows[2].GetProperty("issues").EnumerateArray().Select(i => i.GetString()));
        // Each user still logs its own misses, URL by URL.
        Assert.Equal(2, f.LogCount($"No matching Jellyfin User ID found in the 1 users from {UrlA}"));
        Assert.Equal(1, f.LogCount($"No matching Jellyfin User ID found in the 2 users from {UrlB}"));
        Assert.Equal(1, f.LogCount($"[audit] user carol ({carol.Id:N}): GetJellyseerrUser returned null"));
        // Read-only: nothing is imported even when automatic import is on elsewhere.
        Assert.DoesNotContain(f.Calls, c => c.Path.Contains("import-from-jellyfin"));
    }

    // HttpClient reports its timeout as a TaskCanceledException. An import that times out, on its POST or on the list it
    // reads afterwards, moves on to the next URL and says nothing about the user, so nothing is cached.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AnImportThatTimesOutTriesTheNextUrlAndIsNotRemembered(bool onTheListAfterIt)
    {
        using var f = new Fixture($"{UrlA}\n{UrlB}");
        f.Plugin.Plugin.Configuration.JellyseerrAutoImportUsers = true;
        var alice = Guid.NewGuid();
        var timesOut = true;
        static HttpResponseMessage TimeOut() => throw new TaskCanceledException("The request was canceled due to the configured HttpClient.Timeout", new TimeoutException());
        f.ImportAnswer = _ => timesOut && !onTheListAfterIt ? TimeOut() : IntegrationTransport.Response("[]");
        // The lookup itself is each host's first list, the one after its import the second.
        f.ListAnswer = (call, _) => timesOut && onTheListAfterIt && call == 2 ? TimeOut() : null;

        // Seerr can still be at it: nobody is told that they have no account, and a page asks again.
        var status = Status(await f.Controller(alice).GetJellyseerrUserStatus());
        Assert.False(status.GetProperty("userFound").GetBoolean());
        Assert.False(status.GetProperty("active").GetBoolean());
        Assert.Equal("unreachable", status.GetProperty("reason").GetString());
        Assert.Equal(["seerr-a.invalid", "seerr-b.invalid"], f.Calls.Where(c => c.Method == HttpMethod.Post).Select(c => c.Host));

        // Seerr answers again and imports the user on the very next request.
        timesOut = false;
        f.ImportAnswer = _ => IntegrationTransport.Response(JsonSerializer.Serialize(new[] { new { id = 27, jellyfinUserId = alice.ToString("N"), permissions = 32 } }));
        Assert.Equal("27", Status(await f.Controller(alice).GetJellyseerrUserStatus()).GetProperty("jellyseerrUserId").GetString());
    }

    [Fact]
    public async Task AnImportThatNeverReachesSeerrIsNotAnUnlinkedUser()
    {
        using var f = new Fixture();
        f.Plugin.Plugin.Configuration.JellyseerrAutoImportUsers = true;
        f.ImportAnswer = _ => throw new HttpRequestException("connection reset");
        var alice = Guid.NewGuid();

        Assert.Equal("unreachable", Status(await f.Controller(alice).GetJellyseerrUserStatus()).GetProperty("reason").GetString());
        var proxied = Assert.IsType<ObjectResult>(await f.Controller(alice).GetMovie(603));
        Assert.Equal(502, proxied.StatusCode);
        Assert.Equal("unreachable", JsonSerializer.SerializeToElement(proxied.Value).GetProperty("code").GetString());
    }

    // Seerr makes the account while JE no longer waits for it, so a second import, at the next address or for the page that asks
    // again, meets the first one's account: "unique constraint" is then this user's own email.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AnAccountMadeByAnImportThatTimedOutIsFoundByTheNextOne(bool atTheNextAddress)
    {
        using var f = new Fixture(atTheNextAddress ? $"{UrlA}\n{UrlB}" : UrlA);
        f.Plugin.Plugin.Configuration.JellyseerrAutoImportUsers = true;
        var alice = Guid.NewGuid();
        var imports = 0;
        f.ImportAnswer = _ =>
        {
            if (++imports == 1) throw new TaskCanceledException("The request was canceled due to the configured HttpClient.Timeout", new TimeoutException());
            // The first import ends just before the second one saves; both addresses lead to one Seerr.
            foreach (var list in f.Lists.Values) list.Add((alice.ToString("N"), 27, JellyseerrPermission.REQUEST));
            return IntegrationTransport.Response("{\"message\":\"SQLITE_CONSTRAINT: UNIQUE constraint failed: user.email\"}", 500);
        };

        if (!atTheNextAddress)
            Assert.Equal("unreachable", Status(await f.Controller(alice).GetJellyseerrUserStatus()).GetProperty("reason").GetString());
        Assert.Equal("27", Status(await f.Controller(alice).GetJellyseerrUserStatus()).GetProperty("jellyseerrUserId").GetString());
        Assert.Equal(2, imports);
    }

    // The email is taken, and the list that would say by whom cannot be read.
    [Fact]
    public async Task ATakenEmailWithoutAListIsNotAnUnlinkedUser()
    {
        using var f = new Fixture();
        f.Plugin.Plugin.Configuration.JellyseerrAutoImportUsers = true;
        f.ImportAnswer = _ => IntegrationTransport.Response("{\"message\":\"UNIQUE constraint failed: user.email\"}", 500);
        f.ListAnswer = (call, _) => call == 2 ? IntegrationTransport.Response("{\"message\":\"busy\"}", 503) : null;

        Assert.Equal("unreachable", Status(await f.Controller(Guid.NewGuid()).GetJellyseerrUserStatus()).GetProperty("reason").GetString());
    }

    // The first address timed out over the import; the second one accepts it and does not have the user. The first may still be at it.
    [Fact]
    public async Task AnImportThatTimedOutElsewhereIsNotSettledByAnotherAddressWithoutTheUser()
    {
        using var f = new Fixture($"{UrlA}\n{UrlB}");
        f.Plugin.Plugin.Configuration.JellyseerrAutoImportUsers = true;
        f.ImportAnswer = host => host == "seerr-a.invalid" ? throw new TaskCanceledException("timeout", new TimeoutException()) : IntegrationTransport.Response("[]");
        var alice = Guid.NewGuid();

        Assert.Equal("unreachable", Status(await f.Controller(alice).GetJellyseerrUserStatus()).GetProperty("reason").GetString());
        f.Lists["seerr-a.invalid"].Add((alice.ToString("N"), 27, JellyseerrPermission.REQUEST));
        Assert.Equal("27", Status(await f.Controller(alice).GetJellyseerrUserStatus()).GetProperty("jellyseerrUserId").GetString());
    }

    // An address that gave no user list says nothing by its silence: Seerr's own answer at the other one counts, in either order.
    [Theory]
    [InlineData("seerr-a.invalid", "{\"message\":\"busy\"}", 500)]
    [InlineData("seerr-b.invalid", "{\"message\":\"busy\"}", 500)]
    [InlineData("seerr-a.invalid", "{\"message\":\"No\"}", 400)]
    [InlineData("seerr-b.invalid", "{\"message\":\"No\"}", 400)]
    public async Task ADeadSecondAddressDoesNotHideThatThereIsNoAccount(string dead, string body, int status)
    {
        using var f = new Fixture($"{UrlA}\n{UrlB}");
        f.Plugin.Plugin.Configuration.JellyseerrAutoImportUsers = true;
        f.ListAnswer = (_, host) => host == dead ? throw new HttpRequestException("Connection refused") : (HttpResponseMessage?)null;
        f.ImportAnswer = host => host == dead ? throw new HttpRequestException("Connection refused") : IntegrationTransport.Response(body, status);

        Assert.Equal("unlinked", Status(await f.Controller(Guid.NewGuid()).GetJellyseerrUserStatus()).GetProperty("reason").GetString());
    }

    // Valid JSON of the wrong shape is an answer like any other unreadable one: logged, and the next URL is asked.
    [Fact]
    public async Task AnUnreadableListAfterAnImportTriesTheNextUrl()
    {
        using var f = new Fixture($"{UrlA}\n{UrlB}");
        f.Plugin.Plugin.Configuration.JellyseerrAutoImportUsers = true;
        f.ImportAnswer = _ => IntegrationTransport.Response("[]");
        f.ListAnswer = (call, host) => call == 2 && host == "seerr-a.invalid" ? IntegrationTransport.Response("[]") : null;

        Status(await f.Controller(Guid.NewGuid()).GetJellyseerrUserStatus());

        Assert.Equal(["seerr-a.invalid", "seerr-b.invalid"], f.Calls.Where(c => c.Method == HttpMethod.Post).Select(c => c.Host));
        Assert.Equal(1, f.LogCount("Invalid response from Jellyseerr during auto-import"));
    }

    // The import was accepted, but the list that would name the user could not be read: a temporary failure, not "cannot be imported".
    [Theory]
    [InlineData("{\"message\":\"busy\"}", 503)]
    [InlineData("<html>login</html>", 200)]
    [InlineData("[]", 200)]
    [InlineData("{}", 200)]
    [InlineData("{\"results\":", 200)]
    public async Task AnUnreadableListAfterAnImportIsNotRememberedAsNotImportable(string body, int status)
    {
        using var f = new Fixture();
        f.Plugin.Plugin.Configuration.JellyseerrAutoImportUsers = true;
        var alice = Guid.NewGuid();
        f.ImportAnswer = _ => IntegrationTransport.Response("[]");
        f.ListAnswer = (call, _) => call == 2 ? IntegrationTransport.Response(body, status, body.StartsWith('<') ? "text/html" : "application/json") : null;
        // Nobody can say yet whether there is an account now.
        Assert.Equal("unreachable", Status(await f.Controller(alice).GetJellyseerrUserStatus()).GetProperty("reason").GetString());

        f.Lists["seerr-a.invalid"].Add((alice.ToString("N"), 27, JellyseerrPermission.REQUEST));
        Assert.Equal("27", Status(await f.Controller(alice).GetJellyseerrUserStatus()).GetProperty("jellyseerrUserId").GetString());
    }

    // Only Seerr's own refusal says that the user cannot be imported; a 5xx or a proxy's page says nothing about them.
    [Theory]
    [InlineData("{\"message\":\"busy\"}", 503, "unlinked", false)]
    [InlineData("<html>Bad Gateway</html>", 502, "unreachable", false)]
    [InlineData("<html>Web server is down</html>", 521, "unreachable", false)]
    [InlineData("{\"message\":\"upstream request timeout\"}", 504, "unreachable", false)]
    [InlineData("{\"message\":\"No\"}", 400, "unlinked", true)]
    [InlineData("{\"message\":\"UNIQUE constraint failed: user.email\"}", 500, "unlinked", true)]
    [InlineData("{\"message\":\"duplicate key value violates unique constraint\"}", 500, "unlinked", true)]
    public async Task OnlyARefusedImportIsRememberedAsNotImportable(string body, int status, string reason, bool remembered)
    {
        using var f = new Fixture();
        f.Plugin.Plugin.Configuration.JellyseerrAutoImportUsers = true;
        var alice = Guid.NewGuid();
        f.ImportAnswer = _ => IntegrationTransport.Response(body, status, body.StartsWith('<') ? "text/html" : "application/json");
        // Seerr can answer with an error each time: "no account" is what helps somebody then, not "try again in a moment". Behind a
        // gateway's error it can still be at it.
        Assert.Equal(reason, Status(await f.Controller(alice).GetJellyseerrUserStatus()).GetProperty("reason").GetString());

        f.Lists["seerr-a.invalid"].Add((alice.ToString("N"), 27, JellyseerrPermission.REQUEST));
        Assert.Equal(!remembered, Status(await f.Controller(alice).GetJellyseerrUserStatus()).GetProperty("userFound").GetBoolean());
    }

    // Seerr's /status needs no API key, so it answers while the user list is refused (a renewed key) or fails: that says
    // nothing about the user, who must not be told to link an account they have.
    [Theory]
    [InlineData(401, "{\"message\":\"You do not have permission\"}")]
    [InlineData(500, "{\"message\":\"busy\"}")]
    [InlineData(502, "<html>Bad Gateway</html>")]
    [InlineData(200, "{\"results\":[")]
    public async Task AUserListThatCannotBeReadIsNotAnUnlinkedUser(int code, string body)
    {
        using var f = new Fixture();
        var alice = JellyfinUser("alice");
        f.SetJellyfinUsers(alice);
        f.Lists["seerr-a.invalid"].Add((alice.Id.ToString("N"), 27, JellyseerrPermission.REQUEST));
        var failing = true;
        f.ListAnswer = (_, _) => failing ? IntegrationTransport.Response(body, code) : null;

        var status = Status(await f.Controller(alice.Id).GetJellyseerrUserStatus());
        Assert.Equal("unreachable", status.GetProperty("reason").GetString());
        Assert.False(status.GetProperty("active").GetBoolean());
        var proxied = Assert.IsType<ObjectResult>(await f.Controller(alice.Id).GetMovie(603));
        Assert.Equal(502, proxied.StatusCode);
        Assert.Equal("unreachable", JsonSerializer.SerializeToElement(proxied.Value).GetProperty("code").GetString());
        var row = Assert.Single(Audit(await f.Controller(Guid.NewGuid(), admin: true).GetPermissionAudit()));
        Assert.False(row.GetProperty("checked").GetBoolean());
        Assert.DoesNotContain("Not linked", row.GetProperty("issues").ToString());

        failing = false;
        Assert.Equal("linked", Status(await f.Controller(alice.Id).GetJellyseerrUserStatus()).GetProperty("reason").GetString());
        Assert.True(Assert.Single(Audit(await f.Controller(Guid.NewGuid(), admin: true).GetPermissionAudit())).GetProperty("linked").GetBoolean());
    }

    [Fact]
    public async Task AnOutageIsOneLogLineAMinuteHoweverManyPagesMeetIt()
    {
        using var f = new Fixture();
        OutageLog.Clock = f.Clock;
        try
        {
            f.ListAnswer = (_, _) => IntegrationTransport.Response("{\"message\":\"busy\"}", 503);
            var users = new[] { Guid.NewGuid(), Guid.NewGuid() };
            async Task Pages()
            {
                foreach (var user in users)
                {
                    await f.Controller(user).GetJellyseerrUserStatus();
                    Assert.Equal(502, Assert.IsType<ObjectResult>(await f.Controller(user).GetMovie(603)).StatusCode);
                }
            }

            await Pages();
            await Pages();
            var lines = f.Log().Split('\n').Where(l => l.Contains("eerr") && (l.Contains("[WARN]") || l.Contains("[ERROR]"))).ToArray();
            Assert.Contains("503", Assert.Single(lines));

            // Still down a minute later: said again. Another reason, and a failure after the settings were saved: said at once.
            f.Clock.Advance(OutageLog.Repeat);
            await Pages();
            Assert.Equal(2, f.LogCount("Failed to fetch users from Seerr"));
            f.ListAnswer = (_, _) => IntegrationTransport.Response("{\"message\":\"no\"}", 401);
            await Pages();
            Assert.Equal(3, f.LogCount("Failed to fetch users from Seerr"));
            SeerrCaches.ClearAllSeerrCachesOnConfigChange();
            await Pages();
            Assert.Equal(4, f.LogCount("Failed to fetch users from Seerr"));
        }
        finally { OutageLog.Clock = TimeProvider.System; OutageLog.Clear(); }
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AnAuditUserRetriesAUrlThatFailedForTheUserBeforeThem(bool transportFault)
    {
        using var f = new Fixture();
        var alice = JellyfinUser("alice");
        var bob = JellyfinUser("bob");
        f.SetJellyfinUsers(alice, bob);
        f.Lists["seerr-a.invalid"].Add((alice.Id.ToString("N"), 27, JellyseerrPermission.REQUEST));
        f.Lists["seerr-a.invalid"].Add((bob.Id.ToString("N"), 38, JellyseerrPermission.REQUEST));
        f.ListAnswer = (call, _) => call > 1 ? null
            : transportFault ? throw new HttpRequestException("seerr went away")
            : IntegrationTransport.Response("{\"message\":\"busy\"}", 503);

        var rows = Audit(await f.Controller(Guid.NewGuid(), admin: true).GetPermissionAudit());

        // Alice met the failure; Bob asked Seerr again and was found, as before.
        Assert.False(rows[0].GetProperty("linked").GetBoolean());
        Assert.True(rows[1].GetProperty("linked").GetBoolean());
        Assert.Equal(2, f.ListCalls(UrlA));
        Assert.Equal(transportFault ? 0 : 1, f.LogCount($"Failed to fetch users from Seerr at {UrlA}: code=UpstreamError status=503"));
        Assert.Equal(transportFault ? 1 : 0, f.LogCount($"Exception while trying to get Seerr user ID from {UrlA}: seerr went away"));
    }

    [Theory]
    [InlineData("{\"pageInfo\":{\"results\":0}}", null, null)]
    [InlineData("[]", "Exception while trying to get Seerr user ID from " + UrlA, null)]
    [InlineData("null", "Exception while trying to get Seerr user ID from " + UrlA, null)]
    [InlineData("{\"results\":null}", "Exception while trying to get Seerr user ID from " + UrlA, null)]
    [InlineData("not json", "Exception while trying to get Seerr user ID from " + UrlA, null)]
    [InlineData("<html>login</html>", "Failed to fetch users from Seerr at " + UrlA + ": code=HtmlResponse", "text/html")]
    public async Task AnUnexpectedListFromOneUrlFallsThroughToTheNext(string body, string? logged, string? type)
    {
        using var f = new Fixture($"{UrlA}\n{UrlB}");
        var alice = Guid.NewGuid();
        f.Lists["seerr-a.invalid"].Add((alice.ToString("N"), 27, JellyseerrPermission.REQUEST));
        f.Lists["seerr-b.invalid"].Add((alice.ToString("N"), 38, JellyseerrPermission.REQUEST));
        f.ListAnswer = (_, host) => host == "seerr-a.invalid" ? IntegrationTransport.Response(body, 200, type ?? "application/json") : null;

        var status = Status(await f.Controller(alice).GetJellyseerrUserStatus());

        Assert.Equal("38", status.GetProperty("jellyseerrUserId").GetString());
        Assert.Equal(0, f.LogCount($"No matching Jellyfin User ID found in the 0 users from {UrlA}"));
        if (logged != null) Assert.Equal(1, f.LogCount(logged));
        Assert.Equal(1, f.ListCalls(UrlA));
    }

    [Theory]
    [InlineData("string", "27", 0)]
    [InlineData("repeated", "27", 0)]
    [InlineData("repeated-list", "38", 1)]
    [InlineData("string-null", "38", 1)]
    public async Task AnUnusualButReadableListIsReadAsBefore(string shape, string seerrId, int emptyMisses)
    {
        using var f = new Fixture($"{UrlA}\n{UrlB}");
        var alice = Guid.NewGuid();
        f.Lists["seerr-b.invalid"].Add((alice.ToString("N"), 38, JellyseerrPermission.REQUEST));
        var rows = JsonSerializer.Serialize(new[] { new { id = 27, jellyfinUserId = alice.ToString("N"), permissions = (int)JellyseerrPermission.REQUEST } });
        var body = shape switch
        {
            // results as a string that holds the user array
            "string" => JsonSerializer.Serialize(new { results = rows }),
            // results given twice: the last one counts, even after one that is not a list
            "repeated" => $"{{\"results\":5,\"results\":{rows}}}",
            // results given twice as lists: the last one counts, here an empty one
            "repeated-list" => $"{{\"results\":{rows},\"results\":[]}}",
            // results as the string "null": no users at this URL
            _ => "{\"results\":\"null\"}",
        };
        f.ListAnswer = (_, host) => host == "seerr-a.invalid" ? IntegrationTransport.Response(body) : null;

        var status = Status(await f.Controller(alice).GetJellyseerrUserStatus());

        Assert.Equal(seerrId, status.GetProperty("jellyseerrUserId").GetString());
        Assert.Equal(emptyMisses, f.LogCount($"No matching Jellyfin User ID found in the 0 users from {UrlA}"));
        Assert.Equal(0, f.LogCount("Exception while trying to get Seerr user ID"));
    }

    [Fact]
    public async Task ALookupQueuedBehindADownloadThatDoesNotAnswerSendsItsOwnAfterASecond()
    {
        // As before, a lookup is not held up for long by another lookup's download.
        using var f = new Fixture();
        var alice = Guid.NewGuid();
        f.Lists["seerr-a.invalid"].Add((alice.ToString("N"), 27, JellyseerrPermission.REQUEST));
        var hung = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        f.Holds[("seerr-a.invalid", 1)] = hung;

        var first = f.Controller(alice).GetJellyseerrUserStatus();
        await f.WaitForListCalls(1);
        // The scripted Seerr answers at once, so a lookup has got as far as it can when the call returns.
        var second = f.Controller(alice).GetJellyseerrUserStatus();
        Assert.Equal([f.Clock.GetUtcNow() + TimeSpan.FromSeconds(1)], f.Clock.Due);
        Assert.Equal(1, f.ListCalls(UrlA));
        f.Clock.Advance(TimeSpan.FromSeconds(1));

        Assert.Equal("27", Status(await second.WaitAsync(Until.Hang)).GetProperty("jellyseerrUserId").GetString());
        Assert.False(first.IsCompleted);
        hung.SetResult();
        Assert.Equal("27", Status(await first).GetProperty("jellyseerrUserId").GetString());
        Assert.Equal(2, f.ListCalls(UrlA));
    }

    [Fact]
    public async Task AnUnlinkedUserIsLookedUpAgainOnEveryRequest()
    {
        // Without automatic import nothing is negative-cached, so each request asks Seerr again.
        using var f = new Fixture();
        var carol = Guid.NewGuid();

        for (var i = 1; i <= 2; i++)
        {
            var status = Status(await f.Controller(carol).GetJellyseerrUserStatus());
            Assert.Equal("unlinked", status.GetProperty("reason").GetString());
            Assert.Equal(i, f.ListCalls(UrlA));
        }
        Assert.Equal(2, f.LogCount($"No matching Jellyfin User ID found in the 0 users from {UrlA}"));
    }

    [Fact]
    public async Task WithTheCacheDisabledLookupsAtTheSameTimeEachDownloadTheList()
    {
        using var f = new Fixture();
        f.Plugin.Plugin.Configuration.JellyseerrDisableCache = true;
        var alice = Guid.NewGuid();
        f.Lists["seerr-a.invalid"].Add((alice.ToString("N"), 27, JellyseerrPermission.REQUEST));
        f.Gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        var lookups = Enumerable.Range(0, 3).Select(_ => f.Controller(alice).GetJellyseerrUserStatus()).ToArray();
        await f.WaitForListCalls(3);
        f.Gate.SetResult();
        var answers = await Task.WhenAll(lookups);

        Assert.All(answers, a => Assert.Equal("27", Status(a).GetProperty("jellyseerrUserId").GetString()));
        // Two lookups per request (user id, then the user) and none shared.
        Assert.Equal(6, f.ListCalls(UrlA));
    }

    [Fact]
    public async Task ALookupAfterACacheClearDoesNotJoinADownloadStartedBeforeIt()
    {
        using var f = new Fixture();
        var alice = Guid.NewGuid();
        f.Lists["seerr-a.invalid"].Add((alice.ToString("N"), 27, JellyseerrPermission.REQUEST));
        var slow = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        f.Holds[("seerr-a.invalid", 1)] = slow;

        var first = f.Controller(alice).GetJellyseerrUserStatus();
        await f.WaitForListCalls(1);
        // Queued behind the first download.
        var before = f.Controller(alice).GetJellyseerrUserStatus();
        // A config save or a finished user import clears the user caches.
        SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        // Its own download at once, not the one queued before the clear (that one waits for the first).
        var after = f.Controller(alice).GetJellyseerrUserStatus();
        Assert.Equal(2, f.ListCalls(UrlA));
        Assert.Equal("27", Status(await after).GetProperty("jellyseerrUserId").GetString());
        slow.SetResult();

        Assert.All(await Task.WhenAll(first, before), a => Assert.Equal("27", Status(a).GetProperty("jellyseerrUserId").GetString()));
        // One download each (two if they had shared). The lookups from before the clear do not
        // cache their answers; the one after it did before they got theirs.
        Assert.Equal(3, f.ListCalls(UrlA));
    }

    [Fact]
    public async Task ALookupWithAnotherApiKeyDoesNotJoinADownloadSentWithTheOldKey()
    {
        using var f = new Fixture();
        var alice = Guid.NewGuid();
        f.Lists["seerr-a.invalid"].Add((alice.ToString("N"), 27, JellyseerrPermission.REQUEST));
        f.Gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        var first = f.Controller(alice).GetJellyseerrUserStatus();
        await f.WaitForListCalls(1);
        // Queued behind the first download, with the old key.
        var before = f.Controller(alice).GetJellyseerrUserStatus();
        // As a save does it: the lookups under way go on with the settings they took.
        var saved = JsonSerializer.Deserialize<PluginConfiguration>(JsonSerializer.Serialize(f.Plugin.Plugin.Configuration))!;
        saved.JellyseerrApiKey = "rotated-secret";
        typeof(MediaBrowser.Common.Plugins.BasePlugin<PluginConfiguration>).GetProperty("Configuration")!.SetValue(f.Plugin.Plugin, saved);
        // Its own download at once, not the one queued with the old key.
        var after = f.Controller(alice).GetJellyseerrUserStatus();
        Assert.Equal(2, f.ListCalls(UrlA));
        f.Gate.SetResult();
        await Task.WhenAll(first, before, after);

        // One download per lookup: the rotated key is never folded into a download with the old one.
        Assert.Equal(["rotated-secret", "test-secret", "test-secret"], f.Calls.Where(c => c.Path == "/api/v1/user?take=1000").Select(c => c.Key).Order());
    }

    [Fact]
    public async Task ALookupThatStartsDuringADownloadGetsAListSeerrReadAfterItStarted()
    {
        // Seerr links Alice to another account while a lookup is reading the user list.
        using var f = new Fixture();
        var alice = Guid.NewGuid();
        f.Lists["seerr-a.invalid"].Add((alice.ToString("N"), 27, JellyseerrPermission.REQUEST));
        f.Gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        var first = f.Controller(alice).GetJellyseerrUserStatus();
        await f.WaitForListCalls(1);
        f.Lists["seerr-a.invalid"][0] = (alice.ToString("N"), 31, JellyseerrPermission.REQUEST);
        var second = f.Controller(alice).GetJellyseerrUserStatus();
        f.Gate.SetResult();
        f.Gate = null;

        Assert.Equal("27", Status(await first).GetProperty("jellyseerrUserId").GetString());
        Assert.Equal("31", Status(await second).GetProperty("jellyseerrUserId").GetString());
        Assert.Equal(2, f.ListCalls(UrlA));
    }

    [Fact]
    public async Task AManagerDemotedWhileAnotherLookupReadsTheListCannotRemoveSomeoneElsesRequest()
    {
        // Bob loses MANAGE_REQUESTS after Alice's lookup sent its user-list request. Bob's own
        // lookup starts after that, so it must see the change: JE sends the delete with the API
        // key alone, on Bob's word that he may remove Alice's request.
        using var f = new Fixture();
        var alice = Guid.NewGuid();
        var bob = Guid.NewGuid();
        f.Lists["seerr-a.invalid"].Add((alice.ToString("N"), 27, JellyseerrPermission.REQUEST));
        f.Lists["seerr-a.invalid"].Add((bob.ToString("N"), 38, JellyseerrPermission.REQUEST | JellyseerrPermission.MANAGE_REQUESTS));
        f.Gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        var aliceStatus = f.Controller(alice).GetJellyseerrUserStatus();
        await f.WaitForListCalls(1);
        f.Lists["seerr-a.invalid"][1] = (bob.ToString("N"), 38, JellyseerrPermission.REQUEST);
        var bobRemoves = f.Downloads(bob).RemoveRequest(5);
        f.Gate.SetResult();
        f.Gate = null;

        Assert.Equal(403, Code(await bobRemoves));
        Assert.DoesNotContain(f.Calls, c => c.Method == HttpMethod.Delete);
        Assert.Equal("27", Status(await aliceStatus).GetProperty("jellyseerrUserId").GetString());
        Assert.Equal(2, f.ListCalls(UrlA));
    }

    [Fact]
    public async Task ALookupFromBeforeASeerrServerSwitchDoesNotCacheTheOldServersAccount()
    {
        // Bob manages requests on the old Seerr but not on the new one. His lookup from before
        // the switch answers late (queued behind Alice's slow download); it must not put the old
        // account back into the caches after a lookup on the new Seerr cached the new one.
        using var f = new Fixture();
        var alice = Guid.NewGuid();
        var bob = Guid.NewGuid();
        f.Lists["seerr-a.invalid"].Add((alice.ToString("N"), 27, JellyseerrPermission.REQUEST));
        f.Lists["seerr-a.invalid"].Add((bob.ToString("N"), 38, JellyseerrPermission.REQUEST | JellyseerrPermission.MANAGE_REQUESTS));
        f.Lists["seerr-b.invalid"].Add((bob.ToString("N"), 41, JellyseerrPermission.REQUEST));
        var slow = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        f.Holds[("seerr-a.invalid", 1)] = slow;
        f.Holds[("seerr-a.invalid", 2)] = slow;

        var aliceBefore = f.Controller(alice).GetJellyseerrUserStatus();
        await f.WaitForListCalls(1);
        var bobBefore = f.Controller(bob).GetJellyseerrUserStatus();
        // The admin switches JE to the new Seerr: a save replaces the config, then clears the caches.
        f.Plugin.Plugin.Configuration.JellyseerrUrls = UrlB;
        SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        Assert.Equal("41", Status(await f.Controller(bob).GetJellyseerrUserStatus()).GetProperty("jellyseerrUserId").GetString());
        slow.SetResult();
        await Task.WhenAll(aliceBefore, bobBefore);

        // Bob is not a manager on the new Seerr: removing Alice's request is refused, nothing is deleted.
        Assert.Equal(403, Code(await f.Downloads(bob).RemoveRequest(5)));
        Assert.DoesNotContain(f.Calls, c => c.Method == HttpMethod.Delete);
        Assert.Equal("41", Status(await f.Controller(bob).GetJellyseerrUserStatus()).GetProperty("jellyseerrUserId").GetString());
        // Alice has no account on the new Seerr.
        Assert.Equal("unlinked", Status(await f.Controller(alice).GetJellyseerrUserStatus()).GetProperty("reason").GetString());
    }

    // ── New: one download per burst, one per URL per audit ──

    [Fact]
    public async Task LookupsThatMissAtTheSameTimeShareOneUserListDownload()
    {
        using var f = new Fixture();
        SeerrUserListDownloads.UserListBatchWindow = f.BatchWindow;
        var alice = Guid.NewGuid();
        var bob = Guid.NewGuid();
        var carol = Guid.NewGuid();
        f.Lists["seerr-a.invalid"].Add((alice.ToString("N"), 27, JellyseerrPermission.REQUEST));
        f.Lists["seerr-a.invalid"].Add((bob.ToString("N"), 38, JellyseerrPermission.REQUEST | JellyseerrPermission.REQUEST_ADVANCED));
        f.Gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        // A page load: the status check and proxied Seerr reads, for two users at once. They
        // all miss before the first lookup's download is sent, so they share it.
        var statuses = new[] { f.Controller(alice).GetJellyseerrUserStatus(), f.Controller(bob).GetJellyseerrUserStatus(), f.Controller(alice).GetJellyseerrUserStatus() };
        var proxied = new[] { f.Controller(alice).GetOverrideRules(), f.Controller(bob).GetOverrideRules() };
        Assert.Equal(0, f.ListCalls(UrlA));
        Assert.Equal([f.Clock.GetUtcNow() + f.BatchWindow], f.Clock.Due);
        f.Clock.Advance(f.BatchWindow);
        await f.WaitForListCalls(1);
        f.Gate.SetResult();
        f.Gate = null;
        var answers = (await Task.WhenAll(statuses)).Select(Status).ToArray();

        Assert.Equal(["27", "38", "27"], answers.Select(a => a.GetProperty("jellyseerrUserId").GetString()));
        Assert.Equal([false, true, false], answers.Select(a => a.GetProperty("canRequestAdvanced").GetBoolean()));
        Assert.All(await Task.WhenAll(proxied), r => Assert.Equal("[]", Assert.IsType<ContentResult>(r).Content));
        Assert.Equal(1, f.ListCalls(UrlA));

        // Nothing is kept once the download ends: an unlinked user downloads the list again.
        var unlinked = f.Controller(carol).GetJellyseerrUserStatus();
        f.Clock.Advance(f.BatchWindow);
        Assert.Equal("unlinked", Status(await unlinked).GetProperty("reason").GetString());
        Assert.Equal(2, f.ListCalls(UrlA));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task LookupsSharingAFailedDownloadLogItOnceAndTheNextLookupRetries(bool transportFault)
    {
        using var f = new Fixture();
        var alice = Guid.NewGuid();
        f.Lists["seerr-a.invalid"].Add((alice.ToString("N"), 27, JellyseerrPermission.REQUEST));
        f.ListAnswer = (call, _) => call > 2 ? null
            : transportFault ? throw new HttpRequestException("seerr went away")
            : IntegrationTransport.Response("{\"message\":\"busy\"}", 503);
        f.Gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        // The first lookup's download fails, and so does the one the other two, which start
        // while it is on its way, share.
        var first = f.Controller(alice).GetJellyseerrUserStatus();
        await f.WaitForListCalls(1);
        var lookups = Enumerable.Range(0, 2).Select(_ => f.Controller(alice).GetJellyseerrUserStatus()).Prepend(first).ToArray();
        f.Gate.SetResult();
        f.Gate = null;
        var answers = (await Task.WhenAll(lookups)).Select(Status).ToArray();

        Assert.All(answers, a => Assert.False(a.GetProperty("userFound").GetBoolean()));
        Assert.Equal(2, f.ListCalls(UrlA));
        Assert.Equal(transportFault ? 0 : 1, f.LogCount($"Failed to fetch users from Seerr at {UrlA}: code=UpstreamError status=503"));
        Assert.Equal(transportFault ? 1 : 0, f.LogCount($"Exception while trying to get Seerr user ID from {UrlA}: seerr went away"));
        Assert.Equal(0, f.LogCount("Could not find or import a matching Seerr user"));

        // The failure is not kept: the next lookup asks Seerr again and finds the user.
        Assert.Equal("27", Status(await f.Controller(alice).GetJellyseerrUserStatus()).GetProperty("jellyseerrUserId").GetString());
        Assert.Equal(3, f.ListCalls(UrlA));
    }

    [Theory]
    [InlineData("{\"pageInfo\":{\"results\":0}}")]
    [InlineData("null")]
    [InlineData("{\"results\":null}")]
    [InlineData("{\"results\":[null]}")]
    [InlineData("{\"results\":[{\"id\":99}],\"results\":[]}")]
    public async Task AnAuditUserRetriesAUrlThatGaveTheUserBeforeThemNoUsableList(string body)
    {
        using var f = new Fixture();
        var alice = JellyfinUser("alice");
        var bob = JellyfinUser("bob");
        f.SetJellyfinUsers(alice, bob);
        f.Lists["seerr-a.invalid"].Add((alice.Id.ToString("N"), 27, JellyseerrPermission.REQUEST));
        f.Lists["seerr-a.invalid"].Add((bob.Id.ToString("N"), 38, JellyseerrPermission.REQUEST));
        f.ListAnswer = (call, _) => call == 1 ? IntegrationTransport.Response(body) : null;

        var rows = Audit(await f.Controller(Guid.NewGuid(), admin: true).GetPermissionAudit());

        // Alice met the odd answer; Bob asked Seerr again and was found, as before.
        Assert.False(rows[0].GetProperty("linked").GetBoolean());
        Assert.True(rows[1].GetProperty("linked").GetBoolean());
        Assert.Equal(2, f.ListCalls(UrlA));
    }

    // Fifty users and a Seerr that accepts the connection and never answers: 15 seconds for each of them were 13 minutes.
    [Theory]
    [InlineData("no answer in time", 1)]
    [InlineData("went away", 2)]
    [InlineData("busy", 2)]
    public async Task AnAuditDoesNotAskASeerrThatStaysAwayForEveryUser(string fault, int asked)
    {
        using var f = new Fixture($"{UrlA}\n{UrlB}");
        var users = Enumerable.Range(1, 5).Select(i => JellyfinUser($"user{i}")).ToArray();
        f.SetJellyfinUsers(users);
        f.Lists["seerr-b.invalid"].Add((users[4].Id.ToString("N"), 27, JellyseerrPermission.REQUEST));
        f.ListAnswer = (_, host) => host != "seerr-a.invalid" ? null : fault switch
        {
            "busy" => IntegrationTransport.Response("{\"message\":\"busy\"}", 503),
            "went away" => throw new HttpRequestException("seerr went away"),
            _ => throw new TaskCanceledException("The request was canceled due to the configured HttpClient.Timeout of 15 seconds elapsing."),
        };

        var rows = Audit(await f.Controller(Guid.NewGuid(), admin: true).GetPermissionAudit());

        Assert.Equal(asked, f.ListCalls(UrlA));
        Assert.Equal(1, f.ListCalls(UrlB));
        Assert.Equal([false, false, false, false, true], rows.Select(r => r.GetProperty("linked").GetBoolean()));
    }

    [Fact]
    public async Task TheAuditDownloadsEachUrlOnceAndOnlyWhenAUserNeedsIt()
    {
        using var f = new Fixture($"{UrlA}\n{UrlB}");
        var users = new[] { JellyfinUser("alice"), JellyfinUser("bob"), JellyfinUser("carol"), JellyfinUser("dave") };
        f.SetJellyfinUsers(users);
        f.Lists["seerr-a.invalid"].Add((users[0].Id.ToString("N"), 27, JellyseerrPermission.REQUEST));
        f.Lists["seerr-a.invalid"].Add((users[1].Id.ToString("N"), 38, JellyseerrPermission.REQUEST));
        f.Lists["seerr-b.invalid"].Add((users[2].Id.ToString("N"), 49, JellyseerrPermission.REQUEST));

        var rows = Audit(await f.Controller(Guid.NewGuid(), admin: true).GetPermissionAudit());

        Assert.Equal([true, true, true, false], rows.Select(r => r.GetProperty("linked").GetBoolean()));
        Assert.Equal(1, f.ListCalls(UrlA));
        Assert.Equal(1, f.ListCalls(UrlB));
        Assert.Equal(2, f.LogCount($"No matching Jellyfin User ID found in the 2 users from {UrlA}"));
        Assert.Equal(1, f.LogCount($"No matching Jellyfin User ID found in the 1 users from {UrlB}"));
        // One small read for all names, also for those in the log; no user is loaded with all they may do.
        Assert.Equal(1, f.LogCount($"matching Seerr user for Jellyfin User ID dave ({users[3].Id:N})"));
        Assert.Equal(1, f.People.Reads);
        f.Users.Verify(m => m.GetUsers(), Times.Never);
        f.Users.Verify(m => m.GetUserById(It.IsAny<Guid>()), Times.Never);

        // Everyone on the first Seerr: the second is never asked. A new audit reads afresh.
        f.Lists["seerr-a.invalid"].Add((users[2].Id.ToString("N"), 50, JellyseerrPermission.REQUEST));
        f.Lists["seerr-a.invalid"].Add((users[3].Id.ToString("N"), 51, JellyseerrPermission.REQUEST));
        rows = Audit(await f.Controller(Guid.NewGuid(), admin: true).GetPermissionAudit());
        Assert.All(rows, r => Assert.True(r.GetProperty("linked").GetBoolean()));
        Assert.Equal(2, f.ListCalls(UrlA));
        Assert.Equal(1, f.ListCalls(UrlB));
    }

    // ── The Seerr settings change while a lookup waits for the old Seerr ──

    // The address and the key of one configuration belong together: the old address never gets the new key. A save replaces
    // the configuration and then clears the caches; from the clear on nothing is imported into the old Seerr at all.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ALookupThatCrossesASettingsChangeNeverSendsTheNewKeyToTheOldSeerr(bool cleared)
    {
        using var f = new Fixture();
        f.Plugin.Plugin.Configuration.JellyseerrAutoImportUsers = true;
        f.ImportAnswer = _ => IntegrationTransport.Response("{\"message\":\"No\"}", 400);
        var slow = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        f.Holds[("seerr-a.invalid", 1)] = slow;

        var removal = f.Downloads(Guid.NewGuid()).RemoveRequest(5);
        await f.WaitForListCalls(1);
        f.Plugin.Plugin.Configuration.JellyseerrUrls = UrlB;
        f.Plugin.Plugin.Configuration.JellyseerrApiKey = "new-secret";
        if (cleared) SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        slow.SetResult();

        // The old Seerr's list says nothing about the new one: with the settings changed, it is not known whether the user is linked.
        Assert.Equal(cleared ? 502 : 404, Code(await removal));
        Assert.All(f.Calls.Where(c => c.Host == "seerr-a.invalid"), c => Assert.Equal("test-secret", c.Key));
        Assert.Equal(cleared ? [] : ["seerr-a.invalid"], f.Calls.Where(c => c.Method == HttpMethod.Post).Select(c => c.Host));
    }

    // ── More than a thousand Seerr users ──

    private static string UserPage(int total, params (Guid JellyfinId, int Id)[] users) => JsonSerializer.Serialize(new
    {
        pageInfo = new { results = total },
        results = users.Select(u => new { id = u.Id, jellyfinUserId = u.JellyfinId.ToString("N"), permissions = (int)JellyseerrPermission.REQUEST }),
    });

    private static string FullPage(int total) => UserPage(total, Enumerable.Range(1, 1000).Select(id => (Guid.NewGuid(), id)).ToArray());

    [Fact]
    public async Task AUserAfterTheFirstThousandIsFoundAndNotImported()
    {
        using var f = new Fixture();
        f.Plugin.Plugin.Configuration.JellyseerrAutoImportUsers = true;
        var late = Guid.NewGuid();
        f.ListAnswer = (_, _) => IntegrationTransport.Response(FullPage(1001));
        f.LaterPage = (_, _) => IntegrationTransport.Response(UserPage(1001, (late, 1027)));

        Assert.Equal("1027", Status(await f.Controller(late).GetJellyseerrUserStatus()).GetProperty("jellyseerrUserId").GetString());
        Assert.Equal(["/api/v1/user?take=1000", "/api/v1/user?take=1000&skip=1000"], f.Calls.Select(c => c.Path));
    }

    // Found on the first page, nobody waits for the rest.
    [Fact]
    public async Task AUserOnTheFirstPageIsFoundWithoutReadingTheOthers()
    {
        using var f = new Fixture();
        var early = Guid.NewGuid();
        f.ListAnswer = (_, _) => IntegrationTransport.Response(UserPage(5000, [(early, 27), .. Enumerable.Range(100, 999).Select(id => (Guid.NewGuid(), id))]));

        Assert.Equal("27", Status(await f.Controller(early).GetJellyseerrUserStatus()).GetProperty("jellyseerrUserId").GetString());
        Assert.Single(f.Calls);
    }

    // The rest of the list could not be read, so the user may well be in it: a failure, not "not linked", and no import.
    [Theory]
    [InlineData("{\"message\":\"busy\"}", 503)]
    [InlineData("{}", 200)]
    [InlineData("{\"pageInfo\":{\"results\":1001},\"results\":[]}", 200)]
    public async Task AUserListThatBreaksOffDoesNotMeanThatTheUserIsNotLinked(string body, int status)
    {
        using var f = new Fixture();
        f.Plugin.Plugin.Configuration.JellyseerrAutoImportUsers = true;
        f.ListAnswer = (_, _) => IntegrationTransport.Response(FullPage(1001));
        f.LaterPage = (_, _) => IntegrationTransport.Response(body, status);

        Assert.Equal(502, Code(await f.Downloads(Guid.NewGuid()).RemoveRequest(5)));
        Assert.DoesNotContain(f.Calls, c => c.Method == HttpMethod.Post);
    }

    // A Seerr that answers the same full page for ever and never says how many users it has.
    [Fact]
    public async Task AUserListWithoutAnEndIsGivenUp()
    {
        using var f = new Fixture();
        var page = JsonSerializer.Serialize(new { results = Enumerable.Range(1, 1000).Select(id => new { id }) });
        f.ListAnswer = (_, _) => IntegrationTransport.Response(page);
        f.LaterPage = (_, _) => IntegrationTransport.Response(page);

        Assert.Equal(502, Code(await f.Downloads(Guid.NewGuid()).RemoveRequest(5)));
        Assert.Equal(100, f.Calls.Count);
    }

    // Some Seerr versions leave the imported user out of their answer; the list read afterwards is as long as any other.
    [Fact]
    public async Task AnImportedUserIsFoundAfterTheFirstThousand()
    {
        using var f = new Fixture();
        f.Plugin.Plugin.Configuration.JellyseerrAutoImportUsers = true;
        var late = Guid.NewGuid();
        var imported = false;
        f.ImportAnswer = _ => { imported = true; return IntegrationTransport.Response("[]"); };
        f.ListAnswer = (_, _) => IntegrationTransport.Response(FullPage(imported ? 1001 : 1000));
        f.LaterPage = (_, _) => IntegrationTransport.Response(UserPage(1001, (late, 1027)));

        Assert.Equal("1027", Status(await f.Controller(late).GetJellyseerrUserStatus()).GetProperty("jellyseerrUserId").GetString());
    }

    // ── The integration is switched off ──

    // The quota route looks the user up before it asks the proxy, which refuses.
    [Fact]
    public async Task WithSeerrSwitchedOffNobodyIsLookedUpOrImported()
    {
        using var f = new Fixture();
        f.Plugin.Plugin.Configuration.JellyseerrAutoImportUsers = true;
        f.Plugin.Plugin.Configuration.JellyseerrEnabled = false;
        await f.Controller(Guid.NewGuid()).GetJellyseerrQuota();
        Assert.Empty(f.Calls);
    }
}
