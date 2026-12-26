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

    /// <summary>The pages <see cref="ReadInPages"/> reads.</summary>
    internal static IEnumerable<IReadOnlyList<BaseItem>> ReadPages(this ILibraryManager library, IEnumerable<Guid> ids, CancellationToken cancellationToken = default)
    {
        foreach (var page in ids.Chunk(PageSize))
        {
            cancellationToken.ThrowIfCancellationRequested();
            var read = new Dictionary<Guid, BaseItem>(page.Length);
            // Asked for by its id, another version of a film counts too: Jellyfin leaves it out of every list otherwise.
            var asked = new InternalItemsQuery { ItemIds = page, IncludeOwnedItems = true, DtoOptions = WithProviderIds };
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
    /// A user's watch state of titles, by title id, to change and save. Saving writes the whole state, and a title looked up
    /// by its id is an object Jellyfin keeps: the state in it can be from before the user watched the film, and saving that
    /// one would take "watched" back. This is the state as it is stored now.
    /// </summary>
    internal static Dictionary<Guid, UserItemData> StatesToSave(this IUserDataManager userData, ILibraryManager library, User user, params IEnumerable<Guid> titles)
        => userData.WatchStates(user, library.ReadInPages(titles));

    /// <summary>
    /// Puts a title on a user's watchlist, or takes it off (null). The state is the very object Jellyfin keeps, and a save can
    /// wait a minute for the database and then fail: a copy is saved, or whoever looks meanwhile would take for done, and note
    /// as done, what never reached the database. What Jellyfin itself saves for this title and user in that time, such as the end
    /// of a playback, is an object of its own, and the later of the two writes the other away: then this is saved again on top of it.
    /// </summary>
    internal static void SaveLikes(this IUserDataManager userData, User user, BaseItem title, UserItemData state, bool? likes, Logger? logger = null)
    {
        UserItemData? own = null, other = null;
        void Note(object? sender, UserDataSaveEventArgs saved)
        {
            if (saved.UserId == user.Id && saved.Item?.Id == title.Id && !ReferenceEquals(saved.UserData, own)) Volatile.Write(ref other, saved.UserData);
        }

        userData.UserDataSaved += Note;
        try
        {
            var from = state;
            for (var left = 3; left > 0 && from != null; left--)
            {
                own = new UserItemData
                {
                    Key = from.Key, Rating = from.Rating, PlaybackPositionTicks = from.PlaybackPositionTicks, PlayCount = from.PlayCount,
                    IsFavorite = from.IsFavorite, LastPlayedDate = from.LastPlayedDate, Played = from.Played,
                    AudioStreamIndex = from.AudioStreamIndex, SubtitleStreamIndex = from.SubtitleStreamIndex, Likes = likes,
                };
                userData.SaveUserData(user, title, own, UserDataSaveReason.UpdateUserRating, default);
                from = Interlocked.Exchange(ref other, null);
            }

            if (from != null) logger?.Warning($"[Watchlist] '{title.Name}' was saved for {user.Username} by something else each time its place on the watchlist was: one of the two may be out of date.");
        }
        finally
        {
            userData.UserDataSaved -= Note;
        }

        state.Likes = likes; // for whoever holds the same object from an earlier look, such as another sync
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
