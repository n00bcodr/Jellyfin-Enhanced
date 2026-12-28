using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using static JE.Tests.Features.Seerr.ApiSeerrTests;

namespace JE.Tests.Features.Downloads;

// What arr/requests keeps between loads: the next air times it reads from Sonarr and the title details it reads from Seerr.
[Collection("Plugin singleton")]
public class ApiRequestTitleCachesTests
{
    private const string Show = "{\"pageInfo\":{\"results\":1},\"results\":[{\"id\":1,\"type\":\"tv\",\"status\":2,\"media\":{\"tmdbId\":1433,\"tvdbId\":71663,\"status\":4},\"requestedBy\":{\"id\":27}}]}";
    private const string Film = "{\"pageInfo\":{\"results\":1},\"results\":[{\"id\":1,\"type\":\"movie\",\"status\":2,\"media\":{\"tmdbId\":603,\"status\":4},\"requestedBy\":{\"id\":27}}]}";

    private static SeerrFixture Requests(string rows, Func<HttpRequestMessage, HttpResponseMessage> other)
    {
        var f = new SeerrFixture { Reply = request => request.RequestUri!.AbsolutePath == "/api/v1/request" ? IntegrationTransport.Response(rows) : other(request) };
        f.Plugin.Plugin.Configuration.DownloadsPollIntervalSeconds = 60;
        f.Plugin.Plugin.Configuration.SonarrInstances = JsonSerializer.Serialize(new[] { new { Name = "Sonarr", Url = "http://sonarr.invalid", ApiKey = "test-secret", Enabled = true } });
        f.SetUser(f.UserId, admin: true);
        return f;
    }

    private static async Task<string?> First(SeerrFixture f, string field) => Rows(await f.NewDownloads(f.UserId, admin: true).GetRequests(), "requests")[0].GetProperty(field).GetString();

    private static int Asked(SeerrFixture f, string path) => f.Calls.Count(c => c.Path == path);

    /// <summary>The Sonarr air times on a clock the test moves; put back when the test ends.</summary>
    private sealed class AirTimeClock : IDisposable
    {
        public VirtualClock Clock { get; } = new(DateTimeOffset.UnixEpoch);
        public AirTimeClock() => SharedReads.Clock = Clock;
        public void Dispose() => SharedReads.Clock = TimeProvider.System;
    }

