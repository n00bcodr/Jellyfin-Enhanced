using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests.Features.SpoilerGuard;

/// <summary>
/// A guard asked for in the Seerr window before its title is in the library, while the title arrives, another tab
/// switches the guard off, or another user asks for the same title.
/// </summary>
[Collection("Plugin singleton")]
public class PrivacyPendingRaceTests
{
    private static int _tmdbId = 1960000;

    /// <summary>A server with one title that is not in the library until <see cref="Arrive"/>, and two users.</summary>
    private sealed class Server : IDisposable
    {
        private readonly ApiPluginFixture _plugin = new();
        private readonly Mock<ILibraryManager> _library = new();
        private readonly Mock<IUserManager> _users = new();
        private readonly SpoilerUserResolver _resolver;
        private int _lookups;
        private bool _arrived;

        public Server(bool series)
        {
            _plugin.Plugin.Configuration.SpoilerBlurEnabled = true;
            Tmdb = Interlocked.Increment(ref _tmdbId).ToString(System.Globalization.CultureInfo.InvariantCulture);
            Kind = series ? "tv" : "movie";
            Item = series ? new Series { Id = Guid.NewGuid(), Name = "Title" } : new Movie { Id = Guid.NewGuid(), Name = "Title" };
            Item.ProviderIds = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) { ["Tmdb"] = Tmdb };
            _users.Setup(u => u.GetUserById(It.IsAny<Guid>())).Returns((Guid id) => id == Alice.Id ? Alice : id == Bob.Id ? Bob : null);
            _library.Setup(l => l.GetItemById<BaseItem>(Item.Id, It.IsAny<User>())).Returns(() => _arrived ? Item : null);
            _library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns([]);
            _library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.HasAnyProviderId != null))).Returns(() =>
            {
                if (++_lookups == 2) BeforeSecondLookup?.Invoke();
                return _arrived ? [Item] : [];
            });
            _library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.HasAnyProviderIds != null))).Returns(() => _arrived ? [Item] : []);
            _resolver = new SpoilerUserResolver(_plugin.Core.Manager, _library.Object, _plugin.Core.Logger, null!);
        }

        public User Alice { get; } = new("alice", "default", "default") { Id = Guid.NewGuid() };

        public User Bob { get; } = new("bob", "default", "default") { Id = Guid.NewGuid() };

        public BaseItem Item { get; }

        public string Tmdb { get; }

        public string Kind { get; }

        public string PendingKey => $"{Kind}:{Tmdb}";

        /// <summary>Runs when the request that records the title looks for it again.</summary>
        public Action? BeforeSecondLookup { get; set; }

        public void Arrive() => _arrived = true;

        private JeSpoilerGuardController Controller(User user)
        {
            var controller = (JeSpoilerGuardController)ApiAssetTests.Controller(typeof(JeSpoilerGuardController), _plugin.Core, _library.Object, _users.Object, _plugin.Core.Manager, _resolver);
            controller.HttpContext.User = PrivacyPolicyTests.Principal(user.Id);
            return controller;
        }

        public IActionResult On(User user) => Controller(user).EnableSpoilerBlurPending(Kind, Tmdb);

        public IActionResult Off(User user) => Controller(user).DisableSpoilerBlurPending(Kind, Tmdb);

        public UserSpoilerBlur State(User user) => _plugin.Core.Manager.GetUserConfiguration<UserSpoilerBlur>(user.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName);

        public string[] Guarded(User user) => [.. State(user).Series.Keys, .. State(user).Movies.Keys];

        /// <summary>The server starts again: who waits for what is read from the users' files.</summary>
        /// <param name="running">What happens while it runs.</param>
        public async Task Restart(Action running)
        {
            SpoilerSeerrPendingPromoter.UnregisterPending(PendingKey, Alice.Id);
            using var stop = new CancellationTokenSource();
            var promoter = Promoter();
            await promoter.StartAsync(stop.Token);
            running();
            Report();
            Assert.True(promoter.WaitForSweepsAsync().Wait(Until.Hang));
            await promoter.StopAsync(stop.Token);
        }

        /// <summary>Jellyfin reports the title to what runs since <see cref="Restart"/>.</summary>
        public void Report() => _library.Raise(library => library.ItemAdded += null, _library.Object, new ItemChangeEventArgs { Item = Item });

        private SpoilerSeerrPendingPromoter Promoter()
        {
            var promoter = PrivacyAutoEnableTests.Build<SpoilerSeerrPendingPromoter>(_library.Object, _users.Object, _plugin.Core.Manager, _plugin.Core.Paths.Object, _plugin.Core.Logger, _resolver);
            promoter.SweepSettleDelay = TimeSpan.Zero;
            promoter.ReadAgainAfter = TimeSpan.FromMilliseconds(1);
            return promoter;
        }

        public string GuardFile(User user) => Path.Combine(_plugin.Core.ConfigRoot, user.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName);

        /// <summary>Jellyfin reports the title, and the background promotion that follows is done.</summary>
        public void Sweep()
        {
            var promoter = Promoter();
            // Its start also reads who waits from disk, which would repair what these tests look for.
            var added = (EventHandler<ItemChangeEventArgs>)typeof(SpoilerSeerrPendingPromoter).GetMethod("OnItemAdded", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!
                .CreateDelegate(typeof(EventHandler<ItemChangeEventArgs>), promoter);
            added(null, new ItemChangeEventArgs { Item = Item });
            Assert.True(promoter.WaitForSweepsAsync().Wait(Until.Hang));
        }

        public void Dispose()
        {
            foreach (var user in new[] { Alice, Bob })
            {
                SpoilerSeerrPendingPromoter.UnregisterPending(PendingKey, user.Id);
                SpoilerUserResolver.InvalidateUser(user.Id.ToString("N"));
            }

            _resolver.Dispose();
            _plugin.Dispose();
        }
    }

    private static System.Text.Json.JsonElement Json(IActionResult answer) => System.Text.Json.JsonSerializer.SerializeToElement(Assert.IsAssignableFrom<ObjectResult>(answer).Value);

    // Files from before a field could no longer be empty hold a null for it; every other reader passes over it.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AWaitingGuardSurvivesARestartWhenAnotherFieldOfTheFileIsNull(bool series)
    {
        using var server = new Server(series);
        Assert.IsType<OkObjectResult>(server.On(server.Alice));
        var file = server.GuardFile(server.Alice);
        var stored = Newtonsoft.Json.Linq.JObject.Parse(File.ReadAllText(file));
        stored["Prefs"]!["SkipDisableConfirm"] = null;
        File.WriteAllText(file, stored.ToString());

        await server.Restart(server.Arrive);

        Assert.Equal([server.Item.Id.ToString("N")], server.Guarded(server.Alice));
    }

    // A backup or a virus scanner can hold the file just when the server starts.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AWaitingGuardSurvivesARestartDuringWhichItsFileIsHeld(bool series)
    {
        using var server = new Server(series);
        Assert.IsType<OkObjectResult>(server.On(server.Alice));
        var held = new FileStream(server.GuardFile(server.Alice), FileMode.Open, FileAccess.ReadWrite, FileShare.None);

        await server.Restart(() =>
        {
            Assert.False(SpoilerSeerrPendingPromoter.IsAwaited(server.PendingKey));
            held.Dispose();
            server.Arrive();
        });

        Assert.Equal([server.Item.Id.ToString("N")], server.Guarded(server.Alice));
    }

    // The drive comes back, or its rights are repaired, while the server runs: this person's folder, everybody's, or the one above.
    [Theory]
    [InlineData(0)]
    [InlineData(1)]
    [InlineData(2)]
    [System.Runtime.Versioning.UnsupportedOSPlatform("windows")]
    public async Task AWaitingGuardSurvivesARestartDuringWhichItsFolderDoesNotOpen(int above)
    {
        if (ClosedFolder.OpensAnyway) return;
        using var server = new Server(true);
        Assert.IsType<OkObjectResult>(server.On(server.Alice));
        var folder = Path.GetDirectoryName(server.GuardFile(server.Alice))!;
        for (var i = 0; i < above; i++) folder = Path.GetDirectoryName(folder)!;
        using var closed = new ClosedFolder(folder);

        await server.Restart(() =>
        {
            server.Report();
            Assert.False(SpoilerSeerrPendingPromoter.IsAwaited(server.PendingKey));
            closed.Dispose();
            server.Arrive();
        });

        Assert.Equal([server.Item.Id.ToString("N")], server.Guarded(server.Alice));
    }

    // What held it broke off while writing it. Whoever else waits for a title does not wait for that file.
    [Fact]
    public async Task AFileThatIsDamagedOnceItCanBeReadHoldsUpNobodyElse()
    {
        using var server = new Server(true);
        Assert.IsType<OkObjectResult>(server.On(server.Alice));
        Assert.IsType<OkObjectResult>(server.On(server.Bob));
        var held = new FileStream(server.GuardFile(server.Alice), FileMode.Open, FileAccess.ReadWrite, FileShare.None);

        await server.Restart(() =>
        {
            held.SetLength(held.Length / 2);
            held.Dispose();
            server.Arrive();
        });

        Assert.Equal([server.Item.Id.ToString("N")], server.Guarded(server.Bob));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void AGuardSwitchedOffInAnotherTabWhileItsTitleArrivesStaysOff(bool series)
    {
        using var server = new Server(series);
        server.BeforeSecondLookup = () =>
        {
            Assert.IsType<OkObjectResult>(server.Off(server.Alice));
            Assert.Empty(server.State(server.Alice).PendingTmdb);
            server.Arrive();
        };
        var answer = Assert.IsAssignableFrom<ObjectResult>(server.On(server.Alice));
        Assert.Equal(409, answer.StatusCode);
        Assert.False(Json(answer).GetProperty("success").GetBoolean());
        Assert.Empty(server.Guarded(server.Alice));
        Assert.Empty(server.State(server.Alice).PendingTmdb);
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public void ATitleThatArrivesWhileItIsRecordedIsGuardedOnceWhoeverPromotesIt(bool series, bool sweptFirst)
    {
        using var server = new Server(series);
        server.BeforeSecondLookup = () =>
        {
            server.Arrive();
            if (!sweptFirst) return;
            server.Sweep();
            Assert.Single(server.Guarded(server.Alice));
        };
        var answer = server.On(server.Alice);
        Assert.IsType<OkObjectResult>(answer);
        Assert.Equal(series ? "series" : "movie", Json(answer).GetProperty("promoted").GetString());
        Assert.Equal([server.Item.Id.ToString("N")], server.Guarded(server.Alice));
        Assert.Empty(server.State(server.Alice).PendingTmdb);
    }

    // The last user who waited for a title stops waiting as another starts: the other must still be found when it arrives.
    [Fact]
    public async Task AUserWhoAsksForATitleAsTheLastOtherStopsWaitingIsPromoted()
    {
        using var server = new Server(series: true);
        // The two threads meet before each attempt, so an attempt that can go wrong does so long before the last.
        const int Attempts = 20_000;
        using var together = new Barrier(2);
        var waiting = PendingUsers();
        var lost = 0;
        var leaving = Task.Factory.StartNew(() =>
        {
            for (var i = 0; i < Attempts; i++)
            {
                SpoilerSeerrPendingPromoter.RegisterPending(server.PendingKey, server.Alice.Id);
                together.SignalAndWait();
                SpoilerSeerrPendingPromoter.UnregisterPending(server.PendingKey, server.Alice.Id);
                together.SignalAndWait();
                together.SignalAndWait();
            }
        }, TaskCreationOptions.LongRunning);
        for (var i = 0; i < Attempts; i++)
        {
            together.SignalAndWait();
            SpoilerSeerrPendingPromoter.RegisterPending(server.PendingKey, server.Bob.Id);
            together.SignalAndWait();
            if (!waiting(server.PendingKey)) lost++;
            SpoilerSeerrPendingPromoter.UnregisterPending(server.PendingKey, server.Bob.Id);
            together.SignalAndWait();
        }

        await leaving.WaitAsync(Until.Hang);
        Assert.Equal(0, lost);
    }

    // One tab switches the guard off and another on again: what the last of them wrote is what the server looks for.
    [Fact]
    public async Task AGuardSwitchedOnAgainRightAfterItWasSwitchedOffIsPromoted()
    {
        using var server = new Server(series: true);
        Assert.IsType<OkObjectResult>(server.On(server.Alice));
        var gate = (Lock)typeof(SpoilerSeerrPendingPromoter).GetField("_pendingUsersGate", System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.NonPublic)!.GetValue(null)!;
        Task<IActionResult> off, on;
        lock (gate)
        {
            // Off the list on disk, and about to be off the list of those who wait.
            off = Until.OnThread(() => server.Off(server.Alice), out var switchingOff);
            Until.BlockedOrEnded(switchingOff);
            Assert.Empty(server.State(server.Alice).PendingTmdb);
            on = Until.OnThread(() => server.On(server.Alice), out var switchingOn);
            Until.BlockedOrEnded(switchingOn);
            Assert.Empty(server.State(server.Alice).PendingTmdb);
        }

        Assert.IsType<OkObjectResult>(await off.WaitAsync(Until.Hang));
        Assert.IsType<OkObjectResult>(await on.WaitAsync(Until.Hang));
        Assert.Equal([server.PendingKey], server.State(server.Alice).PendingTmdb.Keys);
        server.Arrive();
        server.Sweep();
        Assert.Equal([server.Item.Id.ToString("N")], server.Guarded(server.Alice));
    }

    /// <summary>Whether anybody waits for a key, asked as a library event asks it.</summary>
    private static Func<string, bool> PendingUsers()
    {
        var map = (System.Collections.IDictionary)typeof(SpoilerSeerrPendingPromoter).GetField("_pendingUsersByKey", System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.NonPublic)!.GetValue(null)!;
        return key => map.Contains(key);
    }
}
