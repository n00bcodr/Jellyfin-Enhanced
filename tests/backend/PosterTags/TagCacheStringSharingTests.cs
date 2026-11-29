using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;
using Jellyfin.Plugin.JellyfinEnhanced.Helpers;
using Jellyfin.Plugin.JellyfinEnhanced.Model;
using Jellyfin.Plugin.JellyfinEnhanced.Services;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using Moq;
using Xunit.Abstractions;

namespace JE.Tests;

/// <summary>
/// A tag cache loaded from disk or built in full holds one instance of each repeated string
/// (<see cref="TagCacheStringCanonicalizer"/>), and every value, snapshot byte and served entry stays the same.
/// </summary>
[Collection("Plugin singleton")]
public class TagCacheStringSharingTests
{
    // The snapshot's own options (TagCacheService.DiskJsonOptions): nulls omitted, not indented.
    private static readonly JsonSerializerOptions Disk = new() { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };

    private static TagQualityCategory Category(string label) => new()
    {
        Best = label, Latest = label, Values = [label, null], AllAgree = false, All = [label, "SDR"], Shared = [label], LatestAll = [label], AllSetsAgree = true,
    };

    private static TagQualitySummary Summary(long? nextPremiere = null) => new()
    {
        NextPremiere = nextPremiere,
        EpisodeCount = 2,
        Categories = new() { ["Resolution"] = Category("4K"), ["VideoCodec"] = Category("HEVC") },
        AudioByLanguage = new() { ["eng"] = Category("TrueHD 7.1"), ["jpn"] = Category("AAC 2.0") },
        AudioRegionFallback = new() { ["en"] = Category("TrueHD 7.1") },
        LegacyAudio = Category("7.1"),
        LegacyAudioByLanguage = new() { ["eng"] = Category("7.1") },
        LegacyAudioRegionFallback = new() { ["en"] = Category("7.1") },
        LatestExtras = ["IMAX"],
    };

    private static TagStreamData Streams(string key, int n) => new()
    {
        ItemName = "Episode " + n, ItemPath = $"Show S01E0{n}.mkv", RunTimeTicks = 36_000_000_000,
        Streams =
        [
            new() { Type = "Video", SourceId = key, Codec = "hevc", CodecTag = "hvc1", Profile = "Main 10", Height = 2160, Width = 3840, AspectRatio = "16:9",
                RealFrameRate = 23.976f, AverageFrameRate = 23.976f, IsInterlaced = false, VideoRangeType = "DOVIWithHDR10", VideoRange = "HDR", DisplayTitle = "4K HEVC Dolby Vision", Title = "Main" },
            new() { Type = "Audio", SourceId = key, Language = "eng", Codec = "truehd", Profile = "Dolby TrueHD + Dolby Atmos", Channels = 8, ChannelLayout = "7.1",
                DisplayTitle = "English - TRUEHD - 7.1 - Default", Title = "English Atmos", IsHearingImpaired = false },
            new() { Type = "Audio", SourceId = key, Language = "jpn", Codec = "aac", Channels = 2, ChannelLayout = "stereo", DisplayTitle = "Commentary", Title = "Commentary", Role = "secondary" },
            new() { Type = "Subtitle", SourceId = key, Language = "eng", Codec = "subrip", DisplayTitle = "English - SUBRIP", IsHearingImpaired = true },
        ],
        Sources = [new() { Id = key, Source = "BluRay", Edition = "Extended", RunTimeTicks = 36_000_000_000, Path = $"Show S01E0{n} - Extended.mkv", Name = "Extended", Is3D = true, Revision = "0123456789a" + n }],
        DistinctQualities = [new("Resolution", "4K", null, key), new("AudioInfo", "TrueHD 7.1", "eng", key), new("AudioInfo", "AAC 2.0", "jpn", key)],
    };

