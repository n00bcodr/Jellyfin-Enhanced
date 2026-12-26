using System.Text.Json;
using System.Text.Json.Nodes;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using Moq;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// The Status Tags schedule and milestone facts on Series/Season/Episode
/// entries: built over the container's episodes the same way by the full build
/// and an on-demand rebuild, and dropped per user when an episode they came
/// from is hidden.
/// </summary>
[Collection("Plugin singleton")]
public class StatusTagsCacheFactsTests
{
    private sealed class Episode : MediaBrowser.Controller.Entities.TV.Episode
    {
        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution) =>
            [new() { MediaStreams = [new() { Type = MediaStreamType.Video, Height = 1080 }] }];
    }

    private static long Ms(DateTime value) => new DateTimeOffset(DateTime.SpecifyKind(value, DateTimeKind.Utc)).ToUnixTimeMilliseconds();

    [Theory]
    [InlineData("add")]
    [InlineData("remove")]
    [InlineData("hide")]
    public void IncrementalEpisodeChangesRefreshEverySibling(string change)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var series = new Series { Id = Guid.NewGuid() };
        var season = new Season { Id = Guid.NewGuid(), SeriesId = series.Id, ParentId = series.Id, IndexNumber = 1 };
        Episode Make(int number) => new() { Id = Guid.NewGuid(), SeriesId = series.Id, SeasonId = season.Id,
            ParentId = season.Id, ParentIndexNumber = 1, IndexNumber = number, DateCreated = DateTime.UtcNow.AddDays(-1) };
        var e5 = Make(5);
        var e6 = Make(6);
        var all = new List<BaseItem> { series, season, e5 };
        if (change == "remove") all.Add(e6);
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var library = new Mock<ILibraryManager>();
        IEnumerable<BaseItem> Select(InternalItemsQuery q)
        {
            IEnumerable<BaseItem> selected = all;
            if (q.User != null && change == "hide") selected = selected.Where(i => i.Id != e6.Id);
            if (q.ItemIds?.Length > 0) selected = selected.Where(i => q.ItemIds.Contains(i.Id));
            else if (q.IncludeItemTypes?.Length > 0) selected = selected.Where(i => q.IncludeItemTypes.Contains(i.GetBaseItemKind()));
            if (q.ParentId != Guid.Empty) selected = selected.Where(i => i is Episode e && (q.ParentId == series.Id || e.SeasonId == q.ParentId));
            return selected.Skip(q.StartIndex ?? 0).Take(q.Limit ?? int.MaxValue);
        }
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).Select(i => i.Id).ToArray());
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).ToArray());
        library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) => all.SingleOrDefault(i => i.Id == id));
        library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => all.SingleOrDefault(i => i.Id == id));
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        cache.BuildFullCache(null, CancellationToken.None);
        if (change == "remove") { all.Remove(e6); cache.EnqueueRemoval(e6.Id); }
        else { all.Add(e6); cache.EnqueueUpdate(e6.Id); }
        cache.EnqueueUpdate(season.Id);
        cache.EnqueueUpdate(series.Id);
        typeof(TagCacheService).GetMethod("FlushPending", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.Invoke(cache, null);
        Assert.True(cache.TryGetEntry(e5.Id, out var entry));
        Assert.Equal(change == "remove", entry.EpisodeIndex!.IsLast);
        Assert.Equal(all.OfType<Episode>().Select(e => e.Id.ToString("N")).Order(StringComparer.Ordinal), entry.StatusEpisodeIds);
        if (change == "hide")
        {
            var filtered = cache.GetCacheForUser(user, out _, out _, out var revision)[e5.Id.ToString("N")];
            Assert.Null(filtered.EpisodeIndex);
            var native = cache.FilterForUser(entry, Guid.Empty, user, includeStatus: true);
            Assert.Null(native.EpisodeIndex);
            Assert.NotNull(entry.EpisodeIndex); // native filtering cannot mutate the shared cache
            Assert.Null(entry.QualityEpisodeIds); // status visibility cannot depend on quality contributors
            Assert.NotEqual("all", revision);
        }
    }

    // Some files' names give an episode the end number 0. Jellyfin keeps it, and it ends nothing.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void AnEndNumberOfZeroLeavesTheFinaleWhereItIs(bool changedLater)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var series = new Series { Id = Guid.NewGuid() };
        var season = new Season { Id = Guid.NewGuid(), SeriesId = series.Id, IndexNumber = 1 };
        Episode Make(int number) => new() { Id = Guid.NewGuid(), SeriesId = series.Id, SeasonId = season.Id, ParentId = season.Id, ParentIndexNumber = 1, IndexNumber = number, DateCreated = DateTime.UtcNow.AddDays(-1) };
        var before = Make(5);
        var finale = Make(6);
        if (!changedLater) finale.IndexNumberEnd = 0;
        var all = new BaseItem[] { series, season, before, finale };
        IEnumerable<BaseItem> Select(InternalItemsQuery q)
        {
            IEnumerable<BaseItem> selected = all;
            if (q.ItemIds?.Length > 0) selected = selected.Where(i => q.ItemIds.Contains(i.Id));
            else if (q.IncludeItemTypes?.Length > 0) selected = selected.Where(i => q.IncludeItemTypes.Contains(i.GetBaseItemKind()));
            if (q.ParentId != Guid.Empty) selected = selected.Where(i => i is Episode e && (q.ParentId == series.Id || e.SeasonId == q.ParentId));
            return selected.Skip(q.StartIndex ?? 0).Take(q.Limit ?? int.MaxValue);
        }
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).Select(i => i.Id).ToArray());
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).ToArray());
        library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) => all.SingleOrDefault(i => i.Id == id));
        library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => all.SingleOrDefault(i => i.Id == id));
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        cache.BuildFullCache(null, CancellationToken.None);
        if (changedLater)
        {
            finale.IndexNumberEnd = 0;
            cache.EnqueueUpdate(finale.Id);
            cache.EnqueueUpdate(season.Id);
            typeof(TagCacheService).GetMethod("FlushPending", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.Invoke(cache, null);
        }

        Assert.True(cache.TryGetEntry(before.Id, out var beforeEntry));
        Assert.True(cache.TryGetEntry(finale.Id, out var finaleEntry));
        Assert.Equal((false, true), (beforeEntry.EpisodeIndex!.IsLast, finaleEntry.EpisodeIndex!.IsLast));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void ThreeHundredSiblingsShareContributorsAcrossUnchangedRefreshes(bool reloadSnapshot)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var series = new Series { Id = Guid.NewGuid() };
        var season = new Season { Id = Guid.NewGuid(), SeriesId = series.Id, ParentId = series.Id, IndexNumber = 1 };
        var episodes = Enumerable.Range(1, 300).Select(n => new Episode { Id = Guid.NewGuid(),
            SeriesId = series.Id, SeasonId = season.Id, ParentId = season.Id, ParentIndexNumber = 1,
            IndexNumber = n, DateCreated = DateTime.UtcNow.AddDays(-1) }).ToArray();
        var all = new BaseItem[] { series, season }.Concat(episodes).ToArray();
        IEnumerable<BaseItem> Select(InternalItemsQuery q)
        {
            IEnumerable<BaseItem> selected = all;
            if (q.ItemIds?.Length > 0) selected = selected.Where(i => q.ItemIds.Contains(i.Id));
            else if (q.IncludeItemTypes?.Length > 0) selected = selected.Where(i => q.IncludeItemTypes.Contains(i.GetBaseItemKind()));
            if (q.ParentId != Guid.Empty) selected = selected.OfType<Episode>().Where(e => q.ParentId == series.Id || q.ParentId == e.SeasonId);
            return selected.Skip(q.StartIndex ?? 0).Take(q.Limit ?? int.MaxValue);
        }
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).Select(i => i.Id).ToArray());
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).ToArray());
        library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) => all.SingleOrDefault(i => i.Id == id));
        library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => all.SingleOrDefault(i => i.Id == id));
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        cache.BuildFullCache(null, CancellationToken.None);
        if (reloadSnapshot) cache.LoadFromDisk();
        Assert.True(cache.TryGetEntry(episodes[0].Id, out var first));
        var sources = first.StatusEpisodeIds;
        var unchangedStamp = first.LastUpdated;
        // Renumber the last episode without changing the contributor set. Both
        // the episode rebuild and sibling refresh must reuse the canonical list.
        episodes[^1].IndexNumber = 301;
        cache.EnqueueUpdate(episodes[^1].Id);
        cache.EnqueueUpdate(season.Id);
        // Work, not time: looking the 300 siblings up, or listing their ids, again for each of them shows here on any machine.
        var reads = library.Invocations.Count;
        var allocated = GC.GetAllocatedBytesForCurrentThread();
        typeof(TagCacheService).GetMethod("FlushPending", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.Invoke(cache, null);
        allocated = GC.GetAllocatedBytesForCurrentThread() - allocated;
        reads = library.Invocations.Count - reads;
        Assert.True(reads <= 30, $"300 sibling refresh asked the library {reads} times");
        Assert.True(allocated < 6_500_000, $"300 sibling refresh allocated {allocated} bytes");
        foreach (var episode in episodes)
        {
            Assert.True(cache.TryGetEntry(episode.Id, out var entry));
            Assert.Same(sources, entry.StatusEpisodeIds);
        }
        Assert.True(cache.TryGetEntry(episodes[0].Id, out var unchanged));
        Assert.Equal(unchangedStamp, unchanged.LastUpdated);
        Assert.True(cache.TryGetEntry(episodes[^1].Id, out var last));
        Assert.Equal(301, last.EpisodeIndex!.Episode);
        Assert.True(last.EpisodeIndex.IsLast);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void SnapshotLoadAgesFutureEpisodesWithoutMetadataChanges(bool legacySnapshot)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var series = new Series { Id = Guid.NewGuid() };
        var season = new Season { Id = Guid.NewGuid(), SeriesId = series.Id, IndexNumber = 2 };
        var episode = new Episode { Id = Guid.NewGuid(), SeriesId = series.Id, SeasonId = season.Id,
            ParentIndexNumber = 2, IndexNumber = 1, PremiereDate = DateTime.UtcNow.AddHours(-1), DateCreated = DateTime.UtcNow.AddDays(-2) };
        var all = new BaseItem[] { series, season, episode };
        var library = new Mock<ILibraryManager>();
        library.Setup(x => x.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) => all.SingleOrDefault(i => i.Id == id));
        library.Setup(x => x.GetItemList(It.IsAny<InternalItemsQuery>())).Returns(new BaseItem[] { episode });
        // Yesterday this episode was still scheduled for tomorrow. No item has been saved since.
        var entries = all.ToDictionary(i => i.Id.ToString("N"), i => new TagCacheEntry { Type = i.GetBaseItemKind().ToString() });
        foreach (var container in new BaseItem[] { series, season })
        {
            var facts = new StatusTagsEpisodeFacts(container is Season, 2);
            typeof(StatusTagsEpisodeFacts).GetField("_now", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.SetValue(facts, DateTime.UtcNow.AddDays(-1));
            facts.Note(episode.Id, episode.DateCreated, episode.PremiereDate, 2, 1);
            facts.ApplyTo(entries[container.Id.ToString("N")]);
            Assert.Null(facts.LatestAired);
        }
        // Snapshots without the optional boundary have the episode dates but no boundary field.
        var cachedEpisode = entries[episode.Id.ToString("N")];
        cachedEpisode.PremiereDate = Ms(episode.PremiereDate!.Value);
        cachedEpisode.SeriesId = series.Id.ToString("N");
        cachedEpisode.SeasonNumber = 2;
        var cachedSeason = entries[season.Id.ToString("N")];
        cachedSeason.SeriesId = series.Id.ToString("N");
        cachedSeason.SeasonNumber = 2;
        var snapshot = JsonSerializer.SerializeToNode(new
        {
            SchemaVersion = TagCacheService.CurrentCacheSchemaVersion, Version = 7, LastModified = 200, LastReconciledUtcTicks = DateTime.UtcNow.AddDays(-1).Ticks, Items = entries,
        })!;
        if (legacySnapshot)
            foreach (var (_, entry) in snapshot["Items"]!.AsObject()) entry!.AsObject().Remove("NextEpisodePremiere");
        Directory.CreateDirectory(f.Core.ConfigRoot);
        File.WriteAllText(Path.Combine(f.Core.ConfigRoot, "tag-cache.json"), snapshot.ToJsonString());
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        cache.LoadFromDisk();
        foreach (var container in new BaseItem[] { series, season })
        {
            Assert.True(cache.TryGetEntry(container.Id, out var entry));
            Assert.Equal(Ms(episode.PremiereDate.Value), entry.LatestEpisodeAired);
            Assert.Equal(1, entry.LatestEpisodeIndex!.Episode);
            Assert.Equal(2, entry.SeasonPremiere!.Season);
            Assert.Null(entry.GetType().GetProperty("NextEpisodePremiere")?.GetValue(entry));
        }
    }

    [Fact]
    public void SeriesSeasonAndEpisodeEntriesCarryTheFactsTheBadgesRead()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var series = new Series { Id = Guid.NewGuid(), Name = "Show", Status = SeriesStatus.Ended };
        var season1 = new Season { Id = Guid.NewGuid(), ParentId = series.Id, SeriesId = series.Id, IndexNumber = 1, Name = "Season 1" };
        var season2 = new Season { Id = Guid.NewGuid(), ParentId = series.Id, SeriesId = series.Id, IndexNumber = 2, Name = "Season 2" };
        var specials = new Season { Id = Guid.NewGuid(), ParentId = series.Id, SeriesId = series.Id, IndexNumber = 0, Name = "Specials" };
        Episode Make(Season season, int number, DateTime aired, DateTime added) => new()
        {
            Id = Guid.NewGuid(), Name = $"S{season.IndexNumber}E{number}", IndexNumber = number, ParentIndexNumber = season.IndexNumber,
            PremiereDate = aired, DateCreated = added, SeriesId = series.Id, ParentId = season.Id, SeasonId = season.Id, Genres = ["Drama"],
        };
        var s1e1 = Make(season1, 1, new DateTime(2025, 1, 1), new DateTime(2025, 1, 2));
        var s1e2 = Make(season1, 2, new DateTime(2025, 1, 8), new DateTime(2025, 1, 9));
        var s2e1 = Make(season2, 1, new DateTime(2026, 10, 1), new DateTime(2026, 10, 2, 10, 0, 0));
        var s2e2 = Make(season2, 2, new DateTime(2026, 10, 8), new DateTime(2026, 10, 2, 11, 0, 0));
        // A special that aired (and was added) last: never a new season or the newest episode of the series.
        var special = Make(specials, 1, new DateTime(2026, 10, 20), new DateTime(2026, 10, 21));
        var episodes = new List<Episode> { s1e1, s1e2, s2e1, s2e2, special };
        var all = new BaseItem[] { series, season1, season2, specials }.Concat(episodes).ToArray();
        var library = new Mock<ILibraryManager>();
        IEnumerable<BaseItem> Select(InternalItemsQuery q)
        {
            IEnumerable<BaseItem> selected = all;
            if (q.ItemIds?.Length > 0) selected = selected.Where(i => q.ItemIds.Contains(i.Id));
            else if (q.IncludeItemTypes?.Length > 0) selected = selected.Where(i => q.IncludeItemTypes.Contains(i.GetBaseItemKind()));
            if (q.ParentId != Guid.Empty) selected = selected.OfType<Episode>().Where(e => q.ParentId == series.Id || e.SeasonId == q.ParentId);
            return selected.Skip(q.StartIndex ?? 0).Take(q.Limit ?? int.MaxValue);
        }
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).Select(i => i.Id).ToArray());
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).ToArray());
        library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => all.SingleOrDefault(i => i.Id == id));
        library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) => all.SingleOrDefault(i => i.Id == id));
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        cache.BuildFullCache(null, CancellationToken.None);

        Assert.True(cache.TryGetEntry(series.Id, out var builtSeries));
        Assert.Equal("Ended", builtSeries.Status);
        Assert.Equal(Ms(new DateTime(2026, 10, 8)), builtSeries.LatestEpisodeAired);
        Assert.Equal(new TagEpisodeIndex { Season = 2, Episode = 2, IsLast = true }, builtSeries.LatestEpisodeIndex);
        Assert.Equal(new TagSeasonPremiere { Season = 2, Aired = Ms(new DateTime(2026, 10, 1)) }, builtSeries.SeasonPremiere);
        Assert.Null(builtSeries.SeasonAddedSpan); // seasons only
        Assert.Equal(episodes.Select(e => e.Id.ToString("N")).Order(StringComparer.Ordinal), builtSeries.StatusEpisodeIds);
        Assert.Equal(Ms(new DateTime(2026, 10, 21)), builtSeries.LatestEpisodeAdded); // unchanged: every episode counts for New Episode

        Assert.True(cache.TryGetEntry(season2.Id, out var builtSeason));
        Assert.Null(builtSeason.Status);
        Assert.Equal(new TagEpisodeIndex { Season = 2, Episode = 2, IsLast = true }, builtSeason.LatestEpisodeIndex);
        Assert.Equal(new TagSeasonPremiere { Season = 2, Aired = Ms(new DateTime(2026, 10, 1)) }, builtSeason.SeasonPremiere);
        Assert.Equal(new TagAddedSpan { First = Ms(new DateTime(2026, 10, 2, 10, 0, 0)), Last = Ms(new DateTime(2026, 10, 2, 11, 0, 0)), Count = 2, CoveredThrough = 2 }, builtSeason.SeasonAddedSpan);

        // A Specials season counts its own episodes.
        Assert.True(cache.TryGetEntry(specials.Id, out var builtSpecials));
        Assert.Equal(new TagEpisodeIndex { Season = 0, Episode = 1, IsLast = true }, builtSpecials.LatestEpisodeIndex);

        Assert.True(cache.TryGetEntry(s2e2.Id, out var builtEpisode));
        Assert.Equal(Ms(new DateTime(2026, 10, 8)), builtEpisode.PremiereDate);
        Assert.Equal(2, builtEpisode.SeasonNumber);
        Assert.Equal(2, builtEpisode.EpisodeNumber);
        Assert.Null(builtEpisode.LatestEpisodeIndex);
        Assert.Equal(new TagEpisodeIndex { Season = 2, Episode = 2, IsLast = true }, builtEpisode.EpisodeIndex);

        // The incremental path (one container rebuilt on its own) builds the same facts.
        foreach (var container in new BaseItem[] { series, season1, season2, specials })
        {
            var expected = cache.BuildEntryOnDemand(container);
            Assert.True(cache.TryGetEntry(container.Id, out var actual));
            Assert.True(SameFacts(expected!, actual), container.Name);
        }
    }

    [Fact]
    public void MissingEpisodeOneAndFutureEpisodesCannotSupplyAnAiredPremiere()
    {
        var facts = new StatusTagsEpisodeFacts(false, null);
        facts.Note(Guid.NewGuid(), DateTime.UtcNow, DateTime.UtcNow.AddDays(-1), 2, 2);
        facts.Note(Guid.NewGuid(), DateTime.UtcNow, DateTime.UtcNow.AddDays(1), 3, 1);
        Assert.Null(facts.SeasonPremiere);
        Assert.Equal(2, facts.LatestIndex!.Episode);
        Assert.Equal(2, facts.LatestIndex.Season);
    }

    [Fact]
    public void EveryEpisodeContributesToTheSeasonSpanAndItsAccessSources()
    {
        var facts = new StatusTagsEpisodeFacts(true, 2);
        var ids = Enumerable.Range(1, 3).Select(_ => Guid.NewGuid()).ToArray();
        for (var i = 0; i < ids.Length; i++) facts.Note(ids[i], new DateTime(2026, 10, 20 + i), new DateTime(2026, 1, 1 + i), 2, i + 1);
        Assert.Equal(3, facts.AddedSpan!.Count);
        Assert.Equal(ids.Select(id => id.ToString("N")).Order(StringComparer.Ordinal), facts.SourceIds);
        facts.Note(Guid.NewGuid(), default, null, 2, 4);
        Assert.Null(facts.AddedSpan); // A missing date cannot establish that all were recently added.
        Assert.False(facts.LatestIndex!.IsLast);
    }

    private static bool SameFacts(TagCacheEntry a, TagCacheEntry b) =>
        a.Status == b.Status && a.LatestEpisodeAired == b.LatestEpisodeAired && a.LatestEpisodeIndex == b.LatestEpisodeIndex
        && a.SeasonPremiere == b.SeasonPremiere && a.SeasonAddedSpan == b.SeasonAddedSpan
        && (a.StatusEpisodeIds ?? []).SequenceEqual(b.StatusEpisodeIds ?? []);

    [Fact]
    public void FactsSurviveTheDiskSnapshotAndCountInContentEqualsAndClone()
    {
        var entry = new TagCacheEntry
        {
            Type = "Season", Status = "Continuing", NextEpisodePremiere = 20, LatestEpisodeAired = 10, LatestEpisodeIndex = new() { Season = 1, Episode = 2 },
            SeasonPremiere = new() { Season = 1, Aired = 5 }, SeasonAddedSpan = new() { First = 1, Last = 2, Count = 3 }, StatusEpisodeIds = ["a", "b"],
        };
        var roundTripped = JsonSerializer.Deserialize<TagCacheEntry>(JsonSerializer.Serialize(entry))!;
        Assert.True(TagCacheEntry.ContentEquals(entry, roundTripped));
        Assert.True(TagCacheEntry.ContentEquals(entry, entry.Clone()));
        foreach (var change in new Action<TagCacheEntry>[]
        {
            e => e.EpisodeIndex = new() { Season = 1, Episode = 2, IsLast = true },
            e => e.Status = "Ended",
            e => e.NextEpisodePremiere = 21,
            e => e.LatestEpisodeAired = 11,
            e => e.LatestEpisodeIndex = new() { Season = 1, Episode = 3 },
            e => e.SeasonPremiere = new() { Season = 2, Aired = 5 },
            e => e.SeasonAddedSpan = new() { First = 1, Last = 2, Count = 4 },
            e => e.StatusEpisodeIds = ["a"],
        })
        {
            var copy = entry.Clone();
            change(copy);
            Assert.False(TagCacheEntry.ContentEquals(entry, copy));
        }
    }

    /// <summary>A collection's "Just Added" date comes from its newest member, so a user who cannot see that member gets no date (and no badge).</summary>
    [Fact]
    public void ACollectionsNewestMemberDateIsDroppedForUsersWhoCannotSeeThatMember()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var alice = new User("alice", "default", "default") { Id = Guid.NewGuid() };
        var bob = new User("bob", "default", "default") { Id = Guid.NewGuid() };
        var (box, old, restricted) = (Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid());
        var (boxKey, oldKey, restrictedKey) = (box.ToString("N"), old.ToString("N"), restricted.ToString("N"));
        var library = new Mock<ILibraryManager>();
        library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) =>
            query.User == alice ? new[] { box, old, restricted } : new[] { box, old });
        Directory.CreateDirectory(f.Core.ConfigRoot);
        File.WriteAllText(Path.Combine(f.Core.ConfigRoot, "tag-cache.json"), JsonSerializer.Serialize(new
        {
            SchemaVersion = TagCacheService.CurrentCacheSchemaVersion, Version = 7, LastModified = 200, LastReconciledUtcTicks = new DateTime(2026, 1, 1).Ticks,
            Items = new Dictionary<string, TagCacheEntry>
            {
                [boxKey] = new() { Type = "BoxSet", DateCreated = 600, LatestEpisodeAdded = 500, LatestEpisodeId = restrictedKey, LastUpdated = 100 },
                [oldKey] = new() { Type = "Movie", DateCreated = 100, LastUpdated = 100 },
                [restrictedKey] = new() { Type = "Movie", DateCreated = 500, LastUpdated = 100 },
            },
        }));
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        cache.LoadFromDisk();

        Assert.Equal(500, cache.GetCacheForUser(alice, out _, out _)[boxKey].LatestEpisodeAdded);
        var bobEntry = cache.GetCacheForUser(bob, out _, out _)[boxKey];
        Assert.Null(bobEntry.LatestEpisodeAdded);
        Assert.Null(bobEntry.LatestEpisodeId);
        Assert.True(cache.TryGetEntry(box, out var shared));
        Assert.Null(cache.FilterForUser(shared, Guid.Empty, bob, includeStatus: true).LatestEpisodeAdded); // native posters filter the same way
        Assert.Equal(500, cache.FilterForUser(shared, Guid.Empty, alice, includeStatus: true).LatestEpisodeAdded);
        Assert.Equal(500, shared.LatestEpisodeAdded); // the shared entry is untouched
    }

    [Fact]
    public void FactsAreDroppedTogetherForUsersWhoCannotSeeAnEpisodeTheyCameFrom()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var alice = new User("alice", "default", "default") { Id = Guid.NewGuid() };
        var bob = new User("bob", "default", "default") { Id = Guid.NewGuid() };
        var (season, premiere, newest) = (Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid());
        var (seasonKey, premiereKey, newestKey) = (season.ToString("N"), premiere.ToString("N"), newest.ToString("N"));
        var library = new Mock<ILibraryManager>();
        // Bob can see the season and its newest episode, but not its first one.
        library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) =>
            query.User == alice ? new[] { season, premiere, newest } : new[] { season, newest });
        Directory.CreateDirectory(f.Core.ConfigRoot);
        File.WriteAllText(Path.Combine(f.Core.ConfigRoot, "tag-cache.json"), JsonSerializer.Serialize(new
        {
            SchemaVersion = TagCacheService.CurrentCacheSchemaVersion, Version = 7, LastModified = 200, LastReconciledUtcTicks = new DateTime(2026, 1, 1).Ticks,
            Items = new Dictionary<string, TagCacheEntry>
            {
                [seasonKey] = new()
                {
                    Type = "Season", DateCreated = 100, LatestEpisodeAdded = 500, LatestEpisodeId = newestKey, LastUpdated = 100,
                    LatestEpisodeAired = 400, LatestEpisodeIndex = new() { Season = 2, Episode = 2 }, SeasonPremiere = new() { Season = 2, Aired = 300 },
                    SeasonAddedSpan = new() { First = 450, Last = 500, Count = 2 }, StatusEpisodeIds = [premiereKey, newestKey],
                },
                [premiereKey] = new() { Type = "Episode", DateCreated = 450, LastUpdated = 100 },
                [newestKey] = new() { Type = "Episode", DateCreated = 500, LastUpdated = 100 },
            },
        }));
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        cache.LoadFromDisk();

        var aliceEntry = cache.GetCacheForUser(alice, out _, out _)[seasonKey];
        Assert.Equal(400, aliceEntry.LatestEpisodeAired);
        Assert.Equal(new TagAddedSpan { First = 450, Last = 500, Count = 2 }, aliceEntry.SeasonAddedSpan);

        var bobItems = cache.GetCacheForUser(bob, out _, out _, out var bobRevision);
        var bobEntry = bobItems[seasonKey];
        Assert.Null(bobEntry.LatestEpisodeAired);
        Assert.Null(bobEntry.LatestEpisodeIndex);
        Assert.Null(bobEntry.SeasonPremiere);
        Assert.Null(bobEntry.SeasonAddedSpan);
        Assert.Null(bobEntry.StatusEpisodeIds);
        Assert.Equal(500, bobEntry.LatestEpisodeAdded); // its own episode is visible: kept
        Assert.NotEqual("all", bobRevision); // the hidden episode is part of the filter revision
        Assert.Null(cache.GetCacheForUser(bob, out _, out _, since: 50)[seasonKey].SeasonPremiere); // a delta filters the same way

        Assert.True(cache.TryGetEntry(season, out var shared)); // the shared entry is untouched
        Assert.Equal(new TagSeasonPremiere { Season = 2, Aired = 300 }, shared.SeasonPremiere);
    }

    /// <summary>The /tag-data facts as the full walk over every episode computed them (the reference).</summary>
    private static (long? LatestAdded, StatusTagsEpisodeFacts Facts) FullWalk(BaseItem container, IEnumerable<Episode> episodes, DateTime now)
    {
        var season = container as Season;
        var facts = new StatusTagsEpisodeFacts(season != null, season?.IndexNumber, now);
        DateTime? latest = null;
        foreach (var ep in episodes.Where(e => e.SeasonId == container.Id || e.SeriesId == container.Id))
        {
            facts.Note(ep.Id, ep.DateCreated, ep.PremiereDate, ep.ParentIndexNumber, ep.IndexNumber);
            if (ep.DateCreated != default && (latest == null || ep.DateCreated > latest)) latest = ep.DateCreated;
        }

        return (TagCacheService.ToUnixMilliseconds(latest), facts);
    }

    // Episode coverage is read only by the full walk; the bounded lookup leaves it unknown (no completion claim).
    private static string Facts((long? LatestAdded, StatusTagsEpisodeFacts Facts) f) => JsonSerializer.Serialize(new
    {
        f.LatestAdded, f.Facts.LatestAired, f.Facts.LatestIndex, f.Facts.SeasonPremiere, AddedSpan = f.Facts.AddedSpan is { } span ? span with { CoveredThrough = null } : null,
    });

    private static Func<InternalItemsQuery> EpisodesOf(BaseItem container) => () => new InternalItemsQuery
    {
        ParentId = container.Id, IncludeItemTypes = [BaseItemKind.Episode], Recursive = true, IsVirtualItem = false,
    };

    /// <summary>A long-running series with specials, unnumbered and undated episodes, ties and future episodes.</summary>
    private static (Series Series, Season[] Seasons, Episode[] Episodes) MessySeries(int seed, int seasons, int perSeason)
    {
        var random = new Random(seed);
        var series = new Series { Id = Guid.NewGuid(), Name = "Long runner" };
        var seasonItems = Enumerable.Range(0, seasons + 1).Select(n => new Season { Id = Guid.NewGuid(), IndexNumber = n, SeriesId = series.Id }).ToArray();
        var start = new DateTime(2000, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        var episodes = new List<Episode>();
        foreach (var season in seasonItems)
        {
            var count = season.IndexNumber == 0 ? 5 : perSeason;
            for (var e = 1; e <= count; e++)
            {
                var aired = start.AddDays((season.IndexNumber!.Value == 0 ? random.Next(0, 9500) : season.IndexNumber.Value * 365) + e * 7);
                episodes.Add(new Episode
                {
                    Id = Guid.NewGuid(), Name = $"S{season.IndexNumber}E{e}", SeasonId = season.Id, SeriesId = series.Id,
                    ParentIndexNumber = random.Next(40) == 0 ? null : season.IndexNumber,
                    IndexNumber = random.Next(50) == 0 ? null : e,
                    PremiereDate = random.Next(30) == 0 ? null : random.Next(40) == 0 ? default(DateTime) : aired,
                    DateCreated = random.Next(60) == 0 ? default : aired.AddDays(random.Next(0, 3)),
                });
            }
        }

        // Ties on the newest air date, and a few episodes not aired yet.
        var newest = episodes.Where(e => e.ParentIndexNumber > 0 && e.PremiereDate > start).MaxBy(e => e.PremiereDate)!;
        episodes.Add(new Episode { Id = Guid.NewGuid(), SeasonId = newest.SeasonId, SeriesId = series.Id, ParentIndexNumber = newest.ParentIndexNumber, IndexNumber = (newest.IndexNumber ?? 0) + 1, PremiereDate = newest.PremiereDate, DateCreated = newest.DateCreated });
        episodes.Add(new Episode { Id = Guid.NewGuid(), SeasonId = seasonItems[^1].Id, SeriesId = series.Id, ParentIndexNumber = seasons, IndexNumber = perSeason + 1, PremiereDate = new DateTime(2099, 1, 1), DateCreated = new DateTime(2026, 1, 1) });
        return (series, seasonItems, episodes.ToArray());
    }

    [Theory]
    [InlineData(1, 0)]
    [InlineData(2, 0)]
    [InlineData(3, 0)]
    [InlineData(4, 0)]
    [InlineData(5, 0)]
    [InlineData(6, 0)]
    [InlineData(1, StatusTagsEpisodeLookup.SmallContainer)]
    [InlineData(2, StatusTagsEpisodeLookup.SmallContainer)]
    public void BoundedTagDataFactsMatchTheFullWalkWithoutReadingEveryEpisode(int seed, int smallContainer)
    {
        var now = new DateTime(2026, 11, 3, 0, 0, 0, DateTimeKind.Utc);
        var (series, seasons, episodes) = MessySeries(seed, seasons: 12, perSeason: 30);
        var fake = new EpisodeQueryFake(episodes);
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => fake.List(q));
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => fake.Ids(q));
        library.Setup(l => l.GetCount(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => fake.Count(q));
        foreach (var container in seasons.Cast<BaseItem>().Prepend(series))
        {
            var before = fake.Materialised;
            Assert.Equal(Facts(FullWalk(container, episodes, now)), Facts(StatusTagsEpisodeLookup.Load(library.Object, container, EpisodesOf(container), now, smallContainer)));
            // One capped first page, then (larger containers) a few sorted pages.
            Assert.InRange(fake.Materialised - before, 1, smallContainer + 41);
        }
    }

    [Theory]
    [InlineData("series-ties")]
    [InlineData("season-ties")]
    [InlineData("season-own-ties")]
    [InlineData("series-specials-first")]
    [InlineData("season-other-numbers")]
    public void LargeTiesAndIneligibleCandidatesKeepTheLookupBounded(string shape)
    {
        var now = new DateTime(2026, 11, 4, 0, 0, 0, DateTimeKind.Utc);
        var aired = now.AddDays(-1);
        var series = new Series { Id = Guid.NewGuid(), Name = "Bulk release" };
        var season = new Season { Id = Guid.NewGuid(), IndexNumber = 3, SeriesId = series.Id };
        var episodes = new List<Episode>();
        void Add(int? seasonNumber, int? number, DateTime? premiere, int addedMinutes) => episodes.Add(new Episode
        {
            Id = Guid.NewGuid(), SeasonId = season.Id, SeriesId = series.Id, ParentIndexNumber = seasonNumber, IndexNumber = number,
            PremiereDate = premiere, DateCreated = now.AddDays(-10).AddMinutes(addedMinutes),
        });
        BaseItem container = shape.StartsWith("series", StringComparison.Ordinal) ? series : season;
        switch (shape)
        {
            case "series-ties":
            case "season-ties":
                // Every episode shares the newest air date (a bulk release).
                for (var e = 1; e <= 500; e++) Add(3, e, aired, e);
                break;
            case "season-own-ties":
                // Numbered and unnumbered episodes tie; the unnumbered ones take the Season's own number.
                for (var e = 1; e <= 250; e++) Add(2, e, aired, e);
                for (var e = 1; e <= 250; e++) Add(null, e, aired, 250 + e);
                break;
            case "series-specials-first":
                // Hundreds of specials and unnumbered episodes aired after the last regular one.
                for (var e = 1; e <= 300; e++) Add(0, e, aired.AddMinutes(-e), e);
                for (var e = 1; e <= 100; e++) Add(null, e, aired.AddMinutes(-e), 300 + e);
                for (var e = 1; e <= 100; e++) Add(3, e, now.AddDays(-400).AddDays(e), 400 + e);
                break;
            case "season-other-numbers":
                // A Season folder holding many episodes numbered for another season, first-aired candidates everywhere.
                for (var e = 1; e <= 300; e++) Add(4, e % 2 == 0 ? 1 : e, now.AddDays(-300).AddDays(e % 200), e);
                for (var e = 1; e <= 100; e++) Add(3, e, now.AddDays(-500).AddDays(e), 300 + e);
                for (var e = 1; e <= 50; e++) Add(null, e, now.AddDays(-600).AddDays(e), 400 + e);
                break;
        }

        var fake = new EpisodeQueryFake(episodes);
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => fake.List(q));
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => fake.Ids(q));
        library.Setup(l => l.GetCount(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => fake.Count(q));
        var actual = StatusTagsEpisodeLookup.Load(library.Object, container, EpisodesOf(container), now);
        Assert.Equal(Facts(FullWalk(container, episodes, now)), Facts(actual));
        Assert.NotNull(actual.Facts.LatestIndex);
        // The capped first page plus one episode per fact query, however many episodes tie or do not count.
        Assert.InRange(fake.Queries, 1, 12);
        Assert.InRange(fake.Materialised, 1, StatusTagsEpisodeLookup.SmallContainer + 1 + 12);
    }

    [Fact]
    public void BoundedFactsMatchTheFullWalkForTwoHundredMixedContainers()
    {
        var now = new DateTime(2026, 11, 4, 0, 0, 0, DateTimeKind.Utc);
        for (var seed = 0; seed < 200; seed++)
        {
            var random = new Random(seed);
            int? Number() => random.Next(0, 8) is var n && n == 7 ? null : n;
            var own = Number();
            BaseItem container = seed % 2 == 0 ? new Series { Id = Guid.NewGuid() } : new Season { Id = Guid.NewGuid(), IndexNumber = own };
            // Specials, unset numbers, unset/default dates, ties and future dates, more than one capped page.
            var episodes = Enumerable.Range(0, 105).Select(_ => new Episode
            {
                Id = Guid.NewGuid(), SeriesId = container.Id, SeasonId = container.Id, ParentIndexNumber = Number(), IndexNumber = Number(),
                PremiereDate = random.Next(0, 15) is var d && d == 14 ? null : d == 13 ? default(DateTime) : now.AddDays(d - 10),
                DateCreated = random.Next(0, 15) is var a && a == 14 ? default : now.AddDays(-a),
            }).ToArray();
            var fake = new EpisodeQueryFake(episodes);
            var library = new Mock<ILibraryManager>();
            library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => fake.List(q));
            library.Setup(l => l.GetCount(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => fake.Count(q));
            var actual = StatusTagsEpisodeLookup.Load(library.Object, container, EpisodesOf(container), now);
            Assert.True(Facts(FullWalk(container, episodes, now)) == Facts(actual), $"seed={seed} own={own} {container.GetType().Name}");
            Assert.InRange(fake.Queries, 1, 12);
        }
    }

    [Fact]
    public void ALargeSeasonWithoutASeasonFolderCountsEveryEpisode()
    {
        var now = new DateTime(2026, 11, 3, 0, 0, 0, DateTimeKind.Utc);
        var series = new Series { Id = Guid.NewGuid(), Name = "Long anime" };
        var season = new Season { Id = Guid.NewGuid(), IndexNumber = 1, SeriesId = series.Id };
        // No season folders: the files are children of the series folder, only SeasonId names the Season.
        var episodes = Enumerable.Range(1, 150).Select(e => new Episode
        {
            Id = Guid.NewGuid(), ParentId = series.Id, SeasonId = season.Id, SeriesId = series.Id, ParentIndexNumber = 1, IndexNumber = e,
            PremiereDate = new DateTime(2020, 1, 1).AddDays(e), DateCreated = new DateTime(2026, 10, 1).AddMinutes(e),
        }).ToArray();
        var fake = new EpisodeQueryFake(episodes);
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => fake.List(q));
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => fake.Ids(q));
        library.Setup(l => l.GetCount(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => fake.Count(q));
        var facts = StatusTagsEpisodeLookup.Load(library.Object, season, EpisodesOf(season), now);
        Assert.Equal(150, facts.Facts.AddedSpan?.Count);
        Assert.Equal(Facts(FullWalk(season, episodes, now)), Facts(facts));
    }

    /// <summary>A show for the snapshot tests and a library fake that hides <see cref="Hidden"/> from <see cref="Viewer"/> only.</summary>
    private sealed record SnapshotShow(Mock<ILibraryManager> Library, Series Series, Season[] Seasons, Episode[] Episodes, HashSet<Guid> Hidden, User Viewer, User Admin);

    /// <summary>
    /// A series whose first season has <paramref name="firstSeason"/> episodes and whose second has three,
    /// plus one second-season episode without a number: a sibling of the others, but with no index and so
    /// no contributor list of its own.
    /// </summary>
    private static SnapshotShow TwoSeasonShow(int firstSeason)
    {
        var series = new Series { Id = Guid.NewGuid(), Name = "Show" };
        var seasons = new[] { 1, 2 }.Select(n => new Season { Id = Guid.NewGuid(), ParentId = series.Id, SeriesId = series.Id, IndexNumber = n, Name = $"Season {n}" }).ToArray();
        var episodes = new List<Episode>();
        foreach (var season in seasons)
        {
            for (var n = 1; n <= (season.IndexNumber == 1 ? firstSeason : 3); n++)
            {
                episodes.Add(new Episode
                {
                    Id = Guid.NewGuid(), Name = $"S{season.IndexNumber}E{n}", SeriesId = series.Id, SeasonId = season.Id, ParentId = season.Id,
                    ParentIndexNumber = season.IndexNumber, IndexNumber = n,
                    PremiereDate = new DateTime(2020 + season.IndexNumber!.Value, 1, 1).AddDays(n), DateCreated = new DateTime(2025, 1, 1).AddDays(n),
                });
            }
        }
        episodes.Add(new Episode { Id = Guid.NewGuid(), Name = "S2 extra", SeriesId = series.Id, SeasonId = seasons[1].Id, ParentId = seasons[1].Id, ParentIndexNumber = 2, DateCreated = new DateTime(2025, 2, 1) });
        var viewer = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var admin = new User("admin", "default", "default") { Id = Guid.NewGuid() };
        var hidden = new HashSet<Guid>();
        var all = new BaseItem[] { series }.Concat(seasons).Concat(episodes).ToArray();
        IEnumerable<BaseItem> Select(InternalItemsQuery q)
        {
            IEnumerable<BaseItem> selected = all;
            if (q.User?.Id == viewer.Id) selected = selected.Where(i => !hidden.Contains(i.Id));
            if (q.ItemIds?.Length > 0) selected = selected.Where(i => q.ItemIds.Contains(i.Id));
            else if (q.IncludeItemTypes?.Length > 0) selected = selected.Where(i => q.IncludeItemTypes.Contains(i.GetBaseItemKind()));
            if (q.ParentId != Guid.Empty) selected = selected.OfType<Episode>().Where(e => q.ParentId == series.Id || e.SeasonId == q.ParentId);
            return selected.Skip(q.StartIndex ?? 0).Take(q.Limit ?? int.MaxValue);
        }
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).Select(i => i.Id).ToArray());
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).ToArray());
        library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) => all.SingleOrDefault(i => i.Id == id));
        library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => all.SingleOrDefault(i => i.Id == id));
        return new SnapshotShow(library, series, seasons, episodes.ToArray(), hidden, viewer, admin);
    }

    private static TagCacheService NewCache(ApiPluginFixture f, SnapshotShow show) =>
        new(show.Library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));

    private static string SnapshotPath(ApiPluginFixture f) => Path.Combine(f.Core.ConfigRoot, "tag-cache.json");

    /// <summary>
    /// Every entry's contributor list comes back from the snapshot exactly as it was saved (content, order, a
    /// missing list), one shared instance per season as in memory, and every user's projection of the reloaded
    /// cache (the tag-cache payload, its filter revision and the native posters' Status filter) is the one they
    /// got before the save. With <paramref name="inlineSnapshot"/> the reload reads the layout older builds
    /// wrote (each list inside its entries, at the entry schema), as an upgrade does.
    /// </summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void ContributorListsAndWhatEachUserSeesSurviveTheSnapshot(bool inlineSnapshot)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var show = TwoSeasonShow(40);
        var firstSeason = show.Episodes.Where(e => e.SeasonId == show.Seasons[0].Id).ToArray();
        show.Hidden.Add(firstSeason[17].Id);
        using var cache = NewCache(f, show);
        cache.BuildFullCache(null, CancellationToken.None);
        var keys = new BaseItem[] { show.Series }.Concat(show.Seasons).Concat(show.Episodes).Select(i => i.Id.ToString("N")).ToArray();
        var saved = keys.ToDictionary(key => key, key => cache.TryGetEntry(Guid.Parse(key), out var entry) ? entry.StatusEpisodeIds : throw new KeyNotFoundException(key));
        // What the build produced: per-season lists, and none for an episode without a number.
        Assert.Null(saved[show.Episodes[^1].Id.ToString("N")]);
        Assert.Equal(firstSeason.Select(e => e.Id.ToString("N")).Order(StringComparer.Ordinal), saved[firstSeason[0].Id.ToString("N")]);
        Assert.Null(cache.GetCacheForUser(show.Viewer, out _, out _)[firstSeason[0].Id.ToString("N")].EpisodeIndex); // a sibling is hidden from the viewer
        Assert.NotNull(cache.GetCacheForUser(show.Admin, out _, out _)[firstSeason[0].Id.ToString("N")].EpisodeIndex);

        if (inlineSnapshot)
        {
            // The layout every earlier build wrote and reads: the lists inside the entries.
            var node = JsonNode.Parse(File.ReadAllText(SnapshotPath(f)))!.AsObject();
            node["SchemaVersion"] = TagCacheService.CurrentCacheSchemaVersion;
            if (node["StatusLists"] is JsonArray lists && node["StatusListRefs"] is JsonObject refs)
            {
                foreach (var (key, index) in refs)
                {
                    if (index!.GetValue<int>() >= 0) node["Items"]![key]!["StatusEpisodeIds"] = lists[index.GetValue<int>()]!.DeepClone();
                }
                node.Remove("StatusLists");
                node.Remove("StatusListRefs");
            }
            File.WriteAllText(SnapshotPath(f), node.ToJsonString());
        }

        using var reloaded = NewCache(f, show);
        reloaded.LoadFromDisk();
        Assert.Equal(cache.Count, reloaded.Count);
        foreach (var key in keys)
        {
            Assert.True(reloaded.TryGetEntry(Guid.Parse(key), out var entry));
            Assert.Equal(saved[key], entry.StatusEpisodeIds);
            Assert.True(cache.TryGetEntry(Guid.Parse(key), out var original));
            Assert.Equal(TagCacheService.ProjectsAccess(original), TagCacheService.ProjectsAccess(entry));
        }
        Assert.True(reloaded.TryGetEntry(firstSeason[0].Id, out var first));
        Assert.True(reloaded.TryGetEntry(show.Seasons[0].Id, out var seasonEntry));
        foreach (var episode in firstSeason)
        {
            Assert.True(reloaded.TryGetEntry(episode.Id, out var sibling));
            Assert.Same(first.StatusEpisodeIds, sibling.StatusEpisodeIds);
        }
        // The season's own list has the same episodes: one instance for both.
        Assert.Same(first.StatusEpisodeIds, seasonEntry.StatusEpisodeIds);

        // The original cache is still in memory: each user's payload from it against the reloaded one.
        foreach (var user in new[] { show.Viewer, show.Admin })
        {
            var expected = cache.GetCacheForUser(user, out _, out _, out var expectedRevision);
            var actual = reloaded.GetCacheForUser(user, out _, out _, out var revision);
            Assert.Equal(expectedRevision, revision);
            Assert.Equal(expected.Keys.Order(StringComparer.Ordinal), actual.Keys.Order(StringComparer.Ordinal));
            foreach (var (key, entry) in expected) Assert.Equal(JsonSerializer.Serialize(entry), JsonSerializer.Serialize(actual[key]));
        }
        Assert.Null(reloaded.FilterForUser(first, Guid.Empty, show.Viewer, includeStatus: true).EpisodeIndex); // native posters filter the same way
        Assert.NotNull(reloaded.FilterForUser(first, Guid.Empty, show.Admin, includeStatus: true).EpisodeIndex);
    }

    /// <summary>
    /// An episode without a number has no place in its season, so no contributors either. Its own rebuild said so
    /// and its season's rebuild gave it the season's list, so every library scan changed it twice and saved the cache.
    /// </summary>
    [Fact]
    public void RebuildingAnUnnumberedEpisodeWithItsSeasonChangesNothing()
    {
        // The batch order follows a hash, so repeat with fresh ids.
        for (var attempt = 0; attempt < 8; attempt++)
        {
            using var f = new ApiPluginFixture();
            f.Plugin.Configuration.TagCacheServerMode = true;
            var show = TwoSeasonShow(2);
            var unnumbered = show.Episodes[^1];
            using var cache = NewCache(f, show);
            cache.BuildFullCache(null, CancellationToken.None);
            Assert.True(cache.TryGetEntry(unnumbered.Id, out var built));
            Assert.Null(built.StatusEpisodeIds);
            var modified = cache.LastModified;
            for (var scan = 0; scan < 2; scan++)
            {
                cache.EnqueueUpdate(unnumbered.Id);
                cache.EnqueueUpdate(show.Seasons[1].Id);
                typeof(TagCacheService).GetMethod("FlushPending", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.Invoke(cache, null);
                Assert.True(cache.TryGetEntry(unnumbered.Id, out var entry));
                Assert.Same(built, entry);
            }

            Assert.Equal(modified, cache.LastModified);
        }
    }

    /// <summary>
    /// An empty contributor list and a missing one mean different things to the per-user projection
    /// (<see cref="TagCacheService.ProjectsAccess"/>), and order is kept as stored: a snapshot written from a
    /// loaded cache gives each entry back exactly what it held, and equal lists share one instance.
    /// </summary>
    [Fact]
    public void EmptyMissingAndUnsortedListsKeepTheirMeaningThroughASave()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var show = TwoSeasonShow(1);
        var (empty, none, season, episode, series) = (Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid());
        var (x, y) = (Guid.NewGuid().ToString("N"), Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(f.Core.ConfigRoot);
        File.WriteAllText(SnapshotPath(f), JsonSerializer.Serialize(new
        {
            SchemaVersion = TagCacheService.CurrentCacheSchemaVersion, Version = 7, LastModified = 200, LastReconciledUtcTicks = new DateTime(2026, 1, 1).Ticks,
            Items = new Dictionary<string, TagCacheEntry>
            {
                [empty.ToString("N")] = new() { Type = "Episode", EpisodeIndex = new() { Season = 1, Episode = 1 }, StatusEpisodeIds = [], LastUpdated = 100 },
                [none.ToString("N")] = new() { Type = "Episode", LastUpdated = 100 },
                [season.ToString("N")] = new() { Type = "Season", LatestEpisodeAired = 5, StatusEpisodeIds = [x, y], LastUpdated = 100 },
                [episode.ToString("N")] = new() { Type = "Episode", EpisodeIndex = new() { Season = 1, Episode = 2 }, StatusEpisodeIds = [x, y], LastUpdated = 100 },
                [series.ToString("N")] = new() { Type = "Series", LatestEpisodeAired = 5, StatusEpisodeIds = [y, x], LastUpdated = 100 },
            },
        }));
        using (var loaded = NewCache(f, show))
        {
            loaded.LoadFromDisk();
            Assert.Equal(5, loaded.Count);
            loaded.SaveToDisk();
        }

        using var cache = NewCache(f, show);
        cache.LoadFromDisk();
        Assert.Equal(5, cache.Count);
        Assert.True(cache.TryGetEntry(empty, out var emptyEntry));
        Assert.NotNull(emptyEntry.StatusEpisodeIds);
        Assert.Empty(emptyEntry.StatusEpisodeIds);
        Assert.True(TagCacheService.ProjectsAccess(emptyEntry));
        Assert.True(cache.TryGetEntry(none, out var noneEntry));
        Assert.Null(noneEntry.StatusEpisodeIds);
        Assert.False(TagCacheService.ProjectsAccess(noneEntry));
        Assert.True(cache.TryGetEntry(season, out var seasonEntry));
        Assert.True(cache.TryGetEntry(episode, out var episodeEntry));
        Assert.True(cache.TryGetEntry(series, out var seriesEntry));
        Assert.Equal(new[] { x, y }, seasonEntry.StatusEpisodeIds);
        Assert.Same(seasonEntry.StatusEpisodeIds, episodeEntry.StatusEpisodeIds);
        Assert.Equal(new[] { y, x }, seriesEntry.StatusEpisodeIds);
    }

    /// <summary>
    /// The snapshot holds each distinct contributor list once, not once per episode of its season, under a
    /// SchemaVersion that a build from before this layout (which compares it with its entry schema) discards
    /// rather than loading entries without their lists.
    /// </summary>
    [Fact]
    public void TheSnapshotWritesEachContributorListOnce()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var show = TwoSeasonShow(40);
        using var cache = NewCache(f, show);
        cache.BuildFullCache(null, CancellationToken.None);
        var text = File.ReadAllText(SnapshotPath(f));
        using var snapshot = JsonDocument.Parse(text);
        var root = snapshot.RootElement;
        Assert.Equal(TagCacheService.SnapshotSchemaVersion, root.GetProperty("SchemaVersion").GetInt32());
        Assert.NotEqual(TagCacheService.CurrentCacheSchemaVersion, root.GetProperty("SchemaVersion").GetInt32());
        foreach (var item in root.GetProperty("Items").EnumerateObject()) Assert.False(item.Value.TryGetProperty("StatusEpisodeIds", out _), item.Name);

        var inMemory = new Dictionary<string, string[]>();
        foreach (var item in new BaseItem[] { show.Series }.Concat(show.Seasons).Concat(show.Episodes))
        {
            Assert.True(cache.TryGetEntry(item.Id, out var entry));
            if (entry.StatusEpisodeIds != null) inMemory[item.Id.ToString("N")] = entry.StatusEpisodeIds;
        }
        var lists = root.GetProperty("StatusLists").EnumerateArray().Select(list => list.EnumerateArray().Select(id => id.GetString()!).ToArray()).ToArray();
        var refs = root.GetProperty("StatusListRefs").EnumerateObject().ToDictionary(r => r.Name, r => r.Value.GetInt32());
        Assert.Equal(inMemory.Values.Select(list => string.Join(",", list)).Distinct().Count(), lists.Length);
        Assert.Equal(lists.Length, lists.Select(list => string.Join(",", list)).Distinct().Count());
        // Every entry has a ref, so a ref missing from the file can't pass for an entry without a list.
        Assert.Equal(root.GetProperty("Items").EnumerateObject().Select(item => item.Name).Order(StringComparer.Ordinal), refs.Keys.Order(StringComparer.Ordinal));
        foreach (var (key, index) in refs)
        {
            if (inMemory.TryGetValue(key, out var list)) Assert.Equal(list, lists[index]);
            else Assert.Equal(-1, index);
        }
        Assert.Equal(-1, refs[show.Episodes[^1].Id.ToString("N")]); // the episode without a number

        // A first-season episode's id: its key, its ref, the season's list, the series' list and the two
        // containers' quality contributors. Inline, each of its 40 siblings repeated it.
        var id = show.Episodes[0].Id.ToString("N");
        Assert.InRange(System.Text.RegularExpressions.Regex.Count(text, id), 1, 8);
    }

    /// <summary>
    /// A snapshot of this layout whose entries can't all be given their lists is discarded (the startup task
    /// then builds a new cache) instead of loading entries that would skip the per-user Status filter, and one
    /// written under an entry schema too old to be shown is discarded like any older snapshot. Either way a viewer who can't
    /// see one episode of a season gets no Status facts for its siblings.
    /// </summary>
    [Theory]
    [InlineData("intact")]
    [InlineData("no-lists")]
    [InlineData("no-refs")]
    [InlineData("null-list")]
    [InlineData("index-past-end")]
    [InlineData("index-below-none")]
    [InlineData("ref-without-entry")]
    [InlineData("missing-ref")]
    [InlineData("missing-ref-of-entry-without-list")]
    [InlineData("older-entry-schema")]
    public void ASnapshotThatCannotRestoreItsListsIsDiscarded(string damage)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var show = TwoSeasonShow(3);
        var (visible, hidden) = (show.Episodes[0], show.Episodes[1]); // first season
        show.Hidden.Add(hidden.Id);
        using (var cache = NewCache(f, show)) cache.BuildFullCache(null, CancellationToken.None);
        var node = JsonNode.Parse(File.ReadAllText(SnapshotPath(f)))!.AsObject();
        var refs = node["StatusListRefs"]!.AsObject();
        var target = visible.Id.ToString("N");
        Assert.True(refs[target]!.GetValue<int>() >= 0);
        switch (damage)
        {
            case "no-lists": node.Remove("StatusLists"); break;
            case "no-refs": node.Remove("StatusListRefs"); break;
            case "null-list": node["StatusLists"]![refs[target]!.GetValue<int>()] = null; break;
            case "index-past-end": refs[target] = node["StatusLists"]!.AsArray().Count; break;
            case "index-below-none": refs[target] = -2; break;
            case "ref-without-entry": refs[Guid.NewGuid().ToString("N")] = 0; break;
            case "missing-ref": refs.Remove(target); break;
            case "missing-ref-of-entry-without-list": refs.Remove(show.Episodes[^1].Id.ToString("N")); break;
            case "older-entry-schema": node["SchemaVersion"] = TagCacheService.SnapshotSchemaVersion - TagCacheService.CurrentCacheSchemaVersion + TagCacheService.OldestServableSchemaVersion - 1; break;
        }
        File.WriteAllText(SnapshotPath(f), node.ToJsonString());

        using var reloaded = NewCache(f, show);
        reloaded.LoadFromDisk();
        Assert.Equal(damage == "intact" ? show.Episodes.Length + 3 : 0, reloaded.Count);
        var seen = reloaded.GetCacheForUser(show.Viewer, out _, out _);
        Assert.False(seen.TryGetValue(target, out var entry) && entry.EpisodeIndex != null, damage);
        if (damage == "intact") Assert.NotNull(reloaded.GetCacheForUser(show.Admin, out _, out _)[target].EpisodeIndex);
    }
}
