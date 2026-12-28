using Jellyfin.Data;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Model.Configuration;
using Moq;

namespace JE.Tests.Shared.Library;

/// <summary>
/// Which of a few items a user may see. Every screen of posters asks this for its tags: the answer must be the one Jellyfin's
/// own list of everything gives, without Jellyfin reading every collection for it.
/// </summary>
public class VisibleItemsTests
{
    private static HashSet<Guid> Ask(PlacedLibrary library, Jellyfin.Database.Implementations.Entities.User user, params IEnumerable<Guid> ids)
        => VisibleItems.Among(library.Library.Object, user, ids, () => new InternalItemsQuery(user) { IncludeItemTypes = [BaseItemKind.Movie, BaseItemKind.BoxSet], Recursive = true, GroupByPresentationUniqueKey = false });

    [Theory]
    [InlineData(true, null, true)]
    [InlineData(true, null, false)]
    [InlineData(true, 10, true)]
    [InlineData(true, 10, false)]
    [InlineData(false, null, true)]
    [InlineData(false, null, false)]
    [InlineData(false, 10, true)]
    [InlineData(false, 10, false)]
    public void AnItemIsSeenWhenJellyfinsListOfEverythingHasIt(bool everyLibrary, int? rating, bool collectionsShow)
    {
        var (library, user) = (new PlacedLibrary { CollectionsShow = collectionsShow }, PlacedLibrary.Viewer(everyLibrary, rating));
        var seen = library.SeenBy(user);
        Assert.Equal(seen.ToHashSet(), Ask(library, user, library.Titles.Select(title => title.Id).Append(Guid.NewGuid())));
        // One at a time too: what the others are must not matter.
        Assert.All(library.Titles, title => Assert.Equal(seen.Contains(title.Id), Ask(library, user, title.Id).Contains(title.Id)));
        Assert.Empty(Ask(library, user));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void AScreenOfPostersIsOneQuestion(bool everyLibrary)
    {
        var (library, user) = (new PlacedLibrary(), PlacedLibrary.Viewer(everyLibrary, rating: null));
        Assert.Equal(2, Ask(library, user, library.In(PlacedLibrary.Films, adult: false).Id, library.In(PlacedLibrary.Films, adult: true).Id).Count);
        library.AssertNarrow(questions: 1);
    }

    [Theory]
    [InlineData(true, null)]
    [InlineData(true, 10)]
    [InlineData(false, null)]
    [InlineData(false, 10)]
    public void WhatOpensForAUserIsFoundTogether(bool everyLibrary, int? rating)
    {
        var (library, user) = (new PlacedLibrary(), PlacedLibrary.Viewer(everyLibrary, rating));
        var seen = library.SeenBy(user).ToHashSet();
        // Alone an item is opened as Jellyfin does it, which reads nothing when it is in memory.
        library.Library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), user)).Returns((Guid id, Jellyfin.Database.Implementations.Entities.User _) => seen.Contains(id) ? new MediaBrowser.Controller.Entities.Movies.Movie { Id = id } : null);

        Assert.Equal(seen, VisibleItems.Openable(library.Library.Object, user, [.. library.Titles.Select(title => title.Id), Guid.NewGuid(), Guid.Empty]));
        library.Library.Verify(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<Jellyfin.Database.Implementations.Entities.User>()), Times.Never);
        // Another version of a title is an item of its own, which Jellyfin's lists leave out unless they are asked for it.
        library.Library.Verify(l => l.GetItemIds(It.Is<InternalItemsQuery>(query => !query.IncludeOwnedItems)), Times.Never);

        library.Library.Invocations.Clear();
        Assert.All(library.Titles, title => Assert.Equal(seen.Contains(title.Id), VisibleItems.Openable(library.Library.Object, user, [title.Id]).Count == 1));
        Assert.Empty(VisibleItems.Openable(library.Library.Object, user, [Guid.Empty]));
        library.Library.Verify(l => l.GetItemIds(It.IsAny<InternalItemsQuery>()), Times.Never);
    }

    /// <summary>
    /// A library that is switched off in Jellyfin is in nobody's lists, but its titles open for whoever may open it: the
    /// calendar goes on showing what Sonarr and Radarr still look after there.
    /// </summary>
    [Theory]
    [InlineData("every library", true)]
    [InlineData("this library", true)]
    [InlineData("all but another", true)]
    [InlineData("no library", false)]
    [InlineData("all but this", false)]
    public void ATitleOfALibraryThatIsSwitchedOffOpensForWhoeverMayOpenIt(string may, bool opens)
    {
        var (library, user) = (new PlacedLibrary { SwitchedOff = PlacedLibrary.Closed }, PlacedLibrary.Viewer(everyLibrary: may is "every library" or "all but this", rating: null));
        if (may == "this library") user.SetPreference(PreferenceKind.EnabledFolders, [PlacedLibrary.LibraryAt(PlacedLibrary.Closed).ToString("N")]);
        if (may.StartsWith("all but")) user.SetPreference(PreferenceKind.BlockedMediaFolders, [(may == "all but this" ? PlacedLibrary.LibraryAt(PlacedLibrary.Closed) : Guid.NewGuid()).ToString("N")]);
        var (listed, title) = (library.In(PlacedLibrary.Films, adult: false).Id, library.In(PlacedLibrary.Closed, adult: false).Id);

        Assert.Equal(opens ? [listed, title] : [listed], VisibleItems.Openable(library.Library.Object, user, [listed, title]).OrderBy(id => id != listed));
        // Jellyfin's lists do not have it.
        Assert.Equal([listed], Ask(library, user, listed, title));
    }

    [Fact]
    public void AScreenOfCollectionsDoesNotReadAllOfThem()
    {
        var (library, user) = (new PlacedLibrary(), PlacedLibrary.Viewer(everyLibrary: true, rating: 10));
        Assert.Equal([library.In(PlacedLibrary.Collections, adult: false).Id], Ask(library, user, library.In(PlacedLibrary.Collections, adult: false).Id, library.In(PlacedLibrary.Collections, adult: true).Id));
        library.AssertNarrow(questions: 3);
    }

    /// <summary>
    /// A collection of which the viewer may open nothing is not in Jellyfin's lists, and does not open. It says so itself: that
    /// another collection shows, asked about beside it or not, makes no difference.
    /// </summary>
    [Theory]
    [InlineData(null)]
    [InlineData(20)]
    public void ACollectionTheViewerMayNotSeeStaysHiddenBesideOneTheySee(int? rating)
    {
        var (library, user) = (new PlacedLibrary(), PlacedLibrary.Viewer(everyLibrary: false, rating));
        var (open, closed) = (library.In(PlacedLibrary.Collections, adult: false), library.Hidden = library.In(PlacedLibrary.Collections, adult: true));
        library.Library.Setup(l => l.GetItemById<BaseItem>(closed!.Id, user)).Returns((BaseItem?)null);

        Assert.Equal([open.Id], Ask(library, user, open.Id, closed!.Id));
        Assert.Empty(Ask(library, user, closed.Id));
        Assert.Equal([open.Id], VisibleItems.Openable(library.Library.Object, user, [open.Id, closed.Id]));
        Assert.Equal(library.SeenBy(user).ToHashSet(), Ask(library, user, library.Titles.Select(title => title.Id)));
        // A collection that is hidden is an answer: nothing is left for which Jellyfin would read every collection.
        library.Library.Invocations.Clear();
        Assert.Empty(Ask(library, user, closed.Id));
        library.AssertNarrow(questions: 3);
    }

    /// <summary>A page of collections asks about the films in them too: only a collection of which none is seen reads what is in it.</summary>
    [Fact]
    public void ACollectionIsAskedOnlyWhenNoFilmInItIsSeen()
    {
        var (library, user) = (new PlacedLibrary(), PlacedLibrary.Viewer(everyLibrary: false, rating: 10));
        var collection = new CountingBoxSet { Id = library.In(PlacedLibrary.Collections, adult: false).Id };
        library.Library.Setup(l => l.GetItemById(collection.Id)).Returns(collection);
        void Holds(PlacedLibrary.Item film, bool shows, int asked)
        {
            (collection.LinkedChildren, collection.Asked) = ([new LinkedChild { ItemId = film.Id }], 0);
            Assert.Equal((shows, asked), (Ask(library, user, film.Id, collection.Id).Contains(collection.Id), collection.Asked));
        }

        Holds(library.In(PlacedLibrary.Films, adult: false), shows: true, asked: 0);
        Holds(library.In(PlacedLibrary.Films, adult: true), shows: false, asked: 1);
        Holds(library.In(PlacedLibrary.Closed, adult: false), shows: false, asked: 1);
        Holds(library.In(PlacedLibrary.Channel, adult: false), shows: false, asked: 1); // a channel is no library: Jellyfin decides
    }

    private sealed class CountingBoxSet : MediaBrowser.Controller.Entities.Movies.BoxSet
    {
        public int Asked { get; set; }

        public override bool IsVisible(Jellyfin.Database.Implementations.Entities.User user, bool skipAllowedTagsCheck = false)
        {
            Asked++;
            return false;
        }
    }

    /// <summary>
    /// Films and series come from libraries and from channels; each is given and blocked on its own. A library that is switched
    /// off is in nobody's lists.
    /// </summary>
    [Fact]
    public void WhoMayNotSeeEveryChannelDoesNotSeeEverything()
    {
        void Everything(bool everything, Action<Jellyfin.Database.Implementations.Entities.User> rule)
        {
            var user = PlacedLibrary.Viewer(everyLibrary: true, rating: null);
            user.SetPermission(PermissionKind.EnableAllChannels, true);
            rule(user);
            Assert.Equal(everything, VisibleItems.SeesEverything(new PlacedLibrary().Library.Object, user));
            Assert.False(VisibleItems.SeesEverything(new PlacedLibrary { SwitchedOff = PlacedLibrary.Films }.Library.Object, user));
        }

        Everything(true, _ => { });
        Everything(false, user => user.SetPermission(PermissionKind.EnableAllChannels, false));
        Everything(false, user => user.SetPreference(PreferenceKind.BlockedChannels, [Guid.NewGuid().ToString("N")]));
        Everything(false, user => user.SetPermission(PermissionKind.EnableAllFolders, false));
        Everything(false, user => user.SetPreference(PreferenceKind.BlockedMediaFolders, [Guid.NewGuid().ToString("N")]));
        Everything(false, user => user.MaxParentalRatingScore = 10);
    }

    /// <summary>Each rule by which Jellyfin hides a single title from somebody, one at a time.</summary>
    [Fact]
    public void EveryRuleAboutTitlesIsALimit()
    {
        void Limits(bool limited, Action<Jellyfin.Database.Implementations.Entities.User> rule)
        {
            var user = PlacedLibrary.Viewer(everyLibrary: true, rating: null);
            rule(user);
            Assert.Equal(limited, VisibleItems.LimitedByTitle(user));
        }

        Limits(false, _ => { });
        Limits(true, user => user.MaxParentalRatingScore = 0);
        Limits(true, user => user.SetPreference(PreferenceKind.BlockUnratedItems, [nameof(UnratedItem.Movie)]));
        Limits(true, user => user.SetPreference(PreferenceKind.BlockedTags, ["horror"]));
        Limits(true, user => user.SetPreference(PreferenceKind.AllowedTags, ["family"]));
        // Which libraries somebody sees is no rule about titles.
        Limits(false, user => user.SetPermission(PermissionKind.EnableAllFolders, false));
    }
}
