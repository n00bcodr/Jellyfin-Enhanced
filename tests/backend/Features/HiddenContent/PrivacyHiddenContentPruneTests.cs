using System.Collections.Concurrent;
using System.Runtime.Versioning;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Moq;
using Jellyfin.Plugin.JellyfinEnhanced.Features.HiddenContent;
using Jellyfin.Plugin.JellyfinEnhanced.Features.HiddenContent.Events;

namespace JE.Tests.Features.HiddenContent;

// ContinueWatchingLibraryHook: an item removed from the library is pruned from every user's hidden-content.json.
public class PrivacyHiddenContentPruneTests
{
    private const string HiddenFile = "hidden-content.json";

    private sealed class Harness : IAsyncDisposable
    {
        private readonly ManualResetEventSlim _firstListingEntered = new();
        private readonly ManualResetEventSlim _releaseFirstListing = new(true);
        private int _listings;
        private bool _countSaves;

        public CoreFixture Core { get; } = new();
        /// <summary>The configuration manager the hook writes through; each line it logs also reaches <see cref="ManagerLogged"/>.</summary>
        public UserConfigurationManager Manager { get; }
        /// <summary>Raised on the logging thread for each line the configuration manager logs.</summary>
        public event Action<string>? ManagerLogged;
        public Mock<ILibraryManager> Library { get; } = new();
        public ContinueWatchingLibraryHook Hook { get; }
        public User[] Users { get; }
        /// <summary>Calls to the user listing; the hook lists users once per prune pass.</summary>
        public int Listings => Volatile.Read(ref _listings);
        /// <summary>The listing call (1-based) that throws, as when the user store is unavailable.</summary>
        public int FailListing { get; set; }
        public ConcurrentDictionary<Guid, int> Saves { get; } = new();

        public Harness(int users, bool holdFirstPass)
        {
            Users = Enumerable.Range(0, users).Select(i => new User("user" + i, "default", "default") { Id = Guid.NewGuid() }).ToArray();
            if (holdFirstPass) _releaseFirstListing.Reset();
            var userManager = new Mock<IUserManager>();
            userManager.Setup(u => u.GetUsersIds()).Returns(() =>
            {
                var call = Interlocked.Increment(ref _listings);
                if (call == 1)
                {
                    _firstListingEntered.Set();
                    _releaseFirstListing.Wait(Until.Hang);
                }
                if (call == FailListing) throw new InvalidOperationException("user store unavailable");
                return Users.Select(user => user.Id);
            });
            Manager = new UserConfigurationManager(Core.Paths.Object, new Jellyfin.Plugin.JellyfinEnhanced.Logger(Core.Paths.Object, new LogCallback(line => ManagerLogged?.Invoke(line))));
            Manager.UserConfigurationSaved += (user, file) =>
            {
                if (Volatile.Read(ref _countSaves) && file == HiddenFile) Saves.AddOrUpdate(Guid.Parse(user), 1, (_, n) => n + 1);
            };
            Hook = new ContinueWatchingLibraryHook(Library.Object, Manager, userManager.Object, Core.Logger) { TryAgainAfter = TimeSpan.FromMilliseconds(1) };
        }

        public static async Task<Harness> StartAsync(int users, bool holdFirstPass = false)
        {
            var h = new Harness(users, holdFirstPass);
            await h.Hook.StartAsync(CancellationToken.None);
            return h;
        }

        public string Dir(User user) => Path.Combine(Core.ConfigRoot, user.Id.ToString("N"));
        public void Save(User user, UserHiddenContent doc) => Manager.SaveUserConfiguration(user.Id.ToString("N"), HiddenFile, doc);
        public UserHiddenContent Read(User user) => Manager.GetUserConfiguration<UserHiddenContent>(user.Id.ToString("N"), HiddenFile);
        public void CountSaves() => Volatile.Write(ref _countSaves, true);

        /// <summary>Raises ItemRemoved for each id on the calling thread, as Jellyfin's library manager does.</summary>
        public void Remove(params Guid[] ids)
        {
            foreach (var id in ids) Raise(new Movie { Id = id });
        }

        public void Raise(BaseItem? item)
            => Library.Raise(l => l.ItemRemoved += null, Library.Object, new ItemChangeEventArgs { Item = item! });

        public void Add(BaseItem item) => Library.Raise(l => l.ItemAdded += null, Library.Object, new ItemChangeEventArgs { Item = item });

        /// <summary>Jellyfin has read an item in, and with it which title it is.</summary>
        public void ReadIn(BaseItem item, string? tmdb = null)
        {
            if (tmdb != null) item.ProviderIds["Tmdb"] = tmdb;
            Library.Raise(l => l.ItemUpdated += null, Library.Object, new ItemChangeEventArgs { Item = item });
        }

        /// <summary>The handler the hook subscribed to ItemRemoved, which Jellyfin invokes from whichever thread removes an item.</summary>
        public EventHandler<ItemChangeEventArgs> Handler
            => (EventHandler<ItemChangeEventArgs>)Library.Invocations.Single(i => i.Method.Name == "add_ItemRemoved").Arguments[0];

