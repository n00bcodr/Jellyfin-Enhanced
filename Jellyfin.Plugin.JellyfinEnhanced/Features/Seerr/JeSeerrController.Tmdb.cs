using Microsoft.AspNetCore.Mvc;
using System.Collections.Concurrent;
using Jellyfin.Data;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Auth;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr
{
    public partial class JeSeerrController
    {
        [HttpGet("tmdb/{**apiPath}")]
        [Authorize]
        public async Task<IActionResult> ProxyTmdbRequest(string apiPath)
        {
            // Parental ratings (#581): for a restricted user the raw TMDB passthrough
            // is limited to title-free lookups; single-title lookups are gated on
            // that title and anything else (search, discover, trending, lists) is
            // refused, because it would return titles unfiltered.
            // Nothing but a successful upstream response may be kept by the browser,
            // and even that is revalidated (so re-gated) on every use.
            Response.Headers["Cache-Control"] = "no-store";

            // For every caller and before anything else: Kestrel hands the path over decoded, so
            // "%2e%2e" or "%3F" would otherwise leave /3/ or carry a query of its own.
            if (!Shared.Tmdb.TmdbApiPath.IsPlain(apiPath))
            {
                return BadRequest("Invalid TMDB path.");
            }

            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || string.IsNullOrEmpty(config.TMDB_API_KEY))
            {
                return StatusCode(503, "TMDB API key is not configured.");
            }

            var tmdbCallerId = UserHelper.GetCurrentUserId(User)?.ToString();
            // Rebuilt from the DECODED names and values, so a percent-encoded name is checked as what it means.
            // The key is the server's own: a caller's is dropped.
            var parameters = HttpContext.Request.Query
                .Where(kv => !string.Equals(kv.Key, "api_key", StringComparison.OrdinalIgnoreCase))
                .SelectMany(kv => kv.Value, (kv, value) => $"{Uri.EscapeDataString(kv.Key)}={Uri.EscapeDataString(value ?? string.Empty)}")
                .ToList();
            var queryString = parameters.Count > 0 ? "?" + string.Join("&", parameters) : string.Empty;
            if (_parentalFilter.TryGetRestrictedPolicy(tmdbCallerId, out _, _requestUsers.Get))
            {
                // The route captures only the path; the query matters too: append_to_response
                // would add whole title lists. Only a small set of harmless parameters passes.
                var allowedKeys = new[] { "language", "page", "region", "include_adult", "query" };
                if (HttpContext.Request.Query.Keys.Any(k => !allowedKeys.Contains(k, StringComparer.OrdinalIgnoreCase)))
                {
                    return ParentalBlockedResult();
                }
                switch (Shared.Parental.SeerrParentalFilter.ClassifyTmdbPassthrough(apiPath, out var gatedType, out var gatedId))
                {
                    case Shared.Parental.SeerrParentalFilter.TmdbAccess.Deny:
                        return ParentalBlockedResult();
                    case Shared.Parental.SeerrParentalFilter.TmdbAccess.GateTitle:
                        if (await _parentalFilter.IsBlockedAsync(gatedType, gatedId, tmdbCallerId, default, _requestUsers.Get))
                        {
                            return ParentalBlockedResult();
                        }
                        break;
                    case Shared.Parental.SeerrParentalFilter.TmdbAccess.GateAbout:
                        if (await _parentalFilter.IsAboutBlockedAsync(gatedType, gatedId.ToString(System.Globalization.CultureInfo.InvariantCulture), tmdbCallerId, _libraryItemLookup, _requestUsers.Get, HttpContext.RequestAborted))
                        {
                            return ParentalBlockedResult();
                        }
                        break;
                }
            }

            try
            {
                // Gating above has already run for this caller; the server cache is
                // keyed on what goes upstream (see TmdbResponseCache for why that
                // is account-safe).
                // bundle: a cold title lookup (or one of its release dates /
                // watch providers / reviews) fetches the whole set in one
                // TMDB call, which the details page's sibling requests join.
                var response = await _tmdbResponseCache.GetAsync(apiPath, queryString, config.TMDB_API_KEY, HttpContext.RequestAborted, bundle: true);

                if (response.IsSuccess)
                {
                    // Before the 304 below: the ETag describes the unredacted body, so a
                    // browser's copy from before the title was guarded must not be reused.
                    if (_spoilerSeerrRedactor.TryRedactTmdb(response.Content, apiPath, tmdbCallerId, HttpContext, out var redactedBody, _requestUsers))
                    {
                        Response.Headers["Cache-Control"] = "no-store";
                        return Content(redactedBody, "application/json");
                    }

                    // Browser cache: private + no-cache, so every reuse comes back
                    // here (parental gating above runs again) and costs only a 304
                    // when the body is unchanged. Varied on the auth headers so a
                    // shared browser profile never hands one account's response
                    // (restricted users get different results) to another.
                    Response.Headers["Cache-Control"] = "private, no-cache";
                    Response.Headers["Vary"] = "Authorization, X-Emby-Token, X-Jellyfin-User-Id";
                    Response.Headers["ETag"] = response.ETag;
                    if (Shared.Tmdb.TmdbResponseCache.IfNoneMatchMatches(Request.Headers["If-None-Match"], response.ETag))
                    {
                        return StatusCode(StatusCodes.Status304NotModified);
                    }
                    return Content(response.Content, "application/json");
                }

                return StatusCode(response.StatusCode, response.Content);
            }
            catch (OperationCanceledException) when (HttpContext.RequestAborted.IsCancellationRequested)
            {
                // Browser went away (navigated off, aborted a superseded fetch) -
                // expected under normal use, not a failure worth logging.
                return StatusCode(499);
            }
            catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException or IOException)
            {
                // Refused, unknown host, a broken answer, or HttpClient's timeout: TMDB's failure, not this server's.
                var reason = ex is OperationCanceledException ? "timed out" : ex.Message;
                if (OutageLog.IsNews("TMDB", reason)) _logger.Warning($"[TMDB] No answer from TMDB for '{apiPath}': {reason}");
                return StatusCode(502, "Failed to connect to TMDB.");
            }
            catch (Exception ex)
            {
                _logger.Error($"[TMDB] Failed to proxy TMDB request for '{apiPath}'. Error: {ex}");
                return StatusCode(500, "Failed to connect to TMDB.");
            }
        }

        /// <summary>
        /// Batched watch providers for Seerr cards: one request per screenful of
        /// cards instead of one TMDB passthrough call per card, returning only the
        /// region's flat-rate providers (what a card renders) rather than every
        /// region's full list.
        /// items: comma-separated "movie:{id}" / "tv:{id}" (distinct, max 100).
        /// region: two-letter code; defaults to the admin DEFAULT_REGION.
        /// Response: { "region": "US", "results": { "movie:603": [ { provider_id,
        /// provider_name, logo_path } ] | null } } where null means unavailable
        /// (upstream error, or refused to this caller by parental gating).
        /// </summary>
        [HttpGet("watch-providers")]
        [Authorize]
        public async Task<IActionResult> GetWatchProvidersBatch([FromQuery] string? items, [FromQuery] string? region)
        {
            Response.Headers["Cache-Control"] = "no-store";

            var config = JellyfinEnhanced.Instance?.Configuration;
            // Without a TMDB key the providers come from Seerr's own title detail.
            var useSeerr = config != null && string.IsNullOrEmpty(config.TMDB_API_KEY)
                && config.JellyseerrEnabled && !string.IsNullOrEmpty(config.JellyseerrUrls) && !string.IsNullOrEmpty(config.JellyseerrApiKey);
            if (config == null || (string.IsNullOrEmpty(config.TMDB_API_KEY) && !useSeerr))
            {
                return StatusCode(503, "Neither a TMDB API key nor the Seerr integration is configured.");
            }

            if (!Shared.Tmdb.WatchProvidersBatch.TryParseItems(items, out var requested, out var itemsError))
            {
                return BadRequest(itemsError);
            }

            var regionCode = string.IsNullOrEmpty(region) ? Shared.Tmdb.WatchProvidersBatch.DefaultRegion(config.DEFAULT_REGION) : region;
            if (!Shared.Tmdb.WatchProvidersBatch.IsValidRegion(regionCode))
            {
                return BadRequest("Invalid region.");
            }

            var apiKey = config.TMDB_API_KEY;
            var callerId = UserHelper.GetCurrentUserId(User)?.ToString();
            var restricted = _parentalFilter.TryGetRestrictedPolicy(callerId, out _, _requestUsers.Get);
            var aborted = HttpContext.RequestAborted;
            if (useSeerr)
            {
                LoadGuardsBeforeParallelReads(callerId);
            }

            var results = new ConcurrentDictionary<string, List<Shared.Tmdb.WatchProvidersBatch.Provider>?>(StringComparer.Ordinal);
            using var slots = new SemaphoreSlim(6);
            var failures = 0;
            string? lastError = null;

            async Task LoadAsync(Shared.Tmdb.WatchProvidersBatch.Item item)
            {
                await slots.WaitAsync(aborted).ConfigureAwait(false);
                try
                {
                    // The same per-caller parental gating the passthrough applies to
                    // {type}/{id}/watch/providers; anything refused stays null.
                    if (restricted)
                    {
                        switch (Shared.Parental.SeerrParentalFilter.ClassifyTmdbPassthrough(item.ApiPath, out var gatedType, out var gatedId))
                        {
                            case Shared.Parental.SeerrParentalFilter.TmdbAccess.Deny:
                                return;
                            case Shared.Parental.SeerrParentalFilter.TmdbAccess.GateTitle:
                                if (await _parentalFilter.IsBlockedAsync(gatedType, gatedId, callerId, aborted, _requestUsers.Get).ConfigureAwait(false))
                                {
                                    return;
                                }
                                break;
                            case Shared.Parental.SeerrParentalFilter.TmdbAccess.GateAbout:
                                // The library is asked only about a title the limit closes: a page of cards has a hundred of them.
                                if (await _parentalFilter.IsBlockedAsync(gatedType, gatedId, callerId, aborted, _requestUsers.Get).ConfigureAwait(false)
                                    && await _parentalFilter.IsAboutBlockedAsync(gatedType, gatedId.ToString(System.Globalization.CultureInfo.InvariantCulture), callerId, _libraryItemLookup, _requestUsers.Get, aborted).ConfigureAwait(false))
                                {
                                    return;
                                }
                                break;
                        }
                    }

                    if (useSeerr)
                    {
                        // The caller's Seerr detail: its response cache, Seerr user and
                        // permission checks. Anything but a readable 200 stays null.
                        var seerr = await ProxyJellyseerrRequest($"/api/v1/{item.MediaType}/{item.TmdbId}", HttpMethod.Get).ConfigureAwait(false);
                        if (seerr is ContentResult { StatusCode: null or 200, Content: { } seerrJson })
                        {
                            results[item.Key] = Shared.Tmdb.WatchProvidersBatch.ExtractSeerrFlatrate(seerrJson, regionCode);
                        }
                        return;
                    }

                    var response = await _tmdbResponseCache.GetAsync(item.ApiPath, string.Empty, apiKey, aborted).ConfigureAwait(false);
                    if (response.IsSuccess)
                    {
                        results[item.Key] = Shared.Tmdb.WatchProvidersBatch.FlatrateOf(response, regionCode);
                    }
                }
                catch (OperationCanceledException) when (aborted.IsCancellationRequested)
                {
                    throw;
                }
                catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException or IOException or InvalidOperationException)
                {
                    // What TmdbResponseCache surfaces from HttpClient: connection
                    // failures and the body cap, the upstream timeout, a broken
                    // stream, an unusable response. One title failing upstream
                    // leaves just that entry null; logged once per batch below so
                    // an outage doesn't log 100 lines.
                    Interlocked.Increment(ref failures);
                    lastError = ex.Message;
                }
                finally
                {
                    slots.Release();
                }
            }

            try
            {
                await Task.WhenAll(requested.Select(LoadAsync)).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (aborted.IsCancellationRequested)
            {
                return StatusCode(499);
            }

            if (failures > 0)
            {
                _logger.Warning($"[TMDB] Watch providers batch: {failures} of {requested.Count} lookups failed ({lastError}).");
            }

            var body = Shared.Tmdb.WatchProvidersBatch.Serialize(regionCode, requested, results);
            var etag = Shared.Tmdb.TmdbResponseCache.ComputeETag(body);
            // Same browser-cache policy as the passthrough: every reuse revalidates
            // here (so gating runs again) and costs a 304 when nothing changed.
            Response.Headers["Cache-Control"] = "private, no-cache";
            Response.Headers["Vary"] = "Authorization, X-Emby-Token, X-Jellyfin-User-Id";
            Response.Headers["ETag"] = etag;
            if (Shared.Tmdb.TmdbResponseCache.IfNoneMatchMatches(Request.Headers["If-None-Match"], etag))
            {
                return StatusCode(StatusCodes.Status304NotModified);
            }
            return Content(body, "application/json");
        }
    }
}
