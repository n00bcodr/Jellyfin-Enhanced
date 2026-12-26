using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services.Acquire;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Providers;
using MediaBrowser.Model.Configuration;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.IO;
using MediaBrowser.Model.Tasks;
using Moq;
using static JE.Tests.Features.ArrSearch.IntegrationArrBridgeTests;

namespace JE.Tests.Features.ArrSearch;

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
        Assert.Equal((item.Id, false), Assert.Single(fake.Hydrations));
        Assert.True(readiness.Pending(item.Id, File));
        fake.ReadBack(File, now.AddSeconds(3).UtcDateTime);
        await bridge.TickAsync(now.AddSeconds(4), default);
        Assert.False(readiness.Pending(item.Id, File));
    }

    // Jellyfin may write an NFO file itself while it reads the folder: only one that was there before has something to lose.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ANewItemIsReadAgainWithWhetherItHadAnNfoFile(bool hadNfoTitle)
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/movies", "movies");
        fake.PathsByProvider[(true, 42)] = ["/movies/Dune/old.mkv"];
        var now = DateTimeOffset.UtcNow;
        fake.Files[File] = (100, now.UtcDateTime);
        if (hadNfoTitle) fake.Nfos.Add(File);
        fake.Discover = (_, _) =>
        {
            fake.Index(File, "movie");
            fake.Nfos.Add(File);
            fake.ReadBack(File, now.UtcDateTime, complete: false);
        };
        using var bridge = Create(fixture, fake, out var config, out _);
        Assert.True(bridge.Enqueue(Import(config, 1, File, true), Generation(config)));
        await bridge.TickAsync(now, default);
        await bridge.TickAsync(now.AddSeconds(2), default);
        Assert.Equal((fake.Items[File].Id, hadNfoTitle), Assert.Single(fake.Hydrations));
    }

    // The first read only creates the season, and takes a while over its pictures: an NFO file that somebody's own script writes
    // meanwhile was there before Jellyfin read the video.
    [Fact]
    public async Task AnNfoFileThatComesWhileJellyfinCreatesTheSeasonCounts()
    {
        const string season = "/tv/Show/Season 2", episode = season + "/Show - S02E01.mkv";
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/tv", "tvshows");
        var series = fake.Index("/tv/Show", "series");
        var now = DateTimeOffset.UtcNow;
        fake.Files[episode] = (100, now.UtcDateTime);
        fake.Discover = (folder, _) =>
        {
            if (folder == series.Id)
            {
                fake.Index(season, "season");
                fake.Nfos.Add(episode);
                return;
            }

            fake.Index(episode, "episode");
            fake.ReadBack(episode, now.UtcDateTime, complete: false, series: series.Id, season: folder);
        };
        using var bridge = Create(fixture, fake, out var config, out _);
        Assert.True(bridge.Enqueue(Import(config, 1, episode, false), Generation(config)));
        await bridge.TickAsync(now, default);
        await bridge.TickAsync(now.AddSeconds(2), default);
        Assert.Empty(fake.Hydrations);
        await bridge.TickAsync(now.AddSeconds(4), default);
        Assert.Equal((fake.Items[episode].Id, true), Assert.Single(fake.Hydrations));
    }

    // A provider failed, and a comment and a picture from inside the video fill the gaps: nothing is missing, but its title is
    // still the file's name. Jellyfin gives an item a date only once a read of it ended well.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task AnItemJellyfinNeverReadToTheEndIsReadAgainThoughNothingIsMissing(bool providerIsBack)
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/movies", "movies");
        fake.PathsByProvider[(true, 42)] = ["/movies/Dune/old.mkv"];
        var now = DateTimeOffset.UtcNow;
        fake.Files[File] = (100, now.UtcDateTime);
        fake.Discover = (_, _) =>
        {
            var item = fake.Index(File, "movie");
            fake.Facts[item.Id] = new JfItemFacts
            {
                Id = item.Id, Kind = "movie", Path = File, Name = "Dune.2021.1080p", Stamp = fake.Files[File], Probed = true,
                HasOverview = true, HasPrimary = true, HasBackdrop = true,
            };
        };
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        Assert.True(bridge.Enqueue(Import(config, 1, File, true), Generation(config)));
        await bridge.TickAsync(now, default);
        await bridge.TickAsync(now.AddSeconds(2), default);
        var id = fake.Items[File].Id;
        Assert.Single(fake.Hydrations);
        await bridge.TickAsync(now.AddSeconds(4), default);
        Assert.True(readiness.Pending(id, File));
        if (providerIsBack) fake.ReadBack(File, now.AddSeconds(5).UtcDateTime);
        await bridge.TickAsync(now.AddSeconds(providerIsBack ? 6 : 33), default);
        Assert.False(readiness.Pending(id, File));
        Assert.Single(fake.Hydrations);
    }

    // The provider stays away for longer than an import is held back: the film is shown under the name of its file, with a
    // comment and a picture from inside the video, and that used to stay so until the next library scan.
    [Theory]
    [InlineData("never", 1, 5, 30)]
    [InlineData("after 3 minutes", 1, 5)]
    [InlineData("before the first try")]
    [InlineData("somebody gave it a title after 2 minutes", 1)]
    [InlineData("deleted after 2 minutes", 1)]
    [InlineData("replaced after 2 minutes", 1)]
    [InlineData("switched off after 2 minutes", 1)]
    [InlineData("a library scan from 4 to 40 minutes, with the provider still away", 1, 40)]
    [InlineData("a library scan from 4 to 40 minutes that reads it", 1)]
    [InlineData("other reads wait from 0 to 7 minutes", 7, 30)]
    public async Task AnItemShownWithoutItsProvidersIsReadAgainLater(string providerIsBack, params int[] readAfterMinutes)
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/movies", "movies");
        fake.PathsByProvider[(true, 42)] = ["/movies/Dune/old.mkv"];
        var now = DateTimeOffset.UtcNow;
        fake.Files[File] = (100, now.UtcDateTime);
        var shownAs = new JfItemFacts
        {
            Kind = "movie", Path = File, Name = "Dune.2021.1080p", Texts = 1, Stamp = fake.Files[File], Probed = true,
            HasOverview = true, HasPrimary = true, HasBackdrop = true,
        };
        fake.Discover = (_, _) => fake.Facts[fake.Index(File, "movie").Id] = shownAs;
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        Assert.True(bridge.Enqueue(Import(config, 1, File, true), Generation(config)));
        await bridge.TickAsync(now, default);
        await bridge.TickAsync(now.AddSeconds(2), default);
        var shown = now.AddSeconds(33);
        await bridge.TickAsync(shown, default);
        var id = fake.Items[File].Id;
        Assert.False(readiness.Pending(id, File));
        Assert.Single(fake.Hydrations);

        var reads = new List<int>();
        for (var minute = 0; minute <= 24 * 60; minute++)
        {
            var at = shown.AddMinutes(minute);
            switch (providerIsBack, minute)
            {
                case ("before the first try", 0):
                case ("a library scan from 4 to 40 minutes that reads it", 40):
                    fake.ReadBack(File, at.UtcDateTime);
                    break;
                case ("somebody gave it a title after 2 minutes", 2):
                    fake.Facts[id] = new() { Kind = "movie", Path = File, Name = "Dune", Texts = 2, Stamp = shownAs.Stamp, Probed = true, HasOverview = true, HasPrimary = true };
                    break;
                case ("deleted after 2 minutes", 2):
                    fake.Facts.Remove(id);
                    break;
                case ("replaced after 2 minutes", 2):
                    fake.Files[File] = (200, at.UtcDateTime);
                    break;
                case ("switched off after 2 minutes", 2):
                    config.ArrArrivalEnabled = false;
                    break;
            }

            if (providerIsBack.StartsWith("a library scan", StringComparison.Ordinal)) fake.LibraryScanRunning = minute is >= 4 and < 40;
            fake.ReadsWaiting = providerIsBack.StartsWith("other reads", StringComparison.Ordinal) && minute < 7;
            var before = fake.Hydrations.Count;
            await bridge.TickAsync(at, default);
            // It stays shown whatever comes of it, and a read that is asked for is done by the next minute if a provider answers.
            Assert.False(readiness.Pending(id, File));
            if (fake.Hydrations.Count == before) continue;
            reads.Add(minute);
            if (providerIsBack == "after 3 minutes" && minute >= 3) fake.ReadBack(File, at.UtcDateTime);
        }

        Assert.Equal(readAfterMinutes, reads);
        Assert.Equal(reads.Count, fake.LateReads);
        Assert.All(fake.Hydrations, read => Assert.Equal(id, read.Item));
    }

    // A season arrives in one go while the provider is away: the read of the first episode's folder brings in the second one, and
    // only then is its import known. Most episodes have no comment inside the video, so they are held back until the wait for
    // metadata is over; the later reads do not wait for that, and one that ends well ends the wait. A title given by hand ends
    // the reads and not the wait, and neither that nor the last of them begins them anew.
    [Theory]
    [InlineData(true, 10, null, null, 0, 1, 5, 30)]
    [InlineData(false, 10, null, null, 10, 1, 5, 30)]
    [InlineData(false, 60, null, null, 60, 1, 5, 30)]
    [InlineData(false, 10, 3, null, 6, 1, 5)]
    [InlineData(false, 10, null, 2, 10, 1)]
    public async Task AnEpisodeAnotherImportBroughtInIsReadAgainLaterToo(
        bool comment, int wait, int? providerIsBackAfter, int? titleTypedAfter, int shownAfter, params int[] readAfterMinutes)
    {
        const string season = "/tv/Show/Season 1", first = season + "/Show - S01E01 - Pilot WEBDL-1080p.mkv", second = season + "/Show - S01E02 - Second WEBDL-1080p.mkv";
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/tv", "tvshows");
        var series = fake.Index("/tv/Show", "series");
        var seasonId = fake.Index(season, "season").Id;
        var now = DateTimeOffset.UtcNow;
        fake.Files[first] = fake.Files[second] = (100, now.UtcDateTime);
        fake.Discover = (_, _) =>
        {
            foreach (var path in new[] { first, second })
            {
                fake.Index(path, "episode");
                fake.ReadBack(path, default, complete: comment, series: series.Id, season: seasonId);
                fake.Facts[fake.Items[path].Id] = NeverRead(fake.Facts[fake.Items[path].Id]);
            }
        };
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        config.ArrBridgeMetadataWaitMinutes = wait;
        Assert.True(bridge.Enqueue(Import(config, 1, first), Generation(config)));
        await bridge.TickAsync(now, default);
        Assert.True(bridge.Enqueue(Import(config, 2, second), Generation(config)));
        await bridge.TickAsync(now.AddSeconds(2), default);
        Guid one = fake.Items[first].Id, two = fake.Items[second].Id;
        // What the NFO file of the second one said before Jellyfin read it nobody has asked.
        Assert.Equal([(one, false), (two, null)], fake.Hydrations);
        Assert.Empty(fake.Probes);

        var (start, late, shown) = (now.AddSeconds(33), new List<(Guid Item, int Minute)>(), -1);
        for (var minute = 0; minute <= 120; minute++)
        {
            if (minute == titleTypedAfter)
            {
                foreach (var id in new[] { one, two }) fake.Facts[id] = NeverRead(fake.Facts[id], "By hand", texts: 1);
            }

            foreach (var at in new[] { start.AddMinutes(minute), start.AddMinutes(minute).AddSeconds(2) })
            {
                // Jellyfin has done what it was asked, and gets the next one only now.
                fake.ReadsWaiting = false;
                var before = fake.LateReads;
                await bridge.TickAsync(at, default);
                if (fake.LateReads == before) continue;
                Assert.Equal(before + 1, fake.LateReads);
                var item = fake.Hydrations[^1].Item;
                late.Add((item, minute));
                if (minute >= providerIsBackAfter) fake.ReadBack(item == one ? first : second, at.UtcDateTime, series: series.Id, season: seasonId);
            }

            if (shown < 0 && !readiness.Pending(one, first) && !readiness.Pending(two, second)) shown = minute;
        }

        Assert.Equal(readAfterMinutes, late.Where(read => read.Item == one).Select(read => read.Minute));
        Assert.Equal(readAfterMinutes, late.Where(read => read.Item == two).Select(read => read.Minute));
        Assert.Equal(shownAfter, shown);
    }

    // Three tries come first, and the late reads are counted from the end of the last one: none of them falls on a try.
    [Fact]
    public async Task AFilmWithoutADescriptionIsReadLaterOnlyAfterAllItsTries()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/movies", "movies");
        fake.PathsByProvider[(true, 42)] = ["/movies/Dune/old.mkv"];
        var now = DateTimeOffset.UtcNow;
        fake.Files[File] = (100, now.UtcDateTime);
        fake.Discover = (_, _) =>
        {
            var item = fake.Index(File, "movie");
            fake.ReadBack(File, default, complete: false);
            fake.Facts[item.Id] = NeverRead(fake.Facts[item.Id]);
        };
        using var bridge = Create(fixture, fake, out var config, out _);
        Assert.True(bridge.Enqueue(Import(config, 1, File, true), Generation(config)));
        var reads = new List<int>();
        for (var second = 0; second <= 3600; second += 10)
        {
            fake.ReadsWaiting = false;
            var before = fake.Hydrations.Count;
            await bridge.TickAsync(now.AddSeconds(second), default);
            if (fake.Hydrations.Count > before) reads.Add(second);
        }

        Assert.Equal([10, 40, 130, 160 + 60, 160 + 300, 160 + 1800], reads);
        Assert.Equal((6, 3), (fake.Hydrations.Count, fake.LateReads));
    }

    private static JfItemFacts NeverRead(JfItemFacts facts, string? name = null, int texts = 0) => new()
    {
        Id = facts.Id, Kind = facts.Kind, Path = facts.Path, Name = name ?? Path.GetFileNameWithoutExtension(facts.Path), Texts = texts, Stamp = facts.Stamp, Probed = facts.Probed,
        HasOverview = facts.HasOverview, HasPrimary = facts.HasPrimary, HasBackdrop = facts.HasBackdrop, SeriesId = facts.SeriesId, SeasonId = facts.SeasonId,
        Season = facts.Season, Episode = facts.Episode, Series = facts.Series,
    };

    // Reading an item again never stands in the way of an import, not even when it fails.
    [Fact]
    public async Task ALateReadThatFailsHoldsUpNoImport()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/movies", "movies");
        fake.PathsByProvider[(true, 42)] = ["/movies/Dune/old.mkv"];
        const string Next = "/movies/Dune/Dune - 4k.mkv";
        var now = DateTimeOffset.UtcNow;
        fake.Files[File] = (100, now.UtcDateTime);
        fake.Discover = (_, _) => fake.Facts[fake.Index(File, "movie").Id] = new()
        {
            Kind = "movie", Path = File, Name = "Dune.2021.1080p", Stamp = fake.Files[File], Probed = true, HasOverview = true, HasPrimary = true, HasBackdrop = true,
        };
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        Assert.True(bridge.Enqueue(Import(config, 1, File, true), Generation(config)));
        await bridge.TickAsync(now, default);
        await bridge.TickAsync(now.AddSeconds(2), default);
        var shown = now.AddSeconds(33);
        await bridge.TickAsync(shown, default);
        Assert.False(readiness.Pending(fake.Items[File].Id, File));

        fake.LateHydrationFails = true;
        fake.Files[Next] = (400, now.UtcDateTime);
        fake.Discover = (_, _) => { fake.Index(Next, "movie"); fake.ReadBack(Next, shown.AddMinutes(1).UtcDateTime); };
        Assert.True(bridge.Enqueue(Import(config, 2, Next, true), Generation(config)));
        await bridge.TickAsync(shown.AddMinutes(1), default);
        await bridge.TickAsync(shown.AddMinutes(1).AddSeconds(2), default);

        Assert.True(fake.Items.ContainsKey(Next));
        Assert.False(readiness.Pending(fake.Items[Next].Id, Next));
        Assert.Single(LogLines(fixture), line => line.Contains("Reading /movies/Dune/Dune.mkv again failed (InvalidOperationException).", StringComparison.Ordinal));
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
        Assert.False(adapter.QueueHydration(Guid.Empty, default));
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

    // An episode of today often has no still and no description anywhere yet, so it is read again. Where Jellyfin writes NFO
    // files itself, a read that replaces everything leaves them out, and the title and text they gave would be gone. An item
    // it never read to the end gets its first read again: that one asks the NFO file first, replaces the file's name, and does
    // not write that name into an NFO file when no provider answers.
    [Theory]
    [InlineData(true, false, true, true, true, "fills gaps")]
    [InlineData(true, false, true, true, false, "first read")]
    [InlineData(true, true, true, true, false, "first read")]
    [InlineData(true, true, true, true, true, "replaces")] // else the title inside the video would win over the right one
    [InlineData(true, false, false, true, true, "replaces")] // nothing to lose: what lies there now Jellyfin wrote itself
    [InlineData(true, false, false, true, false, "replaces")] // the same, with the file's name as the title
    [InlineData(true, false, false, false, true, "replaces")]
    [InlineData(true, false, false, false, false, "first read")]
    [InlineData(true, true, false, false, false, "first read")]
    [InlineData(false, false, true, true, true, "replaces")] // Jellyfin reads the NFO file first here
    [InlineData(false, true, true, true, false, "first read")]
    [InlineData(false, false, false, false, false, "first read")]
    public void AReadOfANewItemReplacesUnlessThatLosesWhatTheNfoSays(
        bool jellyfinSavesNfo, bool embeddedTitles, bool hadNfoTitle, bool nfoTitleNow, bool readToTheEnd, string read)
    {
        var folder = Directory.CreateTempSubdirectory("je-nfo-").FullName;
        try
        {
            if (nfoTitleNow) System.IO.File.WriteAllText(Path.Combine(folder, "Dune.nfo"), "<movie><title>Dune</title></movie>");
            var movie = new Movie { Id = Guid.NewGuid(), Path = Path.Combine(folder, "Dune.mkv"), DateLastRefreshed = readToTheEnd ? DateTime.UtcNow : default };
            var options = new LibraryOptions { EnableEmbeddedTitles = embeddedTitles };
            var manager = new Mock<ILibraryManager>();
            manager.Setup(m => m.GetItemById(movie.Id)).Returns(movie);
            manager.Setup(m => m.GetLibraryOptions(movie)).Returns(options);
            var provider = new Mock<IProviderManager>();
            provider.Setup(p => p.GetMetadataSavers(movie, options)).Returns(jellyfinSavesNfo ? [Mock.Of<IMetadataSaver>()] : []);
            using var adapter = new JellyfinLibraryAccess(manager.Object, provider.Object, Mock.Of<IFileSystem>(), Mock.Of<ITaskManager>());

            Assert.True(adapter.QueueHydration(movie.Id, new(null, hadNfoTitle)));
            // One nobody waits for is the same read, after everything else Jellyfin has to read.
            Assert.True(adapter.QueueHydration(movie.Id, new(null, hadNfoTitle), late: true));

            var mode = read == "first read" ? MetadataRefreshMode.Default : MetadataRefreshMode.FullRefresh;
            provider.Verify(p => p.QueueRefresh(movie.Id, It.Is<MetadataRefreshOptions>(asked =>
                asked.MetadataRefreshMode == mode && asked.ImageRefreshMode == mode && asked.EnableRemoteContentProbe
                && asked.ReplaceAllMetadata == (read == "replaces") && !asked.ReplaceAllImages),
                RefreshPriority.High), Times.Once());
            provider.Verify(p => p.QueueRefresh(movie.Id, It.Is<MetadataRefreshOptions>(asked =>
                asked.MetadataRefreshMode == mode && asked.ReplaceAllMetadata == (read == "replaces")), RefreshPriority.Low), Times.Once());

            provider.SetupSequence(p => p.GetRefreshQueue()).Returns([movie.Id]).Returns([]);
            Assert.True(adapter.ReadsWaiting);
            Assert.False(adapter.ReadsWaiting);
        }
        finally
        {
            Directory.Delete(folder, recursive: true);
        }
    }

    // An episode another read brought in: its NFO file may be a person's, or Jellyfin's own from a read without a provider. In a
    // TV library Jellyfin writes the name it makes of the file's, without the quality.
    [Theory]
    [InlineData("Show - S01E02 - Second WEBDL", false, true)]
    [InlineData("Show - S01E02 - Second WEBDL-1080p", false, true)]
    [InlineData("Second", false, false)]
    [InlineData(null, false, false)]
    [InlineData("a title inside the video", true, true)]
    [InlineData(null, true, false)]
    public void OnlyAnNfoFileOfSomebodyElseCountsForAnEpisodeAnotherReadBroughtIn(string? title, bool embeddedTitles, bool leftOut)
    {
        var folder = Directory.CreateTempSubdirectory("je-nfo-").FullName;
        try
        {
            var video = Path.Combine(folder, "Show - S01E02 - Second WEBDL-1080p.mkv");
            if (title != null) System.IO.File.WriteAllText(Path.ChangeExtension(video, ".nfo"), $"<episodedetails><plot>Released by GROUP</plot><title>{title}</title></episodedetails>");
            var episode = new Episode { Id = Guid.NewGuid(), Path = video };
            var options = new LibraryOptions { EnableEmbeddedTitles = embeddedTitles };
            var manager = new Mock<ILibraryManager>();
            manager.Setup(m => m.GetItemById(episode.Id)).Returns(episode);
            manager.Setup(m => m.GetLibraryOptions(episode)).Returns(options);
            var provider = new Mock<IProviderManager>();
            provider.Setup(p => p.GetMetadataSavers(episode, options)).Returns([Mock.Of<IMetadataSaver>()]);
            using var adapter = new JellyfinLibraryAccess(manager.Object, provider.Object, Mock.Of<IFileSystem>(), Mock.Of<ITaskManager>());

            Assert.True(adapter.QueueHydration(episode.Id, null));

            provider.Verify(p => p.QueueRefresh(episode.Id, It.Is<MetadataRefreshOptions>(asked => asked.ReplaceAllMetadata == leftOut
                && asked.MetadataRefreshMode == (leftOut ? MetadataRefreshMode.FullRefresh : MetadataRefreshMode.Default)), RefreshPriority.High), Times.Once());
        }
        finally
        {
            Directory.Delete(folder, recursive: true);
        }
    }

    // Jellyfin reads the first there is, and the folder's one only for a film that has the folder for itself.
    [Theory]
    [InlineData(true, null, false, true)]
    [InlineData(true, null, true, false)]
    [InlineData(true, false, true, false)]
    [InlineData(false, true, false, false)]
    [InlineData(false, true, true, true)]
    [InlineData(null, null, false, false)]
    public void TheNfoFileOfAFolderCountsForItsOnlyFilm(bool? ofFolder, bool? ofVideo, bool mixedFolder, bool title)
        => Assert.Equal(title, new JfNfoTitle(ofFolder, ofVideo).For(mixedFolder));

    // As Jellyfin reads it: under these names, and with a title in it. A bare link or a release's notes give none.
    [Theory]
    [InlineData("Dune (2021) Bluray-1080p.nfo", "<movie><title>Dune</title></movie>", true, true)]
    [InlineData("movie.nfo", "<?xml version=\"1.0\"?>\n<movie>\n  <plot>Sand</plot>\n  <title>Dune</title>\n</movie>\nhttps://www.themoviedb.org/movie/438631", true, false)]
    [InlineData("Dune (2021).nfo", "<movie><title>Dune</title></movie>", false, false)]
    [InlineData("Dune (2021) Bluray-1080p.nfo", "<episodedetails><title><![CDATA[Part 1]]></title></episodedetails>\n<episodedetails><title>Part 2</title></episodedetails>", true, true)]
    [InlineData("Dune (2021) Bluray-1080p.nfo", "https://www.themoviedb.org/movie/438631", false, false)]
    [InlineData("Dune (2021) Bluray-1080p.nfo", "Release notes <GROUP> & friends", false, false)]
    [InlineData("Dune (2021) Bluray-1080p.nfo", "<movie><title> </title><actor><name>Somebody</name></actor><set><name>Dune</name></set></movie>", false, false)]
    [InlineData("Dune (2021) Bluray-1080p.nfo", "", false, false)]
    [InlineData("Dune (2021) Bluray-1080p.nfo", "<?xml version=\"1.0\" encoding=\"utf-16\"?><movie><title>Dune</title></movie>", true, true)] // saved as UTF-8
    [InlineData("Dune (2021) Bluray-1080p.nfo", "<?xml version=\"1.0\" encoding=\"windows-1252\"?><movie><title>Dune, première partie</title></movie>", true, true, "iso-8859-1")]
    [InlineData("Dune (2021) Bluray-1080p.nfo", "<movie><title>Dune, première partie</title></movie>", true, true, "iso-8859-1")]
    public void AnNfoFileCountsWhenItGivesATitle(string file, string text, bool movie, bool episode, string savedAs = "utf-8")
    {
        var root = Directory.CreateTempSubdirectory("je-nfo-").FullName;
        try
        {
            var folder = Directory.CreateDirectory(Path.Combine(root, "Dune (2021)")).FullName;
            System.IO.File.WriteAllBytes(Path.Combine(folder, file), System.Text.Encoding.GetEncoding(savedAs).GetBytes(text));
            using var adapter = new JellyfinLibraryAccess(Mock.Of<ILibraryManager>(), Mock.Of<IProviderManager>(), Mock.Of<IFileSystem>(), Mock.Of<ITaskManager>());
            var video = Path.Combine(folder, "Dune (2021) Bluray-1080p.mkv");
            Assert.Equal((movie, episode), (adapter.FindNfoTitle(video, movie: true).For(mixedFolder: false), adapter.FindNfoTitle(video, movie: false).For(mixedFolder: false)));
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void AReadOfAFileThatWasThereReplacesNothing()
    {
        var movie = new Movie { Id = Guid.NewGuid(), Path = File };
        var manager = new Mock<ILibraryManager>();
        manager.Setup(m => m.GetItemById(movie.Id)).Returns(movie);
        var provider = new Mock<IProviderManager>();
        var adapter = new JellyfinLibraryAccess(manager.Object, provider.Object, Mock.Of<IFileSystem>(), Mock.Of<ITaskManager>());

        Assert.True(adapter.QueueFileRefresh(movie.Id));

        provider.Verify(p => p.QueueRefresh(movie.Id, It.Is<MetadataRefreshOptions>(options =>
            options.MetadataRefreshMode == MetadataRefreshMode.Default && options.EnableRemoteContentProbe && !options.ReplaceAllMetadata),
            RefreshPriority.High), Times.Once());
    }

    private sealed class UnprobedEpisode : Episode
    {
        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution) => [];
    }
}
