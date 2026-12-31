using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags.Resolution;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags.Rendering;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace JE.Tests.Features.MediaTags;

[Collection("Plugin singleton")]
public class AwardTagsTests
{
    [Theory]
    [InlineData("123", true)] [InlineData("owner/chart-250", true)]
    [InlineData("https://example.com", false)] [InlineData("a/../b", false)]
    [InlineData("a/b?apikey=x", false)] [InlineData("", false)]
    public void ListConfigurationCannotEscapeProviderPath(string id, bool valid) => Assert.Equal(valid, AwardLists.IsListId(id));

    [Fact]
    public void UnrelatedAdminSavesDoNotRepublishAwardsOrWaitForTheCacheRebuildLock()
    {
        var config = new PluginConfiguration();
        var before = AwardTagsService.ConfigurationIdentity(config);
        config.TagLayout = "caption";
        Assert.Equal(before, AwardTagsService.ConfigurationIdentity(config));
        config.AwardsTagsEnabled = true;
        Assert.NotEqual(before, AwardTagsService.ConfigurationIdentity(config));
        before = AwardTagsService.ConfigurationIdentity(config);
        config.AwardsTagsImdbList = "123";
        Assert.NotEqual(before, AwardTagsService.ConfigurationIdentity(config));
    }

    [Fact]
    public void CacheCloneValueComparisonNativeHashAndStylesIncludeAwards()
    {
        var entry = new TagCacheEntry { Type = "Movie", Awards = new() { ImdbRank = 12, OscarWinner = true, OscarYear = 2024 } };
        var copy = entry.Clone();
        Assert.Equal(entry.Awards, copy.Awards);
        Assert.True(TagCacheEntry.ContentEquals(entry, copy));
        copy.Awards = copy.Awards! with { ImdbRank = 11 };
        Assert.False(TagCacheEntry.ContentEquals(entry, copy));
        Assert.NotEqual(PosterTagDataProvider.ContentHash(entry), PosterTagDataProvider.ContentHash(copy));
        Assert.Contains("Awards", JsonSerializer.Serialize(entry));
        var set = TagStyleSet.Parse("{\"v\":2,\"groups\":{\"awards\":{\"text\":\"#ffffff\"}},\"labels\":{\"awards:oscar\":{\"background\":\"#123456\"}}}", "default");
        Assert.NotNull(set.Resolve("awards", "oscar").Background);
        Assert.Contains("awards", JsonSerializer.Serialize(set.ToWebModel()));
    }

    [Fact]
    public void NativeAwardCaptionsComeFromTheWebVocabularyInTheSavedLanguage()
    {
        var entry = new TagCacheEntry { Type = "Movie", Awards = new() { ImdbRank = 12, CertifiedFresh = true, OscarWinner = true, EmmyWinner = true, LetterboxdRank = 24 } };
        PosterTagSettings Settings(string? locale) => PosterTagSettings.FromUserSettings(new() { AwardsTagsEnabled = true, TagLayoutSettingsVersion = 1, TagGroupCaps = new() { Awards = 0 }, NativePosterDateLocale = locale }, new PluginConfiguration { AwardsTagsEnabled = true });
        string[] Captions(PosterTagSettings settings) => Assert.Single(PosterTagResolver.Resolve(entry, settings, new("Movie", false, null, null, null), false)!.Groups).Tags.Cast<AwardTag>().Select(t => t.Text).ToArray();
        Assert.Equal(new[] { "Top 250", "Certified Fresh", "Oscar Winner", "Emmy Winner", "Top 250" }, Captions(Settings(null)));
        var german = Settings("de-DE");
        var keys = new[] { "awards_tags_label_imdbTop250", "awards_tags_label_certifiedFresh", "awards_tags_oscar", "awards_tags_emmy", "awards_tags_label_imdbTop250" };
        Assert.Equal(keys.Select(key => StatusRules.Text(key, german.StatusCulture)), Captions(german));
        Assert.Equal(Settings(null).Digest, Settings("en-GB").Digest); // English posters keep their tokens
        Assert.NotEqual(Settings(null).Digest, german.Digest);
    }

