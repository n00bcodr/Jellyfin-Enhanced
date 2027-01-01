using System.Security.Claims;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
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
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;

namespace JE.Tests.Features.SpoilerGuard;

[Collection("Plugin singleton")]
public class PrivacyFieldFilterTests
{
    internal sealed class Fixture : IDisposable
    {
        public ApiPluginFixture Plugin { get; } = new();
        public Guid User { get; } = Guid.NewGuid();
        public Guid Series { get; } = Guid.NewGuid();
        public Mock<ILibraryManager> Library { get; } = new();
        public Mock<IUserManager> Users { get; } = new();
        public Mock<IUserDataManager> Data { get; } = new();
        public SeriesProgressFake Progress { get; }
        public UserIdentityCache Identities { get; }
        public SpoilerUserResolver Resolver { get; }
        public SpoilerNextUnwatchedService Next => next;
        public SpoilerFieldStripFilter Filter => filter;
        private readonly SpoilerNextUnwatchedService next;
        private readonly SpoilerFieldStripFilter filter;
        public Fixture()
        {
            Plugin.Plugin.Configuration.SpoilerBlurEnabled = true;
            Library.Setup(l => l.GetItemList(It.IsAny<MediaBrowser.Controller.Entities.InternalItemsQuery>())).Returns([]);
            var identities = new RequestIdentityService(Mock.Of<ISessionManager>(), Users.Object,
                new SpoilerIdentityService(Users.Object, Plugin.Core.Logger, Plugin.Core.Paths.Object), Plugin.Core.Logger);
            var resolver = Resolver = new SpoilerUserResolver(Plugin.Core.Manager, Library.Object, Plugin.Core.Logger, identities);
            next = SeriesProgressFake.Service(Library.Object, Users.Object, Data.Object, Plugin.Core.Logger, out var progress);
            Progress = progress;
            Identities = new UserIdentityCache(Users.Object);
            filter = new SpoilerFieldStripFilter(resolver, Library.Object, Users.Object, Data.Object, next, Identities);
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
        public async Task<object?> Invoke(object value, string controller = "Items", string action = "GetItems", Guid? user = null, Guid? routeItem = null)
        {
            var http = new DefaultHttpContext();
            http.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", (user ?? User).ToString())], "Test"));
            if (routeItem != null) http.Request.RouteValues["itemId"] = routeItem.Value.ToString("N");
            var descriptor = new ActionDescriptor { RouteValues = new Dictionary<string, string?> { ["controller"] = controller, ["action"] = action } };
            var context = new ActionContext(http, new RouteData(), descriptor, new ModelStateDictionary());
            var result = value as IActionResult ?? new ObjectResult(value);
            var calls = 0;
            await filter.OnActionExecutionAsync(new ActionExecutingContext(context, [], new Dictionary<string, object?>(), this), () =>
            {
                calls++;
                return Task.FromResult(new ActionExecutedContext(context, [], this) { Result = result });
            });
            Assert.Equal(1, calls);
            return (result as ObjectResult)?.Value;
        }
        public void Dispose() { next.Dispose(); SpoilerUserResolver.InvalidateUser(User.ToString("N")); Plugin.Dispose(); }
    }

    // Home sends its rows at the same moment, and a list that guards a whole library takes a while to parse.
    [Fact]
    public async Task TheRequestsOfAPageWaitForOneReadOfTheirUsersGuards()
    {
        using var f = new Fixture();
        SpoilerUserResolver.ExpireUserStateForTest(f.User.ToString("N"));
        Task<UserSpoilerBlur>[] loads;
        lock (f.Plugin.Core.Manager.GetUserFileLock(f.User.ToString("N"), "spoilerblur.json"))
        {
            loads = [.. Enumerable.Range(0, 5).Select(_ =>
            {
                var load = Until.OnThread(() => f.Resolver.LoadUserState(new DefaultHttpContext(), f.User), out var thread);
                Until.BlockedOrEnded(thread);
                return load;
            })];
        }

        var states = await Task.WhenAll(loads).WaitAsync(Until.Hang);
        Assert.Contains(f.Series.ToString("N"), states[0].Series.Keys);
        Assert.All(states, state => Assert.Same(states[0], state));
    }

