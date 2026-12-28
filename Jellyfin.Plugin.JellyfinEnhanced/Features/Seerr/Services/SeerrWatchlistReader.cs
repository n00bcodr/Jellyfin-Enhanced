using System;
using System.Collections.Generic;
using System.Globalization;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services
{
    // Reads one user's Seerr watchlist. The endpoint takes only `page`: Seerr 3.x rejects
    // `take` (and any other unknown query parameter) with HTTP 400, and the page size is
    // fixed by Seerr. Pages are followed using the response's own `totalPages`.
    internal static class SeerrWatchlistReader
    {
        // Seerr's fixed watchlist page size, used only when a response has no totalPages.
        private const int FallbackPageSize = 20;
        private const int MaxPages = 1000;

        /// <summary>
        /// All items on the user's Seerr watchlist as "movie:603" style keys, or null when any
        /// page or any row of it could not be read, so an unreadable list is never mistaken for an empty one.
        /// </summary>
        /// <param name="isShort">For who takes a title that is missing for one that was removed: with it the answer is also null when
        /// fewer titles are listed than any page says there are, and it is told both numbers. (Seerr leaves out what Plex lists
        /// without a TMDB id, but counts it, so such a list stays short.)</param>
        public static async Task<HashSet<string>?> ReadKeysAsync(
            HttpClient httpClient, string seerrUrl, string seerrUserId, string apiKey,
            Action<string>? log = null, CancellationToken cancellationToken = default, Action<int, int>? isShort = null)
        {
            var keys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var titles = 0;
            try
            {
                for (var page = 1; page <= MaxPages; page++)
                {
                    var uri = $"{seerrUrl.TrimEnd('/')}/api/v1/user/{seerrUserId}/watchlist?page={page}";
                    using var request = SeerrHttpHelper.BuildRequest(HttpMethod.Get, uri, apiKey, seerrUserId);
                    using var response = await httpClient.SendAsync(request, cancellationToken).ConfigureAwait(false);
                    var (content, error) = await SeerrHttpHelper.ReadResponseAsync(response, uri, cancellationToken).ConfigureAwait(false);
                    if (error != null)
                    {
                        log?.Invoke($"Seerr watchlist fetch failed: code={error.Code} status={error.HttpStatus}");
                        return null;
                    }

                    var json = JsonSerializer.Deserialize<JsonElement>(content!);
                    if (!json.TryGetProperty("results", out var results) || results.ValueKind != JsonValueKind.Array)
                    {
                        log?.Invoke("Seerr watchlist response has no results array");
                        return null;
                    }

                    var count = 0;
                    foreach (var item in results.EnumerateArray())
                    {
                        count++;
                        if (KeyOf(item) is not { } key)
                        {
                            // It may be any title, so none can be said to be missing from the list.
                            log?.Invoke("Seerr watchlist has a row without a usable type or TMDB id");
                            return null;
                        }

                        keys.Add(key);
                    }

                    // The most any page names: when Plex does not answer Seerr about a later one, Seerr says that there are none at all.
                    if (json.TryGetProperty("totalResults", out var named) && named.ValueKind == JsonValueKind.Number && named.TryGetInt32(out var there)) titles = Math.Max(titles, there);

                    if (json.TryGetProperty("totalPages", out var total) && total.ValueKind == JsonValueKind.Number)
                    {
                        if (page >= total.GetInt32()) return Checked();
                    }
                    else if (count < FallbackPageSize)
                    {
                        return Checked();
                    }
                }

                HashSet<string>? Checked()
                {
                    if (isShort == null || keys.Count >= titles) return keys;
                    isShort(keys.Count, titles);
                    return null;
                }

                log?.Invoke("Seerr watchlist pagination safety cap hit");
                return null;
            }
            catch (Exception ex)
            {
                log?.Invoke($"Error fetching Seerr watchlist: {ex.Message}");
                return null;
            }
        }

        // Null when the row does not say which title it is. The id may be a number or the same number as text.
        private static string? KeyOf(JsonElement item)
        {
            if (item.ValueKind != JsonValueKind.Object
                || !item.TryGetProperty("mediaType", out var type) || type.ValueKind != JsonValueKind.String || type.GetString() is not ("movie" or "tv")
                || !item.TryGetProperty("tmdbId", out var id) || id.ValueKind is not (JsonValueKind.Number or JsonValueKind.String)
                || !int.TryParse(id.ToString(), NumberStyles.None, CultureInfo.InvariantCulture, out var tmdbId) || tmdbId <= 0)
            {
                return null;
            }

            return WatchlistSyncPlanner.Key(type.GetString()!, tmdbId);
        }
    }
}
