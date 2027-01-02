using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Admin;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Admin.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Admin.Services;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Moq;
using Newtonsoft.Json;
using JsonElement = System.Text.Json.JsonElement;
using StjSerializer = System.Text.Json.JsonSerializer;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Settings;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// The Media Tags tab of the configuration page: the old page address's
/// redirect, the tab's files, the cache summary it reads, its field patch, and
/// What's New still tracking the settings it took over from the main form.
/// </summary>
[Collection("Plugin singleton")]
public class ApiMediaTagsPageTests
{
    [Fact]
    public async Task TheOldPageAddressRedirectsToTheTabAndTheTabServesItsModules()
    {
        using var f = new ApiPluginFixture();
        var assembly = typeof(Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced).Assembly;
        async Task<string> Read(string resource)
        {
            using var stream = assembly.GetManifestResourceStream(resource);
            Assert.NotNull(stream);
            return await new StreamReader(stream!).ReadToEndAsync();
        }

        // The old address is a redirect outside the menu: to the configuration page's Media Tags tab, same section and group.
        var old = Assert.Single(f.Plugin.GetPages(), p => p.Name == "JellyfinEnhancedMediaTags");
        Assert.False(old.EnableInMainMenu);
        var stub = await Read(old.EmbeddedResourcePath);
        Assert.Equal("Jellyfin.Plugin.JellyfinEnhanced.Configuration.mediaTagsPage.html", old.EmbeddedResourcePath);
        Assert.Contains("jeSection=media-tags", stub);
        Assert.Contains("window.location.replace(", stub);
        Assert.DoesNotContain("admin-tags.js", stub);

        // The configuration page holds the tab (after its form) and loads the tab's script and stylesheet.
        var main = Assert.Single(f.Plugin.GetPages(), p => p.Name == f.Plugin.Name);
        var html = await Read(main.EmbeddedResourcePath);
        Assert.Contains("data-tab=\"media-tags\"", html);
        Assert.True(html.IndexOf("id=\"media-tags\"", StringComparison.Ordinal) > html.IndexOf("</form>", StringComparison.Ordinal), "the tab sits after the form");
        Assert.Contains("/JellyfinEnhanced/js/enhanced/admintags/admin-tags.js", html);
        Assert.Contains("/JellyfinEnhanced/js/enhanced/admintags/admin-tags.css", html);

        var controller = ApiAssetTests.Controller(f.Core);
        foreach (var (path, type) in new[] { ("enhanced/admintags/admin-tags.js", "application/javascript"), ("enhanced/admintags/admin-tags.css", "text/css"), ("enhanced/admintags/sections/layout.js", "application/javascript") })
        {
            var result = Assert.IsType<FileStreamResult>(controller.GetScript(path));
            Assert.Equal(type + "; charset=utf-8", result.ContentType);
        }
    }

