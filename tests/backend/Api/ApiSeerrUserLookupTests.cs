using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Controllers;
using Jellyfin.Plugin.JellyfinEnhanced.Model.Jellyseerr;
using Jellyfin.Plugin.JellyfinEnhanced.Services;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests;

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
        // The Seerr users each host lists: (Jellyfin user id as Seerr stores it, Seerr id, permissions).
        public Dictionary<string, List<(string JellyfinUserId, int Id, JellyseerrPermission Permissions)>> Lists { get; } = new()
        {
            ["seerr-a.invalid"] = [],
            ["seerr-b.invalid"] = [],
        };
        // A host's user-list answer instead of its list: (call number at that host, host) -> response, or null for the list.
        public Func<int, string, HttpResponseMessage?> ListAnswer { get; set; } = (_, _) => null;
        // While set, user-list downloads wait for it before answering.
        public TaskCompletionSource? Gate { get; set; }
        // User-list download number n at a host also waits for Holds[(host, n)] before answering.
        public ConcurrentDictionary<(string Host, int Call), TaskCompletionSource> Holds { get; } = new();
        public IntegrationTransport Transport { get; }
        private readonly SeerrParentalFilter filter;
        private readonly ConcurrentDictionary<string, int> listCalls = new();
        private readonly TimeSpan batchWindow = JellyfinEnhancedController.UserListBatchWindow;

        public Fixture(string urls = UrlA)
        {
            JellyfinEnhancedController.ClearAllSeerrCachesOnConfigChange();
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
                Calls.Enqueue((host, path, key, request.Method));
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

        public void SetJellyfinUsers(params User[] all)
        {
#if NET9_0
            Users.SetupGet(x => x.Users).Returns(all);
#else
            Users.Setup(x => x.GetUsers()).Returns(all);
#endif
        }

        // A controller for one request, as ASP.NET creates one per request.
        public JellyfinEnhancedController Controller(Guid user, bool admin = false)
        {
            var controller = ApiAssetTests.Controller(Plugin.Core, Transport, Users.Object, filter);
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

        public async Task WaitForListCalls(int count)
        {
            var deadline = DateTime.UtcNow.AddSeconds(10);
            while (Calls.Count(c => c.Path == "/api/v1/user?take=1000") < count)
            {
                Assert.True(DateTime.UtcNow < deadline, $"waited for {count} user-list downloads");
                await Task.Delay(10);
            }
        }

        public void Dispose()
        {
            Gate?.TrySetResult();
            foreach (var hold in Holds.Values) hold.TrySetResult();
            Transport.Dispose();
            JellyfinEnhancedController.UserListBatchWindow = batchWindow;
            JellyfinEnhancedController.ClearAllSeerrCachesOnConfigChange();
            Plugin.Dispose();
        }
    }

    private static User JellyfinUser(string name) => new(name, "default", "default") { Id = Guid.NewGuid() };

    private static JsonElement Status(IActionResult result) =>
        JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value);

    private static JsonElement[] Audit(IActionResult result) =>
        JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value).EnumerateArray().ToArray();

    private static int Code(IActionResult result) => result switch
    {
        OkObjectResult => 200,
        ObjectResult o => o.StatusCode ?? 200,
        StatusCodeResult s => s.StatusCode,
        _ => 0
    };

    // ── Preserved: the same answers, fall-through, log lines and cache rules ──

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
        var waited = Stopwatch.StartNew();
        var second = Status(await f.Controller(alice).GetJellyseerrUserStatus().WaitAsync(TimeSpan.FromSeconds(10)));

        Assert.Equal("27", second.GetProperty("jellyseerrUserId").GetString());
        Assert.True(waited.Elapsed < TimeSpan.FromSeconds(5), $"waited {waited.Elapsed}");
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
        JellyfinEnhancedController.ClearAllSeerrCachesOnConfigChange();
        // Its own download at once, not the one queued before the clear (that one waits for the first).
        Assert.Equal("27", Status(await f.Controller(alice).GetJellyseerrUserStatus()).GetProperty("jellyseerrUserId").GetString());
        slow.SetResult();

        Assert.All(await Task.WhenAll(first, before), a => Assert.Equal("27", Status(a).GetProperty("jellyseerrUserId").GetString()));
        // One download each (two if they had shared). The lookups from before the clear do not
        // cache their answers, so a fourth happens only on a machine slow enough for the queued
        // download to answer before the lookup after the clear cached its own.
        Assert.InRange(f.ListCalls(UrlA), 3, 4);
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
        f.Plugin.Plugin.Configuration.JellyseerrApiKey = "rotated-secret";
        // Its own download at once, not the one queued with the old key.
        var after = f.Controller(alice).GetJellyseerrUserStatus();
        await f.WaitForListCalls(2);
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
        var bobRemoves = f.Controller(bob).RemoveRequest(5);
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
        JellyfinEnhancedController.ClearAllSeerrCachesOnConfigChange();
        Assert.Equal("41", Status(await f.Controller(bob).GetJellyseerrUserStatus()).GetProperty("jellyseerrUserId").GetString());
        slow.SetResult();
        await Task.WhenAll(aliceBefore, bobBefore);

        // Bob is not a manager on the new Seerr: removing Alice's request is refused, nothing is deleted.
        Assert.Equal(403, Code(await f.Controller(bob).RemoveRequest(5)));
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
        // Long enough that a slow test machine cannot split the burst.
        JellyfinEnhancedController.UserListBatchWindow = TimeSpan.FromSeconds(1);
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
        await f.WaitForListCalls(1);
        f.Gate.SetResult();
        f.Gate = null;
        var answers = (await Task.WhenAll(statuses)).Select(Status).ToArray();

        Assert.Equal(["27", "38", "27"], answers.Select(a => a.GetProperty("jellyseerrUserId").GetString()));
        Assert.Equal([false, true, false], answers.Select(a => a.GetProperty("canRequestAdvanced").GetBoolean()));
        Assert.All(await Task.WhenAll(proxied), r => Assert.Equal("[]", Assert.IsType<ContentResult>(r).Content));
        Assert.Equal(1, f.ListCalls(UrlA));

        // Nothing is kept once the download ends: an unlinked user downloads the list again.
        var unlinked = Status(await f.Controller(carol).GetJellyseerrUserStatus());
        Assert.Equal("unlinked", unlinked.GetProperty("reason").GetString());
        Assert.Equal(2, f.ListCalls(UrlA));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task LookupsSharingAFailedDownloadEachLogItAndTheNextLookupRetries(bool transportFault)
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
        Assert.Equal(transportFault ? 0 : 3, f.LogCount($"Failed to fetch users from Seerr at {UrlA}: code=UpstreamError status=503"));
        Assert.Equal(transportFault ? 3 : 0, f.LogCount($"Exception while trying to get Seerr user ID from {UrlA}: seerr went away"));
        Assert.Equal(3, f.LogCount("Could not find or import a matching Seerr user"));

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

        // Everyone on the first Seerr: the second is never asked. A new audit reads afresh.
        f.Lists["seerr-a.invalid"].Add((users[2].Id.ToString("N"), 50, JellyseerrPermission.REQUEST));
        f.Lists["seerr-a.invalid"].Add((users[3].Id.ToString("N"), 51, JellyseerrPermission.REQUEST));
        rows = Audit(await f.Controller(Guid.NewGuid(), admin: true).GetPermissionAudit());
        Assert.All(rows, r => Assert.True(r.GetProperty("linked").GetBoolean()));
        Assert.Equal(2, f.ListCalls(UrlA));
        Assert.Equal(1, f.ListCalls(UrlB));
    }
}
