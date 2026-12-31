using System;
using System.Diagnostics.CodeAnalysis;
using System.Net.Sockets;
using Microsoft.AspNetCore.Http;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits
{
    /// <summary>
    /// How often one caller may do something in a while, for what costs others something: a line in a log everybody
    /// shares, a question to another service. The numbers are far above what a person does; they stop a loop.
    /// A caller is an account, or the address of a request without one (<see cref="AddressOf"/>).
    /// </summary>
    public sealed class CallerBudget
    {
        // More callers than this at once would only give the one that did nothing for longest a new start.
        private const int MostCallers = 4096;

        private readonly int _most;
        private readonly TimeSpan _window;
        private TimeProvider _clock;
        private BoundedMap<string, (long Start, int Used)> _use;
        private readonly CallerBudget? _together;

        /// <param name="most">How often.</param>
        /// <param name="window">In what time, from a caller's first use.</param>
        /// <param name="clock">The clock (tests have their own).</param>
        /// <param name="together">How often all callers together may, when that has an end too. Several times
        /// <paramref name="most"/>, so that no caller alone uses it up for the others.</param>
        public CallerBudget(int most, TimeSpan window, TimeProvider? clock = null, int? together = null)
        {
            if (together is { } all)
            {
                ArgumentOutOfRangeException.ThrowIfLessThan(all, 2 * most, nameof(together));
                _together = new CallerBudget(all, window, clock);
            }

            _most = most;
            _window = window;
            Clock = clock ?? TimeProvider.System;
        }

        /// <summary>The clock. Another one forgets every use: tests give the limits of the whole server their own.</summary>
        internal TimeProvider Clock
        {
            [MemberNotNull(nameof(_clock), nameof(_use))]
            set
            {
                _clock = value;
                _use = new BoundedMap<string, (long Start, int Used)>(MostCallers, _window, StringComparer.Ordinal, value);
                if (_together != null) _together.Clock = value;
            }
        }

        /// <summary>Counts one use.</summary>
        /// <param name="caller">The account or address.</param>
        /// <param name="retryAfter">When it was one too many: how long until the caller may again.</param>
        /// <param name="times">How many it counts for, where one use can cost many times another.</param>
        /// <returns>False when it was one too many.</returns>
        public bool TryUse(string caller, out TimeSpan retryAfter, int times = 1)
        {
            var allowed = false;
            var left = TimeSpan.Zero;
            _use.Update(caller, used =>
            {
                if (used.Used == 0 || _clock.GetElapsedTime(used.Start) >= _window) used = (_clock.GetTimestamp(), 0);
                allowed = used.Used + times <= _most;
                left = _window - _clock.GetElapsedTime(used.Start);
                return allowed ? (used.Start, used.Used + times) : used;
            });
            retryAfter = allowed ? TimeSpan.Zero : left;
            return allowed && (_together == null || _together.TryUse(string.Empty, out retryAfter, times));
        }

        /// <summary>
        /// Who asks, where nobody is signed in: the address of the request. An IPv6 one counts by its network, because
        /// one device has as many of those as it likes.
        /// </summary>
        /// <param name="request">The request.</param>
        /// <returns>The caller for <see cref="TryUse"/>.</returns>
        public static string AddressOf(HttpContext request)
        {
            if (request.Connection.RemoteIpAddress is not { } address) return string.Empty;
            if (address.IsIPv4MappedToIPv6) address = address.MapToIPv4();
            return address.AddressFamily == AddressFamily.InterNetworkV6 ? Convert.ToHexString(address.GetAddressBytes(), 0, 6) : address.ToString();
        }

        /// <summary>Forgets every use.</summary>
        public void Clear()
        {
            _use.Clear();
            _together?.Clear();
        }
    }
}
