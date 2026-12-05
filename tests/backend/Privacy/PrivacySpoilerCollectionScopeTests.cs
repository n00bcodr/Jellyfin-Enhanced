using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Serialization;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Controllers;
using Jellyfin.Plugin.JellyfinEnhanced.Helpers;
using Jellyfin.Plugin.JellyfinEnhanced.Model;
using Jellyfin.Plugin.JellyfinEnhanced.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Services.PosterTags;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using MediaBrowser.Model.Querying;
using MediaBrowser.Model.Search;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using BoxSet = MediaBrowser.Controller.Entities.Movies.BoxSet;
using Movie = JE.Tests.TagCacheSubtitleLanguagesTests.Movie;

namespace JE.Tests;

/// <summary>
/// Spoiler Guard's movie collection scope (a movie is guarded when a collection the user opted in holds it) on
/// the paths that resolve many movies in one request: the tag-cache strip, GET /tag-cache (full load, paged
/// load, delta riders), POST /tag-data, the field-strip filter's lists and native poster tags. The answers are
/// the per-movie rule's: the first opted collection in key order wins, keys that are not collections are skipped,
/// a failed lookup is reported and never cached. Each request looks an opted collection up at most once, not once
/// per movie, and no further down the opted list than its movies need (every lookup resolves the collection's
/// linked children, a library query per collection on 12).
/// </summary>
[Collection("Plugin singleton")]
public class PrivacySpoilerCollectionScopeTests
{
    /// <summary>
    /// Movies and BoxSets behind one library mock, which is also the static one linked children resolve through.
    /// Counts collection lookups and answers the played-state and access queries.
    /// </summary>
    internal sealed class CollectionLibrary : IDisposable
    {
        private readonly ILibraryManager? _previous = BaseItem.LibraryManager;
        private readonly Dictionary<Guid, BaseItem> _items = new();
        private readonly HashSet<Guid> _boxes = new();
        private readonly HashSet<Guid> _broken = new();

