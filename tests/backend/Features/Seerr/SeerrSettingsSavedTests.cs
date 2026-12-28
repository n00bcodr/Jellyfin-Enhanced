using System.Collections.Concurrent;
using System.Reflection;
using System.Security.Claims;
using System.Text.Json;
using System.Text.RegularExpressions;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.PublicApi;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests.Features.Seerr;

// A save of another Seerr address or key while pages are open: what the server kept, and what it was still waiting for,
// was the former Seerr's. The next question goes to the new one, at once.
[Collection("Plugin singleton")]
public sealed class SeerrSettingsSavedTests : IDisposable
{
    private const string New = "http://new-seerr.invalid";
    private readonly ApiSeerrTests.SeerrFixture f = new();
    private readonly TaskCompletionSource former = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly ConcurrentQueue<string> asked = new();
    private readonly TaskCompletionSource reached = new(TaskCreationOptions.RunContinuationsAsynchronously);

    /// <summary>The former Seerr takes its time, and then says something else than the new one.</summary>
    private void FormerIsSlow(string path, HttpResponseMessage said, Func<HttpResponseMessage> newSays)
    {
        f.ReplyAsync = async (request, _) =>
        {
            asked.Enqueue($"{request.RequestUri!.Host} {request.RequestUri.AbsolutePath}");
            if (request.RequestUri.AbsolutePath != path || request.RequestUri.Host == new Uri(New).Host) return newSays();
            reached.TrySetResult();
            await former.Task;
            return said;
        };
    }

    private void Save(Action<PluginConfiguration> change) => f.Plugin.Plugin.UpdateConfiguration(stored =>
    {
        var copy = JsonSerializer.Deserialize<PluginConfiguration>(JsonSerializer.Serialize(stored))!;
        change(copy);
        return copy;
    });

