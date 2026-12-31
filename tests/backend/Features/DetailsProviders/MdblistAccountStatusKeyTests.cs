using System.Security.Claims;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;
using JE.Tests.Features.Seerr;
using Microsoft.AspNetCore.Mvc;

namespace JE.Tests.Features.DetailsProviders;

/// <summary>
/// GET mdblist-ratings/account-status checks a key the administrator typed. A key in the query string lands in
/// Jellyfin's request log and any proxy's; the route also takes it in the X-Arr-ApiKey header.
/// </summary>
[Collection("Plugin singleton")]
public class MdblistAccountStatusKeyTests
{
    private static async Task<(IActionResult Result, List<string> Sent)> Status(string? query, string? header, bool admin = true)
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.MdblistApiKey = "stored";
        var sent = new List<string>();
        using var transport = new IntegrationTransport((request, _) =>
        {
            sent.Add(request.RequestUri!.Query);
            return Task.FromResult(IntegrationTransport.Response("{\"plan\":\"free\",\"rate_limit\":1000,\"rate_limit_remaining\":42}"));
        });
        using var mdblist = new MdblistService(transport, plugin.Core.Paths.Object, plugin.Core.Logger);
        var controller = (JeDetailsProvidersController)ApiAssetTests.Controller(typeof(JeDetailsProvidersController), plugin.Core, mdblist);
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([
            new Claim("Jellyfin-UserId", Guid.NewGuid().ToString()), new Claim(ClaimTypes.Role, admin ? "Administrator" : "User")], "test"));
        if (header != null) controller.HttpContext.Request.Headers["X-Arr-ApiKey"] = header;
        return (await controller.GetMdblistAccountStatus(query, default), sent);
    }

    [Fact]
    public async Task ATypedKeyInTheHeaderIsTheOneChecked()
    {
        var (result, sent) = await Status(null, "typed");
        Assert.IsType<OkObjectResult>(result);
        Assert.Contains("apikey=typed", Assert.Single(sent));

        // The query string keeps working, and the saved key is checked when there is neither.
        Assert.Contains("apikey=query", Assert.Single((await Status("query", null)).Sent));
        Assert.Contains("apikey=stored", Assert.Single((await Status(null, null)).Sent));

        var (forbidden, none) = await Status(null, "typed", admin: false);
        Assert.IsType<ForbidResult>(forbidden);
        Assert.Empty(none);
    }
}
