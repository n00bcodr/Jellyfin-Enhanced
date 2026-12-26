using System.Collections.Concurrent;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// The "Server-Side Tag Cache" setting being switched on or off while the server runs: transitions run in save
    /// order, loading the snapshot or releasing the cache.
    /// </summary>
    public partial class TagCacheService
    {
        // Serializes server-mode transitions (and orders them after one another)
        // off the config-save thread. ContinueWith chaining keeps strict FIFO
        // order for rapid toggles; each queued transition re-reads the CURRENT
        // setting when it runs, so intermediate flips converge on the final state
        // instead of racing each other's release/reload work.
        private Task _transitionQueue = Task.CompletedTask;
        private readonly object _transitionQueueLock = new();

        /// <summary>
        /// Queue a server-mode transition after the admin saved a config where
        /// the "Server-Side Tag Cache" setting flipped. Runs on a background
        /// continuation — the config save must never block behind cache work —
        /// and transitions are strictly serialized in save order, with each one
        /// re-reading the CURRENT setting when it actually runs. Rapid toggles
        /// therefore converge on the final state instead of an enable's snapshot
        /// reload racing a later disable's release (both hooks are idempotent).
        /// </summary>
        internal void QueueServerModeTransition()
        {
            lock (_transitionQueueLock)
            {
                _transitionQueue = _transitionQueue.ContinueWith(
                    _ => RunServerModeTransition(),
                    CancellationToken.None,
                    TaskContinuationOptions.None,
                    TaskScheduler.Default);
            }
        }

        private void RunServerModeTransition()
        {
            if (_disposed) return;

            try
            {
                if (ServerModeEnabled)
                {
                    // Subscribe the monitor FIRST so items changed during the
                    // (potentially long) catch-up queue as pending ids — the
                    // flush defers while the rebuild lock is held and applies
                    // them to the new cache after the swap.
                    TagCacheMonitor.Instance?.EnsureSubscribed();
                    // Nothing reads the cache: stay idle (see TagCacheIdle.cs);
                    // the first reader loads and catches up as this would.
                    if (StayIdleOnEnable())
                    {
                        _logger.Info("[TagCache] Server-Side Tag Cache enabled; idle until a tag type, native poster tags or the audio language sync is on.");
                        return;
                    }

                    OnServerModeEnabled();
                }
                else
                {
                    OnServerModeDisabled();
                }
            }
            catch (Exception ex)
            {
                _logger.Error($"[TagCache] Server-mode transition failed (tags fall back to batch mode until the next refresh): {ex.Message}");
            }
        }

        /// <summary>
        /// Transition to OFF. Persists any unsaved changes first — so the on-disk
        /// snapshot stays current for a later re-enable — then releases the
        /// in-memory cache and discards queued ids. Freeing memory on the running
        /// server is precisely why an admin disables this on a memory-constrained
        /// system, so "off" must mean the memory is actually returned, not just
        /// that the endpoint 404s. Runs under _rebuildLock: an in-flight
        /// build/reconcile sees the flipped setting at its next gate and aborts,
        /// this then waits for that abort, so no rebuild or flush can repopulate
        /// the released cache or overwrite the snapshot afterwards (their gates
        /// and the save timer all re-check the setting).
        /// </summary>
        internal void OnServerModeDisabled()
        {
            ReleaseCache();
            _logger.Info("[TagCache] Server-Side Tag Cache disabled; in-memory cache released (snapshot kept on disk for re-enable).");
        }

        /// <summary>
        /// The release shared by the switch going off and the cache going idle
        /// (see <see cref="OnServerModeDisabled"/>): save if dirty, then drop the
        /// in-memory cache, queued ids and per-user access sets, under the
        /// rebuild lock.
        /// </summary>
        private void ReleaseCache()
        {
            _rebuildLock.Wait();
            try
            {
                KeepCollectionRebuilds(_pending.Drain());
                _pending.Applied(); // dropped: what brings the cache back reads them from the library
                Interlocked.Exchange(ref _firstPendingTicks, 0);

                // _saveLock makes save-then-release atomic against the debounce
                // save timer: a timer save either completes here first (and
                // snapshots the still-full cache) or runs after the release and
                // is rejected by SaveToDisk's _cacheReleased guard. (Monitor
                // locks are reentrant, so the nested SaveToDisk is fine.)
                lock (_saveLock)
                {
                    if (_dirty) SaveToDisk();

                    // The user-access clear sits INSIDE _publishLock so it is
                    // atomic with the flag: GetCacheForUser stores into
                    // _userAccessCache only under this lock with the flag
                    // re-checked, so no request can repopulate it post-release.
                    lock (_publishLock)
                    {
                        _cacheReleased = true;
                        _cache = new ConcurrentDictionary<string, TagCacheEntry>();
                        // The paged load's sorted key index holds the old dictionary: drop it
                        // too, or the released entries stay in memory.
                        _sortedKeys = null;
                        _savedCache = null; // as does the note of what the files hold
                        _readAhead = null;
                        Interlocked.Exchange(ref _maxLastUpdated, 0);
                        ClearTombstones();
                        Interlocked.Increment(ref _mutationEpoch);
                        ClearSerializedItems();
                        InvalidateUserAccess();
                    }
                }
            }
            finally
            {
                _rebuildLock.Release();
            }
        }

        /// <summary>
        /// Transition to ON. Restores the last persisted snapshot for instant
        /// serving, then reconciles by item save timestamps (a full paged build
        /// if no usable snapshot exists), so changes made during the off window
        /// are caught up immediately instead of waiting for the daily task.
        /// Reloads on _cacheReleased as well as IsEmpty: a single incremental
        /// flush landing between release and re-enable would otherwise make the
        /// cache "non-empty" and skip the reload, serving a near-empty cache as
        /// if complete (the reload replaces such stray entries; the reconcile
        /// re-covers them via their save timestamps).
        /// </summary>
        internal void OnServerModeEnabled()
        {
            if (_cacheReleased || _cache.IsEmpty)
            {
                LoadFromDisk();
            }

            ReconcileCache(null, CancellationToken.None);
        }
    }
}
