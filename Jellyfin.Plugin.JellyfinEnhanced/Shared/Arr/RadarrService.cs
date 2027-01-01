using System.Collections.Generic;
using System.Net.Http;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr
{
    public class RadarrService(IHttpClientFactory httpClientFactory, Logger logger)
    {
        private sealed class Movie
        {
            [JsonPropertyName("tmdbId")]
            public int TmdbId { get; set; }

            [JsonPropertyName("tags")]
            public List<int> Tags { get; set; } = [];
        }

        /// <returns>The tags of the movies that have a TMDB id, by that id, or null when Radarr could not be read
        /// (see <see cref="ArrTagReader"/>).</returns>
        public async Task<Dictionary<int, List<string>>?> GetMovieTagsByTmdbId(string radarrUrl, string apiKey, CancellationToken ct = default)
        {
            var tagged = await new ArrTagReader(httpClientFactory, logger)
                .ReadAsync<Movie>("Radarr", radarrUrl, apiKey, "movie", movie => movie.Tags, ct).ConfigureAwait(false);
            if (tagged == null) return null;

            var result = new Dictionary<int, List<string>>();
            foreach (var (movie, tags) in tagged)
            {
                if (movie.TmdbId > 0) result[movie.TmdbId] = tags;
            }

            logger.Info($"[ArrTags] Mapped tags for {result.Count} movies");
            return result;
        }
    }
}
