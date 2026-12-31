using Jellyfin.Data.Enums;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Admin.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Tmdb;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform;

namespace JE.Tests.Features.MediaTags;

[Collection("Plugin singleton")]
public class PerfRound2TagCacheResponseTests
{
    /// <summary>
    /// GET /tag-cache over a real TagCacheService: two movies (one per user by
    /// default) and an episode of a series Alice can put under Spoiler Guard.
    /// Library access and Alice's played items are mutable per test.
    /// </summary>
    internal sealed class Endpoint : IDisposable
    {
        public readonly ApiPluginFixture Fixture = new();
        // With an age limit any single title can be hidden from them; without one only their libraries decide.
        public readonly User Alice = new("alice", "default", "default") { Id = Guid.NewGuid(), MaxParentalRatingScore = 10 };
        public readonly User Bob = new("bob", "default", "default") { Id = Guid.NewGuid(), MaxParentalRatingScore = 10 };
        public readonly Guid First = Guid.NewGuid(), Second = Guid.NewGuid(), Episode = Guid.NewGuid(), SeriesId = Guid.NewGuid();
        public Guid[] AliceAccess;
        public readonly HashSet<Guid> AlicePlayed = [];
        public readonly Mock<ILibraryManager> Library = new();
        /// <summary>Jellyfin's database, empty until a test puts something in (<see cref="Store{T}"/>).</summary>
        public readonly Calendar.IntegrationCalendarTests.CalendarDatabase Database = new();
        public readonly TagCacheService Cache;

        /// <summary>The time the cache's idle grace is measured in.</summary>
        public readonly VirtualClock IdleClock = new(DateTimeOffset.UtcNow);
        public readonly JePlatformController Controller;
        private readonly ServiceProvider _provider;

        /// <param name="extraItems">More snapshot entries.</param>
        /// <param name="idle">Start as StartupService does with nothing showing poster tags: the cache stays idle
        /// (not loaded) until the first read. The library then lists every snapshot id as live, with none saved since.</param>
        /// <param name="sameIdsAs">Use another endpoint's item and user ids, so the two answer byte for byte alike.</param>
        /// <param name="tombstones">The snapshot's removal stamps.</param>
        public Endpoint(Func<Endpoint, Dictionary<string, TagCacheEntry>>? extraItems = null, bool idle = false, Endpoint? sameIdsAs = null, Dictionary<string, long>? tombstones = null)
        {
            if (sameIdsAs != null)
            {
                (First, Second, Episode, SeriesId) = (sameIdsAs.First, sameIdsAs.Second, sameIdsAs.Episode, sameIdsAs.SeriesId);
                Alice.Id = sameIdsAs.Alice.Id;
                Bob.Id = sameIdsAs.Bob.Id;
            }

            Fixture.Plugin.Configuration.TagCacheServerMode = true;
            Fixture.Plugin.Configuration.SpoilerBlurEnabled = false;
            Fixture.Plugin.Configuration.ShowUserReviews = false;
            AliceAccess = [First];
            var users = new Mock<IUserManager>();
            users.Setup(x => x.GetUserById(Alice.Id)).Returns(Alice);
            users.Setup(x => x.GetUserById(Bob.Id)).Returns(Bob);
            Library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
                q.IsPlayed == true ? (q.User == Alice ? [.. q.ItemIds.Where(AlicePlayed.Contains)] : [])
                : q.User == Alice ? AliceAccess : [Second]);
            Directory.CreateDirectory(Fixture.Core.ConfigRoot);
            File.WriteAllText(Path.Combine(Fixture.Core.ConfigRoot, "tag-cache.json"), JsonSerializer.Serialize(new
            {
                SchemaVersion = TagCacheService.CurrentCacheSchemaVersion, Version = 9, LastModified = 200,
                Items = new Dictionary<string, TagCacheEntry>
                {
                    [First.ToString("N")] = new() { Type = "Movie", Genres = ["First secret"], LastUpdated = 100 },
                    [Second.ToString("N")] = new() { Type = "Movie", Genres = ["Second secret"], LastUpdated = 200 },
                    [Episode.ToString("N")] = new() { Type = "Episode", SeriesId = SeriesId.ToString("N"), Genres = ["Episode secret"], LastUpdated = 150 }
                }.Concat(extraItems?.Invoke(this) ?? []).ToDictionary(),
                Tombstones = tombstones,
            }));
            Cache = new TagCacheService(Library.Object, Fixture.Core.Paths.Object, Mock.Of<ILocalizationManager>(), Fixture.Core.Logger, new MatroskaLanguageCache(Fixture.Core.Paths.Object, Fixture.Core.Logger), database: Database) { IdleClock = IdleClock };
            if (idle)
            {
                // The catch-up's queries: every snapshot item still exists, none was saved since.
                Library.Setup(x => x.GetItemIds(It.Is<InternalItemsQuery>(q => q.User == null && q.IsPlayed != true)))
                    .Returns((InternalItemsQuery q) => q.MinDateLastSaved != null ? [] : [First, Second, Episode, .. (extraItems?.Invoke(this) ?? []).Keys.Select(Guid.Parse)]);
                Cache.InitializeDemand(Fixture.Core.Manager);
                Assert.True(Cache.TryEnterIdleAtStartup());
            }
            else
            {
                Cache.LoadFromDisk();
            }

            var services = new ServiceCollection();
            services.AddLogging();
            services.AddControllers().AddJsonOptions(options =>
            {
                options.JsonSerializerOptions.PropertyNamingPolicy = null;
                options.JsonSerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull;
            });
            _provider = services.BuildServiceProvider();
            var resolver = new SpoilerUserResolver(Fixture.Core.Manager, Library.Object, Fixture.Core.Logger, null!);
            var userData = Mock.Of<IUserDataManager>();
            Controller = ApiAssetTests.Controller(Fixture.Core, users.Object, Cache, Library.Object, userData, Fixture.Core.Manager, resolver,
                SeriesProgressFake.Stripper(Library.Object, userData, resolver));
        }

        /// <summary>Puts a title with a TMDB number into the library's database.</summary>
        public Guid Store<T>(string tmdb) where T : BaseItem
        {
            using var db = Database.CreateDbContext();
            var id = Guid.NewGuid();
            db.BaseItems.Add(new BaseItemEntity { Id = id, Type = typeof(T).FullName! });
            db.BaseItemProviders.Add(new BaseItemProvider { Item = null!, ItemId = id, ProviderId = "Tmdb", ProviderValue = tmdb });
            db.SaveChanges();
            return id;
        }

        /// <summary>Alice guards the episode's series; genres are stripped from unwatched episodes.</summary>
        public void GuardSeries()
        {
            Fixture.Plugin.Configuration.SpoilerBlurEnabled = true;
            Fixture.Plugin.Configuration.SpoilerStripTags = true;
            var state = new UserSpoilerBlur();
            state.Series[SeriesId.ToString("N")] = new();
            Fixture.Core.Manager.SaveUserConfiguration(Alice.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        }

        public void SignIn(User caller, bool admin = false) => Controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext { RequestServices = _provider, User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(caller.Id, admin) }
        };

        public async Task<(int Status, string ETag, string Body)> Read(User caller, Guid? route = null, long? since = null, string? validator = null, bool admin = false, string? known = null, string? after = null, int? limit = null, bool lean = false, int? facets = null, bool projected = false, string? knownStrip = null)
        {
            SignIn(caller, admin);
            var http = Controller.HttpContext;
            http.Request.Method = "GET";
            http.Request.Headers.Accept = "application/json";
            if (validator != null) http.Request.Headers.IfNoneMatch = validator;
            using var stream = new MemoryStream();
            http.Response.Body = stream;
            var result = await ApiAssetTests.SiblingOf<JeMediaTagsController>(Controller).GetTagCache(route ?? caller.Id, since, known, after, limit, lean, facets, projected, knownStrip);
            await result.ExecuteResultAsync(new ActionContext(http, new RouteData(), new ActionDescriptor()));
            return (http.Response.StatusCode, http.Response.Headers.ETag.ToString(), System.Text.Encoding.UTF8.GetString(stream.ToArray()));
        }

