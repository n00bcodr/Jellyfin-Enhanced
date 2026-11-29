using System.Diagnostics;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Helpers;
using Jellyfin.Plugin.JellyfinEnhanced.Model;
using Jellyfin.Plugin.JellyfinEnhanced.Services;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Globalization;
using Moq;
using Xunit.Abstractions;

namespace JE.Tests;

/// <summary>
/// Opt-in benchmark of the tag cache's disk snapshot (tag-cache.json): set JE_BENCH_TAG_CACHE=1 and run
/// <c>dotnet test tests/backend -p:JellyfinTarget=jf12 --filter TagCacheSnapshotBenchmark --logger "console;verbosity=detailed"</c>.
/// Without the variable it does nothing. Each case starts from a snapshot in the layout every build reads
/// (the lists inside the entries), loads it, saves it in this build's layout, then reports that file's size
/// and the median time and allocation of saving the loaded cache and of loading the file into a new service.
/// Cases: a TV library of 1,000 seasons of 20 episodes, and one 1,000-episode season (absolute numbering). Set
/// JE_BENCH_TAG_CACHE_SNAPSHOT to a real tag-cache.json to measure that file as well.
/// </summary>
[Collection("Plugin singleton")]
public class TagCacheSnapshotBenchmark
{
    private const int Runs = 7;
    private readonly ITestOutputHelper _output;

    public TagCacheSnapshotBenchmark(ITestOutputHelper output) => _output = output;

    [Fact]
    public void Snapshot_save_and_load()
    {
        if (Environment.GetEnvironmentVariable("JE_BENCH_TAG_CACHE") != "1") return;
        Run("TV library, 200 series x 5 seasons x 20 episodes", Inline(Library(series: 200, seasons: 5, episodes: 20)));
        Run("one 1,000-episode season", Inline(Library(series: 1, seasons: 1, episodes: 1000)));
        if (Environment.GetEnvironmentVariable("JE_BENCH_TAG_CACHE_SNAPSHOT") is { Length: > 0 } real)
            Run($"real snapshot {Path.GetFileName(real)}", File.ReadAllBytes(real));
    }

    /// <summary>A snapshot of <paramref name="items"/> as every build writes and reads it: lists inside the entries, nulls left out.</summary>
    private static byte[] Inline(Dictionary<string, TagCacheEntry> items) => JsonSerializer.SerializeToUtf8Bytes(new
    {
        SchemaVersion = TagCacheService.CurrentCacheSchemaVersion, Version = 1, LastModified = 200,
        LastReconciledUtcTicks = new DateTime(2026, 1, 1).Ticks, Items = items,
    }, new JsonSerializerOptions { DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull });

    /// <summary>A snapshot in the inline layout, shaped like the full build's entries for these shows.</summary>
    private static Dictionary<string, TagCacheEntry> Library(int series, int seasons, int episodes)
    {
        var items = new Dictionary<string, TagCacheEntry>();
        var aired = new DateTimeOffset(2010, 1, 1, 0, 0, 0, TimeSpan.Zero).ToUnixTimeMilliseconds();
        for (var s = 0; s < series; s++)
        {
            var seriesKey = Guid.NewGuid().ToString("N");
            var seriesEpisodes = new List<string>();
            for (var n = 1; n <= seasons; n++)
            {
                var seasonKey = Guid.NewGuid().ToString("N");
                var keys = Enumerable.Range(0, episodes).Select(_ => Guid.NewGuid().ToString("N")).ToArray();
                var siblings = keys.Order(StringComparer.Ordinal).ToArray();
                for (var e = 0; e < episodes; e++)
                {
                    items[keys[e]] = new TagCacheEntry
                    {
                        Type = "Episode", Genres = ["Drama", "Mystery"], OfficialRating = "TV-14", AudioLanguages = ["eng"], SubtitleLanguages = ["eng", "spa"],
                        StreamData = new TagStreamData { Streams = [new TagMediaStream { Type = "Video", Codec = "hevc", Height = 1080, Width = 1920 }, new TagMediaStream { Type = "Audio", Codec = "eac3", Channels = 6, Language = "eng" }] },
                        SeriesId = seriesKey, SeasonNumber = n, EpisodeNumber = e + 1, DateCreated = aired + e, PremiereDate = aired + e,
                        EpisodeIndex = new TagEpisodeIndex { Season = n, Episode = e + 1, IsLast = e == episodes - 1 },
                        StatusEpisodeIds = siblings, LastUpdated = 100,
                    };
                }
                seriesEpisodes.AddRange(keys);
                items[seasonKey] = new TagCacheEntry
                {
                    Type = "Season", Genres = ["Drama", "Mystery"], SeriesId = seriesKey, SeasonNumber = n, LatestEpisodeAired = aired + episodes,
                    LatestEpisodeIndex = new TagEpisodeIndex { Season = n, Episode = episodes, IsLast = true }, SeasonPremiere = new TagSeasonPremiere { Season = n, Aired = aired },
                    StatusEpisodeIds = siblings.ToArray(), QualityEpisodeIds = siblings.ToArray(), LastUpdated = 100,
                };
            }
            var all = seriesEpisodes.Order(StringComparer.Ordinal).ToArray();
            items[seriesKey] = new TagCacheEntry
            {
                Type = "Series", Genres = ["Drama", "Mystery"], Status = "Ended", LatestEpisodeAired = aired + episodes,
                StatusEpisodeIds = all, QualityEpisodeIds = all.ToArray(), LastUpdated = 100,
            };
        }

        return items;
    }

