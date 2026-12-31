using Jellyfin.Data.Enums;
using MediaBrowser.Controller.Entities;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// The reconcile: brings a cache loaded from disk up to date with the library by rebuilding only the entries of
    /// items changed since it was last reconciled and dropping those of removed items.
    /// </summary>
    public partial class TagCacheService
    {
        /// <summary>
        /// Reconcile the persisted tag cache with Jellyfin's saved-item timestamps.
        /// Rebuilds only items saved since the previous successful run, then sweeps
        /// cached IDs that no longer exist in the live library.
        /// </summary>
        public void ReconcileCache(IProgress<double>? progress, CancellationToken cancellationToken)
        {
            WarmRemoteFacts(cancellationToken);
            _rebuildLock.Wait(cancellationToken);
            try
            {
                ReconcileCacheCore(progress, cancellationToken);
            }
            finally
            {
                _rebuildLock.Release();
            }
        }

        /// <summary>The body of <see cref="ReconcileCache"/> (rebuild lock held).</summary>
        /// <param name="progress">Task progress, if any.</param>
        /// <param name="cancellationToken">Stops the pass.</param>
        /// <param name="fromIdle">The wake from idle's catch-up (see <see cref="CatchUpAfterIdle"/>): with many items
        /// saved since the snapshot's marker it runs the full build instead and publishes it in place, keeping the
        /// snapshot's generation (see <see cref="WakeBuildsInFull"/> and <see cref="PublishBuildInPlace"/>), and a
        /// pass that found nothing saved and changed nothing leaves the snapshot on disk as it is. It also leaves out
        /// the scores, logos and scenes republish: the wake queues their lookups and that republish once it is caught
        /// up, outside the rebuild lock, so its first reader does not wait on TMDB or MDBList.</param>
        private void ReconcileCacheCore(IProgress<double>? progress, CancellationToken cancellationToken, bool fromIdle = false)
        {
            var reconciliationStartedUtc = DateTime.UtcNow;
            var previousTicks = Interlocked.Read(ref _lastReconciledUtcTicks);

            // _cacheReleased also forces the full path: after a release, "has a
            // few entries" (e.g. from any stray incremental work) must not be
            // mistaken for a complete cache — a delta reconcile of it would serve
            // a near-empty library as if whole.
            if (NeedsFullBuild)
            {
                _logger.Info(_cache.IsEmpty ? "[TagCache] Cache is empty; running full build" : "[TagCache] The cache is from an earlier version; running full build");
                BuildFullCacheCore(progress, cancellationToken, reconciliationStartedUtc);
                return;
            }

            if (previousTicks <= 0)
            {
                previousTicks = reconciliationStartedUtc.Ticks;
                Interlocked.Exchange(ref _lastReconciledUtcTicks, previousTicks);
                _logger.Info("[TagCache] No previous reconciliation marker; seeding marker and running delta reconciliation");
            }

            // The wake republishes these once it has looked them up (QueueLookupsAfterWake).
            if (!fromIdle)
            {
                RefreshSourceRatings();
                RefreshLogos();
                RefreshScenes();
            }

            var changedSinceUtc = new DateTime(previousTicks, DateTimeKind.Utc).Subtract(TimeSpan.FromMinutes(2));
            _logger.Info($"[TagCache] Reconciling changes since {changedSinceUtc:O}");
            var languageCacheAtStart = LanguageCacheCounters();

            // Same paged hydration as the full build: after a sweeping change
            // (e.g. a full metadata refresh) this delta can cover most of the
            // library, so materializing it with one GetItemList call has the
            // same OOM potential as the unpaged full build.
            var changedIds = _libraryManager.GetItemIds(new InternalItemsQuery
            {
                IncludeItemTypes = TaggableTypes.ToArray(),
                TopParentIds = IncludedLibraryIds(),
                IsVirtualItem = false,
                Recursive = true,
                MinDateLastSaved = changedSinceUtc
            });

            // A wake from a snapshot far behind the library (it grew while the cache was idle, or a large scan
            // ran since the last reconcile) runs the full build's paged, parallel pass instead of rebuilding the
            // saved items one at a time (see WakeBuildsInFull). Each saved item is at least one entry to rebuild,
            // so their count alone can already settle it, before they are read.
            if (fromIdle && WakeBuildsInFull(changedIds.Count, 0))
            {
                _logger.Info($"[TagCache] {changedIds.Count} items saved since then, of {_cache.Count} cached entries; running a full build instead");
                BuildFullCacheCore(progress, cancellationToken, reconciliationStartedUtc, inPlace: true);
                return;
            }

            // Series/Season go after everything else and share one per-episode
            // memo with it (see BuildFullCacheCore): after a sweeping change this
            // reads each episode's streams once instead of up to three times.
            var itemsToRebuild = new HashSet<Guid>();
            var containersToRebuild = new HashSet<Guid>();
            // With the items whose last build failed: they were saved before the marker, or a retry gave up on them.
            foreach (var page in HydrateInPages(changedIds.Union(FailedBuildsToReadAgain()).ToList(), cancellationToken))
            {
                // Same mid-run gate as the full build: stop when the admin turns
                // the cache off instead of finishing expensive work they opted out of.
                if (ShouldAbortCacheWork)
                {
                    _logger.Info("[TagCache] Reconciliation aborted (setting disabled or server shutting down).");
                    return;
                }

                foreach (var item in page)
                {
                    cancellationToken.ThrowIfCancellationRequested();

                    (IsContainerKind(item.GetBaseItemKind()) ? containersToRebuild : itemsToRebuild).Add(item.Id);

                    if (item is MediaBrowser.Controller.Entities.TV.Episode episode)
                    {
                        if (episode.SeriesId != Guid.Empty)
                        {
                            containersToRebuild.Add(episode.SeriesId);
                        }

                        if (episode.SeasonId != Guid.Empty)
                        {
                            containersToRebuild.Add(episode.SeasonId);
                        }
                    }
                }
            }

            // Air dates advance independently of Jellyfin's saved-item timestamps.
            foreach (var id in DueStatusContainers()) containersToRebuild.Add(id);

            // Then with the series and seasons the saved items bring along, now that they are read (nothing has
            // been changed yet).
            if (fromIdle && WakeBuildsInFull(itemsToRebuild.Count, containersToRebuild.Count))
            {
                _logger.Info($"[TagCache] {itemsToRebuild.Count} items and {containersToRebuild.Count} series and seasons to rebuild of {_cache.Count} cached entries; running a full build instead");
                BuildFullCacheCore(progress, cancellationToken, reconciliationStartedUtc, inPlace: true);
                return;
            }

            var idsToRebuild = itemsToRebuild.Concat(containersToRebuild).ToList();
            var checkedCount = idsToRebuild.Count;
            var episodeScans = new EpisodeScanMemo { Pending = idsToRebuild.ToHashSet() };
            // Everything from here mutates the published dictionary in place
            // (rebuilds, the sweep, the version/timestamp bump), so the shared
            // per-generation results stay off until this method returns.
            using var inPlaceWrites = BeginInPlaceWrites();
            var changed = false;
            bool Rebuild(List<Guid> ids, EpisodeScanMemo scans)
            {
                var rebuilt = 0;
                foreach (var id in ids)
                {
                    cancellationToken.ThrowIfCancellationRequested();

                    // After a sweeping change (full metadata refresh) this loop can
                    // cover most of the library, so it needs the same mid-run abort
                    // as the hydration pages — otherwise a disable mid-reconcile
                    // keeps doing per-item probe work the admin just opted out of.
                    if (ShouldAbortCacheWork)
                    {
                        _logger.Info("[TagCache] Reconciliation aborted (setting disabled or server shutting down).");
                        return false;
                    }

                    changed |= RebuildEntry(id, scans);
                    rebuilt++;
                    progress?.Report((double)rebuilt / ids.Count * 80);
                }

                return true;
            }

            if (!Rebuild(idsToRebuild, episodeScans)) return;

            // Collection membership changes the monitor did not see (Custom tags).
            changed |= ReconcileCustomTags(cancellationToken);

            var currentIds = _libraryManager.GetItemIds(new InternalItemsQuery
            {
                IncludeItemTypes = TaggableTypes.ToArray(),
                TopParentIds = IncludedLibraryIds(),
                IsVirtualItem = false,
                Recursive = true
            });

            // Items without an entry that were not saved since: their library was kept out of the cache until now.
            // (One whose build failed was tried above.)
            var missing = currentIds.Where(id => !_cache.ContainsKey(id.ToString("N"))).Except(FailedBuildIds()).ToHashSet();
            if (missing.Count > 0)
            {
                var missingContainers = _libraryManager.GetItemIds(new InternalItemsQuery
                {
                    IncludeItemTypes = new[] { BaseItemKind.Series, BaseItemKind.Season },
                    TopParentIds = IncludedLibraryIds(),
                    IsVirtualItem = false,
                    Recursive = true
                }).Where(missing.Contains).ToList();
                _logger.Info($"[TagCache] {missing.Count} items have no entry yet");
                if (WakeBuildsInFull(missing.Count - missingContainers.Count, missingContainers.Count))
                {
                    BuildFullCacheCore(progress, cancellationToken, reconciliationStartedUtc, inPlace: true);
                    return;
                }

                checkedCount += missing.Count;
                if (!Rebuild(missing.Except(missingContainers).Concat(missingContainers).ToList(), new EpisodeScanMemo { Pending = missing })) return;
            }

            var liveKeys = currentIds
                .Select(id => id.ToString("N").ToLowerInvariant())
                .ToHashSet(StringComparer.Ordinal);

            // Collect the keys to sweep WITHOUT mutating the cache: entry updates
            // above are idempotent and safe to abort mid-way (the marker didn't
            // advance, so the next run redoes them), but removals are not — a
            // removed entry takes its stored SeriesId with it, so an abort after
            // partial removals could persist a cache whose deleted entries can
            // never get their parent repair, with no version bump to make
            // delta-polling clients drop them.
            var keysToSweep = new List<string>();
            foreach (var cachedKey in _cache.Keys)
            {
                cancellationToken.ThrowIfCancellationRequested();

                if (!liveKeys.Contains(cachedKey))
                {
                    keysToSweep.Add(cachedKey);
                }
            }

            // Single commit gate. Everything after it — removals, parent Series/
            // Season repairs, version bump, marker advance, disk save — runs as
            // one unit with no further abort points, so the swept state is only
            // ever observed (and persisted) complete. A disable landing during
            // the commit waits on _rebuildLock for the bounded remainder.
            if (ShouldAbortCacheWork)
            {
                _logger.Info("[TagCache] Reconciliation aborted before commit (setting disabled or server shutting down); nothing saved.");
                return;
            }

            // Parents of swept entries. Removals that happened while the monitor
            // wasn't listening (server-mode-off window, plugin stopped) never
            // enqueued their parent Series rebuild, so a Series entry can keep
            // serving first-episode data derived from a deleted item. The swept
            // entry's stored SeriesId lets the sweep queue that repair here.
            var parentSeriesToRebuild = new HashSet<Guid>();
            foreach (var key in keysToSweep)
            {
                if (TryRemoveEntry(key, out var removedEntry))
                {
                    changed = true;
                    if (removedEntry?.SeriesId != null && Guid.TryParse(removedEntry.SeriesId, out var seriesId))
                    {
                        parentSeriesToRebuild.Add(seriesId);
                    }
                }
            }

            // Log-and-continue on every repair step, never throw: the removals
            // above are already applied, so an exception escaping this loop would
            // skip the version bump and save below — delta-polling clients would
            // then keep the removed (phantom) entries until some unrelated change
            // bumps the version. Failed steps are requeued by their own id via
            // the incremental pipeline (EnqueueUpdate is O(1) and never throws;
            // the flush retries once this lock frees), so a transient failure
            // doesn't strand a parent entry either.
            foreach (var seriesId in parentSeriesToRebuild)
            {
                try
                {
                    changed |= RebuildEntry(seriesId, episodeScans);
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[TagCache] Failed to repair series entry {seriesId}: {ex.Message}");
                    EnqueueUpdate(seriesId);
                }

                // The removed entry only records its SeriesId, so the deleted
                // item's former Season can't be identified directly — but Season
                // entries also derive first-episode data, so rebuild all of the
                // affected series' seasons (a handful of items) rather than leave
                // one serving streams from a deleted file indefinitely.
                IReadOnlyList<BaseItem> seasons;
                try
                {
                    seasons = GetSeasonsOfSeries(seriesId);
                }
                catch (Exception ex)
                {
                    // Season ids are unknowable without this query, so they can't
                    // be requeued individually — the one residual staleness gap.
                    _logger.Warning($"[TagCache] Failed to get seasons for series {seriesId}: {ex.Message}");
                    continue;
                }

                foreach (var season in seasons)
                {
                    try
                    {
                        changed |= RebuildEntry(season.Id, episodeScans);
                    }
                    catch (Exception ex)
                    {
                        _logger.Warning($"[TagCache] Failed to repair season entry {season.Id}: {ex.Message}");
                        EnqueueUpdate(season.Id);
                    }
                }
            }

            // Entries counting an item stored here for the first time ride along with it (as in the change flush).
            changed |= RestampEntriesCountingNewEntries();
            if (changed)
            {
                // Access sets first, then the timestamp, as the change flush does (see the comment there).
                InvalidateUserAccess();
                // Under both locks so a snapshot read pairs the bumped version
                // with the swept cache state (see the build-publish comment).
                lock (_saveLock)
                {
                    lock (_publishLock)
                    {
                        // Swept keys and rebuilt entries both reach clients as a delta (removed ids, LastUpdated).
                        TouchLastModified();
                    }
                }
            }

            Interlocked.Exchange(ref _lastReconciledUtcTicks, reconciliationStartedUtc.Ticks);
            progress?.Report(100);
            LogLanguageCacheUse(languageCacheAtStart);
            // A wake that found no item saved since the marker and changed nothing leaves the snapshot as it is: it
            // holds these entries already, and the next reconcile, starting from its older marker, reads the same
            // items it would from this pass's (none was saved in between). Anything unsaved, or an earlier save that
            // failed, still saves.
            if (!fromIdle || changed || changedIds.Count > 0 || _dirty || Volatile.Read(ref _collectionMembersDirty) != 0) SaveToDisk();
            QueueCollectionsHoldingNewTitles();
            QueueCollectionsAfterReconcile();

            _logger.Info($"[TagCache] Reconciliation complete: {changedIds.Count} changed items, {checkedCount} entries checked");
        }
    }
}
