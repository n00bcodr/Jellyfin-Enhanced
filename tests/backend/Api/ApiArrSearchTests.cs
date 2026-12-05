using System.Reflection;
using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Extensions.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Controllers;
using Jellyfin.Plugin.JellyfinEnhanced.Model.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Services.ArrSearch;
using MediaBrowser.Common.Api;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using Moq;

namespace JE.Tests;

[Collection("Plugin singleton")]
public sealed class ApiArrSearchTests : IDisposable
{
    private readonly ApiPluginFixture _fixture = new();
    private readonly Mock<ILibraryManager> _library = new();
    private readonly Mock<IUserManager> _users = new();
    private readonly IntegrationTransport _transport;
    private readonly ArrSearchController _controller;
    private readonly ArrActionService _service;
    private readonly Guid _caller = Guid.NewGuid();
    private readonly Movie _movie = new() { Id = Guid.NewGuid(), Name = "Movie" };
    private readonly Series _series = new() { Id = Guid.NewGuid(), Name = "Series" };
    private readonly Season _season;
    private readonly Episode _episode;
    private readonly Folder _other = new() { Id = Guid.NewGuid() };
    private readonly Guid _unidentified = Guid.NewGuid();
    private readonly List<string> _requests = [];
    private PluginConfiguration Config => _fixture.Plugin.Configuration;

    private Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> _reply = (req, _) => Task.FromResult(Standard(req));

