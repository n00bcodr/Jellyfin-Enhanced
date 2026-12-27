using Jellyfin.Data;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Moq;

namespace JE.Tests.Features.SpoilerGuard;

/// <summary>
/// A new series or film between the moment Jellyfin's scan has saved it, when every list shows it, and the moment its guard
/// is written seconds later: it is guarded all that time for whoever is to get a guard for it, and for nobody else.
/// </summary>
[Collection("Plugin singleton")]
public class PrivacyArrivingTitlesTests
{
    private static int _tmdbId = 1980000;

    /// <summary>A server with a library that changes, two users and both services that write guards for new titles.</summary>
    private sealed class Server : IDisposable
    {
        private readonly ApiPluginFixture _plugin = new();
        private readonly Mock<ILibraryManager> _library = new();
        private readonly Mock<IUserManager> _users = new();
        private readonly Dictionary<Guid, BaseItem> _items = [];
        private readonly Dictionary<Guid, Guid> _folders = [];
        private readonly HashSet<string> _keys = [];
        private readonly SpoilerLibraryAddAutoEnabler _enabler;
        private readonly SpoilerSeerrPendingPromoter _promoter;

        public Server(bool addsGuards = false, Action<Server>? before = null, Action? readsWhoWaits = null, Action<string>? logs = null)
        {
            Config.SpoilerBlurEnabled = true;
            Config.SpoilerStripTags = true;
            Config.SpoilerAutoEnableOnLibraryAdd = addsGuards;
            foreach (var user in new[] { Alice, Bob }) user.SetPermission(PermissionKind.EnableAllFolders, true);
            _users.Setup(u => u.GetUserById(It.IsAny<Guid>())).Returns((Guid id) => id == Alice.Id ? Alice : id == Bob.Id ? Bob : null);
            _library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => _items.GetValueOrDefault(id));
            _library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<User>())).Returns((Guid id, User _) => _items.GetValueOrDefault(id));
            _library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
            {
                if (Broken) throw new InvalidOperationException("database is locked");
                if (q.User == null) Reads++;
                return _items.Values.Where(item => q.IncludeItemTypes.Contains(item.GetBaseItemKind())).Select(item => item.Id).ToList();
            });
            _library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => _items.Values.Where(item =>
                q.IncludeItemTypes.Contains(item.GetBaseItemKind())
                && (q.HasTmdbId == false ? !item.ProviderIds.ContainsKey("Tmdb") : item.ProviderIds.TryGetValue("Tmdb", out var id) && q.HasAnyProviderIds?["Tmdb"].Contains(id) == true)).ToList());
            _library.Setup(l => l.GetCollectionFolders(It.IsAny<BaseItem>())).Returns((BaseItem item) => [new CollectionFolder { Id = _folders.GetValueOrDefault(item.Id, Films) }]);
            before?.Invoke(this);
            Resolver = new SpoilerUserResolver(_plugin.Core.Manager, _library.Object, _plugin.Core.Logger, null!);
            // Only the promoter asks these paths, for the users' files it reads when it starts.
            var paths = new Mock<IApplicationPaths>();
            paths.Setup(p => p.PluginsPath).Returns(() =>
            {
                readsWhoWaits?.Invoke();
                return _plugin.Core.Paths.Object.PluginsPath;
            });
            _promoter = PrivacyAutoEnableTests.Build<SpoilerSeerrPendingPromoter>(_library.Object, _users.Object, _plugin.Core.Manager, paths.Object, logs == null ? _plugin.Core.Logger : new Jellyfin.Plugin.JellyfinEnhanced.Logger(_plugin.Core.Paths.Object, new LogCallback(logs)), Resolver);
            _promoter.SweepSettleDelay = TimeSpan.FromMilliseconds(1);
            _promoter.ReadAgainAfter = TimeSpan.FromMilliseconds(1);
            _enabler = PrivacyAutoEnableTests.Build<SpoilerLibraryAddAutoEnabler>(_library.Object, new UserTable(Alice, Bob), _plugin.Core.Manager, _plugin.Core.Logger, Resolver);
            var started = Until.OnThread(() => _promoter.StartAsync(CancellationToken.None), out var starting);
            Until.BlockedOrEnded(starting, started);
            StartedAtOnce = started.IsCompleted;
            _enabler.StartAsync(CancellationToken.None).Wait(Until.Hang);
        }

        /// <summary>Jellyfin's start went on before it was known who waits for a title.</summary>
        public bool StartedAtOnce { get; }

        public PluginConfiguration Config => _plugin.Plugin.Configuration;

        public User Alice { get; } = new("alice", "default", "default") { Id = Guid.NewGuid() };

        public User Bob { get; } = new("bob", "default", "default") { Id = Guid.NewGuid() };

        public Guid Films { get; } = Guid.NewGuid();

        public SpoilerUserResolver Resolver { get; }

        public bool Broken { get; set; }

        /// <summary>How often the whole library was asked for its titles.</summary>
        public int Reads { get; private set; }

        public static string NewTmdb() => Interlocked.Increment(ref _tmdbId).ToString(System.Globalization.CultureInfo.InvariantCulture);

        /// <summary>Jellyfin has saved the title: every list shows it, and nothing was reported.</summary>
        public T Save<T>(T title, Guid? library = null)
            where T : BaseItem
        {
            title.Id = Guid.NewGuid();
            title.Name ??= "Title";
            title.ProviderIds ??= new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            _items[title.Id] = title;
            if (library is { } folder) _folders[title.Id] = folder;
            return title;
        }

        public void Report(BaseItem title) => _library.Raise(l => l.ItemAdded += null, _library.Object, new ItemChangeEventArgs { Item = title });

        /// <summary>Jellyfin has read the title in and knows its TMDB id, or knows that it has none.</summary>
        public void ReadIn(BaseItem title, string? tmdb)
        {
            if (tmdb != null) title.ProviderIds["Tmdb"] = tmdb;
            title.DateLastRefreshed = DateTime.UtcNow;
            _library.Raise(l => l.ItemUpdated += null, _library.Object, new ItemChangeEventArgs { Item = title });
        }

        public void WaitFor(User user, string kind, string tmdb)
        {
            var key = $"{kind}:{tmdb}";
            _keys.Add(key);
            Change(user, state => state.PendingTmdb[key] = new SpoilerBlurPendingEntry { MediaType = kind, TmdbId = tmdb });
            SpoilerSeerrPendingPromoter.RegisterPending(key, user.Id);
        }

        /// <summary>The user waits for a title according to their file; the server has not read it yet.</summary>
        public void WaitedBeforeTheStart(User user, string kind, string tmdb)
        {
            WaitFor(user, kind, tmdb);
            SpoilerSeerrPendingPromoter.UnregisterPending($"{kind}:{tmdb}", user.Id);
        }

        public void Change(User user, Action<UserSpoilerBlur> change)
        {
            var state = Saved(user);
            change(state);
            _plugin.Core.Manager.SaveUserConfiguration(user.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        }

        public UserSpoilerBlur Saved(User user) => _plugin.Core.Manager.GetUserConfiguration<UserSpoilerBlur>(user.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName);

        /// <summary>While somebody holds it, no guard is written for the user.</summary>
        public object LockOf(User user) => _plugin.Core.Manager.GetUserFileLock(user.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName);

        public string FileOf(User user) => Path.Combine(_plugin.Core.ConfigRoot, user.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName);

        public bool Guards(User user, BaseItem title) => Resolver.IsGuarded(Resolver.LoadUserState(user.Id), title);

        /// <summary>The seconds are over after which the guards of added titles are written.</summary>
        public void WriteAdded() => typeof(SpoilerLibraryAddAutoEnabler).GetMethod("RunFlush", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.Invoke(_enabler, null);

        public bool StopPromoter() => _promoter.StopAsync(CancellationToken.None).Wait(Until.Hang);

        public void WritePromised() => Assert.True(_promoter.WaitForSweepsAsync().Wait(Until.Hang));

        public void Dispose()
        {
            _enabler.StopAsync(CancellationToken.None).Wait(Until.Hang);
            _promoter.StopAsync(CancellationToken.None).Wait(Until.Hang);
            _enabler.Dispose();
            foreach (var user in new[] { Alice, Bob })
            {
                foreach (var key in _keys) SpoilerSeerrPendingPromoter.UnregisterPending(key, user.Id);
                SpoilerUserResolver.InvalidateUser(user.Id.ToString("N"));
            }

            Resolver.Dispose();
            _plugin.Dispose();
        }
    }

    private static BaseItem Title(bool series) => series ? new Series() : new Movie();

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void ATitleGuardedWhenItIsAddedIsNeverOpen(bool series)
    {
        BaseItem? old = null;
        using var server = new Server(addsGuards: true, before: start => old = start.Save(Title(series)));
        server.WritePromised();
        Assert.False(server.Guards(server.Alice, old!));

        var title = server.Save(Title(series));
        Assert.True(server.Guards(server.Alice, title), "saved, not reported yet");
        server.Report(title);
        Assert.True(server.Guards(server.Alice, title), "reported");
        server.ReadIn(title, Server.NewTmdb());
        Assert.True(server.Guards(server.Alice, title), "read in, its guard not written yet");
        // A request that has read what the user guards, and comes to this title only after the guard is written.
        var underWay = server.Resolver.LoadUserState(server.Alice.Id);
        server.WriteAdded();
        Assert.True(server.Resolver.IsGuarded(underWay, title), "a request from before the guard was written");
        Assert.True(server.Guards(server.Alice, title), "its guard is written");
        Assert.False(server.Guards(server.Alice, old!));

        // From here on the user's own choice counts, at once.
        server.Change(server.Alice, state => { state.Series.Clear(); state.Movies.Clear(); });
        Assert.False(server.Guards(server.Alice, title), "switched off by the user");
        Assert.True(server.Guards(server.Bob, title));
    }

    [Fact]
    public void AnEpisodeAndTheTagsOfANewSeriesAreHiddenBeforeItIsReported()
    {
        using var server = new Server(addsGuards: true);
        server.WritePromised();
        var series = server.Save(new Series());
        var episode = server.Save(new Episode { ParentId = series.Id });
        var state = server.Resolver.LoadUserState(server.Alice.Id);
        Assert.True(server.Resolver.IsGuarded(state, episode));
        Assert.True(server.Resolver.GuardsSeriesOf(state, episode.Id));
        var policy = SpoilerTagDataStripper.CreatePolicy(server.Config, state);
        Assert.NotNull(policy);
        var stripper = new SpoilerTagDataStripper(Mock.Of<ILibraryManager>(), Mock.Of<IUserDataManager>(), server.Resolver, null!);
        Assert.True(stripper.IsGuarded(state, episode.Id, "Episode", series.Id.ToString("N")));
        Assert.True(stripper.IsGuarded(state, series.Id, "Series", null));
    }

    [Fact]
    public void ANewVersionJellyfinNeverReportsIsHiddenWithItsNewFilm()
    {
        using var server = new Server(addsGuards: true);
        server.WritePromised();
        var film = server.Save(new Movie());
        var version = server.Save(new Movie());
        version.SetPrimaryVersionId(film.Id);
        server.Report(film);
        Assert.True(server.Guards(server.Alice, version));
        server.WriteAdded();
        Assert.True(server.Guards(server.Alice, film));
        Assert.True(server.Guards(server.Alice, version));
    }

    [Fact]
    public void OnlyWhatTheSettingCoversIsGuardedWhileItArrives()
    {
        using var server = new Server(addsGuards: true);
        server.WritePromised();
        server.Config.SpoilerAutoEnableMovies = false;
        var film = server.Save(new Movie());
        server.Report(film);
        Assert.False(server.Guards(server.Alice, film));
        server.Config.SpoilerAutoEnableLibraryIds = server.Films.ToString("N");
        var elsewhere = server.Save(new Series(), Guid.NewGuid());
        var here = server.Save(new Series());
        foreach (var series in new[] { elsewhere, here }) server.Report(series);
        Assert.False(server.Guards(server.Alice, elsewhere));
        Assert.True(server.Guards(server.Alice, here));
        server.WriteAdded();
        Assert.Equal([here.Id.ToString("N")], server.Saved(server.Alice).Series.Keys);
        Assert.False(server.Guards(server.Alice, elsewhere));
        Assert.True(server.Guards(server.Alice, here));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void ATitleAUserWaitsForIsNeverOpenForThem(bool series)
    {
        using var server = new Server();
        var (kind, tmdb) = (series ? "tv" : "movie", Server.NewTmdb());
        var old = server.Save(Title(series));
        old.DateLastRefreshed = DateTime.UtcNow;
        server.WaitFor(server.Alice, kind, tmdb);
        Assert.False(server.Guards(server.Alice, old));

        var title = server.Save(Title(series));
        var other = server.Save(Title(series));
        // Which title it is comes last, so until then it could be the one.
        Assert.True(server.Guards(server.Alice, title), "saved, not reported yet");
        Assert.True(server.Guards(server.Alice, other));
        Assert.False(server.Guards(server.Bob, title));
        foreach (var saved in new[] { title, other }) server.Report(saved);
        Assert.True(server.Guards(server.Alice, title), "reported, its TMDB id unknown");
        var underWay = server.Resolver.LoadUserState(server.Alice.Id);
        server.ReadIn(other, Server.NewTmdb());
        Assert.False(server.Guards(server.Alice, other));
        server.ReadIn(title, tmdb);
        Assert.True(server.Guards(server.Alice, title), "its TMDB id is known");
        server.WritePromised();
        Assert.True(server.Resolver.IsGuarded(underWay, title), "a request from before the guard was written");
        Assert.True(server.Guards(server.Alice, title), "its guard is written");
        Assert.Contains(title.Id.ToString("N"), series ? server.Saved(server.Alice).Series.Keys : server.Saved(server.Alice).Movies.Keys);
        Assert.Empty(server.Saved(server.Alice).PendingTmdb);
        Assert.False(server.Guards(server.Bob, title));
    }

    [Fact]
    public void AfterAReadThatTookATitleForTheAwaitedOneItsTagsAreAskedForAgain()
    {
        using var server = new Server();
        server.WaitFor(server.Alice, "tv", Server.NewTmdb());
        var start = new SpoilerSeerrRedactor(server.Resolver, null!, null!, null!, null!);
        string Revision()
        {
            var revision = SpoilerTagDataStripper.TagStripRevision(SpoilerTagDataStripper.CreatePolicy(server.Config, server.Resolver.LoadUserState(server.Alice.Id)));
            // The page's start reads the file itself and has to say the same, or the browser drops what it kept each time.
            Assert.Equal(revision, start.TagStripRevision(server.Config, server.Saved(server.Alice), server.Alice.Id.ToString("N")));
            return revision;
        }

        // Waiting alone hides nothing, so what the browser keeps stays good.
        Assert.False(server.Guards(server.Alice, server.Save(new Series { DateLastRefreshed = DateTime.UtcNow })));
        Assert.Equal(SpoilerTagDataStripper.NoTagStrip, Revision());
        var other = server.Save(new Series());
        server.Report(other);
        Assert.True(server.Guards(server.Alice, other));
        var before = Revision();
        Assert.NotEqual(SpoilerTagDataStripper.NoTagStrip, before);
        server.ReadIn(other, Server.NewTmdb());
        Assert.False(server.Guards(server.Alice, other));
        Assert.NotEqual(before, Revision());
    }

    // The server stopped in the seconds between the arrival and the guard. Nothing about the title is reported again.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void ATitleThatArrivedBeforeARestartIsGuardedAtOnceAndGetsItsGuard(bool readIn)
    {
        var tmdb = Server.NewTmdb();
        Series? title = null;
        using var server = new Server(before: start =>
        {
            title = start.Save(new Series());
            if (readIn) title.ProviderIds["Tmdb"] = tmdb;
            start.WaitedBeforeTheStart(start.Alice, "tv", tmdb);
        });
        Assert.True(server.Guards(server.Alice, title!));
        if (!readIn) server.ReadIn(title!, tmdb);
        server.WritePromised();
        Assert.Equal([title!.Id.ToString("N")], server.Saved(server.Alice).Series.Keys);
        Assert.True(server.Guards(server.Alice, title));
    }

    // Every user's file is read when the server starts, and Jellyfin's start does not wait for that, nor for the thread it
    // takes. A title somebody waits for may arrive meanwhile: a page that asks for it is not told that it is open, and it
    // gets its guard.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ATitleThatArrivesWhileTheServerStillReadsWhoWaitsIsNotOpenAndIsPromoted(bool series)
    {
        using var mayRead = new ManualResetEventSlim();
        var onPoolThread = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var tmdb = Server.NewTmdb();
        using var server = new Server(before: start => start.WaitedBeforeTheStart(start.Alice, series ? "tv" : "movie", tmdb), readsWhoWaits: () =>
        {
            onPoolThread.TrySetResult(Thread.CurrentThread.IsThreadPoolThread);
            mayRead.Wait(Until.Hang);
        });
        Assert.True(server.StartedAtOnce);
        Assert.False(await onPoolThread.Task.WaitAsync(Until.Hang), "it holds a thread that Jellyfin's start may need");

        var title = Title(series);
        title.ProviderIds = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) { ["Tmdb"] = tmdb };
        server.Save(title);
        var asked = Until.OnThread(() => server.Guards(server.Alice, title), out var asking);
        var reported = Until.OnThread(() => { server.Report(title); return true; }, out var reporting);
        Until.BlockedOrEnded(asking, asked);
        Until.BlockedOrEnded(reporting, reported);
        Assert.False(asked.IsCompleted);

        mayRead.Set();
        Assert.True(await asked.WaitAsync(Until.Hang));
        Assert.True(await reported.WaitAsync(Until.Hang));
        server.WritePromised();
        Assert.Contains(title.Id.ToString("N"), series ? server.Saved(server.Alice).Series.Keys : server.Saved(server.Alice).Movies.Keys);
        Assert.False(server.Guards(server.Bob, title));
    }

    // A backup holds the file of the one who waits just until the start has tried to read it, and the title arrives before
    // that: nothing reports it a second time.
    [Fact]
    public async Task ATitleThatArrivesWhileTheServerFindsAFileHeldIsPromoted()
    {
        using var mayRead = new ManualResetEventSlim();
        var tmdb = Server.NewTmdb();
        FileStream? held = null;
        using var server = new Server(
            before: start =>
            {
                start.WaitedBeforeTheStart(start.Alice, "tv", tmdb);
                held = new FileStream(start.FileOf(start.Alice), FileMode.Open, FileAccess.ReadWrite, FileShare.None);
            },
            readsWhoWaits: () => mayRead.Wait(Until.Hang),
            logs: line => { if (line.Contains("skipping unreadable", StringComparison.Ordinal)) held!.Dispose(); });
        var title = Title(series: true);
        title.ProviderIds = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) { ["Tmdb"] = tmdb };
        server.Save(title);
        var reported = Until.OnThread(() => { server.Report(title); return true; }, out var reporting);
        Until.BlockedOrEnded(reporting, reported);

        mayRead.Set();
        Assert.True(await reported.WaitAsync(Until.Hang));
        server.WritePromised();
        Assert.True(held!.SafeFileHandle.IsClosed);
        Assert.Contains(title.Id.ToString("N"), server.Saved(server.Alice).Series.Keys);
    }

    // After a move the server starts with wrong rights on the folder, and they are repaired while it runs. Until then every
    // title looks like one nobody waits for, and nothing reports it again. Spoiler Guard may be off just then.
    [Theory]
    [InlineData(true, false)]
    [InlineData(true, true)]
    [InlineData(false, false)]
    [System.Runtime.Versioning.UnsupportedOSPlatform("windows")]
    public void ATitleThatIsThereBeforeWhoWaitsCanBeReadIsGuardedOnceItCan(bool sinceTheStart, bool off)
    {
        if (ClosedFolder.OpensAnyway) return;
        var tmdb = Server.NewTmdb();
        var title = new Series { ProviderIds = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) { ["Tmdb"] = tmdb } };
        ClosedFolder? closed = null;
        // With guards for what is added, the library is read at the start already.
        using var server = new Server(addsGuards: true, before: start =>
        {
            if (sinceTheStart) start.Save(title);
            start.WaitedBeforeTheStart(start.Alice, "tv", tmdb);
            closed = new ClosedFolder(Path.GetDirectoryName(Path.GetDirectoryName(start.FileOf(start.Alice)))!);
        });
        using (closed)
        {
            Assert.False(SpoilerSeerrPendingPromoter.IsAwaited("tv:" + tmdb));
            Assert.True(SpinWait.SpinUntil(() => server.Reads > 0, Until.Hang));
            server.Config.SpoilerAutoEnableOnLibraryAdd = false;
            server.Config.SpoilerBlurEnabled = !off;
            if (!sinceTheStart)
            {
                server.Save(title);
                server.Report(title);
            }
        }

        if (off)
        {
            server.WritePromised();
            server.Config.SpoilerBlurEnabled = true;
            Assert.True(server.Guards(server.Alice, title));
            return;
        }

        // Also before its guard is written.
        lock (server.LockOf(server.Alice)) Assert.True(SpinWait.SpinUntil(() => server.Guards(server.Alice, title), Until.Hang));
        server.WritePromised();
        Assert.Contains(title.Id.ToString("N"), server.Saved(server.Alice).Series.Keys);
        Assert.False(server.Guards(server.Bob, title));
    }

    // What the reading sees of a file is out of date once its user has changed it.
    [Fact]
    public void AUserWhoStopsWaitingWhileTheServerReadsWhoWaitsDoesNotWaitAfterwards()
    {
        using var mayRead = new ManualResetEventSlim();
        var (dropped, askedAgain) = (Server.NewTmdb(), Server.NewTmdb());
        using var server = new Server(before: start =>
        {
            start.WaitedBeforeTheStart(start.Alice, "tv", dropped);
            start.WaitedBeforeTheStart(start.Alice, "tv", askedAgain);
        }, readsWhoWaits: () => mayRead.Wait(Until.Hang));
        SpoilerSeerrPendingPromoter.UnregisterPending("tv:" + dropped, server.Alice.Id);
        SpoilerSeerrPendingPromoter.UnregisterPending("tv:" + askedAgain, server.Alice.Id);
        SpoilerSeerrPendingPromoter.RegisterPending("tv:" + askedAgain, server.Alice.Id);

        mayRead.Set();
        Assert.False(SpoilerSeerrPendingPromoter.IsAwaited("tv:" + dropped));
        Assert.True(SpoilerSeerrPendingPromoter.IsAwaited("tv:" + askedAgain));
    }

    // Nothing reads the users' files once the service has stopped, also when Spoiler Guard is off.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task AStopWaitsForTheReadingOfTheStart(bool guardOn)
    {
        using var mayRead = new ManualResetEventSlim();
        using var server = new Server(before: start => start.Config.SpoilerBlurEnabled = guardOn, readsWhoWaits: () => mayRead.Wait(Until.Hang));
        var stopped = Until.OnThread(() => server.StopPromoter(), out var stopping);
        Until.BlockedOrEnded(stopping, stopped);
        Assert.False(stopped.IsCompleted);
        mayRead.Set();
        Assert.True(await stopped.WaitAsync(Until.Hang));
    }

    [Fact]
    public void WithALibraryThatCannotBeReadATitleWithoutAGuardCountsAsGuarded()
    {
        using var server = new Server(addsGuards: true, before: start => start.Broken = true);
        server.WritePromised();
        var title = server.Save(new Series());
        Assert.True(server.Guards(server.Alice, title));
        server.Config.SpoilerAutoEnableOnLibraryAdd = false;
        Assert.False(server.Guards(server.Alice, title));
    }

    // What the user guards is unknown then, and so it is for a series that comes after the library was listed for them.
    [Fact]
    public void WithAFileThatCannotBeReadANewTitleIsGuardedToo()
    {
        using var server = new Server();
        server.Change(server.Alice, state => state.Series[Guid.NewGuid().ToString("N")] = new SpoilerBlurSeriesEntry());
        File.WriteAllText(server.FileOf(server.Alice), "{ damaged");
        SpoilerUserResolver.InvalidateUser(server.Alice.Id.ToString("N"));
        Assert.True(server.Guards(server.Alice, server.Save(new Series())));
        Assert.True(server.Guards(server.Alice, server.Save(new Movie())));
        Assert.False(server.Guards(server.Bob, server.Save(new Series())));
    }

    [Fact]
    public void AUserWhoseGuardCouldNotBeWrittenKeepsTheTitleHidden()
    {
        using var server = new Server(addsGuards: true);
        server.WritePromised();
        // A folder in the file's place: nothing can be saved there.
        server.Change(server.Bob, _ => { });
        Assert.False(server.Guards(server.Bob, server.Save(new Series { DateLastRefreshed = DateTime.UtcNow })));
        File.Delete(server.FileOf(server.Bob));
        Directory.CreateDirectory(server.FileOf(server.Bob));
        var title = server.Save(new Series());
        server.Report(title);
        server.WriteAdded();
        Assert.True(server.Guards(server.Alice, title));
        Assert.True(server.Guards(server.Bob, title));
        Directory.Delete(server.FileOf(server.Bob));
        server.WriteAdded();
        Assert.True(server.Guards(server.Bob, title));
        Assert.Contains(title.Id.ToString("N"), server.Saved(server.Bob).Series.Keys);
    }

    [Fact]
    public void AUserWhoseFileBecomesCorruptKeepsANewTitleGuardedAndGetsArmedOnceRepaired()
    {
        // Only Bob sees the library so no other user writes on this flush (written == false).
        using var server = new Server(addsGuards: true, before: start => start.Alice.SetPermission(PermissionKind.EnableAllFolders, false));
        server.WritePromised();
        server.Change(server.Bob, _ => { });
        Assert.False(server.Guards(server.Bob, server.Save(new Series { DateLastRefreshed = DateTime.UtcNow })));

        File.WriteAllText(server.FileOf(server.Bob), "{broken");
        var title = server.Save(new Series());
        server.Report(title);
        server.WriteAdded();
        Assert.Equal("{broken", File.ReadAllText(server.FileOf(server.Bob)));
        Assert.True(server.Guards(server.Bob, title), "warm user must still guard the title while the file is damaged");

        File.WriteAllText(server.FileOf(server.Bob), "{}");
        SpoilerUserResolver.InvalidateUser(server.Bob.Id.ToString("N"));
        Assert.True(server.Guards(server.Bob, title), "title stays guarded after repair until the retry writes it");
        server.WriteAdded();
        Assert.Contains(title.Id.ToString("N"), server.Saved(server.Bob).Series.Keys);
        Assert.True(server.Guards(server.Bob, title));

        // Retries are bounded (MaxTries = 6), and after giving up the title still stays guarded for that user.
        File.WriteAllText(server.FileOf(server.Bob), "{broken");
        var givenUp = server.Save(new Series());
        server.Report(givenUp);
        for (var i = 0; i < 6; i++) server.WriteAdded();
        Assert.True(server.Guards(server.Bob, givenUp));
        File.WriteAllText(server.FileOf(server.Bob), "{}");
        SpoilerUserResolver.InvalidateUser(server.Bob.Id.ToString("N"));
        server.WriteAdded();
        Assert.DoesNotContain(givenUp.Id.ToString("N"), server.Saved(server.Bob).Series.Keys);
        Assert.True(server.Guards(server.Bob, givenUp), "title stays guarded for that user even after retries give up");
    }

    // Who waits for which title is known to the whole process, and a test that requests one leaves it there.
    [Fact]
    public void AServerThatJustStartedKnowsNobodyOfTheTestBefore()
    {
        SpoilerSeerrPendingPromoter.RegisterPending("tv:" + Server.NewTmdb(), Guid.NewGuid());
        using var server = new Server();
        server.WritePromised();
        Assert.Empty(SpoilerSeerrPendingPromoter.AwaitedKeys());
        Assert.Equal(0, server.Reads);
    }

    [Fact]
    public void AUserWhoIsToGetNoGuardsCostsTheLibraryNothing()
    {
        using var server = new Server();
        server.WritePromised();
        var title = server.Save(new Series());
        server.Report(title);
        var state = server.Resolver.LoadUserState(server.Alice.Id);
        Assert.False(server.Resolver.IsGuarded(state, title));
        Assert.Null(SpoilerTagDataStripper.CreatePolicy(server.Config, state));
        Assert.Equal(0, server.Reads);
    }
}
