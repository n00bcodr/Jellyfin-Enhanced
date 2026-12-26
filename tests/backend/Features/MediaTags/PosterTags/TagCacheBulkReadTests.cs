using System.Text.Json;
using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.LiveTv;
using MediaBrowser.Controller.MediaSegments;
using MediaBrowser.Controller.Persistence;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using MediaBrowser.Model.MediaInfo;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Moq;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// A full build reads a page of plain video files with one query, and gives every item the entry it gets when each one
/// is asked itself, by Jellyfin's own <see cref="BaseItem.GetMediaSources"/>.
/// </summary>
[Collection("Plugin singleton")]
public class TagCacheBulkReadTests
{
    private sealed class Server : IDbContextFactory<JellyfinDbContext>, IDisposable
    {
        private readonly ApiPluginFixture _fixture = new();
        private readonly Calendar.IntegrationCalendarTests.CalendarDatabase _rows = new();
        private readonly (ILibraryManager, IMediaSourceManager, IMediaSegmentManager, IRecordingsManager) _previous = (BaseItem.LibraryManager, BaseItem.MediaSourceManager, BaseItem.MediaSegmentManager, Video.RecordingsManager);
        public readonly Mock<ILibraryManager> Library = new();
        public readonly List<Movie> Films = [];
        public readonly HashSet<Guid> Versioned = [];
        public readonly Streams Repository = new();

        /// <summary>The items Jellyfin was asked for the streams of, one at a time.</summary>
        public readonly List<Guid> Asked = [];
        public int Queries;
        public bool Locked;

