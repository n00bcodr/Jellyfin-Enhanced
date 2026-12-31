using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;
using Microsoft.AspNetCore.Mvc;

namespace JE.Tests.Features.DetailsProviders;

/// <summary>A provider that runs into JE's own time limit is a 502; only a browser that left ends the request quietly.</summary>
[Collection("Plugin singleton")]
public class ApiProviderTimeoutTests
{
    private static async Task<IActionResult> Ask(string route, bool browserLeft)
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        config.ShowAnilistReviews = true;
        config.ReviewTranslationEnabled = true;
        config.ReviewTranslationUrl = "http://127.0.0.1:5000";
        config.DoesTheDogDieApiKey = "key";
        using var browser = new CancellationTokenSource();
        using var transport = new IntegrationTransport((_, ct) =>
        {
            if (browserLeft) browser.Cancel();
            // What HttpClient throws when its time limit or the caller's token ends a request.
            throw new TaskCanceledException("ended", null, browserLeft ? browser.Token : default);
        });
        using var ddd = new DoesTheDogDieService(transport, f.Core.Paths.Object, f.Core.Logger);
        var controller = (JeDetailsProvidersController)ApiAssetTests.Controller(typeof(JeDetailsProvidersController), f.Core,
            new AnilistReviewsService(transport), new ReviewTranslationService(transport), ddd);
        controller.HttpContext.User = JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.NewGuid(), admin: true);
        return route switch
        {
            "anilist" => await controller.GetAnilistReviews(1, browser.Token),
            "languages" => await controller.GetTranslationLanguages(browser.Token),
            "translate" => await controller.TranslateReview(new() { Text = "Hello", Target = "de" }, browser.Token),
            _ => await controller.GetDoesTheDogDieUsage(true, browser.Token),
        };
    }

    [Theory]
    [InlineData("anilist")]
    [InlineData("languages")]
    [InlineData("translate")]
    [InlineData("ddd usage")]
    public async Task AProviderTimeoutIsReportedAsUnreachable(string route)
        => Assert.Equal(502, Assert.IsType<ObjectResult>(await Ask(route, browserLeft: false)).StatusCode);

    [Theory]
    [InlineData("anilist")]
    [InlineData("languages")]
    [InlineData("translate")]
    public async Task ABrowserThatLeftIsNotReportedAsAProviderFailure(string route)
        => await Assert.ThrowsAnyAsync<OperationCanceledException>(() => Ask(route, browserLeft: true));

    [Fact]
    public async Task ABrowserThatLeftTheUsageCheckIsStillA499()
        => Assert.Equal(499, Assert.IsType<StatusCodeResult>(await Ask("ddd usage", browserLeft: true)).StatusCode);

    // The address check reads the start page last: one that never arrives must not keep the request open.
    [Fact]
    public async Task AnAddressWhosePageStallsIsReachableButUnknown()
    {
        using var f = new ApiPluginFixture();
        using var stall = new StallingBody("text/html");
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        using var transport = new IntegrationTransport((request, _) => Task.FromResult(
            request.RequestUri!.AbsolutePath == "/" ? stall.Response() : IntegrationTransport.Response("", 404)));
        var controller = (JeDetailsProvidersController)ApiAssetTests.Controller(typeof(JeDetailsProvidersController), f.Core, transport);
        controller.Clock = clock;
        controller.HttpContext.User = JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.NewGuid(), admin: true);
        var answer = controller.IdentifyUrl("http://127.0.0.1:5000/");
        await stall.Reading();
        clock.Advance(TimeSpan.FromSeconds(5));
        Assert.Equal(1, stall.Stopped);
        var body = System.Text.Json.JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await answer).Value);
        Assert.True(body.GetProperty("reachable").GetBoolean());
        Assert.Equal("unknown", body.GetProperty("service").GetString());
    }
}
