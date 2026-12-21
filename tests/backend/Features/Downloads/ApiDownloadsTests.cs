using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Microsoft.AspNetCore.Mvc;
using static JE.Tests.Features.Seerr.ApiSeerrTests;

namespace JE.Tests.Features.Downloads;

// The Downloads routes (arr/queue, arr/history, arr/requests on JeDownloadsController) under Spoiler Guard, moved
// verbatim from tests/backend/Features/Seerr/ApiSeerrTests.cs (round 13), and the Remove request route; they share its Seerr fixture.
[Collection("Plugin singleton")]
public class ApiDownloadsTests
{
    // The Downloads caches are shared between users, so a guard can only be applied on the way out.
    [Fact]
    public async Task DownloadsHideGuardedEpisodeTitlesPerUserOverTheSharedCache()
    {
        using var f = GuardedSeerr(out _);
        f.Reply = _ => IntegrationTransport.Response("{\"records\":[{\"id\":1,\"series\":{\"title\":\"Show\",\"tvdbId\":71663},\"episode\":{\"seasonNumber\":2,\"episodeNumber\":5,\"title\":\"Secret title\"},\"status\":\"downloading\",\"size\":100,\"sizeleft\":50}]}");
        f.SetUser(f.UserId, admin: true);
        var guarded = Rows(await f.Downloads().GetDownloadQueue(), "items")[0];
        Assert.Equal("S02E05", guarded.GetProperty("subtitle").GetString());
        Assert.Equal("Show", guarded.GetProperty("title").GetString());
        f.SetUser(f.OtherUserId, admin: true);
        Assert.Equal("S02E05 - Secret title", Rows(await f.Downloads().GetDownloadQueue(), "items")[0].GetProperty("subtitle").GetString());
        f.SetUser(f.UserId, admin: true);
        Assert.Equal("S02E05", Rows(await f.Downloads().GetDownloadQueue(), "items")[0].GetProperty("subtitle").GetString());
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
        var rows = Rows(await f.Downloads().GetDownloadHistory(), "items");
        Assert.Equal("S02E05", rows[0].GetProperty("subtitle").GetString());
        Assert.Equal("S01E01 - Open title", rows[1].GetProperty("subtitle").GetString());
        Assert.False(string.IsNullOrEmpty(rows[0].GetProperty("date").GetString()));
    }

