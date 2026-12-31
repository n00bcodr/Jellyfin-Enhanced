using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders;
using Microsoft.AspNetCore.Mvc;
using Newtonsoft.Json;

namespace JE.Tests.Features.DetailsProviders;

// One account must not be able to grow the shared reviews store without limit: every user's
// details pages, rating chips and Activity read the whole store.
[Collection("Plugin singleton")]
public class ReviewBoundsTests
{
    private static JeDetailsProvidersController SignedIn(ApiPluginFixture f, Guid user, bool admin = false)
    {
        // User reviews are switched on: while they are off the review routes answer 404.
        f.Plugin.Configuration.ShowUserReviews = true;
        var controller = (JeDetailsProvidersController)ApiAssetTests.Controller(typeof(JeDetailsProvidersController), f.Core, f.Core.Manager, Moq.Mock.Of<MediaBrowser.Controller.Library.IUserManager>());
        controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(user, admin);
        return controller;
    }

    private static IActionResult Save(JeDetailsProvidersController controller, string key, string content, double? rating = null)
        => controller.UpsertReview("tv", key, new JeDetailsProvidersController.ReviewPayload { Content = content, Rating = rating }).GetAwaiter().GetResult();

    private static string Seed(ApiPluginFixture f, string userIdN, int count, string content)
    {
        var store = new AllReviewsStore();
        for (var i = 1; i <= count; i++)
            store.Reviews[$"{userIdN}:tv:1:s1:e{i}"] = new UserReview { UserId = userIdN, MediaType = "tv", TmdbId = $"1:s1:e{i}", Content = content, Rating = 3, CreatedAt = "2026", UpdatedAt = "2026" };
        var path = Path.Combine(f.Core.ConfigRoot, "reviews.json");
        Directory.CreateDirectory(f.Core.ConfigRoot);
        File.WriteAllText(path, JsonConvert.SerializeObject(store, Formatting.Indented));
        return path;
    }

    [Theory]
    [InlineData("12345678901")]
    [InlineData("603\n")]
    [InlineData("603:s12345678901")]
    [InlineData("603:s1:e12345678901")]
    public void KeysNoTitleCanHaveAreRefused(string key)
    {
        using var f = new ApiPluginFixture();
        var controller = SignedIn(f, Guid.NewGuid());
        Assert.IsType<BadRequestObjectResult>(Save(controller, key, "x"));
        Assert.Empty(f.Core.Manager.GetAllReviews().Reviews);
        // The largest 32-bit ids and numbers still work.
        Assert.IsType<OkObjectResult>(Save(controller, "2147483647:s2023:e15000", "x"));
    }

    [Fact]
    public void AnAccountAtTenThousandReviewsCanEditAndDeleteButNotAdd()
    {
        using var f = new ApiPluginFixture();
        var user = Guid.NewGuid();
        var id = user.ToString("N");
        var path = Seed(f, id, 10_000, string.Empty);
        var bytes = File.ReadAllBytes(path);
        var controller = SignedIn(f, user);

        Assert.Contains("Delete", Assert.IsType<BadRequestObjectResult>(Save(controller, "2", "new", 4)).Value!.ToString());
        Assert.Equal(bytes, File.ReadAllBytes(path));
        Assert.IsType<OkObjectResult>(Save(controller, "1:s1:e7", "edited", 5));
        Assert.IsType<OkObjectResult>(controller.DeleteReview("tv", "1:s1:e8"));
        Assert.IsType<OkObjectResult>(Save(controller, "2", "new", 4));
        Assert.IsType<BadRequestObjectResult>(Save(controller, "3", "new", 4));
        // Another account is not affected.
        Assert.IsType<OkObjectResult>(Save(SignedIn(f, Guid.NewGuid()), "3", "new", 4));
        Assert.Equal(10_001, f.Core.Manager.GetAllReviews().Reviews.Count);
    }

    [Fact]
    public void AnAccountHoldsAtMostTwoMillionCharactersOfReviewText()
    {
        using var f = new ApiPluginFixture();
        var user = Guid.NewGuid();
        Seed(f, user.ToString("N"), 1_000, new string('a', 2_000));
        var controller = SignedIn(f, user);

        Assert.IsType<BadRequestObjectResult>(Save(controller, "2", "more text"));
        // A rating without text, and edits that add no text, still save.
        Assert.IsType<OkObjectResult>(Save(controller, "2", string.Empty, 4));
        Assert.IsType<OkObjectResult>(Save(controller, "1:s1:e1", new string('b', 2_000)));
        Assert.IsType<OkObjectResult>(Save(controller, "1:s1:e1", "short"));
        Assert.IsType<OkObjectResult>(Save(controller, "3", new string('c', 1_995)));
        Assert.IsType<BadRequestObjectResult>(Save(controller, "4", "x"));
    }

    // As the page sends it: with the updatedAt of the review it was made from, empty when there was none.
    private static IActionResult SaveMadeFrom(JeDetailsProvidersController controller, string content, string? madeFrom)
        => controller.UpsertReview("movie", "603", System.Text.Json.JsonSerializer.Deserialize<JeDetailsProvidersController.ReviewPayload>(
            System.Text.Json.JsonSerializer.Serialize(new { content, rating = 4, madeFrom }), System.Text.Json.JsonSerializerOptions.Web)!).GetAwaiter().GetResult();

