using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Serialization;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using MediaBrowser.Model.Querying;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using SkiaSharp;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags.Rendering;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags.Resolution;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using static JE.Tests.Features.SpoilerGuard.PrivacySpoilerCollectionScopeTests;

namespace JE.Tests.Features.SpoilerGuard;

/// <summary>
/// The movie collection scope of <see cref="PrivacySpoilerCollectionScopeTests"/> on the tag paths that resolve many
/// movies in one request: the tag-cache strip, GET /tag-cache (full load, paged load, delta riders), POST /tag-data
/// and native poster tags. Each request looks an opted collection up at most once, not once per movie, and no further
/// down the opted list than its movies need.
/// </summary>
[Collection("Plugin singleton")]
public class PrivacySpoilerTagScopeTests
{
    internal static PluginConfiguration StripTagsConfig() => new() { SpoilerBlurEnabled = true, SpoilerStripTags = true };

    internal static User NewViewer() => new("viewer", "default", "default") { Id = Guid.NewGuid() };

    private static (SpoilerUserResolver Resolver, SpoilerTagDataStripper Stripper) Create(CoreFixture core, CollectionLibrary library)
    {
        var resolver = new SpoilerUserResolver(core.Manager, library.Library.Object, core.Logger, null!);
        return (resolver, SeriesProgressFake.Stripper(library.Library.Object, Mock.Of<IUserDataManager>(), resolver));
    }

    private static Dictionary<string, TagCacheEntry> Entries(IEnumerable<BaseItem> movies)
        => movies.ToDictionary(m => m.Id.ToString("N"), m => new TagCacheEntry { Type = m.GetBaseItemKind().ToString(), Genres = ["Secret"], OfficialRating = m.OfficialRating, LastUpdated = 100 });

    private static bool Stripped(TagCacheEntry entry) => entry.Genres is { Length: 0 };

    [Fact]
    public void TheTagCacheStripGuardsExactlyTheUnwatchedMoviesOfOptedCollections()
    {
        using var core = new CoreFixture();
        using var library = new CollectionLibrary();
        var movies = library.AddMovies(60);
        var opted = library.AddBox(movies[..10]);
        var overlapping = library.AddBox(movies[5..20]);
        library.AddBox(movies[20..30]); // not opted
        var state = Opt(opted, overlapping);
        state.Movies[movies[30].Id.ToString("N")] = new();
        library.Played.Add(movies[3].Id);
        library.Played.Add(movies[12].Id);
        var guarded = Enumerable.Range(0, 20).Append(30).ToHashSet();
        var (_, stripper) = Create(core, library);
        var policy = SpoilerTagDataStripper.CreatePolicy(StripTagsConfig(), state)!;
        var user = NewViewer();
        var expectedKeys = string.Join(',', guarded.Select(i => movies[i].Id.ToString("N")).Order(StringComparer.Ordinal));
        for (var pass = 0; pass < 2; pass++)
        {
            var items = Entries(movies);
            var shared = new Dictionary<string, TagCacheEntry>(items);
            var fingerprint = stripper.StripTagCache(policy, user, items);
            Assert.EndsWith("|" + expectedKeys, fingerprint);
            for (var i = 0; i < movies.Length; i++)
            {
                var key = movies[i].Id.ToString("N");
                var strip = guarded.Contains(i) && i is not (3 or 12);
                Assert.Equal(strip, Stripped(items[key]));
                if (!strip) Assert.Same(shared[key], items[key]);
                Assert.Equal(["Secret"], shared[key].Genres!); // the shared entry is never mutated
            }
        }
    }

