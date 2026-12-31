using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Tmdb;
using Microsoft.AspNetCore.Mvc;

namespace JE.Tests;

/// <summary>
/// Some addresses answer without a sign-in, because the page on which one signs in needs them. What anybody may ask as often as they
/// like must not write a line each time: JE's file for the day ends at 50 MB, and Jellyfin's own log is rolled away. What an
/// administrator needs to find a fault is in the log all the same, once.
/// </summary>
[Collection("Plugin singleton")]
public sealed class OpenRouteLogTests : IDisposable
{
    private readonly CoreFixture _fixture = new();
    private readonly VirtualClock _clock = new(new(2026, 12, 28, 12, 0, 0, TimeSpan.Zero));

    public OpenRouteLogTests()
    {
        OutageLog.Clear();
        OutageLog.Clock = _clock;
        // Which languages were said, and how many today, is remembered for as long as the server runs: other tests of this process
        // ask for languages too. This collection runs alone, so nobody asks meanwhile.
        Kept<BoundedMap<string, bool>>("_languagesSaid").Clear();
        Kept<CallerBudget>("_languageLines").Clear();
    }

    private static T Kept<T>(string name) => (T)typeof(JePlatformController).GetField(name, BindingFlags.Static | BindingFlags.NonPublic)!.GetValue(null)!;

    public void Dispose()
    {
        OutageLog.Clock = TimeProvider.System;
        OutageLog.Clear();
        _fixture.Dispose();
    }

    private string[] Lines(string about) => File.Exists(_fixture.Logger.CurrentLogFilePath)
        ? File.ReadAllLines(_fixture.Logger.CurrentLogFilePath).Where(line => line.Contains(about, StringComparison.Ordinal)).ToArray() : [];

    // An address of its own for each visitor: what one of them asked for in another test is not counted here.
    private SharedApiHost.Session Visitor()
    {
        var address = new IPAddress([10, .. RandomNumberGenerator.GetBytes(3)]);
        return ApiRoutingTests.Host.Open(type => ApiAssetTests.Controller(type, _fixture), (context, next) =>
        {
            context.Connection.RemoteIpAddress = address;
            return next(context);
        });
    }

    private static async Task<HttpStatusCode> Language(HttpClient client, string name)
    {
        using var response = await client.GetAsync($"/JellyfinEnhanced/locales/{Uri.EscapeDataString(name)}.json");
        return response.StatusCode;
    }

    [Theory]
    [InlineData("de-AT", HttpStatusCode.OK)]
    [InlineData("es-419", HttpStatusCode.OK)]
    [InlineData("zh-Hant-TW", HttpStatusCode.NotFound)]
    [InlineData("lzh", HttpStatusCode.NotFound)]
    public async Task ALanguageWithoutAFileOfItsOwnIsSaidOnce(string language, HttpStatusCode answer)
    {
        using var visitor = Visitor();
        using var client = visitor.CreateClient();
        for (var n = 0; n < 5; n++) Assert.Equal(answer, await Language(client, language));

        Assert.Contains(language, Assert.Single(Lines("Locale file not found")));
    }

    // The answers stay what they were: the part before the first "-" is all that counts.
    [Theory]
    [InlineData("a b", HttpStatusCode.NotFound)]
    [InlineData("nope.", HttpStatusCode.NotFound)]
    [InlineData("xq-\r\n[2026-12-28 12:00:00] [ERROR] made up", HttpStatusCode.NotFound)]
    [InlineData("LONG", HttpStatusCode.NotFound)]
    [InlineData("en-LONG", HttpStatusCode.OK)]
    public async Task ANameThatIsNoLanguageLeavesNoLine(string name, HttpStatusCode answer)
    {
        using var visitor = Visitor();
        using var client = visitor.CreateClient();
        Assert.Equal(answer, await Language(client, name.Replace("LONG", new string('x', 4000), StringComparison.Ordinal)));

        Assert.Empty(Lines("Locale"));
    }

    [Fact]
    public async Task MadeUpLanguagesComeToAnEndAndDoNotHideTheOneSomebodyElseMisses()
    {
        using var stranger = Visitor();
        using var client = stranger.CreateClient();
        for (var n = 100; n < 400; n++) Assert.Equal(HttpStatusCode.OK, await Language(client, $"en-{n}"));
        Assert.InRange(Lines("Locale file not found").Length, 1, 20);

        using var visitor = Visitor();
        using var other = visitor.CreateClient();
        Assert.Equal(HttpStatusCode.NotFound, await Language(other, "nds"));
        Assert.Single(Lines("nds"));
    }

    private static HttpResponseMessage Picture(string type = "image/svg+xml", string body = "<svg/>") => IntegrationTransport.Response(body, type: type);

    /// <summary>Each way a picture may be refused or fail, with what the log says of it.</summary>
    public static TheoryData<string, string> Failures() => new()
    {
        { "a name that is no path", "Rejected unsafe asset path" },
        { "not there", "Upstream returned 404" },
        { "no connection", "Fetch failed" },
        { "another kind of file", "not allowed for source" },
        { "too large", "size cap" },
        { "sent elsewhere", "Refused a fetch" },
        { "nowhere to keep it", "Failed to write disk cache entry" },
    };

