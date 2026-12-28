using System;
using System.Collections.Generic;
using System.IO;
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
    // since, so the reconcile would not look at it by itself. Where only a file is missing (its drive is away, or it is
    // gone for good), a retry and the reconcile look whether it is back, and build nothing until it is.
    public partial class TagCacheService
    {
        // How long each retry waits after the failure before it.
        private static readonly TimeSpan[] FailedBuildRetryDelays = [TimeSpan.FromSeconds(10), TimeSpan.FromMinutes(1), TimeSpan.FromMinutes(5)];

        /// <summary>An item whose last build failed.</summary>
        /// <param name="Retries">Retries scheduled since it last built or was given up on; 0 once given up.</param>
        /// <param name="DueMs">When the next one is queued (<see cref="IdleNowMs"/>), or null when none is waiting.</param>
        /// <param name="Containers">The season and series queued with it: they are built from what it reads.</param>
        /// <param name="Files">The files whose headers could not be read, when that is all that failed.</param>
        private readonly record struct FailedBuild(int Retries, long? DueMs, Guid[] Containers, string[]? Files);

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
        /// <param name="files">The files whose headers could not be read, when that is all that failed.</param>
        private void RetryFailedBuild(Guid id, BaseItem? item, string[]? files = null)
        {
            lock (_failedBuildsLock)
            {
                var known = _failedBuilds.TryGetValue(id, out var before);
                if (before.DueMs != null)
                {
                    _failedBuilds[id] = before with { Files = files };
                    return; // failed again before its retry, which still comes
                }

                var containers = item == null && known ? before.Containers : ContainersBuiltFrom(item);
                if (before.Retries < FailedBuildRetryDelays.Length)
                {
                    ScheduleFailedBuild(id, before.Retries, containers, files);
                    return;
                }

                _failedBuilds[id] = new FailedBuild(0, null, containers, files);
            }

            _logger.Warning($"[TagCache] Gave up on {id} after {FailedBuildRetryDelays.Length} retries; it keeps the entry it has until it changes, the next reconcile or a rebuild");
        }

        /// <summary>A full build was published: only the items it could not read are still to be tried again.</summary>
        /// <param name="failed">Those items, with the containers to queue with each and the files that could not be read.</param>
        private void ReplaceFailedBuilds(IReadOnlyDictionary<Guid, (Guid[] Containers, string[]? Files)> failed)
        {
            lock (_failedBuildsLock)
            {
                _failedBuilds.Clear();
                foreach (var (id, (containers, files)) in failed) ScheduleFailedBuild(id, 0, containers, files);
            }
        }

        /// <summary>Schedule the next retry of an item. Under _failedBuildsLock.</summary>
        private void ScheduleFailedBuild(Guid id, int retries, Guid[] containers, string[]? files)
        {
            var due = IdleNowMs + (long)FailedBuildRetryDelays[retries].TotalMilliseconds;
            _failedBuilds[id] = new FailedBuild(retries + 1, due, containers, files);
            ArmFailedBuildsTimer(due);
        }

        /// <summary>An item built, or is no longer one the cache holds: nothing is left to try again.</summary>
        private void ForgetFailedBuild(Guid id)
        {
            lock (_failedBuildsLock) _failedBuilds.Remove(id);
        }

        /// <summary>Every item whose last build failed, waiting for a retry or given up on.</summary>
        private Guid[] FailedBuildIds()
        {
            lock (_failedBuildsLock) return _failedBuilds.Keys.ToArray();
        }

        /// <summary>Those of <see cref="FailedBuildIds"/> that the reconcile reads again: all but the ones whose files are still away.</summary>
        private Guid[] FailedBuildsToReadAgain()
        {
            KeyValuePair<Guid, FailedBuild>[] failed;
            lock (_failedBuildsLock) failed = _failedBuilds.ToArray();
            var folders = new Dictionary<string, bool>(StringComparer.Ordinal);
            return failed.Where(pair => CanBeRead(pair.Value, folders)).Select(pair => pair.Key).ToArray();
        }

        /// <summary>Whether building an item again can give more than its last build did: not while its files are away.</summary>
        /// <param name="failed">Its last build.</param>
        /// <param name="folders">The folders asked for so far in this pass, and whether they are there.</param>
        private static bool CanBeRead(FailedBuild failed, Dictionary<string, bool> folders)
            => failed.Files == null || failed.Files.Any(file => IsFolderThere(Path.GetDirectoryName(file), folders) && File.Exists(file));

        /// <summary>From the top down, each folder once: a drive that is away is asked for one time and not for each of its films.</summary>
        private static bool IsFolderThere(string? folder, Dictionary<string, bool> folders)
        {
            if (string.IsNullOrEmpty(folder)) return true;
            if (folders.TryGetValue(folder, out var there)) return there;
            return folders[folder] = IsFolderThere(Path.GetDirectoryName(folder), folders) && Directory.Exists(folder);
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
            var retries = new Dictionary<Guid, FailedBuild>();
            lock (_failedBuildsLock)
            {
                var now = IdleNowMs;
                foreach (var (id, failed) in _failedBuilds.Where(pair => pair.Value.DueMs <= now).ToArray())
                {
                    _failedBuilds[id] = retries[id] = failed with { DueMs = null };
                }

                _failedBuildsTimerMs = null;
                if (_failedBuilds.Values.Min(failed => failed.DueMs) is { } next) ArmFailedBuildsTimer(next);
            }

            // Not under the lock: a drive that is away can take long to say so.
            var folders = new Dictionary<string, bool>(StringComparer.Ordinal);
            foreach (var (id, failed) in retries.Where(pair => CanBeRead(pair.Value, folders)).ToArray())
            {
                retries.Remove(id);
                due.Add(id);
                due.UnionWith(failed.Containers);
            }

            WaitForFiles(retries);
            if (due.Count == 0) return;
            foreach (var id in due) _pending.Requeue(id);
            ScheduleFlush();
        }

        /// <summary>The files of these items are still away: that was one of their retries, and none is left after the last.</summary>
        private void WaitForFiles(Dictionary<Guid, FailedBuild> away)
        {
            var givenUp = 0;
            lock (_failedBuildsLock)
            {
                foreach (var (id, failed) in away)
                {
                    if (!_failedBuilds.TryGetValue(id, out var now) || now != failed) continue; // built, removed or failed again meanwhile
                    if (failed.Retries < FailedBuildRetryDelays.Length)
                    {
                        ScheduleFailedBuild(id, failed.Retries, failed.Containers, failed.Files);
                        continue;
                    }

                    _failedBuilds[id] = failed with { Retries = 0 };
                    givenUp++;
                }
            }

            if (givenUp > 0) _logger.Info($"[TagCache] The files of {givenUp} items are not there; they keep the languages known without them until a reconcile finds the files");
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
