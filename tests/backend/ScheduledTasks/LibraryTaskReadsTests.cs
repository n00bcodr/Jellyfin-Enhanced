using System.Linq.Expressions;
using System.Reflection;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services;
using Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Mdblist;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Tasks;
using Moq;

namespace JE.Tests;

/// <summary>
/// The scheduled tasks that go through every film: what they read, and what is left of a film they saved. The library
/// answers as Jellyfin does (<see cref="StoredLibrary"/>), so a film saved from a light read would lose its images.
/// </summary>
[Collection("Plugin singleton")]
public class LibraryTaskReadsTests
{
    private const string Users = "/api/v1/user", Watchlist = "/api/v1/user/27/watchlist", Requests = "/api/v1/request";

    private static async Task Run(string task, StoredLibrary library, ApiPluginFixture f, User? viewer = null, List<string>? posts = null)
    {
        var config = f.Plugin.Configuration;
        config.ArrTagsSyncEnabled = config.ArrTagsClearOldTags = config.AudioLanguageTagSyncEnabled = true;
        config.MdblistRatingsEnabled = config.MdblistRatingsAutoSyncEnabled = config.MdblistRatingsOverwriteExisting = true;
        config.JellyseerrEnabled = config.SyncJellyfinWatchlistToSeerr = config.SyncJellyseerrWatchlist = config.AddRequestedMediaToWatchlist = true;
        config.ArrTagsPrefix = "Arr: ";
        config.AudioLanguageTagPrefix = "Audio: ";
        config.WatchlistRemovalSync = "both";
        config.JellyseerrUrls = "http://seerr.test";
        config.JellyseerrApiKey = "test";
        config.RadarrInstances = "[{\"Name\":\"Films\",\"Url\":\"http://radarr.test\",\"ApiKey\":\"test\",\"Enabled\":true}]";
        using var transport = new IntegrationTransport(async (request, ct) =>
        {
            if (request.Method == HttpMethod.Post) posts?.Add(await request.Content!.ReadAsStringAsync(ct));
            return IntegrationTransport.Response(request.RequestUri!.AbsolutePath switch
            {
                "/api/v3/tag" => "[{\"id\":1,\"label\":\"alice\"}]",
                "/api/v3/movie" => "[{\"tmdbId\":1,\"tags\":[1]}]",
                Requests when viewer != null => JsonSerializer.Serialize(new { results = new[] { new { type = "movie", media = new { tmdbId = 1 }, requestedBy = new { jellyfinUserId = viewer.Id.ToString("N") } } } }),
                "/api/v1/watchlist" when request.Method == HttpMethod.Post => "{\"id\":1,\"tmdbId\":1}",
                Watchlist when task == "watchlist from Seerr" => "{\"page\":1,\"totalPages\":1,\"totalResults\":1,\"results\":[{\"tmdbId\":1,\"mediaType\":\"movie\"}]}",
                Users => JsonSerializer.Serialize(new { results = new[] { new { id = 27, jellyfinUserId = viewer?.Id.ToString("N") } } }),
                _ => "{\"page\":1,\"totalPages\":1,\"totalResults\":0,\"results\":[]}",
            });
        });
        using var ratings = new MdblistService(transport, f.Core.Paths.Object, f.Core.Logger);
        ratings.MergeMediaBatchIntoCache("movie", ["1"], new Dictionary<string, MdblistCacheEntry>
        {
            ["1"] = new() { Found = true, Confirmed = true, FetchedAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), Ratings = [new() { Source = "tmdb", Score = 82 }] },
        });
        var localization = new Mock<MediaBrowser.Model.Globalization.ILocalizationManager>();
        using var cache = new TagCacheService(library.Manager.Object, f.Core.Paths.Object, localization.Object, f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        var u = Expression.Parameter(typeof(IUserManager), "u");
        var users = new Mock<IUserManager>();
        users.Setup(Expression.Lambda<Func<IUserManager, IEnumerable<User>>>(Expression.Call(u, typeof(IUserManager).GetMethod("GetUsers", Type.EmptyTypes)!), u))
            .Returns(viewer == null ? [] : [viewer]);
        if (viewer != null) users.Setup(m => m.GetUserById(viewer.Id)).Returns(viewer);
        var likes = viewer == null ? new UserTable() : new UserTable(viewer).Likes([viewer], library.Ids);
        using var monitor = new WatchlistMonitor(library.Manager.Object, users.Object, library.WatchStates.Object, transport, f.Core.Manager, f.Core.Logger);
        Task Added(Guid film) => (Task)typeof(WatchlistMonitor).GetMethod("ProcessItemForWatchlist", BindingFlags.Instance | BindingFlags.NonPublic)!
            .Invoke(monitor, [new ItemChangeEventArgs { Item = library.WithoutStates(film) }, "ItemAdded"])!;
        IScheduledTask? run = task switch
        {
            "a requested film is back" => null,
            "watchlist from Seerr" => new JellyseerrWatchlistSyncTask(library.Manager.Object, users.Object, library.WatchStates.Object, transport, f.Core.Manager, f.Core.Logger),
            "arr tags" => new ArrTagsSyncTask(library.Manager.Object, transport, f.Core.Logger),
            "audio tags" => new AudioLanguageTagsSyncTask(library.Manager.Object, localization.Object, cache, f.Core.Logger),
            "ratings" => new MdblistRatingsSyncTask(library.Manager.Object, ratings, f.Core.Logger),
            "watchlist to Seerr" => new JellyfinToSeerrWatchlistSyncTask(library.Manager.Object, users.Object, library.WatchStates.Object, likes, transport, f.Core.Manager, f.Core.Logger),
            "watchlist removals" => new WatchlistRemovalSyncTask(library.Manager.Object, users.Object, library.WatchStates.Object, likes, transport, f.Core.Manager, f.Core.Logger),
            _ => throw new ArgumentOutOfRangeException(nameof(task), task, null),
        };
        var previous = BaseItem.LibraryManager;
        BaseItem.LibraryManager = library.Manager.Object;
        try { await (run?.ExecuteAsync(new Progress<double>(), default) ?? Added(library.Ids.Single())); }
        finally { BaseItem.LibraryManager = previous; }
    }

