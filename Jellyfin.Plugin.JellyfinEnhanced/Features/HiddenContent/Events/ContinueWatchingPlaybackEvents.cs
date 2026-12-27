using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Extensions;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Events;
using MediaBrowser.Controller.Library;
using Microsoft.Extensions.Hosting;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.HiddenContent;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Analytics;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.HiddenContent.Events
{
    internal static class CwEventHelpers
    {
        public static bool IdMatches(string entryId, string targetId)
        {
            if (string.IsNullOrEmpty(entryId) || string.IsNullOrEmpty(targetId)) return false;
            if (TryParseId(entryId, out var a) && TryParseId(targetId, out var b))
            {
                return a == b;
            }
            return string.Equals(entryId, targetId, StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>
        /// Parses a stored hidden-content item id the way <see cref="IdMatches"/> parses each side. Against a
        /// real item id, <c>IdMatches(entryId, id.ToString())</c> is true exactly when this returns true with
        /// <paramref name="id"/>: IdMatches' string fallback can only equal a hyphenated hex id, which this
        /// parse already accepts.
        /// </summary>
        public static bool TryParseId(string? entryId, out Guid id)
        {
            id = Guid.Empty;
            return !string.IsNullOrEmpty(entryId)
                && (Guid.TryParse(entryId, out id) || Guid.TryParseExact(entryId, "N", out id));
        }
    }

    public sealed class ContinueWatchingPlaybackConsumer : IEventConsumer<PlaybackStartEventArgs>
    {
        private static readonly HashSet<string> AutoRemoveScopes =
            new(StringComparer.OrdinalIgnoreCase) { "continuewatching", "homesections" };

        private readonly UserConfigurationManager _configManager;
        private readonly UsageEventCounterService _usageEventCounterService;
        private readonly Logger _logger;

        public ContinueWatchingPlaybackConsumer(
            UserConfigurationManager configManager,
            UsageEventCounterService usageEventCounterService,
            Logger logger)
        {
            _configManager = configManager;
            _usageEventCounterService = usageEventCounterService;
            _logger = logger;
        }

        public Task OnEvent(PlaybackStartEventArgs eventArgs)
        {
            try
            {
                var item = eventArgs?.Item;
                var session = eventArgs?.Session;
                if (item == null || session == null) return Task.CompletedTask;

                var userId = session.UserId;
                if (userId == Guid.Empty) return Task.CompletedTask;

                // Mirror the response filter's HC + RCW gate (HiddenContentResponseFilter.cs). With RCW=on /
                // HC=off, the filter still strips continuewatching-scope entries; without this branch
                // resume would never auto-clear those entries and the user would see them stay hidden forever.
                var hcEnabled = JellyfinEnhanced.Instance?.Configuration?.HiddenContentEnabled == true;
                var rcwEnabled = HiddenContentResponseFilter.RemovalIsOn(_configManager, userId);
                if (!hcEnabled && !rcwEnabled)
                {
                    return Task.CompletedTask;
                }

                var itemIdStr = item.Id.ToString();
                var seriesIdStr = item is Episode ep && ep.SeriesId != Guid.Empty
                    ? ep.SeriesId.ToString()
                    : null;

                int changed;
                try
                {
                    changed = _configManager.RmwUserConfiguration<UserHiddenContent>(
                        userId.ToString("N"), "hidden-content.json", hidden =>
                    {
                        if (hidden?.Items == null || hidden.Items.Count == 0) return 0;
                        var keysToDrop = new List<string>();
                        var keysToDemote = new List<string>();
                        foreach (var kvp in hidden.Items)
                        {
                            var entry = kvp.Value;
                            if (entry == null) continue;
                            var scope = string.IsNullOrEmpty(entry.HideScope) ? "global" : entry.HideScope;
                            if (!AutoRemoveScopes.Contains(scope)) continue;
                            if (string.IsNullOrEmpty(entry.ItemId)) continue;

                            if (!(CwEventHelpers.IdMatches(entry.ItemId, itemIdStr)
                                || (seriesIdStr != null && CwEventHelpers.IdMatches(entry.ItemId, seriesIdStr))))
                            {
                                continue;
                            }

                            // Resume signals the CW filter is unwanted; demote homesections to nextup rather than drop.
                            if (string.Equals(scope, "homesections", StringComparison.OrdinalIgnoreCase))
                            {
                                keysToDemote.Add(kvp.Key);
                            }
                            else
                            {
                                keysToDrop.Add(kvp.Key);
                            }
                        }
                        foreach (var k in keysToDrop) hidden.Items.Remove(k);
                        foreach (var k in keysToDemote)
                        {
                            if (hidden.Items.TryGetValue(k, out var e) && e != null) e.HideScope = "nextup";
                        }
                        return keysToDrop.Count + keysToDemote.Count;
                    });
                }
                catch (InvalidDataException ex)
                {
                    _logger.Warning($"CW: skipping playback drop for user {userId} due to corrupt hidden-content.json: {ex.Message}");
                    return Task.CompletedTask;
                }

                if (changed > 0)
                {
                    // The response filter caches each user's hidden content for 30s; drop it so the
                    // resumed item is back in Continue Watching on the next request, as after any other write.
                    HiddenContentResponseFilter.InvalidateUser(userId.ToString("N"));
                    _logger.Info($"CW: dropped/demoted {changed} hidden-content entr{(changed == 1 ? "y" : "ies")} for user {userId} on resume of item {item.Id}");
                    // Attribute to RCW specifically (not HC) so this counter answers
                    // "did Remove Continue Watching actually remove something for a real
                    // user", not just "is the shared HC/RCW removal path being reached".
                    if (rcwEnabled)
                    {
                        _usageEventCounterService.Increment("continue_watching.auto_removed");
                    }
                }
            }
            catch (Exception ex)
            {
                _logger.Warning($"CW: playback-start consumer failed: {ex.Message}");
            }

            return Task.CompletedTask;
        }
    }

    public sealed class ContinueWatchingLibraryHook : IHostedService
    {
        private readonly ILibraryManager _libraryManager;
        private readonly UserConfigurationManager _configManager;
        private readonly IUserManager _userManager;
        private readonly Logger _logger;

        // Removed ids waiting for a prune pass. Jellyfin 12 raises ItemRemoved once per recursive child of a
        // deleted folder (and once per person or studio it cleans up), so a series delete queues hundreds of ids
        // at once; a pass prunes all of them with one read-modify-write per user.
        private readonly ConcurrentQueue<Guid> _pending = new();
        // Serialises passes (the drain task and the StopAsync drain), so each id is pruned by exactly one pass.
        private readonly object _passLock = new();
        private int _drainScheduled; // 0 = idle, 1 = a drain task is queued or running

        public ContinueWatchingLibraryHook(
            ILibraryManager libraryManager,
            UserConfigurationManager configManager,
            IUserManager userManager,
            Logger logger)
        {
            _libraryManager = libraryManager;
            _configManager = configManager;
            _userManager = userManager;
            _logger = logger;
        }

        public Task StartAsync(CancellationToken cancellationToken)
        {
            _libraryManager.ItemRemoved += OnItemRemoved;
            return Task.CompletedTask;
        }

        public async Task StopAsync(CancellationToken cancellationToken)
        {
            _libraryManager.ItemRemoved -= OnItemRemoved;
            // Prune whatever is still queued before the host goes down: ItemRemoved never re-fires for these
            // items. The pass waits for one already running (the pass lock), then takes the rest. It runs off
            // the host's thread so a pass stuck on I/O or a file lock cannot hold shutdown past the host's token.
            var finalPass = Task.Run(RunPass);
            try
            {
                await finalPass.WaitAsync(cancellationToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                // The host gave up waiting; the pass finishes on its own.
            }
        }

        private void OnItemRemoved(object? sender, ItemChangeEventArgs e)
        {
            // ItemRemoved fires synchronously on Jellyfin's library-scan thread. Capture
            // only the id here (O(1)); the user enumeration and the per-user hidden-content prune
            // (file I/O) run off-thread. IUserManager is a thread-safe singleton, safe to read from
            // the worker.
            var id = e?.Item?.Id ?? Guid.Empty;
            if (id == Guid.Empty) return;

            _pending.Enqueue(id);
            if (Interlocked.CompareExchange(ref _drainScheduled, 1, 0) == 0)
            {
                _ = Task.Run(Drain);
            }
        }

        /// <summary>
        /// Runs passes until the queue is empty. Ids queued while a pass runs are taken together by the next
        /// pass, so a burst of removals costs a few passes instead of one per item.
        /// </summary>
        private void Drain()
        {
            do
            {
                try
                {
                    RunPass();
                }
                finally
                {
                    // Cleared after the pass so an event arriving mid-pass doesn't start a second drain; the
                    // loop condition then picks up anything queued between the pass's dequeue and this reset.
                    Interlocked.Exchange(ref _drainScheduled, 0);
                }
            }
            while (!_pending.IsEmpty && Interlocked.CompareExchange(ref _drainScheduled, 1, 0) == 0);
        }

        /// <summary>
        /// Takes every queued id and prunes them for every user, with one read-modify-write of each user's
        /// hidden-content.json. Never throws.
        /// </summary>
        private void RunPass()
        {
            lock (_passLock)
            {
                HashSet<Guid>? removed = null;
                while (_pending.TryDequeue(out var id))
                {
                    (removed ??= new HashSet<Guid>()).Add(id);
                }
                if (removed != null) Prune(removed);
            }
        }

        /// <summary>
        /// Prunes the removed ids for every user. A step that fails for several ids at once (the user listing,
        /// or one user's read-modify-write) is redone one id at a time, as each removal was pruned on its own
        /// before batching, so a failure loses no more removals than it did then.
        /// </summary>
        private void Prune(HashSet<Guid> removed)
        {
            List<Guid>? failedUsers = null;
            try
            {
                foreach (var userId in _userManager.GetUsersIds())
                {
                    if (!PruneOrphans(userId, removed)) (failedUsers ??= new List<Guid>()).Add(userId);
                }
            }
            catch (Exception ex)
            {
                _logger.Warning($"CW: orphan-prune background task failed: {ex.Message}");
                if (removed.Count > 1)
                {
                    foreach (var id in removed) Prune(new HashSet<Guid> { id });
                }
                return;
            }

            if (failedUsers == null || removed.Count == 1) return;
            foreach (var userId in failedUsers)
            {
                foreach (var id in removed) PruneOrphans(userId, new HashSet<Guid> { id });
            }
        }

        /// <summary>Drops every entry for a removed id from one user's hidden-content.json.</summary>
        /// <returns>False when the read-modify-write failed, as on a failed save; true when it ran or the file is damaged.</returns>
        private bool PruneOrphans(Guid userId, HashSet<Guid> removedIds)
        {
            try
            {
                _configManager.RmwUserConfiguration<UserHiddenContent>(
                    userId.ToString("N"), "hidden-content.json", hidden =>
                {
                    if (hidden?.Items == null || hidden.Items.Count == 0) return 0;
                    var keysToDrop = new List<string>();
                    foreach (var kvp in hidden.Items)
                    {
                        var entry = kvp.Value;
                        if (entry == null) continue;
                        if (CwEventHelpers.TryParseId(entry.ItemId, out var entryId) && removedIds.Contains(entryId))
                        {
                            keysToDrop.Add(kvp.Key);
                        }
                    }
                    foreach (var k in keysToDrop) hidden.Items.Remove(k);
                    return keysToDrop.Count;
                });
                return true;
            }
            catch (InvalidDataException ex)
            {
                // Nothing is saved over a damaged list. An entry of a title that is gone hides nothing.
                _logger.Warning($"CW: skipping orphan-prune for user {userId} due to corrupt hidden-content.json: {ex.Message}");
                return true;
            }
            catch (Exception ex)
            {
                _logger.Warning($"CW: orphan-prune failed for user {userId}: {ex.Message}");
                // (Each removal on its own would find the same.)
                return UserConfigurationManager.IsDamage(ex);
            }
        }
    }
}
