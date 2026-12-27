using System.Reflection;
using Jellyfin.Data;
using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Nodes;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Bookmarks;
using Jellyfin.Plugin.JellyfinEnhanced.Transport;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Moq;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Admin.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Settings;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform;

namespace JE.Tests.Features.Platform;

[Collection("Plugin singleton")]
public class BootstrapContractTests
{
    private static JePlatformController Controller(ApiPluginFixture fixture, Guid user, bool admin, bool documents = true, params object[] services)
    {
        var maintenance = new MaintenanceModeService(Mock.Of<IUserManager>(), Mock.Of<ISessionManager>(), fixture.Core.Paths.Object, fixture.Core.Logger);
        var controller = ApiAssetTests.Controller(fixture.Core, new object[] { maintenance, documents ? fixture.Core.Manager : new object() }.Concat(services).ToArray());
        controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(user, admin);
        return controller;
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task TypedBootstrapPreservesProjectionDocumentsAndTokenScope(bool admin)
    {
        using var fixture = new ApiPluginFixture();
        var user = Guid.NewGuid();
        var other = Guid.NewGuid();
        fixture.Plugin.Configuration.SonarrUrl = "http://private.invalid";
        fixture.Plugin.Configuration.SonarrApiKey = "never-export-this-key";
        fixture.Core.Manager.SaveUserConfiguration(user.ToString("N"), "bookmark.json", new UserBookmark { Bookmarks = new() { ["mine"] = new BookmarkItem { Name = "My bookmark" } } });
        fixture.Core.Manager.SaveUserConfiguration(other.ToString("N"), "bookmark.json", new UserBookmark { Bookmarks = new() { ["other"] = new BookmarkItem { Name = "Other user" } } });
        var controller = Controller(fixture, user, admin);
        controller.Request.QueryString = new Microsoft.AspNetCore.Http.QueryString("?userId=" + other.ToString("N"));
        var body = Assert.IsType<BootstrapResponse>(Assert.IsType<JsonResult>(controller.GetBootstrap()).Value);
        Assert.Equal(user.ToString("N"), body.UserId);
        Assert.Equal(admin, body.UserSettings.Settings!.IsAdmin);
        Assert.Equal(admin, body.PrivateConfig != null);
        var bookmarks = (JeBookmarksController)ApiAssetTests.Controller(typeof(JeBookmarksController), fixture.Core, fixture.Core.Manager);
        bookmarks.HttpContext.User = controller.HttpContext.User;
        var bookmarkRead = Assert.IsType<BookmarkDocumentResponse>(Assert.IsType<JsonResult>(bookmarks.GetBookmarkDocument(user.ToString("N"))).Value);
        Assert.Equal(bookmarkRead.Revision, body.UserSettings.BookmarkSnapshot!.Revision);
        Assert.Equal(bookmarkRead.Document, body.UserSettings.BookmarkSnapshot.Document);
        Assert.Contains("mine", body.UserSettings.BookmarkSnapshot!.Document);
        Assert.DoesNotContain("other", body.UserSettings.BookmarkSnapshot!.Document);
        Assert.True(JsonNode.DeepEquals(JsonSerializer.SerializeToNode(body.PublicConfig), JsonSerializer.SerializeToNode(Assert.IsType<JsonResult>(controller.GetPublicConfig()).Value)));
        if (admin)
            Assert.True(JsonNode.DeepEquals(JsonSerializer.SerializeToNode(body.PrivateConfig), JsonSerializer.SerializeToNode(Assert.IsType<JsonResult>(controller.GetPrivateConfig()).Value)));
        var json = JsonSerializer.Serialize(body);
        await ValidateClientWire(body, admin);
        Assert.DoesNotContain("never-export-this-key", json);
        Assert.Equal(admin, json.Contains("private.invalid", StringComparison.Ordinal));
        Assert.True(JsonNode.DeepEquals(JsonSerializer.SerializeToNode(body.UserSettings.Settings), JsonSerializer.SerializeToNode(Assert.IsType<OkObjectResult>(ApiAssetTests.Sibling<JeSettingsController>(controller, fixture.Core, fixture.Core.Manager).GetUserSettingsSettings(user.ToString("N"))).Value)));
    }

    // A page of an older release that stays open across the update reads its list from "Bookmark" when
    // somebody signs in again, and saves the whole list. Without it, that save would leave one bookmark.
    [Fact]
    public void AnOlderPageThatStaysOpenKeepsEveryBookmarkWhenItSavesTheWholeList()
    {
        using var fixture = new ApiPluginFixture();
        var user = Guid.NewGuid().ToString("N");
        var stored = new BookmarkItem { ItemId = "item", TmdbId = "7", MediaType = "tv", Name = "Kept", Timestamp = 61.5, Label = "Scene", SeasonNumber = 1, EpisodeNumber = 2 };
        fixture.Core.Manager.SaveUserConfiguration(user, "bookmark.json", new UserBookmark { Bookmarks = new() { ["kept"] = stored } });
        var controller = Controller(fixture, Guid.Parse(user), false);

        var body = Assert.IsType<BootstrapResponse>(Assert.IsType<JsonResult>(controller.GetBootstrap()).Value);
        var page = body.UserSettings.Bookmark ?? new UserBookmark();
        page.Bookmarks["added"] = new BookmarkItem { ItemId = "other", Name = "Added on the old page" };
        var bookmarks = (JeBookmarksController)ApiAssetTests.Controller(typeof(JeBookmarksController), fixture.Core, fixture.Core.Manager);
        bookmarks.HttpContext.User = controller.HttpContext.User;
        Assert.IsType<OkObjectResult>(bookmarks.SaveUserBookmark(user, page));

        var saved = fixture.Core.Manager.ReadUserConfiguration<UserBookmark>(user, "bookmark.json").Bookmarks;
        Assert.Equal(new[] { "added", "kept" }, saved.Keys.Order());
        Assert.Equal(JsonSerializer.Serialize(stored), JsonSerializer.Serialize(saved["kept"]));
    }

    private const string KeptBookmark = "{\"Bookmarks\":{\"kept\":{\"ItemId\":\"\",\"TmdbId\":\"\",\"TvdbId\":\"\",\"MediaType\":\"\",\"Name\":\"\",\"Timestamp\":3,\"Label\":\"\",\"CreatedAt\":\"\",\"UpdatedAt\":\"\",\"SyncedFrom\":\"\",\"SeasonNumber\":null,\"EpisodeNumber\":null}}}";

    // The browser takes this answer whole or refuses it whole, so one odd value in one file would cost the person all of it.
    // "NaN" is a number for the reader of the bookmarks, and no answer can carry it: it counts as none, like any other word.
    [Theory]
    [InlineData("bookmark.json", "{\"Bookmarks\":{\"broken\":{\"Name\":\"n\",\"Timestamp\":\"NaN\"}}}", "Bookmark", "\"Name\":\"n\",\"Timestamp\":0,")]
    [InlineData("bookmark.json", "{\"Bookmarks\":{\"broken\":{\"Name\":\"n\",\"Timestamp\":\"abc\"}}}", "Bookmark", "\"Name\":\"n\",\"Timestamp\":0,")]
    [InlineData("shortcuts.json", "{\"Shortcuts\":[{\"Name\":\"GoToHome\",\"Key\":\"Q\",\"Label\":[]}]}", "Shortcuts", "\"Shortcuts\":[{\"Name\":\"GoToHome\",\"Key\":\"Q\",\"Label\":\"\",\"Category\":\"\"}]")]
    [InlineData("elsewhere.json", "{\"Region\":\"DE\",\"SeasonProviders\":\"abc\"}", "Elsewhere", "{\"Region\":\"DE\",\"Regions\":[],\"Services\":[],\"SeasonProviders\":true}")]
    [InlineData("bookmark.json", "{\"Bookmarks\":{\"kept\":{\"Timestamp\":\"3\",\"TvdbId\":null,\"Label\":null}}}", "Bookmark", KeptBookmark)]
    [InlineData("bookmark.json", "{\"Bookmarks\":{\"kept\":{\"Timestamp\":3},\"nothing\":null}}", "Bookmark", KeptBookmark)]
    [InlineData("elsewhere.json", "{\"Region\":null,\"Regions\":[null,\"DE\"],\"Services\":[null]}", "Elsewhere", "{\"Region\":\"\",\"Regions\":[\"DE\"],\"Services\":[],\"SeasonProviders\":true}")]
    [InlineData("shortcuts.json", "{\"Shortcuts\":[null,{\"Name\":\"GoToHome\",\"Key\":\"Q\"}]}", "Shortcuts", "\"Shortcuts\":[{\"Name\":\"GoToHome\",\"Key\":\"Q\",\"Label\":\"\",\"Category\":\"\"}]")]
    [InlineData("hidden-content.json", "{\"Items\":{\"kept\":{\"ItemId\":\"kept\",\"Name\":\"Kept\"},\"nothing\":null}}", "HiddenContent", "\"Items\":{\"kept\":{\"ItemId\":\"kept\",\"Name\":\"Kept\",")]
    [InlineData("settings.json", "{\"PauseScreenDelaySeconds\":\"9\",\"WatchProgressMode\":null}", "Settings", "\"PauseScreenDelaySeconds\":9,")]
    [InlineData("settings.json", "{\"RatingTagsSources\":[null,\"imdb\"],\"LanguageTagsPriority\":[null,\"en\"],\"TagGroupOrder\":[null,\"quality\"]}", "Settings", "\"RatingTagsSources\":[\"imdb\"]")]
    [InlineData("settings.json", "{\"TagLayoutLocks\":{\"abcdefabcdefabcdefabcdefabcdefab\":{\"Layout\":\"corners\",\"Slots\":[null,{\"Group\":\"quality\",\"Slot\":\"tl\"}]},\"nothing\":null}}", "Settings", "\"TagLayoutLocks\":{\"abcdefabcdefabcdefabcdefabcdefab\":")]
    [InlineData("settings.json", "{\"TagLayouts\":{\"Corners\":{\"Groups\":[null,{\"Group\":\"quality\",\"Slot\":\"tl\"}]}},\"TagKindLooks\":[null,{\"Kind\":\"quality\",\"Opacity\":80}]}", "Settings", "\"TagKindLooks\":[{\"Kind\":\"quality\",\"Opacity\":80,\"Scale\":null}]")]
    [InlineData("settings.json", "{\"TagShapeOverrides\":{\"Landscape\":{\"Layout\":\"bands\",\"Slots\":[null,{\"Group\":\"quality\",\"Slot\":\"top\"}]}}}", "Settings", "\"Slots\":[{\"Group\":\"quality\",\"Slot\":\"top\"}]")]
    [InlineData("settings.json", "{\"TagShapeOverrides\":{\"Landscape\":{\"Layout\":\"bands\",\"Slots\":{\"quality\":\"top\"}}}}", "Settings", "\"Slots\":[{\"Group\":\"quality\",\"Slot\":\"top\"}]")]
    public async Task AFileEditedByHandDoesNotCostThePersonTheStartAnswer(string file, string stored, string part, string read)
    {
        using var fixture = new ApiPluginFixture();
        var user = Guid.NewGuid();
        var directory = Directory.CreateDirectory(Path.Combine(fixture.Core.ConfigRoot, user.ToString("N"))).FullName;
        File.WriteAllText(Path.Combine(directory, file), stored);
        var result = Assert.IsType<JsonResult>(Controller(fixture, user, false).GetBootstrap());
        var serializer = Assert.IsType<JsonSerializerOptions>(result.SerializerSettings);
        var body = Assert.IsType<BootstrapResponse>(result.Value);
        Assert.Contains(read, JsonSerializer.SerializeToElement(body.UserSettings, serializer).GetProperty(part).GetRawText());
        Assert.Equal(stored, File.ReadAllText(Path.Combine(directory, file)));
        await ValidateClientWire(body, false, serializer);
    }

    [Fact]
    public async Task FailedDocumentsRemainExplicitNullAndDoNotFailTheBootstrap()
    {
        using var fixture = new ApiPluginFixture();
        var controller = Controller(fixture, Guid.NewGuid(), false, documents: false);
        var body = Assert.IsType<BootstrapResponse>(Assert.IsType<JsonResult>(controller.GetBootstrap()).Value);
        var documents = JsonSerializer.SerializeToElement(body.UserSettings);
        Assert.Equal(6, documents.EnumerateObject().Count());
        Assert.All(documents.EnumerateObject(), property => Assert.Equal(JsonValueKind.Null, property.Value.ValueKind));
        Assert.Null(body.PrivateConfig);
        await ValidateClientWire(body, false);
    }

    // Both are saved whole, so an empty stand-in for a stored file that cannot be read becomes the
    // next save. The bootstrap and the fallback endpoints report content that does not parse as failed,
    // and set the shortcuts aside once, as a save does, so the next read starts from the defaults instead of
    // failing on every page load. The bytes are kept beside the file. A hidden list stays where it is and is
    // reported every time: without its file everything the person hid would be shown (#5697).
    [Fact]
    public void UnreadableHiddenListAndShortcutsAreReportedAsFailedNotEmpty()
    {
        using var fixture = new ApiPluginFixture();
        var user = Guid.NewGuid();
        var directory = Path.Combine(fixture.Core.ConfigRoot, user.ToString("N"));
        Directory.CreateDirectory(directory);
        const string Stored = "{\"Items\":{\"kept\":";
        void Store(string file) => File.WriteAllText(Path.Combine(directory, file), Stored);
        void AssertSetAside(int times)
        {
            Assert.False(File.Exists(Path.Combine(directory, "shortcuts.json")));
            var copies = Directory.GetFiles(directory, "shortcuts.json.corrupt-*");
            Assert.Equal(times, copies.Length);
            Assert.All(copies, copy => Assert.Equal(Stored, File.ReadAllText(copy)));
            Assert.Equal(Stored, File.ReadAllText(Path.Combine(directory, "hidden-content.json")));
            Assert.Empty(Directory.GetFiles(directory, "hidden-content.json.corrupt-*"));
        }
        Store("hidden-content.json");
        Store("shortcuts.json");
        var controller = Controller(fixture, user, false);

        var body = Assert.IsType<BootstrapResponse>(Assert.IsType<JsonResult>(controller.GetBootstrap()).Value);
        Assert.Null(body.UserSettings.HiddenContent);
        Assert.Null(body.UserSettings.Shortcuts);
        AssertSetAside(1);

        Store("shortcuts.json");
        var hidden = ApiAssetTests.Sibling<Jellyfin.Plugin.JellyfinEnhanced.Features.HiddenContent.JeHiddenContentController>(controller, fixture.Core, fixture.Core.Manager, Mock.Of<IUserManager>());
        Assert.Equal(500, Assert.IsAssignableFrom<ObjectResult>(hidden.GetUserHiddenContent(user.ToString("N"))).StatusCode);
        var settings = ApiAssetTests.Sibling<JeSettingsController>(controller, fixture.Core, fixture.Core.Manager);
        Assert.Equal(500, Assert.IsAssignableFrom<ObjectResult>(settings.GetUserSettingsShortcuts(user.ToString("N"))).StatusCode);
        AssertSetAside(2);

        Assert.Equal(500, Assert.IsAssignableFrom<ObjectResult>(hidden.GetUserHiddenContent(user.ToString("N"))).StatusCode);
        Assert.IsType<OkObjectResult>(settings.GetUserSettingsShortcuts(user.ToString("N")));
    }

    // This verifies the generated browser boundary against actual server serialization,
    // not a separately maintained mock of the DTO shape. Node is also required by the build gate.
    private static Task ValidateClientWire(BootstrapResponse body, bool admin, JsonSerializerOptions? options = null)
        => NodeScenarios.Run("tests/frontend/contracts/check-wire.mjs", [body.UserId, admin ? "true" : "false"], JsonSerializer.Serialize(body, options));

    [Fact]
    public async Task BootstrapContractSurvivesJellyfinSerializationOptions()
    {
        using var fixture = new ApiPluginFixture();
        var controller = Controller(fixture, Guid.NewGuid(), false);
        var result = Assert.IsType<JsonResult>(controller.GetBootstrap());
        var body = Assert.IsType<BootstrapResponse>(result.Value);
        var serializer = Assert.IsType<JsonSerializerOptions>(result.SerializerSettings);
        Assert.Equal(System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull, Jellyfin.Extensions.Json.JsonDefaults.Options.DefaultIgnoreCondition);
        Assert.Equal(System.Text.Json.Serialization.JsonIgnoreCondition.Never, serializer.DefaultIgnoreCondition);
        Assert.True(serializer.IsReadOnly);
        await ValidateClientWire(body, false, serializer);
    }

    [Theory]
    [InlineData("missing")]
    [InlineData("legacy")]
    [InlineData("full")]
    public async Task SpoilerStateWireAcceptsEmptyLegacyAndPopulatedDocuments(string document)
    {
        using var fixture = new ApiPluginFixture();
        fixture.Plugin.Configuration.SpoilerBlurEnabled = true;
        var user = Guid.NewGuid();
        var seriesId = new string('a', 32);
        var state = new UserSpoilerBlur
        {
            Series = new() { [seriesId] = new() { SeriesId = seriesId, SeriesName = "Series" } },
            Movies = new() { [new string('b', 32)] = new() { MovieName = "Movie" } },
            Collections = new() { [new string('c', 32)] = new() { CollectionName = "Collection" } },
            PendingTmdb = new() { ["movie:42"] = new() { MediaType = "movie", TmdbId = "42" } },
            Prefs = new() { HideRatings = false, HideCast = true, SkipDisableConfirm = true }
        };
        if (document == "legacy")
            fixture.Core.Manager.SaveUserConfiguration(user.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, new { state.Series });
        else if (document == "full")
            fixture.Core.Manager.SaveUserConfiguration(user.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        // A viewer with no library, rating or tag limits: every entry is sent.
        var viewer = new Jellyfin.Database.Implementations.Entities.User("viewer", "default", "default") { Id = user };
        viewer.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllFolders, true);
        var users = new Mock<IUserManager>(); users.Setup(x => x.GetUserById(user)).Returns(viewer);
        var controller = Controller(fixture, user, false, true, users.Object, Mock.Of<ILibraryManager>());
        var endpoint = Assert.IsType<OkObjectResult>(ApiAssetTests.SiblingOf<JeSpoilerGuardController>(controller).GetSpoilerBlurSeries());
        var bootstrap = Assert.IsType<JsonResult>(controller.GetBootstrap());
        foreach (var fromBootstrap in new[] { false, true })
        {
            var options = fromBootstrap ? Assert.IsType<JsonSerializerOptions>(bootstrap.SerializerSettings) : Jellyfin.Extensions.Json.JsonDefaults.Options;
            await NodeScenarios.Run("tests/frontend/contracts/check-spoiler-wire.mjs", [fromBootstrap ? "bootstrap" : "endpoint"],
                JsonSerializer.Serialize(fromBootstrap ? bootstrap.Value : endpoint.Value, options));
        }
    }

    // What pages showed last may name titles: it is not shown again once the user hides or guards another one, on whatever device.
    [Fact]
    public void WhatABrowserKeepsOfPagesGoesByTheTitlesTheUserHidesAndGuards()
    {
        using var fixture = new ApiPluginFixture();
        fixture.Plugin.Configuration.SpoilerBlurEnabled = true;
        Jellyfin.Plugin.JellyfinEnhanced.Shared.Live.LiveState.Current.ConfigurationSaved(fixture.Plugin.Configuration);
        fixture.Core.Manager.UserConfigurationSaved += Jellyfin.Plugin.JellyfinEnhanced.Shared.Live.LiveState.Current.UserFileSaved; // as LivePushService does
        var user = Guid.NewGuid();
        var viewer = new Jellyfin.Database.Implementations.Entities.User("viewer", "default", "default") { Id = user };
        viewer.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllFolders, true);
        var users = new Mock<IUserManager>(); users.Setup(x => x.GetUserById(user)).Returns(viewer);
        string Kept() => Assert.IsType<BootstrapResponse>(Assert.IsType<JsonResult>(Controller(fixture, user, false, true, users.Object, Mock.Of<ILibraryManager>()).GetBootstrap()).Value).Live.Kept;

        var first = Kept();
        Assert.NotEmpty(first);
        Assert.Equal(first, Kept());
        fixture.Core.Manager.SaveUserConfiguration(user.ToString("N"), "hidden-content.json", new UserHiddenContent { Items = new() { ["movie-1"] = new() { Name = "Hidden" } } });
        var hidden = Kept();
        fixture.Core.Manager.SaveUserConfiguration(user.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, new UserSpoilerBlur { Movies = new() { [new string('b', 32)] = new() { MovieName = "Movie" } } });
        var guarded = Kept();
        Assert.Equal(3, new[] { first, hidden, guarded }.Distinct().Count());
        Assert.Equal(guarded, Kept());

        File.WriteAllText(Path.Combine(fixture.Core.ConfigRoot, user.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName), "{ damaged");
        Assert.Empty(Kept());
    }

