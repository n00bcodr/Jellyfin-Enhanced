using System.Net.Sockets;
using System.Text.Json;
using Jellyfin.Data;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Microsoft.AspNetCore.Mvc;
using Moq;
using static JE.Tests.Features.Seerr.ApiSeerrTests;

namespace JE.Tests.Features.Downloads;

// Approve, decline, options and remove when a Seerr address does not answer: the next one is asked, except for a write that
// may already have been applied, and the caller gets a 502 with a reason instead of an unhandled error.
[Collection("Plugin singleton")]
public class ApiRequestActionsTests
{
    private const string Request5 = "{\"id\":5,\"type\":\"movie\",\"status\":1,\"requestedBy\":{\"id\":38}}";

    // What each address was asked, in order, without the user lookup.
    private readonly List<string> asked = [];

    /// <summary>Two addresses of one Seerr; <paramref name="first"/> says how the first one answers.</summary>
    private SeerrFixture TwoAddresses(Func<HttpRequestMessage, HttpResponseMessage> first)
    {
        var f = new SeerrFixture { Permissions = JellyseerrPermission.MANAGE_REQUESTS };
        f.Plugin.Plugin.Configuration.JellyseerrUrls = "http://first.invalid\nhttp://second.invalid";
        f.Reply = request =>
        {
            asked.Add($"{request.Method} {request.RequestUri!.Host.Split('.')[0]} {request.RequestUri.AbsolutePath["/api/v1/request".Length..].TrimStart('/')}");
            return request.RequestUri.Host == "first.invalid" ? first(request) : Healthy(request);
        };
        return f;
    }

    private static HttpResponseMessage Healthy(HttpRequestMessage request) => request.Method == HttpMethod.Delete
        ? new HttpResponseMessage(System.Net.HttpStatusCode.NoContent)
        : IntegrationTransport.Response(Request5);

    private static HttpResponseMessage Refused(HttpRequestMessage request)
        => throw new HttpRequestException(HttpRequestError.ConnectionError, "refused", new SocketException((int)SocketError.ConnectionRefused));

    // What HttpClient throws when its Timeout passes: the request may have arrived.
    private static HttpResponseMessage TimesOut(HttpRequestMessage request) => throw new TaskCanceledException("timed out", new TimeoutException());

    private static Task<IActionResult> Run(SeerrFixture f, string action, string options = "{\"profileId\":3}")
    {
        var downloads = f.Downloads();
        var request = downloads.HttpContext.Request;
        request.Path = "/JellyfinEnhanced/arr/requests/5/" + (action == "decline" ? "decline" : "approve");
        request.Body = new MemoryStream(action == "approve with options" ? System.Text.Encoding.UTF8.GetBytes(options) : []);
        return action switch
        {
            "options" => downloads.GetRequestOptions(5),
            "remove" => downloads.RemoveRequest(5),
            _ => downloads.ActOnRequest(5)
        };
    }

    // Accounts are counted from one again in another database, so who may approve is read again before it is done.
    [Fact]
    public async Task NobodyApprovesWithTheRightsOfTheFormerDatabasesAccount()
    {
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        SeerrDatabases.Clock = clock;
        try
        {
            using var f = TwoAddresses(Healthy);
            Assert.IsNotType<ForbidResult>(await Run(f, "approve"));
            var before = asked.Count;
            f.Permissions = JellyseerrPermission.REQUEST;
            f.Transport.SeerrDatabase = () => IntegrationTransport.Database("2026-02-02T08:00:00.000Z");
            clock.Advance(SeerrDatabases.GoodForWrite);
            var refused = await Run(f, "approve");
            Assert.Equal(403, refused is ForbidResult ? 403 : Assert.IsAssignableFrom<ObjectResult>(refused).StatusCode);
            Assert.DoesNotContain(asked.Skip(before), call => !call.StartsWith("GET", StringComparison.Ordinal));
        }
        finally { SeerrDatabases.Clock = TimeProvider.System; }
    }

