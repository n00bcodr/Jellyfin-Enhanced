using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;
using System.Reflection;
using System.Text;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Assets;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;
using Microsoft.AspNetCore.Mvc;

namespace JE.Tests;

// canopy K1: GET /JellyfinEnhanced/bundle.js(.map) on the wire: pre-compressed br or gzip per Accept-Encoding,
// Vary: Accept-Encoding, a strong ETag per representation and 304 for a matching If-None-Match. The decoded body is
// always the identity body, byte for byte.
[Collection("Plugin singleton")]
public class BundleServingTests(BundleServingTests.FirstLoads first) : IClassFixture<BundleServingTests.FirstLoads>
{
    // What happens when bundle.js is asked for right after a server start, once and before any other test here: the tests
    // after it read the same bundle, as one server would serve it.
    public sealed class FirstLoads : IAsyncLifetime
    {
        internal ServedBundle Bundle { get; private set; } = null!;
        internal HttpStatusCode[] Statuses { get; private set; } = [];
        internal bool BuiltTheMap { get; private set; }

        public async Task InitializeAsync()
        {
            using var fixture = new ApiPluginFixture();
            using var server = BundleServer.Create(fixture);
            using var client = server.CreateClient();
            // Drop whatever an earlier test cached under the plugin's key, so the first request below builds the bundle.
            typeof(ClientScriptBundle).GetField("_cached", BindingFlags.Static | BindingFlags.NonPublic)!.SetValue(null, null);
            var key = fixture.Plugin.ScriptCacheKey;
            var statuses = new List<HttpStatusCode>();
            foreach (var accept in new[] { "gzip", "gzip, deflate, br, zstd", null })
            {
                using var script = await Get(client, "/JellyfinEnhanced/bundle.js", accept);
                statuses.Add(script.StatusCode);
                WithoutBackgroundUpgrade(ClientScriptBundle.GetServedBundle(key, rebuild: false, fixture.Core.Logger));
            }

            Statuses = [.. statuses];
            Bundle = ClientScriptBundle.GetServedBundle(key, rebuild: false, fixture.Core.Logger);
            BuiltTheMap = Bundle.Map.IsValueCreated;
        }

        public Task DisposeAsync() => Task.CompletedTask;
    }

    private static byte[] Decode(byte[] body, string? encoding)
    {
        if (encoding == null) return body;
        using var input = new MemoryStream(body);
        using Stream decoder = encoding == "br" ? new BrotliStream(input, CompressionMode.Decompress) : new GZipStream(input, CompressionMode.Decompress);
        using var output = new MemoryStream();
        decoder.CopyTo(output);
        return output.ToArray();
    }

    // The first brotli answer starts a quality-11 recompression in the background: nine seconds of CPU for the whole
    // bundle, which no request waits for. BrotliIsUpgradedInTheBackground... covers it with a small script; the tests
    // over HTTP switch it off for the bundle they are about to read, so its brotli representation also stays the same.
    private static ServedBundle WithoutBackgroundUpgrade(ServedBundle bundle)
    {
        typeof(ServedFile).GetField("_upgradeBrotli", BindingFlags.Instance | BindingFlags.NonPublic)!.SetValue(bundle.Script, false);
        return bundle;
    }

