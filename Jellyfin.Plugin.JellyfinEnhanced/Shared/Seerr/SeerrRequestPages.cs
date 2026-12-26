using System;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    /// <summary>Reads Seerr's list of requests page by page to its end, however long ago the first one was made.</summary>
    internal static class SeerrRequestPages
    {
        // More pages than any server has requests for: an address that answers the same full page for ever is not read for ever.
        private const int MaxPages = 500;

        /// <summary>Hands every request of the list to <paramref name="read"/>. Throws when the list could not be read to its end.</summary>
        /// <param name="client">The Seerr client.</param>
        /// <param name="address">The address, as <see cref="SeerrAddresses.Parse"/> gives it.</param>
        /// <param name="apiKey">The API key.</param>
        /// <param name="seerrUserId">Whose requests, asked for as that user; null for everybody's.</param>
        /// <param name="pageSize">How many requests are asked for at a time.</param>
        /// <param name="most">How many of the newest are enough.</param>
        /// <param name="read">Called with each request; the element lives only as long as the call.</param>
        /// <param name="ct">Stops the read when nobody waits for it.</param>
        /// <returns>A task that ends with the list.</returns>
        internal static async Task ReadAsync(HttpClient client, string address, string apiKey, string? seerrUserId, int pageSize, int most, Action<JsonElement> read, CancellationToken ct)
        {
            var whose = seerrUserId == null ? "&sort=added&filter=all" : $"&requestedBy={Uri.EscapeDataString(seerrUserId)}";
            var seen = 0;
            for (var page = 0; page < MaxPages; page++)
            {
                var requestUri = $"{address}/api/v1/request?take={pageSize}&skip={seen}{whose}";
                using var request = SeerrHttpHelper.BuildRequest(HttpMethod.Get, requestUri, apiKey, seerrUserId);
                using var response = await client.SendAsync(request, ct).ConfigureAwait(false);
                var (json, error) = await SeerrHttpHelper.ReadResponseAsync(response, requestUri, ct).ConfigureAwait(false);
                if (json == null)
                    throw new HttpRequestException(error == null ? "no answer" : $"code={error.Code} status={error.HttpStatus} cf-ray={error.CfRay} — {error.Message}");
                using var doc = JsonDocument.Parse(json);
                var results = doc.RootElement.GetProperty("results");
                foreach (var row in results.EnumerateArray()) read(row);
                var rows = results.GetArrayLength();
                seen += rows;
                var total = SeerrUserPages.Total(doc.RootElement.TryGetProperty("pageInfo", out var info) ? info : null);
                if (rows == 0 || seen >= most || (total is { } all ? seen >= all : rows < pageSize))
                    return;
            }

            throw new HttpRequestException($"not at its end after {MaxPages} pages");
        }
    }
}
