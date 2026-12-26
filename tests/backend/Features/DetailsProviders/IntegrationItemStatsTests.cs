using System.Linq.Expressions;
using Jellyfin.Database.Implementations.Entities;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Audio;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using Moq;
using Database = JE.Tests.Features.Calendar.IntegrationCalendarTests.CalendarDatabase;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;

namespace JE.Tests.Features.DetailsProviders;

[Collection("Plugin singleton")]
public class IntegrationItemStatsTests
{
    /// <summary>
    /// A collection's series are read together: with a read of its seasons and one of its episodes for each, a collection
    /// of 70 series took 140 of them, a second and a half each time its page opened. The numbers are those of the series
    /// one by one.
    /// </summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void TheSeriesOfACollectionAreReadTogetherAndCountAsEachDoesAlone(bool displayMissing)
    {
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid(), DisplayMissingEpisodes = displayMissing };
        var series = Enumerable.Range(1, 5).Select(n => new Series { Id = Guid.NewGuid(), Name = "Series " + n, PresentationUniqueKey = "series-" + n }).ToArray();
        // The third is the second in another folder: Jellyfin shows both as one series.
        series[2].PresentationUniqueKey = series[1].PresentationUniqueKey;
        var items = new Dictionary<BaseItem, (string Series, bool Missing)>();
        foreach (var (show, index) in series.Select((show, index) => (show, index)))
        {
            foreach (var number in Enumerable.Range(1, 2))
            {
                var missing = index == 3 && number == 2;
                var season = new Season { Id = Guid.NewGuid(), SeriesId = show.Id, IndexNumber = number, PresentationUniqueKey = show.PresentationUniqueKey + "-" + number };
                items[season] = (show.PresentationUniqueKey, missing);
                foreach (var episode in Enumerable.Range(1, 3))
                    items[new Episode { Id = Guid.NewGuid(), SeriesId = show.Id, SeasonId = season.Id, ParentIndexNumber = number, IndexNumber = episode, Size = 1L << (3 * index), RunTimeTicks = 10 }] = (show.PresentationUniqueKey, missing);
            }
        }

        var film = new Movie { Id = Guid.NewGuid(), Size = 1L << 40, RunTimeTicks = 1000 };
        using var shelf = new Shelf(user, items);
        foreach (var episode in items.Keys.OfType<Episode>().Where(episode => episode.IndexNumber == 1)) shelf.Mark(episode, played: true);
        var alone = new[] { 0, 1, 3, 4 }.Select(n => shelf.Stats.Compute(user, series[n], null)).ToArray();
        // Both folders of the second series: 12 episodes, of either size.
        Assert.Equal((6 * (1L << 3)) + (6 * (1L << 6)), alone[1].Size);
        Assert.Equal(displayMissing ? 60 : 30, alone[2].TotalRuntimeTicks);
        Assert.Equal(20, alone[0].TotalPlaybackTicks);

