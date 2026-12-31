using System.Net;
using System.Reflection;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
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
using JE.Tests.Features.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Tmdb;

namespace JE.Tests.Features.MediaTags;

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

        /// <summary>Runs before every id query answers (a test can hold one there).</summary>
        public Action<InternalItemsQuery>? BeforeIdQuery;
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

            Mock.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
            {
                BeforeIdQuery?.Invoke(q);
                return Select(q).Select(i => i.Id).ToArray();
            });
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

        /// <summary>The time every cache of this server measures its grace and its reads' wait in.</summary>
        public readonly VirtualClock Clock = new(DateTimeOffset.UtcNow);
        private readonly ILibraryManager? _previousLibrary = BaseItem.LibraryManager;
        private readonly Microsoft.Extensions.Logging.ILogger<BaseItem>? _previousLogger = BaseItem.Logger;
        private readonly List<IDisposable> _owned = [];

        /// <param name="snapshot">Leave a snapshot written by a live cache.</param>
        /// <param name="filler">Movies added to the library before that snapshot, so a few saves are a small share of it.</param>
        public Server(bool snapshot = true, int filler = 0)
        {
            Config.TagCacheServerMode = true;
            BaseItem.LibraryManager = Library.Mock.Object;
            BaseItem.Logger = NullLogger<BaseItem>.Instance;
            for (var i = 0; i < filler; i++)
            {
                Library.Items.Add(new Movie { Id = Guid.NewGuid(), Name = $"Filler {i}", Genres = ["Drama"], Sources = Tracks(i % 2 == 0 ? "eng" : "ger"), DateLastSaved = Long });
            }

            if (!snapshot) return;
            using var live = NewCache();
            live.BuildFullCache(null, CancellationToken.None);
        }

        public PluginConfiguration Config => Fixture.Plugin.Configuration;

        public UserConfigurationManager Users => Fixture.Core.Manager;

        public TagCacheService NewCache(TagLogoService? logos = null)
        {
            var cache = new TagCacheService(Library.Mock.Object, Fixture.Core.Paths.Object, Mock.Of<ILocalizationManager>(), Fixture.Core.Logger, new MatroskaLanguageCache(Fixture.Core.Paths.Object, Fixture.Core.Logger), logoService: logos) { IdleClock = Clock };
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
            // The snapshot and the saves beside it, put back after the build has written its own.
            var keep = Directory.GetFiles(Fixture.Core.ConfigRoot, "tag-cache*.json*").ToDictionary(path => path, File.ReadAllBytes);
            using var fresh = new TagCacheService(Library.Mock.Object, Fixture.Core.Paths.Object, Mock.Of<ILocalizationManager>(), Fixture.Core.Logger, new MatroskaLanguageCache(Fixture.Core.Paths.Object, Fixture.Core.Logger), logoService: logos);
            fresh.BuildFullCache(null, CancellationToken.None);
            var entries = Entries(fresh);
            foreach (var (path, bytes) in keep) File.WriteAllBytes(path, bytes);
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

    /// <summary>The grace after the last thing that could read the cache: live to its very end, then idle and released.</summary>
    private static async Task GraceEnds(Server server, TagCacheService cache)
    {
        server.Clock.Advance(cache.IdleGrace - TimeSpan.FromMilliseconds(1));
        await TransitionsDone(cache);
        Assert.False(cache.IsIdle, "live until the grace is over");
        server.Clock.Advance(TimeSpan.FromMilliseconds(1));
        await TransitionsDone(cache);
        Assert.True(cache.IsIdle, "idle after the grace");
    }

    /// <summary>The lock every load, build and release of the cache takes: held, a wake cannot finish.</summary>
    private static SemaphoreSlim RebuildLock(TagCacheService cache) =>
        (SemaphoreSlim)typeof(TagCacheService).GetField("_rebuildLock", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(cache)!;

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
        await GraceEnds(server, cache);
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
        Assert.True(cache.IsIdle);

        // Alice turns a tag type on in her own settings (the admin default stays off).
        SaveUserSettings(server, alice, s => typeof(JellyfinEnhancedUserSettings).GetProperty(setting)!.SetValue(s, true));
        Assert.False(cache.IsIdle);
        await cache.RequestLive("test");
        Assert.Equal(6, cache.Count);

        // People Tags read no cache: switching them on in place of the type keeps nobody reading.
        SaveUserSettings(server, alice, s => s.PeopleTagsEnabled = true);
        Assert.False(cache.IsIdle);
        await GraceEnds(server, cache);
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

    private static string SnapshotPath(Server server) => Path.Combine(server.Fixture.Core.ConfigRoot, "tag-cache.json");

    /// <summary>
    /// The snapshot's entries as a load reads them. Call it before starting the cache under test: the service it
    /// loads them with becomes the plugin's instance until the next one is made.
    /// </summary>
    private static Dictionary<string, TagCacheEntry> SnapshotEntries(Server server)
    {
        var loaded = server.NewCache();
        loaded.LoadFromDisk();
        return Entries(loaded);
    }

    /// <summary>The snapshot's version, cursor and reconcile marker, as the next load reads them.</summary>
    private static (long Version, long LastModified, long Marker) SnapshotHeader(Server server)
    {
        // The last of the saves beside it, when there is one (TagCacheJournal.cs), has the newer ones.
        var saves = Path.Combine(server.Fixture.Core.ConfigRoot, "tag-cache-changes.jsonl");
        using var json = JsonDocument.Parse(File.Exists(saves) ? File.ReadLines(saves).Last() : File.ReadAllText(SnapshotPath(server)));
        var root = json.RootElement;
        return (root.GetProperty("Version").GetInt64(), root.GetProperty("LastModified").GetInt64(), root.GetProperty("LastReconciledUtcTicks").GetInt64());
    }

    /// <summary>Sets the snapshot's reconcile marker back to <paramref name="marker"/>, entries untouched.</summary>
    private static void SetSnapshotMarker(Server server, DateTime marker)
    {
        var root = System.Text.Json.Nodes.JsonNode.Parse(File.ReadAllBytes(SnapshotPath(server)))!;
        root["LastReconciledUtcTicks"] = marker.Ticks;
        File.WriteAllText(SnapshotPath(server), root.ToJsonString());
    }

    /// <summary>
    /// The ids among <paramref name="ids"/> read again one at a time the way the delta reconcile rebuilds an
    /// item (<c>GetItemById&lt;BaseItem&gt;</c>; the logo and scenes republish after a wake read them with the plain overload).
    /// </summary>
    private static Guid[] ReadOneByOne(Library library, IEnumerable<Guid> ids)
    {
        var wanted = ids.ToHashSet();
        return library.Mock.Invocations
            .Where(call => call.Method.Name == nameof(ILibraryManager.GetItemById) && call.Method.IsGenericMethod
                && call.Arguments.Count == 1 && call.Arguments[0] is Guid id && wanted.Contains(id))
            .Select(call => (Guid)call.Arguments[0]).Distinct().ToArray();
    }

    [Fact]
    public async Task AWakeFromASnapshotWhoseMarkerPredatesMostOfTheLibraryRunsOneFullBuild()
    {
        // The snapshot's entries are current, but its reconcile marker predates the saves of every item (a live
        // cache follows changes without moving the marker, and an idle one has no nightly reconcile), and the
        // library grew while the cache was idle: most of it was saved since the marker. The wake builds the
        // cache once, in pages and in parallel, instead of reading every saved item again one by one, and
        // ends where a fresh build ends. It publishes that build the way the delta would have: browsers
        // holding the snapshot get only what changed.
        using var server = new Server(filler: 40);
        var library = server.Library;
        var snapshot = SnapshotHeader(server);
        var stored = SnapshotEntries(server);
        SetSnapshotMarker(server, Long.AddDays(-1));
        var now = DateTime.UtcNow;
        var added = Enumerable.Range(0, 20).Select(i => new Movie { Id = Guid.NewGuid(), Name = $"Added {i}", Genres = ["Horror"], Sources = Tracks("jpn"), DateLastSaved = now }).ToList();
        library.Items.AddRange(added);
        library.Pilot.Sources = Tracks("eng", "spa");
        library.Pilot.DateLastSaved = now;
        library.Items.Remove(library.Second);
        var cache = server.Start();
        Assert.True(cache.IsIdle);
        library.Mock.Invocations.Clear();

        var wake = DateTime.UtcNow;
        await cache.EnsureLiveForReadAsync(CancellationToken.None);
        Assert.Empty(ReadOneByOne(library, added.Select(movie => movie.Id).Append(library.Pilot.Id)));
        await TransitionsDone(cache);
        await cache.LogoWorkQueue;
        Assert.False(cache.IsIdle);
        Assert.False(cache.IsRebuilding);

        // The snapshot's generation stays: a client holding it gets the new and changed entries and the
        // removal as a delta, and every entry the wake left as it was keeps its stamp.
        Assert.Equal(snapshot.Version, cache.Version);
        var caughtUp = Entries(cache);
        AssertSameEntries(server.FreshBuild(), caughtUp);
        Assert.Equal(65, caughtUp.Count);
        Assert.Contains("spa", caughtUp[library.Show.Id.ToString("N")].AudioLanguages!);
        Assert.False(caughtUp.ContainsKey(library.Second.Id.ToString("N")));
        var changed = added.Select(movie => movie.Id).Concat([library.Pilot.Id, library.Season.Id, library.Show.Id]).Select(id => id.ToString("N")).ToHashSet();
        Assert.All(caughtUp.Where(pair => !changed.Contains(pair.Key)), pair => Assert.Equal(stored[pair.Key].LastUpdated, pair.Value.LastUpdated));
        var viewer = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        Assert.Equal(65, cache.GetCacheForUser(viewer, out var version, out _).Count);
        Assert.Equal(snapshot.Version, version);
        var delta = cache.GetCacheForUser(viewer, out version, out _, out _, out var removed, snapshot.LastModified, null);
        Assert.Equal(snapshot.Version, version);
        Assert.Equal(changed.Order(StringComparer.Ordinal), delta.Keys.Order(StringComparer.Ordinal));
        Assert.Equal(new[] { library.Second.Id.ToString("N") }, removed);

        // The snapshot on disk is that generation, its marker at the wake.
        var saved = SnapshotHeader(server);
        Assert.Equal(snapshot.Version, saved.Version);
        Assert.True(saved.Marker >= wake.Ticks, "the marker moved to the wake");
        var reloaded = server.NewCache();
        reloaded.LoadFromDisk();
        AssertSameEntries(caughtUp, Entries(reloaded));
    }

    [Fact]
    public async Task ALargeCatchUpAnswersTheFirstReadBeforeTheLogoLookupsAndEndsWithTheirLogos()
    {
        // Logo tags turned on for the first time on an idle install whose snapshot is far behind the library:
        // the wake's full build defers the TMDB lookups as the delta does, the first read gets the built cache
        // without waiting for them, and the cache ends as a fresh build with the looked-up logos has it.
        using var server = new Server(filler: 40);
        var library = server.Library;
        library.First.Studios = ["Warner Bros Pictures"];
        library.First.ProviderIds = new(StringComparer.OrdinalIgnoreCase) { ["Tmdb"] = "603" };
        server.NewCache().BuildFullCache(null, CancellationToken.None);
        var snapshot = SnapshotHeader(server);
        SetSnapshotMarker(server, Long.AddDays(-1));
        var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var (logos, dir) = GatedLogos(gate.Task);
        try
        {
            var cache = server.Start(logos);
            Assert.True(cache.IsIdle);
            var added = new Movie { Id = Guid.NewGuid(), Name = "Added", Genres = ["Horror"], Sources = Tracks("jpn"), DateLastSaved = DateTime.UtcNow };
            library.Items.Add(added);

            var config = server.Config;
            config.LogoTagsEnabled = true;
            config.TMDB_API_KEY = "fixture-key";
            server.Fixture.Plugin.UpdateConfiguration(config);
            await cache.EnsureLiveForReadAsync(CancellationToken.None).WaitAsync(Until.Hang);
            Assert.False(gate.Task.IsCompleted);
            Assert.Equal(snapshot.Version, cache.Version);
            Assert.True(cache.TryGetEntry(added.Id, out _), "caught up before the lookups");
            Assert.True(cache.TryGetEntry(library.First.Id, out var before));
            Assert.DoesNotContain(before.Logos ?? [], logo => logo.Name == "Netflix");

            gate.SetResult();
            await Until.True(() => cache.TryGetEntry(library.First.Id, out var entry) && entry.Logos?.Any(logo => logo.Name == "Netflix") == true, "the looked-up logo published");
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

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ALargeCatchUpStoppedByTheSwitchOrShutdownPublishesNothingAndTheNextWakeCatchesUp(bool shutdown)
    {
        // The switch turned off, or the server stopping, while the wake's full build runs: the build stops at
        // its next page, publishes and saves nothing, queues no lookups, and the marker stays where it was, so
        // the next wake catches up on the same saves.
        using var server = new Server(filler: 40);
        var library = server.Library;
        SetSnapshotMarker(server, Long.AddDays(-1));
        var before = File.ReadAllBytes(SnapshotPath(server));
        library.Pilot.Sources = Tracks("eng", "spa");
        library.Pilot.DateLastSaved = DateTime.UtcNow;
        var cache = server.Start();
        Assert.True(cache.IsIdle);

        // Held at the full build's first id query (every movie and episode, with no save-time filter).
        var reached = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new ManualResetEventSlim();
        library.BeforeIdQuery = q =>
        {
            if (q.MinDateLastSaved != null || q.IncludeItemTypes?.Contains(Jellyfin.Data.Enums.BaseItemKind.Movie) != true
                || q.IncludeItemTypes.Contains(Jellyfin.Data.Enums.BaseItemKind.Series)) return;
            reached.TrySetResult();
            release.Wait(Until.Hang);
        };
        var read = cache.EnsureLiveForReadAsync(CancellationToken.None);
        await reached.Task.WaitAsync(Until.Hang);
        Assert.True(cache.IsRebuilding);
        if (shutdown) cache.Dispose();
        else server.Config.TagCacheServerMode = false;
        library.BeforeIdQuery = null;
        release.Set();
        await read.WaitAsync(Until.Hang);
        await TransitionsDone(cache).WaitAsync(Until.Hang);
        await cache.LogoWorkQueue.WaitAsync(Until.Hang);
        Assert.False(cache.IsRebuilding);
        Assert.Equal(before, File.ReadAllBytes(SnapshotPath(server)));
        if (shutdown) return;

        // The switch on again, and a reader: the same saves are caught up.
        cache.QueueServerModeTransition();
        await TransitionsDone(cache);
        Assert.Equal(0, cache.Count);
        server.Config.TagCacheServerMode = true;
        cache.QueueServerModeTransition();
        await TransitionsDone(cache);
        await cache.EnsureLiveForReadAsync(CancellationToken.None);
        await TransitionsDone(cache);
        await cache.LogoWorkQueue;
        Assert.Contains("spa", Entries(cache)[library.Show.Id.ToString("N")].AudioLanguages!);
        AssertSameEntries(server.FreshBuild(), Entries(cache));
    }

    [Theory]
    // The 50k benchmark's slow wake: 42,000 movies and episodes and 3,600 series and seasons, 394 s as a delta.
    [InlineData(42000, 3600, 50445, true)]
    // A third of the cache in movies alone, or 128 series and seasons whatever the library's size.
    [InlineData(16815, 0, 50445, true)]
    [InlineData(16000, 0, 50445, false)]
    [InlineData(0, 128, 50445, true)]
    [InlineData(0, 127, 50445, false)]
    [InlineData(10000, 60, 50445, true)]
    // A day of ordinary changes, and nothing at all.
    [InlineData(40, 6, 50445, false)]
    [InlineData(0, 0, 50445, false)]
    [InlineData(2, 2, 106, false)]
    public void TheWakeEstimatesTheDeltaAgainstOneFullBuild(int items, int containers, int cached, bool fullBuild)
    {
        Assert.Equal(fullBuild, TagCacheService.DeltaCostsAFullBuild(items, containers, cached));
    }

    [Theory]
    [InlineData(60, false)]
    [InlineData(130, true)]
    public async Task TheSeriesAndSeasonsASmallShareOfSavedItemsBringAlongCanMakeTheWakeBuildInFull(int seasons, bool fullBuild)
    {
        // A series added while idle with one episode in each of many seasons: few saved items for the cache's
        // size, but every season and the series is a container rebuild with its own episode queries. Either
        // way a client holding the snapshot gets the new series as a delta of the same version, not the
        // whole library again.
        using var server = new Server(filler: 1000);
        var library = server.Library;
        var snapshot = SnapshotHeader(server);
        var cache = server.Start();
        Assert.True(cache.IsIdle);
        var now = DateTime.UtcNow;
        var show = new MediaBrowser.Controller.Entities.TV.Series { Id = Guid.NewGuid(), Name = "Long Show", Genres = ["Drama"], DateLastSaved = now };
        library.Items.Add(show);
        var seasonIds = new List<Guid>();
        var added = new List<Guid> { show.Id };
        for (var number = 1; number <= seasons; number++)
        {
            var season = new MediaBrowser.Controller.Entities.TV.Season { Id = Guid.NewGuid(), Name = $"Season {number}", ParentId = show.Id, SeriesId = show.Id, IndexNumber = number, DateLastSaved = now };
            library.Items.Add(season);
            var episode = new Episode { Id = Guid.NewGuid(), Name = $"S{number}E1", ParentId = season.Id, SeasonId = season.Id, SeriesId = show.Id, IndexNumber = 1, ParentIndexNumber = number, Sources = Tracks("eng"), DateLastSaved = now };
            library.Items.Add(episode);
            seasonIds.Add(season.Id);
            added.AddRange([season.Id, episode.Id]);
        }

        library.Mock.Invocations.Clear();
        await cache.EnsureLiveForReadAsync(CancellationToken.None);
        await TransitionsDone(cache);
        await cache.LogoWorkQueue;
        // The delta reads each season again by id; the full build reads them in pages.
        Assert.Equal(fullBuild ? 0 : seasons, ReadOneByOne(library, seasonIds).Length);
        Assert.Equal(snapshot.Version, cache.Version);
        AssertSameEntries(server.FreshBuild(), Entries(cache));
        var viewer = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var delta = cache.GetCacheForUser(viewer, out var version, out _, out _, out var removed, snapshot.LastModified, null);
        Assert.Equal(snapshot.Version, version);
        Assert.Equal(added.Select(id => id.ToString("N")).Order(StringComparer.Ordinal), delta.Keys.Order(StringComparer.Ordinal));
        Assert.Empty(removed);
    }

    [Fact]
    public async Task AWakeWhoseFullBuildFindsTheSnapshotCurrentSendsBrowsersNothing()
    {
        // A library scan re-saved the whole library while the cache was live and following it, without moving
        // the reconcile marker, and the cache then went idle: every item counts as saved since the marker,
        // so the wake runs the full build, which finds every entry as the snapshot has it. Nothing is
        // published: a client holding the snapshot keeps it, with no delta to fetch and no reload.
        using var server = new Server(filler: 100);
        var library = server.Library;
        var snapshot = SnapshotHeader(server);
        var stored = SnapshotEntries(server);
        SetSnapshotMarker(server, Long.AddDays(-1));
        var cache = server.Start();
        Assert.True(cache.IsIdle);
        var viewer = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        library.Mock.Invocations.Clear();

        await cache.EnsureLiveForReadAsync(CancellationToken.None);
        await TransitionsDone(cache);
        await cache.LogoWorkQueue;
        // The delta would read every saved item again by id. (Either pass reads an episode's series by id for its library.)
        Assert.Empty(ReadOneByOne(library, library.Items.Where(item => item is not MediaBrowser.Controller.Entities.TV.Series).Select(item => item.Id)));
        Assert.Equal(snapshot.Version, cache.Version);
        Assert.Equal(snapshot.LastModified, cache.LastModified);
        var caughtUp = Entries(cache);
        AssertSameEntries(server.FreshBuild(), caughtUp);
        Assert.All(stored, pair => Assert.Equal(pair.Value.LastUpdated, caughtUp[pair.Key].LastUpdated));
        var delta = cache.GetCacheForUser(viewer, out var version, out var timestamp, out _, out var removed, snapshot.LastModified, null);
        Assert.Equal(snapshot.Version, version);
        Assert.Equal(snapshot.LastModified, timestamp);
        Assert.Empty(delta);
        Assert.Empty(removed);
        Assert.Equal(snapshot.Version, SnapshotHeader(server).Version);
    }

    /// <summary>
    /// The wake that reads every title meets the damage while it compares, and has repaired it at its end: no second build, and
    /// the next start holds what it saved.
    /// </summary>
    [Fact]
    public async Task AWakeThatReadsEveryTitleLeavesADamagedIndexRepaired()
    {
        using var server = new Server(filler: 40);
        SetSnapshotMarker(server, Long.AddDays(-1));
        var version = SnapshotHeader(server).Version;
        var text = File.ReadAllText(SnapshotPath(server));
        var at = text.IndexOf("\"Language\":\"eng\"", StringComparison.Ordinal);
        File.WriteAllText(SnapshotPath(server), text[..at] + "\"Language\":eng" + text[(at + 16)..]);
        var cache = server.Start();
        Assert.True(cache.IsIdle);

        await cache.EnsureLiveForReadAsync(CancellationToken.None);
        await TransitionsDone(cache);
        await cache.LogoWorkQueue;
        await cache.AfterSaveWork;
        Assert.Equal((version, false), (cache.Version, cache.NeedsFullBuild));
        var reloaded = server.NewCache();
        reloaded.LoadFromDisk();
        AssertSameEntries(server.FreshBuild(), Entries(reloaded));
    }

    [Fact]
    public async Task AFewItemsSavedWhileIdleAreStillCaughtUpOneByOneAsADelta()
    {
        // A small share of the library saved since the marker: the delta reconcile, as before. Clients holding
        // the snapshot get the changes and the removal as a delta of the same version.
        using var server = new Server(filler: 100);
        var library = server.Library;
        var snapshot = SnapshotHeader(server);
        var cache = server.Start();
        Assert.True(cache.IsIdle);
        var now = DateTime.UtcNow;
        var added = new Movie { Id = Guid.NewGuid(), Name = "Added", Genres = ["Horror"], Sources = Tracks("jpn"), DateLastSaved = now };
        library.Items.Add(added);
        library.Pilot.Sources = Tracks("eng", "spa");
        library.Pilot.DateLastSaved = now;
        library.Items.Remove(library.Second);
        library.Mock.Invocations.Clear();

        await cache.EnsureLiveForReadAsync(CancellationToken.None);
        Assert.Equal(new[] { added.Id, library.Pilot.Id }.Order(), ReadOneByOne(library, [added.Id, library.Pilot.Id]).Order());
        await TransitionsDone(cache);
        await cache.LogoWorkQueue;
        Assert.Equal(snapshot.Version, cache.Version);
        AssertSameEntries(server.FreshBuild(), Entries(cache));

        var viewer = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var delta = cache.GetCacheForUser(viewer, out var version, out _, out _, out var removed, snapshot.LastModified, null);
        Assert.Equal(snapshot.Version, version);
        Assert.Equal(new[] { added.Id, library.Pilot.Id, library.Season.Id, library.Show.Id }.Select(id => id.ToString("N")).Order(), delta.Keys.Order());
        Assert.Equal(new[] { library.Second.Id.ToString("N") }, removed);
    }

    [Fact]
    public async Task AWakeThatFindsNothingSavedLeavesTheSnapshotAsItIsAndTheNextWakeStillCatchesUp()
    {
        using var server = new Server(filler: 100);
        var library = server.Library;
        var before = File.ReadAllBytes(SnapshotPath(server));
        var written = File.GetLastWriteTimeUtc(SnapshotPath(server));
        var cache = server.Start();
        Assert.True(cache.IsIdle);

        // Nothing was saved while idle: the wake changes nothing and writes nothing.
        await cache.EnsureLiveForReadAsync(CancellationToken.None);
        await TransitionsDone(cache);
        await cache.LogoWorkQueue;
        Assert.Equal(106, cache.Count);
        Assert.Equal(written, File.GetLastWriteTimeUtc(SnapshotPath(server)));
        Assert.Equal(before, File.ReadAllBytes(SnapshotPath(server)));
        AssertSameEntries(server.FreshBuild(), Entries(cache));

        // Idle again; an episode is remuxed. The next wake reconciles from the marker the snapshot kept.
        await cache.EnsureLiveForReadAsync(CancellationToken.None);
        await GraceEnds(server, cache);
        Assert.Equal(before, File.ReadAllBytes(SnapshotPath(server)));
        library.Finale.Sources = Tracks("eng", "ger");
        library.Finale.DateLastSaved = DateTime.UtcNow;
        var wake = DateTime.UtcNow;
        await cache.EnsureLiveForReadAsync(CancellationToken.None);
        await TransitionsDone(cache);
        await cache.LogoWorkQueue;
        Assert.Contains("ger", Entries(cache)[library.Season.Id.ToString("N")].AudioLanguages!);
        AssertSameEntries(server.FreshBuild(), Entries(cache));

        // That wake found a saved item: it saves it, with its marker.
        Assert.True(SnapshotHeader(server).Marker >= wake.Ticks, "the marker moved to the wake that found a change");
    }

    [Fact]
    public async Task WithTheAudioLanguageSyncTurnedOnALargeCatchUpStillWritesTheTagsOfEverySavedTitle()
    {
        // The delta reconcile writes the audio language tags of every saved movie and series it rebuilds, a full
        // build none: turning the sync on brings an idle cache back, and that wake keeps the delta however much
        // was saved.
        using var server = new Server();
        var library = server.Library;
        var written = new System.Collections.Concurrent.ConcurrentBag<Guid>();
        library.Mock.Setup(l => l.UpdateItemAsync(It.IsAny<BaseItem>(), It.IsAny<BaseItem>(), ItemUpdateType.MetadataEdit, It.IsAny<CancellationToken>()))
            .Callback((BaseItem item, BaseItem _, ItemUpdateType _, CancellationToken _) => written.Add(item.Id)).Returns(Task.CompletedTask);
        var now = DateTime.UtcNow;
        var added = Enumerable.Range(0, 10).Select(i => new Movie { Id = Guid.NewGuid(), Name = $"Added {i}", Genres = ["Horror"], Sources = Tracks("jpn"), DateLastSaved = now }).ToList();
        library.Items.AddRange(added);
        var cache = server.Start();
        Assert.True(cache.IsIdle);

        var config = server.Config;
        config.AudioLanguageTagSyncEnabled = true;
        server.Fixture.Plugin.UpdateConfiguration(config);
        Assert.False(cache.IsIdle);
        await cache.RequestLive("test");
        await TransitionsDone(cache);
        await cache.LogoWorkQueue;

        Assert.Equal(added.Select(movie => movie.Id).Order(), written.Distinct().Order());
        Assert.All(added, movie => Assert.NotEmpty(movie.Tags));
        AssertSameEntries(server.FreshBuild(), Entries(cache));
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
        await cache.EnsureLiveForReadAsync(CancellationToken.None);
        Assert.Equal(6, cache.Count);
        for (var i = 0; i < 6; i++)
        {
            server.Clock.Advance(cache.IdleGrace / 3);
            await TransitionsDone(cache);
            await cache.EnsureLiveForReadAsync(CancellationToken.None);
            Assert.False(cache.IsIdle, "reads inside the grace keep it live");
        }

        await GraceEnds(server, cache);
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
        Assert.False(cache.IsIdle);

        // A change applied by the monitor, not yet on disk, when the last reader goes.
        server.Library.Finale.Sources = Tracks("eng", "ger");
        cache.EnqueueUpdate(server.Library.Finale.Id);
        typeof(TagCacheService).GetMethod("FlushPending", BindingFlags.Instance | BindingFlags.NonPublic)!.Invoke(cache, null);
        server.Users.SaveUserConfiguration(user, "settings.json", new JellyfinEnhancedUserSettings());
        await GraceEnds(server, cache);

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
        Assert.True(cache.IsIdle);
        server.Library.First.Genres = ["Western"];

        Assert.True(cache.TryStartManualFullRebuild());
        Assert.False(cache.IsIdle);
        await cache.EnsureLiveForReadAsync(CancellationToken.None);
        AssertSameEntries(server.FreshBuild(), Entries(cache));

        // Nothing reads it any more: idle again a grace after that read.
        await Until.True(() => !cache.IsRebuilding, "the rebuild ended");
        await GraceEnds(server, cache);
    }

    /// <summary>
    /// The daily reconcile gives every entry its logos and scenes again. That is a page of films and series at a time,
    /// or none of them while nobody shows logos: one at a time is a database query for each film of the library.
    /// </summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void AReconcileOfAnUnchangedLibraryAsksForNoItemByItself(bool logos)
    {
        using var server = new Server(snapshot: false, filler: 1200);
        foreach (var film in server.Library.Items.OfType<Movie>()) film.Studios = ["Studio A"];
        server.Library.Show.Studios = ["Network B"];
        server.Config.LogoTagsEnabled = logos;
        var cache = server.NewCache();
        cache.BuildFullCache(null, CancellationToken.None);
        var built = Entries(cache);
        Assert.Equal(logos ? "Studio A" : null, built[server.Library.Items[0].Id.ToString("N")].Logos?.Single().Name);
        Assert.Equal(logos ? "Network B" : null, built[server.Library.Pilot.Id.ToString("N")].Logos?.Single().Name);

        server.Library.Mock.Invocations.Clear();
        cache.ReconcileCache(null, CancellationToken.None);
        var asked = server.Library.Mock.Invocations.Select(call => call.Method.Name).ToList();
        Assert.Equal(0, asked.Count(name => name == nameof(ILibraryManager.GetItemById)));
        Assert.InRange(asked.Count(name => name == nameof(ILibraryManager.GetItemList)), 0, logos ? 5 : 2);
        AssertSameEntries(built, Entries(cache));

        if (!logos) return;
        // A new studio reaches the film's entry, and the network the episodes of its series.
        ((Movie)server.Library.Items[0]).Studios = ["Studio C"];
        server.Library.Show.Studios = ["Network D"];
        cache.ReconcileCache(null, CancellationToken.None);
        Assert.Equal("Studio C", Entries(cache)[server.Library.Items[0].Id.ToString("N")].Logos!.Single().Name);
        Assert.Equal("Network D", Entries(cache)[server.Library.Pilot.Id.ToString("N")].Logos!.Single().Name);
    }

    [Fact]
    public async Task TheSnapshotIsReadOnceWhileTheServerStartsAndABuildThatWritesANewerOneCounts()
    {
        using var server = new Server();
        static Task? Reading(TagCacheService cache) => (Task?)typeof(TagCacheService).GetField("_readAhead", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(cache);
        var idle = server.NewCache();
        idle.ReadAhead();
        Assert.Null(Reading(idle)); // no administrator default shows tags: it may not be loaded at all

        server.Config.QualityTagsEnabled = true;
        var cache = server.NewCache();
        cache.ReadAhead();
        Assert.True(Reading(cache)!.CreationOptions.HasFlag(TaskCreationOptions.LongRunning)); // Jellyfin's start needs the pool's threads
        await Reading(cache)!;
        var whole = File.ReadAllBytes(SnapshotPath(server));
        File.WriteAllText(SnapshotPath(server), "not read again");
        cache.LoadFromDisk();
        Assert.Equal(6, cache.Count);
        Assert.Null(Reading(cache)); // nothing keeps it

        File.WriteAllBytes(SnapshotPath(server), whole);
        var next = server.NewCache();
        next.ReadAhead();
        await Reading(next)!;
        var added = new Movie { Id = Guid.NewGuid(), Name = "Added", Genres = ["Drama"], Sources = Tracks("eng"), DateLastSaved = Long };
        server.Library.Items.Add(added);
        next.BuildFullCache(null, CancellationToken.None);
        next.LoadFromDisk();
        Assert.Contains(added.Id.ToString("N"), Entries(next).Keys);

        var off = server.NewCache();
        off.ReadAhead();
        off.OnServerModeDisabled();
        Assert.Null(Reading(off));
    }

    [Fact]
    public async Task AReadWaitsAtMostWakeReadWaitThenAnswersWithWhatIsThere()
    {
        using var server = new Server();
        var cache = server.Start();
        var rebuildLock = RebuildLock(cache);
        rebuildLock.Wait();
        try
        {
            var asked = server.Clock.GetUtcNow();
            var read = cache.EnsureLiveForReadAsync(CancellationToken.None);
            await Until.QueuedFor(rebuildLock);
            Assert.False(read.IsCompleted, "the read waits for the wake");
            Assert.Equal([asked + cache.WakeReadWait, asked + cache.IdleGrace], server.Clock.Due);
            server.Clock.Advance(cache.WakeReadWait);
            await read.WaitAsync(Until.Hang);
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
        var task = new BuildTagCacheTask(cache, monitor, server.Fixture.Core.Logger, null!);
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
        var rebuildLock = RebuildLock(cache);
        DateTimeOffset[] deadlines;
        bool firstWaited, laterWaited;
        var deadline = server.Clock.GetUtcNow() + cache.WakeReadWait;
        rebuildLock.Wait();
        try
        {
            var firstPage = cache.EnsureLiveForReadAsync(CancellationToken.None);
            firstWaited = !firstPage.IsCompleted;
            server.Clock.Advance(cache.WakeReadWait / 3);
            var overlapping = cache.EnsureLiveForReadAsync(CancellationToken.None);
            deadlines = server.Clock.Due;
            server.Clock.Advance(deadline - server.Clock.GetUtcNow());
            await firstPage.WaitAsync(Until.Hang);
            await overlapping.WaitAsync(Until.Hang);
            var laterPages = Enumerable.Range(0, 3).Select(_ => cache.EnsureLiveForReadAsync(CancellationToken.None)).ToList();
            laterWaited = laterPages.Any(page => !page.IsCompleted);
        }
        finally
        {
            rebuildLock.Release();
        }

        // The wake finishes before anything is asserted, so a failure is reported as itself.
        await TransitionsDone(cache);
        Assert.True(firstWaited, "the first page waits for the wake");
        Assert.Equal([deadline, deadline], deadlines[..2]);
        Assert.False(laterWaited, "pages after the deadline are answered at once");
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
            Assert.True(cache.IsIdle);
            var added = new Movie { Id = Guid.NewGuid(), Name = "Added", Genres = ["Horror"], Sources = Tracks("jpn"), DateLastSaved = DateTime.UtcNow };
            library.Items.Add(added);

            // The administrator turns Logo tags on, with a TMDB key: the plugin's configuration save.
            var config = server.Config;
            config.LogoTagsEnabled = true;
            config.TMDB_API_KEY = "fixture-key";
            server.Fixture.Plugin.UpdateConfiguration(config);
            Assert.False(cache.IsIdle);

            await cache.EnsureLiveForReadAsync(CancellationToken.None).WaitAsync(Until.Hang);
            Assert.False(gate.Task.IsCompleted);
            Assert.True(cache.TryGetEntry(added.Id, out _), "caught up before the lookups");
            Assert.True(cache.TryGetEntry(library.First.Id, out var before));
            Assert.DoesNotContain(before.Logos ?? [], logo => logo.Name == "Netflix");

            gate.SetResult();
            await Until.True(() => cache.TryGetEntry(library.First.Id, out var entry) && entry.Logos?.Any(logo => logo.Name == "Netflix") == true, "the looked-up logo published");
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
            await cache.EnsureLiveForReadAsync(CancellationToken.None).WaitAsync(Until.Hang);
            await asked.Task.WaitAsync(Until.Hang);

            // A library scan changes a movie while the lookups wait on TMDB.
            library.Second.Genres = ["Western"];
            library.Second.DateLastSaved = DateTime.UtcNow;
            cache.EnqueueUpdate(library.Second.Id);
            await Until.True(() =>
            {
                Flush(cache);
                return cache.TryGetEntry(library.Second.Id, out var second) && second.Genres?.Contains("Western") == true;
            }, "the change is in the cache before the lookups end");

            // The administrator adds an MDBList key: the save republishes the scores under the rebuild lock.
            var withKey = new PluginConfiguration { TagCacheServerMode = true, LogoTagsEnabled = true, TMDB_API_KEY = "fixture-key", MdblistApiKey = "fixture-mdblist" };
            await Task.Run(() => server.Fixture.Plugin.UpdateConfiguration(withKey)).WaitAsync(Until.Hang);
            await TransitionsDone(cache).WaitAsync(Until.Hang);
            Assert.False(gate.Task.IsCompleted);

            gate.SetResult();
            await Until.True(() => cache.TryGetEntry(library.First.Id, out var entry) && entry.Logos?.Any(logo => logo.Name == "Netflix") == true, "the looked-up logo published");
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
            Assert.True(cache.IsIdle);
            Assert.False(File.Exists(Path.Combine(server.Fixture.Core.ConfigRoot, "tag-cache.json")), "no snapshot");
            var config = server.Config;
            config.LogoTagsEnabled = true;
            config.TMDB_API_KEY = "fixture-key";
            server.Fixture.Plugin.UpdateConfiguration(config);
            Assert.False(cache.IsIdle);

            await cache.EnsureLiveForReadAsync(CancellationToken.None).WaitAsync(Until.Hang);
            Assert.Equal(6, cache.Count);
            await asked.Task.WaitAsync(Until.Hang);
            Assert.True(cache.TryGetEntry(library.First.Id, out var before));
            Assert.DoesNotContain(before.Logos ?? [], logo => logo.Name == "Netflix");

            // A library scan changes a movie while the lookups wait on TMDB.
            library.Second.Genres = ["Western"];
            library.Second.DateLastSaved = DateTime.UtcNow;
            cache.EnqueueUpdate(library.Second.Id);
            await Until.True(() =>
            {
                Flush(cache);
                return cache.TryGetEntry(library.Second.Id, out var second) && second.Genres?.Contains("Western") == true;
            }, "the change is in the cache before the lookups end");

            // The administrator adds an MDBList key: the save republishes the scores under the rebuild lock.
            var withKey = new PluginConfiguration { TagCacheServerMode = true, LogoTagsEnabled = true, TMDB_API_KEY = "fixture-key", MdblistApiKey = "fixture-mdblist" };
            await Task.Run(() => server.Fixture.Plugin.UpdateConfiguration(withKey)).WaitAsync(Until.Hang);
            await TransitionsDone(cache).WaitAsync(Until.Hang);
            Assert.False(gate.Task.IsCompleted);

            gate.SetResult();
            await Until.True(() => cache.TryGetEntry(library.First.Id, out var entry) && entry.Logos?.Any(logo => logo.Name == "Netflix") == true, "the looked-up logo published");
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
        var rebuildLock = RebuildLock(cache);
        rebuildLock.Wait();
        try
        {
            SaveUserSettings(server, user, _ => { });
            server.Clock.Advance(cache.IdleGrace);
            await Until.True(() => cache.IsIdle, "the idle transition has started");
            await Until.QueuedFor(rebuildLock);
            Assert.True(cache.TryStartManualFullRebuild());
            Assert.False(cache.IsIdle);
        }
        finally
        {
            rebuildLock.Release();
        }

        await cache.EnsureLiveForReadAsync(CancellationToken.None);
        await Until.True(() => !cache.IsRebuilding, "the rebuild ended");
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

    /// <summary>The Media Tags controller over the server's library and <paramref name="cache"/>, signed in as <paramref name="viewer"/>.</summary>
    private static JeMediaTagsController TagDataController(Server server, TagCacheService cache, User viewer)
    {
        var users = new Mock<IUserManager>();
        users.Setup(x => x.GetUserById(viewer.Id)).Returns(viewer);
        var library = server.Library;
        library.Mock.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<User>())).Returns((Guid id, User _) => library.Items.SingleOrDefault(i => i.Id == id));
        var resolver = new SpoilerUserResolver(server.Fixture.Core.Manager, library.Mock.Object, server.Fixture.Core.Logger, null!);
        var userData = Mock.Of<IUserDataManager>();
        var controller = ApiAssetTests.Controller(server.Fixture.Core, users.Object, cache, library.Mock.Object, userData, server.Fixture.Core.Manager, resolver,
            SeriesProgressFake.Stripper(library.Mock.Object, userData, resolver));
        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext { User = PrivacyPolicyTests.Principal(viewer.Id, false) }
        };
        return ApiAssetTests.SiblingOf<JeMediaTagsController>(controller);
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
        var details = TagDataItem(controller.GetTagData(viewer.Id, [library.Show.Id.ToString()], qualitySummary: false).GetAwaiter().GetResult());
        Assert.Equal(JsonValueKind.Null, details.GetProperty("QualitySummary").ValueKind);
        Assert.Equal(library.Pilot.Id, details.GetProperty("FirstEpisode").GetProperty("Id").GetGuid());
        Assert.Equal((1, 0), (library.Pilot.Reads, library.Finale.Reads));
        Assert.Equal(idle, cache.IsIdle);

        // The poster tags' own request still gets it: from the cache entry when live, from every episode while idle.
        library.Pilot.Reads = library.Finale.Reads = 0;
        var tags = TagDataItem(controller.GetTagData(viewer.Id, [library.Show.Id.ToString()]).GetAwaiter().GetResult());
        Assert.Equal("1080p", tags.GetProperty("QualitySummary").GetProperty("Categories").GetProperty("resolution").GetProperty("Best").GetString());
        Assert.Equal(idle ? 1 : 0, library.Finale.Reads);
    }
}