    [Fact]
    public void NativeCapsCornerOrderIncludeSwitchesAndEveryLogoMatchWeb()
    {
        var config = new PluginConfiguration { AwardsTagsEnabled = true };
        var user = new JellyfinEnhancedUserSettings { AwardsTagsEnabled = true, TagLayoutSettingsVersion = 1,
            TagGroupCaps = new() { Awards = 0 }, TagLayouts = new() { Corners = new() { Groups = [new() { Group = "awards", Slot = "bc" }] } } };
        var settings = PosterTagSettings.FromUserSettings(user, config);
        var entry = new TagCacheEntry { Type = "Movie", Awards = new() { ImdbRank = 12, CertifiedFresh = true, OscarWinner = true, EmmyWinner = true, LetterboxdRank = 24 } };
        var layout = PosterTagResolver.Resolve(entry, settings, new("Movie", false, null, null, null), false)!;
        var group = Assert.Single(layout.Groups);
        Assert.Equal(PosterTagCorner.BottomCenter, group.Corner);
        Assert.Equal(new[] { "imdbTop250", "certifiedFresh", "oscar", "emmy", "letterboxdTop250" }, group.Tags.Cast<AwardTag>().Select(t => t.Id));
        using var assets = PosterTagAssets.Load();
        using var renderer = new PosterTagRenderer();
        using var bitmap = new SkiaSharp.SKBitmap(360, 540); bitmap.Erase(SkiaSharp.SKColors.Gray);
        foreach (var id in group.Tags.Cast<AwardTag>().Select(t => t.Id)) Assert.NotNull(assets.GetVectorIcon("award-" + id));
        using var rendered = renderer.Render(bitmap, layout); Assert.NotNull(rendered);
        Assert.NotEqual(bitmap.Pixels, rendered.Pixels);
        user.TagGroupCaps.Awards = 2;
        var capped = PosterTagSettings.FromUserSettings(user, config);
        Assert.NotEqual(settings.Digest, capped.Digest);
        Assert.Equal(2, Assert.Single(PosterTagResolver.Resolve(entry, capped, new("Movie", false, null, null, null), false)!.Groups).Tags.Count);
        config.AwardsTagsEnabled = false;
        Assert.False(PosterTagSettings.FromUserSettings(user, config).AnyGroupEnabled);
    }

    [Fact]
    public void WinnerProjectionRejectsNominationsAndPreservesUnknownYears()
    {
        var awards = new AwardsCacheEntry { Confirmed = true, Awards = [
            new() { Name = "Academy Award for Best Picture", Result = "Nominated", Year = 2025 },
            new() { Name = "Primetime Emmy Award for Drama", Result = "Won", Year = 2024 },
            new() { Name = "Academy Award for Best Editing", Result = "Won" },
            new() { Name = "Unrelated award", Result = "Won", Year = 2026 }] };
        var result = AwardTagsService.MergeWinners(new(), awards, new PluginConfiguration());
        Assert.True(result.OscarWinner); Assert.Null(result.OscarYear);
        Assert.True(result.EmmyWinner); Assert.Equal(2024, result.EmmyYear);
    }

    [Fact]
    public void ChartParserSeparatesMediaTypesAndNeverMatchesInternalIdsOrOutOfChartRanks()
    {
        using var json = JsonDocument.Parse("{\"movies\":[{\"id\":999,\"ids\":{\"tmdb\":42},\"rank\":12},{\"id\":888,\"rank\":1},{\"ids\":{\"tmdb\":43},\"rank\":251}],\"shows\":[{\"ids\":{\"tmdb\":42},\"rank\":3}]}");
        var ranks = AwardLists.ParseList(json.RootElement);
        Assert.Equal(2, ranks.Count); Assert.Equal(12, ranks["movie:42"]); Assert.Equal(3, ranks["tv:42"]);
    }

    [Fact]
    public void ChartParserFoldsMdblistThousandStepRanksAndRejectsAListWithNoUsableRank()
    {
        using var scaled = JsonDocument.Parse("{\"movies\":[{\"ids\":{\"tmdb\":278},\"rank\":134000},{\"ids\":{\"tmdb\":1},\"rank\":1000}],\"shows\":[]}");
        var ranks = AwardLists.ParseList(scaled.RootElement);
        Assert.Equal(134, ranks["movie:278"]); Assert.Equal(1, ranks["movie:1"]);
        using var unusable = JsonDocument.Parse("{\"movies\":[{\"ids\":{\"tmdb\":5},\"rank\":999999}],\"shows\":[]}");
        Assert.Throws<JsonException>(() => AwardLists.ParseList(unusable.RootElement));
    }

