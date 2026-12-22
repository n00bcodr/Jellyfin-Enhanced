using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Controllers;
using Jellyfin.Plugin.JellyfinEnhanced.Services;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests;

// Active Streams shows who is watching what, so a non-admin reads it only when the admin opened it to
// everyone (ActiveStreamsAllUsers) or listed that user (TrustedUsers, #1180). The list
// itself never reaches the client: the bootstrap carries only this user's yes or no.
[Collection("Plugin singleton")]
public class ApiActiveStreamsAccessTests
{
    private static JellyfinEnhancedController Controller(ApiPluginFixture f, Guid user, bool admin = false)
    {
        var maintenance = new MaintenanceModeService(Mock.Of<IUserManager>(), Mock.Of<MediaBrowser.Controller.Session.ISessionManager>(), f.Core.Paths.Object, f.Core.Logger);
        // Nobody is playing: an allowed caller gets an empty list, a refused one never reaches it.
        var sessions = new Mock<MediaBrowser.Controller.Session.ISessionManager>();
        sessions.SetupGet(m => m.Sessions).Returns(Array.Empty<MediaBrowser.Controller.Session.SessionInfo>());
        var controller = ApiAssetTests.Controller(f.Core, maintenance, f.Core.Manager, Mock.Of<ILibraryManager>(), sessions.Object);
        controller.ControllerContext.HttpContext.User = global::JellyfinEnhanced.Tests.PrivacyPolicyTests.Principal(user, admin);
        return controller;
    }

    private static bool Allowed(JellyfinEnhancedController controller)
    {
        var body = Assert.IsType<JsonResult>(controller.GetBootstrap()).Value;
        return JsonDocument.Parse(JsonSerializer.Serialize(body)).RootElement.GetProperty("ActiveStreamsAllowed").GetBoolean();
    }

    private static void Configure(ApiPluginFixture f, bool enabled, bool everyone, string allowed)
    {
        var config = f.Plugin.Configuration;
        config.ActiveStreamsEnabled = enabled;
        config.ActiveStreamsAllUsers = everyone;
        config.TrustedUsers = allowed;
    }

    [Fact]
    public void ListedUserReadsSessionsAndAnotherNonAdminDoesNot()
    {
        using var f = new ApiPluginFixture();
        var listed = Guid.NewGuid();
        var other = Guid.NewGuid();
        // Dashes and case are ignored, as in the Seerr blocked-users list.
        Configure(f, true, false, $" {listed.ToString("D").ToUpperInvariant()} ,{Guid.NewGuid():N}");

        Assert.IsType<OkObjectResult>(Controller(f, listed).GetActiveSessions());
        Assert.IsType<ForbidResult>(Controller(f, other).GetActiveSessions());
        Assert.True(Allowed(Controller(f, listed)));
        Assert.False(Allowed(Controller(f, other)));
    }

    [Fact]
    public void EmptyListChangesNothingForExistingSetups()
    {
        using var f = new ApiPluginFixture();
        var user = Guid.NewGuid();

        Configure(f, true, false, "");
        Assert.IsType<ForbidResult>(Controller(f, user).GetActiveSessions());
        Assert.False(Allowed(Controller(f, user)));
        Assert.IsType<OkObjectResult>(Controller(f, Guid.NewGuid(), admin: true).GetActiveSessions());

        Configure(f, true, true, "");
        Assert.IsType<OkObjectResult>(Controller(f, user).GetActiveSessions());
        Assert.True(Allowed(Controller(f, user)));
    }

    [Fact]
    public void ListedUserStaysBlockedWhileTheFeatureIsOff()
    {
        using var f = new ApiPluginFixture();
        var listed = Guid.NewGuid();
        Configure(f, false, false, listed.ToString("N"));

        Assert.Equal(503, Assert.IsAssignableFrom<ObjectResult>(Controller(f, listed).GetActiveSessions()).StatusCode);
        Assert.False(Allowed(Controller(f, listed)));
    }
}