        /// <summary>Waits until the first prune pass is inside the user listing (and held there).</summary>
        public void WaitForFirstPass() => Assert.True(_firstListingEntered.Wait(Until.Hang), "the first prune pass never started");
        public void ReleaseFirstPass() => _releaseFirstListing.Set();

        public int LogLines(string text)
            => Directory.GetFiles(Core.Root, "JellyfinEnhanced_*.log").Sum(log => File.ReadAllLines(log).Count(line => line.Contains(text)));

        public async ValueTask DisposeAsync()
        {
            ReleaseFirstPass();
            await Hook.StopAsync(CancellationToken.None);
            Core.Dispose();
        }
    }

    private static HiddenContentItem Entry(string itemId, string scope = "global")
        => new() { ItemId = itemId, Name = "Title " + itemId, Type = "Movie", HideScope = scope, HiddenAt = "2026-01-02T03:04:05Z" };

    private static UserHiddenContent Doc(params (string Key, HiddenContentItem Entry)[] entries)
        => new() { Items = entries.ToDictionary(e => e.Key, e => e.Entry) };

    // The prune runs off the event thread (on the base build, one task per removed item), so wait for its effect.
    private static Task WaitUntil(Func<bool> done, string what) => Until.True(done, what);

    /// <summary>Starts StopAsync and returns once its last pass waits for the one that is held, or has ended without waiting.</summary>
    private static async Task<Task> StopBehindTheHeldPass(Harness h, CancellationToken host)
    {
        var stop = Task.CompletedTask;
        var lastPass = await Until.PoolThreadOf(() => stop = h.Hook.StopAsync(host));
        Until.BlockedOrEnded(lastPass, stop);
        Assert.False(stop.IsCompleted, "StopAsync returned before the queued removals were pruned while the host still waited");
        return stop;
    }

    [Fact]
    public async Task RemovedItemsArePrunedForEveryUserAndEverythingElseIsKept()
    {
        await using var h = await Harness.StartAsync(users: 3);
        // Users are pruned in listing order, so once the last user's entries are gone every earlier user is done too.
        var (noFile, other, owner) = (h.Users[0], h.Users[1], h.Users[2]);
        Guid r1 = Guid.NewGuid(), r2 = Guid.NewGuid(), r3 = Guid.NewGuid(), kept = Guid.NewGuid();
        var ownerDoc = Doc(
            ("r1", Entry(r1.ToString())),
            ("r1-cw", Entry(r1.ToString("N"), "continuewatching")),
            ("r2", Entry(r2.ToString("D").ToUpperInvariant(), "homesections")),
            ("r3", Entry(r3.ToString(), "nextup")),
            ("kept", Entry(kept.ToString(), "nextup")),
            ("free-text", Entry("not-a-guid")),
            ("empty-id", Entry("")),
            ("empty-guid", Entry(Guid.Empty.ToString())));
        ownerDoc.Settings.FilterSearch = true;
        ownerDoc.Settings.ShowButtonLibrary = true;
        h.Save(owner, ownerDoc);
        h.Save(other, Doc(("r2", Entry(r2.ToString())), ("kept", Entry(kept.ToString("N")))));

        h.Raise(null); // events without an item, or with an empty id, are ignored
        h.Raise(new Movie { Id = Guid.Empty });
        h.Remove(r1, r2, r1, r3); // the same id can arrive twice

        await WaitUntil(() => !h.Read(owner).Items.Keys.Any(k => k.StartsWith('r')), "the owner's removed entries to be pruned");
        var after = h.Read(owner);
        Assert.Equal(new[] { "empty-guid", "empty-id", "free-text", "kept" }, after.Items.Keys.Order());
        var keptEntry = after.Items["kept"];
        Assert.Equal((kept.ToString(), "Title " + kept, "Movie", "nextup", "2026-01-02T03:04:05Z"),
            (keptEntry.ItemId, keptEntry.Name, keptEntry.Type, keptEntry.HideScope, keptEntry.HiddenAt));
        Assert.True(after.Settings.FilterSearch);
        Assert.True(after.Settings.ShowButtonLibrary);
        Assert.Equal(new[] { "kept" }, h.Read(other).Items.Keys);
        // A user without hidden content gets their folder, as every read-modify-write creates it, but no file.
        Assert.True(Directory.Exists(h.Dir(noFile)));
        Assert.False(File.Exists(Path.Combine(h.Dir(noFile), HiddenFile)));
    }

    [Theory]
    [InlineData("D", true)]
    [InlineData("D-upper", true)]
    [InlineData("N", true)]
    [InlineData("B", true)]
    [InlineData("P", true)]
    [InlineData("padded", true)]
    [InlineData("other-id", false)]
    [InlineData("truncated", false)]
    [InlineData("free-text", false)]
    public async Task StoredIdFormatsMatchTheRemovedItemExactlyAsThePlaybackMatcherDoes(string format, bool pruned)
    {
        await using var h = await Harness.StartAsync(users: 1);
        var user = h.Users[0];
        var removed = Guid.NewGuid();
        var stored = format switch
        {
            "D-upper" => removed.ToString("D").ToUpperInvariant(),
            "padded" => "  " + removed + " ",
            "other-id" => Guid.NewGuid().ToString(),
            "truncated" => removed.ToString("N")[..31],
            "free-text" => "Removed title",
            _ => removed.ToString(format),
        };
        h.Save(user, Doc(("sentinel", Entry(removed.ToString())), ("stored", Entry(stored))));

        h.Remove(removed);

        await WaitUntil(() => !h.Read(user).Items.ContainsKey("sentinel"), "the prune pass");
        Assert.Equal(!pruned, h.Read(user).Items.ContainsKey("stored"));
        // The playback-start consumer matches with the same rules.
        Assert.Equal(pruned, CwEventHelpers.IdMatches(stored, removed.ToString()));
    }

