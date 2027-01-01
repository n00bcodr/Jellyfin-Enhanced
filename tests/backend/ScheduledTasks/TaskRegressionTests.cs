using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Tasks;
using Moq;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services;

namespace JE.Tests;

[Collection("Plugin singleton")]
public class TaskRegressionTests
{
    private sealed class ProgressLog : IProgress<double>
    {
        public List<double> Values { get; } = new();
        public void Report(double value) => Values.Add(value);
    }

    [Fact]
    public async Task DisabledTasksCompleteWithoutTouchingDependencies()
    {
        using var f = new ApiPluginFixture();
        var c = f.Plugin.Configuration;
        c.ArrTagsSyncEnabled = false;
        c.AudioLanguageTagSyncEnabled = false;
        c.MdblistRatingsEnabled = false;
        c.JellyseerrEnabled = false;
        c.TagCacheServerMode = false;
        IScheduledTask[] tasks = [
            new ArrTagsSyncTask(null!, null!, f.Core.Logger),
            new AudioLanguageTagsSyncTask(null!, null!, null!, f.Core.Logger),
            new MdblistRatingsFetchTask(null!, null!, f.Core.Logger),
            new ContentWarningsFetchTask(null!, null!, f.Core.Logger),
            new MdblistRatingsSyncTask(null!, null!, f.Core.Logger),
            new JellyseerrUserImportTask(null!, null!, f.Core.Logger),
            new JellyfinToSeerrWatchlistSyncTask(null!, null!, null!, null!, null!, null!, f.Core.Logger),
            new JellyseerrWatchlistSyncTask(null!, null!, null!, null!, null!, null!, f.Core.Logger),
            new BuildTagCacheTask(null!, null!, f.Core.Logger, null!)
        ];
        Assert.Equal(tasks.Length, tasks.Select(t => t.Key).Distinct().Count());
        foreach (var task in tasks)
        {
            var progress = new ProgressLog();
            await task.ExecuteAsync(progress, CancellationToken.None);
            Assert.Equal(100, Assert.Single(progress.Values));
        }
    }

    [Fact]
    public void DestructiveOrOptInTasksHaveNoAutomaticTriggers()
    {
        using var f = new CoreFixture();
        IScheduledTask[] tasks = [new ArrTagsSyncTask(null!, null!, f.Logger),
            new AudioLanguageTagsSyncTask(null!, null!, null!, f.Logger),
            new MdblistRatingsFetchTask(null!, null!, f.Logger),
            new ContentWarningsFetchTask(null!, null!, f.Logger),
            new MdblistRatingsSyncTask(null!, null!, f.Logger),
            new SpoilerApplyExistingTitlesTask(null!)];
        foreach (var task in tasks) Assert.Empty(task.GetDefaultTriggers());
        Assert.Equal(TaskTriggerInfoType.StartupTrigger, Assert.Single(new ClearTranslationCacheTask(f.Logger).GetDefaultTriggers()).Type);
    }

