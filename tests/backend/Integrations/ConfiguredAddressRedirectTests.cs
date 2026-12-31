using System.Collections.Concurrent;
using System.Net;
using System.Text;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Admin;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using MediaBrowser.Controller;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using Moq;

namespace JE.Tests;

/// <summary>
/// A Sonarr, Radarr or LibreTranslate address the administrator entered, or a proxy in front of it, answers with a
/// redirect. The key and the text go on only within the host that was entered. The plugin's own HTTP client
/// registrations are used against real loopback servers, because the handler is what follows a redirect.
/// </summary>
public class ConfiguredAddressRedirectTests
{
    private const string OtherHost = "127.0.0.2";

    private static readonly IHttpClientFactory Clients = PluginClients();

    private static IHttpClientFactory PluginClients()
    {
        var services = new ServiceCollection();
        new PluginServiceRegistrator().RegisterServices(services, Mock.Of<IServerApplicationHost>());
        return services.BuildServiceProvider().GetRequiredService<IHttpClientFactory>();
    }

    private sealed record Seen(string Method, string PathAndQuery, string? ApiKey, string Body);

    /// <summary>Answers every request with <paramref name="answer"/>'s status, Location and body, and records it.</summary>
    private sealed class Server : IDisposable
    {
        private readonly HttpListener _listener;
        public string Url { get; }
        public ConcurrentQueue<Seen> Requests { get; } = new();

        public Server(Func<HttpListenerRequest, (int Status, string? Location, string Body)> answer, string address = "127.0.0.1")
        {
            (_listener, Url) = Loopback.Listen(address);
            _ = Task.Run(async () =>
            {
                while (_listener.IsListening)
                {
                    HttpListenerContext context;
                    try { context = await _listener.GetContextAsync(); }
                    catch (Exception e) when (e is HttpListenerException or InvalidOperationException) { return; }
                    using var reader = new StreamReader(context.Request.InputStream);
                    Requests.Enqueue(new(context.Request.HttpMethod, context.Request.Url!.PathAndQuery, context.Request.Headers["X-Api-Key"], await reader.ReadToEndAsync()));
                    var (status, location, body) = answer(context.Request);
                    context.Response.StatusCode = status;
                    if (location != null) context.Response.RedirectLocation = location;
                    context.Response.ContentType = "application/json";
                    context.Response.Close(Encoding.UTF8.GetBytes(body), false);
                }
            });
        }

        public void Dispose() => _listener.Close();
    }

    private static string ArrBody(HttpListenerRequest request) => request.Url!.AbsolutePath.EndsWith("/tag", StringComparison.Ordinal)
        ? "[{\"id\":1,\"label\":\"family\"}]"
        : "[{\"imdbId\":\"tt1\",\"tmdbId\":1,\"titleSlug\":\"one\",\"tags\":[1]}]";

    // Whether the lookup of one title or its tags gave an answer.
    private static async Task<(bool Found, string? Error)> Read(string reader, string url)
    {
        using var env = new IntegrationEnvironment();
        switch (reader)
        {
            case "sonarr tags":
                return (await new SonarrService(Clients, env.Logger).GetSeriesTagsByImdbId(url, "secret") is { Count: > 0 }, null);
            case "radarr tags":
                return (await new RadarrService(Clients, env.Logger).GetMovieTagsByTmdbId(url, "secret") is { Count: > 0 }, null);
            default:
                var outcome = await new ArrInstanceClient(Clients, env.Logger).FetchSeriesInfoFromInstance(new ArrInstance { Name = "Main", Url = url, ApiKey = "secret" }, 1, default);
                return (outcome.Match != null, outcome.Error);
        }
    }

    [Theory]
    [InlineData("sonarr tags", 302)]
    [InlineData("radarr tags", 302)]
    [InlineData("instance", 302)]
    [InlineData("instance", 307)]
    public async Task ARedirectToAnotherHostIsReportedAndNeverGetsTheApiKey(string reader, int status)
    {
        using var other = new Server(r => (200, null, ArrBody(r)), OtherHost);
        using var arr = new Server(r => (status, other.Url + r.Url!.PathAndQuery, ""));
        var (found, error) = await Read(reader, arr.Url);
        Assert.Empty(other.Requests);
        Assert.False(found);
        if (reader == "instance") Assert.Equal(ConfiguredAddressHttp.RedirectedElsewhere, error);
        Assert.Equal("secret", Assert.Single(arr.Requests).ApiKey);
    }

