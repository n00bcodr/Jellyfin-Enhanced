using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Entities;
using System.Reflection;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PosterTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Media;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.EntityFrameworkCore;
using Moq;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// One failed read of an item's streams (a locked database during a scan) leaves the entry the cache holds and
/// the audio language tags Jellyfin holds as they are, and the item is read again a few times, further apart each time.
/// </summary>
[Collection("Plugin singleton")]
public class TagCacheFailedReadTests
{
    /// <summary>What a double's media reads answer: the next <see cref="Failures"/> of them throw.</summary>
    private sealed class Media
    {
        public string[] Audio = ["eng", "fre"];
        public int Failures;
        public int Reads;
        public string? Path;

        public List<MediaSourceInfo> Read()
        {
            Reads++;
            if (Failures > 0)
            {
                Failures--;
                throw new InvalidOperationException("database is locked");
            }

            return [new() { Path = Path, MediaStreams = [new() { Type = MediaStreamType.Video, Height = 1080 }, .. Audio.Select(language => new MediaStream { Type = MediaStreamType.Audio, Language = language })] }];
        }
    }

    // Jellyfin derives an item's kind from its class name, so the doubles keep it.
    private sealed class Movie : MediaBrowser.Controller.Entities.Movies.Movie
    {
        public required Media Media { get; init; }
        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution) => Media.Read();
    }

    private sealed class Episode : MediaBrowser.Controller.Entities.TV.Episode
    {
        public required Media Media { get; init; }
        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution) => Media.Read();
    }

    private sealed class Series : MediaBrowser.Controller.Entities.TV.Series;

    private sealed class Season : MediaBrowser.Controller.Entities.TV.Season;

    private sealed class BoxSet : MediaBrowser.Controller.Entities.Movies.BoxSet
    {
        /// <summary>What is in a collection that is a folder.</summary>
        public BaseItem[] Inside = [];
        public override IEnumerable<BaseItem> Children => Inside;
    }

    /// <summary>Jellyfin's database: a row for each of these items as it is now.</summary>
    private sealed class Rows(Func<IEnumerable<BaseItem>> items) : IDbContextFactory<JellyfinDbContext>
    {
        /// <summary>How many of the next reads throw.</summary>
        public int Failures;
        public int Reads;

        public JellyfinDbContext CreateDbContext()
        {
            Reads++;
            if (Failures > 0)
            {
                Failures--;
                throw new InvalidOperationException("database is locked");
            }

            var db = new Calendar.IntegrationCalendarTests.CalendarDatabase().CreateDbContext();
            db.BaseItems.AddRange(items().Select(item => new BaseItemEntity { Id = item.Id, Type = item.GetType().FullName!, Tags = item.Tags is { Length: > 0 } tags ? string.Join('|', tags) : null }));
            db.SaveChanges();
            return db;
        }
    }

    private sealed class Server : IDisposable
    {
        private readonly ApiPluginFixture _fixture = new();
        private readonly ILibraryManager _previous = BaseItem.LibraryManager;
        private readonly Microsoft.Extensions.Logging.ILogger<BaseItem> _previousLogger = BaseItem.Logger;
        public readonly Mock<ILibraryManager> Library = new();
        public readonly Media Media = new();
        public readonly Movie Movie;
        public readonly Series Series = new() { Id = Guid.NewGuid(), Name = "Series" };
        public readonly Episode Episode;
        public readonly BoxSet Box;
        public readonly List<BaseItem> Items;
        public readonly VirtualClock Clock = new(new DateTimeOffset(2026, 12, 1, 3, 0, 0, TimeSpan.Zero));
        public readonly TagCacheService Cache;
        public readonly Rows Database;

        /// <summary>How many of the next lookups of <see cref="Series"/> throw.</summary>
        public int SeriesFailures;

        /// <param name="logos">Where logo tags come from, which are then on.</param>
        public Server(TagLogoService? logos = null)
        {
            _fixture.Plugin.Configuration.LogoTagsEnabled = logos != null;
            _fixture.Plugin.Configuration.TMDB_API_KEY = logos != null ? "fixture-key" : "";
            _fixture.Plugin.Configuration.TagCacheServerMode = true;
            _fixture.Plugin.Configuration.AudioLanguageTagSyncEnabled = true;
            Movie = new Movie { Id = Guid.NewGuid(), Name = "Movie", Media = Media };
            Episode = new Episode { Id = Guid.NewGuid(), Name = "Episode", SeriesId = Series.Id, ParentId = Series.Id, ParentIndexNumber = 1, IndexNumber = 1, Media = Media };
            Box = new BoxSet { Id = Guid.NewGuid(), Name = "Box", LinkedChildren = [new LinkedChild { ItemId = Movie.Id }] };
            Items = [Movie, Series, Episode, Box];
            BaseItem[] Select(InternalItemsQuery q) => Items
                .Where(_ => q.MinDateLastSaved == null) // a reconcile finds nothing saved since its marker
                .Where(i => q.ItemIds is not { Length: > 0 } ids || ids.Contains(i.Id))
                .Where(i => q.IncludeItemTypes is not { Length: > 0 } kinds || kinds.Contains(i.GetBaseItemKind()))
                .Where(i => q.ParentId == Guid.Empty || i.ParentId == q.ParentId || (i as Episode)?.SeriesId == q.ParentId)
                .Skip(q.StartIndex ?? 0).Take(q.Limit ?? int.MaxValue).ToArray();
            Library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).Select(i => i.Id).ToArray());
            Library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q));
            Library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => Items.SingleOrDefault(i => i.Id == id));
            Library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) =>
            {
                if (id != Series.Id || SeriesFailures == 0) return Items.SingleOrDefault(i => i.Id == id);
                SeriesFailures--;
                throw new InvalidOperationException("database is locked");
            });
            Library.Setup(l => l.UpdateItemAsync(It.IsAny<BaseItem>(), It.IsAny<BaseItem>(), It.IsAny<ItemUpdateType>(), It.IsAny<CancellationToken>())).Returns(Task.CompletedTask);
            BaseItem.LibraryManager = Library.Object;
            BaseItem.Logger = NullLogger<BaseItem>.Instance;
            Database = new Rows(() => Items);
            Cache = new TagCacheService(Library.Object, _fixture.Core.Paths.Object, Mock.Of<ILocalizationManager>(), _fixture.Core.Logger, new MatroskaLanguageCache(_fixture.Core.Paths.Object, _fixture.Core.Logger), logoService: logos, database: Database) { IdleClock = Clock };
            Cache.BuildFullCache(null, CancellationToken.None);
        }

        /// <summary>The Custom tag rules: one for each of these Jellyfin tags. The series has both tags of <see cref="GiveSeriesFacts"/>.</summary>
        public void UseRules(params string[] tags) => _fixture.Plugin.Configuration.CustomTagRules = CustomTagRuleSet.Normalize(tags.Select(tag => new CustomTagRule { Match = "tag", Value = tag, Label = tag }));

        public void GiveSeriesFacts()
        {
            Series.ProviderIds = new Dictionary<string, string> { ["Tmdb"] = "42" };
            Series.CommunityRating = 8.5f;
            Series.OfficialRating = "TV-14";
            Series.Tags = ["Keep", "Extra"];
        }

        /// <summary>The native poster's data source, with the server tag cache off.</summary>
        public PosterTagDataProvider NativePosters()
        {
            _fixture.Plugin.Configuration.TagCacheServerMode = false;
            var resolver = new SpoilerUserResolver(_fixture.Core.Manager, Library.Object, _fixture.Core.Logger, null!);
            return new PosterTagDataProvider(Cache, Library.Object, SeriesProgressFake.Stripper(Library.Object, Mock.Of<IUserDataManager>(), resolver), resolver,
                new PosterTagReviewRatings(_fixture.Core.Manager, new PosterTagUserCache(Mock.Of<IUserManager>()), _fixture.Core.Logger), _fixture.Core.Logger);
        }

        /// <summary>Gives every item one Matroska file, whose first audio track Jellyfin knows only as "por".</summary>
        public void WriteMatroska(string regional)
        {
            Media.Audio = ["por", "eng"];
            Media.Path ??= Path.Combine(_fixture.Core.Root, "film.mkv");
            File.WriteAllBytes(Media.Path, MatroskaLanguageCacheTests.Ebml.File(MatroskaLanguageCacheTests.Ebml.Track(1), MatroskaLanguageCacheTests.Ebml.Track(2, "por", regional), MatroskaLanguageCacheTests.Ebml.Track(2, "eng")));
            File.SetLastWriteTimeUtc(Media.Path, Clock.GetUtcNow().UtcDateTime);
        }

        /// <summary>Until disposed, the file is there but no one else can open it.</summary>
        public FileStream LockMatroska() => new(Media.Path!, FileMode.Open, FileAccess.Read, FileShare.None);

        /// <summary>Two numbered episodes of a season of <see cref="Series"/>, each with streams of its own.</summary>
        public (Season Season, Episode Five, Episode Six) AddSeason()
        {
            var season = new Season { Id = Guid.NewGuid(), Name = "Season 2", SeriesId = Series.Id, ParentId = Series.Id, IndexNumber = 2 };
            Episode Make(int number) => new() { Id = Guid.NewGuid(), Name = "Episode " + number, SeriesId = Series.Id, SeasonId = season.Id, ParentId = season.Id, ParentIndexNumber = 2, IndexNumber = number, Media = new Media() };
            var (five, six) = (Make(5), Make(6));
            Items.AddRange([season, five, six]);
            return (season, five, six);
        }

        public TagCacheEntry Entry(BaseItem item) => Cache.TryGetEntry(item.Id, out var entry) ? entry : throw new InvalidOperationException("no entry for " + item.Name);

        public BaseItem Item(string kind) => kind switch { "movie" => Movie, "episode" => Episode, "series" => Series, _ => Box };

        public void Flush() => typeof(TagCacheService).GetMethod("FlushPending", BindingFlags.Instance | BindingFlags.NonPublic)!.Invoke(Cache, null);

        /// <summary>Time passes, and the flush of whatever that queued runs.</summary>
        public void FlushAfter(TimeSpan wait)
        {
            Clock.Advance(wait);
            Flush();
        }

        public string[] Audio(BaseItem item) => Cache.TryGetEntry(item.Id, out var entry) ? (entry.AudioLanguages ?? []).Order(StringComparer.Ordinal).ToArray() : ["no entry"];

        public string Log() => File.ReadAllText(_fixture.Core.Logger.CurrentLogFilePath);

        public void Dispose()
        {
            Cache.Dispose();
            BaseItem.LibraryManager = _previous;
            BaseItem.Logger = _previousLogger;
            _fixture.Dispose();
        }
    }

    private static readonly TimeSpan FirstRetry = TimeSpan.FromSeconds(10);

    [Theory]
    [InlineData("movie")]
    [InlineData("episode")]
    [InlineData("series")]
    [InlineData("collection")]
    public void AFailedReadKeepsTheEntryAndTheLanguageTagsAndIsTriedAgain(string kind)
    {
        using var server = new Server();
        // The tags a title got from its first sync.
        server.Cache.EnqueueUpdate(server.Movie.Id);
        server.Cache.EnqueueUpdate(server.Series.Id);
        server.Flush();
        var item = server.Item(kind);
        var tags = item.Tags.ToArray();
        if (kind is "movie" or "series") Assert.Equal(2, tags.Length);
        Assert.Equal(["eng", "fre"], server.Audio(item));

        // A dub was added; the read of its streams fails while the item is rebuilt. A series reads its episode
        // when that changed too, which then fails both.
        server.Media.Audio = ["eng", "fre", "ger"];
        server.Media.Failures = kind == "series" ? 2 : 1;
        if (kind == "series") server.Cache.EnqueueUpdate(server.Episode.Id);
        server.Cache.EnqueueUpdate(item.Id);
        server.Flush();
        Assert.Equal(["eng", "fre"], server.Audio(item));
        Assert.Equal(tags, item.Tags);
        Assert.Equal(0, server.Media.Failures);

        // Nothing else happens to the item: it is read again by itself.
        server.FlushAfter(FirstRetry);
        server.Flush();
        Assert.Equal(["eng", "fre", "ger"], server.Audio(item));
        if (kind is "movie" or "series") Assert.Equal(3, item.Tags.Length);
    }

    [Fact]
    public void AFullBuildKeepsTheEntriesOfItemsItCouldNotRead()
    {
        using var server = new Server();
        server.Media.Audio = ["eng", "fre", "ger"];
        server.Media.Failures = int.MaxValue;
        server.Cache.BuildFullCache(null, CancellationToken.None);
        foreach (var kind in new[] { "movie", "episode", "series", "collection" }) Assert.Equal(["eng", "fre"], server.Audio(server.Item(kind)));

        server.Media.Failures = 0;
        server.FlushAfter(FirstRetry);
        server.Flush();
        foreach (var kind in new[] { "movie", "episode", "series", "collection" }) Assert.Equal(["eng", "fre", "ger"], server.Audio(server.Item(kind)));
    }

    /// <summary>
    /// A replaced file whose header cannot be opened once: the languages last read from that path stay, and so do
    /// the item's tags, instead of Jellyfin's plain ones. The item is read again.
    /// </summary>
    [Theory]
    [InlineData("movie")]
    [InlineData("episode")]
    [InlineData("series")]
    [InlineData("collection")]
    public void AFailedReadOfAFilesHeaderKeepsTheRegionalLanguageAndIsTriedAgain(string kind)
    {
        using var server = new Server();
        server.WriteMatroska("pt-BR");
        server.Cache.BuildFullCache(null, CancellationToken.None);
        server.Cache.EnqueueUpdate(server.Movie.Id);
        server.Cache.EnqueueUpdate(server.Series.Id);
        server.Flush();
        var item = server.Item(kind);
        var tags = item.Tags.ToArray();
        if (kind is "movie" or "series") Assert.NotEmpty(tags);
        Assert.Equal(["eng", "pt-br"], server.Audio(item));

        server.Clock.Advance(TimeSpan.FromHours(1));
        server.WriteMatroska("pt-PT");
        using (server.LockMatroska())
        {
            if (kind == "series") server.Cache.EnqueueUpdate(server.Episode.Id);
            server.Cache.EnqueueUpdate(item.Id);
            server.Flush();
        }

        Assert.Equal(["eng", "pt-br"], server.Audio(item));
        Assert.Equal(tags, item.Tags);

        server.FlushAfter(FirstRetry);
        Assert.Equal(["eng", "pt-pt"], server.Audio(item));
        if (kind is "movie" or "series") Assert.NotEqual(tags, item.Tags);
    }

    /// <summary>With nothing remembered an item still gets an entry, with the languages Jellyfin knows, until its header reads.</summary>
    [Fact]
    public void AFirstBuildThatCannotReadAFilesHeaderStillHasEntriesAndReadsItAgain()
    {
        using var server = new Server();
        server.WriteMatroska("pt-BR");
        using (server.LockMatroska()) server.Cache.BuildFullCache(null, CancellationToken.None);
        foreach (var kind in new[] { "movie", "episode", "series", "collection" }) Assert.Equal(["eng", "por"], server.Audio(server.Item(kind)));

        server.FlushAfter(FirstRetry);
        foreach (var kind in new[] { "movie", "episode", "series", "collection" }) Assert.Equal(["eng", "pt-br"], server.Audio(server.Item(kind)));
    }

    /// <summary>What an episode or season takes from its series stays when the series cannot be looked up, and is read again.</summary>
    [Theory]
    [InlineData("episode")]
    [InlineData("season")]
    public void AFailedLookupOfTheSeriesKeepsWhatWasInheritedFromIt(string kind)
    {
        using var server = new Server();
        server.GiveSeriesFacts();
        server.UseRules("Keep");
        var (season, five, _) = server.AddSeason();
        server.Cache.BuildFullCache(null, CancellationToken.None);
        BaseItem item = kind == "season" ? season : five;
        (string?, float?, string?, int) Facts() => server.Entry(item) is var e ? (e.SeriesTmdbId, e.CommunityRating, e.OfficialRating, e.CustomTags?.Length ?? 0) : default;
        Assert.Equal(("42", 8.5f, "TV-14", 1), Facts());

        server.Series.OfficialRating = "TV-MA";
        server.SeriesFailures = 1;
        server.Cache.EnqueueUpdate(item.Id);
        server.Flush();
        Assert.Equal(0, server.SeriesFailures);
        Assert.Equal(("42", 8.5f, "TV-14", 1), Facts());

        server.FlushAfter(FirstRetry);
        Assert.Equal(("42", 8.5f, "TV-MA", 1), Facts());
    }

    /// <summary>
    /// The library's database answers nothing when the logos of a changed title are looked up, nor when it is built. The flush runs
    /// on a timer, where an exception ends the whole server.
    /// </summary>
    [Theory]
    [InlineData(false, 1)]
    [InlineData(true, 1)]
    [InlineData(true, 2)]
    public void AFailedLookupOfAChangedTitleNeverLeavesTheFlush(bool withLogos, int failures)
    {
        var (logos, _, _, dir) = LogoTagTests.Service(_ => IntegrationTransport.Response("{}", 404));
        try
        {
            using var server = new Server(withLogos ? logos : null);
            server.GiveSeriesFacts();
            server.SeriesFailures = failures;
            server.Cache.EnqueueUpdate(server.Series.Id);
            server.Flush();
            Assert.Equal(0, server.SeriesFailures);

            // It comes again by itself.
            server.FlushAfter(FirstRetry);
            Assert.Equal("TV-14", server.Entry(server.Series).OfficialRating);
        }
        finally
        {
            LogoTagTests.Cleanup(logos, dir);
        }
    }

    /// <summary>Nor does it end when the folders a new film lies in cannot be read. The collection above them follows with the next change.</summary>
    [Fact]
    public void AFailedLookupOfTheFolderOfANewFilmNeverLeavesTheFlush()
    {
        using var server = new Server();
        var box = new BoxSet { Id = Guid.NewGuid(), Name = "Folder box", Inside = [server.Movie] };
        server.Items.Add(box);
        server.Cache.BuildFullCache(null, CancellationToken.None);
        Assert.Equal(["eng", "fre"], server.Audio(box));

        var group = new Folder { Id = Guid.NewGuid(), Name = "Phase 1", ParentId = box.Id };
        var late = new Movie { Id = Guid.NewGuid(), Name = "Late", ParentId = group.Id, Media = new Media { Audio = ["jpn"] } };
        (group.Children, box.Inside) = ([late], [server.Movie, group]);
        server.Items.AddRange([group, late]);
        var locked = true;
        server.Library.Setup(l => l.GetItemById<BaseItem>(group.Id)).Returns(() => locked ? throw new InvalidOperationException("database is locked") : group);
        server.Cache.EnqueueUpdate(late.Id);
        server.Flush();
        Assert.Equal(["jpn"], server.Audio(late));

        locked = false;
        server.Cache.EnqueueUpdate(server.Movie.Id);
        server.Flush();
        server.Flush();
        Assert.Equal(["eng", "fre", "jpn"], server.Audio(box));
    }

    /// <summary>
    /// A changed Custom rule is matched again over the whole library, which takes as long as its reads: one of the tags,
    /// none of an item. When that fails no match is taken away, and it is tried again.
    /// </summary>
    [Fact]
    public void ARuleChangeReadsOnlyTheTagsAndKeepsTheMatchesWhenThatFails()
    {
        using var server = new Server();
        server.GiveSeriesFacts();
        server.UseRules("Keep");
        server.Cache.BuildFullCache(null, CancellationToken.None);
        Assert.Single(server.Entry(server.Episode).CustomTags!);

        server.UseRules("Keep", "Extra");
        server.Database.Failures = 1;
        server.Library.Invocations.Clear();
        typeof(TagCacheService).GetMethod("RefreshAllCustomTags", BindingFlags.Instance | BindingFlags.NonPublic)!.Invoke(server.Cache, null);
        Assert.Equal(0, server.Database.Failures);
        Assert.Single(server.Entry(server.Episode).CustomTags!);

        server.Database.Reads = 0;
        server.FlushAfter(FirstRetry);
        Assert.Equal(2, server.Entry(server.Episode).CustomTags!.Length);
        Assert.Equal(2, server.Entry(server.Series).CustomTags!.Length);
        Assert.Null(server.Entry(server.Movie).CustomTags);
        Assert.Equal(1, server.Database.Reads);
        server.Library.Verify(l => l.GetItemList(It.IsAny<InternalItemsQuery>()), Times.Never);
        server.Library.Verify(l => l.GetItemById<BaseItem>(It.IsAny<Guid>()), Times.Never);
    }

    /// <summary>A series got a tag, and what its episodes match cannot be read then: they are matched again, though nothing else happens.</summary>
    [Fact]
    public void AFailedReadAfterATagChangeOfTheSeriesIsTriedAgain()
    {
        using var server = new Server();
        server.UseRules("Keep", "Extra");
        server.Cache.BuildFullCache(null, CancellationToken.None);
        Assert.Null(server.Entry(server.Episode).CustomTags);

        server.GiveSeriesFacts();
        server.Database.Failures = 1;
        server.Cache.EnqueueUpdate(server.Series.Id);
        server.Flush();
        Assert.Equal(0, server.Database.Failures);
        server.FlushAfter(FirstRetry);
        Assert.Equal(2, server.Entry(server.Episode).CustomTags!.Length);
    }

    /// <summary>The same on a native poster, whose remembered entry is matched again when a rule changed.</summary>
    [Fact]
    public async Task AFailedLookupOfTheSeriesKeepsTheMatchesOfANativePoster()
    {
        using var server = new Server();
        server.GiveSeriesFacts();
        server.UseRules("Keep");
        using var native = server.NativePosters();
        var viewer = new Jellyfin.Database.Implementations.Entities.User("viewer", "default", "default") { Id = Guid.NewGuid() };
        async Task<int> Matches() => (await native.GetRenderDataAsync(new DefaultHttpContext(), server.Episode, viewer, null, CancellationToken.None))!.Entry.CustomTags?.Length ?? 0;
        Assert.Equal(1, await Matches());

        server.UseRules("Keep", "Extra");
        server.SeriesFailures = 1;
        Assert.Equal(1, await Matches());
        Assert.Equal(0, server.SeriesFailures);
        Assert.Equal(2, await Matches());
    }

    /// <summary>The season's last episode and its contributors (which a user must all see) come from every episode, read or not.</summary>
    [Fact]
    public void AnEpisodeAFullBuildCouldNotReadStillCountsInItsSeason()
    {
        using var server = new Server();
        var (_, five, six) = server.AddSeason();
        for (var build = 0; build < 2; build++)
        {
            six.Media.Failures = build; // the second build cannot read the last episode's streams, once
            server.Cache.BuildFullCache(null, CancellationToken.None);
            Assert.Equal(0, six.Media.Failures);
            Assert.False(server.Entry(five).EpisodeIndex!.IsLast);
            Assert.True(server.Entry(six).EpisodeIndex!.IsLast);
            Assert.Equal(new[] { five.Id.ToString("N"), six.Id.ToString("N") }.Order(StringComparer.Ordinal), server.Entry(five).StatusEpisodeIds);
        }
    }

    [Fact]
    public void AnItemThatNeverReadsIsTriedFurtherAndFurtherApartAndGivenUpUntilItChangesAgain()
    {
        using var server = new Server();
        server.Media.Failures = int.MaxValue;
        for (var change = 0; change < 2; change++)
        {
            server.Media.Reads = 0;
            server.Cache.EnqueueUpdate(server.Movie.Id);
            server.Flush();
            var reads = 1;
            foreach (var wait in new[] { FirstRetry, TimeSpan.FromMinutes(1), TimeSpan.FromMinutes(5) })
            {
                server.FlushAfter(wait - TimeSpan.FromSeconds(1));
                Assert.Equal(reads, server.Media.Reads);
                server.FlushAfter(TimeSpan.FromSeconds(1));
                Assert.Equal(++reads, server.Media.Reads);
            }

            server.FlushAfter(TimeSpan.FromDays(1));
            Assert.Equal(4, server.Media.Reads); // the change itself and three retries
        }

        Assert.Equal(["eng", "fre"], server.Audio(server.Movie));
    }

    /// <summary>
    /// The nightly reconcile moves its marker past an item it could not read, so nothing said the item was still
    /// behind once the retries were used up. The next reconcile reads it again.
    /// </summary>
    [Fact]
    public void AReconcileReadsTheItemsThatWereGivenUpAgain()
    {
        using var server = new Server();
        server.Media.Audio = ["eng", "fre", "ger"];
        server.Media.Failures = int.MaxValue;
        server.Cache.EnqueueUpdate(server.Movie.Id);
        server.Flush();
        for (var retry = 0; retry < 3; retry++) server.FlushAfter(TimeSpan.FromMinutes(5));

        server.Media.Failures = 0;
        server.FlushAfter(TimeSpan.FromHours(1));
        Assert.Equal(["eng", "fre"], server.Audio(server.Movie));
        server.Cache.ReconcileCache(null, CancellationToken.None);
        Assert.Equal(["eng", "fre", "ger"], server.Audio(server.Movie));

        // Read again, it is an unchanged item like any other.
        server.Media.Reads = 0;
        server.Cache.ReconcileCache(null, CancellationToken.None);
        Assert.Equal(0, server.Media.Reads);
    }

    /// <summary>A season or series rebuilt before its episode reads again took the episode's old facts: it follows with the retry.</summary>
    [Fact]
    public void ARetriedEpisodeBringsItsSeriesAlong()
    {
        using var server = new Server();
        server.Media.Audio = ["eng", "fre", "ger"];
        server.Media.Failures = 1;
        server.Cache.EnqueueUpdate(server.Episode.Id);
        server.Flush();
        server.Cache.EnqueueUpdate(server.Series.Id);
        server.Flush();
        Assert.Equal(["eng", "fre"], server.Audio(server.Series));

        server.FlushAfter(FirstRetry);
        Assert.Equal(["eng", "fre", "ger"], server.Audio(server.Episode));
        Assert.Equal(["eng", "fre", "ger"], server.Audio(server.Series));
    }

    /// <summary>A file that is not there during the build (a drive that is away) is read when it is back, like one that is locked.</summary>
    [Theory]
    [InlineData("movie")]
    [InlineData("episode")]
    [InlineData("series")]
    [InlineData("collection")]
    public void AFirstBuildWithoutTheFileReadsItWhenItIsBack(string kind)
    {
        using var server = new Server();
        server.WriteMatroska("pt-BR");
        var away = server.Media.Path + ".away";
        File.Move(server.Media.Path!, away);
        server.Cache.BuildFullCache(null, CancellationToken.None);
        Assert.Equal(["eng", "por"], server.Audio(server.Item(kind)));

        // Still away at the first retry.
        server.FlushAfter(FirstRetry);
        File.Move(away, server.Media.Path!);
        server.FlushAfter(TimeSpan.FromMinutes(1));
        Assert.Equal(["eng", "pt-br"], server.Audio(server.Item(kind)));
    }

    /// <summary>One that comes back after the last retry is read by the next reconcile.</summary>
    [Fact]
    public void AFileThatIsBackAfterTheLastRetryIsReadByTheNextReconcile()
    {
        using var server = new Server();
        server.WriteMatroska("pt-BR");
        var away = server.Media.Path + ".away";
        File.Move(server.Media.Path!, away);
        server.Cache.BuildFullCache(null, CancellationToken.None);
        for (var retry = 0; retry < 3; retry++) server.FlushAfter(TimeSpan.FromMinutes(5));

        File.Move(away, server.Media.Path!);
        server.FlushAfter(TimeSpan.FromDays(1));
        Assert.Equal(["eng", "por"], server.Audio(server.Movie));
        server.Cache.ReconcileCache(null, CancellationToken.None);
        Assert.Equal(["eng", "pt-br"], server.Audio(server.Movie));
    }

    /// <summary>
    /// A library can list many files that are gone for good, or addresses on the internet that end like a file. Nothing of them is
    /// built again for that, by no retry and no reconcile, and the log says it once.
    /// </summary>
    [Theory]
    [InlineData("/gone/for/good/film.mkv")]
    [InlineData("http://media.test/film.mkv")]
    public void FilesThatStayAwayAreNotBuiltAgain(string path)
    {
        using var server = new Server();
        server.Media.Path = path;
        for (var i = 0; i < 20; i++) server.Items.Add(new Movie { Id = Guid.NewGuid(), Name = "Gone " + i, Media = server.Media });
        server.Cache.BuildFullCache(null, CancellationToken.None);

        server.Media.Reads = 0;
        for (var retry = 0; retry < 3; retry++) server.FlushAfter(TimeSpan.FromMinutes(5));
        server.Cache.ReconcileCache(null, CancellationToken.None);
        server.FlushAfter(TimeSpan.FromDays(1));
        server.Cache.ReconcileCache(null, CancellationToken.None);
        Assert.Equal(0, server.Media.Reads);
        Assert.InRange(server.Log().Split('\n').Count(line => line.Contains("[TagCache]") && (line.Contains("Gave up") || line.Contains("not there"))), 0, 1);
    }
}
