using System;
using System.Threading;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services
{
    /// <summary>
    /// How many lookups that cost the administrator's provider quota each account may start in one window of time.
    /// Every signed-in account may open details pages, so without a share one of them could use the quota up for all.
    /// Kept in memory: a restart starts every account's window again, and so does another key, whose quota nobody has used.
    /// </summary>
    internal sealed class UserLookupBudget(int lookupsPerWindow, TimeSpan window)
    {
        // Comparing the key, forgetting and counting are one step: two people can be the first with a new key.
        private readonly Lock _step = new();
        private readonly BoundedMap<string, (DateTimeOffset Start, int Lookups)> _used = new(4096, comparer: StringComparer.Ordinal);
        private string? _apiKey;

        /// <summary>Counts one lookup for <paramref name="user"/>; false when its share for the current window is used up.</summary>
        /// <param name="user">The account.</param>
        /// <param name="apiKey">The key whose quota the lookup costs.</param>
        /// <param name="now">The time.</param>
        public bool TryUse(string user, string? apiKey, DateTimeOffset now)
        {
            var allowed = false;
            lock (_step)
            {
                if (apiKey != _apiKey)
                {
                    _apiKey = apiKey;
                    _used.Clear();
                }

                _used.Update(user, used =>
                {
                    if (used.Lookups == 0 || now - used.Start >= window) used = (now, 0);
                    allowed = used.Lookups < lookupsPerWindow;
                    return allowed ? (used.Start, used.Lookups + 1) : used;
                });
            }

            return allowed;
        }
    }
}
