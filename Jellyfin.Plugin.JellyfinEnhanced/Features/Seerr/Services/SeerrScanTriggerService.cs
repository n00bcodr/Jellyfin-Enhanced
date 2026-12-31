using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Controller.Library;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services
{
    // Debounced bridge from Jellyfin's library ItemAdded event to Seerr's
    // /api/v1/settings/jobs/jellyfin-recently-added-scan/run endpoint, so admins can
    // disable Seerr's 5-minute cron and have the scan run only when Jellyfin actually
    // ingests new content.
    public class SeerrScanTriggerService : IDisposable
    {
        private const string ScanJobId = "jellyfin-recently-added-scan";
        private const int MinDebounceSeconds = 5;
        private const int MaxDebounceSeconds = 3600;

        private readonly ILibraryManager _libraryManager;
        private readonly IHttpClientFactory _httpClientFactory;
        private readonly Logger _logger;

        private readonly object _stateLock = new();
        private readonly Timer _debounceTimer;
        private int _pendingCount;
        private bool _subscribed;
        private bool _disposed;

        public SeerrScanTriggerService(
            ILibraryManager libraryManager,
            IHttpClientFactory httpClientFactory,
            Logger logger)
        {
            _libraryManager = libraryManager;
            _httpClientFactory = httpClientFactory;
            _logger = logger;
            _debounceTimer = new Timer(OnDebounceElapsed, null, Timeout.Infinite, Timeout.Infinite);
        }

        public void Initialize()
        {
            // Always subscribe; the per-event handler re-checks config at fire time so
            // an admin toggling the feature on doesn't require a Jellyfin restart.
            // Mirrors the WatchlistMonitor pattern.
            lock (_stateLock)
            {
                if (_subscribed) return;
                _libraryManager.ItemAdded += OnItemAdded;
                _subscribed = true;
            }
            _logger.Debug("[SeerrScan] Subscribed to library ItemAdded events");
        }

        private void OnItemAdded(object? sender, ItemChangeEventArgs e)
        {
            // Fires synchronously on Jellyfin's library-scan thread — only cheap config/kind
            // checks then a counter bump + debounce-timer reset here; the Seerr HTTP POST runs off the
            // timer thread.
            try
            {
                if (JellyfinEnhanced.Instance?.Configuration is not PluginConfiguration config) return;
                if (!config.TriggerSeerrScanOnItemAdded) return;
                if (!config.JellyseerrEnabled) return;

                // Seerr's recently-added scan only inspects movies and series (and crawls
                // their seasons/episodes itself). Filtering on the parent kinds avoids
                // triggering on metadata noise (BoxSet, Folder, Audio, Photo, etc).
                var kind = e.Item?.GetBaseItemKind();
                if (kind != BaseItemKind.Movie
                    && kind != BaseItemKind.Series
                    && kind != BaseItemKind.Season
                    && kind != BaseItemKind.Episode)
                {
                    return;
                }

                var debounce = ClampDebounceSeconds(config.SeerrScanDebounceSeconds);
                lock (_stateLock)
                {
                    if (_disposed) return;
                    _pendingCount++;
                    // Reset the timer on every event — the actual POST runs `debounce`
                    // seconds after the LAST event in the burst.
                    _debounceTimer.Change(TimeSpan.FromSeconds(debounce), Timeout.InfiniteTimeSpan);
                }
            }
            catch (Exception ex)
            {
                _logger.Warning($"[SeerrScan] OnItemAdded handler threw: {ex.Message}");
            }
        }

        private void OnDebounceElapsed(object? state)
        {
            int batchSize;
            lock (_stateLock)
            {
                if (_disposed) return;
                batchSize = Interlocked.Exchange(ref _pendingCount, 0);
            }
            if (batchSize <= 0) return;

            // Fire-and-forget; the timer thread should not block on HTTP.
            _ = DispatchAsync(batchSize);
        }

        private async Task DispatchAsync(int batchSize)
        {
            try
            {
                if (JellyfinEnhanced.Instance?.Configuration is not PluginConfiguration config)
                {
                    _logger.Warning("[SeerrScan] Cannot dispatch: plugin configuration is null");
                    return;
                }

                // Switched off while the items were counted.
                if (!config.JellyseerrEnabled || !config.TriggerSeerrScanOnItemAdded) return;

                var apiKey = config.JellyseerrApiKey;
                var urls = Shared.Seerr.SeerrAddresses.Parse(config.JellyseerrUrls, Shared.Seerr.SeerrAddressSeparators.Lines);
                if (urls.Length == 0 || string.IsNullOrEmpty(apiKey))
                {
                    _logger.Warning("[SeerrScan] Cannot dispatch: Seerr URL(s) or API key not configured");
                    return;
                }

                foreach (var url in urls)
                {
                    var failure = await PostScanTrigger(url, apiKey).ConfigureAwait(false);
                    if (failure == null)
                    {
                        _logger.Info($"[SeerrScan] Triggered Seerr recently-added scan after {batchSize} library item(s) — {url}");
                    }
                    else
                    {
                        _logger.Warning($"[SeerrScan] Trigger failed for {url}: {failure}");
                    }
                }
            }
            catch (Exception ex)
            {
                _logger.Error($"[SeerrScan] Dispatch threw: {ex.Message}");
            }
        }

        // Starts the scan at one address. Null when Seerr took it, else what went wrong, for the log.
        private async Task<string?> PostScanTrigger(string url, string apiKey)
        {
            var endpoint = $"{url}/api/v1/settings/jobs/{ScanJobId}/run";
            try
            {
                var http = Shared.Seerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
                http.Timeout = TimeSpan.FromSeconds(15);
                using var request = Shared.Seerr.SeerrHttpHelper.BuildRequest(
                    HttpMethod.Post, endpoint, apiKey, bodyJson: "{}");

                using var response = await http.SendAsync(request).ConfigureAwait(false);
                // Not the status alone: a proxy's login page is a 200 too.
                var (_, error) = await Shared.Seerr.SeerrHttpHelper.ReadDocumentAsync(response, endpoint, "id").ConfigureAwait(false);
                return error == null ? null : $"HTTP {error.HttpStatus} — {Truncate(error.Message, 256)}";
            }
            catch (Exception ex)
            {
                return $"HTTP 0 — {ex.Message}";
            }
        }

        private static int ClampDebounceSeconds(int requested)
        {
            if (requested < MinDebounceSeconds) return MinDebounceSeconds;
            if (requested > MaxDebounceSeconds) return MaxDebounceSeconds;
            return requested;
        }

        private static string Truncate(string s, int max)
        {
            if (string.IsNullOrEmpty(s)) return string.Empty;
            return s.Length <= max ? s : s.Substring(0, max) + "…";
        }

        public void Dispose()
        {
            lock (_stateLock)
            {
                if (_disposed) return;
                _disposed = true;
                if (_subscribed)
                {
                    _libraryManager.ItemAdded -= OnItemAdded;
                    _subscribed = false;
                }
                _debounceTimer.Dispose();
            }
            GC.SuppressFinalize(this);
        }
    }
}
