using System.Diagnostics;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Library;
using Moq;
using Xunit.Abstractions;
using static JE.Tests.Features.SpoilerGuard.PrivacySpoilerCollectionScopeTests;
using static JE.Tests.Features.SpoilerGuard.PrivacySpoilerTagScopeTests;

namespace JE.Tests.Features.SpoilerGuard;

/// <summary>
/// Opt-in server benchmark of Spoiler Guard's movie collection scope in a tag-cache strip (the walk every
/// GET /tag-cache delta, page and full load runs): set JE_BENCH_SG_SCOPE=1 and run
/// <c>dotnet test tests/backend --filter PrivacySpoilerCollectionScopeBenchmark --logger "console;verbosity=detailed"</c>.
/// Without the variable it is skipped. Reports, per library size, the cold walk (nothing memoised) and the warm
/// walk (every movie memoised) with their collection lookups; each lookup reads the collection's members, which is a
/// library query per collection on Jellyfin 12 (here a mock, so the time shows the plugin's own cost only). Uses only
/// APIs that exist before and after the per-request batch, so the same file measures both builds.
/// </summary>
[Collection("Plugin singleton")]
public class PrivacySpoilerCollectionScopeBenchmark
{
    private readonly ITestOutputHelper _output;

    public PrivacySpoilerCollectionScopeBenchmark(ITestOutputHelper output) => _output = output;

    [BenchmarkFact("JE_BENCH_SG_SCOPE")]
    public void Collection_scope_in_tag_cache_strips_at_2k_5k_and_20k_movies()
    {
        foreach (var size in new[] { 2_000, 5_000, 20_000 }) Run(size, collections: 10);
        Run(2_000, collections: 70); // over 64 opted collections: never memoised
    }

    private void Run(int size, int collections)
    {
        using var core = new CoreFixture();
        using var library = new CollectionLibrary();
        var resolver = new SpoilerUserResolver(core.Manager, library.Library.Object, core.Logger, null!);
        var stripper = SeriesProgressFake.Stripper(library.Library.Object, Mock.Of<IUserDataManager>(), resolver);
        var cold = new List<double>();
        var warm = new List<double>();
        int coldLookups = 0, warmLookups = 0;
        for (var run = 0; run < 5; run++)
        {
            // New ids every run, so the cold walk starts with nothing memoised.
            var movies = library.AddMovies(size);
            var boxes = Enumerable.Range(0, collections).Select(i => library.AddBox(movies.Skip(i * 20).Take(20).ToArray())).ToArray();
            var policy = SpoilerTagDataStripper.CreatePolicy(StripTagsConfig(), Opt(boxes))!;
            var user = NewViewer();
            var before = library.CollectionLookups;
            cold.Add(Time(() => stripper.StripTagCache(policy, user, Entries(movies))));
            coldLookups = library.CollectionLookups - before;
            before = library.CollectionLookups;
            warm.Add(Time(() => stripper.StripTagCache(policy, user, Entries(movies))));
            warmLookups = library.CollectionLookups - before;
        }
        _output.WriteLine($"{size:N0} movies, {collections} opted collections: cold walk median {Median(cold):F1} ms, {coldLookups:N0} collection lookups; warm walk median {Median(warm):F1} ms, {warmLookups:N0} lookups (5 runs)");
    }

    private static Dictionary<string, TagCacheEntry> Entries(IEnumerable<MediaBrowser.Controller.Entities.BaseItem> movies)
        => movies.ToDictionary(m => m.Id.ToString("N"), _ => new TagCacheEntry { Type = "Movie", Genres = ["Secret"], LastUpdated = 100 });

    private static double Time(Action action)
    {
        var watch = Stopwatch.StartNew();
        action();
        return watch.Elapsed.TotalMilliseconds;
    }

    private static double Median(List<double> values)
    {
        var sorted = values.Order().ToArray();
        return sorted[sorted.Length / 2];
    }
}