    [Theory]
    [InlineData("", "[ContinueWatching] Skipping orphan-prune for user")]
    [InlineData("{ not json", "[ContinueWatching] Orphan-prune failed for user")]
    public async Task ACorruptFileIsLeftAsItIsAndOtherUsersAreStillPruned(string corruptText, string warning)
    {
        await using var h = await Harness.StartAsync(users: 2);
        var (corrupt, owner) = (h.Users[0], h.Users[1]);
        Guid r1 = Guid.NewGuid(), r2 = Guid.NewGuid();
        Directory.CreateDirectory(h.Dir(corrupt));
        File.WriteAllText(Path.Combine(h.Dir(corrupt), HiddenFile), corruptText);
        h.Save(owner, Doc(("r1", Entry(r1.ToString())), ("r2", Entry(r2.ToString()))));

        h.Remove(r1, r2);

        await WaitUntil(() => h.Read(owner).Items.Count == 0, "the owner's entries to be pruned");
        Assert.Equal(corruptText, File.ReadAllText(Path.Combine(h.Dir(corrupt), HiddenFile)));
        Assert.Empty(Directory.GetFiles(h.Dir(corrupt), HiddenFile + ".corrupt-*"));
        // A line for each pass: one that has both removals does not try the file again for each of them.
        Assert.InRange(h.LogLines($"{warning} {corrupt.Id}"), 1, 2);
    }

    [Fact]
    public async Task ARemovalAfterEarlierPrunesFinishedIsStillPruned()
    {
        await using var h = await Harness.StartAsync(users: 1);
        var user = h.Users[0];
        Guid r1 = Guid.NewGuid(), r2 = Guid.NewGuid(), kept = Guid.NewGuid();
        h.Save(user, Doc(("r1", Entry(r1.ToString())), ("r2", Entry(r2.ToString())), ("kept", Entry(kept.ToString()))));

        h.Remove(r1);
        await WaitUntil(() => !h.Read(user).Items.ContainsKey("r1"), "the first removal");
        Assert.True(h.Read(user).Items.ContainsKey("r2"));

        h.Remove(r2);
        await WaitUntil(() => !h.Read(user).Items.ContainsKey("r2"), "the second removal");
        Assert.Equal(new[] { "kept" }, h.Read(user).Items.Keys);
    }

    // A removal whose user listing fails was lost for every user once, and with it the entry of a film that only got a better file.
    [Fact]
    public async Task WhatHappensWhileTheUsersCannotBeListedIsPrunedAndMovedLater()
    {
        await using var h = await Harness.StartAsync(users: 1);
        h.FailListing = 1;
        var user = h.Users[0];
        var removed = Guid.NewGuid();
        var (old, better) = (new Movie { Id = Guid.NewGuid(), Path = "/films/Film/Film WEBDL.mkv" }, new Movie { Id = Guid.NewGuid(), Path = "/films/Film/Film Bluray.mkv" });
        h.Save(user, Doc(("removed", Entry(removed.ToString())), ("film", Entry(old.Id.ToString())), ("kept", Entry(Guid.NewGuid().ToString()))));

        h.Remove(removed);
        h.Raise(old);
        h.Add(better);
        await WaitUntil(() => h.LogLines("[ContinueWatching] Orphan-prune background task failed:") == 1, "the failure warning");
        await WaitUntil(() => !h.Read(user).Items.ContainsKey("removed") && h.Read(user).Items.GetValueOrDefault("film")?.ItemId == better.Id.ToString(), "the next try");
        Assert.Equal(["film", "kept"], h.Read(user).Items.Keys.Order());
    }

    // Before batching each removal listed the users itself, so a listing that failed once lost one removal. When
    // several removals share a pass, a failed listing must not lose them all.
    [Fact]
    public async Task AFailedUserListingLosesAtMostOneRemovalWhenSeveralShareAPass()
    {
        await using var h = await Harness.StartAsync(users: 1, holdFirstPass: true);
        var user = h.Users[0];
        var removed = Enumerable.Range(0, 20).Select(_ => Guid.NewGuid()).ToArray();
        h.Save(user, Doc(removed.Select((id, i) => ("e" + i, Entry(id.ToString()))).Append(("kept", Entry(Guid.NewGuid().ToString()))).ToArray()));

        h.Remove(Guid.NewGuid()); // its pass is held, so the removals below queue together
        h.WaitForFirstPass();
        h.FailListing = 2; // the next listing fails once
        h.Remove(removed);
        h.ReleaseFirstPass();

        await WaitUntil(() => h.LogLines("[ContinueWatching] Orphan-prune background task failed:") == 1 && h.Read(user).Items.Count <= 2,
            "every removal but at most one to be pruned");
        Assert.Contains("kept", h.Read(user).Items.Keys);
    }

