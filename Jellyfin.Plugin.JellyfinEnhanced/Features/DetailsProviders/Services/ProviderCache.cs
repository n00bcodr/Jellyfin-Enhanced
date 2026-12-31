using System;
using System.Collections.Concurrent;
using System.Linq;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services
{
    /// <summary>What the caches of provider answers (MDBList, DoesTheDogDie, Wikidata awards) keep.</summary>
    internal static class ProviderCache
    {
        /// <summary>Failed lookups remembered beside the answers, so that an outage pushes no answer out.</summary>
        internal const int MaxFailures = 1000;

        /// <summary>Whether an entry read from disk has a time that can be one. The others (null: no entry at all) are left out
        /// and asked for again.</summary>
        public static bool IsUsable(long? fetchedAtUnixMs) =>
            fetchedAtUnixMs >= DateTimeOffset.MinValue.ToUnixTimeMilliseconds() && fetchedAtUnixMs <= DateTimeOffset.MaxValue.ToUnixTimeMilliseconds();

        /// <summary>
        /// Expired entries that hold nothing go at once; past its limit, the oldest answers or failures. Expired answers
        /// that hold something stay: they are what a failed refresh of their title falls back on.
        /// </summary>
        /// <param name="facts">Of an entry: whether it holds something, whether it is an answer (not a failed lookup), and
        /// when it was fetched.</param>
        public static void Trim<T>(ConcurrentDictionary<string, T> cache, int maxAnswers, Func<T, bool> isExpired, Func<T, (bool Found, bool Confirmed, long FetchedAt)> facts)
        {
            foreach (var entry in cache.Where(e => !facts(e.Value).Found && isExpired(e.Value)).ToList()) cache.TryRemove(entry);
            foreach (var (confirmed, limit) in new[] { (true, maxAnswers), (false, MaxFailures) })
            {
                var kind = cache.Where(e => facts(e.Value).Confirmed == confirmed).ToList();
                foreach (var entry in kind.OrderBy(e => facts(e.Value).FetchedAt).Take(kind.Count - limit)) cache.TryRemove(entry);
            }
        }
    }
}
