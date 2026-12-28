using System.Linq.Expressions;
using System.Text.Json;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services;
using Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Tasks;
using Moq;

namespace JE.Tests.Features.Seerr;

/// <summary>
/// What the watchlist syncs remember about a user tells them which titles were taken off a list on purpose. A file that is there
/// but cannot be read is not a first run: that user's lists stay as they are, and so does the file.
/// </summary>
[Collection("Plugin singleton")]
public class WatchlistSyncStateTests
{
    /// <summary>One user and one film, 603, against a Seerr that lists it or not.</summary>
    private sealed class Lab : IDisposable
    {
        private readonly ApiPluginFixture plugin = new();
        private readonly User user = new("viewer", "default", "default") { Id = Guid.NewGuid() };
        private readonly Movie movie = new() { Id = Guid.NewGuid(), Name = "Film", ProviderIds = new() { ["Tmdb"] = "603" } };
        private readonly UserItemData data;
        private readonly IntegrationTransport seerr;
        private readonly Mock<ILibraryManager> library = new();
        private readonly Mock<IUserManager> users = new();
        private readonly Mock<IUserDataManager> userData = new();
        /// <summary>The writes Seerr got.</summary>
        public List<string> Writes { get; } = [];
        public bool Liked { get => data.Likes == true; set => data.Likes = value ? true : null; }
        public PluginConfiguration Config => plugin.Plugin.Configuration;
        /// <summary>Seerr's request list, when it is not the film alone.</summary>
        public string? Requests { get; set; }
        /// <summary>Whether the film is on the user's Seerr watchlist.</summary>
        public bool InSeerr { get; set; }
        /// <summary>The user's id in Seerr; null without an account there.</summary>
        public int? Account { get; set; } = 27;
        /// <summary>When Seerr says that account was made; null: it does not say.</summary>
        public string? AccountMade { get; set; }
        /// <summary>The status of the answer when a title is taken off the Seerr watchlist.</summary>
        public int RemoveStatus { get; set; } = 204;
        /// <summary>Seerr before 3.2, and Jellyseerr: a parameter they do not know is refused, and mediaType is one.</summary>
        public bool Older { get; set; }
        /// <summary>What comes back when a title is put on the Seerr watchlist; null: Seerr itself, which then has it.</summary>
        public string? AddAnswer { get; set; }
        /// <summary>The status it comes with; 0: no answer at all.</summary>
        public int AddStatus { get; set; } = 200;
        /// <summary>The pages of the Seerr watchlist, when it is not the film alone or nothing.</summary>
        public Func<string, string>? Pages { get; set; }
        /// <summary>Happens once, after Seerr has read its watchlist and before the answer arrives.</summary>
        public Func<Task>? BeforeTheListArrives { get; set; }

