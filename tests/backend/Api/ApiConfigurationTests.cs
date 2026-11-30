using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using Microsoft.AspNetCore.Mvc;
using Moq;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Admin.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Settings;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance;

namespace JE.Tests;

[Collection("Plugin singleton")]
public class ApiConfigurationTests
{
    [Theory]
    [InlineData("mixed", "mixed")]
    [InlineData("latest", "latest")]
    [InlineData("unknown", "representative")]
    public void NewUserSettingsSeedNormalizedAggregationOnceAndPreserveLaterChoices(string configured, string expected)
    {
        using var fixture = new ApiPluginFixture();
        fixture.Plugin.Configuration.SeriesQualityAggregation = configured;
        var userId = Guid.NewGuid().ToString("N");
        var controller = (JeSettingsController)ApiAssetTests.Controller(typeof(JeSettingsController), fixture.Core, fixture.Core.Manager, Mock.Of<IUserManager>());
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", userId)], "test"));
        var first = Assert.IsType<OkObjectResult>(controller.GetUserSettingsSettings(userId));
        using var seeded = JsonDocument.Parse(JsonSerializer.Serialize(first.Value));
        Assert.Equal(expected, seeded.RootElement.GetProperty("SeriesQualityAggregation").GetString());
        var saved = fixture.Core.Manager.GetUserConfiguration<JellyfinEnhancedUserSettings>(userId, "settings.json");
        Assert.Equal(expected, saved.SeriesQualityAggregation);
        saved.SeriesQualityAggregation = "shared";
        fixture.Core.Manager.SaveUserConfiguration(userId, "settings.json", saved);
        fixture.Plugin.Configuration.SeriesQualityAggregation = "best";
        var second = Assert.IsType<OkObjectResult>(controller.GetUserSettingsSettings(userId));
        using var retained = JsonDocument.Parse(JsonSerializer.Serialize(second.Value));
        Assert.Equal("shared", retained.RootElement.GetProperty("SeriesQualityAggregation").GetString());
    }

