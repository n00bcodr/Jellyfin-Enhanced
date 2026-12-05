using System.Globalization;
using Jellyfin.Plugin.JellyfinEnhanced.Model.Arr;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;

namespace Jellyfin.Plugin.JellyfinEnhanced.Services.ArrSearch;

internal static class ArrItemResolver
{
    public static ArrResolvedItem Resolve(BaseItem item, ILibraryManager library)
    {
        switch (item)
        {
            case Movie:
                return new(item.Id, ArrMediaKind.Movie, item.Name, ProviderInt(item, "Tmdb"));
            case Series:
                return WithSeries(new(item.Id, ArrMediaKind.Series, item.Name), item);
            case Season season:
            {
                var series = ParentSeries(() => season.Series, season.SeriesId, library);
                return WithSeries(new(item.Id, ArrMediaKind.Season, series?.Name ?? season.SeriesName ?? season.Name,
                    SeasonNumber: season.IndexNumber), series);
            }
            case Episode episode:
            {
                var series = ParentSeries(() => episode.Series, episode.SeriesId, library);
                return WithSeries(new(item.Id, ArrMediaKind.Episode, item.Name, EpisodeTvdbId: ProviderInt(item, "Tvdb"),
                    SeasonNumber: episode.ParentIndexNumber, EpisodeNumber: episode.IndexNumber,
                    EpisodeNumberEnd: episode.IndexNumberEnd, SeriesName: series?.Name ?? episode.SeriesName,
                    SeriesItemId: series?.Id ?? episode.SeriesId), series);
            }
            default:
                return new(item.Id, ArrMediaKind.Unknown, item.Name);
        }
    }

    private static ArrResolvedItem WithSeries(ArrResolvedItem item, BaseItem? series) => item with
    {
        SeriesTvdbId = ProviderInt(series, "Tvdb"),
        SeriesTmdbId = ProviderInt(series, "Tmdb"),
        SeriesImdbId = ProviderId(series, "Imdb")
    };

    private static Series? ParentSeries(Func<Series?> navigation, Guid seriesId, ILibraryManager library)
    {
        // The navigation property itself can access the host library.
        try
        {
            if (navigation() is { } series)
                return series;
        }
        catch { }

        try { return seriesId == Guid.Empty ? null : library.GetItemById(seriesId) as Series; }
        catch { return null; }
    }

    private static string? ProviderId(BaseItem? item, string name) =>
        item?.ProviderIds is { } ids && ids.TryGetValue(name, out var value)
            && !string.IsNullOrWhiteSpace(value) ? value.Trim() : null;

    private static int? ProviderInt(BaseItem? item, string name) =>
        int.TryParse(ProviderId(item, name), NumberStyles.Integer, CultureInfo.InvariantCulture, out var value)
        && value > 0 ? value : null;
}