        public Lab(bool liked, bool inSeerr)
        {
            InSeerr = inSeerr;
            Config.JellyseerrEnabled = Config.SyncJellyseerrWatchlist = Config.SyncJellyfinWatchlistToSeerr = true;
            Config.PreventWatchlistReAddition = Config.AddRequestedMediaToWatchlist = false;
            Config.WatchlistRemovalSync = "both";
            Config.JellyseerrUrls = "http://seerr.test";
            Config.JellyseerrApiKey = "test";
            data = new UserItemData { Key = "film", Likes = liked ? true : null };
            library.Holds([movie]);
            library.Setup(l => l.GetItemById<BaseItem>(movie.Id, user)).Returns(movie);
            userData.Setup(d => d.GetUserData(user, movie)).Returns(data);
            userData.AnswersBatches();
            var u = Expression.Parameter(typeof(IUserManager), "u");
            users.Setup(Expression.Lambda<Func<IUserManager, IEnumerable<User>>>(Expression.Call(u, typeof(IUserManager).GetMethod("GetUsers", Type.EmptyTypes)!), u)).Returns([user]);
            users.Setup(m => m.GetUserById(user.Id)).Returns(user);
            seerr = new IntegrationTransport(async (request, _) =>
            {
                var path = request.RequestUri!.AbsolutePath;
                if (request.Method != HttpMethod.Get)
                {
                    if (request.Method != HttpMethod.Post && Older == request.RequestUri.Query.Contains("mediaType", StringComparison.Ordinal))
                    {
                        return IntegrationTransport.Response(Older ? "{\"message\":\"Unknown query parameter 'mediaType'\",\"errors\":[{\"path\":\"/query/mediaType\"}]}" : "{\"message\":\"request/query must have required property 'mediaType'\"}", 400);
                    }
                    Writes.Add($"{request.Method} {path}");
                    if (request.Method != HttpMethod.Post)
                    {
                        if (RemoveStatus == 204) InSeerr = false;
                        return new HttpResponseMessage((System.Net.HttpStatusCode)RemoveStatus);
                    }
                    if (AddStatus == 0) throw new HttpRequestException("Connection reset by peer");
                    if (AddAnswer != null) return IntegrationTransport.Response(AddAnswer, AddStatus, AddAnswer.StartsWith('<') ? "text/html" : "application/json");
                    InSeerr = true;
                    return IntegrationTransport.Response("{\"id\":5,\"tmdbId\":603,\"mediaType\":\"movie\",\"title\":\"Film\"}", 201);
                }
                var owner = user.Id.ToString("N");
                var answer = IntegrationTransport.Response(path switch
                {
                    "/api/v1/user" => JsonSerializer.Serialize(new { results = Account is { } id ? new[] { new { id, jellyfinUserId = owner, createdAt = AccountMade } } : [] }),
                    "/api/v1/request" => Requests ?? JsonSerializer.Serialize(new { results = new[] { new { type = "movie", media = new { tmdbId = 603 }, requestedBy = new { jellyfinUserId = owner } } } }),
                    _ => Pages?.Invoke(request.RequestUri.Query) ?? (InSeerr ? List(1, 603) : List(1))
                });
                if (path.EndsWith("/watchlist", StringComparison.Ordinal) && BeforeTheListArrives is { } happens)
                {
                    BeforeTheListArrives = null;
                    await happens();
                }
                return answer;
            });
        }

        /// <summary>A page of a Seerr watchlist.</summary>
        public static string List(int totalPages, params int[] films)
            => JsonSerializer.Serialize(new { totalPages, results = films.Select(id => new { tmdbId = id, mediaType = "movie" }) });

        /// <summary>The film, or another one, was on both lists after the last sync.</summary>
        /// <param name="title">The title.</param>
        /// <param name="at">When that sync was.</param>
        /// <param name="named">The note names the account; one of a released version does not.</param>
        public string WasSynced(string title = "movie:603", DateTime? at = null, bool named = false)
        {
            plugin.Core.Manager.SaveWatchlistSyncState(user.Id, new WatchlistSyncState { Synced = [title], UpdatedAt = at, Seerr = named ? WatchlistSyncPlanner.SeerrOf(Config, $"{Account}") : null });
            return StoredFile("watchlist-sync-state.json");
        }

        /// <summary>The film was put on the user's watchlist before.</summary>
        public string WasProcessed()
        {
            plugin.Core.Manager.MarkWatchlistItemProcessed(user.Id, 603, "movie", "sync");
            return StoredFile("processed-watchlist-items.json");
        }

        private string StoredFile(string name) => Assert.Single(Directory.GetFiles(plugin.Core.Root, name, SearchOption.AllDirectories));

        public async Task Run(string which, bool fails = false)
        {
            if (which == "monitor")
            {
                using var monitor = new WatchlistMonitor(library.Object, users.Object, userData.Object, new UserTable(), seerr, plugin.Core.Manager, plugin.Core.Logger);
                await (Task)typeof(WatchlistMonitor).GetMethod("ProcessItemForWatchlist", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!
                    .Invoke(monitor, [new ItemChangeEventArgs { Item = movie }, "ItemAdded"])!;
                return;
            }

            IScheduledTask task = which switch
            {
                "to Seerr" => new JellyfinToSeerrWatchlistSyncTask(library.Object, users.Object, userData.Object, new UserTable(user).Likes([user], movie.Id), seerr, plugin.Core.Manager, plugin.Core.Logger),
                "from Seerr" => new JellyseerrWatchlistSyncTask(library.Object, users.Object, userData.Object, new UserTable(), seerr, plugin.Core.Manager, plugin.Core.Logger),
                _ => new WatchlistRemovalSyncTask(library.Object, users.Object, userData.Object, new UserTable(user).Likes([user], movie.Id), seerr, plugin.Core.Manager, plugin.Core.Logger),
            };
            Assert.Equal(fails, (await Record.ExceptionAsync(() => task.ExecuteAsync(new Progress<double>(), default)))?.Message.Contains("1 user(s) could not be synced") == true);
        }

        public void Dispose()
        {
            seerr.Dispose();
            plugin.Dispose();
        }
    }

