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

    /// <summary>
    /// The answer to JE's question which database a Seerr has (`user?take=1`, SeerrDatabases): always the same one. Null: the test
    /// answers it itself. It is no request of what is tested here, so it is in no test's count.
    /// </summary>
    public Func<HttpResponseMessage>? SeerrDatabase { get; set; } = () => Database("2026-01-01T08:00:00.000Z");

    /// <summary>What a Seerr says whose first account was made then: each database says another time.</summary>
    public static HttpResponseMessage Database(string? firstMade) => Response(System.Text.Json.JsonSerializer.Serialize(new { results = new[] { new { id = 1, createdAt = firstMade } } }));

    public HttpClient CreateClient(string name)
    {
        OnClient();
        var client = new HttpClient(this, false);
        Clients.Enqueue(client);
        return client;
    }

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        if (SeerrDatabase != null && request.RequestUri!.PathAndQuery.EndsWith("/api/v1/user?take=1", StringComparison.Ordinal)) return Task.FromResult(SeerrDatabase());
        Interlocked.Increment(ref Calls);
        return send(request, ct);
    }
    public static HttpResponseMessage Response(string body = "{}", int status = 200, string type = "application/json") =>
        new((HttpStatusCode)status) { Content = new StringContent(body, Encoding.UTF8, type) };
}
