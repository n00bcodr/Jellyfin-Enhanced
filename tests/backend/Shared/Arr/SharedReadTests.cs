using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;

namespace JE.Tests.Shared.Arr;

// One read of an outside service for everybody who asks (SharedRead): how often the service is asked, and what a
// failure, a leaving caller and a changed configuration do to the others.
[Collection("Plugin singleton")]
public sealed class SharedReadTests : IDisposable
{
    private static readonly TimeSpan Minute = TimeSpan.FromMinutes(1);
    private readonly VirtualClock clock = new(DateTimeOffset.UnixEpoch);
    private readonly SharedRead<string> read = new(2);
    private readonly List<TaskCompletionSource<string>> asked = [];

    public SharedReadTests() => SharedReads.Clock = clock;
    public void Dispose() => SharedReads.Clock = TimeProvider.System;

    private int Asked { get { lock (asked) return asked.Count; } }

    private Task<string> Ask(string key = "a", CancellationToken ct = default, bool anew = false) => read.GetAsync(key, _ => Minute, () =>
    {
        var answer = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        lock (asked) asked.Add(answer);
        return answer.Task;
    }, ct, anew);

    /// <summary>Waits until the service was asked this often.</summary>
    private Task AskedTimes(int times) => Until.True(() => Asked == times, $"the service is asked {times} times");

    private async Task<string> Answered(Task<string> ask, string answer, int times = 1)
    {
        await AskedTimes(times);
        asked[times - 1].SetResult(answer);
        return await ask;
    }

    [Fact]
    public async Task FiveAtOnceAskOnce()
    {
        var five = Enumerable.Range(0, 5).Select(_ => Ask()).ToArray();
        await AskedTimes(1);
        asked[0].SetResult("one");
        Assert.Equal(Enumerable.Repeat("one", 5), await Task.WhenAll(five));
        Assert.Equal("one", await Ask());
        Assert.Equal(1, Asked);
    }

    // The second half of an answer's time: nobody waits, and the service is asked once behind them.
    [Fact]
    public async Task AnAnswerIsReadAgainBeforeItExpires()
    {
        Assert.Equal("one", await Answered(Ask(), "one"));
        clock.Advance(Minute / 2);
        Assert.Equal("one", await Ask());
        Assert.Equal("one", await Ask());
        await AskedTimes(2);
        asked[1].SetResult("two");
        await Until.True(() => Ask().Result == "two", "the newer answer is given");
        Assert.Equal(2, Asked);
    }

    [Fact]
    public async Task AnExpiredAnswerIsNotGiven()
    {
        await Answered(Ask(), "one");
        clock.Advance(Minute);
        var late = Ask();
        Assert.False(late.IsCompleted);
        Assert.Equal("two", await Answered(late, "two", times: 2));
    }

    // Whoever leaves takes nothing from the others, and the answer is there for the next one.
    [Fact]
    public async Task ALeavingCallerDoesNotStopTheRead()
    {
        using var leaves = new CancellationTokenSource();
        var left = Ask(ct: leaves.Token);
        var stays = Ask();
        await AskedTimes(1);
        leaves.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => left);
        asked[0].SetResult("one");
        Assert.Equal("one", await stays);
        Assert.Equal("one", await Ask());
        Assert.Equal(1, Asked);
    }

    // A failed read reaches those who wait for it and is not kept; the answer from before it stays until it expires.
    [Fact]
    public async Task AFailureIsNotKept()
    {
        var first = Ask();
        await AskedTimes(1);
        asked[0].SetException(new InvalidOperationException("down"));
        await Assert.ThrowsAsync<InvalidOperationException>(() => first);
        Assert.Equal("one", await Answered(Ask(), "one", times: 2));

        clock.Advance(Minute / 2);
        Assert.Equal("one", await Ask());
        await AskedTimes(3);
        asked[2].SetException(new InvalidOperationException("down again"));
        await Until.True(() => { _ = Ask(); return Asked == 4; }, "the service is asked again after the failure");
        Assert.Equal("one", await Ask());
    }

    // A configuration save clears: what was kept is gone, and what a read from before it brings is kept for nobody.
    [Fact]
    public async Task AfterAClearNothingFromBeforeIsGiven()
    {
        var before = Ask();
        await AskedTimes(1);
        read.Clear();
        var after = Ask();
        await AskedTimes(2);
        asked[0].SetResult("old service");
        Assert.Equal("old service", await before);
        Assert.False(after.IsCompleted);
        asked[1].SetResult("new service");
        Assert.Equal("new service", await after);
        Assert.Equal("new service", await Ask());
    }

    [Fact]
    public async Task AnewGivesWhatTheServiceSaysNow()
    {
        await Answered(Ask(), "one");
        Assert.Equal("two", await Answered(Ask(anew: true), "two", times: 2));
        Assert.Equal("two", await Ask());
    }

    [Fact]
    public async Task OnlySoManyAnswersAreKept()
    {
        await Answered(Ask("a"), "a");
        clock.Advance(TimeSpan.FromSeconds(1));
        await Answered(Ask("b"), "b", times: 2);
        clock.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal("a", await Ask("a"));
        await Answered(Ask("c"), "c", times: 3);
        Assert.Equal("a", await Ask("a"));
        Assert.Equal("b anew", await Answered(Ask("b"), "b anew", times: 4));
    }

    private Task<(string Answer, bool Older)> Open() => read.GetOrLastAsync("a", _ => Minute, _ => 10 * Minute, () =>
    {
        var answer = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        lock (asked) asked.Add(answer);
        return answer.Task;
    }, default);

    // A page that opens: the last answer at once, and what everybody waits for is read once behind it.
    [Fact]
    public async Task AnExpiredAnswerIsGivenAsAnOlderOneToWhoeverAsksForThat()
    {
        await Answered(Ask(), "one");
        Assert.Equal(("one", false), await Open());
        clock.Advance(Minute);
        Assert.Equal(("one", true), await Open());
        Assert.Equal(("one", true), await Open());
        Assert.Equal("two", await Answered(Ask(), "two", times: 2));
        Assert.Equal(("two", false), await Open());
        clock.Advance(10 * Minute);
        var tooOld = Open();
        await AskedTimes(3);
        asked[2].SetResult("three");
        Assert.Equal(("three", false), await tooOld);
    }

    // Whoever just changed something waits for a read of their own, and what they get is kept for the next page.
    [Fact]
    public async Task AReadOfItsOwnJoinsNoneAndIsKeptUntilAClear()
    {
        var before = Ask();
        await AskedTimes(1);
        Assert.Equal("mine", await read.ReadAloneAsync("a", () => Task.FromResult<string?>("mine")));
        Assert.Equal("mine", read.Last("a", Minute));
        clock.Advance(Minute);
        Assert.Null(read.Last("a", Minute));
        asked[0].SetResult("one");
        await before;

        Assert.Equal("old service", await read.ReadAloneAsync("a", () => { read.Clear(); return Task.FromResult<string?>("old service"); }));
        Assert.Null(read.Last("a", Minute));
        Assert.Null(await read.ReadAloneAsync("a", () => Task.FromResult<string?>(null)));
    }
}
