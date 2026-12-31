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
        localization.Setup(l => l.GetCultures()).Returns([new("French", "French", "fr", ["fre", "fra"])]);
        using var cache = new TagCacheService(library.Manager.Object, f.Core.Paths.Object, localization.Object, f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        var u = Expression.Parameter(typeof(IUserManager), "u");
        var users = new Mock<IUserManager>();
        users.Setup(Expression.Lambda<Func<IUserManager, IEnumerable<User>>>(Expression.Call(u, typeof(IUserManager).GetMethod("GetUsers", Type.EmptyTypes)!), u))
            .Returns(viewer == null ? [] : [viewer]);
        if (viewer != null) users.Setup(m => m.GetUserById(viewer.Id)).Returns(viewer);
        var likes = viewer == null ? new UserTable() : new UserTable(viewer).Likes([viewer], library.Ids);
        using var monitor = new WatchlistMonitor(library.Manager.Object, users.Object, library.WatchStates.Object, new UserTable(), transport, f.Core.Manager, f.Core.Logger);
        Task Added(Guid film) => (Task)typeof(WatchlistMonitor).GetMethod("ProcessItemForWatchlist", BindingFlags.Instance | BindingFlags.NonPublic)!
            .Invoke(monitor, [new ItemChangeEventArgs { Item = library.WithoutStates(film) }, "ItemAdded"])!;
        IScheduledTask? run = task switch
        {
            "a requested film is back" => null,
            "watchlist from Seerr" => new JellyseerrWatchlistSyncTask(library.Manager.Object, users.Object, library.WatchStates.Object, new UserTable(), transport, f.Core.Manager, f.Core.Logger),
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
        var film = library.Add("1", tags: ["Mine", "Arr: old", "Audio: French"]);
        // While the task goes through the library, an admin edits the film in Jellyfin and gives it a new picture.
        library.Meanwhile = () =>
        {
            library[film].Name = "Renamed meanwhile";
            library[film].Tags = ["Mine", "Added meanwhile", "Arr: old", "Audio: French"];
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
        if (task == "audio tags") Assert.DoesNotContain("Audio: French", saved.Tags);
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
        var (library, viewer, film) = OnTheWatchlist(task, f);
        library.Manager.Object.GetItemById(film);
        library.Watch(film);

        await Run(task, library, f, viewer);

        var state = Assert.Single(library[film].UserData!);
        Assert.Equal((true, 1), (state.Played, state.PlayCount));
        Assert.Equal(task == "watchlist removals" ? null : 10, state.Rating);
    }

    // Jellyfin writes the whole state at each save, and a save can wait a minute for the database. A film that ends in that minute is
    // saved before the one that waits, which then writes "watched" away, or after it, without the place on the watchlist.
    [Theory]
    [InlineData("watchlist removals", true)][InlineData("watchlist from Seerr", true)][InlineData("a requested film is back", true)]
    [InlineData("watchlist removals", false)][InlineData("watchlist from Seerr", false)][InlineData("a requested film is back", false)]
    public async Task AFilmThatEndsWhileItsPlaceOnTheWatchlistIsSavedIsWatchedAndBothAreKept(string task, bool endsFirst)
    {
        using var f = new ApiPluginFixture();
        var (library, viewer, film) = OnTheWatchlist(task, f);
        var end = library.Ending(film);
        if (endsFirst) library.WhileASaveWaits = _ => end();
        else library.RightAfterASave = end;

        await Run(task, library, f, viewer);

        var (state, kept) = (Assert.Single(library[film].UserData!), library.Kept(film));
        Assert.Equal((true, 1, StoredLibrary.Seen), (state.Played, state.PlayCount, state.LastPlayedDate));
        Assert.Equal(task == "watchlist removals" ? null : 10, state.Rating);
        Assert.Equal((state.Rating, state.Played, state.PlayCount), (kept.Rating, kept.Played, kept.PlayCount));
    }

    // The mark on a film's page and the place on the watchlist are one field. What the viewer chooses while JE saves is the later word.
    [Theory]
    [InlineData("watchlist removals", true, 8)][InlineData("watchlist from Seerr", true, 4)][InlineData("a requested film is back", true, 4)]
    [InlineData("watchlist removals", false, 10)][InlineData("watchlist from Seerr", false, null)][InlineData("a requested film is back", false, null)]
    public async Task WhatTheViewerChoosesWhileTheWatchlistIsSavedStays(string task, bool isFirst, int? chosen)
    {
        using var f = new ApiPluginFixture();
        var (library, viewer, film) = OnTheWatchlist(task, f);
        if (isFirst) library.WhileASaveWaits = _ => library.Rate(film, chosen);
        else library.RightAfterASave = () => library.Rate(film, chosen);

        await Run(task, library, f, viewer);

        Assert.Equal(chosen, library[film].UserData!.SingleOrDefault()?.Rating);
        Assert.Equal(chosen, library.Kept(film).Rating);
        Assert.DoesNotContain(task == "watchlist removals" ? "Removed from Jellyfin watchlist" : "✓ Added", File.ReadAllText(f.Core.Logger.CurrentLogFilePath));
    }

    // The stars of a review are the viewer's word, what JE does to the watchlist by itself is not. Each has read the film's state from
    // before, and still listens when the other one is saved: the two must not take each other's mark for the viewer's choice.
    [Theory]
    [InlineData("watchlist removals", true)][InlineData("watchlist from Seerr", true)][InlineData("a requested film is back", true)]
    [InlineData("watchlist removals", false)][InlineData("watchlist from Seerr", false)][InlineData("a requested film is back", false)]
    public async Task TheStarsOfAReviewStayWhenTheWatchlistIsSavedInTheSameMoment(string task, bool starsFirst)
    {
        using var f = new ApiPluginFixture();
        var (library, viewer, film) = OnTheWatchlist(task, f);
        var reviews = Features.DetailsProviders.ReviewRatingMirrorTests.ReviewsOf(viewer, f, library);
        Func<Task> stars = () => reviews.UpsertReview("movie", "1", new() { Content = "Seen", Rating = 1.5 });
        Func<Task> watchlist = () => Run(task, library, f, viewer);
        var (waits, overtakes) = starsFirst ? (watchlist, stars) : (stars, watchlist);
        double? mark = starsFirst ? 3 : task == "watchlist removals" ? null : 10;
        double? Stored() => library[film].UserData!.SingleOrDefault()?.Rating;
        Task<bool>? overtaking = null;
        Thread? thread = null;
        using var bothSaved = new ManualResetEventSlim();
        library.WhileASaveWaits = _ =>
        {
            library.RightAfterASave = () =>
            {
                if (Stored() != mark) return; // it takes its turn after the one that waits
                library.RightAfterASave = () => { bothSaved.Set(); thread!.Join(Until.Hang); };
                bothSaved.Wait(Until.Hang);
            };
            overtaking = Until.OnThread(() => { overtakes().GetAwaiter().GetResult(); return true; }, out thread);
            Until.BlockedOrEnded(thread);
        };

        await waits();
        await overtaking!.WaitAsync(Until.Hang);

        Assert.Equal((3, 3), (Stored(), library.Kept(film).Rating));
    }

    [Fact]
    public async Task AVersionThatIsWatchedWhileAnotherLeavesTheWatchlistStaysWatched()
    {
        using var f = new ApiPluginFixture();
        var (library, viewer, film) = OnTheWatchlist("watchlist removals", f);
        Guid[] versions = [film, library.Add("1", liked: true)];
        library.WhileASaveWaits = saved => library.Watch(versions.Single(version => version != saved));

        await Run("watchlist removals", library, f, viewer);

        Assert.All(versions, version => Assert.NotEqual(true, library.Kept(version).Likes));
        Assert.Single(versions, version => library[version].UserData!.SingleOrDefault()?.Played == true);
    }

    /// <summary>A film that the task will put on the viewer's watchlist, or take off it.</summary>
    private static (StoredLibrary Library, User Viewer, Guid Film) OnTheWatchlist(string task, ApiPluginFixture f)
    {
        var viewer = new User("alice", "default", "default") { Id = Guid.NewGuid() };
        var library = new StoredLibrary(viewer);
        var film = library.Add("1", liked: task == "watchlist removals");
        if (task == "watchlist removals") f.Core.Manager.SaveWatchlistSyncState(viewer.Id, new WatchlistSyncState { Synced = ["movie:1"] });
        return (library, viewer, film);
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
