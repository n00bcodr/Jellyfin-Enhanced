using System.Net;
using System.Net.Sockets;

namespace JE.Tests;

// An HttpListener needs its port in advance. The free port it is given can be taken by another process (a second test
// run) before the listener opens it, so that is tried again with another one.
internal static class Loopback
{
    // Another address than 127.0.0.1 (127.0.0.2, say) stands for another host.
    public static (HttpListener Listener, string Url) Listen(string address = "127.0.0.1")
    {
        for (var attempt = 1; ; attempt++)
        {
            var probe = new TcpListener(IPAddress.Parse(address), 0);
            probe.Start();
            var url = $"http://{address}:{((IPEndPoint)probe.LocalEndpoint).Port}";
            probe.Stop();
            var listener = new HttpListener();
            listener.Prefixes.Add(url + "/");
            try
            {
                listener.Start();
                return (listener, url);
            }
            catch (HttpListenerException) when (attempt < 100) { listener.Close(); }
        }
    }
}
