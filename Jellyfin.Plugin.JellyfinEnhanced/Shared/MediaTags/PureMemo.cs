using System;
using System.Collections.Concurrent;
using System.Threading;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

/// <summary>
/// Remembers the answers of a pure function of a few strings and numbers: a library of any size repeats the same
/// few hundred codec, title and layout combinations. Nothing makes an answer stale, since it depends on the key
/// alone. Bounded: once it holds <paramref name="capacity"/> answers it starts again empty.
/// </summary>
/// <param name="capacity">The most answers held.</param>
/// <param name="compute">The function; two callers asking for a new key at once may both run it.</param>
/// <typeparam name="TKey">Everything the function reads, compared by value.</typeparam>
/// <typeparam name="TValue">Its answer.</typeparam>
internal sealed class PureMemo<TKey, TValue>(int capacity, Func<TKey, TValue> compute)
    where TKey : notnull
{
    private volatile ConcurrentDictionary<TKey, TValue> _known = new();
    private int _held;
    private long _computed;

    /// <summary>How often the function ran (tests).</summary>
    internal long Computed => Interlocked.Read(ref _computed);

    /// <summary>The function's answer for <paramref name="key"/>.</summary>
    /// <param name="key">What it reads.</param>
    /// <returns>The remembered or newly computed answer.</returns>
    public TValue Get(TKey key)
    {
        var known = _known;
        if (known.TryGetValue(key, out var value)) return value;
        Interlocked.Increment(ref _computed);
        value = compute(key);
        if (known.TryAdd(key, value) && Interlocked.Increment(ref _held) >= capacity)
        {
            Interlocked.Exchange(ref _held, 0);
            _known = new ConcurrentDictionary<TKey, TValue>();
        }

        return value;
    }
}