    [Fact]
    public async Task NoKeyNeverCallsMdblistAndMasterOffDoesNoNetworkWork()
    {
        using var env = new ApiPluginFixture();
        using var transport = new IntegrationTransport((request, _) => {
            Assert.Equal("query.wikidata.org", request.RequestUri!.Host);
            return Task.FromResult(IntegrationTransport.Response("{\"results\":{\"bindings\":[]}}"));
        });
        using var mdblist = new MdblistService(transport, env.Core.Paths.Object, env.Core.Logger);
        using var wiki = new WikidataAwardsService(transport, env.Core.Paths.Object, env.Core.Logger);
        var service = new AwardTagsService(env.Core.Paths.Object, mdblist, wiki, env.Core.Logger);
        var config = env.Plugin.Configuration;
        await service.RefreshAsync([("movie", "42")], config, null, default);
        Assert.Equal(0, transport.Calls);
        config.AwardsTagsEnabled = true;
        await Task.WhenAll(service.RefreshAsync([("movie", "42")], config, null, default), service.RefreshAsync([("movie", "42")], config, null, default));
        Assert.Equal(1, transport.Calls);
        Assert.Null(service.GetCached("movie", "42", config)!.ImdbRank);
        var reopened = new AwardTagsService(env.Core.Paths.Object, mdblist, wiki, env.Core.Logger);
        await reopened.RefreshAsync([("movie", "42")], config, null, default);
        Assert.Equal(1, transport.Calls);
    }

    [Fact]
    public async Task ListsCertificationFailuresAndTtlUseDeterministicTransport()
    {
        using var pacing = new PassedDelays(250); // towards MDBList's next batch
        using var env = new ApiPluginFixture();
        var config = env.Plugin.Configuration;
        config.AwardsTagsEnabled = true; config.MdblistApiKey = "fixture-key";
        config.AwardsTagsOscar = false; config.AwardsTagsEmmy = false;
        var fail = false;
        using var transport = new IntegrationTransport((request, _) => {
            var path = request.RequestUri!.AbsolutePath;
            if (path == "/user") return Task.FromResult(IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000}"));
            if (fail) return Task.FromResult(IntegrationTransport.Response("{}", 503));
            if (path.StartsWith("/lists/")) return Task.FromResult(IntegrationTransport.Response("{\"movies\":[{\"ids\":{\"tmdb\":42},\"rank\":12}]}"));
            return Task.FromResult(IntegrationTransport.Response("[{\"ids\":{\"tmdb\":42},\"ratings\":[{\"source\":\"tomatoes\",\"score\":99,\"fresh\":1,\"certified\":true}]}]"));
        });
        using var mdblist = new MdblistService(transport, env.Core.Paths.Object, env.Core.Logger);
        using var wiki = new WikidataAwardsService(transport, env.Core.Paths.Object, env.Core.Logger);
        var service = new AwardTagsService(env.Core.Paths.Object, mdblist, wiki, env.Core.Logger);
        await service.RefreshAsync([("movie", "42")], config, null, default);
        var facts = service.GetCached("movie", "42", config)!;
        Assert.Equal(12, facts.ImdbRank); Assert.Equal(12, facts.LetterboxdRank); Assert.True(facts.CertifiedFresh);
        var calls = transport.Calls;
        await service.RefreshAsync([("movie", "42")], config, null, default); Assert.Equal(calls, transport.Calls);
        // Expire the persisted refresh TTL, then exercise the one-hour failure backoff.
        var path = Path.Combine(env.Core.ConfigRoot, "award-tags.json");
        var disk = JsonSerializer.Deserialize<AwardTagsService.Disk>(File.ReadAllText(path))!;
        foreach (var title in disk.Titles.Values) title.NextRefresh = 0;
        foreach (var list in disk.Lists.Values) list.NextRefresh = 0;
        File.WriteAllText(path, JsonSerializer.Serialize(disk));
        fail = true;
        var retry = new AwardTagsService(env.Core.Paths.Object, mdblist, wiki, env.Core.Logger);
        await retry.RefreshAsync([("movie", "42")], config, null, default);
        Assert.Equal(facts, retry.GetCached("movie", "42", config));
        calls = transport.Calls;
        await retry.RefreshAsync([("movie", "42")], config, null, default); Assert.Equal(calls, transport.Calls);
        config.MdblistApiKey = ""; Assert.Null(retry.GetCached("movie", "42", config));
        Assert.DoesNotContain("fixture-key", File.ReadAllText(path));
    }

