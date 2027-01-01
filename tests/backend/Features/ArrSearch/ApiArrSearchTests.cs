using System.Reflection;
using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Extensions.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services;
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

namespace JE.Tests.Features.ArrSearch;

[Collection("Plugin singleton")]
public sealed class ApiArrSearchTests : IDisposable
{
    private readonly ApiPluginFixture _fixture = new();
    private readonly Mock<ILibraryManager> _library = new();
    private readonly Mock<IUserManager> _users = new();
    private readonly IntegrationTransport _transport;
    private readonly JeArrSearchController _controller;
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
        SeerrCaches.InvalidateArrQueueCache();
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
            new SpoilerIdentityService(_users.Object, _fixture.Core.Logger, _fixture.Core.Paths.Object), _fixture.Core.Logger);
        var spoilerUsers = new SpoilerUserResolver(_fixture.Core.Manager, _library.Object, _fixture.Core.Logger, identities);
        var data = Mock.Of<IUserDataManager>();
        var next = SeriesProgressFake.Service(_library.Object, _users.Object, data, _fixture.Core.Logger);
        var redactor = new SpoilerSeerrRedactor(spoilerUsers, _library.Object, _users.Object, data, next);

        _transport = new((req, ct) =>
        {
            lock (_requests)
                _requests.Add(req.RequestUri!.PathAndQuery);
            return _reply(req, ct);
        });
        _service = new(_transport, _fixture.Core.Logger);
        _controller = (JeArrSearchController)ApiAssetTests.Controller(typeof(JeArrSearchController), _fixture.Core,
            _service, _users.Object, _library.Object, redactor);
        _controller.HttpContext.User = Principal(true, _caller);
    }

    public void Dispose()
    {
        _transport.Dispose();
        SeerrCaches.InvalidateArrQueueCache();
        _fixture.Dispose();
    }

    [Fact]
    public void EveryRouteHasElevationAndNoStore()
    {
        var type = typeof(JeArrSearchController);
        var routes = type.GetMethods().Where(method => method.IsDefined(typeof(HttpMethodAttribute), inherit: true)).ToList();
        Assert.Equal(12, routes.Count); // eight arr/search routes and four arr/progress routes
        foreach (var method in routes)
        {
            // Jellyfin asks for every rule of the class and of the method: the one for each account, and the administrator's.
            Assert.Empty(method.GetCustomAttributes<AuthorizeAttribute>());
            Assert.Equal([null, Policies.RequiresElevation], type.GetCustomAttributes<AuthorizeAttribute>().Select(rule => rule.Policy).Order());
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

    /// <summary>JE's definite failure response identifies itself even when the upstream status differs.</summary>
    [Theory]
    [InlineData("grab", "Grab failed: HTTP 500")]
    [InlineData("add", "Add failed: HTTP 500")]
    public async Task UpstreamWriteFailuresUse502AndAnErrorEnvelope(string action, string reason)
    {
        var releases = Ok<ArrReleaseListDto>(await _controller.ListReleases(_movie.Id, "movies"));
        _reply = async (request, ct) =>
        {
            if (request.Method == HttpMethod.Post)
            {
                await request.Content!.ReadAsStringAsync(ct);
                return IntegrationTransport.Response(status: 500);
            }
            return request.RequestUri!.Query == "?tmdbId=27205" && action == "add"
                ? IntegrationTransport.Response("[]") : Standard(request);
        };
        var result = action == "grab"
            ? await _controller.Grab(new() { ItemId = _movie.Id, Key = Assert.Single(releases.Releases).Key })
            : await _controller.Add(new() { ItemId = _movie.Id, InstanceName = "movies", QualityProfileId = 4, RootFolderPath = "/movies" });

        Assert.Equal(reason, Reason(result, 502));
        var body = JsonSerializer.SerializeToElement(Assert.IsType<ObjectResult>(result).Value, JsonDefaults.Options);
        Assert.False(body.GetProperty("outcomeUnknown").GetBoolean());
    }

    /// <summary>An add that cannot be confirmed after a sent 500 uses the existing unknown-outcome response.</summary>
    [Fact]
    public async Task AddWith500AndFailedReadBackUses504AndAnUnknownOutcome()
    {
        _reply = async (request, ct) =>
        {
            if (request.Method == HttpMethod.Post)
            {
                await request.Content!.ReadAsStringAsync(ct);
                return IntegrationTransport.Response(status: 500);
            }
            return request.RequestUri!.Query == "?tmdbId=27205"
                ? IntegrationTransport.Response(status: 503) : Standard(request);
        };
        var result = await _controller.Add(new() { ItemId = _movie.Id, InstanceName = "movies", QualityProfileId = 4, RootFolderPath = "/movies" });

        Assert.Equal(ArrHttp.OutcomeUnknown, Reason(result, 504));
        var body = JsonSerializer.SerializeToElement(Assert.IsType<ObjectResult>(result).Value, JsonDefaults.Options);
        Assert.True(body.GetProperty("outcomeUnknown").GetBoolean());
    }

    [Theory]
    [InlineData("grab", true)]
    [InlineData("add", true)]
    [InlineData("grab", false)]
    [InlineData("add", false)]
    public async Task AProxy502OnAWriteIsUnknownOnlyOnceTheWriteWasSent(string action, bool sent)
    {
        // nginx in front of the arr answers 502 when the arr closes the connection after reading the request,
        // so a sent write may be in. One the proxy refused before the body went out is a plain failure.
        var list = Ok<ArrReleaseListDto>(await _controller.ListReleases(_movie.Id, "movies"));
        _reply = async (request, ct) =>
        {
            if (request.Method != HttpMethod.Post)
                return Standard(request);
            if (sent)
                await request.Content!.CopyToAsync(Stream.Null, ct);
            return IntegrationTransport.Response("<html>502 Bad Gateway</html>", 502, "text/html");
        };

        var result = action == "grab"
            ? await _controller.Grab(new() { ItemId = _movie.Id, Key = Assert.Single(list.Releases).Key })
            : await _controller.Add(new() { ItemId = _movie.Id, InstanceName = "movies", QualityProfileId = 4, RootFolderPath = "/movies" });

        var body = JsonSerializer.SerializeToElement(Assert.IsAssignableFrom<ObjectResult>(result).Value);
        if (sent)
        {
            Assert.Equal(ArrHttp.OutcomeUnknown, Reason(result, 504));
            Assert.True(body.GetProperty("outcomeUnknown").GetBoolean());
        }
        else
        {
            Assert.Equal(action == "grab" ? "Grab failed: HTTP 502" : "Add failed: HTTP 502", Reason(result, 502));
            Assert.False(body.GetProperty("outcomeUnknown").GetBoolean());
        }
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

    [Fact]
    public async Task AnotherAdministratorCannotRedeemARelease()
    {
        var list = Ok<ArrReleaseListDto>(await _controller.ListReleases(_movie.Id, "movies"));
        var request = new ArrGrabRequest { ItemId = _movie.Id, Key = Assert.Single(list.Releases).Key };
        var calls = _transport.Calls;
        _controller.HttpContext.User = Principal(true, Guid.NewGuid());

        Assert.Equal("This release list has expired. Search again.", Reason(await _controller.Grab(request), 410));
        Assert.Equal(calls, _transport.Calls);
        _controller.HttpContext.User = Principal(true, _caller);
        Assert.IsType<OkObjectResult>(await _controller.Grab(request));
    }

    [Theory]
    [InlineData("movies", null, 502)]
    [InlineData("tv", 1, 502)]
    [InlineData("tv", null, 502)]
    [InlineData("tv", null, 410)]
    public async Task GrabUsesTheResolvedIdsAndDistinguishesCacheMisses(string instance, int? season, int status)
    {
        var itemId = instance == "movies" ? _movie.Id : season.HasValue ? _season.Id : _episode.Id;
        var list = Ok<ArrReleaseListDto>(await _controller.ListReleases(itemId, instance));
        JsonElement body = default;
        _reply = async (request, ct) =>
        {
            body = JsonSerializer.Deserialize<JsonElement>(await request.Content!.ReadAsStringAsync(ct));
            return IntegrationTransport.Response(status == 410
                ? """{"message":"Couldn't find requested release in cache, try searching again"}"""
                : """{"message":"Resource not found at https://private.example/with-secrets"}""", 404);
        };

        var result = await _controller.Grab(new() { ItemId = itemId, Key = Assert.Single(list.Releases).Key });
        Assert.Equal(status == 410 ? "This release list has expired. Search again." : "Grab failed: HTTP 404", Reason(result, status));
        if (instance == "movies")
            Assert.Equal(42, body.GetProperty("movieId").GetInt32());
        else
        {
            Assert.Equal(7, body.GetProperty("seriesId").GetInt32());
            if (season.HasValue)
                Assert.False(body.TryGetProperty("episodeId", out _));
            else
            {
                Assert.Equal(701, body.GetProperty("episodeId").GetInt32());
                Assert.Equal(new[] { 701, 702 }, body.GetProperty("episodeIds").Deserialize<int[]>());
            }
        }
    }

    [Theory]
    [InlineData("grab", true, false, 504)]
    [InlineData("add", true, false, 504)]
    [InlineData("grab", true, true, 504)]
    [InlineData("add", true, true, 504)]
    [InlineData("grab", false, false, 502)]
    [InlineData("add", false, false, 502)]
    public async Task SingleWritesReportUncertaintyOnlyAfterDispatch(string action, bool sent, bool dropped, int status)
    {
        var list = Ok<ArrReleaseListDto>(await _controller.ListReleases(_movie.Id, "movies"));
        _reply = async (request, ct) =>
        {
            if (request.Method != HttpMethod.Post)
                return Standard(request);
            if (sent)
                await request.Content!.CopyToAsync(Stream.Null, ct);
            if (dropped)
                throw new HttpRequestException(HttpRequestError.ResponseEnded, "connection dropped");
            throw new TaskCanceledException("deadline");
        };

        var result = action == "grab"
            ? await _controller.Grab(new() { ItemId = _movie.Id, Key = Assert.Single(list.Releases).Key })
            : await _controller.Add(new() { ItemId = _movie.Id, InstanceName = "movies", QualityProfileId = 4, RootFolderPath = "/movies" });

        var reason = Reason(result, status);
        var body = JsonSerializer.SerializeToElement(Assert.IsAssignableFrom<ObjectResult>(result).Value);
        if (sent)
        {
            Assert.True(body.GetProperty("outcomeUnknown").GetBoolean());
            Assert.Equal("Couldn't confirm the result. The action may still have gone through — check Downloads before retrying.", reason);
        }
        else
            Assert.False(body.GetProperty("outcomeUnknown").GetBoolean());
    }

    [Fact]
    public async Task AutoReportsPartialSuccessAndDistinguishesPostSendTimeouts()
    {
        Config.RadarrInstances = JsonSerializer.Serialize(new[] { "ok", "late", "unsent", "dropped" }
            .Select(name => new ArrInstance { Name = name, Url = "http://127.0.0.1", ApiKey = name }));
        _reply = async (request, ct) =>
        {
            var key = request.Headers.GetValues("X-Api-Key").Single();
            if (request.Method == HttpMethod.Get || key == "ok")
                return Standard(request);
            if (key != "unsent")
                await request.Content!.CopyToAsync(Stream.Null, ct);
            if (key == "dropped")
                throw new HttpRequestException(HttpRequestError.ResponseEnded, "connection dropped");
            throw new TaskCanceledException("deadline");
        };

        var result = Ok<ArrDispatchResultDto>(await _controller.AutoSearch(new() { ItemId = _movie.Id }));
        Assert.Equal("ok", Assert.Single(result.Dispatched).InstanceName);
        var errors = JsonSerializer.SerializeToElement(result, JsonDefaults.Options).GetProperty("errors").EnumerateArray()
            .ToDictionary(row => row.GetProperty("instanceName").GetString()!, row => row.GetProperty("outcomeUnknown").GetBoolean());
        Assert.True(errors["late"]);
        Assert.False(errors["unsent"]);
        // The connection closed after the command was flushed: the arr may have queued it.
        Assert.True(errors["dropped"]);
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task MonitorReportsWhetherTheWriteWasSent(bool sent, bool dropped)
    {
        _reply = async (request, ct) =>
        {
            if (request.Method != HttpMethod.Put)
                return Standard(request);
            if (sent)
                await request.Content!.CopyToAsync(Stream.Null, ct);
            if (dropped)
                throw new HttpRequestException(HttpRequestError.ResponseEnded, "connection dropped");
            throw new TaskCanceledException("deadline");
        };
        var result = Ok<ArrDispatchResultDto>(await _controller.Monitor(new()
        {
            ItemId = _movie.Id, InstanceName = "movies", Monitored = false
        }));
        Assert.Empty(result.Dispatched);
        var error = Assert.Single(JsonSerializer.SerializeToElement(result, JsonDefaults.Options).GetProperty("errors").EnumerateArray());
        Assert.Equal(sent, error.GetProperty("outcomeUnknown").GetBoolean());
    }

    /// <summary>Add options identify the instance, and stale revisions are refused before any upstream call.</summary>
    [Theory]
    [InlineData("matching")]
    [InlineData("missing")]
    [InlineData("mismatched")]
    [InlineData("replaced")]
    [InlineData("removed")]
    public async Task AddRevisionBindsTheFormToItsInstance(string change)
    {
        // SHA-256 of "radarr\nmovies\nhttp://127.0.0.1:80", truncated to 16 lowercase hex characters.
        const string expected = "84fd04791a0e8db8";
        var options = Ok<ArrAddOptionsDto>(await _controller.GetAddOptions(_movie.Id, "movies"));
        var optionsBody = JsonSerializer.SerializeToElement(options, JsonDefaults.Options);
        if (change == "replaced")
            Config.RadarrInstances = JsonSerializer.Serialize(new[] { new ArrInstance { Name = "movies", Url = "http://127.0.0.2", ApiKey = "replacement" } });
        else if (change == "removed")
            Config.RadarrInstances = "[]";

        var beforeAdd = _transport.Calls;
        var request = new Dictionary<string, object>
        {
            ["itemId"] = _movie.Id, ["instanceName"] = "movies", ["qualityProfileId"] = 4, ["rootFolderPath"] = "/movies"
        };
        if (change != "missing")
            request["revision"] = change == "mismatched" ? "stale" : expected;

        var result = await _controller.Add(JsonSerializer.Deserialize<ArrAddRequest>(JsonSerializer.Serialize(request))!);
        if (change is "matching" or "missing")
        {
            Assert.IsType<OkObjectResult>(result);
            Assert.Equal(beforeAdd + 4, _transport.Calls);
            if (change == "matching")
                Assert.Equal(expected, optionsBody.GetProperty("revision").GetString());
        }
        else
        {
            Assert.Equal(beforeAdd, _transport.Calls);
            Assert.Equal("instance configuration changed; try again", Reason(result, 400));
            var body = JsonSerializer.SerializeToElement(Assert.IsType<BadRequestObjectResult>(result).Value);
            Assert.Equal("configurationChanged", body.GetProperty("code").GetString());
        }
    }

    /// <summary>A monitor request from an open Manage dialog is bound to the destination it displayed.</summary>
    [Theory]
    [InlineData("changed", "http://127.0.0.2", true)]
    [InlineData("removed", null, true)]
    [InlineData("equivalent", "http://LOCALHOST:80", false)]
    [InlineData("equivalent-dot", "http://localhost.:80", false)]
    [InlineData("omitted", "http://127.0.0.2", false)]
    public async Task MonitorRevisionBindsTheSwitchToItsInstance(string change, string? url, bool refused)
    {
        var original = new ArrInstance { Name = "tv", Url = "http://localhost", ApiKey = "sk" };
        Config.SonarrInstances = JsonSerializer.Serialize(new[] { original });
        var context = Ok<ArrContextDto>(await _controller.GetContext(_series.Id));
        var target = JsonSerializer.SerializeToElement(Assert.Single(context.Targets), JsonDefaults.Options);
        // Exercise the monitor contract even on a server that omits the context revision.
        var revision = target.TryGetProperty("revision", out var field)
            ? field.GetString() : ArrInstanceConfiguration.Revision("sonarr", original);

        _fixture.Plugin.UpdateConfiguration(new PluginConfiguration
        {
            ArrSearchEnabled = true,
            ArrSearchManageEnabled = true,
            SonarrInstances = url == null ? "[]" : JsonSerializer.Serialize(new[] { new ArrInstance { Name = "tv", Url = url, ApiKey = "new-key" } })
        });
        var request = new Dictionary<string, object?>
        {
            ["itemId"] = _series.Id, ["instanceName"] = "tv", ["monitored"] = false
        };
        if (change != "omitted")
            request["revision"] = revision;

        var before = _transport.Calls;
        var result = Ok<ArrDispatchResultDto>(await _controller.Monitor(
            JsonSerializer.Deserialize<ArrMonitorRequest>(JsonSerializer.Serialize(request))!));
        if (refused)
        {
            Assert.Equal(before, _transport.Calls);
            Assert.Empty(result.Dispatched);
            var error = JsonSerializer.SerializeToElement(Assert.Single(result.Errors), JsonDefaults.Options);
            Assert.Equal("tv", error.GetProperty("instanceName").GetString());
            Assert.Equal("configurationChanged", error.GetProperty("code").GetString());
            Assert.Equal("instance configuration changed; try again", error.GetProperty("reason").GetString());
            Assert.False(error.GetProperty("outcomeUnknown").GetBoolean());
            Assert.Contains("(failed: instance configuration changed; try again)", Assert.Single(AuditLines()));
        }
        else
        {
            Assert.Equal(before + 2, _transport.Calls);
            Assert.Equal("unmonitor", Assert.Single(result.Dispatched).CommandName);
            Assert.Empty(result.Errors);
        }
    }

    [Theory]
    [InlineData("<html>signed in</html>")]
    [InlineData("\"unterminated")]
    public async Task AddAcceptedByTheArrIsNeverReportedAsFailed(string answer)
    {
        _reply = async (request, ct) =>
        {
            if (request.Method != HttpMethod.Post)
                return Standard(request);
            await request.Content!.CopyToAsync(Stream.Null, ct);
            return IntegrationTransport.Response(answer, 201);
        };

        var result = await _controller.Add(new() { ItemId = _movie.Id, InstanceName = "movies", QualityProfileId = 4, RootFolderPath = "/movies" });

        var body = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value);
        Assert.True(body.GetProperty("ok").GetBoolean());
        Assert.Equal(JsonValueKind.Null, body.GetProperty("arrId").ValueKind);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AddAcceptedByTheArrIsInEvenWhenItsAnswerNeverArrives(bool stall)
    {
        // The arr answered 201; the body then breaks off (dropped connection) or never comes (deadline).
        _reply = async (request, ct) =>
        {
            if (request.Method != HttpMethod.Post)
                return Standard(request);
            await request.Content!.CopyToAsync(Stream.Null, ct);
            return new HttpResponseMessage(System.Net.HttpStatusCode.Created) { Content = new BrokenBody(stall) };
        };

        var result = await _controller.Add(new() { ItemId = _movie.Id, InstanceName = "movies", QualityProfileId = 4, RootFolderPath = "/movies" });

        var body = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value);
        Assert.True(body.GetProperty("ok").GetBoolean());
        Assert.Equal(JsonValueKind.Null, body.GetProperty("arrId").ValueKind);
    }

    /// <summary>A response body that fails once read: an IOException, or (stall) a read cancelled by the deadline.</summary>
    private sealed class BrokenBody(bool stall) : HttpContent
    {
        protected override Task SerializeToStreamAsync(Stream stream, System.Net.TransportContext? context) =>
            throw new IOException("connection reset");

        protected override Task<Stream> CreateContentReadStreamAsync(CancellationToken cancellationToken) =>
            stall ? throw new OperationCanceledException("deadline") : throw new IOException("connection reset");

        protected override bool TryComputeLength(out long length)
        {
            length = 0;
            return false;
        }
    }

    [Theory]
    [InlineData("""[{"id":7,"tvdbId":81189,"seasons":[{"seasonNumber":2}]}]""", "season not found")]
    [InlineData("""[{"id":7,"tvdbId":81189,"seasons":[{"seasonNumber":null}]}]""", "invalid response")]
    [InlineData("""[{"id":7,"tvdbId":81189}]""", "invalid response")]
    public async Task SeasonMustExistBeforeAnySeasonAction(string upstream, string reason)
    {
        Respond(request => request.Method == HttpMethod.Get && request.RequestUri!.AbsolutePath == "/api/v3/series"
            ? IntegrationTransport.Response(upstream) : Standard(request));

        var context = Ok<ArrContextDto>(await _controller.GetContext(_season.Id));
        Assert.Empty(context.Targets);
        Assert.Equal(reason, Assert.Single(context.Errors).Reason);
        var body = JsonSerializer.SerializeToElement(context, JsonDefaults.Options);
        Assert.Equal(reason == "season not found", body.GetProperty("resolutionComplete").GetBoolean());
        var auto = Ok<ArrDispatchResultDto>(await _controller.AutoSearch(new() { ItemId = _season.Id, InstanceName = "tv" }));
        Assert.Empty(auto.Dispatched);
        Assert.Equal(reason, Assert.Single(auto.Errors).Reason);
        var monitor = Ok<ArrDispatchResultDto>(await _controller.Monitor(new()
        {
            ItemId = _season.Id, InstanceName = "tv", Monitored = true
        }));
        Assert.Equal(reason, Assert.Single(monitor.Errors).Reason);
        Assert.Equal(reason, Ok<ArrReleaseListDto>(await _controller.ListReleases(_season.Id, "tv")).Error);
        var status = Ok<ArrItemStatusDto>(await _controller.GetStatus(_season.Id));
        Assert.Equal(reason == "season not found", status.IsComplete);
        Assert.Equal(5, _transport.Calls);
    }

    /// <summary>Tracking is unknown if each instance is unreachable or the pool is misconfigured.</summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ContextDistinguishesResolutionFailureFromAnAbsentTarget(bool duplicateNames)
    {
        Config.RadarrInstances = JsonSerializer.Serialize(new[]
        {
            new ArrInstance { Name = "movies", Url = "http://127.0.0.1", ApiKey = "rk" },
            new ArrInstance { Name = duplicateNames ? "movies" : "movies-alt", Url = "http://127.0.0.2", ApiKey = "rk2" }
        });
        Respond(_ => IntegrationTransport.Response(status: 503));

        var context = Ok<ArrContextDto>(await _controller.GetContext(_movie.Id));
        Assert.Empty(context.Targets);
        Assert.Equal(duplicateNames ? 1 : 2, context.Errors.Count);
        Assert.Equal(duplicateNames ? 0 : 2, _transport.Calls);
        var body = JsonSerializer.SerializeToElement(context, JsonDefaults.Options);
        Assert.False(body.GetProperty("resolutionComplete").GetBoolean());
    }

    [Theory]
    [InlineData("movies", """[{"id":42}]""", "invalid response")]
    [InlineData("tv", """[{"id":7}]""", "invalid response")]
    [InlineData("movies", """[{"id":42,"tmdbId":99}]""", "not tracked in this instance")]
    public async Task FilteredLookupsRequireAnExactProviderId(string instance, string upstream, string reason)
    {
        var item = instance == "movies" ? _movie.Id : _episode.Id;
        Respond(_ => IntegrationTransport.Response(upstream));
        var auto = Ok<ArrDispatchResultDto>(await _controller.AutoSearch(new() { ItemId = item, InstanceName = instance }));
        var monitor = Ok<ArrDispatchResultDto>(await _controller.Monitor(new() { ItemId = item, Monitored = true, InstanceName = instance }));
        Assert.Equal(reason == "not tracked in this instance" ? "not tracked in any configured instance" : reason,
            Assert.Single(auto.Errors).Reason);
        Assert.Equal(reason, Assert.Single(monitor.Errors).Reason);
        Assert.Equal(reason, Ok<ArrReleaseListDto>(await _controller.ListReleases(item, instance)).Error);
        Assert.Equal(3, _transport.Calls);
    }

    // The calendar shows what is monitored: a title added or switched here is in it at once, not when its minutes are over.
    [Theory]
    [InlineData("monitor")]
    [InlineData("add")]
    public async Task AWriteThatChangesWhatIsMonitoredForgetsTheCalendarsReleases(string action)
    {
        var reads = 0;
        Task<ArrRows<ArrItem>> Releases() => ArrReads.Calendar.GetAsync("month", _ => TimeSpan.FromMinutes(1),
            () => Task.FromResult(new ArrRows<ArrItem>([new ArrItem { Title = "read " + Interlocked.Increment(ref reads) }], [])), default);
        ArrReads.Calendar.Clear();
        await Releases();
        Assert.Equal("read 1", Assert.Single((await Releases()).Rows).Title);

        await (action == "monitor"
            ? _controller.Monitor(new() { ItemId = _movie.Id, InstanceName = "movies", Monitored = false })
            : _controller.Add(new() { ItemId = _movie.Id, InstanceName = "movies", QualityProfileId = 4, RootFolderPath = "/movies" }));

        Assert.Equal("read 2", Assert.Single((await Releases()).Rows).Title);
        ArrReads.Clear();
    }

    // Whoever loses the connection to it can open the calendar before it has ended, also while the service is still being asked.
    [Theory]
    [InlineData("monitor")]
    [InlineData("add")]
    public async Task TheCalendarIsCalledSettlingWhileATitleIsStillBeingAdded(string action)
    {
        ArrReads.Clear();
        var during = new List<bool>();
        Respond(request =>
        {
            during.Add(ArrReads.ReleasesSettling);
            return Standard(request);
        });

        await (action == "monitor"
            ? _controller.Monitor(new() { ItemId = _movie.Id, InstanceName = "movies", Monitored = false })
            : _controller.Add(new() { ItemId = _movie.Id, InstanceName = "movies", QualityProfileId = 4, RootFolderPath = "/movies" }));

        Assert.True(during.Count > 1, "asked before it was sent");
        Assert.DoesNotContain(false, during);
        ArrReads.Clear();
    }

    [Theory]
    [InlineData("auto")]
    [InlineData("monitor")]
    [InlineData("add")]
    public async Task SaveDuringItemLookupStopsTheOldWriteBeforeAnyUpstreamCall(string action)
    {
        var reached = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var resume = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _library.Setup(lib => lib.GetItemById(_movie.Id)).Returns(() =>
        {
            reached.TrySetResult();
            resume.Task.WaitAsync(Until.Hang).GetAwaiter().GetResult();
            return _movie;
        });

        var pending = Task.Run(() => action switch
        {
            "auto" => _controller.AutoSearch(new() { ItemId = _movie.Id, InstanceName = "movies" }),
            "monitor" => _controller.Monitor(new() { ItemId = _movie.Id, InstanceName = "movies", Monitored = false }),
            _ => _controller.Add(new() { ItemId = _movie.Id, InstanceName = "movies", QualityProfileId = 4, RootFolderPath = "/movies" })
        });
        await reached.Task.WaitAsync(Until.Hang);
        try
        {
            _fixture.Plugin.UpdateConfiguration(new PluginConfiguration { ArrSearchEnabled = false });
        }
        finally { resume.TrySetResult(); }

        var response = await pending;
        if (action == "add")
        {
            Assert.Equal("instance configuration changed; try again", Reason(response, 400));
            var body = JsonSerializer.SerializeToElement(Assert.IsType<BadRequestObjectResult>(response).Value);
            Assert.Equal("configurationChanged", body.GetProperty("code").GetString());
        }
        else
        {
            var result = Ok<ArrDispatchResultDto>(response);
            Assert.Empty(result.Dispatched);
            Assert.Equal("instance configuration changed; try again", Assert.Single(result.Errors).Reason);
        }
        Assert.Equal(0, _transport.Calls);
    }

    [Theory]
    [InlineData(false, null)]
    [InlineData(true, null)]
    [InlineData(false, "http://localhost:80")]
    [InlineData(false, "http://localhost.")]
    public async Task SeasonMonitorSerializesWithOtherSeasonAndSeriesWrites(bool seriesLevel, string? aliasUrl)
    {
        if (aliasUrl != null)
        {
            Config.SonarrInstances = JsonSerializer.Serialize(new[]
            {
                new ArrInstance { Name = "tv", Url = "http://LOCALHOST", ApiKey = "sk" },
                new ArrInstance { Name = "tv-alias", Url = aliasUrl, ApiKey = "sk" }
            });
        }

        var secondSeason = new Season { Id = Guid.NewGuid(), SeriesId = _series.Id, IndexNumber = 2 };
        _library.Setup(lib => lib.GetItemById(secondSeason.Id)).Returns(secondSeason);
        var firstWrite = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var secondLookup = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var finishFirst = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var gate = new object();
        var state = System.Text.Json.Nodes.JsonNode.Parse("""
            {"id":7,"tvdbId":81189,"monitored":true,"seasons":[{"seasonNumber":1,"monitored":true},{"seasonNumber":2,"monitored":true}]}
            """)!;
        var lookups = 0;
        _reply = async (request, ct) =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (request.Method == HttpMethod.Get)
            {
                if (path == "/api/v3/series" && Interlocked.Increment(ref lookups) == 2)
                    secondLookup.SetResult();
                lock (gate)
                    return IntegrationTransport.Response(path == "/api/v3/series" ? $"[{state}]" : state.ToJsonString());
            }

            var body = System.Text.Json.Nodes.JsonNode.Parse(await request.Content!.ReadAsStringAsync(ct))!;
            if (path == "/api/v3/series/editor")
            {
                lock (gate)
                    state["monitored"] = false;
            }
            else
            {
                if (body["seasons"]![0]!["monitored"]!.GetValue<bool>() == false)
                {
                    firstWrite.TrySetResult();
                    await finishFirst.Task.WaitAsync(ct);
                }
                lock (gate)
                    state = body;
            }
            return IntegrationTransport.Response();
        };

        var first = _controller.Monitor(new() { ItemId = _season.Id, InstanceName = "tv", Monitored = false });
        await firstWrite.Task.WaitAsync(Until.Hang);
        var second = _controller.Monitor(new()
        {
            ItemId = seriesLevel ? _series.Id : secondSeason.Id, InstanceName = aliasUrl != null ? "tv-alias" : "tv", Monitored = false
        });
        try
        {
            await secondLookup.Task.WaitAsync(Until.Hang);
            await IntegrationArrSearchTests.QueuesForTheSeries(_service, second);
        }
        finally { finishFirst.TrySetResult(); }

        Assert.Single(Ok<ArrDispatchResultDto>(await first).Dispatched);
        Assert.Single(Ok<ArrDispatchResultDto>(await second).Dispatched);
        Assert.False(state["seasons"]![0]!["monitored"]!.GetValue<bool>());
        Assert.False((seriesLevel ? state["monitored"] : state["seasons"]![1]!["monitored"])!.GetValue<bool>());
    }

    [Theory]
    [InlineData("monitor")]
    [InlineData("add")]
    public async Task SonarrWritesInvalidateFallbackEvenWithAnInflightRead(string action)
    {
        _series.ProviderIds.Remove("Tvdb");
        _series.ProviderIds["Imdb"] = "tt456";
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var resume = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var reads = 0;
        var written = false;
        _reply = async (request, ct) =>
        {
            switch (request.Method.Method, request.RequestUri!.PathAndQuery)
            {
                case ("GET", "/api/v3/series"):
                    if (Interlocked.Increment(ref reads) == 1)
                    {
                        entered.SetResult();
                        await resume.Task.WaitAsync(ct);
                        return IntegrationTransport.Response(action == "add" ? "[]" : """[{"id":7,"tmdbId":123,"monitored":true}]""");
                    }
                    return IntegrationTransport.Response(written
                        ? """[{"id":7,"tmdbId":123,"imdbId":"tt456","monitored":false}]"""
                        : """[{"id":7,"tmdbId":123,"monitored":true}]""");
                case ("GET", "/api/v3/series/7"):
                    return IntegrationTransport.Response(written ? """{"id":7,"monitored":false}""" : """{"id":7,"monitored":true}""");
                case ("GET", "/api/v3/series?tvdbId=81189"):
                    return IntegrationTransport.Response("""[{"id":7,"tvdbId":81189,"monitored":true}]""");
                case ("GET", "/api/v3/series/lookup?term=tvdb:81189"):
                    return IntegrationTransport.Response("""[{"tvdbId":81189,"languageProfileId":1}]""");
                case ("PUT", "/api/v3/series/editor"):
                case ("POST", "/api/v3/series"):
                    written = true;
                    return IntegrationTransport.Response("""{"id":7}""");
                default:
                    return Standard(request);
            }
        };
        var read = _controller.GetContext(_series.Id);
        await entered.Task.WaitAsync(Until.Hang);
        try
        {
            _series.ProviderIds["Tvdb"] = "81189";
            if (action == "add")
            {
                Assert.IsType<OkObjectResult>(await _controller.Add(new()
                {
                    ItemId = _series.Id, InstanceName = "tv", QualityProfileId = 4, RootFolderPath = "/movies", Monitored = false
                }));
            }
            else
                Assert.Single(Ok<ArrDispatchResultDto>(await _controller.Monitor(new()
                {
                    ItemId = _series.Id, InstanceName = "tv", Monitored = false
                })).Dispatched);
            _series.ProviderIds.Remove("Tvdb");
            // Reopen via IMDb only while the pre-write TMDB read is still pending.
            _series.ProviderIds.Remove("Tmdb");
        }
        finally { resume.TrySetResult(); }

        await read;
        var refreshed = Ok<ArrContextDto>(await _controller.GetContext(_series.Id));
        Assert.False(Assert.Single(refreshed.Targets).Monitored);
        Assert.Equal(2, reads);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task StatusIncludesLookupAndConfigurationErrors(bool lookupFailure)
    {
        Config.RadarrInstances = JsonSerializer.Serialize(new[]
        {
            new ArrInstance { Name = "movies", Url = "http://127.0.0.1", ApiKey = "rk" },
            new ArrInstance { Name = "extra", Url = "http://127.0.0.2", ApiKey = "extra" }
        }.Concat(lookupFailure ? [] : new[] { new ArrInstance { Name = "extra", Url = "http://127.0.0.3", ApiKey = "duplicate" } }));
        Respond(request => request.Headers.GetValues("X-Api-Key").Single() == "extra"
            ? IntegrationTransport.Response(status: 503) : Standard(request));

        var status = Ok<ArrItemStatusDto>(await _controller.GetStatus(_movie.Id));
        Assert.False(status.IsComplete);
        Assert.Equal("movies", Assert.Single(status.Items).InstanceName);
        var error = Assert.Single(status.Errors);
        Assert.Equal("extra", error.InstanceName);
        Assert.Equal(lookupFailure ? "HTTP 503" : "two instances share this name; rename one in the *arr settings", error.Reason);
        var context = Ok<ArrContextDto>(await _controller.GetContext(_movie.Id));
        foreach (var instanceError in new[] { error, Assert.Single(context.Errors) })
        {
            var json = JsonSerializer.SerializeToElement(instanceError, JsonDefaults.Options);
            if (lookupFailure)
            {
                var extra = Config.GetRadarrInstances().Single(instance => instance.Name == "extra");
                Assert.Equal(ArrInstanceConfiguration.Revision("radarr", extra), json.GetProperty("revision").GetString());
            }
            else
                Assert.False(json.TryGetProperty("revision", out _));
        }
    }

    [Fact]
    public async Task StatusGroupsOnlyRowsWithTheSameDownloadWithinAnInstance()
    {
        Config.SonarrInstances = JsonSerializer.Serialize(new[] { "tv", "extra" }
            .Select(name => new ArrInstance { Name = name, Url = "http://127.0.0.1", ApiKey = name }));
        Respond(request => request.RequestUri!.AbsolutePath == "/api/v3/queue"
            ? IntegrationTransport.Response("""
                {"records":[{"seriesId":7,"downloadId":"private-id","episodeNumber":1},
                            {"seriesId":7,"downloadId":"private-id","episodeNumber":2},
                            {"seriesId":7,"downloadId":"other","episodeNumber":3},
                            {"seriesId":7,"episodeNumber":4}]}
                """)
            : Standard(request));
        var status = Ok<ArrItemStatusDto>(await _controller.GetStatus(_series.Id));
        var items = JsonSerializer.SerializeToElement(status, JsonDefaults.Options).GetProperty("items").EnumerateArray().ToArray();
        var groups = items.Where(row => row.GetProperty("instanceName").GetString() == "tv")
            .Select(row => row.GetProperty("groupKey").GetString()).ToArray();
        Assert.Matches("^[0-9a-fA-F]{16}$", Assert.IsType<string>(groups[0]));
        Assert.Equal(groups[0], groups[1]);
        Assert.NotEqual(groups[0], groups[2]);
        Assert.Null(groups[3]);
        Assert.DoesNotContain(items.Where(row => row.GetProperty("instanceName").GetString() == "extra"),
            row => row.GetProperty("groupKey").GetString() == groups[0]);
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

    // The list an administrator is choosing from, and a search under way, outlive a save that has nothing to do with them.
    [Fact]
    public async Task AnUnrelatedSaveKeepsTheReleaseListAndTheSearchUnderWay()
    {
        var first = Ok<ArrReleaseListDto>(await _controller.ListReleases(_movie.Id, "movies"));
        var key = Assert.Single(first.Releases).Key;
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var resume = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _reply = async (request, ct) =>
        {
            if (request.RequestUri!.AbsolutePath == "/api/v3/movie")
            {
                entered.TrySetResult();
                await resume.Task.WaitAsync(ct);
            }
            return Standard(request);
        };

        var pending = _controller.ListReleases(_movie.Id, "movies");
        await entered.Task.WaitAsync(Until.Hang);
        var saved = JsonSerializer.Deserialize<PluginConfiguration>(JsonSerializer.Serialize(Config))!;
        saved.RandomButtonEnabled = !saved.RandomButtonEnabled;
        _fixture.Plugin.UpdateConfiguration(saved);
        resume.SetResult();

        Assert.Single(Ok<ArrReleaseListDto>(await pending).Releases);
        Assert.IsType<OkObjectResult>(await _controller.Grab(new() { ItemId = _movie.Id, Key = key }));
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
        await entered.Task.WaitAsync(Until.Hang);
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

    /// <summary>Context targets, status rows and queue errors identify the same destination as Add options.</summary>
    [Fact]
    public async Task ManageResponsesUseTheAddOptionsRevision()
    {
        const string revision = "84fd04791a0e8db8";
        var options = Ok<ArrAddOptionsDto>(await _controller.GetAddOptions(_movie.Id, "movies"));
        Assert.Equal(revision, options.Revision);

        // Error first, then change the key to invalidate that queue snapshot without changing the revision.
        Respond(request => request.RequestUri!.AbsolutePath == "/api/v3/queue"
            ? IntegrationTransport.Response(status: 500) : Standard(request));
        var failure = Ok<ArrItemStatusDto>(await _controller.GetStatus(_movie.Id));
        Respond(request => request.RequestUri!.AbsolutePath == "/api/v3/queue"
            ? IntegrationTransport.Response("""{"records":[{"movieId":42}]}""") : Standard(request));
        Config.RadarrInstances = """[{"Name":"movies","Url":"http://127.0.0.1","ApiKey":"new-key"}]""";
        var status = Ok<ArrItemStatusDto>(await _controller.GetStatus(_movie.Id));
        var context = Ok<ArrContextDto>(await _controller.GetContext(_movie.Id));
        foreach (var entry in new object[] { Assert.Single(context.Targets), Assert.Single(status.Items), Assert.Single(failure.Errors) })
        {
            var json = JsonSerializer.SerializeToElement(entry, JsonDefaults.Options);
            Assert.Equal(revision, json.GetProperty("revision").GetString());
        }
    }

    [Fact]
    public async Task MovieStatusUsesOnlyTrackingInstancesAndFiltersByLocalId()
    {
        var locations = Config.GetRadarrInstances();
        locations.Add(new ArrInstance { Name = "other", Url = "http://127.0.0.1", ApiKey = "other-key" });
        Config.RadarrInstances = JsonSerializer.Serialize(locations);
        Respond(request => request.Headers.GetValues("X-Api-Key").Single() == "other-key"
            ? IntegrationTransport.Response("[]") : Standard(request));
        var status = Ok<ArrItemStatusDto>(await _controller.GetStatus(_movie.Id));
        var row = Assert.Single(status.Items);
        Assert.Equal("movies", row.InstanceName);
        Assert.Equal("radarr", row.Service);
        Assert.Equal("downloadclientunavailable", row.Status);
        Assert.Null(row.Progress);
        Assert.Null(row.SeasonNumber);
        Assert.Empty(status.Errors);
        Assert.True(status.IsComplete);
        Assert.Contains("/api/v3/queue?movieIds=42&includeMovie=false&pageSize=200&sortKey=added&sortDirection=ascending&page=1", _requests);
        Assert.DoesNotContain(_requests, path => path.Contains("series", StringComparison.Ordinal));
        // The release title and quality tell two downloads apart (N5); nothing else of the record is sent.
        Assert.Equal("Secret.2010.1080p.BluRay", row.ReleaseTitle);
        Assert.Equal("Bluray-1080p", row.Quality);
        var json = JsonSerializer.Serialize(status);
        foreach (var field in new[] { "\"title\"", "subtitle", "posterUrl", "movieId", "downloadId", "SECRET-DOWNLOAD-ID", "outputPath" })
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
        Assert.Contains("/api/v3/queue?seriesIds=7&includeEpisode=true&pageSize=1000&sortKey=added&sortDirection=ascending&page=1", _requests);
        Assert.Contains(status.Items, row => row.EpisodeNumber == 2 && row.Progress == 50 && row.Status == "importblocked");
        Assert.Contains(status.Items, row => row.EpisodeNumber == 3 && row.Progress == null && row.Status == "unknown");
    }

    /// <summary>The same pending Sonarr release shows as fallback in Manage and Downloads.</summary>
    [Fact]
    public async Task FallbackQueueStatusAgreesBetweenManageAndDownloads()
    {
        Config.RadarrInstances = "[]";
        const string records = """
            {"records":[{"seriesId":7,"series":{"title":"Series","tmdbId":123},
                         "episode":{"seasonNumber":1,"episodeNumber":2},"status":"fallback","size":100,"sizeleft":100}]}
            """;
        Respond(request => request.RequestUri!.AbsolutePath == "/api/v3/queue"
            ? IntegrationTransport.Response(records)
            : Standard(request));

        var manage = Ok<ArrItemStatusDto>(await _controller.GetStatus(_series.Id));
        var downloads = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await Downloads().GetDownloadQueue()).Value);
        var downloadsStatus = Assert.Single(downloads.GetProperty("items").EnumerateArray()).GetProperty("status").GetString();
        Assert.Equal("fallback", downloadsStatus);
        Assert.Equal(downloadsStatus, Assert.Single(manage.Items).Status);
    }

    [Fact]
    public async Task StatusListsTrackingInstancesWithRevisionsWhenTheQueueIsEmpty()
    {
        Respond(request => request.RequestUri!.AbsolutePath == "/api/v3/queue"
            ? IntegrationTransport.Response("""{"records":[],"totalRecords":0}""")
            : Standard(request));

        var context = Ok<ArrContextDto>(await _controller.GetContext(_movie.Id));
        var status = Ok<ArrItemStatusDto>(await _controller.GetStatus(_movie.Id));
        Assert.Empty(status.Items);
        Assert.True(status.IsComplete);
        var targets = JsonSerializer.SerializeToElement(status, JsonDefaults.Options).GetProperty("targets");
        var target = Assert.Single(targets.EnumerateArray());
        Assert.Equal("movies", target.GetProperty("instanceName").GetString());
        Assert.Equal(Assert.Single(context.Targets).Revision, target.GetProperty("revision").GetString());
    }

    [Fact]
    public async Task StatusReportsAnEmptyTrackingSetAfterTheOnlyInstanceIsRemoved()
    {
        Assert.Single(Ok<ArrContextDto>(await _controller.GetContext(_movie.Id)).Targets);
        Config.RadarrInstances = "[]";

        var status = Ok<ArrItemStatusDto>(await _controller.GetStatus(_movie.Id));
        Assert.True(status.IsComplete);
        Assert.Empty(JsonSerializer.SerializeToElement(status, JsonDefaults.Options).GetProperty("targets").EnumerateArray());
    }

    [Fact]
    public async Task StatusWithoutIdentityDoesNotLookUp()
    {
        var status = Ok<ArrItemStatusDto>(await _controller.GetStatus(_unidentified));
        Assert.Empty(status.Items);
        Assert.Empty(status.Errors);
        Assert.True(status.IsComplete);
        Assert.False(JsonSerializer.SerializeToElement(status, JsonDefaults.Options).TryGetProperty("targets", out _));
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

    [Theory]
    [InlineData(1)]
    [InlineData(null)]
    public async Task QueueStatusIsCompleteWhenTheFirstPageHasAllRows(int? totalRecords)
    {
        var records = JsonSerializer.Serialize(new { totalRecords, records = new[] { new { movieId = 42, status = "queued" } } });
        Respond(request => request.RequestUri!.AbsolutePath == "/api/v3/queue"
            ? IntegrationTransport.Response(records) : Standard(request));
        var status = Ok<ArrItemStatusDto>(await _controller.GetStatus(_movie.Id));
        Assert.Single(status.Items);
        Assert.True(status.IsComplete);
        Assert.Empty(status.Errors);
        Assert.Single(_requests, path => path.StartsWith("/api/v3/queue?", StringComparison.Ordinal));
    }

    /// <summary>Additional pages retain item and episode filtering, and a failed page preserves earlier rows.</summary>
    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task QueueStatusReadsLaterPages(bool sonarr, bool secondPageFails)
    {
        var first = sonarr
            ? """{"totalRecords":4,"records":[{"seriesId":7,"episodeId":701,"title":"first"},{"seriesId":7,"episodeId":702,"title":"second"}]}"""
            : """{"totalRecords":3,"records":[{"movieId":42,"title":"first"},{"movieId":42,"title":"second"}]}""";
        var second = sonarr
            ? """{"totalRecords":4,"records":[{"seriesId":7,"episodeId":701,"title":"third"},{"seriesId":7,"episodeId":703,"title":"other episode"}]}"""
            : """{"totalRecords":3,"records":[{"movieId":42,"title":"third"}]}""";
        Respond(request => request.RequestUri!.AbsolutePath != "/api/v3/queue" ? Standard(request)
            : !request.RequestUri.Query.Contains("&page=2", StringComparison.Ordinal) ? IntegrationTransport.Response(first)
            : secondPageFails ? IntegrationTransport.Response(status: 503) : IntegrationTransport.Response(second));

        var status = Ok<ArrItemStatusDto>(await _controller.GetStatus(sonarr ? _episode.Id : _movie.Id));
        Assert.Equal(!secondPageFails, status.IsComplete);
        Assert.Equal(secondPageFails ? ["first", "second"] : new[] { "first", "second", "third" },
            status.Items.Select(row => row.ReleaseTitle));
        if (secondPageFails)
            Assert.Equal("queue page 2: HTTP 503", Assert.Single(status.Errors).Reason);
        else
            Assert.Empty(status.Errors);
        var prefix = sonarr ? "/api/v3/queue?seriesIds=7&includeEpisode=true&pageSize=1000"
            : "/api/v3/queue?movieIds=42&includeMovie=false&pageSize=200";
        Assert.Equal(new[] { prefix + "&sortKey=added&sortDirection=ascending&page=1", prefix + "&sortKey=added&sortDirection=ascending&page=2" },
            _requests.Where(path => path.StartsWith("/api/v3/queue?", StringComparison.Ordinal)));
    }

    /// <summary>The read cap counts upstream records before filtering or applying the response cap.</summary>
    [Fact]
    public async Task QueueStatusStopsAtTheReadCap()
    {
        var records = JsonSerializer.Serialize(new
        {
            totalRecords = 1001,
            records = Enumerable.Repeat(new { movieId = 99 }, 199).Append(new { movieId = 42 })
        });
        Respond(request => request.RequestUri!.AbsolutePath == "/api/v3/queue"
            ? IntegrationTransport.Response(records) : Standard(request));

        var status = Ok<ArrItemStatusDto>(await _controller.GetStatus(_movie.Id));
        Assert.Equal(5, status.Items.Count);
        Assert.False(status.IsComplete);
        Assert.Equal("the queue lists 1001 rows; only the first 1000 were read", Assert.Single(status.Errors).Reason);
        Assert.Equal(5, _requests.Count(path => path.StartsWith("/api/v3/queue?", StringComparison.Ordinal)));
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
        var downloads = Downloads();
        var pending = downloads.GetDownloadQueue();
        await entered.Task.WaitAsync(Until.Hang);
        var action = Ok<ArrDispatchResultDto>(await _controller.AutoSearch(new() { ItemId = _movie.Id }));
        Assert.Single(action.Dispatched);
        resume.SetResult();
        Assert.IsType<OkObjectResult>(await pending);
        Assert.IsType<OkObjectResult>(await downloads.GetDownloadQueue());
        Assert.IsType<OkObjectResult>(await downloads.GetDownloadQueue());
        Assert.Equal(2, queueCalls);
    }

    [Fact]
    public async Task ConfigurationSavePreventsAnInflightHistoryReadFromRepopulatingCache()
    {
        // A Downloads history read already waiting on the arr when the admin saves the plugin configuration
        // (a new URL or key) must not put what it read back into the shared cache the save just cleared.
        SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        Config.SonarrInstances = "[]";
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var resume = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var historyCalls = 0;
        _reply = async (request, ct) =>
        {
            if (request.RequestUri!.AbsolutePath != "/api/v3/history")
                return Standard(request);
            var call = Interlocked.Increment(ref historyCalls);
            if (call == 1)
            {
                entered.SetResult();
                await resume.Task.WaitAsync(ct);
            }
            var title = call == 1 ? "Before save" : "After save";
            return IntegrationTransport.Response(
                "{\"records\":[{\"eventType\":\"downloadFolderImported\",\"date\":\"2026-01-01T00:00:00Z\",\"movie\":{\"title\":\""
                + title + "\",\"tmdbId\":27205}}]}");
        };
        var downloads = Downloads();
        static string Title(IActionResult result) => JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value)
            .GetProperty("items")[0].GetProperty("title").GetString()!;

        var pending = downloads.GetDownloadHistory();
        await entered.Task.WaitAsync(Until.Hang);
        SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        resume.SetResult();
        Assert.Equal("Before save", Title(await pending));

        Assert.Equal("After save", Title(await downloads.GetDownloadHistory()));
        Assert.Equal("After save", Title(await downloads.GetDownloadHistory()));
        Assert.Equal(2, historyCalls);
    }

    /// <summary>A config replacement during the ownership lookup cannot cache the old instance's rows.</summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ConfigReplacementDuringDownloadsOwnershipLookupDoesNotCacheOldRows(bool history)
    {
        SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        Config.SonarrInstances = "[]";
        Config.JellyseerrEnabled = true;
        Config.JellyseerrAutoImportUsers = false;
        Config.JellyseerrUrls = "http://private-seerr.invalid";
        Config.JellyseerrApiKey = "seerr-key";
        Config.DownloadsFilterByUserRequests = true;
        Config.DownloadsShowHistory = true;
        Config.DownloadsHistoryAdminOnly = false;
        Config.DownloadsPageEnabled = true;

        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var resume = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var replacementCalls = 0;
        var arrPath = history ? "/api/v3/history" : "/api/v3/queue";
        _reply = async (request, ct) =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path == "/api/v1/user")
                return IntegrationTransport.Response(JsonSerializer.Serialize(new { results = new[] { new { id = 27, jellyfinUserId = _caller.ToString("N") } } }));
            if (path == "/api/v1/request")
            {
                Assert.Equal("27", request.Headers.GetValues("X-Api-User").Single());
                entered.SetResult();
                await resume.Task.WaitAsync(Until.Hang, ct);
                return IntegrationTransport.Response("""
                    {"results":[{"id":1,"type":"movie","status":2,"media":{"tmdbId":27205,"mediaType":"movie","status":3},"requestedBy":{"id":27}}]}
                    """);
            }
            Assert.Equal(arrPath, path);
            var replaced = request.RequestUri.Host == "127.0.0.2";
            if (replaced)
                Interlocked.Increment(ref replacementCalls);
            var title = replaced ? "New instance" : "Old instance";
            return IntegrationTransport.Response(JsonSerializer.Serialize(new
            {
                records = new[]
                {
                    new { eventType = "downloadFolderImported", date = "2026-01-01T00:00:00Z", status = "queued", movie = new { title, tmdbId = 27205 } }
                }
            }));
        };

        var viewer = Downloads();
        viewer.HttpContext.User = Principal(false, _caller);
        var admin = Downloads();
        var pending = history ? viewer.GetDownloadHistory() : viewer.GetDownloadQueue();
        var oldConfig = Config;
        var replacement = new PluginConfiguration
        {
            SonarrInstances = "[]",
            RadarrInstances = JsonSerializer.Serialize(new[] { new ArrInstance { Name = "movies", Url = "http://127.0.0.2", ApiKey = "replacement" } })
        };
        try
        {
            await entered.Task.WaitAsync(Until.Hang);
            // Jellyfin replaces the configuration object, then JE's save handler clears the caches.
            _fixture.Plugin.UpdateConfiguration(replacement);
            Assert.NotSame(oldConfig, Config);
            Assert.Same(replacement, Config);
        }
        finally { resume.TrySetResult(); }

        var viewerRows = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await pending).Value).GetProperty("items");
        Assert.Equal("Old instance", Assert.Single(viewerRows.EnumerateArray()).GetProperty("title").GetString());
        var next = history ? await admin.GetDownloadHistory() : await admin.GetDownloadQueue();
        var adminRows = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(next).Value).GetProperty("items");
        Assert.Equal("New instance", Assert.Single(adminRows.EnumerateArray()).GetProperty("title").GetString());
        Assert.Equal(1, replacementCalls);
    }

    [Theory]
    [InlineData("context")]
    [InlineData("releases")]
    [InlineData("add-options")]
    [InlineData("status")]
    [InlineData("queue")]
    [InlineData("history")]
    public async Task AReadTheAdminLeavesEndsQuietlyWhileADeadlineStillAnswers(string route)
    {
        // Jellyfin cancels RequestAborted when the browser goes away; that is not a server error.
        using var left = new CancellationTokenSource();
        var downloads = Downloads();
        _controller.HttpContext.RequestAborted = left.Token;
        downloads.HttpContext.RequestAborted = left.Token;
        _reply = async (_, ct) =>
        {
            left.Cancel();
            await Task.Delay(Timeout.Infinite, ct);
            throw new InvalidOperationException("unreachable");
        };
        var quiet = Assert.IsType<StatusCodeResult>(await Read(route, downloads));
        Assert.Equal(499, quiet.StatusCode);

        // Any other cancellation (an upstream deadline) is still answered as before.
        _controller.HttpContext.RequestAborted = default;
        downloads.HttpContext.RequestAborted = default;
        SeerrCaches.InvalidateArrQueueCache();
        _reply = (_, _) => throw new TaskCanceledException("deadline");
        Assert.IsType<OkObjectResult>(await Read(route, downloads));
    }

    [Theory]
    [InlineData("grab")]
    [InlineData("monitor")]
    [InlineData("add")]
    public async Task AWriteTheAdminLeftBeforeItWasSentEndsQuietlyAndIsNotAudited(string action)
    {
        var key = Assert.Single(Ok<ArrReleaseListDto>(await _controller.ListReleases(_movie.Id, "movies")).Releases).Key;
        using var left = new CancellationTokenSource();
        _controller.HttpContext.RequestAborted = left.Token;
        _reply = async (request, ct) =>
        {
            if (request.Method == HttpMethod.Get)
                return Standard(request);
            left.Cancel();
            await Task.Delay(Timeout.Infinite, ct);
            throw new InvalidOperationException("unreachable");
        };

        var result = action switch
        {
            "grab" => await _controller.Grab(new() { ItemId = _movie.Id, Key = key }),
            "monitor" => await _controller.Monitor(new() { ItemId = _movie.Id, InstanceName = "movies", Monitored = false }),
            _ => await _controller.Add(new() { ItemId = _movie.Id, InstanceName = "movies", QualityProfileId = 4, RootFolderPath = "/movies" })
        };

        Assert.Equal(499, Assert.IsType<StatusCodeResult>(result).StatusCode);
        Assert.Empty(AuditLines());
    }

    [Fact]
    public async Task AutoSearchTheAdminLeavesBetweenInstancesStillAuditsWhatWasSent()
    {
        Config.RadarrInstances = JsonSerializer.Serialize(new[] { "first", "second" }
            .Select(name => new ArrInstance { Name = name, Url = "http://127.0.0.1", ApiKey = name }));
        using var left = new CancellationTokenSource();
        _controller.HttpContext.RequestAborted = left.Token;
        _reply = async (request, ct) =>
        {
            if (request.Method == HttpMethod.Get || request.Headers.GetValues("X-Api-Key").Single() == "first")
                return Standard(request);
            // The tab closes while the second command is still connecting: it is never sent.
            left.Cancel();
            await Task.Delay(Timeout.Infinite, ct);
            throw new InvalidOperationException("unreachable");
        };

        var result = Ok<ArrDispatchResultDto>(await _controller.AutoSearch(new() { ItemId = _movie.Id }));

        Assert.Equal("first", Assert.Single(result.Dispatched).InstanceName);
        Assert.False(Assert.Single(result.Errors).OutcomeUnknown);
        var audit = Assert.Single(AuditLines());
        Assert.Contains("searched for \"Movie\" on first (radarr)", audit, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("grab", true)]
    [InlineData("add", true)]
    [InlineData("monitor", true)]
    [InlineData("auto", true)]
    [InlineData("grab", false)]
    public async Task AFailedUserLookupNeverHidesAWriteThatWasSentOrItsAuditLine(string action, bool throws)
    {
        var key = Assert.Single(Ok<ArrReleaseListDto>(await _controller.ListReleases(_movie.Id, "movies")).Releases).Key;
        if (throws)
            _users.Setup(users => users.GetUserById(_caller)).Throws(new InvalidOperationException("user database is locked"));
        Respond(request => action == "add" && request.RequestUri!.Query == "?tmdbId=27205"
            ? IntegrationTransport.Response("[]") : Standard(request));

        var result = action switch
        {
            "grab" => await _controller.Grab(new() { ItemId = _movie.Id, Key = key }),
            "add" => await _controller.Add(new() { ItemId = _movie.Id, InstanceName = "movies", QualityProfileId = 4, RootFolderPath = "/movies" }),
            "monitor" => await _controller.Monitor(new() { ItemId = _movie.Id, InstanceName = "movies", Monitored = false }),
            _ => await _controller.AutoSearch(new() { ItemId = _movie.Id })
        };

        var body = Assert.IsType<OkObjectResult>(result).Value;
        if (action is "grab" or "add")
            Assert.True(JsonSerializer.SerializeToElement(body).GetProperty("ok").GetBoolean());
        // A signed-in user is never written down as an API key.
        Assert.Contains($"user {_caller:N} ", Assert.Single(AuditLines()), StringComparison.Ordinal);
    }

    private Task<IActionResult> Read(string route, JeDownloadsController downloads) => route switch
    {
        "context" => _controller.GetContext(_movie.Id),
        "releases" => _controller.ListReleases(_movie.Id, "movies"),
        "add-options" => _controller.GetAddOptions(_movie.Id, "movies"),
        "status" => _controller.GetStatus(_movie.Id),
        "queue" => downloads.GetDownloadQueue(),
        _ => downloads.GetDownloadHistory()
    };

    private List<string> AuditLines() => Directory.GetFiles(_fixture.Core.Root, "JellyfinEnhanced_*.log")
        .SelectMany(File.ReadAllLines)
        .Where(line => line.Contains("[INFO] [Arr Search]", StringComparison.Ordinal) || line.Contains("[WARN] [Arr Search] user ", StringComparison.Ordinal))
        .ToList();

    [Fact]
    public void PublicConfigHasBothFlagsAndPrivateConfigDoesNotShipApiKeys()
    {
        Assert.False(new PluginConfiguration().ArrSearchEnabled);
        Assert.False(new PluginConfiguration().ArrSearchManageEnabled);
        var main = Platform();
        var publicConfig = JsonSerializer.SerializeToElement(Assert.IsType<JsonResult>(main.GetPublicConfig()).Value);
        Assert.True(publicConfig.GetProperty("ArrSearchEnabled").GetBoolean());
        Assert.True(publicConfig.GetProperty("ArrSearchManageEnabled").GetBoolean());
        Assert.False(publicConfig.TryGetProperty("RadarrInstances", out _));
        var privateConfig = JsonSerializer.SerializeToElement(Assert.IsType<JsonResult>(main.GetPrivateConfig()).Value);
        Assert.False(privateConfig.TryGetProperty("ArrSearchEnabled", out _));
        var row = privateConfig.GetProperty("RadarrInstances")[0];
        Assert.Equal("http://127.0.0.1", row.GetProperty("Url").GetString());
        Assert.False(row.TryGetProperty("ApiKey", out _));
    }

    [Fact]
    public void PublicPayloadTableDocumentsEveryReturnedField()
    {
        var publicConfig = JsonSerializer.SerializeToElement(Assert.IsType<JsonResult>(Platform().GetPublicConfig()).Value);
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root != null && !File.Exists(Path.Combine(root.FullName, "docs", "advanced", "api.md")))
            root = root.Parent;
        Assert.NotNull(root);
        var docs = File.ReadAllText(Path.Combine(root.FullName, "docs", "advanced", "api.md"));
        var table = docs.Split("??? note \"Public payload field types\"", 2)[1].Split("Private configuration", 2)[0];
        var missing = publicConfig.EnumerateObject().Select(field => field.Name)
            .Where(name => !table.Contains("`" + name + "`", StringComparison.Ordinal)).ToArray();
        Assert.True(missing.Length == 0, "Missing public config fields: " + string.Join(", ", missing));
    }

    private JeDownloadsController Downloads()
    {
        var downloads = (JeDownloadsController)ApiAssetTests.Controller(typeof(JeDownloadsController), _fixture.Core, _transport, _users.Object,
            new Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental.SeerrParentalFilter(_transport, _users.Object,
                Mock.Of<MediaBrowser.Model.Globalization.ILocalizationManager>(), Mock.Of<MediaBrowser.Controller.Configuration.IServerConfigurationManager>(), _fixture.Core.Logger));
        downloads.HttpContext.User = Principal(true, _caller);
        return downloads;
    }

    private JePlatformController Platform()
    {
        var maintenance = new MaintenanceModeService(_users.Object, Mock.Of<ISessionManager>(), _fixture.Core.Paths.Object, _fixture.Core.Logger);
        var platform = ApiAssetTests.Controller(_fixture.Core, _transport, _library.Object, _users.Object, maintenance);
        platform.HttpContext.User = Principal(true, _caller);
        return platform;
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
        "/api/v3/series" => """[{"id":7,"tvdbId":81189,"seasons":[{"seasonNumber":1}]}]""",
        "/api/v3/episode" => """[{"id":701,"seasonNumber":1,"episodeNumber":2},{"id":702,"seasonNumber":1,"episodeNumber":3}]""",
        "/api/v3/release" => """[{"guid":"secret-release-id","indexerId":3}]""",
        "/api/v3/qualityprofile" => """[{"id":4,"name":"HD"}]""",
        "/api/v3/rootfolder" => """[{"path":"/movies","freeSpace":200}]""",
        "/api/v3/movie/lookup" => """[{"tmdbId":27205}]""",
        "/api/v3/queue" when request.Headers.GetValues("X-Api-Key").Single() == "rk" => """
        {"records":[{"movieId":42,"title":"Secret.2010.1080p.BluRay","posterUrl":"Secret","downloadId":"SECRET-DOWNLOAD-ID","outputPath":"/downloads/x",
                     "quality":{"quality":{"id":7,"name":"Bluray-1080p"}},"status":"downloadClientUnavailable","size":0,"sizeleft":0},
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
