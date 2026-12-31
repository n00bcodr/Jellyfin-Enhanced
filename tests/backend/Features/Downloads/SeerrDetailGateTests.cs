using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Microsoft.AspNetCore.Mvc;
using static JE.Tests.Features.Downloads.ApiRequestRowsTests;
using static JE.Tests.Features.Seerr.ApiSeerrTests;

namespace JE.Tests.Features.Downloads;

// The gate on title-detail sends to one Seerr: 16 at once, one timeout for a stalled Seerr (upstream 1764418f).
[Collection("Plugin singleton")]
public class SeerrDetailGateTests
{
    // Seerr's list of `count` pending movie requests, one title each from `first` on.
    private static string PendingMovies(int first, int count, int requester = 27) => $"{{\"pageInfo\":{{\"results\":{count}}},\"results\":["
        + string.Join(",", Enumerable.Range(0, count).Select(n =>
            $"{{\"id\":{n + 1},\"type\":\"movie\",\"status\":1,\"createdAt\":\"2026-01-01T00:00:00Z\",\"media\":{{\"tmdbId\":{first + n},\"mediaType\":\"movie\",\"status\":2}},\"requestedBy\":{{\"id\":{requester}}}}}"))
        + "]}";

    /// <summary>The gate on a virtual clock. With a Seerr URL it is the gate every load to that Seerr uses, until it is disposed.</summary>
    private sealed class ClockedGate : SeerrDetailGate, IDisposable
    {
        private const string FixtureSeerr = "http://private-seerr.invalid";
        private readonly bool shared;
        public ClockedGate(VirtualClock clock, bool forTheFixturesSeerr)
        {
            Clock = clock;
            shared = forTheFixturesSeerr;
            if (shared) Gates[FixtureSeerr] = this;
        }

        public VirtualClock Clock { get; }
        internal override long Now => Clock.GetTimestamp() / TimeSpan.TicksPerMillisecond;

        internal override async Task<bool> WaitForSlotAsync(TimeSpan longest)
        {
            using var left = new CancellationTokenSource(longest, Clock);
            try
            {
                await Slots.WaitAsync(left.Token);
                return true;
            }
            catch (OperationCanceledException)
            {
                return false;
            }
        }

        public void Dispose()
        {
            if (shared) Gates.TryRemove(FixtureSeerr, out _);
        }
    }

    private static readonly DateTimeOffset Start = DateTimeOffset.UnixEpoch;

    // Seerr's title-detail answers, counting how many are open at once.
    private sealed class DetailSends(VirtualClock clock, SeerrFixture f)
    {
        private int open;
        private int most;
        private int started;
        public int Most => Volatile.Read(ref most);
        public int Open => Volatile.Read(ref open);
        /// <summary>The sends so far. Each waits for time to pass when it counts here.</summary>
        public int Started => Volatile.Read(ref started);
        public async Task<HttpResponseMessage> Hold(TimeSpan answersAfter, CancellationToken ct)
        {
            var now = Interlocked.Increment(ref open);
            for (var seen = Volatile.Read(ref most); now > seen; seen = Volatile.Read(ref most))
                if (Interlocked.CompareExchange(ref most, now, seen) == seen) break;
            try
            {
                // HttpClient measures its timeout in real time, so the answer ends the send when the client's timeout has passed here.
                var timeout = Assert.Single(f.Transport.Clients.Select(c => c.Timeout).Distinct());
                var answer = Task.Delay(answersAfter < timeout ? answersAfter : timeout, clock, ct);
                Interlocked.Increment(ref started);
                await answer;
                return answersAfter < timeout
                    ? IntegrationTransport.Response("{\"title\":\"Film\",\"releaseDate\":\"2099-05-01\",\"posterPath\":\"/m.jpg\"}")
                    : throw new TaskCanceledException("the client's timeout", new TimeoutException());
            }
            finally
            {
                Interlocked.Decrement(ref open);
            }
        }
    }

    // Until every title of a load is a send that waits for its answer, or queues for a slot.
    private static Task EverySendOpenOrQueued(DetailSends sends, ClockedGate gate, int titles)
        => Until.True(() => sends.Open == sends.Started && sends.Open + Until.Queue(gate.Slots) == titles, $"{titles} titles wait for time to pass");

    // Passes the time the open sends take, again and again, until the load is done. 16 more go out each time.
    private static async Task AnswerRoundByRound(Task load, DetailSends sends, ClockedGate gate, TimeSpan answersAfter, int titles)
    {
        for (var sent = SeerrDetailGate.SendsPerUrl; !load.IsCompleted; sent = Math.Min(sent + SeerrDetailGate.SendsPerUrl, titles))
        {
            await Until.True(() => sends.Started >= sent || load.IsCompleted, $"{sent} titles are sent");
            gate.Clock.Advance(answersAfter);
            if (sent == titles) await load.WaitAsync(Until.Hang);
        }
    }