    // An API key has the empty id. Jellyfin throws when asked for that user, and each call left a long trace in its log.
    [Fact]
    public void AnApiKeyIsNoPersonSoItIsRefusedAndNoFilesAreMadeForIt()
    {
        using var fixture = new ApiPluginFixture();
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(Guid.Empty)).Throws(new ArgumentException("Guid can't be empty"));
        Assert.IsType<ForbidResult>(Controller(fixture, Guid.Empty, true, true, users.Object, Mock.Of<ILibraryManager>()).GetBootstrap());
        Assert.False(Directory.Exists(Path.Combine(fixture.Core.ConfigRoot, Guid.Empty.ToString("N"))));
    }

    [Fact]
    public void BootstrapRequiresTokenIdentityAndHasNoStoreAuthorizationMetadata()
    {
        using var fixture = new ApiPluginFixture();
        var controller = Controller(fixture, Guid.NewGuid(), false);
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity());
        Assert.IsType<ForbidResult>(controller.GetBootstrap());
        var method = typeof(JePlatformController).GetMethod(nameof(JePlatformController.GetBootstrap))!;
        Assert.NotNull(method.GetCustomAttribute<AuthorizeAttribute>());
        var cache = method.GetCustomAttribute<ResponseCacheAttribute>()!;
        Assert.True(cache.NoStore);
        Assert.Equal(ResponseCacheLocation.None, cache.Location);
    }
}
