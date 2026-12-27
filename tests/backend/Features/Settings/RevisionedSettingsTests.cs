using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Transport;
using Newtonsoft.Json.Linq;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Admin.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Settings;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Settings;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance;

namespace JE.Tests.Features.Settings;

[Collection("Plugin singleton")]
public class RevisionedSettingsTests
{
    private const string User = "abcdefabcdefabcdefabcdefabcdefab";

    [Theory]
    [InlineData("1e400")]
    [InlineData("1e-400")]
    [InlineData("0.123456789012345678901234567890123456789")]
    public void SaveRetainsUnknownNumericLiterals(string literal)
    {
        using var f = new CoreFixture();
        f.Write(User, "{\"FutureNumber\":" + literal + "}");
        var service = new SettingsDocumentService(f.Manager);
        var loaded = service.Read(User, () => new(), false);
        loaded.Settings.AutoPauseEnabled = false;
        Assert.True(service.TrySave(User, new RevisionedSettingsRequest { Revision = loaded.Revision, Settings = loaded.Settings }, false, out _));
        using var json = System.Text.Json.JsonDocument.Parse(File.ReadAllText(Path.Combine(f.ConfigRoot, User, "settings.json")));
        Assert.Equal(literal, json.RootElement.GetProperty("FutureNumber").GetRawText());
    }

    [Fact]
    public void AtomicSeedAndSavePreserveUnknownFieldsNullInheritanceAndCallerAdmin()
    {
        using var f = new CoreFixture();
        f.Write(User, "{\"future\":{\"nested\":[1,null,true]},\"UseNativePosterTags\":null,\"IsAdmin\":true}");
        var service = new SettingsDocumentService(f.Manager);
        var first = service.Read(User, () => throw new Exception("must not seed existing"), false);
        Assert.False(first.Settings.IsAdmin);
        Assert.Null(first.Settings.UseNativePosterTags);
        first.Settings.AutoPauseEnabled = false;
        Assert.True(service.TrySave(User, new RevisionedSettingsRequest { Revision = first.Revision, Settings = first.Settings }, false, out var saved));
        Assert.NotEqual(first.Revision, saved!.Revision);
        var raw = (JObject)f.Manager.ReadUserConfigurationDocument(User, "settings.json").Document!;
        Assert.Equal("{\"nested\":[1,null,true]}", raw["future"]!.ToString(Newtonsoft.Json.Formatting.None));
        Assert.Null(raw["IsAdmin"]);
        Assert.Equal(JTokenType.Null, raw["UseNativePosterTags"]!.Type);
        Assert.False(service.TrySave(User, new RevisionedSettingsRequest { Revision = first.Revision, Settings = first.Settings }, false, out _));
    }