    /// <summary>What was looked up while a week lay between two refreshes is due once a day does, and not again before it is over.</summary>
    [Fact]
    public async Task FewerHoursBetweenTwoRefreshesCountForWhatIsAlreadyKnown()
    {
        using var env = new ApiPluginFixture();
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response("{\"results\":{\"bindings\":[]}}")));
        using var mdblist = new MdblistService(transport, env.Core.Paths.Object, env.Core.Logger);
        using var wiki = new WikidataAwardsService(transport, env.Core.Paths.Object, env.Core.Logger);
        var service = new AwardTagsService(env.Core.Paths.Object, mdblist, wiki, env.Core.Logger);
        var config = env.Plugin.Configuration;
        config.AwardsTagsEnabled = true;
        long Due() => Assert.Single(JsonSerializer.Deserialize<AwardTagsService.Disk>(File.ReadAllText(Path.Combine(env.Core.ConfigRoot, "award-tags.json")))!.Titles.Values).NextRefresh;
        config.AwardsTagsRefreshHours = 168;
        await service.RefreshAsync([("movie", "42")], config, null, default);
        var week = Due();
        await service.RefreshAsync([("movie", "42")], config, null, default);
        Assert.Equal(week, Due());
        config.AwardsTagsRefreshHours = 24;
        await service.RefreshAsync([("movie", "42")], config, null, default);
        var day = Due();
        Assert.True(day < week);
        await service.RefreshAsync([("movie", "42")], config, null, default);
        Assert.Equal(day, Due());
    }

    /// <summary>
    /// The snapshot holds the current library under the current configuration: what an earlier configuration fetched,
    /// and titles that left the library, are dropped by the next completed refresh instead of being saved for ever.
    /// </summary>
    [Fact]
    public async Task ACompletedRefreshDropsOldConfigurationsAndTitlesNoLongerInTheLibrary()
    {
        using var env = new ApiPluginFixture();
        var config = env.Plugin.Configuration;
        config.AwardsTagsEnabled = true; config.MdblistApiKey = "fixture-key";
        config.AwardsTagsOscar = config.AwardsTagsEmmy = config.AwardsTagsCertifiedFresh = config.AwardsTagsLetterboxd = false;
        using var cancelled = new CancellationTokenSource();
        using var transport = new IntegrationTransport((request, _) =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path.Contains("125", StringComparison.Ordinal)) cancelled.Cancel();
            return Task.FromResult(IntegrationTransport.Response(path == "/user" ? "{\"rate_limit\":1000,\"rate_limit_remaining\":1000}" : "{\"movies\":[{\"ids\":{\"tmdb\":42},\"rank\":12}]}"));
        });
        using var mdblist = new MdblistService(transport, env.Core.Paths.Object, env.Core.Logger);
        using var wiki = new WikidataAwardsService(transport, env.Core.Paths.Object, env.Core.Logger);
        var service = new AwardTagsService(env.Core.Paths.Object, mdblist, wiki, env.Core.Logger);
        AwardTagsService.Disk Saved() => JsonSerializer.Deserialize<AwardTagsService.Disk>(File.ReadAllText(Path.Combine(env.Core.ConfigRoot, "award-tags.json")))!;
        config.AwardsTagsImdbList = "123";
        await service.RefreshAsync([("movie", "42"), ("movie", "43")], config, null, default);
        config.AwardsTagsImdbList = "124";
        await service.RefreshAsync([("movie", "42"), ("movie", "43")], config, null, default);
        Assert.Equal(2, Saved().Titles.Count);
        Assert.Single(Saved().Lists);

        await service.RefreshAsync([("movie", "42")], config, null, default);
        Assert.EndsWith(":movie:42", Assert.Single(Saved().Titles.Keys));
        // A library that lists nothing (not scanned yet) is no reason to forget its facts.
        await service.RefreshAsync([], config, null, default);
        Assert.Equal(12, service.GetCached("movie", "42", config)!.ImdbRank);
        // A cancelled pass is not complete: nothing is dropped.
        config.AwardsTagsImdbList = "125";
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => service.RefreshAsync([("movie", "44")], config, null, cancelled.Token));
        Assert.EndsWith(":movie:42", Assert.Single(Saved().Titles.Keys));
    }

    [Fact]
    public async Task CancellationPropagatesWithoutCachingAnUnconfirmedWikidataMiss()
    {
        using var env = new ApiPluginFixture();
        env.Plugin.Configuration.AwardsTagsEnabled = true;
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var transport = new IntegrationTransport(async (_, token) => { entered.TrySetResult(); await Task.Delay(Timeout.Infinite, token); return IntegrationTransport.Response(); });
        using var mdblist = new MdblistService(transport, env.Core.Paths.Object, env.Core.Logger);
        using var wiki = new WikidataAwardsService(transport, env.Core.Paths.Object, env.Core.Logger);
        var service = new AwardTagsService(env.Core.Paths.Object, mdblist, wiki, env.Core.Logger);
        using var cancel = new CancellationTokenSource();
        var pending = service.RefreshAsync([("movie", "42")], env.Plugin.Configuration, null, cancel.Token);
        await entered.Task.WaitAsync(Until.Hang); cancel.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => pending);
        Assert.Null(service.GetCached("movie", "42", env.Plugin.Configuration));
    }
}
