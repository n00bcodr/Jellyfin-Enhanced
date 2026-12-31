using System;
using System.IO;
using System.Threading;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Media
{
    /// <summary>
    /// Waits for a file Jellyfin may still be writing. It writes a resized image into its cache on the first request for
    /// that size, and concurrent first requests each truncate and rewrite the same path, so a reader in that window can
    /// get nothing, or a file of the right length with a hole in it.
    /// </summary>
    internal static class SettledFile
    {
        private static readonly TimeSpan SettleTime = TimeSpan.FromMilliseconds(150);
        private static readonly TimeSpan MaxWait = TimeSpan.FromSeconds(3);

        /// <summary>
        /// Waits until the file has not been written for the settle time (only freshly written files ever wait). The total
        /// wait is measured on a monotonic clock and capped whatever the file timestamps say: a future mtime (clock
        /// correction, a copy that kept its timestamp) never ages, so such a file is accepted once its length and mtime
        /// stayed the same over one settle interval instead.
        /// </summary>
        /// <param name="path">The file.</param>
        /// <param name="clock">The clock the wait runs on.</param>
        /// <param name="cancellationToken">Ends the wait when the request does.</param>
        /// <returns>The file as it settled.</returns>
        /// <exception cref="IOException">The file disappeared or kept changing.</exception>
        public static async Task<FileInfo> WaitAsync(string path, TimeProvider clock, CancellationToken cancellationToken)
        {
            var started = clock.GetTimestamp();
            var unchangedSince = started;
            (long Length, DateTime LastWrite)? seen = null;
            while (true)
            {
                var file = new FileInfo(path);
                if (!file.Exists) throw new IOException("The image file disappeared.");
                var now = clock.GetTimestamp();
                if (seen != (file.Length, file.LastWriteTimeUtc))
                {
                    seen = (file.Length, file.LastWriteTimeUtc);
                    unchangedSince = now;
                }

                var age = clock.GetUtcNow().UtcDateTime - file.LastWriteTimeUtc;
                if (age >= SettleTime) return file;
                if (age < TimeSpan.Zero && clock.GetElapsedTime(unchangedSince, now) >= SettleTime) return file;

                var remaining = MaxWait - clock.GetElapsedTime(started, now);
                if (remaining <= TimeSpan.Zero) throw new IOException("The image file kept changing.");
                var delay = age < TimeSpan.Zero ? SettleTime - clock.GetElapsedTime(unchangedSince, now) : SettleTime - age;
                if (delay < TimeSpan.FromMilliseconds(20)) delay = TimeSpan.FromMilliseconds(20);
                if (delay > remaining) delay = remaining;
                await Task.Delay(delay, clock, cancellationToken).ConfigureAwait(false);
            }
        }
    }
}
