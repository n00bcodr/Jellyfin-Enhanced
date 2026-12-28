using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;

namespace JE.Tests.Features.MediaTags;

public class IntegrationAwardsTests
{
    private static object Row(string award, string result, string? detail, int year) => new { awardLabel = new { value = award }, result = new { value = result }, personLabel = new { value = detail }, workLabel = new { value = detail }, year = new { value = year.ToString() } };
    private static string Body(params object[] rows) => JsonSerializer.Serialize(new { results = new { bindings = rows } });

    [Theory]
    [InlineData("movie", "P4947")][InlineData("tv", "P4983")][InlineData("person", "P4985")]
    public async Task AwardsGroupRecipientsKeepWinnersAndNomineesApartAndDiscardUnlabelledEntities(string type, string property)
    {
        using var env = new IntegrationEnvironment();
        using var transport = new IntegrationTransport((request, _) =>
        {
            Assert.Contains("wdt:" + property, Uri.UnescapeDataString(request.RequestUri!.Query));
            Assert.NotEmpty(request.Headers.UserAgent);
            Assert.Equal("application/sparql-results+json", Assert.Single(request.Headers.Accept).MediaType);
            return Task.FromResult(IntegrationTransport.Response(Body(Row("Best Picture", "Won", "Alice", 2025), Row("Best Picture", "Won", "Alice", 2025), Row("Best Picture", "Nominated", "Bob", 2025), Row("Other", "Nominated", "Q123", 2024), Row("Q1234", "Won", "Ignored", 2023))));
        });
        using var service = new WikidataAwardsService(transport, env.Paths.Object, env.Logger);
        var result = await service.GetAwardsAsync(type, "1", default);
        Assert.True(result.Found); Assert.True(result.Confirmed);
        Assert.Equal(1, result.Wins); Assert.Equal(2, result.Nominations);
        Assert.Equal(["Best Picture", "Best Picture", "Other"], result.Awards.Select(a => a.Name));
        Assert.Equal([["Alice"], ["Bob"], []], result.Awards.Select(a => type == "person" ? a.Works : a.Recipients));
        Assert.All(result.Awards, a => Assert.Empty(type == "person" ? a.Recipients : a.Works));
        Assert.Same(result, await service.GetAwardsAsync(type, "1", default));
        Assert.Equal(1, transport.Calls);
    }

