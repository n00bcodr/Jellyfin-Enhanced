using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;
using Microsoft.AspNetCore.Mvc;
using static JE.Tests.Features.Seerr.ApiSeerrTests;

namespace JE.Tests.Features.Downloads;

/// <summary>
/// The Downloads page asks Sonarr and Radarr every few seconds. One that is away is said in the log when it starts, once
/// an hour while it lasts, and when it is over; not at every question.
/// </summary>
[Collection("Plugin singleton")]
public sealed class ArrOutageLogTests : IDisposable
{
    private readonly VirtualClock _clock = new(new(2026, 12, 24, 12, 0, 0, TimeSpan.Zero));
    private readonly SeerrFixture _seerr;
    private Func<string, HttpResponseMessage> _sonarr = Fine, _radarr = Fine;

    public ArrOutageLogTests()
    {
        _seerr = new SeerrFixture();
        OutageLog.Clock = _clock;
        _seerr.SetUser(_seerr.UserId, admin: true);
        var config = _seerr.Plugin.Plugin.Configuration;
        config.DownloadsPageEnabled = config.DownloadsShowHistory = true;
        config.SonarrInstances = Instance("Series");
        config.RadarrInstances = Instance("Films");
        _seerr.Reply = request => (request.RequestUri!.Host == "series.invalid" ? _sonarr : _radarr)(request.RequestUri.AbsolutePath);
    }

    public void Dispose()
    {
        OutageLog.Clock = TimeProvider.System;
        OutageLog.Clear();
        _seerr.Dispose();
    }

    private static string Instance(string name) => JsonSerializer.Serialize(new[] { new { Name = name, Url = $"http://{name.ToLowerInvariant()}.invalid", ApiKey = "test-secret", Enabled = true } });
    private static HttpResponseMessage Fine(string path) => IntegrationTransport.Response(path.EndsWith("/calendar", StringComparison.Ordinal) ? "[]" : "{\"records\":[]}");
    private static HttpResponseMessage Refused(string path) => throw new HttpRequestException("Connection refused");
    private static HttpResponseMessage Slow(string path) => throw new TaskCanceledException("The request was canceled");

    /// <summary>An open page asks for the queue, the history and the calendar, <paramref name="times"/> times in a minute.</summary>
    private async Task Asks(int times = 1)
    {
        for (var i = 0; i < times; i++)
        {
            ArrReads.Clear();
            Assert.IsType<OkObjectResult>(await _seerr.Downloads().GetDownloadQueue());
            Assert.IsType<OkObjectResult>(await _seerr.Downloads().GetDownloadHistory());
            Assert.IsType<OkObjectResult>(await _seerr.Calendar().GetCalendarEvents());
        }
    }

    /// <summary>The lines about an instance, oldest first, without their time.</summary>
    private string[] Lines(string instance) => Directory.GetFiles(_seerr.Plugin.Core.Paths.Object.LogDirectoryPath, "JellyfinEnhanced_*.log")
        .SelectMany(File.ReadAllLines).Where(line => line.Contains(instance, StringComparison.Ordinal))
        .Select(line => line[(line.IndexOf("] [", StringComparison.Ordinal) + 2)..]).ToArray();

    [Theory]
    [InlineData("refused")][InlineData("slow")][InlineData("key")][InlineData("proxy")]
    public async Task AnOutageIsSaidWhenItStartsAndWhenItIsOver(string how)
    {
        await Asks();
        Assert.Empty(Lines("Series"));

        _sonarr = how switch
        {
            "refused" => Refused,
            "slow" => Slow,
            "key" => _ => IntegrationTransport.Response("{}", 401),
            _ => _ => IntegrationTransport.Response("Bad Gateway", 502),
        };
        await Asks(5);
        Assert.StartsWith("[ERROR]", Assert.Single(Lines("Series")));

        // Hours of it: now and then a line, so that it is found where one looks.
        for (var minute = 0; minute < 150; minute++)
        {
            _clock.Advance(TimeSpan.FromMinutes(1));
            await Asks();
        }

        Assert.Equal(3, Lines("Series").Length);

        _sonarr = Fine;
        await Asks(3);
        Assert.Equal("[INFO] [Arr] Series answers again", Lines("Series")[^1]);
        Assert.Equal(4, Lines("Series").Length);
        Assert.Empty(Lines("Films"));

        // The next outage is news again.
        _clock.Advance(TimeSpan.FromMinutes(1));
        _sonarr = Refused;
        await Asks(2);
        Assert.Equal(5, Lines("Series").Length);
    }

    [Fact]
    public async Task OneReadThatFailsIsNotAnOutageOfTheOthers()
    {
        _radarr = path => path.EndsWith("/history", StringComparison.Ordinal) ? IntegrationTransport.Response("{}", 500) : Fine(path);
        await Asks(5);
        Assert.Equal("[ERROR] [Arr] Upstream error fetching Radarr history from Films: HTTP 500", Assert.Single(Lines("Films")));

        _radarr = Fine;
        await Asks(2);
        Assert.Equal(["[INFO] [Arr] Radarr history from Films can be read again"], Lines("Films")[1..]);
    }

    [Fact]
    public async Task AnotherReasonAndAFailureAfterASaveAreSaidAtOnce()
    {
        _sonarr = Refused;
        await Asks(2);
        _sonarr = Slow;
        await Asks(2);
        Assert.Equal(2, Lines("Series").Length);

        Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr.SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        await Asks(2);
        Assert.Equal(3, Lines("Series").Length);
    }

    [Fact]
    public async Task AnInstanceThatComesAndGoesFillsNoLogEither()
    {
        for (var i = 0; i < 10; i++)
        {
            _sonarr = Refused;
            await Asks();
            _sonarr = Fine;
            await Asks();
        }

        Assert.Equal(2, Lines("Series").Length);
    }

    [Fact]
    public async Task TheRequestsPageSaysOnceAMinuteThatSeerrIsAway()
    {
        _seerr.Reply = _ => IntegrationTransport.Response("Service Unavailable", 503);
        for (var i = 0; i < 5; i++) await _seerr.Downloads().GetRequests();
        Assert.Contains("503", Assert.Single(Lines("private-seerr.invalid")));
        _clock.Advance(OutageLog.Repeat);
        await _seerr.Downloads().GetRequests();
        Assert.Equal(2, Lines("private-seerr.invalid").Length);
    }
}
