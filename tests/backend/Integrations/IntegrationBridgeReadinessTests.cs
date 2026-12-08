using Jellyfin.Plugin.JellyfinEnhanced.Services.Acquire;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Providers;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.IO;
using MediaBrowser.Model.Tasks;
using Moq;
using static JE.Tests.IntegrationArrBridgeTests;

namespace JE.Tests;

[Collection("Plugin singleton")]
public sealed class IntegrationBridgeReadinessTests
{
    private const string File = "/movies/Dune/Dune.mkv";
    private const string Key = "movie:tmdb:42";

    [Fact]
    public void TheGateHoldsByPathThenItemAndPublishesOnlyTheCurrentImportOnce()
    {
        var now = DateTimeOffset.UtcNow;
        var gate = new BridgeImportReadiness(() => now);
        var releases = new List<ImportReadyRelease>();
        gate.Released += _ => throw new InvalidOperationException("Broken listener");
        gate.Released += releases.Add;
        var item = Guid.NewGuid();

        gate.Begin(File, "radarr:1", Key);
        var revision = gate.Revision;
        Assert.True(gate.Pending(item, File));
        Assert.False(gate.Pending(item, null));
        gate.Attach(File, "radarr:1", item);
        Assert.True(gate.Pending(item, null));
        Assert.True(gate.Revision > revision);
        gate.Begin(File, "radarr:2", Key);
        Assert.False(gate.Release(File, "radarr:1", null));
        Assert.True(gate.Pending(item, File));
        gate.Attach(File, "radarr:2", item);
        Assert.True(gate.Release(File, "radarr:2", null));
        Assert.False(gate.Release(File, "radarr:2", null));
        var release = Assert.Single(releases);
        Assert.Equal((Key, true, item), (release.Key, release.Verified, Assert.Single(release.ItemIds)));

        gate.Begin(File, "radarr:3", Key);
        now += gate.MaxHold;
        Assert.False(gate.Pending(item, File));
        gate.Drop(File, "radarr:3");
        Assert.Empty(gate.Active());
    }

    [Fact]
    public async Task TwoRapidReplacementsReprobeAndWaitForEachNewStampAndMediaStreams()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/movies", "movies");
        var item = fake.Index(File, "movie");
        var now = DateTimeOffset.UtcNow;
        var original = (20L, now.AddMinutes(-5).UtcDateTime);
        var first = (30L, now.UtcDateTime);
        var second = (40L, now.AddSeconds(6).UtcDateTime);
        fake.Files[File] = original;
        fake.ReadBack(File, now.AddMinutes(-5).UtcDateTime);
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        var generation = Generation(config);

        fake.Files[File] = first;
        Assert.True(bridge.Enqueue(Import(config, 1, File, true), generation));
        Assert.True(bridge.Enqueue(Import(config, 1, File, true), generation));
        await bridge.TickAsync(now, default);
        Assert.Equal(item.Id, Assert.Single(fake.Probes));
        fake.ReadBack(File, now.AddSeconds(1).UtcDateTime, original);
        await bridge.TickAsync(now.AddSeconds(2), default);
        Assert.True(readiness.Pending(item.Id, File));
        fake.ReadBack(File, now.AddSeconds(3).UtcDateTime, first, probed: false);
        await bridge.TickAsync(now.AddSeconds(4), default);
        Assert.True(readiness.Pending(item.Id, File));

