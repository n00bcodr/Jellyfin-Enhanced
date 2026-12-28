using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// The serialized <c>items</c> of whole-cache responses, kept so users with the same access are sent the same
    /// bytes instead of a fresh serialization each.
    /// </summary>
    public partial class TagCacheService
    {
        /// <summary>
        /// Identifies the content of a shareable serialized <c>items</c> object:
        /// the generation (version/timestamp) and mutation epoch of the cache
        /// state it was serialized from, the access digest of the entries
        /// that state's filter excluded with that of the hidden sources outside the index (see <see cref="HiddenOutside"/>), and the form it was written in (default
        /// or lean, see TagCacheLeanWire). Only for responses without a Spoiler
        /// Guard strip (strip state "none"), the only ones that are shared.
        /// Issued by the service only for a walk that saw its state unchanged
        /// throughout (see GetShareableCacheForUser), so callers can't forge one.
        /// </summary>
        public sealed class SerializedItemsKey
        {
            internal SerializedItemsKey(long version, long timestamp, long epoch, string accessRevision, bool lean)
            {
                Version = version;
                Timestamp = timestamp;
                Epoch = epoch;
                AccessRevision = accessRevision;
                Lean = lean;
            }

            public long Version { get; }
            public long Timestamp { get; }
            public long Epoch { get; }
            public string AccessRevision { get; }

            /// <summary>Gets a value indicating whether the bytes are the lean form (TagCacheLeanWire), not the default one.</summary>
            public bool Lean { get; }

            internal bool Matches(long version, long timestamp, long epoch, string accessRevision, bool lean) =>
                Version == version && Timestamp == timestamp && Epoch == epoch && Lean == lean
                && string.Equals(AccessRevision, accessRevision, StringComparison.Ordinal);
        }

        // Serialized `items` of whole-cache responses (GetTagCache), keyed by
        // SerializedItemsKey: a user without a Spoiler Guard strip gets exactly
        // the state's entries their access set admits, so every such request —
        // and every user with the same access, which for unrestricted users is
        // all of them — can send the same bytes instead of re-serializing tens
        // of MB (and the ETag is a hash of the bytes sent, so it is shared too).
        // Bounded by count and total size, least recently used first; dropped
        // whenever the dictionary is swapped (publish, load, release) and
        // superseded by any newer epoch. Only clients that arrive together share one
        // (the web client asks for the posters it shows, never for all), so the
        // copies go a few minutes after the last such request: on a large library
        // one is hundreds of MB.
        private sealed class SerializedItems
        {
            public SerializedItems(SerializedItemsKey key, TagCachePieces json, int count)
            {
                Key = key;
                Json = json;
                Count = count;
                LastUsedTicks = DateTime.UtcNow.Ticks;
            }

            public SerializedItemsKey Key { get; }
            public TagCachePieces Json { get; }
            public int Count { get; }
            public long LastUsedTicks { get; set; }
        }

        private readonly List<SerializedItems> _serializedItems = new();
        private readonly object _serializedItemsLock = new();
        private const int SerializedItemsMaxEntries = 4;
        private const long SerializedItemsMaxBytes = 64L * 1024 * 1024;

        /// <summary>
        /// The shared serialized <c>items</c> of a whole-cache response for this
        /// user, when one exists for the current cache state and their access
        /// set (see <see cref="_serializedItems"/>). Only for requests whose
        /// items are exactly what <see cref="GetCacheForUser"/> returns for a
        /// full load — no delta, no Spoiler Guard strip. The out values mirror
        /// GetCacheForUser's. The access digest is computed here if this user
        /// has none for the state yet (a keys-only walk), so a copy another
        /// user with the same access made is found on this user's first
        /// request. A copy is only looked up when that digest provably names
        /// the captured state (see <see cref="IsUnchangedSince"/>): during a
        /// mutation a digest can describe the state after it while the version
        /// and timestamp still name the one before, and the bytes filed under
        /// those would hold entries this user can't see. On false,
        /// <paramref name="shareable"/> tells the caller whether the state was
        /// stable (a miss: serialize via <see cref="GetShareableCacheForUser"/>
        /// and <see cref="StoreSerializedItems"/>) or not (serialize this
        /// request on its own, nothing to share).
        /// </summary>
        public bool TryGetSerializedItems(JUser user, out long version, out long timestamp, out string accessRevision, out TagCachePieces itemsJson, out int count, out bool shareable)
            => TryGetSerializedItems(user, false, out version, out timestamp, out accessRevision, out itemsJson, out count, out shareable);

        /// <summary>
        /// <see cref="TryGetSerializedItems(JUser, out long, out long, out string, out TagCachePieces, out int, out bool)"/>
        /// for the bytes of one form: the lean form (TagCacheLeanWire) when
        /// <paramref name="lean"/> is set, else the default one. The two are
        /// kept apart, so neither is ever answered with the other.
        /// </summary>
        public bool TryGetSerializedItems(JUser user, bool lean, out long version, out long timestamp, out string accessRevision, out TagCachePieces itemsJson, out int count, out bool shareable)
        {
            itemsJson = new TagCachePieces();
            count = 0;
            accessRevision = "none";
            shareable = false;
            var generation = CaptureGeneration(out var live);
            version = generation.Version;
            timestamp = generation.Timestamp;
            if (!live) return false;

            var access = ResolveUserAccess(user);
            // Captured again after the access query (slow on a cold set), so a
            // flush during it doesn't spoil the check below.
            generation = CaptureGeneration(out live);
            version = generation.Version;
            timestamp = generation.Timestamp;
            if (!live || !generation.Quiescent) return false;

            var signs = SignsFor(user, access);
            accessRevision = ResolveAccessDigest(access, generation) + CollectionAccessSuffix(access.Ids) + LeavingAccessSuffix(access.Ids, signs, generation.Cache);
            // Until the entries are stamped with what leaves now, an answer is for whoever asked.
            var shared = accessRevision + HiddenOutside(user, access, generation);
            if (signs.Unstamped.Length > 0 || !IsUnchangedSince(generation)) return false;

            shareable = true;
            lock (_serializedItemsLock)
            {
                foreach (var entry in _serializedItems)
                {
                    if (entry.Key.Matches(generation.Version, generation.Timestamp, generation.Epoch, shared, lean))
                    {
                        entry.LastUsedTicks = DateTime.UtcNow.Ticks;
                        KeepSerializedItems();
                        itemsJson = entry.Json;
                        count = entry.Count;
                        return true;
                    }
                }
            }

            return false;
        }

        // What the entries of one state draw facts from without the index knowing it (see HiddenOutside).
        private sealed record OutsideSources(long Epoch, string[] Ids);

        private volatile OutsideSources? _outsideSources;

        /// <summary>
        /// Which items the user may not open that the index has no entry for and that its entries draw facts from: members of
        /// collections in a library left out of the index, their episodes and further files. The access digest counts entries
        /// only, so two users it calls alike can still be told different things. Part of what a finished list is filed under,
        /// not of the revision a client compares by. The ids are the same for everybody and are read once for each state.
        /// </summary>
        private string HiddenOutside(JUser user, UserAccess access, in CacheGeneration generation)
        {
            if (VisibleItems.SeesEverything(_libraryManager, user)) return string.Empty;
            var outside = _outsideSources;
            if (outside == null || outside.Epoch != generation.Epoch)
            {
                var cache = generation.Cache;
                var ids = new HashSet<string>(StringComparer.Ordinal);
                // One list is shared by all episodes of a season: each distinct one is read once.
                var lists = new HashSet<string[]>();
                void Note(string? id)
                {
                    if (id != null && !cache.ContainsKey(id)) ids.Add(id);
                }

                void NoteAll(string[]? list)
                {
                    if (list != null && lists.Add(list)) Array.ForEach(list, Note);
                }

                foreach (var (_, entry) in cache)
                {
                    Note(entry.LatestEpisodeId);
                    Note(entry.VersionOf);
                    NoteAll(entry.QualityEpisodeIds);
                    NoteAll(entry.OtherFileIds);
                    NoteAll(entry.StatusEpisodeIds);
                }

                outside = new OutsideSources(generation.Epoch, ids.ToArray());
                if (IsUnchangedSince(generation)) _outsideSources = outside;
            }

            var opens = access.Opens;
            var hidden = outside.Ids.Where(id => !opens.Contains(id)).ToList();
            return hidden.Count == 0 ? string.Empty : ";o" + FormatAccessRevision(hidden.Count, hidden.Aggregate(0UL, (sum, id) => unchecked(sum + StableKeyHash(id))));
        }

        /// <summary>
        /// Keep the serialized <c>items</c> of a whole-cache result
        /// (<see cref="GetShareableCacheForUser"/>) under its key, for the next
        /// request with the same state and access digest. Skipped when the
        /// state has moved on since: that key can never be matched again (the
        /// epoch only grows), and storing it would evict live copies.
        /// </summary>
        public void StoreSerializedItems(SerializedItemsKey key, TagCachePieces itemsJson, int count)
        {
            lock (_serializedItemsLock)
            {
                // Checked under the list lock: a swap bumps the epoch before it
                // clears the list (ClearSerializedItems), so a copy of a released
                // or replaced dictionary is either refused here or cleared there.
                if (Interlocked.Read(ref _mutationEpoch) != key.Epoch) return;

                // Older states can never be served again; a same-key entry is
                // replaced (identical bytes, the newer copy just keeps the usage stamp).
                _serializedItems.RemoveAll(entry => entry.Key.Epoch != key.Epoch
                    || entry.Key.Matches(key.Version, key.Timestamp, key.Epoch, key.AccessRevision, key.Lean));
                _serializedItems.Add(new SerializedItems(key, itemsJson, count));
                KeepSerializedItems();

                // Bound by count and bytes, evicting the least recently used; the
                // entry just added is always kept.
                long totalBytes = 0;
                foreach (var entry in _serializedItems) totalBytes += entry.Json.Length;
                while (_serializedItems.Count > 1 && (_serializedItems.Count > SerializedItemsMaxEntries || totalBytes > SerializedItemsMaxBytes))
                {
                    var oldest = 0;
                    for (var i = 1; i < _serializedItems.Count - 1; i++)
                    {
                        if (_serializedItems[i].LastUsedTicks < _serializedItems[oldest].LastUsedTicks) oldest = i;
                    }

                    totalBytes -= _serializedItems[oldest].Json.Length;
                    _serializedItems.RemoveAt(oldest);
                }
            }
        }

        /// <summary>How long the shared copies outlive the last request for one.</summary>
        internal static readonly TimeSpan SerializedItemsKept = TimeSpan.FromMinutes(5);

        private ITimer? _serializedItemsTimer;

        // Under _serializedItemsLock: the copies stay for another while from now.
        private void KeepSerializedItems()
        {
            if (_serializedItemsTimer == null) _serializedItemsTimer = IdleClock.CreateTimer(_ => ClearSerializedItems(), null, SerializedItemsKept, Timeout.InfiniteTimeSpan);
            else _serializedItemsTimer.Change(SerializedItemsKept, Timeout.InfiniteTimeSpan);
        }

        private void DisposeSerializedItems()
        {
            lock (_serializedItemsLock)
            {
                _serializedItemsTimer?.Dispose();
                _serializedItems.Clear();
            }
        }

        /// <summary>Drop every shared serialized copy; called under _publishLock wherever the dictionary is swapped.</summary>
        private void ClearSerializedItems()
        {
            lock (_serializedItemsLock)
            {
                _serializedItems.Clear();
            }
        }
    }
}