    [Fact]
    public void CacheSummaryIsAdminOnlyAndReportsTheCache()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        using var cache = new TagCacheService(Mock.Of<ILibraryManager>(), f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        var controller = ApiAssetTests.Controller(f.Core, cache);
        void SignIn(bool admin) => controller.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.NewGuid(), admin) } };

        SignIn(admin: false);
        Assert.IsType<ForbidResult>(ApiAssetTests.SiblingOf<JeMediaTagsController>(controller).GetTagCacheSummary());

        SignIn(admin: true);
        var body = JsonConvert.SerializeObject(Assert.IsType<OkObjectResult>(ApiAssetTests.SiblingOf<JeMediaTagsController>(controller).GetTagCacheSummary()).Value);
        Assert.Equal("{\"enabled\":true,\"idle\":false,\"entries\":0,\"lastModified\":0,\"rebuilding\":false,\"rebuildFailed\":false}", body);

        f.Plugin.Configuration.TagCacheServerMode = false;
        body = JsonConvert.SerializeObject(Assert.IsType<OkObjectResult>(ApiAssetTests.SiblingOf<JeMediaTagsController>(controller).GetTagCacheSummary()).Value);
        Assert.Equal("{\"enabled\":false,\"idle\":false,\"entries\":0,\"lastModified\":0,\"rebuilding\":false,\"rebuildFailed\":false}", body);

        // On, with nothing that reads it (no tag type for the administrator or any user): idle.
        f.Plugin.Configuration.TagCacheServerMode = true;
        cache.InitializeDemand(f.Core.Manager);
        Assert.True(cache.TryEnterIdleAtStartup());
        body = JsonConvert.SerializeObject(Assert.IsType<OkObjectResult>(ApiAssetTests.SiblingOf<JeMediaTagsController>(controller).GetTagCacheSummary()).Value);
        Assert.Equal("{\"enabled\":true,\"idle\":true,\"entries\":0,\"lastModified\":0,\"rebuilding\":false,\"rebuildFailed\":false}", body);
    }

    [Fact]
    public async Task CacheSummarySaysWhetherTheLastRebuildBrokeOff()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.TagCacheServerMode = true;
        var fails = true;
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemIds(It.IsAny<MediaBrowser.Controller.Entities.InternalItemsQuery>())).Returns(() => fails ? throw new InvalidOperationException("database is locked") : []);
        using var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        var controller = ApiAssetTests.Controller(f.Core, cache);
        controller.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.NewGuid(), true) } };
        var tags = ApiAssetTests.SiblingOf<JeMediaTagsController>(controller);
        async Task<string> Rebuild()
        {
            Assert.IsType<OkObjectResult>(tags.RebuildTagCache());
            await Until.True(() => !cache.IsRebuilding, "the rebuild ended");
            return JsonConvert.SerializeObject(Assert.IsType<OkObjectResult>(tags.GetTagCacheSummary()).Value);
        }

        Assert.Contains("\"rebuildFailed\":true", await Rebuild());
        fails = false;
        Assert.Contains("\"rebuildFailed\":false", await Rebuild());
        // Switched off while it ran: it stopped without a cache.
        library.Setup(l => l.GetItemIds(It.IsAny<MediaBrowser.Controller.Entities.InternalItemsQuery>())).Returns(() => { f.Plugin.Configuration.TagCacheServerMode = false; return []; });
        Assert.Contains("\"rebuildFailed\":true", await Rebuild());
    }

    [Fact]
    public void WhatsNewTracksTheSettingsOnTheMediaTagsPage()
    {
        using var f = new ApiPluginFixture();
        var service = new WhatsNewService(f.Core.Paths.Object, f.Core.Logger);
        service.CheckForNewSettings();
        var path = Path.Combine(f.Core.ConfigRoot, "config-schema-snapshot.json");
        var ids = JsonConvert.DeserializeObject<ConfigSchemaSnapshot>(File.ReadAllText(path))!.SettingIds;
        // Moved off configPage.html, declared by the page's section modules under their old ids.
        foreach (var id in new[] { "qualityTagsEnabled", "showResolutionTag", "tagLayout", "statusTagsJustAddedDays", "tagStylesEnabled", "tagCacheServerMode", "nativePosterTagsWebClientNames", "tagLookRulesJson", "tagScale", "tagGap", "tagEdgeSpacing", "awardsTagsEnabled", "awardsTagsImdbList", "awardsTagsRefreshHours", "logoTagsMovieMode", "logoTagsSeriesMode", "logoTagsRegion", "logoTagsMaxLogos", "customTagRules", "statusTagsLeaving", "statusTagsDirectPlay", "leavingSoonCollections" })
        {
            Assert.Contains(id, ids);
        }

        // Still on the main page.
        Assert.Contains("devMode", ids);
        Assert.Equal(ids.Count, ids.Distinct().Count());
    }

    /// <summary>The admin page's field patch: per-field writes on top of the live configuration.</summary>
    private static (JeAdminController Controller, Action<bool> SignIn) PatchController(ApiPluginFixture f)
    {
        var controller = (JeAdminController)ApiAssetTests.Controller(typeof(JeAdminController), f.Core);
        void SignIn(bool admin) => controller.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.NewGuid(), admin) } };
        SignIn(true);
        return (controller, SignIn);
    }

    private static ConfigurationPatchRequest Patch(object changes, object? expected = null) => new()
    {
        Changes = StjSerializer.Deserialize<Dictionary<string, JsonElement>>(StjSerializer.Serialize(changes)),
        Expected = expected == null ? null : StjSerializer.Deserialize<Dictionary<string, JsonElement>>(StjSerializer.Serialize(expected)),
    };

    [Fact]
    public void InvalidSeerrPatternsRejectTheWholeSettingsChange()
    {
        using var f = new ApiPluginFixture();
        var (controller, _) = PatchController(f);
        const string patterns = "^JE Arr Tag: \\d+-.+$\n^library:(movies|series)-\\d+$";
        Assert.IsType<OkObjectResult>(controller.PatchSettings(Patch(new { JellyseerrAllowedTagExclusionPatterns = patterns })));
        var original = f.Plugin.Configuration.ShowFileSizes;
        var refused = Assert.IsType<BadRequestObjectResult>(controller.PatchSettings(Patch(new
        {
            ShowFileSizes = !original,
            JellyseerrAllowedTagExclusionPatterns = "^other$\r\n\r\n["
        })));
        Assert.Contains("line 3", StjSerializer.Serialize(refused.Value));
        Assert.Equal(patterns, f.Plugin.Configuration.JellyseerrAllowedTagExclusionPatterns);
        Assert.Equal(original, f.Plugin.Configuration.ShowFileSizes);
    }

    [Fact]
    public void TheSettingsPatchSavesAnyPageSettingForAnAdministratorAndNothingTheServerOwns()
    {
        using var f = new ApiPluginFixture();
        var (controller, signIn) = PatchController(f);
        signIn(false);
        Assert.IsType<ForbidResult>(controller.PatchSettings(Patch(new { ShowFileSizes = true })));
        signIn(true);

        // Not a Media Tags field, and longer than a Media Tags text may be.
        var links = new string('a', 5000);
        f.Plugin.Configuration.ShowFileSizes = false;
        Assert.IsType<OkObjectResult>(controller.PatchSettings(Patch(new { ShowFileSizes = true, CustomPluginLinks = links }, new { ShowFileSizes = false })));
        Assert.True(f.Plugin.Configuration.ShowFileSizes);
        Assert.Equal(links, f.Plugin.Configuration.CustomPluginLinks);

        // A Media Tags field keeps its own contract here too.
        Assert.IsType<BadRequestObjectResult>(controller.PatchSettings(Patch(new { LogoTagsMaxLogos = 9999 })));

        // Changed since it was read: refused, nothing written.
        Assert.IsType<ConflictObjectResult>(controller.PatchSettings(Patch(new { ShowFileSizes = false }, new { ShowFileSizes = false })));
        Assert.True(f.Plugin.Configuration.ShowFileSizes);

        foreach (var field in new[] { "AnalyticsInstallId", "AnalyticsInstallSecret", "AnalyticsLastPayloadJson", "CustomTagRuleKey", "NoSuchSetting" })
            Assert.IsType<BadRequestObjectResult>(controller.PatchSettings(Patch(new Dictionary<string, object> { [field] = "x" })));
        // The wrong type is refused, not coerced.
        Assert.IsType<BadRequestObjectResult>(controller.PatchSettings(Patch(new { ShowFileSizes = "yes" })));
    }

    [Fact]
    public void TheMaintainerrSourceBelongsToTheServicesFormNotTheMediaTagsPatch()
    {
        using var f = new ApiPluginFixture();
        var (controller, _) = PatchController(f);
        f.Plugin.Configuration.LeavingSoonMaintainerrApiKey = "old-key";
        f.Plugin.Configuration.LeavingSoonMaintainerrUrl = "http://maintainerr:6246";
        // Every Leaving soon source field is refused by this page's patch (the Services tab saves them), whole request included.
        foreach (var field in new[] { "LeavingSoonMaintainerrApiKey", "LeavingSoonMaintainerrUrl", "LeavingSoonRefreshHours", "LeavingSoonMaintainerrActions", "LeavingSoonHomeRow" })
        {
            var refused = Assert.IsType<BadRequestObjectResult>(controller.PatchConfiguration(Patch(new Dictionary<string, object> { [field] = field.EndsWith("Hours") ? 12 : field.EndsWith("Actions") || field.EndsWith("Row") ? false : "x", ["TagGap"] = "roomy" })));
            Assert.Contains(field, StjSerializer.Serialize(refused.Value));
        }

        Assert.Equal("old-key", f.Plugin.Configuration.LeavingSoonMaintainerrApiKey);
        Assert.Equal("default", f.Plugin.Configuration.TagGap);
    }

    [Fact]
    public void AFullSaveStoresTheLeavingSoonSourceTrimmedAndKeepsTheStoredValueWhenOneIsRefused()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.LeavingSoonMaintainerrUrl = "http://maintainerr:6246";
        f.Plugin.Configuration.LeavingSoonMaintainerrApiKey = "old-key";
        f.Plugin.Configuration.LeavingSoonCollections = "Old";

        var good = new PluginConfiguration { LeavingSoonMaintainerrUrl = " https://m.example/maintainerr ", LeavingSoonMaintainerrApiKey = " new-key ", LeavingSoonCollections = " Leaving Soon\nGone Soon ", LeavingSoonRefreshHours = 500 };
        Assert.Empty(LeavingSoonSources.NormalizeSource(good, f.Plugin.Configuration));
        Assert.Equal("https://m.example/maintainerr", good.LeavingSoonMaintainerrUrl);
        Assert.Equal("new-key", good.LeavingSoonMaintainerrApiKey);
        Assert.Equal("Leaving Soon\nGone Soon", good.LeavingSoonCollections);
        Assert.Equal(168, good.LeavingSoonRefreshHours);

        var bad = new PluginConfiguration { LeavingSoonMaintainerrUrl = "ftp://x", LeavingSoonMaintainerrApiKey = "has space", LeavingSoonCollections = string.Join("\n", Enumerable.Range(0, 21).Select(i => "C" + i)), LeavingSoonRefreshHours = 0 };
        var problems = LeavingSoonSources.NormalizeSource(bad, f.Plugin.Configuration);
        Assert.Equal(3, problems.Count);
        Assert.DoesNotContain(problems, p => p.Contains("has space") || p.Contains("old-key"));
        Assert.Equal("http://maintainerr:6246", bad.LeavingSoonMaintainerrUrl);
        Assert.Equal("old-key", bad.LeavingSoonMaintainerrApiKey);
        Assert.Equal("Old", bad.LeavingSoonCollections);
        Assert.Equal(1, bad.LeavingSoonRefreshHours);

        // Cleared fields stay cleared (that is how an administrator turns the source off), and a first save has nothing to keep.
        var cleared = new PluginConfiguration { LeavingSoonMaintainerrUrl = "", LeavingSoonMaintainerrApiKey = "", LeavingSoonCollections = "" };
        Assert.Empty(LeavingSoonSources.NormalizeSource(cleared, f.Plugin.Configuration));
        Assert.Equal(string.Empty, cleared.LeavingSoonMaintainerrUrl);
        Assert.Equal(string.Empty, LeavingSoonSources.NormalizeSource(new PluginConfiguration { LeavingSoonMaintainerrUrl = "nonsense" }, null).Count == 1 ? "" : "x");
    }

    [Fact]
    public void TwoAdministratorsEditingDifferentFieldsBothPersist()
    {
        using var f = new ApiPluginFixture();
        var (controller, _) = PatchController(f);
        f.Plugin.Configuration.DevMode = true;
        // Both pages read the configuration before either saved.
        var a = controller.PatchConfiguration(Patch(new { TagsHideOnHover = true }, new { TagsHideOnHover = false }));
        var b = controller.PatchConfiguration(Patch(new { DisableTagsOnSearchPage = true }, new { DisableTagsOnSearchPage = false }));
        Assert.IsType<OkObjectResult>(a);
        Assert.IsType<OkObjectResult>(b);
        Assert.True(f.Plugin.Configuration.TagsHideOnHover);
        Assert.True(f.Plugin.Configuration.DisableTagsOnSearchPage);
        Assert.True(f.Plugin.Configuration.DevMode, "fields nobody patched keep the server value");
    }

    [Fact]
    public void TwoAdministratorsEditingTheSameFieldGetAConflictAndNothingIsOverwritten()
    {
        using var f = new ApiPluginFixture();
        var (controller, _) = PatchController(f);
        f.Plugin.Configuration.StatusTagsJustAddedDays = 7;
        Assert.IsType<OkObjectResult>(controller.PatchConfiguration(Patch(new { StatusTagsJustAddedDays = 8 }, new { StatusTagsJustAddedDays = 7 })));
        // B read 7 too and saves 9 together with an unrelated field: refused as a whole.
        var refused = Assert.IsType<ConflictObjectResult>(controller.PatchConfiguration(Patch(new { StatusTagsJustAddedDays = 9, TagsHideOnHover = true }, new { StatusTagsJustAddedDays = 7, TagsHideOnHover = false })));
        Assert.Equal("{\"conflicts\":{\"StatusTagsJustAddedDays\":8}}", StjSerializer.Serialize(refused.Value));
        Assert.Equal(8, f.Plugin.Configuration.StatusTagsJustAddedDays);
        Assert.False(f.Plugin.Configuration.TagsHideOnHover, "a refused patch writes nothing");
        // Keep mine: the same edit against the value now on the server.
        Assert.IsType<OkObjectResult>(controller.PatchConfiguration(Patch(new { StatusTagsJustAddedDays = 9 }, new { StatusTagsJustAddedDays = 8 })));
        Assert.Equal(9, f.Plugin.Configuration.StatusTagsJustAddedDays);
        // Both choosing the same value is not a conflict.
        Assert.IsType<OkObjectResult>(controller.PatchConfiguration(Patch(new { StatusTagsJustAddedDays = 9 }, new { StatusTagsJustAddedDays = 3 })));
    }

    [Fact]
    public void PatchKeepsObjectFieldsComparesThemByValueAndReturnsTheStoredValues()
    {
        using var f = new ApiPluginFixture();
        var (controller, _) = PatchController(f);
        var order = new List<string> { "quality", "genre" };
        Assert.IsType<OkObjectResult>(controller.PatchConfiguration(Patch(new { TagGroupOrder = order }, new { TagGroupOrder = (object?)null })));
        Assert.Equal(order, f.Plugin.Configuration.TagGroupOrder);
        // An equal list read back from the API is not a conflict; the server stores the canonical spelling.
        var ok = Assert.IsType<OkObjectResult>(controller.PatchConfiguration(Patch(new { TagGroupOrder = new[] { "Genre" }, TagLayout = " Bands " }, new { TagGroupOrder = new[] { "quality", "genre" } })));
        Assert.Equal("{\"values\":{\"TagGroupOrder\":[\"genre\"],\"TagLayout\":\"bands\"}}", StjSerializer.Serialize(ok.Value));
        Assert.Equal("bands", f.Plugin.Configuration.TagLayout);
    }

    [Fact]
    public void ServerWideItemLooksAreWrittenNormalizedAndAConflictingListIsRefused()
    {
        using var f = new ApiPluginFixture();
        var (controller, _) = PatchController(f);
        var look = new { ItemId = "AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA", Layout = "Bands", Density = "compact", Caps = new { Quality = 2 }, Scope = "item", LockedAt = 5 };
        var ok = Assert.IsType<OkObjectResult>(controller.PatchConfiguration(Patch(new { TagLookItemOverrides = new[] { look } }, new { TagLookItemOverrides = (object?)null })));
        var stored = Assert.Single(f.Plugin.Configuration.TagLookItemOverrides!);
        Assert.Equal(("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "bands", 2, "item"), (stored.ItemId, stored.Layout, stored.Caps!.Quality!.Value, stored.Scope));
        Assert.Contains("\"ItemId\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\"", StjSerializer.Serialize(ok.Value), StringComparison.Ordinal);
        // Someone else's list moved on meanwhile: refused, nothing written.
        Assert.IsType<ConflictObjectResult>(controller.PatchConfiguration(Patch(new { TagLookItemOverrides = Array.Empty<object>() }, new { TagLookItemOverrides = (object?)null })));
        Assert.Single(f.Plugin.Configuration.TagLookItemOverrides!);
        // An empty list is stored as none.
        Assert.IsType<OkObjectResult>(controller.PatchConfiguration(Patch(new { TagLookItemOverrides = Array.Empty<object>() })));
        Assert.Null(f.Plugin.Configuration.TagLookItemOverrides);
    }

    [Fact]
    public void PatchIsAdminOnlyAndRefusesUnknownFieldsAndBadValues()
    {
        using var f = new ApiPluginFixture();
        var (controller, signIn) = PatchController(f);
        signIn(false);
        Assert.IsType<ForbidResult>(controller.PatchConfiguration(Patch(new { TagsHideOnHover = true })));
        Assert.False(f.Plugin.Configuration.TagsHideOnHover);
        signIn(true);
        Assert.IsType<BadRequestObjectResult>(controller.PatchConfiguration(Patch(new { NoSuchField = 1 })));
        Assert.IsType<BadRequestObjectResult>(controller.PatchConfiguration(Patch(new { TagsHideOnHover = "maybe" })));
        Assert.IsType<BadRequestObjectResult>(controller.PatchConfiguration(new ConfigurationPatchRequest()));
        Assert.False(f.Plugin.Configuration.TagsHideOnHover);
    }

    /// <summary>The page's fields (tests/fixtures/admin-tags-page-fields.json, which the page's own list must equal too).</summary>
    private static List<string> PageFields()
    {
        using var stream = typeof(ApiMediaTagsPageTests).Assembly.GetManifestResourceStream("AdminTagsPageFields.json")!;
        using var json = System.Text.Json.JsonDocument.Parse(stream);
        return json.RootElement.GetProperty("fields").EnumerateArray().Select(e => e.GetString()!).ToList();
    }

    [Fact]
    public void ThePatchAcceptsExactlyTheFieldsTheSectionModulesDeclare()
    {
        Assert.Equal(PageFields().OrderBy(x => x, StringComparer.Ordinal), MediaTagsPageFields.Allowed.OrderBy(x => x, StringComparer.Ordinal));
        // The declarations are read lexically: key, an ordered field's orderKey, and a section's writes.
        const string module = """
            A.registerSection({
                id: 'x',
                tab: 'groups',
                writes: ['TagLayouts', 'TagGroupCaps'],
                fields: [
                    { id: 'showResolutionTag', key: 'ShowResolutionTag', type: 'ordered', orderKey: 'ResolutionTagOrder', label: 'y' },
                ],
            });
            """;
        Assert.Equal(new[] { "ResolutionTagOrder", "ShowResolutionTag", "TagGroupCaps", "TagLayouts" }, MediaTagsPageFields.Parse(new[] { module }).OrderBy(x => x, StringComparer.Ordinal));
    }

    [Fact]
    public void EveryPageFieldIsAcceptedWithItsStoredValue()
    {
        using var f = new ApiPluginFixture();
        var (controller, _) = PatchController(f);
        var stored = System.Text.Json.Nodes.JsonNode.Parse(StjSerializer.Serialize(f.Plugin.Configuration, Jellyfin.Extensions.Json.JsonDefaults.Options))!.AsObject();
        foreach (var field in PageFields())
        {
            var request = new ConfigurationPatchRequest { Changes = new() { [field] = StjSerializer.SerializeToElement(stored[field]) } };
            var result = controller.PatchConfiguration(request);
            Assert.True(result is OkObjectResult, $"{field}: {StjSerializer.Serialize((result as ObjectResult)?.Value)}");
        }
    }

    [Fact]
    public void TierTwoPortsNormalizeAndSaveWithoutExposingServerState()
    {
        using var f = new ApiPluginFixture();
        var (controller, _) = PatchController(f);
        var result = controller.PatchConfiguration(Patch(new {
            TagScale = " LARGER ", TagGap = " Roomy ", TagEdgeSpacing = " FLUSH ",
            AwardsTagsEnabled = true, AwardsTagsImdbList = "12345", AwardsTagsLetterboxdList = "owner/list", AwardsTagsRefreshHours = 12,
            AwardsTagImageSizes = "{ \"imdbTop250\": 20, \"oscar\": 40, \"emmy\": 0 }", AwardsTagImageArrangement = " ROW ", AwardsTagsOrder = new[] { "emmy" },
            LogoTagsMovieMode = " STUDIO ", LogoTagsSeriesMode = " PROVIDER ", LogoTagsRegion = " au ", LogoTagsMaxLogos = 2,
            CustomTagRules = new[] { new { Match = " TAG ", Value = " Remaster ", Label = " Remaster ", Icon = " theaters " } }
        }));
        Assert.IsType<OkObjectResult>(result);
        var c = f.Plugin.Configuration;
        Assert.Equal("larger", c.TagScale); Assert.Equal("roomy", c.TagGap); Assert.Equal("flush", c.TagEdgeSpacing);
        Assert.Equal(("{\"oscar\":40,\"imdbTop250\":20}", "row"), (c.AwardsTagImageSizes, c.AwardsTagImageArrangement));
        Assert.Equal(new[] { "emmy", "oscar", "imdbTop250", "letterboxdTop250", "certifiedFresh" }, c.AwardsTagsOrder);
        Assert.Equal("studio", c.LogoTagsMovieMode); Assert.Equal("provider", c.LogoTagsSeriesMode); Assert.Equal("AU", c.LogoTagsRegion);
        Assert.Equal("Remaster", Assert.Single(c.CustomTagRules).Value);
        Assert.DoesNotContain("CustomTagRuleKey", StjSerializer.Serialize(((OkObjectResult)result).Value));
        Assert.IsType<OkObjectResult>(controller.PatchConfiguration(Patch(new { LogoTagsRegion = "" })));
        Assert.Equal("", f.Plugin.Configuration.LogoTagsRegion);
        var tooMany = Enumerable.Range(0, 21).Select(i => new { Match = "tag", Value = "Tag " + i, Label = "Label " + i }).ToArray();
        Assert.IsType<BadRequestObjectResult>(controller.PatchConfiguration(Patch(new { CustomTagRules = tooMany })));
    }

    [Fact]
    public void FieldsThePageDoesNotOwnAreRefusedAndNothingIsWritten()
    {
        using var f = new ApiPluginFixture();
        var (controller, _) = PatchController(f);
        f.Plugin.Configuration.TMDB_API_KEY = "server-key";
        foreach (var (field, value) in new (string, object)[] { ("DevMode", true), ("TMDB_API_KEY", "posted-key"), ("MdblistApiKey", "posted-key"), ("AnalyticsInstallSecret", "posted"), ("AnalyticsEnabled", true), ("CustomTagRuleKey", "posted"), ("CustomTagRuleSources", "posted") })
        {
            var refused = Assert.IsType<BadRequestObjectResult>(controller.PatchConfiguration(new ConfigurationPatchRequest
            {
                // With a page field in the same request: refused as a whole.
                Changes = new() { ["TagsHideOnHover"] = StjSerializer.SerializeToElement(true), [field] = StjSerializer.SerializeToElement(value) },
            }));
            Assert.Contains($"'{field}' is not a Media Tags setting", JsonConvert.SerializeObject(refused.Value), StringComparison.Ordinal);
        }

        Assert.False(f.Plugin.Configuration.TagsHideOnHover);
        Assert.False(f.Plugin.Configuration.DevMode);
        Assert.Equal("server-key", f.Plugin.Configuration.TMDB_API_KEY);
        Assert.False(f.Plugin.Configuration.AnalyticsEnabled);
    }

    [Theory]
    // Tier 2 ports use the same normalisers as their original branches.
    [InlineData("TagScale", "\"\"", "must be one of")]
    [InlineData("TagGap", "\"wide\"", "must be one of")]
    [InlineData("TagEdgeSpacing", "\"unknown\"", "must be one of")]
    [InlineData("LogoTagsMovieMode", "\"network\"", "must be one of")]
    [InlineData("LogoTagsSeriesMode", "\"studio\"", "must be one of")]
    [InlineData("LogoTagsRegion", "\"USA\"", "valid two-letter")]
    [InlineData("LogoTagsMaxLogos", "3", "must be between")]
    [InlineData("AwardsTagsRefreshHours", "169", "must be between")]
    [InlineData("AwardsTagImageSizes", "\"{\\\"oscar\\\":5}\"", "or between 10 and 50")]
    [InlineData("AwardsTagImageSizes", "\"{\\\"oscar\\\":51}\"", "or between 10 and 50")]
    [InlineData("AwardsTagImageSizes", "\"{\\\"bafta\\\":30}\"", "or between 10 and 50")]
    [InlineData("AwardsTagImageSizes", "\"[40]\"", "or between 10 and 50")]
    [InlineData("AwardsTagImageArrangement", "\"pile\"", "must be one of stack, row, single")]
    [InlineData("AwardsTagsOrder", "[\"oscar\",\"oscar\"]", "must name distinct awards")]
    [InlineData("AwardsTagsOrder", "[\"bafta\"]", "must name distinct awards")]
    [InlineData("AwardsTagsImdbList", "\"https://example.com/list\"", "numeric list id or owner/slug")]
    [InlineData("AwardsTagsLetterboxdList", "\"0\"", "numeric list id or owner/slug")]
    [InlineData("CustomTagRules", "[{\"Match\":\"tag\",\"Value\":\"Remaster\",\"Label\":\"*\"}]", "complete distinct rules")]
    [InlineData("CustomTagRules", "[{\"Match\":\"other\",\"Value\":\"Remaster\",\"Label\":\"Remaster\"}]", "complete distinct rules")]
    [InlineData("CustomTagRules", "[{\"Match\":\"tag\",\"Value\":\"Remaster\",\"Label\":\"Remaster\",\"Icon\":\"bad\"}]", "complete distinct rules")]
    // Values outside a known set.
    [InlineData("TagLayout", "\"not-a-layout\"", "must be one of corners, bands, caption, summary, minimal")]
    [InlineData("TagLabelDensity", "\"huge\"", "must be one of full, compact")]
    [InlineData("LanguageTagsCountBadge", "\"sometimes\"", "must be one of off, only, both")]
    [InlineData("SeriesQualityAggregation", "\"worst\"", "must be one of")]
    [InlineData("TagStyleTarget", "\"tv\"", "must be one of web, native, both")]
    [InlineData("QualityTagsPosition", "\"middle-ish\"", "must be one of")]
    [InlineData("TagStylePreset", "\"neon\"", "unknown preset")]
    [InlineData("RatingTagsSources", "[\"imdb\",\"imdb\"]", "must name distinct sources")]
    [InlineData("RatingTagsSources", "[\"rotten\"]", "must name distinct sources")]
    [InlineData("TagGroupOrder", "[\"quality\",\"cast\"]", "must name distinct groups")]
    [InlineData("TagCacheExcludedLibraryIds", "\"movies,shows\"", "must be library ids")]
    [InlineData("TagStyleOverrides", "\"{not json\"", "document is not valid JSON")]
    [InlineData("TagStyleOverrides", "\"{\\\"v\\\":2,\\\"labels\\\":{\\\"genre:sci-fi\\\":{\\\"text\\\":\\\"#ffffff\\\"}}}\"", "unknown label 'genre:sci-fi'")]
    [InlineData("TagLookRules", "[{\"Layout\":\"nowhere\",\"When\":[]}]", "every rule needs")]
    [InlineData("TagLookItemOverrides", "[{\"ItemId\":\"not-an-id\",\"Layout\":\"bands\"}]", "every item look needs")]
    [InlineData("TagLookItemOverrides", "[{\"ItemId\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"Layout\":\"grid\"}]", "every item look needs")]
    [InlineData("TagLookItemOverrides", "[{\"ItemId\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"Layout\":\"bands\"},{\"ItemId\":\"AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA\",\"Layout\":\"caption\"}]", "an id used once")]
    // Numbers outside their range.
    [InlineData("TagsCacheTtlDays", "-2147483648", "must be between 1 and 365")]
    [InlineData("TagsCacheTtlDays", "0", "must be between 1 and 365")]
    [InlineData("StatusTagsJustAddedDays", "366", "must be between 1 and 365")]
    [InlineData("ResolutionTagOrder", "-1", "must be between 1 and 99")]
    [InlineData("RatingTagsMinScore", "11", "must be between 0 and 10")]
    [InlineData("ClearLocalStorageTimestamp", "-5", "must not be negative")]
    [InlineData("TagGroupCaps", "{\"Quality\":-1}", "caps must be between 0 and 10")]
    // Text that is not nullable.
    [InlineData("LanguageTagsPriority", "null", "must not be null")]
    public void OutOfContractValuesAreRefusedWithTheReasonAndNothingIsWritten(string field, string json, string reason)
    {
        using var f = new ApiPluginFixture();
        var (controller, _) = PatchController(f);
        var before = StjSerializer.Serialize(f.Plugin.Configuration);
        var refused = Assert.IsType<BadRequestObjectResult>(controller.PatchConfiguration(new ConfigurationPatchRequest
        {
            Changes = new() { ["TagsHideOnHover"] = StjSerializer.SerializeToElement(true), [field] = StjSerializer.Deserialize<JsonElement>(json) },
        }));
        var error = JsonConvert.SerializeObject(refused.Value);
        Assert.Contains($"Invalid value for '{field}'", error, StringComparison.Ordinal);
        Assert.Contains(reason, error, StringComparison.Ordinal);
        Assert.Equal(before, StjSerializer.Serialize(f.Plugin.Configuration));
    }

    [Fact]
    public void OversizedTextAndBodiesAreRefused()
    {
        using var f = new ApiPluginFixture();
        var (controller, _) = PatchController(f);
        // A correctly typed 1 MiB string, and one just over a field's own limit.
        foreach (var (field, length, limit) in new[] { ("NativePosterTagsWebClientNames", 1024 * 1024, 4096), ("LanguageTagsPriority", 257, 256), ("QualityTagsPreferredAudioLanguage", 33, 32) })
        {
            var refused = Assert.IsType<BadRequestObjectResult>(controller.PatchConfiguration(new ConfigurationPatchRequest
            {
                Changes = new() { [field] = StjSerializer.SerializeToElement(new string('a', length)) },
            }));
            Assert.Contains($"longer than {limit} characters", JsonConvert.SerializeObject(refused.Value), StringComparison.Ordinal);
        }

        Assert.Equal(string.Empty, f.Plugin.Configuration.LanguageTagsPriority);
        Assert.IsType<OkObjectResult>(controller.PatchConfiguration(new ConfigurationPatchRequest
        {
            Changes = new() { ["NativePosterTagsWebClientNames"] = StjSerializer.SerializeToElement(new string('a', 4096)) },
        }));
        // The body itself: reading past the action's limit fails before the action runs (Jellyfin then answers 500).
        // 8 MiB: an imported settings document sends every field it changes, with the values read before, in one patch.
        var bodyLimit = typeof(JeAdminController).GetMethod(nameof(JeAdminController.PatchConfiguration))!
            .GetCustomAttributes(typeof(RequestSizeLimitAttribute), false).Cast<RequestSizeLimitAttribute>().Single();
        Assert.Equal(8 * 1024 * 1024, ((Microsoft.AspNetCore.Http.Metadata.IRequestSizeLimitMetadata)bodyLimit).MaxRequestBodySize);
    }

    /// <summary>Every field whose value is one of a known set (none of them has an empty "inherit" value).</summary>
    public static TheoryData<string, string> EnumFieldsWithValuesOutsideTheirSet()
    {
        var data = new TheoryData<string, string>();
        foreach (var field in new[]
        {
            "TagLayout", "TagLabelDensity", "LanguageTagsStyle", "LanguageTagsCountBadge", "SeriesQualityAggregation", "TagStyleTarget", "TagStylePreset",
            "QualityTagsPosition", "GenreTagsPosition", "LanguageTagsPosition", "RatingTagsPosition", "AgeRatingTagsPosition", "StatusTagsPosition",
        })
        {
            foreach (var value in new[] { "", "   ", "unknown-value" }) data.Add(field, value);
        }

        return data;
    }

    [Theory]
    [MemberData(nameof(EnumFieldsWithValuesOutsideTheirSet))]
    public void EmptyBlankAndUnknownEnumValuesAreRefusedAndNothingIsWritten(string field, string value)
    {
        using var f = new ApiPluginFixture();
        var (controller, _) = PatchController(f);
        Assert.False(MediaTagsPageFields.TryNormalize(field, value, out var stored, out _), $"'{value}' accepted for {field} as '{stored}'");
        var before = StjSerializer.Serialize(f.Plugin.Configuration);
        var refused = Assert.IsType<BadRequestObjectResult>(controller.PatchConfiguration(new ConfigurationPatchRequest
        {
            Changes = new() { ["TagsHideOnHover"] = StjSerializer.SerializeToElement(true), [field] = StjSerializer.SerializeToElement(value) },
        }));
        var reason = JsonConvert.SerializeObject(refused.Value);
        Assert.Contains($"Invalid value for '{field}': ", reason, StringComparison.Ordinal);
        if (string.IsNullOrWhiteSpace(value)) Assert.Contains("must be one of", reason, StringComparison.Ordinal);
        Assert.Equal(before, StjSerializer.Serialize(f.Plugin.Configuration));
    }

    [Theory]
    [InlineData("QualityTagsPosition", " Top-Right ", "top-right")]
    [InlineData("TagStyleTarget", " BOTH ", "both")]
    [InlineData("TagStylePreset", " Glass ", "glass")]
    [InlineData("TagLayout", "Bands", "bands")]
    public void KnownEnumValuesAreStoredInTheirCanonicalSpelling(string field, string value, string stored)
    {
        Assert.True(MediaTagsPageFields.TryNormalize(field, value, out var normalized, out var error), error);
        Assert.Equal(stored, normalized);
    }

    [Fact]
    public void DocumentsAreStoredNormalisedAndNullStillInherits()
    {
        using var f = new ApiPluginFixture();
        var (controller, _) = PatchController(f);
        // An unknown group and a slot the layout has not: dropped, as when the server reads the defaults.
        var ok = Assert.IsType<OkObjectResult>(controller.PatchConfiguration(new ConfigurationPatchRequest
        {
            Changes = new()
            {
                ["TagLayouts"] = StjSerializer.Deserialize<JsonElement>("{\"Bands\":{\"Groups\":[{\"Group\":\"Quality\",\"Slot\":\"top\"},{\"Group\":\"genre\",\"Slot\":\"tl\"}]}}"),
                ["TagShapeOverrides"] = StjSerializer.Deserialize<JsonElement>("null"),
                ["TagGroupCaps"] = StjSerializer.Deserialize<JsonElement>("{\"Quality\":2}"),
            },
        }));
        using var values = System.Text.Json.JsonDocument.Parse(StjSerializer.Serialize(ok.Value));
        var layouts = values.RootElement.GetProperty("values").GetProperty("TagLayouts");
        Assert.Equal("[{\"Group\":\"quality\",\"Slot\":\"top\"}]", layouts.GetProperty("Bands").GetProperty("Groups").GetRawText());
        Assert.Equal(System.Text.Json.JsonValueKind.Null, values.RootElement.GetProperty("values").GetProperty("TagShapeOverrides").ValueKind);
        Assert.Null(f.Plugin.Configuration.TagShapeOverrides);
        Assert.Equal(2, f.Plugin.Configuration.TagGroupCaps!.Quality);
    }

    /// <summary>A full save as the main configuration page posts it: the whole configuration it read, with its edits.</summary>
    private static Jellyfin.Plugin.JellyfinEnhanced.Configuration.PluginConfiguration MainPageSave(ApiPluginFixture f, Action<Jellyfin.Plugin.JellyfinEnhanced.Configuration.PluginConfiguration> edit)
    {
        var read = StjSerializer.Deserialize<Jellyfin.Plugin.JellyfinEnhanced.Configuration.PluginConfiguration>(StjSerializer.Serialize(f.Plugin.Configuration))!;
        edit(read);
        return read;
    }

    /// <summary>Waits until <paramref name="thread"/> is blocked (on the configuration write lock).</summary>
    private static void WaitUntilBlocked(Thread thread)
        => Assert.True(SpinWait.SpinUntil(() => thread.ThreadState.HasFlag(ThreadState.WaitSleepJoin), Until.Hang), "the patch is waiting for the lock");

    [Fact]
    public void AMainPageSaveCommittedWhileThePatchWaitsIsNotPutBackByThePatch()
    {
        using var f = new ApiPluginFixture();
        var (controller, _) = PatchController(f);
        IActionResult? result = null;
        var patch = new Thread(() => result = controller.PatchConfiguration(Patch(new { TagsHideOnHover = true }, new { TagsHideOnHover = false })));
        // Another save holds the configuration write lock: the patch arrives and waits for it.
        lock (Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced.AnalyticsCredentialLock)
        {
            patch.Start();
            WaitUntilBlocked(patch);
            // The main configuration page's full save commits meanwhile (Monitor is reentrant on this thread).
            f.Plugin.UpdateConfiguration(MainPageSave(f, c => c.DisableTagsOnSearchPage = true));
            Assert.True(f.Plugin.Configuration.DisableTagsOnSearchPage);
        }

        Assert.True(patch.Join(Until.Hang));
        Assert.Equal("{\"values\":{\"TagsHideOnHover\":true}}", StjSerializer.Serialize(Assert.IsType<OkObjectResult>(result).Value));
        Assert.True(f.Plugin.Configuration.TagsHideOnHover);
        Assert.True(f.Plugin.Configuration.DisableTagsOnSearchPage, "the patch keeps the field the main page saved while it waited");
    }

    [Fact]
    public void APatchArrivingDuringAMainPageSaveWaitsAndBuildsOnIt()
    {
        using var f = new ApiPluginFixture();
        var (controller, _) = PatchController(f);
        IActionResult? result = null;
        var patch = new Thread(() => result = controller.PatchConfiguration(Patch(new { TagsHideOnHover = true }, new { TagsHideOnHover = false })));
        // The reverse order: the main page's save is in its critical section first.
        f.Plugin.UpdateConfiguration(
            current =>
            {
                patch.Start();
                WaitUntilBlocked(patch);
                Assert.False(f.Plugin.Configuration.TagsHideOnHover, "the patch does not write inside another save");
                return MainPageSave(f, c => c.DisableTagsOnSearchPage = true);
            });
        Assert.True(patch.Join(Until.Hang));
        Assert.IsType<OkObjectResult>(result);
        Assert.True(f.Plugin.Configuration.TagsHideOnHover);
        Assert.True(f.Plugin.Configuration.DisableTagsOnSearchPage, "the patch is applied on top of the save that went first");
    }

    [Fact]
    public async Task ServerWritesDuringAPatchAreKeptByThePatch()
    {
        using var f = new ApiPluginFixture();
        var users = new Mock<IUserManager>();
        users.Setup(x => x.GetUsers()).Returns(Array.Empty<Jellyfin.Database.Implementations.Entities.User>());
        var sessions = new Mock<MediaBrowser.Controller.Session.ISessionManager>();
        sessions.SetupGet(x => x.Sessions).Returns(Array.Empty<MediaBrowser.Controller.Session.SessionInfo>());
        var maintenance = new MaintenanceModeService(users.Object, sessions.Object, f.Core.Paths.Object, f.Core.Logger);
        // A manual maintenance window the administrator turned on with the page's toggle.
        f.Plugin.Configuration.MaintenanceModeEnabled = true;
        f.Plugin.Configuration.ClearTranslationCacheTimestamp = 1;
        await maintenance.EnableAsync("", 0, "none", null);

        // The patch's critical section, as PluginConfigurationPatch.Apply builds it: a shallow copy of the
        // stored configuration with the patched field, swapped in when the builder returns. Meanwhile the
        // maintenance window ends (clearing the toggle) and the translation refresh task sets its signal.
        var ending = new Thread(() => maintenance.DisableAsync().GetAwaiter().GetResult());
        var refreshing = new Thread(() => new Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks.ClearTranslationCacheTask(f.Core.Logger).ExecuteAsync(new Progress<double>(), default).GetAwaiter().GetResult());
        Assert.True(f.Plugin.UpdateConfiguration(current =>
        {
            var next = (Jellyfin.Plugin.JellyfinEnhanced.Configuration.PluginConfiguration)typeof(object)
                .GetMethod("MemberwiseClone", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.Invoke(current, null)!;
            next.TagsHideOnHover = true;
            foreach (var writer in new[] { ending, refreshing })
            {
                writer.Start();
                // Each writer either waits for the configuration write lock or (without it) finishes its write now.
                Assert.True(SpinWait.SpinUntil(() => (writer.ThreadState & (ThreadState.WaitSleepJoin | ThreadState.Stopped)) != 0, Until.Hang));
            }

            return next;
        }));

        Assert.True(ending.Join(Until.Hang));
        Assert.True(refreshing.Join(Until.Hang));
        Assert.True(f.Plugin.Configuration.TagsHideOnHover);
        // Both writes are kept: the toggle the ended window cleared, and the translation refresh signal.
        Assert.Equal(
            new { MaintenanceModeEnabled = false, SignalKept = true },
            new { f.Plugin.Configuration.MaintenanceModeEnabled, SignalKept = f.Plugin.Configuration.ClearTranslationCacheTimestamp > 1 });
        Assert.False(maintenance.GetStatus().IsActive);
    }

    [Fact]
    public void SectionModulesNameTheTabAndGroupOfEachSetting()
    {
        // A synthetic module with a setting that is new in this build.
        const string module = """
            const SHARED_FIELDS = [
                { id: 'awardsTagsOscar', key: 'AwardsTagsOscar', type: 'switch', place: 'section', label: 'z' },
            ];
            A.registerSection({
                id: 'badges-awards',
                tab: 'badges',
                fields: SHARED_FIELDS,
            });
            A.registerSection({
                id: 'group-awards',
                tab: 'groups',
                order: 80,
                group: {
                    id: 'awards',
                    summary(ctx) { return ''; },
                },
                fields: [
                    { id: 'awardsTagsEnabled', key: 'AwardsTagsEnabled', type: 'enable', label: 'x' },
                ],
            });
            A.registerSection({
                id: 'layout-extra',
                tab: 'layout',
                fields: [
                    { id: 'tagScale', key: 'TagScale', type: 'select', label: 'y' },
                ],
            });
            """;
        var parsed = WhatsNewService.ParseSectionModule(module).ToList();
        Assert.Equal(new MediaTagsLocation("groups", "awards"), Assert.Single(parsed, p => p.Key == "awardsTagsEnabled").Value);
        Assert.Equal(new MediaTagsLocation("layout", null), Assert.Single(parsed, p => p.Key == "tagScale").Value);
        Assert.Equal(new MediaTagsLocation("badges", null), Assert.Single(parsed, p => p.Key == "awardsTagsOscar").Value);
        Assert.Equal(3, parsed.Count);
    }

    [Fact]
    public void WhatsNewRoutesNewMediaTagsSettingsToTheirTabWithoutReannouncingTheBaseline()
    {
        using var f = new ApiPluginFixture();
        var service = new WhatsNewService(f.Core.Paths.Object, f.Core.Logger);
        var controller = (JeAdminController)ApiAssetTests.Controller(typeof(JeAdminController), f.Core, service);
        controller.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.NewGuid(), true) } };
        // An acknowledged baseline announces nothing again.
        service.Dismiss();
        service.CheckForNewSettings();
        Assert.Null(service.GetState());
        // Three Media Tags settings new since that baseline, and one main-page setting.
        var path = Path.Combine(f.Core.ConfigRoot, "config-schema-snapshot.json");
        var baseline = JsonConvert.DeserializeObject<ConfigSchemaSnapshot>(File.ReadAllText(path))!;
        var fresh = new[] { "tagLayout", "statusTagsJustAddedDays", "ratingTagsOnNextUp", "devMode" };
        baseline.SettingIds.RemoveAll(fresh.Contains);
        File.WriteAllText(path, JsonConvert.SerializeObject(baseline));
        service.CheckForNewSettings();
        Assert.Equal(fresh.OrderBy(x => x), service.GetState()!.NewSettings.Keys.OrderBy(x => x));
        var body = System.Text.Json.JsonSerializer.Serialize(Assert.IsType<OkObjectResult>(controller.GetWhatsNew()).Value);
        using var json = System.Text.Json.JsonDocument.Parse(body);
        var mediaTags = json.RootElement.GetProperty("mediaTags");
        Assert.Equal("{\"page\":\"JellyfinEnhancedMediaTags\",\"tab\":\"layout\",\"group\":null}", mediaTags.GetProperty("tagLayout").GetRawText());
        Assert.Equal("badges", mediaTags.GetProperty("statusTagsJustAddedDays").GetProperty("tab").GetString());
        Assert.Equal("rating", mediaTags.GetProperty("ratingTagsOnNextUp").GetProperty("group").GetString());
        Assert.False(mediaTags.TryGetProperty("devMode", out _), "main-page settings keep their badges there");
        // The releases that added them, each with its date (devMode is older than the record, which starts after 12.2.0.0).
        Assert.Equal("{\"12.15.0.0\":\"2026-11-07\",\"12.10.0.0\":\"2026-10-03\"}", json.RootElement.GetProperty("releaseDates").GetRawText());
    }

    [Fact]
    public void UpgradingFromTheSeedBaselineLeavesNoPendingSettingWithoutAPlaceToShowIt()
    {
        using var f = new ApiPluginFixture();
        // An existing install (other plugin data on disk) with no snapshot yet falls back to the release seed.
        File.WriteAllText(Path.Combine(f.Core.ConfigRoot, "reviews.json"), "{}");
        var service = new WhatsNewService(f.Core.Paths.Object, f.Core.Logger);
        service.CheckForNewSettings();
        var pending = service.GetState()!.NewSettings.Keys.ToList();
        var locations = service.GetMediaTagsLocations();
        Assert.Contains("tagLayout", pending);
        Assert.Equal(new MediaTagsLocation("badges", null), locations["statusTagsJustAdded"]);
        Assert.Equal(new MediaTagsLocation("groups", "quality"), locations["showResolutionTag"]);
        foreach (var id in new[] { "awardsTagsPosition", "logoTagsPosition", "customTagsPosition" })
            Assert.Equal(new MediaTagsLocation("layout", null), locations[id]);
        using var stream = typeof(Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced).Assembly.GetManifestResourceStream("Jellyfin.Plugin.JellyfinEnhanced.Configuration.configPage.html")!;
        var html = new StreamReader(stream).ReadToEnd();
        // Most main-page controls are rendered by jeAdmin.js from the embedded Configuration/admin/*.js schema.
        var assembly = typeof(Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced).Assembly;
        var schema = string.Concat(assembly.GetManifestResourceNames()
            .Where(n => n.StartsWith("Jellyfin.Plugin.JellyfinEnhanced.Configuration.admin.", StringComparison.Ordinal) && n.EndsWith(".js", StringComparison.Ordinal))
            .Select(n => new StreamReader(assembly.GetManifestResourceStream(n)!).ReadToEnd()));
        var onMainPage = System.Text.RegularExpressions.Regex.Matches(html, "id=\"([^\"]*)\"")
            .Concat(System.Text.RegularExpressions.Regex.Matches(schema, @"(?:\bid:\s*|\b(?:tog|sel|T)\()'([^']*)'"))
            .Select(match => match.Groups[1].Value).ToHashSet(StringComparer.Ordinal);
        Assert.All(pending, id => Assert.True(onMainPage.Contains(id) || locations.ContainsKey(id), $"{id} has a control on the main page or a Media Tags location"));
    }

    [Fact]
    public void ApplyUserSettingsCopiesMainPageSettingsAndRefusesMediaTagsFields()
    {
        // The config page's "Apply the above" posts the changed per-user settings. Media Tags settings belong to the
        // Media Tags tab (applied, normalized, by reset-all-users-settings), so this endpoint refuses them.
        using var f = new ApiPluginFixture();
        var maintenance = new MaintenanceModeService(Mock.Of<IUserManager>(), Mock.Of<ISessionManager>(), f.Core.Paths.Object, f.Core.Logger);
        var controller = ApiAssetTests.Controller(f.Core, maintenance, f.Core.Manager);
        var userId = Guid.NewGuid();
        var id = userId.ToString("N");
        controller.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(userId) } };
        Assert.IsType<OkObjectResult>(ApiAssetTests.Sibling<JeSettingsController>(controller, f.Core, f.Core.Manager).GetUserSettingsSettings(id));
        var own = f.Core.Manager.GetUserConfiguration<JellyfinEnhancedUserSettings>(id, "settings.json");
        own.ShowFileSizes = false;
        own.QualityTagsEnabled = false;
        own.QualityTagsPosition = "top-left";
        f.Core.Manager.SaveUserConfiguration(id, "settings.json", own);
        f.Plugin.Configuration.ShowFileSizes = true;
        f.Plugin.Configuration.QualityTagsEnabled = true;
        f.Plugin.Configuration.QualityTagsPosition = "bottom-right";

        controller.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.NewGuid(), admin: true) } };
        var result = Assert.IsType<OkObjectResult>(ApiAssetTests.Sibling<JeSettingsController>(controller, f.Core, f.Core.Manager).ApplyUserSettings(new JeSettingsController.ApplyUserSettingsRequest
        {
            Properties = new List<string> { "ShowFileSizes", "QualityTagsEnabled", "QualityTagsPosition" },
        }));
        using var json = System.Text.Json.JsonDocument.Parse(StjSerializer.Serialize(result.Value));
        Assert.Equal(1, json.RootElement.GetProperty("applied").GetInt32());
        Assert.Equal(new[] { "QualityTagsEnabled", "QualityTagsPosition" }, json.RootElement.GetProperty("unsupported").EnumerateArray().Select(e => e.GetString()).ToArray());
        var after = f.Core.Manager.GetUserConfiguration<JellyfinEnhancedUserSettings>(id, "settings.json");
        Assert.True(after.ShowFileSizes);
        Assert.False(after.QualityTagsEnabled);
        Assert.Equal("top-left", after.QualityTagsPosition);
    }

    [Fact]
    public void ARuleThatGetsAnotherLayoutKeepsItsPositionsForTheWayBack()
    {
        // The form says "Saving keeps them": it sends the rule's own positions along with the new layout.
        List<TagLookRule> Save(string layout, params (string Group, string Slot)[] slots)
        {
            var rule = new TagLookRule { Id = "kids", When = [new() { Field = "type", Value = "Movie" }], Layout = layout, Density = "full", Slots = slots.Select(s => new TagLayoutGroupSlot { Group = s.Group, Slot = s.Slot }).ToList() };
            Assert.True(MediaTagsPageFields.TryNormalize("TagLookRules", new List<TagLookRule> { rule }, out var stored, out var error), error);
            return (List<TagLookRule>)stored!;
        }

        static (string Group, string Slot)[] Slots(List<TagLookRule>? rules) => rules!.Single().Slots?.Select(s => (s.Group, s.Slot)).ToArray() ?? [];

        var summary = Save("summary", ("quality", "caption"), ("rating", "poster"), ("genre", "off"));
        Assert.Equal([("genre", "off"), ("quality", "caption"), ("rating", "poster")], Slots(summary).Order());
        // Cards and posters read only what the rule's layout has; the way back has everything.
        Assert.Equal([("genre", "off")], Slots(TagLookValidation.NormalizeRules(summary)));
        Assert.Equal([("genre", "off"), ("quality", "caption"), ("rating", "poster")], Slots(TagLookValidation.NormalizeRules(Save("caption", Slots(summary)))).Order());
        // A position in the new layout takes the old one's place, and what no layout has is not kept.
        Assert.Equal([("quality", "pill")], Slots(Save("summary", ("quality", "caption"), ("quality", "pill"), ("genre", "dots"), ("rating", "nowhere"), ("mood", "caption"))));
        Assert.Null(Save("summary", ("rating", "nowhere")).Single().Slots);
    }
}
