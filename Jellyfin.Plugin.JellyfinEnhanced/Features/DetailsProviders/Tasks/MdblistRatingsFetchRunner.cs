using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Mdblist;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;
using Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Tasks
{
    /// <summary>
    /// Core for MdblistRatingsFetchTask: keeps mdblist-ratings.json warm by
    /// batch-fetching MDBList data for every title whose cached entry is
    /// missing or stale (MdblistService.NeedsFetch), then writing the full
    /// response into the cache. Doesn't touch Jellyfin's own
    /// CommunityRating/CriticRating fields; that's MdblistRatingsSyncTask's
    /// job, with no network calls of its own.
    ///
    /// ChunkSize was found empirically, not from MDBList's docs: a live test
    /// sending 244 tv ids in one call got back exactly 200 matched items with
    /// no error or truncation indicator, while a follow-up call for the 99
    /// remaining ids matched all 99 cleanly. That points to a silent per-call
    /// response cap around 200, not 18% of a real library genuinely lacking
    /// data, so a single call for the whole library isn't safe. ChunkSize
    /// keeps a margin under that observed ceiling.
    /// </summary>
    internal static class MdblistRatingsFetchRunner
    {
        // See the class doc comment for how this number was derived.
        private const int ChunkSize = 150;

        // Modest pacing between actual MDBList API calls so a large library
        // doesn't burst many chunk calls against MDBList's rate limits.
        private static readonly TimeSpan RequestPacing = TimeSpan.FromMilliseconds(250);

        /// <param name="libraryManager">The library.</param>
        /// <param name="mdblistService">The scores.</param>
        /// <param name="logger">The log.</param>
        /// <param name="reserve">How many requests to leave.</param>
        /// <param name="progress">Told how far it is.</param>
        /// <param name="cancellationToken">Ends the run.</param>
        /// <param name="batchesStored">Called when all batches are in the cache and single lookups still follow.</param>
        /// <param name="askFailedAgain">Titles whose lookup failed before this run are asked for at once, not after an hour: a task somebody
        /// starts again after a failure must not end well because it asked for nothing.</param>
        /// <returns>False when MDBList did not answer for every title it was to be asked for; stopping at the reserve is no failure.</returns>
        public static async Task<bool> RunAsync(
            ILibraryManager libraryManager,
            MdblistService mdblistService,
            Logger logger,
            int reserve,
            IProgress<double>? progress,
            CancellationToken cancellationToken,
            Action? batchesStored = null,
            bool askFailedAgain = false)
        {
            // Until the first batch any failure is one from before; later ones are somebody else's, a moment ago.
            var begun = long.MaxValue;
            bool Due(string mediaType, string id) => mdblistService.NeedsFetch(mediaType, id) || (askFailedAgain && mdblistService.FailedAtUnixMs(mediaType, id) <= begun);

            var status = await mdblistService.GetAccountStatusAsync(cancellationToken).ConfigureAwait(false);
            if (status == null)
            {
                logger.Warning("[MDBList] Ratings Fetch: could not reach MDBList to check account status (bad API key, or network issue). Skipping this run.");
                progress?.Report(100);
                return false;
            }

            var resetTime = DateTimeOffset.FromUnixTimeSeconds(status.RateLimitResetUnixSeconds);
            logger.Info($"[MDBList] Starting Ratings Fetch task ({status.RateLimitRemaining} of {status.RateLimit} requests remaining, will stop when only {reserve} are left, resets {resetTime:u})");
            progress?.Report(0);

            var allItems = libraryManager.GetItemIds(new InternalItemsQuery
            {
                IncludeItemTypes = new[] { BaseItemKind.Movie, BaseItemKind.Series },
                IsVirtualItem = false,
                Recursive = true,
            });

            logger.Info($"[MDBList] Found {allItems.Count} movies/series in Jellyfin library");

            var candidates = new List<(string MediaType, string TmdbId)>();
            var alreadyFreshCount = 0;
            foreach (var item in libraryManager.ReadInPages(allItems, cancellationToken))
            {
                string? mediaType = item switch
                {
                    Movie => "movie",
                    Series => "tv",
                    _ => null,
                };
                if (mediaType == null) continue;

                var tmdbId = item.GetProviderId(MetadataProvider.Tmdb);
                if (!Shared.Tmdb.TmdbId.IsUsable(tmdbId)) continue;

                // Cache freshness only; unlike the sync task, this doesn't care
                // whether Jellyfin's own CommunityRating/CriticRating are
                // already set, just whether MDBList's data needs (re)fetching.
                if (!Due(mediaType, tmdbId))
                {
                    alreadyFreshCount++;
                    continue;
                }

                candidates.Add((mediaType, tmdbId));
            }

            logger.Info(alreadyFreshCount > 0
                ? $"[MDBList] Ratings Fetch: {candidates.Count} of {allItems.Count} items need a fresh MDBList lookup ({alreadyFreshCount} already cached within TTL (7 days for a found title, 3 days for a confirmed no-match) and skipped)."
                : $"[MDBList] Ratings Fetch: {candidates.Count} of {allItems.Count} items need a fresh MDBList lookup.");

            begun = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            var fetchedCount = 0;
            var totalCandidates = candidates.Count;
            var stopped = false;
            var answered = true;
            var leftOut = new List<(string MediaType, string[] Ids, long Asked)>();

            foreach (var mediaTypeGroup in candidates.GroupBy(c => c.MediaType))
            {
                if (stopped) break;

                var mediaType = mediaTypeGroup.Key;
                var groupIds = mediaTypeGroup.Select(c => c.TmdbId).Distinct().ToList();
                var chunkNumber = 0;

                for (var i = 0; i < groupIds.Count; i += ChunkSize)
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    chunkNumber++;

                    var chunkIds = groupIds.Skip(i).Take(ChunkSize).ToList();

                    var asked = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

                    // The reserve check and the request share one gate with the
                    // incremental tag-rating warmers, so overlapping runs can't
                    // both spend the last request above the reserve.
                    var batch = await mdblistService.GetMediaBatchWithinReserveAsync(mediaType, chunkIds, reserve, cancellationToken).ConfigureAwait(false);
                    if (batch.Status == MdblistReservedBatchStatus.ReserveReached)
                    {
                        logger.Info($"[MDBList] Ratings Fetch: Only {batch.Remaining} requests remaining (stopping at {reserve}) after fetching {fetchedCount}/{totalCandidates} candidates. Remaining items will be picked up on the next run.");
                        stopped = true;
                        break;
                    }
                    if (batch.Status == MdblistReservedBatchStatus.QuotaUnknown)
                    {
                        logger.Warning($"[MDBList] Ratings Fetch: account status became unavailable after fetching {fetchedCount}/{totalCandidates} candidates; stopping. Remaining items will be picked up on the next run.");
                        answered = false;
                        stopped = true;
                        break;
                    }

                    await Task.Delay(RequestPacing, cancellationToken).ConfigureAwait(false);

                    var results = batch.Results;
                    if (results == null)
                    {
                        // Network hiccup or bad key. Skip this chunk rather than
                        // aborting the whole run; NeedsFetch will pick these ids
                        // up again next run.
                        logger.Warning($"[MDBList] Ratings Fetch: media batch {mediaType} [{chunkNumber}] failed for {chunkIds.Count} id(s), skipping this chunk.");
                        answered = false;
                        continue;
                    }

                    var missing = chunkIds.Where(id => !results.ContainsKey(id)).ToArray();
                    if (missing.Length > 0) leftOut.Add((mediaType, missing, asked));
                    logger.Info($"[MDBList] Ratings Fetch: media batch {mediaType} [{chunkNumber}] matched {results.Count}/{chunkIds.Count}"
                        + (missing.Length > 0 ? $", {missing.Length} left out and looked up one by one after the last batch" : string.Empty));

                    fetchedCount += results.Count;
                    progress?.Report((double)fetchedCount / totalCandidates * 100);
                }
            }

            // Last, so that they neither hold up the scores of the batches nor take the requests of a batch.
            if (leftOut.Count > 0) batchesStored?.Invoke();
            foreach (var (mediaType, ids, asked) in leftOut)
            {
                var (unanswered, failed, quotaUnknown) = await mdblistService.LookUpWithinReserveAsync(
                    ids.Select(id => (mediaType, id)), title => Due(title.MediaType, title.Id), reserve, asked, cancellationToken).ConfigureAwait(false);
                if (unanswered > 0) logger.Info($"[MDBList] Ratings Fetch: {unanswered} of {ids.Length} single {mediaType} lookups got no answer and are asked for again later");
                if (failed) answered = false;
                fetchedCount += ids.Length - unanswered;
                progress?.Report((double)fetchedCount / totalCandidates * 100);
                // A key saved meanwhile that MDBList does not take: asked about once, not for each batch. The rest stays due.
                if (quotaUnknown) break;
            }

            logger.Info($"[MDBList] Ratings Fetch {(answered ? "complete" : "not complete")}: fetched {fetchedCount}/{totalCandidates} candidates.");
            progress?.Report(100);
            return answered;
        }
    }
}
