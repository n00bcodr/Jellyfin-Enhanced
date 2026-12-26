using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services.Acquire;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services;
using Microsoft.AspNetCore.WebUtilities;
using static JE.Tests.Features.ArrSearch.IntegrationArrBridgeTests;

namespace JE.Tests.Features.ArrSearch;

[Collection("Plugin singleton")]
public sealed class IntegrationArrArrivalServiceTests
{
    [Theory]
    [InlineData("downloading", "downloading", "ok", 20d, "pct", 80d)]
    [InlineData("downloading", "downloading", "warning", 20d, "warning", null)]
    [InlineData("warning", "importBlocked", "warning", 0d, "warning", null)]
    [InlineData("completed", "importPending", "ok", 0d, "almost", null)]
    [InlineData("completed", "importing", "ok", 0d, "almost", null)]
    [InlineData("downloading", "downloading", "ok", null, "busy", null)]
    [InlineData("delay", "downloading", "ok", 20d, "delayed", null)]
    [InlineData("paused", "downloading", "ok", 20d, "paused", null)]
    [InlineData("downloadClientUnavailable", "downloading", "ok", 20d, "unavailable", null)]
    [InlineData("failed", "importPending", "warning", 20d, null, null)]
    [InlineData("fallback", "downloading", "ok", 20d, "delayed", null)]
    [InlineData("queued", "downloading", "ok", 20d, "busy", null)]
    public void QueueMappingKeepsRawImportStateSeparateFromDownloadWarnings(
        string status, string state, string trackedStatus, double? left, string? mode, double? pct)
    {
        var row = new JsonObject
        {
            ["status"] = status, ["trackedDownloadState"] = state, ["trackedDownloadStatus"] = trackedStatus,
            ["size"] = 100, ["sizeleft"] = left, ["title"] = "Private release",
        };
        var result = ArrArrivalService.MapQueueRow(row, 1, 1, 42, null);
        Assert.Equal((mode, pct), (result.Mode, result.Pct));
        Assert.DoesNotContain("Private release", JsonSerializer.Serialize(result));
    }

    [Fact]
    public async Task HistoryReReadsAnOverflowAtTheSameSecondAndAdmitsTheNewestPerPath()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        var series = fake.Index("/tv/Show", "series");
        fake.AddLibrary("/tv", "tvshows");
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        config.RadarrInstances = "[]";
        var now = DateTimeOffset.UtcNow;
        var at = now.AddSeconds(-30);
        // Include an older report of the first path, a 31-minute-old event and unordered wire rows.
        var events = Enumerable.Range(1, 501).Select(id => History(id + 1, at, $"/tv/Show/{id:D3}.mkv"))
            .Append(History(1, at, "/tv/Show/001.mkv"))
            .Append(History(1000, now.AddMinutes(-31), "/tv/Show/stale.mkv"))
            .Reverse().ToArray();
        var requested = new List<int>();
        var incremental = new List<DateTimeOffset>();
        using var transport = new IntegrationTransport((req, _) =>
        {
            var path = req.RequestUri!.AbsolutePath;
            if (!path.Contains("/history", StringComparison.Ordinal))
                return Task.FromResult(IntegrationTransport.Response("""{"records":[],"totalRecords":0}"""));
            var query = QueryHelpers.ParseQuery(req.RequestUri.Query);
            if (path.EndsWith("/since"))
            {
                incremental.Add(DateTimeOffset.Parse(query["date"]!, CultureInfo.InvariantCulture));
                return Task.FromResult(IntegrationTransport.Response(HistoryResponse(req, events)));
            }
            Assert.Equal("true", query["includeEpisode"].ToString());
            requested.Add(int.Parse(query["page"]!, CultureInfo.InvariantCulture));
            return Task.FromResult(IntegrationTransport.Response(HistoryPage(req, events)));
        });

