using System.Reflection;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.HiddenContent;
using Jellyfin.Plugin.JellyfinEnhanced.Features.HiddenContent.Events;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.HiddenContent;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Http;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using JE.Tests.Features.SpoilerGuard;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Querying;
using MediaBrowser.Model.Search;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Mvc.Infrastructure;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Analytics;

namespace JE.Tests.Features.HiddenContent;

[Collection("Plugin singleton")]
public class PrivacyHiddenContentTests
{
    private static async Task<object?> Run(JE.Tests.ApiPluginFixture f, Guid user, string controller, string action, object body, string query = "", string? section = null, ILibraryManager? library = null)
    {
        var http = new DefaultHttpContext { User = PrivacyPolicyTests.Principal(user) };
        http.Request.QueryString = new QueryString(query);
        var route = new RouteData(); route.Values["controller"] = controller; route.Values["action"] = action; if (section != null) route.Values["sectionType"] = section;
        var context = new ActionContext(http, route, new ActionDescriptor());
        var filters = new List<IFilterMetadata>();
        var executed = new ActionExecutedContext(context, filters, new object()) { Result = new ObjectResult(body) };
        var calls = 0;
        await new HiddenContentResponseFilter(f.Core.Manager, f.Core.Logger, library ?? Mock.Of<ILibraryManager>()).OnActionExecutionAsync(
            new ActionExecutingContext(context, filters, new Dictionary<string, object?>(), new object()),
            () => { calls++; return Task.FromResult(executed); });
        Assert.Equal(1, calls);
        return Assert.IsType<ObjectResult>(executed.Result).Value;
    }
    private static UserHiddenContent Hide(Guid item, string scope = "global", string type = "Movie") => new()
    { Items = new() { ["entry"] = new HiddenContentItem { ItemId = item.ToString("D").ToUpperInvariant(), Type = type, HideScope = scope } } };
    private static void Save(JE.Tests.ApiPluginFixture f, Guid user, UserHiddenContent data)
    { f.Core.Manager.SaveUserConfiguration(user.ToString("N"), "hidden-content.json", data); HiddenContentResponseFilter.InvalidateUser(user.ToString("N")); }
    private static QueryResult<BaseItemDto> Rows(params BaseItemDto[] items) => new(5, 20, items);

