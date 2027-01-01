using MediaBrowser.Common.Api;
using Microsoft.AspNetCore.Mvc;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Newtonsoft.Json.Linq;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Auth;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr
{
    public partial class JeSeerrController
    {
        [HttpGet("jellyseerr/search")]
        [Authorize]
        public Task<IActionResult> JellyseerrSearch([FromQuery] string? query, [FromQuery] int page = 1, [FromQuery] string? language = null)
        {
            // previously returned ASP.NET model-binding's RFC9110-link
            // error envelope when `query` was null/empty. Now we return a clean
            // structured BadRequest matching the rest of the API.
            if (string.IsNullOrWhiteSpace(query))
            {
                return Task.FromResult<IActionResult>(BadRequest(new
                {
                    error = true,
                    code = "missing_query",
                    message = "Search query is required."
                }));
            }
            // Clamp pathological inputs. Use UTF-16 surrogate-safe truncation so
            // we don't split a high/low surrogate pair.— important
            // for emoji or extended-CJK searches.
            if (query.Length > 256)
            {
                var cut = 256;
                if (cut > 0 && char.IsHighSurrogate(query[cut - 1])) cut--;
                query = query.Substring(0, cut);
            }
            if (page < 1) page = 1;

            var path = $"/api/v1/search?query={Uri.EscapeDataString(query)}&page={page}";
            if (!string.IsNullOrEmpty(language))
                path += $"&language={Uri.EscapeDataString(language)}";
            return ProxyJellyseerrRequest(path, HttpMethod.Get);
        }

        [HttpGet("jellyseerr/sonarr")]
        [Authorize]
        public Task<IActionResult> GetSonarrInstances()
        {
            return ProxyJellyseerrRequest("/api/v1/service/sonarr", HttpMethod.Get);
        }

        [HttpGet("jellyseerr/radarr")]
        [Authorize]
        public Task<IActionResult> GetRadarrInstances()
        {
            return ProxyJellyseerrRequest(RadarrServers, HttpMethod.Get);
        }

        // Sonarr title lookup for series TMDB has no TVDB id for (#653). Seerr
        // resolves the title through its first Sonarr instance and answers 404
        // when none is configured; the season modal then falls back to a manual
        // TVDB id input. Same request-permission gate as the /service/ reads above.
        [HttpGet("jellyseerr/sonarr/lookup/{tmdbId}")]
        [Authorize]
        public Task<IActionResult> GetSonarrLookup(int tmdbId)
        {
            return ProxyJellyseerrRequest($"/api/v1/service/sonarr/lookup/{tmdbId}", HttpMethod.Get);
        }

        // Admin-only: proxies Seerr's own Radarr/Sonarr instance CRUD settings
        // (hostname, port, apiKey, useSsl, baseUrl, ...), NOT the read-only
        // /service/{sonarr,radarr} discovery endpoints above. Seerr's
        // /settings subrouter requires a Seerr Administrator key, and the
        // response includes each instance's real API key, so this stays
        // behind IsAdminUser() regardless of [Authorize] alone. Backs the
        // "Import from Seerr" button on the *arr config tab.
        [HttpGet("jellyseerr/settings/{type}")]
        [Authorize, Authorize(Policy = Policies.RequiresElevation)]
        public async Task<IActionResult> GetJellyseerrArrSettings(string type)
        {
            if (!IsAdminUser())
            {
                return Forbid();
            }

            if (type != "radarr" && type != "sonarr")
            {
                return BadRequest(new { error = "Invalid type. Must be 'radarr' or 'sonarr'." });
            }

            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.JellyseerrEnabled || string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
            {
                return StatusCode(503, new { error = "Seerr integration is not configured or enabled." });
            }

            var urls = Shared.Seerr.SeerrAddresses.Parse(config.JellyseerrUrls, Shared.Seerr.SeerrAddressSeparators.Lines);
            if (urls.Length == 0)
            {
                return StatusCode(503, new { error = "No valid Seerr URL configured." });
            }

            var aborted = HttpContext.RequestAborted;
            var httpClient = Shared.Seerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
            httpClient.Timeout = TimeSpan.FromSeconds(15);

            // The first URL that gives the settings serves them; otherwise the last answer says why, or nobody answered.
            Shared.Seerr.SeerrError? failure = null;
            foreach (var url in urls)
            {
                var requestUri = $"{url}/api/v1/settings/{type}";
                try
                {
                    using var request = Shared.Seerr.SeerrHttpHelper.BuildRequest(HttpMethod.Get, requestUri, config.JellyseerrApiKey);
                    using var response = await httpClient.SendAsync(request, aborted);
                    var (json, error) = await Shared.Seerr.SeerrHttpHelper.ReadResponseAsync(response, requestUri, aborted);
                    if (error == null && (json == null || !Shared.Seerr.SeerrRequestOutcomes.IsUsableWriteResponse(json) || IsUnreadable("/api/v1/settings/" + type, json)))
                        error = Shared.Seerr.SeerrError.UnusableReadAnswer((int)response.StatusCode, requestUri);
                    if (error == null)
                    {
                        // Pass through Seerr's own array shape unmodified; the frontend
                        // reads the fields it needs (name, hostname, port, apiKey,
                        // useSsl, baseUrl, is4k) rather than us re-serializing here.
                        return Content(json!, "application/json");
                    }

                    failure = error;
                    _logger.Warning($"[Seerr Arr Settings Import] Failed to fetch {type} settings from Seerr: code={error.Code} status={error.HttpStatus} cf-ray={error.CfRay} {error.Message}");
                }
                catch (OperationCanceledException) when (aborted.IsCancellationRequested)
                {
                    return StatusCode(499);
                }
                catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException or IOException)
                {
                    // Refused, unknown host, a broken answer, or HttpClient's timeout (a TaskCanceledException).
                    _logger.Warning($"[Seerr Arr Settings Import] No answer for the {type} settings from {url}: {ex.Message}");
                }
            }

            if (failure == null)
            {
                failure = new Shared.Seerr.SeerrError
                {
                    Code = Shared.Seerr.SeerrErrorCode.Unreachable,
                    UserMessage = "Can't reach Seerr right now. Please try again in a moment."
                };
            }
            // Seerr's /settings subrouter 403s a non-admin key, which is
            // by far the most common failure here, worth its own message
            // rather than the generic "could not reach Seerr" one.
            else if (failure.HttpStatus == 403)
            {
                return StatusCode(403, new { error = "Seerr rejected this request. The configured Seerr API key needs Administrator permission to read Radarr/Sonarr settings." });
            }

            // A login page or redirect in front of Seerr is a failure too, whatever status it came with.
            return StatusCode(failure.HttpStatus >= 400 ? failure.HttpStatus : 502, failure.ToResponseShape());
        }

        [HttpGet("jellyseerr/{type}/{serverId}")]
        [Authorize]
        public Task<IActionResult> GetServiceDetails(string type, int serverId)
        {
            // Allowlist the type segment so only known Seerr service routes are reachable —
            // `/api/v1/service/{type}/{serverId}` is interpolated into the upstream URL, so
            // any user-supplied value would be passed through. Today Seerr only knows
            // sonarr/radarr; reject anything else with 400.
            if (type != "sonarr" && type != "radarr")
            {
                return Task.FromResult<IActionResult>(BadRequest(new { error = true, code = "invalid_service_type", message = "Service type must be 'sonarr' or 'radarr'." }));
            }
            return ProxyJellyseerrRequest($"/api/v1/service/{type}/{serverId}", HttpMethod.Get);
        }

        [HttpPost("jellyseerr/request")]
        [Authorize]
        public async Task<IActionResult> JellyseerrRequest([FromBody] JsonElement requestBody)
        {
            var result = await ProxyJellyseerrRequest("/api/v1/request", HttpMethod.Post, requestBody.ToString());
            Shared.Seerr.SeerrCaches.ForgetRequests();
            GuardRequestedTitle(result, requestBody);
            return result;
        }

        /// <summary>
        /// "Request as" names somebody by their number in the Seerr the page had its list from. In another Seerr, saved since,
        /// that number is somebody else's. So the page also says who is meant, in a field Seerr is not sent (<c>requestedFor</c>).
        /// </summary>
        /// <param name="Request">The request without that field.</param>
        /// <param name="Number">The number the page had for them.</param>
        /// <param name="Account">Their Jellyfin account, when they have one.</param>
        /// <param name="Name">Their name in Seerr.</param>
        private sealed record PersonMeant(System.Text.Json.Nodes.JsonObject Request, int Number, string? Account, string? Name)
        {
            public static PersonMeant? In(string? content)
            {
                if (content == null || !content.Contains("\"requestedFor\"", StringComparison.Ordinal)) return null;
                using var document = JsonDocument.Parse(content);
                if (document.RootElement.ValueKind != JsonValueKind.Object || !document.RootElement.TryGetProperty("requestedFor", out var meant)) return null;
                var request = System.Text.Json.Nodes.JsonNode.Parse(content)!.AsObject();
                request.Remove("requestedFor");
                var number = document.RootElement.TryGetProperty("userId", out var userId) && userId.ValueKind == JsonValueKind.Number && userId.TryGetInt32(out var id) ? id : 0;
                return new PersonMeant(request, number, TextOf(meant, "jellyfinUserId"), TextOf(meant, "name"));
            }

            /// <summary>Whether a Seerr user is who was meant: by their Jellyfin account, or, when they have none, by their name.</summary>
            public bool Is(string seerrUser)
            {
                static string Plain(string? account) => account?.Replace("-", string.Empty, StringComparison.Ordinal) ?? string.Empty;
                using var document = JsonDocument.Parse(seerrUser);
                var theirs = Plain(TextOf(document.RootElement, "jellyfinUserId"));
                return !string.IsNullOrEmpty(Account)
                    ? string.Equals(theirs, Plain(Account), StringComparison.OrdinalIgnoreCase)
                    : theirs.Length == 0 && !string.IsNullOrEmpty(Name)
                        && (TextOf(document.RootElement, "displayName") == Name || TextOf(document.RootElement, "username") == Name);
            }

            private static string? TextOf(JsonElement from, string property)
                => from.ValueKind == JsonValueKind.Object && from.TryGetProperty(property, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
        }

        /// <summary>Puts the number a person has in the Seerr the request goes to into it.</summary>
        /// <param name="meant">Whom the request is for.</param>
        /// <param name="settings">The Seerr it goes to.</param>
        /// <returns>Null, or why nothing is requested: it would be in somebody else's name.</returns>
        private async Task<IActionResult?> FindPersonMeantAsync(PersonMeant meant, (long CacheClears, PluginConfiguration? Config) settings)
        {
            // Mostly the number of the page is still theirs. It stays also when they have a second one in Seerr.
            var present = await ProxyJellyseerrRequest($"/api/v1/user/{meant.Number}", HttpMethod.Get, settings: settings, forWrite: true);
            if (present is ContentResult { Content: { } json } && meant.Is(json)) return null;

            var unanswered = present is not (ContentResult or ObjectResult { StatusCode: 404 });
            if (!unanswered && !string.IsNullOrEmpty(meant.Account))
            {
                // Read anew: whoever was imported again in Seerr has another number than the one kept here.
                (var person, unanswered) = await _seerrUserLookup.FindJellyseerrUser(meant.Account, settings.Config, bypassCache: true, allowAutoImport: false);
                if (person != null)
                {
                    meant.Request["userId"] = person.Id;
                    return null;
                }
            }

            _logger.Warning($"[Seerr] Nothing was requested for the person chosen under \"Request As\": {(unanswered ? "Seerr did not say who that is" : "Seerr does not know them")}.");
            return unanswered
                ? StatusCode(502, Shared.Seerr.SeerrProxyErrorResponse.Create("unreachable", "Can't reach Seerr right now. Please try again in a moment.", Shared.Seerr.SeerrRequestOutcome.NotSent))
                : StatusCode(409, Shared.Seerr.SeerrProxyErrorResponse.Create("request_as_unknown", "Seerr does not know the person this request is for. Nothing was requested.", Shared.Seerr.SeerrRequestOutcome.NotSent));
        }

        /// <summary>
        /// The server, quality profile, folder and tags of a request are numbers and names of the Seerr they were chosen in. The page
        /// may not have heard yet that another one was saved, or be in the middle of a collection. So it says which Seerr it was
        /// (<see cref="Shared.Seerr.SeerrServices.SeerrOf"/>), in a field Seerr is not sent (<c>seerr</c>).
        /// </summary>
        /// <param name="content">The request.</param>
        /// <param name="config">The Seerr it goes to.</param>
        /// <returns>The request without that field, or why nothing is sent.</returns>
        private (string? Content, IActionResult? Refused) ChosenInThisSeerr(string? content, PluginConfiguration config)
        {
            if (content == null || !content.Contains("\"seerr\"", StringComparison.Ordinal)
                || System.Text.Json.Nodes.JsonNode.Parse(content) is not System.Text.Json.Nodes.JsonObject request) return (content, null);

            var seerr = request["seerr"]?.ToString();
            request.Remove("seerr");
            if (seerr == null || seerr == Shared.Seerr.SeerrServices.SeerrOf(config) || !AdvancedRequestFields.Any(request.ContainsKey)) return (request.ToJsonString(), null);

            var (status, body) = Shared.Seerr.SeerrServices.NoFolder([], "Nothing was requested.");
            _logger.Warning("[Seerr] Nothing was requested: the server and folder were chosen in another Seerr than the one that is set up now.");
            return (null, StatusCode(status, body));
        }

        /// <summary>Whoever does not read the names of folders has chosen one by its number (<see cref="Shared.Seerr.SeerrServices"/>). Seerr is sent its path.</summary>
        /// <param name="content">The request.</param>
        /// <param name="config">The Seerr it goes to.</param>
        /// <param name="seerrUserId">Whose request it is.</param>
        /// <returns>The request to send, or why nothing is sent.</returns>
        private async Task<(string? Content, IActionResult? Refused)> WithFolderPathAsync(string? content, PluginConfiguration config, string seerrUserId)
        {
            if (content == null || !content.Contains("\"#", StringComparison.Ordinal)
                || System.Text.Json.Nodes.JsonNode.Parse(content) is not System.Text.Json.Nodes.JsonObject request
                || request["rootFolder"] is not System.Text.Json.Nodes.JsonValue folder || !folder.TryGetValue<string>(out var number)
                || !Shared.Seerr.SeerrServices.IsNumber(number)) return (content, null);

            var client = Shared.Seerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
            client.Timeout = TimeSpan.FromSeconds(15);
            var folders = await Shared.Seerr.SeerrServices.FoldersAsync(client, Shared.Seerr.SeerrAddresses.Parse(config.JellyseerrUrls, Shared.Seerr.SeerrAddressSeparators.Lines),
                config.JellyseerrApiKey, seerrUserId, request["mediaType"]?.ToString(), int.TryParse(request["serverId"]?.ToString(), out var server) ? server : null,
                request["is4k"]?.GetValueKind() == System.Text.Json.JsonValueKind.True, CancellationToken.None);
            if (folders?.FirstOrDefault(entry => entry.Number == number).Path is not { } path)
            {
                var (status, body) = Shared.Seerr.SeerrServices.NoFolder(folders, "Nothing was requested.");
                _logger.Warning($"[Seerr] Nothing was requested: {(folders == null ? "Seerr did not say what the chosen folder is" : "the chosen folder is not there any more")}.");
                return (null, StatusCode(status, body));
            }

            request["rootFolder"] = path;
            return (request.ToJsonString(), null);
        }

        /// <summary>
        /// Spoiler Guard's "turn on when requested", for every route that sends a request to Seerr: for whoever the title was
        /// requested for.
        /// </summary>
        /// <param name="result">The proxy's answer to the request.</param>
        /// <param name="requestBody">The request as the client sent it.</param>
        private void GuardRequestedTitle(IActionResult result, JsonElement requestBody)
        {
            // Auto-on-request Spoiler Guard pending — best-effort, never blocks
            // the request. Gated by SpoilerBlurEnabled + SpoilerAutoEnableOnSeerrRequest.
            // Only a 2xx counts as user intent; 409 fails closed — its body is
            // ambiguous (MEDIA_EXISTS vs quota/permission denial), and a 409 can also be
            // the proxy's own "nothing_to_request" answer.
            try
            {
                var cfg = JellyfinEnhanced.Instance?.Configuration;
                if (cfg?.SpoilerBlurEnabled == true
                    && cfg?.SpoilerAutoEnableOnSeerrRequest == true
                    && IsSeerrRequestResultSuccessful(result))
                {
                    // Snapshot identity + body BEFORE Task.Run — HttpContext/User
                    // are invalid after we return; clone the request-scoped JsonElement.
                    var userId = IsForSomebodyChosen(requestBody) ? RequesterIn(result) : UserHelper.GetCurrentUserId(User);
                    if (userId != null && userId != Guid.Empty)
                    {
                        var capturedUserId = userId.Value;
                        // Clone is detached (own document), safe to read off-thread.
                        JsonElement bodyClone;
                        try { bodyClone = requestBody.Clone(); }
                        catch { bodyClone = default; }

                        if (bodyClone.ValueKind == JsonValueKind.Object)
                        {
                            _ = Task.Run(() => TryAutoEnablePendingFromSeerrRequest(capturedUserId, bodyClone));
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                _logger.Warning($"[SpoilerGuard] Auto-on-request hook threw {ex.GetType().Name}: {ex.Message}");
            }
        }

        /// <summary>Whether a request names whom it is for ("Request as"); without that it is the caller's own.</summary>
        private static bool IsForSomebodyChosen(JsonElement requestBody)
        {
            return requestBody.ValueKind == JsonValueKind.Object && (Has("userId") || Has("requestedFor"));

            bool Has(string field) => requestBody.TryGetProperty(field, out var value) && value.ValueKind != JsonValueKind.Null;
        }

        /// <summary>The Jellyfin account Seerr's answer says a request belongs to, which nobody has to take the page's word for.</summary>
        /// <param name="result">The proxy's answer to the request. It names accounts to Jellyfin administrators only (<see cref="SeerrAnswer"/>).</param>
        /// <returns>Null when the answer names none.</returns>
        private static Guid? RequesterIn(IActionResult result)
        {
            if (result is not ContentResult { Content: { } json }) return null;
            using var answer = JsonDocument.Parse(json);
            return answer.RootElement.ValueKind == JsonValueKind.Object
                && answer.RootElement.TryGetProperty("requestedBy", out var requester) && requester.ValueKind == JsonValueKind.Object
                && requester.TryGetProperty("jellyfinUserId", out var account) && account.ValueKind == JsonValueKind.String
                && Guid.TryParse(account.GetString(), out var person) ? person : null;
        }

        // True only for a 2xx proxy result. 409 fails closed: it's an ambiguous
        // Seerr conflict (MEDIA_EXISTS vs quota/permission denial) whose body
        // does not tell the two apart (or is the proxy's nothing_to_request), so we can't distinguish — the
        // user can still toggle the modal manually. Null StatusCode counts as OK
        // only for ContentResult (the success path, defaults to 200); a null on
        // ObjectResult/StatusCodeResult is failure, guarding a future
        // Ok(errorEnvelope) misclassification.
        private static bool IsSeerrRequestResultSuccessful(IActionResult result)
        {
            int? status;
            bool allowNullAsOk = false;
            if (result is ContentResult cr)
            {
                status = cr.StatusCode;
                allowNullAsOk = true;
            }
            else if (result is ObjectResult or)
            {
                status = or.StatusCode;
            }
            else if (result is StatusCodeResult sr)
            {
                status = sr.StatusCode;
            }
            else
            {
                return false;
            }

            if (status is null)
            {
                if (!allowNullAsOk) return false;
                status = 200;
            }
            int sc = status.Value;
            return sc >= 200 && sc < 300;
        }

        // Off-thread continuation — must NOT touch HttpContext / User.
        // userId is captured by the caller before Task.Run was scheduled.
        private void TryAutoEnablePendingFromSeerrRequest(Guid userId, JsonElement requestBody)
        {
            try
            {
                if (requestBody.ValueKind != JsonValueKind.Object) return;
                if (!requestBody.TryGetProperty("mediaType", out var mtProp) || mtProp.ValueKind != JsonValueKind.String) return;
                if (!requestBody.TryGetProperty("mediaId", out var miProp)) return;

                var rawType = mtProp.GetString();
                if (string.IsNullOrEmpty(rawType)) return;
                var mediaType = rawType.ToLowerInvariant();
                if (mediaType != "tv" && mediaType != "movie") return;
                // Shared auto-enable scope (content type only — the title
                // isn't in a library yet, so the library filter can't apply).
                if (!Features.SpoilerGuard.PublicApi.SpoilerGuardApi.AutoEnableFilter.AllowsType(JellyfinEnhanced.Instance?.Configuration, mediaType == "tv")) return;

                int tmdbInt;
                if (miProp.ValueKind == JsonValueKind.Number)
                {
                    if (!miProp.TryGetInt32(out tmdbInt) || tmdbInt <= 0) return;
                }
                else if (miProp.ValueKind == JsonValueKind.String)
                {
                    if (!int.TryParse(miProp.GetString(), System.Globalization.NumberStyles.Integer,
                                      System.Globalization.CultureInfo.InvariantCulture, out tmdbInt)
                        || tmdbInt <= 0) return;
                }
                else
                {
                    return;
                }

                var jUser = _userManager.GetUserById(userId);
                if (jUser == null) return;

                var canonicalTmdb = tmdbInt.ToString(System.Globalization.CultureInfo.InvariantCulture);
                var summary = _spoilerPendingService.AddSpoilerBlurPendingInternal(userId, jUser, mediaType, canonicalTmdb, displayName: null);
                if (summary.WroteSomething)
                {
                    _logger.Info($"[SpoilerGuard] Auto-on-request {summary.Promoted} for {mediaType}:{canonicalTmdb} by {UserDisplayResolver.FormatUserDisplay(jUser, userId.ToString("N"))}");
                }
            }
            catch (Exception ex)
            {
                _logger.Warning($"[SpoilerGuard] Auto-on-request task threw {ex.GetType().Name}: {ex.Message}");
            }
        }

        [HttpGet("jellyseerr/request")]
        [Authorize]
        public Task<IActionResult> GetJellyseerrRequests([FromQuery] int take = 500, [FromQuery] int skip = 0, [FromQuery] string filter = "all")
        {
            // A page of 500 stays well under the size an answer may have (SeerrHttpHelper).
            return ProxyJellyseerrRequest($"/api/v1/request?take={Math.Clamp(take, 1, 500)}&skip={Math.Max(skip, 0)}&filter={Uri.EscapeDataString(filter ?? string.Empty)}", HttpMethod.Get);
        }

        // Returns the user's Seerr quota with a nextResetAt added per side.
        [HttpGet("jellyseerr/quota")]
        [Authorize]
        public async Task<IActionResult> GetJellyseerrQuota()
        {
            // One Seerr for all of it: the caller's number is somebody else's at another.
            var settings = SeerrSettings();
            var jellyfinUserId = UserHelper.GetCurrentUserId(User)?.ToString() ?? "";
            var (seerrUserId, _) = await _seerrUserLookup.FindJellyseerrUserId(jellyfinUserId, settings.Config, Shared.Seerr.SeerrAccountUse.Kept);
            var key = Shared.Seerr.SeerrQuotas.KeyOf(settings.Config, jellyfinUserId, seerrUserId);
            if (settings.Config is { JellyseerrEnabled: true, JellyseerrDisableCache: false } && Shared.Seerr.SeerrQuotas.Last(key) is { } kept)
                return Content(kept, "application/json");

            IActionResult? quotaResult = null;
            await Shared.Seerr.SeerrQuotas.ReadAsync(key, async () =>
            {
                quotaResult = await ProxyJellyseerrRequest($"/api/v1/user/{CallersNumber}/quota", HttpMethod.Get, callerResolved: user => seerrUserId = user?.Id.ToString(System.Globalization.CultureInfo.InvariantCulture), settings: settings);
                if (quotaResult is not ContentResult { StatusCode: null or 200 } cr) return null;

                // Reset-time enrichment is best-effort — fall back to the un-enriched
                // result on any failure (malformed body, Seerr admin shape, etc).
                try
                {
                    var quota = JObject.Parse(cr.Content ?? "{}");
                    await EnrichQuotaWithResetAsync(quota, seerrUserId!, settings.Config!);
                    var answer = quota.ToString(Newtonsoft.Json.Formatting.None);
                    quotaResult = Content(answer, "application/json");
                    return answer;
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[Seerr] Quota enrichment skipped ({ex.GetType().Name}): {ex.Message}");
                    return null;
                }
            });

            return quotaResult!;
        }

        private async Task EnrichQuotaWithResetAsync(JObject quota, string seerrUserId, PluginConfiguration config)
        {
            // Parallel: independent HTTP calls, sequential would double worst-case latency.
            var movieTask = ComputeNextResetAsync(quota, "movie", seerrUserId, config);
            var tvTask = ComputeNextResetAsync(quota, "tv", seerrUserId, config);
            await Task.WhenAll(movieTask, tvTask);

            // Seerr admins / no-policy users return {"movie":null,"tv":null}; cast safely.
            if (movieTask.Result.HasValue && quota["movie"] is JObject mObj)
            {
                mObj["nextResetAt"] = movieTask.Result.Value.ToString("o");
            }
            if (tvTask.Result.HasValue && quota["tv"] is JObject tObj)
            {
                tObj["nextResetAt"] = tvTask.Result.Value.ToString("o");
            }
        }

        private async Task<DateTime?> ComputeNextResetAsync(JObject quota, string mediaType, string seerrUserId, PluginConfiguration config)
        {
            var side = quota[mediaType] as JObject;
            if (side == null) return null;

            int limit = side["limit"]?.Value<int?>() ?? 0;
            int used = side["used"]?.Value<int?>() ?? 0;
            int days = side["days"]?.Value<int?>() ?? 0;

            // limit=0 is unlimited; no requests means nothing to roll off.
            if (limit <= 0 || used <= 0 || days <= 0) return null;

            var urls = Shared.Seerr.SeerrAddresses.Parse(config.JellyseerrUrls, Shared.Seerr.SeerrAddressSeparators.Lines);
            var httpClient = Shared.Seerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
            httpClient.Timeout = TimeSpan.FromSeconds(8);

            // Iterate URLs for multi-instance failover, matching ProxyJellyseerrRequest.
            foreach (var url in urls)
            {
                try
                {
                    var (answered, oldestCreatedAt) = await FindOldestQuotaRequestAsync(httpClient, url, mediaType, seerrUserId, config.JellyseerrApiKey, DateTime.UtcNow.AddDays(-days));
                    if (answered)
                    {
                        return oldestCreatedAt?.AddDays(days);
                    }
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[Seerr] ComputeNextResetAsync({mediaType}) on {url} failed ({ex.GetType().Name}): {ex.Message}");
                }
            }

            return null;
        }

        // The oldest request that still counts against the quota: the first to roll off. Seerr lists every request
        // the user ever made, so this reads newest first and stops at the first one from before the window.
        // Answered is false when this Seerr could not be read; Oldest is null when nothing counts, or when the
        // window holds more requests than are read here (no reset time is better than a wrong one).
        private async Task<(bool Answered, DateTime? Oldest)> FindOldestQuotaRequestAsync(
            HttpClient httpClient, string url, string mediaType, string seerrUserId, string apiKey, DateTime windowStart)
        {
            const int PageSize = 100;
            const int MaxPages = 20;
            const int Declined = 3;
            DateTime? oldest = null;
            for (var page = 0; page < MaxPages; page++)
            {
                var requestUri = $"{url}/api/v1/request" +
                                 $"?take={PageSize}&skip={page * PageSize}&sortDirection=desc&requestedBy={seerrUserId}&mediaType={mediaType}";

                using var request = Shared.Seerr.SeerrHttpHelper.BuildRequest(HttpMethod.Get, requestUri, apiKey, seerrUserId);
                using var response = await httpClient.SendAsync(request);
                var (content, error) = await Shared.Seerr.SeerrHttpHelper.ReadResponseAsync(response, requestUri);
                if (error != null)
                {
                    _logger.Debug($"[Seerr] ComputeNextResetAsync({mediaType}) on {url} failed: code={error.Code} status={error.HttpStatus} cf-ray={error.CfRay}");
                    return (false, null);
                }

                using var doc = JsonDocument.Parse(content!);
                if (!doc.RootElement.TryGetProperty("results", out var results) || results.ValueKind != JsonValueKind.Array)
                {
                    return (false, null);
                }

                foreach (var row in results.EnumerateArray())
                {
                    if (!row.TryGetProperty("createdAt", out var createdEl)
                        || createdEl.ValueKind != JsonValueKind.String
                        || !DateTime.TryParse(createdEl.GetString(), System.Globalization.CultureInfo.InvariantCulture,
                            System.Globalization.DateTimeStyles.RoundtripKind, out var createdAt))
                    {
                        continue;
                    }

                    var createdAtUtc = createdAt.ToUniversalTime();
                    if (createdAtUtc < windowStart)
                    {
                        return (true, oldest);
                    }

                    // Seerr's quota counts neither declined requests nor those made outside it.
                    var counts = !(row.TryGetProperty("status", out var status) && status.ValueKind == JsonValueKind.Number && status.GetInt32() == Declined)
                        && !(row.TryGetProperty("ignoreQuota", out var ignored) && ignored.ValueKind == JsonValueKind.True);
                    if (counts && (oldest == null || createdAtUtc < oldest.Value))
                    {
                        oldest = createdAtUtc;
                    }
                }

                if (results.GetArrayLength() < PageSize)
                {
                    return (true, oldest);
                }
            }

            return (true, null);
        }
    }
}
