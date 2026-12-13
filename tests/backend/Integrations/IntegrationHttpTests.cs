using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Helpers.Jellyseerr;
using Jellyfin.Plugin.JellyfinEnhanced.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Model;

namespace JE.Tests;

public class IntegrationSeerrTests
{
    [Fact]
    public async Task RequestCarriesIdentityAndJsonWithoutPuttingSecretsInUrl()
    {
        using var request = SeerrHttpHelper.BuildRequest(HttpMethod.Post, "http://127.0.0.1/api/v1/request", "secret", "27", "{\"mediaId\":12}");
        Assert.Equal("secret", Assert.Single(request.Headers.GetValues("X-Api-Key")));
        Assert.Equal("27", Assert.Single(request.Headers.GetValues("X-Api-User")));
        Assert.Equal("application/json", request.Content!.Headers.ContentType!.MediaType);
        Assert.Equal("{\"mediaId\":12}", await request.Content.ReadAsStringAsync());
        Assert.DoesNotContain("secret", request.RequestUri!.ToString());
        Assert.NotEmpty(request.Headers.UserAgent);
    }

    [Theory]
    [InlineData(200, "application/json", null)]
    [InlineData(200, "application/problem+json", null)]
    [InlineData(200, "text/html", SeerrErrorCode.HtmlResponse)]
    [InlineData(401, "application/json", SeerrErrorCode.Unauthorized)]
    [InlineData(403, "application/json", SeerrErrorCode.Forbidden)]
    [InlineData(429, "application/json", SeerrErrorCode.UpstreamError)]
    [InlineData(500, "application/json", SeerrErrorCode.UpstreamError)]
    [InlineData(520, "text/html", SeerrErrorCode.Cloudflare5xx)]
    [InlineData(530, "application/json", SeerrErrorCode.Cloudflare5xx)]
    public async Task ResponseClassificationAndPublicErrorsDoNotDiscloseUpstream(int status, string type, SeerrErrorCode? expected)
    {
        using var response = IntegrationTransport.Response("{}", status, type);
        response.Headers.Add("cf-ray", "private-ray");
        var (json, error) = await SeerrHttpHelper.ReadResponseAsync(response, "https://private.internal:5055");
        if (expected == null) { Assert.Equal("{}", json); Assert.Null(error); return; }
        Assert.Null(json);
        Assert.Equal(expected, error!.Code);
        Assert.Equal(status, error.HttpStatus);
        Assert.Equal("private-ray", error.CfRay);
        var publicJson = JsonSerializer.Serialize(error.ToResponseShape());
        Assert.DoesNotContain("private.internal", publicJson);
        Assert.DoesNotContain("private-ray", publicJson);
        Assert.Contains("private.internal", JsonSerializer.Serialize(error.ToAdminResponseShape()));
    }

    [Theory]
    [InlineData(403, "{\"message\":\"Movie Quota exceeded.\"}", SeerrErrorCode.Forbidden, "Movie Quota exceeded.")]
    [InlineData(403, "{\"message\":\"You do not have permission to make 4K movie requests.\"}", SeerrErrorCode.Forbidden, "You do not have permission to make 4K movie requests.")]
    [InlineData(409, "{\"message\":\"Request for this media already exists.\"}", SeerrErrorCode.UpstreamError, "Request for this media already exists.")]
    [InlineData(404, "{\"status\":404}", SeerrErrorCode.UpstreamError, "Seerr returned an error. Please try again in a moment.")]
    [InlineData(403, "{\"message\":42}", SeerrErrorCode.Forbidden, "Seerr declined the request. Ask your administrator to check your account permissions.")]
    public async Task SeerrExplanationOfARefusedRequestReachesTheCaller(int status, string body, SeerrErrorCode code, string expectedMessage)
    {
        using var response = IntegrationTransport.Response(body, status, "application/json");
        var (_, error) = await SeerrHttpHelper.ReadResponseAsync(response, "https://private.internal:5055");
        Assert.Equal(code, error!.Code);
        var publicJson = JsonSerializer.Serialize(error.ToResponseShape());
        Assert.Contains(JsonSerializer.Serialize(expectedMessage).Trim('"'), publicJson);
        Assert.DoesNotContain("private.internal", publicJson);
    }

    [Fact]
    public async Task AnUnauthorizedAnswerNeverForwardsSeerrText()
    {
        using var response = IntegrationTransport.Response("{\"message\":\"bad key abc123\"}", 401, "application/json");
        var (_, error) = await SeerrHttpHelper.ReadResponseAsync(response, "https://private.internal:5055");
        Assert.DoesNotContain("abc123", JsonSerializer.Serialize(error!.ToResponseShape()));
    }