    private static bool Active(IActionResult status) => JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(status).Value).GetProperty("active").GetBoolean();

    public void Dispose()
    {
        former.TrySetResult();
        f.Dispose();
    }

    [Fact]
    public async Task ACheckOfTheFormerAddressSaysNothingAboutTheNewOne()
    {
        FormerIsSlow("/api/v1/status", IntegrationTransport.Response("<html>no</html>", 502, "text/html"), () => IntegrationTransport.Response("{\"version\":\"3.0.0\"}"));
        var before = f.NewController(f.UserId).GetJellyseerrStatus();
        await reached.Task.WaitAsync(Until.Hang);
        Save(c => c.JellyseerrUrls = New);

        // Not after the former address has given up, and what that one says in the end is not kept.
        Assert.True(Active(await f.NewController(f.UserId).GetJellyseerrStatus().WaitAsync(Until.Hang)));
        former.SetResult();
        Assert.False(Active(await before));
        Assert.True(Active(await f.NewController(f.OtherUserId).GetJellyseerrStatus()));
        Assert.Equal(["private-seerr.invalid /api/v1/status", "new-seerr.invalid /api/v1/status"], asked);
    }

    // A proxy in front of Seerr asks for a new sign-in, and calls it a success.
    [Fact]
    public async Task AProxysMessageDoesNotMeanThatSeerrIsThere()
    {
        f.Reply = _ => IntegrationTransport.Response("{\"message\":\"Login required\"}");
        Assert.False(Active(await f.Controller.GetJellyseerrStatus()));

        const string Address = "http://10.0.0.5:5055";
        var admin = f.NewController(f.UserId, admin: true);
        Assert.Equal(502, ApiSeerrTests.Status(await admin.ValidateJellyseerr(Address, "test-secret")));
        Assert.Equal(502, ApiSeerrTests.Status(await admin.TriggerJellyseerrRecentlyAddedScan(Address, "test-secret")));
    }

    // Every open page asks after a save, and an address that is not there yet takes its time to say so.
    [Fact]
    public async Task AllOpenPagesTogetherCheckAnAddressOnce()
    {
        FormerIsSlow("/api/v1/status", IntegrationTransport.Response("no", 502, "text/html"), () => throw new InvalidOperationException());
        var pages = Enumerable.Range(0, 20).Select(i => f.NewController(i % 2 == 0 ? f.UserId : f.OtherUserId).GetJellyseerrStatus()).ToList();
        await reached.Task.WaitAsync(Until.Hang);
        former.SetResult();
        Assert.All(await Task.WhenAll(pages), page => Assert.False(Active(page)));
        Assert.False(Active(await f.NewController(f.UserId).GetJellyseerrStatus()));
        Assert.Single(asked);
    }

    [Fact]
    public async Task AReadAfterTheSaveDoesNotWaitForTheFormerSeerr()
    {
        FormerIsSlow("/api/v1/movie/1", IntegrationTransport.Response("{\"id\":1,\"from\":\"former\"}"), () => IntegrationTransport.Response("{\"id\":1,\"from\":\"new\"}"));
        var before = f.NewController(f.UserId).GetMovie(1);
        await reached.Task.WaitAsync(Until.Hang);
        Save(c => c.JellyseerrUrls = New);

        Assert.Equal("{\"id\":1,\"from\":\"new\"}", Assert.IsType<ContentResult>(await f.NewController(f.UserId).GetMovie(1).WaitAsync(Until.Hang)).Content);
        former.SetResult();
        Assert.Equal("{\"id\":1,\"from\":\"former\"}", Assert.IsType<ContentResult>(await before).Content);
        Assert.Equal("{\"id\":1,\"from\":\"new\"}", Assert.IsType<ContentResult>(await f.NewController(f.UserId).GetMovie(1)).Content);
    }

    // Two rows want one title: the second waits for the first's answer. After the save it wants the new Seerr's.
    [Fact]
    public async Task AReadThatWaitedForTheFormerSeerrGetsTheNewOnesAnswer()
    {
        FormerIsSlow("/api/v1/movie/1", IntegrationTransport.Response("{\"id\":1,\"from\":\"former\"}"), () => IntegrationTransport.Response("{\"id\":1,\"from\":\"new\"}"));
        var before = f.NewController(f.UserId).GetMovie(1);
        await reached.Task.WaitAsync(Until.Hang);
        var waiting = f.NewController(f.UserId).GetMovie(1);
        Assert.False(waiting.IsCompleted);
        Save(c => c.JellyseerrUrls = New);

        Assert.Equal("{\"id\":1,\"from\":\"new\"}", Assert.IsType<ContentResult>(await waiting.WaitAsync(Until.Hang)).Content);
        Assert.False(before.IsCompleted);
        Assert.Equal(["private-seerr.invalid /api/v1/movie/1", "new-seerr.invalid /api/v1/movie/1"], asked);
    }

    // Nobody knows yet who the caller is on Seerr, and the former address is asked. It says nothing about the new one.
    [Fact]
    public async Task AReadThatWaitedForItsAccountAtTheFormerSeerrAsksTheNewOne()
    {
        f.ReplyAsync = (request, _) => Task.FromResult(IntegrationTransport.Response(request.RequestUri!.Host == new Uri(New).Host ? "{\"id\":1,\"from\":\"new\"}" : "{\"id\":1,\"from\":\"former\"}"));
        using var lookup = new ManualResetEventSlim();
        using var goOn = new ManualResetEventSlim();
        f.OnUserList = () => { if (lookup.IsSet) return; lookup.Set(); Assert.True(goOn.Wait(Until.Hang)); throw new HttpRequestException("no such address"); };
        var read = Task.Run(() => f.NewController(f.UserId).GetMovie(1));
        Assert.True(lookup.Wait(Until.Hang));
        Save(c => c.JellyseerrUrls = New);
        goOn.Set();
        Assert.Equal("{\"id\":1,\"from\":\"new\"}", Assert.IsType<ContentResult>(await read.WaitAsync(Until.Hang)).Content);
    }

    // The end of the former read must not end the turn of the one that is on its way now.
    [Fact]
    public async Task TheFormerReadsEndLeavesTheNewReadShared()
    {
        var renewed = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        FormerIsSlow("/api/v1/movie/1", IntegrationTransport.Response("{\"id\":1,\"from\":\"former\"}"), () => IntegrationTransport.Response("{\"id\":1,\"from\":\"new\"}"));
        f.Hold = request => request.RequestUri!.Host == new Uri(New).Host && request.RequestUri.AbsolutePath == "/api/v1/movie/1" ? renewed.Task : Task.CompletedTask;
        var before = f.NewController(f.UserId).GetMovie(1);
        await reached.Task.WaitAsync(Until.Hang);
        Save(c => c.JellyseerrUrls = New);
        var first = f.NewController(f.UserId).GetMovie(1);
        former.SetResult();
        await before;
        var second = f.NewController(f.UserId).GetMovie(1);
        renewed.SetResult();
        Assert.All(await Task.WhenAll(first, second).WaitAsync(Until.Hang), read => Assert.Equal("{\"id\":1,\"from\":\"new\"}", Assert.IsType<ContentResult>(read).Content));
        Assert.Single(asked, "new-seerr.invalid /api/v1/movie/1");
    }

    // Numbers of Seerr accounts start at one everywhere: 27 is somebody else on the new Seerr.
    [Fact]
    public async Task AListTheFormerSeerrStillSentIsNotShownToTheSameNumberOfTheNewOne()
    {
        f.Permissions = JellyseerrPermission.REQUEST;
        Save(c => (c.DownloadsPageEnabled, c.DownloadsFilterByUserRequests) = (true, true));
        static HttpResponseMessage Requests(string title) => IntegrationTransport.Response(
            "{\"pageInfo\":{\"results\":1},\"results\":[{\"id\":71,\"type\":\"movie\",\"status\":1,\"media\":{\"title\":\"" + title + "\",\"mediaType\":\"movie\"},\"requestedBy\":{\"id\":27}}]}");
        f.ReplyAsync = (request, _) => Task.FromResult(request.RequestUri!.AbsolutePath == "/api/v1/request"
            ? Requests(request.RequestUri.Host == new Uri(New).Host ? "Mine" : "Somebody else's") : IntegrationTransport.Response("{\"id\":71,\"status\":2}"));
        // The caller took the settings, and is still looking themself up when they are saved.
        using var lookup = new ManualResetEventSlim();
        using var goOn = new ManualResetEventSlim();
        f.OnUserList = () => { if (lookup.IsSet) return; lookup.Set(); Assert.True(goOn.Wait(Until.Hang)); };
        var before = Task.Run(() => f.NewDownloads(f.UserId).GetRequests());
        Assert.True(lookup.Wait(Until.Hang));
        Save(c => c.JellyseerrUrls = New);
        goOn.Set();
        await before;

        var page = f.NewDownloads(f.UserId);
        page.Request.QueryString = new QueryString("?last=true");
        var rows = Downloads.ApiRequestRowsTests.Answer(await page.GetRequests()).GetProperty("requests");
        Assert.Equal("Mine", rows[0].GetProperty("title").GetString());
    }

    // The other way round: whoever took the settings before the save opens the page with the list of the Seerr they looked
    // themself up in, not with what is kept for that number of the new one.
    [Fact]
    public async Task AListOfTheNewSeerrIsNotShownToTheSameNumberOfTheFormerOne()
    {
        f.Permissions = JellyseerrPermission.REQUEST;
        Save(c => (c.DownloadsPageEnabled, c.DownloadsFilterByUserRequests) = (true, true));
        f.ReplyAsync = (request, _) => Task.FromResult(request.RequestUri!.AbsolutePath == "/api/v1/request"
            ? IntegrationTransport.Response("{\"pageInfo\":{\"results\":1},\"results\":[{\"id\":71,\"type\":\"movie\",\"status\":1,\"media\":{\"title\":\""
                + (request.RequestUri.Host == new Uri(New).Host ? "Somebody else's" : "Mine") + "\",\"mediaType\":\"movie\"},\"requestedBy\":{\"id\":27}}]}")
            : IntegrationTransport.Response("{\"id\":71,\"status\":2}"));
        using var lookup = new ManualResetEventSlim();
        using var goOn = new ManualResetEventSlim();
        f.OnUserList = () => { if (lookup.IsSet) return; lookup.Set(); Assert.True(goOn.Wait(Until.Hang)); };
        var opening = f.NewDownloads(f.UserId);
        opening.Request.QueryString = new QueryString("?last=true");
        var before = Task.Run(() => opening.GetRequests());
        Assert.True(lookup.Wait(Until.Hang));
        Save(c => c.JellyseerrUrls = New);
        await f.NewDownloads(f.UserId).GetRequests();
        goOn.Set();

        var answer = Downloads.ApiRequestRowsTests.Answer(await before);
        Assert.Equal("Mine", answer.GetProperty("requests")[0].GetProperty("title").GetString());
        Assert.False(answer.GetProperty("older").GetBoolean());
    }

    // A save in the middle of opening the page: after it took the settings, or with the new ones there and what was kept of
    // the former Seerr not dropped yet. The caller's number and the list always come from the same Seerr.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task TheCallersNumberIsThatOfTheSeerrTheListComesFrom(bool tookTheFormer)
    {
        f.Permissions = JellyseerrPermission.REQUEST;
        Save(c => (c.DownloadsPageEnabled, c.DownloadsFilterByUserRequests) = (true, true));
        f.Number = address => address.Host == new Uri(New).Host ? 38 : 27;
        static string Row(int id, string title, int by) => $"{{\"id\":{id},\"type\":\"movie\",\"status\":1,\"media\":{{\"title\":\"{title}\",\"mediaType\":\"movie\"}},\"requestedBy\":{{\"id\":{by}}}}}";
        f.ReplyAsync = (request, _) =>
        {
            var mine = f.Number(request.RequestUri!);
            return Task.FromResult(IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/api/v1/request"
                ? $"{{\"pageInfo\":{{\"results\":2}},\"results\":[{Row(71, "Mine", mine)},{Row(72, "Somebody else's", 27 + 38 - mine)}]}}"
                : "{\"id\":71,\"status\":2}"));
        };
        if (tookTheFormer)
        {
            var saved = false;
            f.Transport.OnClient = () => { if (saved) return; saved = true; Save(c => c.JellyseerrUrls = New); };
        }
        else
        {
            await f.NewDownloads(f.UserId).GetRequests();
            f.Plugin.Plugin.Configuration.JellyseerrUrls = New;
        }

        var rows = Downloads.ApiRequestRowsTests.Answer(await f.NewDownloads(f.UserId).GetRequests()).GetProperty("requests");
        Assert.Equal("Mine", Assert.Single(rows.EnumerateArray()).GetProperty("title").GetString());
    }

    /// <summary>The caller, who is asked for their name while the settings are saved.</summary>
    private sealed class DuringASave(ClaimsPrincipal caller, Action save) : ClaimsPrincipal(caller)
    {
        private Action? save = save;

        public override IEnumerable<Claim> Claims
        {
            get
            {
                Interlocked.Exchange(ref save, null)?.Invoke();
                return base.Claims;
            }
        }
    }

    // What the request dialog asks about the caller, with a save at every point in between where one can come: a number is only
    // ever sent to the Seerr it is the caller's in. At the other one it is somebody else's.
    [Theory]
    [InlineData("quota", true)]
    [InlineData("quota", false)]
    [InlineData("region", true)]
    [InlineData("region", false)]
    public async Task TheCallersNumberIsOnlySentToItsOwnSeerr(string question, bool early)
    {
        f.Number = address => address.Host == new Uri(New).Host ? 38 : 27;
        var sent = new ConcurrentQueue<(string Address, int Mine, string Number)>();
        f.ReplyAsync = (request, _) =>
        {
            var address = request.RequestUri!;
            var numbers = Regex.Matches(address.PathAndQuery, @"(?:/user/|requestedBy=)(\d+)").Select(match => match.Groups[1].Value)
                .Concat(request.Headers.TryGetValues("X-Api-User", out var user) ? user : []);
            foreach (var number in numbers) sent.Enqueue((address.ToString(), f.Number(address), number));
            return Task.FromResult(IntegrationTransport.Response(address.AbsolutePath.EndsWith("/quota", StringComparison.Ordinal)
                ? "{\"movie\":{\"limit\":5,\"used\":1,\"days\":7},\"tv\":null}" : "{\"results\":[]}"));
        };
        var saved = false;
        void Saves() { if (saved) return; saved = true; Save(c => c.JellyseerrUrls = New); }
        var caller = f.NewController(f.UserId);
        if (early) caller.HttpContext.User = new DuringASave(caller.HttpContext.User, Saves);
        else f.Transport.OnClient = Saves;

        await (question == "quota" ? caller.GetJellyseerrQuota() : caller.GetSeerrStreamingRegion());

        Assert.True(saved);
        Assert.NotEmpty(sent);
        Assert.All(sent, call => Assert.Equal($"{call.Mine}", call.Number));
    }

    // The status a page opens with, for a caller that took the settings before the save: what is kept of the new Seerr is not
    // theirs. (The settings are replaced here as a save does it, some time before what was kept is dropped.)
    [Fact]
    public async Task TheStatusAPageOpensWithIsOfTheSeerrOfItsSettings()
    {
        f.Number = address => address.Host == new Uri(New).Host ? 38 : 27;
        static string? Number(object? status) => JsonSerializer.SerializeToElement(status).GetProperty("jellyseerrUserId").GetString();
        Assert.Equal("27", Number(Assert.IsType<OkObjectResult>(await f.NewController(f.UserId).GetJellyseerrUserStatus()).Value));

        var taken = f.Plugin.Plugin.Configuration;
        var next = JsonSerializer.Deserialize<PluginConfiguration>(JsonSerializer.Serialize(taken))!;
        next.JellyseerrUrls = New;
        typeof(BasePlugin<PluginConfiguration>).GetProperty("Configuration")!.SetValue(f.Plugin.Plugin, next);
        f.Permissions = JellyseerrPermission.ADMIN;
        Assert.Equal("38", Number(Assert.IsType<OkObjectResult>(await f.NewController(f.UserId).GetJellyseerrUserStatus()).Value));

        var former = SeerrApi.Status.TryBuildSeerrUserStatusWithoutLookup(taken, f.UserId.ToString(), isAdmin: false);
        Assert.Equal("27", Number(former));
        Assert.False(JsonSerializer.SerializeToElement(former).GetProperty("canRequestAdvanced").GetBoolean());
    }

    // One address, another key: another account's view of the requests.
    [Fact]
    public async Task TheWatchlistMonitorAsksWithTheKeyInUse()
    {
        var keys = new ConcurrentQueue<string>();
        using var seerr = new IntegrationTransport((request, _) =>
        {
            keys.Enqueue(request.Headers.GetValues("X-Api-Key").Single());
            return Task.FromResult(IntegrationTransport.Response("{\"results\":[]}"));
        });
        f.Plugin.Plugin.Configuration.AddRequestedMediaToWatchlist = true;
        using var monitor = new WatchlistMonitor(Mock.Of<ILibraryManager>(), Mock.Of<IUserManager>(), null!, null!, seerr, f.Plugin.Core.Manager, f.Plugin.Core.Logger);
        Task Added() => (Task)typeof(WatchlistMonitor).GetMethod("ProcessItemForWatchlist", BindingFlags.Instance | BindingFlags.NonPublic)!
            .Invoke(monitor, [new ItemChangeEventArgs { Item = new Movie { Id = Guid.NewGuid(), Name = "Added", ProviderIds = new() { ["Tmdb"] = "123" } } }, "ItemAdded"])!;
        await Added();
        await Added();
        Save(c => c.JellyseerrApiKey = "another");
        await Added();
        Assert.Equal(["test-secret", "another"], keys);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task WhoeverHearsOfTheSaveFindsNothingOfTheFormerSeerr(bool address)
    {
        await f.Controller.GetMovie(1);
        await f.Controller.GetJellyseerrStatus();
        Assert.Equal(1, SeerrCaches.SeerrResponses.Count);
        var live = new LiveState();
        using var push = new LivePushService(Mock.Of<ISessionManager>(), f.Plugin.Core.Manager, f.Plugin.Core.Logger, live, new VirtualClock(DateTimeOffset.UnixEpoch));
        await push.StartAsync(CancellationToken.None);
        (int Answers, bool? Reachable)? heard = null;
        live.Changed += _ => heard = (SeerrCaches.SeerrResponses.Count, SeerrCaches.TryGetCachedSeerrReachability());

        Save(c => { if (address) c.JellyseerrUrls = New; else c.JellyseerrApiKey = "another"; });
        await push.StopAsync(CancellationToken.None);

        Assert.Equal((0, null), heard);
    }
}