    // The film was on both lists, and then one side took it off: the other must neither put it back nor forget about it.
    [Theory]
    [InlineData("removal", true, false, false)]
    [InlineData("to Seerr", true, false, true)]
    [InlineData("from Seerr", false, true, false)]
    public async Task AnUnreadableStateStopsTheSyncOfThatUserUntilItCanBeRead(string which, bool liked, bool inSeerr, bool likedOnceReadable)
    {
        foreach (var damaged in new[] { "{\"Synced\":[\"movie:6", "", "null" })
        {
            using var lab = new Lab(liked, inSeerr);
            var file = lab.WasSynced();
            var intact = await File.ReadAllTextAsync(file);
            await File.WriteAllTextAsync(file, damaged);

            await lab.Run(which, fails: true);
            Assert.Equal(liked, lab.Liked);
            Assert.Empty(lab.Writes);
            Assert.Equal(damaged, await File.ReadAllTextAsync(file));

            // Readable again, the removal is still known.
            await File.WriteAllTextAsync(file, intact);
            await lab.Run(which);
            Assert.Equal(likedOnceReadable, lab.Liked);
            Assert.Empty(lab.Writes);
        }
    }

    // Counted as on both lists, the film would look taken off Seerr's to the next removal sync.
    [Theory]
    [InlineData("{\"message\":\"Login required\"}")]
    [InlineData("{}")]
    [InlineData("[]")]
    [InlineData("{\"tmdbId\":604}")]
    public async Task ATitleSeerrDidNotTakeStaysOnTheJellyfinList(string answer)
    {
        using var lab = new Lab(liked: true, inSeerr: false) { AddAnswer = answer };
        await lab.Run("to Seerr", fails: true);
        await lab.Run("removals");
        Assert.True(lab.Liked);
        // Seerr itself again: it gets the title now.
        lab.AddAnswer = null;
        await lab.Run("to Seerr");
        await lab.Run("removals");
        Assert.True(lab.Liked && lab.InSeerr);
    }

    // Some titles are refused every night, by Seerr itself and with a 500. Any other answer, or silence, is about no title.
    [Theory]
    [InlineData("{\"message\":\"Failed to fetch movie details\"}", 500, false)]
    [InlineData("{\"status\":403,\"error\":\"You do not have permission to access this endpoint\"}", 403, true)]
    [InlineData("{\"message\":\"Slow down\"}", 429, true)]
    [InlineData("{\"message\":\"Something wrong\"}", 409, true)]
    [InlineData("<html>Sign in</html>", 200, true)]
    [InlineData("<html>Bad gateway</html>", 502, true)]
    [InlineData("{\"message\":\"Upstream is down\"}", 503, true)]
    [InlineData("", 0, true)]
    public async Task OnlyATitleThatDidNotReachSeerrIsAFailedRun(string answer, int status, bool fails)
    {
        using var lab = new Lab(liked: true, inSeerr: false) { AddAnswer = answer, AddStatus = status };
        await lab.Run("to Seerr", fails);
        Assert.Equal(["POST /api/v1/watchlist"], lab.Writes);
    }

    // "Conflict" is also what Seerr says when it cannot write to its database (above). Here the title is on its list by then, or never
    // can be: up to version 3.1 each number is there once.
    [Theory]
    [InlineData("movie")]
    [InlineData("tv")]
    public async Task ATitleWhoseNumberIsOnSeerrsListAlreadyIsNoFailedRun(string kind)
    {
        using var lab = new Lab(liked: true, inSeerr: false) { AddAnswer = "{\"message\":\"\"}", AddStatus = 409 };
        lab.Pages = _ => lab.Writes.Count == 0 && kind == "movie" ? Lab.List(1) : $"{{\"totalPages\":1,\"results\":[{{\"tmdbId\":603,\"mediaType\":\"{kind}\"}}]}}";
        await lab.Run("to Seerr");
        Assert.Single(lab.Writes);
    }

