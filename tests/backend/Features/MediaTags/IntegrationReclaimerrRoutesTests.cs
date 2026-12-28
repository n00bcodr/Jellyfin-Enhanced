using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using Moq;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// This tree's Reclaimerr routes (the partials of <see cref="JeMediaTagsController"/>) over Reclaimerr 0.6.15's token API
/// (upstream da3d9ee9), against a loopback Reclaimerr: what the Leaving soon list answers (sizes, the requests' failure reason
/// and source for administrators only, standalone visibility), a review read from another Reclaimerr, and who may use the
/// import and the audit. Upstream's own suite, <see cref="IntegrationReclaimerrTests"/>, covers the services.
/// </summary>
[Collection("Plugin singleton")]
public sealed partial class IntegrationReclaimerrRoutesTests : IDisposable
{
    private readonly ApiPluginFixture _f = new();
    private readonly Mock<ILibraryManager> _library = new();
    private readonly List<BaseItem> _items = new();
    private readonly ILibraryManager? _previousLibrary = BaseItem.LibraryManager;

    public IntegrationReclaimerrRoutesTests()
    {
        _library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => _items.SingleOrDefault(i => i.Id == id));
        _library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) => _items.SingleOrDefault(i => i.Id == id));
        _library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns(Array.Empty<BaseItem>());
        BaseItem.LibraryManager = _library.Object;
    }

    public void Dispose()
    {
        BaseItem.LibraryManager = _previousLibrary!;
        _f.Dispose();
    }

    /// <summary>
    /// A series in a library the user may not open: its rating and tags would let them see it (<see cref="BaseItem.IsVisible"/>),
    /// the library does not (<see cref="BaseItem.IsVisibleStandalone"/>).
    /// </summary>
    private sealed class PrivateSeries : Series
    {
        public override bool IsVisibleStandalone(User user) => false;
    }

    /// <summary>An episode in a library the user may open: for a video <see cref="BaseItem.IsVisibleStandalone"/> asks the server's live TV recordings.</summary>
    private sealed class OpenEpisode : Episode
    {
        public override bool IsVisibleStandalone(User user) => true;
        public override string GetClientTypeName() => nameof(Episode);
    }

    /// <summary>A film in a library the user may open, as <see cref="OpenEpisode"/>.</summary>
    private sealed class OpenMovie : Movie
    {
        public override bool IsVisibleStandalone(User user) => true;
        public override string GetClientTypeName() => nameof(Movie);
    }

    /// <summary>A series in a library the user may open: with a <see cref="BaseItem.Path"/>, <see cref="BaseItem.IsVisibleStandalone"/> asks for its folders.</summary>
    private sealed class OpenSeries : Series
    {
        public override bool IsVisibleStandalone(User user) => true;
        public override string GetClientTypeName() => nameof(Series);
    }

    /// <summary>A request the loopback Reclaimerr saw.</summary>
    private sealed record Hit(string Method, string Path, string Body, string? Bearer, string? User);

    /// <summary>A loopback Reclaimerr 0.6.15: <see cref="Routes"/> answers by "METHOD path" (query included), else an empty page.</summary>
    private sealed class Reclaimerr : IDisposable
    {
        private readonly HttpListener _listener;
        public string Url { get; }
        public List<Hit> Seen { get; } = new();
        public Dictionary<string, (int Status, string Body)> Routes { get; } = new(StringComparer.Ordinal);
        /// <summary>Requests that get no answer while the server lives (a slow Reclaimerr).</summary>
        public Func<Hit, bool> Unanswered { get; set; } = _ => false;
        /// <summary>What a request waits for before its answer, while others are answered.</summary>
        public Func<Hit, Task> Before { get; set; } = _ => Task.CompletedTask;

        public Reclaimerr()
        {
            (_listener, Url) = Loopback.Listen();
            _ = Task.Run(async () =>
            {
                while (true)
                {
                    HttpListenerContext context;
                    try { context = await _listener.GetContextAsync(); } catch { return; }
                    Hit hit;
                    try
                    {
                        using var reader = new StreamReader(context.Request.InputStream);
                        hit = new Hit(context.Request.HttpMethod, context.Request.Url!.PathAndQuery, await reader.ReadToEndAsync(), context.Request.Headers["Authorization"], context.Request.Headers["Remote-User"]);
                        lock (Seen) Seen.Add(hit);
                    }
                    catch
                    {
                        try { context.Response.Close(); } catch { }
                        continue;
                    }

                    var reply = hit.Path == "/openapi.json" ? (200, "{\"openapi\":\"3.1.0\",\"info\":{\"title\":\"reclaimerr API\",\"version\":\"0.6.15\"}}")
                        : Routes.TryGetValue(hit.Method + " " + hit.Path, out var route) ? route : (200, "{\"items\":[],\"total_pages\":1}");
                    // Its connection stays open; the requests after it are answered.
                    if (Unanswered(hit)) continue;
                    var before = Before(hit);
                    if (before.IsCompleted) await Respond(context, reply);
                    else _ = before.ContinueWith(_ => Respond(context, reply), TaskScheduler.Default);
                }
            });
        }

        private static async Task Respond(HttpListenerContext context, (int Status, string Body) reply)
        {
            try
            {
                var bytes = Encoding.UTF8.GetBytes(reply.Body);
                context.Response.StatusCode = reply.Status;
                context.Response.ContentType = "application/json";
                context.Response.ContentLength64 = bytes.Length;
                await context.Response.OutputStream.WriteAsync(bytes);
            }
            catch { /* client gone */ }
            finally { try { context.Response.Close(); } catch { } }
        }

        public List<Hit> Posts { get { lock (Seen) return Seen.Where(s => s.Method == "POST").ToList(); } }
        public List<Hit> All { get { lock (Seen) return Seen.ToList(); } }
        public void Dispose() => _listener.Close();
    }

    private const string Pending = "GET /api/v1/delete-requests?status=pending&per_page=200&page=1";
    private const string Approved = "GET /api/v1/delete-requests?status=approved&per_page=200&page=1";
    private const string Grace = "GET /api/v1/delete-requests/approval-options";
    private const string Feed = "GET /api/v1/leaving-soon?per_page=200&page=1";

    private (ReclaimerrActions Actions, LeavingSoonService Leaving, TagCacheService Cache) Services(Reclaimerr server)
    {
        var c = _f.Plugin.Configuration;
        c.TagCacheServerMode = true;
        c.LeavingSoonMaintainerrEnabled = false;
        c.ReclaimerrEnabled = true;
        c.ReclaimerrUrl = server.Url;
        c.ReclaimerrToken = "rcl_secret";
        c.ReclaimerrUserRequests = false;
        c.LeavingSoonMaintainerrActions = true;
        c.LeavingSoonPageEnabled = true;
        var services = new ServiceCollection();
        LeavingSoonService.AddHttpClient(services);
        var clients = services.BuildServiceProvider().GetRequiredService<IHttpClientFactory>();
        var leaving = new LeavingSoonService(clients, Path.Combine(_f.Core.Root, "leaving-soon-" + Guid.NewGuid().ToString("N") + ".json"), _library.Object, _f.Core.Logger) { Timeout = Until.Hang };
        // No Leaving soon service in the tag cache: an action's queued publish would otherwise write into the fixture's folder
        // while it is deleted (these tests read the facts from the Leaving soon service itself).
        var cache = new TagCacheService(_library.Object, _f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), _f.Core.Logger, new MatroskaLanguageCache(_f.Core.Paths.Object, _f.Core.Logger));
        var actions = new ReclaimerrActions(clients, leaving, cache, _f.Core.Logger) { Timeout = Until.Hang, ListBudget = Until.Hang };
        return (actions, leaving, cache);
    }

    private UserTable _people = new();

    private JeMediaTagsController ControllerAs(User user, bool isAdmin, IUserManager users, TagCacheService cache, params object[] more)
    {
        var controller = (JeMediaTagsController)ApiAssetTests.Controller(typeof(JeMediaTagsController), _f.Core, [users, _people, _library.Object, cache, .. more]);
        controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(user.Id, admin: isAdmin);
        return controller;
    }

    private static JsonElement Answer(IActionResult answer)
    {
        using var doc = JsonDocument.Parse(JsonSerializer.Serialize(Assert.IsType<OkObjectResult>(answer).Value));
        return doc.RootElement.Clone();
    }

    private static string Error(IActionResult answer)
    {
        var value = answer switch { ObjectResult o => o.Value, _ => null };
        using var doc = JsonDocument.Parse(JsonSerializer.Serialize(value));
        return doc.RootElement.GetProperty("error").GetString()!;
    }

    private static string Jf(Guid item) => $"{{\"source_service\":\"jellyfin\",\"source_item_id\":\"{item:N}\",\"source_media_id\":null}}";

    private static string Page(params string[] items) => "{\"items\":[" + string.Join(",", items) + "],\"total_pages\":1}";

    private static string Entry(int candidate, Guid item, string scope, long? size, string type = "series")
        => $"{{\"source\":\"candidate\",\"candidate_id\":{candidate},\"scheduled_deletion_id\":null,\"media_type\":\"{type}\",\"scope\":\"{scope}\",\"media_server_items\":[{Jf(item)}],"
            + $"\"size_bytes\":{(size?.ToString() ?? "null")},\"delete_at\":\"{DateTimeOffset.UtcNow.AddDays(10):yyyy-MM-ddTHH:mm:ssZ}\",\"state\":\"eligible\"}}";

    private static string Request(int id, Guid? item = null, Guid? requester = null)
        => $"{{\"id\":{id},\"media_id\":3,\"media_type\":\"series\",\"media_title\":\"T{id}\",\"status\":\"pending\",\"requested_by_username\":\"sam_user\","
            + $"\"media_server_items\":[{(item is { } i ? Jf(i) : string.Empty)}],\"requested_by_media_identities\":[{(requester is { } r ? $"{{\"source_service\":\"jellyfin\",\"source_user_id\":\"{r:N}\"}}" : string.Empty)}]}}";

    private (User Admin, User Viewer, Mock<IUserManager> Users) People()
    {
        var admin = new User("admin", "default", "default") { Id = Guid.NewGuid() };
        var viewer = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(admin.Id)).Returns(admin);
        users.Setup(u => u.GetUserById(viewer.Id)).Returns(viewer);
        _people = new UserTable(admin, viewer);
        return (admin, viewer, users);
    }

    // Upstream da3d9ee9: what leaving frees is Reclaimerr's own figure from the feed (it alone knows which copy goes), else the
    // library's; one version of a title shows only Reclaimerr's figure. A title in a library the user cannot open is not listed.
    [Fact]
    public async Task The_list_gives_Reclaimerr_sizes_else_the_library_and_leaves_out_a_title_in_a_library_the_user_cannot_open()
    {
        var sized = new Series { Id = Guid.NewGuid(), Name = "Sized" };
        var plain = new Series { Id = Guid.NewGuid(), Name = "Plain" };
        var shut = new PrivateSeries { Id = Guid.NewGuid(), Name = "Shut" };
        _items.AddRange(new BaseItem[] { sized, plain, shut });
        var episodes = new List<BaseItem> { new Episode { Id = Guid.NewGuid(), SeriesId = plain.Id, Size = 1_000 }, new Episode { Id = Guid.NewGuid(), SeriesId = plain.Id, Size = 2_000 } };
        _library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.AncestorIds.Length > 0))).Returns(episodes);
        using var server = new Reclaimerr();
        server.Routes[Feed] = (200, Page(Entry(1, sized.Id, "series", 5_000), Entry(2, plain.Id, "series", null), Entry(3, shut.Id, "series", 7_000)));
        var (actions, leaving, cache) = Services(server);
        using (cache)
        {
            Assert.True(await leaving.RefreshAsync(_f.Plugin.Configuration, force: true, CancellationToken.None));
            var (_, viewer, users) = People();
            var items = Answer(await ControllerAs(viewer, false, users.Object, cache).GetLeavingSoonList(leaving, actions, CancellationToken.None)).GetProperty("items").EnumerateArray().ToArray();
            var sizes = items.ToDictionary(i => i.GetProperty("name").GetString()!, i => i.GetProperty("size").ValueKind == JsonValueKind.Null ? (long?)null : i.GetProperty("size").GetInt64());
            Assert.Equal(new Dictionary<string, long?> { ["Sized"] = 5_000, ["Plain"] = 3_000 }, sizes);
        }
    }

    // The list names an episode under its series. A viewer who guards the series gets an unwatched one named as Jellyfin's
    // own lists name it for them; one they watched, and every one for a viewer without a guard, keeps its title. A title
    // Jellyfin has not read in yet names no series, only the folder it lies in does.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task A_guarded_series_keeps_its_unwatched_episode_titles_out_of_the_list(bool readIn)
    {
        var show = new Series { Id = Guid.NewGuid(), Name = "Show" };
        Episode Numbered(int number, string name) => new OpenEpisode { Id = Guid.NewGuid(), Name = name, SeriesId = show.Id, SeriesName = show.Name, ParentIndexNumber = 1, IndexNumber = number };
        var watched = Numbered(1, "Pilot");
        var unwatched = Numbered(2, "The one where the hero dies");
        // A file directly in a TV library belongs to no series, and Jellyfin throws when asked for the empty id.
        var loose = new OpenEpisode { Id = Guid.NewGuid(), Name = "Loose file" };
        // A season is named the same way: its own name says what happens in it.
        var season = new Season { Id = Guid.NewGuid(), Name = "The Fall of the King", SeriesId = show.Id, SeriesName = show.Name, IndexNumber = 3 };
        (unwatched.ParentId, season.ParentId) = (season.Id, show.Id);
        if (!readIn) unwatched.SeriesId = season.SeriesId = Guid.Empty;
        _items.AddRange(new BaseItem[] { show, watched, unwatched, loose, season });
        _library.Setup(l => l.GetItemById(Guid.Empty)).Throws(new ArgumentException("Guid can't be empty"));
        _library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => q.ItemIds.ToList());
        _library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.ParentId == show.Id && q.IsPlayed == null))).Returns([watched, unwatched]);
        _library.Setup(l => l.GetItemIds(It.Is<InternalItemsQuery>(q => q.IsPlayed == true))).Returns((InternalItemsQuery q) => q.ItemIds.Where(id => id == watched.Id).ToList());
        using var server = new Reclaimerr();
        server.Routes[Feed] = (200, Page(Entry(1, watched.Id, "series", null), Entry(2, unwatched.Id, "series", null), Entry(3, loose.Id, "series", null), Entry(4, season.Id, "series", null)));
        var (actions, leaving, cache) = Services(server);
        using (cache)
        {
            Assert.True(await leaving.RefreshAsync(_f.Plugin.Configuration, force: true, CancellationToken.None));
            var (admin, viewer, users) = People();
            _f.Plugin.Configuration.SpoilerBlurEnabled = true;
            var state = new UserSpoilerBlur();
            state.Series[show.Id.ToString("N")] = new();
            _f.Core.Manager.SaveUserConfiguration(viewer.Id.ToString("N"), "spoilerblur.json", state);
            var identities = new RequestIdentityService(Mock.Of<ISessionManager>(), users.Object, new SpoilerIdentityService(users.Object, _f.Core.Logger, _f.Core.Paths.Object), _f.Core.Logger);
            var data = Mock.Of<IUserDataManager>();
            var redactor = new SpoilerSeerrRedactor(new SpoilerUserResolver(_f.Core.Manager, _library.Object, _f.Core.Logger, identities), _library.Object, users.Object, data,
                SeriesProgressFake.Service(_library.Object, users.Object, data, _f.Core.Logger));
            async Task<string?[]> Details(User caller, bool isAdmin) => Answer(await ControllerAs(caller, isAdmin, users.Object, cache, redactor).GetLeavingSoonList(leaving, actions, CancellationToken.None))
                .GetProperty("items").EnumerateArray().Select(i => i.GetProperty("name").GetString() + ": " + i.GetProperty("detail").GetString()).Order(StringComparer.Ordinal).ToArray();

            Assert.Equal(["Loose file: Loose file", "Show: Pilot", "Show: Season 1, Episode 2", "Show: Season 3"], await Details(viewer, false));
            Assert.Equal(["Loose file: Loose file", "Show: Pilot", "Show: The Fall of the King", "Show: The one where the hero dies"], await Details(admin, true));
        }
    }

    // Upstream 2c43ac44: a season listed beside its series is marked `within` (the page's total counts it once), and a season
    // with no size from the removal tool is sized from its own episodes' files, found through its show.
    [Fact]
    public async Task A_season_listed_beside_its_series_is_within_it_and_a_season_is_sized_from_its_own_episodes()
    {
        var show = new Series { Id = Guid.NewGuid(), Name = "Show" };
        var season = new Season { Id = Guid.NewGuid(), Name = "Season 1", SeriesId = show.Id };
        var alone = new Season { Id = Guid.NewGuid(), Name = "Season 9", SeriesId = Guid.NewGuid() };
        _items.AddRange(new BaseItem[] { show, season, alone });
        var episodes = new List<BaseItem>
        {
            new Episode { Id = Guid.NewGuid(), SeasonId = season.Id, SeriesId = show.Id, Size = 1_000 },
            new Episode { Id = Guid.NewGuid(), SeasonId = Guid.NewGuid(), SeriesId = show.Id, Size = 2_000 },
        };
        _library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.AncestorIds.Length > 0))).Returns(episodes);
        using var server = new Reclaimerr();
        // (This tree's Reclaimerr feed takes no season scope yet, so the seasons come as series entries: the route reads the item.)
        server.Routes[Feed] = (200, Page(Entry(1, show.Id, "series", null), Entry(2, season.Id, "series", null), Entry(3, alone.Id, "series", null)));
        var (actions, leaving, cache) = Services(server);
        using (cache)
        {
            Assert.True(await leaving.RefreshAsync(_f.Plugin.Configuration, force: true, CancellationToken.None));
            var (_, viewer, users) = People();
            var items = Answer(await ControllerAs(viewer, false, users.Object, cache).GetLeavingSoonList(leaving, actions, CancellationToken.None)).GetProperty("items").EnumerateArray()
                .ToDictionary(i => i.GetProperty("id").GetString()!, i => (Within: i.GetProperty("within").GetBoolean(), Size: i.GetProperty("size").ValueKind == JsonValueKind.Null ? (long?)null : i.GetProperty("size").GetInt64()));
            Assert.Equal((false, (long?)3_000), items[show.Id.ToString("N")]);
            Assert.Equal((true, (long?)1_000), items[season.Id.ToString("N")]);
            Assert.Equal((false, (long?)null), items[alone.Id.ToString("N")]);
        }
    }

    [Fact]
    public async Task The_list_reads_the_episodes_of_all_its_shows_together_and_their_other_copies_too()
    {
        var shows = Enumerable.Range(1, 3).Select(n => new Series { Id = Guid.NewGuid(), Name = $"Show {n}", ProviderIds = new() { ["Tvdb"] = n.ToString() } }).ToArray();
        var seasons = shows.SelectMany(show => Enumerable.Range(1, 4).Select(n => new Season { Id = Guid.NewGuid(), Name = $"Season {n}", SeriesId = show.Id, IndexNumber = n })).ToArray();
        var secondCopy = new Series { Id = Guid.NewGuid(), Name = "Show 1 in 4K", ProviderIds = new() { ["Tvdb"] = "1" } };
        _items.AddRange(shows);
        _items.AddRange(seasons);
        // Season n of each show holds one episode of n * 1,000 bytes.
        var episodes = seasons.Select(season => (BaseItem)new Episode { Id = Guid.NewGuid(), SeasonId = season.Id, SeriesId = season.SeriesId, Size = season.IndexNumber * 1_000 }).ToList();
        var asked = new List<InternalItemsQuery>();
        _library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) =>
        {
            asked.Add(query);
            if (query.AncestorIds.Length > 0) return episodes.Where(e => query.AncestorIds.Contains(((Episode)e).SeriesId)).ToList();
            // For a user Jellyfin folds the copies of a show in one library into one, unless it is asked not to.
            // Its database compares the provider's name letter by letter, whatever the dictionary of the question does.
            var found = shows.Append(secondCopy).Where(show => query.HasAnyProviderIds?.Any(ids => ids.Key == "Tvdb" && ids.Value.Contains(show.ProviderIds["Tvdb"])) == true);
            return query.User != null && query.GroupByPresentationUniqueKey ? found.DistinctBy(show => show.ProviderIds["Tvdb"]).ToArray() : found.ToArray();
        });
        using var server = new Reclaimerr();
        var listed = shows.Cast<BaseItem>().Concat(seasons).ToArray();
        server.Routes[Feed] = (200, Page(listed.Select((item, i) => Entry(i + 1, item.Id, "series", null)).ToArray()));
        var (actions, leaving, cache) = Services(server);
        using (cache)
        {
            Assert.True(await leaving.RefreshAsync(_f.Plugin.Configuration, force: true, CancellationToken.None));
            asked.Clear();
            var (_, viewer, users) = People();
            var items = Answer(await ControllerAs(viewer, false, users.Object, cache).GetLeavingSoonList(leaving, actions, CancellationToken.None)).GetProperty("items").EnumerateArray()
                .ToDictionary(i => i.GetProperty("id").GetString()!, i => (Copy: i.GetProperty("versionOnly").GetBoolean(), Size: i.GetProperty("size").GetInt64()));
            Assert.Equal(15, items.Count);
            foreach (var show in shows) Assert.Equal((show == shows[0], 10_000L), items[show.Id.ToString("N")]);
            foreach (var season in seasons) Assert.Equal((season.SeriesId == shows[0].Id, season.IndexNumber!.Value * 1_000L), items[season.Id.ToString("N")]);
            Assert.Single(asked, query => query.AncestorIds.Length > 0);
            Assert.Single(asked, query => query.HasAnyProviderIds?.Count > 0);
            // A second copy or an episode in a library this user does not have is not counted for them.
            Assert.All(asked, query => Assert.Same(viewer, query.User));
        }
    }

    // Upstream da3d9ee9: an administrator is told why the requests could not be read (Reclaimerr's own reason, or that it did not
    // answer in time), anyone else only that they could not; neither the reason, the grace period nor the list's source reaches
    // a user who is not an administrator, whose list does not ask Reclaimerr for the grace period at all.
    [Fact]
    public async Task Requests_that_cannot_be_read_are_reported_with_the_reason_and_source_to_administrators_only()
    {
        using var server = new Reclaimerr();
        server.Routes[Pending] = (403, "{\"detail\":\"API token requires the delete_requests:read scope\"}");
        server.Routes["GET /api/v1/delete-requests?per_page=200&page=1"] = (403, "{\"detail\":\"API token requires the delete_requests:read scope\"}");
        server.Routes[Grace] = (200, "{\"delete_request_grace_period_days\":14}");
        var (actions, leaving, cache) = Services(server);
        _f.Plugin.Configuration.ReclaimerrUserRequests = true;
        using (cache)
        {
            var (admin, viewer, users) = People();
            var asAdmin = ControllerAs(admin, true, users.Object, cache);
            var refused = Answer(await asAdmin.GetLeavingSoonList(leaving, actions, CancellationToken.None));
            Assert.True(refused.GetProperty("requestsUnavailable").GetBoolean());
            Assert.Equal("API token requires the delete_requests:read scope", refused.GetProperty("requestsError").GetString());
            Assert.Equal(14, refused.GetProperty("graceDays").GetInt32());
            Assert.Equal(ReclaimerrApi.SourceId(_f.Plugin.Configuration), refused.GetProperty("source").GetString());

            int GraceReads() => server.All.Count(h => h.Path == "/api/v1/delete-requests/approval-options");
            var graceReads = GraceReads();
            var asViewer = Answer(await ControllerAs(viewer, false, users.Object, cache).GetLeavingSoonList(leaving, actions, CancellationToken.None));
            Assert.True(asViewer.GetProperty("requestsUnavailable").GetBoolean(), "their own list is read with the same token");
            Assert.Equal(JsonValueKind.Null, asViewer.GetProperty("requestsError").ValueKind);
            Assert.Equal(JsonValueKind.Null, asViewer.GetProperty("graceDays").ValueKind);
            Assert.Equal(JsonValueKind.Null, asViewer.GetProperty("source").ValueKind);
            Assert.Equal(graceReads, GraceReads());

            // A Reclaimerr too slow for the page's budget: unknown, not none, and said so.
            server.Routes.Remove(Pending);
            server.Routes.Remove("GET /api/v1/delete-requests?per_page=200&page=1");
            server.Unanswered = s => s.Path.StartsWith("/api/v1/delete-requests?status=pending", StringComparison.Ordinal);
            actions.ListBudget = TimeSpan.FromMilliseconds(1);
            var late = Answer(await ControllerAs(admin, true, users.Object, cache).GetLeavingSoonList(leaving, actions, CancellationToken.None));
            Assert.True(late.GetProperty("requestsUnavailable").GetBoolean());
            Assert.Equal("Reclaimerr did not answer in time", late.GetProperty("requestsError").GetString());
            Assert.Empty(late.GetProperty("requests").EnumerateArray());
        }
    }

    [Fact]
    public async Task No_token_address_or_folder_is_among_what_a_browser_keeps_of_the_list()
    {
        var film = new OpenSeries { Id = Guid.NewGuid(), Name = "Leaving", Path = "/marked/Leaving" };
        _items.Add(film);
        using var server = new Reclaimerr();
        var (admin, viewer, users) = People();
        server.Routes[Feed] = (200, Page(Entry(1, film.Id, "series", null)));
        server.Routes[Pending] = (200, Page(Request(1, film.Id, viewer.Id).Replace("\"status\"", $"\"execution_error\":\"No answer from {server.Url}\",\"status\"")));
        server.Routes[Grace] = (200, "{\"delete_request_grace_period_days\":14}");
        var (actions, leaving, cache) = Services(server);
        using (cache)
        {
            Assert.True(await leaving.RefreshAsync(_f.Plugin.Configuration, force: true, CancellationToken.None));
            var list = Answer(await ControllerAs(admin, true, users.Object, cache).GetLeavingSoonList(leaving, actions, CancellationToken.None));
            Assert.Equal(1, list.GetProperty("requests").GetArrayLength());
            Assert.Contains(server.Url, list.GetRawText(), StringComparison.Ordinal);
            await KeptAnswers.HoldNoneOf(["rcl_secret", "marked", new Uri(server.Url).Authority], "Leaving", list);
        }
    }

    // A page that opens does not wait for Reclaimerr: what is leaving is in memory, and the requests come as they were last read,
    // cut to what the caller may see now. The grace period is never remembered: it says when an approval deletes.
    [Fact]
    public async Task A_page_that_opens_gets_the_titles_and_the_last_read_requests_without_asking_Reclaimerr()
    {
        var film = new Series { Id = Guid.NewGuid(), Name = "Leaving" };
        _items.Add(film);
        using var server = new Reclaimerr();
        var (admin, viewer, users) = People();
        server.Routes[Feed] = (200, Page(Entry(1, film.Id, "series", null)));
        server.Routes[Pending] = (200, Page(Request(1, film.Id, viewer.Id), Request(2, film.Id, admin.Id)));
        server.Routes["GET /api/v1/delete-requests?per_page=200&page=1"] = server.Routes[Pending];
        server.Routes[Grace] = (200, "{\"delete_request_grace_period_days\":14}");
        var (actions, leaving, cache) = Services(server);
        _f.Plugin.Configuration.ReclaimerrUserRequests = true;
        using (cache)
        {
            Assert.True(await leaving.RefreshAsync(_f.Plugin.Configuration, force: true, CancellationToken.None));
            async Task<JsonElement> List(User caller, bool opens)
            {
                var controller = ControllerAs(caller, caller == admin, users.Object, cache);
                if (opens) controller.HttpContext.Request.QueryString = new("?last=true");
                return Answer(await controller.GetLeavingSoonList(leaving, actions, CancellationToken.None));
            }

            static int[] Ids(JsonElement list, string which) => list.GetProperty(which).EnumerateArray().Select(r => r.GetProperty("id").GetInt32()).ToArray();
            static bool Older(JsonElement list) => list.GetProperty("older").GetBoolean();

            var asked = server.All.Count;
            var first = await List(admin, opens: true);
            Assert.Single(first.GetProperty("items").EnumerateArray());
            Assert.True(Older(first));
            Assert.False(first.GetProperty("requestsUnavailable").GetBoolean(), "not read yet is not a failure");
            Assert.Empty(Ids(first, "requests"));
            Assert.Equal(asked, server.All.Count);

            var current = await List(admin, opens: false);
            Assert.Equal([1, 2], Ids(current, "requests"));
            Assert.Equal((false, 14), (Older(current), current.GetProperty("graceDays").GetInt32()));

            asked = server.All.Count;
            var again = await List(admin, opens: true);
            Assert.Equal([1, 2], Ids(again, "requests"));
            Assert.True(Older(again), "the grace period is asked for anew");
            Assert.Equal(JsonValueKind.Null, again.GetProperty("graceDays").ValueKind);
            var own = await List(viewer, opens: true);
            Assert.Equal([1], Ids(own, "mine"));
            Assert.Empty(Ids(own, "requests"));
            Assert.False(Older(own), "read a moment ago");
            actions.Now = () => DateTimeOffset.UtcNow.AddHours(2);
            own = await List(viewer, opens: true);
            Assert.Equal([1], Ids(own, "mine"));
            Assert.True(Older(own));
            actions.Now = () => DateTimeOffset.UtcNow.AddDays(2);
            Assert.Empty(Ids(await List(viewer, opens: true), "mine"));
            Assert.Equal(asked, server.All.Count);
        }
    }

    // Upstream da3d9ee9: a request card names the item and the person by the ids Reclaimerr gives: the item only when the viewer may
    // open its library, the person only when the requester's Reclaimerr account is linked to a Jellyfin user.
    [Fact]
    public async Task A_request_card_links_an_item_the_viewer_can_open_and_names_the_linked_Jellyfin_requester()
    {
        var open = new Series { Id = Guid.NewGuid(), Name = "Open" };
        var shut = new PrivateSeries { Id = Guid.NewGuid(), Name = "Shut" };
        _items.AddRange(new BaseItem[] { open, shut });
        using var server = new Reclaimerr();
        var (admin, _, users) = People();
        var sam = new User("Sam", "default", "default") { Id = Guid.NewGuid() };
        users.Setup(u => u.GetUserById(sam.Id)).Returns(sam);
        server.Routes[Pending] = (200, Page(Request(1, open.Id, sam.Id), Request(2, shut.Id, Guid.NewGuid()), Request(3)));
        var (actions, leaving, cache) = Services(server);
        using (cache)
        {
            var rows = Answer(await ControllerAs(admin, true, users.Object, cache).GetLeavingSoonList(leaving, actions, CancellationToken.None)).GetProperty("requests").EnumerateArray().ToArray();
            Assert.Equal(new[] { 1, 2, 3 }, rows.Select(r => r.GetProperty("id").GetInt32()));
            Assert.Equal((open.Id.ToString("N"), "Sam", sam.Id.ToString("N")), (rows[0].GetProperty("itemId").GetString(), rows[0].GetProperty("jellyfinUser").GetString(), rows[0].GetProperty("jellyfinUserId").GetString()));
            Assert.Equal(JsonValueKind.Null, rows[1].GetProperty("itemId").ValueKind);
            Assert.Equal(JsonValueKind.Null, rows[1].GetProperty("jellyfinUser").ValueKind);
            Assert.Equal("sam_user", rows[2].GetProperty("requestedBy").GetString());
        }
    }

    // What became of a user's own request: the note an administrator wrote for them, and that the removal failed. Who reviewed it
    // and the failure's own words (addresses, folders, other programs) are for administrators, who see them on their own card.
    [Fact]
    public async Task A_requester_reads_the_note_and_the_failure_but_neither_the_reviewers_name_nor_the_technical_reason()
    {
        const string all = "GET /api/v1/delete-requests?per_page=200&page=1";
        using var server = new Reclaimerr();
        var (admin, viewer, users) = People();
        string Mine(int id, Guid requester, string status, string note, string more) => Request(id, null, requester).Replace("\"status\":\"pending\"", $"\"status\":\"{status}\",\"admin_notes\":\"{note}\"{more}");
        string Failed(int id, Guid requester) => Mine(id, requester, "approved", "After the holidays (Approved by jake in Jellyfin)", ",\"execution_error\":\"Radarr at http://10.0.0.5:7878 refused\"");
        server.Routes[all] = (200, Page(
            Failed(1, viewer.Id),
            Mine(2, viewer.Id, "denied", "Denied by jake in Jellyfin", string.Empty),
            Mine(3, viewer.Id, "denied", "We still watch this", string.Empty),
            Failed(4, admin.Id),
            // Called off after it had failed once: it leaves on no day.
            Mine(5, viewer.Id, "approved", "Fine", ",\"execution_error\":\"Radarr at http://10.0.0.5:7878 refused\",\"schedule_state\":\"canceled\"")));
        var (actions, leaving, cache) = Services(server);
        _f.Plugin.Configuration.ReclaimerrUserRequests = true;
        using (cache)
        {
            var mine = Answer(await ControllerAs(viewer, false, users.Object, cache).GetLeavingSoonList(leaving, actions, CancellationToken.None)).GetProperty("mine").EnumerateArray().ToArray();
            Assert.Equal(["After the holidays", null, "We still watch this", "Fine"], mine.Select(r => r.GetProperty("adminNotes").GetString()));
            Assert.Equal(["failed", null, null, "canceled"], mine.Select(r => r.GetProperty("scheduleState").GetString()));
            Assert.All(mine, r => Assert.Equal(JsonValueKind.Null, r.GetProperty("executionError").ValueKind));

            // Dev Mode tells everybody technical reasons. A name is none.
            _f.Plugin.Configuration.DevMode = true;
            mine = Answer(await ControllerAs(viewer, false, users.Object, cache).GetLeavingSoonList(leaving, actions, CancellationToken.None)).GetProperty("mine").EnumerateArray().ToArray();
            Assert.Equal(("After the holidays", "Radarr at http://10.0.0.5:7878 refused"), (mine[0].GetProperty("adminNotes").GetString(), mine[0].GetProperty("executionError").GetString()));
            _f.Plugin.Configuration.DevMode = false;

            var own = Assert.Single(Answer(await ControllerAs(admin, true, users.Object, cache).GetLeavingSoonList(leaving, actions, CancellationToken.None)).GetProperty("mine").EnumerateArray());
            Assert.Equal("After the holidays (Approved by jake in Jellyfin)", own.GetProperty("adminNotes").GetString());
            Assert.Equal("Radarr at http://10.0.0.5:7878 refused", own.GetProperty("executionError").GetString());
        }
    }

    // Upstream da3d9ee9: a review carries the list's source; one read from another Reclaimerr address is refused (409) and
    // nothing is sent, and the grace period shown goes along.
    [Fact]
    public async Task A_review_from_a_list_read_at_another_Reclaimerr_is_refused_and_one_from_this_one_is_sent()
    {
        using var server = new Reclaimerr();
        server.Routes[Grace] = (200, "{\"delete_request_grace_period_days\":3}");
        var (actions, _, cache) = Services(server);
        using (cache)
        {
            var (admin, _, users) = People();
            var asAdmin = ControllerAs(admin, true, users.Object, cache);
            var conflict = Assert.IsType<ConflictObjectResult>(await asAdmin.ApproveReclaimerrRequest(7, new ReclaimerrReviewRequest { Source = "0000000000000000" }, actions, CancellationToken.None));
            Assert.Equal("The Reclaimerr address changed since this list was read. Try again.", Error(conflict));
            Assert.Empty(server.Posts);

            var source = ReclaimerrApi.SourceId(_f.Plugin.Configuration);
            Assert.IsType<BadRequestObjectResult>(await asAdmin.ApproveReclaimerrRequest(7, new ReclaimerrReviewRequest { Source = source, When = "default", GraceDays = 14 }, actions, CancellationToken.None));
            Assert.Empty(server.Posts);
            Assert.IsType<OkObjectResult>(await asAdmin.ApproveReclaimerrRequest(7, new ReclaimerrReviewRequest { Source = source, When = "default", GraceDays = 3, Note = "ok" }, actions, CancellationToken.None));
            var post = Assert.Single(server.Posts);
            Assert.Equal("/api/v1/delete-requests/7/approve", post.Path);
            Assert.Equal("ok (Approved by admin in Jellyfin)", JsonDocument.Parse(post.Body).RootElement.GetProperty("admin_notes").GetString());
            Assert.Equal("Bearer rcl_secret", post.Bearer);
            Assert.IsType<OkObjectResult>(await asAdmin.DenyReclaimerrRequest(8, null, actions, CancellationToken.None));
        }
    }

    // The window offered a copy, and that copy is gone when it is sent: nothing leaves. It was sent as "every copy" before.
    [Theory]
    [InlineData("series")]
    [InlineData("movie")]
    public async Task A_copy_that_is_gone_when_the_window_is_sent_does_not_put_another_copy_up_for_deletion(string kind)
    {
        using var server = new Reclaimerr();
        var (actions, _, cache) = Services(server);
        using (cache)
        {
            var (admin, _, users) = People();
            BaseItem item = kind == "series"
                ? new OpenSeries { Id = Guid.NewGuid(), Name = "Show", Path = "/media/tv/Show (2022)" }
                : new OpenMovie { Id = Guid.NewGuid(), Name = "Film", Path = "/media/movies/Film (2022)/Film.mkv" };
            item.SetProviderId(MetadataProvider.Tmdb, "77");
            _items.Add(item);
            var controller = ControllerAs(admin, true, users.Object, cache);
            var body = new ReclaimerrItemRequest { ItemId = item.Id, Date = DateTimeOffset.UtcNow.AddDays(30) };
            if (kind == "series")
            {
                const string Asked = "GET /api/v1/series?tmdb_id=77&per_page=5";
                const string Hd = "{\"arr_config_id\":1,\"name\":\"Sonarr\",\"path\":\"/tv/Show (2022)\"}", Uhd = "{\"arr_config_id\":2,\"name\":\"Sonarr 4K\",\"path\":\"/tv4k/Show (2022)\"}";
                static string Show(params string[] copies) => "{\"items\":[{\"id\":42,\"media_type\":\"series\",\"title\":\"Show\",\"tmdb_id\":77,\"copies\":[" + string.Join(",", copies) + "]}],\"total_pages\":1}";
                server.Routes[Asked] = (200, Show(Hd, Uhd));
                // The window opens with both copies, and the administrator chooses the 4K one.
                var offered = Answer(await controller.GetReclaimerrItemCopies(item.Id, actions, CancellationToken.None)).GetProperty("copies").EnumerateArray().Select(copy => copy.GetProperty("id").GetInt32());
                Assert.Equal([1, 2], offered);
                body.CopyIds = [2];
                // It is removed elsewhere before they press.
                server.Routes[Asked] = (200, Show(Hd));
            }
            else
            {
                // Two versions when the page was opened; the 4K one, picked there, is gone from Jellyfin and from Reclaimerr.
                body.MediaSourceId = Guid.NewGuid().ToString("N");
                server.Routes["GET /api/v1/movies?tmdb_id=77&per_page=5"] = (200, $"{{\"items\":[{FilmOf(4, [item.Id])}]}}");
            }

            var answer = await controller.MarkForReclaimerrRemoval(body, actions, CancellationToken.None);
            Assert.Empty(server.Posts.Select(post => post.Path + " " + post.Body));
            Assert.IsType<BadRequestObjectResult>(answer);
        }
    }

    // Each Reclaimerr numbers its Sonarrs itself: a copy chosen at one is another one's at the next address.
    [Fact]
    public async Task A_copy_that_was_chosen_at_another_Reclaimerr_is_not_removed_at_this_one()
    {
        using var server = new Reclaimerr();
        using var next = new Reclaimerr();
        const string Copies = "{\"items\":[{\"id\":42,\"tmdb_id\":77,\"copies\":[{\"arr_config_id\":1,\"name\":\"Sonarr\",\"path\":\"/tv/Show\"},{\"arr_config_id\":2,\"name\":\"Sonarr 4K\",\"path\":\"/tv4k/Show\"}]}],\"total_pages\":1}";
        server.Routes["GET /api/v1/series?tmdb_id=77&per_page=5"] = next.Routes["GET /api/v1/series?tmdb_id=77&per_page=5"] = (200, Copies);
        var (actions, _, cache) = Services(server);
        using (cache)
        {
            var (admin, _, users) = People();
            var show = new OpenSeries { Id = Guid.NewGuid(), Name = "Show", Path = "/media/tv/Show" };
            show.SetProviderId(MetadataProvider.Tmdb, "77");
            _items.Add(show);
            var controller = ControllerAs(admin, true, users.Object, cache);
            var offered = Answer(await controller.GetReclaimerrItemCopies(show.Id, actions, CancellationToken.None));
            Assert.Equal([1, 2], offered.GetProperty("copies").EnumerateArray().Select(copy => copy.GetProperty("id").GetInt32()));
            // The body as the item menu sends it.
            var body = JsonSerializer.Deserialize<ReclaimerrItemRequest>($"{{\"itemId\":\"{show.Id:N}\",\"copyIds\":[2],\"source\":{(offered.TryGetProperty("source", out var source) ? source.GetRawText() : "null")}}}", Jellyfin.Extensions.Json.JsonDefaults.Options)!;

            _f.Plugin.Configuration.ReclaimerrUrl = next.Url;
            var refused = await controller.MarkForReclaimerrRemoval(body, actions, CancellationToken.None);
            Assert.Empty(next.Posts.Select(post => post.Body));
            Assert.Equal("The Reclaimerr address changed since this list was read. Try again.", Error(Assert.IsType<ConflictObjectResult>(refused)));

            _f.Plugin.Configuration.ReclaimerrUrl = server.Url;
            Assert.IsType<OkObjectResult>(await controller.MarkForReclaimerrRemoval(body, actions, CancellationToken.None));
            Assert.Single(server.Posts);
        }
    }

    // Capitals count in a path: behind one proxy, /Media and /media can be two Reclaimerrs, and request 7 is another title there.
    // They do not count in a server's name.
    [Theory]
    [InlineData("/Media", "/media", false)]
    [InlineData("/media", "/media/", true)]
    [InlineData("", "", true)]
    public async Task A_request_is_reviewed_only_at_the_address_it_was_read_from(string read, string now, bool same)
    {
        using var server = new Reclaimerr();
        foreach (var path in new[] { read, now.TrimEnd('/') }.Distinct())
        {
            server.Routes[$"GET {path}/openapi.json"] = (200, "{\"openapi\":\"3.1.0\",\"info\":{\"title\":\"reclaimerr API\",\"version\":\"0.6.15\"}}");
            server.Routes[$"GET {path}/api/v1/delete-requests?status=pending&per_page=200&page=1"] = (200, Page(Request(7)));
        }

        var (actions, leaving, cache) = Services(server);
        using (cache)
        {
            var (admin, _, users) = People();
            var root = server.Url.TrimEnd('/');
            _f.Plugin.Configuration.ReclaimerrUrl = root + read;
            var source = Answer(await ControllerAs(admin, true, users.Object, cache).GetLeavingSoonList(leaving, actions, CancellationToken.None)).GetProperty("source").GetString();
            Assert.False(string.IsNullOrEmpty(source));

            _f.Plugin.Configuration.ReclaimerrUrl = root.Replace("http:", "HTTP:", StringComparison.Ordinal) + now;
            var answer = await ControllerAs(admin, true, users.Object, cache).ApproveReclaimerrRequest(7, new ReclaimerrReviewRequest { Source = source, When = "now" }, actions, CancellationToken.None);
            Assert.Equal(same ? 1 : 0, server.Posts.Count);
            Assert.IsType(same ? typeof(OkObjectResult) : typeof(ConflictObjectResult), answer);
        }
    }

    // Reclaimerr took the approval and may have acted on it: "not reachable" would say that it never heard of it.
    [Theory]
    [InlineData("")]
    [InlineData("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 50\r\n\r\n{\"id\"")]
    public async Task An_approval_whose_answer_gets_lost_says_so_and_not_that_Reclaimerr_is_not_reachable(string answered)
    {
        using var server = new Reclaimerr();
        var (actions, _, cache) = Services(server);
        using (cache)
        using (var listener = new TcpListener(IPAddress.Loopback, 0))
        {
            listener.Start();
            _f.Plugin.Configuration.ReclaimerrUrl = $"http://127.0.0.1:{((IPEndPoint)listener.LocalEndpoint).Port}";
            var (admin, _, users) = People();
            Task<IActionResult> Approve() => ControllerAs(admin, true, users.Object, cache).ApproveReclaimerrRequest(7, null, actions, CancellationToken.None);

            // Takes one request, answers this much and ends the connection.
            async Task<string?> Take(string answer)
            {
                using var client = await listener.AcceptTcpClientAsync().WaitAsync(Until.Hang);
                using var reader = new StreamReader(client.GetStream(), leaveOpen: true);
                var request = await reader.ReadLineAsync().WaitAsync(Until.Hang);
                for (var line = request; !string.IsNullOrEmpty(line);) line = await reader.ReadLineAsync().WaitAsync(Until.Hang);
                await client.GetStream().WriteAsync(Encoding.ASCII.GetBytes(answer));
                return request;
            }

            var pressed = Approve();
            const string Version = "{\"info\":{\"title\":\"reclaimerr API\",\"version\":\"0.6.15\"}}";
            Assert.StartsWith("GET /openapi.json ", await Take($"HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: {Version.Length}\r\n\r\n{Version}"), StringComparison.Ordinal);
            Assert.StartsWith("POST /api/v1/delete-requests/7/approve ", await Take(answered), StringComparison.Ordinal);
            var lost = Assert.IsType<ObjectResult>(await pressed);
            Assert.Equal((502, "Reclaimerr: the connection was lost before the whole answer came"), (lost.StatusCode, Error(lost)));

            listener.Stop();
            Assert.Equal("Reclaimerr: not reachable", Error(await Approve()));
        }
    }

    // Upstream da3d9ee9: the import and the audit need Reclaimerr on with a URL and token (not the item-menu actions), and answer
    // 400 saying so until then; both are for administrators only.
    [Fact]
    public async Task Import_and_audit_are_for_administrators_and_ask_for_Reclaimerr_to_be_set_up_first()
    {
        using var server = new Reclaimerr();
        server.Routes["GET /api/v1"] = (200, "{\"granted_scopes\":[\"candidates:manage\",\"scheduled_deletions:manage\",\"delete_requests:manage\",\"media:read\",\"users:manage\"]}");
        server.Routes["GET /api/v1/users?limit=1000&offset=0"] = (200, "[]");
        server.Routes["GET /api/v1/users/import-from-media-server/providers"] = (200, "[]");
        var (actions, _, cache) = Services(server);
        var c = _f.Plugin.Configuration;
        using (cache)
        {
            var (admin, viewer, users) = People();
            var asAdmin = ControllerAs(admin, true, users.Object, cache);
            var asViewer = ControllerAs(viewer, false, users.Object, cache);
            var picked = new ReclaimerrImportUsersRequest { Permissions = new[] { "request" }, Pages = new[] { "requests" } };
            Assert.IsType<ForbidResult>(await asViewer.ImportReclaimerrUsers(picked, actions, CancellationToken.None));
            Assert.IsType<ForbidResult>(await asViewer.GetReclaimerrUserAudit(actions, CancellationToken.None));
            Assert.Empty(server.All);

            // The item-menu actions are not needed: with them off, both still run.
            c.LeavingSoonMaintainerrActions = false;
            var audit = Answer(await asAdmin.GetReclaimerrUserAudit(actions, CancellationToken.None));
            Assert.Equal(new[] { "admin", "viewer" }, audit.GetProperty("users").EnumerateArray().Select(u => u.GetProperty("jellyfinUsername").GetString()).Order());
            users.Verify(m => m.GetUsers(), Times.Never);
            Assert.Equal("Reclaimerr has no Jellyfin server with this server's users. Add this server in Reclaimerr (Settings, Media servers) first.",
                Error(Assert.IsType<BadRequestObjectResult>(await asAdmin.ImportReclaimerrUsers(picked, actions, CancellationToken.None))));

            // Not set up: refused before anything is sent.
            var seen = server.All.Count;
            const string first = "Turn on Use Reclaimerr and save its URL and API token first.";
            c.ReclaimerrToken = string.Empty;
            Assert.Equal(first, Error(Assert.IsType<BadRequestObjectResult>(await asAdmin.ImportReclaimerrUsers(picked, actions, CancellationToken.None))));
            Assert.Equal(first, Error(Assert.IsType<BadRequestObjectResult>(await asAdmin.GetReclaimerrUserAudit(actions, CancellationToken.None))));
            c.ReclaimerrToken = "rcl_secret";
            c.ReclaimerrEnabled = false;
            Assert.Equal(first, Error(Assert.IsType<BadRequestObjectResult>(await asAdmin.GetReclaimerrUserAudit(actions, CancellationToken.None))));
            Assert.Equal(seen, server.All.Count);
        }
    }

    // Who may do what through the routes: the item actions and the reviews are for administrators; with Let users request removals
    // off a user who is not one learns nothing about an item; Maintainerr's routes answer 404 while Reclaimerr is the tool.
    [Fact]
    public async Task Only_administrators_act_and_review_while_anyone_who_can_open_an_item_learns_only_whether_they_may_request()
    {
        var movie = new Movie { Id = Guid.NewGuid(), Name = "Film", Path = "/media/Film.mkv" };
        _items.Add(movie);
        using var server = new Reclaimerr();
        var (actions, leaving, cache) = Services(server);
        using (cache)
        {
            var (admin, viewer, users) = People();
            var asAdmin = ControllerAs(admin, true, users.Object, cache);
            var asViewer = ControllerAs(viewer, false, users.Object, cache);
            var state = Assert.IsType<OkObjectResult>(asAdmin.GetReclaimerrItemState(movie.Id, actions));
            Assert.Contains("\"provider\":\"reclaimerr\"", JsonSerializer.Serialize(state.Value));
            // Let users request removals is off: a viewer learns nothing about the item and cannot request.
            Assert.IsType<NotFoundResult>(asViewer.GetReclaimerrItemState(movie.Id, actions));
            Assert.IsType<NotFoundResult>(await asViewer.RequestReclaimerrRemoval(new ReclaimerrItemRequest { ItemId = movie.Id }, actions, CancellationToken.None));
            foreach (var action in new Func<Task<IActionResult>>[]
            {
                () => asViewer.MarkForReclaimerrRemoval(new ReclaimerrItemRequest { ItemId = movie.Id }, actions, CancellationToken.None),
                () => asViewer.KeepFromReclaimerrRemoval(new ReclaimerrItemRequest { ItemId = movie.Id }, actions, CancellationToken.None),
                () => asViewer.PostponeReclaimerrRemoval(new ReclaimerrItemRequest { ItemId = movie.Id, Days = 7 }, actions, CancellationToken.None),
                () => asViewer.ApproveReclaimerrRequest(5, null, actions, CancellationToken.None),
                () => asViewer.DenyReclaimerrRequest(5, null, actions, CancellationToken.None),
            })
            {
                Assert.IsType<ForbidResult>(await action());
            }

            Assert.Empty(server.Posts);
            _f.Plugin.Configuration.LeavingSoonPageEnabled = false;
            Assert.IsType<NotFoundResult>(await asAdmin.GetLeavingSoonList(leaving, actions, CancellationToken.None));
            var services = new ServiceCollection();
            LeavingSoonService.AddHttpClient(services);
            Assert.IsType<NotFoundResult>(asAdmin.GetMaintainerrItemState(movie.Id, new MaintainerrActions(services.BuildServiceProvider().GetRequiredService<IHttpClientFactory>(), _library.Object, leaving, cache, _f.Core.Logger)));
        }
    }

    // Why Reclaimerr failed is for administrators, everybody while Dev Mode is on, and the log; the person who asked for a removal
    // reads that it did not work, from a code the page has a sentence for.
    [Theory]
    [InlineData(500, "sqlite3.OperationalError: /srv/reclaimerr.db is locked", "sqlite3.OperationalError", "removal_request_failed")]
    [InlineData(401, "Not authenticated", "FORWARD_AUTH_ENABLED", "removal_request_failed")]
    [InlineData(400, "Movie 31 is protected by rule keep-a24", "keep-a24", "removal_request_refused")]
    public async Task Only_administrators_see_why_Reclaimerr_did_not_take_a_removal_request(int status, string detail, string technical, string code)
    {
        var movie = new OpenMovie { Id = Guid.NewGuid(), Name = "Film" };
        movie.SetProviderId(MetadataProvider.Tmdb, "550");
        _items.Add(movie);
        using var server = new Reclaimerr();
        var (admin, viewer, users) = People();
        string Linked(int id, string name, User user) => $"{{\"id\":{id},\"username\":\"{name}\",\"is_active\":true,\"media_identities\":[{{\"source_service\":\"jellyfin\",\"source_user_id\":\"{user.Id:N}\"}}]}}";
        server.Routes["GET /api/v1/users?limit=1000&offset=0"] = (200, $"[{Linked(3, "boss", admin)},{Linked(4, "sam_account", viewer)}]");
        server.Routes["GET /api/v1/movies?tmdb_id=550&per_page=5"] = (200, $"{{\"items\":[{{\"id\":31,\"versions\":[{{\"id\":5,\"service_item_id\":\"{movie.Id:N}\",\"service_media_id\":\"{movie.Id:N}\"}}]}}]}}");
        server.Routes["POST /api/delete-requests"] = (status, JsonSerializer.Serialize(new { detail }));
        var (actions, _, cache) = Services(server);
        using (cache)
        {
            _f.Plugin.Configuration.ReclaimerrUserRequests = true;
            async Task<JsonElement> Ask(User who, bool isAdmin)
            {
                var answer = Assert.IsAssignableFrom<ObjectResult>(await ControllerAs(who, isAdmin, users.Object, cache).RequestReclaimerrRemoval(new ReclaimerrItemRequest { ItemId = movie.Id }, actions, CancellationToken.None));
                Assert.Equal(status == 401 ? 400 : 502, answer.StatusCode);
                return JsonSerializer.SerializeToElement(answer.Value);
            }

            Assert.Contains(technical, (await Ask(admin, true)).GetProperty("error").GetString());

            var asked = await Ask(viewer, false);
            Assert.Equal(code, asked.GetProperty("code").GetString());
            foreach (var hidden in new[] { technical, detail, "sam_account", "HTTP", "FORWARD_AUTH" })
                Assert.DoesNotContain(hidden, asked.GetRawText(), StringComparison.Ordinal);
            var log = string.Concat(Directory.EnumerateFiles(_f.Core.Root, "*.log", SearchOption.AllDirectories).Select(ReadShared));
            Assert.Contains(technical, log, StringComparison.Ordinal);
            Assert.DoesNotContain("rcl_secret", log, StringComparison.Ordinal);

            _f.Plugin.Configuration.DevMode = true;
            Assert.Contains(technical, (await Ask(viewer, false)).GetProperty("error").GetString());

            // What is about the person's own account is theirs to read.
            _f.Plugin.Configuration.DevMode = false;
            server.Routes["GET /api/v1/users?limit=1000&offset=0"] = (200, $"[{Linked(3, "boss", admin)}]");
            var unlinked = Assert.IsType<BadRequestObjectResult>(await ControllerAs(viewer, false, users.Object, cache).RequestReclaimerrRemoval(new ReclaimerrItemRequest { ItemId = movie.Id }, actions, CancellationToken.None));
            Assert.Contains("no Reclaimerr account yet", Error(unlinked));
        }

        static string ReadShared(string path)
        {
            using var reader = new StreamReader(new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite));
            return reader.ReadToEnd();
        }
    }

    // Upstream 54a6f418: schedule, keep, reschedule, approve and deny also send the acting administrator's linked Reclaimerr name in
    // the user header, beside the token, so Reclaimerr credits the person; only with Let users request removals on, and never when
    // the administrator has no active linked account or the lookup fails (the call then stays the token's). Keep and postpone of a
    // cleanup candidate's timer stay the token's, as upstream.
    [Fact]
    public async Task Admin_actions_name_the_acting_administrators_linked_Reclaimerr_account_only_while_requests_are_on()
    {
        var movie = new Movie { Id = Guid.NewGuid(), Name = "Film" };
        movie.SetProviderId(MetadataProvider.Tmdb, "550");
        var kept = new Series { Id = Guid.NewGuid(), Name = "Kept" };
        var moved = new Series { Id = Guid.NewGuid(), Name = "Moved" };
        _items.AddRange(new BaseItem[] { movie, kept, moved });
        using var server = new Reclaimerr();
        var (admin, _, users) = People();
        var linked = $"[{{\"id\":3,\"username\":\"boss\",\"is_active\":true,\"media_identities\":[{{\"source_service\":\"jellyfin\",\"source_user_id\":\"{admin.Id:N}\"}}]}}]";
        const string Users = "GET /api/v1/users?limit=1000&offset=0";
        server.Routes[Users] = (200, linked);
        server.Routes["GET /api/v1/movies?tmdb_id=550&per_page=5"] = (200, $"{{\"items\":[{{\"id\":31,\"versions\":[{{\"id\":5,\"service_item_id\":\"{movie.Id:N}\",\"service_media_id\":\"{movie.Id:N}\"}}]}}]}}");
        server.Routes[Feed] = (200, Page(Entry(4, kept.Id, "series", null),
            $"{{\"source\":\"manual\",\"candidate_id\":null,\"scheduled_deletion_id\":9,\"media_type\":\"series\",\"scope\":\"series\",\"media_server_items\":[{Jf(moved.Id)}],\"size_bytes\":null,\"delete_at\":\"{DateTimeOffset.UtcNow.AddDays(10):yyyy-MM-ddTHH:mm:ssZ}\",\"state\":\"scheduled\"}}"));
        var (actions, leaving, cache) = Services(server);
        using (cache)
        {
            Assert.True(await leaving.RefreshAsync(_f.Plugin.Configuration, force: true, CancellationToken.None));
            var asAdmin = ControllerAs(admin, true, users.Object, cache);
            async Task<Dictionary<string, string?>> Run()
            {
                lock (server.Seen) server.Seen.Clear();
                Assert.IsType<OkObjectResult>(await asAdmin.MarkForReclaimerrRemoval(new ReclaimerrItemRequest { ItemId = movie.Id }, actions, CancellationToken.None));
                Assert.IsType<OkObjectResult>(await asAdmin.KeepFromReclaimerrRemoval(new ReclaimerrItemRequest { ItemId = kept.Id }, actions, CancellationToken.None));
                Assert.IsType<OkObjectResult>(await asAdmin.PostponeReclaimerrRemoval(new ReclaimerrItemRequest { ItemId = moved.Id, Days = 7 }, actions, CancellationToken.None));
                Assert.IsType<OkObjectResult>(await asAdmin.ApproveReclaimerrRequest(7, null, actions, CancellationToken.None));
                Assert.IsType<OkObjectResult>(await asAdmin.DenyReclaimerrRequest(8, null, actions, CancellationToken.None));
                var posts = server.Posts;
                Assert.All(posts, p => Assert.Equal("Bearer rcl_secret", p.Bearer));
                return posts.ToDictionary(p => p.Path, p => p.User);
            }

            // Requests on and the administrator linked: every one of these names them.
            _f.Plugin.Configuration.ReclaimerrUserRequests = true;
            Assert.Equal(new Dictionary<string, string?>
            {
                ["/api/v1/scheduled-deletions"] = "boss",
                ["/api/v1/candidates/4/protect"] = "boss",
                ["/api/v1/scheduled-deletions/9/reschedule"] = "boss",
                ["/api/v1/delete-requests/7/approve"] = "boss",
                ["/api/v1/delete-requests/8/deny"] = "boss",
            }, await Run());

            // Requests off: no header, and Reclaimerr's accounts are not read for it.
            _f.Plugin.Configuration.ReclaimerrUserRequests = false;
            Assert.All(await Run(), p => Assert.Null(p.Value));
            Assert.DoesNotContain(server.All, h => h.Path.StartsWith("/api/v1/users", StringComparison.Ordinal));

            // Not linked, or the lookup fails: the call is still sent, as the token's.
            _f.Plugin.Configuration.ReclaimerrUserRequests = true;
            server.Routes[Users] = (200, "[]");
            Assert.All(await Run(), p => Assert.Null(p.Value));
            server.Routes[Users] = (500, "{\"detail\":\"boom\"}");
            var failed = await Run();
            Assert.Equal(5, failed.Count);
            Assert.All(failed, p => Assert.Null(p.Value));
        }
    }
}
