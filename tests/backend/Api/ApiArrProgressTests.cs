using System.Net;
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
using Jellyfin.Plugin.JellyfinEnhanced.Controllers;
using Jellyfin.Plugin.JellyfinEnhanced.Services.Acquire;
using Jellyfin.Plugin.JellyfinEnhanced.Services.ArrSearch;
using MediaBrowser.Common.Api;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Moq;
using static JE.Tests.IntegrationArrBridgeTests;

namespace JE.Tests;

[Collection("Plugin singleton")]
public sealed class ApiArrProgressTests : IDisposable
{
    private readonly ApiPluginFixture _fixture = new();
    private readonly ILibraryManager _previousLibrary = BaseItem.LibraryManager;
    private readonly ILogger<BaseItem> _previousLogger = BaseItem.Logger;
    private readonly Mock<ILibraryManager> _manager = new();
    private readonly Mock<IUserManager> _users = new();
    private readonly Dictionary<Guid, BaseItem> _items = [];
    private readonly Folder _root = new() { Id = Guid.NewGuid(), Name = "Private library" };
    private readonly User _viewer = new("tester", "default", "default") { Id = Guid.NewGuid() };
    private readonly ArrQueueSnapshot _queue = new();
    private readonly BridgeImportReadiness _readiness = new();
    private readonly ArrProgressController _controller;
    private PluginConfiguration Config => _fixture.Plugin.Configuration;