    [Fact]
    public void AReviewMadeFromAnOlderOneIsRefusedAndTakesNothingBack()
    {
        using var f = new ApiPluginFixture();
        var me = SignedIn(f, Guid.NewGuid());
        UserReview Stored() => Assert.Single(f.Core.Manager.GetAllReviews().Reviews).Value;

        var answer = System.Text.Json.JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(SaveMadeFrom(me, "first", string.Empty)).Value);
        var first = Stored().UpdatedAt;
        Assert.IsType<ConflictObjectResult>(SaveMadeFrom(me, "written where there was none", string.Empty));
        Assert.IsType<OkObjectResult>(SaveMadeFrom(me, "from the phone", first));
        Assert.IsType<ConflictObjectResult>(SaveMadeFrom(me, "from the old page", first));
        Assert.Equal("from the phone", Stored().Content);
        // The page that saved goes on from there.
        Assert.Equal(first, answer.GetProperty("updatedAt").GetString());

        var second = Stored().UpdatedAt;
        me.DeleteReview("movie", "603");
        Assert.IsType<ConflictObjectResult>(SaveMadeFrom(me, "deleted meanwhile", second));
        Assert.Empty(f.Core.Manager.GetAllReviews().Reviews);
        // An app, and a page from before an update, say nothing.
        Assert.IsType<OkObjectResult>(SaveMadeFrom(me, "from an app", null));
        Assert.IsType<OkObjectResult>(SaveMadeFrom(me, "from an app again", null));
    }

    private static void Store(ApiPluginFixture f, params (string UserId, string Content, string UpdatedAt)[] reviews)
    {
        var store = new AllReviewsStore { Reviews = reviews.ToDictionary(review => $"{review.UserId}:movie:603",
            review => new UserReview { UserId = review.UserId, MediaType = "movie", TmdbId = "603", Content = review.Content, Rating = 4, CreatedAt = review.UpdatedAt, UpdatedAt = review.UpdatedAt }) };
        Directory.CreateDirectory(f.Core.ConfigRoot);
        File.WriteAllText(Path.Combine(f.Core.ConfigRoot, "reviews.json"), JsonConvert.SerializeObject(store));
    }

    // Not written by JE: a file that was put together by hand or by a script.
    [Fact]
    public void AReviewWithoutADateIsSavedAsWhatThePageWasTold()
    {
        using var f = new ApiPluginFixture();
        var author = Guid.NewGuid();
        Store(f, (author.ToString("N"), "undated", string.Empty));
        Assert.IsType<OkObjectResult>(SaveMadeFrom(SignedIn(f, author), "changed", string.Empty));
        var saved = Assert.Single(f.Core.Manager.GetAllReviews().Reviews).Value;
        Assert.Equal("changed", saved.Content);
        // It has a date now: a page that still shows the old one is refused.
        Assert.IsType<ConflictObjectResult>(SaveMadeFrom(SignedIn(f, author), "from the old page", string.Empty));
    }

    // Older versions stored a review under the id as the administrator's route spelled it, beside the person's own.
    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public void OfAPersonsTwoReviewsTheOneThatWasSeenIsDeleted(bool byAdmin, bool upperCaseOne)
    {
        using var f = new ApiPluginFixture();
        var author = Guid.NewGuid();
        var (lower, upper) = (author.ToString("N"), author.ToString("N").ToUpperInvariant());
        Store(f, (upper, "upper", "2025"), (lower, "lower", "2026"));
        var controller = SignedIn(f, byAdmin ? Guid.NewGuid() : author, byAdmin);
        controller.HttpContext.Request.Headers["X-JE-Made-From"] = upperCaseOne ? "2025" : "2026";
        Assert.IsType<OkObjectResult>(byAdmin ? controller.AdminDeleteReview(lower, "movie", "603") : controller.DeleteReview("movie", "603"));
        Assert.Equal(upperCaseOne ? "lower" : "upper", Assert.Single(f.Core.Manager.GetAllReviews().Reviews).Value.Content);
        // One that is neither of them takes none.
        controller.HttpContext.Request.Headers["X-JE-Made-From"] = "2024";
        Assert.IsType<ConflictObjectResult>(byAdmin ? controller.AdminDeleteReview(lower, "movie", "603") : controller.DeleteReview("movie", "603"));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void ANewerReviewIsNotDeletedInPlaceOfTheOneThatWasSeen(bool byAdmin)
    {
        using var f = new ApiPluginFixture();
        var author = Guid.NewGuid();
        Save(SignedIn(f, author), "603", "seen");
        var seen = f.Core.Manager.GetAllReviews().Reviews.Single().Value.UpdatedAt;
        Save(SignedIn(f, author), "603", "newer");
        var newer = f.Core.Manager.GetAllReviews().Reviews.Single().Value.UpdatedAt;
        IActionResult Delete(string madeFrom)
        {
            var controller = SignedIn(f, byAdmin ? Guid.NewGuid() : author, byAdmin);
            controller.HttpContext.Request.Headers["X-JE-Made-From"] = madeFrom;
            return byAdmin ? controller.AdminDeleteReview(author.ToString("N"), "tv", "603") : controller.DeleteReview("tv", "603");
        }

        Assert.IsType<ConflictObjectResult>(Delete(seen));
        Assert.Equal("newer", f.Core.Manager.GetAllReviews().Reviews.Single().Value.Content);
        Assert.IsType<OkObjectResult>(Delete(newer));
        Assert.Empty(f.Core.Manager.GetAllReviews().Reviews);
    }
}
