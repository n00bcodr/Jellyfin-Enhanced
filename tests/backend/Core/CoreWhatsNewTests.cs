using Jellyfin.Plugin.JellyfinEnhanced.Model;
using Jellyfin.Plugin.JellyfinEnhanced.Services;
using Newtonsoft.Json;

namespace JE.Tests;

[Collection("Plugin singleton")]
public class CoreWhatsNewTests
{
    [Fact]
    public void FreshInstallAcknowledgesCurrentSchemaWithoutNewBanner()
    {
        using var f = new ApiPluginFixture();
        var service = new WhatsNewService(f.Core.Paths.Object, f.Core.Logger);
        service.CheckForNewSettings();
        Assert.Null(service.GetState());
        var path = Path.Combine(f.Core.ConfigRoot, "config-schema-snapshot.json");
        var baseline = JsonConvert.DeserializeObject<ConfigSchemaSnapshot>(File.ReadAllText(path))!;
        Assert.NotEmpty(baseline.SettingIds);
        Assert.Equal(f.Plugin.Version.ToString(), baseline.PluginVersion);
        Assert.Equal(baseline.SettingIds.Count, baseline.SettingIds.Distinct().Count());
    }

    [Fact]
    public void StartupPreservesAcknowledgedBaselineUntilDismissalAndNamesTheReleaseThatAddedTheSetting()
    {
        using var f = new ApiPluginFixture();
        var service = new WhatsNewService(f.Core.Paths.Object, f.Core.Logger);
        service.Dismiss();
        var path = Path.Combine(f.Core.ConfigRoot, "config-schema-snapshot.json");
        var baseline = JsonConvert.DeserializeObject<ConfigSchemaSnapshot>(File.ReadAllText(path))!;
        const string missing = "autoMovieRequestSkipIf4k";
        Assert.True(baseline.SettingIds.Remove(missing));
        baseline.PluginVersion = "1.0.0.0";
        File.WriteAllText(path, JsonConvert.SerializeObject(baseline));
        service.CheckForNewSettings();
        Assert.Contains(missing, service.GetState()!.NewSettings.Keys);
        var state = service.GetState()!;
        // An earlier build recorded the version it was running as, not the release the setting came in.
        state.NewSettings[missing] = "12.19.0.0";
        File.WriteAllText(Path.Combine(f.Core.ConfigRoot, "whats-new.json"), JsonConvert.SerializeObject(state));
        service.CheckForNewSettings();
        Assert.Equal("12.20.0.0", service.GetState()!.NewSettings[missing]);
        Assert.DoesNotContain(missing, JsonConvert.DeserializeObject<ConfigSchemaSnapshot>(File.ReadAllText(path))!.SettingIds);
        service.Dismiss();
        Assert.Null(service.GetState());
        service.CheckForNewSettings();
        Assert.Null(service.GetState());
        Assert.Contains(missing, JsonConvert.DeserializeObject<ConfigSchemaSnapshot>(File.ReadAllText(path))!.SettingIds);
    }

    [Fact]
    public void SkippedReleasesAndUnreleasedSettingsAreLabelledApart()
    {
        var seed = new ConfigSchemaSnapshot { PluginVersion = "12.2.0.0", SettingIds = ["old"] };
        WhatsNewRelease[] releases =
        [
            new() { Version = "12.20.0.0", Settings = ["b"] },
            new() { Version = "12.19.0.0", Settings = ["a"] },
        ];
        string[] ids = ["old", "a", "b", "next"];
        var labels = WhatsNewService.LabelWithRelease(ids, releases, seed, "12.20.0.0");
        Assert.Equal(["12.2.0.0", "12.19.0.0", "12.20.0.0", ""], ids.Select(id => labels[id]));
        // A build whose version was raised by hand owns what no release has.
        Assert.Equal("12.21.0.0", WhatsNewService.LabelWithRelease(ids, releases, seed, "12.21.0.0")["next"]);
        Assert.Equal("12.21.0.0", WhatsNewService.LabelWithRelease(ids, [], null, "12.21.0.0")["a"]);
    }

    [Fact]
    public void EveryRecordedReleaseIsDatedNewestFirstAndOwnsItsSettingsAlone()
    {
        using var f = new ApiPluginFixture();
        var releases = new WhatsNewService(f.Core.Paths.Object, f.Core.Logger).GetReleases();
        Assert.Contains(releases, r => r.Version == f.Plugin.Version.ToString());
        Assert.Equal(releases.Select(r => Version.Parse(r.Version)).OrderDescending(), releases.Select(r => Version.Parse(r.Version)));
        Assert.All(releases, r => Assert.True(DateOnly.TryParseExact(r.Date, "yyyy-MM-dd", out _), r.Version));
        var ids = releases.SelectMany(r => r.Settings).ToList();
        Assert.Equal(ids.Count, ids.Distinct().Count());
    }

    /// <summary>The release script finds the same settings as the plugin, or a release would leave some unlabelled.</summary>
    [Fact]
    public void ReleaseScriptFindsTheSameSettingsAsThePlugin()
    {
        using var f = new ApiPluginFixture();
        new WhatsNewService(f.Core.Paths.Object, f.Core.Logger).CheckForNewSettings();
        var baseline = JsonConvert.DeserializeObject<ConfigSchemaSnapshot>(File.ReadAllText(Path.Combine(f.Core.ConfigRoot, "config-schema-snapshot.json")))!;
        var start = new System.Diagnostics.ProcessStartInfo("python3") { RedirectStandardOutput = true, WorkingDirectory = ScriptsDirectory() };
        foreach (var arg in new[] { "-B", "-c", "import update_whats_new_releases as u; print('\\n'.join(u.setting_ids()))" }) start.ArgumentList.Add(arg);
        using var python = System.Diagnostics.Process.Start(start)!;
        var ids = python.StandardOutput.ReadToEnd().Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        python.WaitForExit();
        Assert.Equal(0, python.ExitCode);
        Assert.Equal(baseline.SettingIds.Order(StringComparer.Ordinal), ids);
    }

    private static string ScriptsDirectory([System.Runtime.CompilerServices.CallerFilePath] string file = "")
        => Path.GetFullPath(Path.Combine(Path.GetDirectoryName(file)!, "..", "..", "..", "scripts"));

    [Theory]
    [InlineData("")][InlineData("null")][InlineData("not json")]
    public void CorruptNotificationStateDoesNotPreventStartup(string content)
    {
        using var f = new ApiPluginFixture();
        File.WriteAllText(Path.Combine(f.Core.ConfigRoot, "whats-new.json"), content);
        var service = new WhatsNewService(f.Core.Paths.Object, f.Core.Logger);
        Assert.Null(service.GetState());
        service.CheckForNewSettings();
        Assert.True(File.Exists(Path.Combine(f.Core.ConfigRoot, "config-schema-snapshot.json")));
    }
}
