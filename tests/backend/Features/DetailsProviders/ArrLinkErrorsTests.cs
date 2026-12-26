using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders;
using Microsoft.AspNetCore.Mvc;

namespace JE.Tests.Features.DetailsProviders;

/// <summary>
/// Two Sonarr or Radarr servers can have the same name. The answer about a title says by address which of them did not
/// answer, as it does for those that have the title, so that the details page can tell them apart.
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
}
