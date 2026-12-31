using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    /// <summary>The titles one Seerr user requested, for lists that show a user only their own requests.</summary>
    internal static class SeerrOwnRequests
    {
        private const int PageSize = 200;

        /// <summary>
        /// Reads every request of a Seerr user, as that user, page by page, from the first configured address that answers all of
        /// them.
        /// </summary>
        /// <param name="httpClientFactory">Makes the Seerr client.</param>
        /// <param name="config">The plugin configuration (Seerr addresses and API key).</param>
        /// <param name="seerrUserId">The user, as Seerr numbers them.</param>
        /// <param name="logger">Names the address that failed.</param>
        /// <param name="ct">Stops the read when nobody waits for it.</param>
        /// <returns>The titles as ("movie"|"tv", TMDB id), or null when no address could be read: that is not "none".</returns>
        internal static async Task<HashSet<(string MediaType, int TmdbId)>?> ReadAsync(
            IHttpClientFactory httpClientFactory, PluginConfiguration config, string seerrUserId, Logger logger, CancellationToken ct)
        {
            var client = SeerrHttpHelper.CreateClient(httpClientFactory);
            client.Timeout = TimeSpan.FromSeconds(15);
            foreach (var url in SeerrAddresses.Parse(config.JellyseerrUrls, SeerrAddressSeparators.LinesAndCommas))
            {
                try
                {
                    return await ReadAsync(client, url, config.JellyseerrApiKey, seerrUserId, ct).ConfigureAwait(false);
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested)
                {
                    throw;
                }
                catch (Exception ex)
                {
                    logger.Warning($"[Seerr] Could not read a user's Seerr requests from {url}: {ex.Message}");
                }
            }

            return null;
        }

        /// <summary>Reads every request of a Seerr user, as that user, from one address. Throws when it could not read all of them.</summary>
        /// <param name="client">The Seerr client.</param>
        /// <param name="address">The address, as <see cref="SeerrAddresses.Parse"/> gives it.</param>
        /// <param name="apiKey">The API key.</param>
        /// <param name="seerrUserId">The user, as Seerr numbers them.</param>
        /// <param name="ct">Stops the read when nobody waits for it.</param>
        /// <returns>The titles as ("movie"|"tv", TMDB id).</returns>
        internal static async Task<HashSet<(string MediaType, int TmdbId)>> ReadAsync(HttpClient client, string address, string apiKey, string seerrUserId, CancellationToken ct)
        {
            var titles = new HashSet<(string MediaType, int TmdbId)>();
            await SeerrRequestPages.ReadAsync(client, address, apiKey, seerrUserId, PageSize, int.MaxValue, row =>
            {
                if (OwnTitle(row, seerrUserId) is { } title) titles.Add(title);
            }, ct).ConfigureAwait(false);
            return titles;
        }

        /// <summary>
        /// A page of requests without the rows of anyone else. A Seerr that ignores <c>requestedBy</c>, or something in front of it,
        /// must not widen what a user sees.
        /// </summary>
        /// <param name="page">Seerr's answer.</param>
        /// <param name="seerrUserId">The user, as Seerr numbers them.</param>
        /// <returns>The answer as it was when every row is the user's; else one with their rows and the number of those as its total. Dropped is how many are gone.</returns>
        internal static (string Page, int Dropped) KeepOwn(string page, string seerrUserId)
        {
            using var doc = JsonDocument.Parse(page);
            if (Member(doc.RootElement, "results") is not { ValueKind: JsonValueKind.Array } rows) return (page, 0);
            var own = rows.EnumerateArray().Where(row => IsBy(row, seerrUserId)).ToList();
            var dropped = rows.GetArrayLength() - own.Count;
            return dropped == 0 ? (page, 0) : (JsonSerializer.Serialize(new { pageInfo = new { results = own.Count }, results = own }), dropped);
        }

        /// <summary>Whether a request names this user as its requester: an object with their id, or the id alone. A row that names nobody is nobody's.</summary>
        internal static bool IsBy(JsonElement row, string seerrUserId)
            => Member(row, "requestedBy") is { } requester
                && (requester.ValueKind == JsonValueKind.Object ? Member(requester, "id") : requester)?.ToString() == seerrUserId;

        /// <summary>A row's title, or null when it names none or belongs to someone else. The title's kind is on the request, or only on its media.</summary>
        private static (string MediaType, int TmdbId)? OwnTitle(JsonElement row, string seerrUserId)
        {
            if (!IsBy(row, seerrUserId)) return null;
            if (Member(row, "media") is not { } media || Member(media, "tmdbId") is not { ValueKind: JsonValueKind.Number } id || !id.TryGetInt32(out var tmdbId)) return null;
            var type = (Member(row, "type") ?? Member(media, "mediaType"))?.ToString();
            return type is "movie" or "tv" ? (type, tmdbId) : null;
        }

        private static JsonElement? Member(JsonElement element, string name)
            => element.ValueKind == JsonValueKind.Object && element.TryGetProperty(name, out var value) && value.ValueKind != JsonValueKind.Null ? value : null;
    }
}
