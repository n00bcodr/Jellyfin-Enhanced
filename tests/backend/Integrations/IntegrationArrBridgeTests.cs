using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Model.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Services.Acquire;
using Jellyfin.Plugin.JellyfinEnhanced.Services.ArrSearch;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Providers;
using MediaBrowser.Model.IO;
using MediaBrowser.Model.Tasks;
using Moq;

namespace JE.Tests;

[Collection("Plugin singleton")]
public sealed class IntegrationArrBridgeTests
{
    [Theory]
    [InlineData("/data/media/movies/Dune.mkv", "/media/movies/Dune.mkv")]
    [InlineData("/data/media/movies4k/Dune.mkv", "/uhd/Dune.mkv")]
    [InlineData("/data/media/movies4kx/Dune.mkv", "/media/movies4kx/Dune.mkv")]
    [InlineData("/unsafe/Dune.mkv", "/unsafe/Dune.mkv")]
    [InlineData(@"c:\DATA\media\x.mkv", "D:/Jellyfin/x.mkv")]
    [InlineData(@"c:\other\x.mkv", "/drive-c/other/x.mkv")]
    public void ArrPathsUseTheLongestSafeMapping(string path, string expected)
    {
        var mappings = ArrPathMapping.Parse("/media|/data/media\n/uhd|/data/media/movies4k\n/../bad|/unsafe\nD:/Jellyfin|C:/data/media\n/drive-c|C:/");
        Assert.Equal(expected, BridgePaths.Map(path, mappings).Path);
    }

    [Fact]
    public async Task MovieRootValidateChildrenReceivesOnlyTheRenamedFileAndItsFolder()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        var root = fake.AddLibrary("/movies", "movies");
        var folder = new RecordingFolder { Id = root.Id, Path = "/movies" };
        var manager = new Mock<ILibraryManager>();
        manager.Setup(m => m.GetItemById(root.Id)).Returns(folder);
        var adapter = new JellyfinLibraryAccess(manager.Object, Mock.Of<IProviderManager>(), Mock.Of<IFileSystem>(), Mock.Of<ITaskManager>(), '/');
        fake.PathsByProvider[(true, 42)] = ["/movies/Dune/Dune-old.mkv"];
        const string file = "/movies/Dune/Dune-new.mkv";
        var now = DateTimeOffset.UtcNow;
        fake.Files[file] = (100, now.UtcDateTime);
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        Assert.True(bridge.Enqueue(Import(config, 1, file, movie: true, titlePath: "/movies/Dune"), Generation(config)));

