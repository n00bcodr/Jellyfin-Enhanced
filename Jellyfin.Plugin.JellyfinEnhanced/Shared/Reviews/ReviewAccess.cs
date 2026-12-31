using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using Microsoft.EntityFrameworkCore;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Reviews;

/// <summary>
/// Whose eyes a review is for, as far as that depends on what it is about. The people of this server wrote it, so it goes no
/// further than its title: what is in the library, but does not open for somebody, is closed to them with everything that was
/// written about it here. Jellyfin can hide a single season or episode, by a rating or a tag of its own, and leave its series
/// open. A title in no library is closed to nobody by this; an age limit is asked about it elsewhere.
/// <para>
/// A review is named by its key: "movie:603", "tv:1433", "tv:1433:s2", "tv:1433:s2:e3".
/// </para>
/// </summary>
internal static class ReviewAccess
{
    private const string Tmdb = nameof(MetadataProvider.Tmdb);
    private static readonly string SeasonType = typeof(Season).FullName!;
    private static readonly string EpisodeType = typeof(Episode).FullName!;

    /// <summary>What the library says about some reviews.</summary>
    /// <param name="Closed">Those about something in it that the viewer cannot open.</param>
    /// <param name="OnOpenTitles">Those about a film or series in it that the viewer can open, or about a part of one.</param>
    internal sealed record Found(IReadOnlySet<string> Closed, IReadOnlySet<string> OnOpenTitles);

    /// <summary>
    /// What the library says about these reviews for one viewer. The films and series are one question together, and there is
    /// none for somebody to whom everything is open: nothing is closed to them, and which titles are here is not said.
    /// </summary>
    /// <param name="library">The library.</param>
    /// <param name="databases">Jellyfin's database.</param>
    /// <param name="viewer">Who wants to read.</param>
    /// <param name="keys">The reviews.</param>
    /// <param name="cancellationToken">The request's.</param>
    public static async Task<Found> FindAsync(
        ILibraryManager library, IDbContextFactory<JellyfinDbContext> databases, JUser viewer, IEnumerable<string> keys, CancellationToken cancellationToken)
    {
        var titles = keys.ToLookup(TitleOf);
        if (titles.Count == 0 || VisibleItems.OpensEverything(viewer)) return new Found(new HashSet<string>(), new HashSet<string>());
        var numbered = await NumberedTitles.Of(library).FindAsync(databases, [.. titles.Select(title => (Tmdb, title.Key.Number)).Distinct()], cancellationToken).ConfigureAwait(false);
        // TMDB numbers films and series separately, so the kind belongs to the number.
        var copies = titles.ToDictionary(title => title.Key, title => (numbered.GetValueOrDefault((Tmdb, title.Key.Number)) ?? [])
            .Where(item => item.Kind == (title.Key.MediaType == "movie" ? BaseItemKind.Movie : BaseItemKind.Series)).Select(item => item.ItemId).ToArray());
        var opened = VisibleItems.Openable(library, viewer, copies.Values.SelectMany(ids => ids));
        HashSet<string> closed = new(StringComparer.Ordinal), open = new(StringComparer.Ordinal);
        foreach (var title in titles.Where(title => copies[title.Key].Length > 0)) (copies[title.Key].Any(opened.Contains) ? open : closed).UnionWith(title);
        closed.UnionWith(ClosedParts(library, viewer, PartsOf(databases, open, key => copies[TitleOf(key)])));
        return new Found(closed, open);
    }

