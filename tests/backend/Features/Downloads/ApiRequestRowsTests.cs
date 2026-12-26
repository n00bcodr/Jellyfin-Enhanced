using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Microsoft.AspNetCore.Mvc;
using static JE.Tests.Features.Seerr.ApiSeerrTests;

namespace JE.Tests.Features.Downloads;

// arr/requests: what full rows and fields=keys rows carry, and how orphan checks are shared (upstream 1764418f).
[Collection("Plugin singleton")]
public class ApiRequestRowsTests
{
    // The orphan answers are cached process-wide for 5 minutes, so each test asks about its own titles.
    private static int nextTitleId = 930_000;
    private static int NewTitleId() => Interlocked.Add(ref nextTitleId, 10);
    internal static int NewTitleIds(int count) => Interlocked.Add(ref nextTitleId, count + 10) - count;

    private static void WithArrInstances(SeerrFixture f)
    {
        f.Plugin.Plugin.Configuration.RadarrInstances = JsonSerializer.Serialize(new[] { new { Name = "Radarr", Url = "http://radarr.invalid", ApiKey = "test-secret", Enabled = true } });
        f.Plugin.Plugin.Configuration.SonarrInstances = JsonSerializer.Serialize(new[] { new { Name = "Sonarr", Url = "http://sonarr.invalid", ApiKey = "test-secret", Enabled = true } });
    }

    // A Seerr request page of 45 (20 per page): an approved movie and an approved show, both past the
    // 10-minute orphan grace period; a pending movie; and a row without media. Seerr user 27 is the
    // fixture's caller, 38 the other user, who made the show's request unless the page is one of the caller's own.
    private static string RequestPage(int movie, int show, int showTvdb, int pending, int showOwner = 38) => "{\"pageInfo\":{\"results\":45},\"results\":["
        + $"{{\"id\":71,\"type\":\"movie\",\"status\":2,\"createdAt\":\"2026-01-01T00:00:00Z\",\"media\":{{\"tmdbId\":{movie},\"mediaType\":\"movie\",\"status\":3}},\"requestedBy\":{{\"id\":27,\"displayName\":\"Me\"}}}},"
        + $"{{\"id\":72,\"type\":\"tv\",\"status\":2,\"createdAt\":\"2026-01-01T00:00:00Z\",\"media\":{{\"tmdbId\":{show},\"tvdbId\":{showTvdb},\"mediaType\":\"tv\",\"status\":3}},\"requestedBy\":{{\"id\":{showOwner},\"displayName\":\"Them\"}}}},"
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

