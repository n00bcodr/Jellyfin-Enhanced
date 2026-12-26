using System.Collections;
using System.Diagnostics;
using System.Reflection;
using System.Threading.Channels;

namespace JE.Tests.Features.DetailsProviders;

/// <summary>
/// "Never two lookups for one title in flight", for a service that counts the callers of a title's gate in
/// <c>_inFlight</c>. Every lookup is cancelled by its own viewer, so nothing is cached and the next caller looks the
/// title up again; a gate dropped from the map while someone still holds or waits for it lets the next caller make a
/// second gate and fetch alongside.
/// </summary>
internal sealed class TitleGateScenario
{
    // The caller whose lookup is on the wire, so the fake provider can name it.
    private static readonly AsyncLocal<Viewer?> Caller = new();
    private const int Observed = 50;
    private const int Races = 300;
    private readonly Channel<Viewer> onTheWire = Channel.CreateUnbounded<Viewer>();
    private int active;
    private int overlaps;

    private sealed class Viewer
    {
        public CancellationTokenSource Leaves { get; } = new();
        public Task? Lookup { get; set; }
    }

    /// <summary>The provider's answer to a title lookup: it lasts until its viewer leaves.</summary>
    public async Task<HttpResponseMessage> AnswerAsync(CancellationToken ct)
    {
        if (Interlocked.Increment(ref active) > 1) Interlocked.Increment(ref overlaps);
        try
        {
            onTheWire.Writer.TryWrite(Caller.Value!);
            await Task.Delay(Timeout.Infinite, ct);
            throw new InvalidOperationException("unreachable");
        }
        finally { Interlocked.Decrement(ref active); }
    }

    // Spins without yielding, to see the moment itself; the minute is only a hang guard.
    private static bool SpinUntilReleased(SemaphoreSlim held)
    {
        for (var start = Stopwatch.GetTimestamp(); held.CurrentCount == 0;)
            if (Stopwatch.GetElapsedTime(start) > TimeSpan.FromMinutes(1)) return false;
        return true;
    }

    public async Task VerifyAsync(object service, Func<CancellationToken, Task> lookup)
    {
        var gates = (IDictionary)service.GetType().GetField("_inFlight", BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(service)!;
        Viewer Open()
        {
            var viewer = new Viewer();
            Caller.Value = viewer;
            viewer.Lookup = lookup(viewer.Leaves.Token);
            return viewer;
        }
        async Task Leave(Viewer viewer)
        {
            viewer.Leaves.Cancel();
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => viewer.Lookup!);
        }

        // One viewer on the wire and two waiting: the lookups follow each other through one gate, whoever leaves first.
        // A lookup reaches the provider synchronously, so one that got past the gate has already been counted.
        var first = Open();
        Assert.Same(first, await onTheWire.Reader.ReadAsync());
        var gate = Assert.Single(gates.Values.Cast<object>());
        var second = Open();
        var impatient = Open();
        Assert.False(onTheWire.Reader.TryRead(out _));
        await Leave(impatient);
        Assert.Same(gate, Assert.Single(gates.Values.Cast<object>()));
        await Leave(first);
        Assert.Same(second, await onTheWire.Reader.ReadAsync());
        // The gate was released, but the second viewer holds it: a new caller must find it, not make another.
        Assert.Same(gate, Assert.Single(gates.Values.Cast<object>()));
        var third = Open();
        Assert.False(onTheWire.Reader.TryRead(out _));
        await Leave(second);
        Assert.Same(third, await onTheWire.Reader.ReadAsync());
        await Leave(third);
        Assert.Equal(0, overlaps);
        // Gates live only while a lookup for their title is in flight: titles never pile up.
        Assert.Empty(gates);

        // What no signal can order: a caller that has found the gate but not yet queued on it while the holder lets go.
        // Each round lets the holder leave and a new caller arrive just as the gate is released, then checks that the
        // gate the new lookup went through is the one the next caller would find. The moment to arrive is taken from
        // the first rounds, which watch how long after the provider's answer ends the gate opens; timing only aims
        // the race, it never decides whether the test passes.
        var opened = new long[Observed];
        var semaphore = gate.GetType().GetField("Semaphore")!;
        using var together = new Barrier(2);
        var holder = Open();
        Assert.Same(holder, await onTheWire.Reader.ReadAsync());
        var leaving = Task.Factory.StartNew(() =>
        {
            for (var round = 0; round < Observed + Races; round++)
            {
                together.SignalAndWait();
                holder.Leaves.Cancel();
                together.SignalAndWait();
            }
        }, TaskCreationOptions.LongRunning);
        for (var round = 0; round < Observed + Races; round++)
        {
            var held = (SemaphoreSlim)semaphore.GetValue(Assert.Single(gates.Values.Cast<object>()))!;
            together.SignalAndWait();
            while (Volatile.Read(ref active) > 0) { }
            var ended = Stopwatch.GetTimestamp();
            if (round < Observed)
            {
                Assert.True(SpinUntilReleased(held), "the holder left without releasing the gate");
                opened[round] = Stopwatch.GetTimestamp() - ended;
            }
            else
            {
                var arrival = ended + opened[round % Observed] - (Stopwatch.Frequency / 500_000 * round / (Observed + Races)); // up to 2 µs early
                while (Stopwatch.GetTimestamp() < arrival) { }
            }

            var next = Open();
            together.SignalAndWait();
            await Leave(holder);
            Assert.Same(next, await onTheWire.Reader.ReadAsync());
            Assert.Single(gates);
            holder = next;
        }

        await leaving;
        await Leave(holder);
        Assert.Equal(0, overlaps);
        Assert.Empty(gates);
    }

}