    // #23: Processing and Coming Soon enrich a 500-request window. At most 16 detail sends go to one Seerr
    // at a time, across overlapping loads, and every title still gets its details.
    [Fact]
    public async Task TitleDetailSendsToOneSeerrStayWithin16AcrossOverlappingLoads()
    {
        int mine = NewTitleIds(30), theirs = NewTitleIds(30);
        var answersAfter = TimeSpan.FromMilliseconds(30);
        using var gate = new ClockedGate(new VirtualClock(Start), forTheFixturesSeerr: true);
        using var f = new SeerrFixture();
        var sends = new DetailSends(gate.Clock, f);
        f.ReplyAsync = (request, ct) => request.RequestUri!.AbsolutePath.StartsWith("/api/v1/movie/")
            ? sends.Hold(answersAfter, ct)
            : Task.FromResult(IntegrationTransport.Response(request.RequestUri.Query.Contains("requestedBy=38") ? PendingMovies(theirs, 30, 38) : PendingMovies(mine, 30)));

        var loads = Task.WhenAll(f.Downloads().GetRequests(take: 200), f.NewDownloads(f.OtherUserId).GetRequests(take: 200));
        await EverySendOpenOrQueued(sends, gate, 60);
        await AnswerRoundByRound(loads, sends, gate, answersAfter, 60);
        Assert.All(await loads, load =>
        {
            var rows = Rows(load, "requests").EnumerateArray().ToList();
            Assert.Equal(30, rows.Count);
            Assert.All(rows, r => Assert.Equal("Film", r.GetProperty("title").GetString()));
        });
        Assert.Equal(60, f.Calls.Count(c => c.Path.StartsWith("/api/v1/movie/")));
        Assert.Equal(16, sends.Most);
    }

    // A Seerr whose title details never come back: the load still answers after one client timeout, as
    // when every detail went out at once, not after one per 16 titles, and its rows fall back.
    [Fact]
    public async Task AStalledTitleDetailUpstreamStillAnswersWithinOneTimeout()
    {
        int first = NewTitleIds(40);
        using var gate = new ClockedGate(new VirtualClock(Start), forTheFixturesSeerr: true);
        using var f = new SeerrFixture();
        var sends = new DetailSends(gate.Clock, f);
        f.ReplyAsync = (request, ct) => request.RequestUri!.AbsolutePath.StartsWith("/api/v1/movie/")
            ? sends.Hold(TimeSpan.MaxValue, ct)
            : Task.FromResult(IntegrationTransport.Response(PendingMovies(first, 40)));

        var load = f.Downloads().GetRequests(take: 200);
        await EverySendOpenOrQueued(sends, gate, 40);
        Assert.Equal(Enumerable.Repeat(Start + TimeSpan.FromSeconds(15), 40), gate.Clock.Due);
        gate.Clock.Advance(TimeSpan.FromSeconds(15));
        // Nobody waits for more time than that.
        await Until.True(() => load.IsCompleted || gate.Clock.Due.Length > 0, "the load answers");
        Assert.True(load.IsCompleted, "a title waits for a second timeout");
        var rows = Rows(await load, "requests").EnumerateArray().ToList();
        Assert.Equal(40, rows.Count);
        Assert.All(rows, r => Assert.Equal("Unknown", r.GetProperty("title").GetString()));
        Assert.Equal(16, sends.Most);
    }

    // Seerr's list of `count` approved movie requests, one title each from `first` on, made just now (no
    // orphan check yet).
    private static string ApprovedMovies(int first, int count) => $"{{\"pageInfo\":{{\"results\":{count}}},\"results\":["
        + string.Join(",", Enumerable.Range(0, count).Select(n =>
            $"{{\"id\":{n + 1},\"type\":\"movie\",\"status\":2,\"createdAt\":\"{DateTime.UtcNow:o}\",\"media\":{{\"tmdbId\":{first + n},\"mediaType\":\"movie\",\"status\":3}},\"requestedBy\":{{\"id\":27}}}}"))
        + "]}";

    // A Seerr that answers every title detail, slowly (6 s each, as on a cold cache behind a slow TMDB):
    // the queue behind the 16 sends runs past one client timeout, and every row still gets its title and
    // dates, so every future title stays in Coming Soon, as when the details all went out at once.
    [Fact]
    public async Task ASlowSeerrStillFillsEveryRowOfTheComingSoonWindow()
    {
        // Enough titles for the last of them to queue longer than one timeout: the fourth 16 go out after 18 s.
        const int Titles = 60;
        int first = NewTitleIds(Titles);
        var answersAfter = TimeSpan.FromSeconds(6);
        using var gate = new ClockedGate(new VirtualClock(Start), forTheFixturesSeerr: true);
        using var f = new SeerrFixture();
        var sends = new DetailSends(gate.Clock, f);
        f.ReplyAsync = (request, ct) => request.RequestUri!.AbsolutePath.StartsWith("/api/v1/movie/")
            ? sends.Hold(answersAfter, ct)
            : Task.FromResult(IntegrationTransport.Response(ApprovedMovies(first, Titles)));

        var load = f.Downloads().GetRequests(take: 200, filter: "comingsoon");
        await EverySendOpenOrQueued(sends, gate, Titles);
        await AnswerRoundByRound(load, sends, gate, answersAfter, Titles);
        var answer = Answer(await load);
        var rows = answer.GetProperty("requests").EnumerateArray().ToList();
        Assert.Equal(Titles, rows.Count);
        Assert.Equal(Titles, answer.GetProperty("totalResults").GetInt32());
        Assert.All(rows, r =>
        {
            Assert.Equal("Film", r.GetProperty("title").GetString());
            Assert.Equal("2099-05-01", r.GetProperty("theatricalReleaseDate").GetString());
        });
        Assert.Equal(16, sends.Most);
    }

