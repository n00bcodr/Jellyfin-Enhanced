using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using Moq;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// Every query for the episodes of a Series or Season carries the series' key: without it Jellyfin's database reads
/// every episode of the library to find those of one show, once per query and several times per poster.
/// </summary>
public class EpisodesBySeriesKeyTests
{
    private const string Key = "323168-en-shows";

    private sealed class PlayableEpisode : Episode
    {
        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution) => [new() { MediaStreams = [new MediaStream { Type = MediaStreamType.Video }] }];
    }

    private sealed record Show(Series Series, Season Season, Episode[] Episodes, ILibraryManager Library, List<string?> KeysAsked);

    /// <summary>A show with one long season, whose episodes carry <paramref name="episodeKey"/>, and the series key of every query asked.</summary>
    private static Show LongShow(string? episodeKey, string? showKey = Key)
    {
        var series = new Series { Id = Guid.NewGuid(), PresentationUniqueKey = showKey };
        var season = new Season { Id = Guid.NewGuid(), IndexNumber = 1, SeriesId = series.Id, SeriesPresentationUniqueKey = showKey };
        var episodes = Enumerable.Range(1, 130).Select(number => (Episode)new PlayableEpisode
        {
            Id = Guid.NewGuid(), SeriesId = series.Id, SeasonId = season.Id, SeriesPresentationUniqueKey = episodeKey, ParentIndexNumber = 1, IndexNumber = number,
            PremiereDate = new DateTime(2024, 1, 1).AddDays(number), DateCreated = new DateTime(2025, 1, 1).AddDays(number), SortName = $"{number:000}",
        }).ToArray();
        // Another show's episodes, which no answer may hold.
        var other = Enumerable.Range(1, 20).Select(number => new Episode { Id = Guid.NewGuid(), SeriesId = Guid.NewGuid(), SeasonId = Guid.NewGuid(), SeriesPresentationUniqueKey = "other", ParentIndexNumber = 9, IndexNumber = number });
        var fake = new EpisodeQueryFake(episodes.Concat(other));
        var asked = new List<string?>();
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
        {
            asked.Add(q.SeriesPresentationUniqueKey);
            // (The fake sorts by the keys the status facts use.)
            q.OrderBy = q.OrderBy.Where(order => order.Item1 != ItemSortBy.SortName).ToArray();
            return fake.List(q);
        });
        library.Setup(l => l.GetCount(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => { asked.Add(q.SeriesPresentationUniqueKey); return fake.Count(q); });
        return new Show(series, season, episodes, library.Object, asked);
    }

    private static (long? LatestAdded, StatusTagsEpisodeFacts Facts) StatusFacts(Show show, BaseItem container) => StatusTagsEpisodeLookup.Load(show.Library, container, () => new InternalItemsQuery
    {
        ParentId = container.Id, IncludeItemTypes = [BaseItemKind.Episode], Recursive = true, IsVirtualItem = false,
    }, new DateTime(2026, 11, 3));

    private static List<Guid> Walk(Show show, BaseItem container)
    {
        var walked = new List<Guid>();
        TagEpisodeSelector.ScanEpisodes(show.Library, container, null, episode => { walked.Add(episode.Id); return true; }, stopAtFirstRegular: false);
        return walked;
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void EveryQueryForTheEpisodesOfAShowNamesIt(bool ofSeason)
    {
        var show = LongShow(Key);
        BaseItem container = ofSeason ? show.Season : show.Series;
        Assert.Equal(show.Episodes.Select(e => e.Id), Walk(show, container));
        Assert.Same(show.Episodes[0], TagEpisodeSelector.GetFirstEpisode(show.Library, container));
        Assert.Equal(130, StatusFacts(show, container).Facts.LatestIndex?.Episode);
        Assert.True(show.KeysAsked.Count > 5);
        Assert.All(show.KeysAsked, key => Assert.Equal(Key, key));
    }

    [Theory]
    [InlineData("the key before the show was identified")]
    [InlineData(null)]
    public void EpisodesThatDoNotCarryTheKeyYetAreFoundWithoutIt(string? episodeKey)
    {
        var show = LongShow(episodeKey);
        Assert.Equal(show.Episodes.Select(e => e.Id), Walk(show, show.Series));
        Assert.Equal([Key, null, null, null], show.KeysAsked);
        show.KeysAsked.Clear();
        Assert.Equal(130, StatusFacts(show, show.Season).Facts.AddedSpan?.Count);
        Assert.Equal(Key, show.KeysAsked[0]);
        Assert.All(show.KeysAsked.Skip(1), Assert.Null);
    }

    [Fact]
    public void AShowWithoutAKeyIsAskedForOnce()
    {
        var show = LongShow(null, showKey: null);
        Assert.Equal(130, Walk(show, show.Series).Count);
        Assert.Equal([null, null, null], show.KeysAsked);
    }
}
