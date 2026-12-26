using System.Text.Json.Nodes;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Moq;

namespace JE.Tests.Features.ArrSearch;

public sealed class CoreArrSearchMappingTests
{
    [Fact]
    public void ReleaseMappingProjectsFieldsAndToleratesWrongShapes()
    {
        var mapped = ArrSearchMapping.MapRelease(JsonNode.Parse("""
        {"guid":"private-guid","indexerId":4,"indexer":"Feed","title":"Release","quality":{"quality":{"name":"1080p"}},
         "qualityWeight":12,"size":4000000000,"ageHours":2.5,"seeders":21,"leechers":3,"protocol":"torrent",
         "approved":true,"downloadAllowed":true,"rejections":["rejected"],"seasonNumber":0,"fullSeason":true,
         "releaseGroup":"Team","customFormatScore":90,"languages":[false,{"name":"English"}],"indexerFlags":["freeLeech"]}
        """));
        Assert.Equal("private-guid", mapped.Guid);
        Assert.Equal(4, mapped.IndexerId);
        var dto = mapped.Dto;
        Assert.Equal(("Feed", "Release", "1080p", 12), (dto.Indexer, dto.Title, dto.Quality, dto.QualityWeight));
        Assert.Equal((4000000000, 2.5, (int?)21, (int?)3, "torrent"), (dto.Size, dto.AgeHours, dto.Seeders, dto.Leechers, dto.Protocol));
        Assert.True(dto.Approved && dto.DownloadAllowed && dto.FullSeason);
        Assert.Equal((0, "Team", 90), (dto.SeasonNumber, dto.ReleaseGroup, dto.CustomFormatScore));
        Assert.Equal("rejected", Assert.Single(dto.Rejections));
        Assert.Equal("English", Assert.Single(dto.Languages));
        Assert.Equal("freeLeech", Assert.Single(dto.IndexerFlags));
        var empty = ArrSearchMapping.MapRelease(JsonNode.Parse("""{"quality":42,"size":{},"ageHours":"NaN","seeders":[],"languages":"invalid"}"""));
        Assert.Null(empty.Dto.Quality);
        Assert.Null(empty.Dto.Seeders);
        Assert.Equal(0, empty.Dto.AgeHours);
        Assert.Equal(0, empty.Dto.Size);
        Assert.False(empty.Dto.Approved);
        Assert.Empty(empty.Dto.Languages);
        Assert.Empty(ArrSearchMapping.MapReleases(JsonNode.Parse("""[false,{},{"guid":" "}]""")));
    }

    [Theory]
    [InlineData(ArrMediaKind.Movie, "MoviesSearch", "movieIds", "[7]", "/api/v3/release?movieId=7")]
    [InlineData(ArrMediaKind.Series, "SeriesSearch", "seriesId", "7", null)]
    [InlineData(ArrMediaKind.Season, "SeasonSearch", "seasonNumber", "0", "/api/v3/release?seriesId=7&seasonNumber=0")]
    [InlineData(ArrMediaKind.Episode, "EpisodeSearch", "episodeIds", "[19,20]", "/api/v3/release?episodeId=19")]
    public void CommandsAndReleasePaths(ArrMediaKind kind, string name, string property, string value, string? path)
    {
        var item = new ArrResolvedItem(Guid.NewGuid(), kind, SeasonNumber: 0);
        var command = ArrSearchMapping.AutoSearchCommand(item, 7, [19, 20]);
        Assert.NotNull(command);
        Assert.Equal(name, command.Name);
        Assert.Equal(name, command.Body["name"]!.GetValue<string>());
        Assert.Equal(value, command.Body[property]!.ToJsonString());
        Assert.Equal(path, ArrSearchMapping.InteractiveReleasePath(item, 7, 19));
    }

    [Fact]
    public void MissingEpisodeOrSeasonCannotDispatch()
    {
        var episode = new ArrResolvedItem(Guid.NewGuid(), ArrMediaKind.Episode);
        var season = episode with { Kind = ArrMediaKind.Season };
        Assert.Null(ArrSearchMapping.AutoSearchCommand(episode, 7, []));
        Assert.Null(ArrSearchMapping.AutoSearchCommand(season, 7, []));
        Assert.Null(ArrSearchMapping.InteractiveReleasePath(episode, 7, null));
    }

    [Theory]
    [InlineData("0")]
    [InlineData(" ")]
    [InlineData("x")]
    public void RejectsInvalidProviderIds(string providerId)
    {
        var movie = new Movie();
        movie.ProviderIds["Tmdb"] = providerId;
        var item = ArrItemResolver.Resolve(movie, Mock.Of<ILibraryManager>());
        Assert.Equal(ArrMediaKind.Movie, item.Kind);
        Assert.Null(item.TmdbId);
        Assert.False(item.HasArrIdentity);
    }

