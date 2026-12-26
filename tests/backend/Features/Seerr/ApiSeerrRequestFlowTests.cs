using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests.Features.Seerr;

/// <summary>
/// Upstream 616ed621 (harden the request flow), the proxy half. Upstream's
/// ApiSeerrResponseCacheTests cases, on this tree's response cache (SeerrCaches) and write outcomes:
/// an answered write is never sent to another URL here (ApiSeerrProxyOutcomeTests), so only a
/// connect that provably sent nothing moves on.
/// </summary>
[Collection("Plugin singleton")]
public class ApiSeerrRequestFlowTests
{
    private const string TwoUrls = "http://private-seerr.invalid\nhttp://second-seerr.invalid";

    private static JsonElement Body(string json) => JsonSerializer.Deserialize<JsonElement>(json);

    private static int CachedResponses() => SeerrCaches.SeerrResponses.Count;

    [Fact]
    public async Task ARequestAlsoDropsCachedSearchAndCollectionAnswersSoACardIsNotRedrawnAsNotRequested()
    {
        using var f = new ApiSeerrTests.SeerrFixture { Reply = _ => IntegrationTransport.Response("{\"id\":55,\"results\":[{\"id\":99}]}") };
        await f.Controller.JellyseerrSearch("heat");
        f.SetUser(f.OtherUserId);
        await f.Controller.JellyseerrSearch("heat");
        await f.Controller.GetTvShow(55);
        Assert.Equal(3, CachedResponses());

        // The title Seerr's answers here are about.
        await f.Controller.JellyseerrRequest(Body("{\"mediaType\":\"movie\",\"mediaId\":99,\"is4k\":true}"));

        // Both users' search answers are gone; an unrelated title stays.
        Assert.Equal(1, CachedResponses());
    }

    [Fact]
    public async Task SeerrsOwnReasonForARefusedRequestIsPassedOnAndTheWriteIsNotRetriedElsewhere()
    {
        using var f = new ApiSeerrTests.SeerrFixture();
        f.Plugin.Plugin.Configuration.JellyseerrUrls = TwoUrls;
        f.Reply = _ => IntegrationTransport.Response("{\"message\":\"Movie Quota exceeded.\"}", 403);

        var result = await f.Controller.JellyseerrRequest(Body("{\"mediaType\":\"movie\",\"mediaId\":7}"));

        var status = Assert.IsType<ObjectResult>(result);
        Assert.Equal(403, status.StatusCode);
        var json = JsonSerializer.Serialize(status.Value);
        Assert.Contains("Movie Quota exceeded.", json);
        Assert.DoesNotContain("private-seerr", json);
        Assert.Single(f.Calls, c => c.Method == "POST");
    }

    [Fact]
    public async Task ASeerrAnswerOf202MeansNothingWasRequestedAndIsNotReportedAsSuccess()
    {
        using var f = new ApiSeerrTests.SeerrFixture();
        f.Reply = _ => IntegrationTransport.Response("{\"message\":\"No seasons available to request\"}", 202);

        var result = await f.Controller.JellyseerrRequest(Body("{\"mediaType\":\"tv\",\"mediaId\":7,\"seasons\":[1]}"));

        var status = Assert.IsType<ObjectResult>(result);
        Assert.Equal(409, status.StatusCode);
        var body = JsonSerializer.Serialize(status.Value, Jellyfin.Extensions.Json.JsonDefaults.Options);
        Assert.Contains("nothing_to_request", body);
        Assert.Contains("No seasons available to request", body);
        Assert.Contains("\"requestOutcome\":\"rejected\"", body);
    }

    [Theory]
    [InlineData("7.5")]
    [InlineData("4294967303")]
    public async Task ASeasonsRequestWhoseMediaIdIsNotAWholeNumberIsRefusedAsAMismatch(string mediaId)
    {
        using var f = new ApiSeerrTests.SeerrFixture();

        var result = await f.Controller.RequestTvSeasons(7, Body("{\"mediaType\":\"tv\",\"mediaId\":" + mediaId + ",\"seasons\":[1]}"));

        var refused = Assert.IsType<BadRequestObjectResult>(result);
        Assert.Contains("media_id_mismatch", JsonSerializer.Serialize(refused.Value));
        Assert.DoesNotContain(f.Calls, c => c.Method == "POST");
    }