    [Fact]
    public async Task ListsOfGuardedFilmsReadTheirViewerOnceUntilAUserIsDeleted()
    {
        using var f = new Fixture();
        f.Users.Setup(u => u.GetUserById(f.User)).Returns(new Jellyfin.Database.Implementations.Entities.User("viewer", "default", "default") { Id = f.User });
        var films = Enumerable.Range(0, 3).Select(_ => Guid.NewGuid()).ToArray();
        var state = new UserSpoilerBlur();
        foreach (var film in films) state.Movies[film.ToString("N")] = new();
        f.Save(state);
        async Task List()
        {
            var items = films.Select(id => new BaseItemDto { Id = id, Type = BaseItemKind.Movie, Name = "Film", Overview = "Secret plot", UserData = new UserItemDataDto { Key = "test" } }).ToArray();
            await f.Invoke(new QueryResult<BaseItemDto> { Items = items, TotalRecordCount = items.Length });
            Assert.All(items, item => Assert.NotEqual("Secret plot", item.Overview));
        }

        for (var page = 0; page < 3; page++) await List();
        f.Users.Verify(u => u.GetUserById(f.User), Times.Once);
        f.Identities.Invalidate();
        await List();
        f.Users.Verify(u => u.GetUserById(f.User), Times.Exactly(2));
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

    [Fact]
    public async Task AnUnreadableStateFileKeepsTheLastStateReadAndIsLeftAsItIs()
    {
        using var f = new Fixture();
        var first = f.Episode();
        await f.Invoke(first);
        Assert.Equal("Season 2, Episode 3", first.Name);

        // The file then cannot be read (a write cut short, a share that dropped) once the cached copy has gone.
        var path = Path.Combine(f.Plugin.Core.ConfigRoot, f.User.ToString("N"), "spoilerblur.json");
        File.WriteAllText(path, "{\"Series\":{");
        SpoilerUserResolver.ExpireUserStateForTest(f.User.ToString("N"));
        var later = f.Episode();
        await f.Invoke(later);
        Assert.Equal("Season 2, Episode 3", later.Name);
        Assert.NotEqual("Secret plot", later.Overview);
        // Reading it never moves or rewrites it.
        Assert.Equal("{\"Series\":{", File.ReadAllText(path));
        Assert.Empty(Directory.GetFiles(Path.GetDirectoryName(path)!, "*.corrupt-*"));
    }

    [Theory]
    [InlineData("{\"$ref\":\"1\"}")]
    [InlineData("{\"$values\":[]}")]
    public async Task MetadataShapedSpoilerStateStaysClosedColdAndWarm(string broken)
    {
        using var f = new Fixture();
        f.Library.Setup(l => l.GetItemIds(It.Is<MediaBrowser.Controller.Entities.InternalItemsQuery>(q => q.IncludeItemTypes.Contains(BaseItemKind.Series)))).Returns([f.Series]);

        var coldUser = Guid.NewGuid();
        try
        {
            var coldDir = Directory.CreateDirectory(Path.Combine(f.Plugin.Core.ConfigRoot, coldUser.ToString("N"))).FullName;
            var coldPath = Path.Combine(coldDir, "spoilerblur.json");
            File.WriteAllText(coldPath, broken);
            var coldEpisode = f.Episode();
            await f.Invoke(coldEpisode, user: coldUser);
            Assert.Equal("Season 2, Episode 3", coldEpisode.Name);
            Assert.NotEqual("Secret plot", coldEpisode.Overview);
            Assert.Equal(broken, File.ReadAllText(coldPath));
            Assert.Empty(Directory.GetFiles(coldDir, "*.corrupt-*"));
        }
        finally
        {
            SpoilerUserResolver.InvalidateUser(coldUser.ToString("N"));
        }

        // Warm user: keeps guarding after cache expiry instead of opening to an empty state.
        var warmFirst = f.Episode();
        await f.Invoke(warmFirst);
        Assert.Equal("Season 2, Episode 3", warmFirst.Name);
        var warmPath = Path.Combine(f.Plugin.Core.ConfigRoot, f.User.ToString("N"), "spoilerblur.json");
        File.WriteAllText(warmPath, broken);
        SpoilerUserResolver.ExpireUserStateForTest(f.User.ToString("N"));
        var warmLater = f.Episode();
        await f.Invoke(warmLater);
        Assert.Equal("Season 2, Episode 3", warmLater.Name);
        Assert.NotEqual("Secret plot", warmLater.Overview);
        Assert.Equal(broken, File.ReadAllText(warmPath));
    }

    // An outage right after a change: what was read before the change says nothing about the title it was for.
    [Fact]
    public async Task AFileThatCannotBeReadAfterASaveAnswersWithWhatWasSaved()
    {
        using var f = new Fixture();
        f.Save(new UserSpoilerBlur());
        var before = f.Episode();
        await f.Invoke(before);
        Assert.Equal("Secret ending", before.Name);

        var state = new UserSpoilerBlur();
        state.Series[f.Series.ToString("N")] = new();
        f.Save(state);
        File.WriteAllText(Path.Combine(f.Plugin.Core.ConfigRoot, f.User.ToString("N"), "spoilerblur.json"), "{\"Series\":{");
        foreach (var _ in Enumerable.Range(0, 2))
        {
            SpoilerUserResolver.ExpireUserStateForTest(f.User.ToString("N"));
            var (guarded, outside) = (f.Episode(), f.Episode());
            outside.SeriesId = Guid.NewGuid();
            await f.Invoke(guarded);
            await f.Invoke(outside);
            Assert.Equal("Season 2, Episode 3", guarded.Name);
            Assert.NotEqual("Secret plot", guarded.Overview);
            Assert.Equal("Secret ending", outside.Name);
        }
    }

    [Fact]
    public async Task AFileThatCannotBeReadAfterAChangeOfUnknownContentGuardsEverySeries()
    {
        using var f = new Fixture();
        f.Save(new UserSpoilerBlur());
        await f.Invoke(f.Episode());
        f.Library.Setup(l => l.GetItemIds(It.Is<MediaBrowser.Controller.Entities.InternalItemsQuery>(q => q.IncludeItemTypes.Contains(BaseItemKind.Series)))).Returns([f.Series]);
        File.WriteAllText(Path.Combine(f.Plugin.Core.ConfigRoot, f.User.ToString("N"), "spoilerblur.json"), "{\"Series\":{");
        SpoilerUserResolver.InvalidateUser(f.User.ToString("N"));
        var episode = f.Episode();
        await f.Invoke(episode);
        Assert.Equal("Season 2, Episode 3", episode.Name);
    }

    // GET /Sessions: a session's NowPlayingItem and NowViewingItem are built without a user (no UserData) and are
    // the session's own DTOs, which every other reader of the session gets too.
    [Fact]
    public async Task SessionListStripsAGuardedEpisodeBeingPlayedAsACopyOfTheSharedSessionItem()
    {
        using var f = new Fixture();
        var playing = f.Episode(); playing.UserData = null;
        playing.MediaStreams = [new MediaStream { Type = MediaStreamType.Audio, Title = "Secret ending commentary" }];
        var outside = f.Episode(); outside.SeriesId = Guid.NewGuid(); outside.UserData = null;
        var sessions = new List<SessionInfoDto> { new() { Id = "tv", NowPlayingItem = playing, NowViewingItem = outside } };
        var session = Assert.Single(Assert.IsAssignableFrom<IEnumerable<SessionInfoDto>>(await f.Invoke(sessions, "Session", "GetSessions")));
        Assert.Equal("Season 2, Episode 3", session.NowPlayingItem!.Name); Assert.NotEqual("Secret plot", session.NowPlayingItem.Overview);
        Assert.Null(Assert.Single(session.NowPlayingItem.MediaStreams!).Title);
        Assert.Equal("Secret ending", playing.Name); Assert.Equal("Secret plot", playing.Overview); Assert.Equal("/Secret.mkv", playing.Path);
        Assert.Equal("Secret ending commentary", Assert.Single(playing.MediaStreams).Title);
        Assert.Same(outside, session.NowViewingItem);
        // Someone who guards nothing gets the session's own item, unchanged.
        var others = new List<SessionInfoDto> { new() { Id = "tv", NowPlayingItem = playing } };
        var unguarded = Assert.Single(Assert.IsAssignableFrom<IEnumerable<SessionInfoDto>>(await f.Invoke(others, "Session", "GetSessions", Guid.NewGuid())));
        Assert.Same(playing, unguarded.NowPlayingItem);
    }

    // Jellyfin gives a session's item its preview thumbnails (trickplay), whose type cannot be read back from JSON.
    [Fact]
    public async Task SessionListStripsAGuardedEpisodeThatHasPreviewThumbnails()
    {
        using var f = new Fixture();
        BaseItemDto Playing()
        {
            var item = f.Episode(); item.UserData = null;
            item.Trickplay = new() { ["source"] = new() { [320] = new TrickplayInfoDto(new Jellyfin.Database.Implementations.Entities.TrickplayInfo { Width = 320, Height = 180, ThumbnailCount = 9 }) } };
            return item;
        }

        var sessions = new List<SessionInfoDto> { new() { Id = "tv", NowPlayingItem = Playing(), NowViewingItem = Playing() }, new() { Id = "phone", NowPlayingItem = Playing() } };
        var written = Assert.IsAssignableFrom<IEnumerable<SessionInfoDto>>(await f.Invoke(sessions, "Session", "GetSessions")).ToList();
        Assert.All([written[0].NowPlayingItem!, written[0].NowViewingItem!, written[1].NowPlayingItem!], item =>
        {
            Assert.Equal("Season 2, Episode 3", item.Name); Assert.NotEqual("Secret plot", item.Overview);
            Assert.Equal(9, item.Trickplay!["source"][320].ThumbnailCount);
        });
    }

    // GET /Videos/{id}/AdditionalParts: the other files of a multi-part episode are plain videos with no series id,
    // named after their files.
    [Fact]
    public async Task AdditionalPartsOfAGuardedUnwatchedEpisodeLoseTheTitleTheirFileNamesCarry()
    {
        using var f = new Fixture();
        BaseItemDto Part() => new() { Id = Guid.NewGuid(), Type = BaseItemKind.Video, Name = "Show - S02E03 - Secret ending - pt2", Path = "/media/Show/Show - S02E03 - Secret ending - pt2.mkv", Container = "mkv" };
        var guarded = new MediaBrowser.Controller.Entities.TV.Episode { Id = Guid.NewGuid(), SeriesId = f.Series };
        var outside = new MediaBrowser.Controller.Entities.TV.Episode { Id = Guid.NewGuid(), SeriesId = Guid.NewGuid() };
        foreach (var episode in new[] { guarded, outside }) f.Library.Setup(x => x.GetItemById(episode.Id)).Returns(episode);
        var part = Part();
        await f.Invoke(new QueryResult<BaseItemDto> { Items = [part] }, "Videos", "GetAdditionalPart", routeItem: guarded.Id);
        Assert.Equal("Part 2", part.Name); Assert.DoesNotContain("Secret", part.Path);
        var kept = Part();
        await f.Invoke(new QueryResult<BaseItemDto> { Items = [kept] }, "Videos", "GetAdditionalPart", routeItem: outside.Id);
        Assert.Equal("Show - S02E03 - Secret ending - pt2", kept.Name); Assert.Equal("/media/Show/Show - S02E03 - Secret ending - pt2.mkv", kept.Path);
    }

    [Fact]
    public async Task AStateFileUnreadableBeforeAnyReadGuardsEverySeriesUntilItReads()
    {
        using var f = new Fixture();
        // Nothing has read the user's file since the server started, and it cannot be read now.
        var path = Path.Combine(f.Plugin.Core.ConfigRoot, f.User.ToString("N"), "spoilerblur.json");
        File.WriteAllText(path, "{\"Series\":{");
        SpoilerUserResolver.InvalidateUser(f.User.ToString("N"));
        f.Library.Setup(l => l.GetItemIds(It.Is<MediaBrowser.Controller.Entities.InternalItemsQuery>(q => q.IncludeItemTypes.Contains(BaseItemKind.Series)))).Returns([f.Series]);
        var episode = f.Episode();
        await f.Invoke(episode);
        Assert.Equal("Season 2, Episode 3", episode.Name);
        Assert.NotEqual("Secret plot", episode.Overview);
        Assert.Equal("{\"Series\":{", File.ReadAllText(path));

        // Once it reads, its own answer applies: here the user guards nothing.
        f.Save(new UserSpoilerBlur());
        SpoilerUserResolver.InvalidateUser(f.User.ToString("N"));
        var later = f.Episode();
        await f.Invoke(later);
        Assert.Equal("Secret ending", later.Name);
    }

    [Fact]
    public async Task ALibraryThatCouldNotBeListedOnceDoesNotLeaveAnUnreadableUserUnguarded()
    {
        using var f = new Fixture();
        var path = Path.Combine(f.Plugin.Core.ConfigRoot, f.User.ToString("N"), "spoilerblur.json");
        File.WriteAllText(path, "{\"Series\":{");
        SpoilerUserResolver.InvalidateUser(f.User.ToString("N"));
        var listings = 0;
        f.Library.Setup(l => l.GetItemIds(It.Is<MediaBrowser.Controller.Entities.InternalItemsQuery>(q => q.IncludeItemTypes.Contains(BaseItemKind.Series))))
            .Returns(() => ++listings == 1 ? throw new InvalidOperationException("database is locked") : [f.Series]);
        await f.Invoke(f.Episode());
        var next = f.Episode();
        await f.Invoke(next);
        Assert.Equal("Season 2, Episode 3", next.Name);
    }

    [Fact]
    public async Task AGuardChangedWhileAnOlderReadIsRunningAppliesFromTheNextRequest()
    {
        using var f = new Fixture();
        // The request's read of the unreadable file is still under way (it is listing the library) when the user saves
        // a choice of their own. What that read found is older than the save, so it may not be kept for later requests.
        var path = Path.Combine(f.Plugin.Core.ConfigRoot, f.User.ToString("N"), "spoilerblur.json");
        File.WriteAllText(path, "{\"Series\":{");
        SpoilerUserResolver.InvalidateUser(f.User.ToString("N"));
        var chosen = Guid.NewGuid();
        f.Library.Setup(l => l.GetItemIds(It.Is<MediaBrowser.Controller.Entities.InternalItemsQuery>(q => q.IncludeItemTypes.Contains(BaseItemKind.Series)))).Returns(() =>
        {
            File.Delete(path);
            var state = new UserSpoilerBlur();
            state.Series[chosen.ToString("N")] = new();
            f.Save(state);
            return [f.Series];
        });
        await f.Invoke(f.Episode());
        var guarded = f.Episode(); guarded.SeriesId = chosen;
        var released = f.Episode();
        await f.Invoke(guarded);
        await f.Invoke(released);
        Assert.Equal("Season 2, Episode 3", guarded.Name);
        Assert.Equal("Secret ending", released.Name);
    }

    [Fact]
    public async Task AGuardTurnedOnWhileTheFileIsReadAppliesFromTheNextRequest()
    {
        if (OperatingSystem.IsWindows()) return;
        using var f = new Fixture();
        var user = f.User.ToString("N");
        var path = Path.Combine(f.Plugin.Core.ConfigRoot, user, "spoilerblur.json");
        var guarding = f.Plugin.Core.Manager.GetUserConfiguration<UserSpoilerBlur>(user, "spoilerblur.json");
        f.Save(new UserSpoilerBlur());
        var before = File.ReadAllText(path);
        // A pipe in the file's place: a read of it ends when this test has written what the file said before the save.
        File.Delete(path);
        using (var made = System.Diagnostics.Process.Start("mkfifo", path)) await made.WaitForExitAsync();
        SpoilerUserResolver.InvalidateUser(user);
        var read = Task.Run(() => f.Resolver.LoadUserState(f.User));
        using (var pipe = new StreamWriter(await Task.Run(() => new FileStream(path, FileMode.Open, FileAccess.Write, FileShare.ReadWrite)).WaitAsync(Until.Hang)))
        {
            File.Delete(path);
            f.Save(guarding);
            pipe.Write(before);
        }

        Assert.Empty((await read.WaitAsync(Until.Hang)).Series);
        var episode = f.Episode();
        await f.Invoke(episode);
        Assert.Equal("Season 2, Episode 3", episode.Name);
    }

    // Upstream d3bd07d3: Home Screen Sections serves the web home rows from its own endpoint.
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

    // What web does with it: Download on the item's page (the single-item route) and "Download all" (the
    // episode list) both build the file name with item.Path.replace(/^.*[\\/]/, '').
    [Theory]
    [InlineData("UserLibrary", "GetItem", "mkv", "/media/Show/Show - S02E03 - Secret ending.mkv", "Show S02E03.mkv")]
    [InlineData("TvShows", "GetEpisodes", "mkv", "/media/Show/Show - S02E03 - Secret ending.mkv", "Show S02E03.mkv")]
    // Container is ffprobe's whole format list for some files: the name is the one the file itself uses.
    [InlineData("UserLibrary", "GetItem", "mov,mp4,m4a,3gp,3g2,mj2", "/media/Show/Show - S02E03 - Secret ending.mp4", "Show S02E03.mp4")]
    [InlineData("TvShows", "GetEpisodes", "mkv,webm", "/media/Show/Show - S02E03 - Secret ending.WEBM", "Show S02E03.webm")]
    // Never the path's own text: an "extension" the container list does not name is not taken.
    [InlineData("UserLibrary", "GetItem", "mov,mp4,m4a,3gp,3g2,mj2", "/media/Show/Show.S02E03.Secret.Ending", "Show S02E03.mov")]
    [InlineData("UserLibrary", "GetItem", null, "/media/Show/Show.S02E03.Secret.Ending", "Show S02E03")]
    public async Task AGuardedEpisodeLeavesTheFilterWithAFileNameWebCanDownloadUnder(string controller, string action, string? container, string path, string fileName)
    {
        using var f = new Fixture();
        var dto = f.Episode();
        dto.SeriesName = "Show"; dto.Container = container; dto.Path = path;
        object value = action == "GetEpisodes" ? new QueryResult<BaseItemDto> { Items = [dto], TotalRecordCount = 1 } : dto;
        await f.Invoke(value, controller, action);
        Assert.NotNull(dto.Path);
        Assert.Equal(fileName, System.Text.RegularExpressions.Regex.Replace(dto.Path, @"^.*[\\/]", string.Empty));
        Assert.DoesNotContain("Secret", dto.Path, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("Ending", dto.Path, StringComparison.OrdinalIgnoreCase);
        // A second pass over the same DTO (nested results are filtered again) changes nothing.
        var once = dto.Path;
        await f.Invoke(value, controller, action);
        Assert.Equal(once, dto.Path);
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

    // GET /Items/{id} and /Items/{id}/PlaybackInfo describe the same files. A film's version names stay: they are what the
    // version selector shows.
    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task ThePlaybackAnswerIsScrubbedLikeTheItemsOwnFiles(bool film, bool playback)
    {
        using var f = new Fixture();
        MediaBrowser.Controller.Entities.BaseItem title = film
            ? new MediaBrowser.Controller.Entities.Movies.Movie { Id = Guid.NewGuid() }
            : new MediaBrowser.Controller.Entities.TV.Episode { Id = Guid.NewGuid(), SeriesId = f.Series };
        f.Library.Setup(l => l.GetItemById(title.Id)).Returns(title);
        var state = new UserSpoilerBlur { Series = { [f.Series.ToString("N")] = new() }, Movies = { [title.Id.ToString("N")] = new() } };
        f.Save(state);
        var source = new MediaSourceInfo
        {
            Name = "Secret", Path = "/Secret.mkv",
            MediaStreams = [new MediaStream { Title = "Secret", Comment = "Secret", Path = "/embedded", DeliveryUrl = "/Videos/1/Subtitles/0/Stream.srt" },
                new MediaStream { IsExternal = true, Title = "Secret", Path = "/Secret.srt", DeliveryUrl = "/Videos/1/Subtitles/1/Stream.srt" },
                new MediaStream { IsExternal = true, IsExternalUrl = true, Path = "https://provider/Secret.srt", DeliveryUrl = "https://provider/Secret.srt" }],
            MediaAttachments = [new MediaAttachment { FileName = "Secret.ttf", Comment = "Secret", Codec = "ttf" }],
        };
        if (playback) await f.Invoke(new MediaBrowser.Model.MediaInfo.PlaybackInfoResponse { MediaSources = [source] }, "MediaInfo", "GetPlaybackInfo", routeItem: title.Id);
        else await f.Invoke(new BaseItemDto { Id = title.Id, Type = film ? BaseItemKind.Movie : BaseItemKind.Episode, SeriesId = film ? null : f.Series, MediaSources = [source] }, "UserLibrary", "GetItem");
        Assert.Equal(film ? "Secret" : null, source.Name); Assert.Null(source.Path);
        Assert.All(source.MediaStreams, stream => { Assert.Null(stream.Title); Assert.Null(stream.Comment); });
        Assert.Equal(new[] { "/embedded", null, null }, source.MediaStreams.Select(stream => stream.Path));
        Assert.Equal(new[] { "/Videos/1/Subtitles/0/Stream.srt", "/Videos/1/Subtitles/1/Stream.srt", null }, source.MediaStreams.Select(stream => stream.DeliveryUrl));
        var attachment = Assert.Single(source.MediaAttachments);
        Assert.Null(attachment.FileName); Assert.Null(attachment.Comment); Assert.Equal("ttf", attachment.Codec);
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

    // A picture with a version in its address stays in the browser for a year, unasked: only another version covers it.
    [Theory]
    [InlineData(BaseItemKind.Movie)]
    [InlineData(BaseItemKind.Episode)]
    public async Task TheScenesOfATitleHaveOtherVersionsOnceItIsGuardedAndOnceItIsWatched(BaseItemKind kind)
    {
        using var f = new Fixture();
        var id = Guid.NewGuid();
        async Task<string?[]> Scenes(bool played)
        {
            var item = f.Episode(played);
            (item.Id, item.Type) = (id, kind);
            item.Chapters = [new ChapterInfo { Name = "One", ImageTag = "0123abcd" }, new ChapterInfo { Name = "Two", ImageTag = "4567cdef" }, new ChapterInfo { Name = "No picture" }];
            await f.Invoke(item);
            return [.. item.Chapters.Select(scene => scene.ImageTag)];
        }

        f.Save(new UserSpoilerBlur());
        Assert.Equal(["0123abcd", "4567cdef", null], await Scenes(played: false));

        var state = new UserSpoilerBlur();
        state.Movies[id.ToString("N")] = new();
        state.Series[f.Series.ToString("N")] = new();
        f.Save(state);
        var guarded = await Scenes(played: false);
        var watched = await Scenes(played: true);
        Assert.Equal(guarded, await Scenes(played: false));
        Assert.All(guarded.Zip(watched).Take(2), pair => Assert.NotEqual(pair.First, pair.Second));
        Assert.Null(guarded[2]);
        // With the person's own mark behind it, the version still says which picture and whose it is.
        Assert.All(guarded.Concat(watched).OfType<string>(), tag => Assert.NotNull(ImageTagDecoration.Parse(tag).CacheBust));
        Assert.Equal(["0123abcd", "4567cdef"], guarded.OfType<string>().Select(tag => ImageTagDecoration.StripAll(SpoilerIdentityService.AppendMarker(tag, "ba9876543210"))));
        Assert.True(SpoilerIdentityService.TryParseMarker(SpoilerIdentityService.AppendMarker(guarded[0]!, "ba9876543210"), out _, out var whose) && whose == "ba9876543210");
    }

    // An episode's answer names pictures of its season, and of the series where the season has none. Season 2 on is covered until
    // it is started, a series never is.
    [Theory]
    [InlineData(2, false, true, false)]
    [InlineData(2, true, true, true)]
    [InlineData(1, true, false, false)]
    public async Task ThePicturesOfItsSeasonThatAnEpisodeNamesHaveOtherVersionsOnceTheSeriesIsGuarded(int number, bool artwork, bool marked, bool backdropMarked)
    {
        using var f = new Fixture();
        f.Plugin.Plugin.Configuration.SpoilerBlurArtwork = artwork;
        var (season, episode) = (Guid.NewGuid(), Guid.NewGuid());
        async Task<BaseItemDto> Answer(bool ofSeries = false, bool played = false)
        {
            var item = f.Episode(played);
            var owner = ofSeries ? f.Series : season;
            (item.Id, item.SeasonId, item.ParentIndexNumber) = (episode, season, number);
            (item.ParentPrimaryImageItemId, item.ParentPrimaryImageTag, item.ParentThumbItemId, item.ParentThumbImageTag) = (owner, "0a", owner, "0b");
            (item.ParentBackdropItemId, item.ParentBackdropImageTags, item.SeriesPrimaryImageTag) = (owner, ["0c"], "0d");
            await f.Invoke(item);
            Assert.Equal(["0a", "0b", "0c", "0d"], new[] { item.ParentPrimaryImageTag, item.ParentThumbImageTag, item.ParentBackdropImageTags[0], item.SeriesPrimaryImageTag }.Select(ImageTagDecoration.StripAll));
            return item;
        }

        var guarded = await Answer();
        Assert.Equal((marked, marked, backdropMarked, false), (guarded.ParentPrimaryImageTag != "0a", guarded.ParentThumbImageTag != "0b", guarded.ParentBackdropImageTags[0] != "0c", guarded.SeriesPrimaryImageTag != "0d"));
        Assert.Equal(marked, (await Answer(played: true)).ParentPrimaryImageTag != guarded.ParentPrimaryImageTag);
        var series = await Answer(ofSeries: true);
        Assert.Equal(("0a", "0b", "0c"), (series.ParentPrimaryImageTag, series.ParentThumbImageTag, series.ParentBackdropImageTags[0]));
        f.Save(new UserSpoilerBlur());
        Assert.Equal("0a", (await Answer()).ParentPrimaryImageTag);
    }

    [Theory]
    [InlineData(2, true, true)]
    [InlineData(2, false, false)]
    [InlineData(1, true, false)]
    public async Task ThePicturesASearchHintNamesHaveOtherVersionsOnceTheTitleIsGuarded(int number, bool artwork, bool backdropOfSeason)
    {
        using var f = new Fixture(); Viewer(f);
        f.Plugin.Plugin.Configuration.SpoilerBlurArtwork = artwork;
        var season = new MediaBrowser.Controller.Entities.TV.Season { Id = Guid.NewGuid(), SeriesId = f.Series, IndexNumber = number };
        var episode = new MediaBrowser.Controller.Entities.TV.Episode { Id = Guid.NewGuid(), SeriesId = f.Series, SeasonId = season.Id, ParentIndexNumber = number };
        var film = new MediaBrowser.Controller.Entities.Movies.Movie { Id = Guid.NewGuid() };
        foreach (var item in new MediaBrowser.Controller.Entities.BaseItem[] { season, episode, film }) f.Library.Setup(l => l.GetItemById(item.Id)).Returns(item);
        async Task<(bool Primary, bool Thumb, bool Backdrop)> Marked(MediaBrowser.Controller.Entities.BaseItem item, Guid owner)
        {
            var hint = new MediaBrowser.Model.Search.SearchHint { Id = item.Id, Type = item.GetBaseItemKind(), Name = "Hit", PrimaryImageTag = "0a", ThumbImageTag = "0b", ThumbImageItemId = owner.ToString("N"), BackdropImageTag = "0c", BackdropImageItemId = owner.ToString("N") };
            await f.Invoke(new MediaBrowser.Model.Search.SearchHintResult([hint], 1), "Search", "GetSearchHints");
            Assert.Equal(["0a", "0b", "0c"], new[] { hint.PrimaryImageTag, hint.ThumbImageTag, hint.BackdropImageTag }.Select(ImageTagDecoration.StripAll));
            return (hint.PrimaryImageTag != "0a", hint.ThumbImageTag != "0b", hint.BackdropImageTag != "0c");
        }

        var state = new UserSpoilerBlur();
        state.Movies[film.Id.ToString("N")] = new();
        state.Series[f.Series.ToString("N")] = new();
        f.Save(state);
        Assert.Equal((true, true, artwork), await Marked(film, film.Id));
        Assert.Equal((true, true, artwork), await Marked(episode, episode.Id));
        Assert.Equal((true, number > 1, backdropOfSeason), await Marked(episode, season.Id));
        Assert.Equal((true, false, false), await Marked(episode, f.Series));
        Assert.Equal((number > 1, number > 1, backdropOfSeason), await Marked(season, season.Id));
        f.Save(new UserSpoilerBlur { Movies = { [Guid.NewGuid().ToString("N")] = new() } });
        foreach (var item in new MediaBrowser.Controller.Entities.BaseItem[] { film, episode, season }) Assert.Equal((false, false, false), await Marked(item, item.Id));
    }

    // GET /Items/{id}/Images lists a title's pictures with their versions.
    [Fact]
    public async Task TheListOfATitlesPicturesHasOtherVersionsOnceItIsGuarded()
    {
        using var f = new Fixture(); var viewer = Viewer(f);
        f.Plugin.Plugin.Configuration.SpoilerReplaceTitle = false;
        async Task<string> Version(Guid id)
        {
            var picture = new ImageInfo { ImageType = ImageType.Primary, ImageTag = "0a" };
            await f.Invoke(new List<ImageInfo> { picture }, "Image", "GetItemImageInfos", routeItem: id);
            Assert.Equal("0a", ImageTagDecoration.StripAll(picture.ImageTag));
            return picture.ImageTag;
        }

        var (hidden, watched) = (LibraryEpisode(f, viewer, played: false), LibraryEpisode(f, viewer, played: true));
        var protectedVersion = await Version(hidden);
        Assert.NotEqual("0a", protectedVersion);
        Assert.Equal("0a", await Version(watched));
        f.Save(new UserSpoilerBlur { Series = { [f.Series.ToString("N")] = new() }, Prefs = new() { HideEpisodeThumbnails = false } });
        var visibleVersion = await Version(hidden);
        Assert.NotEqual(protectedVersion, visibleVersion);
        Assert.NotEqual("0a", visibleVersion);
        f.Save(new UserSpoilerBlur { Movies = { [Guid.NewGuid().ToString("N")] = new() } });
        Assert.Equal("0a", await Version(hidden));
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
    public async Task EpisodesWithoutUserDataReadTheViewerOnce()
    {
        using var f = new Fixture(); var viewer = Viewer(f);
        var hidden = LiteEpisode(f, viewer, false); var watched = LiteEpisode(f, viewer, true); var alsoHidden = LiteEpisode(f, viewer, false);
        await f.Invoke(new QueryResult<BaseItemDto> { Items = [hidden, watched, alsoHidden], TotalRecordCount = 3 });
        Assert.Equal("Season 2, Episode 3", hidden.Name); Assert.NotEqual("Secret plot", hidden.Overview);
        Assert.Equal("Season 2, Episode 3", alsoHidden.Name);
        Assert.Equal("Secret ending", watched.Name); Assert.Equal("Secret plot", watched.Overview);
        f.Users.Verify(u => u.GetUserById(f.User), Times.Once);
        // Only who they are is used, so the next response does not read them again.
        var next = LiteEpisode(f, viewer, false); await f.Invoke(next, "UserLibrary", "GetItem");
        Assert.Equal("Season 2, Episode 3", next.Name);
        f.Users.Verify(u => u.GetUserById(f.User), Times.Once);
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