    // With a slow Seerr the first sync still runs when the second one starts.
    [Fact]
    public async Task ATitleThatComesToSeerrWhileItsListIsReadStaysOnTheJellyfinList()
    {
        using var lab = new Lab(liked: true, inSeerr: false);
        lab.BeforeTheListArrives = () => lab.Run("to Seerr");
        await lab.Run("removals");
        Assert.True(lab.Liked && lab.InSeerr);
        await lab.Run("removals");
        Assert.True(lab.Liked);
        // It is known as on both lists: taken off Seerr's now, it goes here too.
        lab.InSeerr = false;
        await lab.Run("removals");
        Assert.False(lab.Liked);
    }

    // The 21st title moves to the first page, which was read already, when another one leaves.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ATitleThatMovesToAnotherPageWhileTheListIsReadIsNotTakenForRemovedInSeerr(bool liked)
    {
        using var lab = new Lab(liked, inSeerr: true);
        lab.WasSynced();
        int[] others = [.. Enumerable.Range(1, 20)];
        var left = false;
        lab.Pages = query => !left ? query.EndsWith("page=1", StringComparison.Ordinal) ? Lab.List(2, others) : Lab.List(2, 603)
            : query.EndsWith("page=1", StringComparison.Ordinal) ? Lab.List(1, [.. others[1..], 603]) : Lab.List(1);
        lab.BeforeTheListArrives = () => Task.FromResult(left = true);
        await lab.Run("removals");
        Assert.Equal(liked, lab.Liked);
        // Off the Jellyfin list it goes from Seerr's too, instead of being forgotten and put back.
        Assert.Equal(liked ? [] : ["DELETE /api/v1/watchlist/603"], lab.Writes);
    }

    // The removal sync looks for another title a second time, and has read the notes by then.
    [Fact]
    public async Task ATitleThatIsNotedDuringTheSecondLookStaysNoted()
    {
        using var lab = new Lab(liked: true, inSeerr: false);
        lab.WasSynced("movie:1");
        lab.BeforeTheListArrives = () =>
        {
            lab.BeforeTheListArrives = () => lab.Run("to Seerr");
            return Task.CompletedTask;
        };
        await lab.Run("removals");
        Assert.True(lab.Liked && lab.InSeerr);
        lab.InSeerr = false;
        await lab.Run("removals");
        Assert.False(lab.Liked);
    }

    // The new account has an empty list. Nobody took anything off.
    [Fact]
    public async Task ANewAccountInSeerrDoesNotEmptyTheJellyfinList()
    {
        using var lab = await AfterASync("http://seerr.test", "test", liked: true);
        lab.Account = 28;
        await lab.Run("removals");
        Assert.True(lab.Liked);
        await lab.Run("to Seerr");
        Assert.Equal(["POST /api/v1/watchlist"], lab.Writes);
    }

    // Notes of a released version name no account. This one was deleted then, and is made again some weeks later.
    [Fact]
    public async Task OldNotesOfSomebodyWithoutAnAccountDoNotCountForALaterOne()
    {
        using var lab = new Lab(liked: true, inSeerr: false) { Account = null };
        lab.WasSynced();
        await lab.Run("removals");
        lab.Account = 28;
        await lab.Run("removals");
        Assert.True(lab.Liked);
    }

    // Seerr with its old settings and a new database has the same address and key, and counts its accounts from 1 again.
    [Theory]
    [InlineData("removals", true)]
    [InlineData("removals", false)]
    [InlineData("to Seerr", true)]
    [InlineData("to Seerr", false)]
    public async Task ANewSeerrDatabaseDoesNotEmptyTheJellyfinList(string first, bool named)
    {
        using var lab = new Lab(liked: true, inSeerr: false) { AccountMade = "2026-12-20T18:00:00.000Z" };
        lab.WasSynced(at: new DateTime(2026, 12, 20, 3, 0, 0, DateTimeKind.Utc), named: named);
        await lab.Run(first);
        Assert.True(lab.Liked);
        await lab.Run("to Seerr");
        await lab.Run("removals");
        Assert.True(lab.Liked && lab.InSeerr);
        // What somebody takes off the new one's list still goes.
        lab.InSeerr = false;
        await lab.Run("removals");
        Assert.False(lab.Liked);
    }

