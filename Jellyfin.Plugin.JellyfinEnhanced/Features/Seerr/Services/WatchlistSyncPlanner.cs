using System;
using System.Collections.Generic;
using System.Linq;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services
{
    public enum WatchlistRemovalSource
    {
        Off,
        Jellyfin,
        Seerr,
        Both
    }

    /// <summary>
    /// The decision logic of the watchlist removal sync, free of any I/O so it can be tested.
    ///
    /// The idea: remember which items were on BOTH watchlists after the last pass. An item
    /// from that list that is now missing from one side was removed there on purpose (or
    /// watched, which drops it from the Jellyfin watchlist). An item that was only ever on
    /// one side is a pending addition and is never treated as a removal.
    /// </summary>
    public static class WatchlistSyncPlanner
    {
        public static string Key(string mediaType, int tmdbId) => $"{mediaType}:{tmdbId}";

        public static WatchlistRemovalSource ParseMode(string? value)
        {
            if (string.IsNullOrWhiteSpace(value)) return WatchlistRemovalSource.Jellyfin;
            return value.Trim().ToLowerInvariant() switch
            {
                "jellyfin" => WatchlistRemovalSource.Jellyfin,
                "seerr" => WatchlistRemovalSource.Seerr,
                "both" => WatchlistRemovalSource.Both,
                _ => WatchlistRemovalSource.Off
            };
        }

        public static bool HonoursJellyfinRemovals(WatchlistRemovalSource mode)
            => mode == WatchlistRemovalSource.Jellyfin || mode == WatchlistRemovalSource.Both;

        public static bool HonoursSeerrRemovals(WatchlistRemovalSource mode)
            => mode == WatchlistRemovalSource.Seerr || mode == WatchlistRemovalSource.Both;

        /// <summary>
        /// The removal sync only has something to do when a watchlist feature is in use
        /// together with a removal source, so installs that never touched watchlists are
        /// left alone.
        /// </summary>
        public static bool IsActive(PluginConfiguration? config)
            => config != null
               && config.JellyseerrEnabled
               && ParseMode(config.WatchlistRemovalSync) != WatchlistRemovalSource.Off
               && (config.SyncJellyfinWatchlistToSeerr || config.SyncJellyseerrWatchlist || config.AddRequestedMediaToWatchlist);

        /// <summary>Names somebody's account on the Seerr the removal sync works with: the first address, with its key.</summary>
        /// <param name="config">The settings.</param>
        /// <param name="account">The person's id there. One that was deleted and made again has another one, and an empty list.</param>
        /// <returns>Equal for the same address, key and account only.</returns>
        internal static string SeerrOf(PluginConfiguration config, string account)
            => SeerrCaches.SourceOf(SeerrAddresses.Parse(config.JellyseerrUrls, SeerrAddressSeparators.Lines).FirstOrDefault(), config.JellyseerrApiKey) + ":" + account;

        /// <summary>
        /// What was on both lists after the last pass; nothing when that was with another Seerr or account, as before a first run.
        /// An account that was made at another time is another one, whatever its number: Seerr has a new database, and an empty
        /// list. A note that does not say when is about one that was there when it was written.
        /// </summary>
        /// <param name="state">What the last pass left.</param>
        /// <param name="config">The settings of now.</param>
        /// <param name="account">The person's account in Seerr now, if there is one.</param>
        /// <returns>Keys as <see cref="Key"/> makes them.</returns>
        internal static IReadOnlyCollection<string> SyncedBefore(WatchlistSyncState state, PluginConfiguration config, SeerrLinkedUsers.Account? account)
        {
            if (state.Seerr != null && state.Seerr != SeerrOf(config, account?.Id ?? string.Empty)) return [];
            if (account?.MadeAt is not { } made) return state.Synced;
            return (state.AccountMadeAt is { } noted ? made != noted : made > state.UpdatedAt) ? [] : state.Synced;
        }

        /// <summary>What was on both lists after this pass, for <see cref="SyncedBefore"/> of the next one.</summary>
        /// <param name="synced">Keys as <see cref="Key"/> makes them.</param>
        /// <param name="config">The settings.</param>
        /// <param name="account">The person's account in Seerr.</param>
        internal static WatchlistSyncState NoteOf(IEnumerable<string> synced, PluginConfiguration config, SeerrLinkedUsers.Account account) => new()
        {
            Synced = synced.OrderBy(key => key, StringComparer.Ordinal).ToList(),
            UpdatedAt = DateTime.UtcNow,
            Seerr = SeerrOf(config, account.Id),
            AccountMadeAt = account.MadeAt,
        };

        public sealed record Plan(
            HashSet<string> RemoveFromSeerr,
            HashSet<string> RemoveFromJellyfin,
            HashSet<string> NextSynced);

        /// <param name="previous">Items that were on both lists after the last pass.</param>
        /// <param name="jellyfin">Items currently on the user's Jellyfin watchlist.</param>
        /// <param name="seerr">Items currently on the user's Seerr watchlist.</param>
        /// <param name="inLibrary">Items that still exist in the Jellyfin library. An item that
        /// vanished from the library is not a watchlist removal, so it is left alone.</param>
        public static Plan Compute(
            IReadOnlyCollection<string> previous,
            IReadOnlySet<string> jellyfin,
            IReadOnlySet<string> seerr,
            IReadOnlySet<string> inLibrary,
            WatchlistRemovalSource mode)
        {
            var removeFromSeerr = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var removeFromJellyfin = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var next = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var previousSet = new HashSet<string>(previous, StringComparer.OrdinalIgnoreCase);

            if (mode != WatchlistRemovalSource.Off)
            {
                foreach (var key in previousSet)
                {
                    var onJellyfin = jellyfin.Contains(key);
                    var onSeerr = seerr.Contains(key);

                    if (onJellyfin && onSeerr)
                    {
                        next.Add(key);
                    }
                    else if (!onJellyfin && onSeerr)
                    {
                        // Gone from Jellyfin. Only a removal if the item is still in the library.
                        if (inLibrary.Contains(key) && HonoursJellyfinRemovals(mode)) removeFromSeerr.Add(key);
                        else next.Add(key);
                    }
                    else if (onJellyfin && !onSeerr)
                    {
                        if (HonoursSeerrRemovals(mode)) removeFromJellyfin.Add(key);
                        else next.Add(key);
                    }
                    // On neither list: removed everywhere, forget it.
                }

                // Anything now on both lists is in sync, whether it was added to both by hand,
                // by a sync task or by a request.
                foreach (var key in jellyfin)
                {
                    if (seerr.Contains(key)) next.Add(key);
                }
            }

            return new Plan(removeFromSeerr, removeFromJellyfin, next);
        }
    }
}
