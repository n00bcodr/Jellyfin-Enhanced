using Jellyfin.Plugin.JellyfinEnhanced;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Common.Configuration;
using Microsoft.Extensions.Logging.Abstractions;

namespace JE.Tests;

public sealed class FakeApplicationPaths : IApplicationPaths
{
    private string _pluginsPath = null!;

    public IApplicationPaths Object => this;
    public Func<string>? PluginsPathProvider { get; set; }
    public string ProgramDataPath { get; set; } = null!;
    public string WebPath { get; set; } = null!;
    public string ProgramSystemPath { get; set; } = null!;
    public string DataPath { get; set; } = null!;
    public string VirtualDataPath { get; set; } = null!;
    public string ImageCachePath { get; set; } = null!;
    public string PluginsPath { get => PluginsPathProvider?.Invoke() ?? _pluginsPath; set => _pluginsPath = value; }
    public string PluginConfigurationsPath { get; set; } = null!;
    public string LogDirectoryPath { get; set; } = null!;
    public string ConfigurationDirectoryPath { get; set; } = null!;
    public string SystemConfigurationFilePath { get; set; } = null!;
    public string CachePath { get; set; } = null!;
    public string TempDirectory { get; set; } = null!;
    public string TrickplayPath { get; set; } = null!;
    public string BackupPath { get; set; } = null!;
    public void MakeSanityCheckOrThrow() { }
    public void CreateAndCheckMarker(string path, string markerName, bool recursive = false) { }
}

public sealed class CoreFixture : IDisposable
{
    public string Root { get; } = Path.Combine(Path.GetTempPath(), "je-regression-" + Guid.NewGuid().ToString("N"));
    public string ConfigRoot => Path.Combine(Root, "configurations", "Jellyfin.Plugin.JellyfinEnhanced");
    public FakeApplicationPaths Paths { get; } = new();
    public Logger Logger { get; }
    public UserConfigurationManager Manager { get; }
    public CoreFixture()
    {
        Directory.CreateDirectory(Root);
        Paths.PluginsPath = Root;
        Paths.LogDirectoryPath = Root;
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
