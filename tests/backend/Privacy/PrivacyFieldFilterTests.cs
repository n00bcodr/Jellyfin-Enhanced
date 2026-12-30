using System.Security.Claims;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Services;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Providers;
using MediaBrowser.Model.Querying;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using Microsoft.AspNetCore.Routing;
using Moq;

namespace JE.Tests;

[Collection("Plugin singleton")]
public class PrivacyFieldFilterTests
{
    private sealed class Fixture : IDisposable
    {
        public ApiPluginFixture Plugin { get; } = new();
        public Guid User { get; } = Guid.NewGuid();
        public Guid Series { get; } = Guid.NewGuid();
        public Mock<ILibraryManager> Library { get; } = new();
        public Mock<IUserManager> Users { get; } = new();
        public Mock<IUserDataManager> Data { get; } = new();
        private readonly SpoilerNextUnwatchedService next;
        private readonly SpoilerFieldStripFilter filter;
        public Fixture()
        {
            Plugin.Plugin.Configuration.SpoilerBlurEnabled = true;
            var identities = new RequestIdentityService(Mock.Of<ISessionManager>(), Users.Object,
                new SpoilerIdentityService(Users.Object, Plugin.Core.Logger), Plugin.Core.Logger);
            var resolver = new SpoilerUserResolver(Plugin.Core.Manager, Library.Object, Plugin.Core.Logger, identities);
            next = new SpoilerNextUnwatchedService(Library.Object, Users.Object, Data.Object, Plugin.Core.Logger);
            filter = new SpoilerFieldStripFilter(resolver, Library.Object, Users.Object, Data.Object, next);
            var state = new UserSpoilerBlur();
            state.Series[Series.ToString("N")] = new();
            Save(state);
        }
        // The production save path drops the resolver's cached state itself (see the test below).
        public void Save(UserSpoilerBlur state) => Plugin.Core.Manager.SaveUserConfiguration(User.ToString("N"), "spoilerblur.json", state);
        public BaseItemDto Episode(bool played = false) => new()
        {
            Id = Guid.NewGuid(), SeriesId = Series, Type = BaseItemKind.Episode,
            Name = "Secret ending", Overview = "Secret plot", OriginalTitle = "Secret original", Path = "/Secret.mkv",
            ParentIndexNumber = 2, IndexNumber = 3, UserData = new UserItemDataDto { Key = "test", Played = played },
            Tags = ["Secret tag"], CommunityRating = 9, CriticRating = 80, SortName = "Secret sort",
        };
        public async Task<object?> Invoke(object value, string controller = "Items", string action = "GetItems", Guid? user = null)
        {
            var http = new DefaultHttpContext();
            http.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", (user ?? User).ToString())], "Test"));
            var descriptor = new ActionDescriptor { RouteValues = new Dictionary<string, string?> { ["controller"] = controller, ["action"] = action } };
            var context = new ActionContext(http, new RouteData(), descriptor, new ModelStateDictionary());
            var result = new ObjectResult(value);
            var calls = 0;
            await filter.OnActionExecutionAsync(new ActionExecutingContext(context, [], new Dictionary<string, object?>(), this), () =>
            {
                calls++;
                return Task.FromResult(new ActionExecutedContext(context, [], this) { Result = result });
            });
            Assert.Equal(1, calls);
            return result.Value;
        }
        public void Dispose() { next.Dispose(); SpoilerUserResolver.InvalidateUser(User.ToString("N")); Plugin.Dispose(); }
    }

    [Fact]
    public async Task LazyLatestMediaIsMaterializedSoSerializationCannotRecreateUnstrippedItems()
    {
        using var f = new Fixture();
        var enumerations = 0;
        var lazy = Enumerable.Range(0, 2).Select(_ => { enumerations++; return f.Episode(); });
        var result = Assert.IsAssignableFrom<IEnumerable<BaseItemDto>>(await f.Invoke(lazy, "UserLibrary", "GetLatestMedia"));
        Assert.All(result, item => { Assert.Equal("Season 2, Episode 3", item.Name); Assert.NotEqual("Secret plot", item.Overview); Assert.Equal("/S02E03", item.Path); });
        Assert.All(result, item => Assert.Empty(item.Tags));
        Assert.Equal(2, enumerations);
    }

