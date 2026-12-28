using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Mdblist;

namespace JE.Tests.Features.DetailsProviders;

// Each lookup by TMDB id adds a cache entry that is persisted; a signed-in user can ask about any id.
public class IntegrationDetailsCacheBoundsTests
{
    private static string CacheFile(IntegrationEnvironment env, string name)
    {
        var path = Path.Combine(env.Root, "configurations/Jellyfin.Plugin.JellyfinEnhanced", name);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        return path;
    }

    [Fact]
    public async Task MdblistCacheDropsExpiredMissesAndKeepsRatingsThroughAFailedLookup()
    {
        using var env = new IntegrationEnvironment();
        var path = CacheFile(env, "mdblist-ratings.json");
        var now = DateTimeOffset.UtcNow;
        // Ratings past their seven days are still what a failed refresh keeps and what rating tags show.
        var misses = Enumerable.Range(0, 5).ToDictionary(i => $"tv-{i}", _ => new MdblistCacheEntry { Found = false, Confirmed = true, FetchedAtUnixMs = now.AddDays(-4).ToUnixTimeMilliseconds() });
        ManyEntries.Write(path, (id, fetched) => new MdblistCacheDiskFormat
        {
            SchemaVersion = 2,
            Items = new(misses) { [id] = new() { Found = true, Confirmed = true, FetchedAtUnixMs = fetched, Ratings = [new() { Source = "tmdb", Score = 70 }] } },
        }, Enumerable.Range(0, MdblistService.MaxCacheEntries).Select(i => ($"movie-{i}", now.AddDays(-8).AddMinutes(-i))));
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response("{}", 500)));
        using (var service = new MdblistService(transport, env.Paths.Object, env.Logger))
        {
            await service.GetRatingsAsync("movie", "123456789", default);
            Assert.True(service.GetCachedEntry("movie", "0")!.Found);
        }

        var saved = ManyEntries.Ids(path);
        // The failed lookup is remembered, and pushes no ratings out.
        Assert.Equal(MdblistService.MaxCacheEntries + 1, saved.Count);
        Assert.Contains("movie-123456789", saved);
        Assert.Contains($"movie-{MdblistService.MaxCacheEntries - 1}", saved);
        Assert.DoesNotContain(saved, k => k.StartsWith("tv-", StringComparison.Ordinal));
    }

    // The scheduled task stores whole batches and asks for no single title.
    [Fact]
    public void ABatchOfRatingsPushesTheOldestOutPastTheLimit()
    {
        using var env = new IntegrationEnvironment();
        var path = CacheFile(env, "mdblist-ratings.json");
        var now = DateTimeOffset.UtcNow;
        ManyEntries.Write(path, (id, fetched) => new MdblistCacheDiskFormat { SchemaVersion = 2, Items = new() { [id] = new() { Found = true, Confirmed = true, FetchedAtUnixMs = fetched } } },
            Enumerable.Range(0, MdblistService.MaxCacheEntries).Select(i => ($"movie-{i}", now.AddMinutes(-i))));
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response("{}", 500)));
        using (var service = new MdblistService(transport, env.Paths.Object, env.Logger))
            service.MergeMediaBatchIntoCache("tv", ["1"], new Dictionary<string, MdblistCacheEntry> { ["1"] = new() { Found = true, Confirmed = true, FetchedAtUnixMs = now.ToUnixTimeMilliseconds() } });

        var saved = ManyEntries.Ids(path);
        Assert.Equal(MdblistService.MaxCacheEntries, saved.Count);
        Assert.Contains("tv-1", saved);
        Assert.DoesNotContain($"movie-{MdblistService.MaxCacheEntries - 1}", saved);
    }

    [Theory]
    [InlineData("null")]
    [InlineData("{\"Found\":true,\"Confirmed\":true,\"FetchedAtUnixMs\":9223372036854775807}")]
    public void ADamagedEntryOfTheRatingsFileIsAskedForAgain(string entry)
    {
        using var env = new IntegrationEnvironment();
        File.WriteAllText(CacheFile(env, "mdblist-ratings.json"), "{\"SchemaVersion\":2,\"Items\":{\"movie-1\":" + entry + "}}");
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response("{}", 500)));
        using var service = new MdblistService(transport, env.Paths.Object, env.Logger);
        Assert.True(service.NeedsFetch("movie", "1"));
    }
}

public class ProviderCacheTests
{
    [Fact]
    public void AnswersAndFailuresHaveTheirOwnLimits()
    {
        var cache = new System.Collections.Concurrent.ConcurrentDictionary<string, (bool Found, bool Confirmed, long FetchedAt)>();
        for (var i = 0; i < 5; i++) cache[$"answer-{i}"] = (i % 2 == 0, true, i);
        for (var i = 0; i < ProviderCache.MaxFailures + 2; i++) cache[$"failure-{i}"] = (false, false, 100 + i);

        ProviderCache.Trim(cache, 3, _ => false, entry => entry);

        Assert.Equal(["answer-2", "answer-3", "answer-4"], cache.Keys.Where(k => k.StartsWith("answer", StringComparison.Ordinal)).Order());
        Assert.Equal(ProviderCache.MaxFailures + 3, cache.Count);
        Assert.False(cache.ContainsKey("failure-1"));
        Assert.True(cache.ContainsKey("failure-2"));
    }
}

[Collection("Plugin singleton")]
public class ApiDetailsProvidersTmdbIdTests
{
    [Fact]
    public async Task AnOverlongTmdbIdIsRefusedBeforeItReachesARatingsOrWarningsCache()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.MdblistRatingsEnabled = true;
        f.Plugin.Configuration.DoesTheDogDieEnabled = true;
        f.Plugin.Configuration.DoesTheDogDieApiKey = "test";
        using var env = new IntegrationEnvironment();
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response("[]")));
        using var mdblist = new MdblistService(transport, env.Paths.Object, env.Logger);
        using var ddd = new DoesTheDogDieService(transport, env.Paths.Object, env.Logger);
        var controller = (JeDetailsProvidersController)ApiAssetTests.Controller(typeof(JeDetailsProvidersController), f.Core, mdblist, ddd);
        var overlong = new string('7', 11);

        Assert.IsType<BadRequestObjectResult>(await controller.GetMdblistRatings("movie", overlong, default));
        Assert.Null(mdblist.GetCachedEntry("movie", overlong));
        Assert.IsType<BadRequestObjectResult>(await controller.GetDoesTheDogDie("movie", overlong, default));
        Assert.Equal(0, transport.Calls);

        Assert.IsType<OkObjectResult>(await controller.GetMdblistRatings("movie", "1234567890", default));
        Assert.NotNull(mdblist.GetCachedEntry("movie", "1234567890"));
        Assert.IsType<OkObjectResult>(await controller.GetDoesTheDogDie("movie", "1234567890", default));
        Assert.Equal(1, transport.Calls);
    }
}
