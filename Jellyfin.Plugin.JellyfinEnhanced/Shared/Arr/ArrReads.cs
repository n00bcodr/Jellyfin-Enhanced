using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr
{
    /// <summary>
    /// What all Sonarr, Radarr and Shoko instances together answered, for the pages of every user. Cleared when the
    /// configuration is saved (the instances may have changed); the queue also when JE itself may have queued a download.
    /// </summary>
    internal static class ArrReads
    {
        /// <summary>Every instance's download queue.</summary>
        internal static SharedRead<ArrRows<object>> Queue { get; } = new(1);

        /// <summary>The latest finished downloads of all instances.</summary>
        internal static SharedRead<ArrRows<object>> History { get; } = new(1);

        /// <summary>The releases of a range of days: a year of months, and a few more for viewers in other time zones.</summary>
        internal static SharedRead<ArrRows<ArrItem>> Calendar { get; } = new(16);

        // How old an answer a page that opens may show until the current one is there, which it asks for at once (the
        // routes' `last=true`, answered with `older: true`). Behind what is shown for that half second stands what a
        // person takes it for: a download of ten minutes ago is mostly still one, later the list would only jump. A
        // finished download stays finished and carries its date, and a release date moves by the day. What an instance
        // that failed left out is never shown again.
        private static readonly TimeSpan QueueShownFor = TimeSpan.FromMinutes(10);

        /// <summary>For <see cref="SharedRead{T}.GetOrLastAsync"/>: how old these downloads may be shown to a page that opens.</summary>
        /// <param name="last">Whether the caller asked for the last answer.</param>
        internal static Func<ArrRows<object>, TimeSpan>? QueueShown(bool last) => Shown<object>(last, QueueShownFor);

        /// <inheritdoc cref="QueueShown"/>
        internal static Func<ArrRows<object>, TimeSpan>? HistoryShown(bool last) => Shown<object>(last, SharedReads.ShownNextDay);

        /// <summary>For <see cref="SharedRead{T}.GetOrLastAsync"/>: how old these releases may be shown to a page that opens.</summary>
        /// <param name="last">Whether the caller asked for the last answer.</param>
        internal static Func<ArrRows<ArrItem>, TimeSpan>? CalendarShown(bool last) => Shown<ArrItem>(last, SharedReads.ShownNextDay);

        private static Func<ArrRows<T>, TimeSpan>? Shown<T>(bool last, TimeSpan most)
            => last ? answer => answer.Errors.Count == 0 ? most : TimeSpan.Zero : null;

        // Sonarr answers an add before it has read the new series' episodes in, which takes it some seconds. What the
        // calendar is told in this time may lack them: it is kept shortly, and called so (`settling: true`). Twice as long
        // as a calendar's answer is kept, so that none from the first minute outlives it.
        private static readonly TimeSpan ReleasesSettleFor = TimeSpan.FromMinutes(2);
        private static long _releasesChangedAt;

        /// <summary>Whether JE added a title or changed what is monitored a moment ago.</summary>
        internal static bool ReleasesSettling
        {
            get
            {
                var since = SharedReads.Clock.GetUtcNow().UtcTicks - Interlocked.Read(ref _releasesChangedAt);
                return since >= 0 && since < ReleasesSettleFor.Ticks;
            }
        }

        /// <summary>Forgets the releases, which a write of JE has changed or may have changed.</summary>
        internal static void ReleasesChanged()
        {
            Interlocked.Exchange(ref _releasesChangedAt, SharedReads.Clock.GetUtcNow().UtcTicks);
            Calendar.Clear();
        }

        /// <summary>Forgets everything, and what is still being read: the instances may be others now.</summary>
        internal static void Clear()
        {
            Queue.Clear();
            History.Clear();
            Calendar.Clear();
            Interlocked.Exchange(ref _releasesChangedAt, 0);
        }

        /// <summary>Asks all instances of a kind at once.</summary>
        /// <typeparam name="T">A row.</typeparam>
        /// <param name="source">The kind's name for a reader: "Sonarr" or "Radarr".</param>
        /// <param name="instances">The instances.</param>
        /// <param name="read">Reads one of them.</param>
        /// <returns>Each instance's rows in the instances' order, and what went wrong.</returns>
        internal static async Task<(List<List<T>> Rows, List<object> Errors)> AllAsync<T>(string source, IReadOnlyList<ArrInstance> instances, Func<ArrInstance, Task<(List<T> Items, string? Error)>> read)
        {
            var answers = await Task.WhenAll(instances.Select(read)).ConfigureAwait(false);
            return (
                answers.Select(answer => answer.Items).ToList(),
                answers.Zip(instances)
                    .Where(pair => pair.First.Error != null)
                    .Select(pair => (object)new { instanceName = pair.Second.Name, source, reason = pair.First.Error })
                    .ToList());
        }
    }

    /// <summary>The rows of all instances, and which of them could not be read.</summary>
    /// <typeparam name="T">A row.</typeparam>
    /// <param name="Rows">The rows.</param>
    /// <param name="Errors">One entry for each instance or service without an answer.</param>
    internal sealed record ArrRows<T>(IReadOnlyList<T> Rows, IReadOnlyList<object> Errors);
}
