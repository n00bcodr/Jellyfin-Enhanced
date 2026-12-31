using System.Diagnostics;
using System.Reflection;

namespace JE.Tests;

// Waiting without a clock. A test waits for a signal or for a state another thread is certain to reach; how long that
// takes on a busy machine never decides the result. Hang only ends a run that would otherwise never end.
internal static class Until
{
    /// <summary>How long a wait for something certain may take before the test is called hung. Never part of what a test checks.</summary>
    public static readonly TimeSpan Hang = TimeSpan.FromMinutes(2);

    /// <summary>Waits for a condition that another thread is about to make true and that has no signal of its own.</summary>
    public static async Task True(Func<bool> condition, string what)
    {
        for (var start = Stopwatch.GetTimestamp(); !condition(); await Task.Delay(1))
            Assert.True(Stopwatch.GetElapsedTime(start) < Hang, "still waiting: " + what);
    }

    /// <summary>
    /// Waits until a started thread is blocked or has ended; the caller then asserts which. A thread that blocks for a
    /// moment on its way (a type being loaded) is not taken for one that waits: the state must hold for many looks.
    /// </summary>
    /// <param name="thread">The thread.</param>
    /// <param name="work">What it runs, for a thread that lives on after it: its end counts as the thread's.</param>
    public static void BlockedOrEnded(Thread thread, Task? work = null)
    {
        var held = 0;
        for (var start = Stopwatch.GetTimestamp(); held < 200 && work is not { IsCompleted: true } && !thread.ThreadState.HasFlag(System.Threading.ThreadState.Stopped); Thread.Yield())
        {
            held = thread.ThreadState.HasFlag(System.Threading.ThreadState.WaitSleepJoin) ? held + 1 : 0;
            Assert.True(Stopwatch.GetElapsedTime(start) < Hang, "the thread neither blocks nor ends");
        }
    }

    /// <summary>Runs work on a thread of its own, so a test can see when it blocks.</summary>
    public static Task<T> OnThread<T>(Func<T> work, out Thread thread)
    {
        var done = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
        thread = new Thread(() =>
        {
            try { done.SetResult(work()); }
            catch (Exception ex) { done.SetException(ex); }
        }) { IsBackground = true };
        thread.Start();
        return done.Task;
    }

    /// <summary>The pool thread that runs the first work <paramref name="start"/> queues with <c>Task.Run</c>: this execution context arrives there.</summary>
    public static Task<Thread> PoolThreadOf(Action start)
    {
        var thread = new TaskCompletionSource<Thread>(TaskCreationOptions.RunContinuationsAsynchronously);
        var arrives = new AsyncLocal<bool>(change =>
        {
            if (change is { ThreadContextChanged: true, CurrentValue: true }) thread.TrySetResult(Thread.CurrentThread);
        });
        arrives.Value = true;
        start();
        arrives.Value = false;
        return thread.Task.WaitAsync(Hang);
    }

    /// <summary>Waits until somebody queues for a semaphore, blocking or asynchronously.</summary>
    public static Task QueuedFor(SemaphoreSlim semaphore)
        => True(() => (int)WaitCount.GetValue(semaphore)! > 0 || AsyncHead.GetValue(semaphore) != null, "nobody waits for the semaphore");

    /// <summary>How many callers wait asynchronously for a semaphore. One that was just given a slot no longer counts.</summary>
    public static int Queue(SemaphoreSlim semaphore)
    {
        lock (SemaphoreLock.GetValue(semaphore)!)
        {
            var count = 0;
            for (var waiter = AsyncHead.GetValue(semaphore); waiter != null; count++)
                waiter = (waiter.GetType().GetField("Next", BindingFlags.Instance | BindingFlags.NonPublic)
                    ?? throw new InvalidOperationException("SemaphoreSlim's waiters have no Next any more: find another way to count them.")).GetValue(waiter);
            return count;
        }
    }

    private static readonly FieldInfo WaitCount = SemaphoreField("m_waitCount"), AsyncHead = SemaphoreField("m_asyncHead"), SemaphoreLock = SemaphoreField("m_lockObjAndDisposed");

    private static FieldInfo SemaphoreField(string name) => typeof(SemaphoreSlim).GetField(name, BindingFlags.Instance | BindingFlags.NonPublic)
        ?? throw new InvalidOperationException($"SemaphoreSlim has no {name} any more: find another way to see its waiters.");
}

internal static class BackgroundQueue
{
    /// <summary>
    /// Puts unfinished work at the head of a service's private queue of background work, so what a test queues behind it
    /// starts when the test completes the result, not when a delay happens to run out.
    /// </summary>
    public static TaskCompletionSource Hold(object service, string field)
    {
        var queue = service.GetType().GetField(field, BindingFlags.Instance | BindingFlags.NonPublic)!;
        Assert.True(((Task)queue.GetValue(service)!).IsCompleted, "the queue is already busy");
        var held = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        queue.SetValue(service, held.Task);
        return held;
    }
}