    // Detail sends through a gate of their own, as the controller makes them.
    private sealed class GateSends(ClockedGate gate)
    {
        private int waiting;
        private int open;

        /// <summary>One send: true when it got a slot and went out. Without an answer it holds its slot for the whole timeout.</summary>
        public async Task<bool> Send(TimeSpan? answersAfter)
        {
            Interlocked.Increment(ref waiting);
            try
            {
                if (!await gate.EnterAsync(GateTimeout)) return false;
                var sentAt = gate.Now;
                Interlocked.Increment(ref open);
                try
                {
                    await Task.Delay(answersAfter ?? GateTimeout, gate.Clock);
                    if (answersAfter == null) gate.TimedOut(sentAt);
                    else gate.Answered();
                    return true;
                }
                finally
                {
                    Interlocked.Decrement(ref open);
                    gate.Slots.Release();
                }
            }
            finally
            {
                Interlocked.Decrement(ref waiting);
            }
        }

        /// <summary>Lets time pass, each time to the next moment something is due, until the sends are done.</summary>
        public async Task<bool[]> Finish(params Task<bool>[] sends)
        {
            var all = Task.WhenAll(sends);
            while (true)
            {
                // Everybody left waits for an answer or for a slot, and has a timer: nothing happens before time passes.
                await Until.True(() => all.IsCompleted || Volatile.Read(ref waiting) is > 0 and var left
                    && Volatile.Read(ref open) + Until.Queue(gate.Slots) == left && gate.Clock.Due.Length == left, "every send waits for time to pass");
                if (all.IsCompleted) return await all;
                gate.Clock.Advance(gate.Clock.Due[0] - gate.Clock.GetUtcNow());
            }
        }
    }

    private static readonly TimeSpan GateTimeout = TimeSpan.FromSeconds(1);

    // The gate on its own, with a 1 s timeout for the client's 15 s: a queue that drains slowly but steadily
    // runs well past one timeout and every send still goes out, at most 16 at once.
    [Fact]
    public async Task ASlowButAnsweringSeerrLetsEveryQueuedDetailSendGoOut()
    {
        using var gate = new ClockedGate(new VirtualClock(Start), forTheFixturesSeerr: false);
        var sends = new GateSends(gate);
        var sent = await sends.Finish([.. Enumerable.Range(0, 96).Select(_ => sends.Send(TimeSpan.FromMilliseconds(300)))]);
        // Six rounds of 16: the last of them queued for 1.5 s.
        Assert.Equal(TimeSpan.FromMilliseconds(1800), gate.Clock.GetUtcNow() - Start);
        Assert.DoesNotContain(false, sent);
    }

    // One title that never answers, among titles that do, is not a stall: the sends queued when it times
    // out still go out.
    [Fact]
    public async Task OneDetailThatTimesOutAmongAnsweringOnesCutsNoQueuedSend()
    {
        using var gate = new ClockedGate(new VirtualClock(Start), forTheFixturesSeerr: false);
        var sends = new GateSends(gate);
        var hung = sends.Send(null);
        var others = Enumerable.Range(0, 79).Select(_ => sends.Send(TimeSpan.FromMilliseconds(300))).ToList();
        Assert.DoesNotContain(false, await sends.Finish([hung, .. others]));
    }

    // A stalled Seerr: the queued sends give up when the first 16 time out, not after another timeout each,
    // and sends that arrive after the stall still go out.
    [Fact]
    public async Task QueuedDetailSendsGiveUpWhenSeerrStallsAndLaterOnesStillGoOut()
    {
        using var gate = new ClockedGate(new VirtualClock(Start), forTheFixturesSeerr: false);
        var sends = new GateSends(gate);
        var stalled = Enumerable.Range(0, 16).Select(_ => sends.Send(null)).ToList();
        // They queue later, so their own timeout has not passed yet when the first 16 time out.
        gate.Clock.Advance(TimeSpan.FromMilliseconds(200));
        var queued = Enumerable.Range(0, 8).Select(_ => sends.Send(null)).ToList();
        var sent = await sends.Finish([.. stalled, .. queued]);
        Assert.Equal(GateTimeout, gate.Clock.GetUtcNow() - Start);
        Assert.Equal(16, sent.Count(s => s));
        Assert.DoesNotContain(false, await sends.Finish([.. Enumerable.Range(0, 20).Select(_ => sends.Send(TimeSpan.FromMilliseconds(50)))]));
    }
}
