using System.Reflection;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services;
using MediaBrowser.Controller.Library;
using Moq;

namespace JE.Tests.Features.Seerr;

[Collection("Plugin singleton")]
public class SeerrScanTriggerTests
{
    // New library items are counted for a while before Seerr is told; by then the integration, or this alone, may be switched off.
    [Theory]
    [InlineData(true, true)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    public async Task AScanWaitingToBeStartedIsNotStartedOnceItIsSwitchedOff(bool seerr, bool trigger)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.JellyseerrEnabled = seerr;
        f.Plugin.Configuration.TriggerSeerrScanOnItemAdded = trigger;
        f.Plugin.Configuration.JellyseerrUrls = "http://seerr.test";
        f.Plugin.Configuration.JellyseerrApiKey = "test";
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response(Started)));
        await Scan(f, transport);
        Assert.Equal(seerr && trigger ? 1 : 0, transport.Calls);
    }

    // The log is all an administrator has to see why new titles do not turn up in Seerr.
    [Theory]
    [InlineData(Started, true)]
    [InlineData("{\"message\":\"Login required\"}", false)] // a proxy's own
    public async Task AScanIsSaidToHaveStartedOnlyWhenSeerrSaysSo(string answer, bool started)
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.JellyseerrEnabled = true;
        f.Plugin.Configuration.TriggerSeerrScanOnItemAdded = true;
        f.Plugin.Configuration.JellyseerrUrls = "http://seerr.test";
        f.Plugin.Configuration.JellyseerrApiKey = "test";
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response(answer)));
        await Scan(f, transport);
        var log = string.Concat(Directory.GetFiles(f.Core.Root, "JellyfinEnhanced_*.log").Select(File.ReadAllText));
        Assert.Equal((started, !started), (log.Contains("Triggered Seerr recently-added scan"), log.Contains("Trigger failed for http://seerr.test")));
    }

    private const string Started = "{\"id\":\"jellyfin-recently-added-scan\",\"type\":\"process\",\"name\":\"Jellyfin Recently Added Scan\",\"running\":true}";

    private static async Task Scan(ApiPluginFixture f, IntegrationTransport transport)
    {
        using var service = new SeerrScanTriggerService(Mock.Of<ILibraryManager>(), transport, f.Core.Logger);
        await (Task)typeof(SeerrScanTriggerService).GetMethod("DispatchAsync", BindingFlags.Instance | BindingFlags.NonPublic)!.Invoke(service, [1])!;
    }
}
