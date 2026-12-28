using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations;
using MediaBrowser.Controller.Entities;
using Microsoft.EntityFrameworkCore;

namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Extensions
{
    /// <summary>A library item that carries a provider id; <paramref name="Kind"/> is null when it is not known.</summary>
    public readonly record struct ProviderMatch(Guid ItemId, BaseItemKind? Kind);

    public static class JellyfinDbExtension
    {
        // Jellyfin's stand-in for every title that was deleted.
        private static readonly Guid Deleted = new("00000000-0000-0000-0000-000000000001");

        /// <summary>
        /// Every library item that carries one of the provider ids, with its kind: a number alone does not name a
        /// title (TMDB numbers movies and series separately), and one title can be in several libraries.
        /// </summary>
        public static async Task<Dictionary<(string Provider, string Value), List<ProviderMatch>>>
            GetItemIdsByProvidersBatchAsync(
                this IDbContextFactory<JellyfinDbContext> dbContextFactory,
                IReadOnlyCollection<(string Provider, string Value)> providers,
                CancellationToken ct = default)
        {
            var matches = new Dictionary<(string Provider, string Value), List<ProviderMatch>>();
            if (providers.Count == 0)
                return matches;

            await using var db = await dbContextFactory.CreateDbContextAsync(ct);

            foreach (var group in providers.GroupBy(p => p.Provider, p => p.Value))
            {
                var provider = group.Key;
                var values = group.Distinct().ToList();
                var rows = await (
                    from p in db.BaseItemProviders
                    where p.ProviderId == provider && values.Contains(p.ProviderValue)
                    join i in db.BaseItems on p.ItemId equals i.Id into items
                    from item in items.DefaultIfEmpty()
                    select new { p.ProviderValue, p.ItemId, Type = item == null ? null : item.Type }).ToListAsync(ct);
                foreach (var value in rows.GroupBy(r => r.ProviderValue))
                    matches[(provider, value.Key)] = value.Select(r => new ProviderMatch(r.ItemId, KindOf(r.Type))).Distinct().ToList();
            }

            return matches;
        }

        /// <summary>
        /// The items that carry one of these numbers of the provider, from an index. Jellyfin's own question for them
        /// compares the numbers of every item: with these ids it has only a few to look at, and answers the same.
        /// </summary>
        public static Guid[] GetItemIdsByProviderValues(this IDbContextFactory<JellyfinDbContext> dbContextFactory, string provider, IReadOnlyCollection<string> values)
        {
            if (values.Count == 0) return [];
            using var db = dbContextFactory.CreateDbContext();
            return db.BaseItemProviders.Where(p => p.ProviderId == provider && values.Contains(p.ProviderValue)).Select(p => p.ItemId).ToArray();
        }

        /// <summary>
        /// By user, the items with a like of theirs on record. An item can have several records of one user, and only
        /// Jellyfin knows which of them counts: whatever is not in here is not liked, whatever is has to be asked about.
        /// </summary>
        public static Dictionary<Guid, HashSet<Guid>> GetItemsWithALike(this IDbContextFactory<JellyfinDbContext> dbContextFactory)
        {
            using var db = dbContextFactory.CreateDbContext();
            return db.UserData
                .Where(state => state.Likes == true || state.Rating >= UserItemData.MinLikeValue)
                .Select(state => new { state.UserId, state.ItemId })
                .AsEnumerable()
                .GroupBy(state => state.UserId, state => state.ItemId)
                .ToDictionary(user => user.Key, user => user.ToHashSet());
        }

        /// <summary>
        /// The keys (<see cref="BaseItem.GetUserDataKeys"/>) of what a user had of titles that were deleted, by the moment of that:
        /// the keys of one title have the same one. Jellyfin keeps it aside and gives it to the next copy with such a key, at the
        /// end of its first read-in: from then on it is no longer here. With each key, whether they liked the title.
        /// </summary>
        public static ILookup<DateTime?, (string Key, bool IsLiked)> GetKeptAside(this IDbContextFactory<JellyfinDbContext> dbContextFactory, Guid user)
        {
            using var db = dbContextFactory.CreateDbContext();
            return db.UserData
                .Where(state => state.ItemId == Deleted && state.UserId == user)
                .Select(state => new { state.RetentionDate, state.CustomDataKey, IsLiked = state.Likes == true || state.Rating >= UserItemData.MinLikeValue })
                .AsEnumerable()
                .ToLookup(state => state.RetentionDate, state => (state.CustomDataKey, state.IsLiked));
        }

        // The stored type is the full class name, and Jellyfin names the kinds after its classes.
        private static BaseItemKind? KindOf(string? type)
            => type != null && Enum.TryParse<BaseItemKind>(type[(type.LastIndexOf('.') + 1)..], out var kind) ? kind : null;
    }
}
