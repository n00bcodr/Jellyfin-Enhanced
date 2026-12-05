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

    public async Task<(JsonNode? Node, string? Error)> SendAsync(ArrInstance instance, HttpMethod method,
        string pathAndQuery, JsonNode? body, TimeSpan timeout, CancellationToken ct, bool add = false, long? generation = null)
    {
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(timeout);
        var token = limit.Token;
        try
        {
            var url = instance.Url.Trim().TrimEnd('/');
            if (!await ArrUrlGuard.IsAllowedSearchUrlAsync(url, token).ConfigureAwait(false))
                return Reject(instance);

            var target = new Uri(url + pathAndQuery);
            using var client = factory.CreateClient(ClientName);
            client.Timeout = Timeout.InfiniteTimeSpan;
            using var request = new HttpRequestMessage(method, target);
            request.Headers.Accept.ParseAdd("application/json");
            request.Headers.TryAddWithoutValidation("X-Api-Key", instance.ApiKey.Trim());
            if (body != null)
                request.Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");

            if (generation.HasValue && generation.Value != ArrInstanceConfiguration.Generation)
                return (null, ArrInstanceConfiguration.ConfigurationChanged);

            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false);
            var status = (int)response.StatusCode;
            if (status is >= 300 and < 400 || (response.RequestMessage?.RequestUri is { } effective && effective != target))
                return (null, "redirected (redirects are not followed)");
            if (status is 401 or 403)
                return (null, $"authentication failed ({status})");
            if (!response.IsSuccessStatusCode)
            {
                var fallback = $"HTTP {status}";
                if (add && status is 400 or 409 or 422)
                {
                    var (validation, _) = await ReadAsync(response.Content, token).ConfigureAwait(false);
                    return (null, AddError(validation, instance.Name) ?? fallback);
                }
                return (null, fallback);
            }

            // Write endpoints have no response payload in JE, except Add which returns the arr id.
            if (method != HttpMethod.Get && !add)
                return (null, null);

            return await ReadAsync(response.Content, token).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (OperationCanceledException) { return (null, "timeout"); }
        catch (HttpRequestException ex) when (ex.InnerException is RejectedAddressException) { return Reject(instance); }
        catch (HttpRequestException) { return (null, "network error"); }
        catch (IOException) { return (null, "network error"); }
        catch (Exception ex)
        {
            logger.Error($"[Arr Search] {method} on {instance.Name}: {ex.GetType().Name}");
            return (null, "internal error");
        }
    }

    private (JsonNode?, string) Reject(ArrInstance instance)
    {
        logger.Error($"[Arr Search] {instance.Name} URL rejected by the address guard");
        return (null, Rejected);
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
}
