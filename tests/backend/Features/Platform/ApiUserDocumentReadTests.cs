using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Bookmarks;
using Jellyfin.Plugin.JellyfinEnhanced.Features.HiddenContent;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Settings;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests.Features.Platform;

// The client saves hidden-content.json and shortcuts.json whole, so whatever the bootstrap or the
// standalone GET answers becomes the next save. A stored list that cannot be read must be reported
// as failed (null in the bootstrap, an error from the endpoint), never as an empty list.
// Upstream: tests/backend/Api/ApiUserDocumentReadTests.cs (n00bcodr/Jellyfin-Enhanced 7649dda9).
[Collection("Plugin singleton")]
public class ApiUserDocumentReadTests
{
    private const string Kept = "{\"Items\":{\"kept\":{\"ItemId\":\"kept\",\"Name\":\"Kept\"}},\"Settings\":{\"FilterSearch\":true}}";
    private const string Broken = "{\"Items\":{\"kept\":";

    private sealed record Controllers(JePlatformController Platform, JeHiddenContentController Hidden, JeSettingsController Settings, JeBookmarksController Bookmarks, string User);

    private static Controllers Build(ApiPluginFixture f, Guid user)
    {
        var maintenance = new MaintenanceModeService(Mock.Of<IUserManager>(), Mock.Of<ISessionManager>(), f.Core.Paths.Object, f.Core.Logger);
        var platform = ApiAssetTests.Controller(f.Core, maintenance, f.Core.Manager);
        platform.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(user, false);
        return new Controllers(platform,
            ApiAssetTests.Sibling<JeHiddenContentController>(platform, f.Core, f.Core.Manager, Mock.Of<IUserManager>()),
            ApiAssetTests.Sibling<JeSettingsController>(platform, f.Core, f.Core.Manager),
            ApiAssetTests.Sibling<JeBookmarksController>(platform, f.Core, f.Core.Manager),
            user.ToString("N"));
    }

    private static string Store(ApiPluginFixture f, Guid user, string file, string text)
    {
        var directory = Path.Combine(f.Core.ConfigRoot, user.ToString("N"));
        Directory.CreateDirectory(directory);
        var path = Path.Combine(directory, file);
        File.WriteAllText(path, text);
        return path;
    }

    private static JsonElement UserSettings(Controllers c)
    {
        var body = Assert.IsType<JsonResult>(c.Platform.GetBootstrap()).Value;
        return JsonDocument.Parse(JsonSerializer.Serialize(body)).RootElement.GetProperty("UserSettings");
    }

    private static IActionResult Get(Controllers c, string file)
        => file switch
        {
            "settings.json" => c.Settings.GetRevisionedSettings(c.User),
            "bookmark.json" => c.Bookmarks.GetUserBookmark(c.User),
            "shortcuts.json" => c.Settings.GetUserSettingsShortcuts(c.User),
            _ => c.Hidden.GetUserHiddenContent(c.User)
        };

