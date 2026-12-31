using System.Net;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Microsoft.AspNetCore.Mvc;

namespace JE.Tests.Features.Platform;

// proxy/avatar keeps Seerr's answers in one process-wide cache. Seerr answers one avatar under many
// spellings of its path (letter case, a trailing slash) and a placeholder image for any unknown user
// id, so any signed-in user can ask for as many distinct cache entries as they like.
[Collection("Plugin singleton")]
public class AvatarProxyCacheTests
{
    private static long CachedBytes => SeerrCaches._avatarCache.Sum(e => (long)e.Value.Content.Length);

    private static async Task<int> Fetch(IEnumerable<string> paths, int bytes, IntegrationTransport? seerr = null, bool enabled = true)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.JellyseerrEnabled = enabled;
        f.Plugin.Configuration.JellyseerrUrls = "http://seerr.test";
        seerr ??= Seerr(bytes);
        var controller = (JePlatformController)ApiAssetTests.Controller(typeof(JePlatformController), f.Core, seerr, f.Core.Manager);
        var served = 0;
        foreach (var path in paths)
        {
            if (await controller.ProxyAvatar(path) is not FileContentResult) continue;
            served++;
            // A person's picture is for who is signed in: a cache between the server and the browser keeps none.
            Assert.StartsWith("private,", controller.Response.Headers.CacheControl.ToString());
        }
        return served;
    }

    private static IntegrationTransport Seerr(int bytes) => new((_, _) =>
    {
        var content = new ByteArrayContent(new byte[bytes]);
        content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("image/png");
        return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = content });
    });

    // Answers cached a minute ago, the first the oldest.
    private static void Fill(int count, int from, int bytes)
    {
        var start = DateTime.UtcNow.AddMinutes(-1);
        var content = new byte[bytes];
        foreach (var key in Keys(count, from))
            SeerrCaches._avatarCache[key] = (content, "image/png", "\"etag\"", start.AddMilliseconds(SeerrCaches._avatarCache.Count));
    }

    private static IEnumerable<string> Keys(int count, int from) => Ids(count, from).Select(path => "http://seerr.test|" + path);

    private static IEnumerable<string> Ids(int count, int from = 0) => Enumerable.Range(from, count).Select(i => $"/avatarproxy/{i:x32}");

    [Fact]
    public async Task TheCacheKeepsAtMostFiveHundredAvatarsAndSixtyFourMegabytesNewestFirst()
    {
        SeerrCaches._avatarCache.Clear();
        try
        {
            // 490 small answers from earlier, then thirty over HTTP: the cache fills up and the twenty oldest go.
            Fill(490, 0, 1_024);
            Assert.Equal(30, await Fetch(Ids(30, 490), 1_024));
            Assert.Equal(Keys(500, 20), SeerrCaches._avatarCache.Keys.Order());

            // 500 answers, the newest 63 of them a megabyte each: with one more the 64 megabytes hold no small answer, so
            // all 437 go at once. With another the oldest large one goes.
            SeerrCaches._avatarCache.Clear();
            Fill(437, 0, 1_024);
            Fill(63, 1_000, 1024 * 1024);
            Assert.Equal(1, await Fetch(Ids(1, 1_063), 1024 * 1024));
            Assert.Equal(Keys(64, 1_000), SeerrCaches._avatarCache.Keys.Order());
            Assert.Equal(64L * 1024 * 1024, CachedBytes);
            Assert.Equal(1, await Fetch(Ids(1, 1_064), 1024 * 1024));
            Assert.Equal(Keys(64, 1_001), SeerrCaches._avatarCache.Keys.Order());

            // The newest answers are the ones kept: asking again does not reach Seerr.
            var seerr = Seerr(1024 * 1024);
            Assert.Equal(10, await Fetch(Ids(10, 1_055), 0, seerr));
            Assert.Equal(0, seerr.Calls);
        }
        finally
        {
            SeerrCaches._avatarCache.Clear();
        }
    }

    [Fact]
    public async Task AnAvatarOverTenMegabytesIsNeitherServedNorCached()
    {
        SeerrCaches._avatarCache.Clear();
        try
        {
            Assert.Equal(0, await Fetch(Ids(1), 10 * 1024 * 1024 + 1));
            Assert.Empty(SeerrCaches._avatarCache);
            Assert.Equal(1, await Fetch(Ids(1, 1), 10 * 1024 * 1024));
        }
        finally
        {
            SeerrCaches._avatarCache.Clear();
        }
    }

    // Switched off with its address still saved: neither asked nor answered from the cache.
    [Fact]
    public async Task WithSeerrSwitchedOffNoAvatarIsServed()
    {
        SeerrCaches._avatarCache.Clear();
        try
        {
            using var seerr = Seerr(4);
            Assert.Equal(1, await Fetch(Ids(1), 4, seerr));
            Assert.Equal(0, await Fetch(Ids(2), 4, seerr, enabled: false));
            Assert.Equal(1, seerr.Calls);
        }
        finally { SeerrCaches._avatarCache.Clear(); }
    }

    // The same cases as avatarSource's in tests/frontend/pages/pages-seerr-issue-reply.test.mjs.
    [Theory]
    [InlineData("/avatarproxy/0a1b?v=2", "/avatarproxy/0a1b")]
    [InlineData("avatar/1.png", "/avatar/1.png")]
    [InlineData("/api/v1/avatar/1", "/api/v1/avatar/1")]
    [InlineData("/avatar/a%20b.png", "/avatar/a%20b.png")]
    [InlineData("/avatar/../api/v1/settings", null)]
    [InlineData("/avatar/%2e%2e/api/v1/settings", null)]
    [InlineData("/avatar/.%2E/api/v1/settings", null)]
    [InlineData("/avatar/%252e%252e/api/v1/settings", null)]
    [InlineData("/avatar/a%2f..%2fb", null)]
    [InlineData("/avatar/a%2fb", null)]
    [InlineData("/avatar/a\\b", null)]
    [InlineData("/avatar/a%5cb", null)]
    [InlineData("/avatar/a%0d%0ab", null)]
    [InlineData("/avatar/%c0%ae", null)]
    [InlineData("/api/v1/settings/main", null)]
    [InlineData("/os_logo_square.png", null)]
    [InlineData("//elsewhere.test/avatar/1", null)]
    [InlineData("https://elsewhere.test/avatar/1", null)]
    public async Task OnlySeerrsOwnPicturePathsAreAskedFor(string path, string? asked)
    {
        SeerrCaches._avatarCache.Clear();
        try
        {
            var requests = new List<string>();
            using var image = Seerr(4);
            using var client = image.CreateClient("");
            using var seerr = new IntegrationTransport((request, ct) =>
            {
                requests.Add(request.RequestUri!.AbsoluteUri);
                return client.GetAsync("http://seerr.test/", ct);
            });
            Assert.Equal(asked == null ? 0 : 1, await Fetch([path], 4, seerr));
            Assert.Equal(asked == null ? [] : ["http://seerr.test" + asked], requests);
        }
        finally { SeerrCaches._avatarCache.Clear(); }
    }

    // Seerr answers and then sends nothing more: the time limit covers the picture too, and so does the browser leaving.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task APictureThatStallsEndsWithTheTimeLimitOrTheBrowser(bool browserLeaves)
    {
        SeerrCaches._avatarCache.Clear();
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.JellyseerrEnabled = true;
        f.Plugin.Configuration.JellyseerrUrls = "http://seerr.test";
        using var stall = new StallingBody("image/png");
        using var browser = new CancellationTokenSource();
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        using var seerr = new IntegrationTransport((_, _) => Task.FromResult(stall.Response()));
        var controller = (JePlatformController)ApiAssetTests.Controller(typeof(JePlatformController), f.Core, seerr, f.Core.Manager);
        controller.Clock = clock;
        controller.HttpContext.RequestAborted = browser.Token;
        var answer = controller.ProxyAvatar("/avatarproxy/1");
        await stall.Reading();
        clock.Advance(TimeSpan.FromSeconds(9));
        Assert.Equal(0, stall.Stopped);
        if (browserLeaves) await browser.CancelAsync();
        else clock.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal(1, stall.Stopped);
        if (browserLeaves) Assert.Equal(499, Assert.IsType<StatusCodeResult>(await answer).StatusCode);
        else Assert.Equal(504, Assert.IsType<StatusCodeResult>(await answer).StatusCode);
        Assert.Empty(SeerrCaches._avatarCache);
    }

    // The page asks for a picture that is not there only every ten minutes (client/src/features/shared/helpers.ts), so
    // "not there" is said only when Seerr said it.
    [Theory]
    [InlineData(404, 404)]
    [InlineData(410, 404)]
    [InlineData(429, 502)]
    [InlineData(500, 502)]
    [InlineData(503, 502)]
    [InlineData(null, 502)]
    public async Task ASeerrThatIsAwayIsNotAPersonWithoutAPicture(int? seerrs, int told)
    {
        SeerrCaches._avatarCache.Clear();
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.JellyseerrEnabled = true;
        f.Plugin.Configuration.JellyseerrUrls = "http://seerr.test";
        using var seerr = new IntegrationTransport((_, _) => seerrs is { } status
            ? Task.FromResult(new HttpResponseMessage((HttpStatusCode)status))
            : throw new HttpRequestException("Connection refused"));
        var controller = (JePlatformController)ApiAssetTests.Controller(typeof(JePlatformController), f.Core, seerr, f.Core.Manager);
        Assert.Equal(told, Assert.IsAssignableFrom<StatusCodeResult>(await controller.ProxyAvatar("/avatarproxy/1")).StatusCode);
        Assert.Empty(SeerrCaches._avatarCache);
    }
}
