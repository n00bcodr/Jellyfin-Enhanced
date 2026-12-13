using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Controllers;
using Jellyfin.Plugin.JellyfinEnhanced.Helpers.Jellyseerr;
using Microsoft.AspNetCore.Mvc;

namespace JE.Tests;

// The Seerr proxy's response cache: expiry in write order and the byte budget, through the proxied routes.
[Collection("Plugin singleton")]
public class ApiSeerrResponseCacheTests
{
    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now = DateTimeOffset.UtcNow;
        public override DateTimeOffset GetUtcNow() => Now;
    }

    // Puts a cache with the test's clock and budget behind the proxy for one test.
    private sealed class SwappedCache : IDisposable
    {
        private readonly SeerrResponseCache _previous = JellyfinEnhancedController.SeerrResponses;
        public SwappedCache(SeerrResponseCache cache) => JellyfinEnhancedController.SeerrResponses = cache;
        public void Dispose() => JellyfinEnhancedController.SeerrResponses = _previous;
    }

    private static string? Content(IActionResult result) => Assert.IsType<ContentResult>(result).Content;

    [Fact]
    public async Task ResponsesExpireAtTheTtlAndEveryExpiredOneLeavesOnTheNextRead()
    {
        var clock = new Clock();
        var cache = new SeerrResponseCache(timeProvider: clock);
        using var swap = new SwappedCache(cache);
        using var f = new ApiSeerrTests.SeerrFixture();
        f.Plugin.Plugin.Configuration.JellyseerrResponseCacheTtlMinutes = 10;
        var sequence = 0;
        f.Reply = _ => IntegrationTransport.Response(JsonSerializer.Serialize(new { sequence = ++sequence }));
        int Upstream(int id) => f.Calls.Count(c => c.Path == $"/api/v1/movie/{id}");

        var first = Content(await f.Controller.GetMovie(1));
        await f.Controller.GetMovie(2);
        await f.Controller.GetMovie(3);
        Assert.Equal(3, cache.Count);

        clock.Now += TimeSpan.FromMinutes(10) - TimeSpan.FromSeconds(1);
        Assert.Equal(first, Content(await f.Controller.GetMovie(1)));
        Assert.Equal(1, Upstream(1));

        // At exactly the TTL the response is no longer served: Seerr is asked again.
        clock.Now += TimeSpan.FromSeconds(1);
        Assert.NotEqual(first, Content(await f.Controller.GetMovie(1)));
        Assert.Equal(2, Upstream(1));
        // Movies 2 and 3 expired too and left with that request, far below the old 200-entry sweep.
        Assert.Equal(1, cache.Count);

        clock.Now += TimeSpan.FromMinutes(6);
        await f.Controller.GetMovie(4);
        clock.Now += TimeSpan.FromMinutes(5);
        // A hit stores nothing, but it still drops movie 1, which is now 11 minutes old.
        await f.Controller.GetMovie(4);
        Assert.Equal(1, Upstream(4));
        Assert.Equal(1, cache.Count);
    }

    // Holds the cache's lock (RemoveWhere runs its predicate under it) until the returned handle is disposed.
    private sealed class HeldCache : IDisposable
    {
        private readonly ManualResetEventSlim _held = new();
        private readonly ManualResetEventSlim _release = new();
        private readonly Task _holder;
        public HeldCache(SeerrResponseCache cache)
        {
            Assert.True(cache.Count > 0, "RemoveWhere only takes the lock long enough when there is an entry to visit.");
            _holder = Task.Run(() => cache.RemoveWhere(_ => { _held.Set(); _release.Wait(); return false; }));
            Assert.True(_held.Wait(TimeSpan.FromSeconds(10)));
        }
        public void Dispose()
        {
            _release.Set();
            Assert.True(_holder.Wait(TimeSpan.FromSeconds(10)));
            _held.Dispose();
            _release.Dispose();
        }
    }

    // A read waiting on the cache while an admin saves a shorter TTL must use the TTL in force when it gets the cache,
    // as the old dictionary did (it read the setting inside its lock): an entry stored after the save's clear can be
    // older than the new TTL by then, and serving it under the old TTL would show a stale answer.
    [Fact]
    public async Task AReadUsesTheTtlInForceWhenItReachesTheCacheNotWhenItStarted()
    {
        var clock = new Clock();
        var cache = new SeerrResponseCache(timeProvider: clock);
        using var swap = new SwappedCache(cache);
        using var f = new ApiSeerrTests.SeerrFixture();
        var config = f.Plugin.Plugin.Configuration;
        config.JellyseerrResponseCacheTtlMinutes = 10;
        var sequence = 0;
        f.Reply = _ => IntegrationTransport.Response(JsonSerializer.Serialize(new { sequence = ++sequence }));
        var first = Content(await f.Controller.GetMovie(1));

        Task<IActionResult> read;
        using (new HeldCache(cache))
        {
            read = Task.Run(() => f.Controller.GetMovie(1));
            // Give the read time to get as far as the cache; it cannot pass it while the lock is held.
            await Task.Delay(250);
            Assert.False(read.IsCompleted);
            config.JellyseerrResponseCacheTtlMinutes = 1;
            clock.Now += TimeSpan.FromMinutes(2);
        }

        Assert.NotEqual(first, Content(await read));
        Assert.Equal(2, f.Calls.Count(c => c.Path == "/api/v1/movie/1"));
    }

    // The write side in reverse: a write waiting on the cache while an admin saves a longer TTL must not drop entries
    // that are still fresh under it.
    [Fact]
    public async Task AWriteUsesTheTtlInForceWhenItReachesTheCacheNotWhenItStarted()
    {
        var clock = new Clock();
        var cache = new SeerrResponseCache(timeProvider: clock);
        using var swap = new SwappedCache(cache);
        using var f = new ApiSeerrTests.SeerrFixture();
        var config = f.Plugin.Plugin.Configuration;
        config.JellyseerrResponseCacheTtlMinutes = 1;
        var sequence = 0;
        using var inSeerr = new ManualResetEventSlim();
        using var answer = new ManualResetEventSlim();
        f.Reply = request =>
        {
            if (request.RequestUri!.AbsolutePath == "/api/v1/movie/2")
            {
                inSeerr.Set();
                Assert.True(answer.Wait(TimeSpan.FromSeconds(10)));
            }
            return IntegrationTransport.Response(JsonSerializer.Serialize(new { sequence = Interlocked.Increment(ref sequence) }));
        };
        var first = Content(await f.Controller.GetMovie(1));
        clock.Now += TimeSpan.FromSeconds(30);

        var write = Task.Run(() => f.Controller.GetMovie(2));
        Assert.True(inSeerr.Wait(TimeSpan.FromSeconds(10)));
        using (new HeldCache(cache))
        {
            answer.Set();
            // Give the answer time to get as far as the cache; it cannot be stored while the lock is held.
            await Task.Delay(250);
            Assert.False(write.IsCompleted);
            // Movie 1 is now 90 seconds old: past the old TTL, well inside the new one.
            config.JellyseerrResponseCacheTtlMinutes = 10;
            clock.Now += TimeSpan.FromMinutes(1);
        }

        await write;
        Assert.Equal(2, cache.Count);
        Assert.Equal(first, Content(await f.Controller.GetMovie(1)));
        Assert.Equal(1, f.Calls.Count(c => c.Path == "/api/v1/movie/1"));
    }

    [Fact]
    public async Task PastTheByteBudgetTheOldestResponsesGoFirstAndAreFetchedAgain()
    {
        // About 20 KB per entry (UTF-16 body and key plus overhead): room for two, not three.
        const long Budget = 50_000;
        var pad = new string('x', 10_000);
        var cache = new SeerrResponseCache(maxBytes: Budget);
        using var swap = new SwappedCache(cache);
        using var f = new ApiSeerrTests.SeerrFixture();
        var sequence = 0;
        f.Reply = _ => IntegrationTransport.Response(JsonSerializer.Serialize(new { sequence = ++sequence, pad }));
        int Upstream(int id) => f.Calls.Count(c => c.Path == $"/api/v1/movie/{id}");

        var one = Content(await f.Controller.GetMovie(1));
        var two = Content(await f.Controller.GetMovie(2));
        var three = Content(await f.Controller.GetMovie(3));
        Assert.Equal(2, cache.Count);
        Assert.InRange(cache.Bytes, 1, Budget);
        Assert.Equal(two, Content(await f.Controller.GetMovie(2)));
        Assert.Equal(three, Content(await f.Controller.GetMovie(3)));
        Assert.Equal(1, Upstream(2));
        Assert.Equal(1, Upstream(3));

        // The oldest went: its next read asks Seerr again, and that answer is kept in turn,
        // pushing out the next oldest.
        var oneAgain = Content(await f.Controller.GetMovie(1));
        Assert.NotEqual(one, oneAgain);
        Assert.Equal(2, Upstream(1));
        Assert.Equal(oneAgain, Content(await f.Controller.GetMovie(1)));
        Assert.Equal(three, Content(await f.Controller.GetMovie(3)));
        Assert.Equal(2, Upstream(1));
        Assert.Equal(1, Upstream(3));
        Assert.NotEqual(two, Content(await f.Controller.GetMovie(2)));
        Assert.Equal(2, Upstream(2));
        Assert.InRange(cache.Bytes, 1, Budget);
    }

    [Fact]
    public async Task ARequestStillDropsThatTitleForEveryUserAndGivesBackItsBytes()
    {
        var cache = new SeerrResponseCache();
        using var swap = new SwappedCache(cache);
        using var f = new ApiSeerrTests.SeerrFixture();
        await f.Controller.GetTvShow(101);
        await f.Controller.GetTvSeason(101, 1);
        f.SetUser(f.OtherUserId);
        await f.Controller.GetTvShow(101);
        var unrelated = cache.Bytes;
        await f.Controller.GetTvShow(1010);
        unrelated = cache.Bytes - unrelated;
        Assert.Equal(4, cache.Count);

        await f.Controller.JellyseerrRequest(JsonSerializer.Deserialize<JsonElement>("{\"mediaType\":\"tv\",\"mediaId\":101,\"seasons\":[1]}"));
        Assert.Equal(1, cache.Count);
        Assert.Equal(unrelated, cache.Bytes);
    }

    [Fact]
    public async Task ARequestAlsoDropsCachedSearchAndCollectionAnswersSoACardIsNotRedrawnAsNotRequested()
    {
        var cache = new SeerrResponseCache();
        using var swap = new SwappedCache(cache);
        using var f = new ApiSeerrTests.SeerrFixture();
        await f.Controller.JellyseerrSearch("heat");
        f.SetUser(f.OtherUserId);
        await f.Controller.JellyseerrSearch("heat");
        await f.Controller.GetTvShow(55);
        Assert.Equal(3, cache.Count);

        await f.Controller.JellyseerrRequest(JsonSerializer.Deserialize<JsonElement>("{\"mediaType\":\"movie\",\"mediaId\":7,\"is4k\":true}"));
        // Both users' search answers are gone; an unrelated title stays.
        Assert.Equal(1, cache.Count);
    }

    [Fact]
    public async Task SeerrsOwnReasonForARefusedRequestIsPassedOnAndTheWriteIsNotRetriedElsewhere()
    {
        using var f = new ApiSeerrTests.SeerrFixture();
        f.Plugin.Plugin.Configuration.JellyseerrUrls = "http://private-seerr.invalid\nhttp://second-seerr.invalid";
        f.Reply = _ => IntegrationTransport.Response("{\"message\":\"Movie Quota exceeded.\"}", 403);

        var result = await f.Controller.JellyseerrRequest(JsonSerializer.Deserialize<JsonElement>("{\"mediaType\":\"movie\",\"mediaId\":7}"));

        var status = Assert.IsType<ObjectResult>(result);
        Assert.Equal(403, status.StatusCode);
        Assert.Contains("Movie Quota exceeded.", JsonSerializer.Serialize(status.Value));
        Assert.Single(f.Calls, c => c.Method == "POST");
    }

    [Fact]
    public async Task AWriteStillReachesTheNextSeerrUrlWhenTheFirstIsAProxyChallengeOrCannotBeConnectedTo()
    {
        const string Body = "{\"mediaType\":\"movie\",\"mediaId\":7}";
        foreach (var firstUrlFails in new Func<HttpRequestMessage, HttpResponseMessage>[]
        {
            _ => IntegrationTransport.Response("<html>login</html>", 200, "text/html"),
            _ => throw new HttpRequestException(HttpRequestError.ConnectionError, "refused"),
        })
        {
            using var f = new ApiSeerrTests.SeerrFixture();
            f.Plugin.Plugin.Configuration.JellyseerrUrls = "http://private-seerr.invalid\nhttp://second-seerr.invalid";
            f.Reply = request => request.RequestUri!.Host == "private-seerr.invalid" ? firstUrlFails(request) : IntegrationTransport.Response("{\"id\":99}");

            var result = await f.Controller.JellyseerrRequest(JsonSerializer.Deserialize<JsonElement>(Body));

            Assert.Equal("{\"id\":99}", Content(result));
            Assert.Equal(2, f.Calls.Count(c => c.Method == "POST"));
        }
    }

    [Fact]
    public async Task AWriteThatTimedOutOrWasAnsweredByAProxyErrorIsNotRepeatedOnAnotherUrlOnceSeerrMayHaveSeenIt()
    {
        using var f = new ApiSeerrTests.SeerrFixture();
        f.Plugin.Plugin.Configuration.JellyseerrUrls = "http://private-seerr.invalid\nhttp://second-seerr.invalid";
        f.Reply = request => request.RequestUri!.Host == "private-seerr.invalid"
            ? throw new HttpRequestException(HttpRequestError.ResponseEnded, "reset")
            : IntegrationTransport.Response("{\"id\":99}");

        await f.Controller.JellyseerrRequest(JsonSerializer.Deserialize<JsonElement>("{\"mediaType\":\"movie\",\"mediaId\":7}"));

        Assert.Single(f.Calls, c => c.Method == "POST");
    }

    [Fact]
    public async Task ASeerrAnswerOf202MeansNothingWasRequestedAndIsNotReportedAsSuccess()
    {
        using var f = new ApiSeerrTests.SeerrFixture();
        f.Reply = _ => IntegrationTransport.Response("{\"message\":\"No seasons available to request\"}", 202);

        var result = await f.Controller.JellyseerrRequest(JsonSerializer.Deserialize<JsonElement>("{\"mediaType\":\"tv\",\"mediaId\":7,\"seasons\":[1]}"));

        var status = Assert.IsType<ObjectResult>(result);
        Assert.Equal(409, status.StatusCode);
        var body = JsonSerializer.Serialize(status.Value);
        Assert.Contains("nothing_to_request", body);
        Assert.Contains("No seasons available to request", body);
    }

    [Fact]
    public void ByteCountFollowsRewritesRemovalsAndClearsAndAnOversizedBodyIsNotKept()
    {
        var clock = new Clock();
        var cache = new SeerrResponseCache(maxBytes: 10_000, timeProvider: clock);
        static TimeSpan Ttl() => TimeSpan.FromMinutes(10);
        static long Size(string key, string body) => (key.Length + body.Length) * 2L + SeerrResponseCache.EntryOverheadBytes;
        const string Movie = "u:/api/v1/movie/1";
        const string Similar = "u:/api/v1/movie/1/similar?page=1";

        cache.Set(Movie, "{\"a\":1}", Ttl);
        cache.Set(Movie, "{\"a\":22}", Ttl);
        cache.Set(Similar, "{}", Ttl);
        Assert.Equal(2, cache.Count);
        Assert.Equal(Size(Movie, "{\"a\":22}") + Size(Similar, "{}"), cache.Bytes);
        Assert.True(cache.TryGet(Movie, Ttl, out var body));
        Assert.Equal("{\"a\":22}", body);

        // A rewrite restarts that key's TTL and moves it behind the others.
        clock.Now += TimeSpan.FromMinutes(5);
        cache.Set(Movie, "{\"a\":3}", Ttl);
        clock.Now += TimeSpan.FromMinutes(5);
        Assert.False(cache.TryGet(Similar, Ttl, out _));
        Assert.True(cache.TryGet(Movie, Ttl, out body));
        Assert.Equal("{\"a\":3}", body);
        Assert.Equal(1, cache.Count);

        Assert.Equal(1, cache.RemoveWhere(k => k.EndsWith(":/api/v1/movie/1", StringComparison.Ordinal)));
        Assert.Equal(0, cache.Count);
        Assert.Equal(0, cache.Bytes);

        // Larger than the whole budget: not kept, and the older copy of that key goes too.
        cache.Set(Movie, "{}", Ttl);
        cache.Set(Movie, new string('x', 5_000), Ttl);
        Assert.False(cache.TryGet(Movie, Ttl, out _));
        Assert.Equal(0, cache.Count);
        Assert.Equal(0, cache.Bytes);

        cache.Set(Movie, "{}", Ttl);
        cache.Set(Similar, "{}", Ttl);
        cache.Clear();
        Assert.Equal(0, cache.Count);
        Assert.Equal(0, cache.Bytes);
        Assert.False(cache.TryGet(Movie, Ttl, out _));
    }

    [Fact]
    public void AClockStepBackNeverServesAnExpiredEntryBehindAFreshOne()
    {
        var clock = new Clock();
        var cache = new SeerrResponseCache(timeProvider: clock);
        var ttl = TimeSpan.FromMinutes(10);
        TimeSpan Ttl() => ttl;
        var start = clock.Now;
        cache.Set("a", "{\"a\":1}", Ttl);
        // The wall clock steps back an hour: "b" is stored behind "a" but is the older of the two.
        clock.Now = start - TimeSpan.FromHours(1);
        cache.Set("b", "{\"b\":1}", Ttl);

        clock.Now = start - TimeSpan.FromHours(1) + ttl;
        Assert.False(cache.TryGet("b", Ttl, out _));
        // "a" is still served, as before the change (its age is negative, so it is under the TTL).
        Assert.True(cache.TryGet("a", Ttl, out _));

        clock.Now = start + ttl;
        Assert.False(cache.TryGet("a", Ttl, out _));
        cache.Set("c", "{}", Ttl);
        Assert.Equal(1, cache.Count);
    }
}