    /// <summary>
    /// The seasons and episodes of the library that these reviews are about, the same for everybody. An episode that is not here
    /// goes by its season. The review of a film, of a whole series or of a season that is not here has none; it goes by its title alone.
    /// </summary>
    /// <param name="databases">Jellyfin's database.</param>
    /// <param name="keys">The reviews.</param>
    /// <param name="copiesOf">The library items of a review's title.</param>
    public static ILookup<string, Guid> PartsOf(IDbContextFactory<JellyfinDbContext> databases, IEnumerable<string> keys, Func<string, IReadOnlyCollection<Guid>> copiesOf)
    {
        var asked = keys.Distinct(StringComparer.Ordinal)
            .Select(key => (Key: key, Part: PartOf(key))).Where(review => review.Part != null)
            .SelectMany(review => copiesOf(review.Key), (review, series) => (review.Key, Part: (Series: series, review.Part!.Value.Season, review.Part.Value.Episode))).ToList();
        if (asked.Count == 0) return asked.ToLookup(review => review.Key, _ => Guid.Empty);
        List<Guid> series = [.. asked.Select(review => review.Part.Series).Distinct()];
        List<int> seasons = [.. asked.Select(review => review.Part.Season).Distinct()];
        List<int> episodes = [.. asked.Select(review => review.Part.Episode).OfType<int>().Distinct()];
        using var db = databases.CreateDbContext();
        var found = db.BaseItems
            .Where(item => item.SeriesId != null && series.Contains(item.SeriesId.Value)
                && ((item.Type == SeasonType && item.IndexNumber != null && seasons.Contains(item.IndexNumber.Value))
                    || (item.Type == EpisodeType && item.ParentIndexNumber != null && seasons.Contains(item.ParentIndexNumber.Value) && item.IndexNumber != null && episodes.Contains(item.IndexNumber.Value))))
            .Select(item => new { item.Id, Series = item.SeriesId!.Value, item.Type, item.ParentIndexNumber, Number = item.IndexNumber!.Value })
            .AsEnumerable()
            .ToLookup(item => item.Type == SeasonType ? (item.Series, item.Number, (int?)null) : (item.Series, item.ParentIndexNumber!.Value, item.Number), item => item.Id);
        var here = asked.Where(review => found.Contains(review.Part)).Select(review => review.Key).ToHashSet(StringComparer.Ordinal);
        return asked.SelectMany(review => found[here.Contains(review.Key) ? review.Part : (review.Part.Series, review.Part.Season, null)], (review, id) => (review.Key, Id: id))
            .ToLookup(part => part.Key, part => part.Id, StringComparer.Ordinal);
    }

    /// <summary>Those of these reviews whose season or episode (<see cref="PartsOf"/>) is in the library and does not open for the viewer.</summary>
    /// <param name="library">The library.</param>
    /// <param name="viewer">Who wants to read.</param>
    /// <param name="parts">What the reviews are about.</param>
    public static IReadOnlySet<string> ClosedParts(ILibraryManager library, JUser viewer, ILookup<string, Guid> parts)
    {
        if (parts.Count == 0 || VisibleItems.OpensEverything(viewer)) return new HashSet<string>();
        var ids = parts.SelectMany(part => part).ToHashSet();
        // A rule about titles on a series or a season hides its episodes too, which only the item itself tells: one by one, for
        // somebody with such a rule. Jellyfin keeps the items in memory; a hundred take some hundredths of a second.
        var open = VisibleItems.LimitedByTitle(viewer) ? ids.Where(id => library.FindItem(id, viewer) != null).ToHashSet() : VisibleItems.Openable(library, viewer, ids);
        return parts.Where(part => !part.Any(open.Contains)).Select(part => part.Key).ToHashSet(StringComparer.Ordinal);
    }

    /// <summary>What the review of a film, a series or a part of one is about: "movie" or "tv", and the number. The key of a season or an episode names its series first.</summary>
    /// <param name="key">The review.</param>
    public static (string MediaType, string Number) TitleOf(string key) => key.Split(':') is [var mediaType, var number, ..] ? (mediaType, number) : (key, string.Empty);

    private static (int Season, int? Episode)? PartOf(string key) => key.Split(':') switch
    {
        [_, _, ['s', .. var season]] when Number(season) is { } number => (number, null),
        [_, _, ['s', .. var season], ['e', .. var episode]] when Number(season) is { } number && Number(episode) is { } index => (number, index),
        _ => null,
    };

    private static int? Number(string digits) => int.TryParse(digits, NumberStyles.None, CultureInfo.InvariantCulture, out var number) ? number : null;
}