    // Before batching each removal had its own read-modify-write of each user's file, so a save that failed once lost
    // one removal for that user. When several removals share a pass, a failed save must not lose them all.
    [Fact]
    [UnsupportedOSPlatform("windows")]
    public async Task AFailedSaveLosesAtMostOneRemovalForThatUserWhenSeveralShareAPass()
    {
        if (OperatingSystem.IsWindows()) return; // the failure comes from a folder without write permission
        await using var h = await Harness.StartAsync(users: 3, holdFirstPass: true);
        var (first, failing, last) = (h.Users[0], h.Users[1], h.Users[2]);
        var removed = Enumerable.Range(0, 20).Select(_ => Guid.NewGuid()).ToArray();
        foreach (var user in h.Users)
        {
            h.Save(user, Doc(removed.Select((id, i) => ("e" + i, Entry(id.ToString()))).Append(("kept", Entry(Guid.NewGuid().ToString()))).ToArray()));
        }
        var dir = h.Dir(failing);
        var mode = File.GetUnixFileMode(dir);
        var readOnly = mode & ~(UnixFileMode.UserWrite | UnixFileMode.GroupWrite | UnixFileMode.OtherWrite);
        File.SetUnixFileMode(dir, readOnly);
        var probe = Path.Combine(dir, "probe");
        try
        {
            File.WriteAllText(probe, "");
            File.Delete(probe);
            return; // running as root, which ignores folder permissions
        }
        catch (UnauthorizedAccessException)
        {
        }
        finally
        {
            File.SetUnixFileMode(dir, mode);
        }

        // The first user's first prune save makes the failing user's folder read-only, and the failed save's own
        // error line (logged under that user's file lock) restores it, so exactly one save fails.
        var firstId = first.Id.ToString("N");
        var armed = 1;
        h.Manager.UserConfigurationSaved += (user, file) =>
        {
            if (user == firstId && file == HiddenFile && Interlocked.Exchange(ref armed, 0) == 1) File.SetUnixFileMode(dir, readOnly);
        };
        var saveFailed = $"Failed to save user configuration for user '{failing.Id:N}'";
        h.ManagerLogged += line =>
        {
            if (line.Contains(saveFailed, StringComparison.Ordinal)) File.SetUnixFileMode(dir, mode);
        };
        try
        {
            h.Remove(Guid.NewGuid()); // its pass is held, so the removals below queue together
            h.WaitForFirstPass();
            h.Remove(removed);
            h.ReleaseFirstPass();

            await WaitUntil(() => h.LogLines($"[ContinueWatching] Orphan-prune failed for user {failing.Id}") == 1
                && h.Read(first).Items.Count == 1 && h.Read(last).Items.Count == 1 && h.Read(failing).Items.Count <= 2,
                "every removal to be pruned, but at most one for the user whose save failed");
            Assert.All(h.Users, user => Assert.Contains("kept", h.Read(user).Items.Keys));
            Assert.Equal(1, h.LogLines(saveFailed));
        }
        finally
        {
            File.SetUnixFileMode(dir, mode);
        }
    }

    // A library scan, an API delete and the people/studio cleanup can raise ItemRemoved on different threads at once.
    // Every removal is still pruned, with no id left waiting for some later event.
    [Fact]
    public async Task RemovalsRaisedFromSeveralThreadsAtOnceAreAllPruned()
    {
        await using var h = await Harness.StartAsync(users: 2);
        var removed = Enumerable.Range(0, 200).Select(_ => Guid.NewGuid()).ToArray();
        foreach (var user in h.Users)
        {
            h.Save(user, Doc(removed.Select((id, i) => ("e" + i, Entry(id.ToString()))).Append(("kept", Entry(Guid.NewGuid().ToString()))).ToArray()));
        }
        var handler = h.Handler;
        const int threads = 4;
        using var start = new Barrier(threads);
        var raisers = Enumerable.Range(0, threads).Select(t => Task.Factory.StartNew(() =>
        {
            start.SignalAndWait();
            for (var i = t; i < removed.Length; i += threads)
            {
                handler(h.Library.Object, new ItemChangeEventArgs { Item = new Movie { Id = removed[i] } });
            }
        }, TaskCreationOptions.LongRunning)).ToArray();
        await Task.WhenAll(raisers);

        foreach (var user in h.Users)
        {
            await WaitUntil(() => h.Read(user).Items.Count == 1, "every removed entry to be pruned");
            Assert.Equal(new[] { "kept" }, h.Read(user).Items.Keys);
        }
        Assert.InRange(h.Listings, 1, removed.Length);
    }

