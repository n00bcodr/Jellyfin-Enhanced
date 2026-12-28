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
    private sealed class FakeXmlSerializer : IXmlSerializer
    {
        public void SerializeToStream(object obj, Stream stream) { }
        public void SerializeToFile(object obj, string file) { }
        public object DeserializeFromStream(Type type, Stream stream) => null!;
        public object DeserializeFromFile(Type type, string file) => type == typeof(PluginConfiguration) ? new PluginConfiguration() : null!;
        public object DeserializeFromBytes(Type type, byte[] buffer) => null!;
    }

    private static readonly FieldInfo PendingUsersField = typeof(SpoilerSeerrPendingPromoter).GetField("_pendingUsersByKey", BindingFlags.Static | BindingFlags.NonPublic)!;
    private static readonly PropertyInfo InstanceProperty = typeof(Plugin).GetProperty(nameof(Plugin.Instance))!;
    private static readonly IServerConfigurationManager SharedConfigManager = Mock.Of<IServerConfigurationManager>();
    private static readonly IXmlSerializer SharedXmlSerializer = new FakeXmlSerializer();
    private static readonly HostCompatibilityService SharedHostCompat = CreateHostCompat();

    private static HostCompatibilityService CreateHostCompat()
    {
        var host = new Mock<IServerApplicationHost>();
        host.SetupGet(h => h.ApplicationVersion).Returns(new Version("12.0.0"));
        host.SetupGet(h => h.ApplicationVersionString).Returns("test-host");
        return new HostCompatibilityService(host.Object);
    }

    public CoreFixture Core { get; } = new();
    public Plugin Plugin { get; }
    private readonly Plugin? previous = Plugin.Instance;
    public ApiPluginFixture(bool mockXml = false)
    {
        // A plugin that just started has asked no Sonarr or Radarr yet.
        Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr.ArrReads.Clear();
        Jellyfin.Plugin.JellyfinEnhanced.Shared.Host.OutageLog.Clear();
        // Nor does anybody wait for a title that has yet to arrive. Tests that request one would leave their user behind.
        ((System.Collections.IDictionary)PendingUsersField.GetValue(null)!).Clear();
        // Jellyfin's start sets this: without it no film can say under which names a person's state of it is kept.
        MediaBrowser.Controller.Entities.Video.RecordingsManager ??= Mock.Of<MediaBrowser.Controller.LiveTv.IRecordingsManager>();
        Core.Paths.PluginConfigurationsPath = Path.Combine(Core.Root, "config");
        Core.Paths.WebPath = Path.Combine(Core.Root, "web");
        IXmlSerializer serializer;
        if (mockXml)
        {
            var xml = new Mock<IXmlSerializer>();
            xml.Setup(s => s.DeserializeFromFile(typeof(PluginConfiguration), It.IsAny<string>())).Returns(() => new PluginConfiguration());
            serializer = xml.Object;
        }
        else
        {
            serializer = SharedXmlSerializer;
        }
        Plugin = new Plugin(Core.Paths.Object, SharedConfigManager, serializer, Core.Logger, null!, SharedHostCompat);
    }
    /// <summary>Puts other settings in force, as reading them from the file does.</summary>
    public void InForce(PluginConfiguration settings) => typeof(MediaBrowser.Common.Plugins.BasePlugin<PluginConfiguration>).GetProperty("Configuration")!.SetValue(Plugin, settings);

    /// <summary>The settings file cannot be read: what they say is unknown.</summary>
    public void SettingsCannotBeRead() => InForce(PluginConfiguration.StandIn());

    public void Dispose()
    {
        InstanceProperty.SetValue(null, previous);
        Core.Dispose();
    }
}
