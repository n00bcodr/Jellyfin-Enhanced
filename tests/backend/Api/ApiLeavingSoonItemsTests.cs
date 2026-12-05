using System.Security.Claims;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Controllers;
using Jellyfin.Plugin.JellyfinEnhanced.Services;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests;

/// <summary>Whose list <c>leaving-soon/items</c> answers with: the caller's, or the one <c>userId</c> names.</summary>
[Collection("Plugin singleton")]
public sealed class ApiLeavingSoonItemsTests
{
    private static readonly Guid Viewer = Guid.NewGuid();
    private static readonly Guid Other = Guid.NewGuid();
    private static readonly Guid Unknown = Guid.NewGuid();

    public enum Caller { User, Administrator, ApiKey }

    [Theory]
    // No userId, or one's own: unchanged.
    [InlineData(Caller.User, null, "viewer")]
    [InlineData(Caller.User, "viewer", "viewer")]
    [InlineData(Caller.Administrator, null, "viewer")]
    // Another user: administrators and API keys only.
    [InlineData(Caller.Administrator, "other", "other")]
    [InlineData(Caller.ApiKey, "other", "other")]
    [InlineData(Caller.User, "other", null)]
    // An API key has no user of its own, and an unknown id is nobody.
    [InlineData(Caller.ApiKey, null, null)]
    [InlineData(Caller.ApiKey, "unknown", null)]
    [InlineData(Caller.Administrator, "unknown", null)]
    public void ItemsAnswersForTheAllowedUser(Caller caller, string? asked, string? expected)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.LeavingSoonMaintainerrEnabled = true;
        f.Plugin.Configuration.LeavingSoonMaintainerrUrl = "http://maintainerr.invalid:6246";
        var viewer = new User("viewer", "default", "default") { Id = Viewer };
        var other = new User("other", "default", "default") { Id = Other };
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(Viewer)).Returns(viewer);
        users.Setup(u => u.GetUserById(Other)).Returns(other);
        var dtos = new Mock<IDtoService>();
        dtos.SetReturnsDefault<IReadOnlyList<BaseItemDto>>(Array.Empty<BaseItemDto>());
        var leaving = new LeavingSoonService(Mock.Of<IHttpClientFactory>(), Path.Combine(f.Core.Root, "leaving-soon.json"), null, f.Core.Logger);
        var controller = new LeavingSoonController(leaving, null!, users.Object, Mock.Of<ILibraryManager>(), dtos.Object);
        // Jellyfin signs an API key in as an administrator with an empty user id.
        var principal = new ClaimsPrincipal(new ClaimsIdentity(
        [
            new Claim("Jellyfin-UserId", (caller == Caller.ApiKey ? Guid.Empty : Viewer).ToString()),
            new Claim(ClaimTypes.Role, caller == Caller.User ? "User" : "Administrator"),
        ], "Test"));
        controller.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = principal } };

        var result = controller.Items(null, asked switch { "viewer" => Viewer, "other" => Other, "unknown" => Unknown, _ => null });

        // Read off the call itself: the method's parameters differ between the two Jellyfin lines.
        var answeredFor = dtos.Invocations.SingleOrDefault()?.Arguments[2] as User;
        if (expected == null)
        {
            Assert.IsType<ForbidResult>(result.Result);
            Assert.Empty(dtos.Invocations);
        }
        else
        {
            Assert.NotNull(result.Value);
            Assert.Equal(expected, answeredFor?.Username);
        }
    }
}