    public ApiArrProgressTests()
    {
        Config.ArrSearchEnabled = true;
        Config.RadarrInstances = JsonSerializer.Serialize(new[] { Instance("radarr") });
        Config.SonarrInstances = JsonSerializer.Serialize(new[] { Instance("sonarr") });
        _users.Setup(u => u.GetUserById(_viewer.Id)).Returns(_viewer);
        _viewer.SetPermission(PermissionKind.EnableAllFolders, true);
        _manager.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => _items.GetValueOrDefault(id));
        _manager.Setup(l => l.GetCollectionFolders(It.IsAny<BaseItem>())).Returns([_root]);
        _manager.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) =>
            _items.Values.Where(item => query.IncludeItemTypes.Contains(item switch
            {
                Movie => BaseItemKind.Movie,
                Series => BaseItemKind.Series,
                Episode => BaseItemKind.Episode,
                _ => BaseItemKind.Folder,
            })).ToList());
        BaseItem.LibraryManager = _manager.Object;
        BaseItem.Logger = NullLogger<BaseItem>.Instance;
        _items[_root.Id] = _root;
        _controller = new(new ArrProgressService(_queue, _readiness, _manager.Object), _users.Object, _manager.Object)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = Principal(true) } },
        };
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
        var type = typeof(ArrProgressController);
        Assert.Equal(4, type.GetMethods().Count(method => method.IsDefined(typeof(HttpMethodAttribute), true)));
        Assert.Equal(Policies.RequiresElevation, type.GetCustomAttribute<AuthorizeAttribute>()?.Policy);
        Assert.True(type.GetCustomAttribute<ResponseCacheAttribute>()?.NoStore);
        Assert.Equal(ResponseCacheLocation.None, type.GetCustomAttribute<ResponseCacheAttribute>()?.Location);
        _controller.HttpContext.User = Principal(false);
        Assert.All(Routes(), result => Assert.IsType<ForbidResult>(result));
        _controller.HttpContext.User = Principal(true);
        Config.ArrSearchEnabled = false;
        Assert.All(Routes(), result => Assert.Equal("disabled", Code(result)));
        Config.ArrSearchEnabled = true;
        Config.ArrStatusArtworkProgressEnabled = false;
        Assert.Equal("disabled", Code(_controller.Batch(JsonSerializer.SerializeToElement(new { ids = new[] { Guid.NewGuid() } }))));
        Assert.Equal("gone", Code(_controller.Item(Guid.NewGuid().ToString("N"))));
        Assert.Equal(JsonValueKind.Null, Body(_controller.Arrival(null, null, null)).GetProperty("openItemId").ValueKind);
        Body(_controller.Revision());
        Config.ArrArrivalEnabled = false;
        Assert.All(Routes(), result => Assert.Equal("disabled", Code(result)));
        _manager.Verify(l => l.GetItemList(It.IsAny<InternalItemsQuery>()), Times.Never());
    }

    [Fact]
    public async Task HttpRevisionRequiresAdminAndDisabledErrorsRemainNoStore()
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Services.AddAuthentication("test").AddScheme<AuthenticationSchemeOptions, TestAuthentication>("test", _ => { });
        builder.Services.AddAuthorization(options => options.AddPolicy(Policies.RequiresElevation,
            policy => policy.RequireAuthenticatedUser().RequireRole("Administrator")));
        builder.Services.AddSingleton(_manager.Object);
        builder.Services.AddSingleton(_users.Object);
        builder.Services.AddSingleton(_queue);
        builder.Services.AddSingleton(_readiness);
        builder.Services.AddSingleton<ArrProgressService>();
        builder.Services.AddControllers().AddApplicationPart(typeof(ArrProgressController).Assembly);
        await using var app = builder.Build();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapControllers();
        await app.StartAsync();

        using var client = app.GetTestClient();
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
        Assert.Equal("gone", Code(_controller.Item(movie.Id.ToString())));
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
        var before = Body(_controller.Revision()).GetProperty("rev").GetString();
        _readiness.Begin(e3.Path, "sonarr:1", "tv:tvdb:42", 1, 3, 3);

        var item = Body(_controller.Item(e3.Id.ToString()));
        Assert.Equal("tv:tvdb:42:s1:e3", item.GetProperty("key").GetString());
        Assert.Equal(series.Id.ToString("N"), item.GetProperty("parentId").GetString());
        Assert.False(item.GetProperty("ready").GetBoolean());
        Assert.Equal("almost", item.GetProperty("progress").GetProperty("mode").GetString());
        Assert.Equal(2, item.GetProperty("next").GetInt32());
        Assert.NotEqual(before, item.GetProperty("rev").GetString());

        var seriesDetail = Body(_controller.Item(series.Id.ToString()));
        Assert.True(seriesDetail.GetProperty("ready").GetBoolean());
        Assert.Equal(1, seriesDetail.GetProperty("readyEpisodes").GetInt32());
        Assert.Equal(JsonValueKind.Null, seriesDetail.GetProperty("parentId").ValueKind);
        Config.ArrStatusArtworkProgressEnabled = false;
        Assert.Equal(JsonValueKind.Null, Body(_controller.Item(e3.Id.ToString())).GetProperty("progress").ValueKind);
        AssertNoTitlesOrPaths(item);
        AssertNoTitlesOrPaths(seriesDetail);
    }

    [Fact]
    public void ItemFingerprintChangesWhenSamePathVersionIsReadAgainAndQueueRemovalHasATail()
    {
        var movie = AddMovie("/movies/Dune/main.mkv", _root.Id);
        Publish("radarr", new ArrProgressRow(1, 7, 42, null, null, null, null, null, "pct", 100, true));
        Assert.True(movie.IsVisibleStandalone(_viewer));
        var initial = Body(_controller.Item(movie.Id.ToString()));
        Assert.Equal(1, initial.GetProperty("versions").GetInt32());
        movie.DateModified = movie.DateModified.AddSeconds(1);
        movie.Size = 999;
        Publish("radarr");
        var current = Body(_controller.Item(movie.Id.ToString()));
        Assert.NotEqual(initial.GetProperty("fp").GetString(), current.GetProperty("fp").GetString());
        Assert.NotEqual(initial.GetProperty("rev").GetString(), current.GetProperty("rev").GetString());
        Assert.Equal(3, current.GetProperty("next").GetInt32());
        Assert.Equal(JsonValueKind.Null, current.GetProperty("progress").ValueKind);
        Assert.True(current.GetProperty("ready").GetBoolean());
        AssertNoTitlesOrPaths(current);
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

#if JF12
    [Fact]
    public void OwnedVersionMovesToThePrimaryOnJellyfin12()
    {
        var primary = AddMovie("/movies/Dune/main.mkv", _root.Id);
        var owned = AddMovie("/movies/Dune/other.mkv", _root.Id);
        owned.OwnerId = primary.Id;
        owned.PrimaryVersionId = primary.Id;
        Assert.Equal(primary.Id.ToString("N"), Open(owned.Id, _root.Id, "movie:tmdb:42"));
        Assert.Null(Open(primary.Id, _root.Id, "movie:tmdb:42"));
    }
#endif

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

    private ClaimsPrincipal Principal(bool admin) => new(new ClaimsIdentity([
        new Claim("Jellyfin-UserId", _viewer.Id.ToString()),
        new Claim(ClaimTypes.Role, admin ? "Administrator" : "User"),
    ], "test"));

    private IActionResult[] Routes() => [Batch(Guid.NewGuid().ToString()), _controller.Revision(),
        _controller.Item(Guid.NewGuid().ToString()), _controller.Arrival(null, null, null)];

    private IActionResult Batch(params string[] ids) => _controller.Batch(JsonSerializer.SerializeToElement(new { ids }));

    private static JsonElement Body(IActionResult result)
    {
        var json = Assert.IsType<JsonResult>(result);
        return JsonSerializer.SerializeToElement(json.Value, Assert.IsType<JsonSerializerOptions>(json.SerializerSettings));
    }

    private static string? Code(IActionResult result)
        => JsonSerializer.SerializeToElement(Assert.IsType<NotFoundObjectResult>(result).Value).GetProperty("code").GetString();

    private string? Open(Guid old, Guid parent, string key) => Body(
        _controller.Arrival(old.ToString(), parent.ToString("N"), key)).GetProperty("openItemId").GetString();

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
        series.ProviderIds["Tvdb"] = "42";
        _items.Add(series.Id, series);
        return series;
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
            var principal = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Role, role)], Scheme.Name));
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, Scheme.Name)));
        }
    }

    private sealed class TestMovie : Movie
    {
        public override SourceType SourceType => SourceType.Library;

        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution)
            => [new() { Id = Id.ToString("N"), Path = Path, Size = Size }];
    }

    private sealed class TestEpisode : Episode
    {
        public override SourceType SourceType => SourceType.Library;

        public override List<MediaSourceInfo> GetMediaSources(bool enablePathSubstitution)
            => IsVirtualItem ? [] : [new() { Id = Id.ToString("N"), Path = Path }];
    }
}
