using System.Net;
using Jellyfin.Plugin.JellyfinEnhanced;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services;
using MediaBrowser.Controller;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests.Features.Platform;

/// <summary>
/// What a CDN fetch may contact and how long it may take.
/// </summary>
public class CdnFetchLimitTests
{
    private const string Start = "https://cdn.jsdelivr.net/gh/selfhst/icons/";

    private static HttpResponseMessage Redirect(string to)
        => new(HttpStatusCode.Found) { Headers = { Location = new Uri(to, UriKind.RelativeOrAbsolute) } };

    private static HttpResponseMessage Icon() => IntegrationTransport.Response("<svg/>", type: "image/svg+xml");

    // The service's memory of served and failed paths is process-wide.
    private static string NewPath() => "svg/limit-" + Guid.NewGuid().ToString("N") + ".svg";

    [Theory]
    [InlineData("https://attacker.example/icon.svg")]
    [InlineData("//attacker.example/icon.svg")]
    [InlineData("http://cdn.jsdelivr.net/gh/icon.svg")]
    [InlineData("http://127.0.0.1:8096/System/Info")]
    public async Task ARedirectOffTheAllowListIsNeverContactedAndTheDiskCopyIsServed(string to)
    {
        using var f = new CoreFixture();
        var moved = false;
        // Whatever the other host answers, even a way back to an allowed one.
        using var clients = new PluginClients(url => !moved ? Icon()
            : url.AbsoluteUri.StartsWith(Start, StringComparison.Ordinal) ? Redirect(to) : Redirect("https://flagcdn.com/icon.svg"));
        var service = new CdnAssetService(f.Logger, clients, f.Paths.Object);
        var path = NewPath();
        var kept = await service.GetAsync("selfhst", path, forceRefresh: true, CancellationToken.None);
        Assert.NotNull(kept);

        moved = true;
        clients.Asked.Clear();
        var served = await service.GetAsync("selfhst", path, forceRefresh: true, CancellationToken.None);
        Assert.Equal([Start + path], clients.Asked);
        Assert.Equal(kept.ETag, served?.ETag);
    }

    [Theory]
    [InlineData(3, true)]
    [InlineData(4, false)]
    public async Task ThreeRedirectsWithinTheAllowListAreFollowed(int redirects, bool served)
    {
        using var f = new CoreFixture();
        var left = redirects;
        // By turns a relative address and another allowed host.
        using var clients = new PluginClients(_ => left-- <= 0 ? Icon() : Redirect(left % 2 == 0 ? "/moved/" + left : "https://flagcdn.com/" + left));
        var service = new CdnAssetService(f.Logger, clients, f.Paths.Object);
        Assert.Equal(served, await service.GetAsync("selfhst", NewPath(), forceRefresh: true, CancellationToken.None) != null);
        Assert.Equal(4, clients.Asked.Count);
        if (served) Assert.Equal("https://cdn.jsdelivr.net/moved/2", clients.Asked[1]);
    }

    // Under its own name and version, as at Seerr: not as a browser.
    [Fact]
    public async Task AHostIsToldWhoAsks()
    {
        using var f = new CoreFixture();
        string? name = null;
        using var transport = new IntegrationTransport((request, _) =>
        {
            name = request.Headers.UserAgent.ToString();
            return Task.FromResult(Icon());
        });
        await new CdnAssetService(f.Logger, transport, f.Paths.Object).GetAsync("selfhst", NewPath(), forceRefresh: true, CancellationToken.None);
        Assert.Matches("^JellyfinEnhanced/[^ ]+$", name);
    }

    [Fact]
    public async Task ABodyThatStallsEndsWithTheTimeLimitAndTheDiskCopyIsServed()
    {
        using var f = new CoreFixture();
        using var stall = new StallingBody("image/svg+xml");
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        var stalls = false;
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(stalls ? stall.Response() : Icon()));
        var service = new CdnAssetService(f.Logger, transport, f.Paths.Object) { Clock = clock };
        var path = NewPath();
        var kept = await service.GetAsync("selfhst", path, forceRefresh: true, CancellationToken.None);
        Assert.NotNull(kept);

