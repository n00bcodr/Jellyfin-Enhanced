using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using Moq;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// Answers of Reclaimerr and Maintainerr that are not what was asked for: the admin is told which tool answered
/// what, and one entry with an id that is no number is skipped instead of failing the whole read.
/// </summary>
[Collection("Plugin singleton")]
public sealed class IntegrationRemovalToolAnswersTests : IDisposable
{
    private readonly ApiPluginFixture _f = new();
    private readonly Mock<ILibraryManager> _library = new();
    private readonly ILibraryManager? _previousLibrary = BaseItem.LibraryManager;
    private readonly Movie _movie = new() { Id = Guid.NewGuid(), Name = "Film" };
    /// <summary>Answers by "METHOD path" (query included); anything else is <c>{}</c>.</summary>
    private readonly Dictionary<string, string> _answers = new(StringComparer.Ordinal);
    private readonly List<(string Route, string Body)> _seen = new();
    private readonly IntegrationTransport _transport;

    public IntegrationRemovalToolAnswersTests()
    {
        BaseItem.LibraryManager = _library.Object;
        _movie.SetProviderId(MetadataProvider.Tmdb, "550");
        _library.Setup(l => l.GetItemById(_movie.Id)).Returns(_movie);
        _library.Setup(l => l.GetItemById<BaseItem>(_movie.Id)).Returns(_movie);
        _transport = new IntegrationTransport(async (request, token) =>
        {
            var route = request.Method + " " + request.RequestUri!.PathAndQuery;
            lock (_seen) _seen.Add((route, request.Content == null ? "" : request.Content.ReadAsStringAsync(token).GetAwaiter().GetResult()));
            await Task.CompletedTask;
            return IntegrationTransport.Response(route == "GET /openapi.json" ? "{\"info\":{\"title\":\"reclaimerr API\",\"version\":\"0.6.15\"}}" : _answers.GetValueOrDefault(route, "{}"));
        });
        ReclaimerrApi.ForgetVersions();
        var config = _f.Plugin.Configuration;
        config.ReclaimerrEnabled = true;
        config.LeavingSoonMaintainerrActions = true;
        config.ReclaimerrUrl = "http://127.0.0.1:5000";
        config.ReclaimerrToken = "rcl_token";
    }

    public void Dispose()
    {
        ReclaimerrApi.ForgetVersions();
        BaseItem.LibraryManager = _previousLibrary!;
        _transport.Dispose();
        _f.Dispose();
    }

    private LeavingSoonService Leaving() => new(_transport, Path.Combine(_f.Core.Root, "leaving-soon.json"), _library.Object, _f.Core.Logger) { Timeout = Until.Hang };