    // "Turn on when requested" covers the seasons route as it covers the plain one.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ASuccessfulRequestGuardsTheSeriesOnEitherRoute(bool seasonsRoute)
    {
        IUserManager? users = null;
        using var f = new ApiSeerrTests.SeerrFixture((_, u) => { users = u; return [Mock.Of<ILibraryManager>()]; });
        Mock.Get(users!).Setup(u => u.GetUserById(f.UserId)).Returns(new Jellyfin.Database.Implementations.Entities.User("viewer", "default", "default") { Id = f.UserId });
        var config = f.Plugin.Plugin.Configuration;
        config.SpoilerBlurEnabled = true;
        config.SpoilerAutoEnableOnSeerrRequest = true;
        var body = Body("{\"mediaType\":\"tv\",\"mediaId\":1399,\"seasons\":[1]}");
        UserSpoilerBlur Guards() => f.Plugin.Core.Manager.GetUserConfiguration<UserSpoilerBlur>(f.UserId.ToString("N"), "spoilerblur.json");

        // A refused request guards nothing.
        f.Reply = _ => IntegrationTransport.Response("{\"message\":\"Series Quota exceeded.\"}", 403);
        Assert.IsType<ObjectResult>(await Send());
        f.Reply = _ => IntegrationTransport.Response("{\"id\":5}", 201);
        Assert.Empty(Guards().PendingTmdb);
        Assert.IsType<ContentResult>(await Send());
        await Until.True(() => Guards().PendingTmdb.ContainsKey("tv:1399") && SpoilerSeerrPendingPromoter.IsAwaited("tv:1399"), "the requested series is guarded");

        Task<IActionResult> Send() => seasonsRoute ? f.Controller.RequestTvSeasons(1399, body) : f.Controller.JellyseerrRequest(body);
    }

    // "Request as": the number is the one of the Seerr the page had its list from. With another Seerr saved meanwhile it is
    // somebody else's, so the server goes by the account that was meant (#5152).
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ARequestForSomebodyGoesOutWithTheirNumberInTheSeerrOfNow(bool seasonsRoute)
    {
        using var f = new ApiSeerrTests.SeerrFixture();
        f.SetUser(f.UserId, admin: true);
        await Send(38, f.OtherUserId.ToString("D"));
        // Another Seerr is saved, in which the two numbers are the other way round.
        f.Number = _ => 38;
        f.Plugin.Plugin.Configuration.JellyseerrUrls = "http://second-seerr.invalid";
        SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        await Send(38, f.OtherUserId.ToString("N"));

        var sent = f.Calls.Where(c => c.Method == "POST").Select(c => Body(c.Body!)).ToArray();
        Assert.Equal([38, 27], sent.Select(body => body.GetProperty("userId").GetInt32()));
        Assert.All(sent, body => Assert.False(body.TryGetProperty("requestedFor", out _), "Seerr is sent nothing it does not know"));
        Assert.All(sent, body => Assert.Equal(1399, body.GetProperty("mediaId").GetInt32()));

        async Task Send(int number, string account)
        {
            var body = Body(JsonSerializer.Serialize(new { mediaType = "tv", mediaId = 1399, seasons = new[] { 1 }, userId = number, requestedFor = new { jellyfinUserId = account, name = "Bob" } }));
            Assert.IsType<ContentResult>(seasonsRoute ? await f.Controller.RequestTvSeasons(1399, body) : await f.Controller.JellyseerrRequest(body));
        }
    }

