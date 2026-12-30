using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;

namespace JE.Tests.Features.DetailsProviders;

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

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => service.GetWarningsAsync("movie", "1", "user", viewer.Token));

        Assert.True((await service.GetWarningsAsync("movie", "1", "user", default)).Confirmed);
        Assert.Equal(2, transport.Calls);
    }

    // Upstream 9677de5d: once a cancelled lookup caches nothing, a title gate dropped while a waiter
    // already holds it would let a new caller fetch beside that waiter. Gates are counted (as upstream
    // 244f45b1 does for MDBList) rather than kept forever, so idle titles still leave the map.
    [Fact]
    public async Task DoesTheDogDieNeverHasTwoLookupsForOneTitleInFlight()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.DoesTheDogDieApiKey = "key";
        var scenario = new TitleGateScenario();
        using var transport = new IntegrationTransport((_, ct) => scenario.AnswerAsync(ct));
        using var service = new DoesTheDogDieService(transport, f.Core.Paths.Object, f.Core.Logger);
        await scenario.VerifyAsync(service, ct => service.GetWarningsAsync("movie", "1", Guid.NewGuid().ToString("N"), ct));    // each viewer has a share of their own
    }

    // Each lookup by TMDB id adds a cache entry that is persisted; a signed-in user can ask about any id.
    [Fact]
    public async Task DoesTheDogDieCacheDropsExpiredEntriesThenTheOldest()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.DoesTheDogDieApiKey = "key";
        var path = Path.Combine(f.Core.ConfigRoot, "ddd-cache.json");
        Directory.CreateDirectory(f.Core.ConfigRoot);
        var now = DateTimeOffset.UtcNow;
        var expired = Enumerable.Range(0, 5).ToDictionary(i => $"tv-{i}", _ => new DddCacheEntry { Found = false, Confirmed = true, FetchedAtUnixMs = now.AddDays(-15).ToUnixTimeMilliseconds() });
        ManyEntries.Write(path, (id, fetched) => new DddCacheDiskFormat
        {
            SchemaVersion = 1,
            Items = new(expired) { [id] = new() { Found = true, Confirmed = true, FetchedAtUnixMs = fetched } },
        }, Enumerable.Range(0, DoesTheDogDieService.MaxCacheEntries).Select(i => ($"movie-{i}", now.AddMinutes(-i))));
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response("[]")));
        using (var service = new DoesTheDogDieService(transport, f.Core.Paths.Object, f.Core.Logger))
        {
            await service.GetWarningsAsync("movie", "123456789", "user", default);
        }

        var saved = ManyEntries.Ids(path);
        Assert.Equal(DoesTheDogDieService.MaxCacheEntries, saved.Count);
        Assert.Contains("movie-123456789", saved);
        Assert.Contains("movie-0", saved);
        Assert.DoesNotContain($"movie-{DoesTheDogDieService.MaxCacheEntries - 1}", saved);
        Assert.DoesNotContain(saved, k => k.StartsWith("tv-", StringComparison.Ordinal));
    }

    [Theory]
    [InlineData("null")]
    [InlineData("{\"Found\":true,\"Confirmed\":true,\"FetchedAtUnixMs\":9223372036854775807}")]
    public void ADamagedEntryOfTheWarningsFileIsAskedForAgain(string entry)
    {
        using var f = new ApiPluginFixture();
        Directory.CreateDirectory(f.Core.ConfigRoot);
        File.WriteAllText(Path.Combine(f.Core.ConfigRoot, "ddd-cache.json"), "{\"SchemaVersion\":1,\"Items\":{\"movie-1\":" + entry + "}}");
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response("[]")));
        using var service = new DoesTheDogDieService(transport, f.Core.Paths.Object, f.Core.Logger);
        Assert.True(service.NeedsFetch("movie", "1"));
    }

    [Fact]
    public async Task AnAnswerWithoutItsListOfTopicsKeepsTheWarningsOnRecord()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.DoesTheDogDieApiKey = "key";
        Directory.CreateDirectory(f.Core.ConfigRoot);
        File.WriteAllText(Path.Combine(f.Core.ConfigRoot, "ddd-cache.json"), System.Text.Json.JsonSerializer.Serialize(new DddCacheDiskFormat
        {
            SchemaVersion = 1,
            Items = new() { ["movie-1"] = new() { Found = true, Confirmed = true, ItemId = 9, Topics = [new() { Id = 1, Name = "a dog dies", Yes = 9, No = 1 }], FetchedAtUnixMs = DateTimeOffset.UtcNow.AddDays(-31).ToUnixTimeMilliseconds() } },
        }));
        using var transport = new IntegrationTransport((request, _) => Task.FromResult(IntegrationTransport.Response(
            request.RequestUri!.Query.Length > 0 ? "[{\"id\":9,\"itemTypeId\":15,\"itemTypeName\":\"Movie\"}]" : "{\"name\":\"Film\"}")));
        using var service = new DoesTheDogDieService(transport, f.Core.Paths.Object, f.Core.Logger);
        Assert.Equal("a dog dies", Assert.Single((await service.GetWarningsAsync("movie", "1", "user", default)).Topics).Name);
        Assert.Equal(2, transport.Calls);
    }

    // Upstream #1204: the service calls a show "TV Show", so shows are told from movies by the id of their type.
    // By name where an answer has no such id: films were found by name before, and must not be lost.
    [Theory]
    [InlineData("tv", 5, true)]
    [InlineData("movie", 4, true)]
    [InlineData("tv", 5, false)]
    [InlineData("movie", 4, false)]
    public async Task AMovieAndAShowWithTheSameTmdbIdAreToldApart(string mediaType, int expectedItemId, bool withTypeIds)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.DoesTheDogDieApiKey = "key";
        using var transport = MovieAndShow(withTypeIds);
        using var service = new DoesTheDogDieService(transport, f.Core.Paths.Object, f.Core.Logger);

        var result = await service.GetWarningsAsync(mediaType, "42009", "user", default);

        Assert.True(result.Found);
        Assert.Equal(expectedItemId, result.ItemId);
        Assert.Single(result.Topics);
    }

    [Fact]
    public async Task ShowsAnOlderVersionCachedAsNotFoundAreLookedUpAgain()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.DoesTheDogDieApiKey = "key";
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var notFound = new DddCacheEntry { Confirmed = true, FetchedAtUnixMs = now };
        Directory.CreateDirectory(f.Core.ConfigRoot);
        var path = Path.Combine(f.Core.ConfigRoot, "ddd-cache.json");
        await File.WriteAllTextAsync(path, System.Text.Json.JsonSerializer.Serialize(new DddCacheDiskFormat
        {
            SchemaVersion = 1,
            Items = { ["tv-42009"] = notFound, ["movie-1"] = notFound, ["tv-7"] = new() { Found = true, Confirmed = true, ItemId = 7, FetchedAtUnixMs = now } },
        }));
        using var transport = MovieAndShow();
        using (var service = new DoesTheDogDieService(transport, f.Core.Paths.Object, f.Core.Logger))
        {
            Assert.False((await service.GetWarningsAsync("movie", "1", "user", default)).Found);
            Assert.True((await service.GetWarningsAsync("tv", "7", "user", default)).Found);
            Assert.Equal(0, transport.Calls);
            Assert.True((await service.GetWarningsAsync("tv", "42009", "user", default)).Found);
        }

        // What this version finds out about a show stays known after a restart.
        await File.WriteAllTextAsync(path, System.Text.Json.JsonSerializer.Serialize(new DddCacheDiskFormat { SchemaVersion = 2, Items = { ["tv-8"] = notFound } }));
        using var later = new DoesTheDogDieService(transport, f.Core.Paths.Object, f.Core.Logger);
        Assert.False(later.NeedsFetch("tv", "8"));
    }

    // Ids and names of the types as the search and GET /itemtypes answer them.
    private static IntegrationTransport MovieAndShow(bool withTypeIds = true) => new((request, _) => Task.FromResult(IntegrationTransport.Response(
        request.RequestUri!.Query.Contains("tmdb=", StringComparison.Ordinal)
            ? withTypeIds
                ? """[{"id":4,"itemTypeId":15,"itemTypeName":"Movie"},{"id":5,"itemTypeId":16,"itemTypeName":"TV Show"}]"""
                : """[{"id":3,"itemTypeId":null,"itemTypeName":null},{"id":4,"itemTypeName":"Movie"},{"id":5,"itemTypeName":"TV Show"}]"""
            : """{"name":"Black Mirror","topicItemStats":[{"topicId":153,"topicName":"a dog dies","yesSum":9,"noSum":1}]}""")));
}
