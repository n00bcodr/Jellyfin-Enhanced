using System.Net;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace JE.Tests;

// The in-process plugin API used by BundleDump and BundleServingTests: built like ApiRoutingTests.Server, but activates
// whichever controller type owns the route (only the logger is supplied), so it keeps working when the action moves.
internal static class BundleServer
{
    private sealed class NoAuthentication(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync() => Task.FromResult(AuthenticateResult.NoResult());
    }

    private static readonly SharedApiHost Host = new((services, _) =>
        services.AddAuthentication("test").AddScheme<AuthenticationSchemeOptions, NoAuthentication>("test", _ => { }));

    /// <param name="fixture">The plugin that answers.</param>
    /// <param name="address">Where the requests come from; null when that is not known.</param>
    public static SharedApiHost.Session Create(ApiPluginFixture fixture, string? address = null) => Host.Open(type =>
    {
        var constructor = type.GetConstructors().OrderByDescending(c => c.GetParameters().Length).First();
        return (ControllerBase)constructor.Invoke(constructor.GetParameters()
            .Select(p => p.ParameterType == typeof(Jellyfin.Plugin.JellyfinEnhanced.Logger) ? fixture.Core.Logger : null).ToArray());
    }, (context, next) =>
    {
        if (address != null) context.Connection.RemoteIpAddress = IPAddress.Parse(address);
        return next(context);
    });
}

// The whole bundle's script, once for every test that only reads its text. Built by the step every bundle goes through,
// called directly because the public ways also build the source map (BuildUncached) or replace the cached bundle, which
// other tests hold.
internal static class WholeBundle
{
    private static readonly Lazy<byte[]> Built = new(() =>
    {
        using var fixture = new CoreFixture();
        var build = typeof(Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services.ClientScriptBundle)
            .GetMethod("BuildScript", System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.NonPublic)!;
        return (byte[])((System.Runtime.CompilerServices.ITuple)build.Invoke(null, ["whole-bundle", fixture.Logger, false])!)[0]!;
    });

    public static byte[] Script => Built.Value;
}

// Opt-in harness for `scripts/restructure-gates.sh bundle <out.js>` and `size` (restructure plan, HOST bundle check;
// canopy K1 size gate): writes the raw bytes of the in-process GET /JellyfinEnhanced/bundle.js to $JE_BUNDLE_OUT.
// Without that variable it does nothing, so the normal suite is unaffected.
[Collection("Plugin singleton")]
public class BundleDump
{
    [Fact]
    public async Task WritesServedBundleWhenRequested()
    {
        var output = Environment.GetEnvironmentVariable("JE_BUNDLE_OUT");
        if (string.IsNullOrEmpty(output)) return;
        using var fixture = new ApiPluginFixture();
        using var server = BundleServer.Create(fixture);
        using var client = server.CreateClient();
        // No Accept-Encoding: the identity bytes (canopy K1 serves br/gzip only when asked).
        using var response = await client.GetAsync("/JellyfinEnhanced/bundle.js");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("application/javascript", response.Content.Headers.ContentType!.MediaType);
        Assert.Empty(response.Content.Headers.ContentEncoding);
        var body = await response.Content.ReadAsByteArrayAsync();
        Assert.NotEmpty(body);
        await File.WriteAllBytesAsync(output, body);
    }
}
