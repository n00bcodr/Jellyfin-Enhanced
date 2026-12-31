using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Microsoft.AspNetCore.Mvc;
using SeerrFixture = JE.Tests.Features.Seerr.ApiSeerrTests.SeerrFixture;

namespace JE.Tests.Features.Seerr;

/// <summary>
/// What a request dialog asks before it opens: Seerr's settings, the streaming region and what is left of the quota. Each was
/// asked of Seerr every time, by everybody. It is asked once, and again as soon as it can be another.
/// </summary>
[Collection("Plugin singleton")]
public sealed class SeerrDialogAnswersTests : IDisposable
{
    private readonly VirtualClock clock = new(new DateTimeOffset(2026, 12, 24, 12, 0, 0, TimeSpan.Zero));
    private readonly SeerrFixture f = new();
    private string settings = "{\"partialRequestsEnabled\":true,\"enableSpecialEpisodes\":false,\"streamingRegion\":\"DE\"}";
    private string? ownRegion;
    private int used = 1;
    private bool away;
    private int ownStatus = 200;
    private string failureType = "application/json";

    public SeerrDialogAnswersTests()
    {
        SharedReads.Clock = clock;
        f.Reply = request =>
        {
            if (away) return IntegrationTransport.Response("<html>away</html>", 502, "text/html");
            var path = request.RequestUri!.AbsolutePath;
            if (path == "/api/v1/settings/main") return IntegrationTransport.Response(settings);
            if (path.EndsWith("/settings/main") && ownStatus != 200) return IntegrationTransport.Response("{\"message\":\"no\"}", ownStatus, failureType);
            if (path.EndsWith("/settings/main")) return IntegrationTransport.Response(JsonSerializer.Serialize(new { username = (string?)null, streamingRegion = path.Contains("/27/") ? ownRegion : null }));
            if (path.EndsWith("/quota")) return IntegrationTransport.Response($"{{\"movie\":{{\"limit\":4,\"used\":{used},\"days\":7}},\"tv\":null}}");
            return IntegrationTransport.Response("{\"id\":99,\"results\":[]}");
        };
    }

    public void Dispose()
    {
        f.Dispose();
        SharedReads.Clock = TimeProvider.System;
    }

    private int Asked(string path) => f.Calls.Count(call => call.Path.Split('?')[0] == path);

