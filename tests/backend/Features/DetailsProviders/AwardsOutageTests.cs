using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Microsoft.AspNetCore.Mvc;

namespace JE.Tests.Features.DetailsProviders;

/// <summary>
/// While Wikidata is down or asks to be left alone, a details page is answered at once with the awards on record, and
/// only the awards tag refresh waits. No answer on record is lost.
/// </summary>
[Collection("Plugin singleton")]
public class AwardsOutageTests
{
    private const string Oscar = "{\"results\":{\"bindings\":[{\"awardLabel\":{\"value\":\"Academy Award for Best Picture\"},\"result\":{\"value\":\"Won\"},\"year\":{\"value\":\"2020\"}}]}}";
    private static readonly DateTimeOffset Start = new(2026, 12, 15, 12, 0, 0, TimeSpan.Zero);

    private sealed class Lab : IDisposable
    {
        public ApiPluginFixture Plugin { get; } = new();
        public VirtualClock Clock { get; } = new(Start);
        public int Status { get; set; } = 200;
        public bool Unreachable { get; set; }
        public TimeSpan? RetryAfter { get; set; }
        public int Calls => transport.Calls;
        public AwardTagsService Tags { get; }
        private readonly IntegrationTransport transport;
        private readonly WikidataAwardsService service;
        private readonly MdblistService mdblist;
        private readonly JeDetailsProvidersController controller;

        public Lab(params (string Key, int AgeDays)[] stored)
        {
            Plugin.Plugin.Configuration.ShowAwards = true;
            Directory.CreateDirectory(Plugin.Core.ConfigRoot);
            File.WriteAllText(CacheFile, JsonSerializer.Serialize(new AwardsCacheDiskFormat
            {
                SchemaVersion = 1,
                Items = stored.ToDictionary(s => s.Key, s => new AwardsCacheEntry
                {
                    Found = true, Confirmed = true, Wins = 1, FetchedAtUnixMs = Start.AddDays(-s.AgeDays).ToUnixTimeMilliseconds(),
                    Awards = [new() { Name = "Academy Award for Best Picture", Result = "Won", Year = 2020 }],
                }),
            }));
            transport = new IntegrationTransport((_, _) =>
            {
                if (Unreachable) throw new HttpRequestException("Connection refused (query.wikidata.org:443)");
                var response = IntegrationTransport.Response(Status == 200 ? Oscar : "{}", Status);
                if (RetryAfter is { } wait) response.Headers.RetryAfter = new(wait);
                return Task.FromResult(response);
            });
            service = new WikidataAwardsService(transport, Plugin.Core.Paths.Object, Plugin.Core.Logger) { Clock = Clock };
            mdblist = new MdblistService(transport, Plugin.Core.Paths.Object, Plugin.Core.Logger);
            Tags = new AwardTagsService(Plugin.Core.Paths.Object, mdblist, service, Plugin.Core.Logger);
            controller = (JeDetailsProvidersController)ApiAssetTests.Controller(typeof(JeDetailsProvidersController), Plugin.Core, service);
        }

        private string CacheFile => Path.Combine(Plugin.Core.ConfigRoot, "awards.json");

        /// <summary>The page's answer; fails when the request is still open although nobody moved the clock.</summary>
        public JsonElement Page(int tmdbId)
        {
            var request = controller.GetAwards("movie", tmdbId.ToString(), default);
            Assert.True(request.IsCompleted, "the page's request waits for Wikidata's pause to end");
            return JsonSerializer.Deserialize<JsonElement>(JsonSerializer.Serialize(Assert.IsType<OkObjectResult>(request.Result).Value));
        }

        /// <summary>How many lines of the plugin log hold <paramref name="text"/>.</summary>
        public int Logged(string text) => Directory.GetFiles(Plugin.Core.Paths.Object.LogDirectoryPath, "JellyfinEnhanced_*.log")
            .SelectMany(File.ReadAllLines).Count(line => line.Contains(text, StringComparison.Ordinal));

        public Dictionary<string, AwardsCacheEntry> Saved()
        {
            service.Dispose();
            return JsonSerializer.Deserialize<AwardsCacheDiskFormat>(File.ReadAllText(CacheFile))!.Items;
        }