    [Theory]
    [InlineData("Items", "GetItems")]
    [InlineData("Items", "GetItemsByUserIdLegacy")]
    [InlineData("Items", "GetResumeItems")]
    [InlineData("Items", "GetResumeItemsLegacy")]
    [InlineData("TvShows", "GetNextUp")]
    [InlineData("TvShows", "GetUpcomingEpisodes")]
    [InlineData("Suggestions", "GetSuggestions")]
    [InlineData("Suggestions", "GetSuggestionsLegacy")]
    [InlineData("Library", "GetSimilarItems")]
    public async Task GlobalHideRemovesItemsAndKeepsThePagesOfTheResultAcrossRoutes(string controller, string action)
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = true;
        var user = Guid.NewGuid(); var hidden = Guid.NewGuid(); var kept = Guid.NewGuid(); Save(f, user, Hide(hidden));
        var source = Rows(new BaseItemDto { Id = hidden }, new() { Id = kept });
        var result = Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user, controller, action, source));
        Assert.Equal(kept, Assert.Single(result.Items).Id); Assert.Equal(20, result.TotalRecordCount); Assert.Equal(5, result.StartIndex);
        Assert.Equal(2, source.Items.Count); // filtering must not alter the shared source collection
        var other = Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, Guid.NewGuid(), controller, action, source));
        Assert.Equal(2, other.Items.Count);
    }

    // Jellyfin lists a new episode, or a new season, before it has read it in. Until then it does not name the show.
    [Fact]
    public async Task ANewEpisodeOfAHiddenShowIsHiddenBeforeJellyfinNamesItsShow()
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = true;
        var user = Guid.NewGuid(); var library = new Mock<ILibraryManager>(); var before = BaseItem.LibraryManager;
        BaseItemDto New(BaseItem parent, BaseItem item, BaseItemKind kind)
        {
            item.Id = Guid.NewGuid(); item.ParentId = parent.Id; library.Setup(x => x.GetItemById(item.Id)).Returns(item);
            return new BaseItemDto { Id = item.Id, Type = kind, SeriesId = Guid.Empty };
        }

        Series Show() { var show = new Series { Id = Guid.NewGuid() }; library.Setup(x => x.GetItemById(show.Id)).Returns(show); return show; }
        var hidden = Show(); var other = Show(); Save(f, user, Hide(hidden.Id, type: "Series"));
        var season = new Season(); var newSeason = New(hidden, season, BaseItemKind.Season);
        var lost = new BaseItemDto { Id = Guid.NewGuid(), Type = BaseItemKind.Episode }; // gone again meanwhile
        var kept = New(other, new Episode(), BaseItemKind.Episode);
        var body = Rows(newSeason, New(season, new Episode(), BaseItemKind.Episode), New(hidden, new Episode(), BaseItemKind.Episode), kept, lost);
        BaseItem.LibraryManager = library.Object;
        try
        {
            var latest = Assert.IsAssignableFrom<IEnumerable<BaseItemDto>>(await Run(f, user, "UserLibrary", "GetLatestMedia", body.Items, library: library.Object));
            Assert.Equal([kept.Id, lost.Id], latest.Select(x => x.Id));
            var items = Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user, "Items", "GetItems", body, library: library.Object));
            Assert.Equal([kept.Id, lost.Id], items.Items.Select(x => x.Id));
            library.Setup(x => x.GetItemById(kept.Id)).Throws(new InvalidOperationException("busy")); // the rest stays filtered
            items = Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user, "Items", "GetItems", body, library: library.Object));
            Assert.Equal([kept.Id, lost.Id], items.Items.Select(x => x.Id));
        }
        finally { BaseItem.LibraryManager = before; }
    }

    // The button of a library card stored a show without saying that it is one. The page hid its episodes all the same.
    [Theory]
    [InlineData("")]
    [InlineData("Series")]
    public async Task TheEpisodesOfAHiddenShowAreHiddenAlsoWhenTheListDoesNotSayThatItIsAShow(string type)
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = true;
        var user = Guid.NewGuid(); var show = Guid.NewGuid(); var other = Guid.NewGuid(); Save(f, user, Hide(show, type: type));
        var body = Rows(new BaseItemDto { Id = show }, new() { Id = Guid.NewGuid(), SeriesId = show }, new() { Id = other, SeriesId = Guid.NewGuid() });
        Assert.Equal([other], Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user, "Items", "GetItems", body)).Items.Select(item => item.Id));
    }

    // Other apps search with /Search/Hints. A hint names the show of an episode, but not its id.
    [Theory]
    [InlineData("global", true)]
    [InlineData("nextup", false)]
    public async Task AnEpisodeOfAHiddenShowIsNotFoundBySearch(string scope, bool filtered)
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = true;
        var user = Guid.NewGuid(); var library = new Mock<ILibraryManager>(); var show = new Series { Id = Guid.NewGuid() }; var other = new Series { Id = Guid.NewGuid() };
        var list = Hide(show.Id, scope, "Series"); list.Settings.FilterSearch = true; Save(f, user, list);
        SearchHint Hint(BaseItem item, BaseItemKind kind) { item.Id = Guid.NewGuid(); library.Setup(x => x.GetItemById(item.Id)).Returns(item); return new() { Id = item.Id, Type = kind }; }
        foreach (var series in new[] { show, other }) library.Setup(x => x.GetItemById(series.Id)).Returns(series);
        var kept = Hint(new Episode { SeriesId = other.Id }, BaseItemKind.Episode); var film = Hint(new Movie(), BaseItemKind.Movie);
        SearchHint[] hints = [Hint(new Episode { SeriesId = show.Id }, BaseItemKind.Episode), Hint(new Season { SeriesId = show.Id }, BaseItemKind.Season), kept, film];
        var found = Assert.IsType<SearchHintResult>(await Run(f, user, "Search", "GetSearchHints", new SearchHintResult(hints, 4), library: library.Object));
        Assert.Equal(filtered ? [kept.Id, film.Id] : hints.Select(hint => hint.Id), found.SearchHints.Select(hint => hint.Id));
        Assert.Equal(filtered ? 2 : 4, found.TotalRecordCount);
        library.Verify(x => x.GetItemById(film.Id), Times.Never);

        // With "Filter Search" off, as it is by default, nothing is looked up for an answer that stays as it is.
        list.Settings.FilterSearch = false; Save(f, user, list); library.Invocations.Clear();
        found = Assert.IsType<SearchHintResult>(await Run(f, user, "Search", "GetSearchHints", new SearchHintResult(hints, 4), library: library.Object));
        Assert.Equal(4, found.SearchHints.Count); Assert.Empty(library.Invocations);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task HiddenTitlesStayHiddenWhileTheListCannotBeRead(bool afterASave)
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = true;
        var user = Guid.NewGuid(); var hidden = Guid.NewGuid(); Save(f, user, Hide(hidden));
        async Task<int> Shown() => Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user, "Items", "GetItems", Rows(new BaseItemDto { Id = hidden }))).Items.Count;
        Assert.Equal(0, await Shown());
        var path = Path.Combine(f.Core.ConfigRoot, user.ToString("N"), "hidden-content.json");
        File.WriteAllText(path, "{\"Items\":{\"cut\":");
        HiddenContentResponseFilter.InvalidateUser(user.ToString("N"));
        Assert.Equal(0, await Shown());
        if (afterASave) Save(f, user, new UserHiddenContent()); else File.Delete(path);
        HiddenContentResponseFilter.InvalidateUser(user.ToString("N"));
        Assert.Equal(1, await Shown());
    }

    // jellyfin-web offers a next page while startIndex + limit < total: 120 films shown 100 at a time, with 20 of the
    // first page hidden, must still say 120, or the last 20 cannot be reached.
    [Theory]
    [InlineData(0, 3, 3, 2)] // the whole result: what is hidden is not counted
    [InlineData(0, 120, 3, 120)] // the first page
    [InlineData(117, 120, 3, 120)] // the last page
    [InlineData(0, 0, 3, 0)] // no total was asked for
    public async Task OnlyACompleteResultCountsWithoutTheHiddenItems(int startIndex, int total, int returned, int expected)
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = true;
        var user = Guid.NewGuid(); var hidden = Guid.NewGuid(); var list = Hide(hidden); list.Settings.FilterSearch = true; Save(f, user, list);
        var items = Enumerable.Range(0, returned).Select(i => new BaseItemDto { Id = i == 0 ? hidden : Guid.NewGuid() }).ToArray();
        foreach (var (controller, action, section) in new[] { ("Items", "GetItems", (string?)null), ("HomeScreen", "GetSectionContent", "ContinueWatchingNextUp") })
        {
            var result = Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user, controller, action, new QueryResult<BaseItemDto>(startIndex, total, items), section: section));
            Assert.Equal((returned - 1, expected), (result.Items.Count, result.TotalRecordCount));
        }
        var hints = Assert.IsType<SearchHintResult>(await Run(f, user, "Search", "GetSearchHints", new SearchHintResult([.. items.Select(x => new SearchHint { Id = x.Id })], total)));
        Assert.Equal((returned - 1, expected), (hints.SearchHints.Count, hints.TotalRecordCount));
    }

    private static string Store(JE.Tests.ApiPluginFixture f, Guid user, string text)
    {
        var path = Path.Combine(f.Core.ConfigRoot, user.ToString("N"), "hidden-content.json");
        Directory.CreateDirectory(Path.GetDirectoryName(path)!); File.WriteAllText(path, text);
        HiddenContentResponseFilter.InvalidateUser(user.ToString("N"));
        return path;
    }

    private const string Film = "11111111-1111-1111-1111-111111111111", Show = "22222222-2222-2222-2222-222222222222";

    // One value that does not fit cost the whole list, and right after a start the server let everything through (#5697).
    [Theory]
    [InlineData("{\"Items\":{\"" + Film + "\":{\"ItemId\":\"" + Film + "\",\"SeasonNumber\":\"abc\"},\"" + Show + "\":{\"ItemId\":\"" + Show + "\",\"Type\":\"Series\"}},\"Settings\":{\"FilterSearch\":false}}", false)]
    [InlineData("{\"Items\":{\"" + Film + "\":5,\"" + Show + "\":{\"ItemId\":{},\"Type\":[],\"HideScope\":{}}},\"Settings\":{\"Enabled\":\"abc\",\"FilterLibrary\":\"abc\",\"FilterSearch\":\"abc\"}}", true)]
    [InlineData("{\"Items\":{\"" + Film + "\":{\"ItemId\":\"" + Film + "\",\"Type\":\"Movie\"},\"" + Show + "\":{\"ItemId\":\"" + Show + "\",\"Ty", true)]
    [InlineData("{\"Items\":{\"" + Film + "\":{\"ItemId\":\"" + Film + "\",\"Type\":\"Movie\"},\"" + Show + "\":", true)]
    public async Task WhatCanStillBeReadOfADamagedListStaysHiddenRightAfterAStart(string damaged, bool searchToo)
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = true;
        var user = Guid.NewGuid(); var path = Store(f, user, damaged); var other = Guid.NewGuid();
        for (var pageLoad = 0; pageLoad < 2; pageLoad++)
        {
            var body = Rows(new BaseItemDto { Id = Guid.Parse(Film) }, new() { Id = Guid.Parse(Show) }, new() { Id = Guid.NewGuid(), SeriesId = Guid.Parse(Show) }, new() { Id = other });
            Assert.Equal([other], Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user, "Items", "GetItems", body)).Items.Select(item => item.Id));
            var found = Assert.IsType<SearchHintResult>(await Run(f, user, "Search", "GetSearchHints", new SearchHintResult([new() { Id = Guid.Parse(Film) }], 1)));
            Assert.Equal(searchToo ? 0 : 1, found.SearchHints.Count);

            // JE's page asks for the list, which put the file aside.
            Assert.ThrowsAny<Exception>(() => new HiddenContentDocumentService(f.Core.Manager).LoadUserHiddenContentDocument(user.ToString("N"), () => null));
            HiddenContentResponseFilter.InvalidateUser(user.ToString("N"));
        }

        Assert.Equal(damaged, File.ReadAllText(path));
        Assert.Equal([path], Directory.GetFiles(Path.GetDirectoryName(path)!));
    }

    // A file that was busy says nothing about the list: what is known of it must not count as the list as last read.
    [Fact]
    public async Task AFileThatWasBusyAtTheStartDoesNotStandForTheListLater()
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = true;
        var user = Guid.NewGuid(); var path = Store(f, user, "{\"Items\":{\"" + Film + "\":{\"ItemId\":\"" + Film + "\"},\"");
        async Task<int> Shown() => Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user, "Items", "GetItems", Rows(new BaseItemDto { Id = Guid.Parse(Film) }))).Items.Count;
        using (new FileStream(path, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) await Shown();
        HiddenContentResponseFilter.InvalidateUser(user.ToString("N"));
        Assert.Equal(0, await Shown());
    }

    /// <summary>The controller as <paramref name="user"/> calls it, who may also manage the lists of others.</summary>
    private static JeHiddenContentController As(JE.Tests.ApiPluginFixture f, User user, BaseItem? item = null)
    {
        f.Plugin.Configuration.HiddenContentEnabled = f.Plugin.Configuration.HiddenContentAdmin = true;
        var users = new Mock<IUserManager>(); users.Setup(x => x.GetUserById(user.Id)).Returns(user);
        var library = new Mock<ILibraryManager>(); if (item != null) library.Setup(x => x.GetItemById<BaseItem>(item.Id, user)).Returns(item);
        var hidden = (JeHiddenContentController)JE.Tests.ApiAssetTests.Controller(typeof(JeHiddenContentController), f.Core, users.Object, library.Object, f.Core.Manager);
        hidden.HttpContext.User = PrivacyPolicyTests.Principal(user.Id, true);
        return hidden;
    }

    [Theory]
    [InlineData("save")]
    [InlineData("admin hide")]
    [InlineData("admin unhide")]
    [InlineData("Continue Watching hide")]
    [InlineData("Continue Watching unhide")]
    [InlineData("Next Up hide")]
    public void NothingIsSavedOverADamagedListAndItStaysWhereItIs(string route)
    {
        using var f = new JE.Tests.ApiPluginFixture();
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() }; var id = user.Id.ToString("N");
        var film = new Movie { Id = Guid.Parse(Film), Name = "Film" };
        const string Damaged = "{\"Items\":{\"kept\":{\"ItemId\":\"kept\",\"SeasonNumber\":\"abc\"}}}";
        var path = Store(f, user.Id, Damaged); var hidden = As(f, user, film);
        for (var attempt = 0; attempt < 2; attempt++)
        {
            var answer = Assert.IsType<ObjectResult>(route switch
            {
                "save" => hidden.SaveUserHiddenContent(id, new UserHiddenContent()),
                "admin hide" => hidden.AdminHideForUser(id, [new() { ItemId = "another" }]),
                "admin unhide" => hidden.AdminUnhideForUser(id, ["kept"]),
                "Continue Watching hide" => hidden.HideFromContinueWatching(Film),
                "Continue Watching unhide" => hidden.UnhideFromContinueWatching(Film),
                _ => hidden.HideFromNextUp(Film),
            });
            Assert.Equal(503, answer.StatusCode);
            var body = System.Text.Json.JsonSerializer.SerializeToElement(answer.Value);
            Assert.True(body.GetProperty("damaged").GetBoolean());
            var message = body.GetProperty("message").GetString()!;
            Assert.DoesNotContain("retry", message, StringComparison.OrdinalIgnoreCase);
            // Removals work without Hidden Content, and then it has no page.
            Assert.DoesNotContain("page", message, StringComparison.OrdinalIgnoreCase);
        }

        Assert.Equal(Damaged, File.ReadAllText(path));
        Assert.Equal([path], Directory.GetFiles(Path.GetDirectoryName(path)!));
    }

    // The way out for somebody who cannot get at the server's files.
    [Theory]
    [InlineData("{\"Items\":{\"" + Film + "\":{\"ItemId\":\"" + Film + "\",\"Name\":\"Film\"},\"" + Show + "\":{\"ItemId\":\"" + Show + "\",\"SeasonNumber\":\"abc\"}},\"Settings\":{\"FilterCalendar\":false}}", new[] { Film, Show }, false)]
    [InlineData("{\"Items\":{\"" + Film + "\":{\"ItemId\":\"" + Film + "\",\"Name\":\"Film\"},\"" + Show + "\":{\"Ite", new[] { Film, Show }, true)]
    [InlineData("{\"Items\":{\"$ref\":{\"ItemId\":\"" + Film + "\"},\"" + Show + "\":{\"ItemId\":\"" + Show + "\"}}}", new[] { Film, Show }, true)]
    [InlineData("not json", new string[0], true)]
    public async Task StartingAnewGoesOnWithWhatCanBeReadAndKeepsTheDamagedFile(string damaged, string[] left, bool filterCalendar)
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = true;
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() }; var id = user.Id.ToString("N");
        var path = Store(f, user.Id, damaged); var hidden = As(f, user);
        UserHiddenContent Asked() => System.Text.Json.JsonSerializer.Deserialize<UserHiddenContent>("{\"Items\":{},\"Settings\":{},\"StartAnew\":true}")!;

        Assert.IsType<OkObjectResult>(hidden.SaveUserHiddenContent(id, Asked()));
        var list = Assert.IsType<UserHiddenContent>(Assert.IsType<OkObjectResult>(hidden.GetUserHiddenContent(id)).Value);
        Assert.Equal(left, list.Items.Values.Select(item => item.ItemId));
        Assert.Equal(filterCalendar, list.Settings.FilterCalendar);
        Assert.Equal(damaged, File.ReadAllText(Assert.Single(Directory.GetFiles(Path.GetDirectoryName(path)!, "*.corrupt-*"))));
        Assert.DoesNotContain("StartAnew", File.ReadAllText(path), StringComparison.Ordinal);
        var shown = Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user.Id, "Items", "GetItems", Rows(new BaseItemDto { Id = Guid.Parse(Film) })));
        Assert.Equal(left.Length == 0 ? 1 : 0, shown.Items.Count);

        // Asked again, by another tab say: a list that reads is never started anew.
        f.Core.Manager.SaveUserConfiguration(id, "hidden-content.json", Hide(Guid.Parse(Show)));
        var good = File.ReadAllText(path);
        Assert.IsType<OkObjectResult>(hidden.SaveUserHiddenContent(id, Asked()));
        Assert.Equal(good, File.ReadAllText(path));
        Assert.Equal(2, Directory.GetFiles(Path.GetDirectoryName(path)!).Length);
    }

    [Fact]
    public async Task AListThatCannotBeReadIsLoggedAndLeftWhereItIs()
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = true;
        var user = Guid.NewGuid(); var path = Path.Combine(f.Core.ConfigRoot, user.ToString("N"), "hidden-content.json");
        Directory.CreateDirectory(Path.GetDirectoryName(path)!); File.WriteAllText(path, "{\"Items\":{\"kept\":");
        Assert.Single(Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user, "Items", "GetItems", Rows(new BaseItemDto { Id = Guid.NewGuid() }))).Items);
        Assert.Contains("entries will pass through unfiltered", string.Concat(Directory.GetFiles(f.Core.Root, "*.log").Select(File.ReadAllText)), StringComparison.Ordinal);
        Assert.Equal([path], Directory.GetFiles(Path.GetDirectoryName(path)!));
    }

    [Theory]
    [InlineData("{\"$ref\":\"1\"}")]
    [InlineData("{\"$values\":[]}")]
    public async Task MetadataShapedHiddenListStaysClosedColdAndWarm(string broken)
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = true;

        var cold = Guid.NewGuid();
        var coldPath = Path.Combine(f.Core.ConfigRoot, cold.ToString("N"), "hidden-content.json");
        Directory.CreateDirectory(Path.GetDirectoryName(coldPath)!);
        File.WriteAllText(coldPath, broken);
        await Run(f, cold, "Items", "GetItems", Rows(new BaseItemDto { Id = Guid.NewGuid() }));
        Assert.Contains("failed to read hidden-content.json", string.Concat(Directory.GetFiles(f.Core.Root, "*.log").Select(File.ReadAllText)), StringComparison.Ordinal);
        Assert.Equal(broken, File.ReadAllText(coldPath));
        Assert.Equal([coldPath], Directory.GetFiles(Path.GetDirectoryName(coldPath)!));

        var warm = Guid.NewGuid(); var hidden = Guid.NewGuid();
        Save(f, warm, Hide(hidden));
        async Task<int> Shown() => Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, warm, "Items", "GetItems", Rows(new BaseItemDto { Id = hidden }))).Items.Count;
        Assert.Equal(0, await Shown());
        var warmPath = Path.Combine(f.Core.ConfigRoot, warm.ToString("N"), "hidden-content.json");
        File.WriteAllText(warmPath, broken);
        HiddenContentResponseFilter.InvalidateUser(warm.ToString("N"));
        Assert.Equal(0, await Shown());
        Assert.Equal(broken, File.ReadAllText(warmPath));
        Assert.Equal([warmPath], Directory.GetFiles(Path.GetDirectoryName(warmPath)!));
    }

    // A request that read the file before a save must not cache what it read after the save cleared the cache.
    [Fact]
    public async Task AReadFromBeforeASaveIsNotCachedAfterIt()
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = true;
        var user = Guid.NewGuid(); var hidden = Guid.NewGuid();
        var source = Rows(new BaseItemDto { Id = hidden });
        using var held = new HeldRead(Path.Combine(f.Core.ConfigRoot, user.ToString("N"), "hidden-content.json"));
        var early = Task.Run(() => Run(f, user, "Items", "GetItems", source));
        await held.Opened();
        Save(f, user, Hide(hidden));
        held.Finish("{}");
        await early;
        Assert.Empty(Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user, "Items", "GetItems", source)).Items);
    }

    /// <summary>Remove from Continue Watching (or Next Up) for <paramref name="item"/>, over what is stored: the stored entry afterwards.</summary>
    private static HiddenContentItem Remove(JE.Tests.ApiPluginFixture f, BaseItem item, UserHiddenContent? stored, bool nextUp)
    {
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var users = new Mock<IUserManager>(); users.Setup(x => x.GetUserById(user.Id)).Returns(user);
        var library = new Mock<ILibraryManager>(); library.Setup(x => x.GetItemById<BaseItem>(item.Id, user)).Returns(item);
        if (stored != null) Save(f, user.Id, stored);
        // The controller asks what the caller guards before it stores an episode's name.
        var identities = new RequestIdentityService(Mock.Of<ISessionManager>(), users.Object, new SpoilerIdentityService(users.Object, f.Core.Logger, f.Core.Paths.Object), f.Core.Logger);
        using var resolver = new SpoilerUserResolver(f.Core.Manager, library.Object, f.Core.Logger, identities);
        using var next = SeriesProgressFake.Service(library.Object, users.Object, Mock.Of<IUserDataManager>(), f.Core.Logger);
        var redactor = new SpoilerSeerrRedactor(resolver, library.Object, users.Object, Mock.Of<IUserDataManager>(), next);
        var hidden = (JeHiddenContentController)JE.Tests.ApiAssetTests.Controller(typeof(JeHiddenContentController), f.Core, users.Object, library.Object, f.Core.Manager, redactor);
        hidden.HttpContext.User = PrivacyPolicyTests.Principal(user.Id);
        var id = item.Id.ToString("N");
        Assert.IsType<OkObjectResult>(nextUp ? hidden.HideFromNextUp(id) : hidden.HideFromContinueWatching(id));
        return Assert.Single(f.Core.Manager.GetUserConfiguration<UserHiddenContent>(user.Id.ToString("N"), "hidden-content.json")!.Items).Value;
    }

    // Seerr results, the calendar and request rows match a global hide by its TMDB id, so removing the title from a home
    // row as well must not take the id (or the poster) off the stored entry.
    [Theory]
    [InlineData("D", false)]
    [InlineData("N", false)]
    [InlineData("D", true)]
    public void RemovingATitleFromAHomeRowKeepsTheTmdbIdOfItsGlobalHide(string keyFormat, bool nextUp)
    {
        using var f = new JE.Tests.ApiPluginFixture();
        var film = new Movie { Id = Guid.NewGuid(), Name = "Film" };
        var stored = new UserHiddenContent();
        stored.Items[film.Id.ToString(keyFormat)] = new() { ItemId = film.Id.ToString(keyFormat), Name = "Film", Type = "Movie", TmdbId = "603", PosterPath = "/poster.jpg", HideScope = "global" };
        var entry = Remove(f, film, stored, nextUp);
        Assert.Equal(("603", "/poster.jpg", "global"), (entry.TmdbId, entry.PosterPath, entry.HideScope));
    }

    // The ids are matched against films and series: an episode's own TMDB id could be another title's.
    [Fact]
    public void ANewHomeRowHideTakesTheTmdbIdOfAFilmButNotOfAnEpisode()
    {
        using var f = new JE.Tests.ApiPluginFixture();
        var film = new Movie { Id = Guid.NewGuid(), Name = "Film", ProviderIds = new() { ["Tmdb"] = "603" } };
        var episode = new Episode { Id = Guid.NewGuid(), Name = "Episode", ProviderIds = new() { ["Tmdb"] = "604" } };
        Assert.Equal("603", Remove(f, film, null, nextUp: false).TmdbId);
        Assert.Equal("", Remove(f, episode, null, nextUp: true).TmdbId);
    }

    [Fact]
    public async Task SeriesHideCascadesToEpisodesAndInvalidationRestoresImmediately()
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = true;
        var user = Guid.NewGuid(); var series = Guid.NewGuid(); Save(f, user, Hide(series, type: "Series"));
        var source = Rows(new BaseItemDto { Id = series }, new() { Id = Guid.NewGuid(), SeriesId = series }, new() { Id = Guid.NewGuid(), SeriesId = Guid.NewGuid() });
        Assert.Single(Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user, "Items", "GetItems", source)).Items);
        Save(f, user, new UserHiddenContent());
        Assert.Equal(3, Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user, "Items", "GetItems", source)).Items.Count);
    }

    [Theory]
    [InlineData("continuewatching", "GetResumeItems", true)]
    [InlineData("continuewatching", "GetItems", false)]
    [InlineData("homesections", "GetResumeItems", true)]
    [InlineData("homesections", "GetItems", false)]
    [InlineData("nextup", "GetResumeItems", false)]
    public async Task SurfaceScopesDoNotOverHideLibrary(string scope, string action, bool filtered)
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = true;
        var user = Guid.NewGuid(); var hidden = Guid.NewGuid(); Save(f, user, Hide(hidden, scope));
        var result = Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user, "Items", action, Rows(new BaseItemDto { Id = hidden })));
        Assert.Equal(filtered ? 0 : 1, result.Items.Count);
    }

    // "More like this" follows the rule of the details page it is on: titles hidden everywhere leave it, those taken out of
    // a home row stay, and "Filter Library" switches it.
    [Theory]
    [InlineData("global", true, true)]
    [InlineData("global", false, false)]
    [InlineData("continuewatching", true, false)]
    [InlineData("nextup", true, false)]
    [InlineData("homesections", true, false)]
    public async Task MoreLikeThisIsFilteredAsTheDetailsPageIs(string scope, bool filterLibrary, bool filtered)
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = true; var user = Guid.NewGuid(); var series = Guid.NewGuid(); var other = Guid.NewGuid();
        var data = Hide(series, scope, "Series"); data.Settings = new HiddenContentSettings { FilterLibrary = filterLibrary }; Save(f, user, data);
        var result = Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user, "Library", "GetSimilarItems", new QueryResult<BaseItemDto>(0, 2, [new() { Id = series }, new() { Id = other }])));
        Assert.Equal(filtered ? [other] : [series, other], result.Items.Select(item => item.Id));
        Assert.Equal(filtered ? 1 : 2, result.TotalRecordCount);
    }

    // Movies > Suggestions, in the web client and in other apps: rows of films, some headed by the name of a film.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task HiddenFilmsLeaveTheRowsOfMovieSuggestions(bool filterRecommendations)
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = true;
        var user = Guid.NewGuid(); var hidden = Guid.NewGuid(); var other = Guid.NewGuid(); var watched = Guid.NewGuid();
        var data = Hide(hidden); data.Settings = new HiddenContentSettings { FilterRecommendations = filterRecommendations }; Save(f, user, data);
        var reads = 0;
        RecommendationDto Row(string name, Guid about, params Guid[] films) => new() { BaselineItemName = name, CategoryId = about, RecommendationType = RecommendationType.SimilarToRecentlyPlayed, Items = [.. films.Select(id => new BaseItemDto { Id = id })] };
        IEnumerable<RecommendationDto> Rows() // as Jellyfin 12 answers: made while it is read
        {
            reads++;
            yield return Row("Watched", watched, hidden, other);
            yield return Row("The hidden film", hidden, other);
            yield return Row("Nothing else", watched, hidden);
        }

        var rows = Assert.IsAssignableFrom<IEnumerable<RecommendationDto>>(await Run(f, user, "Movies", "GetMovieRecommendations", Rows())).ToList();
        Assert.Equal(filterRecommendations ? ["Watched"] : ["Watched", "The hidden film", "Nothing else"], rows.Select(row => row.BaselineItemName));
        Assert.Equal(filterRecommendations ? [other] : [hidden, other], rows[0].Items!.Select(item => item.Id));
        Assert.Equal((watched, RecommendationType.SimilarToRecentlyPlayed, 1), (rows[0].CategoryId, rows[0].RecommendationType, reads));
    }

    [Theory]
    [InlineData("?Ids=abc", false)]
    [InlineData("?Ids=abc&Recursive=true", true)]
    [InlineData("?Ids=abc&ParentId=parent", true)]
    [InlineData("?SearchTerm=title", false)]
    public async Task MetadataResolverBypassAndSearchPreferenceAreHonored(string query, bool filtered)
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = true;
        var user = Guid.NewGuid(); var hidden = Guid.NewGuid(); Save(f, user, Hide(hidden));
        var result = Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user, "Items", "GetItems", Rows(new BaseItemDto { Id = hidden }), query));
        Assert.Equal(filtered ? 0 : 1, result.Items.Count);
    }

    [Fact]
    public async Task SearchHintsAndLazyLatestEnumerableUseTypedHandlers()
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = true;
        var user = Guid.NewGuid(); var hidden = Guid.NewGuid(); var kept = Guid.NewGuid(); var settings = Hide(hidden); settings.Settings.FilterSearch = true; Save(f, user, settings);
        var hints = new SearchHintResult(new[] { new SearchHint { Id = hidden }, new SearchHint { Id = kept } }, 2);
        var search = Assert.IsType<SearchHintResult>(await Run(f, user, "Search", "GetSearchHints", hints));
        Assert.Equal(kept, Assert.Single(search.SearchHints).Id); Assert.Equal(1, search.TotalRecordCount);
        var latest = (IEnumerable<BaseItemDto>)(await Run(f, user, "UserLibrary", "GetLatestMedia", new[] { hidden, kept }.Select(id => new BaseItemDto { Id = id })))!;
        Assert.Equal(kept, Assert.Single(latest).Id);
    }

    [Fact]
    public async Task RemoveContinueWatchingWorksWithMasterOffButRespectsUserSurfaceSwitch()
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = false; f.Plugin.Configuration.RemoveContinueWatchingEnabled = true;
        var user = Guid.NewGuid(); var hidden = Guid.NewGuid(); var settings = Hide(hidden, "continuewatching"); Save(f, user, settings);
        Assert.Empty(Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user, "Items", "GetResumeItems", Rows(new BaseItemDto { Id = hidden }))).Items);
        settings.Settings.FilterContinueWatching = false; Save(f, user, settings);
        Assert.Single(Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user, "Items", "GetResumeItems", Rows(new BaseItemDto { Id = hidden }))).Items);
        // The Continue Watching switch alone never reaches library listings, even for a global hide.
        Save(f, user, Hide(hidden));
        Assert.Single(Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user, "Items", "GetItems", Rows(new BaseItemDto { Id = hidden }))).Items);
    }

    // Both of the administrator's switches are off, as they are after an install: theirs is only the default of the one in the user's own settings.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ARemovedTitleStaysAwayForWhoTurnedTheRemovalOnThemselves(bool on)
    {
        using var f = new JE.Tests.ApiPluginFixture();
        var user = Guid.NewGuid(); var film = new Movie { Id = Guid.NewGuid() };
        async Task<int> Shown(string action) => Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user, "Items", action, Rows(new BaseItemDto { Id = film.Id }))).Items.Count;
        f.Core.Manager.SaveUserConfiguration(user.ToString("N"), "settings.json", new JellyfinEnhancedUserSettings { RemoveContinueWatchingEnabled = on });
        Save(f, user, Hide(film.Id));
        Assert.Equal(1, await Shown("GetItems")); // Hidden Content is off: a library shows everything.
        Save(f, user, Hide(film.Id, "continuewatching"));
        Assert.Equal(on ? 0 : 1, await Shown("GetResumeItems"));
        // Played again, it is back.
        using var usage = new UsageEventCounterService(f.Core.Paths.Object, f.Core.Logger);
        await new ContinueWatchingPlaybackConsumer(f.Core.Manager, usage, f.Core.Logger).OnEvent(new PlaybackStartEventArgs
        { Item = film, Session = new SessionInfo(Mock.Of<ISessionManager>(), NullLogger.Instance) { UserId = user } });
        Assert.Equal(1, await Shown("GetResumeItems"));
    }

    // Two tabs, two devices, or the page and an administrator: the page saves its whole list, made from the one it read a moment ago.
    [Fact]
    public void AListMadeFromAnOlderOneIsRefusedAndTakesNothingBack()
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = true;
        f.Core.Manager.UserConfigurationSaved += LiveState.Current.UserFileSaved; // as LivePushService does on a server
        var user = Guid.NewGuid(); var id = user.ToString("N");
        var page = (JeHiddenContentController)JE.Tests.ApiAssetTests.Controller(typeof(JeHiddenContentController), f.Core, Mock.Of<IUserManager>(), Mock.Of<ILibraryManager>(), f.Core.Manager);
        page.HttpContext.User = PrivacyPolicyTests.Principal(user);
        void Save(string key) => f.Core.Manager.RmwUserConfiguration<UserHiddenContent>(id, "hidden-content.json", list => { list.Items[key] = new HiddenContentItem { ItemId = key }; return 1; });
        IActionResult Send(params string[] keys) => page.SaveUserHiddenContent(id, new UserHiddenContent { Items = keys.ToDictionary(key => key, key => new HiddenContentItem { ItemId = key }) });
        string[] Stored() => [.. f.Core.Manager.GetUserConfiguration<UserHiddenContent>(id, "hidden-content.json").Items.Keys.Order()];

        // What the answer says is from before the read, although somebody saves before it is sent.
        Assert.IsType<OkObjectResult>(page.GetUserHiddenContent(id));
        Save("other");
        typeof(JeControllerBase).GetCustomAttribute<LiveStampAttribute>()!.OnResultExecuting(new ResultExecutingContext(new ActionContext(page.HttpContext, new RouteData(), new ActionDescriptor()), [], new OkResult(), page));
        page.Request.Headers[LiveState.Header] = page.Response.Headers[LiveState.Header];
        Assert.Equal(StatusCodes.Status409Conflict, Assert.IsAssignableFrom<IStatusCodeActionResult>(Send("mine")).StatusCode);
        Assert.Equal(["other"], Stored());

        // Read again, and once more from what its own save was answered.
        page.Response.Headers.Clear();
        Assert.IsType<OkObjectResult>(page.GetUserHiddenContent(id));
        page.Request.Headers[LiveState.Header] = page.Response.Headers[LiveState.Header];
        Assert.IsType<OkObjectResult>(Send("mine", "other"));
        page.Request.Headers[LiveState.Header] = LiveState.Current.For(id);
        Assert.IsType<OkObjectResult>(Send("mine", "more", "other"));
        // A page from before an update says nothing of it, and saves as it always did.
        page.Request.Headers.Remove(LiveState.Header);
        Assert.IsType<OkObjectResult>(Send("mine"));
        Assert.Equal(["mine"], Stored());
        // An administrator's page speaks of the administrator's own data, not of the list of somebody else.
        f.Plugin.Configuration.HiddenContentAdmin = true;
        var admin = Guid.NewGuid();
        page.HttpContext.User = PrivacyPolicyTests.Principal(admin, admin: true);
        page.Response.Headers.Clear();
        Assert.IsType<OkObjectResult>(page.GetUserHiddenContent(id));
        Assert.False(page.Response.Headers.ContainsKey(LiveState.Header));
        page.Request.Headers[LiveState.Header] = LiveState.Current.For(admin.ToString("N"));
        Assert.IsType<OkObjectResult>(Send("managed"));
        Assert.Equal(["managed"], Stored());
    }

    // The web client reads the list on every page load, long before the user removes anything.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task TheFirstRemovalTurnsFilteringOnUnlessTheUserTurnedItOff(bool turnedOff)
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.RemoveContinueWatchingEnabled = true;
        f.Plugin.Configuration.HiddenContentDefaultEnabled = false; f.Plugin.Configuration.HiddenContentDefaultFilterSearch = true;
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() }; var id = user.Id.ToString("N");
        var film = new Movie { Id = Guid.NewGuid(), Name = "Film" };
        var users = new Mock<IUserManager>(); users.Setup(x => x.GetUserById(user.Id)).Returns(user);
        var library = new Mock<ILibraryManager>(); library.Setup(x => x.GetItemById<BaseItem>(film.Id, user)).Returns(film);
        var hidden = (JeHiddenContentController)JE.Tests.ApiAssetTests.Controller(typeof(JeHiddenContentController), f.Core, users.Object, library.Object, f.Core.Manager);
        hidden.HttpContext.User = PrivacyPolicyTests.Principal(user.Id);
        var loaded = Assert.IsType<UserHiddenContent>(Assert.IsType<OkObjectResult>(hidden.GetUserHiddenContent(id)).Value);
        Assert.False(loaded.Settings.Enabled);
        if (turnedOff) Assert.IsType<OkObjectResult>(hidden.SaveUserHiddenContent(id, loaded));

        Assert.IsType<OkObjectResult>(hidden.HideFromContinueWatching(film.Id.ToString("N")));

        var stored = f.Core.Manager.GetUserConfiguration<UserHiddenContent>(id, "hidden-content.json");
        Assert.Equal((!turnedOff, true), (stored.Settings.Enabled, stored.Settings.FilterSearch));
        var row = Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user.Id, "Items", "GetResumeItems", Rows(new BaseItemDto { Id = film.Id })));
        Assert.Equal(turnedOff ? 1 : 0, row.Items.Count);
    }

    // The settings page holds the defaults of Hidden Content while both switches are off, and the user has no page for them: a row that is not
    // filtered would give the title back for good.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ARemovedTitleStaysAwayAlsoWhereTheDefaultsDoNotFilterItsRow(bool hiddenContent)
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = hiddenContent;
        f.Plugin.Configuration.HiddenContentDefaultFilterContinueWatching = f.Plugin.Configuration.HiddenContentDefaultFilterNextUp = f.Plugin.Configuration.HiddenContentDefaultFilterLibrary = false;
        var user = new User("viewer", "default", "default") { Id = Guid.NewGuid() }; var id = user.Id.ToString("N");
        var begun = new Movie { Id = Guid.NewGuid(), Name = "Film" }; var next = new Movie { Id = Guid.NewGuid(), Name = "Next" };
        var users = new Mock<IUserManager>(); users.Setup(x => x.GetUserById(user.Id)).Returns(user);
        var library = new Mock<ILibraryManager>();
        foreach (var film in new[] { begun, next }) library.Setup(x => x.GetItemById<BaseItem>(film.Id, user)).Returns(film);
        f.Core.Manager.SaveUserConfiguration(id, "settings.json", new JellyfinEnhancedUserSettings { RemoveContinueWatchingEnabled = true });
        var hidden = (JeHiddenContentController)JE.Tests.ApiAssetTests.Controller(typeof(JeHiddenContentController), f.Core, users.Object, library.Object, f.Core.Manager);
        hidden.HttpContext.User = PrivacyPolicyTests.Principal(user.Id);

        Assert.IsType<OkObjectResult>(hidden.HideFromContinueWatching(begun.Id.ToString("N")));
        Assert.IsType<OkObjectResult>(hidden.HideFromNextUp(next.Id.ToString("N")));

        async Task<int> Shown(string controller, string action, Movie film) => Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user.Id, controller, action, Rows(new BaseItemDto { Id = film.Id }))).Items.Count;
        Assert.Equal((0, 0), (await Shown("Items", "GetResumeItems", begun), await Shown("TvShows", "GetNextUp", next)));
        Assert.False(f.Core.Manager.GetUserConfiguration<UserHiddenContent>(id, "hidden-content.json").Settings.FilterLibrary); // The others stay the administrator's.
    }

    [Theory]
    [InlineData("nextup", 0, true)]
    [InlineData("nextup", 100, false)]
    [InlineData("continuewatching", 0, false)]
    [InlineData("continuewatching", 100, true)]
    public async Task MixedHomeSectionUsesEachItemsPlaybackState(string scope, long position, bool filtered)
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = true;
        var user = Guid.NewGuid(); var hidden = Guid.NewGuid(); Save(f, user, Hide(hidden, scope));
        var source = Rows(new BaseItemDto { Id = hidden, UserData = new UserItemDataDto { Key = "fixture", PlaybackPositionTicks = position } });
        var result = Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user, "HomeScreen", "GetSectionContent", source, section: "ContinueWatchingNextUp"));
        Assert.Equal(filtered ? 0 : 1, result.Items.Count);
    }

    [Theory]
    [InlineData("continuewatching", null)]
    [InlineData("homesections", "nextup")]
    public async Task ResumingAHiddenItemShowsItInContinueWatchingOnTheNextRequest(string scope, string? remainingScope)
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = true;
        var user = Guid.NewGuid(); var movie = new Movie { Id = Guid.NewGuid() }; Save(f, user, Hide(movie.Id, scope));
        // The first request caches the user's hidden content (30-second TTL) with the entry present.
        Assert.Empty(Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user, "Items", "GetResumeItems", Rows(new BaseItemDto { Id = movie.Id }))).Items);
        using var usage = new UsageEventCounterService(f.Core.Paths.Object, f.Core.Logger);
        await new ContinueWatchingPlaybackConsumer(f.Core.Manager, usage, f.Core.Logger).OnEvent(new PlaybackStartEventArgs
        { Item = movie, Session = new SessionInfo(Mock.Of<ISessionManager>(), NullLogger.Instance) { UserId = user } });
        // A Continue Watching hide is dropped and a home-sections hide demoted to Next Up...
        var saved = f.Core.Manager.GetUserConfiguration<UserHiddenContent>(user.ToString("N"), "hidden-content.json");
        Assert.Equal(remainingScope, saved.Items.Values.SingleOrDefault()?.HideScope);
        // ...and the very next request sees it, without waiting for the cache to expire.
        Assert.Single(Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user, "Items", "GetResumeItems", Rows(new BaseItemDto { Id = movie.Id }))).Items);
    }

    // A better file is a new title for Jellyfin, and the old one is removed.
    [Fact]
    public async Task AHiddenFilmWhoseFileIsReplacedIsNotInTheLibraryOnTheNextRequest()
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = true;
        var user = Guid.NewGuid();
        var (old, better) = (new Movie { Id = Guid.NewGuid(), Path = "/films/Film/Film WEBDL.mkv" }, new Movie { Id = Guid.NewGuid(), Path = "/films/Film/Film Bluray.mkv" });
        Save(f, user, Hide(old.Id));
        // This request keeps the list for 30 seconds.
        async Task<int> Shown() => Assert.IsType<QueryResult<BaseItemDto>>(await Run(f, user, "Items", "GetItems", Rows(new BaseItemDto { Id = better.Id }))).Items.Count;
        Assert.Equal(1, await Shown());
        var (library, users) = (new Mock<ILibraryManager>(), new Mock<IUserManager>());
        users.Setup(u => u.GetUsersIds()).Returns([user]);
        var hook = new ContinueWatchingLibraryHook(library.Object, f.Core.Manager, users.Object, f.Core.Logger);
        await hook.StartAsync(CancellationToken.None);
        library.Raise(l => l.ItemRemoved += null, library.Object, new ItemChangeEventArgs { Item = old });
        library.Raise(l => l.ItemAdded += null, library.Object, new ItemChangeEventArgs { Item = better });
        await hook.StopAsync(CancellationToken.None);
        Assert.Equal(0, await Shown());
    }
}