    [Theory]
    [InlineData("arr tags")][InlineData("audio tags")][InlineData("ratings")]
    public async Task ASavedFilmKeepsEverythingItHadAndWhatSomebodyChangedDuringTheRun(string task)
    {
        using var f = new ApiPluginFixture();
        var viewer = new User("alice", "default", "default") { Id = Guid.NewGuid() };
        var library = new StoredLibrary(viewer);
        var film = library.Add("1", tags: ["Mine", "Arr: old", "Audio: Old"]);
        // While the task goes through the library, an admin edits the film in Jellyfin and gives it a new picture.
        library.Meanwhile = () =>
        {
            library[film].Name = "Renamed meanwhile";
            library[film].Tags = ["Mine", "Added meanwhile", "Arr: old", "Audio: Old"];
            library[film].ImageInfos = [.. library[film].ImageInfos, new ItemImageInfo { Path = "/logo.png", Type = ImageType.Logo }];
            library.Meanwhile = null;
        };

        await Run(task, library, f);

        Assert.Equal(1, library.Saves);
        var saved = library[film];
        Assert.Equal("Renamed meanwhile", saved.Name);
        Assert.Contains("Mine", saved.Tags);
        Assert.Contains("Added meanwhile", saved.Tags);
        Assert.Equal(["/poster.jpg", "/backdrop.jpg", "/logo.png"], saved.ImageInfos.Select(image => image.Path));
        Assert.Equal("tt1", saved.ProviderIds["Imdb"]);
        Assert.Equal([MetadataField.Name], saved.LockedFields);
        // And the task did its own work.
        if (task == "arr tags") Assert.Contains("Arr: alice", saved.Tags);
        if (task == "audio tags") Assert.DoesNotContain("Audio: Old", saved.Tags);
        if (task == "ratings") Assert.Equal(8.2f, saved.CommunityRating);
    }