    // The new one was set up beside the old one some days ago, and has taken its address only now: the note is younger than its accounts.
    [Theory]
    [InlineData("removals")]
    [InlineData("to Seerr")]
    public async Task ASeerrThatWasSetUpBesideTheOldOneDoesNotEmptyTheJellyfinList(string noted)
    {
        using var lab = new Lab(liked: true, inSeerr: noted == "removals") { AccountMade = "2026-11-01T08:00:00.000Z" };
        await lab.Run(noted);
        (lab.AccountMade, lab.InSeerr) = ("2026-12-20T18:00:00.000Z", false);
        await lab.Run("removals");
        Assert.True(lab.Liked);
        await lab.Run("to Seerr");
        await lab.Run("removals");
        Assert.True(lab.Liked && lab.InSeerr);
        lab.InSeerr = false;
        await lab.Run("removals");
        Assert.False(lab.Liked);
    }

    [Fact]
    public async Task ATitleOnTheListOfANewSeerrDatabaseComesToJellyfin()
    {
        using var lab = new Lab(liked: false, inSeerr: true) { AccountMade = "2026-12-20T18:00:00.000Z" };
        lab.WasSynced(at: new DateTime(2026, 12, 20, 3, 0, 0, DateTimeKind.Utc), named: true);
        await lab.Run("from Seerr");
        Assert.True(lab.Liked);
    }

    // The same account, also when Seerr's data moved to another database that writes the time in another way.
    [Theory]
    [InlineData("2026-11-01T08:00:00.000Z")]
    [InlineData("2026-11-01 08:00:00")]
    [InlineData("2026-12-20T09:00:00.123456+08:00")]
    [InlineData("long ago")]
    [InlineData(null)]
    public async Task ATitleTakenOffInSeerrLeavesTheJellyfinListOfAnAccountThatWasThereBefore(string? made)
    {
        using var lab = new Lab(liked: true, inSeerr: false) { AccountMade = made };
        lab.WasSynced(at: new DateTime(2026, 12, 20, 3, 0, 0, DateTimeKind.Utc), named: true);
        await lab.Run("removals");
        Assert.False(lab.Liked);
    }

