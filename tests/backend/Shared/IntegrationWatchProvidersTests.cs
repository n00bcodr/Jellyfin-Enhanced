using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Tmdb;

namespace JE.Tests;

public class IntegrationWatchProvidersTests
{
    [Theory]
    [InlineData("US", true)][InlineData("AU", true)][InlineData("us", false)]
    [InlineData("US\n", false)][InlineData("US\r\n", false)][InlineData(" US", false)]
    [InlineData("USA", false)][InlineData("", false)][InlineData(null, false)]
    public void RegionRequiresExactlyTwoUppercaseLetters(string? value, bool expected) => Assert.Equal(expected, WatchProvidersBatch.IsValidRegion(value));

    [Fact]
    public void BatchCanonicalizesIdsDeduplicatesInFirstSeenOrderAndSkipsMalformedEntries()
    {
        Assert.True(WatchProvidersBatch.TryParseItems(" movie:001,tv:2,movie:1,tv:2,bad,movie:0,movie:-2,movie:1234567890,TV:1,movie:3 ", out var items, out var error));
        Assert.Equal(new[] { "movie:1", "tv:2", "movie:3" }, items.Select(x => x.Key));
        Assert.Equal("tv/2/watch/providers", items[1].ApiPath);
        Assert.Equal("", error);
    }

    [Theory]
    [InlineData(null)][InlineData("")][InlineData("  ")][InlineData("movie:0,tv:-1,person:2")]
    public void BatchRejectsMissingOrEntirelyInvalidInput(string? value)
    {
        Assert.False(WatchProvidersBatch.TryParseItems(value, out var items, out var error));
        Assert.Empty(items); Assert.NotEmpty(error);
    }

    [Fact]
    public void BatchAcceptsMaximumDistinctIdsButRejectsOneMoreAndOversizedInput()
    {
        var maximum = string.Join(',', Enumerable.Range(1, WatchProvidersBatch.MaxItems).Select(x => "movie:" + x));
        Assert.True(WatchProvidersBatch.TryParseItems(maximum + ",movie:1", out var parsed, out _));
        Assert.Equal(100, parsed.Count);
        Assert.False(WatchProvidersBatch.TryParseItems(maximum + ",movie:101", out _, out _));
        // A valid list padded to the 2048-character limit is accepted; one character more is rejected by the length guard alone.
        var padded = "movie:1" + new string(',', 2048 - "movie:1".Length);
        Assert.True(WatchProvidersBatch.TryParseItems(padded, out _, out _));
        Assert.False(WatchProvidersBatch.TryParseItems(padded + ",", out var rejected, out var error));
        Assert.Empty(rejected); Assert.Equal($"Too many items (max {WatchProvidersBatch.MaxItems}).", error);
    }

    [Theory]
    [InlineData("/logo.png", true)][InlineData("/logo.WEBP", true)]
    [InlineData("/logo.png\n", false)][InlineData("https://evil.invalid/logo.png", false)]
    [InlineData("/../logo.png", false)][InlineData("/logo.svg", false)]
    public void ProviderLogoMustBeSafeSingleTmdbImagePath(string path, bool expected)
    {
        var json = JsonSerializer.Serialize(new { results = new { US = new { flatrate = new[] { new { provider_id = 7, provider_name = "Provider", logo_path = path } } } } });
        Assert.Equal(expected ? 1 : 0, WatchProvidersBatch.ExtractFlatrate(json, "US")!.Count);
    }

    // A body has every region of the world, 5 to 20 KB for each of the hundred titles a page asks about.
    [Fact]
    public void ABodyIsReadOnceForEachRegionWhileTheAnswerIsKept()
    {
        static string Body(string name) => JsonSerializer.Serialize(new { results = new { US = new { flatrate = new[] { new { provider_id = 7, provider_name = name, logo_path = "/a.png" } } } } });
        var kept = new TmdbResponseCache.TmdbResponse(200, Body("Before"), "\"1\"");
        var first = WatchProvidersBatch.FlatrateOf(kept, "US");
        Assert.Equal("Before", Assert.Single(first!).ProviderName);
        Assert.Same(first, WatchProvidersBatch.FlatrateOf(kept, "US"));
        Assert.Empty(WatchProvidersBatch.FlatrateOf(kept, "AU")!);

        // The next answer of TMDB is another one, also when nothing else tells them apart.
        Assert.Equal("After", Assert.Single(WatchProvidersBatch.FlatrateOf(kept with { Content = Body("After") }, "US")!).ProviderName);
        Assert.Same(first, WatchProvidersBatch.FlatrateOf(kept, "US"));
        Assert.Null(WatchProvidersBatch.FlatrateOf(kept with { Content = "{" }, "US"));
    }

