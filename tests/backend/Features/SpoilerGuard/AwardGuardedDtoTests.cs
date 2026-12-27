using JE.Tests.Features.MediaTags;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Mvc;
using Moq;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Mdblist;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;

namespace JE.Tests.Features.SpoilerGuard;

[Collection("Plugin singleton")]
public class AwardGuardedDtoTests
{
    [Theory]
    [InlineData("Movie", false, false)]
    [InlineData("Movie", false, true)]
    [InlineData("Movie", true, false)]
    [InlineData("Movie", true, true)]
    [InlineData("Series", false, false)]
    [InlineData("Series", false, true)]
    [InlineData("Series", true, false)]
    [InlineData("Series", true, true)]
    public async Task FallbackMatchesCacheAndNativeAwardStripping(string kind, bool guarded, bool stripRatings)
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        config.AwardsTagsEnabled = true;
        config.AwardsTagsImdb = config.AwardsTagsLetterboxd = config.AwardsTagsCertifiedFresh = false;
        config.SpoilerBlurEnabled = guarded;
        config.SpoilerStripTags = true;
        config.SpoilerStripRatings = stripRatings;
        config.SpoilerReplaceTitle = config.SpoilerStripOverview = false;
        config.MdblistApiKey = "fixture-only";
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        BaseItem item = kind == "Series" ? new Series() : new TagCacheSubtitleLanguagesTests.Movie();
        item.Id = Guid.NewGuid();
        item.Name = "Title";
        item.CommunityRating = 8;
        item.ProviderIds = new() { ["Tmdb"] = "42" };
        var mediaType = kind == "Series" ? "tv" : "movie";
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response(
            "{\"results\":{\"bindings\":[{\"awardLabel\":{\"value\":\"Academy Award for Best Picture\"},\"result\":{\"value\":\"Won\"},\"year\":{\"value\":\"2024\"}}]}}")));
        using var mdblist = new MdblistService(transport, f.Core.Paths.Object, f.Core.Logger);
        mdblist.MergeMediaBatchIntoCache(mediaType, ["42"], new Dictionary<string, MdblistCacheEntry> {
            ["42"] = new() { Found = true, Confirmed = true, FetchedAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), Ratings = [new() { Source = "imdb", Score = 81 }] } });
        using var wiki = new WikidataAwardsService(transport, f.Core.Paths.Object, f.Core.Logger);
        var awards = new AwardTagsService(f.Core.Paths.Object, mdblist, wiki, f.Core.Logger);
        await awards.RefreshAsync([(mediaType, "42")], config, null, default);
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemById<BaseItem>(item.Id, user)).Returns(item);
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns(Array.Empty<BaseItem>());
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(user.Id)).Returns(user);
        var data = Mock.Of<IUserDataManager>();
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger,
            new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger), mdblist, awards);
        var resolver = new SpoilerUserResolver(f.Core.Manager, library.Object, f.Core.Logger, null!);
        var stripper = SeriesProgressFake.Stripper(library.Object, data, resolver);
        var controller = ApiAssetTests.Controller(f.Core, users.Object, cache, library.Object, data, f.Core.Manager, resolver, stripper);
        controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(user.Id);
        var state = new UserSpoilerBlur();
        if (kind == "Series") state.Series[item.Id.ToString("N")] = new();
        else state.Movies[item.Id.ToString("N")] = new();
        f.Core.Manager.SaveUserConfiguration(user.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        var result = Assert.IsType<OkObjectResult>(ApiAssetTests.SiblingOf<JeMediaTagsController>(controller).GetTagData(user.Id, [item.Id.ToString()]).GetAwaiter().GetResult());
        var dto = JsonSerializer.SerializeToElement(result.Value).GetProperty("Items")[0];
        var shared = new TagCacheEntry { Type = kind, Awards = cache.GetAwards(item), Ratings = cache.GetSourceRatings(item), CommunityRating = 8 };
        var policy = SpoilerTagDataStripper.CreatePolicy(config, state);
        var filtered = policy == null ? shared : stripper.StripEntry(policy, user, item, shared, out _);
        var removed = guarded && stripRatings;
        Assert.True(shared.Awards!.OscarWinner);
        Assert.Equal(removed, filtered.Awards == null);
        Assert.Equal(JsonSerializer.SerializeToElement(filtered.Awards).GetRawText(), dto.GetProperty("Awards").GetRawText());
        Assert.Equal(removed, dto.GetProperty("Ratings").ValueKind == JsonValueKind.Null);
        Assert.Equal(removed, dto.GetProperty("CommunityRating").ValueKind == JsonValueKind.Null);
        Assert.Equal(shared.Awards, cache.GetAwards(item));
    }
    // A guarded title whose ratings show is asked for again like any other when MDBList had no answer for it yet.
    [Theory]
    [InlineData("Movie", false)]
    [InlineData("Movie", true)]
    [InlineData("Series", false)]
    [InlineData("Series", true)]
    [InlineData("Season", false)]
    [InlineData("Season", true)]
    [InlineData("Episode", false)]
    [InlineData("Episode", true)]
    public async Task AGuardedTitleSaysWhenItsScoresAreStillOnTheirWay(string kind, bool stripRatings)
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        (config.SpoilerBlurEnabled, config.SpoilerStripTags, config.SpoilerStripRatings) = (true, true, stripRatings);
        (config.MdblistApiKey, config.RatingTagsEnabled, config.RatingTagsSources) = ("fixture-only", true, ["imdb"]);
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var series = new Series { Id = Guid.NewGuid(), Name = "Series", ProviderIds = new() { ["Tmdb"] = "42" } };
        BaseItem item = kind switch
        {
            "Series" => series,
            "Season" => new Season { Id = Guid.NewGuid(), SeriesId = series.Id, IndexNumber = 2 },
            "Episode" => new TagCacheSubtitleLanguagesTests.Episode { Id = Guid.NewGuid(), SeriesId = series.Id, ParentIndexNumber = 2, IndexNumber = 1 },
            _ => new TagCacheSubtitleLanguagesTests.Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "42" } },
        };
        item.Name = "Title";
        // The batch leaves the title out, and its own lookup takes longer than the answer waits.
        var lookup = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var transport = new IntegrationTransport(async (request, token) =>
        {
            if (request.RequestUri!.AbsolutePath == "/user") return IntegrationTransport.Response("{\"rate_limit\":1000,\"rate_limit_remaining\":1000}");
            if (request.Method == HttpMethod.Get) await lookup.Task.WaitAsync(token);
            return IntegrationTransport.Response("[]");
        });
        using var mdblist = new MdblistService(transport, f.Core.Paths.Object, f.Core.Logger);
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemById<BaseItem>(series.Id)).Returns(series);
        library.Setup(l => l.GetItemById<BaseItem>(item.Id, user)).Returns(item);
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(user.Id)).Returns(user);
        var data = Mock.Of<IUserDataManager>();
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger,
            new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger), mdblist) { RequestLookupWait = TimeSpan.Zero };
        var resolver = new SpoilerUserResolver(f.Core.Manager, library.Object, f.Core.Logger, null!);
        var controller = ApiAssetTests.Controller(f.Core, users.Object, cache, library.Object, data, f.Core.Manager, resolver, SeriesProgressFake.Stripper(library.Object, data, resolver));
        controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(user.Id);
        var state = new UserSpoilerBlur();
        if (kind == "Movie") state.Movies[item.Id.ToString("N")] = new();
        else state.Series[series.Id.ToString("N")] = new();
        f.Core.Manager.SaveUserConfiguration(user.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        try
        {
            var result = Assert.IsType<OkObjectResult>(await ApiAssetTests.SiblingOf<JeMediaTagsController>(controller).GetTagData(user.Id, [item.Id.ToString()]).WaitAsync(Until.Hang));
            var dto = JsonSerializer.SerializeToElement(result.Value).GetProperty("Items")[0];
            Assert.Equal(JsonValueKind.Null, dto.GetProperty("ProviderIds").ValueKind); // the answer for a guarded title
            var said = stripRatings ? JsonValueKind.Null : JsonValueKind.True;
            Assert.Equal(said, dto.GetProperty("RatingsPending").ValueKind);
            Assert.Equal(!stripRatings, dto.GetProperty("RatingsRefreshAt").ValueKind == JsonValueKind.Number);
        }
        finally { lookup.TrySetResult(); }
    }

    // The Specials, season 1 and a season somebody started keep their tags, but their scores are the show's, which the guard
    // hides. The answer that stands in for the tag cache (while it is off, cold or being built) says no more than the cache.
    [Theory]
    [InlineData(0, false, true, true)]
    [InlineData(1, false, true, true)]
    [InlineData(2, true, true, true)]
    [InlineData(2, false, true, true)]
    [InlineData(1, false, true, false)]
    [InlineData(1, false, false, true)]
    [InlineData(2, true, false, true)]
    public async Task ASeasonsScoresAreTheSameWithAndWithoutTheTagCache(int number, bool started, bool guarded, bool stripRatings)
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        (config.SpoilerBlurEnabled, config.SpoilerStripTags, config.SpoilerStripRatings) = (true, true, stripRatings);
        (config.MdblistApiKey, config.RatingTagsEnabled, config.RatingTagsSources) = ("fixture-only", true, ["imdb"]);
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var series = new Series { Id = Guid.NewGuid(), Name = "Series", ProviderIds = new() { ["Tmdb"] = "42" } };
        var season = new Season { Id = Guid.NewGuid(), Name = "Season", SeriesId = series.Id, IndexNumber = number, CommunityRating = 7.9f, CriticRating = 88 };
        var watched = new TagCacheSubtitleLanguagesTests.Episode { Id = Guid.NewGuid(), SeriesId = series.Id, SeasonId = season.Id, ParentIndexNumber = number, IndexNumber = 1 };
        var lookup = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var transport = new IntegrationTransport(async (_, token) =>
        {
            await lookup.Task.WaitAsync(token);
            return IntegrationTransport.Response("[]");
        });
        using var mdblist = new MdblistService(transport, f.Core.Paths.Object, f.Core.Logger);
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemById<BaseItem>(series.Id)).Returns(series);
        library.Setup(l => l.GetItemById<BaseItem>(season.Id)).Returns(season);
        library.Setup(l => l.GetItemById<BaseItem>(season.Id, user)).Returns(season);
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns([]);
        library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.ParentId == series.Id && q.IncludeItemTypes.Contains(Jellyfin.Data.Enums.BaseItemKind.Season))))
            .Returns(started ? [season, watched] : [season]);
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(user.Id)).Returns(user);
        var data = new Mock<IUserDataManager>();
        data.Setup(d => d.GetUserData(user, watched)).Returns(new UserItemData { Key = "watched", Played = true });
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger,
            new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger), mdblist) { RequestLookupWait = TimeSpan.Zero };
        var resolver = new SpoilerUserResolver(f.Core.Manager, library.Object, f.Core.Logger, null!);
        var stripper = SeriesProgressFake.Stripper(library.Object, data.Object, resolver);
        var controller = ApiAssetTests.Controller(f.Core, users.Object, cache, library.Object, data.Object, f.Core.Manager, resolver, stripper);
        controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(user.Id);
        var state = new UserSpoilerBlur();
        state.Series[guarded ? series.Id.ToString("N") : Guid.NewGuid().ToString("N")] = new();
        f.Core.Manager.SaveUserConfiguration(user.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        async Task<JsonElement> TagData()
        {
            var result = Assert.IsType<OkObjectResult>(await ApiAssetTests.SiblingOf<JeMediaTagsController>(controller).GetTagData(user.Id, [season.Id.ToString()]).WaitAsync(Until.Hang));
            return JsonSerializer.SerializeToElement(result.Value).GetProperty("Items")[0];
        }

        var hidden = guarded && stripRatings;
        try
        {
            Assert.Equal(hidden ? JsonValueKind.Null : JsonValueKind.True, (await TagData()).GetProperty("RatingsPending").ValueKind);
            mdblist.MergeMediaBatchIntoCache("tv", ["42"], new Dictionary<string, MdblistCacheEntry> {
                ["42"] = new() { Found = true, Confirmed = true, FetchedAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), Ratings = [new() { Source = "imdb", Score = 81 }] } });
            var sent = await TagData();

            var shared = new TagCacheEntry { Type = "Season", SeriesId = series.Id.ToString("N"), CommunityRating = 7.9f, CriticRating = 88, Ratings = cache.GetSourceRatings(season) };
            Assert.NotNull(shared.Ratings);
            var key = season.Id.ToString("N");
            var cached = new Dictionary<string, TagCacheEntry> { [key] = shared };
            var policy = SpoilerTagDataStripper.CreatePolicy(config, state)!;
            stripper.StripTagCache(policy, user, cached);
            foreach (var entry in new[] { cached[key], stripper.StripEntry(policy, user, season, shared, out _) })
            {
                Assert.Equal(hidden, entry.CommunityRating == null);
                Assert.Equal(JsonSerializer.Serialize(new { entry.CommunityRating, entry.CriticRating, entry.Ratings }),
                    JsonSerializer.Serialize(new { CommunityRating = sent.GetProperty("CommunityRating"), CriticRating = sent.GetProperty("CriticRating"), Ratings = sent.GetProperty("Ratings") }));
            }

            Assert.Equal(hidden, sent.GetProperty("RatingsRefreshAt").ValueKind == JsonValueKind.Null);
        }
        finally { lookup.TrySetResult(); }
    }
}
