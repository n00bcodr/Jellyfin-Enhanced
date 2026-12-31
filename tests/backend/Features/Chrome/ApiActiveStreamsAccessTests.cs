using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Chrome;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Transport;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Dto;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;

namespace JE.Tests.Features.Chrome;

// Active Streams shows who is watching what, so a non-admin reads it only when the admin opened it to
// everyone (ActiveStreamsAllUsers) or listed that user (TrustedUsers, #1180). The list itself never reaches the
// client: the bootstrap carries only this user's yes or no. The route and the bootstrap (its flag and its session
// list) are two controllers with one gate, so every case asks both.
[Collection("Plugin singleton")]
public class ApiActiveStreamsAccessTests
{
    private const string PlayerAddress = "192.0.2.7";

    /// <summary>One person is playing a movie from <see cref="PlayerAddress"/>.</summary>
    private static ISessionManager Sessions()
    {
        var sessions = new Mock<ISessionManager>();
        sessions.SetupGet(m => m.Sessions).Returns(new[]
        {
            new SessionInfo(sessions.Object, NullLogger.Instance)
            {
                UserId = Guid.NewGuid(), UserName = "someone", RemoteEndPoint = PlayerAddress,
                NowPlayingItem = new BaseItemDto { Id = Guid.NewGuid(), Name = "Movie", Type = Jellyfin.Data.Enums.BaseItemKind.Movie }
            }
        });
        return sessions.Object;
    }

    private static IActionResult Read(ApiPluginFixture f, Guid user, bool admin = false)
    {
        var sessions = Sessions();
        var users = Mock.Of<IUserManager>();
        var identities = new RequestIdentityService(sessions, users, new SpoilerIdentityService(users, f.Core.Logger, f.Core.Paths.Object), f.Core.Logger);
        var redactor = new SpoilerSeerrRedactor(new SpoilerUserResolver(f.Core.Manager, Mock.Of<ILibraryManager>(), f.Core.Logger, identities), null!, null!, null!, null!);
        var controller = (JeChromeController)ApiAssetTests.Controller(typeof(JeChromeController), f.Core, sessions, redactor);
        controller.HttpContext.User = SpoilerGuard.PrivacyPolicyTests.Principal(user, admin);
        return controller.GetActiveSessions();
    }

    private static JePlatformController Platform(ApiPluginFixture f, Guid user, bool admin)
    {
        var sessions = Sessions();
        var maintenance = new MaintenanceModeService(Mock.Of<IUserManager>(), sessions, f.Core.Paths.Object, f.Core.Logger);
        var controller = ApiAssetTests.Controller(f.Core, maintenance, f.Core.Manager, Mock.Of<ILibraryManager>(), sessions);
        controller.HttpContext.User = SpoilerGuard.PrivacyPolicyTests.Principal(user, admin);
        return controller;
    }

    private static BootstrapResponse Bootstrap(ApiPluginFixture f, Guid user, bool admin = false)
        => Assert.IsType<BootstrapResponse>(Assert.IsType<JsonResult>(Platform(f, user, admin).GetBootstrap()).Value);

    private static void AssertMayRead(ApiPluginFixture f, Guid user, bool admin = false)
    {
        var sessions = JsonSerializer.Serialize(Assert.IsType<OkObjectResult>(Read(f, user, admin)).Value);
        var bootstrap = Bootstrap(f, user, admin);
        Assert.True(bootstrap.ActiveStreamsAllowed);
        Assert.Single(bootstrap.Prefetched.ActiveStreamSessions!);
        // Being trusted makes nobody an administrator: where someone plays from stays theirs.
        Assert.Equal(admin, sessions.Contains(PlayerAddress, StringComparison.Ordinal));
        Assert.Equal(admin, JsonSerializer.Serialize(bootstrap).Contains(PlayerAddress, StringComparison.Ordinal));
        Assert.Equal(admin, bootstrap.PrivateConfig != null);
    }

    private static void AssertMayNotRead(ApiPluginFixture f, Guid user)
    {
        Assert.IsType<ForbidResult>(Read(f, user));
        var bootstrap = Bootstrap(f, user);
        Assert.False(bootstrap.ActiveStreamsAllowed);
        Assert.Null(bootstrap.Prefetched.ActiveStreamSessions);
    }

    private static void Configure(ApiPluginFixture f, bool enabled, bool everyone, string trusted)
    {
        var config = f.Plugin.Configuration;
        config.ActiveStreamsEnabled = enabled;
        config.ActiveStreamsAllUsers = everyone;
        config.TrustedUsers = trusted;
    }

    [Fact]
    public void ListedUserReadsSessionsAndAnotherNonAdminDoesNot()
    {
        using var f = new ApiPluginFixture();
        var listed = Guid.NewGuid();
        // Dashes and case are ignored, as in the Seerr blocked-users list.
        Configure(f, true, false, $" {listed.ToString("D").ToUpperInvariant()} ,{Guid.NewGuid():N}");

        AssertMayRead(f, listed);
        AssertMayNotRead(f, Guid.NewGuid());
    }

    [Fact]
    public void EmptyListChangesNothingForExistingSetups()
    {
        using var f = new ApiPluginFixture();
        var user = Guid.NewGuid();

        Configure(f, true, false, "");
        AssertMayNotRead(f, user);
        AssertMayRead(f, Guid.NewGuid(), admin: true);

        Configure(f, true, true, "");
        AssertMayRead(f, user);
    }

    [Fact]
    public void ListedUserStaysBlockedWhileTheFeatureIsOff()
    {
        using var f = new ApiPluginFixture();
        var listed = Guid.NewGuid();
        Configure(f, false, false, listed.ToString("N"));

        Assert.Equal(503, Assert.IsAssignableFrom<ObjectResult>(Read(f, listed)).StatusCode);
        var bootstrap = Bootstrap(f, listed);
        Assert.False(bootstrap.ActiveStreamsAllowed);
        Assert.Null(bootstrap.Prefetched.ActiveStreamSessions);
    }

    [Fact]
    public void ACallerWithoutAUserIsNeverTrusted()
    {
        using var f = new ApiPluginFixture();
        Configure(f, true, false, Guid.Empty.ToString("N"));
        Assert.IsType<ForbidResult>(Read(f, Guid.Empty));
        Assert.IsType<ForbidResult>(Platform(f, Guid.Empty, false).GetBootstrap());
    }

    // The ids say who the administrator trusts: neither the name of the setting nor any of them leaves the server
    // for a non-administrator, listed or not, nor on the public configuration everyone reads.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void TheListIsNeverSent(bool admin)
    {
        using var f = new ApiPluginFixture();
        Guid listed = Guid.NewGuid(), colleague = Guid.NewGuid();
        Configure(f, true, false, $"{listed:N},{colleague:N}");
        foreach (var caller in new[] { listed, Guid.NewGuid() })
        {
            var json = JsonSerializer.Serialize(Bootstrap(f, caller, admin));
            Assert.DoesNotContain("TrustedUsers", json, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain(colleague.ToString("N"), json, StringComparison.OrdinalIgnoreCase);
        }

        var publicConfig = Assert.IsType<JsonResult>(Platform(f, listed, admin).GetPublicConfig()).Value;
        Assert.DoesNotContain("TrustedUsers", JsonSerializer.Serialize(publicConfig), StringComparison.OrdinalIgnoreCase);
    }
}
