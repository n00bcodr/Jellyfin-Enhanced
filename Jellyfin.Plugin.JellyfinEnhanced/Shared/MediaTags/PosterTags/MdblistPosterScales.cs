using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags.Resolution;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags
{
    /// <summary>
    /// The administrator's MDBList scales applied to poster source chips (<c>MdblistRatingsScaleOnPosters</c>,
    /// upstream 1ea8f8c2). Port of <c>posterScales</c> in the client's rating-sources module.
    /// </summary>
    public sealed class MdblistPosterScales
    {
        // Poster source id, MDBList source key, source-native maximum.
        private static readonly (string Id, string Key, int Native)[] Sources =
        {
            ("imdb", "imdb", 10), ("tmdb", "tmdb", 100), ("rtCritic", "tomatoes", 100), ("rtAudience", "popcorn", 100),
            ("metacritic", "metacritic", 100), ("letterboxd", "letterboxd", 5), ("trakt", "trakt", 100),
            ("myAnimeList", "myanimelist", 10), ("metacriticUser", "metacriticuser", 10),
            ("rogerEbert", "rogerebert", 4), ("mdblist", "master", 100),
        };

        private readonly Dictionary<string, int> _maximums;
        private readonly bool _percent;

        private MdblistPosterScales(Dictionary<string, int> maximums, bool percent)
        {
            _maximums = maximums;
            _percent = percent;
            Key = string.Join(",", Sources.Select(s => _maximums.TryGetValue(s.Id, out var max) ? max.ToString(CultureInfo.InvariantCulture) : "-"))
                + (percent ? "%" : string.Empty);
        }

        /// <summary>Canonical form of the effective scales, for the image digest.</summary>
        public string Key { get; }

        /// <summary>The effective scales, or null when posters keep their own formats.</summary>
        public static MdblistPosterScales? For(PluginConfiguration config)
        {
            if (!config.MdblistRatingsScaleOnPosters) return null;
            var own = new Dictionary<string, int>(StringComparer.Ordinal);
            foreach (var pair in (config.MdblistRatingsSourceScales ?? string.Empty).Split(','))
            {
                var parts = pair.Split(':');
                if (parts.Length < 2) continue;
                var value = parts[1].Trim();
                if (value is "100" or "10" or "5") own[parts[0].Trim().ToLowerInvariant()] = int.Parse(value, CultureInfo.InvariantCulture);
            }

            var maximums = new Dictionary<string, int>(StringComparer.Ordinal);
            foreach (var (id, key, native) in Sources)
            {
                if (own.TryGetValue(key, out var chosen)) maximums[id] = chosen;
                else if (id != "rogerEbert") maximums[id] = config.MdblistRatingsScale switch { "source" => native, "10" => 10, "5" => 5, _ => 100 };
            }

            return new MdblistPosterScales(maximums, config.MdblistRatingsShowPercentSymbol);
        }

        /// <summary>A native-unit score on the chosen scale, or null for a source left as it is.</summary>
        public string? Format(string id, double value, int nativeMaximum)
        {
            if (!_maximums.TryGetValue(id, out var max)) return null;
            var normalized = Math.Round(value * 100 / nativeMaximum, 6);
            return max == 100
                ? JsText.MathRound(normalized).ToString(CultureInfo.InvariantCulture) + (_percent ? "%" : string.Empty)
                : JsText.ToFixed(normalized * max / 100, 1);
        }
    }
}