    [Fact]
    public void APersonIsReadOnceWhileTheAnswerIsKept()
    {
        var kept = new TmdbResponseCache.TmdbResponse(200, """{"birthday":"1980-02-03","deathday":null,"place_of_birth":"Bergen","biography":"long"}""", "\"1\"");
        var person = TmdbPersonData.Of(kept);
        Assert.Equal(new TmdbPersonData(new DateTime(1980, 2, 3), null, "Bergen"), person);
        Assert.Same(person, TmdbPersonData.Of(kept));
        Assert.Equal(new TmdbPersonData(null, null, null), TmdbPersonData.Of(kept with { Content = """{"birthday":"unknown"}""" }));
    }

    [Fact]
    public void ExtractSeerrFlatrateReadsTheRequestedRegionOnly()
    {
        const string json = "{\"watchProviders\":[{\"iso_3166_1\":\"AU\",\"flatrate\":[{\"id\":1,\"name\":\"Other\",\"logoPath\":\"/o.png\"}]},"
            + "{\"iso_3166_1\":\"US\",\"buy\":[{\"id\":9,\"name\":\"Store\",\"logoPath\":\"/s.png\"}],"
            + "\"flatrate\":[{\"id\":8,\"name\":\"Netflix\",\"logoPath\":\"/n.png\"},{\"id\":2,\"name\":\"Bad\",\"logoPath\":\"//evil\"}]}]}";
        var providers = WatchProvidersBatch.ExtractSeerrFlatrate(json, "US")!;
        var only = Assert.Single(providers);
        Assert.Equal(new WatchProvidersBatch.Provider(8, "Netflix", "/n.png"), only);
        Assert.Empty(WatchProvidersBatch.ExtractSeerrFlatrate(json, "DE")!);
        Assert.Empty(WatchProvidersBatch.ExtractSeerrFlatrate("{}", "US")!);
        Assert.Null(WatchProvidersBatch.ExtractSeerrFlatrate("{", "US"));
        Assert.Null(WatchProvidersBatch.ExtractSeerrFlatrate("[]", "US"));
    }

    [Fact]
    public void OutputDistinguishesProviderAbsenceFromFailedLookupAndEscapesNames()
    {
        var providers = WatchProvidersBatch.ExtractFlatrate("{\"results\":{\"US\":{\"flatrate\":[{\"provider_id\":7,\"provider_name\":\"A & 日本語\",\"logo_path\":\"/a.png\"}],\"rent\":[{}]},\"AU\":{\"flatrate\":[{}]}}}", "US")!;
        Assert.Equal("A & 日本語", Assert.Single(providers).ProviderName);
        Assert.Empty(WatchProvidersBatch.ExtractFlatrate("{}", "US")!);
        Assert.Null(WatchProvidersBatch.ExtractFlatrate("{", "US"));
        Assert.Null(WatchProvidersBatch.ExtractFlatrate("[]", "US"));
        var items = new[] { new WatchProvidersBatch.Item("movie", 1), new WatchProvidersBatch.Item("tv", 2), new WatchProvidersBatch.Item("tv", 3) };
        using var result = JsonDocument.Parse(WatchProvidersBatch.Serialize("US", items, new Dictionary<string, List<WatchProvidersBatch.Provider>?> { ["movie:1"] = providers, ["tv:2"] = [] }));
        Assert.Equal("A & 日本語", result.RootElement.GetProperty("results").GetProperty("movie:1")[0].GetProperty("provider_name").GetString());
        Assert.Equal(0, result.RootElement.GetProperty("results").GetProperty("tv:2").GetArrayLength());
        Assert.Equal(JsonValueKind.Null, result.RootElement.GetProperty("results").GetProperty("tv:3").ValueKind);
    }
}
