using System;
using System.Collections.Concurrent;
using System.Threading;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads.Services
{
    /// <summary>
    /// The request list's title-detail sends to one Seerr URL, shared by every arr/requests load: at most
    /// <see cref="SendsPerUrl"/> at once, and whether that Seerr is still answering them. A cold detail makes
    /// Seerr call TMDB, and a Processing or Coming Soon load enriches a 500-request window. Each send keeps its
    /// own client timeout from when it gets a slot; a send that has to queue gives up only once that Seerr has
    /// stopped answering, so a slow Seerr still fills every row and a stalled one still answers after one timeout.
    /// </summary>
    internal class SeerrDetailGate
    {
        internal const int SendsPerUrl = 16;

        // Internal for tests, which put a gate on their own clock here.
        internal static readonly ConcurrentDictionary<string, SeerrDetailGate> Gates = new(StringComparer.OrdinalIgnoreCase);

        /// <summary>The gate of one configured Seerr URL.</summary>
        /// <param name="seerrUrl">The Seerr base URL.</param>
        /// <returns>The gate, the same one for every load.</returns>
        internal static SeerrDetailGate For(string seerrUrl) => Gates.GetOrAdd(seerrUrl, _ => new SeerrDetailGate());

        public readonly SemaphoreSlim Slots = new(SendsPerUrl);
        private long _lastAnswerAt = long.MinValue;
        private long _lastStallAt = long.MinValue;

        /// <summary>Gets the gate's time in milliseconds; a test's gate has its own.</summary>
        internal virtual long Now => Environment.TickCount64;

        // A detail send got an answer back (any status).
        public void Answered() => Interlocked.Exchange(ref _lastAnswerAt, Now);

        // A detail send ran out its timeout. That is a stall only when nothing answered since it went
        // out; one slow title among answering ones is not.
        public void TimedOut(long sentAt)
        {
            if (Interlocked.Read(ref _lastAnswerAt) < sentAt)
                Interlocked.Exchange(ref _lastStallAt, Now);
        }

        /// <summary>Waits for a slot at most this long, by the same time as <see cref="Now"/>.</summary>
        /// <param name="longest">How long to wait.</param>
        /// <returns>Whether a slot was taken.</returns>
        internal virtual Task<bool> WaitForSlotAsync(TimeSpan longest) => Slots.WaitAsync(longest);

        // Takes a slot (true). A send that has to queue gives up (false) when, while it waits, a send
        // stalls or no send answers for one timeout.
        public async Task<bool> EnterAsync(TimeSpan timeout)
        {
            if (Slots.Wait(0)) return true;
            if (timeout <= TimeSpan.Zero)
            {
                await Slots.WaitAsync().ConfigureAwait(false);
                return true;
            }

            var queuedAt = Now;
            var window = (long)timeout.TotalMilliseconds;
            while (true)
            {
                var left = Math.Max(queuedAt, Interlocked.Read(ref _lastAnswerAt)) + window - Now;
                if (left <= 0) return false;
                if (!await WaitForSlotAsync(TimeSpan.FromMilliseconds(left)).ConfigureAwait(false)) continue;
                if (Interlocked.Read(ref _lastStallAt) <= Math.Max(queuedAt, Interlocked.Read(ref _lastAnswerAt))) return true;
                Slots.Release();
                return false;
            }
        }
    }
}