    private ReclaimerrActions Actions() => new(_transport, Leaving(),
        new TagCacheService(_library.Object, _f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), _f.Core.Logger, new MatroskaLanguageCache(_f.Core.Paths.Object, _f.Core.Logger)), _f.Core.Logger) { Timeout = Until.Hang };

    private const string LeavingPage = "GET /api/v1/leaving-soon?per_page=200&page=1";

    [Theory]
    [InlineData("<html>login</html>")]
    [InlineData("[]")]
    [InlineData("{\"detail\":\"moved\"}")]
    public async Task AReclaimerrAnswerThatIsNotOneIsNamedAsReclaimerrs(string body)
    {
        _answers[LeavingPage] = body;
        var leaving = Leaving();
        await leaving.RefreshAsync(_f.Plugin.Configuration, true, CancellationToken.None);
        Assert.Equal("not a Reclaimerr answer", leaving.Status(_f.Plugin.Configuration).LastError);
    }

    [Fact]
    public async Task AMaintainerrAnswerThatIsNotOneIsNamedAsMaintainerrs()
    {
        var config = _f.Plugin.Configuration;
        config.ReclaimerrEnabled = false;
        config.LeavingSoonMaintainerrEnabled = true;
        config.LeavingSoonMaintainerrUrl = "http://127.0.0.1:6246";
        _answers["GET /api/rules"] = "<html>login</html>";
        var error = await Assert.ThrowsAnyAsync<JsonException>(() => MaintainerrHttp.SendAsync(_transport, config, HttpMethod.Get, "http://127.0.0.1:6246/api/rules", null, Until.Hang, null, CancellationToken.None));
        Assert.Equal("not a Maintainerr answer", MaintainerrHttp.Describe(error));
        _answers["GET /api/collections"] = "<html>login</html>";
        var leaving = Leaving();
        await leaving.RefreshAsync(config, true, CancellationToken.None);
        Assert.Equal("not a Maintainerr collections answer", leaving.Status(config).LastError);
    }

    [Fact]
    public void ACollectionWhoseIdIsNoNumberIsSkippedAndTheOthersStay()
    {
        using var json = JsonDocument.Parse("[{\"id\":\"x-11\",\"title\":\"Odd\",\"type\":\"movie\"},{\"id\":7,\"title\":\"Leaving Soon\",\"type\":\"movie\"}]");
        Assert.Equal(7, Assert.Single(MaintainerrActions.ParseCollections(json.RootElement)).Id);
    }

    [Fact]
    public async Task APageCountThatIsNoNumberDoesNotFailTheLeavingSoonFeed()
    {
        _answers[LeavingPage] = "{\"items\":[{\"source\":\"candidate\",\"candidate_id\":4,\"scope\":\"movie\",\"state\":\"eligible\",\"delete_at\":\"" + DateTimeOffset.UtcNow.AddDays(9).ToString("yyyy-MM-dd'T'HH:mm:ss'Z'")
            + "\",\"media_server_items\":[{\"source_service\":\"jellyfin\",\"source_item_id\":\"" + _movie.Id.ToString("N") + "\"}]}],\"total_pages\":\"1\"}";
        var leaving = Leaving();
        await leaving.RefreshAsync(_f.Plugin.Configuration, true, CancellationToken.None);
        Assert.Null(leaving.Status(_f.Plugin.Configuration).LastError);
        Assert.NotNull(leaving.Get(_movie.Id, _f.Plugin.Configuration));
    }

    /// <summary>
    /// A version whose id is no number cannot be scheduled, but it is a copy all the same: the movie is never
    /// scheduled whole on the strength of the one that can be read.
    /// </summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task AVersionWhoseIdIsNoNumberStillCountsAsACopy(bool heldHere)
    {
        var media = heldHere ? _movie.Id.ToString("N") : "9";
        _answers["GET /api/v1/movies?tmdb_id=550&per_page=5"] = "{\"items\":[{\"id\":42,\"tmdb_id\":550,\"versions\":[{\"id\":\"v-71\",\"path\":\"/m/4k.mkv\",\"service_media_id\":\"10\"},{\"id\":70,\"path\":\"/m/hd.mkv\",\"service_item_id\":\"" + media + "\",\"service_media_id\":\"" + media + "\"}]}]}";
        _answers[LeavingPage] = "{\"items\":[],\"total_pages\":1}";
        var mark = Actions().MarkAsync(_movie, _f.Plugin.Configuration, null, null, "admin", CancellationToken.None);
        if (!heldHere)
        {
            await Assert.ThrowsAsync<MaintainerrActions.ActionException>(() => mark);
            Assert.DoesNotContain(_seen, call => call.Route.StartsWith("POST", StringComparison.Ordinal));
            return;
        }

        await mark;
        using var body = JsonDocument.Parse(Assert.Single(_seen, call => call.Route == "POST /api/v1/scheduled-deletions").Body);
        Assert.Equal(70, body.RootElement.GetProperty("movie_version_id").GetInt32());
    }

    [Fact]
    public async Task AServerWhoseIdIsNoNumberDoesNotStopTheUserImport()
    {
        var sam = Guid.NewGuid();
        _answers["GET /api/v1/users/import-from-media-server/providers"] = "[{\"service_config_id\":\"a\",\"service_type\":\"jellyfin\"},{\"service_config_id\":2,\"service_type\":\"jellyfin\"}]";
        _answers["POST /api/v1/users/import-from-media-server?preview=true"] = "{\"rows\":[{\"source_user_id\":\"" + sam.ToString("N") + "\",\"status\":\"skipped\",\"message\":\"Identity is already linked; no changes\"}]}";
        _answers["GET /api/v1/users?limit=1000&offset=0"] = "[]";
        await Actions().ImportUsersAsync(_f.Plugin.Configuration, new Dictionary<Guid, string> { [sam] = "Sam" }, ["request"], ["requests"], CancellationToken.None);
        using var body = JsonDocument.Parse(Assert.Single(_seen, call => call.Route.EndsWith("preview=true", StringComparison.Ordinal)).Body);
        Assert.Equal(2, body.RootElement.GetProperty("service_config_id").GetInt32());
    }
}