    [Theory]
    [InlineData("settings.json", "Settings")]
    [InlineData("bookmark.json", "Bookmark")]
    [InlineData("hidden-content.json", "HiddenContent")]
    [InlineData("shortcuts.json", "Shortcuts")]
    public void ReadErrorIsReportedAndLeavesTheStoredListAlone(string file, string bootstrapKey)
    {
        using var f = new ApiPluginFixture();
        var user = Guid.NewGuid();
        var path = Store(f, user, file, Kept);
        var c = Build(f, user);

        // Held exclusively, as an antivirus scan or a network share can hold it: the read fails.
        using (new FileStream(path, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
        {
            Assert.Equal(JsonValueKind.Null, UserSettings(c).GetProperty(bootstrapKey).ValueKind);
            Assert.Equal(500, Assert.IsAssignableFrom<ObjectResult>(Get(c, file)).StatusCode);
        }

        // A read error can pass: the file stays where it is, as it was.
        Assert.Equal(Kept, File.ReadAllText(path));
        Assert.Empty(Directory.GetFiles(Path.GetDirectoryName(path)!, file + ".corrupt-*"));
        Assert.NotEqual(JsonValueKind.Null, UserSettings(c).GetProperty(bootstrapKey).ValueKind);
    }

    [Theory]
    [InlineData("bookmark.json", "Bookmark")]
    [InlineData("shortcuts.json", "Shortcuts")]
    public void UnparseableListIsReportedOnceThenSetAsideLikeASaveDoes(string file, string bootstrapKey)
    {
        using var f = new ApiPluginFixture();
        var user = Guid.NewGuid();
        var path = Store(f, user, file, Broken);
        var c = Build(f, user);

        Assert.Equal(JsonValueKind.Null, UserSettings(c).GetProperty(bootstrapKey).ValueKind);

        // Content that does not parse never will: it is kept aside, as the save path already does,
        // so the next read starts from the defaults instead of failing on every page load.
        Assert.False(File.Exists(path));
        var kept = Assert.Single(Directory.GetFiles(Path.GetDirectoryName(path)!, file + ".corrupt-*"));
        Assert.Equal(Broken, File.ReadAllText(kept));
        // No page says it, so the log has to, with the file to look for.
        Assert.Single(File.ReadLines(f.Core.Logger.CurrentLogFilePath), line => line.Contains("[WARN]", StringComparison.Ordinal)
            && line.Contains(file + " of user " + c.User + " is damaged and was put aside", StringComparison.Ordinal) && line.Contains(kept, StringComparison.Ordinal));
        Assert.IsType<OkObjectResult>(Get(c, file));
    }

    // Once set aside the list was gone, and from the next page on everything the person had hidden was shown again (#5697).
    [Theory]
    [InlineData(Broken)]
    [InlineData("")]
    [InlineData("null")]
    [InlineData("{\"Items\":{\"kept\":{\"ItemId\":\"kept\",\"SeasonNumber\":\"abc\"}}}")]
    public void ADamagedHiddenListIsRefusedEveryTimeAndStaysWhereItIs(string damaged)
    {
        using var f = new ApiPluginFixture();
        var user = Guid.NewGuid();
        const string file = "hidden-content.json";
        var path = Store(f, user, file, damaged);
        var c = Build(f, user);

        for (var pageLoad = 0; pageLoad < 3; pageLoad++)
        {
            Assert.Equal(JsonValueKind.Null, UserSettings(c).GetProperty("HiddenContent").ValueKind);
            var answer = Assert.IsAssignableFrom<ObjectResult>(Get(c, file));
            Assert.Equal(500, answer.StatusCode);
            // The page asks its owner to start anew only for a file that will never read, not for one that is busy.
            Assert.True(JsonSerializer.SerializeToElement(answer.Value).GetProperty("damaged").GetBoolean());
        }

        Assert.Equal(damaged, File.ReadAllText(path));
        Assert.Empty(Directory.GetFiles(Path.GetDirectoryName(path)!, "*.corrupt-*"));
        // Read at every page load, and said once.
        var line = Assert.Single(File.ReadLines(f.Core.Logger.CurrentLogFilePath), line => line.Contains(file, StringComparison.Ordinal));
        Assert.Contains(c.User, line, StringComparison.Ordinal);
    }

    // The TV app and other programs use these addresses. They answered every time with an error, until somebody deleted the file.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void TheOldBookmarkAddressesTakeAnEmptyFileForNoneAndReportADamagedOneOnce(bool add)
    {
        using var f = new ApiPluginFixture();
        var user = Guid.NewGuid();
        var c = Build(f, user);
        const string file = "bookmark.json";
        IActionResult Ask() => add ? c.Bookmarks.AddUserBookmark(c.User, new() { ItemId = "a" }) : Get(c, file);

        var path = Store(f, user, file, string.Empty);
        Assert.IsType<OkObjectResult>(Ask());
        Assert.Equal([path], Directory.GetFiles(Path.GetDirectoryName(path)!));

        Store(f, user, file, Broken);
        Assert.Equal(500, Assert.IsAssignableFrom<ObjectResult>(Ask()).StatusCode);
        Assert.IsType<OkObjectResult>(Ask());
        Assert.Equal(Broken, File.ReadAllText(Assert.Single(Directory.GetFiles(Path.GetDirectoryName(path)!, "*.corrupt-*"))));
    }

    // A full disk or a power cut leaves such a file. Every read failed on it and every save was refused, so the person
    // had no settings until somebody deleted it on the server. Settings are no list: nobody has to be told first.
    [Theory]
    [InlineData("")]
    [InlineData("null")]
    [InlineData("\0\0\0\0")]
    [InlineData("{\"DisplayLanguage\":\"de\",\"AutoSkip")]
    public void DamagedSettingsAreKeptAsideAndTheSamePageLoadHasSettingsThatSave(string damaged)
    {
        using var f = new ApiPluginFixture();
        var user = Guid.NewGuid();
        var path = Store(f, user, "settings.json", damaged);
        var c = Build(f, user);

        var loaded = UserSettings(c);
        Assert.Equal(JsonValueKind.Object, loaded.GetProperty("Settings").ValueKind);
        var changed = loaded.GetProperty("Settings").Deserialize<JellyfinEnhancedUserSettings>()!;
        changed.AutoSkipOutro = true;
        Assert.IsType<JsonResult>(c.Settings.SaveRevisionedSettings(c.User, new() { Revision = loaded.GetProperty("SettingsRevision").GetString()!, Settings = changed }));

        Assert.True(UserSettings(c).GetProperty("Settings").GetProperty("AutoSkipOutro").GetBoolean());
        // What was in it is never lost; an empty file has nothing to keep.
        Assert.Equal(damaged.Length == 0 ? [] : [damaged], Directory.GetFiles(Path.GetDirectoryName(path)!, "settings.json.corrupt-*").Select(File.ReadAllText));
    }

    // Here the strict read takes the file's lock before it reads (upstream reads once without it and again under
    // it), so what is moved aside is always what that read found. A read that waited for the lock while the file was
    // replaced, and then cannot open it, says nothing about its content and leaves it where it is.
    [Theory]
    [InlineData("hidden-content.json")]
    [InlineData("shortcuts.json")]
    public void AReadThatWaitedForTheLockAndCannotOpenTheFileLeavesItWhereItIs(string file)
    {
        using var f = new ApiPluginFixture();
        var user = Guid.NewGuid();
        var path = Store(f, user, file, Broken);
        var c = Build(f, user);
        IActionResult? answer = null;
        var reader = new Thread(() => answer = Get(c, file));
        var fileLock = f.Core.Manager.GetUserFileLock(c.User, file);
        FileStream? held = null;
        Monitor.Enter(fileLock);
        try
        {
            reader.Start();
            Assert.True(SpinWait.SpinUntil(() => (reader.ThreadState & ThreadState.WaitSleepJoin) != 0, Until.Hang));
            // Meanwhile the file holds a good list again, and something holds it open (an antivirus scan).
            File.WriteAllText(path, Kept);
            held = new FileStream(path, FileMode.Open, FileAccess.ReadWrite, FileShare.None);
        }
        finally
        {
            Monitor.Exit(fileLock);
        }
        try
        {
            Assert.True(reader.Join(Until.Hang));
        }
        finally
        {
            held?.Dispose();
        }

        Assert.Equal(500, Assert.IsAssignableFrom<ObjectResult>(answer).StatusCode);
        Assert.Equal(Kept, File.ReadAllText(path));
        Assert.Empty(Directory.GetFiles(Path.GetDirectoryName(path)!, file + ".corrupt-*"));
    }

    // The read and moving the file aside happen under the file's lock, so a save that replaces the file in
    // between could have its list moved aside. Every writer of the two files takes the lock.
    [Fact]
    public void ShortcutsSaveWaitsForTheFileLock()
    {
        using var f = new ApiPluginFixture();
        var user = Guid.NewGuid();
        var c = Build(f, user);
        var shortcuts = new UserShortcuts();
        shortcuts.Shortcuts.Add(new Shortcut { Name = "GoToHome", Key = "Q" });
        IActionResult? answer = null;
        var saver = new Thread(() => answer = c.Settings.SaveUserSettingsShortcuts(c.User, shortcuts));
        lock (f.Core.Manager.GetUserFileLock(c.User, "shortcuts.json"))
        {
            saver.Start();
            Until.BlockedOrEnded(saver);
            Assert.True(saver.IsAlive, "the save waits while the lock is held");
            Assert.False(File.Exists(Path.Combine(f.Core.ConfigRoot, c.User, "shortcuts.json")));
        }
        Assert.True(saver.Join(Until.Hang));
        Assert.IsType<OkObjectResult>(answer);
        Assert.Contains("\"Q\"", File.ReadAllText(Path.Combine(f.Core.ConfigRoot, c.User, "shortcuts.json")), StringComparison.Ordinal);
    }

    // Two tabs, or two devices: the page saves its keys, or its switches of Spoiler Guard, whole, made from those it read a moment ago.
    [Theory]
    [InlineData("shortcuts.json")]
    [InlineData("spoilerblur.json")]
    public void WhatWasMadeFromAnOlderListIsRefusedAndTakesNothingBack(string file)
    {
        using var f = new ApiPluginFixture();
        f.Core.Manager.UserConfigurationSaved += LiveState.Current.UserFileSaved; // as LivePushService does on a server
        var c = Build(f, Guid.NewGuid());
        var guard = ApiAssetTests.Sibling<JeSpoilerGuardController>(c.Platform, f.Core, f.Core.Manager);
        var (request, response) = (c.Platform.Request.Headers, c.Platform.Response.Headers);
        void Read()
        {
            Assert.IsType<OkObjectResult>(file == "shortcuts.json" ? c.Settings.GetUserSettingsShortcuts(c.User) : guard.GetSpoilerBlurUserPrefs());
            request[LiveState.Header] = response[LiveState.Header].ToString();
        }
        int? Save(bool on) => ((ObjectResult)(file == "shortcuts.json"
            ? c.Settings.SaveUserSettingsShortcuts(c.User, new UserShortcuts { Shortcuts = { new Shortcut { Name = "GoToHome", Key = on ? "Q" : "W" } } })
            : guard.SetSpoilerBlurUserPrefs(new SpoilerBlurUserPrefs { HideCast = on }))).StatusCode;
        string Stored() => File.ReadAllText(Path.Combine(f.Core.ConfigRoot, c.User, file));

        Read();
        Assert.Equal(200, Save(on: true));
        var first = Stored();
        Assert.Equal(409, Save(on: false));
        Assert.Equal(first, Stored());

        // Read again it is taken. A page from before an update and an app say nothing of it, and save as they always did.
        Read();
        Assert.Equal(200, Save(on: false));
        Assert.NotEqual(first, Stored());
        request.Remove(LiveState.Header);
        Assert.Equal(200, Save(on: true));
        Assert.Equal(first, Stored());
    }

    [Fact]
    public void StandaloneHiddenContentReadReportsAnUnparseableList()
    {
        using var f = new ApiPluginFixture();
        var user = Guid.NewGuid();
        Store(f, user, "hidden-content.json", "not json");
        Assert.Equal(500, Assert.IsAssignableFrom<ObjectResult>(Build(f, user).Hidden.GetUserHiddenContent(user.ToString("N"))).StatusCode);
    }

    [Fact]
    public void ReadableListsAreAnsweredAsStored()
    {
        using var f = new ApiPluginFixture();
        var user = Guid.NewGuid();
        Store(f, user, "hidden-content.json", Kept);
        Store(f, user, "shortcuts.json", "{\"Shortcuts\":[{\"Name\":\"GoToHome\",\"Key\":\"Q\"}]}");
        var c = Build(f, user);

        var settings = UserSettings(c);
        Assert.Equal("Kept", settings.GetProperty("HiddenContent").GetProperty("Items").GetProperty("kept").GetProperty("Name").GetString());
        Assert.True(settings.GetProperty("HiddenContent").GetProperty("Settings").GetProperty("FilterSearch").GetBoolean());
        Assert.Equal("Q", settings.GetProperty("Shortcuts").GetProperty("Shortcuts")[0].GetProperty("Key").GetString());
        var hidden = Assert.IsType<UserHiddenContent>(Assert.IsType<OkObjectResult>(c.Hidden.GetUserHiddenContent(c.User)).Value);
        Assert.Equal("Kept", hidden.Items["kept"].Name);
        var shortcuts = Assert.IsType<UserShortcuts>(Assert.IsType<OkObjectResult>(c.Settings.GetUserSettingsShortcuts(c.User)).Value);
        Assert.Equal("Q", Assert.Single(shortcuts.Shortcuts).Key);
    }

    [Fact]
    public void ANewUserGetsTheDefaultsAndNothingIsStoredByReadingThem()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.HiddenContentDefaultFilterSearch = true;
        var user = Guid.NewGuid();
        var c = Build(f, user);
        var hidden = Assert.IsType<UserHiddenContent>(Assert.IsType<OkObjectResult>(c.Hidden.GetUserHiddenContent(c.User)).Value);
        Assert.Empty(hidden.Items);
        Assert.True(hidden.Settings.FilterSearch);
        Assert.True(UserSettings(c).GetProperty("HiddenContent").GetProperty("Settings").GetProperty("FilterSearch").GetBoolean());
        // The first hide creates the file, and only then can it be told from a file whose owner switched filtering off.
        Assert.False(File.Exists(Path.Combine(f.Core.ConfigRoot, c.User, "hidden-content.json")));
        var shortcuts = Assert.IsType<UserShortcuts>(Assert.IsType<OkObjectResult>(c.Settings.GetUserSettingsShortcuts(c.User)).Value);
        Assert.Empty(shortcuts.Shortcuts);
    }

    // Shown as empty, a damaged file looked like nothing had ever been saved. Left where it was, it wrote two errors into
    // Jellyfin's log at every page load (#5698): it is put aside as the shortcuts are, and the next page has the defaults.
    [Fact]
    public void UnreadableElsewhereSettingsAreNotAnsweredAsEmpty()
    {
        using var f = new ApiPluginFixture();
        var user = Guid.NewGuid();
        var c = Build(f, user);
        Assert.NotEqual(JsonValueKind.Null, UserSettings(c).GetProperty("Elsewhere").ValueKind);
        var elsewhere = Store(f, user, "elsewhere.json", "{\"Region\":");
        Assert.Equal(JsonValueKind.Null, UserSettings(c).GetProperty("Elsewhere").ValueKind);
        Assert.Equal("{\"Region\":", File.ReadAllText(Assert.Single(Directory.GetFiles(Path.GetDirectoryName(elsewhere)!, "*.corrupt-*"))));
        int Told() => File.ReadLines(f.Core.Logger.CurrentLogFilePath).Count(line => line.Contains("elsewhere.json", StringComparison.Ordinal));
        var told = Told();
        for (var pageLoad = 0; pageLoad < 3; pageLoad++)
            Assert.Equal(string.Empty, UserSettings(c).GetProperty("Elsewhere").GetProperty("Region").GetString());
        Assert.Equal(told, Told());
    }
}
