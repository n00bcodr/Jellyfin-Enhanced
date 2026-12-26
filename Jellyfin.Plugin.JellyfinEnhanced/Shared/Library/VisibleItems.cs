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

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Library
{
    /// <summary>
    /// Which of a few items a user may see, by the rules Jellyfin applies to that user's own lists. Jellyfin leaves the
    /// user's libraries out of a query that names its items, and asked for the libraries it works out the user's views, for
    /// which it reads every collection there is: longer than everything else a screen of posters waits for. An item is in a
    /// view when the folder at its top is one of that view's, so the question is asked in parts, the cheap ones first, and
    /// Jellyfin's own list of views is needed only for what no part has settled.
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
        /// Whether nothing hides a title from the user: they see every library, no rule about titles limits them, they see
        /// every channel, whose films and series are items like those of a library, and no library is switched off.
        /// </summary>
        public static bool SeesEverything(ILibraryManager libraryManager, User user)
            => SeesEveryLibrary(user) && !LimitedByTitle(user)
                && user.GetPreferenceValues<Guid>(PreferenceKind.BlockedChannels).Length == 0 && user.HasPermission(PermissionKind.EnableAllChannels)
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

            // Whether the user has a view of the collections depends on whether they see one: one of these will do.
            var ofCollections = FoldersOf(own[true]);
            ofCollections.ExceptWith(open);
            if (left.Count > 0 && ofCollections.Count > 0 && rules().IncludeItemTypes is var kinds && (kinds.Length == 0 || kinds.Contains(BaseItemKind.BoxSet)))
            {
                var collections = In(ofCollections);
                if (collections.Any(id => libraryManager.GetItemById(id) is BoxSet collection && collection.IsVisible(user))) Settle(collections, seen: true);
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
                Settle(In(views.TopParentIds), seen: true);
            }

            return visible;

            HashSet<Guid> In(IReadOnlyCollection<Guid>? folders)
            {
                var query = rules();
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
