using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;

namespace Jellyfin.Plugin.JellyfinEnhanced.Helpers.Jellyseerr
{
    /// <summary>
    /// The Seerr proxy's response cache: verified-JSON GET bodies keyed by the
    /// caller's cache key (<c>{jellyfinUserId}:{apiPath}</c>, or
    /// <c>public:{apiPath}</c> for user-independent paths), each fresh for the
    /// configured TTL from when it was stored.
    ///
    /// Entries are kept in write order, oldest first, so the ones the TTL has
    /// passed are always at the front: every read and write drops those first,
    /// in time proportional to how many expired rather than a sweep of the whole
    /// cache under the lock. Bodies are also counted (UTF-16 chars x 2 plus a
    /// fixed per-entry overhead, as <see cref="Services.TmdbResponseCache"/> does);
    /// past the byte budget the oldest writes go first, so a long TTL on a busy
    /// server cannot grow the cache without limit. An entry dropped that way is
    /// fetched from Seerr again on its next read, exactly like a TTL miss.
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

        private sealed record Entry(string Key, string Content, DateTimeOffset CachedAt, long Size);

        private readonly object _lock = new();
        // Oldest write at the front; the dictionary points into the list.
        private readonly LinkedList<Entry> _order = new();
        private readonly Dictionary<string, LinkedListNode<Entry>> _entries = new(StringComparer.Ordinal);
        private readonly long _maxBytes;
        private readonly TimeProvider _timeProvider;
        private long _totalBytes;

        /// <summary>
        /// Creates an empty cache.
        /// </summary>
        /// <param name="maxBytes">Byte budget for the stored bodies and keys.</param>
        /// <param name="timeProvider">Clock for the TTL; the system clock when null.</param>
        internal SeerrResponseCache(long maxBytes = DefaultMaxBytes, TimeProvider? timeProvider = null)
        {
            _maxBytes = maxBytes;
            _timeProvider = timeProvider ?? TimeProvider.System;
        }

        /// <summary>Number of entries held, expired ones not yet dropped included.</summary>
        internal int Count
        {
            get
            {
                lock (_lock)
                {
                    return _entries.Count;
                }
            }
        }

        /// <summary>Accounted size of the entries held, in bytes.</summary>
        internal long Bytes
        {
            get
            {
                lock (_lock)
                {
                    return _totalBytes;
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
                if (_entries.TryGetValue(key, out var node) && now - node.Value.CachedAt < currentTtl)
                {
                    content = node.Value.Content;
                    return true;
                }
            }

            content = null;
            return false;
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
        internal void Set(string key, string content, Func<TimeSpan> ttl)
        {
            var size = (key.Length + (long)content.Length) * 2 + EntryOverheadBytes;
            lock (_lock)
            {
                var now = _timeProvider.GetUtcNow();
                if (_entries.TryGetValue(key, out var existing))
                {
                    RemoveNodeLocked(existing);
                }

                DropExpiredLocked(now, ttl());
                if (size > _maxBytes)
                {
                    return;
                }

                _entries[key] = _order.AddLast(new Entry(key, content, now, size));
                _totalBytes += size;
                while (_totalBytes > _maxBytes && _order.First != null)
                {
                    RemoveNodeLocked(_order.First);
                }
            }
        }

        /// <summary>Removes every entry whose key matches <paramref name="keyPredicate"/>.</summary>
        /// <param name="keyPredicate">Called with each key, under the cache lock.</param>
        /// <returns>How many entries were removed.</returns>
        internal int RemoveWhere(Func<string, bool> keyPredicate)
        {
            lock (_lock)
            {
                var removed = 0;
                var node = _order.First;
                while (node != null)
                {
                    var next = node.Next;
                    if (keyPredicate(node.Value.Key))
                    {
                        RemoveNodeLocked(node);
                        removed++;
                    }

                    node = next;
                }

                return removed;
            }
        }

        /// <summary>Removes every entry.</summary>
        internal void Clear()
        {
            lock (_lock)
            {
                _order.Clear();
                _entries.Clear();
                _totalBytes = 0;
            }
        }

        // Caller holds _lock. Stops at the first entry still fresh under ttl.
        private void DropExpiredLocked(DateTimeOffset now, TimeSpan ttl)
        {
            while (_order.First is { } head && now - head.Value.CachedAt >= ttl)
            {
                RemoveNodeLocked(head);
            }
        }

        // Caller holds _lock.
        private void RemoveNodeLocked(LinkedListNode<Entry> node)
        {
            _order.Remove(node);
            _entries.Remove(node.Value.Key);
            _totalBytes -= node.Value.Size;
        }
    }
}
