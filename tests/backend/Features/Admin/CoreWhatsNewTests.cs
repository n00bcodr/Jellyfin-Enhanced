using Jellyfin.Plugin.JellyfinEnhanced.Features.Admin.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Admin.Services;
using Newtonsoft.Json;

namespace JE.Tests.Features.Admin;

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

    /// <summary>
    /// A setting is named after the release that added it, whatever an earlier build wrote down: that one recorded the
    /// version it was running as. The setting only this build has is in no release.
    /// </summary>
    [Fact]
    public void StartupKeepsTheAcknowledgedBaselineAndNamesTheReleaseThatAddedEachSettingUntilDismissal()
    {
        using var f = new ApiPluginFixture();
        var service = new WhatsNewService(f.Core.Paths.Object, f.Core.Logger);
        service.Dismiss();
        var path = Path.Combine(f.Core.ConfigRoot, "config-schema-snapshot.json");
        var baseline = JsonConvert.DeserializeObject<ConfigSchemaSnapshot>(File.ReadAllText(path))!;
        string[] missing = ["autoMovieRequestSkipIf4k", "pipButtonEnabled", "tagKindLooks"];
        Assert.Equal(missing.Length, baseline.SettingIds.RemoveAll(missing.Contains));
        baseline.PluginVersion = "12.17.0.0";
        File.WriteAllText(path, JsonConvert.SerializeObject(baseline));
        var recorded = new WhatsNewState { PluginVersion = "12.19.0.0", NewSettings = missing.ToDictionary(id => id, _ => "12.19.0.0") };
        File.WriteAllText(Path.Combine(f.Core.ConfigRoot, "whats-new.json"), JsonConvert.SerializeObject(recorded));
        service.CheckForNewSettings();
        var state = service.GetState()!;
        Assert.Equal(missing.Order(), state.NewSettings.Keys.Order());
        Assert.Equal(["12.20.0.0", "12.19.0.0", ""], missing.Select(id => state.NewSettings[id]));
        Assert.DoesNotContain(missing[0], JsonConvert.DeserializeObject<ConfigSchemaSnapshot>(File.ReadAllText(path))!.SettingIds);
        service.Dismiss();
        Assert.Null(service.GetState());
        service.CheckForNewSettings();
        Assert.Null(service.GetState());
        Assert.Contains(missing[0], JsonConvert.DeserializeObject<ConfigSchemaSnapshot>(File.ReadAllText(path))!.SettingIds);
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
        var start = new System.Diagnostics.ProcessStartInfo("python3") { RedirectStandardOutput = true, WorkingDirectory = Path.Combine(Architecture.Arch.RepoRoot, "scripts") };
        foreach (var arg in new[] { "-B", "-c", "import update_whats_new_releases as u; print('\\n'.join(u.setting_ids()))" }) start.ArgumentList.Add(arg);
        using var python = System.Diagnostics.Process.Start(start)!;
        var ids = python.StandardOutput.ReadToEnd().Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        python.WaitForExit();
        Assert.Equal(0, python.ExitCode);
        Assert.Equal(baseline.SettingIds.Order(StringComparer.Ordinal), ids);
    }

    [Fact]
    public void StateFilesAreReplacedInsteadOfRewrittenInPlace()
    {
        using var f = new ApiPluginFixture();
        var service = new WhatsNewService(f.Core.Paths.Object, f.Core.Logger);
        service.Dismiss();
        var snapshotPath = Path.Combine(f.Core.ConfigRoot, "config-schema-snapshot.json");
        var statePath = Path.Combine(f.Core.ConfigRoot, "whats-new.json");
        var baseline = JsonConvert.DeserializeObject<ConfigSchemaSnapshot>(File.ReadAllText(snapshotPath))!;
        baseline.SettingIds.RemoveAt(0);
        baseline.PluginVersion = "1.0.0.0";
        File.WriteAllText(snapshotPath, JsonConvert.SerializeObject(baseline));
        File.WriteAllText(statePath, JsonConvert.SerializeObject(new WhatsNewState { PluginVersion = "1.0.0.0" }));
        // Each file as a reader opened it before the write. Rewriting a file in place truncates
        // these bytes first, which is what a crash or a full disk leaves behind; a replacement keeps them.
        static byte[] Rest(FileStream held) { using var seen = new MemoryStream(); held.CopyTo(seen); return seen.ToArray(); }
        var stateBefore = File.ReadAllBytes(statePath);
        using (var held = new FileStream(statePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        {
            service.CheckForNewSettings();
            Assert.Equal(stateBefore, Rest(held));
        }
        Assert.Equal(f.Plugin.Version.ToString(), service.GetState()!.PluginVersion);
        var snapshotBefore = File.ReadAllBytes(snapshotPath);
        using (var held = new FileStream(snapshotPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        {
            service.Dismiss();
            Assert.Equal(snapshotBefore, Rest(held));
        }
        Assert.Equal(f.Plugin.Version.ToString(), JsonConvert.DeserializeObject<ConfigSchemaSnapshot>(File.ReadAllText(snapshotPath))!.PluginVersion);
        Assert.Equal(["config-schema-snapshot.json"], Directory.GetFiles(f.Core.ConfigRoot, "*.json*").Select(Path.GetFileName));
    }

    // An acknowledged baseline that lacks one setting, as after an update that added it.
    private static (WhatsNewService Service, string Path, string Missing) WithOnePendingSetting(ApiPluginFixture f)
    {
        var service = new WhatsNewService(f.Core.Paths.Object, f.Core.Logger);
        service.Dismiss();
        var path = Path.Combine(f.Core.ConfigRoot, "config-schema-snapshot.json");
        var baseline = JsonConvert.DeserializeObject<ConfigSchemaSnapshot>(File.ReadAllText(path))!;
        var missing = baseline.SettingIds[0];
        baseline.SettingIds.RemoveAt(0);
        File.WriteAllText(path, JsonConvert.SerializeObject(baseline));
        service.CheckForNewSettings();
        Assert.Equal([missing], service.GetState()!.NewSettings.Keys);
        return (service, path, missing);
    }

    [Fact]
    public void ABaselineThatCannotBeReadIsKeptAndCheckedAtTheNextStart()
    {
        using var f = new ApiPluginFixture();
        var (service, path, missing) = WithOnePendingSetting(f);
        var before = File.ReadAllText(path);
        using (new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.None)) service.CheckForNewSettings();
        Assert.Equal(before, File.ReadAllText(path));
        Assert.Equal([missing], service.GetState()!.NewSettings.Keys);
    }

    [Theory]
    [InlineData("")][InlineData("null")][InlineData("not json")][InlineData("{\"SettingIds\":null}")]
    public void ACorruptBaselineIsSetAsideAndOnlyWhatWasPendingStaysNew(string content)
    {
        using var f = new ApiPluginFixture();
        var (service, path, missing) = WithOnePendingSetting(f);
        File.WriteAllText(path, content);
        service.CheckForNewSettings();
        Assert.Equal([missing], service.GetState()!.NewSettings.Keys);
        Assert.Equal(content, File.ReadAllText(Assert.Single(Directory.GetFiles(f.Core.ConfigRoot, "config-schema-snapshot.json.corrupt-*"))));
        Assert.NotEmpty(JsonConvert.DeserializeObject<ConfigSchemaSnapshot>(File.ReadAllText(path))!.SettingIds);
    }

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