    /// <summary>A series, its season and two episodes, every string-bearing field set (keys are N-format ids).</summary>
    internal static Dictionary<string, TagCacheEntry> Show(Guid series, Guid season, Guid first, Guid second)
    {
        string S = series.ToString("N"), A = first.ToString("N"), B = second.ToString("N");
        const string library = "f137a2dd21bbc1b99aa5c0f6bf02a805";
        TagCacheEntry Episode(string key, int n) => new()
        {
            Type = "Episode", TmdbId = "6245" + n, SeriesTmdbId = "1399", SeasonNumber = 1, EpisodeNumber = n, Genres = ["Drama", "Fantasy"], CommunityRating = 8.5f,
            OfficialRating = "TV-MA", AudioLanguages = ["eng", "jpn"], SubtitleLanguages = ["eng", "fre"], SdhSubtitleLanguages = ["eng"], Source = "BluRay", Edition = "Extended",
            StreamData = Streams(key, n), DateCreated = 1_700_000_000_000 + n, PremiereDate = 1_600_000_000_000 + n,
            EpisodeIndex = new() { Season = 1, Episode = n, IsLast = n == 2 }, StatusEpisodeIds = [A, B], SeriesId = S, LibraryId = library,
            CustomTags = ["tag:4b1d"], Logos = [new() { Kind = "network", Name = "HBO", Logo = "/tuomPhY2UtuPTqqFnKMVHvSb724.png" }],
            Leaving = new() { DeleteAt = 1_800_000_000_000, Collections = "0a1b,2c3d" }, LastUpdated = 100 + n,
        };
        TagCacheEntry Container(string type) => new()
        {
            Type = type, TmdbId = type == "Series" ? "1399" : null, SeriesTmdbId = type == "Season" ? "1399" : null, SeasonNumber = type == "Season" ? 1 : null,
            Genres = ["Drama", "Fantasy"], OfficialRating = "TV-MA", AudioLanguages = ["eng", "jpn"], PartialAudioLanguages = ["jpn"], SubtitleLanguages = ["eng", "fre"],
            SdhSubtitleLanguages = ["eng"], StreamData = Streams(A, 1), Source = "BluRay", Edition = "Extended", LatestEpisodeAdded = 1_700_000_000_002, LatestEpisodeId = B,
            Status = type == "Series" ? "Continuing" : null, LatestEpisodeAired = 1_600_000_000_002, NextEpisodePremiere = 1_900_000_000_000,
            LatestEpisodeIndex = new() { Season = 1, Episode = 2 }, SeasonPremiere = new() { Season = 1, Aired = 1_600_000_000_001 },
            SeasonAddedSpan = type == "Season" ? new() { First = 1_700_000_000_001, Last = 1_700_000_000_002, Count = 2, CoveredThrough = 2 } : null,
            StatusEpisodeIds = [A, B], QualitySummary = Summary(), QualityEpisodeIds = [A, B], SeriesId = type == "Season" ? S : null, LibraryId = library,
            CustomTags = ["tag:4b1d"], Logos = [new() { Kind = "network", Name = "HBO", Logo = "/tuomPhY2UtuPTqqFnKMVHvSb724.png" }], LastUpdated = 90,
        };
        return new()
        {
            [S] = Container("Series"),
            [season.ToString("N")] = Container("Season"),
            [A] = Episode(A, 1),
            [B] = Episode(B, 2),
        };
    }

    /// <summary>Writes a current-schema snapshot of <paramref name="items"/> where TagCacheService reads it.</summary>
    private static string WriteSnapshot(ApiPluginFixture f, Dictionary<string, TagCacheEntry> items)
    {
        Directory.CreateDirectory(f.Core.ConfigRoot);
        var path = Path.Combine(f.Core.ConfigRoot, "tag-cache.json");
        File.WriteAllText(path, JsonSerializer.Serialize(new
        {
            SchemaVersion = TagCacheService.CurrentCacheSchemaVersion, Version = 7, LastModified = 200, LastReconciledUtcTicks = new DateTime(2026, 1, 1).Ticks,
            Items = items, CollectionMembers = new Dictionary<string, string[]>(),
        }, Disk));
        return path;
    }

