using System.Net;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;
using Microsoft.AspNetCore.Http;

namespace JE.Tests.Shared.Limits;

/// <summary>What is kept for users, addresses and titles has an end: a number of entries and, where asked for, a time.</summary>
public class BoundedMapTests
{
    private readonly VirtualClock clock = new(DateTimeOffset.UnixEpoch);

    [Fact]
    public void TheEntryNotUsedForLongestGoesWhenItIsFull()
    {
        var map = new BoundedMap<string, int>(3) { ["a"] = 1, ["b"] = 2, ["c"] = 3 };
        Assert.True(map.TryGetValue("a", out _));
        map["d"] = 4;
        Assert.Equal(["d", "a", "c"], map.ToList().Select(entry => entry.Key));
        for (var n = 0; n < 10_000; n++) map.GetOrAdd("x" + n, _ => n);
        Assert.Equal(3, map.Count);
    }

    [Fact]
    public void AnEntryIsForgottenWhenItsTimeIsOver()
    {
        var map = new BoundedMap<string, int>(3, TimeSpan.FromMinutes(1), StringComparer.OrdinalIgnoreCase, clock) { ["a"] = 1 };
        clock.Advance(TimeSpan.FromSeconds(59));
        Assert.True(map.TryGetValue("A", out var one));
        Assert.Equal(1, one);
        clock.Advance(TimeSpan.FromSeconds(1));
        Assert.Empty(map.ToList());
        Assert.False(map.TryGetValue("a", out _));
        Assert.True(map.TryAdd("a", 2));
        Assert.False(map.TryAdd("a", 3));
        Assert.Equal(12, map.Update("a", value => value + 10));
        map.RemoveWhere((key, _) => key == "a");
        Assert.Equal(0, map.Count);
    }

    [Fact]
    public void EntriesOfVeryDifferentSizesAreLimitedTogether()
    {
        var map = new BoundedMap<string, byte[]>(100, size: bytes => bytes.Length, mostSize: 10) { ["a"] = new byte[4], ["b"] = new byte[4], ["c"] = new byte[4] };
        Assert.Equal(["c", "b"], map.ToList().Select(entry => entry.Key));
        map["b"] = new byte[6];
        Assert.Equal(["b", "c"], map.ToList().Select(entry => entry.Key));
        map["huge"] = new byte[11];
        Assert.Equal(["b", "c"], map.ToList().Select(entry => entry.Key));
        map["d"] = new byte[10];
        Assert.Equal(["d"], map.ToList().Select(entry => entry.Key));
        map.Clear();
        map["e"] = new byte[10];
        Assert.Equal(1, map.Count);
    }

    [Fact]
    public void ItsVersionIsAnotherOneAfterEachChangeAndOnlyThen()
    {
        var map = new BoundedMap<string, int>(2, TimeSpan.FromMinutes(1), clock: clock);
        var seen = new HashSet<long> { map.Version };
        foreach (var change in new Action[]
        {
            () => map["a"] = 1, () => map.TryAdd("b", 1), () => map.Update("a", value => value + 1), () => map.UpdateExisting("a", value => value + 1),
            () => map.GetOrAdd("c", _ => 1), () => map.Remove("a"), () => map.RemoveWhere((key, _) => key == "c"), () => map["d"] = 1, map.Clear, () => map["e"] = 1,
        })
        {
            change();
            Assert.True(seen.Add(map.Version));
        }

        var version = map.Version;
        map.TryGetValue("e", out _);
        map.TryGetValue("x", out _);
        map.UpdateExisting("x", value => value + 1);
        map.Remove("x");
        map.ToList();
        Assert.Equal(version, map.Version);
        clock.Advance(TimeSpan.FromMinutes(1));
        Assert.False(map.TryGetValue("e", out _));
        Assert.NotEqual(version, map.Version);
    }

    [Fact]
    public async Task ManyAtOnceLeaveItWhole()
    {
        var map = new BoundedMap<int, int>(50);
        await Task.WhenAll(Enumerable.Range(0, 8).Select(worker => Task.Run(() =>
        {
            for (var n = 0; n < 5000; n++)
            {
                Assert.Equal(n % 100, map.GetOrAdd(n % 100, key => key));
                if (n % 7 == worker % 7) map.Remove(n % 100);
            }
        })));
        Assert.InRange(map.Count, 0, 50);
        Assert.Equal(map.Count, map.ToList().Count);
    }

    [Fact]
    public void AnAccountHasItsOwnShareAndGetsANewOneLater()
    {
        var budget = new CallerBudget(2, TimeSpan.FromMinutes(1), clock);
        Assert.True(budget.TryUse("a", out _));
        clock.Advance(TimeSpan.FromSeconds(40));
        Assert.True(budget.TryUse("a", out _));
        Assert.False(budget.TryUse("a", out var wait));
        Assert.Equal(TimeSpan.FromSeconds(20), wait);
        Assert.True(budget.TryUse("b", out _));
        clock.Advance(TimeSpan.FromSeconds(20));
        Assert.True(budget.TryUse("a", out _));
    }

    // What one caller uses up is its own; only the end for all together is everybody's.
    [Fact]
    public void AllCallersTogetherHaveAnEndTooWhichNoneReachesAlone()
    {
        var budget = new CallerBudget(2, TimeSpan.FromMinutes(1), clock, together: 5);
        for (var n = 0; n < 50; n++) budget.TryUse("loop", out _);
        Assert.True(budget.TryUse("b", out _));
        Assert.True(budget.TryUse("b", out _));
        Assert.True(budget.TryUse("c", out _));
        Assert.False(budget.TryUse("d", out var wait));
        Assert.Equal(TimeSpan.FromMinutes(1), wait);
        clock.Advance(TimeSpan.FromMinutes(1));
        Assert.True(budget.TryUse("d", out _));
        Assert.Throws<ArgumentOutOfRangeException>(() => new CallerBudget(2, TimeSpan.FromMinutes(1), clock, together: 3));
    }

    [Theory]
    [InlineData("192.0.2.7", "::ffff:192.0.2.7", true)]
    [InlineData("192.0.2.7", "192.0.2.8", false)]
    [InlineData("2001:db8:1:2::5", "2001:db8:1:2:abcd::9", true)]
    [InlineData("2001:db8:1:2::5", "2001:db8:1:ff3::5", true)]
    [InlineData("2001:db8:1:2::5", "2001:db8:2:2::5", false)]
    public void ARequestWithoutAnAccountCountsToItsAddress(string one, string other, bool same)
    {
        static string Caller(string address)
        {
            var request = new DefaultHttpContext();
            request.Connection.RemoteIpAddress = IPAddress.Parse(address);
            return CallerBudget.AddressOf(request);
        }

        Assert.Equal(same, Caller(one) == Caller(other));
    }
}
