using System.Collections.Generic;
using System.Net.Http;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr
{
    public class SonarrService(IHttpClientFactory httpClientFactory, Logger logger)
    {
        private sealed class Series
        {
            [JsonPropertyName("imdbId")]
            public string? ImdbId { get; set; }

            [JsonPropertyName("tags")]
            public List<int> Tags { get; set; } = [];
        }

        /// <returns>The tags of the series that have an IMDb id, by that id, or null when Sonarr could not be read
        /// (see <see cref="ArrTagReader"/>).</returns>
        public async Task<Dictionary<string, List<string>>?> GetSeriesTagsByImdbId(string sonarrUrl, string apiKey, CancellationToken ct = default)
        {
            var tagged = await new ArrTagReader(httpClientFactory, logger)
                .ReadAsync<Series>("Sonarr", sonarrUrl, apiKey, "series", series => series.Tags, ct).ConfigureAwait(false);
            if (tagged == null) return null;

            var result = new Dictionary<string, List<string>>();
            foreach (var (series, tags) in tagged)
            {
                if (!string.IsNullOrEmpty(series.ImdbId)) result[series.ImdbId] = tags;
            }

            logger.Info($"[ArrTags] Mapped tags for {result.Count} series");
            return result;
        }
    }
}