    private static TagCacheService Service(ApiPluginFixture f, ILibraryManager library) =>
        new(library, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));

    private static Dictionary<string, TagCacheEntry> Clone(Dictionary<string, TagCacheEntry> items) =>
        JsonSerializer.Deserialize<Dictionary<string, TagCacheEntry>>(JsonSerializer.Serialize(items))!;

    private static Dictionary<string, string> RawItems(string snapshot)
    {
        using var json = JsonDocument.Parse(snapshot);
        return json.RootElement.GetProperty("Items").EnumerateObject().ToDictionary(item => item.Name, item => item.Value.GetRawText());
    }

    [Fact]
    public void LoadedSnapshotSharesRepeatedStringsIdsAndArrays()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        Guid series = Guid.NewGuid(), season = Guid.NewGuid(), first = Guid.NewGuid(), second = Guid.NewGuid();
        WriteSnapshot(f, Show(series, season, first, second));
        using var cache = Service(f, new Mock<ILibraryManager>().Object);
        cache.LoadFromDisk();

        Assert.True(cache.TryGetEntry(series, out var s));
        Assert.True(cache.TryGetEntry(season, out var se));
        Assert.True(cache.TryGetEntry(first, out var a));
        Assert.True(cache.TryGetEntry(second, out var b));
        TagStreamData ad = a.StreamData!, bd = b.StreamData!;
        TagMediaStream av = ad.Streams![0], bv = bd.Streams![0], aa = ad.Streams[1], ba = bd.Streams[1];

        // Stream facts repeated across files.
        Assert.Same(av.Codec, bv.Codec);
        Assert.Same(av.Profile, bv.Profile);
        Assert.Same(av.DisplayTitle, bv.DisplayTitle);
        Assert.Same(av.VideoRangeType, bv.VideoRangeType);
        Assert.Same(aa.Language, ba.Language);
        Assert.Same(aa.ChannelLayout, ba.ChannelLayout);
        Assert.Same(av.Type, bv.Type);
        Assert.Same(a.Type, b.Type);
        // One id string: a version's id, its streams' and qualities' source ids, and the contributor lists naming the episode.
        Assert.Same(ad.Sources![0].Id, av.SourceId);
        Assert.Same(av.SourceId, aa.SourceId);
        Assert.Same(av.SourceId, ad.DistinctQualities![0].SourceId);
        Assert.Same(av.SourceId, s.QualityEpisodeIds![0]);
        Assert.Same(s.LatestEpisodeId, bd.Sources![0].Id);
        Assert.Same(a.SeriesId, b.SeriesId);
        Assert.Same(a.SeriesId, se.SeriesId);
        Assert.Same(a.LibraryId, s.LibraryId);
        Assert.Same(ad.DistinctQualities[1].Label, bd.DistinctQualities![1].Label);
        // Equal arrays are one array; contributor lists stay shared.
        Assert.Same(a.Genres, b.Genres);
        Assert.Same(a.Genres, s.Genres);
        Assert.Same(a.AudioLanguages, s.AudioLanguages);
        Assert.Same(a.StatusEpisodeIds, b.StatusEpisodeIds);
        Assert.Same(a.StatusEpisodeIds![0], s.QualityEpisodeIds[0]);
        Assert.Same(a.Logos, se.Logos);
        // Series and season summaries share their keys and labels.
        TagQualitySummary ss = s.QualitySummary!, ses = se.QualitySummary!;
        Assert.Same(ss.Categories.Keys.First(), ses.Categories.Keys.First());
        Assert.Same(ss.Categories["Resolution"].Best, ses.Categories["Resolution"].Best);
        Assert.Same(ss.LatestExtras, ses.LatestExtras);
    }

    [Fact]
    public void ASnapshotThatStoresEachContributorListOnceLoadsWithTheListsSharingTheKeyStrings()
    {
        // The save stores each contributor list once (StatusLists); the next load must give those lists the same
        // shared id strings as the rest of the entries, as a snapshot with the lists inside its entries gets.
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        Guid series = Guid.NewGuid(), season = Guid.NewGuid(), first = Guid.NewGuid(), second = Guid.NewGuid();
        var path = WriteSnapshot(f, Show(series, season, first, second));
        using (var writer = Service(f, new Mock<ILibraryManager>().Object))
        {
            writer.LoadFromDisk();
            writer.SaveToDisk();
        }

        using (var saved = JsonDocument.Parse(File.ReadAllText(path)))
        {
            Assert.True(saved.RootElement.TryGetProperty("StatusLists", out _), "the save writes the lists once");
            Assert.DoesNotContain(nameof(TagCacheEntry.StatusEpisodeIds), saved.RootElement.GetProperty("Items").GetRawText());
        }

        using var cache = Service(f, new Mock<ILibraryManager>().Object);
        cache.LoadFromDisk();
        Assert.True(cache.TryGetEntry(series, out var s));
        Assert.True(cache.TryGetEntry(first, out var a));
        Assert.True(cache.TryGetEntry(second, out var b));
        Assert.Equal([first.ToString("N"), second.ToString("N")], a.StatusEpisodeIds!);
        Assert.Same(a.StatusEpisodeIds, b.StatusEpisodeIds);
        Assert.Same(a.StatusEpisodeIds, s.StatusEpisodeIds);
        // One id string: the episode's source id, the quality list naming it and the contributor list naming it.
        Assert.Same(a.StreamData!.Streams![0].SourceId, a.StatusEpisodeIds![0]);
        Assert.Same(s.QualityEpisodeIds![0], a.StatusEpisodeIds[0]);
        Assert.Same(s.QualityEpisodeIds[1], a.StatusEpisodeIds[1]);
    }

    [Fact]
    public void LoadAndSaveKeepEverySnapshotEntryByteForByte()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        Guid series = Guid.NewGuid(), season = Guid.NewGuid(), first = Guid.NewGuid(), second = Guid.NewGuid();
        var items = Show(series, season, first, second);
        // Shapes a hand-edited or damaged snapshot can hold: null elements, an empty list, a null category. (A null
        // property such as LegacyAudio is left out of the file and loads as its default, so it can't round-trip.)
        var movie = Guid.NewGuid().ToString("N");
        items[movie] = new TagCacheEntry
        {
            Type = "Movie", Genres = ["Drama", null!], AudioLanguages = [], SubtitleLanguages = ["eng"], LastUpdated = 5,
            StreamData = new() { Streams = [null!, new() { Type = "Video", Codec = "h264", SourceId = movie }], Sources = [null!], DistinctQualities = [null!, new("Resolution", "1080p", null, movie)] },
            QualitySummary = new() { Categories = new() { ["Resolution"] = null! }, LatestExtras = [] },
        };
        var path = WriteSnapshot(f, items);
        var written = RawItems(File.ReadAllText(path));
        using var cache = Service(f, new Mock<ILibraryManager>().Object);
        cache.LoadFromDisk();
        cache.SaveToDisk();

        var savedText = File.ReadAllText(path);
        var saved = RawItems(savedText);
        Assert.Equal(written.Keys.Order(), saved.Keys.Order());
        // The save stores each contributor list once (StatusLists, with one StatusListRefs index per entry, -1 for
        // none) instead of inside every entry. Every other property is saved byte for byte and in the same order,
        // and each entry's list is the one its ref names, byte for byte.
        using var savedJson = JsonDocument.Parse(savedText);
        var lists = savedJson.RootElement.GetProperty("StatusLists");
        var refs = savedJson.RootElement.GetProperty("StatusListRefs");
        foreach (var (key, raw) in written)
        {
            using var writtenEntry = JsonDocument.Parse(raw);
            using var savedEntry = JsonDocument.Parse(saved[key]);
            Assert.Equal(
                writtenEntry.RootElement.EnumerateObject().Where(p => p.Name != nameof(TagCacheEntry.StatusEpisodeIds)).Select(p => (p.Name, p.Value.GetRawText())),
                savedEntry.RootElement.EnumerateObject().Select(p => (p.Name, p.Value.GetRawText())));
            var index = refs.GetProperty(key).GetInt32();
            if (writtenEntry.RootElement.TryGetProperty(nameof(TagCacheEntry.StatusEpisodeIds), out var list) && list.ValueKind != JsonValueKind.Null)
            {
                Assert.Equal(list.GetRawText(), lists[index].GetRawText());
            }
            else
            {
                Assert.Equal(-1, index);
            }
        }
    }

    /// <summary>
    /// A library of one series, its season and two episodes for a full build. Every hydrated row brings its own string
    /// instances, as Jellyfin's repository reads do.
    /// </summary>
    private static (Mock<ILibraryManager> Library, Series Series, Season Season, TagCacheSubtitleLanguagesTests.Episode[] Episodes) BuiltShow()
    {
        var series = new Series { Id = Guid.NewGuid(), Name = "Series" };
        var season = new Season { Id = Guid.NewGuid(), ParentId = series.Id, SeriesId = series.Id, IndexNumber = 1, Name = "Season" };
        static string Fresh(string value) => new(value.AsSpan());
        TagCacheSubtitleLanguagesTests.Episode Make(int n)
        {
            var id = Guid.NewGuid();
            return new()
            {
                Id = id, Name = "Episode " + n, IndexNumber = n, ParentIndexNumber = 1, PremiereDate = new DateTime(2025, 1, n), SeriesId = series.Id, ParentId = season.Id,
                SeasonId = season.Id, Genres = [Fresh("Drama")], OfficialRating = Fresh("TV-14"),
                Sources =
                [
                    new()
                    {
                        Id = id.ToString("N"),
                        MediaStreams =
                        [
                            new() { Index = 0, Type = MediaStreamType.Video, Codec = Fresh("hevc"), Profile = Fresh("Main 10"), Height = 2160, Width = 3840, AspectRatio = Fresh("16:9") },
                            new() { Index = 1, Type = MediaStreamType.Audio, Codec = Fresh("eac3"), Language = Fresh("eng"), Channels = 6, ChannelLayout = Fresh("5.1"), Title = Fresh("Surround") },
                            new() { Index = 2, Type = MediaStreamType.Subtitle, Codec = Fresh("subrip"), Language = Fresh("eng") },
                        ],
                    },
                ],
            };
        }

        var episodes = new[] { Make(1), Make(2) };
        var all = new BaseItem[] { series, season }.Concat(episodes).ToArray();
        var library = new Mock<ILibraryManager>();
        IEnumerable<BaseItem> Select(InternalItemsQuery q)
        {
            IEnumerable<BaseItem> selected = all;
            if (q.ItemIds?.Length > 0) selected = selected.Where(i => q.ItemIds.Contains(i.Id));
            else if (q.IncludeItemTypes?.Length > 0) selected = selected.Where(i => q.IncludeItemTypes.Contains(i.GetBaseItemKind()));
            if (q.ParentId != Guid.Empty) selected = selected.OfType<TagCacheSubtitleLanguagesTests.Episode>().Where(e => q.ParentId == series.Id || e.SeasonId == q.ParentId);
            return selected.Skip(q.StartIndex ?? 0).Take(q.Limit ?? int.MaxValue);
        }
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).Select(i => i.Id).ToArray());
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => Select(q).ToArray());
        library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => all.SingleOrDefault(i => i.Id == id));
        library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) => all.SingleOrDefault(i => i.Id == id));
        return (library, series, season, episodes);
    }

    [Fact]
    public void FullBuildSharesStreamStringsAndIdsAcrossEpisodes()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var (library, series, season, episodes) = BuiltShow();
        using var cache = Service(f, library.Object);
        cache.BuildFullCache(null, CancellationToken.None);

        Assert.True(cache.TryGetEntry(episodes[0].Id, out var a));
        Assert.True(cache.TryGetEntry(episodes[1].Id, out var b));
        Assert.True(cache.TryGetEntry(season.Id, out var se));
        Assert.True(cache.TryGetEntry(series.Id, out var s));
        TagMediaStream stream(TagCacheEntry e, string type) => e.StreamData!.Streams!.First(x => x.Type == type);
        Assert.Same(stream(a, "Video").Codec, stream(b, "Video").Codec);
        Assert.Same(stream(a, "Video").Profile, stream(b, "Video").Profile);
        Assert.Same(stream(a, "Video").AspectRatio, stream(b, "Video").AspectRatio);
        Assert.Same(stream(a, "Video").DisplayTitle, stream(b, "Video").DisplayTitle);
        Assert.Same(stream(a, "Audio").Language, stream(b, "Audio").Language);
        Assert.Same(stream(a, "Audio").ChannelLayout, stream(b, "Audio").ChannelLayout);
        Assert.Same(stream(a, "Audio").Title, stream(b, "Audio").Title);
        Assert.Same(a.SeriesId, b.SeriesId);
        Assert.Same(a.SeriesId, se.SeriesId);
        Assert.Same(a.OfficialRating, b.OfficialRating);
        Assert.Same(a.Genres, b.Genres);
        Assert.Same(a.AudioLanguages, b.AudioLanguages);
        var version = a.StreamData!.Sources![0].Id!;
        Assert.Same(version, se.QualityEpisodeIds!.Single(id => id == version));
        Assert.Same(a.StatusEpisodeIds, b.StatusEpisodeIds);
        var contributor = a.StatusEpisodeIds![0];
        Assert.Same(contributor, s.QualityEpisodeIds!.First(id => id == contributor));
        // A container still shares its representative episode's stream data object.
        Assert.True(ReferenceEquals(se.StreamData, a.StreamData) || ReferenceEquals(se.StreamData, b.StreamData));
        // The items Jellyfin owns are never written into.
        Assert.NotSame(episodes[0].Genres, a.Genres);
        Assert.Equal(["Drama"], episodes[0].Genres);
    }

    /// <summary>Cancels the refresh when it reports every page stored, synchronously, as the scheduled task's progress runs.</summary>
    private sealed class CancelWhenEveryPageIsStored(CancellationTokenSource cancel) : IProgress<double>
    {
        public void Report(double value)
        {
            if (value >= 100) cancel.Cancel();
        }
    }

    [Fact]
    public void ScheduledRefreshCancelledAfterItsLastPagePublishesAndSavesNothing()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var (library, _, _, episodes) = BuiltShow();
        using var cache = Service(f, library.Object);
        using var cancel = new CancellationTokenSource();

        // The scheduled task's call on an empty cache (a full build), cancelled once the last page is stored: the
        // sharing pass and the publish run after every page's own cancellation check, and must not finish the build.
        Assert.Throws<OperationCanceledException>(() => cache.ReconcileCache(new CancelWhenEveryPageIsStored(cancel), cancel.Token));

        Assert.Equal(0, cache.Count);
        Assert.False(cache.TryGetEntry(episodes[0].Id, out _));
        Assert.False(File.Exists(Path.Combine(f.Core.ConfigRoot, "tag-cache.json")));
        // The pass itself stops on the token.
        var items = Clone(Show(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid()));
        Assert.Throws<OperationCanceledException>(() => TagCacheStringCanonicalizer.Canonicalize(items, cancel.Token));
    }

    [Fact]
    public void ASeasonsSharedContributorListCostsOneContentLookup()
    {
        // The full build gives every episode of a season the same contributor array. Hashing and comparing it again
        // for each episode made the pass quadratic in the season's length (seconds here, under the rebuild lock).
        const int count = 15_000;
        var keys = Enumerable.Range(0, count).Select(_ => Guid.NewGuid().ToString("N")).ToArray();
        var sources = keys.Select(key => new string(key.AsSpan())).Order(StringComparer.Ordinal).ToArray();
        var items = keys.ToDictionary(key => key, _ => new TagCacheEntry { Type = "Episode", StatusEpisodeIds = sources });

        var timer = System.Diagnostics.Stopwatch.StartNew();
        TagCacheStringCanonicalizer.Canonicalize(items);
        timer.Stop();

        Assert.True(timer.Elapsed < TimeSpan.FromSeconds(1), $"{count:N0} episodes of one season took {timer.Elapsed.TotalMilliseconds:F0} ms");
        var shared = items[keys[0]].StatusEpisodeIds!;
        Assert.NotSame(sources, shared);
        Assert.Equal(sources, shared);
        Assert.All(items.Values, entry => Assert.Same(shared, entry.StatusEpisodeIds));
        // The key strings inside, as before.
        var keyOf = keys.ToDictionary(key => key, StringComparer.Ordinal);
        Assert.All(shared, id => Assert.Same(keyOf[id], id));
    }

    [Fact]
    public void SharingChangesNoValueAndWritesIntoNoExistingObject()
    {
        Guid series = Guid.NewGuid(), season = Guid.NewGuid(), first = Guid.NewGuid(), second = Guid.NewGuid();
        var expected = Show(series, season, first, second);
        // From JSON, as the load reads it: every value its own instance.
        var items = Clone(expected);
        var seriesKey = series.ToString("N");
        var firstKey = first.ToString("N");
        // A Series/Season shares its representative episode's stream data object.
        items[seriesKey].StreamData = items[firstKey].StreamData;
        var shownStreamData = Clone(expected);
        shownStreamData[seriesKey].StreamData = shownStreamData[firstKey].StreamData;
        var genres = items[firstKey].Genres!;
        var genresBefore = genres.ToArray();
        var qualities = items[firstKey].StreamData!.DistinctQualities!;
        var qualitiesBefore = qualities.ToArray();
        var summary = items[seriesKey].QualitySummary!;
        var categoriesBefore = summary.Categories.ToArray();
        var streams = items[firstKey].StreamData!.Streams!;
        var entries = items.ToDictionary(pair => pair.Key, pair => pair.Value);

        TagCacheStringCanonicalizer.Canonicalize(items);

        foreach (var options in new[] { Disk, new JsonSerializerOptions { PropertyNamingPolicy = null, DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull }, new JsonSerializerOptions() })
        {
            Assert.Equal(JsonSerializer.Serialize(shownStreamData, options), JsonSerializer.Serialize(items, options));
        }

        foreach (var (key, entry) in items)
        {
            Assert.True(TagCacheEntry.ContentEquals(shownStreamData[key], entry));
            // Entries, stream data, streams and sources keep their identity (memos key on them).
            Assert.Same(entries[key], entry);
        }

        Assert.Same(items[seriesKey].StreamData, items[firstKey].StreamData);
        Assert.Same(streams, items[firstKey].StreamData!.Streams);
        // Equal records and arrays are one instance.
        var secondKey = second.ToString("N");
        Assert.Same(items[firstKey].Leaving, items[secondKey].Leaving);
        Assert.Same(items[firstKey].Logos, items[secondKey].Logos);
        Assert.Same(items[firstKey].CustomTags, items[seriesKey].CustomTags);
        Assert.Same(items[firstKey].StreamData!.DistinctQualities![0].Category, items[secondKey].StreamData!.DistinctQualities![0].Category);
        Assert.Same(items[seriesKey].QualitySummary!.Categories["Resolution"].Values, items[season.ToString("N")].QualitySummary!.Categories["Resolution"].Values);
        // Old arrays, lists and dictionaries are replaced, never written into.
        Assert.Equal(genresBefore, genres);
        for (var i = 0; i < genres.Length; i++) Assert.Same(genresBefore[i], genres[i]);
        Assert.NotSame(qualities, items[firstKey].StreamData!.DistinctQualities);
        for (var i = 0; i < qualities.Count; i++) Assert.Same(qualitiesBefore[i], qualities[i]);
        Assert.NotSame(summary, items[seriesKey].QualitySummary);
        Assert.Equal(categoriesBefore, summary.Categories.ToArray());
    }

    [Fact]
    public void QualitySummaryCopiesKeepEveryProperty()
    {
        // The summaries are rebuilt (their properties are init-only): a property the copy leaves out would be lost
        // from every loaded or fully built Series and Season. Copy a new one in TagCacheStringCanonicalizer, then list it here.
        static string[] Names(Type type) => type.GetProperties(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic).Select(p => p.Name).Order(StringComparer.Ordinal).ToArray();
        Assert.Equal(["AudioByLanguage", "AudioRegionFallback", "Categories", "EpisodeCount", "LatestExtras", "LegacyAudio", "LegacyAudioByLanguage", "LegacyAudioRegionFallback", "NextPremiere"], Names(typeof(TagQualitySummary)));
        Assert.Equal(["All", "AllAgree", "AllSetsAgree", "Best", "Latest", "LatestAll", "Shared", "Values"], Names(typeof(TagQualityCategory)));

        var summary = Summary(nextPremiere: 1_900_000_000_000);
        var entry = new TagCacheEntry { Type = "Series", QualitySummary = summary };
        TagCacheStringCanonicalizer.Canonicalize(new Dictionary<string, TagCacheEntry> { ["s"] = entry });

        var copy = entry.QualitySummary!;
        Assert.NotSame(summary, copy);
        Assert.True(TagQualitySummary.ContentEquals(summary, copy));
        Assert.Equal(1_900_000_000_000, copy.NextPremiere);
        Assert.Equal(JsonSerializer.Serialize(summary), JsonSerializer.Serialize(copy));
        Assert.Equal(summary.AudioByLanguage.Keys, copy.AudioByLanguage.Keys);
        Assert.Same(summary.Categories.Comparer, copy.Categories.Comparer);

        // A null the JSON put where a collection or category belongs stays null (an explicit null in a damaged file).
        var damaged = new TagQualitySummary { Categories = null!, LegacyAudio = null!, LatestExtras = null!, AudioByLanguage = new() { ["eng"] = null! } };
        var damagedEntry = new TagCacheEntry { Type = "Season", QualitySummary = damaged };
        TagCacheStringCanonicalizer.Canonicalize(new Dictionary<string, TagCacheEntry> { ["s"] = damagedEntry });
        var damagedCopy = damagedEntry.QualitySummary!;
        Assert.Null(damagedCopy.Categories);
        Assert.Null(damagedCopy.LegacyAudio);
        Assert.Null(damagedCopy.LatestExtras);
        Assert.Null(damagedCopy.AudioByLanguage["eng"]);
        Assert.Equal(JsonSerializer.Serialize(damaged, Disk), JsonSerializer.Serialize(damagedCopy, Disk));
    }

    [Fact]
    public void EveryStringPropertyIsSharedUnlessItNamesOneFile()
    {
        // A new string field on an entry, its stream data, a stream or a version is shared too, or listed here as one
        // that names a single file (almost never repeated).
        string[] perFile = ["TagStreamData.ItemName", "TagStreamData.ItemPath", "TagMediaSource.Path", "TagMediaSource.Name", "TagMediaSource.Revision"];
        static T Fill<T>(T target)
        {
            foreach (var property in typeof(T).GetProperties().Where(p => p.CanWrite))
            {
                if (property.PropertyType == typeof(string)) property.SetValue(target, new string(property.Name.AsSpan()));
                else if (property.PropertyType == typeof(string[])) property.SetValue(target, new[] { new string(property.Name.AsSpan()) });
            }

            return target;
        }
        TagCacheEntry Make()
        {
            var entry = Fill(new TagCacheEntry());
            entry.StreamData = Fill(new TagStreamData());
            entry.StreamData.Streams = [Fill(new TagMediaStream())];
            entry.StreamData.Sources = [Fill(new TagMediaSource())];
            return entry;
        }

        TagCacheEntry a = Make(), b = Make();
        TagCacheStringCanonicalizer.Canonicalize(new Dictionary<string, TagCacheEntry> { ["a"] = a, ["b"] = b });

        var pairs = new (object A, object B)[] { (a, b), (a.StreamData!, b.StreamData!), (a.StreamData!.Streams![0], b.StreamData!.Streams![0]), (a.StreamData.Sources![0], b.StreamData.Sources![0]) };
        foreach (var (x, y) in pairs)
        {
            foreach (var property in x.GetType().GetProperties().Where(p => p.PropertyType == typeof(string) || p.PropertyType == typeof(string[])))
            {
                var name = x.GetType().Name + "." + property.Name;
                if (perFile.Contains(name)) Assert.NotSame(property.GetValue(x), property.GetValue(y));
                else Assert.True(ReferenceEquals(property.GetValue(x), property.GetValue(y)), $"{name} is not shared");
            }
        }
    }
}