        public void Dispose() { service.Dispose(); mdblist.Dispose(); transport.Dispose(); Plugin.Dispose(); }
    }

    [Fact]
    public void AFailedRefreshKeepsTheAwardsOfThisAndOtherTitlesAndIsTriedAgainAnHourLater()
    {
        using var lab = new Lab(("movie-1", 181), ("movie-2", 200)) { Status = 502 };

        Assert.True(lab.Page(1).GetProperty("Found").GetBoolean());
        Assert.True(lab.Page(1).GetProperty("Found").GetBoolean());
        Assert.Equal(1, lab.Calls);

        lab.Status = 200;
        lab.Clock.Advance(TimeSpan.FromMinutes(61));
        Assert.Equal(lab.Clock.GetUtcNow().ToUnixTimeMilliseconds(), lab.Page(1).GetProperty("FetchedAtUnixMs").GetInt64());
        Assert.Equal(2, lab.Calls);
        Assert.Single(lab.Saved()["movie-2"].Awards);
    }

    [Fact]
    public void WhileWikidataAsksToWaitPagesAreAnsweredAtOnceFromWhatIsOnRecord()
    {
        using var lab = new Lab(("movie-2", 200)) { Status = 429, RetryAfter = TimeSpan.FromMinutes(30) };
        lab.Page(1);
        lab.Status = 200;

        Assert.True(lab.Page(2).GetProperty("Found").GetBoolean());
        var unknown = lab.Page(3);
        Assert.False(unknown.GetProperty("Found").GetBoolean());
        Assert.False(unknown.GetProperty("Confirmed").GetBoolean());
        Assert.Equal(1, lab.Calls);

        // The answer given meanwhile was not a lookup, so the title is looked up as soon as the pause is over.
        lab.Clock.Advance(TimeSpan.FromMinutes(30));
        Assert.True(lab.Page(3).GetProperty("Found").GetBoolean());
    }

    [Fact]
    public void APauseLastsAnHourAtMost()
    {
        using var lab = new Lab { Status = 503, RetryAfter = TimeSpan.FromDays(300) };
        lab.Page(1);
        lab.Status = 200;
        lab.Clock.Advance(TimeSpan.FromHours(1));
        Assert.True(lab.Page(2).GetProperty("Found").GetBoolean());
    }

    [Fact]
    public async Task TheTagRefreshWaitsThePauseOutWithoutHoldingUpAPageOfTheSameTitle()
    {
        using var lab = new Lab { Status = 429, RetryAfter = TimeSpan.FromMinutes(30) };
        lab.Page(1);
        lab.Status = 200;
        var config = new PluginConfiguration { AwardsTagsEnabled = true, AwardsTagsOscar = true };

        var refresh = lab.Tags.RefreshAsync([("movie", "2")], config, null, default);
        await lab.Clock.Waiting();
        Assert.False(refresh.IsCompleted);
        Assert.False(lab.Page(2).GetProperty("Confirmed").GetBoolean());

        lab.Clock.Advance(TimeSpan.FromMinutes(30));
        await refresh.WaitAsync(Until.Hang);
        Assert.True(lab.Tags.GetCached("movie", "2", config)!.OscarWinner);
    }

    [Theory]
    [InlineData(true, 200)][InlineData(false, 502)]
    public async Task AWikidataThatCannotBeReachedIsAskedOnceAMinuteAndReportedOnce(bool unreachable, int status)
    {
        using var lab = new Lab { Unreachable = unreachable, Status = status };
        var config = new PluginConfiguration { AwardsTagsEnabled = true, AwardsTagsOscar = true };

        var refresh = lab.Tags.RefreshAsync(Enumerable.Range(1, 5).Select(id => ("movie", id.ToString())), config, null, default);
        await lab.Clock.Waiting();
        Assert.Equal(1, lab.Calls);
        lab.Clock.Advance(TimeSpan.FromMinutes(1));
        await lab.Clock.Waiting();
        Assert.Equal(2, lab.Calls);
        Assert.Equal(0, lab.Logged("[WARN]")); // not an outage yet
        lab.Clock.Advance(TimeSpan.FromMinutes(1));
        await lab.Clock.Waiting();
        Assert.Equal(3, lab.Calls);
        Assert.Equal(1, lab.Logged("[WARN]"));

        // Back again: the rest is looked up at the usual pace.
        lab.Unreachable = false;
        lab.Status = 200;
        while (!refresh.IsCompleted)
        {
            await Until.True(() => refresh.IsCompleted || lab.Clock.Due.Length > 0, "the refresh goes on");
            lab.Clock.Advance(TimeSpan.FromMinutes(1));
        }

        await refresh;
        Assert.Equal(5, lab.Calls);
        Assert.True(lab.Tags.GetCached("movie", "5", config)!.OscarWinner);
        Assert.Equal((1, 1), (lab.Logged("[WARN]"), lab.Logged("[INFO] [Awards] Wikidata answers again")));
        Assert.Equal(1, lab.Logged("[INFO] [AwardTags] Refreshed 5 titles. Wikidata was asked for 5 of them and did not answer for 3,"));
    }

