using System;
using System.Collections.Generic;
using System.Net;
using System.Net.Sockets;
using System.Threading;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Helpers
{
    public static class ArrUrlGuard
    {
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
            // normalize IPv6-mapped IPv4 (literal or DNS-resolved) so the block
            // list still catches `[::ffff:169.254.169.254]`.
            if (addr.IsIPv4MappedToIPv6)
            {
                addr = addr.MapToIPv4();
            }
            if (_blockedIPs.Contains(addr)) return true;
            // 169.254.0.0/16 — AWS metadata + Windows APIPA + ECS metadata + custom probes
            var bytes = addr.GetAddressBytes();
            if (bytes.Length == 4 && bytes[0] == 169 && bytes[1] == 254)
            {
                // 169.254.169.0/24 + 169.254.170.0/24 (IMDS, VPC DNS, ECS / EKS credentials)
                // stay blocked even for container host aliases.
                if (bytes[2] == 169 || bytes[2] == 170) return true;
                return !allowLinkLocal;
            }
            return false;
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

        // Search carries credentials on both reads and writes. Use a fail-closed DNS check
        // for this client and repeat it at connect time before choosing the socket address.
        internal static async Task<IPAddress[]> ResolveSearchAddressesAsync(string host, CancellationToken ct)
        {
            host = host.TrimEnd('.').ToLowerInvariant();
            if (_blockedHosts.Contains(host))
                return Array.Empty<IPAddress>();

            IPAddress[] addresses;
            try { addresses = await Dns.GetHostAddressesAsync(host, ct).ConfigureAwait(false); }
            catch (SocketException) { return Array.Empty<IPAddress>(); }
            catch (ArgumentException) { return Array.Empty<IPAddress>(); }

            if (!AreResolvedAddressesAllowed(host, addresses))
                return Array.Empty<IPAddress>();

            foreach (var address in addresses)
            {
                var bytes = (address.IsIPv4MappedToIPv6 ? address.MapToIPv4() : address).GetAddressBytes();
                if (address.IsIPv6Multicast || (bytes.Length == 4 && (bytes[0] == 0 || bytes[0] >= 224)))
                    return Array.Empty<IPAddress>();
            }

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

        internal static async Task<bool> IsAllowedSearchUrlAsync(string url, CancellationToken ct)
        {
            var sync = TrySyncChecks(url, out var host);
            return sync != false && (await ResolveSearchAddressesAsync(host, ct).ConfigureAwait(false)).Length > 0;
        }

        public static bool IsAllowedUrl(string? url)
        {
            var sync = TrySyncChecks(url, out var host);
            if (sync.HasValue) return sync.Value;

            try
            {
                var addresses = Dns.GetHostAddresses(host);
                if (!AreResolvedAddressesAllowed(host, addresses))
                    return false;
            }
            catch (SocketException)
            {
                // DNS resolution failed — let the subsequent HTTP call surface its own error.
                // Hostname alone passed the allow-list; let the request proceed.
            }
            catch (ArgumentException)
            {
                return false;
            }

            return true;
        }

        public static async Task<bool> IsAllowedUrlAsync(string? url, CancellationToken ct = default)
        {
            var sync = TrySyncChecks(url, out var host);
            if (sync.HasValue) return sync.Value;

            try
            {
                var addresses = await Dns.GetHostAddressesAsync(host, ct).ConfigureAwait(false);
                if (!AreResolvedAddressesAllowed(host, addresses))
                    return false;
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                throw;
            }
            catch (SocketException)
            {
                // See sync variant — pass-through on resolver errors.
            }
            catch (ArgumentException)
            {
                return false;
            }

            return true;
        }
    }
}