    [Fact]
    public void AnUnreadableCollectionFailsOnlyTheMoviesItsLookupReachesAndIsRetriedLater()
    {
        using var core = new CoreFixture();
        using var library = new CollectionLibrary();
        var (early, hidden, later) = (library.AddMovie(), library.AddMovie(), library.AddMovie());
        var first = library.AddBox(early);
        var unreadable = library.AddBox();
        var last = library.AddBox(later);
        library.Break(unreadable.Id);
        var state = Opt(first, unreadable, last);
        var (resolver, stripper) = Create(core, library);
        var items = Entries([early, hidden, later]);
        stripper.StripTagCache(SpoilerTagDataStripper.CreatePolicy(StripTagsConfig(), state)!, NewViewer(), items);
        // Found before the unreadable collection: guarded. The others' lookups fail: unknown, so their tags stay
        // hidden too (the scope endpoint reports them as unknown), exactly as one lookup per movie does.
        Assert.True(Stripped(items[early.Id.ToString("N")]));
        Assert.True(Stripped(items[hidden.Id.ToString("N")]));
        Assert.True(Stripped(items[later.Id.ToString("N")]));
        Assert.True(resolver.TryGetMovieScope(state, early.Id, out var earlyInScope) && earlyInScope);
        Assert.False(resolver.TryGetMovieScope(state, later.Id, out _));
        // Failures are not remembered: once the collection reads again, so does the answer.
        library.Break(unreadable.Id, broken: false);
        Assert.True(resolver.TryGetMovieScope(state, later.Id, out var laterInScope) && laterInScope);
        Assert.True(resolver.TryGetMovieScope(state, hidden.Id, out var hiddenInScope) && !hiddenInScope);
        items = Entries([early, hidden, later]);
        stripper.StripTagCache(SpoilerTagDataStripper.CreatePolicy(StripTagsConfig(), state)!, NewViewer(), items);
        Assert.Equal([true, false, true], new[] { early, hidden, later }.Select(m => Stripped(items[m.Id.ToString("N")])));
    }

    [Fact]
    public void ATagCacheStripLooksEachOptedCollectionUpOnce()
    {
        using var core = new CoreFixture();
        using var library = new CollectionLibrary();
        var movies = library.AddMovies(300);
        var boxes = new[] { library.AddBox(movies[..20]), library.AddBox(movies[20..40]), library.AddBox([.. movies[40..60], movies[0]]) };
        var state = Opt(boxes);
        var (resolver, stripper) = Create(core, library);
        var items = Entries(movies);
        var before = library.CollectionLookups;
        stripper.StripTagCache(SpoilerTagDataStripper.CreatePolicy(StripTagsConfig(), state)!, NewViewer(), items);
        Assert.Equal(boxes.Length, library.CollectionLookups - before);
        for (var i = 0; i < movies.Length; i++) Assert.Equal(i < 60, Stripped(items[movies[i].Id.ToString("N")]));
        // The single-movie paths (image filter, scope endpoint) answer from the memo the walk filled.
        var afterWalk = library.CollectionLookups;
        for (var i = 0; i < movies.Length; i++) Assert.Equal(i < 60, resolver.IsMovieInSpoilerScope(state, movies[i].Id));
        Assert.Equal(boxes[0].Id, resolver.FindOptedInCollectionForMovie(state, movies[0].Id));
        Assert.Equal(afterWalk, library.CollectionLookups);
    }

    [Fact]
    public void OverSixtyFourOptedCollectionsAreLookedUpOncePerRequest()
    {
        // Sets this large are never memoised, so every request reads them again, but once, not per movie.
        using var core = new CoreFixture();
        using var library = new CollectionLibrary();
        var movies = library.AddMovies(100);
        var boxes = Enumerable.Range(0, 70).Select(i => library.AddBox(movies[i])).ToArray();
        var state = Opt(boxes);
        var (_, stripper) = Create(core, library);
        var policy = SpoilerTagDataStripper.CreatePolicy(StripTagsConfig(), state)!;
        for (var request = 0; request < 2; request++)
        {
            var items = Entries(movies);
            var before = library.CollectionLookups;
            stripper.StripTagCache(policy, NewViewer(), items);
            Assert.Equal(boxes.Length, library.CollectionLookups - before);
            for (var i = 0; i < movies.Length; i++) Assert.Equal(i < 70, Stripped(items[movies[i].Id.ToString("N")]));
        }
    }

