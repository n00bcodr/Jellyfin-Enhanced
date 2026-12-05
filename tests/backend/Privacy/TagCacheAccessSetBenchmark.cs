using System.Diagnostics;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Model;
using Jellyfin.Plugin.JellyfinEnhanced.Services;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Globalization;
using Moq;
using Xunit;
using Xunit.Abstractions;

namespace JellyfinEnhanced.Tests;

/// <summary>
/// Opt-in server benchmark of per-user access-set recomputes: set JE_BENCH_ACCESS_SET=1 and run
/// <c>dotnet test tests/backend -p:JellyfinTarget=jf12 --filter TagCacheAccessSetBenchmark --logger "console;verbosity=detailed"</c>.
/// Without the variable it does nothing. It uses only APIs older builds have, so the same file measures a
/// build before and after a change. Per library size it reports, for the delta a page load sends after a
/// library change dropped the user's set (median of runs): the time and the bytes allocated on the request
/// thread; the memory one user's kept set holds; and for eight requests of one user that miss at once
/// against a 50 ms access query, how many queries ran and how long the burst took.
/// </summary>
[Collection("Plugin singleton")]
public class TagCacheAccessSetBenchmark
{
    private readonly ITestOutputHelper _output;

    public TagCacheAccessSetBenchmark(ITestOutputHelper output) => _output = output;

    [Fact]
    public void Access_set_recomputes_at_20k_and_100k_entries()
    {
        if (Environment.GetEnvironmentVariable("JE_BENCH_ACCESS_SET") != "1") return;
        foreach (var size in new[] { 20_000, 100_000 }) Run(size);
    }

    private void Run(int size)
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.TagCacheServerMode = true;
        var ids = Enumerable.Range(0, size).Select(_ => Guid.NewGuid()).ToArray();
        var users = Enumerable.Range(0, 4).Select(i => new User("user" + i, "default", "default") { Id = Guid.NewGuid() }).ToArray();
        var queries = 0; var queryDelay = 0;
        var library = new Mock<ILibraryManager>();
        library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery _) =>
        {
            Interlocked.Increment(ref queries);
            if (queryDelay > 0) Thread.Sleep(queryDelay);
            return ids;
        });
        Directory.CreateDirectory(f.Core.ConfigRoot);
        File.WriteAllText(Path.Combine(f.Core.ConfigRoot, "tag-cache.json"), JsonSerializer.Serialize(new { SchemaVersion = TagCacheService.CurrentCacheSchemaVersion, Version = 1, LastModified = 200, LastReconciledUtcTicks = new DateTime(2026, 1, 1).Ticks, Items = ids.ToDictionary(id => id.ToString("N"), _ => new TagCacheEntry { Type = "Movie", Genres = ["Drama"], LastUpdated = 100 }) }));
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new Jellyfin.Plugin.JellyfinEnhanced.Helpers.MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        cache.LoadFromDisk();
        var user = users[0];
        cache.GetCacheForUser(user, out _, out _, out _, since: 200); // JIT and first set

        // The page load's delta right after a library change (the flush dropped every set).
        var times = new List<double>(); var bytes = new List<long>();
        for (var run = 0; run < 9; run++)
        {
            cache.InvalidateUserAccess();
            GC.Collect(); GC.WaitForPendingFinalizers(); GC.Collect();
            var before = GC.GetAllocatedBytesForCurrentThread();
            var sw = Stopwatch.StartNew();
            cache.GetCacheForUser(user, out _, out _, out _, since: 200);
            sw.Stop();
            bytes.Add(GC.GetAllocatedBytesForCurrentThread() - before);
            times.Add(sw.Elapsed.TotalMilliseconds);
        }

        // What each user's kept set holds once the request is over.
        cache.InvalidateUserAccess();
        GC.Collect(); GC.WaitForPendingFinalizers(); GC.Collect();
        var baseline = GC.GetTotalMemory(true);
        foreach (var each in users) cache.GetCacheForUser(each, out _, out _, out _, since: 200);
        var retained = (GC.GetTotalMemory(true) - baseline) / users.Length;

        // Eight requests of one user that miss together, against a 50 ms access query.
        queryDelay = 50;
        cache.InvalidateUserAccess();
        queries = 0;
        using var start = new Barrier(8);
        var burst = Stopwatch.StartNew();
        var threads = Enumerable.Range(0, 8).Select(i => new Thread(() => { start.SignalAndWait(); cache.GetCacheForUser(user, out _, out _, out _, since: 200); })).ToList();
        threads.ForEach(t => t.Start());
        threads.ForEach(t => t.Join());
        burst.Stop();

        times.Sort(); bytes.Sort();
        _output.WriteLine($"{size:N0} entries: delta after a library change {times[times.Count / 2]:F2} ms (median of {times.Count}), {bytes[bytes.Count / 2] / 1048576.0:F2} MiB allocated; kept set {retained / 1048576.0:F2} MiB per user; 8 concurrent misses: {queries} access queries, {burst.Elapsed.TotalMilliseconds:F0} ms");
    }
}
