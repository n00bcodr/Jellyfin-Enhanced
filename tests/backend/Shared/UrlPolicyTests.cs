using System.Net;
using System.Reflection;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;

namespace JE.Tests;

public class UrlPolicyTests
{
    // Supply resolved addresses directly to exercise the real policy without
    // changing machine DNS or relying on external resolver responses.
    private static readonly Func<string, IPAddress[], bool> ResolvedPolicy =
        typeof(ArrUrlGuard).GetMethod("AreResolvedAddressesAllowed", BindingFlags.Static | BindingFlags.NonPublic)!
            .CreateDelegate<Func<string, IPAddress[], bool>>();

    [Theory]
    [InlineData("host.containers.internal", "169.254.1.2", true)]
    [InlineData("host.docker.internal", "169.254.1.2", true)]
    [InlineData("HOST.CONTAINERS.INTERNAL", "169.254.1.2", true)]
    [InlineData("ordinary.internal", "169.254.1.2", false)]
    [InlineData("host.containers.internal.attacker.invalid", "169.254.1.2", false)]
    [InlineData("host.containers.internal", "169.254.169.254", false)]
    [InlineData("host.containers.internal", "169.254.169.1", false)]
    [InlineData("host.docker.internal", "169.254.170.9", false)]
    [InlineData("host.containers.internal", "::ffff:169.254.169.254", false)]
    [InlineData("host.containers.internal", "fd00:ec2::254", false)]
    [InlineData("ordinary.internal", "10.0.0.2", true)]
    [InlineData("ordinary.internal", "127.0.0.1", true)]
    public void ContainerAliasesPermitPodmanLinkLocalWithoutPermittingCloudMetadata(string host, string address, bool expected)
    {
        Assert.Equal(expected, ResolvedPolicy(host, [IPAddress.Parse(address)]));
    }

    [Fact]
    public void EveryResolvedAddressMustBeSafeRegardlessOfOrdering()
    {
        var safe = IPAddress.Parse("10.0.0.2");
        var unsafeAddress = IPAddress.Parse("100.100.100.200");
        Assert.False(ResolvedPolicy("host.docker.internal", [safe, unsafeAddress]));
        Assert.False(ResolvedPolicy("host.docker.internal", [unsafeAddress, safe]));
    }

    [Theory]
    [InlineData("http://[::ffff:169.254.169.254]/latest", false)]
    [InlineData("http://[fd00:ec2::254]/", false)]
    [InlineData("http://metadata.google.internal./latest", false)]
    [InlineData("http://METADATA.GOOG/latest", false)]
    [InlineData("http://169.254.169.254/latest", false)]
    [InlineData("http://169.254.1.2/", false)]
    [InlineData("http://0.0.0.0", false)]
    [InlineData("http://[::]", false)]
    [InlineData("ftp://127.0.0.1/", false)]
    [InlineData("gopher://127.0.0.1/", false)]
    [InlineData("file://server/share", false)]
    [InlineData("http://127.0.0.1/", true)]
    [InlineData("http://[::1]:8989/base", true)]
    [InlineData("https://192.168.1.2/base", true)]
    [InlineData("http://[fe80::1]/", false)]
    [InlineData("http://[ff02::1]/", false)]
    [InlineData("http://224.0.0.251/", false)]
    [InlineData("http://255.255.255.255/", false)]
    [InlineData("http://0.1.2.3/", false)]
    [InlineData("http://[::ffff:10.0.0.2]/", true)]
    [InlineData("http://[fd12:3456::2]:8989/", true)]
    [InlineData("http://100.64.0.2:7878/", true)]
    public async Task AnAddressWrittenAsANumberIsJudgedByItself(string url, bool expected)
        => Assert.Equal(expected, await ArrUrlGuard.IsAllowedUrlAsync(url));

    // The several ways IPv6 has to write an IPv4 address lead to the same server.
    [Theory]
    [InlineData("::ffff:{0}")]
    [InlineData("::{0}")]
    [InlineData("64:ff9b::{0}")]
    public void AnIPv4AddressInsideAnIPv6OneIsJudgedAsTheIPv4Address(string form)
    {
        Assert.False(ResolvedPolicy("ordinary.internal", [IPAddress.Parse(string.Format(form, "169.254.169.254"))]));
        Assert.False(ResolvedPolicy("host.docker.internal", [IPAddress.Parse(string.Format(form, "169.254.169.254"))]));
        Assert.True(ResolvedPolicy("ordinary.internal", [IPAddress.Parse(string.Format(form, "10.0.0.2"))]));
        Assert.True(ResolvedPolicy("ordinary.internal", [IPAddress.Parse(string.Format(form, "127.0.0.1"))]));
    }

    [Theory]
    [InlineData("::1", true)]
    [InlineData("2002:a00:2::1", true)]
    [InlineData("2002:a9fe:a9fe::1", false)]
    [InlineData("fe80::5%3", false)]
    [InlineData("2001:db8::5", true)]
    public void AResolvedIPv6AddressIsJudgedWithoutItsInterface(string address, bool expected)
        => Assert.Equal(expected, ResolvedPolicy("ordinary.internal", [IPAddress.Parse(address)]));

    // What a computer in the house answers to its name with: the normal address, and one that works on one cable only.
    [Theory]
    [InlineData("192.168.1.5 fe80::5%3", "192.168.1.5", true)]
    [InlineData("fe80::5%3 fd12:3456::2 192.168.1.5", "fd12:3456::2 192.168.1.5", true)]
    [InlineData("fe80::5%3 fe80::6%4", "fe80::5%3 fe80::6%4", false)]
    [InlineData("192.168.1.5 169.254.1.2", "192.168.1.5 169.254.1.2", false)]
    [InlineData("fe80::5%3 100.100.100.200", "100.100.100.200", false)]
    public void ANameIsUsedByItsOtherAddresses(string resolved, string used, bool expected)
    {
        var addresses = ArrUrlGuard.WithoutLinkLocal([.. resolved.Split(' ').Select(IPAddress.Parse)]);
        Assert.Equal(used, string.Join(' ', addresses.Select(address => address.ToString())));
        Assert.Equal(expected, ResolvedPolicy("nas.local", addresses));
    }

    // The metadata host names must be refused by name, before any DNS lookup: offline, or with a
    // resolver that doesn't map them to a blocked address, a DNS fallback would let them through.
    [Theory]
    [InlineData("http://metadata.goog/", false)]
    [InlineData("http://METADATA.GOOGLE.INTERNAL./latest", false)]
    [InlineData("http://ordinary.internal/", null)]
    public void MetadataHostNamesAreRefusedWithoutDns(string url, bool? expected)
    {
        var syncChecks = typeof(ArrUrlGuard).GetMethod("TrySyncChecks", BindingFlags.Static | BindingFlags.NonPublic)!;
        Assert.Equal(expected, (bool?)syncChecks.Invoke(null, [url, null]));
    }
}