        public void Dispose()
        {
            Cache.Dispose();
            _provider.Dispose();
            Fixture.Dispose();
        }
    }

    private static string FilterRevision(string body)
    {
        using var json = JsonDocument.Parse(body);
        return json.RootElement.GetProperty("filterRevision").GetString()!;
    }

    // A delta with nothing changed since the client's copy: no entries at all.
    private static void AssertEmptyDelta(string body)
    {
        using var json = JsonDocument.Parse(body);
        Assert.Equal(0, json.RootElement.GetProperty("count").GetInt32());
        Assert.Empty(json.RootElement.GetProperty("items").EnumerateObject());
    }

    /// <summary>The parts of a full load that describe the cache (not the capture time).</summary>
    private static (string Items, long Version, string FilterRevision, int Count) Cached(string body)
    {
        using var json = JsonDocument.Parse(body);
        var root = json.RootElement;
        return (root.GetProperty("items").GetRawText(), root.GetProperty("version").GetInt64(), root.GetProperty("filterRevision").GetString()!, root.GetProperty("count").GetInt32());
    }

    [Fact]
    public async Task TheFirstReadAfterIdleIsTheCompleteAnswerALiveCacheGives()
    {
        string live, liveBob;
        var always = new Endpoint();
        using (always)
        {
            live = (await always.Read(always.Alice)).Body;
            liveBob = (await always.Read(always.Bob)).Body;
        }

        using var endpoint = new Endpoint(idle: true, sameIdsAs: always);
        Assert.True(endpoint.Cache.IsIdle);
        Assert.Equal(0, endpoint.Cache.Count);
        var first = await endpoint.Read(endpoint.Alice);
        Assert.Equal(200, first.Status);
        Assert.False(endpoint.Cache.IsIdle);
        Assert.Contains("First secret", first.Body);
        Assert.Equal(Cached(live), Cached(first.Body));
        Assert.Equal(Cached(liveBob), Cached((await endpoint.Read(endpoint.Bob)).Body));
    }

    /// <summary>A weak handle on the published dictionary (not inlined, so no local keeps it alive).</summary>
    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    private static WeakReference Published(TagCacheService cache) =>
        new(typeof(TagCacheService).GetField("_cache", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.GetValue(cache));

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ReleasingTheCacheAfterAPagedLoadFreesItsEntries(bool idle)
    {
        // A browser's full load reads in pages, which keeps a sorted index of the published keys.
        // Going idle (or the switch going off) must not leave the released entries reachable through it.
        using var endpoint = new Endpoint(idle: idle);
        Assert.Equal(200, (await endpoint.Read(endpoint.Alice, limit: 100)).Status);
        Assert.Equal(3, endpoint.Cache.Count);
        var released = Published(endpoint.Cache);
        if (idle)
        {
            await endpoint.Cache.EnsureLiveForReadAsync(CancellationToken.None);
            endpoint.IdleClock.Advance(endpoint.Cache.IdleGrace);
            await (Task)typeof(TagCacheService).GetField("_transitionQueue", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.GetValue(endpoint.Cache)!;
            Assert.True(endpoint.Cache.IsIdle);
        }
        else
        {
            endpoint.Fixture.Plugin.Configuration.TagCacheServerMode = false;
            endpoint.Cache.OnServerModeDisabled();
        }

        Assert.Equal(0, endpoint.Cache.Count);
        GC.Collect();
        GC.WaitForPendingFinalizers();
        GC.Collect();
        Assert.False(released.IsAlive, "the released dictionary is still reachable");
    }

    [Fact]
    public async Task IdleIsNotOffTheRouteAnswersWhileIdleAndIs404OnlyWithTheSwitchOff()
    {
        using var endpoint = new Endpoint(idle: true);
        endpoint.Fixture.Plugin.Configuration.TagCacheServerMode = false;
        Assert.Equal(404, (await endpoint.Read(endpoint.Alice)).Status);
        Assert.True(endpoint.Cache.IsIdle, "a request refused by the switch wakes nothing");
        endpoint.Fixture.Plugin.Configuration.TagCacheServerMode = true;
        Assert.Equal(200, (await endpoint.Read(endpoint.Alice)).Status);
        // A caller refused access wakes nothing either.
        using var other = new Endpoint(idle: true);
        other.SignIn(other.Bob);
        Assert.IsType<ForbidResult>(await ApiAssetTests.SiblingOf<JeMediaTagsController>(other.Controller).GetTagCache(other.Alice.Id));
        Assert.True(other.Cache.IsIdle);
    }

    [Fact]
    public async Task ExecutedResponsesAndValidatorsRemainUserIsolatedAfterAccessChanges()
    {
        using var endpoint = new Endpoint();
        var (alice, bob, first, second) = (endpoint.Alice, endpoint.Bob, endpoint.First, endpoint.Second);

        var a = await endpoint.Read(alice);
        Assert.Equal(200, a.Status); Assert.NotEmpty(a.ETag);
        Assert.Contains("First secret", a.Body); Assert.DoesNotContain("Second secret", a.Body);
        using (var body = JsonDocument.Parse(a.Body))
        {
            Assert.Equal(1, body.RootElement.GetProperty("count").GetInt32());
            Assert.Equal("Movie", body.RootElement.GetProperty("items").GetProperty(first.ToString("N")).GetProperty("Type").GetString());
            Assert.False(body.RootElement.TryGetProperty("reviewRatings", out _));
        }
        var aAgain = await endpoint.Read(alice, validator: a.ETag);
        Assert.Equal(304, aAgain.Status); Assert.Empty(aAgain.Body);
        var b = await endpoint.Read(bob, validator: a.ETag);
        Assert.Equal(200, b.Status); Assert.NotEqual(a.ETag, b.ETag);
        Assert.Contains("Second secret", b.Body); Assert.DoesNotContain("First secret", b.Body);
        Assert.Equal(304, (await endpoint.Read(bob, validator: b.ETag)).Status);
        endpoint.AliceAccess = [second];
        endpoint.Cache.InvalidateUserAccess();
        var changed = await endpoint.Read(alice, validator: a.ETag);
        Assert.Equal(200, changed.Status);
        Assert.Contains("Second secret", changed.Body); Assert.DoesNotContain("First secret", changed.Body);
        Assert.NotEqual(a.ETag, changed.ETag);
    }

    [Theory]
    [InlineData("tag-cache")]
    [InlineData("tag-data")]
    [InlineData("item-stats")]
    [InlineData("file-size")]
    [InlineData("watch-progress")]
    public async Task NonAdminCannotReadAnotherUsersPerUserData(string route)
    {
        using var endpoint = new Endpoint();
        endpoint.SignIn(endpoint.Bob);
        var alice = endpoint.Alice.Id;
        var item = endpoint.First;
        IActionResult result = route switch
        {
            "tag-cache" => await ApiAssetTests.SiblingOf<JeMediaTagsController>(endpoint.Controller).GetTagCache(alice),
            "tag-data" => ApiAssetTests.SiblingOf<JeMediaTagsController>(endpoint.Controller).GetTagData(alice, [item.ToString()]).GetAwaiter().GetResult(),
            "item-stats" => ApiAssetTests.SiblingOf<JeDetailsProvidersController>(endpoint.Controller).GetItemStatsByItemId(alice, item),
            "file-size" => ApiAssetTests.SiblingOf<JeDetailsProvidersController>(endpoint.Controller).GetFileSizeByItemId(alice, item),
            _ => ApiAssetTests.SiblingOf<JeDetailsProvidersController>(endpoint.Controller).GetWatchProgressByItemId(alice, item),
        };
        Assert.IsType<ForbidResult>(result);
        if (route != "tag-cache") return;
        // Controls: an administrator may read Alice's cache, and Bob still reads his own.
        var admin = await endpoint.Read(endpoint.Bob, route: alice, admin: true);
        Assert.Equal(200, admin.Status); Assert.Contains("First secret", admin.Body); Assert.DoesNotContain("Second secret", admin.Body);
        Assert.Contains("Second secret", (await endpoint.Read(endpoint.Bob)).Body);
    }

    [Fact]
    public async Task DeltaRevalidationAfterAccessRevocationReturnsTheNewFilterRevision()
    {
        // A delta (?since=) holds only entries changed since the client's copy, so it
        // can't say an entry was revoked: only the filter revision tells the client to
        // replace its stored copy. Here both deltas are empty, so the revision is all
        // that differs, and the old validator must not get a 304.
        using var endpoint = new Endpoint();
        endpoint.AliceAccess = [endpoint.First, endpoint.Second];
        var full = await endpoint.Read(endpoint.Alice);
        Assert.Contains("Second secret", full.Body);
        var delta = await endpoint.Read(endpoint.Alice, since: 200);
        Assert.Equal(200, delta.Status);
        AssertEmptyDelta(delta.Body);
        Assert.Equal(304, (await endpoint.Read(endpoint.Alice, since: 200, validator: delta.ETag)).Status);
        endpoint.AliceAccess = [endpoint.First];
        endpoint.Cache.InvalidateUserAccess();
        var revoked = await endpoint.Read(endpoint.Alice, since: 200, validator: delta.ETag);
        Assert.Equal(200, revoked.Status);
        Assert.NotEqual(delta.ETag, revoked.ETag);
        Assert.NotEqual(FilterRevision(delta.Body), FilterRevision(revoked.Body));
        AssertEmptyDelta(revoked.Body);
    }

    [Fact]
    public async Task ADeltaAtAFullLoadsCursorIsEmptyWhenTheSavedCursorLagsItsEntries()
    {
        // A snapshot saved by a build whose stamps ran ahead of the clock: an entry stamped after the saved cursor.
        var late = Guid.NewGuid();
        using var endpoint = new Endpoint(_ => new() { [late.ToString("N")] = new() { Type = "Movie", Genres = ["Late"], LastUpdated = 250 } });
        endpoint.AliceAccess = [endpoint.First, late];
        var full = await endpoint.Read(endpoint.Alice);
        using var json = JsonDocument.Parse(full.Body);
        Assert.Equal(2, json.RootElement.GetProperty("count").GetInt32());
        var cursor = json.RootElement.GetProperty("timestamp").GetInt64();
        AssertEmptyDelta((await endpoint.Read(endpoint.Alice, since: cursor, known: FilterRevision(full.Body))).Body);
    }

    private static string[]? Visible(string body)
    {
        using var json = JsonDocument.Parse(body);
        return json.RootElement.TryGetProperty("visible", out var visible) ? visible.EnumerateArray().Select(v => v.GetString()!).ToArray() : null;
    }

    private static string FilterBase(string body)
    {
        using var json = JsonDocument.Parse(body);
        return json.RootElement.GetProperty("filterBase").GetString()!;
    }

    [Fact]
    public async Task AnAccessOnlyChangeSendsTheIdsTheUserCanStillSeeAndKeepsTheFilterBase()
    {
        // A delta can correct a copy whose only change is access: it lists every id the user can see (never
        // one they cannot), and the filter without access stays the same, so the client drops the rest
        // instead of downloading everything again.
        using var endpoint = new Endpoint();
        endpoint.AliceAccess = [endpoint.First, endpoint.Second];
        var full = await endpoint.Read(endpoint.Alice);
        Assert.Null(Visible(full.Body));
        var current = await endpoint.Read(endpoint.Alice, since: 200, known: FilterRevision(full.Body));
        Assert.Null(Visible(current.Body));
        endpoint.AliceAccess = [endpoint.First];
        endpoint.Cache.InvalidateUserAccess();
        var revoked = await endpoint.Read(endpoint.Alice, since: 200, known: FilterRevision(full.Body));
        Assert.NotEqual(FilterRevision(full.Body), FilterRevision(revoked.Body));
        Assert.Equal(FilterBase(full.Body), FilterBase(revoked.Body));
        Assert.Equal([endpoint.First.ToString("N")], Visible(revoked.Body)!);
        AssertEmptyDelta(revoked.Body);
        // Asked again under the new filter: nothing more to reconcile.
        Assert.Null(Visible((await endpoint.Read(endpoint.Alice, since: 200, known: FilterRevision(revoked.Body))).Body));
    }

    private static JsonElement? Item(string body, Guid id)
    {
        using var json = JsonDocument.Parse(body);
        return json.RootElement.GetProperty("items").TryGetProperty(id.ToString("N"), out var item) ? item.Clone() : null;
    }

    [Fact]
    public async Task ALoadedSnapshotServesTheSameBytesAsEntriesHoldingTheirOwnStrings()
    {
        // A snapshot's repeated strings are shared as it loads (TagCacheStringCanonicalizer). Replacing every entry
        // with a copy read from the same JSON, so each holds its own strings again, serves the same items and ETag.
        Guid series = Guid.NewGuid(), season = Guid.NewGuid(), first = Guid.NewGuid(), second = Guid.NewGuid();
        var show = TagCacheStringSharingTests.Show(series, season, first, second);
        using var endpoint = new Endpoint(_ => show);
        endpoint.AliceAccess = [endpoint.First, series, season, first, second];
        var loaded = await endpoint.Read(endpoint.Alice);
        foreach (var id in new[] { series, season, first, second })
        {
            endpoint.Cache.PutEntry(id, JsonSerializer.Deserialize<TagCacheEntry>(JsonSerializer.Serialize(show[id.ToString("N")]))!);
        }

        var own = await endpoint.Read(endpoint.Alice);
        static Dictionary<string, string> Items(string body)
        {
            using var json = JsonDocument.Parse(body);
            return json.RootElement.GetProperty("items").EnumerateObject().ToDictionary(item => item.Name, item => item.Value.GetRawText());
        }
        var expected = Items(own.Body);
        Assert.Equal(5, expected.Count);
        Assert.Equal(expected, Items(loaded.Body));
        Assert.Contains("\"Codec\":\"hevc\"", loaded.Body, StringComparison.Ordinal);
        Assert.Equal(own.ETag, loaded.ETag);
    }

    [Fact]
    public async Task AnAccessOnlyDeltaResendsTheVisibleEntriesWhoseFactsDependOnAccess()
    {
        // The series' latest-episode date and the season's quality summary come from an episode Alice can
        // lose while still seeing the series and the season. Their LastUpdated never moves, so a reconciling
        // delta must carry them freshly projected; an unrelated entry does not ride along. (Collection-made
        // facts follow the same rule: OnlyEntriesProjectedThroughAccessRideAlongAReconcile.)
        var seriesKey = Guid.NewGuid();
        var seasonKey = Guid.NewGuid();
        using var endpoint = new Endpoint(e => new()
        {
            [seriesKey.ToString("N")] = new() { Type = "Series", DateCreated = 100, LatestEpisodeAdded = 5000, LatestEpisodeId = e.Episode.ToString("N"), LastUpdated = 120 },
            [seasonKey.ToString("N")] = new() { Type = "Season", SeriesId = e.SeriesId.ToString("N"), AudioLanguages = ["ja"], QualityEpisodeIds = [e.Episode.ToString("N")], LastUpdated = 130 }
        });
        endpoint.AliceAccess = [endpoint.First, seriesKey, endpoint.Episode, seasonKey];
        var full = await endpoint.Read(endpoint.Alice);
        Assert.Equal(5000, Item(full.Body, seriesKey)!.Value.GetProperty("LatestEpisodeAdded").GetInt64());
        Assert.Equal("ja", Item(full.Body, seasonKey)!.Value.GetProperty("AudioLanguages")[0].GetString());

        // Alice loses the episode; the series and the season stay visible.
        endpoint.AliceAccess = [endpoint.First, seriesKey, seasonKey];
        endpoint.Cache.InvalidateUserAccess();
        var revoked = await endpoint.Read(endpoint.Alice, since: 200, known: FilterRevision(full.Body));
        Assert.Equal(FilterBase(full.Body), FilterBase(revoked.Body));
        Assert.Equal(new[] { endpoint.First, seriesKey, seasonKey }.Select(id => id.ToString("N")).Order(StringComparer.Ordinal), Visible(revoked.Body)!);
        var series = Item(revoked.Body, seriesKey);
        Assert.NotNull(series);
        Assert.False(series!.Value.TryGetProperty("LatestEpisodeAdded", out _));
        var season = Item(revoked.Body, seasonKey);
        Assert.NotNull(season);
        Assert.False(season!.Value.TryGetProperty("AudioLanguages", out var languages) && languages.GetArrayLength() > 0);
        Assert.Null(Item(revoked.Body, endpoint.First));
        Assert.DoesNotContain(endpoint.Episode.ToString("N"), revoked.Body);

        // Under the new filter nothing rides along. Granting the episode back: the delta names it in `visible`
        // without carrying it (nothing about it changed), so a copy made while it was hidden lacks a visible id.
        // Asked again with `projected`, the delta carries every visible entry whose facts depend on access, with
        // both facts again, as every reconcile did before; this episode has no status facts, so it is not one of
        // them, and the copy is replaced by a full load, which has both facts too.
        AssertEmptyDelta((await endpoint.Read(endpoint.Alice, since: 200, known: FilterRevision(revoked.Body))).Body);
        endpoint.AliceAccess = [endpoint.First, seriesKey, endpoint.Episode, seasonKey];
        endpoint.Cache.InvalidateUserAccess();
        var granted = await endpoint.Read(endpoint.Alice, since: 200, known: FilterRevision(revoked.Body));
        Assert.Equal(FilterRevision(full.Body), FilterRevision(granted.Body));
        Assert.Contains(endpoint.Episode.ToString("N"), Visible(granted.Body)!);
        Assert.Null(Item(granted.Body, endpoint.Episode));
        var projected = await endpoint.Read(endpoint.Alice, since: 200, known: FilterRevision(revoked.Body), projected: true);
        Assert.Equal(FilterRevision(full.Body), FilterRevision(projected.Body));
        Assert.Equal(5000, Item(projected.Body, seriesKey)!.Value.GetProperty("LatestEpisodeAdded").GetInt64());
        Assert.Equal("ja", Item(projected.Body, seasonKey)!.Value.GetProperty("AudioLanguages")[0].GetString());
        Assert.Null(Item(projected.Body, endpoint.Episode));
        Assert.Null(Item(projected.Body, endpoint.First));
        var reloaded = await endpoint.Read(endpoint.Alice);
        Assert.Equal(5000, Item(reloaded.Body, seriesKey)!.Value.GetProperty("LatestEpisodeAdded").GetInt64());
        Assert.Equal("ja", Item(reloaded.Body, seasonKey)!.Value.GetProperty("AudioLanguages")[0].GetString());
    }

    /// <summary>
    /// A web client's copy of Alice's tag cache, kept as tags/tag-pipeline.js keeps it: a full load, then deltas
    /// sent with the copy's filter revision as <c>known</c>. A delta whose filter changed only in access is applied
    /// as <c>reconcileAccess</c> applies it (same filter base, and the copy plus the delta's items hold every
    /// <c>visible</c> id). A copy that still lacks a visible id asks once more with <c>projected</c> and applies that
    /// delta the same way (fetchDeltaCore); any other filter or version change, or a copy still short of a visible
    /// id, is replaced with a full load.
    /// </summary>
    private sealed class ClientCopy
    {
        public Dictionary<string, string> Items = new(StringComparer.Ordinal);
        public long Version, Cursor;
        public string Revision = "", Base = "";
        public int Reconciled, Replaced;

        /// <summary>The last refresh's second (<c>projected</c>) delta body, or null when it asked once.</summary>
        public string? Retry;

        public static async Task<ClientCopy> Load(Endpoint endpoint)
        {
            var copy = new ClientCopy();
            await copy.Replace(endpoint);
            return copy;
        }

        public async Task Replace(Endpoint endpoint)
        {
            var full = await endpoint.Read(endpoint.Alice);
            Assert.Equal(200, full.Status);
            using var json = JsonDocument.Parse(full.Body);
            var root = json.RootElement;
            Items = Entries(root);
            Version = root.GetProperty("version").GetInt64();
            Cursor = root.GetProperty("timestamp").GetInt64();
            Revision = root.GetProperty("filterRevision").GetString()!;
            Base = root.GetProperty("filterBase").GetString()!;
        }

        /// <summary>One delta (and the <c>projected</c> one when the first leaves the copy short), applied; returns the first body.</summary>
        public async Task<string> Refresh(Endpoint endpoint)
        {
            Retry = null;
            var first = await Delta.Read(endpoint, Cursor, Revision, projected: false);
            var delta = first;
            if (delta.Version == Version && delta.Timestamp >= Cursor && delta.Revision != Revision)
            {
                if (TryReconcile(delta))
                {
                    Reconciled++;
                    return first.Body;
                }

                if (delta.Visible != null && Base.Length > 0 && delta.Base == Base)
                {
                    delta = await Delta.Read(endpoint, Cursor, Revision, projected: true);
                    Retry = delta.Body;
                    if (delta.Version == Version && delta.Timestamp >= Cursor && delta.Revision != Revision && TryReconcile(delta))
                    {
                        Reconciled++;
                        return first.Body;
                    }
                }
            }

            if (delta.Version != Version || delta.Revision != Revision || delta.Timestamp < Cursor)
            {
                Replaced++;
                await Replace(endpoint);
                return first.Body;
            }

            if (delta.Items.Count == 0 && delta.Removed.Length == 0) return first.Body;
            foreach (var (id, entry) in delta.Items) Items[id] = entry;
            foreach (var id in delta.Removed) Items.Remove(id);
            Cursor = delta.Timestamp;
            return first.Body;
        }

        private bool TryReconcile(Delta delta)
        {
            if (delta.Visible is not { } visible || Base.Length == 0 || delta.Base != Base || delta.Revision.Length == 0) return false;
            if (visible.Any(id => !Items.ContainsKey(id) && !delta.Items.ContainsKey(id))) return false;
            foreach (var id in Items.Keys.Where(id => !visible.Contains(id)).ToList()) Items.Remove(id);
            foreach (var (id, entry) in delta.Items) Items[id] = entry;
            foreach (var id in delta.Removed) Items.Remove(id);
            Cursor = delta.Timestamp;
            Revision = delta.Revision;
            return true;
        }

        /// <summary>One delta response, parsed.</summary>
        private sealed record Delta(string Body, Dictionary<string, string> Items, string[] Removed, long Version, long Timestamp, string Revision, string? Base, HashSet<string>? Visible)
        {
            public static async Task<Delta> Read(Endpoint endpoint, long since, string known, bool projected)
            {
                var response = await endpoint.Read(endpoint.Alice, since: since, known: known, projected: projected);
                Assert.Equal(200, response.Status);
                using var json = JsonDocument.Parse(response.Body);
                var root = json.RootElement;
                var items = Entries(root);
                var removed = root.TryGetProperty("removed", out var gone) ? gone.EnumerateArray().Select(v => v.GetString()!).Where(id => !items.ContainsKey(id)).ToArray() : [];
                var visible = root.TryGetProperty("visible", out var visibleIds) ? visibleIds.EnumerateArray().Select(v => v.GetString()!).ToHashSet(StringComparer.Ordinal) : null;
                return new Delta(response.Body, items, removed, root.GetProperty("version").GetInt64(), root.GetProperty("timestamp").GetInt64(),
                    root.GetProperty("filterRevision").GetString()!, root.TryGetProperty("filterBase", out var filterBase) ? filterBase.GetString() : null, visible);
            }
        }

        private static Dictionary<string, string> Entries(JsonElement root) =>
            root.GetProperty("items").EnumerateObject().ToDictionary(p => p.Name, p => p.Value.GetRawText(), StringComparer.Ordinal);
    }

    /// <summary>The copy holds exactly what a full load gives Alice now, entry for entry.</summary>
    private static async Task AssertSameAsAFullLoad(Endpoint endpoint, ClientCopy copy, string because)
    {
        var fresh = await ClientCopy.Load(endpoint);
        Assert.True(fresh.Items.Keys.Order(StringComparer.Ordinal).SequenceEqual(copy.Items.Keys.Order(StringComparer.Ordinal)), $"{because}: keys differ");
        foreach (var (id, entry) in fresh.Items) Assert.True(entry == copy.Items[id], $"{because}: {id} differs\n copy: {copy.Items[id]}\n full: {entry}");
        Assert.Equal(fresh.Revision, copy.Revision);
    }

    /// <summary>One season: its episodes share one StatusEpisodeIds list, and the season and series draw quality, languages and the latest episode from them.</summary>
    private static Dictionary<string, TagCacheEntry> Show(Guid series, Guid season, Guid[] episodes, long stamp = 120)
    {
        var ids = episodes.Select(id => id.ToString("N")).Order(StringComparer.Ordinal).ToArray();
        var entries = episodes.Select((id, i) => (id, i)).ToDictionary(e => e.id.ToString("N"), e => new TagCacheEntry
        {
            Type = "Episode", SeriesId = series.ToString("N"), SeasonNumber = 1, EpisodeNumber = e.i + 1, AudioLanguages = [e.i % 2 == 0 ? "en" : "fr"],
            EpisodeIndex = new TagEpisodeIndex { Season = 1, Episode = e.i + 1, IsLast = e.i == episodes.Length - 1 }, StatusEpisodeIds = ids, LastUpdated = stamp,
        });
        entries[season.ToString("N")] = new() { Type = "Season", SeriesId = series.ToString("N"), AudioLanguages = ["ja"], QualityEpisodeIds = ids, LatestEpisodeAdded = 5000, LatestEpisodeId = ids[^1], LatestEpisodeAired = 4000, StatusEpisodeIds = ids, LastUpdated = stamp };
        entries[series.ToString("N")] = new() { Type = "Series", AudioLanguages = ["ja"], QualityEpisodeIds = ids, LatestEpisodeAdded = 5000, LatestEpisodeId = ids[^1], LatestEpisodeAired = 4000, StatusEpisodeIds = ids, LastUpdated = stamp };
        return entries;
    }

    [Fact]
    public async Task AGrantedEpisodeIsReconciledFromASecondDeltaAndAGrantedMovieIsLoadedInFull()
    {
        // Alice's copy was made while she could not see the second episode, which is cached and unchanged since.
        // Granting it moves her revision, but the delta carries nothing (no entry changed, and none draws facts
        // from an item she cannot see or that has no entry now), so her copy lacks a visible id. Asked again with
        // `projected`, the delta carries every visible entry whose facts depend on access, as every reconcile did
        // before: the episode, its sibling, its season and series. Her copy is reconciled in place, with no full
        // load (which, on a page, would clear the tags on screen until it finished). A granted movie draws no
        // facts through access, so neither delta carries it, and the copy is replaced by a full load, as before.
        var seasonId = Guid.NewGuid();
        var (first, second) = (Guid.NewGuid(), Guid.NewGuid());
        using var endpoint = new Endpoint(e => Show(e.SeriesId, seasonId, [first, second]));
        endpoint.AliceAccess = [endpoint.First, endpoint.SeriesId, seasonId, first];
        var copy = await ClientCopy.Load(endpoint);
        Assert.DoesNotContain("LatestEpisodeAired", copy.Items[seasonId.ToString("N")]);

        endpoint.AliceAccess = [endpoint.First, endpoint.SeriesId, seasonId, first, second];
        endpoint.Cache.InvalidateUserAccess();
        var body = await copy.Refresh(endpoint);
        AssertEmptyDelta(body);
        Assert.Contains(second.ToString("N"), Visible(body)!);
        Assert.NotNull(copy.Retry);
        foreach (var id in new[] { second, first, seasonId, endpoint.SeriesId }) Assert.NotNull(Item(copy.Retry!, id));
        Assert.Null(Item(copy.Retry!, endpoint.First));
        Assert.Equal((1, 0), (copy.Reconciled, copy.Replaced));
        await AssertSameAsAFullLoad(endpoint, copy, "after granting an existing episode");

        endpoint.AliceAccess = [endpoint.First, endpoint.Second, endpoint.SeriesId, seasonId, first, second];
        endpoint.Cache.InvalidateUserAccess();
        await copy.Refresh(endpoint);
        Assert.NotNull(copy.Retry);
        Assert.Null(Item(copy.Retry!, endpoint.Second));
        Assert.Equal((1, 1), (copy.Reconciled, copy.Replaced));
        await AssertSameAsAFullLoad(endpoint, copy, "after granting an existing movie");
    }

    [Fact]
    public async Task AnItemTheUserCannotSeeLeavingReconcilesWithoutResendingTheirShows()
    {
        // Alice sees a whole show; Bob's movie, which she cannot see, is deleted. Her filter revision changes (the
        // entries her access excludes changed), so her client reconciles: nothing she sees changed or draws facts
        // from anything hidden, so the delta carries no entries, only `visible` and the removed id.
        var seasonId = Guid.NewGuid();
        var episodes = new[] { Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid() };
        using var endpoint = new Endpoint(e => Show(e.SeriesId, seasonId, episodes));
        endpoint.AliceAccess = [endpoint.First, endpoint.SeriesId, seasonId, endpoint.Episode, .. episodes];
        var copy = await ClientCopy.Load(endpoint);
        Assert.Equal(7, copy.Items.Count);

        Assert.True(endpoint.Cache.RemoveEntry(endpoint.Second));
        var body = await copy.Refresh(endpoint);

        Assert.Equal(1, copy.Reconciled);
        Assert.Equal(0, copy.Replaced);
        AssertEmptyDelta(body);
        Assert.Equal(copy.Items.Keys.Order(StringComparer.Ordinal), Visible(body)!);
        await AssertSameAsAFullLoad(endpoint, copy, "after an invisible removal");
    }

    [Fact]
    public async Task AReconcileResendsTheEntriesDrawingFactsFromOneItCarries()
    {
        // Alice could not see the second episode when her copy was made, so the season, the series and the first
        // episode hold facts without it. Access now admits it, and it also changed after her cursor, so the delta
        // carries it: her copy then holds every visible id and is reconciled, so everything drawing facts from it
        // must ride along too, or the copy keeps facts computed without it.
        var seasonId = Guid.NewGuid();
        var (first, second) = (Guid.NewGuid(), Guid.NewGuid());
        using var endpoint = new Endpoint(e =>
        {
            var show = Show(e.SeriesId, seasonId, [first, second]);
            show[second.ToString("N")].LastUpdated = 180;
            return show;
        });
        endpoint.AliceAccess = [endpoint.First, endpoint.SeriesId, seasonId, first];
        var copy = await ClientCopy.Load(endpoint);
        Assert.DoesNotContain(second.ToString("N"), copy.Items.Keys);
        Assert.DoesNotContain("LatestEpisodeAired", copy.Items[seasonId.ToString("N")]);

        endpoint.AliceAccess = [endpoint.First, endpoint.SeriesId, seasonId, first, second];
        endpoint.Cache.InvalidateUserAccess();
        copy.Cursor = 150;
        var body = await copy.Refresh(endpoint);

        Assert.Equal(1, copy.Reconciled);
        foreach (var id in new[] { second, seasonId, endpoint.SeriesId, first }) Assert.NotNull(Item(body, id));
        Assert.Equal(4000, Item(body, seasonId)!.Value.GetProperty("LatestEpisodeAired").GetInt64());
        // The movie draws facts from nothing: it stays at the cursor.
        Assert.Null(Item(body, endpoint.First));
        await AssertSameAsAFullLoad(endpoint, copy, "after a carried grant");
    }

    [Fact]
    public async Task AReconcileResendsTheEntriesDrawingFactsFromAnIdWithoutAnEntry()
    {
        // The season counts an episode that has no cache entry, so access to it is in no filter revision. Alice
        // gains it while an unrelated change moves her revision: the season's projection changed (its facts no
        // longer leave that episode out), so the reconcile must carry it.
        var seasonId = Guid.NewGuid();
        var episode = Guid.NewGuid();
        var unindexed = Guid.NewGuid().ToString("N");
        using var endpoint = new Endpoint(e =>
        {
            var show = Show(e.SeriesId, seasonId, [episode]);
            show[seasonId.ToString("N")].QualityEpisodeIds = [episode.ToString("N"), unindexed];
            return show;
        });
        endpoint.AliceAccess = [endpoint.First, endpoint.SeriesId, seasonId, episode];
        var copy = await ClientCopy.Load(endpoint);
        Assert.DoesNotContain("\"ja\"", copy.Items[seasonId.ToString("N")]);

        endpoint.AliceAccess = [endpoint.First, endpoint.SeriesId, seasonId, episode, Guid.ParseExact(unindexed, "N")];
        endpoint.Cache.InvalidateUserAccess();
        Assert.True(endpoint.Cache.RemoveEntry(endpoint.Second));
        var body = await copy.Refresh(endpoint);

        Assert.Equal(1, copy.Reconciled);
        Assert.Equal("ja", Item(body, seasonId)!.Value.GetProperty("AudioLanguages")[0].GetString());
        Assert.Null(Item(body, endpoint.SeriesId));
        await AssertSameAsAFullLoad(endpoint, copy, "after access to an id without an entry");
    }

    [Fact]
    public async Task AReconcileUnderAnAccessSetFromBeforeAFlushIsRepairedByTheNextDelta()
    {
        // An import adds a third episode Alice may see to her show. A request that lands after the flush stored the
        // entries but before it dropped the access sets reads her cached set, which predates the episode: the new
        // entry counts as excluded, her revision moves, and she reconciles a copy whose season, series and siblings
        // leave that episode out. The flush stamped them after the cursor that request returns (it moves the
        // timestamp only after dropping the access sets, as the daily reconcile and the due-status refresh do), so
        // the next delta, under a fresh set, carries them again with the episode, and the copy ends as a full load
        // gives it without one. (In the other order the copy would still end right, through a full load.)
        var seasonId = Guid.NewGuid();
        var (first, second, third) = (Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid());
        using var endpoint = new Endpoint(e => Show(e.SeriesId, seasonId, [first, second]));
        endpoint.AliceAccess = [endpoint.First, endpoint.SeriesId, seasonId, first, second];
        var copy = await ClientCopy.Load(endpoint);

        // The flush stores the episode and rebuilds its season, its series and its siblings (one new sibling list).
        foreach (var (key, entry) in Show(endpoint.SeriesId, seasonId, [first, second, third]))
        {
            entry.LastUpdated = endpoint.Cache.NextStamp();
            endpoint.Cache.PutEntry(Guid.ParseExact(key, "N"), entry);
        }

        endpoint.AliceAccess = [endpoint.First, endpoint.SeriesId, seasonId, first, second, third];
        var stale = await copy.Refresh(endpoint);
        Assert.Equal(1, copy.Reconciled);
        Assert.DoesNotContain(third.ToString("N"), Visible(stale)!);
        Assert.DoesNotContain(third.ToString("N"), copy.Items.Keys);
        Assert.DoesNotContain("LatestEpisodeAired", copy.Items[seasonId.ToString("N")]);
        Assert.Equal(200, copy.Cursor);

        // The flush drops the access sets, then moves the timestamp.
        endpoint.Cache.InvalidateUserAccess();
        endpoint.Cache.TouchLastModified();
        var body = await copy.Refresh(endpoint);
        Assert.Equal(2, copy.Reconciled);
        Assert.Equal(0, copy.Replaced);
        foreach (var id in new[] { third, first, second, seasonId, endpoint.SeriesId }) Assert.NotNull(Item(body, id));
        Assert.Equal(4000, Item(body, seasonId)!.Value.GetProperty("LatestEpisodeAired").GetInt64());
        await AssertSameAsAFullLoad(endpoint, copy, "after a reconcile under an access set from before the flush");
    }

    [Fact]
    public async Task AGrantedIdWithoutAnEntryBringsTheEntriesCountingItAlongWithItsFirstEntry()
    {
        // The season counts an episode that has no cache entry and that Alice cannot see, so her copy of the season
        // leaves it out (languages from the episode she sees, no latest episode). She gains it while it still has no
        // entry, which moves no revision, so plain deltas run. It then gets an entry. A rebuild of the season with the
        // same content would keep its stamp, so the flush restamps the entries counting it
        // (RestampEntriesCountingNewEntries): the plain delta that carries the episode carries the season too, and a
        // later reconcile has nothing left to repair. (Without the restamp the season stayed as projected before
        // until it changed, since the reconcile finds every source of it visible and cached.)
        var seasonId = Guid.NewGuid();
        var (episode, late) = (Guid.NewGuid(), Guid.NewGuid());
        using var endpoint = new Endpoint(e =>
        {
            var show = Show(e.SeriesId, seasonId, [episode]);
            var season = show[seasonId.ToString("N")];
            season.QualityEpisodeIds = [episode.ToString("N"), late.ToString("N")];
            season.LatestEpisodeId = late.ToString("N");
            return show;
        });
        endpoint.AliceAccess = [endpoint.First, endpoint.SeriesId, seasonId, episode];
        var copy = await ClientCopy.Load(endpoint);
        var projectedBefore = copy.Items[seasonId.ToString("N")];
        Assert.DoesNotContain("\"ja\"", projectedBefore);
        Assert.DoesNotContain("LatestEpisodeAdded", projectedBefore);

        endpoint.AliceAccess = [endpoint.First, endpoint.SeriesId, seasonId, episode, late];
        endpoint.Cache.InvalidateUserAccess();
        AssertEmptyDelta(await copy.Refresh(endpoint));

        // The flush stores the episode, restamps what counts it, drops the access sets and moves the timestamp.
        endpoint.Cache.PutEntry(late, new TagCacheEntry { Type = "Episode", SeriesId = endpoint.SeriesId.ToString("N"), AudioLanguages = ["de"], LastUpdated = endpoint.Cache.NextStamp() });
        Assert.True(endpoint.Cache.RestampEntriesCountingNewEntries());
        endpoint.Cache.InvalidateUserAccess();
        endpoint.Cache.TouchLastModified();
        var plain = await copy.Refresh(endpoint);
        Assert.Null(Visible(plain));
        Assert.NotNull(Item(plain, late));
        Assert.Contains("\"ja\"", Item(plain, seasonId)!.Value.GetRawText());
        Assert.Contains("LatestEpisodeAdded", Item(plain, seasonId)!.Value.GetRawText());
        // The series does not count the episode: it keeps its stamp.
        Assert.Null(Item(plain, endpoint.SeriesId));
        await AssertSameAsAFullLoad(endpoint, copy, "after the episode's first entry");
        Assert.False(endpoint.Cache.RestampEntriesCountingNewEntries());

        // Something she cannot see is deleted: her revision moves and she reconciles with nothing to repair.
        Assert.True(endpoint.Cache.RemoveEntry(endpoint.Second));
        var reconcile = await copy.Refresh(endpoint);
        Assert.Equal(1, copy.Reconciled);
        Assert.Equal(0, copy.Replaced);
        Assert.Null(Item(reconcile, seasonId));
        await AssertSameAsAFullLoad(endpoint, copy, "after a reconcile");
    }

    /// <summary>Items whose media sources answer without a probe.</summary>
    private static class Streamed
    {
        /// <summary>An episode with one 1080p video stream. Named <c>Episode</c>: Jellyfin reads an item's kind from its type name.</summary>
        public sealed class Episode : MediaBrowser.Controller.Entities.TV.Episode
        {
            public override List<MediaBrowser.Model.Dto.MediaSourceInfo> GetMediaSources(bool enablePathSubstitution) =>
                [new() { MediaStreams = [new() { Type = MediaBrowser.Model.Entities.MediaStreamType.Video, Height = 1080 }] }];
        }
    }

    [Theory]
    [InlineData("flush")]
    [InlineData("reconcile")]
    public void ThePassThatStoresAnEpisodesFirstEntryRestampsTheEntriesAlreadyCountingIt(string pass)
    {
        // The season, the series and the sibling count the second episode, which has no entry (its own build failed
        // after the season's). When the change flush (or the daily reconcile) stores its entry, their rebuilds have
        // the same content and keep their stamps, so the pass restamps them: the next delta, of whatever kind,
        // carries them with the episode.
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var series = new Series { Id = Guid.NewGuid() };
        var season = new Season { Id = Guid.NewGuid(), SeriesId = series.Id, ParentId = series.Id, IndexNumber = 1 };
        Streamed.Episode Make(int number) => new() { Id = Guid.NewGuid(), SeriesId = series.Id, SeasonId = season.Id,
            ParentId = season.Id, ParentIndexNumber = 1, IndexNumber = number, DateCreated = DateTime.UtcNow.AddDays(-1) };
        var (first, second) = (Make(1), Make(2));
        BaseItem[] all = [series, season, first, second];
        IEnumerable<BaseItem> Select(InternalItemsQuery q)
        {
            IEnumerable<BaseItem> selected = all;
            if (q.ItemIds?.Length > 0) selected = selected.Where(i => q.ItemIds.Contains(i.Id));
            else if (q.IncludeItemTypes?.Length > 0) selected = selected.Where(i => q.IncludeItemTypes.Contains(i.GetBaseItemKind()));
            if (q.ParentId != Guid.Empty) selected = selected.OfType<Streamed.Episode>().Where(e => q.ParentId == series.Id || q.ParentId == e.SeasonId);
            return selected.Skip(q.StartIndex ?? 0).Take(q.Limit ?? int.MaxValue);
        }

        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).Select(i => i.Id).ToArray());
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).ToArray());
        library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) => all.SingleOrDefault(i => i.Id == id));
        library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => all.SingleOrDefault(i => i.Id == id));
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        cache.BuildFullCache(null, CancellationToken.None);
        var viewer = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        Assert.True(cache.TryGetEntry(season.Id, out var built));
        Assert.Contains(second.Id.ToString("N"), built.QualityEpisodeIds!);
        Assert.True(cache.RemoveEntry(second.Id));
        cache.TouchLastModified();
        cache.GetCacheForUser(viewer, out _, out var cursor, out _);

        if (pass == "flush")
        {
            // As the library monitor queues an episode change: the episode, its series and its season.
            cache.EnqueueUpdate(second.Id);
            cache.EnqueueUpdate(series.Id);
            cache.EnqueueUpdate(season.Id);
            typeof(TagCacheService).GetMethod("FlushPending", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.Invoke(cache, null);
        }
        else
        {
            // The library mock reports every item as saved since the last reconcile, so all four are rebuilt.
            cache.ReconcileCache(null, CancellationToken.None);
        }

        var delta = cache.GetCacheForUser(viewer, out _, out var after, out _, cursor);
        Assert.True(after > cursor);
        Assert.Equal(new[] { series.Id, season.Id, first.Id, second.Id }.Select(id => id.ToString("N")).Order(StringComparer.Ordinal), delta.Keys.Order(StringComparer.Ordinal));
        // Restamped, not rebuilt with new content.
        Assert.True(cache.TryGetEntry(season.Id, out var restamped));
        Assert.True(TagCacheEntry.ContentEquals(built, restamped));
        Assert.True(restamped.LastUpdated > cursor);
    }

    [Fact]
    public async Task AnAccessChangeWhileAReconcileIsAnsweredLeavesNoCopyALaterReconcileCannotRepair()
    {
        // A reconcile's entries and its `visible` list describe one access set. Alice loses the second episode and
        // gets it back while her next delta is being answered, after its entries were chosen and stripped (the strip
        // reads her played items while Spoiler Guard is on). A `visible` list read under the newer set would name the
        // episode that delta was chosen without: her client would keep its old copy of it and accept a season and a
        // sibling projected without it, and the next reconcile, which finds them settled, would leave them so.
        var seriesId = Guid.NewGuid();
        var seasonId = Guid.NewGuid();
        var (first, second) = (Guid.NewGuid(), Guid.NewGuid());
        using var endpoint = new Endpoint(_ => Show(seriesId, seasonId, [first, second]));
        // Spoiler Guard on for the endpoint's own series (not this show), so every response is stripped.
        endpoint.GuardSeries();
        Guid[] all = [endpoint.First, endpoint.Episode, seriesId, seasonId, first, second];
        endpoint.AliceAccess = all;
        var copy = await ClientCopy.Load(endpoint);
        Assert.Contains("LatestEpisodeAired", copy.Items[seasonId.ToString("N")]);

        endpoint.AliceAccess = [.. all.Where(id => id != second)];
        endpoint.Cache.InvalidateUserAccess();
        // Her played items are read once for the plain walk's strip, then once for the reconcile's: access comes back
        // right after that second read.
        var playedReads = 0;
        endpoint.Library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
        {
            if (q.IsPlayed != true) return q.User == endpoint.Alice ? endpoint.AliceAccess : [endpoint.Second];
            if (q.User == endpoint.Alice && ++playedReads == 2)
            {
                endpoint.AliceAccess = all;
                endpoint.Cache.InvalidateUserAccess();
            }

            return q.User == endpoint.Alice ? [.. q.ItemIds.Where(endpoint.AlicePlayed.Contains)] : [];
        });
        var body = await copy.Refresh(endpoint);
        Assert.Equal(2, playedReads);
        Assert.DoesNotContain(second.ToString("N"), Visible(body)!);
        Assert.DoesNotContain("LatestEpisodeAired", Item(body, seasonId)!.Value.GetRawText());
        Assert.DoesNotContain(second.ToString("N"), copy.Items.Keys);

        await copy.Refresh(endpoint);
        await AssertSameAsAFullLoad(endpoint, copy, "after access came back while a reconcile was answered");
    }

    [Fact]
    public async Task ARevokedIdWithoutAnEntryIsLeftOutOfItsSeasonByTheNextReconcile()
    {
        // The other direction is still repaired: the season counts an episode with no cache entry that Alice can
        // see, so her copy holds the season's facts including it. She loses it while it has no entry; that moves no
        // revision (plain deltas cannot correct it, before and after this change alike), but the next reconcile
        // finds a source she cannot see and re-sends the season without it.
        var seasonId = Guid.NewGuid();
        var (episode, uncached) = (Guid.NewGuid(), Guid.NewGuid());
        using var endpoint = new Endpoint(e =>
        {
            var show = Show(e.SeriesId, seasonId, [episode]);
            var season = show[seasonId.ToString("N")];
            season.QualityEpisodeIds = [episode.ToString("N"), uncached.ToString("N")];
            season.LatestEpisodeId = uncached.ToString("N");
            return show;
        });
        endpoint.AliceAccess = [endpoint.First, endpoint.SeriesId, seasonId, episode, uncached];
        var copy = await ClientCopy.Load(endpoint);
        Assert.Contains("\"ja\"", copy.Items[seasonId.ToString("N")]);
        Assert.Contains("LatestEpisodeAdded", copy.Items[seasonId.ToString("N")]);

        endpoint.AliceAccess = [endpoint.First, endpoint.SeriesId, seasonId, episode];
        endpoint.Cache.InvalidateUserAccess();
        AssertEmptyDelta(await copy.Refresh(endpoint));

        Assert.True(endpoint.Cache.RemoveEntry(endpoint.Second));
        var reconcile = await copy.Refresh(endpoint);
        Assert.Equal(1, copy.Reconciled);
        var season = Item(reconcile, seasonId);
        Assert.NotNull(season);
        Assert.False(season!.Value.TryGetProperty("LatestEpisodeAdded", out _));
        Assert.DoesNotContain("\"ja\"", season.Value.GetRawText());
        await AssertSameAsAFullLoad(endpoint, copy, "after losing an id without an entry");
    }

    /// <summary>
    /// Randomised equivalence over the real route: a library of shows (shared season lists, ids without entries),
    /// collections, movies and a Leaving collection fact, and a client copy kept through a series of access changes,
    /// deletions, imports and lagging cursors. After every delta the copy equals a full load, a reconcile always
    /// carries the entries with a collection-made fact, and it never carries an entry the previous rule (everything
    /// changed since the cursor, guarded, or projected through access) would not have carried; the second delta a
    /// copy short of a visible id asks for (<c>projected</c>) carries exactly what that rule carries. Without Spoiler
    /// Guard the run's first reconciling deltas carry fewer entries in all than that rule would have.
    /// </summary>
    [Theory]
    [InlineData(1, false)]
    [InlineData(2, false)]
    [InlineData(3, false)]
    [InlineData(4, false)]
    [InlineData(5, false)]
    [InlineData(6, false)]
    [InlineData(7, true)]
    [InlineData(8, true)]
    [InlineData(9, true)]
    public async Task ARandomisedSeriesOfAccessChangesLeavesTheCopyAFullLoadWouldGive(int seed, bool guard)
    {
        var random = new Random(seed);
        var unindexed = Enumerable.Range(0, 3).Select(_ => Guid.NewGuid()).ToArray();
        var leaving = Guid.NewGuid();
        var cached = new List<Guid>();
        var shows = new List<Guid>();
        using var endpoint = new Endpoint(e =>
        {
            var entries = new Dictionary<string, TagCacheEntry>();
            for (var s = 0; s < 4; s++)
            {
                var series = s == 0 ? e.SeriesId : Guid.NewGuid();
                shows.Add(series);
                var seasons = Enumerable.Range(0, random.Next(1, 3)).Select(_ => Guid.NewGuid()).ToArray();
                var allEpisodes = new List<string>();
                foreach (var season in seasons)
                {
                    var episodes = Enumerable.Range(0, random.Next(2, 6)).Select(_ => Guid.NewGuid()).ToArray();
                    foreach (var (key, entry) in Show(series, season, episodes, random.Next(100, 201)))
                    {
                        if (key == series.ToString("N")) continue;
                        entry.LastUpdated = random.Next(100, 201);
                        if (entry.Type == "Season" && random.Next(3) == 0) entry.QualityEpisodeIds = [.. entry.QualityEpisodeIds!, unindexed[random.Next(unindexed.Length)].ToString("N")];
                        entries[key] = entry;
                    }

                    allEpisodes.AddRange(episodes.Select(id => id.ToString("N")));
                }

                var sources = allEpisodes.Order(StringComparer.Ordinal).ToArray();
                entries[series.ToString("N")] = new()
                {
                    Type = "Series", AudioLanguages = ["ja"], QualityEpisodeIds = random.Next(4) == 0 ? sources.Append(unindexed[0].ToString("N")).ToArray() : sources,
                    LatestEpisodeAdded = 5000, LatestEpisodeId = random.Next(5) == 0 ? unindexed[1].ToString("N") : sources[^1], LatestEpisodeAired = 4000, StatusEpisodeIds = sources, LastUpdated = random.Next(100, 201),
                };
            }

            for (var m = 0; m < 5; m++) entries[Guid.NewGuid().ToString("N")] = new() { Type = "Movie", Genres = ["Drama"], LastUpdated = random.Next(100, 201) };
            // Collections whose newest member is a show, a movie or something without an entry.
            var movies = entries.Where(p => p.Value.Type == "Movie").Select(p => p.Key).ToArray();
            // A movie leaving through a collection (a collection-made fact).
            entries[leaving.ToString("N")] = new() { Type = "Movie", Genres = ["Drama"], Leaving = new TagLeaving { Collections = unindexed[0].ToString("N") }, LastUpdated = random.Next(100, 201) };
            for (var b = 0; b < 3; b++)
            {
                var member = b == 0 ? shows[random.Next(shows.Count)].ToString("N") : b == 1 ? movies[random.Next(movies.Length)] : unindexed[2].ToString("N");
                entries[Guid.NewGuid().ToString("N")] = new() { Type = "BoxSet", LatestEpisodeAdded = 6000, LatestEpisodeId = member, LastUpdated = random.Next(100, 201) };
            }

            cached.AddRange(entries.Keys.Select(key => Guid.ParseExact(key, "N")));
            return entries;
        });
        cached.AddRange([endpoint.First, endpoint.Second, endpoint.Episode]);
        if (guard) endpoint.GuardSeries();
        var access = cached.Concat(unindexed).Where(_ => random.Next(10) < 7).ToHashSet();
        endpoint.AliceAccess = [.. access];
        var copy = await ClientCopy.Load(endpoint);
        await AssertSameAsAFullLoad(endpoint, copy, "first load");

        var (carried, previousRule) = (0, 0);
        var notImported = unindexed.ToList();
        for (var step = 0; step < 10; step++)
        {
            var live = cached.Where(id => endpoint.Cache.TryGetEntry(id, out _)).ToList();
            var inside = live.Where(access.Contains).ToList();
            var outside = live.Where(id => !access.Contains(id)).ToList();
            var flushed = false;
            // Every step changes which cached entries Alice's access excludes, so her filter revision moves and the
            // delta is a reconcile (ids without an entry are in no revision: changing only those would leave a
            // plain delta, which never re-sends unchanged entries, before and after this change alike).
            switch (step % 5)
            {
                case 4 when notImported.Count > 0: // an import: an id other entries count gets its own entry, plus one in, one out
                    var imported = notImported[random.Next(notImported.Count)];
                    notImported.Remove(imported);
                    var importedKey = imported.ToString("N");
                    endpoint.Cache.PutEntry(imported, new TagCacheEntry { Type = "Episode", AudioLanguages = ["de"], LastUpdated = endpoint.Cache.NextStamp() });
                    // Some of the entries counting it are rebuilt by the same flush; the flush restamps the others.
                    foreach (var id in live)
                    {
                        if (!endpoint.Cache.TryGetEntry(id, out var counting) || random.Next(2) == 0) continue;
                        if (counting.LatestEpisodeId != importedKey && counting.QualityEpisodeIds?.Contains(importedKey) != true) continue;
                        var rebuilt = counting.Clone();
                        rebuilt.LastUpdated = endpoint.Cache.NextStamp();
                        endpoint.Cache.PutEntry(id, rebuilt);
                    }

                    endpoint.Cache.RestampEntriesCountingNewEntries();

                    cached.Add(imported);
                    flushed = true;
                    if (inside.Count > 0) access.Remove(inside[random.Next(inside.Count)]);
                    if (outside.Count > 0) access.Add(outside[random.Next(outside.Count)]);
                    break;
                case 0 when inside.Count > 0: // revoke some
                    foreach (var id in inside.OrderBy(_ => random.Next()).Take(random.Next(1, 4))) access.Remove(id);
                    break;
                case 1 when outside.Count > 0: // grant some
                    foreach (var id in outside.OrderBy(_ => random.Next()).Take(random.Next(1, 3))) access.Add(id);
                    break;
                case 2 when outside.Count > 0: // an item she cannot see is deleted
                    Assert.True(endpoint.Cache.RemoveEntry(outside[random.Next(outside.Count)]));
                    break;
                default: // one in, one out
                    if (inside.Count > 0) access.Remove(inside[random.Next(inside.Count)]);
                    if (outside.Count > 0) access.Add(outside[random.Next(outside.Count)]);
                    break;
            }

            // Alongside, access to an id without an entry may flip too.
            if (random.Next(2) == 0)
            {
                var id = unindexed[random.Next(unindexed.Length)];
                if (!access.Remove(id)) access.Add(id);
            }

            endpoint.AliceAccess = [.. access];
            endpoint.Cache.InvalidateUserAccess();
            // As the change flush does: access sets dropped first, then the timestamp moves past the new stamps.
            if (flushed) endpoint.Cache.TouchLastModified();
            // A cursor behind some entries (as if they changed after the copy was made): they ride along anyway.
            var since = copy.Cursor - random.Next(0, 80);
            copy.Cursor = since;
            var before = copy.Items.Keys.ToHashSet(StringComparer.Ordinal);
            var body = await copy.Refresh(endpoint);

            if (Visible(body) is { } visible)
            {
                using var json = JsonDocument.Parse(body);
                var items = json.RootElement.GetProperty("items");
                if (visible.Contains(leaving.ToString("N"))) Assert.True(items.TryGetProperty(leaving.ToString("N"), out _), $"step {step}: the collection-made fact must ride along");

                if (!guard)
                {
                    // TryGetEntry serves the Leaving fact as a viewer gets it (dropped while no Leaving source is
                    // configured), so the Leaving movie is named here as the rule saw its stored entry.
                    bool OldRuleCarries(string id) => endpoint.Cache.TryGetEntry(Guid.ParseExact(id, "N"), out var entry)
                        && (entry.LastUpdated > since || TagCacheService.ProjectsAccess(entry) || id == leaving.ToString("N"));
                    foreach (var item in items.EnumerateObject())
                    {
                        Assert.True(OldRuleCarries(item.Name), $"step {step}: {item.Name} would not have ridden along before");
                        carried++;
                    }

                    previousRule += visible.Count(OldRuleCarries);
                    if (copy.Retry is { } retry)
                    {
                        using var again = JsonDocument.Parse(retry);
                        Assert.Equal(Visible(retry)!.Where(OldRuleCarries).Order(StringComparer.Ordinal), again.RootElement.GetProperty("items").EnumerateObject().Select(p => p.Name).Order(StringComparer.Ordinal));
                    }
                }
            }

            await AssertSameAsAFullLoad(endpoint, copy, $"seed {seed} step {step} (held {before.Count})");
        }

        Assert.Equal(10, copy.Reconciled + copy.Replaced);
        if (!guard)
        {
            Assert.True(copy.Reconciled > 0, "some steps reconcile");
            // The point of the rule: over the run, the first reconciling deltas carry fewer entries than the previous
            // rule would (a second, `projected` delta follows only a grant the first one leaves the copy short of).
            Assert.True(carried < previousRule, $"carried {carried} entries; the previous rule would have carried {previousRule}");
        }
    }

    [Fact]
    public void OnlyEntriesProjectedThroughAccessRideAlongAReconcile()
    {
        Assert.False(TagCacheService.ProjectsAccess(new TagCacheEntry { Type = "Movie", Genres = ["Drama"] }));
        Assert.True(TagCacheService.ProjectsAccess(new TagCacheEntry { Type = "Season", QualityEpisodeIds = ["e"] }));
        Assert.True(TagCacheService.ProjectsAccess(new TagCacheEntry { Type = "Series", StatusEpisodeIds = ["e"] }));
        Assert.True(TagCacheService.ProjectsAccess(new TagCacheEntry { Type = "Series", LatestEpisodeId = "e" }));
        Assert.True(TagCacheService.ProjectsAccess(new TagCacheEntry { Type = "Movie", Leaving = new TagLeaving { Collections = "c" } }));
        Assert.False(TagCacheService.ProjectsAccess(new TagCacheEntry { Type = "Movie", Leaving = new TagLeaving { DeleteAt = 1 } }));
        Assert.True(TagCacheService.ProjectsAccess(new TagCacheEntry { Type = "Movie", CustomTags = [CustomTagRuleSet.MatchCollection + ":Favourites"] }));
        Assert.False(TagCacheService.ProjectsAccess(new TagCacheEntry { Type = "Movie", CustomTags = ["tag:Favourites"] }));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task APagedFullLoadHoldsEveryEntryOnceInBoundedPagesUnderOneFilter(bool guard)
    {
        // 250 more movies (Alice sees all but every fifth): pages of at most 100, sorted, every visible entry
        // exactly once, each page with the full load's version and filter revision (Spoiler Guard included).
        var movies = Enumerable.Range(0, 250).Select(_ => Guid.NewGuid()).ToArray();
        using var endpoint = new Endpoint(e => movies.ToDictionary(id => id.ToString("N"), id => new TagCacheEntry { Type = "Movie", Genres = ["Drama"], LastUpdated = 120 }));
        endpoint.AliceAccess = [endpoint.First, endpoint.Episode, .. movies.Where((_, i) => i % 5 != 0)];
        if (guard) endpoint.GuardSeries();
        var full = await endpoint.Read(endpoint.Alice);
        using var fullJson = JsonDocument.Parse(full.Body);
        var expected = fullJson.RootElement.GetProperty("items").EnumerateObject().ToDictionary(p => p.Name, p => p.Value.GetRawText());
        var seen = new List<string>();
        string? after = null;
        var pages = 0;
        do
        {
            var page = await endpoint.Read(endpoint.Alice, after: after, limit: 100);
            Assert.Equal(200, page.Status);
            using var json = JsonDocument.Parse(page.Body);
            var root = json.RootElement;
            Assert.Equal(fullJson.RootElement.GetProperty("version").GetInt64(), root.GetProperty("version").GetInt64());
            Assert.Equal(FilterRevision(full.Body), root.GetProperty("filterRevision").GetString());
            var items = root.GetProperty("items").EnumerateObject().ToList();
            Assert.InRange(items.Count, 1, 100);
            foreach (var item in items)
            {
                Assert.Equal(expected[item.Name], item.Value.GetRawText());
                seen.Add(item.Name);
            }
            after = root.TryGetProperty("next", out var next) ? next.GetString() : null;
            if (after != null) Assert.Equal(items[^1].Name, after);
            pages++;
        }
        while (after != null && pages < 10);
        Assert.Equal(3, pages);
        Assert.Equal(expected.Keys.Order(StringComparer.Ordinal), seen);
        Assert.Equal(seen.Order(StringComparer.Ordinal), seen);
        Assert.DoesNotContain(movies[0].ToString("N"), seen);
        // The guarded, unwatched episode is stripped on every page exactly as in the full load.
        Assert.Equal(!guard, expected[endpoint.Episode.ToString("N")].Contains("Episode secret", StringComparison.Ordinal));
    }

    /// <summary>
    /// A library Alice reads in three pages of 100 under a Spoiler Guard on the endpoint's series and one movie:
    /// the series itself, two seasons (one after every other key), unwatched episodes (one before every other
    /// key), a watched episode, an episode she cannot see and the movie; next to an unguarded series, and
    /// entries her projection clones (the series' latest-episode and status facts and the season's quality
    /// come from the episode she cannot see; a collection match).
    /// </summary>
    private sealed class GuardedLibrary : IDisposable
    {
        public readonly Guid HiddenEpisode = Guid.NewGuid(), FirstEpisode = new("00000000-0000-0000-0000-0000000000e1"), WatchedEpisode = Guid.NewGuid(),
            Season = Guid.NewGuid(), LastSeason = new("ffffffff-ffff-ffff-ffff-ffffffffff52"), Movie = Guid.NewGuid(),
            OtherSeries = Guid.NewGuid(), OtherEpisode = Guid.NewGuid(), CollectionMovie = Guid.NewGuid();
        public readonly Guid[] Movies = Enumerable.Range(0, 250).Select(_ => Guid.NewGuid()).ToArray();
        public readonly Endpoint Endpoint;

        public GuardedLibrary()
        {
            Endpoint = new Endpoint(e =>
            {
                var series = e.SeriesId.ToString("N");
                var items = Movies.ToDictionary(id => id.ToString("N"), _ => new TagCacheEntry { Type = "Movie", Genres = ["Drama"], LastUpdated = 120 });
                items[series] = new() { Type = "Series", Genres = ["Series secret"], LatestEpisodeAdded = 5000, LatestEpisodeId = HiddenEpisode.ToString("N"), StatusEpisodeIds = [HiddenEpisode.ToString("N")], LastUpdated = 110 };
                items[Season.ToString("N")] = new() { Type = "Season", SeriesId = series, AudioLanguages = ["ja"], QualityEpisodeIds = [e.Episode.ToString("N"), HiddenEpisode.ToString("N")], LastUpdated = 130 };
                items[LastSeason.ToString("N")] = new() { Type = "Season", SeriesId = series, Genres = ["Last season secret"], LastUpdated = 130 };
                items[HiddenEpisode.ToString("N")] = new() { Type = "Episode", SeriesId = series, Genres = ["Hidden secret"], LastUpdated = 140 };
                items[FirstEpisode.ToString("N")] = new() { Type = "Episode", SeriesId = series, Genres = ["First episode secret"], LastUpdated = 140 };
                items[WatchedEpisode.ToString("N")] = new() { Type = "Episode", SeriesId = series, Genres = ["Watched secret"], LastUpdated = 140 };
                items[Movie.ToString("N")] = new() { Type = "Movie", Genres = ["Movie secret"], LastUpdated = 140 };
                items[OtherSeries.ToString("N")] = new() { Type = "Series", Genres = ["Open series"], LastUpdated = 140 };
                items[OtherEpisode.ToString("N")] = new() { Type = "Episode", SeriesId = OtherSeries.ToString("N"), Genres = ["Open episode"], LastUpdated = 140 };
                items[CollectionMovie.ToString("N")] = new() { Type = "Movie", CustomTags = [CustomTagRuleSet.MatchCollection + ":Favourites"], LastUpdated = 140 };
                return items;
            });
            Endpoint.AliceAccess = [Endpoint.First, Endpoint.Episode, Endpoint.SeriesId, Season, LastSeason, FirstEpisode, WatchedEpisode, Movie, OtherSeries, OtherEpisode, CollectionMovie, .. Movies];
            Endpoint.AlicePlayed.Add(WatchedEpisode);
            var config = Endpoint.Fixture.Plugin.Configuration;
            config.SpoilerBlurEnabled = true;
            config.SpoilerStripTags = true;
            var state = new UserSpoilerBlur();
            state.Series[Endpoint.SeriesId.ToString("N")] = new();
            state.Movies[Movie.ToString("N")] = new();
            Endpoint.Fixture.Core.Manager.SaveUserConfiguration(Endpoint.Alice.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        }

        /// <summary>Every page of Alice's paged full load (limit 100), as tag-pipeline.js reads them: each body, its keys and the library calls made while serving it.</summary>
        public async Task<List<(string Body, List<string> Keys, List<IInvocation> Calls)>> ReadPages()
        {
            var pages = new List<(string Body, List<string> Keys, List<IInvocation> Calls)>();
            string? after = null;
            do
            {
                Endpoint.Library.Invocations.Clear();
                var page = await Endpoint.Read(Endpoint.Alice, after: after, limit: 100);
                Assert.Equal(200, page.Status);
                var calls = Endpoint.Library.Invocations.ToList();
                using var json = JsonDocument.Parse(page.Body);
                var keys = json.RootElement.GetProperty("items").EnumerateObject().Select(p => p.Name).ToList();
                after = json.RootElement.TryGetProperty("next", out var next) ? next.GetString() : null;
                pages.Add((page.Body, keys, calls));
            }
            while (after != null && pages.Count < 20);
            return pages;
        }

        public void Dispose() => Endpoint.Dispose();
    }

    /// <summary>The ids whose played state the library was asked for (the strip's bounded IsPlayed query).</summary>
    private static IEnumerable<Guid> PlayedQueryIds(IEnumerable<IInvocation> calls) => calls
        .Where(c => c.Method.Name == nameof(ILibraryManager.GetItemIds) && c.Arguments[0] is InternalItemsQuery { IsPlayed: true })
        .SelectMany(c => ((InternalItemsQuery)c.Arguments[0]).ItemIds);

    /// <summary>The ids the library was asked to resolve to items.</summary>
    private static IEnumerable<Guid> ItemLookups(IEnumerable<IInvocation> calls) => calls
        .Where(c => c.Method.Name == nameof(ILibraryManager.GetItemById) && c.Arguments.Count > 0 && c.Arguments[0] is Guid)
        .Select(c => (Guid)c.Arguments[0]);

    [Fact]
    public async Task EveryPageOfAGuardedPagedLoadCarriesTheFilterOfTheFullLoadAndTheDelta()
    {
        // Every guarded kind, at both ends of the key order and between them, one entry Alice cannot see, one
        // already watched, and entries her projection clones: each page carries exactly the filterRevision and
        // filterBase of a one-shot full load and of the catch-up delta (the client restarts a load whose pages
        // disagree, and replaces its copy when a delta's filter differs), and each entry as the full load has it.
        using var library = new GuardedLibrary();
        var endpoint = library.Endpoint;
        var full = await endpoint.Read(endpoint.Alice);
        var delta = await endpoint.Read(endpoint.Alice, since: 10_000, known: FilterRevision(full.Body));
        Assert.Equal(FilterRevision(full.Body), FilterRevision(delta.Body));
        Assert.Equal(FilterBase(full.Body), FilterBase(delta.Body));
        Assert.DoesNotContain("First episode secret", full.Body);
        Assert.DoesNotContain("Last season secret", full.Body);
        Assert.DoesNotContain("Movie secret", full.Body);
        Assert.Contains("Watched secret", full.Body);
        Assert.Contains("Open episode", full.Body);
        using var fullJson = JsonDocument.Parse(full.Body);
        var expected = fullJson.RootElement.GetProperty("items").EnumerateObject().ToDictionary(p => p.Name, p => p.Value.GetRawText());

        var pages = await library.ReadPages();
        Assert.Equal(3, pages.Count);
        Assert.Equal(library.FirstEpisode.ToString("N"), pages[0].Keys[0]);
        Assert.Equal(library.LastSeason.ToString("N"), pages[^1].Keys[^1]);
        foreach (var page in pages)
        {
            Assert.Equal(FilterRevision(full.Body), FilterRevision(page.Body));
            Assert.Equal(FilterBase(full.Body), FilterBase(page.Body));
            using var json = JsonDocument.Parse(page.Body);
            foreach (var item in json.RootElement.GetProperty("items").EnumerateObject()) Assert.Equal(expected[item.Name], item.Value.GetRawText());
        }
        Assert.Equal(expected.Keys.Order(StringComparer.Ordinal), pages.SelectMany(p => p.Keys));

        // Which entries are guarded is part of the filter on every path alike: the guarded episode Alice could
        // not see becomes visible.
        endpoint.AliceAccess = [.. endpoint.AliceAccess, library.HiddenEpisode];
        endpoint.Cache.InvalidateUserAccess();
        var widened = await endpoint.Read(endpoint.Alice);
        Assert.NotEqual(FilterBase(full.Body), FilterBase(widened.Body));
        Assert.All(await library.ReadPages(), page =>
        {
            Assert.Equal(FilterRevision(widened.Body), FilterRevision(page.Body));
            Assert.Equal(FilterBase(widened.Body), FilterBase(page.Body));
        });

        // Watching an episode changes what is stripped, not the filter: its page now carries it whole.
        endpoint.AlicePlayed.Add(library.FirstEpisode);
        var watched = await endpoint.Read(endpoint.Alice);
        Assert.Equal(FilterRevision(widened.Body), FilterRevision(watched.Body));
        Assert.Contains("First episode secret", watched.Body);
        var watchedPages = await library.ReadPages();
        Assert.All(watchedPages, page => Assert.Equal(FilterRevision(watched.Body), FilterRevision(page.Body)));
        Assert.Contains("First episode secret", watchedPages[0].Body);
    }

    [Fact]
    public async Task APagedLoadStripsOnlyItsOwnPageAndAsksAboutEachGuardedEntryOnce()
    {
        // The filter needs only which entries are guarded, so serving a page looks up played state
        // for that page's guarded entries alone, never for the whole library's: over the whole load each
        // guarded episode and movie Alice can see is asked about once. A season is not looked up at all: which ones
        // show is read for their series together, and kept.
        using var library = new GuardedLibrary();
        var endpoint = library.Endpoint;
        // (The series itself is still looked up by any page that strips one of its episodes or seasons: its age
        // rating replaces theirs.)
        var seasons = new[] { library.Season, library.LastSeason };
        var pages = await library.ReadPages();
        Assert.Equal(3, pages.Count);
        foreach (var page in pages)
        {
            var onPage = page.Keys.ToHashSet(StringComparer.Ordinal);
            Assert.All(PlayedQueryIds(page.Calls), id => Assert.Contains(id.ToString("N"), onPage));
            Assert.Empty(ItemLookups(page.Calls).Intersect(seasons));
        }
        Assert.Equal(
            new[] { endpoint.Episode, library.FirstEpisode, library.WatchedEpisode, library.Movie }.Order(),
            pages.SelectMany(p => PlayedQueryIds(p.Calls)).Order());
    }

    [Fact]
    public void TheStripFingerprintNamesTheStripFlagsAndTheSortedGuardedKeys()
    {
        // The strip fingerprint is hashed into filterRevision and filterBase: any change to its form makes every
        // browser download its whole copy again, so the form is pinned.
        using var endpoint = new Endpoint();
        var config = endpoint.Fixture.Plugin.Configuration;
        config.SpoilerBlurEnabled = true;
        config.SpoilerStripTags = true;
        config.SpoilerStripRatings = false;
        config.SpoilerReplaceTitle = true;
        var state = new UserSpoilerBlur();
        var series = endpoint.SeriesId.ToString("N");
        state.Series[series] = new();
        var policy = SpoilerTagDataStripper.CreatePolicy(config, state)!;
        var resolver = new SpoilerUserResolver(endpoint.Fixture.Core.Manager, endpoint.Library.Object, endpoint.Fixture.Core.Logger, null!);
        var stripper = SeriesProgressFake.Stripper(endpoint.Library.Object, Mock.Of<IUserDataManager>(), resolver);
        string a = "a" + new string('0', 31), b = "b" + new string('0', 31), open = "c" + new string('0', 31);
        var items = new Dictionary<string, TagCacheEntry>
        {
            [b] = new() { Type = "Episode", SeriesId = series, Genres = ["Secret"] },
            [open] = new() { Type = "Movie", Genres = ["Drama"] },
            [a] = new() { Type = "Season", SeriesId = series },
        };
        Assert.Equal($"naming2|c1|g1r0t1|{a},{b}", stripper.StripTagCache(policy, endpoint.Alice, items));
    }

    [Fact]
    public void AUsersProjectionOfAnEntryNeverChangesItsTypeOrSeriesId()
    {
        // A paged load reads which entries are guarded (key, Type and SeriesId) from the stored entries, a full
        // load and a delta from the user's projection of them, and all three must agree. Every projection clones
        // the entry for the user (latest-episode and status facts from a hidden episode, part-hidden quality
        // episodes, collection matches, Leaving facts, ratings and awards without their source) and keeps both.
        var hidden = Guid.NewGuid();
        Dictionary<string, TagCacheEntry> stored = [];
        using var endpoint = new Endpoint(e =>
        {
            var series = e.SeriesId.ToString("N");
            TagCacheEntry[] entries =
            [
                new() { Type = "Series", LatestEpisodeAdded = 5000, LatestEpisodeId = hidden.ToString("N"), LastUpdated = 100 },
                new() { Type = "Season", SeriesId = series, StatusEpisodeIds = [hidden.ToString("N")], LatestEpisodeAired = 900, LastUpdated = 100 },
                new() { Type = "Season", SeriesId = series, AudioLanguages = ["ja"], QualityEpisodeIds = [e.Episode.ToString("N"), hidden.ToString("N")], LastUpdated = 100 },
                new() { Type = "Episode", SeriesId = series, CustomTags = [CustomTagRuleSet.MatchCollection + ":Favourites"], LastUpdated = 100 },
                new() { Type = "Episode", SeriesId = series, Leaving = new TagLeaving { Collections = "c" }, LastUpdated = 100 },
                new() { Type = "Episode", SeriesId = series, Ratings = new TagSourceRatings { Imdb = 8.1 }, LastUpdated = 100 },
                new() { Type = "Episode", SeriesId = series, Awards = new TagAwards { OscarWinner = true }, LastUpdated = 100 },
                new() { Type = "Movie", CustomTags = [CustomTagRuleSet.MatchCollection + ":Favourites"], Ratings = new TagSourceRatings { Imdb = 7.0 }, LastUpdated = 100 },
            ];
            stored = entries.ToDictionary(_ => Guid.NewGuid().ToString("N"));
            return new(stored) { [hidden.ToString("N")] = new() { Type = "Episode", SeriesId = series, LastUpdated = 100 } };
        });
        endpoint.Fixture.Plugin.Configuration.AwardsTagsEnabled = false;
        endpoint.AliceAccess = [endpoint.First, endpoint.Episode, .. stored.Keys.Select(Guid.Parse)];
        var projected = endpoint.Cache.GetCacheForUser(endpoint.Alice, out _, out _);
        Assert.Equal(stored.Count, stored.Keys.Count(projected.ContainsKey));
        foreach (var (key, entry) in stored)
        {
            var mine = projected[key];
            Assert.NotEqual(JsonSerializer.Serialize(entry), JsonSerializer.Serialize(mine));
            Assert.Equal((entry.Type, entry.SeriesId), (mine.Type, mine.SeriesId));
        }
    }

    [Fact]
    public async Task APagedLoadStripsACollectionMovieItsRevisionCountsAsGuardedWhenALaterScopeLookupFails()
    {
        // Alice guards a movie only through a collection, among more opted-in collections than the scope memo
        // keeps, so every scope lookup walks them. While a page is served, the lookup made to read which entries
        // are guarded succeeds and the next one throws (a transient library error), and any later one succeeds:
        // the page still strips the movie (as base did, which looked it up a third time), and carries the
        // revision of a full load, which counts the movie as guarded (base's revision lost it in this sequence).
        var boxed = Guid.NewGuid();
        using var endpoint = new Endpoint(_ => new() { [boxed.ToString("N")] = new() { Type = "Movie", Genres = ["Boxed secret"], LastUpdated = 140 } });
        // The collection's movie is the only movie Alice can see, so every scope lookup is one for it.
        endpoint.AliceAccess = [boxed, endpoint.Episode];
        var box = new MediaBrowser.Controller.Entities.Movies.BoxSet { Id = Guid.NewGuid(), Name = "Box", LinkedChildren = [new LinkedChild { ItemId = boxed }] };
        int boxLookups = 0, failingLookup = 0;
        endpoint.Library.Setup(x => x.GetItemById(box.Id)).Returns(() => ++boxLookups == failingLookup ? throw new InvalidOperationException("transient") : box);
        // Jellyfin resolves the members in one query for all of them.
        var member = new MediaBrowser.Controller.Entities.Movies.Movie { Id = boxed, Name = "Boxed" };
        endpoint.Library.Setup(x => x.GetItemById(boxed)).Returns(member);
        endpoint.Library.Setup(x => x.GetItemList(It.Is<InternalItemsQuery>(q => q.ItemIds != null && q.ItemIds.Contains(boxed)))).Returns(new List<BaseItem> { member });
        var config = endpoint.Fixture.Plugin.Configuration;
        config.SpoilerBlurEnabled = true;
        config.SpoilerStripTags = true;
        var state = new UserSpoilerBlur();
        state.Collections[box.Id.ToString("N")] = new();
        for (var i = 0; i < 64; i++) state.Collections[Guid.NewGuid().ToString("N")] = new();
        endpoint.Fixture.Core.Manager.SaveUserConfiguration(endpoint.Alice.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        // Jellyfin resolves a collection's members through the static library manager.
        var previous = BaseItem.LibraryManager;
        BaseItem.LibraryManager = endpoint.Library.Object;
        try
        {
            var full = await endpoint.Read(endpoint.Alice);
            Assert.True(boxLookups > 0);
            Assert.DoesNotContain("Boxed secret", full.Body);

            boxLookups = 0;
            failingLookup = 2;
            var page = await endpoint.Read(endpoint.Alice, limit: 100);
            Assert.Equal(200, page.Status);
            Assert.Contains(boxed.ToString("N"), page.Body);
            Assert.DoesNotContain("Boxed secret", page.Body);
            Assert.Equal(FilterRevision(full.Body), FilterRevision(page.Body));
        }
        finally
        {
            BaseItem.LibraryManager = previous;
        }
    }

    [Fact]
    public async Task TheVisibleIdsNeverNameAnItemTheUserCannotSee()
    {
        var hidden = Guid.NewGuid();
        using var endpoint = new Endpoint(_ => new() { [hidden.ToString("N")] = new() { Type = "Movie", Genres = ["Hidden secret"], LastUpdated = 300 } });
        var delta = await endpoint.Read(endpoint.Alice, since: 100, known: "stale");
        Assert.Equal([endpoint.First.ToString("N")], Visible(delta.Body)!);
        Assert.DoesNotContain(hidden.ToString("N"), delta.Body);
        Assert.DoesNotContain(endpoint.Second.ToString("N"), delta.Body);
    }

    [Fact]
    public async Task AnUnreadableSpoilerStateKeepsTheGuardAndTheFileWhereItIs()
    {
        using var endpoint = new Endpoint();
        endpoint.AliceAccess = [endpoint.First, endpoint.Episode];
        endpoint.GuardSeries();
        Assert.DoesNotContain("Episode secret", (await endpoint.Read(endpoint.Alice)).Body);

        // Alice's file can no longer be read (cut short by a full disk, a share that dropped).
        var path = Path.Combine(endpoint.Fixture.Core.ConfigRoot, endpoint.Alice.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName);
        File.WriteAllText(path, "{\"Series\":{");
        SpoilerUserResolver.ExpireUserStateForTest(endpoint.Alice.Id.ToString("N"));
        var unreadable = await endpoint.Read(endpoint.Alice);
        Assert.Equal(200, unreadable.Status);
        Assert.DoesNotContain("Episode secret", unreadable.Body);
        // A read never moves the file aside: it is still there, as it was.
        Assert.Equal("{\"Series\":{", File.ReadAllText(path));
        Assert.Empty(Directory.GetFiles(Path.GetDirectoryName(path)!, "*.corrupt-*"));
    }

    [Theory]
    [InlineData(null)]
    [InlineData(300L)]
    public async Task RevalidationSeesAGuardedEpisodeBecomingWatched(long? since)
    {
        // Watching a guarded episode changes neither the cache version, the
        // guarded set (filter revision) nor the entry count — only the entry
        // itself, now unstripped. A full load and a delta (which always carries
        // guarded entries) must both answer the old validator with the new body.
        using var endpoint = new Endpoint();
        endpoint.AliceAccess = [endpoint.First, endpoint.Episode];
        endpoint.GuardSeries();
        var guarded = await endpoint.Read(endpoint.Alice, since: since);
        Assert.Equal(200, guarded.Status);
        Assert.Contains(endpoint.Episode.ToString("N"), guarded.Body); Assert.DoesNotContain("Episode secret", guarded.Body);
        Assert.Equal(304, (await endpoint.Read(endpoint.Alice, since: since, validator: guarded.ETag)).Status);
        endpoint.AlicePlayed.Add(endpoint.Episode);
        var watched = await endpoint.Read(endpoint.Alice, since: since, validator: guarded.ETag);
        Assert.Equal(200, watched.Status);
        Assert.Contains("Episode secret", watched.Body);
        Assert.Equal(FilterRevision(guarded.Body), FilterRevision(watched.Body));
    }

    [Fact]
    public async Task QualitySummariesAreUserScopedOnCacheAndBatchAndNeverExposeContributors()
    {
        var seriesId = Guid.NewGuid();
        var lowId = Guid.NewGuid();
        using var endpoint = new Endpoint(e => new()
        {
            [seriesId.ToString("N")] = new()
            {
                Type = "Series", StreamData = new() { Streams = [new() { Type = "Video", Height = 2160 }] },
                QualityEpisodeIds = [e.Episode.ToString("N"), lowId.ToString("N")],
                QualitySummary = SeriesQualityAggregation.Build([
                    new(e.Episode.ToString("N"), 100, new() { Streams = [new() { Type = "Video", Height = 2160 }] }),
                    new(lowId.ToString("N"), 200, new() { Streams = [new() { Type = "Video", Height = 1080 }] })]), LastUpdated = 120,
            },
            [lowId.ToString("N")] = new() { Type = "Episode", SeasonNumber = 1, PremiereDate = 200, StreamData = new() { Streams = [new() { Type = "Video", Height = 1080 }] }, LastUpdated = 120 },
        });
        endpoint.AliceAccess = [seriesId, lowId];
        var response = await endpoint.Read(endpoint.Alice);
        Assert.DoesNotContain("QualityEpisodeIds", response.Body);
        using var cacheJson = JsonDocument.Parse(response.Body);
        var container = cacheJson.RootElement.GetProperty("items").GetProperty(seriesId.ToString("N"));
        Assert.Equal("1080p", container.GetProperty("QualitySummary").GetProperty("Categories").GetProperty("resolution").GetProperty("Best").GetString());
        var series = new Series { Id = seriesId };
        endpoint.Library.Setup(x => x.GetItemById<BaseItem>(seriesId, endpoint.Alice)).Returns(series);
        endpoint.Library.Setup(x => x.GetItemList(It.IsAny<InternalItemsQuery>())).Returns([]);
        var batch = Assert.IsType<OkObjectResult>(ApiAssetTests.SiblingOf<JeMediaTagsController>(endpoint.Controller).GetTagData(endpoint.Alice.Id, [seriesId.ToString()]).GetAwaiter().GetResult());
        using var json = JsonDocument.Parse(JsonSerializer.Serialize(batch.Value));
        Assert.Equal("1080p", json.RootElement.GetProperty("Items")[0].GetProperty("QualitySummary").GetProperty("Categories").GetProperty("resolution").GetProperty("Best").GetString());
        Assert.DoesNotContain("QualityEpisodeIds", JsonSerializer.Serialize(batch.Value));
    }

    [Fact]
    public async Task EmptyRouteUserStillAppliesTheCallersOwnSpoilerGuard()
    {
        // An empty route id resolves to the caller; their Spoiler Guard state must
        // be the one applied, not the (absent) state of the empty id.
        using var endpoint = new Endpoint();
        endpoint.AliceAccess = [endpoint.First, endpoint.Episode];
        endpoint.GuardSeries();
        var own = await endpoint.Read(endpoint.Alice, route: Guid.Empty);
        Assert.Equal(200, own.Status);
        Assert.Contains(endpoint.Episode.ToString("N"), own.Body); Assert.DoesNotContain("Episode secret", own.Body);

        var series = new Series { Id = endpoint.SeriesId, Name = "Show", Genres = ["Series secret"] };
        endpoint.Library.Setup(x => x.GetItemById<BaseItem>(series.Id, It.IsAny<User>())).Returns(series);
        endpoint.Library.Setup(x => x.GetItemList(It.IsAny<InternalItemsQuery>())).Returns([]); // no episodes: the unguarded projection still completes
        endpoint.SignIn(endpoint.Alice);
        var tagData = Assert.IsType<OkObjectResult>(ApiAssetTests.SiblingOf<JeMediaTagsController>(endpoint.Controller).GetTagData(Guid.Empty, [series.Id.ToString()]).GetAwaiter().GetResult());
        var json = JsonSerializer.Serialize(tagData.Value);
        Assert.Contains(series.Id.ToString(), json); Assert.DoesNotContain("Series secret", json);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task SpoilerGuardHideTagsStripsLogosFromGuardedCacheEntriesOnLoadsAndDeltas(bool guard)
    {
        var guardedEpisode = Guid.NewGuid();
        var openMovie = Guid.NewGuid();
        using var endpoint = new Endpoint(e => new()
        {
            [guardedEpisode.ToString("N")] = new() { Type = "Episode", SeriesId = e.SeriesId.ToString("N"), Logos = [new() { Kind = "network", Name = "Guarded Network" }], LastUpdated = 130 },
            [openMovie.ToString("N")] = new() { Type = "Movie", Logos = [new() { Kind = "provider", Name = "Open Provider" }], LastUpdated = 130 },
        });
        endpoint.AliceAccess = [guardedEpisode, openMovie];
        if (guard) endpoint.GuardSeries();
        foreach (var since in new long?[] { null, 100 })
        {
            var body = (await endpoint.Read(endpoint.Alice, since: since)).Body;
            Assert.Contains("Open Provider", body);
            Assert.Equal(!guard, body.Contains("Guarded Network", StringComparison.Ordinal));
        }

        if (!guard) return;
        // Watched: the episode is no longer stripped, its logo returns.
        endpoint.AlicePlayed.Add(guardedEpisode);
        Assert.Contains("Guarded Network", (await endpoint.Read(endpoint.Alice)).Body);
    }

    [Theory]
    [InlineData("off")]
    [InlineData("hide-tags")]
    [InlineData("ratings-only")]
    public async Task SpoilerGuardHideTagsStripsLogosFromEveryBatchStub(string policy)
    {
        using var endpoint = new Endpoint();
        var config = endpoint.Fixture.Plugin.Configuration;
        config.LogoTagsEnabled = true;
        endpoint.Cache.OnLogoSettingsChanged();
        await endpoint.Cache.LogoWorkQueue.WaitAsync(Until.Hang);
        var series = new Series { Id = endpoint.SeriesId, Name = "Guarded show", Studios = ["Series Network"] };
        var episode = new TagCacheSubtitleLanguagesTests.Episode { Id = endpoint.Episode, SeriesId = endpoint.SeriesId, Name = "Guarded episode" };
        var movie = new TagCacheSubtitleLanguagesTests.Movie { Id = Guid.NewGuid(), Name = "Guarded movie", Studios = ["Movie Studio"] };
        var open = new TagCacheSubtitleLanguagesTests.Movie { Id = Guid.NewGuid(), Name = "Open movie", Studios = ["Open Studio"] };
        foreach (var item in new BaseItem[] { series, episode, movie, open })
            endpoint.Library.Setup(x => x.GetItemById<BaseItem>(item.Id, It.IsAny<User>())).Returns(item);
        endpoint.Library.Setup(x => x.GetItemById<BaseItem>(series.Id)).Returns(series); // the episode's logo owner
        endpoint.Library.Setup(x => x.GetItemList(It.IsAny<InternalItemsQuery>())).Returns([]);
        if (policy != "off")
        {
            config.SpoilerBlurEnabled = true;
            config.SpoilerStripTags = true;
            config.SpoilerStripRatings = true;
            var state = new UserSpoilerBlur();
            state.Series[series.Id.ToString("N")] = new();
            state.Movies[movie.Id.ToString("N")] = new();
            // The user's own "don't hide tags for me" keeps the logos (ratings are still stripped).
            if (policy == "ratings-only") state.Prefs = new SpoilerBlurUserPrefs { HideTags = false };
            endpoint.Fixture.Core.Manager.SaveUserConfiguration(endpoint.Alice.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        }

        endpoint.SignIn(endpoint.Alice);
        var ok = Assert.IsType<OkObjectResult>(ApiAssetTests.SiblingOf<JeMediaTagsController>(endpoint.Controller).GetTagData(Guid.Empty, new[] { series.Id, episode.Id, movie.Id, open.Id }.Select(id => id.ToString()).ToArray()).GetAwaiter().GetResult());
        using var json = JsonDocument.Parse(JsonSerializer.Serialize(ok.Value));
        string[] LogoNames(Guid id)
        {
            var logos = json.RootElement.GetProperty("Items").EnumerateArray().Single(i => i.GetProperty("Id").GetGuid() == id).GetProperty("Logos");
            return logos.ValueKind == JsonValueKind.Null ? [] : logos.EnumerateArray().Select(l => l.GetProperty("name").GetString()!).ToArray();
        }

        var stripped = policy == "hide-tags";
        Assert.Equal(stripped ? [] : ["Series Network"], LogoNames(series.Id));
        Assert.Equal(stripped ? [] : ["Series Network"], LogoNames(episode.Id));
        Assert.Equal(stripped ? [] : ["Movie Studio"], LogoNames(movie.Id));
        Assert.Equal(["Open Studio"], LogoNames(open.Id));
    }

    [Fact]
    public async Task SubtitleLanguagesReachTagCacheAndTagDataAndFollowTheSpoilerStrip()
    {
        var subbed = Guid.NewGuid();
        var guardedEpisode = Guid.NewGuid();
        using var endpoint = new Endpoint(e => new()
        {
            [subbed.ToString("N")] = new() { Type = "Movie", AudioLanguages = ["eng"], SubtitleLanguages = ["eng", "fre"], LastUpdated = 120 },
            [guardedEpisode.ToString("N")] = new() { Type = "Episode", SeriesId = e.SeriesId.ToString("N"), AudioLanguages = ["eng"], SubtitleLanguages = ["spa"], LastUpdated = 130 },
        });
        endpoint.AliceAccess = [endpoint.First, subbed, guardedEpisode];
        var open = await endpoint.Read(endpoint.Alice);
        Assert.Contains("\"SubtitleLanguages\":[\"eng\",\"fre\"]", open.Body);
        Assert.Contains("\"SubtitleLanguages\":[\"spa\"]", open.Body);
        // Bob's access set leaves both entries out entirely.
        Assert.DoesNotContain("SubtitleLanguages", (await endpoint.Read(endpoint.Bob)).Body);

        // Spoiler Guard's tag strip drops subtitle languages together with the audio ones,
        // and the strip fingerprint (part of filterRevision) changes with it.
        endpoint.GuardSeries();
        var guarded = await endpoint.Read(endpoint.Alice);
        Assert.Contains("\"SubtitleLanguages\":[\"eng\",\"fre\"]", guarded.Body);
        Assert.DoesNotContain("\"spa\"", guarded.Body);
        Assert.NotEqual(FilterRevision(open.Body), FilterRevision(guarded.Body));

        // /tag-data: one language per subtitle track language (forced / SDH / external
        // tracks count once, untagged ones not at all); streams retain subtitle accessibility facts.
        var movie = new TagCacheSubtitleLanguagesTests.Movie
        {
            Id = Guid.NewGuid(), Name = "Subbed",
            Sources = [new() { MediaStreams = [
                new() { Type = MediaBrowser.Model.Entities.MediaStreamType.Audio, Language = "eng" },
                new() { Type = MediaBrowser.Model.Entities.MediaStreamType.Subtitle, Language = "eng", IsForced = true },
                new() { Type = MediaBrowser.Model.Entities.MediaStreamType.Subtitle, Language = "ENG", IsHearingImpaired = true },
                new() { Type = MediaBrowser.Model.Entities.MediaStreamType.Subtitle, Language = "fre", IsExternal = true },
                new() { Type = MediaBrowser.Model.Entities.MediaStreamType.Subtitle, Language = "und" },
            ] }],
        };
        endpoint.Library.Setup(x => x.GetItemById<BaseItem>(movie.Id, It.IsAny<User>())).Returns(movie);
        endpoint.SignIn(endpoint.Alice);
        var ok = Assert.IsType<OkObjectResult>(ApiAssetTests.SiblingOf<JeMediaTagsController>(endpoint.Controller).GetTagData(Guid.Empty, [movie.Id.ToString()]).GetAwaiter().GetResult());
        using var json = JsonDocument.Parse(JsonSerializer.Serialize(ok.Value));
        var item = json.RootElement.GetProperty("Items")[0];
        Assert.Equal(["eng", "fre"], item.GetProperty("SubtitleLanguages").EnumerateArray().Select(v => v.GetString()!).ToArray());
        Assert.Contains(item.GetProperty("MediaStreams").EnumerateArray(), s => s.GetProperty("Type").GetString() == "Subtitle" && s.GetProperty("IsHearingImpaired").GetBoolean());
        Assert.Equal(new[] { "eng" }, item.GetProperty("SdhSubtitleLanguages").EnumerateArray().Select(v => v.GetString()!).ToArray());
    }

    // Hide tags off: a guarded title keeps its quality and language tags, so its tracks are sent, but not the names in
    // them (a renamed file's tracks often carry the episode's title). What a hidden name said about SDH is still said.
    [Fact]
    public void AGuardedTitlesTracksAreSentWithoutTheirNames()
    {
        using var endpoint = new Endpoint(_ => new());
        List<MediaBrowser.Model.Dto.MediaSourceInfo> Sources() => [new() { Id = "v1", Name = "Secret name", Path = "/media/Secret name.mkv", MediaStreams = [
            new() { Type = MediaBrowser.Model.Entities.MediaStreamType.Video, Title = "Secret name", Codec = "hevc", Width = 3840, Height = 2160 },
            new() { Type = MediaBrowser.Model.Entities.MediaStreamType.Audio, Title = "Secret name", Language = "eng", Codec = "eac3", Channels = 6 },
            new() { Type = MediaBrowser.Model.Entities.MediaStreamType.Subtitle, Title = "Secret name SDH", Language = "eng" },
            new() { Type = MediaBrowser.Model.Entities.MediaStreamType.Subtitle, Title = "Secret name forced", Language = "fre", IsForced = true },
        ] }];
        var episode = new TagCacheSubtitleLanguagesTests.Episode { Id = endpoint.Episode, SeriesId = endpoint.SeriesId, Name = "Guarded", Sources = Sources() };
        var movie = new TagCacheSubtitleLanguagesTests.Movie { Id = Guid.NewGuid(), Name = "Guarded", Sources = Sources() };
        var open = new TagCacheSubtitleLanguagesTests.Movie { Id = Guid.NewGuid(), Name = "Open", Sources = Sources() };
        foreach (var item in new BaseItem[] { episode, movie, open })
            endpoint.Library.Setup(x => x.GetItemById<BaseItem>(item.Id, It.IsAny<User>())).Returns(item);
        endpoint.Fixture.Plugin.Configuration.SpoilerBlurEnabled = true;
        endpoint.Fixture.Plugin.Configuration.SpoilerStripTags = true;
        endpoint.Fixture.Plugin.Configuration.SpoilerStripRatings = true;
        var state = new UserSpoilerBlur { Prefs = new SpoilerBlurUserPrefs { HideTags = false } };
        state.Series[endpoint.SeriesId.ToString("N")] = new();
        state.Movies[movie.Id.ToString("N")] = new();
        endpoint.Fixture.Core.Manager.SaveUserConfiguration(endpoint.Alice.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);

        endpoint.SignIn(endpoint.Alice);
        var ok = Assert.IsType<OkObjectResult>(ApiAssetTests.SiblingOf<JeMediaTagsController>(endpoint.Controller).GetTagData(Guid.Empty, new[] { episode.Id, movie.Id, open.Id }.Select(id => id.ToString()).ToArray()).GetAwaiter().GetResult());
        var items = JsonSerializer.SerializeToElement(ok.Value).GetProperty("Items").EnumerateArray().ToDictionary(i => i.GetProperty("Id").GetGuid());
        JsonElement[] Streams(Guid id) => items[id].GetProperty("MediaStreams").EnumerateArray().ToArray();
        string[] Fields(JsonElement stream) => stream.EnumerateObject().Select(p => p.Name).ToArray();

        foreach (var id in new[] { episode.Id, movie.Id })
        {
            Assert.DoesNotContain("Secret name", items[id].GetRawText());
            Assert.Equal(["Video", "Audio", "Subtitle", "Subtitle"], Streams(id).Select(s => s.GetProperty("Type").GetString()));
            Assert.Equal([false, false, true, false], Streams(id).Select(s => s.GetProperty("IsHearingImpaired").GetBoolean()));
            Assert.All(Streams(id), s => Assert.Equal("v1", s.GetProperty("SourceId").GetString()));
            Assert.Equal(Fields(Streams(open.Id)[0]), Fields(Streams(id)[0]));
        }

        // An open title keeps the names, which the client reads itself, and leaves the forced track out.
        Assert.Equal(["Secret name", "Secret name", "Secret name SDH"], Streams(open.Id).Select(s => s.GetProperty("Title").GetString()));
        Assert.Equal([false, false, false], Streams(open.Id).Select(s => s.GetProperty("IsHearingImpaired").GetBoolean()));
        Assert.All(Streams(open.Id), s => Assert.Contains("Secret name", s.GetProperty("DisplayTitle").GetString()));
    }

    // The chips say SDH where a full subtitle of the language is one. The tag list and the answer for a single title have
    // to agree on that, for a guarded title too: its forced tracks are in the answer, but they say nothing about the others.
    [Theory]
    [InlineData("forced SDH beside a full subtitle", false)]
    [InlineData("SDH by its name", true)]
    [InlineData("CC by its name", true)]
    [InlineData("SDH by its flag", true)]
    public void ASingleTitleNamesTheSameSdhLanguagesAsTheTagList(string tracks, bool sdh)
    {
        using var endpoint = new Endpoint(_ => new());
        MediaBrowser.Model.Entities.MediaStream Sub(string? title = null, bool forced = false, bool flag = false) =>
            new() { Type = MediaBrowser.Model.Entities.MediaStreamType.Subtitle, Language = "eng", Title = title, IsForced = forced, IsHearingImpaired = flag };
        List<MediaBrowser.Model.Dto.MediaSourceInfo> Sources() => [new() { Id = "v1", Name = "Film", Path = "/media/Film.mkv", MediaStreams = [
            new() { Type = MediaBrowser.Model.Entities.MediaStreamType.Video, Codec = "hevc", Width = 3840, Height = 2160 },
            new() { Type = MediaBrowser.Model.Entities.MediaStreamType.Audio, Language = "jpn", Codec = "eac3", Channels = 6 },
            .. tracks switch
            {
                "SDH by its name" => new[] { Sub("English (SDH)") },
                "CC by its name" => [Sub("English CC")],
                "SDH by its flag" => [Sub(flag: true)],
                _ => [Sub("Signs SDH", forced: true, flag: true), Sub("Full")],
            },
        ] }];
        var episode = new TagCacheSubtitleLanguagesTests.Episode { Id = endpoint.Episode, SeriesId = endpoint.SeriesId, Name = "Guarded", Sources = Sources() };
        var movie = new TagCacheSubtitleLanguagesTests.Movie { Id = Guid.NewGuid(), Name = "Guarded", Sources = Sources() };
        var open = new TagCacheSubtitleLanguagesTests.Movie { Id = Guid.NewGuid(), Name = "Open", Sources = Sources() };
        foreach (var item in new BaseItem[] { episode, movie, open })
            endpoint.Library.Setup(x => x.GetItemById<BaseItem>(item.Id, It.IsAny<User>())).Returns(item);
        endpoint.Fixture.Plugin.Configuration.SpoilerBlurEnabled = true;
        endpoint.Fixture.Plugin.Configuration.SpoilerStripTags = true;
        var state = new UserSpoilerBlur { Prefs = new SpoilerBlurUserPrefs { HideTags = false } };
        state.Series[endpoint.SeriesId.ToString("N")] = new();
        state.Movies[movie.Id.ToString("N")] = new();
        endpoint.Fixture.Core.Manager.SaveUserConfiguration(endpoint.Alice.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);

        endpoint.SignIn(endpoint.Alice);
        var controller = ApiAssetTests.SiblingOf<JeMediaTagsController>(endpoint.Controller);
        var ok = Assert.IsType<OkObjectResult>(controller.GetTagData(Guid.Empty, new[] { episode.Id, movie.Id, open.Id }.Select(id => id.ToString()).ToArray()).GetAwaiter().GetResult());
        var items = JsonSerializer.SerializeToElement(ok.Value).GetProperty("Items").EnumerateArray().ToDictionary(i => i.GetProperty("Id").GetGuid());
        using var list = new TagCacheService(endpoint.Library.Object, endpoint.Fixture.Core.Paths.Object, Mock.Of<ILocalizationManager>(),
            endpoint.Fixture.Core.Logger, new MatroskaLanguageCache(endpoint.Fixture.Core.Paths.Object, endpoint.Fixture.Core.Logger));
        foreach (var item in new BaseItem[] { open, movie, episode })
        {
            var listed = list.BuildEntryOnDemand(item)!;
            Assert.Equal(sdh ? ["eng"] : [], listed.SdhSubtitleLanguages!);
            Assert.Equal(listed.SubtitleLanguages, items[item.Id].GetProperty("SubtitleLanguages").EnumerateArray().Select(v => v.GetString()!));
            Assert.True(items[item.Id].TryGetProperty("SdhSubtitleLanguages", out var single), item.Name + " " + item.GetType().Name + " does not say which of its subtitles are SDH");
            Assert.Equal(listed.SdhSubtitleLanguages, single.EnumerateArray().Select(v => v.GetString()!));
        }
    }

    [Fact]
    public async Task CustomTagMatchesFollowTheSpoilerTagStripInTheCacheAndTheBatch()
    {
        var plainMovie = Guid.NewGuid();
        var guardedEpisode = Guid.NewGuid();
        var twist = CustomTagRuleSet.RuleId(new CustomTagRule { Match = "tag", Value = "Twist", Label = "Twist" }, null);
        using var endpoint = new Endpoint(e => new()
        {
            [plainMovie.ToString("N")] = new() { Type = "Movie", CustomTags = [twist], LastUpdated = 120 },
            [guardedEpisode.ToString("N")] = new() { Type = "Episode", SeriesId = e.SeriesId.ToString("N"), CustomTags = [twist], LastUpdated = 130 },
        });
        endpoint.Fixture.Plugin.Configuration.CustomTagRules = CustomTagRuleSet.Normalize([new CustomTagRule { Match = "tag", Value = "Twist", Label = "Twist" }]);
        endpoint.AliceAccess = [endpoint.First, plainMovie, guardedEpisode];
        static string[]? Matches(string body, Guid id)
        {
            using var json = JsonDocument.Parse(body);
            return json.RootElement.GetProperty("items").GetProperty(id.ToString("N")).TryGetProperty("CustomTags", out var tags) && tags.ValueKind == JsonValueKind.Array
                ? tags.EnumerateArray().Select(t => t.GetString()!).ToArray() : null;
        }

        var open = await endpoint.Read(endpoint.Alice);
        Assert.Equal([twist], Matches(open.Body, guardedEpisode));

        // Guard on with the tag strip: the guarded episode loses its matches like its genres (full
        // load and the delta's guarded rider), the unguarded movie keeps them, and the strip
        // fingerprint (part of filterRevision) changes, so stored copies are replaced.
        endpoint.GuardSeries();
        var guarded = await endpoint.Read(endpoint.Alice);
        Assert.Null(Matches(guarded.Body, guardedEpisode));
        Assert.Equal([twist], Matches(guarded.Body, plainMovie));
        Assert.NotEqual(FilterRevision(open.Body), FilterRevision(guarded.Body));
        Assert.Null(Matches((await endpoint.Read(endpoint.Alice, since: 500)).Body, guardedEpisode));

        // A ratings-only strip leaves them, as it leaves genres.
        endpoint.Fixture.Plugin.Configuration.SpoilerStripTags = false;
        endpoint.Fixture.Plugin.Configuration.SpoilerStripRatings = true;
        Assert.Equal([twist], Matches((await endpoint.Read(endpoint.Alice)).Body, guardedEpisode));

        // /tag-data: the guarded series' stub follows the same switch.
        var series = new Series { Id = endpoint.SeriesId, Name = "Show", Tags = ["Twist"] };
        endpoint.Library.Setup(x => x.GetItemById<BaseItem>(series.Id, It.IsAny<User>())).Returns(series);
        endpoint.Library.Setup(x => x.GetItemList(It.IsAny<InternalItemsQuery>())).Returns([]);
        string[]? Batch()
        {
            endpoint.SignIn(endpoint.Alice);
            var ok = Assert.IsType<OkObjectResult>(ApiAssetTests.SiblingOf<JeMediaTagsController>(endpoint.Controller).GetTagData(Guid.Empty, [series.Id.ToString()]).GetAwaiter().GetResult());
            using var json = JsonDocument.Parse(JsonSerializer.Serialize(ok.Value));
            var item = json.RootElement.GetProperty("Items")[0];
            Assert.Equal(series.Id.ToString(), item.GetProperty("Id").GetString());
            return item.GetProperty("CustomTags").ValueKind == JsonValueKind.Array ? item.GetProperty("CustomTags").EnumerateArray().Select(t => t.GetString()!).ToArray() : null;
        }

        Assert.Equal([twist], Assert.IsType<string[]>(Batch()));
        endpoint.Fixture.Plugin.Configuration.SpoilerStripTags = true;
        Assert.Null(Batch());
    }

    [Fact]
    public void BatchAnswersAndTheBootstrapStateWhatHideTagsStripsForTheUser()
    {
        // The web batch fallback keeps answers across page loads only under "none" and
        // drops ones stamped with another revision, so a guard set from another client
        // is never bypassed by a copy from before it (js/tags/customtags.js).
        using var endpoint = new Endpoint();
        string? Revision(object? body, params string[] path)
        {
            using var json = JsonDocument.Parse(JsonSerializer.Serialize(body));
            var node = json.RootElement;
            foreach (var key in path) node = node.GetProperty(key);
            return node.ValueKind == JsonValueKind.Null ? null : node.GetString();
        }

        string? Batch()
        {
            endpoint.SignIn(endpoint.Alice);
            return Revision(Assert.IsType<OkObjectResult>(ApiAssetTests.SiblingOf<JeMediaTagsController>(endpoint.Controller).GetTagData(Guid.Empty, [Guid.NewGuid().ToString()]).GetAwaiter().GetResult()).Value, "StripRevision");
        }

        var maintenance = new MaintenanceModeService(Mock.Of<IUserManager>(), Mock.Of<MediaBrowser.Controller.Session.ISessionManager>(), endpoint.Fixture.Core.Paths.Object, endpoint.Fixture.Core.Logger);
        var bootstrap = ApiAssetTests.Controller(endpoint.Fixture.Core, maintenance, endpoint.Fixture.Core.Manager, endpoint.Library.Object);
        bootstrap.ControllerContext.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(endpoint.Alice.Id, false);
        string? Bootstrap() => Revision(Assert.IsType<JsonResult>(bootstrap.GetBootstrap()).Value, "Prefetched", "TagStripRevision");

        Assert.Equal((SpoilerTagDataStripper.NoTagStrip, SpoilerTagDataStripper.NoTagStrip), (Batch(), Bootstrap()));

        endpoint.GuardSeries();
        var guarded = Batch();
        Assert.StartsWith("g2:", guarded);
        Assert.Equal(guarded, Bootstrap());

        // Another guarded title (from any client) changes it; the same set in another order or case does not.
        var state = endpoint.Fixture.Core.Manager.GetUserConfiguration<UserSpoilerBlur>(endpoint.Alice.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName);
        state.Movies[endpoint.First.ToString("N")] = new();
        endpoint.Fixture.Core.Manager.SaveUserConfiguration(endpoint.Alice.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        var more = Batch();
        Assert.NotEqual(guarded, more);
        Assert.Equal(more, Bootstrap());
        var shuffled = new UserSpoilerBlur();
        shuffled.Movies[endpoint.First.ToString("N").ToUpperInvariant()] = new();
        shuffled.Series[endpoint.SeriesId.ToString("N")] = new();
        Assert.Equal(more, SpoilerTagDataStripper.TagStripRevision(SpoilerTagDataStripper.CreatePolicy(endpoint.Fixture.Plugin.Configuration, shuffled)));

        // Ratings-only and title-only strips still invalidate every shared fallback group.
        endpoint.Fixture.Plugin.Configuration.SpoilerStripTags = false;
        endpoint.Fixture.Plugin.Configuration.SpoilerStripRatings = true;
        var ratingsOnly = Batch();
        Assert.StartsWith("g2:", ratingsOnly);
        Assert.NotEqual(more, ratingsOnly);
        Assert.Equal(ratingsOnly, Bootstrap());
        endpoint.Fixture.Plugin.Configuration.SpoilerStripTags = true;
        state.Prefs = new SpoilerBlurUserPrefs { HideTags = false };
        endpoint.Fixture.Core.Manager.SaveUserConfiguration(endpoint.Alice.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        Assert.Equal(ratingsOnly, Batch());
        Assert.Equal(ratingsOnly, Bootstrap());
        endpoint.Fixture.Plugin.Configuration.SpoilerStripRatings = false;
        endpoint.Fixture.Plugin.Configuration.SpoilerReplaceTitle = true;
        var titleOnly = Batch();
        Assert.StartsWith("g2:", titleOnly);
        Assert.NotEqual(ratingsOnly, titleOnly);
        Assert.Equal(titleOnly, Bootstrap());
        state.Prefs = new SpoilerBlurUserPrefs { HideTags = false, ReplaceEpisodeTitles = false, HideEpisodeDescriptions = false, HideRatings = false };
        endpoint.Fixture.Core.Manager.SaveUserConfiguration(endpoint.Alice.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        Assert.Equal((SpoilerTagDataStripper.NoTagStrip, SpoilerTagDataStripper.NoTagStrip), (Batch(), Bootstrap()));

        // Unguarded again: back to "none", so kept copies are trusted once more.
        endpoint.Fixture.Core.Manager.SaveUserConfiguration(endpoint.Alice.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, new UserSpoilerBlur());
        Assert.Equal((SpoilerTagDataStripper.NoTagStrip, SpoilerTagDataStripper.NoTagStrip), (Batch(), Bootstrap()));
    }

    [Fact]
    public async Task LatestEpisodeDateOnlyReachesUsersWhoCanSeeThatEpisodeAndItsIdNeverDoes()
    {
        // The series entry's "New Episode" date came from Episode. Alice can see
        // the series but not that episode (parental rating, blocked tag, ...).
        var seriesKey = Guid.NewGuid();
        using var endpoint = new Endpoint(e => new()
        {
            [seriesKey.ToString("N")] = new() { Type = "Series", DateCreated = 100, LatestEpisodeAdded = 5000, LatestEpisodeId = e.Episode.ToString("N"), LastUpdated = 120 }
        });
        Assert.True(endpoint.Cache.TryGetEntry(seriesKey, out var shared)); // read back from the snapshot
        Assert.Equal(endpoint.Episode.ToString("N"), shared.LatestEpisodeId);
        endpoint.AliceAccess = [endpoint.First, seriesKey];

        var hidden = await endpoint.Read(endpoint.Alice);
        using (var json = JsonDocument.Parse(hidden.Body))
        {
            var entry = json.RootElement.GetProperty("items").GetProperty(seriesKey.ToString("N"));
            Assert.Equal(100, entry.GetProperty("DateCreated").GetInt64());
            Assert.False(entry.TryGetProperty("LatestEpisodeAdded", out _));
        }
        Assert.DoesNotContain("LatestEpisodeId", hidden.Body);
        Assert.DoesNotContain(endpoint.Episode.ToString("N"), hidden.Body);
        Assert.Equal(5000, shared.LatestEpisodeAdded); // the shared entry is untouched

        endpoint.AliceAccess = [endpoint.First, seriesKey, endpoint.Episode];
        endpoint.Cache.InvalidateUserAccess();
        var visible = await endpoint.Read(endpoint.Alice);
        using (var json = JsonDocument.Parse(visible.Body))
        {
            Assert.Equal(5000, json.RootElement.GetProperty("items").GetProperty(seriesKey.ToString("N")).GetProperty("LatestEpisodeAdded").GetInt64());
        }
        Assert.DoesNotContain("LatestEpisodeId", visible.Body);
        // Seeing the episode changes the fingerprint, so a stored copy without the date is replaced.
        Assert.NotEqual(FilterRevision(hidden.Body), FilterRevision(visible.Body));
    }

    [Fact]
    public void GuardedSeriesStubKeepsTheTmdbIdForTrendingButNoProviderIds()
    {
        using var endpoint = new Endpoint();
        endpoint.GuardSeries();
        var series = new Series { Id = endpoint.SeriesId, Name = "Show", Genres = ["Series secret"], ProviderIds = new Dictionary<string, string> { ["Tmdb"] = "4242", ["Imdb"] = "tt0001" } };
        endpoint.Library.Setup(x => x.GetItemById<BaseItem>(series.Id, It.IsAny<User>())).Returns(series);
        endpoint.Library.Setup(x => x.GetItemList(It.IsAny<InternalItemsQuery>())).Returns([]);
        endpoint.SignIn(endpoint.Alice);
        var tagData = Assert.IsType<OkObjectResult>(ApiAssetTests.SiblingOf<JeMediaTagsController>(endpoint.Controller).GetTagData(Guid.Empty, [series.Id.ToString()]).GetAwaiter().GetResult());
        var json = JsonSerializer.Serialize(tagData.Value);
        Assert.DoesNotContain("Series secret", json); // still the strip stub
        Assert.Contains("\"TmdbId\":\"4242\"", json);
        Assert.DoesNotContain("tt0001", json);
    }
    [Fact]
    public async Task StatusFactSourceIdsNeverReachTheClient()
    {
        var seasonKey = Guid.NewGuid();
        using var endpoint = new Endpoint(e => new()
        {
            [seasonKey.ToString("N")] = new()
            {
                Type = "Season", DateCreated = 100, LastUpdated = 120, LatestEpisodeAired = 900, NextEpisodePremiere = 1800,
                LatestEpisodeIndex = new() { Season = 2, Episode = 5 }, StatusEpisodeIds = [e.Episode.ToString("N")],
            }
        });
        endpoint.AliceAccess = [endpoint.First, seasonKey, endpoint.Episode];
        var read = await endpoint.Read(endpoint.Alice);
        using var json = JsonDocument.Parse(read.Body);
        var entry = json.RootElement.GetProperty("items").GetProperty(seasonKey.ToString("N"));
        Assert.Equal(900, entry.GetProperty("LatestEpisodeAired").GetInt64());
        Assert.Equal(5, entry.GetProperty("LatestEpisodeIndex").GetProperty("Episode").GetInt32());
        Assert.False(entry.TryGetProperty("StatusEpisodeIds", out _));
        Assert.False(entry.TryGetProperty("NextEpisodePremiere", out _));
    }

    /// <summary>GET status-tags/series through the endpoint fixture, with a TMDB transport that records its calls.</summary>
    private static async Task<(IActionResult Result, List<string> Upstream)> SeriesLookup(Endpoint endpoint, User? caller, string? ids, int status = 200)
    {
        var upstream = new List<string>();
        using var transport = new IntegrationTransport((request, _) =>
        {
            lock (upstream) upstream.Add(request.RequestUri!.AbsolutePath);
            return Task.FromResult(IntegrationTransport.Response("""{"status":"Ended","last_episode_to_air":{"air_date":"2026-10-28","season_number":2,"episode_number":10,"episode_type":"finale"}}""", status));
        });
        using var tmdbCache = new TmdbResponseCache(transport, TimeProvider.System);
        var service = new StatusTagsSeriesService(tmdbCache, endpoint.Fixture.Core.Logger);
        if (caller != null) endpoint.SignIn(caller);
        else endpoint.Controller.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() };
        var result = await ApiAssetTests.SiblingOf<JeMediaTagsController>(endpoint.Controller).GetStatusTagsSeries(ids, service);
        return (result, upstream);
    }

    [Fact]
    public async Task SeriesLookupMarks429ForRetryWithoutHttpCaching()
    {
        using var endpoint = new Endpoint();
        endpoint.Fixture.Plugin.Configuration.StatusTagsEnabled = true;
        endpoint.Fixture.Plugin.Configuration.TMDB_API_KEY = "key";
        var series = new Series { Id = Guid.NewGuid(), ProviderIds = new Dictionary<string, string> { ["Tmdb"] = "100" } };
        endpoint.Library.Setup(x => x.GetItemById<BaseItem>(series.Id, endpoint.Alice)).Returns(series);
        var (result, upstream) = await SeriesLookup(endpoint, endpoint.Alice, series.Id.ToString(), 429);
        var payload = Assert.IsType<Dictionary<string, object>>(Assert.IsType<OkObjectResult>(result).Value);
        using var json = JsonDocument.Parse(JsonSerializer.Serialize(payload));
        Assert.True(json.RootElement.GetProperty(series.Id.ToString("N")).GetProperty("retry").GetBoolean());
        Assert.Equal("private, no-store", endpoint.Controller.Response.Headers.CacheControl);
        Assert.Single(upstream);
    }

    [Fact]
    public async Task SeriesLookupAnswersOnlyForSeriesTheCallerCanSeeWithATmdbId()
    {
        using var endpoint = new Endpoint();
        endpoint.Fixture.Plugin.Configuration.StatusTagsEnabled = true;
        endpoint.Fixture.Plugin.Configuration.TMDB_API_KEY = "key";
        var visible = new Series { Id = Guid.NewGuid(), Name = "Visible", ProviderIds = new Dictionary<string, string> { ["Tmdb"] = "100" } };
        var hidden = new Series { Id = Guid.NewGuid(), Name = "Hidden", ProviderIds = new Dictionary<string, string> { ["Tmdb"] = "200" } };
        var noTmdb = new Series { Id = Guid.NewGuid(), Name = "No TMDB" };
        var movie = new MediaBrowser.Controller.Entities.Movies.Movie { Id = Guid.NewGuid(), Name = "Movie", ProviderIds = new Dictionary<string, string> { ["Tmdb"] = "300" } };
        foreach (var item in new BaseItem[] { visible, noTmdb, movie })
        {
            endpoint.Library.Setup(x => x.GetItemById<BaseItem>(item.Id, endpoint.Alice)).Returns(item);
        }
        // Through the user: the hidden series resolves for Bob only.
        endpoint.Library.Setup(x => x.GetItemById<BaseItem>(hidden.Id, endpoint.Bob)).Returns(hidden);

        var ids = string.Join(',', visible.Id.ToString(), hidden.Id.ToString("N"), noTmdb.Id.ToString(), movie.Id.ToString(), "not-a-guid");
        var (result, upstream) = await SeriesLookup(endpoint, endpoint.Alice, ids);
        var payload = Assert.IsType<Dictionary<string, object>>(Assert.IsType<OkObjectResult>(result).Value);
        Assert.Equal([visible.Id.ToString("N")], payload.Keys);
        var json = JsonSerializer.Serialize(payload);
        Assert.Contains("\"type\":\"finale\"", json);
        Assert.Contains("\"status\":\"Ended\"", json);
        Assert.Equal(["/3/tv/100"], upstream);
    }

    [Fact]
    public async Task SeriesLookupNeedsASignedInUserAndAtMostFiftyIds()
    {
        using var endpoint = new Endpoint();
        endpoint.Fixture.Plugin.Configuration.StatusTagsEnabled = true;
        endpoint.Fixture.Plugin.Configuration.TMDB_API_KEY = "key";
        var one = Guid.NewGuid().ToString();
        Assert.IsType<ForbidResult>((await SeriesLookup(endpoint, null, one)).Result);
        Assert.IsType<BadRequestObjectResult>((await SeriesLookup(endpoint, endpoint.Alice, null)).Result);
        Assert.IsType<BadRequestObjectResult>((await SeriesLookup(endpoint, endpoint.Alice, " , ")).Result);
        var fiftyOne = string.Join(',', Enumerable.Range(0, 51).Select(_ => Guid.NewGuid().ToString()));
        Assert.IsType<BadRequestObjectResult>((await SeriesLookup(endpoint, endpoint.Alice, fiftyOne)).Result);
        var fifty = string.Join(',', Enumerable.Range(0, 50).Select(_ => Guid.NewGuid().ToString()));
        Assert.IsType<OkObjectResult>((await SeriesLookup(endpoint, endpoint.Alice, fifty)).Result);
    }

    [Theory]
    [InlineData(false, "key")]
    [InlineData(true, "")]
    public async Task SeriesLookupIsEmptyWithStatusTagsOffOrNoTmdbKey(bool statusTags, string apiKey)
    {
        using var endpoint = new Endpoint();
        endpoint.Fixture.Plugin.Configuration.StatusTagsEnabled = statusTags;
        endpoint.Fixture.Plugin.Configuration.TMDB_API_KEY = apiKey;
        var series = new Series { Id = Guid.NewGuid(), Name = "Show", ProviderIds = new Dictionary<string, string> { ["Tmdb"] = "100" } };
        endpoint.Library.Setup(x => x.GetItemById<BaseItem>(series.Id, endpoint.Alice)).Returns(series);
        var (result, upstream) = await SeriesLookup(endpoint, endpoint.Alice, series.Id.ToString());
        Assert.Empty(Assert.IsType<Dictionary<string, object>>(Assert.IsType<OkObjectResult>(result).Value));
        Assert.Empty(upstream);
        // The browser keeps no answer that a saved key or switch makes another one.
        Assert.Equal("private, no-store", endpoint.Controller.Response.Headers.CacheControl);
    }

    [Fact]
    public async Task GuardedEpisodesAndSeasonsLoseTheAirDatesThePremiereAndFinaleBadgesRead()
    {
        var seasonKey = Guid.NewGuid();
        using var endpoint = new Endpoint(e => new()
        {
            [seasonKey.ToString("N")] = new()
            {
                Type = "Season", SeriesId = e.SeriesId.ToString("N"), DateCreated = 100, LastUpdated = 120, LatestEpisodeAdded = 700,
                LatestEpisodeAired = 900, LatestEpisodeIndex = new() { Season = 3, Episode = 5 }, SeasonPremiere = new() { Season = 3, Aired = 800 },
                SeasonAddedSpan = new() { First = 600, Last = 700, Count = 5 },
            }
        });
        // The seeded episode gets an air date of its own.
        Assert.True(endpoint.Cache.TryGetEntry(endpoint.Episode, out var episodeEntry));
        episodeEntry.PremiereDate = 950;
        endpoint.AliceAccess = [endpoint.First, seasonKey, endpoint.Episode];
        endpoint.GuardSeries();
        var read = await endpoint.Read(endpoint.Alice);
        using var json = JsonDocument.Parse(read.Body);
        var items = json.RootElement.GetProperty("items");
        var season = items.GetProperty(seasonKey.ToString("N"));
        Assert.False(season.TryGetProperty("LatestEpisodeAired", out _));
        Assert.False(season.TryGetProperty("LatestEpisodeIndex", out _));
        Assert.False(season.TryGetProperty("SeasonPremiere", out _));
        Assert.Equal(700, season.GetProperty("LatestEpisodeAdded").GetInt64()); // added dates are not spoilers
        Assert.Equal(5, season.GetProperty("SeasonAddedSpan").GetProperty("Count").GetInt32());
        Assert.False(items.GetProperty(endpoint.Episode.ToString("N")).TryGetProperty("PremiereDate", out _));
    }

    [Fact]
    public void TagDataFallbackSendsTheSameFactsThroughTheUser()
    {
        using var endpoint = new Endpoint();
        var season = new Season { Id = Guid.NewGuid(), Name = "Season 2", IndexNumber = 2, SeriesId = endpoint.SeriesId, DateCreated = new DateTime(2020, 1, 1) };
        Episode Make(int number, DateTime aired, DateTime added) => new()
        {
            Id = Guid.NewGuid(), Name = "E" + number, IndexNumber = number, ParentIndexNumber = 2, PremiereDate = aired, DateCreated = added, SeasonId = season.Id, SeriesId = endpoint.SeriesId,
        };
        var episodes = new[] { Make(1, new DateTime(2026, 10, 1), new DateTime(2026, 10, 20)), Make(2, new DateTime(2026, 10, 8), new DateTime(2026, 10, 21)) };
        var fake = new EpisodeQueryFake(episodes);
        endpoint.Library.Setup(x => x.GetItemById<BaseItem>(season.Id, It.IsAny<User>())).Returns(season);
        // The facts queries (sorted episode queries of the season); the representative-episode scan finds nothing here.
        endpoint.Library.Setup(x => x.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => q.User == endpoint.Alice && q.OrderBy.Count > 0 && !RepresentativeScan(q) ? fake.List(q) : []);
        endpoint.Library.Setup(x => x.GetCount(It.Is<InternalItemsQuery>(q => q.ParentId == season.Id))).Returns((InternalItemsQuery q) => q.User == endpoint.Alice ? fake.Count(q) : 0);
        endpoint.SignIn(endpoint.Alice);
        var ok = Assert.IsType<OkObjectResult>(ApiAssetTests.SiblingOf<JeMediaTagsController>(endpoint.Controller).GetTagData(Guid.Empty, [season.Id.ToString()], latestEpisode: true).GetAwaiter().GetResult());
        using var json = JsonDocument.Parse(JsonSerializer.Serialize(ok.Value));
        var items = json.RootElement.GetProperty("Items");
        var seasonItem = items[0];
        Assert.Equal(new DateTimeOffset(2026, 10, 21, 0, 0, 0, TimeSpan.Zero).ToUnixTimeMilliseconds(), seasonItem.GetProperty("LatestEpisodeAdded").GetInt64());
        Assert.Equal(2, seasonItem.GetProperty("LatestEpisodeIndex").GetProperty("Episode").GetInt32());
        Assert.Equal(2, seasonItem.GetProperty("SeasonPremiere").GetProperty("Season").GetInt32());
        Assert.Equal(2, seasonItem.GetProperty("SeasonAddedSpan").GetProperty("Count").GetInt32());
        Assert.Equal(2, seasonItem.GetProperty("IndexNumber").GetInt32()); // names the season for its user-review chip

        // Without the flag nothing is queried for the facts.
        var plain = Assert.IsType<OkObjectResult>(ApiAssetTests.SiblingOf<JeMediaTagsController>(endpoint.Controller).GetTagData(Guid.Empty, [season.Id.ToString()]).GetAwaiter().GetResult());
        Assert.DoesNotContain("SeasonAddedSpan\":{", JsonSerializer.Serialize(plain.Value));
    }

    /// <summary>A box set whose members are whatever the test says each user may see (Jellyfin filters them through the user). Named as its kind: Jellyfin reads an item's kind from its type name.</summary>
    private sealed class BoxSet : MediaBrowser.Controller.Entities.Movies.BoxSet
    {
        public Dictionary<Guid, BaseItem[]> Seen { get; } = [];
        public bool Unreadable { get; set; }
        public override IReadOnlyList<BaseItem> GetChildren(User user, bool includeLinkedChildren, InternalItemsQuery? query)
            => Unreadable ? throw new InvalidOperationException("unreadable") : Seen.TryGetValue(user.Id, out var members) ? members : [];
    }

    /// <summary>A folder inside a collection, with what is in it. Named as its kind, as above.</summary>
    private sealed class Folder(params BaseItem[] inside) : MediaBrowser.Controller.Entities.Folder
    {
        public override IReadOnlyList<BaseItem> GetChildren(User user, bool includeLinkedChildren, InternalItemsQuery? query) => inside;
    }

    /// <summary>
    /// Upstream 324b5c92. The fallback gives a collection its newest member's added date ("Just Added" reads it, never
    /// the collection's own date), from the members the asking user can see, and only when the Status renderer asks.
    /// </summary>
    [Fact]
    public void TagDataFallbackGivesACollectionTheNewestMemberTheUserCanSee()
    {
        using var endpoint = new Endpoint();
        long Ms(DateTime date) => new DateTimeOffset(date, TimeSpan.Zero).ToUnixTimeMilliseconds();
        var old = new MediaBrowser.Controller.Entities.Movies.Movie { Id = Guid.NewGuid(), Name = "Old", DateCreated = new DateTime(2020, 1, 1, 0, 0, 0, DateTimeKind.Utc) };
        var arrival = new MediaBrowser.Controller.Entities.Movies.Movie { Id = Guid.NewGuid(), Name = "Arrival", DateCreated = new DateTime(2026, 10, 29, 0, 0, 0, DateTimeKind.Utc) };
        // Kinds that never supply the date: one the tags do not cover, and a collection inside the collection.
        var album = new MediaBrowser.Controller.Entities.Audio.MusicAlbum { Id = Guid.NewGuid(), Name = "Album", DateCreated = new DateTime(2026, 10, 30, 0, 0, 0, DateTimeKind.Utc) };
        var inner = new BoxSet { Id = Guid.NewGuid(), Name = "Inner", DateCreated = new DateTime(2026, 10, 30, 0, 0, 0, DateTimeKind.Utc) };
        // Recreated by last night's scan: the collection's own date is the newest of all.
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", DateCreated = new DateTime(2026, 10, 30, 6, 0, 0, DateTimeKind.Utc) };
        box.Seen[endpoint.Alice.Id] = [old, arrival, album, inner];
        box.Seen[endpoint.Bob.Id] = [old, album, inner];
        var empty = new BoxSet { Id = Guid.NewGuid(), Name = "Empty", DateCreated = new DateTime(2026, 10, 30, 6, 0, 0, DateTimeKind.Utc) };
        endpoint.Library.Setup(x => x.GetItemById<BaseItem>(box.Id, It.IsAny<User>())).Returns(box);
        endpoint.Library.Setup(x => x.GetItemById<BaseItem>(empty.Id, It.IsAny<User>())).Returns(empty);
        endpoint.Library.Setup(x => x.GetItemList(It.IsAny<InternalItemsQuery>())).Returns([]);
        JsonElement[] Ask(User user, bool latestEpisode)
        {
            endpoint.SignIn(user);
            var ok = Assert.IsType<OkObjectResult>(ApiAssetTests.SiblingOf<JeMediaTagsController>(endpoint.Controller).GetTagData(Guid.Empty, [box.Id.ToString(), empty.Id.ToString()], latestEpisode: latestEpisode).GetAwaiter().GetResult());
            return [.. JsonDocument.Parse(JsonSerializer.Serialize(ok.Value)).RootElement.GetProperty("Items").EnumerateArray()];
        }

        var alice = Ask(endpoint.Alice, true);
        Assert.Equal("BoxSet", alice[0].GetProperty("Type").GetString());
        Assert.Equal(Ms(arrival.DateCreated), alice[0].GetProperty("LatestEpisodeAdded").GetInt64());
        Assert.Equal(Ms(box.DateCreated), alice[0].GetProperty("DateCreated").GetInt64()); // its own date is still sent, as before
        Assert.Equal(JsonValueKind.Null, alice[1].GetProperty("LatestEpisodeAdded").ValueKind); // no member, no date
        // Bob cannot see the arrival: his answer is the older member, not the hidden one.
        Assert.Equal(Ms(old.DateCreated), Ask(endpoint.Bob, true)[0].GetProperty("LatestEpisodeAdded").GetInt64());
        // A film in a folder inside the collection counts too, as in the server's cache.
        box.Seen[endpoint.Bob.Id] = [old, new Folder(arrival) { Id = Guid.NewGuid(), Name = "Phase 1" }];
        Assert.Equal(Ms(arrival.DateCreated), Ask(endpoint.Bob, true)[0].GetProperty("LatestEpisodeAdded").GetInt64());
        // Without the flag the members are not read.
        Assert.Equal(JsonValueKind.Null, Ask(endpoint.Alice, false)[0].GetProperty("LatestEpisodeAdded").ValueKind);
        // One unreadable collection does not fail the batch: it has no date, and the other item is still answered.
        box.Unreadable = true;
        var afterFailure = Ask(endpoint.Alice, true);
        Assert.Equal(2, afterFailure.Length);
        Assert.Equal(JsonValueKind.Null, afterFailure[0].GetProperty("LatestEpisodeAdded").ValueKind);
    }

    private static string? StripState(string body)
    {
        using var json = JsonDocument.Parse(body);
        return json.RootElement.TryGetProperty("stripState", out var state) ? state.GetString() : null;
    }

    private static string[] Removed(string body)
    {
        using var json = JsonDocument.Parse(body);
        return json.RootElement.TryGetProperty("removed", out var removed) ? [.. removed.EnumerateArray().Select(id => id.GetString()!)] : [];
    }

    private static Dictionary<string, string> Items(string body)
    {
        using var json = JsonDocument.Parse(body);
        Assert.Equal(json.RootElement.GetProperty("items").EnumerateObject().Count(), json.RootElement.GetProperty("count").GetInt32());
        return json.RootElement.GetProperty("items").EnumerateObject().ToDictionary(p => p.Name, p => p.Value.GetRawText());
    }

    /// <summary>
    /// Alice guards the series of <see cref="Endpoint.Episode"/> (LastUpdated 150) and of a second episode
    /// (<paramref name="rider"/>, 130, watched: sent unstripped, with stream data), and sees an open movie
    /// (<paramref name="open"/>) changed at 145 and <see cref="Endpoint.First"/> (100). In a delta since 140 the
    /// first episode and the movie changed since the cursor; the second episode only rides along.
    /// <paramref name="riderTombstone"/>, when given, is a removal stamp the snapshot records for the second episode.
    /// </summary>
    private static Endpoint RiderEndpoint(out Guid rider, out Guid open, long? riderTombstone = null)
    {
        var riderId = Guid.NewGuid();
        var openId = Guid.NewGuid();
        var tombstones = riderTombstone is { } stamp ? new Dictionary<string, long> { [riderId.ToString("N")] = stamp } : null;
        var endpoint = new Endpoint(e => new()
        {
            [riderId.ToString("N")] = new()
            {
                Type = "Episode", SeriesId = e.SeriesId.ToString("N"), Genres = ["Rider secret"], CommunityRating = 8.5f, LastUpdated = 130,
                StreamData = new TagStreamData { RunTimeTicks = 42, ItemName = "Rider title", Streams = [new TagMediaStream { Type = "Video", Codec = "hevc", Height = 2160, Width = 3840 }] },
            },
            [openId.ToString("N")] = new() { Type = "Movie", Genres = ["Open"], LastUpdated = 145 },
        }, tombstones: tombstones);
        endpoint.AliceAccess = [endpoint.First, endpoint.Episode, riderId, openId];
        endpoint.GuardSeries();
        endpoint.AlicePlayed.Add(riderId);
        (rider, open) = (riderId, openId);
        return endpoint;
    }

    [Fact]
    public async Task ADeltaCarriesEveryGuardedEntryExactlyAsTheFullLoadDoes()
    {
        // Preservation: without a rider digest from the client, a Spoiler Guard delta carries every guarded
        // entry whatever its LastUpdated (watched ones unstripped, unwatched ones stripped), each byte for byte
        // as the full load serializes it, plus every entry changed since the cursor, under the same filter.
        using var endpoint = RiderEndpoint(out var rider, out var open);
        var fullBody = (await endpoint.Read(endpoint.Alice)).Body;
        var known = FilterRevision(fullBody);
        var expected = Items(fullBody);
        var delta = await endpoint.Read(endpoint.Alice, since: 140, known: known);
        Assert.Equal(200, delta.Status);
        var items = Items(delta.Body);
        Assert.Equal(new[] { endpoint.Episode, rider, open }.Select(id => id.ToString("N")).Order(StringComparer.Ordinal), items.Keys.Order(StringComparer.Ordinal));
        foreach (var (key, raw) in items) Assert.Equal(expected[key], raw);
        Assert.Contains("Rider secret", delta.Body); Assert.DoesNotContain("Episode secret", delta.Body);
        Assert.Equal(known, FilterRevision(delta.Body));
        Assert.Equal(FilterBase(fullBody), FilterBase(delta.Body));
    }

    [Fact]
    public async Task AClientHoldingTheGuardedEntriesGetsOnlyTheOnesThatChanged()
    {
        using var endpoint = RiderEndpoint(out var rider, out var open);
        var known = FilterRevision((await endpoint.Read(endpoint.Alice)).Body);
        var first = await endpoint.Read(endpoint.Alice, since: 140, known: known);
        var state = StripState(first.Body);
        Assert.NotNull(state);
        Assert.StartsWith(TagCacheResponseBody.StripStatePrefix, state);
        Assert.Equal(state, StripState((await endpoint.Read(endpoint.Alice, since: 140, known: known)).Body));

        // Named back: the rider (unchanged since the cursor) stays out; the guarded episode and the movie
        // changed since it are sent as before. The filter and the digest are those of the whole guarded set.
        var held = await endpoint.Read(endpoint.Alice, since: 140, known: known, knownStrip: state);
        Assert.Equal(200, held.Status);
        var expected = Items(first.Body);
        var items = Items(held.Body);
        Assert.Equal(new[] { endpoint.Episode, open }.Select(id => id.ToString("N")).Order(StringComparer.Ordinal), items.Keys.Order(StringComparer.Ordinal));
        foreach (var (key, raw) in items) Assert.Equal(expected[key], raw);
        Assert.DoesNotContain(rider.ToString("N"), held.Body);
        Assert.Equal(known, FilterRevision(held.Body));
        Assert.Equal(FilterBase(first.Body), FilterBase(held.Body));
        Assert.Equal(state, StripState(held.Body));
        Assert.NotEqual(first.ETag, held.ETag);
        Assert.Equal(304, (await endpoint.Read(endpoint.Alice, since: 140, known: known, knownStrip: state, validator: held.ETag)).Status);
        // At a cursor past every change, nothing at all.
        AssertEmptyDelta((await endpoint.Read(endpoint.Alice, since: 200, known: known, knownStrip: state)).Body);

        // Marked unwatched: the rider's stripped bytes change without its LastUpdated, so the digest moves and
        // every guarded entry comes again (the old validator gets the new body), under the same filter.
        endpoint.AlicePlayed.Remove(rider);
        var unwatched = await endpoint.Read(endpoint.Alice, since: 140, known: known, knownStrip: state, validator: held.ETag);
        Assert.Equal(200, unwatched.Status);
        Assert.Contains(rider.ToString("N"), unwatched.Body);
        Assert.DoesNotContain("Rider secret", unwatched.Body);
        Assert.DoesNotContain("Rider title", unwatched.Body);
        Assert.Contains(endpoint.Episode.ToString("N"), unwatched.Body);
        var moved = StripState(unwatched.Body);
        Assert.NotNull(moved);
        Assert.NotEqual(state, moved);
        Assert.Equal(known, FilterRevision(unwatched.Body));
        // Under the new digest the rider stays out again.
        Assert.DoesNotContain(rider.ToString("N"), (await endpoint.Read(endpoint.Alice, since: 140, known: known, knownStrip: moved)).Body);
        // Watched again: back to the first digest, and the rider comes unstripped.
        endpoint.AlicePlayed.Add(rider);
        var watched = await endpoint.Read(endpoint.Alice, since: 140, known: known, knownStrip: moved);
        Assert.Contains("Rider secret", watched.Body);
        Assert.Equal(state, StripState(watched.Body));
    }

    [Fact]
    public async Task GuardedEntriesAlwaysGoOnAReconcileWithoutAKnownFilterOrAMatchingDigest()
    {
        using var endpoint = RiderEndpoint(out var rider, out _);
        var fullBody = (await endpoint.Read(endpoint.Alice)).Body;
        var known = FilterRevision(fullBody);
        var state = StripState((await endpoint.Read(endpoint.Alice, since: 140, known: known)).Body)!;
        var riderKey = rider.ToString("N");

        // A reconcile (the client's filter is not the current one) re-sends every guarded entry.
        var reconcile = await endpoint.Read(endpoint.Alice, since: 140, known: "stale", knownStrip: state);
        Assert.NotNull(Visible(reconcile.Body));
        Assert.Contains(riderKey, Items(reconcile.Body).Keys);
        Assert.Equal(state, StripState(reconcile.Body));
        // No filter named, or a digest that is not the current one.
        Assert.Contains(riderKey, Items((await endpoint.Read(endpoint.Alice, since: 140, knownStrip: state)).Body).Keys);
        Assert.Contains(riderKey, Items((await endpoint.Read(endpoint.Alice, since: 140, known: known, knownStrip: "s1:00000000000000000000000000000000")).Body).Keys);
        Assert.Contains(riderKey, Items((await endpoint.Read(endpoint.Alice, since: 140, known: known, knownStrip: state.ToUpperInvariant())).Body).Keys);

        // Full and paged loads ignore it and state no digest: the same body (and validator) as without it.
        var full = await endpoint.Read(endpoint.Alice, knownStrip: state);
        Assert.Null(StripState(full.Body));
        Assert.Equal(Items(fullBody), Items(full.Body));
        Assert.Equal((await endpoint.Read(endpoint.Alice)).ETag, full.ETag);
        var page = await endpoint.Read(endpoint.Alice, limit: 100, knownStrip: state);
        Assert.Null(StripState(page.Body));
        Assert.Contains(riderKey, Items(page.Body).Keys);
        Assert.Equal((await endpoint.Read(endpoint.Alice, limit: 100)).ETag, page.ETag);
    }

    [Fact]
    public async Task AGuardedEntryTheDeltaAlsoNamesAsRemovedIsAlwaysSent()
    {
        // A key whose entry is older than its own removal stamp (never written so today; a snapshot here) is
        // named in `removed` while it is in the cache. The client keeps an id the items carry and drops one they
        // do not, so a named digest never leaves such a rider out.
        using var endpoint = RiderEndpoint(out var rider, out _, riderTombstone: 145);
        var known = FilterRevision((await endpoint.Read(endpoint.Alice)).Body);
        var first = await endpoint.Read(endpoint.Alice, since: 140, known: known);
        var state = StripState(first.Body);
        var riderKey = rider.ToString("N");
        Assert.Contains(riderKey, Removed(first.Body));
        var named = await endpoint.Read(endpoint.Alice, since: 140, known: known, knownStrip: state);
        Assert.Contains(riderKey, Removed(named.Body));
        Assert.Equal(Items(first.Body)[riderKey], Items(named.Body)[riderKey]);
        Assert.Equal(state, StripState(named.Body));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task UsersWithoutATagStripGetNoDigestAndTheSameDeltas(bool guardSomeoneElse)
    {
        using var endpoint = new Endpoint();
        endpoint.AliceAccess = [endpoint.First, endpoint.Episode];
        if (guardSomeoneElse)
        {
            // Spoiler Guard is on, but only Bob guards anything.
            endpoint.GuardSeries();
            endpoint.Fixture.Core.Manager.SaveUserConfiguration(endpoint.Alice.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, new UserSpoilerBlur());
            var bobState = new UserSpoilerBlur();
            bobState.Series[endpoint.SeriesId.ToString("N")] = new();
            endpoint.Fixture.Core.Manager.SaveUserConfiguration(endpoint.Bob.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, bobState);
        }

        var known = FilterRevision((await endpoint.Read(endpoint.Alice)).Body);
        var delta = await endpoint.Read(endpoint.Alice, since: 120, known: known);
        Assert.Null(StripState(delta.Body));
        Assert.Contains("Episode secret", delta.Body);
        var named = await endpoint.Read(endpoint.Alice, since: 120, known: known, knownStrip: "s1:00000000000000000000000000000000");
        Assert.Equal(delta.ETag, named.ETag);
        Assert.Equal(Items(delta.Body), Items(named.Body));
    }

    public static TheoryData<string> SerializerOptions() => new() { "host", "jellyfin", "pascal", "camel", "keys" };

    private static JsonSerializerOptions Options(string name) => name switch
    {
        "host" => new JsonSerializerOptions { PropertyNamingPolicy = null, DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull },
        "jellyfin" => Jellyfin.Extensions.Json.JsonDefaults.Options,
        "pascal" => Jellyfin.Extensions.Json.JsonDefaults.PascalCaseOptions,
        "camel" => Jellyfin.Extensions.Json.JsonDefaults.CamelCaseOptions,
        _ => new JsonSerializerOptions(Jellyfin.Extensions.Json.JsonDefaults.CamelCaseOptions)
        {
            DictionaryKeyPolicy = JsonNamingPolicy.CamelCase,
            Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        },
    };

    private static Dictionary<string, TagCacheEntry> SerializerItems() => new()
    {
        ["Guarded"] = new() { Type = "Episode", SeriesId = "s", Genres = ["Drama", "Ünïcode <&>"], LastUpdated = 100 },
        ["open"] = new() { Type = "Movie", CommunityRating = 7.25f, LastUpdated = 300, StreamData = new TagStreamData { Streams = [new TagMediaStream { Type = "Audio", Language = "jpn", Channels = 6 }] } },
        ["late"] = new() { Type = "Episode", SeriesId = "s", OfficialRating = "TV-14", LastUpdated = 250 },
        ["second"] = new() { Type = "Season", SeriesId = "s", SeasonNumber = 2, LastUpdated = 50 },
    };

    [Theory]
    [MemberData(nameof(SerializerOptions))]
    public void TheDeltaItemsAreWhatTheSerializerWritesUnlessTheClientHoldsTheRiders(string optionsName)
    {
        var options = Options(optionsName);
        var items = SerializerItems();
        string[] guarded = ["Guarded", "late", "second"];
        var expected = JsonSerializer.SerializeToUtf8Bytes(items, options);
        Assert.Equal(expected, TagCacheResponseBody.SerializeDeltaItems(options, items, guarded, null, 200, out var state, out var count).ToArray());
        Assert.Equal(items.Count, count);
        // A reconcile (no cursor to omit at) or a digest that is not the current one: everything, the same way.
        Assert.Equal(expected, TagCacheResponseBody.SerializeDeltaItems(options, items, guarded, state, null, out var again, out count).ToArray());
        Assert.Equal((state, items.Count), (again, count));
        Assert.Equal(expected, TagCacheResponseBody.SerializeDeltaItems(options, items, guarded, "s1:other", 200, out _, out _).ToArray());

        // The current digest at cursor 200: the guarded entries not updated since are left out, the rest is
        // exactly the serializer's output for the remaining entries, in the same order.
        var kept = new Dictionary<string, TagCacheEntry> { ["open"] = items["open"], ["late"] = items["late"] };
        Assert.Equal(JsonSerializer.SerializeToUtf8Bytes(kept, options), TagCacheResponseBody.SerializeDeltaItems(options, items, guarded, state, 200, out var held, out count).ToArray());
        Assert.Equal((state, 2), (held, count));
    }

    [Fact]
    public void TheRiderDigestCoversEveryGuardedEntrysBytesAndNothingElse()
    {
        static string Digest(Dictionary<string, TagCacheEntry> items, string[] guarded, string options = "host")
        {
            TagCacheResponseBody.SerializeDeltaItems(Options(options), items, guarded, null, null, out var state, out _);
            return state;
        }

        var items = SerializerItems();
        string[] guarded = ["Guarded", "late", "second"];
        var state = Digest(items, guarded);
        Assert.Matches("^s1:[0-9a-f]{32}$", state);
        // Not the order entries come in, nor unguarded entries.
        Assert.Equal(state, Digest(items.Reverse().ToDictionary(), guarded));
        items["open"].Genres = ["Changed"];
        Assert.Equal(state, Digest(items, guarded));
        // Any change to a guarded entry's bytes (a strip undone by a played change), or to the guarded set.
        items["second"].Genres = ["Revealed"];
        Assert.NotEqual(state, Digest(items, guarded));
        items["second"].Genres = null;
        Assert.Equal(state, Digest(items, guarded));
        Assert.NotEqual(state, Digest(items, ["Guarded", "late"]));
        Assert.NotEqual(state, Digest(items, ["Guarded", "late", "open", "second"]));
        // The bytes as sent: other serializer options make other bytes.
        Assert.NotEqual(state, Digest(items, guarded, "camel"));
    }

    /// <summary>The representative-episode scan (by sort name), which these tests leave empty.</summary>
    private static bool RepresentativeScan(InternalItemsQuery q) => q.OrderBy.Any(o => o.OrderBy == ItemSortBy.SortName);

    [Fact]
    public void TagDataSeriesFactsReadAFewEpisodesNotEveryOne()
    {
        using var endpoint = new Endpoint();
        var series = new Series { Id = endpoint.SeriesId, Name = "Long runner" };
        var episodes = Enumerable.Range(1, 20).SelectMany(s => Enumerable.Range(1, 25).Select(e => new Episode
        {
            Id = Guid.NewGuid(), Name = $"S{s}E{e}", ParentIndexNumber = s, IndexNumber = e, SeriesId = series.Id, SeasonId = Guid.NewGuid(),
            PremiereDate = new DateTime(2000 + s, 1, 1).AddDays(e * 7), DateCreated = new DateTime(2020, 1, 1).AddDays(s * 30 + e),
        })).ToArray();
        var fake = new EpisodeQueryFake(episodes);
        endpoint.Library.Setup(x => x.GetItemById<BaseItem>(series.Id, It.IsAny<User>())).Returns(series);
        endpoint.Library.Setup(x => x.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => q.User == endpoint.Alice && q.ParentId == series.Id && !RepresentativeScan(q) ? fake.List(q) : []);
        endpoint.SignIn(endpoint.Alice);
        var ok = Assert.IsType<OkObjectResult>(ApiAssetTests.SiblingOf<JeMediaTagsController>(endpoint.Controller).GetTagData(Guid.Empty, [series.Id.ToString()], latestEpisode: true).GetAwaiter().GetResult());
        using var json = JsonDocument.Parse(JsonSerializer.Serialize(ok.Value));
        var item = json.RootElement.GetProperty("Items")[0];
        Assert.Equal(new DateTimeOffset(2020, 1, 1, 0, 0, 0, TimeSpan.Zero).AddDays(20 * 30 + 25).ToUnixTimeMilliseconds(), item.GetProperty("LatestEpisodeAdded").GetInt64());
        Assert.Equal(20, item.GetProperty("LatestEpisodeIndex").GetProperty("Season").GetInt32());
        Assert.Equal(25, item.GetProperty("LatestEpisodeIndex").GetProperty("Episode").GetInt32());
        Assert.True(item.GetProperty("LatestEpisodeIndex").GetProperty("IsLast").GetBoolean());
        Assert.Equal(20, item.GetProperty("SeasonPremiere").GetProperty("Season").GetInt32());
        // 500 episodes in the series; the facts read one capped page and a few sorted ones.
        Assert.InRange(fake.Materialised, 1, StatusTagsEpisodeLookup.SmallContainer + 40);
    }

    // ─── The lean form (lean=true, Services/TagCacheLeanWire.cs) ─────────────

    /// <summary>
    /// tests/fixtures/tag-cache-lean-wire.json: production-shaped entries (as the default form writes them) and
    /// the lean form of each; the frontend renders both and requires identical output.
    /// </summary>
    private static (Dictionary<string, TagCacheEntry> Entries, JsonObject Default, JsonObject Lean) LeanWireFixture()
    {
        using var resource = typeof(PerfRound2TagCacheResponseTests).Assembly.GetManifestResourceStream("TagCacheLeanWire.json")!;
        var root = JsonNode.Parse(resource)!.AsObject();
        var defaults = root["entries"]!.AsObject();
        return (JsonSerializer.Deserialize<Dictionary<string, TagCacheEntry>>(defaults.ToJsonString())!, defaults, root["lean"]!.AsObject());
    }

    /// <summary>The endpoint with the fixture entries, all of them visible to Alice (with her First movie).</summary>
    private static Endpoint LeanWireEndpoint(out JsonObject defaults, out JsonObject lean)
    {
        var fixture = LeanWireFixture();
        var endpoint = new Endpoint(_ => fixture.Entries);
        endpoint.AliceAccess = [endpoint.First, .. fixture.Entries.Keys.Select(Guid.Parse)];
        (defaults, lean) = (fixture.Default, fixture.Lean);
        return endpoint;
    }

    private static JsonObject ItemsOf(string body) => JsonNode.Parse(body)!["items"]!.AsObject();

    /// <summary>The body around `items`, without the per-request servedAt (and, when asked, without the per-form stripState).</summary>
    private static string EnvelopeOf(string body, bool withoutStripState = false)
    {
        var root = JsonNode.Parse(body)!.AsObject();
        root.Remove("items");
        root.Remove("servedAt");
        if (withoutStripState) root.Remove("stripState");
        return root.ToJsonString();
    }

    /// <summary>
    /// The lean form as docs/advanced/api.md states it, applied to a default-form entry (the oracle for
    /// entries outside the fixture): no subtitle streams; in a stream no IsHearingImpaired, IsInterlaced only
    /// when true, Language only on audio, CodecTag only on video.
    /// </summary>
    private static JsonNode LeanOf(JsonNode entry)
    {
        var copy = entry.DeepClone();
        if (copy["StreamData"]?["Streams"] is JsonArray streams)
        {
            for (var i = streams.Count - 1; i >= 0; i--)
            {
                if (streams[i] is not JsonObject stream) continue;
                var type = (string?)stream["Type"];
                if (type == "Subtitle")
                {
                    streams.RemoveAt(i);
                    continue;
                }

                stream.Remove("IsHearingImpaired");
                if (stream["IsInterlaced"]?.GetValue<bool>() != true) stream.Remove("IsInterlaced");
                if (type != "Audio") stream.Remove("Language");
                if (type != "Video") stream.Remove("CodecTag");
            }
        }

        return copy;
    }

    [Theory]
    [InlineData("full")]
    [InlineData("paged")]
    [InlineData("delta")]
    [InlineData("reconcile")]
    public async Task LeanResponsesLeaveOutOnlyTheStreamFactsNoWebReaderUses(string path)
    {
        using var endpoint = LeanWireEndpoint(out var defaults, out var leanForms);
        Task<(int Status, string ETag, string Body)> Read(bool lean) => path switch
        {
            "full" => endpoint.Read(endpoint.Alice, lean: lean),
            "paged" => endpoint.Read(endpoint.Alice, limit: 100, lean: lean),
            "delta" => endpoint.Read(endpoint.Alice, since: 100, lean: lean),
            _ => endpoint.Read(endpoint.Alice, since: 100, known: "stale", lean: lean),
        };
        var full = await Read(false);
        var lean = await Read(true);
        Assert.Equal(200, full.Status);
        Assert.Equal(200, lean.Status);
        var fullItems = ItemsOf(full.Body);
        var leanItems = ItemsOf(lean.Body);
        Assert.Equal(fullItems.Select(p => p.Key).Order(StringComparer.Ordinal), leanItems.Select(p => p.Key).Order(StringComparer.Ordinal));
        foreach (var (key, expected) in defaults)
        {
            // The default form is the stored entry, field for field and in order; the lean form is the
            // fixture's (which the renderers are held to), and no field gained a null.
            Assert.Equal(expected!.ToJsonString(), fullItems[key]!.ToJsonString());
            Assert.Equal(leanForms[key]!.ToJsonString(), leanItems[key]!.ToJsonString());
        }

        foreach (var (key, entry) in fullItems) Assert.Equal(LeanOf(entry!).ToJsonString(), leanItems[key]!.ToJsonString());
        Assert.Contains("\"Type\":\"Subtitle\"", full.Body);
        Assert.DoesNotContain("\"Type\":\"Subtitle\"", lean.Body);
        Assert.DoesNotContain("IsHearingImpaired", lean.Body);
        Assert.DoesNotContain(":null", lean.Body);
        // A stream list that held only subtitles stays a list.
        Assert.Equal("[]", leanItems["a1000000000000000000000000000002"]!["StreamData"]!["Streams"]!.ToJsonString());
        // The version, cursor, filter revisions, count and visible ids are the same; only the items differ.
        Assert.Equal(EnvelopeOf(full.Body), EnvelopeOf(lean.Body));
        Assert.True(lean.Body.Length < full.Body.Length);
    }

    [Fact]
    public async Task TheSharedCopyIsKeptPerFormAndEachFormRevalidatesOnItsOwn()
    {
        using var endpoint = LeanWireEndpoint(out _, out _);
        static string Text(TagCachePieces pieces) => System.Text.Encoding.UTF8.GetString(pieces.ToArray());

        var full = await endpoint.Read(endpoint.Alice);
        Assert.True(endpoint.Cache.TryGetSerializedItems(endpoint.Alice, false, out _, out _, out _, out var fullBytes, out _, out _));
        Assert.Contains("\"Type\":\"Subtitle\"", Text(fullBytes));
        Assert.False(endpoint.Cache.TryGetSerializedItems(endpoint.Alice, true, out _, out _, out _, out _, out _, out var shareable));
        Assert.True(shareable, "a miss for the lean form, not an unstable state");

        var lean = await endpoint.Read(endpoint.Alice, lean: true);
        Assert.True(endpoint.Cache.TryGetSerializedItems(endpoint.Alice, true, out _, out _, out _, out var leanBytes, out _, out _));
        Assert.DoesNotContain("\"Type\":\"Subtitle\"", Text(leanBytes));
        // Storing the lean copy kept the default one, and neither form is answered with the other.
        Assert.True(endpoint.Cache.TryGetSerializedItems(endpoint.Alice, out _, out _, out _, out fullBytes, out _, out _));
        Assert.Contains("\"Type\":\"Subtitle\"", Text(fullBytes));
        var fullAgain = await endpoint.Read(endpoint.Alice);
        var leanAgain = await endpoint.Read(endpoint.Alice, lean: true);
        Assert.Equal(ItemsOf(full.Body).ToJsonString(), ItemsOf(fullAgain.Body).ToJsonString());
        Assert.Equal(ItemsOf(lean.Body).ToJsonString(), ItemsOf(leanAgain.Body).ToJsonString());
        Assert.Contains("\"Type\":\"Subtitle\"", fullAgain.Body);
        Assert.DoesNotContain("\"Type\":\"Subtitle\"", leanAgain.Body);

        // Each form has its own validator: a 304 only for the form it came from.
        Assert.NotEqual(full.ETag, lean.ETag);
        Assert.Equal(full.ETag, fullAgain.ETag);
        Assert.Equal(lean.ETag, leanAgain.ETag);
        Assert.Equal(304, (await endpoint.Read(endpoint.Alice, validator: full.ETag)).Status);
        Assert.Equal(304, (await endpoint.Read(endpoint.Alice, validator: lean.ETag, lean: true)).Status);
        var crossed = await endpoint.Read(endpoint.Alice, validator: lean.ETag);
        Assert.Equal(200, crossed.Status);
        Assert.Contains("\"Type\":\"Subtitle\"", crossed.Body);
        Assert.Equal(200, (await endpoint.Read(endpoint.Alice, validator: full.ETag, lean: true)).Status);
        Assert.Equal(304, (await endpoint.Read(endpoint.Alice, since: 100, validator: (await endpoint.Read(endpoint.Alice, since: 100, lean: true)).ETag, lean: true)).Status);
    }

    [Fact]
    public async Task EachFormKeepsItsOwnValidatorWhereBothFormsWriteTheSameBytes()
    {
        // Nothing changed since 200: both forms answer the same empty delta byte for byte (servedAt aside),
        // yet a validator revalidates only the form it came from.
        using var endpoint = LeanWireEndpoint(out _, out _);
        var full = await endpoint.Read(endpoint.Alice, since: 200);
        var lean = await endpoint.Read(endpoint.Alice, since: 200, lean: true);
        AssertEmptyDelta(full.Body);
        AssertEmptyDelta(lean.Body);
        static string WithoutServedAt(string body) => System.Text.RegularExpressions.Regex.Replace(body, ",\"servedAt\":[0-9]+", "");
        Assert.Equal(WithoutServedAt(full.Body), WithoutServedAt(lean.Body));

        // The default form's validator is still the hash of its body alone (what clients already hold).
        Assert.Equal("\"" + Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(WithoutServedAt(full.Body)))) + "\"", full.ETag);
        Assert.NotEqual(full.ETag, lean.ETag);
        Assert.Equal(304, (await endpoint.Read(endpoint.Alice, since: 200, validator: full.ETag)).Status);
        Assert.Equal(304, (await endpoint.Read(endpoint.Alice, since: 200, validator: lean.ETag, lean: true)).Status);
        Assert.Equal(200, (await endpoint.Read(endpoint.Alice, since: 200, validator: full.ETag, lean: true)).Status);
        Assert.Equal(200, (await endpoint.Read(endpoint.Alice, since: 200, validator: lean.ETag)).Status);
    }

    [Theory]
    [InlineData(null)]
    [InlineData(100L)]
    public async Task TheLeanFormOfASpoilerSanitisedEntryKeepsItsRoleAndRevision(long? since)
    {
        // Title replacement sanitises a guarded episode's streams (no titles, the commentary marked
        // secondary); the lean form of that is the sanitised entry minus exactly the lean omissions.
        var guarded = Guid.NewGuid();
        var movie = LeanWireFixture().Entries["a1000000000000000000000000000001"];
        using var endpoint = new Endpoint(e => new()
        {
            [guarded.ToString("N")] = new() { Type = "Episode", SeriesId = e.SeriesId.ToString("N"), Genres = ["Drama"], StreamData = movie.StreamData, LastUpdated = 120 },
        });
        endpoint.AliceAccess = [endpoint.First, guarded];
        var config = endpoint.Fixture.Plugin.Configuration;
        config.SpoilerBlurEnabled = true;
        config.SpoilerReplaceTitle = true;
        config.SpoilerStripTags = false;
        config.SpoilerStripRatings = false;
        config.SpoilerStripOverview = false;
        var state = new UserSpoilerBlur();
        state.Series[endpoint.SeriesId.ToString("N")] = new();
        endpoint.Fixture.Core.Manager.SaveUserConfiguration(endpoint.Alice.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);

        var full = await endpoint.Read(endpoint.Alice, since: since);
        var lean = await endpoint.Read(endpoint.Alice, since: since, lean: true);
        var fullEntry = ItemsOf(full.Body)[guarded.ToString("N")]!;
        var leanEntry = ItemsOf(lean.Body)[guarded.ToString("N")]!;
        var streams = fullEntry["StreamData"]!["Streams"]!.AsArray();
        Assert.Contains(streams, s => (string?)s!["Role"] == "secondary");
        Assert.Contains(streams, s => (string?)s!["Type"] == "Subtitle");
        Assert.DoesNotContain("DisplayTitle", fullEntry.ToJsonString());
        Assert.Equal(LeanOf(fullEntry).ToJsonString(), leanEntry.ToJsonString());
        Assert.Contains("\"Role\":\"secondary\"", leanEntry.ToJsonString());
        Assert.Contains("\"Revision\":\"0f1e2d3c4b5a\"", leanEntry.ToJsonString());
        // A delta's Spoiler Guard rider digest (stripState) is over the guarded entries' bytes as each form
        // sends them, so it is per form: each client names back the digest of the bytes it holds. The rest of
        // the envelope is the same.
        Assert.Equal(EnvelopeOf(full.Body, withoutStripState: true), EnvelopeOf(lean.Body, withoutStripState: true));
        if (since == null)
        {
            Assert.Equal(EnvelopeOf(full.Body), EnvelopeOf(lean.Body));
        }
        else
        {
            Assert.NotNull(StripState(full.Body));
            Assert.NotNull(StripState(lean.Body));
            Assert.NotEqual(StripState(full.Body), StripState(lean.Body));
        }
    }

    [Fact]
    public async Task AFacetOnlyRepublishReachesAPlainDeltaAsTheWholeEntry()
    {
        // Turning the Logos group on republishes the movie with its logos only (RefreshLogos). A delta that does
        // not ask for facet patches carries the whole entry, every other field included, and no patches.
        using var endpoint = new Endpoint();
        var full = await endpoint.Read(endpoint.Alice);
        var movie = new TagCacheSubtitleLanguagesTests.Movie { Id = endpoint.First, Name = "First", Studios = ["First Studio"] };
        endpoint.Library.Setup(x => x.GetItemById(movie.Id)).Returns(movie);
        endpoint.Library.Setup(x => x.GetItemById<BaseItem>(movie.Id)).Returns(movie);
        endpoint.Library.Setup(x => x.GetItemList(It.Is<InternalItemsQuery>(q => q.ItemIds.Contains(movie.Id)))).Returns([movie]);
        endpoint.Fixture.Plugin.Configuration.LogoTagsEnabled = true;
        endpoint.Cache.OnLogoSettingsChanged();
        await endpoint.Cache.LogoWorkQueue.WaitAsync(Until.Hang);

        var delta = await endpoint.Read(endpoint.Alice, since: 200, known: FilterRevision(full.Body));
        using var json = JsonDocument.Parse(delta.Body);
        Assert.False(json.RootElement.TryGetProperty("facets", out _));
        Assert.False(json.RootElement.TryGetProperty("facetFloor", out _));
        var entry = json.RootElement.GetProperty("items").GetProperty(endpoint.First.ToString("N"));
        Assert.Equal("First secret", entry.GetProperty("Genres")[0].GetString());
        Assert.Equal("Movie", entry.GetProperty("Type").GetString());
        Assert.Equal("First Studio", entry.GetProperty("Logos")[0].GetProperty("name").GetString());
        Assert.True(entry.GetProperty("LastUpdated").GetInt64() > 200);
        Assert.Equal(1, json.RootElement.GetProperty("count").GetInt32());
    }

    [Fact]
    public async Task AFilmThatIsAnotherVersionOfOneKeepsItsLogosWhenTheyAreRepublished()
    {
        // Jellyfin leaves such a film out of every query, also one that names it, but finds it by its id. A TV app's
        // Continue Watching lists the version that was started, and its poster takes the entry by that id.
        using var endpoint = new Endpoint();
        var version = new TagCacheSubtitleLanguagesTests.Movie { Id = endpoint.First, Name = "First", Studios = ["First Studio"] };
        endpoint.Library.Setup(x => x.GetItemById(version.Id)).Returns(version);
        endpoint.Library.Setup(x => x.GetItemById<BaseItem>(version.Id)).Returns(version);
        endpoint.Library.Setup(x => x.GetItemList(It.IsAny<InternalItemsQuery>())).Returns([]);
        endpoint.Fixture.Plugin.Configuration.LogoTagsEnabled = true;
        endpoint.Cache.OnLogoSettingsChanged();
        await endpoint.Cache.LogoWorkQueue.WaitAsync(Until.Hang);

        Assert.True(endpoint.Cache.TryGetEntry(version.Id, out var entry));
        Assert.Equal("First Studio", Assert.Single(entry!.Logos!).Name);
    }

    [Fact]
    public void EveryEntryFieldButItsStampIsContent()
    {
        // The no-op guard and every republish compare entries with ContentEquals: a change to any one field is a change.
        foreach (var property in ContentProperties())
        {
            var changed = new TagCacheEntry();
            property.SetValue(changed, SampleValue(property.PropertyType));
            Assert.False(TagCacheEntry.ContentEquals(new TagCacheEntry(), changed), property.Name);
            Assert.True(TagCacheEntry.ContentEquals(changed, changed.Clone()), property.Name);
        }
    }

    /// <summary>Every TagCacheEntry property that is content: all but its stamps (LastUpdated and server-only ones).</summary>
    internal static IEnumerable<System.Reflection.PropertyInfo> ContentProperties() => typeof(TagCacheEntry).GetProperties(System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.Public)
        .Where(p => p.CanWrite && p.Name != nameof(TagCacheEntry.LastUpdated) && !Attribute.IsDefined(p, typeof(JsonIgnoreAttribute)));

    /// <summary>A non-null value of the property type that differs from an unset one.</summary>
    internal static object SampleValue(Type type)
    {
        if (type == typeof(string)) return "x";
        if (type == typeof(string[])) return new[] { "x" };
        if (type == typeof(TagLogo[])) return new[] { new TagLogo { Kind = "studio", Name = "x" } };
        if (type == typeof(TagScenes)) return new TagScenes(true, false);
        var underlying = Nullable.GetUnderlyingType(type);
        if (underlying != null) return Convert.ChangeType(1, underlying, System.Globalization.CultureInfo.InvariantCulture);
        return Activator.CreateInstance(type)!;
    }

    [Fact]
    public async Task ALeanFacetDeltaForASpoilerGuardUserCarriesPatchesBesideItsPerFormRiderDigest()
    {
        // Three items on one delta: the lean form (#7), facet patches (#11) and the rider digest (#17), as the web
        // client asks for them (lean=true&facets=1&knownStrip=). The guarded delta returns early, and it still
        // writes the patches; the digest is over the lean bytes, so naming it back leaves the unchanged rider out.
        var rider = Guid.NewGuid();
        using var endpoint = new Endpoint(e => new()
        {
            [rider.ToString("N")] = new()
            {
                Type = "Episode", SeriesId = e.SeriesId.ToString("N"), Genres = ["Rider secret"], LastUpdated = 130,
                StreamData = new TagStreamData { RunTimeTicks = 42, ItemName = "Rider title", Streams = [new TagMediaStream { Type = "Video", Codec = "hevc", Height = 2160, Width = 3840 }, new TagMediaStream { Type = "Subtitle", Codec = "srt", Language = "eng" }] },
            },
        });
        endpoint.AliceAccess = [endpoint.First, endpoint.Episode, rider];
        endpoint.GuardSeries();
        endpoint.AlicePlayed.Add(rider);
        var known = FilterRevision((await endpoint.Read(endpoint.Alice, lean: true)).Body);
        // A facet-only republish of the open movie after the cursor, as RefreshLogos stores one.
        var cache = (System.Collections.Concurrent.ConcurrentDictionary<string, TagCacheEntry>)typeof(TagCacheService)
            .GetField("_cache", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.GetValue(endpoint.Cache)!;
        var logos = cache[endpoint.First.ToString("N")].Clone();
        logos.Logos = [new TagLogo { Kind = "studio", Name = "First Studio" }];
        logos.LastUpdated = 300;
        endpoint.Cache.PutEntry(endpoint.First, logos);
        static JsonNode? PatchOf(string body, Guid id) => JsonNode.Parse(body)!["facets"]?[id.ToString("N")];

        var first = await endpoint.Read(endpoint.Alice, since: 140, known: known, lean: true, facets: 1);
        var state = StripState(first.Body);
        Assert.NotNull(state);
        Assert.Equal(new[] { endpoint.Episode, rider }.Select(id => id.ToString("N")).Order(StringComparer.Ordinal), Items(first.Body).Keys.Order(StringComparer.Ordinal));
        Assert.Equal("First Studio", (string?)PatchOf(first.Body, endpoint.First)?["Logos"]?[0]?["name"]);
        Assert.DoesNotContain("Subtitle", first.Body);

        // Named back: the rider stays out, the patch and the changed guarded episode still come, under the same digest.
        var held = await endpoint.Read(endpoint.Alice, since: 140, known: known, lean: true, facets: 1, knownStrip: state);
        Assert.Equal(new[] { endpoint.Episode.ToString("N") }, Items(held.Body).Keys.ToArray());
        Assert.NotNull(PatchOf(held.Body, endpoint.First));
        Assert.Equal(state, StripState(held.Body));
        Assert.DoesNotContain("Episode secret", held.Body);

        // The default form's digest is over other bytes (the subtitle stream), so it never vouches for the lean copy.
        var defaultState = StripState((await endpoint.Read(endpoint.Alice, since: 140, known: known, facets: 1)).Body);
        Assert.NotEqual(state, defaultState);
        Assert.Contains(rider.ToString("N"), Items((await endpoint.Read(endpoint.Alice, since: 140, known: known, lean: true, facets: 1, knownStrip: defaultState)).Body).Keys);
    }

    [Fact]
    public async Task ALeanFirstReadOfAnIdleCacheWakesItAndAnswersInTheLeanForm()
    {
        // The idle cache (#1) and the lean form (#7): the web client's first read of an idle cache asks lean=true. It
        // waits for the wake and gets the lean body a live cache gives; a default read after it still gets the default.
        var fixture = LeanWireFixture();
        string live, liveDefault;
        var always = new Endpoint(_ => fixture.Entries);
        using (always)
        {
            always.AliceAccess = [always.First, .. fixture.Entries.Keys.Select(Guid.Parse)];
            live = (await always.Read(always.Alice, lean: true)).Body;
            liveDefault = (await always.Read(always.Alice)).Body;
        }

        Assert.NotEqual(Cached(live).Items, Cached(liveDefault).Items);
        using var endpoint = new Endpoint(_ => fixture.Entries, idle: true, sameIdsAs: always);
        endpoint.AliceAccess = [endpoint.First, .. fixture.Entries.Keys.Select(Guid.Parse)];
        Assert.True(endpoint.Cache.IsIdle);
        var first = await endpoint.Read(endpoint.Alice, lean: true);
        Assert.Equal(200, first.Status);
        Assert.False(endpoint.Cache.IsIdle);
        Assert.Equal(Cached(live), Cached(first.Body));
        Assert.Equal(Cached(liveDefault), Cached((await endpoint.Read(endpoint.Alice)).Body));
    }
}
