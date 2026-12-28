using System.Reflection;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Admin;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Admin.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Settings;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace JE.Tests.Features.Admin;

/// <summary>POST admin/settings: what the configuration page may save, and what the answers never say.</summary>
[Collection("Plugin singleton")]
public class ApiSettingsPatchTests
{
    private const string Secret = "secret-value-1234567890";

    private static JeAdminController Controller(ApiPluginFixture f, bool admin = true)
    {
        var controller = (JeAdminController)ApiAssetTests.Controller(typeof(JeAdminController), f.Core);
        controller.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = SpoilerGuard.PrivacyPolicyTests.Principal(Guid.NewGuid(), admin) } };
        return controller;
    }

    private static ConfigurationPatchRequest Patch(object changes, object? expected = null) => new()
    {
        Changes = Fields(changes),
        Expected = expected == null ? null : Fields(expected),
    };

    private static Dictionary<string, JsonElement>? Fields(object value) => JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(JsonSerializer.Serialize(value));

    private static string Body(IActionResult result) => JsonSerializer.Serialize(((ObjectResult)result).Value);

    [Fact]
    public void TheServersOwnFieldsAreExactlyTheOnesThePageMayNotSave()
    {
        var all = typeof(PluginConfiguration).GetProperties(BindingFlags.Public | BindingFlags.Instance)
            .Where(p => p.DeclaringType == typeof(PluginConfiguration) && p.GetSetMethod() != null).Select(p => p.Name).ToList();

        Assert.Equal(
            new[]
            {
                "AnalyticsForbiddenSinceLastSuccess", "AnalyticsInstallId", "AnalyticsInstallSecret", "AnalyticsLastPayloadJson", "AnalyticsLastReportedAt",
                "AnalyticsLastReportedJellyfinTarget", "AnalyticsLastReportedJellyfinVersion", "AnalyticsLastReportedPluginVersion", "CustomTagRuleKey",
            },
            all.Where(n => !ConfigurationPageFields.Allowed.Contains(n)).Order(StringComparer.Ordinal));
        Assert.All(ConfigurationPageFields.Allowed, n => Assert.Contains(n, all));
    }

    [Fact]
    public void EveryDefaultValueIsAcceptedAsItIsReadFromTheServer()
    {
        var defaults = new PluginConfiguration();
        foreach (var property in ConfigurationPageFields.Allowed.Select(n => typeof(PluginConfiguration).GetProperty(n)!))
        {
            var json = PluginConfigurationPatch.ToJson(property.GetValue(defaults), property.PropertyType);
            using var value = JsonDocument.Parse(json?.ToJsonString() ?? "null");
            Assert.True(ConfigurationPageFields.TryRead(property, value.RootElement, out _, out var error), $"{property.Name}: {error}");
        }
    }

    [Theory]
    [InlineData("SonarrInstances", "[{\"Name\":\"a\",\"ApiKey\":\"secret-value-1234567890\"}]")]
    [InlineData("TMDB_API_KEY", Secret)]
    [InlineData("JellyseerrApiKey", Secret)]
    [InlineData("ReclaimerrToken", Secret)]
    public void ACredentialIsCheckedForAConflictAndNeverSentBack(string field, string stored)
    {
        using var f = new ApiPluginFixture();
        var controller = Controller(f);
        var property = typeof(PluginConfiguration).GetProperty(field)!;

        var saved = controller.PatchSettings(Patch(new Dictionary<string, object> { [field] = stored }, new Dictionary<string, object> { [field] = property.GetValue(f.Plugin.Configuration)! }));
        Assert.IsType<OkObjectResult>(saved);
        Assert.Contains(field, Body(saved));
        Assert.DoesNotContain(Secret, Body(saved));
        Assert.Equal(stored, property.GetValue(f.Plugin.Configuration));

        // Another administrator changed it since this page read it: named, not shown, and nothing is written.
        var refused = controller.PatchSettings(Patch(new Dictionary<string, object> { [field] = "typed" }, new Dictionary<string, object> { [field] = "before" }));
        Assert.IsType<ConflictObjectResult>(refused);
        Assert.Contains(field, Body(refused));
        Assert.DoesNotContain(Secret, Body(refused));
        Assert.Equal(stored, property.GetValue(f.Plugin.Configuration));
        Assert.All(Directory.EnumerateFiles(f.Core.Root, "*.log", SearchOption.AllDirectories), log => Assert.DoesNotContain(Secret, File.ReadAllText(log)));
    }

    [Fact]
    public void AValueOutsideThePagesLimitsOrTheFieldsTypeIsRefusedAndNothingIsWritten()
    {
        using var f = new ApiPluginFixture();
        var controller = Controller(f);
        var before = f.Plugin.Configuration.ToastDuration;
        foreach (var (field, value) in new (string, object?)[]
        {
            ("DownloadsPollIntervalSeconds", 5), ("MaintenanceModeDurationMinutes", -1), ("AnalyticsReportIntervalDays", 31), ("AutoSeasonRequestThresholdValue", 0),
            ("SeerrScanDebounceSeconds", 3601), ("SpoilerBlurIntensity", 4), ("MdblistFetchReserve", 0), ("WatchlistMemoryRetentionDays", 3651), ("LeavingSoonRefreshHours", 169),
            ("ArrBridgeStableSeconds", 61), ("ArrBridgeMetadataWaitMinutes", 0),
            ("JellyseerrResponseCacheTtlMinutes", 0), ("DownloadsPollIntervalSeconds", "60 seconds"), ("CustomPluginLinks", null), ("Shortcuts", new object?[] { null }), ("DevMode", null),
        })
        {
            var refused = controller.PatchSettings(Patch(new Dictionary<string, object?> { ["ToastDuration"] = before + 1, [field] = value }));
            Assert.True(refused is BadRequestObjectResult, $"{field} = {value ?? "null"}");
            Assert.Contains(field, Body(refused));
        }

        Assert.Equal(before, f.Plugin.Configuration.ToastDuration);
        // The one setting that has a third state.
        Assert.IsType<OkObjectResult>(controller.PatchSettings(Patch(new { SpoilerStripSeriesOverview = (bool?)null })));
    }

    // The settings page asks so as it opens, and changes nothing.
    [Fact]
    public void AnEmptySaveSaysWhyTheSettingsAreUnknown()
    {
        using var f = new ApiPluginFixture();
        var controller = Controller(f);
        Assert.Contains("No changes.", Body(Assert.IsType<BadRequestObjectResult>(controller.PatchSettings(Patch(new { })))));
        f.SettingsCannotBeRead();
        Assert.Contains("nobody can tell what is set", Body(Assert.IsType<BadRequestObjectResult>(controller.PatchSettings(Patch(new { })))));
    }

    [Fact]
    public void ARemovalToolSettingTheSaveWouldPutBackIsRefusedWithoutItsValue()
    {
        using var f = new ApiPluginFixture();
        var controller = Controller(f);
        foreach (var changes in new object[]
        {
            new { LeavingSoonMaintainerrUrl = "ftp://" + Secret }, new { ReclaimerrToken = Secret + " with a space" },
            new { ReclaimerrUserHeader = "Remote User" }, new { ReclaimerrEnabled = true, LeavingSoonMaintainerrEnabled = true },
        })
        {
            var refused = controller.PatchSettings(Patch(changes));
            Assert.IsType<BadRequestObjectResult>(refused);
            Assert.DoesNotContain(Secret, Body(refused));
        }

        Assert.False(f.Plugin.Configuration.ReclaimerrEnabled);
        Assert.IsType<OkObjectResult>(controller.PatchSettings(Patch(new { ReclaimerrEnabled = true, LeavingSoonMaintainerrEnabled = false, ReclaimerrUrl = " http://reclaimerr:8000 " })));
        Assert.Equal("http://reclaimerr:8000", f.Plugin.Configuration.ReclaimerrUrl);
    }
}