    // Jellyfin 12 raises ItemRemoved for every recursive child of a deleted series, then for the series.
    [Fact]
    public async Task ABurstOfRemovalsIsPrunedWithOneReadModifyWritePerUserPerPass()
    {
        await using var h = await Harness.StartAsync(users: 3, holdFirstPass: true);
        var removed = Enumerable.Range(0, 200).Select(_ => Guid.NewGuid()).ToArray();
        var kept = Guid.NewGuid();
        foreach (var user in h.Users)
        {
            h.Save(user, Doc(removed.Select((id, i) => ("e" + i, Entry(id.ToString()))).Append(("kept", Entry(kept.ToString()))).ToArray()));
        }
        h.CountSaves();

        h.Remove(removed[0]);
        h.WaitForFirstPass(); // the first pass has taken removed[0] and is held
        h.Remove(removed[1..]);
        h.ReleaseFirstPass();

        foreach (var user in h.Users)
        {
            await WaitUntil(() => h.Read(user).Items.Count == 1, "every removed entry to be pruned");
            Assert.Equal(new[] { "kept" }, h.Read(user).Items.Keys);
        }
        // A user's save is counted just after their file is replaced. StopAsync waits for the running pass, so every
        // count is final once it returns.
        await h.Hook.StopAsync(CancellationToken.None);
        // One pass for the first id, one for the 199 queued while it ran: two listings and two saves per user,
        // where one task per removed item listed the users 200 times and saved each file 200 times.
        Assert.Equal(2, h.Listings);
        Assert.All(h.Users, user => Assert.Equal(2, h.Saves.GetValueOrDefault(user.Id)));
    }

    [Fact]
    public async Task StopAsyncReturnsOnlyAfterEveryQueuedRemovalIsPruned()
    {
        await using var h = await Harness.StartAsync(users: 2, holdFirstPass: true);
        var removed = Enumerable.Range(0, 20).Select(_ => Guid.NewGuid()).ToArray();
        foreach (var user in h.Users)
        {
            h.Save(user, Doc(removed.Select((id, i) => ("e" + i, Entry(id.ToString()))).Append(("kept", Entry(Guid.NewGuid().ToString()))).ToArray()));
        }

        h.Remove(removed[0]);
        h.WaitForFirstPass();
        h.Remove(removed[1..]);
        // Shutdown arrives while the first pass is still running.
        var stop = await StopBehindTheHeldPass(h, CancellationToken.None);
        h.ReleaseFirstPass();
        await stop.WaitAsync(Until.Hang);

        Assert.All(h.Users, user => Assert.Equal(new[] { "kept" }, h.Read(user).Items.Keys));
    }

    // The host cancels StopAsync's token when it stops waiting for shutdown. A pass stuck on I/O or a file lock (held
    // here) must not hold shutdown past that, and the removals it and the queue hold are still pruned once it finishes.
    [Fact]
    public async Task StopAsyncStopsWaitingWhenTheHostGivesUpAndQueuedRemovalsAreStillPruned()
    {
        await using var h = await Harness.StartAsync(users: 2, holdFirstPass: true);
        var removed = Enumerable.Range(0, 20).Select(_ => Guid.NewGuid()).ToArray();
        foreach (var user in h.Users)
        {
            h.Save(user, Doc(removed.Select((id, i) => ("e" + i, Entry(id.ToString()))).Append(("kept", Entry(Guid.NewGuid().ToString()))).ToArray()));
        }

        h.Remove(removed[0]);
        h.WaitForFirstPass();
        h.Remove(removed[1..]);
        using var hostGivesUp = new CancellationTokenSource();
        var stop = await StopBehindTheHeldPass(h, hostGivesUp.Token);

        hostGivesUp.Cancel();
        await Until.True(() => stop.IsCompleted, "StopAsync heeds the host's token");
        await stop;
        Assert.All(h.Users, user => Assert.Equal(removed.Length + 1, h.Read(user).Items.Count)); // the pass is still held

        h.ReleaseFirstPass();
        foreach (var user in h.Users)
        {
            await WaitUntil(() => h.Read(user).Items.Count == 1, "every removed entry to be pruned");
            Assert.Equal(new[] { "kept" }, h.Read(user).Items.Keys);
        }
    }

    private static Movie Film(string path, string? tmdb = null)
    {
        var film = new Movie { Id = Guid.NewGuid(), Path = path };
        if (tmdb != null) film.ProviderIds["Tmdb"] = tmdb;
        return film;
    }