/// <summary>
/// Opt-in measurement of what sharing saves on a real snapshot: set JE_BENCH_TAG_STRINGS to a tag-cache.json path and
/// run <c>dotnet test tests/backend -p:JellyfinTarget=jf12 --filter TagCacheStringSharingBenchmark --logger "console;verbosity=detailed"</c>.
/// Without the variable it does nothing. After a warm-up, each run loads the snapshot twice, one load at a time: once the way
/// LoadFromDisk did before this change (deserialize, then intern equal contributor lists) and once the way it does now
/// (the sharing pass first). It reports the heap each load retains (forced full collections) and the pass time, over
/// five runs.
/// </summary>
public class TagCacheStringSharingBenchmark
{
    private readonly ITestOutputHelper _output;

    public TagCacheStringSharingBenchmark(ITestOutputHelper output) => _output = output;

    private sealed class Snapshot
    {
        public Dictionary<string, TagCacheEntry> Items { get; set; } = new();
    }

    /// <summary>The loader's ordinal content comparer for contributor lists (TagCacheService.StatusSourceComparer).</summary>
    private sealed class ContributorListComparer : IEqualityComparer<string[]>
    {
        public bool Equals(string[]? a, string[]? b) => ReferenceEquals(a, b) || (a != null && b != null && a.SequenceEqual(b, StringComparer.Ordinal));