        public Server(int films)
        {
            _fixture.Plugin.Configuration.TagCacheServerMode = true;
            for (var i = 0; i < films; i++)
            {
                var film = new Movie
                {
                    Id = Guid.NewGuid(), Name = "Film " + i, Path = $"/films/Film {i} (2020)/Film {i} (2020) Extended WEBDL-1080p.mkv", Container = i % 2 == 0 ? "mkv" : null,
                    Size = 1000 + i, RunTimeTicks = TimeSpan.FromMinutes(90 + i).Ticks, TotalBitrate = i % 3 == 0 ? null : 5000 + i,
                };
                Films.Add(film);
            }

            Describe(Films);
            Library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => q.IncludeItemTypes.Contains(Jellyfin.Data.Enums.BaseItemKind.Movie) ? Films.ConvertAll(film => film.Id).ToArray() : []);
            Library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Films.Where(film => q.ItemIds.Contains(film.Id)).ToArray<BaseItem>());
            Library.Setup(l => l.GetItemIdsWithAlternateVersions(It.IsAny<IReadOnlyList<Guid>>())).Returns((IReadOnlyList<Guid> ids) => ids.Where(Versioned.Contains).ToHashSet());
            Library.Setup(l => l.GetLinkedAlternateVersions(It.IsAny<Video>())).Returns([]);
            Library.Setup(l => l.GetLocalAlternateVersionIds(It.IsAny<Video>())).Returns([]);
            var media = new Mock<IMediaSourceManager>();
            media.Setup(m => m.GetPathProtocol(It.IsAny<string>())).Returns((string path) => path.Contains("://", StringComparison.Ordinal) ? MediaProtocol.Http : MediaProtocol.File);
            media.Setup(m => m.GetMediaAttachments(It.IsAny<Guid>())).Returns([]);
            media.Setup(m => m.GetMediaStreams(It.IsAny<Guid>())).Returns((Guid id) =>
            {
                lock (Asked) Asked.Add(id);
                using var rows = _rows.CreateDbContext();
                return rows.MediaStreamInfos.Where(row => row.ItemId == id).OrderBy(row => row.StreamIndex).AsEnumerable().Select(row => Streams.Own(row)).ToArray();
            });
            BaseItem.LibraryManager = Library.Object;
            BaseItem.MediaSourceManager = media.Object;
            BaseItem.MediaSegmentManager = Mock.Of<IMediaSegmentManager>();
            Video.RecordingsManager = Mock.Of<IRecordingsManager>();
        }

        /// <summary>Stores the streams of some files.</summary>
        public void Describe(IEnumerable<BaseItem> items)
        {
            using var db = _rows.CreateDbContext();
            foreach (var item in items)
            {
                db.MediaStreamInfos.AddRange(
                    Row(item, 1, MediaStreamTypeEntity.Audio, "eng", "eac3", channels: 6), Row(item, 0, MediaStreamTypeEntity.Video, null, "hevc", height: 1080),
                    Row(item, 2, MediaStreamTypeEntity.Audio, "fre", "aac", channels: 2), Row(item, 3, MediaStreamTypeEntity.Subtitle, "ger", "srt"));
            }

            db.SaveChanges();
        }

        private static MediaStreamInfo Row(BaseItem item, int index, MediaStreamTypeEntity type, string? language, string codec, int? channels = null, int? height = null) => new()
        {
            Item = null!, ItemId = item.Id, StreamIndex = index, StreamType = type, Language = language, Codec = codec, Channels = channels, Height = height, Width = height * 16 / 9, BitRate = 640_000,
        };

        /// <summary>The entries of a full build, without the time each was made.</summary>
        public Dictionary<Guid, string> Build(bool inBulk, IProgress<double>? progress = null)
        {
            Asked.Clear();
            Queries = 0;
            using var cache = new TagCacheService(Library.Object, _fixture.Core.Paths.Object, Mock.Of<ILocalizationManager>(), _fixture.Core.Logger, new MatroskaLanguageCache(_fixture.Core.Paths.Object, _fixture.Core.Logger),
                database: inBulk ? this : null, streams: Repository);
            cache.BuildFullCache(progress, CancellationToken.None);
            return Films.Where(film => cache.TryGetEntry(film.Id, out _)).ToDictionary(film => film.Id, film =>
            {
                Assert.True(cache.TryGetEntry(film.Id, out var entry));
                var copy = entry.Clone();
                copy.LastUpdated = 0;
                return JsonSerializer.Serialize(copy);
            });
        }

        /// <summary>What <c>POST tag-data</c> answers for these items.</summary>
        public string Answer(bool inBulk, params BaseItem[] items)
        {
            Asked.Clear();
            Queries = 0;
            using var cache = new TagCacheService(Library.Object, _fixture.Core.Paths.Object, Mock.Of<ILocalizationManager>(), _fixture.Core.Logger, new MatroskaLanguageCache(_fixture.Core.Paths.Object, _fixture.Core.Logger),
                database: inBulk ? this : null, streams: Repository);
            var viewer = PlacedLibrary.Viewer(everyLibrary: true, rating: null);
            var users = new Mock<IUserManager>();
            users.Setup(u => u.GetUserById(viewer.Id)).Returns(viewer);
            Library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => items.FirstOrDefault(item => item.Id == id));
            Library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<User>())).Returns((Guid id, User _) => items.FirstOrDefault(item => item.Id == id));
            var controller = ApiAssetTests.Controller(_fixture.Core, users.Object, Library.Object, cache);
            controller.HttpContext.User = SpoilerGuard.PrivacyPolicyTests.Principal(viewer.Id, false);
            var answer = ApiAssetTests.SiblingOf<JeMediaTagsController>(controller).GetTagData(viewer.Id, [.. items.Select(item => item.Id.ToString("N"))], qualitySummary: false).GetAwaiter().GetResult();
            return JsonSerializer.Serialize(Assert.IsType<OkObjectResult>(answer).Value);
        }

        public JellyfinDbContext CreateDbContext()
        {
            Interlocked.Increment(ref Queries);
            return Locked ? throw new InvalidOperationException("database is locked") : _rows.CreateDbContext();
        }

        public void Dispose()
        {
            (BaseItem.LibraryManager, BaseItem.MediaSourceManager, BaseItem.MediaSegmentManager, Video.RecordingsManager) = _previous;
            _fixture.Dispose();
        }
    }

    /// <summary>Jellyfin's repository as the reader sees it: its mapping of one row is not part of the interface.</summary>
    private sealed class Streams : IMediaStreamRepository
    {
        public string TitlePrefix = string.Empty;

        public static MediaStream Own(MediaStreamInfo row) => new()
        {
            Index = row.StreamIndex, Type = (MediaStreamType)row.StreamType, Language = row.Language, Codec = row.Codec, Channels = row.Channels, Height = row.Height, Width = row.Width, BitRate = row.BitRate, Title = row.Title,
        };

        private MediaStream Map(MediaStreamInfo row)
        {
            var stream = Own(row);
            if (TitlePrefix.Length > 0) stream.Title = TitlePrefix + stream.Title;
            return stream;
        }

        public IReadOnlyList<MediaStream> GetMediaStreams(MediaStreamQuery filter) => throw new NotSupportedException();
        public IReadOnlyList<string> GetMediaStreamLanguages(MediaStreamType mediaStreamType) => throw new NotSupportedException();
        public void SaveMediaStreams(Guid id, IReadOnlyList<MediaStream> streams, CancellationToken cancellationToken) => throw new NotSupportedException();
    }

    [Fact]
    public void APageOfFilmsIsReadWithOneQueryAndEveryEntryIsTheSame()
    {
        using var server = new Server(films: 40);
        var each = server.Build(inBulk: false);
        Assert.Equal(40, server.Asked.Count);
        Assert.Contains("WEB", each[server.Films[0].Id]);
        Assert.Contains("Extended", each[server.Films[0].Id]);

        Assert.Equal(each, server.Build(inBulk: true));
        Assert.Equal(1, server.Queries);
        // The one film whose answer is held against Jellyfin's own.
        Assert.Single(server.Asked);
    }

    /// <summary>
    /// With the index off, or for titles it does not have yet, a screen asks <c>tag-data</c>: Jellyfin was asked six times for
    /// each film, and for each series' first episode.
    /// </summary>
    [Fact]
    public void AScreenOfTagDataIsReadWithOneQueryAndSaysTheSame()
    {
        using var server = new Server(films: 40);
        var shows = Enumerable.Range(0, 10).Select(i => new Series { Id = Guid.NewGuid(), Name = "Show " + i, PresentationUniqueKey = "show" + i }).ToArray();
        var pilots = shows.Select((show, i) => new Episode { Id = Guid.NewGuid(), SeriesId = show.Id, ParentIndexNumber = 1, IndexNumber = 1, Path = $"/shows/{i}/S01E01.mkv", Genres = ["Drama"] }).ToArray();
        server.Library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.SeriesPresentationUniqueKey != null)))
            .Returns((InternalItemsQuery q) => [pilots[Array.FindIndex(shows, show => show.PresentationUniqueKey == q.SeriesPresentationUniqueKey)]]);
        server.Describe(pilots);
        BaseItem[] screen = [.. server.Films, .. shows];

        var each = server.Answer(inBulk: false, screen);
        Assert.Equal(50, server.Asked.Distinct().Count());
        Assert.All(pilots, pilot => Assert.Contains(pilot.Id.ToString(), each));
        Assert.Contains("eac3", each);

        Assert.Equal(each, server.Answer(inBulk: true, screen));
        Assert.Equal(1, server.Queries);
        Assert.Single(server.Asked); // held against Jellyfin's own answer
    }

    private sealed class Reported(Action<double> report) : IProgress<double>
    {
        public void Report(double value) => report(value);
    }

    [Fact]
    public void ABuildHoldsTwoSmallPagesHoweverLargeTheLibrary()
    {
        // Everything held is copied and walked by the garbage collections that hold up Jellyfin's own answers.
        using var server = new Server(films: 330);
        int read = 0, built = 0, most = 0;
        server.Library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
        {
            var page = server.Films.Where(film => q.ItemIds.Contains(film.Id)).ToArray<BaseItem>();
            most = Math.Max(most, Interlocked.Add(ref read, page.Length) - Volatile.Read(ref built));
            return page;
        });

        Assert.Equal(330, server.Build(inBulk: true, new Reported(done => Volatile.Write(ref built, (int)Math.Round(done * 330 / 100)))).Count);
        Assert.Equal(330, read);
        Assert.InRange(most, 1, 100);
    }

    [Fact]
    public void OnlyAPlainFileIsReadInBulkAndTheOthersAreAskedThemselves()
    {
        using var server = new Server(films: 6);
        server.Versioned.Add(server.Films[1].Id);
        server.Films[2].Video3DFormat = Video3DFormat.HalfSideBySide;
        server.Films[3].Path = "https://example.test/film.mkv";
        server.Films[4].VideoType = VideoType.BluRay;
        server.Films[5].PrimaryVersionId = server.Films[0].Id;
        var each = server.Build(inBulk: false);

        Assert.Equal(each, server.Build(inBulk: true));
        Assert.Equal(server.Films.Select(film => film.Id).Order(), server.Asked.Distinct().Order());
        Assert.Equal(6, server.Asked.Count);
    }

    [Fact]
    public void AFailedReadOfAPageAsksEachItemItself()
    {
        using var server = new Server(films: 5);
        var each = server.Build(inBulk: false);
        server.Locked = true;

        Assert.Equal(each, server.Build(inBulk: true));
        Assert.Equal(5, server.Asked.Count);
    }

    [Fact]
    public void AJellyfinThatDescribesAFileInAnotherWayIsAskedForEveryItem()
    {
        using var server = new Server(films: 5);
        var each = server.Build(inBulk: false);
        server.Repository.TitlePrefix = "Commentary ";

        Assert.Equal(each, server.Build(inBulk: true));
        Assert.Equal(5, server.Asked.Distinct().Count());
    }
}
