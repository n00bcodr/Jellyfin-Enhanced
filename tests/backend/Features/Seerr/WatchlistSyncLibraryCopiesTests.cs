using System.Linq.Expressions;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services;
using Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using Moq;

namespace JE.Tests.Features.Seerr;

/// <summary>A title the server holds more than once, say in an HD and in a 4K library, and a user who may see only some copies.</summary>
[Collection("Plugin singleton")]
public class WatchlistSyncLibraryCopiesTests
{
    private sealed class Lab : IDisposable
    {
        private readonly ApiPluginFixture plugin = new();
        private readonly User user = new("viewer", "default", "default") { Id = Guid.NewGuid() };
        private readonly IntegrationTransport seerr;
        private readonly JellyseerrWatchlistSyncTask task;
        private readonly WatchlistRemovalSyncTask removals;
        private readonly UserItemData[] data;
        private readonly Movie[] movies;
        private readonly Mock<ILibraryManager> library = new();
        private readonly Mock<IUserManager> users = new();
        private readonly Mock<IUserDataManager> userData = new();
        /// <summary>How often the title was taken off the Seerr watchlist.</summary>
        public int Deletes { get; private set; }
        public Mock<IUserManager> Accounts => users;
        public bool[] Liked => data.Select(d => d.Likes == true).ToArray();
        public int Remembered => plugin.Core.Manager.GetProcessedWatchlistItems(user.Id).Items.Count;

        /// <summary>The copies in library order, as (the user may see it, it is on their watchlist).</summary>
        public Lab(params (bool Visible, bool Liked)[] copies)
        {
            var config = plugin.Plugin.Configuration;
            config.JellyseerrEnabled = config.SyncJellyseerrWatchlist = config.PreventWatchlistReAddition = true;
            config.AddRequestedMediaToWatchlist = false;
            config.JellyseerrUrls = "http://seerr.test";
            config.JellyseerrApiKey = "test";
            movies = copies.Select(_ => new Movie { Id = Guid.NewGuid(), Name = "Film", ProviderIds = new() { ["Tmdb"] = "603" } }).ToArray();
            data = copies.Select(c => new UserItemData { Key = "film", Likes = c.Liked }).ToArray();
            library.Holds(movies);
            for (var i = 0; i < copies.Length; i++)
            {
                var (movie, own) = (movies[i], data[i]);
                // Jellyfin's user overload: null for an item outside the user's libraries or parental limit.
                if (copies[i].Visible) Share(i);
                userData.Setup(d => d.GetUserData(user, movie)).Returns(own);
            }
            userData.AnswersBatches();

            var u = Expression.Parameter(typeof(IUserManager), "u");
            users.Setup(Expression.Lambda<Func<IUserManager, IEnumerable<User>>>(Expression.Call(u, typeof(IUserManager).GetMethod("GetUsers", Type.EmptyTypes)!), u)).Returns([user]);
            users.Setup(m => m.GetUserById(user.Id)).Returns(user);
            seerr = new IntegrationTransport((request, _) =>
            {
                if (request.Method == HttpMethod.Delete)
                {
                    Deletes++;
                    return Task.FromResult(new HttpResponseMessage(System.Net.HttpStatusCode.NoContent));
                }
                var owner = user.Id.ToString("N");
                return Task.FromResult(IntegrationTransport.Response(request.RequestUri!.AbsolutePath switch
                {
                    "/api/v1/user" => JsonSerializer.Serialize(new { results = new[] { new { id = 27, jellyfinUserId = owner } } }),
                    "/api/v1/request" => JsonSerializer.Serialize(new { results = new[] { new { type = "movie", media = new { tmdbId = 603 }, requestedBy = new { jellyfinUserId = owner } } } }),
                    _ => "{\"page\":1,\"totalPages\":1,\"totalResults\":1,\"results\":[{\"tmdbId\":603,\"mediaType\":\"movie\"}]}"
                }));
            });
            task = new JellyseerrWatchlistSyncTask(library.Object, users.Object, userData.Object, new UserTable(), seerr, plugin.Core.Manager, plugin.Core.Logger);
            removals = new WatchlistRemovalSyncTask(library.Object, users.Object, userData.Object, new UserTable(user).Likes([user], movies.Select(movie => movie.Id)), seerr, plugin.Core.Manager, plugin.Core.Logger);
        }

        /// <summary>The user may see this copy from now on.</summary>
        public void Share(int copy) => library.Setup(l => l.GetItemById<BaseItem>(movies[copy].Id, user)).Returns(movies[copy]);

