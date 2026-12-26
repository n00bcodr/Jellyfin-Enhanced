using System;
using System.Collections.Generic;
using System.Linq;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.HiddenContent
{
    /// <summary>
    /// Which hidden-content entries stand for the same title, and where a new one is stored. The client has the same
    /// rules in <c>client/src/features/hidden-content/model.ts</c>.
    /// </summary>
    internal static class HiddenContentTitles
    {
        private static readonly string[] AnyKind = ["movie", "tv"];

        /// <summary>
        /// The storage key for <paramref name="item"/>: its item id; without one <c>tmdb-{id}</c>, or
        /// <c>tmdb-{movie|tv}-{id}</c> when that key already holds a title of the other kind (TMDB numbers films and
        /// shows separately). Null when the item has neither id.
        /// </summary>
        internal static string? Key(IReadOnlyDictionary<string, HiddenContentItem> items, HiddenContentItem item)
        {
            if (!string.IsNullOrEmpty(item.ItemId)) return item.ItemId;
            if (string.IsNullOrEmpty(item.TmdbId)) return null;
            var plain = $"tmdb-{item.TmdbId}";
            var kinds = Kinds(item.Type);
            if (kinds.Length != 1) return plain;
            var typed = $"tmdb-{kinds[0]}-{item.TmdbId}";
            var heldByOther = items.TryGetValue(plain, out var held) && !Kinds(held?.Type).Contains(kinds[0]);
            return heldByOther || items.ContainsKey(typed) ? typed : plain;
        }

        /// <summary>
        /// The entry that already hides <paramref name="item"/>, one that hides it everywhere when there are several: the entry under
        /// <paramref name="key"/>, one with the same item id in either spelling, or, for an item known only by its TMDB
        /// id, one of the same TMDB title.
        /// </summary>
        internal static HiddenContentItem? Find(IReadOnlyDictionary<string, HiddenContentItem> items, string key, HiddenContentItem item)
        {
            var kinds = Kinds(item.Type);
            var id = Undashed(item.ItemId);
            bool SameTitle(HiddenContentItem stored) => id.Length > 0
                ? string.Equals(Undashed(stored.ItemId), id, StringComparison.OrdinalIgnoreCase)
                : stored.TmdbId == item.TmdbId && Kinds(stored.Type).Intersect(kinds).Any();
            return items.Where(entry => entry.Value != null && (entry.Key == key || SameTitle(entry.Value)))
                .Select(entry => entry.Value)
                .OrderByDescending(stored => string.Equals(ScopeOf(stored), "global", StringComparison.OrdinalIgnoreCase))
                .FirstOrDefault();
        }

        /// <summary>Where <paramref name="item"/> is hidden: an entry without a scope is hidden everywhere.</summary>
        internal static string ScopeOf(HiddenContentItem item) => string.IsNullOrEmpty(item.HideScope) ? "global" : item.HideScope;

        private static string Undashed(string? id) => (id ?? string.Empty).Replace("-", string.Empty, StringComparison.Ordinal);

        // Both kinds when the type does not say; none for what has TMDB numbers of its own. A Seerr collection is stored as a film.
        private static string[] Kinds(string? type) => type?.ToLowerInvariant() switch
        {
            "movie" or "collection" => ["movie"],
            "series" or "tv" => ["tv"],
            "episode" or "season" or "person" => [],
            _ => AnyKind,
        };
    }
}
