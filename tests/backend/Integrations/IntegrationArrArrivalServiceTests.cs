using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Jellyfin.Plugin.JellyfinEnhanced.Services.Acquire;
using Jellyfin.Plugin.JellyfinEnhanced.Services.ArrSearch;
using Microsoft.AspNetCore.WebUtilities;
using static JE.Tests.IntegrationArrBridgeTests;

namespace JE.Tests;

[Collection("Plugin singleton")]
public sealed class IntegrationArrArrivalServiceTests
{
    [Theory]
    [InlineData("downloading", "downloading", "ok", 20d, "pct", 80d)]
    [InlineData("downloading", "downloading", "warning", 20d, "busy", null)]
    [InlineData("warning", "importBlocked", "warning", 0d, "almost", null)]
    [InlineData("completed", "importPending", "ok", 0d, "almost", null)]
    [InlineData("completed", "importing", "ok", 0d, "almost", null)]
    [InlineData("downloading", "downloading", "ok", null, "busy", null)]
    [InlineData("delay", "downloading", "ok", 20d, "busy", null)]
    [InlineData("paused", "downloading", "ok", 20d, "busy", null)]
    [InlineData("downloadClientUnavailable", "downloading", "ok", 20d, "busy", null)]
    [InlineData("failed", "importPending", "warning", 20d, null, null)]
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
        using var transport = new IntegrationTransport((req, _) =>
        {
            if (!req.RequestUri!.AbsolutePath.EndsWith("/history", StringComparison.Ordinal))
                return Task.FromResult(IntegrationTransport.Response("""{"records":[],"totalRecords":0}"""));
            var query = QueryHelpers.ParseQuery(req.RequestUri.Query);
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
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger), queue, bridge, fixture.Logger);
        await watcher.TickAsync(config, now, default);
        await bridge.TickAsync(now, default);
        Assert.Equal(500, Assert.Single(fake.Refreshes).Paths.Length);
        Assert.Equal("/tv/Show/001.mkv", fake.Refreshes[0].Paths[0]);
        Assert.EndsWith(":2", Assert.Single(readiness.Active(), hold => hold.Path.EndsWith("/001.mkv", StringComparison.Ordinal)).Generation);
        Assert.DoesNotContain("/tv/Show/501.mkv", fake.Refreshes[0].Paths);
        Assert.DoesNotContain("/tv/Show/stale.mkv", fake.Refreshes[0].Paths);

        await bridge.TickAsync(now.AddSeconds(2), default);
        await watcher.TickAsync(config, now.AddSeconds(6), default);
        Assert.Equal(new[] { 1, 2, 3, 1, 2, 3 }, requested);
        await bridge.TickAsync(now.AddSeconds(6), default);
        Assert.Equal("/tv/Show/501.mkv", Assert.Single(fake.Refreshes[1].Paths));

        queue.Wake(now.AddSeconds(8));
        await watcher.TickAsync(config, now.AddSeconds(8), default);
        await bridge.TickAsync(now.AddSeconds(8), default);
        Assert.Equal(new[] { 1, 2, 3, 1, 2, 3, 1 }, requested);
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
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger), queue, bridge, fixture.Logger);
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
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger), snapshot, bridge, fixture.Logger);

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
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger), snapshot, bridge, fixture.Logger);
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
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger), snapshot, bridge, fixture.Logger);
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
        using var transport = new IntegrationTransport((req, _) =>
        {
            var path = req.RequestUri!.AbsolutePath;
            if (path.EndsWith("/queue"))
                return Task.FromResult(IntegrationTransport.Response("""{"page":1,"pageSize":1000,"totalRecords":0,"records":[]}"""));
            var query = QueryHelpers.ParseQuery(req.RequestUri.Query);
            if (path.EndsWith("/history/since"))
            {
                var since = DateTimeOffset.Parse(query["date"]!, CultureInfo.InvariantCulture);
                var records = events.Where(entry => entry.date > since).ToArray();
                return Task.FromResult(records.Length > 200
                    ? IntegrationTransport.Response(status: 502)
                    : IntegrationTransport.Response(JsonSerializer.Serialize(records)));
            }
            pages.Add(int.Parse(query["page"]!, CultureInfo.InvariantCulture));
            return Task.FromResult(IntegrationTransport.Response(HistoryPage(req, events)));
        });

        var snapshot = new ArrQueueSnapshot();
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger), snapshot, bridge, fixture.Logger);
        await watcher.TickAsync(config, now, default);
        foreach (var second in new[] { 300, 600 })
        {
            events.Add(first with { id = second, date = now.AddSeconds(second - 10) });
            await watcher.TickAsync(config, now.AddSeconds(second), default);
        }

        var stale = History(601, now.AddSeconds(598), "/tv/Show/stale.mkv");
        var overlap = History(602, now.AddSeconds(599.5), "/tv/Show/overlap.mkv");
        var latest = History(1603, now.AddSeconds(899), "/tv/Show/latest.mkv");
        events.AddRange(Enumerable.Range(603, 1000).Select(id => first with { id = id, date = now.AddSeconds(660) }));
        events.AddRange([stale, overlap, latest]);
        foreach (var entry in new[] { stale, overlap, latest }) fake.Files[entry.data.importedPath] = (100, now.UtcDateTime);

        await watcher.TickAsync(config, now.AddSeconds(900), default);
        Assert.Equal(new[] { 1, 1, 1, 1, 2, 3, 4 }, pages);
        await watcher.TickAsync(config, now.AddSeconds(905), default);
        Assert.Equal(new[] { 1, 1, 1, 1, 2, 3, 4, 5, 6 }, pages);
        await bridge.TickAsync(now.AddSeconds(905), default);
        Assert.Equal(new[] { latest.data.importedPath, overlap.data.importedPath },
            Assert.Single(fake.Refreshes).Paths.Order(StringComparer.Ordinal));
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
        using var watcher = new ArrArrivalService(new ArrHttp(transport, fixture.Logger), snapshot, bridge, fixture.Logger);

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

    private static HistoryRow History(int id, DateTimeOffset at, string file)
        => new(id, "downloadFolderImported", at, 1, new(file), new(42, "/tv/Show"), new(1, id));

    private sealed record HistoryRow(int id, string eventType, DateTimeOffset date, int seriesId,
        HistoryData data, HistorySeries series, HistoryEpisode episode);
    private sealed record HistoryData(string importedPath);
    private sealed record HistorySeries(int tvdbId, string path);
    private sealed record HistoryEpisode(int seasonNumber, int episodeNumber);
}
