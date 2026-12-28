using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders;
using Microsoft.AspNetCore.Mvc;

namespace JE.Tests.Features.DetailsProviders;

/// <summary>
/// Two Sonarr or Radarr servers can have the same name. The answer about a title says by address which of them did not
/// answer, as it does for those that have the title, so that the details page can tell them apart. And in which folder it is.
/// </summary>
[Collection("Plugin singleton")]
public class ArrLinkErrorsTests
{
    [Fact]
    public async Task AServerThatDoesNotAnswerIsNamedWithItsAddress()
    {
        using var plugin = new ApiPluginFixture();
        string Two(string kind) => JsonSerializer.Serialize(new[] { "one", "two" }
            .Select(host => new { Name = "Main", Url = $"http://{kind}-{host}.invalid", ApiKey = Guid.NewGuid().ToString("N"), Enabled = true }));
        plugin.Plugin.Configuration.SonarrInstances = Two("sonarr");
        plugin.Plugin.Configuration.RadarrInstances = Two("radarr");
        using var transport = new IntegrationTransport((request, _) => Task.FromResult(request.RequestUri!.Host.EndsWith("two.invalid", StringComparison.Ordinal)
            ? IntegrationTransport.Response(status: 503)
            : IntegrationTransport.Response("""[{"titleSlug":"title","hasFile":true}]""")));
        var controller = (JeDetailsProvidersController)ApiAssetTests.Controller(typeof(JeDetailsProvidersController), plugin.Core, transport);
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([
            new Claim("Jellyfin-UserId", Guid.NewGuid().ToString()), new Claim(ClaimTypes.Role, "Administrator")], "test"));

        foreach (var (kind, result) in new[] { ("radarr", await controller.GetMovieInstances(603)), ("sonarr", await controller.GetSeriesSlugs(81189)) })
        {
            var answer = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value);
            string? Address(string list) => Assert.Single(answer.GetProperty(list).EnumerateArray()).GetProperty("instanceUrl").GetString();
            Assert.Equal($"http://{kind}-one.invalid", Address("matches"));
            Assert.Equal($"http://{kind}-two.invalid", Address("errors"));
        }
    }

    /// <summary>The tooltip of a link names the folder the title was put in, not the title's own.</summary>
    [Theory]
    [InlineData("/movies/Title", "/movies")]
    [InlineData(@"D:\Movies\Title\", @"D:\Movies")]
    [InlineData("D:/Movies/Title", @"D:\Movies")]
    [InlineData(@"D:\Title", @"D:\")]
    [InlineData(@"\\nas\films\Title", @"\\nas\films")]
    public async Task ALinkSaysWhichFolderTheTitleIsIn(string path, string folder)
    {
        using var plugin = new ApiPluginFixture();
        static string One(string kind) => JsonSerializer.Serialize(new[] { new { Name = "Main", Url = $"http://{kind}.invalid", ApiKey = Guid.NewGuid().ToString("N"), Enabled = true } });
        plugin.Plugin.Configuration.SonarrInstances = One("sonarr");
        plugin.Plugin.Configuration.RadarrInstances = One("radarr");
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response(JsonSerializer.Serialize(new[] { new { titleSlug = "title", path } }))));
        var controller = (JeDetailsProvidersController)ApiAssetTests.Controller(typeof(JeDetailsProvidersController), plugin.Core, transport);
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([
            new Claim("Jellyfin-UserId", Guid.NewGuid().ToString()), new Claim(ClaimTypes.Role, "Administrator")], "test"));

        foreach (var result in new[] { await controller.GetMovieInstances(603), await controller.GetSeriesSlugs(81189) })
        {
            var answer = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value);
            Assert.Equal(folder, Assert.Single(answer.GetProperty("matches").EnumerateArray()).GetProperty("rootFolderPath").GetString());
        }
    }
}