    // http to https behind the same name, or a base path a proxy adds: these setups worked and still do.
    [Theory]
    [InlineData("sonarr tags")]
    [InlineData("radarr tags")]
    [InlineData("instance")]
    public async Task ARedirectWithinTheHostIsFollowedWithTheApiKey(string reader)
    {
        using var moved = new Server(r => r.Url!.AbsolutePath.StartsWith("/base/", StringComparison.Ordinal) ? (200, null, ArrBody(r)) : (301, "/base" + r.Url.PathAndQuery, ""));
        using var arr = new Server(r => (302, moved.Url + r.Url!.PathAndQuery, ""));
        Assert.Equal((true, null), await Read(reader, arr.Url));
        Assert.All(moved.Requests, request => Assert.Equal("secret", request.ApiKey));
        Assert.All(moved.Requests.Where((_, i) => i % 2 == 1), request => Assert.StartsWith("/base/api/v3/", request.PathAndQuery));
    }

    [Fact]
    public async Task ARedirectLoopEnds()
    {
        using var arr = new Server(r => (302, r.Url!.PathAndQuery, ""));
        Assert.False((await Read("instance", arr.Url)).Found);
        Assert.InRange(arr.Requests.Count, 2, 10);
    }

    // The settings page's test button must say what the instance's real requests will meet.
    [Theory]
    [InlineData("127.0.0.1", 200, true)]
    [InlineData(OtherHost, 502, false)]
    public async Task TheConnectionTestFollowsTheSameRedirectsAsTheRequests(string redirectsTo, int expected, bool ok)
    {
        using var core = new CoreFixture();
        using var target = new Server(_ => (200, null, "{}"), redirectsTo);
        using var arr = new Server(r => (301, target.Url + r.Url!.PathAndQuery, ""));
        var controller = (JeAdminController)ApiAssetTests.Controller(typeof(JeAdminController), core, Clients);
        controller.HttpContext.User = Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.NewGuid(), admin: true);

        var result = Assert.IsAssignableFrom<ObjectResult>(await controller.ValidateSonarr(arr.Url + "/", "secret"));

        Assert.Equal(expected, result.StatusCode);
        var answer = JsonSerializer.SerializeToElement(result.Value);
        Assert.Equal(ok, answer.GetProperty("ok").GetBoolean());
        if (ok) Assert.Equal(("/api/v3/system/status", "secret"), (Assert.Single(target.Requests).PathAndQuery, target.Requests.Single().ApiKey));
        else
        {
            Assert.Empty(target.Requests);
            Assert.Contains("redirected to another address", answer.GetProperty("message").GetString());
        }
    }

    [Theory]
    [InlineData(307)]
    [InlineData(308)]
    public async Task ATranslationGoesOnOnlyWithinTheHost(int status)
    {
        using var env = new IntegrationEnvironment();
        using var other = new Server(_ => (200, null, "{\"translatedText\":[\"Hallo\"]}"), OtherHost);
        using var moved = new Server(_ => (200, null, "{\"translatedText\":[\"Hallo\"]}"));
        using var away = new Server(r => (status, other.Url + r.Url!.PathAndQuery, ""));
        using var within = new Server(r => (status, moved.Url + r.Url!.PathAndQuery, ""));
        var service = new ReviewTranslationService(Clients);

        await Assert.ThrowsAnyAsync<HttpRequestException>(() => service.TranslateAsync(away.Url, "secret", "Hello", "de", default));
        await Assert.ThrowsAnyAsync<HttpRequestException>(() => service.GetTargetLanguagesAsync(away.Url, default));
        Assert.Empty(other.Requests);

        Assert.Equal("Hallo", await service.TranslateAsync(within.Url, "secret", "Hello", "de", default));
        var sent = Assert.Single(moved.Requests);
        Assert.Equal("POST", sent.Method);
        Assert.Contains("secret", sent.Body);
    }
}
