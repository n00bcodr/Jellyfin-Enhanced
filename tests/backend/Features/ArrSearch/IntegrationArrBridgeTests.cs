using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services.Acquire;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Providers;
using MediaBrowser.Model.IO;
using MediaBrowser.Model.Tasks;
using Moq;

namespace JE.Tests.Features.ArrSearch;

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

    [Theory]
    [InlineData("/mnt/media/./tv|/data/tv")]
    [InlineData("/mnt/media/tv|/data/./tv")]
    public void ArrPathMappingsRejectCurrentDirectorySegments(string mapping)
        => Assert.Empty(ArrPathMapping.Parse(mapping));

    [Fact]
    public async Task MovieRootValidationCanDiscoverAnImportAfterThirtyFiveSeconds()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        var root = fake.AddLibrary("/movies", "movies");
        const string file = "/movies/Dune/new.mkv";
        var now = DateTimeOffset.UtcNow;
        fake.Files[file] = (100, now.UtcDateTime);
        fake.PathsByProvider[(true, 42)] = ["/movies/Dune/old.mkv"];
        var clock = new ValidationClock(now);
        fake.BeforeDiscover = ct =>
        {
            clock.Advance(TimeSpan.FromSeconds(35));
            ct.ThrowIfCancellationRequested();
            return Task.CompletedTask;
        };
        fake.Discover = (_, _) =>
        {
            fake.Index(file, "movie");
            fake.ReadBack(file, now.UtcDateTime);
        };
        using var bridge = Create(fixture, fake, out var config, out var readiness, clock);
        Assert.True(bridge.Enqueue(Import(config, 1, file, movie: true), Generation(config)));

        await bridge.TickAsync(now, default);
        await bridge.TickAsync(clock.GetUtcNow(), default);
        Assert.Equal(root.Id, Assert.Single(fake.Refreshes).Folder);
        Assert.NotNull(fake.FindByPath(file));
        Assert.Empty(readiness.Active());
    }

    [Fact]
    public async Task NoProgressValidationBackoffStartsAtCompletionAndGrows()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/movies", "movies");
        const string file = "/movies/Dune/new.mkv";
        var now = DateTimeOffset.UtcNow;
        fake.Files[file] = (100, now.UtcDateTime);
        fake.PathsByProvider[(true, 42)] = ["/movies/Dune/old.mkv"];
        var clock = new ValidationClock(now);
        fake.BeforeDiscover = _ =>
        {
            clock.Advance(TimeSpan.FromSeconds(20));
            return Task.CompletedTask;
        };
        using var bridge = Create(fixture, fake, out var config, out _, clock);
        Assert.True(bridge.Enqueue(Import(config, 1, file, movie: true), Generation(config)));

        await bridge.TickAsync(now, default);
        fake.BeforeDiscover = null;
        const string another = "/movies/Dune/newer.mkv";
        fake.Files[another] = fake.Files[file];
        Assert.True(bridge.Enqueue(Import(config, 2, another, movie: true), Generation(config)));
        await bridge.TickAsync(now.AddSeconds(20), default);
        await bridge.TickAsync(now.AddSeconds(34), default);
        Assert.Single(fake.Refreshes);
        await bridge.TickAsync(now.AddSeconds(35), default);
        await bridge.TickAsync(now.AddSeconds(64), default);
        Assert.Equal(2, fake.Refreshes.Count);
        await bridge.TickAsync(now.AddSeconds(65), default);
        await bridge.TickAsync(now.AddSeconds(124), default);
        Assert.Equal(3, fake.Refreshes.Count);
        await bridge.TickAsync(now.AddSeconds(125), default);
        Assert.Equal(4, fake.Refreshes.Count);
    }

    [Fact]
    public async Task WindowsImportWithDifferentSubfolderCaseReleasesAfterOneValidation()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        const string rootPath = "D:/Movies";
        const string arrPath = "D:/Movies/The thing (1982)/new.mkv";
        const string diskPath = "D:/Movies/The Thing (1982)/new.mkv";
        var root = fake.AddLibrary(rootPath, "movies");
        var now = DateTimeOffset.UtcNow;
        fake.Files[arrPath] = (100, now.UtcDateTime);
        fake.PathsByProvider[(true, 42)] = ["D:/Movies/The Thing (1982)/old.mkv"];
        var jellyfinRoot = new Folder { Id = root.Id, Path = rootPath };
        Movie? movie = null;
        var manager = new Mock<ILibraryManager>();
        manager.Setup(m => m.FindByPath(It.IsAny<string>(), It.IsAny<bool?>())).Returns((string path, bool? _) =>
            path == rootPath ? jellyfinRoot : path == diskPath ? movie : null);
        manager.Setup(m => m.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query)
            => query.ParentId == root.Id && movie != null ? [movie] : []);
        var adapter = new JellyfinLibraryAccess(manager.Object, Mock.Of<IProviderManager>(), Mock.Of<IFileSystem>(), Mock.Of<ITaskManager>(), '/');
        fake.Lookup = adapter.FindByPath;
        fake.InvalidateLookup = adapter.InvalidatePathLookup;
        fake.Discover = (_, _) =>
        {
            var indexed = fake.Index(diskPath, "movie");
            movie = new Movie { Id = indexed.Id, ParentId = root.Id, Path = diskPath };
            fake.ReadBack(diskPath, now.UtcDateTime, stamp: fake.Files[arrPath]);
        };
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        var released = new List<ImportReadyRelease>();
        readiness.Released += released.Add;
        Assert.True(bridge.Enqueue(Import(config, 1, arrPath, movie: true), Generation(config)));

        await bridge.TickAsync(now, default);
        await bridge.TickAsync(now.AddSeconds(2), default);
        await bridge.TickAsync(now.AddSeconds(40), default);
        Assert.Single(fake.Refreshes);
        Assert.Empty(readiness.Active());
        Assert.True(Assert.Single(released).Verified);
        manager.Verify(m => m.GetItemList(It.Is<InternalItemsQuery>(q => q.ParentId != root.Id || q.Recursive)), Times.Never());
    }

    // Another file beside the one that is named like its folder: Jellyfin 12 groups the two behind that one, and leaves the
    // other out of every query that does not ask for such versions.
    [Theory]
    [InlineData("/movies")]
    [InlineData("D:/Movies")]
    public async Task ASecondVersionOfAFilmIsTakenInAsSoonAsJellyfinHasIt(string rootPath)
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        var folder = rootPath + "/Dune (2021)";
        var file = folder + "/Dune (2021) - 2160p.mkv";
        var root = fake.AddLibrary(rootPath, "movies");
        var now = DateTimeOffset.UtcNow;
        fake.Files[file] = (100, now.UtcDateTime);
        fake.PathsByProvider[(true, 42)] = [folder + "/Dune (2021).mkv"];
        var jellyfinRoot = new Folder { Id = root.Id, Path = rootPath };
        var first = new Movie { Id = Guid.NewGuid(), ParentId = root.Id, Path = folder + "/Dune (2021).mkv" };
        Movie? version = null;
        var manager = new Mock<ILibraryManager>();
        manager.Setup(m => m.FindByPath(It.IsAny<string>(), It.IsAny<bool?>())).Returns((string path, bool? _) =>
            path == rootPath ? jellyfinRoot : path == first.Path ? first : null);
        manager.Setup(m => m.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) => new[] { first, version }.OfType<BaseItem>()
            .Where(item => (item == first || query.IncludeOwnedItems) && (query.Path == null ? query.ParentId == root.Id : query.Path == item.Path)).ToArray());
        using var adapter = new JellyfinLibraryAccess(manager.Object, Mock.Of<IProviderManager>(), Mock.Of<IFileSystem>(), Mock.Of<ITaskManager>(), '/');
        fake.Lookup = adapter.FindByPath;
        fake.InvalidateLookup = adapter.InvalidatePathLookup;
        fake.Discover = (_, _) =>
        {
            var indexed = fake.Index(file, "movie");
            version = new Movie { Id = indexed.Id, ParentId = root.Id, OwnerId = first.Id, PrimaryVersionId = first.Id, Path = file };
            fake.ReadBack(file, now.UtcDateTime);
        };
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        var released = new List<ImportReadyRelease>();
        readiness.Released += released.Add;
        Assert.True(bridge.Enqueue(Import(config, 1, file, movie: true), Generation(config)));

        await bridge.TickAsync(now, default);
        await bridge.TickAsync(now.AddSeconds(2), default);
        await bridge.TickAsync(now.AddSeconds(40), default);
        Assert.Single(fake.Refreshes);
        Assert.Empty(readiness.Active());
        Assert.Equal((true, version!.Id), (Assert.Single(released).Verified, Assert.Single(released[0].ItemIds)));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task InitiallyInvisibleImportsAreRetriedWithoutHoldingTheTitle(bool appears)
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        var series = fake.Index("/tv/Show", "series");
        fake.AddLibrary("/tv", "tvshows");
        const string file = "/tv/Show/S01E01.mkv";
        var now = DateTimeOffset.UtcNow;
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        config.ArrBridgeStableSeconds = new PluginConfiguration().ArrBridgeStableSeconds;
        var releases = new List<ImportReadyRelease>();
        readiness.Released += releases.Add;
        fake.Discover = (_, _) =>
        {
            fake.Index(file, "episode");
            fake.ReadBack(file, now.UtcDateTime, series: series.Id, season: Guid.NewGuid());
        };
        Assert.True(bridge.Enqueue(Import(config, 1, file), Generation(config)));

        await bridge.TickAsync(now, default);
        Assert.Empty(readiness.Active());
        if (!appears) await bridge.TickAsync(now.AddMinutes(2), default);
        var visibleAt = now.AddSeconds(appears ? 4 : 121);
        fake.Files[file] = (100, visibleAt.UtcDateTime);
        await bridge.TickAsync(visibleAt, default);
        await bridge.TickAsync(visibleAt.AddSeconds(4), default);
        await bridge.TickAsync(visibleAt.AddSeconds(6), default);

        if (appears)
        {
            Assert.Equal(file, Assert.Single(Assert.Single(fake.Refreshes).Paths));
            Assert.True(Assert.Single(releases).Verified);
        }
        else
        {
            Assert.Empty(fake.Refreshes);
            Assert.Empty(releases);
        }
        Assert.Empty(readiness.Active());
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task WindowsLookupDoesNotListTheMovieLibraryEveryTick(bool indexesAfterValidation)
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        const string rootPath = "D:/Movies";
        const string arrPath = "D:/Movies/The thing (1982)/new.mkv";
        const string diskPath = "D:/Movies/The Thing (1982)/new.mkv";
        var root = fake.AddLibrary(rootPath, "movies");
        var now = DateTimeOffset.UtcNow;
        fake.Files[arrPath] = (100, now.UtcDateTime);
        fake.PathsByProvider[(true, 42)] = ["D:/Movies/The Thing (1982)/old.mkv"];
        var jellyfinRoot = new Folder { Id = root.Id, Path = rootPath };
        var children = Enumerable.Range(1, 1000).Select(id => (BaseItem)new Movie
        {
            Id = Guid.NewGuid(), ParentId = root.Id, Path = $"{rootPath}/Film {id}/a.mkv",
        }).ToList();
        var manager = new Mock<ILibraryManager>();
        manager.Setup(m => m.FindByPath(It.IsAny<string>(), It.IsAny<bool?>())).Returns((string path, bool? _) =>
            path == rootPath ? jellyfinRoot : children.FirstOrDefault(item => item.Path == path));
        var listings = 0;
        manager.Setup(m => m.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) =>
        {
            if (query.ParentId != root.Id) return [];
            listings++;
            return children.ToArray();
        });
        var adapter = new JellyfinLibraryAccess(manager.Object, Mock.Of<IProviderManager>(), Mock.Of<IFileSystem>(), Mock.Of<ITaskManager>(), '/');
        fake.Lookup = adapter.FindByPath;
        fake.InvalidateLookup = adapter.InvalidatePathLookup;
        if (indexesAfterValidation)
        {
            fake.Discover = (_, _) =>
            {
                var indexed = fake.Index(diskPath, "movie");
                children.Add(new Movie { Id = indexed.Id, ParentId = root.Id, Path = diskPath });
            };
        }
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        Assert.True(bridge.Enqueue(Import(config, 1, arrPath, movie: true), Generation(config)));

        for (var second = 0; second <= 60; second += 2)
            await bridge.TickAsync(now.AddSeconds(second), default);

        Assert.InRange(listings, 0, 1 + fake.Refreshes.Count);
        if (indexesAfterValidation)
        {
            Assert.Single(fake.Refreshes);
            fake.ReadBack(diskPath, now.AddSeconds(62).UtcDateTime, stamp: fake.Files[arrPath]);
            await bridge.TickAsync(now.AddSeconds(62), default);
            Assert.Empty(readiness.Active());
        }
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

    [Fact]
    public async Task R4_4_AMovieUpgradeInAMixedLibraryIsLeftToTheScanWithoutAHold()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/mixed", null!);
        const string folder = "/mixed/Movie (2020)";
        const string file = folder + "/Movie (2020) Bluray-1080p.mkv";
        fake.PathsByProvider[(true, 603)] = [folder + "/Movie (2020) WEBDL-720p.mkv"];
        var now = DateTimeOffset.UtcNow;
        fake.Files[file] = (100, now.UtcDateTime);
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        Assert.True(bridge.Enqueue(Import(config, 1, file, movie: true, titlePath: folder) with { ProviderId = 603 }, Generation(config)));

        await bridge.TickAsync(now, default);
        Assert.Empty(readiness.Active());
        await bridge.TickAsync(now.AddSeconds(4), default);
        await bridge.TickAsync(now.AddSeconds(60), default);
        Assert.Empty(fake.Refreshes);
        Assert.Empty(readiness.Active());
        Assert.Contains(LogLines(fixture), line => line.Contains(file, StringComparison.Ordinal) && line.Contains("Jellyfin's scan", StringComparison.Ordinal));
    }

    [Fact]
    public async Task R4_4_AHoldEndsOnTheFirstTickThatCanNoLongerRefreshItsFolder()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/tv", "tvshows");
        fake.Index("/tv/Show", "series");
        const string file = "/tv/Show/S01E01.mkv";
        var now = DateTimeOffset.UtcNow;
        fake.Files[file] = (100, now.UtcDateTime);
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        config.ArrBridgeStableSeconds = 3;
        Assert.True(bridge.Enqueue(Import(config, 1, file), Generation(config)));

        await bridge.TickAsync(now, default);
        Assert.Single(readiness.Active());
        // The series folder's item is gone before the file was stable: only the TV root is left, which JE never refreshes.
        fake.Items.Remove("/tv/Show");
        await bridge.TickAsync(now.AddSeconds(4), default);
        Assert.Empty(readiness.Active());
        Assert.Empty(fake.Refreshes);
        Assert.Contains(LogLines(fixture), line => line.Contains(file, StringComparison.Ordinal) && line.Contains("Jellyfin's scan", StringComparison.Ordinal));
    }

    [Fact]
    public async Task R4_9_AFailedTwinCleanupIsLoggedAndOtherSeriesContinue()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/tv", "tvshows");
        var first = fake.Index("/tv/A", "series");
        var second = fake.Index("/tv/B", "series");
        const string firstFile = "/tv/A/S01E01.mkv";
        const string secondFile = "/tv/B/S01E01.mkv";
        var now = DateTimeOffset.UtcNow;
        fake.Files[firstFile] = fake.Files[secondFile] = (100, now.UtcDateTime);
        fake.Discover = (folder, paths) =>
        {
            foreach (var path in paths)
            {
                fake.Index(path, "episode");
                fake.ReadBack(path, now.UtcDateTime, series: folder, season: Guid.NewGuid());
            }
        };
        // SQLite reports "database is locked" while Jellyfin's refresh queue is busy.
        fake.OnRemoveTwins = items =>
        {
            if (items.Contains(fake.Items[firstFile].Id)) throw new InvalidOperationException("database is locked");
        };
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        Assert.True(bridge.Enqueue(Import(config, 1, firstFile), Generation(config)));
        Assert.True(bridge.Enqueue(Import(config, 2, secondFile), Generation(config)));

        await bridge.TickAsync(now, default);
        await bridge.TickAsync(now.AddSeconds(2), default);
        await bridge.TickAsync(now.AddSeconds(4), default);

        Assert.Equal(new[] { first.Id, second.Id }, fake.Refreshes.Select(call => call.Folder));
        Assert.Contains(fake.TwinBatches, batch => batch.SequenceEqual(new[] { fake.Items[secondFile].Id }));
        Assert.Contains(fake.TwinBatches, batch => batch.SequenceEqual(new[] { fake.Items[firstFile].Id }));
        Assert.Empty(readiness.Active());
        Assert.Contains(LogLines(fixture), line => line.Contains("missing episodes", StringComparison.Ordinal)
            && line.Contains(nameof(InvalidOperationException), StringComparison.Ordinal));
    }

    [Fact]
    public async Task R5_1_FolderValidationAlsoRefreshesTheFoldersOtherNewEpisodeFiles()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/tv", "tvshows");
        var series = fake.Index("/tv/Show", "series");
        const string folder = "/tv/Show/Season 01";
        var season = fake.Index(folder, "season");
        const string indexed = folder + "/Show - S01E00.mkv";
        const string first = folder + "/Show - S01E01.mkv";
        const string second = folder + "/Show - S01E02.mkv";
        fake.Index(indexed, "episode");
        var now = DateTimeOffset.UtcNow;
        // A season pack landing across two history reads: E02 is on disk, its import record is not read yet.
        foreach (var path in new[] { indexed, first, second, folder + "/Show - S01E02.nfo", folder + "/Extras/Show - Extra.mkv" })
            fake.Files[path] = (100, now.UtcDateTime);
        using var bridge = Create(fixture, fake, out var config, out _);
        config.ArrBridgeStableSeconds = 3;
        Assert.True(bridge.Enqueue(Import(config, 1, first), Generation(config)));

        await bridge.TickAsync(now, default);
        await bridge.TickAsync(now.AddSeconds(4), default);

        var validation = Assert.Single(fake.Refreshes);
        Assert.Equal(season.Id, validation.Folder);
        // Jellyfin creates every new child it finds, but reads metadata only for the refresh paths.
        Assert.Equal(new[] { first, second }, validation.Paths);
        Assert.NotEqual(series.Id, validation.Folder);
    }

    [Fact]
    public async Task R5_1_NewSiblingsAreCappedAtTwoHundred()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/tv", "tvshows");
        fake.Index("/tv/Show", "series");
        const string folder = "/tv/Show/Season 01";
        fake.Index(folder, "season");
        var now = DateTimeOffset.UtcNow;
        const string first = folder + "/Show - S01E001.mkv";
        for (var number = 1; number <= 300; number++)
            fake.Files[FormattableString.Invariant($"{folder}/Show - S01E{number:D3}.mkv")] = (100, now.UtcDateTime);
        using var bridge = Create(fixture, fake, out var config, out _);
        Assert.True(bridge.Enqueue(Import(config, 1, first), Generation(config)));

        await bridge.TickAsync(now, default);

        var paths = Assert.Single(fake.Refreshes).Paths;
        Assert.Equal(first, paths[0]);
        Assert.Equal(200, paths.Length);
        Assert.Equal(paths.Length, paths.Distinct(StringComparer.Ordinal).Count());
    }

    [Fact]
    public void R5_1_TheFolderListingHasOnlyVideoFilesDirectlyInside()
    {
        var root = Directory.CreateTempSubdirectory("je-r5-1-").FullName;
        try
        {
            foreach (var name in new[] { "Show - S01E01.mkv", "Show - S01E02.MP4", "Show - S01E02.nfo", "Show - S01E02.en.srt", ".Show - S01E03.mkv" })
                File.WriteAllText(Path.Combine(root, name), string.Empty);
            Directory.CreateDirectory(Path.Combine(root, "Extras.mkv"));
            File.WriteAllText(Path.Combine(root, "Extras.mkv", "Show - Extra.mkv"), string.Empty);
            var adapter = new JellyfinLibraryAccess(Mock.Of<ILibraryManager>(), Mock.Of<IProviderManager>(), Mock.Of<IFileSystem>(), Mock.Of<ITaskManager>(), '/');

            var folder = root.Replace('\\', '/');
            Assert.Equal(new[] { folder + "/Show - S01E01.mkv", folder + "/Show - S01E02.MP4" },
                adapter.MediaFiles(folder).Order(StringComparer.Ordinal));
            Assert.Empty(adapter.MediaFiles(folder + "/Missing"));
        }
        finally
        {
            Directory.Delete(root, true);
        }
    }

    internal static string[] LogLines(CoreFixture fixture)
        => Directory.GetFiles(fixture.Root, "JellyfinEnhanced_*.log").SelectMany(File.ReadAllLines).ToArray();

    [Fact]
    public void R4_2_PlayableEpisodeCheckReadsOneSeasonOfThePhysicalSeries()
    {
        var series = Guid.NewGuid();
        var episodes = new List<BaseItem>
        {
            new Episode { Id = Guid.NewGuid(), SeriesId = series, ParentIndexNumber = 1, IndexNumber = 1, Path = "/tv/S01E01.mkv" },
            new Episode { Id = Guid.NewGuid(), SeriesId = series, ParentIndexNumber = 1, IndexNumber = 2, IndexNumberEnd = 3, Path = "/tv/S01E02-E03.mkv" },
            new Episode { Id = Guid.NewGuid(), SeriesId = series, ParentIndexNumber = 1, IndexNumber = 4, IsVirtualItem = true },
            new Episode { Id = Guid.NewGuid(), SeriesId = series, ParentIndexNumber = 1, IndexNumber = 5 },
        };
        var queries = new List<InternalItemsQuery>();
        var manager = new Mock<ILibraryManager>();
        manager.Setup(m => m.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) =>
        {
            queries.Add(query);
            return episodes.Where(item => item.ParentIndexNumber == query.ParentIndexNumber).ToList();
        });
        var adapter = new JellyfinLibraryAccess(manager.Object, Mock.Of<IProviderManager>(), Mock.Of<IFileSystem>(), Mock.Of<ITaskManager>(), '/');

        Assert.True(adapter.HasPlayableEpisodes(series, 1, 1, 3));
        Assert.True(adapter.HasPlayableEpisodes(series, 1, 3, 3));
        Assert.False(adapter.HasPlayableEpisodes(series, 1, 3, 4));
        Assert.False(adapter.HasPlayableEpisodes(series, 1, 5, 5));
        Assert.False(adapter.HasPlayableEpisodes(series, 2, 1, 1));
        Assert.False(adapter.HasPlayableEpisodes(Guid.Empty, 1, 1, 1));
        // An information file can name the end 0.
        ((Episode)episodes[0]).IndexNumberEnd = 0;
        Assert.True(adapter.HasPlayableEpisodes(series, 1, 1, 3));
        Assert.Equal(6, queries.Count);
        Assert.All(queries, query =>
        {
            Assert.Equal(series, Assert.Single(query.AncestorIds));
            Assert.NotNull(query.ParentIndexNumber);
            Assert.False(query.IsVirtualItem);
        });
    }

    internal static JellyfinBridge Create(CoreFixture fixture, FakeLibraryAccess library,
        out PluginConfiguration config, out BridgeImportReadiness readiness, TimeProvider? clock = null)
    {
        var current = new PluginConfiguration { ArrSearchEnabled = true, ArrBridgeStableSeconds = 0 };
        current.SonarrInstances = JsonSerializer.Serialize(new[] { Instance("sonarr") });
        current.RadarrInstances = JsonSerializer.Serialize(new[] { Instance("radarr") });
        var bridge = new JellyfinBridge(library, readiness = new(), fixture.Logger, clock);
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

    private sealed class ValidationClock(DateTimeOffset now) : TimeProvider
    {
        private DateTimeOffset _now = now;
        private (DateTimeOffset Due, TimerCallback Callback, object? State)? _alarm;

        public override DateTimeOffset GetUtcNow() => _now;
        public override long TimestampFrequency => TimeSpan.TicksPerSecond;
        public override long GetTimestamp() => _now.UtcTicks;

        public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
        {
            Assert.Equal(Timeout.InfiniteTimeSpan, period);
            Assert.Null(_alarm);
            _alarm = (_now + dueTime, callback, state);
            var timer = new Mock<ITimer>();
            timer.Setup(t => t.Dispose()).Callback(() => _alarm = null);
            return timer.Object;
        }

        public void Advance(TimeSpan elapsed)
        {
            _now += elapsed;
            if (_alarm is not { } alarm || alarm.Due > _now) return;
            _alarm = null;
            alarm.Callback(alarm.State);
        }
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
