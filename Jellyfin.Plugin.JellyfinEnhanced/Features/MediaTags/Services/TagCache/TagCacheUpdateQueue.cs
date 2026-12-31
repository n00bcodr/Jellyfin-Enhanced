using Jellyfin.Data.Enums;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// Library events: queued item changes, coalesced and applied to the published entries by a debounced
    /// background flush.
    /// </summary>
    public partial class TagCacheService
    {
        // Incremental cache maintenance. Library-scan events are recorded here (O(1),
        // no DB/probe work) and drained by a debounced background worker so scans are
        // never blocked and repeated hits on the same id coalesce to one rebuild.
        private readonly TagCachePendingChanges _pending = new();
        private Timer? _flushTimer;
        private long _firstPendingTicks; // 0 = nothing pending since last flush
        private int _flushing;           // 0/1 non-reentrancy guard for the worker
        private long _lastFlushTicks = DateTime.UtcNow.Ticks; // when a batch was last taken, or the server started
        private long _batchDebounceTicks = FlushDebounce.Ticks; // what the pending batch waits for, see DebounceAfter
        private static readonly TimeSpan FlushDebounce = TimeSpan.FromSeconds(3);
        private static readonly TimeSpan FlushQuickly = TimeSpan.FromMilliseconds(300);
        private static readonly TimeSpan FlushMaxWait = TimeSpan.FromSeconds(30);

        /// <summary>
        /// Queue an item to be (re)built in the cache. Called by TagCacheMonitor on
        /// ItemAdded/ItemUpdated. This only records the id and arms a debounced
        /// background flush — it performs NO database query and NO media probe, so it
        /// is safe to call on Jellyfin's synchronous library-scan thread. The heavy
        /// BuildEntryForItem work happens off-thread in <see cref="FlushPending"/>,
        /// and a burst of events for the same id collapses to a single rebuild.
        /// </summary>
        public void EnqueueUpdate(Guid itemId)
        {
            if (itemId == Guid.Empty) return;
            _pending.Record(itemId, removed: false); // O(1) record-and-defer, safe on the scan thread
            ScheduleFlush();
        }

        /// <summary>
        /// Queue an item to be removed from the cache. Called by TagCacheMonitor on
        /// ItemRemoved. Like <see cref="EnqueueUpdate"/>, this does no work on the
        /// caller's thread beyond recording the id.
        /// </summary>
        public void EnqueueRemoval(Guid itemId)
        {
            if (itemId == Guid.Empty) return;
            _pending.Record(itemId, removed: true);
            ScheduleFlush();
        }

        /// <summary>
        /// Stamp the first-pending time (if unset) and arm the debounced background flush.
        /// </summary>
        private void ScheduleFlush()
        {
            var now = DateTime.UtcNow;
            if (Interlocked.CompareExchange(ref _firstPendingTicks, now.Ticks, 0) == 0)
            {
                Interlocked.Exchange(ref _batchDebounceTicks, DebounceAfter(Interlocked.Read(ref _lastFlushTicks), now).Ticks);
            }

            ArmFlushTimer(ComputeFlushDelay());
        }

        /// <summary>
        /// How long a new batch waits for another change. Someone who edits one film goes back to it at once and should
        /// find its new tags, so after a quiet time it is a moment. The changes of a scan follow each other sooner than
        /// that quiet time, so only its first one is early and the others gather as before.
        /// </summary>
        internal static TimeSpan DebounceAfter(long lastFlushTicks, DateTime nowUtc)
            => nowUtc.Ticks - lastFlushTicks > FlushDebounce.Ticks ? FlushQuickly : FlushDebounce;

        /// <summary>
        /// Arm (or reset) the single flush timer to fire once after <paramref name="due"/>.
        /// </summary>
        private void ArmFlushTimer(TimeSpan due)
        {
            // Never resurrect a timer after Dispose: a concurrent FlushPending's finally
            // re-arm (or a late library event) could otherwise create a live Timer after
            // Dispose already nulled/disposed it, leaking a callback into a torn-down service.
            if (_disposed) return;

            var existing = _flushTimer;
            if (existing != null)
            {
                try
                {
                    existing.Change(due, Timeout.InfiniteTimeSpan);
                    return;
                }
                catch (ObjectDisposedException) { }
            }

            var old = Interlocked.Exchange(ref _flushTimer, new Timer(_ => FlushFromTimer(), null, due, Timeout.InfiniteTimeSpan));
            old?.Dispose();

            // Close the check-then-create race with Dispose: if Dispose set _disposed after we
            // passed the guard above but our timer was already published, reclaim and dispose it
            // so we never leave a live callback on a torn-down service.
            if (_disposed)
            {
                var orphan = Interlocked.Exchange(ref _flushTimer, null);
                orphan?.Dispose();
            }
        }

        private TimeSpan ComputeFlushDelay() =>
            ComputeFlushDelay(Interlocked.Read(ref _firstPendingTicks), DateTime.UtcNow, TimeSpan.FromTicks(Interlocked.Read(ref _batchDebounceTicks)), FlushMaxWait);

        /// <summary>
        /// Debounced due-time with a hard cap: normally <paramref name="debounce"/> after the last
        /// change, but never later than <paramref name="maxWait"/> after the first pending change,
        /// so a continuous scan that keeps resetting the debounce still flushes periodically. Pure
        /// (clock passed in) so the cap math is unit-testable without wall-clock waits.
        /// </summary>
        internal static TimeSpan ComputeFlushDelay(long firstPendingTicks, DateTime nowUtc, TimeSpan debounce, TimeSpan maxWait)
        {
            if (firstPendingTicks == 0) return debounce;

            var elapsed = nowUtc - new DateTime(firstPendingTicks, DateTimeKind.Utc);
            var remainingCap = maxWait - elapsed;
            if (remainingCap <= TimeSpan.Zero) return TimeSpan.Zero;
            return remainingCap < debounce ? remainingCap : debounce;
        }

        /// <summary>The flush the timer runs. An exception that leaves a timer's callback ends the whole server.</summary>
        private void FlushFromTimer()
        {
            try
            {
                FlushPending();
            }
            catch (Exception ex)
            {
                _logger.Error($"[TagCache] Applying library changes failed: {ex}");
            }
        }

        /// <summary>
        /// Drain the pending set and apply each change on a background thread. Never
        /// runs on the scan thread. Non-reentrant: an overlapping timer tick re-arms
        /// instead of running a second concurrent flush.
        /// </summary>
        private void FlushPending()
        {
            // Non-reentrant: if a flush already owns the batch, retry after the debounce.
            // (Retry via ArmFlushTimer, NOT ScheduleFlush: once the first pending change is older
            // than FlushMaxWait, ScheduleFlush would compute a zero delay and busy-spin the timer
            // until the running flush exits.)
            if (Interlocked.Exchange(ref _flushing, 1) == 1)
            {
                ArmFlushTimer(FlushDebounce);
                return;
            }

            var retryLater = false;
            try
            {
                // A full build/reconcile (or a server-mode transition) owns the
                // cache: applying the batch now would write into a dictionary
                // about to be swapped away — after having been drained from
                // _pending. Defer instead; the queued ids apply to the NEW cache
                // once the lock is free. (Wait(0): never block the timer thread
                // for the duration of a large-library build.)
                // Warm the queued items' MDBList scores and logos once for the whole
                // batch BEFORE taking the rebuild lock: network waits never hold it.
                // (Skipped while a build owns the lock: the batch is deferred anyway.)
                var warmed = new HashSet<Guid>();
                var warmDemand = HasRebuildWarmDemand();
                if (warmDemand && ServerModeEnabled && !_idle && !_cacheReleased && _rebuildLock.CurrentCount > 0)
                {
                    warmed.UnionWith(_pending.Updates());
                    WarmForRebuild(warmed);
                }

                if (!_rebuildLock.Wait(0))
                {
                    // Restart the cap clock while deferring: the cap exists to stop
                    // a busy scan from starving flushes, but flushes CANNOT run
                    // while a rebuild owns the lock — leaving the stamp past the
                    // cap would make every library event fire a zero-delay timer
                    // tick for the whole build.
                    Interlocked.Exchange(ref _firstPendingTicks, DateTime.UtcNow.Ticks);
                    retryLater = true;
                    return;
                }

                try
                {
                    // Mode check UNDER the lock (transitions also hold it), so the
                    // observation can't race a concurrent release: applying a batch
                    // into a released cache would repopulate memory the admin just
                    // freed and mark it dirty for persistence. Discarding is safe —
                    // the re-enable transition reconciles by item save timestamps,
                    // which covers every id dropped here. Idle is the same: the
                    // wake reconciles by save timestamps too.
                    if (!ServerModeEnabled || _idle)
                    {
                        Interlocked.Exchange(ref _firstPendingTicks, 0);
                        KeepCollectionRebuilds(_pending.Drain());
                        return;
                    }

                    // Mode is ON but the cache is still the released placeholder:
                    // an enable catch-up is queued or between its load/reconcile
                    // steps. Applying now would seed a near-empty cache that the
                    // reconcile would then mistake for a live one. Keep the ids
                    // pending instead — they apply after the catch-up publishes.
                    if (_cacheReleased)
                    {
                        Interlocked.Exchange(ref _firstPendingTicks, DateTime.UtcNow.Ticks);
                        retryLater = true;
                        return;
                    }

                    Interlocked.Exchange(ref _lastFlushTicks, DateTime.UtcNow.Ticks);
                    Interlocked.Exchange(ref _firstPendingTicks, 0);
                    var batch = _pending.Drain();
                    if (warmDemand)
                    {
                        // Updates recorded since the warm above are not warmed here, under
                        // the lock: they go back to the queue for the next flush, which
                        // warms them outside it. Removals and warmed updates apply now.
                        var late = batch.Where(change => !change.Removed && !warmed.Contains(change.Id)).ToArray();
                        if (late.Length > 0)
                        {
                            // Record only where nothing newer arrived meanwhile (last write wins).
                            foreach (var change in late) _pending.Requeue(change.Id);
                            Interlocked.CompareExchange(ref _firstPendingTicks, DateTime.UtcNow.Ticks, 0);
                            batch = batch.Where(change => change.Removed || warmed.Contains(change.Id)).ToArray();
                        }
                    }

                    using (BeginInPlaceWrites())
                    {
                        var customTagsBefore = CaptureCustomTagsBefore(batch);
                        var changed = ApplyBatch(batch, RebuildWithBatchMemo(batch), RemoveEntry);
                        changed |= ApplyCustomTagFollowUps(batch, customTagsBefore);
                        changed |= RestampEntriesCountingNewEntries();
                        QueueCollectionsOfChangedMembers();
                        QueueCollectionsHoldingNewTitles();
                        // Any library change may alter who can see an item (added,
                        // removed, moved, re-rated, re-tagged) even when its tag entry
                        // is unchanged: access sets computed before it are stale. Before
                        // TouchLastModified (as the daily reconcile and the due-status refresh
                        // also order it): a delta served under a stale set then returns a
                        // cursor older than this batch's stamps, so the next delta re-sends
                        // them under a fresh set and an access reconcile need not fall back
                        // to a full load (GetReconcileForUser).
                        InvalidateUserAccess();
                        if (changed)
                        {
                            TouchLastModified();
                            ScheduleDebouncedSave();
                        }
                        else if (Interlocked.Exchange(ref _collectionMembersDirty, 0) == 1) ScheduleDebouncedSave(); // no delta, but what collections are built from changed
                    }
                }
                finally
                {
                    _rebuildLock.Release();
                }
            }
            finally
            {
                _pending.Applied();
                Interlocked.Exchange(ref _flushing, 0);
                if (retryLater)
                {
                    // Fixed debounce, NOT ScheduleFlush: the cap window has often
                    // already elapsed here, and a zero-delay reschedule would
                    // busy-spin the timer for the whole build.
                    Interlocked.Exchange(ref _batchDebounceTicks, FlushDebounce.Ticks);
                    ArmFlushTimer(FlushDebounce);
                }
                else if (!_pending.IsEmpty)
                {
                    // Ids recorded while we were draining/applying: run again (cap-aware).
                    ScheduleFlush();
                }

                SignalFlushEnded(); // last: a read that needs the next batch now sets the timer again
            }
        }

        /// <summary>
        /// Apply a drained batch: removals -> <paramref name="remove"/>, updates -> <paramref name="rebuild"/>.
        /// A failing entry is logged and skipped, never aborting the rest of the batch. Returns true if any
        /// change modified the cache. The host lookups live behind the delegates so the dispatch, resilience
        /// and change-aggregation can be unit-tested without a live library.
        /// </summary>
        internal bool ApplyBatch(IReadOnlyList<(Guid Id, bool Removed)> batch, Func<Guid, bool> rebuild, Func<Guid, bool> remove)
        {
            var changed = false;
            foreach (var (id, removed) in batch)
            {
                try
                {
                    changed |= removed ? remove(id) : rebuild(id);
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[TagCache] Failed to apply pending change for {id}: {ex.Message}");
                    if (!removed) RetryFailedBuild(id, null);
                }
            }

            return changed;
        }

        /// <summary>
        /// Rebuild callback for one drained batch. An episode change queues the
        /// episode, its Season and its Series together, so one memo per batch
        /// lets the second container reuse the episode streams the first read,
        /// and episodes outside the batch come from their live cache entries.
        /// </summary>
        private Func<Guid, bool> RebuildWithBatchMemo(IReadOnlyList<(Guid Id, bool Removed)> batch)
        {
            var episodeScans = new EpisodeScanMemo { Pending = batch.Select(change => change.Id).ToHashSet() };
            return id => RebuildEntry(id, episodeScans);
        }

        /// <summary>
        /// TopParentIds to scan: the physical folders (an item's stored top parent, not the library id the setting
        /// names) of every library except TagCacheExcludedLibraryIds. Empty array (no exclusions) means no restriction.
        /// </summary>
        private Guid[] IncludedLibraryIds()
        {
            var excluded = ExcludedLibraryIds();
            if (excluded.Count == 0) return Array.Empty<Guid>();
            var included = _libraryManager.GetVirtualFolders()
                .Select(f => Guid.TryParse(f.ItemId, out var g) ? _libraryManager.GetItemById(g) as CollectionFolder : null)
                .Where(f => f != null && !excluded.Contains(f.Id))
                .SelectMany(f => f!.PhysicalFolderIds).ToArray();
            // Everything excluded: a sentinel id matches nothing (an empty array would match all).
            return included.Length > 0 ? included : new[] { Guid.NewGuid() };
        }

        private static HashSet<Guid> ExcludedLibraryIds() => ExcludedLibraryIds(JellyfinEnhanced.Instance?.Configuration);

        private static HashSet<Guid> ExcludedLibraryIds(Configuration.PluginConfiguration? cfg)
        {
            var set = new HashSet<Guid>();
            if (cfg?.TagCacheExcludeLibraries != true || string.IsNullOrWhiteSpace(cfg.TagCacheExcludedLibraryIds)) return set;
            var raw = cfg.TagCacheExcludedLibraryIds;
            foreach (var part in raw.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                if (Guid.TryParse(part, out var id)) set.Add(id);
            }
            return set;
        }

        private bool IsInExcludedLibrary(BaseItem item)
        {
            var excluded = ExcludedLibraryIds();
            if (excluded.Count == 0) return false;
            return _libraryManager.GetCollectionFolders(item).Any(f => excluded.Contains(f.Id));
        }

        /// <summary>
        /// Resolve an id to its live library item and (re)build its cache entry.
        /// Returns true if the cache was modified. Runs on the flush worker only.
        /// Network warms are the caller's, once per batch.
        /// <paramref name="episodeScans"/> is the caller's per-episode memo (see
        /// <see cref="BuildEntryForItem"/>), shared across one batch/reconcile.
        /// </summary>
        private bool RebuildEntry(Guid id, EpisodeScanMemo episodeScans)
        {
            var item = _libraryManager.GetItemById<BaseItem>(id);
            if (item == null)
            {
                ForgetFailedBuild(id);
                return false; // gone before we processed it; ItemRemoved cleans up
            }

            var kind = item.GetBaseItemKind();
            if (!TaggableTypes.Contains(kind)) return false;
            // Through RemoveEntry: it advances the mutation epoch (shared response bytes)
            // and the version, the only way clients holding the entry learn it is gone.
            if (IsInExcludedLibrary(item))
            {
                ForgetFailedBuild(id);
                return RemoveExcludedEntry(item, kind, id);
            }

            // A season is queued alongside every episode add/update/removal. Repair
            // every cached sibling, including ones not otherwise in this batch.
            var siblingsChanged = item is MediaBrowser.Controller.Entities.TV.Season season
                && RefreshStatusSiblings(season.Id, episodeScans);
            // MDBList scores and logos were warmed for the whole batch by the caller
            // (WarmForRebuild, or the full build/reconcile warms before their loops).
            QueueScenesRefresh(new[] { item });
            var entry = BuildEntryForItem(item, episodeScans);
            if (entry == null)
            {
                // A read failed: what the cache holds stays, and so do the item's language tags.
                RetryFailedBuild(id, item);
                return siblingsChanged;
            }

            // Built, but with the languages known before a file header that could not be read: tried again as well.
            if (episodeScans.LanguagesUnread.TryGetValue(id, out var unread)) RetryFailedBuild(id, item, unread);
            else ForgetFailedBuild(id);

            // Before the no-op guard: tags can be missing while the entry is unchanged
            SyncAudioLanguageTags(item, kind, entry);

            var key = id.ToString("N").ToLowerInvariant();

            // No-op guard: Jellyfin raises ItemUpdated for every item a nightly
            // library scan (or chapter/trickplay task) re-saves, whether or not any
            // tag-relevant data changed. Reporting those rebuilds as changes made
            // every scan re-serialize the entire cache to disk every ~30s for the
            // scan's duration. Keeping the existing entry also preserves its
            // LastUpdated stamp, so delta requests (?since=) correctly skip it.
            if (_cache.TryGetValue(key, out var existing) && TagCacheEntry.ContentEquals(existing, entry))
            {
                return siblingsChanged;
            }

            // Raised before the store so no reader can see the entry under a
            // lower maximum (see _maxLastUpdated).
            RaiseMaxLastUpdated(entry.LastUpdated);
            StoreEntry(key, entry);
            if (existing == null && kind is BaseItemKind.Movie or BaseItemKind.Series) _newTitles[id] = item.ParentId;
            // A series-only edit (scores, age rating) reaches the seasons and episodes that inherit it.
            if (kind == BaseItemKind.Series && existing != null && InheritedFactsChanged(existing, entry)) PatchInheritedFacts(item, existing.Genres, CancellationToken.None);
            return true;
        }

        /// <summary>
        /// Syncs a movie's or series' audio-language tags with its freshly built entry.
        /// Runs on the flush worker. The tag write raises ItemUpdated, which queues one
        /// more rebuild that makes no change.
        /// </summary>
        private void SyncAudioLanguageTags(BaseItem item, BaseItemKind kind, TagCacheEntry entry)
        {
            if (kind != BaseItemKind.Movie && kind != BaseItemKind.Series) return;

            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.AudioLanguageTagSyncEnabled) return;

            try
            {
                var updated = AudioLanguageTagHelper.BuildUpdatedTags(
                    item.Tags, entry.AudioLanguages, AudioLanguageTagHelper.GetPrefix(config), _localization);
                if (updated == null) return;

                item.Tags = updated;
                item.UpdateToRepositoryAsync(ItemUpdateType.MetadataEdit, CancellationToken.None).GetAwaiter().GetResult();
                _logger.Info($"[TagCache] Updated audio language tags for '{item.Name}'");
            }
            catch (Exception ex)
            {
                _logger.Warning($"[TagCache] Failed to update audio language tags for '{item.Name}': {ex.Message}");
            }
        }
    }
}