    [Fact]
    public async Task MixedQueryStripsOnlyGuardedUnwatchedItemsAndPreservesPagination()
    {
        using var f = new Fixture();
        var hidden = f.Episode(); var watched = f.Episode(true); var outside = f.Episode(); outside.SeriesId = Guid.NewGuid();
        var query = new QueryResult<BaseItemDto> { Items = [hidden, watched, outside], TotalRecordCount = 25, StartIndex = 4 };
        Assert.Same(query, await f.Invoke(query));
        Assert.Equal("Season 2, Episode 3", hidden.Name);
        Assert.Null(hidden.OriginalTitle); Assert.Null(hidden.SortName);
        Assert.Null(hidden.CommunityRating); Assert.Null(hidden.CriticRating);
        Assert.Equal("Secret ending", watched.Name); Assert.Equal("Secret plot", watched.Overview);
        Assert.Equal("Secret original", watched.OriginalTitle); Assert.Equal("Secret sort", watched.SortName);
        Assert.Equal(9, watched.CommunityRating); Assert.Equal(80, watched.CriticRating);
        Assert.Equal("Secret ending", outside.Name); Assert.Equal("Secret plot", outside.Overview);
        Assert.Equal(25, query.TotalRecordCount); Assert.Equal(4, query.StartIndex);
        var other = f.Episode(); await f.Invoke(other, user: Guid.NewGuid());
        Assert.Equal("Secret plot", other.Overview);
    }

    [Theory]
    [InlineData(null, null)][InlineData(2, null)][InlineData(null, 3)]
    public async Task AGuardedEpisodeWithoutANumberDoesNotKeepItsTitle(int? season, int? number)
    {
        using var f = new Fixture();
        var episode = f.Episode(); episode.ParentIndexNumber = season; episode.IndexNumber = number;
        var watched = f.Episode(true); watched.ParentIndexNumber = season; watched.IndexNumber = number;
        await f.Invoke(new QueryResult<BaseItemDto> { Items = [episode, watched], TotalRecordCount = 2 });
        Assert.Equal("Spoiler Guard activated", episode.Name);
        Assert.Null(episode.OriginalTitle); Assert.Null(episode.SortName);
        Assert.Equal("Secret ending", watched.Name);

        // The user's own opt-out still shows it.
        var state = new UserSpoilerBlur(); state.Series[f.Series.ToString("N")] = new(); state.Prefs.ReplaceEpisodeTitles = false;
        f.Save(state);
        var shown = f.Episode(); shown.ParentIndexNumber = season; shown.IndexNumber = number;
        await f.Invoke(shown);
        Assert.Equal("Secret ending", shown.Name);
    }

    [Fact]
    public void ASeasonWithoutANumberGetsThePlaceholder()
    {
        var config = new PluginConfiguration { SpoilerOverviewPlaceholder = "Hidden" };
        Assert.Equal("Hidden", SpoilerFieldStripFilter.HiddenSeasonName(config, null));
        Assert.Equal("Season 0", SpoilerFieldStripFilter.HiddenSeasonName(config, 0));
    }

    [Fact]
    public async Task HomeScreenSectionsRowsStripGuardedUnwatchedEpisodes()
    {
        using var f = new Fixture();
        var hidden = f.Episode(); var watched = f.Episode(true);
        var query = new QueryResult<BaseItemDto> { Items = [hidden, watched], TotalRecordCount = 2 };
        Assert.Same(query, await f.Invoke(query, "HomeScreen", "GetSectionContent"));
        Assert.Equal("Season 2, Episode 3", hidden.Name); Assert.NotEqual("Secret plot", hidden.Overview); Assert.Equal("/S02E03", hidden.Path);
        Assert.Equal("Secret ending", watched.Name); Assert.Equal("Secret plot", watched.Overview);
    }