    [Theory]
    [InlineData("arr tags")][InlineData("audio tags")][InlineData("ratings")][InlineData("watchlist to Seerr")][InlineData("watchlist removals")]
    public async Task ATaskReadsTheLibraryAPageAtATimeWithoutImagesOrWatchStates(string task)
    {
        using var f = new ApiPluginFixture();
        var viewer = new User("alice", "default", "default") { Id = Guid.NewGuid() };
        var library = new StoredLibrary(viewer);
        for (var i = 0; i < 1100; i++) library.Add((i + 100).ToString());

        await Run(task, library, f, viewer);

        Assert.NotEmpty(library.Reads);
        Assert.All(library.Reads, read =>
        {
            Assert.False(read.Query.DtoOptions.EnableImages);
            Assert.False(read.Query.DtoOptions.EnableUserData);
            Assert.InRange(read.Films, 0, 500);
        });
    }

    [Fact]
    public async Task ALikedFilmReachesSeerrsWatchlist()
    {
        using var f = new ApiPluginFixture();
        var viewer = new User("alice", "default", "default") { Id = Guid.NewGuid() };
        var library = new StoredLibrary(viewer);
        library.Add("1", liked: true);
        library.Add("2");
        List<string> posts = [];

        await Run("watchlist to Seerr", library, f, viewer, posts);

        Assert.Contains("\"tmdbId\":1", Assert.Single(posts));
    }

    [Fact]
    public async Task AFilmTakenOffSeerrsWatchlistLeavesJellyfinsAndKeepsTheOthers()
    {
        using var f = new ApiPluginFixture();
        var viewer = new User("alice", "default", "default") { Id = Guid.NewGuid() };
        var library = new StoredLibrary(viewer);
        var (removed, never) = (library.Add("1", liked: true), library.Add("2", liked: true));
        f.Core.Manager.SaveWatchlistSyncState(viewer.Id, new WatchlistSyncState { Synced = ["movie:1"] });

        await Run("watchlist removals", library, f, viewer);

        Assert.Empty(library[removed].UserData!);
        Assert.Single(library[never].UserData!);
    }

    // Jellyfin keeps a film that was looked up, with the state it had then, and saves a state whole.
    [Theory]
    [InlineData("watchlist removals")][InlineData("watchlist from Seerr")][InlineData("a requested film is back")]
    public async Task AFilmWatchedSinceItWasLookedUpStaysWatched(string task)
    {
        using var f = new ApiPluginFixture();
        var viewer = new User("alice", "default", "default") { Id = Guid.NewGuid() };
        var library = new StoredLibrary(viewer);
        var removal = task == "watchlist removals";
        var film = library.Add("1", liked: removal);
        library.Manager.Object.GetItemById(film);
        library.Watch(film);
        if (removal) f.Core.Manager.SaveWatchlistSyncState(viewer.Id, new WatchlistSyncState { Synced = ["movie:1"] });

        await Run(task, library, f, viewer);

        var state = Assert.Single(library[film].UserData!);
        Assert.Equal((true, 1), (state.Played, state.PlayCount));
        Assert.Equal(removal ? null : 10, state.Rating);
    }

    // Jellyfin leaves a film's other versions out of its lists, but a collection can hold one: the guard of a collection
    // covers what is asked for here.
    [Fact]
    public void AnotherVersionOfAFilmIsReadWhenItIsAskedForByItsId()
    {
        var library = new StoredLibrary();
        var (film, version) = (library.Add("1"), library.Add("1"));
        library[version].OwnerId = film;

        Assert.Equal([film], library.Manager.Object.GetItemIds(new InternalItemsQuery { Recursive = true }));
        Assert.Equal([version, film], library.Manager.Object.ReadInPages([version, film]).Select(read => read.Id));
    }
}