    [Fact]
    public void OrdinaryWritesInvalidateLoadedRevisionAndCorruptDocumentsArePreserved()
    {
        using var f = new CoreFixture();
        var service = new SettingsDocumentService(f.Manager);
        var first = service.Read(User, () => new JellyfinEnhancedUserSettings(), false);
        f.Manager.SaveUserConfiguration(User, "settings.json", new JellyfinEnhancedUserSettings { AutoPauseEnabled = false });
        Assert.False(service.TrySave(User, new RevisionedSettingsRequest { Revision = first.Revision, Settings = first.Settings }, false, out _));
        f.Write(User, "[]");
        // Whole JSON that is no object has none of the fields. It stays until a save replaces it, and is kept then.
        var none = service.Read(User, () => new(), false);
        Assert.Equal(5, none.Settings.PauseScreenDelaySeconds);
        Assert.Equal("[]", File.ReadAllText(Path.Combine(f.ConfigRoot, User, "settings.json")));
        Assert.True(service.TrySave(User, new RevisionedSettingsRequest { Revision = none.Revision, Settings = none.Settings }, false, out _));
        Assert.Equal("[]", File.ReadAllText(Assert.Single(Directory.GetFiles(Path.Combine(f.ConfigRoot, User), "*.corrupt-*"))));
    }
    // The bytes JE 11.9.0.0 wrote after an upgrade from 11.8: its web client posted null for the six new quality
    // switches and their orders, and UserConfigurationManager.SaveUserConfiguration serialised the bound UserSettings
    // with Newtonsoft (indented, no BOM, no final newline). 11.10 made the switches bool.
    private const string SettingsWrittenBy119 = """
{
  "AutoPauseEnabled": false,
  "AutoResumeEnabled": true,
  "AutoPipEnabled": false,
  "LongPress2xEnabled": true,
  "PauseScreenEnabled": true,
  "PauseScreenDelaySeconds": 12,
  "AutoSkipIntro": true,
  "AutoSkipOutro": false,
  "DisableCustomSubtitleStyles": false,
  "SelectedStylePresetIndex": 4,
  "SelectedFontSizePresetIndex": 3,
  "SelectedFontFamilyPresetIndex": 1,
  "CustomSubtitleTextColor": "#FFFF00FF",
  "CustomSubtitleBgColor": "#00000000",
  "UsingCustomColors": true,
  "SubtitleVerticalPosition": 70,
  "SubtitleHorizontalPosition": 50,
  "RandomButtonEnabled": true,
  "RandomUnwatchedOnly": true,
  "RandomIncludeMovies": true,
  "RandomIncludeShows": false,
  "ShowWatchProgress": true,
  "WatchProgressMode": "time",
  "WatchProgressTimeFormat": "hours",
  "ShowFileSizes": false,
  "ShowAudioLanguages": true,
  "QualityTagsEnabled": true,
  "ShowResolutionTag": null,
  "ShowSourceTag": null,
  "ShowDynamicRangeTag": null,
  "ShowSpecialFormatTag": null,
  "ShowVideoCodecTag": null,
  "ShowAudioInfoTag": null,
  "ResolutionTagOrder": null,
  "SourceTagOrder": null,
  "DynamicRangeTagOrder": null,
  "SpecialFormatTagOrder": null,
  "VideoCodecTagOrder": null,
  "AudioInfoTagOrder": null,
  "GenreTagsEnabled": true,
  "LanguageTagsEnabled": false,
  "RatingTagsEnabled": true,
  "PeopleTagsEnabled": false,
  "TagsHideOnHover": false,
  "QualityTagsPosition": "top-right",
  "GenreTagsPosition": "top-right",
  "LanguageTagsPosition": "bottom-left",
  "RatingTagsPosition": "bottom-right",
  "ShowRatingInPlayer": false,
  "RemoveContinueWatchingEnabled": false,
  "LastOpenedTab": "settings",
  "ReviewsExpandedByDefault": true,
  "DisplayLanguage": "de",
  "CalendarDisplayMode": "list",
  "CalendarDefaultViewMode": "agenda"
}
""";

    [Fact]
    public void SettingsWrittenBy119WithNullQualitySwitchesLoadWithTheUsersValuesAndSave()
    {
        using var fixture = new ApiPluginFixture();
        var user = Guid.NewGuid();
        var id = user.ToString("N");
        var path = fixture.Core.Write(id, SettingsWrittenBy119);
        var maintenance = new MaintenanceModeService(Moq.Mock.Of<MediaBrowser.Controller.Library.IUserManager>(), Moq.Mock.Of<MediaBrowser.Controller.Session.ISessionManager>(), fixture.Core.Paths.Object, fixture.Core.Logger);
        var controller = (JeSettingsController)ApiAssetTests.Controller(typeof(JeSettingsController), fixture.Core, maintenance, fixture.Core.Manager);
        controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(user, false);

        var read = controller.GetRevisionedSettings(id);
        Assert.Equal(SettingsWrittenBy119, File.ReadAllText(path));
        var loaded = Assert.IsType<RevisionedSettingsResponse>(Assert.IsType<Microsoft.AspNetCore.Mvc.JsonResult>(read).Value);
        var s = loaded.Settings;
        Assert.Equal((4, 3, 1, 12, 70), (s.SelectedStylePresetIndex, s.SelectedFontSizePresetIndex, s.SelectedFontFamilyPresetIndex, s.PauseScreenDelaySeconds, s.SubtitleVerticalPosition));
        Assert.Equal(("#FFFF00FF", "time", "top-right", "settings", "de"), (s.CustomSubtitleTextColor, s.WatchProgressMode, s.QualityTagsPosition, s.LastOpenedTab, s.DisplayLanguage));
        Assert.True(s.AutoResumeEnabled && s.AutoSkipIntro && s.UsingCustomColors && s.LongPress2xEnabled && s.QualityTagsEnabled && s.GenreTagsEnabled && s.ReviewsExpandedByDefault);
        Assert.False(s.AutoPauseEnabled || s.ShowRatingInPlayer || s.RandomIncludeShows);
        // A stored null reads as the switch's default since 11.10 (shown), and a null order stays unset.
        Assert.True(s.ShowResolutionTag && s.ShowSourceTag && s.ShowDynamicRangeTag && s.ShowSpecialFormatTag && s.ShowVideoCodecTag && s.ShowAudioInfoTag);
        Assert.Null(s.ResolutionTagOrder);

        s.AutoSkipOutro = true;
        var saved = controller.SaveRevisionedSettings(id, new RevisionedSettingsRequest { Revision = loaded.Revision, Settings = s });
        var receipt = Assert.IsType<SettingsSaveReceipt>(Assert.IsType<Microsoft.AspNetCore.Mvc.JsonResult>(saved).Value);
        var again = Assert.IsType<RevisionedSettingsResponse>(Assert.IsType<Microsoft.AspNetCore.Mvc.JsonResult>(controller.GetRevisionedSettings(id)).Value);
        Assert.Equal(receipt.Revision, again.Revision);
        Assert.True(again.Settings.AutoSkipOutro && again.Settings.AutoSkipIntro);
        Assert.Equal((4, 12, "de"), (again.Settings.SelectedStylePresetIndex, again.Settings.PauseScreenDelaySeconds, again.Settings.DisplayLanguage));
    }

