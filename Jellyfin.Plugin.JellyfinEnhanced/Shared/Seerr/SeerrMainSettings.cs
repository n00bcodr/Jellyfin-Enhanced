using System;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    /// <summary>
    /// What Seerr's own main settings say to JE's dialogs. They are the same for everybody and change by an administrator's
    /// hand only, so one read serves every caller for as long as Seerr's other answers are kept.
    /// </summary>
    /// <param name="PartialRequests">Whether single seasons can be requested.</param>
    /// <param name="SpecialEpisodes">Whether the specials can be requested.</param>
    /// <param name="StreamingRegion">Seerr's streaming region for everybody, or null when it has none.</param>
    internal sealed record SeerrMainSettings(bool PartialRequests, bool SpecialEpisodes, string? StreamingRegion)
    {
        private static readonly Arr.SharedRead<SeerrMainSettings> Kept = new(16);

        /// <summary>The settings of the Seerr at one address.</summary>
        /// <param name="httpClient">The Seerr client.</param>
        /// <param name="url">The address.</param>
        /// <param name="config">The API key, and whether and for how long Seerr's answers are kept.</param>
        /// <param name="aborted">Stops waiting.</param>
        /// <param name="anew">Only what Seerr says now will do.</param>
        /// <returns>The settings. Throws when Seerr did not give them; what was read before is then given until its time is over.</returns>
        internal static Task<SeerrMainSettings> ReadAsync(HttpClient httpClient, string url, Configuration.PluginConfiguration config, CancellationToken aborted, bool anew = false)
        {
            var apiKey = config.JellyseerrApiKey;
            var keepFor = KeepFor(config);
            return Kept.GetAsync(SeerrCaches.SourceOf(url, apiKey), _ => keepFor, async () =>
            {
                var (body, error) = await GetAsync(httpClient, url + "/api/v1/settings/main", apiKey, "partialRequestsEnabled").ConfigureAwait(false);
                return body != null ? Parse(body) : throw new HttpRequestException($"code={error?.Code} status={error?.HttpStatus} cf-ray={error?.CfRay} — {error?.Message}");
            }, aborted, anew);
        }

        /// <summary>How long what Seerr says about its settings is kept: as long as its other answers, or not at all.</summary>
        internal static TimeSpan KeepFor(Configuration.PluginConfiguration config) => config.JellyseerrDisableCache ? TimeSpan.Zero : SeerrCaches.GetResponseCacheTtl();

        /// <summary>Forgets every answer: the Seerr settings were saved.</summary>
        internal static void Forget() => Kept.Clear();

        /// <summary>One of Seerr's settings documents, known by a field it <paramref name="always"/> has, or why Seerr did not give it.</summary>
        internal static async Task<(string? Body, SeerrError? Error)> GetAsync(HttpClient httpClient, string requestUri, string apiKey, string always)
        {
            using var request = SeerrHttpHelper.BuildRequest(HttpMethod.Get, requestUri, apiKey);
            using var response = await httpClient.SendAsync(request).ConfigureAwait(false);
            return await SeerrHttpHelper.ReadDocumentAsync(response, requestUri, always).ConfigureAwait(false);
        }

        /// <summary>The streaming region of a settings document, the server's or an account's; null when none is set.</summary>
        internal static string? RegionOf(string body)
        {
            using var settings = JsonDocument.Parse(body);
            return RegionOf(settings.RootElement);
        }

        private static string? RegionOf(JsonElement settings)
        {
            if (settings.ValueKind != JsonValueKind.Object || !settings.TryGetProperty("streamingRegion", out var region) || region.ValueKind != JsonValueKind.String) return null;
            var code = region.GetString()?.Trim().ToUpperInvariant();
            return Tmdb.WatchProvidersBatch.IsValidRegion(code) ? code : null;
        }

        private static SeerrMainSettings Parse(string body)
        {
            using var settings = JsonDocument.Parse(body);
            bool On(string name) => settings.RootElement.TryGetProperty(name, out var value) && value.GetBoolean();
            return new SeerrMainSettings(On("partialRequestsEnabled"), On("enableSpecialEpisodes"), RegionOf(settings.RootElement));
        }
    }
}
