using System.Collections.Concurrent;
using System.Linq.Expressions;
using System.Runtime.Versioning;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.EventHandlers;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using Microsoft.Extensions.Logging;
using Moq;

namespace JE.Tests;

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
            // Jellyfin 10.11.9+ and 12 expose GetUsers(); older 10.11 a Users property (UserManagerExtensions).
            var parameter = Expression.Parameter(typeof(IUserManager), "u");
            var method = typeof(IUserManager).GetMethod("GetUsers", Type.EmptyTypes);
            Expression body = method != null ? Expression.Call(parameter, method) : Expression.Property(parameter, "Users");
            userManager.Setup(Expression.Lambda<Func<IUserManager, IEnumerable<User>>>(body, parameter)).Returns(() =>
            {
                var call = Interlocked.Increment(ref _listings);
                if (call == 1)
                {
                    _firstListingEntered.Set();
                    _releaseFirstListing.Wait(TimeSpan.FromSeconds(30));
                }
                if (call == FailListing) throw new InvalidOperationException("user store unavailable");
                return Users;
            });
            Manager = new UserConfigurationManager(Core.Paths.Object, new Logger(Core.Paths.Object, new LogCallback(line => ManagerLogged?.Invoke(line))));
            Manager.UserConfigurationSaved += (user, file) =>
            {
                if (Volatile.Read(ref _countSaves) && file == HiddenFile) Saves.AddOrUpdate(Guid.Parse(user), 1, (_, n) => n + 1);
            };
            Hook = new ContinueWatchingLibraryHook(Library.Object, Manager, userManager.Object, Core.Logger);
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

        public void Raise(Movie? item)
            => Library.Raise(l => l.ItemRemoved += null, Library.Object, new ItemChangeEventArgs { Item = item! });

        /// <summary>The handler the hook subscribed to ItemRemoved, which Jellyfin invokes from whichever thread removes an item.</summary>
        public EventHandler<ItemChangeEventArgs> Handler
            => (EventHandler<ItemChangeEventArgs>)Library.Invocations.Single(i => i.Method.Name == "add_ItemRemoved").Arguments[0];

        /// <summary>Waits until the first prune pass is inside the user listing (and held there).</summary>
        public void WaitForFirstPass() => Assert.True(_firstListingEntered.Wait(TimeSpan.FromSeconds(15)), "the first prune pass never started");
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

    private sealed class LogCallback(Action<string> onLine) : ILoggerFactory, ILogger
    {
        public ILogger CreateLogger(string categoryName) => this;
        public void AddProvider(ILoggerProvider provider) { }
        public void Dispose() { }
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
            => onLine(formatter(state, exception));
    }

    private static HiddenContentItem Entry(string itemId, string scope = "global")
        => new() { ItemId = itemId, Name = "Title " + itemId, Type = "Movie", HideScope = scope, HiddenAt = "2026-01-02T03:04:05Z" };

    private static UserHiddenContent Doc(params (string Key, HiddenContentItem Entry)[] entries)
        => new() { Items = entries.ToDictionary(e => e.Key, e => e.Entry) };

    // The prune runs off the event thread (on the base build, one task per removed item), so wait for its effect.
    private static async Task WaitUntil(Func<bool> done, string what)
    {
        var deadline = DateTime.UtcNow.AddSeconds(15);
        while (!done())
        {
            if (DateTime.UtcNow > deadline) Assert.Fail("Timed out waiting for " + what);
            await Task.Delay(10);
        }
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
    [InlineData("", "CW: skipping orphan-prune for user")]
    [InlineData("{ not json", "CW: orphan-prune failed for user")]
    public async Task ACorruptFileIsQuarantinedOnceAndOtherUsersAreStillPruned(string corruptText, string warning)
    {
        await using var h = await Harness.StartAsync(users: 2);
        var (corrupt, owner) = (h.Users[0], h.Users[1]);
        Guid r1 = Guid.NewGuid(), r2 = Guid.NewGuid();
        Directory.CreateDirectory(h.Dir(corrupt));
        File.WriteAllText(Path.Combine(h.Dir(corrupt), HiddenFile), corruptText);
        h.Save(owner, Doc(("r1", Entry(r1.ToString())), ("r2", Entry(r2.ToString()))));

        h.Remove(r1, r2);

        await WaitUntil(() => h.Read(owner).Items.Count == 0, "the owner's entries to be pruned");
        Assert.False(File.Exists(Path.Combine(h.Dir(corrupt), HiddenFile)));
        var backup = Assert.Single(Directory.GetFiles(h.Dir(corrupt), HiddenFile + ".corrupt-*"));
        Assert.Equal(corruptText, File.ReadAllText(backup));
        Assert.Equal(1, h.LogLines($"{warning} {corrupt.Id}"));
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

    // A removal whose user listing fails is lost for every user, as before batching; later removals still prune.
    [Fact]
    public async Task AFailedUserListingLosesThatRemovalAndLaterRemovalsStillPrune()
    {
        await using var h = await Harness.StartAsync(users: 1);
        h.FailListing = 1;
        var user = h.Users[0];
        Guid r1 = Guid.NewGuid(), r2 = Guid.NewGuid();
        h.Save(user, Doc(("r1", Entry(r1.ToString())), ("r2", Entry(r2.ToString()))));

        h.Remove(r1);
        await WaitUntil(() => h.LogLines("CW: orphan-prune background task failed:") == 1, "the failure warning");
        h.Remove(r2);
        await WaitUntil(() => !h.Read(user).Items.ContainsKey("r2"), "the second removal");
        Assert.Equal(new[] { "r1" }, h.Read(user).Items.Keys);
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

        await WaitUntil(() => h.LogLines("CW: orphan-prune background task failed:") == 1 && h.Read(user).Items.Count <= 2,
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

            await WaitUntil(() => h.LogLines($"CW: orphan-prune failed for user {failing.Id}") == 1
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
        var release = Task.Run(async () => { await Task.Delay(200); h.ReleaseFirstPass(); });
        await h.Hook.StopAsync(CancellationToken.None);

        Assert.All(h.Users, user => Assert.Equal(new[] { "kept" }, h.Read(user).Items.Keys));
        await release;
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
        var stop = Task.Run(() => h.Hook.StopAsync(hostGivesUp.Token));
        await Task.Delay(200);
        Assert.False(stop.IsCompleted, "StopAsync returned before the queued removals were pruned while the host still waited");

        hostGivesUp.Cancel();
        Assert.True(await Task.WhenAny(stop, Task.Delay(TimeSpan.FromSeconds(5))) == stop, "StopAsync ignored the host's token");
        await stop;
        Assert.All(h.Users, user => Assert.Equal(removed.Length + 1, h.Read(user).Items.Count)); // the pass is still held

        h.ReleaseFirstPass();
        foreach (var user in h.Users)
        {
            await WaitUntil(() => h.Read(user).Items.Count == 1, "every removed entry to be pruned");
            Assert.Equal(new[] { "kept" }, h.Read(user).Items.Keys);
        }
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