        fake.Files[File] = second;
        Assert.True(bridge.Enqueue(Import(config, 2, File, true), generation));
        await bridge.TickAsync(now.AddSeconds(6), default);
        Assert.Equal(new[] { item.Id, item.Id }, fake.Probes);
        fake.ReadBack(File, now.AddSeconds(7).UtcDateTime, first);
        await bridge.TickAsync(now.AddSeconds(8), default);
        Assert.True(readiness.Pending(item.Id, File));
        fake.ReadBack(File, now.AddSeconds(9).UtcDateTime, second);
        await bridge.TickAsync(now.AddSeconds(10), default);
        Assert.False(readiness.Pending(item.Id, File));
        Assert.Empty(fake.Refreshes);
        Assert.Empty(fake.Hydrations);
    }

    [Fact]
    public async Task ANewItemWithSkeletalMetadataWaitsForItsReadBack()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/movies", "movies");
        fake.PathsByProvider[(true, 42)] = ["/movies/Dune/old.mkv"];
        var now = DateTimeOffset.UtcNow;
        fake.Files[File] = (100, now.UtcDateTime);
        fake.Discover = (_, _) =>
        {
            fake.Index(File, "movie");
            fake.ReadBack(File, now.UtcDateTime, complete: false);
        };
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        Assert.True(bridge.Enqueue(Import(config, 1, File, true), Generation(config)));
        await bridge.TickAsync(now, default);
        await bridge.TickAsync(now.AddSeconds(2), default);
        var item = fake.Items[File];
        Assert.Equal((item.Id, true), Assert.Single(fake.Hydrations));
        Assert.True(readiness.Pending(item.Id, File));
        fake.ReadBack(File, now.AddSeconds(3).UtcDateTime);
        await bridge.TickAsync(now.AddSeconds(4), default);
        Assert.False(readiness.Pending(item.Id, File));
    }

    [Fact]
    public async Task LibraryAccessSkipsEmptyIdsAndReadsFactsForAnEpisodeWithoutASeries()
    {
        var manager = new Mock<ILibraryManager>(MockBehavior.Strict);
        var orphan = new UnprobedEpisode { Id = Guid.NewGuid(), Path = "/tv/Orphan.mkv" };
        manager.Setup(m => m.GetItemById(orphan.Id)).Returns(orphan);
        var adapter = new JellyfinLibraryAccess(manager.Object, Mock.Of<IProviderManager>(), Mock.Of<IFileSystem>(),
            Mock.Of<ITaskManager>());

        await adapter.RefreshFolderAsync(Guid.Empty, ["/tv"], default);
        Assert.False(adapter.QueueFileRefresh(Guid.Empty));
        Assert.False(adapter.QueueHydration(Guid.Empty, created: false));
        Assert.Null(adapter.ReadFacts(Guid.Empty));
        adapter.RemoveMissingTwins([Guid.Empty]);

        var facts = Assert.IsType<JfItemFacts>(adapter.ReadFacts(orphan.Id));
        Assert.Equal(Guid.Empty, facts.SeriesId);
        Assert.Null(facts.Series);
        manager.Verify(m => m.GetItemById(orphan.Id), Times.Once);
        manager.VerifyNoOtherCalls();
    }

    [Theory]
    [InlineData("/tv/Show/S01E01.strm", true, true, true)]
    [InlineData("/tv/Show/S01E01.strm", true, false, false)] // another version's media
    [InlineData("/tv/Show/S01E01.mkv", false, true, false)]
    public void AStrmFilesMediaCountsAsReadThoughItsSourceNamesTheAddressInside(string path, bool shortcut, bool ownSource, bool read)
    {
        var item = new Episode { Id = Guid.NewGuid(), Path = path, IsShortcut = shortcut };
        var source = new MediaSourceInfo
        {
            Id = (ownSource ? item.Id : Guid.NewGuid()).ToString("N"),
            Path = "https://stream.example/episode.mkv",
            MediaStreams = [new MediaStream()],
        };

        Assert.Equal(read, JellyfinLibraryAccess.OwnMediaRead(item, [source]));
        source.MediaStreams = [];
        Assert.False(JellyfinLibraryAccess.OwnMediaRead(item, [source]));
    }

    [Fact]
    public void OnlyHydrationOfAnImportCreatedItemReplacesMetadata()
    {
        var movie = new Movie { Id = Guid.NewGuid(), Path = File };
        var manager = new Mock<ILibraryManager>();
        manager.Setup(m => m.GetItemById(movie.Id)).Returns(movie);
        var provider = new Mock<IProviderManager>();
        var adapter = new JellyfinLibraryAccess(manager.Object, provider.Object, Mock.Of<IFileSystem>(), Mock.Of<ITaskManager>());
        Assert.True(adapter.QueueFileRefresh(movie.Id));
        Assert.True(adapter.QueueHydration(movie.Id, created: false));
        Assert.True(adapter.QueueHydration(movie.Id, created: true));
        provider.Verify(p => p.QueueRefresh(movie.Id, It.Is<MetadataRefreshOptions>(options =>
            options.MetadataRefreshMode == MetadataRefreshMode.Default && options.EnableRemoteContentProbe && !options.ReplaceAllMetadata),
            RefreshPriority.High), Times.Exactly(2));
        provider.Verify(p => p.QueueRefresh(movie.Id, It.Is<MetadataRefreshOptions>(options =>
            options.MetadataRefreshMode == MetadataRefreshMode.FullRefresh && options.ReplaceAllMetadata && !options.ReplaceAllImages),
            RefreshPriority.High), Times.Once());
    }

    private sealed class UnprobedEpisode : Episode
    {
        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution) => [];
    }
}
