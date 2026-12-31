using System.Linq.Expressions;
using System.Reflection;
using System.Text.Json;
using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services;
using Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks;
using JE.Tests.Features.DetailsProviders;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Moq;

namespace JE.Tests.Features.Seerr;

/// <summary>
/// A film somebody had seen was deleted, they request it again, and it is back ("Requested media goes on the requester's
/// watchlist"). Jellyfin keeps aside what they had of it, gives it back at the end of the film's first read-in, and says so to
/// nobody. Of two states it keeps the one that was played last. The steps here are those of Jellyfin 12.4.
/// </summary>
[Collection("Plugin singleton")]
public class WatchlistTitleIsBackTests
{
    /// <summary>
    /// Holds a thread until the test lets it go on. JE catches what is thrown on its own threads, so a time limit that ran out there
    /// is remembered, and the test asks for it at its end.
    /// </summary>
    private sealed class Gate : IDisposable
    {
        private readonly ManualResetEventSlim _open = new();
        private volatile bool _ranOut;
        public void Opens() => _open.Set();
        public void Holds() => _ranOut |= !_open.Wait(Until.Hang);
        public void WasOpenedInTime() => Assert.False(_ranOut, "a thread was held until the time limit ran out");
        public void Dispose() => _open.Dispose();
    }

    private sealed class Server : IDisposable
    {
        private readonly ApiPluginFixture _plugin = new();
        private readonly User _viewer = new("viewer", "default", "default") { Id = Guid.NewGuid() };
        private readonly IntegrationTransport _seerr;
        private readonly Mock<IUserManager> _users = new();
        private readonly UserTable _database;
        private WatchlistMonitor _monitor;

        public VirtualClock Clock { get; } = new(new DateTimeOffset(2026, 6, 1, 12, 0, 0, TimeSpan.Zero));
        public StoredLibrary Library { get; }
        public Guid Film { get; private set; }

        public Server()
        {
            var config = _plugin.Plugin.Configuration;
            config.JellyseerrEnabled = config.AddRequestedMediaToWatchlist = true;
            config.JellyseerrUrls = "http://seerr.test";
            config.JellyseerrApiKey = "test";
            Library = new(_viewer);
            _database = new UserTable(_viewer);
            _users.Setup(m => m.GetUserById(_viewer.Id)).Returns(_viewer);
            _users.Setup(m => m.GetUsersIds()).Returns(() =>
            {
                WhenAccountsAreRead?.Invoke();
                return [_viewer.Id];
            });
            var u = Expression.Parameter(typeof(IUserManager), "u");
            _users.Setup(Expression.Lambda<Func<IUserManager, IEnumerable<User>>>(Expression.Call(u, typeof(IUserManager).GetMethod("GetUsers", Type.EmptyTypes)!), u)).Returns([_viewer]);
            _seerr = new IntegrationTransport(async (request, _) =>
            {
                if (request.RequestUri!.AbsolutePath == "/api/v1/request") await SaysWhoRequested;
                return Seerr(request);
            });
            _monitor = Start();
        }