        public int GetHashCode(string[] values)
        {
            var hash = new HashCode();
            foreach (var value in values) hash.Add(value, StringComparer.Ordinal);
            return hash.ToHashCode();
        }
    }

    /// <summary>The loader's interning of equal contributor lists, which runs with and without the pass.</summary>
    private static void InternContributorLists(Dictionary<string, TagCacheEntry> items)
    {
        var contributorLists = new Dictionary<string[], string[]>(new ContributorListComparer());
        foreach (var entry in items.Values)
        {
            if (entry.StatusEpisodeIds is not { } sources) continue;
            if (contributorLists.TryGetValue(sources, out var shared)) entry.StatusEpisodeIds = shared;
            else contributorLists.Add(sources, sources);
        }
    }

    /// <summary>One load of the snapshot, with or without the sharing pass, and the heap its entries retain.</summary>
    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    private static (int Entries, long Retained, int Distinct, double PassMs) Load(string path, bool share)
    {
        var empty = GC.GetTotalMemory(true);
        Snapshot snapshot;
        using (var stream = File.OpenRead(path)) snapshot = JsonSerializer.Deserialize<Snapshot>(stream)!;
        var watch = System.Diagnostics.Stopwatch.StartNew();
        var distinct = share ? TagCacheStringCanonicalizer.Canonicalize(snapshot.Items) : 0;
        watch.Stop();
        InternContributorLists(snapshot.Items);
        var retained = GC.GetTotalMemory(true) - empty;
        GC.KeepAlive(snapshot);
        return (snapshot.Items.Count, retained, distinct, watch.Elapsed.TotalMilliseconds);
    }