    private static JeSettingsController SettingsOf(ApiPluginFixture fixture, string id)
    {
        var maintenance = new MaintenanceModeService(Moq.Mock.Of<MediaBrowser.Controller.Library.IUserManager>(), Moq.Mock.Of<MediaBrowser.Controller.Session.ISessionManager>(), fixture.Core.Paths.Object, fixture.Core.Logger);
        var controller = (JeSettingsController)ApiAssetTests.Controller(typeof(JeSettingsController), fixture.Core, maintenance, fixture.Core.Manager);
        controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.ParseExact(id, "N"), false);
        return controller;
    }

    // Up to 12.19 Newtonsoft read the file into its type, so what a person or another tool had written there counted.
    [Theory]
    [InlineData("\"PauseScreenDelaySeconds\": \"9\"", 9, false)]
    [InlineData("\"PauseScreenDelaySeconds\": \"\"", 5, false)]
    [InlineData("\"PauseScreenDelaySeconds\": null", 5, false)]
    [InlineData("\"PauseScreenDelaySeconds\": 7, \"PauseScreenDelaySeconds\": 9", 9, false)]
    [InlineData("\"PauseScreenDelaySeconds\": 7, \"pauseScreenDelaySeconds\": \"9\"", 9, false)]
    [InlineData("\"AutoSkipIntro\": \"true\"", 5, true)]
    [InlineData("\"AutoSkipIntro\": \"False\"", 5, false)]
    [InlineData("\"AutoSkipIntro\": 1", 5, true)]
    [InlineData("\"IsAdmin\": \"abc\", \"WatchProgressMode\": null", 5, false)]
    public void AFileEditedByHandReadsAsIn1219AndASaveWritesItsNumbersAsNumbers(string edited, int delay, bool skipIntro)
    {
        using var fixture = new ApiPluginFixture();
        var stored = "{" + edited + ", \"DisplayLanguage\": \"de\", \"Future\": \"9\"}";
        var path = fixture.Core.Write(User, stored);
        var controller = SettingsOf(fixture, User);

        var loaded = Assert.IsType<RevisionedSettingsResponse>(Assert.IsType<Microsoft.AspNetCore.Mvc.JsonResult>(controller.GetRevisionedSettings(User)).Value);
        Assert.Equal((delay, skipIntro, "de", "percentage"), (loaded.Settings.PauseScreenDelaySeconds, loaded.Settings.AutoSkipIntro, loaded.Settings.DisplayLanguage, loaded.Settings.WatchProgressMode));
        Assert.Equal(stored, File.ReadAllText(path));

        loaded.Settings.AutoSkipOutro = true;
        Assert.IsType<Microsoft.AspNetCore.Mvc.JsonResult>(controller.SaveRevisionedSettings(User, new() { Revision = loaded.Revision, Settings = loaded.Settings }));
        using var saved = System.Text.Json.JsonDocument.Parse(File.ReadAllText(path));
        string Only(string name) => Assert.Single(saved.RootElement.EnumerateObject(), field => field.Name.Equals(name, StringComparison.OrdinalIgnoreCase)).Value.GetRawText();
        Assert.Equal((delay.ToString(), skipIntro ? "true" : "false", "true", "\"9\""), (Only("PauseScreenDelaySeconds"), Only("AutoSkipIntro"), Only("AutoSkipOutro"), Only("Future")));
    }

    [Fact]
    public void ANumberAsTextInsideAKeptLookIsReadAndTheSaveKeepsWhatItDoesNotKnow()
    {
        using var f = new CoreFixture();
        var path = f.Write(User, "{\"TagGroupCaps\":{\"Quality\":\"2\"},\"TagLayoutLocks\":{\"" + User + "\":{\"Layout\":\"corners\",\"Old\":1},\"" + User + "\":{\"Layout\":\"bands\",\"Density\":\"full\",\"LockedAt\":\"5\",\"Future\":1}}}");
        var service = new SettingsDocumentService(f.Manager);
        var loaded = service.Read(User, () => new(), false);
        Assert.Equal((2, 5L), (loaded.Settings.TagGroupCaps!.Quality, loaded.Settings.TagLayoutLocks![User].LockedAt));
        Assert.True(service.TrySave(User, new RevisionedSettingsRequest { Revision = loaded.Revision, Settings = loaded.Settings }, false, out _));
        var look = JObject.Parse(File.ReadAllText(path))["TagLayoutLocks"]![User]!;
        Assert.Equal((JTokenType.Integer, 1, null), (look["LockedAt"]!.Type, look["Future"]!.Value<int>(), look["Old"]));
    }

    [Theory]
    [InlineData("{\"DisplayLanguage\":\"de\",\"$ref\":\"1\"}")]
    [InlineData("{\"$ref\":\"1\",\"DisplayLanguage\":\"de\"}")]
    public void AnUnknownFieldNamedDollarRefSurvivesReadAndSave(string stored)
    {
        using var fixture = new ApiPluginFixture();
        var path = fixture.Core.Write(User, stored);
        var controller = SettingsOf(fixture, User);

        var loaded = Assert.IsType<RevisionedSettingsResponse>(Assert.IsType<Microsoft.AspNetCore.Mvc.JsonResult>(controller.GetRevisionedSettings(User)).Value);
        Assert.Equal("de", loaded.Settings.DisplayLanguage);
        Assert.Equal(stored, File.ReadAllText(path));

        loaded.Settings.AutoSkipOutro = true;
        Assert.IsType<Microsoft.AspNetCore.Mvc.JsonResult>(controller.SaveRevisionedSettings(User, new() { Revision = loaded.Revision, Settings = loaded.Settings }));

        var again = Assert.IsType<RevisionedSettingsResponse>(Assert.IsType<Microsoft.AspNetCore.Mvc.JsonResult>(controller.GetRevisionedSettings(User)).Value);
        Assert.True(again.Settings.AutoSkipOutro);
        Assert.Equal("de", again.Settings.DisplayLanguage);
        Assert.Equal("1", JObject.Parse(File.ReadAllText(path))["$ref"]!.Value<string>());
        Assert.Equal(
            Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags.PosterTagSettings.FromSettingsJson("{\"DisplayLanguage\":\"de\",\"QualityTagsEnabled\":true}", fixture.Plugin.Configuration).QualityTagsEnabled,
            Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags.PosterTagSettings.FromSettingsJson("{\"$ref\":\"1\",\"QualityTagsEnabled\":true}", fixture.Plugin.Configuration).QualityTagsEnabled);
    }

    [Fact]
    public void UnknownFieldsInsideTagLookRulesSurviveDuplicateListsAndNumericValues()
    {
        using var f = new CoreFixture();
        const string duplicateLists = "{\"tagLookRules\":[{\"Layout\":\"bands\",\"When\":[{\"Field\":\"type\",\"Value\":\"Movie\"}],\"Extra\":\"first\"}],\"TagLookRules\":[{\"Layout\":\"corners\",\"When\":[{\"Field\":\"type\",\"Value\":\"Series\"}],\"Extra\":\"second\"}]}";
        var path = f.Write(User, duplicateLists);
        var service = new SettingsDocumentService(f.Manager);

        var loaded = service.Read(User, () => new(), false);
        Assert.Equal(duplicateLists, File.ReadAllText(path));
        Assert.Equal(["bands", "corners"], loaded.Settings.TagLookRules!.Select(r => r.Layout));
        Assert.True(service.TrySave(User, new RevisionedSettingsRequest { Revision = loaded.Revision, Settings = loaded.Settings }, false, out _));
        var savedRules = (JArray)JObject.Parse(File.ReadAllText(path))["TagLookRules"]!;
        Assert.Equal(["first", "second"], savedRules.Select(r => r["Extra"]?.Value<string>()));

        const string numericCondition = "{\"TagLookRules\":[{\"Id\":7,\"Layout\":\"bands\",\"When\":[{\"Field\":\"genre\",\"Value\":1999,\"ExtraCond\":\"kept\"}],\"ExtraRule\":\"kept\"}]}";
        f.Write(User, numericCondition);
        var loadedNumeric = service.Read(User, () => new(), false);
        Assert.Equal(("7", "1999"), (loadedNumeric.Settings.TagLookRules![0].Id, loadedNumeric.Settings.TagLookRules[0].When[0].Value));
        Assert.True(service.TrySave(User, new RevisionedSettingsRequest { Revision = loadedNumeric.Revision, Settings = loadedNumeric.Settings }, false, out _));
        var savedRule = (JObject)JObject.Parse(File.ReadAllText(path))["TagLookRules"]![0]!;
        Assert.Equal("kept", savedRule["ExtraRule"]?.Value<string>());
        Assert.Equal("kept", savedRule["When"]![0]!["ExtraCond"]?.Value<string>());
    }

    [Fact]
    public void SavingNewShapeSlotsOverADamagedStoredSlotSucceeds()
    {
        using var fixture = new ApiPluginFixture();
        const string stored = "{\"DisplayLanguage\":\"de\",\"FutureRoot\":\"kept\",\"TagShapeOverrides\":{\"Landscape\":{\"Layout\":\"bands\",\"FutureShape\":7,\"Slots\":[{\"Group\":\"quality\",\"Slot\":{}}]}}}";
        var path = fixture.Core.Write(User, stored);
        var controller = SettingsOf(fixture, User);

        var loaded = Assert.IsType<RevisionedSettingsResponse>(Assert.IsType<Microsoft.AspNetCore.Mvc.JsonResult>(controller.GetRevisionedSettings(User)).Value);
        Assert.Equal(stored, File.ReadAllText(path));
        loaded.Settings.TagShapeOverrides = new TagShapeOverrides { Landscape = new TagShapeLook { Layout = "bands", Slots = [new() { Group = "quality", Slot = "top" }] } };
        Assert.IsType<Microsoft.AspNetCore.Mvc.JsonResult>(controller.SaveRevisionedSettings(User, new() { Revision = loaded.Revision, Settings = loaded.Settings }));

        var again = Assert.IsType<RevisionedSettingsResponse>(Assert.IsType<Microsoft.AspNetCore.Mvc.JsonResult>(controller.GetRevisionedSettings(User)).Value);
        var slot = Assert.Single(again.Settings.TagShapeOverrides!.Landscape!.Slots!);
        Assert.Equal(("quality", "top"), (slot.Group, slot.Slot));
        Assert.Equal("de", again.Settings.DisplayLanguage);
        var saved = JObject.Parse(File.ReadAllText(path));
        Assert.Equal("kept", saved["FutureRoot"]?.Value<string>());
        Assert.Equal(7, saved["TagShapeOverrides"]?["Landscape"]?["FutureShape"]?.Value<int>());
    }

    [Fact]
    public void FilesWrittenByJeReadAndSaveBackByteForByte()
    {
        using var f = new CoreFixture();
        var settings = new JellyfinEnhancedUserSettings
        {
            DisplayLanguage = "de",
            PauseScreenDelaySeconds = 9,
            RatingTagsSources = ["imdb", "tmdb"],
            LanguageTagsPriority = ["en", "ja"],
            TagGroupOrder = ["status", "quality"],
            TagLayouts = new TagLayoutProfiles { Corners = new TagLayoutProfile { Groups = [new() { Group = "quality", Slot = "tl" }] } },
            TagKindLooks = [new() { Kind = "quality", Opacity = 80, Scale = 110 }],
            TagLookRules = [new() { Id = "rule-1", Layout = "bands", Density = "compact", When = [new() { Field = "type", Value = "Movie" }] }],
            TagLayoutLocks = new() { [User] = new() { Layout = "corners", Density = "full", Slots = [new() { Group = "quality", Slot = "tl" }], LockedAt = 5 } },
            TagShapeOverrides = new TagShapeOverrides { Landscape = new TagShapeLook { Layout = "bands", Density = "compact", Slots = [new() { Group = "quality", Slot = "top" }] } },
        };
        var service = new SettingsDocumentService(f.Manager);
        var seeded = service.Read(User, () => settings, false);
        var settingsPath = Path.Combine(f.ConfigRoot, User, "settings.json");
        var settingsBytes = File.ReadAllBytes(settingsPath);
        var reread = service.Read(User, () => throw new Exception("must not seed"), false);
        Assert.Equal(settingsBytes, File.ReadAllBytes(settingsPath));
        Assert.True(service.TrySave(User, new RevisionedSettingsRequest { Revision = reread.Revision, Settings = reread.Settings }, false, out _));
        Assert.Equal(settingsBytes, File.ReadAllBytes(settingsPath));

        var shortcuts = new UserShortcuts { Shortcuts = [new() { Name = "GoToHome", Key = "Q", Label = "Home", Category = "Nav" }] };
        f.Manager.SaveUserConfiguration(User, "shortcuts.json", shortcuts);
        var shortcutsPath = Path.Combine(f.ConfigRoot, User, "shortcuts.json");
        var shortcutsBytes = File.ReadAllBytes(shortcutsPath);
        var readShortcuts = f.Manager.GetUserConfigurationStrict<UserShortcuts>(User, "shortcuts.json");
        Assert.Equal(shortcutsBytes, File.ReadAllBytes(shortcutsPath));
        f.Manager.SaveUserConfiguration(User, "shortcuts.json", readShortcuts);
        Assert.Equal(shortcutsBytes, File.ReadAllBytes(shortcutsPath));

        var hidden = new UserHiddenContent { Items = new() { [User] = new() { ItemId = User, Name = "Film", Type = "Movie" } } };
        f.Manager.SaveUserConfiguration(User, "hidden-content.json", hidden);
        var hiddenPath = Path.Combine(f.ConfigRoot, User, "hidden-content.json");
        var hiddenBytes = File.ReadAllBytes(hiddenPath);
        var readHidden = f.Manager.GetUserConfigurationStrict<UserHiddenContent>(User, "hidden-content.json");
        Assert.Equal(hiddenBytes, File.ReadAllBytes(hiddenPath));
        f.Manager.SaveUserConfiguration(User, "hidden-content.json", readHidden);
        Assert.Equal(hiddenBytes, File.ReadAllBytes(hiddenPath));

        var elsewhere = new ElsewhereSettings { Region = "DE", Regions = ["DE", "US"], Services = ["Netflix"], SeasonProviders = true };
        f.Manager.SaveUserConfiguration(User, "elsewhere.json", elsewhere);
        var elsewherePath = Path.Combine(f.ConfigRoot, User, "elsewhere.json");
        var elsewhereBytes = File.ReadAllBytes(elsewherePath);
        var readElsewhere = f.Manager.ReadUserConfiguration<ElsewhereSettings>(User, "elsewhere.json");
        Assert.Equal(elsewhereBytes, File.ReadAllBytes(elsewherePath));
        f.Manager.SaveUserConfiguration(User, "elsewhere.json", readElsewhere);
        Assert.Equal(elsewhereBytes, File.ReadAllBytes(elsewherePath));

        var bookmarks = new UserBookmark { Bookmarks = new() { ["Bm_1"] = new() { ItemId = User, Name = "Film", Timestamp = 12.5, Label = "Scene", SeasonNumber = 1, EpisodeNumber = 2 } } };
        f.Manager.SaveUserConfiguration(User, "bookmark.json", bookmarks);
        var bookmarkPath = Path.Combine(f.ConfigRoot, User, "bookmark.json");
        var bookmarkBytes = File.ReadAllBytes(bookmarkPath);
        var readBookmarks = f.Manager.ReadUserConfiguration<UserBookmark>(User, "bookmark.json");
        Assert.Equal(bookmarkBytes, File.ReadAllBytes(bookmarkPath));
        f.Manager.SaveUserConfiguration(User, "bookmark.json", readBookmarks);
        Assert.Equal(bookmarkBytes, File.ReadAllBytes(bookmarkPath));
    }

    // 12.19 could not read these either, showed the defaults and lost the file with the next save. After that they were an
    // error for ever, and their owner could save nothing. Now one value costs its own field alone.
    [Theory]
    [InlineData("\"PauseScreenDelaySeconds\": \"abc\"", "\"PauseScreenDelaySeconds\":5")]
    [InlineData("\"PauseScreenDelaySeconds\": \"9.5\"", "\"PauseScreenDelaySeconds\":5")]
    [InlineData("\"PauseScreenDelaySeconds\": 9.5", "\"PauseScreenDelaySeconds\":5")]
    [InlineData("\"PauseScreenDelaySeconds\": {\"a\":[1]}", "\"PauseScreenDelaySeconds\":5")]
    [InlineData("\"PauseScreenDelaySeconds\": \"abc\", \"PauseScreenDelaySeconds\": 9", "\"PauseScreenDelaySeconds\":9")]
    [InlineData("\"AutoSkipIntro\": \"yes\"", "\"AutoSkipIntro\":false")]
    [InlineData("\"RatingTagsMinScore\": \"NaN\"", "\"RatingTagsMinScore\":0")]
    [InlineData("\"RatingTagsSources\": [\"imdb\", {\"a\":1}]", "\"RatingTagsSources\":[\"imdb\"]")]
    [InlineData("\"TagKindLooks\": [{\"Kind\":\"quality\",\"Opacity\":\"abc\",\"Scale\":90}]", "\"TagKindLooks\":[{\"Kind\":\"quality\",\"Opacity\":null,\"Scale\":90}]")]
    public void AValueThatDoesNotFitGetsItsDefaultAndTheNextSavePutsTheFileRight(string edited, string read)
    {
        using var fixture = new ApiPluginFixture();
        var stored = "{" + edited + ", \"DisplayLanguage\": \"de\", \"Future\": {\"keep\":1e400}}";
        var path = fixture.Core.Write(User, stored);
        var controller = SettingsOf(fixture, User);
        RevisionedSettingsResponse Load() => Assert.IsType<RevisionedSettingsResponse>(Assert.IsType<Microsoft.AspNetCore.Mvc.JsonResult>(controller.GetRevisionedSettings(User)).Value);
        var loaded = Load();
        Assert.Equal("de", loaded.Settings.DisplayLanguage);
        Assert.Contains(read, System.Text.Json.JsonSerializer.Serialize<JellyfinEnhancedUserSettings>(loaded.Settings));
        Assert.Equal(stored, File.ReadAllText(Assert.Single(Directory.GetFiles(Path.GetDirectoryName(path)!))));

        loaded.Settings.AutoPauseEnabled = true;
        Assert.IsType<Microsoft.AspNetCore.Mvc.JsonResult>(controller.SaveRevisionedSettings(User, new() { Revision = loaded.Revision, Settings = loaded.Settings }));
        var right = JObject.Parse(File.ReadAllText(path)).ToString(Newtonsoft.Json.Formatting.None);
        Assert.Contains(read, right);
        Assert.Contains("\"DisplayLanguage\":\"de\"", right);
        Assert.Contains("\"keep\":1e400", File.ReadAllText(path).Replace(" ", string.Empty, StringComparison.Ordinal));
        Assert.True(Load().Settings.AutoPauseEnabled);
        Assert.Equal(stored, File.ReadAllText(Assert.Single(Directory.GetFiles(Path.GetDirectoryName(path)!, "*.corrupt-*"))));
    }

    /// <summary>A page asks for nothing after its own save (docs/rewrite/live.md): it has to hear when the server stored something else.</summary>
    [Fact]
    public void ASaveThatWasPutRightCountsAsOneMoreChangeAndOneStoredAsSentDoesNot()
    {
        using var fixture = new ApiPluginFixture();
        var user = Guid.NewGuid();
        var id = user.ToString("N");
        var maintenance = new MaintenanceModeService(Moq.Mock.Of<MediaBrowser.Controller.Library.IUserManager>(), Moq.Mock.Of<MediaBrowser.Controller.Session.ISessionManager>(), fixture.Core.Paths.Object, fixture.Core.Logger);
        var controller = (JeSettingsController)ApiAssetTests.Controller(typeof(JeSettingsController), fixture.Core, maintenance, fixture.Core.Manager);
        controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(user, false);
        string Save(Action<JellyfinEnhancedUserSettings> change)
        {
            var loaded = Assert.IsType<RevisionedSettingsResponse>(Assert.IsType<Microsoft.AspNetCore.Mvc.JsonResult>(controller.GetRevisionedSettings(id)).Value);
            change(loaded.Settings);
            Assert.IsType<Microsoft.AspNetCore.Mvc.JsonResult>(controller.SaveRevisionedSettings(id, new RevisionedSettingsRequest { Revision = loaded.Revision, Settings = loaded.Settings }));
            return Jellyfin.Plugin.JellyfinEnhanced.Shared.Live.LiveState.Current.For(id);
        }

        // The store's own count comes through an event that nobody listens to here: only the count of this route is seen.
        var before = Save(s => s.AutoPauseEnabled = !s.AutoPauseEnabled);
        Assert.Equal(before, Save(s => { s.QualityTagsEnabled = true; s.TagsHideOnHover = true; s.LastOpenedTab = "ui"; }));
        Assert.Equal(before, Save(s => s.CustomSubtitleTextColor = "#FFFF00FF"));
        Assert.NotEqual(before, Save(s => s.CustomSubtitleTextColor = "no colour"));

        // Kept looks come from the page with a capital first letter in the title's id, the newest last.
        static TagLayoutLock Look(int at, string layout = "bands") => new() { Layout = layout, Density = "full", LockedAt = at };
        Save(s => s.TagLayoutLocks = new() { [User] = Look(1), ["b" + User[1..]] = Look(2) });
        before = Save(s => s.AutoPauseEnabled = !s.AutoPauseEnabled);
        Dictionary<string, TagLayoutLock> AsThePage(params (string Id, TagLayoutLock Look)[] looks) => looks.ToDictionary(look => char.ToUpperInvariant(look.Id[0]) + look.Id[1..], look => look.Look);
        Assert.Equal(before, Save(s => s.TagLayoutLocks = AsThePage((User, s.TagLayoutLocks![User]), ("b" + User[1..], s.TagLayoutLocks["b" + User[1..]]))));
        Assert.Equal(before, Save(s => s.TagLayoutLocks = AsThePage([.. s.TagLayoutLocks!.Select(look => (look.Key, look.Value)), ("c" + User[1..], s.TagLayoutLocks![User])])));
        Assert.NotEqual(before, Save(s => s.TagLayoutLocks = AsThePage((User, Look(3, "no layout")))));
    }

    [Fact]
    public async Task GuardedRoutesEnforceUserScopeAndReturnConflictWithoutChangingBytes()
    {
        using var fixture = new ApiPluginFixture();
        var user = Guid.NewGuid();
        var maintenance = new MaintenanceModeService(Moq.Mock.Of<MediaBrowser.Controller.Library.IUserManager>(), Moq.Mock.Of<MediaBrowser.Controller.Session.ISessionManager>(), fixture.Core.Paths.Object, fixture.Core.Logger);
        var controller = (JeSettingsController)ApiAssetTests.Controller(typeof(JeSettingsController), fixture.Core, maintenance, fixture.Core.Manager);
        controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(user, false);
        Assert.IsType<Microsoft.AspNetCore.Mvc.ForbidResult>(controller.GetRevisionedSettings(Guid.NewGuid().ToString("N")));
        var loaded = Assert.IsType<RevisionedSettingsResponse>(Assert.IsType<Microsoft.AspNetCore.Mvc.JsonResult>(controller.GetRevisionedSettings(user.ToString("N"))).Value);
        var httpResult = Assert.IsType<Microsoft.AspNetCore.Mvc.JsonResult>(controller.GetRevisionedSettings(user.ToString("N")));
        var serializer = Assert.IsType<System.Text.Json.JsonSerializerOptions>(httpResult.SerializerSettings);
        await NodeScenarios.Run("tests/frontend/contracts/check-wire.mjs", ["settings", "false"], System.Text.Json.JsonSerializer.Serialize(loaded, serializer));
        var request = new RevisionedSettingsRequest { Revision = loaded.Revision, Settings = loaded.Settings };
        loaded.Settings.AutoPauseEnabled = !loaded.Settings.AutoPauseEnabled;
        var receipt = Assert.IsType<SettingsSaveReceipt>(Assert.IsType<Microsoft.AspNetCore.Mvc.JsonResult>(controller.SaveRevisionedSettings(user.ToString("N"), request)).Value);
        Assert.NotEqual(loaded.Revision, receipt.Revision);
        Assert.IsType<Microsoft.AspNetCore.Mvc.ConflictObjectResult>(controller.SaveRevisionedSettings(user.ToString("N"), request));
        Assert.Equal(receipt.Revision, fixture.Core.Manager.ReadUserConfigurationDocument(user.ToString("N"), "settings.json").Revision);
    }

    [Fact]
    public async Task ASaveReadsTheSettingsFileOnce()
    {
        using var f = new CoreFixture();
        const string stored = "{\"DisplayLanguage\":\"de\",\"AutoPauseEnabled\":true}";
        var revision = "sha256:" + Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(stored)));
        var service = new SettingsDocumentService(f.Manager);
        var path = Path.Combine(f.ConfigRoot, User, "settings.json");
        using var held = new HeldRead(path);
        var save = Until.OnThread(() => service.TrySave(User, new RevisionedSettingsRequest
        {
            Revision = revision,
            Settings = new JellyfinEnhancedUserSettings { DisplayLanguage = "fr", AutoPauseEnabled = false },
        }, false, out _), out _);
        await held.Opened();
        // A second read of the file during the save hits this instead of using the snapshot already held under the lock.
        File.WriteAllText(path, "{second read");
        held.Finish(stored);
        Assert.True(await save.WaitAsync(Until.Hang));
        using var saved = System.Text.Json.JsonDocument.Parse(File.ReadAllText(path));
        Assert.Equal("fr", saved.RootElement.GetProperty("DisplayLanguage").GetString());
    }

}
