using System.Collections;
using System.Reflection;
using Jellyfin.Plugin.JellyfinEnhanced.Services;

namespace JE.Tests;

public class CdnBundledCacheTests
{
    private static IDictionary BundledCache()
    {
        var field = typeof(CdnAssetService).GetField("_bundledCache", BindingFlags.NonPublic | BindingFlags.Static);
        Assert.NotNull(field);
        return (IDictionary)field!.GetValue(null)!;
    }

    // A bundled source is served from an embedded resource, so a request never touches the network.
    // This transport fails the test loudly if a bundled lookup ever reaches upstream.
    private static IntegrationTransport NoNetwork() =>
        new((_, _) => throw new Xunit.Sdk.XunitException("bundled asset lookup must not make an HTTP request"));

    [Fact]
    public async Task UnknownBundledPathsAreNotCached()
    {
        // Regression for the unbounded-memory bug: /JellyfinEnhanced/cdn/{bundled}/{path} is anonymous,
        // and GetBundled used to GetOrAdd the factory's null result, so every distinct bogus path left a
        // permanent entry. An unauthenticated caller could grow the cache without bound until restart.
        using var f = new CoreFixture();
        using var transport = NoNetwork();
        var service = new CdnAssetService(f.Logger, transport, f.Paths.Object);
        var cache = BundledCache();

        var bogus = Enumerable.Range(0, 200)
            .Select(i => "misses-" + Guid.NewGuid().ToString("N") + "-" + i + ".png")
            .ToArray();

        foreach (var path in bogus)
        {
            var asset = await service.GetAsync("ibb", path, forceRefresh: false, CancellationToken.None);
            Assert.Null(asset);
        }

        // Not one of the bogus paths may have been stored.
        foreach (var path in bogus)
        {
            Assert.False(cache.Contains("ibb/" + path), "a missing bundled path must never be cached");
        }
    }

    [Fact]
    public async Task KnownBundledAssetIsServedAndCached()
    {
        // The fix must not stop real assets from caching: a resolved asset is still stored and reused.
        using var f = new CoreFixture();
        using var transport = NoNetwork();
        var service = new CdnAssetService(f.Logger, transport, f.Paths.Object);
        var cache = BundledCache();

        var first = await service.GetAsync("award-logos", "oscar", forceRefresh: false, CancellationToken.None);
        Assert.NotNull(first);
        Assert.NotEmpty(first!.Content);
        Assert.True(cache.Contains("award-logos/oscar"), "a resolved bundled asset must be cached");

        // Second call is served from the cache (still no network, same bytes).
        var second = await service.GetAsync("award-logos", "oscar", forceRefresh: false, CancellationToken.None);
        Assert.NotNull(second);
        Assert.Equal(first.Content, second!.Content);
    }
}