    [Fact]
    public void Retained_heap_of_a_real_snapshot_loaded_without_and_with_sharing()
    {
        var path = Environment.GetEnvironmentVariable("JE_BENCH_TAG_STRINGS");
        if (string.IsNullOrEmpty(path)) return;
        // The first load also allocates the serializer's and the pass's one-time state: keep it out of both numbers.
        Load(path, share: false);
        Load(path, share: true);
        var times = new List<double>();
        var savings = new List<long>();
        for (var run = 0; run < 5; run++)
        {
            var (entries, before, _, _) = Load(path, share: false);
            var (_, after, distinct, passMs) = Load(path, share: true);
            times.Add(passMs);
            savings.Add(before - after);
            _output.WriteLine($"run {run + 1}: {entries:N0} entries, retained {before / 1048576.0:F1} MiB without sharing, {after / 1048576.0:F1} MiB with it "
                + $"({(before - after) / 1048576.0:F1} MiB, {(before - after) / (double)entries:F0} B per entry less), {distinct:N0} distinct strings, pass {passMs:F0} ms");
        }

        _output.WriteLine($"median: {savings.Order().ElementAt(savings.Count / 2) / 1048576.0:F1} MiB less, pass {times.Order().ElementAt(times.Count / 2):F0} ms");
    }
}
