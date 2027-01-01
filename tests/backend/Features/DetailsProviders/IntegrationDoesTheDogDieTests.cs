using System.Security.Claims;
using JE.Tests.Api;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;
using Microsoft.AspNetCore.Mvc;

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
            SchemaVersion = 2,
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
        await Until.True(() => !service.NeedsFetch("movie", "1"), "the refresh ends");
        Assert.Equal("a dog dies", Assert.Single((await service.GetWarningsAsync("movie", "1", "user", default)).Topics).Name);
        Assert.Equal(1, transport.Calls);
    }

    // The page waits for this answer, and DoesTheDogDie takes seconds. A viewer who leaves ends no refresh.
    [Fact]
    public async Task WarningsPastTheirTimeAreShownAtOnceAndRefreshedForTheNextViewer()
    {
        using var f = WithWarningsFromLastMonth();
        var answer = new TaskCompletionSource<HttpResponseMessage>(TaskCreationOptions.RunContinuationsAsynchronously);
        using var transport = new IntegrationTransport((_, ct) => answer.Task.WaitAsync(ct));
        using var service = new DoesTheDogDieService(transport, f.Core.Paths.Object, f.Core.Logger);
        using var visit = new CancellationTokenSource();
        foreach (var viewer in new[] { "first", "second" })
        {
            var shown = service.GetWarningsAsync("movie", "1", viewer, visit.Token);
            Assert.True(shown.IsCompletedSuccessfully, $"the {viewer} viewer waits for DoesTheDogDie");
            Assert.Equal(9, Assert.Single((await shown).Topics).Yes);
        }

        Assert.Equal(1, transport.Calls);
        await visit.CancelAsync();
        answer.SetResult(IntegrationTransport.Response(Film("1", yes: 12)));
        await Until.True(() => !service.NeedsFetch("movie", "1"), "the refresh ends");
        Assert.Equal(12, Assert.Single((await service.GetWarningsAsync("movie", "1", "third", default)).Topics).Yes);
        Assert.Equal(1, transport.Calls);
    }

    // A film opened around its release has no votes yet, or too few for the page to show one. "No warnings" is no answer a month
    // later: the page waits for the new one, which comes without the search.
    [Theory]
    [InlineData(0, 0)]
    [InlineData(2, 0)]
    [InlineData(1, 9)]
    public async Task ATitleThatHadNoWarningsToShowLastMonthIsWaitedFor(int yes, int no)
    {
        using var f = WithWarningsFromLastMonth(yes, no);
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response(Film("1", yes: 12))));
        using var service = new DoesTheDogDieService(transport, f.Core.Paths.Object, f.Core.Logger);
        Assert.Equal(12, Assert.Single((await service.GetWarningsAsync("movie", "1", "user", default)).Topics).Yes);
        Assert.Equal(1, transport.Calls);
    }

    // Who picked triggers sees only those: "0 of your 0 triggers reported" is no answer a month later either. Topic 1 is the one
    // that now has votes, on topic 2 enough people had voted a month ago already.
    [Theory]
    [InlineData("1", 0, 12)]
    [InlineData("1", 1, 12)]
    [InlineData("1", 3, 0)]
    [InlineData("2", 0, 0)]
    [InlineData("1,2", 0, 0)]
    [InlineData("", 0, 0)]
    public async Task AViewerWhoPickedTriggersIsWaitedForWhenNoneOfThoseHadVotesLastMonth(string picks, int votesAgainst, int yes)
    {
        using var f = WithWarningsFromLastMonth(0, votesAgainst, new DddTopicStat { Id = 2, Name = "there are jump scares", Yes = 7 });
        var viewer = Guid.NewGuid();
        f.Core.Manager.SaveUserConfiguration(viewer.ToString("N"), "ddd-triggers.json",
            new DddSettings { Triggers = [.. picks.Split(',', StringSplitOptions.RemoveEmptyEntries).Select(int.Parse)] });
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response(Film("1", yes: 12))));
        using var service = new DoesTheDogDieService(transport, f.Core.Paths.Object, f.Core.Logger);
        f.Plugin.Configuration.DoesTheDogDieEnabled = true;
        var controller = (JeDetailsProvidersController)ApiAssetTests.Controller(typeof(JeDetailsProvidersController), f.Core, transport, service, f.Core.Manager);
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", viewer.ToString())], "test"));

        var shown = Assert.IsType<DddCacheEntry>(Assert.IsType<OkObjectResult>(await controller.GetDoesTheDogDie("movie", "1", default)).Value);

        Assert.Equal(yes, shown.Topics.Where(t => t.Id == 1).Sum(t => t.Yes));
        await Until.True(() => !service.NeedsFetch("movie", "1"), "the refresh ends");
        Assert.Equal(1, transport.Calls);
    }

    // The search takes four seconds and costs a request of the month. It is for a title whose saved id is of no use any more.
    [Theory]
    [InlineData(200, "1", "/items/9", 9)]
    [InlineData(404, "1", "/items/9 /items?tmdb=1 /items/10", 10)]
    [InlineData(200, "2", "/items/9 /items?tmdb=1 /items/10", 10)]
    [InlineData(200, "null", "/items/9 /items?tmdb=1 /items/10", 10)]
    [InlineData(200, "null", "/items/9 /items?tmdb=1", 9)]
    [InlineData(410, "1", "/items/9 /items?tmdb=1 /items/10", 10)]
    public async Task ARefreshAsksForTheSavedItemAndSearchesOnlyWhenThatIsGoneOrAnotherTitlesNow(int status, string tmdbId, string requests, int itemId)
    {
        using var f = WithWarningsFromLastMonth();
        var asked = new List<string>();
        using var transport = new IntegrationTransport((request, _) =>
        {
            var path = request.RequestUri!.PathAndQuery.Replace("/api/v3", string.Empty, StringComparison.Ordinal);
            asked.Add(path);
            return Task.FromResult(path == "/items/9" ? IntegrationTransport.Response(Film(tmdbId, yes: 12), status)
                : IntegrationTransport.Response(path == "/items/10" ? Film("1", yes: 12) : $$"""[{"id":{{itemId}},"itemTypeId":15,"itemTypeName":"Movie"}]"""));
        });
        using var service = new DoesTheDogDieService(transport, f.Core.Paths.Object, f.Core.Logger);

        await service.GetWarningsAsync("movie", "1", "user", default);
        await Until.True(() => !service.NeedsFetch("movie", "1"), "the refresh ends");

        Assert.Equal(requests, string.Join(' ', asked));
        var refreshed = await service.GetWarningsAsync("movie", "1", "user", default);
        Assert.Equal((itemId, 12), (refreshed.ItemId, Assert.Single(refreshed.Topics).Yes));
    }

    private static string Film(string tmdbId, int yes) =>
        $$"""{"name":"Film","tmdbId":{{tmdbId}},"topicItemStats":[{"topicId":1,"topicName":"a dog dies","yesSum":{{yes}},"noSum":1}]}""";

    private static ApiPluginFixture WithWarningsFromLastMonth(int yes = 9, int no = 1, params DddTopicStat[] others)
    {
        var f = new ApiPluginFixture();
        f.Plugin.Configuration.DoesTheDogDieApiKey = "key";
        Directory.CreateDirectory(f.Core.ConfigRoot);
        File.WriteAllText(Path.Combine(f.Core.ConfigRoot, "ddd-cache.json"), System.Text.Json.JsonSerializer.Serialize(new DddCacheDiskFormat
        {
            SchemaVersion = 2,
            Items = new() { ["movie-1"] = new() { Found = true, Confirmed = true, ItemId = 9, Topics = [.. yes + no == 0 ? others : [new() { Id = 1, Name = "a dog dies", Yes = yes, No = no }, .. others]], FetchedAtUnixMs = DateTimeOffset.UtcNow.AddDays(-31).ToUnixTimeMilliseconds() } },
        }));
        return f;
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