        private HttpResponseMessage Seerr(HttpRequestMessage request)
        {
            var viewer = new { id = 27, jellyfinUserId = _viewer.Id.ToString("N") };
            if (request.Method == HttpMethod.Delete)
            {
                IsOnSeerrsList = false;
                return new HttpResponseMessage(System.Net.HttpStatusCode.NoContent);
            }

            if (request.RequestUri!.AbsolutePath == "/api/v1/user") return IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] { viewer } }));
            if (request.RequestUri.AbsolutePath == "/api/v1/request")
                return IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] { new { id = 1, status = 2, type = "movie", media = new { tmdbId = 603, status = 3, status4k = 1 }, requestedBy = viewer } } }));
            WhenSeerrsListIsRead?.Invoke();
            return IntegrationTransport.Response(JsonSerializer.Serialize(new { page = 1, totalPages = 1, results = IsOnSeerrsList ? new[] { new { tmdbId = 603, mediaType = "movie" } } : [] }));
        }

        /// <summary>Seerr says who requested what only after this.</summary>
        public Task SaysWhoRequested { get; set; } = Task.CompletedTask;

        /// <summary>What happens first when all accounts are read, as JE does when it starts and takes up what waited before.</summary>
        public Action? WhenAccountsAreRead { get; set; }

        /// <summary>The viewer has the film on their watchlist in Seerr.</summary>
        public bool IsOnSeerrsList { get; set; }

        /// <summary>What happens while a sync reads that list.</summary>
        public Action? WhenSeerrsListIsRead { get; set; }

        /// <summary>The removal sync has seen the film on both lists, before it was deleted.</summary>
        public void WasOnBothLists()
        {
            (Had.Rating, IsOnSeerrsList) = (10, true);
            _plugin.Core.Manager.SaveWatchlistSyncState(_viewer.Id, new() { Synced = ["movie:603"] });
        }

        public Task SyncsRemovals() => new WatchlistRemovalSyncTask(Library.Manager.Object, _users.Object, Library.WatchStates.Object, _database, _seerr, _plugin.Core.Manager, _plugin.Core.Logger).ExecuteAsync(new Progress<double>(), default);

        public Task SyncsFromSeerr()
        {
            _plugin.Plugin.Configuration.SyncJellyseerrWatchlist = true;
            return new JellyseerrWatchlistSyncTask(Library.Manager.Object, _users.Object, Library.WatchStates.Object, _database, _seerr, _plugin.Core.Manager, _plugin.Core.Logger).ExecuteAsync(new Progress<double>(), default);
        }

        private WatchlistMonitor Start()
        {
            var services = new ServiceCollection().AddSingleton(Library.Manager.Object).AddSingleton(_users.Object).AddSingleton(Library.WatchStates.Object).AddSingleton<IHttpClientFactory>(_seerr)
                .AddSingleton(_plugin.Core.Manager).AddSingleton(_plugin.Core.Logger).AddSingleton<IDbContextFactory<JellyfinDbContext>>(_database).BuildServiceProvider();
            var monitor = ActivatorUtilities.CreateInstance<WatchlistMonitor>(services);
            typeof(WatchlistMonitor).GetProperty("Clock", BindingFlags.Instance | BindingFlags.NonPublic)?.SetValue(monitor, Clock);
            monitor.Initialize();
            return monitor;
        }

        /// <summary>What the viewer had of the film when it was deleted.</summary>
        public UserItemData Had { get; } = new()
        {
            Key = "603", Played = true, PlayCount = 4, LastPlayedDate = StoredLibrary.Seen, PlaybackPositionTicks = 7, IsFavorite = true, AudioStreamIndex = 2, SubtitleStreamIndex = 5,
        };

        /// <summary>The film was deleted: Jellyfin keeps what the viewer had of it under these names.</summary>
        public void KeepsAside(params string[] names) => _database.KeepsAside(_viewer, Had, names);

        /// <summary>A scan finds the film. Jellyfin knows of it what its folder says, and stores it without any time.</summary>
        public void Finds(params string[] ids)
        {
            Film = Library.Add("603");
            foreach (var id in new[] { "Tmdb", "Imdb" }.Except(ids)) Library[Film].ProviderIds.Remove(id);
            Report(added: true);
        }

        /// <summary>The server is stopped and started again.</summary>
        public void Restarts()
        {
            _monitor.Dispose();
            _monitor = Start();
        }

        /// <summary>The scan begins to read the film in, and a source of metadata fails: Jellyfin does not note that it was read in.</summary>
        public void FailsToReadIn()
        {
            Library[Film].DateLastSaved = Clock.GetUtcNow().UtcDateTime;
            Report(added: false);
        }

        /// <summary>The scan reads the film in: it saves it at the start, and at the end with everything it found out.</summary>
        public void ReadsIn()
        {
            Library[Film].DateLastSaved = Clock.GetUtcNow().UtcDateTime;
            Report(added: false);
            (Library[Film].ProviderIds["Tmdb"], Library[Film].ProviderIds["Imdb"]) = ("603", "tt603");
            Library[Film].DateLastRefreshed = Clock.GetUtcNow().UtcDateTime;
            Report(added: false);
        }

        private void Report(bool added)
        {
            Library.Scan(Film);
            var change = new ItemChangeEventArgs { Item = Library.Manager.Object.GetItemById(Film) };
            if (added) Library.Manager.Raise(l => l.ItemAdded += null, Library.Manager.Object, change);
            else Library.Manager.Raise(l => l.ItemUpdated += null, Library.Manager.Object, change);
        }

        /// <summary>
        /// Right after that Jellyfin gives back what it kept. That was played later than anything the film has by now, so it is what stays.
        /// Jellyfin moves it in one step; here the film has it before it is gone from aside, so that JE, which looks aside first and may be
        /// at it on another thread, never finds it in neither place.
        /// </summary>
        public void GivesBack()
        {
            Library.GiveBack(Film, Had);
            if (Had.Rating == 10) _database.Likes([_viewer], [Film]);
            _database.KeepsNothingAside();
        }

        /// <summary>The viewer's account is deleted, with everything Jellyfin kept for it.</summary>
        public void DeletesTheAccount()
        {
            _users.Setup(m => m.GetUserById(_viewer.Id)).Returns((User?)null);
            _database.KeepsNothingAside();
        }

        /// <summary>A film that has been in the library for long.</summary>
        public void HasHadForLong() => Film = Library.Add("603");

        /// <summary>Jellyfin refreshes the film, and JE is through with the report.</summary>
        public Task Refreshes()
        {
            Library[Film].DateLastSaved = Library[Film].DateLastRefreshed = Clock.GetUtcNow().UtcDateTime;
            Library.Scan(Film);
            return Reported(Library.Manager.Object.GetItemById(Film)!, "ItemUpdated");
        }

        private Task Reported(BaseItem film, string what)
            => (Task)typeof(WatchlistMonitor).GetMethod("ProcessItemForWatchlist", BindingFlags.Instance | BindingFlags.NonPublic)!.Invoke(_monitor, [new ItemChangeEventArgs { Item = film }, what])!;

        /// <summary>JE keeps something for the viewer already. When it starts it looks at those accounts only.</summary>
        public void IsKnown() => _plugin.Core.Manager.SaveWatchlistSyncState(_viewer.Id, new());

        /// <summary>The viewer clicks on the heart of the film, or takes the film off the watchlist.</summary>
        public void Clicks(bool heart)
        {
            if (heart) Library.Saving(Film, UserDataSaveReason.UpdateUserRating, state => state.IsFavorite = !state.IsFavorite)();
            else Library.Rate(Film, null);
        }

        /// <summary>JE has saved something, or waits for time to pass.</summary>
        public Task HasSavedOrWaits() => Until.True(() => Library.StatesSaved > 0 || Clock.Due.Length > 0, "JE saves the film's state or waits");

        public void Reviews(double stars)
        {
            var reviews = ReviewRatingMirrorTests.ReviewsOf(_viewer, _plugin, Library, database: _database);
            reviews.Clock = Clock;
            reviews.UpsertReview("movie", "603", new() { Content = "Seen", Rating = stars });
        }

        /// <summary>Time goes on, from one look to the next, until this is so.</summary>
        /// <returns>How long that took.</returns>
        public async Task<TimeSpan> WaitsUntil(Func<bool> condition, string what)
        {
            var start = Clock.GetUtcNow();
            await Until.True(() =>
            {
                if (condition()) return true;
                if (Clock.Due is [var next, ..]) Clock.Advance(next - Clock.GetUtcNow());
                return false;
            }, what);
            return Clock.GetUtcNow() - start;
        }

        /// <summary>Time goes on until the film has this rating (10 is the watchlist).</summary>
        public Task<TimeSpan> UntilRated(double rating) => WaitsUntil(() => Has.Rating == rating, $"the film is rated {rating}");

        /// <summary>A scan finds a film and reads it in, and JE is through with each of the three reports before the next.</summary>
        public async Task Adds(string tmdb)
        {
            var film = Library.Manager.Object.GetItemById(Library.Add(tmdb));
            foreach (var what in new[] { "ItemAdded", "ItemUpdated", "ItemUpdated" }) await Reported(film!, what);
        }

        /// <summary>The films that wait, as they are noted for a restart.</summary>
        public int Noted => _plugin.Core.Manager.GetProcessedWatchlistItems(_viewer.Id).Waiting.Count;

        /// <summary>JE has dealt with the request: the film does not go on the watchlist because of it any more.</summary>
        public bool IsDealtWith => _plugin.Core.Manager.GetProcessedWatchlistItems(_viewer.Id).Items.Count > 0;
        public int DatabaseReads => _database.Reads;
        public ApiPluginFixture Plugin => _plugin;
        public bool OnlyOnce { set => _plugin.Plugin.Configuration.PreventWatchlistReAddition = value; }

        public (bool Played, int Count, DateTime? Day, long Position, bool Heart, int? Audio, double? Rating) Has
            => Library[Film].UserData!.Select(row => (row.Played, row.PlayCount, row.LastPlayedDate, row.PlaybackPositionTicks, row.IsFavorite, row.AudioStreamIndex, row.Rating)).SingleOrDefault();

        public void Dispose()
        {
            _monitor.Dispose();
            _seerr.Dispose();
            _plugin.Dispose();
        }
    }

    // JE's save waits for the database while Jellyfin gives back what the viewer had: it had read the empty state before.
    [Fact]
    public async Task WhatTheViewerHadIsNotWrittenAwayWhenItIsGivenBackAtThatMoment()
    {
        using var server = new Server();
        server.KeepsAside("603", "tt603");
        server.Finds();
        var isBack = false;
        server.Library.WhileASaveWaits = _ => { server.GivesBack(); isBack = true; };

        server.ReadsIn();
        await server.HasSavedOrWaits();
        if (!isBack) server.GivesBack();
        server.Clock.Advance(TimeSpan.FromSeconds(3));
        await Until.True(() => server.Has.Rating == 10, "the film is on the watchlist");

        Assert.Equal((true, 4, StoredLibrary.Seen, 7, true, 2, 10), server.Has);
    }

    // The folder names the film, so JE knows it before it is read in. A review that is saved later is JE's next save of the state.
    [Fact]
    public async Task TheFilmGoesOnTheWatchlistWithWhatTheViewerHadAndAReviewKeepsIt()
    {
        using var server = new Server();
        server.KeepsAside("603", "tt603");
        server.Finds("Tmdb");
        await server.HasSavedOrWaits();
        server.ReadsIn();
        server.GivesBack();
        server.Clock.Advance(TimeSpan.FromSeconds(3));
        server.Reviews(4);

        Assert.Equal((true, 4, StoredLibrary.Seen, 7, true, 2, 8), server.Has);
    }

    // The folder has the TMDB number, and Jellyfin kept what the viewer had under the IMDb id alone, which it finds out at the read-in.
    [Fact]
    public async Task WhatIsKeptUnderANameTheFilmDoesNotHaveYetIsWaitedForToo()
    {
        using var server = new Server();
        server.KeepsAside("tt603");
        server.Finds("Tmdb");
        await server.HasSavedOrWaits();
        Assert.Equal(0, server.Library.StatesSaved);
        server.ReadsIn();
        server.GivesBack();
        await server.UntilRated(10);

        Assert.Equal((true, 4, StoredLibrary.Seen, 7, true, 2, 10), server.Has);
    }

    // Nobody waits for nothing: not for a film the viewer never had, nor because of another one that was deleted.
    [Theory]
    [InlineData]
    [InlineData("604", "tt604")]
    [InlineData("604")]
    public async Task AFilmTheViewerNeverHadIsOnTheWatchlistAtOnce(params string[] another)
    {
        using var server = new Server();
        server.KeepsAside(another);
        server.Finds("Tmdb");
        await Until.True(() => server.Has.Rating == 10 || server.Clock.Due.Length > 0, "the film is on the watchlist, or waits");

        Assert.Equal(10, server.Has.Rating);
        Assert.Equal(0, server.Noted);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task TheFilmGoesOnTheWatchlistAlsoAfterARestartInBetween(bool onlyOnce)
    {
        using var server = new Server();
        server.OnlyOnce = onlyOnce;
        server.KeepsAside("603", "tt603");
        server.Finds();
        server.ReadsIn();
        await Until.True(() => server.Noted == 1, "the film is noted as one that waits");
        server.GivesBack();
        server.Restarts();
        await server.UntilRated(10);

        Assert.Equal((true, 4, StoredLibrary.Seen, 7, true, 2, 10), server.Has);
        await Until.True(() => server.Noted == 0, "the note is gone");
    }

    // Whether requested films go on the watchlist is in the settings file, and that cannot be read after the restart.
    [Fact]
    public async Task AFilmWaitsOnWhileTheSettingsCannotBeRead()
    {
        using var server = new Server();
        server.KeepsAside("603", "tt603");
        server.Finds();
        server.ReadsIn();
        await Until.True(() => server.Noted == 1, "the film is noted as one that waits");
        server.GivesBack();
        var settings = server.Plugin.Plugin.Configuration;
        server.Plugin.SettingsCannotBeRead();
        server.Restarts();
        var start = server.Clock.GetUtcNow();
        await server.WaitsUntil(() => server.Clock.GetUtcNow() - start > TimeSpan.FromMinutes(5), "some looks later");
        Assert.Equal((1, null), (server.Noted, server.Has.Rating));

        server.Plugin.InForce(settings);
        await server.UntilRated(10);
        await Until.True(() => server.Noted == 0, "the note is gone");
    }

    // The rating and the watchlist are one number in Jellyfin. JE's mark is not worth the stars somebody gave.
    [Fact]
    public async Task StarsTheViewerGaveAreNotWrittenOver()
    {
        using var server = new Server();
        server.Had.Rating = 3;
        server.KeepsAside("603", "tt603");
        server.Finds();
        server.ReadsIn();
        await Until.True(() => server.Noted == 1, "the film is noted as one that waits");
        server.GivesBack();
        await server.WaitsUntil(() => server.Noted == 0, "the film does not wait any more");

        Assert.Equal((true, 4, StoredLibrary.Seen, 7, true, 2, 3), server.Has);
    }

    // Something else that was deleted could be this film for all JE knows, and the read-in that would tell never ends.
    [Fact]
    public async Task AFilmThatIsNeverReadInDoesNotWaitForEver()
    {
        using var server = new Server();
        server.KeepsAside("tt999");
        server.Finds("Tmdb");
        await server.HasSavedOrWaits();
        server.FailsToReadIn();

        Assert.InRange(await server.UntilRated(10), TimeSpan.FromMinutes(60), TimeSpan.FromMinutes(75));
    }

    [Fact]
    public async Task AMarkThatCouldNotBeSavedAfterTheWaitIsTriedAgain()
    {
        using var server = new Server();
        server.KeepsAside("603", "tt603");
        server.Finds();
        server.ReadsIn();
        await Until.True(() => server.Noted == 1, "the film is noted as one that waits");
        server.GivesBack();
        server.Library.WhileASaveWaits = _ => throw new InvalidOperationException("database is locked");
        await server.UntilRated(10);

        Assert.Equal((true, 4, StoredLibrary.Seen, 7, true, 2, 10), server.Has);
        Assert.Equal(2, server.Library.StatesSaved);
    }

    // Whoever reviews the film in the second in which it is back: their stars are the later word, and nothing else is lost.
    [Fact]
    public async Task AReviewWrittenBeforeJellyfinHasGivenBackKeepsWhatTheViewerHad()
    {
        using var server = new Server();
        server.Had.Rating = 6;
        server.KeepsAside("603", "tt603");
        server.Finds("Tmdb");
        server.Reviews(4);
        server.ReadsIn();
        server.GivesBack();
        await server.UntilRated(8);

        Assert.Equal((true, 4, StoredLibrary.Seen, 7, true, 2, 8), server.Has);
    }

    // A scan that adds a whole library reports each title three times. A requested one is asked for at each report, unless a title
    // goes on the watchlist only once: whether something is aside, its state, and for the save the state twice more.
    [Theory]
    [InlineData(true, 1, 3)]
    [InlineData(false, 3, 5)]
    public async Task ManyNewFilmsCostTheDatabaseNothingAndARequestedOneNextToNothing(bool onlyOnce, int databaseReads, int libraryReads)
    {
        using var server = new Server();
        server.OnlyOnce = onlyOnce;
        server.KeepsAside("604", "tt604");
        for (var film = 0; film < 2000; film++) await server.Adds(film == 1000 ? "603" : (10_000 + film).ToString());

        Assert.Equal(1, server.Library.StatesSaved);
        Assert.Equal(databaseReads, server.DatabaseReads);
        Assert.Equal(libraryReads, server.Library.Reads.Count);
    }

    // The film was on both watchlists and is back, but nobody's list has it here until Jellyfin has given back what they had, and what
    // Jellyfin remembers can be from before that. The removal sync took it for one the viewer had taken off, and deleted it in Seerr.
    [Theory]
    [InlineData("before Jellyfin gives back")]
    [InlineData("while the lists are read")]
    [InlineData("after it, with the empty state remembered")]
    public async Task AFilmThatIsBackStaysOnTheWatchlistInSeerr(string when)
    {
        using var server = new Server();
        server.WasOnBothLists();
        server.KeepsAside("603", "tt603");
        server.Finds("Tmdb");
        await server.HasSavedOrWaits();
        Assert.Null(server.Library.Kept(server.Film).Rating);
        if (when == "while the lists are read") server.WhenSeerrsListIsRead = () => { server.WhenSeerrsListIsRead = null; server.GivesBack(); };
        if (when == "after it, with the empty state remembered") server.GivesBack();
        await server.SyncsRemovals();
        Assert.True(server.IsOnSeerrsList);

        // What the viewer does take off is still taken off there.
        if (when == "before Jellyfin gives back") server.GivesBack();
        server.Library.Rate(server.Film, null);
        await server.SyncsRemovals();
        Assert.False(server.IsOnSeerrsList);
    }

    // The film is back on their watchlist, and they take it off at once, while JE still finds out whether it has to put it there: it asks
    // Seerr who requested it, which can take long, and looks again some seconds after Jellyfin has given back. JE put it back on the list,
    // and so it stayed on the one in Seerr too.
    [Theory]
    [InlineData("while JE asks Seerr", null)]
    [InlineData("before JE looks again", 1.0)]
    [InlineData("before the film is refreshed once more", null)]
    public async Task AFilmTakenOffTheWatchlistRightAfterItIsBackStaysOffHereAndInSeerr(string when, double? mark)
    {
        using var server = new Server();
        var answer = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        if (when == "while JE asks Seerr") server.SaysWhoRequested = answer.Task;
        server.WasOnBothLists();
        server.KeepsAside("603", "tt603");
        server.Finds();
        server.ReadsIn();
        if (when != "while JE asks Seerr") await Until.True(() => server.Noted == 1, "the film is noted as one that waits");
        server.GivesBack();
        server.Library.Rate(server.Film, mark);
        answer.SetResult();
        if (when == "before the film is refreshed once more") await server.Refreshes();
        await server.WaitsUntil(() => server.IsDealtWith && server.Noted == 0, "JE has dealt with the request");

        Assert.Equal(mark, server.Has.Rating);
        await server.SyncsRemovals();
        Assert.False(server.IsOnSeerrsList);
    }

    // Jellyfin has stored that they took it off, and says so when JE has asked for the last time and does not listen to the save yet.
    [Fact]
    public async Task AFilmTakenOffTheWatchlistInTheMomentJePutsItThereStaysOff()
    {
        using var server = new Server();
        var answer = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        server.SaysWhoRequested = answer.Task;
        server.WasOnBothLists();
        server.KeepsAside("603", "tt603");
        server.Finds();
        server.ReadsIn();
        server.GivesBack();
        using Gate begins = new(), isSaid = new();
        server.Library.WatchStates.SetupAdd(d => d.UserDataSaved += It.IsAny<EventHandler<UserDataSaveEventArgs>>()).Callback(() =>
        {
            begins.Opens();
            isSaid.Holds();
        });
        server.Library.BeforeItIsSaid = () =>
        {
            answer.SetResult();
            begins.Holds();
        };
        server.Library.Rate(server.Film, null);
        isSaid.Opens();
        await Until.True(() => server.IsDealtWith, "JE has dealt with the request");

        begins.WasOpenedInTime();
        isSaid.WasOpenedInTime();
        Assert.Null(server.Has.Rating);
    }

    [Fact]
    public async Task AFilmTheViewerPutsOnTheWatchlistAndTakesOffAgainWhileItWaitsStaysOff()
    {
        using var server = new Server();
        server.KeepsAside("603", "tt603");
        server.Finds();
        server.ReadsIn();
        await Until.True(() => server.Noted == 1, "the film is noted as one that waits");
        server.GivesBack();
        server.Library.Rate(server.Film, 10);
        server.Library.Rate(server.Film, null);
        await server.WaitsUntil(() => server.Noted == 0, "the film does not wait any more");

        Assert.Null(server.Has.Rating);
    }

    // Jellyfin says the same of a click on the heart as of one on the watchlist, and this film was not on it.
    [Fact]
    public async Task AFilmWhoseHeartIsClickedWhileItWaitsGoesOnTheWatchlist()
    {
        using var server = new Server();
        server.KeepsAside("603", "tt603");
        server.Finds();
        server.ReadsIn();
        await Until.True(() => server.Noted == 1, "the film is noted as one that waits");
        server.GivesBack();
        server.Clicks(heart: true);
        await server.UntilRated(10);

        Assert.Equal((true, 4, StoredLibrary.Seen, 7, false, 2, 10), server.Has);
    }

    // Two events of the film come close together. JE is at the older one when the newer one finds out whether the film was on their
    // watchlist, and Jellyfin gives back and they click before it goes on with the older one.
    [Theory]
    [InlineData(true, 10.0)]
    [InlineData(false, null)]
    public async Task AClickWhileJeIsAtTwoEventsOfAFilmIsTakenForWhatItIs(bool heart, double? stays)
    {
        using var server = new Server();
        if (!heart) server.WasOnBothLists();
        server.KeepsAside("603", "tt603");
        using var goesOn = new Gate();
        var looks = 0;
        server.Library.Manager.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<User>())).Returns((Guid film, User _) =>
        {
            if (Interlocked.Increment(ref looks) == 1) goesOn.Holds();
            return server.Library.Manager.Object.GetItemById(film);
        });
        server.HasHadForLong();
        var older = server.Refreshes();
        await Until.True(() => Volatile.Read(ref looks) == 1, "JE is at the older event");
        await server.Refreshes();
        Assert.Equal(1, server.Noted);

        server.GivesBack();
        server.Clicks(heart);
        goesOn.Opens();
        await older;
        await server.WaitsUntil(() => server.Noted == 0, "nothing waits any more");

        goesOn.WasOpenedInTime();
        Assert.Equal(stays, server.Has.Rating);
    }

    // JE starts, and takes up what waited before in the background. Meanwhile a film comes back and waits too, so that JE finds it there.
    [Theory]
    [InlineData(true, false, 10.0)]
    [InlineData(false, true, null)]
    public async Task AClickWhileJeStartsIsTakenForWhatItIs(bool heart, bool isBefore, double? stays)
    {
        using var server = new Server();
        if (heart) server.IsKnown();
        else server.WasOnBothLists();
        server.KeepsAside("603", "tt603");
        using var goesOn = new Gate();
        server.WhenAccountsAreRead = goesOn.Holds;
        server.Restarts();
        server.Finds();
        server.ReadsIn();
        await Until.True(() => server.Noted == 1, "the film is noted as one that waits");
        server.GivesBack();
        if (isBefore) server.Clicks(heart);
        server.Clock.Advance(TimeSpan.FromSeconds(1));
        goesOn.Opens();
        await server.Clock.Waiting(2);
        if (!isBefore) server.Clicks(heart);
        await server.WaitsUntil(() => server.Noted == 0, "nothing waits any more");

        goesOn.WasOpenedInTime();
        Assert.Equal(stays, server.Has.Rating);
    }

    [Fact]
    public async Task AFilmThatWaitedBeforeAStartAndIsTakenOffBeforeJeTakesItUpStaysOff()
    {
        using var server = new Server();
        server.WasOnBothLists();
        server.KeepsAside("603", "tt603");
        server.Finds();
        server.ReadsIn();
        await Until.True(() => server.Noted == 1, "the film is noted as one that waits");
        using var goesOn = new Gate();
        server.WhenAccountsAreRead = goesOn.Holds;
        server.Restarts();
        server.GivesBack();
        server.Clicks(heart: false);
        server.Clock.Advance(TimeSpan.FromSeconds(1));
        goesOn.Opens();
        await server.WaitsUntil(() => server.Noted == 0, "nothing waits any more");

        goesOn.WasOpenedInTime();
        Assert.Null(server.Has.Rating);
    }

    // JE has not looked at the film once: Seerr takes its time to say who requested it. Jellyfin says the same of the heart as of the
    // watchlist, and nobody can have taken off a film that is new.
    [Theory]
    [InlineData("new", 1)]
    [InlineData("new", 2)]
    [InlineData("back, and was not on it", 1)]
    [InlineData("back, and was on it", 1)]
    public async Task AFilmWhoseHeartIsClickedBeforeJeHasLookedGoesOnTheWatchlist(string film, int clicks)
    {
        using var server = new Server();
        var answer = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        server.SaysWhoRequested = answer.Task;
        if (film == "back, and was on it") server.WasOnBothLists();
        if (film != "new") server.KeepsAside("603", "tt603");
        server.Finds();
        server.ReadsIn();
        for (var click = 0; click < clicks; click++) server.Clicks(heart: true);
        answer.SetResult();
        if (film != "new")
        {
            await Until.True(() => server.Noted == 1 || server.IsDealtWith, "JE has looked at the film");
            server.GivesBack();
        }

        await server.WaitsUntil(() => server.IsDealtWith && server.Noted == 0, "JE has dealt with the request");
        Assert.Equal(10, server.Has.Rating);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ANewFilmPutOnTheWatchlistAndTakenOffAgainBeforeJeHasLookedStaysOff(bool heart)
    {
        using var server = new Server();
        var answer = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        server.SaysWhoRequested = answer.Task;
        server.Finds();
        server.ReadsIn();
        server.Library.Rate(server.Film, 10);
        server.Clicks(heart: false);
        if (heart) server.Clicks(heart: true);
        answer.SetResult();
        await Until.True(() => server.IsDealtWith, "JE has dealt with the request");

        Assert.Null(server.Has.Rating);
    }

    // A player saves the film each time JE does, until JE gives up and puts back what the player saved. That is nobody's choice.
    [Fact]
    public async Task AMarkThatWasLeftOutBecauseOfAPlayerIsMadeLater()
    {
        using var server = new Server();
        server.KeepsAside("603", "tt603");
        server.Finds();
        server.ReadsIn();
        await Until.True(() => server.Noted == 1, "the film is noted as one that waits");
        server.GivesBack();
        var plays = 0;
        void Plays(Guid film)
        {
            plays++;
            server.Library.Saving(film, UserDataSaveReason.PlaybackProgress, state => (state.Rating, state.PlaybackPositionTicks) = (null, 100 + plays))();
            if (plays < 3) server.Library.WhileASaveWaits = Plays;
        }

        server.Library.WhileASaveWaits = Plays;
        await server.UntilRated(10);

        Assert.Equal(3, plays);
    }

    // They had the film in 4K too, and that copy was deleted: what they had of it stays aside. For ten minutes after each refresh of
    // the copy that is still there nobody can tell that it is not for this one.
    [Fact]
    public async Task AFilmThatIsOnTheWatchlistDoesNotWaitAndIsNotPutBackOnIt()
    {
        using var server = new Server();
        server.OnlyOnce = false;
        server.HasHadForLong();
        server.Library.Rate(server.Film, 10);
        server.KeepsAside("603", "tt603");
        await server.Refreshes();
        var waited = server.Noted;
        server.Library.Rate(server.Film, null);
        await server.WaitsUntil(() => server.Noted == 0, "nothing waits any more");

        Assert.Null(server.Has.Rating);
        Assert.Equal(0, waited);
    }

    [Fact]
    public async Task NothingIsSavedForAnAccountThatIsDeletedWhileItsFilmWaits()
    {
        using var server = new Server();
        server.KeepsAside("603", "tt603");
        server.Finds();
        server.ReadsIn();
        await Until.True(() => server.Noted == 1, "the film is noted as one that waits");
        server.DeletesTheAccount();
        await server.WaitsUntil(() => server.Noted == 0, "nothing waits any more");

        Assert.Equal(0, server.Library.StatesSaved);
    }

    // Half a star is a 1 in Jellyfin, and so is a title that was taken off the watchlist. The review tells which it is.
    [Theory]
    [InlineData("the monitor")]
    [InlineData("the sync")]
    public async Task HalfAStarFromAReviewIsNotWrittenOver(string who)
    {
        using var server = new Server();
        server.HasHadForLong();
        server.Reviews(0.5);
        Assert.Equal(1, server.Has.Rating);
        server.IsOnSeerrsList = true;
        await (who == "the sync" ? server.SyncsFromSeerr() : server.Refreshes());

        Assert.Equal(1, server.Has.Rating);
    }
}
