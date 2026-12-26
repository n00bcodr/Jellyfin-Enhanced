using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using Moq;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
namespace JE.Tests.Features.MediaTags;

public class PosterEpisodeSelectorTests
{
    private sealed class StreamEpisode : Episode
    {
        public List<MediaSourceInfo> Sources { get; init; }=[];
        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution)=>Sources;
    }
    private static StreamEpisode Episode(int season,params MediaStreamType[] streams)=>new(){Id=Guid.NewGuid(),ParentIndexNumber=season,Sources=[new(){MediaStreams=streams.Select(t=>new MediaStream{Type=t}).ToList()}]};
    private static Mock<ILibraryManager> Library(IReadOnlyList<BaseItem> episodes,List<int> offsets)
    {
        var library=new Mock<ILibraryManager>();
        library.Setup(l=>l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q)=>{offsets.Add(q.StartIndex??0);Assert.Equal(50,q.Limit);Assert.False(q.IsVirtualItem);Assert.True(q.Recursive);Assert.Equal(new[]{BaseItemKind.Episode},q.IncludeItemTypes);return episodes.Skip(q.StartIndex??0).Take(q.Limit??50).ToArray();});
        return library;
    }
    [Theory]
    [InlineData(MediaStreamType.Audio,true)][InlineData(MediaStreamType.Video,true)][InlineData(MediaStreamType.Subtitle,false)][InlineData(MediaStreamType.EmbeddedImage,false)]
    public void Representative_requires_actual_audio_or_video_not_merely_media_source(MediaStreamType stream,bool expected)=>Assert.Equal(expected,TagEpisodeSelector.HasAudioOrVideoStreams(Episode(1,stream)));
    [Fact]
    public void Empty_sources_and_unprobed_files_do_not_supply_tags()
    {
        Assert.False(TagEpisodeSelector.HasAudioOrVideoStreams(new StreamEpisode()));Assert.False(TagEpisodeSelector.HasAudioOrVideoStreams(Episode(1)));
        Assert.False(TagEpisodeSelector.HasAudioOrVideoStreams(new StreamEpisode{Sources=[new(){MediaStreams=null!}]}));
    }
    [Fact]
    public void Selection_walks_past_two_pages_of_unprobed_episodes_and_specials()
    {
        var unusable=Enumerable.Range(0,55).Select(_=>(BaseItem)Episode(1)).ToList();var special=Episode(0,MediaStreamType.Audio);unusable.Add(special);
        unusable.AddRange(Enumerable.Range(0,51).Select(_=>(BaseItem)Episode(0,MediaStreamType.Video)));var regular=Episode(1,MediaStreamType.Video);unusable.Add(regular);
        var offsets=new List<int>();var library=Library(unusable,offsets);var container=new Series{Id=Guid.NewGuid()};var user=new User("test","default","default"){Id=Guid.NewGuid()};
        Assert.Same(regular,TagEpisodeSelector.GetFirstEpisode(library.Object,container,user));Assert.Equal(new[]{0,50,100},offsets);
        library.Verify(l=>l.GetItemList(It.Is<InternalItemsQuery>(q=>q.User==user&&q.ParentId==container.Id)),Times.Exactly(3));
    }
    [Theory]
    [InlineData(false)][InlineData(true)]
    public void Specials_fallback_and_special_season_select_first_usable_special(bool season)
    {
        var first=Episode(0,MediaStreamType.Audio);var second=Episode(0,MediaStreamType.Video);var offsets=new List<int>();var library=Library([Episode(0),first,second],offsets);
        BaseItem container=season?new Season():new Series();Assert.Same(first,TagEpisodeSelector.GetFirstEpisode(library.Object,container));
    }
    [Fact]
    public void Aggregation_visits_every_episode_after_representative_is_found()
    {
        var episodes=Enumerable.Range(0,101).Select(_=>(BaseItem)Episode(1,MediaStreamType.Audio)).ToArray();var offsets=new List<int>();var visited=new List<BaseItem>();var library=Library(episodes,offsets);
        var result=TagEpisodeSelector.ScanEpisodes(library.Object,new Series(),null,ep=>{visited.Add(ep);return TagEpisodeSelector.HasAudioOrVideoStreams(ep);},false);
        Assert.Same(episodes[0],result);Assert.Equal(episodes,visited);Assert.Equal(new[]{0,50,100},offsets);
    }
    [Fact]
    public void All_unusable_or_empty_library_returns_no_representative()
    {
        foreach(var episodes in new BaseItem[][]{[],[Episode(1),Episode(0,MediaStreamType.Subtitle)]}){var offsets=new List<int>();Assert.Null(TagEpisodeSelector.GetFirstEpisode(Library(episodes,offsets).Object,new Series()));}
    }

    /// <summary>
    /// The first episode of a series or season costs one read of two rows by the series' own key; the walk by ancestor,
    /// which reads the library's whole ancestor table, is left for a first episode that key does not settle.
    /// </summary>
    [Theory]
    [InlineData("settled", 0)]
    [InlineData("no streams", 1)]
    [InlineData("another copy of the series", 1)]
    [InlineData("a version that ranks equal", 1)]
    [InlineData("no key", 1)]
    public void The_first_episode_is_read_by_the_series_key_and_the_library_is_walked_only_when_that_does_not_settle_it(string first, int walks)
    {
        var user = new User("test", "default", "default") { Id = Guid.NewGuid() };
        var series = new Series { Id = Guid.NewGuid(), PresentationUniqueKey = first == "no key" ? null : "show-key" };
        var season = new Season { Id = Guid.NewGuid(), SeriesId = series.Id, SeriesPresentationUniqueKey = series.PresentationUniqueKey, IndexNumber = 2 };
        foreach (var container in new BaseItem[] { series, season })
        {
            StreamEpisode Make(string name, params MediaStreamType[] streams)
            {
                var episode = Episode(2, streams);
                (episode.SeriesId, episode.SeasonId, episode.SortName, episode.PremiereDate) = (series.Id, season.Id, name, new DateTime(2020, 1, 1));
                return episode;
            }

            var walked = Make("walked", MediaStreamType.Audio);
            var keyed = Make("a", first == "no streams" ? [] : [MediaStreamType.Audio]);
            if (first == "another copy of the series") keyed.SeriesId = keyed.SeasonId = Guid.NewGuid();
            var next = Make(first == "a version that ranks equal" ? "a" : "b", MediaStreamType.Audio);
            var queries = new List<InternalItemsQuery>();
            var library = new Mock<ILibraryManager>();
            library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => { queries.Add(q); return q.ParentId == Guid.Empty ? [keyed, next] : [walked]; });

            Assert.Same(walks == 0 ? keyed : walked, TagEpisodeSelector.GetFirstEpisode(library.Object, container, user));

            Assert.Equal(walks, queries.Count(q => q.ParentId != Guid.Empty));
            Assert.All(queries, q => Assert.Same(user, q.User));
            foreach (var q in queries.Where(q => q.ParentId == Guid.Empty))
            {
                Assert.Equal("show-key", q.SeriesPresentationUniqueKey);
                Assert.Equal(2, q.Limit);
                Assert.Equal((container == season ? 2 : null, container == season ? null : 0), (q.ParentIndexNumber, q.ParentIndexNumberNotEquals));
            }
        }
    }
}
