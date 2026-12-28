using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using Jellyfin.Database.Implementations.Entities;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Audio;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Querying;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;

/// <summary>
/// Reads that cover the whole library. Jellyfin answers a query with one joined read, a row for every combination of a
/// title's provider ids, images, locked fields and every user's watch state, so a query that asks for everything (the
/// default options) reads a film with 3 ids, 7 images and 5 viewers 105 times over. These ask for the stored columns
/// and the provider ids only, and hold one page of titles at a time.
/// <para>
/// A title read here is for looking at. It has no images, watch state or locked fields: to save one, load it by its id
/// (<see cref="LibraryManagerExtensions.FindItem(ILibraryManager, Guid)"/>) right before, or Jellyfin saves it without
/// them; to ask for watch state, use <see cref="WatchStates"/>, and <see cref="StatesToSave"/> to change it.
/// </para>
/// </summary>
internal static class LibraryReads
{
    internal const int PageSize = 500;

    /// <summary>What is stored on the item itself. A fresh instance per query: Jellyfin may change it.</summary>
    internal static DtoOptions StoredColumns => new(false) { Fields = Array.Empty<ItemFields>(), EnableImages = false, EnableUserData = false };

    /// <summary><see cref="StoredColumns"/> and the ids other services know the title by.</summary>
    internal static DtoOptions WithProviderIds => new(false) { Fields = new[] { ItemFields.ProviderIds }, EnableImages = false, EnableUserData = false };

    /// <summary>The titles with these ids, in their order, read a page at a time as they are enumerated. One that is gone is left out.</summary>
    internal static IEnumerable<BaseItem> ReadInPages(this ILibraryManager library, IEnumerable<Guid> ids, CancellationToken cancellationToken = default)
        => library.ReadPages(ids, cancellationToken).SelectMany(page => page);

    /// <summary>The pages <see cref="ReadInPages"/> reads. With the states of everybody only for a few titles.</summary>
    internal static IEnumerable<IReadOnlyList<BaseItem>> ReadPages(this ILibraryManager library, IEnumerable<Guid> ids, CancellationToken cancellationToken = default, bool withStates = false)
    {
        foreach (var page in ids.Chunk(PageSize))
        {
            cancellationToken.ThrowIfCancellationRequested();
            var read = new Dictionary<Guid, BaseItem>(page.Length);
            // Asked for by its id, another version of a film counts too: Jellyfin leaves it out of every list otherwise.
            var asked = new InternalItemsQuery { ItemIds = page, IncludeOwnedItems = true, DtoOptions = WithProviderIds };
            asked.DtoOptions.EnableUserData = withStates;
            foreach (var item in library.GetItemList(asked)) read.TryAdd(item.Id, item);
            yield return page.Where(read.ContainsKey).Select(id => read[id]).ToArray();
        }
    }

    /// <summary>
    /// A user's watch state of titles read here, by title id. <see cref="IUserDataManager.GetUserData"/> looks at the
    /// states loaded with the title only, and so finds "not played, not liked" for each of these.
    /// </summary>
    internal static Dictionary<Guid, UserItemData> WatchStates(this IUserDataManager userData, User user, IEnumerable<BaseItem> titles)
    {
        var states = new Dictionary<Guid, UserItemData>();
        foreach (var page in titles.Chunk(PageSize))
        {
            foreach (var (id, state) in userData.GetUserDataBatch(page, user)) states[id] = state;
        }

        return states;
    }

    /// <summary>
    /// A user's watch state of titles, by title id, to change with <see cref="SavedMarks"/>: as the database has it now. A title
    /// looked up by its id is an object Jellyfin keeps, and the state in it can be from before the user watched the film.
    /// <see cref="WatchStates"/> answers with what Jellyfin remembers, which can be from before it gave a title that was deleted
    /// and is back what the user had of it (<see cref="ReturningTitles"/>).
    /// </summary>
    internal static Dictionary<Guid, UserItemData> StatesToSave(this IUserDataManager userData, ILibraryManager library, User user, params IEnumerable<Guid> titles)
    {
        var states = new Dictionary<Guid, UserItemData>();
        foreach (var title in library.ReadPages(titles, withStates: true).SelectMany(page => page))
        {
            if (userData.GetUserData(user, title) is { } state) states[title.Id] = state;
        }

        return states;
    }

    /// <summary>
    /// The ids of the titles a collection or playlist holds. The links it was read with have them; reading the members
    /// themselves (<see cref="Folder.GetLinkedChildren()"/>) loads each with everything.
    /// </summary>
    internal static IReadOnlyList<Guid> MemberIds(this ILibraryManager library, Folder folder)
    {
        var links = folder.LinkedChildren ?? Array.Empty<LinkedChild>();
        // A collection kept as a folder in a library has its titles inside it and links to none. For every other one
        // without links Jellyfin says "none" here, without a read.
        if (links.Length == 0)
            return folder is BoxSet ? library.Inside(folder).Distinct().ToArray() : [];
        // A link by path alone, from an older server's collection: only Jellyfin can say which title it is.
        if (links.Any(link => link?.ItemId is not { } id || id == Guid.Empty))
            return folder.GetLinkedChildren().Where(child => child != null).Select(child => child.Id).Distinct().ToArray();
        return links.Select(link => link.ItemId!.Value).Distinct().ToArray();
    }

    /// <summary>The titles of a collection this user may see, as <see cref="MemberIds"/> finds them.</summary>
    internal static IEnumerable<BaseItem> MembersFor(this ILibraryManager library, Folder folder, User user)
    {
        var linked = folder.LinkedChildren is { Length: > 0 };
        foreach (var child in folder.GetChildren(user, true))
        {
            yield return child;
            // What gives no titles of its own is not opened: a series, an album, a collection of links in this one.
            if (linked || child is not Folder { LinkedChildren: not { Length: > 0 } } below || child is Series or MusicAlbum) continue;
            foreach (var title in library.MembersFor(library.GetItemById(child.Id) as Folder ?? below, user)) yield return title;
        }
    }

    /// <summary>
    /// What is in a folder, and in the folders in it: films can be grouped ("Phase 1"), and Jellyfin keeps the folder of a
    /// single film as one when it holds another folder. A series is a title; its seasons are not read.
    /// </summary>
    private static IEnumerable<Guid> Inside(this ILibraryManager library, Folder folder)
    {
        foreach (var child in folder.Children ?? [])
        {
            yield return child.Id;
            if (child is not Folder below || child is Series) continue;
            // By its id: Jellyfin empties the list of the one object it keeps for a folder when a film is put into it.
            foreach (var id in library.Inside(library.GetItemById(child.Id) as Folder ?? below)) yield return id;
        }
    }
}
