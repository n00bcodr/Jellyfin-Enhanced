using System.Collections.Concurrent;
using System.Net;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Admin;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Http;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Microsoft.AspNetCore.Mvc;

namespace JE.Tests.Integrations;

// A service that says nothing holds one request up, once, and nobody after that (SilentServiceHandler). Counted: what is sent.
[Collection("Plugin singleton")]
public sealed class SilentServiceTests : IDisposable
{
    private const string Queue = "http://sonarr.invalid/base/api/v3/queue", Movies = "http://radarr.invalid/api/v3/queue", Root = "http://sonarr.invalid/base/api/";

    private readonly VirtualClock _clock = new(DateTimeOffset.UnixEpoch);
    private readonly Service _service = new();
    private readonly HttpClient _client;

    public SilentServiceTests()
    {
        SilentServiceHandler.Forget();
        SilentServiceHandler.Clock = _clock;
        _client = new HttpClient(new SilentServiceHandler { InnerHandler = _service }) { Timeout = Timeout.InfiniteTimeSpan };
    }

    public void Dispose()
    {
        SilentServiceHandler.Clock = TimeProvider.System;
        SilentServiceHandler.Forget();
        _client.Dispose();
    }

    /// <summary>What stands behind the addresses: an answer, or silence until the request is given up.</summary>
    private sealed class Service : HttpMessageHandler
    {
        public Func<string, HttpStatusCode?> Says { get; set; } = _ => HttpStatusCode.OK;
        // What Sonarr says of itself, and what Seerr always has in its status and in its list of accounts.
        public string Body { get; set; } = "{\"appName\":\"Sonarr\",\"version\":\"4.0.0\",\"results\":[]}";
        public ConcurrentQueue<string> Asked { get; } = new();
        public ConcurrentQueue<string> Keys { get; } = new();
        public TaskCompletionSource Speaks { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Asked.Enqueue(request.RequestUri!.AbsoluteUri);
            if (request.Headers.TryGetValues("X-Api-Key", out var key) || request.Headers.TryGetValues("apikey", out key)) Keys.Enqueue($"{request.RequestUri.AbsoluteUri} {string.Join(',', key)}");
            if (Says(request.RequestUri.AbsoluteUri) is not { } status)
            {
                await Speaks.Task.WaitAsync(ct);
                status = HttpStatusCode.OK;
            }

            return status == 0 ? throw new HttpRequestException(HttpRequestError.ConnectionError, "refused") : IntegrationTransport.Response(Body, (int)status);
        }

        public int Times(string address) => Asked.Count(asked => asked == address);
    }

    private static async Task<HttpRequestException> GaveUp(Task request)
    {
        var failure = await Assert.ThrowsAsync<HttpRequestException>(() => request.WaitAsync(Until.Hang));
        Assert.True(SeerrRequestOutcomes.IsProvablyUnsent(failure), "a write to it can go to the next address");
        return failure;
    }

    /// <summary>The first request finds out: nothing for a while, and the root of its API says nothing either.</summary>
    private async Task GoesSilent()
    {
        _service.Says = address => address.StartsWith(Root, StringComparison.Ordinal) ? null : HttpStatusCode.OK;
        var first = _client.GetAsync(Queue);
        await _clock.Waiting();
        _clock.Advance(SilentServiceHandler.Patience);
        await Until.True(() => _service.Times(Root) == 1, "its root is asked");
        await _clock.Waiting();
        _clock.Advance(SilentServiceHandler.ProbeTimeout);
        await GaveUp(first);
    }

    [Fact]
    public async Task OnlyTheFirstRequestWaitsAndOnlyForThatService()
    {
        await GoesSilent();

        for (var i = 0; i < 5; i++) await GaveUp(_client.GetAsync(Queue));
        Assert.Equal(1, _service.Times(Queue));
        Assert.Equal(1, _service.Times(Root));

        Assert.Equal(HttpStatusCode.OK, (await _client.GetAsync(Movies)).StatusCode);
    }

    [Fact]
    public async Task ItIsAskedWhereItsRequestsGoSoAProxyThatKnowsNothingElseDoesNotMatter()
    {
        _service.Says = address => address is Queue ? null : address.Contains("/api/", StringComparison.Ordinal) ? HttpStatusCode.NotFound : null;
        var slow = _client.GetAsync(Queue);
        await _clock.Waiting();
        _clock.Advance(SilentServiceHandler.Patience);
        await Until.True(() => _service.Times(Root) == 1, "its root is asked");
        _service.Speaks.SetResult();
        Assert.Equal(HttpStatusCode.OK, (await slow.WaitAsync(Until.Hang)).StatusCode);
        Assert.Equal([Queue, Root], _service.Asked);
    }

