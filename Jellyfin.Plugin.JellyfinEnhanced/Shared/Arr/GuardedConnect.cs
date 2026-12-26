using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Threading;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr
{
    /// <summary>
    /// The connections to addresses the administrator entered (Seerr, Sonarr, Radarr, Maintainerr, Reclaimerr,
    /// LibreTranslate). The host name is looked up here, every address it leads to is checked with
    /// <see cref="ArrUrlGuard"/>, and the socket goes to one of those addresses: a name that led somewhere else when its
    /// URL was checked gets nothing. With a system proxy the connection, and so the check, is the one to the proxy.
    /// </summary>
    internal static class GuardedConnect
    {
        /// <summary>
        /// A handler for such addresses: no automatic redirects, no cookies, the system proxy if there is one, and no
        /// time limit of its own for connecting (the request's covers it).
        /// </summary>
        /// <returns>The handler.</returns>
        internal static SocketsHttpHandler CreateHandler() => new()
        {
            AllowAutoRedirect = false,
            UseCookies = false,
            ConnectCallback = (context, ct) => ConnectAsync(context.DnsEndPoint, ct),
        };

        /// <summary>Connects to the first address of a host that answers.</summary>
        /// <param name="endPoint">The host and port.</param>
        /// <param name="ct">The request's cancellation.</param>
        /// <returns>The connected stream, which owns the socket.</returns>
        /// <exception cref="RefusedAddressException">The guard blocks an address the host name leads to.</exception>
        /// <exception cref="SocketException">The name was not found, or no address answered (the last one's failure).</exception>
        internal static async ValueTask<Stream> ConnectAsync(DnsEndPoint endPoint, CancellationToken ct)
        {
            var failure = new SocketException((int)SocketError.HostNotFound);
            foreach (var address in await ArrUrlGuard.ResolveAllowedAsync(endPoint.Host, ct).ConfigureAwait(false))
            {
                Socket? socket = null;
                try
                {
                    // Inside the try: a machine without IPv6 cannot make the socket for an IPv6 address.
                    socket = new Socket(address.AddressFamily, SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
                    await socket.ConnectAsync(new IPEndPoint(address, endPoint.Port), ct).ConfigureAwait(false);
                    return new NetworkStream(socket, ownsSocket: true);
                }
                catch (SocketException ex) when (!ct.IsCancellationRequested)
                {
                    socket?.Dispose();
                    failure = ex;
                }
                catch
                {
                    socket?.Dispose();
                    throw;
                }
            }

            throw failure;
        }
    }

    /// <summary><see cref="ArrUrlGuard"/> blocks an address the host name leads to. Nothing was sent.</summary>
    internal sealed class RefusedAddressException() : Exception("The address is not allowed.")
    {
    }
}
