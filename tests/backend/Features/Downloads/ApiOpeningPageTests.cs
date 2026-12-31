using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Microsoft.AspNetCore.Http;
using static JE.Tests.Features.Seerr.ApiSeerrTests;

namespace JE.Tests.Features.Downloads;

// `last=true` of arr/queue, arr/history and arr/requests: a page that opens gets what the services said last, marked as
// older, while they are asked again; it asks for that answer at once. Counted by what the services are asked.
[Collection("Plugin singleton")]
public sealed class ApiOpeningPageTests : IDisposable
{
    private readonly VirtualClock clock = new(DateTimeOffset.UnixEpoch);
    private string title = "First";

    public ApiOpeningPageTests() => SharedReads.Clock = SeerrDatabases.Clock = clock;
    public void Dispose() => SharedReads.Clock = SeerrDatabases.Clock = TimeProvider.System;

    /// <summary>Radarr and Seerr, whose rows are named by <see cref="title"/>; the caller sees every request.</summary>
    private SeerrFixture Services()
    {
        var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST_VIEW };
        var config = f.Plugin.Plugin.Configuration;
        (config.DownloadsPageEnabled, config.DownloadsShowHistory, config.DownloadsFilterByUserRequests, config.DownloadsPollIntervalSeconds) = (true, true, false, 5);
        config.RadarrInstances = JsonSerializer.Serialize(new[] { new { Name = "Radarr", Url = "http://radarr.invalid", ApiKey = "test-secret", Enabled = true } });
        f.Reply = request => request.RequestUri!.AbsolutePath switch
        {
            "/api/v3/queue" => IntegrationTransport.Response("{\"records\":[{\"id\":1,\"movie\":{\"title\":\"" + title + "\",\"tmdbId\":1},\"status\":\"downloading\",\"size\":100,\"sizeleft\":50}]}"),
            "/api/v3/history" => IntegrationTransport.Response("{\"records\":[{\"eventType\":\"downloadFolderImported\",\"date\":\"2026-11-02T00:00:00Z\",\"movie\":{\"title\":\"" + title + "\",\"tmdbId\":1}}]}"),
            "/api/v1/request" => IntegrationTransport.Response("{\"pageInfo\":{\"results\":1},\"results\":[{\"id\":71,\"type\":\"movie\",\"status\":1,\"media\":{\"title\":\"" + title + "\",\"mediaType\":\"movie\"},\"requestedBy\":{\"id\":27}}]}"),
            _ => IntegrationTransport.Response("{\"id\":71,\"status\":2}"),
        };
        return f;
    }

    private static int Asked(SeerrFixture f, string path) => f.Calls.Count(c => c.Path.StartsWith(path, StringComparison.Ordinal) && c.Method == "GET");

    private static async Task<(string? Title, bool Older)> Open(SeerrFixture f, string list, bool last)
    {
        var page = f.NewDownloads(f.UserId);
        if (last) page.Request.QueryString = new QueryString("?last=true");
        var answer = ApiRequestRowsTests.Answer(await (list switch
        {
            "queue" => page.GetDownloadQueue(),
            "history" => page.GetDownloadHistory(),
            _ => page.GetRequests(),
        }));
        return (answer.GetProperty(list == "requests" ? "requests" : "items")[0].GetProperty("title").GetString(), answer.GetProperty("older").GetBoolean());
    }

    [Theory]
    [InlineData("queue", 9)]
    [InlineData("history", 11 * 60)]
    public async Task APageThatOpensShowsTheLastDownloadsWhileTheCurrentOnesAreRead(string list, int minutes)
    {
        using var f = Services();
        Assert.Equal(("First", false), await Open(f, list, last: true));
        clock.Advance(TimeSpan.FromMinutes(minutes));
        title = "Second";
        var radarr = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        f.Hold = _ => radarr.Task;

        Assert.Equal(("First", true), await Open(f, list, last: true));
        var current = Open(f, list, last: false);
        radarr.SetResult();
        Assert.Equal(("Second", false), await current);
        Assert.Equal(("Second", false), await Open(f, list, last: true));
        Assert.Equal(2, Asked(f, "/api/v3/" + list));
    }

    [Theory]
    [InlineData("queue", 10)]
    [InlineData("history", 36 * 60)]
    public async Task WhatIsTooOldIsNotShown(string list, int minutes)
    {
        using var f = Services();
        await Open(f, list, last: false);
        clock.Advance(TimeSpan.FromMinutes(minutes));
        title = "Second";
        Assert.Equal(("Second", false), await Open(f, list, last: true));
    }

    // Without a kept list there is no last one to look for with a kept account.
    [Fact]
    public async Task WithNothingKeptAPageThatOpensReadsTheUsersOnce()
    {
        using var f = Services();
        f.Plugin.Plugin.Configuration.JellyseerrDisableCache = true;
        Assert.Equal(("First", false), await Open(f, "requests", last: true));
        Assert.Equal(1, Asked(f, "/api/v1/user?take=1000"));
    }

    // A caller who did not ask for the last answer never gets an older one.
    [Theory]
    [InlineData("queue")]
    [InlineData("history")]
    [InlineData("requests")]
    public async Task WhoeverDoesNotAskForItGetsNoOlderAnswer(string list)
    {
        using var f = Services();
        await Open(f, list, last: false);
        clock.Advance(TimeSpan.FromSeconds(5));
        title = "Second";
        Assert.Equal(("Second", false), await Open(f, list, last: false));
    }

    [Fact]
    public async Task APageThatOpensShowsTheLastRequestsWithoutAskingSeerr()
    {
        using var f = Services();
        Assert.Equal(("First", false), await Open(f, "requests", last: true));
        title = "Second";
        clock.Advance(TimeSpan.FromHours(35)); // the next evening
        var (answer, looks) = (f.Transport.SeerrDatabase!, 0);
        f.Transport.SeerrDatabase = () => { looks++; return answer(); };
        Assert.Equal(("First", true), await Open(f, "requests", last: true));
        Assert.Equal(0, looks);
        Assert.Equal(1, Asked(f, "/api/v1/request"));
        Assert.Equal(("Second", false), await Open(f, "requests", last: false));
        clock.Advance(TimeSpan.FromHours(36));
        Assert.False((await Open(f, "requests", last: true)).Older);
        Assert.Equal(3, Asked(f, "/api/v1/request"));
    }

    // Requests and Recommendations. An administrator is given more of Seerr's answers than anybody else, addresses and folders among it.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task NoKeyAddressFolderOrMailboxIsAmongWhatABrowserKeeps(bool admin)
    {
        using var f = Services();
        f.Permissions = JellyseerrPermission.REQUEST | JellyseerrPermission.REQUEST_VIEW | JellyseerrPermission.VIEW_ISSUES;
        var config = f.Plugin.Plugin.Configuration;
        config.JellyseerrUrls = "http://marked-seerr.invalid:5055";
        config.RadarrInstances = JsonSerializer.Serialize(new[] { new { Name = "Radarr", Url = "http://marked-radarr.invalid:7878/marked-base", ApiKey = "test-secret", Enabled = true } });
        const string Film = "\"movie\":{\"title\":\"First\",\"tmdbId\":1,\"path\":\"/marked/First\",\"images\":[{\"coverType\":\"poster\",\"url\":\"/marked-base/MediaCover/1/poster.jpg\"}]}";
        const string Servers = "\"serviceUrl\":\"http://marked-radarr.invalid:7878/movie/1\",\"mediaUrl\":\"http://marked-jellyfin.invalid/web/#/details\",\"iOSPlexUrl\":\"plex://marked\"";
        const string Sam = "{\"id\":27,\"email\":\"marked@example.org\",\"displayName\":\"marked@example.org\",\"username\":\"Sam\",\"avatar\":\"/avatarproxy/1\",\"settings\":{\"telegramChatId\":\"marked\"}}";
        f.Reply = request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath switch
        {
            "/marked-base/api/v3/queue" => "{\"records\":[{\"id\":1," + Film + ",\"status\":\"downloading\",\"size\":100,\"sizeleft\":50,\"outputPath\":\"/marked/First.mkv\",\"indexer\":\"marked\"}]}",
            "/marked-base/api/v3/history" => "{\"records\":[{\"eventType\":\"downloadFolderImported\",\"date\":\"2026-11-02T00:00:00Z\"," + Film + ",\"data\":{\"importedPath\":\"/marked/First.mkv\"}}]}",
            "/api/v1/request" => "{\"pageInfo\":{\"results\":1},\"results\":[{\"id\":71,\"type\":\"movie\",\"status\":1,\"rootFolder\":\"/marked\",\"profileName\":\"marked\",\"media\":{\"title\":\"First\",\"mediaType\":\"movie\"," + Servers + "},\"requestedBy\":" + Sam + "}]}",
            "/api/v1/issue" => "{\"pageInfo\":{\"results\":1},\"results\":[{\"id\":5,\"issueType\":1,\"status\":1,\"media\":{\"title\":\"First\",\"mediaType\":\"movie\"," + Servers + "},\"createdBy\":" + Sam + "}]}",
            "/api/v1/discover/trending" => "{\"page\":1,\"totalPages\":1,\"results\":[{\"id\":1,\"mediaType\":\"movie\",\"title\":\"First\",\"mediaInfo\":{\"status\":3," + Servers + ",\"requests\":[{\"id\":71,\"rootFolder\":\"/marked\",\"requestedBy\":" + Sam + "}]}}]}",
            _ => "{\"id\":71,\"status\":2}",
        });

        var (page, seerr) = (f.NewDownloads(f.UserId, admin), f.NewController(f.UserId, admin));
        JsonElement[] answers = [.. new[] { await page.GetDownloadQueue(), await page.GetDownloadHistory(), await page.GetRequests(), await seerr.GetJellyseerrIssues(null), await seerr.DiscoverTrending() }.Select(KeptAnswers.Body)];
        Assert.Equal(admin, answers.Any(answer => answer.GetRawText().Contains("marked-radarr", StringComparison.Ordinal)));
        await KeptAnswers.HoldNoneOf(["test-secret", "marked"], "First", answers);
    }

    // A proxy in front of Seerr can cut its answer short, or answer itself, and call that a success.
    [Theory]
    [InlineData("{\"pageInfo\":{\"results\":1},\"results\":[{\"id\":71,\"type\":\"mov")]
    [InlineData("[]")]
    [InlineData("\"Bad gateway\"")]
    [InlineData("{\"message\":\"Bad gateway\"}")]
    public async Task AnAnswerThatIsNoListIsNeitherKeptNorTheLastWord(string broken)
    {
        using var f = Services();
        var whole = f.Reply;
        f.Reply = request => request.RequestUri!.AbsolutePath == "/api/v1/request" ? IntegrationTransport.Response(broken) : whole(request);
        Assert.Equal(502, Status(await f.NewDownloads(f.UserId).GetRequests()));
        f.Reply = whole;
        Assert.Equal(("First", false), await Open(f, "requests", last: true));

        SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        f.Plugin.Plugin.Configuration.JellyseerrUrls = "http://first.invalid\nhttp://second.invalid";
        f.Reply = request => request.RequestUri! is { AbsolutePath: "/api/v1/request", Host: "first.invalid" } ? IntegrationTransport.Response(broken) : whole(request);
        Assert.Equal(("First", false), await Open(f, "requests", last: true));
    }

    // The first page ever: who requested what and when is there with Seerr's list; the titles follow with the whole answer.
    [Fact]
    public async Task APageThatOpensWithNothingToShowGetsTheListBeforeTheTitles()
    {
        using var f = Services();
        var tmdbId = ApiRequestRowsTests.NewTitleIds(1);
        var details = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var others = f.Reply;
        f.Reply = request => request.RequestUri!.AbsolutePath switch
        {
            "/api/v1/request" => IntegrationTransport.Response("{\"pageInfo\":{\"results\":1},\"results\":[{\"id\":71,\"type\":\"movie\",\"status\":1,\"createdAt\":\"2026-11-02T00:00:00Z\",\"media\":{\"tmdbId\":" + tmdbId + "},\"requestedBy\":{\"id\":27,\"displayName\":\"Ann\"}}]}"),
            var path when path.StartsWith("/api/v1/movie/", StringComparison.Ordinal) => IntegrationTransport.Response("{\"title\":\"Titled\",\"posterPath\":\"/p.jpg\"}"),
            _ => others!(request),
        };
        f.Hold = request => request.RequestUri!.AbsolutePath.StartsWith("/api/v1/movie/", StringComparison.Ordinal) ? details.Task : Task.CompletedTask;
        async Task<JsonElement> Ask(bool last)
        {
            var page = f.NewDownloads(f.UserId);
            if (last) page.Request.QueryString = new QueryString("?last=true");
            return ApiRequestRowsTests.Answer(await page.GetRequests());
        }

        var first = await Ask(last: true).WaitAsync(Until.Hang);
        var row = first.GetProperty("requests")[0];
        Assert.True(first.GetProperty("older").GetBoolean()); // nobody decides on it yet
        Assert.Equal((true, JsonValueKind.Null, "Ann", 1), (row.GetProperty("untitled").GetBoolean(), row.GetProperty("title").ValueKind, row.GetProperty("requestedBy").GetString(), row.GetProperty("requestStatus").GetInt32()));

        var whole = Ask(last: false);
        Assert.False(whole.IsCompleted);
        details.SetResult();
        var answer = await whole;
        row = answer.GetProperty("requests")[0];
        Assert.Equal((false, false, "Titled"), (answer.GetProperty("older").GetBoolean(), row.GetProperty("untitled").GetBoolean(), row.GetProperty("title").GetString()));
        Assert.Equal((1, 1), (Asked(f, "/api/v1/request"), Asked(f, "/api/v1/movie/")));

        // Whoever does not open a page waits for the titles, and Seerr is asked again a moment later.
        clock.Advance(TimeSpan.FromSeconds(3));
        await Ask(last: false);
        Assert.Equal(2, Asked(f, "/api/v1/request"));
    }

    // What everybody asked for is not in what a caller is shown who may only see their own.
    [Fact]
    public async Task ACallerWhoSeesOnlyTheirOwnRequestsNeverGetsTheListOfAll()
    {
        using var f = Services();
        await Open(f, "requests", last: false);
        f.Plugin.Plugin.Configuration.DownloadsFilterByUserRequests = true;
        title = "Mine";
        Assert.Equal(("Mine", false), await Open(f, "requests", last: true));
        Assert.Contains(f.Calls, c => c.Path.Contains("requestedBy=27") && c.User == "27");
        // Nor another person's own list: Seerr is asked for theirs (and what it says of somebody else is left out).
        var page = f.NewDownloads(f.OtherUserId);
        page.Request.QueryString = new QueryString("?last=true");
        var other = ApiRequestRowsTests.Answer(await page.GetRequests());
        Assert.False(other.GetProperty("older").GetBoolean());
        Assert.Equal(0, other.GetProperty("requests").GetArrayLength());
    }

    [Theory]
    [InlineData("decline")]
    [InlineData("remove")]
    [InlineData("request")]
    public async Task AfterAChangeThroughJellyfinNoOlderListIsShown(string action)
    {
        using var f = Services();
        await Open(f, "requests", last: false);
        f.Permissions = JellyseerrPermission.MANAGE_REQUESTS | JellyseerrPermission.REQUEST;
        SeerrCaches.ClearUserCaches();
        await Open(f, "requests", last: false);
        Assert.True((await Open(f, "requests", last: true)).Older);

        var page = f.NewDownloads(f.UserId);
        page.HttpContext.Request.Path = "/JellyfinEnhanced/arr/requests/71/decline";
        await (action switch
        {
            "decline" => page.ActOnRequest(71),
            "remove" => page.RemoveRequest(71),
            _ => f.NewController(f.UserId).JellyseerrRequest(JsonSerializer.SerializeToElement(new { mediaType = "movie", mediaId = 5 })),
        });
        title = "Second";
        Assert.Equal(("Second", false), await Open(f, "requests", last: true));
    }

    // Switched off by the administrator: Seerr's answers are not kept, for nobody.
    [Fact]
    public async Task WithTheSeerrCacheOffNoListIsKept()
    {
        using var f = Services();
        f.Plugin.Plugin.Configuration.JellyseerrDisableCache = true;
        await Open(f, "requests", last: false);
        Assert.False((await Open(f, "requests", last: true)).Older);
    }
}