    [Fact]
    public async Task AFailureNowAndThenIsNoWarning()
    {
        using var lab = new Lab();
        var config = new PluginConfiguration { AwardsTagsEnabled = true, AwardsTagsOscar = true };
        void Answer() => lab.Status = lab.Calls % 3 == 2 ? 200 : 502; // two in a row fail, the third is answered
        Answer();
        var refresh = lab.Tags.RefreshAsync(Enumerable.Range(1, 9).Select(id => ("movie", $"{id}")), config, null, default);
        while (await Task.WhenAny(refresh, lab.Clock.Waiting()) != refresh)
        {
            Answer();
            lab.Clock.Advance(TimeSpan.FromSeconds(1));
        }

        await refresh;
        Assert.Equal((0, 0, 6), (lab.Logged("[WARN]"), lab.Logged("answers again"), lab.Logged("[DEBUG] [Awards] Wikidata query failed (502)")));
    }

    [Theory]
    [InlineData(int.MaxValue, 10)] // no way to the internet: ten questions, not one for each title of the library
    [InlineData(9, 40)] // every tenth is answered: a busy service, all are asked for
    public async Task TheTagRefreshStopsAskingAServiceThatIsOutOfReach(int failuresInARow, int asked)
    {
        using var lab = new Lab();
        var config = new PluginConfiguration { AwardsTagsEnabled = true, AwardsTagsOscar = true };
        void Answer() => lab.Status = lab.Calls % ((long)failuresInARow + 1) == failuresInARow ? 200 : 502;
        Answer();

        var refresh = lab.Tags.RefreshAsync(Enumerable.Range(1, 40).Select(id => ("movie", $"{id}")), config, null, default);
        while (await Task.WhenAny(refresh, lab.Clock.Waiting()) != refresh)
        {
            Answer();
            lab.Clock.Advance(TimeSpan.FromSeconds(1));
        }

        await refresh;
        Assert.Equal(asked, lab.Calls);
        // The page of a title that was not asked for still looks it up.
        lab.Status = 200;
        lab.Clock.Advance(TimeSpan.FromMinutes(1)); // the pause after a failure
        Assert.True(lab.Page(1000).GetProperty("Found").GetBoolean());
    }

    // The ribbons are switched on while there is no way to Wikidata. What was on record for more than half a year is asked for
    // anew, but until somebody answers it is what is known: of every film, not only of the first ten.
    [Fact]
    public async Task AwardsThatWereOnRecordForLongStayOnThePostersWhenTheServiceIsOutOfReach()
    {
        using var lab = new Lab([.. Enumerable.Range(1, 40).Select(id => ($"movie-{id}", 200))]) { Status = 502 };
        var config = new PluginConfiguration { AwardsTagsEnabled = true, AwardsTagsOscar = true };
        async Task Refresh()
        {
            var refresh = lab.Tags.RefreshAsync(Enumerable.Range(1, 40).Select(id => ("movie", $"{id}")), config, null, default);
            while (await Task.WhenAny(refresh, lab.Clock.Waiting()) != refresh) lab.Clock.Advance(TimeSpan.FromSeconds(1));
            await refresh;
        }

        await Refresh();
        Assert.Equal(10, lab.Calls);
        Assert.All(Enumerable.Range(1, 40), id => Assert.True(lab.Tags.GetCached("movie", $"{id}", config)?.OscarWinner, $"film {id}"));
    }
}
