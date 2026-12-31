using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Activity;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Analytics;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Mvc;
using Moq;
using static JE.Tests.Features.MediaTags.PerfRound2TagCacheResponseTests;
using static JE.Tests.Features.Seerr.ApiSeerrTests;

namespace JE.Tests.Features.DetailsProviders;

/// <summary>
/// A reviews.json that cannot be read is a failure everywhere, never "there are no reviews", and nothing is saved over it.
/// </summary>
[Collection("Plugin singleton")]
public class UnreadableReviewsTests
{
    private const string Damaged = "{\"Reviews\":{\"a:movie:603\":{\"Content\":\"Still in here\"";

    private static string Damage(CoreFixture core)
    {
        Directory.CreateDirectory(core.ConfigRoot);
        var path = Path.Combine(core.ConfigRoot, "reviews.json");
        File.WriteAllText(path, Damaged);
        return path;
    }

    public static TheoryData<string> Routes() => ["item", "ratings", "post", "delete", "admin list", "activity"];

    [Theory]
    [MemberData(nameof(Routes))]
    public async Task EveryRouteOfTheReviewsReportsAFailureAndLeavesTheFileAlone(string route)
    {
        using var plugin = new ApiPluginFixture();
        var path = Damage(plugin.Core);
        Assert.Equal(500, await StatusOf(route, plugin));
        Assert.Equal(Damaged, File.ReadAllText(path));
    }

    // A network drive that is away, say: that is no reviews.json nobody has written yet.
    [Theory]
    [MemberData(nameof(Routes))]
    [System.Runtime.Versioning.UnsupportedOSPlatform("windows")]
    public async Task EveryRouteOfTheReviewsReportsAFolderThatDoesNotOpen(string route)
    {
        using var plugin = new ApiPluginFixture();
        Directory.CreateDirectory(plugin.Core.ConfigRoot);
        using var closed = new ClosedFolder(plugin.Core.ConfigRoot);
        if (!ClosedFolder.OpensAnyway) Assert.Equal(500, await StatusOf(route, plugin));
    }

    private static async Task<int> StatusOf(string route, ApiPluginFixture plugin)
    {
        var config = plugin.Plugin.Configuration;
        (config.ShowUserReviews, config.ActivityFeedEnabled, config.ActivityFeedShowReviewed) = (true, true, true);
        var viewer = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(viewer.Id)).Returns(viewer);
        T Controller<T>() where T : ControllerBase
        {
            var controller = (T)ApiAssetTests.Controller(typeof(T), plugin.Core, plugin.Core.Manager, users.Object, Mock.Of<ILibraryManager>());
            controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([
                new Claim("Jellyfin-UserId", viewer.Id.ToString()), new Claim(ClaimTypes.Role, "Administrator")], "test"));
            return controller;
        }

        var reviews = Controller<JeDetailsProvidersController>();
        return Status(route switch
        {
            "item" => await reviews.GetItemReviews("movie", "603"),
            "ratings" => await reviews.GetReviewRatings("movie:603"),
            "post" => await reviews.UpsertReview("movie", "603", new() { Content = "New", Rating = 4 }),
            "delete" => reviews.DeleteReview("movie", "603"),
            "admin list" => reviews.AdminListReviews(),
            _ => Controller<JeActivityController>().GetActivityFeed()
        });
    }

    // The poster tags leave the rating out; the client then asks reviews/ratings, which says what is wrong.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task TheTagCacheSendsNoRatingsItCouldNotRead(bool damaged)
    {
        using var endpoint = new Endpoint();
        (endpoint.Fixture.Plugin.Configuration.ShowUserReviews, endpoint.Fixture.Plugin.Configuration.ShowUserRatingOnPosters) = (true, true);
        if (damaged) Damage(endpoint.Fixture.Core);
        var answer = await endpoint.Read(endpoint.Alice);
        Assert.Equal(200, answer.Status);
        using var body = JsonDocument.Parse(answer.Body);
        Assert.Equal(!damaged, body.RootElement.TryGetProperty("reviewRatings", out _));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void APosterGetsNoReviewChipInsteadOfAnEmptyOne(bool damaged)
    {
        using var f = new ApiPluginFixture();
        (f.Plugin.Configuration.ShowUserReviews, f.Plugin.Configuration.ShowUserRatingOnPosters) = (true, true);
        if (damaged) Damage(f.Core);
        using var ratings = new PosterTagReviewRatings(f.Core.Manager, new PosterTagUserCache(Mock.Of<IUserManager>()), f.Core.Logger);
        var chip = ratings.Get(new TagCacheEntry { Type = "Movie", TmdbId = "603" }, new User("viewer", "default", "default"));
        Assert.Equal(damaged ? PosterTagReviewSummary.None : new PosterTagReviewSummary(null, 0), chip);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void TheUsageReportDoesNotSayZeroReviews(bool damaged)
    {
        using var f = new ApiPluginFixture();
        if (damaged) Damage(f.Core);
        using var counters = new UsageEventCounterService(f.Core.Paths.Object, f.Core.Logger);
        using var transport = new IntegrationTransport((_, _) => throw new InvalidOperationException("A preview sends nothing"));
        var service = new AnalyticsReportingService(transport, f.Core.Paths.Object, Mock.Of<IServerApplicationHost>(h => h.ApplicationVersionString == "12.0.0-test"), counters, f.Core.Manager, f.Core.Logger);
        var totals = service.BuildPayload(f.Plugin.Configuration, false, true, false).Events!.Select(e => e.Key).ToList();
        Assert.Contains("total.bookmarks", totals);
        Assert.Equal(!damaged, totals.Contains("total.reviews"));
    }
}