    [Fact]
    public async Task AServiceThatIsBackIsUsedByTheNextRequest()
    {
        await GoesSilent();
        _service.Says = _ => HttpStatusCode.OK;
        _clock.Advance(SilentServiceHandler.Between);

        Assert.Equal(HttpStatusCode.OK, (await _client.GetAsync(Queue).WaitAsync(Until.Hang)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await _client.GetAsync(Queue).WaitAsync(Until.Hang)).StatusCode);
        Assert.Equal(2, _service.Times(Root));
    }

    [Fact]
    public async Task WhileItIsLookedAtAgainARequestWaitsAMomentAndNotForItsWholeTime()
    {
        await GoesSilent();
        _clock.Advance(SilentServiceHandler.Between);
        var next = _client.GetAsync(Queue);
        await Until.True(() => _service.Times(Root) == 2, "its root is asked again");
        await _clock.Waiting(2);
        _clock.Advance(SilentServiceHandler.Grace);
        await GaveUp(next);
        Assert.Equal(1, _service.Times(Queue));
    }

    [Fact]
    public async Task ASlowAnswerIsWaitedForAsLongAsTheServiceIsThere()
    {
        _service.Says = address => address == Queue ? null : HttpStatusCode.Unauthorized;
        var slow = _client.GetAsync(Queue);
        await _clock.Waiting();
        _clock.Advance(SilentServiceHandler.Patience);
        await Until.True(() => _service.Times(Root) == 1, "its root is asked");
        _clock.Advance(TimeSpan.FromMinutes(1));
        Assert.False(slow.IsCompleted);
        _service.Speaks.SetResult();
        Assert.Equal(HttpStatusCode.OK, (await slow.WaitAsync(Until.Hang)).StatusCode);
        Assert.Equal(1, _service.Times(Root));
    }

    [Fact]
    public async Task AWriteOnItsWayIsNeverGivenUp()
    {
        _service.Says = _ => null;
        var write = _client.PostAsync(Queue, new StringContent("{}"));
        await _clock.Waiting();
        _clock.Advance(SilentServiceHandler.Patience);
        await Until.True(() => _service.Times(Root) == 1, "its root is asked");
        await _clock.Waiting();
        _clock.Advance(SilentServiceHandler.ProbeTimeout);
        await Until.True(() => _clock.Due.Length == 0, "its root is given up");
        Assert.False(write.IsCompleted);
        _service.Speaks.SetResult();
        Assert.Equal(HttpStatusCode.OK, (await write.WaitAsync(Until.Hang)).StatusCode);
    }

    [Fact]
    public async Task WhatChangesSomethingHasAServiceThatIsAwayAskedForAllTheTimeThatMayTake()
    {
        await GoesSilent();
        var write = _client.PostAsync(Queue, new StringContent("{}"));
        await Until.True(() => _service.Times(Root) == 2, "its root is asked at once, however short ago that was");
        await _clock.Waiting();
        _clock.Advance(SilentServiceHandler.ProbeTimeout - TimeSpan.FromMilliseconds(1));
        Assert.False(write.IsCompleted);
        _service.Speaks.SetResult();
        Assert.Equal(HttpStatusCode.OK, (await write.WaitAsync(Until.Hang)).StatusCode);
    }

    [Fact]
    public async Task AWriteThatComesInTheMiddleOfALookHasOneOfItsOwnAfterIt()
    {
        await GoesSilent();
        _clock.Advance(SilentServiceHandler.Between);
        var read = _client.GetAsync(Queue);
        await Until.True(() => _service.Times(Root) == 2, "its root is asked for the read");
        await _clock.Waiting();
        var left = TimeSpan.FromSeconds(1);
        _clock.Advance(SilentServiceHandler.ProbeTimeout - left);
        await GaveUp(read);
        var write = _client.PostAsync(Queue, new StringContent("{}"));
        _clock.Advance(left);
        await Until.True(() => _service.Times(Root) == 3, "its root is asked for the write");
        await _clock.Waiting();
        _clock.Advance(SilentServiceHandler.ProbeTimeout - TimeSpan.FromMilliseconds(1));
        Assert.False(write.IsCompleted);
        _service.Speaks.SetResult();
        Assert.Equal(HttpStatusCode.OK, (await write.WaitAsync(Until.Hang)).StatusCode);
    }

