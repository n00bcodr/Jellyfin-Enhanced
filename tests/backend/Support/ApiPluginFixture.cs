using System.Reflection;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Model.Serialization;
using Moq;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using Plugin = Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced;

namespace JE.Tests;

[CollectionDefinition("Plugin singleton", DisableParallelization = true)]
public class ApiPluginCollection { }

internal sealed class ApiPluginFixture : IDisposable
{
    public CoreFixture Core { get; } = new();
    public Plugin Plugin { get; }
    private readonly Plugin? previous = Plugin.Instance;
    public ApiPluginFixture()
    {
        // A plugin that just started has asked no Sonarr or Radarr yet.
        Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr.ArrReads.Clear();
        Jellyfin.Plugin.JellyfinEnhanced.Shared.Host.OutageLog.Clear();
        // Nor does anybody wait for a title that has yet to arrive. Tests that request one would leave their user behind.
        ((System.Collections.IDictionary)typeof(SpoilerSeerrPendingPromoter).GetField("_pendingUsersByKey", BindingFlags.Static | BindingFlags.NonPublic)!.GetValue(null)!).Clear();
        Core.Paths.SetupGet(p => p.PluginConfigurationsPath).Returns(Path.Combine(Core.Root, "config"));
        Core.Paths.SetupGet(p => p.WebPath).Returns(Path.Combine(Core.Root, "web"));
        var host = new Mock<IServerApplicationHost>();
        host.SetupGet(h => h.ApplicationVersion).Returns(new Version("12.0.0"));
        host.SetupGet(h => h.ApplicationVersionString).Returns("test-host");
        var xml = new Mock<IXmlSerializer>();
        xml.Setup(s => s.DeserializeFromFile(typeof(PluginConfiguration), It.IsAny<string>())).Returns(() => new PluginConfiguration());
        Plugin = new Plugin(Core.Paths.Object, Mock.Of<IServerConfigurationManager>(), xml.Object, Core.Logger, null!, new HostCompatibilityService(host.Object));
    }
    public void Dispose()
    {
        typeof(Plugin).GetProperty(nameof(Plugin.Instance))!.SetValue(null, previous);
        Core.Dispose();
    }
}