    [Fact]
    public void SeerrMessageIsCappedAndIgnoredWhenNotAString()
    {
        Assert.Equal(200, SeerrHttpHelper.ExtractSeerrMessage("{\"message\":\"" + new string('x', 500) + "\"}")!.Length);
        Assert.Null(SeerrHttpHelper.ExtractSeerrMessage("[\"message\"]"));
        Assert.Null(SeerrHttpHelper.ExtractSeerrMessage("{\"message\":\"  \"}"));
        Assert.Null(SeerrHttpHelper.ExtractSeerrMessage("not json"));
        Assert.Null(SeerrHttpHelper.ExtractSeerrMessage(null));
    }

    [Fact]
    public async Task RedirectIsRejectedBeforeLoginPageParsing()
    {
        using var response = IntegrationTransport.Response("<html>login</html>", 302, "text/html");
        response.Headers.Location = new Uri("https://login.invalid");
        var result = await SeerrHttpHelper.ReadResponseAsync(response, "http://127.0.0.1");
        Assert.Equal(SeerrErrorCode.UpstreamRedirect, result.Error!.Code);
        Assert.Null(result.Json);
    }

    [Theory]
    [InlineData("{")]
    [InlineData("<html>login</html>")]
    [InlineData("[]")]
    public void InvalidProviderPayloadProducesSafeParseError(string json)
    {
        var result = SeerrHttpHelper.TryDeserialize<Dictionary<string, int>>(json, "https://private.internal");
        Assert.Null(result.Result);
        Assert.Equal(SeerrErrorCode.ParseError, result.Error!.Code);
        Assert.DoesNotContain("private.internal", JsonSerializer.Serialize(result.Error.ToResponseShape()));
    }
}

public class SeerrConnectTests
{
    private static System.Net.IPEndPoint Loopback(int port = 9) => new(System.Net.IPAddress.Loopback, port);

    [Fact]
    public async Task RunningOutOfTimeWhileConnectingIsAConnectionErrorNotACancellation()
    {
        var ex = await Assert.ThrowsAsync<HttpRequestException>(async () =>
            await SeerrHttpHelper.ConnectAsync(Loopback(), TimeSpan.Zero, CancellationToken.None));
        Assert.Equal(HttpRequestError.ConnectionError, ex.HttpRequestError);
    }

    [Fact]
    public async Task ThroughTheRealHandlerARanOutConnectIsAnHttpRequestExceptionThatWritesMayFailOverOn()
    {
        using var handler = new SocketsHttpHandler { ConnectCallback = (context, ct) => SeerrHttpHelper.ConnectAsync(context.DnsEndPoint, TimeSpan.Zero, ct) };
        using var client = new HttpClient(handler);
        var ex = await Assert.ThrowsAsync<HttpRequestException>(() => client.PostAsync("http://127.0.0.1:9/api/v1/request", new StringContent("{}")));
        Assert.Equal(HttpRequestError.ConnectionError, ex.HttpRequestError);
    }

    [Fact]
    public async Task ARefusedConnectionIsAConnectionError()
    {
        var closed = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, 0);
        closed.Start();
        var port = ((System.Net.IPEndPoint)closed.LocalEndpoint).Port;
        closed.Stop();
        var ex = await Assert.ThrowsAsync<HttpRequestException>(async () =>
            await SeerrHttpHelper.ConnectAsync(Loopback(port), TimeSpan.FromSeconds(5), CancellationToken.None));
        Assert.Equal(HttpRequestError.ConnectionError, ex.HttpRequestError);
    }

    [Fact]
    public async Task ACancelledCallerStaysACancellationAndAReachableHostConnects()
    {
        var listener = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, 0);
        listener.Start();
        try
        {
            var port = ((System.Net.IPEndPoint)listener.LocalEndpoint).Port;
            using var cancelled = new CancellationTokenSource();
            cancelled.Cancel();
            await Assert.ThrowsAnyAsync<OperationCanceledException>(async () =>
                await SeerrHttpHelper.ConnectAsync(Loopback(port), TimeSpan.FromSeconds(5), cancelled.Token));
            await using var stream = await SeerrHttpHelper.ConnectAsync(Loopback(port), TimeSpan.FromSeconds(5), CancellationToken.None);
            Assert.NotNull(stream);
        }
        finally { listener.Stop(); }
    }
}