    [Theory]
    [MemberData(nameof(Failures))]
    public async Task PicturesThatFailAreSaidOnceAnHourForEachSource(string failure, string said)
    {
        if (failure == "nowhere to keep it")
        {
            Directory.CreateDirectory(_fixture.ConfigRoot);
            File.WriteAllText(Path.Combine(_fixture.ConfigRoot, "cdn-cache"), string.Empty);
        }

        using var transport = new IntegrationTransport((_, _) => failure switch
        {
            "not there" => Task.FromResult(IntegrationTransport.Response(string.Empty, 404)),
            "no connection" => throw new HttpRequestException("Connection refused (cdn.example:443)"),
            "another kind of file" => Task.FromResult(Picture("text/html")),
            "too large" => Task.FromResult(Picture(body: new string('a', (8 * 1024 * 1024) + 1))),
            "sent elsewhere" => Task.FromResult(new HttpResponseMessage(HttpStatusCode.Found) { Headers = { Location = new Uri("https://elsewhere.example/") } }),
            _ => Task.FromResult(Picture()),
        });
        var service = new CdnAssetService(_fixture.Logger, transport, _fixture.Paths.Object);
        async Task Ask(string source, int times)
        {
            for (var n = 0; n < times; n++)
            {
                var name = Guid.NewGuid().ToString("N");
                await ApiAssetTests.Controller(_fixture, service).GetCdnAsset(source, failure == "a name that is no path" ? $"svg/..{name}" : $"svg/{name}.svg", CancellationToken.None);
            }
        }

        await Ask("selfhst", 5);
        Assert.Contains("[CDN]", Assert.Single(Lines(said)));
        await Ask("dashboard-icons", 5);
        Assert.Equal(2, Lines("[CDN]").Length);
        _clock.Advance(TimeSpan.FromHours(1));
        await Ask("selfhst", 5);
        Assert.Equal(3, Lines("[CDN]").Length);
    }

    private const string Studios = """{"production_companies":[{"name":"One","logo_path":"/one.png"},{"name":"Two","logo_path":"/two.png"},{"name":"Three","logo_path":"/three.png"}]}""";

    private async Task<TagLogoService> Logos(Func<CancellationToken, HttpResponseMessage> picture)
    {
        var transport = new IntegrationTransport((request, ct) => Task.FromResult(request.RequestUri!.Host == "image.tmdb.org" ? picture(ct) : IntegrationTransport.Response(Studios)));
        var logos = new TagLogoService(transport, new TmdbResponseCache(transport, _clock), _clock, Path.Combine(_fixture.Root, "tag-logos.json"), Path.Combine(_fixture.Root, "logos"), _fixture.Logger, 4, 1000, TimeSpan.FromSeconds(10));
        await logos.WarmAsync("key", [("movie", "603", TagLogoService.LookupKind.Details)], "US", CancellationToken.None);
        return logos;
    }

    [Theory]
    [InlineData("no connection")]
    [InlineData("nowhere to keep them")]
    public async Task LogosThatFailAreSaidOnceAnHour(string failure)
    {
        if (failure == "nowhere to keep them")
        {
            if (OperatingSystem.IsWindows() || Environment.IsPrivilegedProcess) return; // no folder is closed to this account
            File.SetUnixFileMode(Directory.CreateDirectory(Path.Combine(_fixture.Root, "logos", "w92")).FullName, UnixFileMode.UserRead | UnixFileMode.UserExecute);
        }

        using var logos = await Logos(_ => failure == "no connection" ? throw new HttpRequestException("Connection refused (image.example:443)") : Picture("image/png"));
        async Task Ask()
        {
            foreach (var file in new[] { "one.png", "two.png", "three.png" })
                Assert.IsType<NotFoundResult>(await ApiAssetTests.SiblingOf<JeMediaTagsController>(ApiAssetTests.Controller(_fixture)).GetLogoImage("w92", file, logos, CancellationToken.None));
        }

        await Ask();
        Assert.Single(Lines("[LogoTags]"));
        _clock.Advance(TimeSpan.FromHours(1));
        await Ask();
        Assert.Equal(2, Lines("[LogoTags]").Length);
    }

    // Thrown on, it is an error for Jellyfin, which writes a line with the address for each.
    [Theory]
    [InlineData("picture")]
    [InlineData("logo")]
    public async Task AVisitorWhoLeavesWhileAPictureIsFetchedIsNoError(string what)
    {
        using var stall = new StallingBody("image/png");
        using var leaves = new CancellationTokenSource();
        using var transport = new IntegrationTransport((_, _) => Task.FromResult(stall.Response()));
        using var logos = await Logos(_ => stall.Response());
        var answer = what == "logo"
            ? ApiAssetTests.SiblingOf<JeMediaTagsController>(ApiAssetTests.Controller(_fixture)).GetLogoImage("w92", "one.png", logos, leaves.Token)
            : ApiAssetTests.Controller(_fixture, new CdnAssetService(_fixture.Logger, transport, _fixture.Paths.Object)).GetCdnAsset("selfhst", $"png/{Guid.NewGuid():N}.png", leaves.Token);
        await stall.Reading();
        await leaves.CancelAsync();

        Assert.Equal(499, Assert.IsType<StatusCodeResult>(await answer).StatusCode);
    }
}
