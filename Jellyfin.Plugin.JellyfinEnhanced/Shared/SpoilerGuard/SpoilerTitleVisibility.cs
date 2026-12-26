using System;
using System.Collections.Generic;
using System.Linq;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    /// <summary>
    /// The series and films a user may see, by the rules Jellyfin applies to that user's own item lists: library
    /// access, maximum parental rating, blocked unrated items, and blocked or allowed tags. A Spoiler Guard entry names
    /// its title, so a title the user may not see is never armed for them and never sent back to them.
    /// </summary>
    internal static class SpoilerTitleVisibility
    {
        /// <summary>
        /// Those of <paramref name="titles"/> that Jellyfin lets <paramref name="user"/> see: the user's libraries, parental
        /// rating, unrated items and tags (see <see cref="LimitedTo"/>). Null when the user has none of those restrictions, so
        /// every title is visible. Every page load asks this about the titles in the user's list.
        /// </summary>
        public static HashSet<Guid>? VisibleTitles(ILibraryManager libraryManager, User user, IEnumerable<Guid> titles)
            => LimitedTo(user) == null ? null : VisibleItems.Among(libraryManager, user, titles, () => LimitedTo(user)!);

        /// <summary>
        /// Everything about a user that Jellyfin's rules for series and films look at, as text: users with the same text see
        /// the same titles. All permissions and lists are in it, so it can only tell more users apart than there is need to.
        /// </summary>
        public static string RightsOf(User user)
        {
            var text = new System.Text.StringBuilder(512);
            text.Append(user.MaxParentalRatingScore).Append('.').Append(user.MaxParentalRatingSubScore).Append('.').Append(user.DisplayCollectionsView).Append('.').Append(user.DisplayMissingEpisodes);
            foreach (var permission in user.Permissions.OrderBy(p => p.Kind)) text.Append('|').Append((int)permission.Kind).Append(permission.Value ? '+' : '-');
            foreach (var list in user.Preferences.OrderBy(p => p.Kind)) text.Append('|').Append((int)list.Kind).Append('=').Append(list.Value?.Length).Append(':').Append(list.Value);
            return text.ToString();
        }

        /// <summary>The query for every series and film the user may see; null when no rule hides one from them.</summary>
        private static InternalItemsQuery? LimitedTo(User user)
        {
            if (VisibleItems.SeesEveryLibrary(user) && !VisibleItems.LimitedByTitle(user)) return null;
            return new InternalItemsQuery(user)
            {
                IncludeItemTypes = new[] { BaseItemKind.Series, BaseItemKind.Movie },
                IsVirtualItem = false,
                Recursive = true,
                GroupByPresentationUniqueKey = false,
                // Another version of a film is a movie the user may see like the film, though Jellyfin's lists leave it out.
                IncludeOwnedItems = true,
            };
        }

        /// <summary>
        /// Removes from <paramref name="state"/>, a copy read for one response, the series and film entries the user
        /// <paramref name="user"/> returns may not see (an unknown user sees none). The user is looked up only when
        /// the list names a series or film: every page load's bootstrap comes here. The stored file is not changed:
        /// an entry guards its title again if the user is later allowed to see it.
        /// </summary>
        public static UserSpoilerBlur WithoutHiddenTitles(ILibraryManager libraryManager, Func<User?> user, UserSpoilerBlur state)
        {
            var hidden = HiddenKeys(libraryManager, user, state);
            if (hidden == null) return state;
            foreach (var key in state.Series.Keys.Where(hidden).ToList()) state.Series.Remove(key);
            foreach (var key in state.Movies.Keys.Where(hidden).ToList()) state.Movies.Remove(key);
            return state;
        }

        /// <summary>
        /// The other half of <see cref="WithoutHiddenTitles"/>, for a document that replaces the stored one: adds to
        /// <paramref name="replacement"/> the entries of <paramref name="stored"/> that a read leaves out and the
        /// replacement therefore cannot name. An entry the user may see and the replacement leaves out stays removed.
        /// </summary>
        public static void KeepHiddenTitles(ILibraryManager libraryManager, Func<User?> user, UserSpoilerBlur stored, UserSpoilerBlur replacement)
        {
            var hidden = HiddenKeys(libraryManager, user, stored);
            if (hidden == null) return;
            foreach (var (key, entry) in stored.Series.Where(e => hidden(e.Key))) replacement.Series.TryAdd(key, entry);
            foreach (var (key, entry) in stored.Movies.Where(e => hidden(e.Key))) replacement.Movies.TryAdd(key, entry);
        }

        /// <summary>The keys among <paramref name="keys"/> that <see cref="WithoutHiddenTitles"/> would leave in the user's list.</summary>
        public static IReadOnlyList<string> VisibleKeys(ILibraryManager libraryManager, User user, IReadOnlyList<string> keys)
        {
            var visible = keys.Count == 0 ? null : VisibleTitles(libraryManager, user, TitlesOf(keys));
            return visible == null ? keys : keys.Where(key => Guid.TryParse(key, out var id) && visible.Contains(id)).ToList();
        }

        /// <summary>Whether a series or film key of <paramref name="state"/> is hidden from the user; null when none is.</summary>
        private static Func<string, bool>? HiddenKeys(ILibraryManager libraryManager, Func<User?> user, UserSpoilerBlur state)
        {
            if (state.Series.Count == 0 && state.Movies.Count == 0) return null;
            var owner = user();
            var visible = owner == null ? new HashSet<Guid>() : VisibleTitles(libraryManager, owner, TitlesOf(state.Series.Keys.Concat(state.Movies.Keys)));
            if (visible == null) return null;
            return key => !Guid.TryParse(key, out var id) || !visible.Contains(id);
        }

        private static IEnumerable<Guid> TitlesOf(IEnumerable<string> keys)
            => keys.Select(key => Guid.TryParse(key, out var id) ? id : Guid.Empty).Where(id => id != Guid.Empty);
    }
}