    // A caller who sees the requests of all: Seerr lets them, and the admin setting that narrows the page to one's own is off.
    private static SeerrFixture EveryonesRequests(Func<HttpRequestMessage, HttpResponseMessage>? reply = null)
    {
        var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST_VIEW };
        if (reply != null) f.Reply = reply;
        f.Plugin.Plugin.Configuration.DownloadsFilterByUserRequests = false;
        return f;
    }

    internal static JsonElement Answer(IActionResult result) => JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value);
    // One title asked of an *arr instance; a full load also reads Sonarr's whole /api/v3/series list for the next air times.
    private static bool IsOrphanCheck(string path) => path.StartsWith("/api/v3/series?") || path.StartsWith("/api/v3/movie?");
    private static int OrphanChecks(SeerrFixture f) => f.Calls.Count(c => IsOrphanCheck(c.Path));
    private static bool IsLookup(string path) => path.StartsWith("/api/v1/movie/") || path.StartsWith("/api/v1/tv/") || path.StartsWith("/api/v3/");

    // What a full request row is built from; unchanged by #23.
    [Fact]
    public async Task FullRequestRowsCarryTitlesDatesAndOrphanState()
    {
        int movie = NewTitleId(), show = movie + 1, tvdb = movie + 2, pending = movie + 3;
        using var f = EveryonesRequests(RequestUpstream(RequestPage(movie, show, tvdb, pending)));
        WithArrInstances(f);
        var full = Answer(await f.Downloads().GetRequests());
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

    // The avatar proxy serves Seerr's own paths only: a picture elsewhere has no address to send.
    [Theory]
    [InlineData("/avatarproxy/abc?v=1", "/JellyfinEnhanced/proxy/avatar?path=%2Favatarproxy%2Fabc%3Fv%3D1")]
    [InlineData("https://gravatar.test/b", null)]
    [InlineData("//gravatar.test/b", null)]
    public async Task ARequesterPictureIsSentOnlyWhereTheProxyServesIt(string avatar, string? sent)
    {
        int movie = NewTitleId();
        var page = RequestPage(movie, movie + 1, movie + 2, movie + 3).Replace("\"displayName\":\"Me\"", $"\"displayName\":\"Me\",\"avatar\":\"{avatar}\"");
        using var f = EveryonesRequests(RequestUpstream(page));
        var row = Answer(await f.Downloads().GetRequests()).GetProperty("requests")[0];
        Assert.Equal(sent, row.GetProperty("requestedByAvatar").GetString());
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
        using var f = EveryonesRequests(RequestUpstream(RequestPage(movie, movie + 1, movie + 2, movie + 3)));
        WithArrInstances(f);
        var answer = Answer(await f.Downloads().GetRequests(filter: filter));
        Assert.Equal(ids, answer.GetProperty("requests").EnumerateArray().Select(r => r.GetProperty("id").GetInt32()));
        Assert.Equal(ids.Length, answer.GetProperty("totalResults").GetInt32());
        Assert.Single(f.Calls, c => c.Path.StartsWith("/api/v1/request?take=500&skip=0&filter=processing"));
    }

    // A row whose status is not a number fails the whole list.
    private const string UnreadableRequestPage = "{\"pageInfo\":{\"results\":1},\"results\":[{\"id\":1,\"type\":\"movie\",\"status\":\"approved\",\"media\":{\"tmdbId\":603},\"requestedBy\":{\"id\":27}}]}";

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
        AssertRequestsFetchFailed(await f.Downloads().GetRequests());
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
        using var f = EveryonesRequests(RequestUpstream(SeasonRequests(show, tvdb)));
        WithArrInstances(f);
        var rows = Rows(await f.Downloads().GetRequests(), "requests").EnumerateArray().ToList();
        Assert.Equal(3, rows.Count);
        Assert.All(rows, r => Assert.True(r.GetProperty("isOrphaned").GetBoolean()));
        // Within five minutes the answer is reused, for this and any other title row.
        var asked = f.Calls.Count(c => IsOrphanCheck(c.Path));
        Assert.All(Rows(await f.Downloads().GetRequests(), "requests").EnumerateArray(), r => Assert.True(r.GetProperty("isOrphaned").GetBoolean()));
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
        using var f = new SeerrFixture { Permissions = permissions, Reply = RequestUpstream(RequestPage(movie, show, tvdb, pending, ownOnly ? 27 : 38)) };
        WithArrInstances(f);
        f.Plugin.Plugin.Configuration.DownloadsFilterByUserRequests = filterByUser;
        f.SetUser(f.UserId, admin);

        var keys = Answer(await f.Downloads().GetRequests(userOnly: userOnly, fields: "keys"));
        var keysCalls = f.Calls.Select(c => c.Path).ToList();
        // Seerr checks an own-only read against the user's own rights too.
        Assert.Equal(ownOnly ? "27" : null, f.Calls.Single(c => c.Path.StartsWith("/api/v1/request")).User);
        f.Calls.Clear();
        var full = Answer(await f.Downloads().GetRequests(userOnly: userOnly));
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
        using var f = EveryonesRequests(RequestUpstream(RequestPage(movie, movie + 1, movie + 2, movie + 3)));
        WithArrInstances(f);
        var full = Answer(await f.Downloads().GetRequests(filter: filter));
        var keys = Answer(await f.Downloads().GetRequests(filter: filter, fields: "keys"));
        Assert.Equal(full.ToString(), keys.ToString());
        Assert.NotEmpty(keys.GetProperty("requests").EnumerateArray());
        Assert.All(keys.GetProperty("requests").EnumerateArray(), r => Assert.True(r.TryGetProperty("title", out _)));
    }

    [Fact]
    public async Task ARequestRowThatCannotBeReadStillAnswers502AsKeys()
    {
        using var f = new SeerrFixture { Reply = _ => IntegrationTransport.Response(UnreadableRequestPage) };
        AssertRequestsFetchFailed(await f.Downloads().GetRequests(fields: "keys"));
    }

    [Fact]
    public async Task AnyOtherFieldsValueAnswersFullRowsAndKeysIgnoresCase()
    {
        int movie = NewTitleId();
        using var f = EveryonesRequests(RequestUpstream(RequestPage(movie, movie + 1, movie + 2, movie + 3)));
        var rows = Answer(await f.Downloads().GetRequests(fields: "title")).GetProperty("requests");
        Assert.Equal("Film", rows[0].GetProperty("title").GetString());
        var keys = Answer(await f.Downloads().GetRequests(fields: "KEYS")).GetProperty("requests");
        Assert.Equal(new[] { "type", "tmdbId" }, keys[0].EnumerateObject().Select(p => p.Name));
    }

    [Fact]
    public async Task SeasonRequestsForOneShowShareOneSonarrLookup()
    {
        int show = NewTitleId(), tvdb = show + 1;
        var upstream = RequestUpstream(SeasonRequests(show, tvdb));
        var sonarr = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var f = EveryonesRequests();
        f.ReplyAsync = async (request, _) =>
        {
            if (IsOrphanCheck(request.RequestUri!.PathAndQuery)) await sonarr.Task;
            return upstream(request);
        };
        WithArrInstances(f);
        var load = f.Downloads().GetRequests();
        // Sonarr answers only when every row asks (or when a row asked on its own).
        await Until.True(() => ArrOrphanLookup.MostWaitersForTest == 3 || OrphanChecks(f) > 1, "the rows wait for one lookup");
        sonarr.SetResult();
        var rows = Rows(await load, "requests").EnumerateArray().ToList();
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
        using var f = EveryonesRequests();
        f.ReplyAsync = async (request, _) =>
        {
            if (IsOrphanCheck(request.RequestUri!.PathAndQuery)) await sonarr.Task;
            return upstream(request);
        };
        WithArrInstances(f);

        using var aborted = new CancellationTokenSource();
        f.Controller.HttpContext.RequestAborted = aborted.Token;
        var leaving = f.Downloads().GetRequests();
        await Until.True(() => OrphanChecks(f) > 0 && ArrOrphanLookup.MostWaitersForTest == 3 || OrphanChecks(f) > 1, "the first load's rows wait for the lookup it started");
        var staying = f.NewDownloads(f.OtherUserId).GetRequests();
        await Until.True(() => ArrOrphanLookup.MostWaitersForTest == 6 || OrphanChecks(f) > 1, "both loads' rows wait for one lookup");

        // The browser that left gets the error answer an aborted load always got.
        aborted.Cancel();
        Assert.Equal(502, Status(await leaving.WaitAsync(Until.Hang)));
        // The lookup it started keeps going for the other caller.
        sonarr.SetResult();
        var rows = Rows(await staying, "requests").EnumerateArray().ToList();
        Assert.Equal(3, rows.Count);
        Assert.All(rows, r => Assert.True(r.GetProperty("isOrphaned").GetBoolean()));
        Assert.Single(f.Calls, c => IsOrphanCheck(c.Path));

        // And its answer is kept: the next load asks Sonarr nothing.
        f.Controller.HttpContext.RequestAborted = CancellationToken.None;
        Assert.All(Rows(await f.Downloads().GetRequests(), "requests").EnumerateArray(), r => Assert.True(r.GetProperty("isOrphaned").GetBoolean()));
        Assert.Single(f.Calls, c => IsOrphanCheck(c.Path));
    }

    // A guarded caller's rows read the 4K Jellyfin id for Spoiler Guard, so an unreadable one fails the
    // list as keys as it does as full rows; a caller without guards reads it in neither.
    [Fact]
    public async Task AnUnreadable4kJellyfinIdFailsKeysRowsWhereItFailsFullRows()
    {
        int movie = NewTitleId();
        using var f = GuardedSeerr(out _);
        f.Permissions = JellyseerrPermission.REQUEST_VIEW;
        f.Plugin.Plugin.Configuration.DownloadsFilterByUserRequests = false;
        f.Reply = RequestUpstream("{\"pageInfo\":{\"results\":1},\"results\":[{\"id\":1,\"type\":\"movie\",\"status\":1,"
            + $"\"media\":{{\"tmdbId\":{movie},\"mediaType\":\"movie\",\"status\":2,\"jellyfinMediaId4k\":{{\"id\":1}}}},\"requestedBy\":{{\"id\":27}}}}]}}");
        AssertRequestsFetchFailed(await f.Downloads().GetRequests());
        AssertRequestsFetchFailed(await f.Downloads().GetRequests(fields: "keys"));
        f.SetUser(f.OtherUserId);
        Assert.Single(Rows(await f.Downloads().GetRequests(), "requests").EnumerateArray());
        Assert.Single(Rows(await f.Downloads().GetRequests(fields: "keys"), "requests").EnumerateArray());
    }

    // A full row reads the media object's own title only when Seerr's details have none, and always for
    // a row it can't look up (no type). Keys rows read it only in the second case.
    [Fact]
    public async Task KeysRowsReadTheMediaTitleOnlyWhereFullRowsAlwaysDo()
    {
        int movie = NewTitleId();
        string Page(string type) => "{\"pageInfo\":{\"results\":1},\"results\":[{\"id\":1," + type + "\"status\":1,"
            + $"\"media\":{{\"tmdbId\":{movie},\"mediaType\":\"movie\",\"status\":2,\"title\":{{\"en\":\"Film\"}}}},\"requestedBy\":{{\"id\":27}}}}]}}";
        using var f = EveryonesRequests(RequestUpstream(Page("\"type\":\"movie\",")));
        Assert.Equal("Film", Rows(await f.Downloads().GetRequests(), "requests")[0].GetProperty("title").GetString());
        Assert.Equal(movie, Rows(await f.Downloads().GetRequests(fields: "keys"), "requests")[0].GetProperty("tmdbId").GetInt32());

        f.Reply = RequestUpstream(Page(""));
        AssertRequestsFetchFailed(await f.Downloads().GetRequests());
        AssertRequestsFetchFailed(await f.Downloads().GetRequests(fields: "keys"));
    }

    // An admin points Sonarr at another instance while a lookup on the old one runs: a load after the
    // change asks the new instance, and the old answer is not kept for it.
    [Fact]
    public async Task OrphanAnswersFromBeforeASonarrChangeAreNotUsedAfterIt()
    {
        int show = NewTitleId(), tvdb = show + 1;
        var upstream = RequestUpstream(SeasonRequests(show, tvdb));
        var oldSonarr = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var f = EveryonesRequests();
        f.ReplyAsync = async (request, _) =>
        {
            // The old instance lacks the show, the new one has it.
            if (request.RequestUri!.Host == "sonarr.invalid" && IsOrphanCheck(request.RequestUri.PathAndQuery)) { await oldSonarr.Task; return IntegrationTransport.Response("[]"); }
            if (request.RequestUri!.Host == "sonarr-new.invalid") return IntegrationTransport.Response("[{\"titleSlug\":\"show\",\"path\":\"/tv/Show\"}]");
            return upstream(request);
        };
        WithArrInstances(f);
        var before = f.Downloads().GetRequests();
        await Until.True(() => OrphanChecks(f) > 0 && ArrOrphanLookup.MostWaitersForTest == 3, "the rows wait for the old instance");

        f.Plugin.Plugin.Configuration.SonarrInstances = JsonSerializer.Serialize(new[] { new { Name = "Sonarr", Url = "http://sonarr-new.invalid", ApiKey = "test-secret", Enabled = true } });
        var after = f.NewDownloads(f.OtherUserId).GetRequests();
        await Until.True(() => after.IsCompleted || ArrOrphanLookup.MostWaitersForTest > 3, "the load after the change is answered");
        Assert.True(after.IsCompleted, "the load after the change waits for the old instance's answer");
        oldSonarr.SetResult();
        Assert.All(Rows(await after, "requests").EnumerateArray(), r => Assert.False(r.GetProperty("isOrphaned").GetBoolean()));
        // The load that started on the old instance keeps its answer.
        Assert.All(Rows(await before, "requests").EnumerateArray(), r => Assert.True(r.GetProperty("isOrphaned").GetBoolean()));

        // The old answer, finished after the change, isn't what the next load gets: it reuses the new one.
        var asked = f.Calls.Count(c => IsOrphanCheck(c.Path));
        Assert.All(Rows(await f.Downloads().GetRequests(), "requests").EnumerateArray(), r => Assert.False(r.GetProperty("isOrphaned").GetBoolean()));
        Assert.Equal(asked, f.Calls.Count(c => IsOrphanCheck(c.Path)));
    }

    // A browser that goes away while Seerr answers the title details: its rows start no *arr lookup.
    [Fact]
    public async Task ACallerThatLeftDuringTheTitleLookupStartsNoArrLookup()
    {
        int show = NewTitleId(), tvdb = show + 1;
        var upstream = RequestUpstream(SeasonRequests(show, tvdb));
        using var aborted = new CancellationTokenSource();
        using var f = EveryonesRequests();
        f.ReplyAsync = (request, _) =>
        {
            if (request.RequestUri!.AbsolutePath.StartsWith("/api/v1/tv/")) aborted.Cancel();
            return Task.FromResult(upstream(request));
        };
        WithArrInstances(f);
        f.Controller.HttpContext.RequestAborted = aborted.Token;
        Assert.Equal(502, Status(await f.Downloads().GetRequests()));
        // Every row is done by now. A lookup one of them started would still run, or have asked Sonarr already.
        await Until.True(() => ArrOrphanLookup.RunningForTest == 0, "no lookup runs");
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
        using var f = EveryonesRequests();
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
        var leaving = f.Downloads().GetRequests();
        await Until.True(() => OrphanChecks(f) > 0, "Sonarr is asked");
        aborted.Cancel();
        Assert.Equal(502, Status(await leaving.WaitAsync(Until.Hang)));
        failing = false;
        sonarr.SetResult();
        await Until.True(() => ArrOrphanLookup.RunningForTest == 0, "the lookup ends");

        f.Controller.HttpContext.RequestAborted = CancellationToken.None;
        Assert.All(Rows(await f.Downloads().GetRequests(), "requests").EnumerateArray(), r => Assert.True(r.GetProperty("isOrphaned").GetBoolean()));
        Assert.Equal(2, f.Calls.Count(c => IsOrphanCheck(c.Path)));
    }

    // A Seerr, or something in front of it, that ignores requestedBy: the rows of others are gone before anything is looked up
    // for them, and neither the rows nor the totals tell that they exist. Scopes as above.
    [Theory]
    [InlineData(JellyseerrPermission.REQUEST, false, false, false)]
    [InlineData(JellyseerrPermission.REQUEST_VIEW, false, false, true)]
    [InlineData(JellyseerrPermission.REQUEST_VIEW, false, true, false)]
    [InlineData(JellyseerrPermission.NONE, true, true, true)]
    public async Task AnOwnOnlyListNeverHoldsTheRowsOfOthers(JellyseerrPermission permissions, bool admin, bool userOnly, bool filterByUser)
    {
        foreach (var fields in new[] { null, "keys" })
        {
            int movie = NewTitleId(), show = movie + 1, tvdb = movie + 2, pending = movie + 3;
            using var f = new SeerrFixture { Permissions = permissions, Reply = RequestUpstream(RequestPage(movie, show, tvdb, pending)) };
            WithArrInstances(f);
            f.Plugin.Plugin.Configuration.DownloadsFilterByUserRequests = filterByUser;
            f.SetUser(f.UserId, admin);

            var answer = Answer(await f.Downloads().GetRequests(userOnly: userOnly, fields: fields));

            Assert.Equal([movie.ToString(), pending.ToString(), ""], answer.GetProperty("requests").EnumerateArray().Select(r => r.GetProperty("tmdbId").ToString()));
            Assert.Equal(3, answer.GetProperty("totalResults").GetInt32());
            Assert.Equal(1, answer.GetProperty("totalPages").GetInt32());
            Assert.DoesNotContain("Them", answer.GetRawText(), StringComparison.Ordinal);
            Assert.DoesNotContain(f.Calls, c => c.Path.Contains($"/{show}") || c.Path.Contains($"={tvdb}"));
            var log = string.Concat(Directory.GetFiles(f.Plugin.Core.Root, "JellyfinEnhanced_*.log").Select(File.ReadAllText));
            Assert.Single(System.Text.RegularExpressions.Regex.Matches(log, "requests of other users"));
        }
    }

    // Seerr's rows name the requester as an object; the id alone is understood too. A row that names nobody is nobody's.
    [Theory]
    [InlineData("{\"id\":27}", true)]
    [InlineData("{\"id\":\"27\"}", true)]
    [InlineData("27", true)]
    [InlineData("\"27\"", true)]
    [InlineData("{\"id\":270}", false)]
    [InlineData("38", false)]
    [InlineData("null", false)]
    [InlineData("{}", false)]
    public async Task ARowIsTheCallersOnlyWhenItNamesThem(string requestedBy, bool own)
    {
        using var f = new SeerrFixture { Reply = RequestUpstream($"{{\"pageInfo\":{{\"results\":1}},\"results\":[{{\"id\":1,\"type\":\"movie\",\"status\":1,\"media\":{{\"tmdbId\":{NewTitleId()}}},\"requestedBy\":{requestedBy}}}]}}") };
        var answer = Answer(await f.Downloads().GetRequests(fields: "keys"));
        Assert.Equal(own ? 1 : 0, answer.GetProperty("requests").GetArrayLength());
        Assert.Equal(own ? 1 : 0, answer.GetProperty("totalResults").GetInt32());
    }
}