    // Radarr or Sonarr replaces a file by a better one: a new id for Jellyfin, and the old one is removed, in either order.
    [Theory]
    [InlineData("film", false)]
    [InlineData("film", true)]
    [InlineData("film without a number", false)]
    [InlineData("film without a number", true)]
    [InlineData("film in a renamed folder", false)]
    [InlineData("film in a renamed folder", true)]
    [InlineData("episode", false)]
    [InlineData("episode", true)]
    [InlineData("series in a renamed folder", false)]
    [InlineData("series in a renamed folder", true)]
    [InlineData("season in a renamed folder", false)]
    [InlineData("season in a renamed folder", true)]
    public async Task AHiddenTitleWhoseFileIsReplacedStaysHiddenForWhoHidIt(string title, bool addedFirst)
    {
        await using var h = await Harness.StartAsync(users: 2);
        var (owner, other) = (h.Users[0], h.Users[1]);
        var series = Guid.NewGuid();
        var tmdb = title.Contains("without") || title == "episode" || title.StartsWith("season", StringComparison.Ordinal) ? null : "603";
        (BaseItem Old, BaseItem New) files = title switch
        {
            "episode" => (new Episode { Path = "/shows/Show/Season 1/Show S01E02 WEBDL.mkv", SeriesId = series, ParentIndexNumber = 1, IndexNumber = 2 }, new Episode { Path = "/shows/Show/Season 1/Show S01E02 Bluray.mkv" }),
            "season in a renamed folder" => (new Season { Path = "/shows/Show/Season 01", SeriesId = series, IndexNumber = 1 }, new Season { Path = "/shows/Show/Season 1", SeriesId = series, IndexNumber = 1 }),
            "series in a renamed folder" => (new Series { Path = "/shows/Show" }, new Series { Path = "/shows/Show (2020)" }),
            "film in a renamed folder" => (Film("/films/Film/Film.mkv"), Film("/films/Film (2020)/Film.mkv")),
            _ => (Film("/films/Film/Film WEBDL.mkv"), Film("/films/Film/Film Bluray.mkv")),
        };
        foreach (var item in new[] { files.Old, files.New }) item.Id = Guid.NewGuid();
        if (tmdb != null) files.Old.ProviderIds["Tmdb"] = tmdb;
        var (id, stays) = (files.Old.Id, Guid.NewGuid());
        h.Save(owner, Doc((id.ToString(), Entry(id.ToString())), ("row", Entry(id.ToString("N"), "continuewatching")), ("stays", Entry(stays.ToString()))));
        h.Save(other, Doc(("stays", Entry(stays.ToString()))));

        if (addedFirst)
        {
            h.Add(files.New);
            // Its own folder says enough. Of any other it is known which title it is once Jellyfin has read it in.
            if (title.Contains("renamed")) h.ReadIn(files.New, tmdb);
        }

        h.Raise(files.Old);
        if (!addedFirst)
        {
            await WaitUntil(() => h.Read(owner).Items.Count == 1, "the entries of the old file to go");
            h.Add(files.New);
        }

        // Which title the new file is comes only now.
        if (files.New is Episode episode) (episode.SeriesId, episode.ParentIndexNumber, episode.IndexNumber) = (series, 1, 2);
        h.ReadIn(files.New, tmdb);
        h.ReadIn(files.New, tmdb);
        await h.Hook.StopAsync(CancellationToken.None);

        var (now, after) = (files.New.Id, h.Read(owner).Items);
        Assert.Equal(new[] { now.ToString(), "row", "stays" }.Order(), after.Keys.Order());
        Assert.Equal((now.ToString(), "Title " + id, "Movie", "global", "2026-01-02T03:04:05Z"),
            (after[now.ToString()].ItemId, after[now.ToString()].Name, after[now.ToString()].Type, after[now.ToString()].HideScope, after[now.ToString()].HiddenAt));
        Assert.Equal((now.ToString("N"), "continuewatching"), (after["row"].ItemId, after["row"].HideScope));
        Assert.Equal(new[] { "stays" }, h.Read(other).Items.Keys);
    }

    // The entries of a deleted title go. They are back with the title itself, for as long as that may be a scan or a download.
    [Fact]
    public async Task TheEntriesOfADeletedTitleComeBackOnlyWithTheSameTitle()
    {
        await using var h = await Harness.StartAsync(users: 1);
        var user = h.Users[0];
        var old = Film("/films/Film/Film.mkv", "603");
        h.Save(user, Doc((old.Id.ToString(), Entry(old.Id.ToString()))));
        h.Raise(old);
        await WaitUntil(() => h.Read(user).Items.Count == 0, "the entry to go");

        foreach (var film in new[] { Film("/films/Film/Another film.mkv", "604"), Film("/films/Unknown/Film.mkv") })
        {
            h.Add(film);
            h.ReadIn(film);
        }

        h.Add(old);
        await WaitUntil(() => h.Read(user).Items.Count != 0, "the entry to come back");
        await h.Hook.StopAsync(CancellationToken.None);
        Assert.Equal(new[] { old.Id.ToString() }, h.Read(user).Items.Keys);
    }

    // The same film in another library. One that came after the user hid the film can be the one they mean, and one they knew then
    // is as they left it.
    [Theory]
    [InlineData("a better file in the same folder", true)]
    [InlineData("a better file in a renamed folder", true)]
    [InlineData("a better file in the same folder, hidden when the copy was there", false)]
    [InlineData("a better file in a renamed folder, hidden when the copy was there", false)]
    [InlineData("deleted", true)]
    [InlineData("deleted, hidden when the copy was there", false)]
    public async Task OnlyACopyTheUserKnewWhenTheyHidTheFilmStaysVisible(string happens, bool copyToo)
    {
        await using var h = await Harness.StartAsync(users: 1);
        var user = h.Users[0];
        var (old, copy) = (Film("/films/Film/Film WEBDL.mkv", "603"), Film("/films-4k/Film/Film.mkv", "603"));
        h.Add(copy);
        var entry = Entry(old.Id.ToString());
        if (happens.Contains("when the copy")) entry.HiddenAt = DateTime.UtcNow.ToString("o");
        h.Save(user, Doc((old.Id.ToString(), entry), ("stays", Entry(Guid.NewGuid().ToString()))));
        h.Raise(old);
        await WaitUntil(() => !h.Read(user).Items.ContainsKey(old.Id.ToString()), "the entry of the old file to go");
        var better = Film(happens.Contains("renamed") ? "/films/Film (2020)/Film Bluray.mkv" : "/films/Film/Film Bluray.mkv", "603");
        if (!happens.StartsWith("deleted")) h.Add(better);
        h.ReadIn(copy, "603");
        await h.Hook.StopAsync(CancellationToken.None);
        List<string> hidden = ["stays"];
        if (copyToo) hidden.Add(copy.Id.ToString());
        if (!happens.StartsWith("deleted")) hidden.Add(better.Id.ToString());
        Assert.Equal(hidden.Order(), h.Read(user).Items.Keys.Order());
    }

