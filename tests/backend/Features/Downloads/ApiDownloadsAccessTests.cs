using System.Text.Json;
using Jellyfin.Data;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Mvc;
using Moq;
using static JE.Tests.Features.Seerr.ApiSeerrTests;

namespace JE.Tests.Features.Downloads;

// Which rows of arr/queue and arr/history a user gets: the page switch, their parental limit and their own requests.
[Collection("Plugin singleton")]
public class ApiDownloadsAccessTests
{
    private const string OwnRequests = "/api/v1/request?take=200&skip={0}&requestedBy=27";

    private static string Arr(string name) => JsonSerializer.Serialize(new[] { new { Name = name, Url = $"http://{name.ToLowerInvariant()}.invalid", ApiKey = "test-secret", Enabled = true } });

    // One Radarr and one Sonarr, each with the same titles in its queue and its history. Seerr knows their ratings:
    // movie 1 is R, movie 2 and series 1 are PG; the third movie has no TMDB id
    // and the second series has 0, which is what Sonarr sends for one it does not know: nobody can tell their rating.
    private static SeerrFixture Downloads()
    {
        var f = new SeerrFixture { Reply = Answer };
        var config = f.Plugin.Plugin.Configuration;
        config.DownloadsPageEnabled = true;
        config.DownloadsFilterByUserRequests = false;
        config.RadarrInstances = Arr("Radarr");
        config.SonarrInstances = Arr("Sonarr");
        return f;
    }

    private static HttpResponseMessage Answer(HttpRequestMessage request)
    {
        static object Movie(int? tmdbId, string title, int day) => new { eventType = "downloadFolderImported", date = $"2026-11-0{day}T00:00:00Z", status = "downloading", movie = new { title, tmdbId } };
        static object Series(int tmdbId, string title) => new { eventType = "downloadFolderImported", date = "2026-11-01T00:00:00Z", status = "downloading", series = new { title, tmdbId }, episode = new { seasonNumber = 1, episodeNumber = 1 } };
        var path = request.RequestUri!.AbsolutePath;
        if (path.StartsWith("/api/v3/", StringComparison.Ordinal))
        {
            return IntegrationTransport.Response(JsonSerializer.Serialize(new
            {
                records = request.RequestUri.Host == "radarr.invalid"
                    ? new[] { Movie(1, "R movie", 4), Movie(2, "PG movie", 3), Movie(null, "Unknown movie", 2) }
                    : new object[] { Series(1, "PG series"), Series(0, "Unnumbered series") }
            }));
        }

        return path switch
        {
            "/api/v1/movie/1" => Rated("R"),
            "/api/v1/movie/2" => Rated("PG"),
            "/api/v1/tv/1" => IntegrationTransport.Response("{\"contentRatings\":{\"results\":[{\"iso_3166_1\":\"US\",\"rating\":\"PG\"}]}}"),
            _ => IntegrationTransport.Response("{}", 404)
        };

        static HttpResponseMessage Rated(string certification) => IntegrationTransport.Response(
            "{\"adult\":false,\"releases\":{\"results\":[{\"iso_3166_1\":\"US\",\"release_dates\":[{\"type\":3,\"certification\":\"" + certification + "\"}]}]}}");
    }

    // onLook: called when a look at a title begins; the first thing it needs is the server's country.
    private static SeerrParentalFilter Filter(SeerrFixture f, IUserManager users, Action? onLook = null)
    {
        var ratings = new Mock<ILocalizationManager>();
        ratings.Setup(l => l.GetRatingScore("R", It.IsAny<string>())).Returns(new ParentalRatingScore(17, null));
        ratings.Setup(l => l.GetRatingScore("PG", It.IsAny<string>())).Returns(new ParentalRatingScore(10, null));
        var server = new Mock<IServerConfigurationManager>();
        server.Setup(s => s.Configuration).Callback(() => onLook?.Invoke()).Returns(new MediaBrowser.Model.Configuration.ServerConfiguration { MetadataCountryCode = "US" });
        return new SeerrParentalFilter(f.Transport, users, ratings.Object, server.Object, f.Plugin.Core.Logger);
    }

    /// <summary>The Downloads routes for a user limited to PG (or without a limit), as an administrator or not.</summary>
    private static JeDownloadsController Limited(SeerrFixture f, int? maxScore, bool admin = false)
        => As(f, new User("caller", "default", "default") { Id = f.UserId, MaxParentalRatingScore = maxScore }, admin);

