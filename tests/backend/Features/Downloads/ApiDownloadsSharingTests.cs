using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using MediaBrowser.Common.Plugins;
using Microsoft.AspNetCore.Mvc;
using static JE.Tests.Features.Seerr.ApiSeerrTests;

namespace JE.Tests.Features.Downloads;

// arr/queue and arr/history share one Seerr request-list fetch per poll (upstream 1764418f).
[Collection("Plugin singleton")]
public class ApiDownloadsSharingTests
{
    // A non-admin's Downloads rows are scoped to their own Seerr requests. In these Seerr answers user 27
    // (f.UserId) requested series 1433 ("Mine") unless a test says otherwise, and user 38 (f.OtherUserId)
    // requested series 999 ("Theirs"); Sonarr has a queue row and a history row for each.
    private const string DownloadsRequestList = "/api/v1/request?take=200&skip=0&requestedBy=";

    private static string SeerrRequests(int mine = 1433) => JsonSerializer.Serialize(new { results = new object[] {
        new { id = 1, requestedBy = new { id = 27 }, media = new { tmdbId = mine, mediaType = "tv" } },
        new { id = 2, requestedBy = new { id = 38 }, media = new { tmdbId = 999, mediaType = "tv" } } } });

    private const string SonarrQueue = "{\"records\":["
        + "{\"id\":1,\"series\":{\"title\":\"Mine\",\"tmdbId\":1433,\"tvdbId\":71663},\"episode\":{\"seasonNumber\":1,\"episodeNumber\":1,\"title\":\"A\"},\"status\":\"downloading\",\"size\":100,\"sizeleft\":50},"
        + "{\"id\":2,\"series\":{\"title\":\"Theirs\",\"tmdbId\":999,\"tvdbId\":7},\"episode\":{\"seasonNumber\":1,\"episodeNumber\":2,\"title\":\"B\"},\"status\":\"downloading\",\"size\":100,\"sizeleft\":50}]}";

    private const string SonarrHistory = "{\"records\":["
        + "{\"eventType\":\"downloadFolderImported\",\"date\":\"2026-11-02T00:00:00Z\",\"downloadId\":\"a\",\"series\":{\"title\":\"Mine\",\"tmdbId\":1433,\"tvdbId\":71663},\"episode\":{\"seasonNumber\":1,\"episodeNumber\":1,\"title\":\"A\"}},"
        + "{\"eventType\":\"downloadFolderImported\",\"date\":\"2026-11-01T00:00:00Z\",\"downloadId\":\"b\",\"series\":{\"title\":\"Theirs\",\"tmdbId\":999,\"tvdbId\":7},\"episode\":{\"seasonNumber\":1,\"episodeNumber\":2,\"title\":\"B\"}}]}";

    private static SeerrFixture DownloadsSeerr(Func<string>? requests = null, Action<MediaBrowser.Controller.Library.IUserManager>? users = null)
    {
        var f = new SeerrFixture((_, manager) => { users?.Invoke(manager); return []; });
        var list = requests ?? (() => SeerrRequests());
        f.Plugin.Plugin.Configuration.DownloadsPageEnabled = true;
        f.Plugin.Plugin.Configuration.SonarrInstances = JsonSerializer.Serialize(new[] { new { Name = "Sonarr", Url = "http://sonarr.invalid", ApiKey = "test-secret", Enabled = true } });
        f.Reply = request => IsRequestList(request.RequestUri!.PathAndQuery) ? IntegrationTransport.Response(list())
            : request.RequestUri.AbsolutePath == "/api/v3/queue" ? IntegrationTransport.Response(SonarrQueue)
            : request.RequestUri.AbsolutePath == "/api/v3/history" ? IntegrationTransport.Response(SonarrHistory)
            : IntegrationTransport.Response("{}", 404);
        return f;
    }

    // One download can hold a whole series: each season is a row of its own, with its own episodes.
    [Fact]
    public async Task ADownloadOfSeveralSeasonsNamesEachOfThem()
    {
        using var f = DownloadsSeerr();
        static string Record(int season, int episode, string type) => "{\"eventType\":\"" + type + "\",\"date\":\"2026-11-0" + season + "T00:00:0" + episode + "Z\",\"downloadId\":\"pack\",\"series\":{\"title\":\"Mine\",\"tmdbId\":1433,\"tvdbId\":71663},"
            + "\"episode\":{\"seasonNumber\":" + season + ",\"episodeNumber\":" + episode + ",\"title\":\"A\"}}";
        var records = "{\"records\":[" + string.Join(',', Enumerable.Range(1, 3).Select(n => Record(2, n, "downloadFolderImported")).Append(Record(1, 2, "downloadFolderImported")).Append(Record(1, 1, "downloadFailed"))) + "]}";
        var reply = f.Reply;
        f.Reply = request => request.RequestUri!.AbsolutePath == "/api/v3/history" ? IntegrationTransport.Response(records) : reply(request);

        var rows = Rows(await f.NewDownloads(f.UserId, admin: true).GetDownloadHistory(), "items").EnumerateArray()
            .Select(row => (row.GetProperty("subtitle").GetString(), row.GetProperty("episodeCount").GetInt32(), row.GetProperty("eventType").GetString()));

        Assert.Equal([("S02 · E01-E03", 3, "imported"), ("S01 · E01-E02", 2, "partial")], rows);
    }

