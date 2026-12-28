using System;
using System.Collections.Generic;
using System.Linq;
using Jellyfin.Data;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Playlists;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Library
{
    /// <summary>
    /// Which of a few items a user may see, by the rules Jellyfin applies to that user's own lists. Jellyfin leaves the
    /// user's libraries out of a query that names its items, and asked for the libraries it works out the user's views, for
    /// which it reads every collection there is: longer than everything else a screen of posters waits for. An item is in a
    /// view when the folder at its top is one of that view's, so the question is asked in parts, the cheap ones first, and
    /// Jellyfin's own list of views is needed only for what no part has settled. A collection or a playlist in a view is seen
    /// only when it says so itself (<see cref="Hides"/>).
    /// </summary>
    internal static class VisibleItems
    {
        /// <summary>
        /// Whether a rule about titles (an age limit, unrated titles, blocked or allowed tags) can hide one from the user in a
        /// library they see. For everyone else a title is visible exactly when its library is.
        /// </summary>
        public static bool LimitedByTitle(User user)
        {
            var rules = new InternalItemsQuery(user);
            return rules.MaxParentalRating != null || rules.BlockUnratedItems.Length > 0 || rules.ExcludeInheritedTags.Length > 0 || rules.IncludeInheritedTags.Length > 0;
        }

        /// <summary>Whether the user sees every library there is and will be: a list of blocked libraries counts before anything else, as in Jellyfin.</summary>
        public static bool SeesEveryLibrary(User user)
            => user.GetPreferenceValues<Guid>(PreferenceKind.BlockedMediaFolders).Length == 0 && user.HasPermission(PermissionKind.EnableAllFolders);

        /// <summary>
        /// Whether every title opens for the user: they see every library, no rule about titles limits them, and they see every
        /// channel, whose films and series are items like those of a library.
        /// </summary>
        public static bool OpensEverything(User user)
            => SeesEveryLibrary(user) && !LimitedByTitle(user)
                && user.GetPreferenceValues<Guid>(PreferenceKind.BlockedChannels).Length == 0 && user.HasPermission(PermissionKind.EnableAllChannels);

        /// <summary>Whether nothing hides a title from the user: every one opens for them, and no library is switched off, which is in nobody's lists.</summary>
        public static bool SeesEverything(ILibraryManager libraryManager, User user)
            => OpensEverything(user)
                && (libraryManager.GetUserRootFolder() is not { } root
                    || root.GetChildren(user, true).OfType<CollectionFolder>().Count() == root.Children.OfType<CollectionFolder>().Count());

        /// <summary>
        /// Those of <paramref name="ids"/> that Jellyfin opens for the user, as its <c>GetItemById</c> with a user decides. That
        /// reads each item Jellyfin has not in memory, one after the other and with everything about it; this is one question.
        /// An age limit or a tag on a series also hides its episodes, which no query tells: for a user of whom
        /// <see cref="LimitedByTitle"/> is true, ask here about films, series and collections only.
        /// </summary>
        public static HashSet<Guid> Openable(ILibraryManager libraryManager, User user, IEnumerable<Guid> ids)
        {
            var asked = ids.Where(id => id != Guid.Empty).ToHashSet();
            if (asked.Count == 1) return libraryManager.FindItem(asked.First(), user) == null ? [] : asked;
            // Another version of a title opens too, and grouped it would answer as its first.
            return Among(libraryManager, user, asked, () => new InternalItemsQuery(user) { Recursive = true, GroupByPresentationUniqueKey = false, IncludeOwnedItems = true }, switchedOffToo: true);
        }

        /// <summary>
        /// Whether <paramref name="item"/> is a collection or a playlist the user does not see: a collection of which they may
        /// open nothing, a playlist its owner has not shared. What is in it decides, or whose it is; queries do not know that
        /// and list them all, so Jellyfin asks each one, as this does. That reads what is in it: do not ask for somebody who
        /// <see cref="SeesEverything"/>, for whom every collection shows.
        /// </summary>
        public static bool Hides(BaseItem? item, User user) => item is BoxSet or Playlist && !item.IsVisible(user);

        /// <summary>Those of <paramref name="ids"/> that the query <paramref name="rules"/> makes would list for the user.</summary>
        /// <param name="libraryManager">The library.</param>
        /// <param name="user">The user.</param>
        /// <param name="ids">The items asked about.</param>
        /// <param name="rules">Makes the query for all items of the kinds asked about, for this user and without any place.</param>
        /// <returns>The ids of the items the user may see.</returns>
        public static HashSet<Guid> Among(ILibraryManager libraryManager, User user, IEnumerable<Guid> ids, Func<InternalItemsQuery> rules)
            => Among(libraryManager, user, ids, rules, switchedOffToo: false);

        private static HashSet<Guid> Among(ILibraryManager libraryManager, User user, IEnumerable<Guid> ids, Func<InternalItemsQuery> rules, bool switchedOffToo)
        {
            var visible = new HashSet<Guid>();
            var left = ids.ToHashSet();
            if (left.Count == 0) return visible;

            var root = libraryManager.GetUserRootFolder();
            var libraries = (root?.GetChildren(user, true) ?? []).OfType<CollectionFolder>();
            // A library that is switched off is in nobody's lists. Its titles still open for whoever may open it.
            if (switchedOffToo) libraries = libraries.Concat((root?.Children ?? []).OfType<CollectionFolder>().Where(library => MayOpen(user, library.Id)));
            var own = libraries.ToLookup(library => library.CollectionType is CollectionType.boxsets or CollectionType.playlists);
            var open = FoldersOf(own[false]);
            if (open.Count > 0) Settle(In(open), seen: true);

            // What a rating or a tag hides is hidden wherever it is.
            if (left.Count > 0) left = In(null);

            // Each collection says itself whether it shows. The user has a view of the collections when one does: any of these will do.
            var ofCollections = FoldersOf(own[true]);
            ofCollections.ExceptWith(open);
            if (left.Count > 0 && ofCollections.Count > 0 && rules().IncludeItemTypes is var kinds && (kinds.Length == 0 || kinds.Contains(BaseItemKind.BoxSet)))
            {
                var collections = In(ofCollections);
                if (collections.Count > 0 && !SeesEverything(libraryManager, user))
                {
                    // Asking reads everything in it. A film or series of an open library that the user was just found to see is answer enough.
                    var hidden = collections.Where(id => !HoldsSeenTitle(id) && IsHidden(id)).ToHashSet();
                    Settle(hidden, seen: false);
                    collections.ExceptWith(hidden);
                }

                if (collections.Any(id => libraryManager.GetItemById(id) is BoxSet)) Settle(collections, seen: true);
            }

            if (left.Count > 0)
            {
                var closed = FoldersOf((root?.Children ?? []).OfType<CollectionFolder>());
                closed.ExceptWith(open);
                closed.ExceptWith(ofCollections);
                if (closed.Count > 0) Settle(In(closed), seen: false);
            }

            if (left.Count > 0)
            {
                var views = rules();
                libraryManager.ConfigureUserAccess(views, user);
                // Titles all at once. What the same query lists then is a collection or a playlist, each of which has to say it shows.
                Settle(In(views.TopParentIds, titles: true), seen: true);
                if (left.Count > 0) Settle([.. In(views.TopParentIds).Where(id => !IsHidden(id))], seen: true);
            }

            return visible;

            bool IsHidden(Guid id) => Hides(libraryManager.GetItemById(id), user);

            bool HoldsSeenTitle(Guid id) => !switchedOffToo && libraryManager.GetItemById(id) is BoxSet collection
                && Array.Exists(collection.LinkedChildren, link => link.ItemId is { } title && visible.Contains(title));

            HashSet<Guid> In(IReadOnlyCollection<Guid>? folders, bool titles = false)
            {
                var query = rules();
                if (titles && query.IncludeItemTypes.Length == 0) query.ExcludeItemTypes = [BaseItemKind.BoxSet, BaseItemKind.Playlist];
                else if (titles)
                {
                    query.IncludeItemTypes = [.. query.IncludeItemTypes.Where(kind => kind is not (BaseItemKind.BoxSet or BaseItemKind.Playlist))];
                    if (query.IncludeItemTypes.Length == 0) return [];
                }

                if (folders != null) query.TopParentIds = [.. folders];
                // Without a place Jellyfin adds the user's libraries itself, but only to a query that names no items.
                if (folders is not { Count: 0 }) query.ItemIds = [.. left];
                return [.. libraryManager.GetItemIds(query).Where(left.Contains)];
            }

            void Settle(HashSet<Guid> items, bool seen)
            {
                if (seen) visible.UnionWith(items);
                left.ExceptWith(items);
            }
        }

        private static bool MayOpen(User user, Guid library)
        {
            var blocked = user.GetPreferenceValues<Guid>(PreferenceKind.BlockedMediaFolders);
            return blocked.Length > 0 ? !blocked.Contains(library)
                : user.HasPermission(PermissionKind.EnableAllFolders) || user.GetPreferenceValues<Guid>(PreferenceKind.EnabledFolders).Contains(library);
        }

        private static HashSet<Guid> FoldersOf(IEnumerable<CollectionFolder> libraries) => libraries.SelectMany(library => library.PhysicalFolderIds).ToHashSet();
    }
}
