using System.Security.Claims;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using Moq;
using static JE.Tests.Features.Seerr.ApiSeerrTests;

namespace JE.Tests.Features.DetailsProviders;

/// <summary>
/// "Also save review star ratings": the mark a review leaves in Jellyfin stays there. Jellyfin's own buttons save the
/// whole state from the film object the server keeps (<see cref="StoredLibrary"/>), so that object has to hear of the review.
/// </summary>
[Collection("Plugin singleton")]
public class ReviewRatingMirrorTests
{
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
            var config = _plugin.Plugin.Configuration;
            (config.ShowUserReviews, config.MirrorReviewRatingsToJellyfin) = (true, mirror);
            var users = new Mock<IUserManager>();
            users.Setup(u => u.GetUserById(_viewer.Id)).Returns(_viewer);
            _reviews = (JeDetailsProvidersController)ApiAssetTests.Controller(typeof(JeDetailsProvidersController), _plugin.Core, _plugin.Core.Manager, users.Object, Library.Manager.Object, Library.WatchStates.Object);
            _reviews.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", _viewer.Id.ToString())], "test"));
            // Somebody has the film's page open: from here on the server keeps this object of it.
            Library.Manager.Object.GetItemById(Film);
        }

        public void Review(double stars) => Assert.Equal(200, Status(_reviews.UpsertReview("movie", "603", new() { Content = "Seen", Rating = stars })));
        public void DeleteReview() => Assert.Equal(200, Status(_reviews.DeleteReview("movie", "603")));

        /// <summary>Jellyfin's heart: it takes the state from the object the server keeps and saves all of it.</summary>
        public void PressHeart()
        {
            var film = Library.Manager.Object.GetItemById(Film)!;
            var state = Library.WatchStates.Object.GetUserData(_viewer, film)!;
            state.IsFavorite = true;
            Library.WatchStates.Object.SaveUserData(_viewer, film, state, UserDataSaveReason.UpdateUserRating, default);
        }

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

    [Fact]
    public void WithTheSettingOffAReviewLeavesTheMarkAlone()
    {
        using var server = new Server(liked: true, mirror: false);
        server.Review(2);
        server.DeleteReview();
        Assert.Equal(10, server.Stored?.Rating);
    }
}