    private static string?[] Titles(IActionResult result) => Rows(result, "items").EnumerateArray().Select(r => r.GetProperty("title").GetString()).ToArray();

    private static bool IsRequestList(string path) => path.StartsWith(DownloadsRequestList, StringComparison.Ordinal);

    /// <summary>Whose request list each read asked Seerr for.</summary>
    private static string?[] RequestListUsers(SeerrFixture f) => f.Calls.Where(c => IsRequestList(c.Path)).Select(c => c.Path[DownloadsRequestList.Length..]).ToArray();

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
                if (!IsRequestList(request.RequestUri!.PathAndQuery)) return Task.CompletedTask;
                var n = Interlocked.Increment(ref count);
                if (n <= arrived.Length) arrived[n - 1].TrySetResult();
                return release.Task;
            };
        }
        public Task Arrived(int n) => arrived[n - 1].Task.WaitAsync(Until.Hang);
        public void Release() => release.TrySetResult();
    }

    private static int Asked(SeerrFixture f, string path) => f.Calls.Count(c => c.Path.StartsWith(path, StringComparison.Ordinal));

    // Five people with the page open: Sonarr is asked for its queue and its history once, and each of them still sees
    // only their own requests.
    [Fact]
    public async Task EverybodysPollsShareOneReadOfSonarr()
    {
        using var f = DownloadsSeerr();
        var sonarr = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        f.Hold = request => request.RequestUri!.AbsolutePath.StartsWith("/api/v3/", StringComparison.Ordinal) ? sonarr.Task : Task.CompletedTask;
        var mine = Enumerable.Range(0, 3).SelectMany(_ => new[] { f.NewDownloads(f.UserId).GetDownloadQueue(), f.NewDownloads(f.UserId).GetDownloadHistory() }).ToArray();
        var theirs = Enumerable.Range(0, 2).SelectMany(_ => new[] { f.NewDownloads(f.OtherUserId).GetDownloadQueue(), f.NewDownloads(f.OtherUserId).GetDownloadHistory() }).ToArray();
        await Until.True(() => Asked(f, "/api/v3/queue") > 0 && Asked(f, "/api/v3/history") > 0, "Sonarr is asked");
        sonarr.SetResult();

        Assert.All(await Task.WhenAll(mine), answer => Assert.Equal(new[] { "Mine" }, Titles(answer)));
        Assert.All(await Task.WhenAll(theirs), answer => Assert.Equal(new[] { "Theirs" }, Titles(answer)));
        Assert.Equal((1, 1), (Asked(f, "/api/v3/queue"), Asked(f, "/api/v3/history")));
    }

    // Sonarr and the caller's own requests in Seerr are asked at the same time, not one after the other.
    [Fact]
    public async Task SonarrIsAskedWhileSeerrStillAnswers()
    {
        using var f = DownloadsSeerr();
        var gate = new RequestListGate(f);
        var queue = f.NewDownloads(f.UserId).GetDownloadQueue();
        await gate.Arrived(1);
        await Until.True(() => Asked(f, "/api/v3/queue") == 1, "Sonarr is asked before Seerr has answered");
        gate.Release();
        Assert.Equal(new[] { "Mine" }, Titles(await queue));
    }

    // Somebody closing the page does not take the answer from the others.
    [Fact]
    public async Task ALeavingViewerDoesNotStopTheReadTheOthersWaitFor()
    {
        using var f = DownloadsSeerr();
        var sonarr = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        f.Hold = request => request.RequestUri!.AbsolutePath == "/api/v3/queue" ? sonarr.Task : Task.CompletedTask;
        using var leaves = new CancellationTokenSource();
        var leaver = f.NewDownloads(f.UserId);
        leaver.HttpContext.RequestAborted = leaves.Token;
        var left = leaver.GetDownloadQueue();
        await Until.True(() => Asked(f, "/api/v3/queue") == 1, "Sonarr is asked");
        var stays = f.NewDownloads(f.OtherUserId).GetDownloadQueue();
        leaves.Cancel();
        Assert.Equal(499, Status(await left));
        sonarr.SetResult();
        Assert.Equal(new[] { "Theirs" }, Titles(await stays));
        Assert.Equal(1, Asked(f, "/api/v3/queue"));
    }

    // A page opened while another Seerr is being saved, with the same number in both: the settings are new, what was asked of the
    // former Seerr is still on its way, and what was kept of it has not been dropped yet.
    [Fact]
    public async Task ARequestListOfTheFormerSeerrIsNotSharedWithTheNewOne()
    {
        using var f = DownloadsSeerr();
        var former = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        f.ReplyAsync = async (request, _) =>
        {
            if (!IsRequestList(request.RequestUri!.PathAndQuery)) return f.Reply(request);
            if (request.RequestUri.Host == "new-seerr.invalid") return IntegrationTransport.Response(SeerrRequests(999));
            await former.Task;
            return IntegrationTransport.Response(SeerrRequests());
        };
        var before = f.NewDownloads(f.UserId).GetDownloadQueue();
        await Until.True(() => RequestListUsers(f).Length == 1, "the former Seerr is asked");
        var next = JsonSerializer.Deserialize<PluginConfiguration>(JsonSerializer.Serialize(f.Plugin.Plugin.Configuration))!;
        next.JellyseerrUrls = "http://new-seerr.invalid";
        typeof(BasePlugin<PluginConfiguration>).GetProperty("Configuration")!.SetValue(f.Plugin.Plugin, next);

        var after = f.NewDownloads(f.UserId).GetDownloadQueue();
        await Task.WhenAny(after, Until.True(() => RequestListUsers(f).Length == 2, "the new Seerr is asked").ContinueWith(_ => { }));
        former.SetResult();
        Assert.Equal(new[] { "Theirs" }, Titles(await after));
        Assert.Equal(new[] { "Mine" }, Titles(await before));
    }

    // A read under way while the settings are saved may still ask the old Sonarr: it is kept for nobody.
    [Fact]
    public async Task AReadFromBeforeASaveIsNotUsedAfterIt()
    {
        using var f = DownloadsSeerr();
        var old = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        f.Hold = request => request.RequestUri is { Host: "sonarr.invalid", AbsolutePath: "/api/v3/queue" } ? old.Task : Task.CompletedTask;
        var before = f.NewDownloads(f.UserId).GetDownloadQueue();
        await Until.True(() => Asked(f, "/api/v3/queue") == 1, "the old Sonarr is asked");
        f.Plugin.Plugin.Configuration.SonarrInstances = JsonSerializer.Serialize(new[] { new { Name = "New", Url = "http://new-sonarr.invalid", ApiKey = "test-secret", Enabled = true } });
        SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        Assert.Equal("New", Rows(await f.NewDownloads(f.UserId).GetDownloadQueue(), "items")[0].GetProperty("instanceName").GetString());
        old.SetResult();
        await before;
        Assert.Equal("New", Rows(await f.NewDownloads(f.UserId).GetDownloadQueue(), "items")[0].GetProperty("instanceName").GetString());
    }

    // One poll sends queue and history together: the second joins the fetch the first started.
    [Fact]
    public async Task OnePollsQueueAndHistoryShareOneSeerrRequestListFetch()
    {
        using var f = DownloadsSeerr();
        var gate = new RequestListGate(f);
        var queue = f.NewDownloads(f.UserId).GetDownloadQueue();
        await gate.Arrived(1);
        var history = f.NewDownloads(f.UserId).GetDownloadHistory();
        // The history request already waits for a list, this one or its own: nothing before that makes it wait.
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
        Assert.Equal(new[] { "Mine" }, Titles(await f.NewDownloads(f.UserId).GetDownloadQueue()));
        Assert.Equal(new[] { "Mine" }, Titles(await f.NewDownloads(f.UserId).GetDownloadHistory()));
        mine = 999;
        Assert.Equal(new[] { "Theirs" }, Titles(await f.NewDownloads(f.UserId).GetDownloadQueue()));
        Assert.Equal(new[] { "Theirs" }, Titles(await f.NewDownloads(f.UserId).GetDownloadHistory()));
        Assert.Equal(new[] { "27", "27", "27", "27" }, RequestListUsers(f));
    }

    // Preservation: two users polling at once each get their own fetch and their own rows.
    [Fact]
    public async Task UsersPollingAtOnceEachFetchTheirOwnRequests()
    {
        using var f = DownloadsSeerr();
        var gate = new RequestListGate(f);
        var mine = f.NewDownloads(f.UserId).GetDownloadQueue();
        await gate.Arrived(1);
        var theirs = f.NewDownloads(f.OtherUserId).GetDownloadHistory();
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
        var queue = f.NewDownloads(f.UserId).GetDownloadQueue();
        await gate.Arrived(1);
        var history = f.NewDownloads(f.UserId).GetDownloadHistory();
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
        var queue = f.NewDownloads(f.UserId).GetDownloadQueue();
        await gate.Arrived(1);
        SeerrCaches.ClearUserCaches();
        var history = f.NewDownloads(f.UserId).GetDownloadHistory();
        await gate.Arrived(2);
        gate.Release();

        Assert.Equal(new[] { "Mine" }, Titles(await queue));
        Assert.Equal(new[] { "Mine" }, Titles(await history));
        Assert.Equal(new[] { "27", "27" }, RequestListUsers(f));
    }

    // A failed fetch answers 502 to both requests that shared it (never the unfiltered queue, and not the empty list
    // upstream answers), and is not remembered.
    [Fact]
    public async Task AFailedRequestListFailsBothRequestsAndTheNextPollAsksAgain()
    {
        var status = 500;
        using var f = DownloadsSeerr();
        f.Reply = request => IsRequestList(request.RequestUri!.PathAndQuery)
            ? IntegrationTransport.Response(status == 200 ? SeerrRequests() : "{\"message\":\"down\"}", status)
            : request.RequestUri.AbsolutePath == "/api/v3/queue" ? IntegrationTransport.Response(SonarrQueue)
            : IntegrationTransport.Response(SonarrHistory);
        var gate = new RequestListGate(f, calls: 1);
        var queue = f.NewDownloads(f.UserId).GetDownloadQueue();
        await gate.Arrived(1);
        var history = f.NewDownloads(f.UserId).GetDownloadHistory();
        gate.Release();
        Assert.Equal(502, Status(await queue));
        Assert.Equal(502, Status(await history));

        status = 200;
        Assert.Equal(new[] { "Mine" }, Titles(await f.NewDownloads(f.UserId).GetDownloadQueue()));
        Assert.Equal(new[] { "Mine" }, Titles(await f.NewDownloads(f.UserId).GetDownloadHistory()));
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

        Assert.Equal(expectedQueue, Titles(await f.NewDownloads(user, admin: gate == "admin").GetDownloadQueue()));
        var history = await f.NewDownloads(user, admin: gate == "admin").GetDownloadHistory();
        Assert.Equal(expectedHistory, Titles(history));
        Assert.Equal(gate != "history-admin-only", Rows(history, "visible").GetBoolean());
        // Only the queue asks for the list when history is admin-only; history answers before it.
        string?[] expectedLists = gate == "history-admin-only" ? ["27"] : gate == "history-trusted" ? ["27", "27"] : [];
        Assert.Equal(expectedLists, RequestListUsers(f));
    }

    // A user is read once per request, never kept for the next one: an administrator demoted in Jellyfin loses the
    // whole queue, and the right to remove others' requests, with their next request.
    [Fact]
    public async Task ADemotedAdministratorLosesTheirRightsOnTheNextRequest()
    {
        Jellyfin.Database.Implementations.Entities.User Account(Guid id, bool admin)
        {
            var user = new Jellyfin.Database.Implementations.Entities.User("caller", "default", "default") { Id = id };
            user.Permissions.Add(new Jellyfin.Database.Implementations.Entities.Permission(Jellyfin.Database.Implementations.Enums.PermissionKind.IsAdministrator, admin));
            return user;
        }

        MediaBrowser.Controller.Library.IUserManager? users = null;
        using var f = DownloadsSeerr(users: u => users = u);
        // Jellyfin gives each request its role from the permission stored at that moment.
        Moq.Mock.Get(users!).Setup(u => u.GetUserById(f.UserId)).Returns(Account(f.UserId, admin: true));
        Assert.Equal(new[] { "Mine", "Theirs" }, Titles(await f.NewDownloads(f.UserId, admin: true).GetDownloadQueue()));

        Moq.Mock.Get(users!).Setup(u => u.GetUserById(f.UserId)).Returns(Account(f.UserId, admin: false));
        Assert.Equal(new[] { "Mine" }, Titles(await f.NewDownloads(f.UserId).GetDownloadQueue()));
        Assert.Equal(403, Status(await f.NewDownloads(f.UserId).RemoveRequest(6)));
        Assert.DoesNotContain(f.Calls, c => c.Method == "DELETE");
    }
}