    [Fact]
    public void GuardedEpisodeKeepsANeutralPathSoWebDownloadDoesNotThrow()
    {
        var dto = new BaseItemDto { SeriesName = "Show/Name", ParentIndexNumber = 1, IndexNumber = 2, Container = "mkv", Path = "/media/Show/The Secret Ending.mkv" };
        var path = SpoilerFieldStripFilter.NeutralPath(dto);
        Assert.Equal("/Show Name S01E02.mkv", path);
        Assert.DoesNotContain("Secret", path);
        Assert.Equal("/Item", SpoilerFieldStripFilter.NeutralPath(new BaseItemDto()));
    }

    [Fact]
    public async Task SubtitleDeliveryRemainsUsableWhileTitleBearingPathsAreScrubbed()
    {
        using var f = new Fixture();
        var dto = f.Episode();
        static MediaStream[] Streams() => [new MediaStream { IsExternal = true, Path = "/Secret.srt", Title = "Secret", DeliveryUrl = "/Videos/1/Subtitles/0/Stream.srt" },
            new MediaStream { IsExternal = true, IsExternalUrl = true, Path = "https://provider/Secret.srt", DeliveryUrl = "https://provider/Secret.srt" },
            new MediaStream { Title = "Secret" }];
        dto.MediaStreams = Streams();
        // Each media source nests its own copy of the streams, scrubbed by the same rules.
        dto.MediaSources = [new MediaSourceInfo { Name = "Secret", Path = "/Secret.mkv", MediaStreams = Streams() }];
        await f.Invoke(dto, "UserLibrary", "GetItem");
        foreach (var streams in new[] { dto.MediaStreams, dto.MediaSources[0].MediaStreams })
        {
            Assert.Null(streams[0].Path); Assert.Null(streams[0].Title);
            Assert.Equal("/Videos/1/Subtitles/0/Stream.srt", streams[0].DeliveryUrl);
            Assert.Null(streams[1].Path); Assert.Null(streams[1].DeliveryUrl);
            Assert.Null(streams[2].Title);
        }
        Assert.Null(dto.MediaSources[0].Path); Assert.Null(dto.MediaSources[0].Name);
    }

    [Fact]
    public async Task SavingSpoilerStateReplacesTheCachedStateForTheNextRequest()
    {
        using var f = new Fixture();
        var id = Guid.NewGuid();
        BaseItemDto Movie() => new() { Id = id, Type = BaseItemKind.Movie, Name = "Movie name", Overview = "Secret plot", UserData = new UserItemDataDto { Key = "test" } };
        // This request caches the user's state, in which the movie is not protected.
        var before = Movie(); await f.Invoke(before);
        Assert.Equal("Secret plot", before.Overview);
        Assert.True(SpoilerUserResolver.IsUserStateCachedForTest(f.User.ToString("N")));
        var state = new UserSpoilerBlur(); state.Series[f.Series.ToString("N")] = new(); state.Movies[id.ToString("N")] = new();
        f.Save(state);
        var after = Movie(); await f.Invoke(after);
        Assert.NotEqual("Secret plot", after.Overview);
    }

    [Fact]
    public async Task MovieChapterBoundaryPreservesPastChaptersAndVersionName()
    {
        using var f = new Fixture();
        var id = Guid.NewGuid(); var state = new UserSpoilerBlur(); state.Movies[id.ToString("N")] = new(); f.Save(state);
        var movie = new BaseItemDto { Id = id, Type = BaseItemKind.Movie, Name = "Movie name", Overview = "Secret plot",
            UserData = new UserItemDataDto { Key = "test", PlaybackPositionTicks = 100 },
            Chapters = [new ChapterInfo { Name = "Past", StartPositionTicks = 99, ImagePath = "/past.jpg" }, new ChapterInfo { Name = "Boundary secret", StartPositionTicks = 100, ImagePath = "/secret.jpg" }],
            MediaSources = [new MediaSourceInfo { Name = "Director's Cut", Path = "/Secret.mkv" }] };
        await f.Invoke(movie);
        Assert.Equal("Movie name", movie.Name); Assert.Equal("Director's Cut", movie.MediaSources[0].Name);
        Assert.Equal("Past", movie.Chapters[0].Name); Assert.Equal("/past.jpg", movie.Chapters[0].ImagePath);
        Assert.Equal("Chapter 2", movie.Chapters[1].Name); Assert.Null(movie.Chapters[1].ImagePath);
    }