    // Wikidata notes a win and its nomination both, of the film itself (no name) and of a person for the film. A nomination
    // goes with the win it belongs to; whoever was nominated beside the winner and lost stays nominated.
    [Theory]
    [InlineData("movie", "Won Anna, Nominated Anna", "Won Anna")]
    [InlineData("movie", "Won, Nominated", "Won")]
    [InlineData("movie", "Won, Nominated, Won Anna, Nominated Anna, Nominated Bea, Nominated Cleo", "Won Anna; Nominated Bea+Cleo")]
    [InlineData("tv", "Won, Nominated Bea", "Won; Nominated Bea")] // who won is not on record, so nobody is named as the winner
    [InlineData("person", "Won Film, Nominated Film, Nominated Other film", "Won Film; Nominated Other film")]
    [InlineData("person", "Won, Nominated Film", "Won Film")] // it is this person who won, and this is all they were nominated for
    [InlineData("person", "Won, Nominated Film, Nominated Other film", "Won; Nominated Film+Other film")]
    public async Task OnlyWhoWonIsNamedAsAWinner(string type, string recorded, string shown)
    {
        using var env = new IntegrationEnvironment();
        var rows = recorded.Split(", ").Select(row => row.Split(' ', 2)).Select(row => Row("Academy Award", row[0], row.ElementAtOrDefault(1), 2020)).ToArray();
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response(Body(rows))));
        using var service = new WikidataAwardsService(transport, env.Paths.Object, env.Logger);
        var result = await service.GetAwardsAsync(type, "1", default);
        Assert.Equal(shown, string.Join("; ", result.Awards.Select(a => $"{a.Result} {string.Join("+", a.Recipients.Concat(a.Works))}".TrimEnd())));
        Assert.Equal((shown.Split("Won").Length - 1, shown.Split("Nominated").Length - 1), (result.Wins, result.Nominations));
    }

    // Answers of version 1 hold the losers among the winners and do not say which. Those that can hold one are asked for again
    // when they are needed next, and shown until there is an answer; all others keep their time.
    [Fact]
    public async Task OnlyAnswersOnRecordThatCanNameALoserAsAWinnerAreAskedForAgain()
    {
        using var env = new IntegrationEnvironment();
        var path = Path.Combine(env.Root, "configurations/Jellyfin.Plugin.JellyfinEnhanced/awards.json");
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        static AwardsCacheEntry Kept(params AwardEntry[] awards) => new() { Found = awards.Length > 0, Confirmed = true, FetchedAtUnixMs = DateTimeOffset.UtcNow.AddDays(-1).ToUnixTimeMilliseconds(), Awards = [.. awards] };
        File.WriteAllText(path, JsonSerializer.Serialize(new AwardsCacheDiskFormat
        {
            SchemaVersion = 1,
            Items = new()
            {
                ["movie-1"] = Kept(new AwardEntry { Name = "Award", Result = "Won", Recipients = ["Anna", "Bea"] }),
                ["movie-2"] = Kept(new AwardEntry { Name = "Award", Result = "Won", Recipients = ["Bea"] }),
                ["person-3"] = Kept(new AwardEntry { Name = "Award", Result = "Won", Works = ["Film", "Other film"] }),
                ["movie-4"] = Kept(new AwardEntry { Name = "Award", Result = "Won" }, new AwardEntry { Name = "Other award", Result = "Nominated", Recipients = ["Anna", "Bea"] }),
                ["person-5"] = Kept(new AwardEntry { Name = "Award", Result = "Won", Works = ["Film"] }),
                ["movie-6"] = Kept(),
            },
        }));
        static string[] Due(WikidataAwardsService service) => [.. new[] { "movie-1", "movie-2", "person-3", "movie-4", "person-5", "movie-6" }.Where(key => service.NeedsFetch(key.Split('-')[0], key.Split('-')[1]))];
        var status = 502;
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response(Body(Row("Award", "Won", "Anna", 2020), Row("Award", "Nominated", "Bea", 2020)), status)));

        using (var service = new WikidataAwardsService(transport, env.Paths.Object, env.Logger))
        {
            Assert.Equal(["movie-1", "movie-2", "person-3"], Due(service));
            Assert.Equal(["Anna", "Bea"], (await service.GetAwardsAsync("movie", "1", default)).Awards[0].Recipients);
        }

        status = 200;
        using (var restarted = new WikidataAwardsService(transport, env.Paths.Object, env.Logger))
        {
            Assert.Equal(["movie-1", "movie-2", "person-3"], Due(restarted));
            Assert.Equal(["Anna"], (await restarted.GetAwardsAsync("movie", "1", default)).Awards[0].Recipients);
        }

        using var again = new WikidataAwardsService(transport, env.Paths.Object, env.Logger);
        Assert.Equal(["movie-2", "person-3"], Due(again));
    }

    [Theory]
    [InlineData(200, "{\"results\":{\"bindings\":[]}}", true)]
    [InlineData(429, "{}", false)][InlineData(503, "{}", false)]
    [InlineData(200, "{", false)][InlineData(200, "{}", false)]
    public async Task FailuresAreUnconfirmedButValidEmptyResponseIsConfirmed(int status, string body, bool confirmed)
    {
        using var env = new IntegrationEnvironment();
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response(body, status)));
        using var service = new WikidataAwardsService(transport, env.Paths.Object, env.Logger);
        var result = await service.GetAwardsAsync("movie", "1", default);
        Assert.False(result.Found); Assert.Equal(confirmed, result.Confirmed);
        Assert.Same(result, await service.GetAwardsAsync("movie", "1", default));
        Assert.Equal(1, transport.Calls);
    }

    [Fact]
    public async Task ConcurrentLookupsShareFetchAndResultsSurviveRestartWithMediaIsolation()
    {
        using var env = new IntegrationEnvironment();
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var transport = new IntegrationTransport(async (_, ct) => { await release.Task.WaitAsync(ct); return IntegrationTransport.Response(Body(Row("Award", "Won", "A", 2025))); });
        using (var service = new WikidataAwardsService(transport, env.Paths.Object, env.Logger))
        {
            var pending = Enumerable.Range(0, 15).Select(_ => service.GetAwardsAsync("movie", "1", default)).ToArray();
            release.SetResult();
            Assert.All(await Task.WhenAll(pending), r => Assert.Equal(1, r.Wins));
            Assert.Equal(1, transport.Calls);
        }
        using var restarted = new WikidataAwardsService(transport, env.Paths.Object, env.Logger);
        Assert.Equal(1, (await restarted.GetAwardsAsync("movie", "1", default)).Wins);
        Assert.Equal(1, transport.Calls);
        await restarted.GetAwardsAsync("tv", "1", default);
        Assert.Equal(2, transport.Calls);
    }

    [Fact]
    public async Task CacheDropsExpiredEntriesThenTheOldestAndKeepsNoIdleTitleGate()
    {
        using var env = new IntegrationEnvironment();
        var path = Path.Combine(env.Root, "configurations/Jellyfin.Plugin.JellyfinEnhanced/awards.json");
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var now = DateTimeOffset.UtcNow;
        var expired = Enumerable.Range(0, 5).ToDictionary(i => $"tv-{i}", _ => new AwardsCacheEntry { Found = false, Confirmed = true, FetchedAtUnixMs = now.AddDays(-31).ToUnixTimeMilliseconds() });
        ManyEntries.Write(path, (id, fetched) => new AwardsCacheDiskFormat
        {
            SchemaVersion = 1,
            Items = new(expired) { [id] = new() { Found = true, Confirmed = true, FetchedAtUnixMs = fetched } },
        }, Enumerable.Range(0, WikidataAwardsService.MaxCacheEntries).Select(i => ($"movie-{i}", now.AddMinutes(-i))));
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response(Body())));
        int idleGates;
        using (var service = new WikidataAwardsService(transport, env.Paths.Object, env.Logger))
        {
            await service.GetAwardsAsync("movie", "123456789", default);
            idleGates = ((System.Collections.ICollection)typeof(WikidataAwardsService)
                .GetField("_inFlight", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.GetValue(service)!).Count;
        }

        var saved = ManyEntries.Ids(path);
        Assert.Equal(WikidataAwardsService.MaxCacheEntries, saved.Count);
        Assert.Contains("movie-123456789", saved);
        Assert.Contains("movie-0", saved);
        Assert.DoesNotContain($"movie-{WikidataAwardsService.MaxCacheEntries - 1}", saved);
        Assert.DoesNotContain(saved, k => k.StartsWith("tv-", StringComparison.Ordinal));
        Assert.Equal(0, idleGates);
    }

    // The awards tag refresh asks for every movie and series in the library: a cache smaller than the library
    // drops titles the same refresh fetched and fetches them again on every run. The test above shows a cache of
    // MaxCacheEntries titles on disk and in memory; here nothing goes before that.
    [Fact]
    public async Task CacheKeepsEveryTitleOfALibraryOfTwentyThousand()
    {
        Assert.True(WikidataAwardsService.MaxCacheEntries > 20_000);
        using var env = new IntegrationEnvironment();
        var path = Path.Combine(env.Root, "configurations/Jellyfin.Plugin.JellyfinEnhanced/awards.json");
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var now = DateTimeOffset.UtcNow;
        var items = Enumerable.Range(0, 50).ToDictionary(
            i => $"movie-{i}", i => new AwardsCacheEntry { Found = true, Confirmed = true, FetchedAtUnixMs = now.AddMinutes(-i).ToUnixTimeMilliseconds() });
        File.WriteAllText(path, JsonSerializer.Serialize(new AwardsCacheDiskFormat { SchemaVersion = 1, Items = items }));
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response(Body())));
        using (var service = new WikidataAwardsService(transport, env.Paths.Object, env.Logger))
        {
            await service.GetAwardsAsync("movie", "123456789", default);
        }

        var saved = JsonSerializer.Deserialize<AwardsCacheDiskFormat>(File.ReadAllText(path))!.Items;
        Assert.Equal(51, saved.Count);
        Assert.Contains("movie-49", saved.Keys);
    }

    [Theory]
    [InlineData(true, true, 179, false)][InlineData(true, true, 181, true)]
    [InlineData(false, true, 29, false)][InlineData(false, true, 31, true)]
    [InlineData(false, false, 0.02, false)][InlineData(false, false, 0.05, true)]
    public async Task PersistedCacheAppliesDifferentPositiveNegativeAndRetryLifetimes(bool found, bool confirmed, double days, bool fetch)
    {
        using var env = new IntegrationEnvironment();
        var path = Path.Combine(env.Root, "configurations/Jellyfin.Plugin.JellyfinEnhanced/awards.json");
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, JsonSerializer.Serialize(new AwardsCacheDiskFormat { SchemaVersion = 1, Items = new() { ["movie-1"] = new() { Found = found, Confirmed = confirmed, FetchedAtUnixMs = DateTimeOffset.UtcNow.AddDays(-days).ToUnixTimeMilliseconds() } } }));
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response(Body())));
        using var service = new WikidataAwardsService(transport, env.Paths.Object, env.Logger);
        await service.GetAwardsAsync("movie", "1", default);
        Assert.Equal(fetch ? 1 : 0, transport.Calls);
    }
}