    [Theory]
    // Somebody Seerr does not know by a Jellyfin account of theirs is known by number and name together.
    [InlineData(null, "Local", """{"id":5,"displayName":"Local"}""", 200, null)]
    [InlineData(null, "local-login", """{"id":5,"displayName":"Local","username":"local-login","jellyfinUserId":""}""", 200, null)]
    [InlineData(null, "Local", """{"id":5,"displayName":"Eve"}""", 200, "request_as_unknown")]
    [InlineData(null, "Local", """{"id":5,"displayName":"Local","jellyfinUserId":"c799f011678d4423bd7c07d24c672de8"}""", 200, "request_as_unknown")]
    [InlineData(null, "", """{"id":5,"displayName":""}""", 200, "request_as_unknown")]
    // An account that is kept out of Seerr's lookups still has its number there.
    [InlineData("c799f011-678d-4423-bd7c-07d24c672de8", "Bob", """{"id":5,"displayName":"Bobby","jellyfinUserId":"c799f011678d4423bd7c07d24c672de8"}""", 200, null)]
    [InlineData("c799f011-678d-4423-bd7c-07d24c672de8", "Bob", """{"id":5,"displayName":"Bob","jellyfinUserId":"7ef882cd307344279240d0eca8333a9f"}""", 200, "request_as_unknown")]
    [InlineData("c799f011-678d-4423-bd7c-07d24c672de8", "Bob", """{"id":5,"displayName":"Bob"}""", 200, "request_as_unknown")]
    [InlineData("c799f011-678d-4423-bd7c-07d24c672de8", "Bob", """{"message":"User not found."}""", 404, "request_as_unknown")]
    [InlineData("c799f011-678d-4423-bd7c-07d24c672de8", "Bob", """{"message":"down"}""", 500, "unreachable")]
    [InlineData("c799f011-678d-4423-bd7c-07d24c672de8", "Bob", "[]", 200, "unreachable")]
    // Refused is not the same as not known.
    [InlineData(null, "Local", """{"message":"no"}""", 401, "unreachable")]
    [InlineData("c799f011-678d-4423-bd7c-07d24c672de8", "Bob", """{"message":"no"}""", 403, "unreachable")]
    [InlineData(null, "Local", """{"message":"later"}""", 429, "unreachable")]
    public async Task NothingIsRequestedInSomebodyElsesName(string? account, string name, string present, int status, string? refusal)
    {
        using var f = new ApiSeerrTests.SeerrFixture();
        f.SetUser(f.UserId, admin: true);
        f.Reply = request => request.RequestUri!.AbsolutePath == "/api/v1/user/5" ? IntegrationTransport.Response(present, status) : IntegrationTransport.Response("{\"id\":99}");

        var result = await f.Controller.JellyseerrRequest(Body(JsonSerializer.Serialize(new { mediaType = "movie", mediaId = 7, userId = 5, requestedFor = new { jellyfinUserId = account, name } })));

        var sent = f.Calls.Where(c => c.Method == "POST").ToArray();
        if (refusal == null)
        {
            Assert.IsType<ContentResult>(result);
            Assert.Equal(5, Body(Assert.Single(sent).Body!).GetProperty("userId").GetInt32());
            return;
        }

        Assert.Empty(sent);
        var refused = Assert.IsType<ObjectResult>(result);
        Assert.Equal(refusal == "unreachable" ? 502 : 409, refused.StatusCode);
        var said = JsonSerializer.SerializeToElement(refused.Value, Jellyfin.Extensions.Json.JsonDefaults.Options);
        Assert.Equal([refusal, "not_sent"], new[] { "code", "requestOutcome" }.Select(key => said.GetProperty(key).GetString()));
    }