    // Fields a DTO carries before the auxiliary title-bearing block runs. Links and trailers
    // are separate so a test can show one surviving while the other is scrubbed.
    private static ExternalUrl[] Links() => [new ExternalUrl { Name = "TheMovieDb", Url = "https://www.themoviedb.org/tv/1399" }, new ExternalUrl { Name = "IMDb", Url = "https://www.imdb.com/title/tt0944947" }];

    private static BaseItemDto WithAuxiliaryFields(BaseItemDto dto)
    {
        dto.Path = "/Secret";
        dto.ExternalUrls = Links();
        dto.RemoteTrailers = [new MediaUrl { Name = "Secret trailer", Url = "https://example.test/secret" }];
        dto.People = [new BaseItemPerson { Name = "Actor", Role = "Secret role", Type = PersonKind.Actor }];
        return dto;
    }

    // Web renders .itemExternalLinks from ExternalUrls, and Arr, Seerr, Letterboxd and Elsewhere
    // anchor on that row or read the TMDB link from it (#1017). Series and movie titles are never
    // replaced, so only their links are kept: everything else in the block stays scrubbed.
    [Theory]
    [InlineData("Series", true, "UserLibrary", "GetItemLegacy", true, true)]
    [InlineData("Series", true, "UserLibrary", "GetItem", true, false)]
    [InlineData("Series", true, "Items", "GetItems", false, true)]
    [InlineData("Movie", false, "UserLibrary", "GetItemLegacy", true, true)]
    [InlineData("Movie", false, "UserLibrary", "GetItem", true, false)]
    [InlineData("Movie", false, "Items", "GetItems", false, true)]
    public async Task GuardedSeriesAndMovieKeepExternalLinksButNotTheOtherAuxiliaryFields(string kind, bool isSeries, string controller, string action, bool replaceTitle, bool stripOverview)
    {
        using var f = new Fixture();
        f.Plugin.Plugin.Configuration.SpoilerReplaceTitle = replaceTitle;
        f.Plugin.Plugin.Configuration.SpoilerStripSeriesOverview = stripOverview;
        f.Plugin.Plugin.Configuration.SpoilerStripOverview = stripOverview;
        var id = isSeries ? f.Series : Guid.NewGuid();
        if (!isSeries) { var state = new UserSpoilerBlur(); state.Movies[id.ToString("N")] = new(); f.Save(state); }
        var dto = WithAuxiliaryFields(new BaseItemDto { Id = id, Type = Enum.Parse<BaseItemKind>(kind), Name = "Title", Overview = "Plot", UserData = new UserItemDataDto { Key = "test" } });
        await f.Invoke(dto, controller, action);
        Assert.Equal(Links().Select(l => l.Url), dto.ExternalUrls.Select(l => l.Url));
        // Only title replacement scrubs the rest; hiding descriptions alone leaves it (#1134).
        if (replaceTitle)
        {
            Assert.Null(dto.RemoteTrailers); Assert.NotNull(dto.Path); Assert.DoesNotContain("Secret", dto.Path);
            Assert.Null(Assert.Single(dto.People).Role);
        }
        else
        {
            Assert.NotNull(dto.RemoteTrailers); Assert.Equal("/Secret", dto.Path);
            Assert.Equal("Secret role", Assert.Single(dto.People).Role);
        }
        Assert.Equal("Title", dto.Name);
    }

