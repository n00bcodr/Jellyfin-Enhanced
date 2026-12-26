using System.Net;
using System.Net.Http.Json;
using System.Reflection;
using System.Text.Encodings.Web;
using System.Security.Claims;
using System.Text.Json;
using System.Xml.Serialization;
using Jellyfin.Data;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services.Acquire;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Common.Api;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Moq;
using static JE.Tests.Features.ArrSearch.IntegrationArrArrivalServiceTests;
using static JE.Tests.Features.ArrSearch.IntegrationArrBridgeTests;

namespace JE.Tests.Features.ArrSearch;

[Collection("Plugin singleton")]
public sealed class ApiArrProgressTests : IDisposable
{
    private readonly ApiPluginFixture _fixture = new();
    private readonly ILibraryManager _previousLibrary = BaseItem.LibraryManager;
    private readonly ILogger<BaseItem> _previousLogger = BaseItem.Logger;
    private readonly Mock<ILibraryManager> _manager = new();
    private readonly Mock<IUserManager> _users = new();
    private readonly Mock<ILogger<ArrProgressService>> _progressLogger = new();
    private readonly Dictionary<Guid, BaseItem> _items = [];
    private readonly Folder _root = new() { Id = Guid.NewGuid(), Name = "Private library" };
    private readonly User _viewer = new("tester", "default", "default") { Id = Guid.NewGuid() };
    private readonly ArrQueueSnapshot _queue = new();
    private readonly BridgeImportReadiness _readiness = new();
    private readonly JeArrSearchController _controller;
    private PluginConfiguration Config => _fixture.Plugin.Configuration;