        // Make every admitted file readable so the bridge can empty its active batch.
        foreach (var entry in events) fake.Files[entry.data.importedPath] = (100, now.UtcDateTime);
        fake.Discover = (_, paths) =>
        {
            foreach (var path in paths)
            {
                fake.Index(path, "episode");
                fake.ReadBack(path, now.UtcDateTime, series: series.Id, season: Guid.NewGuid());
            }
        };
        var queue = new ArrQueueSnapshot();
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger) { Clock = VirtualClock.Stopped }, queue, bridge, fixture.Logger) { Clock = VirtualClock.Stopped };
        await watcher.TickAsync(config, now, default);
        await bridge.TickAsync(now, default);
        Assert.Equal(500, Assert.Single(fake.Refreshes).Paths.Length);
        Assert.Equal("/tv/Show/001.mkv", fake.Refreshes[0].Paths[0]);
        Assert.EndsWith(":2", Assert.Single(readiness.Active(), hold => hold.Path.EndsWith("/001.mkv", StringComparison.Ordinal)).Generation);
        // Admission is what the bridge holds; the folder's validation also lists its other new files (R5-1).
        Assert.Equal(500, readiness.Active().Count);
        Assert.DoesNotContain(readiness.Active(), hold => hold.Path is "/tv/Show/501.mkv" or "/tv/Show/stale.mkv");

        await bridge.TickAsync(now.AddSeconds(2), default);
        await watcher.TickAsync(config, now.AddSeconds(6), default);
        Assert.Equal(new[] { 1, 2, 3 }, requested);
        Assert.Equal(at.AddSeconds(-1), Assert.Single(incremental));
        await bridge.TickAsync(now.AddSeconds(6), default);
        Assert.Equal("/tv/Show/501.mkv", fake.Refreshes[1].Paths[0]);
        Assert.Equal("/tv/Show/501.mkv", Assert.Single(readiness.Active()).Path);

        queue.Wake(now.AddSeconds(8));
        await watcher.TickAsync(config, now.AddSeconds(8), default);
        await bridge.TickAsync(now.AddSeconds(8), default);
        // Same-second records stay inside the arr-clock overlap, even after all are admitted.
        Assert.Equal(new[] { 1, 2, 3 }, requested);
        Assert.Equal(new[] { at.AddSeconds(-1), at.AddSeconds(-1) }, incremental);
        Assert.Equal(2, fake.Refreshes.Count);
        Assert.Empty(fake.Probes);
    }

    [Fact]
    public async Task FailedPageKeepsQueueAndTitleCacheAndDisappearanceMakesHistoryDue()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        config.SonarrInstances = JsonSerializer.Serialize(new[] { new { Name = "off", Url = "http://127.0.0.1/off", ApiKey = "fixture", Enabled = false } });
        config.DownloadsPollIntervalSeconds = 5;
        var now = DateTimeOffset.UtcNow;
        var urls = new List<string>();
        var phase = 0;
        using var transport = new IntegrationTransport((req, _) =>
        {
            var url = req.RequestUri!.PathAndQuery;
            urls.Add(url);
            var json = url.Contains("/movie/") ? """{"id":7,"tmdbId":42,"path":"/movies/Dune","title":"Private title"}"""
                : url.Contains("/history?") ? HistoryPage(req, Array.Empty<object>())
                : phase == 0 ? """{"page":1,"totalRecords":1,"records":[{"id":1,"movieId":7,"status":"downloading","size":100,"sizeleft":25}]}"""
                : phase == 1 ? """{"page":1,"totalRecords":201,"records":[{"id":2,"movieId":7,"status":"downloading","size":100,"sizeleft":20}]}"""
                : phase == 2 ? """{"page":1,"totalRecords":1,"records":[{"id":1,"movieId":7,"status":"downloading","size":100,"sizeleft":20}]}"""
                : """{"page":1,"totalRecords":0,"records":[]}""";
            return Task.FromResult(url.EndsWith("page=2", StringComparison.Ordinal) ? IntegrationTransport.Response(status: 502) : IntegrationTransport.Response(json));
        });
        var queue = new ArrQueueSnapshot();
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger) { Clock = VirtualClock.Stopped }, queue, bridge, fixture.Logger) { Clock = VirtualClock.Stopped };
        var generation = Generation(config);
        await watcher.TickAsync(config, now, default);
        var initial = queue.Read(generation, readiness, true);
        Assert.Equal(75, Assert.Single(Assert.Single(initial.Queues).Rows).Pct);
        Assert.Contains(urls, url => url.Contains("includeMovie=false&pageSize=200"));
        phase = 1;
        await watcher.TickAsync(config, now.AddSeconds(6), default);
        Assert.Equal(initial.Revision, queue.Read(generation, readiness, true).Revision);
        Assert.Contains(urls, url => url.EndsWith("page=2", StringComparison.Ordinal));
        phase = 2;
        await watcher.TickAsync(config, now.AddSeconds(12), default);
        Assert.Equal(80, Assert.Single(Assert.Single(queue.Read(generation, readiness, true).Queues).Rows).Pct);
        Assert.Single(urls, url => url.Contains("/movie/7"));
        phase = 3;
        await watcher.TickAsync(config, now.AddSeconds(18), default);
        Assert.Empty(Assert.Single(queue.Read(generation, readiness, true).Queues).Rows);
        Assert.Equal(2, urls.Count(url => url.Contains("/history?")));
        Assert.DoesNotContain(urls, url => url.Contains("/off/"));
        config.ArrSearchEnabled = false;
        var calls = transport.Calls;
        await watcher.TickAsync(config, now.AddMinutes(10), default);
        Assert.Equal(calls, transport.Calls);
    }

    [Theory]
    [InlineData("downloading", true, false, 5)]
    [InlineData("downloading", false, false, 30)]
    [InlineData("importPending", true, false, 5)]
    [InlineData("importing", true, false, 5)]
    [InlineData("importBlocked", true, false, 30)]
    [InlineData("queued", true, false, 30)]
    [InlineData("paused", true, false, 30)]
    [InlineData("delay", true, false, 30)]
    [InlineData("downloadClientUnavailable", true, false, 30)]
    [InlineData("warning", true, false, 30)]
    [InlineData("unknownSize", true, false, 30)]
    [InlineData(null, true, false, 30)]
    [InlineData(null, false, false, 300)]
    [InlineData(null, false, true, 3)]
    public async Task QueueCadenceUsesWriteWindowLiveRowsAndInterest(string? state, bool watching, bool wake, int interval)
    {
        using var fixture = new CoreFixture();
        using var bridge = Create(fixture, new FakeLibraryAccess(), out var config, out var readiness);
        config.SonarrInstances = "[]";
        config.DownloadsPollIntervalSeconds = 30;
        var now = DateTimeOffset.UtcNow;
        var queueReads = 0;
        var historyReads = 0;
        using var transport = new IntegrationTransport((req, _) =>
        {
            var path = req.RequestUri!.AbsolutePath;
            if (path.EndsWith("/queue"))
            {
                queueReads++;
                return Task.FromResult(IntegrationTransport.Response(MovieQueue(state)));
            }
            if (path.EndsWith("/history"))
            {
                historyReads++;
                return Task.FromResult(IntegrationTransport.Response(HistoryPage(req, Array.Empty<object>())));
            }
            return Task.FromResult(IntegrationTransport.Response(MovieDetails(7)));
        });
        var snapshot = new ArrQueueSnapshot();
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger) { Clock = VirtualClock.Stopped }, snapshot, bridge, fixture.Logger) { Clock = VirtualClock.Stopped };

        await watcher.TickAsync(config, now.AddSeconds(-1), default);
        if (watching) snapshot.MarkInterest(now);
        if (wake)
        {
            snapshot.Wake(now);
            await watcher.TickAsync(config, now, default);
            Assert.Equal(2, historyReads);
        }
        else
        {
            now = now.AddSeconds(-1);
        }

        var initial = wake ? 2 : 1;
        Assert.Equal(initial, queueReads);
        await watcher.TickAsync(config, now.AddSeconds(interval - 1), default);
        Assert.Equal(initial, queueReads);
        await watcher.TickAsync(config, now.AddSeconds(interval), default);
        Assert.Equal(initial + 1, queueReads);

        if (wake)
        {
            await watcher.TickAsync(config, now.AddSeconds(59), default);
            Assert.Equal(4, queueReads);
            await watcher.TickAsync(config, now.AddSeconds(358), default);
            Assert.Equal(4, queueReads);
            await watcher.TickAsync(config, now.AddSeconds(359), default);
            Assert.Equal(5, queueReads);
        }

        var calls = transport.Calls;
        config.ArrStatusArtworkProgressEnabled = config.ArrArrivalEnabled = false;
        snapshot.Wake(now.AddMinutes(10));
        await watcher.TickAsync(config, now.AddMinutes(10), default);
        Assert.Equal(calls, transport.Calls);
        Assert.Empty(snapshot.Read(Generation(config), readiness, false).Queues);
    }

    [Theory]
    [InlineData(404)]
    [InlineData(503)]
    public async Task UnresolvedTitleDoesNotFreezeOtherQueueRows(int status)
    {
        using var fixture = new CoreFixture();
        using var bridge = Create(fixture, new FakeLibraryAccess(), out var config, out var readiness);
        config.SonarrInstances = "[]";
        config.ArrArrivalEnabled = false;
        config.DownloadsPollIntervalSeconds = 5;
        var now = DateTimeOffset.UtcNow;
        var phase = 0;
        var failures = 0;
        using var transport = new IntegrationTransport((req, _) =>
        {
            var path = req.RequestUri!.AbsolutePath;
            if (path.EndsWith("/8"))
            {
                failures++;
                return Task.FromResult(IntegrationTransport.Response(status: status));
            }
            var json = path.EndsWith("/7") ? MovieDetails(7) :
                MovieQueue("downloading", unrelated: phase > 0, sizeLeft: 25 - phase * 5);
            return Task.FromResult(IntegrationTransport.Response(json));
        });
        var snapshot = new ArrQueueSnapshot();
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger) { Clock = VirtualClock.Stopped }, snapshot, bridge, fixture.Logger) { Clock = VirtualClock.Stopped };
        for (; phase <= 2; phase++)
        {
            await watcher.TickAsync(config, now.AddSeconds(phase * 5), default);
            var row = Assert.Single(Assert.Single(snapshot.Read(Generation(config), readiness, false).Queues).Rows);
            Assert.Equal(42, row.ProviderId);
            Assert.Equal(75 + phase * 5, row.Pct);
        }
        Assert.Equal(2, failures);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ExpiredTitleLookupFailureKeepsOnlyItsLastKnownRows(bool timeout)
    {
        using var fixture = new CoreFixture();
        using var bridge = Create(fixture, new FakeLibraryAccess(), out var config, out var readiness);
        config.SonarrInstances = "[]";
        config.ArrArrivalEnabled = false;
        config.DownloadsPollIntervalSeconds = 5;
        var now = DateTimeOffset.UtcNow;
        var refresh = false;
        using var transport = new IntegrationTransport((req, _) =>
        {
            var path = req.RequestUri!.AbsolutePath;
            if (path.EndsWith("/7") && refresh)
                return timeout ? Task.FromException<HttpResponseMessage>(new TaskCanceledException())
                    : Task.FromResult(IntegrationTransport.Response(status: 503));
            if (!path.EndsWith("/queue"))
                return Task.FromResult(IntegrationTransport.Response(MovieDetails(path.EndsWith("/7") ? 7 : 8)));
            return Task.FromResult(IntegrationTransport.Response(
                MovieQueue("downloading", secondMatch: refresh, unrelated: true, sizeLeft: refresh ? 10 : 25)));
        });
        var snapshot = new ArrQueueSnapshot();
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger) { Clock = VirtualClock.Stopped }, snapshot, bridge, fixture.Logger) { Clock = VirtualClock.Stopped };
        await watcher.TickAsync(config, now, default);
        refresh = true;
        snapshot.MarkInterest(now.AddMinutes(10));
        await watcher.TickAsync(config, now.AddMinutes(10), default);
        var rows = Assert.Single(snapshot.Read(Generation(config), readiness, false).Queues).Rows;
        Assert.Equal(75, Assert.Single(rows, row => row.ProviderId == 42).Pct);
        Assert.Equal(90, Assert.Single(rows, row => row.ProviderId == 43).Pct);
    }

    [Fact]
    public async Task SuccessfulHistoryReadsAdvancePastNonImportsAndLargeWindowsStayReadable()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/tv", "tvshows");
        fake.Index("/tv/Show", "series");
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        config.RadarrInstances = "[]";
        var now = DateTimeOffset.UtcNow;
        var first = History(1, now.AddSeconds(-1), "/tv/Show/old.mkv") with { eventType = "grabbed" };
        var events = new List<HistoryRow> { first };
        var pages = new List<int>();
        var watermarks = new List<DateTimeOffset>();
        using var transport = new IntegrationTransport((req, _) =>
        {
            var path = req.RequestUri!.AbsolutePath;
            if (path.EndsWith("/queue"))
                return Task.FromResult(IntegrationTransport.Response("""{"page":1,"pageSize":1000,"totalRecords":0,"records":[]}"""));
            var query = QueryHelpers.ParseQuery(req.RequestUri.Query);
            if (path.EndsWith("/history/since"))
            {
                var since = DateTimeOffset.Parse(query["date"]!, CultureInfo.InvariantCulture);
                watermarks.Add(since);
                var records = events.Where(entry => entry.date > since).ToArray();
                return Task.FromResult(records.Length > 200
                    ? IntegrationTransport.Response(status: 502)
                    : IntegrationTransport.Response(JsonSerializer.Serialize(records)));
            }
            pages.Add(int.Parse(query["page"]!, CultureInfo.InvariantCulture));
            return Task.FromResult(IntegrationTransport.Response(HistoryPage(req, events)));
        });

        var snapshot = new ArrQueueSnapshot();
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger) { Clock = VirtualClock.Stopped }, snapshot, bridge, fixture.Logger) { Clock = VirtualClock.Stopped };
        await watcher.TickAsync(config, now, default);
        foreach (var second in new[] { 300, 600 })
        {
            events.Add(first with { id = second, date = now.AddSeconds(second - 10) });
            await watcher.TickAsync(config, now.AddSeconds(second), default);
        }

        var stale = History(601, now.AddSeconds(588), "/tv/Show/stale.mkv");
        var overlap = History(602, now.AddSeconds(589.5), "/tv/Show/overlap.mkv");
        var latest = History(1603, now.AddSeconds(899), "/tv/Show/latest.mkv");
        events.AddRange(Enumerable.Range(603, 1000).Select(id => first with { id = id, date = now.AddSeconds(660) }));
        events.AddRange([stale, overlap, latest]);
        foreach (var entry in new[] { stale, overlap, latest }) fake.Files[entry.data.importedPath] = (100, now.UtcDateTime);

        await watcher.TickAsync(config, now.AddSeconds(900), default);
        Assert.Equal(new[] { 1, 1, 2, 3, 4 }, pages);
        await watcher.TickAsync(config, now.AddSeconds(905), default);
        Assert.Equal(new[] { 1, 1, 2, 3, 4, 5, 6 }, pages);
        Assert.Equal(new[] { -2, 289, 589 }.Select(offset => now.AddSeconds(offset)), watermarks);
        await bridge.TickAsync(now.AddSeconds(905), default);
        Assert.Equal(new[] { latest.data.importedPath, overlap.data.importedPath },
            Assert.Single(fake.Refreshes).Paths.Take(2).Order(StringComparer.Ordinal));
        Assert.Equal(new[] { latest.data.importedPath, overlap.data.importedPath },
            readiness.Active().Select(hold => hold.Path).Order(StringComparer.Ordinal));
        Assert.False(readiness.Pending(Guid.Empty, stale.data.importedPath));
    }

    [Theory]
    [InlineData("importBlocked")]
    [InlineData("paused")]
    [InlineData("queued")]
    [InlineData("delay")]
    [InlineData("warning")]
    [InlineData("downloadClientUnavailable")]
    [InlineData("failed")]
    [InlineData("importPending")]
    [InlineData("importing")]
    [InlineData("downloading")]
    public async Task StuckRowsSlowDownAndManualImportIsReadOnDisappearance(string state)
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        const string file = "/movies/Dune/Dune.mkv";
        fake.AddLibrary("/movies", "movies");
        fake.Index(file, "movie");
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        config.SonarrInstances = "[]";
        config.DownloadsPollIntervalSeconds = 30;
        var now = DateTimeOffset.UtcNow;
        fake.Files[file] = (100, now.UtcDateTime);
        var queueReads = 0;
        var historyReads = 0;
        var listed = true;
        using var transport = new IntegrationTransport((req, _) =>
        {
            var path = req.RequestUri!.AbsolutePath;
            if (path.EndsWith("/queue"))
            {
                queueReads++;
                return Task.FromResult(IntegrationTransport.Response(MovieQueue(listed ? state : null, sizeLeft: 0)));
            }
            if (path.Contains("/history"))
            {
                historyReads++;
                var records = listed ? Array.Empty<object>() : new object[]
                {
                    new
                    {
                        id = 1, movieId = 7, downloadId = "407ABCD", eventType = "downloadFolderImported",
                        date = now.AddSeconds(1199), movie = new { tmdbId = 42, path = "/movies/Dune" },
                        data = new { importedPath = file },
                    },
                };
                return Task.FromResult(IntegrationTransport.Response(path.EndsWith("/since")
                    ? JsonSerializer.Serialize(records) : HistoryPage(req, records)));
            }
            return Task.FromResult(IntegrationTransport.Response(MovieDetails(7)));
        });
        var snapshot = new ArrQueueSnapshot();
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger) { Clock = VirtualClock.Stopped }, snapshot, bridge, fixture.Logger) { Clock = VirtualClock.Stopped };

        var initiallyLive = state is "importPending" or "importing" or "downloading";
        await watcher.TickAsync(config, now, default);
        await watcher.TickAsync(config, now.AddSeconds(5), default);
        Assert.Equal(initiallyLive ? 2 : 1, historyReads);
        for (var second = 6; second < 600; second++)
            await watcher.TickAsync(config, now.AddSeconds(second), default);

        var queueAtStart = queueReads;
        var historyAtStart = historyReads;
        for (var second = 600; second < 900; second++)
            await watcher.TickAsync(config, now.AddSeconds(second), default);
        Assert.Equal(1, queueReads - queueAtStart);
        Assert.Equal(1, historyReads - historyAtStart);

        snapshot.MarkInterest(now.AddSeconds(900));
        queueAtStart = queueReads;
        historyAtStart = historyReads;
        for (var second = 900; second < 1200; second++)
        {
            snapshot.MarkInterest(now.AddSeconds(second));
            await watcher.TickAsync(config, now.AddSeconds(second), default);
        }
        Assert.Equal(10, queueReads - queueAtStart);
        Assert.Equal(1, historyReads - historyAtStart);

        listed = false;
        for (var second = 1200; second <= 1210; second++)
        {
            await watcher.TickAsync(config, now.AddSeconds(second), default);
            await bridge.TickAsync(now.AddSeconds(second), default);
            if (readiness.Pending(Guid.Empty, file)) break;
        }
        Assert.True(readiness.Pending(Guid.Empty, file));
    }

    [Theory]
    [InlineData(-5, false)]
    [InlineData(-5, true)]
    [InlineData(5, false)]
    [InlineData(5, true)]
    public async Task HistoryWatermarkAndReplayUseTheArrClock(int skew, bool empty)
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/tv", "tvshows");
        fake.Index("/tv/Show", "series");
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        config.RadarrInstances = "[]";
        var now = DateTimeOffset.UtcNow;
        var arrNow = now.AddSeconds(skew);
        var latest = History(3, arrNow.AddSeconds(2), "/tv/Show/new.mkv");
        var replay = History(1, arrNow.AddMinutes(-30).AddSeconds(1), "/tv/Show/replay.mkv");
        var stale = History(2, arrNow.AddMinutes(-30).AddSeconds(-1), "/tv/Show/stale.mkv");
        var history = empty ? [] : new List<HistoryRow>
        {
            History(4, arrNow, "/tv/Show/grab.mkv") with { eventType = "grabbed" }, replay, stale,
        };
        foreach (var row in new[] { latest, replay, stale })
            fake.Files[row.data.importedPath] = (100, now.UtcDateTime);
        using var transport = new IntegrationTransport((req, _) => Task.FromResult(IntegrationTransport.Response(
            req.RequestUri!.AbsolutePath.Contains("/history") ? HistoryResponse(req, history)
                : """{"page":1,"totalRecords":0,"records":[]}""")));
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger) { Clock = VirtualClock.Stopped }, new(), bridge, fixture.Logger) { Clock = VirtualClock.Stopped };

        await watcher.TickAsync(config, now, default);
        await bridge.TickAsync(now, default);
        if (!empty)
        {
            Assert.Equal(replay.data.importedPath, Assert.Single(fake.Refreshes).Paths[0]);
            Assert.Equal(replay.data.importedPath, Assert.Single(readiness.Active()).Path);
        }

        history.Add(latest);
        await watcher.TickAsync(config, now.AddSeconds(300), default);
        await bridge.TickAsync(now.AddSeconds(300), default);
        Assert.Contains(fake.Refreshes.SelectMany(refresh => refresh.Paths), file => file == latest.data.importedPath);
        Assert.False(readiness.Pending(Guid.Empty, stale.data.importedPath));
    }

    [Fact]
    public async Task R5_5_PickupRunsForEveryoneWithNoAdministratorReadingProgress()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/tv", "tvshows");
        var series = fake.Index("/tv/Show", "series");
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        config.RadarrInstances = "[]";
        var now = DateTimeOffset.UtcNow;
        var import = History(1, now.AddSeconds(-20), "/tv/Show/S01E01.mkv");
        fake.Files[import.data.importedPath] = (100, now.UtcDateTime);
        fake.Discover = (_, paths) =>
        {
            foreach (var path in paths)
            {
                fake.Index(path, "episode");
                fake.ReadBack(path, now.UtcDateTime, series: series.Id, season: Guid.NewGuid());
            }
        };
        using var transport = new IntegrationTransport((req, _) => Task.FromResult(IntegrationTransport.Response(
            req.RequestUri!.AbsolutePath.Contains("/history") ? HistoryResponse(req, new[] { import })
                : """{"page":1,"totalRecords":0,"records":[]}""")));
        // No progress route is read: the queue has no administrator interest.
        var queue = new ArrQueueSnapshot();
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger) { Clock = VirtualClock.Stopped }, queue, bridge, fixture.Logger) { Clock = VirtualClock.Stopped };

        await watcher.TickAsync(config, now, default);
        await bridge.TickAsync(now, default);
        Assert.False(queue.HasInterest(now));
        Assert.Equal(import.data.importedPath, Assert.Single(readiness.Active()).Path);
        var refresh = Assert.Single(fake.Refreshes);
        Assert.Equal(series.Id, refresh.Folder);
        Assert.Equal(import.data.importedPath, refresh.Paths[0]);

        await bridge.TickAsync(now.AddSeconds(2), default);
        // Jellyfin indexed the episode with its metadata and the hold ended, for every user who can see the library.
        Assert.Equal("episode", fake.Items[import.data.importedPath].Kind);
        Assert.Empty(readiness.Active());
        Assert.False(queue.HasInterest(now.AddSeconds(2)));
    }

    [Fact]
    public async Task TruncatedQueuesReplaceDepartedRowsAndPublishNewPercentages()
    {
        using var fixture = new CoreFixture();
        using var bridge = Create(fixture, new FakeLibraryAccess(), out var config, out var readiness);
        config.SonarrInstances = "[]";
        config.ArrArrivalEnabled = false;
        var first = 1;
        var lookups = 0;
        var now = DateTimeOffset.UtcNow;
        var snapshot = new ArrQueueSnapshot();
        using var transport = new IntegrationTransport((req, _) =>
        {
            var path = req.RequestUri!.AbsolutePath;
            if (path.Contains("/movie/", StringComparison.Ordinal))
            {
                Interlocked.Increment(ref lookups);
                var movie = int.Parse(path.Split('/')[^1], CultureInfo.InvariantCulture);
                return Task.FromResult(IntegrationTransport.Response(JsonSerializer.Serialize(
                    new { id = movie, tmdbId = 1000 + movie, path = $"/movies/Film {movie}" })));
            }
            var query = QueryHelpers.ParseQuery(req.RequestUri.Query);
            var page = int.Parse(query["page"]!, CultureInfo.InvariantCulture);
            Assert.Equal("200", query["pageSize"].ToString());
            var records = Enumerable.Range(first, 1202 - first).Skip((page - 1) * 200).Take(200)
                .Select(id => new { id, movieId = id, status = "downloading", size = 100, sizeleft = first == 1 ? 25 : 10 });
            return Task.FromResult(IntegrationTransport.Response(JsonSerializer.Serialize(
                new { page, totalRecords = 1202 - first, records })));
        });
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger) { Clock = VirtualClock.Stopped }, snapshot, bridge, fixture.Logger) { Clock = VirtualClock.Stopped };
        var generation = Generation(config);

        await watcher.TickAsync(config, now, default);
        Assert.Equal(75, Assert.Single(Assert.Single(snapshot.Read(generation, readiness, false).Queues).Rows, r => r.Id == 1).Pct);
        first = 2;
        await watcher.TickAsync(config, now.AddSeconds(300), default);
        var rows = Assert.Single(snapshot.Read(generation, readiness, false).Queues).Rows;
        Assert.Equal(1000, rows.Length);
        Assert.DoesNotContain(rows, row => row.Id == 1);
        Assert.Equal(90, Assert.Single(rows, row => row.Id == 2).Pct);
        Assert.Equal(1001, lookups);
    }

    [Fact]
    public async Task UnrelatedSavesKeepAdmittedHistoryWhileChangedMappingsReplay()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        var now = DateTimeOffset.UtcNow;
        const string file = "/movies/Dune/new.mkv";
        var movie = fake.Index(file, "movie");
        fake.AddLibrary("/movies", "movies");
        fake.Files[file] = (100, now.UtcDateTime);
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        config.SonarrInstances = "[]";
        var import = new
        {
            id = 1, movieId = 7, date = now, eventType = "downloadFolderImported",
            movie = new { tmdbId = 42, path = "/movies/Dune" }, data = new { importedPath = file },
        };
        var snapshot = new ArrQueueSnapshot();
        using var transport = new IntegrationTransport((req, _) => Task.FromResult(IntegrationTransport.Response(
            req.RequestUri!.AbsolutePath.Contains("/history") ? HistoryResponse(req, new[] { import })
                : """{"page":1,"totalRecords":0,"records":[]}""")));
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger) { Clock = VirtualClock.Stopped }, snapshot, bridge, fixture.Logger) { Clock = VirtualClock.Stopped };

        await watcher.TickAsync(config, now, default);
        await bridge.TickAsync(now, default);
        ArrInstanceConfiguration.Invalidate();
        await watcher.TickAsync(config, now.AddSeconds(1), default);
        await bridge.TickAsync(now.AddSeconds(1), default);
        Assert.Equal(movie.Id, Assert.Single(fake.Probes));
        Assert.Single(readiness.Active());

        fake.ReadBack(file, now.UtcDateTime);
        await bridge.TickAsync(now.AddSeconds(2), default);
        Assert.Equal(movie.Id, Assert.Single(fake.Probes));
        Assert.Empty(readiness.Active());

        ArrInstanceConfiguration.Invalidate();
        snapshot.Wake(now.AddSeconds(3));
        await watcher.TickAsync(config, now.AddSeconds(3), default);
        await bridge.TickAsync(now.AddSeconds(3), default);
        Assert.Single(fake.Probes);
        Assert.Empty(readiness.Active());

        var instance = config.GetEnabledRadarrInstances().Single();
        instance.PathMappings = "/movies|/other";
        config.RadarrInstances = JsonSerializer.Serialize(new[] { instance });
        ArrInstanceConfiguration.Invalidate();
        await watcher.TickAsync(config, now.AddSeconds(4), default);
        await bridge.TickAsync(now.AddSeconds(4), default);
        Assert.Equal(2, fake.Probes.Count);
    }

    [Fact]
    public async Task AnUnreachableDestinationDoesNotSlowHealthyWritePollingAndBacksOff()
    {
        using var fixture = new CoreFixture();
        using var bridge = Create(fixture, new FakeLibraryAccess(), out var config, out _);
        config.ArrArrivalEnabled = false;
        var now = DateTimeOffset.UtcNow;
        var tick = 0;
        var sonarrReads = new List<int>();
        var radarrReads = new List<int>();
        var blocked = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var transport = new IntegrationTransport(async (req, ct) =>
        {
            if (req.RequestUri!.AbsolutePath.StartsWith("/sonarr/", StringComparison.Ordinal))
            {
                sonarrReads.Add(tick);
                await blocked.Task.WaitAsync(ct);
                return IntegrationTransport.Response(status: 503);
            }
            radarrReads.Add(tick);
            return IntegrationTransport.Response("""{"page":1,"totalRecords":0,"records":[]}""");
        });
        var snapshot = new ArrQueueSnapshot();
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger) { Clock = VirtualClock.Stopped }, snapshot, bridge, fixture.Logger) { Clock = VirtualClock.Stopped };
        snapshot.Wake(now);
        await watcher.TickAsync(config, now, default, waitForReads: false).WaitAsync(Until.Hang);
        try
        {
            for (tick = 1; tick < 8; tick++)
                await watcher.TickAsync(config, now.AddSeconds(tick), default, waitForReads: false).WaitAsync(Until.Hang);
            Assert.Equal(new[] { 0, 3, 6 }, radarrReads);
            Assert.Single(sonarrReads);
        }
        finally
        {
            blocked.TrySetResult();
            await watcher.TickAsync(config, now.AddSeconds(8), default);
        }

        for (; tick < 60; tick++)
            await watcher.TickAsync(config, now.AddSeconds(tick), default);
        Assert.Equal(Enumerable.Range(0, 20).Select(n => n * 3), radarrReads);
        Assert.Equal(3, sonarrReads.Count);
        Assert.InRange(sonarrReads[1], 5, 14);
        Assert.Equal(15, sonarrReads[2] - sonarrReads[1]);

        for (; tick < 130; tick++)
        {
            snapshot.MarkInterest(now.AddSeconds(tick));
            await watcher.TickAsync(config, now.AddSeconds(tick), default);
        }
        Assert.Equal(5, sonarrReads.Count);
        Assert.Equal(60, sonarrReads[3] - sonarrReads[2]);
        Assert.Equal(30, sonarrReads[4] - sonarrReads[3]);
    }

    [Fact]
    public async Task RingOnlyQueueRemovalsDoNotAccumulateDisappearedRows()
    {
        using var fixture = new CoreFixture();
        using var bridge = Create(fixture, new FakeLibraryAccess(), out var config, out _);
        config.SonarrInstances = "[]";
        config.ArrArrivalEnabled = false;
        var id = 1;
        var now = DateTimeOffset.UtcNow;
        using var transport = new IntegrationTransport((req, _) => Task.FromResult(IntegrationTransport.Response(
            req.RequestUri!.AbsolutePath.Contains("/movie/") ? MovieDetails(7)
                : id == 51 ? MovieQueue(null) : JsonSerializer.Serialize(new
                {
                    page = 1, totalRecords = 1, records = new[] { new { id, movieId = 7, status = "downloading", size = 100, sizeleft = 25 } },
                }))));
        var snapshot = new ArrQueueSnapshot();
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger) { Clock = VirtualClock.Stopped }, snapshot, bridge, fixture.Logger) { Clock = VirtualClock.Stopped };
        for (; id <= 51; id++)
        {
            var at = now.AddSeconds(id * 3);
            snapshot.Wake(at);
            await watcher.TickAsync(config, at, default);
        }
        await watcher.TickAsync(config, now.AddMinutes(10), default);

        var states = Assert.IsAssignableFrom<System.Collections.IDictionary>(typeof(ArrArrivalService)
            .GetField("_state", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.GetValue(watcher));
        var state = Assert.Single(states.Values.Cast<object>());
        var disappeared = Assert.IsAssignableFrom<System.Collections.IDictionary>(
            state.GetType().GetProperty("Disappeared")!.GetValue(state));
        Assert.Empty(disappeared);
    }

    [Theory]
    [InlineData("pickup")]
    [InlineData("search")]
    [InlineData("instance")]
    public async Task ReenabledPickupReplaysOnlyTheLatestThirtyMinutes(string gate)
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/tv", "tvshows");
        fake.Index("/tv/Show", "series");
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        config.RadarrInstances = "[]";
        var now = DateTimeOffset.UtcNow;
        var old = History(2, now.AddHours(1), "/tv/Show/old.mkv");
        var recent = History(3, now.AddDays(2).AddMinutes(-10), "/tv/Show/recent.mkv");
        var events = new List<HistoryRow> { History(1, now, "/tv/Show/initial.mkv") with { eventType = "grabbed" } };
        foreach (var row in new[] { old, recent })
        {
            fake.Index(row.data.importedPath, "episode");
            fake.Files[row.data.importedPath] = (100, now.UtcDateTime);
        }
        using var transport = new IntegrationTransport((req, _) => Task.FromResult(IntegrationTransport.Response(
            req.RequestUri!.AbsolutePath.Contains("/history") ? HistoryPage(req, events) : MovieQueue(null))));
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger) { Clock = VirtualClock.Stopped }, new(), bridge, fixture.Logger) { Clock = VirtualClock.Stopped };

        await watcher.TickAsync(config, now, default);
        SetGate(false);
        await watcher.TickAsync(config, now.AddHours(1), default);
        await bridge.TickAsync(now.AddHours(1), default);
        await watcher.TickAsync(config, now.AddHours(2), default);
        events.AddRange([old, recent, History(4, now.AddDays(2), "/tv/Show/grab.mkv") with { eventType = "grabbed" }]);
        SetGate(true);
        await watcher.TickAsync(config, now.AddDays(2), default);
        await bridge.TickAsync(now.AddDays(2), default);
        Assert.Equal(fake.Items[recent.data.importedPath].Id, Assert.Single(fake.Probes));
        Assert.Equal(recent.data.importedPath, Assert.Single(readiness.Active()).Path);

        void SetGate(bool enabled)
        {
            switch (gate)
            {
                case "pickup": config.ArrArrivalEnabled = enabled; break;
                case "search": config.ArrSearchEnabled = enabled; break;
                case "instance":
                    var instance = Instance("sonarr");
                    instance.Enabled = enabled;
                    config.SonarrInstances = JsonSerializer.Serialize(new[] { instance });
                    break;
            }
            ArrInstanceConfiguration.Invalidate();
        }
    }

    [Fact]
    public async Task ReenabledRingDoesNotShowRowsFromBeforeBothGatesWereOff()
    {
        using var fixture = new CoreFixture();
        using var bridge = Create(fixture, new FakeLibraryAccess(), out var config, out var readiness);
        config.SonarrInstances = "[]";
        var now = DateTimeOffset.UtcNow;
        var fail = false;
        using var transport = new IntegrationTransport((req, _) => Task.FromResult(fail
            ? IntegrationTransport.Response(status: 503)
            : IntegrationTransport.Response(req.RequestUri!.AbsolutePath.EndsWith("/7") ? MovieDetails(7)
                : req.RequestUri.AbsolutePath.EndsWith("/history") ? HistoryPage(req, Array.Empty<object>())
                : MovieQueue("downloading"))));
        var snapshot = new ArrQueueSnapshot();
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger) { Clock = VirtualClock.Stopped }, snapshot, bridge, fixture.Logger) { Clock = VirtualClock.Stopped };

        await watcher.TickAsync(config, now, default);
        Assert.Single(Assert.Single(snapshot.Read(Generation(config), readiness, true).Queues).Rows);
        config.ArrStatusArtworkProgressEnabled = config.ArrArrivalEnabled = false;
        ArrInstanceConfiguration.Invalidate();
        await watcher.TickAsync(config, now.AddSeconds(1), default);
        config.ArrStatusArtworkProgressEnabled = config.ArrArrivalEnabled = true;
        ArrInstanceConfiguration.Invalidate();
        fail = true;
        await watcher.TickAsync(config, now.AddSeconds(2), default);
        Assert.Empty(snapshot.Read(Generation(config), readiness, true).Queues.SelectMany(queue => queue.Rows));
    }

    [Fact]
    public async Task CorrectedApiKeyImmediatelyRetriesQueueAndHistory()
    {
        using var fixture = new CoreFixture();
        using var bridge = Create(fixture, new FakeLibraryAccess(), out var config, out _);
        config.SonarrInstances = "[]";
        var now = DateTimeOffset.UtcNow;
        var corrected = new List<string>();
        using var transport = new IntegrationTransport((req, _) =>
        {
            if (req.Headers.GetValues("X-Api-Key").Single() != "corrected")
                return Task.FromResult(IntegrationTransport.Response(status: 401));
            var path = req.RequestUri!.AbsolutePath;
            corrected.Add(path);
            return Task.FromResult(IntegrationTransport.Response(path.EndsWith("/queue") ? MovieQueue(null)
                : HistoryPage(req, Array.Empty<object>())));
        });
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger) { Clock = VirtualClock.Stopped }, new(), bridge, fixture.Logger) { Clock = VirtualClock.Stopped };
        foreach (var second in new[] { 0, 6, 22, 83 })
            await watcher.TickAsync(config, now.AddSeconds(second), default);
        Assert.Equal(8, transport.Calls);
        var instance = config.GetEnabledRadarrInstances().Single();
        instance.ApiKey = "corrected";
        config.RadarrInstances = JsonSerializer.Serialize(new[] { instance });
        ArrInstanceConfiguration.Invalidate();

        await watcher.TickAsync(config, now.AddSeconds(85), default);
        Assert.Equal(new[] { "/radarr/api/v3/queue", "/radarr/api/v3/history" }, corrected);
    }

    [Fact]
    public async Task TruncatedSonarrQueueBoundsHidesAndKeepsTheNewest()
    {
        using var fixture = new CoreFixture();
        using var bridge = Create(fixture, new FakeLibraryAccess(), out var config, out _);
        config.RadarrInstances = "[]";
        var now = DateTimeOffset.UtcNow;
        var imports = 500;
        var queue = JsonSerializer.Serialize(new
        {
            page = 1, totalRecords = 1001,
            records = Enumerable.Range(1, 1000).Select(id => new
            {
                id, seriesId = 1, downloadId = $"pack-{id}", status = "completed", trackedDownloadState = "importPending",
                size = 100, sizeleft = 0, episode = new { seasonNumber = 1, episodeNumber = id },
            }),
        });
        var history = Enumerable.Range(1, 1001).Select(id => new
        {
            id, seriesId = 1, downloadId = $"pack-{id}", eventType = "downloadFolderImported",
            date = now.AddSeconds(id - 1001), series = new { tvdbId = 42, path = "/tv/Show" },
            episode = new { seasonNumber = 1, episodeNumber = id }, data = new { importedPath = $"/tv/Show/{id}.mkv" },
        }).ToArray();
        using var transport = new IntegrationTransport((req, _) => Task.FromResult(IntegrationTransport.Response(
            req.RequestUri!.AbsolutePath.EndsWith("/queue") ? queue
                : req.RequestUri.AbsolutePath.Contains("/history") ? HistoryResponse(req, history.Take(imports))
                : """{"id":1,"tvdbId":42,"path":"/tv/Show"}""")));
        var snapshot = new ArrQueueSnapshot();
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger) { Clock = VirtualClock.Stopped }, snapshot, bridge, fixture.Logger) { Clock = VirtualClock.Stopped };
        await watcher.TickAsync(config, now, default);
        await bridge.TickAsync(now, default);
        imports = 1000;
        await watcher.TickAsync(config, now.AddSeconds(5), default);
        await bridge.TickAsync(now.AddSeconds(5), default);
        imports = 1001;
        snapshot.Wake(now.AddSeconds(10));
        await watcher.TickAsync(config, now.AddSeconds(10), default);

        var rows = Assert.Single(snapshot.Read(Generation(config), new(), true).Queues).Rows;
        Assert.Contains(rows, row => row.Id == 1);
        Assert.DoesNotContain(rows, row => row.Id == 1000);
    }

    [Fact]
    public async Task ExpiredStuckTitlesAreRefetchedOnlyWithInterest()
    {
        using var fixture = new CoreFixture();
        using var bridge = Create(fixture, new FakeLibraryAccess(), out var config, out _);
        config.SonarrInstances = "[]";
        var now = DateTimeOffset.UtcNow;
        var titles = 0;
        var queue = JsonSerializer.Serialize(new
        {
            page = 1, totalRecords = 50, records = Enumerable.Range(1, 50).Select(id => new
            {
                id, movieId = id, status = "warning", trackedDownloadState = "importBlocked",
                trackedDownloadStatus = "warning", size = 100, sizeleft = 0,
            }),
        });
        using var transport = new IntegrationTransport((req, _) =>
        {
            var path = req.RequestUri!.AbsolutePath;
            if (path.EndsWith("/queue")) return Task.FromResult(IntegrationTransport.Response(queue));
            if (path.Contains("/history")) return Task.FromResult(IntegrationTransport.Response(HistoryPage(req, Array.Empty<object>())));
            Interlocked.Increment(ref titles);
            return Task.FromResult(IntegrationTransport.Response(MovieDetails(7)));
        });
        var snapshot = new ArrQueueSnapshot();
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger) { Clock = VirtualClock.Stopped }, snapshot, bridge, fixture.Logger) { Clock = VirtualClock.Stopped };
        for (var second = 0; second <= 1500; second += 300)
            await watcher.TickAsync(config, now.AddSeconds(second), default);
        Assert.Equal(50, titles);
        snapshot.MarkInterest(now.AddSeconds(1530));
        await watcher.TickAsync(config, now.AddSeconds(1530), default);
        Assert.Equal(100, titles);
    }

    [Theory]
    [InlineData(false, -5)]
    [InlineData(true, 5)]
    public async Task SteadyStateHistoryReadsOnlyTheArrClockOverlapAndResolvesLeanImports(bool movie, int skew)
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        const string series = "/tv/Other";
        const string movieFolder = "/movies/Other";
        var file = movie ? movieFolder + "/new.mkv" : series + "/S02E03.mkv";
        fake.AddLibrary(movie ? "/movies" : "/tv", movie ? "movies" : "tvshows");
        fake.Index(movie ? file : series, movie ? "movie" : "series");
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        if (movie) config.SonarrInstances = "[]";
        else config.RadarrInstances = "[]";
        var now = DateTimeOffset.UtcNow;
        var arrNow = now.AddSeconds(skew);
        fake.Files[file] = (100, now.UtcDateTime);
        var history = Enumerable.Range(1, 5000).Select(id => new
        {
            id, date = arrNow.AddSeconds(2 * (id - 5000)), eventType = "grabbed", movieId = 7, seriesId = 7,
        }).ToArray();
        var pages = 0;
        var incremental = 0;
        var importLookups = new List<string>();
        var @event = new Dictionary<string, object>
        {
            ["id"] = 5001, ["date"] = arrNow, ["eventType"] = "downloadFolderImported",
            [movie ? "movieId" : "seriesId"] = 8, ["downloadId"] = "pack",
            ["data"] = new { importedPath = file },
        };
        if (!movie) @event["episodeId"] = 99;
        using var transport = new IntegrationTransport((req, _) =>
        {
            var path = req.RequestUri!.AbsolutePath;
            if (path.EndsWith("/history"))
            {
                pages++;
                return Task.FromResult(IntegrationTransport.Response(HistoryPage(req, history)));
            }
            if (path.EndsWith("/history/since"))
            {
                incremental++;
                var query = QueryHelpers.ParseQuery(req.RequestUri.Query);
                Assert.Equal(arrNow.AddSeconds(-1), DateTimeOffset.Parse(query["date"]!, CultureInfo.InvariantCulture));
                Assert.Equal("false", query[movie ? "includeMovie" : "includeSeries"].ToString());
                if (!movie) Assert.Equal("false", query["includeEpisode"].ToString());
                return Task.FromResult(IntegrationTransport.Response(JsonSerializer.Serialize(new object[] { history[^1], @event })));
            }
            if (path.EndsWith("/queue"))
                return Task.FromResult(IntegrationTransport.Response(movie ? MovieQueue("downloading")
                    : """{"page":1,"totalRecords":1,"records":[{"id":1,"seriesId":7,"episodeId":9,"status":"downloading","size":100,"sizeleft":40,"episode":{"id":9,"seasonNumber":1,"episodeNumber":1}}]}"""));
            if (path.EndsWith("/7"))
                return Task.FromResult(IntegrationTransport.Response(MovieDetails(7)));
            importLookups.Add(path.Split("/api/v3/")[^1]);
            return Task.FromResult(IntegrationTransport.Response(movie ? MovieDetails(8)
                : path.EndsWith("/99") ? """{"id":99,"seriesId":8,"seasonNumber":2,"episodeNumber":3,"tvdbId":123}"""
                : """{"id":8,"tvdbId":43,"path":"/tv/Other"}"""));
        });
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger) { Clock = VirtualClock.Stopped }, new(), bridge, fixture.Logger) { Clock = VirtualClock.Stopped };
        foreach (var second in new[] { 0, 5, 20, 35, 50, 65 })
            await watcher.TickAsync(config, now.AddSeconds(second), default);

        Assert.Equal(4, incremental);
        Assert.Equal(5, pages); // The initial replay spans two ticks at four pages per tick.
        Assert.Equal(movie ? new[] { "movie/8" } : new[] { "series/8", "episode/99" }, importLookups);
        await bridge.TickAsync(now.AddSeconds(60), default);
        var hold = Assert.Single(readiness.Active());
        Assert.Equal(movie ? "movie:tmdb:43" : "tv:tvdb:43", hold.Key);
        if (!movie) Assert.Equal((2, 3), (hold.Season, hold.Episode));
    }

    [Fact]
    public void R4_13_ALiveDownloadIsReadEveryFiveSecondsWhateverThePollInterval()
    {
        // The documented live cadence: the configured interval is clamped to 5-300 s, so it can't go below 5 s.
        foreach (var seconds in Enumerable.Range(0, 1001))
        {
            var config = new Jellyfin.Plugin.JellyfinEnhanced.Configuration.PluginConfiguration { DownloadsPollIntervalSeconds = seconds };
            Assert.Equal(5, ArrProgressConfiguration.LivePollSeconds(ArrProgressConfiguration.PollSeconds(config)));
        }
    }

    [Fact]
    public async Task R4_1_RefusedLeanImportsAreLookedUpOnceWhileTheBridgeIsFull()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        var series = fake.Index("/tv/Show", "series");
        fake.AddLibrary("/tv", "tvshows");
        using var bridge = Create(fixture, fake, out var config, out var readiness);
        config.RadarrInstances = "[]";
        config.DownloadsPollIntervalSeconds = 5;
        // A full bridge refuses every new import.
        for (var id = 1; id <= 500; id++)
            Assert.True(bridge.Enqueue(Import(config, 10_000 + id, $"/elsewhere/{id}.mkv"), Generation(config)));
        var now = DateTimeOffset.UtcNow;
        var grabbed = new { id = 1, date = now.AddSeconds(-20), eventType = "grabbed", seriesId = 7 };
        var imports = Enumerable.Range(1, 20).Select(number => new
        {
            id = 100 + number, date = now.AddSeconds(-10), eventType = "downloadFolderImported", seriesId = 7,
            episodeId = number, downloadId = $"grab{number}", data = new { importedPath = $"/tv/Show/S01E{number:D2}.mkv" },
        }).ToArray();
        var episodeLookups = new List<int>();
        var seriesLookups = 0;
        var queueReads = 0;
        using var transport = new IntegrationTransport((req, _) =>
        {
            var path = req.RequestUri!.AbsolutePath;
            if (path.EndsWith("/queue"))
            {
                queueReads++;
                return Task.FromResult(IntegrationTransport.Response("""{"page":1,"pageSize":1000,"totalRecords":0,"records":[]}"""));
            }
            // Paged reads embed the episode (includeEpisode=true); history/since has the includes off.
            if (path.EndsWith("/history"))
                return Task.FromResult(IntegrationTransport.Response(HistoryPage(req, imports.Select(entry => Embedded(entry, entry.episodeId))
                    .Prepend(JsonSerializer.SerializeToNode(grabbed)!))));
            if (path.EndsWith("/history/since")) return Task.FromResult(IntegrationTransport.Response(HistoryResponse(req, imports)));
            if (path.Contains("/episode/"))
            {
                var number = int.Parse(path.Split('/')[^1], CultureInfo.InvariantCulture);
                episodeLookups.Add(number);
                return Task.FromResult(IntegrationTransport.Response(JsonSerializer.Serialize(new
                {
                    id = number, seriesId = 7, seasonNumber = 1, episodeNumber = number, tvdbId = 1000 + number,
                })));
            }
            seriesLookups++;
            return Task.FromResult(IntegrationTransport.Response("""{"id":7,"tvdbId":42,"path":"/tv/Show"}"""));
        });
        var snapshot = new ArrQueueSnapshot();
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger) { Clock = VirtualClock.Stopped }, snapshot, bridge, fixture.Logger) { Clock = VirtualClock.Stopped };
        for (var second = 0; second <= 60; second += 5)
        {
            // An open grid keeps complete (empty) queue reads going, which prune unused titles.
            snapshot.MarkInterest(now.AddSeconds(second));
            await watcher.TickAsync(config, now.AddSeconds(second), default);
        }

        Assert.True(queueReads >= 10, $"queue reads: {queueReads}");
        Assert.Equal(Enumerable.Range(1, 20), episodeLookups.Order());
        Assert.Equal(1, seriesLookups);

        // Room in the bridge admits every refused import with the numbers already resolved.
        await bridge.TickAsync(now.AddSeconds(61), default);
        foreach (var entry in imports) fake.Files[entry.data.importedPath] = (100, now.UtcDateTime);
        await watcher.TickAsync(config, now.AddSeconds(65), default);
        await bridge.TickAsync(now.AddSeconds(66), default);
        Assert.Equal(20, episodeLookups.Count);
        Assert.Equal(Enumerable.Range(1, 20), readiness.Active().Select(hold => hold.Episode ?? 0).Order());
        Assert.All(readiness.Active(), hold => Assert.Equal(1, hold.Season));
        Assert.Equal(series.Id, fake.Refreshes.Select(call => call.Folder).Distinct().Single());
    }

    [Fact]
    public async Task R4_1_UnresolvableRefusedEpisodeLookupsBackOffThenWaitForANewRecord()
    {
        using var fixture = new CoreFixture();
        var fake = new FakeLibraryAccess();
        using var bridge = Create(fixture, fake, out var config, out _);
        config.RadarrInstances = "[]";
        for (var id = 1; id <= 500; id++)
            Assert.True(bridge.Enqueue(Import(config, 10_000 + id, $"/elsewhere/{id}.mkv"), Generation(config)));
        var now = DateTimeOffset.UtcNow;
        var grabbed = new { id = 1, date = now.AddSeconds(-20), eventType = "grabbed", seriesId = 7 };
        var record = new
        {
            id = 101, date = now.AddSeconds(-10), eventType = "downloadFolderImported", seriesId = 7, episodeId = 5,
            downloadId = "grab", data = new { importedPath = "/tv/Show/S01E05.mkv" },
        };
        var history = new List<object> { record };
        var lookups = new List<int>();
        using var transport = new IntegrationTransport((req, _) =>
        {
            var path = req.RequestUri!.AbsolutePath;
            if (path.EndsWith("/queue"))
                return Task.FromResult(IntegrationTransport.Response("""{"page":1,"pageSize":1000,"totalRecords":0,"records":[]}"""));
            if (path.EndsWith("/history"))
                return Task.FromResult(IntegrationTransport.Response(HistoryPage(req, new[] { JsonSerializer.SerializeToNode(grabbed)!, Embedded(record, 5) })));
            if (path.EndsWith("/history/since")) return Task.FromResult(IntegrationTransport.Response(HistoryResponse(req, history)));
            if (path.Contains("/episode/"))
            {
                lookups.Add(5);
                return Task.FromResult(IntegrationTransport.Response(status: 404));
            }
            return Task.FromResult(IntegrationTransport.Response("""{"id":7,"tvdbId":42,"path":"/tv/Show"}"""));
        });
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger) { Clock = VirtualClock.Stopped }, new(), bridge, fixture.Logger) { Clock = VirtualClock.Stopped };
        var fetchedAt = new List<int>();
        for (var second = 0; second <= 900; second += 5)
        {
            var before = lookups.Count;
            await watcher.TickAsync(config, now.AddSeconds(second), default);
            if (lookups.Count > before) fetchedAt.Add(second);
            if (second == 600)
            {
                // Sonarr reports the file again (a new history record for the same path).
                history.Add(record with { id = 102, date = now.AddSeconds(590) });
            }
        }

        // First read, then one retry after a minute and one after five more; a new record starts over.
        Assert.Equal(new[] { 5, 65, 365, 605, 665 }, fetchedAt);
    }

    [Fact]
    public async Task BackgroundReadGatesAndHistoryCadenceAreIndependentOfQueueInterest()
    {
        using var fixture = new CoreFixture();
        using var bridge = Create(fixture, new FakeLibraryAccess(), out var config, out _);
        config.SonarrInstances = "[]";
        config.ArrArrivalEnabled = config.ArrStatusArtworkProgressEnabled = false;
        var now = DateTimeOffset.UtcNow;
        var queueReads = 0;
        var historyReads = new List<int>();
        string? state = null;
        var second = 0;
        using var transport = new IntegrationTransport((req, _) =>
        {
            var path = req.RequestUri!.AbsolutePath;
            if (path.EndsWith("/queue"))
            {
                queueReads++;
                return Task.FromResult(IntegrationTransport.Response(MovieQueue(state)));
            }
            if (path.Contains("/history"))
            {
                historyReads.Add(second);
                return Task.FromResult(IntegrationTransport.Response(HistoryPage(req, Array.Empty<object>())));
            }
            return Task.FromResult(IntegrationTransport.Response(MovieDetails(7)));
        });
        var snapshot = new ArrQueueSnapshot();
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger) { Clock = VirtualClock.Stopped }, snapshot, bridge, fixture.Logger) { Clock = VirtualClock.Stopped };

        await watcher.TickAsync(config, now, default);
        Assert.Equal(0, transport.Calls);
        config.ArrStatusArtworkProgressEnabled = true;
        await watcher.TickAsync(config, now, default);
        Assert.Equal(1, queueReads);
        Assert.Empty(historyReads);

        config.ArrArrivalEnabled = true;
        snapshot.Wake(now);
        for (; second < 60; second++)
        {
            snapshot.MarkInterest(now.AddSeconds(second));
            await watcher.TickAsync(config, now.AddSeconds(second), default);
        }
        Assert.Equal(new[] { 0 }, historyReads);

        state = "downloading";
        snapshot.Wake(now.AddSeconds(second));
        for (; second <= 120; second++)
        {
            snapshot.MarkInterest(now.AddSeconds(second));
            await watcher.TickAsync(config, now.AddSeconds(second), default);
        }
        Assert.Equal(new[] { 0, 60, 75, 90, 105, 120 }, historyReads);
    }

    internal static string HistoryResponse<T>(HttpRequestMessage request, IEnumerable<T> history)
    {
        if (!request.RequestUri!.AbsolutePath.EndsWith("/since")) return HistoryPage(request, history);
        var query = QueryHelpers.ParseQuery(request.RequestUri.Query);
        var since = DateTimeOffset.Parse(query["date"]!, CultureInfo.InvariantCulture);
        return JsonSerializer.Serialize(history.Select(entry => JsonSerializer.SerializeToElement(entry))
            .Where(entry => entry.GetProperty("date").GetDateTimeOffset() > since));
    }

    internal static string HistoryPage<T>(HttpRequestMessage request, IEnumerable<T> history)
    {
        var query = QueryHelpers.ParseQuery(request.RequestUri!.Query);
        var page = int.Parse(query["page"]!, CultureInfo.InvariantCulture);
        var pageSize = int.Parse(query["pageSize"]!, CultureInfo.InvariantCulture);
        Assert.InRange(pageSize, 1, 200);
        Assert.Equal("date", query["sortKey"].ToString());
        Assert.Equal("descending", query["sortDirection"].ToString());
        var entries = history.Select(entry => JsonSerializer.SerializeToElement(entry))
            .OrderByDescending(entry => entry.GetProperty("date").GetDateTimeOffset()).ToArray();
        return JsonSerializer.Serialize(new { page, pageSize, totalRecords = entries.Length,
            records = entries.Skip((page - 1) * pageSize).Take(pageSize) });
    }

    internal static string MovieDetails(int id) => JsonSerializer.Serialize(new
    {
        id, tmdbId = id == 7 ? 42 : 43, path = id == 7 ? "/movies/Dune" : "/movies/Other", title = "Private title",
    });

    internal static string MovieQueue(string? state, bool matching = true, bool secondMatch = false, bool unrelated = false,
        int? sizeLeft = null)
    {
        if (state == null) return """{"page":1,"pageSize":200,"totalRecords":0,"records":[]}""";
        var rows = new List<object>();
        if (matching) rows.Add(Row(100, 7, "407ABCD"));
        if (secondMatch) rows.Add(Row(101, 7, "407abcd"));
        if (unrelated) rows.Add(Row(102, 8, "42FEDC"));
        return JsonSerializer.Serialize(new { page = 1, pageSize = 200, totalRecords = rows.Count, records = rows });

        object Row(int id, int movieId, string downloadId) => new
        {
            id, movieId, downloadId, title = "Private release",
            status = state switch
            {
                "importPending" or "importing" => "completed",
                "importBlocked" => "warning",
                "warning" or "unknownSize" => "downloading",
                _ => state,
            },
            trackedDownloadState = state is "importPending" or "importing" or "importBlocked" ? state : "downloading",
            trackedDownloadStatus = state is "warning" or "importBlocked" ? "warning" : "ok",
            size = state == "unknownSize" ? 0 : 100,
            sizeleft = sizeLeft ?? (state is "importPending" or "importing" or "importBlocked" ? 0 : 25),
        };
    }

    private static JsonNode Embedded<T>(T record, int number)
    {
        var node = JsonSerializer.SerializeToNode(record)!;
        node["episode"] = new JsonObject { ["id"] = number, ["seasonNumber"] = 1, ["episodeNumber"] = number, ["tvdbId"] = 1000 + number };
        return node;
    }

    private static HistoryRow History(int id, DateTimeOffset at, string file)
        => new(id, "downloadFolderImported", at, 1, new(file), new(42, "/tv/Show"), new(1, id));

    private sealed record HistoryRow(int id, string eventType, DateTimeOffset date, int seriesId,
        HistoryData data, HistorySeries series, HistoryEpisode episode);
    private sealed record HistoryData(string importedPath);
    private sealed record HistorySeries(int tvdbId, string path);
    private sealed record HistoryEpisode(int seasonNumber, int episodeNumber);
}
