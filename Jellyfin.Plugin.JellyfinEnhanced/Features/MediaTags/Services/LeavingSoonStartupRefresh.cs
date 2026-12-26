using System;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Hosting;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Microsoft.Extensions.DependencyInjection;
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
        private readonly IServiceProvider _services;
        private readonly Logger _logger;

        public LeavingSoonStartupRefresh(IServiceProvider services, Logger logger)
        {
            _services = services;
            _logger = logger;
        }

        /// <summary>How long after start the read waits, so the host and the library finish starting first.</summary>
        internal TimeSpan StartDelay { get; init; } = TimeSpan.FromSeconds(15);

        private TagCacheService Cache => _services.GetRequiredService<TagCacheService>();

        /// <summary>
        /// The tag cache's snapshot is read before anybody asks for tags. Making the cache reads what the rating, award and
        /// logo services keep on disk, which in a large library is most of a second: Jellyfin does not wait for that, and
        /// whoever needs the cache meanwhile gets it once it is complete.
        /// </summary>
        private void ReadAhead()
        {
            try { Cache.ReadAhead(); }
            catch (Exception ex) { _logger.Warning($"[TagCache] Could not be read ahead of its first use: {ex.Message}"); }
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            _ = OwnThread.Run(ReadAhead, stoppingToken);
            try
            {
                await Task.Delay(StartDelay, stoppingToken).ConfigureAwait(false);
                if (!LeavingSoonSources.Configured(JellyfinEnhanced.Instance?.Configuration)) return;
                await Cache.RefreshLeavingAsync(force: false, stoppingToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException) { }
            catch (Exception ex) { _logger.Warning($"[LeavingSoon] Refresh at start failed: {ex.Message}"); }
        }
    }
}
