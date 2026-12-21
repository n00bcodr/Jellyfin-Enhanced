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

    // Upstream 5530abd7: Audio Menu ships without a key. That is its normal state, not damage
    // to repair (which rewrote the configuration on every restart).
    [Fact]
    public void A_shortcut_that_ships_without_a_key_is_kept_as_stored_and_nothing_is_saved()
    {
        using var started = new Started(StoredWith("AudioMenu", ""));
        Assert.Equal(0, started.Saves);
        Assert.Equal("", Assert.Single(started.Plugin.Configuration.Shortcuts, s => s.Name == "AudioMenu").Key);
    }

    [Fact]
    public void A_shortcut_that_ships_with_a_key_and_is_stored_without_one_gets_its_default_back()
    {
        using var started = new Started(StoredWith("SubtitleMenu", ""));
        Assert.True(started.Saves > 0);
        Assert.Equal("S", Assert.Single(started.Plugin.Configuration.Shortcuts, s => s.Name == "SubtitleMenu").Key);
    }
}