    [Fact]
    public async Task TranslationRefreshSetsClientInvalidationSignal()
    {
        using var f = new ApiPluginFixture();
        var before = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var progress = new ProgressLog();
        await new ClearTranslationCacheTask(f.Core.Logger).ExecuteAsync(progress, default);
        Assert.InRange(f.Plugin.Configuration.ClearTranslationCacheTimestamp, before, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        Assert.Equal(100, Assert.Single(progress.Values));
    }

    [Theory]
    [InlineData(false)][InlineData(true)]
    public async Task WatchlistExportUsesLinkedIdentityAndDeduplicatesLibraryItems(bool alreadyPresent)
    {
        using var f = new ApiPluginFixture();
        var user = new User("alice", "default", "default") { Id = Guid.NewGuid() };
        var blocked = new User("blocked", "default", "default") { Id = Guid.NewGuid() };
        var config = f.Plugin.Configuration;
        config.JellyseerrEnabled = true;
        config.SyncJellyfinWatchlistToSeerr = true;
        config.JellyseerrUrls = "http://seerr.test";
        config.JellyseerrApiKey = "test-key";
        config.JellyseerrImportBlockedUsers = blocked.Id.ToString();
        var movies = new[] { "+123", " 123 ", "00123", "not-an-id", "0", "-1", "2147483648", "123", "123" }
            .Select((id, index) => (BaseItem)new Movie
            {
                Id = Guid.NewGuid(), Name = "Edition " + index,
                ProviderIds = new() { ["Tmdb"] = id }
            }).ToArray();
        var library = new Mock<ILibraryManager>();
        library.Holds(movies);
        var users = new Mock<IUserManager>();
        var parameter = System.Linq.Expressions.Expression.Parameter(typeof(IUserManager), "u");
        var method = typeof(IUserManager).GetMethod("GetUsers", Type.EmptyTypes);
        System.Linq.Expressions.Expression body = method != null
            ? System.Linq.Expressions.Expression.Call(parameter, method)
            : System.Linq.Expressions.Expression.Property(parameter, "Users");
        users.Setup(System.Linq.Expressions.Expression.Lambda<Func<IUserManager, IEnumerable<User>>>(body, parameter)).Returns(new[] { user, blocked });
        var data = new Mock<IUserDataManager>(MockBehavior.Strict);
        data.Setup(d => d.GetUserData(user, It.IsAny<BaseItem>())).Returns(new UserItemData { Key = "test", Likes = true });
        data.AnswersBatches();
        var posts = 0;
        using var transport = new IntegrationTransport(async (request, ct) =>
        {
            Assert.Equal("test-key", Assert.Single(request.Headers.GetValues("X-Api-Key")));
            if (request.RequestUri!.AbsolutePath == "/api/v1/user")
                return IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] { new { id = 27, jellyfinUserId = user.Id.ToString().ToUpperInvariant() }, new { id = 28, jellyfinUserId = blocked.Id.ToString() } } }));
            Assert.Equal("27", Assert.Single(request.Headers.GetValues("X-Api-User")));
            if (request.Method == HttpMethod.Get)
                return IntegrationTransport.Response(alreadyPresent ? "{\"results\":[{\"tmdbId\":123,\"mediaType\":\"movie\"}]}" : "{\"results\":[]}");
            posts++;
            Assert.Equal("/api/v1/watchlist", request.RequestUri.AbsolutePath);
            using var payload = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(ct));
            Assert.Equal(123, payload.RootElement.GetProperty("tmdbId").GetInt32());
            Assert.Equal("movie", payload.RootElement.GetProperty("mediaType").GetString());
            return IntegrationTransport.Response("{\"id\":1,\"tmdbId\":123,\"mediaType\":\"movie\"}", 201);
        });
        var progress = new ProgressLog();
        await new JellyfinToSeerrWatchlistSyncTask(library.Object, users.Object, data.Object, new UserTable(user, blocked).Likes([user, blocked], movies.Select(movie => movie.Id)), transport, f.Core.Manager, f.Core.Logger).ExecuteAsync(progress, default);
        Assert.Equal(alreadyPresent ? 0 : 1, posts);
        Assert.Equal(alreadyPresent ? 2 : 3, transport.Calls);
        Assert.Equal(100, progress.Values.Last());
        data.Verify(d => d.GetUserData(blocked, It.IsAny<BaseItem>()), Times.Never);
    }

    // Started with the option off, the monitor still listens (once), so switching the option on in the
    // admin page works without a restart; disposal unsubscribes.
    [Fact]
    public async Task WatchlistMonitorStartedWhileDisabledActsOnceTheOptionIsSwitchedOn()
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        config.AddRequestedMediaToWatchlist = false;
        config.JellyseerrEnabled = true;
        config.JellyseerrUrls = "http://127.0.0.1/seerr";
        config.JellyseerrApiKey = "test-key";
        var library = new Mock<ILibraryManager>();
        var asked = new TaskCompletionSource();
        using var transport = new IntegrationTransport((_, _) => { asked.TrySetResult(); return Task.FromResult(IntegrationTransport.Response("{\"results\":[]}")); });
        using (var monitor = new WatchlistMonitor(library.Object, Mock.Of<IUserManager>(), Mock.Of<IUserDataManager>(), null!, transport, f.Core.Manager, f.Core.Logger))
        {
            monitor.Initialize();
            monitor.Initialize();
            config.AddRequestedMediaToWatchlist = true;
            library.Raise(l => l.ItemAdded += null, library.Object, new ItemChangeEventArgs { Item = new Movie { Id = Guid.NewGuid(), Name = "Added", ProviderIds = new() { ["Tmdb"] = "123" } } });
            await asked.Task.WaitAsync(Until.Hang);
        }
        library.VerifyAdd(l => l.ItemAdded += It.IsAny<EventHandler<ItemChangeEventArgs>>(), Times.Once);
        library.VerifyAdd(l => l.ItemUpdated += It.IsAny<EventHandler<ItemChangeEventArgs>>(), Times.Once);
        library.VerifyRemove(l => l.ItemAdded -= It.IsAny<EventHandler<ItemChangeEventArgs>>(), Times.Once);
        library.VerifyRemove(l => l.ItemUpdated -= It.IsAny<EventHandler<ItemChangeEventArgs>>(), Times.Once);
    }

    // Auto season and auto movie requests started with their option off: switching it on reaches the
    // request service on the next playback event, switching it off again stops that, and a second
    // Initialize (a second start-up task run) does not subscribe twice.
    [Theory]
    [InlineData(false)][InlineData(true)]
    public void AutoRequestMonitorsStartedWhileDisabledFollowTheOption(bool movie)
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        config.JellyseerrEnabled = true;
        config.TMDB_API_KEY = "test-key";
        config.AutoSeasonRequestEnabled = false;
        config.AutoMovieRequestEnabled = false;
        config.AutoMovieRequestTriggerType = "OnStart";
        var sessions = new Mock<ISessionManager>();
        var users = new Mock<IUserManager>();
        IDisposable monitor;
        if (movie)
        {
            var m = new AutoMovieRequestMonitor(sessions.Object, new AutoMovieRequestService(null!, f.Core.Logger, users.Object, null!), f.Core.Logger);
            m.Initialize(); m.Initialize(); monitor = m;
        }
        else
        {
            var m = new AutoSeasonRequestMonitor(sessions.Object, new AutoSeasonRequestService(null!, f.Core.Logger, users.Object, null!, null!, null!), f.Core.Logger);
            m.Initialize(); m.Initialize(); monitor = m;
        }
        void Play(Guid userId)
        {
            BaseItem item = movie ? new Movie { Id = Guid.NewGuid(), RunTimeTicks = TimeSpan.FromMinutes(100).Ticks }
                : new MediaBrowser.Controller.Entities.TV.Episode { Id = Guid.NewGuid(), RunTimeTicks = TimeSpan.FromMinutes(40).Ticks };
            sessions.Raise(s => s.PlaybackProgress += null, new PlaybackProgressEventArgs
            {
                Item = item,
                PlaybackPositionTicks = TimeSpan.FromMinutes(1).Ticks,
                Session = new SessionInfo(sessions.Object, Microsoft.Extensions.Logging.Abstractions.NullLogger.Instance) { UserId = userId }
            });
        }
        void Switch(bool on) { if (movie) config.AutoMovieRequestEnabled = on; else config.AutoSeasonRequestEnabled = on; }
        using (monitor)
        {
            var whileOn = Guid.NewGuid();
            var whileOff = Guid.NewGuid();
            Switch(true);
            Play(whileOn);
            Switch(false);
            Play(whileOff);
            users.Verify(u => u.GetUserById(whileOn), Times.Once);
            users.Verify(u => u.GetUserById(whileOff), Times.Never);
        }
        sessions.VerifyAdd(s => s.PlaybackProgress += It.IsAny<EventHandler<PlaybackProgressEventArgs>>(), Times.Once);
        if (!movie) sessions.VerifyAdd(s => s.PlaybackStopped += It.IsAny<EventHandler<PlaybackStopEventArgs>>(), Times.Once);
    }
    [Fact]
    public void ReinitializingWatchlistMonitorDoesNotLeakEventSubscriptions()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.AddRequestedMediaToWatchlist = true;
        f.Plugin.Configuration.JellyseerrEnabled = true;
        var library = new Mock<ILibraryManager>();
        var states = new Mock<IUserDataManager>();
        using (var monitor = new WatchlistMonitor(library.Object, null!, states.Object, null!, null!, f.Core.Manager, f.Core.Logger))
        {
            monitor.Initialize();
            monitor.Initialize();
        }
        states.VerifyAdd(d => d.UserDataSaved += It.IsAny<EventHandler<UserDataSaveEventArgs>>(), Times.Once);
        states.VerifyRemove(d => d.UserDataSaved -= It.IsAny<EventHandler<UserDataSaveEventArgs>>(), Times.Once);
        library.VerifyAdd(l => l.ItemAdded += It.IsAny<EventHandler<ItemChangeEventArgs>>(), Times.Once);
        library.VerifyAdd(l => l.ItemUpdated += It.IsAny<EventHandler<ItemChangeEventArgs>>(), Times.Once);
        library.VerifyRemove(l => l.ItemAdded -= It.IsAny<EventHandler<ItemChangeEventArgs>>(), Times.Once);
        library.VerifyRemove(l => l.ItemUpdated -= It.IsAny<EventHandler<ItemChangeEventArgs>>(), Times.Once);
    }

    [Theory]
    [InlineData(false)][InlineData(true)]
    public async Task AnalyticsTaskHonorsConsentAndReportingCadence(bool consent)
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        config.AnalyticsEnabled = consent;
        // Without consent the report is overdue and the version changed, so only consent stops it;
        // with consent nothing is due yet.
        config.AnalyticsLastReportedAt = DateTimeOffset.UtcNow.AddDays(consent ? 0 : -60).ToUnixTimeMilliseconds();
        config.AnalyticsLastReportedPluginVersion = consent ? f.Plugin.Version.ToString() : "older";
        config.AnalyticsLastReportedJellyfinTarget = HostCompatibilityService.BuiltFor;
        config.AnalyticsLastReportedJellyfinVersion = "test-host";
        var host = new Mock<MediaBrowser.Controller.IServerApplicationHost>();
        host.SetupGet(h => h.ApplicationVersionString).Returns("test-host");
        var http = new Mock<IHttpClientFactory>(MockBehavior.Strict);
        var service = new AnalyticsReportingService(http.Object, f.Core.Paths.Object, host.Object, null!, f.Core.Manager, f.Core.Logger);
        var progress = new ProgressLog();
        await new AnalyticsReportTask(service).ExecuteAsync(progress, default);
        Assert.Equal(new double[] { 0, 100 }, progress.Values);
        http.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task ArrSyncCancellationStopsBeforeLibraryMutations()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.ArrTagsSyncEnabled = true;
        var library = new Mock<ILibraryManager>(MockBehavior.Strict);
        var http = new Mock<IHttpClientFactory>(MockBehavior.Strict);
        var progress = new ProgressLog();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            new ArrTagsSyncTask(library.Object, http.Object, f.Core.Logger).ExecuteAsync(progress, new CancellationToken(true)));
        library.VerifyNoOtherCalls();
        http.VerifyNoOtherCalls();
        Assert.DoesNotContain(100, progress.Values);
    }

    [Theory]
    [InlineData("", "key")][InlineData("http://seerr.test", "")]
    public async Task EnabledSeerrTasksWithoutCredentialsDoNotTouchLibraryOrNetwork(string url, string apiKey)
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        config.JellyseerrEnabled = true;
        config.JellyseerrAutoImportUsers = true;
        config.SyncJellyfinWatchlistToSeerr = true;
        config.SyncJellyseerrWatchlist = true;
        config.AddRequestedMediaToWatchlist = true;
        config.JellyseerrUrls = url;
        config.JellyseerrApiKey = apiKey;
        IScheduledTask[] tasks = [new JellyseerrUserImportTask(null!, null!, f.Core.Logger),
            new JellyfinToSeerrWatchlistSyncTask(null!, null!, null!, null!, null!, null!, f.Core.Logger),
            new JellyseerrWatchlistSyncTask(null!, null!, null!, null!, null!, null!, f.Core.Logger)];
        foreach (var task in tasks)
        {
            var progress = new ProgressLog();
            await task.ExecuteAsync(progress, default);
            Assert.Equal(100, Assert.Single(progress.Values));
        }
    }

    [Theory]
    [InlineData(false)][InlineData(true)]
    public async Task SeerrMasterSwitchAloneKeepsSeerrTasksIdle(bool seerrEnabled)
    {
        using var f = new ApiPluginFixture();
        var config = f.Plugin.Configuration;
        // Every task flag on and valid credentials: only the master switch differs.
        config.JellyseerrEnabled = seerrEnabled;
        config.JellyseerrAutoImportUsers = true;
        config.SyncJellyfinWatchlistToSeerr = true;
        config.SyncJellyseerrWatchlist = true;
        config.JellyseerrUrls = "http://seerr.test";
        config.JellyseerrApiKey = "seerr-key";
        foreach (var name in new[] { "import", "export", "watchlist" })
        {
            var library = new Mock<ILibraryManager>(); var users = new Mock<IUserManager>();
            var data = new Mock<IUserDataManager>(); var http = new Mock<IHttpClientFactory>(); var databases = new UserTable();
            IScheduledTask task = name switch
            {
                "import" => new JellyseerrUserImportTask(users.Object, http.Object, f.Core.Logger),
                "export" => new JellyfinToSeerrWatchlistSyncTask(library.Object, users.Object, data.Object, databases, http.Object, f.Core.Manager, f.Core.Logger),
                _ => new JellyseerrWatchlistSyncTask(library.Object, users.Object, data.Object, new UserTable(), http.Object, f.Core.Manager, f.Core.Logger),
            };
            var progress = new ProgressLog();
            try { await task.ExecuteAsync(progress, default); }
            catch (Exception) when (seerrEnabled) { /* the unconfigured fakes may fail a running task */ }
            var touched = library.Invocations.Count + users.Invocations.Count + data.Invocations.Count + databases.Reads + http.Invocations.Count;
            if (seerrEnabled)
            {
                // Control: with the switch on, the same setup reaches the task's dependencies.
                Assert.True(touched > 0, name + " never ran with Seerr enabled");
            }
            else
            {
                Assert.Equal(0, touched);
                Assert.Equal(100, Assert.Single(progress.Values));
            }
        }
    }
}
