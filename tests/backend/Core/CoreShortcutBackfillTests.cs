using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Model.Serialization;
using Moq;
using Plugin = Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced;

namespace JE.Tests;

/// <summary>The startup pass over the stored shortcut list (dedupe, drop damaged entries, add missing defaults).</summary>
[Collection("Plugin singleton")]
public class CoreShortcutBackfillTests
{
    private sealed class Started : IDisposable
    {
        private readonly Plugin? previous = Plugin.Instance;
        public CoreFixture Core { get; } = new();
        public Plugin Plugin { get; }
        public int Saves { get; private set; }
        public Started(PluginConfiguration stored)
        {
            Core.Paths.SetupGet(p => p.PluginConfigurationsPath).Returns(Path.Combine(Core.Root, "config"));
            Core.Paths.SetupGet(p => p.WebPath).Returns(Path.Combine(Core.Root, "web"));
            var host = new Mock<IServerApplicationHost>();
            host.SetupGet(h => h.ApplicationVersion).Returns(new Version("12.0.0"));
            host.SetupGet(h => h.ApplicationVersionString).Returns("test-host");
            var xml = new Mock<IXmlSerializer>();
            xml.Setup(s => s.DeserializeFromFile(typeof(PluginConfiguration), It.IsAny<string>())).Returns(() => stored);
            xml.Setup(s => s.SerializeToFile(It.IsAny<object>(), It.IsAny<string>())).Callback(() => Saves++);
            Plugin = new Plugin(Core.Paths.Object, Mock.Of<IServerConfigurationManager>(), xml.Object, Core.Logger, null!, new HostCompatibilityService(host.Object));
        }
        public void Dispose()
        {
            typeof(Plugin).GetProperty(nameof(Plugin.Instance))!.SetValue(null, previous);
            Core.Dispose();
        }
    }

    private static PluginConfiguration StoredWith(string name, string key)
    {
        var stored = new PluginConfiguration();
        var shortcut = stored.Shortcuts.Find(s => s.Name == name);
        if (shortcut == null) stored.Shortcuts.Add(new Shortcut { Name = name, Key = key, Label = name, Category = "Player" });
        else shortcut.Key = key;
        return stored;
    }

    // An empty key is a shortcut that is off for everybody: Audio Menu ships like that (upstream 5530abd7), and "Disable for
    // every user" on the settings page stores it. Each start took it for damage and put the default key back.
    [Theory]
    [InlineData("AudioMenu")]
    [InlineData("SubtitleMenu")]
    public void A_shortcut_that_is_off_for_everybody_stays_off_and_nothing_is_saved(string name)
    {
        using var started = new Started(StoredWith(name, ""));
        Assert.Equal("", Assert.Single(started.Plugin.Configuration.Shortcuts, s => s.Name == name).Key);
        Assert.Equal(0, started.Saves);
    }

    /// <summary>What .NET makes of a settings file: it adds the stored rows to the list a new configuration starts with.</summary>
    private static PluginConfiguration ReadFrom(params Shortcut[] rows)
    {
        var read = new PluginConfiguration();
        read.Shortcuts.AddRange(rows);
        return read;
    }

    // Every start took the defaults in front of the stored rows for duplicates in the file, and wrote the whole file anew.
    [Fact]
    public void A_start_with_a_complete_list_uses_it_and_writes_nothing()
    {
        Shortcut[] rows = [.. new PluginConfiguration().Shortcuts];
        rows[0].Key = "Ctrl+9";
        using var started = new Started(ReadFrom(rows));
        Assert.Equal(0, started.Saves);
        Assert.Equal(rows, started.Plugin.Configuration.Shortcuts);
    }

    [Theory]
    [InlineData("Ctrl+9")]
    [InlineData("")]
    public void A_file_that_does_hold_a_row_twice_is_still_put_right(string key)
    {
        Shortcut[] rows = [.. new PluginConfiguration().Shortcuts];
        var newer = new Shortcut { Name = rows[0].Name, Key = key, Label = rows[0].Label, Category = rows[0].Category };
        using var started = new Started(ReadFrom([.. rows, newer]));
        Assert.True(started.Saves > 0);
        Assert.Equal([.. rows[1..], newer], started.Plugin.Configuration.Shortcuts);
    }

    // As after an update that brings a new shortcut: the others stay as they are, one that is off too, whose key another has.
    [Fact]
    public void A_default_the_file_lacks_is_still_added_to_it()
    {
        Shortcut[] rows = [.. new PluginConfiguration().Shortcuts];
        rows.Single(s => s.Name == "SubtitleMenu").Key = "";
        rows.Single(s => s.Name == "CycleAudioTracks").Key = "S";
        using var started = new Started(ReadFrom(rows[1..]));
        Assert.True(started.Saves > 0);
        Assert.Equal(rows.Select(s => s.Name + "=" + s.Key).Order(), started.Plugin.Configuration.Shortcuts.Select(s => s.Name + "=" + s.Key).Order());
    }
}