    private static JsonElement Json(IActionResult result) => JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value);

    private async Task<bool> Partial() => Json(await f.Controller.GetJellyseerrPartialRequestsSetting()).GetProperty("partialRequestsEnabled").GetBoolean();

    private static async Task<string?> Region(Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.JeSeerrController controller) => Json(await controller.GetSeerrStreamingRegion()).GetProperty("region").GetString();

    private async Task<int> Used() => JsonSerializer.Deserialize<JsonElement>(Assert.IsType<ContentResult>(await f.Controller.GetJellyseerrQuota()).Content!).GetProperty("movie").GetProperty("used").GetInt32();

    [Fact]
    public async Task SeerrsSettingsAreAskedForOnceForEverybodyAndEveryDialog()
    {
        for (var i = 0; i < 3; i++) Assert.True(await Partial());
        Assert.Equal("DE", await Region(f.Controller));
        Assert.Equal("DE", await Region(f.NewController(f.OtherUserId)));
        Assert.Equal("DE", await Region(f.Controller));

        Assert.Equal(3, Asked("/api/v1/settings/main")); // once for all dialogs, and once beside each person's own region
        // Everybody's own region is their own question, and asked once too.
        Assert.Equal((1, 1), (Asked("/api/v1/user/27/settings/main"), Asked("/api/v1/user/38/settings/main")));
    }

    /// <summary>
    /// The settings kept for the dialogs are no answer about a region: it would be kept for its own whole time on top of
    /// theirs, and with Seerr away the server's region would stand in for the one picked in Elsewhere.
    /// </summary>
    [Fact]
    public async Task ARegionIsNotMadeFromSettingsReadBefore()
    {
        Assert.True(await Partial());
        settings = settings.Replace("DE", "AT");
        clock.Advance(SeerrCaches.GetResponseCacheTtl() * 0.4);
        Assert.Equal("AT", await Region(f.Controller));

        away = true;
        Assert.True(await Partial());
        Assert.Null(await Region(f.NewController(f.OtherUserId)));
    }

    [Fact]
    public async Task OnesOwnRegionIsNobodyElses()
    {
        ownRegion = "FR";
        Assert.Equal("FR", await Region(f.Controller));
        Assert.Equal("DE", await Region(f.NewController(f.OtherUserId)));
        Assert.Equal("FR", await Region(f.Controller));
    }

    [Fact]
    public async Task SettingsChangedInSeerrAreKnownWhenTheTimeOfItsAnswersIsOverAndOnesSavedInJeAtOnce()
    {
        Assert.True(await Partial());
        Assert.Equal("DE", await Region(f.Controller));
        settings = "{\"partialRequestsEnabled\":false,\"streamingRegion\":\"AT\"}";
        clock.Advance(SeerrCaches.GetResponseCacheTtl());
        Assert.False(await Partial());
        Assert.Equal("AT", await Region(f.Controller));

        settings = "{\"partialRequestsEnabled\":true,\"streamingRegion\":\"CH\"}";
        SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        Assert.True(await Partial());
        Assert.Equal("CH", await Region(f.Controller));
    }

    [Fact]
    public async Task WhatSeerrDidNotSayIsNotKeptAndWhatItSaidOutlivesAnOutage()
    {
        away = true;
        Assert.Equal(503, ApiSeerrTests.Status(await f.Controller.GetJellyseerrPartialRequestsSetting()));
        Assert.Null(await Region(f.Controller));

        away = false;
        ownRegion = "FR";
        Assert.True(await Partial());
        Assert.Equal("FR", await Region(f.Controller));

        // Past half their time both are asked for again behind the caller; what comes back then says nothing.
        away = true;
        clock.Advance(SeerrCaches.GetResponseCacheTtl() * 0.6);
        int Failures() => Directory.GetFiles(f.Plugin.Core.Root, "JellyfinEnhanced_*.log").SelectMany(File.ReadAllLines).Count(line => line.Contains("Could not read the Seerr streaming region"));
        var before = Failures();
        Assert.True(await Partial());
        Assert.Equal("FR", await Region(f.Controller));
        // The region is given up last, after Seerr's own settings did not come either.
        await Until.True(() => Failures() > before, "both to be asked for again in vain");
        clock.Advance(SeerrCaches.GetResponseCacheTtl() * 0.3);
        Assert.True(await Partial());
        Assert.Equal("FR", await Region(f.Controller));
    }

    [Fact]
    public async Task AProxysMessageWithStatus200IsNotSeerrsSettings()
    {
        var real = settings;
        settings = "{\"message\":\"Login required\"}";
        Assert.Equal(503, ApiSeerrTests.Status(await f.Controller.GetJellyseerrPartialRequestsSetting()));
        Assert.Null(await Region(f.Controller));

        settings = real;
        Assert.True(await Partial());
        Assert.Equal("DE", await Region(f.Controller));
    }

    /// <summary>
    /// Seerr fails at the question about somebody's own region and answers the next one. They get the server's region for this
    /// one answer; it is not kept as theirs, and does not take the place of theirs that is.
    /// </summary>
    [Fact]
    public async Task ARegionSeerrDidNotSayIsNotKeptAsOnesOwn()
    {
        ownRegion = "FR";
        // A proxy in front of a Seerr that is not there says "404 page not found", or its own message as a success: nothing about the account.
        foreach (var (status, type) in new[] { (404, "text/plain"), (500, "application/json"), (203, "application/json") })
        {
            SeerrCaches.ClearAllSeerrCachesOnConfigChange();
            (ownStatus, failureType) = (status, type);
            Assert.Equal("DE", await Region(f.Controller));
            ownStatus = 200;
            Assert.Equal("FR", await Region(f.Controller));
        }

        // Asked for again behind the caller, past half its time.
        ownStatus = 500;
        clock.Advance(SeerrCaches.GetResponseCacheTtl() * 0.6);
        var (own, all) = (Asked("/api/v1/user/27/settings/main"), Asked("/api/v1/settings/main"));
        Assert.Equal("FR", await Region(f.Controller));
        await Until.True(() => Asked("/api/v1/user/27/settings/main") > own && Asked("/api/v1/settings/main") > all, "the region to be asked for again");
        clock.Advance(SeerrCaches.GetResponseCacheTtl() * 0.3);
        // As Seerr did not say, this call asks once more, and that question must not come late: the ones below are counted. A call
        // while the question before is at its end asks nothing. So one is held until it is there, and shared by all calls until then.
        (own, all) = (Asked("/api/v1/user/27/settings/main"), Asked("/api/v1/settings/main"));
        var held = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        f.Hold = request => request.RequestUri!.AbsolutePath == "/api/v1/user/27/settings/main" ? held.Task : Task.CompletedTask;
        Assert.Equal("FR", await Region(f.Controller));
        await Until.True(() => Region(f.Controller).Result == "FR" && Asked("/api/v1/user/27/settings/main") > own, "the region to be asked for once more");
        held.SetResult();
        await Until.True(() => Asked("/api/v1/settings/main") > all, "that question to come to its end");

        // An account Seerr does not have has none of its own: that is an answer.
        ownStatus = 404;
        SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        Assert.Equal("DE", await Region(f.Controller));
        own = Asked("/api/v1/user/27/settings/main");
        Assert.Equal("DE", await Region(f.Controller));
        Assert.Equal(own, Asked("/api/v1/user/27/settings/main"));
    }

    [Fact]
    public async Task WithTheSeerrCacheSwitchedOffEveryDialogAsks()
    {
        f.Plugin.Plugin.Configuration.JellyseerrDisableCache = true;
        for (var i = 0; i < 2; i++)
        {
            Assert.True(await Partial());
            Assert.Equal(1, await Used());
        }

        Assert.Equal((2, 2), (Asked("/api/v1/settings/main"), Asked("/api/v1/user/27/quota")));
    }

    [Fact]
    public async Task AQuotaIsWorkedOutOnceAMinuteForEachUser()
    {
        Assert.Equal(1, await Used());
        var questions = f.Calls.Count;
        used = 2;
        Assert.Equal(1, await Used());
        Assert.Equal(questions, f.Calls.Count);

        // The other account has its own.
        f.SetUser(f.OtherUserId);
        Assert.Equal(2, await Used());
        Assert.Equal(1, Asked("/api/v1/user/38/quota"));

        f.SetUser(f.UserId);
        clock.Advance(TimeSpan.FromMinutes(1));
        Assert.Equal(2, await Used());
    }

    [Fact]
    public async Task ARequestIsCountedInTheQuotaAtOnce()
    {
        Assert.Equal(1, await Used());
        used = 2;
        await f.Controller.JellyseerrRequest(JsonSerializer.Deserialize<JsonElement>("{\"mediaType\":\"movie\",\"mediaId\":603}"));
        Assert.Equal(2, await Used());
    }

    [Fact]
    public async Task AQuotaSeerrDidNotGiveIsAskedForAgain()
    {
        away = true;
        Assert.Equal(502, ApiSeerrTests.Status(await f.Controller.GetJellyseerrQuota()));
        away = false;
        Assert.Equal(1, await Used());
    }

    [Fact]
    public async Task WithSeerrSwitchedOffNoKeptQuotaIsGiven()
    {
        Assert.Equal(1, await Used());
        f.Plugin.Plugin.Configuration.JellyseerrEnabled = false;
        Assert.Equal(503, ApiSeerrTests.Status(await f.Controller.GetJellyseerrQuota()));
    }
}