    // A run that left something undone does not show as "Completed" in Scheduled Tasks.
    [Fact]
    public async Task ATitleSeerrDoesNotLetGoIsAFailedRunAndTriedAgain()
    {
        using var lab = new Lab(liked: false, inSeerr: true) { RemoveStatus = 500 };
        lab.WasSynced();
        await lab.Run("removals", fails: true);
        lab.RemoveStatus = 204;
        await lab.Run("removals");
        Assert.Equal(["DELETE /api/v1/watchlist/603", "DELETE /api/v1/watchlist/603"], lab.Writes);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ATitleTakenOffInJellyfinLeavesSeerrsListWhateverItsVersion(bool older)
    {
        using var lab = new Lab(liked: false, inSeerr: true) { Older = older };
        lab.WasSynced();
        await lab.Run("removals");
        Assert.False(lab.InSeerr);
        Assert.Equal(["DELETE /api/v1/watchlist/603"], lab.Writes);
    }

    // Without a file nothing was ever synced: both additions are made.
    [Theory]
    [InlineData("to Seerr", true, false)]
    [InlineData("from Seerr", false, true)]
    public async Task AMissingStateIsAFirstRun(string which, bool liked, bool inSeerr)
    {
        using var lab = new Lab(liked, inSeerr);
        await lab.Run(which);
        Assert.True(lab.Liked);
        Assert.Equal(which == "to Seerr" ? ["POST /api/v1/watchlist"] : [], lab.Writes);
    }

    // A request that does not say which title it is for costs only itself, not the user's other requests.
    [Theory]
    [InlineData("{\"tmdbId\":\"many\",\"mediaType\":\"movie\"}")]
    [InlineData("{\"tmdbId\":603.5,\"mediaType\":\"movie\"}")]
    [InlineData("{\"tmdbId\":null,\"mediaType\":\"movie\"}")]
    [InlineData("null")]
    public async Task ARequestWithoutAUsableTitleDoesNotStopTheOthers(string media)
    {
        using var lab = new Lab(liked: false, inSeerr: false);
        lab.Config.AddRequestedMediaToWatchlist = true;
        lab.Requests = "{\"results\":[{\"requestedBy\":{\"id\":27},\"media\":" + media + "},{\"requestedBy\":{\"id\":27},\"media\":{\"tmdbId\":603,\"mediaType\":\"movie\"}}]}";
        await lab.Run("from Seerr");
        Assert.True(lab.Liked);
    }

    // "Do not add again what was added before" depends on a file of its own.
    [Theory]
    [InlineData("from Seerr")]
    [InlineData("monitor")]
    public async Task AnUnreadableListOfAddedTitlesPutsNothingBack(string which)
    {
        foreach (var damaged in new[] { "{\"Items\":[{\"Tmdb", "" })
        {
            using var lab = new Lab(liked: false, inSeerr: true);
            lab.Config.PreventWatchlistReAddition = lab.Config.AddRequestedMediaToWatchlist = true;
            var file = lab.WasProcessed();
            var intact = await File.ReadAllTextAsync(file);
            await File.WriteAllTextAsync(file, damaged);

            await lab.Run(which, fails: true);
            Assert.False(lab.Liked);
            Assert.Equal(damaged, await File.ReadAllTextAsync(file));

            await File.WriteAllTextAsync(file, intact);
            await lab.Run(which);
            Assert.False(lab.Liked);
            File.Delete(file);
            await lab.Run(which);
            Assert.True(lab.Liked);
        }
    }

    /// <summary>The film was on both lists; then it is off one of them, with the Seerr of before or another one.</summary>
    private static async Task<Lab> AfterASync(string address, string key, bool liked)
    {
        var lab = new Lab(liked: true, inSeerr: true);
        await lab.Run("removals");
        lab.Config.JellyseerrUrls = address;
        lab.Config.JellyseerrApiKey = key;
        lab.InSeerr = !(lab.Liked = liked);
        return lab;
    }

    [Theory]
    [InlineData("http://seerr.test", "test", false)]
    [InlineData("http://other.test", "test", true)]
    [InlineData("http://seerr.test", "of a new installation", true)]
    public async Task AnotherSeerrWithoutATitleIsNotARemoval(string address, string key, bool stays)
    {
        using var lab = await AfterASync(address, key, liked: true);
        await lab.Run("removals");
        Assert.Equal(stays, lab.Liked);
        await lab.Run("removals");
        Assert.Equal(stays, lab.Liked);
        Assert.Empty(lab.Writes);
    }

    [Theory]
    [InlineData("http://seerr.test", 0)]
    [InlineData("http://other.test", 1)]
    public async Task ATitleIsPutOnTheListOfAnotherSeerr(string address, int writes)
    {
        using var lab = await AfterASync(address, "test", liked: true);
        await lab.Run("to Seerr");
        Assert.Equal(writes, lab.Writes.Count);
    }

    [Theory]
    [InlineData("http://seerr.test", false)]
    [InlineData("http://other.test", true)]
    public async Task ATitleOnTheListOfAnotherSeerrIsTakenOver(string address, bool liked)
    {
        using var lab = await AfterASync(address, "test", liked: false);
        await lab.Run("from Seerr");
        Assert.Equal(liked, lab.Liked);
    }

    [Theory]
    [InlineData("http://seerr.test", 1)]
    [InlineData("http://other.test", 0)]
    public async Task ATitleOffTheJellyfinListIsNotTakenOffTheListOfAnotherSeerr(string address, int writes)
    {
        using var lab = await AfterASync(address, "test", liked: false);
        await lab.Run("removals");
        Assert.Equal(writes, lab.Writes.Count);
    }
}
