using System;
using System.Collections.Generic;
using System.Globalization;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    /// <summary>
    /// Which Seerr user belongs to which Jellyfin user, from the user list of one Seerr address. The ids are that Seerr's own:
    /// never use them at another address. Blocked users, imports and caches are the caller's business.
    /// </summary>
    internal static class SeerrLinkedUsers
    {
        /// <summary>Somebody's account in Seerr.</summary>
        /// <param name="Id">Its number. A Seerr with a new database counts from 1 again.</param>
        /// <param name="MadeAt">When it was made, in UTC; null when Seerr does not say.</param>
        internal sealed record Account(string Id, DateTime? MadeAt);

        /// <summary>Every linked user. A network failure or an answer that is no JSON throws.</summary>
        /// <param name="httpClient">A Seerr client.</param>
        /// <param name="address">The address, as <see cref="SeerrAddresses.Parse"/> gives it.</param>
        /// <param name="apiKey">The API key.</param>
        /// <param name="ct">Stops the read.</param>
        /// <returns>The account by Jellyfin id without dashes (in any case), or why the whole list could not be read.</returns>
        internal static async Task<(Dictionary<string, Account>? Links, SeerrError? Error)> ReadAllAsync(HttpClient httpClient, string address, string apiKey, CancellationToken ct)
        {
            var links = new Dictionary<string, Account>(StringComparer.OrdinalIgnoreCase);
            var error = await SeerrUserPages.ReadAsync(address, uri => ReadPageAsync(httpClient, uri, apiKey, links, null, ct)).ConfigureAwait(false);
            return error == null ? (links, null) : (null, error);
        }

        /// <summary>One user's Seerr id, reading only as far as the page that has it. Throws as <see cref="ReadAllAsync"/>.</summary>
        /// <param name="httpClient">A Seerr client.</param>
        /// <param name="address">The address, as <see cref="SeerrAddresses.Parse"/> gives it.</param>
        /// <param name="apiKey">The API key.</param>
        /// <param name="jellyfinId">The Jellyfin user, without dashes.</param>
        /// <param name="ct">Stops the read.</param>
        /// <returns>The id; null without an error when Seerr does not list the user.</returns>
        internal static async Task<(string? SeerrId, SeerrError? Error)> FindAsync(HttpClient httpClient, string address, string apiKey, string jellyfinId, CancellationToken ct)
        {
            var links = new Dictionary<string, Account>(StringComparer.OrdinalIgnoreCase);
            var error = await SeerrUserPages.ReadAsync(address, uri => ReadPageAsync(httpClient, uri, apiKey, links, jellyfinId, ct)).ConfigureAwait(false);
            return (links.GetValueOrDefault(jellyfinId)?.Id, error);
        }

        // Adds the links of one page.
        private static async Task<SeerrUserPages.Page> ReadPageAsync(HttpClient httpClient, string requestUri, string apiKey, Dictionary<string, Account> links, string? wanted, CancellationToken ct)
        {
            using var request = SeerrHttpHelper.BuildRequest(HttpMethod.Get, requestUri, apiKey);
            using var response = await httpClient.SendAsync(request, ct).ConfigureAwait(false);
            var (json, error) = await SeerrHttpHelper.ReadResponseAsync(response, requestUri, ct).ConfigureAwait(false);
            if (error != null)
            {
                return new SeerrUserPages.Page(0, null, Error: error);
            }

            using var doc = JsonDocument.Parse(json!);
            if (!doc.RootElement.TryGetProperty("results", out var results))
            {
                return new SeerrUserPages.Page(0, null, Error: SeerrUserListDownloads.NoUserList(requestUri));
            }

            foreach (var user in results.EnumerateArray())
            {
                if (user.TryGetProperty("jellyfinUserId", out var linkedTo)
                    && user.TryGetProperty("id", out var id)
                    && linkedTo.GetString()?.Replace("-", string.Empty) is { Length: > 0 } jellyfinId)
                {
                    links[jellyfinId] = new Account(id.GetInt32().ToString(), MadeAt(user));
                }
            }

            JsonElement? pageInfo = doc.RootElement.TryGetProperty("pageInfo", out var info) ? info : null;
            return new SeerrUserPages.Page(results.GetArrayLength(), SeerrUserPages.Total(pageInfo), Found: wanted != null && links.ContainsKey(wanted));
        }

        private static DateTime? MadeAt(JsonElement user)
            => user.TryGetProperty("createdAt", out var made) && made.ValueKind == JsonValueKind.String
                && DateTimeOffset.TryParse(made.GetString(), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var at) ? at.UtcDateTime : null;
    }
}
