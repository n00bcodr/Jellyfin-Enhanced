using System.Collections.Concurrent;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// In-place writes to the published dictionary: storing and removing entries, the removal tombstones, the entry
    /// stamps and delta cursor, the mutation epoch readers check, and the sorted key index of the paged full load.
    /// </summary>
    public partial class TagCacheService
    {
        // Keys stored with no entry before them since the last RestampEntriesCountingNewEntries, which
        // restamps the entries already counting them (see there).
        private readonly ConcurrentDictionary<string, byte> _firstStored = new(StringComparer.Ordinal);

        // Newest LastUpdated any entry of the published cache can carry. Raised
        // BEFORE an entry is stored (RebuildEntry) and set with every publish, so
        // a delta request whose cursor is at or past it knows — without walking
        // the cache — that no entry would pass the LastUpdated filter. Only ever
        // too high (removals don't lower it), which merely costs the walk.
        private long _maxLastUpdated;

        // Keys removed in place and the stamp of each removal (see TryRemoveEntry):
        // a delta names the keys removed after its cursor, so a removal reaches
        // browsers without a full reload. Persisted with the snapshot, cleared by
        // every dictionary swap (the version changes then anyway) and bounded by
        // MaxTombstones, past which one version change makes clients reload.
        private readonly ConcurrentDictionary<string, long> _tombstones = new(StringComparer.Ordinal);
        // Newest removal stamp, for the delta short-circuit (see _maxLastUpdated).
        private long _maxTombstone;
        internal const int MaxTombstones = 20000;

        // Number of passes currently mutating the published dictionary in place
        // (a flush batch, the reconcile's rebuild/sweep). Writers bracket their
        // mutations AND the version/timestamp bump that follows them with an
        // InPlaceWriteScope (see BeginInPlaceWrites).
        private int _inPlaceWriters;

        // Mutation epoch: bumped after EVERY change to the cache contents — each
        // in-place entry store or removal (StoreEntry/TryRemoveEntry), every
        // dictionary swap (publish, load, release; inside _publishLock), and once
        // more when an in-place write scope that saw any change exits, however it
        // exits (exception and cancellation included). The shared per-state
        // results below (access digests, serialized items) are keyed by it and
        // only computed, used or stored when a reader saw no writer active and
        // the same epoch before AND after its work (see IsUnchangedSince): the
        // version/timestamp pair alone does not pin the contents, since in-place
        // writes land before (or, on an aborted pass, without) the timestamp bump.
        private long _mutationEpoch;

        // Advanced whenever an in-place write adds a key to the published dictionary or removes one (a value
        // replaced under an existing key leaves it alone): with the dictionary reference it pins the key set the
        // paged full load's sorted index was read from (see SortedKeys). A swap publishes a new dictionary.
        private long _keySetEpoch;

        /// <summary>The published dictionary's keys, ordinally sorted, for the key set they were read from.</summary>
        private sealed record SortedKeySnapshot(ConcurrentDictionary<string, TagCacheEntry> Cache, long KeySet, string[] Keys);

        // The last sorted key index (see SortedKeys): shared by every page of every full load until a key is
        // added or removed or the dictionary is swapped, so a page no longer scans and sorts the library.
        private volatile SortedKeySnapshot? _sortedKeys;

        // How many sorted key indexes were built (tests; diagnostics).
        private long _sortedKeyBuilds;

        /// <summary>
        /// Store an entry into the published dictionary in place and advance the
        /// mutation epoch (see <see cref="_mutationEpoch"/>). Every in-place
        /// store goes through here, inside an <see cref="InPlaceWriteScope"/>.
        /// </summary>
        private void StoreEntry(string key, TagCacheEntry entry)
        {
            // AddOrUpdate tells a new key from a replaced value, even when a removal races the store.
            var added = false;
            TagCacheEntry? previous = null;
            // The content stamp is set before the entry is published (a retried delegate sets it again for the
            // entry it actually replaces); a new key's content dates from the entry itself.
            _cache.AddOrUpdate(key, _ =>
            {
                added = true;
                previous = null;
                if (entry.ContentStamp != 0) entry.ContentStamp = 0;
                return entry;
            }, (_, old) =>
            {
                previous = old;
                entry.ContentStamp = ContentStampAfter(old, entry);
                return entry;
            });
            if (added)
            {
                Interlocked.Increment(ref _keySetEpoch);
                _firstStored.TryAdd(key, 0);
            }

            _unsavedKeys[key] = 0;
            Interlocked.Increment(ref _mutationEpoch);
            NoteStoredEntry(key, previous, entry);
        }

        /// <summary>
        /// Give a new stamp to every entry that counts a key stored for the first time since the last call (as its
        /// <see cref="TagCacheEntry.LatestEpisodeId"/>, or in its <see cref="TagCacheEntry.StatusEpisodeIds"/> or
        /// <see cref="TagCacheEntry.QualityEpisodeIds"/>), unless it is already stamped after the delta cursor.
        /// Access to an id without an entry is in no filter revision, so a user can gain such an id with no
        /// reconcile, and their copy of an entry counting it keeps the projection made while it was hidden. A
        /// rebuild with the same content keeps its stamp (the no-op guard in <see cref="RebuildEntry"/>), and the
        /// entry may not be rebuilt at all, so without this the delta that carries the id's first entry would not
        /// carry the entries counting it (see <see cref="GetReconcileForUser"/>). Called by the passes that can
        /// store new keys, before they drop the access sets and move the timestamp.
        /// </summary>
        /// <returns>Whether any entry was restamped.</returns>
        internal bool RestampEntriesCountingNewEntries()
        {
            if (_firstStored.IsEmpty) return false;
            var added = new HashSet<string>(StringComparer.Ordinal);
            foreach (var key in _firstStored.Keys)
            {
                if (_firstStored.TryRemove(key, out _)) added.Add(key);
            }

            // An entry stamped after the cursor reaches every client with its next delta anyway (this pass's own
            // rebuilds, typically: a new episode usually changes its season and series).
            var cursor = Interlocked.Read(ref _lastModified);
            // Source lists are shared (one StatusEpisodeIds array per season), so each distinct list is checked once.
            var counted = new Dictionary<string[], bool>();
            bool CountsAdded(string[]? ids)
            {
                if (ids == null) return false;
                if (!counted.TryGetValue(ids, out var hit))
                {
                    hit = Array.Exists(ids, added.Contains);
                    counted[ids] = hit;
                }

                return hit;
            }

            var restamp = new List<KeyValuePair<string, TagCacheEntry>>();
            foreach (var kvp in _cache)
            {
                var entry = kvp.Value;
                if (entry.LastUpdated > cursor) continue;
                if ((entry.LatestEpisodeId != null && added.Contains(entry.LatestEpisodeId)) || CountsAdded(entry.StatusEpisodeIds) || CountsAdded(entry.QualityEpisodeIds) || CountsAdded(entry.OtherFileIds)) restamp.Add(kvp);
            }

            if (restamp.Count == 0) return false;
            using var writes = BeginInPlaceWrites();
            foreach (var (key, entry) in restamp)
            {
                var copy = entry.Clone();
                copy.LastUpdated = NextStamp();
                RaiseMaxLastUpdated(copy.LastUpdated);
                StoreEntry(key, copy);
            }

            return true;
        }

        /// <summary>
        /// Remove an entry from the published dictionary in place, advancing the
        /// mutation epoch when one was removed. Every in-place removal goes
        /// through here, inside an <see cref="InPlaceWriteScope"/>.
        /// </summary>
        private bool TryRemoveEntry(string key, out TagCacheEntry? removed)
        {
            if (!_cache.TryRemove(key, out removed)) return false;
            Interlocked.Increment(ref _keySetEpoch);
            RecordTombstone(key);
            _unsavedKeys[key] = 0;
            Interlocked.Increment(ref _mutationEpoch);
            NoteRemovedEntry(key, removed);
            return true;
        }

        /// <summary>
        /// Stamp the removal of <paramref name="key"/> for deltas (see <see cref="_tombstones"/>). Past
        /// <see cref="MaxTombstones"/> the log is dropped and the version changes, so every client reloads
        /// once instead of a delta silently missing a removal.
        /// </summary>
        private void RecordTombstone(string key)
        {
            var stamp = NextStamp();
            _tombstones[key] = stamp;
            RaiseMax(ref _maxTombstone, stamp);
            if (_tombstones.Count <= MaxTombstones) return;
            lock (_saveLock)
            {
                lock (_publishLock)
                {
                    if (_tombstones.Count <= MaxTombstones) return;
                    _tombstones.Clear();
                    _snapshotId = null; // the removals on disk go too, with the next (whole) save
                    Interlocked.Increment(ref _version);
                }
            }
        }

        /// <summary>Forget every removal and first store: the version changes with this swap, so clients reload anyway.</summary>
        private void ClearTombstones()
        {
            _tombstones.Clear();
            Interlocked.Exchange(ref _maxTombstone, 0);
            _firstStored.Clear();
        }

        /// <summary>
        /// Advance the delta cursor after a pass that changed or removed entries to the wall clock, or to the newest removal
        /// or entry stamp when later: stamps handed out faster than one a millisecond outrun the clock (publish and load too).
        /// </summary>
        internal void TouchLastModified() => Interlocked.Exchange(ref _lastModified, Math.Max(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            Math.Max(Interlocked.Read(ref _maxTombstone), Interlocked.Read(ref _maxLastUpdated))));

        /// <summary>
        /// Keys removed after <paramref name="since"/>, except those stored again since their removal
        /// (an item that left and came back is an update, not a removal).
        /// </summary>
        private string[] RemovedSince(long since, ConcurrentDictionary<string, TagCacheEntry> cache)
        {
            if (Interlocked.Read(ref _maxTombstone) <= since) return Array.Empty<string>();
            List<string>? removed = null;
            foreach (var (key, stamp) in _tombstones)
            {
                if (stamp <= since) continue;
                if (cache.TryGetValue(key, out var current) && current.LastUpdated >= stamp) continue;
                (removed ??= new List<string>()).Add(key);
            }
            return removed?.ToArray() ?? Array.Empty<string>();
        }

        /// <summary>Lock-free max update.</summary>
        private static void RaiseMax(ref long field, long value)
        {
            var current = Interlocked.Read(ref field);
            while (value > current)
            {
                var seen = Interlocked.CompareExchange(ref field, value, current);
                if (seen == current) return;
                current = seen;
            }
        }

        // The last LastUpdated stamp handed out (see NextStamp).
        private long _lastStamp;

        /// <summary>
        /// A LastUpdated stamp later than every stamp already handed out or published and than the delta cursor: the
        /// wall-clock millisecond, or one past the newest when that is not later. Delta reads return entries strictly
        /// after the client's cursor, so two publications in one millisecond must not share a stamp, nor a stamp equal a
        /// cursor set to the clock in that millisecond (or restored from disk ahead of the clock), or it never arrives.
        /// </summary>
        internal long NextStamp()
        {
            var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            while (true)
            {
                var last = Interlocked.Read(ref _lastStamp);
                var next = Math.Max(now, Math.Max(Math.Max(last, Interlocked.Read(ref _maxLastUpdated)), Interlocked.Read(ref _lastModified)) + 1);
                if (Interlocked.CompareExchange(ref _lastStamp, next, last) == last) return next;
            }
        }

        /// <summary>Lock-free max update of <see cref="_maxLastUpdated"/>.</summary>
        private void RaiseMaxLastUpdated(long lastUpdated)
        {
            var current = Interlocked.Read(ref _maxLastUpdated);
            while (lastUpdated > current)
            {
                var seen = Interlocked.CompareExchange(ref _maxLastUpdated, lastUpdated, current);
                if (seen == current) return;
                current = seen;
            }
        }

        private static long MaxLastUpdated(IEnumerable<KeyValuePair<string, TagCacheEntry>> entries)
        {
            long max = 0;
            foreach (var kvp in entries)
            {
                if (kvp.Value.LastUpdated > max) max = kvp.Value.LastUpdated;
            }

            return max;
        }

        /// <summary>
        /// Marks the start of a pass that mutates the published dictionary in
        /// place; dispose the returned scope when its mutations AND the
        /// version/timestamp bump that follows them are done (see
        /// <see cref="_inPlaceWriters"/>), on every exit path.
        /// </summary>
        private InPlaceWriteScope BeginInPlaceWrites()
        {
            Interlocked.Increment(ref _inPlaceWriters);
            return new InPlaceWriteScope(this, Interlocked.Read(ref _mutationEpoch));
        }

        /// <summary>
        /// One in-place write pass (see <see cref="BeginInPlaceWrites"/>). On
        /// dispose — normal exit, exception or cancellation alike — it advances
        /// the mutation epoch once more if the epoch moved while it was open
        /// (i.e. any entry was stored or removed: a change may have happened),
        /// BEFORE it stops counting as a writer, so a reader can never see the
        /// writer gone with the epoch it started from (see IsUnchangedSince).
        /// A pass that changed nothing leaves the epoch alone, so the shared
        /// per-state results stay usable across a flush of no-op re-saves.
        /// </summary>
        private sealed class InPlaceWriteScope : IDisposable
        {
            private readonly TagCacheService _owner;
            private readonly long _epochAtStart;
            private int _disposed;

            public InPlaceWriteScope(TagCacheService owner, long epochAtStart)
            {
                _owner = owner;
                _epochAtStart = epochAtStart;
            }

            public void Dispose()
            {
                if (Interlocked.Exchange(ref _disposed, 1) != 0) return;

                if (Interlocked.Read(ref _owner._mutationEpoch) != _epochAtStart)
                {
                    Interlocked.Increment(ref _owner._mutationEpoch);
                }

                Interlocked.Decrement(ref _owner._inPlaceWriters);
            }
        }

        /// <summary>Store one entry in place, as the change flush does for a rebuilt item (tests).</summary>
        /// <param name="id">The item id.</param>
        /// <param name="entry">Its entry.</param>
        internal void PutEntry(Guid id, TagCacheEntry entry)
        {
            using var scope = BeginInPlaceWrites();
            RaiseMaxLastUpdated(entry.LastUpdated);
            StoreEntry(id.ToString("N").ToLowerInvariant(), entry);
        }

        /// <summary>How many sorted key indexes paged full loads have built (see <see cref="SortedKeys"/>).</summary>
        internal long SortedKeyBuilds => Interlocked.Read(ref _sortedKeyBuilds);

        /// <summary>
        /// <paramref name="cache"/>'s keys, ordinally sorted: the shared index while the key set it was read from
        /// is still the published one, else a fresh read (kept for the next request when no key was added or
        /// removed while it was read). A key added after the index was read makes the next request read it again;
        /// one removed meanwhile is simply not found when its page reads it.
        /// </summary>
        private string[] SortedKeys(ConcurrentDictionary<string, TagCacheEntry> cache)
        {
            var keySet = Interlocked.Read(ref _keySetEpoch);
            var shared = _sortedKeys;
            if (shared != null && ReferenceEquals(shared.Cache, cache) && shared.KeySet == keySet) return shared.Keys;
            var keys = cache.Keys.ToArray();
            Array.Sort(keys, StringComparer.Ordinal);
            Interlocked.Increment(ref _sortedKeyBuilds);
            if (Interlocked.Read(ref _keySetEpoch) == keySet && ReferenceEquals(_cache, cache)) _sortedKeys = new SortedKeySnapshot(cache, keySet, keys);
            return keys;
        }

        /// <summary>The index of the first key in <paramref name="keys"/> that sorts (ordinally) after <paramref name="after"/>.</summary>
        private static int FirstAfter(string[] keys, string? after)
        {
            if (after == null) return 0;
            int low = 0, high = keys.Length;
            while (low < high)
            {
                var mid = low + ((high - low) / 2);
                if (string.CompareOrdinal(keys[mid], after) <= 0) low = mid + 1; else high = mid;
            }

            return low;
        }

        internal bool RemoveEntry(Guid id)
        {
            var key = id.ToString("N").ToLowerInvariant();
            ForgetFailedBuild(id);
            // The removal reaches clients as a delta (TryRemoveEntry stamps it); the version stays.
            if (TryRemoveEntry(key, out _)) return true;
            if (IsCollectionMember(id)) _collectionMemberChanges[key] = true; // no entry of its own, but a collection is built from it
            return false;
        }
    }
}