        shelf.Library.Invocations.Clear();
        var together = shelf.Stats.Compute(user, new Collection([.. series, film]), null);
        Assert.Equal(alone.Sum(stats => stats.Size) + film.Size, together.Size);
        Assert.Equal(alone.Sum(stats => stats.TotalRuntimeTicks) + 1000, together.TotalRuntimeTicks);
        Assert.Equal(alone.Sum(stats => stats.TotalPlaybackTicks), together.TotalPlaybackTicks);
        // The seasons whole, the episodes as ids: an episode as Jellyfin makes it is what took the time.
        shelf.Library.Verify(l => l.GetItemList(It.IsAny<InternalItemsQuery>()), Times.Once);
        shelf.Library.Verify(l => l.GetItemIds(It.IsAny<InternalItemsQuery>()), Times.Once);
    }

    /// <summary>
    /// What JE reads itself knows no limits. An episode the user may not see counts neither for a series nor for a season,
    /// whether Jellyfin shows specials within seasons (then JE reads the series) or not (then Jellyfin reads the season).
    /// </summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void AnEpisodeTheUserMayNotSeeDoesNotCount(bool specialsWithinSeasons)
    {
        var (user, series, season, items) = OneSeason(3);
        var hidden = items.Keys.OfType<Episode>().Last();
        using var shelf = new Shelf(user, items, specialsWithinSeasons) { Hidden = hidden };
        foreach (var episode in items.Keys.OfType<Episode>()) shelf.Mark(episode, played: true);
        foreach (var root in new BaseItem[] { series, season })
        {
            var stats = shelf.Stats.Compute(user, root, null);
            Assert.Equal((200, 20, 20), (stats.Size, stats.TotalRuntimeTicks, stats.TotalPlaybackTicks));
        }
    }

    /// <summary>
    /// Jellyfin shows a special within the season it was aired in, when that is switched on, and keeps the number of that
    /// season among the facts of an episode that have no column.
    /// </summary>
    [Theory]
    [InlineData(true, "{\"AirsBeforeSeasonNumber\":1,\"Name\":\"x\"}", 500)]
    [InlineData(true, "{\"AirsBeforeSeasonNumber\":7,\"AirsAfterSeasonNumber\":1}", 500)]
    [InlineData(true, "{\"AirsAfterSeasonNumber\":2}", 300)]
    [InlineData(true, "{\"Name\":\"no SeasonNumber\"}", 300)]
    [InlineData(true, null, 300)]
    // As Jellyfin reads it: an empty value, a number written as text, and facts that are damaged and count as none.
    [InlineData(true, "{\"AirsBeforeSeasonNumber\":null}", 300)]
    [InlineData(true, "{\"AirsBeforeSeasonNumber\":\"1\"}", 500)]
    [InlineData(true, "{\"AirsBeforeSeasonNumber\":\"first\"}", 300)]
    [InlineData(true, "{\"AirsBeforeSeasonNumber\":1,", 300)]
    [InlineData(true, "[\"AirsBeforeSeasonNumber\"]", 300)]
    [InlineData(false, "{\"AirsBeforeSeasonNumber\":1}", 300)]
    public void ASpecialCountsForTheSeasonItWasAiredIn(bool specialsWithinSeasons, string? facts, long expected)
    {
        var (user, series, season, items) = OneSeason(3);
        var specials = new Season { Id = Guid.NewGuid(), SeriesId = series.Id, IndexNumber = 0, PresentationUniqueKey = "series-0" };
        var special = new Episode { Id = Guid.NewGuid(), SeriesId = series.Id, SeasonId = specials.Id, ParentIndexNumber = 0, IndexNumber = 1, Size = 200, RunTimeTicks = 10 };
        items[specials] = items[special] = (series.PresentationUniqueKey, false);
        using var shelf = new Shelf(user, items, specialsWithinSeasons, id => id == special.Id ? facts : null);
        Assert.Equal(expected, shelf.Stats.Compute(user, season, null).Size);
        // The series counts it once, whichever of its seasons show it.
        Assert.Equal(500, shelf.Stats.Compute(user, series, null).Size);
    }

    /// <summary>
    /// The versions of an episode are only known to the whole item, and which of two marks that contradict each other
    /// counts is Jellyfin's to say. Everything else is a column.
    /// </summary>
    [Fact]
    public void VersionsAndMarksThatContradictEachOtherAreLeftToJellyfin()
    {
        var (user, series, _, items) = OneSeason(4);
        var episodes = items.Keys.OfType<Episode>().ToArray();
        var versions = new Mock<Episode> { CallBase = true };
        versions.Setup(episode => episode.GetMediaSources(false)).Returns([new() { Id = "a", Size = 1000, RunTimeTicks = 50 }, new() { Id = "b", Size = 3000, RunTimeTicks = 70 }]);
        using var shelf = new Shelf(user, items);
        shelf.Library.Setup(l => l.GetItemIdsWithAlternateVersions(It.IsAny<IReadOnlyList<Guid>>())).Returns(new HashSet<Guid> { episodes[0].Id });
        shelf.Library.Setup(l => l.GetItemById(episodes[0].Id)).Returns(versions.Object);
        shelf.Mark(episodes[1], played: false, position: 4);
        shelf.Mark(episodes[1], played: false, position: 4, key: "by-another-number"); // the same said twice
        shelf.Mark(episodes[2], played: false, position: 3);
        shelf.Mark(episodes[2], played: true, key: "by-another-number");
        shelf.Marks.Setup(m => m.GetUserDataBatch(It.IsAny<IReadOnlyList<BaseItem>>(), user)).Returns((IReadOnlyList<BaseItem> asked, User _) =>
        {
            Assert.Equal(episodes[2].Id, Assert.Single(asked).Id);
            return new Dictionary<Guid, UserItemData> { [episodes[2].Id] = new() { Key = "test", PlaybackPositionTicks = 3 } };
        });

        var stats = shelf.Stats.Compute(user, series, null);
        Assert.Equal((4300, 80, 7), (stats.Size, stats.TotalRuntimeTicks, stats.TotalPlaybackTicks));
        Assert.Equal(3000, shelf.Stats.Compute(user, series, "b").Size);
        Assert.Equal(100, shelf.Stats.Compute(user, series, episodes[3].Id.ToString("N")).Size);
    }

    /// <summary>A series with one season of <paramref name="count"/> episodes, each of 100 bytes and 10 ticks.</summary>
    private static (User User, Series Series, Season Season, Dictionary<BaseItem, (string Series, bool Missing)> Items) OneSeason(int count)
    {
        var series = new Series { Id = Guid.NewGuid(), PresentationUniqueKey = "series" };
        var season = new Season { Id = Guid.NewGuid(), SeriesId = series.Id, IndexNumber = 1, PresentationUniqueKey = "series-1" };
        var items = new Dictionary<BaseItem, (string Series, bool Missing)> { [season] = ("series", false), [series] = ("", false) };
        foreach (var number in Enumerable.Range(1, count))
            items[new Episode { Id = Guid.NewGuid(), SeriesId = series.Id, SeasonId = season.Id, ParentIndexNumber = 1, IndexNumber = number, Size = 100, RunTimeTicks = 10 }] = ("series", false);
        return (new User("viewer", "default", "default") { Id = Guid.NewGuid() }, series, season, items);
    }

    /// <summary>Series with their seasons and episodes, in Jellyfin's database and as Jellyfin answers for one user.</summary>
    private sealed class Shelf : IDisposable
    {
        private readonly Database database = new();
        private readonly User user;
        private readonly (ILibraryManager, MediaBrowser.Controller.Configuration.IServerConfigurationManager, MediaBrowser.Controller.LiveTv.IRecordingsManager) before = (BaseItem.LibraryManager, BaseItem.ConfigurationManager, Video.RecordingsManager);

        public Shelf(User user, Dictionary<BaseItem, (string Series, bool Missing)> items, bool specialsWithinSeasons = true, Func<Guid, string?>? facts = null)
        {
            this.user = user;
            using (var db = database.CreateDbContext())
            {
                db.BaseItems.AddRange(items.Select(item => new BaseItemEntity
                {
                    Id = item.Key.Id, Type = item.Key.GetType().FullName!, SeriesPresentationUniqueKey = item.Value.Series, Size = item.Key.Size, RunTimeTicks = item.Key.RunTimeTicks,
                    ParentIndexNumber = item.Key.ParentIndexNumber, IndexNumber = item.Key.IndexNumber, SeriesId = (item.Key as IHasSeries)?.SeriesId, SeasonId = (item.Key as Episode)?.SeasonId, Data = facts?.Invoke(item.Key.Id),
                }));
                db.SaveChanges();
            }

            IEnumerable<BaseItem> Answer(InternalItemsQuery q)
            {
                Assert.Same(user, q.User);
                return items.Where(item => q.IncludeItemTypes.Contains(item.Key.GetBaseItemKind()) && item.Key != Hidden
                    && (q.ItemIds.Length > 0 ? q.ItemIds.Contains(item.Key.Id) : q.SeriesPresentationUniqueKey == item.Value.Series || q.AncestorWithPresentationUniqueKey is { } season && item.Key is Episode episode && items.Keys.OfType<Season>().Any(held => held.Id == episode.SeasonId && held.PresentationUniqueKey == season))
                    && (q.IsMissing == null || q.IsMissing == item.Value.Missing)).Select(item => item.Key);
            }

            Library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Answer(q).ToList());
            Library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Answer(q).Select(item => item.Id).ToList());
            Library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => items.Keys.FirstOrDefault(item => item.Id == id));
            Library.Setup(l => l.GetItemIdsWithAlternateVersions(It.IsAny<IReadOnlyList<Guid>>())).Returns(new HashSet<Guid>());
            Library.Setup(l => l.Sort(It.IsAny<IEnumerable<BaseItem>>(), user, It.IsAny<IEnumerable<Jellyfin.Data.Enums.ItemSortBy>>(), It.IsAny<Jellyfin.Database.Implementations.Enums.SortOrder>()))
                .Returns((IEnumerable<BaseItem> all, User _, IEnumerable<Jellyfin.Data.Enums.ItemSortBy> _, Jellyfin.Database.Implementations.Enums.SortOrder _) => all);
            // Whole items, as when Jellyfin reads a season: their marks from the same place.
            Marks.Setup(m => m.GetUserDataBatch(It.IsAny<IReadOnlyList<BaseItem>>(), user)).Returns((IReadOnlyList<BaseItem> asked, User _) =>
            {
                using var db = database.CreateDbContext();
                return db.UserData.AsEnumerable().Where(mark => asked.Any(item => item.Id == mark.ItemId)).ToDictionary(mark => mark.ItemId, mark => new UserItemData { Key = "test", Played = mark.Played, PlaybackPositionTicks = mark.PlaybackPositionTicks });
            });
            BaseItem.LibraryManager = Library.Object;
            Video.RecordingsManager = Mock.Of<MediaBrowser.Controller.LiveTv.IRecordingsManager>();
            BaseItem.ConfigurationManager = Mock.Of<MediaBrowser.Controller.Configuration.IServerConfigurationManager>(c => c.Configuration == new MediaBrowser.Model.Configuration.ServerConfiguration { DisplaySpecialsWithinSeasons = specialsWithinSeasons });
            Stats = new ItemStatsService(Library.Object, Marks.Object, database);
        }

        public Mock<ILibraryManager> Library { get; } = new();
        public Mock<IUserDataManager> Marks { get; } = new();
        public ItemStatsService Stats { get; }
        public BaseItem? Hidden { get; init; }

        public void Mark(BaseItem item, bool played, long position = 0, string key = "key")
        {
            using var db = database.CreateDbContext();
            db.UserData.Add(new UserData { ItemId = item.Id, Item = null, UserId = user.Id, User = null, CustomDataKey = key, Played = played, PlaybackPositionTicks = position });
            db.SaveChanges();
        }

        public void Dispose() => (BaseItem.LibraryManager, BaseItem.ConfigurationManager, Video.RecordingsManager) = before;
    }

    /// <summary>A collection with these titles, all of which the user may see.</summary>
    private sealed class Collection(IReadOnlyList<BaseItem> titles) : Folder
    {
        public override IReadOnlyList<BaseItem> GetChildren(User user, bool includeLinkedChildren, InternalItemsQuery? query = null) => titles;
    }

    [Theory]
    [InlineData(false, 25L, 100L, 25)]
    [InlineData(true, 0L, 100L, 100)]
    [InlineData(false, 150L, 100L, 100)]
    [InlineData(false, -20L, 100L, 0)]
    [InlineData(false, 20L, 0L, 0)]
    public void ProgressUsesUserScopedDataAndClampsToWholePercent(bool watched, long position, long runtime, int expected)
    {
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var item = new Audio { Id = Guid.NewGuid(), Size = 2048, RunTimeTicks = runtime };
        var data = new UserItemData { Key = "test", Played = watched, PlaybackPositionTicks = position };
        var manager = new Mock<IUserDataManager>();
        manager.Setup(m => m.GetUserDataBatch(It.IsAny<IReadOnlyList<BaseItem>>(), user)).Returns(new Dictionary<Guid, UserItemData> { [item.Id] = data });
        var result = new ItemStatsService(Mock.Of<ILibraryManager>(), manager.Object, new Database()).Compute(user, item, null);
        Assert.Equal(2048, result.Size); Assert.Equal(expected, result.Progress);
        Assert.Equal(runtime, result.TotalRuntimeTicks);
        Assert.Equal(watched ? runtime : position, result.TotalPlaybackTicks);
        manager.VerifyAll();
    }

    [Fact]
    public void FolderTraversalDeduplicatesLeavesAndCyclesAndIgnoresNonPlayableItems()
    {
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var item = new Audio { Id = Guid.NewGuid(), Size = 2048, RunTimeTicks = 100 };
        var folder = new Mock<Folder>(); folder.Object.Id = Guid.NewGuid();
        // Jellyfin 10 has additional optional arguments; describe the same
        // user-scoped call explicitly so Moq sees their real default values.
        var method = typeof(Folder).GetMethods().Single(m => m.Name == "GetChildren" && m.GetParameters().Length >= 2 && m.GetParameters()[0].ParameterType == typeof(User) && m.GetParameters()[1].ParameterType == typeof(bool) && m.GetParameters().Skip(2).All(p => p.IsOptional));
        var parameter = Expression.Parameter(typeof(Folder), "folder");
        var arguments = method.GetParameters().Select((p, i) => (Expression)Expression.Constant(i == 0 ? user : i == 1 ? true : p.DefaultValue, p.ParameterType));
        var children = Expression.Lambda<Func<Folder, IEnumerable<BaseItem>>>(Expression.Call(parameter, method, arguments), parameter);
        folder.Setup(children).Returns(new BaseItem[] { item, item, folder.Object, new Person { Id = Guid.NewGuid() } });
        var manager = new Mock<IUserDataManager>();
        manager.Setup(m => m.GetUserDataBatch(It.Is<IReadOnlyList<BaseItem>>(items => items.Count == 1 && items[0] == item), user)).Returns(new Dictionary<Guid, UserItemData>());
        var result = new ItemStatsService(Mock.Of<ILibraryManager>(), manager.Object, new Database()).Compute(user, folder.Object, null);
        Assert.Equal(2048, result.Size); Assert.Equal(100, result.TotalRuntimeTicks);
        folder.Verify(children, Times.Once);
    }

    [Fact]
    public void SelectedMediaSourceControlsSizeCaseInsensitivelyWithoutChangingRuntime()
    {
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var item = new Audio { Id = Guid.NewGuid(), Size = 2048, RunTimeTicks = 100 };
        var manager = new Mock<IUserDataManager>();
        manager.Setup(m => m.GetUserDataBatch(It.IsAny<IReadOnlyList<BaseItem>>(), user)).Returns(new Dictionary<Guid, UserItemData>());
        var service = new ItemStatsService(Mock.Of<ILibraryManager>(), manager.Object, new Database());
        Assert.Equal(2048, service.Compute(user, item, item.Id.ToString("N").ToUpperInvariant()).Size);
        var missing = service.Compute(user, item, Guid.NewGuid().ToString("N"));
        Assert.Equal(0, missing.Size); Assert.Equal(100, missing.TotalRuntimeTicks); Assert.Equal(0, missing.Progress);
    }
}