    private static async Task<HttpResponseMessage> Get(HttpClient client, string path, string? acceptEncoding = null, string? ifNoneMatch = null)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, path);
        if (acceptEncoding != null) request.Headers.TryAddWithoutValidation("Accept-Encoding", acceptEncoding);
        if (ifNoneMatch != null) request.Headers.TryAddWithoutValidation("If-None-Match", ifNoneMatch);
        return await client.SendAsync(request);
    }

    [Theory]
    [InlineData("/JellyfinEnhanced/bundle.js", "application/javascript")]
    [InlineData("/JellyfinEnhanced/bundle.js.map", "application/json")]
    // Upstream abcaa16d: a set of component groups is served the same way.
    [InlineData("/JellyfinEnhanced/bundle.js?g=core,tags", "application/javascript")]
    [InlineData("/JellyfinEnhanced/bundle.js.map?g=core,tags", "application/json")]
    public async Task EachEncodingDecodesToTheIdentityBodyWithItsOwnValidator(string path, string mime)
    {
        using var fixture = new ApiPluginFixture();
        using var server = BundleServer.Create(fixture);
        using var client = server.CreateClient();
        var key = fixture.Plugin.ScriptCacheKey;
        WithoutBackgroundUpgrade(path.Contains("?g=", StringComparison.Ordinal)
            ? ClientScriptBundle.GetServedGroupBundle(key, ClientScriptBundle.ParseGroupRequest("core,tags")!, rebuild: false, fixture.Core.Logger)
            : ClientScriptBundle.GetServedBundle(key, rebuild: false, fixture.Core.Logger));
        using var identity = await Get(client, path);
        Assert.Equal(HttpStatusCode.OK, identity.StatusCode);
        var plain = await identity.Content.ReadAsByteArrayAsync();
        var tags = new Dictionary<string, HashSet<string>>();
        // One choice between the encodings serves every path: the plain script asks for it in every way a header can.
        var headers = new (string?, string?)[]
        {
            (null, null), ("gzip, deflate, br, zstd", "br"), ("gzip", "gzip"), ("identity", null), ("br;q=0, gzip", "gzip"),
            ("br;q=0.5, gzip;q=0.8", "gzip"), ("*", "br"), ("gzip;q=0, br;q=0", null), ("x-gzip", "gzip"),
        };
        foreach (var (accept, expected) in path == "/JellyfinEnhanced/bundle.js" ? headers : headers[..3])
        {
            using var response = await Get(client, path, accept);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal(mime, response.Content.Headers.ContentType!.MediaType);
            Assert.Equal(expected, response.Content.Headers.ContentEncoding.SingleOrDefault());
            Assert.Contains("Accept-Encoding", response.Headers.Vary);
            Assert.Equal("public, max-age=31536000, immutable", response.Headers.CacheControl!.ToString());
            var etag = response.Headers.ETag!;
            Assert.False(etag.IsWeak);
            var body = await response.Content.ReadAsByteArrayAsync();
            Assert.Equal(plain, Decode(body, expected));
            if (expected != null) Assert.True(body.Length < plain.Length / 3, $"{accept}: {body.Length} of {plain.Length} bytes");
            (tags.TryGetValue(expected ?? "identity", out var set) ? set : tags[expected ?? "identity"] = new HashSet<string>()).Add(etag.Tag);
        }
        // A validator belongs to one representation, never shared between encodings.
        Assert.Equal(3, tags.Count);
        Assert.Equal(tags.Values.Sum(t => t.Count), tags.Values.SelectMany(t => t).Distinct().Count());
    }

    // Upstream abcaa16d: the g query parameter reaches the action; an unknown, repeated or empty-item group list is
    // 404, and without g (or with an empty one) the whole manifest is served as before.
    [Theory]
    [InlineData("/JellyfinEnhanced/bundle.js?g=core", HttpStatusCode.OK, "window.__JE_BUNDLES")]
    [InlineData("/JellyfinEnhanced/bundle.js?g=tags,core&v=1", HttpStatusCode.OK, "[\"tags\"]")]
    [InlineData("/JellyfinEnhanced/bundle.js?g=nope", HttpStatusCode.NotFound, null)]
    [InlineData("/JellyfinEnhanced/bundle.js?g=core,core", HttpStatusCode.NotFound, null)]
    [InlineData("/JellyfinEnhanced/bundle.js?g=core,", HttpStatusCode.NotFound, null)]
    [InlineData("/JellyfinEnhanced/bundle.js.map?g=nope", HttpStatusCode.NotFound, null)]
    [InlineData("/JellyfinEnhanced/bundle.js?v=1", HttpStatusCode.OK, "window.__JE_BUNDLE_MODULES")]
    public async Task TheGroupParameterSelectsGroupsOrIsRefused(string path, HttpStatusCode status, string? marker)
    {
        using var fixture = new ApiPluginFixture();
        using var server = BundleServer.Create(fixture);
        using var client = server.CreateClient();
        using var response = await Get(client, path);
        Assert.Equal(status, response.StatusCode);
        if (marker != null) Assert.Contains(marker, Encoding.UTF8.GetString(await response.Content.ReadAsByteArrayAsync()));
    }

    // A TV whose browser cannot read today's JavaScript asks for the old copies (JellyfinEnhanced.BuildScriptTag). They come from the
    // same addresses with a mark, so whatever keeps an answer on the way keeps the two apart, and nobody else gets one.
    [Theory]
    [InlineData("/JellyfinEnhanced/script?v=OWN", "js/plugin.js")]
    [InlineData("/JellyfinEnhanced/js/contracts/bootstrap.js?v=OWN", "js/contracts/bootstrap.js")]
    [InlineData("/JellyfinEnhanced/js/core/navigation.js?v=OWN", "js/core/navigation.js")]
    [InlineData("/JellyfinEnhanced/bundle.js?g=core&v=OWN", "js/core/navigation.js")]
    [InlineData("/JellyfinEnhanced/bundle.js?v=OWN", "js/core/navigation.js")]
    public async Task AnOldBrowserGetsTheCopyInOlderJavaScriptAndNobodyElse(string path, string script)
    {
        using var fixture = new ApiPluginFixture();
        using var server = BundleServer.Create(fixture);
        using var client = server.CreateClient();
        path = path.Replace("OWN", fixture.Plugin.ScriptCacheKey, StringComparison.Ordinal);
        string Embedded(string folder)
        {
            using var reader = new StreamReader(PackedResources.Open(typeof(JePlatformController).Assembly, $"Jellyfin.Plugin.JellyfinEnhanced.{folder}{script.Replace('/', '.')}")!);
            return reader.ReadToEnd().Trim();
        }

        async Task<(string Text, string Kept)> Ask(string address)
        {
            using var response = await Get(client, address);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal("application/javascript", response.Content.Headers.ContentType!.MediaType);
            return (Encoding.UTF8.GetString(await response.Content.ReadAsByteArrayAsync()), response.Headers.CacheControl!.ToString());
        }

        var today = await Ask(path);
        var old = await Ask(path + "&old=1");
        Assert.Contains(Embedded("old."), old.Text, StringComparison.Ordinal);
        Assert.DoesNotContain("sourceMappingURL", old.Text, StringComparison.Ordinal);
        // A cache on the way may leave out the query: it keeps none of these, or everybody behind it would get them.
        Assert.Equal(("public, max-age=31536000, immutable", "max-age=31536000, private, immutable"), (today.Kept, old.Kept));
        Assert.DoesNotContain(Embedded("old."), today.Text, StringComparison.Ordinal);
        foreach (var other in new[] { "&old=0", "&old=true", "&old=", "&old=1&old=1", "&old=1%20" }) Assert.Equal(today, await Ask(path + other));
    }

    // Nobody signs in to ask. Asked for in turn, neither copy is put together again, and the old one counts like any other combination.
    [Fact]
    public void BothCopiesAreKeptAndCounted()
    {
        using var fixture = new ApiPluginFixture();
        LimitsGoBy(new VirtualClock(DateTimeOffset.UnixEpoch));
        try
        {
            var key = fixture.Plugin.ScriptCacheKey;
            ServedBundle Whole(bool old) => ClientScriptBundle.GetServedBundle(key, rebuild: false, fixture.Core.Logger, "somebody", old);
            ServedBundle Groups(bool old) => ClientScriptBundle.GetServedGroupBundle(key, ["core"], rebuild: false, fixture.Core.Logger, "somebody", old);
            foreach (var ask in new[] { Whole, Groups })
            {
                var (today, old) = (ask(false), ask(true));
                Assert.NotSame(today, old);
                for (var i = 0; i < 3; i++)
                {
                    Assert.Same(today, ask(false));
                    Assert.Same(old, ask(true));
                }
            }

            var combinations = ClientScriptBundle.GetComponentGroups().Skip(1).Select(group => group.Id).ToArray();
            var made = 0;
            Assert.Throws<ClientScriptBundle.TooManyCombinationsException>(() =>
            {
                for (var i = 0; i < 10_000; i++, made++)
                {
                    ClientScriptBundle.GetServedGroupBundle("another", ClientScriptBundle.ParseGroupRequest(string.Join(',', combinations.Where((_, bit) => (i / 2 + 1 >> bit & 1) == 1)))!, rebuild: true, fixture.Core.Logger, "somebody", old: i % 2 == 1);
                }
            });
            Assert.InRange(made, 1, 300);
        }
        finally
        {
            LimitsGoBy(TimeProvider.System);
        }
    }

    // One missing script would be one feature less on such a TV, and one in today's JavaScript all of them.
    [Fact]
    public void EveryScriptOfAPageHasAnOldCopy()
    {
        var names = PackedResources.Names(typeof(JePlatformController).Assembly).ToHashSet(StringComparer.Ordinal);
        const string Twins = "Jellyfin.Plugin.JellyfinEnhanced.min.js.";
        var twins = names.Where(name => name.StartsWith(Twins, StringComparison.Ordinal) && name.EndsWith(".js", StringComparison.Ordinal)).ToArray();
        Assert.True(twins.Length > 200, $"{twins.Length} twins");
        Assert.All(twins, name => Assert.Contains(name.Replace(".min.js.", ".old.js.", StringComparison.Ordinal), names));
    }

    // A page from before an update asks with its own build's key: no script of this build fits it, so it gets the few
    // lines that bring it up to date (OtherBuildScript), also for a file or group that is no more. They are kept by nobody.
    [Theory]
    [InlineData("/JellyfinEnhanced/script", true)]
    [InlineData("/JellyfinEnhanced/js/core/navigation.js", false)]
    [InlineData("/JellyfinEnhanced/js/jellyseerr/gone.js", false)]
    [InlineData("/JellyfinEnhanced/bundle.js?g=core", false)]
    [InlineData("/JellyfinEnhanced/bundle.js?g=gone", false)]
    [InlineData("/JellyfinEnhanced/bundle.js", false)]
    public async Task AScriptAskedForWithAnotherBuildsKeyIsTheOneThatRenewsThePage(string path, bool first)
    {
        using var fixture = new ApiPluginFixture();
        using var server = BundleServer.Create(fixture);
        using var client = server.CreateClient();
        var own = Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced.Instance!.ScriptCacheKey;
        foreach (var key in new[] { "12.19.0.0-638000000000000001", "12.9.0.0" })
        {
            using var response = await Get(client, path + (path.Contains('?') ? '&' : '?') + "v=" + key);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal("application/javascript", response.Content.Headers.ContentType!.MediaType);
            Assert.Equal("no-store", response.Headers.CacheControl!.ToString());
            var script = await response.Content.ReadAsStringAsync();
            Assert.EndsWith($"(\"{own}\", {(first ? "true" : "false")});\n", script);
            Assert.DoesNotContain(key, script);
            Assert.True(script.Length < 1250, $"{script.Length} characters");
        }
    }

    // Its own key, no key and what no build ever sent are answered as before; what is no script is, too, but not kept
    // under an address that belongs to another build.
    [Theory]
    [InlineData("/JellyfinEnhanced/js/core/navigation.js", "v=OWN", "public, max-age=31536000, immutable")]
    [InlineData("/JellyfinEnhanced/js/core/navigation.js", "", "public, max-age=31536000, immutable")]
    [InlineData("/JellyfinEnhanced/js/core/navigation.js", "v=1766500000000", "public, max-age=31536000, immutable")]
    [InlineData("/JellyfinEnhanced/js/core/navigation.js", "v=12.19.0.0-1%22)//", "public, max-age=31536000, immutable")]
    [InlineData("/JellyfinEnhanced/script", "v=OWN", "public, max-age=31536000, immutable")]
    [InlineData("/JellyfinEnhanced/js/component-groups.json", "v=12.19.0.0-1", "no-store")]
    [InlineData("/JellyfinEnhanced/Configuration/jeAdmin.js", "v=12.19.0.0-1", "no-store")]
    [InlineData("/JellyfinEnhanced/Configuration/jeAdmin.css", "v=OWN", "public, max-age=31536000, immutable")]
    public async Task EverythingElseIsAnsweredAsBefore(string path, string query, string cacheControl)
    {
        using var fixture = new ApiPluginFixture();
        using var server = BundleServer.Create(fixture);
        using var client = server.CreateClient();
        var own = Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced.Instance!.ScriptCacheKey;
        using var response = await Get(client, $"{path}?{query.Replace("OWN", own)}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(cacheControl, response.Headers.CacheControl!.ToString());
        var body = await response.Content.ReadAsByteArrayAsync();
        if (response.Content.Headers.ContentEncoding.Count == 0) Assert.DoesNotContain("__JE_OTHER_BUILD) return", Encoding.UTF8.GetString(body));
        Assert.True(body.Length > 1200, $"{body.Length} bytes");
    }

    // Not looked up again: with a new DLL in place and the old build still running, that one's scripts would go out under
    // the new key, and stay in the browsers after the restart.
    [Fact]
    public void TheKeyIsReadOnce()
    {
        using var fixture = new ApiPluginFixture();
        Assert.Same(fixture.Plugin.ScriptCacheKey, fixture.Plugin.ScriptCacheKey);
    }

    [Fact]
    public async Task DevModeAnswersAnyKeyWithTheScript()
    {
        using var fixture = new ApiPluginFixture();
        using var server = BundleServer.Create(fixture);
        using var client = server.CreateClient();
        Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced.Instance!.Configuration.DevMode = true;
        using var response = await Get(client, "/JellyfinEnhanced/script?v=12.19.0.0-1");
        Assert.Equal("no-store", response.Headers.CacheControl!.ToString());
        Assert.True((await response.Content.ReadAsByteArrayAsync()).Length > 5000);
    }

    [Fact]
    public async Task MatchingIfNoneMatchGets304ForTheSameRepresentationOnly()
    {
        using var fixture = new ApiPluginFixture();
        using var server = BundleServer.Create(fixture);
        using var client = server.CreateClient();
        using var gzip = await Get(client, "/JellyfinEnhanced/bundle.js", "gzip");
        var tag = gzip.Headers.ETag!.Tag;
        using var notModified = await Get(client, "/JellyfinEnhanced/bundle.js", "gzip", tag);
        Assert.Equal(HttpStatusCode.NotModified, notModified.StatusCode);
        Assert.Empty(await notModified.Content.ReadAsByteArrayAsync());
        Assert.Equal(tag, notModified.Headers.ETag!.Tag);
        Assert.Contains("Accept-Encoding", notModified.Headers.Vary);
        using var weak = await Get(client, "/JellyfinEnhanced/bundle.js", "gzip", $"\"other\", W/{tag}");
        Assert.Equal(HttpStatusCode.NotModified, weak.StatusCode);
        // The gzip tag does not validate the identity representation.
        using var identity = await Get(client, "/JellyfinEnhanced/bundle.js", null, tag);
        Assert.Equal(HttpStatusCode.OK, identity.StatusCode);
        Assert.NotEqual(tag, identity.Headers.ETag!.Tag);
    }

    // Anybody may ask for the two files of the settings page, too. They are put together once, packed once, and not sent again
    // to a browser that has them. Behind the first answer they are packed smaller for the next browser, as the scripts of the pages are.
    [Theory]
    [InlineData("/JellyfinEnhanced/Configuration/jeAdmin.js", "_adminScript")]
    [InlineData("/JellyfinEnhanced/Configuration/jeAdmin.css", "_adminStylesheet")]
    public async Task TheSettingsPagesFilesArePackedAndNotSentAgain(string path, string keptIn)
    {
        using var fixture = new ApiPluginFixture();
        using var server = BundleServer.Create(fixture);
        using var client = server.CreateClient();
        var kept = typeof(JePlatformController).GetField(keptIn, BindingFlags.Static | BindingFlags.NonPublic)!;
        kept.SetValue(null, null);
        LimitsGoBy(TimeProvider.System);
        await _upgrades.WaitAsync();
        try
        {
            using var identity = await Get(client, path);
            var plain = await identity.Content.ReadAsByteArrayAsync();
            foreach (var encoding in new[] { "br", "gzip" })
            {
                using var packed = await Get(client, path, encoding);
                Assert.Equal(encoding, packed.Content.Headers.ContentEncoding.SingleOrDefault());
                Assert.Contains("Accept-Encoding", packed.Headers.Vary);
                Assert.Equal(plain, Decode(await packed.Content.ReadAsByteArrayAsync(), encoding));
                using var again = await Get(client, path, encoding, packed.Headers.ETag!.Tag);
                Assert.Equal(HttpStatusCode.NotModified, again.StatusCode);
                Assert.Empty(await again.Content.ReadAsByteArrayAsync());
            }
        }
        finally
        {
            _upgrades.Release();
        }

        var file = (ServedFile)kept.GetValue(null)!;
        var first = file.Brotli.Bytes;
        await file.BrotliUpgrade;
        Assert.InRange(file.Brotli.Bytes.Length, 1, first.Length - 1);
        Assert.Equal(file.Identity.Bytes, Decode(file.Brotli.Bytes, "br"));
    }

    [Fact]
    public void TheSettingsPagesFilesArePutTogetherOnceAndAnewInDevMode()
    {
        using var fixture = new ApiPluginFixture();
        // The answer holds the kept file itself, not one made for this request.
        byte[] Body(Func<JePlatformController, ActionResult> action) => Assert.IsType<FileContentResult>(action(ApiAssetTests.Controller(fixture.Core))).FileContents;

        foreach (var action in new Func<JePlatformController, ActionResult>[] { c => c.GetAdminScript(), c => c.GetAdminStylesheet() })
        {
            var kept = Body(action);
            Assert.Same(kept, Body(action));
            fixture.Plugin.Configuration.DevMode = true;
            Assert.NotSame(kept, Body(action));
            fixture.Plugin.Configuration.DevMode = false;
        }
    }

    // perf-runtime: bundle.js.map (about 11 MB, built by parsing two embedded maps per module) is built when it is first
    // requested. Serving bundle.js must not build it: the first page load after every server start waited for that
    // build (385 ms against upstream's 71 ms for the first bundle.js), and every server then kept the map in memory
    // although only a browser with developer tools open ever asks for it.
    [Fact]
    public async Task ServingTheScriptDoesNotBuildTheSourceMap()
    {
        using var fixture = new ApiPluginFixture();
        using var server = BundleServer.Create(fixture);
        using var client = server.CreateClient();
        // The first requests for the script after the bundle was dropped: gzip, br, identity.
        Assert.Equal([HttpStatusCode.OK, HttpStatusCode.OK, HttpStatusCode.OK], first.Statuses);
        var key = Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced.Instance!.ScriptCacheKey;
        var bundle = first.Bundle;
        Assert.False(first.BuiltTheMap, "GET /JellyfinEnhanced/bundle.js built the source map.");
        using var map = await Get(client, "/JellyfinEnhanced/bundle.js.map", "gzip");
        Assert.Equal(HttpStatusCode.OK, map.StatusCode);
        Assert.True(bundle.Map.IsValueCreated);
        Assert.Same(bundle, ClientScriptBundle.GetServedBundle(key, rebuild: false, fixture.Core.Logger));
        Assert.Same(bundle.SourceMap, bundle.SourceMap);
    }

    /// <summary>Gives the limits, which the tests share with everything else in this process, a clock, and forgets who asked: on one that a test moves, a slow machine cannot start a new minute in the middle.</summary>
    private static T LimitsGoBy<T>(T clock) where T : TimeProvider
    {
        foreach (var limit in new[] { typeof(ClientScriptBundle), typeof(ServedFile) }.SelectMany(type => type.GetFields(BindingFlags.Static | BindingFlags.NonPublic))
            .Where(field => field.FieldType == typeof(CallerBudget))) ((CallerBudget)limit.GetValue(null)!).Clock = clock;
        return clock;
    }

    /// <summary>Held, no slow recompression starts: as if one ran already.</summary>
    private static readonly SemaphoreSlim _upgrades = (SemaphoreSlim)typeof(ServedFile).GetField("ProcessUpgradeGate", BindingFlags.Static | BindingFlags.NonPublic)!.GetValue(null)!;

    // A browser's developer tools ask for the maps without a sign-in, so anybody can. All of them are 17 MB, read out of 380 files in a second.
    // The last two stay ready; there is an end to making others, and a page with every script of JE does not come near it.
    [Fact]
    public async Task MapsAreNotMadeOverAndOverForWhoeverAsks()
    {
        using var fixture = new ApiPluginFixture();
        using var server = BundleServer.Create(fixture, "192.0.2.1");
        using var client = server.CreateClient();
        var made = new HashSet<object>(ReferenceEqualityComparer.Instance);
        var kept = (BoundedMap<string, Lazy<ServedFile>>)typeof(ClientScriptBundle).GetField("_groupMaps", BindingFlags.Static | BindingFlags.NonPublic)!.GetValue(null)!;
        var groups = ClientScriptBundle.GetComponentGroups().Where(group => group.Scripts.Count is > 0 and < 8).TakeLast(3).ToArray();
        int asked = 0, scripts = 0;
        var clock = LimitsGoBy(new VirtualClock(DateTimeOffset.UnixEpoch));
        try
        {
            for (; asked < 600; asked++)
            {
                using var map = await Get(client, $"/JellyfinEnhanced/bundle.js.map?g={groups[asked % 3].Id}", "br");
                if (map.StatusCode != HttpStatusCode.OK)
                {
                    Assert.Equal((HttpStatusCode.TooManyRequests, "60"), (map.StatusCode, map.Headers.RetryAfter?.ToString()));
                    break;
                }

                if (made.Add(kept.ToList()[0].Value)) scripts += groups[asked % 3].Scripts.Count;
            }

            Assert.True(asked < 600, $"{asked} questions of one visitor, {made.Count} maps made");
            // Room for the maps of every script twice over.
            Assert.InRange(scripts, 2 * ClientScriptBundle.GetComponentScripts().Count, 500);
            // The two that are kept go out as before, and so does every script.
            foreach (var group in new[] { groups[(asked + 1) % 3], groups[(asked + 2) % 3] })
            {
                using var map = await Get(client, $"/JellyfinEnhanced/bundle.js.map?g={group.Id}");
                Assert.Equal(HttpStatusCode.OK, map.StatusCode);
            }

            foreach (var group in groups)
            {
                using var script = await Get(client, $"/JellyfinEnhanced/bundle.js?g={group.Id}", "br");
                Assert.Equal(HttpStatusCode.OK, script.StatusCode);
            }

            // Somebody else has a share of their own.
            using var elsewhere = BundleServer.Create(fixture, "192.0.2.2");
            using var other = elsewhere.CreateClient();
            using var theirs = await Get(other, $"/JellyfinEnhanced/bundle.js.map?g={groups[asked % 3].Id}");
            Assert.Equal(HttpStatusCode.OK, theirs.StatusCode);
            // Dev mode keeps nothing, the map of all scripts included.
            fixture.Plugin.Configuration.DevMode = true;
            using (var whole = await Get(client, "/JellyfinEnhanced/bundle.js.map")) Assert.Equal(HttpStatusCode.TooManyRequests, whole.StatusCode);
            fixture.Plugin.Configuration.DevMode = false;
            // The other visitor's pushed one of the two out. A minute later it comes again.
            foreach (var expected in new[] { HttpStatusCode.TooManyRequests, HttpStatusCode.OK })
            {
                using var again = await Get(client, $"/JellyfinEnhanced/bundle.js.map?g={groups[(asked + 1) % 3].Id}");
                Assert.Equal(expected, again.StatusCode);
                clock.Advance(TimeSpan.FromMinutes(1));
            }
        }
        finally
        {
            LimitsGoBy(TimeProvider.System);
        }
    }

    // Any set of groups is a script of its own, and anybody can ask for sets that no page has. A few are packed as small as a page can wait for: a visit
    // to every page needs twelve. The rest is packed in a tenth of the time, so nobody behind the same address goes without a script.
    [Fact]
    public async Task MadeUpMixesArePackedQuicklyAndEveryPageStillGetsItsScripts()
    {
        using var fixture = new ApiPluginFixture();
        using var server = BundleServer.Create(fixture, "192.0.2.1");
        using var client = server.CreateClient();
        // Six middling groups are 63 mixes, with "tags" in front another 63.
        var groups = ClientScriptBundle.GetComponentGroups();
        var some = groups.Where(group => group.Id != "tags" && group.Scripts.Count is > 4 and < 9).Take(6).Select(group => group.Id).ToArray();
        string Mix(int number) => string.Join(',', some.Where((_, bit) => (number >> bit & 1) == 1).Append(number > 63 ? "tags" : null).OfType<string>());
        async Task<bool> Small(HttpClient visitor, string mix)
        {
            using var response = await Get(visitor, $"/JellyfinEnhanced/bundle.js?g={mix}", "br");
            Assert.Equal((HttpStatusCode.OK, "br"), (response.StatusCode, response.Content.Headers.ContentEncoding.Single()));
            var body = await response.Content.ReadAsByteArrayAsync();
            var script = Decode(body, "br");
            foreach (var id in mix.Split(',')) Assert.Contains($"[\"{id}\"] = {{ total: {groups.Single(group => group.Id == id).Scripts.Count},", Encoding.UTF8.GetString(script));
            // The levels up to 4 leave a script a tenth larger.
            var quick = new byte[BrotliEncoder.GetMaxCompressedLength(script.Length)];
            Assert.True(BrotliEncoder.TryCompress(script, quick, out var written, 4, 22));
            return body.Length < written;
        }

        // The slow recompression is for another test.
        await _upgrades.WaitAsync();
        var clock = LimitsGoBy(new VirtualClock(DateTimeOffset.UnixEpoch));
        try
        {
            var small = new List<bool>();
            for (var number = 1; number < 127; number++) small.Add(await Small(client, Mix(number)));
            Assert.True(small.Take(25).All(packed => packed), "a visit to every page is packed small");
            Assert.InRange(small.Count(packed => packed), 25, 60);
            // Somebody at another address has a share of their own.
            using var elsewhere = BundleServer.Create(fixture, "192.0.2.2");
            using var other = elsewhere.CreateClient();
            Assert.True(await Small(other, Mix(126)));

            // There is an end to those as well. A page then takes its scripts one by one (bootstrap-loader-groups.test.mjs): they, what is known and the script of everything still come.
            while (ClientScriptBundle.NewCombinations.TryUse("192.0.2.1", out _))
            {
            }

            using (var refused = await Get(client, $"/JellyfinEnhanced/bundle.js?g={Mix(125)}", "br")) Assert.Equal((HttpStatusCode.TooManyRequests, "60"), (refused.StatusCode, refused.Headers.RetryAfter?.ToString()));
            foreach (var path in new[] { "bundle.js?g=" + Mix(126), "bundle.js", "js/" + groups[0].Scripts[0] })
            {
                using var script = await Get(client, "/JellyfinEnhanced/" + path, "gzip");
                Assert.Equal(HttpStatusCode.OK, script.StatusCode);
            }

            // In dev mode, where no page asks for it, the script of everything is made each time.
            fixture.Plugin.Configuration.DevMode = true;
            using (var whole = await Get(client, "/JellyfinEnhanced/bundle.js")) Assert.Equal(HttpStatusCode.TooManyRequests, whole.StatusCode);
            fixture.Plugin.Configuration.DevMode = false;
            // A minute later the page has its share again.
            clock.Advance(TimeSpan.FromMinutes(1));
            Assert.True(await Small(client, Mix(125)));
        }
        finally
        {
            _upgrades.Release();
            LimitsGoBy(TimeProvider.System);
        }
    }

    // perf-runtime: every module function runs exactly once, at boot. Parenthesized, V8 compiles it with the script
    // (off the main thread while the script streams in); bare, it was compiled lazily on the main thread at its call,
    // which the CPU profile showed as about 7 ms of every page load.
    [Fact]
    public void EveryModuleFunctionIsParenthesizedSoItIsCompiledWithTheScript()
    {
        var lines = Encoding.UTF8.GetString(WholeBundle.Script).Split('\n');
        var opened = 0;
        for (var i = 0; i < lines.Length; i++)
        {
            if (!lines[i].StartsWith("/* ---- js/", StringComparison.Ordinal)) continue;
            Assert.Equal("(function () {", lines[i + 1]);
            opened++;
        }

        Assert.Equal(ClientScriptBundle.GetComponentScripts().Count, opened);
        Assert.Equal(opened, lines.Count(line => line == "}),"));
        Assert.DoesNotContain("function () {", lines);
    }

    [Fact]
    public void ModuleMissingFromTheAssemblyBecomesAParenthesisedFunctionThatReportsIt()
    {
        using var fixture = new CoreFixture();
        var writerType = typeof(ClientScriptBundle).GetNestedType("ScriptWriter", System.Reflection.BindingFlags.NonPublic)!;
        var writer = Activator.CreateInstance(writerType, 1024, false)!;
        writerType.GetMethod("AppendModule")!.Invoke(writer, new object[] { typeof(ClientScriptBundle).Assembly, "enhanced/not-embedded.js", fixture.Logger });
        var text = writer.ToString();
        Assert.Equal(
            "/* ---- js/enhanced/not-embedded.js (missing) ---- */\n"
            + "(function () { console.error(\"\\uD83E\\uDEBC Jellyfin Enhanced: Failed to load script 'enhanced/not-embedded.js' (not found in bundle)\"); }),\n",
            text);
        // Two lines and no source-map section, as before: the stub maps to no original file.
        Assert.Equal(2, (int)writerType.GetProperty("Line")!.GetValue(writer)!);
        Assert.Empty((System.Collections.IEnumerable)writerType.GetProperty("Sections")!.GetValue(writer)!);
    }

    // Browsers keep a script's source text for the life of the page, at one byte per character only while every
    // character is within Latin-1: each group alone, all of them together, and the whole-manifest route.
    [Fact]
    public void EveryBundleHoldsOnlyLatin1SoBrowsersKeepOneByteSource()
    {
        using var fixture = new CoreFixture();
        var ids = ClientScriptBundle.GetComponentGroups().Select(g => g.Id).ToArray();
        foreach (var wanted in ids.Select(id => new[] { id }).Append(ids).Append(null))
        {
            var bundle = wanted == null ? ClientScriptBundle.BuildUncached("latin1-check", fixture.Logger) : ClientScriptBundle.GetGroupBundle("latin1-check", wanted, true, fixture.Logger);
            Assert.True(Encoding.UTF8.GetString(bundle.Script).AsSpan().IndexOfAnyExceptInRange('\u0000', '\u00FF') < 0,
                $"bundle.js?g={string.Join(',', wanted ?? [])} holds a character above U+00FF");
        }
    }

    [Fact]
    public async Task BrotliIsUpgradedInTheBackgroundToASmallerBodyWithANewValidator()
    {
        using var fixture = new CoreFixture();
        var script = Encoding.UTF8.GetBytes(string.Concat(Enumerable.Range(0, 2000).Select(i => $"function f{i % 977}() {{ return '{i % 131}'; }}\n")));
        using var gate = new SemaphoreSlim(1, 1);
        var file = new ServedFile(script, ServedFile.ScriptLevels, upgradeBrotli: true, fixture.Logger, gate);
        var first = file.Brotli;
        await file.BrotliUpgrade;
        var upgraded = file.Brotli;
        Assert.Equal(script, Decode(first.Bytes, "br"));
        Assert.Equal(script, Decode(upgraded.Bytes, "br"));
        Assert.True(upgraded.Bytes.Length <= first.Bytes.Length);
        Assert.NotSame(first, upgraded);
        Assert.NotEqual(first.ETag, upgraded.ETag);
        Assert.Same(file.Gzip, file.Gzip);
        var fixed9 = new ServedFile(script, ServedFile.ScriptLevels, upgradeBrotli: false, fixture.Logger);
        Assert.Same(fixed9.Brotli, fixed9.Brotli);
        Assert.Same(Task.CompletedTask, fixed9.BrotliUpgrade);
    }

    // Anyone may ask for any combination of groups without signing in, and each one that is new would start seconds of
    // work: only one upgrade runs at a time, and what did not get its turn asks again when it is next read.
    [Fact]
    public async Task OnlyOneBrotliUpgradeRunsAtATime()
    {
        using var fixture = new CoreFixture();
        using var gate = new SemaphoreSlim(1, 1);
        var script = Encoding.UTF8.GetBytes(string.Concat(Enumerable.Range(0, 2000).Select(i => $"function f{i % 977}() {{ return '{i % 131}'; }}\n")));
        var file = new ServedFile(script, ServedFile.ScriptLevels, upgradeBrotli: true, fixture.Logger, gate);
        // Another file's upgrade is running.
        await gate.WaitAsync();
        var waiting = file.Brotli;
        Assert.Same(waiting, file.Brotli);
        Assert.Same(Task.CompletedTask, file.BrotliUpgrade);
        gate.Release();
        Assert.Same(waiting, file.Brotli);
        await file.BrotliUpgrade;
        var upgraded = file.Brotli;
        Assert.NotSame(waiting, upgraded);
        Assert.Equal(script, Decode(upgraded.Bytes, "br"));
        // Its turn is over: the next file can have one.
        Assert.Equal(1, gate.CurrentCount);
        Assert.Same(upgraded, file.Brotli);
        Assert.Equal(1, gate.CurrentCount);
    }

    // Seconds of work each, for a script a tenth smaller: an update needs one for each script that pages ask for, a loop would keep a processor busy for good.
    [Fact]
    public async Task SoManyBrotliUpgradesRunInAnHourAndNoMore()
    {
        using var fixture = new CoreFixture();
        using var gate = new SemaphoreSlim(1, 1);
        var script = Encoding.UTF8.GetBytes(string.Concat(Enumerable.Range(0, 200).Select(i => $"function f{i % 97}() {{ return '{i % 31}'; }}\n")));
        var clock = LimitsGoBy(new VirtualClock(DateTimeOffset.UnixEpoch));
        try
        {
            async Task<bool> Upgraded()
            {
                var file = new ServedFile(script, ServedFile.ScriptLevels, upgradeBrotli: true, fixture.Logger, gate);
                Assert.Equal(script, Decode(file.Brotli.Bytes, "br"));
                await file.BrotliUpgrade;
                Assert.Equal(1, gate.CurrentCount);
                Assert.Equal(script, Decode(file.Brotli.Bytes, "br"));
                return file.BrotliUpgrade != Task.CompletedTask;
            }

            var upgraded = 0;
            for (var n = 0; n < 60; n++) if (await Upgraded()) upgraded++;
            Assert.InRange(upgraded, 20, 40);
            clock.Advance(TimeSpan.FromHours(1));
            Assert.True(await Upgraded());
        }
        finally
        {
            LimitsGoBy(TimeProvider.System);
        }
    }
}
