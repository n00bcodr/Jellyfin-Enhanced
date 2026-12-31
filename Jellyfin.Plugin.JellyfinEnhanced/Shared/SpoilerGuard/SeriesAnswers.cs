using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Threading;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    /// <summary>
    /// What was last read about a user and a series, for <see cref="SpoilerNextUnwatchedService"/>, which says when an
    /// answer no longer holds. A user's parallel requests wait for each other's read instead of repeating it. An answer
    /// read while something changed is used once and not kept, and a read that throws keeps nothing.
    /// </summary>
    internal sealed class SeriesAnswers<T>
    {
        /// <summary>The most answers kept, a few hundred bytes each; at the limit all of them go.</summary>
        internal const int MaxEntries = 16384;

        /// <summary>How long an answer is used when nothing reports a change, for changes Jellyfin raises no event for.</summary>
        internal static readonly TimeSpan Ttl = TimeSpan.FromMinutes(5);

        private readonly record struct Slot(T? Answer, string Limits, long ExpiresAtTicks);

        private readonly ConcurrentDictionary<(Guid User, Guid Series), Slot> _slots = new();
        private readonly ConcurrentDictionary<Guid, object> _users = new();
        private long _changes;

        /// <summary>The answer for each series; what is not known is read together.</summary>
        /// <param name="userId">The user.</param>
        /// <param name="limits">What an administrator lets the user see, where the answer depends on it, else nothing.</param>
        /// <param name="seriesIds">The series.</param>
        /// <param name="now">The time, in ticks.</param>
        /// <param name="read">Reads the given series; one it leaves out has the default answer.</param>
        /// <returns>An answer for every series.</returns>
        public Dictionary<Guid, T?> Get(Guid userId, string limits, IReadOnlyCollection<Guid> seriesIds, long now, Func<IReadOnlyCollection<Guid>, IReadOnlyDictionary<Guid, T>> read)
        {
            var known = new Dictionary<Guid, T?>();
            if (Missing().Count == 0) return known;
            lock (_users.GetOrAdd(userId, static _ => new object()))
            {
                var missing = Missing();
                if (missing.Count == 0) return known;
                var changes = Interlocked.Read(ref _changes);
                var answers = read(missing);
                if (_slots.Count + missing.Count > MaxEntries) _slots.Clear();
                foreach (var id in missing)
                {
                    known[id] = answers.TryGetValue(id, out var answer) ? answer : default;
                    _slots[(userId, id)] = new Slot(known[id], limits, now + Ttl.Ticks);
                }

                if (Interlocked.Read(ref _changes) != changes) foreach (var id in missing) _slots.TryRemove((userId, id), out _);
            }

            return known;

            List<Guid> Missing()
            {
                var missing = new List<Guid>();
                foreach (var id in seriesIds.Distinct())
                {
                    if (known.ContainsKey(id)) continue;
                    if (_slots.TryGetValue((userId, id), out var slot) && slot.Limits == limits && slot.ExpiresAtTicks > now) known[id] = slot.Answer;
                    else missing.Add(id);
                }

                return missing;
            }
        }

        /// <summary>The user's watched marks in the series changed.</summary>
        public void Drop(Guid userId, Guid seriesId)
        {
            Interlocked.Increment(ref _changes);
            _slots.TryRemove((userId, seriesId), out _);
        }

        /// <summary>The series itself changed, for everyone.</summary>
        public void Drop(Guid seriesId)
        {
            Interlocked.Increment(ref _changes);
            foreach (var user in _users) _slots.TryRemove((user.Key, seriesId), out _);
        }
    }
}
