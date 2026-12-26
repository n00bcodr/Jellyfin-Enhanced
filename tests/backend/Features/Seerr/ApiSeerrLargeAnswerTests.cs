using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests.Features.Seerr;

/// <summary>An answer of Seerr over the size limit is a failure, never a shortened success.</summary>
[Collection("Plugin singleton")]
public class ApiSeerrLargeAnswerTests
{
    private static async Task<(IActionResult Result, string Asked, int Calls)> List(int take, int skip, Func<string> body)
    {
        SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        using var plugin = new ApiPluginFixture();
        var config = plugin.Plugin.Configuration;
        config.JellyseerrEnabled = true;
        config.JellyseerrAutoImportUsers = false;
        config.JellyseerrUrls = "http://seerr.invalid";
        config.JellyseerrApiKey = "seerr-key";
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var asked = new List<string>();
        using var transport = new IntegrationTransport((request, _) =>
        {
            if (request.RequestUri!.AbsolutePath == "/api/v1/user") return Task.FromResult(IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] { new { id = 27, jellyfinUserId = user.Id.ToString("N"), permissions = (int)JellyseerrPermission.REQUEST } } })));
            asked.Add(request.RequestUri.PathAndQuery);
            return Task.FromResult(IntegrationTransport.Response(body()));
        });
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(user.Id)).Returns(user);
        var controller = (JeSeerrController)ApiAssetTests.Controller(typeof(JeSeerrController), plugin.Core, transport, users.Object, plugin.Core.Manager);
        controller.HttpContext.User = JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(user.Id, admin: true);
        var result = await controller.GetJellyseerrRequests(take, skip);
        return (result, asked[0], asked.Count);
    }

    [Fact]
    public async Task AnAnswerOverTheLimitIsA502AndNotACutList()
    {
        var (result, _, calls) = await List(500, 0, () => "{\"results\":[],\"padding\":\"" + new string('x', 8 * 1024 * 1024) + "\"}");
        var failure = Assert.IsType<ObjectResult>(result);
        Assert.Equal(502, failure.StatusCode);
        Assert.Contains("too large", JsonSerializer.Serialize(failure.Value));
        Assert.Equal(1, calls);
    }

    [Theory]
    [InlineData(100000, 0, "/api/v1/request?take=500&skip=0&filter=all")]
    [InlineData(0, -5, "/api/v1/request?take=1&skip=0&filter=all")]
    [InlineData(500, 20, "/api/v1/request?take=500&skip=20&filter=all")]
    public async Task ThePageSizeOfTheRequestListIsBounded(int take, int skip, string expected)
        => Assert.Equal(expected, (await List(take, skip, () => "{\"results\":[]}")).Asked);

    // What the client holds in memory is bounded too, whatever the server sends.
    [Fact]
    public void TheSeerrClientStopsBufferingAnEndlessAnswer()
    {
        using var transport = new IntegrationTransport((_, _) => throw new InvalidOperationException());
        Assert.InRange(SeerrHttpHelper.CreateClient(transport).MaxResponseContentBufferSize, 8 * 1024 * 1024, 64 * 1024 * 1024);
    }
}
