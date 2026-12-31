using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services;

namespace JE.Tests.Features.Platform;

public class ApiCdnRefreshTests
{
    private sealed class Reports : IProgress<double>
    {
        public List<double> Values { get; } = new();
        public void Report(double value) => Values.Add(value);
    }

    [Fact]
    public async Task FullKnownAssetRefreshContinuesAfterHttpTimeoutAndReportsCompletion()
    {
        using var f = new CoreFixture();
        var calls = 0;
        using var transport = new IntegrationTransport((request, _) =>
        {
            var index = calls++;
            if (index == 0) throw new TaskCanceledException("simulated HttpClient timeout; caller remains active");
            var path = CdnAssetService.KnownAssets[index].Path;
            var mime = Path.GetExtension(path).ToLowerInvariant() switch {
                ".svg" => "image/svg+xml", ".css" => "text/css", ".ico" => "image/x-icon",
                ".jpg" or ".jpeg" => "image/jpeg", ".txt" => "text/plain", _ => "image/png"
            };
            return Task.FromResult(IntegrationTransport.Response("synthetic-asset", type: mime));
        });
        var service = new CdnAssetService(f.Logger, transport, f.Paths.Object);
        var progress = new Reports();
        await service.RefreshKnownAsync(progress, CancellationToken.None);
        Assert.Equal(CdnAssetService.KnownAssets.Count, calls);
        Assert.Equal(calls, progress.Values.Count);
        Assert.Equal(100, progress.Values[^1]);
        Assert.True(progress.Values.SequenceEqual(progress.Values.Order()));
        Assert.Equal(calls - 1, Directory.GetFiles(f.Root, "*.bin", SearchOption.AllDirectories).Length);
        Assert.Empty(Directory.GetFiles(f.Root, "*.tmp", SearchOption.AllDirectories));
        // At least the next asset is durably cached; a timeout must not abort the sweep.
        var afterFailure = CdnAssetService.KnownAssets[1];
        var asset = await service.GetAsync(afterFailure.Source, afterFailure.Path, false, CancellationToken.None);
        Assert.NotNull(asset);
        Assert.Equal("synthetic-asset", System.Text.Encoding.UTF8.GetString(asset.Content));
        Assert.Equal(calls, transport.Calls);
    }

    // Upstream 189a0a26: the Services tab's Maintainerr card draws this logo through the CDN route.
    [Fact]
    public void TheMaintainerrCardLogoIsKeptWarmWithTheOtherServiceLogos()
        => Assert.Contains(("selfhst", "svg/maintainerr.svg"), CdnAssetService.KnownAssets);

