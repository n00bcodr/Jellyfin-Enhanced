using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.Linq;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    /// <summary>
    /// The Seerr proxy's response cache: verified-JSON GET bodies keyed by the
    /// caller's cache key (<c>{jellyfinUserId}:{apiPath}</c>), each fresh for the
    /// configured TTL from when it was stored.
    ///
    /// Entries are kept in write order, oldest first, so the ones the TTL has
    /// passed are always at the front: every read and write drops those first,
    /// in time proportional to how many expired rather than a sweep of the whole
    /// cache under the lock. Bodies are also counted (UTF-16 chars x 2 plus a
    /// fixed per-entry overhead, as <see cref="Tmdb.TmdbResponseCache"/> does);
    /// past the byte budget the oldest writes go first, so a long TTL on a busy
    /// server cannot grow the cache without limit. An entry dropped that way is
    /// fetched from Seerr again on its next read, exactly like a TTL miss.
    ///
    /// An answer stored with <c>keepPast</c> is set aside when the TTL has passed,
    /// for <see cref="PastAge"/> and within a budget of its own. Only
    /// <see cref="TryGetPast"/> gives it, to a reader that asks Seerr again at once
    /// and corrects what it shows. Whatever drops a fresh answer (a newer one, a
    /// request for one of its titles, a configuration save) drops its past one too.
    ///
    /// Of several readers that want the same answer at the same time one goes to Seerr
    /// (<see cref="JoinOrLead"/>); the others wait for it and look here again.
    /// </summary>
    internal sealed class SeerrResponseCache
    {
        /// <summary>
        /// Default byte budget. High enough that realistic traffic at the default
        /// TTL never reaches it (nothing is evicted earlier than before); it only
        /// bounds a long TTL on a busy server.
        /// </summary>
        internal const long DefaultMaxBytes = 256L * 1024 * 1024;

        /// <summary>Fixed allowance per entry for the node, record and dictionary slot.</summary>
        internal const long EntryOverheadBytes = 200;

        /// <summary>
        /// How long after it was stored an answer may still be given as a past one: a page opened every evening is not
        /// opened at the same minute.
        /// </summary>
        internal static readonly TimeSpan PastAge = Arr.SharedReads.ShownNextDay;

        /// <summary>Byte budget of the past answers: some 250 pages of 20 titles.</summary>
        internal const long DefaultMaxPastBytes = 16L * 1024 * 1024;

        private sealed record Entry(string Key, string Content, DateTimeOffset CachedAt, long Size, bool KeepPast);

        private readonly object _lock = new();
        private readonly Shelf _fresh;
        private readonly Shelf _past;
        private readonly TimeProvider _timeProvider;
        private long _clears;
        private readonly Dictionary<string, TaskCompletionSource> _underway = new(StringComparer.Ordinal);

        /// <summary>
        /// Creates an empty cache.
        /// </summary>
        /// <param name="maxBytes">Byte budget for the stored bodies and keys.</param>
        /// <param name="timeProvider">Clock for the TTL; the system clock when null.</param>
        /// <param name="maxPastBytes">Byte budget for the past answers.</param>
        internal SeerrResponseCache(long maxBytes = DefaultMaxBytes, TimeProvider? timeProvider = null, long maxPastBytes = DefaultMaxPastBytes)
        {
            _fresh = new Shelf(maxBytes);
            _past = new Shelf(maxPastBytes);
            _timeProvider = timeProvider ?? TimeProvider.System;
        }

        /// <summary>
        /// Makes the caller the one that asks Seerr for <paramref name="key"/> until it disposes <paramref name="lead"/>.
        /// When another already is, returns what ends with that one's read, however it ended: the caller then finds the
        /// answer in the cache, or asks for itself (the other gave up or failed, or the cache was cleared meanwhile).
        /// What drops an answer also ends the waiting for one still on its way: it would not be kept, and with the settings
        /// of before a save it may take as long as a wrong address does.
        /// </summary>
        /// <param name="key">Cache key.</param>
        /// <param name="clears"><see cref="Clears"/> when the caller's read started: one from before a clear asks for itself.</param>
        /// <param name="lead">Ends the caller's turn; null when there is one to wait for, or nobody is to wait for the caller.</param>
        internal Task? JoinOrLead(string key, long clears, out IDisposable? lead)
        {
            lock (_lock)
            {
                lead = null;
                if (clears != _clears) return null;
                if (_underway.TryGetValue(key, out var other)) return other.Task;
                lead = new Lead(this, key, _underway[key] = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously));
                return null;
            }
        }

        private sealed class Lead(SeerrResponseCache cache, string key, TaskCompletionSource done) : IDisposable
        {
            public void Dispose()
            {
                lock (cache._lock)
                {
                    if (cache._underway.TryGetValue(key, out var current) && current == done) cache._underway.Remove(key);
                }

                done.TrySetResult();
            }
        }

        /// <summary>Number of entries held, expired ones not yet dropped included, past ones not.</summary>
        internal int Count
        {
            get
            {
                lock (_lock)
                {
                    return _fresh.Count;
                }
            }
        }

        /// <summary>
        /// How often entries were cleared or evicted. A read notes it before it takes its Seerr settings and hands
        /// it to <see cref="Set"/>, so an answer from before a clear (a configuration save that may have moved to
        /// another Seerr server or account) or an eviction (a request that changed what Seerr says about a title)
        /// is not kept after it.
        /// </summary>
        internal long Clears
        {
            get
            {
                lock (_lock)
                {
                    return _clears;
                }
            }
        }

        /// <summary>Accounted size of the entries held, in bytes, past ones not included.</summary>
        internal long Bytes
        {
            get
            {
                lock (_lock)
                {
                    return _fresh.Bytes;
                }
            }
        }

        /// <summary>
        /// The body stored under <paramref name="key"/> when it is younger than
        /// the TTL. Drops the expired entries at the front first.
        /// </summary>
        /// <param name="key">Cache key.</param>
        /// <param name="ttl">Reads the current response TTL. Called inside the
        /// cache lock, so a TTL saved while this call waits for the lock is the
        /// one it uses (a configuration save clears the cache, and an entry
        /// stored after that clear is judged by the new TTL).</param>
        /// <param name="content">The cached body on a hit; null otherwise.</param>
        /// <returns>True on a fresh hit.</returns>
        internal bool TryGet(string key, Func<TimeSpan> ttl, [NotNullWhen(true)] out string? content)
        {
            lock (_lock)
            {
                var now = _timeProvider.GetUtcNow();
                var currentTtl = ttl();
                DropExpiredLocked(now, currentTtl);
                // Checked per entry as well: the front drop stops at the first
                // fresh entry, which is only the oldest while the clock runs forward.
                if (_fresh.Find(key) is { } entry && now - entry.CachedAt < currentTtl)
                {
                    content = entry.Content;
                    return true;
                }
            }

            content = null;
            return false;
        }

        /// <summary>
        /// The body stored under <paramref name="key"/> with <c>keepPast</c> after the TTL has passed, while it is
        /// younger than <see cref="PastAge"/>. For a reader that asks again and corrects what it shows.
        /// </summary>
        /// <param name="key">Cache key.</param>
        /// <param name="content">The past body; null when there is none.</param>
        /// <returns>True when there is one.</returns>
        internal bool TryGetPast(string key, [NotNullWhen(true)] out string? content)
        {
            lock (_lock)
            {
                var now = _timeProvider.GetUtcNow();
                while (_past.Oldest is { } head && now - head.CachedAt >= PastAge)
                {
                    _past.Remove(head.Key);
                }

                content = _past.Find(key) is { } entry && now - entry.CachedAt < PastAge ? entry.Content : null;
                return content != null;
            }
        }

        /// <summary>
        /// Stores <paramref name="content"/> under <paramref name="key"/> as of now,
        /// replacing any earlier body for that key, then drops expired entries and,
        /// while over the byte budget, the oldest writes. A body larger than the
        /// whole budget is not kept (and any older copy of it is dropped).
        /// </summary>
        /// <param name="key">Cache key.</param>
        /// <param name="content">Response body.</param>
        /// <param name="ttl">Reads the current response TTL; called inside the
        /// cache lock, as for <see cref="TryGet"/>.</param>
        /// <param name="clears"><see cref="Clears"/> when the read started: nothing is stored once the
        /// cache was cleared, or entries were evicted, since. Null stores in any case.</param>
        /// <param name="keepPast">Whether <see cref="TryGetPast"/> may give it once the TTL has passed.</param>
        internal void Set(string key, string content, Func<TimeSpan> ttl, long? clears = null, bool keepPast = false)
        {
            var size = (key.Length + (long)content.Length) * 2 + EntryOverheadBytes;
            lock (_lock)
            {
                if (clears.HasValue && clears.Value != _clears)
                {
                    return;
                }

                var now = _timeProvider.GetUtcNow();
                _fresh.Remove(key);
                _past.Remove(key);
                DropExpiredLocked(now, ttl());
                _fresh.Add(new Entry(key, content, now, size, keepPast));
            }
        }

        /// <summary>
        /// Removes every entry whose key matches <paramref name="keyPredicate"/>. Counts in <see cref="Clears"/>
        /// even when none did: the entry it was meant for may still be on its way from Seerr.
        /// </summary>
        /// <param name="keyPredicate">Called with each key, under the cache lock.</param>
        /// <param name="stays">Called with the key and the body of a stored entry that matches: true keeps it after all.</param>
        /// <returns>How many entries were removed, past ones not counted.</returns>
        internal int RemoveWhere(Func<string, bool> keyPredicate, Func<string, string, bool>? stays = null)
        {
            lock (_lock)
            {
                _clears++;
                // (Whatever `stays` says of a stored one: what an answer on its way holds is not known yet.)
                EndWaitingLocked(keyPredicate);
                bool Goes(Entry entry) => keyPredicate(entry.Key) && stays?.Invoke(entry.Key, entry.Content) != true;
                _past.RemoveWhere(Goes);
                return _fresh.RemoveWhere(Goes);
            }
        }

        /// <summary>Removes every entry.</summary>
        internal void Clear()
        {
            lock (_lock)
            {
                _fresh.Clear();
                _past.Clear();
                EndWaitingLocked(_ => true);
                _clears++;
            }
        }

        // Caller holds _lock. Those who wait ask for themselves: the answer they waited for will not be kept.
        private void EndWaitingLocked(Func<string, bool> keyPredicate)
        {
            foreach (var key in _underway.Keys.Where(keyPredicate).ToList())
            {
                if (_underway.Remove(key, out var done)) done.TrySetResult();
            }
        }

        // Caller holds _lock. Stops at the first entry still fresh under ttl.
        private void DropExpiredLocked(DateTimeOffset now, TimeSpan ttl)
        {
            while (_fresh.Oldest is { } head && now - head.CachedAt >= ttl)
            {
                _fresh.Remove(head.Key);
                if (head.KeepPast && now - head.CachedAt < PastAge)
                {
                    _past.Add(head);
                }
            }
        }

        /// <summary>Entries in write order within a byte budget: past it the oldest go. Used under the cache's lock.</summary>
        private sealed class Shelf
        {
            // Oldest write at the front; the dictionary points into the list.
            private readonly LinkedList<Entry> _order = new();
            private readonly Dictionary<string, LinkedListNode<Entry>> _entries = new(StringComparer.Ordinal);
            private readonly long _maxBytes;

            internal Shelf(long maxBytes) => _maxBytes = maxBytes;

            internal int Count => _entries.Count;

            internal long Bytes { get; private set; }

            internal Entry? Oldest => _order.First?.Value;

            internal Entry? Find(string key) => _entries.TryGetValue(key, out var node) ? node.Value : null;

            /// <summary>Adds an entry whose key is not on the shelf; one larger than the whole budget is not kept.</summary>
            internal void Add(Entry entry)
            {
                if (entry.Size > _maxBytes)
                {
                    return;
                }

                _entries[entry.Key] = _order.AddLast(entry);
                Bytes += entry.Size;
                while (Bytes > _maxBytes && Oldest is { } head)
                {
                    Remove(head.Key);
                }
            }

            internal void Remove(string key)
            {
                if (_entries.Remove(key, out var node))
                {
                    _order.Remove(node);
                    Bytes -= node.Value.Size;
                }
            }

            internal int RemoveWhere(Func<Entry, bool> goes)
            {
                var before = Count;
                for (var node = _order.First; node != null;)
                {
                    var next = node.Next;
                    if (goes(node.Value))
                    {
                        Remove(node.Value.Key);
                    }

                    node = next;
                }

                return before - Count;
            }

            internal void Clear()
            {
                _order.Clear();
                _entries.Clear();
                Bytes = 0;
            }
        }
    }
}
