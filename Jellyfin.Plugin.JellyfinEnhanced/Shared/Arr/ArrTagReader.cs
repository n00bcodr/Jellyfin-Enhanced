using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr
{
    /// <summary>The tags of a Sonarr or Radarr library, for the tag sync task.</summary>
    internal sealed class ArrTagReader(IHttpClientFactory clients, Logger logger)
    {
        // HttpClient's default.
        private static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(100);

        /// <summary>A tag as both servers list it.</summary>
        private sealed class ArrTag
        {
            [JsonPropertyName("id")]
            public int Id { get; set; }

            [JsonPropertyName("label")]
            public string Label { get; set; } = string.Empty;
        }

        /// <summary>Reads every title and the names of its tags.</summary>
        /// <typeparam name="TItem">The title as the server lists it.</typeparam>
        /// <param name="service">Sonarr or Radarr, for the log.</param>
        /// <param name="url">The instance's address.</param>
        /// <param name="apiKey">Its key.</param>
        /// <param name="listPath">The list of titles below <c>/api/v3/</c>.</param>
        /// <param name="tagIds">A title's tag ids.</param>
        /// <param name="ct">The task's cancellation, which is passed on as such.</param>
        /// <returns>The titles that have tags, or null when the server could not be read (refused URL, error status,
        /// network error, timeout or unreadable body), so a caller can tell "no tags" from "unknown".</returns>
        internal async Task<List<(TItem Item, List<string> Tags)>?> ReadAsync<TItem>(
            string service, string url, string apiKey, string listPath, Func<TItem, List<int>> tagIds, CancellationToken ct)
        {
            // SSRF guard: reject before any outbound request so scheduled-task callers
            // cannot be pointed at metadata targets via instance URL.
            if (!await ArrUrlGuard.IsAllowedUrlAsync(url, ct).ConfigureAwait(false))
            {
                logger.Error($"[ArrTags] Refusing to fetch {service} tags — {ArrUrlGuard.Rejected}: {url}");
                return null;
            }

            try
            {
                logger.Info($"[ArrTags] Fetching {service} tags from {url}");
                if (await ListAsync<ArrTag>(service, url, apiKey, "tag", ct).ConfigureAwait(false) is not { } tags) return null;
                var labels = tags.ToDictionary(tag => tag.Id, tag => tag.Label);
                if (await ListAsync<TItem>(service, url, apiKey, listPath, ct).ConfigureAwait(false) is not { } items) return null;
                logger.Info($"[ArrTags] Found {tags.Count} tags and {items.Count} titles in {service}");
                return items
                    .Select(item => (Item: item, Tags: tagIds(item).Where(labels.ContainsKey).Select(id => labels[id]).ToList()))
                    .Where(entry => entry.Tags.Count > 0)
                    .ToList();
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                // The scheduled task's cancellation path has to see it, not an empty "success".
                throw;
            }
            catch (HttpRequestException ex)
            {
                logger.Error($"[ArrTags] Network error fetching {service} tags: {ex.Message}");
            }
            catch (TaskCanceledException ex)
            {
                logger.Error($"[ArrTags] Timeout fetching {service} tags: {ex.Message}");
            }
            catch (JsonException ex)
            {
                logger.Error($"[ArrTags] Invalid JSON from {service} while fetching tags: {ex.Message}");
            }
            catch (Exception ex)
            {
                logger.Error($"[ArrTags] Unexpected error fetching {service} tags: {ex.Message}");
            }

            return null;
        }

        // A redirect to another host never gets the API key. Null, and logged, on an error status.
        private async Task<List<T>?> ListAsync<T>(string service, string url, string apiKey, string path, CancellationToken ct)
        {
            using var response = await ConfiguredAddressHttp.SendAsync(
                clients,
                $"{url.TrimEnd('/')}/api/v3/{path}",
                target =>
                {
                    var request = new HttpRequestMessage(HttpMethod.Get, target);
                    request.Headers.Add("X-Api-Key", apiKey);
                    return request;
                },
                RequestTimeout,
                ct).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode)
            {
                logger.Error($"[ArrTags] Failed to fetch the {path} list of {service}. Status: {response.StatusCode}");
                return null;
            }

            return JsonSerializer.Deserialize<List<T>>(await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false))
                ?? throw new JsonException("null body");
        }
    }
}
