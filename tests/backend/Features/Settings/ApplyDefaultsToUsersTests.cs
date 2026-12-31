using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Settings;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Settings;
using Microsoft.AspNetCore.Mvc;

namespace JE.Tests.Features.Settings;

/// <summary>What the two "apply to all users" routes write into each user's files, and what they say about the ones they could not.</summary>
[Collection("Plugin singleton")]
public class ApplyDefaultsToUsersTests
{
    private const string Good = "11111111111111111111111111111111";
    private const string Broken = "22222222222222222222222222222222";

    private static JeSettingsController Controller(ApiPluginFixture f)
    {
        var controller = (JeSettingsController)ApiAssetTests.Controller(typeof(JeSettingsController), f.Core, f.Core.Manager);
        controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.NewGuid(), admin: true);
        return controller;
    }

    private static JsonElement Body(IActionResult result) => JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value);

    private static string[] Ids(JsonElement body, string name) => body.GetProperty(name).EnumerateArray().Select(e => e.GetString()!).ToArray();

    private static void Write(ApiPluginFixture f, string user, string file, string text)
    {
        var folder = Path.Combine(f.Core.ConfigRoot, user);
        Directory.CreateDirectory(folder);
        File.WriteAllText(Path.Combine(folder, file), text);
    }

    [Theory]
    [InlineData("time", "full", "time", "full")]
    [InlineData("", "", "percentage", "hours")]
    public void AResetGivesUsersTheAdministratorsWatchProgressDefaults(string mode, string format, string expectedMode, string expectedFormat)
    {
        using var f = new ApiPluginFixture();
        Write(f, Good, "settings.json", "{\"WatchProgressMode\":\"remaining\"}");
        f.Plugin.Configuration.WatchProgressDefaultMode = mode;
        f.Plugin.Configuration.WatchProgressTimeFormat = format;
        Body(Controller(f).ResetAllUsersSettings());
        var stored = f.Core.Manager.GetUserConfiguration<JellyfinEnhancedUserSettings>(Good, "settings.json");
        Assert.Equal((expectedMode, expectedFormat), (stored.WatchProgressMode, stored.WatchProgressTimeFormat));
    }

    [Fact]
    public void TheWatchProgressDefaultsCanBeAppliedOnTheirOwn()
    {
        using var f = new ApiPluginFixture();
        Write(f, Good, "settings.json", "{\"ShowFileSizes\":true}");
        f.Plugin.Configuration.WatchProgressDefaultMode = "time";
        f.Plugin.Configuration.WatchProgressTimeFormat = "full";
        var body = Body(Controller(f).ApplyUserSettings(new() { Properties = ["WatchProgressDefaultMode", "WatchProgressTimeFormat"] }));
        Assert.Empty(Ids(body, "unsupported"));
        var stored = f.Core.Manager.GetUserConfiguration<JellyfinEnhancedUserSettings>(Good, "settings.json");
        Assert.Equal(("time", "full", true), (stored.WatchProgressMode, stored.WatchProgressTimeFormat, stored.ShowFileSizes));
    }

    // JE's own defaults stand in for the administrator's then: everybody's settings would be gone for those.
    [Fact]
    public void NobodyIsGivenDefaultsThatCannotBeRead()
    {
        using var f = new ApiPluginFixture();
        const string Own = "{\"WatchProgressMode\":\"time\",\"ShowFileSizes\":true}";
        Write(f, Good, "settings.json", Own);
        f.SettingsCannotBeRead();
        foreach (var result in new[] { Controller(f).ResetAllUsersSettings(), Controller(f).ApplyUserSettings(new() { Properties = ["ShowFileSizes"] }) })
            Assert.Equal(503, Assert.IsType<ObjectResult>(result).StatusCode);
        Assert.Equal(Own, File.ReadAllText(Path.Combine(f.Core.ConfigRoot, Good, "settings.json")));
    }

    // Who has no settings of their own yet is given JE's defaults to look at. Stored, they would stay for good. (A full drive leaves an empty file.)
    [Theory]
    [InlineData(null)]
    [InlineData("")]
    public void WhoOpensJellyfinWhileTheSettingsCannotBeReadHasTheAdministratorsDefaultsAfterwards(string? stored)
    {
        using var f = new ApiPluginFixture();
        if (stored != null) Write(f, Good, "settings.json", stored);
        var administrators = new PluginConfiguration { DefaultLanguage = "de", ShowFileSizes = true };
        f.SettingsCannotBeRead();
        var mine = Path.Combine(f.Core.ConfigRoot, Good, "settings.json");
        var service = new SettingsDocumentService(f.Core.Manager);
        var shown = service.Read(Good, SettingsDefaults.Create, isAdmin: false);
        Assert.NotEqual("de", shown.Settings.DisplayLanguage);
        // A change of theirs, or of the administrator for everybody, would store all the others with it.
        Assert.ThrowsAny<IOException>(() => service.TrySave(Good, new() { Revision = shown.Revision, Settings = shown.Settings }, isAdmin: false, out _));
        Assert.Equal(stored, File.Exists(mine) ? File.ReadAllText(mine) : null);

        f.InForce(administrators);
        var settings = service.Read(Good, SettingsDefaults.Create, isAdmin: false).Settings;
        Assert.Equal(("de", true), (settings.DisplayLanguage, settings.ShowFileSizes));
        Assert.Contains("\"de\"", File.ReadAllText(mine), StringComparison.Ordinal);
    }

    // The one rule for every way to a first file, whoever asks for it: the page, an administrator, a task. Own files are saved as always.
    [Theory]
    [InlineData("settings.json", null, false)]
    [InlineData("settings.json", "{}", true)]
    [InlineData("hidden-content.json", null, false)]
    [InlineData("hidden-content.json", "{}", true)]
    [InlineData("bookmark.json", null, true)]
    [InlineData("spoilerblur.json", null, true)]
    public void NobodysFirstFileIsMadeFromWhatStandsIn(string file, string? stored, bool isSaved)
    {
        using var f = new ApiPluginFixture();
        if (stored != null) Write(f, Good, file, stored);
        f.SettingsCannotBeRead();
        Action[] ways =
        [
            () => f.Core.Manager.SaveUserConfiguration(Good, file, new Dictionary<string, bool> { ["Mine"] = true }),
            () => f.Core.Manager.RmwUserConfiguration<Dictionary<string, object>>(Good, file, mine => { mine["Mine"] = true; return 1; }),
            () => Assert.True(f.Core.Manager.TryUpdateUserConfigurationDocument(Good, file, f.Core.Manager.ReadUserConfigurationDocument(Good, file).Revision, _ => new Newtonsoft.Json.Linq.JObject { ["Mine"] = true }, out _)),
        ];
        foreach (var way in ways)
        {
            var path = Path.Combine(f.Core.ConfigRoot, Good, file);
            if (isSaved) way();
            else Assert.ThrowsAny<IOException>(way);
            Assert.Equal(isSaved, File.Exists(path) && File.ReadAllText(path).Contains("Mine", StringComparison.Ordinal));
        }

        // Known by the time it is written, but made from what stood in before.
        if (isSaved) return;
        Assert.ThrowsAny<IOException>(() => f.Core.Manager.RmwUserConfiguration<Dictionary<string, object>>(Good, file, mine => { f.InForce(new()); return 1; }));
    }

    // The player draws the colours, not the style's number: with the old colours kept, the new style would show in the panel only.
    [Fact]
    public void AnAppliedSubtitleStyleTakesTheColoursOfTheOneBeforeWithIt()
    {
        using var f = new ApiPluginFixture();
        Write(f, Good, "settings.json", "{\"SelectedStylePresetIndex\":5,\"CustomSubtitleTextColor\":\"#000000FF\",\"CustomSubtitleBgColor\":\"#FFFFFFFF\",\"UsingCustomColors\":true}");
        Write(f, Broken, "settings.json", "{\"CustomSubtitleTextColor\":\"#00FF00FF\",\"UsingCustomColors\":true}");
        f.Plugin.Configuration.DefaultSubtitleStyle = 3;
        Body(Controller(f).ApplyUserSettings(new() { Properties = ["ShowFileSizes"] }));
        Assert.Equal("#00FF00FF", f.Core.Manager.GetUserConfiguration<JellyfinEnhancedUserSettings>(Broken, "settings.json").CustomSubtitleTextColor);
        Body(Controller(f).ApplyUserSettings(new() { Properties = ["DefaultSubtitleStyle"] }));
        var stored = f.Core.Manager.GetUserConfiguration<JellyfinEnhancedUserSettings>(Good, "settings.json");
        Assert.Equal((3, "#FFFFFFFF", "#00000000", false), (stored.SelectedStylePresetIndex, stored.CustomSubtitleTextColor, stored.CustomSubtitleBgColor, stored.UsingCustomColors));
    }

    // A user's first removal from Continue Watching turns filtering on only while they have no list of their own.
    [Fact]
    public void AResetGivesNoHiddenListToAUserWhoHasNone()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.HiddenContentDefaultEnabled = false;
        Write(f, Good, "settings.json", "{}");
        Write(f, Broken, "hidden-content.json", "{\"Items\":{\"a\":{\"ItemId\":\"a\"}},\"Settings\":{\"Enabled\":true}}");
        Body(Controller(f).ResetAllUsersSettings());
        Assert.False(f.Core.Manager.UserConfigurationExists(Good, "hidden-content.json"));
        var kept = f.Core.Manager.GetUserConfiguration<UserHiddenContent>(Broken, "hidden-content.json");
        Assert.Equal((1, false), (kept.Items.Count, kept.Settings.Enabled));
    }

    // One value that does not fit costs only its own field, so this user is no longer passed over.
    [Fact]
    public void ApplyingOneSettingReachesAUserWithOneWrongValueAndKeepsTheRest()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.ShowFileSizes = true;
        const string Stored = "{\"PauseScreenDelaySeconds\":\"abc\",\"DisplayLanguage\":\"de\"}";
        Write(f, Good, "settings.json", Stored);
        Assert.Empty(Ids(Body(Controller(f).ApplyUserSettings(new() { Properties = ["ShowFileSizes"] })), "skippedUserIds"));
        var settings = f.Core.Manager.GetUserConfiguration<JellyfinEnhancedUserSettings>(Good, "settings.json");
        Assert.Equal((true, "de", 5), (settings.ShowFileSizes, settings.DisplayLanguage, settings.PauseScreenDelaySeconds));
        Assert.Equal(Stored, File.ReadAllText(Assert.Single(Directory.GetFiles(Path.Combine(f.Core.ConfigRoot, Good), "*.corrupt-*"))));
    }

    // An empty file stays, too: at the next page load its owner gets all the administrator's defaults, not this one beside JE's own.
    [Theory]
    [InlineData("settings.json", "ShowFileSizes", "")]
    [InlineData("settings.json", "ShowFileSizes", "{broken")]
    [InlineData("hidden-content.json", "HiddenContentDefaultEnabled", "{broken")]
    public void ApplyingOneSettingLeavesAnUnreadableFileInPlaceAndSkipsThatUser(string file, string property, string broken)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.ShowFileSizes = true;
        f.Plugin.Configuration.HiddenContentDefaultEnabled = false;
        Write(f, Good, file, file == "settings.json" ? "{\"ShowFileSizes\":false}" : "{\"Settings\":{\"Enabled\":true}}");
        Write(f, Broken, file, broken);
        var brokenPath = Path.Combine(f.Core.ConfigRoot, Broken, file);

        var body = Body(Controller(f).ApplyUserSettings(new() { Properties = [property] }));

        Assert.Equal(1, body.GetProperty("userCount").GetInt32());
        Assert.Equal([Broken], Ids(body, "skippedUserIds"));
        Assert.True(File.Exists(brokenPath));
        Assert.Equal(broken, File.ReadAllText(brokenPath));
        Assert.Empty(Directory.GetFiles(Path.GetDirectoryName(brokenPath)!, "*.corrupt-*"));
        if (file == "settings.json")
            Assert.True(f.Core.Manager.GetUserConfiguration<JellyfinEnhancedUserSettings>(Good, file).ShowFileSizes);
        else
            Assert.False(f.Core.Manager.GetUserConfiguration<UserHiddenContent>(Good, file).Settings.Enabled);
    }

    [Fact]
    public void AResetNamesEveryUserWhoseSpoilerGuardPreferencesCouldNotBeReset()
    {
        using var f = new ApiPluginFixture();
        Write(f, Good, "spoilerblur.json", "{}");
        Write(f, Broken, "spoilerblur.json", "not json");
        Write(f, Broken, "hidden-content.json", "not json");
        var body = Body(Controller(f).ResetAllUsersSettings());
        Assert.Equal([Broken], Ids(body, "skippedSpoilerGuardUserIds"));
        Assert.Equal([Broken], Ids(body, "skippedHcUserIds"));
        Assert.Empty(Ids(body, "skippedSettingsUserIds"));
        // Unreadable user data files stay in place untouched, with no .corrupt-* copy.
        var brokenDir = Path.Combine(f.Core.ConfigRoot, Broken);
        foreach (var file in new[] { "spoilerblur.json", "hidden-content.json" })
        {
            var path = Path.Combine(brokenDir, file);
            Assert.True(File.Exists(path));
            Assert.Equal("not json", File.ReadAllText(path));
        }
        Assert.Empty(Directory.GetFiles(brokenDir, "*.corrupt-*"));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    [System.Runtime.Versioning.UnsupportedOSPlatform("windows")]
    public void AResetNamesAUserWhoseFolderDoesNotOpenForEverythingItCouldNotReset(bool everybodys)
    {
        using var f = new ApiPluginFixture();
        foreach (var file in new[] { "settings.json", "hidden-content.json", "spoilerblur.json" }) Write(f, Broken, file, "{}");
        var controller = Controller(f);
        using var closed = everybodys ? new ClosedFolder(f.Core.ConfigRoot, listed: true) : new ClosedFolder(Path.Combine(f.Core.ConfigRoot, Broken));
        if (ClosedFolder.OpensAnyway) return;
        var body = Body(controller.ResetAllUsersSettings());
        foreach (var skipped in new[] { "skippedSettingsUserIds", "skippedHcUserIds", "skippedSpoilerGuardUserIds" })
            Assert.Equal([Broken], Ids(body, skipped));
    }

    [Fact]
    [System.Runtime.Versioning.UnsupportedOSPlatform("windows")]
    public void UsersThatCannotBeListedAreAFailureNotNoUsers()
    {
        using var f = new ApiPluginFixture();
        Write(f, Good, "settings.json", "{}");
        var controller = Controller(f);
        using var closed = new ClosedFolder(f.Core.ConfigRoot);
        if (ClosedFolder.OpensAnyway) return;
        Assert.Equal(500, Assert.IsAssignableFrom<ObjectResult>(controller.ResetAllUsersSettings()).StatusCode);
        Assert.Equal(500, Assert.IsAssignableFrom<ObjectResult>(controller.ApplyUserSettings(new() { Properties = ["ShowFileSizes"] })).StatusCode);
    }
}
