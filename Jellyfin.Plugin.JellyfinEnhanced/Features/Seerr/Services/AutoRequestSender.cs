using System;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services
{
    /// <summary>How an automatic request ended.</summary>
    internal enum AutoRequestResult
    {
        /// <summary>No address could be sent the request, none lists the watcher, or it is not allowed any more.</summary>
        NotSent,

        /// <summary>Seerr said no.</summary>
        Refused,

        /// <summary>Seerr may have made the request: it was sent, and no clear answer came back.</summary>
        Unknown,

        /// <summary>Seerr answered 202: all of it is already there or requested, and no request was made.</summary>
        NothingToRequest,

        /// <summary>Seerr made the request.</summary>
        Requested,
    }

    /// <summary>
    /// Sends the requests of the automatic movie and season services, as the Seerr user of the watcher.
    /// The next address gets a request only when it provably was not sent (<see cref="SeerrRequestOutcomes.IsProvablyUnsent"/>), as
    /// in the Seerr proxy: the addresses usually lead to one Seerr. A user id belongs to the address it was read from, because
    /// another Seerr numbers its users differently: each address is asked for its own, and it is kept for the configured time and
    /// only for that address and API key.
    /// </summary>
    internal sealed class AutoRequestSender
    {
        private readonly IHttpClientFactory _httpClientFactory;
        private readonly Logger _logger;
        private readonly string _logTag;
        private readonly Func<PluginConfiguration, bool> _isOn;
        private readonly BoundedMap<(string JellyfinUserId, string Address), (string ApiKeyHash, string SeerrUserId, DateTime CachedAt, long Generation)> _ids = new(4096);

        /// <summary>
        /// Creates a sender with an empty id cache for one service.
        /// </summary>
        /// <param name="httpClientFactory">Client source for Seerr calls.</param>
        /// <param name="logger">Plugin logger.</param>
        /// <param name="logTag">The service's log prefix, brackets included.</param>
        /// <param name="isOn">Whether the settings have the service's own switch on.</param>
        internal AutoRequestSender(IHttpClientFactory httpClientFactory, Logger logger, string logTag, Func<PluginConfiguration, bool> isOn)
        {
            _httpClientFactory = httpClientFactory;
            _logger = logger;
            _logTag = logTag;
            _isOn = isOn;
        }

        /// <summary>
        /// Makes one request in Seerr.
        /// </summary>
        /// <param name="jellyfinUserId">The watcher, with or without dashes.</param>
        /// <param name="body">The body of Seerr's <c>POST /api/v1/request</c>.</param>
        /// <param name="config">The Seerr addresses, API key and cache settings.</param>
        /// <returns>How it ended.</returns>
        internal async Task<AutoRequestResult> SendAsync(string jellyfinUserId, object body, PluginConfiguration config)
        {
            var json = JsonSerializer.Serialize(body);
            var result = await SendJsonAsync(jellyfinUserId, json, config).ConfigureAwait(false);
            if (result is AutoRequestResult.Requested or AutoRequestResult.Unknown) SeerrCaches.ForgetTitle(SeerrCaches.TitleOf(json));
            return result;
        }

        private async Task<AutoRequestResult> SendJsonAsync(string jellyfinUserId, string bodyJson, PluginConfiguration config)
        {
            var urls = SeerrAddresses.Parse(config.JellyseerrUrls, SeerrAddressSeparators.LinesAndCommas);
            var httpClient = SeerrHttpHelper.CreateClient(_httpClientFactory);
            var userKnown = false;

            foreach (var url in urls)
            {
                var seerrUserId = await GetIdAsync(httpClient, url, jellyfinUserId, config);
                if (seerrUserId == null)
                {
                    continue;
                }

                userKnown = true;
                if (!IsStillAllowed(jellyfinUserId))
                {
                    _logger.Info($"{_logTag} Not requesting for Jellyfin user {jellyfinUserId}: it was switched off, or they were blocked, meanwhile");
                    return AutoRequestResult.NotSent;
                }

                try
                {
                    var requestUri = $"{url}/api/v1/request";
                    using var request = SeerrHttpHelper.BuildRequest(HttpMethod.Post, requestUri, config.JellyseerrApiKey, seerrUserId, bodyJson);
                    using var response = await httpClient.SendAsync(request);
                    var (json, error) = await SeerrHttpHelper.ReadResponseAsync(response, requestUri);
                    if (json != null && !SeerrRequestOutcomes.ConfirmsWrite(json, (int)response.StatusCode))
                    {
                        error = SeerrError.UnusableWriteAnswer((int)response.StatusCode, requestUri);
                    }

                    if (error == null)
                    {
                        return response.StatusCode == HttpStatusCode.Accepted ? AutoRequestResult.NothingToRequest : AutoRequestResult.Requested;
                    }

                    _logger.Warning($"{_logTag} Jellyseerr request failed: code={error.Code} status={error.HttpStatus} cf-ray={error.CfRay} — {error.Message}");
                    return SeerrRequestOutcomes.ForUpstreamError(error) == SeerrRequestOutcome.Rejected ? AutoRequestResult.Refused : AutoRequestResult.Unknown;
                }
                catch (Exception ex)
                {
                    _logger.Error($"{_logTag} Exception while requesting from Jellyseerr at {url}: {ex.Message}");
                    if (!SeerrRequestOutcomes.IsProvablyUnsent(ex))
                    {
                        return AutoRequestResult.Unknown;
                    }
                }
                finally
                {
                    SeerrCaches.ForgetRequests();
                }
            }

            if (!userKnown)
            {
                _logger.Warning($"{_logTag} Could not find Jellyseerr user for Jellyfin user {jellyfinUserId}");
            }

            return AutoRequestResult.NotSent;
        }

        // The services ask the same before they look a title up, which takes a while: the settings may have been saved since.
        private bool IsStillAllowed(string jellyfinUserId)
            => JellyfinEnhanced.Instance?.Configuration is { JellyseerrEnabled: true } now && _isOn(now) && !SeerrUserLookup.IsJellyseerrImportBlocked(jellyfinUserId, now);

        /// <summary>The watcher's user id at one address, or null when it does not list them or cannot be read.</summary>
        private async Task<string?> GetIdAsync(HttpClient httpClient, string url, string jellyfinUserId, PluginConfiguration config)
        {
            var normalizedJellyfinUserId = jellyfinUserId.Replace("-", string.Empty).ToLowerInvariant();
            var cacheEnabled = !config.JellyseerrDisableCache;
            var cacheKey = (normalizedJellyfinUserId, url);
            var apiKeyHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(config.JellyseerrApiKey)));
            var ttl = TimeSpan.FromMinutes(Math.Max(1, config.JellyseerrUserIdCacheTtlMinutes));
            // Also with nothing kept: a number is kept only when it is known which database it is from.
            cacheEnabled = cacheEnabled && await SeerrDatabases.IsStillAsync(_httpClientFactory, url, config.JellyseerrApiKey, forWrite: true);
            var generation = SeerrCaches.UserCacheGeneration;
            if (cacheEnabled
                && _ids.TryGetValue(cacheKey, out var cached)
                && cached.ApiKeyHash == apiKeyHash
                && cached.Generation == generation
                && DateTime.UtcNow - cached.CachedAt < ttl)
            {
                return cached.SeerrUserId;
            }

            try
            {
                var (seerrUserId, error) = await SeerrLinkedUsers.FindAsync(httpClient, url, config.JellyseerrApiKey, normalizedJellyfinUserId, CancellationToken.None);
                if (error != null)
                {
                    _logger.Warning($"{_logTag} Failed to fetch users from Jellyseerr: code={error.Code} status={error.HttpStatus} cf-ray={error.CfRay} — {error.Message}");
                    return null;
                }

                if (seerrUserId != null)
                {
                    if (cacheEnabled)
                    {
                        _ids[cacheKey] = (apiKeyHash, seerrUserId, DateTime.UtcNow, generation);
                    }

                    return seerrUserId;
                }

                _logger.Warning($"{_logTag} No Jellyseerr user found for Jellyfin user {jellyfinUserId}");
            }
            catch (Exception ex)
            {
                _logger.Error($"{_logTag} Exception while trying to get Jellyseerr user ID from {url}: {ex.Message}");
            }

            return null;
        }
    }
}