    private void Run(string name, byte[] bytes)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        Directory.CreateDirectory(f.Core.ConfigRoot);
        var path = Path.Combine(f.Core.ConfigRoot, "tag-cache.json");
        // Written under this fixture's Custom tag rules: a snapshot from other rules (a real file) would
        // queue a background re-match on every load, which could overlap the timed saves.
        var rules = CustomTagMatcher.For(f.Plugin.Configuration).Fingerprint;
        var input = JsonNode.Parse(bytes)!.AsObject();
        input["CustomTagsFingerprint"] = rules;
        File.WriteAllBytes(path, JsonSerializer.SerializeToUtf8Bytes(input));
        var fingerprint = typeof(TagCacheService).GetField("_customTagsFingerprint", BindingFlags.Instance | BindingFlags.NonPublic)!;
        void AssertNoRematchQueued(TagCacheService loaded) => Assert.Equal(rules, (string?)fingerprint.GetValue(loaded));
        // An empty library: nothing a load-time refresh looks up is found (the same for both builds).
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns(Array.Empty<BaseItem>());
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns(Array.Empty<Guid>());
        TagCacheService New() => new(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));

        // Load the input once and write it in this build's layout.
        int count;
        using (var first = New())
        {
            first.LoadFromDisk();
            AssertNoRematchQueued(first);
            count = first.Count;
            first.SaveToDisk();
        }
        Assert.True(count > 0, "the input snapshot did not load");
        var saved = new FileInfo(path).Length;

        using var cache = New();
        cache.LoadFromDisk();
        AssertNoRematchQueued(cache);
        var saves = Enumerable.Range(0, Runs).Select(_ => Measure(cache.SaveToDisk)).ToArray();
        var loads = Enumerable.Range(0, Runs).Select(_ =>
        {
            TagCacheService? loaded = null;
            var result = Measure(() => { loaded = New(); loaded.LoadFromDisk(); });
            Assert.Equal(count, loaded!.Count);
            AssertNoRematchQueued(loaded);
            loaded.Dispose();
            return result;
        }).ToArray();
        _output.WriteLine($"{name}: {count:N0} entries; input {bytes.Length / 1048576.0:F2} MiB, this build's snapshot {saved / 1048576.0:F2} MiB; "
            + $"save median {Median(saves, r => r.Ms):F1} ms {Median(saves, r => r.MiB):F1} MiB allocated; "
            + $"load median {Median(loads, r => r.Ms):F1} ms {Median(loads, r => r.MiB):F1} MiB allocated ({Runs} runs each)");
    }

    private static (double Ms, double MiB) Measure(Action action)
    {
        GC.Collect();
        GC.WaitForPendingFinalizers();
        GC.Collect();
        var allocated = GC.GetAllocatedBytesForCurrentThread();
        var timer = Stopwatch.StartNew();
        action();
        timer.Stop();
        return (timer.Elapsed.TotalMilliseconds, (GC.GetAllocatedBytesForCurrentThread() - allocated) / 1048576.0);
    }

    private static double Median((double Ms, double MiB)[] runs, Func<(double Ms, double MiB), double> value)
    {
        var sorted = runs.Select(value).Order().ToArray();
        return sorted.Length % 2 == 1 ? sorted[sorted.Length / 2] : (sorted[sorted.Length / 2 - 1] + sorted[sorted.Length / 2]) / 2;
    }
}