        /// <summary>The user takes a copy off their watchlist in Jellyfin.</summary>
        public void TakeOff(int copy) => data[copy].Likes = null;

        public Task SyncRemovals() => removals.ExecuteAsync(null!, default);

        /// <summary>The library reports copies as added, and the monitor deals with each before the next.</summary>
        public async Task Added(params int[] copies)
        {
            plugin.Plugin.Configuration.AddRequestedMediaToWatchlist = true;
            foreach (var copy in copies)
            {
                using var monitor = new WatchlistMonitor(library.Object, users.Object, userData.Object, new UserTable(), seerr, plugin.Core.Manager, plugin.Core.Logger);
                await (Task)typeof(WatchlistMonitor).GetMethod("ProcessItemForWatchlist", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!
                    .Invoke(monitor, [new ItemChangeEventArgs { Item = movies[copy] }, "ItemAdded"])!;
            }
        }

        public async Task<int> Sync() => (await task.RunAsync(null, default))!.ItemsAdded;

        public void Dispose()
        {
            seerr.Dispose();
            plugin.Dispose();
        }
    }

    [Fact]
    public async Task TheCopyTheUserMaySeeIsTheOnePutOnTheirWatchlist()
    {
        using var lab = new Lab((Visible: false, Liked: false), (Visible: true, Liked: false));
        Assert.Equal(1, await lab.Sync());
        Assert.Equal([false, true], lab.Liked);
        Assert.Equal(1, lab.Remembered);
    }

    // For each requested title a scan adds: with some hundred accounts Jellyfin needs seconds to read them all.
    [Fact]
    public async Task ARequestedTitleThatArrivesLoadsOnlyThoseWhoAskedForIt()
    {
        using var lab = new Lab((Visible: true, Liked: false));
        await lab.Added(0);
        Assert.Equal([true], lab.Liked);
        lab.Accounts.Verify(m => m.GetUsers(), Times.Never);
        lab.Accounts.Verify(m => m.GetUserById(It.IsAny<Guid>()), Times.Once);
    }

    [Fact]
    public async Task ATitleAlreadyOnTheWatchlistAsAnotherCopyIsNotAddedTwice()
    {
        using var lab = new Lab((Visible: true, Liked: false), (Visible: true, Liked: true));
        Assert.Equal(0, await lab.Sync());
        Assert.Equal([false, true], lab.Liked);
        Assert.Equal(1, lab.Remembered);
    }

    [Fact]
    public async Task ATitleTheUserCannotSeeYetIsNotRememberedAsDone()
    {
        using var lab = new Lab((Visible: false, Liked: false));
        await lab.Sync();
        Assert.Equal(0, lab.Remembered);
    }

    // The nightly removal task writes down what is on both lists. A like on a copy the user cannot see is no sign that
    // they took the title off, so the copy they are given later still goes on their watchlist.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ACopySharedLaterGoesOnTheWatchlist(bool removalTaskRanBefore)
    {
        using var lab = new Lab((Visible: false, Liked: false), (Visible: false, Liked: false));
        await lab.Sync();
        Assert.Equal([true, false], lab.Liked);
        if (removalTaskRanBefore) await lab.SyncRemovals();

        lab.Share(1);
        Assert.Equal(1, await lab.Sync());
        Assert.Equal([false, true], lab.Liked);
        Assert.Equal(1, lab.Remembered);
        Assert.Equal(0, lab.Deletes);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task TakingTheVisibleCopyOffTheWatchlistReachesSeerr(bool bothWereLiked)
    {
        using var lab = new Lab((Visible: false, Liked: bothWereLiked), (Visible: false, Liked: bothWereLiked));
        await lab.Sync();
        lab.Share(1);
        await lab.Sync();
        await lab.SyncRemovals();
        Assert.Equal(0, lab.Deletes);

        lab.TakeOff(1);
        await lab.SyncRemovals();
        Assert.Equal(1, lab.Deletes);
        await lab.Sync();
        Assert.Equal([false, false], lab.Liked);
    }

    [Fact]
    public async Task ANewCopyTheRequesterCannotSeeIsLeftAlone()
    {
        using var lab = new Lab((Visible: false, Liked: false), (Visible: true, Liked: false));
        await lab.Added(0);
        Assert.Equal([false, false], lab.Liked);
        Assert.Equal(0, lab.Remembered);

        await lab.Added(1);
        Assert.Equal([false, true], lab.Liked);
        Assert.Equal(1, lab.Remembered);
    }
}