    [Fact]
    public async Task RefreshPropagatesCallerCancellationWithoutReportingSuccess()
    {
        using var f = new CoreFixture();
        using var caller = new CancellationTokenSource();
        using var transport = new IntegrationTransport((_, _) =>
        {
            caller.Cancel();
            throw new OperationCanceledException(caller.Token);
        });
        var progress = new Reports();
        var service = new CdnAssetService(f.Logger, transport, f.Paths.Object);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => service.RefreshKnownAsync(progress, caller.Token));
        Assert.Equal(1, transport.Calls);
        Assert.Empty(progress.Values);
    }

    [Fact]
    public async Task TimeoutOnForcedRefreshServesPreviouslyPersistedAsset()
    {
        using var f = new CoreFixture();
        var path = "svg/regression-" + Guid.NewGuid().ToString("N") + ".svg";
        var timeout = false;
        using var transport = new IntegrationTransport((_, _) => timeout
            ? throw new TaskCanceledException("simulated upstream timeout")
            : Task.FromResult(IntegrationTransport.Response("<svg/>", type: "image/svg+xml")));
        var service = new CdnAssetService(f.Logger, transport, f.Paths.Object);
        var initial = await service.GetAsync("selfhst", path, false, CancellationToken.None);
        Assert.NotNull(initial);
        timeout = true;
        var reopened = new CdnAssetService(f.Logger, transport, f.Paths.Object);
        var stale = await reopened.GetAsync("selfhst", path, forceRefresh: true, CancellationToken.None);
        Assert.NotNull(stale);
        Assert.Equal(initial.Content, stale.Content);
        Assert.Equal(initial.ETag, stale.ETag);
        Assert.Equal(2, transport.Calls);
    }

    [Theory]
    [InlineData("award-logos", "oscar", "image/svg+xml")]
    [InlineData("award-logos", "kids-choice", "image/png")]
    [InlineData("ibb", "fdbkXQdP/jellyseerr-poster-not-found.png", "image/png")]
    [InlineData("moonbase", "moonfin-client", "image/png")]
    [InlineData("mdblist-logos", "imdb.png", "image/png")]
    [InlineData("mdblist-static", "favicon.ico", "image/x-icon")]
    [InlineData("ddd-static", "favicon.ico", "image/x-icon")]
    public async Task BundledAssetsAreServedWithoutAnyNetworkCall(string source, string path, string type)
    {
        using var f = new CoreFixture();
        using var transport = new IntegrationTransport((_, _) => throw new InvalidOperationException("network used"));
        var service = new CdnAssetService(f.Logger, transport, f.Paths.Object);
        Assert.True(service.IsValidSource(source));
        var asset = await service.GetAsync(source, path, false, CancellationToken.None);
        Assert.NotNull(asset);
        Assert.Equal(type, asset.ContentType);
        Assert.NotEmpty(asset.Content);
        Assert.Equal(0, transport.Calls);
        Assert.Null(await service.GetAsync(source, "not-bundled.png", false, CancellationToken.None));
    }

    // Without the internet the older copies stay in use, and the log says so.
    [Fact]
    public async Task ARefreshThatFetchedNothingSaysSoAndHowManyOldCopiesStay()
    {
        using var f = new CoreFixture();
        var away = false;
        using var transport = new IntegrationTransport((request, _) => away
            ? throw new HttpRequestException("the internet is away")
            : Task.FromResult(IntegrationTransport.Response("x", type: Path.GetExtension(request.RequestUri!.AbsolutePath).ToLowerInvariant() switch {
                ".svg" => "image/svg+xml", ".css" => "text/css", ".ico" => "image/x-icon", ".jpg" or ".jpeg" => "image/jpeg", ".txt" => "text/plain", _ => "image/png" })));
        var service = new CdnAssetService(f.Logger, transport, f.Paths.Object);
        string[] Said() => Directory.GetFiles(f.Root, "*.log", SearchOption.AllDirectories).SelectMany(path =>
        {
            using var reader = new StreamReader(new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite));
            return reader.ReadToEnd().Split('\n');
        }).Where(line => line.Contains("[CDN] Refreshed")).ToArray();
        await service.RefreshKnownAsync(null, CancellationToken.None);
        var all = CdnAssetService.KnownAssets.Count;
        Assert.EndsWith($"Refreshed {all}/{all} known assets into the local cache.", Assert.Single(Said()).TrimEnd());
        away = true;
        await service.RefreshKnownAsync(null, CancellationToken.None);
        Assert.Contains($"Refreshed 0/{all} known assets into the local cache; {all} ", Said()[^1]);
    }

    private static IntegrationTransport Icons() => new((_, _) => Task.FromResult(IntegrationTransport.Response("<svg/>", type: "image/svg+xml")));

    [Fact]
    public async Task AWriteThatFailedLeavesNoFileBehind()
    {
        using var f = new CoreFixture();
        var path = "svg/regression-" + Guid.NewGuid().ToString("N") + ".svg";
        using var transport = Icons();
        var service = new CdnAssetService(f.Logger, transport, f.Paths.Object);
        Assert.NotNull(await service.GetAsync("selfhst", path, true, CancellationToken.None));
        // The file cannot take its place this time.
        var stored = Directory.GetFiles(f.Root, "*.bin", SearchOption.AllDirectories).Single();
        File.Delete(stored);
        Directory.CreateDirectory(stored);
        Assert.NotNull(await service.GetAsync("selfhst", path, true, CancellationToken.None));
        Assert.Empty(Directory.GetFiles(f.Root, "*.tmp", SearchOption.AllDirectories));
    }

    [Theory]
    [InlineData("")]
    [InlineData("<sv")]
    [InlineData("<SVG/>")] // As long as it was: of another version than its note.
    public async Task AStoredIconThatIsNotWhatWasFetchedIsFetchedAgain(string left)
    {
        using var f = new CoreFixture();
        var path = "svg/regression-" + Guid.NewGuid().ToString("N") + ".svg";
        using var transport = Icons();
        var service = new CdnAssetService(f.Logger, transport, f.Paths.Object);
        Assert.NotNull(await service.GetAsync("selfhst", path, false, CancellationToken.None));
        File.WriteAllText(Directory.GetFiles(f.Root, "*.bin", SearchOption.AllDirectories).Single(), left);
        // As after a restart: nothing of it is in memory.
        var hot = typeof(CdnAssetService).GetField("_hot", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static)!.GetValue(null)!;
        hot.GetType().GetMethod("Remove", [typeof(string)])!.Invoke(hot, ["selfhst/" + path]);
        var served = await new CdnAssetService(f.Logger, transport, f.Paths.Object).GetAsync("selfhst", path, false, CancellationToken.None);
        Assert.Equal("<svg/>", System.Text.Encoding.UTF8.GetString(served!.Content));
    }
}
