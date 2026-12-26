namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// The page somebody goes back to right after an edit asks for the edited item's entry while its change still waits
    /// in the queue. That read has the waiting changes applied now and waits for them, so the poster shows the new tags at
    /// once. Every other read finds nothing waiting for its items and does no more than look.
    /// </summary>
    public partial class TagCacheService
    {
        /// <summary>
        /// With more changes than this waiting, a library scan is at work: its batches gather as before and nobody waits
        /// for one. An edit queues one item, an episode's its season and series as well.
        /// </summary>
        internal const int FreshReadMaxChanges = 16;

        /// <summary>The longest a read waits for its items. A batch that looks scores up on the internet can take longer.</summary>
        internal TimeSpan FreshReadWait { get; set; } = TimeSpan.FromMilliseconds(500);

        private TaskCompletionSource _flushEnded = new(TaskCreationOptions.RunContinuationsAsynchronously);

        /// <summary>
        /// Have the changes that wait for <paramref name="ids"/> applied, when that takes a moment: not during a scan, a
        /// rebuild or a load, and for <see cref="FreshReadWait"/> at most.
        /// </summary>
        /// <param name="ids">The items about to be read.</param>
        /// <param name="cancellationToken">The reader went away.</param>
        /// <returns>Those of them whose entries are still from before their last change.</returns>
        public async Task<IReadOnlyCollection<Guid>> ApplyWaitingChangesAsync(IReadOnlyCollection<Guid> ids, CancellationToken cancellationToken)
        {
            var behind = Behind(ids);
            if (behind.Count == 0 || !CanFlushNow()) return behind;

            using var limit = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            limit.CancelAfter(FreshReadWait);
            while (behind.Count > 0 && CanFlushNow())
            {
                // Taken before the timer is set: the batch that ends next may be one that began before this read, and it
                // sets the timer anew for what came after it.
                var ended = Volatile.Read(ref _flushEnded).Task;
                ArmFlushTimer(TimeSpan.Zero);
                try
                {
                    await ended.WaitAsync(limit.Token).ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    return Behind(ids);
                }

                behind = Behind(ids);
            }

            return behind;
        }

        /// <summary>The items with a change that is not in their entries yet. A season's and an episode's entry repeats facts of its series.</summary>
        private IReadOnlyCollection<Guid> Behind(IReadOnlyCollection<Guid> ids)
        {
            if (_pending.AllApplied) return [];
            return ids.Where(id => _pending.Awaits(id)
                || (_cache.TryGetValue(id.ToString("N"), out var entry) && Guid.TryParse(entry.SeriesId, out var seriesId) && _pending.Awaits(seriesId))).ToList();
        }

        private bool CanFlushNow() => !_disposed && ServerModeEnabled && !_idle && !_cacheReleased && _pending.Count <= FreshReadMaxChanges
            && (Volatile.Read(ref _flushing) == 1 || _rebuildLock.CurrentCount > 0);

        /// <summary>A batch ended, or could not run: whoever waits for one looks again.</summary>
        private void SignalFlushEnded()
            => Interlocked.Exchange(ref _flushEnded, new(TaskCreationOptions.RunContinuationsAsynchronously)).TrySetResult();
    }
}
