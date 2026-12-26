using System.Linq.Expressions;
using System.Reflection;
using System.Text.Json;
using System.Web;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services;
using Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Moq;

namespace JE.Tests.Features.Seerr;

/// <summary>
/// What the background work reads from Seerr about one requested film: from which of its addresses, how far down a list, and
/// whether a cancelled run waits for it.
/// </summary>
[Collection("Plugin singleton")]
public class SeerrListReadsTests
{
    private const int Film = 603;

    /// <summary>A Seerr with one user, who asked for the film before everybody else asked for anything.</summary>
    private sealed class Lab : IDisposable
    {
        private readonly ApiPluginFixture plugin = new();
        private readonly User viewer = new("viewer", "default", "default") { Id = Guid.NewGuid() };
        private readonly BaseItem film;
        private readonly string kind;
        private readonly UserItemData state;
        private readonly Mock<ILibraryManager> library = new();
        private readonly Mock<IUserManager> users = new();
        private readonly Mock<IUserDataManager> data = new();
        private readonly IntegrationTransport seerr;
        /// <summary>Requests made by others after the viewer's.</summary>
        public int LaterRequests { get; init; }
        /// <summary>Requests made by others before the viewer's.</summary>
        public int EarlierRequests { get; init; }
        /// <summary>Seerr fails when it is asked for the requests from this one on.</summary>
        public int FailsFrom { get; init; } = int.MaxValue;
        /// <summary>How many of the newest of them are by Seerr accounts that nobody in Jellyfin has.</summary>
        public int WithoutJellyfin { get; init; }
        /// <summary>The addresses that got a write, with what it was.</summary>
        public List<string> Writes { get; } = [];
        /// <summary>Called for a write before it is answered.</summary>
        public Func<CancellationToken, Task> OnWrite { get; set; } = _ => Task.CompletedTask;
        public bool OnJellyfinsList { get => state.Likes == true; set => state.Likes = value ? true : null; }
        /// <summary>Whether the viewer has the film on their list in Seerr. A write puts it there.</summary>
        public bool OnSeerrsList { get; set; }
        /// <summary>The most requests Seerr gives at a time, whatever it is asked for.</summary>
        public int MostAtOnce { get; init; } = int.MaxValue;
        /// <summary>Seerr found the film years ago and closed the request; else it still waits for it.</summary>
        public bool HereLongAgo { get; set; }
        /// <summary>Seerr had the film and noticed that it was gone.</summary>
        public bool Gone { get; init; }
        /// <summary>It was gone, and somebody else has asked for it since.</summary>
        public bool AskedForAgain { get; init; }
        /// <summary>An older Seerr, which does not close a request when the film is there.</summary>
        public bool RequestsStayOpen { get; init; }
        /// <summary>The viewer asked for the 4K version, and only the normal one is there.</summary>
        public bool OnlyTheOtherQualityIsHere { get; init; }
        /// <summary>An administrator declined the request.</summary>
        public bool Declined { get; set; }
        /// <summary>The viewer may not see the title, as an account that blocks unrated titles before the rating is there.</summary>
        public bool Hidden { get; set; }
        /// <summary>The answer to a write on the list in Seerr.</summary>
        public int WriteStatus { get; init; } = 201;
        /// <summary>Whose removals are copied to the other list.</summary>
        public string RemovalsFrom { init => plugin.Plugin.Configuration.WatchlistRemovalSync = value; }
        /// <summary>Somebody else in Jellyfin has requested the film too.</summary>
        public bool AskedForByTwo { get; init; }
        public bool OnTheOthersList => othersState.Likes == true;
        private readonly User other = new("other", "default", "default") { Id = Guid.NewGuid() };
        private readonly UserItemData othersState = new() { Key = "film" };
        /// <summary>The setting that a title JE has put on the list once is not put there again.</summary>
        public bool OnlyOnce { init => plugin.Plugin.Configuration.PreventWatchlistReAddition = value; }
        private readonly WatchlistMonitor monitor;

