using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.Linq;
using System.Threading;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits
{
    /// <summary>
    /// A map that remembers at most so many entries, for so long: what is kept for a user, an address, a title or a
    /// request lives in one of these, so it cannot grow for as long as the server runs. When it is full, the entry not
    /// used for the longest time goes. It only remembers: whoever asks must be able to do without an entry.
    /// </summary>
    /// <typeparam name="TKey">What an entry is found by.</typeparam>
    /// <typeparam name="TValue">What is remembered.</typeparam>
    public sealed class BoundedMap<TKey, TValue>
        where TKey : notnull
    {
        private readonly Lock _lock = new();
        private readonly int _most;
        private readonly TimeSpan? _keepFor;
        private readonly TimeProvider _clock;
        private readonly Func<TValue, long>? _size;
        private readonly long _mostSize;
        private long _total;
        private long _version;
        private readonly Dictionary<TKey, LinkedListNode<Entry>> _entries;
        private readonly LinkedList<Entry> _byUse = new(); // the last used first

        /// <param name="most">How many entries are remembered.</param>
        /// <param name="keepFor">How long after it was set; null for as long as there is room.</param>
        /// <param name="comparer">How keys are compared.</param>
        /// <param name="clock">The clock (tests have their own).</param>
        /// <param name="size">How large an entry is, for entries of very different sizes.</param>
        /// <param name="mostSize">How large all of them may be together; one that is larger alone is not remembered.</param>
        public BoundedMap(int most, TimeSpan? keepFor = null, IEqualityComparer<TKey>? comparer = null, TimeProvider? clock = null, Func<TValue, long>? size = null, long mostSize = long.MaxValue)
        {
            ArgumentOutOfRangeException.ThrowIfLessThan(most, 1);
            _size = size;
            _mostSize = mostSize;
            _most = most;
            _keepFor = keepFor;
            _clock = clock ?? TimeProvider.System;
            _entries = new Dictionary<TKey, LinkedListNode<Entry>>(comparer);
        }

        private readonly record struct Entry(TKey Key, TValue Value, long SetAt, long Size);

        /// <summary>How many entries are remembered, those included whose time is over but that nobody asked for since.</summary>
        public int Count
        {
            get
            {
                lock (_lock) return _entries.Count;
            }
        }

        /// <summary>Another number after each change: what was worked out from the entries holds as long as it is the same.</summary>
        public long Version
        {
            get
            {
                lock (_lock) return _version;
            }
        }

        /// <summary>Remembers an entry, in the place of the one with this key.</summary>
        /// <param name="key">The key.</param>
        public TValue this[TKey key]
        {
            set
            {
                lock (_lock) Put(key, value);
            }
        }

        /// <summary>The entry, when it is remembered and its time is not over.</summary>
        /// <param name="key">The key.</param>
        /// <param name="value">What was remembered.</param>
        public bool TryGetValue(TKey key, [MaybeNullWhen(false)] out TValue value)
        {
            lock (_lock)
            {
                if (Live(key) is { } node)
                {
                    value = node.Value.Value;
                    return true;
                }
            }

            value = default;
            return false;
        }

        /// <summary>
        /// The entry, or a new one. <paramref name="make"/> runs outside the lock, so two callers at once may both make one;
        /// the first to be stored is what both get.
        /// </summary>
        /// <param name="key">The key.</param>
        /// <param name="make">Makes the entry.</param>
        public TValue GetOrAdd(TKey key, Func<TKey, TValue> make)
        {
            if (TryGetValue(key, out var known)) return known;
            var made = make(key);
            lock (_lock)
            {
                if (Live(key) is { } node) return node.Value.Value;
                Put(key, made);
                return made;
            }
        }

        /// <summary>Remembers what <paramref name="change"/> makes of the entry, in one step.</summary>
        /// <param name="key">The key.</param>
        /// <param name="change">Gets the entry (default when there is none) and returns the one to keep. It runs under the lock.</param>
        public TValue Update(TKey key, Func<TValue?, TValue> change)
        {
            lock (_lock)
            {
                var changed = change(Live(key) is { } node ? node.Value.Value : default);
                Put(key, changed);
                return changed;
            }
        }

        /// <summary>Remembers what <paramref name="change"/> makes of an entry, in one step; nothing when there is none.</summary>
        /// <param name="key">The key.</param>
        /// <param name="change">Gets the entry and returns the one to keep. It runs under the lock.</param>
        public void UpdateExisting(TKey key, Func<TValue, TValue> change)
        {
            lock (_lock)
            {
                if (Live(key) is { } node) Put(key, change(node.Value.Value));
            }
        }

        /// <summary>Remembers an entry unless there is one.</summary>
        /// <param name="key">The key.</param>
        /// <param name="value">What to remember.</param>
        /// <returns>Whether there was none.</returns>
        public bool TryAdd(TKey key, TValue value)
        {
            lock (_lock)
            {
                if (Live(key) != null) return false;
                Put(key, value);
                return true;
            }
        }

        /// <summary>Forgets an entry.</summary>
        /// <param name="key">The key.</param>
        public bool Remove(TKey key)
        {
            lock (_lock)
            {
                if (!_entries.TryGetValue(key, out var node)) return false;
                Drop(node);
                return true;
            }
        }

        /// <summary>Forgets the entries that <paramref name="gone"/> names.</summary>
        /// <param name="gone">Whether an entry goes. It runs under the lock.</param>
        public void RemoveWhere(Func<TKey, TValue, bool> gone)
        {
            lock (_lock)
            {
                foreach (var node in _entries.Values.Where(node => gone(node.Value.Key, node.Value.Value)).ToList()) Drop(node);
            }
        }

        /// <summary>Forgets everything.</summary>
        public void Clear()
        {
            lock (_lock)
            {
                _entries.Clear();
                _byUse.Clear();
                _total = 0;
                _version++;
            }
        }

        /// <summary>What is remembered now, the last used first.</summary>
        public IReadOnlyList<KeyValuePair<TKey, TValue>> ToList()
        {
            lock (_lock) return _byUse.Where(entry => !IsOver(entry)).Select(entry => KeyValuePair.Create(entry.Key, entry.Value)).ToList();
        }

        private bool IsOver(Entry entry) => _keepFor is { } most && _clock.GetElapsedTime(entry.SetAt) >= most;

        private LinkedListNode<Entry>? Live(TKey key)
        {
            if (!_entries.TryGetValue(key, out var node)) return null;
            if (IsOver(node.Value))
            {
                Drop(node);
                return null;
            }

            if (!ReferenceEquals(_byUse.First, node))
            {
                _byUse.Remove(node);
                _byUse.AddFirst(node);
            }

            return node;
        }

        private void Put(TKey key, TValue value)
        {
            if (_entries.TryGetValue(key, out var old)) Drop(old);
            var size = _size?.Invoke(value) ?? 0;
            if (size > _mostSize) return;
            while (_entries.Count >= _most || _total > _mostSize - size) Drop(_byUse.Last!);
            _entries[key] = _byUse.AddFirst(new Entry(key, value, _clock.GetTimestamp(), size));
            _total += size;
            _version++;
        }

        private void Drop(LinkedListNode<Entry> node)
        {
            _entries.Remove(node.Value.Key);
            _byUse.Remove(node);
            _total -= node.Value.Size;
            _version++;
        }
    }
}
