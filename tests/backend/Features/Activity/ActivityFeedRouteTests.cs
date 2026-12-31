using System.Text.Json;
using Jellyfin.Data;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Activity.Services;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests.Features.Activity;

/// <summary>GET /JellyfinEnhanced/activity: which title a review belongs to, and what a damaged or outdated store shows.</summary>
[Collection("Plugin singleton")]
public class ActivityFeedRouteTests
{
    // TMDB numbers movies and series separately, so one number can name one of each.
    private static ActivitySpoilerGuardTests.Lab SharedNumber()
    {
        var lab = new ActivitySpoilerGuardTests.Lab();
        lab.Config.ActivityFeedShowWatched = false;
        lab.Film.ProviderIds["Tmdb"] = "1433";
        lab.Plugin.Core.Manager.DeleteReview(lab.Author.Id.ToString("N"), "movie", "550", out _);
        lab.Plugin.Core.Manager.UpsertReview(lab.Author.Id.ToString("N"), "movie", "1433", "Great film", 5, "2026-11-01T13:00:00Z");
        return lab;
    }

    [Fact]
    public void AReviewStaysWithItsOwnTitleWhenAMovieAndASeriesShareATmdbNumber()
    {
        using var lab = SharedNumber();
        Assert.Equal(["Reviewed|Film|Great film", "Reviewed|Show|Shocked that the hero dies"], lab.Feed());
    }

    [Fact]
    public void AReviewOfAGuardedSeriesIsNotShownOnTheMovieWithItsNumber()
    {
        using var lab = SharedNumber();
        lab.GuardShow();
        Assert.Equal(["Reviewed|Film|Great film"], lab.Feed());
    }

    [Fact]
    public void AReviewShowsTheCopyTheViewerCanOpen()
    {
        using var lab = new ActivitySpoilerGuardTests.Lab();
        lab.Config.ActivityFeedShowWatched = false;
        BaseItem[] closed = [new Movie { Id = Guid.NewGuid(), Name = "Film in a closed library", ProviderIds = new() { ["Tmdb"] = "550" } },
            new MediaBrowser.Controller.Entities.TV.Series { Id = Guid.NewGuid(), Name = "Series in a closed library", ProviderIds = new() { ["Tmdb"] = "1433" } }];
        foreach (var item in closed) lab.Library.Setup(l => l.GetItemById(item.Id)).Returns(item);
        lab.Library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => q.ItemIds.Where(id => closed.All(item => item.Id != id)).ToList());
        lab.Titles.Remove(lab.Show);
        lab.Titles.InsertRange(0, closed);

