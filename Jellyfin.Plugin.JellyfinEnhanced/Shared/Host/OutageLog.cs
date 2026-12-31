using System;
using System.Collections.Generic;
using System.Linq;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Host
{
    /// <summary>
    /// Keeps a service that is down from filling the log. Every page of every user meets the same outage, so its line is
    /// written once a minute for as long as it lasts, and at once for another reason or after the settings were saved.
    /// </summary>
    internal static class OutageLog
    {
        internal static readonly TimeSpan Repeat = TimeSpan.FromMinutes(1);

        /// <summary>How often an outage is said again whose end is said too (<see cref="IsOver"/>).</summary>
        internal static readonly TimeSpan Reminder = TimeSpan.FromHours(1);

        private const int MaxReported = 200;

        // When each reason was last written, and whether the service has answered since. Two that take turns ("refused",
        // "timed out") are both known.
        private static readonly Dictionary<(string Service, string Reason), (long Written, bool Over)> _reported = new();

        /// <summary>The clock (tests have their own).</summary>
        internal static TimeProvider Clock { get; set; } = TimeProvider.System;

        /// <summary>Whether this failure of a service is worth a line now.</summary>
        /// <param name="service">What was asked, with its address; no path or id, which would make every request a new outage.</param>
        /// <param name="reason">Why it failed.</param>
        /// <param name="again">How long the same failure is no news while it lasts; <see cref="Repeat"/> when left out.</param>
        internal static bool IsNews(string service, string reason, TimeSpan? again = null)
        {
            var now = Clock.GetTimestamp();
            lock (_reported)
            {
                // One that comes and goes is said once a minute, not each time it goes.
                if (_reported.TryGetValue((service, reason), out var last) && Clock.GetElapsedTime(last.Written, now) < (last.Over ? Repeat : again ?? Repeat))
                {
                    return false;
                }

                if (_reported.Count >= MaxReported) _reported.Clear();
                _reported[(service, reason)] = (now, false);
                return true;
            }
        }

        /// <summary>Whether this answer of a service ends a failure that was written.</summary>
        /// <param name="service">As it was given to <see cref="IsNews"/>.</param>
        internal static bool IsOver(string service)
        {
            lock (_reported)
            {
                var ended = _reported.Where(entry => !entry.Value.Over && entry.Key.Service == service).ToArray();
                foreach (var (key, value) in ended) _reported[key] = (value.Written, true);
                return ended.Length > 0;
            }
        }

        internal static void Clear()
        {
            lock (_reported) _reported.Clear();
        }
    }
}
