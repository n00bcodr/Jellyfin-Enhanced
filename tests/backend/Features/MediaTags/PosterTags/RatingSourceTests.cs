using Microsoft.AspNetCore.Mvc;
using MediaBrowser.Controller.Session;
using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags.Rendering;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Globalization;
using Moq;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Admin.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Settings;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Mdblist;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Tmdb;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance;

namespace JE.Tests.Features.MediaTags;

[Collection("Plugin singleton")]
public sealed class RatingSourceTests : IDisposable
{
    // The quarter of a second towards MDBList's next batch, in the warmer and in the bulk runner.
    private readonly PassedDelays _pacing = new(250);
    public void Dispose() => _pacing.Dispose();

    [Fact]
    public void RetiredAniListStyleOverrideIsIgnoredNotRejected()
    {
        var doc = "{\"v\":2,\"preset\":\"default\",\"labels\":{\"rating:aniList\":{\"text\":\"#ffffff\"}}}";
        Assert.True(TagStyleSet.TryValidate(doc, null, out var set, out var error), error);
        Assert.DoesNotContain("aniList", set.Serialize());
    }

    // MDBList has no AniList rating, so it is not a source: a stored choice of it is dropped like any unknown id,
    // and the native resolver, Tag Styles and the logo set no longer know it.
    [Fact]
    public void AniListIsNoLongerARatingSource()
    {
        Assert.DoesNotContain("aniList", RatingSourceSettings.SourceIds);
        Assert.Equal(new[] { "imdb" }, RatingSourceSettings.NormalizeSources(["aniList", "imdb"]));
        Assert.DoesNotContain(TagStyleKeys.RatingLabels, label => label.Key == "aniList");
        using var assets = PosterTagAssets.Load();
        Assert.Null(assets.GetSourceLogo("aniList", true));
    }

    [Fact]
    public void AnimeAndCriticSourcesMapFromMdblistInTheirNativeUnits()
    {
        MdblistRatingSource R(string id, double score) => new() { Source = id, Score = score };
        var entry = new MdblistCacheEntry
        {
            Found = true,
            Ratings = [R("myanimelist", 84), R("metacriticuser", 79), R("rogerebert", 87.5), R("master", 78)],
        };
        var ratings = TagSourceRatings.FromMdblist(entry)!;
        Assert.Equal(8.4, ratings.Get("myAnimeList")!.Value, 3);
        Assert.Equal(7.9, ratings.Get("metacriticUser")!.Value, 3);
        Assert.Equal(3.5, ratings.Get("rogerEbert")!.Value, 3);
        Assert.Equal(78, ratings.Get("mdblist")!.Value, 3);
        foreach (var id in new[] { "myAnimeList", "metacriticUser", "rogerEbert", "mdblist" })
            Assert.Contains(id, RatingSourceSettings.SourceIds);
    }

    // The native resolver and renderer take the same four: their own scales and texts (as the web chips), the
    // minimum on the scale of ten, a label for Tag Styles, and the bundled logo each tile draws.
    [Fact]
    public void NativePostersResolveTheAnimeAndCriticSourcesOnTheirOwnScalesWithALogoEach()
    {
        string[] added = ["myAnimeList", "metacriticUser", "rogerEbert", "mdblist"];
        var entry = new TagCacheEntry { Type = "Movie", Ratings = new() { MyAnimeList = 8.4, MetacriticUser = 7.9, RogerEbert = 3.5, Mdblist = 78 } };
        PosterTagSettings Settings(double minimum) => PosterTagSettings.FromSettingsJson(JsonSerializer.Serialize(new JellyfinEnhancedUserSettings
            { RatingTagsEnabled = true, RatingTagsSources = added, RatingTagsMinScore = minimum, TagLayoutSettingsVersion = 1, TagGroupCaps = new() { Rating = 5 } }), new PluginConfiguration());
        RatingTag[] Tags(TagCacheEntry from, double minimum) => Assert.Single(PosterTagResolver.Resolve(from, Settings(minimum), new("Movie", false, null, null, null), false)!.Groups).Tags.Cast<RatingTag>().ToArray();

        var all = Tags(entry, 0);
        Assert.Equal(added, all.Select(tag => tag.SourceId));
        Assert.Equal(new[] { "8.4", "7.9", "3.5", "78%" }, all.Select(tag => tag.Text));
        Assert.All(all, tag => Assert.True(tag.IsSource));
        // 8.4, 7.9, 8.75 (3.5 of 4) and 7.8 out of ten.
        Assert.Equal(new[] { "myAnimeList", "rogerEbert" }, Tags(entry, 8).Select(tag => tag.SourceId));
        // A score past its scale is held at the scale's top, not shown as it came.
        var over = new TagCacheEntry { Type = "Movie", Ratings = new() { MyAnimeList = 12, RogerEbert = 5, MetacriticUser = 11 } };
        Assert.Equal(new[] { "10.0", "10.0", "4.0" }, Tags(over, 0).Select(tag => tag.Text));

        using var assets = PosterTagAssets.Load();
        foreach (var id in added)
        {
            Assert.NotNull(assets.GetSourceLogo(id, true));
            Assert.Contains(TagStyleKeys.RatingLabels, label => label.Key == id);
        }
    }

    [Fact]
    public void MapsNormalizedAndRawNativeValuesWithoutInventingMissingScores()
    {
        var entry = new MdblistCacheEntry { Found = true, Ratings = [
            new() { Source = "imdb", Score = 81, Value = 8.2 }, new() { Source = "tmdb", Value = 81 },
            new() { Source = "tomatoes", Score = 92 }, new() { Source = "popcorn", Value = 88 },
            new() { Source = "metacritic", Value = 74 }, new() { Source = "letterboxd", Score = 82 }, new() { Source = "trakt", Value = 85 }] };
        var ratings = TagSourceRatings.FromMdblist(entry)!;
        Assert.Equal(8.1, ratings.Imdb); Assert.Equal(81, ratings.Tmdb);
        Assert.Equal(92, ratings.RtCritic); Assert.Equal(88, ratings.RtAudience);
        Assert.Equal(74, ratings.Metacritic); Assert.Equal(4.1, ratings.Letterboxd); Assert.Equal(85, ratings.Trakt);
        Assert.Null(TagSourceRatings.FromMdblist(new() { Found = false }));
        Assert.Null(TagSourceRatings.FromMdblist(new() { Found = true, Ratings = [new() { Source = "imdb", Value = double.NaN }] }));
        Assert.Equal(0, TagSourceRatings.FromMdblist(new() { Found = true, Ratings = [new() { Source = "imdb", Value = 0 }] })!.Imdb);
        var json = JsonSerializer.Serialize(ratings);
        Assert.Contains("\"rtCritic\":92", json); Assert.DoesNotContain("apikey", json);
    }

    [Fact]
    public void NormalizesPreferencesAndPreservesLegacyAndEmptyLists()
    {
        Assert.Null(RatingSourceSettings.NormalizeSources(null));
        Assert.Empty(RatingSourceSettings.NormalizeSources([])!);
        Assert.Equal(new[] { "trakt", "imdb" }, RatingSourceSettings.NormalizeSources(["trakt", "invalid", "imdb", "trakt"]));
        Assert.Equal(0, RatingSourceSettings.NormalizeMinimum(double.NaN));
        Assert.Equal(10, RatingSourceSettings.NormalizeMinimum(90));
        Assert.Equal(new[] { "community", "critic" }, RatingSourceSettings.Defaults(new PluginConfiguration()));
        Assert.Null(new JellyfinEnhancedUserSettings().RatingTagsSources);
        Assert.Equal(new[] { "critic" }, RatingSourceSettings.Defaults(new PluginConfiguration { RatingTagsShowCommunity = false }));
    }

    [Fact]
    public void CacheCloneComparisonAndNativeHashesIncludeEverySourceFact()
    {
        var original = new TagCacheEntry { Type = "Movie", Ratings = new() { Imdb = 8.1 } };
        var copy = original.Clone();
        Assert.Same(original.Ratings, copy.Ratings);
        Assert.True(TagCacheEntry.ContentEquals(original, copy));
        var firstHash = PosterTagDataProvider.ContentHash(original);
        copy.Ratings = copy.Ratings! with { RtAudience = 90 };
        Assert.False(TagCacheEntry.ContentEquals(original, copy));
        Assert.NotEqual(firstHash, PosterTagDataProvider.ContentHash(copy));
    }

