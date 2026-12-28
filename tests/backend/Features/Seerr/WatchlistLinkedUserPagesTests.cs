using System.Linq.Expressions;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Tasks;
using Moq;

namespace JE.Tests.Features.Seerr;

/// <summary>How far each watchlist task reads Seerr's user list, 1000 users a page, to find who is linked to whom.</summary>
[Collection("Plugin singleton")]
public class WatchlistLinkedUserPagesTests
{
    [Theory]
    [InlineData("to Seerr", 1001, 2)]
    [InlineData("from Seerr", 1001, 2)]
    [InlineData("removal", 1001, 2)]
    // No total: only a page that is not full ends the list.
    [InlineData("to Seerr", null, 2)]
    [InlineData("from Seerr", null, 2)]
    [InlineData("removal", null, 2)]
    // The total says that a full page was the last one.
    [InlineData("to Seerr", 1000, 1)]
    [InlineData("from Seerr", 1000, 1)]
    [InlineData("removal", 1000, 1)]
    public async Task TheUserListIsReadToItsEnd(string which, int? total, int pages)
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        config.JellyseerrEnabled = config.SyncJellyfinWatchlistToSeerr = config.SyncJellyseerrWatchlist = true;
        config.WatchlistRemovalSync = "both";
        config.JellyseerrUrls = "http://seerr.test/";
        config.JellyseerrApiKey = "test";
        var user = new User("late", "default", "default") { Id = Guid.NewGuid() };
        var users = new Mock<IUserManager>();
        var u = Expression.Parameter(typeof(IUserManager), "u");
        users.Setup(Expression.Lambda<Func<IUserManager, IEnumerable<User>>>(Expression.Call(u, typeof(IUserManager).GetMethod("GetUsers", Type.EmptyTypes)!), u)).Returns([user]);
        var library = new Mock<ILibraryManager>();
        var film = new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "603" } };
        library.Holds([film]);
        var likes = new UserTable(user).Likes([user], film.Id);
        var data = new Mock<IUserDataManager>();
        data.Setup(d => d.GetUserData(It.IsAny<User>(), It.IsAny<BaseItem>())).Returns(new UserItemData { Key = "movie", Likes = true });
        data.AnswersBatches();
        var lists = new List<string>();
        var watchlists = new List<string>();
        using var transport = new IntegrationTransport((request, _) =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path != "/api/v1/user")
            {
                if (path.EndsWith("/watchlist") && path != "/api/v1/watchlist") watchlists.Add(path);
                return Task.FromResult(IntegrationTransport.Response(request.Method == HttpMethod.Post ? "{\"id\":1,\"tmdbId\":603}" : "{\"results\":[]}"));
            }
            lists.Add(request.RequestUri.Query);
            // The first page is full of others: linked ones, and local users without a Jellyfin account.
            var rows = !request.RequestUri.Query.Contains("skip=1000")
                ? Enumerable.Range(1, 1000).Select(id => (object)new { id, jellyfinUserId = id % 2 == 0 ? null : Guid.NewGuid().ToString() })
                : [new { id = 1027, jellyfinUserId = user.Id.ToString().ToUpperInvariant() }];
            return Task.FromResult(IntegrationTransport.Response(JsonSerializer.Serialize(total == null ? new { results = rows } : (object)new { pageInfo = new { results = total }, results = rows })));
        });
        IScheduledTask task = which switch
        {
            "to Seerr" => new JellyfinToSeerrWatchlistSyncTask(library.Object, users.Object, data.Object, likes, transport, f.Core.Manager, f.Core.Logger),
            "from Seerr" => new JellyseerrWatchlistSyncTask(library.Object, users.Object, data.Object, new UserTable(), transport, f.Core.Manager, f.Core.Logger),
            _ => new WatchlistRemovalSyncTask(library.Object, users.Object, data.Object, likes, transport, f.Core.Manager, f.Core.Logger),
        };

        await task.ExecuteAsync(new Progress<double>(), default);

        Assert.Equal(new[] { "?take=1000", "?take=1000&skip=1000" }.Take(pages), lists);
        Assert.Equal(pages == 2 ? ["/api/v1/user/1027/watchlist"] : [], watchlists);
    }
}
