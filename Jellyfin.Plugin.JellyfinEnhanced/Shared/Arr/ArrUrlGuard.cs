using System;
using System.Collections.Generic;
using System.Net;
using System.Net.Sockets;
using System.Threading;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr
{
    public static class ArrUrlGuard
    {
        /// <summary>What an instance's error says when the guard blocks its address.</summary>
        internal const string Rejected = "URL rejected by SSRF guard";

        private static readonly HashSet<string> _blockedHosts = new(StringComparer.OrdinalIgnoreCase)
        {
            "metadata.google.internal",
            "metadata.goog"
        };

        private static readonly HashSet<IPAddress> _blockedIPs = new()
        {
            IPAddress.Parse("169.254.169.254"),
            IPAddress.Parse("100.100.100.200"),
            IPAddress.Parse("169.254.170.2"),
            IPAddress.Parse("fd00:ec2::254"),
            IPAddress.Any,
            IPAddress.IPv6Any
        };

        // Host aliases written into /etc/hosts by the container runtime. Rootless Podman (pasta)
        // maps them to a link-local address (169.254.1.2 by default), so they skip the
        // 169.254.0.0/16 range block — the cloud metadata ranges are still rejected.
        private static readonly HashSet<string> _containerHostAliases = new(StringComparer.OrdinalIgnoreCase)
        {
            "host.containers.internal",
            "host.docker.internal"
        };

        private static bool? TrySyncChecks(string? url, out string host)
        {
            Infrastructure.Logging.LogText.KeepSignInOut(url);
            host = string.Empty;
            if (string.IsNullOrWhiteSpace(url)) return false;
            if (!Uri.TryCreate(url, UriKind.Absolute, out var uri)) return false;
            if (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps) return false;

            host = uri.Host.TrimEnd('.').ToLowerInvariant();
            if (string.IsNullOrEmpty(host)) return false;
            if (_blockedHosts.Contains(host)) return false;

            if (IPAddress.TryParse(host, out var literalIp))
            {
                // Only the container host aliases may reach 169.254.0.0/16; a literal link-local
                // URL (e.g. http://169.254.1.2/) is blocked like any other metadata-style address.
                return !IsBlockedIp(literalIp, allowLinkLocal: false);
            }

            return null;  // need DNS
        }

        private static bool IsBlockedIp(IPAddress addr, bool allowLinkLocal)
        {
            // An IPv4 address written as IPv6 is the IPv4 address: [::ffff:169.254.169.254], and what a NAT64 or 6to4
            // gateway turns back into one.
            if (EmbeddedIPv4(addr) is { } v4) return IsBlockedIp(v4, allowLinkLocal);
            var bytes = addr.GetAddressBytes();
            if (bytes.Length == 4)
            {
                // 169.254.0.0/16 — AWS metadata + Windows APIPA + ECS metadata + custom probes
                if (bytes[0] == 169 && bytes[1] == 254)
                {
                    // 169.254.169.0/24 + 169.254.170.0/24 (IMDS, VPC DNS, ECS / EKS credentials)
                    // stay blocked even for container host aliases.
                    if (bytes[2] == 169 || bytes[2] == 170) return true;
                    return !allowLinkLocal;
                }

                // "This network", multicast, broadcast and the reserved rest: no server has one of these.
                return bytes[0] == 0 || bytes[0] >= 224 || _blockedIPs.Contains(addr);
            }

            // The interface of a link-local address ("%eth0") is no part of it here.
            addr = new IPAddress(bytes);
            if (addr.IsIPv6LinkLocal) return !allowLinkLocal;
            return addr.IsIPv6Multicast || _blockedIPs.Contains(addr);
        }

        // ::ffff:a.b.c.d (mapped), ::a.b.c.d (the old compatible form, not :: and ::1), 64:ff9b::a.b.c.d (NAT64), 2002:a.b.c.d:: (6to4).
        private static IPAddress? EmbeddedIPv4(IPAddress addr)
        {
            if (addr.AddressFamily != AddressFamily.InterNetworkV6) return null;
            if (addr.IsIPv4MappedToIPv6) return addr.MapToIPv4();
            ReadOnlySpan<byte> bytes = addr.GetAddressBytes();
            if (bytes[..2].SequenceEqual<byte>([0x20, 0x02])) return new IPAddress(bytes[2..6]);
            var compatible = bytes[..12].IndexOfAnyExcept((byte)0) < 0 && bytes[12..].IndexOfAnyExcept<byte>([0, 1]) >= 0;
            return compatible || bytes[..12].SequenceEqual<byte>([0x00, 0x64, 0xff, 0x9b, 0, 0, 0, 0, 0, 0, 0, 0]) ? new IPAddress(bytes[12..]) : null;
        }

        private static bool AreResolvedAddressesAllowed(string host, IPAddress[] addresses)
        {
            var allowLinkLocal = _containerHostAliases.Contains(host);
            foreach (var addr in addresses)
            {
                if (IsBlockedIp(addr, allowLinkLocal))
                    return false;
            }
            return true;
        }

        // A computer in the house often answers to its name with its normal address and its IPv6 link-local one. The
        // second is left out, never connected to, and the name works; a name with nothing else is refused.
        internal static IPAddress[] WithoutLinkLocal(IPAddress[] addresses)
        {
            var others = Array.FindAll(addresses, address => !address.IsIPv6LinkLocal);
            return others.Length > 0 ? others : addresses;
        }

        /// <summary>Looks a host name up and checks every address it leads to.</summary>
        /// <param name="host">The host name or a literal address.</param>
        /// <param name="ct">Cancellation.</param>
        /// <returns>The addresses to connect to, all allowed.</returns>
        /// <exception cref="RefusedAddressException">The name, or one of its addresses, is blocked.</exception>
        /// <exception cref="SocketException">The lookup failed: the host is unreachable, not blocked.</exception>
        internal static async Task<IPAddress[]> ResolveAllowedAsync(string host, CancellationToken ct)
        {
            host = host.TrimEnd('.').ToLowerInvariant();
            if (_blockedHosts.Contains(host)) throw new RefusedAddressException();

            IPAddress[] addresses;
            try { addresses = WithoutLinkLocal(await Dns.GetHostAddressesAsync(host, ct).ConfigureAwait(false)); }
            catch (ArgumentException) { throw new RefusedAddressException(); }

            if (!AreResolvedAddressesAllowed(host, addresses))
                throw new RefusedAddressException();
            return addresses;
        }

        /// <summary>
        /// Whether a search URL fails the guard only because its host name doesn't resolve (a DNS
        /// failure, such as a stopped container or a typo), so the caller can report an unreachable
        /// instance rather than a blocked address. Literal and blocked hosts are never "unresolved".
        /// </summary>
        /// <param name="url">The instance URL.</param>
        /// <param name="ct">Cancellation.</param>
        /// <returns>True when the name lookup itself failed.</returns>
        internal static async Task<bool> IsSearchHostUnresolvedAsync(string url, CancellationToken ct)
        {
            if (TrySyncChecks(url, out var host) != null)
                return false;

            try
            {
                await Dns.GetHostAddressesAsync(host, ct).ConfigureAwait(false);
                return false;
            }
            catch (SocketException) { return true; }
            catch (ArgumentException) { return false; }
        }

        // The search client sends keys with writes too, so a name that is not found does not pass here either.
        internal static async Task<bool> IsAllowedSearchUrlAsync(string url, CancellationToken ct)
        {
            if (TrySyncChecks(url, out var host) == false) return false;
            try { return (await ResolveAllowedAsync(host, ct).ConfigureAwait(false)).Length > 0; }
            catch (Exception ex) when (ex is RefusedAddressException or SocketException) { return false; }
        }

        public static async Task<bool> IsAllowedUrlAsync(string? url, CancellationToken ct = default)
        {
            var sync = TrySyncChecks(url, out var host);
            if (sync.HasValue) return sync.Value;

            try
            {
                await ResolveAllowedAsync(host, ct).ConfigureAwait(false);
                return true;
            }
            catch (SocketException)
            {
                // Not known is not blocked: the request reports a failed lookup itself, and GuardedConnect looks again.
                return true;
            }
            catch (RefusedAddressException)
            {
                return false;
            }
        }

        // For the controllers: a refusal is logged. There is no version that blocks: a name lookup can take seconds,
        // and N instances would look theirs up one after the other before the first request goes out.
        public static async Task<bool> IsAllowedUrlAsync(string url, Logger logger, CancellationToken ct)
        {
            var allowed = await Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr.ArrUrlGuard.IsAllowedUrlAsync(url, ct).ConfigureAwait(false);
            if (!allowed && !string.IsNullOrWhiteSpace(url))
            {
                logger.Error($"[ArrUrlGuard] IsAllowedUrl rejected outbound URL: {url}");
            }
            return allowed;
        }
    }
}
