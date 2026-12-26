using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr
{
    /// <summary>What every <see cref="SharedRead{T}"/> has in common.</summary>
    internal static class SharedReads
    {
        /// <summary>The clock the age of an answer is taken from (tests have their own).</summary>
        internal static TimeProvider Clock { get; set; } = TimeProvider.System;

        /// <summary>
        /// How old an answer that changes by the day may be shown to a page that opens, until the current one is there: from
        /// one evening to the next, so that a page somebody opens once a day is there at once too.
        /// </summary>
        internal static readonly TimeSpan ShownNextDay = TimeSpan.FromHours(36);
    }

    /// <summary>
    /// What an outside service answered, read once for everybody who asks and kept for a while. An answer past half its
    /// time is still given at once and read again behind the caller, so whoever keeps a page open never waits. Only what
    /// is the same for every caller may be kept here; what a caller may see of it is decided afterwards, each time.
    /// </summary>
    /// <typeparam name="T">The answer. It is shared: a caller that changes it works on a copy.</typeparam>
    internal sealed class SharedRead<T>
        where T : class
    {
        private readonly int _most;
        private readonly Dictionary<string, Entry> _entries = new(StringComparer.Ordinal);

        /// <param name="most">How many questions are remembered; the one not asked for longest goes first.</param>
        public SharedRead(int most) => _most = most;

        private sealed class Entry
        {
            public T? Answer { get; set; }

            public DateTimeOffset AnsweredAt { get; set; }

            public DateTimeOffset AskedAt { get; set; }

            public Task<T>? Running { get; set; }
        }

        /// <summary>The kept answer when it is young enough, or the one of a read under way or started now.</summary>
        /// <param name="key">What is asked.</param>
        /// <param name="keepFor">How old this answer may be given.</param>
        /// <param name="read">
        /// Asks the service. It outlives its caller. It reads the configuration itself, or the key says which was used: a
        /// read started after <see cref="Clear"/> then never answers for the configuration before it.
        /// </param>
        /// <param name="ct">Stops waiting; the read goes on for whoever shares it.</param>
        /// <param name="anew">The caller wants what the service says now, not a kept answer.</param>
        /// <returns>The answer.</returns>
        public Task<T> GetAsync(string key, Func<T, TimeSpan> keepFor, Func<Task<T>> read, CancellationToken ct, bool anew = false)
            => Ask(key, keepFor, null, read, ct, anew).Answer;

        /// <summary>
        /// For a page that opens: as <see cref="GetAsync"/>, but an answer whose time is over is given too, at once, while
        /// the service is asked behind the caller. It is then older, and only shown until the caller has asked with
        /// <see cref="GetAsync"/>, which waits for that read.
        /// </summary>
        /// <param name="key">What is asked.</param>
        /// <param name="keepFor">How old this answer may be given as the current one.</param>
        /// <param name="shownFor">How old it may be given as an older one; null for a caller that wants none.</param>
        /// <param name="read">Asks the service, as for <see cref="GetAsync"/>.</param>
        /// <param name="ct">Stops waiting.</param>
        /// <returns>The answer, and whether it is an older one.</returns>
        public async Task<(T Answer, bool Older)> GetOrLastAsync(string key, Func<T, TimeSpan> keepFor, Func<T, TimeSpan>? shownFor, Func<Task<T>> read, CancellationToken ct)
        {
            var (answer, older) = Ask(key, keepFor, shownFor, read, ct, false);
            return (await answer.ConfigureAwait(false), older);
        }

        /// <summary>
        /// Asks for this caller alone: a read under way may be from before what they have just changed. The answer is kept
        /// for <see cref="Last"/>, unless <see cref="Clear"/> came between.
        /// </summary>
        /// <param name="key">What is asked.</param>
        /// <param name="read">Asks the service; null when it gave no answer.</param>
        /// <returns>The answer.</returns>
        public async Task<T?> ReadAloneAsync(string key, Func<Task<T?>> read)
        {
            Entry entry;
            lock (_entries) entry = EntryOf(key, SharedReads.Clock.GetUtcNow());
            if (await read().ConfigureAwait(false) is not { } answer) return null;
            lock (_entries) (entry.Answer, entry.AnsweredAt) = (answer, SharedReads.Clock.GetUtcNow());
            return answer;
        }

        /// <summary>What was last answered to this question.</summary>
        /// <param name="key">What is asked.</param>
        /// <param name="shownFor">How old it may be.</param>
        /// <returns>The answer, or null when there is none so young.</returns>
        public T? Last(string key, TimeSpan shownFor)
        {
            lock (_entries)
            {
                var now = SharedReads.Clock.GetUtcNow();
                if (!_entries.TryGetValue(key, out var entry) || now - entry.AnsweredAt >= shownFor) return null;
                entry.AskedAt = now;
                return entry.Answer;
            }
        }

        private (Task<T> Answer, bool Older) Ask(string key, Func<T, TimeSpan> keepFor, Func<T, TimeSpan>? shownFor, Func<Task<T>> read, CancellationToken ct, bool anew)
        {
            lock (_entries)
            {
                var now = SharedReads.Clock.GetUtcNow();
                var entry = EntryOf(key, now);
                if (entry.Answer is { } answer && !anew)
                {
                    var (age, most) = (now - entry.AnsweredAt, keepFor(answer));
                    var older = age >= most;
                    if (!older || age < shownFor?.Invoke(answer))
                    {
                        if (age >= most / 2) entry.Running ??= Start(entry, read);
                        return (Task.FromResult(answer), older);
                    }
                }

                return ((entry.Running ??= Start(entry, read)).WaitAsync(ct), false);
            }
        }

        private Entry EntryOf(string key, DateTimeOffset now)
        {
            if (!_entries.TryGetValue(key, out var entry))
            {
                if (_entries.Count >= _most) _entries.Remove(_entries.MinBy(kept => kept.Value.AskedAt).Key);
                _entries[key] = entry = new Entry();
            }

            entry.AskedAt = now;
            return entry;
        }

        /// <summary>Forgets every answer, and those still under way.</summary>
        public void Clear()
        {
            lock (_entries) _entries.Clear();
        }

        private Task<T> Start(Entry entry, Func<Task<T>> read)
        {
            // On a thread of its own: this is called under the lock.
            var running = Task.Run(async () =>
            {
                T? answer = null;
                try
                {
                    return answer = await read().ConfigureAwait(false);
                }
                finally
                {
                    lock (_entries)
                    {
                        if (answer != null) (entry.Answer, entry.AnsweredAt) = (answer, SharedReads.Clock.GetUtcNow());
                        entry.Running = null;
                    }
                }
            });

            // Nobody may be waiting for it. Whoever is gets the exception.
            _ = running.ContinueWith(failed => failed.Exception, CancellationToken.None, TaskContinuationOptions.OnlyOnFaulted, TaskScheduler.Default);
            return running;
        }
    }
}
