using System.Reflection;

namespace JE.Tests;

/// <summary>
/// Production code paces some requests with a plain <c>Task.Delay</c>, which takes no clock. While one of these is alive,
/// such a wait of exactly one of the given lengths is over as soon as it starts: the runtime's own timer is made due, so
/// the code under test is unchanged, and <see cref="Lengths"/> says which waits it asked for. Every other timer in the
/// process, including a delay of another length, runs as usual.
/// </summary>
internal sealed class PassedDelays : IDisposable
{
    private readonly uint[] _milliseconds;
    private readonly HashSet<object> _seen = new(ReferenceEqualityComparer.Instance);
    private readonly List<int> _lengths = [];
    private readonly Thread _looking;
    private volatile bool _done;

    public PassedDelays(params int[] milliseconds)
    {
        _milliseconds = Array.ConvertAll(milliseconds, m => (uint)m);
        _looking = new Thread(() => { for (; !_done; Thread.Sleep(1)) Look(); }) { IsBackground = true, Name = nameof(PassedDelays) };
        _looking.Start();
    }

    /// <summary>The waits that were passed, in the order they were found.</summary>
    public int[] Lengths { get { lock (_lengths) return [.. _lengths]; } }

    public void Dispose()
    {
        _done = true;
        _looking.Join();
    }

    private void Look()
    {
        foreach (var queue in Queues)
        {
            List<(object Timer, uint Due)>? found = null;
            lock ((Lock)SharedLock.GetValue(queue)!)
                foreach (var first in First)
                    for (var timer = first.GetValue(queue); timer != null; timer = Next.GetValue(timer))
                        if (Due.GetValue(timer) is uint due && _milliseconds.Contains(due) && State.GetValue(timer)?.GetType() == Delay && !_seen.Contains(timer))
                            (found ??= []).Add((timer, due));
            foreach (var (timer, due) in found ?? [])
            {
                _seen.Add(timer);
                // False when the wait was cancelled in the meantime.
                if (((ITimer)timer).Change(TimeSpan.Zero, Timeout.InfiniteTimeSpan)) lock (_lengths) _lengths.Add((int)due);
            }
        }
    }

    private const BindingFlags Private = BindingFlags.Instance | BindingFlags.NonPublic;
    private static readonly Type Queue = Runtime("System.Threading.TimerQueue"), Timer = Runtime("System.Threading.TimerQueueTimer"),
        Delay = Runtime("System.Threading.Tasks.Task+DelayPromise");
    private static readonly Array Queues = (Array)(Queue.GetProperty("Instances", BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic)?.GetValue(null) ?? throw Changed("TimerQueue.Instances"));
    private static readonly PropertyInfo SharedLock = Queue.GetProperty("SharedLock", Private) ?? throw Changed("TimerQueue.SharedLock");
    private static readonly FieldInfo[] First = [Field(Queue, "_shortTimers"), Field(Queue, "_longTimers")];
    private static readonly FieldInfo Next = Field(Timer, "_next"), Due = Field(Timer, "_dueTime"), State = Field(Timer, "_state");

    private static Type Runtime(string name) => typeof(object).Assembly.GetType(name) ?? throw Changed(name);
    private static FieldInfo Field(Type type, string name) => type.GetField(name, Private) ?? throw Changed($"{type.Name}.{name}");
    private static InvalidOperationException Changed(string what) => new($".NET has no {what} any more: find another way to make a Task.Delay due.");
}
