using System.Security.Claims;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Admin;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Chrome;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Session;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;

namespace JE.Tests.Features.Admin;

/// <summary>
/// A message to every session is sent under the administrator's own session. The caller is the token's user (the
/// Jellyfin-UserId claim, the only id claim Jellyfin sets).
/// </summary>
[Collection("Plugin singleton")]
public class BroadcastSenderTests
{
    [Theory]
    [InlineData(false, true)]
    [InlineData(true, true)]
    // An API key's claim is the empty id, so no session is its own: not even one that belongs to nobody.
    [InlineData(false, false)]
    [InlineData(true, false)]
    public async Task AMessageToEverySessionIsSentFromTheCallersOwnSession(bool maintenance, bool signedIn)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.ActiveStreamsEnabled = true;
        var admin = new User("admin", "default", "default") { Id = Guid.NewGuid() };
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(admin.Id)).Returns(admin);
        var sessions = new Mock<ISessionManager>();
        SessionInfo Session(string id, Guid user, string? name) => new(sessions.Object, NullLogger.Instance) { Id = id, UserId = user, UserName = name };
        sessions.SetupGet(s => s.Sessions).Returns(new[] { Session("nobody", Guid.Empty, null), Session("viewer", Guid.NewGuid(), "viewer"), Session("own", admin.Id, "admin") });
        var sent = new List<(string From, string To)>();
        sessions.Setup(s => s.SendMessageCommand(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<MessageCommand>(), It.IsAny<CancellationToken>()))
            .Callback((string from, string to, MessageCommand _, CancellationToken _) => sent.Add((from, to))).Returns(Task.CompletedTask);

        var service = new MaintenanceModeService(users.Object, sessions.Object, f.Core.Paths.Object, f.Core.Logger);
        var type = maintenance ? typeof(JeAdminController) : typeof(JeChromeController);
        var controller = ApiAssetTests.Controller(type, f.Core, users.Object, sessions.Object, service);
        Claim[] claims = [new Claim(ClaimTypes.Role, "Administrator"), new Claim("Jellyfin-UserId", (signedIn ? admin.Id : Guid.Empty).ToString("N"))];
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity(claims, "test"));

        Assert.IsType<OkObjectResult>(controller is JeAdminController settings
            ? await settings.BroadcastMaintenanceMessage(new() { Text = "Restart soon" })
            : await ((JeChromeController)controller).BroadcastMessage(new() { Text = "Restart soon" }));

        var from = signedIn ? "own" : "";
        Assert.Equal([(from, "viewer"), (from, "own")], sent);
    }
}