        await bridge.TickAsync(now, default);
        var validation = Assert.Single(fake.Refreshes);
        await adapter.RefreshFolderAsync(validation.Folder, validation.Paths, default);
        Assert.Equal(root.Id, validation.Folder);
        Assert.Equal(new[] { file, "/movies/Dune" }, folder.Paths);
        Assert.False(folder.Recursive);
        await adapter.RefreshFolderAsync(root.Id, [], default);
        Assert.Equal(1, folder.Validations);
        Assert.True(readiness.Pending(Guid.Empty, file));
    }

    [Fact]
    public async Task ANewSeasonFollowsThroughWhileTvRootsAndUnknownMoviesStayUntouched()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/tv", "tvshows");
        fake.AddLibrary("/movies", "movies");
        var series = fake.Index("/tv/Existing", "series");
        const string season = "/tv/Existing/Season 1";
        const string first = season + "/S01E01.mkv";
        const string second = season + "/S01E02.mkv";
        var now = DateTimeOffset.UtcNow;
        foreach (var path in new[] { first, second, "/tv/Unknown/S01E01.mkv", "/movies/Unknown/Unknown.mkv", "/elsewhere/S01E01.mkv" })
            fake.Files[path] = (100, now.UtcDateTime);
        fake.Discover = (id, _) =>
        {
            if (id == series.Id) fake.Index(season, "season");
            else
            {
                fake.Index(first, "episode");
                fake.Index(second, "episode");
                fake.ReadBack(first, now.UtcDateTime, series: series.Id, season: id);
                fake.ReadBack(second, now.UtcDateTime, series: series.Id, season: id, episode: 2);
            }
        };
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        var generation = Generation(config);
        Assert.True(bridge.Enqueue(Import(config, 1, first), generation));
        Assert.True(bridge.Enqueue(Import(config, 2, second), generation));
        Assert.True(bridge.Enqueue(Import(config, 3, "/tv/Unknown/S01E01.mkv"), generation));
        Assert.True(bridge.Enqueue(Import(config, 4, "/movies/Unknown/Unknown.mkv", movie: true), generation));
        Assert.True(bridge.Enqueue(Import(config, 5, "/elsewhere/S01E01.mkv"), generation));
        await bridge.TickAsync(now, default);
        await bridge.TickAsync(now.AddSeconds(2), default);
        await bridge.TickAsync(now.AddSeconds(4), default);
        Assert.Equal(series.Id, fake.Refreshes[0].Folder);
        Assert.Equal(new[] { first, season, second }, fake.Refreshes[0].Paths);
        Assert.Equal((fake.Items[season].Id, 2), (fake.Refreshes[1].Folder, fake.Refreshes[1].Paths.Length));
        Assert.Equal(2, fake.Refreshes.Count);
        Assert.Equal(2, Assert.Single(fake.TwinBatches).Length);
        Assert.Empty(readiness.Active());
    }

    [Fact]
    public async Task FailedFolderValidationBacksOffAndHealthyFolderReachesReadiness()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/tv", "tvshows");
        var broken = fake.Index("/tv/Broken", "series");
        var healthy = fake.Index("/tv/Healthy", "series");
        const string brokenFile = "/tv/Broken/S01E01.mkv";
        const string healthyFile = "/tv/Healthy/S01E01.mkv";
        var now = DateTimeOffset.UtcNow;
        fake.Files[brokenFile] = fake.Files[healthyFile] = (100, now.UtcDateTime);
        fake.Discover = (folder, _) =>
        {
            if (folder == broken.Id) throw new IOException("Cannot read folder");
            fake.Index(healthyFile, "episode");
            fake.ReadBack(healthyFile, now.UtcDateTime, series: healthy.Id, season: Guid.NewGuid());
        };
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        Assert.True(bridge.Enqueue(Import(config, 1, brokenFile), Generation(config)));
        Assert.True(bridge.Enqueue(Import(config, 2, healthyFile), Generation(config)));

        await bridge.TickAsync(now, default);
        Assert.Equal(new[] { broken.Id, healthy.Id }, fake.Refreshes.Select(call => call.Folder));
        await bridge.TickAsync(now.AddSeconds(2), default);
        Assert.True(readiness.Pending(Guid.Empty, brokenFile));
        Assert.False(readiness.Pending(Guid.Empty, healthyFile));
        Assert.Equal(2, fake.Refreshes.Count);
        await bridge.TickAsync(now.AddSeconds(60), default);
        Assert.Equal(broken.Id, fake.Refreshes[2].Folder);
    }

    [Fact]
    public async Task QueuedFileUsesCurrentMappingsAndWaitsForAStableStamp()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/tv", "tvshows");
        fake.Index("/tv/Existing", "series");
        var now = DateTimeOffset.UtcNow;
        const string file = "/tv/Existing/S01E01.mkv";
        fake.Files[file] = (100, now.UtcDateTime);
        using var bridge = Create(fixture, fake, out var config, out _);
        config.ArrBridgeStableSeconds = 3;
        Assert.True(bridge.Enqueue(Import(config, 1, "/different/Existing/S01E01.mkv"), Generation(config)));
        var instance = config.GetEnabledSonarrInstances().Single();
        instance.PathMappings = "/tv|/different";
        config.SonarrInstances = JsonSerializer.Serialize(new[] { instance });
        ArrInstanceConfiguration.Invalidate();

        await bridge.TickAsync(now, default);
        fake.Files[file] = (200, now.AddSeconds(2).UtcDateTime);
        await bridge.TickAsync(now.AddSeconds(2), default);
        await bridge.TickAsync(now.AddSeconds(4), default);
        Assert.Empty(fake.Refreshes);
        await bridge.TickAsync(now.AddSeconds(6), default);
        Assert.Equal(file, Assert.Single(Assert.Single(fake.Refreshes).Paths));
    }

    [Fact]
    public async Task DisabledBridgeDoesNoWorkAndAScanDefersPickup()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess { LibraryScanRunning = true };
        fake.AddLibrary("/tv", "tvshows");
        fake.Index("/tv/Existing", "series");
        var now = DateTimeOffset.UtcNow;
        const string file = "/tv/Existing/S01E01.mkv";
        fake.Files[file] = (100, now.UtcDateTime);
        using var bridge = Create(fixture, fake, out var config, out _);
        Assert.True(bridge.Enqueue(Import(config, 1, file), Generation(config)));
        await bridge.TickAsync(now, default);
        Assert.Empty(fake.Lookups);
        fake.LibraryScanRunning = false;
        config.ArrSearchEnabled = false;
        await bridge.TickAsync(now.AddSeconds(2), default);
        Assert.False(bridge.Enqueue(Import(config, 2, file), Generation(config)));
        Assert.Empty(fake.Lookups);
    }

    [Fact]
    public void MissingTwinPredicateUsesThePhysicalSeriesAndEpisodeRange()
    {
        var series = Guid.NewGuid();
        var file = new Episode { Id = Guid.NewGuid(), SeriesId = series, ParentIndexNumber = 1, IndexNumber = 4, IndexNumberEnd = 5, Path = "/tv/a.mkv" };
        var twin = new Episode { Id = Guid.NewGuid(), SeriesId = series, ParentIndexNumber = 1, IndexNumber = 5, IsVirtualItem = true };
        Assert.True(JellyfinLibraryAccess.IsMissingTwin(file, series, twin));
        twin.SeriesId = Guid.NewGuid();
        Assert.False(JellyfinLibraryAccess.IsMissingTwin(file, series, twin));
        twin.SeriesId = series;
        twin.Path = "/tv/another.mkv";
        Assert.False(JellyfinLibraryAccess.IsMissingTwin(file, series, twin));
    }

    internal static JellyfinBridge Create(CoreFixture fixture, FakeLibraryAccess library,
        out PluginConfiguration config, out BridgeImportReadiness readiness)
    {
        var current = new PluginConfiguration { ArrSearchEnabled = true, ArrBridgeStableSeconds = 0 };
        current.SonarrInstances = JsonSerializer.Serialize(new[] { Instance("sonarr") });
        current.RadarrInstances = JsonSerializer.Serialize(new[] { Instance("radarr") });
        var bridge = new JellyfinBridge(library, readiness = new(), fixture.Logger);
        bridge.UseConfiguration(() => current);
        config = current;
        return bridge;
    }

    internal static ArrInstance Instance(string service) => new() { Name = service, Url = "http://127.0.0.1/" + service, ApiKey = "fixture" };

    internal static long Generation(PluginConfiguration config) => ArrInstanceConfiguration.Capture(config).Generation;

    internal static ArrImport Import(PluginConfiguration config, long id, string path, bool movie = false, string? titlePath = null)
    {
        var instance = (movie ? config.GetEnabledRadarrInstances() : config.GetEnabledSonarrInstances()).First();
        return new(ArrProgressConfiguration.Key(movie ? "radarr" : "sonarr", instance), movie, id, path, titlePath, 42, movie ? null : 1, movie ? null : 1);
    }

    private sealed class RecordingFolder : Folder
    {
        public IReadOnlyList<string>? Paths { get; private set; }
        public bool Recursive { get; private set; }
        public int Validations { get; private set; }

        protected override Task ValidateChildrenInternal(IProgress<double> progress, bool recursive,
            bool refreshChildMetadata, bool allowRemoveRoot, MetadataRefreshOptions refreshOptions,
            IDirectoryService directoryService, CancellationToken cancellationToken)
        {
            Validations++;
            Paths = refreshOptions.RefreshPaths?.ToArray();
            Recursive = recursive;
            return Task.CompletedTask;
        }
    }
}
