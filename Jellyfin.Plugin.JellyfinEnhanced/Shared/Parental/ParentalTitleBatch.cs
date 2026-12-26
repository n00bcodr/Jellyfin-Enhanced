using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental
{
    /// <summary>
    /// A caller's parental limit over many titles at once, for lists that do not come from Seerr (calendar events,
    /// downloads). Each unknown title costs a Seerr lookup, so they run a few at a time and stop after a while.
    /// </summary>
    internal static class ParentalTitleBatch
    {
        /// <summary>How long one answer may wait for its titles to be rated.</summary>
        internal static readonly TimeSpan Budget = TimeSpan.FromSeconds(12);

        private const int LookupsAtOnce = 8;

        /// <summary>
        /// The entry for a list's <c>errors</c> that says why rows may be missing. It names no title and no number: that
        /// would tell the caller what is hidden from them. The pages know it by its code.
        /// </summary>
        internal static object UncheckedError { get; } = new
        {
            instanceName = "Seerr",
            source = "Seerr",
            reason = "some titles could not be checked against your parental limit",
            code = "titles_unchecked",
        };

        /// <summary>What a caller with a parental limit may see.</summary>
        /// <param name="Titles">The permitted titles.</param>
        /// <param name="SomeUnchecked">Whether any title is left out only because it could not be checked.</param>
        internal sealed record Verdict(IReadOnlySet<(string MediaType, int TmdbId)> Titles, bool SomeUnchecked)
        {
            /// <summary>Whether a row's title may be shown; a row without a title is unchecked.</summary>
            /// <param name="title">The row's title, or null when it has no TMDB id.</param>
            internal bool Permits((string MediaType, int TmdbId)? title) => title is { } known && Titles.Contains(known);
        }

        /// <summary>
        /// The titles this caller may see. A title that could not be checked, or not in time, is left out: unchecked is
        /// hidden.
        /// </summary>
        /// <param name="filter">The parental filter.</param>
        /// <param name="titles">The titles, as ("movie"|"tv", TMDB id); null for a row without a TMDB id.</param>
        /// <param name="jellyfinUserId">The caller.</param>
        /// <param name="userLookup">The caller's per-request user lookup (see <see cref="SeerrParentalFilter.TryGetRestrictedPolicy"/>).</param>
        /// <param name="ct">Stops when the caller has gone away.</param>
        /// <param name="clock">What <see cref="Budget"/> runs on; null is the system's.</param>
        /// <returns>What the caller may see, or null when the caller has no limit and nothing needs hiding.</returns>
        internal static async Task<Verdict?> PermittedAsync(
            SeerrParentalFilter filter,
            IEnumerable<(string MediaType, int TmdbId)?> titles,
            string? jellyfinUserId,
            Func<Guid, JUser?> userLookup,
            CancellationToken ct,
            TimeProvider? clock = null)
        {
            if (!filter.TryGetRestrictedPolicy(jellyfinUserId, out var policy, userLookup)) return null;

            var asked = titles.Distinct().ToList();
            var checks = new ConcurrentDictionary<(string MediaType, int TmdbId), SeerrParentalFilter.TitleCheck>();
            using var timeUp = new CancellationTokenSource(Budget, clock ?? TimeProvider.System);
            using var budget = CancellationTokenSource.CreateLinkedTokenSource(ct, timeUp.Token);
            try
            {
                await Parallel.ForEachAsync(asked.OfType<(string MediaType, int TmdbId)>(), new ParallelOptions { MaxDegreeOfParallelism = LookupsAtOnce, CancellationToken = budget.Token }, async (title, token) =>
                {
                    checks[title] = await filter.CheckTitleAsync(title.MediaType, title.TmdbId, policy, token).ConfigureAwait(false);
                }).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                // Over budget: titles not checked yet stay hidden.
            }

            // Read once: a check that ends after the time is up changes nothing any more.
            var done = checks.ToArray();
            return new Verdict(
                done.Where(check => check.Value == SeerrParentalFilter.TitleCheck.Permitted).Select(check => check.Key).ToHashSet(),
                asked.Count > done.Count(check => check.Value != SeerrParentalFilter.TitleCheck.Unchecked));
        }
    }
}