    // An entry can be stored under a key that does not name the title, and there is only one of those.
    [Fact]
    public async Task AnEntryUnderAnotherKeyHidesEveryNewCopy()
    {
        await using var h = await Harness.StartAsync(users: 1);
        var user = h.Users[0];
        var (old, first, second) = (Film("/films/Film/Film.mkv", "603"), Film("/films/Film (2020)/Film.mkv", "603"), Film("/films-4k/Film/Film.mkv", "603"));
        h.Save(user, Doc(("film", Entry(old.Id.ToString("N"))), ("stays", Entry(Guid.NewGuid().ToString()))));
        h.Raise(old);
        h.Add(first);
        h.Add(second);
        await h.Hook.StopAsync(CancellationToken.None);
        var items = h.Read(user).Items;
        Assert.Equal(new[] { "film", second.Id.ToString("N"), "stays" }.Order(), items.Keys.Order());
        Assert.Equal((first.Id.ToString("N"), second.Id.ToString("N")), (items["film"].ItemId, items[second.Id.ToString("N")].ItemId));
    }

    // A film is copied to another disk, and the old folder goes in a later scan. What the user decides from then on counts, also
    // when Jellyfin has read more about the film, and when the old folder is back.
    [Fact]
    public async Task ATitleTheUserShowedAgainStaysVisible()
    {
        await using var h = await Harness.StartAsync(users: 2);
        var (owner, other) = (h.Users[0], h.Users[1]);
        var (old, moved) = (new Series { Id = Guid.NewGuid(), Path = "/disk1/Show" }, new Series { Id = Guid.NewGuid(), Path = "/disk2/Show" });
        foreach (var show in new[] { old, moved }) show.ProviderIds["Tmdb"] = "603";
        foreach (var user in h.Users) h.Save(user, Doc((old.Id.ToString(), Entry(old.Id.ToString())), ("stays", Entry(Guid.NewGuid().ToString()))));
        h.Add(moved);
        h.Raise(old);
        await WaitUntil(() => h.Users.All(user => h.Read(user).Items.ContainsKey(moved.Id.ToString())), "the entry to follow");

        var shown = h.Read(owner);
        shown.Items.Remove(moved.Id.ToString());
        h.Save(owner, shown);
        h.ReadIn(moved);
        h.Add(old);
        await h.Hook.StopAsync(CancellationToken.None);
        Assert.Equal(["stays"], h.Read(owner).Items.Keys);
        // Who decided nothing has both hidden.
        Assert.Equal(new[] { old.Id.ToString(), moved.Id.ToString(), "stays" }.Order(), h.Read(other).Items.Keys.Order());
    }

    // A folder is used again for another film, and Jellyfin finds out which one it is only after it has reported it.
    [Fact]
    public async Task AnotherFilmInTheSameFolderIsNotHidden()
    {
        await using var h = await Harness.StartAsync(users: 1);
        var user = h.Users[0];
        var (old, other) = (Film("/films/New/Film.mkv", "603"), Film("/films/New/Other film.mkv"));
        h.Save(user, Doc((old.Id.ToString(), Entry(old.Id.ToString())), ("stays", Entry(Guid.NewGuid().ToString()))));
        h.Raise(old);
        h.Add(other);
        await WaitUntil(() => h.Read(user).Items.ContainsKey(other.Id.ToString()), "it could be the same film");
        h.ReadIn(other, "604");
        await WaitUntil(() => h.Read(user).Items.Count == 1, "the entry to go again");
        // The film itself is hidden wherever it comes back.
        var back = Film("/films/Film/Film.mkv", "603");
        h.Add(back);
        await h.Hook.StopAsync(CancellationToken.None);
        Assert.Equal(new[] { back.Id.ToString(), "stays" }.Order(), h.Read(user).Items.Keys.Order());
    }

    // The disk is full, or a backup program holds the file, just when the entry is to be put back.
    [Fact]
    public async Task AnEntryThatCouldNotBePutBackIsPutBackLater()
    {
        await using var h = await Harness.StartAsync(users: 1);
        var user = h.Users[0];
        var (old, better) = (Film("/films/Film/Film WEBDL.mkv"), Film("/films/Film/Film Bluray.mkv"));
        h.Save(user, Doc((old.Id.ToString(), Entry(old.Id.ToString())), ("stays", Entry(Guid.NewGuid().ToString()))));
        h.Raise(old);
        await WaitUntil(() => h.Read(user).Items.Count == 1, "the entry of the old file to go");
        using (new FileStream(Path.Combine(h.Dir(user), HiddenFile), FileMode.Open, FileAccess.Read, FileShare.None))
        {
            h.Add(better);
            await WaitUntil(() => h.LogLines($"[ContinueWatching] Orphan-prune failed for user {user.Id}") > 0, "the failure");
        }

        await WaitUntil(() => h.Read(user).Items.ContainsKey(better.Id.ToString()), "the entry to come back");
    }

