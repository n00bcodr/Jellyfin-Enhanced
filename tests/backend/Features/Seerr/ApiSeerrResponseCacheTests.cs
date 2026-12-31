using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;

namespace JE.Tests.Features.Seerr;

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
        private readonly SeerrResponseCache _previous = SeerrCaches.SeerrResponses;
        public SwappedCache(SeerrResponseCache cache) => SeerrCaches.SeerrResponses = cache;
        public void Dispose() => SeerrCaches.SeerrResponses = _previous;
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
        f.Reply = _ => IntegrationTransport.Response(JsonSerializer.Serialize(new { id = 1, sequence = ++sequence }));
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

    // A request on a thread of its own, so a test can see when it waits for a lock.
    private static Task<IActionResult> OnThread(Func<Task<IActionResult>> request, out Thread thread)
        => Until.OnThread(() => request().GetAwaiter().GetResult(), out thread);

    // Holds the cache's lock (a read asks for the TTL under it) until the returned handle is disposed.
    private sealed class HeldCache : IDisposable
    {
        private readonly ManualResetEventSlim _held = new();
        private readonly ManualResetEventSlim _release = new();
        private readonly Task _holder;
        public HeldCache(SeerrResponseCache cache)
        {
            _holder = Task.Run(() => cache.TryGet("held", () => { _held.Set(); _release.Wait(); return TimeSpan.MaxValue; }, out _));
            Assert.True(_held.Wait(Until.Hang));
        }
        public void Dispose()
        {
            _release.Set();
            Assert.True(_holder.Wait(Until.Hang));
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
        f.Reply = _ => IntegrationTransport.Response(JsonSerializer.Serialize(new { id = 1, sequence = ++sequence }));
        var first = Content(await f.Controller.GetMovie(1));

        // The read notes the cache's clears, then looks its user up: held there, it next meets the cache for its answer.
        using var inLookup = new ManualResetEventSlim();
        using var goOn = new ManualResetEventSlim();
        using var lookedUp = new ManualResetEventSlim();
        f.OnUserList = () => { inLookup.Set(); Assert.True(goOn.Wait(Until.Hang)); lookedUp.Set(); };
        SeerrCaches.ClearUserCaches();
        var read = OnThread(() => f.Controller.GetMovie(1), out var reading);
        Assert.True(inLookup.Wait(Until.Hang));
        using (new HeldCache(cache))
        {
            goOn.Set();
            Assert.True(lookedUp.Wait(Until.Hang));
            // It gets as far as the cache and cannot pass it while the lock is held.
            Until.BlockedOrEnded(reading);
            Assert.False(read.IsCompleted);
            config.JellyseerrResponseCacheTtlMinutes = 1;
            clock.Now += TimeSpan.FromMinutes(2);
        }

        Assert.NotEqual(first, Content(await read));
        Assert.Equal(2, f.Calls.Count(c => c.Path == "/api/v1/movie/1"));
    }

    // What was on its way when a title was requested is from before the request: who waits for it asks again, at once.
    [Fact]
    public async Task ARequestEndsTheWaitingForAnAnswerFromBeforeIt()
    {
        using var f = new ApiSeerrTests.SeerrFixture();
        var asked = 0;
        var before = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        f.Hold = request => request.RequestUri!.AbsolutePath == "/api/v1/movie/5" && Interlocked.Increment(ref asked) == 1 ? before.Task : Task.CompletedTask;
        await f.KnowsDatabase();
        var first = f.NewController(f.UserId).GetMovie(5);
        var waiting = f.NewController(f.UserId).GetMovie(5);
        try
        {
            Assert.Equal(1, asked);
            await f.NewController(f.UserId).JellyseerrRequest(JsonSerializer.SerializeToElement(new { mediaType = "movie", mediaId = 5 }));
            Assert.IsType<ContentResult>(await waiting.WaitAsync(Until.Hang));
            Assert.False(first.IsCompleted);
            Assert.Equal(2, asked);
        }
        finally { before.SetResult(); }
        await first;
    }

    // What a list on its way holds is not known yet: nobody goes on waiting for it, although a stored one without the title stays.
    [Fact]
    public void NobodyWaitsForAListFromBeforeADecision()
    {
        const string Stored = "u:/api/v1/discover/tv", Coming = "u:/api/v1/discover/movies";
        var cache = new SeerrResponseCache();
        cache.Set(Stored, "{}", () => TimeSpan.FromMinutes(5));
        Assert.Null(cache.JoinOrLead(Coming, cache.Clears, out var lead));
        using (lead)
        {
            var waiting = cache.JoinOrLead(Coming, cache.Clears, out _);
            Assert.False(waiting!.IsCompleted);
            Assert.Equal(0, cache.RemoveWhere(_ => true, stays: (_, _) => true));
            Assert.True(waiting.IsCompleted);
            Assert.True(cache.TryGet(Stored, () => TimeSpan.FromMinutes(5), out _));
        }
    }

    // A page opened in two tabs, or two rows with the same feed: one read of Seerr serves them all. Each user has their own.
    [Fact]
    public async Task TheSameReadByOneUserAtTheSameTimeGoesToSeerrOnce()
    {
        using var f = new ApiSeerrTests.SeerrFixture();
        var answer = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        f.Reply = _ => IntegrationTransport.Response("{\"results\":[]}");
        f.Hold = _ => answer.Task;
        var readers = Enumerable.Range(0, 8).Select(_ => f.NewController(f.UserId).JellyseerrSearch("film")).ToList();
        var other = f.NewController(f.OtherUserId).JellyseerrSearch("film");
        answer.SetResult();

        Assert.All(await Task.WhenAll(readers), read => Assert.Equal("{\"results\":[]}", Content(read)));
        Assert.Equal("{\"results\":[]}", Content(await other));
        Assert.Equal(["27", "38"], f.Calls.Where(c => c.Path.StartsWith("/api/v1/search", StringComparison.Ordinal)).Select(c => c.User).Order());
    }

    // The first reader's answer comes while the second one still asks which database Seerr has: that one had looked for an answer
    // before it was there, and finds nobody to wait for any more.
    [Fact]
    public async Task AReadThatComesTooLateToWaitTakesTheAnswerThatIsThereByNow()
    {
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        SeerrDatabases.Clock = clock;
        try
        {
            using var f = new ApiSeerrTests.SeerrFixture();
            await f.KnowsDatabase();
            var answer = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            f.Hold = _ => answer.Task;
            var first = f.NewController(f.UserId).GetMovie(1);
            int Asked() => f.Calls.Count(c => c.Path == "/api/v1/movie/1");
            await Until.True(() => Asked() == 1, "the first reader asks Seerr");

            using var looks = new ManualResetEventSlim();
            using var goOn = new ManualResetEventSlim();
            var database = f.Transport.SeerrDatabase!;
            f.Transport.SeerrDatabase = () => { looks.Set(); Assert.True(goOn.Wait(Until.Hang)); return database(); };
            clock.Advance(SeerrDatabases.GoodFor);
            var second = f.NewController(f.UserId).GetMovie(1);
            Assert.True(looks.Wait(Until.Hang));
            answer.SetResult();
            var said = Content(await first);
            goOn.Set();

            Assert.Equal(said, Content(await second));
            Assert.Equal(1, Asked());
        }
        finally { SeerrDatabases.Clock = TimeProvider.System; }
    }

    // The reader that went to Seerr gives up (its page was left), or gets an error: the one that waited asks for itself.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task AReadThatWaitedForOneThatCameToNothingAsksSeerrItself(bool left)
    {
        using var f = new ApiSeerrTests.SeerrFixture();
        var asked = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var refused = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var calls = 0;
        f.ReplyAsync = async (_, ct) =>
        {
            if (Interlocked.Increment(ref calls) > 1) return IntegrationTransport.Response("{\"id\":2}");
            asked.TrySetResult();
            await refused.Task.WaitAsync(ct);
            return IntegrationTransport.Response("{\"message\":\"no\"}", 404);
        };
        using var page = new CancellationTokenSource();
        var leader = f.NewController(f.UserId);
        leader.HttpContext.RequestAborted = page.Token;
        var first = leader.GetMovie(1);
        await asked.Task.WaitAsync(Until.Hang);
        var second = f.NewController(f.UserId).GetMovie(1);
        Assert.False(second.IsCompleted);
        if (left) page.Cancel();
        else refused.SetResult();

        Assert.Equal("{\"id\":2}", Content(await second.WaitAsync(Until.Hang)));
        Assert.Equal(left ? 499 : 404, ((Microsoft.AspNetCore.Mvc.Infrastructure.IStatusCodeActionResult)await first).StatusCode);
        Assert.Equal(2, calls);
        // Nobody waits for a read that has ended.
        Assert.Equal("{\"id\":2}", Content(await f.NewController(f.UserId).GetMovie(1)));
    }

    // A reader that waits for another's read may leave, too: it ends at once, and the other's answer is kept.
    [Fact]
    public async Task AReadThatWaitsEndsWhenItsPageIsLeft()
    {
        using var f = new ApiSeerrTests.SeerrFixture();
        var answer = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        f.Hold = _ => answer.Task;
        await f.KnowsDatabase();
        var first = f.NewController(f.UserId).GetMovie(1);
        using var page = new CancellationTokenSource();
        var waiting = f.NewController(f.UserId);
        waiting.HttpContext.RequestAborted = page.Token;
        var second = waiting.GetMovie(1);
        page.Cancel();
        Assert.Equal(499, Assert.IsType<StatusCodeResult>(await second.WaitAsync(Until.Hang)).StatusCode);
        answer.SetResult();
        Assert.Equal("{\"id\":99}", Content(await first));
        Assert.Equal("{\"id\":99}", Content(await f.NewController(f.UserId).GetMovie(1)));
        Assert.Equal(1, f.Calls.Count(c => c.Path == "/api/v1/movie/1"));
    }

    // A configuration save can move JE to another Seerr server: an answer the old one was still sending when the save
    // cleared the cache goes to the caller who asked, and is not kept for the requests after the save.
    [Fact]
    public async Task AnAnswerAskedForBeforeAConfigurationSaveIsNotKeptAfterIt()
    {
        using var f = new ApiSeerrTests.SeerrFixture();
        var asked = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var answer = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var sequence = 0;
        f.Reply = _ => IntegrationTransport.Response(JsonSerializer.Serialize(new { id = 1, sequence = Interlocked.Increment(ref sequence) }));
        f.Hold = request =>
        {
            if (request.RequestUri!.AbsolutePath != "/api/v1/movie/1") return Task.CompletedTask;
            asked.TrySetResult();
            return answer.Task;
        };
        var before = f.Controller.GetMovie(1);
        await asked.Task.WaitAsync(Until.Hang);
        SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        answer.SetResult();
        var old = Content(await before);

        Assert.NotEqual(old, Content(await f.NewController(f.UserId).GetMovie(1)));
        Assert.Equal(2, f.Calls.Count(c => c.Path == "/api/v1/movie/1"));
    }

    // A request changes what Seerr says about its title: an answer Seerr was still sending when the request dropped the
    // title's kept answers goes to the caller who asked, and is not kept for the reads after the request.
    [Fact]
    public async Task AnAnswerAskedForBeforeARequestIsNotKeptAfterIt()
    {
        using var f = new ApiSeerrTests.SeerrFixture();
        var asked = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var answer = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var requested = false;
        f.ReplyAsync = async (request, _) =>
        {
            if (request.Method == HttpMethod.Post)
            {
                requested = true;
                return IntegrationTransport.Response("{\"id\":5}", 201);
            }
            var body = JsonSerializer.Serialize(new { id = 603, requested });
            asked.TrySetResult();
            await answer.Task;
            return IntegrationTransport.Response(body);
        };
        var before = f.Controller.GetMovie(603);
        await asked.Task.WaitAsync(Until.Hang);
        Assert.IsType<ContentResult>(await f.NewController(f.UserId).JellyseerrRequest(JsonSerializer.Deserialize<JsonElement>("{\"mediaType\":\"movie\",\"mediaId\":603}")));
        answer.SetResult();
        Assert.Equal("{\"id\":603,\"requested\":false}", Content(await before));

        Assert.Equal("{\"id\":603,\"requested\":true}", Content(await f.NewController(f.UserId).GetMovie(603)));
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
        using var answered = new ManualResetEventSlim();
        f.Reply = request =>
        {
            if (request.RequestUri!.AbsolutePath == "/api/v1/movie/2")
            {
                inSeerr.Set();
                Assert.True(answer.Wait(Until.Hang));
                answered.Set();
            }
            return IntegrationTransport.Response(JsonSerializer.Serialize(new { id = 1, sequence = Interlocked.Increment(ref sequence) }));
        };
        var first = Content(await f.Controller.GetMovie(1));
        clock.Now += TimeSpan.FromSeconds(30);

        var write = OnThread(() => f.Controller.GetMovie(2), out var writing);
        Assert.True(inSeerr.Wait(Until.Hang));
        using (new HeldCache(cache))
        {
            answer.Set();
            Assert.True(answered.Wait(Until.Hang));
            // The answer gets as far as the cache and cannot be stored while the lock is held.
            Until.BlockedOrEnded(writing);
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
        f.Reply = _ => IntegrationTransport.Response(JsonSerializer.Serialize(new { id = 1, sequence = ++sequence, pad }));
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

    // Only a list with the title can say something about it that the request changed. All the others stayed gone for everybody
    // after each request of anybody, also what a page is opened with before Seerr has answered.
    [Fact]
    public async Task ARequestDropsTheListsThatHaveTheTitleAndNoOthers()
    {
        var clock = new Clock();
        var cache = new SeerrResponseCache(timeProvider: clock);
        using var swap = new SwappedCache(cache);
        using var f = new ApiSeerrTests.SeerrFixture();
        f.Plugin.Plugin.Configuration.JellyseerrResponseCacheTtlMinutes = 10;
        f.Reply = request => IntegrationTransport.Response(request.Method == HttpMethod.Post ? "{\"id\":5}"
            : request.RequestUri!.PathAndQuery.Contains("trending", StringComparison.Ordinal) ? "{\"results\":[{\"id\":7},{\"id\":603,\"title\":\"It\"}]}"
            : "{\"results\":[{\"id\":6031,\"title\":\"1603 or 2603\"},{\"id\":1603}]}");
        async Task Open(Guid user)
        {
            await f.NewController(user).DiscoverTrending(1);
            await f.NewController(user).DiscoverMovies(1);
            await f.NewController(user).JellyseerrSearch("film");
        }

        await Open(f.UserId);
        await Open(f.OtherUserId);
        clock.Now += TimeSpan.FromMinutes(11);
        // The first of these answers are set aside when the next is read; those are what a page opens with.
        await f.NewController(f.UserId).JellyseerrSearch("film");
        Assert.True(cache.TryGetPast($"{f.OtherUserId}:/api/v1/discover/trending?page=1", out _));
        Assert.True(cache.TryGetPast($"{f.OtherUserId}:/api/v1/discover/movies?page=1", out _));
        await Open(f.UserId);
        var asked = f.Calls.Count;

        Assert.IsType<ContentResult>(await f.NewController(f.UserId).JellyseerrRequest(JsonSerializer.Deserialize<JsonElement>("{\"mediaType\":\"movie\",\"mediaId\":603}")));
        Assert.False(cache.TryGetPast($"{f.OtherUserId}:/api/v1/discover/trending?page=1", out _));
        Assert.True(cache.TryGetPast($"{f.OtherUserId}:/api/v1/discover/movies?page=1", out _));
        var request = f.Calls.Count - asked;
        await Open(f.UserId);
        Assert.StartsWith("/api/v1/discover/trending", Assert.Single(f.Calls.Skip(asked + request)).Path, StringComparison.Ordinal);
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