    /// <summary>The whole answer of POST /tag-data. A plain video and an episode ask Jellyfin's own services for their files.</summary>
    private static JsonElement AnswerOf(Endpoint endpoint, params Guid[] ids)
    {
        endpoint.SignIn();
        var (recordings, sources, segments) = (Video.RecordingsManager, BaseItem.MediaSourceManager, BaseItem.MediaSegmentManager);
        var media = new Mock<IMediaSourceManager> { DefaultValue = DefaultValue.Empty };
        (Video.RecordingsManager, BaseItem.MediaSourceManager, BaseItem.MediaSegmentManager) = (Mock.Of<MediaBrowser.Controller.LiveTv.IRecordingsManager>(), media.Object, Mock.Of<MediaBrowser.Controller.MediaSegments.IMediaSegmentManager>());
        try
        {
            return JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(endpoint.Controller.GetTagData(endpoint.Viewer.Id, ids.Select(id => id.ToString()).ToArray()).GetAwaiter().GetResult()).Value);
        }
        finally
        {
            (Video.RecordingsManager, BaseItem.MediaSourceManager, BaseItem.MediaSegmentManager) = (recordings, sources, segments);
        }
    }

    // The browser keeps what it was told of a title. A watched mark, or a film that joins a guarded collection, changes what
    // is hidden of it, and the strip revision does not say so.
    [Fact]
    public void ATagDataBatchNamesTheTitlesWhoseTagsCanBeHiddenOrShownLater()
    {
        using var library = new CollectionLibrary();
        var (film, other) = (library.AddMovie(), library.AddMovie());
        var show = library.Add(new Series { Id = Guid.NewGuid(), Name = "Show" });
        var season = library.Add(new Season { Id = Guid.NewGuid(), SeriesId = show.Id, IndexNumber = 2, Name = "Season 2" });
        var episode = library.Add(new Episode { Id = Guid.NewGuid(), SeriesId = show.Id, SeasonId = season.Id, ParentIndexNumber = 2, IndexNumber = 1, Name = "One" });
        BaseItem[] all = [film, other, show, season, episode];
        Guid[] ToConfirm(UserSpoilerBlur state)
        {
            using var endpoint = new Endpoint(library, [film, other], state);
            var sent = AnswerOf(endpoint, all.Select(item => item.Id).ToArray());
            Assert.Equal(all.Length, sent.GetProperty("Items").GetArrayLength());
            return sent.GetProperty("Confirm").EnumerateArray().Select(id => id.GetGuid()).Order().ToArray();
        }

        Assert.Empty(ToConfirm(new UserSpoilerBlur()));
        // A guarded show's own tags are hidden whatever was watched.
        var guarded = new UserSpoilerBlur();
        guarded.Movies[film.Id.ToString("N")] = new();
        guarded.Series[show.Id.ToString("N")] = new();
        Assert.Equal(new[] { film.Id, season.Id, episode.Id }.Order(), ToConfirm(guarded));
        // The other film may be put into the collection at any time.
        Assert.Equal(new[] { film.Id, other.Id }.Order(), ToConfirm(Opt(library.AddBox(film))));
    }

    // POST /tag-data takes any id: the second file of a split film is a plain video with the film's genres and paths.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void TheTagDataOfAFurtherFileIsWithheldLikeItsFilms(bool guarded)
    {
        using var library = new CollectionLibrary();
        var film = library.AddMovie();
        var part = new Video { Id = Guid.NewGuid(), OwnerId = film.Id, Name = "Movie - part2", Path = "/media/Secret - part2.mkv", Genres = ["Secret"], CommunityRating = 9 };
        library.Library.Setup(l => l.GetItemById<BaseItem>(part.Id, It.IsAny<User>())).Returns(part);
        var state = new UserSpoilerBlur();
        if (guarded) state.Movies[film.Id.ToString("N")] = new();
        using var endpoint = new Endpoint(library, [film], state);
        var sent = AnswerOf(endpoint, part.Id).GetProperty("Items")[0];

        Assert.Equal(part.Id, sent.GetProperty("Id").GetGuid());
        if (guarded) Assert.Equal(["Id", "Type"], sent.EnumerateObject().Select(field => field.Name).Order());
        else Assert.Equal("Secret", sent.GetProperty("Genres")[0].GetString());
    }

    // A daily show's episodes and unsorted specials have no season or episode number to be named by.
    [Theory]
    [InlineData("Episode", 1, 4, "Season 1, Episode 4")]
    [InlineData("Episode", null, null, "Spoiler Guard activated")]
    [InlineData("Episode", 2, null, "Spoiler Guard activated")]
    [InlineData("Season", null, null, "Spoiler Guard activated")]
    public void TheTagDataOfAGuardedEpisodeOrSeasonNamesItAsEveryListDoes(string kind, int? season, int? number, string name)
    {
        using var library = new CollectionLibrary();
        var series = Guid.NewGuid();
        BaseItem item = kind == "Season" ? new Season { SeriesId = series } : new Episode { SeriesId = series };
        (item.Id, item.ParentIndexNumber, item.IndexNumber, item.Name) = (Guid.NewGuid(), season, number, "The hero dies");
        library.Add(item);
        var state = new UserSpoilerBlur();
        state.Series[series.ToString("N")] = new();
        using var endpoint = new Endpoint(library, [], state);
        endpoint.SignIn();
        var sent = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(endpoint.Controller.GetTagData(endpoint.Viewer.Id, [item.Id.ToString()]).GetAwaiter().GetResult()).Value).GetProperty("Items")[0];
        Assert.Equal(name, sent.GetProperty("Name").GetString());
    }

    /// <summary>GET /tag-cache and POST /tag-data over a real TagCacheService for one viewer guarding collections.</summary>
    private sealed class Endpoint : IDisposable
    {
        public readonly ApiPluginFixture Fixture = new();
        public readonly User Viewer = NewViewer();
        public readonly TagCacheService Cache;
        public readonly JeMediaTagsController Controller;
        private readonly ServiceProvider _provider;

        public Endpoint(CollectionLibrary library, IEnumerable<BaseItem> movies, UserSpoilerBlur state)
        {
            var config = Fixture.Plugin.Configuration;
            config.TagCacheServerMode = true;
            config.ShowUserReviews = false;
            config.SpoilerBlurEnabled = true;
            config.SpoilerStripTags = true;
            var users = new Mock<IUserManager>();
            users.Setup(x => x.GetUserById(Viewer.Id)).Returns(Viewer);
            Directory.CreateDirectory(Fixture.Core.ConfigRoot);
            File.WriteAllText(Path.Combine(Fixture.Core.ConfigRoot, "tag-cache.json"), JsonSerializer.Serialize(new
            {
                SchemaVersion = TagCacheService.CurrentCacheSchemaVersion, Version = 9, LastModified = 200,
                Items = Entries(movies),
            }));
            Cache = new TagCacheService(library.Library.Object, Fixture.Core.Paths.Object, Mock.Of<ILocalizationManager>(), Fixture.Core.Logger, new MatroskaLanguageCache(Fixture.Core.Paths.Object, Fixture.Core.Logger));
            Cache.LoadFromDisk();
            var services = new ServiceCollection();
            services.AddLogging();
            services.AddControllers().AddJsonOptions(options =>
            {
                options.JsonSerializerOptions.PropertyNamingPolicy = null;
                options.JsonSerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull;
            });
            _provider = services.BuildServiceProvider();
            var resolver = new SpoilerUserResolver(Fixture.Core.Manager, library.Library.Object, Fixture.Core.Logger, null!);
            var userData = Mock.Of<IUserDataManager>();
            Controller = ApiAssetTests.SiblingOf<JeMediaTagsController>(ApiAssetTests.Controller(Fixture.Core, users.Object, Cache, library.Library.Object, userData, Fixture.Core.Manager, resolver,
                SeriesProgressFake.Stripper(library.Library.Object, userData, resolver)));
            Fixture.Core.Manager.SaveUserConfiguration(Viewer.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        }

        public void SignIn() => Controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext { RequestServices = _provider, User = PrivacyPolicyTests.Principal(Viewer.Id) },
        };

        /// <summary>One GET /tag-cache: its entries' raw JSON by key and its filter revision.</summary>
        public async Task<(Dictionary<string, string> Items, string FilterRevision, string? Next)> Read(long? since = null, string? after = null, int? limit = null)
        {
            SignIn();
            var http = Controller.HttpContext;
            http.Request.Method = "GET";
            http.Request.Headers.Accept = "application/json";
            using var stream = new MemoryStream();
            http.Response.Body = stream;
            var result = await Controller.GetTagCache(Viewer.Id, since, null, after, limit);
            await result.ExecuteResultAsync(new ActionContext(http, new RouteData(), new ActionDescriptor()));
            Assert.Equal(200, http.Response.StatusCode);
            using var json = JsonDocument.Parse(stream.ToArray());
            var root = json.RootElement;
            return (root.GetProperty("items").EnumerateObject().ToDictionary(p => p.Name, p => p.Value.GetRawText()),
                root.GetProperty("filterRevision").GetString()!,
                root.TryGetProperty("next", out var next) ? next.GetString() : null);
        }

        public void Dispose()
        {
            Cache.Dispose();
            _provider.Dispose();
            Fixture.Dispose();
        }
    }

    [Fact]
    public async Task TagCacheLoadsPagesAndDeltasStripExactlyTheOptedCollectionsMovies()
    {
        using var library = new CollectionLibrary();
        var movies = library.AddMovies(250);
        var state = Opt(library.AddBox(movies[..30]), library.AddBox(movies[20..50]));
        state.Movies[movies[60].Id.ToString("N")] = new();
        library.Played.Add(movies[7].Id);
        using var endpoint = new Endpoint(library, movies, state);
        var guarded = Enumerable.Range(0, 50).Append(60).Select(i => movies[i].Id.ToString("N")).ToHashSet();
        var stripped = guarded.Where(key => key != movies[7].Id.ToString("N")).ToHashSet();
        var full = await endpoint.Read();
        Assert.Equal(movies.Length, full.Items.Count);
        foreach (var (key, entry) in full.Items) Assert.Equal(stripped.Contains(key), !entry.Contains("Secret", StringComparison.Ordinal));
        // A delta with nothing changed carries exactly the guarded entries, stripped the same way.
        var delta = await endpoint.Read(since: 150);
        Assert.Equal(guarded.Order(StringComparer.Ordinal), delta.Items.Keys.Order(StringComparer.Ordinal));
        foreach (var (key, entry) in delta.Items) Assert.Equal(full.Items[key], entry);
        Assert.Equal(full.FilterRevision, delta.FilterRevision);
        // Pages hold the same entries under the same filter revision.
        var paged = new Dictionary<string, string>();
        string? after = null;
        do
        {
            var page = await endpoint.Read(after: after, limit: 100);
            Assert.Equal(full.FilterRevision, page.FilterRevision);
            foreach (var (key, entry) in page.Items) paged.Add(key, entry);
            after = page.Next;
        }
        while (after != null);
        Assert.Equal(full.Items.OrderBy(p => p.Key, StringComparer.Ordinal), paged.OrderBy(p => p.Key, StringComparer.Ordinal));
    }

    [Fact]
    public async Task ATagCacheDeltaLooksEachOptedCollectionUpOnce()
    {
        // The delta walks every entry for its guarded riders, then strips them: one request, so one
        // resolution of the opted collections serves both walks.
        using var library = new CollectionLibrary();
        var movies = library.AddMovies(400);
        var boxes = new[] { library.AddBox(movies[..25]), library.AddBox(movies[25..50]), library.AddBox(movies[50..75]), library.AddBox(movies[75..100]) };
        using var endpoint = new Endpoint(library, movies, Opt(boxes));
        var before = library.CollectionLookups;
        var delta = await endpoint.Read(since: 150);
        Assert.Equal(boxes.Length, library.CollectionLookups - before);
        Assert.Equal(movies[..100].Select(m => m.Id.ToString("N")).Order(StringComparer.Ordinal), delta.Items.Keys.Order(StringComparer.Ordinal));
        Assert.All(delta.Items.Values, entry => Assert.DoesNotContain("Secret", entry, StringComparison.Ordinal));
    }

    /// <summary>
    /// An episode Jellyfin has listed and not read in yet: it names no series, only the folder it lies in does. Its own age
    /// rating is not the one of its series.
    /// </summary>
    private static (Season Season, Episode Episode, UserSpoilerBlur Guard) NotReadIn(CollectionLibrary library)
    {
        var series = library.Add(new Series { Id = Guid.NewGuid(), OfficialRating = "TV-PG" });
        var season = library.Add(new Season { Id = Guid.NewGuid(), ParentId = series.Id, OfficialRating = "TV-MA" });
        var episode = library.Add(new Episode { Id = Guid.NewGuid(), ParentId = season.Id, OfficialRating = "TV-MA" });
        var guard = new UserSpoilerBlur();
        guard.Series[series.Id.ToString("N")] = new();
        return (season, episode, guard);
    }

    [Fact]
    public async Task TheTagCacheHidesTheAgeRatingOfANewEpisodeBeforeItsSeriesIsKnown()
    {
        using var library = new CollectionLibrary();
        var (season, episode, guard) = NotReadIn(library);
        var (otherSeason, other, _) = NotReadIn(library);
        using var endpoint = new Endpoint(library, [season, episode, otherSeason, other], guard);
        var sent = (await endpoint.Read()).Items;
        var shown = new BaseItem[] { season, episode, otherSeason, other }.Select(item => sent[item.Id.ToString("N")].Contains("TV-MA", StringComparison.Ordinal));
        Assert.Equal([false, false, true, true], shown);
    }

    private static Dictionary<Guid, JsonElement> TagData(Endpoint endpoint, IEnumerable<BaseItem> movies)
    {
        endpoint.SignIn();
        var ok = Assert.IsType<OkObjectResult>(endpoint.Controller.GetTagData(Guid.Empty, movies.Select(m => m.Id.ToString()).ToArray()).GetAwaiter().GetResult());
        using var json = JsonDocument.Parse(JsonSerializer.Serialize(ok.Value));
        return json.RootElement.GetProperty("Items").EnumerateArray().ToDictionary(i => i.GetProperty("Id").GetGuid(), i => i.Clone());
    }

    [Fact]
    public void ATagDataBatchStubsTheOptedCollectionsUnwatchedMoviesAndLooksEachCollectionUpOnce()
    {
        using var library = new CollectionLibrary();
        var movies = library.AddMovies(60);
        var boxes = new[] { library.AddBox(movies[..15]), library.AddBox(movies[10..30]) };
        using var endpoint = new Endpoint(library, movies, Opt(boxes));
        var before = library.CollectionLookups;
        var items = TagData(endpoint, movies);
        Assert.Equal(boxes.Length, library.CollectionLookups - before);
        Assert.Equal(movies.Length, items.Count);
        for (var i = 0; i < movies.Length; i++)
        {
            var genres = items[movies[i].Id].GetProperty("Genres").EnumerateArray().Select(g => g.GetString()).ToArray();
            Assert.Equal(i < 30 ? [] : ["Secret"], genres);
        }
    }

    /// <summary>
    /// The identity-tag filter around one action returning <paramref name="value"/> to a native client with native
    /// poster tags on: the viewer's posters get variant tokens, minted spoiler scoped when the owner is guarded.
    /// With <paramref name="stripFields"/> the field-strip filter (default strip toggles) runs inside it on the same request,
    /// as the server registers them, so it strips the response before the posters are stamped.
    /// </summary>
    private static async Task StampNativePosters(CollectionLibrary library, User viewer, UserSpoilerBlur state, object value, bool stripFields = false)
    {
        using var plugin = new ApiPluginFixture();
        var config = plugin.Plugin.Configuration;
        config.SpoilerBlurEnabled = true;
        config.NativePosterTagsEnabled = true;
        config.NativePosterTagsWebClientNames = "";
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(viewer.Id)).Returns(viewer);
        plugin.Core.Manager.SaveUserConfiguration(viewer.Id.ToString("N"), "settings.json", new JellyfinEnhancedUserSettings { QualityTagsEnabled = true });
        plugin.Core.Manager.SaveUserConfiguration(viewer.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        var identity = new SpoilerIdentityService(users.Object, plugin.Core.Logger, plugin.Core.Paths.Object);
        var identities = new RequestIdentityService(Mock.Of<ISessionManager>(), users.Object, identity, plugin.Core.Logger);
        var resolver = new SpoilerUserResolver(plugin.Core.Manager, library.Library.Object, plugin.Core.Logger, identities);
        var userCache = new PosterTagUserCache(users.Object);
        using var settings = new PosterTagSettingsProvider(plugin.Core.Manager, userCache);
        using var cache = new TagCacheService(library.Library.Object, plugin.Core.Paths.Object, Mock.Of<ILocalizationManager>(), plugin.Core.Logger, new MatroskaLanguageCache(plugin.Core.Paths.Object, plugin.Core.Logger));
        using var data = new PosterTagDataProvider(cache, library.Library.Object, null!, null!, null!, plugin.Core.Logger);
        var stamper = new NativePosterTagStamper(new NativeClientPolicy(), settings, PosterTagVariantToken.CreateForPath(Path.Combine(plugin.Core.Root, "native-key"), _ => { }),
            data, identity, resolver, SeriesProgressFake.Stripper(library.Library.Object, Mock.Of<IUserDataManager>(), resolver), userCache, library.Library.Object);
        var filter = new SpoilerIdentityTagFilter(identity, resolver, stamper);
        var userData = new Mock<IUserDataManager>();
        using var next = SeriesProgressFake.Service(library.Library.Object, users.Object, userData.Object, plugin.Core.Logger);
        var strip = new SpoilerFieldStripFilter(resolver, library.Library.Object, users.Object, userData.Object, next, new UserIdentityCache(users.Object));
        try
        {
            var http = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", viewer.Id.ToString()), new Claim("Jellyfin-Client", "Jellyfin for Android TV")], "Test")),
            };
            var descriptor = new ActionDescriptor { RouteValues = new Dictionary<string, string?> { ["controller"] = "Items", ["action"] = "GetItems" } };
            var context = new ActionContext(http, new RouteData(), descriptor, new ModelStateDictionary());
            var executing = new ActionExecutingContext(context, [], new Dictionary<string, object?>(), new object());
            var result = new ObjectResult(value);
            ActionExecutionDelegate action = () => Task.FromResult(new ActionExecutedContext(context, [], new object()) { Result = result });
            if (stripFields)
            {
                var inner = action;
                action = async () =>
                {
                    ActionExecutedContext? executed = null;
                    await strip.OnActionExecutionAsync(executing, async () => executed = await inner());
                    return executed!;
                };
            }
            await filter.OnActionExecutionAsync(executing, action);
        }
        finally
        {
            SpoilerUserResolver.InvalidateUser(viewer.Id.ToString("N"));
        }
    }

    private static BaseItemDto Poster(BaseItem movie) => new()
    {
        Id = movie.Id, Type = BaseItemKind.Movie, Name = "Movie",
        ImageTags = new() { [ImageType.Primary] = "primary", [ImageType.Thumb] = "thumb" },
    };

    /// <summary>Whether both of the poster's images were minted, and whether as spoiler scoped (null when not minted).</summary>
    private static bool? ScopedPoster(BaseItemDto dto)
    {
        var flags = new[] { ImageType.Primary, ImageType.Thumb }.Select(type =>
            PosterTagVariantToken.TryParse(ImageTagDecoration.GetVariant(dto.ImageTags[type]), out var variant)
                ? variant.Flags.HasFlag(PosterTagVariantFlags.SpoilerScoped) : (bool?)null).Distinct().ToArray();
        return flags.Length == 1 ? flags[0] : null;
    }

    [Fact]
    public async Task NativePostersAreScopedByTheOptedCollectionsLookedUpOncePerResponse()
    {
        using var library = new CollectionLibrary();
        var movies = library.AddMovies(120);
        var boxes = new[] { library.AddBox(movies[..10]), library.AddBox(movies[10..30]) };
        var dtos = movies.Select(Poster).ToArray();
        var before = library.CollectionLookups;
        await StampNativePosters(library, NewViewer(), Opt(boxes), new QueryResult<BaseItemDto> { Items = dtos, TotalRecordCount = dtos.Length });
        Assert.Equal(boxes.Length, library.CollectionLookups - before);
        Assert.Equal(Enumerable.Range(0, movies.Length).Select(i => (bool?)(i < 30)), dtos.Select(ScopedPoster));
    }

    [Fact]
    public async Task TheNativePosterOfANewEpisodeIsScopedBeforeItsSeriesIsKnown()
    {
        using var library = new CollectionLibrary();
        var (_, episode, guard) = NotReadIn(library);
        var dto = Poster(episode);
        dto.Type = BaseItemKind.Episode;
        await StampNativePosters(library, NewViewer(), guard, dto);
        Assert.Equal((bool?)true, ScopedPoster(dto));
    }

    // The address was made before the series was guarded, so only the title itself says that it is.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task TheDrawnPosterOfANewEpisodeIsGuardedBeforeItsSeriesIsKnown(bool hideRatings)
    {
        using var library = new CollectionLibrary();
        var (_, episode, guard) = NotReadIn(library);
        using var endpoint = new Endpoint(library, [episode], guard);
        var (core, viewer) = (endpoint.Fixture.Core, endpoint.Viewer);
        var config = endpoint.Fixture.Plugin.Configuration;
        config.NativePosterTagsEnabled = config.AgeRatingTagsEnabled = true;
        config.SpoilerStripRatings = hideRatings;
        config.SpoilerStripTags = config.SpoilerReplaceTitle = config.SpoilerStripOverview = false;
        core.Manager.SaveUserConfiguration(viewer.Id.ToString("N"), "settings.json", new JellyfinEnhancedUserSettings { AgeRatingTagsEnabled = true, TagLayoutSettingsVersion = 1, TagLayout = "corners" });
        var users = Mock.Of<IUserManager>(u => u.GetUserById(viewer.Id) == viewer);
        var userCache = new PosterTagUserCache(users);
        using var settings = new PosterTagSettingsProvider(core.Manager, userCache);
        var identity = new RequestIdentityService(Mock.Of<ISessionManager>(), users, null!, core.Logger);
        using var resolver = new SpoilerUserResolver(core.Manager, library.Library.Object, core.Logger, identity);
        var stripper = SeriesProgressFake.Stripper(library.Library.Object, Mock.Of<IUserDataManager>(), resolver);
        using var data = new PosterTagDataProvider(endpoint.Cache, library.Library.Object, stripper, resolver, new PosterTagReviewRatings(core.Manager, userCache, core.Logger), core.Logger);
        using var renderer = new PosterTagRenderer();
        using var services = new ServiceCollection().AddSingleton(renderer).AddSingleton(new PosterTagStatusProvider(null!, data, library.Library.Object)).BuildServiceProvider();
        var composites = CompositeImageCache.Create(null, 1 << 24, 0, 1, TimeSpan.FromSeconds(1), _ => { });
        var tokens = PosterTagVariantToken.CreateForPath(Path.Combine(core.Root, "native-key"), _ => { });
        var filter = new PosterTagImageFilter(identity, settings, tokens, data, new PosterTagComposer(data, composites, services), resolver, stripper, library.Library.Object, userCache, core.Logger);
        var address = "base-jet" + tokens.Mint(viewer.Id, episode.Id, settings.Get(viewer.Id).DigestAt(TimeProvider.System.GetUtcNow()), PosterTagComposer.PixelVersion, PosterTagVariantFlags.None, data.GetPinnedDataHash(episode.Id, viewer));
        using var bitmap = new SKBitmap(640, 360);
        using var plain = bitmap.Encode(SKEncodedImageFormat.Jpeg, 100);
        endpoint.SignIn();
        var http = endpoint.Controller.HttpContext;
        http.Request.Method = "GET";
        var action = new ActionContext(http, new RouteData(), new ActionDescriptor { RouteValues = new Dictionary<string, string?> { ["controller"] = "Image", ["action"] = "GetItemImage" } });
        var asked = new ActionExecutingContext(action, [], new Dictionary<string, object?> { ["itemId"] = episode.Id, ["imageType"] = "Primary", ["tag"] = address }, new object());
        var answer = new ActionExecutedContext(action, [], new object()) { Result = new FileContentResult(plain.ToArray(), "image/jpeg") };
        await filter.OnActionExecutionAsync(asked, () => Task.FromResult(answer));
        var untouched = Assert.IsType<FileContentResult>(answer.Result).FileContents.AsSpan().SequenceEqual(plain.AsSpan());
        Assert.Equal((hideRatings, true), (untouched, http.Response.Headers.CacheControl.ToString().Contains("no-store", StringComparison.Ordinal)));
    }

    [Fact]
    public async Task PastSixtyFourOptedCollectionsANativePosterLooksUpNoFurtherThanItsMovieNeeds()
    {
        // Never memoised, and a poster asks about its movie for both its Primary and its Thumb image.
        using var library = new CollectionLibrary();
        var movies = library.AddMovies(71);
        var boxes = Enumerable.Range(0, 70).Select(i => library.AddBox(movies[i])).ToArray();
        var state = Opt(boxes);
        foreach (var (movie, lookups, scoped) in new[] { (movies[0], 1, true), (movies[70], 70, false) })
        {
            var dto = Poster(movie);
            var before = library.CollectionLookups;
            await StampNativePosters(library, NewViewer(), state, dto);
            Assert.Equal(lookups, library.CollectionLookups - before);
            Assert.Equal((bool?)scoped, ScopedPoster(dto));
        }
    }

    [Fact]
    public async Task PastSixtyFourOptedCollectionsTheFieldStripAndThePosterStamperShareOneRequestsLookups()
    {
        // Nothing is memoised past 64 opted collections, so the field strip and the native poster stamper, which
        // both resolve every movie of a native client's list, read each collection once between them.
        using var library = new CollectionLibrary();
        var movies = library.AddMovies(71);
        var boxes = Enumerable.Range(0, 70).Select(i => library.AddBox(movies[i])).ToArray();
        var shown = new[] { movies[0], movies[70] };
        var dtos = shown.Select(m =>
        {
            var dto = Poster(m);
            dto.Overview = "Secret plot";
            dto.UserData = new UserItemDataDto { Key = "test", Played = false };
            return dto;
        }).ToArray();
        var before = library.CollectionLookups;
        await StampNativePosters(library, NewViewer(), Opt(boxes), new QueryResult<BaseItemDto> { Items = dtos, TotalRecordCount = dtos.Length }, stripFields: true);
        Assert.Equal(boxes.Length, library.CollectionLookups - before);
        // The first collection's movie is stripped and its posters minted spoiler scoped; the other movie neither.
        Assert.Equal([true, false], dtos.Select(d => d.Overview != "Secret plot"));
        Assert.Equal(new bool?[] { true, false }, dtos.Select(ScopedPoster));
    }
}