    // Somebody imported again in Seerr has another number there, and nothing tells JE so. It keeps the number of whoever uses it.
    [Theory]
    [InlineData(27, 27)] // the page has been loaded since
    [InlineData(38, 27)] // the page is from before
    [InlineData(5, 5)] // a second account in Seerr for the same person
    public async Task ANumberKeptFromBeforeIsNotSent(int chosen, int expected)
    {
        using var f = new ApiSeerrTests.SeerrFixture();
        f.Reply = request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath is "/api/v1/user/5" or "/api/v1/user/27"
            ? $"{{\"id\":5,\"displayName\":\"Bob\",\"jellyfinUserId\":\"{f.OtherUserId:N}\"}}"
            : "{\"id\":99}");
        await f.NewController(f.OtherUserId).GetTvShow(55);
        Assert.Contains(f.Calls, c => c.User == "38");
        f.Number = _ => 38;

        f.SetUser(f.UserId, admin: true);
        await f.Controller.JellyseerrRequest(Body(JsonSerializer.Serialize(new { mediaType = "movie", mediaId = 7, userId = chosen, requestedFor = new { jellyfinUserId = f.OtherUserId, name = "Bob" } })));

        Assert.Equal(expected, Body(Assert.Single(f.Calls, c => c.Method == "POST").Body!).GetProperty("userId").GetInt32());
    }

    // The page shows the title as requested at once, so people leave. What is asked before the request belongs to it.
    [Fact]
    public async Task ARequestForSomebodyGoesOutWhenTheBrowserLeavesBeforeSeerrHasSaidWhoTheyAre()
    {
        using var f = new ApiSeerrTests.SeerrFixture();
        f.SetUser(f.UserId, admin: true);
        using var left = new CancellationTokenSource();
        f.Controller.HttpContext.RequestAborted = left.Token;
        f.ReplyAsync = async (_, ct) =>
        {
            await left.CancelAsync();
            ct.ThrowIfCancellationRequested();
            return IntegrationTransport.Response("""{"id":5,"displayName":"Local"}""");
        };

        Assert.IsType<ContentResult>(await f.Controller.JellyseerrRequest(Body("""{"mediaType":"movie","mediaId":7,"userId":5,"requestedFor":{"jellyfinUserId":null,"name":"Local"}}""")));
        Assert.Single(f.Calls, c => c.Method == "POST");
    }

    [Fact]
    public async Task WhoAskedForItMattersOnlyFromAnAdministratorWhoAloneCanChooseSomebody()
    {
        using var f = new ApiSeerrTests.SeerrFixture();
        await f.Controller.JellyseerrRequest(Body("""{"mediaType":"movie","mediaId":7,"requestedFor":{"jellyfinUserId":"c799f011678d4423bd7c07d24c672de8","name":"Bob"}}"""));
        await f.Controller.JellyseerrRequest(Body("""{"mediaType":"movie","mediaId":7,"userId":5}"""));

        Assert.Equal(["""{"mediaType":"movie","mediaId":7}""", """{"mediaType":"movie","mediaId":7,"userId":5}"""], f.Calls.Where(c => c.Method == "POST").Select(c => c.Body));
        Assert.DoesNotContain(f.Calls, c => c.Path.StartsWith("/api/v1/user/", StringComparison.Ordinal));
    }

    // Whoever does not read the names of folders chooses one by its number (ApiSeerrPeoplePrivacyTests). Seerr wants its path.
    [Theory]
    [InlineData("movie", "#9", "/films/adults", null)]
    [InlineData("tv", "#7", "/films", null)]
    [InlineData("movie", "/films", "/films", null)]
    [InlineData("movie", "#8", null, "folder_unknown")]
    [InlineData("movie", "#", null, "folder_unknown")]
    [InlineData("gone", "#9", null, "folder_unknown")]
    [InlineData("no server", "#9", "/films/adults", null)]
    [InlineData("no default", "#9", null, "folder_unknown")]
    [InlineData("down", "#9", null, "unreachable")]
    public async Task AFolderChosenByItsNumberGoesOutAsItsPathOrTheRequestDoesNot(string what, string chosen, string? path, string? refusal)
    {
        using var f = new ApiSeerrTests.SeerrFixture { Permissions = JellyseerrPermission.REQUEST | JellyseerrPermission.REQUEST_ADVANCED };
        using var left = new CancellationTokenSource();
        f.Controller.HttpContext.RequestAborted = left.Token;
        f.ReplyAsync = async (request, ct) =>
        {
            // The browser is gone before the first answer. The request and what is asked for it go on.
            await left.CancelAsync();
            ct.ThrowIfCancellationRequested();
            if (request.Method == HttpMethod.Post) return IntegrationTransport.Response("{\"id\":99}");
            // Seerr sends a request that names no server to its default one.
            if (what.StartsWith("no ", StringComparison.Ordinal) && request.RequestUri!.AbsolutePath == "/api/v1/service/radarr")
                return IntegrationTransport.Response("[{\"id\":4,\"isDefault\":true,\"is4k\":true},{\"id\":3,\"isDefault\":" + (what == "no server" ? "true" : "false") + ",\"is4k\":false}]");
            Assert.Equal(what == "tv" ? "/api/v1/service/sonarr/3" : "/api/v1/service/radarr/3", request.RequestUri!.AbsolutePath);
            return what switch
            {
                "gone" => IntegrationTransport.Response("{\"message\":\"no such server\"}", 404),
                "down" => IntegrationTransport.Response("{\"message\":\"down\"}", 500),
                _ => IntegrationTransport.Response("""{"server":{"id":3},"rootFolders":[{"id":7,"path":"/films"},{"id":9,"path":"/films/adults"}]}""")
            };
        };
        var body = $$"""{"mediaType":"{{(what == "tv" ? "tv" : "movie")}}","mediaId":7,{{(what.StartsWith("no ", StringComparison.Ordinal) ? "" : "\"serverId\":3,")}}"rootFolder":"{{chosen}}"}""";

        var result = what == "tv" ? await f.Controller.RequestTvSeasons(7, Body(body)) : await f.Controller.JellyseerrRequest(Body(body));

        var sent = f.Calls.Where(c => c.Method == "POST").ToArray();
        if (path != null)
        {
            Assert.IsType<ContentResult>(result);
            Assert.Equal(body.Replace($"\"{chosen}\"", $"\"{path}\""), Assert.Single(sent).Body);
            return;
        }

        Assert.Empty(sent);
        var refused = Assert.IsType<ObjectResult>(result);
        Assert.Equal(refusal == "unreachable" ? 502 : 409, refused.StatusCode);
        var said = JsonSerializer.SerializeToElement(refused.Value, Jellyfin.Extensions.Json.JsonDefaults.Options);
        Assert.Equal([refusal, "not_sent"], new[] { "code", "requestOutcome" }.Select(key => said.GetProperty(key).GetString()));
    }

    [Fact]
    public async Task AConnectThatRanOutOfTimeSentNothingSoTheWriteMovesToTheNextSeerrUrl()
    {
        // What the production handler throws when SeerrHttpHelper.ConnectAsync runs out of time.
        using var handler = new SocketsHttpHandler { ConnectCallback = (context, ct) => SeerrHttpHelper.ConnectAsync(context.DnsEndPoint, TimeSpan.Zero, ct) };
        using var client = new HttpClient(handler);
        var ranOut = await Assert.ThrowsAsync<HttpRequestException>(() => client.PostAsync("http://127.0.0.1:9/api/v1/request", new StringContent("{}")));
        Assert.True(SeerrRequestOutcomes.IsProvablyUnsent(ranOut), ranOut.ToString());

        using var f = new ApiSeerrTests.SeerrFixture();
        f.Plugin.Plugin.Configuration.JellyseerrUrls = TwoUrls;
        f.Reply = request => request.RequestUri!.Host == "private-seerr.invalid" ? throw ranOut : IntegrationTransport.Response("{\"id\":99}");

        var result = await f.Controller.JellyseerrRequest(Body("{\"mediaType\":\"movie\",\"mediaId\":7}"));

        Assert.Equal("{\"id\":99}", Assert.IsType<ContentResult>(result).Content);
        Assert.Equal(2, f.Calls.Count(c => c.Method == "POST"));
    }
}
