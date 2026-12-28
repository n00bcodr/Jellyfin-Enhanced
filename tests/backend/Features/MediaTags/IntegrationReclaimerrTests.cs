using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using Microsoft.Extensions.DependencyInjection;
using Moq;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// Upstream da3d9ee9's suite (tests/backend/Integrations/IntegrationReclaimerrTests.cs), re-homed in this feature's folder.
/// The Reclaimerr integration against a fake Reclaimerr 0.6.15: the version check, the leaving-soon feed matched by Jellyfin ids,
/// the item actions and request reviews through the token, a user's own request through the trusted-proxy sign-in, and the user import.
/// </summary>
[Collection("Plugin singleton")]
public sealed class IntegrationReclaimerrTests : IDisposable
{
    private readonly ApiPluginFixture _f = new();
    private readonly Mock<ILibraryManager> _library = new();
    private readonly ILibraryManager? _previousLibrary = BaseItem.LibraryManager;
    private readonly List<BaseItem> _items = new();
    private static readonly DateTimeOffset Fixed = new(2026, 11, 20, 12, 0, 0, TimeSpan.Zero);

    public IntegrationReclaimerrTests()
    {
        BaseItem.LibraryManager = _library.Object;
        _library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => _items.SingleOrDefault(i => i.Id == id));
        _library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>())).Returns((Guid id) => _items.SingleOrDefault(i => i.Id == id));
        _library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => _items
            .Where(i => q.IncludeItemTypes.Contains(i.GetBaseItemKind()) && q.HasAnyProviderIds?.Any(ids => ids.Value.Contains(i.GetProviderId(ids.Key))) != false
                && (q.AncestorIds.Length == 0 || (i is Episode e && q.AncestorIds.Contains(e.SeriesId)))).ToList());
    }

    public void Dispose()
    {
        BaseItem.LibraryManager = _previousLibrary!;
        _f.Dispose();
    }

    /// <summary>A request the fake Reclaimerr saw.</summary>
    private sealed record Hit(string Method, string Path, string Body, string? Bearer, string? User);

    /// <summary>A fake Reclaimerr: <see cref="Routes"/> answers by "METHOD path" (query included), else <c>{}</c>.</summary>
    private sealed class Reclaimerr : IDisposable
    {
        private readonly HttpListener _listener;
        public string Url { get; }
        public string Version { get; set; } = "0.6.15";
        public List<Hit> Seen { get; } = new();
        public Dictionary<string, Func<Hit, (int Status, string Body)>> Routes { get; } = new(StringComparer.Ordinal);

        public Reclaimerr()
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
                        var hit = new Hit(context.Request.HttpMethod, context.Request.Url!.PathAndQuery, await reader.ReadToEndAsync(), context.Request.Headers["Authorization"], context.Request.Headers["Remote-User"]);
                        lock (Seen) Seen.Add(hit);
                        var (status, body) = hit.Path == "/openapi.json" ? (200, "{\"openapi\":\"3.1.0\",\"info\":{\"title\":\"reclaimerr API\",\"version\":\"" + Version + "\"}}")
                            : Routes.TryGetValue(hit.Method + " " + hit.Path, out var route) ? route(hit) : (200, "{}");
                        var bytes = Encoding.UTF8.GetBytes(body);
                        context.Response.StatusCode = status;
                        context.Response.ContentType = "application/json";
                        context.Response.ContentLength64 = bytes.Length;
                        await context.Response.OutputStream.WriteAsync(bytes);
                    }
                    catch { /* client gone */ }
                    finally { try { context.Response.Close(); } catch { } }
                }
            });
        }

        public void Answer(string route, string body, int status = 200) => Routes[route] = _ => (status, body);

        public List<Hit> Calls(string method) { lock (Seen) return Seen.Where(s => s.Method == method).ToList(); }

        public void Dispose() => _listener.Close();
    }

    private (ReclaimerrActions Actions, LeavingSoonService Leaving) Setup(Reclaimerr server, bool requests = true, UnansweredRequests? slow = null)
    {
        var config = _f.Plugin.Configuration;
        config.ReclaimerrEnabled = true;
        config.LeavingSoonMaintainerrEnabled = false;
        config.LeavingSoonMaintainerrActions = true;
        config.ReclaimerrUrl = server.Url;
        config.ReclaimerrToken = "rcl_token";
        config.ReclaimerrUserRequests = requests;
        config.ReclaimerrUserHeader = "Remote-User";
        var services = new ServiceCollection();
        LeavingSoonService.AddHttpClient(services);
        var clients = slow?.Clients ?? services.BuildServiceProvider().GetRequiredService<IHttpClientFactory>();
        var leaving = new LeavingSoonService(clients, Path.Combine(_f.Core.Root, "leaving-soon-" + Guid.NewGuid().ToString("N") + ".json"), _library.Object, _f.Core.Logger) { Timeout = Until.Hang, Now = () => Fixed };
        // No Leaving soon service in the tag cache: an action's queued publish would otherwise write into the fixture's folder
        // while it is deleted (these tests read the facts from the Leaving soon service itself).
        var cache = new TagCacheService(_library.Object, _f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), _f.Core.Logger, new MatroskaLanguageCache(_f.Core.Paths.Object, _f.Core.Logger));
        return (new ReclaimerrActions(clients, leaving, cache, _f.Core.Logger) { Timeout = Until.Hang, Now = () => Fixed }, leaving);
    }

    private PluginConfiguration Config => _f.Plugin.Configuration;

    private T Add<T>(T item, string? tmdb = null) where T : BaseItem
    {
        if (item.Id == Guid.Empty) item.Id = Guid.NewGuid();
        if (tmdb != null) item.SetProviderId(MetadataProvider.Tmdb, tmdb);
        _items.Add(item);
        return item;
    }

    /// <summary>Make <paramref name="alternate"/> a hidden alternate version of <paramref name="primary"/>.</summary>
    private static void AlternateOf(Video alternate, BaseItem primary)
    {
        var property = typeof(Video).GetProperty(nameof(Video.PrimaryVersionId))!;
        property.SetValue(alternate, property.PropertyType == typeof(string) ? primary.Id.ToString("N") : primary.Id);
    }

    private static string Jf(Guid item, Guid? media = null, int config = 1)
        => $"{{\"source_service\":\"jellyfin\",\"source_service_config_id\":{config},\"source_service_name\":\"Jellyfin\",\"source_item_id\":\"{item:N}\",\"source_media_id\":{(media is { } m ? $"\"{m:N}\"" : "null")}}}";

    private static string Page(params string[] items) => "{\"items\":[" + string.Join(",", items) + "],\"total\":" + items.Length + ",\"page\":1,\"per_page\":200,\"total_pages\":1}";

    private static string Entry(string source, string scope, string state, string deleteAt, string servers, int? candidate = null, int? schedule = null, long? size = null, string type = "movie")
        => $"{{\"source\":\"{source}\",\"candidate_id\":{(candidate?.ToString() ?? "null")},\"scheduled_deletion_id\":{(schedule?.ToString() ?? "null")},\"media_type\":\"{type}\",\"scope\":\"{scope}\",\"media_id\":1,"
            + $"\"media_server_items\":[{servers}],\"title\":\"T\",\"size_bytes\":{(size?.ToString() ?? "null")},\"delete_operation\":\"delete\",\"delete_at\":\"{deleteAt}\",\"state\":\"{state}\"}}";

    [Theory]
    [InlineData("0.6.15", 0, 6, 15)]
    [InlineData("0.6.15-dev.1", 0, 6, 15)]
    [InlineData("v0.6.15-dev.1", 0, 6, 15)]
    [InlineData("0.6.15-dev1", 0, 6, 15)]
    [InlineData("0.6.15dev1", 0, 6, 15)]
    [InlineData("0.6.15.dev1", 0, 6, 15)]
    [InlineData("0.6.16-dev", 0, 6, 16)]
    [InlineData(" V0.6.15 ", 0, 6, 15)]
    [InlineData("0.6.15-rc.1", 0, 6, 15)]
    [InlineData("0.6.15-dev.1+build.7", 0, 6, 15)]
    [InlineData("1.2-dev", 1, 2, 0)]
    [InlineData("v0.7.0+abc", 0, 7, 0)]
    [InlineData("1.2", 1, 2, 0)]
    public void A_version_is_read_with_its_pre_release_counting_as_that_release(string text, int major, int minor, int patch)
        => Assert.Equal(new Version(major, minor, patch), ReclaimerrApi.ParseVersion(text));

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("latest")]
    [InlineData("0.6.x")]
    [InlineData("1")]
    [InlineData("dev-0.6.15")]
    [InlineData("0.6.15 unrelated text")]
    [InlineData("0.6.15.3")]
    [InlineData("0.6.15-")]
    public void Text_that_is_not_a_version_is_not_one(string? text) => Assert.Null(ReclaimerrApi.ParseVersion(text));

    [Fact]
    public async Task An_older_Reclaimerr_is_named_as_too_old_and_nothing_else_is_asked_of_it()
    {
        using var server = new Reclaimerr { Version = "0.6.1" };
        var (actions, leaving) = Setup(server);
        await leaving.RefreshAsync(Config, true, CancellationToken.None);
        Assert.Equal("This Reclaimerr is older than 0.6.15 (it reports 0.6.1); Jellyfin Enhanced needs 0.6.15 or newer", leaving.Status(Config).LastError);
        var ex = await Assert.ThrowsAsync<ReclaimerrApi.VersionException>(() => actions.ReviewRequestAsync(7, false, null, "admin", Config, CancellationToken.None));
        Assert.Contains("0.6.15", ex.Message);
        Assert.All(server.Seen, s => Assert.Equal("/openapi.json", s.Path));
    }

    [Theory]
    [InlineData("0.6.15-dev.1")]
    [InlineData("v0.6.15-dev.1")]
    [InlineData("0.6.15-dev1")]
    [InlineData("0.6.16-dev")]
    [InlineData("0.7.0")]
    public async Task Development_builds_of_0_6_15_and_anything_newer_are_accepted(string version)
    {
        using var server = new Reclaimerr { Version = version };
        server.Answer("GET /api/v1/leaving-soon?per_page=200&page=1", Page());
        var (_, leaving) = Setup(server);
        await leaving.RefreshAsync(Config, true, CancellationToken.None);
        Assert.Null(leaving.Status(Config).LastError);
        Assert.Contains(server.Seen, s => s.Path.StartsWith("/api/v1/leaving-soon") && s.Bearer == "Bearer rcl_token");
    }

    [Theory]
    [InlineData("0.6.14-dev.3", "This Reclaimerr is older than 0.6.15 (it reports 0.6.14-dev.3); Jellyfin Enhanced needs 0.6.15 or newer")]
    [InlineData("0.6.14", "This Reclaimerr is older than 0.6.15 (it reports 0.6.14); Jellyfin Enhanced needs 0.6.15 or newer")]
    [InlineData("unknown", "Reclaimerr did not say which version it is; Jellyfin Enhanced needs 0.6.15 or newer")]
    public async Task A_development_build_of_an_older_release_is_too_old_and_named_as_Reclaimerr_reports_it(string version, string error)
    {
        using var server = new Reclaimerr { Version = version };
        var (_, leaving) = Setup(server);
        await leaving.RefreshAsync(Config, true, CancellationToken.None);
        Assert.Equal(error, leaving.Status(Config).LastError);
        Assert.All(server.Seen, s => Assert.Equal("/openapi.json", s.Path));
    }

    [Fact]
    public async Task The_leaving_soon_feed_marks_the_Jellyfin_items_it_names_by_id_with_its_day_owner_scope_and_size()
    {
        var film = Add(new Movie { Name = "Whole" });
        var merged = Add(new Movie { Name = "Merged" });
        // Jellyfin makes an alternate version with its primary's type, so a Movie.
        var uhd = Add(new Movie { Name = "Merged 4K" });
        AlternateOf(uhd, merged);
        var show = Add(new Series { Name = "Show" });
        var season = Add(new Season { Name = "Season 1" });
        var scheduled = Add(new Movie { Name = "Scheduled" });
        var approved = Add(new Movie { Name = "Approved later" });
        var blocked = Add(new Movie { Name = "Blocked" });
        var elsewhere = Guid.NewGuid(); // an item of another Jellyfin server Reclaimerr knows

        using var server = new Reclaimerr();
        server.Answer("GET /api/v1/leaving-soon?per_page=200&page=1", Page(
            Entry("candidate", "movie", "eligible", "2026-12-01T00:00:00Z", Jf(film.Id, film.Id), candidate: 4, size: 5_000_000_000),
            Entry("candidate", "version", "scheduled", "2026-12-02T00:00:00Z", Jf(merged.Id, uhd.Id), candidate: 5, size: 3_221_225_472),
            Entry("candidate", "series", "postponed", "2026-12-03T00:00:00Z", Jf(show.Id), candidate: 6, size: 9, type: "series"),
            Entry("candidate", "season", "eligible", "2026-12-04T00:00:00Z", Jf(season.Id), candidate: 7, type: "series"),
            Entry("manual", "movie", "scheduled", "2026-12-05T00:00:00Z", Jf(scheduled.Id, scheduled.Id), schedule: 11),
            Entry("delete_request", "movie", "scheduled", "2026-12-06T00:00:00Z", Jf(approved.Id, approved.Id), schedule: 12),
            Entry("manual", "movie", "blocked", "2026-11-01T00:00:00Z", Jf(blocked.Id, blocked.Id), schedule: 13),
            Entry("candidate", "movie", "eligible", "2026-12-07T00:00:00Z", Jf(elsewhere, elsewhere, config: 2), candidate: 8),
            Entry("candidate", "movie", "eligible", "2026-12-08T00:00:00Z", "{\"source_service\":\"plex\",\"source_service_config_id\":3,\"source_service_name\":\"Plex\",\"source_item_id\":\"123\",\"source_media_id\":\"9\"}", candidate: 9)));
        var (_, leaving) = Setup(server);
        await leaving.RefreshAsync(Config, true, CancellationToken.None);

        Assert.Null(leaving.Status(Config).LastError);
        long Day(int d) => new DateTimeOffset(2026, 12, d, 0, 0, 0, TimeSpan.Zero).ToUnixTimeMilliseconds();
        Assert.Equal((Day(1), 4), (leaving.Get(film.Id, Config)!.DeleteAt, leaving.CollectionOf(film.Id, Config)));
        // One version of a merged movie: the version's own item and the movie the library shows.
        Assert.Equal((Day(2), 5), (leaving.Get(uhd.Id, Config)!.DeleteAt, leaving.CollectionOf(uhd.Id, Config)));
        Assert.Equal((Day(2), 5), (leaving.Get(merged.Id, Config)!.DeleteAt, leaving.CollectionOf(merged.Id, Config)));
        Assert.Equal((Day(3), 6), (leaving.Get(show.Id, Config)!.DeleteAt, leaving.CollectionOf(show.Id, Config)));
        // A schedule (manual or an approved request's) is listed by its id negated; a blocked one waits for an administrator.
        Assert.Equal((Day(5), -11), (leaving.Get(scheduled.Id, Config)!.DeleteAt, leaving.CollectionOf(scheduled.Id, Config)));
        Assert.Equal((Day(6), -12), (leaving.Get(approved.Id, Config)!.DeleteAt, leaving.CollectionOf(approved.Id, Config)));
        Assert.Null(leaving.Get(blocked.Id, Config));
        // A season marks its own item (not its series), and ids of another server or of Plex mark nothing here.
        Assert.Equal((Day(4), 7), (leaving.Get(season.Id, Config)!.DeleteAt, leaving.CollectionOf(season.Id, Config)));
        Assert.Null(leaving.Get(elsewhere, Config));
        // The lists show the merged movie once, by its card; the alternate keeps its fact for its own badge.
        var listed = leaving.MaintainerrItems(Config).Select(m => m.ItemId).ToList();
        Assert.Equal(6, listed.Count);
        Assert.Contains(merged.Id, listed);
        Assert.DoesNotContain(uhd.Id, listed);
        var sizes = leaving.Listed(Config, _ => true).ToDictionary(t => t.ItemId, t => t.Size);
        Assert.Equal((6, 5_000_000_000L, 3_221_225_472L, null), (sizes.Count, sizes[film.Id], sizes[merged.Id], sizes[scheduled.Id]));
    }

    [Fact]
    public async Task A_Reclaimerr_found_too_old_later_drops_its_facts_instead_of_keeping_stale_badges()
    {
        var film = Add(new Movie { Name = "Whole" });
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1/leaving-soon?per_page=200&page=1", Page(Entry("candidate", "movie", "eligible", "2026-12-01T00:00:00Z", Jf(film.Id), candidate: 4)));
        var (_, leaving) = Setup(server);
        await leaving.RefreshAsync(Config, true, CancellationToken.None);
        Assert.NotNull(leaving.Get(film.Id, Config));
        server.Version = "0.6.1";
        ReclaimerrApi.ForgetVersions();
        await leaving.RefreshAsync(Config, true, CancellationToken.None);
        Assert.Null(leaving.Get(film.Id, Config));
        Assert.Contains("older than 0.6.15", leaving.Status(Config).LastError);
    }

    [Fact]
    public async Task A_copy_merged_into_a_movie_after_the_last_read_stays_listed_until_the_next_read()
    {
        // Reclaimerr read the copy as a movie of its own; the library merged it under another movie afterwards.
        var movie = Add(new Movie { Name = "Movie card" });
        var copy = Add(new Movie { Name = "Its copy" });
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1/leaving-soon?per_page=200&page=1", Page(Entry("candidate", "movie", "eligible", "2026-12-01T00:00:00Z", Jf(copy.Id, copy.Id), candidate: 4)));
        var (_, leaving) = Setup(server);
        await leaving.RefreshAsync(Config, true, CancellationToken.None);
        AlternateOf(copy, movie);
        Assert.Equal(new[] { copy.Id }, leaving.MaintainerrItems(Config).Select(m => m.ItemId));
        // The next read marks the movie card, and the copy leaves the list.
        await leaving.RefreshAsync(Config, true, CancellationToken.None);
        Assert.Equal(new[] { movie.Id }, leaving.MaintainerrItems(Config).Select(m => m.ItemId));
    }

    [Fact]
    public void The_feed_skips_what_is_not_leaving_and_counts_entries_naming_no_Jellyfin_item()
    {
        var a = Guid.NewGuid();
        var json = "[" + string.Join(",",
            Entry("candidate", "movie", "disabled", "2026-12-01T00:00:00Z", Jf(a), candidate: 1),
            Entry("candidate", "episode", "eligible", "2026-12-01T00:00:00Z", Jf(a), candidate: 2, type: "series"),
            Entry("manual", "movie", "failed", "2026-12-01T00:00:00Z", Jf(a), schedule: 3),
            Entry("manual", "movie", "running", "2026-12-01T00:00:00Z", Jf(a), schedule: 4),
            Entry("candidate", "movie", "eligible", "2026-12-01T00:00:00Z", string.Empty, candidate: 5)) + "]";
        using var doc = JsonDocument.Parse(json);
        var members = LeavingSoonService.ParseReclaimerrLeaving(doc.RootElement.EnumerateArray().ToList(), Fixed, out var unmatched, out var outOfRange);
        var only = Assert.Single(members);
        Assert.Equal((a, -4), (only.ItemId!.Value, only.CollectionId!.Value));
        Assert.Equal((1, 0), (unmatched, outOfRange));

        // A day too far away to be real is skipped on its own: the other entries are still read.
        var b = Guid.NewGuid();
        using var far = JsonDocument.Parse("[" + Entry("manual", "movie", "scheduled", "2046-12-01T00:00:00Z", Jf(a), schedule: 1) + "," + Entry("candidate", "movie", "eligible", "2026-12-01T00:00:00Z", Jf(b), candidate: 2) + "]");
        var kept = LeavingSoonService.ParseReclaimerrLeaving(far.RootElement.EnumerateArray().ToList(), Fixed, out _, out outOfRange);
        Assert.Equal((b, 1), (Assert.Single(kept).ItemId!.Value, outOfRange));
    }

    [Fact]
    public void A_season_scheduled_or_a_candidate_marks_its_own_item_and_an_episode_is_still_skipped()
    {
        var season = Guid.NewGuid();
        var episode = Guid.NewGuid();
        using var doc = JsonDocument.Parse("[" + string.Join(",",
            Entry("candidate", "season", "eligible", "2026-12-01T00:00:00Z", Jf(season), candidate: 7, type: "series"),
            Entry("candidate", "episode", "eligible", "2026-12-01T00:00:00Z", Jf(episode), candidate: 8, type: "series")) + "]");
        var members = LeavingSoonService.ParseReclaimerrLeaving(doc.RootElement.EnumerateArray().ToList(), Fixed, out _, out _);
        var only = Assert.Single(members);
        Assert.Equal((season, 7, "season"), (only.ItemId!.Value, only.CollectionId!.Value, only.Type));
    }

    [Fact]
    public void A_series_kept_in_two_copies_is_only_ever_limited_to_a_copy_that_can_be_shown()
    {
        var hd = new SeriesCopy(1, "Sonarr", "/tv/FROM (2022)");
        var uhd = new SeriesCopy(2, "Sonarr 4K", "/tv4k/FROM (2022)");
        var copies = new[] { hd, uhd };
        var folder = new Series { Id = Guid.NewGuid(), Name = "FROM", Path = "/media/tv4k/FROM (2022)" };

        // The item's folder ends with the same library and series folder as exactly one copy.
        Assert.Equal(2, ReclaimerrActions.GuessCopy(folder, copies));
        Assert.Equal(new[] { 2 }, ReclaimerrActions.ChosenCopies(folder, copies, null, false));
        // The caller's choice wins; every copy is no limit; a copy Reclaimerr does not hold is refused.
        Assert.Equal(new[] { 1 }, ReclaimerrActions.ChosenCopies(folder, copies, new[] { 1 }, false));
        Assert.Null(ReclaimerrActions.ChosenCopies(folder, copies, null, true));
        Assert.Null(ReclaimerrActions.ChosenCopies(folder, copies, new[] { 1, 2 }, false));
        Assert.Throws<MaintainerrActions.ActionException>(() => ReclaimerrActions.ChosenCopies(folder, copies, new[] { 9 }, false));

        // A folder that matches neither copy, or both equally, is never guessed: it must be chosen.
        var other = new Series { Id = Guid.NewGuid(), Name = "FROM", Path = "/data/shows/FROM (2022)" };
        Assert.Null(ReclaimerrActions.GuessCopy(other, copies));
        Assert.Throws<MaintainerrActions.ActionException>(() => ReclaimerrActions.ChosenCopies(other, copies, null, false));
        var tied = new Series { Id = Guid.NewGuid(), Name = "FROM", Path = "/x/tv/FROM (2022)" };
        Assert.Null(ReclaimerrActions.GuessCopy(tied, new[] { hd, new SeriesCopy(3, "Sonarr 2", "/other/tv/FROM (2022)") }));

        // A copy that was chosen is sent as that copy, also when it is the only one left.
        Assert.Equal(new[] { 1 }, ReclaimerrActions.ChosenCopies(folder, new[] { hd }, new[] { 1 }, false));
        // One copy, or a Reclaimerr that lists none, is whole as before.
        Assert.Null(ReclaimerrActions.ChosenCopies(other, new[] { hd }, null, false));
        Assert.Null(ReclaimerrActions.ChosenCopies(other, Array.Empty<SeriesCopy>(), null, false));
    }

    private static string Shows(params string[] copies)
        => "{\"items\":[{\"id\":42,\"media_type\":\"series\",\"title\":\"T\",\"tmdb_id\":77,\"copies\":[" + string.Join(",", copies) + "]}],\"total\":1,\"page\":1,\"per_page\":5,\"total_pages\":1}";

    /// <summary>
    /// A show in an HD and a 4K library, each an entry of its own, whose files have the same names; the Sonarr of each of them, set up in JE
    /// too; and a Reclaimerr that has the HD Sonarr as 1 and the 4K one as 2. Its token API tells of a copy the Sonarr's folder and the
    /// Sonarr's number of the show, not the files.
    /// </summary>
    private sealed class TwoShows : IDisposable
    {
        private readonly IntegrationReclaimerrTests _test;
        private readonly string[] _folders;
        private readonly bool _oneNumber;
        public Series Hd { get; }
        public Series Uhd { get; }
        public Reclaimerr Server { get; } = new() { Version = "0.6.25" };
        public Reclaimerr[] Sonarrs { get; } = [new(), new()];
        public ReclaimerrActions Actions { get; }

        /// <param name="test">The test.</param>
        /// <param name="folders">What the Sonarrs call the folders: same as Jellyfin, other, crossed (each as Jellyfin calls the other one's), alike or alike and numbered (one name for both).</param>
        /// <param name="sonarrs">Which Sonarrs JE knows: both, hd, none or down.</param>
        /// <param name="hd">Where Jellyfin has the HD copy.</param>
        /// <param name="uhd">Where it has the 4K one.</param>
        public TwoShows(IntegrationReclaimerrTests test, string folders, string sonarrs, string hd = "/media/tv/Show (2022)", string uhd = "/media/tv4k/Show (2022)")
        {
            _test = test;
            (Hd, Uhd) = (Show(hd, 1000), Show(uhd, 5000));
            // One of them has the TVDB number only: they are one show all the same.
            Uhd.SetProviderId(MetadataProvider.Tmdb, "77");
            _folders = folders switch { "same" => [hd, uhd], "crossed" => [uhd, hd], "other" => ["/data/a/Show (2022)", "/data/b/Show (2022)"], _ => ["/tv/Show (2022)", "/tv/Show (2022)"] };
            _oneNumber = folders == "alike, one number";
            for (var i = 0; i < 2; i++)
            {
                Sonarrs[i].Answer("GET /api/v3/series?tvdbId=770", $"[{{\"id\":{Number(i)},\"path\":\"{_folders[i]}\"}}]", sonarrs == "down" ? 500 : 200);
                Sonarrs[i].Answer($"GET /api/v3/episodefile?seriesId={Number(i)}", $"[{{\"path\":\"{_folders[i]}/Show - 1.mkv\",\"size\":{(i == 0 ? 1000 : 5000)}}},{{\"path\":\"{_folders[i]}/Show - 2.mkv\",\"size\":{(i == 0 ? 1001 : 5001)}}}]");
            }

            (Actions, _) = test.Setup(Server);
            test.Config.SonarrInstances = JsonSerializer.Serialize(Sonarrs.Take(sonarrs switch { "none" => 0, "hd" => 1, _ => 2 }).Select((s, i) => new { Name = "JE " + i, s.Url, ApiKey = "k" }));
            Server.Answer("GET /api/v1/leaving-soon?per_page=200&page=1", Page());
            Server.Answer("GET /api/v1", Scopes("media:read", "delete_requests:read", "delete_requests:create"));
            Server.Answer("GET /api/v1/delete-requests?status=pending&per_page=200&page=1", Page());
            Server.Answer("POST /api/v1/delete-requests", "{\"id\":9,\"status\":\"pending\"}", 201);
        }

        private int Number(int sonarr) => _oneNumber ? 11 : 11 + sonarr;

        private Series Show(string folder, long size)
        {
            var show = _test.Add(new Series { Name = "Show", Path = folder });
            show.SetProviderId(MetadataProvider.Tvdb, "770");
            if (size == 1000) show.SetProviderId(MetadataProvider.Tmdb, "77");
            for (var i = 0; i < 2; i++) _test.Add(new Episode { Name = "Show - " + (i + 1), SeriesId = show.Id, Path = $"{folder}/Show - {i + 1}.mkv", Size = size + i });
            return show;
        }

        /// <summary>The second HD episode lies in another folder, and Jellyfin has an entry for that one too.</summary>
        public Series Split()
        {
            var part = _test.Add(new Series { Name = "Show", Path = "/media/disk2/tv/Show (2022)" });
            part.ProviderIds = new(Hd.ProviderIds);
            _test._items.OfType<Episode>().Last(episode => episode.SeriesId == Hd.Id).SeriesId = part.Id;
            return part;
        }

        public string Copy(int id) => $"{{\"arr_config_id\":{id},\"name\":\"{(id == 1 ? "Sonarr" : "Sonarr 4K")}\",\"path\":\"{_folders[id - 1]}\",\"arr_series_id\":{Number(id - 1)}}}";

        /// <summary>Reclaimerr lists these copies: hd, uhd, both, none, or "unnamed" (both, the 4K one without its number).</summary>
        public void Lists(string listed) => Server.Answer("GET /api/v1/series?tmdb_id=77&per_page=5", Shows(listed switch
        {
            "hd" => [Copy(1)], "uhd" => [Copy(2)], "both" => [Copy(1), Copy(2)], "unnamed" => [Copy(1), Copy(2).Replace("\"arr_config_id\":2", "\"arr_config_id\":null", StringComparison.Ordinal)], _ => [],
        }));

        /// <summary>Schedules a show without a copy chosen: the copies it is limited to, "all", or why not. A refusal sends nothing, and no Sonarr is asked the same thing twice.</summary>
        public async Task<string> Mark(Series show)
        {
            int posted = Server.Calls("POST").Count, asked = Sonarrs.Sum(s => s.Seen.Count);
            try { await Actions.MarkAsync(show, _test.Config, null, null, "admin", CancellationToken.None); }
            catch (MaintainerrActions.ActionException refused)
            {
                Assert.Equal(posted, Server.Calls("POST").Count);
                return refused.Message;
            }
            finally
            {
                Asked = Sonarrs.Sum(s => s.Seen.Count) - asked;
                Assert.InRange(Asked, 0, 4);
            }

            return JsonDocument.Parse(Server.Calls("POST").Skip(posted).Single().Body).RootElement.TryGetProperty("arr_config_ids", out var ids) ? ids.GetRawText() : "all";
        }

        /// <summary>How often the last press asked a Sonarr: for the show, and for its files.</summary>
        public int Asked { get; private set; }

        public void Dispose()
        {
            Server.Dispose();
            foreach (var sonarr in Sonarrs) sonarr.Dispose();
        }
    }

    private const string Unsure = "Could not tell which copy of this series Reclaimerr holds, so nothing was scheduled. You can schedule it in Reclaimerr.",
        Choose = "This is kept in Sonarr and Sonarr 4K, and this item could not be matched to one of them. Choose which copy to remove, or all of them.";

    /// <summary>
    /// Which copy leaves when nobody chose one: the one whose files the Sonarr has, whatever its folder is called; without the files only
    /// when each entry in Jellyfin has its very own folder in Reclaimerr's list. Anything else is refused, or asked.
    /// </summary>
    [Theory]
    // The Sonarrs that JE knows have the files of both.
    [InlineData("hd", "same", "both", "[1]", Unsure)]
    [InlineData("hd", "other", "both", "[1]", Unsure)]
    [InlineData("hd", "crossed", "both", "[1]", Unsure)]
    [InlineData("uhd", "crossed", "both", Unsure, "[2]")]
    [InlineData("uhd", "alike", "both", Unsure, "[2]")]
    [InlineData("both", "same", "both", "[1]", "[2]")]
    [InlineData("both", "other", "both", "[1]", "[2]")]
    [InlineData("both", "crossed", "both", "[1]", "[2]")]
    [InlineData("both", "alike", "both", "[1]", "[2]")]
    // Nothing says which of the two Sonarrs is the one Reclaimerr has.
    [InlineData("uhd", "alike, one number", "both", Unsure, Unsure)]
    // They do not say, or JE does not know them (all).
    [InlineData("both", "same", "none", "[1]", "[2]")]
    [InlineData("both", "same", "down", "[1]", "[2]")]
    [InlineData("both", "other", "none", Choose, Choose)]
    [InlineData("both", "other", "down", Choose, Choose)]
    [InlineData("both", "alike", "hd", Choose, Choose)]
    [InlineData("hd", "same", "none", Unsure, Unsure)]
    [InlineData("hd", "other", "down", Unsure, Unsure)]
    [InlineData("uhd", "alike", "hd", Unsure, Unsure)]
    // It lists no copies.
    [InlineData("none", "same", "both", Unsure, Unsure)]
    public async Task A_show_that_Jellyfin_has_twice_leaves_only_as_the_copy_that_is_surely_this_one(string listed, string folders, string sonarrs, string hd, string uhd)
    {
        using var two = new TwoShows(this, folders, sonarrs);
        two.Lists(listed);
        Assert.Equal((hd, uhd), (await two.Mark(two.Hd), await two.Mark(two.Uhd)));

        // The window offers what a mark would send, also for a season.
        var season = Add(new Season { Name = "Season 1", SeriesId = two.Uhd.Id });
        foreach (var (item, sent) in new BaseItem[] { two.Hd, two.Uhd, season }.Zip([hd, uhd, uhd]))
            Assert.Equal(listed == "both" && sent.StartsWith('[') ? sent : "[]", $"[{(await two.Actions.CopiesAsync(item, Config, CancellationToken.None)).Guess}]");

        // Somebody without the right to choose asks for it: only where one copy is listed, and it is this one.
        foreach (var (show, sent) in new[] { (two.Hd, hd), (two.Uhd, uhd) })
        {
            var posted = two.Server.Calls("POST").Count;
            var request = await Record.ExceptionAsync(() => two.Actions.RequestRemovalAsync(show, Guid.NewGuid(), "Sam", null, Config, CancellationToken.None));
            var allowed = listed != "both" && sent.StartsWith('[');
            Assert.Equal(allowed ? null : "This show cannot be requested for removal from here. Ask an administrator to remove it.", request?.Message);
            Assert.Equal(allowed ? 1 : 0, two.Server.Calls("POST").Count - posted);
        }
    }

    /// <summary>
    /// The second season lies in another folder of the same library: Jellyfin shows one show, and it is scheduled as one from either entry,
    /// without asking a Sonarr. Which of two Sonarrs is meant no entry of it can say: that is asked. In two libraries they stay two, and
    /// beside a copy in another library the parts count together.
    /// </summary>
    [Fact]
    public async Task A_show_that_Jellyfin_shows_as_one_is_one_copy_however_many_folders_it_lies_in()
    {
        using var two = new TwoShows(this, "other", "both");
        var part = two.Split();
        using var merging = new SeriesMerging(_library, Guid.NewGuid().ToString("N"), two.Hd, part);
        _items.Remove(two.Uhd);
        foreach (var (listed, sent) in new[] { ("hd", "all"), ("none", "all"), ("both", Choose) })
        {
            two.Lists(listed);
            foreach (var entry in new[] { two.Hd, part })
            {
                Assert.Equal((listed, sent), (listed, await two.Mark(entry)));
                Assert.Equal(0, two.Asked);
                Assert.Null(two.Actions.State(entry, Config).Copy);
                Assert.Null((await two.Actions.CopiesAsync(entry, Config, CancellationToken.None)).Guess);
            }

            if (listed != "hd") continue;
            var posted = two.Server.Calls("POST").Count;
            await two.Actions.RequestRemovalAsync(part, Guid.NewGuid(), "Sam", null, Config, CancellationToken.None);
            Assert.Equal(posted + 1, two.Server.Calls("POST").Count);
        }

        two.Lists("hd");
        foreach (var apart in new Action[] { () => merging.Library(part, Guid.NewGuid()), () => merging.Merges = false })
        {
            merging.Reset();
            apart();
            merging.Scan();
            Assert.Equal(Unsure, await two.Mark(two.Hd));
        }

        merging.Reset();
        _items.Add(two.Uhd);
        merging.Add(two.Uhd, Guid.NewGuid());
        merging.Scan();
        two.Lists("both");
        Assert.Equal(("[1]", "[1]", "[2]"), (await two.Mark(two.Hd), await two.Mark(part), await two.Mark(two.Uhd)));
        two.Lists("hd");
        Assert.Equal(("[1]", "[1]", Unsure), (await two.Mark(two.Hd), await two.Mark(part), await two.Mark(two.Uhd)));
    }

    /// <summary>
    /// Reclaimerr names one of Jellyfin's entries of a show for a plan, which can be the other one. Undo takes back the plan that the
    /// mark made, by its number, and only where it was made.
    /// </summary>
    [Fact]
    public async Task Undo_takes_back_the_plan_that_was_made_also_when_the_list_names_the_other_entry_of_the_show()
    {
        using var two = new TwoShows(this, "same", "both");
        two.Lists("both");
        two.Server.Answer("POST /api/v1/scheduled-deletions", "{\"id\":31,\"state\":\"pending\"}", 201);
        Assert.Equal("[2]", await two.Mark(two.Uhd));
        two.Server.Answer("GET /api/v1/leaving-soon?per_page=200&page=1", Page(Entry("manual_schedule", "series", "scheduled", "2027-01-01T00:00:00Z", Jf(two.Hd.Id), schedule: 31, type: "series")));

        // Another Reclaimerr has another plan of that number.
        using var elsewhere = new Reclaimerr { Version = "0.6.25" };
        elsewhere.Answer("GET /api/v1/leaving-soon?per_page=200&page=1", Page());
        Config.ReclaimerrUrl = elsewhere.Url;
        await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => two.Actions.UnmarkAsync(two.Uhd, Config, "admin", CancellationToken.None));
        Assert.Empty(elsewhere.Calls("POST"));

        Config.ReclaimerrUrl = two.Server.Url;
        await two.Actions.UnmarkAsync(two.Uhd, Config, "admin", CancellationToken.None);
        Assert.Equal("/api/v1/scheduled-deletions/31/cancel", two.Server.Calls("POST").Last().Path);
        // Once: it is not there any more.
        two.Server.Answer("GET /api/v1/leaving-soon?per_page=200&page=1", Page());
        Assert.Equal("This item is not marked for removal.", (await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => two.Actions.UnmarkAsync(two.Uhd, Config, "admin", CancellationToken.None))).Message);
    }

    /// <summary>The last two names of a folder are the same in both libraries, and Reclaimerr has only the HD Sonarr.</summary>
    [Fact]
    public async Task A_folder_that_ends_like_the_listed_one_does_not_make_a_show_that_copy()
    {
        using var two = new TwoShows(this, "alike", "none", "/media/hd/tv/Show (2022)", "/media/4k/tv/Show (2022)");
        two.Lists("hd");
        Assert.Equal(Unsure, await two.Mark(two.Uhd));
        Assert.Equal(Unsure, await two.Mark(two.Hd));
        // A copy that somebody chose is sent as that one, and nothing is asked for it.
        two.Lists("both");
        await two.Actions.MarkAsync(two.Uhd, Config, null, null, "admin", CancellationToken.None, copyIds: [2]);
        Assert.Equal("[2]", JsonDocument.Parse(two.Server.Calls("POST").Single().Body).RootElement.GetProperty("arr_config_ids").GetRawText());
    }

    /// <summary>A show that Jellyfin has once is scheduled as ever, and no Sonarr is asked for it.</summary>
    [Fact]
    public async Task A_show_that_Jellyfin_has_once_is_scheduled_as_before()
    {
        using var two = new TwoShows(this, "other", "both", "/media/tv/Show (2022)");
        _items.Remove(two.Uhd);
        foreach (var (listed, sent) in new[] { ("hd", "all"), ("uhd", "all"), ("none", "all"), ("both", Choose) })
        {
            two.Lists(listed);
            Assert.Equal((listed, sent), (listed, await two.Mark(two.Hd)));
            Assert.Equal(0, two.Asked);
        }

        // Two copies in Sonarr under folders that end like Jellyfin's; and one of them without its number.
        using var same = new TwoShows(this, "same", "both");
        _items.Remove(same.Uhd);
        _items.Remove(two.Hd);
        foreach (var listed in new[] { "both", "unnamed" })
        {
            same.Lists(listed);
            Assert.Equal((listed, "[1]"), (listed, await same.Mark(same.Hd)));
            Assert.Equal(0, same.Asked);
        }
    }

    /// <summary>
    /// Reclaimerr tells the path and the size of each file of a film. With its ids from another server than this Jellyfin, a film in an HD and
    /// a 4K library leaves as the file that is this one's, whatever the folders are called.
    /// </summary>
    [Theory]
    [InlineData("same", true, true)]
    [InlineData("other", true, true)]
    [InlineData("crossed", true, true)]
    // Without a size only the exact path is as good.
    [InlineData("same", false, true)]
    [InlineData("other", false, false)]
    // Or a name that the other copy's file does not have.
    [InlineData("other, own names", false, true)]
    public async Task A_film_that_Jellyfin_has_twice_leaves_only_as_its_own_file(string folders, bool sizes, bool told)
    {
        const string HdFolder = "/media/movies/Film", UhdFolder = "/media/movies4k/Film";
        string Named(long size) => folders.EndsWith("own names", StringComparison.Ordinal) ? $"Film.{size}.mkv" : "Film.mkv";
        var hd = Add(new Movie { Name = "Film", Path = $"{HdFolder}/{Named(1000)}", Size = 1000 }, tmdb: "550");
        var uhd = Add(new Movie { Name = "Film", Path = $"{UhdFolder}/{Named(5000)}", Size = 5000 }, tmdb: "550");
        var at = folders switch { "same" => (HdFolder, UhdFolder), "crossed" => (UhdFolder, HdFolder), _ => ("/data/a", "/data/b") };
        string File(int id, string folder, long size) => $"{{\"id\":{id},\"path\":\"{folder}/{Named(size)}\",\"service_item_id\":\"9\",\"service_media_id\":\"{id}\",\"size_bytes\":{(sizes ? size.ToString() : "null")}}}";
        string One = File(70, at.Item1, 1000), Two = File(71, at.Item2, 5000);
        using var server = new Reclaimerr { Version = "0.6.25" };
        server.Answer("GET /api/v1", Scopes("media:read", "delete_requests:read", "delete_requests:create"));
        server.Answer("GET /api/v1/delete-requests?status=pending&per_page=200&page=1", Page());
        server.Answer("POST /api/v1/delete-requests", "{\"id\":9,\"status\":\"pending\"}", 201);
        server.Answer("GET /api/v1/leaving-soon?per_page=200&page=1", Page());
        var (actions, _) = Setup(server);
        async Task<string> Mark(Movie film, params string[] files)
        {
            server.Answer("GET /api/v1/movies?tmdb_id=550&per_page=5", "{\"items\":[{\"id\":42,\"tmdb_id\":550,\"versions\":[" + string.Join(",", files) + "]}]}");
            var posted = server.Calls("POST").Count;
            try { await actions.MarkAsync(film, Config, null, null, "admin", CancellationToken.None); }
            catch (MaintainerrActions.ActionException refused) { Assert.Equal(posted, server.Calls("POST").Count); return refused.Message; }
            return JsonDocument.Parse(server.Calls("POST").Skip(posted).Single().Body).RootElement.GetProperty("movie_version_id").GetRawText();
        }

        const string NotTold = "Could not tell which version of this movie Reclaimerr holds, so nothing was scheduled. You can schedule it in Reclaimerr.";
        Assert.Equal((told ? "70" : NotTold, told ? "71" : NotTold), (await Mark(hd, One, Two), await Mark(uhd, One, Two)));
        // It has one of the two libraries.
        Assert.Equal((told ? "70" : NotTold, NotTold), (await Mark(hd, One), await Mark(uhd, One)));

        // Somebody who asks for its removal asks for the file of the entry they see, which may be the only one they know of.
        async Task<string> Ask(Movie film)
        {
            var posted = server.Calls("POST").Count;
            try { await actions.RequestRemovalAsync(film, Guid.NewGuid(), "Sam", null, Config, CancellationToken.None); }
            catch (MaintainerrActions.ActionException refused) { Assert.Equal(posted, server.Calls("POST").Count); return refused.Message; }
            return JsonDocument.Parse(server.Calls("POST").Skip(posted).Single().Body).RootElement.TryGetProperty("movie_version_id", out var file) ? file.GetRawText() : "whole";
        }

        const string AskThem = "This movie cannot be requested for removal from here. Ask an administrator to remove it.";
        Assert.Equal((told ? "70" : AskThem, AskThem), (await Ask(hd), await Ask(uhd)));

        // Once in Jellyfin: the whole film, as ever.
        _items.Remove(uhd);
        Assert.Equal(("null", "whole"), (await Mark(hd, One), await Ask(hd)));
    }

    /// <summary>A film in versions leaves as one file: the window and the messages can name it, and a refusal says whether it is there no more.</summary>
    [Fact]
    public async Task The_state_of_a_film_in_versions_says_which_of_them_it_is_about()
    {
        var film = Add(new FilmInVersions { Name = "Film", Path = "/m/Film.mkv" }, tmdb: "550");
        var other = Guid.NewGuid();
        AlternateOf(Add(new Movie { Id = other, Name = "Film", Path = "/m/Film 4K.mkv" }), film);
        film.Sources = [new() { Id = film.Id.ToString("N"), Name = "1080p", Path = "/m/Film.mkv", Size = 1000 }, new() { Id = other.ToString("N"), Name = "2160p", Path = "/m/Film 4K.mkv", Size = 5000 }];
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1/leaving-soon?per_page=200&page=1", Page());
        server.Answer("GET /api/v1/movies?tmdb_id=550&per_page=5", Movies(42, (70, film.Id)));
        var (actions, leaving) = Setup(server);
        string? Version(BaseItem item) => JsonSerializer.SerializeToElement(actions.State(item, Config)).TryGetProperty("Version", out var version) ? version.GetString() : null;
        // Without one picked, a mark takes the film's own file.
        Assert.Equal("1080p", Version(film));
        server.Answer("GET /api/v1/leaving-soon?per_page=200&page=1", Page(Entry("manual", "version", "scheduled", "2026-12-01T00:00:00Z", Jf(film.Id, other), schedule: 3).Replace("\"scope\"", "\"movie_version_id\":71,\"scope\"", StringComparison.Ordinal)));
        await leaving.RefreshAsync(Config, true, CancellationToken.None);
        Assert.Equal("2160p", Version(film));

        server.Answer("GET /api/v1/leaving-soon?per_page=200&page=1", Page());
        await leaving.RefreshAsync(Config, true, CancellationToken.None);
        async Task<string> Refused(Guid version) => (await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.MarkAsync(film, Config, null, version.ToString("N"), "admin", CancellationToken.None))).Message;
        Assert.Equal("Could not tell which version of this movie Reclaimerr holds, so nothing was scheduled. You can schedule it in Reclaimerr.", await Refused(other));
        Assert.Equal("This version is not there any more, so nothing was scheduled. Open the movie again and choose another one.", await Refused(Guid.NewGuid()));
        // One file: there is nothing to tell apart.
        film.Sources.RemoveAt(1);
        Assert.Null(Version(film));
    }

    private sealed class FilmInVersions : Movie
    {
        public List<MediaBrowser.Model.Dto.MediaSourceInfo> Sources { get; set; } = [];

        public override List<MediaBrowser.Model.Dto.MediaSourceInfo> GetMediaSources(bool enablePathSubstitution) => Sources;

        /// <summary>Jellyfin reads the kind from the name of the class.</summary>
        public override string GetClientTypeName() => nameof(Movie);
    }

    [Fact]
    public async Task A_film_that_Jellyfin_has_twice_is_never_scheduled_through_the_other_ones_file()
    {
        var hd = Add(new Movie { Name = "Film", Path = "/media/movies/Film/Film.mkv" }, tmdb: "550");
        var uhd = Add(new Movie { Name = "Film", Path = "/media/movies4k/Film/Film.mkv" }, tmdb: "550");
        using var server = new Reclaimerr();
        // Reclaimerr has synced only the HD library.
        server.Answer("GET /api/v1/movies?tmdb_id=550&per_page=5", Movies(42, (70, hd.Id)));
        server.Answer("GET /api/v1/leaving-soon?per_page=200&page=1", Page());
        var (actions, _) = Setup(server);
        await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.MarkAsync(uhd, Config, null, null, "admin", CancellationToken.None));
        Assert.Empty(server.Calls("POST"));
        await actions.MarkAsync(hd, Config, null, null, "admin", CancellationToken.None);
        Assert.Equal(70, JsonDocument.Parse(Assert.Single(server.Calls("POST")).Body).RootElement.GetProperty("movie_version_id").GetInt32());
    }

    private static string Movies(int id, params (int Version, Guid Media)[] versions)
        => "{\"items\":[{\"id\":" + id + ",\"media_type\":\"movie\",\"title\":\"T\",\"tmdb_id\":550,\"versions\":["
            + string.Join(",", versions.Select(v => $"{{\"id\":{v.Version},\"path\":\"/m/{v.Version}.mkv\",\"service_item_id\":\"{v.Media:N}\",\"service_media_id\":\"{v.Media:N}\",\"size_bytes\":1,\"resolution\":\"1080p\"}}")) + "]}],\"total\":1,\"page\":1,\"per_page\":5,\"total_pages\":1}";

    [Fact]
    public async Task Marking_schedules_through_the_token_and_picks_a_movie_version_by_its_media_source_id()
    {
        var movie = Add(new Movie { Name = "Two copies" }, tmdb: "550");
        var otherCopy = Guid.NewGuid();
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1/movies?tmdb_id=550&per_page=5", Movies(42, (70, movie.Id), (71, otherCopy)));
        server.Answer("GET /api/v1/leaving-soon?per_page=200&page=1", Page());
        var (actions, _) = Setup(server);

        await actions.MarkAsync(movie, Config, Fixed.AddDays(7), otherCopy.ToString("N"), "admin", CancellationToken.None);
        var post = Assert.Single(server.Calls("POST"));
        Assert.Equal("/api/v1/scheduled-deletions", post.Path);
        Assert.Equal("Bearer rcl_token", post.Bearer);
        var body = JsonDocument.Parse(post.Body).RootElement;
        Assert.Equal(("movie", 42, 71, "2026-11-27T12:00:00Z"), (body.GetProperty("media_type").GetString(), body.GetProperty("media_id").GetInt32(), body.GetProperty("movie_version_id").GetInt32(), body.GetProperty("scheduled_at").GetString()));

        // No version picked: this item's own copy. A picked version Reclaimerr does not hold schedules nothing (not another copy).
        await actions.MarkAsync(movie, Config, null, null, "admin", CancellationToken.None);
        Assert.Equal(70, JsonDocument.Parse(server.Calls("POST")[1].Body).RootElement.GetProperty("movie_version_id").GetInt32());
        await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.MarkAsync(movie, Config, null, Guid.NewGuid().ToString("N"), "admin", CancellationToken.None));
        Assert.Equal(2, server.Calls("POST").Count);
    }

    [Fact]
    public async Task A_copy_Reclaimerr_has_not_synced_is_never_scheduled_through_the_copy_it_has()
    {
        // Jellyfin holds 1080p and 4K; Reclaimerr has synced only the 1080p.
        var movie = Add(new Movie { Name = "Two here, one there", LocalAlternateVersions = new[] { "/m/4k.mkv" } }, tmdb: "550");
        var uhd = Guid.NewGuid();
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1/movies?tmdb_id=550&per_page=5", Movies(42, (70, movie.Id)));
        server.Answer("GET /api/v1/leaving-soon?per_page=200&page=1", Page());
        var (actions, _) = Setup(server);
        await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.MarkAsync(movie, Config, null, uhd.ToString("N"), "admin", CancellationToken.None));
        Assert.Empty(server.Calls("POST"));
        // Picking the copy Reclaimerr does hold schedules only that file, not the whole movie (the 4K stays, so must its Radarr entry).
        await actions.MarkAsync(movie, Config, null, movie.Id.ToString("N"), "admin", CancellationToken.None);
        Assert.Equal(70, JsonDocument.Parse(Assert.Single(server.Calls("POST")).Body).RootElement.GetProperty("movie_version_id").GetInt32());
    }

    [Fact]
    public async Task With_Reclaimerr_on_another_main_server_a_copy_is_found_by_its_path_or_scheduled_whole_when_each_side_has_one()
    {
        var movie = Add(new Movie { Name = "Linked", Path = "/movies/Linked (2020)/Linked.mkv" }, tmdb: "550");
        using var server = new Reclaimerr();
        // Plex ids, not Jellyfin's: two versions, one at this item's path.
        server.Answer("GET /api/v1/movies?tmdb_id=550&per_page=5", "{\"items\":[{\"id\":42,\"tmdb_id\":550,\"versions\":[{\"id\":70,\"path\":\"/movies/Linked (2020)/Linked.mkv\",\"service_item_id\":\"9\",\"service_media_id\":\"9\"},{\"id\":71,\"path\":\"/movies/Linked (2020)/Linked 4K.mkv\",\"service_item_id\":\"9\",\"service_media_id\":\"10\"}]}]}");
        server.Answer("GET /api/v1/leaving-soon?per_page=200&page=1", Page());
        var (actions, _) = Setup(server);
        await actions.MarkAsync(movie, Config, null, null, "admin", CancellationToken.None);
        Assert.Equal(70, JsonDocument.Parse(Assert.Single(server.Calls("POST")).Body).RootElement.GetProperty("movie_version_id").GetInt32());

        using var single = new Reclaimerr();
        single.Answer("GET /api/v1/movies?tmdb_id=550&per_page=5", "{\"items\":[{\"id\":43,\"tmdb_id\":550,\"versions\":[{\"id\":80,\"path\":\"/data/elsewhere.mkv\",\"service_item_id\":\"9\",\"service_media_id\":\"9\"}]}]}");
        single.Answer("GET /api/v1/leaving-soon?per_page=200&page=1", Page());
        await Setup(single).Actions.MarkAsync(movie, Config, null, null, "admin", CancellationToken.None);
        Assert.Equal(JsonValueKind.Null, JsonDocument.Parse(Assert.Single(single.Calls("POST")).Body).RootElement.GetProperty("movie_version_id").ValueKind);
    }

    [Fact]
    public async Task Several_Reclaimerr_titles_with_the_TMDB_id_and_none_provably_this_item_are_refused()
    {
        var show = Add(new Series { Name = "Twice" }, tmdb: "77");
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1/series?tmdb_id=77&per_page=5", "{\"items\":[{\"id\":1,\"tmdb_id\":77},{\"id\":2,\"tmdb_id\":77}]}");
        var (actions, _) = Setup(server);
        await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.MarkAsync(show, Config, null, null, "admin", CancellationToken.None));
        Assert.Empty(server.Calls("POST"));
    }

    [Fact]
    public async Task A_movie_with_one_version_is_scheduled_whole()
    {
        var movie = Add(new Movie { Name = "One copy" }, tmdb: "550");
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1/movies?tmdb_id=550&per_page=5", Movies(42, (70, movie.Id)));
        server.Answer("GET /api/v1/leaving-soon?per_page=200&page=1", Page());
        var (actions, _) = Setup(server);
        await actions.MarkAsync(movie, Config, null, null, "admin", CancellationToken.None);
        Assert.Equal(JsonValueKind.Null, JsonDocument.Parse(Assert.Single(server.Calls("POST")).Body).RootElement.GetProperty("movie_version_id").ValueKind);
    }

    [Fact]
    public async Task Keep_and_postpone_address_the_candidate_or_the_schedule_that_governs_the_item()
    {
        var candidate = Add(new Movie { Name = "Candidate" });
        var scheduled = Add(new Movie { Name = "Scheduled" });
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1/leaving-soon?per_page=200&page=1", Page(
            Entry("candidate", "movie", "eligible", "2026-12-01T00:00:00Z", Jf(candidate.Id), candidate: 4),
            Entry("delete_request", "movie", "scheduled", "2026-12-05T00:00:00Z", Jf(scheduled.Id), schedule: 12)));
        var (actions, leaving) = Setup(server);
        await leaving.RefreshAsync(Config, true, CancellationToken.None);

        await actions.UnmarkAsync(candidate, Config, "admin", CancellationToken.None);
        await actions.UnmarkAsync(scheduled, Config, "admin", CancellationToken.None);
        await actions.PostponeAsync(candidate, 10, null, Config, "admin", CancellationToken.None);
        await actions.PostponeAsync(scheduled, null, new DateTimeOffset(2026, 12, 1, 0, 0, 0, TimeSpan.Zero), Config, "admin", CancellationToken.None);
        await actions.PostponeAsync(candidate, null, null, Config, "admin", CancellationToken.None);
        var posts = server.Calls("POST");
        Assert.Equal(new[] { "/api/v1/candidates/4/protect", "/api/v1/scheduled-deletions/12/cancel", "/api/v1/candidates/4/postpone", "/api/v1/scheduled-deletions/12/reschedule", "/api/v1/candidates/4/reset-timer" }, posts.Select(p => p.Path));
        Assert.Equal("2026-12-11T00:00:00Z", JsonDocument.Parse(posts[2].Body).RootElement.GetProperty("until").GetString());
        Assert.Equal("2026-12-01T00:00:00Z", JsonDocument.Parse(posts[3].Body).RootElement.GetProperty("scheduled_at").GetString());
        Assert.All(posts, p => Assert.Equal("Bearer rcl_token", p.Bearer));
    }

    [Fact]
    public async Task Approvals_and_denials_go_through_the_token_name_the_administrator_and_carry_the_day_as_asked()
    {
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1/leaving-soon?per_page=200&page=1", Page());
        var (actions, _) = Setup(server);
        await actions.ReviewRequestAsync(7, true, "ok", "jake", Config, CancellationToken.None);
        await actions.ReviewRequestAsync(8, true, null, "jake", Config, CancellationToken.None, ReclaimerrActions.ApprovalTiming.Now);
        await actions.ReviewRequestAsync(9, true, null, "jake", Config, CancellationToken.None, ReclaimerrActions.ApprovalTiming.OnDate, new DateTimeOffset(2026, 12, 10, 18, 30, 0, TimeSpan.FromHours(5.5)));
        await actions.ReviewRequestAsync(10, false, null, "jake", Config, CancellationToken.None, ReclaimerrActions.ApprovalTiming.Now);
        var posts = server.Calls("POST");
        Assert.Equal(new[] { "/api/v1/delete-requests/7/approve", "/api/v1/delete-requests/8/approve", "/api/v1/delete-requests/9/approve", "/api/v1/delete-requests/10/deny" }, posts.Select(p => p.Path));
        var bodies = posts.Select(p => JsonDocument.Parse(p.Body).RootElement).ToList();
        Assert.Equal("ok (Approved by jake in Jellyfin)", bodies[0].GetProperty("admin_notes").GetString());
        Assert.False(bodies[0].TryGetProperty("scheduled_at", out _), "omitting it is what asks for Reclaimerr's grace period");
        Assert.Equal(JsonValueKind.Null, bodies[1].GetProperty("scheduled_at").ValueKind);
        Assert.Equal("2026-12-10T13:00:00Z", bodies[2].GetProperty("scheduled_at").GetString());
        Assert.Equal("Denied by jake in Jellyfin", bodies[3].GetProperty("admin_notes").GetString());
        Assert.False(bodies[3].TryGetProperty("scheduled_at", out _));
        Assert.All(posts, p => Assert.Equal("Bearer rcl_token", p.Bearer));

        // A day in the past, or none, is refused before anything is sent.
        await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.ReviewRequestAsync(7, true, null, null, Config, CancellationToken.None, ReclaimerrActions.ApprovalTiming.OnDate, Fixed.AddDays(-1)));
        await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.ReviewRequestAsync(7, true, null, null, Config, CancellationToken.None, ReclaimerrActions.ApprovalTiming.OnDate, null));
        Assert.Equal(4, server.Calls("POST").Count);
    }

    [Fact]
    public async Task Approving_with_the_grace_period_is_refused_when_Reclaimerr_now_says_another_period_or_cannot_say()
    {
        using var server = new Reclaimerr();
        var grace = "{\"delete_request_grace_period_days\":0}";
        server.Routes["GET /api/v1/delete-requests/approval-options"] = _ => (200, grace);
        server.Answer("GET /api/v1/leaving-soon?per_page=200&page=1", Page());
        var (actions, _) = Setup(server);
        // The page said 14 days; it is 0 now, so the default would delete at once.
        var ex = await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.ReviewRequestAsync(7, true, null, "jake", Config, CancellationToken.None, ReclaimerrActions.ApprovalTiming.GracePeriod, null, 14));
        Assert.Contains("now 0", ex.Message);
        server.Routes["GET /api/v1/delete-requests/approval-options"] = _ => (500, "{}");
        await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.ReviewRequestAsync(7, true, null, "jake", Config, CancellationToken.None, ReclaimerrActions.ApprovalTiming.GracePeriod, null, 14));
        Assert.Empty(server.Calls("POST"));
        grace = "{\"delete_request_grace_period_days\":14}";
        server.Routes["GET /api/v1/delete-requests/approval-options"] = _ => (200, grace);
        await actions.ReviewRequestAsync(7, true, null, "jake", Config, CancellationToken.None, ReclaimerrActions.ApprovalTiming.GracePeriod, null, 14);
        Assert.Equal("/api/v1/delete-requests/7/approve", Assert.Single(server.Calls("POST")).Path);
    }

    [Fact]
    public async Task The_grace_period_comes_from_the_approval_options_and_is_unknown_when_it_cannot_be_read()
    {
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1/delete-requests/approval-options", "{\"delete_request_grace_period_days\":14}");
        Assert.Equal(14, await Setup(server).Actions.GracePeriodDaysAsync(Config, CancellationToken.None));
        using var refused = new Reclaimerr();
        refused.Answer("GET /api/v1/delete-requests/approval-options", "{\"detail\":\"API token requires the delete_requests:read scope\"}", 403);
        Assert.Null(await Setup(refused).Actions.GracePeriodDaysAsync(Config, CancellationToken.None));
    }

    private static string Request(int id, string status, Guid? requester, Guid? item, string? reason = null, string extra = "")
        => $"{{\"id\":{id},\"media_type\":\"movie\",\"media_id\":{id},\"media_title\":\"T{id}\",\"media_year\":2020,\"status\":\"{status}\",\"requested_by_user_id\":3,\"requested_by_username\":\"sam_user\","
            + $"\"requested_by_media_identities\":[{(requester is { } r ? $"{{\"source_service\":\"jellyfin\",\"source_service_config_id\":1,\"source_service_name\":\"Jellyfin\",\"source_user_id\":\"{r:N}\",\"username\":\"Sam\"}}" : string.Empty)}],"
            + $"\"media_server_items\":[{(item is { } i ? Jf(i) : string.Empty)}],\"reason\":{(reason == null ? "null" : $"\"{reason}\"")},\"created_at\":\"2026-11-16T10:00:00Z\",\"updated_at\":\"2026-11-16T10:00:00Z\"{extra}}}";

    [Fact]
    public async Task Requests_carry_the_Jellyfin_requester_and_item_ids_and_a_user_sees_only_their_own()
    {
        var sam = Guid.NewGuid();
        var pat = Guid.NewGuid();
        var film = Guid.NewGuid();
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1/delete-requests?status=pending&per_page=200&page=1", Page(Request(1, "pending", sam, film, "too long"), Request(2, "pending", null, null)));
        server.Answer("GET /api/v1/delete-requests?status=approved&per_page=200&page=1", Page(Request(3, "approved", pat, null, extra: ",\"execution_error\":\"Radarr refused\""), Request(4, "approved", pat, null, extra: ",\"executed_at\":\"2026-11-17T00:00:00Z\"")));
        server.Answer("GET /api/v1/delete-requests?per_page=200&page=1", Page(Request(1, "pending", sam, film), Request(3, "approved", pat, null), Request(5, "denied", sam, null)));
        var (actions, _) = Setup(server);

        var admin = (await actions.RequestsAsync(Config, Guid.NewGuid(), mine: false, CancellationToken.None)).Rows;
        Assert.Equal(new[] { 1, 2, 3 }, admin!.Select(r => r.Id));
        Assert.Equal(new[] { sam }, admin[0].RequesterIds!);
        Assert.Equal(new[] { film }, admin[0].ItemIds!);
        Assert.Equal("too long", admin[0].Reason);
        Assert.Empty(admin[1].RequesterIds!);

        var mine = (await actions.RequestsAsync(Config, sam, mine: true, CancellationToken.None)).Rows;
        Assert.Equal(new[] { 1, 5 }, mine!.Select(r => r.Id));
        Assert.All(server.Seen.Where(s => s.Path.StartsWith("/api/v1/")), s => Assert.Equal("Bearer rcl_token", s.Bearer));
    }

    [Fact]
    public async Task Request_lists_are_read_once_for_every_caller_until_a_review_changes_them()
    {
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1/delete-requests?status=pending&per_page=200&page=1", Page(Request(1, "pending", Guid.NewGuid(), null)));
        server.Answer("GET /api/v1/delete-requests?status=approved&per_page=200&page=1", Page());
        server.Answer("GET /api/v1/leaving-soon?per_page=200&page=1", Page());
        var (actions, _) = Setup(server);
        int Reads() => server.Seen.Count(s => s.Path.StartsWith("/api/v1/delete-requests?status=pending"));
        await actions.RequestsAsync(Config, Guid.NewGuid(), mine: false, CancellationToken.None);
        await actions.RequestsAsync(Config, Guid.NewGuid(), mine: false, CancellationToken.None);
        Assert.Equal(1, Reads());
        await actions.ReviewRequestAsync(1, false, null, "jake", Config, CancellationToken.None);
        await actions.RequestsAsync(Config, Guid.NewGuid(), mine: false, CancellationToken.None);
        Assert.Equal(2, Reads());
        // A review Reclaimerr refuses (already reviewed there) forgets the list too: the card it showed may be stale.
        server.Answer("POST /api/v1/delete-requests/1/deny", "{\"detail\":\"Request is not pending\"}", 400);
        await Assert.ThrowsAsync<MaintainerrHttp.MaintainerrException>(() => actions.ReviewRequestAsync(1, false, null, "jake", Config, CancellationToken.None));
        await actions.RequestsAsync(Config, Guid.NewGuid(), mine: false, CancellationToken.None);
        Assert.Equal(3, Reads());
    }

    [Fact]
    public async Task Waiting_requests_stay_when_only_the_approved_list_fails()
    {
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1/delete-requests?status=pending&per_page=200&page=1", Page(Request(1, "pending", Guid.NewGuid(), null)));
        server.Answer("GET /api/v1/delete-requests?status=approved&per_page=200&page=1", "{\"detail\":\"boom\"}", 500);
        var (actions, _) = Setup(server);
        Assert.Equal(new[] { 1 }, (await actions.RequestsAsync(Config, Guid.NewGuid(), mine: false, CancellationToken.None)).Rows!.Select(r => r.Id));
    }

    [Fact]
    public async Task Requests_that_cannot_be_read_are_reported_as_unknown_not_as_none()
    {
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1/delete-requests?status=pending&per_page=200&page=1", "{\"detail\":\"API token requires the delete_requests:read scope\"}", 403);
        var (actions, _) = Setup(server);
        var (rows, error) = await actions.RequestsAsync(Config, Guid.NewGuid(), mine: false, CancellationToken.None);
        Assert.Null(rows);
        // The administrator is told Reclaimerr's own reason, here the scope the token lacks.
        Assert.Equal("API token requires the delete_requests:read scope", error);
    }

    private static string Users(params (string Name, Guid? Jellyfin, bool Active)[] users)
        => "[" + string.Join(",", users.Select((u, i) => $"{{\"id\":{i + 1},\"username\":\"{u.Name}\",\"display_name\":null,\"email\":null,\"role\":\"user\",\"is_active\":{(u.Active ? "true" : "false")},"
            + $"\"media_identities\":[{(u.Jellyfin is { } j ? $"{{\"source_service\":\"jellyfin\",\"source_service_config_id\":1,\"source_service_name\":\"Jellyfin\",\"source_user_id\":\"{j:N}\",\"username\":\"{u.Name}\"}}" : string.Empty)}]}}")) + "]";

    [Fact]
    public async Task A_request_is_filed_as_the_Reclaimerr_account_linked_to_the_Jellyfin_user_never_with_the_token()
    {
        var movie = Add(new Movie { Name = "Film" }, tmdb: "550");
        var sam = Guid.NewGuid();
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1/movies?tmdb_id=550&per_page=5", Movies(42, (70, movie.Id)));
        server.Answer("GET /api/v1/users?limit=1000&offset=0", Users(("sam_user", sam, true), ("other", Guid.NewGuid(), true)));
        server.Answer("GET /api/v1/delete-requests?status=pending&per_page=200&page=1", Page());
        server.Answer("POST /api/delete-requests", "{\"id\":9}", 201);
        var (actions, _) = Setup(server);

        var (_, existing) = await actions.RequestRemovalAsync(movie, sam, "Sam", "  not my taste ", Config, CancellationToken.None);
        Assert.Null(existing);
        var post = Assert.Single(server.Calls("POST"));
        Assert.Equal(("/api/delete-requests", "sam_user", (string?)null), (post.Path, post.User, post.Bearer));
        var body = JsonDocument.Parse(post.Body).RootElement;
        Assert.Equal(("movie", 42, "not my taste"), (body.GetProperty("media_type").GetString(), body.GetProperty("media_id").GetInt32(), body.GetProperty("reason").GetString()));
    }

    [Fact]
    public async Task A_waiting_request_is_reported_as_the_users_own_or_someone_elses_instead_of_filed_again()
    {
        var movie = Add(new Movie { Name = "Film" }, tmdb: "550");
        var sam = Guid.NewGuid();
        var pat = Guid.NewGuid();
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1/movies?tmdb_id=550&per_page=5", Movies(42, (70, movie.Id)));
        server.Answer("GET /api/v1/users?limit=1000&offset=0", Users(("sam_user", sam, true), ("pat_user", pat, true)));
        server.Answer("GET /api/v1/delete-requests?status=pending&per_page=200&page=1", Page(Request(42, "pending", sam, movie.Id)));
        var (actions, _) = Setup(server);
        Assert.Equal("mine", (await actions.RequestRemovalAsync(movie, sam, "Sam", null, Config, CancellationToken.None)).Existing);
        Assert.Equal("other", (await actions.RequestRemovalAsync(movie, pat, "Pat", null, Config, CancellationToken.None)).Existing);
        Assert.Empty(server.Calls("POST"));
    }

    [Fact]
    public async Task A_waiting_request_for_one_season_or_version_is_not_the_same_as_one_for_the_whole_title()
    {
        var movie = Add(new Movie { Name = "Film" }, tmdb: "550");
        var sam = Guid.NewGuid();
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1/movies?tmdb_id=550&per_page=5", Movies(42, (70, movie.Id)));
        server.Answer("GET /api/v1/users?limit=1000&offset=0", Users(("sam_user", sam, true)));
        server.Answer("GET /api/v1/delete-requests?status=pending&per_page=200&page=1", Page(Request(42, "pending", sam, movie.Id, extra: ",\"target_scope\":\"version\",\"movie_version_id\":70")));
        server.Answer("POST /api/delete-requests", "{\"id\":9}", 201);
        var (actions, _) = Setup(server);
        Assert.Null((await actions.RequestRemovalAsync(movie, sam, "Sam", null, Config, CancellationToken.None)).Existing);
        Assert.Single(server.Calls("POST"));
    }

    [Fact]
    public async Task An_unlinked_user_cannot_file_a_request_even_right_after_one_went_through()
    {
        var movie = Add(new Movie { Name = "Film" }, tmdb: "550");
        var sam = Guid.NewGuid();
        using var server = new Reclaimerr();
        var users = Users(("sam_user", sam, true));
        server.Answer("GET /api/v1/movies?tmdb_id=550&per_page=5", Movies(42, (70, movie.Id)));
        server.Routes["GET /api/v1/users?limit=1000&offset=0"] = _ => (200, users);
        server.Answer("GET /api/v1/delete-requests?status=pending&per_page=200&page=1", Page());
        server.Answer("POST /api/delete-requests", "{\"id\":9}", 201);
        var (actions, _) = Setup(server);
        await actions.RequestRemovalAsync(movie, sam, "Sam", null, Config, CancellationToken.None);
        users = Users(("sam_user", null, true));
        await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.RequestRemovalAsync(movie, sam, "Sam", null, Config, CancellationToken.None));
        Assert.Single(server.Calls("POST"));
    }

    [Fact]
    public async Task A_user_without_a_linked_active_account_or_with_the_sign_in_refused_gets_a_clear_reason()
    {
        var movie = Add(new Movie { Name = "Film" }, tmdb: "550");
        var sam = Guid.NewGuid();
        var gone = Guid.NewGuid();
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1/movies?tmdb_id=550&per_page=5", Movies(42, (70, movie.Id)));
        server.Answer("GET /api/v1/users?limit=1000&offset=0", Users(("sam_user", sam, true), ("gone_user", gone, false)));
        server.Answer("GET /api/v1/delete-requests?status=pending&per_page=200&page=1", Page());
        server.Answer("POST /api/delete-requests", "{\"detail\":\"Not authenticated\"}", 401);
        var (actions, _) = Setup(server);

        var unlinked = await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.RequestRemovalAsync(movie, Guid.NewGuid(), "Nobody", null, Config, CancellationToken.None));
        Assert.Contains("import Jellyfin users", unlinked.Message);
        await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.RequestRemovalAsync(movie, gone, "Gone", null, Config, CancellationToken.None));
        Assert.Empty(server.Calls("POST"));
        var refused = await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.RequestRemovalAsync(movie, sam, "Sam", null, Config, CancellationToken.None));
        Assert.Contains("FORWARD_AUTH_ENABLED", refused.Message);
        // The user cannot tell a refused server from a refused account (Reclaimerr's local fallback answers both the same way), so
        // Reclaimerr's own words are kept and an administrator is pointed to the audit, which asks about the server itself.
        Assert.Contains("(HTTP 401: Not authenticated)", refused.Message);
        Assert.Contains("run the User audit", refused.Message);

        // Reclaimerr trusted this server and turned down the account itself: the user is not sent to the sign-in's setup, which works.
        server.Answer("POST /api/delete-requests", "{\"detail\":\"Trusted proxy user is not configured\"}", 401);
        var account = await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.RequestRemovalAsync(movie, sam, "Sam", null, Config, CancellationToken.None));
        Assert.Equal("Reclaimerr does not accept the Reclaimerr account sam_user linked to you (Trusted proxy user is not configured). Ask an administrator to check that account in Reclaimerr.", account.Message);

        // With requests off nothing is asked of Reclaimerr at all.
        using var off = new Reclaimerr();
        var (closed, _) = Setup(off, requests: false);
        await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => closed.RequestRemovalAsync(movie, sam, "Sam", null, Config, CancellationToken.None));
        Assert.Empty(off.Seen);
    }

    [Fact]
    public async Task Importing_users_picks_the_Reclaimerr_server_that_is_this_one_and_creates_only_the_missing_accounts()
    {
        var sam = Guid.NewGuid(); var pat = Guid.NewGuid(); var amy = Guid.NewGuid(); var lee = Guid.NewGuid();
        var jellyfin = new Dictionary<Guid, string> { [sam] = "Sam", [pat] = "Pat", [amy] = "Amy", [lee] = "Lee" };
        string Row(Guid id, string status, string message = "m") => $"{{\"source_user_id\":\"{id:N}\",\"username\":\"x\",\"status\":\"{status}\",\"message\":\"{message}\",\"revision\":\"r-{id:N}\"}}";
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1/users/import-from-media-server/providers", "[{\"service_config_id\":1,\"service_type\":\"jellyfin\",\"name\":\"Other Jellyfin\"},{\"service_config_id\":2,\"service_type\":\"jellyfin\",\"name\":\"This one\"},{\"service_config_id\":3,\"service_type\":\"plex\",\"name\":\"Plex\"}]");
        server.Routes["POST /api/v1/users/import-from-media-server?preview=true"] = hit => JsonDocument.Parse(hit.Body).RootElement.GetProperty("service_config_id").GetInt32() == 2
            ? (200, "{\"rows\":[" + string.Join(",", Row(sam, "ready_to_create"), Row(pat, "skipped", "Identity is already linked; no changes"), Row(amy, "needs_review"), Row(lee, "conflict", "Multiple accounts")) + "]}")
            : (200, "{\"rows\":[" + Row(Guid.NewGuid(), "ready_to_create") + "]}");
        server.Answer("POST /api/v1/users/import-from-media-server?preview=false", "{\"rows\":[" + Row(sam, "created") + "],\"created\":1}");
        server.Answer("GET /api/v1/users?limit=1000&offset=0", Users(("pat_user", pat, true)));
        var (actions, _) = Setup(server);

        var result = await actions.ImportUsersAsync(Config, jellyfin, new[] { "request", "manage_users" }, new[] { "requests", "nope" }, CancellationToken.None);
        Assert.Equal(new[] { "Sam" }, result.Created);
        Assert.Equal(1, result.AlreadyLinked);
        Assert.Equal(new[] { "Amy" }, result.NeedsReview);
        Assert.Equal(new[] { "Lee: Multiple accounts" }, result.Skipped);

        var previews = server.Calls("POST").Where(p => p.Path.EndsWith("preview=true")).Select(p => JsonDocument.Parse(p.Body).RootElement).ToList();
        var run = JsonDocument.Parse(server.Calls("POST").Single(p => p.Path.EndsWith("preview=false")).Body).RootElement;
        Assert.Equal(new[] { 1, 2 }, previews.Select(p => p.GetProperty("service_config_id").GetInt32()));
        Assert.Equal(2, run.GetProperty("service_config_id").GetInt32());
        Assert.Equal(new[] { sam.ToString("N") }, run.GetProperty("source_user_ids").EnumerateArray().Select(e => e.GetString()));
        Assert.Equal("r-" + sam.ToString("N"), run.GetProperty("expected_revisions").GetProperty(sam.ToString("N")).GetString());
        // Only a User account, only the grantable permissions and pages, and the same access in the preview (its revisions cover it).
        foreach (var body in new[] { previews[1], run })
        {
            Assert.Equal("user", body.GetProperty("role").GetString());
            Assert.Equal(new[] { "request" }, body.GetProperty("permissions").EnumerateArray().Select(e => e.GetString()));
            Assert.Equal(new[] { "requests" }, body.GetProperty("allowed_pages").EnumerateArray().Select(e => e.GetString()));
            Assert.False(body.GetProperty("use_default_page_access").GetBoolean());
        }
    }


    private static string AuditUsers(params (string Name, Guid? Jellyfin, bool Active)[] users) => Users(users);

    [Fact]
    public async Task The_audit_names_missing_scopes_and_each_users_link_and_request_problems()
    {
        var ok = Guid.NewGuid(); var unlinked = Guid.NewGuid(); var off = Guid.NewGuid(); var twice = Guid.NewGuid(); var noPerm = Guid.NewGuid(); var admin = Guid.NewGuid(); var loneAdmin = Guid.NewGuid();
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1", "{\"api_version\":\"v1\",\"resources\":{},\"granted_scopes\":[\"candidates:manage\",\"media:read\",\"users:read\"]}");
        server.Answer("GET /api/v1/users?limit=1000&offset=0", AuditUsers(("ok_user", ok, true), ("off_user", off, false), ("twice_a", twice, true), ("twice_b", twice, true), ("noperm_user", noPerm, true), ("boss", admin, true)));
        server.Routes["GET /api/account/me"] = hit => hit.User switch
        {
            "ok_user" => (200, "{\"username\":\"ok_user\",\"role\":\"user\",\"permissions\":[\"request\"]}"),
            "noperm_user" => (200, "{\"username\":\"noperm_user\",\"role\":\"user\",\"permissions\":[]}"),
            _ => (401, "{\"detail\":\"Not authenticated\"}"),
        };
        var (actions, _) = Setup(server);
        var users = new List<(Guid, string, bool)> { (ok, "Ok", false), (unlinked, "Nobody", false), (off, "Off", false), (twice, "Twice", false), (noPerm, "NoPerm", false), (admin, "Boss", true), (loneAdmin, "LoneAdmin", true) };
        var result = await actions.AuditUsersAsync(Config, users, CancellationToken.None);

        Assert.Equal("0.6.15", result.Version);
        Assert.True(result.RequestsEnabled);
        Assert.Equal(new[] { "scheduled_deletions:manage", "delete_requests:manage", "users:manage" }, result.Issues.Select(i => i.Split(' ')[4].TrimEnd(':')));
        IReadOnlyList<string> Issues(string name) => result.Users.Single(u => u.JellyfinUsername == name).Issues;
        Assert.Empty(Issues("Ok"));
        Assert.Contains("No Reclaimerr account", Assert.Single(Issues("Nobody")));
        Assert.Contains("disabled", Assert.Single(Issues("Off")));
        Assert.Contains("several active Reclaimerr accounts", Assert.Single(Issues("Twice")));
        Assert.Contains("lacks the Request permission", Assert.Single(Issues("NoPerm")));
        Assert.Empty(Issues("Boss"));
        // Administrators mark rather than request: even with no linked account, nothing about them is an issue.
        Assert.Empty(Issues("LoneAdmin"));
        Assert.All(result.Users, u => Assert.True(u.Checked));
        Assert.Equal("ok_user", result.Users.Single(u => u.JellyfinUsername == "Ok").ReclaimerrUsername);
        // Read-only: nothing but GETs, the sign-in check sent as the user without the token, and an administrator's sign-in never tried.
        Assert.All(server.Seen, s => Assert.Equal("GET", s.Method));
        Assert.All(server.Seen.Where(s => s.Path == "/api/account/me"), s => Assert.Null(s.Bearer));
        Assert.DoesNotContain(server.Seen, s => s.User == "boss");
    }

    [Fact]
    public async Task A_token_with_only_the_read_scopes_is_told_what_the_manage_scopes_add_not_that_reading_fails()
    {
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1", "{\"granted_scopes\":[\"candidates:read\",\"delete_requests:read\",\"media:read\",\"users:read\"]}");
        server.Answer("GET /api/v1/users?limit=1000&offset=0", "[]");
        var (actions, _) = Setup(server, requests: false);
        var issues = (await actions.AuditUsersAsync(Config, new List<(Guid, string, bool)>(), CancellationToken.None)).Issues;
        Assert.Equal(new[]
        {
            "The API token lacks candidates:manage: Keep and Postpone cannot act on cleanup candidates.",
            "The API token lacks scheduled_deletions:manage: Mark for removal, and Keep and Postpone on a scheduled deletion, are refused.",
            "The API token lacks delete_requests:manage: removal requests cannot be approved or denied.",
            "The API token lacks users:manage: Import Jellyfin users is refused.",
        }, issues);
    }

    // It runs into the check's own time, or everybody is told at once that nothing answers there (SilentServiceHandler).
    [Theory]
    [InlineData(false)][InlineData(true)]
    public async Task A_Reclaimerr_that_stops_answering_mid_audit_is_said_once_instead_of_timing_out_per_user(bool foundOut)
    {
        var a = Guid.NewGuid(); var b = Guid.NewGuid();
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1", "{\"granted_scopes\":[\"candidates:manage\",\"scheduled_deletions:manage\",\"delete_requests:manage\",\"media:read\",\"users:manage\"]}");
        server.Answer("GET /api/v1/users?limit=1000&offset=0", AuditUsers(("a_user", a, true), ("b_user", b, true)));
        var asked = 0;
        var slow = new UnansweredRequests { Unanswered = request => request.RequestUri!.AbsolutePath == "/api/account/me" };
        var (actions, _) = Setup(server, slow: slow);
        // The account check, which follows the user list, gets no answer and runs into its timeout.
        slow.Sending = request =>
        {
            if (slow.Unanswered(request)) asked++;
            if (foundOut && slow.Unanswered(request)) throw new HttpRequestException(HttpRequestError.ConnectionError, "silent", new System.Net.Sockets.SocketException((int)System.Net.Sockets.SocketError.TimedOut));
            actions.Timeout = request.RequestUri!.AbsolutePath == "/api/v1/users" ? TimeSpan.FromMilliseconds(1) : Until.Hang;
        };
        var result = await actions.AuditUsersAsync(Config, new List<(Guid, string, bool)> { (a, "A", false), (b, "B", false) }, CancellationToken.None);
        Assert.Contains("did not answer", Assert.Single(result.Issues));
        Assert.Equal(1, asked);
        Assert.All(result.Users, u => Assert.False(u.Checked));
    }

    [Fact]
    public async Task A_trusted_proxy_sign_in_refused_for_everyone_is_said_once_and_not_retried_per_user()
    {
        var a = Guid.NewGuid(); var b = Guid.NewGuid(); var c = Guid.NewGuid();
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1", "{\"granted_scopes\":[\"candidates:manage\",\"scheduled_deletions:manage\",\"delete_requests:manage\",\"media:read\",\"users:manage\"]}");
        server.Answer("GET /api/v1/users?limit=1000&offset=0", AuditUsers(("a_user", a, true), ("b_user", b, true), ("c_user", c, true)));
        server.Answer("GET /api/account/me", "{\"detail\":\"Not authenticated\"}", 401);
        var (actions, _) = Setup(server);
        var result = await actions.AuditUsersAsync(Config, new List<(Guid, string, bool)> { (a, "A", false), (b, "B", false), (c, "C", false) }, CancellationToken.None);
        var setup = Assert.Single(result.Issues);
        Assert.Contains("FORWARD_AUTH_ENABLED", setup);
        // A setting on Reclaimerr, refused whoever is named (issue 1095): the account the check happened to start with is not named,
        // and Reclaimerr's reason, the header to set and the log line that names the address to trust are.
        Assert.DoesNotContain("a_user", setup);
        Assert.Contains("answered an account and a name no account can have the same way (HTTP 401: Not authenticated)", setup);
        Assert.Contains("Request removal fails for everyone", setup);
        Assert.Contains("HTTP 401: Not authenticated", setup);
        Assert.Contains("no user's Request permission was checked", setup);
        Assert.Contains("FORWARD_AUTH_USER_HEADER=Remote-User", setup);
        // Quoted without the header's name: Reclaimerr logs its own spelling of it ("remote-user"), which may differ from the plugin's.
        Assert.Contains("\"authentication header from untrusted peer\"", setup);
        // The first account's refusal does not say whom it is about, so the server is asked once, with a name no account can have.
        // It is refused the same way: nobody else is tried.
        Assert.Equal(new[] { "a_user", ReclaimerrActions.NoAccountName }, server.Seen.Where(s => s.Path == "/api/account/me").Select(s => s.User));
        Assert.True(ReclaimerrActions.NoAccountName.Length > 32);
        // No user is known to be able to request: all are marked not checked, not counted as fine, and none has an issue of their own.
        Assert.All(result.Users, u => Assert.False(u.Checked));
        Assert.All(result.Users, u => Assert.Empty(u.Issues));

        // Requests switched on while the item menu is off: no one can request, and the audit says why instead of "all set up".
        using var menuOff = new Reclaimerr();
        menuOff.Answer("GET /api/v1", "{\"granted_scopes\":[\"candidates:manage\",\"scheduled_deletions:manage\",\"delete_requests:manage\",\"media:read\",\"users:manage\"]}");
        menuOff.Answer("GET /api/v1/users?limit=1000&offset=0", AuditUsers(("a_user", a, true)));
        var (noMenu, _) = Setup(menuOff);
        Config.LeavingSoonMaintainerrActions = false;
        var told = await noMenu.AuditUsersAsync(Config, new List<(Guid, string, bool)> { (a, "A", false) }, CancellationToken.None);
        Assert.False(told.RequestsEnabled);
        Assert.Contains("Mark, keep and postpone from the item menu is off", Assert.Single(told.Issues));
        Assert.DoesNotContain(menuOff.Seen, s => s.Path == "/api/account/me");

        // With requests off, nobody's sign-in is tried: only links matter.
        using var quiet = new Reclaimerr();
        quiet.Answer("GET /api/v1", "{\"granted_scopes\":[\"candidates:manage\",\"scheduled_deletions:manage\",\"delete_requests:manage\",\"media:read\",\"users:manage\"]}");
        quiet.Answer("GET /api/v1/users?limit=1000&offset=0", AuditUsers(("a_user", a, true)));
        var (closed, _) = Setup(quiet, requests: false);
        var calm = await closed.AuditUsersAsync(Config, new List<(Guid, string, bool)> { (a, "A", false) }, CancellationToken.None);
        Assert.Empty(calm.Issues);
        Assert.DoesNotContain(quiet.Seen, s => s.Path == "/api/account/me");
    }

    [Fact]
    public async Task A_sign_in_refused_for_one_account_only_is_that_users_issue_and_the_rest_are_still_checked()
    {
        // Reclaimerr 0.6.16 says "Trusted proxy ..." only once it has trusted this server and read the header: the name alone is turned down.
        var gone = Guid.NewGuid(); var longName = Guid.NewGuid(); var fine = Guid.NewGuid(); var noPerm = Guid.NewGuid();
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1", "{\"granted_scopes\":[\"candidates:manage\",\"scheduled_deletions:manage\",\"delete_requests:manage\",\"media:read\",\"users:manage\"]}");
        server.Answer("GET /api/v1/users?limit=1000&offset=0", AuditUsers(("gone_user", gone, true), ("long_user", longName, true), ("fine_user", fine, true), ("noperm_user", noPerm, true)));
        server.Routes["GET /api/account/me"] = hit => hit.User switch
        {
            "gone_user" => (401, "{\"detail\":\"Trusted proxy user is not configured\"}"),
            "long_user" => (401, "{\"detail\":\"Trusted proxy supplied an invalid username\"}"),
            "fine_user" => (200, "{\"username\":\"fine_user\",\"role\":\"user\",\"permissions\":[\"request\"]}"),
            _ => (200, "{\"username\":\"noperm_user\",\"role\":\"user\",\"permissions\":[]}"),
        };
        var (actions, _) = Setup(server);
        // The refused accounts come first by name, where the old audit stopped and called the sign-in refused for everyone.
        var users = new List<(Guid, string, bool)> { (gone, "A-Gone", false), (longName, "B-Long", false), (fine, "C-Fine", false), (noPerm, "D-NoPerm", false) };
        var result = await actions.AuditUsersAsync(Config, users, CancellationToken.None);

        Assert.Empty(result.Issues);
        IReadOnlyList<string> Issues(string name) => result.Users.Single(u => u.JellyfinUsername == name).Issues;
        Assert.Equal("Reclaimerr's trusted-proxy sign-in refused the account gone_user (Trusted proxy user is not configured), so Request removal is refused for them.", Assert.Single(Issues("A-Gone")));
        Assert.Contains("refused the account long_user (Trusted proxy supplied an invalid username)", Assert.Single(Issues("B-Long")));
        Assert.Empty(Issues("C-Fine"));
        Assert.Contains("lacks the Request permission", Assert.Single(Issues("D-NoPerm")));
        Assert.All(result.Users, u => Assert.True(u.Checked));
        Assert.Equal(new[] { "gone_user", "long_user", "fine_user", "noperm_user" }, server.Seen.Where(s => s.Path == "/api/account/me").Select(s => s.User));
    }

    [Fact]
    public async Task A_plain_refusal_after_Reclaimerr_accepted_another_account_is_that_accounts_issue_not_the_servers()
    {
        // With Reclaimerr's FORWARD_AUTH_ALLOW_LOCAL_FALLBACK on, a name it does not know gets its plain "Not authenticated". Once
        // another account was signed in during the same run, that answer cannot be about this server.
        var a = Guid.NewGuid(); var b = Guid.NewGuid(); var c = Guid.NewGuid();
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1", "{\"granted_scopes\":[\"candidates:manage\",\"scheduled_deletions:manage\",\"delete_requests:manage\",\"media:read\",\"users:manage\"]}");
        server.Answer("GET /api/v1/users?limit=1000&offset=0", AuditUsers(("a_user", a, true), ("b_user", b, true), ("c_user", c, true)));
        server.Routes["GET /api/account/me"] = hit => hit.User == "b_user"
            ? (401, "{\"detail\":\"Not authenticated\"}")
            : (200, "{\"username\":\"" + hit.User + "\",\"role\":\"user\",\"permissions\":[\"request\"]}");
        var (actions, _) = Setup(server);
        var result = await actions.AuditUsersAsync(Config, new List<(Guid, string, bool)> { (a, "A", false), (b, "B", false), (c, "C", false) }, CancellationToken.None);

        Assert.Empty(result.Issues);
        IReadOnlyList<string> Issues(string name) => result.Users.Single(u => u.JellyfinUsername == name).Issues;
        Assert.Empty(Issues("A"));
        Assert.Equal("Reclaimerr showed in this audit that it takes this server's sign-in, but it refused the account b_user (HTTP 401: Not authenticated), so Request removal is refused for them.", Assert.Single(Issues("B")));
        Assert.Empty(Issues("C"));
        Assert.All(result.Users, u => Assert.True(u.Checked));
        // Reclaimerr had already signed an account in, so the server was not asked about.
        Assert.Equal(new[] { "a_user", "b_user", "c_user" }, server.Seen.Where(s => s.Path == "/api/account/me").Select(s => s.User));
    }

    /// <summary>Reclaimerr's answer to a name no account can have when it trusts this server's sign-in.</summary>
    private const string TrustedAnswer = "{\"detail\":\"Trusted proxy supplied an invalid username\"}";

    [Fact]
    public async Task A_plain_refusal_is_settled_by_asking_about_the_server_not_by_which_account_came_first()
    {
        // Reclaimerr with its local fallback on: a name it does not know gets the plain "Not authenticated" a refused server gets.
        // Here two such accounts come first. Asked with a name no account can have, Reclaimerr turns it down as a name, which it
        // only does for a server it trusts: so both refusals are those accounts' own, and the third user is still checked.
        var a = Guid.NewGuid(); var b = Guid.NewGuid(); var c = Guid.NewGuid();
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1", "{\"granted_scopes\":[\"candidates:manage\",\"scheduled_deletions:manage\",\"delete_requests:manage\",\"media:read\",\"users:manage\"]}");
        server.Answer("GET /api/v1/users?limit=1000&offset=0", AuditUsers(("a_user", a, true), ("b_user", b, true), ("c_user", c, true)));
        server.Routes["GET /api/account/me"] = hit => hit.User switch
        {
            ReclaimerrActions.NoAccountName => (401, TrustedAnswer),
            "c_user" => (200, "{\"username\":\"c_user\",\"role\":\"user\",\"permissions\":[\"request\"]}"),
            _ => (401, "{\"detail\":\"Not authenticated\"}"),
        };
        var (actions, _) = Setup(server);
        var result = await actions.AuditUsersAsync(Config, new List<(Guid, string, bool)> { (a, "A", false), (b, "B", false), (c, "C", false) }, CancellationToken.None);

        Assert.Empty(result.Issues);
        IReadOnlyList<string> Issues(string name) => result.Users.Single(u => u.JellyfinUsername == name).Issues;
        Assert.Equal("Reclaimerr showed in this audit that it takes this server's sign-in, but it refused the account a_user (HTTP 401: Not authenticated), so Request removal is refused for them.", Assert.Single(Issues("A")));
        Assert.Contains("but it refused the account b_user", Assert.Single(Issues("B")));
        Assert.Empty(Issues("C"));
        Assert.All(result.Users, u => Assert.True(u.Checked));
        // The server is asked about once, after the first refusal.
        Assert.Equal(new[] { "a_user", ReclaimerrActions.NoAccountName, "b_user", "c_user" }, server.Seen.Where(s => s.Path == "/api/account/me").Select(s => s.User));

        // The only account there is: the same answer about the server makes its refusal its own, not a setup problem.
        using var lone = new Reclaimerr();
        lone.Answer("GET /api/v1", "{\"granted_scopes\":[\"candidates:manage\",\"scheduled_deletions:manage\",\"delete_requests:manage\",\"media:read\",\"users:manage\"]}");
        lone.Answer("GET /api/v1/users?limit=1000&offset=0", AuditUsers(("a_user", a, true)));
        lone.Routes["GET /api/account/me"] = hit => hit.User == ReclaimerrActions.NoAccountName ? (401, TrustedAnswer) : (401, "{\"detail\":\"Not authenticated\"}");
        var (alone, _) = Setup(lone);
        var single = await alone.AuditUsersAsync(Config, new List<(Guid, string, bool)> { (a, "A", false) }, CancellationToken.None);
        Assert.Empty(single.Issues);
        Assert.Contains("but it refused the account a_user", Assert.Single(Assert.Single(single.Users).Issues));
        Assert.True(Assert.Single(single.Users).Checked);
    }

    [Fact]
    public async Task When_the_server_cannot_be_asked_about_nothing_is_concluded_about_it()
    {
        var a = Guid.NewGuid(); var b = Guid.NewGuid();
        const string scopes = "{\"granted_scopes\":[\"candidates:manage\",\"scheduled_deletions:manage\",\"delete_requests:manage\",\"media:read\",\"users:manage\"]}";
        var users = new List<(Guid, string, bool)> { (a, "A", false), (b, "B", false) };

        // The question about the server fails (a 500): nothing shows the server is trusted, so the check stops there, as it did before
        // there was a question. It is said once, as what was and was not found out, and asked once: not again for every user.
        using var broken = new Reclaimerr();
        broken.Answer("GET /api/v1", scopes);
        broken.Answer("GET /api/v1/users?limit=1000&offset=0", AuditUsers(("a_user", a, true), ("b_user", b, true)));
        broken.Routes["GET /api/account/me"] = hit => hit.User == ReclaimerrActions.NoAccountName
            ? (500, "{\"detail\":\"Internal Server Error\"}")
            : (401, "{\"detail\":\"Not authenticated\"}");
        var (first, _) = Setup(broken);
        var result = await first.AuditUsersAsync(Config, users, CancellationToken.None);
        var unsettled = Assert.Single(result.Issues);
        Assert.Contains("refused for an account (HTTP 401: Not authenticated), and asking Reclaimerr whether it takes this server's sign-in at all failed (Internal Server Error)", unsettled);
        Assert.Contains("no user's Request permission was checked", unsettled);
        // A failed question may be a passing fault: the issue says to try again before anything else.
        Assert.Contains("Run the audit again; if that keeps failing, check FORWARD_AUTH_ENABLED", unsettled);
        Assert.DoesNotContain("fails for everyone", unsettled);
        Assert.DoesNotContain("a_user", unsettled);
        Assert.All(result.Users, u => Assert.False(u.Checked));
        Assert.All(result.Users, u => Assert.Empty(u.Issues));
        Assert.Equal(new[] { "a_user", ReclaimerrActions.NoAccountName }, broken.Seen.Where(s => s.Path == "/api/account/me").Select(s => s.User));

        // The question about the server gets no answer: that is said, the sign-in is not called refused, and nobody else is tried.
        using var slow = new Reclaimerr();
        slow.Answer("GET /api/v1", scopes);
        slow.Answer("GET /api/v1/users?limit=1000&offset=0", AuditUsers(("a_user", a, true), ("b_user", b, true)));
        slow.Answer("GET /api/account/me", "{\"detail\":\"Not authenticated\"}", 401);
        static bool AboutTheServer(HttpRequestMessage request) => request.Headers.Any(h => h.Value.Contains(ReclaimerrActions.NoAccountName));
        var unanswered = new UnansweredRequests { Unanswered = AboutTheServer };
        var (second, _) = Setup(slow, slow: unanswered);
        // The question about the server follows the account's: only that one runs into a timeout.
        unanswered.Sending = request => second.Timeout = request.RequestUri!.AbsolutePath == "/api/account/me" && !AboutTheServer(request) ? TimeSpan.FromMilliseconds(1) : Until.Hang;
        var quiet = await second.AuditUsersAsync(Config, users, CancellationToken.None);
        // Reclaimerr did answer the account (with a refusal): what got no answer was the question about the server, and that is what is said.
        Assert.Equal("Reclaimerr refused the trusted-proxy sign-in for an account (HTTP 401: Not authenticated) and then did not answer when asked whether it takes this server's sign-in at all, so no user's Request permission was checked. Run the audit again.", Assert.Single(quiet.Issues));
        Assert.All(quiet.Users, u => Assert.False(u.Checked));
        Assert.DoesNotContain(slow.Seen, s => s.User == "b_user");
    }

    [Fact]
    public async Task An_answer_without_the_permission_list_is_not_read_as_lacking_the_permission()
    {
        var bare = Guid.NewGuid(); var boss = Guid.NewGuid(); var none = Guid.NewGuid();
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1", "{\"granted_scopes\":[\"candidates:manage\",\"scheduled_deletions:manage\",\"delete_requests:manage\",\"media:read\",\"users:manage\"]}");
        server.Answer("GET /api/v1/users?limit=1000&offset=0", AuditUsers(("bare_user", bare, true), ("boss_user", boss, true), ("none_user", none, true)));
        server.Routes["GET /api/account/me"] = hit => hit.User switch
        {
            // The account, but nothing about what it may do: unknown.
            "bare_user" => (200, "{\"username\":\"bare_user\",\"role\":\"user\"}"),
            // A Reclaimerr administrator may request whatever the list says, so its absence does not matter.
            "boss_user" => (200, "{\"username\":\"boss_user\",\"role\":\"admin\"}"),
            // The list is there and lacks it: that is a no.
            _ => (200, "{\"username\":\"none_user\",\"role\":\"user\",\"permissions\":[\"manage_requests\"]}"),
        };
        var (actions, _) = Setup(server);
        var result = await actions.AuditUsersAsync(Config, new List<(Guid, string, bool)> { (bare, "Bare", false), (boss, "Boss", false), (none, "None", false) }, CancellationToken.None);

        IReadOnlyList<string> Issues(string name) => result.Users.Single(u => u.JellyfinUsername == name).Issues;
        Assert.Equal("Could not check the Reclaimerr account bare_user (Reclaimerr's answer did not list its permissions).", Assert.Single(Issues("Bare")));
        Assert.Empty(Issues("Boss"));
        Assert.Equal("The Reclaimerr account none_user lacks the Request permission, so Request removal is refused.", Assert.Single(Issues("None")));
        Assert.Empty(result.Issues);
    }

    [Fact]
    public async Task An_answer_that_is_not_the_account_asked_for_is_never_read_as_its_permissions()
    {
        var swapped = Guid.NewGuid(); var empty = Guid.NewGuid(); var last = Guid.NewGuid();
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1", "{\"granted_scopes\":[\"candidates:manage\",\"scheduled_deletions:manage\",\"delete_requests:manage\",\"media:read\",\"users:manage\"]}");
        server.Answer("GET /api/v1/users?limit=1000&offset=0", AuditUsers(("empty_user", empty, true), ("last_user", last, true), ("swapped_user", swapped, true)));
        server.Routes["GET /api/account/me"] = hit => hit.User switch
        {
            // An empty success (the plugin reads it as {}): nothing is known about the account, which is not "no permission".
            "empty_user" => (200, string.Empty),
            // Reclaimerr resolved another account than the one named (it trims the name it is sent), one that may request.
            "swapped_user" => (200, "{\"username\":\"someone_else\",\"role\":\"admin\",\"permissions\":[\"request\"]}"),
            _ => (401, "{\"detail\":\"Not authenticated\"}"),
        };
        var (actions, _) = Setup(server);
        var users = new List<(Guid, string, bool)> { (empty, "A-Empty", false), (swapped, "B-Swapped", false), (last, "C-Last", false) };
        var result = await actions.AuditUsersAsync(Config, users, CancellationToken.None);

        IReadOnlyList<string> Issues(string name) => result.Users.Single(u => u.JellyfinUsername == name).Issues;
        Assert.Equal("Could not check the Reclaimerr account empty_user (Reclaimerr's answer was not an account).", Assert.Single(Issues("A-Empty")));
        Assert.Equal("Reclaimerr signed in as someone_else instead of the linked account swapped_user: a request of theirs that Reclaimerr accepts would be filed as someone_else.", Assert.Single(Issues("B-Swapped")));
        // Reclaimerr signed someone in for B, so C's plain refusal is C's own; the empty answer for A alone would not have shown that.
        Assert.Contains("but it refused the account last_user", Assert.Single(Issues("C-Last")));
        Assert.Empty(result.Issues);
        Assert.DoesNotContain(server.Seen, s => s.User == ReclaimerrActions.NoAccountName);

        // An answer that is not an account does not show Reclaimerr trusts this server: the plain refusal after it has the server asked
        // about, and with that refused too the check stops.
        // The same for an account with an empty name: it is nobody's, so it is neither "another account" nor a sign of trust.
        server.Routes["GET /api/account/me"] = hit => hit.User == "empty_user" ? (200, "{\"username\":\" \",\"role\":\"admin\"}") : (401, "{\"detail\":\"Not authenticated\"}");
        var again = await actions.AuditUsersAsync(Config, users, CancellationToken.None);
        Assert.Contains("FORWARD_AUTH_ENABLED", Assert.Single(again.Issues));
        Assert.Contains(server.Seen, s => s.User == ReclaimerrActions.NoAccountName);
        Assert.Contains("was not an account", Assert.Single(again.Users.Single(u => u.JellyfinUsername == "A-Empty").Issues));
        Assert.False(again.Users.Single(u => u.JellyfinUsername == "B-Swapped").Checked);
        Assert.False(again.Users.Single(u => u.JellyfinUsername == "C-Last").Checked);
    }

    [Theory]
    [InlineData("{\"detail\":\"Trusted proxy supplied multiple username headers\"}", "HTTP 401: Trusted proxy supplied multiple username headers")]
    [InlineData("{\"detail\":\"Session has expired\"}", "HTTP 401: Session has expired")]
    [InlineData("{}", "HTTP 401)")]
    [InlineData("<html>401 Authorization Required</html>", "HTTP 401)")]
    public async Task A_401_with_any_other_reason_or_none_still_counts_as_refusing_this_server(string body, string said)
    {
        // Only Reclaimerr's two reasons about the named account are that user's own; anything else is said once and stops the check, as before.
        var a = Guid.NewGuid(); var b = Guid.NewGuid(); var c = Guid.NewGuid();
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1", "{\"granted_scopes\":[\"candidates:manage\",\"scheduled_deletions:manage\",\"delete_requests:manage\",\"media:read\",\"users:manage\"]}");
        server.Answer("GET /api/v1/users?limit=1000&offset=0", AuditUsers(("a_user", a, true), ("b_user", b, true), ("c_user", c, true)));
        server.Answer("GET /api/account/me", body, 401);
        var (actions, _) = Setup(server);
        var result = await actions.AuditUsersAsync(Config, new List<(Guid, string, bool)> { (a, "A", false), (b, "B", false), (c, "C", false) }, CancellationToken.None);

        var setup = Assert.Single(result.Issues);
        Assert.Contains("FORWARD_AUTH_ENABLED", setup);
        Assert.Contains(said, setup);
        Assert.DoesNotContain("a_user", setup);
        // What to look for in Reclaimerr's log is only said for its plain "Not authenticated", where it is known to hold. Without
        // that answer (something in between may be the one answering), the issue says what was seen, not that everyone is refused.
        Assert.DoesNotContain("untrusted peer", setup);
        Assert.DoesNotContain("whoever is named", setup);
        Assert.DoesNotContain("fails for everyone", setup);
        Assert.Contains("for an account and for a name no account can have alike", setup);
        Assert.Contains("no user's Request permission was checked", setup);
        Assert.Equal(new[] { "a_user", ReclaimerrActions.NoAccountName }, server.Seen.Where(s => s.Path == "/api/account/me").Select(s => s.User));
        Assert.All(result.Users, u => Assert.False(u.Checked));
        Assert.All(result.Users, u => Assert.Empty(u.Issues));
    }

    [Fact]
    public async Task Two_refusals_that_differ_are_each_quoted_as_they_came()
    {
        // The account gets Reclaimerr's plain refusal, the name no account can have a 401 without a reason (something in between
        // answered it): the issue does not put Reclaimerr's words on the second answer, and does not say everyone is refused.
        var a = Guid.NewGuid();
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1", "{\"granted_scopes\":[\"candidates:manage\",\"scheduled_deletions:manage\",\"delete_requests:manage\",\"media:read\",\"users:manage\"]}");
        server.Answer("GET /api/v1/users?limit=1000&offset=0", AuditUsers(("a_user", a, true)));
        server.Routes["GET /api/account/me"] = hit => hit.User == ReclaimerrActions.NoAccountName ? (401, string.Empty) : (401, "{\"detail\":\"Not authenticated\"}");
        var (actions, _) = Setup(server);
        var result = await actions.AuditUsersAsync(Config, new List<(Guid, string, bool)> { (a, "A", false) }, CancellationToken.None);

        var setup = Assert.Single(result.Issues);
        Assert.Contains("refused for an account (HTTP 401: Not authenticated) and for a name no account can have (HTTP 401), so no user's Request permission was checked", setup);
        Assert.DoesNotContain("alike", setup);
        Assert.DoesNotContain("fails for everyone", setup);
        Assert.False(Assert.Single(result.Users).Checked);
    }

    [Theory]
    [InlineData("Trusted proxy user is not configured", true)]
    [InlineData("Trusted proxy supplied an invalid username", true)]
    [InlineData("Trusted proxy supplied multiple username headers", false)]
    [InlineData("Not authenticated", false)]
    [InlineData("trusted proxy user is not configured", false)]
    [InlineData("Trusted proxy user is not configured, sorry", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void Only_Reclaimerrs_two_reasons_about_the_named_account_count_as_refusing_that_account_alone(string? reason, bool accountOnly)
        => Assert.Equal(accountOnly, ReclaimerrActions.RefusedForAccountOnly(reason));

    [Fact]
    public async Task Importing_carries_on_when_another_Jellyfin_server_Reclaimerr_knows_is_down()
    {
        var sam = Guid.NewGuid();
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1/users/import-from-media-server/providers", "[{\"service_config_id\":1,\"service_type\":\"jellyfin\",\"name\":\"Down\"},{\"service_config_id\":2,\"service_type\":\"jellyfin\",\"name\":\"This one\"}]");
        server.Routes["POST /api/v1/users/import-from-media-server?preview=true"] = hit => JsonDocument.Parse(hit.Body).RootElement.GetProperty("service_config_id").GetInt32() == 2
            ? (200, "{\"rows\":[{\"source_user_id\":\"" + sam.ToString("N") + "\",\"status\":\"ready_to_create\",\"revision\":\"r\"}]}")
            : (502, "{\"detail\":\"Jellyfin unreachable\"}");
        server.Answer("POST /api/v1/users/import-from-media-server?preview=false", "{\"rows\":[{\"source_user_id\":\"" + sam.ToString("N") + "\",\"status\":\"created\"}]}");
        server.Answer("GET /api/v1/users?limit=1000&offset=0", "[]");
        var (actions, _) = Setup(server);
        var result = await actions.ImportUsersAsync(Config, new Dictionary<Guid, string> { [sam] = "Sam" }, new[] { "request" }, new[] { "requests" }, CancellationToken.None);
        Assert.Equal(new[] { "Sam" }, result.Created);
    }

    [Fact]
    public async Task Importing_without_a_Reclaimerr_server_holding_this_servers_users_changes_nothing()
    {
        using var server = new Reclaimerr();
        server.Answer("GET /api/v1/users/import-from-media-server/providers", "[{\"service_config_id\":1,\"service_type\":\"jellyfin\",\"name\":\"Other\"}]");
        server.Answer("POST /api/v1/users/import-from-media-server?preview=true", "{\"rows\":[{\"source_user_id\":\"" + Guid.NewGuid().ToString("N") + "\",\"status\":\"ready_to_create\"}]}");
        var (actions, _) = Setup(server);
        var ex = await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.ImportUsersAsync(Config, new Dictionary<Guid, string> { [Guid.NewGuid()] = "Sam" }, new[] { "request" }, new[] { "requests" }, CancellationToken.None));
        Assert.Contains("no Jellyfin server", ex.Message);
        Assert.DoesNotContain(server.Seen, s => s.Path.EndsWith("preview=false"));
        await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.ImportUsersAsync(Config, new Dictionary<Guid, string>(), new[] { "request" }, Array.Empty<string>(), CancellationToken.None));
    }

    // ----- Reclaimerr 0.6.25: a request filed through the token, holds and recent removals -----

    private static string Scopes(params string[] granted) => "{\"api_version\":\"v1\",\"resources\":{},\"granted_scopes\":[" + string.Join(",", granted.Select(g => "\"" + g + "\"")) + "]}";

    [Fact]
    public async Task On_0_6_25_with_the_create_scope_a_request_is_filed_through_the_token_for_the_linked_Jellyfin_user_with_no_sign_in()
    {
        var movie = Add(new Movie { Name = "Film" }, tmdb: "550");
        var sam = Guid.NewGuid();
        using var server = new Reclaimerr { Version = "0.6.25" };
        server.Answer("GET /api/v1", Scopes("media:read", "delete_requests:read", "delete_requests:create"));
        server.Answer("GET /api/v1/movies?tmdb_id=550&per_page=5", Movies(42, (70, movie.Id)));
        server.Answer("GET /api/v1/delete-requests?status=pending&per_page=200&page=1", Page());
        server.Answer("POST /api/v1/delete-requests", "{\"id\":9,\"status\":\"pending\"}", 201);
        var (actions, _) = Setup(server);

        var (_, existing) = await actions.RequestRemovalAsync(movie, sam, "Sam", "  not my taste ", Config, CancellationToken.None);
        Assert.Null(existing);
        var post = Assert.Single(server.Calls("POST"));
        Assert.Equal(("/api/v1/delete-requests", "Bearer rcl_token", (string?)null), (post.Path, post.Bearer, post.User));
        var body = JsonDocument.Parse(post.Body).RootElement;
        Assert.Equal(("movie", 42, "not my taste"), (body.GetProperty("media_type").GetString(), body.GetProperty("media_id").GetInt32(), body.GetProperty("reason").GetString()));
        var requester = body.GetProperty("requester");
        Assert.Equal(("jellyfin", sam.ToString("N")), (requester.GetProperty("source_service").GetString(), requester.GetProperty("source_user_id").GetString()));
        // No account lookup and no trusted-proxy sign-in: the link is Reclaimerr's to resolve.
        Assert.DoesNotContain(server.Seen, s => s.Path.StartsWith("/api/v1/users", StringComparison.Ordinal) || s.Path.StartsWith("/api/account", StringComparison.Ordinal) || s.User != null);
    }

    [Theory]
    [InlineData("0.6.25", "delete_requests:read")]
    [InlineData("0.6.24", "delete_requests:create")]
    public async Task Without_the_create_scope_or_on_an_older_Reclaimerr_a_request_still_signs_in_as_the_linked_account(string version, string scope)
    {
        var movie = Add(new Movie { Name = "Film" }, tmdb: "550");
        var sam = Guid.NewGuid();
        using var server = new Reclaimerr { Version = version };
        server.Answer("GET /api/v1", Scopes("media:read", scope));
        server.Answer("GET /api/v1/movies?tmdb_id=550&per_page=5", Movies(42, (70, movie.Id)));
        server.Answer("GET /api/v1/users?limit=1000&offset=0", Users(("sam_user", sam, true)));
        server.Answer("GET /api/v1/delete-requests?status=pending&per_page=200&page=1", Page());
        server.Answer("POST /api/delete-requests", "{\"id\":9}", 201);
        var (actions, _) = Setup(server);

        await actions.RequestRemovalAsync(movie, sam, "Sam", null, Config, CancellationToken.None);
        var post = Assert.Single(server.Calls("POST"));
        Assert.Equal(("/api/delete-requests", "sam_user", (string?)null), (post.Path, post.User, post.Bearer));
    }

    [Fact]
    public async Task When_the_scopes_cannot_be_read_the_request_fails_with_that_error_instead_of_signing_in_as_if_the_scope_were_missing()
    {
        var movie = Add(new Movie { Name = "Film" }, tmdb: "550");
        var sam = Guid.NewGuid();
        using var server = new Reclaimerr { Version = "0.6.25" };
        server.Answer("GET /api/v1", "{\"detail\":\"nope\"}", 500);
        server.Answer("GET /api/v1/movies?tmdb_id=550&per_page=5", Movies(42, (70, movie.Id)));
        server.Answer("GET /api/v1/users?limit=1000&offset=0", Users(("sam_user", sam, true)));
        server.Answer("GET /api/v1/delete-requests?status=pending&per_page=200&page=1", Page());
        var (actions, _) = Setup(server);

        await Assert.ThrowsAsync<MaintainerrHttp.MaintainerrException>(() => actions.RequestRemovalAsync(movie, sam, "Sam", null, Config, CancellationToken.None));
        Assert.Empty(server.Calls("POST"));
    }

    [Fact]
    public async Task A_user_linked_to_an_active_and_a_disabled_account_is_filed_through_the_sign_in_as_the_active_one_when_the_token_route_cannot_tell()
    {
        var movie = Add(new Movie { Name = "Film" }, tmdb: "550");
        var sam = Guid.NewGuid();
        using var server = new Reclaimerr { Version = "0.6.25" };
        server.Answer("GET /api/v1", Scopes("media:read", "delete_requests:read", "delete_requests:create"));
        server.Answer("GET /api/v1/movies?tmdb_id=550&per_page=5", Movies(42, (70, movie.Id)));
        server.Answer("GET /api/v1/users?limit=1000&offset=0", Users(("sam_user", sam, true), ("sam_old", sam, false)));
        server.Answer("GET /api/v1/delete-requests?status=pending&per_page=200&page=1", Page());
        server.Answer("POST /api/v1/delete-requests", "{\"detail\":\"This media identity matches several users\"}", 409);
        server.Answer("POST /api/delete-requests", "{\"id\":9}", 201);
        var (actions, _) = Setup(server);

        await actions.RequestRemovalAsync(movie, sam, "Sam", null, Config, CancellationToken.None);
        var posts = server.Calls("POST");
        Assert.Equal(new[] { "/api/v1/delete-requests", "/api/delete-requests" }, posts.Select(p => p.Path));
        Assert.Equal("sam_user", posts[1].User);
    }

    [Fact]
    public async Task A_token_that_lost_the_create_scope_is_told_so_and_reads_its_scopes_again_next_time()
    {
        var movie = Add(new Movie { Name = "Film" }, tmdb: "550");
        var sam = Guid.NewGuid();
        using var server = new Reclaimerr { Version = "0.6.25" };
        var scopes = Scopes("media:read", "delete_requests:read", "delete_requests:create");
        server.Routes["GET /api/v1"] = _ => (200, scopes);
        server.Answer("GET /api/v1/movies?tmdb_id=550&per_page=5", Movies(42, (70, movie.Id)));
        server.Answer("GET /api/v1/users?limit=1000&offset=0", Users(("sam_user", sam, true)));
        server.Answer("GET /api/v1/delete-requests?status=pending&per_page=200&page=1", Page());
        server.Answer("POST /api/v1/delete-requests", "{\"detail\":\"API token requires the delete_requests:create scope\"}", 403);
        server.Answer("POST /api/delete-requests", "{\"id\":9}", 201);
        var (actions, _) = Setup(server);

        var ex = await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.RequestRemovalAsync(movie, sam, "Sam", null, Config, CancellationToken.None));
        Assert.Contains("delete_requests:create scope", ex.Message);
        // The administrator took the scope away: the next request reads the scopes again and signs in instead.
        scopes = Scopes("media:read", "delete_requests:read");
        await actions.RequestRemovalAsync(movie, sam, "Sam", null, Config, CancellationToken.None);
        Assert.Equal("/api/delete-requests", server.Calls("POST").Last().Path);
    }

    [Theory]
    [InlineData(404, "No user is linked to this media identity", "no Reclaimerr account")]
    [InlineData(409, "This item has several versions; choose one", "several versions")]
    [InlineData(403, "User account is disabled", "User account is disabled")]
    [InlineData(400, "Media is protected", "Media is protected")]
    public async Task A_refused_token_request_says_why_in_the_users_terms(int status, string reason, string expected)
    {
        var movie = Add(new Movie { Name = "Film" }, tmdb: "550");
        var sam = Guid.NewGuid();
        using var server = new Reclaimerr { Version = "0.6.25" };
        server.Answer("GET /api/v1", Scopes("media:read", "delete_requests:read", "delete_requests:create"));
        server.Answer("GET /api/v1/movies?tmdb_id=550&per_page=5", Movies(42, (70, movie.Id)));
        server.Answer("GET /api/v1/delete-requests?status=pending&per_page=200&page=1", Page());
        server.Answer("POST /api/v1/delete-requests", "{\"detail\":\"" + reason + "\"}", status);
        var (actions, _) = Setup(server);

        var ex = await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => actions.RequestRemovalAsync(movie, sam, "Sam", null, Config, CancellationToken.None));
        Assert.Contains(expected, ex.Message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task The_audit_skips_the_sign_in_checks_when_requests_go_through_the_token_and_asks_for_the_scope_when_they_could()
    {
        var ok = Guid.NewGuid(); var unlinked = Guid.NewGuid();
        var users = new List<(Guid, string, bool)> { (ok, "Ok", false), (unlinked, "Nobody", false) };
        using (var server = new Reclaimerr { Version = "0.6.25" })
        {
            server.Answer("GET /api/v1", Scopes("candidates:manage", "scheduled_deletions:manage", "delete_requests:manage", "media:read", "users:manage", "delete_requests:create"));
            server.Answer("GET /api/v1/users?limit=1000&offset=0", AuditUsers(("ok_user", ok, true)));
            var (actions, _) = Setup(server);
            var result = await actions.AuditUsersAsync(Config, users, CancellationToken.None);
            // One note (not a setup warning) says what is not checked on this path.
            Assert.Empty(result.Issues);
            Assert.Contains("goes through the API token", Assert.Single(result.Notes!));
            Assert.Empty(result.Users.Single(u => u.JellyfinUsername == "Ok").Issues);
            Assert.Contains("No Reclaimerr account", Assert.Single(result.Users.Single(u => u.JellyfinUsername == "Nobody").Issues));
            Assert.DoesNotContain(server.Seen, s => s.Path.StartsWith("/api/account", StringComparison.Ordinal));
        }

        using (var server = new Reclaimerr { Version = "0.6.25" })
        {
            server.Answer("GET /api/v1", Scopes("candidates:manage", "scheduled_deletions:manage", "delete_requests:manage", "media:read", "users:manage"));
            server.Answer("GET /api/v1/users?limit=1000&offset=0", AuditUsers(("ok_user", ok, true)));
            server.Answer("GET /api/account/me", "{\"username\":\"ok_user\",\"role\":\"user\",\"permissions\":[\"request\"]}");
            var (actions, _) = Setup(server);
            var result = await actions.AuditUsersAsync(Config, users, CancellationToken.None);
            Assert.Contains("lacks delete_requests:create", Assert.Single(result.Issues));
            Assert.Contains(server.Seen, s => s.Path == "/api/account/me");
        }
    }

    private ReclaimerrOverview Overview(Reclaimerr server)
    {
        Setup(server);
        var services = new ServiceCollection();
        LeavingSoonService.AddHttpClient(services);
        var clients = services.BuildServiceProvider().GetRequiredService<IHttpClientFactory>();
        var leaving = new LeavingSoonService(clients, Path.Combine(_f.Core.Root, "leaving-soon.json"), null, _f.Core.Logger);
        return new ReclaimerrOverview(clients, leaving, _f.Core.Logger) { Timeout = Until.Hang, Now = () => Fixed };
    }

    private const string Held = "{\"id\":7,\"media_type\":\"series\",\"scope\":\"season\",\"season_number\":2,\"title\":\"Show\",\"year\":2020,\"size_bytes\":5,\"auto_delete_state\":\"blocked\",\"auto_delete_eligible_at\":\"2026-11-01T00:00:00Z\","
        + "\"auto_delete_blockers\":[{\"code\":\"active_protection\",\"scope\":\"season\",\"season_number\":2},{\"code\":\"something_new\"}]}";

    [Fact]
    public async Task Holds_list_blocked_candidates_with_their_reasons_and_blocked_or_failed_schedules_with_the_Jellyfin_item()
    {
        var item = Guid.NewGuid();
        using var server = new Reclaimerr { Version = "0.6.25" };
        server.Answer("GET /api/v1/candidates?auto_delete_state=blocked&per_page=200&page=1", Page(Held, Held.Replace("\"blocked\"", "\"scheduled\"")));
        var schedule = (string state, int id) => "{\"id\":" + id + ",\"scheduled_at\":\"2026-11-02T00:00:00Z\",\"state\":\"" + state + "\",\"last_error\":\"The user who scheduled this deletion no longer exists\","
            + "\"target\":{\"media_type\":\"movie\",\"media_id\":3,\"media_server_items\":[" + Jf(item) + "],\"scope\":\"movie\",\"title\":\"Film\",\"year\":2026,\"estimated_space_bytes\":99}}";
        server.Answer("GET /api/v1/scheduled-deletions?per_page=200&page=1", Page(schedule("blocked", 11), schedule("failed", 12), schedule("scheduled", 13), schedule("completed", 14)));
        var overview = Overview(server);
        var problems = new List<string>();

        var held = await overview.HeldAsync(Config, problems, CancellationToken.None);

        Assert.Empty(problems);
        Assert.Equal(new[] { "candidate", "schedule", "schedule" }, held.Select(h => h.Kind));
        var candidate = held[0];
        Assert.Equal((7, "Show", "season", 2, "blocked"), (candidate.Id, candidate.Title, candidate.Scope, candidate.SeasonNumber, candidate.State));
        Assert.Equal(new[] { "active_protection", "something_new" }, candidate.Reasons.Select(r => r.Code));
        Assert.Equal(2, candidate.Reasons[0].SeasonNumber);
        Assert.Equal(new[] { "blocked", "failed" }, held.Skip(1).Select(h => h.State));
        Assert.Equal("The user who scheduled this deletion no longer exists", held[1].Error);
        Assert.Equal(99L, held[1].Size);
        Assert.Equal(new[] { item }, held[1].ItemIds.ToArray());
    }

    [Fact]
    public async Task A_list_the_token_may_not_read_is_reported_and_does_not_hide_the_other()
    {
        using var server = new Reclaimerr { Version = "0.6.25" };
        server.Answer("GET /api/v1/candidates?auto_delete_state=blocked&per_page=200&page=1", "{\"detail\":\"API token requires the candidates:read scope\"}", 403);
        server.Answer("GET /api/v1/scheduled-deletions?per_page=200&page=1", Page());
        var overview = Overview(server);
        var problems = new List<string>();
        var held = await overview.HeldAsync(Config, problems, CancellationToken.None);
        Assert.Empty(held);
        Assert.Contains("candidates:read", Assert.Single(problems));
        // A partial answer is not kept: the next look asks again.
        await overview.HeldAsync(Config, new List<string>(), CancellationToken.None);
        Assert.Equal(2, server.Calls("GET").Count(c => c.Path.StartsWith("/api/v1/candidates", StringComparison.Ordinal)));
    }

    [Fact]
    public async Task Recent_removals_are_read_to_the_end_of_the_event_feed_listed_newest_first_and_a_title_removed_per_file_is_listed_once()
    {
        using var server = new Reclaimerr { Version = "0.6.25" };
        // Reclaimerr's file events: actor "system" whoever started the removal, no size, the title and numbers in the payload and its candidate block.
        string Event(string id, string type, string at, string title, int? season = null)
            => "{\"id\":\"" + id + "\",\"type\":\"" + type + "\",\"occurred_at\":\"" + at + "\",\"actor\":{\"type\":\"system\",\"id\":null},\"payload\":{\"action\":\"deleted\",\"media_type\":\"movie\",\"title\":\"" + title + "\",\"season_number\":" + (season?.ToString() ?? "null")
                + ",\"candidate\":{\"media_type\":\"movie\",\"title\":\"" + title + "\",\"season_number\":" + (season?.ToString() ?? "null") + "},\"path\":\"/m/x.mkv\"}}";
        const string since = "occurred_after=2026-10-21T12%3A00%3A00Z";
        server.Answer("GET /api/v1/events?limit=200&event_type=candidate.deleted&" + since,
            "{\"items\":[" + Event("a", "candidate.deleted", "2026-11-01T00:00:00+00:00", "Old") + "],\"next_cursor\":\"a\",\"has_more\":true}");
        server.Answer("GET /api/v1/events?limit=200&event_type=candidate.deleted&" + since + "&cursor=a",
            "{\"items\":[" + Event("b", "candidate.deleted", "2026-11-15T00:00:00+00:00", "Newer") + "," + Event("b2", "candidate.deleted", "2026-11-15T00:00:02+00:00", "Newer") + "],\"next_cursor\":\"b\",\"has_more\":false}");
        server.Answer("GET /api/v1/events?limit=200&event_type=candidate.moved&" + since,
            "{\"items\":[" + Event("c", "candidate.moved", "2026-11-10T00:00:00+00:00", "Moved one", 2) + "],\"next_cursor\":null,\"has_more\":false}");
        var overview = Overview(server);

        var removed = await overview.RemovedAsync(Config, CancellationToken.None);

        Assert.Equal(new[] { "Newer", "Moved one", "Old" }, removed.Select(r => r.Title));
        Assert.Equal(new[] { "deleted", "moved", "deleted" }, removed.Select(r => r.Action));
        Assert.Equal(2, removed[1].SeasonNumber);
    }

    [Fact]
    public async Task A_read_that_started_before_a_fresh_one_is_asked_for_is_not_kept()
    {
        using var server = new Reclaimerr { Version = "0.6.25" };
        var release = new TaskCompletionSource();
        var entered = new TaskCompletionSource();
        server.Routes["GET /api/v1/candidates?auto_delete_state=blocked&per_page=200&page=1"] = _ => { entered.TrySetResult(); release.Task.Wait(); return (200, Page(Held)); };
        server.Answer("GET /api/v1/scheduled-deletions?per_page=200&page=1", Page());
        var overview = Overview(server);

        var slow = overview.HeldAsync(Config, new List<string>(), CancellationToken.None);
        await entered.Task;
        overview.Forget();
        release.SetResult();
        await slow;
        // The answer that was in flight when Forget ran is not served as current: the next look reads again.
        server.Routes["GET /api/v1/candidates?auto_delete_state=blocked&per_page=200&page=1"] = _ => (200, Page());
        Assert.Empty((await overview.HeldAsync(Config, new List<string>(), CancellationToken.None)));
    }

    [Fact]
    public void Event_rows_without_a_title_or_of_another_kind_are_skipped_and_the_candidate_block_is_read_too()
    {
        var rows = JsonDocument.Parse("[{\"id\":\"x\",\"type\":\"candidate.deleted\",\"occurred_at\":\"2026-11-01T00:00:00Z\",\"actor\":{\"type\":\"system\"},\"payload\":{\"candidate\":{\"title\":\"Nested\",\"media_type\":\"series\",\"season_number\":3}}},"
            + "{\"id\":\"y\",\"type\":\"candidate.unmonitored\",\"occurred_at\":\"2026-11-01T00:00:00Z\",\"actor\":{\"type\":\"system\"},\"payload\":{\"title\":\"Other\"}},"
            + "{\"id\":\"z\",\"type\":\"candidate.deleted\",\"occurred_at\":\"2026-11-01T00:00:00Z\",\"actor\":{\"type\":\"system\"},\"payload\":{}}]").RootElement.EnumerateArray();
        var parsed = ReclaimerrOverview.ParseRemoved(rows);
        var one = Assert.Single(parsed);
        Assert.Equal(("Nested", "series", 3), (one.Title, one.MediaType, one.SeasonNumber));
    }

    [Fact]
    public void Two_titles_with_one_name_are_kept_apart_and_the_files_of_one_are_told_together_unless_asked_for()
    {
        var rows = JsonDocument.Parse("[{\"id\":\"a\",\"type\":\"candidate.deleted\",\"occurred_at\":\"2026-11-01T00:00:00Z\",\"actor\":{\"type\":\"system\"},\"payload\":{\"title\":\"Dune\",\"media_type\":\"movie\",\"tmdb_id\":841}},"
            + "{\"id\":\"b\",\"type\":\"candidate.deleted\",\"occurred_at\":\"2026-11-01T00:01:00Z\",\"actor\":{\"type\":\"system\"},\"payload\":{\"title\":\"Dune\",\"media_type\":\"movie\",\"tmdb_id\":438631,\"movie_version_id\":7}},"
            + "{\"id\":\"c\",\"type\":\"candidate.deleted\",\"occurred_at\":\"2026-11-01T00:02:00Z\",\"actor\":{\"type\":\"system\"},\"payload\":{\"title\":\"Dune\",\"media_type\":\"movie\",\"tmdb_id\":438631,\"movie_version_id\":8}}]").RootElement.EnumerateArray();
        var removed = ReclaimerrOverview.ParseRemoved(rows);
        Assert.Equal(["c", "a"], ReclaimerrOverview.Distinct(removed, _ => null).Select(r => r.Id));
        Assert.Equal(["c", "b", "a"], ReclaimerrOverview.Distinct(removed, r => r.FileId).Select(r => r.Id));
    }
}