    public ApiArrProgressTests()
    {
        Config.ArrSearchEnabled = true;
        Config.RadarrInstances = JsonSerializer.Serialize(new[] { Instance("radarr") });
        Config.SonarrInstances = JsonSerializer.Serialize(new[] { Instance("sonarr") });
        _progressLogger.Setup(logger => logger.IsEnabled(LogLevel.Debug)).Returns(true);
        _users.Setup(u => u.GetUserById(_viewer.Id)).Returns(_viewer);
        _viewer.SetPermission(PermissionKind.EnableAllFolders, true);
        _manager.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => _items.GetValueOrDefault(id));
        _manager.Setup(l => l.GetItemById(Guid.Empty)).Throws(new ArgumentException("Guid can't be empty", "id"));
        _manager.Setup(l => l.GetCollectionFolders(It.IsAny<BaseItem>())).Returns([_root]);
        _manager.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) =>
            _items.Values.Where(item => query.IncludeItemTypes.Contains(item switch
            {
                Movie => BaseItemKind.Movie,
                Series => BaseItemKind.Series,
                Episode => BaseItemKind.Episode,
                _ => BaseItemKind.Folder,
            }) && (query.ParentIndexNumber == null || item.ParentIndexNumber == query.ParentIndexNumber)).ToList());
        BaseItem.LibraryManager = _manager.Object;
        BaseItem.Logger = NullLogger<BaseItem>.Instance;
        _items[_root.Id] = _root;
        _controller = (JeArrSearchController)ApiAssetTests.Controller(typeof(JeArrSearchController), _fixture.Core,
            new ArrProgressService(_queue, _readiness, _manager.Object, _progressLogger.Object), _users.Object, _manager.Object);
        _controller.HttpContext.User = Principal(true);
    }

    public void Dispose()
    {
        BaseItem.LibraryManager = _previousLibrary;
        BaseItem.Logger = _previousLogger;
        _fixture.Dispose();
    }

    [Fact]
    public void RoutesRequireElevationAndNoStoreAndGateBeforeLibraryWork()
    {
        var type = typeof(JeArrSearchController);
        Assert.Equal(4, type.GetMethods().SelectMany(method => method.GetCustomAttributes<HttpMethodAttribute>(true))
            .Count(route => route.Template?.StartsWith("arr/progress", StringComparison.Ordinal) == true));
        Assert.Equal([null, Policies.RequiresElevation], type.GetCustomAttributes<AuthorizeAttribute>().Select(rule => rule.Policy).Order());
        Assert.True(type.GetCustomAttribute<ResponseCacheAttribute>()?.NoStore);
        Assert.Equal(ResponseCacheLocation.None, type.GetCustomAttribute<ResponseCacheAttribute>()?.Location);
        _controller.HttpContext.User = Principal(false);
        Assert.All(Routes(), result => Assert.IsType<ForbidResult>(result));
        _controller.HttpContext.User = Principal(true);
        Config.ArrSearchEnabled = false;
        Assert.All(Routes(), result => Assert.Equal("disabled", Code(result)));
        Config.ArrSearchEnabled = true;
        Config.ArrStatusArtworkProgressEnabled = false;
        Assert.Equal("disabled", Code(_controller.GetProgress(JsonSerializer.SerializeToElement(new { ids = new[] { Guid.NewGuid() } }))));
        Assert.Equal("gone", Code(_controller.GetItemProgress(Guid.NewGuid().ToString("N"))));
        Assert.Equal(JsonValueKind.Null, Body(_controller.GetArrival(null, null, null)).GetProperty("openItemId").ValueKind);
        Body(_controller.GetProgressRevision());
        Config.ArrArrivalEnabled = false;
        Assert.All(Routes(), result => Assert.Equal("disabled", Code(result)));
        _manager.Verify(l => l.GetItemList(It.IsAny<InternalItemsQuery>()), Times.Never());
    }

    [Fact]
    public async Task HttpRevisionRequiresAdminAndDisabledErrorsRemainNoStore()
    {
        using var app = OpenApp();

        using var client = app.CreateClient();
        const string route = "/JellyfinEnhanced/arr/progress/rev";
        using var anonymous = await client.GetAsync(route);
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
        client.DefaultRequestHeaders.Add("X-Test-Role", "User");
        using var viewer = await client.GetAsync(route);
        Assert.Equal(HttpStatusCode.Forbidden, viewer.StatusCode);
        client.DefaultRequestHeaders.Remove("X-Test-Role");
        client.DefaultRequestHeaders.Add("X-Test-Role", "Administrator");
        using var admin = await client.GetAsync(route);
        Assert.Equal(HttpStatusCode.OK, admin.StatusCode);
        Assert.True(admin.Headers.CacheControl?.NoStore);
        AssertNoTitlesOrPaths(JsonDocument.Parse(await admin.Content.ReadAsStringAsync()).RootElement);
        Config.ArrSearchEnabled = false;
        using var disabled = await client.GetAsync(route);
        Assert.Equal(HttpStatusCode.NotFound, disabled.StatusCode);
        Assert.True(disabled.Headers.CacheControl?.NoStore);
        Assert.Equal("disabled", JsonDocument.Parse(await disabled.Content.ReadAsStringAsync()).RootElement.GetProperty("code").GetString());
        _manager.VerifyNoOtherCalls();
    }

    [Fact]
    public void BatchLimitsAndInaccessibleItemsFollowTheContract()
    {
        var movie = AddMovie("/movies/Dune/main.mkv", _root.Id);
        Assert.IsType<BadRequestObjectResult>(Batch(Enumerable.Range(0, 201).Select(_ => Guid.NewGuid().ToString("N")).ToArray()));
        Assert.IsType<BadRequestObjectResult>(Batch("malformed"));
        Assert.IsType<BadRequestObjectResult>(Batch());
        _controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity(
            [new Claim("Jellyfin-UserId", Guid.NewGuid().ToString()), new Claim(ClaimTypes.Role, "Administrator")], "test"));
        Publish("radarr", new ArrProgressRow(1, 7, 42, null, null, null, null, null, "pct", 35.1, false));
        Assert.Empty(Body(Batch(movie.Id.ToString(), Guid.NewGuid().ToString())).GetProperty("items").EnumerateArray());
        Assert.Equal("gone", Code(_controller.GetItemProgress(movie.Id.ToString())));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task BatchOmitsEpisodeWithoutSeriesOrNumbers(bool lookupThrows)
    {
        var movie = AddMovie("/movies/Dune/main.mkv", _root.Id);
        var orphan = AddOrphanEpisode();
        if (lookupThrows)
            _manager.Setup(l => l.GetItemById(orphan.Id)).Throws(new InvalidOperationException("Item read failed"));

        var series = AddSeries("/tv/Show");
        var season = new Season { Id = Guid.NewGuid(), ParentId = series.Id, SeriesId = series.Id, IndexNumber = 1 };
        _items.Add(season.Id, season);
        Publish("radarr", new ArrProgressRow(1, 7, 42, null, null, null, null, null, "pct", 30, false));
        Publish("sonarr", new ArrProgressRow(1, 6, 42, series.Path, 1, 2, null, null, "pct", 50, false));
        _readiness.Begin(orphan.Path, "sonarr:1", "tv:tvdb:42", 1, 2, 2);

        using var app = OpenApp();
        using var client = AdminClient(app);
        var payload = new { ids = new[] { movie.Id, orphan.Id, season.Id } };
        for (var poll = 0; poll < 2; poll++)
        {
            using var response = await client.PostAsJsonAsync("/JellyfinEnhanced/arr/progress", payload);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var cards = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items");
            Assert.Equal(new[] { movie.Id.ToString("N"), season.Id.ToString("N") },
                cards.EnumerateArray().Select(card => card.GetProperty("id").GetString()));
        }

        var log = Assert.Single(_progressLogger.Invocations, call => call.Method.Name == "Log");
        Assert.Equal(LogLevel.Debug, log.Arguments[0]);
        Assert.Contains(orphan.Id.ToString(), log.Arguments[2]?.ToString());
    }

    [Fact]
    public async Task ItemReturnsReadinessForEpisodeWithoutSeriesOrNumbers()
    {
        var orphan = AddOrphanEpisode();
        using var app = OpenApp();
        using var client = AdminClient(app);
        using var response = await client.GetAsync($"/JellyfinEnhanced/arr/progress/item/{orphan.Id}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var item = await response.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal("episode", item.GetProperty("kind").GetString());
        Assert.True(item.GetProperty("ready").GetBoolean());
        foreach (var property in new[] { "key", "parentId", "readyEpisodes", "progress" })
            Assert.Equal(JsonValueKind.Null, item.GetProperty(property).ValueKind);
    }

    [Fact]
    public void ArrivalWithoutSeriesParentReturnsNoSuccessor()
    {
        var orphan = AddOrphanEpisode();

        Assert.Null(Open(orphan.Id, Guid.Empty, "tv:tvdb:42:s1:e2"));
    }

    [Fact]
    public void EpisodeAndSeasonWithEmptySeriesIdsUseTheirPhysicalSeriesParent()
    {
        var series = AddSeries("/tv/Show");
        var season = new Season { Id = Guid.NewGuid(), ParentId = series.Id, IndexNumber = 1 };
        _items.Add(season.Id, season);
        var episode = AddEpisode(series, 2);
        episode.SeriesId = Guid.Empty;
        episode.ParentId = season.Id;
        var otherSeries = AddSeries("/tv4k/Show");
        AddEpisode(otherSeries, 2);
        Publish("sonarr", new ArrProgressRow(1, 6, 42, series.Path, 1, 2, null, null, "pct", 50, false));

        var grid = Body(Batch(season.Id.ToString(), episode.Id.ToString()));
        Assert.Equal(2, grid.GetProperty("items").GetArrayLength());
        var seasonDetail = Body(_controller.GetItemProgress(season.Id.ToString()));
        Assert.Equal(series.Id.ToString("N"), seasonDetail.GetProperty("parentId").GetString());
        Assert.Equal(1, seasonDetail.GetProperty("readyEpisodes").GetInt32());
        var episodeDetail = Body(_controller.GetItemProgress(episode.Id.ToString()));
        Assert.Equal(series.Id.ToString("N"), episodeDetail.GetProperty("parentId").GetString());
        Assert.Equal("tv:tvdb:42:s1:e2", episodeDetail.GetProperty("key").GetString());
        Assert.Equal(episode.Id.ToString("N"), Open(Guid.NewGuid(), series.Id, "tv:tvdb:42:s1:e2"));
    }

    [Fact]
    public void TwoInstancesWithOverlappingArrIdsRingOnlyTheirPhysicalCopies()
    {
        var hd = AddMovie("/hd/Dune/main.mkv", _root.Id);
        var uhd = AddMovie("/uhd/Dune/main.mkv", _root.Id);
        var original = Instance("radarr");
        var alternate = Instance("radarr4k");
        Config.RadarrInstances = JsonSerializer.Serialize(new[] { original, alternate });
        Publish("radarr", new ArrProgressRow(1, 7, 42, "/hd/Dune", null, null, null, null, "pct", 35.1, false));
        Publish("radarr", alternate.Name, new ArrProgressRow(1, 7, 42, "/uhd/Dune", null, null, null, null, "almost", null, true));
        var reply = Body(Batch(hd.Id.ToString(), uhd.Id.ToString("N")));
        Assert.Equal(2, reply.GetProperty("next").GetInt32());
        var cards = reply.GetProperty("items").EnumerateArray().ToDictionary(card => card.GetProperty("id").GetString()!);
        Assert.Equal("pct", cards[hd.Id.ToString("N")].GetProperty("mode").GetString());
        Assert.Equal(35.1, cards[hd.Id.ToString("N")].GetProperty("pct").GetDouble());
        Assert.Equal("almost", cards[uhd.Id.ToString("N")].GetProperty("mode").GetString());
        Assert.True(cards[uhd.Id.ToString("N")].GetProperty("upgrade").GetBoolean());
        Assert.Equal(JsonValueKind.Null, cards[uhd.Id.ToString("N")].GetProperty("pct").ValueKind);
        AssertNoTitlesOrPaths(reply);

        // An unmapped path cannot disambiguate the copies.
        Publish("radarr", alternate.Name, new ArrProgressRow(1, 7, 42, "/unmapped/Dune", null, null, null, null, "almost", null, true));
        var fallback = Body(Batch(hd.Id.ToString(), uhd.Id.ToString("N"))).GetProperty("items").EnumerateArray().ToArray();
        Assert.Equal(2, fallback.Length);
        Assert.Equal("busy", fallback.Single(card => card.GetProperty("id").GetString() == hd.Id.ToString("N")).GetProperty("mode").GetString());
    }

    [Fact]
    public void MultiEpisodeQueueAndHoldReachTheEpisodeRangeAndExactSeriesRollup()
    {
        var series = AddSeries("/tv/Show");
        var other = AddSeries("/tv4k/Show");
        var season = new Season { Id = Guid.NewGuid(), ParentId = series.Id, SeriesId = series.Id, IndexNumber = 1, Path = series.Path + "/Season 1" };
        _items.Add(season.Id, season);
        var e2 = AddEpisode(series, 2);
        var e3 = AddEpisode(series, 3);
        var e4 = AddEpisode(other, 3);
        Publish("sonarr", new ArrProgressRow(1, 6, 42, series.Path, 1, 2, 3, null, "pct", 51, false));

        var grid = Body(Batch(series.Id.ToString(), season.Id.ToString(), e2.Id.ToString(), e3.Id.ToString(), e4.Id.ToString()));
        Assert.Equal(4, grid.GetProperty("items").GetArrayLength());
        Assert.DoesNotContain(e4.Id.ToString("N"), grid.GetRawText());
        var before = Body(_controller.GetProgressRevision()).GetProperty("rev").GetString();
        _readiness.Begin(e3.Path, "sonarr:1", "tv:tvdb:42", 1, 3, 3);

        var item = Body(_controller.GetItemProgress(e3.Id.ToString()));
        Assert.Equal("tv:tvdb:42:s1:e3", item.GetProperty("key").GetString());
        Assert.Equal(series.Id.ToString("N"), item.GetProperty("parentId").GetString());
        Assert.False(item.GetProperty("ready").GetBoolean());
        Assert.Equal("almost", item.GetProperty("progress").GetProperty("mode").GetString());
        Assert.Equal(2, item.GetProperty("next").GetInt32());
        Assert.NotEqual(before, item.GetProperty("rev").GetString());

        var seriesDetail = Body(_controller.GetItemProgress(series.Id.ToString()));
        Assert.True(seriesDetail.GetProperty("ready").GetBoolean());
        Assert.Equal(1, seriesDetail.GetProperty("readyEpisodes").GetInt32());
        Assert.Equal(JsonValueKind.Null, seriesDetail.GetProperty("parentId").ValueKind);
        Config.ArrStatusArtworkProgressEnabled = false;
        Assert.Equal(JsonValueKind.Null, Body(_controller.GetItemProgress(e3.Id.ToString())).GetProperty("progress").ValueKind);
        AssertNoTitlesOrPaths(item);
        AssertNoTitlesOrPaths(seriesDetail);
    }

    [Fact]
    public void ItemFingerprintChangesWhenSamePathVersionIsReadAgainAndQueueRemovalHasATail()
    {
        var movie = AddMovie("/movies/Dune/main.mkv", _root.Id);
        Publish("radarr", new ArrProgressRow(1, 7, 42, null, null, null, null, null, "pct", 100, true));
        Assert.True(movie.IsVisibleStandalone(_viewer));
        var initial = Body(_controller.GetItemProgress(movie.Id.ToString()));
        Assert.Equal(1, initial.GetProperty("versions").GetInt32());
        movie.DateModified = movie.DateModified.AddSeconds(1);
        movie.Size = 999;
        Publish("radarr");
        var current = Body(_controller.GetItemProgress(movie.Id.ToString()));
        Assert.NotEqual(initial.GetProperty("fp").GetString(), current.GetProperty("fp").GetString());
        Assert.NotEqual(initial.GetProperty("rev").GetString(), current.GetProperty("rev").GetString());
        Assert.Equal(3, current.GetProperty("next").GetInt32());
        Assert.Equal(JsonValueKind.Null, current.GetProperty("progress").ValueKind);
        Assert.True(current.GetProperty("ready").GetBoolean());
        AssertNoTitlesOrPaths(current);
    }

    [Theory]
    [InlineData(null, 30, 30, null)]
    [InlineData("downloading", 5, 3, 5)]
    [InlineData("queued", 30, 30, 30)]
    [InlineData("warning", 30, 30, 30)]
    [InlineData("importBlocked", 30, 30, null)]
    [InlineData("importPending", 2, 3, 2)]
    [InlineData("importing", 2, 3, 2)]
    public async Task ProgressNextReflectsLiveRowsAndRecentModeChanges(string? state, int grid, int revision, int? item)
    {
        Config.SonarrInstances = "[]";
        Config.ArrArrivalEnabled = false;
        Config.DownloadsPollIntervalSeconds = 30;
        var movie = AddMovie("/movies/Dune/main.mkv", _root.Id);
        var other = AddMovie("/movies/Other/other.mkv", _root.Id);
        other.ProviderIds["Tmdb"] = "43";
        var now = DateTimeOffset.UtcNow;
        var currentState = state;
        using var transport = new IntegrationTransport((req, _) => Task.FromResult(IntegrationTransport.Response(
            req.RequestUri!.AbsolutePath.EndsWith("/queue") ? MovieQueue(currentState) : MovieDetails(7))));
        using var bridge = TestBridge(new FakeLibraryAccess());
        using var watcher = new ArrArrivalService(new ArrHttp(transport, _fixture.Core.Logger) { Clock = VirtualClock.Stopped }, _queue, bridge, _fixture.Core.Logger) { Clock = VirtualClock.Stopped };

        await watcher.TickAsync(Config, now, default);
        AssertNext(movie.Id, grid, revision, item);
        Assert.Equal(30, Body(Batch(other.Id.ToString())).GetProperty("next").GetInt32());
        AssertNoTitlesOrPaths(Body(Batch(movie.Id.ToString())));

        if (state != "downloading") return;
        currentState = "queued";
        await watcher.TickAsync(Config, now.AddSeconds(5), default);
        AssertNext(movie.Id, 5, 3, 5); // A changed row remains live for one read even after it stalls.
        await watcher.TickAsync(Config, now.AddSeconds(10), default);
        AssertNext(movie.Id, 30, 30, 30);
        currentState = null;
        await watcher.TickAsync(Config, now.AddSeconds(40), default);
        AssertNext(movie.Id, 30, 30, 3);
    }

    [Theory]
    [InlineData("importBlocked", 0)]
    [InlineData("importPending", 600)]
    public async Task StuckRowsUseNormalNextOnAllProgressRoutes(string state, int elapsed)
    {
        Config.SonarrInstances = "[]";
        Config.ArrArrivalEnabled = false;
        Config.DownloadsPollIntervalSeconds = 30;
        var movie = AddMovie("/movies/Dune/main.mkv", _root.Id);
        if (state == "importBlocked") movie.IsVirtualItem = true;
        var now = DateTimeOffset.UtcNow.AddSeconds(-elapsed);
        using var transport = new IntegrationTransport((req, _) => Task.FromResult(IntegrationTransport.Response(
            req.RequestUri!.AbsolutePath.EndsWith("/queue") ? MovieQueue(state) : MovieDetails(7))));
        using var bridge = TestBridge(new FakeLibraryAccess());
        using var watcher = new ArrArrivalService(new ArrHttp(transport, _fixture.Core.Logger) { Clock = VirtualClock.Stopped }, _queue, bridge, _fixture.Core.Logger) { Clock = VirtualClock.Stopped };
        await watcher.TickAsync(Config, now, default);
        if (elapsed > 0) await watcher.TickAsync(Config, now.AddSeconds(elapsed), default);
        Assert.Equal(state == "importBlocked" ? "warning" : "almost", Body(_controller.GetItemProgress(movie.Id.ToString())).GetProperty("progress").GetProperty("mode").GetString());
        AssertNext(movie.Id, 30, 30, 30);
    }

    [Fact]
    public void RevisionNextTracksRecentWritesAndHoldsEvenWithAnEmptyQueue()
    {
        var movie = AddMovie("/movies/Dune/main.mkv", _root.Id);
        Config.DownloadsPollIntervalSeconds = 30;
        var now = DateTimeOffset.UtcNow;

        _queue.Wake(now);
        AssertNext(movie.Id, 30, 3, null);
        _queue.Wake(now.AddSeconds(-60));
        AssertNext(movie.Id, 30, 30, null);

        _readiness.Begin(movie.Path, "radarr:1", "movie:tmdb:42");
        AssertNext(movie.Id, 2, 3, 2);
        Config.ArrArrivalEnabled = false;
        AssertNext(movie.Id, 30, 30, null);
    }

    [Theory]
    [InlineData(true, false)]
    [InlineData(true, true)]
    [InlineData(false, false)]
    public async Task AdmittedImportHidesItsDownloadInTheSameTickAndForcesAQueueRead(bool hasDownloadId, bool confirmRemoval)
    {
        Config.SonarrInstances = "[]";
        Config.ArrBridgeStableSeconds = 0;
        Config.DownloadsPollIntervalSeconds = 30;
        var movie = AddMovie("/movies/Dune/main.mkv", _root.Id);
        var now = DateTimeOffset.UtcNow;
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/movies", "movies");
        fake.Index(movie.Path, "movie");
        fake.Files[movie.Path] = (20, now.AddMinutes(-1).UtcDateTime);
        fake.ReadBack(movie.Path, now.AddMinutes(-1).UtcDateTime);
        using var bridge = TestBridge(fake);
        var queueReads = 0;
        var historyReads = 0;
        var listed = true;
        var oldRead = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseOldRead = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var transport = new IntegrationTransport(async (req, ct) =>
        {
            var path = req.RequestUri!.AbsolutePath;
            if (path.EndsWith("/queue"))
            {
                var json = MovieQueue("downloading", matching: listed, secondMatch: listed, unrelated: true);
                if (++queueReads == 2)
                {
                    oldRead.SetResult();
                    await releaseOldRead.Task.WaitAsync(ct);
                }
                return IntegrationTransport.Response(json);
            }
            if (path.Contains("/history"))
            {
                if (++historyReads == 1) return IntegrationTransport.Response(HistoryResponse(req, Array.Empty<object>()));
                var record = new Dictionary<string, object>
                {
                    ["id"] = 54, ["movieId"] = 7, ["eventType"] = "downloadFolderImported",
                    ["date"] = now.AddSeconds(14), ["movie"] = new { id = 7, tmdbId = 42, path = "/movies/Dune" },
                    ["data"] = new { importedPath = movie.Path },
                };
                if (hasDownloadId) record["downloadId"] = "407aBcD";
                return IntegrationTransport.Response(HistoryResponse(req, new[] { record }));
            }
            return IntegrationTransport.Response(MovieDetails(path.EndsWith("/7") ? 7 : 8));
        });
        using var watcher = new ArrArrivalService(new ArrHttp(transport, _fixture.Core.Logger) { Clock = VirtualClock.Stopped }, _queue, bridge, _fixture.Core.Logger) { Clock = VirtualClock.Stopped };
        await watcher.TickAsync(Config, now, default);
        var before = Body(_controller.GetItemProgress(movie.Id.ToString()));
        Assert.Equal("busy", before.GetProperty("progress").GetProperty("mode").GetString());

        var importing = watcher.TickAsync(Config, now.AddSeconds(15), default);
        await oldRead.Task.WaitAsync(Until.Hang);
        Assert.Equal(1, historyReads); // Admission waits for the older queue read to finish.
        Assert.Equal(before.GetProperty("rev").GetString(), Body(_controller.GetProgressRevision()).GetProperty("rev").GetString());
        releaseOldRead.SetResult();
        await importing;

        var admitted = Body(_controller.GetItemProgress(movie.Id.ToString()));
        if (hasDownloadId)
        {
            Assert.NotEqual(before.GetProperty("rev").GetString(), admitted.GetProperty("rev").GetString());
            Assert.Equal(JsonValueKind.Null, admitted.GetProperty("progress").ValueKind);
            Assert.Equal(3, admitted.GetProperty("next").GetInt32());
            var remaining = Assert.Single(Assert.Single(_queue.Read(Generation(Config), _readiness, true).Queues).Rows);
            Assert.Equal(102, remaining.Id);
        }
        else
        {
            Assert.Equal(before.GetProperty("rev").GetString(), admitted.GetProperty("rev").GetString());
            Assert.Equal("busy", admitted.GetProperty("progress").GetProperty("mode").GetString());
        }
        Assert.DoesNotContain("407ABCD", admitted.GetRawText(), StringComparison.OrdinalIgnoreCase);

        fake.Files[movie.Path] = (30, now.AddSeconds(15).UtcDateTime);
        await bridge.TickAsync(now.AddSeconds(15), default);
        if (hasDownloadId) AssertNext(movie.Id, 2, 3, 2);
        listed = !confirmRemoval;
        await watcher.TickAsync(Config, now.AddSeconds(16), default);
        Assert.Equal(3, queueReads);
        Assert.Equal(confirmRemoval ? 3 : 2, historyReads);
        if (!hasDownloadId) return;

        fake.ReadBack(movie.Path, now.AddSeconds(16).UtcDateTime);
        await bridge.TickAsync(now.AddSeconds(17), default);
        var ready = Body(_controller.GetItemProgress(movie.Id.ToString()));
        Assert.True(ready.GetProperty("ready").GetBoolean());
        Assert.Equal(JsonValueKind.Null, ready.GetProperty("progress").ValueKind);

        if (confirmRemoval)
        {
            listed = true;
            await watcher.TickAsync(Config, now.AddSeconds(21), default);
        }
        else
        {
            await watcher.TickAsync(Config, now.AddSeconds(134), default);
            Assert.Equal(JsonValueKind.Null, Body(_controller.GetItemProgress(movie.Id.ToString())).GetProperty("progress").ValueKind);
            await watcher.TickAsync(Config, now.AddSeconds(135), default);
        }
        Assert.Equal("busy", Body(_controller.GetItemProgress(movie.Id.ToString())).GetProperty("progress").GetProperty("mode").GetString());
    }

    [Theory]
    [InlineData(1, 1, 1, 1, 101)]
    [InlineData(1, 2, 1, 2, 101)]
    [InlineData(1, 1, null, null, 101)]
    public async Task SonarrPackAdmissionKeepsOtherEpisodesInProgress(
        int importedStart, int importedEnd, int? queuedStart, int? queuedEnd, int tvdb)
    {
        Config.RadarrInstances = "[]";
        Config.ArrBridgeStableSeconds = 0;
        var series = AddSeries("/tv/Show");
        var imported = AddEpisode(series, importedStart);
        var remainingNumber = importedEnd + 1;
        var remaining = AddEpisode(series, remainingNumber);
        var now = DateTimeOffset.UtcNow;
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/tv", "tvshows");
        fake.Index(series.Path, "series");
        using var bridge = TestBridge(fake);
        var queueReads = 0;
        object QueueRow(int id, int? start, int? end, int episodeTvdb) => new
        {
            id, seriesId = 7, downloadId = "sharedPack", status = "completed",
            trackedDownloadState = "importPending", trackedDownloadStatus = "ok", size = 100, sizeleft = 0,
            episode = new { seasonNumber = 1, episodeNumber = start, episodeNumberEnd = end, tvdbId = episodeTvdb },
        };
        var imports = Enumerable.Range(importedStart, importedEnd - importedStart + 1).Select(number => new
        {
            id = number, seriesId = 7, downloadId = "SHAREDPACK", date = now.AddMilliseconds(number),
            eventType = "downloadFolderImported", series = new { tvdbId = 42, path = series.Path },
            episode = new { seasonNumber = 1, episodeNumber = number, tvdbId = 100 + number },
            data = new { importedPath = imported.Path, fileId = "21" },
        }).ToArray();
        using var transport = new IntegrationTransport((req, _) =>
        {
            var path = req.RequestUri!.AbsolutePath;
            if (path.EndsWith("/queue"))
            {
                var records = ++queueReads == 1
                    ? new[] { QueueRow(1, queuedStart, queuedEnd, tvdb), QueueRow(3, remainingNumber, remainingNumber, 100 + remainingNumber) }
                    : new[] { QueueRow(3, remainingNumber, remainingNumber, 100 + remainingNumber) };
                return Task.FromResult(IntegrationTransport.Response(
                    JsonSerializer.Serialize(new { page = 1, pageSize = 1000, totalRecords = records.Length, records })));
            }
            if (path.Contains("/history"))
                return Task.FromResult(IntegrationTransport.Response(HistoryResponse(req, imports)));
            return Task.FromResult(IntegrationTransport.Response("""{"id":7,"tvdbId":42,"path":"/tv/Show"}"""));
        });

        using var watcher = new ArrArrivalService(new ArrHttp(transport, _fixture.Core.Logger) { Clock = VirtualClock.Stopped }, _queue, bridge, _fixture.Core.Logger) { Clock = VirtualClock.Stopped };
        foreach (var second in new[] { 0, 1 })
        {
            await watcher.TickAsync(Config, now.AddSeconds(second), default);
            var row = Assert.Single(Assert.Single(_queue.Read(Generation(Config), _readiness, true).Queues).Rows);
            Assert.Equal(remainingNumber, row.Episode);
            var card = Assert.Single(Body(Batch(imported.Id.ToString(), remaining.Id.ToString())).GetProperty("items").EnumerateArray());
            Assert.Equal(remaining.Id.ToString("N"), card.GetProperty("id").GetString());
            Assert.Equal("almost", card.GetProperty("mode").GetString());
            Assert.Equal("almost", Body(_controller.GetItemProgress(remaining.Id.ToString())).GetProperty("progress").GetProperty("mode").GetString());
        }
        Assert.Equal(2, queueReads);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task MoviePathRefreshKeepsTheOtherPhysicalCopyIdle(bool leavesQueue)
    {
        Config.SonarrInstances = "[]";
        Config.ArrArrivalEnabled = false;
        var hd = AddMovie("/hd/Dune/main.mkv", _root.Id);
        var uhd = AddMovie("/uhd/Dune/main.mkv", _root.Id);
        using var bridge = TestBridge(new FakeLibraryAccess());
        var now = DateTimeOffset.UtcNow;
        var path = "/hd/Dune";
        var listed = true;
        var lookups = 0;
        using var transport = new IntegrationTransport((req, _) =>
        {
            if (req.RequestUri!.AbsolutePath.EndsWith("/queue"))
                return Task.FromResult(IntegrationTransport.Response(MovieQueue(listed ? "downloading" : null, secondMatch: true)));
            lookups++;
            return Task.FromResult(IntegrationTransport.Response(JsonSerializer.Serialize(new { id = 7, tmdbId = 42, path })));
        });
        using var watcher = new ArrArrivalService(new ArrHttp(transport, _fixture.Core.Logger) { Clock = VirtualClock.Stopped }, _queue, bridge, _fixture.Core.Logger) { Clock = VirtualClock.Stopped };
        await watcher.TickAsync(Config, now, default);
        Assert.Equal(1, lookups);
        AssertOnlyHdRings();

        if (leavesQueue)
        {
            listed = false;
            await watcher.TickAsync(Config, now.AddSeconds(30), default);
            Assert.Empty(Body(Batch(hd.Id.ToString(), uhd.Id.ToString())).GetProperty("items").EnumerateArray());
            listed = true;
        }
        path = "/moved/Dune";
        hd.Path = path + "/main.mkv";
        var movedAt = now.AddSeconds(leavesQueue ? 60 : 600);
        _queue.MarkInterest(movedAt);
        await watcher.TickAsync(Config, movedAt, default);
        AssertOnlyHdRings();
        Assert.Equal(2, lookups);

        void AssertOnlyHdRings()
        {
            var item = Assert.Single(Body(Batch(hd.Id.ToString(), uhd.Id.ToString())).GetProperty("items").EnumerateArray());
            Assert.Equal(hd.Id.ToString("N"), item.GetProperty("id").GetString());
        }
    }

    [Fact]
    public async Task ImportedEpisodeStaysHiddenWhileBlockedPackRemainsListed()
    {
        Config.RadarrInstances = "[]";
        var series = AddSeries("/tv/Show");
        var imported = AddEpisode(series, 1, missing: true);
        var blocked = AddEpisode(series, 2, missing: true);
        var now = DateTimeOffset.UtcNow;
        var listed = true;
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/tv", "tvshows");
        fake.Index(series.Path, "series");
        const string file = "/tv/Show/S01E01.mkv";
        fake.Files[file] = (100, now.UtcDateTime);
        using var bridge = TestBridge(fake);
        var history = new[]
        {
            new
            {
                id = 1, seriesId = 7, downloadId = "sharedPack", date = now, eventType = "downloadFolderImported",
                series = new { tvdbId = 42, path = series.Path }, episode = new { seasonNumber = 1, episodeNumber = 1 },
                data = new { importedPath = file },
            },
        };
        using var transport = new IntegrationTransport((req, _) =>
        {
            var path = req.RequestUri!.AbsolutePath;
            if (path.Contains("/history"))
                return Task.FromResult(IntegrationTransport.Response(HistoryResponse(req, history)));
            if (!path.EndsWith("/queue"))
                return Task.FromResult(IntegrationTransport.Response("""{"id":7,"tvdbId":42,"path":"/tv/Show"}"""));
            var records = Enumerable.Range(1, listed ? 2 : 0).Select(id => new
            {
                id, seriesId = 7, downloadId = "sharedPack", status = "warning", trackedDownloadState = "importBlocked",
                trackedDownloadStatus = "warning", size = 100, sizeleft = 0, episode = new { seasonNumber = 1, episodeNumber = id },
            }).ToArray();
            return Task.FromResult(IntegrationTransport.Response(JsonSerializer.Serialize(
                new { page = 1, totalRecords = records.Length, records })));
        });
        using var watcher = new ArrArrivalService(new ArrHttp(transport, _fixture.Core.Logger) { Clock = VirtualClock.Stopped }, _queue, bridge, _fixture.Core.Logger) { Clock = VirtualClock.Stopped };

        foreach (var second in new[] { 0, 121 })
        {
            _queue.Wake(now.AddSeconds(second));
            await watcher.TickAsync(Config, now.AddSeconds(second), default);
            Assert.Empty(Body(Batch(imported.Id.ToString())).GetProperty("items").EnumerateArray());
            Assert.Equal(JsonValueKind.Null, Body(_controller.GetItemProgress(imported.Id.ToString())).GetProperty("progress").ValueKind);
            Assert.Equal("warning", Body(_controller.GetItemProgress(blocked.Id.ToString())).GetProperty("progress").GetProperty("mode").GetString());
        }

        foreach (var second in new[] { 124, 127 })
        {
            listed = second == 127;
            await watcher.TickAsync(Config, now.AddSeconds(second), default);
        }
        Assert.Equal("warning", Body(_controller.GetItemProgress(imported.Id.ToString())).GetProperty("progress").GetProperty("mode").GetString());
    }

    [Fact]
    public async Task ReplayedMissingMovieFileDoesNotHoldItsPlayableReplacement()
    {
        Config.SonarrInstances = "[]";
        Config.ArrBridgeStableSeconds = 0;
        var movie = AddMovie("/movies/Dune/new.mkv", _root.Id);
        var now = DateTimeOffset.UtcNow;
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/movies", "movies");
        fake.Index(movie.Path, "movie");
        fake.PathsByProvider[(true, 42)] = [movie.Path];
        fake.Files[movie.Path] = (100, now.UtcDateTime);
        using var bridge = TestBridge(fake);
        var imports = new[] { "/movies/Dune/old.mkv", movie.Path }.Select((path, index) => new
        {
            id = index + 1, movieId = 7, date = now.AddSeconds(index - 1), eventType = "downloadFolderImported",
            movie = new { tmdbId = 42, path = "/movies/Dune" }, data = new { importedPath = path },
        }).ToArray();
        using var transport = new IntegrationTransport((req, _) => Task.FromResult(IntegrationTransport.Response(
            req.RequestUri!.AbsolutePath.EndsWith("/history") ? HistoryResponse(req, imports) : MovieQueue(null))));
        using var watcher = new ArrArrivalService(new ArrHttp(transport, _fixture.Core.Logger) { Clock = VirtualClock.Stopped }, _queue, bridge, _fixture.Core.Logger) { Clock = VirtualClock.Stopped };
        await watcher.TickAsync(Config, now, default);
        await bridge.TickAsync(now, default);
        Assert.Single(fake.Probes);
        fake.ReadBack(movie.Path, now.UtcDateTime);
        await bridge.TickAsync(now.AddSeconds(2), default);

        Assert.Empty(Body(Batch(movie.Id.ToString())).GetProperty("items").EnumerateArray());
        var details = Body(_controller.GetItemProgress(movie.Id.ToString()));
        Assert.True(details.GetProperty("ready").GetBoolean());
        Assert.Equal(JsonValueKind.Null, details.GetProperty("progress").ValueKind);
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(true, false)]
    [InlineData(false, true)]
    [InlineData(true, true)]
    public void AggregateProgressIsAnUpgradeOnlyWhenAllCoveredEpisodesArePlayable(bool mixed, bool range)
    {
        var series = AddSeries("/tv/Show");
        var season = new Season { Id = Guid.NewGuid(), SeriesId = series.Id, ParentId = series.Id, IndexNumber = 1 };
        _items.Add(season.Id, season);
        var episode = AddEpisode(series, 2);
        episode.ParentId = episode.SeasonId = season.Id;
        AddEpisode(series, 1).ParentId = season.Id;
        AddEpisode(series, 3, missing: mixed).ParentId = season.Id;
        var row = new ArrProgressRow(1, 7, 42, series.Path, 1, 2, range ? 3 : null, null, "pct", 35, false);
        if (mixed && !range)
            Publish("sonarr", row, new ArrProgressRow(2, 7, 42, series.Path, 1, 3, null, null, "pct", 35, false));
        else
            Publish("sonarr", row);

        var cards = Body(Batch(episode.Id.ToString(), season.Id.ToString(), series.Id.ToString()))
            .GetProperty("items").EnumerateArray().ToDictionary(card => card.GetProperty("id").GetString()!);
        Assert.True(cards[episode.Id.ToString("N")].GetProperty("upgrade").GetBoolean());
        foreach (var parent in new BaseItem[] { season, series })
        {
            Assert.Equal(!mixed, cards[parent.Id.ToString("N")].GetProperty("upgrade").GetBoolean());
            Assert.Equal(!mixed, Body(_controller.GetItemProgress(parent.Id.ToString())).GetProperty("progress").GetProperty("upgrade").GetBoolean());
        }
    }

    [Fact]
    public void ProgressDetailsUseScopedEpisodeQueriesWithRestrictedFields()
    {
        var series = AddSeries("/tv/Show");
        var season = new Season { Id = Guid.NewGuid(), SeriesId = series.Id, ParentId = series.Id, IndexNumber = 2 };
        _items.Add(season.Id, season);
        for (var number = 1; number <= 500; number++) AddEpisode(series, number);
        for (var number = 1; number <= 2; number++)
        {
            var episode = AddEpisode(series, number);
            episode.SeasonId = episode.ParentId = season.Id;
            episode.ParentIndexNumber = 2;
        }

        Assert.Equal(2, Body(_controller.GetItemProgress(season.Id.ToString())).GetProperty("readyEpisodes").GetInt32());
        Assert.Equal(502, Body(_controller.GetItemProgress(series.Id.ToString())).GetProperty("readyEpisodes").GetInt32());
        var queries = _manager.Invocations.Where(call => call.Method.Name == nameof(ILibraryManager.GetItemList))
            .Select(call => (InternalItemsQuery)call.Arguments[0])
            .Where(query => query.IncludeItemTypes.Contains(BaseItemKind.Episode)).ToArray();
        Assert.Equal(2, queries.Length);
        Assert.Equal([2, null], queries.Select(query => query.ParentIndexNumber));
        Assert.All(queries, query =>
        {
            // By the key each episode has of its series: by ancestor Jellyfin reads the whole library's ancestor table.
            Assert.Equal(series.PresentationUniqueKey, query.SeriesPresentationUniqueKey);
            Assert.Empty(query.AncestorIds);
            Assert.Empty(query.DtoOptions.Fields);
            Assert.False(query.DtoOptions.EnableImages);
        });
    }

    [Fact]
    public async Task ProgressRoutesKeepLiveRowsBetweenAnUnrelatedSaveAndWatcherTick()
    {
        Config.SonarrInstances = "[]";
        var movie = AddMovie("/movies/Dune/main.mkv", _root.Id);
        using var bridge = TestBridge(new FakeLibraryAccess());
        var fail = false;
        var listed = true;
        using var transport = new IntegrationTransport((req, _) => Task.FromResult(fail ? IntegrationTransport.Response(status: 503) : IntegrationTransport.Response(
            req.RequestUri!.AbsolutePath.EndsWith("/queue") ? MovieQueue(listed ? "downloading" : null)
                : req.RequestUri.AbsolutePath.EndsWith("/7") ? MovieDetails(7) : HistoryResponse(req, Array.Empty<object>()))));
        using var watcher = new ArrArrivalService(new ArrHttp(transport, _fixture.Core.Logger) { Clock = VirtualClock.Stopped }, _queue, bridge, _fixture.Core.Logger) { Clock = VirtualClock.Stopped };
        var now = DateTimeOffset.UtcNow;
        await watcher.TickAsync(Config, now, default);

        ArrInstanceConfiguration.Invalidate();
        AssertLiveProgress();
        var instance = Config.GetEnabledRadarrInstances().Single();
        instance.PathMappings = "/movies|/other";
        Config.RadarrInstances = JsonSerializer.Serialize(new[] { instance });
        ArrInstanceConfiguration.Invalidate();
        fail = true;
        await watcher.TickAsync(Config, now.AddSeconds(1), default);
        AssertLiveProgress();

        listed = fail = false;
        await watcher.TickAsync(Config, now.AddSeconds(7), default);
        Assert.Empty(Body(Batch(movie.Id.ToString())).GetProperty("items").EnumerateArray());

        void AssertLiveProgress()
        {
            var card = Assert.Single(Body(Batch(movie.Id.ToString())).GetProperty("items").EnumerateArray());
            Assert.Equal(75, card.GetProperty("pct").GetDouble());
            Assert.Equal(3, Body(_controller.GetProgressRevision()).GetProperty("next").GetInt32());
            Assert.Equal(75, Body(_controller.GetItemProgress(movie.Id.ToString())).GetProperty("progress").GetProperty("pct").GetDouble());
        }
    }

    [Theory]
    [InlineData(true, null)]
    [InlineData(true, 0)] // an end that an information file got wrong
    [InlineData(false, null)]
    public async Task EpisodeUpgradeRemainsAnUpgradeThroughTheReadinessHold(bool upgrade, int? end)
    {
        Config.RadarrInstances = "[]";
        var series = AddSeries("/tv/Show");
        var season = AddSeason(series, 1);
        AddEpisode(series, 1);
        var episode = AddEpisode(series, 2, missing: !upgrade);
        episode.IndexNumberEnd = end;
        const string file = "/tv/Show/S01E02.mkv";
        var now = DateTimeOffset.UtcNow;
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/tv", "tvshows");
        fake.Index(series.Path, "series");
        if (upgrade) fake.Index(file, "episode");
        fake.Files[file] = (100, now.UtcDateTime);
        fake.Discover = (_, _) =>
        {
            fake.Index(file, "episode");
            episode.Path = file;
            episode.IsVirtualItem = false;
        };
        using var bridge = TestBridge(fake);
        var imported = false;
        using var transport = new IntegrationTransport((req, _) =>
        {
            var path = req.RequestUri!.AbsolutePath;
            if (path.Contains("/series/")) return Task.FromResult(IntegrationTransport.Response(SeriesDetails()));
            if (path.EndsWith("/queue")) return Task.FromResult(IntegrationTransport.Response(SeriesQueue("pack", "importPending", 2)));
            var history = new[]
            {
                new
                {
                    id = 1, seriesId = 7, downloadId = "pack", date = now.AddSeconds(4), eventType = "downloadFolderImported",
                    series = new { tvdbId = 42, path = series.Path }, episode = new { seasonNumber = 1, episodeNumber = 2 },
                    data = new { importedPath = file },
                },
            };
            return Task.FromResult(IntegrationTransport.Response(HistoryResponse(req, imported ? history : history.Take(0))));
        });
        using var watcher = new ArrArrivalService(new ArrHttp(transport, _fixture.Core.Logger) { Clock = VirtualClock.Stopped }, _queue, bridge, _fixture.Core.Logger) { Clock = VirtualClock.Stopped };

        await watcher.TickAsync(Config, now, default);
        AssertUpgrading();
        imported = true;
        await watcher.TickAsync(Config, now.AddSeconds(5), default);
        await bridge.TickAsync(now.AddSeconds(5), default);
        await bridge.TickAsync(now.AddSeconds(9), default);
        Assert.NotNull(episode.Path);
        Assert.Single(_readiness.Active());
        Assert.Empty(Assert.Single(_queue.Read(Generation(Config), _readiness, true).Queues).Rows);
        AssertUpgrading();

        void AssertUpgrading()
        {
            var cards = Body(Batch(season.Id.ToString(), series.Id.ToString())).GetProperty("items").EnumerateArray().ToArray();
            Assert.Equal(2, cards.Length);
            Assert.All(cards, card => Assert.Equal(upgrade, card.GetProperty("upgrade").GetBoolean()));
            foreach (var item in new BaseItem[] { season, series })
                Assert.Equal(upgrade, Body(_controller.GetItemProgress(item.Id.ToString())).GetProperty("progress").GetProperty("upgrade").GetBoolean());
        }
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task R4_2_RenamedUpgradeAndNewEpisodeKeepTheirUpgradeFlagThroughTheHold(bool upgrade)
    {
        Config.RadarrInstances = "[]";
        var series = AddSeries("/tv/Show");
        var season = AddSeason(series, 1);
        AddEpisode(series, 1);
        var old = AddEpisode(series, 2, missing: !upgrade);
        if (upgrade) old.Path = "/tv/Show/S01E02 WEBDL-1080p.mkv";
        // Sonarr's default naming includes the quality, so an upgrade usually gets a new file name.
        const string file = "/tv/Show/S01E02 Bluray-2160p.mkv";
        var now = DateTimeOffset.UtcNow;
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/tv", "tvshows");
        var folder = fake.Index(series.Path, "series");
        if (upgrade) fake.Index(old.Path!, "episode");
        fake.PlayableEpisodes = (id, number, first, last) => id == folder.Id && Enumerable.Range(first, last - first + 1)
            .All(episode => _items.Values.OfType<Episode>().Any(item => item.ParentIndexNumber == number
                && item.IndexNumber == episode && !item.IsVirtualItem && item.Path != null));
        fake.Files[file] = (100, now.UtcDateTime);
        TestEpisode? created = null;
        fake.Discover = (_, _) =>
        {
            // Validation drops the episode whose file Sonarr deleted and adds E02 at the new path. A missing
            // episode's virtual twin stays until the bridge has read the new one.
            if (upgrade) _items.Remove(old.Id);
            fake.Index(file, "episode");
            created = AddEpisode(series, 2);
            created.Path = file;
        };
        using var bridge = TestBridge(fake);
        var imported = false;
        using var transport = new IntegrationTransport((req, _) =>
        {
            var path = req.RequestUri!.AbsolutePath;
            if (path.Contains("/series/")) return Task.FromResult(IntegrationTransport.Response(SeriesDetails()));
            if (path.EndsWith("/queue")) return Task.FromResult(IntegrationTransport.Response(SeriesQueue("pack", "importPending", 2)));
            var history = new[]
            {
                new
                {
                    id = 1, seriesId = 7, downloadId = "pack", date = now.AddSeconds(4), eventType = "downloadFolderImported",
                    series = new { tvdbId = 42, path = series.Path }, episode = new { seasonNumber = 1, episodeNumber = 2 },
                    data = new { importedPath = file },
                },
            };
            return Task.FromResult(IntegrationTransport.Response(HistoryResponse(req, imported ? history : history.Take(0))));
        });
        using var watcher = new ArrArrivalService(new ArrHttp(transport, _fixture.Core.Logger) { Clock = VirtualClock.Stopped }, _queue, bridge, _fixture.Core.Logger) { Clock = VirtualClock.Stopped };

        await watcher.TickAsync(Config, now, default);
        imported = true;
        await watcher.TickAsync(Config, now.AddSeconds(5), default);
        await bridge.TickAsync(now.AddSeconds(5), default);
        await bridge.TickAsync(now.AddSeconds(9), default);
        Assert.NotNull(created);
        Assert.Single(_readiness.Active());
        Assert.Equal(upgrade, !_items.ContainsKey(old.Id));

        var cards = Body(Batch(season.Id.ToString(), series.Id.ToString(), created.Id.ToString())).GetProperty("items")
            .EnumerateArray().ToArray();
        Assert.Equal(3, cards.Length);
        Assert.All(cards, card => Assert.Equal(upgrade, card.GetProperty("upgrade").GetBoolean()));
        foreach (var item in new BaseItem[] { season, series, created })
            Assert.Equal(upgrade, Body(_controller.GetItemProgress(item.Id.ToString())).GetProperty("progress").GetProperty("upgrade").GetBoolean());
    }

    [Fact]
    public async Task DisappearedFileStopsHoldingItsPlayableReplacementAfterTheGracePeriod()
    {
        Config.RadarrInstances = "[]";
        var series = AddSeries("/tv/Show");
        var replacement = AddEpisode(series, 2);
        var now = DateTimeOffset.UtcNow;
        var fake = new FakeLibraryAccess();
        fake.AddLibrary("/tv", "tvshows");
        fake.Index(series.Path, "series");
        const string file = "/tv/Show/old.mkv";
        fake.Files[file] = (100, now.UtcDateTime);
        using var bridge = TestBridge(fake);
        Assert.True(bridge.Enqueue(Import(Config, 1, file) with { Episode = 2 }, Generation(Config)));
        await bridge.TickAsync(now, default);
        Assert.Single(_readiness.Active());

        fake.Files.Remove(file);
        fake.Index(replacement.Path, "episode");
        fake.Files[replacement.Path] = (100, now.UtcDateTime);
        await bridge.TickAsync(now.AddSeconds(4), default);
        await bridge.TickAsync(now.AddSeconds(60), default);
        Assert.False(Body(_controller.GetItemProgress(replacement.Id.ToString())).GetProperty("ready").GetBoolean());
        await bridge.TickAsync(now.AddSeconds(125), default);
        Assert.Empty(_readiness.Active());
        var details = Body(_controller.GetItemProgress(replacement.Id.ToString()));
        Assert.True(details.GetProperty("ready").GetBoolean());
        Assert.Equal(JsonValueKind.Null, details.GetProperty("progress").ValueKind);
    }

    [Fact]
    public void SeriesCardsReadOnlyTheSeasonsCoveredByProgress()
    {
        var ids = new List<string>();
        for (var id = 1; id <= 10; id++)
        {
            var series = AddSeries($"/tv/Show {id}");
            series.ProviderIds["Tvdb"] = (42 + id).ToString();
            ids.Add(series.Id.ToString());
            for (var season = 1; season <= 10; season++)
            {
                for (var number = 1; number <= 20; number++)
                    AddEpisode(series, number).ParentIndexNumber = season;
            }
        }
        Publish("sonarr", ids.Select((id, index) => new ArrProgressRow(index + 1, index + 1, 43 + index,
            _items[Guid.Parse(id)].Path, 3, 2, null, null, "pct", 40, false)).ToArray());

        var cards = Body(Batch(ids.ToArray())).GetProperty("items").EnumerateArray().ToArray();
        Assert.Equal(10, cards.Length);
        Assert.All(cards, card => Assert.True(card.GetProperty("upgrade").GetBoolean()));
        var queries = _manager.Invocations.Where(call => call.Method.Name == nameof(ILibraryManager.GetItemList))
            .Select(call => (InternalItemsQuery)call.Arguments[0])
            .Where(query => query.IncludeItemTypes.Contains(BaseItemKind.Episode)).ToArray();
        Assert.Equal(10, queries.Length);
        Assert.All(queries, query =>
        {
            Assert.Equal(3, query.ParentIndexNumber);
            Assert.NotNull(query.SeriesPresentationUniqueKey);
            Assert.Empty(query.AncestorIds);
        });
    }

    [Theory]
    [InlineData(1, true, "pct")]
    [InlineData(2, true, "pct")]
    [InlineData(2, false, "busy")]
    public void R4_7_AHeldEpisodeDoesNotHideAnotherEpisodesDownloadPercentage(int rows, bool sameDownload, string mode)
    {
        Config.RadarrInstances = "[]";
        var series = AddSeries("/tv/Show");
        var season = AddSeason(series, 1);
        var held = AddEpisode(series, 1);
        var downloading = AddEpisode(series, 2, missing: true);
        // E01 was just imported and Jellyfin is still reading it.
        _readiness.Begin(held.Path!, "sonarr:1", "tv:tvdb:42", 1, 1, 1);
        _readiness.Attach(held.Path!, "sonarr:1", held.Id);
        Publish("sonarr", Enumerable.Range(0, rows).Select(index => new ArrProgressRow(10 + index, 7, 42, series.Path, 1, 2 + index,
            null, null, "pct", 40, false) { DownloadId = sameDownload || index == 0 ? "pack" : "single", Live = true }).ToArray());

        var cards = Body(Batch(season.Id.ToString(), series.Id.ToString(), held.Id.ToString(), downloading.Id.ToString()))
            .GetProperty("items").EnumerateArray().ToDictionary(card => card.GetProperty("id").GetString()!);
        foreach (var item in new BaseItem[] { season, series })
        {
            AssertProgress(cards[item.Id.ToString("N")], mode);
            AssertProgress(Body(_controller.GetItemProgress(item.Id.ToString())).GetProperty("progress"), mode);
        }
        // The hold still covers its own episode, and the other episode shows its own download.
        AssertProgress(cards[held.Id.ToString("N")], "almost");
        AssertProgress(cards[downloading.Id.ToString("N")], "pct");

        static void AssertProgress(JsonElement progress, string expected)
        {
            Assert.Equal(expected, progress.GetProperty("mode").GetString());
            if (expected == "pct") Assert.Equal(40, progress.GetProperty("pct").GetDouble());
            else Assert.Equal(JsonValueKind.Null, progress.GetProperty("pct").ValueKind);
        }
    }

    [Fact]
    public void R4_3_SeriesCardsQueryOnlyTheQueuedSeasonForMissingEpisodes()
    {
        var series = AddSeries("/tv/Show");
        AddSeason(series, 3);
        AddEpisode(series, 1);
        // A new season pack: Sonarr's queue rows carry the episode's TVDB id (includeEpisode=true).
        Publish("sonarr", Enumerable.Range(1, 10).Select(number => new ArrProgressRow(number, 7, 42, series.Path, 3, number,
            null, 9000 + number, "pct", 40, false) { DownloadId = "pack" }).ToArray());

        var card = Assert.Single(Body(Batch(series.Id.ToString())).GetProperty("items").EnumerateArray());
        Assert.False(card.GetProperty("upgrade").GetBoolean());
        Assert.Equal("pct", card.GetProperty("mode").GetString());
        var queries = _manager.Invocations.Where(call => call.Method.Name == nameof(ILibraryManager.GetItemList))
            .Select(call => (InternalItemsQuery)call.Arguments[0])
            .Where(query => query.IncludeItemTypes.Contains(BaseItemKind.Episode)).ToArray();
        var query = Assert.Single(queries);
        Assert.Equal(3, query.ParentIndexNumber);
        Assert.Null(query.HasAnyProviderId);
    }

    [Fact]
    public void R4_3_UnnumberedRowsShareOneProviderLookupPerSeries()
    {
        var series = AddSeries("/tv/Show");
        var playable = AddEpisode(series, 4);
        playable.ProviderIds["Tvdb"] = "9004";
        Publish("sonarr", Enumerable.Range(1, 5).Select(number => new ArrProgressRow(number, 7, 42, series.Path, null, null,
            null, 9000 + number, "pct", 40, false)).ToArray());

        Assert.Single(Body(Batch(series.Id.ToString())).GetProperty("items").EnumerateArray());
        var queries = _manager.Invocations.Where(call => call.Method.Name == nameof(ILibraryManager.GetItemList))
            .Select(call => (InternalItemsQuery)call.Arguments[0])
            .Where(query => query.IncludeItemTypes.Contains(BaseItemKind.Episode)).ToArray();
        Assert.InRange(queries.Length, 0, 1);
    }

    [Fact]
    public void R5_3_ASeriesCardFindsAPlayableEpisodeSonarrNumbersDifferentlyByItsTvdbId()
    {
        Config.RadarrInstances = "[]";
        var series = AddSeries("/tv/Show");
        // Jellyfin indexed the file as S01E25 (absolute numbering, no season 2); Sonarr upgrades it as S02E01.
        var playable = AddEpisode(series, 25);
        playable.ProviderIds["Tvdb"] = "9025";
        Publish("sonarr", new ArrProgressRow(1, 7, 42, series.Path, 2, 1, null, 9025, "pct", 40, false));

        Assert.True(Body(_controller.GetItemProgress(series.Id.ToString())).GetProperty("progress").GetProperty("upgrade").GetBoolean());
        _manager.Invocations.Clear();
        var card = Assert.Single(Body(Batch(series.Id.ToString())).GetProperty("items").EnumerateArray());
        Assert.True(card.GetProperty("upgrade").GetBoolean());
        // One season query, then one series-wide provider-id lookup for the row the season did not find.
        var queries = EpisodeQueries();
        Assert.True(Body(Batch(playable.Id.ToString())).GetProperty("items")[0].GetProperty("upgrade").GetBoolean());
        Assert.Equal(2, queries.Length);
        Assert.Equal(2, queries[0].ParentIndexNumber);
        Assert.Null(queries[1].ParentIndexNumber);
        Assert.Equal("9025", queries[1].HasAnyProviderId?["Tvdb"]);
    }

    [Fact]
    public void R5_3_SeveralMisnumberedRowsShareOneProviderLookupPerCard()
    {
        Config.RadarrInstances = "[]";
        var series = AddSeries("/tv/Show");
        for (var number = 25; number <= 27; number++)
            AddEpisode(series, number).ProviderIds["Tvdb"] = (9000 + number).ToString(System.Globalization.CultureInfo.InvariantCulture);
        // Separate upgrade grabs, numbered by Sonarr in seasons 2 and 3.
        Publish("sonarr",
            new ArrProgressRow(1, 7, 42, series.Path, 2, 1, null, 9025, "pct", 40, false) { DownloadId = "a" },
            new ArrProgressRow(2, 7, 42, series.Path, 2, 2, null, 9026, "pct", 40, false) { DownloadId = "b" },
            new ArrProgressRow(3, 7, 42, series.Path, 3, 1, null, 9027, "pct", 40, false) { DownloadId = "c" });

        var card = Assert.Single(Body(Batch(series.Id.ToString())).GetProperty("items").EnumerateArray());
        Assert.True(card.GetProperty("upgrade").GetBoolean());
        var queries = EpisodeQueries();
        Assert.Equal(new int?[] { 2, 3, null }, queries.Select(query => query.ParentIndexNumber));
        Assert.Null(queries[2].HasAnyProviderId);
    }

    [Fact]
    public void R5_3_AMissingEpisodeStillDimsTheSeriesCardAfterTheProviderLookup()
    {
        Config.RadarrInstances = "[]";
        var series = AddSeries("/tv/Show");
        AddEpisode(series, 1).ProviderIds["Tvdb"] = "9001";
        Publish("sonarr", new ArrProgressRow(1, 7, 42, series.Path, 1, 2, null, 9002, "pct", 40, false));

        var card = Assert.Single(Body(Batch(series.Id.ToString())).GetProperty("items").EnumerateArray());
        Assert.False(card.GetProperty("upgrade").GetBoolean());
        Assert.Equal(2, EpisodeQueries().Length);
    }

    [Theory]
    [InlineData("folder")]
    [InlineData("boxset")]
    [InlineData("album")]
    [InlineData("artist")]
    [InlineData("playlist")]
    [InlineData("video")]
    [InlineData("person")]
    public void R5_4_AVisibleItemOfAnUntrackedKindAnswersAnEmptyReadWithoutRenewingQueueInterest(string kind)
    {
        BaseItem item = kind switch
        {
            "folder" => new Folder(),
            "boxset" => new MediaBrowser.Controller.Entities.Movies.BoxSet(),
            "album" => new MediaBrowser.Controller.Entities.Audio.MusicAlbum(),
            "artist" => new MediaBrowser.Controller.Entities.Audio.MusicArtist(),
            "playlist" => new MediaBrowser.Controller.Playlists.Playlist(),
            "video" => new TestVideo { Path = "/home/Clip.mkv" },
            _ => new Person(),
        };
        item.Id = Guid.NewGuid();
        item.Name = "Private title";
        item.ParentId = _root.Id;
        _items.Add(item.Id, item);
        var now = DateTimeOffset.UtcNow;
        Assert.False(_queue.HasInterest(now));

        var result = _controller.GetItemProgress(item.Id.ToString("N"));

        // Looking at a person or collection keeps the watcher's slow queue cadence.
        Assert.False(_queue.HasInterest(DateTimeOffset.UtcNow));
        var read = Body(result);
        Assert.Equal(item.Id.ToString("N"), read.GetProperty("id").GetString());
        foreach (var empty in new[] { "kind", "key", "parentId", "readyEpisodes", "progress", "next" })
            Assert.Equal(JsonValueKind.Null, read.GetProperty(empty).ValueKind);
        Assert.False(read.GetProperty("ready").GetBoolean());
        Assert.Equal(0, read.GetProperty("versions").GetInt32());
        Assert.Equal(JsonValueKind.String, read.GetProperty("rev").ValueKind);
        AssertNoTitlesOrPaths(read);
    }

    private InternalItemsQuery[] EpisodeQueries() => _manager.Invocations
        .Where(call => call.Method.Name == nameof(ILibraryManager.GetItemList))
        .Select(call => (InternalItemsQuery)call.Arguments[0])
        .Where(query => query.IncludeItemTypes.Contains(BaseItemKind.Episode)).ToArray();

    [Theory]
    [InlineData(true, false, "pct")]
    [InlineData(false, false, "busy")]
    [InlineData(true, true, "busy")]
    public async Task SonarrPackSharesItsPercentageAcrossSeriesSeasonAndMultiEpisodeItems(
        bool sameDownload, bool unknownSize, string mode)
    {
        Config.RadarrInstances = "[]";
        var series = AddSeries("/tv/Show");
        var season = AddSeason(series, 1);
        var episode = AddEpisode(series, 1);
        episode.IndexNumberEnd = 2;
        using var bridge = TestBridge(new FakeLibraryAccess());
        using var transport = new IntegrationTransport((req, _) =>
        {
            var path = req.RequestUri!.AbsolutePath;
            if (path.Contains("/series/")) return Task.FromResult(IntegrationTransport.Response(SeriesDetails()));
            if (path.Contains("/history")) return Task.FromResult(IntegrationTransport.Response(HistoryResponse(req, Array.Empty<object>())));
            var records = new[] { 1, 2 }.Select(id => new
            {
                id, seriesId = 7, downloadId = sameDownload || id == 1 ? "pack" : "separate", status = "downloading",
                trackedDownloadState = "downloading", trackedDownloadStatus = "ok",
                size = unknownSize ? 0 : 100, sizeleft = 60, episode = new { seasonNumber = 1, episodeNumber = id },
            });
            return Task.FromResult(IntegrationTransport.Response(JsonSerializer.Serialize(new { page = 1, totalRecords = 2, records })));
        });
        using var watcher = new ArrArrivalService(new ArrHttp(transport, _fixture.Core.Logger) { Clock = VirtualClock.Stopped }, _queue, bridge, _fixture.Core.Logger) { Clock = VirtualClock.Stopped };
        await watcher.TickAsync(Config, DateTimeOffset.UtcNow, default);
        var cards = Body(Batch(series.Id.ToString(), season.Id.ToString(), episode.Id.ToString())).GetProperty("items").EnumerateArray().ToArray();
        Assert.Equal(3, cards.Length);
        Assert.All(cards, AssertProgress);
        foreach (var item in new BaseItem[] { series, season, episode })
            AssertProgress(Body(_controller.GetItemProgress(item.Id.ToString())).GetProperty("progress"));

        void AssertProgress(JsonElement progress)
        {
            Assert.Equal(mode, progress.GetProperty("mode").GetString());
            var pct = progress.GetProperty("pct");
            if (mode == "pct") Assert.Equal(40, pct.GetDouble());
            else Assert.Equal(JsonValueKind.Null, pct.ValueKind);
        }
    }

    [Theory]
    [InlineData("warning", "importBlocked")]
    [InlineData("importBlocked", "downloading")]
    [InlineData("warning", "importPending")]
    [InlineData("warning", "downloading")]
    [InlineData("completed", "downloading")]
    public async Task ImportBlockedRowsShowOnlyForTheMissingEpisodesTheyCover(string status, string state)
    {
        Config.RadarrInstances = "[]";
        var series = AddSeries("/tv/Show");
        var season = AddSeason(series, 1);
        var existing = AddEpisode(series, 1);
        var missing = AddEpisode(series, 2, missing: true);
        var now = DateTimeOffset.UtcNow;
        var queue = SeriesQueue("pack", state, 1, status, warning: true);
        using var bridge = TestBridge(new FakeLibraryAccess());
        using var transport = new IntegrationTransport((req, _) => Task.FromResult(IntegrationTransport.Response(
            req.RequestUri!.AbsolutePath.EndsWith("/queue") ? queue : req.RequestUri.AbsolutePath.Contains("/series/")
                ? SeriesDetails() : HistoryResponse(req, Array.Empty<object>()))));
        using var watcher = new ArrArrivalService(new ArrHttp(transport, _fixture.Core.Logger) { Clock = VirtualClock.Stopped }, _queue, bridge, _fixture.Core.Logger) { Clock = VirtualClock.Stopped };
        await watcher.TickAsync(Config, now, default);
        Assert.Empty(Body(Batch(existing.Id.ToString(), season.Id.ToString(), series.Id.ToString())).GetProperty("items").EnumerateArray());
        Assert.Equal(JsonValueKind.Null, Body(_controller.GetItemProgress(existing.Id.ToString())).GetProperty("progress").ValueKind);

        queue = SeriesQueue("pack", state, 2, status, warning: true);
        _queue.Wake(now.AddSeconds(3));
        await watcher.TickAsync(Config, now.AddSeconds(3), default);
        var cards = Body(Batch(missing.Id.ToString(), season.Id.ToString(), series.Id.ToString())).GetProperty("items").EnumerateArray().ToArray();
        Assert.Equal(3, cards.Length);
        Assert.All(cards, card => Assert.Equal("warning", card.GetProperty("mode").GetString()));
    }

    [Theory]
    [InlineData("delayed,delayed", false, "delayed")]
    [InlineData("delayed,paused", false, "paused")]
    [InlineData("paused,unavailable", false, "unavailable")]
    [InlineData("unavailable,warning", false, "warning")]
    [InlineData("delayed,queued", false, "delayed")]
    [InlineData("queued,queued", false, "busy")]
    [InlineData("warning,busy", false, "busy")]
    [InlineData("delayed", true, "almost")]
    [InlineData("delayed,paused", true, "almost")]
    [InlineData("delayed,busy", true, "busy")]
    public void WaitingDownloadsSayWhyTheyWait(string modes, bool held, string expected)
    {
        Config.SonarrInstances = "[]";
        var movie = AddMovie("/movies/Dune/Dune.mkv", _root.Id);
        if (held)
        {
            _readiness.Begin(movie.Path!, "radarr:1", "movie:tmdb:42");
            _readiness.Attach(movie.Path!, "radarr:1", movie.Id);
        }

        Publish("radarr", modes.Split(',').Select((mode, index) => new ArrProgressRow(10 + index, 7, 42, "/movies/Dune",
            null, null, null, null, mode == "queued" ? "busy" : mode, null, false) { Queued = mode == "queued" }).ToArray());

        Assert.Equal(expected, Body(_controller.GetItemProgress(movie.Id.ToString())).GetProperty("progress").GetProperty("mode").GetString());
    }

    private Season AddSeason(Series series, int number)
    {
        var season = new Season { Id = Guid.NewGuid(), SeriesId = series.Id, ParentId = series.Id, IndexNumber = number };
        _items.Add(season.Id, season);
        return season;
    }

    private static string SeriesDetails() => """{"id":7,"tvdbId":42,"path":"/tv/Show"}""";

    private static string SeriesQueue(string downloadId, string state, int number, string status = "completed", bool warning = false)
        => JsonSerializer.Serialize(new
        {
            page = 1, totalRecords = 1, records = new[]
            {
                new
                {
                    id = 1, seriesId = 7, downloadId, status, trackedDownloadState = state,
                    trackedDownloadStatus = warning ? "warning" : "ok", size = 100, sizeleft = 0,
                    episode = new { seasonNumber = 1, episodeNumber = number },
                    statusMessages = warning ? new[] { new { title = "Release", messages = new[] { "Not an upgrade for existing episode file(s)" } } } : [],
                },
            },
        });

    private JellyfinBridge TestBridge(FakeLibraryAccess fake)
    {
        var bridge = new JellyfinBridge(fake, _readiness, _fixture.Core.Logger);
        bridge.UseConfiguration(() => Config);
        return bridge;
    }

    private void AssertNext(Guid id, int grid, int revision, int? item)
    {
        Assert.Equal(grid, Body(Batch(id.ToString())).GetProperty("next").GetInt32());
        Assert.Equal(revision, Body(_controller.GetProgressRevision()).GetProperty("next").GetInt32());
        var next = Body(_controller.GetItemProgress(id.ToString())).GetProperty("next");
        Assert.Equal(item, next.ValueKind == JsonValueKind.Null ? (int?)null : next.GetInt32());
    }

    [Fact]
    public void GroupedSeriesSuccessorStaysInTheOriginalPhysicalSeries()
    {
        var series = AddSeries("/tv/Show");
        var other = AddSeries("/tv4k/Show");
        var virtualEpisode = AddEpisode(series, 3, missing: true);
        AddEpisode(other, 3);
        const string key = "tv:tvdb:42:s1:e3";
        Assert.Null(Open(virtualEpisode.Id, series.Id, key));
        var own = AddEpisode(series, 2);
        own.IndexNumberEnd = 3;
        Assert.Equal(own.Id.ToString("N"), Open(virtualEpisode.Id, series.Id, key));
        Assert.Null(Open(virtualEpisode.Id, other.Id, key));
        AddEpisode(series, 3);
        Assert.Null(Open(virtualEpisode.Id, series.Id, key));
        Assert.Null(Open(virtualEpisode.Id, series.Id, "tv:tvdb:42:s1"));
    }

    [Fact]
    public async Task R4_8_AMissingEpisodePageIsGoneOnceItsPlayableTwinExistsAndArrivalOpensTheTwin()
    {
        var series = AddSeries("/tv/Show");
        var copy = AddSeries("/tv4k/Show");
        var missing = AddEpisode(series, 5, missing: true);
        using var app = OpenApp();
        using var client = AdminClient(app);
        var route = $"/JellyfinEnhanced/arr/progress/item/{missing.Id:N}";
        var previous = await client.GetFromJsonAsync<JsonElement>(route);
        Assert.False(previous.GetProperty("ready").GetBoolean());
        Assert.Equal("tv:tvdb:42:s1:e5", previous.GetProperty("key").GetString());

        // Another library copy's episode is not this page's successor.
        AddEpisode(copy, 5);
        using (var stillMissing = await client.GetAsync(route))
            Assert.Equal(HttpStatusCode.OK, stillMissing.StatusCode);

        // While the bridge reads the new file it removes the twin itself afterwards: the page waits.
        var twin = AddEpisode(series, 5);
        _readiness.Begin(twin.Path!, "sonarr:1", "tv:tvdb:42", 1, 5, 5);
        _readiness.Attach(twin.Path!, "sonarr:1", twin.Id);
        using (var held = await client.GetAsync(route))
            Assert.Equal(HttpStatusCode.OK, held.StatusCode);
        _readiness.Drop(twin.Path!, "sonarr:1");

        // Jellyfin's real-time monitor adds the file; the virtual twin stays until a series refresh.
        using var gone = await client.GetAsync(route);
        Assert.Equal(HttpStatusCode.NotFound, gone.StatusCode);
        Assert.Equal("gone", (await gone.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
        var arrival = await client.GetFromJsonAsync<JsonElement>(QueryHelpers.AddQueryString(
            "/JellyfinEnhanced/arr/progress/arrival", new Dictionary<string, string?>
            {
                ["itemId"] = missing.Id.ToString("N"),
                ["parentId"] = previous.GetProperty("parentId").GetString(),
                ["key"] = previous.GetProperty("key").GetString(),
            }));
        Assert.Equal(twin.Id.ToString("N"), arrival.GetProperty("openItemId").GetString());

        // Two playable candidates: no single successor, so the page keeps answering.
        AddEpisode(series, 5);
        using var ambiguous = await client.GetAsync(route);
        Assert.Equal(HttpStatusCode.OK, ambiguous.StatusCode);
    }

    [Fact]
    public void DeletedMovieSuccessorRequiresUniqueCandidateInTheOldParent()
    {
        var deleted = Guid.NewGuid();
        var originalParent = Guid.NewGuid();
        var otherParent = Guid.NewGuid();
        _items.Add(originalParent, new Folder { Id = originalParent, Path = "/movies", ParentId = _root.Id });
        _items.Add(otherParent, new Folder { Id = otherParent, Path = "/4k", ParentId = _root.Id });
        var first = AddMovie("/movies/Dune/main.mkv", originalParent);
        AddMovie("/4k/Dune/main.mkv", otherParent);
        Assert.Equal(first.Id.ToString("N"), Open(deleted, originalParent, "movie:tmdb:42"));
        AddMovie("/movies/Dune/other.mkv", originalParent);
        Assert.Null(Open(deleted, originalParent, "movie:tmdb:42"));
    }

    [Fact]
    public async Task OwnedVersionReturnsGoneAndArrivalMovesToTheVisiblePrimary()
    {
        var primary = AddMovie("/movies/Dune/main.mkv", _root.Id);
        var owned = AddMovie("/movies/Dune/other.mkv", _root.Id);
        using var app = OpenApp();
        using var client = AdminClient(app);
        var route = $"/JellyfinEnhanced/arr/progress/item/{owned.Id:N}";
        var previous = await client.GetFromJsonAsync<JsonElement>(route);
        Assert.Equal(owned.Id.ToString("N"), previous.GetProperty("id").GetString());

        owned.OwnerId = primary.Id;
        owned.PrimaryVersionId = primary.Id;
        Assert.True(owned.IsVisibleStandalone(_viewer));
        using var gone = await client.GetAsync(route);
        Assert.Equal(HttpStatusCode.NotFound, gone.StatusCode);
        Assert.Equal("gone", (await gone.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
        var arrival = await client.GetFromJsonAsync<JsonElement>(QueryHelpers.AddQueryString(
            "/JellyfinEnhanced/arr/progress/arrival", new Dictionary<string, string?>
            {
                ["itemId"] = owned.Id.ToString("N"),
                ["parentId"] = previous.GetProperty("parentId").GetString(),
                ["key"] = previous.GetProperty("key").GetString(),
            }));
        Assert.Equal(primary.Id.ToString("N"), arrival.GetProperty("openItemId").GetString());

        _items.Remove(primary.Id);
        using var standalone = await client.GetAsync(route);
        Assert.Equal(HttpStatusCode.OK, standalone.StatusCode);
    }

    [Fact]
    public void OldXmlAndInstanceJsonLeaveProgressAndPickupOffUntilSearchIsEnabled()
    {
        using var xml = new StringReader("<PluginConfiguration><SonarrUrl>http://127.0.0.1/sonarr</SonarrUrl><SonarrApiKey>test</SonarrApiKey></PluginConfiguration>");
        var config = Assert.IsType<PluginConfiguration>(new XmlSerializer(typeof(PluginConfiguration)).Deserialize(xml));
        Assert.True(config.ArrStatusArtworkProgressEnabled);
        Assert.True(config.ArrArrivalEnabled);
        Assert.Equal(3, config.ArrBridgeStableSeconds);
        Assert.Equal(10, config.ArrBridgeMetadataWaitMinutes);
        Assert.Equal((false, false), ArrProgressConfiguration.Gates(config));
        config.ArrSearchEnabled = true;
        Assert.Equal((true, true), ArrProgressConfiguration.Gates(config));
        config.SonarrInstances = """[{"Name":"old","Url":"http://127.0.0.1/sonarr","ApiKey":"test","Enabled":false}]""";
        Assert.Equal("", Assert.Single(config.GetSonarrInstances()).PathMappings);
        Assert.Equal((false, false), ArrProgressConfiguration.Gates(config));
    }

    private static readonly SharedApiHost Host = new((services, _) =>
        services.AddAuthentication("test").AddScheme<AuthenticationSchemeOptions, TestAuthentication>("test", _ => { }));

    // This test's services behind the shared host's routes. The search half of the controller is inert: no progress route calls an arr.
    private SharedApiHost.Session OpenApp()
    {
        var progress = new ArrProgressService(_queue, _readiness, _manager.Object, _progressLogger.Object);
        return Host.Open(type => ApiAssetTests.Controller(type, _fixture.Core, progress, _users.Object, _manager.Object, _fixture.Core.Manager));
    }

    private HttpClient AdminClient(SharedApiHost.Session app)
    {
        var client = app.CreateClient();
        client.DefaultRequestHeaders.Add("X-Test-Role", "Administrator");
        client.DefaultRequestHeaders.Add("X-Test-UserId", _viewer.Id.ToString());
        return client;
    }

    private ClaimsPrincipal Principal(bool admin) => new(new ClaimsIdentity([
        new Claim("Jellyfin-UserId", _viewer.Id.ToString()),
        new Claim(ClaimTypes.Role, admin ? "Administrator" : "User"),
    ], "test"));

    private IActionResult[] Routes() => [Batch(Guid.NewGuid().ToString()), _controller.GetProgressRevision(),
        _controller.GetItemProgress(Guid.NewGuid().ToString()), _controller.GetArrival(null, null, null)];

    private IActionResult Batch(params string[] ids) => _controller.GetProgress(JsonSerializer.SerializeToElement(new { ids }));

    private static JsonElement Body(IActionResult result)
    {
        var json = Assert.IsType<JsonResult>(result);
        return JsonSerializer.SerializeToElement(json.Value, Assert.IsType<JsonSerializerOptions>(json.SerializerSettings));
    }

    private static string? Code(IActionResult result)
        => JsonSerializer.SerializeToElement(Assert.IsType<NotFoundObjectResult>(result).Value).GetProperty("code").GetString();

    private string? Open(Guid old, Guid parent, string key) => Body(
        _controller.GetArrival(old.ToString(), parent.ToString("N"), key)).GetProperty("openItemId").GetString();

    private void Publish(string service, params ArrProgressRow[] rows) => Publish(service, service, rows);

    private void Publish(string service, string instanceName, params ArrProgressRow[] rows)
    {
        var instances = service == "radarr" ? Config.GetEnabledRadarrInstances() : Config.GetEnabledSonarrInstances();
        _queue.Publish(Generation(Config), new ArrProgressDestination(service, instances.Single(i => i.Name == instanceName)), rows, DateTimeOffset.UtcNow);
    }

    private TestMovie AddMovie(string path, Guid parent)
    {
        var movie = new TestMovie { Id = Guid.NewGuid(), Name = "Private title", Path = path, ParentId = parent, Size = 100, DateModified = DateTime.UtcNow };
        movie.ProviderIds["Tmdb"] = "42";
        _items.Add(movie.Id, movie);
        return movie;
    }

    private Series AddSeries(string path)
    {
        var series = new Series { Id = Guid.NewGuid(), Name = "Private title", Path = path, ParentId = _root.Id };
        series.PresentationUniqueKey = series.Id.ToString("N");
        series.ProviderIds["Tvdb"] = "42";
        _items.Add(series.Id, series);
        return series;
    }

    private TestEpisode AddOrphanEpisode()
    {
        var item = new TestEpisode { Id = Guid.NewGuid(), ParentId = _root.Id, Path = "/tv/Orphan.mkv" };
        _items.Add(item.Id, item);
        return item;
    }

    private TestEpisode AddEpisode(Series series, int episode, bool missing = false)
    {
        var item = new TestEpisode
        {
            Id = Guid.NewGuid(), Name = "Private title", Path = missing ? null : $"{series.Path}/S01E{episode:D2}.mkv",
            ParentId = series.Id, SeriesId = series.Id, ParentIndexNumber = 1, IndexNumber = episode, IsVirtualItem = missing,
        };
        _items.Add(item.Id, item);
        return item;
    }

    private static void AssertNoTitlesOrPaths(JsonElement reply)
    {
        foreach (var secret in new[] { "Private", "/movies", "/tv", "/hd", "/uhd", "radarr", "sonarr", "127.0.0.1" })
            Assert.DoesNotContain(secret, reply.GetRawText(), StringComparison.OrdinalIgnoreCase);
    }

    private sealed class TestAuthentication(IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger, UrlEncoder encoder) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var role = Request.Headers["X-Test-Role"].ToString();
            if (role is not ("Administrator" or "User")) return Task.FromResult(AuthenticateResult.NoResult());
            var claims = new List<Claim> { new(ClaimTypes.Role, role) };
            if (Request.Headers.TryGetValue("X-Test-UserId", out var userId))
                claims.Add(new Claim("Jellyfin-UserId", userId.ToString()));
            var principal = new ClaimsPrincipal(new ClaimsIdentity(claims, Scheme.Name));
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, Scheme.Name)));
        }
    }

    private sealed class TestMovie : Movie
    {
        public override SourceType SourceType => SourceType.Library;

        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution)
            => [new() { Id = Id.ToString("N"), Path = Path, Size = Size }];
    }

    private sealed class TestVideo : Video
    {
        public override SourceType SourceType => SourceType.Library;
    }

    private sealed class TestEpisode : Episode
    {
        public override SourceType SourceType => SourceType.Library;

        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution)
            => IsVirtualItem ? [] : [new() { Id = Id.ToString("N"), Path = Path }];
    }
}