    // Both files were there for a while, and the user hid the new one in one row only.
    [Theory]
    [InlineData("global", "continuewatching", "global")]
    [InlineData("nextup", "continuewatching", "homesections")]
    public async Task WhatIsHiddenOfBothFilesIsAddedUp(string ofTheOld, string ofTheNew, string scope)
    {
        await using var h = await Harness.StartAsync(users: 1);
        var user = h.Users[0];
        var (old, better) = (Film("/films/Film/Film WEBDL.mkv", "603"), Film("/films/Film/Film Bluray.mkv", "603"));
        h.Add(better);
        h.Save(user, Doc((old.Id.ToString(), Entry(old.Id.ToString(), ofTheOld)), (better.Id.ToString(), Entry(better.Id.ToString(), ofTheNew))));
        h.Raise(old);
        await h.Hook.StopAsync(CancellationToken.None);
        var entry = Assert.Single(h.Read(user).Items);
        Assert.Equal((better.Id.ToString(), better.Id.ToString(), scope), (entry.Key, entry.Value.ItemId, entry.Value.HideScope));
    }

    // Playing a title that is hidden in both rows takes it back into Continue Watching. The next better file of that day leaves it
    // there, also when another copy was not played.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ATitlePlayedSinceItsFileWasReplacedStaysInContinueWatchingWithTheNextFile(bool copy)
    {
        await using var h = await Harness.StartAsync(users: 1);
        var user = h.Users[0];
        var (old, better, best) = (Film("/films/Film/Film WEBDL.mkv", "603"), Film("/films/Film/Film Bluray.mkv", "603"), Film("/films/Film/Film Remux.mkv", "603"));
        var other = Film("/films-4k/Film/Film.mkv", "603");
        h.Save(user, Doc((old.Id.ToString(), Entry(old.Id.ToString(), "homesections"))));
        h.Raise(old);
        h.Add(better);
        if (copy) h.Add(other);
        await WaitUntil(() => h.Read(user).Items.Count == (copy ? 2 : 1) && h.Read(user).Items.ContainsKey(better.Id.ToString()), "the entry to follow");

        var played = h.Read(user);
        played.Items[better.Id.ToString()].HideScope = "nextup";
        h.Save(user, played);
        h.Raise(better);
        h.Add(best);
        await h.Hook.StopAsync(CancellationToken.None);
        Assert.Equal("nextup", h.Read(user).Items[best.Id.ToString()].HideScope);
        if (copy) Assert.Equal("homesections", h.Read(user).Items[other.Id.ToString()].HideScope);
        Assert.Equal(copy ? 2 : 1, h.Read(user).Items.Count);
    }

    // Nor does it come out again when the copy that was not played goes.
    [Fact]
    public async Task ATitlePlayedSinceItsFileWasReplacedStaysInContinueWatchingWhenAnotherCopyGoes()
    {
        await using var h = await Harness.StartAsync(users: 1);
        var user = h.Users[0];
        var (old, better, other) = (Film("/films/Film/Film WEBDL.mkv", "603"), Film("/films/Film/Film Bluray.mkv", "603"), Film("/films-4k/Film/Film.mkv", "603"));
        h.Save(user, Doc((old.Id.ToString(), Entry(old.Id.ToString(), "homesections"))));
        h.Raise(old);
        h.Add(better);
        h.Add(other);
        await WaitUntil(() => h.Read(user).Items.Count == 2 && h.Read(user).Items.ContainsKey(better.Id.ToString()), "the entry to follow");

        var played = h.Read(user);
        played.Items[better.Id.ToString()].HideScope = "nextup";
        h.Save(user, played);
        h.Raise(other);
        await h.Hook.StopAsync(CancellationToken.None);
        var entry = Assert.Single(h.Read(user).Items);
        Assert.Equal((better.Id.ToString(), "nextup"), (entry.Key, entry.Value.HideScope));
    }

    // StopAsync unsubscribes, but Jellyfin can already be raising ItemRemoved with the hook's handler in hand.
    [Fact]
    public async Task ARemovalRaisedAfterStopAsyncIsStillPruned()
    {
        await using var h = await Harness.StartAsync(users: 2);
        Guid removed = Guid.NewGuid(), kept = Guid.NewGuid();
        foreach (var user in h.Users)
        {
            h.Save(user, Doc(("removed", Entry(removed.ToString())), ("kept", Entry(kept.ToString()))));
        }
        var handler = h.Handler; // the delegate an in-flight ReportItemRemoved already holds

        await h.Hook.StopAsync(CancellationToken.None);
        handler(h.Library.Object, new ItemChangeEventArgs { Item = new Movie { Id = removed } });

        foreach (var user in h.Users)
        {
            await WaitUntil(() => !h.Read(user).Items.ContainsKey("removed"), "the removal raised after stop to be pruned");
            Assert.Equal(new[] { "kept" }, h.Read(user).Items.Keys);
        }
    }
}