        // The series' only match is one the viewer may not open, so its review stays out.
        Assert.Equal(["Reviewed|Film|Great film"], lab.Feed());
        lab.Library.Verify(l => l.GetItemIds(It.Is<InternalItemsQuery>(q => q.IncludeItemTypes.Length == 0 && q.IncludeOwnedItems == false && q.TopParentIds.Length > 0)), Times.Once);
    }

    // Jellyfin hides an episode with a stricter rating or a blocked tag of its own from a child, and leaves its series open.
    [Fact]
    public void AReviewOfAnEpisodeHiddenFromAChildIsNotShownUnderItsSeries()
    {
        using var lab = new ActivitySpoilerGuardTests.Lab();
        lab.Config.ActivityFeedShowWatched = false;
        var reviews = lab.Plugin.Core.Manager;
        reviews.UpsertReview(lab.Author.Id.ToString("N"), "tv", "1433:s1:e1", "A fine start", 4, "2026-11-01T12:01:00Z");
        reviews.UpsertReview(lab.Author.Id.ToString("N"), "tv", "1433:s1:e2", "Not for children", 4, "2026-11-01T12:02:00Z");
        lab.Library.Setup(l => l.GetItemById<BaseItem>(lab.Watched.Id, lab.Viewer)).Returns(lab.Watched);
        string[] others = ["Reviewed|Show|A fine start", "Reviewed|Show|Shocked that the hero dies"];
        lab.Viewer.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllFolders, true);
        lab.Viewer.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllChannels, true);
        Assert.Equal(["Reviewed|Film|Great film", "Reviewed|Show|Not for children", .. others], lab.Feed());

        lab.Viewer.MaxParentalRatingScore = 10;
        Assert.Equal(["Reviewed|Film|Great film", .. others], lab.Feed());

        // Their own stand there as for an episode that is not here (the ninth): without them this one would be known to be.
        foreach (var episode in new[] { "e2", "e9" }) reviews.UpsertReview(lab.Viewer.Id.ToString("N"), "tv", "1433:s1:" + episode, "My own of " + episode, 4, "2026-11-01T11:00:00Z");
        Assert.Equal(["Reviewed|Film|Great film", .. others, "Reviewed|Show|My own of e2", "Reviewed|Show|My own of e9"], lab.Feed());
    }

    [Theory]
    [InlineData(false, true)]
    [InlineData(true, false)]
    public void UnfavoritingWhileTheFeedOrItsFavoritesAreOffRemovesTheEntry(bool feed, bool favorites)
    {
        using var lab = new ActivitySpoilerGuardTests.Lab();
        lab.Config.ActivityFeedShowWatched = false;
        lab.Config.ActivityFeedShowReviewed = false;
        lab.Config.ActivityFeedShowFavorited = true;
        var saves = new Mock<IUserDataManager>();
        using var activity = new ActivityService(lab.Plugin.Core.Manager, lab.Plugin.Core.Logger);
        using var monitor = new ActivityFavoriteMonitor(saves.Object, activity, lab.Plugin.Core.Logger);
        void Save(bool favorite)
        {
            saves.Raise(s => s.UserDataSaved += null, new UserDataSaveEventArgs
            {
                UserId = lab.Author.Id, Item = lab.Film, SaveReason = UserDataSaveReason.UpdateUserRating,
                UserData = new UserItemData { Key = "film", IsFavorite = favorite }
            });
            Assert.True(activity.Recorded.Wait(Until.Hang));
        }

        Save(true);
        Assert.Equal(["Favorited|Film|"], lab.Feed());

        (lab.Config.ActivityFeedEnabled, lab.Config.ActivityFeedShowFavorited) = (feed, favorites);
        Save(false);
        (lab.Config.ActivityFeedEnabled, lab.Config.ActivityFeedShowFavorited) = (true, true);
        Assert.Empty(lab.Feed());

        // Off still means that nothing new is recorded.
        (lab.Config.ActivityFeedEnabled, lab.Config.ActivityFeedShowFavorited) = (feed, favorites);
        Save(true);
        (lab.Config.ActivityFeedEnabled, lab.Config.ActivityFeedShowFavorited) = (true, true);
        Assert.Empty(lab.Feed());
    }

    /// <summary>
    /// Jellyfin waits for whoever listens to a finished playback or a favorite, and the feed's file is written through to the
    /// disk: on a hard disk or a network share that took longer than the report itself, and everybody's waited in one line.
    /// </summary>
    [Fact]
    public async Task APlaybackReportDoesNotWaitForTheDiskAndNothingIsLostOrOutOfOrder()
    {
        using var core = new CoreFixture();
        var (user, film) = (Guid.NewGuid(), Guid.NewGuid());
        var file = typeof(Jellyfin.Plugin.JellyfinEnhanced.Configuration.UserConfigurationManager)
            .GetField("_activityFileLock", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static)!.GetValue(null)!;
        var activity = new ActivityService(core.Manager, core.Logger);
        Task report;
        lock (file)
        {
            report = Task.Run(() =>
            {
                activity.RecordWatched(user, film, completed: true, progress: 1);
                for (var i = 0; i < 5; i++)
                {
                    activity.RecordFavorited(user, film);
                    activity.RemoveFavorited(user, film);
                }

                activity.RecordWatched(user, film, completed: false, progress: .2);
            });
            Assert.True(report.Wait(Until.Hang), "The report waited for the file.");
        }

        await report;
        activity.Dispose(); // as when the server stops
        var watched = Assert.Single(core.Manager.GetAllActivity().Entries).Value;
        Assert.Equal((user.ToString("N"), "Watched", true, 1d), (watched.UserId, watched.ActivityType, watched.Completed, watched.Progress));
    }

    [Fact]
    public void ADamagedActivityFileIsAnErrorNotAnEmptyFeed()
    {
        using var lab = new ActivitySpoilerGuardTests.Lab();
        var file = Directory.GetFiles(lab.Plugin.Core.Root, "activity.json", SearchOption.AllDirectories).Single();
        File.WriteAllText(file, "{\"Entries\":");

        var result = Assert.IsType<ObjectResult>(lab.Get());
        Assert.Equal(500, result.StatusCode);
        Assert.DoesNotContain("activity.json", JsonSerializer.Serialize(result.Value));
        Assert.Equal("{\"Entries\":", File.ReadAllText(file));

        // With the rows of that file switched off it is not read, and reviews show as usual.
        lab.Config.ActivityFeedShowWatched = lab.Config.ActivityFeedShowFavorited = false;
        Assert.Equal(["Reviewed|Film|Great film", "Reviewed|Show|Shocked that the hero dies"], lab.Feed());
    }
}