    /// <summary>The Downloads routes for this user; null is one whose record cannot be read.</summary>
    private static JeDownloadsController As(SeerrFixture f, User? user, bool admin = false)
    {
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(f.UserId)).Returns(user);
        var filter = Filter(f, users.Object);
        var controller = (JeDownloadsController)ApiAssetTests.Controller(typeof(JeDownloadsController), f.Plugin.Core, f.Transport, users.Object, filter, f.Plugin.Core.Manager);
        f.SetUser(f.UserId, admin);
        controller.ControllerContext = f.Controller.ControllerContext;
        return controller;
    }

    private static string?[] Titles(IActionResult result) => Rows(result, "items").EnumerateArray().Select(r => r.GetProperty("title").GetString()).Order().ToArray();

    // Without the ownership filter everybody sees every download, but a limited user only those within their limit: a
    // title that cannot be rated is hidden, as it is in the calendar. The rows come from a cache all users share, so
    // hiding one from this user must not hide it from the next.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ALimitedUserSeesOnlyDownloadsWithinTheirParentalLimit(bool history)
    {
        using var f = Downloads();
        string[] all = ["PG movie", "PG series", "R movie", "Unknown movie", "Unnumbered series"], within = ["PG movie", "PG series"];
        Task<IActionResult> Read(int? maxScore, bool admin = false) => history ? Limited(f, maxScore, admin).GetDownloadHistory() : Limited(f, maxScore, admin).GetDownloadQueue();

        Assert.Equal(within, Titles(await Read(10)));
        Assert.Equal(all, Titles(await Read(null)));
        Assert.Equal(all, Titles(await Read(10, admin: true)));
        Assert.Equal(within, Titles(await Read(10)));
    }

    private static string Services(string kind, params string[] names) => JsonSerializer.Serialize(names.Select((name, i) =>
        new { Name = name, Url = $"http://{kind}{i}.invalid", ApiKey = "test-secret", Enabled = true }));

    // Every service has the same: a film, and three episodes of a season, two of them in one download.
    private static HttpResponseMessage TheSameEverywhere(HttpRequestMessage request)
    {
        if (!request.RequestUri!.AbsolutePath.StartsWith("/api/v3/", StringComparison.Ordinal)) return Answer(request);
        static object Episode(int number, string? download) => new { id = number, eventType = "downloadFolderImported", date = $"2026-11-0{number}T00:00:00Z", downloadId = download, status = "downloading", series = new { title = "PG series", tmdbId = 1 }, episode = new { seasonNumber = 1, episodeNumber = number, title = "Episode" } };
        return IntegrationTransport.Response(JsonSerializer.Serialize(new
        {
            records = request.RequestUri.Host.StartsWith("radarr", StringComparison.Ordinal)
                ? [new { id = 1, eventType = "downloadFolderImported", date = "2026-11-05T00:00:00Z", status = "downloading", movie = new { title = "PG movie", tmdbId = 2 } }]
                : new[] { Episode(1, "pack"), Episode(2, "pack"), Episode(3, null) }
        }));
    }

    private static User Caller(SeerrFixture f, string kind)
    {
        var user = new User("caller", "default", "default") { Id = f.UserId, MaxParentalRatingScore = kind == "age limit" ? 10 : null };
        user.SetPermission(PermissionKind.EnableAllFolders, kind != "chosen libraries");
        if (kind == "allowed tag")
        {
            // Seerr's titles may be told to ignore such a tag. The library does not.
            user.SetPreference(PreferenceKind.AllowedTags, ["kids"]);
            f.Plugin.Plugin.Configuration.JellyseerrAllowedTagExclusionPatterns = "kids";
        }

        return user;
    }

    // Services are often named after who may see what they hold. With two of a kind, which one a download comes from is told
    // only to somebody from whom nothing is kept, as on the calendar. The rows are kept for all callers at once, so a name
    // that is left out for one must still be there for the next, and the rows of two services can still be told apart.
    [Theory]
    [InlineData("chosen libraries", false)]
    [InlineData("age limit", false)]
    [InlineData("allowed tag", false)]
    [InlineData("no record", false)]
    [InlineData("every library", true)]
    [InlineData("administrator", true)]
    public async Task WithTwoServicesOfAKindOnlySomebodyWhoSeesEverythingReadsWhichOneItIs(string caller, bool told)
    {
        using var f = Downloads();
        f.Reply = TheSameEverywhere;
        var config = f.Plugin.Plugin.Configuration;
        (config.RadarrInstances, config.SonarrInstances) = (Services("radarr", "Radarr", "Films for adults"), Services("sonarr", "Sonarr", "Series for adults"));
        var user = caller == "no record" ? null : Caller(f, caller);
        foreach (var history in new[] { false, true })
        {
            async Task<JsonElement> Read(User? who, bool admin) => JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(
                history ? await As(f, who, admin).GetDownloadHistory() : await As(f, who, admin).GetDownloadQueue()).Value);
            var whole = await Read(Caller(f, "age limit"), admin: true);
            var answer = await Read(user, caller == "administrator");

            Assert.Equal(["Films for adults", "Radarr", "Series for adults", "Sonarr"], Names(whole).Distinct().Order());
            Assert.Equal(told ? Names(whole) : [], Names(answer));
            if (!told) Assert.DoesNotContain("for adults", answer.GetRawText(), StringComparison.Ordinal);
            // Nothing else of a row is missing or changed.
            Assert.Equal(WithoutNames(whole), WithoutNames(answer));
            Assert.Equal(history ? 6 : 8, WithoutNames(answer).Distinct().Count());
            Assert.Equal(whole.GetRawText(), (await Read(Caller(f, "age limit"), admin: true)).GetRawText());
        }

        // The rows are kept for a while: a service that was removed meanwhile is not named either.
        (config.RadarrInstances, config.SonarrInstances) = (Services("radarr", "Radarr"), Services("sonarr", "Sonarr"));
        Assert.Equal(told, Names(JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await As(f, user, caller == "administrator").GetDownloadQueue()).Value)).Length > 0);

        static string[] Names(JsonElement answer) => [.. answer.GetProperty("items").EnumerateArray()
            .Select(row => row.TryGetProperty("instanceName", out var name) ? name.GetString() : null).OfType<string>()];
        static string[] WithoutNames(JsonElement answer) => [.. answer.GetProperty("items").EnumerateArray().Select(row =>
        {
            var copy = System.Text.Json.Nodes.JsonObject.Create(row)!;
            copy.Remove("instanceName");
            return copy.ToJsonString();
        })];
    }

    // One service alone has nothing to be told apart from: its name stays for everybody.
    [Fact]
    public async Task TheOnlyServiceOfAKindKeepsItsName()
    {
        using var f = Downloads();
        f.Reply = TheSameEverywhere;
        var config = f.Plugin.Plugin.Configuration;
        (config.RadarrInstances, config.SonarrInstances) = (Services("radarr", "Our films"), Services("sonarr", "Our series", "Series for adults"));
        foreach (var answer in new[] { await As(f, Caller(f, "age limit")).GetDownloadQueue(), await As(f, Caller(f, "age limit")).GetDownloadHistory() })
        {
            Assert.Contains("Our films", Json(answer), StringComparison.Ordinal);
            Assert.DoesNotContain("eries for adults", Json(answer), StringComparison.Ordinal);
            Assert.DoesNotContain("Our series", Json(answer), StringComparison.Ordinal);
        }

        static string Json(IActionResult answer) => JsonSerializer.Serialize(Assert.IsType<OkObjectResult>(answer).Value);
    }

    // Trusted users get the history although it is for administrators only, and nothing more than that: their parental
    // limit holds, and somebody else on the list opens nothing.
    [Fact]
    public async Task ATrustedUserSeesTheRestrictedHistoryWithinTheirParentalLimit()
    {
        using var f = Downloads();
        var config = f.Plugin.Plugin.Configuration;
        config.DownloadsHistoryAdminOnly = true;
        config.TrustedUsers = Guid.NewGuid().ToString("N");
        var closed = await Limited(f, 10).GetDownloadHistory();
        Assert.Empty(Titles(closed));
        Assert.False(Rows(closed, "visible").GetBoolean());

        config.TrustedUsers += "," + f.UserId.ToString("D");
        var open = await Limited(f, 10).GetDownloadHistory();
        Assert.Equal(["PG movie", "PG series"], Titles(open));
        Assert.True(Rows(open, "visible").GetBoolean());
    }

    // The page says why its list is short or empty. The hint names no title and no number, and stays out of the answers of
    // those who are not limited: the errors come from the same shared cache as the rows.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AListSaysThatTitlesAreMissingBecauseTheyCouldNotBeChecked(bool history)
    {
        using var f = Downloads();
        async Task<string> Errors(int? maxScore, bool admin = false)
            => Rows(history ? await Limited(f, maxScore, admin).GetDownloadHistory() : await Limited(f, maxScore, admin).GetDownloadQueue(), "errors").GetRawText();

        for (var i = 0; i < 2; i++)
        {
            using var limited = JsonDocument.Parse(await Errors(10));
            var error = Assert.Single(limited.RootElement.EnumerateArray());
            Assert.Equal("titles_unchecked", error.GetProperty("code").GetString());
            Assert.DoesNotContain("nknown", error.GetRawText(), StringComparison.Ordinal);
            Assert.Equal("[]", await Errors(null));
            Assert.Equal("[]", await Errors(10, admin: true));
        }
    }

    // Titles that were checked and are above the limit are no failure: nothing is said about them.
    [Fact]
    public async Task NothingIsSaidAboutTitlesAboveTheLimit()
    {
        using var f = Downloads();
        f.Plugin.Plugin.Configuration.SonarrInstances = "[]";
        f.Reply = request => request.RequestUri!.AbsolutePath.StartsWith("/api/v3/", StringComparison.Ordinal)
            ? IntegrationTransport.Response("{\"records\":[{\"status\":\"downloading\",\"movie\":{\"title\":\"R movie\",\"tmdbId\":1}}]}")
            : Answer(request);
        var answer = await Limited(f, 10).GetDownloadQueue();
        Assert.Empty(Titles(answer));
        Assert.Equal("[]", Rows(answer, "errors").GetRawText());
    }

    // Hidden rows are gone before the history is paged: no page is short, and the page count does not give them away.
    [Fact]
    public async Task HistoryPagesCountOnlyTheRowsWithinTheParentalLimit()
    {
        using var f = Downloads();
        var first = await Limited(f, 10).GetDownloadHistory(take: 1);
        Assert.Equal(["PG movie"], Titles(first));
        Assert.Equal(2, Rows(first, "totalPages").GetInt32());
        Assert.Equal(["PG series"], Titles(await Limited(f, 10).GetDownloadHistory(take: 1, skip: 1)));
    }

    // Rating many titles takes a Seerr lookup each, so an answer waits only so long: what was not checked by then is hidden,
    // and what was checked is still shown.
    [Fact]
    public async Task TitlesNotCheckedInTimeAreHidden()
    {
        using var f = Downloads();
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        var asked = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        f.ReplyAsync = async (request, ct) =>
        {
            if (request.RequestUri!.AbsolutePath != "/api/v1/movie/2") return Answer(request);
            asked.TrySetResult();
            await Task.Delay(Timeout.Infinite, ct);
            return Answer(request);
        };
        var user = new User("caller", "default", "default") { Id = f.UserId, MaxParentalRatingScore = 10 };
        (string, int)? checkedInTime = ("tv", 1);
        var looks = 0;
        var filter = Filter(f, Mock.Of<IUserManager>(), () => Interlocked.Increment(ref looks));
        Assert.False(await filter.IsBlockedAsync("tv", 1, f.UserId.ToString(), default, _ => user));
        looks = 0;

        var permitted = ParentalTitleBatch.PermittedAsync(filter, [("movie", 2), checkedInTime], f.UserId.ToString(), _ => user, default, clock);
        await asked.Task.WaitAsync(Until.Hang);
        // The titles are looked at side by side: when the movie has been asked for, the look at the series may not have begun.
        await Until.True(() => Volatile.Read(ref looks) >= 2, "a look at both titles");
        clock.Advance(ParentalTitleBatch.Budget);

        var verdict = await permitted.WaitAsync(Until.Hang);
        Assert.Equal([checkedInTime.Value], verdict!.Titles);
        Assert.True(verdict.SomeUnchecked);
    }

    // The page shows no history while it shows no downloads, and holds both switches of the history then: what is stored in
    // them opens nothing, for administrators neither.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task WithDownloadsNotShownTheHistoryAnswersAsIfItWereSwitchedOff(bool admin)
    {
        using var f = Downloads();
        f.Plugin.Plugin.Configuration.ShowDownloadsInRequests = false;
        f.SetUser(f.UserId, admin: admin);

        var answer = await f.Downloads().GetDownloadHistory();

        Assert.False(Rows(answer, "visible").GetBoolean());
        Assert.Empty(Titles(answer));
    }

    // With the page switched off its two routes answer administrators only, as the calendar's does. arr/requests stays
    // open: the calendar reads it for its Requests filter.
    [Fact]
    public async Task WithTheRequestsPageOffQueueAndHistoryAnswerOnlyAdministrators()
    {
        using var f = Downloads();
        f.Plugin.Plugin.Configuration.DownloadsPageEnabled = false;
        f.SetUser(f.UserId);
        Assert.IsType<NotFoundResult>(await f.Downloads().GetDownloadQueue());
        Assert.IsType<NotFoundResult>(await f.Downloads().GetDownloadHistory());
        f.Reply = _ => IntegrationTransport.Response("{\"pageInfo\":{\"results\":0},\"results\":[]}");
        Assert.Equal(200, Status(await f.Downloads().GetRequests()));

        f.Reply = Answer;
        f.SetUser(f.UserId, admin: true);
        Assert.Equal(5, Titles(await f.Downloads().GetDownloadQueue()).Length);
        Assert.Equal(5, Titles(await f.Downloads().GetDownloadHistory()).Length);
    }

    // A user's own request counts however many newer ones the server has: the list is read page by page, for that user
    // only. Seerr's rows name the title's kind on the request or only on its media, and rows of others never count.
    [Fact]
    public async Task ARequestBeyondTheFirstPageStillShowsItsDownload()
    {
        using var f = Downloads();
        f.Plugin.Plugin.Configuration.DownloadsFilterByUserRequests = true;
        var asked = new List<string>();
        f.Reply = request =>
        {
            if (request.RequestUri!.AbsolutePath != "/api/v1/request") return Answer(request);
            asked.Add(request.RequestUri.PathAndQuery);
            static object Row(int user, int tmdbId) => new { requestedBy = new { id = user }, media = new { tmdbId, mediaType = "movie" } };
            object[] page = request.RequestUri.PathAndQuery == string.Format(OwnRequests, 0)
                ? Enumerable.Range(1000, 200).Select(id => Row(27, id)).ToArray()
                : [Row(27, 2), Row(38, 1), new { type = "tv", requestedBy = new { id = 27 }, media = new { tmdbId = 1 } }];
            return IntegrationTransport.Response(JsonSerializer.Serialize(new { results = page }));
        };
        f.SetUser(f.UserId);

        Assert.Equal(["PG movie", "PG series"], Titles(await f.Downloads().GetDownloadQueue()));
        Assert.Equal([string.Format(OwnRequests, 0), string.Format(OwnRequests, 200)], asked);
    }

    // Seerr addresses may be separated by commas, as everywhere else; an address that fails passes on to the next.
    [Fact]
    public async Task OwnRequestsAreReadFromTheNextAddressOfACommaSeparatedList()
    {
        using var f = Downloads();
        f.Plugin.Plugin.Configuration.DownloadsFilterByUserRequests = true;
        f.Plugin.Plugin.Configuration.JellyseerrUrls = "http://down.invalid, http://up.invalid";
        f.Reply = request => request.RequestUri!.AbsolutePath != "/api/v1/request" ? Answer(request)
            : request.RequestUri.Host == "up.invalid" ? IntegrationTransport.Response("{\"results\":[{\"type\":\"movie\",\"requestedBy\":{\"id\":27},\"media\":{\"tmdbId\":2}}]}")
            : throw new HttpRequestException("refused");
        f.SetUser(f.UserId);

        Assert.Equal(["PG movie"], Titles(await f.Downloads().GetDownloadQueue()));
    }

    // Seerr down while the user's Seerr account is not cached: the page must not say "nothing", nor "not linked". A user
    // Seerr answers about and does not know still gets the empty list and the "not linked" answer.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AFailedAccountLookupIsAFailureNotAnEmptyList(bool autoImport)
    {
        using var f = Downloads();
        f.Plugin.Plugin.Configuration.DownloadsFilterByUserRequests = true;
        // Nobody is imported while no list says that they are missing.
        f.Plugin.Plugin.Configuration.JellyseerrAutoImportUsers = autoImport;
        f.Reply = request => request.RequestUri!.AbsolutePath.StartsWith("/api/v1/user", StringComparison.Ordinal) ? IntegrationTransport.Response("{}", 500) : Answer(request);
        var down = true;
        f.OnUserList = () => { if (down) throw new HttpRequestException("refused"); };
        f.SetUser(f.UserId);

        for (var i = 0; i < 2; i++)
        {
            Assert.Equal(502, Status(await f.Downloads().GetDownloadQueue()));
            Assert.Equal(502, Status(await f.Downloads().GetDownloadHistory()));
            Assert.Equal(502, Status(await f.Downloads().GetRequests()));
            Assert.Equal(502, Status(await f.Downloads().RemoveRequest(5)));
            Assert.Equal(502, Status(await f.Downloads().GetRequestOptions(5)));
        }

        Assert.DoesNotContain(f.Calls, c => c.Path.Contains("import-from-jellyfin"));
        down = false;
        f.SetUser(Guid.NewGuid());
        Assert.Empty(Titles(await f.Downloads().GetDownloadQueue()));
        Assert.Equal(404, Status(await f.Downloads().GetRequests()));
    }
}
