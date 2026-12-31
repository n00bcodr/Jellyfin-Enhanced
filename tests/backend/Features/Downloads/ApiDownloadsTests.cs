using System.Text.Json;
using Jellyfin.Data;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Http;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using Microsoft.AspNetCore.Mvc;
using static JE.Tests.Features.Seerr.ApiSeerrTests;
using CalendarTests = JE.Tests.Features.Calendar.CalendarLibraryItemTests;
using Library = JE.Tests.Features.Calendar.CalendarLibraryItemTests.Lab;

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
        var items = Rows(await f.Downloads().GetDownloadQueue(), "items");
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
        var rows = Rows(await f.Downloads().GetDownloadHistory(), "items");
        Assert.Equal("S02E05", rows[0].GetProperty("subtitle").GetString());
        Assert.Equal("S01E01 - Open title", rows[1].GetProperty("subtitle").GetString());
        Assert.False(string.IsNullOrEmpty(rows[0].GetProperty("date").GetString()));
    }

    // Sonarr names the show by its TVDB and its IMDb number; Jellyfin may know only one of them, or none and the episode's own.
    // A guard can be on the user's list, or still to come for a show that was just added or was asked for at Seerr.
    [Theory]
    [InlineData("list", "Tvdb", "100")]
    [InlineData("list", "Imdb", "tt100")]
    [InlineData("list", "", "")]
    [InlineData("added", "Tvdb", "100")]
    [InlineData("added", "Imdb", "tt100")]
    [InlineData("requested", "Imdb", "tt100")]
    public async Task ADownloadOfAGuardedShowIsNotNamedWhicheverNumberTheLibraryKnowsTheShowBy(string guard, string provider, string number)
    {
        using var library = Downloading();
        library.F.Plugin.Configuration.SpoilerAutoEnableOnLibraryAdd = guard == "added";
        List<(string, string)> numbers = provider.Length > 0 ? [(provider, number)] : [];
        if (guard == "requested") numbers.Add(("Tmdb", "981400"));
        var show = guard == "list" ? library.Add<Series>(open: true, [.. numbers]) : Guid.Empty;
        library.Guard(state =>
        {
            if (guard == "list") state.Series[show.ToString("N")] = new();
            if (guard == "requested") state.PendingTmdb["tv:981400"] = new();
        });
        if (guard != "list") show = library.Add<Series>(open: true, [.. numbers]);
        library.AddEpisode(show, "200", watched: true);
        library.AddEpisode(show, "201", watched: false);

        var lists = await QueueAndHistory(library, "Sonarr", "subtitle");
        Assert.All(lists, list => Assert.Equal("S01E02", list[1]));
        // What the viewer has watched of a show on their list keeps its name.
        if (guard == "list") Assert.All(lists, list => Assert.Equal("S01E01 - Pilot", list[0]));

        // Nobody else's rows change, nor another show's.
        library.F.Plugin.Configuration.SpoilerAutoEnableOnLibraryAdd = false;
        library.Guard(state => state.Series[Guid.NewGuid().ToString("N")] = new());
        Assert.All(await QueueAndHistory(library, "Sonarr", "subtitle"), list => Assert.Equal(["S01E01 - Pilot", "S01E02 - Finale"], list));
    }

    [Theory]
    [MemberData(nameof(CalendarTests.OneGuardedCopy), MemberType = typeof(CalendarTests))]
    public async Task OneGuardedCopyOfAShowIsEnough(string guarded, string other, bool guardedFirst)
    {
        using var library = Downloading();
        CalendarTests.AddTwoCopies(library, guarded, other, guardedFirst);
        Assert.All(await QueueAndHistory(library, "Sonarr", "subtitle"), list => Assert.Equal(["S01E01", "S01E02"], list));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task OneGuardedCopyOfAFilmIsEnough(bool guardedFirst)
    {
        using var library = Downloading();
        library.F.Plugin.Configuration.SpoilerKeepMoviePosters = false;
        CalendarTests.AddTwoFilms(library, guardedFirst);
        Assert.All(await QueueAndHistory(library, "Radarr", "posterUrl"), list => Assert.Equal([null], list));
    }

    // Whichever of the two is found for the row, and whichever number the episodes have.
    [Theory]
    [InlineData("Tvdb", "100", "200", true)]
    [InlineData("Tvdb", "100", "200", false)]
    [InlineData("Imdb", "tt100", "tt200", true)]
    [InlineData("Imdb", "tt100", "tt200", false)]
    public async Task AnEpisodeWatchedInOneOfTwoCopiesKeepsItsName(string provider, string show, string episode, bool watchedFirst)
    {
        using var library = Downloading();
        Guid[] shows = [library.Add<Series>(open: true, (provider, show)), library.Add<Series>(open: true, (provider, show))];
        library.Guard(state => { foreach (var copy in shows) state.Series[copy.ToString("N")] = new(); });
        library.AddEpisode(shows[0], episode, watched: watchedFirst, provider);
        library.AddEpisode(shows[1], episode, watched: !watchedFirst, provider);
        Assert.All(await QueueAndHistory(library, "Sonarr", "subtitle"), list => Assert.Equal(["S01E01 - Pilot", "S01E02"], list));
    }

    [Theory]
    [InlineData("list", "Tmdb", "550")]
    [InlineData("list", "Imdb", "tt550")]
    [InlineData("added", "Tmdb", "550")]
    public async Task ADownloadOfAGuardedFilmHasNoPictureWhicheverNumberTheLibraryKnowsItBy(string guard, string provider, string number)
    {
        using var library = Downloading();
        var config = library.F.Plugin.Configuration;
        (config.SpoilerKeepMoviePosters, config.SpoilerAutoEnableOnLibraryAdd) = (false, guard == "added");
        var film = guard == "list" ? library.Add<Movie>(open: true, (provider, number)) : Guid.Empty;
        library.Guard(state => { if (guard == "list") state.Movies[film.ToString("N")] = new(); });
        if (guard == "added") library.Add<Movie>(open: true, (provider, number));
        Assert.All(await QueueAndHistory(library, "Radarr", "posterUrl"), list => Assert.Equal([null], list));
    }

    // The page asks again every few seconds, and the database has no index for a number.
    [Fact]
    public async Task TheTitlesOfAllDownloadsAreLookedUpOnceAndOnlyForSomebodyWithGuards()
    {
        using var library = Downloading();
        library.Guard(_ => { });
        await QueueAndHistory(library, "Sonarr", "subtitle");
        Assert.Equal(0, library.Lookups);

        library.Guard(state => state.Series[Guid.NewGuid().ToString("N")] = new());
        for (var refresh = 0; refresh < 3; refresh++) await QueueAndHistory(library, "Sonarr", "subtitle");
        Assert.Equal(1, library.Lookups);
    }

    // Two episodes of a show and a film are being downloaded, and were downloaded before.
    private static Library Downloading()
    {
        var library = new Library { Role = "Administrator" };
        var config = library.F.Plugin.Configuration;
        config.DownloadsPageEnabled = config.ShowDownloadsInRequests = config.DownloadsShowHistory = true;
        library.Episodes = JsonSerializer.Serialize(new
        {
            records = new[] { "Pilot", "Finale" }.Select((title, index) => new
            {
                id = index + 1, status = "downloading", size = 100, sizeleft = 50, eventType = "downloadFolderImported", downloadId = title, date = "2026-11-01T00:00:00Z",
                series = new { title = "Series", tvdbId = 100, imdbId = "tt100" }, episode = new { title, seasonNumber = 1, episodeNumber = index + 1, tvdbId = 200 + index, imdbId = "tt" + (200 + index) },
            }),
        });
        library.Movies = JsonSerializer.Serialize(new
        {
            records = new[]
            {
                new
                {
                    id = 1, status = "downloading", size = 100, sizeleft = 50, eventType = "downloadFolderImported", downloadId = "film", date = "2026-11-01T00:00:00Z",
                    movie = new { title = "Film", year = 2026, tmdbId = 550, imdbId = "tt550", images = new[] { new { coverType = "poster", remoteUrl = "https://image.invalid/p.jpg" } } },
                },
            },
        });
        return library;
    }

    // One field of each row a service gave: in the queue, and in the history.
    private static async Task<List<string?[]>> QueueAndHistory(Library library, string source, string field)
    {
        var page = library.Controller<JeDownloadsController>();
        return [.. new[] { await page.GetDownloadQueue(), await page.GetDownloadHistory() }.Select(answer => Rows(answer, "items").EnumerateArray()
            .Where(row => row.GetProperty("source").GetString() == source).Select(row => row.GetProperty(field).GetString()).ToArray())];
    }

    // A 200 without a list is not Sonarr's answer (a proxy's, say): it must not read as "nothing is downloading".
    [Theory]
    [InlineData("")][InlineData("null")][InlineData("{}")][InlineData("{\"message\":\"busy\"}")]
    public async Task AnAnswerWithoutAListIsAFailureOfThatInstance(string body)
    {
        using var f = new SeerrFixture();
        f.SetUser(f.UserId, admin: true);
        f.Plugin.Plugin.Configuration.DownloadsPageEnabled = true;
        f.Plugin.Plugin.Configuration.SonarrInstances = JsonSerializer.Serialize(new[] { new { Name = "Sonarr", Url = "http://sonarr.invalid", ApiKey = "test-secret", Enabled = true } });
        f.Plugin.Plugin.Configuration.RadarrInstances = JsonSerializer.Serialize(new[] { new { Name = "Radarr", Url = "http://radarr.invalid", ApiKey = "test-secret", Enabled = true } });
        f.Reply = _ => IntegrationTransport.Response(body);
        foreach (var answer in new[] { await f.Downloads().GetDownloadQueue(), await f.Downloads().GetDownloadHistory(), await f.Calendar().GetCalendarEvents() })
        {
            var errors = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(answer).Value).GetProperty("errors").EnumerateArray();
            Assert.Equal(["Sonarr invalid response", "Radarr invalid response"], errors.Select(e => $"{e.GetProperty("instanceName").GetString()} {e.GetProperty("reason").GetString()}"));
        }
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
        var error = Assert.Single(body.GetProperty("errors").EnumerateArray());
        Assert.Equal("Sonarr", error.GetProperty("instanceName").GetString());

        // The API reference names every returned field, so a caller knows a failed read can be told from an empty one.
        var row = Assert.Single(File.ReadLines(Path.Combine(Architecture.Arch.RepoRoot, "docs", "advanced", "api.md")),
            line => line.StartsWith("| GET | `arr/history` |", StringComparison.Ordinal));
        Assert.Contains("`{" + string.Join(",", body.EnumerateObject().Select(field => field.Name)) + "}`", row, StringComparison.Ordinal);
        Assert.Contains("`{" + string.Join(",", error.EnumerateObject().Select(field => field.Name)) + "}`", row, StringComparison.Ordinal);
    }

    // Which Sonarr or Radarr failed and why is for administrators. Anyone else learns that something is missing, from one entry
    // without a name or a reason, and Dev Mode opens the technical texts to everybody, without the names an administrator gave. The rows are cached for all callers at once.
    [Theory]
    [InlineData("refused", "No connection could be made to 10.9.8.7:8989")]
    [InlineData("http", "HTTP 503")]
    [InlineData("silent", "network error")]
    [InlineData("shape", "invalid response")]
    [InlineData("damaged", "config corrupt")]
    public async Task OnlyAdministratorsSeeWhySonarrOrRadarrFailed(string failure, string technical)
    {
        var seesAll = new Jellyfin.Database.Implementations.Entities.User("viewer", "default", "default") { Id = Guid.NewGuid() };
        seesAll.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllFolders, true);
        using var f = new SeerrFixture((_, users) =>
        {
            Moq.Mock.Get(users).Setup(u => u.GetUserById(seesAll.Id)).Returns(seesAll);
            return [];
        });
        var config = f.Plugin.Plugin.Configuration;
        config.DownloadsPageEnabled = config.DownloadsShowHistory = config.CalendarPageEnabled = true;
        config.DownloadsFilterByUserRequests = config.DownloadsHistoryAdminOnly = config.CalendarForceOnlyRequested = config.CalendarFilterByLibraryAccess = false;
        config.SonarrInstances = failure == "damaged" ? "{broken" : JsonSerializer.Serialize(new[] { new { Name = "Cellar box", Url = "http://sonarr.invalid", ApiKey = "test-secret", Enabled = true } });
        config.RadarrInstances = JsonSerializer.Serialize(new[] { new { Name = "Attic box", Url = "http://radarr.invalid", ApiKey = "test-secret", Enabled = true } });
        f.Reply = _ => failure switch
        {
            "refused" => throw new HttpRequestException("No connection could be made to 10.9.8.7:8989"),
            "http" => IntegrationTransport.Response("{}", 503),
            _ => IntegrationTransport.Response("{\"message\":\"busy\"}"),
        };
        // Known to be away, a service is not even asked: that is told the same way.
        using var silent = new HttpMessageInvoker(new SilentServiceHandler { InnerHandler = new IntegrationTransport((_, _) => throw new HttpRequestException(HttpRequestError.ConnectionError, "refused")) });
        if (failure == "silent") f.ReplyAsync = silent.SendAsync;
        async Task<JsonElement[]> Answers() =>
        [
            JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await f.Downloads().GetDownloadQueue()).Value),
            JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await f.Downloads().GetDownloadHistory()).Value),
            JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await f.Calendar().GetCalendarEvents()).Value),
        ];

        // The administrator asks first, so the others are answered from the same kept rows.
        f.SetUser(f.UserId, admin: true);
        var names = failure == "damaged" ? new[] { "Sonarr", "Attic box" } : ["Cellar box", "Attic box"];
        foreach (var answer in await Answers())
        {
            Assert.Equal(names, answer.GetProperty("errors").EnumerateArray().Select(e => e.GetProperty("instanceName").GetString()));
            if (failure != "refused") Assert.Contains(technical, answer.GetProperty("errors")[0].GetProperty("reason").GetString());
        }

        f.SetUser(f.OtherUserId);
        foreach (var answer in await Answers())
        {
            var error = Assert.Single(answer.GetProperty("errors").EnumerateArray());
            Assert.Equal("sources_unavailable", error.GetProperty("code").GetString());
            foreach (var hidden in new[] { "Sonarr", "Radarr", "box", "HTTP", "10.9.8.7", "invalid", "corrupt", "logs" })
                Assert.DoesNotContain(hidden, answer.GetRawText(), StringComparison.OrdinalIgnoreCase);
        }

        // Dev Mode tells everybody why. What the administrator has called the services is still not for an account with a limit.
        config.DevMode = true;
        foreach (var answer in await Answers())
        {
            var errors = answer.GetProperty("errors").EnumerateArray().ToList();
            Assert.Equal(["Sonarr", "Radarr"], errors.Select(e => e.GetProperty("instanceName").GetString()));
            Assert.Equal(["Sonarr", "Radarr"], errors.Select(e => e.GetProperty("source").GetString()));
            if (failure != "refused") Assert.Contains(technical, errors[0].GetProperty("reason").GetString());
            foreach (var hidden in new[] { "box", "10.9.8.7", ".invalid" })
                Assert.DoesNotContain(hidden, answer.GetRawText(), StringComparison.OrdinalIgnoreCase);
        }

        // Somebody from whom nothing is kept reads the names, and the administrator's entries are as they were.
        for (var admin = 0; admin < 2; admin++)
        {
            f.SetUser(admin == 1 ? f.UserId : seesAll.Id, admin: admin == 1);
            foreach (var answer in await Answers())
                Assert.Equal(names, answer.GetProperty("errors").EnumerateArray().Select(e => e.GetProperty("instanceName").GetString()));
        }
    }

    // A damaged instance list, or one with every instance switched off, reads nothing: the history says so, as the queue does.
    [Theory]
    [InlineData("{broken", "config corrupt — see server logs")]
    [InlineData("[{\"Name\":\"One\",\"Url\":\"http://one.invalid\",\"ApiKey\":\"test-secret\",\"Enabled\":false}]", "all {0} instances are disabled")]
    public async Task HistoryAndQueueSayWhyNoInstanceWasRead(string instances, string reason)
    {
        using var f = GuardedSeerr(out _);
        f.Plugin.Plugin.Configuration.DownloadsShowHistory = true;
        f.Plugin.Plugin.Configuration.SonarrInstances = instances;
        f.Plugin.Plugin.Configuration.RadarrInstances = instances;
        f.SetUser(f.UserId, admin: true);
        string[] expected = ["Sonarr: " + string.Format(reason, "Sonarr"), "Radarr: " + string.Format(reason, "Radarr")];

        Assert.Equal(expected, Reasons(await f.Downloads().GetDownloadQueue()));
        Assert.Equal(expected, Reasons(await f.Downloads().GetDownloadHistory()));

        static string[] Reasons(IActionResult result) => Rows(result, "errors").EnumerateArray()
            .Select(e => e.GetProperty("source").GetString() + ": " + e.GetProperty("reason").GetString()).ToArray();
    }

    // A non-administrator's rows are filtered by their Seerr requests: when that lookup fails, the
    // queue and history fail too, while "no requests" stays an empty list.
    [Fact]
    public async Task NonAdminQueueAndHistoryFailWhenTheSeerrRequestLookupFails()
    {
        using var f = GuardedSeerr(out _);
        f.Plugin.Plugin.Configuration.DownloadsPageEnabled = true;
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

    // One page of requests is at most 200 rows, whatever the caller asks for: each row costs a title lookup in Seerr.
    [Theory]
    [InlineData(1000, 200)]
    [InlineData(200, 200)]
    [InlineData(0, 1)]
    public async Task ARequestsPageIsAtMostTwoHundredRows(int asked, int sent)
    {
        using var f = GuardedSeerr(out _);
        f.Reply = _ => IntegrationTransport.Response("{\"pageInfo\":{\"results\":0},\"results\":[]}");
        f.SetUser(f.UserId, admin: true);
        Assert.Equal(200, Status(await f.Downloads().GetRequests(take: asked)));
        Assert.Single(f.Calls, c => c.Path == $"/api/v1/request?take={sent}&skip=0");
    }

    // The exception text can name the internal Seerr address, so a failed requests read gives it to administrators
    // only; everyone else gets the generic sentence (upstream 197e9916). A row whose number is no number makes the read
    // throw after Seerr answered.
    [Fact]
    public async Task OnlyAnAdministratorSeesWhyTheRequestsReadFailed()
    {
        using var f = GuardedSeerr(out _);
        f.Reply = request => request.RequestUri!.AbsolutePath == "/api/v1/request"
            ? IntegrationTransport.Response("{\"results\":[{\"id\":\"http://seerr.internal:5055\",\"requestedBy\":{\"id\":27}}]}")
            : IntegrationTransport.Response("{}");
        const string Generic = "Failed to fetch requests from Jellyseerr";

        f.SetUser(f.UserId);
        var user = Assert.IsType<ObjectResult>(await f.Downloads().GetRequests());
        Assert.Equal(502, user.StatusCode);
        var userBody = JsonSerializer.SerializeToElement(user.Value);
        Assert.Equal("requests_fetch_failed", userBody.GetProperty("code").GetString());
        Assert.Equal(Generic + ".", userBody.GetProperty("message").GetString());

        f.SetUser(f.UserId, admin: true);
        var admin = Assert.IsType<ObjectResult>(await f.Downloads().GetRequests());
        Assert.Equal(502, admin.StatusCode);
        var adminMessage = JsonSerializer.SerializeToElement(admin.Value).GetProperty("message").GetString()!;
        Assert.StartsWith(Generic + ": ", adminMessage);
        Assert.True(adminMessage.Length > (Generic + ": ").Length);
    }

    // Seerr's own error text and Cloudflare's ray id are for administrators; everyone else reads the sentence for the kind of error.
    [Theory]
    [InlineData(500, "UpstreamError")]
    [InlineData(524, "Cloudflare5xx")]
    [InlineData(null, "Unreachable")]
    public async Task OnlyAnAdministratorSeesTheTechnicalReasonOfAFailedRequestsRead(int? seerrStatus, string code)
    {
        using var f = GuardedSeerr(out _);
        const string Diagnostic = "SQLITE_CORRUPT in /srv/seerr/db";
        f.Reply = request =>
        {
            if (request.RequestUri!.AbsolutePath != "/api/v1/request") return IntegrationTransport.Response("{}");
            if (seerrStatus is not { } status) throw new HttpRequestException(Diagnostic);
            var answer = IntegrationTransport.Response(JsonSerializer.Serialize(new { message = Diagnostic }), status);
            answer.Headers.Add("CF-Ray", "ray-7f3a");
            return answer;
        };

        f.SetUser(f.UserId);
        var user = Assert.IsType<ObjectResult>(await f.Downloads().GetRequests());
        Assert.Equal(seerrStatus == 500 ? 500 : 502, user.StatusCode);
        var body = JsonSerializer.SerializeToElement(user.Value);
        foreach (var technical in new[] { "SQLITE_CORRUPT", "ray-7f3a", "Cloudflare returned" })
            Assert.DoesNotContain(technical, body.GetRawText());
        Assert.Equal(code, body.GetProperty("code").GetString());
        Assert.EndsWith("Please try again in a moment.", body.GetProperty("message").GetString());
        Assert.Equal(0, body.GetProperty("requests").GetArrayLength());
        Assert.Equal(0, body.GetProperty("totalPages").GetInt32());
        Assert.Equal(0, body.GetProperty("totalResults").GetInt32());

        f.SetUser(f.UserId, admin: true);
        var admin = JsonSerializer.Serialize(Assert.IsType<ObjectResult>(await f.Downloads().GetRequests()).Value);
        Assert.Contains(seerrStatus == 524 ? "Cloudflare returned 524" : "SQLITE_CORRUPT", admin);
        Assert.Equal(seerrStatus != null, admin.Contains("ray-7f3a"));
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
    [InlineData(30, null, true)]
    [InlineData(30, 20, true)]
    [InlineData(120, -10, false)]
    // Many older films have no digital date on TMDB and never get one: they are being fetched, not coming to cinemas.
    [InlineData(400, null, false)]
    [InlineData(400, 20, true)] // a late one
    [InlineData(12000, 60, false)] // a new edition
    [InlineData(12000, null, false)]
    public async Task AMovieInCinemasStaysComingSoonUntilItsDigitalRelease(int daysInCinemas, int? digitalInDays, bool comingSoon)
    {
        static string Day(int days) => DateTime.UtcNow.Date.AddDays(days).ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
        using var f = GuardedSeerr(out _);
        f.Plugin.Plugin.Configuration.DEFAULT_REGION = "US";
        var cinema = Day(-daysInCinemas);
        var dates = digitalInDays is { } days ? new[] { (3, cinema), (4, Day(days)) } : new[] { (3, cinema) };
        var movie = "{\"title\":\"Film\",\"releaseDate\":\"" + cinema + "\",\"releases\":{\"results\":[" + Country("US", dates) + "]}}";
        f.Reply = request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/api/v1/movie/603" ? movie : MovieRequest);
        f.SetUser(f.OtherUserId, admin: true);

        var row = Rows(await f.Downloads().GetRequests(), "requests")[0];

        Assert.Equal(cinema, row.GetProperty("theatricalReleaseDate").GetString());
        Assert.Equal(comingSoon, row.GetProperty("isComingSoon").GetBoolean());
    }

    // A festival or another country can be long before the cinemas here.
    [Theory]
    [InlineData("GB", 20, true)]
    [InlineData("DE", 60, true)] // no cinema date there: US
    [InlineData("FR", 400, false)]
    public async Task TheCinemaDateIsTheOneOfTheConfiguredRegion(string region, int daysInCinemas, bool comingSoon)
    {
        static string Day(int days) => DateTime.UtcNow.Date.AddDays(-days).ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
        using var f = GuardedSeerr(out _);
        f.Plugin.Plugin.Configuration.DEFAULT_REGION = region;
        var movie = "{\"title\":\"Film\",\"releaseDate\":\"" + Day(400) + "\",\"releases\":{\"results\":["
            + Country("FR", (3, Day(400))) + "," + Country("DE", (1, Day(300))) + ","
            + Country("GB", (1, Day(390)), (3, Day(20))) + "," + Country("US", (2, Day(60)), (3, Day(50))) + "]}}";
        f.Reply = request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/api/v1/movie/603" ? movie : MovieRequest);
        f.SetUser(f.OtherUserId, admin: true);

        var row = Rows(await f.Downloads().GetRequests(), "requests")[0];

        Assert.Equal(Day(daysInCinemas), row.GetProperty("theatricalReleaseDate").GetString());
        Assert.Equal(comingSoon, row.GetProperty("isComingSoon").GetBoolean());
    }

    // It can be had, whatever is still planned here: in the cinemas, or as a digital release of its own.
    [Theory]
    [InlineData(4, null, -20)]
    [InlineData(4, 110, 110)]
    [InlineData(5, null, null)] // on disc only
    [InlineData(6, null, null)] // shown on TV
    public async Task AMovieThatIsOutAtHomeElsewhereIsNotComingSoon(int homeType, int? digitalHere, int? shown)
    {
        static string Day(int days) => DateTime.UtcNow.Date.AddDays(days).ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
        using var f = GuardedSeerr(out _);
        f.Plugin.Plugin.Configuration.DEFAULT_REGION = "DE";
        var here = digitalHere is { } days ? new[] { (3, Day(20)), (4, Day(days)) } : new[] { (3, Day(20)) };
        var movie = "{\"title\":\"Film\",\"releaseDate\":\"" + Day(-90) + "\",\"releases\":{\"results\":["
            + Country("US", (3, Day(-90)), (homeType, Day(-20))) + "," + Country("DE", here) + "]}}";
        f.Reply = request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/api/v1/movie/603" ? movie : MovieRequest);
        f.SetUser(f.OtherUserId, admin: true);

        var row = Rows(await f.Downloads().GetRequests(), "requests")[0];

        Assert.Equal((Day(20), shown is { } day ? Day(day) : null), (row.GetProperty("theatricalReleaseDate").GetString(), row.GetProperty("digitalReleaseDate").GetString()));
        Assert.False(row.GetProperty("isComingSoon").GetBoolean());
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
    [InlineData("IE", true, "{\"username\":null,\"partialRequestsEnabled\":true,\"streamingRegion\":\"FR\"}", "2026-03-01")]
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
        var asked = int.Parse(request.RequestUri!.Segments[^1], System.Globalization.CultureInfo.InvariantCulture);
        return IntegrationTransport.Response(JsonSerializer.Serialize(new { id = asked, status = 2, requestedBy = new { id = asked == 5 ? 27 : 38 } }));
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

    // Something between JE and Seerr answers for request 6, somebody else's, with the caller's own request 5.
    [Fact]
    public async Task AnAnswerAboutAnotherRequestRemovesNothing()
    {
        var owners = RequestOwners();
        using var f = new SeerrFixture
        {
            Permissions = JellyseerrPermission.REQUEST,
            Reply = request => owners(request.Method == HttpMethod.Get ? new HttpRequestMessage(HttpMethod.Get, new Uri(request.RequestUri!, "5")) : request)
        };
        Assert.Equal(502, Status(await f.Downloads().RemoveRequest(6)));
        Assert.DoesNotContain(f.Calls, c => c.Method == "DELETE");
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
    [InlineData(JellyseerrPermission.REQUEST | JellyseerrPermission.REQUEST_VIEW, false, true, false)]
    [InlineData(JellyseerrPermission.REQUEST | JellyseerrPermission.MANAGE_REQUESTS, false, true, true)]
    [InlineData(JellyseerrPermission.NONE, true, true, true)]
    public async Task RequestRowsSayWhichRequestsTheCallerMayRemove(JellyseerrPermission permissions, bool admin, bool own, bool others)
    {
        using var f = GuardedSeerr(out _);
        f.Permissions = permissions;
        f.Plugin.Plugin.Configuration.DownloadsFilterByUserRequests = false;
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
        Assert.Equal(is4k, row.GetProperty("is4k").GetBoolean());
    }

    // Upstream a66d70c5 (#1106): Approve with options. Seerr request 5 is a pending request by Seerr user 38 (f.OtherUserId),
    // made without advanced options (Seerr keeps null server, profile, folder, language profile and tags); the caller is
    // Seerr user 27 (f.UserId). The plugin edits the request (PUT) and then approves it, as Seerr's own Edit request does.
    private static Func<HttpRequestMessage, HttpResponseMessage> PendingRequest(string type = "movie", int putStatus = 200, int getStatus = 200) => request =>
    {
        var path = request.RequestUri!.AbsolutePath;
        if (request.Method == HttpMethod.Get && path == "/api/v1/request/5")
        {
            if (getStatus != 200) return IntegrationTransport.Response("{\"message\":\"Request not found.\"}", getStatus);
            return IntegrationTransport.Response(JsonSerializer.Serialize(new
            {
                id = 5, type, status = 1, is4k = false, serverId = (int?)null, profileId = (int?)null, rootFolder = (string?)null,
                languageProfileId = (int?)null, tags = (int[]?)null, requestedBy = new { id = 38 },
                seasons = type == "tv" ? new[] { new { seasonNumber = 1 }, new { seasonNumber = 2 } } : Array.Empty<object>()
            }));
        }
        if (request.Method == HttpMethod.Put) return IntegrationTransport.Response(putStatus == 200 ? "{\"id\":5}" : "{\"message\":\"request/body/serverId must be number\"}", putStatus);
        return IntegrationTransport.Response("{\"id\":5,\"status\":2}");
    };

    /// <summary>The approve (or decline) route with a JSON body, as the Requests page sends it.</summary>
    private static Task<IActionResult> Act(SeerrFixture f, string action, string? body, bool chunked = false)
    {
        var downloads = f.Downloads();
        var request = downloads.HttpContext.Request;
        request.Path = $"/JellyfinEnhanced/arr/requests/5/{action}";
        var bytes = System.Text.Encoding.UTF8.GetBytes(body ?? "");
        request.Body = new MemoryStream(bytes);
        request.ContentLength = body == null || chunked ? null : bytes.Length;
        request.ContentType = body == null ? null : "application/json";
        return downloads.ActOnRequest(5);
    }

    private static JsonElement Sent(SeerrFixture f, string method) => JsonSerializer.Deserialize<JsonElement>(Assert.Single(f.Calls, c => c.Method == method).Body!);

    [Fact]
    public async Task ApproveWithOptionsEditsTheRequestThenApprovesIt()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST | JellyseerrPermission.MANAGE_REQUESTS, Reply = PendingRequest() };
        Assert.Equal(200, Status(await Act(f, "approve", "{\"serverId\":0,\"profileId\":3,\"rootFolder\":\"/movies\",\"tags\":[2]}")));
        var seerr = f.Calls.Where(c => c.Path.StartsWith("/api/v1/request/5")).Select(c => $"{c.Method} {c.Path} as {c.User}").ToList();
        Assert.Equal(["GET /api/v1/request/5 as 27", "PUT /api/v1/request/5 as 27", "POST /api/v1/request/5/approve as 27"], seerr);
        var edit = Sent(f, "PUT");
        // Seerr's edit route requires mediaType: without it Seerr answers 400 and nothing is approved.
        Assert.Equal("movie", edit.GetProperty("mediaType").GetString());
        Assert.Equal(0, edit.GetProperty("serverId").GetInt32());
        Assert.Equal(3, edit.GetProperty("profileId").GetInt32());
        Assert.Equal("/movies", edit.GetProperty("rootFolder").GetString());
        Assert.Equal([2], edit.GetProperty("tags").EnumerateArray().Select(t => t.GetInt32()));
        Assert.Equal(38, edit.GetProperty("userId").GetInt32());
        Assert.False(edit.TryGetProperty("seasons", out _));
    }

    // The page may not have heard yet that another Seerr was saved: request 5, server 1 and person 38 are others there (#5413).
    [Theory]
    [InlineData("address")]
    [InlineData("key")]
    public async Task OptionsChosenInTheFormerSeerrApproveNothingInAnother(string saved)
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.MANAGE_REQUESTS, Reply = PendingRequest() };
        var options = JsonSerializer.Serialize(new { serverId = 1, profileId = 3, rootFolder = "/movies", tags = new[] { 2 }, seerr = await f.Seerr() });
        Assert.Equal(200, Status(await Act(f, "approve", options)));
        Assert.False(Sent(f, "PUT").TryGetProperty("seerr", out _), "Seerr is sent nothing it does not know");
        f.SaveAnother(saved);
        var late = await Act(f, "approve", options);

        Assert.Equal(["PUT", "POST"], f.Calls.Where(c => c.Method != "GET").Select(c => c.Method));
        Assert.Equal(409, Status(late));
        var said = JsonSerializer.SerializeToElement(Assert.IsType<ObjectResult>(late).Value, Jellyfin.Extensions.Json.JsonDefaults.Options);
        Assert.Equal(["folder_unknown", "not_sent"], new[] { "code", "requestOutcome" }.Select(key => said.GetProperty(key).GetString()));
    }

    [Fact]
    public async Task ASeriesEditKeepsItsSeasonsAndLeavesOutFieldsThatHaveNoValue()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.MANAGE_REQUESTS, Reply = PendingRequest("tv") };
        Assert.Equal(200, Status(await Act(f, "approve", "{\"profileId\":4,\"tags\":[]}")));
        var edit = Sent(f, "PUT");
        Assert.Equal("tv", edit.GetProperty("mediaType").GetString());
        Assert.Equal([1, 2], edit.GetProperty("seasons").EnumerateArray().Select(t => t.GetInt32()));
        Assert.Equal(4, edit.GetProperty("profileId").GetInt32());
        // Seerr's validator refuses a null server, folder or language profile: a field neither side has stays out.
        foreach (var field in new[] { "serverId", "rootFolder", "languageProfileId" }) Assert.False(edit.TryGetProperty(field, out _), field);
        Assert.Empty(edit.GetProperty("tags").EnumerateArray());
        Assert.Single(f.Calls, c => c.Method == "POST" && c.Path == "/api/v1/request/5/approve");
    }

    // Sonarr 3 has language profiles, and Seerr gives it the request's own whichever server it goes to (MediaRequestSubscriber).
    // With 0 it takes the default one of that server. A field left out stays as it is, and Seerr's validator refuses a null (#5500).
    [Theory]
    [InlineData("{\"serverId\":1,\"profileId\":4}", 0)]
    [InlineData("{\"serverId\":0,\"profileId\":4}", 2)]
    [InlineData("{\"profileId\":4}", 2)]
    [InlineData("{\"serverId\":1,\"profileId\":4,\"languageProfileId\":3}", 3)]
    public async Task ASeriesApprovedForAnotherServerLeavesTheLanguageProfileOfItsFormerOneBehind(string options, int expected)
    {
        using var f = new SeerrFixture
        {
            Permissions = JellyseerrPermission.MANAGE_REQUESTS,
            Reply = request => request.Method != HttpMethod.Get ? PendingRequest("tv")(request) : IntegrationTransport.Response(
                """{"id":5,"type":"tv","status":1,"is4k":false,"serverId":0,"profileId":3,"rootFolder":"/tv","languageProfileId":2,"tags":[],"requestedBy":{"id":38},"seasons":[{"seasonNumber":1}]}""")
        };
        Assert.Equal(200, Status(await Act(f, "approve", options)));
        Assert.Equal(expected, Sent(f, "PUT").GetProperty("languageProfileId").GetInt32());
        Assert.Single(f.Calls, c => c.Method == "POST" && c.Path == "/api/v1/request/5/approve");
    }

    // Seerr takes an empty list for "no tags" (MediaRequestSubscriber), and leaves out those its Radarr or Sonarr gives by default.
    [Theory]
    [InlineData("movie")]
    [InlineData("tv")]
    public async Task ARequestThatNeverChoseTagsKeepsTheDefaultOnesOfItsServer(string type)
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.MANAGE_REQUESTS, Reply = PendingRequest(type) };
        Assert.Equal(200, Status(await Act(f, "approve", "{\"serverId\":0}")));
        Assert.False(Sent(f, "PUT").TryGetProperty("tags", out _));
    }

    [Fact]
    public async Task OnlyAnAdministratorChangesWhoARequestIsFor()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.MANAGE_REQUESTS, Reply = PendingRequest() };
        Assert.Equal(403, Status(await Act(f, "approve", "{\"serverId\":0,\"profileId\":3,\"rootFolder\":\"/movies\",\"userId\":27}")));
        Assert.DoesNotContain(f.Calls, c => c.Method == "PUT" || c.Path.EndsWith("/approve"));

        // The same requester is not a change.
        Assert.Equal(200, Status(await Act(f, "approve", "{\"serverId\":0,\"profileId\":3,\"rootFolder\":\"/movies\",\"userId\":38}")));

        f.SetUser(f.UserId, admin: true);
        Assert.Equal(200, Status(await Act(f, "approve", "{\"serverId\":0,\"profileId\":3,\"rootFolder\":\"/movies\",\"userId\":27}")));
        Assert.Equal(27, JsonSerializer.Deserialize<JsonElement>(f.Calls.Last(c => c.Method == "PUT").Body!).GetProperty("userId").GetInt32());
    }

    [Fact]
    public async Task ARefusedEditIsReportedAndNothingIsApproved()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.MANAGE_REQUESTS, Reply = PendingRequest(putStatus: 400) };
        Assert.Equal(400, Status(await Act(f, "approve", "{\"profileId\":3}")));
        Assert.DoesNotContain(f.Calls, c => c.Path.EndsWith("/approve"));

        using var g = new SeerrFixture { Permissions = JellyseerrPermission.MANAGE_REQUESTS, Reply = PendingRequest(getStatus: 404) };
        Assert.Equal(404, Status(await Act(g, "approve", "{\"profileId\":3}")));
        Assert.DoesNotContain(g.Calls, c => c.Method == "PUT" || c.Path.EndsWith("/approve"));
    }

    [Theory]
    [InlineData("approve", null)]
    [InlineData("approve", "{}")]
    [InlineData("decline", "{\"profileId\":3}")]
    public async Task ApprovingWithoutOptionsAndDecliningSendOnlyTheAction(string action, string? body)
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.MANAGE_REQUESTS, Reply = PendingRequest() };
        Assert.Equal(200, Status(await Act(f, action, body)));
        Assert.Equal([$"POST /api/v1/request/5/{action}"], f.Calls.Where(c => c.Path.StartsWith("/api/v1/request/")).Select(c => $"{c.Method} {c.Path}"));
    }

    // A reverse proxy may forward the body chunked, which leaves Content-Length out: the chosen options still count.
    [Fact]
    public async Task ApproveOptionsSentWithoutAContentLengthAreApplied()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.MANAGE_REQUESTS, Reply = PendingRequest() };
        Assert.Equal(200, Status(await Act(f, "approve", "{\"profileId\":3}", chunked: true)));
        Assert.Equal(3, Sent(f, "PUT").GetProperty("profileId").GetInt32());
        Assert.Single(f.Calls, c => c.Method == "POST" && c.Path == "/api/v1/request/5/approve");
    }

    [Theory]
    [InlineData("{\"profileId\":\"3\"}")]
    [InlineData("{\"userId\":\"someone\"}")]
    [InlineData("{\"tags\":[\"kids\"]}")]
    [InlineData("{\"rootFolder\":5}")]
    [InlineData("[1]")]
    [InlineData("{not json")]
    public async Task OptionsOfTheWrongShapeAreRefusedBeforeSeerrIsAsked(string body)
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.MANAGE_REQUESTS, Reply = PendingRequest() };
        Assert.Equal(400, Status(await Act(f, "approve", body)));
        Assert.DoesNotContain(f.Calls, c => c.Path.StartsWith("/api/v1/request/"));
    }

    [Fact]
    public async Task ApprovingWithOptionsNeedsTheRightToApprove()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST, Reply = PendingRequest() };
        Assert.Equal(403, Status(await Act(f, "approve", "{\"profileId\":3}")));
        Assert.DoesNotContain(f.Calls, c => c.Path.StartsWith("/api/v1/request/"));
    }

    [Fact]
    public async Task TheRequestOptionsRouteReadsWhatTheRequestAsksForForManagersOnly()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST, Reply = PendingRequest("tv") };
        Assert.Equal(403, Status(await f.Downloads().GetRequestOptions(5)));
        Assert.DoesNotContain(f.Calls, c => c.Path.StartsWith("/api/v1/request/"));

        f.Permissions = JellyseerrPermission.REQUEST | JellyseerrPermission.MANAGE_REQUESTS;
        SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        var options = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await f.Downloads().GetRequestOptions(5)).Value);
        Assert.Equal("tv", options.GetProperty("type").GetString());
        Assert.Equal(38, options.GetProperty("userId").GetInt32());
        Assert.Equal([1, 2], options.GetProperty("seasons").EnumerateArray().Select(s => s.GetInt32()));
        Assert.Equal(JsonValueKind.Null, options.GetProperty("tags").ValueKind); // never chosen, which is not "none"
        Assert.Equal(JsonValueKind.Null, options.GetProperty("serverId").ValueKind);
        Assert.Equal("27", Assert.Single(f.Calls, c => c.Path == "/api/v1/request/5").User);
    }
}
