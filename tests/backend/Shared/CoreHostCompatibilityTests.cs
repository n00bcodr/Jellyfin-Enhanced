using System.Reflection.Metadata;
using System.Reflection.Metadata.Ecma335;
using System.Reflection.PortableExecutable;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;
using MediaBrowser.Controller;
using Moq;

namespace JE.Tests;

public class CoreHostCompatibilityTests
{
    private static HostCompatibilityService Service() => Service("12.0.0");

    private static HostCompatibilityService Service(string versionString)
    {
        var host = new Mock<IServerApplicationHost>();
        // Prerelease builds report their numeric assembly version, e.g. 13.0.0-rc1 as 13.0.0.0.
        host.SetupGet(h => h.ApplicationVersion).Returns(new Version(versionString.Split('-')[0]));
        host.SetupGet(h => h.ApplicationVersionString).Returns(versionString);
        return new HostCompatibilityService(host.Object);
    }

    private static void WriteModule(string path, Guid mvid)
    {
        // Tiny managed PE files let us replace the disk image without loading assemblies.
        var metadata = new MetadataBuilder();
        metadata.AddModule(0, metadata.GetOrAddString("plugin.dll"), metadata.GetOrAddGuid(mvid), default, default);
        var pe = new ManagedPEBuilder(new PEHeaderBuilder(), new MetadataRootBuilder(metadata), new BlobBuilder());
        var image = new BlobBuilder();
        pe.Serialize(image);
        File.WriteAllBytes(path, image.ToArray());
    }

    [Fact]
    public void RunningModuleMatchesItsUnchangedFile()
        => Assert.False(Service().IsStale);

    [Fact]
    public void MvidCheckDetectsReplacementAndRechecksTheSamePath()
    {
        using var f = new CoreFixture();
        var path = Path.Combine(f.Root, "plugin.dll");
        var loadedMvid = Guid.NewGuid();
        WriteModule(path, loadedMvid);
        Assert.False(HostCompatibilityService.IsAssemblyStale(path, loadedMvid));

        var replacement = Path.Combine(f.Root, "replacement.dll");
        WriteModule(replacement, Guid.NewGuid());
        File.Move(replacement, path, true);
        Assert.True(HostCompatibilityService.IsAssemblyStale(path, loadedMvid));

        WriteModule(path, loadedMvid);
        Assert.False(HostCompatibilityService.IsAssemblyStale(path, loadedMvid));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("\0")]
    public void UnavailableLocationIsNotStale(string? location)
        => Assert.False(HostCompatibilityService.IsAssemblyStale(location, Guid.NewGuid()));

    [Fact]
    public void MissingOrLockedFileIsNotStale()
    {
        using var f = new CoreFixture();
        var path = Path.Combine(f.Root, "plugin.dll");
        var loadedMvid = Guid.NewGuid();
        Assert.False(HostCompatibilityService.IsAssemblyStale(path, loadedMvid));
        WriteModule(path, Guid.NewGuid());
        using var locked = File.Open(path, FileMode.Open, FileAccess.ReadWrite, FileShare.None);
        Assert.False(HostCompatibilityService.IsAssemblyStale(path, loadedMvid));
    }

    [Theory]
    [InlineData("")]
    [InlineData("not a PE file")]
    [InlineData("MZ")]
    public void InvalidPeIsNotStale(string contents)
    {
        using var f = new CoreFixture();
        var path = Path.Combine(f.Root, "plugin.dll");
        File.WriteAllText(path, contents);
        Assert.False(HostCompatibilityService.IsAssemblyStale(path, Guid.NewGuid()));
    }

    [Fact]
    public void MissingMvidIsNotStale()
    {
        using var f = new CoreFixture();
        var path = Path.Combine(f.Root, "plugin.dll");
        WriteModule(path, Guid.Empty);
        Assert.False(HostCompatibilityService.IsAssemblyStale(path, Guid.NewGuid()));
    }

    [Fact]
    public void SharedWriterDoesNotPreventMetadataCheck()
    {
        using var f = new CoreFixture();
        var path = Path.Combine(f.Root, "plugin.dll");
        var loadedMvid = Guid.NewGuid();
        WriteModule(path, Guid.NewGuid());
        using var writer = File.Open(path, FileMode.Open, FileAccess.ReadWrite, FileShare.ReadWrite | FileShare.Delete);
        Assert.True(HostCompatibilityService.IsAssemblyStale(path, loadedMvid));
    }

    [Theory]
    [InlineData("12.0.0", false)]
    [InlineData("12.0.0", true)]
    [InlineData("12.4.0", false)]
    public void SupportedHostReportsOnlyAReplacedFile(string version, bool stale)
    {
        var message = Service(version).GetCompatibilityMessage(stale);
        if (!stale)
        {
            Assert.Null(message);
            return;
        }

        Assert.Contains("still running the old copy from memory", message);
        Assert.Contains("a dashboard restart keeps", message);
        Assert.Contains("systemctl restart jellyfin", message);
        Assert.Contains("docker restart <container>", message);
    }

    [Theory]
    [InlineData("12.0.0", false)]
    [InlineData("12.0.0-rc1", false)]
    [InlineData("12.4.0", false)]
    [InlineData("13.0.0", true)]
    [InlineData("13.0.0-rc1", true)]
    [InlineData("14.1.0", true)]
    public void HostsNewerThanTwelveAreUnsupported(string version, bool unsupported)
    {
        var service = Service(version);
        Assert.Equal(unsupported, service.IsHostUnsupported);
        Assert.Equal(unsupported, service.GetCompatibilityMessage(false) is not null);
    }

    [Theory]
    [InlineData("13.0.0", false)]
    [InlineData("13.0.0", true)]
    [InlineData("13.0.0-rc1", false)]
    public void UnsupportedHostNamesTheLinesAndOffersNoAsset(string version, bool stale)
    {
        var service = Service(version);
        var message = service.GetCompatibilityMessage(stale)!;
        Assert.Contains("does not support Jellyfin 13.x yet", message);
        Assert.Contains($"the server is Jellyfin {version}", message);
        // The config page adds its own releases link, so the shown message stops at the advice.
        Assert.Contains("Stay on Jellyfin 12.x.", message);
        Assert.DoesNotContain("lists Jellyfin 13 support", message);
        Assert.DoesNotContain(".zip", message);
        Assert.DoesNotContain(HostCompatibilityService.ReleasesUrl, message);
        Assert.Equal(stale, message.Contains("plugin file on disk was also replaced", StringComparison.Ordinal));

        var logged = service.GetCompatibilityMessage(stale, includeReleasesLink: true)!;
        Assert.Contains($"Stay on Jellyfin 12.x until a Jellyfin Enhanced release lists Jellyfin 13 support; see {HostCompatibilityService.ReleasesUrl}.", logged);
        Assert.DoesNotContain(".zip", logged);
    }
}
