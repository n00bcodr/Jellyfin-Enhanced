using System.Collections.Concurrent;
using Jellyfin.Data;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Mvc;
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
        // Read in the background while a test changes it, as Jellyfin's is.
        private readonly ConcurrentDictionary<Guid, BaseItem> _items = [];
        private readonly Dictionary<Guid, Guid> _folders = [];
        private readonly HashSet<string> _keys = [];
        private readonly SpoilerLibraryAddAutoEnabler _enabler;
        private readonly SpoilerSeerrPendingPromoter _promoter;
        private Action? _whileRead;
        private Action? _whileFound;

        public Server(bool addsGuards = false, Action<Server>? before = null, Action? readsWhoWaits = null, Action<string>? logs = null)
        {
            Config.SpoilerBlurEnabled = true;
            Config.SpoilerStripTags = true;
            Config.SpoilerAutoEnableOnLibraryAdd = addsGuards;
            foreach (var user in new[] { Alice, Bob }) user.SetPermission(PermissionKind.EnableAllFolders, true);
            _users.Setup(u => u.GetUserById(It.IsAny<Guid>())).Returns((Guid id) => id == Alice.Id ? Alice : id == Bob.Id ? Bob : null);
            _users.Setup(u => u.GetUsersIds()).Returns(() => FailingLists-- > 0 ? throw new InvalidOperationException("database is locked") : [Alice.Id, Bob.Id]);
            _library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) =>
            {
                Interlocked.Exchange(ref _whileFound, null)?.Invoke();
                return _items.GetValueOrDefault(id);
            });
            _library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<User>())).Returns((Guid id, User user) => Unseen.Contains((user.Id, id)) ? null : _items.GetValueOrDefault(id));
            _library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
            {
                if (Broken) throw new InvalidOperationException("database is locked");
                if (q.User == null) Reads++;
                var found = _items.Values.Where(item => q.IncludeItemTypes.Contains(item.GetBaseItemKind()) && (q.User == null || !Unseen.Contains((q.User.Id, item.Id)))).Select(item => item.Id).ToList();
                if (q.User == null) Interlocked.Exchange(ref _whileRead, null)?.Invoke();
                return found;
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

        public ApiPluginFixture Plugin => _plugin;

        public User Alice { get; } = new("alice", "default", "default") { Id = Guid.NewGuid() };

        public User Bob { get; } = new("bob", "default", "default") { Id = Guid.NewGuid() };

        public Guid Films { get; } = Guid.NewGuid();

        public SpoilerUserResolver Resolver { get; }

        public bool Broken { get; set; }

        /// <summary>What happens while the library is asked for all its titles the next time.</summary>
        public void WhileRead(Action happens) => _whileRead = happens;

        /// <summary>This happens while a title is looked up in the library the next time.</summary>
        /// <param name="happens">What happens.</param>
        public void WhileFound(Action happens) => _whileFound = happens;

        /// <summary>
        /// The guards of a title that went are written, and this happens while that is noted: on a thread of its own, which has
        /// ended, or waits for its turn, before the note goes on.
        /// </summary>
        /// <param name="change">What was written.</param>
        /// <param name="key">Under which of its keys it is being noted, as counted from 1.</param>
        /// <param name="happens">What happens.</param>
        public void NoteWritten(ReplacedFiles.Change change, int key, Action happens)
        {
            Task? other = null;
            var numbers = new Numbers(change.Gone.Numbers, () =>
            {
                if (--key != 0) return;
                other = Until.OnThread(() => { happens(); return true; }, out var thread);
                Until.BlockedOrEnded(thread, other);
            });
            Resolver.Arriving.GuardsMoved([change with { Gone = change.Gone with { Numbers = numbers } }], new HashSet<Guid>());
            Assert.NotNull(other);
            Assert.True(other.Wait(Until.Hang));
        }

        /// <summary>How often the users cannot be listed from now on.</summary>
        public int FailingLists { get; set; }

        /// <summary>What a user may not see.</summary>
        public HashSet<(Guid User, Guid Title)> Unseen { get; } = [];

        /// <summary>How often the whole library was asked for its titles.</summary>
        public int Reads { get; private set; }

        public static string NewTmdb() => Interlocked.Increment(ref _tmdbId).ToString(System.Globalization.CultureInfo.InvariantCulture);

        /// <summary>Jellyfin has saved the title: every list shows it, and nothing was reported.</summary>
        /// <summary>Saves a title. The guard's own pass can run at any moment, so whoever must not see the title is named here.</summary>
        public T Save<T>(T title, Guid? library = null, User? unseenBy = null)
            where T : BaseItem
        {
            title.Id = Guid.NewGuid();
            if (unseenBy != null) Unseen.Add((unseenBy.Id, title.Id));
            title.Name ??= "Title";
            title.ProviderIds ??= new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            _items[title.Id] = title;
            if (library is { } folder) _folders[title.Id] = folder;
            return title;
        }

        public void Report(BaseItem title) => _library.Raise(l => l.ItemAdded += null, _library.Object, new ItemChangeEventArgs { Item = title });

        /// <summary>A film that has been in the library, and read in, for long.</summary>
        public Movie Film(string path, string? tmdb)
        {
            var film = new Movie { Path = path, DateLastRefreshed = DateTime.UtcNow };
            if (tmdb != null) film.ProviderIds["Tmdb"] = tmdb;
            return Save(film);
        }

        /// <summary>The file or folder of a title is gone, and a scan has seen it.</summary>
        public void Remove(BaseItem title)
        {
            _items.TryRemove(title.Id, out _);
            _library.Raise(l => l.ItemRemoved += null, _library.Object, new ItemChangeEventArgs { Item = title });
        }

        /// <summary>Jellyfin has removed a title and made it again under its old id.</summary>
        public void Return(BaseItem title, bool isReported = true)
        {
            _items[title.Id] = title;
            if (isReported) Report(title);
        }

        public void Guard(User user, params BaseItem[] titles) => Change(user, state =>
        {
            foreach (var key in titles.OfType<Movie>().Select(film => film.Id.ToString("N"))) state.Movies[key] = new() { MovieId = key, MovieName = "Film", EnabledAt = "2026-01-02T03:04:05Z" };
            foreach (var key in titles.OfType<Series>().Select(series => series.Id.ToString("N"))) state.Series[key] = new() { SeriesId = key, SeriesName = "Show", EnabledAt = "2026-01-02T03:04:05Z" };
        });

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

        /// <summary>The user switches the guard of a title off on its page.</summary>
        public void Off(User user, BaseItem title) => Assert.IsType<OkObjectResult>(title is Series
            ? Controller(user).DisableSpoilerBlurForSeries(title.Id.ToString("N"))
            : Controller(user).DisableSpoilerBlurForMovie(title.Id.ToString("N")));

        /// <summary>The user no longer waits for a title that is not in the library.</summary>
        public void OffWhileItWaits(User user, string kind, string tmdb) => Assert.IsType<OkObjectResult>(Controller(user).DisableSpoilerBlurPending(kind, tmdb));

        /// <summary>What the server answers a user who asks for their list, whether they guard this title, and at last to switch that off.</summary>
        public string Told(User user, Guid title, bool switchOff = false)
        {
            var (controller, id) = (Controller(user), title.ToString("N"));
            IActionResult[] answers = switchOff ? [controller.DisableSpoilerBlurForMovie(id), controller.DisableSpoilerBlurForSeries(id)]
                : [controller.GetSpoilerBlurSeries(), controller.GetUserSpoilerBlur(user.Id.ToString("N")), controller.GetSpoilerMovieScope(id)];
            return string.Join('\n', answers.Select(answer => Newtonsoft.Json.JsonConvert.SerializeObject(Assert.IsType<OkObjectResult>(answer).Value))).Replace(id, "the title");
        }

        private JeSpoilerGuardController Controller(User user)
        {
            var controller = (JeSpoilerGuardController)ApiAssetTests.Controller(typeof(JeSpoilerGuardController), _plugin.Core, _library.Object, _users.Object, _plugin.Core.Manager, Resolver);
            controller.HttpContext.User = PrivacyPolicyTests.Principal(user.Id);
            return controller;
        }

        public bool Guards(User user, BaseItem title) => Resolver.IsGuarded(Resolver.LoadUserState(user.Id), title);

        /// <summary>The user is sent nothing others wrote about the film with this number, the only thing such a question names.</summary>
        public bool HidesReviews(User user, string tmdb)
        {
            var marks = Mock.Of<IUserDataManager>();
            var redactor = new SpoilerSeerrRedactor(Resolver, _library.Object, _users.Object, marks, SeriesProgressFake.Service(_library.Object, _users.Object, marks, _plugin.Core.Logger));
            return redactor.HidesReviews("movie", tmdb, user.Id.ToString("N"), new Microsoft.AspNetCore.Http.DefaultHttpContext());
        }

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

    /// <summary>The numbers of a title. They tell when somebody looks whether one change is another.</summary>
    private sealed class Numbers(IReadOnlyList<string> numbers, Action looked) : IReadOnlyList<string>
    {
        public int Count => numbers.Count;

        public string this[int index] => numbers[index];

        public IEnumerator<string> GetEnumerator() => numbers.GetEnumerator();

        System.Collections.IEnumerator System.Collections.IEnumerable.GetEnumerator() => numbers.GetEnumerator();

        public override int GetHashCode() => numbers.GetHashCode();

        public override bool Equals(object? other)
        {
            looked();
            return ReferenceEquals(numbers, other);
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

    // Whether new titles are to be guarded is in the settings file. Until that can be read nobody is shown one, and nothing is written.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void ATitleThatArrivesWhileTheSettingsCannotBeReadIsGuardedUntilTheySayWhetherItIs(bool addsGuards)
    {
        using var server = new Server();
        server.WritePromised();
        server.Plugin.SettingsCannotBeRead();
        var series = server.Save(new Series());
        server.Report(series);
        server.ReadIn(series, Server.NewTmdb());
        for (var i = 0; i < 8; i++) server.WriteAdded();
        Assert.True(server.Guards(server.Alice, series), "not known yet");
        Assert.Empty(server.Saved(server.Alice).Series);

        server.Plugin.InForce(new PluginConfiguration { SpoilerBlurEnabled = true, SpoilerAutoEnableOnLibraryAdd = addsGuards });
        server.WriteAdded();
        Assert.Equal((addsGuards, addsGuards ? 1 : 0), (server.Guards(server.Alice, series), server.Saved(server.Alice).Series.Count));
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

    // Radarr replaces the file of a film by a better one. Jellyfin makes a film's id from the path of its file: the new one is a
    // new film, and the old one is removed, in the same scan and in either order.
    [Theory]
    [InlineData(false, true, true, true)]
    [InlineData(false, true, true, false)] // moved to a folder with another name as well
    [InlineData(false, true, false, true)] // TMDB says only later which film it is
    [InlineData(false, true, false, false)]
    [InlineData(true, true, true, true)]
    [InlineData(true, true, true, false)]
    [InlineData(false, false, false, true)] // it has no TMDB id at all
    public void AFilmWhoseFileIsReplacedIsNeverOpenForWhoGuardedIt(bool addedFirst, bool hasNumber, bool numberKnownAtOnce, bool sameFolder)
    {
        using var server = new Server();
        server.WritePromised();
        var tmdb = hasNumber ? Server.NewTmdb() : null;
        var old = server.Film("/films/Film (2020)/Film WEBDL-1080p.mkv", tmdb);
        var other = server.Film("/films/Other (2020)/Other.mkv", Server.NewTmdb());
        var copy = server.Film("/films-4k/Film (2020)/Film.mkv", tmdb);
        server.Guard(server.Alice, old);
        var underWay = server.Resolver.LoadUserState(server.Alice.Id);
        var better = new Movie { Path = $"/films/Film (2020){(sameFolder ? string.Empty : " new")}/Film Bluray-2160p.mkv" };
        void Arrive()
        {
            server.Save(better);
            if (numberKnownAtOnce) better.ProviderIds["Tmdb"] = tmdb!;
            server.Report(better);
        }

        // Nothing can be written for her while the scan goes on.
        lock (server.LockOf(server.Alice))
        {
            if (addedFirst) Arrive();
            server.Remove(old);
            if (!addedFirst) Arrive();
            // One that says neither where it was nor what it is waits for the few milliseconds until that is written, and so
            // does one that was there beside the old one.
            if (sameFolder || (numberKnownAtOnce && !addedFirst)) Assert.True(server.Guards(server.Alice, better), "before anything is written");
        }

        server.WritePromised();
        Assert.True(server.Guards(server.Alice, better), "not read in yet");
        server.ReadIn(better, tmdb);
        Assert.True(server.Guards(server.Alice, better), "read in");
        server.WritePromised();
        Assert.True(server.Guards(server.Alice, better), "its guard is written");
        if (sameFolder || (numberKnownAtOnce && !addedFirst)) Assert.True(server.Resolver.IsGuarded(underWay, better), "a request from before the file was replaced");
        Assert.Equal(new[] { old, better }.Select(film => film.Id.ToString("N")), server.Saved(server.Alice).Movies.Keys);
        Assert.Empty(server.Saved(server.Alice).PendingTmdb);
        foreach (var film in new[] { other, copy }) Assert.False(server.Guards(server.Alice, film));
        Assert.False(server.Guards(server.Bob, better));
        Assert.Empty(server.Saved(server.Bob).Movies);

        // From here on the user's own choice counts, at once.
        server.Change(server.Alice, state => MovieGuardEntries.Remove(state, [better.Id], server.Resolver.LibraryHasItem));
        Assert.False(server.Guards(server.Alice, better), "switched off by the user");
        Assert.Empty(server.Saved(server.Alice).Movies);
    }

    // A paused account keeps its saved list, and a file replaced meanwhile carries the guard over like it does for anyone else.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void AFilmWhoseFileIsReplacedWhileTheAccountIsPausedIsGuardedOnResume(bool addedFirst)
    {
        using var server = new Server();
        server.WritePromised();
        var tmdb = Server.NewTmdb();
        var old = server.Film("/films/Film (2020)/Film WEBDL-1080p.mkv", tmdb);
        server.Guard(server.Alice, old);
        server.Change(server.Alice, state => state.Prefs = new SpoilerBlurUserPrefs { Enabled = false });
        var better = new Movie { Path = "/films/Film (2020)/Film Bluray-2160p.mkv" };
        void Arrive()
        {
            server.Save(better);
            better.ProviderIds["Tmdb"] = tmdb;
            server.Report(better);
        }

        if (addedFirst) Arrive();
        server.Remove(old);
        if (!addedFirst) Arrive();
        server.WritePromised();
        server.ReadIn(better, tmdb);
        server.WritePromised();

        Assert.False(server.Guards(server.Alice, better), "paused, nothing is guarded");
        Assert.Equal(new[] { old, better }.Select(film => film.Id.ToString("N")), server.Saved(server.Alice).Movies.Keys);
        server.Change(server.Alice, state => state.Prefs = new SpoilerBlurUserPrefs { Enabled = null });
        Assert.True(server.Guards(server.Alice, better), "resumed");
    }

    // The same film in two libraries, each with a file of its own, and both replaced in one night. Bob guards one of them, and
    // which of the new ones is that one nobody can know.
    [Fact]
    public void EveryNewCopyOfAFilmGetsTheGuardsOfThoseThatWent()
    {
        using var server = new Server();
        server.WritePromised();
        var tmdb = Server.NewTmdb();
        var (hd, uhd) = (server.Film("/films/Film (2020)/Film WEBDL.mkv", tmdb), server.Film("/films-4k/Film (2020)/Film WEBDL.mkv", tmdb));
        server.Guard(server.Alice, hd, uhd);
        server.Guard(server.Bob, uhd);
        foreach (var film in new[] { hd, uhd }) server.Remove(film);
        server.WritePromised();
        var (newHd, newUhd) = (server.Save(new Movie { Path = "/films/Film (2020)/Film Bluray.mkv" }), server.Save(new Movie { Path = "/films-4k/Film (2020)/Film Bluray.mkv" }));
        foreach (var film in new[] { newHd, newUhd }) server.Report(film);
        server.WritePromised();
        foreach (var film in new[] { newHd, newUhd }) server.ReadIn(film, tmdb);
        server.WritePromised();
        Assert.Equal(new[] { hd, uhd, newHd, newUhd }.Select(film => film.Id.ToString("N")).Order(), server.Saved(server.Alice).Movies.Keys.Order());
        Assert.Equal(new[] { uhd, newHd, newUhd }.Select(film => film.Id.ToString("N")).Order(), server.Saved(server.Bob).Movies.Keys.Order());
        Assert.Empty(server.Saved(server.Bob).PendingTmdb);
    }

    // A second file with a name of its own beside the film: Jellyfin removes the film and makes it again under the same id.
    [Fact]
    public void AFilmThatIsMadeAgainUnderItsOldIdKeepsItsGuard()
    {
        using var server = new Server();
        server.WritePromised();
        var film = server.Film("/films/Film (2020)/Film.mkv", Server.NewTmdb());
        server.Guard(server.Alice, film);
        server.Remove(film);
        server.WritePromised();
        // Made again it is a file among others, and nobody has read in yet which film it is.
        film.ProviderIds.Clear();
        film.IsInMixedFolder = true;
        server.Return(film);
        server.ReadIn(film, null);
        server.WritePromised();
        Assert.True(server.Guards(server.Alice, film));
        Assert.Equal([film.Id.ToString("N")], server.Saved(server.Alice).Movies.Keys);
        Assert.Empty(server.Saved(server.Alice).PendingTmdb);
    }

    // A series is its folder, so new files change nothing; it is another one once the folder has another name or place.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void ASeriesWhoseFolderIsRenamedKeepsItsGuard(bool addedFirst)
    {
        using var server = new Server();
        server.WritePromised();
        var tmdb = Server.NewTmdb();
        var old = server.Save(new Series { Path = "/shows/Show", DateLastRefreshed = DateTime.UtcNow });
        old.ProviderIds["Tmdb"] = tmdb;
        server.Guard(server.Alice, old);
        var renamed = server.Save(new Series { Path = "/shows/Show (2020)" });
        renamed.ProviderIds["Tmdb"] = tmdb;
        if (addedFirst) server.Report(renamed);
        server.Remove(old);
        if (!addedFirst) server.Report(renamed);
        server.WritePromised();
        Assert.True(server.Guards(server.Alice, renamed));
        Assert.False(server.Guards(server.Bob, renamed));
        Assert.Equal([old.Id.ToString("N"), renamed.Id.ToString("N")], server.Saved(server.Alice).Series.Keys);
        Assert.Empty(server.Saved(server.Alice).PendingTmdb);
    }

    // Deleted, not replaced: the guard waits for the film like that of one asked for before it was there, also over a restart.
    [Fact]
    public void AGuardWaitsForAFilmThatWasDeletedUntilTheUserCanSeeItAgain()
    {
        using var server = new Server();
        server.WritePromised();
        var tmdb = Server.NewTmdb();
        var old = server.Film("/films/Film (2020)/Film.mkv", tmdb);
        var unknown = server.Film("/films/Home video/Video.mkv", null);
        foreach (var user in new[] { server.Alice, server.Bob }) server.Guard(user, old, unknown);
        foreach (var film in new[] { old, unknown }) server.Remove(film);
        server.WritePromised();
        // Of a film without a TMDB id nobody could say that it is back, unless it is the same file.
        Assert.Equal([old.Id.ToString("N"), unknown.Id.ToString("N")], server.Saved(server.Alice).Movies.Keys);
        Assert.Equal(["movie:" + tmdb], server.Saved(server.Alice).PendingTmdb.Keys);

        var back = server.Save(new Movie { Path = "/other/Film/Film.mkv" }, unseenBy: server.Bob);
        server.Report(back);
        server.ReadIn(back, tmdb);
        server.WritePromised();
        foreach (var user in new[] { server.Alice, server.Bob }) Assert.Equal("Film", server.Saved(user).Movies[back.Id.ToString("N")].MovieName);
        Assert.Empty(server.Saved(server.Alice).PendingTmdb);
        Assert.Equal(["movie:" + tmdb], server.Saved(server.Bob).PendingTmdb.Keys);
    }

    // Jellyfin reports a new file before it has read its age rating, so whoever may not see films without one cannot see it yet.
    // The guard counts for it all the same, also beside a copy they see, and nothing tells them of the file before they see it.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void AUserWhoCannotSeeTheNewFileYetHasTheGuardWhenTheyCan(bool copy)
    {
        using var server = new Server();
        server.WritePromised();
        server.Bob.SetPreference(PreferenceKind.BlockUnratedItems, [nameof(Jellyfin.Data.Enums.UnratedItem.Movie)]);
        var tmdb = Server.NewTmdb();
        var old = server.Film("/films/Film/Film WEBDL.mkv", tmdb);
        var other = server.Film("/films-4k/Film/Film.mkv", copy ? tmdb : Server.NewTmdb());
        server.Guard(server.Bob, old);
        var better = new Movie { Path = "/films/Film/Film Bluray.mkv", Name = "Not to be told", ProviderIds = { ["Tmdb"] = tmdb } };
        lock (server.LockOf(server.Bob))
        {
            server.Remove(old);
            server.Save(better, unseenBy: server.Bob);
            server.Report(better);
            Assert.Equal(server.Told(server.Bob, Guid.NewGuid()), server.Told(server.Bob, better.Id));
        }

        server.WritePromised();
        SpoilerUserResolver.InvalidateUser(server.Bob.Id.ToString("N"));
        Assert.Equal(server.Told(server.Bob, Guid.NewGuid()), server.Told(server.Bob, better.Id));
        Assert.DoesNotContain("Not to be told", server.Told(server.Bob, better.Id));
        Assert.DoesNotContain("the title", server.Told(server.Bob, better.Id));

        server.Unseen.Clear();
        Assert.True(server.Guards(server.Bob, better));
        server.ReadIn(better, tmdb);
        server.WritePromised();
        SpoilerUserResolver.InvalidateUser(server.Bob.Id.ToString("N"));
        Assert.True(server.Guards(server.Bob, better));
        Assert.False(server.Guards(server.Bob, other));
        Assert.Contains("the title", server.Told(server.Bob, better.Id));
        Assert.Contains("true", server.Told(server.Bob, better.Id));
        Assert.Contains("true", server.Told(server.Bob, better.Id, switchOff: true).Split("removed")[1]);
        Assert.False(server.Guards(server.Bob, better));
    }

    // Who takes the film off the titles they wait for means the file they cannot see yet too, and an answer about such a file is
    // the same as about none.
    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public void AGuardSwitchedOffBeforeTheUserCanSeeTheNewFileStaysOff(bool series, bool whileItWaits)
    {
        using var server = new Server();
        server.WritePromised();
        server.Bob.SetPreference(PreferenceKind.BlockUnratedItems, [nameof(Jellyfin.Data.Enums.UnratedItem.Movie), nameof(Jellyfin.Data.Enums.UnratedItem.Series)]);
        var tmdb = Server.NewTmdb();
        BaseItem Make(string path, User? unseenBy = null)
        {
            var title = Title(series);
            (title.Path, title.ProviderIds["Tmdb"]) = (path, tmdb);
            return server.Save(title, unseenBy: unseenBy);
        }

        var old = Make("/a/Title/Title.mkv");
        server.Guard(server.Bob, old);
        server.Remove(old);
        var better = Make("/b/Title/Title.mkv", unseenBy: server.Bob);
        server.Report(better);
        server.WritePromised();
        Assert.Contains(better.Id.ToString("N"), Entries());
        if (whileItWaits) server.OffWhileItWaits(server.Bob, series ? "tv" : "movie", tmdb);
        else Assert.Equal(server.Told(server.Bob, Guid.NewGuid(), switchOff: true), server.Told(server.Bob, better.Id, switchOff: true));
        Assert.Empty(Entries());
        server.Unseen.Clear();
        server.ReadIn(better, tmdb);
        server.WritePromised();
        Assert.Equal(!whileItWaits, server.Guards(server.Bob, better));

        IEnumerable<string> Entries() => server.Saved(server.Bob).Movies.Keys.Concat(server.Saved(server.Bob).Series.Keys);
    }

    // A film with two versions has an entry for each. While one is left the film is there, and nobody waits for it.
    [Fact]
    public void AFilmThatLosesOneOfItsVersionsIsNotWaitedFor()
    {
        using var server = new Server();
        server.WritePromised();
        var tmdb = Server.NewTmdb();
        var (hd, uhd) = (server.Film("/films/Film (2020)/Film (2020) - 1080p.mkv", tmdb), server.Film("/films/Film (2020)/Film (2020) - 2160p.mkv", tmdb));
        server.Guard(server.Alice, hd, uhd);
        server.Remove(hd);
        server.WritePromised();
        Assert.True(server.Guards(server.Alice, uhd));
        Assert.Equal(2, server.Saved(server.Alice).Movies.Count);
        Assert.Empty(server.Saved(server.Alice).PendingTmdb);
    }

    // The same film in another library. One that came after the user guarded the film can be the one they mean, and one they knew
    // then is as they left it.
    [Theory]
    [InlineData("a better file in the same folder", true)]
    [InlineData("a better file in a renamed folder", true)]
    [InlineData("a better file in the same folder, guarded when the copy was there", false)]
    [InlineData("a better file in a renamed folder, guarded when the copy was there", false)]
    [InlineData("deleted", true)]
    [InlineData("deleted, guarded when the copy was there", false)]
    [InlineData("deleted, the copy is there for long", false)]
    public void OnlyACopyTheUserKnewWhenTheyGuardedTheFilmStaysOpen(string happens, bool copyToo)
    {
        using var server = new Server();
        server.WritePromised();
        var tmdb = Server.NewTmdb();
        var film = server.Film("/films/Film/Film WEBDL.mkv", tmdb);
        var copy = server.Film("/films-4k/Film/Film.mkv", tmdb);
        if (!happens.EndsWith("for long")) server.Report(copy);
        server.Guard(server.Alice, film);
        if (happens.Contains("when the copy")) server.Change(server.Alice, state => state.Movies.Values.Single().EnabledAt = DateTime.UtcNow.ToString("o"));
        server.Remove(film);
        Assert.Equal(copyToo, server.Guards(server.Alice, copy));
        server.WritePromised();
        server.ReadIn(copy, tmdb);
        var guarded = new List<Movie> { film };
        if (copyToo) guarded.Add(copy);
        if (!happens.StartsWith("deleted"))
        {
            var better = server.Save(new Movie { Path = happens.Contains("renamed") ? "/films/Film (2020)/Film Bluray.mkv" : "/films/Film/Film Bluray.mkv" });
            better.ProviderIds["Tmdb"] = tmdb;
            server.Report(better);
            Assert.True(server.Guards(server.Alice, better), "reported");
            server.WritePromised();
            server.ReadIn(better, tmdb);
            guarded.Add(better);
        }

        server.WritePromised();
        Assert.Equal(guarded.Select(title => title.Id.ToString("N")), server.Saved(server.Alice).Movies.Keys);
        Assert.Empty(server.Saved(server.Alice).PendingTmdb);
        Assert.Equal(copyToo, server.Guards(server.Alice, copy));
        // The file itself can come back, as with a drive that was away. All that a restart leaves is the entry.
        server.Return(film);
        server.WritePromised();
        Assert.True(server.Guards(server.Alice, film));
    }

    // Jellyfin knows only later which film the new file is, and by then it has a guard of its own: it was added to the library, or
    // the user has pressed the button. Both are one guard, and nothing is left of it once the user switches it off.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void AGuardThatIsSwitchedOffOnTheNewFileDoesNotComeBackWithTheNextOne(bool added)
    {
        using var server = new Server(addsGuards: added);
        server.WritePromised();
        var tmdb = Server.NewTmdb();
        var old = server.Film("/films/Film/Film WEBDL.mkv", tmdb);
        server.Guard(server.Alice, old);
        server.Remove(old);
        server.WritePromised();
        var better = server.Save(new Movie { Name = "Film Bluray", Path = "/films/Film (2020)/Film Bluray.mkv" });
        server.Report(better);
        if (added) server.WriteAdded();
        else server.Change(server.Alice, state => state.Movies[better.Id.ToString("N")] = new() { MovieId = better.Id.ToString("N"), MovieName = better.Name, EnabledAt = DateTime.UtcNow.ToString("o") });
        Assert.Equal(2, server.Saved(server.Alice).Movies.Count);
        server.ReadIn(better, tmdb);
        server.WritePromised();
        Assert.True(server.Guards(server.Alice, better));

        server.Off(server.Alice, better);
        Assert.Empty(server.Saved(server.Alice).Movies);
        server.Remove(better);
        var next = server.Save(new Movie { Path = "/films/Film (2020)/Film Remux.mkv" });
        next.ProviderIds["Tmdb"] = tmdb;
        server.Report(next);
        server.WritePromised();
        if (added) server.WriteAdded();
        Assert.Empty(server.Saved(server.Alice).Movies);
        Assert.False(server.Guards(server.Alice, next));
    }

    // A show is copied to another disk, and the old folder goes in a later scan. What the user decides from then on counts, also
    // when Jellyfin reports the show again, as with every new episode, and when the old folder is back.
    [Fact]
    public void AGuardThatWasSwitchedOffStaysOff()
    {
        using var server = new Server();
        server.WritePromised();
        var tmdb = Server.NewTmdb();
        Series Show(string path)
        {
            var show = server.Save(new Series { Path = path, DateLastRefreshed = DateTime.UtcNow });
            show.ProviderIds["Tmdb"] = tmdb;
            return show;
        }

        var old = Show("/disk1/Show");
        foreach (var user in new[] { server.Alice, server.Bob }) server.Guard(user, old);
        var moved = Show("/disk2/Show");
        server.Report(moved);
        server.Remove(old);
        server.WritePromised();
        foreach (var user in new[] { server.Alice, server.Bob }) Assert.True(server.Guards(user, moved));

        server.Off(server.Alice, moved);
        moved.ProviderIds["Tvdb"] = "1";
        server.ReadIn(moved, tmdb);
        server.WritePromised();
        Assert.False(server.Guards(server.Alice, moved), "reported again");
        server.Return(old);
        server.WritePromised();
        foreach (var show in new[] { old, moved }) Assert.False(server.Guards(server.Alice, show), "the old folder is back");
        Assert.Empty(server.Saved(server.Alice).Series);
        // Who decided nothing has the guard where it was.
        Assert.True(server.Guards(server.Bob, old));
    }

    // The guard of a deleted title waits, and the user can take it off the list of those that do.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void AGuardTheUserNoLongerWaitsForDoesNotComeBack(bool series)
    {
        using var server = new Server();
        server.WritePromised();
        var tmdb = Server.NewTmdb();
        BaseItem Make(string path)
        {
            var title = Title(series);
            (title.Path, title.DateLastRefreshed) = (path, DateTime.UtcNow);
            server.Save(title);
            title.ProviderIds["Tmdb"] = tmdb;
            return title;
        }

        var old = Make("/a/Title/Title.mkv");
        server.Guard(server.Alice, old);
        server.Remove(old);
        server.WritePromised();
        Assert.Single(server.Saved(server.Alice).PendingTmdb);
        server.OffWhileItWaits(server.Alice, series ? "tv" : "movie", tmdb);
        var back = Make("/b/Title/Title.mkv");
        server.Report(back);
        server.WritePromised();
        Assert.False(server.Guards(server.Alice, back));
        server.Return(old);
        Assert.False(server.Guards(server.Alice, old));
    }

    // Two copies guarded one after the other have two entries, and only one of them can wait under the number. Who takes the film
    // off that list means both, and the new files they cannot see yet as well.
    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public void AFilmTheUserNoLongerWaitsForHasNoGuardOfAnotherCopyLeft(bool laterOneFirst, bool cameAlready)
    {
        using var server = new Server();
        server.WritePromised();
        server.Bob.SetPreference(PreferenceKind.BlockUnratedItems, [nameof(Jellyfin.Data.Enums.UnratedItem.Movie)]);
        var tmdb = Server.NewTmdb();
        var (hd, uhd) = (server.Film("/films/Film/Film.mkv", tmdb), server.Film("/films-4k/Film/Film.mkv", tmdb));
        server.Guard(server.Bob, hd, uhd);
        server.Change(server.Bob, state => state.Movies[uhd.Id.ToString("N")].EnabledAt = "2026-01-03T03:04:05Z");
        foreach (var film in laterOneFirst ? new[] { uhd, hd } : [hd, uhd]) server.Remove(film);
        server.WritePromised();
        var better = new Movie { Path = "/films/Film/Film Bluray.mkv", ProviderIds = { ["Tmdb"] = tmdb } };
        if (cameAlready) Comes();
        server.OffWhileItWaits(server.Bob, "movie", tmdb);
        Assert.Empty(server.Saved(server.Bob).Movies);
        if (!cameAlready) Comes();
        server.Unseen.Clear();
        server.ReadIn(better, tmdb);
        server.WritePromised();
        SpoilerUserResolver.InvalidateUser(server.Bob.Id.ToString("N"));
        Assert.False(server.Guards(server.Bob, better));

        void Comes()
        {
            server.Save(better, unseenBy: server.Bob);
            server.Report(better);
            server.WritePromised();
        }
    }

    // A folder is used again for another film, and Jellyfin finds out which one it is only after it has reported it.
    [Fact]
    public void AnotherFilmInTheSameFolderIsNotGuarded()
    {
        using var server = new Server();
        server.WritePromised();
        var tmdb = Server.NewTmdb();
        var old = server.Film("/films/New/Film.mkv", tmdb);
        server.Guard(server.Alice, old);
        server.Remove(old);
        server.WritePromised();
        var other = server.Save(new Movie { Path = "/films/New/Other film.mkv" });
        server.Report(other);
        server.WritePromised();
        Assert.True(server.Guards(server.Alice, other), "it could be the same film");
        server.ReadIn(other, Server.NewTmdb());
        server.WritePromised();
        Assert.False(server.Guards(server.Alice, other));
        Assert.Equal([old.Id.ToString("N")], server.Saved(server.Alice).Movies.Keys);
        // The film itself is still waited for.
        Assert.Equal(["movie:" + tmdb], server.Saved(server.Alice).PendingTmdb.Keys);
    }

    // A backup program holds the file of one user, or the disk is full, just when the guards are written for the new file.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task AGuardThatCouldNotBeWrittenIsWrittenLaterAndNobodyElseWaitsForThat(bool readBefore)
    {
        using var server = new Server();
        server.WritePromised();
        var old = server.Film("/films/Film/Film WEBDL.mkv", null);
        foreach (var user in new[] { server.Alice, server.Bob }) server.Guard(user, old);
        // Nobody has asked for anything of hers since the server started, so what she guards is not known either.
        if (!readBefore) SpoilerUserResolver.InvalidateUser(server.Alice.Id.ToString("N"));
        var better = new Movie { Path = "/films/Film/Film Bluray.mkv" };
        using (new FileStream(server.FileOf(server.Alice), FileMode.Open, FileAccess.Read, FileShare.None))
        {
            server.Remove(old);
            server.Save(better);
            server.Report(better);
            await Until.True(() => server.Saved(server.Bob).Movies.ContainsKey(better.Id.ToString("N")), "the guard of the other user");
            // The pass that wrote it has noted that, too, when the next one is over.
            await Passes(2);
            // His old entry is still there: only that the guards were written tells that his own choice counts now.
            server.Change(server.Bob, state => state.Movies.Remove(better.Id.ToString("N")));
            Assert.False(server.Guards(server.Bob, better), "his own choice");
            // It is tried again and again for her, and that is no news for him.
            await Passes(2);
            Assert.False(server.Guards(server.Bob, better), "his own choice after the next try for her");
            Assert.True(server.Guards(server.Alice, better), "not written");
        }

        Task Passes(int count)
        {
            var before = server.Resolver.Arriving.Decisions;
            return Until.True(() => server.Resolver.Arriving.Decisions >= before + count, "the next tries");
        }

        server.WritePromised();
        Assert.Equal([old.Id.ToString("N"), better.Id.ToString("N")], server.Saved(server.Alice).Movies.Keys);
    }

    [Fact]
    public void AGuardThatCouldNotBeWrittenBecauseTheUsersCouldNotBeListedIsWrittenLater()
    {
        using var server = new Server();
        server.WritePromised();
        var old = server.Film("/films/Film/Film WEBDL.mkv", null);
        foreach (var user in new[] { server.Alice, server.Bob }) server.Guard(user, old);
        server.FailingLists = 3;
        server.Remove(old);
        var better = server.Save(new Movie { Path = "/films/Film/Film Bluray.mkv" });
        server.Report(better);
        server.WritePromised();
        foreach (var user in new[] { server.Alice, server.Bob })
        {
            Assert.True(server.Guards(user, better));
            Assert.Contains(better.Id.ToString("N"), server.Saved(user).Movies.Keys);
        }
    }

    // Reviews and the details of Seerr are asked for by the number of a film, and the guards that are stored name no title with
    // that number until the one of the new file is written.
    [Fact]
    public async Task WhatIsAskedForByTheNumberOfAFilmStaysHiddenUntilItsGuardIsWritten()
    {
        using var server = new Server();
        server.WritePromised();
        var tmdb = Server.NewTmdb();
        var old = server.Film("/films/Film/Film WEBDL.mkv", tmdb);
        server.Guard(server.Alice, old);
        server.Guard(server.Bob, old);
        var better = new Movie { Path = "/films/Film/Film Bluray.mkv" };
        using (new FileStream(server.FileOf(server.Alice), FileMode.Open, FileAccess.Read, FileShare.None))
        {
            server.Remove(old);
            Assert.True(server.HidesReviews(server.Alice, tmdb), "the old one is gone");
            server.Save(better).ProviderIds["Tmdb"] = tmdb;
            server.Report(better);
            await Until.True(() => server.Saved(server.Bob).Movies.ContainsKey(better.Id.ToString("N")), "the guard of the other user");
            SpoilerUserResolver.InvalidateUser(server.Bob.Id.ToString("N"));
            Assert.True(server.HidesReviews(server.Alice, tmdb), "not written");
            Assert.False(server.HidesReviews(server.Alice, Server.NewTmdb()), "another film");
        }

        server.WritePromised();
        foreach (var user in new[] { server.Alice, server.Bob }) Assert.True(server.HidesReviews(user, tmdb), "written");
        server.Off(server.Alice, better);
        Assert.False(server.HidesReviews(server.Alice, tmdb), "switched off");
        Assert.True(server.HidesReviews(server.Bob, tmdb));
    }

    // "Guard what is added to the library" is on, and Bob does not want the guard of this film. A better file is no new film, nor
    // is the same file when it was away. Another film in its folder is one, also if Jellyfin finds that out only later.
    [Theory]
    [InlineData("a better file")]
    [InlineData("the same file")]
    [InlineData("another film")]
    [InlineData("another film, known later")]
    public void OnlyAFilmThatIsNewIsGuardedBecauseItWasAdded(string comes)
    {
        using var server = new Server(addsGuards: true);
        server.WritePromised();
        var tmdb = Server.NewTmdb();
        var old = server.Film("/films/Film/Film WEBDL.mkv", tmdb);
        server.Report(old);
        server.WriteAdded();
        foreach (var user in new[] { server.Alice, server.Bob }) Assert.True(server.Guards(user, old));
        server.Off(server.Bob, old);
        server.Remove(old);
        var film = old;
        if (comes == "the same file")
        {
            server.Return(old);
        }
        else
        {
            film = server.Save(new Movie { Path = "/films/Film/Film Bluray.mkv" });
            server.Report(film);
        }

        server.WritePromised();
        if (comes.EndsWith("later")) server.WriteAdded();

        var isNew = comes.StartsWith("another");
        server.ReadIn(film, isNew ? Server.NewTmdb() : tmdb);
        foreach (var user in new[] { server.Alice, server.Bob }) if (isNew) Assert.True(server.Guards(user, film), "before it is written");
        server.WritePromised();
        server.WriteAdded();
        Assert.True(server.Guards(server.Alice, film));
        Assert.Equal(isNew, server.Guards(server.Bob, film));
        Assert.Equal(isNew ? [film.Id.ToString("N")] : [], server.Saved(server.Bob).Movies.Keys);
    }

    // The folders of a library name the number of each title, and it is moved: Jellyfin removes all titles, saves the new ones and
    // only then reports one after the other. This guard does not wait under its number, as there is another copy.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void ATitleOfALibraryThatHasMovedIsNotOpenBeforeItIsReported(bool series)
    {
        using var server = new Server();
        server.WritePromised();
        var tmdb = Server.NewTmdb();
        BaseItem Saved(string path, string number, bool old = false)
        {
            var title = Title(series);
            (title.Path, title.DateLastRefreshed, title.ProviderIds["Tmdb"]) = (path, old ? DateTime.UtcNow : default, number);
            return server.Save(title);
        }

        var (before, copy) = (Saved($"/disk1/Title [tmdbid={tmdb}]", tmdb, old: true), Saved("/disk3/Title", tmdb, old: true));
        Assert.False(server.Guards(server.Alice, copy));
        // One that was there for a moment.
        var back = Saved("/disk4/Title", tmdb);
        server.Report(back);
        server.Remove(back);
        server.Guard(server.Alice, before);
        server.Remove(before);
        server.WritePromised();
        SpoilerUserResolver.InvalidateUser(server.Alice.Id.ToString("N"));
        Assert.Empty(server.Saved(server.Alice).PendingTmdb);
        var (moved, other) = (Saved($"/disk2/Title [tmdbid={tmdb}]", tmdb), Saved("/disk2/Other", Server.NewTmdb()));
        Assert.True(server.Guards(server.Alice, moved), "saved");
        foreach (var open in new[] { copy, other }) Assert.False(server.Guards(server.Alice, open));
        Assert.False(server.Guards(server.Bob, moved));
        server.Return(back, isReported: false);
        Assert.True(server.Guards(server.Alice, back), "back and saved");

        server.Report(moved);
        Assert.True(server.Guards(server.Alice, moved), "reported");
        server.WritePromised();
        SpoilerUserResolver.InvalidateUser(server.Alice.Id.ToString("N"));
        Assert.True(server.Guards(server.Alice, moved), "written");
        server.Off(server.Alice, moved);
        Assert.False(server.Guards(server.Alice, moved), "switched off");
    }

    // A scan removes two copies of a film. While the server notes that the guards of the first are written, the second goes.
    [Fact]
    public void AFilmThatGoesWhileAnotherIsNotedAsWrittenHandsItsGuardOn()
    {
        using var server = new Server();
        server.WritePromised();
        var tmdb = Server.NewTmdb();
        var (first, second) = (server.Film("/films/Film/Film.mkv", tmdb), server.Film("/films-4k/Film/Film.mkv", tmdb));
        server.Guard(server.Alice, second);
        // Nothing is written for her before the end.
        lock (server.LockOf(server.Alice))
        {
            Assert.False(server.Guards(server.Alice, first));
            var changes = new List<ReplacedFiles.Change>();
            server.Resolver.Arriving.Replaced += changes.Add;
            server.Remove(first);
            server.NoteWritten(changes[0], key: 1, () => server.Remove(second));
            var better = server.Save(new Movie { Path = "/films-4k/Film/Film Remux.mkv", ProviderIds = { ["Tmdb"] = tmdb } });
            Assert.True(server.Guards(server.Alice, better), "saved");
            Assert.False(server.Guards(server.Bob, better));
        }
    }

    // Another film in the folder of an old one, which Jellyfin finds out later, is a new film: also when that is found out while
    // the server notes that the guards of the old one are written for it.
    [Fact]
    public void AnotherFilmIsNewAlsoWhenThatIsFoundOutWhileTheGuardsAreNoted()
    {
        using var server = new Server(addsGuards: true);
        server.WritePromised();
        var old = server.Film("/films/Film/Old.mkv", Server.NewTmdb());
        server.Guard(server.Alice, old);
        var film = new Movie { Path = "/films/Film/New.mkv" };
        lock (server.LockOf(server.Alice))
        {
            var changes = new List<ReplacedFiles.Change>();
            server.Resolver.Arriving.Replaced += changes.Add;
            server.Remove(old);
            server.Report(server.Save(film));
            // Under the number of the old one first, and then under the new one itself.
            server.NoteWritten(changes.Single(change => change.By != null), key: 2, () => server.ReadIn(film, Server.NewTmdb()));
        }

        server.WritePromised();
        server.WriteAdded();
        foreach (var user in new[] { server.Alice, server.Bob }) Assert.Contains(film.Id.ToString("N"), server.Saved(user).Movies.Keys);
    }

    // The old file is back at once and the one that had its guard is gone, all before anything is written: what comes then gets the
    // guard of the one that is gone, which no file of the user names yet.
    [Theory]
    [InlineData("without a number yet")]
    [InlineData("before that, without a number yet")]
    [InlineData("reported")]
    [InlineData("saved")]
    [InlineData("in the place of one more")]
    public void AFilmThatGoesBeforeItsGuardIsWrittenHandsItOnWhenTheOldOneIsBack(string comes)
    {
        using var server = new Server();
        server.WritePromised();
        var tmdb = Server.NewTmdb();
        var old = server.Film("/films/Film/Film.mkv", tmdb);
        server.Guard(server.Alice, old);
        lock (server.LockOf(server.Alice))
        {
            Assert.True(server.Guards(server.Alice, old));
            var film = new Movie { Path = "/films/Film (2020)/Film.mkv" };
            if (comes.StartsWith("before")) Comes(film, null);
            var copy = Comes(new Movie { Path = "/films-4k/Film/Film.mkv" }, tmdb);
            server.Remove(old);
            server.Return(old);
            server.Remove(copy);
            if (comes.StartsWith("in")) server.Remove(Comes(new Movie { Path = "/films-4k/Film/Film Remux.mkv" }, tmdb));
            if (!comes.StartsWith("before")) Comes(film, comes.StartsWith("without") ? null : tmdb, comes != "saved");
            Assert.True(server.Guards(server.Alice, film));
            Assert.False(server.Guards(server.Bob, film));
        }

        Movie Comes(Movie film, string? number, bool isReported = true)
        {
            if (number != null) film.ProviderIds["Tmdb"] = number;
            server.Save(film);
            if (isReported) server.Report(film);
            return film;
        }
    }

    // Somebody asks about a new file before Jellyfin has reported it, and has the answer after that.
    [Fact]
    public void AFilmThatIsReportedWhileItIsAskedAboutIsGuarded()
    {
        using var server = new Server();
        server.WritePromised();
        var tmdb = Server.NewTmdb();
        var (old, other) = (server.Film("/films/Film/Film.mkv", tmdb), server.Film("/films/Other/Other.mkv", Server.NewTmdb()));
        server.Guard(server.Alice, old);
        lock (server.LockOf(server.Alice))
        {
            server.Remove(old);
            // So the library has been read.
            Assert.False(server.Guards(server.Alice, other));
            var better = server.Save(new Movie { Path = "/films/Film/Film Remux.mkv" });
            better.ProviderIds["Tmdb"] = tmdb;
            var isReported = false;
            server.WhileFound(() =>
            {
                server.Report(better);
                isReported = true;
            });
            Assert.True(server.Guards(server.Alice, better));
            Assert.True(isReported);
            Assert.False(server.Guards(server.Bob, better));
        }
    }

    // Two copies go and come back in turn, so each has got the guard of the other: both keep it, whichever is asked about first.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void TwoCopiesThatGoAndComeBackInTurnBothHaveTheGuard(bool firstIsAskedFirst)
    {
        using var server = new Server();
        server.WritePromised();
        var tmdb = Server.NewTmdb();
        var old = server.Film("/films/Film/Film.mkv", tmdb);
        server.Guard(server.Alice, old);
        lock (server.LockOf(server.Alice))
        {
            server.Remove(old);
            var first = Comes("/films-4k/Film/Film.mkv");
            server.Return(old);
            server.Remove(first);
            var second = Comes("/films-3d/Film/Film.mkv");
            server.Remove(second);
            server.Return(first);
            server.Return(second);
            foreach (var film in firstIsAskedFirst ? new[] { first, second } : [second, first])
            {
                Assert.True(server.Guards(server.Alice, film), film.Path);
                Assert.False(server.Guards(server.Bob, film), film.Path);
            }
        }

        Movie Comes(string path)
        {
            var film = server.Save(new Movie { Path = path });
            film.ProviderIds["Tmdb"] = tmdb;
            server.Report(film);
            return film;
        }
    }

    // The library is read for the first time when a scan has begun to remove titles, and goes on doing so.
    [Fact]
    public void ATitleThatGoesWhileTheLibraryIsReadIsNotTakenForOneThatIsThere()
    {
        using var server = new Server();
        server.WritePromised();
        var tmdb = Server.NewTmdb();
        var (guarded, other, _) = (server.Film("/films/Film/Film.mkv", tmdb), server.Film("/films-4k/Film/Film.mkv", tmdb), server.Film("/films-3d/Film/Film.mkv", tmdb));
        server.Guard(server.Alice, guarded);
        server.WhileRead(() => server.Remove(other));
        server.Remove(guarded);
        server.WritePromised();
        SpoilerUserResolver.InvalidateUser(server.Alice.Id.ToString("N"));
        Assert.Empty(server.Saved(server.Alice).PendingTmdb);
        // For Jellyfin it is a new one, with nothing read in.
        other.DateLastRefreshed = default;
        server.Return(other, isReported: false);
        Assert.True(server.Guards(server.Alice, other));
    }

    // A new film whose file is replaced before the guards for it are written is as new as it was: nobody has decided about it.
    [Theory]
    [InlineData("before the seconds are over")]
    [InlineData("and the seconds are over before the next file comes")]
    [InlineData("twice")]
    [InlineData("while a user's file is held")]
    public void ANewFilmReplacedBeforeItsGuardsAreWrittenIsStillNew(string when)
    {
        using var server = new Server(addsGuards: true);
        server.WritePromised();
        var tmdb = Server.NewTmdb();
        Movie Comes(string file)
        {
            var film = server.Save(new Movie { Path = "/films/Film/" + file });
            film.ProviderIds["Tmdb"] = tmdb;
            server.Report(film);
            return film;
        }

        var film = Comes("Film CAM.mkv");
        if (when.StartsWith("while")) WhileHeld(server.WriteAdded);
        server.Remove(film);
        if (when.StartsWith("and")) server.WriteAdded();
        film = Comes("Film WEBDL.mkv");
        if (when == "twice")
        {
            server.Remove(film);
            film = Comes("Film Bluray.mkv");
        }

        server.WritePromised();
        server.WriteAdded();
        foreach (var user in new[] { server.Alice, server.Bob })
        {
            SpoilerUserResolver.InvalidateUser(user.Id.ToString("N"));
            Assert.Contains(film.Id.ToString("N"), server.Saved(user).Movies.Keys);
            Assert.True(server.Guards(user, film));
        }

        // From here on it is an old film.
        server.Off(server.Bob, film);
        server.Remove(film);
        film = Comes("Film Remux.mkv");
        server.WritePromised();
        server.WriteAdded();
        SpoilerUserResolver.InvalidateUser(server.Bob.Id.ToString("N"));
        Assert.True(server.Guards(server.Alice, film));
        Assert.False(server.Guards(server.Bob, film));

        void WhileHeld(Action write)
        {
            server.Change(server.Bob, _ => { });
            using var held = new FileStream(server.FileOf(server.Bob), FileMode.Open, FileAccess.Read, FileShare.None);
            write();
        }
    }

    // The guards of a new film are written for all but one user, whose file cannot be read. For the others it is an old film from
    // then on: who switches the guard off is not given it again with the next file. For the one it stays guarded, and new.
    [Fact]
    public void AFileThatCannotBeReadMakesAReplacedFilmNewForNobodyElse()
    {
        using var server = new Server(addsGuards: true);
        server.WritePromised();
        server.Change(server.Bob, _ => { });
        File.WriteAllText(server.FileOf(server.Bob), "{broken");
        var tmdb = Server.NewTmdb();
        var film = Comes("Film CAM.mkv");
        // The last try as well.
        for (var i = 0; i < 6; i++) server.WriteAdded();
        Assert.True(server.Guards(server.Alice, film));
        server.Off(server.Alice, film);
        foreach (var file in new[] { "Film WEBDL.mkv", "Film Bluray.mkv" })
        {
            server.Remove(film);
            film = Comes(file);
            server.WritePromised();
            server.WriteAdded();
            foreach (var user in new[] { server.Alice, server.Bob }) SpoilerUserResolver.InvalidateUser(user.Id.ToString("N"));
            Assert.Empty(server.Saved(server.Alice).Movies);
            Assert.False(server.Guards(server.Alice, film), file);
            Assert.True(server.Guards(server.Bob, film), file);
        }

        File.WriteAllText(server.FileOf(server.Bob), "{}");
        server.WriteAdded();
        Assert.Equal([film.Id.ToString("N")], server.Saved(server.Bob).Movies.Keys);
        Assert.Empty(server.Saved(server.Alice).Movies);

        Movie Comes(string file)
        {
            var film = server.Save(new Movie { Path = "/films/Film/" + file });
            film.ProviderIds["Tmdb"] = tmdb;
            server.Report(film);
            return film;
        }
    }

    // The list of titles a user waits for has a limit, and deleted titles take no more than half of it: the user could ask for
    // nothing new any more. Over that only the same file is guarded again if it is back.
    [Fact]
    public void AGuardThatNoLongerFitsAmongThoseThatWaitIsNotLost()
    {
        using var server = new Server();
        server.WritePromised();
        var old = server.Film("/films/Film (2020)/Film.mkv", Server.NewTmdb());
        server.Guard(server.Alice, old);
        server.Change(server.Alice, state =>
        {
            for (var i = 0; i < SpoilerPendingService.MaxPendingTmdbPerUser / 2; i++) state.PendingTmdb["tv:x" + i] = new() { MediaType = "tv", TmdbId = "x" + i };
        });
        server.Remove(old);
        server.WritePromised();
        Assert.Equal([old.Id.ToString("N")], server.Saved(server.Alice).Movies.Keys);
        Assert.Equal(SpoilerPendingService.MaxPendingTmdbPerUser / 2, server.Saved(server.Alice).PendingTmdb.Count);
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
