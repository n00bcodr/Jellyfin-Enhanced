using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// Thread-safe, coalescing set of pending tag-cache changes.
    ///
    /// Jellyfin raises ItemAdded/ItemUpdated/ItemRemoved synchronously on the
    /// library-scan thread, once per item — and, for episodes, the monitor also
    /// targets the parent Series and Season — so a single TV scan can name the
    /// same parent id hundreds of times. Recording is O(1) and last-write-wins per
    /// id, so a burst collapses to one entry per id; <see cref="Drain"/> then hands
    /// the background worker exactly one unit of work per distinct id instead of one
    /// per event. This is what keeps the heavy per-item rebuild off the scan thread.
    /// </summary>
    internal sealed class TagCachePendingChanges
    {
        // id -> true when the last observed change was a removal, false for an add/update.
        private readonly ConcurrentDictionary<Guid, bool> _pending = new();

        // Drained, but not in the entries yet: from Drain until Applied.
        private readonly ConcurrentDictionary<Guid, bool> _applying = new();

        /// <summary>
        /// Record the latest intent for an id. Last write wins, so a removal that
        /// follows an update (or vice-versa) within one window replaces it. Empty
        /// guids (e.g. an episode with no SeasonId) are ignored.
        /// </summary>
        public void Record(Guid id, bool removed)
        {
            if (id == Guid.Empty) return;
            _pending[id] = removed;
        }

        /// <summary>
        /// Put a drained update back for the next drain, unless a newer change for
        /// the id was recorded since the drain (that one wins, as with <see cref="Record"/>).
        /// </summary>
        public void Requeue(Guid id) => _pending.TryAdd(id, false);

        public bool IsEmpty => _pending.IsEmpty;

        /// <summary>Whether every recorded change is in the entries: none waits, and none was drained without being <see cref="Applied"/>.</summary>
        public bool AllApplied => _pending.IsEmpty && _applying.IsEmpty;

        /// <summary>Whether the entry of an id is still from before its last recorded change.</summary>
        public bool Awaits(Guid id) => _pending.ContainsKey(id) || _applying.ContainsKey(id);

        /// <summary>What was drained has been applied, put back or dropped.</summary>
        public void Applied() => _applying.Clear();

        /// <summary>The ids currently pending as an add/update (a snapshot; nothing is removed).</summary>
        public IReadOnlyList<Guid> Updates() => _pending.Where(pair => !pair.Value).Select(pair => pair.Key).ToList();

        public int Count => _pending.Count;

        /// <summary>
        /// Atomically remove and return every pending change. Ids recorded after the
        /// drain begins are left in the set for the next drain (their Record call
        /// re-arms the worker), so no change is lost. The caller reports
        /// <see cref="Applied"/> once it is done with them.
        /// </summary>
        public IReadOnlyList<(Guid Id, bool Removed)> Drain()
        {
            var batch = new List<(Guid, bool)>(_pending.Count);
            foreach (var id in _pending.Keys.ToList())
            {
                _applying[id] = true; // before it leaves the set: a reader finds it in one of the two
                if (_pending.TryRemove(id, out var removed))
                {
                    batch.Add((id, removed));
                }
            }

            return batch;
        }
    }
}