    [Fact]
    public void ResolvesSeriesAndChildrenViaParentId()
    {
        var series = new Series { Id = Guid.NewGuid(), Name = "Series" };
        series.ProviderIds["Tvdb"] = "81189";
        series.ProviderIds["Tmdb"] = "63";
        series.ProviderIds["Imdb"] = "tt123";
        var season = new Season { SeriesId = series.Id, IndexNumber = 0 };
        var episode = new Episode { SeriesId = series.Id, ParentIndexNumber = 0, IndexNumber = 1, IndexNumberEnd = 2, Name = "Episode" };
        episode.ProviderIds["Tvdb"] = "90";
        var library = new Mock<ILibraryManager>();
        library.Setup(lib => lib.GetItemById(series.Id)).Returns(series);
        var resolvedSeries = ArrItemResolver.Resolve(series, library.Object);
        var resolvedSeason = ArrItemResolver.Resolve(season, library.Object);
        var resolvedEpisode = ArrItemResolver.Resolve(episode, library.Object);
        Assert.Equal((ArrMediaKind.Series, 81189, 63, "tt123"), (resolvedSeries.Kind, resolvedSeries.SeriesTvdbId, resolvedSeries.SeriesTmdbId, resolvedSeries.SeriesImdbId));
        Assert.Equal((ArrMediaKind.Season, "Series", 0, 81189), (resolvedSeason.Kind, resolvedSeason.Name, resolvedSeason.SeasonNumber, resolvedSeason.SeriesTvdbId));
        Assert.Equal((ArrMediaKind.Episode, "Episode", 0, 90, 1, 2), (resolvedEpisode.Kind, resolvedEpisode.Name, resolvedEpisode.SeasonNumber, resolvedEpisode.EpisodeTvdbId, resolvedEpisode.EpisodeNumber, resolvedEpisode.EpisodeNumberEnd));
        episode.IndexNumberEnd = 0; // as an information file can name it
        Assert.Null(ArrItemResolver.Resolve(episode, library.Object).EpisodeNumberEnd);
        Assert.Equal(ArrMediaKind.Unknown, ArrItemResolver.Resolve(new Folder(), library.Object).Kind);
    }

    [Theory]
    [InlineData(ArrMediaKind.Movie, 1, null, null, null, true)]
    [InlineData(ArrMediaKind.Movie, null, 1, null, null, false)]
    [InlineData(ArrMediaKind.Series, null, 1, null, null, true)]
    [InlineData(ArrMediaKind.Series, null, null, null, null, false)]
    [InlineData(ArrMediaKind.Season, null, 1, 0, null, true)]
    [InlineData(ArrMediaKind.Season, null, 1, -1, null, false)]
    [InlineData(ArrMediaKind.Episode, null, 1, 0, 1, true)]
    [InlineData(ArrMediaKind.Episode, null, 1, 0, 0, false)]
    [InlineData(ArrMediaKind.Episode, null, 1, null, 1, false)]
    public void RequiresIdentity(ArrMediaKind kind, int? tmdb, int? tvdb, int? season, int? episode, bool expected)
    {
        var item = new ArrResolvedItem(Guid.NewGuid(), kind, TmdbId: tmdb, SeriesTvdbId: tvdb, SeasonNumber: season, EpisodeNumber: episode);
        Assert.Equal(expected, item.HasArrIdentity);
    }

    [Theory]
    [InlineData("completed", null, null, "importpending")]
    [InlineData("completed", "importPending", null, "importpending")]
    [InlineData("completed", "importing", null, "importing")]
    [InlineData("completed", "importBlocked", null, "importblocked")]
    [InlineData("completed", null, "error", "importblocked")]
    [InlineData("completed", null, "warning", "importblocked")]
    [InlineData("failed", "importing", "error", "failed")]
    [InlineData("downloadClientUnavailable", null, null, "downloadclientunavailable")]
    [InlineData("delay", null, null, "delay")]
    [InlineData("fallback", null, null, "fallback")]
    [InlineData("queued", null, null, "queued")]
    [InlineData("paused", null, null, "paused")]
    [InlineData("downloading", null, null, "downloading")]
    [InlineData(null, null, null, "unknown")]
    public void NormalizesManageStatuses(string? status, string? state, string? trackedStatus, string expected) =>
        Assert.Equal(expected, ArrManageQueue.Normalize(status, state, trackedStatus));
}