    [Fact]
    public async Task AnAnswerToAnotherRequestMeanwhileSaysThatItIsThere()
    {
        _service.Says = address => address is Queue || address.StartsWith(Root, StringComparison.Ordinal) && !address.EndsWith("/status", StringComparison.Ordinal) ? null : HttpStatusCode.OK;
        var slow = _client.GetAsync(Queue);
        await _clock.Waiting();
        _clock.Advance(SilentServiceHandler.Patience);
        await Until.True(() => _service.Times(Root) == 1, "its root is asked");
        await _clock.Waiting();
        Assert.Equal(HttpStatusCode.OK, (await _client.GetAsync(Root + "v3/status")).StatusCode);
        _clock.Advance(SilentServiceHandler.ProbeTimeout);
        await Until.True(() => _clock.Due.Length == 0, "its root is given up");
        Assert.Equal(HttpStatusCode.OK, (await _client.GetAsync(Root + "v3/status").WaitAsync(Until.Hang)).StatusCode);
        Assert.False(slow.IsCompleted);
        _service.Speaks.SetResult();
        Assert.Equal(HttpStatusCode.OK, (await slow.WaitAsync(Until.Hang)).StatusCode);
    }

    [Theory]
    [InlineData("X-Api-Key")]
    [InlineData("apikey")] // Shoko's
    public async Task TheLookSaysWhoAsksSoNoServiceTakesItForAnIntruder(string header)
    {
        _client.DefaultRequestHeaders.Add(header, "test-secret");
        await GoesSilent();
        Assert.Equal([$"{Queue} test-secret", $"{Root} test-secret"], _service.Keys);
    }

    [Fact]
    public async Task TheVersionBesideAnApiIsAskedOfTheSameService()
    {
        await GoesSilent();
        await GaveUp(_client.GetAsync("http://sonarr.invalid/base/openapi.json"));
        Assert.Equal(1, _service.Times(Root));
    }

    [Fact]
    public async Task AfterARefusedConnectionTheNextRequestLooksFirst()
    {
        _service.Says = _ => 0;
        await Assert.ThrowsAsync<HttpRequestException>(() => _client.GetAsync(Queue));
        await GaveUp(_client.GetAsync(Queue));
        Assert.Equal([Queue, Root], _service.Asked);

        _service.Says = _ => HttpStatusCode.OK;
        SilentServiceHandler.Forget();
        Assert.Equal(HttpStatusCode.OK, (await _client.GetAsync(Queue)).StatusCode);
    }

    // Who presses Test has often just started the service again. The answer has to be the service's own, however short ago nobody
    // was there and however long it takes to say something at first.
    [Theory]
    [InlineData("arr/validate/sonarr")]
    [InlineData("arr/identify-url")]
    [InlineData("jellyseerr/validate")]
    [InlineData("jellyseerr/status")]
    public async Task ACheckIsAlwaysSentAndHasAllItsTime(string route)
    {
        const string address = "http://service.invalid", read = address + "/api/v1/requests";
        using var plugin = new ApiPluginFixture();
        SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        (plugin.Plugin.Configuration.JellyseerrEnabled, plugin.Plugin.Configuration.JellyseerrUrls, plugin.Plugin.Configuration.JellyseerrApiKey) = (true, address, "test-secret");
        using var sender = new HttpMessageInvoker(new SilentServiceHandler { InnerHandler = _service });
        using var clients = new IntegrationTransport(sender.SendAsync);
        T Controller<T>() where T : ControllerBase
        {
            var controller = (T)ApiAssetTests.Controller(typeof(T), plugin.Core, clients);
            controller.HttpContext.User = Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.NewGuid(), admin: true);
            return controller;
        }

        _service.Says = _ => 0;
        await Assert.ThrowsAsync<HttpRequestException>(() => _client.GetAsync(read));
        await GaveUp(_client.GetAsync(read));

