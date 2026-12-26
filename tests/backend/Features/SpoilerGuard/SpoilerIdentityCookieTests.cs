using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using Microsoft.AspNetCore.Routing;
using Moq;

namespace JE.Tests.Features.SpoilerGuard;

// The web client writes its bare user id into je-spoiler-uid, which no longer picks a user out of a shared address:
// an authenticated response gives that browser the value the server signed for the token's user instead.
[Collection("Plugin singleton")]
public class SpoilerIdentityCookieTests
{
    private static async Task<string> SetCookieAfter(SpoilerIdentityService markers, Guid user, string? cookie, Action<HttpRequest>? how = null)
    {
        var filter = new SpoilerIdentityTagFilter(markers, null!, new NativePosterTagStamper(new NativeClientPolicy(), null!, null!, null!, markers, null!, null!, null!, null!));
        var http = new DefaultHttpContext { User = PrivacyPolicyTests.Principal(user) };
        if (cookie != null) http.Request.Headers.Cookie = "je-spoiler-uid=" + cookie;
        how?.Invoke(http.Request);
        var context = new ActionContext(http, new RouteData(), new ActionDescriptor(), new ModelStateDictionary());
        await filter.OnActionExecutionAsync(new ActionExecutingContext(context, [], new Dictionary<string, object?>(), new object()),
            () => Task.FromResult(new ActionExecutedContext(context, [], new object()) { Result = new OkResult() }));
        return http.Response.Headers.SetCookie.ToString();
    }

    [Fact]
    public async Task ABrowserSendingABareOrForeignValueGetsItsUsersSignedCookie()
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.SpoilerBlurEnabled = true;
        var markers = new SpoilerIdentityService(Mock.Of<IUserManager>(), plugin.Core.Logger, plugin.Core.Paths.Object);
        var alice = Guid.NewGuid();
        var bob = Guid.NewGuid();

        var issued = await SetCookieAfter(markers, alice, alice.ToString("N"));
        Assert.StartsWith("je-spoiler-uid=" + markers.MintCookie(alice) + ";", issued);
        Assert.Contains("path=/", issued);
        Assert.True(markers.TryReadCookie(markers.MintCookie(alice), out var named) && named == alice);

        // Another user's signed value (an account switch the page missed) is replaced as well.
        Assert.StartsWith("je-spoiler-uid=" + markers.MintCookie(alice) + ";", await SetCookieAfter(markers, alice, markers.MintCookie(bob)));
        // The user's own signed value is left alone; a client that sends no cookie (native apps) gets none.
        Assert.Equal(string.Empty, await SetCookieAfter(markers, alice, markers.MintCookie(alice)));
        Assert.Equal(string.Empty, await SetCookieAfter(markers, alice, null));

        // With Spoiler Guard off nothing is issued.
        plugin.Plugin.Configuration.SpoilerBlurEnabled = false;
        Assert.Equal(string.Empty, await SetCookieAfter(markers, alice, alice.ToString("N")));
    }

    [Fact]
    public async Task OverHttpsTheCookieIsNeverSentWithout()
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.SpoilerBlurEnabled = true;
        var markers = new SpoilerIdentityService(Mock.Of<IUserManager>(), plugin.Core.Logger, plugin.Core.Paths.Object);
        var alice = Guid.NewGuid();
        Task<string> Issued(Action<HttpRequest> how) => SetCookieAfter(markers, alice, alice.ToString("N"), how);

        Assert.Contains("; secure", await Issued(request => request.Scheme = "https"));
        // A proxy in front that Jellyfin does not know: the request itself reads as http.
        Assert.Contains("; secure", await Issued(request => { request.Scheme = "http"; request.Headers["X-Forwarded-Proto"] = "https"; }));
        // Several proxies one after the other: the first entry is what the browser used.
        Assert.Contains("; secure", await Issued(request => { request.Scheme = "http"; request.Headers["X-Forwarded-Proto"] = "https, http"; }));
        Assert.Contains("; secure", await Issued(request => { request.Scheme = "http"; request.Headers["X-Forwarded-Proto"] = new(["https", "https"]); }));
        Assert.DoesNotContain("secure", await Issued(request => { request.Scheme = "http"; request.Headers["X-Forwarded-Proto"] = "http, https"; }));
        // On a plain http address a browser would drop such a cookie.
        Assert.DoesNotContain("secure", await Issued(request => request.Scheme = "http"));
        Assert.DoesNotContain("secure", await Issued(request => { request.Scheme = "http"; request.Headers["X-Forwarded-Proto"] = "http"; }));
        // The same address in front of a proxy that itself asks Jellyfin over https.
        Assert.DoesNotContain("secure", await Issued(request => { request.Scheme = "https"; request.Headers["X-Forwarded-Proto"] = "http"; }));
    }

    [Fact]
    public void OnlyTheExactSignedValueReadsAsItsUser()
    {
        using var plugin = new ApiPluginFixture();
        var markers = new SpoilerIdentityService(Mock.Of<IUserManager>(), plugin.Core.Logger, plugin.Core.Paths.Object);
        var alice = Guid.NewGuid();
        var signed = markers.MintCookie(alice);
        Assert.Matches("^[0-9a-f]{32}\\.[0-9a-f]{32}$", signed);
        Assert.True(markers.TryReadCookie(signed.ToUpperInvariant(), out var named));
        Assert.Equal(alice, named);
        foreach (var forged in new[] { alice.ToString("N"), alice.ToString(), alice.ToString("N") + ".", signed[..^1] + (signed[^1] == '0' ? '1' : '0'),
                     signed + "0", Guid.NewGuid().ToString("N") + signed[32..], Guid.Empty.ToString("N") + signed[32..], "", "." })
        {
            Assert.False(markers.TryReadCookie(forged, out var none), forged);
            Assert.Equal(Guid.Empty, none);
        }
    }

    /// <summary>Anyone can send a cookie with a request for a picture: what it names takes no memory.</summary>
    [Fact]
    public void ACookieNobodyWasGivenIsNotRemembered()
    {
        using var plugin = new ApiPluginFixture();
        var markers = new SpoilerIdentityService(Mock.Of<IUserManager>(), plugin.Core.Logger, plugin.Core.Paths.Object);
        for (var n = 0; n < 10_000; n++) Assert.False(markers.TryReadCookie($"{Guid.NewGuid():N}.{n:x32}", out _));
        Assert.Equal(0, markers.CookiesRememberedForTest);

        // Read after a restart, before anything was minted.
        var alice = Guid.NewGuid();
        Assert.True(new SpoilerIdentityService(Mock.Of<IUserManager>(), plugin.Core.Logger, plugin.Core.Paths.Object).TryReadCookie(markers.MintCookie(alice), out var named));
        Assert.Equal(alice, named);
        Assert.Equal(1, markers.CookiesRememberedForTest);
    }
}
