using System.Reflection;
using System.Text.Json.Nodes;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Activity.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Admin.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services;
using Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks;
using Jellyfin.Plugin.JellyfinEnhanced.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using MediaBrowser.Model.Tasks;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;

namespace JE.Tests.Features.Platform;

/// <summary>
/// Running "Jellyfin Enhanced Startup" by hand must not reload the saved tag index over a live
/// cache and discard unsaved tag changes or wait behind a build running on a live cache, while
/// still loading before the first load, after a failed load, or after a running build fails with
/// no cache published yet, and staying released when idle or disabled.
/// </summary>
[Collection("Plugin singleton")]
public class StartupServiceTests
{
    private sealed class Movie : MediaBrowser.Controller.Entities.Movies.Movie
    {
        public List<MediaSourceInfo> Sources { get; set; } = [];
        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution) => Sources;
    }

    private static List<MediaSourceInfo> Tracks(int height, params string[] audio) =>
    [
        new()
        {
            MediaStreams =
            [
                new() { Type = MediaStreamType.Video, Height = height },
                .. audio.Select(language => new MediaStream { Type = MediaStreamType.Audio, Language = language }),
            ],
        },
    ];

    private sealed class Server : IDisposable
    {
        public readonly ApiPluginFixture Fixture = new();
        public readonly List<BaseItem> Items = [];
        public readonly Mock<ILibraryManager> Library = new();
        public readonly Mock<ITaskManager> Tasks = new();
        public readonly VirtualClock Clock = new(DateTimeOffset.UtcNow);
        public readonly Movie Film = new()
        {
            Id = Guid.NewGuid(),
            Name = "Film",
            Genres = ["Drama"],
            CommunityRating = 5.0f,
            Sources = Tracks(1080, "eng"),
            DateLastSaved = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc),
        };
        public readonly TagCacheService Cache;
        public readonly StartupService Startup;
        public Action<InternalItemsQuery>? BeforeIdQuery;
        public int QueuedBuilds;

        private readonly ILibraryManager? _previousLibrary = BaseItem.LibraryManager;
        private readonly Microsoft.Extensions.Logging.ILogger<BaseItem>? _previousLogger = BaseItem.Logger;
        private readonly List<IDisposable> _owned = [];

        public Server(bool seedSnapshot = true)
        {
            Config.TagCacheServerMode = true;
            Config.QualityTagsEnabled = true;
            Config.AnalyticsEnabled = false;
            Items.Add(Film);

            IEnumerable<BaseItem> Select(InternalItemsQuery q)
            {
                if (q.IsPlayed == true) return Array.Empty<BaseItem>();
                IEnumerable<BaseItem> selected = Items;
                if (q.ItemIds?.Length > 0) selected = selected.Where(i => q.ItemIds.Contains(i.Id));
                else if (q.IncludeItemTypes?.Length > 0) selected = selected.Where(i => q.IncludeItemTypes.Contains(i.GetBaseItemKind()));
                return selected.Skip(q.StartIndex ?? 0).Take(q.Limit ?? int.MaxValue).ToArray();
            }

            Library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
            {
                BeforeIdQuery?.Invoke(q);
                return Select(q).Select(i => i.Id).ToArray();
            });
            Library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).ToArray());
            Library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => Items.SingleOrDefault(i => i.Id == id));
            Library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) => Items.SingleOrDefault(i => i.Id == id));

            BaseItem.LibraryManager = Library.Object;
            BaseItem.Logger = NullLogger<BaseItem>.Instance;

            if (seedSnapshot)
            {
                using var seed = NewCache();
                seed.BuildFullCache(null, CancellationToken.None);
            }

            Cache = NewCache();
            var tagMonitor = Own(new TagCacheMonitor(Library.Object, Cache, Fixture.Core.Logger));
            var seasonMonitor = Own(new AutoSeasonRequestMonitor(Mock.Of<ISessionManager>(), null!, Fixture.Core.Logger));
            var movieMonitor = Own(new AutoMovieRequestMonitor(Mock.Of<ISessionManager>(), null!, Fixture.Core.Logger));
            var watchlistMonitor = Own(new WatchlistMonitor(Library.Object, null!, Mock.Of<IUserDataManager>(), null!, null!, Fixture.Core.Manager, Fixture.Core.Logger));
            var seerrTrigger = Own(new SeerrScanTriggerService(Library.Object, Mock.Of<IHttpClientFactory>(), Fixture.Core.Logger));
            var activityMonitor = Own(new ActivityFavoriteMonitor(Mock.Of<IUserDataManager>(), null!, Fixture.Core.Logger));
            var whatsNew = new WhatsNewService(Fixture.Core.Paths.Object, Fixture.Core.Logger);

            Tasks.SetupGet(t => t.ScheduledTasks).Returns(Array.Empty<IScheduledTaskWorker>());
            Tasks.Setup(t => t.QueueScheduledTask<BuildTagCacheTask>()).Callback(() => Interlocked.Increment(ref QueuedBuilds));

            var host = new Mock<IServerApplicationHost>();
            host.SetupGet(h => h.ApplicationVersion).Returns(new Version("12.0.0"));
            host.SetupGet(h => h.ApplicationVersionString).Returns("12.0.0");
            var analytics = new AnalyticsReportingService(Mock.Of<IHttpClientFactory>(), Fixture.Core.Paths.Object, host.Object, null!, Fixture.Core.Manager, Fixture.Core.Logger);

            Startup = new StartupService(
                Fixture.Core.Logger,
                Fixture.Core.Paths.Object,
                seasonMonitor,
                movieMonitor,
                watchlistMonitor,
                Cache,
                tagMonitor,
                seerrTrigger,
                activityMonitor,
                whatsNew,
                Tasks.Object,
                analytics,
                new HostCompatibilityService(host.Object),
                Fixture.Core.Manager);
        }

        public PluginConfiguration Config => Fixture.Plugin.Configuration;

        public string SnapshotPath => Path.Combine(Fixture.Core.ConfigRoot, "tag-cache.json");

        public TagCacheService NewCache() => Own(new TagCacheService(
            Library.Object,
            Fixture.Core.Paths.Object,
            Mock.Of<ILocalizationManager>(),
            Fixture.Core.Logger,
            new MatroskaLanguageCache(Fixture.Core.Paths.Object, Fixture.Core.Logger))
        { IdleClock = Clock });

        public Task RunStartupAsync() => Startup.ExecuteAsync(new Progress<double>(), CancellationToken.None);

        private T Own<T>(T disposable) where T : IDisposable
        {
            _owned.Add(disposable);
            return disposable;
        }

        public void Dispose()
        {
            foreach (var item in _owned) item.Dispose();
            BaseItem.LibraryManager = _previousLibrary!;
            BaseItem.Logger = _previousLogger!;
            Fixture.Dispose();
        }
    }

    private static void FlushPending(TagCacheService cache) =>
        typeof(TagCacheService).GetMethod("FlushPending", BindingFlags.Instance | BindingFlags.NonPublic)!.Invoke(cache, null);

    private static SemaphoreSlim RebuildLock(TagCacheService cache) =>
        (SemaphoreSlim)typeof(TagCacheService).GetField("_rebuildLock", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(cache)!;

    private static bool HasWaiter(SemaphoreSlim semaphore) =>
        (int)typeof(SemaphoreSlim).GetField("m_waitCount", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(semaphore)! > 0;

    private static Task TransitionsDone(TagCacheService cache) =>
        (Task)typeof(TagCacheService).GetField("_transitionQueue", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(cache)!;

    [Fact]
    public async Task ManualRunKeepsUnsavedTagChangesInLiveCache()
    {
        using var server = new Server();
        await server.RunStartupAsync();
        Assert.Equal(0, server.QueuedBuilds);
        Assert.True(server.Cache.TryGetEntry(server.Film.Id, out var loaded));
        Assert.Equal(["Drama"], loaded.Genres);
        Assert.Equal(["eng"], loaded.AudioLanguages);
        Assert.Equal(5.0f, loaded.CommunityRating);

        // Title changes arrive through Jellyfin's library event and apply in memory before the debounced save runs.
        server.Film.Genres = ["Sci-Fi"];
        server.Film.CommunityRating = 8.7f;
        server.Film.Sources = Tracks(2160, "jpn");
        server.Library.Raise(l => l.ItemUpdated += null, server.Library.Object, new ItemChangeEventArgs { Item = server.Film });
        FlushPending(server.Cache);

        Assert.True(server.Cache.TryGetEntry(server.Film.Id, out var updated));
        Assert.Equal(["Sci-Fi"], updated.Genres);
        Assert.Equal(["jpn"], updated.AudioLanguages);
        Assert.Equal(8.7f, updated.CommunityRating);

        // Running the startup task by hand must keep the live cache and its unsaved changes.
        await server.RunStartupAsync();
        Assert.Equal(0, server.QueuedBuilds);
        Assert.True(server.Cache.TryGetEntry(server.Film.Id, out var after));
        Assert.Equal(["Sci-Fi"], after.Genres);
        Assert.Equal(["jpn"], after.AudioLanguages);
        Assert.Equal(8.7f, after.CommunityRating);
        Assert.Equal(2160, after.StreamData!.Streams![0].Height);

        // The unsaved key tracking also stayed intact, so the next save persists the new tags.
        server.Cache.SaveToDisk();
        var restarted = server.NewCache();
        restarted.LoadFromDisk();
        Assert.True(restarted.TryGetEntry(server.Film.Id, out var persisted));
        Assert.Equal(["Sci-Fi"], persisted.Genres);
        Assert.Equal(["jpn"], persisted.AudioLanguages);
        Assert.Equal(8.7f, persisted.CommunityRating);
    }

    [Fact]
    public async Task ManualRunKeepsUnsavedChangesOnOlderSchemaCacheAndStillQueuesUpgradeBuild()
    {
        using var server = new Server();
        // As after an update that only adds to the entries, whether or not the last one was.
        server.Cache.OldestServable = TagCacheService.CurrentCacheSchemaVersion - 1;
        var olderSchema = TagCacheService.SnapshotSchemaVersion - 1;
        Assert.NotEqual(TagCacheService.SnapshotSchemaVersion, olderSchema);
        var json = JsonNode.Parse(File.ReadAllText(server.SnapshotPath))!.AsObject();
        json["SchemaVersion"] = olderSchema;
        File.WriteAllText(server.SnapshotPath, json.ToJsonString());

        await server.RunStartupAsync();
        Assert.True(server.Cache.NeedsFullBuild);
        Assert.Equal(1, server.QueuedBuilds);
        Assert.True(server.Cache.TryGetEntry(server.Film.Id, out var loaded));
        Assert.Equal(["Drama"], loaded.Genres);

        server.Film.Genres = ["Sci-Fi"];
        server.Film.Sources = Tracks(2160, "jpn");
        server.Library.Raise(l => l.ItemUpdated += null, server.Library.Object, new ItemChangeEventArgs { Item = server.Film });
        FlushPending(server.Cache);

        // Even though NeedsFullBuild is true for an older servable schema, a manual run must not reload disk over it.
        await server.RunStartupAsync();
        Assert.True(server.Cache.TryGetEntry(server.Film.Id, out var after));
        Assert.Equal(["Sci-Fi"], after.Genres);
        Assert.Equal(["jpn"], after.AudioLanguages);
        Assert.True(server.Cache.NeedsFullBuild);
        Assert.Equal(2, server.QueuedBuilds);
    }

    // A library scan that is cut short leaves every series it read with aired episodes its entry does not know. Thousands
    // of them kept the startup task running for minutes, under a name that says nothing about tags.
    [Theory]
    [InlineData(TagCacheService.DueContainersInLoad, 0)]
    [InlineData(TagCacheService.DueContainersInLoad + 1, 1)]
    public async Task ManyDueSeriesAreLeftToTheTagCacheTask(int due, int queued)
    {
        using var server = new Server();
        var shows = Enumerable.Range(0, due).Select(n => new MediaBrowser.Controller.Entities.TV.Series { Id = Guid.NewGuid(), Name = $"Show {n}" }).ToArray();
        server.Items.AddRange(shows);
        var json = JsonNode.Parse(File.ReadAllText(server.SnapshotPath))!.AsObject();
        json["SchemaVersion"] = TagCacheService.CurrentCacheSchemaVersion; // the layout without lists beside the entries
        foreach (var show in shows) json["Items"]![show.Id.ToString("N")] = new JsonObject { ["Type"] = "Series", ["NextEpisodePremiere"] = 1 };
        File.WriteAllText(server.SnapshotPath, json.ToJsonString());
        bool Due(MediaBrowser.Controller.Entities.TV.Series show) => server.Cache.TryGetEntry(show.Id, out var entry) && entry.NextEpisodePremiere != null;

        await server.RunStartupAsync();
        Assert.Equal(queued, server.QueuedBuilds);
        Assert.True(server.Cache.TryGetEntry(server.Film.Id, out _)); // the saved tags show meanwhile
        Assert.Equal(queued == 1 ? due : 0, shows.Count(Due));

        server.Cache.ReconcileCache(null, CancellationToken.None);
        Assert.DoesNotContain(shows, Due);
        await server.RunStartupAsync();
        Assert.Equal(queued, server.QueuedBuilds);
    }

    [Fact]
    public async Task ManualRunKeepsUnsavedDeletionOfLastItem()
    {
        using var server = new Server();
        await server.RunStartupAsync();
        Assert.Equal(1, server.Cache.Count);

        server.Items.Remove(server.Film);
        server.Library.Raise(l => l.ItemRemoved += null, server.Library.Object, new ItemChangeEventArgs { Item = server.Film });
        FlushPending(server.Cache);
        Assert.Equal(0, server.Cache.Count);

        await server.RunStartupAsync();
        Assert.Equal(0, server.Cache.Count);
        Assert.False(server.Cache.TryGetEntry(server.Film.Id, out _));
    }

    [Fact]
    public async Task ManualRunWhileFullBuildRunsOnLiveCacheDoesNotWaitOrOverwrite()
    {
        using var server = new Server();
        await server.RunStartupAsync();
        Assert.Equal(0, server.QueuedBuilds);

        // Unsaved live edit before the full build starts: a manual startup run during the build leaves it alone.
        server.Film.Genres = ["Mystery"];
        server.Library.Raise(l => l.ItemUpdated += null, server.Library.Object, new ItemChangeEventArgs { Item = server.Film });
        FlushPending(server.Cache);

        server.Film.Genres = ["Sci-Fi"];
        server.Film.Sources = Tracks(2160, "jpn");

        var buildInProgress = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var resumeBuild = new ManualResetEventSlim();
        server.BeforeIdQuery = _ =>
        {
            if (buildInProgress.TrySetResult()) resumeBuild.Wait(Until.Hang);
        };

        var build = Task.Run(() => server.Cache.BuildFullCache(null, CancellationToken.None));
        var finishedWhileBuilding = false;
        string[]? genresWhileBuilding = null;
        Task? run = null;
        try
        {
            await buildInProgress.Task.WaitAsync(Until.Hang);
            Assert.True(server.Cache.IsRebuilding);

            var rebuildLock = RebuildLock(server.Cache);
            run = server.RunStartupAsync();
            await Until.True(() => run.IsCompleted || HasWaiter(rebuildLock), "startup task finishes or blocks on rebuild lock");
            finishedWhileBuilding = run.IsCompleted;
            if (server.Cache.TryGetEntry(server.Film.Id, out var midBuild)) genresWhileBuilding = midBuild.Genres;
        }
        finally
        {
            resumeBuild.Set();
        }

        await build.WaitAsync(Until.Hang);
        if (run != null) await run.WaitAsync(Until.Hang);

        Assert.True(finishedWhileBuilding, "StartupService waited behind a build running on a live cache");
        Assert.Equal(["Mystery"], genresWhileBuilding);
        Assert.Equal(0, server.QueuedBuilds);
        Assert.True(server.Cache.TryGetEntry(server.Film.Id, out var built));
        Assert.Equal(["Sci-Fi"], built.Genres);
        Assert.Equal(["jpn"], built.AudioLanguages);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ManualRunWithNoCacheWhileFailingBuildRunsLoadsSnapshotOrQueuesBuild(bool snapshotOnDisk)
    {
        using var server = new Server(seedSnapshot: snapshotOnDisk);

        var buildInProgress = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var resumeBuild = new ManualResetEventSlim();
        server.BeforeIdQuery = _ =>
        {
            if (buildInProgress.TrySetResult())
            {
                resumeBuild.Wait(Until.Hang);
                throw new IOException("library unavailable");
            }
        };

        var build = Task.Run(() => server.Cache.BuildFullCache(null, CancellationToken.None));
        Task? run = null;
        try
        {
            await buildInProgress.Task.WaitAsync(Until.Hang);
            Assert.True(server.Cache.IsRebuilding);

            var rebuildLock = RebuildLock(server.Cache);
            run = server.RunStartupAsync();
            await Until.True(() => run.IsCompleted || HasWaiter(rebuildLock), "startup task finishes or waits for rebuild lock");
        }
        finally
        {
            resumeBuild.Set();
        }

        await Assert.ThrowsAsync<IOException>(() => build.WaitAsync(Until.Hang));
        if (run != null) await run.WaitAsync(Until.Hang);

        if (snapshotOnDisk)
        {
            Assert.Equal(1, server.Cache.Count);
            Assert.False(server.Cache.NeedsFullBuild);
            Assert.Equal(0, server.QueuedBuilds);
            Assert.True(server.Cache.TryGetEntry(server.Film.Id, out var loaded));
            Assert.Equal(["Drama"], loaded.Genres);
        }
        else
        {
            Assert.Equal(0, server.Cache.Count);
            Assert.True(server.Cache.NeedsFullBuild);
            Assert.Equal(1, server.QueuedBuilds);
        }
    }

    [Fact]
    public async Task ManualRunAfterFailedLoadLoadsRepairedSnapshot()
    {
        using var server = new Server();
        var validSnapshot = File.ReadAllBytes(server.SnapshotPath);
        File.WriteAllText(server.SnapshotPath, "{");

        await server.RunStartupAsync();
        Assert.Equal(0, server.Cache.Count);
        Assert.True(server.Cache.NeedsFullBuild);
        Assert.Equal(1, server.QueuedBuilds);

        File.WriteAllBytes(server.SnapshotPath, validSnapshot);
        await server.RunStartupAsync();
        Assert.Equal(1, server.Cache.Count);
        Assert.False(server.Cache.NeedsFullBuild);
        Assert.Equal(1, server.QueuedBuilds);
        Assert.True(server.Cache.TryGetEntry(server.Film.Id, out var loaded));
        Assert.Equal(["Drama"], loaded.Genres);
    }

    [Fact]
    public async Task ManualRunRespectsCacheReleasedToSaveMemory()
    {
        // Released because nothing reads poster tags (idle): stays idle and unloaded.
        using (var server = new Server())
        {
            await server.RunStartupAsync();
            Assert.Equal(1, server.Cache.Count);
            server.Config.QualityTagsEnabled = false;
            server.Cache.OnAdminSettingsChanged();
            server.Clock.Advance(server.Cache.IdleGrace);
            await TransitionsDone(server.Cache);
            Assert.True(server.Cache.IsIdle);
            Assert.Equal(0, server.Cache.Count);

            await server.RunStartupAsync();
            Assert.True(server.Cache.IsIdle);
            Assert.Equal(0, server.Cache.Count);
            Assert.Equal(0, server.QueuedBuilds);
        }

        // Released because Server-Side Tag Cache was switched off: stays unloaded while off, loads again once back on.
        using (var server = new Server())
        {
            await server.RunStartupAsync();
            Assert.Equal(1, server.Cache.Count);
            server.Config.TagCacheServerMode = false;
            server.Cache.OnServerModeDisabled();
            Assert.Equal(0, server.Cache.Count);

            await server.RunStartupAsync();
            Assert.Equal(0, server.Cache.Count);
            Assert.Equal(0, server.QueuedBuilds);

            server.Config.TagCacheServerMode = true;
            await server.RunStartupAsync();
            Assert.Equal(1, server.Cache.Count);
            Assert.Equal(0, server.QueuedBuilds);
        }
    }
}