    [Fact]
    public void NativeSourcesFollowOrderMinimumCapStylesAndDigest()
    {
        var user = new JellyfinEnhancedUserSettings { RatingTagsEnabled = true, RatingTagsSources = ["letterboxd", "metacritic", "imdb", "tmdb"], RatingTagsMinScore = 8, RatingTagsColorByScore = true,
            TagLayoutSettingsVersion = 1, TagGroupCaps = new() { Rating = 2 } };
        var settings = PosterTagSettings.FromSettingsJson(JsonSerializer.Serialize(user), new PluginConfiguration());
        var entry = new TagCacheEntry { Type = "Movie", Ratings = new() { Letterboxd = 4.1, Metacritic = 74, Imdb = 8.1, Tmdb = 81 } };
        var layout = PosterTagResolver.Resolve(entry, settings, new("Movie", false, null, null, null), false)!;
        var tags = Assert.Single(layout.Groups).Tags.Cast<RatingTag>().ToArray();
        Assert.Equal(new[] { "letterboxd", "imdb" }, tags.Select(tag => tag.SourceId));
        Assert.Equal(new[] { "4.1", "8.1" }, tags.Select(tag => tag.Text));
        Assert.All(tags, tag => Assert.Equal("#66bb6a", tag.ScoreColor));
        foreach (var id in RatingSourceSettings.SourceIds.Skip(2)) Assert.Contains(TagStyleKeys.RatingLabels, label => label.Key == id);
        using var assets = PosterTagAssets.Load();
        foreach (var id in RatingSourceSettings.SourceIds.Skip(2)) Assert.NotNull(assets.GetVectorIcon("rating-" + id));
        user.RatingTagsSources = ["imdb", "letterboxd"];
        Assert.NotEqual(settings.Digest, PosterTagSettings.FromSettingsJson(JsonSerializer.Serialize(user), new PluginConfiguration()).Digest);
        user.RatingTagsSources = [];
        Assert.Null(PosterTagResolver.Resolve(entry, PosterTagSettings.FromSettingsJson(JsonSerializer.Serialize(user), new PluginConfiguration()), new("Movie", false, null, null, null), false));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void NativeRendererDrawsEverySourceLogoOrCompactDotAndKeepsTileColoursDistinct(bool compact)
    {
        using var renderer = new PosterTagRenderer();
        using var source = new SkiaSharp.SKBitmap(360, 540); source.Erase(SkiaSharp.SKColors.Gray);
        foreach (var id in RatingSourceSettings.SourceIds.Skip(2))
        {
            var kind = Enum.Parse<PosterRatingSource>(id, true);
            PosterTagLayout Layout(string colour) => new([new(PosterTagGroup.Rating, PosterTagCorner.BottomRight,
                [new RatingTag(kind, "8.1", true, colour, compact)])], false, false);
            var plan = renderer.Plan(360, 540, Layout("#ef5350"));
            var chip = Assert.Single(Assert.Single(plan.Groups).Items);
            Assert.Equal(compact ? 2 : 14, chip.IconWidth);
            using var red = renderer.Render(source, Layout("#ef5350"));
            using var green = renderer.Render(source, Layout("#66bb6a"));
            Assert.NotNull(red); Assert.NotNull(green); Assert.NotEqual(red.Pixels, green.Pixels);
        }
    }

    /// <summary>On a scale of five 59% and 60% are both "3.0": the second film still gets its own tomato, not the kept tile of the first.</summary>
    [Theory]
    [InlineData(59, 60)]
    [InlineData(60, 59)]
    public void ATomatoIsNotTakenFromAnotherFilmWithTheSameScore(double first, double second)
    {
        var settings = PosterTagSettings.FromUserSettings(new() { RatingTagsEnabled = true, RatingTagsSources = ["rtCritic"] },
            new PluginConfiguration { MdblistRatingsScaleOnPosters = true, MdblistRatingsScale = "5" }, null);
        PosterTagLayout Film(double score) => PosterTagResolver.Resolve(new() { Type = "Movie", Ratings = new() { RtCritic = score } }, settings, new("Movie", false, null, null, null), false)!;
        using var source = new SkiaSharp.SKBitmap(360, 540); source.Erase(SkiaSharp.SKColors.Gray);
        using var warm = new PosterTagRenderer();
        using var cold = new PosterTagRenderer(0);
        using var before = warm.Render(source, Film(first));
        using var expected = cold.Render(source, Film(second));
        using var actual = warm.Render(source, Film(second));
        Assert.All([first, second], score => Assert.Equal("3.0", Assert.IsType<RatingTag>(Assert.Single(Assert.Single(Film(score).Groups).Tags)).Text));
        Assert.False(before!.Pixels.SequenceEqual(expected!.Pixels), "the two tomatoes differ");
        Assert.True(actual!.Pixels.SequenceEqual(expected.Pixels), $"the film at {second}% wears the tomato of the film at {first}%");
    }

    [Fact]
    public async Task BatchesAreBoundedShareFreshCacheAndStopAtQuotaFloor()
    {
        using var fixture = new ApiPluginFixture();
        fixture.Plugin.Configuration.MdblistApiKey = "fixture-key";
        var batchSizes = new List<int>();
        using var transport = new IntegrationTransport(async (request, _) => {
            if (request.RequestUri!.AbsolutePath == "/user") return IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000}");
            using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync());
            var ids = body.RootElement.GetProperty("ids").EnumerateArray().Select(v => v.GetInt64()).ToArray();
            batchSizes.Add(ids.Length);
            return IntegrationTransport.Response(JsonSerializer.Serialize(ids.Select(id => new { ids = new { tmdb = id }, ratings = new[] { new { source = "imdb", score = 81 } } })));
        });
        using var service = new MdblistService(transport, fixture.Core.Paths.Object, fixture.Core.Logger);
        var titles = Enumerable.Range(1, 151).Select(id => ("movie", id.ToString())).ToArray();
        await Task.WhenAll(service.WarmTagRatingsAsync(titles, default), service.WarmTagRatingsAsync(titles, default));
        Assert.Equal(new[] { 150, 1 }, batchSizes);
        Assert.False(service.NeedsFetch("movie", "1"));
        Assert.Equal(8.1, TagSourceRatings.FromMdblist(service.GetCachedEntry("movie", "1"))!.Imdb);
    }

    [Theory]
    [InlineData(.45f, 59.5f, "0.5", "60%", true)]
    [InlineData(.0000001f, 59.500001f, "—", "60%", true)]
    public void LegacyFloatProjectionMatchesBatchAndBrowserRounding(float community, float critic, string communityText, string criticText, bool fresh)
    {
        var settings = PosterTagSettings.FromSettingsJson("{ratingTagsEnabled:true}", new PluginConfiguration());
        var entry = new TagCacheEntry { Type = "Movie", CommunityRating = community, CriticRating = critic };
        var tags = PosterTagResolver.Resolve(entry, settings, new("Movie", false, null, null, null), false)!.Groups.Single().Tags.Cast<RatingTag>().ToArray();
        Assert.Equal(criticText, tags[0].Text); Assert.Equal(fresh, tags[0].Fresh); Assert.Equal(communityText, tags[1].Text);
    }

    [Theory]
    [InlineData(5, 200)]
    [InlineData(1000, 500)]
    public async Task QuotaExhaustionAndFailedBatchesUseShortRetryWithoutRepeatedUpstreamCalls(int remaining, int status)
    {
        using var fixture = new ApiPluginFixture(); fixture.Plugin.Configuration.MdblistApiKey = "fixture-key";
        var requests = 0;
        using var transport = new IntegrationTransport((request, _) => {
            if (request.RequestUri!.AbsolutePath == "/user") return Task.FromResult(IntegrationTransport.Response($"{{\"rate_limit\":1000,\"rate_limit_remaining\":{remaining}}}"));
            requests++;
            return Task.FromResult(IntegrationTransport.Response("{}", status));
        });
        using var service = new MdblistService(transport, fixture.Core.Paths.Object, fixture.Core.Logger);
        await service.WarmTagRatingsAsync(new[] { ("movie", "1") }, default);
        await service.WarmTagRatingsAsync(new[] { ("movie", "1") }, default);
        Assert.Equal(remaining <= 5 ? 0 : 1, requests);
        if (remaining <= 5)
        {
            Assert.Null(service.GetCachedEntry("movie", "1"));
            Assert.True(service.NeedsFetch("movie", "1"));
        }
        else
        {
            Assert.False(service.GetCachedEntry("movie", "1")!.Confirmed);
            Assert.False(service.NeedsFetch("movie", "1"));
        }
    }

    [Fact]
    public async Task AFailedRefreshKeepsTheLastGoodScoresAndRetriesAfterTheShortTtl()
    {
        using var fixture = new ApiPluginFixture(); fixture.Plugin.Configuration.MdblistApiKey = "fixture-key";
        var batches = 0;
        using var transport = new IntegrationTransport((request, _) => {
            if (request.RequestUri!.AbsolutePath == "/user") return Task.FromResult(IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000}"));
            batches++;
            return Task.FromResult(IntegrationTransport.Response("{}", 503));
        });
        using var service = new MdblistService(transport, fixture.Core.Paths.Object, fixture.Core.Logger);
        var eightDaysAgo = DateTimeOffset.UtcNow.AddDays(-8).ToUnixTimeMilliseconds();
        service.MergeMediaBatchIntoCache("movie", ["1"], new Dictionary<string, MdblistCacheEntry>
        {
            ["1"] = new() { Found = true, Confirmed = true, FetchedAtUnixMs = eightDaysAgo, Ratings = [new() { Source = "imdb", Score = 81 }] },
        });
        var seeded = service.GetCachedEntry("movie", "1")!;
        seeded.FetchedAtUnixMs = eightDaysAgo;
        Assert.True(service.NeedsFetch("movie", "1"));

        await service.WarmTagRatingsAsync(new[] { ("movie", "1") }, default);
        await service.WarmTagRatingsAsync(new[] { ("movie", "1") }, default);

        Assert.Equal(1, batches);
        var kept = service.GetCachedEntry("movie", "1")!;
        Assert.True(kept.Found);
        Assert.Equal(81, Assert.Single(kept.Ratings).Score);
        Assert.Equal(eightDaysAgo, kept.FetchedAtUnixMs);
        Assert.InRange(kept.RetryAfterUnixMs!.Value - DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), TimeSpan.FromMinutes(55).TotalMilliseconds, TimeSpan.FromHours(1).TotalMilliseconds);
        Assert.False(service.NeedsFetch("movie", "1"));
        Assert.NotNull(TagSourceRatings.FromMdblist(kept));

        kept.RetryAfterUnixMs = DateTimeOffset.UtcNow.AddSeconds(-1).ToUnixTimeMilliseconds();
        Assert.True(service.NeedsFetch("movie", "1"));
    }

    [Fact]
    public void AConfirmedAnswerReplacesKeptScoresAndAFailureWithoutScoresStaysAPlaceholder()
    {
        var good = new MdblistCacheEntry { Found = true, Confirmed = true, FetchedAtUnixMs = 1, Ratings = [new() { Source = "imdb", Score = 81 }] };
        var miss = new MdblistCacheEntry { Found = false, Confirmed = true, FetchedAtUnixMs = 2 };
        var failure = new MdblistCacheEntry { Found = false, Confirmed = false, FetchedAtUnixMs = 3 };
        Assert.Same(miss, MdblistService.KeepLastGood(good, miss));
        Assert.Same(failure, MdblistService.KeepLastGood(null, failure));
        Assert.Same(failure, MdblistService.KeepLastGood(miss, failure));
        Assert.Equal(1, MdblistService.KeepLastGood(good, failure).FetchedAtUnixMs);
    }

    [Fact]
    public async Task OverlappingBulkAndIncrementalBatchesNeverCrossTheReserve()
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        config.MdblistApiKey = "fixture-key";
        config.MdblistRatingsEnabled = true;
        config.MdblistRatingsFetchEnabled = true;
        config.MdblistFetchReserve = 400;
        var firstBatch = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var batches = 0;
        using var transport = new IntegrationTransport(async (request, token) => {
            if (request.RequestUri!.AbsolutePath == "/user") return IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":401}");
            if (Interlocked.Increment(ref batches) == 1)
            {
                firstBatch.SetResult();
                await release.Task.WaitAsync(token);
            }
            return IntegrationTransport.Response("[]");
        });
        using var service = new MdblistService(transport, f.Core.Paths.Object, f.Core.Logger);
        var library = new Mock<ILibraryManager>();
        library.Holds(new BaseItem[] { new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "1" } } });
        var bulk = new Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks.MdblistRatingsFetchTask(library.Object, service, f.Core.Logger).ExecuteAsync(new Progress<double>(), default);
        Task incremental;
        int overlapping;
        try
        {
            // The bulk batch is on its way, so the quota still reads 401: the other caller either queues behind it or
            // passes that stale "401 > 400" check and sends its own batch before its call comes back.
            await firstBatch.Task.WaitAsync(Until.Hang);
            incremental = service.WarmTagRatingsAsync(new[] { ("movie", "2") }, default, 400);
            Assert.False(incremental.IsCompleted);
            overlapping = Volatile.Read(ref batches);
        }
        finally { release.TrySetResult(); }
        await Task.WhenAll(bulk, incremental).WaitAsync(Until.Hang);
        Assert.Equal(1, overlapping);
        Assert.Equal(1, batches);
        Assert.Equal(400, service.RemainingQuota());
        Assert.True(service.NeedsFetch("movie", "1") != service.NeedsFetch("movie", "2"));
    }

    [Fact]
    public async Task LateAccountStatusFromTheBulkRunnerNeverRestoresSpentQuota()
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        config.MdblistApiKey = "fixture-key";
        config.MdblistRatingsEnabled = true;
        config.MdblistRatingsFetchEnabled = true;
        config.MdblistFetchReserve = 400;
        var firstUser = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseUser = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var users = 0;
        var batches = 0;
        using var transport = new IntegrationTransport(async (request, token) => {
            if (request.RequestUri!.AbsolutePath == "/user")
            {
                // The runner's own /user (the first) answers 401 only after the warmer has spent one request.
                if (Interlocked.Increment(ref users) == 1)
                {
                    firstUser.SetResult();
                    await releaseUser.Task.WaitAsync(token);
                }
                return IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":401}");
            }
            Interlocked.Increment(ref batches);
            return IntegrationTransport.Response("[]");
        });
        using var service = new MdblistService(transport, f.Core.Paths.Object, f.Core.Logger);
        var library = new Mock<ILibraryManager>();
        library.Holds(new BaseItem[] { new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "1" } } });
        var bulk = new Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks.MdblistRatingsFetchTask(library.Object, service, f.Core.Logger).ExecuteAsync(new Progress<double>(), default);
        await firstUser.Task.WaitAsync(Until.Hang);
        try
        {
            await service.WarmTagRatingsAsync([("movie", "2")], default, 400);
            Assert.Equal(400, service.RemainingQuota());
        }
        finally { releaseUser.TrySetResult(); }
        await bulk.WaitAsync(Until.Hang);
        Assert.Equal(1, batches);
        Assert.Equal(400, service.RemainingQuota());
        Assert.True(service.NeedsFetch("movie", "1"));
    }

    [Fact]
    public async Task ForcedAccountStatusRefreshStartedBeforeABatchIsReconciledWithItsSpend()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.MdblistApiKey = "fixture-key";
        var forcedUser = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseUser = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var users = 0;
        var batches = 0;
        using var transport = new IntegrationTransport(async (request, token) => {
            if (request.RequestUri!.AbsolutePath == "/user")
            {
                if (Interlocked.Increment(ref users) == 2)
                {
                    forcedUser.SetResult();
                    await releaseUser.Task.WaitAsync(token);
                }
                return IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":401}");
            }
            Interlocked.Increment(ref batches);
            return IntegrationTransport.Response("[]");
        });
        using var service = new MdblistService(transport, f.Core.Paths.Object, f.Core.Logger);
        Assert.Equal(401, (await service.GetAccountStatusAsync(default))!.RateLimitRemaining);
        // As the settings page's status check does: a forced refresh of the saved key, answered late.
        var forced = service.GetAccountStatusAsync(default, forceRefresh: true);
        await forcedUser.Task.WaitAsync(Until.Hang);
        try
        {
            await service.WarmTagRatingsAsync([("movie", "1")], default, 400);
            Assert.Equal(400, service.RemainingQuota());
        }
        finally { releaseUser.TrySetResult(); }
        Assert.Equal(400, (await forced.WaitAsync(Until.Hang))!.RateLimitRemaining);
        Assert.Equal(400, service.RemainingQuota());
        await service.WarmTagRatingsAsync(new[] { ("movie", "2") }, default, 400);
        Assert.Equal(1, batches);
        Assert.True(service.NeedsFetch("movie", "2"));
    }

    [Theory]
    [InlineData(503)]
    [InlineData(429)]
    public async Task UnknownQuotaStatusSkipsBackgroundEnrichmentAndLeavesTitlesRetryable(int userStatus)
    {
        using var fixture = new ApiPluginFixture(); fixture.Plugin.Configuration.MdblistApiKey = "fixture-key";
        var requests = 0;
        using var transport = new IntegrationTransport((request, _) => {
            if (request.RequestUri!.AbsolutePath == "/user") return Task.FromResult(IntegrationTransport.Response("{}", userStatus));
            requests++;
            return Task.FromResult(IntegrationTransport.Response("[{\"ids\":{\"tmdb\":1},\"ratings\":[{\"source\":\"imdb\",\"score\":81}]}]"));
        });
        using var service = new MdblistService(transport, fixture.Core.Paths.Object, fixture.Core.Logger);
        await service.WarmTagRatingsAsync(new[] { ("movie", "1") }, default, 400);
        await service.WarmTagRatingsAsync(new[] { ("movie", "1") }, default);
        Assert.Equal(0, requests);
        Assert.Null(service.GetCachedEntry("movie", "1"));
        Assert.True(service.NeedsFetch("movie", "1"));
    }

    [Fact]
    public void RemovingTheConfiguredKeyDropsCachedAndMemoizedSourceFactsWithoutMutatingTheSharedEntry()
    {
        using var fixture = new ApiPluginFixture();
        var entry = new TagCacheEntry { Type = "Movie", Ratings = new() { Imdb = 8.1 }, CommunityRating = 8 };
        fixture.Plugin.Configuration.MdblistApiKey = "fixture-key";
        Assert.Same(entry, TagCacheService.ApplySourceRatingAvailability(entry));
        fixture.Plugin.Configuration.MdblistApiKey = "";
        var unavailable = TagCacheService.ApplySourceRatingAvailability(entry);
        Assert.NotSame(entry, unavailable); Assert.Null(unavailable.Ratings); Assert.NotNull(entry.Ratings);
        Assert.Equal(entry.CommunityRating, unavailable.CommunityRating);
    }

    [Fact]
    public void CacheProjectionUsesSeriesForChildrenAndRequiresKey()
    {
        using var fixture = new ApiPluginFixture();
        using var transport = new IntegrationTransport((_, _) => throw new InvalidOperationException("No network"));
        using var service = new MdblistService(transport, fixture.Core.Paths.Object, fixture.Core.Logger);
        service.MergeMediaBatchIntoCache("tv", ["123"], new Dictionary<string, MdblistCacheEntry> { ["123"] = new() { Found = true, Ratings = [new() { Source = "imdb", Score = 81 }] } });
        var series = new Series { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "123" } };
        var episode = new Episode { SeriesId = series.Id };
        var library = new Mock<ILibraryManager>(); library.Setup(l => l.GetItemById<BaseItem>(series.Id)).Returns(series);
        using var cache = new TagCacheService(library.Object, fixture.Core.Paths.Object, Mock.Of<ILocalizationManager>(), fixture.Core.Logger, new MatroskaLanguageCache(fixture.Core.Paths.Object, fixture.Core.Logger), service);
        Assert.Null(cache.GetSourceRatings(episode));
        fixture.Plugin.Configuration.MdblistApiKey = "fixture-key";
        Assert.Equal(8.1, cache.GetSourceRatings(episode)!.Imdb);
        Assert.Equal(cache.GetSourceRatings(series), cache.GetSourceRatings(new Season { SeriesId = series.Id }));
    }
    [Theory]
    [InlineData(false, false, false)]
    [InlineData(true, false, true)]
    [InlineData(false, true, true)]
    public void EnrichmentRequiresEnabledNamedSourceDemand(bool adminOn, bool userOn, bool fetches)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.MdblistApiKey = "fixture-key";
        f.Plugin.Configuration.RatingTagsEnabled = adminOn;
        f.Plugin.Configuration.RatingTagsSources = ["imdb"];
        f.Core.Write(Guid.NewGuid().ToString("N"), JsonSerializer.Serialize(new JellyfinEnhancedUserSettings { RatingTagsEnabled = userOn, RatingTagsSources = ["imdb"] }));
        var requests = 0;
        using var transport = new IntegrationTransport((request, _) => {
            requests++;
            return Task.FromResult(IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/user"
                ? "{\"rate_limit\":1000,\"rate_limit_remaining\":1000}" : "[]"));
        });
        using var service = new MdblistService(transport, f.Core.Paths.Object, f.Core.Logger);
        var movie = new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "123" } };
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns(Array.Empty<Guid>());
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns(new BaseItem[] { movie });
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger), service);
        cache.BuildFullCache(null, default);
        cache.WarmSourceRatingsForItems([movie], default);
        cache.BuildEntryOnDemand(movie);
        // Status, the batch, and the title's own lookup: the batch answer ("[]") left it out.
        Assert.Equal(fetches ? 3 : 0, requests);
        if (!fetches)
        {
            f.Plugin.Configuration.RatingTagsEnabled = true;
            f.Plugin.Configuration.RatingTagsSources = ["community", "critic"];
            cache.BuildFullCache(null, default);
            cache.WarmSourceRatingsForItems([movie], default);
            Assert.Equal(0, requests);
        }
    }

    [Fact]
    public void SourceDemandReadsUsersSettingsOncePerIntervalAndAUserSaveFlipsItAtOnce()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.MdblistApiKey = "fixture-key";
        f.Plugin.Configuration.RatingTagsEnabled = true;
        f.Plugin.Configuration.RatingTagsSources = null;
        var ids = Enumerable.Range(0, 20).Select(_ => Guid.NewGuid().ToString("N")).ToArray();
        foreach (var id in ids)
            f.Core.Write(id, JsonSerializer.Serialize(new JellyfinEnhancedUserSettings { RatingTagsEnabled = true, RatingTagsSources = ["community", "critic"] }));
        var requests = 0;
        using var transport = new IntegrationTransport((request, _) => {
            requests++;
            return Task.FromResult(IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/user"
                ? "{\"rate_limit\":1000,\"rate_limit_remaining\":1000}" : "[]"));
        });
        using var service = new MdblistService(transport, f.Core.Paths.Object, f.Core.Logger);
        var movie = new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "123" } };
        var library = new Mock<ILibraryManager>();
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger), service);
        for (var i = 0; i < 50; i++) cache.WarmSourceRatingsForItems([movie], default);
        Assert.Equal(0, requests);
        Assert.Equal(1, cache.UserSourceRatingDemandScans);

        // The first user naming a source saves through the real endpoint: the next call enriches.
        var maintenance = new MaintenanceModeService(Mock.Of<IUserManager>(), Mock.Of<ISessionManager>(), f.Core.Paths.Object, f.Core.Logger);
        var controller = (JeSettingsController)ApiAssetTests.Controller(typeof(JeSettingsController), f.Core, maintenance, f.Core.Manager);
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", ids[3])], "test"));
        var saved = f.Core.Manager.GetUserConfiguration<JellyfinEnhancedUserSettings>(ids[3], "settings.json");
        saved.RatingTagsSources = ["imdb"];
        Assert.IsType<OkObjectResult>(controller.SaveUserSettingsSettings(ids[3], saved));
        cache.WarmSourceRatingsForItems([movie], default);
        Assert.True(requests > 0, "enriched right after the save");
        Assert.Equal(2, cache.UserSourceRatingDemandScans);

        // Reset puts every user back on the administrator's (community/critic) sources: demand ends at once.
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", ids[0]), new Claim(ClaimTypes.Role, "Administrator")], "test"));
        Assert.IsType<OkObjectResult>(controller.ResetAllUsersSettings());
        Assert.Empty(f.Plugin.Configuration.RatingTagsSources ?? []);
        var before = requests;
        cache.WarmSourceRatingsForItems([new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "456" } }], default);
        Assert.Equal(before, requests);
    }

    [Theory]
    [InlineData("corners", true)]
    [InlineData("bands", true)]
    [InlineData("caption", false)]
    [InlineData("summary", false)]
    [InlineData("minimal", false)]
    public void NamedSourceDotsFollowTheEffectiveNativeDensity(string layout, bool compact)
    {
        using var f = new ApiPluginFixture();
        var settings = PosterTagSettings.FromSettingsJson("{ratingTagsEnabled:true,tagLayoutSettingsVersion:1,tagLayout:'" + layout + "',tagLabelDensity:'compact',ratingTagsSources:['imdb','community']}", f.Plugin.Configuration);
        Assert.Equal(compact, settings.CompactLabels);
        Assert.Equal(compact, settings.RatingTagsCompact);
        var plan = PosterTagResolver.Resolve(new TagCacheEntry { Type = "Movie", CommunityRating = 7.4f, Ratings = new TagSourceRatings { Imdb = 8.1 } }, settings, new("Movie", false, null, null, null), false);
        var tags = plan!.Groups.SelectMany(g => g.Tags).OfType<RatingTag>().ToArray();
        Assert.Equal(compact, tags.Single(t => t.Source == PosterRatingSource.Imdb).Compact);
        // Values and the community score are untouched by density.
        Assert.False(tags.Single(t => t.Source == PosterRatingSource.Community).Compact);
        Assert.Equal(tags.Select(t => t.Text), PosterTagResolver.Resolve(new TagCacheEntry { Type = "Movie", CommunityRating = 7.4f, Ratings = new TagSourceRatings { Imdb = 8.1 } },
            PosterTagSettings.FromSettingsJson("{ratingTagsEnabled:true,tagLayoutSettingsVersion:1,tagLayout:'" + layout + "',tagLabelDensity:'full',ratingTagsSources:['imdb','community']}", f.Plugin.Configuration),
            new("Movie", false, null, null, null), false)!.Groups.SelectMany(g => g.Tags).OfType<RatingTag>().Select(t => t.Text));
    }

    [Fact]
    public void AnItemLookFallingBackToCornersDrawsFullSourceIconsAndOneInCompactCornersDrawsDots()
    {
        using var f = new ApiPluginFixture();
        const string Movie = "0123456789abcdef0123456789abcdef", Other = "fedcba9876543210fedcba9876543210";
        var settings = PosterTagSettings.FromSettingsJson("{ratingTagsEnabled:true,tagLayoutSettingsVersion:1,tagLayout:'corners',tagLabelDensity:'compact',ratingTagsSources:['imdb'],"
            + $"tagLayoutLocks:{{'{Movie}':{{layout:'caption',density:'compact',lockedAt:1}},'{Other}':{{layout:'bands',density:'compact',lockedAt:1}}}}}}", f.Plugin.Configuration);
        Assert.True(settings.RatingTagsCompact);
        Assert.False(settings.ForItem(Movie, null).RatingTagsCompact);
        Assert.True(settings.ForItem(Other, null).RatingTagsCompact);
    }

    [Theory]
    [InlineData(20, 1)]
    [InlineData(160, 2)]
    public void FlushWarmsTheChangedTitlesInBatchesOutsideTheRebuildLock(int titles, int expectedBatches)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        f.Plugin.Configuration.MdblistApiKey = "fixture-key";
        f.Plugin.Configuration.RatingTagsEnabled = true;
        f.Plugin.Configuration.RatingTagsSources = ["imdb"];
        TagCacheService? cache = null;
        var batches = new List<int>();
        var lockHeld = new List<bool>();
        using var transport = new IntegrationTransport(async (request, _) => {
            if (request.RequestUri!.AbsolutePath == "/user") return IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000}");
            using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync());
            var ids = body.RootElement.GetProperty("ids").EnumerateArray().Select(v => v.GetInt64()).ToArray();
            batches.Add(ids.Length);
            var rebuildLock = (SemaphoreSlim)typeof(TagCacheService).GetField("_rebuildLock", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.GetValue(cache)!;
            lockHeld.Add(rebuildLock.CurrentCount == 0);
            return IntegrationTransport.Response(JsonSerializer.Serialize(ids.Select(id => new { ids = new { tmdb = id }, ratings = new[] { new { source = "imdb", score = 81 } } })));
        });
        using var service = new MdblistService(transport, f.Core.Paths.Object, f.Core.Logger);
        var movies = Enumerable.Range(1, titles).Select(i => new Movie { Id = Guid.NewGuid(), Name = $"m{i}", ProviderIds = new() { ["Tmdb"] = (1000 + i).ToString() } }).ToArray();
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns(Array.Empty<Guid>());
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns(Array.Empty<BaseItem>());
        foreach (var movie in movies) library.Setup(l => l.GetItemById<BaseItem>(movie.Id)).Returns(movie);
        cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger), service);
        using (cache)
        {
            cache.BuildFullCache(null, default);
            foreach (var movie in movies) cache.EnqueueUpdate(movie.Id);
            typeof(TagCacheService).GetMethod("FlushPending", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.Invoke(cache, null);
            Assert.Equal(expectedBatches, batches.Count);
            Assert.Equal(titles, batches.Sum());
            Assert.DoesNotContain(true, lockHeld);
            Assert.All(movies, movie => Assert.Equal(8.1, Assert.IsType<TagCacheEntry>(cache.TryGetEntry(movie.Id, out var entry) ? entry : null).Ratings!.Imdb));
        }
    }

    [Fact]
    public void UpdatesArrivingDuringTheWarmWaitForTheNextFlushInsteadOfWarmingUnderTheRebuildLock()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        f.Plugin.Configuration.MdblistApiKey = "fixture-key";
        f.Plugin.Configuration.RatingTagsEnabled = true;
        f.Plugin.Configuration.RatingTagsSources = ["imdb"];
        TagCacheService? cache = null;
        var batches = new List<int>();
        var lockHeld = new List<bool>();
        var movies = Enumerable.Range(1, 161).Select(i => new Movie { Id = Guid.NewGuid(), Name = $"m{i}", ProviderIds = new() { ["Tmdb"] = (1000 + i).ToString() } }).ToArray();
        var removed = new Movie { Id = Guid.NewGuid(), Name = "gone" }; // no TMDB id: nothing to warm
        using var transport = new IntegrationTransport(async (request, _) => {
            if (request.RequestUri!.AbsolutePath == "/user") return IntegrationTransport.Response("{\"rate_limit\":10000,\"rate_limit_remaining\":10000}");
            using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync());
            var ids = body.RootElement.GetProperty("ids").EnumerateArray().Select(v => v.GetInt64()).ToArray();
            batches.Add(ids.Length);
            var rebuildLock = (SemaphoreSlim)typeof(TagCacheService).GetField("_rebuildLock", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.GetValue(cache)!;
            lockHeld.Add(rebuildLock.CurrentCount == 0);
            // A scan keeps publishing changes while the first warm awaits its answer.
            if (batches.Count == 1)
            {
                foreach (var movie in movies.Skip(1)) cache!.EnqueueUpdate(movie.Id);
                cache!.EnqueueRemoval(removed.Id);
            }
            return IntegrationTransport.Response(JsonSerializer.Serialize(ids.Select(id => new { ids = new { tmdb = id }, ratings = new[] { new { source = "imdb", score = 81 } } })));
        });
        using var service = new MdblistService(transport, f.Core.Paths.Object, f.Core.Logger);
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns(Array.Empty<Guid>());
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns(Array.Empty<BaseItem>());
        foreach (var movie in movies.Append(removed)) library.Setup(l => l.GetItemById<BaseItem>(movie.Id)).Returns(movie);
        cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger), service);
        using (cache)
        {
            cache.BuildFullCache(null, default);
            cache.EnqueueUpdate(removed.Id);
            var flush = typeof(TagCacheService).GetMethod("FlushPending", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!;
            flush.Invoke(cache, null);
            Assert.True(cache.TryGetEntry(removed.Id, out _));
            cache.EnqueueUpdate(movies[0].Id);
            flush.Invoke(cache, null);
            // The first flush published the warmed title and the removal; the late titles stayed queued.
            Assert.Equal([1], batches);
            Assert.True(cache.TryGetEntry(movies[0].Id, out _));
            Assert.False(cache.TryGetEntry(removed.Id, out _));
            Assert.DoesNotContain(movies.Skip(1), movie => cache.TryGetEntry(movie.Id, out _));
            flush.Invoke(cache, null);
            Assert.Equal([1, 150, 10], batches);
            Assert.DoesNotContain(true, lockHeld);
            Assert.All(movies, movie => Assert.Equal(8.1, Assert.IsType<TagCacheEntry>(cache.TryGetEntry(movie.Id, out var entry) ? entry : null).Ratings!.Imdb));
        }
    }

    [Fact]
    public void ShutdownPersistsQueuedUpdatesWithoutWaitingOnMdblist()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        f.Plugin.Configuration.MdblistApiKey = "fixture-key";
        f.Plugin.Configuration.RatingTagsEnabled = true;
        f.Plugin.Configuration.RatingTagsSources = ["imdb"];
        var upstream = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var requests = 0;
        using var transport = new IntegrationTransport(async (request, _) => {
            if (request.RequestUri!.AbsolutePath == "/user") return IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000}");
            Interlocked.Increment(ref requests);
            await upstream.Task; // an unreachable MDBList: the request would wait for its timeout
            return IntegrationTransport.Response("[]");
        });
        using var service = new MdblistService(transport, f.Core.Paths.Object, f.Core.Logger);
        var movie = new Movie { Id = Guid.NewGuid(), Name = "late", ProviderIds = new() { ["Tmdb"] = "123" } };
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns(Array.Empty<Guid>());
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns(Array.Empty<BaseItem>());
        library.Setup(l => l.GetItemById<BaseItem>(movie.Id)).Returns(movie);
        TagCacheService Create() => new(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger), service);
        try
        {
            var cache = Create();
            cache.BuildFullCache(null, default);
            cache.EnqueueUpdate(movie.Id);
            Assert.True(Task.Run(cache.Dispose).Wait(Until.Hang), "Dispose never waits on the MDBList transport");
            Assert.Equal(0, Volatile.Read(ref requests));
            using var restarted = Create();
            restarted.LoadFromDisk();
            Assert.True(restarted.TryGetEntry(movie.Id, out _), "the queued update was applied and saved");
        }
        finally
        {
            upstream.TrySetResult();
        }
    }

    [Fact]
    public void FlushWithNoWarmDemandResolvesEachChangedItemOnce()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        f.Plugin.Configuration.MdblistApiKey = "";
        f.Plugin.Configuration.TMDB_API_KEY = "";
        var movies = Enumerable.Range(1, 200).Select(i => new Movie { Id = Guid.NewGuid(), Name = $"m{i}", ProviderIds = new() { ["Tmdb"] = (1000 + i).ToString() } }).ToArray();
        var lookups = 0;
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns(Array.Empty<Guid>());
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns(Array.Empty<BaseItem>());
        foreach (var movie in movies) library.Setup(l => l.GetItemById<BaseItem>(movie.Id)).Callback(() => lookups++).Returns(movie);
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        cache.BuildFullCache(null, default);
        lookups = 0;
        foreach (var movie in movies) cache.EnqueueUpdate(movie.Id);
        typeof(TagCacheService).GetMethod("FlushPending", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.Invoke(cache, null);
        // Nothing to warm (no MDBList key, no logo demand): only the rebuild resolves each item.
        Assert.Equal(movies.Length, lookups);
        Assert.All(movies, movie => Assert.True(cache.TryGetEntry(movie.Id, out _)));
    }

    [Theory]
    [InlineData("", 200)]
    [InlineData("tmdb-fixture-key", 400)]
    public void FlushWithLogosOnResolvesEachChangedItemOnceWithoutATmdbKey(string tmdbKey, int expectedLookups)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        f.Plugin.Configuration.MdblistApiKey = "";
        f.Plugin.Configuration.TMDB_API_KEY = tmdbKey;
        f.Plugin.Configuration.LogoTagsEnabled = true;
        var dir = Path.Combine(Path.GetTempPath(), "je-logos-" + Guid.NewGuid().ToString("N"));
        var upstream = 0;
        using var transport = new IntegrationTransport((_, _) => { Interlocked.Increment(ref upstream); return Task.FromResult(IntegrationTransport.Response("{}")); });
        using var logos = new TagLogoService(transport, new TmdbResponseCache(transport, TimeProvider.System), TimeProvider.System, Path.Combine(dir, "tag-logos.json"), Path.Combine(dir, "logos"), null, 4, 1000, TimeSpan.FromSeconds(10));
        try
        {
            // No provider ids: even with a key nothing is fetched, the warm only resolves the items.
            var movies = Enumerable.Range(1, 200).Select(i => new Movie { Id = Guid.NewGuid(), Name = $"m{i}" }).ToArray();
            var lookups = 0;
            var library = new Mock<ILibraryManager>();
            library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns(Array.Empty<Guid>());
            library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns(Array.Empty<BaseItem>());
            foreach (var movie in movies) library.Setup(l => l.GetItemById<BaseItem>(movie.Id)).Callback(() => Interlocked.Increment(ref lookups)).Returns(movie);
            using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger), null, null, logos);
            cache.BuildFullCache(null, default);
            Assert.True(cache.HasLogoDemand());
            lookups = 0;
            foreach (var movie in movies) cache.EnqueueUpdate(movie.Id);
            typeof(TagCacheService).GetMethod("FlushPending", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.Invoke(cache, null);
            // Logos on but no TMDB key: there is nothing a warm could fetch, so only the rebuild resolves each item.
            // With a key the warm runs first and resolves them too.
            Assert.Equal(expectedLookups, lookups);
            Assert.Equal(0, upstream);
            Assert.All(movies, movie => Assert.True(cache.TryGetEntry(movie.Id, out _)));
        }
        finally
        {
            if (Directory.Exists(dir)) Directory.Delete(dir, true);
        }
    }

    [Fact]
    public async Task OnDemandBuildNeverWaitsForMdblistAndTheBackgroundWarmRetiresTheNativeMemo()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.MdblistApiKey = "fixture-key";
        f.Plugin.Configuration.RatingTagsEnabled = true;
        f.Plugin.Configuration.RatingTagsSources = ["imdb"];
        var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var batches = 0;
        using var transport = new IntegrationTransport(async (request, _) => {
            if (request.RequestUri!.AbsolutePath == "/user") return IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000}");
            Interlocked.Increment(ref batches);
            await gate.Task;
            return IntegrationTransport.Response("[{\"ids\":{\"tmdb\":123},\"ratings\":[{\"source\":\"imdb\",\"score\":81}]}]");
        });
        using var service = new MdblistService(transport, f.Core.Paths.Object, f.Core.Logger);
        var movie = new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "123" } };
        using var cache = new TagCacheService(Mock.Of<ILibraryManager>(), f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger), service);
        cache.RatingWarmDelay = TimeSpan.Zero;
        var warmed = new List<Guid>();
        cache.SourceRatingsWarmed += ids => { lock (warmed) warmed.AddRange(ids); };
        using var native = new PosterTagDataProvider(cache, Mock.Of<ILibraryManager>(), null!, null!, null!, f.Core.Logger);
        Task<TagCacheEntry?> Native() => (Task<TagCacheEntry?>)typeof(PosterTagDataProvider).GetMethod("GetOrBuildAsync", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.Invoke(native, [movie, CancellationToken.None])!;
        var build = Native();
        Assert.True(build.Wait(Until.Hang), "the native on-demand build does not wait for MDBList");
        Assert.Null(build.Result!.Ratings);
        // The same title asked again while queued is not queued twice, and while its request is on the way it is not announced twice.
        cache.BuildEntryOnDemand(movie);
        Assert.True(SpinWait.SpinUntil(() => Volatile.Read(ref batches) == 1, Until.Hang));
        cache.BuildEntryOnDemand(movie);
        gate.SetResult();
        await cache.RatingWarmQueue.WaitAsync(Until.Hang);
        Assert.Equal(1, batches);
        Assert.Equal([movie.Id], warmed);
        var after = await Native();
        Assert.NotSame(build.Result, after);
        Assert.Equal(8.1, after!.Ratings!.Imdb);
        await cache.RatingWarmQueue.WaitAsync(Until.Hang);
        Assert.Equal(1, batches);
    }

    /// <summary>A browser asks for the same new title and has the scores before the poster's own warm starts: the poster is drawn anew all the same.</summary>
    [Fact]
    public async Task AScoreThatCameWhileANativePosterWaitedForItsWarmRetiresTheNativeMemoToo()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.MdblistApiKey = "fixture-key";
        f.Plugin.Configuration.RatingTagsEnabled = true;
        f.Plugin.Configuration.RatingTagsSources = ["imdb"];
        using var transport = new IntegrationTransport((request, _) => Task.FromResult(IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/user"
            ? "{\"rate_limit\":1000,\"rate_limit_remaining\":1000}" : "[{\"ids\":{\"tmdb\":123},\"ratings\":[{\"source\":\"imdb\",\"score\":81}]}]")));
        using var service = new MdblistService(transport, f.Core.Paths.Object, f.Core.Logger);
        var movie = new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "123" } };
        using var cache = new TagCacheService(Mock.Of<ILibraryManager>(), f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger), service);
        cache.RatingWarmDelay = TimeSpan.Zero;
        var warmed = new List<Guid>();
        cache.SourceRatingsWarmed += ids => { lock (warmed) warmed.AddRange(ids); };
        var held = BackgroundQueue.Hold(cache, "_ratingWarmQueue");

        Assert.Null(cache.BuildEntryOnDemand(movie)!.Ratings);
        cache.WarmSourceRatingsForItems([movie], CancellationToken.None);
        held.SetResult();
        await cache.RatingWarmQueue.WaitAsync(Until.Hang);
        Assert.Equal([movie.Id], warmed);
    }

    /// <summary>MDBList leaves two titles out of its answer. The others of the page do not wait for their lookups, and the next page only for the one that is on its way.</summary>
    [Fact]
    public async Task ANativePosterDoesNotWaitForTheLookupsOfOtherTitles()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.MdblistApiKey = "fixture-key";
        f.Plugin.Configuration.RatingTagsEnabled = true;
        f.Plugin.Configuration.RatingTagsSources = ["imdb"];
        var answers = new[] { new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously), new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously) };
        var lookups = 0;
        static string Scores(string id) => "{\"ids\":{\"tmdb\":" + id + "},\"ratings\":[{\"source\":\"imdb\",\"score\":81}]}";
        using var transport = new IntegrationTransport(async (request, token) =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path == "/user") return IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000}");
            if (request.Method == HttpMethod.Post) return IntegrationTransport.Response("[" + Scores((await request.Content!.ReadAsStringAsync(token)).Contains("126", StringComparison.Ordinal) ? "126" : "123") + "]");
            await answers[Interlocked.Increment(ref lookups) - 1].Task.WaitAsync(token);
            return IntegrationTransport.Response(Scores(path.Split('/').Last()));
        });
        using var service = new MdblistService(transport, f.Core.Paths.Object, f.Core.Logger);
        Movie Title(string id) => new() { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = id } };
        Movie known = Title("123"), leftOut = Title("124"), leftOutToo = Title("125"), next = Title("126");
        using var cache = new TagCacheService(Mock.Of<ILibraryManager>(), f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger), service);
        cache.RatingWarmDelay = TimeSpan.Zero;
        var warmed = new List<Guid>();
        cache.SourceRatingsWarmed += ids => { lock (warmed) warmed.AddRange(ids); };
        Guid[] Told() { lock (warmed) return [.. warmed]; }
        var held = BackgroundQueue.Hold(cache, "_ratingWarmQueue");
        foreach (var title in new[] { known, leftOut, leftOutToo }) cache.BuildEntryOnDemand(title);
        held.SetResult();
        try
        {
            await Until.True(() => Told().Length == 1 && Volatile.Read(ref lookups) == 1, "the title of the batch");
            cache.BuildEntryOnDemand(next);
            await Until.QueuedFor((SemaphoreSlim)typeof(MdblistService).GetField("_backgroundQuotaGate", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.GetValue(service)!);
            answers[0].SetResult();
            await Until.True(() => Told().Length == 2, "the next page");
            Assert.Equal([known.Id, next.Id], Told());
        }
        finally { foreach (var answer in answers) answer.TrySetResult(); }
        await cache.RatingWarmQueue.WaitAsync(Until.Hang);
        Assert.Equal(4, Told().Length);
    }

    [Theory]
    [InlineData("reconcile", 399, 0)]
    [InlineData("update", 399, 0)]
    [InlineData("update", 400, 0)]
    [InlineData("update", 401, 1)]
    public void BackgroundReconciliationAndUpdatesRespectConfiguredReserve(string caller, int remaining, int expectedRequests)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        f.Plugin.Configuration.MdblistApiKey = "fixture-key";
        f.Plugin.Configuration.MdblistFetchReserve = 400;
        f.Plugin.Configuration.RatingTagsSources = ["imdb"];
        var requests = 0;
        using var transport = new IntegrationTransport((request, _) => {
            if (request.RequestUri!.AbsolutePath == "/user") return Task.FromResult(IntegrationTransport.Response($"{{\"rate_limit\":1000,\"rate_limit_remaining\":{remaining}}}"));
            requests++;
            return Task.FromResult(IntegrationTransport.Response("[]"));
        });
        using var service = new MdblistService(transport, f.Core.Paths.Object, f.Core.Logger);
        var movie = new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "123" } };
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
            q.IncludeItemTypes.Contains(Jellyfin.Data.Enums.BaseItemKind.Movie) ? new[] { movie.Id } : Array.Empty<Guid>());
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns(new BaseItem[] { movie });
        library.Setup(l => l.GetItemById<BaseItem>(movie.Id)).Returns(movie);
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger), service);
        cache.BuildFullCache(null, default);
        Assert.True(cache.TryGetEntry(movie.Id, out _));
        f.Plugin.Configuration.RatingTagsEnabled = true;
        if (caller == "reconcile") cache.ReconcileCache(null, default);
        else
        {
            cache.EnqueueUpdate(movie.Id);
            typeof(TagCacheService).GetMethod("FlushPending", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.Invoke(cache, null);
        }
        Assert.Equal(expectedRequests, requests);
        if (expectedRequests == 0) Assert.True(service.NeedsFetch("movie", "123"));
    }

    [Theory]
    [InlineData("/user")]
    [InlineData("/tmdb/movie/")]
    public async Task CancelledEnrichmentDoesNotCacheFailureAndCanRetryImmediately(string cancelPath)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.MdblistApiKey = "fixture-key";
        using var cancellation = new CancellationTokenSource();
        var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var cancel = true;
        var batches = 0;
        using var transport = new IntegrationTransport(async (request, token) => {
            var path = request.RequestUri!.AbsolutePath;
            if (path != "/user") batches++;
            if (cancel && path == cancelPath)
            {
                started.SetResult();
                await Task.Delay(Timeout.Infinite, token);
            }
            return IntegrationTransport.Response(path == "/user" ? "{\"rate_limit\":1000,\"rate_limit_remaining\":1000}"
                : "[{\"ids\":{\"tmdb\":123},\"ratings\":[{\"source\":\"imdb\",\"score\":81}]}]");
        });
        using var service = new MdblistService(transport, f.Core.Paths.Object, f.Core.Logger);
        var pending = service.WarmTagRatingsAsync(new[] { ("movie", "123") }, cancellation.Token);
        await started.Task.WaitAsync(Until.Hang);
        cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => pending);
        Assert.Null(service.GetCachedEntry("movie", "123"));
        Assert.True(service.NeedsFetch("movie", "123"));
        cancel = false;
        await service.WarmTagRatingsAsync([("movie", "123")], default);
        Assert.Equal(cancelPath == "/user" ? 1 : 2, batches);
        Assert.Equal(8.1, TagSourceRatings.FromMdblist(service.GetCachedEntry("movie", "123"))!.Imdb);
    }

    [Theory]
    [InlineData("single")]
    [InlineData("warmer")]
    public async Task CancelledSingleTitleFetchPublishesNothingAndRetriesImmediately(string retry)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.MdblistApiKey = "fixture-key";
        using var cancellation = new CancellationTokenSource();
        var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var cancel = true;
        var mediaRequests = 0;
        using var transport = new IntegrationTransport(async (request, token) => {
            var path = request.RequestUri!.AbsolutePath;
            if (path == "/user") return IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000}");
            mediaRequests++;
            if (cancel)
            {
                started.SetResult();
                await Task.Delay(Timeout.Infinite, token);
            }
            return IntegrationTransport.Response(request.Method == HttpMethod.Post
                ? "[{\"ids\":{\"tmdb\":123},\"ratings\":[{\"source\":\"imdb\",\"score\":81}]}]"
                : "{\"ids\":{\"tmdb\":123},\"ratings\":[{\"source\":\"imdb\",\"score\":81}]}");
        });
        using var service = new MdblistService(transport, f.Core.Paths.Object, f.Core.Logger);
        var pending = service.GetRatingsAsync("movie", "123", cancellation.Token);
        await started.Task.WaitAsync(Until.Hang);
        cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => pending);
        Assert.Null(service.GetCachedEntry("movie", "123"));
        Assert.True(service.NeedsFetch("movie", "123"));
        cancel = false;
        if (retry == "single") Assert.True((await service.GetRatingsAsync("movie", "123", default)).Found);
        else await service.WarmTagRatingsAsync([("movie", "123")], default);
        Assert.Equal(2, mediaRequests);
        Assert.Equal(8.1, TagSourceRatings.FromMdblist(service.GetCachedEntry("movie", "123"))!.Imdb);
    }

    [Fact]
    public async Task AvailabilityRefreshWaitsForRebuildAndPreservesNewerMetadata()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        f.Plugin.Configuration.MdblistApiKey = "fixture-key";
        using var transport = new IntegrationTransport((_, _) => throw new InvalidOperationException("Cache-only"));
        using var service = new MdblistService(transport, f.Core.Paths.Object, f.Core.Logger);
        service.MergeMediaBatchIntoCache("movie", ["123"], new Dictionary<string, MdblistCacheEntry> { ["123"] = new() { Found = true, Ratings = [new() { Source = "imdb", Score = 81 }] } });
        var movie = new Movie { Id = Guid.NewGuid(), CommunityRating = 7, ProviderIds = new() { ["Tmdb"] = "123" } };
        using var entered = new ManualResetEventSlim();
        using var release = new ManualResetEventSlim();
        var rebuilding = false;
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => {
            if (rebuilding) { entered.Set(); Assert.True(release.Wait(Until.Hang)); }
            return q.IncludeItemTypes.Contains(Jellyfin.Data.Enums.BaseItemKind.Movie) ? new[] { movie.Id } : Array.Empty<Guid>();
        });
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns(new BaseItem[] { movie });
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger), service);
        cache.BuildFullCache(null, default);
        Assert.True(cache.TryGetEntry(movie.Id, out var original));
        Assert.NotNull(original.Ratings);

        // Availability changes are a complete in-place write pass: one store epoch and one closing epoch.
        f.Plugin.Configuration.MdblistApiKey = "";
        var epoch = typeof(TagCacheService).GetField("_mutationEpoch", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!;
        var before = (long)epoch.GetValue(cache)!;
        cache.RefreshRatingSourceAvailability();
        Assert.Equal(before + 2, (long)epoch.GetValue(cache)!);
        Assert.NotNull(original.Ratings);
        Assert.True(cache.TryGetEntry(movie.Id, out var stripped));
        Assert.Null(stripped.Ratings);
        f.Plugin.Configuration.MdblistApiKey = "fixture-key";
        cache.RefreshRatingSourceAvailability();

        movie.CommunityRating = 9;
        rebuilding = true;
        var build = Task.Run(() => cache.BuildFullCache(null, default));
        Assert.True(entered.Wait(Until.Hang));
        f.Plugin.Configuration.MdblistApiKey = "";
        var refresh = new Thread(cache.RefreshRatingSourceAvailability);
        bool finishedDuringBuild;
        try
        {
            refresh.Start();
            Until.BlockedOrEnded(refresh);
            finishedDuringBuild = !refresh.IsAlive;
        }
        finally { release.Set(); }
        await build.WaitAsync(Until.Hang);
        Assert.True(refresh.Join(Until.Hang));
        Assert.False(finishedDuringBuild);
        Assert.True(cache.TryGetEntry(movie.Id, out var latest));
        Assert.Equal(9, latest.CommunityRating);
        Assert.Null(latest.Ratings);
        Assert.Equal(7, original.CommunityRating);
    }

    private sealed class Movie : MediaBrowser.Controller.Entities.Movies.Movie
    {
        public override List<MediaBrowser.Model.Dto.MediaSourceInfo> GetMediaSources(bool enablePathSubstitution) => [];
    }

    [Fact]
    public void BatchEndpointIncludesRatingsAndNeverReturnsInaccessibleItems()
    {
        using var fixture = new ApiPluginFixture();
        fixture.Plugin.Configuration.MdblistApiKey = "fixture-key";
        var user = new Jellyfin.Database.Implementations.Entities.User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var movie = new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "123" } };
        using var transport = new IntegrationTransport((_, _) => throw new InvalidOperationException("Fresh cache needs no network"));
        using var service = new MdblistService(transport, fixture.Core.Paths.Object, fixture.Core.Logger);
        service.MergeMediaBatchIntoCache("movie", ["123"], new Dictionary<string, MdblistCacheEntry> { ["123"] = new() { Found = true, FetchedAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), Ratings = [new() { Source = "imdb", Score = 81 }] } });
        var library = new Mock<ILibraryManager>(); library.Setup(l => l.GetItemById<BaseItem>(movie.Id, user)).Returns(movie);
        var users = new Mock<IUserManager>(); users.Setup(m => m.GetUserById(user.Id)).Returns(user);
        using var cache = new TagCacheService(library.Object, fixture.Core.Paths.Object, Mock.Of<ILocalizationManager>(), fixture.Core.Logger, new MatroskaLanguageCache(fixture.Core.Paths.Object, fixture.Core.Logger), service);
        var controller = ApiAssetTests.Controller(fixture.Core, cache, library.Object, users.Object);
        controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(user.Id, false);
        var result = Assert.IsType<Microsoft.AspNetCore.Mvc.OkObjectResult>(ApiAssetTests.SiblingOf<JeMediaTagsController>(controller).GetTagData(user.Id, [movie.Id.ToString(), Guid.NewGuid().ToString()]).GetAwaiter().GetResult());
        using var json = JsonDocument.Parse(JsonSerializer.Serialize(result.Value));
        var item = Assert.Single(json.RootElement.GetProperty("Items").EnumerateArray());
        Assert.Equal(8.1, item.GetProperty("Ratings").GetProperty("imdb").GetDouble());
        Assert.DoesNotContain("fixture-key", json.RootElement.GetRawText());
        Assert.Equal(8.1, cache.BuildEntryOnDemand(movie)!.Ratings!.Imdb);
    }

    [Fact]
    public async Task ATagDataRequestAnswersBeforeAHeldFetchAndAFreshTitleNeverWaitsBehindIt()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.MdblistApiKey = "fixture-key";
        f.Plugin.Configuration.RatingTagsEnabled = true;
        f.Plugin.Configuration.RatingTagsSources = ["imdb"];
        var held = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var batches = 0;
        using var transport = new IntegrationTransport(async (request, token) => {
            if (request.RequestUri!.AbsolutePath == "/user") return IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000}");
            Interlocked.Increment(ref batches);
            held.TrySetResult();
            await release.Task.WaitAsync(token);
            return IntegrationTransport.Response("[{\"ids\":{\"tmdb\":123},\"ratings\":[{\"source\":\"imdb\",\"score\":75}]}]");
        });
        using var service = new MdblistService(transport, f.Core.Paths.Object, f.Core.Logger);
        // Movie 124 already has fresh scores; movie 123 has none.
        service.MergeMediaBatchIntoCache("movie", ["124"], new Dictionary<string, MdblistCacheEntry> { ["124"] = new() { Found = true, Confirmed = true, FetchedAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() } });
        var cold = new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "123" } };
        var fresh = new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "124" } };
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns(Array.Empty<Guid>());
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns(Array.Empty<BaseItem>());
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger), service)
        {
            RequestRatingWait = TimeSpan.FromMilliseconds(1),
        };
        try
        {
            // The request answers although MDBList holds the batch until the end of this block.
            await Task.Run(() => cache.WarmSourceRatingsForRequestAsync([cold], default).GetAwaiter().GetResult()).WaitAsync(Until.Hang);
            await held.Task.WaitAsync(Until.Hang);
            Assert.True(service.NeedsFetch("movie", "123"), "still fetching in the background");
            // A title with fresh scores returns at once, never queued behind the held fetch.
            await service.WarmTagRatingsAsync([("movie", "124")], default).WaitAsync(Until.Hang);
            await Task.Run(() => cache.WarmSourceRatingsForRequestAsync([fresh], default).GetAwaiter().GetResult()).WaitAsync(Until.Hang);
        }
        finally { release.TrySetResult(); }
        // The background fetch completes for the next request.
        await Until.True(() => !service.NeedsFetch("movie", "123"), "the background fetch stores its scores");
        Assert.Equal(1, batches);
    }

    /// <summary>
    /// A browser asks for the tags of a page of which MDBList's batch leaves a title out: quality, languages and the other scores
    /// do not wait long for its lookup. One that is answered in a moment is in the answer, because an open page does not ask again.
    /// </summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ATagDataRequestAnswersWithTheScoresOfTheBatch(bool timeForTheLookup)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.MdblistApiKey = "fixture-key";
        f.Plugin.Configuration.RatingTagsEnabled = true;
        f.Plugin.Configuration.RatingTagsSources = ["imdb"];
        var (reached, lookup) = (new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously), new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously));
        using var transport = new IntegrationTransport(async (request, token) =>
        {
            if (request.RequestUri!.AbsolutePath == "/user") return IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000}");
            if (request.Method == HttpMethod.Post) return IntegrationTransport.Response("[{\"ids\":{\"tmdb\":123},\"ratings\":[{\"source\":\"imdb\",\"score\":81}]}]");
            reached.TrySetResult();
            await lookup.Task.WaitAsync(token);
            return IntegrationTransport.Response("{\"ids\":{\"tmdb\":124},\"ratings\":[{\"source\":\"imdb\",\"score\":81}]}");
        });
        using var service = new MdblistService(transport, f.Core.Paths.Object, f.Core.Logger);
        Movie Title(string id) => new() { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = id } };
        var (known, leftOut) = (Title("123"), Title("124"));
        using var cache = new TagCacheService(Mock.Of<ILibraryManager>(), f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger), service)
        {
            RequestRatingWait = Until.Hang,
            RequestLookupWait = timeForTheLookup ? Until.Hang : TimeSpan.Zero,
        };
        try
        {
            var answer = cache.WarmSourceRatingsForRequestAsync([known, leftOut], default);
            if (timeForTheLookup)
            {
                // The batches are in; from here on the answer waits for the lookup alone. Many chances to end too early.
                await reached.Task.WaitAsync(Until.Hang);
                for (var looks = 0; looks < 2000 && !answer.IsCompleted; looks++) await Task.Yield();
                Assert.False(answer.IsCompleted);
                lookup.SetResult();
            }

            await answer.WaitAsync(Until.Hang);
            Assert.Equal((false, !timeForTheLookup), (cache.SourceRatingsPending(known), cache.SourceRatingsPending(leftOut)));
        }
        finally { lookup.TrySetResult(); }
        await Until.True(() => !cache.SourceRatingsPending(leftOut), "the lookup stores its scores");
    }

    [Fact]
    public void ATitleIsPendingOnlyWhileItsNamedSourceScoresAreStillDue()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.MdblistApiKey = "fixture-key";
        f.Plugin.Configuration.RatingTagsEnabled = true;
        f.Plugin.Configuration.RatingTagsSources = ["imdb"];
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response("[]")));
        using var service = new MdblistService(transport, f.Core.Paths.Object, f.Core.Logger);
        var cold = new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "123" } };
        var noId = new Movie { Id = Guid.NewGuid() };
        var library = new Mock<ILibraryManager>();
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger), service);
        Assert.True(cache.SourceRatingsPending(cold));
        Assert.False(cache.SourceRatingsPending(noId));
        service.MergeMediaBatchIntoCache("movie", ["123"], new Dictionary<string, MdblistCacheEntry> { ["123"] = new() { Found = true, Confirmed = true, FetchedAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() } });
        Assert.False(cache.SourceRatingsPending(cold));
        // Nobody names a source, or there is no key: nothing is ever pending.
        f.Plugin.Configuration.RatingTagsSources = ["community", "critic"];
        cache.OnRatingSourceSettingsChanged();
        Assert.False(cache.SourceRatingsPending(new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "999" } }));
    }

    [Fact]
    public void ABrowserIsToldToAskAgainWhenAnAnswerStopsBeingCurrent()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.MdblistApiKey = "fixture-key";
        f.Plugin.Configuration.RatingTagsEnabled = true;
        f.Plugin.Configuration.RatingTagsSources = ["imdb"];
        using var transport = new IntegrationTransport((_, _) => throw new InvalidOperationException("no provider call expected"));
        using var service = new MdblistService(transport, f.Core.Paths.Object, f.Core.Logger);
        var library = new Mock<ILibraryManager>();
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger), service);
        Movie Title(string id) => new() { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = id } };
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        long Hours(double h) => (long)TimeSpan.FromHours(h).TotalMilliseconds;
        void Near(long expected, long? actual) => Assert.InRange(actual!.Value, expected - 5000, expected + 5000);
        // Never fetched: a minute from now.
        Near(now + 60000, cache.SourceRatingsRefreshAt(Title("1")));
        // A failed lookup with nothing kept: retried after an hour, and the browser asks again then.
        service.MergeMediaBatchIntoCache("movie", ["2"], new Dictionary<string, MdblistCacheEntry> { ["2"] = new() { Found = false, Confirmed = false, FetchedAtUnixMs = now } });
        Assert.False(cache.SourceRatingsPending(Title("2")));
        Near(now + Hours(1), cache.SourceRatingsRefreshAt(Title("2")));
        // Scores kept through a failed refresh: their retry time, not their seven-day lifetime.
        var stale = new MdblistCacheEntry { Found = true, Confirmed = true, FetchedAtUnixMs = now - Hours(24 * 8) };
        service.MergeMediaBatchIntoCache("movie", ["3"], new Dictionary<string, MdblistCacheEntry> { ["3"] = MdblistService.KeepLastGood(stale, new MdblistCacheEntry { Found = false, Confirmed = false, FetchedAtUnixMs = now }) });
        Near(now + Hours(1), cache.SourceRatingsRefreshAt(Title("3")));
        // Fresh scores last their seven days; a confirmed miss its three.
        service.MergeMediaBatchIntoCache("movie", ["4"], new Dictionary<string, MdblistCacheEntry> { ["4"] = new() { Found = true, Confirmed = true, FetchedAtUnixMs = now } });
        Near(now + Hours(24 * 7), cache.SourceRatingsRefreshAt(Title("4")));
        service.MergeMediaBatchIntoCache("movie", ["5"], new Dictionary<string, MdblistCacheEntry> { ["5"] = new() { Found = false, Confirmed = true, FetchedAtUnixMs = now } });
        Near(now + Hours(24 * 3), cache.SourceRatingsRefreshAt(Title("5")));
        // No TMDB id, or nobody names a source: nothing to refresh.
        Assert.Null(cache.SourceRatingsRefreshAt(new Movie { Id = Guid.NewGuid() }));
        f.Plugin.Configuration.RatingTagsSources = ["community"];
        cache.OnRatingSourceSettingsChanged();
        Assert.Null(cache.SourceRatingsRefreshAt(Title("4")));
    }
}