        public Lab(string addresses, bool liked = false, bool played = false, bool series = false)
        {
            film = series ? new Series() : new Movie();
            kind = series ? "tv" : "movie";
            (film.Id, film.Name, film.ProviderIds) = (Guid.NewGuid(), "Film", new() { ["Tmdb"] = Film.ToString() });
            state = new UserItemData { Key = "film", Likes = liked, Played = played };
            var config = plugin.Plugin.Configuration;
            config.JellyseerrEnabled = config.SyncJellyfinWatchlistToSeerr = config.SyncJellyseerrWatchlist = config.AddRequestedMediaToWatchlist = config.AutoRequestRemovalEnabled = true;
            config.PreventWatchlistReAddition = true;
            config.JellyseerrUrls = addresses;
            config.JellyseerrApiKey = "test";
            library.Holds([film]);
            library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), viewer)).Returns((Guid id, User _) => id == film.Id && !Hidden ? film : null);
            library.Setup(l => l.GetItemById<BaseItem>(film.Id, other)).Returns(film);
            var u = Expression.Parameter(typeof(IUserManager), "u");
            users.Setup(Expression.Lambda<Func<IUserManager, IEnumerable<User>>>(Expression.Call(u, typeof(IUserManager).GetMethod("GetUsers", Type.EmptyTypes)!), u)).Returns([viewer]);
            users.Setup(m => m.GetUserById(viewer.Id)).Returns(viewer);
            users.Setup(m => m.GetUserById(other.Id)).Returns(other);
            data.Setup(d => d.GetUserData(viewer, film)).Returns(state);
            data.Setup(d => d.GetUserData(other, film)).Returns(othersState);
            data.AnswersBatches();
            seerr = new IntegrationTransport(Answer);
            monitor = new WatchlistMonitor(library.Object, users.Object, data.Object, seerr, plugin.Core.Manager, plugin.Core.Logger);
        }

        private async Task<HttpResponseMessage> Answer(HttpRequestMessage request, CancellationToken ct)
        {
            var uri = request.RequestUri!;
            if (uri.Host == "down.test") throw new HttpRequestException(HttpRequestError.ConnectionError, "Connection refused (down.test:80)");
            if (request.Method != HttpMethod.Get)
            {
                Writes.Add($"{request.Method} {uri.Host}{uri.AbsolutePath}");
                await OnWrite(ct);
                if (uri.AbsolutePath == "/api/v1/watchlist" && WriteStatus == 201) OnSeerrsList = true;
                return request.Method == HttpMethod.Delete ? new HttpResponseMessage(System.Net.HttpStatusCode.NoContent)
                    : IntegrationTransport.Response($"{{\"id\":1,\"tmdbId\":{Film}}}", WriteStatus);
            }

            if (uri.AbsolutePath == "/api/v1/user") return IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] { new { id = 27, jellyfinUserId = viewer.Id.ToString("N") } } }));
            if (uri.AbsolutePath != "/api/v1/request")
                return IntegrationTransport.Response("{\"page\":1,\"totalPages\":1,\"results\":[" + (OnSeerrsList ? $"{{\"tmdbId\":{Film},\"mediaType\":\"movie\"}}" : "") + "]}");
            var query = HttpUtility.ParseQueryString(uri.Query);
            if (int.Parse(query["skip"] ?? "0") >= FailsFrom) return IntegrationTransport.Response("{\"message\":\"Unable to retrieve requests\"}", 500);
            // The viewer may see everybody's requests, so Seerr leaves the others' out only when it is told to.
            var rows = Enumerable.Range(0, LaterRequests).Select(n => Row(5000 - n, 9000 + n, 28, n < WithoutJellyfin ? null : Guid.NewGuid())).Append(ViewersRow())
                .Concat(Enumerable.Repeat(Row(0, Film, 29, other.Id, kind, status: 3), AskedForByTwo ? 1 : 0))
                .Concat(Enumerable.Range(0, EarlierRequests).Select(n => Row(-n, 19000 + n, 28, Guid.NewGuid())))
                .Where(row => query["requestedBy"] is not { } by || by == row.By.ToString()).ToList();
            return IntegrationTransport.Response(JsonSerializer.Serialize(new
            {
                pageInfo = new { results = rows.Count },
                results = rows.Skip(int.Parse(query["skip"] ?? "0")).Take(Math.Min(MostAtOnce, int.Parse(query["take"]!))).Select(row => row.Json),
            }));
        }

        private (int By, object Json) ViewersRow() => Row(1, Film, 27, viewer.Id, kind,
            request: Declined ? 3 : HereLongAgo && !RequestsStayOpen ? 5 : 2,
            status: Gone ? 7 : OnlyTheOtherQualityIsHere || (HereLongAgo && !AskedForAgain) ? 5 : 3,
            status4k: OnlyTheOtherQualityIsHere ? 3 : 1);

        // Seerr gives every title a day on which it was added, before it is there too: that of the request.
        private static (int By, object Json) Row(int id, int tmdbId, int by, Guid? account, string kind = "movie", int request = 2, int status = 5, int status4k = 1) => (by, new
        {
            id, status = request, type = kind, is4k = status4k != 1,
            media = new { tmdbId, mediaType = kind, status, status4k, mediaAddedAt = DateTime.UtcNow.AddDays(-900) },
            requestedBy = new { id = by, jellyfinUserId = account?.ToString("N") },
        });

        /// <summary>The library reports the film as added.</summary>
        public Task Arrives() => Reported("ItemAdded");

        /// <summary>The library reports that the film was saved, as after an edit or a refresh.</summary>
        public Task IsEdited() => Reported("ItemUpdated");

        /// <summary>The film arrives before Jellyfin knows which one it is.</summary>
        public async Task ArrivesUnknownAndIsThenIdentified()
        {
            film.ProviderIds.Remove("Tmdb");
            await Arrives();
            film.ProviderIds["Tmdb"] = Film.ToString();
            await IsEdited();
        }

        /// <summary>The half minute is over in which the answer about the requests is kept.</summary>
        public void ForgetsRequests() => ((System.Collections.IDictionary)typeof(WatchlistMonitor).GetField("_requestsCache", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(monitor)!).Clear();

        private Task Reported(string what) => (Task)typeof(WatchlistMonitor).GetMethod("ProcessItemForWatchlist", BindingFlags.Instance | BindingFlags.NonPublic)!
            .Invoke(monitor, [new ItemChangeEventArgs { Item = film }, what])!;

        // A like is on record; whether it counts is for the mock of Jellyfin to say.
        private UserTable Likes => new UserTable(viewer).Likes([viewer], film.Id);

        /// <summary>Jellyfin fails when it is asked what the viewer has on their list, as with a database that is locked.</summary>
        public void JellyfinsListCannotBeRead() => data.Setup(d => d.GetUserDataBatch(It.IsAny<IReadOnlyList<BaseItem>>(), viewer)).Throws(new InvalidOperationException("database is locked"));

        /// <summary>Jellyfin fails the next time a state of the viewer is saved, after waiting for its database.</summary>
        public void TheNextSaveFails(Action? whileItWaits = null)
        {
            var fails = true;
            data.Setup(d => d.SaveUserData(viewer, film, It.IsAny<UserItemData>(), It.IsAny<MediaBrowser.Model.Entities.UserDataSaveReason>(), It.IsAny<CancellationToken>()))
                .Callback(() =>
                {
                    if (!fails) return;
                    fails = false;
                    whileItWaits?.Invoke();
                    throw new InvalidOperationException("database is locked");
                });
        }

        public Task CopyRemovals() => new WatchlistRemovalSyncTask(library.Object, users.Object, data.Object, Likes, seerr, plugin.Core.Manager, plugin.Core.Logger).ExecuteAsync(new Progress<double>(), default);

        public Task FromSeerr() => new JellyseerrWatchlistSyncTask(library.Object, users.Object, data.Object, seerr, plugin.Core.Manager, plugin.Core.Logger).ExecuteAsync(new Progress<double>(), default);

        public Task ToSeerr(CancellationToken ct = default) => new JellyfinToSeerrWatchlistSyncTask(library.Object, users.Object, data.Object, Likes, seerr, plugin.Core.Manager, plugin.Core.Logger).ExecuteAsync(new Progress<double>(), ct);

        public Task RemoveWatched() => new AutoRequestRemovalTask(library.Object, users.Object, data.Object, seerr, plugin.Core.Logger).ExecuteAsync(null!, default);

        public void Dispose()
        {
            monitor.Dispose();
            seerr.Dispose();
            plugin.Dispose();
        }
    }

    // Everything a person does in Seerr goes to the next address when the first is down. So does what runs by itself.
    [Fact]
    public async Task ARequestedFilmGoesOnTheWatchlistWhileTheFirstAddressIsDown()
    {
        using var lab = new Lab("http://down.test\nhttp://up.test");
        await lab.Arrives();
        Assert.True(lab.OnJellyfinsList);
    }

    [Fact]
    public async Task TheWatchlistReachesSeerrWhileTheFirstAddressIsDown()
    {
        using var lab = new Lab("http://down.test\nhttp://up.test", liked: true);
        await lab.ToSeerr();
        Assert.Equal(["POST up.test/api/v1/watchlist"], lab.Writes);
    }

    [Fact]
    public async Task AWatchedRequestIsRemovedWhileTheFirstAddressIsDown()
    {
        using var lab = new Lab("http://down.test\nhttp://up.test", played: true) { HereLongAgo = true };
        await lab.RemoveWatched();
        Assert.Equal(["DELETE up.test/api/v1/request/1"], lab.Writes);
    }

    // A film can arrive a year after it was requested, when Seerr's list has gone on for thousands of requests.
    [Fact]
    public async Task AFilmThatArrivesIsFoundHoweverLongAgoItWasRequested()
    {
        using var lab = new Lab("http://up.test") { LaterRequests = 1000 };
        await lab.Arrives();
        Assert.True(lab.OnJellyfinsList);
    }

    [Fact]
    public async Task AFilmThatIsIdentifiedOnlyAfterItArrivedIsFoundToo()
    {
        using var lab = new Lab("http://up.test") { LaterRequests = 1000 };
        await lab.ArrivesUnknownAndIsThenIdentified();
        Assert.True(lab.OnJellyfinsList);
    }

    // A title whose folder is moved or renamed, or whose library is added again, is a new one to Jellyfin: without its watched
    // marks, and a series never says that it was watched. Whoever asked for it years ago has long seen it.
    [Theory]
    [InlineData(true, false)]
    [InlineData(false, false)]
    [InlineData(true, true)]
    [InlineData(false, true)]
    public async Task ATitleThatWasMovedDoesNotComeBackForAnOldRequest(bool series, bool requestsStayOpen)
    {
        using var lab = new Lab("http://up.test", series: series) { LaterRequests = 1000, HereLongAgo = true, RequestsStayOpen = requestsStayOpen };
        await lab.Arrives();
        await lab.IsEdited();
        Assert.False(lab.OnJellyfinsList);

        // Nor when many of the requests since are by accounts that Seerr alone knows.
        using var others = new Lab("http://up.test", series: series) { LaterRequests = 1400, WithoutJellyfin = 500, HereLongAgo = true, RequestsStayOpen = requestsStayOpen };
        await others.Arrives();
        Assert.False(others.OnJellyfinsList);
    }

    // It was there all the time, only never in the quality they asked for.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ATitleThatIsHereInTheOtherQualityDoesNotComeBackWhenItIsMoved(bool series)
    {
        using var lab = new Lab("http://up.test", series: series) { LaterRequests = 1000, OnlyTheOtherQualityIsHere = true };
        await lab.Arrives();
        Assert.False(lab.OnJellyfinsList);
    }

    // Somebody else asked for it later and got it.
    [Fact]
    public async Task AnOldRequestThatWasDeclinedDoesNotCount()
    {
        using var lab = new Lab("http://up.test") { LaterRequests = 1000, Declined = true };
        await lab.Arrives();
        Assert.False(lab.OnJellyfinsList);
    }

    // Jellyfin reports a title before it has its age rating and its tags, and a child's account may not see it until then.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AnAccountThatMaySeeTheTitleOnlyLaterGetsItThen(bool seerrHasFoundItMeanwhile)
    {
        using var lab = new Lab("http://up.test") { LaterRequests = 1000, Hidden = true, OnlyOnce = false };
        await lab.Arrives();
        Assert.False(lab.OnJellyfinsList);
        lab.HereLongAgo = seerrHasFoundItMeanwhile;
        lab.ForgetsRequests();
        await lab.IsEdited();
        Assert.False(lab.OnJellyfinsList);
        lab.Hidden = false;
        await lab.IsEdited();
        Assert.True(lab.OnJellyfinsList);

        // Once is enough: taken off, it stays off.
        if (!seerrHasFoundItMeanwhile) return;
        lab.OnJellyfinsList = false;
        await lab.IsEdited();
        Assert.False(lab.OnJellyfinsList);
    }

    [Fact]
    public async Task ARequestThatIsDeclinedBeforeItsAccountMaySeeTheTitleDoesNotCount()
    {
        using var lab = new Lab("http://up.test") { LaterRequests = 1000, Hidden = true };
        await lab.Arrives();
        (lab.Hidden, lab.Declined) = (false, true);
        lab.ForgetsRequests();
        await lab.IsEdited();
        Assert.False(lab.OnJellyfinsList);
    }

    // It was deleted to make room. That somebody else asks for it does not concern whoever asked for it years ago.
    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    public async Task ATitleThatWasGoneDoesNotComeBackForAnOldRequest(bool askedForAgain, bool requestsStayOpen)
    {
        using var lab = new Lab("http://up.test", series: true) { LaterRequests = 1000, HereLongAgo = true, Gone = !askedForAgain, AskedForAgain = askedForAgain, RequestsStayOpen = requestsStayOpen };
        await lab.Arrives();
        Assert.False(lab.OnJellyfinsList);
    }

    [Fact]
    public async Task ASeriesThatArrivesIsFoundHoweverLongAgoItWasRequested()
    {
        using var lab = new Lab("http://up.test", series: true) { LaterRequests = 1000 };
        await lab.Arrives();
        Assert.True(lab.OnJellyfinsList);
    }

    // Seerr, or something in front of it, may give fewer at a time than it is asked for.
    [Fact]
    public async Task AShortPageIsNotTheEndOfTheList()
    {
        using var lab = new Lab("http://up.test") { LaterRequests = 250, MostAtOnce = 100 };
        await lab.Arrives();
        Assert.True(lab.OnJellyfinsList);
    }

    // One old request that Seerr stumbles over, each time, must not cost those of today.
    [Fact]
    public async Task ARequestOfTodayCountsAlthoughAnOldPageOfTheListFails()
    {
        using var lab = new Lab("http://up.test") { EarlierRequests = 1500, FailsFrom = 1000 };
        await lab.Arrives();
        Assert.True(lab.OnJellyfinsList);
        // The newest ones have to be there.
        using var down = new Lab("http://up.test") { EarlierRequests = 1500, FailsFrom = 0 };
        await down.Arrives();
        Assert.False(down.OnJellyfinsList);
    }

    // What somebody asked for years ago and has long been in the library does not come back to their watchlist, neither in the
    // night nor when its details are edited; nor does it when its file is replaced and they have seen it.
    [Fact]
    public async Task AnOldRequestDoesNotPutAFilmBackOnTheWatchlist()
    {
        using (var lab = new Lab("http://up.test") { LaterRequests = 1000 })
        {
            await lab.FromSeerr();
            await lab.IsEdited();
            Assert.False(lab.OnJellyfinsList);
        }

        using var seen = new Lab("http://up.test", played: true) { LaterRequests = 1000 };
        await seen.Arrives();
        Assert.False(seen.OnJellyfinsList);
    }

    // The job that copies removals knows only the first address. What the others brought to Seerr meanwhile is not new there.
    [Fact]
    public async Task AFilmTakenOffTheWatchlistStaysOffWhileTheFirstAddressIsDown()
    {
        using var lab = new Lab("http://down.test\nhttp://up.test", liked: true);
        await lab.ToSeerr();
        Assert.True(lab.OnSeerrsList);
        await Assert.ThrowsAnyAsync<Exception>(lab.CopyRemovals);
        lab.OnJellyfinsList = false;
        await lab.FromSeerr();
        Assert.False(lab.OnJellyfinsList);
    }

    // "Conflict" can also be a fault of Seerr's database. A title noted as being on both lists would leave the list here.
    [Fact]
    public async Task ATitleSeerrRefusesWithAConflictIsNotNotedAsBeingOnBothLists()
    {
        using var lab = new Lab("http://up.test", liked: true) { WriteStatus = 409, RemovalsFrom = "seerr" };
        await Assert.ThrowsAsync<SeerrTaskException>(() => lab.ToSeerr());
        await lab.CopyRemovals();
        Assert.True(lab.OnJellyfinsList);
    }

    // Nobody reads the log of a task that says "completed": the run is a failed one in Scheduled Tasks, as when Seerr's list cannot be read.
    [Theory]
    [InlineData("to Seerr")]
    [InlineData("from Seerr")]
    [InlineData("removals")]
    public async Task ATaskThatCouldNotReadSomebodysJellyfinWatchlistSaysSoAndChangesNothing(string task)
    {
        using var lab = new Lab("http://up.test", liked: task != "from Seerr") { OnSeerrsList = task != "to Seerr" };
        // The film is noted as being on both lists: an unread list taken for an empty one would delete it in Seerr.
        if (task == "removals") await lab.CopyRemovals();
        lab.JellyfinsListCannotBeRead();
        var failure = await Assert.ThrowsAsync<SeerrTaskException>(task switch { "removals" => lab.CopyRemovals, "from Seerr" => lab.FromSeerr, _ => () => lab.ToSeerr() });
        Assert.StartsWith("1 user(s) could not be synced", failure.Message);
        Assert.Empty(lab.Writes);
        Assert.Equal(task != "from Seerr", lab.OnJellyfinsList);
    }

    // The state that is changed is the object Jellyfin keeps. A change that was not saved must not look done to the next run,
    // which would note the film as one that was on the list, and never put it there.
    [Theory]
    [InlineData("from Seerr")]
    [InlineData("removals")]
    [InlineData("arrives")]
    public async Task AChangeJellyfinCouldNotSaveIsMadeByTheNextRun(string what)
    {
        var wanted = what != "removals";
        using var lab = new Lab("http://up.test", liked: !wanted) { OnSeerrsList = true, RemovalsFrom = "seerr" };
        if (!wanted)
        {
            await lab.CopyRemovals(); // the film is noted as being on both lists
            lab.OnSeerrsList = false;
        }

        Func<Task> run = what switch { "removals" => lab.CopyRemovals, "arrives" => lab.Arrives, _ => lab.FromSeerr };
        lab.TheNextSaveFails();
        await Record.ExceptionAsync(run);
        Assert.Equal(!wanted, lab.OnJellyfinsList);
        await run();
        Assert.Equal(wanted, lab.OnJellyfinsList);
    }

    // Jellyfin reports a film that arrives more than once, and a save can wait a minute for the database. Whoever looks meanwhile
    // must not take the film for one that is on the list: it would be noted as done although it never gets there.
    [Fact]
    public async Task AFilmDoesNotLookSavedWhileItsSaveWaits()
    {
        using var lab = new Lab("http://up.test");
        bool? seen = null;
        lab.TheNextSaveFails(whileItWaits: () => seen = lab.OnJellyfinsList);
        await lab.Arrives();
        Assert.False(seen);
    }

    [Fact]
    public async Task AFilmThatCouldNotBeSavedForOneReachesTheOthersWhoAskedForIt()
    {
        using var lab = new Lab("http://up.test") { AskedForByTwo = true };
        lab.TheNextSaveFails();
        await lab.Arrives();
        Assert.False(lab.OnJellyfinsList);
        Assert.True(lab.OnTheOthersList);
    }

    // Seerr closes the request once the film is there. Then only JE knows who has not got it yet.
    [Fact]
    public async Task WhoDidNotGetTheFilmBecauseItCouldNotBeSavedGetsItWhenItIsSavedAgain()
    {
        using var lab = new Lab("http://up.test") { LaterRequests = 1000 };
        lab.TheNextSaveFails();
        await lab.Arrives();
        Assert.False(lab.OnJellyfinsList);
        lab.HereLongAgo = true;
        lab.ForgetsRequests();
        await lab.IsEdited();
        Assert.True(lab.OnJellyfinsList);
    }

    // A save can wait a minute for the database. When a playback ends meanwhile, Jellyfin saves an object of its own: before the
    // one that waits, which then writes "watched" away, or after it, without the like. Both have to be there in the end.
    [Theory]
    [InlineData(true, true)]
    [InlineData(true, false)]
    [InlineData(false, true)]
    [InlineData(false, false)]
    public void WhatIsSavedWhileTheWatchlistWaitsForTheDatabaseIsKept(bool putOn, bool jellyfinIsFirst)
    {
        var (viewer, film) = (new User("viewer", "default", "default"), new Movie { Id = Guid.NewGuid() });
        bool? had = putOn ? null : true, wanted = putOn ? true : null;
        UserItemData stored = new() { Key = "film", Likes = had }, held = new() { Key = "film", Likes = had };
        var (data, saves) = (new Mock<IUserDataManager>(), 0);
        void Stored(UserItemData state)
        {
            stored = state;
            data.Raise(d => d.UserDataSaved += null, new UserDataSaveEventArgs { UserId = viewer.Id, Item = film, UserData = state });
        }

        void ThePlaybackEnds() => Stored(new() { Key = "film", Likes = had, Played = true, PlayCount = 1, LastPlayedDate = new DateTime(2026, 1, 2) });
        data.Setup(d => d.SaveUserData(viewer, film, It.IsAny<UserItemData>(), It.IsAny<MediaBrowser.Model.Entities.UserDataSaveReason>(), It.IsAny<CancellationToken>()))
            .Callback((User _, BaseItem _, UserItemData state, MediaBrowser.Model.Entities.UserDataSaveReason _, CancellationToken _) =>
            {
                var first = saves++ == 0;
                if (first && jellyfinIsFirst) ThePlaybackEnds();
                Stored(state);
                if (first && !jellyfinIsFirst) ThePlaybackEnds();
            });
        data.Object.SaveLikes(viewer, film, held, wanted);
        Assert.Equal((true, 1, new DateTime(2026, 1, 2)), (stored.Played, stored.PlayCount, stored.LastPlayedDate));
        Assert.Equal(wanted, stored.Likes);
        Assert.Equal(2, saves);
        data.VerifyRemove(d => d.UserDataSaved -= It.IsAny<EventHandler<UserDataSaveEventArgs>>(), Times.Once());
    }

    // A player that reports its position all the time must not keep the watchlist busy, nor somebody else or another title.
    [Theory]
    [InlineData("this one", 3)]
    [InlineData("another title", 1)]
    [InlineData("another person", 1)]
    public void OnlySavesOfTheSameStateAreWaitedForAndNotForEver(string whose, int expected)
    {
        var (viewer, film) = (new User("viewer", "default", "default"), new Movie { Id = Guid.NewGuid() });
        var (data, saves) = (new Mock<IUserDataManager>(), 0);
        data.Setup(d => d.SaveUserData(viewer, film, It.IsAny<UserItemData>(), It.IsAny<MediaBrowser.Model.Entities.UserDataSaveReason>(), It.IsAny<CancellationToken>()))
            .Callback(() =>
            {
                saves++;
                data.Raise(d => d.UserDataSaved += null, new UserDataSaveEventArgs
                {
                    UserId = whose == "another person" ? Guid.NewGuid() : viewer.Id,
                    Item = whose == "another title" ? new Movie { Id = Guid.NewGuid() } : film,
                    UserData = new() { Key = "film", PlaybackPositionTicks = saves },
                });
            });
        data.Object.SaveLikes(viewer, film, new() { Key = "film" }, true);
        Assert.Equal(expected, saves);
    }

    // What is saved is a copy: a field of Jellyfin's that it did not know would be wiped.
    [Fact]
    public void AChangeOfTheWatchlistKeepsEverythingElseOfTheState()
    {
        var before = new UserItemData { Key = "film" };
        var fields = typeof(UserItemData).GetProperties().Where(field => field.Name is not (nameof(UserItemData.Rating) or nameof(UserItemData.Likes))).ToArray();
        foreach (var field in fields)
        {
            var type = Nullable.GetUnderlyingType(field.PropertyType) ?? field.PropertyType;
            field.SetValue(before, type == typeof(DateTime) ? new DateTime(2026, 1, 2) : Convert.ChangeType(1, type, System.Globalization.CultureInfo.InvariantCulture));
        }

        UserItemData? saved = null;
        var data = new Mock<IUserDataManager>();
        data.Setup(d => d.SaveUserData(It.IsAny<User>(), It.IsAny<BaseItem>(), It.IsAny<UserItemData>(), It.IsAny<MediaBrowser.Model.Entities.UserDataSaveReason>(), It.IsAny<CancellationToken>()))
            .Callback((User _, BaseItem _, UserItemData state, MediaBrowser.Model.Entities.UserDataSaveReason _, CancellationToken _) => saved = state);
        data.Object.SaveLikes(new User("viewer", "default", "default"), new Movie(), before, true);
        Assert.True(saved!.Likes);
        Assert.All(fields, field => Assert.Equal(field.GetValue(before), field.GetValue(saved)));
    }

    [Fact]
    public async Task ACancelledSyncDoesNotWaitForAWriteSeerrDoesNotAnswer()
    {
        using var lab = new Lab("http://up.test", liked: true);
        var written = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        lab.OnWrite = async ct => { written.SetResult(); await Task.Delay(Timeout.Infinite, ct); };
        using var stop = new CancellationTokenSource();
        var run = lab.ToSeerr(stop.Token);
        await written.Task.WaitAsync(Until.Hang);
        await stop.CancelAsync();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => run.WaitAsync(Until.Hang));
    }
}
