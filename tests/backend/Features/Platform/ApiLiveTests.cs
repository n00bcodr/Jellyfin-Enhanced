using System.Reflection;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Http;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance;
using Jellyfin.Plugin.JellyfinEnhanced.Transport;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Routing;
using Moq;

namespace JE.Tests.Features.Platform;

// The three ways a page meets a stamp without the socket: in the bootstrap, by GET live, on every other answer.
[Collection("Plugin singleton")]
public class ApiLiveTests
{
    private static JePlatformController Controller(ApiPluginFixture fixture, Guid user)
    {
        var maintenance = new MaintenanceModeService(Mock.Of<IUserManager>(), Mock.Of<ISessionManager>(), fixture.Core.Paths.Object, fixture.Core.Logger);
        var controller = ApiAssetTests.Controller(fixture.Core, maintenance, fixture.Core.Manager);
        controller.HttpContext.User = SpoilerGuard.PrivacyPolicyTests.Principal(user);
        return controller;
    }

    [Fact]
    public void TheBootstrapAndTheLookGiveTheCallersOwnStamp()
    {
        using var fixture = new ApiPluginFixture();
        var user = Guid.NewGuid();
        var controller = Controller(fixture, user);

        var body = Assert.IsType<BootstrapResponse>(Assert.IsType<JsonResult>(controller.GetBootstrap()).Value);
        Assert.Equal(LiveState.Current.For(user.ToString("N")), body.Live.Stamp);
        Assert.Equal(LiveState.Current.Answers(user.ToString("N"), () => null), body.Live.Answers);
        // (The user manager of this test knows nobody, so nothing is known of what they may see: nothing is kept in the browser.)
        Assert.Empty(body.Live.Kept);

        LiveState.Current.UserFileSaved(user.ToString("N"), "settings.json");
        var look = Assert.IsType<ContentResult>(controller.GetLive()).Content;
        Assert.NotEqual(body.Live.Stamp, look);
        Assert.Equal(LiveState.Current.For(user.ToString("N")), look);
    }

    [Fact]
    public void NobodySignedInGetsNoStamp()
    {
        using var fixture = new ApiPluginFixture();
        var controller = Controller(fixture, Guid.NewGuid());
        controller.HttpContext.User = new();
        Assert.IsType<ForbidResult>(controller.GetLive());
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void AnswersCarryTheStampForSomebodySignedInOnly(bool signedIn)
    {
        var user = Guid.NewGuid();
        var http = new DefaultHttpContext();
        if (signedIn) http.User = SpoilerGuard.PrivacyPolicyTests.Principal(user);
        var filter = typeof(JeControllerBase).GetCustomAttribute<LiveStampAttribute>();

        filter!.OnResultExecuting(new ResultExecutingContext(new ActionContext(http, new RouteData(), new ActionDescriptor()), [], new OkResult(), new object()));

        Assert.Equal(signedIn ? LiveState.Current.For(user.ToString("N")) : string.Empty, http.Response.Headers[LiveState.Header].ToString());
    }

    /// <summary>Somebody whose name is asked for at the moment at which an administrator saves.</summary>
    private sealed class AskedWhile(System.Security.Claims.ClaimsPrincipal who, Action once) : System.Security.Claims.ClaimsPrincipal(who)
    {
        private Action? _once = once;
        public override IEnumerable<System.Security.Claims.Claim> Claims
        {
            get { Interlocked.Exchange(ref _once, null)?.Invoke(); return base.Claims; }
        }
    }

    [Fact]
    public void AChangeSavedAsTheBootstrapBeginsIsInItOrStillToCome()
    {
        using var fixture = new ApiPluginFixture();
        var user = Guid.NewGuid();
        var controller = Controller(fixture, user);
        LiveState.Current.Start("test", fixture.Plugin.Configuration);
        var shown = fixture.Plugin.Configuration.ShowAwards;
        controller.HttpContext.User = new AskedWhile(SpoilerGuard.PrivacyPolicyTests.Principal(user), () =>
        {
            fixture.Plugin.UpdateConfiguration(new Jellyfin.Plugin.JellyfinEnhanced.Configuration.PluginConfiguration { ShowAwards = !shown });
            LiveState.Current.ConfigurationSaved(fixture.Plugin.Configuration); // as LivePushService does on a server
        });

        var body = Assert.IsType<BootstrapResponse>(Assert.IsType<JsonResult>(controller.GetBootstrap()).Value);
        Assert.Equal(!shown, fixture.Plugin.Configuration.ShowAwards);
        var given = System.Text.Json.JsonSerializer.SerializeToElement(body.PublicConfig).GetProperty("ShowAwards").GetBoolean();
        Assert.True(given == !shown || body.Live.Stamp != LiveState.Current.For(user.ToString("N")), "the old switch came with the newest stamp");
    }
}
