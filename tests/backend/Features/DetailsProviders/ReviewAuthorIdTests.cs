using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Mvc;
using Moq;
using Newtonsoft.Json;

namespace JE.Tests.Features.DetailsProviders;

/// <summary>A review's author is one user however the id is written, and one who no longer exists is reported once.</summary>
[Collection("Plugin singleton")]
public class ReviewAuthorIdTests
{
    private static readonly JeDetailsProvidersController.ReviewPayload Edited = new() { Content = "edited", Rating = 2 };

    private static JeDetailsProvidersController SignedIn(ApiPluginFixture f, bool admin, IUserManager? users = null)
    {
        f.Plugin.Configuration.ShowUserReviews = true;
        var controller = (JeDetailsProvidersController)ApiAssetTests.Controller(typeof(JeDetailsProvidersController), f.Core, f.Core.Manager, users ?? Mock.Of<IUserManager>());
        controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.NewGuid(), admin);
        return controller;
    }

    private static void Store(ApiPluginFixture f, params string[] authors)
    {
        var store = new AllReviewsStore();
        foreach (var author in authors)
            store.Reviews[$"{author}:movie:603"] = new UserReview { UserId = author, MediaType = "movie", TmdbId = "603", Content = "by " + author, Rating = 4, CreatedAt = "2026", UpdatedAt = "2026" };
        Directory.CreateDirectory(f.Core.ConfigRoot);
        File.WriteAllText(Path.Combine(f.Core.ConfigRoot, "reviews.json"), JsonConvert.SerializeObject(store));
    }

    [Fact]
    public void TheAdminRoutesFindAUsersReviewByAnUpperCaseId()
    {
        using var f = new ApiPluginFixture();
        var author = Guid.NewGuid().ToString("N");
        var upper = author.ToUpperInvariant();
        var admin = SignedIn(f, admin: true);
        Store(f, author);

        Assert.IsType<OkObjectResult>(admin.AdminUpsertReview(upper, "movie", "603", Edited));
        Assert.Equal("edited", Assert.Single(f.Core.Manager.GetAllReviews().Reviews).Value.Content);
        Assert.IsType<OkObjectResult>(admin.AdminDeleteReview(upper, "movie", "603"));
        Assert.Empty(f.Core.Manager.GetAllReviews().Reviews);

        // A new review is stored under the id Jellyfin uses, so its author's own page finds it.
        Assert.IsType<OkObjectResult>(admin.AdminUpsertReview(upper, "movie", "603", Edited));
        var stored = Assert.Single(f.Core.Manager.GetAllReviews().Reviews);
        Assert.Equal($"{author}:movie:603", stored.Key);
        Assert.Equal(author, stored.Value.UserId);
    }

    [Fact]
    public void AReviewStoredUnderAnUpperCaseIdCanStillBeEditedAndRemoved()
    {
        using var f = new ApiPluginFixture();
        var author = Guid.NewGuid().ToString("N");
        var upper = author.ToUpperInvariant();
        var admin = SignedIn(f, admin: true);

        Store(f, upper);
        Assert.IsType<OkObjectResult>(admin.AdminUpsertReview(author, "movie", "603", Edited));
        Assert.Equal("edited", Assert.Single(f.Core.Manager.GetAllReviews().Reviews).Value.Content);
        Assert.IsType<OkObjectResult>(admin.AdminDeleteReview(author, "movie", "603"));
        Assert.Empty(f.Core.Manager.GetAllReviews().Reviews);

        // With both on record, the one that was asked for goes and the other stays.
        Store(f, author, upper);
        Assert.IsType<OkObjectResult>(admin.AdminDeleteReview(upper, "movie", "603"));
        Assert.Equal(author, Assert.Single(f.Core.Manager.GetAllReviews().Reviews).Value.UserId);
    }

    /// <summary>
    /// A sync script or a backup reads every review in one request. Each review read its author from the database, so a
    /// server where one person wrote hundreds waited seconds, and a single review saved under an all-zero id, which
    /// Jellyfin refuses to look up, made the whole list fail.
    /// </summary>
    [Fact]
    public void TheAdminListReadsEachAuthorOnceAndSurvivesAnIdThatIsNoUsers()
    {
        using var f = new ApiPluginFixture();
        var writer = new Jellyfin.Database.Implementations.Entities.User("writer", "default", "default") { Id = Guid.NewGuid() };
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(Guid.Empty)).Throws(new ArgumentException("Guid can't be empty"));
        users.Setup(u => u.GetUserById(writer.Id)).Returns(writer);
        var admin = SignedIn(f, admin: true, users.Object);
        Store(f, writer.Id.ToString("N"), Guid.Empty.ToString("N"));
        foreach (var title in new[] { "604", "605", "606" }) Assert.IsType<OkObjectResult>(admin.AdminUpsertReview(writer.Id.ToString("N"), "movie", title, Edited));
        users.Invocations.Clear();
        admin = SignedIn(f, admin: true, users.Object);

        var listed = System.Text.Json.JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(admin.AdminListReviews()).Value).GetProperty("reviews").EnumerateArray()
            .Select(review => review.GetProperty("userName").GetString()).Order(StringComparer.Ordinal);
        Assert.Equal([Guid.Empty.ToString("N"), "writer", "writer", "writer", "writer"], listed);
        users.Verify(u => u.GetUserById(writer.Id), Times.Once);
    }

    [Fact]
    public async Task AReviewByADeletedUserNamesNobodyAndNotTheirId()
    {
        using var f = new ApiPluginFixture();
        var gone = Guid.NewGuid().ToString("N");
        Store(f, gone);
        f.Plugin.Configuration.HideReviewsFromHiddenUsers = f.Plugin.Configuration.HideReviewsFromDisabledUsers = false;
        var review = Assert.Single(System.Text.Json.JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await SignedIn(f, admin: false).GetItemReviews("movie", "603")).Value).GetProperty("reviews").EnumerateArray());
        Assert.Equal((gone, ""), (review.GetProperty("userId").GetString(), review.GetProperty("userName").GetString()));
    }

    [Fact]
    public async Task ReviewsByADeletedUserAreHiddenOnEveryRequestAndReportedOnce()
    {
        using var f = new ApiPluginFixture();
        var gone = Guid.NewGuid().ToString("N");
        var alsoGone = Guid.NewGuid().ToString("N");
        Store(f, gone, alsoGone);
        f.Plugin.Configuration.HideReviewsFromHiddenUsers = true;
        var viewer = SignedIn(f, admin: false);

        for (var request = 0; request < 3; request++)
        {
            Assert.DoesNotContain("by ", System.Text.Json.JsonSerializer.Serialize(Assert.IsType<OkObjectResult>(await viewer.GetItemReviews("movie", "603")).Value));
            Assert.Contains("\"movie:603\":null", System.Text.Json.JsonSerializer.Serialize(Assert.IsType<OkObjectResult>(await viewer.GetReviewRatings("movie:603")).Value));
        }

        var log = File.ReadAllLines(f.Core.Logger.CurrentLogFilePath);
        Assert.Single(log, line => line.Contains(gone, StringComparison.Ordinal));
        Assert.Single(log, line => line.Contains(alsoGone, StringComparison.Ordinal));
    }
}
