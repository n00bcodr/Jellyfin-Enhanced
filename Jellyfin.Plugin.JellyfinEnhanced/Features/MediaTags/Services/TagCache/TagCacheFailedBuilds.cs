using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using MediaBrowser.Controller.Entities;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    // Entries that could not be built because a read failed (a locked database during a scan, a file name
    // that timed out), or only without a file header (EpisodeScanMemo.LanguagesUnread). The entry the cache already
    // holds stays, or the languages known before, and the item is queued again a few times, further
    // apart each time. One that still fails is read again by the next reconcile: Jellyfin has not saved the item
    // since, so the reconcile would not look at it by itself.
    public partial class TagCacheService
    {
        // How long each retry waits after the failure before it.
        private static readonly TimeSpan[] FailedBuildRetryDelays = [TimeSpan.FromSeconds(10), TimeSpan.FromMinutes(1), TimeSpan.FromMinutes(5)];

        /// <summary>An item whose last build failed.</summary>
        /// <param name="Retries">Retries scheduled since it last built or was given up on; 0 once given up.</param>
        /// <param name="DueMs">When the next one is queued (<see cref="IdleNowMs"/>), or null when none is waiting.</param>
        /// <param name="Containers">The season and series queued with it: they are built from what it reads.</param>
        private readonly record struct FailedBuild(int Retries, long? DueMs, Guid[] Containers);

        // Guarded by _failedBuildsLock, which nothing else is taken under. In memory only: a restart forgets them.
        private readonly Dictionary<Guid, FailedBuild> _failedBuilds = new();
        private readonly object _failedBuildsLock = new();
        private ITimer? _failedBuildsTimer;
        private long? _failedBuildsTimerMs; // when it fires, null when it is not running

        /// <summary>The season and series of an episode, which take their facts from it; none for another item.</summary>
        private static Guid[] ContainersBuiltFrom(BaseItem? item) => item is MediaBrowser.Controller.Entities.TV.Episode episode
            ? new[] { episode.SeasonId, episode.SeriesId }.Where(id => id != Guid.Empty).ToArray()
            : Array.Empty<Guid>();

        /// <summary>Queue an item whose entry could not be built for another try, a limited number of times.</summary>
        /// <param name="id">The item.</param>
        /// <param name="item">The item itself, unless reading it is what failed.</param>
        private void RetryFailedBuild(Guid id, BaseItem? item)
        {
            lock (_failedBuildsLock)
            {
                var known = _failedBuilds.TryGetValue(id, out var before);
                if (before.DueMs != null) return; // failed again before its retry, which still comes
                var containers = item == null && known ? before.Containers : ContainersBuiltFrom(item);
                if (before.Retries < FailedBuildRetryDelays.Length)
                {
                    ScheduleFailedBuild(id, before.Retries, containers);
                    return;
                }

                _failedBuilds[id] = new FailedBuild(0, null, containers);
            }

            _logger.Warning($"[TagCache] Gave up on {id} after {FailedBuildRetryDelays.Length} retries; it keeps the entry it has until it changes, the next reconcile or a rebuild");
        }

        /// <summary>A full build was published: only the items it could not read are still to be tried again.</summary>
        /// <param name="failed">Those items, with the containers to queue with each.</param>
        private void ReplaceFailedBuilds(IReadOnlyDictionary<Guid, Guid[]> failed)
        {
            lock (_failedBuildsLock)
            {
                _failedBuilds.Clear();
                foreach (var (id, containers) in failed) ScheduleFailedBuild(id, 0, containers);
            }
        }

        /// <summary>Schedule the next retry of an item. Under _failedBuildsLock.</summary>
        private void ScheduleFailedBuild(Guid id, int retries, Guid[] containers)
        {
            var due = IdleNowMs + (long)FailedBuildRetryDelays[retries].TotalMilliseconds;
            _failedBuilds[id] = new FailedBuild(retries + 1, due, containers);
            ArmFailedBuildsTimer(due);
        }

        /// <summary>An item built, or is no longer one the cache holds: nothing is left to try again.</summary>
        private void ForgetFailedBuild(Guid id)
        {
            lock (_failedBuildsLock) _failedBuilds.Remove(id);
        }

        /// <summary>Every item whose last build failed, waiting for a retry or given up on (the reconcile reads them all).</summary>
        private Guid[] FailedBuildIds()
        {
            lock (_failedBuildsLock) return _failedBuilds.Keys.ToArray();
        }

        /// <summary>Let the one timer fire at a retry's time, unless it already fires sooner. Under _failedBuildsLock.</summary>
        private void ArmFailedBuildsTimer(long dueMs)
        {
            if (_disposed || _failedBuildsTimerMs <= dueMs) return;
            _failedBuildsTimerMs = dueMs;
            var due = TimeSpan.FromMilliseconds(Math.Max(0, dueMs - IdleNowMs));
            if (_failedBuildsTimer == null) _failedBuildsTimer = IdleClock.CreateTimer(_ => QueueDueFailedBuilds(), null, due, Timeout.InfiniteTimeSpan);
            else _failedBuildsTimer.Change(due, Timeout.InfiniteTimeSpan);
        }

        private void QueueDueFailedBuilds()
        {
            var due = new HashSet<Guid>();
            lock (_failedBuildsLock)
            {
                var now = IdleNowMs;
                foreach (var (id, failed) in _failedBuilds.Where(pair => pair.Value.DueMs <= now).ToArray())
                {
                    _failedBuilds[id] = failed with { DueMs = null };
                    due.Add(id);
                    due.UnionWith(failed.Containers);
                }

                _failedBuildsTimerMs = null;
                if (_failedBuilds.Values.Min(failed => failed.DueMs) is { } next) ArmFailedBuildsTimer(next);
            }

            if (due.Count == 0) return;
            foreach (var id in due) _pending.Requeue(id);
            ScheduleFlush();
        }

        private void DisposeFailedBuildsTimer()
        {
            lock (_failedBuildsLock)
            {
                _failedBuildsTimer?.Dispose();
                _failedBuildsTimer = null;
            }
        }

        /// <summary>
        /// What a full build publishes for an item it could not read: a copy of the entry the cache holds for it,
        /// or null when it holds none.
        /// </summary>
        /// <param name="item">The item whose build failed.</param>
        /// <returns>The entry to publish, or null.</returns>
        private TagCacheEntry? KeepEntryOfFailedBuild(BaseItem item)
        {
            if (!_cache.TryGetValue(item.Id.ToString("N").ToLowerInvariant(), out var held) || held.Type != item.GetBaseItemKind().ToString()) return null;
            // A copy: the build still fills in season facts on the entries it made, and a published one never changes.
            var kept = held.Clone();
            kept.LastUpdated = NextStamp();
            return kept;
        }
    }
}
