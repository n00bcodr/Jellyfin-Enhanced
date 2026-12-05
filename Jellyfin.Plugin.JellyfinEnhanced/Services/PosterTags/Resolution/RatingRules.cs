using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Model;

namespace Jellyfin.Plugin.JellyfinEnhanced.Services.PosterTags.Resolution
{
    /// <summary>
    /// Port of the server-cache path of <c>js/tags/ratingtags.js</c> (critic tomato and community
    /// star chips, item-type scope switches) and of <c>js/tags/userreviewtags.js</c> (the
    /// person_heart chip with the average of this server's user reviews).
    /// </summary>
    internal static class RatingRules
    {
        /// <summary>Critic scores below this are "rotten".</summary>
        public const int FreshThreshold = 60;

        /// <summary>Shown instead of a zero community rating, and for a missing user-review average.</summary>
        public const string Dash = "\u2014";

        /// <summary>
        /// The configured source chips, filtered by minimum score. Legacy documents retain
        /// the critic/community include switches and their original ordering. Empty when none is left;
        /// the web then creates no rating container of its own.
        /// </summary>
        public static List<PosterTag> ResolveScores(TagCacheEntry entry, PosterTagSettings settings)
        {
            var tags = new List<PosterTag>();
            var sources = settings.RatingTagsSources ?? new[] { "critic", "community" };
            foreach (var id in sources)
            {
                if (settings.RatingTagsSources == null && ((id == "community" && !settings.RatingTagsShowCommunity) || (id == "critic" && !settings.RatingTagsShowCritic))) continue;
                double? raw = id == "community" ? entry.CommunityRating : id == "critic" ? entry.CriticRating : entry.Ratings?.Get(id);
                if (raw is not { } value || !double.IsFinite(value)) continue;
                // Legacy DTOs are floats; JS receives their shortest decimal JSON, then formats
                // community to one decimal / critic to a percent before the shared source helper.
                if (id == "community" && entry.CommunityRating is { } community)
                    value = double.Parse(JsText.ToFixed(JsText.FloatAsJsNumber(community), 1), CultureInfo.InvariantCulture);
                if (id == "critic" && entry.CriticRating is { } critic)
                    value = JsText.MathRound(JsText.FloatAsJsNumber(critic));
                var maximum = id is "community" or "imdb" or "myAnimeList" or "metacriticUser" ? 10 : id == "letterboxd" ? 5 : id == "rogerEbert" ? 4 : 100;
                value = Math.Clamp(value, 0, maximum);
                var score = value * 10 / maximum;
                if (score < settings.RatingTagsMinScore) continue;
                // Exact zero is the legacy unrated sentinel, including negative zero.
                var text = id == "community" && value.Equals(0d) ? Dash
                    : settings.RatingScales?.Format(id, value, maximum) is { } scaled ? scaled
                    : maximum <= 10 ? JsText.ToFixed(value, 1)
                    : JsText.MathRound(value).ToString(CultureInfo.InvariantCulture) + (id == "metacritic" ? "" : "%");
                if (!Enum.TryParse<PosterRatingSource>(id, true, out var source)) continue;
                tags.Add(new RatingTag(source, ScoreNumbers.Localize(text, settings.StatusCulture), value >= FreshThreshold,
                    settings.RatingTagsColorByScore ? ScoreColor(score) : null, settings.RatingTagsCompact && source is not (PosterRatingSource.Community or PosterRatingSource.Critic)));
            }

            return tags;
        }

        /// <summary>Same red/amber/green interpolation as the web source renderer.</summary>
        public static string ScoreColor(double score)
        {
            if (score < 5) return "#ef5350";
            if (score >= 7.5) return "#66bb6a";
            var t = (score - 5) / 2.5;
            return $"#{(int)Math.Floor(255 - 153 * t + .5):x2}{(int)Math.Floor(179 + 8 * t + .5):x2}{(int)Math.Floor(106 * t + .5):x2}";
        }

        /// <summary>
        /// Whether rating tags are switched off for this card type (Movie, Series, Season and Episode
        /// have switches; every other type is never excluded). The home-row switches (Continue
        /// Watching, Next Up) need the row the card sits in and cannot be applied to an image.
        /// </summary>
        public static bool IsExcludedByScope(string? itemType, PosterTagSettings settings) => itemType switch
        {
            "Movie" => !settings.RatingTagsOnMovies,
            "Series" => !settings.RatingTagsOnSeries,
            "Season" => !settings.RatingTagsOnSeasons,
            "Episode" => !settings.RatingTagsOnEpisodes,
            _ => false,
        };

        /// <summary>
        /// The user-review chip, or null when the web shows none: an entry with a review key (a movie or
        /// series with a TMDB id, a season or episode with its series' TMDB id and its numbers).
        /// </summary>
        /// <param name="entry">The tag-cache entry.</param>
        /// <param name="settings">Effective settings.</param>
        /// <param name="average">Viewer-visible average review rating (1-5), or null when none.</param>
        public static RatingTag? ResolveUserReview(TagCacheEntry entry, PosterTagSettings settings, double? average)
        {
            if (!settings.UserReviewChipEnabled) return null;
            if (PosterTagReviewRatings.ReviewKey(entry) == null) return null;
            if (average is null || double.IsNaN(average.Value) || double.IsInfinity(average.Value))
            {
                return settings.ShowUserRatingDash ? new RatingTag(PosterRatingSource.UserReview, Dash, false) : null;
            }

            // The 1-5 average shown out of ten: "8" for whole numbers, else one decimal.
            var raw = average.Value * 2;
            var text = Math.Floor(raw) == raw && Math.Abs(raw) < 1e21
                ? ((decimal)raw).ToString(CultureInfo.InvariantCulture)
                : JsText.ToFixed(raw, 1);
            return new RatingTag(PosterRatingSource.UserReview, ScoreNumbers.Localize(text, settings.StatusCulture), false);
        }
    }

    /// <summary>
    /// The administrator's MDBList scales applied to poster source chips
    /// (<c>MdblistRatingsScaleOnPosters</c>). Port of <c>posterScales</c> in <c>js/tags/rating-sources.js</c>.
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