    /// <summary>
    /// Fills every secret-like string setting (*ApiKey, *API_KEY, *Secret, *Token, *Password) and each
    /// Sonarr/Radarr instance key with a "SECRET_" sentinel. Neither config payload may contain any of
    /// them: the private (admin) payload is documented as topology only, with no API keys.
    /// </summary>
    private static IReadOnlyList<string> SeedSecrets(Jellyfin.Plugin.JellyfinEnhanced.Configuration.PluginConfiguration config)
    {
        var seeded = new List<string>();
        foreach (var property in config.GetType().GetProperties(System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Instance))
        {
            if (property.PropertyType != typeof(string) || !property.CanWrite
                || !System.Text.RegularExpressions.Regex.IsMatch(property.Name, "(ApiKey|API_KEY|Secret|Token|Password)$")) continue;
            property.SetValue(config, "SECRET_" + property.Name + "_SENTINEL");
            seeded.Add(property.Name);
        }
        config.SonarrInstances = "[{\"Name\":\"Main\",\"Url\":\"http://private-sonarr-instance.invalid\",\"ApiKey\":\"SECRET_SONARR_INSTANCE_SENTINEL\",\"Enabled\":true}]";
        config.RadarrInstances = "[{\"Name\":\"Main\",\"Url\":\"http://private-radarr-instance.invalid\",\"ApiKey\":\"SECRET_RADARR_INSTANCE_SENTINEL\",\"Enabled\":true}]";
        // The known keys must be among them, or the name filter has silently stopped matching.
        Assert.Superset(new HashSet<string> { "TMDB_API_KEY", "MdblistApiKey", "JellyseerrApiKey", "ShokoApiKey", "SonarrApiKey", "RadarrApiKey", "AnalyticsInstallSecret" }, seeded.ToHashSet());
        return seeded;
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public void PublicConfigRedactsTopologyPreLoginAndNeverIncludesApiKeys(bool authenticated, bool admin)
    {
        using var fixture = new ApiPluginFixture();
        var config = fixture.Plugin.Configuration;
        SeedSecrets(config);
        config.JellyseerrUrls = "http://private-seerr.invalid:5055";
        config.JellyseerrUrlMappings = "private-mapping-sentinel";
        config.SonarrUrl = "http://private-sonarr.invalid:8989";
        var maintenance = new MaintenanceModeService(Mock.Of<IUserManager>(), Mock.Of<ISessionManager>(), fixture.Core.Paths.Object, fixture.Core.Logger);
        var controller = ApiAssetTests.Controller(fixture.Core, maintenance);
        controller.HttpContext.User = new ClaimsPrincipal(authenticated
            ? new ClaimsIdentity([new Claim(ClaimTypes.Role, admin ? "Administrator" : "User")], "test")
            : new ClaimsIdentity());
        var result = Assert.IsType<JsonResult>(controller.GetPublicConfig());
        var json = JsonSerializer.Serialize(result.Value);
        Assert.DoesNotContain("SECRET_", json);
        Assert.DoesNotContain("private-sonarr", json);
        using var document = JsonDocument.Parse(json);
        Assert.True(document.RootElement.GetProperty("TmdbEnabled").GetBoolean());
        Assert.True(document.RootElement.GetProperty("MdblistEnabled").GetBoolean());
        Assert.Equal(authenticated, json.Contains("private-seerr", StringComparison.Ordinal));
        Assert.Equal(authenticated, json.Contains("private-mapping-sentinel", StringComparison.Ordinal));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void PrivateConfigContainsTopologyOnlyForAdminAndNeverApiKeys(bool admin)
    {
        using var fixture = new ApiPluginFixture();
        fixture.Plugin.Configuration.SonarrUrl = "http://private-sonarr.invalid:8989";
        SeedSecrets(fixture.Plugin.Configuration);
        var controller = ApiAssetTests.Controller(fixture.Core, Mock.Of<IUserManager>());
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Role, admin ? "Administrator" : "User")], "test"));
        var json = JsonSerializer.Serialize(Assert.IsType<JsonResult>(controller.GetPrivateConfig()).Value);
        Assert.DoesNotContain("SECRET_", json);
        if (admin)
        {
            Assert.Contains("private-sonarr", json);
            Assert.Contains("private-sonarr-instance", json);
            Assert.Contains("private-radarr-instance", json);
        }
        else Assert.Equal("{}", json);
    }

    [Fact]
    public void DevelopmentModeDisablesCachingForIndividualScriptsAndBundle()
    {
        using var fixture = new ApiPluginFixture();
        fixture.Plugin.Configuration.DevMode = true;
        var controller = ApiAssetTests.Controller(fixture.Core);
        using var stream = Assert.IsType<FileStreamResult>(controller.GetMainScript()).FileStream;
        Assert.Equal("no-store", controller.Response.Headers.CacheControl);
        // A fresh controller, so the header checked is the bundle's own and not GetMainScript's.
        var bundleController = ApiAssetTests.Controller(fixture.Core);
        var first = Assert.IsType<FileContentResult>(bundleController.GetScriptBundle());
        Assert.Equal("no-store", bundleController.Response.Headers.CacheControl);
        // Development mode rebuilds the bundle on every request instead of serving the cached build.
        var second = Assert.IsType<FileContentResult>(ApiAssetTests.Controller(fixture.Core).GetScriptBundle());
        Assert.NotSame(first.FileContents, second.FileContents);
        Assert.Equal(first.FileContents, second.FileContents);
        Assert.Contains("dev=\"true\"", fixture.Plugin.BuildScriptTag());
    }
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void PublicConfigExposesTheTrickplaySwitchThatGatesThePerUserRow(bool enabled)
    {
        using var fixture = new ApiPluginFixture();
        Assert.True(fixture.Plugin.Configuration.SpoilerBlurTrickplay);
        fixture.Plugin.Configuration.SpoilerBlurTrickplay = enabled;
        var maintenance = new MaintenanceModeService(Mock.Of<IUserManager>(), Mock.Of<ISessionManager>(), fixture.Core.Paths.Object, fixture.Core.Logger);
        var controller = ApiAssetTests.Controller(fixture.Core, maintenance);
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Role, "User")], "test"));
        using var document = JsonDocument.Parse(JsonSerializer.Serialize(Assert.IsType<JsonResult>(controller.GetPublicConfig()).Value));
        Assert.Equal(enabled, document.RootElement.GetProperty("SpoilerBlurTrickplay").GetBoolean());
    }

    /// <summary>The web client's Status resolver reads the administrator's collections switch from the public configuration.</summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void PublicConfigCarriesTheSwitchForStatusBadgesOnCollections(bool enabled)
    {
        using var fixture = new ApiPluginFixture();
        Assert.True(fixture.Plugin.Configuration.StatusTagsOnCollections); // on unless an administrator turns it off
        fixture.Plugin.Configuration.StatusTagsOnCollections = enabled;
        var maintenance = new MaintenanceModeService(Mock.Of<IUserManager>(), Mock.Of<ISessionManager>(), fixture.Core.Paths.Object, fixture.Core.Logger);
        var controller = ApiAssetTests.Controller(fixture.Core, maintenance);
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Role, "User")], "test"));
        using var document = JsonDocument.Parse(JsonSerializer.Serialize(Assert.IsType<JsonResult>(controller.GetPublicConfig()).Value));
        Assert.Equal(enabled, document.RootElement.GetProperty("StatusTagsOnCollections").GetBoolean());
    }

    [Theory]
    [InlineData(null)]
    [InlineData(false)]
    [InlineData(true)]
    public void SpoilerGuardUserPrefsSaveAndReloadTheTrickplayOverride(bool? hideTrickplay)
    {
        using var fixture = new ApiPluginFixture();
        var user = Guid.NewGuid();
        var controller = ApiAssetTests.Controller(fixture.Core, fixture.Core.Manager);
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", user.ToString())], "test"));
        var body = new SpoilerBlurUserPrefs { HideTrickplay = hideTrickplay, HideSeasonPosters = hideTrickplay, HideReviews = false, UseAdvancedCategories = false };
        Assert.IsType<OkObjectResult>(ApiAssetTests.SiblingOf<JeSpoilerGuardController>(controller).SetSpoilerBlurUserPrefs(body));
        var reloaded = Assert.IsType<SpoilerBlurUserPrefs>(Assert.IsType<OkObjectResult>(ApiAssetTests.SiblingOf<JeSpoilerGuardController>(controller).GetSpoilerBlurUserPrefs()).Value);
        Assert.Equal(hideTrickplay, reloaded.HideTrickplay); Assert.Equal(hideTrickplay, reloaded.HideSeasonPosters);
        Assert.False(reloaded.HideReviews);
        Assert.False(reloaded.UseAdvancedCategories);
        SpoilerUserResolver.InvalidateUser(user.ToString("N"));
    }

    [Fact]
    public async Task RegisteredPagesAndViewsArePackagedAndViewsHaveHtmlMime()
    {
        using var fixture = new ApiPluginFixture();
        var controller = ApiAssetTests.Controller(fixture.Core);
        var pages = fixture.Plugin.GetPages().Concat(fixture.Plugin.GetViews()).ToArray();
        Assert.NotEmpty(pages);
        Assert.Equal(pages.Length, pages.Select(p => p.Name).Distinct().Count());
        foreach (var page in pages)
        {
            using var embedded = fixture.Plugin.GetType().Assembly.GetManifestResourceStream(page.EmbeddedResourcePath);
            Assert.NotNull(embedded);
            using var reader = new StreamReader(embedded!);
            Assert.NotEmpty(await reader.ReadToEndAsync());
        }
        foreach (var view in fixture.Plugin.GetViews())
        {
            var result = Assert.IsType<FileStreamResult>(controller.GetView(view.Name));
            using var stream = result.FileStream;
            Assert.Equal("text/html", result.ContentType);
            Assert.True(stream.Length > 0);
        }
        Assert.IsType<NotFoundObjectResult>(controller.GetView("unknown-view"));
    }

}
