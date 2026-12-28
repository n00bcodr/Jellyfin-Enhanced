namespace JE.Tests;

// A TimeProvider whose time moves only when the test moves it. Production code that waits through it (Task.Delay with a
// TimeProvider) registers a timer; Waiting says when one is registered and Advance runs those that are due.
internal sealed class VirtualClock(DateTimeOffset start) : TimeProvider
{
    private readonly object _lock = new();
    private readonly List<Timer> _timers = [];
    private DateTimeOffset _now = start;

    /// <summary>A clock nobody moves, for a service that measures its own requests: they take no time and never time out.</summary>
    public static TimeProvider Stopped { get; } = new VirtualClock(DateTimeOffset.UnixEpoch);

    public override DateTimeOffset GetUtcNow() { lock (_lock) return _now; }
    public override long TimestampFrequency => TimeSpan.TicksPerSecond;

    // Like a real one, which counts from the start of the computer: GetElapsedTime calculates with a double, and that is too coarse for
    // the ticks since the year 1 (128 of them, so that 4999 ms were 5000 now and then). Two clocks still agree on what was first.
    public override long GetTimestamp() => (GetUtcNow() - Begin).Ticks;
    private static readonly DateTimeOffset Begin = DateTimeOffset.UnixEpoch.AddYears(-1);

    /// <summary>When the armed timers are due, soonest first.</summary>
    public DateTimeOffset[] Due { get { lock (_lock) return _timers.Select(t => t.Due).Order().ToArray(); } }

    /// <summary>Waits until <paramref name="count"/> timers are armed: that many callers wait for time to pass.</summary>
    public Task Waiting(int count = 1) => Until.True(() => Due.Length >= count, $"{count} waits for time to pass");

    public void Advance(TimeSpan by)
    {
        List<Timer> due;
        lock (_lock)
        {
            _now += by;
            due = _timers.Where(t => t.Due <= _now).OrderBy(t => t.Due).ToList();
            _timers.RemoveAll(due.Contains);
        }

        foreach (var timer in due) timer.Run();
    }

    public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
    {
        if (period != Timeout.InfiniteTimeSpan && period != TimeSpan.Zero) throw new NotSupportedException("Only one-shot timers are supported.");
        var timer = new Timer(this, () => callback(state));
        timer.Change(dueTime, period);
        return timer;
    }

    private sealed class Timer(VirtualClock clock, Action run) : ITimer
    {
        public DateTimeOffset Due;
        public void Run() => run();

        public bool Change(TimeSpan dueTime, TimeSpan period)
        {
            lock (clock._lock)
            {
                clock._timers.Remove(this);
                if (dueTime == Timeout.InfiniteTimeSpan) return true;
                Due = clock._now + dueTime;
                clock._timers.Add(this);
                return true;
            }
        }

        public void Dispose() { lock (clock._lock) clock._timers.Remove(this); }
        public ValueTask DisposeAsync() { Dispose(); return ValueTask.CompletedTask; }
    }
}
