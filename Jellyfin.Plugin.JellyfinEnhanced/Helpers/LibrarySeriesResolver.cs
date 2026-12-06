using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;

namespace Jellyfin.Plugin.JellyfinEnhanced.Helpers;

internal static class LibrarySeriesResolver
{
    internal static Series? FindSeries(BaseItem item, ILibraryManager library) => item switch
    {
        Series series => series,
        Episode episode => FindParentSeries(episode, episode.SeriesId, library),
        Season season => FindParentSeries(season, season.SeriesId, library),
        _ => null,
    };

    private static Series? FindParentSeries(BaseItem item, Guid seriesId, ILibraryManager library)
        => (seriesId != Guid.Empty ? library.GetItemById(seriesId) as Series : null) ?? item.FindParent<Series>();
}
