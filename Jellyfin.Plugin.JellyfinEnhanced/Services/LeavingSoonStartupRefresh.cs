using System;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.Hosting;

namespace Jellyfin.Plugin.JellyfinEnhanced.Services
{
    /// <summary>
    /// Reads the Leaving soon facts once shortly after start. A snapshot saved by an older layout (or for another
    /// source) is dropped on load, and until a refresh the page, badges and rows would be empty, because the
    /// hourly task only runs on its own timer. A refresh that is not due (same source, interval not passed) does
    /// nothing, so a normal restart costs no request.
    /// </summary>
    public sealed class LeavingSoonStartupRefresh : BackgroundService
    {
        private readonly TagCacheService _cache;
        private readonly Logger _logger;

        public LeavingSoonStartupRefresh(TagCacheService cache, Logger logger)
        {
            _cache = cache;
            _logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            try
            {
                // Let the host and the library finish starting first.
                await Task.Delay(TimeSpan.FromSeconds(15), stoppingToken).ConfigureAwait(false);
                if (!LeavingSoonService.Configured(JellyfinEnhanced.Instance?.Configuration)) return;
                await _cache.RefreshLeavingAsync(force: false, stoppingToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException) { }
            catch (Exception ex) { _logger.Warning($"[LeavingSoon] Refresh at start failed: {ex.Message}"); }
        }
    }
}