        _service.Says = _ => null;
        var sent = _service.Asked.Count;
        var check = route switch
        {
            "arr/validate/sonarr" => Controller<JeAdminController>().ValidateSonarr(address, "test-secret"),
            "arr/identify-url" => Controller<JeDetailsProvidersController>().IdentifyUrl(address),
            "jellyseerr/validate" => Controller<JeSeerrController>().ValidateJellyseerr(address, "test-secret"),
            _ => Controller<JeSeerrController>().GetJellyseerrStatus(),
        };
        await Until.True(() => _service.Asked.Count > sent, "the check is sent");
        _clock.Advance(SilentServiceHandler.Between);
        Assert.False(check.IsCompleted);
        _service.Speaks.SetResult();
        var answer = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await check.WaitAsync(Until.Hang)).Value);
        Assert.Equal(JsonValueKind.True, answer.EnumerateObject().First().Value.ValueKind);
        if (answer.TryGetProperty("service", out var named)) Assert.Equal("Sonarr", named.GetString());

        // What it found out holds for everybody.
        var looked = _service.Times(address + "/api/");
        Assert.Equal(HttpStatusCode.OK, (await _client.GetAsync(read)).StatusCode);
        Assert.Equal(looked, _service.Times(address + "/api/"));
    }

    // JE asks Seerr which database it has before it changes something there. That question is waited for as the change is: nobody is
    // told that Seerr cannot be reached because it said nothing a moment ago, or takes long to say something now.
    [Theory]
    [InlineData("request", true)]
    [InlineData("report", true)]
    [InlineData("approve", true)]
    [InlineData("request", false)]
    [InlineData("approve", false)]
    public async Task WhatIsAskedBeforeAChangeIsWaitedForAsLongAsTheChange(string change, bool wasSilent)
    {
        const string address = "http://seerr.invalid", root = address + "/api/";
        var user = Guid.NewGuid();
        // One answer for all of it: the account, which was the first one made, a film and a request.
        _service.Body = "{\"id\":5,\"status\":2,\"results\":[{\"id\":1,\"createdAt\":\"2026-01-01T08:00:00.000Z\",\"permissions\":2,\"jellyfinUserId\":\"" + user.ToString("N") + "\"}]}";
        using var plugin = new ApiPluginFixture();
        SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        SeerrDatabases.Clock = _clock;
        try
        {
            (plugin.Plugin.Configuration.JellyseerrEnabled, plugin.Plugin.Configuration.JellyseerrUrls, plugin.Plugin.Configuration.JellyseerrApiKey) = (true, address, "test-secret");
            using var sender = new HttpMessageInvoker(new SilentServiceHandler { InnerHandler = _service });
            using var clients = new IntegrationTransport(sender.SendAsync) { SeerrDatabase = null };
            T Controller<T>() where T : ControllerBase
            {
                var controller = (T)ApiAssetTests.Controller(typeof(T), plugin.Core, clients);
                controller.HttpContext.User = Features.SpoilerGuard.PrivacyPolicyTests.Principal(user, admin: true);
                controller.HttpContext.Request.Path = "/JellyfinEnhanced/arr/requests/5/approve";
                return controller;
            }

            Assert.IsType<ContentResult>(await Controller<JeSeerrController>().GetMovie(603));
            _clock.Advance(SeerrDatabases.GoodForWrite);
            _service.Says = _ => null;
            async Task Silence()
            {
                await _clock.Waiting();
                _clock.Advance(SilentServiceHandler.Patience);
                await Until.True(() => _service.Times(root) == 1, "its root is asked");
                await _clock.Waiting();
                _clock.Advance(SilentServiceHandler.ProbeTimeout);
            }

            if (wasSilent)
            {
                var read = _client.GetAsync(address + "/api/v1/requests");
                await Silence();
                await GaveUp(read);
            }

            var pressed = change switch
            {
                "request" => Controller<JeSeerrController>().JellyseerrRequest(JsonSerializer.SerializeToElement(new { mediaType = "movie", mediaId = 604 })),
                "report" => Controller<JeSeerrController>().ReportJellyseerrIssue(JsonSerializer.SerializeToElement(new { issueType = 1, message = "No sound", mediaId = 7 })),
                _ => Controller<JeDownloadsController>().ActOnRequest(5),
            };
            if (wasSilent)
            {
                await Until.True(() => _service.Times(root) == 2 || pressed.IsCompleted, "its root is asked at once, however short ago that was");
                if (!pressed.IsCompleted) await _clock.Waiting();
                _clock.Advance(SilentServiceHandler.ProbeTimeout - TimeSpan.FromMilliseconds(1));
            }
            else
            {
                await Silence();
                await Until.True(() => _clock.Due.Length == 0, "its root is given up");
                await GaveUp(_client.GetAsync(address + "/api/v1/requests"));
            }

            _service.Speaks.SetResult();
            var answer = await pressed.WaitAsync(Until.Hang);
            Assert.True(answer is ContentResult or OkObjectResult, "refused: " + JsonSerializer.Serialize((answer as ObjectResult)?.Value));
            Assert.Contains(_service.Asked, asked => asked == address + (change switch { "request" => "/api/v1/request", "report" => "/api/v1/issue", _ => "/api/v1/request/5/approve" }));
        }
        finally
        {
            SeerrDatabases.Clock = TimeProvider.System;
            SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        }
    }

    [Fact]
    public async Task AnAddressThatIsNoServiceIsLeftAlone()
    {
        const string picture = "http://cdn.invalid/logo.png";
        _service.Says = _ => 0;
        for (var i = 0; i < 2; i++) await Assert.ThrowsAsync<HttpRequestException>(() => _client.GetAsync(picture));
        Assert.Equal([picture, picture], _service.Asked);
    }
}
