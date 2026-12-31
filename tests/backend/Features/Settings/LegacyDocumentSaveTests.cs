using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Bookmarks;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Settings;
using Microsoft.AspNetCore.Mvc;

namespace JE.Tests.Features.Settings;

/// <summary>
/// The saves that send a whole document (older clients, the shortcut editor). A stored document that cannot be read may
/// still hold the user's data, so it is kept beside its place; a first save and a readable document go through.
/// </summary>
[Collection("Plugin singleton")]
public class LegacyDocumentSaveTests
{
    private const string User = "abcdefabcdefabcdefabcdefabcdefab";

    private static string PathOf(ApiPluginFixture f, string file) => Path.Combine(f.Core.ConfigRoot, User, file);

    private static string Store(ApiPluginFixture f, string file, string text)
    {
        var path = PathOf(f, file);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, text);
        return path;
    }

    private static T Controller<T>(ApiPluginFixture f) where T : ControllerBase
    {
        var controller = (T)ApiAssetTests.Controller(typeof(T), f.Core, f.Core.Manager);
        controller.HttpContext.User = JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.ParseExact(User, "N"));
        return controller;
    }

    // A document the user changed, so that a save has something to write.
    private static IActionResult Save(ApiPluginFixture f, string file) => file switch
    {
        "settings.json" => Controller<JeSettingsController>(f).SaveUserSettingsSettings(User, new JellyfinEnhancedUserSettings { AutoPauseEnabled = !new JellyfinEnhancedUserSettings().AutoPauseEnabled }),
        "shortcuts.json" => Controller<JeSettingsController>(f).SaveUserSettingsShortcuts(User, new UserShortcuts { Shortcuts = { new Shortcut { Name = "GoToHome", Key = "Q" } } }),
        _ => Controller<JeBookmarksController>(f).SaveUserBookmark(User, new UserBookmark { Bookmarks = { ["new"] = new BookmarkItem { Name = "New" } } }),
    };

    public static TheoryData<string, string> Unreadable()
    {
        var cases = new TheoryData<string, string>();
        foreach (var file in new[] { "settings.json", "shortcuts.json", "bookmark.json" })
            foreach (var stored in new[] { "{\"cut\":", "", "null", "[]" })
                cases.Add(file, stored);
        return cases;
    }

    // Left in its place, it refused every save of its owner. Whole JSON without anything that fits needs no second try.
    [Theory]
    [MemberData(nameof(Unreadable))]
    public void ADocumentThatCannotBeReadIsKeptAndTheNextSaveWorks(string file, string stored)
    {
        using var f = new ApiPluginFixture();
        var path = Store(f, file, stored);
        if (stored is not ("" or "[]"))
        {
            Assert.Equal(500, Assert.IsAssignableFrom<ObjectResult>(Save(f, file)).StatusCode);
            Assert.False(File.Exists(path));
        }

        Assert.IsType<OkObjectResult>(Save(f, file));
        Assert.StartsWith("{", File.ReadAllText(path), StringComparison.Ordinal);
        // An empty file has nothing to keep.
        Assert.Equal(stored.Length == 0 ? [] : [stored], Directory.GetFiles(Path.GetDirectoryName(path)!, file + ".corrupt-*").Select(File.ReadAllText));
    }

    // "No presets" or default settings would be a wrong answer: the page shows it, and an export of it would be kept as a backup.
    // It is told once, as at every other address; the menus of the presets and profiles failed until the next save (#5698).
    [Theory]
    [InlineData("export", "settings.json")]
    [InlineData("preview", "settings.json")]
    [InlineData("presets", "media-tag-presets.json")]
    [InlineData("profiles", "discovery-filter-profiles.json")]
    public void ADocumentThatCannotBeReadIsNotAnsweredAsEmpty(string route, string file)
    {
        using var f = new ApiPluginFixture();
        IActionResult Ask() => route switch
        {
            "export" => Controller<JeMediaTagsController>(f).ExportUserMediaTags(User),
            "preview" => Controller<JeMediaTagsController>(f).PreviewUserMediaTags(User, JsonDocument.Parse("{\"v\":1,\"kind\":\"je-media-tags-user\",\"settings\":{\"TagScale\":\"larger\"}}").RootElement),
            "presets" => Controller<JeMediaTagsController>(f).GetMediaTagsPresets(User),
            _ => Controller<JeSeerrController>(f).GetDiscoveryFilterProfiles(User),
        };
        Assert.IsType<OkObjectResult>(Ask());
        var path = Store(f, file, "{\"cut\":");
        // A file that is only busy stays where it is.
        using (new FileStream(path, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) Assert.Equal(500, Assert.IsAssignableFrom<ObjectResult>(Ask()).StatusCode);
        Assert.Equal([path], Directory.GetFiles(Path.GetDirectoryName(path)!));
        Assert.Equal(500, Assert.IsAssignableFrom<ObjectResult>(Ask()).StatusCode);
        Assert.Equal("{\"cut\":", File.ReadAllText(Assert.Single(Directory.GetFiles(Path.GetDirectoryName(path)!))));
        Assert.IsType<OkObjectResult>(Ask());
    }

    [Theory]
    [InlineData("settings.json")]
    [InlineData("shortcuts.json")]
    [InlineData("bookmark.json")]
    public void AFirstSaveAndAReadableDocumentAreSaved(string file)
    {
        using var f = new ApiPluginFixture();
        Assert.IsType<OkObjectResult>(Save(f, file));
        var first = File.ReadAllText(PathOf(f, file));
        Store(f, file, "{}");
        Assert.IsType<OkObjectResult>(Save(f, file));
        Assert.Equal(first, File.ReadAllText(PathOf(f, file)));
    }

    // JE 11.9 stored null in switches that are plain booleans now.
    [Fact]
    public void ANullInAnOldSwitchIsNoDamage()
    {
        using var f = new ApiPluginFixture();
        Store(f, "settings.json", "{\"AutoPauseEnabled\":null}");
        Assert.IsType<OkObjectResult>(Save(f, "settings.json"));
    }

    // Read and written under one lock: what the save finds is what it replaces.
    [Fact]
    public void TheSettingsAreReadUnderTheirFileLock()
    {
        using var f = new ApiPluginFixture();
        Store(f, "settings.json", "{}");
        IActionResult? answer = null;
        var saver = new Thread(() => answer = Save(f, "settings.json"));
        lock (f.Core.Manager.GetUserFileLock(User, "settings.json"))
        {
            saver.Start();
            Until.BlockedOrEnded(saver);
            Store(f, "settings.json", "{");
        }

        Assert.True(saver.Join(Until.Hang));
        Assert.Equal(500, Assert.IsAssignableFrom<ObjectResult>(answer).StatusCode);
        Assert.Equal("{", File.ReadAllText(Assert.Single(Directory.GetFiles(Path.GetDirectoryName(PathOf(f, "settings.json"))!))));
    }
}
