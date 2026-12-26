using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads.Services
{
    /// <summary>
    /// Whether an approved request's title is missing from every enabled Radarr or Sonarr instance (an orphaned
    /// request). Rows and requests that ask about the same title while a lookup runs (a show's season requests, two
    /// Requests tabs, two users) wait for it instead of asking every instance again. The answer says only what the
    /// *arr instances hold, never who asked: which rows a caller sees is decided before this.
    /// </summary>
    internal sealed class ArrOrphanLookup
    {
        private static readonly BoundedMap<string, (bool Missing, DateTime Expires)> Answers = new(2000);

        // The lookup running for each key.
        private static readonly ConcurrentDictionary<string, Shared> InFlight = new();

        // How long one shared lookup may run: each instance call's 10 s HTTP timeout plus room for
        // the SSRF guard's DNS lookup, which runs before that timeout starts.
        private static readonly TimeSpan Deadline = TimeSpan.FromSeconds(15);

        private readonly ArrInstanceClient _client;

        internal ArrOrphanLookup(ArrInstanceClient client)
        {
            _client = client;
        }

        /// <summary>Gets how many lookups are running (tests).</summary>
        internal static int RunningForTest => InFlight.Count;

        /// <summary>Gets how many callers wait for the lookup that has the most of them (tests).</summary>
        internal static int MostWaitersForTest => InFlight.Values.Select(lookup => Volatile.Read(ref lookup.Waiters)).DefaultIfEmpty().Max();

        // One shared lookup and the callers still waiting for it.
        private sealed class Shared
        {
            public int Waiters;
            public Lazy<Task<bool>> Run = null!;
        }

        /// <summary>The enabled Sonarr or Radarr instances one load's orphan checks ask, with their fingerprint.</summary>
        /// <param name="Instances">The instances.</param>
        /// <param name="Fingerprint">Identifies them (see <see cref="FingerprintOf"/>).</param>
        internal sealed record Scope(List<ArrInstance> Instances, string Fingerprint)
        {
            /// <summary>The scope of <paramref name="instances"/>, or null when none is enabled.</summary>
            /// <param name="instances">The enabled instances.</param>
            /// <returns>The scope, or null.</returns>
            internal static Scope? Of(List<ArrInstance> instances)
                => instances.Count == 0 ? null : new Scope(instances, FingerprintOf(instances));
        }

        /// <summary>True only when every instance of <paramref name="scope"/> answered and none has the title.</summary>
        /// <param name="isTv">A Sonarr series rather than a Radarr movie.</param>
        /// <param name="id">The TVDB id of a series, the TMDB id of a movie.</param>
        /// <param name="scope">The title type's instances, read once per load.</param>
        /// <param name="last">An answer whose time is over will do: the caller asks again at once.</param>
        /// <param name="ct">The caller's own request.</param>
        /// <returns>Whether the title is missing everywhere.</returns>
        internal async Task<bool> IsMissingAsync(bool isTv, int? id, Scope? scope, bool last, CancellationToken ct)
        {
            if (!id.HasValue || id <= 0) return false;
            if (scope == null) return false;

            // Answers belong to the instances that gave them, so a lookup or answer from before a changed
            // instance list, URL or API key is never handed to a caller on the new one.
            var key = $"{(isTv ? "tv" : "movie")}:{id}@{scope.Fingerprint}";
            if (Answers.TryGetValue(key, out var cached) && (last || cached.Expires > DateTime.UtcNow)) return cached.Missing;

            // The shared lookup doesn't take this caller's token, so a caller that goes away can't fail it
            // for the others; each caller still stops waiting when its own request is aborted, and one that
            // has already gone starts nothing.
            ct.ThrowIfCancellationRequested();
            var candidate = new Shared();
            candidate.Run = new Lazy<Task<bool>>(() => RunAsync(key, isTv, id.Value, scope.Instances, candidate));
            var lookup = InFlight.GetOrAdd(key, candidate);
            Interlocked.Increment(ref lookup.Waiters);
            try
            {
                return await lookup.Run.Value.WaitAsync(ct).ConfigureAwait(false);
            }
            finally
            {
                Interlocked.Decrement(ref lookup.Waiters);
            }
        }

        // Asks every instance once, within Deadline, keeps the answer for 5 minutes, then
        // leaves the in-flight map.
        private async Task<bool> RunAsync(string key, bool isTv, int id, List<ArrInstance> instances, Shared self)
        {
            try
            {
                // A lookup that finished between the caller's cache check and this one starting.
                if (Answers.TryGetValue(key, out var cached) && cached.Expires > DateTime.UtcNow) return cached.Missing;

                using var deadline = new CancellationTokenSource(Deadline);
                var outcomes = await Task.WhenAll(instances.Select(instance => AskAsync(instance, isTv, id, deadline.Token))).ConfigureAwait(false);
                var missing = outcomes.All(o => o.Error == null && o.Match == null);
                // An instance that didn't answer leaves it unsettled. As when every caller ran its own
                // lookup, that is kept while a caller still waits for it, and dropped when they all left
                // (an aborted lookup used to keep nothing).
                if (missing || outcomes.Any(o => o.Match != null) || Volatile.Read(ref self.Waiters) > 0)
                    Answers[key] = (missing, DateTime.UtcNow.AddMinutes(5));
                return missing;
            }
            finally
            {
                InFlight.TryRemove(new KeyValuePair<string, Shared>(key, self));
            }
        }

        private async Task<ArrFetchOutcome> AskAsync(ArrInstance instance, bool isTv, int id, CancellationToken deadline)
        {
            try
            {
                // WaitAsync too: the SSRF guard's DNS lookup can't always be cancelled once it runs.
                return await (isTv
                    ? _client.FetchSeriesInfoFromInstance(instance, id, deadline)
                    : _client.FetchMovieInfoFromInstance(instance, id, deadline)).WaitAsync(deadline).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (deadline.IsCancellationRequested)
            {
                var what = isTv ? $"Sonarr series (TVDB {id})" : $"Radarr movie (TMDB {id})";
                _client.LogFailure(instance, what, "timeout", $"Timeout fetching {what} from {instance.Name}: no answer within {Deadline.TotalSeconds:0} s");
                return new ArrFetchOutcome { Error = "timeout" };
            }
        }

        // Identifies the instances an answer came from: their URLs and API keys, hashed so the
        // API keys are not kept in cache keys.
        private static string FingerprintOf(List<ArrInstance> instances)
        {
            var joined = string.Join("\n", instances.Select(i => (i.Url ?? string.Empty).Trim().TrimEnd('/') + "\t" + i.ApiKey));
            return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(joined)), 0, 8);
        }
    }
}
