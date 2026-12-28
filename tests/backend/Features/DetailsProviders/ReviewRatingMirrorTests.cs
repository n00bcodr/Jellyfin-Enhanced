using System.Security.Claims;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using Moq;
using Newtonsoft.Json;
using static JE.Tests.Features.Seerr.ApiSeerrTests;

namespace JE.Tests.Features.DetailsProviders;

/// <summary>
/// "Also save review star ratings": the mark a review leaves in Jellyfin stays there. Jellyfin's own buttons save the
/// whole state from the film object the server keeps (<see cref="StoredLibrary"/>), so that object has to hear of the review.
/// </summary>
[Collection("Plugin singleton")]
public class ReviewRatingMirrorTests
{
    /// <summary>The routes for reviews, called by this viewer.</summary>
    internal static JeDetailsProvidersController ReviewsOf(User viewer, ApiPluginFixture plugin, StoredLibrary library, bool mirror = true, UserTable? database = null)
    {
        var config = plugin.Plugin.Configuration;
        (config.ShowUserReviews, config.MirrorReviewRatingsToJellyfin) = (true, mirror);
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(viewer.Id)).Returns(viewer);
        var reviews = (JeDetailsProvidersController)ApiAssetTests.Controller(typeof(JeDetailsProvidersController), plugin.Core, plugin.Core.Manager, users.Object, library.Manager.Object, library.WatchStates.Object, database ?? new UserTable());
        reviews.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", viewer.Id.ToString())], "test"));
        return reviews;
    }

    private sealed class Server : IDisposable
    {
        private readonly ApiPluginFixture _plugin = new();
        private readonly User _viewer = new("viewer", "default", "default") { Id = Guid.NewGuid() };
        private readonly JeDetailsProvidersController _reviews;
        public StoredLibrary Library { get; }
        public Guid Film { get; }

        public Server(bool liked = false, bool mirror = true)
        {
            Library = new(_viewer);
            Film = Library.Add("603", liked);
            _reviews = ReviewsOf(_viewer, _plugin, Library, mirror);
            // Somebody has the film's page open: from here on the server keeps this object of it.
            Library.Manager.Object.GetItemById(Film);
        }

        public void Review(double stars) => Assert.Equal(200, Status(_reviews.UpsertReview("movie", "603", new() { Content = "Seen", Rating = stars }).GetAwaiter().GetResult()));

        /// <summary>The viewer's reviews of the film on record, oldest first, each under their id in one spelling.</summary>
        public void HasOnRecord(params (bool Capitals, double Stars)[] reviews)
        {
            var store = new AllReviewsStore();
            foreach (var (capitals, stars) in reviews)
            {
                var author = _viewer.Id.ToString("N");
                if (capitals) author = author.ToUpperInvariant();
                store.Reviews[$"{author}:movie:603"] = new() { UserId = author, MediaType = "movie", TmdbId = "603", Content = "Seen", Rating = stars, CreatedAt = "2025", UpdatedAt = "2025" };
            }

            Directory.CreateDirectory(_plugin.Core.ConfigRoot);
            File.WriteAllText(Path.Combine(_plugin.Core.ConfigRoot, "reviews.json"), JsonConvert.SerializeObject(store));
        }

        public void DeleteReview() => Assert.Equal(200, Status(_reviews.DeleteReview("movie", "603")));

        /// <summary>Jellyfin's heart: it takes the state from the object the server keeps and saves all of it.</summary>
        public void PressHeart()
        {
            var film = Library.Manager.Object.GetItemById(Film)!;
            var state = Library.WatchStates.Object.GetUserData(_viewer, film)!;
            state.IsFavorite = true;
            Library.WatchStates.Object.SaveUserData(_viewer, film, state, UserDataSaveReason.UpdateUserRating, default);
        }

        public string Log => File.ReadAllText(_plugin.Core.Logger.CurrentLogFilePath);
        public UserData? Stored => Library[Film].UserData!.SingleOrDefault();
        public void Dispose() => _plugin.Dispose();
    }

    [Theory]
    [InlineData(false, 4, 8)]
    [InlineData(true, 2, 4)]
    public void TheHeartAfterAReviewDoesNotBringTheOldMarkBack(bool onWatchlist, double stars, double mark)
    {
        using var server = new Server(liked: onWatchlist);
        server.Review(stars);
        Assert.Equal(mark, server.Stored?.Rating);

        server.PressHeart();

        Assert.True(server.Stored!.IsFavorite);
        Assert.Equal(mark, server.Stored.Rating);
    }

    [Fact]
    public void TheHeartAfterADeletedReviewDoesNotBringItsMarkBack()
    {
        using var server = new Server();
        server.Review(4);
        server.PressHeart();
        server.DeleteReview();
        Assert.Null(server.Stored!.Rating);

        server.PressHeart();

        Assert.Null(server.Stored.Rating);
    }

    // The kept object is as old as its last lookup, so its own state is not the one to save.
    [Fact]
    public void AReviewKeepsWhatWasWatchedSinceTheFilmWasLookedUp()
    {
        using var server = new Server();
        server.Library.Watch(server.Film);

        server.Review(4);

        Assert.True(server.Stored!.Played);
        Assert.Equal(8, server.Stored.Rating);
    }

    // Jellyfin writes the whole state at each save, and a save can wait a minute for the database. A film that ends in that minute is
    // saved before the one that waits, which then writes "watched" away, or after it, without the new mark.
    [Theory]
    [InlineData(false, true)][InlineData(false, false)][InlineData(true, true)][InlineData(true, false)]
    public void AFilmThatEndsWhileTheMarkOfAReviewIsSavedIsWatchedAndBothAreKept(bool deleted, bool endsFirst)
    {
        using var server = new Server();
        if (deleted) server.Review(3);
        var end = server.Library.Ending(server.Film);
        if (endsFirst) server.Library.WhileASaveWaits = _ => end();
        else server.Library.RightAfterASave = end;

        if (deleted) server.DeleteReview();
        else server.Review(4);

        double? mark = deleted ? null : 8;
        var kept = server.Library.Kept(server.Film);
        Assert.Equal((true, 1, StoredLibrary.Seen, mark), (server.Stored?.Played, server.Stored?.PlayCount, server.Stored?.LastPlayedDate, server.Stored?.Rating));
        Assert.Equal((true, 1, mark), (kept.Played, kept.PlayCount, kept.Rating));
    }

    // Stars are the viewer's own word: a mark that was saved before them is older, one that is saved after them is not. A deleted
    // review takes only its own mark along.
    [Theory]
    [InlineData(false, true, 3, 8)][InlineData(false, false, null, null)][InlineData(false, false, 3, 3)][InlineData(true, true, 3, 3)][InlineData(true, false, 6, 6)]
    public void OfAReviewAndAMarkGivenElsewhereTheLaterOneStays(bool deleted, bool isFirst, int? given, int? left)
    {
        using var server = new Server();
        if (deleted) server.Review(3);
        void Give() => server.Library.Rate(server.Film, given);
        if (isFirst) server.Library.WhileASaveWaits = _ => Give();
        else server.Library.RightAfterASave = Give;

        if (deleted) server.DeleteReview();
        else server.Review(4);

        Assert.Equal(left, server.Stored?.Rating);
        Assert.Equal(left, server.Library.Kept(server.Film).Rating);
    }

    [Theory]
    [InlineData(false, true)][InlineData(true, true)][InlineData(false, false)]
    public void TheLogDoesNotCallAMarkSavedThatIsNotThere(bool deleted, bool leftOut)
    {
        using var server = new Server();
        if (deleted) server.Review(3);
        var saves = 0;
        void APlayerSaves()
        {
            if (saves++ == SavedMarks.MostSaves) return;
            server.Library.Saving(server.Film, UserDataSaveReason.PlaybackProgress, state => (state.Rating, state.PlaybackPositionTicks) = (deleted ? 6 : null, saves))();
            server.Library.RightAfterASave = APlayerSaves;
        }

        server.Library.RightAfterASave = leftOut ? APlayerSaves : () => server.Library.Rate(server.Film, 3);
        if (deleted) server.DeleteReview();
        else server.Review(4);

        Assert.Equal(deleted ? 6 : leftOut ? null : 3, server.Stored?.Rating);
        Assert.DoesNotContain(deleted ? "Cleared Jellyfin rating" : "Set Jellyfin rating", server.Log);
    }

    // The heart still knows the watchlist from before: it was pressed after the film was taken off, and all three waited for the database.
    [Fact]
    public void AHeartSavedAfterTheStarsDoesNotBringBackAMarkFromBeforeTheLastOne()
    {
        using var server = new Server(liked: true);
        var heart = server.Library.Saving(server.Film, UserDataSaveReason.UpdateUserRating, state => state.IsFavorite = true);
        server.Library.WhileASaveWaits = _ =>
        {
            server.Library.Rate(server.Film, null);
            server.Library.RightAfterASave = heart;
        };

        server.Review(4);

        Assert.Equal((8, true), (server.Stored?.Rating, server.Stored?.IsFavorite));
    }

    // The browser gives up on a review that takes long and sends the changed one, while the first still waits for the database.
    [Fact]
    public async Task OfTwoReviewsAtOnceTheStarsOfTheLastOneStay()
    {
        using var server = new Server();
        Task<bool>? changed = null;
        server.Library.WhileASaveWaits = _ =>
        {
            changed = Until.OnThread(() => { server.Review(5); return true; }, out var thread);
            Until.BlockedOrEnded(thread);
        };

        server.Review(4);
        await changed!.WaitAsync(Until.Hang);

        Assert.Equal(10, server.Stored?.Rating);
        Assert.Equal(10, server.Library.Kept(server.Film).Rating);
    }

    // Older versions could store a review under the viewer's id in capital letters. Beside one under the id as Jellyfin writes it, that
    // is an old one, wherever it stands in the file; alone it is the one that is changed.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void TheStarsAreThoseOfTheReviewThatWasSavedAndNotOfAnOldOne(bool both)
    {
        using var server = new Server();
        server.HasOnRecord(both ? [(true, 3), (false, 2)] : [(true, 3)]);

        server.Review(5);
        Assert.Equal(10, server.Stored?.Rating);

        server.DeleteReview();
        Assert.Null(server.Stored?.Rating);
    }

    [Fact]
    public void WithTheSettingOffAReviewLeavesTheMarkAlone()
    {
        using var server = new Server(liked: true, mirror: false);
        server.Review(2);
        server.DeleteReview();
        Assert.Equal(10, server.Stored?.Rating);
    }
}