public class IntegrationArrTests
{
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ResolvesKnownTagsAndSkipsMissingProviderIdsAndUnknownTags(bool sonarr)
    {
        using var env = new IntegrationEnvironment();
        var paths = new List<string>();
        using var transport = new IntegrationTransport((request, _) =>
        {
            Assert.Equal("test-key", Assert.Single(request.Headers.GetValues("X-Api-Key")));
            paths.Add(request.RequestUri!.AbsolutePath);
            var body = paths.Count == 1 ? "[{\"id\":1,\"label\":\"family\"},{\"id\":2,\"label\":\"日本語\"}]" :
                "[{\"imdbId\":\"tt1\",\"tmdbId\":1,\"tags\":[1,2,999]},{\"tmdbId\":0,\"tags\":[1]},{\"imdbId\":\"tt3\",\"tmdbId\":3,\"tags\":[999]}]";
            return Task.FromResult(IntegrationTransport.Response(body));
        });
        if (sonarr)
        {
            var result = await new SonarrService(transport, env.Logger).GetSeriesTagsByTvdbId("http://127.0.0.1/base/", "test-key");
            Assert.NotNull(result);
            Assert.Equal(new[] { "family", "日本語" }, Assert.Single(result).Value);
            Assert.True(result.ContainsKey("tt1"));
        }
        else
        {
            var result = await new RadarrService(transport, env.Logger).GetMovieTagsByTmdbId("http://127.0.0.1/base/", "test-key");
            Assert.NotNull(result);
            Assert.Equal(new[] { "family", "日本語" }, Assert.Single(result).Value);
            Assert.True(result.ContainsKey(1));
        }
        Assert.Equal(new[] { "/base/api/v3/tag", "/base/api/v3/" + (sonarr ? "series" : "movie") }, paths);
    }

    [Theory]
    [InlineData("http://169.254.169.254/latest")]
    [InlineData("http://169.254.1.2/")]
    [InlineData("http://100.100.100.200")]
    [InlineData("file:///etc/passwd")]
    [InlineData("file://server/share")]
    [InlineData("ftp://127.0.0.1/")]
    [InlineData("gopher://127.0.0.1/")]
    [InlineData("")]
    public async Task RejectedDestinationsNeverReachTransport(string url)
    {
        using var env = new IntegrationEnvironment();
        using var transport = new IntegrationTransport((_, _) => throw new InvalidOperationException("No requests allowed"));
        // A refused URL is "could not read" (null), never "no tags".
        Assert.Null(await new RadarrService(transport, env.Logger).GetMovieTagsByTmdbId(url, "key"));
        Assert.Null(await new SonarrService(transport, env.Logger).GetSeriesTagsByTvdbId(url, "key"));
        Assert.Equal(0, transport.Calls);
    }

    [Theory]
    [InlineData("status")]
    [InlineData("json")]
    [InlineData("network")]
    [InlineData("timeout")]
    [InlineData("null")]
    public async Task ProviderFailuresDoNotEscapeOrStartSecondRequest(string failure)
    {
        using var env = new IntegrationEnvironment();
        using var transport = new IntegrationTransport((_, _) => failure switch
        {
            "network" => throw new HttpRequestException("offline"),
            "timeout" => throw new TaskCanceledException("timeout"),
            // A valid empty list, so only the status check can stop the second request.
            "status" => Task.FromResult(IntegrationTransport.Response("[]", 503)),
            "null" => Task.FromResult(IntegrationTransport.Response("null")),
            _ => Task.FromResult(IntegrationTransport.Response("{"))
        });
        // Each failure is "could not read" (null), so the tag sync keeps the service's tags.
        Assert.Null(await new RadarrService(transport, env.Logger).GetMovieTagsByTmdbId("http://127.0.0.1", "key"));
        Assert.Null(await new SonarrService(transport, env.Logger).GetSeriesTagsByTvdbId("http://127.0.0.1", "key"));
        Assert.Equal(2, transport.Calls);
    }

    [Fact]
    public async Task ScheduledTaskCancellationIsPropagated()
    {
        using var env = new IntegrationEnvironment();
        using var cts = new CancellationTokenSource();
        using var transport = new IntegrationTransport((_, _) => { cts.Cancel(); throw new OperationCanceledException(cts.Token); });
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => new RadarrService(transport, env.Logger).GetMovieTagsByTmdbId("http://127.0.0.1", "key", cts.Token));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => new SonarrService(transport, env.Logger).GetSeriesTagsByTvdbId("http://127.0.0.1", "key", cts.Token));
    }
}
