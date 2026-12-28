using System;
using System.Globalization;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.Hosting;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Admin.Services
{
    /// <summary>
    /// Drives the daily maintenance window (MaintenanceScheduleEnabled / Start / End) and expires
    /// timed manual windows. A plain 30-second timer rather than an IScheduledTask: Jellyfin logs
    /// every scheduled-task run at Info level, which would spam the log twice a minute for what
    /// is almost always a no-op tick.
    ///
    /// Rules per tick:
    ///   - an active window whose EndsAt has passed is disabled (manual or scheduled);
    ///   - schedule off  + active scheduled window  -> disable (this is how an admin ends a window early);
    ///   - schedule on   + inside the window        -> enable as "schedule" unless a manual window is
    ///                                                 already active (manual always wins), or the
    ///                                                 stored choice of users cannot be read;
    ///   - schedule on   + outside the window       -> disable only if the active window is scheduled.
    /// Times are server-local, so a window of 22:00-06:00 crosses midnight as expected. In the night the server's clock is
    /// changed, a time it shows twice is meant the first time, and one it skips is meant when it jumps.
    /// </summary>
    public sealed class MaintenanceScheduleService : IHostedService, IDisposable
    {
        private static readonly TimeSpan TickInterval = TimeSpan.FromSeconds(30);

        private readonly MaintenanceModeService _maintenance;
        private readonly Logger _logger;
        private Timer? _timer;
        private int _ticking;
        private string? _lastInvalidWindowWarned;
        private string? _lastInvalidUsersReported;

        public MaintenanceScheduleService(MaintenanceModeService maintenance, Logger logger)
        {
            _maintenance = maintenance;
            _logger = logger;
        }

        public Task StartAsync(CancellationToken cancellationToken)
        {
            _timer = new Timer(_ => _ = TickAsync(), null, TimeSpan.FromSeconds(15), TickInterval);
            return Task.CompletedTask;
        }

        public Task StopAsync(CancellationToken cancellationToken)
        {
            _timer?.Change(Timeout.Infinite, Timeout.Infinite);
            return Task.CompletedTask;
        }

        public void Dispose() => _timer?.Dispose();

        private async Task TickAsync()
        {
            // Skip a tick that overlaps a slow one (user policy updates can take a moment).
            if (Interlocked.Exchange(ref _ticking, 1) == 1) return;
            try
            {
                var cfg = JellyfinEnhanced.Instance?.Configuration;
                if (cfg == null || cfg.IsStandIn) return; // Whether there is a schedule is unknown: a window stays as it is.

                var state = await _maintenance.ExpireIfDueAsync().ConfigureAwait(false);

                if (!cfg.MaintenanceScheduleEnabled)
                {
                    if (state.IsActive && state.Source == "schedule")
                    {
                        await _maintenance.DisableScheduledWindowAsync("Schedule turned off").ConfigureAwait(false);
                    }
                    return;
                }

                if (!TryParseWindow(cfg.MaintenanceScheduleStart, cfg.MaintenanceScheduleEnd, out var start, out var end))
                {
                    var key = $"{cfg.MaintenanceScheduleStart}-{cfg.MaintenanceScheduleEnd}";
                    if (_lastInvalidWindowWarned != key)
                    {
                        _lastInvalidWindowWarned = key;
                        _logger.Warning($"[Maintenance] Scheduled window '{key}' is invalid (expected HH:mm-HH:mm with different times) - schedule ignored.");
                    }
                    return;
                }

                var window = CurrentWindow(start, end, DateTime.UtcNow, TimeZoneInfo.Local);
                if (window == null)
                {
                    if (state.IsActive && state.Source == "schedule")
                    {
                        await _maintenance.DisableScheduledWindowAsync("Scheduled window ended").ConfigureAwait(false);
                    }
                    return;
                }

                // A manual window (toggle or API) takes precedence over the schedule.
                if (state.IsActive && state.Source != "schedule") return;

                if (!MaintenanceModeService.TryParseAffectedUsersSetting(cfg.MaintenanceModeAffectedUsers, out var affectedUserIds))
                {
                    if (_lastInvalidUsersReported != cfg.MaintenanceModeAffectedUsers)
                    {
                        _lastInvalidUsersReported = cfg.MaintenanceModeAffectedUsers;
                        _logger.Error("[Maintenance] The stored choice of affected users cannot be read, so the scheduled window does not start. Choose the users again under Admin, Maintenance Mode.");
                    }
                    return;
                }

                var started = await _maintenance.EnableScheduledAsync(
                    cfg.MaintenanceScheduleMessage,
                    cfg.MaintenanceScheduleNotificationMessage,
                    string.IsNullOrWhiteSpace(cfg.MaintenanceScheduleAction) ? "none" : cfg.MaintenanceScheduleAction,
                    affectedUserIds,
                    window.Value.End).ConfigureAwait(false);

                if (started)
                {
                    _logger.Info($"[Maintenance] Scheduled window started ({window.Value.Start.ToLocalTime():HH:mm} - {window.Value.End.ToLocalTime():HH:mm} server time).");
                    var text = FirstNonBlank(cfg.MaintenanceScheduleNotificationMessage, cfg.MaintenanceScheduleMessage, MaintenanceModeService.DefaultNotificationText);
                    var result = await _maintenance.BroadcastAsync(MaintenanceModeService.DefaultHeader, text, 30000, string.Empty).ConfigureAwait(false);
                    _logger.Info($"[Maintenance] Window-start notification sent to {result.Sent} session(s), skipped {result.Skipped}.");
                }
            }
            catch (Exception ex)
            {
                _logger.Warning($"[Maintenance] Schedule tick failed: {ex.Message}");
            }
            finally
            {
                Interlocked.Exchange(ref _ticking, 0);
            }
        }

        /// <summary>Parses "HH:mm" start/end; false when either is malformed or they are equal.</summary>
        public static bool TryParseWindow(string? startText, string? endText, out TimeSpan start, out TimeSpan end)
        {
            start = end = TimeSpan.Zero;
            if (!TimeSpan.TryParseExact((startText ?? string.Empty).Trim(), @"h\:mm", CultureInfo.InvariantCulture, out start)) return false;
            if (!TimeSpan.TryParseExact((endText ?? string.Empty).Trim(), @"h\:mm", CultureInfo.InvariantCulture, out end)) return false;
            return start != end;
        }

        /// <summary>
        /// The occurrence of the daily window that contains <paramref name="nowUtc"/>, in UTC, or null when
        /// outside it. Checks today's and yesterday's start so a window crossing midnight is found
        /// after 00:00 as well.
        /// </summary>
        /// <param name="start">When it starts, on the clock of <paramref name="zone"/>.</param>
        /// <param name="end">When it ends, on that clock.</param>
        /// <param name="nowUtc">Now.</param>
        /// <param name="zone">The server's time zone.</param>
        /// <returns>The window's start and end.</returns>
        public static (DateTime Start, DateTime End)? CurrentWindow(TimeSpan start, TimeSpan end, DateTime nowUtc, TimeZoneInfo zone)
        {
            var today = TimeZoneInfo.ConvertTimeFromUtc(nowUtc, zone).Date;
            for (var dayOffset = 0; dayOffset >= -1; dayOffset--)
            {
                var day = today.AddDays(dayOffset);
                var windowStart = MomentOf(day + start, zone);
                var windowEnd = MomentOf((end > start ? day : day.AddDays(1)) + end, zone);
                if (nowUtc >= windowStart && nowUtc < windowEnd) return (windowStart, windowEnd);
            }
            return null;
        }

        // When a clock shows this time: the first time where it is put back, and when it jumps where it skips the time.
        // Goes by the offsets of the days around it: Dublin and Casablanca have their summer time the other way round.
        private static DateTime MomentOf(DateTime local, TimeZoneInfo zone)
        {
            var utc = DateTime.SpecifyKind(local, DateTimeKind.Utc);
            TimeSpan before = zone.GetUtcOffset(utc.AddDays(-1)), after = zone.GetUtcOffset(utc.AddDays(1));
            if (zone.GetUtcOffset(utc - before) == before) return utc - before;
            var moment = utc - after;
            while (zone.GetUtcOffset(moment) == before) moment = moment.AddMinutes(1);
            return moment;
        }

        private static string FirstNonBlank(params string?[] values)
        {
            foreach (var v in values)
            {
                if (!string.IsNullOrWhiteSpace(v)) return v.Trim();
            }
            return string.Empty;
        }
    }
}
