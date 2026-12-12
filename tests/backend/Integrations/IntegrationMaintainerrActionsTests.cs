using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Helpers;
using Jellyfin.Plugin.JellyfinEnhanced.Services;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using Microsoft.Extensions.DependencyInjection;
using Moq;

namespace JE.Tests;

/// <summary>
/// The administrator's Maintainerr actions: which manual collection an item goes to (library, then
/// the *arr server that holds it, then type), the requests Mark, Keep and Postpone send, the refresh
/// that follows, the collection id kept per member, and the home row's item order.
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
        private readonly HttpListener _listener = new();
        public string Url { get; }
        public List<(string Method, string Path, string Body)> Seen { get; } = new();
        public Func<string, string, string, (int Status, string Body)> Answer { get; set; } = (_, _, _) => (404, "{}");

        public Server()
        {
            var probe = new TcpListener(IPAddress.Loopback, 0);
            probe.Start();
            var port = ((IPEndPoint)probe.LocalEndpoint).Port;
            probe.Stop();
            Url = $"http://127.0.0.1:{port}";
            _listener.Prefixes.Add(Url + "/");
            _listener.Start();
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

    [Fact]
    public void A_radarr_file_matches_only_the_selected_version()
    {
        var v4k = new MediaBrowser.Model.Dto.MediaSourceInfo { Path = "/media/Film (2024)/Film.2160p.mkv", MediaStreams = new List<MediaStream> { new() { Type = MediaStreamType.Video, Height = 2160 } } };
        var fhd = new MediaBrowser.Model.Dto.MediaSourceInfo { Path = "/media/Film (2024)/Film.1080p.mkv", MediaStreams = new List<MediaStream> { new() { Type = MediaStreamType.Video, Height = 1080 } } };
        using var radarr4k = JsonDocument.Parse("{\"movieFile\":{\"path\":\"/data/Film.2160p.mkv\",\"quality\":{\"quality\":{\"resolution\":2160}}}}");
        Assert.True(MaintainerrActions.FileMatchesVersion(radarr4k.RootElement, v4k));
        Assert.False(MaintainerrActions.FileMatchesVersion(radarr4k.RootElement, fhd));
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

    private (MaintainerrActions Actions, LeavingSoonService Leaving, TagCacheService Cache) Services(Server server)
    {
        _f.Plugin.Configuration.TagCacheServerMode = true;
        _f.Plugin.Configuration.LeavingSoonMaintainerrUrl = server.Url;
        _f.Plugin.Configuration.LeavingSoonMaintainerrApiKey = "secret-key";
        var clients = Clients();
        var leaving = new LeavingSoonService(clients, Path.Combine(_f.Core.Root, "leaving-soon.json"), _library.Object, _f.Core.Logger) { Timeout = TimeSpan.FromSeconds(5) };
        var cache = new TagCacheService(_library.Object, _f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), _f.Core.Logger, new MatroskaLanguageCache(_f.Core.Paths.Object, _f.Core.Logger), leavingSoonService: leaving);
        var actions = new MaintainerrActions(clients, _library.Object, leaving, cache, _f.Core.Logger) { Timeout = TimeSpan.FromSeconds(5) };
        return (actions, leaving, cache);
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
            if (path == "/api/rules") { Thread.Sleep(3000); return (200, "[]"); }
            if (path.Contains("/content/")) return (200, "{\"items\":[],\"totalSize\":0}");
            return (404, "{}");
        };
        var (actions, _, cache) = Services(server);
        actions.Timeout = TimeSpan.FromMilliseconds(800);
        using (cache)
        {
            // Slow rules read: the action still ends with the listed collections and the reason, not a bare timeout.
            var failure = await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.MarkAsync(show, _f.Plugin.Configuration, CancellationToken.None));
            Assert.Contains("rule groups could not be read", failure.Message);
            Assert.Empty(server.Posts);

            // Keep and Postpone never read the rules.
            lock (server.Seen) server.Seen.Clear();
            await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.UnmarkAsync(show, _f.Plugin.Configuration, CancellationToken.None));
            Assert.DoesNotContain(server.Seen, s => s.Path == "/api/rules");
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
    public void The_home_row_lists_visible_movies_and_series_soonest_first_once_each_within_the_limit()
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
        var members = new List<(Guid, long?)> { (later.Id, 20L), (undated.Id, null), (episode.Id, 5L), (soon.Id, 1L), (season.Id, 7L), (gone, 2L), (hidden.Id, 3L), (broken.Id, 4L) };
        bool Visible(BaseItem item) => item == broken ? throw new InvalidOperationException("no live tv manager") : item != hidden;
        var ordered = LeavingSoonSectionResults.Order(members, id => _items.SingleOrDefault(i => i.Id == id), Visible);
        Assert.Equal(new[] { "Soon", "Show", "Later", "Undated" }, ordered.Select(i => i.Name));

        var many = Enumerable.Range(0, LeavingSoonHomeSection.Limit + 5).Select(i => new Movie { Id = Guid.NewGuid(), Name = "M" + i }).ToList();
        _items.AddRange(many);
        Assert.Equal(LeavingSoonHomeSection.Limit, LeavingSoonSectionResults.Order(many.Select(m => (m.Id, (long?)1L)).ToList(), id => _items.SingleOrDefault(i => i.Id == id), _ => true).Count);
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
        var status = new LeavingSoonService(Clients(), Path.Combine(_f.Core.Root, "none.json"), null, _f.Core.Logger).Status(config, "hss-missing");
        Assert.True(status.Actions);
        Assert.Equal("hss-missing", status.HomeRow);
        Assert.Equal("off", new LeavingSoonService(Clients(), Path.Combine(_f.Core.Root, "none.json"), null, _f.Core.Logger).Status(new PluginConfiguration()).HomeRow);
    }
}