    // Each database numbers its requests from one, so request 5 of the page is another one in the new database: the page read its list
    // before, and sends the mark that came with it. An app that sends none is stopped by what its own press finds.
    [Theory]
    [InlineData("approve", true)]
    [InlineData("approve", false)]
    [InlineData("approve with options", true)]
    [InlineData("approve with options", false)]
    [InlineData("decline", true)]
    [InlineData("decline", false)]
    [InlineData("remove", true)]
    [InlineData("remove", false)]
    public async Task ARequestOfTheFormerDatabaseIsNotDecidedInTheNewOne(string action, bool marked)
    {
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        SeerrDatabases.Clock = clock;
        try
        {
            using var f = TwoAddresses(Listed);
            var mark = await MarkOfTheList(f);
            f.Transport.SeerrDatabase = () => IntegrationTransport.Database("2026-02-02T08:00:00.000Z");
            clock.Advance(SeerrDatabases.GoodForWrite);
            if (marked) f.Controller.Request.Headers["X-JE-Seerr"] = mark;
            asked.Clear();
            var answer = await Run(f, action);
            Assert.DoesNotContain(asked, call => !call.StartsWith("GET", StringComparison.Ordinal));
            var refused = Assert.IsType<ObjectResult>(answer);
            var body = JsonSerializer.SerializeToElement(refused.Value);
            Assert.Equal((409, "seerr_changed", "not_sent"), (refused.StatusCode, body.GetProperty("code").GetString(), body.GetProperty("requestOutcome").GetString()));

            // With the list of the present one it is done.
            f.Controller.Request.Headers["X-JE-Seerr"] = await MarkOfTheList(f);
            Assert.Equal(200, Status(await Run(f, action)));
        }
        finally { SeerrDatabases.Clock = TimeProvider.System; }
    }

    // The options were saved in the former one, and the request with this number in the new one is not approved with them.
    [Fact]
    public async Task TheApprovalAfterASavedEditIsNotSentToAnotherDatabase()
    {
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        SeerrDatabases.Clock = clock;
        try
        {
            using var f = TwoAddresses(Listed);
            f.Controller.Request.Headers["X-JE-Seerr"] = await MarkOfTheList(f);
            asked.Clear();
            f.ReplyAsync = async (request, _) =>
            {
                if (request.Method != HttpMethod.Put) return f.Reply(request);
                // Somebody else's page finds it meanwhile.
                f.Transport.SeerrDatabase = () => IntegrationTransport.Database("2026-02-02T08:00:00.000Z");
                clock.Advance(SeerrDatabases.GoodFor);
                await f.KnowsDatabase();
                return f.Reply(request);
            };
            var answer = await Run(f, "approve with options");
            Assert.Equal(["GET first 5", "PUT first 5"], asked);
            var refused = JsonSerializer.SerializeToElement(Assert.IsType<ObjectResult>(answer).Value);
            Assert.Equal(("seerr_changed", "not_sent"), (refused.GetProperty("code").GetString(), refused.GetProperty("requestOutcome").GetString()));
            Assert.StartsWith("The options were saved, but the request was not approved: ", refused.GetProperty("message").GetString(), StringComparison.Ordinal);
        }
        finally { SeerrDatabases.Clock = TimeProvider.System; }
    }

