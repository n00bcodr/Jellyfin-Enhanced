using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Jellyfin.Plugin.JellyfinEnhanced.Helpers;
using Jellyfin.Plugin.JellyfinEnhanced.Model.Arr;
using Microsoft.Extensions.DependencyInjection;

namespace Jellyfin.Plugin.JellyfinEnhanced.Services.ArrSearch;

internal sealed class ArrHttp(IHttpClientFactory factory, Logger logger)
{
    internal const string ClientName = "JellyfinEnhanced.Arr";
    internal const int MaxResponseBytes = 32 * 1024 * 1024;
    internal static readonly TimeSpan LookupTimeout = TimeSpan.FromSeconds(10);
    internal static readonly TimeSpan MutateTimeout = TimeSpan.FromSeconds(30);
    private const string Rejected = "URL rejected by SSRF guard";
    private const string Unresolved = "host name not found (DNS lookup failed)";
    private static readonly UTF8Encoding StrictUtf8 = new(false, true);

    public static IHttpClientBuilder AddHttpClient(IServiceCollection services) =>
        services.AddHttpClient(ClientName)
            .RemoveAllLoggers()
            .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler
            {
                AllowAutoRedirect = false,
                UseCookies = false,
                UseProxy = false,
                ConnectCallback = ConnectAsync
            });

    private static async ValueTask<Stream> ConnectAsync(SocketsHttpConnectionContext context, CancellationToken ct)
    {
        var endpoint = context.DnsEndPoint;
        var addresses = await ArrUrlGuard.ResolveSearchAddressesAsync(endpoint.Host, ct).ConfigureAwait(false);
        if (addresses.Length == 0)
            throw new RejectedAddressException();

        foreach (var address in addresses)
        {
            var socket = new Socket(address.AddressFamily, SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
            try
            {
                await socket.ConnectAsync(new IPEndPoint(address, endpoint.Port), ct).ConfigureAwait(false);
                return new NetworkStream(socket, ownsSocket: true);
            }
            catch (SocketException) { socket.Dispose(); }
            catch
            {
                socket.Dispose();
                throw;
            }
        }

        throw new SocketException((int)SocketError.HostUnreachable);
    }

    internal const string OutcomeUnknown = "Couldn't confirm the result. The action may still have gone through — check Downloads before retrying.";

    public async Task<(JsonNode? Node, string? Error)> SendAsync(ArrInstance instance, HttpMethod method,
        string pathAndQuery, JsonNode? body, TimeSpan timeout, CancellationToken ct, long? generation = null)
    {
        var result = await SendCoreAsync(instance, method, pathAndQuery, body, timeout, ct, generation).ConfigureAwait(false);
        return (result.Node, result.Error);
    }

    public Task<ArrHttpResult> SendWriteAsync(ArrInstance instance, HttpMethod method,
        string pathAndQuery, JsonNode body, TimeSpan timeout, CancellationToken ct, long generation,
        CancellationToken budget = default, bool add = false)
        => SendCoreAsync(instance, method, pathAndQuery, body, timeout, ct, generation, budget, add);

    private async Task<ArrHttpResult> SendCoreAsync(ArrInstance instance, HttpMethod method,
        string pathAndQuery, JsonNode? body, TimeSpan timeout, CancellationToken ct, long? generation,
        CancellationToken budget = default, bool add = false)
    {
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct, budget);
        limit.CancelAfter(timeout);
        var token = limit.Token;
        WriteContent? content = null;
        int? rejectionStatus = null;
        // The arr answered an add with success: whatever happens to the body after that, the add is in.
        var addAccepted = false;

        try
        {
            token.ThrowIfCancellationRequested();
            CheckGeneration(generation);
            var url = instance.Url.Trim().TrimEnd('/');
            if (!await ArrUrlGuard.IsAllowedSearchUrlAsync(url, token).ConfigureAwait(false))
            {
                return await ArrUrlGuard.IsSearchHostUnresolvedAsync(url, token).ConfigureAwait(false)
                    ? new(null, Unresolved)
                    : Reject(instance);
            }

            var target = new Uri(url + pathAndQuery);
            using var client = factory.CreateClient(ClientName);
            client.Timeout = Timeout.InfiniteTimeSpan;
            using var request = new HttpRequestMessage(method, target);
            request.Headers.Accept.ParseAdd("application/json");
            request.Headers.TryAddWithoutValidation("X-Api-Key", instance.ApiKey.Trim());
            if (body != null)
                request.Content = content = new WriteContent(body.ToJsonString(), generation);

            token.ThrowIfCancellationRequested();
            CheckGeneration(generation);
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false);
            var status = (int)response.StatusCode;
            if (status is >= 300 and < 400 || (response.RequestMessage?.RequestUri is { } effective && effective != target))
                return new(null, "redirected (redirects are not followed)");
            if (status is 401 or 403)
                return new(null, $"authentication failed ({status})");
            // A proxy in front of the arr that stopped waiting for it (or lost it) after the write went out:
            // the arr may still apply it. 502 is nginx's answer when the arr closes the connection after
            // reading the request. The statuses the web client treats the same way in front of Jellyfin.
            if (content?.Sent == true && status is 408 or 502 or 504 or 520 or 524)
                return new(null, OutcomeUnknown, OutcomeUnknown: true);
            if (!response.IsSuccessStatusCode)
            {
                rejectionStatus = status;
                var fallback = $"HTTP {status}";
                if (add && status is 400 or 409 or 422)
                {
                    var (validation, _) = await ReadAsync(response.Content, token).ConfigureAwait(false);
                    return new(null, AddError(validation, instance.Name) ?? fallback);
                }
                if (method == HttpMethod.Post && pathAndQuery == "/api/v3/release" && status == 404)
                {
                    var (node, _) = await ReadAsync(response.Content, token).ConfigureAwait(false);
                    var message = ArrSearchMapping.Str((node as JsonObject)?["message"]);
                    if (string.Equals(message, "Couldn't find requested release in cache, try searching again", StringComparison.OrdinalIgnoreCase))
                        return new(null, fallback, ReleaseCacheMiss: true);
                }
                return new(null, fallback) { SentInternalServerError = status == 500 && content?.Sent == true };
            }

            // Write endpoints have no response payload in JE, except Add which returns the arr id.
            if (method != HttpMethod.Get && !add)
                return new(null, null);
            addAccepted = add;

            var (result, error) = await ReadAsync(response.Content, token).ConfigureAwait(false);
            // The arr accepted the add; an answer JE cannot read only loses the new id.
            return add ? new(error == null ? result : null, null) : new(result, error);
        }
        catch (StaleConfigurationException) { return new(null, ArrInstanceConfiguration.ConfigurationChanged); }
        // The caller leaving (a closed tab) cancels only what was never sent. A write already on the
        // wire, or an add the arr accepted, is still answered, so it is audited and the queue refreshed.
        catch (OperationCanceledException) when (ct.IsCancellationRequested && !addAccepted && content?.Sent != true) { throw; }
        catch (OperationCanceledException)
        {
            if (addAccepted)
                return new(null, null);
            if (rejectionStatus.HasValue)
                return new(null, $"HTTP {rejectionStatus.Value}");
            return content?.Sent == true
                ? new(null, OutcomeUnknown, OutcomeUnknown: true)
                : new(null, budget.IsCancellationRequested ? "not attempted (time budget)" : "timeout");
        }
        catch (HttpRequestException ex) when (ex.InnerException is RejectedAddressException) { return Reject(instance); }
        catch (Exception ex) when (ex is HttpRequestException or IOException)
        {
            if (addAccepted)
                return new(null, null);
            if (content?.Sent != true)
                ct.ThrowIfCancellationRequested();
            if (rejectionStatus.HasValue)
                return new(null, $"HTTP {rejectionStatus.Value}");
            if (content?.Sent != true)
                return new(null, budget.IsCancellationRequested ? "not attempted (time budget)" : "network error");
            // A dropped reply is as ambiguous as a timeout: the arr may have applied the write.
            return new(null, "network error", ConnectionLostAfterSend: true);
        }
        catch (Exception ex)
        {
            logger.Error($"[Arr Search] {method} on {instance.Name}: {ex.GetType().Name}");
            return new(null, "internal error");
        }
    }

    private static void CheckGeneration(long? generation)
    {
        if (generation.HasValue && generation.Value != ArrInstanceConfiguration.Generation)
            throw new StaleConfigurationException();
    }

    private ArrHttpResult Reject(ArrInstance instance)
    {
        logger.Error($"[Arr Search] {instance.Name} URL rejected by the address guard");
        return new(null, Rejected);
    }

    // SocketsHttpHandler starts serialization after connecting. Mark the write after the body is
    // flushed so a DNS, connect or TLS timeout cannot be mistaken for a write awaiting its reply.
    private sealed class WriteContent : HttpContent
    {
        private readonly byte[] _body;
        private readonly long? _generation;
        public bool Sent { get; private set; }

        public WriteContent(string body, long? generation)
        {
            _body = Encoding.UTF8.GetBytes(body);
            _generation = generation;
            Headers.ContentType = new("application/json") { CharSet = "utf-8" };
        }

        protected override bool TryComputeLength(out long length)
        {
            length = _body.Length;
            return true;
        }

        protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context)
            => SerializeToStreamAsync(stream, context, CancellationToken.None);

        protected override async Task SerializeToStreamAsync(Stream stream, TransportContext? context, CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();
            CheckGeneration(_generation);
            await stream.WriteAsync(_body, ct).ConfigureAwait(false);
            await stream.FlushAsync(ct).ConfigureAwait(false);
            Sent = true;
        }
    }

    private static async Task<(JsonNode?, string?)> ReadAsync(HttpContent content, CancellationToken ct)
    {
        if (content.Headers.ContentLength > MaxResponseBytes)
            return (null, "response too large");

        using var stream = await content.ReadAsStreamAsync(ct).ConfigureAwait(false);
        using var output = new MemoryStream();
        var buffer = new byte[81920];
        int read;
        while ((read = await stream.ReadAsync(buffer, ct).ConfigureAwait(false)) > 0)
        {
            if (output.Length + read > MaxResponseBytes)
                return (null, "response too large");
            output.Write(buffer, 0, read);
        }

        try
        {
            var json = StrictUtf8.GetString(output.GetBuffer(), 0, (int)output.Length);
            return (string.IsNullOrWhiteSpace(json) ? null : JsonNode.Parse(json), null);
        }
        catch (JsonException) { return (null, "invalid response"); }
        catch (DecoderFallbackException) { return (null, "invalid response"); }
    }

    private static string? AddError(JsonNode? validation, string instance)
    {
        IEnumerable<string?> messages = validation is JsonArray array
            ? array.Select(row => ArrSearchMapping.Str((row as JsonObject)?["errorMessage"]))
            : new[] { ArrSearchMapping.Str((validation as JsonObject)?["message"]) };
        foreach (var message in messages)
        {
            if (message == null)
                continue;
            if (message.Contains("already been added", StringComparison.OrdinalIgnoreCase)
                || message.Contains("already exists", StringComparison.OrdinalIgnoreCase))
                return $"Already in {instance}.";
            if (message.Contains("quality profile", StringComparison.OrdinalIgnoreCase))
                return $"That quality profile is not valid on {instance}.";
            if (message.Contains("root folder", StringComparison.OrdinalIgnoreCase)
                || message.Contains("path", StringComparison.OrdinalIgnoreCase))
                return $"That root folder is not valid on {instance}.";
        }
        return null;
    }

    private sealed class RejectedAddressException : Exception { }
    private sealed class StaleConfigurationException : Exception { }
}

internal sealed record ArrHttpResult(JsonNode? Node, string? Error, bool OutcomeUnknown = false,
    bool ConnectionLostAfterSend = false, bool ReleaseCacheMiss = false)
{
    /// <summary>The arr returned HTTP 500 after JE sent the write body.</summary>
    public bool SentInternalServerError { get; init; }

    public bool IsWriteUncertain => OutcomeUnknown || ConnectionLostAfterSend;
}
