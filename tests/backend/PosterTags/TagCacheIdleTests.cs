using System.Net;
using System.Reflection;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Helpers;
using Jellyfin.Plugin.JellyfinEnhanced.Model;
using Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks;
using Jellyfin.Plugin.JellyfinEnhanced.Services;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using SkiaSharp;

namespace JE.Tests;

/// <summary>
/// The server tag cache goes idle when nothing can read it (every poster tag type off for the
/// administrator and every user, native poster tags and the audio language sync off): no load,
/// build or maintenance. It comes back — snapshot load plus the switch-on catch-up — as soon as
/// anything could read it, and ends up with the entries a fresh build has.
/// </summary>
[Collection("Plugin singleton")]
public class TagCacheIdleTests
{
    // Jellyfin derives an item's kind from its class name, so the doubles keep it.
    private sealed class Movie : MediaBrowser.Controller.Entities.Movies.Movie
    {
        public List<MediaSourceInfo> Sources { get; set; } = [];
        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution) => Sources;
    }

    private sealed class Episode : MediaBrowser.Controller.Entities.TV.Episode
    {
        public List<MediaSourceInfo> Sources { get; set; } = [];

        /// <summary>How many times its media was read.</summary>
        public int Reads;

        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution)
        {
            Interlocked.Increment(ref Reads);
            return Sources;
        }
    }

    private static List<MediaSourceInfo> Tracks(params string[] audio) =>
        [new() { MediaStreams = [new() { Type = MediaStreamType.Video, Height = 1080 }, .. audio.Select(language => new MediaStream { Type = MediaStreamType.Audio, Language = language })] }];

    private static readonly DateTime Long = new(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);

    /// <summary>A small library: two movies and a series with one season of two episodes.</summary>
    private sealed class Library
    {
        public readonly List<BaseItem> Items = new();
        public readonly Mock<ILibraryManager> Mock = new();
        public readonly Movie First = new() { Id = Guid.NewGuid(), Name = "First", Genres = ["Drama"], Sources = Tracks("eng"), DateLastSaved = Long };
        public readonly Movie Second = new() { Id = Guid.NewGuid(), Name = "Second", Genres = ["Comedy"], Sources = Tracks("fre"), DateLastSaved = Long };
        public readonly MediaBrowser.Controller.Entities.TV.Series Show;
        public readonly MediaBrowser.Controller.Entities.TV.Season Season;
        public readonly Episode Pilot, Finale;

        public Library()
        {
            Show = new MediaBrowser.Controller.Entities.TV.Series { Id = Guid.NewGuid(), Name = "Show", Genres = ["Crime"], DateLastSaved = Long };
            Season = new MediaBrowser.Controller.Entities.TV.Season { Id = Guid.NewGuid(), Name = "Season 1", ParentId = Show.Id, SeriesId = Show.Id, IndexNumber = 1, DateLastSaved = Long };
            Pilot = new Episode { Id = Guid.NewGuid(), Name = "Pilot", ParentId = Season.Id, SeasonId = Season.Id, SeriesId = Show.Id, IndexNumber = 1, ParentIndexNumber = 1, Sources = Tracks("eng"), DateLastSaved = Long };
            Finale = new Episode { Id = Guid.NewGuid(), Name = "Finale", ParentId = Season.Id, SeasonId = Season.Id, SeriesId = Show.Id, IndexNumber = 2, ParentIndexNumber = 1, Sources = Tracks("eng"), DateLastSaved = Long };
            Items.AddRange(new BaseItem[] { First, Second, Show, Season, Pilot, Finale });

            IEnumerable<BaseItem> Select(InternalItemsQuery q)
            {
                if (q.IsPlayed == true) return Array.Empty<BaseItem>();
                IEnumerable<BaseItem> selected = Items;
                if (q.ItemIds?.Length > 0) selected = selected.Where(i => q.ItemIds.Contains(i.Id));
                else if (q.IncludeItemTypes?.Length > 0) selected = selected.Where(i => q.IncludeItemTypes.Contains(i.GetBaseItemKind()));
                if (q.ParentId != Guid.Empty) selected = selected.Where(i => i.ParentId == q.ParentId || (i is MediaBrowser.Controller.Entities.TV.Episode e && e.SeriesId == q.ParentId));
                if (q.MinDateLastSaved is { } since) selected = selected.Where(i => i.DateLastSaved >= since);
                return selected.Skip(q.StartIndex ?? 0).Take(q.Limit ?? int.MaxValue).ToArray();
            }

            Mock.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).Select(i => i.Id).ToArray());
            Mock.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).ToArray());
            Mock.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => Items.SingleOrDefault(i => i.Id == id));
            Mock.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) => Items.SingleOrDefault(i => i.Id == id));
        }
    }

    /// <summary>A plugin fixture, a library and a snapshot written by a live cache, as a running server leaves them.</summary>
    private sealed class Server : IDisposable
    {
        public readonly ApiPluginFixture Fixture = new();
        public readonly Library Library = new();
        private readonly ILibraryManager? _previousLibrary = BaseItem.LibraryManager;
        private readonly Microsoft.Extensions.Logging.ILogger<BaseItem>? _previousLogger = BaseItem.Logger;
        private readonly List<IDisposable> _owned = [];

        public Server(bool snapshot = true)
        {
            Config.TagCacheServerMode = true;
            BaseItem.LibraryManager = Library.Mock.Object;
            BaseItem.Logger = NullLogger<BaseItem>.Instance;
            if (!snapshot) return;
            using var live = NewCache();
            live.BuildFullCache(null, CancellationToken.None);
        }

        public PluginConfiguration Config => Fixture.Plugin.Configuration;

        public UserConfigurationManager Users => Fixture.Core.Manager;

        public TagCacheService NewCache(TagLogoService? logos = null)
        {
            var cache = new TagCacheService(Library.Mock.Object, Fixture.Core.Paths.Object, Mock.Of<ILocalizationManager>(), Fixture.Core.Logger, new MatroskaLanguageCache(Fixture.Core.Paths.Object, Fixture.Core.Logger), logoService: logos);
            _owned.Add(cache);
            return cache;
        }

        /// <summary>What StartupService does with the switch on: track demand, then go idle or load.</summary>
        public TagCacheService Start(TagLogoService? logos = null)
        {
            var cache = NewCache(logos);
            cache.InitializeDemand(Users);
            if (!cache.TryEnterIdleAtStartup()) cache.LoadFromDisk();
            return cache;
        }

        /// <summary>The entries a fresh full build of the current library has, by key.</summary>
        public Dictionary<string, TagCacheEntry> FreshBuild(TagLogoService? logos = null)
        {
            var path = Path.Combine(Fixture.Core.ConfigRoot, "tag-cache.json");
            var keep = File.Exists(path) ? File.ReadAllBytes(path) : null;
            using var fresh = new TagCacheService(Library.Mock.Object, Fixture.Core.Paths.Object, Mock.Of<ILocalizationManager>(), Fixture.Core.Logger, new MatroskaLanguageCache(Fixture.Core.Paths.Object, Fixture.Core.Logger), logoService: logos);
            fresh.BuildFullCache(null, CancellationToken.None);
            var entries = Entries(fresh);
            if (keep != null) File.WriteAllBytes(path, keep);
            return entries;
        }

        public void Dispose()
        {
            foreach (var owned in _owned) owned.Dispose();
            BaseItem.LibraryManager = _previousLibrary!;
            BaseItem.Logger = _previousLogger!;
            Fixture.Dispose();
        }
    }

    private static Dictionary<string, TagCacheEntry> Entries(TagCacheService cache)
    {
        var field = typeof(TagCacheService).GetField("_cache", BindingFlags.Instance | BindingFlags.NonPublic)!;
        return new Dictionary<string, TagCacheEntry>((IDictionary<string, TagCacheEntry>)field.GetValue(cache)!);
    }

    private static bool PendingIsEmpty(TagCacheService cache)
    {
        var pending = typeof(TagCacheService).GetField("_pending", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(cache)!;
        return (bool)pending.GetType().GetProperty("IsEmpty")!.GetValue(pending)!;
    }

    private static Task TransitionsDone(TagCacheService cache) =>
        (Task)typeof(TagCacheService).GetField("_transitionQueue", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(cache)!;

    /// <summary>Same keys, and every entry the same apart from its LastUpdated stamp.</summary>
    private static void AssertSameEntries(Dictionary<string, TagCacheEntry> expected, Dictionary<string, TagCacheEntry> actual)
    {
        Assert.Equal(expected.Keys.Order(StringComparer.Ordinal), actual.Keys.Order(StringComparer.Ordinal));
        foreach (var (key, entry) in expected)
        {
            Assert.True(TagCacheEntry.ContentEquals(entry, actual[key]), $"entry {key} ({entry.Type}) differs from a fresh build");
        }
    }

    private static async Task Until(Func<bool> condition, string what)
    {
        for (var i = 0; i < 200 && !condition(); i++) await Task.Delay(25);
        Assert.True(condition(), what);
    }

    private static void SaveUserSettings(Server server, Guid user, Action<JellyfinEnhancedUserSettings> change)
    {
        var settings = new JellyfinEnhancedUserSettings();
        change(settings);
        server.Users.SaveUserConfiguration(user.ToString("N"), "settings.json", settings);
    }

    [Fact]
    public void BeforeDemandIsTrackedTheCacheIsNeverIdle()
    {
        // Tests and the first moments of startup: today's always-live behaviour.
        using var server = new Server();
        var cache = server.NewCache();
        Assert.True(cache.HasReadDemand);
        Assert.False(cache.TryEnterIdleAtStartup());
        Assert.False(cache.IsIdle);
        cache.LoadFromDisk();
        Assert.Equal(6, cache.Count);
    }

    [Fact]
    public void WithNothingReadingItStartupLeavesTheCacheIdleAndIgnoresLibraryEvents()
    {
        using var server = new Server();
        var cache = server.Start();
        Assert.True(cache.IsIdle);
        Assert.False(cache.HasReadDemand);
        Assert.Equal(0, cache.Count);
        Assert.False(cache.TryGetEntry(server.Library.First.Id, out _));

        using var monitor = new TagCacheMonitor(server.Library.Mock.Object, cache, server.Fixture.Core.Logger);
        monitor.Initialize();
        server.Library.Mock.Raise(l => l.ItemUpdated += null, server.Library.Mock.Object, new ItemChangeEventArgs { Item = server.Library.Pilot });
        server.Library.Mock.Raise(l => l.ItemRemoved += null, server.Library.Mock.Object, new ItemChangeEventArgs { Item = server.Library.Second });
        Assert.True(PendingIsEmpty(cache), "nothing is queued while idle");
    }

    [Theory]
    [InlineData(nameof(PluginConfiguration.QualityTagsEnabled))]
    [InlineData(nameof(PluginConfiguration.GenreTagsEnabled))]
    [InlineData(nameof(PluginConfiguration.LanguageTagsEnabled))]
    [InlineData(nameof(PluginConfiguration.RatingTagsEnabled))]
    [InlineData(nameof(PluginConfiguration.AgeRatingTagsEnabled))]
    [InlineData(nameof(PluginConfiguration.StatusTagsEnabled))]
    [InlineData(nameof(PluginConfiguration.AwardsTagsEnabled))]
    [InlineData(nameof(PluginConfiguration.LogoTagsEnabled))]
    [InlineData(nameof(PluginConfiguration.CustomTagsEnabled))]
    [InlineData(nameof(PluginConfiguration.NativePosterTagsEnabled))]
    [InlineData(nameof(PluginConfiguration.AudioLanguageTagSyncEnabled))]
    public async Task AnAdministratorSettingThatReadsTheCacheBringsItBackAndTurningItOffGoesIdleAfterTheGrace(string setting)
    {
        using var server = new Server();
        // Already on at startup: never idle.
        typeof(PluginConfiguration).GetProperty(setting)!.SetValue(server.Config, true);
        var onAtStart = server.Start();
        Assert.False(onAtStart.IsIdle);
        Assert.Equal(6, onAtStart.Count);
        onAtStart.Dispose();

        typeof(PluginConfiguration).GetProperty(setting)!.SetValue(server.Config, false);
        var cache = server.Start();
        cache.IdleGrace = TimeSpan.FromMilliseconds(100);
        Assert.True(cache.IsIdle);

        // The admin turns it on: the plugin's configuration save is the entry point.
        var on = server.Config;
        typeof(PluginConfiguration).GetProperty(setting)!.SetValue(on, true);
        server.Fixture.Plugin.UpdateConfiguration(on);
        Assert.False(cache.IsIdle);
        await cache.RequestLive("test");
        Assert.Equal(6, cache.Count);

        // And off again: live through the grace, then idle and released.
        var off = server.Config;
        typeof(PluginConfiguration).GetProperty(setting)!.SetValue(off, false);
        server.Fixture.Plugin.UpdateConfiguration(off);
        Assert.False(cache.IsIdle);
        Assert.Equal(6, cache.Count);
        await Until(() => cache.IsIdle, "idle after the grace");
        await TransitionsDone(cache);
        Assert.Equal(0, cache.Count);
    }

    [Theory]
    [InlineData(nameof(JellyfinEnhancedUserSettings.QualityTagsEnabled))]
    [InlineData(nameof(JellyfinEnhancedUserSettings.GenreTagsEnabled))]
    [InlineData(nameof(JellyfinEnhancedUserSettings.LanguageTagsEnabled))]
    [InlineData(nameof(JellyfinEnhancedUserSettings.RatingTagsEnabled))]
    [InlineData(nameof(JellyfinEnhancedUserSettings.AgeRatingTagsEnabled))]
    [InlineData(nameof(JellyfinEnhancedUserSettings.StatusTagsEnabled))]
    [InlineData(nameof(JellyfinEnhancedUserSettings.AwardsTagsEnabled))]
    [InlineData(nameof(JellyfinEnhancedUserSettings.LogoTagsEnabled))]
    [InlineData(nameof(JellyfinEnhancedUserSettings.CustomTagsEnabled))]
    public async Task OneUsersOwnTagSettingBringsTheCacheBackAndTheLastOneOffGoesIdle(string setting)
    {
        using var server = new Server();
        var alice = Guid.NewGuid();
        var bob = Guid.NewGuid();
        SaveUserSettings(server, bob, _ => { });
        var cache = server.Start();
        cache.IdleGrace = TimeSpan.FromMilliseconds(100);
        Assert.True(cache.IsIdle);

        // Alice turns a tag type on in her own settings (the admin default stays off).
        SaveUserSettings(server, alice, s => typeof(JellyfinEnhancedUserSettings).GetProperty(setting)!.SetValue(s, true));
        Assert.False(cache.IsIdle);
        await cache.RequestLive("test");
        Assert.Equal(6, cache.Count);

        // People Tags read no cache: switching them on in place of the type keeps nobody reading.
        SaveUserSettings(server, alice, s => s.PeopleTagsEnabled = true);
        await Until(() => cache.IsIdle, "idle after the grace once nobody shows a tag type");
        await TransitionsDone(cache);
        Assert.Equal(0, cache.Count);
    }

    [Fact]
    public async Task AUserWhoAlreadyShowsTagsKeepsTheCacheLiveAtStartup()
    {
        using var server = new Server();
        SaveUserSettings(server, Guid.NewGuid(), s => s.RatingTagsEnabled = true);
        var cache = server.Start();
        Assert.False(cache.IsIdle);
        Assert.Equal(6, cache.Count);
        await Task.CompletedTask;
    }

    [Fact]
    public async Task ChangesMadeWhileIdleAreCaughtUpToWhatAFreshBuildHas()
    {
        using var server = new Server();
        var cache = server.Start();
        Assert.True(cache.IsIdle);
        var library = server.Library;

        // While idle: a movie added, an episode remuxed with a second track, a movie deleted.
        var now = DateTime.UtcNow;
        var added = new Movie { Id = Guid.NewGuid(), Name = "Added", Genres = ["Horror"], Sources = Tracks("jpn"), DateLastSaved = now };
        library.Items.Add(added);
        library.Pilot.Sources = Tracks("eng", "spa");
        library.Pilot.DateLastSaved = now;
        library.Items.Remove(library.Second);

        // A client asks for the cache: it waits for the catch-up and then reads the caught-up cache.
        await cache.EnsureLiveForReadAsync(CancellationToken.None);
        Assert.False(cache.IsIdle);
        var caughtUp = Entries(cache);
        AssertSameEntries(server.FreshBuild(), caughtUp);
        Assert.True(caughtUp.ContainsKey(added.Id.ToString("N")));
        Assert.False(caughtUp.ContainsKey(library.Second.Id.ToString("N")));
        Assert.Contains("spa", caughtUp[library.Show.Id.ToString("N")].AudioLanguages!);
        Assert.Contains("spa", caughtUp[library.Season.Id.ToString("N")].AudioLanguages!);
    }

    [Fact]
    public async Task WithoutASnapshotTheFirstWakeBuildsTheWholeCache()
    {
        using var server = new Server(snapshot: false);
        var cache = server.Start();
        Assert.True(cache.IsIdle);
        await cache.EnsureLiveForReadAsync(CancellationToken.None);
        AssertSameEntries(server.FreshBuild(), Entries(cache));
    }

    [Fact]
    public async Task AReadWithNothingElseReadingKeepsTheCacheLiveUntilTheGraceAfterTheLastRead()
    {
        using var server = new Server();
        var cache = server.Start();
        cache.IdleGrace = TimeSpan.FromMilliseconds(300);
        await cache.EnsureLiveForReadAsync(CancellationToken.None);
        Assert.Equal(6, cache.Count);
        for (var i = 0; i < 6; i++)
        {
            await Task.Delay(100);
            await cache.EnsureLiveForReadAsync(CancellationToken.None);
            Assert.False(cache.IsIdle, "reads inside the grace keep it live");
        }

        await Until(() => cache.IsIdle, "idle once reads stop");
        await TransitionsDone(cache);
        Assert.Equal(0, cache.Count);
        // The next read brings it back, complete.
        await cache.EnsureLiveForReadAsync(CancellationToken.None);
        Assert.Equal(6, cache.Count);
    }

    [Fact]
    public async Task GoingIdleSavesWhatChangedSinceTheLastSave()
    {
        using var server = new Server();
        SaveUserSettings(server, Guid.NewGuid(), s => s.QualityTagsEnabled = true);
        var user = server.Users.GetAllUserIds().Single();
        var cache = server.Start();
        cache.IdleGrace = TimeSpan.FromMilliseconds(100);
        Assert.False(cache.IsIdle);

        // A change applied by the monitor, not yet on disk, when the last reader goes.
        server.Library.Finale.Sources = Tracks("eng", "ger");
        cache.EnqueueUpdate(server.Library.Finale.Id);
        typeof(TagCacheService).GetMethod("FlushPending", BindingFlags.Instance | BindingFlags.NonPublic)!.Invoke(cache, null);
        server.Users.SaveUserConfiguration(user, "settings.json", new JellyfinEnhancedUserSettings());
        await Until(() => cache.IsIdle, "idle after the grace");
        await TransitionsDone(cache);

        var reloaded = server.NewCache();
        reloaded.LoadFromDisk();
        Assert.True(reloaded.TryGetEntry(server.Library.Finale.Id, out var finale));
        Assert.Contains("ger", finale.AudioLanguages!);
    }

    [Fact]
    public async Task AManualRebuildWhileIdleBringsTheCacheBackAndReadsWaitForIt()
    {
        using var server = new Server();
        var cache = server.Start();
        cache.IdleGrace = TimeSpan.FromMilliseconds(200);
        Assert.True(cache.IsIdle);
        server.Library.First.Genres = ["Western"];

        Assert.True(cache.TryStartManualFullRebuild());
        Assert.False(cache.IsIdle);
        await cache.EnsureLiveForReadAsync(CancellationToken.None);
        AssertSameEntries(server.FreshBuild(), Entries(cache));

        // Nothing reads it: idle again after the grace that starts when the rebuild ends.
        await Until(() => cache.IsIdle, "idle again after the rebuild's grace");
    }

    [Fact]
    public async Task AReadWaitsAtMostWakeReadWaitThenAnswersWithWhatIsThere()
    {
        using var server = new Server();
        var cache = server.Start();
        cache.WakeReadWait = TimeSpan.FromMilliseconds(150);
        var rebuildLock = (SemaphoreSlim)typeof(TagCacheService).GetField("_rebuildLock", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(cache)!;
        rebuildLock.Wait();
        try
        {
            var sw = System.Diagnostics.Stopwatch.StartNew();
            await cache.EnsureLiveForReadAsync(CancellationToken.None);
            Assert.InRange(sw.ElapsedMilliseconds, 100, 5000);
            Assert.Equal(0, cache.Count);
        }
        finally
        {
            rebuildLock.Release();
        }

        await cache.EnsureLiveForReadAsync(CancellationToken.None);
        await TransitionsDone(cache);
        Assert.Equal(6, cache.Count);
    }

    [Fact]
    public async Task TurningTheSwitchOnWithNothingReadingStaysIdleUntilSomethingDoes()
    {
        using var server = new Server();
        server.Config.TagCacheServerMode = false;
        var cache = server.NewCache();
        cache.InitializeDemand(server.Users);
        Assert.False(cache.TryEnterIdleAtStartup());

        server.Config.TagCacheServerMode = true;
        cache.QueueServerModeTransition();
        await TransitionsDone(cache);
        Assert.True(cache.IsIdle);
        Assert.Equal(0, cache.Count);

        server.Config.RatingTagsEnabled = true;
        cache.OnAdminSettingsChanged();
        await cache.RequestLive("test");
        Assert.Equal(6, cache.Count);

        // Switch off while live releases as before; on again with a reader loads at once.
        server.Config.TagCacheServerMode = false;
        cache.QueueServerModeTransition();
        await TransitionsDone(cache);
        Assert.Equal(0, cache.Count);
        server.Config.TagCacheServerMode = true;
        cache.QueueServerModeTransition();
        await TransitionsDone(cache);
        Assert.False(cache.IsIdle);
        Assert.Equal(6, cache.Count);
    }

    [Fact]
    public async Task TheSwitchAndATagTypeTurnedOnInOneSaveAlwaysEndLive()
    {
        // The switch-on transition runs in the background while the save goes on to record the new
        // demand: whichever runs first, the cache must end loaded, never idle with a reader.
        using var server = new Server();
        for (var round = 0; round < 25; round++)
        {
            server.Config.TagCacheServerMode = false;
            server.Config.GenreTagsEnabled = false;
            var cache = server.NewCache();
            cache.InitializeDemand(server.Users);
            Assert.False(cache.TryEnterIdleAtStartup());

            // A posted configuration, as the dashboard sends: a new object with both switches on.
            server.Fixture.Plugin.UpdateConfiguration(new PluginConfiguration { TagCacheServerMode = true, GenreTagsEnabled = true });
            Assert.True(server.Config.TagCacheServerMode);
            for (Task queued; (queued = TransitionsDone(cache)) != null;)
            {
                await queued;
                if (ReferenceEquals(queued, TransitionsDone(cache))) break;
            }
            Assert.False(cache.IsIdle, $"round {round}: idle with a reader");
            Assert.Equal(6, cache.Count);
            cache.Dispose();
        }
    }

    [Fact]
    public async Task TheRefreshTaskWhileIdleOnlyLooksForAReader()
    {
        using var server = new Server();
        var cache = server.Start();
        using var monitor = new TagCacheMonitor(server.Library.Mock.Object, cache, server.Fixture.Core.Logger);
        var task = new BuildTagCacheTask(cache, monitor, server.Fixture.Core.Logger);
        var progress = new Progress<double>();

        await task.ExecuteAsync(progress, CancellationToken.None);
        Assert.True(cache.IsIdle);
        Assert.Equal(0, cache.Count);

        // A settings.json edited by hand raises no event; the task finds it.
        server.Fixture.Core.Write(Guid.NewGuid().ToString("N"), "{\"genreTagsEnabled\": true}");
        Assert.True(cache.IsIdle);
        await task.ExecuteAsync(progress, CancellationToken.None);
        Assert.False(cache.IsIdle);
        Assert.Equal(6, cache.Count);
    }

    [Fact]
    public async Task EveryReadOfOneWakeWaitsUntilTheSameDeadline()
    {
        // A paged full load reads page after page while the cache comes back: only the first page waits.
        using var server = new Server();
        var cache = server.Start();
        cache.WakeReadWait = TimeSpan.FromMilliseconds(300);
        var rebuildLock = (SemaphoreSlim)typeof(TagCacheService).GetField("_rebuildLock", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(cache)!;
        long firstPage, laterPages;
        rebuildLock.Wait();
        try
        {
            var sw = System.Diagnostics.Stopwatch.StartNew();
            await cache.EnsureLiveForReadAsync(CancellationToken.None);
            firstPage = sw.ElapsedMilliseconds;
            sw.Restart();
            for (var page = 0; page < 3; page++) await cache.EnsureLiveForReadAsync(CancellationToken.None);
            laterPages = sw.ElapsedMilliseconds;
        }
        finally
        {
            rebuildLock.Release();
        }

        // The wake finishes before anything is asserted, so a failure is reported as itself.
        await TransitionsDone(cache);
        Assert.InRange(firstPage, 200, 5000);
        Assert.InRange(laterPages, 0, 200);
        Assert.Equal(6, cache.Count);
    }

    private const string Providers = """
        {"id":603,"results":{"US":{"flatrate":[{"provider_id":8,"provider_name":"Netflix","logo_path":"/pbpMk2JmcoNnQwx5JGpXngfoWtp.jpg"}]}}}
        """;

    private static byte[] Png()
    {
        using var bitmap = new SKBitmap(40, 20);
        bitmap.Erase(new SKColor(255, 0, 255));
        using var image = SKImage.FromBitmap(bitmap);
        return image.Encode(SKEncodedImageFormat.Png, 100).ToArray();
    }

    /// <summary>A TMDB logo service whose upstream answers wait for <paramref name="gate"/>, as on a slow network.</summary>
    /// <param name="gate">Opens the network.</param>
    /// <param name="asked">Completed by the first request, so a test knows a lookup is waiting.</param>
    private static (TagLogoService Service, string Dir) GatedLogos(Task gate, TaskCompletionSource? asked = null)
    {
        var dir = Path.Combine(Path.GetTempPath(), "je-idle-logos-" + Guid.NewGuid().ToString("N"));
        var png = Png();
        var transport = new IntegrationTransport(async (request, _) =>
        {
            asked?.TrySetResult();
            await gate.ConfigureAwait(false);
            if (request.RequestUri!.Host == "image.tmdb.org")
            {
                var image = new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(png) };
                image.Content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("image/png");
                return image;
            }

            return request.RequestUri.AbsolutePath == "/3/movie/603/watch/providers" ? IntegrationTransport.Response(Providers) : IntegrationTransport.Response("{}", 404);
        });
        var service = new TagLogoService(transport, new TmdbResponseCache(transport, TimeProvider.System), TimeProvider.System,
            Path.Combine(dir, "tag-logos.json"), Path.Combine(dir, "logos"), null, 4, 1000, TimeSpan.FromSeconds(10));
        return (service, dir);
    }

    [Fact]
    public async Task TheFirstReadAfterIdleWaitsForTheCatchUpButNotForTheLogoLookups()
    {
        // Logo tags turned on for the first time on an idle install: every title is due for a TMDB lookup.
        // The first read gets the caught-up cache without waiting for them; they then arrive as an update,
        // and the cache ends as a fresh build with the looked-up logos has it.
        using var server = new Server(snapshot: false);
        var library = server.Library;
        library.First.Studios = ["Warner Bros Pictures"];
        library.First.ProviderIds = new(StringComparer.OrdinalIgnoreCase) { ["Tmdb"] = "603" };
        server.NewCache().BuildFullCache(null, CancellationToken.None);
        var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var (logos, dir) = GatedLogos(gate.Task);
        try
        {
            var cache = server.Start(logos);
            cache.WakeReadWait = TimeSpan.FromSeconds(10);
            Assert.True(cache.IsIdle);
            var added = new Movie { Id = Guid.NewGuid(), Name = "Added", Genres = ["Horror"], Sources = Tracks("jpn"), DateLastSaved = DateTime.UtcNow };
            library.Items.Add(added);

            // The administrator turns Logo tags on, with a TMDB key: the plugin's configuration save.
            var config = server.Config;
            config.LogoTagsEnabled = true;
            config.TMDB_API_KEY = "fixture-key";
            server.Fixture.Plugin.UpdateConfiguration(config);
            Assert.False(cache.IsIdle);

            await cache.EnsureLiveForReadAsync(CancellationToken.None).WaitAsync(TimeSpan.FromSeconds(5));
            Assert.False(gate.Task.IsCompleted);
            Assert.True(cache.TryGetEntry(added.Id, out _), "caught up before the lookups");
            Assert.True(cache.TryGetEntry(library.First.Id, out var before));
            Assert.DoesNotContain(before.Logos ?? [], logo => logo.Name == "Netflix");

            gate.SetResult();
            await Until(() => cache.TryGetEntry(library.First.Id, out var entry) && entry.Logos?.Any(logo => logo.Name == "Netflix") == true, "the looked-up logo published");
            await TransitionsDone(cache);
            await cache.LogoWorkQueue;
            AssertSameEntries(server.FreshBuild(logos), Entries(cache));
        }
        finally
        {
            gate.TrySetResult();
            logos.Dispose();
            if (Directory.Exists(dir)) Directory.Delete(dir, true);
        }
    }

    private static void Flush(TagCacheService cache) =>
        typeof(TagCacheService).GetMethod("FlushPending", BindingFlags.Instance | BindingFlags.NonPublic)!.Invoke(cache, null);

    [Fact]
    public async Task LibraryChangesSavesAndTransitionsDoNotWaitForTheWakesLookups()
    {
        // The wake's TMDB lookups can take minutes the first time Logo tags are turned on. As when they
        // are turned on with the cache loaded, they hold nothing else up: a library change made meanwhile
        // reaches the cache, a configuration save that republishes a facet returns, and a transition runs.
        using var server = new Server(snapshot: false);
        var library = server.Library;
        library.First.Studios = ["Warner Bros Pictures"];
        library.First.ProviderIds = new(StringComparer.OrdinalIgnoreCase) { ["Tmdb"] = "603" };
        server.NewCache().BuildFullCache(null, CancellationToken.None);
        var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var asked = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var (logos, dir) = GatedLogos(gate.Task, asked);
        try
        {
            var cache = server.Start(logos);
            Assert.True(cache.IsIdle);
            var config = server.Config;
            config.LogoTagsEnabled = true;
            config.TMDB_API_KEY = "fixture-key";
            server.Fixture.Plugin.UpdateConfiguration(config);
            await cache.EnsureLiveForReadAsync(CancellationToken.None).WaitAsync(TimeSpan.FromSeconds(5));
            await asked.Task.WaitAsync(TimeSpan.FromSeconds(5));

            // A library scan changes a movie while the lookups wait on TMDB.
            library.Second.Genres = ["Western"];
            library.Second.DateLastSaved = DateTime.UtcNow;
            cache.EnqueueUpdate(library.Second.Id);
            await Until(() =>
            {
                Flush(cache);
                return cache.TryGetEntry(library.Second.Id, out var second) && second.Genres?.Contains("Western") == true;
            }, "the change is in the cache before the lookups end");

            // The administrator adds an MDBList key: the save republishes the scores under the rebuild lock.
            var withKey = new PluginConfiguration { TagCacheServerMode = true, LogoTagsEnabled = true, TMDB_API_KEY = "fixture-key", MdblistApiKey = "fixture-mdblist" };
            await Task.Run(() => server.Fixture.Plugin.UpdateConfiguration(withKey)).WaitAsync(TimeSpan.FromSeconds(5));
            await TransitionsDone(cache).WaitAsync(TimeSpan.FromSeconds(5));
            Assert.False(gate.Task.IsCompleted);

            gate.SetResult();
            await Until(() => cache.TryGetEntry(library.First.Id, out var entry) && entry.Logos?.Any(logo => logo.Name == "Netflix") == true, "the looked-up logo published");
            await cache.LogoWorkQueue;
            AssertSameEntries(server.FreshBuild(logos), Entries(cache));
        }
        finally
        {
            gate.TrySetResult();
            logos.Dispose();
            if (Directory.Exists(dir)) Directory.Delete(dir, true);
        }
    }

    [Fact]
    public async Task WithoutASnapshotTheWakesLookupsWaitForTheBuildAndHoldNothingUp()
    {
        // An idle install never writes a snapshot, so on a fresh install (or after an update discarded an
        // older schema's) the wake is a full build. Logo tags turned on with a TMDB key make every title due:
        // as with a snapshot, the first read gets the built cache without waiting for TMDB, a library change,
        // a save that republishes a facet and a transition go ahead meanwhile, and the cache ends as a fresh
        // build with the looked-up logos has it.
        using var server = new Server(snapshot: false);
        var library = server.Library;
        library.First.Studios = ["Warner Bros Pictures"];
        library.First.ProviderIds = new(StringComparer.OrdinalIgnoreCase) { ["Tmdb"] = "603" };
        var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var asked = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var (logos, dir) = GatedLogos(gate.Task, asked);
        try
        {
            var cache = server.Start(logos);
            cache.WakeReadWait = TimeSpan.FromSeconds(10);
            Assert.True(cache.IsIdle);
            Assert.False(File.Exists(Path.Combine(server.Fixture.Core.ConfigRoot, "tag-cache.json")), "no snapshot");
            var config = server.Config;
            config.LogoTagsEnabled = true;
            config.TMDB_API_KEY = "fixture-key";
            server.Fixture.Plugin.UpdateConfiguration(config);
            Assert.False(cache.IsIdle);

            await cache.EnsureLiveForReadAsync(CancellationToken.None).WaitAsync(TimeSpan.FromSeconds(5));
            Assert.Equal(6, cache.Count);
            await asked.Task.WaitAsync(TimeSpan.FromSeconds(5));
            Assert.True(cache.TryGetEntry(library.First.Id, out var before));
            Assert.DoesNotContain(before.Logos ?? [], logo => logo.Name == "Netflix");

            // A library scan changes a movie while the lookups wait on TMDB.
            library.Second.Genres = ["Western"];
            library.Second.DateLastSaved = DateTime.UtcNow;
            cache.EnqueueUpdate(library.Second.Id);
            await Until(() =>
            {
                Flush(cache);
                return cache.TryGetEntry(library.Second.Id, out var second) && second.Genres?.Contains("Western") == true;
            }, "the change is in the cache before the lookups end");

            // The administrator adds an MDBList key: the save republishes the scores under the rebuild lock.
            var withKey = new PluginConfiguration { TagCacheServerMode = true, LogoTagsEnabled = true, TMDB_API_KEY = "fixture-key", MdblistApiKey = "fixture-mdblist" };
            await Task.Run(() => server.Fixture.Plugin.UpdateConfiguration(withKey)).WaitAsync(TimeSpan.FromSeconds(5));
            await TransitionsDone(cache).WaitAsync(TimeSpan.FromSeconds(5));
            Assert.False(gate.Task.IsCompleted);

            gate.SetResult();
            await Until(() => cache.TryGetEntry(library.First.Id, out var entry) && entry.Logos?.Any(logo => logo.Name == "Netflix") == true, "the looked-up logo published");
            await cache.LogoWorkQueue;
            AssertSameEntries(server.FreshBuild(logos), Entries(cache));
        }
        finally
        {
            gate.TrySetResult();
            logos.Dispose();
            if (Directory.Exists(dir)) Directory.Delete(dir, true);
        }
    }

    [Fact]
    public async Task ARebuildClickedWhileTheCacheIsGoingIdleEndsLiveAndComplete()
    {
        // The grace ended and the idle transition is about to release the cache (it waits for the rebuild
        // lock) when the administrator clicks Rebuild cache: the release must not land after the rebuild.
        using var server = new Server();
        var user = Guid.NewGuid();
        SaveUserSettings(server, user, s => s.QualityTagsEnabled = true);
        var cache = server.Start();
        Assert.False(cache.IsIdle);
        cache.IdleGrace = TimeSpan.FromMilliseconds(50);
        var rebuildLock = (SemaphoreSlim)typeof(TagCacheService).GetField("_rebuildLock", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(cache)!;
        rebuildLock.Wait();
        try
        {
            SaveUserSettings(server, user, _ => { });
            await Until(() => cache.IsIdle, "the idle transition has started");
            Assert.True(cache.TryStartManualFullRebuild());
            Assert.False(cache.IsIdle);
            cache.IdleGrace = TimeSpan.FromMinutes(10);
        }
        finally
        {
            rebuildLock.Release();
        }

        await cache.EnsureLiveForReadAsync(CancellationToken.None);
        await Until(() => !cache.IsRebuilding, "the rebuild ended");
        await TransitionsDone(cache);
        Assert.False(cache.IsIdle);
        Assert.Equal(6, cache.Count);
        AssertSameEntries(server.FreshBuild(), Entries(cache));
    }

    [Fact]
    public async Task AGraceThatEndsJustAsAReadArrivesDoesNotReleaseTheCacheUnderIt()
    {
        // Nothing has tags on, and a browser still reads the cache. Its next read bumps the wake epoch,
        // and the grace timer fires before that read pushes the timer out: the transition sees the
        // read's own epoch and must still leave the cache to it.
        using var server = new Server();
        var cache = server.Start();
        await cache.EnsureLiveForReadAsync(CancellationToken.None);
        await TransitionsDone(cache);
        Assert.Equal(6, cache.Count);

        await cache.RequestLive("a client asked for the tag cache");
        var epoch = (long)typeof(TagCacheService).GetField("_wakeEpoch", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(cache)!;
        typeof(TagCacheService).GetMethod("EnterIdle", BindingFlags.Instance | BindingFlags.NonPublic)!.Invoke(cache, [epoch]);
        Assert.False(cache.IsIdle);
        Assert.Equal(6, cache.Count);
    }

    [Fact]
    public void AUserWhoseSettingsCannotBeReadCountsAsShowingTags()
    {
        // Unknown is not "no": a settings file that can't be parsed keeps the cache in service, as before idle existed.
        using var server = new Server();
        server.Fixture.Core.Write(Guid.NewGuid().ToString("N"), "{\"qualityTagsEnabled\": tr");
        var cache = server.Start();
        Assert.True(cache.HasReadDemand);
        Assert.False(cache.IsIdle);
        Assert.Equal(6, cache.Count);
    }

    [Fact]
    public void UsersWhoseSettingsCannotBeListedCountAsShowingTags()
    {
        // Unknown is not "no" for the list of users either: a settings folder that can't be listed
        // (permissions, an I/O error on a network mount) keeps the cache in service.
        if (OperatingSystem.IsWindows()) return;
        using var server = new Server();
        var root = server.Fixture.Core.ConfigRoot;
        var mode = File.GetUnixFileMode(root);
        TagCacheService cache;
        // Files open by name (the snapshot loads), but the folder can't be listed.
        File.SetUnixFileMode(root, UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        try
        {
            try
            {
                // Run as root, every folder can be listed: nothing to show then.
                Directory.GetDirectories(root);
                return;
            }
            catch (UnauthorizedAccessException)
            {
            }

            cache = server.Start();
        }
        finally
        {
            File.SetUnixFileMode(root, mode);
        }

        Assert.True(cache.HasReadDemand);
        Assert.False(cache.IsIdle);
        Assert.Equal(6, cache.Count);
    }

    /// <summary>The plugin controller over the server's library and <paramref name="cache"/>, signed in as <paramref name="viewer"/>.</summary>
    private static Jellyfin.Plugin.JellyfinEnhanced.Controllers.JellyfinEnhancedController TagDataController(Server server, TagCacheService cache, User viewer)
    {
        var users = new Mock<IUserManager>();
        users.Setup(x => x.GetUserById(viewer.Id)).Returns(viewer);
        var library = server.Library;
        library.Mock.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<User>())).Returns((Guid id, User _) => library.Items.SingleOrDefault(i => i.Id == id));
        var resolver = new SpoilerUserResolver(server.Fixture.Core.Manager, library.Mock.Object, server.Fixture.Core.Logger, null!);
        var userData = Mock.Of<IUserDataManager>();
        var controller = ApiAssetTests.Controller(server.Fixture.Core, users.Object, cache, library.Mock.Object, userData, server.Fixture.Core.Manager, resolver,
            new SpoilerTagDataStripper(library.Mock.Object, userData, resolver));
        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext { User = global::JellyfinEnhanced.Tests.PrivacyPolicyTests.Principal(viewer.Id, false) }
        };
        return controller;
    }

    private static JsonElement TagDataItem(IActionResult result)
    {
        using var json = JsonDocument.Parse(JsonSerializer.Serialize(Assert.IsType<OkObjectResult>(result).Value));
        return json.RootElement.GetProperty("Items")[0].Clone();
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void TheDetailsAudioLanguagesOfASeriesReadOneEpisodeWhetherTheCacheIsIdleOrLive(bool idle)
    {
        // On stock settings every details page shows audio languages, which posts tag-data for the item. A
        // Series's quality summary comes from its cache entry when the cache is live, else from every episode.
        using var server = new Server();
        server.Config.SpoilerBlurEnabled = false;
        server.Config.ShowUserReviews = false;
        if (!idle) SaveUserSettings(server, Guid.NewGuid(), s => s.GenreTagsEnabled = true);
        var cache = server.Start();
        Assert.Equal(idle, cache.IsIdle);
        var library = server.Library;
        var viewer = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var controller = TagDataController(server, cache, viewer);
        library.Pilot.Reads = library.Finale.Reads = 0;

        // The details page asks for no summary: only the first episode is read, to name it.
        var details = TagDataItem(controller.GetTagData(viewer.Id, [library.Show.Id.ToString()], qualitySummary: false));
        Assert.Equal(JsonValueKind.Null, details.GetProperty("QualitySummary").ValueKind);
        Assert.Equal(library.Pilot.Id, details.GetProperty("FirstEpisode").GetProperty("Id").GetGuid());
        Assert.Equal((1, 0), (library.Pilot.Reads, library.Finale.Reads));
        Assert.Equal(idle, cache.IsIdle);

        // The poster tags' own request still gets it: from the cache entry when live, from every episode while idle.
        library.Pilot.Reads = library.Finale.Reads = 0;
        var tags = TagDataItem(controller.GetTagData(viewer.Id, [library.Show.Id.ToString()]));
        Assert.Equal("1080p", tags.GetProperty("QualitySummary").GetProperty("Categories").GetProperty("resolution").GetProperty("Best").GetString());
        Assert.Equal(idle ? 1 : 0, library.Finale.Reads);
    }
}
