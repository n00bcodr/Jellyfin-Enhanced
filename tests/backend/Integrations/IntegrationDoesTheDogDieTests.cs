using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Model;
using Jellyfin.Plugin.JellyfinEnhanced.Services;

namespace JE.Tests;

[Collection("Plugin singleton")]
public class IntegrationDoesTheDogDieTests
{
    [Fact]
    public async Task ACancelledLookupIsNotCachedForTheNextViewer()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.DoesTheDogDieApiKey = "key";
        using var viewer = new CancellationTokenSource();
        using var transport = new IntegrationTransport(async (_, ct) =>
        {
            // The first viewer leaves mid-lookup.
            if (!viewer.IsCancellationRequested)
            {
                viewer.Cancel();
                await Task.Delay(Timeout.Infinite, ct);
            }
            return IntegrationTransport.Response("[]");
        });
        using var service = new DoesTheDogDieService(transport, f.Core.Paths.Object, f.Core.Logger);

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => service.GetWarningsAsync("movie", "1", viewer.Token));

        Assert.True((await service.GetWarningsAsync("movie", "1", default)).Confirmed);
        Assert.Equal(2, transport.Calls);
    }

    [Theory]
    [InlineData("tv", 5)]
    [InlineData("movie", 4)]
    public async Task AMovieAndAShowWithTheSameTmdbIdAreToldApart(string mediaType, int expectedItemId)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.DoesTheDogDieApiKey = "key";
        using var transport = SearchAndDetail();
        using var service = new DoesTheDogDieService(transport, f.Core.Paths.Object, f.Core.Logger);

        var result = await service.GetWarningsAsync(mediaType, "42009", default);

        Assert.True(result.Found);
        Assert.Equal(expectedItemId, result.ItemId);
        Assert.Single(result.Topics);
    }

    [Fact]
    public async Task ShowsAnOlderVersionCachedAsNotFoundAreLookedUpAgain()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.DoesTheDogDieApiKey = "key";
        var notFound = new DddCacheEntry { Confirmed = true, FetchedAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() };
        var cacheFile = Path.Combine(f.Core.Paths.Object.PluginsPath, "configurations", "Jellyfin.Plugin.JellyfinEnhanced", "ddd-cache.json");
        Directory.CreateDirectory(Path.GetDirectoryName(cacheFile)!);
        await File.WriteAllTextAsync(cacheFile, JsonSerializer.Serialize(new DddCacheDiskFormat
        {
            SchemaVersion = 1,
            Items = { ["tv-42009"] = notFound, ["movie-1"] = notFound },
        }));
        using var transport = SearchAndDetail();
        using var service = new DoesTheDogDieService(transport, f.Core.Paths.Object, f.Core.Logger);

        Assert.False((await service.GetWarningsAsync("movie", "1", default)).Found);
        Assert.Equal(0, transport.Calls);
        Assert.True((await service.GetWarningsAsync("tv", "42009", default)).Found);
    }

    // The search names a show "TV Show", although GET /itemtypes calls the type "TV".
    private static IntegrationTransport SearchAndDetail() => new((request, _) => Task.FromResult(IntegrationTransport.Response(
        request.RequestUri!.Query.Contains("tmdb=")
            ? """[{"id":4,"itemTypeId":15,"itemTypeName":"Movie"},{"id":5,"itemTypeId":16,"itemTypeName":"TV Show"}]"""
            : """{"name":"Black Mirror","topicItemStats":[{"topicId":153,"topicName":"a dog dies","yesSum":9,"noSum":1}]}""")));
}
