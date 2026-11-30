using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;

namespace JE.Tests.Features.DetailsProviders;

[Collection("Plugin singleton")]
public class IntegrationDoesTheDogDieTests
{
    [Fact]
    public async Task ACancelledLookupIsNotCachedForTheNextViewer()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.DoesTheDogDieApiKey = "key";
        using var viewer = new CancellationTokenSource();
        using var transport = new IntegrationTransport(async (_, ct) =>
        {
            // The first viewer leaves mid-lookup.
            if (!viewer.IsCancellationRequested)
            {
                viewer.Cancel();
                await Task.Delay(Timeout.Infinite, ct);
            }
            return IntegrationTransport.Response("[]");
        });
        using var service = new DoesTheDogDieService(transport, f.Core.Paths.Object, f.Core.Logger);

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => service.GetWarningsAsync("movie", "1", viewer.Token));

        Assert.True((await service.GetWarningsAsync("movie", "1", default)).Confirmed);
        Assert.Equal(2, transport.Calls);
    }

    // The caller whose lookup is on the wire, so the fake provider can make that caller give up.
    private static readonly AsyncLocal<CancellationTokenSource?> Caller = new();

    // Upstream 9677de5d: once a cancelled lookup caches nothing, a title gate dropped while a waiter
    // already holds it would let a new caller fetch beside that waiter. Gates are counted (as upstream
    // 244f45b1 does for MDBList) rather than kept forever, so idle titles still leave the map.
    [Fact]
    public async Task DoesTheDogDieNeverHasTwoLookupsForOneTitleInFlight()
    {
        using var f = new ApiPluginFixture();
        f.Plugin.Configuration.DoesTheDogDieApiKey = "key";
        int active = 0, overlaps = 0;
        using var transport = new IntegrationTransport(async (_, ct) =>
        {
            if (Interlocked.Increment(ref active) > 1) Interlocked.Increment(ref overlaps);
            try
            {
                await Task.Yield();
                // The viewer leaves mid-lookup, so nothing is cached and the next caller looks the title up again.
                Caller.Value!.Cancel();
                await Task.Delay(Timeout.Infinite, ct);
                throw new InvalidOperationException("unreachable");
            }
            finally { Interlocked.Decrement(ref active); }
        });
        using var service = new DoesTheDogDieService(transport, f.Core.Paths.Object, f.Core.Logger);

        var stop = DateTime.UtcNow.AddSeconds(5);
        await Task.WhenAll(Enumerable.Range(0, 2).Select(_ => Task.Run(async () =>
        {
            while (DateTime.UtcNow < stop && Volatile.Read(ref overlaps) == 0)
            {
                using var cts = new CancellationTokenSource();
                Caller.Value = cts;
                try { await service.GetWarningsAsync("movie", "1", cts.Token); } catch (OperationCanceledException) { }
            }
        })));
        Assert.Equal(0, overlaps);
        // Gates live only while a lookup for their title is in flight: titles never pile up.
        var gates = typeof(DoesTheDogDieService).GetField("_inFlight", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!.GetValue(service);
        Assert.Equal(0, ((System.Collections.ICollection)gates!).Count);
    }
}
