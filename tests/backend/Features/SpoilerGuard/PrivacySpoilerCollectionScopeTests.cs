using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Serialization;
using Jellyfin.Data;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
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
using Movie = JE.Tests.Features.MediaTags.TagCacheSubtitleLanguagesTests.Movie;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;

namespace JE.Tests.Features.SpoilerGuard;

/// <summary>
/// Spoiler Guard's movie collection scope (a movie is guarded when a collection the user opted in holds it) on
/// the field-strip filter's lists, which resolve many movies in one request. The answers are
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

        // Jellyfin leaves these out of a query that does not ask for owned items.
        private readonly HashSet<Guid> _versions = new();

        public CollectionLibrary()
        {
            Library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) =>
                _broken.Contains(id) ? throw new InvalidOperationException("fixture: unreadable collection") : _items.GetValueOrDefault(id));
            Library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<User>())).Returns((Guid id, User? user) => Sees(user, id) ? _items.GetValueOrDefault(id) : null);
            Library.Setup(l => l.GetCollectionFolders(It.IsAny<BaseItem>())).Returns((BaseItem item) =>
                Folders.TryGetValue(item.Id, out var folder) ? [new CollectionFolder { Id = folder }] : []);
            // Jellyfin resolves a collection's linked children in one batch through GetItemList(ItemIds).
            Library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
                (IReadOnlyList<BaseItem>)(q.ItemIds.Length == 0 && q.IncludeItemTypes.Contains(BaseItemKind.Movie) ? Listed(q) : q.ItemIds).Where(_items.ContainsKey).Select(id => _items[id]).ToList());
            Library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
                q.User != null && FailingUserQueries-- > 0 ? throw new InvalidOperationException("fixture: the database is locked")
                : q.IsPlayed == true ? Listed(q).Where(id => Played.Contains(id) && (q.ItemIds.Length == 0 || q.ItemIds.Contains(id))).ToArray()
                : q.IsResumable == true ? [] : Listed(q).ToArray());
            BaseItem.LibraryManager = Library.Object;
        }

        private IEnumerable<Guid> Listed(InternalItemsQuery q)
            => Access.Concat(_versions).Where(id => (q.IncludeOwnedItems || !_versions.Contains(id)) && Sees(q.User, id));

        // As in Jellyfin, a list of blocked libraries counts before the chosen ones.
        private bool Sees(User? user, Guid id)
            => user?.GetPreferenceValues<Guid>(PreferenceKind.BlockedMediaFolders) is { Length: > 0 } blocked
                ? !Folders.TryGetValue(id, out var closed) || !blocked.Contains(closed)
                : user?.GetPreferenceValues<Guid>(PreferenceKind.EnabledFolders) is not { Length: > 0 } enabled
                    || (Folders.TryGetValue(id, out var folder) && enabled.Contains(folder));

        public Mock<ILibraryManager> Library { get; } = new();

        /// <summary>The library (collection folder) an item is in, for a user limited to some and for the auto-enable scope.</summary>
        public Dictionary<Guid, Guid> Folders { get; } = new();

        /// <summary>How many of the next queries for what a user may see fail.</summary>
        public int FailingUserQueries { get; set; }

        /// <summary>Items the user has played.</summary>
        public HashSet<Guid> Played { get; } = new();

        /// <summary>Jellyfin's watched marks: <see cref="Played"/>, each on the very item it was set on.</summary>
        public Mock<IUserDataManager> UserData()
        {
            var data = new Mock<IUserDataManager>();
            data.Setup(d => d.GetUserData(It.IsAny<User>(), It.IsAny<BaseItem>())).Returns((User _, BaseItem item) => new UserItemData { Key = item.Id.ToString("N"), Played = Played.Contains(item.Id) });
            return data;
        }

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

        public T Add<T>(T item) where T : BaseItem
        {
            _items[item.Id] = item;
            Access.Add(item.Id);
            return item;
        }

        public Movie[] AddMovies(int count) => Enumerable.Range(0, count).Select(_ => AddMovie()).ToArray();

        public BoxSet AddBox(params BaseItem[] members)
        {
            var box = new BoxSet { Id = Guid.NewGuid(), Name = "Collection", LinkedChildren = members.Select(m => new LinkedChild { ItemId = m.Id }).ToArray() };
            _items[box.Id] = box;
            _boxes.Add(box.Id);
            return box;
        }

        /// <summary>
        /// Adds another version of <paramref name="primary"/>: a movie of its own that no list or collection names, only
        /// the primary's links do. A merged one (two library items joined by hand) is linked, not owned.
        /// </summary>
        public Movie AddVersion(Movie primary, bool merged = false)
        {
            var version = AddMovie();
            Access.Remove(version.Id);
            _versions.Add(version.Id);
            version.PrimaryVersionId = primary.Id;
            if (!merged) version.OwnerId = primary.Id;
            Library.Setup(l => l.GetItemIdsWithAlternateVersions(It.IsAny<IReadOnlyList<Guid>>())).Returns((IReadOnlyList<Guid> ids) =>
            {
                if (VersionsUnreadable) throw new InvalidOperationException("fixture: unreadable versions");
                return ids.Where(id => _items.Values.OfType<Movie>().Any(m => m.PrimaryVersionId == id)).ToHashSet();
            });
            Library.Setup(l => l.GetLocalAlternateVersionIds(It.IsAny<Video>())).Returns((Video video) =>
                _items.Values.OfType<Movie>().Where(m => m.PrimaryVersionId == video.Id && m.OwnerId == video.Id).Select(m => m.Id).ToArray());
            Library.Setup(l => l.GetLinkedAlternateVersions(It.IsAny<Video>())).Returns((Video video) =>
                _items.Values.OfType<Movie>().Where(m => m.PrimaryVersionId == video.Id && m.OwnerId != video.Id).ToArray());
            return version;
        }

        /// <summary>Whether asking which movies have other versions throws.</summary>
        public bool VersionsUnreadable { get; set; }

        /// <summary>Makes <paramref name="version"/> another version of <paramref name="primary"/>, or none, and reports it as Jellyfin does.</summary>
        public void Regroup(Movie version, Movie? primary)
        {
            version.PrimaryVersionId = primary?.Id;
            version.OwnerId = primary?.Id ?? Guid.Empty;
            Library.Raise(l => l.ItemUpdated += null, Library.Object, new ItemChangeEventArgs { Item = version });
        }

        /// <summary>
        /// Deletes the primary version of a film, as Jellyfin does it: its successor stops naming it, the others name the
        /// successor, and only then is it reported as removed.
        /// </summary>
        public void DeletePrimary(Movie primary, Movie successor, params Movie[] others)
        {
            _versions.Remove(successor.Id);
            Access.Add(successor.Id);
            Regroup(successor, null);
            foreach (var other in others) Regroup(other, successor);
            _items.Remove(primary.Id);
            Access.Remove(primary.Id);
            Library.Raise(l => l.ItemRemoved += null, Library.Object, new ItemChangeEventArgs { Item = primary });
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

    private static SpoilerUserResolver Create(CoreFixture core, CollectionLibrary library)
        => new(core.Manager, library.Library.Object, core.Logger, null!);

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
        var resolver = Create(core, library);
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

    // A folder of films in a library that Jellyfin takes for a collection: the films are in it, it links to none.
    [Fact]
    public void ACollectionKeptAsAFolderCoversTheFilmsInIt()
    {
        using var core = new CoreFixture();
        using var library = new CollectionLibrary();
        var (inside, outside) = (library.AddMovie(), library.AddMovie());
        var folder = library.AddBox();
        // Films can be grouped in it, and Jellyfin keeps the folder of a single film as one when it holds another folder. A film
        // put there later is in the object Jellyfin keeps for that folder, not in the one the collection listed before.
        var (grouped, late) = (library.AddMovie(), library.AddMovie());
        var listed = new Folder { Id = Guid.NewGuid(), Children = [grouped] };
        folder.Children = [inside, listed];
        library.Library.Setup(l => l.GetItemById(listed.Id)).Returns(new Folder { Id = listed.Id, Children = [grouped, late] });
        var resolver = Create(core, library);

        foreach (var film in new[] { inside, grouped, late })
        {
            Assert.Equal(folder.Id, resolver.FindOptedInCollectionForMovie(Opt(folder), film.Id));
            Assert.True(resolver.IsMovieInSpoilerScope(Opt(folder), film.Id));
        }

        Assert.False(resolver.IsMovieInSpoilerScope(Opt(folder), outside.Id));
        // As a page asks for many films at once.
        var batch = new MovieScopeBatch(Opt(folder));
        Assert.Equal(folder.Id, resolver.FindOptedInCollectionForMovie(Opt(folder), inside.Id, batch));
        Assert.Equal(folder.Id, resolver.FindOptedInCollectionForMovie(Opt(folder), late.Id, batch));
        Assert.Null(resolver.FindOptedInCollectionForMovie(Opt(folder), outside.Id, batch));
    }

    /// <summary>The field-strip filter around one action returning <paramref name="value"/> for the viewer; returns the result's value.</summary>
    internal static async Task<object?> StripFields(CollectionLibrary library, Guid viewer, UserSpoilerBlur state, object value, string controller = "Items", string action = "GetItems")
    {
        using var plugin = new ApiPluginFixture();
        plugin.Plugin.Configuration.SpoilerBlurEnabled = true;
        plugin.Plugin.Configuration.SpoilerStripTags = true;
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(viewer)).Returns(new User("viewer", "default", "default") { Id = viewer });
        var data = library.UserData();
        var identities = new RequestIdentityService(Mock.Of<ISessionManager>(), users.Object,
            new SpoilerIdentityService(users.Object, plugin.Core.Logger, plugin.Core.Paths.Object), plugin.Core.Logger);
        var resolver = new SpoilerUserResolver(plugin.Core.Manager, library.Library.Object, plugin.Core.Logger, identities);
        using var next = SeriesProgressFake.Service(library.Library.Object, users.Object, data.Object, plugin.Core.Logger);
        var filter = new SpoilerFieldStripFilter(resolver, library.Library.Object, users.Object, data.Object, next, new UserIdentityCache(users.Object));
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

    internal static BaseItemDto Dto(BaseItem movie, bool played = false) => new()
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
        await StripFields(library, viewer, state, list, "Library", "GetSimilarItems");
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
        var resolver = Create(core, library);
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

    // A film guarded only through a collection, and the collection cannot be read (a busy database during a scan).
    [Fact]
    public async Task AFilmWhoseCollectionCannotBeReadStaysStrippedUntilItReads()
    {
        using var library = new CollectionLibrary();
        var movie = library.AddMovie();
        var box = library.AddBox(movie);
        library.Break(box.Id);
        var dto = Dto(movie);
        await StripFields(library, Guid.NewGuid(), Opt(box), dto, "UserLibrary", "GetItem");
        Assert.NotEqual("Secret plot", dto.Overview);
        // One that was watched is known to be, whatever the collection says.
        var watched = Dto(movie, played: true);
        await StripFields(library, Guid.NewGuid(), Opt(box), watched, "UserLibrary", "GetItem");
        Assert.Equal("Secret plot", watched.Overview);
    }

    // The memo is shared by every request, keyed on what the user opted into: one user's guards never reach another's
    // response, in either order.
    [Fact]
    public async Task TwoUsersOfOneLibraryAreEachStrippedByTheirOwnCollectionsOnly()
    {
        using var library = new CollectionLibrary();
        var movies = library.AddMovies(4);
        var (mine, theirs) = (Opt(library.AddBox(movies[0])), Opt(library.AddBox(movies[1])));
        foreach (var (state, hidden) in new[] { (mine, 0), (theirs, 1), (new UserSpoilerBlur(), -1), (mine, 0) })
        {
            var dtos = movies.Select(m => Dto(m)).ToArray();
            await StripFields(library, Guid.NewGuid(), state, new QueryResult<BaseItemDto> { Items = dtos, TotalRecordCount = dtos.Length });
            Assert.Equal(Enumerable.Range(0, movies.Length).Select(i => i == hidden), dtos.Select(d => d.Overview != "Secret plot"));
        }
    }
}
