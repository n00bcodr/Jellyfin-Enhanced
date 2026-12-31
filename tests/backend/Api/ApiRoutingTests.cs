using System.Net;
using System.Text.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Http;
using JE.Tests.Architecture;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace JE.Tests;

// Actual ASP.NET routing, authentication/authorization and MVC result execution;
// Jellyfin services unrelated to public asset endpoints are deliberately absent.
[Collection("Plugin singleton")]
public class ApiRoutingTests
{
    private sealed class AnonymousAuthentication(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var role = Request.Headers["X-Test-Role"].ToString();
            if (role is not ("Administrator" or "User")) return Task.FromResult(AuthenticateResult.NoResult());
            var principal = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Role, role)], Scheme.Name));
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, Scheme.Name)));
        }
    }
    internal const string MatchedActionHeader = "X-Test-Matched-Action";
    internal const string ActionExceptionHeader = "X-Test-Action-Exception";
    internal static readonly SharedApiHost Host = new((services, _) =>
        services.AddAuthentication("test").AddScheme<AuthenticationSchemeOptions, AnonymousAuthentication>("test", _ => { }));

    // Builds whichever plugin controller the matched action belongs to (ControllerTypeInfo), so routing keeps
    // working when actions move out of JellyfinEnhancedController.
    // observe: report the routed action's method name in a response header, and turn an exception thrown by the
    // action (host services are absent) into a 500 with its type in a header, so a request reached the action
    // without the exception escaping the TestServer.
    private static SharedApiHost.Session Server(CoreFixture fixture, bool observe = false)
        => Host.Open(type => ApiAssetTests.Controller(type, fixture), observe ? Observe : null);

    private static async Task Observe(HttpContext context, RequestDelegate next)
    {
        var action = context.GetEndpoint()?.Metadata.GetMetadata<ControllerActionDescriptor>();
        if (action != null) context.Response.Headers[MatchedActionHeader] = action.MethodInfo.Name;
        try { await next(context); }
        catch (Exception e) when (!context.Response.HasStarted)
        {
            context.Response.StatusCode = StatusCodes.Status500InternalServerError;
            context.Response.Headers[ActionExceptionHeader] = e.GetType().Name;
        }
    }

    // Every route in tests/backend/Architecture/route-auth.snapshot.json, with its sample request path.
    public static TheoryData<string, string, string> SnapshotRoutes(bool requiresAuth)
    {
        var data = new TheoryData<string, string, string>();
        foreach (var route in RouteAuthSnapshotTests.LoadSnapshot().Where(r => r.RequiresAuth == requiresAuth))
            data.Add(route.Verb, RouteAuthSnapshotTests.SamplePath(route.Route), route.Action);
        return data;
    }
    public static TheoryData<string, string, string> AnonymousSnapshotRoutes() => SnapshotRoutes(false);
    public static TheoryData<string, string, string> PrivateSnapshotRoutes() => SnapshotRoutes(true);

    private static async Task<HttpResponseMessage> SendAnonymous(SharedApiHost.Session server, string verb, string path)
    {
        using var client = server.CreateClient();
        using var request = new HttpRequestMessage(new HttpMethod(verb), "/" + path);
        if (verb is "POST" or "PUT" or "PATCH") request.Content = new StringContent("{}", System.Text.Encoding.UTF8, "application/json");
        return await client.SendAsync(request);
    }

    // Gate C (backend.md §3): every anonymous snapshot route routes to its own action and runs it without
    // authentication. Dynamic routes are checked for "not 401", not for a mime type; the sample values are not real.
    [Theory]
    [MemberData(nameof(AnonymousSnapshotRoutes))]
    public async Task EveryAnonymousSnapshotRouteExecutesWithoutAuthentication(string verb, string path, string action)
    {
        using var fixture = new CoreFixture();
        using var server = Server(fixture, observe: true);
        using var response = await SendAnonymous(server, verb, path);
        Assert.Equal(action, response.Headers.TryGetValues(MatchedActionHeader, out var matched) ? matched.Single() : null);
        Assert.NotEqual(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.NotEqual(HttpStatusCode.Forbidden, response.StatusCode);
        Assert.True(server.Activations > 0, $"{verb} {path} did not reach the controller ({(int)response.StatusCode}).");
    }

    // Gate C: every [Authorize] snapshot route routes to its own action (no shadowing by the catch-all {viewName}
    // or another template) and challenges an anonymous request before any controller is constructed.
    [Theory]
    [MemberData(nameof(PrivateSnapshotRoutes))]
    public async Task EveryPrivateSnapshotRouteChallengesBeforeControllerActivation(string verb, string path, string action)
    {
        using var fixture = new CoreFixture();
        using var server = Server(fixture, observe: true);
        using var response = await SendAnonymous(server, verb, path);
        Assert.Equal(action, response.Headers.TryGetValues(MatchedActionHeader, out var matched) ? matched.Single() : null);
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Equal(0, server.Activations);
    }

    // The Sonarr/Radarr actions are for administrators: a signed-in user gets 403 from the elevation policy before any
    // controller is constructed (the anonymous 401 is the theory above).
    [Theory]
    [InlineData("GET", "arr/search/context")]
    [InlineData("POST", "arr/search/auto")]
    [InlineData("GET", "arr/search/releases")]
    [InlineData("POST", "arr/search/grab")]
    [InlineData("POST", "arr/search/monitor")]
    [InlineData("GET", "arr/search/add-options")]
    [InlineData("POST", "arr/search/add")]
    [InlineData("GET", "arr/search/status")]
    [InlineData("POST", "arr/progress")]
    [InlineData("GET", "arr/progress/rev")]
    [InlineData("GET", "arr/progress/item/1")]
    [InlineData("GET", "arr/progress/arrival")]
    public async Task ArrActionRoutesForbidASignedInNonAdministrator(string verb, string route)
    {
        using var fixture = new CoreFixture();
        using var server = Server(fixture);
        using var client = server.CreateClient();
        client.DefaultRequestHeaders.Add("X-Test-Role", "User");
        using var request = new HttpRequestMessage(new HttpMethod(verb), "/JellyfinEnhanced/" + route);
        if (verb == "POST") request.Content = new StringContent("{}", System.Text.Encoding.UTF8, "application/json");
        using var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        Assert.Equal(0, server.Activations);
    }

    [Theory]
    [InlineData("script", "application/javascript")]
    [InlineData("js/component-scripts.json", "application/json")]
    [InlineData("Configuration/jeAdmin.css", "text/css")]
    [InlineData("Configuration/jeAdmin.js", "application/javascript")]
    [InlineData("locales/de-DE.json", "application/json")]
    [InlineData("fonts/materialsymbolsrounded-subset.woff2", "font/woff2")]
    public async Task PublicAssetsRouteAndExecuteWithoutAuthentication(string route, string mime)
    {
        using var fixture = new CoreFixture();
        using var server = Server(fixture);
        using var client = server.CreateClient();
        using var response = await client.GetAsync("/JellyfinEnhanced/" + route);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(mime, response.Content.Headers.ContentType!.MediaType);
        Assert.NotEmpty(await response.Content.ReadAsByteArrayAsync());
    }

    [Fact]
    public async Task CacheKeyIsPublicAndNeverStored()
    {
        using var plugin = new ApiPluginFixture();
        using var fixture = new CoreFixture();
        using var server = Server(fixture);
        using var client = server.CreateClient();
        using var response = await client.GetAsync("/JellyfinEnhanced/cache-key");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl!.NoStore);
        // The same value the injected script tag carries.
        var key = await response.Content.ReadAsStringAsync();
        Assert.Contains($"version=\"{key}\"", plugin.Plugin.BuildScriptTag(), StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("Administrator")]
    [InlineData("User")]
    public async Task AuthenticatedTagStyleCatalogReturnsUniqueLabelsAndEveryPalette(string role)
    {
        using var fixture = new CoreFixture();
        using var server = Server(fixture);
        using var client = server.CreateClient();
        client.DefaultRequestHeaders.Add("X-Test-Role", role);
        using var response = await client.GetAsync("/JellyfinEnhanced/tag-styles/catalog");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var quality = body.RootElement.GetProperty("quality").EnumerateArray().Select(value => value.GetProperty("label").GetString()).ToArray();
        Assert.Equal(quality.Length, quality.Distinct(StringComparer.Ordinal).Count());
        Assert.Single(quality, label => label == "Mixed");
        foreach (var palette in body.RootElement.GetProperty("palettes").EnumerateObject())
            Assert.True(palette.Value.TryGetProperty("quality:Mixed", out _));
    }

    [Theory]
    [InlineData("private-config")]
    [InlineData("tag-styles/catalog")]
    [InlineData("host-compat")]
    [InlineData("jellyfin-urls")]
    [InlineData("jellyseerr/status")]
    [InlineData("jellyseerr/permission-audit")]
    [InlineData("jellyseerr/quota")]
    [InlineData("tmdb/movie/1")]
    public async Task PrivateRoutesChallengeBeforeControllerUsesHostServices(string route)
    {
        using var fixture = new CoreFixture();
        using var server = Server(fixture);
        using var client = server.CreateClient();
        using var response = await client.GetAsync("/JellyfinEnhanced/" + route);
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Theory]
    [InlineData("unknown-route/unknown-child")]
    [InlineData("js/missing.js")]
    [InlineData("fonts/missing.woff2")]
    [InlineData("locales/zz-ZZ.json")]
    public async Task UnknownRoutesAndAssetsReturn404(string route)
    {
        using var fixture = new CoreFixture();
        using var server = Server(fixture);
        using var client = server.CreateClient();
        using var response = await client.GetAsync("/JellyfinEnhanced/" + route);
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task AssetPostReturnsMethodNotAllowed()
    {
        using var fixture = new CoreFixture();
        using var server = Server(fixture);
        using var client = server.CreateClient();
        using var response = await client.PostAsync("/JellyfinEnhanced/script", null);
        Assert.Equal(HttpStatusCode.MethodNotAllowed, response.StatusCode);
    }
}