        public CollectionLibrary()
        {
            Library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) =>
                _broken.Contains(id) ? throw new InvalidOperationException("fixture: unreadable collection") : _items.GetValueOrDefault(id));
            Library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<User>())).Returns((Guid id, User? _) => _items.GetValueOrDefault(id));
            // 10.11 resolves linked children one by one through GetItemById; 12 batches them through GetItemList(ItemIds).
            Library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
                (IReadOnlyList<BaseItem>)q.ItemIds.Where(_items.ContainsKey).Select(id => _items[id]).ToList());
            Library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
                q.IsPlayed == true ? q.ItemIds.Where(Played.Contains).ToArray() : Access.ToArray());
            BaseItem.LibraryManager = Library.Object;
        }

        public Mock<ILibraryManager> Library { get; } = new();

        /// <summary>Items the user has played.</summary>
        public HashSet<Guid> Played { get; } = new();

        /// <summary>Items the user's access query returns.</summary>
        public List<Guid> Access { get; } = new();

        /// <summary>Collection lookups so far: each one precedes a linked-children resolution.</summary>
        public int CollectionLookups => Library.Invocations.Count(i => i.Method.Name == nameof(ILibraryManager.GetItemById)
            && !i.Method.IsGenericMethod && i.Arguments.Count == 1 && i.Arguments[0] is Guid id && _boxes.Contains(id));

        public Movie AddMovie()
        {
            var movie = new Movie { Id = Guid.NewGuid(), Name = "Movie", Overview = "Secret plot", Genres = ["Secret"], Tags = ["Secret tag"] };
            _items[movie.Id] = movie;
            Access.Add(movie.Id);
            return movie;
        }

        public Movie[] AddMovies(int count) => Enumerable.Range(0, count).Select(_ => AddMovie()).ToArray();

        public BoxSet AddBox(params BaseItem[] members)
        {
            var box = new BoxSet { Id = Guid.NewGuid(), Name = "Collection", LinkedChildren = members.Select(m => new LinkedChild { ItemId = m.Id }).ToArray() };
            _items[box.Id] = box;
            _boxes.Add(box.Id);
            return box;
        }

        /// <summary>Adds <paramref name="member"/> to <paramref name="box"/> and reports the edit as Jellyfin does (the collection's ItemUpdated).</summary>
        public void AddToBox(BoxSet box, BaseItem member)
        {
            box.LinkedChildren = [.. box.LinkedChildren, new LinkedChild { ItemId = member.Id }];
            Library.Raise(l => l.ItemUpdated += null, Library.Object, new ItemChangeEventArgs { Item = box });
        }

        /// <summary>Makes looking the item up throw (true) or work again (false).</summary>
        public void Break(Guid id, bool broken = true)
        {
            if (broken) _broken.Add(id); else _broken.Remove(id);
        }

        public void Dispose() => BaseItem.LibraryManager = _previous!;
    }

    internal static UserSpoilerBlur Opt(params BoxSet[] boxes)
    {
        var state = new UserSpoilerBlur();
        foreach (var box in boxes) state.Collections[box.Id.ToString("N")] = new();
        return state;
    }

    internal static PluginConfiguration StripTagsConfig() => new() { SpoilerBlurEnabled = true, SpoilerStripTags = true };

    internal static User NewViewer() => new("viewer", "default", "default") { Id = Guid.NewGuid() };

    private static (SpoilerUserResolver Resolver, SpoilerTagDataStripper Stripper) Create(CoreFixture core, CollectionLibrary library)
    {
        var resolver = new SpoilerUserResolver(core.Manager, library.Library.Object, core.Logger, null!);
        return (resolver, new SpoilerTagDataStripper(library.Library.Object, Mock.Of<IUserDataManager>(), resolver));
    }

    private static Dictionary<string, TagCacheEntry> Entries(IEnumerable<BaseItem> movies)
        => movies.ToDictionary(m => m.Id.ToString("N"), _ => new TagCacheEntry { Type = "Movie", Genres = ["Secret"], LastUpdated = 100 });

    private static bool Stripped(TagCacheEntry entry) => entry.Genres is { Length: 0 };

    [Fact]
    public void TheFirstOptedCollectionInKeyOrderHoldsAMovieAndEverythingElseStaysOutOfScope()
    {
        using var core = new CoreFixture();
        using var library = new CollectionLibrary();
        var (alone, shared, later, outside, direct, notACollection) = (library.AddMovie(), library.AddMovie(), library.AddMovie(), library.AddMovie(), library.AddMovie(), library.AddMovie());
        var first = library.AddBox(alone, shared);
        var second = library.AddBox(shared, later);
        var state = new UserSpoilerBlur();
        state.Collections["not-a-guid"] = new();
        state.Collections[notACollection.Id.ToString("N")] = new();
        // Opted before `first`, so it is the collection that holds `shared`.
        state.Collections[second.Id.ToString("N")] = new();
        state.Collections[first.Id.ToString("N")] = new();
        state.Movies[direct.Id.ToString("N")] = new();
        var (resolver, _) = Create(core, library);
        // The second pass answers from the memo the first one filled.
        for (var pass = 0; pass < 2; pass++)
        {
            Assert.Equal(first.Id, resolver.FindOptedInCollectionForMovie(state, alone.Id));
            Assert.Equal(second.Id, resolver.FindOptedInCollectionForMovie(state, shared.Id));
            Assert.Equal(second.Id, resolver.FindOptedInCollectionForMovie(state, later.Id));
            Assert.Null(resolver.FindOptedInCollectionForMovie(state, outside.Id));
            Assert.Null(resolver.FindOptedInCollectionForMovie(state, direct.Id));
            Assert.Null(resolver.FindOptedInCollectionForMovie(state, Guid.Empty));
            Assert.True(resolver.IsMovieInSpoilerScope(state, direct.Id));
            Assert.True(resolver.IsMovieInSpoilerScope(state, later.Id));
            Assert.False(resolver.IsMovieInSpoilerScope(state, outside.Id));
            Assert.True(resolver.TryGetMovieScope(state, shared.Id, out var sharedInScope) && sharedInScope);
            Assert.True(resolver.TryGetMovieScope(state, outside.Id, out var outsideInScope) && !outsideInScope);
        }
    }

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
        // Found before the unreadable collection: guarded. The others' lookups fail, which the tag strip reads
        // as not guarded (the scope endpoint reports them as unknown), exactly as one lookup per movie does.
        Assert.True(Stripped(items[early.Id.ToString("N")]));
        Assert.False(Stripped(items[hidden.Id.ToString("N")]));
        Assert.False(Stripped(items[later.Id.ToString("N")]));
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

    /// <summary>GET /tag-cache and POST /tag-data over a real TagCacheService for one viewer guarding collections.</summary>
    private sealed class Endpoint : IDisposable
    {
        public readonly ApiPluginFixture Fixture = new();
        public readonly User Viewer = NewViewer();
        public readonly TagCacheService Cache;
        public readonly JellyfinEnhancedController Controller;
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
            Controller = ApiAssetTests.Controller(Fixture.Core, users.Object, Cache, library.Library.Object, userData, Fixture.Core.Manager, resolver,
                new SpoilerTagDataStripper(library.Library.Object, userData, resolver));
            Fixture.Core.Manager.SaveUserConfiguration(Viewer.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        }

        public void SignIn() => Controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext { RequestServices = _provider, User = global::JellyfinEnhanced.Tests.PrivacyPolicyTests.Principal(Viewer.Id) },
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

    private static Dictionary<Guid, JsonElement> TagData(Endpoint endpoint, IEnumerable<BaseItem> movies)
    {
        endpoint.SignIn();
        var ok = Assert.IsType<OkObjectResult>(endpoint.Controller.GetTagData(Guid.Empty, movies.Select(m => m.Id.ToString()).ToArray()));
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

    /// <summary>The field-strip filter around one action returning <paramref name="value"/> for the viewer; returns the result's value.</summary>
    private static async Task<object?> StripFields(CollectionLibrary library, Guid viewer, UserSpoilerBlur state, object value, string controller = "Items", string action = "GetItems")
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.SpoilerBlurEnabled = true;
        plugin.Plugin.Configuration.SpoilerStripTags = true;
        var users = new Mock<IUserManager>();
        var data = new Mock<IUserDataManager>();
        var identities = new RequestIdentityService(Mock.Of<ISessionManager>(), users.Object,
            new SpoilerIdentityService(users.Object, plugin.Core.Logger), plugin.Core.Logger);
        var resolver = new SpoilerUserResolver(plugin.Core.Manager, library.Library.Object, plugin.Core.Logger, identities);
        using var next = new SpoilerNextUnwatchedService(library.Library.Object, users.Object, data.Object, plugin.Core.Logger);
        var filter = new SpoilerFieldStripFilter(resolver, library.Library.Object, users.Object, data.Object, next);
        plugin.Core.Manager.SaveUserConfiguration(viewer.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        try
        {
            var http = new DefaultHttpContext { User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", viewer.ToString())], "Test")) };
            var descriptor = new ActionDescriptor { RouteValues = new Dictionary<string, string?> { ["controller"] = controller, ["action"] = action } };
            var context = new ActionContext(http, new RouteData(), descriptor, new ModelStateDictionary());
            var result = new ObjectResult(value);
            await filter.OnActionExecutionAsync(new ActionExecutingContext(context, [], new Dictionary<string, object?>(), new object()),
                () => Task.FromResult(new ActionExecutedContext(context, [], new object()) { Result = result }));
            return result.Value;
        }
        finally
        {
            SpoilerUserResolver.InvalidateUser(viewer.ToString("N"));
        }
    }

    private static BaseItemDto Dto(BaseItem movie, bool played = false) => new()
    {
        Id = movie.Id, Type = BaseItemKind.Movie, Name = "Movie", Overview = "Secret plot", Tags = ["Secret tag"],
        UserData = new UserItemDataDto { Key = "test", Played = played },
    };

    [Fact]
    public async Task TheFieldStripFilterStripsTheOptedCollectionsUnwatchedMoviesAndLooksEachCollectionUpOnce()
    {
        using var library = new CollectionLibrary();
        var movies = library.AddMovies(80);
        var boxes = new[] { library.AddBox(movies[..20]), library.AddBox(movies[15..40]) };
        var dtos = movies.Select((m, i) => Dto(m, played: i == 5)).ToArray();
        var before = library.CollectionLookups;
        await StripFields(library, Guid.NewGuid(), Opt(boxes), new QueryResult<BaseItemDto> { Items = dtos, TotalRecordCount = dtos.Length });
        Assert.Equal(boxes.Length, library.CollectionLookups - before);
        for (var i = 0; i < dtos.Length; i++)
        {
            var strip = i < 40 && i != 5;
            Assert.Equal(strip, dtos[i].Overview != "Secret plot");
            Assert.Equal(strip ? [] : ["Secret tag"], dtos[i].Tags);
        }
    }

    [Fact]
    public async Task TheFieldStripFilterTreatsListsSearchHintsAndSingleItemsAlike()
    {
        using var library = new CollectionLibrary();
        var movies = library.AddMovies(6);
        var state = Opt(library.AddBox(movies[0], movies[1]), library.AddBox(movies[1], movies[2]));
        var viewer = Guid.NewGuid();
        // A lazy list (GetLatestMedia: the filter strips a materialised copy and returns it), a list,
        // recommendation rows, a single item (GetItem) and search hints.
        var latest = await StripFields(library, viewer, state, movies.Select(m => Dto(m)), "UserLibrary", "GetLatestMedia");
        Assert.Equal([true, true, true, false, false, false], Assert.IsAssignableFrom<IEnumerable<BaseItemDto>>(latest).Select(d => d.Overview != "Secret plot"));
        var list = movies.Select(m => Dto(m)).ToList();
        await StripFields(library, viewer, state, list, "Library", "GetSimilarMovies");
        Assert.Equal([true, true, true, false, false, false], list.Select(d => d.Overview != "Secret plot"));
        var rows = new[] { new RecommendationDto { Items = movies[..3].Select(m => Dto(m)).ToArray() }, new RecommendationDto { Items = movies[3..].Select(m => Dto(m)).ToArray() } };
        await StripFields(library, viewer, state, rows, "Movies", "GetMovieRecommendations");
        Assert.Equal([true, true, true, false, false, false], rows.SelectMany(r => r.Items).Select(d => d.Overview != "Secret plot"));
        var single = Dto(movies[2]);
        await StripFields(library, viewer, state, single, "UserLibrary", "GetItem");
        Assert.NotEqual("Secret plot", single.Overview);
        var hints = new SearchHintResult(movies.Select(m => new SearchHint { Id = m.Id, Type = BaseItemKind.Movie, Name = "Movie", MatchedTerm = "Secret" }).ToArray(), movies.Length);
        await StripFields(library, viewer, state, hints, "Search", "GetSearchHints");
        Assert.Equal(["", "", "", "Secret", "Secret", "Secret"], hints.SearchHints.Select(h => h.MatchedTerm ?? ""));
    }

    /// <summary>A response's items, handed out in order, with <paramref name="between"/> run before the second: an edit landing mid-response.</summary>
    private sealed class EditedMidResponse(Action between, params BaseItemDto[] items) : IReadOnlyList<BaseItemDto>
    {
        public int Count => items.Length;

        public BaseItemDto this[int index] => items[index];

        public IEnumerator<BaseItemDto> GetEnumerator()
        {
            for (var i = 0; i < items.Length; i++)
            {
                if (i == 1) between();
                yield return items[i];
            }
        }

        System.Collections.IEnumerator System.Collections.IEnumerable.GetEnumerator() => GetEnumerator();
    }

    [Theory]
    [InlineData(2)]
    [InlineData(70)]
    public async Task AMovieAddedToAnOptedCollectionWhileAPageIsStrippedIsStrippedToo(int opted)
    {
        // The page reads the opted collection for its first movie; an administrator then adds the second movie to
        // it before the page gets there. Memoised (<= 64 opted) or not, the second movie is stripped like the
        // first, and a lookup afterwards (the image filter, the scope endpoint) agrees.
        using var core = new CoreFixture();
        using var library = new CollectionLibrary();
        var (first, added) = (library.AddMovie(), library.AddMovie());
        var box = library.AddBox(first);
        var state = Opt([box, .. Enumerable.Range(1, opted - 1).Select(_ => library.AddBox())]);
        var dtos = new[] { Dto(first), Dto(added) };
        var page = new EditedMidResponse(() => library.AddToBox(box, added), dtos);
        await StripFields(library, Guid.NewGuid(), state, new QueryResult<BaseItemDto> { Items = page, TotalRecordCount = dtos.Length });
        Assert.Contains(added.Id, box.GetLinkedChildren().Select(c => c.Id));
        Assert.All(dtos, d => Assert.NotEqual("Secret plot", d.Overview));
        Assert.All(dtos, d => Assert.Empty(d.Tags));
        var (resolver, _) = Create(core, library);
        Assert.True(resolver.TryGetMovieScope(state, added.Id, out var inScope) && inScope);
    }

    [Fact]
    public async Task AFieldStripPageReadsTheOptedCollectionsOnlyAsFarAsItsMoviesNeed()
    {
        // The page of the first of 40 opted collections: every movie is in the first collection read.
        using var library = new CollectionLibrary();
        var movies = library.AddMovies(12);
        var boxes = Enumerable.Range(0, 39).Select(_ => library.AddBox(library.AddMovie())).Prepend(library.AddBox(movies)).ToArray();
        var dtos = movies.Select(m => Dto(m)).ToArray();
        var before = library.CollectionLookups;
        await StripFields(library, Guid.NewGuid(), Opt(boxes), new QueryResult<BaseItemDto> { Items = dtos, TotalRecordCount = dtos.Length });
        Assert.Equal(1, library.CollectionLookups - before);
        Assert.All(dtos, d => Assert.NotEqual("Secret plot", d.Overview));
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
        var identity = new SpoilerIdentityService(users.Object, plugin.Core.Logger);
        var identities = new RequestIdentityService(Mock.Of<ISessionManager>(), users.Object, identity, plugin.Core.Logger);
        var resolver = new SpoilerUserResolver(plugin.Core.Manager, library.Library.Object, plugin.Core.Logger, identities);
        var userCache = new PosterTagUserCache(users.Object);
        using var settings = new PosterTagSettingsProvider(plugin.Core.Manager, userCache);
        using var cache = new TagCacheService(library.Library.Object, plugin.Core.Paths.Object, Mock.Of<ILocalizationManager>(), plugin.Core.Logger, new MatroskaLanguageCache(plugin.Core.Paths.Object, plugin.Core.Logger));
        using var data = new PosterTagDataProvider(cache, library.Library.Object, null!, null!, null!, plugin.Core.Logger);
        var stamper = new NativePosterTagStamper(new NativeClientPolicy(), settings, PosterTagVariantToken.CreateForPath(Path.Combine(plugin.Core.Root, "native-key"), _ => { }),
            data, identity, resolver, new SpoilerTagDataStripper(library.Library.Object, Mock.Of<IUserDataManager>(), resolver), userCache, library.Library.Object);
        var filter = new SpoilerIdentityTagFilter(identity, resolver, stamper);
        var userData = new Mock<IUserDataManager>();
        using var next = new SpoilerNextUnwatchedService(library.Library.Object, users.Object, userData.Object, plugin.Core.Logger);
        var strip = new SpoilerFieldStripFilter(resolver, library.Library.Object, users.Object, userData.Object, next);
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
