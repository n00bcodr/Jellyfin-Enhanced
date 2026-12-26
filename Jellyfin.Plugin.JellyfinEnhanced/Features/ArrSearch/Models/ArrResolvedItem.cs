namespace Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Models;

public enum ArrMediaKind { Unknown, Movie, Series, Season, Episode }

/// <param name="EpisodeTvdbId">Preferred episode match; season and episode numbers are the fallback.</param>
public sealed record ArrResolvedItem(
    Guid ItemId,
    ArrMediaKind Kind,
    string? Name = null,
    int? TmdbId = null,
    int? SeriesTvdbId = null,
    int? EpisodeTvdbId = null,
    int? SeasonNumber = null,
    int? EpisodeNumber = null,
    int? SeriesTmdbId = null,
    string? SeriesImdbId = null,
    int? EpisodeNumberEnd = null,
    string? SeriesName = null,
    Guid? SeriesItemId = null)
{
    public bool IsRadarr => Kind == ArrMediaKind.Movie;
    public bool IsSonarr => Kind is ArrMediaKind.Series or ArrMediaKind.Season or ArrMediaKind.Episode;
    public string Service => IsRadarr ? "radarr" : "sonarr";
    internal string ServiceLabel => IsRadarr ? "Radarr" : "Sonarr";
    internal bool CanAdd => Kind is ArrMediaKind.Movie or ArrMediaKind.Series;
    internal bool SupportsInteractive => Kind is ArrMediaKind.Movie or ArrMediaKind.Season or ArrMediaKind.Episode;

    public bool HasArrIdentity => Kind switch
    {
        ArrMediaKind.Movie => TmdbId > 0,
        ArrMediaKind.Series => HasSeriesIdentity,
        ArrMediaKind.Season => HasSeriesIdentity && SeasonNumber >= 0,
        ArrMediaKind.Episode => HasSeriesIdentity && SeasonNumber >= 0 && EpisodeNumber > 0,
        _ => false
    };

    internal bool IncludesEpisodeNumber(int? season, int? episode) =>
        season.HasValue && season == SeasonNumber && episode >= EpisodeNumber
        && episode <= Math.Max(EpisodeNumber ?? 0, EpisodeNumberEnd ?? 0);

    private bool HasSeriesIdentity => SeriesTvdbId > 0 || SeriesTmdbId > 0 || !string.IsNullOrWhiteSpace(SeriesImdbId);
}
