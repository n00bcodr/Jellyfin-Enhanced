using System.Collections.Concurrent;
using System.Net;
using System.Text;

namespace JE.Tests;

internal sealed class IntegrationTransport(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> send) : HttpMessageHandler, IHttpClientFactory
{
    public int Calls;

    /// <summary>The clients handed out: a reply on a virtual clock reads there when its request's own timeout has passed.</summary>
    public ConcurrentQueue<HttpClient> Clients { get; } = new();

    /// <summary>Called when a client is asked for: what happens just before a request is made.</summary>
    public Action OnClient { get; set; } = () => { };

    public HttpClient CreateClient(string name)
    {
        OnClient();
        var client = new HttpClient(this, false);
        Clients.Enqueue(client);
        return client;
    }

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        Interlocked.Increment(ref Calls);
        return send(request, ct);
    }
    public static HttpResponseMessage Response(string body = "{}", int status = 200, string type = "application/json") =>
        new((HttpStatusCode)status) { Content = new StringContent(body, Encoding.UTF8, type) };
}
