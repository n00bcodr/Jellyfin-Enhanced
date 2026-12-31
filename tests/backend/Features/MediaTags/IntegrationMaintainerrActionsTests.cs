using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using MediaBrowser.Model.Querying;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using Moq;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// The administrator's Maintainerr actions (upstream 481a10ee): which manual collection an item goes to (library,
/// then the *arr server that holds it, then type), the requests Mark, Keep and Postpone send, the refresh that
/// follows, the collection id kept per member, and the home row's item order.
/// </summary>
[Collection("Plugin singleton")]
public sealed class IntegrationMaintainerrActionsTests : IDisposable
{
    private readonly ApiPluginFixture _f = new();
    private readonly Mock<ILibraryManager> _library = new();
    private readonly List<BaseItem> _items = new();
    private readonly ILibraryManager? _previousLibrary = BaseItem.LibraryManager;
    private static readonly string LibMovies = Guid.NewGuid().ToString("N");
    private static readonly string LibShows = Guid.NewGuid().ToString("N");

    public IntegrationMaintainerrActionsTests()
    {
        _library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => _items.SingleOrDefault(i => i.Id == id));
        _library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) => _items.SingleOrDefault(i => i.Id == id));
        _library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns(Array.Empty<BaseItem>());
        // ItemLibraryResolver asks for the item's collection folders: movies and series each live in one library.
        _library.Setup(l => l.GetCollectionFolders(It.IsAny<BaseItem>())).Returns((BaseItem i) => new List<Folder> { new CollectionFolder { Id = Guid.ParseExact(i is Movie ? LibMovies : LibShows, "N") } });
        BaseItem.LibraryManager = _library.Object;
    }

    public void Dispose()
    {
        BaseItem.LibraryManager = _previousLibrary!;
        _f.Dispose();
    }

    /// <summary>A loopback Maintainerr (and *arr) that records every request and answers per path.</summary>
    private sealed class Server : IDisposable
    {
        private readonly HttpListener _listener;
        public string Url { get; }
        public List<(string Method, string Path, string Body)> Seen { get; } = new();
        public Func<string, string, string, (int Status, string Body)> Answer { get; set; } = (_, _, _) => (404, "{}");

        public Server()
        {
            (_listener, Url) = Loopback.Listen();
            _ = Task.Run(async () =>
            {
                while (true)
                {
                    HttpListenerContext context;
                    try { context = await _listener.GetContextAsync(); } catch { return; }
                    try
                    {
                        using var reader = new StreamReader(context.Request.InputStream);
                        var body = await reader.ReadToEndAsync();
                        var path = context.Request.Url!.PathAndQuery;
                        lock (Seen) Seen.Add((context.Request.HttpMethod, path, body));
                        var (status, answer) = Answer(context.Request.HttpMethod, path, body);
                        context.Response.StatusCode = status;
                        context.Response.ContentType = "application/json";
                        var bytes = Encoding.UTF8.GetBytes(answer);
                        context.Response.ContentLength64 = bytes.Length;
                        await context.Response.OutputStream.WriteAsync(bytes);
                    }
                    catch { /* client gone */ }
                    finally { try { context.Response.Close(); } catch { } }
                }
            });
        }

        public List<(string Method, string Path, string Body)> Posts { get { lock (Seen) return Seen.Where(s => s.Method == "POST").ToList(); } }

        public void Dispose() => _listener.Close();
    }

    private static IHttpClientFactory Clients()
    {
        var services = new ServiceCollection();
        LeavingSoonService.AddHttpClient(services);
        return services.BuildServiceProvider().GetRequiredService<IHttpClientFactory>();
    }

    private static string Collections(params (int Id, string Title, string Library, string Type, int? Radarr, int? Sonarr, bool Manual, (string Id, string Added)[] Media)[] collections)
        => JsonSerializer.Serialize(collections.Select(c => new Dictionary<string, object?>
        {
            ["id"] = c.Id, ["title"] = c.Title, ["libraryId"] = c.Library, ["type"] = c.Type, ["isActive"] = true, ["manualCollection"] = c.Manual, ["deleteAfterDays"] = 30,
            ["radarrSettingsId"] = c.Radarr, ["sonarrSettingsId"] = c.Sonarr,
            ["media"] = c.Media.Select(m => new Dictionary<string, object?> { ["mediaServerId"] = m.Id, ["addDate"] = m.Added }).ToArray(),
        }));

    private static MaintainerrCollection C(int id, string title, string library, string type, int? radarr = null, int? sonarr = null, bool manual = true, bool active = true)
        => new(id, title, library, type, active, manual, 30, radarr, sonarr);

    private static Task<MaintainerrMatch> Match(BaseItem item, string? library, IEnumerable<MaintainerrCollection> collections, Func<MaintainerrArrServer, bool?>? holds = null, params MaintainerrArrServer[] servers)
        => MaintainerrActions.MatchAsync(item, library, collections.ToList(), _ => Task.FromResult<IReadOnlyList<MaintainerrArrServer>>(servers), (s, _) => Task.FromResult(holds?.Invoke(s)));

    [Fact]
    public void A_rule_group_with_use_rules_off_makes_its_collection_manual()
    {
        var all = new[] { C(1, "Manual shows", LibShows, "show", manual: false), C(2, "Rules shows", LibShows, "show", manual: false), C(3, "Custom", LibShows, "show", manual: true) };
        var rules = JsonDocument.Parse("[{\"id\":1,\"collectionId\":1,\"useRules\":false},{\"id\":2,\"collectionId\":2,\"useRules\":true},{\"id\":3,\"collectionId\":99,\"useRules\":false},{\"nonsense\":1}]").RootElement;
        var marked = MaintainerrActions.MarkRulelessAsManual(all, rules);
        Assert.Equal(new[] { true, false, true }, marked.Select(c => c.Manual));
        Assert.Same(all, MaintainerrActions.MarkRulelessAsManual(all, JsonDocument.Parse("{\"error\":1}").RootElement));
        Assert.Equal(new[] { true, false, true }, MaintainerrActions.MarkRulelessAsManual(all, JsonDocument.Parse("{\"data\":[{\"collection\":{\"id\":1},\"useRules\":false}]}").RootElement).Select(c => c.Manual));
    }

    [Fact]
    public async Task A_season_goes_to_the_season_collection_on_its_library()
    {
        var season = new Season { Id = Guid.NewGuid(), Name = "S1", SeriesId = Guid.NewGuid() };
        var all = new[] { C(1, "Leaving Soon (Shows)", LibShows, "show", sonarr: 1), C(2, "Leaving Soon (Seasons)", LibShows, "season", sonarr: 1) };
        Assert.Equal("season", MaintainerrActions.MediaType(season));
        Assert.Equal(2, (await Match(season, LibShows, all)).Collection!.Id);
    }

    [Theory]
    [InlineData(false)]
    // Outside any series: Jellyfin 12 refuses to look up its empty series id, so the season's own TVDB id is asked about.
    [InlineData(true)]
    public async Task Marking_a_season_asks_the_Sonarr_servers_by_its_series_and_adds_the_season(bool orphan)
    {
        _library.Setup(l => l.GetItemById(Guid.Empty)).Throws(new ArgumentException("Guid can't be empty", "id"));
        var series = new Series { Id = Guid.NewGuid(), Name = "Show" };
        series.SetProviderId(MetadataProvider.Tvdb, "372577");
        var season = new Season { Id = Guid.NewGuid(), Name = "Season 1", SeriesId = orphan ? Guid.Empty : series.Id };
        if (orphan) season.SetProviderId(MetadataProvider.Tvdb, "372577");
        _items.AddRange(new BaseItem[] { series, season });
        // Maintainerr, which is also the first Sonarr; the second Sonarr does not have the series.
        using var server = new Server();
        using var sonarr4k = new Server();
        server.Answer = (method, path, body) =>
        {
            if (path == "/api/collections") return (200, Collections((11, "Leaving Soon (Seasons 4K)", LibShows, "season", null, 2, true, Array.Empty<(string, string)>()), (10, "Leaving Soon (Seasons)", LibShows, "season", null, 1, true, Array.Empty<(string, string)>()), (8, "Leaving Soon (Shows)", LibShows, "show", null, 1, true, Array.Empty<(string, string)>())));
            if (path.Contains("/content/")) return (200, "{\"items\":[],\"totalSize\":0}");
            if (path == "/api/settings/sonarr") return (200, "[{\"id\":1,\"serverName\":\"Sonarr\",\"url\":\"" + server.Url + "\",\"apiKey\":\"s1\"},{\"id\":2,\"serverName\":\"Sonarr 4K\",\"url\":\"" + sonarr4k.Url + "\",\"apiKey\":\"s2\"}]");
            if (path == "/api/v3/series?tvdbId=372577") return (200, "[{\"tvdbId\":372577,\"title\":\"Show\"}]");
            if (method == "POST" && path == "/api/collections/media/add") return (201, "{}");
            return (404, "{}");
        };
        sonarr4k.Answer = (method, path, body) => path.StartsWith("/api/v3/series", StringComparison.Ordinal) ? (200, "[]") : (404, "{}");
        var (actions, _, cache) = Services(server);
        using (cache)
        {
            var admin = new User("admin", "default", "default") { Id = Guid.NewGuid() };
            var users = new Mock<IUserManager>();
            users.Setup(u => u.GetUserById(admin.Id)).Returns(admin);
            var controller = (JeMediaTagsController)ApiAssetTests.Controller(typeof(JeMediaTagsController), _f.Core, users.Object, _library.Object, cache);
            controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(admin.Id, admin: true);

            var state = Assert.IsType<OkObjectResult>(controller.GetMaintainerrItemState(season.Id, actions)).Value as MaintainerrItemState;
            Assert.True(state!.Supported);
            Assert.IsType<OkObjectResult>(await controller.MarkForMaintainerrRemoval(new MaintainerrActionRequest { ItemId = season.Id }, actions, CancellationToken.None));
            using var sent = JsonDocument.Parse(Assert.Single(server.Posts).Body);
            Assert.Equal(0, sent.RootElement.GetProperty("action").GetInt32());
            Assert.Equal(season.Id.ToString("N"), sent.RootElement.GetProperty("mediaId").GetString());
            Assert.Equal("season", sent.RootElement.GetProperty("context").GetProperty("type").GetString());
            Assert.Equal(season.Id.ToString("N"), sent.RootElement.GetProperty("context").GetProperty("id").GetString());
            Assert.Equal(10, sent.RootElement.GetProperty("collectionId").GetInt32());
            // Both Sonarrs were asked about the series (the season has no TVDB id of its own).
            Assert.Contains(sonarr4k.Seen, s => s.Path == "/api/v3/series?tvdbId=372577");

            // An episode is still refused, naming the kinds that can be marked.
            var episode = new Episode { Id = Guid.NewGuid(), Name = "Pilot", SeriesId = series.Id, SeasonId = season.Id };
            _items.Add(episode);
            Assert.False((Assert.IsType<OkObjectResult>(controller.GetMaintainerrItemState(episode.Id, actions)).Value as MaintainerrItemState)!.Supported);
            var refused = Assert.IsType<BadRequestObjectResult>(await controller.MarkForMaintainerrRemoval(new MaintainerrActionRequest { ItemId = episode.Id }, actions, CancellationToken.None));
            Assert.Contains("Only movies, series and seasons can be marked.", JsonSerializer.Serialize(refused.Value));
            Assert.Single(server.Posts);
        }
    }

    [Fact]
    public void A_radarr_file_matches_only_the_selected_version()
    {
        var v4k = new MediaBrowser.Model.Dto.MediaSourceInfo { Path = "/media/Film (2024)/Film.2160p.mkv", MediaStreams = new List<MediaStream> { new() { Type = MediaStreamType.Video, Height = 2160 } } };
        var fhd = new MediaBrowser.Model.Dto.MediaSourceInfo { Path = "/media/Film (2024)/Film.1080p.mkv", MediaStreams = new List<MediaStream> { new() { Type = MediaStreamType.Video, Height = 1080 } } };
        using var radarr4k = JsonDocument.Parse("{\"movieFile\":{\"path\":\"/data/Film.2160p.mkv\",\"quality\":{\"quality\":{\"resolution\":2160}}}}");
        Assert.True(MaintainerrActions.FileMatchesVersion(radarr4k.RootElement, v4k));
        Assert.False(MaintainerrActions.FileMatchesVersion(radarr4k.RootElement, fhd));
        // Nothing to compare (no file in Radarr, or a version without a path): the movie counts as held.
        using var noFile = JsonDocument.Parse("{\"tmdbId\":603}");
        Assert.True(MaintainerrActions.FileMatchesVersion(noFile.RootElement, fhd));
        Assert.True(MaintainerrActions.FileMatchesVersion(radarr4k.RootElement, new MediaBrowser.Model.Dto.MediaSourceInfo()));
    }

    [Fact]
    public async Task An_item_goes_to_the_one_manual_collection_of_its_type_on_its_library()
    {
        var movie = new Movie { Id = Guid.NewGuid(), Name = "Film" };
        var all = new[] { C(1, "Leaving Soon (Movies)", LibMovies, "movie", radarr: 1), C(2, "Leaving Soon (Shows)", LibShows, "show", sonarr: 1), C(3, "Rule list", LibMovies, "movie", manual: false), C(4, "Old", LibMovies, "movie", active: false) };
        Assert.Equal(1, (await Match(movie, LibMovies, all)).Collection!.Id);
        // Maintainerr may write the library id with dashes.
        Assert.Equal(1, (await Match(movie, LibMovies, new[] { C(1, "M", Guid.ParseExact(LibMovies, "N").ToString(), "movie") })).Collection!.Id);
        Assert.Equal(2, (await Match(new Series { Id = Guid.NewGuid(), Name = "Show" }, LibShows, all)).Collection!.Id);
        // Without a library id of its own, the item's type alone picks when that leaves one.
        Assert.Equal(2, (await Match(new Series { Id = Guid.NewGuid() }, null, all)).Collection!.Id);

        Assert.Contains("Only movies, series and seasons", (await Match(new Episode { Id = Guid.NewGuid() }, LibShows, all)).Error);
        var noManual = (await Match(movie, LibMovies, new[] { C(3, "Rule list", LibMovies, "movie", manual: false), C(4, "Old", LibMovies, "movie", active: false) })).Error;
        Assert.Contains("no active manual collection", noManual);
        Assert.Contains("It returned 2", noManual);
        Assert.Contains("Rule list (not manual, active)", noManual);
        Assert.Contains("Old (manual, inactive)", noManual);
        Assert.Contains("Maintainerr returned no collections", (await Match(movie, LibMovies, Array.Empty<MaintainerrCollection>())).Error);
        var noMovies = await Match(movie, LibMovies, new[] { C(2, "Leaving Soon (Shows)", LibShows, "show") });
        Assert.Contains("no manual collection for movies", noMovies.Error);
        Assert.Contains("Leaving Soon (Shows)", noMovies.Error);
        var otherLibrary = await Match(movie, Guid.NewGuid().ToString("N"), all);
        Assert.Contains("on this item's library", otherLibrary.Error);
        Assert.Contains("Leaving Soon (Movies)", otherLibrary.Error);
    }

    [Fact]
    public async Task Two_collections_on_one_library_are_told_apart_by_the_arr_server_that_holds_the_item()
    {
        var movie = new Movie { Id = Guid.NewGuid(), Name = "Film" };
        var two = new[] { C(1, "Leaving Soon (Movies)", LibMovies, "movie", radarr: 1), C(2, "Leaving Soon (Movies4K)", LibMovies, "movie", radarr: 2) };
        var servers = new[] { new MaintainerrArrServer(1, "Radarr", "http://radarr", "k1"), new MaintainerrArrServer(2, "Radarr4K", "http://radarr4k", "k2") };
        Assert.Equal(2, (await Match(movie, LibMovies, two, s => s.Id == 2, servers)).Collection!.Id);
        Assert.Equal(1, (await Match(movie, LibMovies, two, s => s.Id == 1 ? true : null, servers)).Collection!.Id);
        Assert.Contains("more than one Radarr/Sonarr server has it", (await Match(movie, LibMovies, two, _ => true, servers)).Error);
        Assert.Contains("none of their Radarr/Sonarr servers has it", (await Match(movie, LibMovies, two, _ => false, servers)).Error);
        var unknown = await Match(movie, LibMovies, two, _ => null, servers);
        Assert.Contains("could not be asked", unknown.Error);
        Assert.Contains("Leaving Soon (Movies4K)", unknown.Error);
        // A collection whose server Maintainerr no longer lists cannot be chosen, and says so.
        Assert.Contains("could not be asked", (await Match(movie, LibMovies, two, _ => false, servers[0])).Error);
    }

    /// <summary>A movie with several versions (media sources), as Jellyfin groups a 4K and a 1080p file.</summary>
    private sealed class VersionedMovie : Movie
    {
        public List<MediaBrowser.Model.Dto.MediaSourceInfo> Sources { get; init; } = new();

        public override List<MediaBrowser.Model.Dto.MediaSourceInfo> GetMediaSources(bool enablePathSubstitution) => Sources;

        /// <summary>Jellyfin reads the kind from the name of the class.</summary>
        public override string GetClientTypeName() => nameof(Movie);
    }

    [Fact]
    public async Task Mark_picks_the_collection_whose_Radarr_holds_the_version_selected_on_the_item_page()
    {
        var hd = new MediaBrowser.Model.Dto.MediaSourceInfo { Id = Guid.NewGuid().ToString("N"), Path = "/media/Film (2024)/Film.1080p.mkv" };
        var uhd = new MediaBrowser.Model.Dto.MediaSourceInfo { Id = Guid.NewGuid().ToString("N"), Path = "/media/Film (2024)/Film.2160p.mkv" };
        var movie = new VersionedMovie { Id = Guid.NewGuid(), Name = "Film", Sources = new() { hd, uhd } };
        movie.SetProviderId(MetadataProvider.Tmdb, "603");
        _items.Add(movie);
        // Maintainerr, which is also the HD Radarr; the 4K Radarr is a second server. Both hold the movie, each its own file.
        using var server = new Server();
        using var radarr4k = new Server();
        server.Answer = (method, path, body) =>
        {
            if (path == "/api/collections") return (200, Collections((1, "Leaving Soon (Movies)", LibMovies, "movie", 1, null, true, Array.Empty<(string, string)>()), (2, "Leaving Soon (Movies 4K)", LibMovies, "movie", 2, null, true, Array.Empty<(string, string)>())));
            if (path.Contains("/content/")) return (200, "{\"items\":[],\"totalSize\":0}");
            if (path == "/api/settings/radarr") return (200, "[{\"id\":1,\"serverName\":\"Radarr\",\"url\":\"" + server.Url + "\",\"apiKey\":\"r1\"},{\"id\":2,\"serverName\":\"Radarr 4K\",\"url\":\"" + radarr4k.Url + "\",\"apiKey\":\"r2\"}]");
            if (path == "/api/v3/movie?tmdbId=603") return (200, "[{\"tmdbId\":603,\"movieFile\":{\"path\":\"/movies/Film (2024)/Film.1080p.mkv\"}}]");
            if (method == "POST" && path == "/api/collections/media/add") return (201, "{}");
            return (404, "{}");
        };
        radarr4k.Answer = (method, path, body) => path == "/api/v3/movie?tmdbId=603" ? (200, "[{\"tmdbId\":603,\"movieFile\":{\"path\":\"/movies/Film (2024)/Film.2160p.mkv\"}}]") : (404, "{}");
        var (actions, _, cache) = Services(server);
        using (cache)
        {
            var admin = new User("admin", "default", "default") { Id = Guid.NewGuid() };
            var users = new Mock<IUserManager>();
            users.Setup(u => u.GetUserById(admin.Id)).Returns(admin);
            var controller = (JeMediaTagsController)ApiAssetTests.Controller(typeof(JeMediaTagsController), _f.Core, users.Object, _library.Object, cache);
            controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(admin.Id, admin: true);
            // The body as the item menu sends it, read as Jellyfin's API reads JSON.
            MaintainerrActionRequest Body(string? version) => JsonSerializer.Deserialize<MaintainerrActionRequest>(version == null
                ? "{\"itemId\":\"" + movie.Id.ToString("N") + "\"}"
                : "{\"itemId\":\"" + movie.Id.ToString("N") + "\",\"mediaSourceId\":\"" + version + "\"}", Jellyfin.Extensions.Json.JsonDefaults.Options)!;
            int Posted() => JsonDocument.Parse(server.Posts.Last().Body).RootElement.GetProperty("collectionId").GetInt32();

            // The 4K version selected (written with dashes here): the collection of the Radarr whose file it is.
            Assert.IsType<OkObjectResult>(await controller.MarkForMaintainerrRemoval(Body(Guid.ParseExact(uhd.Id, "N").ToString()), actions, CancellationToken.None));
            Assert.Equal(2, Posted());
            Assert.IsType<OkObjectResult>(await controller.MarkForMaintainerrRemoval(Body(hd.Id), actions, CancellationToken.None));
            Assert.Equal(1, Posted());
            Assert.Equal(2, server.Posts.Count);

            // No version (a card's menu), or one the movie does not have: both Radarrs hold the movie, as before.
            foreach (var version in new[] { null, Guid.NewGuid().ToString("N") })
            {
                var refused = Assert.IsType<BadRequestObjectResult>(await controller.MarkForMaintainerrRemoval(Body(version), actions, CancellationToken.None));
                Assert.Contains("more than one Radarr/Sonarr server has it", JsonSerializer.Serialize(refused.Value));
            }

            Assert.Equal(2, server.Posts.Count);
        }
    }

    /// <summary>
    /// A film, a show or a season's show that Jellyfin has in an HD and, with <see cref="AddUhd"/>, a 4K library, each an entry of its own whose
    /// files have the same names, and a Maintainerr (also its own Radarr or Sonarr) with one collection.
    /// </summary>
    private sealed class Twice : IDisposable
    {
        private readonly IntegrationMaintainerrActionsTests _test;
        private readonly string _kind;
        private readonly TagCacheService _cache;
        public Server Server { get; } = new();
        public MaintainerrActions Actions { get; }
        public LeavingSoonService Leaving { get; }
        public BaseItem Hd { get; }
        public BaseItem? Uhd { get; private set; }
        /// <summary>What the server holds: hd, uhd, both, foreign (files Jellyfin does not have), empty (the title without a file), absent or down.</summary>
        public string Held { get; set; } = "hd";
        /// <summary>The folder it calls the title's.</summary>
        public string Folder { get; set; } = "";
        public int Settings { get; set; } = 200;
        public string Extra { get; set; } = "";
        public string Servers { get; set; }
        public bool Film => _kind == "movie";

        public Twice(IntegrationMaintainerrActionsTests test, string kind, string? number = null)
        {
            (_test, _kind) = (test, kind);
            Number = number ?? (Film ? "Tmdb" : "Tvdb");
            Hd = Add("hd");
            test._library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => test._items.Where(i => q.IncludeItemTypes.Contains(i.GetBaseItemKind())
                && (q.HasAnyProviderIds == null || q.HasAnyProviderIds.Any(ids => ids.Value.Contains(i.GetProviderId(ids.Key))))
                && (q.AncestorIds.Length == 0 || (i is Episode e && q.AncestorIds.Contains(e.SeriesId)))).ToList());
            Servers = One(1, "Main", Server.Url);
            Server.Answer = (method, path, _) => path switch
            {
                "/api/collections" => (200, "[{\"id\":1,\"title\":\"Leaving Soon\",\"libraryId\":\"" + (Film ? LibMovies : LibShows) + "\",\"type\":\"" + kind + "\",\"isActive\":true,\"manualCollection\":true,\"deleteAfterDays\":30,\"arrAction\":0,\""
                    + (Film ? "radarrSettingsId" : "sonarrSettingsId") + "\":1" + Extra + ",\"media\":[]}]"),
                "/api/settings/radarr" or "/api/settings/sonarr" => (Settings, "[" + Servers + "]"),
                "/api/collections/media/add" when method == "POST" => (201, "{}"),
                _ when path.Contains("/content/") => (200, "{\"items\":[],\"totalSize\":0}"),
                _ => Arr(path, Held, Folder),
            };
            (Actions, Leaving, _cache) = test.Services(Server);
        }

        public string Number { get; }

        public static string One(int id, string name, string url) => "{\"id\":" + id + ",\"serverName\":\"" + name + "\",\"url\":\"" + url + "\",\"apiKey\":\"k\"}";

        /// <summary>What a Radarr or Sonarr that holds <paramref name="held"/> in <paramref name="folder"/> answers.</summary>
        public (int, string) Arr(string path, string held, string folder)
        {
            if (!path.StartsWith("/api/v3/", StringComparison.Ordinal)) return (404, "{}");
            if (held == "down") return (500, "{}");
            var files = held switch { "hd" => FilesOf("hd"), "uhd" => FilesOf("uhd"), "both" => FilesOf("hd").Concat(FilesOf("uhd")), "foreign" => FilesOf("dvd"), _ => [] };
            var rows = files.Select(f => "{\"path\":\"" + folder + "/" + f.Name + "\",\"size\":" + f.Size + "}").ToArray();
            if (path.StartsWith("/api/v3/episodefile?seriesId=7", StringComparison.Ordinal)) return (200, "[" + string.Join(",", rows) + "]");
            return path != (Film ? "/api/v3/movie?tmdbId=603" : "/api/v3/series?tvdbId=603") ? (404, "{}")
                : held == "absent" ? (200, "[]")
                : Film ? (200, "[" + string.Join(",", rows.DefaultIfEmpty("").Select(row => "{\"id\":7" + (row.Length == 0 ? "" : ",\"movieFile\":" + row) + "}")) + "]")
                : (200, "[{\"id\":7,\"path\":\"" + folder + "\"}]");
        }

        private static (string Name, long Size)[] FilesOf(string quality)
        {
            var size = quality switch { "hd" => 1000, "uhd" => 5000, _ => 300 };
            return [("Title - 1.mkv", size), ("Title - 2.mkv", size + 1)];
        }

        public string FolderOf(string quality) => $"/media/{(Film ? "movies" : "tv")}{(quality == "uhd" ? "4k" : "")}/Title (2024)";

        public void AddUhd() => Uhd = Add("uhd");

        public BaseItem AddMore(string quality) => Add(quality);

        public void RemoveUhd() => _test._items.RemoveAll(i => i == Uhd || i.Id == (Uhd as Season)?.SeriesId || (i is Episode e && e.Path.StartsWith(FolderOf("uhd"), StringComparison.Ordinal)));

        private BaseItem Add(string quality)
        {
            var files = FilesOf(quality);
            BaseItem title = Film
                ? new VersionedMovie { Id = Guid.NewGuid(), Name = "Title", Path = $"{FolderOf(quality)}/{files[0].Name}", Size = files[0].Size, Sources = { new() { Id = Guid.NewGuid().ToString("N"), Path = $"{FolderOf(quality)}/{files[0].Name}", Size = files[0].Size } } }
                : new Series { Id = Guid.NewGuid(), Name = "Title", Path = FolderOf(quality) };
            title.ProviderIds = new Dictionary<string, string> { [Number] = "603" };
            _test._items.Add(title);
            if (Film) return title;
            foreach (var (name, size) in files) _test._items.Add(new Episode { Id = Guid.NewGuid(), Name = name, SeriesId = title.Id, Path = $"{title.Path}/{name}", Size = size });
            if (_kind == "show") return title;
            var season = new Season { Id = Guid.NewGuid(), Name = "Season 1", SeriesId = title.Id };
            _test._items.Add(season);
            return season;
        }

        /// <summary>Presses Mark: "marked", or why not. Nothing that is refused is sent, and no server is asked the same thing twice.</summary>
        public async Task<string> Mark(BaseItem title, string? version = null)
        {
            int seen, posted = Server.Posts.Count;
            lock (Server.Seen) seen = Server.Seen.Count;
            string said;
            try { await Actions.MarkAsync(title, _test._f.Plugin.Configuration, CancellationToken.None, version); said = "marked"; }
            catch (MaintainerrActions.ActionException refused) { said = refused.Message; }
            Assert.Equal(said == "marked" ? 1 : 0, Server.Posts.Count - posted);
            lock (Server.Seen) Asked = Server.Seen.Skip(seen).Select(s => s.Path).Where(p => p.StartsWith("/api/v3/", StringComparison.Ordinal) || p.StartsWith("/api/settings/", StringComparison.Ordinal)).ToArray();
            Assert.Equal(Asked.Distinct(), Asked);
            return said;
        }

        /// <summary>What the last press asked about the servers and of them.</summary>
        public string[] Asked { get; private set; } = [];

        public void Dispose()
        {
            _cache.Dispose();
            Server.Dispose();
        }
    }

    /// <summary>
    /// Maintainerr deletes through the collection's Radarr or Sonarr, which knows an HD and a 4K copy by one number, and may see them under
    /// other folders than Jellyfin, also under the other one's name. So a copy is known by its files. A title that Jellyfin has once is
    /// marked as ever, and no server is asked for it.
    /// </summary>
    [Theory]
    [InlineData("movie", "same")]
    [InlineData("movie", "other")]
    [InlineData("movie", "crossed")]
    [InlineData("show", "same")]
    [InlineData("show", "other")]
    [InlineData("show", "crossed")]
    [InlineData("season", "same")]
    [InlineData("season", "other")]
    [InlineData("season", "crossed")]
    public async Task A_title_that_Jellyfin_has_twice_is_marked_only_as_the_copy_whose_files_the_server_holds(string kind, string folders)
    {
        using var two = new Twice(this, kind);
        foreach (var held in new[] { "hd", "uhd", "both", "foreign", "empty", "absent", "down" })
        {
            var folder = held == "uhd" ? "uhd" : "hd";
            two.Held = held;
            two.Folder = folders switch { "same" => two.FolderOf(folder), "crossed" => two.FolderOf(folder == "hd" ? "uhd" : "hd"), _ => "/library/Title" };
            Assert.Equal("marked", await two.Mark(two.Hd));
            Assert.Empty(two.Asked);

            two.AddUhd();
            string service = two.Film ? "Radarr" : "Sonarr", copy = $"which copy of this {(two.Film ? "movie" : "series")}";
            string Says(string mine) => held == mine ? "marked"
                : held is "hd" or "uhd" ? $"{service} holds another copy of this {(two.Film ? "movie" : "series")}, so nothing was marked: Maintainerr would remove that one."
                : held == "down" ? $"{service} could not be asked {copy} it holds, so nothing was marked. Try again, or mark it in Maintainerr."
                : $"Could not tell {copy} {service} holds, so nothing was marked. You can mark it in Maintainerr.";
            Assert.Equal((held, Says("hd")), (held, await two.Mark(two.Hd)));
            Assert.Equal((held, Says("uhd")), (held, await two.Mark(two.Uhd!)));
            Assert.Contains(two.Asked, path => path.StartsWith("/api/v3/", StringComparison.Ordinal));
            two.RemoveUhd();
        }
    }

    /// <summary>
    /// A show whose seasons lie in two folders of one library is there once: Jellyfin keeps an entry for each folder, gives them one key and
    /// shows one show. It is marked as ever, whichever entry the menu was opened on, and no server is asked for it. Beside a copy in another
    /// library its parts count together.
    /// </summary>
    [Theory]
    [InlineData("show")]
    [InlineData("season")]
    public async Task A_show_that_Jellyfin_shows_as_one_is_one_copy_however_many_folders_it_lies_in(string kind)
    {
        using var two = new Twice(this, kind) { Folder = "/library/Title" };
        two.AddUhd();
        BaseItem part = two.Uhd!;
        using var merging = new SeriesMerging(_library, LibShows, ShowOf(two.Hd), ShowOf(part));
        foreach (var held in new[] { "hd", "uhd", "both", "foreign", "down" })
        {
            two.Held = held;
            foreach (var entry in new[] { two.Hd, part })
            {
                Assert.Equal((held, "marked"), (held, await two.Mark(entry)));
                Assert.Empty(two.Asked);
                Assert.Null(Said(two.Actions.State(entry, _f.Plugin.Configuration), "Copy"));
            }
        }

        // In two libraries, or with the option off, they are two.
        foreach (var apart in new Action[] { () => merging.Library(ShowOf(part), Guid.NewGuid()), () => merging.Merges = false })
        {
            merging.Reset();
            apart();
            merging.Scan();
            two.Held = "uhd";
            Assert.Contains("holds another copy", await two.Mark(two.Hd));
        }

        // A third entry is the same show in another library. Sonarr has one of the first two folders, or both.
        merging.Reset();
        var other = two.AddMore("sd");
        merging.Add(ShowOf(other), Guid.NewGuid());
        merging.Scan();
        foreach (var held in new[] { "hd", "uhd", "both" })
        {
            two.Held = held;
            Assert.Equal((held, "marked"), (held, await two.Mark(two.Hd)));
            Assert.Equal((held, "marked"), (held, await two.Mark(part)));
        }

        BaseItem ShowOf(BaseItem entry) => entry is Season season ? _items.Single(i => i.Id == season.SeriesId) : entry;
    }

    /// <summary>What asking again cannot change is not answered with "Try again".</summary>
    [Fact]
    public async Task A_copy_that_no_server_can_ever_tell_is_refused_without_Try_again()
    {
        // Only the TMDB number says that these are one show, and Sonarr goes by the TVDB number.
        using (var tmdb = new Twice(this, "show", "Tmdb"))
        {
            tmdb.AddUhd();
            Assert.Equal("Could not tell which copy of this series Sonarr holds, so nothing was marked. You can mark it in Maintainerr.", await tmdb.Mark(tmdb.Hd));
        }

        _items.Clear();
        using var two = new Twice(this, "movie");
        two.AddUhd();
        // Maintainerr no longer has the Radarr that the collection names.
        two.Servers = Twice.One(9, "Another", two.Server.Url);
        Assert.Equal("Could not tell which copy of this movie Radarr holds, so nothing was marked. You can mark it in Maintainerr.", await two.Mark(two.Hd));
        // It did not say which it has: that can be better the next time.
        two.Settings = 500;
        Assert.Contains("Try again", await two.Mark(two.Hd));
        // With no Radarr for its list, Maintainerr goes by Jellyfin's own number of the entry, and that is this copy. (Of a name given twice the last counts.)
        two.Extra = ",\"radarrSettingsId\":null";
        Assert.Equal("marked", await two.Mark(two.Hd));
    }

    /// <summary>A collection can name more servers, and Maintainerr then deletes the title from each of them.</summary>
    [Theory]
    [InlineData("hd", "marked")]
    [InlineData("absent", "marked")]
    [InlineData("uhd", "holds another copy")]
    [InlineData("foreign", "Could not tell")]
    [InlineData("down", "could not be asked")]
    public async Task Every_server_that_the_collection_deletes_from_has_to_hold_this_copy(string further, string says)
    {
        using var two = new Twice(this, "movie");
        using var second = new Server();
        second.Answer = (_, path, _) => two.Arr(path, further, "/library/Title");
        two.AddUhd();
        (two.Folder, two.Extra) = ("/library/Title", ",\"additionalArrSettingsIds\":[2]");
        two.Servers += "," + Twice.One(2, "Second", second.Url);
        Assert.Contains(says, await two.Mark(two.Hd));
        Assert.NotEmpty(second.Seen);
    }

    /// <summary>Two entries in one library, and a collection for each Radarr: the files say which collection is the one, and no server is asked twice.</summary>
    [Fact]
    public async Task Among_several_collections_a_copy_goes_to_the_one_whose_server_holds_its_files()
    {
        using var two = new Twice(this, "movie");
        using var second = new Server();
        second.Answer = (_, path, _) => two.Arr(path, "uhd", "/library/Title");
        two.AddUhd();
        two.Folder = "/library/Title";
        two.Servers += "," + Twice.One(2, "Second", second.Url);
        var before = two.Server.Answer;
        two.Server.Answer = (method, path, body) => path == "/api/collections"
            ? (200, Collections((1, "HD", LibMovies, "movie", 1, null, true, Array.Empty<(string, string)>()), (2, "4K", LibMovies, "movie", 2, null, true, Array.Empty<(string, string)>())))
            : before(method, path, body);
        foreach (var (title, collection) in new[] { (two.Hd, 1), (two.Uhd!, 2) })
        {
            Assert.Equal("marked", await two.Mark(title));
            Assert.Equal(collection, JsonDocument.Parse(two.Server.Posts.Last().Body).RootElement.GetProperty("collectionId").GetInt32());
        }

        Assert.Equal(2, second.Seen.Count);
    }

    /// <summary>
    /// One collection, one Radarr, and a film that is one entry with two versions. A version picked on the page is marked only where that
    /// Radarr surely has its file, the film itself only when it is one of its files, and the answer says which. A version that is gone, or one
    /// that nobody can say this of, would send the other file away. The refusal says which it is.
    /// </summary>
    [Fact]
    public async Task A_film_in_versions_is_marked_only_when_the_collections_Radarr_surely_holds_the_file_it_is_about()
    {
        var hd = new MediaSourceInfo { Id = Guid.NewGuid().ToString("N"), Name = "1080p", Path = "/media/Film (2024)/Film.1080p.mkv", Size = 1000 };
        var uhd = new MediaSourceInfo { Id = Guid.NewGuid().ToString("N"), Name = "2160p", Path = "/media/Film (2024)/Film.2160p.mkv", Size = 5000 };
        var movie = new VersionedMovie { Id = Guid.NewGuid(), Name = "Film", Sources = new() { hd, uhd } };
        movie.SetProviderId(MetadataProvider.Tmdb, "603");
        _items.Add(movie);
        using var server = new Server();
        int radarr = 200, settings = 200;
        int? tied = 1;
        static string File(string path, long size) => "[{\"tmdbId\":603,\"movieFile\":{\"path\":\"" + path + "\",\"size\":" + size + "}}]";
        var held = File("/movies/Film (2024)/Film.1080p.mkv", 1000);
        server.Answer = (method, path, body) =>
        {
            if (path == "/api/collections") return (200, Collections((1, "Leaving Soon (Movies)", LibMovies, "movie", tied, null, true, Array.Empty<(string, string)>())));
            if (path.Contains("/content/")) return (200, "{\"items\":[],\"totalSize\":0}");
            if (path == "/api/settings/radarr") return (settings, "[{\"id\":1,\"serverName\":\"Radarr\",\"url\":\"" + server.Url + "\",\"apiKey\":\"r1\"}]");
            if (path == "/api/v3/movie?tmdbId=603") return (radarr, held);
            if (method == "POST" && path == "/api/collections/media/add") return (201, "{}");
            return (404, "{}");
        };
        var (actions, _, cache) = Services(server);
        using (cache)
        {
            async Task<string?> Mark(string? version) => Said(await actions.MarkAsync(movie, _f.Plugin.Configuration, CancellationToken.None, version), "Version");
            async Task Refused(string? version, string why)
            {
                var sent = server.Posts.Count;
                Assert.Contains(why, (await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => Mark(version))).Message);
                Assert.Equal(sent, server.Posts.Count);
            }

            const string Gone = "This version is not there any more", Other = "Radarr holds another version of this movie", Unsure = "Could not tell which version of this movie Radarr holds", NotAsked = "Radarr could not be asked which version of this movie";
            await Refused(Guid.NewGuid().ToString("N"), Gone);
            await Refused(uhd.Id, Other);
            // The file that Radarr holds, and the title itself (a card's menu names no version): the answer names the version that leaves.
            Assert.Equal("1080p", await Mark(hd.Id));
            Assert.Equal("1080p", await Mark(null));
            Assert.Equal(2, server.Posts.Count);
            // Radarr does not have the film, says nothing of its file, or has a file that Jellyfin does not.
            foreach (var none in new[] { "[]", "[{\"tmdbId\":603}]", File("/movies/Film (2024)/Film.1080p.mkv", 999), File("/movies/Film (2024)/Film.720p.mkv", 1000) })
            {
                held = none;
                await Refused(hd.Id, Unsure);
                await Refused(null, Unsure);
            }

            radarr = 500;
            await Refused(uhd.Id, NotAsked);
            await Refused(null, NotAsked);
            settings = 500;
            await Refused(hd.Id, NotAsked);
            // Without a Radarr, Maintainerr knows the title only, and takes all of it.
            tied = null;
            await Refused(hd.Id, "has no Radarr");
            Assert.Null(await Mark(null));
            Assert.Equal(3, server.Posts.Count);

            // Two versions with one file name: the size tells them apart, whatever the folders are called.
            (tied, radarr, settings) = (1, 200, 200);
            (hd.Path, uhd.Path) = ("/media/movies/Film/Film.mkv", "/media/movies4k/Film/Film.mkv");
            held = File("/data/movies/Film/Film.mkv", 5000);
            await Refused(hd.Id, Other);
            Assert.Equal("2160p", await Mark(uhd.Id));
            // Without a size, only the exact path does.
            (hd.Size, uhd.Size) = (null, null);
            await Refused(uhd.Id, Unsure);
            held = File("/media/movies/Film/Film.mkv", 1000);
            Assert.Equal("1080p", await Mark(hd.Id));
        }
    }

    private static string? Said(MaintainerrItemState state, string field)
        => JsonSerializer.SerializeToElement(state).TryGetProperty(field, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    /// <summary>The window and the messages name the copy they are about, by what its folder has that the other one's has not.</summary>
    [Theory]
    [InlineData("movie", "movies", "movies4k")]
    [InlineData("show", "tv", "tv4k")]
    [InlineData("season", "tv", "tv4k")]
    public void The_state_of_a_title_that_Jellyfin_has_twice_says_which_copy_it_is(string kind, string hd, string uhd)
    {
        using var two = new Twice(this, kind);
        string? Copy(BaseItem title) => Said(two.Actions.State(title, _f.Plugin.Configuration), "Copy");
        Assert.Null(Copy(two.Hd));
        two.AddUhd();
        Assert.Equal((hd, uhd), (Copy(two.Hd), Copy(two.Uhd!)));
    }

    /// <summary>
    /// An older Maintainerr answers 201 also when it did not add the title. Its list, read again, says so; one that could not be read
    /// again says nothing.
    /// </summary>
    [Fact]
    public async Task A_title_that_Maintainerr_did_not_add_is_not_reported_as_marked()
    {
        var movie = new Movie { Id = Guid.NewGuid(), Name = "Film" };
        _items.Add(movie);
        using var server = new Server();
        bool adds = false, reads = true;
        server.Answer = (method, path, _) =>
        {
            if (method == "POST") return (201, "{}");
            if (server.Posts.Count > 0 && !reads) return (500, "{}");
            var media = server.Posts.Count > 0 && adds ? new[] { (movie.Id.ToString("N"), "2026-12-01") } : Array.Empty<(string, string)>();
            return path == "/api/collections" ? (200, Collections((1, "Leaving Soon", LibMovies, "movie", 1, null, true, media))) : (404, "{}");
        };
        async Task<(bool Marked, string? Problem)> Mark()
        {
            var (actions, _, cache) = Services(server);
            using (cache)
            {
                var state = await actions.MarkAsync(movie, _f.Plugin.Configuration, CancellationToken.None);
                lock (server.Seen) server.Seen.Clear();
                return (state.Marked, Said(state, "Problem"));
            }
        }

        reads = false;
        Assert.Equal((false, null), await Mark());
        reads = true;
        Assert.Equal((false, "Maintainerr did not add this title to its list, so nothing was marked."), await Mark());
        adds = true;
        Assert.Equal((true, null), await Mark());
    }

    /// <summary>
    /// Undo puts a title back where Keep took it from, all of it, also when Radarr could not be asked or a mark of it would be refused by
    /// now. It takes back only what Keep did here.
    /// </summary>
    [Fact]
    public async Task Undo_after_Keep_puts_the_title_back_into_the_collection_it_was_in()
    {
        using var two = new Twice(this, "movie");
        two.AddUhd();
        two.Held = "down";
        var before = two.Server.Answer;
        var listed = true;
        // On a rule's own list: Mark would never have put it there.
        two.Server.Answer = (method, path, body) =>
        {
            if (method == "POST") listed = body.Contains("\"action\":0");
            return path != "/api/collections" ? before(method, path, body) : (200, Collections(
                (1, "Leaving Soon", LibMovies, "movie", 1, null, true, Array.Empty<(string, string)>()),
                (5, "Never watched", LibMovies, "movie", 1, null, false, listed ? new[] { (two.Hd.Id.ToString("N"), "2026-12-01") } : Array.Empty<(string, string)>())));
        };
        var admin = new User("admin", "default", "default") { Id = Guid.NewGuid() };
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(admin.Id)).Returns(admin);
        using var cache = new TagCacheService(_library.Object, _f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), _f.Core.Logger, new MatroskaLanguageCache(_f.Core.Paths.Object, _f.Core.Logger));
        var controller = (JeMediaTagsController)ApiAssetTests.Controller(typeof(JeMediaTagsController), _f.Core, users.Object, _library.Object, cache);
        controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(admin.Id, admin: true);
        MaintainerrActionRequest Body(string more = "") => JsonSerializer.Deserialize<MaintainerrActionRequest>($"{{\"itemId\":\"{two.Hd.Id:N}\"{more}}}", Jellyfin.Extensions.Json.JsonDefaults.Options)!;
        Task<IActionResult> Undo() => controller.MarkForMaintainerrRemoval(Body(",\"undo\":true"), two.Actions, CancellationToken.None);

        Assert.IsType<OkObjectResult>(await controller.KeepFromMaintainerrRemoval(Body(), two.Actions, CancellationToken.None));
        // Marking it anew is another thing than taking the Keep back.
        Assert.IsType<BadRequestObjectResult>(await controller.MarkForMaintainerrRemoval(Body(), two.Actions, CancellationToken.None));
        Assert.True(Assert.IsType<MaintainerrItemState>(Assert.IsType<OkObjectResult>(await Undo()).Value).Marked);
        Assert.Equal(2, two.Server.Posts.Count);
        Assert.Equal((0, 5), (JsonDocument.Parse(two.Server.Posts[1].Body).RootElement.GetProperty("action").GetInt32(), JsonDocument.Parse(two.Server.Posts[1].Body).RootElement.GetProperty("collectionId").GetInt32()));
        // Taken off in Maintainerr itself since: there is no Keep to take back any more.
        listed = false;
        await two.Leaving.RefreshAsync(_f.Plugin.Configuration, true, CancellationToken.None);
        Assert.IsType<BadRequestObjectResult>(await Undo());
        Assert.Equal(2, two.Server.Posts.Count);
    }

    private (MaintainerrActions Actions, LeavingSoonService Leaving, TagCacheService Cache) Services(Server server, UnansweredRequests? slow = null)
    {
        _f.Plugin.Configuration.TagCacheServerMode = true;
        _f.Plugin.Configuration.LeavingSoonMaintainerrUrl = server.Url;
        _f.Plugin.Configuration.LeavingSoonMaintainerrApiKey = "secret-key";
        var clients = slow?.Clients ?? Clients();
        var leaving = new LeavingSoonService(clients, Path.Combine(_f.Core.Root, "leaving-soon.json"), _library.Object, _f.Core.Logger) { Timeout = Until.Hang };
        var cache = new TagCacheService(_library.Object, _f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), _f.Core.Logger, new MatroskaLanguageCache(_f.Core.Paths.Object, _f.Core.Logger), leavingSoonService: leaving);
        var actions = new MaintainerrActions(clients, _library.Object, leaving, cache, _f.Core.Logger) { Timeout = Until.Hang };
        return (actions, leaving, cache);
    }

    /// <summary>
    /// Upstream b3f4c2ba: a snapshot saved by an older layout is dropped on load, and the hourly task runs only on its own
    /// timer, so the facts are read once shortly after start; when they are current that read asks Maintainerr nothing.
    /// </summary>
    [Fact]
    public async Task The_leaving_facts_are_read_once_after_start_and_not_again_while_they_are_current()
    {
        var item = Guid.NewGuid();
        var added = DateTimeOffset.UtcNow.Date.ToString("yyyy-MM-dd HH:mm:ss");
        using var server = new Server();
        server.Answer = (_, path, _) => path == "/api/collections"
            ? (200, "[{\"id\":1,\"title\":\"C1\",\"type\":\"movie\",\"isActive\":true,\"deleteAfterDays\":30,\"media\":[{\"mediaServerId\":\"" + item.ToString("N") + "\",\"addDate\":\"" + added + "\"}]}]")
            : (404, "{}");
        var (_, leaving, cache) = Services(server);
        Assert.Empty(leaving.MaintainerrItems(_f.Plugin.Configuration));

        async Task StartOnce()
        {
            using var refresh = new LeavingSoonStartupRefresh(new ServiceCollection().AddSingleton(cache).BuildServiceProvider(), _f.Core.Logger) { StartDelay = TimeSpan.Zero };
            await refresh.StartAsync(CancellationToken.None);
            await refresh.ExecuteTask!.WaitAsync(Until.Hang);
            await refresh.StopAsync(CancellationToken.None);
        }

        await StartOnce();
        Assert.Equal(item, Assert.Single(leaving.MaintainerrItems(_f.Plugin.Configuration)).ItemId);
        Assert.Single(server.Seen, s => s.Path == "/api/collections");

        await StartOnce();
        Assert.Single(server.Seen, s => s.Path == "/api/collections");

        // A start that cannot read the settings does not take the source for one that was removed: what is stored stays.
        var settings = _f.Plugin.Configuration;
        _f.SettingsCannotBeRead();
        await StartOnce();
        _f.InForce(settings);
        Assert.Equal(item, Assert.Single(leaving.MaintainerrItems(settings)).ItemId);
    }

    [Fact]
    public async Task A_collection_that_only_unmonitors_is_neither_read_nor_marked_into()
    {
        var kept = Guid.NewGuid(); var leaving = Guid.NewGuid();
        var added = DateTimeOffset.UtcNow.Date.ToString("yyyy-MM-dd HH:mm:ss");
        // Both manual, on one library: collection 1 unmonitors (arrAction 3), collection 2 deletes (0).
        string One(int id, int action, Guid item) => "{\"id\":" + id + ",\"title\":\"C" + id + "\",\"libraryId\":\"" + LibMovies + "\",\"type\":\"movie\",\"isActive\":true,\"manualCollection\":true,\"deleteAfterDays\":30,\"arrAction\":" + action
            + ",\"media\":[{\"mediaServerId\":\"" + item.ToString("N") + "\",\"addDate\":\"" + added + "\"}]}";
        using var server = new Server();
        server.Answer = (_, path, _) => path == "/api/collections" ? (200, "[" + One(1, 3, kept) + "," + One(2, 0, leaving) + "]")
            : path.StartsWith("/api/collections/media/2/content/") ? (200, "{\"items\":[{\"mediaServerId\":\"" + leaving.ToString("N") + "\",\"addDate\":\"" + added + "\"}],\"totalSize\":1}")
            : (404, "{}");
        var (actions, service, _) = Services(server);

        await service.RefreshAsync(_f.Plugin.Configuration, true, CancellationToken.None);

        Assert.Equal(leaving, Assert.Single(service.MaintainerrItems(_f.Plugin.Configuration)).ItemId);
        Assert.Null(service.Get(kept, _f.Plugin.Configuration));
        Assert.DoesNotContain(server.Seen, s => s.Path.StartsWith("/api/collections/media/1/"));

        var collections = await actions.GetCollectionsAsync(_f.Plugin.Configuration, CancellationToken.None);
        var movie = new Movie { Id = Guid.NewGuid(), Name = "Film" };
        Assert.Equal(2, (await Match(movie, LibMovies, collections)).Collection!.Id);
        Assert.Contains("C1 (manual, active, does not delete)", (await Match(movie, LibMovies, collections.Where(c => c.Id == 1))).Error);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Mark_finds_a_use_rules_off_collection_in_Maintainerr_3_and_fails_as_before_when_rules_cannot_be_read(bool rulesReadable)
    {
        var show = new Series { Id = Guid.NewGuid(), Name = "Show" };
        _items.Add(show);
        // Maintainerr 3.34 as reported: no collection has manualCollection set; the "Manual Removal Shows" rule has Use rules off.
        string Coll(int id, string title, string type, int action) => "{\"id\":" + id + ",\"title\":\"" + title + "\",\"libraryId\":\"" + LibShows + "\",\"type\":\"" + type + "\",\"isActive\":true,\"manualCollection\":false,\"deleteAfterDays\":15,\"arrAction\":" + action + ",\"sonarrSettingsId\":1,\"media\":[]}";
        using var server = new Server();
        server.Answer = (method, path, body) =>
        {
            if (path == "/api/collections") return (200, "[" + Coll(1, "Hard drive almost full - shows", "show", 0) + "," + Coll(2, "Manual Removal Shows", "show", 1) + "]");
            if (path == "/api/rules") return rulesReadable ? (200, "[{\"id\":1,\"collectionId\":1,\"useRules\":true,\"isActive\":true},{\"id\":2,\"collectionId\":2,\"useRules\":false,\"isActive\":true}]") : (500, "{}");
            if (path.Contains("/content/")) return (200, "{\"items\":[],\"totalSize\":0}");
            if (method == "POST" && path == "/api/collections/media/add") return (201, "{\"id\":2}");
            return (404, "{}");
        };
        var (actions, _, cache) = Services(server);
        using (cache)
        {
            if (rulesReadable)
            {
                await actions.MarkAsync(show, _f.Plugin.Configuration, CancellationToken.None);
                using var sent = JsonDocument.Parse(Assert.Single(server.Posts).Body);
                Assert.Equal(2, sent.RootElement.GetProperty("collectionId").GetInt32());
                Assert.Equal("show", sent.RootElement.GetProperty("context").GetProperty("type").GetString());
            }
            else
            {
                var failure = await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.MarkAsync(show, _f.Plugin.Configuration, CancellationToken.None));
                Assert.Contains("no active manual collection", failure.Message);
                Assert.Contains("rule groups could not be read", failure.Message);
                Assert.Empty(server.Posts);
            }
        }
    }

    [Fact]
    public async Task A_hanging_rules_read_falls_back_and_Keep_never_asks_for_the_rules()
    {
        var show = new Series { Id = Guid.NewGuid(), Name = "Show" };
        _items.Add(show);
        using var server = new Server();
        server.Answer = (_, path, _) =>
        {
            if (path == "/api/collections") return (200, "[{\"id\":2,\"title\":\"Manual\",\"libraryId\":\"" + LibShows + "\",\"type\":\"show\",\"isActive\":true,\"manualCollection\":false,\"arrAction\":1,\"media\":[]}]");
            if (path.Contains("/content/")) return (200, "{\"items\":[],\"totalSize\":0}");
            return (404, "{}");
        };
        static string Path(HttpRequestMessage request) => request.RequestUri!.AbsolutePath;
        var slow = new UnansweredRequests { Unanswered = request => Path(request) == "/api/rules" };
        var (actions, _, cache) = Services(server, slow);
        // Only the rules read, which follows the collections, runs into a timeout.
        slow.Sending = request => actions.Timeout = Path(request) == "/api/collections" ? TimeSpan.FromMilliseconds(1) : Until.Hang;
        using (cache)
        {
            // Slow rules read: the action still ends with the listed collections and the reason, not a bare timeout.
            var failure = await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.MarkAsync(show, _f.Plugin.Configuration, CancellationToken.None));
            Assert.Contains("rule groups could not be read", failure.Message);
            Assert.Empty(server.Posts);

            // Keep and Postpone never read the rules.
            var asked = new List<string>();
            slow.Sending = request => asked.Add(Path(request));
            actions.Timeout = Until.Hang;
            await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.UnmarkAsync(show, _f.Plugin.Configuration, CancellationToken.None));
            Assert.NotEmpty(asked);
            Assert.DoesNotContain("/api/rules", asked);
        }
    }

    [Fact]
    public async Task A_use_rules_off_collection_wins_over_a_custom_collection_on_one_library()
    {
        var show = new Series { Id = Guid.NewGuid(), Name = "Show" };
        var custom = new MaintainerrCollection(1, "Custom", LibShows, "show", true, true, 30, null, 1);
        var off = new MaintainerrCollection(2, "Rules off", LibShows, "show", true, true, 30, null, 1, true, true);
        var servers = new[] { new MaintainerrArrServer(1, "Sonarr", "http://127.0.0.1:1", "k") };
        Assert.Equal(2, (await Match(show, LibShows, new[] { custom, off }, _ => true, servers)).Collection!.Id);
        Assert.Equal(1, (await Match(show, LibShows, new[] { custom }, _ => true, servers)).Collection!.Id);
    }

    [Fact]
    public async Task Mark_adds_the_item_to_the_fitting_collection_with_the_key_and_refreshes_the_facts()
    {
        var movie = new Movie { Id = Guid.NewGuid(), Name = "Film" };
        _items.Add(movie);
        var added = DateTimeOffset.UtcNow.Date.ToString("yyyy-MM-dd HH:mm:ss");
        using var server = new Server();
        var marked = false;
        server.Answer = (method, path, body) =>
        {
            if (path == "/api/collections") return (200, Collections((1, "Leaving Soon (Movies)", LibMovies, "movie", 1, null, true, marked ? new[] { (movie.Id.ToString("N"), added) } : Array.Empty<(string, string)>()), (2, "Leaving Soon (Shows)", LibShows, "show", null, 1, true, Array.Empty<(string, string)>())));
            if (path.StartsWith("/api/collections/media/1/content/")) return (200, marked ? "{\"items\":[{\"mediaServerId\":\"" + movie.Id.ToString("N") + "\",\"addDate\":\"" + added + "\"}],\"totalSize\":1}" : "{\"items\":[],\"totalSize\":0}");
            if (path.Contains("/content/")) return (200, "{\"items\":[],\"totalSize\":0}");
            if (path == "/api/settings/radarr") return (200, "[{\"id\":1,\"serverName\":\"Radarr\",\"url\":\"http://127.0.0.1:1\",\"apiKey\":\"r\"}]");
            if (method == "POST" && path == "/api/collections/media/add") { marked = JsonDocument.Parse(body).RootElement.GetProperty("action").GetInt32() == 0; return (201, "{\"id\":1}"); }
            return (404, "{\"message\":\"nope\"}");
        };
        var (actions, leaving, cache) = Services(server);
        using (cache)
        {
            var state = await actions.MarkAsync(movie, _f.Plugin.Configuration, CancellationToken.None);
            var post = Assert.Single(server.Posts);
            Assert.Equal("/api/collections/media/add", post.Path);
            using var sent = JsonDocument.Parse(post.Body);
            Assert.Equal(0, sent.RootElement.GetProperty("action").GetInt32());
            Assert.Equal(movie.Id.ToString("N"), sent.RootElement.GetProperty("mediaId").GetString());
            Assert.Equal("movie", sent.RootElement.GetProperty("context").GetProperty("type").GetString());
            Assert.Equal(movie.Id.ToString("N"), sent.RootElement.GetProperty("context").GetProperty("id").GetString());
            Assert.Equal(1, sent.RootElement.GetProperty("collectionId").GetInt32());
            // One collection fits the movie's library: no *arr server is asked.
            Assert.DoesNotContain(server.Seen, s => s.Path.StartsWith("/api/settings/") || s.Path.StartsWith("/api/v3/"));

            // The facts were read again at once: the badge and the home row know the new member and its collection.
            Assert.True(state.Marked);
            Assert.Equal(1, state.CollectionId);
            Assert.Equal("Leaving Soon (Movies)", state.CollectionName);
            Assert.NotNull(state.DeleteAt);
            Assert.Equal(1, leaving.CollectionOf(movie.Id, _f.Plugin.Configuration));
            Assert.Equal(movie.Id, Assert.Single(leaving.MaintainerrItems(_f.Plugin.Configuration)).ItemId);

            // Marking again is refused before anything is sent.
            var again = await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.MarkAsync(movie, _f.Plugin.Configuration, CancellationToken.None));
            Assert.Contains("already marked", again.Message);
            Assert.Single(server.Posts);

            // Keep removes it from the collection it is in (action 1), then reads again.
            marked = false;
            var kept = await actions.UnmarkAsync(movie, _f.Plugin.Configuration, CancellationToken.None);
            var removal = server.Posts.Last();
            using var removed = JsonDocument.Parse(removal.Body);
            Assert.Equal(1, removed.RootElement.GetProperty("action").GetInt32());
            Assert.Equal(1, removed.RootElement.GetProperty("collectionId").GetInt32());
            Assert.False(kept.Marked);
            Assert.Null(leaving.CollectionOf(movie.Id, _f.Plugin.Configuration));
            var notMarked = await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.UnmarkAsync(movie, _f.Plugin.Configuration, CancellationToken.None));
            Assert.Contains("not marked", notMarked.Message);
        }
    }

    [Fact]
    public async Task Postpone_sends_the_days_or_none_for_a_reset_and_refuses_bad_counts_and_unmarked_items()
    {
        var series = new Series { Id = Guid.NewGuid(), Name = "Show" };
        _items.Add(series);
        using var server = new Server();
        server.Answer = (method, path, body) =>
        {
            if (path == "/api/collections") return (200, Collections((2, "Leaving Soon (Shows)", LibShows, "show", null, 1, true, new[] { (series.Id.ToString("N"), "2026-11-01 00:00:00") })));
            if (path.Contains("/content/")) return (200, "{\"items\":[{\"mediaServerId\":\"" + series.Id.ToString("N") + "\",\"addDate\":\"2026-11-01 00:00:00\"}],\"totalSize\":1}");
            if (method == "POST" && path == "/api/collections/media/postpone") return (200, "{\"collectionId\":2}");
            return (404, "{\"message\":\"nope\"}");
        };
        var (actions, leaving, cache) = Services(server);
        using (cache)
        {
            var state = await actions.PostponeAsync(series, 14, _f.Plugin.Configuration, CancellationToken.None);
            Assert.True(state.Marked);
            using var withDays = JsonDocument.Parse(server.Posts.Last().Body);
            Assert.Equal(14, withDays.RootElement.GetProperty("days").GetInt32());
            Assert.Equal(2, withDays.RootElement.GetProperty("collectionId").GetInt32());
            Assert.Equal(series.Id.ToString("N"), withDays.RootElement.GetProperty("mediaId").GetString());

            await actions.PostponeAsync(series, null, _f.Plugin.Configuration, CancellationToken.None);
            using var reset = JsonDocument.Parse(server.Posts.Last().Body);
            Assert.False(reset.RootElement.TryGetProperty("days", out _));

            await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.PostponeAsync(series, 0, _f.Plugin.Configuration, CancellationToken.None));
            await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.PostponeAsync(series, 3651, _f.Plugin.Configuration, CancellationToken.None));
            var other = new Movie { Id = Guid.NewGuid(), Name = "Unlisted" };
            _items.Add(other);
            Assert.Contains("not marked", (await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.PostponeAsync(other, 7, _f.Plugin.Configuration, CancellationToken.None))).Message);
            Assert.Equal(2, server.Posts.Count);
            Assert.All(server.Seen, s => Assert.True(s.Path.StartsWith("/api/")));
        }
    }

    [Fact]
    public async Task A_refused_or_failed_Maintainerr_answer_is_reported_by_its_reason_without_the_address()
    {
        var movie = new Movie { Id = Guid.NewGuid(), Name = "Film" };
        _items.Add(movie);
        using var server = new Server();
        server.Answer = (method, path, body) =>
        {
            if (path == "/api/collections") return (200, Collections((1, "Leaving Soon (Movies)", LibMovies, "movie", 1, null, true, Array.Empty<(string, string)>())));
            if (path.Contains("/content/")) return (200, "{\"items\":[],\"totalSize\":0}");
            if (method == "POST") return (400, "{\"message\":\"This item cannot be applied to the selected collection\",\"statusCode\":400}");
            return (404, "{}");
        };
        var (actions, _, cache) = Services(server);
        using (cache)
        {
            var ex = await Assert.ThrowsAsync<MaintainerrHttp.MaintainerrException>(() => actions.MarkAsync(movie, _f.Plugin.Configuration, CancellationToken.None));
            Assert.Equal("This item cannot be applied to the selected collection", MaintainerrHttp.Describe(ex));
            Assert.DoesNotContain(server.Url, MaintainerrHttp.Describe(ex));
            Assert.Equal("HTTP 500", MaintainerrHttp.Describe(new MaintainerrHttp.MaintainerrException(500, null)));
        }
    }

    [Fact]
    public void Collections_are_read_with_the_fields_the_resolver_needs()
    {
        var json = "[{\"id\":7,\"title\":\"Leaving Soon (Regional)\",\"libraryId\":\"b925f3517169c65bba6374115cc0fe95\",\"type\":\"movie\",\"isActive\":true,\"manualCollection\":true,\"deleteAfterDays\":30,\"radarrSettingsId\":1,\"sonarrSettingsId\":null,\"media\":[]},{\"id\":10,\"title\":\"Shows\",\"libraryId\":\"a6\",\"type\":2,\"isActive\":false,\"manualCollection\":false,\"sonarrSettingsId\":1},{\"nonsense\":true}]";
        var parsed = MaintainerrActions.ParseCollections(JsonDocument.Parse(json).RootElement);
        Assert.Equal(2, parsed.Count);
        Assert.Equal(new MaintainerrCollection(7, "Leaving Soon (Regional)", "b925f3517169c65bba6374115cc0fe95", "movie", true, true, 30, 1, null), parsed[0]);
        Assert.Equal(new MaintainerrCollection(10, "Shows", "a6", "show", false, false, null, null, 1), parsed[1]);
        Assert.Equal(parsed, MaintainerrActions.ParseCollections(JsonDocument.Parse("{\"data\":" + json + "}").RootElement));
        Assert.Throws<JsonException>(() => MaintainerrActions.ParseCollections(JsonDocument.Parse("{\"error\":1}").RootElement));
    }

    [Fact]
    public void The_home_row_lists_visible_movies_and_series_in_the_lists_order_once_each_within_the_limit()
    {
        var series = new Series { Id = Guid.NewGuid(), Name = "Show" };
        var season = new Season { Id = Guid.NewGuid(), Name = "S1", SeriesId = series.Id };
        var episode = new Episode { Id = Guid.NewGuid(), Name = "Pilot", SeriesId = series.Id, SeasonId = season.Id };
        var soon = new Movie { Id = Guid.NewGuid(), Name = "Soon" };
        var later = new Movie { Id = Guid.NewGuid(), Name = "Later" };
        var undated = new Movie { Id = Guid.NewGuid(), Name = "Undated" };
        var gone = Guid.NewGuid();
        _items.AddRange(new BaseItem[] { series, season, episode, soon, later, undated });
        var hidden = new Movie { Id = Guid.NewGuid(), Name = "Hidden" };
        var broken = new Movie { Id = Guid.NewGuid(), Name = "Broken" };
        _items.AddRange(new[] { hidden, broken });
        var titles = new[] { soon.Id, gone, hidden.Id, broken.Id, episode.Id, season.Id, later.Id, undated.Id }.Select(id => new LeavingTitle(id, null, false, null));
        bool Visible(BaseItem item) => item == broken ? throw new InvalidOperationException("no live tv manager") : item != hidden;
        var ordered = LeavingSoonSectionResults.Pick(titles, id => _items.SingleOrDefault(i => i.Id == id), Visible);
        Assert.Equal(new[] { "Soon", "Show", "Later", "Undated" }, ordered.Select(i => i.Name));

        var many = Enumerable.Range(0, LeavingSoonHomeSection.Limit + 5).Select(i => new Movie { Id = Guid.NewGuid(), Name = "M" + i }).ToList();
        _items.AddRange(many);
        Assert.Equal(LeavingSoonHomeSection.Limit, LeavingSoonSectionResults.Pick(many.Select(m => new LeavingTitle(m.Id, 1, false, null)), id => _items.SingleOrDefault(i => i.Id == id), _ => true).Count);
    }

    /// <summary>What a viewer may not open does not tell them, through its show, that something of it is leaving.</summary>
    [Fact]
    public void A_season_or_episode_the_viewer_may_not_open_does_not_put_its_show_in_the_row()
    {
        var series = new Series { Id = Guid.NewGuid(), Name = "Show" };
        var season = new Season { Id = Guid.NewGuid(), Name = "S1", SeriesId = series.Id };
        var episode = new Episode { Id = Guid.NewGuid(), Name = "Pilot", SeriesId = series.Id, SeasonId = season.Id };
        _items.AddRange(new BaseItem[] { series, season, episode });
        var leaving = new[] { episode.Id, season.Id }.Select(id => new LeavingTitle(id, null, false, null)).ToArray();
        string[] Row(params BaseItem[] shut) => LeavingSoonSectionResults.Pick(leaving, id => _items.SingleOrDefault(i => i.Id == id), i => !shut.Contains(i)).Select(i => i.Name).ToArray();
        Assert.Empty(Row(episode, season));
        Assert.Empty(Row(series));
        // One of them is enough, whichever comes first.
        Assert.Equal(new[] { "Show" }, Row(episode));
        Assert.Equal(new[] { "Show" }, Row(season));
    }

    private sealed class HiddenSeries : Series
    {
        public override bool IsVisible(User user, bool skipAllowedTagsCheck = false) => false;
    }

    // upstream 6c922d10: GET leaving-soon/items answers like /Items for home screen plugins such as KefinTweaks.
    [Fact]
    public async Task The_item_list_route_answers_like_Items_soonest_first_as_the_user_may_see_them()
    {
        // Series: a movie's visibility check needs Jellyfin's Live TV manager, which a unit test does not have.
        var soon = new Series { Id = Guid.NewGuid(), Name = "Soon" };
        var later = new Series { Id = Guid.NewGuid(), Name = "Later" };
        var hidden = new HiddenSeries { Id = Guid.NewGuid(), Name = "Hidden" };
        _items.AddRange(new BaseItem[] { soon, later, hidden });
        string Ago(int days) => DateTimeOffset.UtcNow.Date.AddDays(-days).ToString("yyyy-MM-dd HH:mm:ss");
        // Removal is 30 days after the date added: the one added longest ago leaves first.
        var media = new[] { (later.Id.ToString("N"), Ago(1)), (hidden.Id.ToString("N"), Ago(20)), (soon.Id.ToString("N"), Ago(10)) };
        var content = "{\"items\":[" + string.Join(",", media.Select(m => "{\"mediaServerId\":\"" + m.Item1 + "\",\"addDate\":\"" + m.Item2 + "\"}")) + "],\"totalSize\":3}";
        using var server = new Server();
        server.Answer = (method, path, body) => path == "/api/collections" ? (200, Collections((2, "Leaving Soon (Shows)", LibShows, "show", null, 1, true, media)))
            : path.StartsWith("/api/collections/media/2/content/") ? (200, content)
            : path.Contains("/content/") ? (200, "{\"items\":[],\"totalSize\":0}") : (404, "{}");
        var (_, leaving, cache) = Services(server);
        using (cache)
        {
            Assert.True(await leaving.RefreshAsync(_f.Plugin.Configuration, force: true, CancellationToken.None));
            var viewer = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
            var users = new Mock<IUserManager>();
            users.Setup(u => u.GetUserById(viewer.Id)).Returns(viewer);
            var dto = new Mock<IDtoService>();
            dto.Setup(d => d.GetBaseItemDtos(It.IsAny<IReadOnlyList<BaseItem>>(), It.IsAny<DtoOptions>(), It.IsAny<User?>(), It.IsAny<BaseItem?>()))
                .Returns(new InvocationFunc(call => ((IReadOnlyList<BaseItem>)call.Arguments[0]).Select(i => new BaseItemDto { Id = i.Id, Name = i.Name }).ToList()));
            var controller = (JeMediaTagsController)ApiAssetTests.Controller(typeof(JeMediaTagsController), _f.Core, users.Object, _library.Object, cache);
            controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(viewer.Id);
            string[] Names(int? limit) => controller.GetLeavingSoonItems(leaving, dto.Object, limit).Value!.Items.Select(i => i.Name!).ToArray();

            // Soonest removal first, without what the user cannot see, as {Items, TotalRecordCount}; a limit cuts it.
            var answer = controller.GetLeavingSoonItems(leaving, dto.Object, null).Value!;
            Assert.Equal(new[] { "Soon", "Later" }, answer.Items.Select(i => i.Name));
            Assert.Equal(2, answer.TotalRecordCount);
            Assert.Equal(new[] { "Soon" }, Names(1));
            Assert.Equal(new[] { "Soon", "Later" }, Names(0));
            // Neither the home row nor the page has to be on.
            _f.Plugin.Configuration.LeavingSoonHomeRow = false;
            _f.Plugin.Configuration.LeavingSoonPageEnabled = false;
            Assert.Equal(new[] { "Soon", "Later" }, Names(null));
            // No signed-in Jellyfin user: refused. No removal tool with an address: 404.
            controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.NewGuid());
            Assert.IsType<ForbidResult>(controller.GetLeavingSoonItems(leaving, dto.Object, null).Result);
            _f.Plugin.Configuration.LeavingSoonMaintainerrUrl = string.Empty;
            Assert.IsType<NotFoundResult>(controller.GetLeavingSoonItems(leaving, dto.Object, null).Result);
        }
    }

    // upstream 8328c6d4: Wholphin cannot decode some 4K track lists (VideoRangeType DOVIWithHDR10Plus), so its requests
    // get every field but MediaSources and MediaStreams; every other client still gets the full items.
    [Fact]
    public async Task The_item_list_leaves_the_track_lists_out_for_Wholphin_only()
    {
        var show = new Series { Id = Guid.NewGuid(), Name = "Show" };
        _items.Add(show);
        var media = new[] { (show.Id.ToString("N"), DateTimeOffset.UtcNow.Date.AddDays(-1).ToString("yyyy-MM-dd HH:mm:ss")) };
        using var server = new Server();
        server.Answer = (method, path, body) => path == "/api/collections" ? (200, Collections((2, "Leaving Soon (Shows)", LibShows, "show", null, 1, true, media)))
            : path.Contains("/content/") ? (200, "{\"items\":[],\"totalSize\":0}") : (404, "{}");
        var (_, leaving, cache) = Services(server);
        using (cache)
        {
            Assert.True(await leaving.RefreshAsync(_f.Plugin.Configuration, force: true, CancellationToken.None));
            var viewer = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
            var users = new Mock<IUserManager>();
            users.Setup(u => u.GetUserById(viewer.Id)).Returns(viewer);
            var asked = new List<DtoOptions>();
            var dto = new Mock<IDtoService>();
            dto.Setup(d => d.GetBaseItemDtos(It.IsAny<IReadOnlyList<BaseItem>>(), It.IsAny<DtoOptions>(), It.IsAny<User?>(), It.IsAny<BaseItem?>()))
                .Returns(new InvocationFunc(call =>
                {
                    asked.Add((DtoOptions)call.Arguments[1]);
                    return ((IReadOnlyList<BaseItem>)call.Arguments[0]).Select(i => new BaseItemDto { Id = i.Id, Name = i.Name }).ToList();
                }));
            var controller = (JeMediaTagsController)ApiAssetTests.Controller(typeof(JeMediaTagsController), _f.Core, users.Object, _library.Object, cache);
            IReadOnlyList<ItemFields> Fields(string? client)
            {
                var claims = new List<System.Security.Claims.Claim> { new("Jellyfin-UserId", viewer.Id.ToString()) };
                if (client != null) claims.Add(new("Jellyfin-Client", client));
                controller.HttpContext.User = new System.Security.Claims.ClaimsPrincipal(new System.Security.Claims.ClaimsIdentity(claims, "Test"));
                Assert.Equal(new[] { "Show" }, controller.GetLeavingSoonItems(leaving, dto.Object, null).Value!.Items.Select(i => i.Name));
                return asked[^1].Fields;
            }

            var full = new DtoOptions().Fields;
            Assert.Contains(ItemFields.MediaSources, full);
            Assert.Equal(full, Fields(null));
            Assert.Equal(full, Fields("Jellyfin Web"));
            Assert.Equal(full, Fields("Wholphin Remote"));
            foreach (var wholphin in new[] { "Wholphin", "wholphin" })
            {
                var fields = Fields(wholphin);
                Assert.DoesNotContain(ItemFields.MediaSources, fields);
                Assert.DoesNotContain(ItemFields.MediaStreams, fields);
                Assert.Equal(full.Where(f => f != ItemFields.MediaSources && f != ItemFields.MediaStreams), fields);
            }
        }
    }

    /// <summary>A series the user has (or has not) watched to the end, without Jellyfin's user data store.</summary>
    private sealed class WatchedSeries : Series
    {
        public bool Played { get; init; }

        public override bool IsPlayed(User user, UserItemData? userItemData) => Played;
    }

    /// <summary>A season the user has watched, of a show they have not.</summary>
    private sealed class WatchedSeason : Season
    {
        public override bool IsPlayed(User user, UserItemData? userItemData) => true;
    }

    // upstream c6437f16: Home Screen Sections keeps its Hide Watched checkbox disabled for a plugin's section, so the
    // row has its own switch, and it leaves out what the user has watched only when it is on.
    [Fact]
    public async Task The_home_row_leaves_out_watched_titles_only_while_its_switch_is_on()
    {
        var fresh = new WatchedSeries { Id = Guid.NewGuid(), Name = "Fresh", Played = false };
        var seen = new WatchedSeries { Id = Guid.NewGuid(), Name = "Seen", Played = true };
        var begun = new WatchedSeries { Id = Guid.NewGuid(), Name = "Begun", Played = false };
        var season = new WatchedSeason { Id = Guid.NewGuid(), Name = "Season 1", SeriesId = begun.Id };
        _items.AddRange(new BaseItem[] { fresh, seen, begun, season });
        string Ago(int days) => DateTimeOffset.UtcNow.Date.AddDays(-days).ToString("yyyy-MM-dd HH:mm:ss");
        var media = new[] { (seen.Id.ToString("N"), Ago(10)), (fresh.Id.ToString("N"), Ago(1)), (season.Id.ToString("N"), Ago(0)) };
        var content = "{\"items\":[" + string.Join(",", media.Select(m => "{\"mediaServerId\":\"" + m.Item1 + "\",\"addDate\":\"" + m.Item2 + "\"}")) + "],\"totalSize\":3}";
        using var server = new Server();
        server.Answer = (method, path, body) => path == "/api/collections" ? (200, Collections((2, "Leaving Soon (Shows)", LibShows, "show", null, 1, true, media)))
            : path.StartsWith("/api/collections/media/2/content/") ? (200, content)
            : path.Contains("/content/") ? (200, "{\"items\":[],\"totalSize\":0}") : (404, "{}");
        var (_, leaving, cache) = Services(server);
        using (cache)
        {
            Assert.True(await leaving.RefreshAsync(_f.Plugin.Configuration, force: true, CancellationToken.None));
            var viewer = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
            var users = new Mock<IUserManager>();
            users.Setup(u => u.GetUserById(viewer.Id)).Returns(viewer);
            var dto = new Mock<IDtoService>();
            dto.Setup(d => d.GetBaseItemDtos(It.IsAny<IReadOnlyList<BaseItem>>(), It.IsAny<DtoOptions>(), It.IsAny<User?>(), It.IsAny<BaseItem?>()))
                .Returns(new InvocationFunc(call => ((IReadOnlyList<BaseItem>)call.Arguments[0]).Select(i => new BaseItemDto { Id = i.Id, Name = i.Name }).ToList()));
            var row = new LeavingSoonSectionResults(_library.Object, users.Object, dto.Object, leaving);
            string[] Row() => row.GetResults(new LeavingSoonSectionResults.Request { UserId = viewer.Id }).Items.Select(i => i.Name!).ToArray();

            Assert.False(new PluginConfiguration().LeavingSoonHideWatched);
            Assert.Equal(new[] { "Seen", "Fresh", "Begun" }, Row());
            _f.Plugin.Configuration.LeavingSoonHideWatched = true;
            // A leaving season they have watched: the row shows its show, which they have not.
            Assert.Equal(new[] { "Fresh", "Begun" }, Row());
        }
    }

    [Fact]
    public void The_row_and_the_actions_need_their_switch_and_a_Maintainerr_url()
    {
        var config = new PluginConfiguration { LeavingSoonMaintainerrUrl = "http://maintainerr:6246" };
        Assert.True(LeavingSoonHomeSection.Wanted(config));
        Assert.True(MaintainerrActions.Enabled(config));
        Assert.False(LeavingSoonHomeSection.Wanted(new PluginConfiguration { LeavingSoonMaintainerrUrl = "http://maintainerr:6246", LeavingSoonHomeRow = false }));
        Assert.False(MaintainerrActions.Enabled(new PluginConfiguration { LeavingSoonMaintainerrUrl = "http://maintainerr:6246", LeavingSoonMaintainerrActions = false }));
        Assert.False(LeavingSoonHomeSection.Wanted(new PluginConfiguration { LeavingSoonCollections = "Leaving Soon" }));
        Assert.False(MaintainerrActions.Enabled(null));
        Assert.Matches("^[A-Za-z][A-Za-z0-9_-]*$", LeavingSoonHomeSection.SectionId);
        // The home row's state comes from LeavingSoonHomeSection through LeavingSoonService (here it says what it found).
        var leaving = new LeavingSoonService(Clients(), Path.Combine(_f.Core.Root, "none.json"), null, _f.Core.Logger);
        Assert.Equal("unknown", leaving.Status(config).HomeRow);
        leaving.HomeRowStatus = "hss-missing";
        var status = leaving.Status(config);
        Assert.True(status.Actions);
        Assert.Equal("hss-missing", status.HomeRow);
        // Not wanted is "off", whatever the row's service last found.
        Assert.Equal("off", leaving.Status(new PluginConfiguration()).HomeRow);
        Assert.Equal("off", leaving.Status(new PluginConfiguration { LeavingSoonMaintainerrUrl = "http://maintainerr:6246", LeavingSoonHomeRow = false }).HomeRow);
        Assert.False(leaving.Status(new PluginConfiguration { LeavingSoonMaintainerrUrl = "http://maintainerr:6246", LeavingSoonMaintainerrActions = false }).Actions);
    }
    [Fact]
    public async Task The_routes_answer_administrators_only_and_nothing_while_the_actions_are_off()
    {
        var movie = new Movie { Id = Guid.NewGuid(), Name = "Film" };
        _items.Add(movie);
        using var server = new Server();
        server.Answer = (method, path, body) => path == "/api/collections"
            ? (200, Collections((1, "Leaving Soon (Movies)", LibMovies, "movie", 1, null, true, Array.Empty<(string, string)>())))
            : path.Contains("/content/") ? (200, "{\"items\":[],\"totalSize\":0}") : (201, "{}");
        var (actions, _, cache) = Services(server);
        using (cache)
        {
            var admin = new User("admin", "default", "default") { Id = Guid.NewGuid() };
            var viewer = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
            var users = new Mock<IUserManager>();
            users.Setup(u => u.GetUserById(admin.Id)).Returns(admin);
            users.Setup(u => u.GetUserById(viewer.Id)).Returns(viewer);
            var controller = (JeMediaTagsController)ApiAssetTests.Controller(typeof(JeMediaTagsController), _f.Core, users.Object, _library.Object, cache);
            var body = new MaintainerrActionRequest { ItemId = movie.Id };

            // A non-administrator is refused before anything is read or sent.
            controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(viewer.Id);
            Assert.IsType<ForbidResult>(controller.GetMaintainerrItemState(movie.Id, actions));
            Assert.IsType<ForbidResult>(await controller.MarkForMaintainerrRemoval(body, actions, CancellationToken.None));
            Assert.IsType<ForbidResult>(await controller.KeepFromMaintainerrRemoval(body, actions, CancellationToken.None));
            Assert.IsType<ForbidResult>(await controller.PostponeMaintainerrRemoval(new MaintainerrActionRequest { ItemId = movie.Id, Days = 7 }, actions, CancellationToken.None));
            Assert.Empty(server.Seen);

            controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(admin.Id, admin: true);
            var state = Assert.IsType<OkObjectResult>(controller.GetMaintainerrItemState(movie.Id, actions)).Value as MaintainerrItemState;
            Assert.False(state!.Marked);
            Assert.True(state.Supported);
            Assert.IsType<NotFoundResult>(controller.GetMaintainerrItemState(Guid.NewGuid(), actions));
            Assert.IsType<BadRequestObjectResult>(await controller.MarkForMaintainerrRemoval(new MaintainerrActionRequest(), actions, CancellationToken.None));
            Assert.IsType<OkObjectResult>(await controller.MarkForMaintainerrRemoval(body, actions, CancellationToken.None));
            Assert.Single(server.Posts);

            // Switched off (or no Maintainerr URL): every route answers 404 and nothing reaches Maintainerr.
            _f.Plugin.Configuration.LeavingSoonMaintainerrActions = false;
            var seen = server.Seen.Count;
            Assert.IsType<NotFoundResult>(controller.GetMaintainerrItemState(movie.Id, actions));
            Assert.IsType<NotFoundResult>(await controller.KeepFromMaintainerrRemoval(body, actions, CancellationToken.None));
            _f.Plugin.Configuration.LeavingSoonMaintainerrActions = true;
            _f.Plugin.Configuration.LeavingSoonMaintainerrUrl = string.Empty;
            Assert.IsType<NotFoundResult>(await controller.PostponeMaintainerrRemoval(new MaintainerrActionRequest { ItemId = movie.Id, Days = 7 }, actions, CancellationToken.None));
            Assert.Equal(seen, server.Seen.Count);
        }
    }

    [Fact]
    public async Task A_failed_Maintainerr_answers_502_with_its_reason_and_a_refusal_400()
    {
        var movie = new Movie { Id = Guid.NewGuid(), Name = "Film" };
        _items.Add(movie);
        using var server = new Server();
        server.Answer = (method, path, body) => path == "/api/collections"
            ? (200, Collections((2, "Leaving Soon (Shows)", LibShows, "show", null, 1, true, Array.Empty<(string, string)>())))
            : path.Contains("/content/") ? (200, "{\"items\":[],\"totalSize\":0}") : (500, "{\"message\":\"database is locked\"}");
        var (actions, _, cache) = Services(server);
        using (cache)
        {
            var admin = new User("admin", "default", "default") { Id = Guid.NewGuid() };
            var users = new Mock<IUserManager>();
            users.Setup(u => u.GetUserById(admin.Id)).Returns(admin);
            var controller = (JeMediaTagsController)ApiAssetTests.Controller(typeof(JeMediaTagsController), _f.Core, users.Object, _library.Object, cache);
            controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(admin.Id, admin: true);
            // No manual collection for movies: a refusal with the reason, nothing sent.
            var refused = Assert.IsType<BadRequestObjectResult>(await controller.MarkForMaintainerrRemoval(new MaintainerrActionRequest { ItemId = movie.Id }, actions, CancellationToken.None));
            Assert.Contains("no manual collection for movies", JsonSerializer.Serialize(refused.Value));
            Assert.Empty(server.Posts);

            server.Answer = (method, path, body) => path == "/api/collections"
                ? (200, Collections((1, "Leaving Soon (Movies)", LibMovies, "movie", 1, null, true, Array.Empty<(string, string)>())))
                : path.Contains("/content/") ? (200, "{\"items\":[],\"totalSize\":0}") : (500, "{\"message\":\"database is locked\"}");
            var failed = Assert.IsType<ObjectResult>(await controller.MarkForMaintainerrRemoval(new MaintainerrActionRequest { ItemId = movie.Id }, actions, CancellationToken.None));
            Assert.Equal(502, failed.StatusCode);
            var text = JsonSerializer.Serialize(failed.Value);
            Assert.Contains("Maintainerr: database is locked", text);
            Assert.DoesNotContain(server.Url, text);
            Assert.DoesNotContain("secret-key", text);
        }
    }
}
