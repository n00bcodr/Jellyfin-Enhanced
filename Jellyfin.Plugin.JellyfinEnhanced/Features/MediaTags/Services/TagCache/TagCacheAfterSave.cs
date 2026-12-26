using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// What a saved setting changes in what the cache keeps. The save itself never waits for it: each kind of work runs
    /// in the background, one at a time, with the settings of that moment, and saves that follow each other quickly
    /// lead to one run. The pages hear of the save at once and of an answer that changed only later again.
    /// </summary>
    public partial class TagCacheService
    {
        // Guards all three. A kind is waiting from the save until its run reads the settings.
        private readonly Dictionary<string, Task> _afterSave = new(StringComparer.Ordinal);
        private readonly HashSet<string> _afterSaveWaiting = new(StringComparer.Ordinal);
        private readonly Dictionary<string, long> _afterSaveBegan = new(StringComparer.Ordinal);

        /// <summary>How long saves that follow each other are gathered.</summary>
        internal static readonly TimeSpan AfterSaveDelay = TimeSpan.FromSeconds(1);

        /// <summary>The time that is measured in (tests move their own).</summary>
        internal TimeProvider AfterSaveClock { get; set; } = TimeProvider.System;

        /// <summary>The work of the saves so far (tests).</summary>
        internal Task AfterSaveWork
        {
            get { lock (_afterSave) return Task.WhenAll(_afterSave.Values.ToArray()); }
        }

        /// <summary>Run <paramref name="work"/> after the save, once for all saves before it begins and after an earlier run of its kind.</summary>
        /// <param name="kind">What it is about, for the log.</param>
        /// <param name="work">Reads the settings when it runs.</param>
        /// <param name="atOnce">It asks nobody outside and takes a moment: a save on its own does not wait for others, and only
        /// those that follow its run within <see cref="AfterSaveDelay"/> are gathered.</param>
        private void AfterSave(string kind, Func<Task> work, bool atOnce = false)
        {
            lock (_afterSave)
            {
                if (_disposed || !_afterSaveWaiting.Add(kind)) return;
                var earlier = _afterSave.GetValueOrDefault(kind, Task.CompletedTask);
                var wait = !atOnce ? AfterSaveDelay
                    : _afterSaveBegan.TryGetValue(kind, out var began) ? AfterSaveDelay - AfterSaveClock.GetElapsedTime(began) : TimeSpan.Zero;
                _afterSave[kind] = Task.Run(() => RunAsync(earlier, wait));
            }

            async Task RunAsync(Task earlier, TimeSpan wait)
            {
                if (wait > TimeSpan.Zero) await Task.Delay(wait, AfterSaveClock).ConfigureAwait(false);
                await earlier.ConfigureAwait(false);
                // A save from here on may come too late for this run: it gets its own.
                lock (_afterSave)
                {
                    _afterSaveWaiting.Remove(kind);
                    _afterSaveBegan[kind] = AfterSaveClock.GetTimestamp();
                }

                try
                {
                    if (!_disposed) await work().ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    // Shutting down, or a later save made the work pointless.
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[TagCache] Applying changed settings ({kind}) failed: {ex.Message}");
                }
            }
        }

        /// <summary>
        /// Set one kind of facts on every entry from what is stored, unless the cache went idle, was turned off or
        /// released meanwhile. A page that asked right after the save has the older answer: when an entry changed,
        /// the open pages are told once more.
        /// </summary>
        /// <param name="republish">Returns whether an entry changed. Runs under the rebuild lock.</param>
        /// <returns>Whether it ran.</returns>
        private async Task<bool> RepublishWhileLiveAsync(Func<bool> republish)
        {
            bool changed;
            await _rebuildLock.WaitAsync().ConfigureAwait(false);
            try
            {
                if (ShouldAbortCacheWork || _cacheReleased) return false;
                changed = republish();
            }
            finally
            {
                _rebuildLock.Release();
            }

            if (changed) LiveState.Current.EverybodyChanged();
            return true;
        }

        /// <summary>
        /// The MDBList key came, went or is another one, or somebody chose a named source for the first time: look up the scores that
        /// are due (within the quota's reserve) and set them on the entries, instead of leaving them to the nightly task.
        /// </summary>
        internal void QueueSourceRatings() => AfterSave("scores", async () =>
        {
            if (ShouldAbortCacheWork || _cacheReleased) return;
            // A key that went leaves nothing to look up; its scores go at once.
            await WarmAndRepublishSourceRatingsAsync().ConfigureAwait(false);
        });

        /// <summary>
        /// The libraries kept out of the cache changed: drop the entries of those left out now and build those that are
        /// back, in one reconcile. Pages show the same tags either way (an item without an entry is answered on its own).
        /// </summary>
        internal void QueueLibraryChange() => AfterSave("libraries", () =>
        {
            // Off or idle: the catch-up that brings the cache back does the same.
            if (!ShouldAbortCacheWork && !_cacheReleased) ReconcileCache(null, CancellationToken.None);
            return Task.CompletedTask;
        });

        /// <summary>The libraries a configuration keeps out of the cache, in a form that can be compared.</summary>
        /// <param name="config">The configuration.</param>
        /// <returns>Their ids in order, or nothing.</returns>
        internal static string ExcludedLibraries(Configuration.PluginConfiguration? config)
            => string.Join(',', ExcludedLibraryIds(config).Select(id => id.ToString("N")).Order(StringComparer.Ordinal));
    }
}