    // Seerr is slow, away or gives half an answer: that is not another one, and the person can press again.
    [Theory]
    [InlineData("approve", "{\"message\":\"SQLITE_BUSY\"}", 500)]
    [InlineData("approve with options", "{\"results\":[]}", 200)]
    [InlineData("decline", "<html>Login</html>", 200)]
    [InlineData("remove", "{\"results\":[{\"id\":1}]}", 200)]
    public async Task ASeerrThatDoesNotSayWhichDatabaseItHasIsNotCalledAnotherOne(string action, string answer, int status)
    {
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        SeerrDatabases.Clock = clock;
        try
        {
            using var f = TwoAddresses(Listed);
            f.Controller.Request.Headers["X-JE-Seerr"] = await MarkOfTheList(f);
            var says = f.Transport.SeerrDatabase;
            f.Transport.SeerrDatabase = () => IntegrationTransport.Response(answer, status);
            clock.Advance(SeerrDatabases.GoodForWrite);
            asked.Clear();
            var refused = Assert.IsType<ObjectResult>(await Run(f, action));
            var body = JsonSerializer.SerializeToElement(refused.Value);
            Assert.Equal((502, "Unreachable", "not_sent"), (refused.StatusCode, body.GetProperty("code").GetString(), body.GetProperty("requestOutcome").GetString()));
            Assert.Empty(asked);
            f.Transport.SeerrDatabase = says;
            Assert.Equal(200, Status(await Run(f, action)));
        }
        finally { SeerrDatabases.Clock = TimeProvider.System; }
    }

    private static HttpResponseMessage Listed(HttpRequestMessage request) => request.RequestUri!.AbsolutePath == "/api/v1/request"
        ? IntegrationTransport.Response("{\"pageInfo\":{\"pages\":1,\"results\":1},\"results\":[" + Request5.Replace("38", "27", StringComparison.Ordinal) + "]}") : Healthy(request);

