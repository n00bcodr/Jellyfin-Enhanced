using System.Globalization;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Models;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services;

internal static class ArrItemResolver
{
    public static ArrResolvedItem Resolve(BaseItem item, ILibraryManager library)
    {
        Series? series;
        try { series = LibrarySeriesResolver.FindSeries(item, library); }
        catch { series = item as Series; }
        return ResolveWithSeries(item, series);
    }

    internal static ArrResolvedItem ResolveWithSeries(BaseItem item, Series? series)
    {
        switch (item)
        {
            case Movie:
                return new(item.Id, ArrMediaKind.Movie, item.Name, ProviderInt(item, "Tmdb"));
            case Series ownSeries:
                return WithSeries(new(item.Id, ArrMediaKind.Series, item.Name), ownSeries);
            case Season season:
            {
                return WithSeries(new(item.Id, ArrMediaKind.Season, series?.Name ?? season.SeriesName ?? season.Name,
                    SeasonNumber: season.IndexNumber), series);
            }
            case Episode episode:
            {
                return WithSeries(new(item.Id, ArrMediaKind.Episode, item.Name, EpisodeTvdbId: ProviderInt(item, "Tvdb"),
                    SeasonNumber: episode.ParentIndexNumber, EpisodeNumber: episode.IndexNumber,
                    EpisodeNumberEnd: TagEpisodeIndex.EndOf(episode.IndexNumber, episode.IndexNumberEnd), SeriesName: series?.Name ?? episode.SeriesName,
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

    private static string? ProviderId(BaseItem? item, string name) =>
        item?.ProviderIds is { } ids && ids.TryGetValue(name, out var value)
            && !string.IsNullOrWhiteSpace(value) ? value.Trim() : null;

    internal static int? ProviderInt(BaseItem? item, string name) =>
        int.TryParse(ProviderId(item, name), NumberStyles.Integer, CultureInfo.InvariantCulture, out var value)
        && value > 0 ? value : null;
}