        stalls = true;
        var refresh = service.GetAsync("selfhst", path, forceRefresh: true, CancellationToken.None);
        await stall.Reading();
        clock.Advance(TimeSpan.FromSeconds(19));
        Assert.Equal(0, stall.Stopped);
        clock.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal(1, stall.Stopped);
        Assert.Equal(kept.ETag, (await refresh)?.ETag);
    }

    [Fact]
    public async Task StalledBodiesGiveTheirFetchSlotsBack()
    {
        using var f = new CoreFixture();
        using var stall = new StallingBody("image/svg+xml");
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(stall.Response()));
        var service = new CdnAssetService(f.Logger, transport, f.Paths.Object) { Clock = clock };
        // There are eight slots: the ninth fetch starts only when one is free again.
        var fetches = Enumerable.Range(0, 9).Select(_ => service.GetAsync("selfhst", NewPath(), forceRefresh: true, CancellationToken.None)).ToArray();
        await stall.Reading(8);
        clock.Advance(TimeSpan.FromSeconds(20));
        Assert.Equal(8, stall.Stopped);
        await stall.Reading(9);
        clock.Advance(TimeSpan.FromSeconds(20));
        Assert.All(await Task.WhenAll(fetches), Assert.Null);
    }

    [Fact]
    public async Task ACallerWhoLeavesDuringTheBodyIsNotATimeout()
    {
        using var f = new CoreFixture();
        using var stall = new StallingBody("image/svg+xml");
        using var caller = new CancellationTokenSource();
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(stall.Response()));
        var service = new CdnAssetService(f.Logger, transport, f.Paths.Object) { Clock = VirtualClock.Stopped };
        var fetch = service.GetAsync("selfhst", NewPath(), forceRefresh: true, caller.Token);
        await stall.Reading();
        await caller.CancelAsync();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => fetch);
    }

    /// <summary>The route is open to everybody: made-up names end somewhere, a file that is on disk is served all the same, and the daily refresh too.</summary>
    [Fact]
    public async Task ThereIsAnEndToAskingForMadeUpFiles()
    {
        using var f = new CoreFixture();
        var asked = 0;
        using var transport = new IntegrationTransport((request, _) =>
        {
            asked++;
            return Task.FromResult(request.RequestUri!.AbsolutePath.Contains("/limit-", StringComparison.Ordinal) ? Icon() : IntegrationTransport.Response(string.Empty, 404));
        });
        var service = new CdnAssetService(f.Logger, transport, f.Paths.Object);
        var known = NewPath();
        Assert.NotNull(await service.GetAsync("selfhst", known, forceRefresh: true, CancellationToken.None));
        var name = Guid.NewGuid().ToString("N");
        for (var n = 0; n < CdnAssetService.MostFetches + 50; n++) Assert.Null(await service.GetAsync("selfhst", $"svg/{name}-{n}.svg", false, CancellationToken.None));

        Assert.Equal(CdnAssetService.MostFetches + 1, asked);
        Assert.NotNull(await service.GetAsync("selfhst", NewPath(), false, CancellationToken.None, "somebody else"));
        Assert.NotNull(await service.GetAsync("selfhst", known, false, CancellationToken.None));
        Assert.NotNull(await service.GetAsync("selfhst", known, forceRefresh: true, CancellationToken.None));
    }

    /// <summary>A page asks for a flag once for each poster it is on. That is one question to the outside, whoever leaves meanwhile.</summary>
    [Fact]
    public async Task PagesThatWantTheSameFileShareOneFetch()
    {
        using var f = new CoreFixture();
        var arrives = new TaskCompletionSource<HttpResponseMessage>(TaskCreationOptions.RunContinuationsAsynchronously);
        using var transport = new IntegrationTransport((_, _) => arrives.Task);
        var service = new CdnAssetService(f.Logger, transport, f.Paths.Object);
        using var leaves = new CancellationTokenSource();
        var path = NewPath();
        Task<IActionResult> Ask(string file, CancellationToken token) => ApiAssetTests.Controller(f, service).GetCdnAsset("selfhst", file, token);
        try
        {
            var first = Ask(path, leaves.Token);
            var others = Enumerable.Range(0, 5).Select(_ => Ask(path, CancellationToken.None)).ToArray();
            Assert.Equal(1, transport.Calls);

            await leaves.CancelAsync();
            Assert.Equal(499, Assert.IsType<StatusCodeResult>(await first).StatusCode);
            arrives.SetResult(Icon());
            Assert.All(await Task.WhenAll(others), answer => Assert.Equal("<svg/>"u8.ToArray(), Assert.IsType<FileContentResult>(answer).FileContents));
            Assert.Equal(1, transport.Calls);
        }
        finally
        {
            // The fetch slots are the process's: none stays taken for the tests after this one.
            arrives.TrySetResult(Icon());
        }
    }

    /// <summary>The outside is not asked for a file that cannot be there: a flag has a size and a country, and of the small sources JE uses a few files.</summary>
    [Theory]
    [InlineData("flagcdn", "w20/us.png", true)]
    [InlineData("flagcdn", "w1280/gb-eng.png", true)]
    [InlineData("flagcdn", "h24/us-ca.png", true)]
    [InlineData("flagcdn", "108x81/de.png", true)]
    [InlineData("flagcdn", "w20/made-up.png", false)]
    [InlineData("flagcdn", "w20/US.png", false)]
    [InlineData("flagcdn", "us.png", false)]
    [InlineData("flagcdn", "w20/us/us.png", false)]
    [InlineData("flag-icons", "flags/4x3/gb.svg", true)]
    [InlineData("flag-icons", "flags/1x1/es-ct.svg", true)]
    [InlineData("flag-icons", "flags/4x3/sh-ac.svg", true)]
    [InlineData("flag-icons", "flags/4x3/arab.svg", true)]
    [InlineData("flag-icons", "flags/4x3/cefta.svg", true)]
    [InlineData("flag-icons", "flags/4x3/madeup.svg", false)]
    [InlineData("flag-icons", "css/flag-icons.min.css", false)]
    [InlineData("zesty", "images/logo/jellyfin-logo-light.png", true)]
    [InlineData("zesty", "images/other.png", false)]
    [InlineData("jelly-helper", "media/favicon.ico", true)]
    [InlineData("jelly-helper", "media/other.png", false)]
    [InlineData("icon-metadata", "public-icon.css", true)]
    [InlineData("icon-metadata", "other.css", false)]
    [InlineData("elsewhere-res", "regions.txt", true)]
    [InlineData("elsewhere-res", "providers.txt", true)]
    [InlineData("elsewhere-res", "other.txt", false)]
    public async Task OnlyFilesThatCanBeThereAreAskedFor(string source, string path, bool asked)
    {
        using var f = new CoreFixture();
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response(string.Empty, 404)));
        await new CdnAssetService(f.Logger, transport, f.Paths.Object).GetAsync(source, path, forceRefresh: true, CancellationToken.None);
        Assert.Equal(asked ? 1 : 0, transport.Calls);
    }

    /// <summary>All that JE's pages can name, in one minute from one address: a full house behind one proxy on the first evening. The numbers are at CdnAssetService._fetches.</summary>
    [Fact]
    public async Task EveryFileThePagesCanNameFitsIntoOneMinuteOfOneAddress()
    {
        using var f = new CoreFixture();
        using var transport = new IntegrationTransport((request, _) => Task.FromResult(IntegrationTransport.Response("flag", type: request.RequestUri!.AbsolutePath.EndsWith(".svg", StringComparison.Ordinal) ? "image/svg+xml" : "image/png")));
        var service = new CdnAssetService(f.Logger, transport, f.Paths.Object);
        for (var n = 0; n < 544 / 2; n++)
        {
            var country = $"{(char)('a' + (n / 26))}{(char)('a' + (n % 26))}";
            Assert.NotNull(await service.GetAsync("flagcdn", $"w40/{country}.png", false, CancellationToken.None, "one address"));
            Assert.NotNull(await service.GetAsync("flag-icons", $"flags/1x1/{country}.svg", false, CancellationToken.None, "one address"));
        }

        Assert.Equal(544, transport.Calls);
    }
}
