using System;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Microsoft.Extensions.Hosting;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// Reads the Leaving soon facts once shortly after start (upstream b3f4c2ba). A snapshot saved by an older layout
    /// (or for another source) is dropped on load, and until a refresh the page, badges and rows would be empty, because
    /// the hourly task only runs on its own timer. A refresh that is not due (same source, interval not passed) does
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

        /// <summary>How long after start the read waits, so the host and the library finish starting first.</summary>
        internal TimeSpan StartDelay { get; init; } = TimeSpan.FromSeconds(15);

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            try
            {
                await Task.Delay(StartDelay, stoppingToken).ConfigureAwait(false);
                if (!LeavingSoonSources.Configured(JellyfinEnhanced.Instance?.Configuration)) return;
                await _cache.RefreshLeavingAsync(force: false, stoppingToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException) { }
            catch (Exception ex) { _logger.Warning($"[LeavingSoon] Refresh at start failed: {ex.Message}"); }
        }
    }
}