    public ApiArrSearchTests()
    {
        JellyfinEnhancedController.InvalidateArrQueueCache();
        Config.ArrSearchEnabled = true;
        Config.ArrSearchManageEnabled = true;
        Config.RadarrInstances = JsonSerializer.Serialize(new[] { new ArrInstance { Name = "movies", Url = "http://127.0.0.1", ApiKey = "rk" } });
        Config.SonarrInstances = JsonSerializer.Serialize(new[] { new ArrInstance { Name = "tv", Url = "http://127.0.0.1", ApiKey = "sk" } });
        _movie.ProviderIds["Tmdb"] = "27205";
        _series.ProviderIds["Tvdb"] = "81189";
        _series.ProviderIds["Tmdb"] = "123";
        _season = new Season { Id = Guid.NewGuid(), SeriesId = _series.Id, IndexNumber = 1 };
        _episode = new Episode
        {
            Id = Guid.NewGuid(), SeriesId = _series.Id, SeasonId = _season.Id, ParentIndexNumber = 1,
            IndexNumber = 2, IndexNumberEnd = 3, Name = "Episode spoiler"
        };
        var items = new BaseItem[] { _movie, _series, _season, _episode, _other, new Movie { Id = _unidentified } };
        _library.Setup(lib => lib.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => items.SingleOrDefault(item => item.Id == id));
        var identities = new RequestIdentityService(Mock.Of<ISessionManager>(), _users.Object,
            new SpoilerIdentityService(_users.Object, _fixture.Core.Logger), _fixture.Core.Logger);
        var spoilerUsers = new SpoilerUserResolver(_fixture.Core.Manager, _library.Object, _fixture.Core.Logger, identities);
        var data = Mock.Of<IUserDataManager>();
        var next = new SpoilerNextUnwatchedService(_library.Object, _users.Object, data, _fixture.Core.Logger);
        var redactor = new SpoilerSeerrRedactor(spoilerUsers, _library.Object, _users.Object, data, next);

        _transport = new((req, ct) =>
        {
            lock (_requests)
                _requests.Add(req.RequestUri!.PathAndQuery);
            return _reply(req, ct);
        });
        _service = new(_transport, _fixture.Core.Logger);
        _controller = new(_service, _users.Object, _library.Object, redactor, _fixture.Core.Logger)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = Principal(true, _caller) } }
        };
    }

    public void Dispose()
    {
        _transport.Dispose();
        JellyfinEnhancedController.InvalidateArrQueueCache();
        _fixture.Dispose();
    }

    [Fact]
    public void EveryRouteHasElevationAndNoStore()
    {
        var type = typeof(ArrSearchController);
        var routes = type.GetMethods().Where(method => method.IsDefined(typeof(HttpMethodAttribute), inherit: true)).ToList();
        Assert.Equal(8, routes.Count);
        foreach (var method in routes)
        {
            var authorization = method.GetCustomAttribute<AuthorizeAttribute>() ?? type.GetCustomAttribute<AuthorizeAttribute>();
            Assert.Equal(Policies.RequiresElevation, authorization?.Policy);
            var cache = method.GetCustomAttribute<ResponseCacheAttribute>() ?? type.GetCustomAttribute<ResponseCacheAttribute>();
            Assert.True(cache?.NoStore);
            Assert.Equal(ResponseCacheLocation.None, cache!.Location);
        }
    }

    [Theory]
    [InlineData(false, true)]
    [InlineData(true, false)]
    public async Task GatesRunBeforeTransport(bool admin, bool enabled)
    {
        Config.ArrSearchEnabled = enabled;
        _controller.HttpContext.User = Principal(admin, _caller);
        foreach (var result in await AllRoutes())
        {
            if (admin)
                Assert.IsType<NotFoundResult>(result);
            else
                Assert.IsType<ForbidResult>(result);
        }
        Assert.Equal(0, _transport.Calls);
    }

    [Fact]
    public async Task ManageFlagGatesOnlyManagementRoutes()
    {
        Config.ArrSearchManageEnabled = false;
        var id = _movie.Id;
        Assert.IsType<NotFoundResult>(await _controller.Monitor(new() { ItemId = id, Monitored = false, InstanceName = "movies" }));
        Assert.IsType<NotFoundResult>(await _controller.GetAddOptions(id, "movies"));
        Assert.IsType<NotFoundResult>(await _controller.Add(new() { ItemId = id, InstanceName = "movies" }));
        Assert.False(Ok<ArrContextDto>(await _controller.GetContext(id)).CanManage);
        Assert.IsType<OkObjectResult>(await _controller.AutoSearch(new() { ItemId = id }));
        var releases = Ok<ArrReleaseListDto>(await _controller.ListReleases(id, "movies"));
        Assert.IsType<OkObjectResult>(await _controller.Grab(new() { ItemId = id, Key = Assert.Single(releases.Releases).Key }));
        Assert.IsType<OkObjectResult>(await _controller.GetStatus(id));
    }

    [Fact]
    public async Task ItemKindAndMissingArgumentsRefuseBeforeAnyTransport()
    {
        Assert.Equal("Unknown item.", Reason(await _controller.GetContext(Guid.NewGuid()), 400));
        Assert.Equal("unknown", Ok<ArrContextDto>(await _controller.GetContext(_other.Id)).Kind);
        Assert.Equal("Item is not a movie, series, season or episode.", Reason(await _controller.AutoSearch(new() { ItemId = _other.Id }), 400));
        Assert.Equal("Interactive search isn't available for a whole series.", Reason(await _controller.ListReleases(_series.Id, "tv"), 400));
        Assert.Equal("Only a movie or series can be added.", Reason(await _controller.GetAddOptions(_season.Id, "tv"), 400));
        Assert.Equal("Only a movie or series can be added.", Reason(await _controller.Add(new() { ItemId = _season.Id, InstanceName = "tv" }), 400));
        Assert.Equal("instanceName is required.", Reason(await _controller.ListReleases(_movie.Id, " "), 400));
        Assert.Equal("instanceName is required.", Reason(await _controller.GetAddOptions(_movie.Id, null), 400));
        Assert.Equal("instanceName is required.", Reason(await _controller.Add(new() { ItemId = _movie.Id, InstanceName = " " }), 400));
        Assert.Equal("instanceName is required.", Reason(await _controller.Monitor(new() { ItemId = _movie.Id, Monitored = true }), 400));
        Assert.Equal("monitored is required.", Reason(await _controller.Monitor(new() { ItemId = _movie.Id, InstanceName = "movies" }), 400));
        Assert.Equal("itemId and key are required.", Reason(await _controller.Grab(new() { ItemId = _movie.Id }), 400));
        Assert.Equal(0, _transport.Calls);
    }

    [Fact]
    public async Task UpstreamWriteFailuresUse502AndAnErrorEnvelope()
    {
        var releases = Ok<ArrReleaseListDto>(await _controller.ListReleases(_movie.Id, "movies"));
        Respond(request => request.Method == HttpMethod.Post ? IntegrationTransport.Response(status: 500) : Standard(request));
        Assert.Equal("Grab failed: HTTP 500",
            Reason(await _controller.Grab(new() { ItemId = _movie.Id, Key = Assert.Single(releases.Releases).Key }), 502));
        Assert.Equal("Add failed: HTTP 500", Reason(await _controller.Add(new()
        {
            ItemId = _movie.Id, InstanceName = "movies", QualityProfileId = 4, RootFolderPath = "/movies"
        }), 502));
    }

    [Theory]
    [InlineData("movies")]
    [InlineData("tv")]
    public async Task GrabReturnsExpiredListWhenUpstreamReleaseCacheMisses(string instance)
    {
        var itemId = instance == "movies" ? _movie.Id : _episode.Id;
        var releases = Ok<ArrReleaseListDto>(await _controller.ListReleases(itemId, instance));
        Respond(request => request.Method == HttpMethod.Post && request.RequestUri!.AbsolutePath == "/api/v3/release"
            ? IntegrationTransport.Response("""{"message":"Couldn't find requested release in cache, try searching again"}""", status: 404)
            : Standard(request));

        var result = await _controller.Grab(new() { ItemId = itemId, Key = Assert.Single(releases.Releases).Key });
        Assert.Equal("This release list has expired. Search again.", Reason(result, 410));
    }

    [Theory]
    [InlineData(ArrMediaKind.Series, true, 7, 20)]
    [InlineData(ArrMediaKind.Season, true, 0, 8)]
    [InlineData(ArrMediaKind.Series, false, null, null)]
    [InlineData(ArrMediaKind.Season, false, null, null)]
    [InlineData(ArrMediaKind.Movie, true, null, null)]
    [InlineData(ArrMediaKind.Episode, true, null, null)]
    public async Task ContextReturnsEpisodeCountsForTheMatchingScope(
        ArrMediaKind kind, bool hasStatistics, int? episodeFileCount, int? episodeCount)
    {
        Respond(request => request.RequestUri!.AbsolutePath == "/api/v3/series"
            ? IntegrationTransport.Response(hasStatistics
                ? """
                    [{"id":7,"tvdbId":81189,"statistics":{"episodeFileCount":7,"episodeCount":20,"totalEpisodeCount":24},
                      "seasons":[{"seasonNumber":2,"statistics":{"episodeFileCount":7,"episodeCount":12}},
                                 {"seasonNumber":1,"statistics":{"episodeFileCount":0,"episodeCount":8}}]}]
                    """
                : """[{"id":7,"tvdbId":81189,"seasons":[{"seasonNumber":1}]}]""")
            : Standard(request));
        var itemId = kind switch
        {
            ArrMediaKind.Movie => _movie.Id,
            ArrMediaKind.Series => _series.Id,
            ArrMediaKind.Season => _season.Id,
            _ => _episode.Id
        };

        var context = Ok<ArrContextDto>(await _controller.GetContext(itemId));
        var target = JsonSerializer.SerializeToElement(Assert.Single(context.Targets), JsonDefaults.Options);
        Assert.Equal(episodeFileCount, target.GetProperty("episodeFileCount").Deserialize<int?>());
        Assert.Equal(episodeCount, target.GetProperty("episodeCount").Deserialize<int?>());
    }

    [Fact]
    public async Task ConfigurationSaveExpiresListingsAndStopsAnOldResolutionBeforeReleaseFetch()
    {
        var first = Ok<ArrReleaseListDto>(await _controller.ListReleases(_movie.Id, "movies"));
        var key = Assert.Single(first.Releases).Key;
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var resume = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _reply = async (request, ct) =>
        {
            if (request.RequestUri!.AbsolutePath == "/api/v3/movie")
            {
                entered.SetResult();
                await resume.Task.WaitAsync(ct);
            }
            return Standard(request);
        };

        var pending = _controller.ListReleases(_movie.Id, "movies");
        await entered.Task.WaitAsync(TimeSpan.FromSeconds(5));
        _fixture.Plugin.UpdateConfiguration(new PluginConfiguration
        {
            ArrSearchEnabled = true,
            ArrSearchManageEnabled = true,
            RadarrInstances = JsonSerializer.Serialize(new[]
            {
                new ArrInstance { Name = "movies", Url = "http://127.0.0.2", ApiKey = "replacement" }
            })
        });
        resume.SetResult();
        var stale = Ok<ArrReleaseListDto>(await pending);
        Assert.Equal("This release list has expired. Search again.", stale.Error);
        Assert.Empty(stale.Releases);
        Assert.Single(_requests, path => path.StartsWith("/api/v3/release?", StringComparison.Ordinal));
        var calls = _transport.Calls;
        Assert.Equal("This release list has expired. Search again.", Reason(await _controller.Grab(new() { ItemId = _movie.Id, Key = key }), 410));
        Assert.Equal(calls, _transport.Calls);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task SpoilerGuardUsesTheSeriesNameForGuardedAdminEpisodes(bool hasProviderIds)
    {
        if (!hasProviderIds)
            _series.ProviderIds.Clear();
        Config.SpoilerBlurEnabled = true;
        var state = new UserSpoilerBlur();
        state.Series[_series.Id.ToString("N")] = new();
        _fixture.Core.Manager.SaveUserConfiguration(_caller.ToString("N"), "spoilerblur.json", state);
        Assert.Equal("Series", Ok<ArrContextDto>(await _controller.GetContext(_episode.Id)).Name);
        _controller.HttpContext.User = Principal(true, Guid.NewGuid());
        Assert.Equal("Episode spoiler", Ok<ArrContextDto>(await _controller.GetContext(_episode.Id)).Name);
    }

    [Fact]
    public async Task MovieStatusUsesOnlyTrackingInstancesAndFiltersByLocalId()
    {
        var locations = Config.GetRadarrInstances();
        locations.Add(new ArrInstance { Name = "other", Url = "http://127.0.0.1", ApiKey = "other-key" });
        Config.RadarrInstances = JsonSerializer.Serialize(locations);
        Respond(request => request.Headers.GetValues("X-Api-Key").Single() == "other-key"
            ? IntegrationTransport.Response(status: 500) : Standard(request));
        var status = Ok<ArrItemStatusDto>(await _controller.GetStatus(_movie.Id));
        var row = Assert.Single(status.Items);
        Assert.Equal("movies", row.InstanceName);
        Assert.Equal("radarr", row.Service);
        Assert.Equal("downloadclientunavailable", row.Status);
        Assert.Null(row.Progress);
        Assert.Null(row.SeasonNumber);
        Assert.Empty(status.Errors);
        Assert.True(status.IsComplete);
        Assert.Contains("/api/v3/queue?movieIds=42&includeMovie=false&pageSize=200", _requests);
        Assert.DoesNotContain(_requests, path => path.Contains("series", StringComparison.Ordinal));
        var json = JsonSerializer.Serialize(status);
        foreach (var field in new[] { "title", "subtitle", "posterUrl", "movieId", "downloadId" })
            Assert.DoesNotContain(field, json, StringComparison.OrdinalIgnoreCase);
    }

    [Theory]
    [InlineData(ArrMediaKind.Series, 4)]
    [InlineData(ArrMediaKind.Season, 3)]
    [InlineData(ArrMediaKind.Episode, 2)]
    public async Task TvStatusUsesSeriesAndEpisodeIdsAndEpisodeRanges(ArrMediaKind kind, int count)
    {
        var id = kind switch { ArrMediaKind.Series => _series.Id, ArrMediaKind.Season => _season.Id, _ => _episode.Id };
        var status = Ok<ArrItemStatusDto>(await _controller.GetStatus(id));
        Assert.Equal(count, status.Items.Count);
        Assert.True(status.IsComplete);
        Assert.Empty(status.Errors);
        Assert.Contains("/api/v3/queue?seriesIds=7&includeEpisode=true&pageSize=1000", _requests);
        Assert.Contains(status.Items, row => row.EpisodeNumber == 2 && row.Progress == 50 && row.Status == "importblocked");
        Assert.Contains(status.Items, row => row.EpisodeNumber == 3 && row.Progress == null && row.Status == "unknown");
    }

    [Fact]
    public async Task StatusWithoutIdentityDoesNotLookUp()
    {
        var status = Ok<ArrItemStatusDto>(await _controller.GetStatus(_unidentified));
        Assert.Empty(status.Items);
        Assert.Empty(status.Errors);
        Assert.True(status.IsComplete);
        Assert.Equal(0, _transport.Calls);
    }

    [Fact]
    public async Task TrackingInstanceQueueErrorMarksStatusIncomplete()
    {
        Respond(request => request.RequestUri!.AbsolutePath == "/api/v3/queue"
            ? IntegrationTransport.Response(status: 500) : Standard(request));
        var status = Ok<ArrItemStatusDto>(await _controller.GetStatus(_movie.Id));
        Assert.False(status.IsComplete);
        var error = Assert.Single(status.Errors);
        Assert.Equal(("movies", "HTTP 500"), (error.InstanceName, error.Reason));
    }

    [Fact]
    public async Task StatusLimitsRowsAfterFiltering()
    {
        var records = JsonSerializer.Serialize(new { records = Enumerable.Repeat(new { movieId = 42, status = "queued" }, 501).ToArray() });
        Respond(request => request.RequestUri!.AbsolutePath == "/api/v3/queue"
            ? IntegrationTransport.Response(records) : Standard(request));
        var status = Ok<ArrItemStatusDto>(await _controller.GetStatus(_movie.Id));
        Assert.Equal(500, status.Items.Count);
        Assert.Equal("status response is limited to 500 rows", Assert.Single(status.Errors).Reason);
        Assert.False(status.IsComplete);
    }

    [Fact]
    public async Task SuccessfulActionPreventsAnInflightDownloadsReadFromRepopulatingCache()
    {
        Config.SonarrInstances = "[]";
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var resume = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var queueCalls = 0;
        _reply = async (request, ct) =>
        {
            if (request.RequestUri!.AbsolutePath == "/api/v3/queue" && Interlocked.Increment(ref queueCalls) == 1)
            {
                entered.SetResult();
                await resume.Task.WaitAsync(ct);
            }
            return Standard(request);
        };
        var downloads = MainController();
        var pending = downloads.GetDownloadQueue();
        await entered.Task.WaitAsync(TimeSpan.FromSeconds(5));
        var action = Ok<ArrDispatchResultDto>(await _controller.AutoSearch(new() { ItemId = _movie.Id }));
        Assert.Single(action.Dispatched);
        resume.SetResult();
        Assert.IsType<OkObjectResult>(await pending);
        Assert.IsType<OkObjectResult>(await downloads.GetDownloadQueue());
        Assert.IsType<OkObjectResult>(await downloads.GetDownloadQueue());
        Assert.Equal(2, queueCalls);
    }

    [Fact]
    public void PublicConfigHasBothFlagsAndPrivateConfigDoesNotShipApiKeys()
    {
        Assert.False(new PluginConfiguration().ArrSearchEnabled);
        Assert.False(new PluginConfiguration().ArrSearchManageEnabled);
        var main = MainController();
        var publicConfig = JsonSerializer.SerializeToElement(Assert.IsType<JsonResult>(main.GetPublicConfig()).Value);
        Assert.True(publicConfig.GetProperty("ArrSearchEnabled").GetBoolean());
        Assert.True(publicConfig.GetProperty("ArrSearchManageEnabled").GetBoolean());
        Assert.False(publicConfig.TryGetProperty("RadarrInstances", out _));
        var privateConfig = JsonSerializer.SerializeToElement(Assert.IsType<JsonResult>(main.GetPrivateConfig()).Value);
        Assert.False(privateConfig.TryGetProperty("ArrSearchEnabled", out _));
        var row = privateConfig.GetProperty("RadarrInstances")[0];
        Assert.False(row.TryGetProperty("ApiKey", out _));
    }

    private JellyfinEnhancedController MainController()
    {
        var maintenance = new MaintenanceModeService(_users.Object, Mock.Of<ISessionManager>(), _fixture.Core.Paths.Object, _fixture.Core.Logger);
        var main = ApiAssetTests.Controller(_fixture.Core, _transport, _library.Object, _users.Object, maintenance);
        main.HttpContext.User = Principal(true, _caller);
        return main;
    }

    private Task<IActionResult[]> AllRoutes()
    {
        var id = _movie.Id;
        return Task.WhenAll(_controller.GetContext(id), _controller.AutoSearch(new() { ItemId = id }),
            _controller.ListReleases(id, "movies"), _controller.Grab(new() { ItemId = id, Key = "missing" }),
            _controller.Monitor(new() { ItemId = id, Monitored = true, InstanceName = "movies" }),
            _controller.GetAddOptions(id, "movies"), _controller.Add(new() { ItemId = id, InstanceName = "movies" }),
            _controller.GetStatus(id));
    }

    private void Respond(Func<HttpRequestMessage, HttpResponseMessage> response) => _reply = (request, _) => Task.FromResult(response(request));

    private static HttpResponseMessage Standard(HttpRequestMessage request) => IntegrationTransport.Response(request.RequestUri!.AbsolutePath switch
    {
        "/api/v3/movie" => """[{"id":42,"tmdbId":27205}]""",
        "/api/v3/series" => """[{"id":7,"tvdbId":81189}]""",
        "/api/v3/episode" => """[{"id":701,"seasonNumber":1,"episodeNumber":2},{"id":702,"seasonNumber":1,"episodeNumber":3}]""",
        "/api/v3/release" => """[{"guid":"secret-release-id","indexerId":3}]""",
        "/api/v3/qualityprofile" => """[{"id":4,"name":"HD"}]""",
        "/api/v3/rootfolder" => """[{"path":"/movies","freeSpace":200}]""",
        "/api/v3/movie/lookup" => """[{"tmdbId":27205}]""",
        "/api/v3/queue" when request.Headers.GetValues("X-Api-Key").Single() == "rk" => """
        {"records":[{"movieId":42,"title":"Secret","posterUrl":"Secret","status":"downloadClientUnavailable","size":0,"sizeleft":0},
                    {"movieId":99,"status":"downloading","size":100,"sizeleft":50}]}
        """,
        "/api/v3/queue" => """
        {"records":[{"seriesId":7,"episodeId":701,"episode":{"seasonNumber":1,"episodeNumber":2},"status":"completed","trackedDownloadState":"importBlocked","size":100,"sizeleft":50},
                    {"seriesId":7,"episode":{"seasonNumber":1,"episodeNumber":3},"size":100},
                    {"seriesId":7,"episode":{"seasonNumber":1,"episodeNumber":4},"status":"queued"},
                    {"seriesId":7,"episode":{"seasonNumber":2,"episodeNumber":2},"status":"queued"},
                    {"seriesId":99,"episode":{"seasonNumber":1,"episodeNumber":2},"status":"paused"}]}
        """,
        _ => "{}"
    });

    private static T Ok<T>(IActionResult result) => Assert.IsType<T>(Assert.IsType<OkObjectResult>(result).Value);

    private static string? Reason(IActionResult result, int status)
    {
        var response = Assert.IsAssignableFrom<ObjectResult>(result);
        Assert.Equal(status, response.StatusCode);
        return JsonSerializer.SerializeToElement(response.Value).GetProperty("error").GetString();
    }

    private static ClaimsPrincipal Principal(bool admin, Guid user) => new(new ClaimsIdentity([
        new Claim("Jellyfin-UserId", user.ToString()),
        new Claim(ClaimTypes.Role, admin ? "Administrator" : "User")
    ], "test"));
}
