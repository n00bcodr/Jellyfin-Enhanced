using Microsoft.Extensions.Logging.Abstractions;

namespace JE.Tests;

internal sealed class IntegrationEnvironment : IDisposable
{
    public string Root { get; } = Path.Combine(Path.GetTempPath(), "je-integrations-" + Guid.NewGuid());
    public FakeApplicationPaths Paths { get; } = new();
    public Jellyfin.Plugin.JellyfinEnhanced.Logger Logger { get; }
    public IntegrationEnvironment()
    {
        Directory.CreateDirectory(Root);
        Paths.PluginsPath = Root;
        Paths.LogDirectoryPath = Root;
        Logger = new(Paths.Object, NullLoggerFactory.Instance);
    }
    public void Dispose() => Directory.Delete(Root, true);
}