    // Reading the air times takes Sonarr's whole library, so it happens once in five minutes, however many people
    // poll, and again right after a settings save. Whoever asks in the second half gets the kept air times and has the
    // library read behind them, so a page that stays open never waits for it.
    [Fact]
    public async Task SonarrsLibraryIsReadOnceInFiveMinutesAndAfterASave()
    {
        using var time = new AirTimeClock();
        var airs = "2099-04-27T01:00:00Z";
        using var f = Requests(Show, request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/api/v3/series" ? "[{\"tvdbId\":71663,\"nextAiring\":\"" + airs + "\"}]" : "{\"name\":\"Show\"}"));

        Assert.Equal("2099-04-27T01:00:00Z", await First(f, "nextAirDate"));
        airs = "2099-05-04T01:00:00Z";
        time.Clock.Advance(TimeSpan.FromSeconds(149));
        Assert.Equal("2099-04-27T01:00:00Z", await First(f, "nextAirDate"));
        Assert.Equal(1, Asked(f, "/api/v3/series"));

        time.Clock.Advance(TimeSpan.FromSeconds(151));
        Assert.Equal("2099-05-04T01:00:00Z", await First(f, "nextAirDate"));
        Assert.Equal(2, Asked(f, "/api/v3/series"));

        airs = "2099-05-11T01:00:00Z";
        SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        Assert.Equal("2099-05-11T01:00:00Z", await First(f, "nextAirDate"));
    }

    // Two people loading the page at once share one read; one of them leaving does not take it from the other.
    [Fact]
    public async Task LoadsAtTheSameTimeShareOneReadOfSonarrsLibrary()
    {
        using var f = Requests(Show, request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/api/v3/series" ? "[{\"tvdbId\":71663,\"nextAiring\":\"2099-04-27T01:00:00Z\"}]" : "{\"name\":\"Show\"}"));
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        f.Hold = request => request.RequestUri!.AbsolutePath == "/api/v3/series" ? release.Task : Task.CompletedTask;

        using var leaves = new CancellationTokenSource();
        var leaver = f.NewDownloads(f.UserId, admin: true);
        leaver.HttpContext.RequestAborted = leaves.Token;
        var left = leaver.GetRequests();
        await Until.True(() => Asked(f, "/api/v3/series") == 1, "the first read of the library");
        var stays = First(f, "nextAirDate");
        await Until.True(() => Asked(f, "/api/v1/request?take=20&skip=0") == 2, "the second load");
        leaves.Cancel();
        release.SetResult();

        Assert.Equal("2099-04-27T01:00:00Z", await stays);
        await left.ContinueWith(_ => { }, TaskScheduler.Default);
        Assert.Equal(1, Asked(f, "/api/v3/series"));
    }

    // The list, Sonarr's library and the caller's region are asked for together, not one after the other: Sonarr is
    // asked while Seerr still works on the list.
    [Fact]
    public async Task SonarrsLibraryIsAskedForWhileSeerrStillWorksOnTheList()
    {
        using var f = Requests(Show, request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/api/v3/series" ? "[{\"tvdbId\":71663,\"nextAiring\":\"2099-04-27T01:00:00Z\"}]" : "{\"name\":\"Show\"}"));
        var list = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        f.Hold = request => request.RequestUri!.AbsolutePath == "/api/v1/request" ? list.Task : Task.CompletedTask;

        var load = First(f, "nextAirDate");
        await Until.True(() => Asked(f, "/api/v3/series") == 1, "Sonarr is asked before the list is there");
        list.SetResult();
        Assert.Equal("2099-04-27T01:00:00Z", await load);
    }

    // A Sonarr that could not be read has not said "nothing airs": the next load asks it again.
    [Theory]
    [InlineData(500, "{}")]
    [InlineData(200, "{\"message\":\"unexpected\"}")]
    public async Task AFailedReadOfSonarrsLibraryIsNotKept(int status, string answer)
    {
        var down = true;
        using var f = Requests(Show, request => request.RequestUri!.AbsolutePath != "/api/v3/series" ? IntegrationTransport.Response("{\"name\":\"Show\"}")
            : down ? IntegrationTransport.Response(answer, status) : IntegrationTransport.Response("[{\"tvdbId\":71663,\"nextAiring\":\"2099-04-27T01:00:00Z\"}]"));
        Assert.Null(await First(f, "nextAirDate"));
        down = false;
        Assert.Equal("2099-04-27T01:00:00Z", await First(f, "nextAirDate"));
    }

    // A title lookup under way while the settings are saved may still ask the old Seerr: what it brings is shown to
    // whoever asked before the save, but it is neither kept nor given to a load that started after it.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ATitleLookupFromBeforeASaveIsNotUsedAfterIt(bool nextLoadStartsBeforeItEnds)
    {
        var lookups = 0;
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var f = Requests(Film, _ => throw new InvalidOperationException("answered below"));
        f.ReplyAsync = async (request, _) =>
        {
            if (request.RequestUri!.AbsolutePath == "/api/v1/request") return IntegrationTransport.Response(Film);
            if (request.RequestUri.AbsolutePath == "/api/v3/series") return IntegrationTransport.Response("[]");
            var first = Interlocked.Increment(ref lookups) == 1;
            if (first) await release.Task;
            return IntegrationTransport.Response(first ? "{\"title\":\"Old\"}" : "{\"title\":\"New\"}");
        };

        var before = First(f, "title");
        await Until.True(() => Volatile.Read(ref lookups) == 1, "the first lookup");
        SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        var after = nextLoadStartsBeforeItEnds ? First(f, "title") : null;
        if (after != null) await Until.True(() => Asked(f, "/api/v1/request?take=20&skip=0") == 2, "the second load");
        release.SetResult();

        Assert.Equal("Old", await before);
        Assert.Equal("New", await (after ?? First(f, "title")));
        Assert.Equal("New", await First(f, "title"));
        Assert.Equal(2, lookups);
    }
}