    // #1134: with only descriptions hidden, a custom track name and the file names stay as they are.
    [Fact]
    public async Task HidingOnlyDescriptionsKeepsTitleTrackNamesAndPaths()
    {
        using var f = new Fixture();
        f.Plugin.Plugin.Configuration.SpoilerReplaceTitle = false;
        var dto = f.Episode();
        dto.MediaStreams = [new MediaStream { Title = "zh-en" }];
        dto.MediaSources = [new MediaSourceInfo { Name = "Version", Path = "/Secret.mkv", MediaStreams = [new MediaStream { Title = "zh-en" }] }];
        await f.Invoke(dto, "UserLibrary", "GetItem");
        Assert.NotEqual("Secret plot", dto.Overview);
        Assert.Equal("Secret ending", dto.Name); Assert.Equal("/Secret.mkv", dto.Path);
        Assert.Equal("zh-en", dto.MediaStreams[0].Title);
        Assert.Equal("zh-en", dto.MediaSources[0].MediaStreams[0].Title);
        Assert.Equal("Version", dto.MediaSources[0].Name); Assert.Equal("/Secret.mkv", dto.MediaSources[0].Path);
    }

    // The reproduction's denied side: a replaced title must not come back through a link.
    [Theory]
    [InlineData("Episode", false)]
    [InlineData("Season", false)]
    [InlineData("Trailer", true)]
    [InlineData("Video", true)]
    public async Task EpisodeSeasonAndExtraExternalLinksStayStripped(string kind, bool isExtra)
    {
        using var f = new Fixture();
        var dto = WithAuxiliaryFields(f.Episode());
        dto.Type = Enum.Parse<BaseItemKind>(kind);
        if (dto.Type == BaseItemKind.Season)
        {
            // S1 always passes, so use a later season with nothing watched.
            dto.IndexNumber = 2; dto.RecursiveItemCount = 8;
            dto.UserData!.UnplayedItemCount = 8;
        }
        await f.Invoke(dto, "UserLibrary", isExtra ? "GetLocalTrailers" : "GetItem");
        Assert.Null(dto.ExternalUrls); Assert.Null(dto.RemoteTrailers); Assert.NotNull(dto.Path); Assert.DoesNotContain("Secret", dto.Path);
        Assert.Null(Assert.Single(dto.People).Role);
    }

    // Preservation: no strip applies, so nothing here may depend on the new kind check.
    [Fact]
    public async Task UnguardedAndWatchedItemsKeepTheirExternalLinks()
    {
        using var f = new Fixture();
        var unguarded = WithAuxiliaryFields(new BaseItemDto { Id = Guid.NewGuid(), Type = BaseItemKind.Series, Name = "Title", Overview = "Plot" });
        var watched = WithAuxiliaryFields(f.Episode(played: true));
        await f.Invoke(new QueryResult<BaseItemDto> { Items = [unguarded, watched] });
        Assert.NotNull(unguarded.ExternalUrls); Assert.NotNull(unguarded.RemoteTrailers);
        Assert.NotNull(watched.ExternalUrls); Assert.NotNull(watched.RemoteTrailers);
    }

    [Theory]
    [InlineData(false, "Items", "GetItems")]
    [InlineData(true, "Other", "GetItems")]
    public async Task DisabledAndUnrelatedRoutesPassThrough(bool enabled, string controller, string action)
    {
        using var f = new Fixture(); f.Plugin.Plugin.Configuration.SpoilerBlurEnabled = enabled;
        var dto = f.Episode(); await f.Invoke(dto, controller, action);
        Assert.Equal("Secret ending", dto.Name); Assert.Equal("Secret plot", dto.Overview);
    }