    // A failed instance is reported with the history, as with the queue, instead of reading as "no history".
    [Fact]
    public async Task HistoryNamesTheInstanceThatFailed()
    {
        using var f = GuardedSeerr(out _);
        f.Plugin.Plugin.Configuration.DownloadsShowHistory = true;
        f.Reply = _ => IntegrationTransport.Response("{}", 500);
        f.SetUser(f.UserId, admin: true);
        var body = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await f.Downloads().GetDownloadHistory()).Value);
        Assert.Empty(body.GetProperty("items").EnumerateArray());
        Assert.Equal("Sonarr", Assert.Single(body.GetProperty("errors").EnumerateArray()).GetProperty("instanceName").GetString());
    }

    // A non-administrator's rows are filtered by their Seerr requests: when that lookup fails, the
    // queue and history fail too, while "no requests" stays an empty list.
    [Fact]
    public async Task NonAdminQueueAndHistoryFailWhenTheSeerrRequestLookupFails()
    {
        using var f = GuardedSeerr(out _);
        f.Plugin.Plugin.Configuration.DownloadsShowHistory = true;
        var seerrDown = true;
        f.Reply = request => request.RequestUri!.AbsolutePath == "/api/v1/request"
            ? (seerrDown ? IntegrationTransport.Response("{}", 500) : IntegrationTransport.Response("{\"results\":[]}"))
            : IntegrationTransport.Response("{\"records\":[]}");
        f.SetUser(f.UserId);
        Assert.Equal(502, Assert.IsType<ObjectResult>(await f.Downloads().GetDownloadQueue()).StatusCode);
        Assert.Equal(502, Assert.IsType<ObjectResult>(await f.Downloads().GetDownloadHistory()).StatusCode);
        seerrDown = false;
        Assert.Empty(Rows(await f.Downloads().GetDownloadQueue(), "items").EnumerateArray());
        Assert.Empty(Rows(await f.Downloads().GetDownloadHistory(), "items").EnumerateArray());
    }

    // The page polls arr/queue and arr/history together: a non-administrator's Seerr request list is
    // read once for both (and for the next poll inside the poll interval), and per Seerr user.
    [Fact]
    public async Task NonAdminQueueAndHistoryShareOneSeerrRequestRead()
    {
        using var f = GuardedSeerr(out _);
        f.Plugin.Plugin.Configuration.DownloadsShowHistory = true;
        f.Plugin.Plugin.Configuration.DownloadsPollIntervalSeconds = 300;
        f.Reply = request => request.RequestUri!.AbsolutePath == "/api/v1/request"
            ? IntegrationTransport.Response("{\"results\":[{\"requestedBy\":{\"id\":27},\"media\":{\"tmdbId\":1433,\"mediaType\":\"tv\"}}]}")
            : IntegrationTransport.Response("{\"records\":[]}");
        f.SetUser(f.UserId);
        await Task.WhenAll(f.Downloads().GetDownloadQueue(), f.Downloads().GetDownloadHistory());
        await f.Downloads().GetDownloadQueue();
        Assert.Single(f.Calls, c => c.Path.StartsWith("/api/v1/request?"));
        f.SetUser(f.OtherUserId);
        await f.Downloads().GetDownloadQueue();
        Assert.Equal(2, f.Calls.Count(c => c.Path.StartsWith("/api/v1/request?")));
    }

    // Seerr bumps updatedAt when it approves a request: an old request approved a minute ago is still inside the
    // grace period, so it is not looked up in Sonarr (and a "missing" answer cached) before Seerr has sent it on
    // (upstream 9b9bff21, #1144). Ids are unique per case: the lookup cache is shared.
    [Theory]
    [InlineData(914401, -1, false)]
    [InlineData(914402, -60, true)]
    [InlineData(914403, null, true)]
    public async Task TheOrphanGracePeriodCountsFromApproval(int tvdbId, int? updatedMinutesAgo, bool lookedUp)
    {
        using var f = GuardedSeerr(out _);
        var updatedAt = updatedMinutesAgo is int minutes
            ? ",\"updatedAt\":\"" + DateTime.UtcNow.AddMinutes(minutes).ToString("o") + "\""
            : string.Empty;
        var requests = "{\"pageInfo\":{\"results\":1},\"results\":[{\"id\":1,\"type\":\"tv\",\"status\":2,\"createdAt\":\"2026-01-01T00:00:00Z\"" + updatedAt
            + ",\"media\":{\"tmdbId\":" + (tvdbId + 1) + ",\"tvdbId\":" + tvdbId + ",\"status\":3},\"requestedBy\":{\"displayName\":\"A\"}}]}";
        f.Reply = request => request.RequestUri!.AbsolutePath switch
        {
            "/api/v1/request" => IntegrationTransport.Response(requests),
            "/api/v3/series" => IntegrationTransport.Response("[]"),
            _ => IntegrationTransport.Response("{\"name\":\"Show\",\"firstAirDate\":\"2005-02-06\"}"),
        };
        f.SetUser(f.UserId, admin: true);

        var row = Rows(await f.Downloads().GetRequests(), "requests")[0];

        Assert.Equal(lookedUp, f.Calls.Any(c => c.Path.StartsWith("/api/v3/series?tvdbId=", StringComparison.Ordinal)));
        Assert.Equal(lookedUp, row.GetProperty("isOrphaned").GetBoolean());
    }

    [Fact]
    public async Task RequestRowsHideGuardedDatesWhileComingSoonStillWorks()
    {
        using var f = GuardedSeerr(out _);
        const string Requests = "{\"pageInfo\":{\"results\":1},\"results\":[{\"id\":1,\"type\":\"tv\",\"status\":2,\"createdAt\":\"2026-01-01T00:00:00Z\",\"media\":{\"tmdbId\":1433,\"tvdbId\":71663,\"status\":4},\"requestedBy\":{\"displayName\":\"A\"}}]}";
        const string Show = "{\"name\":\"Show\",\"firstAirDate\":\"2005-02-06\",\"posterPath\":\"/p.jpg\",\"nextEpisodeToAir\":{\"airDate\":\"2099-01-01\"}}";
        f.Reply = request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/api/v1/tv/1433" ? Show : Requests);
        f.SetUser(f.UserId, admin: true);
        var row = Rows(await f.Downloads().GetRequests(), "requests")[0];
        Assert.Equal(JsonValueKind.Null, row.GetProperty("nextAirDate").ValueKind);
        Assert.Equal(JsonValueKind.Null, row.GetProperty("initialAirDate").ValueKind);
        Assert.True(row.GetProperty("isComingSoon").GetBoolean());
        Assert.Equal("Show", row.GetProperty("title").GetString());
        f.SetUser(f.OtherUserId, admin: true);
        Assert.Equal("2099-01-01", Rows(await f.Downloads().GetRequests(), "requests")[0].GetProperty("nextAirDate").GetString());
    }

    // Upstream e550fe19: a show's next episode takes Sonarr's air time, a movie's digital date the user's country.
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
        var row = Rows(await f.Downloads().GetRequests(), "requests")[0];
        Assert.Equal(expected, row.GetProperty("nextAirDate").GetString());
        Assert.True(row.GetProperty("isComingSoon").GetBoolean());
        // Spoiler Guard hides Sonarr's time as it does TMDB's date.
        f.SetUser(f.UserId, admin: true);
        Assert.Equal(JsonValueKind.Null, Rows(await f.Downloads().GetRequests(), "requests")[0].GetProperty("nextAirDate").ValueKind);
    }

    [Fact]
    public async Task RequestRowsTakeTheEarliestAirTimeAcrossSonarrsAndAskNoneWhenNoneIsConnected()
    {
        using var f = GuardedSeerr(out _);
        Sonarr(f, "later", "sooner");
        f.Reply = request => ShowReply(request, host => IntegrationTransport.Response(
            "[{\"tvdbId\":71663,\"nextAiring\":\"2099-0" + (host == "sooner.invalid" ? "5" : "6") + "-01T01:00:00Z\"}]"));
        f.SetUser(f.OtherUserId, admin: true);
        Assert.Equal("2099-05-01T01:00:00Z", Rows(await f.Downloads().GetRequests(), "requests")[0].GetProperty("nextAirDate").GetString());

        Sonarr(f);
        f.Calls.Clear();
        Assert.Equal("2099-04-26", Rows(await f.Downloads().GetRequests(), "requests")[0].GetProperty("nextAirDate").GetString());
        Assert.DoesNotContain(f.Calls, c => c.Path.StartsWith("/api/v3/"));
    }

    private static string Country(string iso, params (int Type, string Date)[] dates) => JsonSerializer.Serialize(new
    {
        iso_3166_1 = iso,
        release_dates = dates.Select(d => new { type = d.Type, release_date = d.Date + "T00:00:00.000Z" })
    });

    private static async Task<string?> DigitalDate(SeerrFixture f) =>
        Rows(await f.Downloads().GetRequests(), "requests")[0].GetProperty("digitalReleaseDate").GetString();

    // An approved movie already in cinemas with no digital date yet stays Coming Soon until its digital release
    // (upstream 04a56b8f, #1145); a past digital date ends it.
    [Theory]
    [InlineData(false, true)]
    [InlineData(true, false)]
    public async Task AMovieInCinemasStaysComingSoonUntilItsDigitalRelease(bool digitalOut, bool comingSoon)
    {
        using var f = GuardedSeerr(out _);
        f.Plugin.Plugin.Configuration.DEFAULT_REGION = "US";
        var dates = digitalOut ? new[] { (3, "2025-12-01"), (4, "2026-01-15") } : new[] { (3, "2025-12-01") };
        var movie = "{\"title\":\"Film\",\"releaseDate\":\"2025-12-01\",\"releases\":{\"results\":[" + Country("US", dates) + "]}}";
        f.Reply = request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/api/v1/movie/603" ? movie : MovieRequest);
        f.SetUser(f.OtherUserId, admin: true);

        var row = Rows(await f.Downloads().GetRequests(), "requests")[0];

        Assert.Equal("2025-12-01", row.GetProperty("theatricalReleaseDate").GetString());
        Assert.Equal(comingSoon, row.GetProperty("isComingSoon").GetBoolean());
    }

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

    // Upstream 6916b31b (#1050): DELETE arr/requests/{requestId}, the Requests page's Remove request button.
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

    [Fact]
    public async Task ARequesterRemovesTheirOwnApprovedRequestWithoutManagePermission()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST, Reply = RequestOwners() };
        Assert.Equal(200, Status(await f.Downloads().RemoveRequest(5)));
        var delete = Assert.Single(f.Calls, c => c.Method == "DELETE");
        Assert.Equal("/api/v1/request/5", delete.Path);
        // Sent as the Seerr admin: Seerr itself would refuse an owner's approved request.
        Assert.Null(delete.User);
    }

    [Fact]
    public async Task SomeoneElsesRequestNeedsManagePermission()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST, Reply = RequestOwners() };
        Assert.Equal(403, Status(await f.Downloads().RemoveRequest(6)));
        Assert.DoesNotContain(f.Calls, c => c.Method == "DELETE");

        f.Permissions = JellyseerrPermission.REQUEST | JellyseerrPermission.MANAGE_REQUESTS;
        SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        Assert.Equal(200, Status(await f.Downloads().RemoveRequest(6)));
        Assert.Single(f.Calls, c => c.Method == "DELETE" && c.Path == "/api/v1/request/6");
    }

    [Fact]
    public async Task AJellyfinAdminRemovesAnyRequest()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.NONE, Reply = RequestOwners() };
        f.SetUser(f.UserId, admin: true);
        Assert.Equal(200, Status(await f.Downloads().RemoveRequest(6)));
        Assert.Single(f.Calls, c => c.Method == "DELETE");
    }

    [Fact]
    public async Task ARequestDeletedBetweenTheReadAndTheDeleteCountsAsRemoved()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST, Reply = RequestOwners(deleteStatus: 404) };
        Assert.Equal(200, Status(await f.Downloads().RemoveRequest(5)));
    }

    [Fact]
    public async Task AMissingRequestCountsAsRemovedForManagersOnly()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST | JellyseerrPermission.MANAGE_REQUESTS, Reply = RequestOwners(getStatus: 404) };
        Assert.Equal(200, Status(await f.Downloads().RemoveRequest(5)));

        // A plain user gets the answer they would get for someone else's request, so the ids
        // of existing requests cannot be probed.
        f.Permissions = JellyseerrPermission.REQUEST;
        SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        Assert.Equal(403, Status(await f.Downloads().RemoveRequest(5)));
        Assert.DoesNotContain(f.Calls, c => c.Method == "DELETE");
    }

    [Fact]
    public async Task AFailedDeleteIsReported()
    {
        using var f = new SeerrFixture { Reply = RequestOwners(deleteStatus: 500) };
        Assert.NotEqual(200, Status(await f.Downloads().RemoveRequest(5)));
    }

    [Fact]
    public async Task AnUnlinkedUserCannotRemoveRequests()
    {
        using var f = new SeerrFixture { Reply = RequestOwners() };
        f.SetUser(Guid.NewGuid());
        Assert.Equal(404, Status(await f.Downloads().RemoveRequest(5)));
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
        const string Film = "{\"id\":603,\"title\":\"Film\",\"overview\":\"Secret plot\"}";
        f.Reply = request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/api/v1/request" ? Requests : Film);
        f.SetUser(f.UserId, admin);
        var rows = Rows(await f.Downloads().GetRequests(), "requests").EnumerateArray().ToList();
        Assert.Equal(own, rows.Single(r => r.GetProperty("id").GetInt32() == 5).GetProperty("canRemove").GetBoolean());
        Assert.Equal(others, rows.Single(r => r.GetProperty("id").GetInt32() == 6).GetProperty("canRemove").GetBoolean());
    }

    // Upstream 83b32f50: Seerr keeps the 4K copy's state and library item apart from the HD copy's.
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
        const string Film = "{\"id\":603,\"title\":\"Film\",\"overview\":\"Secret plot\"}";
        f.Reply = request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/api/v1/request" ? requests : Film);
        f.SetUser(f.UserId, admin: true);
        var row = Rows(await f.Downloads().GetRequests(), "requests")[0];
        Assert.Equal(status, row.GetProperty("mediaStatus").GetString());
        Assert.Equal(item, row.GetProperty("jellyfinMediaId").GetString());
    }
}
