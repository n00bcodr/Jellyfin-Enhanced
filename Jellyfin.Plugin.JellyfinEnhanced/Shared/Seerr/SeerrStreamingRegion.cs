using System;
using System.IO;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    /// <summary>
    /// The streaming region Seerr itself shows watch providers for (upstream e550fe19 made it one method, read by the
    /// Seerr streaming-region route and by the Requests page's release dates).
    /// </summary>
    public static class SeerrStreamingRegion
    {
        /// <summary>
        /// The user's Seerr "Streaming Region": their own (<paramref name="seerrUserId"/>), else Seerr's global one, else US
        /// (what Seerr itself falls back to). Both values are null when no configured Seerr URL can be read. Throws
        /// <see cref="OperationCanceledException"/> only when <paramref name="aborted"/> is cancelled.
        /// </summary>
        /// <returns>The region and where it came from: <c>user</c>, <c>seerr</c> or <c>default</c>.</returns>
        public static async Task<(string? Region, string? Source)> ReadAsync(
            Configuration.PluginConfiguration config, HttpClient httpClient, int? seerrUserId, Logger logger, CancellationToken aborted)
        {
            // (reachable, region): region is null when Seerr answered but has none set.
            async Task<(bool Ok, string? Region)> ReadRegionAsync(string baseUrl, string path)
            {
                var requestUri = $"{baseUrl.TrimEnd('/')}{path}";
                using var request = SeerrHttpHelper.BuildRequest(HttpMethod.Get, requestUri, config.JellyseerrApiKey);
                using var response = await httpClient.SendAsync(request, aborted).ConfigureAwait(false);
                var (body, error) = await SeerrHttpHelper.ReadResponseAsync(response, requestUri).ConfigureAwait(false);
                if (error != null || body == null)
                {
                    return (false, null);
                }

                using var doc = JsonDocument.Parse(body);
                if (doc.RootElement.ValueKind == JsonValueKind.Object
                    && doc.RootElement.TryGetProperty("streamingRegion", out var el) && el.ValueKind == JsonValueKind.String)
                {
                    var code = el.GetString()?.Trim().ToUpperInvariant();
                    return (true, Tmdb.WatchProvidersBatch.IsValidRegion(code) ? code : null);
                }

                return (true, null);
            }

            foreach (var url in (config.JellyseerrUrls ?? string.Empty).Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries))
            {
                try
                {
                    var trimmed = url.Trim();
                    if (seerrUserId != null)
                    {
                        var own = await ReadRegionAsync(trimmed, $"/api/v1/user/{seerrUserId}/settings/main").ConfigureAwait(false);
                        if (own.Region != null)
                        {
                            return (own.Region, "user");
                        }
                    }

                    var global = await ReadRegionAsync(trimmed, "/api/v1/settings/main").ConfigureAwait(false);
                    if (!global.Ok)
                    {
                        continue;
                    }

                    // Seerr itself shows US when neither the user nor the server sets one.
                    return global.Region != null ? (global.Region, "seerr") : ("US", "default");
                }
                catch (Exception ex) when (!aborted.IsCancellationRequested)
                {
                    logger.Warning($"Could not read the Seerr streaming region from a Seerr URL: {ex.Message}");
                }
            }

            return (null, null);
        }
    }
}