    private static async Task<string?> MarkOfTheList(SeerrFixture f)
    {
        var list = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await f.Downloads().GetRequests()).Value);
        Assert.Equal(1, list.GetProperty("requests").GetArrayLength());
        return list.TryGetProperty("seerrDatabase", out var mark) ? mark.GetString() : null;
    }

    [Theory]
    [InlineData("options", "GET first 5", "GET second 5")]
    [InlineData("remove", "GET first 5", "GET second 5", "DELETE second 5")]
    [InlineData("approve with options", "GET first 5", "GET second 5", "PUT second 5", "POST second 5/approve")]
    [InlineData("approve", "POST first 5/approve", "POST second 5/approve")]
    [InlineData("decline", "POST first 5/decline", "POST second 5/decline")]
    public async Task AnActionUsesTheNextAddressWhenTheFirstCannotBeReached(string action, params string[] expected)
    {
        using var f = TwoAddresses(Refused);
        Assert.Equal(200, Status(await Run(f, action)));
        Assert.Equal(expected, asked);
    }

    // A proxy in front of the first address asks for a new sign-in, and calls it a success.
    [Theory]
    [InlineData("options", "GET first 5", "GET second 5")]
    [InlineData("remove", "GET first 5", "GET second 5", "DELETE second 5")]
    public async Task AProxysMessageIsNotTakenForTheRequest(string action, params string[] expected)
    {
        using var f = TwoAddresses(_ => IntegrationTransport.Response("{\"message\":\"Login required\"}"));
        Assert.Equal(200, Status(await Run(f, action)));
        Assert.Equal(expected, asked);
    }

    // The read before a write may be repeated elsewhere, whatever went wrong with it; Seerr's own answer is final.
    [Theory]
    [InlineData(500, "application/json", 200)]
    [InlineData(200, "text/html", 200)]
    [InlineData(200, "application/json", 200)] // a proxy's message, called a success
    [InlineData(404, "text/html", 200)]
    [InlineData(404, "application/json", 404)]
    public async Task OnlySeerrsOwnAnswerEndsTheReadBeforeAWrite(int status, string type, int expected)
    {
        using var f = TwoAddresses(_ => IntegrationTransport.Response("{\"message\":\"no\"}", status, type));
        Assert.Equal(expected, Status(await Run(f, "approve with options")));
        Assert.Equal(expected == 200, asked.Contains("PUT second 5"));
    }

    [Theory]
    [InlineData("options", null)]
    [InlineData("remove", "not_sent")]
    [InlineData("approve with options", "not_sent")]
    [InlineData("approve", "not_sent")]
    [InlineData("decline", "not_sent")]
    public async Task AnActionNoAddressAnswersIsABadGatewayWithAReason(string action, string? outcome)
    {
        using var f = TwoAddresses(Refused);
        f.Plugin.Plugin.Configuration.JellyseerrUrls = "http://first.invalid";
        var result = Assert.IsType<ObjectResult>(await Run(f, action));
        Assert.Equal(502, result.StatusCode);
        var body = JsonSerializer.SerializeToElement(result.Value);
        Assert.Equal("Unreachable", body.GetProperty("code").GetString());
        Assert.DoesNotContain("first.invalid", body.GetRawText(), StringComparison.Ordinal);
        Assert.Equal(outcome, body.TryGetProperty("requestOutcome", out var said) ? said.GetString() : null);
    }

    // A password with a slash in it looks like the beginning of the path.
    [Fact]
    public async Task TheLogNamesWhatFailedWithoutTheAddress()
    {
        using var f = TwoAddresses(Refused);
        f.Reply = Refused;
        f.Plugin.Plugin.Configuration.JellyseerrUrls = "http://anna:2024/Berlin@first.invalid";
        using var actions = new SeerrRequestActions(f.Transport, f.Plugin.Plugin.Configuration, f.Plugin.Core.Logger, default, new VirtualClock(DateTimeOffset.UnixEpoch));
        Assert.NotNull(await actions.DecideAsync(5, "approve", 27));
        var log = await File.ReadAllTextAsync(f.Plugin.Core.Logger.CurrentLogFilePath);
        Assert.Contains("Seerr POST /api/v1/request/5/approve failed", log, StringComparison.Ordinal);
        Assert.DoesNotContain("Berlin", log, StringComparison.Ordinal);
    }

    // A write that was sent and never answered may have been applied: it is not repeated, and the caller is told so.
    [Theory]
    [InlineData("approve", "POST first 5/approve")]
    [InlineData("decline", "POST first 5/decline")]
    [InlineData("approve with options", "GET first 5", "PUT first 5")]
    [InlineData("remove", "GET first 5", "DELETE first 5")]
    public async Task AWriteWithoutAnAnswerIsNotRepeatedAndItsOutcomeIsUnknown(string action, params string[] expected)
    {
        using var f = TwoAddresses(request => request.Method == HttpMethod.Get ? Healthy(request) : TimesOut(request));
        var result = Assert.IsType<ObjectResult>(await Run(f, action));
        Assert.Equal(502, result.StatusCode);
        var body = JsonSerializer.SerializeToElement(result.Value);
        Assert.Equal("Timeout", body.GetProperty("code").GetString());
        Assert.Equal("unknown", body.GetProperty("requestOutcome").GetString());
        Assert.Equal(expected, asked);
    }

    // The title's window, the search and Discover showed the old state until their kept answers were ten minutes old.
    [Theory]
    [InlineData("approve")]
    [InlineData("decline")]
    [InlineData("approve with options")]
    [InlineData("remove")]
    public async Task AnActionForgetsTheKeptAnswersThatShowTheTitle(string action)
    {
        const string film = "{\"id\":5,\"type\":\"movie\",\"status\":1,\"requestedBy\":{\"id\":38},\"media\":{\"id\":9,\"mediaType\":\"movie\",\"tmdbId\":603}}";
        using var f = TwoAddresses(request => request.Method == HttpMethod.Delete ? Healthy(request) : IntegrationTransport.Response(film));
        KeptSeerrAnswers.Keep();
        Assert.Equal(200, Status(await Run(f, action)));
        Assert.Equal(KeptSeerrAnswers.OfTheFilm, KeptSeerrAnswers.Gone());
    }

    // Seerr's answer did not say which title it was about, or no answer came: any of them may be old now.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task AnActionOnAnUnknownTitleForgetsEveryAnswerThatCanShowARequest(bool answered)
    {
        using var f = TwoAddresses(answered ? Healthy : TimesOut);
        KeptSeerrAnswers.Keep();
        await Run(f, "approve");
        Assert.Equal(KeptSeerrAnswers.All.Where(path => !path.Contains("genreslider", StringComparison.Ordinal)), KeptSeerrAnswers.Gone());
    }

    // Somebody removed the request in Seerr itself: the manager reads "Request removed", so the title may not go on as requested.
    [Fact]
    public async Task ARequestThatIsAlreadyGoneIsNotShownAnyMore()
    {
        using var f = TwoAddresses(_ => IntegrationTransport.Response("{\"message\":\"Request not found.\"}", 404));
        KeptSeerrAnswers.Keep();
        Assert.Equal(200, Status(await Run(f, "remove")));
        Assert.Subset(KeptSeerrAnswers.Gone().ToHashSet(), KeptSeerrAnswers.OfTheFilm.ToHashSet());
    }

    // While Seerr is away the kept answers are all a page has.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task AnActionThatChangedNothingForgetsNoAnswer(bool refused)
    {
        using var f = TwoAddresses(refused ? _ => IntegrationTransport.Response("{\"message\":\"no\"}", 403) : Refused);
        f.Plugin.Plugin.Configuration.JellyseerrUrls = "http://first.invalid";
        KeptSeerrAnswers.Keep();
        Assert.NotEqual(200, Status(await Run(f, "decline")));
        Assert.Empty(KeptSeerrAnswers.Gone());
    }

    // A login page of a proxy in front of Seerr has status 200, but nothing was approved or removed.
    [Theory]
    [InlineData("approve", "POST first 5/approve")]
    [InlineData("remove", "GET first 5", "DELETE first 5")]
    public async Task ALoginPageIsNotASuccessfulWrite(string action, params string[] expected)
    {
        using var f = TwoAddresses(request => request.Method == HttpMethod.Get ? Healthy(request) : IntegrationTransport.Response("<html>", 200, "text/html"));
        var result = Assert.IsType<ObjectResult>(await Run(f, action));
        Assert.Equal(502, result.StatusCode);
        Assert.Equal("unknown", JsonSerializer.SerializeToElement(result.Value).GetProperty("requestOutcome").GetString());
        Assert.Equal(expected, asked);
    }

    // Approving with options starts from the request's own server, profile and folder, for a manager who is no Jellyfin administrator too.
    [Fact]
    public async Task AManagerWhoIsNoAdministratorGetsTheOptionsOfARequestWithItsFolder()
    {
        using var f = Manager(unlimited: true);
        f.Reply = _ => IntegrationTransport.Response("{\"id\":5,\"type\":\"movie\",\"status\":1,\"serverId\":0,\"profileId\":4,\"profileName\":\"HD\",\"rootFolder\":\"/mnt/films\",\"tags\":[3],\"requestedBy\":{\"id\":38}}");
        var options = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await Run(f, "options")).Value);
        Assert.Equal((0, 4, "/mnt/films"), (options.GetProperty("serverId").GetInt32(), options.GetProperty("profileId").GetInt32(), options.GetProperty("rootFolder").GetString()));
    }

    // One from whom Jellyfin keeps something reads the folder's number, as in the lists the dialog chooses from, and approves with it.
    // (A request that names no server goes to the default one of its kind, here the one for 4K.)
    [Theory]
    [InlineData("/films/adults", "#9", 3)]
    [InlineData("/films/adults", "#9", null)]
    [InlineData("/gone/adults", "#", 3)]
    [InlineData(null, "", 3)]
    public async Task AManagerWithALimitGetsAndSendsTheNumberOfAFolder(string? path, string? number, int? server)
    {
        using var f = Manager(unlimited: false);
        var down = false;
        f.Reply = request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath switch
        {
            "/api/v1/service/sonarr" => """[{"id":1,"isDefault":true,"is4k":false},{"id":2,"isDefault":false,"is4k":true},{"id":3,"isDefault":true,"is4k":true}]""",
            "/api/v1/service/sonarr/3" => """{"server":{"id":3},"rootFolders":[{"id":7,"path":"/films"},{"id":9,"path":"/films/adults"}]}""",
            _ => JsonSerializer.Serialize(new { id = 5, type = "tv", is4k = true, status = 1, serverId = server, rootFolder = path, requestedBy = new { id = 38 } })
        }, down && request.RequestUri.AbsolutePath.Contains("/service/", StringComparison.Ordinal) ? 500 : 200);
        var options = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await Run(f, "options")).Value);
        Assert.Equal(number, options.GetProperty("rootFolder").GetString());
        Assert.DoesNotContain("adults", options.GetRawText(), StringComparison.Ordinal);

        foreach (var (chosen, expected) in new[] { ("#7", "/films"), ("#8", null) })
        {
            var approved = await Run(f, "approve with options", $$"""{"rootFolder":"{{chosen}}"}""");
            var edits = f.Calls.Where(c => c.Method == "PUT").Select(c => JsonSerializer.Deserialize<JsonElement>(c.Body!).GetProperty("rootFolder").GetString()).ToArray();
            Assert.Equal(["/films"], edits);
            Assert.Equal(expected == null ? 409 : 200, Status(approved));
            if (expected == null) Assert.EndsWith("The request was not approved.", JsonSerializer.SerializeToElement(Assert.IsType<ObjectResult>(approved).Value).GetProperty("message").GetString());
            Assert.Single(f.Calls, c => c.Method == "POST");
        }

        // Its Sonarr does not answer: the request can still be approved, with another server too, and keeps its folder.
        down = true;
        options = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await Run(f, "options")).Value);
        Assert.Equal(path == null ? "" : "#", options.GetProperty("rootFolder").GetString());
        Assert.Equal(200, Status(await Run(f, "approve with options", """{"serverId":3}""")));
        Assert.Equal(path, JsonSerializer.Deserialize<JsonElement>(f.Calls.Last(c => c.Method == "PUT").Body!).TryGetProperty("rootFolder", out var kept) ? kept.GetString() : null);
    }

    private static SeerrFixture Manager(bool unlimited) => new((f, users) =>
    {
        var user = new User("manager", "default", "default") { Id = f.UserId };
        user.SetPermission(PermissionKind.EnableAllFolders, unlimited);
        Mock.Get(users).Setup(u => u.GetUserById(f.UserId)).Returns(user);
        return [];
    }) { Permissions = JellyseerrPermission.MANAGE_REQUESTS };

    // As the list does: an address that accepts the connection and never answers is given 15 seconds, not HttpClient's 100.
    [Theory]
    [InlineData("options")]
    [InlineData("remove")]
    [InlineData("approve")]
    [InlineData("decline")]
    [InlineData("approve with options")]
    public async Task AnActionWaitsFifteenSecondsForAnAddress(string action)
    {
        using var f = TwoAddresses(Healthy);
        Assert.Equal(200, Status(await Run(f, action)));
        Assert.All(f.Transport.Clients, client => Assert.Equal(TimeSpan.FromSeconds(15), client.Timeout));
    }

    // The browser gave up while the request was being read: it has told the user that nothing is certain, so nothing is
    // written behind their back.
    [Theory]
    [InlineData("remove")]
    [InlineData("approve with options")]
    public async Task NothingIsWrittenForACallerWhoHasGoneAway(string action)
    {
        using var gone = new CancellationTokenSource();
        using var f = TwoAddresses(request =>
        {
            gone.Cancel();
            return Healthy(request);
        });
        f.Controller.HttpContext.RequestAborted = gone.Token;
        var body = JsonSerializer.SerializeToElement(Assert.IsType<ObjectResult>(await Run(f, action)).Value);
        Assert.Equal("not_sent", body.GetProperty("requestOutcome").GetString());
        Assert.Equal(["GET first 5"], asked);
    }

    // However many addresses are configured, the first write starts within 45 seconds or not at all, so the action ends
    // before the page stops waiting for it.
    [Fact]
    public async Task AnActionWhoseReadsTookTooLongWritesNothing()
    {
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        using var f = TwoAddresses(request =>
        {
            clock.Advance(SeerrRequestActions.StartWithin);
            return Healthy(request);
        });
        using var actions = new SeerrRequestActions(f.Transport, f.Plugin.Plugin.Configuration, f.Plugin.Core.Logger, default, clock);
        await actions.ReadAsync(5, 27);
        var failure = await actions.DeleteAsync(5);
        Assert.Equal(SeerrErrorCode.Timeout, failure!.Error.Code);
        Assert.Equal(SeerrRequestOutcome.NotSent, failure.Outcome);
        Assert.Equal(["GET first 5"], asked);
    }

    [Fact]
    public async Task ReadsStopWhenTheTimeOfTheActionIsUp()
    {
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        using var f = TwoAddresses(request =>
        {
            clock.Advance(SeerrRequestActions.StartWithin);
            return TimesOut(request);
        });
        using var actions = new SeerrRequestActions(f.Transport, f.Plugin.Plugin.Configuration, f.Plugin.Core.Logger, default, clock);
        var (request, failure) = await actions.ReadAsync(5, 27);
        Assert.Null(request);
        Assert.Equal(SeerrErrorCode.Timeout, failure!.Error.Code);
        Assert.Equal(["GET first 5"], asked);
    }

    // The user list is read first, from every address if need be: that counts too.
    [Fact]
    public async Task TheAccountLookupEndsWithTheTimeOfTheAction()
    {
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        using var f = TwoAddresses(Healthy);
        var asked = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var never = new TaskCompletionSource<HttpResponseMessage>();
        using var silent = new IntegrationTransport((_, _) =>
        {
            asked.TrySetResult();
            return never.Task;
        });
        using var actions = new SeerrRequestActions(silent, f.Plugin.Plugin.Configuration, f.Plugin.Core.Logger, default, clock);
        var account = actions.FindAccountAsync(new SeerrUserLookup(silent, f.Plugin.Core.Logger, null!), f.UserId.ToString());
        await asked.Task.WaitAsync(Until.Hang);
        clock.Advance(SeerrRequestActions.StartWithin);
        Assert.Equal((null, true), await account.WaitAsync(Until.Hang));
        never.SetException(new HttpRequestException("closed"));
    }

    // Once the options are saved the approval follows, even when the time to start is up: half an action helps nobody.
    [Fact]
    public async Task TheApprovalAfterASavedEditIsSentHoweverLateItIs()
    {
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        using var f = TwoAddresses(request =>
        {
            if (request.Method == HttpMethod.Put) clock.Advance(SeerrRequestActions.StartWithin);
            return Healthy(request);
        });
        using var actions = new SeerrRequestActions(f.Transport, f.Plugin.Plugin.Configuration, f.Plugin.Core.Logger, default, clock);
        await actions.ReadAsync(5, 27);
        Assert.Null(await actions.EditAsync(5, [], 27));
        Assert.Null(await actions.DecideAsync(5, "approve", 27));
        Assert.Equal(["GET first 5", "PUT first 5", "POST first 5/approve"], asked);
    }

    [Fact]
    public async Task ARefusedApprovalAfterSavedOptionsSaysThatTheOptionsWereSaved()
    {
        using var f = TwoAddresses(request => request.Method == HttpMethod.Post
            ? IntegrationTransport.Response("{\"message\":\"Request is not pending\"}", 409) : Healthy(request));
        var body = JsonSerializer.SerializeToElement(Assert.IsType<ObjectResult>(await Run(f, "approve with options")).Value);
        Assert.StartsWith("The options were saved, but the request was not approved: ", body.GetProperty("message").GetString(), StringComparison.Ordinal);
        Assert.Equal("rejected", body.GetProperty("requestOutcome").GetString());
    }

    // Seerr's answer when another open request has all the seasons of this one: the options are not saved.
    [Fact]
    public async Task AnEditThatSeerrDidNotMakeEndsTheApproval()
    {
        using var f = TwoAddresses(request => request.Method == HttpMethod.Put
            ? IntegrationTransport.Response("{\"message\":\"No seasons available to request\"}", 202) : Healthy(request));
        var result = Assert.IsType<ObjectResult>(await Run(f, "approve with options"));
        var body = JsonSerializer.SerializeToElement(result.Value);
        Assert.Equal((409, "rejected", "No seasons available to request"), (result.StatusCode, body.GetProperty("requestOutcome").GetString(), body.GetProperty("message").GetString()));
        Assert.Equal(["GET first 5", "PUT first 5"], asked);
    }

    // Switched off with its address and key still saved: Seerr is asked nothing, not even whether the caller is linked.
    [Theory]
    [InlineData("options", null)]
    [InlineData("remove", "not_sent")]
    [InlineData("approve with options", "not_sent")]
    [InlineData("approve", "not_sent")]
    [InlineData("decline", "not_sent")]
    public async Task WithSeerrSwitchedOffAnActionSendsNothing(string action, string? outcome)
    {
        using var f = TwoAddresses(Healthy);
        f.Plugin.Plugin.Configuration.JellyseerrAutoImportUsers = true;
        f.Plugin.Plugin.Configuration.JellyseerrEnabled = false;
        foreach (var user in new[] { f.UserId, Guid.NewGuid() })
        {
            f.SetUser(user);
            var result = Assert.IsType<ObjectResult>(await Run(f, action));
            Assert.Equal(503, result.StatusCode);
            var body = JsonSerializer.SerializeToElement(result.Value);
            Assert.Equal("not_configured", body.GetProperty("code").GetString());
            Assert.Equal(outcome, body.TryGetProperty("requestOutcome", out var said) ? said.GetString() : null);
        }
        Assert.Empty(f.Calls);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("keys")]
    public async Task WithSeerrSwitchedOffTheListIsEmptyAsWhenSeerrIsNotSetUp(string? fields)
    {
        using var f = TwoAddresses(Healthy);
        f.Plugin.Plugin.Configuration.JellyseerrAutoImportUsers = true;
        f.Plugin.Plugin.Configuration.JellyseerrEnabled = false;
        f.SetUser(Guid.NewGuid());
        var off = JsonSerializer.Serialize(Assert.IsType<OkObjectResult>(await f.Downloads().GetRequests(fields: fields)).Value);
        Assert.Empty(f.Calls);
        f.Plugin.Plugin.Configuration.JellyseerrEnabled = true;
        f.Plugin.Plugin.Configuration.JellyseerrUrls = "";
        Assert.Equal(JsonSerializer.Serialize(Assert.IsType<OkObjectResult>(await f.Downloads().GetRequests(fields: fields)).Value), off);
    }

    // A 200 whose JSON is not whole, or is a proxy's own, does not say that the write was made: the approval does not follow it, and
    // nothing is repeated.
    [Theory]
    [InlineData("approve with options", "", "GET first 5", "PUT first 5")]
    [InlineData("approve with options", "{\"id\":5,\"sta", "GET first 5", "PUT first 5")]
    [InlineData("approve", "{\"id\":5,\"sta", "POST first 5/approve")]
    [InlineData("decline", "{\"id\":5,\"sta", "POST first 5/decline")]
    [InlineData("approve with options", "{\"message\":\"Login required\"}", "GET first 5", "PUT first 5")]
    [InlineData("approve", "{\"message\":\"Login required\"}", "POST first 5/approve")]
    [InlineData("remove", "{\"message\":\"Login required\"}", "GET first 5", "DELETE first 5")]
    public async Task AWriteWithAnUnreadableAnswerIsUnknownAndEndsTheAction(string action, string answer, params string[] expected)
    {
        using var f = TwoAddresses(request => request.Method == HttpMethod.Get ? Healthy(request) : IntegrationTransport.Response(answer));
        var result = Assert.IsType<ObjectResult>(await Run(f, action));
        Assert.Equal(502, result.StatusCode);
        Assert.Equal("unknown", JsonSerializer.SerializeToElement(result.Value).GetProperty("requestOutcome").GetString());
        Assert.Equal(expected, asked);
    }
}
