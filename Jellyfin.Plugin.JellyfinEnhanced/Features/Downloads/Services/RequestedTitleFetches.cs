using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads.Services
{
    using RequestedTitles = HashSet<(string MediaType, int TmdbId)>;

    /// <summary>
    /// The Seerr request lists that scope a non-admin's Downloads rows, shared only while one is being fetched: a
    /// poll sends arr/queue and arr/history together, so the second joins the first's fetch. A finished fetch is
    /// never reused, so every poll sees a request made or removed since the last one.
    /// </summary>
    internal static class RequestedTitleFetches
    {
        // Keyed by user-cache generation (a config save or a user import moves it), Seerr, Jellyfin user and Seerr user. The generation
        // moves some time after the settings are replaced, and a caller from before a save may come after it.
        private static readonly ConcurrentDictionary<string, Lazy<Task<RequestedTitles?>>> InFlight = new(StringComparer.Ordinal);

        /// <summary>
        /// Runs <paramref name="fetch"/>, or joins the one already running for the same Jellyfin user, Seerr, Seerr user and
        /// generation.
        /// </summary>
        /// <param name="jellyfinUserId">The calling Jellyfin user.</param>
        /// <param name="seerrUserId">Their linked Seerr user id.</param>
        /// <param name="config">The settings <paramref name="fetch"/> asks Seerr with.</param>
        /// <param name="fetch">Reads that user's own requests from Seerr.</param>
        /// <returns>The user's requested titles, or null when no Seerr URL gave a usable answer.</returns>
        internal static Task<RequestedTitles?> ShareAsync(string jellyfinUserId, string seerrUserId, PluginConfiguration config, Func<Task<RequestedTitles?>> fetch)
        {
            var generation = SeerrCaches.UserCacheGeneration.ToString(CultureInfo.InvariantCulture);
            var key = string.Join(':', generation, SeerrCaches.SourceOf(config.JellyseerrUrls, config.JellyseerrApiKey), jellyfinUserId, seerrUserId);
            var mine = new Lazy<Task<RequestedTitles?>>(fetch, LazyThreadSafetyMode.ExecutionAndPublication);
            var leader = InFlight.GetOrAdd(key, mine);
            var task = leader.Value;
            if (ReferenceEquals(leader, mine))
            {
                _ = task.ContinueWith(
                    _ => InFlight.TryRemove(new KeyValuePair<string, Lazy<Task<RequestedTitles?>>>(key, mine)),
                    CancellationToken.None,
                    TaskContinuationOptions.ExecuteSynchronously,
                    TaskScheduler.Default);
            }
            else if (task.IsCompleted)
            {
                // Finished just before its entry was removed: this caller arrived after the fetch.
                return fetch();
            }

            return task;
        }
    }
}