    // A guarded episode the filter can't judge from its DTO (no UserData, as lite clients ask) is
    // looked up server-side, as is each guarded search hint. The viewer used to be read from the
    // database once per such item; now once per response, and again for the next one.
    private static Jellyfin.Database.Implementations.Entities.User Viewer(Fixture f)
    {
        var viewer = new Jellyfin.Database.Implementations.Entities.User("viewer", "default", "default") { Id = f.User };
        f.Users.Setup(u => u.GetUserById(f.User)).Returns(viewer);
        return viewer;
    }

    private static Guid LibraryEpisode(Fixture f, Jellyfin.Database.Implementations.Entities.User viewer, bool played, Guid? id = null)
    {
        var episode = new MediaBrowser.Controller.Entities.TV.Episode { Id = id ?? Guid.NewGuid(), SeriesId = f.Series };
        f.Library.Setup(l => l.GetItemById(episode.Id)).Returns(episode);
        f.Data.Setup(d => d.GetUserData(viewer, episode)).Returns(new MediaBrowser.Controller.Entities.UserItemData { Key = "episode", Played = played });
        return episode.Id;
    }

    private static BaseItemDto LiteEpisode(Fixture f, Jellyfin.Database.Implementations.Entities.User viewer, bool played)
    {
        var dto = f.Episode(); dto.UserData = null;
        LibraryEpisode(f, viewer, played, dto.Id);
        return dto;
    }

    [Fact]
    public async Task EpisodesWithoutUserDataReadTheViewerOncePerResponse()
    {
        using var f = new Fixture(); var viewer = Viewer(f);
        var hidden = LiteEpisode(f, viewer, false); var watched = LiteEpisode(f, viewer, true); var alsoHidden = LiteEpisode(f, viewer, false);
        await f.Invoke(new QueryResult<BaseItemDto> { Items = [hidden, watched, alsoHidden], TotalRecordCount = 3 });
        Assert.Equal("Season 2, Episode 3", hidden.Name); Assert.NotEqual("Secret plot", hidden.Overview);
        Assert.Equal("Season 2, Episode 3", alsoHidden.Name);
        Assert.Equal("Secret ending", watched.Name); Assert.Equal("Secret plot", watched.Overview);
        f.Users.Verify(u => u.GetUserById(f.User), Times.Once);
        // Nothing is kept between requests: the next response reads the viewer again.
        var next = LiteEpisode(f, viewer, false); await f.Invoke(next, "UserLibrary", "GetItem");
        Assert.Equal("Season 2, Episode 3", next.Name);
        f.Users.Verify(u => u.GetUserById(f.User), Times.Exactly(2));
    }

    [Fact]
    public async Task SearchHintsCheckEveryGuardedHintWithOneViewerRead()
    {
        using var f = new Fixture(); var viewer = Viewer(f);
        MediaBrowser.Model.Search.SearchHint Hint(bool played) => new()
        {
            Id = LibraryEpisode(f, viewer, played), Type = BaseItemKind.Episode, Name = "Secret ending", MatchedTerm = "Secret",
            ParentIndexNumber = 2, IndexNumber = 3,
        };
        var hidden = Hint(false); var watched = Hint(true); var alsoHidden = Hint(false);
        await f.Invoke(new MediaBrowser.Model.Search.SearchHintResult(new[] { hidden, watched, alsoHidden }, 3), "Search", "GetSearchHints");
        Assert.Equal("Season 2, Episode 3", hidden.Name); Assert.Null(hidden.MatchedTerm);
        Assert.Equal("Season 2, Episode 3", alsoHidden.Name); Assert.Null(alsoHidden.MatchedTerm);
        Assert.Equal("Secret ending", watched.Name); Assert.Equal("Secret", watched.MatchedTerm);
        f.Users.Verify(u => u.GetUserById(f.User), Times.Once);
    }

