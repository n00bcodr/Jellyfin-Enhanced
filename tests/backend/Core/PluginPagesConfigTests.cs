using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using MediaBrowser.Common.Net;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Model.Serialization;
using Moq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Plugin = Jellyfin.Plugin.JellyfinEnhanced.JellyfinEnhanced;

namespace JE.Tests.Core;

/// <summary>The Plugin Pages plugin's config.json, which this plugin adds its pages to on a server start and on every save.</summary>
[Collection("Plugin singleton")]
public class PluginPagesConfigTests
{
    private sealed class Server : IDisposable
    {
        public CoreFixture Core { get; } = new();
        public string File { get; }
        private readonly Plugin? _previous = Plugin.Instance;
        private readonly PluginConfiguration _configuration;

        public Server(PluginConfiguration configuration)
        {
            _configuration = configuration;
            Core.Paths.SetupGet(p => p.PluginConfigurationsPath).Returns(Path.Combine(Core.Root, "config"));
            Core.Paths.SetupGet(p => p.WebPath).Returns(Path.Combine(Core.Root, "web"));
            File = Path.Combine(Core.Root, "config", "Jellyfin.Plugin.PluginPages", "config.json");
        }

        /// <summary>A server start: the plugin is constructed.</summary>
        public Plugin Start()
        {
            var host = new Mock<IServerApplicationHost>();
            host.SetupGet(h => h.ApplicationVersion).Returns(new Version("12.0.0"));
            host.SetupGet(h => h.ApplicationVersionString).Returns("test-host");
            var xml = new Mock<IXmlSerializer>();
            xml.Setup(s => s.DeserializeFromFile(typeof(PluginConfiguration), It.IsAny<string>())).Returns(_configuration);
            var server = new Mock<IServerConfigurationManager>();
            server.Setup(s => s.GetConfiguration("network")).Returns(new NetworkConfiguration());
            return new Plugin(Core.Paths.Object, server.Object, xml.Object, Core.Logger, null!, new HostCompatibilityService(host.Object));
        }

        public void Write(string text)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(File)!);
            System.IO.File.WriteAllText(File, text);
        }

        public string[] Pages() => JObject.Parse(System.IO.File.ReadAllText(File)).Value<JArray>("pages")!.Select(p => p.Value<string>("Id")!).ToArray();
        public string Log() => string.Concat(Directory.GetFiles(Core.Root, "*.log", SearchOption.AllDirectories).Select(ReadShared));

        private static string ReadShared(string path)
        {
            using var reader = new StreamReader(new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite));
            return reader.ReadToEnd();
        }

        public void Dispose()
        {
            typeof(Plugin).GetProperty(nameof(Plugin.Instance))!.SetValue(null, _previous);
            Core.Dispose();
        }
    }

    private static PluginConfiguration WithCalendar(bool on) => new() { CalendarPageEnabled = on, CalendarUsePluginPages = on };
    private const string Others = """{"pages":[{"Id":"Someone.Else","Url":"/x"}],"theirs":{"kept":1.50}}""";

    [Fact]
    public void AFileThatAlreadySaysTheRightThingIsNotWritten()
    {
        using var server = new Server(WithCalendar(false));
        server.Write(Others);
        var stamp = new DateTime(2020, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        File.SetLastWriteTimeUtc(server.File, stamp);
        server.Start();
        Assert.Equal(Others, File.ReadAllText(server.File));
        Assert.Equal(stamp, File.GetLastWriteTimeUtc(server.File));
    }

    [Fact]
    public void AChangeReplacesTheFileInsteadOfRewritingItInPlace()
    {
        using var server = new Server(WithCalendar(true));
        server.Write(Others);
        const UnixFileMode Rights = UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.GroupRead | UnixFileMode.GroupWrite;
        if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(server.File, Rights);
        // Plugin Pages reading it at that moment sees the whole old file, never half of the new one.
        using var reader = new StreamReader(new FileStream(server.File, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete));
        server.Start();
        Assert.Equal(Others, reader.ReadToEnd());
        Assert.Equal(["Someone.Else", "Jellyfin.Plugin.JellyfinEnhanced.CalendarPage"], server.Pages());
        Assert.Equal(["config.json"], Directory.GetFiles(Path.GetDirectoryName(server.File)!).Select(Path.GetFileName));
        if (!OperatingSystem.IsWindows()) Assert.Equal(Rights, File.GetUnixFileMode(server.File)); // it is not JE's to close
    }

    [Fact]
    public void NoFileIsMadeForAPluginThatIsNotThereAndHasNoPageToShow()
    {
        using var server = new Server(WithCalendar(false));
        server.Start();
        Assert.False(Directory.Exists(Path.GetDirectoryName(server.File)));
    }

    [Fact]
    public void AMissingFileIsMadeForAPageThatUsesPluginPages()
    {
        using var server = new Server(WithCalendar(true));
        server.Start();
        Assert.Equal(["Jellyfin.Plugin.JellyfinEnhanced.CalendarPage"], server.Pages());
    }

    // /dev/full takes a file's name and then has no room for its text. Half a list would be left alone as damaged from then on.
    [Fact]
    public void AFullDriveLeavesNoPartOfAFirstListBehind()
    {
        if (!OperatingSystem.IsLinux()) return;
        using var server = new Server(WithCalendar(true));
        var folder = Directory.CreateDirectory(Path.GetDirectoryName(server.File)!).FullName;
        File.CreateSymbolicLink(server.File + ".je-new", "/dev/full");
        server.Start();
        Assert.Empty(Directory.GetFileSystemEntries(folder));
        server.Start(); // with room again
        Assert.Equal(["Jellyfin.Plugin.JellyfinEnhanced.CalendarPage"], server.Pages());
    }

    [Theory]
    [InlineData("{\"pages\":[{\"Id\":")][InlineData("")][InlineData("{\"pages\":{\"Id\":1}}")]
    public void ADamagedFileIsLeftAloneAndNamedInTheLog(string content)
    {
        using var server = new Server(WithCalendar(true));
        server.Write(content);
        server.Start();
        Assert.Equal(content, File.ReadAllText(server.File));
        Assert.Contains(server.File, server.Log());
    }

    // The value every request to Seerr identifies itself with; Cloudflare blocks an empty one.
    [Fact]
    public void RequestsToSeerrNameThePluginAndItsVersion()
    {
        var before = SeerrHttpHelper.UserAgent;
        try
        {
            SeerrHttpHelper.UserAgent = "unset";
            using var server = new Server(WithCalendar(false));
            Assert.Equal($"JellyfinEnhanced/{server.Start().Version}", SeerrHttpHelper.UserAgent);
        }
        finally { SeerrHttpHelper.UserAgent = before; }
    }
}
