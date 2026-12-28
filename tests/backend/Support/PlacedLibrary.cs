using Jellyfin.Data;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using Moq;

namespace JE.Tests;

/// <summary>
/// Jellyfin's library as its queries answer: a library of films, one that not everybody may open, one of collections, and a
/// channel, each with an item for everybody and one for adults. A query without a place is held to the user's views, unless it
/// names its items; the collections are a view of a user who sees one of them.
/// </summary>
internal sealed class PlacedLibrary
{
    public static readonly Guid Films = Guid.NewGuid(), Closed = Guid.NewGuid(), Collections = Guid.NewGuid(), Channel = Guid.NewGuid();
    private static readonly Guid[] Places = [Films, Closed, Collections, Channel];

    public sealed record Item(Guid Id, Guid TopParent, int Rating);

    public PlacedLibrary()
    {
        Titles = [.. Places.SelectMany(place => new[] { 5, 18 }.Select(rating => new Item(Guid.NewGuid(), place, rating)))];
        Library.Setup(l => l.GetUserRootFolder()).Returns(new Root(user => [.. new[] { (Films, CollectionType.movies), (Closed, CollectionType.tvshows), (Collections, CollectionType.boxsets) }
            .Where(place => user == null || (Opens(user, place.Item1) && place.Item1 != SwitchedOff)).Select(place => new CollectionFolder { Id = LibraryAt(place.Item1), CollectionType = place.Item2, PhysicalFolderIds = [place.Item1] })]));
        // What Jellyfin works out for the libraries of a user, at the price of reading every collection.
        Library.Setup(l => l.ConfigureUserAccess(It.IsAny<InternalItemsQuery>(), It.IsAny<User>())).Callback((InternalItemsQuery query, User user) => query.TopParentIds = Views(user));
        Library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => Titles.FirstOrDefault(title => title.Id == id && title.TopParent == Collections) is { } found ? new BoxSet(Shows(found)) { Id = found.Id } : null);
        Library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(query => query.IncludeItemTypes.Contains(BaseItemKind.BoxSet)))).Returns(() => [.. Titles.Where(title => title.TopParent == Collections).Select(title => new BoxSet(Shows(title)) { Id = title.Id })]);
        Library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) =>
        {
            Assert.False(query.GroupByPresentationUniqueKey);
            var places = query.TopParentIds.Length == 0 && query.ItemIds.Length == 0 ? Views(query.User!) : query.TopParentIds;
            return [.. Titles.Where(title => (places.Length == 0 || places.Contains(title.TopParent))
                && (query.ItemIds.Length == 0 || query.ItemIds.Contains(title.Id))
                && (query.IncludeItemTypes.Length == 0 || query.IncludeItemTypes.Contains(KindOf(title))) && !query.ExcludeItemTypes.Contains(KindOf(title))
                && (query.MaxParentalRating == null || title.Rating <= query.MaxParentalRating.Score)).Select(title => title.Id)];
        });
    }

    public Mock<ILibraryManager> Library { get; } = new();

    public Item[] Titles { get; }

    /// <summary>Whether Jellyfin shows the user any collection: it asks each what is in it, which no query tells.</summary>
    public bool CollectionsShow { get; init; } = true;

    /// <summary>The items in the place of the collections are films too, for who asks about films and series alone.</summary>
    public bool FilmsOnly { get; init; }

    /// <summary>A collection of which the user may open nothing: queries name it all the same, only the collection itself says it is hidden.</summary>
    public Item? Hidden { get; set; }

    /// <summary>The place whose library an administrator has switched off: it is in nobody's lists.</summary>
    public Guid? SwitchedOff { get; init; }

    /// <summary>The id of the library whose folder this is.</summary>
    public static Guid LibraryAt(Guid place) => new([.. place.ToByteArray().Reverse()]);

    /// <summary>What Jellyfin's own list of everything holds for the user.</summary>
    public Guid[] SeenBy(User user) => [.. Titles.Where(title => Views(user).Contains(title.TopParent) && title != Hidden && (user.MaxParentalRatingScore is not { } most || title.Rating <= most)).Select(title => title.Id)];

    public Item In(Guid place, bool adult) => Titles[(Array.IndexOf(Places, place) * 2) + (adult ? 1 : 0)];

    /// <summary>A user who may open every library, or all but <see cref="Closed"/>, up to a rating or not.</summary>
    public static User Viewer(bool everyLibrary, int? rating)
    {
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid(), MaxParentalRatingScore = rating };
        user.SetPermission(PermissionKind.EnableAllFolders, everyLibrary);
        return user;
    }

    /// <summary>Asking for the whole library, or for the user's views, makes Jellyfin read every collection.</summary>
    public void AssertNarrow(int questions)
    {
        Library.Verify(l => l.ConfigureUserAccess(It.IsAny<InternalItemsQuery>(), It.IsAny<User>()), Times.Never);
        Library.Verify(l => l.GetItemIds(It.Is<InternalItemsQuery>(query => query.ItemIds.Length == 0)), Times.Never);
        Library.Verify(l => l.GetItemIds(It.IsAny<InternalItemsQuery>()), Times.Exactly(questions));
    }

    private static bool Opens(User user, Guid place) => user.HasPermission(PermissionKind.EnableAllFolders) || place != Closed;

    private Guid[] Views(User user) => [.. Places.Where(place => Opens(user, place) && place != SwitchedOff && (place != Collections || CollectionsShow))];

    /// <summary>One library that everybody may open; its folder.</summary>
    public static Guid OneForAll(Mock<ILibraryManager> library)
    {
        var folder = Guid.NewGuid();
        library.Setup(l => l.GetUserRootFolder()).Returns(new Root(_ => [new CollectionFolder { Id = Guid.NewGuid(), PhysicalFolderIds = [folder] }]));
        return folder;
    }

    /// <summary>The folder above a user's libraries; null asks for all of them.</summary>
    public sealed class Root(Func<User?, IReadOnlyList<BaseItem>> children) : Folder
    {
        public override IEnumerable<BaseItem> Children => children(null);

        public override IReadOnlyList<BaseItem> GetChildren(User user, bool includeLinkedChildren, InternalItemsQuery? query = null) => children(user);
    }

    private BaseItemKind KindOf(Item title) => title.TopParent == Collections && !FilmsOnly ? BaseItemKind.BoxSet : BaseItemKind.Movie;

    private bool Shows(Item collection) => CollectionsShow && collection != Hidden;

    // Jellyfin derives an item's kind from its class name, so the doubles keep it.

    /// <summary>A collection that says itself whether it shows.</summary>
    public sealed class BoxSet(bool shows) : MediaBrowser.Controller.Entities.Movies.BoxSet
    {
        public override bool IsVisible(User user, bool skipAllowedTagsCheck = false) => shows;
    }

    /// <summary>A playlist, which says so too: it is its owner's until they share it.</summary>
    public sealed class Playlist(bool shows) : MediaBrowser.Controller.Playlists.Playlist
    {
        public override bool IsVisible(User user, bool skipAllowedTagsCheck = false) => shows;
    }
}