    // Jellyfin lists a new episode for a moment before it fills in its series: read from the folders above.
    [Theory]
    [InlineData(true)][InlineData(false)]
    public async Task ANewEpisodeWithoutASeriesIdIsMatchedThroughItsFolders(bool guarded)
    {
        using var f = new Fixture(); var viewer = Viewer(f);
        var series = new MediaBrowser.Controller.Entities.TV.Series { Id = guarded ? f.Series : Guid.NewGuid() };
        var season = new MediaBrowser.Controller.Entities.TV.Season { Id = Guid.NewGuid(), ParentId = series.Id, IndexNumber = 2 };
        var episode = new MediaBrowser.Controller.Entities.TV.Episode { Id = Guid.NewGuid(), ParentId = season.Id };
        foreach (var item in new MediaBrowser.Controller.Entities.BaseItem[] { series, season, episode }) f.Library.Setup(l => l.GetItemById(item.Id)).Returns(item);
        f.Data.Setup(d => d.GetUserData(viewer, episode)).Returns(new MediaBrowser.Controller.Entities.UserItemData { Key = "episode", Played = false });

        var dto = f.Episode(); dto.Id = episode.Id; dto.SeriesId = null; dto.ParentIndexNumber = null;
        await f.Invoke(dto);
        Assert.Equal(guarded ? "Spoiler Guard activated" : "Secret ending", dto.Name);
        Assert.Equal(guarded, dto.Overview != "Secret plot");

        var hint = new MediaBrowser.Model.Search.SearchHint { Id = episode.Id, Type = BaseItemKind.Episode, Name = "Secret ending" };
        await f.Invoke(new MediaBrowser.Model.Search.SearchHintResult(new[] { hint }, 1), "Search", "GetSearchHints");
        Assert.Equal(guarded ? "Spoiler Guard activated" : "Secret ending", hint.Name);
    }

    [Fact]
    public void AnItemUnderNoSeriesHasNoSeriesId()
    {
        var library = new Mock<ILibraryManager>();
        var loop = new MediaBrowser.Controller.Entities.Folder { Id = Guid.NewGuid() }; loop.ParentId = loop.Id;
        library.Setup(l => l.GetItemById(loop.Id)).Returns(loop);
        Assert.Equal(Guid.Empty, SpoilerUserResolver.SeriesIdOf(library.Object, null));
        Assert.Equal(Guid.Empty, SpoilerUserResolver.SeriesIdOf(library.Object, new MediaBrowser.Controller.Entities.TV.Episode { ParentId = Guid.NewGuid() }));
        Assert.Equal(Guid.Empty, SpoilerUserResolver.SeriesIdOf(library.Object, new MediaBrowser.Controller.Entities.TV.Episode { ParentId = loop.Id }));
    }

    [Fact]
    public async Task ASearchHintWithoutAnEpisodeNumberDoesNotKeepItsTitle()
    {
        using var f = new Fixture(); var viewer = Viewer(f);
        var hint = new MediaBrowser.Model.Search.SearchHint { Id = LibraryEpisode(f, viewer, false), Type = BaseItemKind.Episode, Name = "Secret ending", MatchedTerm = "Secret", ParentIndexNumber = 2 };
        await f.Invoke(new MediaBrowser.Model.Search.SearchHintResult(new[] { hint }, 1), "Search", "GetSearchHints");
        Assert.Equal("Spoiler Guard activated", hint.Name);
    }

    // Unchanged: a failed viewer read fails closed for that item and is not remembered, so the next
    // item reads the viewer again and its own played state still counts.
    [Fact]
    public async Task AFailedViewerReadFailsClosedAndIsRetriedForTheNextItem()
    {
        using var f = new Fixture(); var viewer = Viewer(f);
        var first = LiteEpisode(f, viewer, true); var second = LiteEpisode(f, viewer, true);
        f.Users.SetupSequence(u => u.GetUserById(f.User)).Throws(new InvalidOperationException("database is locked")).Returns(viewer);
        await f.Invoke(new QueryResult<BaseItemDto> { Items = [first, second], TotalRecordCount = 2 });
        Assert.Equal("Season 2, Episode 3", first.Name);
        Assert.Equal("Secret ending", second.Name);
        f.Users.Verify(u => u.GetUserById(f.User), Times.Exactly(2));
    }
}
