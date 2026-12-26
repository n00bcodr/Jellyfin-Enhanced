using Jellyfin.Plugin.JellyfinEnhanced;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Common.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;

namespace JE.Tests;

public sealed class CoreFixture : IDisposable
{
    public string Root { get; } = Path.Combine(Path.GetTempPath(), "je-regression-" + Guid.NewGuid().ToString("N"));
    public string ConfigRoot => Path.Combine(Root, "configurations", "Jellyfin.Plugin.JellyfinEnhanced");
    public Mock<IApplicationPaths> Paths { get; } = new();
    public Logger Logger { get; }
    public UserConfigurationManager Manager { get; }
    public CoreFixture()
    {
        Directory.CreateDirectory(Root);
        Paths.SetupGet(p => p.PluginsPath).Returns(Root);
        Paths.SetupGet(p => p.LogDirectoryPath).Returns(Root);
        Logger = new Logger(Paths.Object, NullLoggerFactory.Instance);
        Manager = new UserConfigurationManager(Paths.Object, Logger);
    }
    public string Write(string user, string text)
    {
        var dir = Path.Combine(ConfigRoot, user);
        Directory.CreateDirectory(dir);
        var path = Path.Combine(dir, "settings.json");
        File.WriteAllText(path, text);
        return path;
    }
    public void Dispose()
    {
        // Background work from the code under test can still write a log line while the folder is being
        // deleted, which fails the delete with "Directory not empty", so try again until it is done writing.
        for (var start = System.Diagnostics.Stopwatch.GetTimestamp(); ;)
        {
            try
            {
                Directory.Delete(Root, true);
                return;
            }
            catch (IOException) when (System.Diagnostics.Stopwatch.GetElapsedTime(start) < Until.Hang)
            {
                Thread.Sleep(1);
            }
        }
    }
}
