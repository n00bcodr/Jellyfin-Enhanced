using Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Auth;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Text;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Newtonsoft.Json.Linq;
using static Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr.SeerrCaches;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads
{
    public partial class JeDownloadsController
    {
        [HttpGet("arr/requests")]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Authorize]
        public Task<IActionResult> GetRequests([FromQuery] int take = 20, [FromQuery] int skip = 0, [FromQuery] string? filter = null, [FromQuery] bool userOnly = false, [FromQuery] string? fields = null)
            => GetRequestsAsync(take, skip, filter, userOnly, fields, onlyLast: OpensPage && JellyfinEnhanced.Instance?.Configuration is { JellyseerrDisableCache: false });

        /// <param name="onlyLast">Only the last list, which needs no Seerr: so the caller's kept account is good enough for it (<see cref="SeerrDatabases"/>).</param>
        /// <param name="taken">What the look for the last list went by: the settings can be saved meanwhile, and the whole answer is of one Seerr. Null: the present ones.</param>
        private async Task<IActionResult> GetRequestsAsync(int take, int skip, string? filter, bool userOnly, string? fields, bool onlyLast, (long TitleGeneration, Configuration.PluginConfiguration Config)? taken = null)
        {
            take = Math.Clamp(take, 1, 200);
            skip = Math.Max(0, skip);

            // Before the configuration: a save replaces it first, then clears the title cache.
            var titleGeneration = taken?.TitleGeneration ?? TmdbEnrichmentGeneration;
            var config = taken?.Config ?? JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
                return StatusCode(500, "Plugin configuration not available");

            if (!SeerrIsSetUp(config))
            {
                return Ok(new { requests = new List<object>(), totalPages = 0, totalResults = 0 });
            }

            try
            {
                // iterate every configured Seerr URL, not
                // just the first one. Previously a downed primary URL produced
                // an immediate 502 even when a second URL would have answered.
                var allUrls = SeerrAddresses.Parse(config.JellyseerrUrls, SeerrAddressSeparators.LinesAndCommas);
                if (allUrls.Length == 0)
                {
                    return StatusCode(503, new { error = true, code = "disabled", message = "Seerr URL not configured." });
                }
                var client = Shared.Seerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
                client.Timeout = TimeSpan.FromSeconds(15);
                bool hasRequestViewPermission = false;

                var jellyfinUserId = UserHelper.GetCurrentUserId(User)?.ToString();

                if (string.IsNullOrEmpty(jellyfinUserId))
                {
                    _logger.Warning("[Requests] Could not find Jellyfin User ID in claims.");
                    return BadRequest(new { message = "Jellyfin User ID was not provided in claims." });
                }

                var (jellyseerrUser, lookupFailed) = await _seerrUserLookup.FindJellyseerrUser(jellyfinUserId, config, use: onlyLast ? SeerrAccountUse.Kept : SeerrAccountUse.Asked);

                if (jellyseerrUser == null && lookupFailed)
                    return SeerrAccountUnavailable();
                if (jellyseerrUser == null)
                {
                    LogNoSeerrAccount($"[Requests] Could not find a Seerr user for Jellyfin user {_userDisplayResolver.ResolveUserDisplay(jellyfinUserId)}, so nothing is asked for them.", jellyfinUserId);
                    return NotFound(new { message = "Current Jellyfin user is not linked to a Seerr user." });
                }

                // Check if user has permission to view all requests
                // Jellyfin admins can always view all requests regardless of Seerr permissions
                // When the admin enabled DownloadsFilterByUserRequests, non-admins only ever see their own requests
                var isAdmin = IsAdminUser();
                hasRequestViewPermission = SeesEveryRequest(config, isAdmin, jellyseerrUser);

                // Managers can approve, decline and remove anyone's request; everyone else may
                // only remove their own (see RemoveRequest).
                var canApproveRequests = CanApproveRequests(IsAdminUser(), jellyseerrUser);

                // Build filter parameter
                // "comingsoon" is a custom filter - fetch processing items and filter server-side
                var isComingSoonFilter = string.Equals(filter, "comingsoon", StringComparison.OrdinalIgnoreCase);
                // Processing and Coming Soon split one Seerr list: fetch it whole and page it here.
                var splitsProcessing = isComingSoonFilter || string.Equals(filter, "processing", StringComparison.OrdinalIgnoreCase);
                var seerrTake = splitsProcessing ? 500 : take;
                var seerrSkip = splitsProcessing ? 0 : skip;
                // fields=keys (the calendar's Requests filter) answers each row as {type, tmdbId} and skips
                // the Seerr detail and *arr lookups that only feed the other fields. Processing and Coming
                // Soon ignore it: their split needs the dates and orphan state those lookups give.
                var keysOnly = !splitsProcessing && string.Equals(fields, "keys", StringComparison.OrdinalIgnoreCase);
                var filterParam = filter?.ToLowerInvariant() switch
                {
                    "pending" => "&filter=pending",
                    "approved" => "&filter=approved",
                    "available" => "&filter=available",
                    "processing" => "&filter=processing",
                    "comingsoon" => "&filter=processing", // Fetch processing, then filter for future dates
                    _ => ""
                };

                // If user lacks permission or user-only is requested, filter to only their requests
                var ownOnly = !hasRequestViewPermission || userOnly;
                int? askedAs = ownOnly ? jellyseerrUser.Id : null;
                if (ownOnly)
                {
                    filterParam += $"&requestedBy={jellyseerrUser.Id}";
                }

                // Taken before the list is, so that a request in it is never taken for one of a later database.
                var database = config.JellyseerrDisableCache
                    ? await SeerrDatabases.MarkAsync(_httpClientFactory, config.JellyseerrUrls, config.JellyseerrApiKey, forWrite: false)
                    : SeerrDatabases.MarkOf(config.JellyseerrUrls, config.JellyseerrApiKey);
                // What this caller may see of the last list, and all they may do, is decided below as for a new one.
                var query = $"?take={seerrTake}&skip={seerrSkip}{filterParam}";
                var opening = OpensPage && !config.JellyseerrDisableCache ? SeerrRequestLists.Last(allUrls, config.JellyseerrApiKey, query, askedAs) : null;
                if (onlyLast && opening == null) return await GetRequestsAsync(take, skip, filter, userOnly, fields, onlyLast: false, (titleGeneration, config));
                var older = opening != null;
                // Nothing to show yet: this page gets the list as soon as Seerr has given it, before the title details,
                // which it is told with the whole answer it asks for at once.
                var detailsLater = OpensPage && !older && !splitsProcessing && !keysOnly && !config.JellyseerrDisableCache;

                // Asked for together with the list, which neither needs: with it they would be two more waits in a row.
                // Keys rows carry no dates, so they need neither the region nor the next air times.
                var releaseRegionRead = keysOnly ? Task.FromResult(string.Empty) : ResolveReleaseRegionAsync(config, client, jellyfinUserId, jellyseerrUser, older);
                var sonarrNextAiringRead = keysOnly ? Task.FromResult(new Dictionary<int, DateTime>()) : GetSonarrNextAiringAsync(config, older, HttpContext.RequestAborted);

                // Only when no address answers is it a failure (502).
                string? json = opening?.Json;
                string? jellyseerrUrl = opening?.Address;     // url that responded (for downstream enrichment)
                Shared.Seerr.SeerrError? lastError = null;
                if (opening == null)
                {
                    (var answer, lastError) = await SeerrRequestLists.ReadAsync(client, allUrls, config.JellyseerrApiKey, query, askedAs, detailsLater, _logger);
                    (json, jellyseerrUrl) = (answer?.Json, answer?.Address);
                }

                if (json != null && ownOnly)
                {
                    // Before anything is looked up for a row.
                    (json, var dropped) = SeerrOwnRequests.KeepOwn(json, jellyseerrUser.Id.ToString(System.Globalization.CultureInfo.InvariantCulture));
                    if (dropped > 0)
                        _logger.Warning($"[Requests] Seerr at {jellyseerrUrl} did not limit the list to one user; {dropped} requests of other users were left out.");
                }

                if (json != null)
                {
                    // Parental ratings (#581): drop rows above the caller's limit before
                    // enrichment attaches titles and posters to them.
                    var parental = await _parentalFilter.ApplyAsync(json, "/api/v1/request", jellyfinUserId, HttpContext.RequestAborted, _requestUsers.Get);
                    if (parental.Block)
                    {
                        // The filter could not run to completion: never hand a
                        // restricted user the unfiltered list.
                        return ParentalBlockedResult();
                    }
                    var caller = Guid.TryParse(jellyfinUserId, out var callerId) ? _requestUsers.Get(callerId) : null;
                    json = SeerrLibraryItems.MarkHidden(parental.Body, _libraryManager, caller, _logger);
                }

                if (json == null)
                {
                    var error = lastError!;
                    int httpCode = error.Code switch
                    {
                        Shared.Seerr.SeerrErrorCode.HtmlResponse => 502,
                        Shared.Seerr.SeerrErrorCode.UpstreamRedirect => 502,
                        Shared.Seerr.SeerrErrorCode.Cloudflare5xx => 502,
                        // Seerr, or a proxy, called it a success.
                        Shared.Seerr.SeerrErrorCode.ParseError => 502,
                        _ => error.HttpStatus > 0 ? error.HttpStatus : 502,
                    };
                    // The technical text can quote Seerr's internal error, so only administrators see it.
                    var admin = IsAdminUser();
                    return StatusCode(httpCode, new
                    {
                        error = true,
                        code = error.Code.ToString(),
                        cfRay = admin ? error.CfRay : null,
                        message = admin ? error.Message : error.PublicMessage,
                        requests = new List<object>(),
                        totalPages = 0,
                        totalResults = 0
                    });
                }

                var data = JObject.Parse(json!);

                var requests = new List<object>();
                int? splitTotal = null;
                var results = data["results"] as JArray;
                if (results != null)
                {
                    var requestAborted = HttpContext.RequestAborted;
                    // Enrich all requests in parallel for better performance
                    // Resolved here because the rows below are built in parallel. Keys rows load it too, so
                    // they read the same row fields as full rows for a guarded caller.
                    var spoilerRows = _spoilerSeerrRedactor.LoadRows(UserHelper.GetCurrentUserId(User)?.ToString(), HttpContext, _requestUsers);
                    var releaseRegion = await releaseRegionRead;
                    if (detailsLater && !sonarrNextAiringRead.IsCompleted) (older, sonarrNextAiringRead) = (true, Task.FromResult(new Dictionary<int, DateTime>()));
                    var sonarrNextAiring = await sonarrNextAiringRead;
                    // Read when the first row needs an orphan check, once per load, so every row asks the
                    // same instances.
                    var sonarrScope = new Lazy<ArrOrphanLookup.Scope?>(() => ArrOrphanLookup.Scope.Of(config.GetEnabledSonarrInstances()));
                    var radarrScope = new Lazy<ArrOrphanLookup.Scope?>(() => ArrOrphanLookup.Scope.Of(config.GetEnabledRadarrInstances()));
                    var enrichmentTasks = results.Select(async req =>
                    {
                        var media = req["media"] as JObject;
                        var requestedBy = req["requestedBy"] as JObject;

                        int? reqStatus = req["status"]?.Value<int>();
                        // Seerr tracks the 4K copy in its own media fields; the plain ones describe the HD copy only,
                        // so a finished 4K request read from them has no availability and no library item.
                        var is4k = req["is4k"]?.Value<bool?>() ?? false;
                        int? mediaStatusVal = media?[is4k ? "status4k" : "status"]?.Value<int>();
                        var itemField = is4k ? "jellyfinMediaId4k" : "jellyfinMediaId";
                        // Not named when the caller cannot open it: its play button would do nothing.
                        string? libraryItemId = media?[itemField + "Hidden"] == null ? media?[itemField]?.Value<string>() : null;
                        bool hasActiveDownload = (media?[is4k ? "downloadStatus4k" : "downloadStatus"] as JArray)?.Count > 0;
                        string mediaStatus = GetMediaStatus(reqStatus, mediaStatusVal, hasActiveDownload);

                        string? type = req["type"]?.Value<string>();
                        int? tmdbId = media?["tmdbId"]?.Value<int>();

                        // Enrich with TMDB data to get title and poster
                        string? title = null;
                        int? year = null;
                        string? posterUrl = null;
                        string? digitalReleaseDate = null;
                        string? theatricalReleaseDate = null;
                        string? homeReleaseDate = null;
                        string? initialAirDate = null;
                        string? nextAirDate = null;
                        var untitled = false;

                        // A full row reads the media object's own title, year and poster below only for what
                        // this lookup leaves out. Keys rows skip the lookup, so they read those fallbacks only
                        // where a full row always does (no lookup), never where a found title skips them.
                        var readsFallbacks = !keysOnly || !tmdbId.HasValue || string.IsNullOrEmpty(type);
                        if (!keysOnly && tmdbId.HasValue && !string.IsNullOrEmpty(type))
                        {
                            // (Goes on behind a page that does not wait for it: the whole answer joins it.)
                            var details = EnrichWithTmdbData(client, tmdbId.Value, type, releaseRegion, jellyseerrUrl!, config.JellyseerrApiKey, titleGeneration, older);
                            untitled = detailsLater && !details.IsCompleted;
                            var enrichedData = untitled ? new TmdbEnrichmentResult() : await details;
                            title = enrichedData.Title;
                            year = enrichedData.Year;
                            posterUrl = enrichedData.PosterUrl;

                            if (type == "tv")
                            {
                                initialAirDate = enrichedData.InitialAirDate;
                                nextAirDate = enrichedData.NextAirDate;
                            }
                            else
                            {
                                digitalReleaseDate = enrichedData.DigitalReleaseDate;
                                theatricalReleaseDate = enrichedData.TheatricalReleaseDate;
                                homeReleaseDate = enrichedData.HomeReleaseDate;
                            }
                        }

                        // Fallback to media object if enrichment didn't work
                        if (readsFallbacks && string.IsNullOrEmpty(title))
                        {
                            title = media?["title"]?.Value<string>();
                            if (string.IsNullOrEmpty(title))
                                title = media?["name"]?.Value<string>();
                            if (string.IsNullOrEmpty(title))
                                title = media?["originalTitle"]?.Value<string>();
                            if (string.IsNullOrEmpty(title))
                                title = media?["originalName"]?.Value<string>();
                            if (string.IsNullOrEmpty(title))
                                title = untitled ? null : "Unknown";
                        }

                        // Fallback year from media object
                        if (readsFallbacks && !year.HasValue)
                        {
                            string? releaseDate = media?["releaseDate"]?.Value<string>();
                            string? firstAirDate = media?["firstAirDate"]?.Value<string>();
                            if (!string.IsNullOrEmpty(releaseDate) && releaseDate.Length >= 4)
                                year = int.TryParse(releaseDate.Substring(0, 4), out var y) ? y : null;
                            else if (!string.IsNullOrEmpty(firstAirDate) && firstAirDate.Length >= 4)
                                year = int.TryParse(firstAirDate.Substring(0, 4), out var y2) ? y2 : null;
                        }

                        // Fallback poster from media object
                        if (readsFallbacks && string.IsNullOrEmpty(posterUrl))
                        {
                            string? posterPath = media?["posterPath"]?.Value<string>();
                            if (!string.IsNullOrEmpty(posterPath))
                                posterUrl = $"https://image.tmdb.org/t/p/w300{posterPath}";
                        }

                        // Get requester info
                        string? displayName = requestedBy?["displayName"]?.Value<string>();
                        string? username = requestedBy?["username"]?.Value<string>();
                        // Seerr falls back to the e-mail address, which only administrators see.
                        var requester = isAdmin
                            ? displayName ?? username
                            : SeerrPeople.ShownName(displayName, username, requestedBy?["jellyfinUsername"]?.Value<string>());
                        string? avatar = requestedBy?["avatar"]?.Value<string>();

                        // Seerr's own picture, through our backend. One on another host is left out: the proxy refuses
                        // it, and the browser asking for it would tell that host who looks at the page. The query stays:
                        // its version makes the browser load a changed picture.
                        var avatarUrl = SeerrAvatarPath.Of(avatar) == null ? null : $"/JellyfinEnhanced/proxy/avatar?path={Uri.EscapeDataString(avatar!)}";

                        // Handle createdAt - could be string or DateTime
                        string? createdAtStr = null;
                        var createdAtToken = req["createdAt"];
                        if (createdAtToken != null)
                        {
                            createdAtStr = createdAtToken.Type == Newtonsoft.Json.Linq.JTokenType.Date
                                ? createdAtToken.Value<DateTime>().ToString("o")
                                : createdAtToken.ToString();
                        }

                        // Approving an old request restarts the wait for Radarr/Sonarr, so the grace period
                        // counts from the later of createdAt and updatedAt (Seerr bumps updatedAt on approval).
                        string? updatedAtStr = null;
                        var updatedAtToken = req["updatedAt"];
                        if (updatedAtToken != null)
                        {
                            updatedAtStr = updatedAtToken.Type == Newtonsoft.Json.Linq.JTokenType.Date
                                ? updatedAtToken.Value<DateTime>().ToString("o")
                                : updatedAtToken.ToString();
                        }

                        var tvdbId = media?["tvdbId"]?.Value<int?>();
                        if (type == "tv" && tvdbId is int sonarrId && sonarrNextAiring.TryGetValue(sonarrId, out var airsAt))
                        {
                            nextAirDate = airsAt.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", System.Globalization.CultureInfo.InvariantCulture);
                        }

                        var isTv = type == "tv";
                        var isOrphaned = !keysOnly && !untitled
                            && IsOrphanedRequest(mediaStatus, createdAtStr, updatedAtStr)
                            && await _orphanLookup.IsMissingAsync(isTv, isTv ? tvdbId : tmdbId, (isTv ? sonarrScope : radarrScope).Value, older, requestAborted);

                        // Worked out before the dates go, as the Coming Soon filter reads it.
                        var isComingSoon = IsComingSoonRequest(mediaStatus, type, nextAirDate, homeReleaseDate, theatricalReleaseDate);
                        var spoilerPolicy = spoilerRows?.ForTitle(
                            type == "tv",
                            tmdbId?.ToString(System.Globalization.CultureInfo.InvariantCulture),
                            tvdbId?.ToString(System.Globalization.CultureInfo.InvariantCulture),
                            media?["jellyfinMediaId"]?.Value<string>(),
                            media?["jellyfinMediaId4k"]?.Value<string>());
                        if (spoilerPolicy?.HideDates == true)
                        {
                            digitalReleaseDate = null;
                            theatricalReleaseDate = null;
                            initialAirDate = null;
                            nextAirDate = null;
                        }

                        if (spoilerPolicy?.HidePoster == true) posterUrl = null;

                        return new
                        {
                            id = req["id"]?.Value<int>(),
                            type = type,
                            title = title,
                            year = year,
                            posterUrl = posterUrl,
                            tmdbId = tmdbId,
                            // TV only — Sonarr identifies series by TVDB id, not TMDB id, so
                            // this is what the Requests page needs to build an "Open in Sonarr"
                            // link via /arr/series-slugs.
                            tvdbId = tvdbId,
                            mediaStatus = mediaStatus,
                            // Raw Seerr request status (1=Pending, 2=Approved, 3=Declined,
                            // 4=Failed, 5=Completed). Exposed separately from mediaStatus
                            // because mediaStatus collapses to the media's availability
                            // (e.g. "Partially Available" for a show that already has some
                            // seasons), which masks a still-pending request and prevents the
                            // approve/decline buttons from rendering.
                            requestStatus = reqStatus,
                            // A 4K request; mediaStatus and jellyfinMediaId above already describe the 4K copy.
                            is4k = is4k,
                            requestedBy = requester ?? "Unknown",
                            requestedByAvatar = avatarUrl,
                            createdAt = createdAtStr,
                            jellyfinMediaId = libraryItemId,
                            digitalReleaseDate = digitalReleaseDate,
                            theatricalReleaseDate = theatricalReleaseDate,
                            initialAirDate = initialAirDate,
                            nextAirDate = nextAirDate,
                            isComingSoon = isComingSoon,
                            isOrphaned = isOrphaned,
                            // Its title, poster and dates are still being asked for.
                            untitled = untitled,
                            // Whether this caller may remove the request: managers always, others
                            // only their own. Only the flag is sent, never the requester's ids.
                            canRemove = canApproveRequests || requestedBy?["id"]?.Value<int?>() == jellyseerrUser.Id
                        };
                    }).ToList();

                    var enrichedRequests = await Task.WhenAll(enrichmentTasks);
                    older = older || enrichedRequests.Any(r => r.untitled);

                    // Apply server-side filtering for "comingsoon"
                    if (isComingSoonFilter)
                    {
                        enrichedRequests = enrichedRequests
                            .Where(r => r.isComingSoon && !r.isOrphaned)
                            .OrderBy(r =>
                            {
                                // Sort by the earliest future date
                                DateTime? bestDate = null;
                                var today = DateTime.UtcNow.Date;

                                // For TV shows, use nextAirDate
                                if (r.type == "tv" && !string.IsNullOrEmpty(r.nextAirDate) && IsoDates.TryParseIso(r.nextAirDate) is DateTime airDate && airDate.Date > today)
                                {
                                    bestDate = airDate;
                                }
                                else
                                {
                                    // For movies, use digital or theatrical date
                                    if (!string.IsNullOrEmpty(r.digitalReleaseDate) && IsoDates.TryParseIso(r.digitalReleaseDate) is DateTime dd && dd.Date > today)
                                        bestDate = dd;
                                    if (!string.IsNullOrEmpty(r.theatricalReleaseDate) && IsoDates.TryParseIso(r.theatricalReleaseDate) is DateTime td && td.Date > today)
                                    {
                                        if (bestDate == null || td < bestDate)
                                            bestDate = td;
                                    }
                                }

                                return bestDate ?? DateTime.MaxValue;
                            })
                            .ToArray();
                    }
                    else if (splitsProcessing)
                    {
                        enrichedRequests = enrichedRequests.Where(r => !r.isComingSoon && !r.isOrphaned).ToArray();
                    }

                    if (splitsProcessing)
                    {
                        splitTotal = enrichedRequests.Length;
                        enrichedRequests = enrichedRequests.Skip(skip).Take(take).ToArray();
                    }

                    if (keysOnly)
                    {
                        // Built by the same row code above, so a row it cannot read still answers 502.
                        requests.AddRange(enrichedRequests.Select(r => new { type = r.type, tmdbId = r.tmdbId }));
                    }
                    else
                    {
                        requests.AddRange(enrichedRequests);
                    }
                }

                var pageInfo = data["pageInfo"] as JObject;
                // Seerr's count includes the requests a parental limit keeps from the caller, who gets the pages only.
                var totalResults = splitsProcessing ? splitTotal ?? 0 : pageInfo?["results"]?.Value<int>();
                var totalPages = totalResults is { } total ? (int)Math.Ceiling((double)total / take) : pageInfo?["pages"]?.Value<int>() ?? Math.Sign(requests.Count);

                return Ok(new
                {
                    requests = requests,
                    totalPages = totalPages,
                    totalResults = totalResults,
                    canApproveRequests = canApproveRequests,
                    seerrDatabase = database,
                    older = older
                });
            }
            catch (Exception ex)
            {
                // previously every error returned 200+empty,
                // making the requests page indistinguishable from "no requests".
                // Now we surface a structured 502 so the frontend can render a
                // banner (and the user knows to fix their config rather than
                // assume they have no requests).
                _logger.Warning($"[Requests] Failed to fetch Seerr requests: {ex.Message}");
                return StatusCode(502, new
                {
                    error = true,
                    code = "requests_fetch_failed",
                    // The exception text can name the internal Seerr address, so only
                    // administrators see it; everyone else gets the generic sentence.
                    message = IsAdminUser()
                        ? $"Failed to fetch requests from Jellyseerr: {ex.Message}"
                        : "Failed to fetch requests from Jellyseerr.",
                    requests = new List<object>(),
                    totalPages = 0,
                    totalResults = 0,
                });
            }
        }

        /// <summary>Whether a caller may approve and decline requests, and remove anyone's: Jellyfin administrators, Seerr admins and request managers.</summary>
        private static bool CanApproveRequests(bool isAdmin, JellyseerrUser account)
            => isAdmin || JellyseerrPermissionHelper.HasAnyPermission(account.Permissions, JellyseerrPermission.ADMIN | JellyseerrPermission.MANAGE_REQUESTS);

        /// <summary>Whether the Requests page lists everyone's requests for a caller, not only their own.</summary>
        private static bool SeesEveryRequest(Configuration.PluginConfiguration config, bool isAdmin, JellyseerrUser account)
            => isAdmin || (!config.DownloadsFilterByUserRequests && JellyseerrPermissionHelper.HasAnyPermission(
                account.Permissions,
                JellyseerrPermission.ADMIN | JellyseerrPermission.MANAGE_REQUESTS | JellyseerrPermission.REQUEST_VIEW));

        /// <summary>No Seerr address gave its user list: whether the caller is linked is unknown, so this is not "not linked".</summary>
        /// <param name="outcome">For an action: it was not sent. Null for a read.</param>
        private ObjectResult SeerrAccountUnavailable(SeerrRequestOutcome? outcome = null)
            => StatusCode(502, new SeerrError { Code = SeerrErrorCode.Unreachable }.ToProxyErrorResponse(admin: false, outcome));

        /// <summary>The same for an action, or that the request it names is one of another database.</summary>
        private ObjectResult SeerrAccountUnavailable(SeerrRequestActions seerr, SeerrRequestOutcome? outcome)
            => seerr.IsOfFormerSeerr ? StatusCode(409, SeerrNumberSource.Changed(outcome)) : SeerrAccountUnavailable(outcome);

        // Approved, not yet available, and past the grace period (10 min) for Radarr to pick it up. The
        // period counts from the later of createdAt and updatedAt, so a just-approved old request is not
        // looked up (and a "missing" answer cached) before Seerr has sent it on.
        private static bool IsOrphanedRequest(string? mediaStatus, string? createdAt, string? updatedAt)
        {
            if (mediaStatus != "Approved" && mediaStatus != "Processing") return false;
            var style = System.Globalization.DateTimeStyles.None;
            var culture = System.Globalization.CultureInfo.InvariantCulture;
            if (!DateTimeOffset.TryParse(createdAt, culture, style, out var since)) return false;
            if (DateTimeOffset.TryParse(updatedAt, culture, style, out var updated) && updated > since) since = updated;
            return since < DateTimeOffset.UtcNow.AddMinutes(-10);
        }

        // Coming soon: approved or processing with a future release date. Processing lists the rest.
        private static bool IsComingSoonRequest(string? status, string? type, string? nextAirDate, string? homeReleaseDate, string? theatricalReleaseDate)
        {
            var today = DateTime.UtcNow.Date;
            static bool IsFuture(string? value, DateTime day) => IsoDates.TryParseIso(value) is DateTime date && date.Date > day;

            var normalized = (status ?? "").ToLowerInvariant();
            if (type == "tv")
            {
                return IsFuture(nextAirDate, today)
                    && (normalized == "processing" || normalized == "approved" || normalized == "partially available");
            }

            if (normalized != "processing" && normalized != "approved") return false;
            // From the first day it can be had at home, in any country, it is not coming soon, as Radarr counts it: also where the
            // date shown for the user's own country, or its cinemas, are later. In cinemas without such a date it is still coming
            // soon. TMDB never gets one for many films, so half a year after the cinemas a film counts as out. A date still to come
            // makes that two years: some discs are late, but the new edition of an old film is not its release. The badge on the
            // page goes by this too.
            if (string.IsNullOrEmpty(homeReleaseDate)) return IsFuture(theatricalReleaseDate, today.AddDays(-180));
            return IsFuture(homeReleaseDate, today) && (string.IsNullOrEmpty(theatricalReleaseDate) || IsFuture(theatricalReleaseDate, today.AddYears(-2)));
        }

        /// <summary>
        /// Reads what a pending request currently asks for (server, quality profile, root folder, tags, requester,
        /// seasons) so the Requests page can open the same options as the request dialog before approving.
        /// Managers only.
        /// </summary>
        [HttpGet("arr/requests/{requestId}/options")]
        [Authorize]
        public async Task<IActionResult> GetRequestOptions([FromRoute] int requestId)
        {
            var (ctx, denied) = await ResolveRequestManagerAsync(null);
            if (denied != null) return denied;

            var (r, failure) = await ctx!.Seerr.ReadAsync(requestId, ctx.SeerrUserId);
            if (r == null)
                return SeerrFailed(failure!);

            var is4k = r["is4k"]?.Value<bool?>() ?? false;
            var folder = r["rootFolder"]?.ToString();
            if (!ctx.ReadsNames && !string.IsNullOrEmpty(folder))
            {
                // Without an answer it is "#", so the dialog chooses no folder. It cannot read that server either then: it approves
                // without a folder, and the request keeps its own, or another server is chosen there.
                folder = SeerrServices.NumberOf(await ctx.Seerr.FoldersAsync(r["type"]?.ToString(), r["serverId"]?.Value<int?>(), is4k, ctx.SeerrUserId) ?? [], folder);
            }

            return Ok(new
            {
                id = requestId,
                type = r["type"]?.ToString(),
                is4k,
                status = r["status"]?.Value<int?>(),
                serverId = r["serverId"]?.Value<int?>(),
                profileId = r["profileId"]?.Value<int?>(),
                rootFolder = folder,
                languageProfileId = r["languageProfileId"]?.Value<int?>(),
                // Null: nobody chose tags, and the request gets those its server gives by default. Empty: they were taken off.
                tags = (r["tags"] as JArray)?.Select(t => t.Value<int>()).ToArray(),
                userId = r["requestedBy"]?["id"]?.Value<int?>(),
                seasons = (r["seasons"] as JArray)?.Select(x => x["seasonNumber"]?.Value<int>() ?? 0).ToArray() ?? Array.Empty<int>()
            });
        }

        [HttpPost("arr/requests/{requestId}/approve")]
        [HttpPost("arr/requests/{requestId}/decline")]
        [Authorize]
        public async Task<IActionResult> ActOnRequest([FromRoute] int requestId)
        {
            var action = HttpContext.Request.Path.Value?.Contains("/approve", StringComparison.OrdinalIgnoreCase) == true ? "approve" : "decline";

            var (ctx, denied) = await ResolveRequestManagerAsync(SeerrRequestOutcome.NotSent);
            if (denied != null) return denied;

            // Approving with options: Seerr takes them through "edit request" (PUT), which replaces the server, profile,
            // folder and tags wholesale, so the current values are read first and only what was sent is changed.
            // Read whatever Content-Length says: a body forwarded in chunks has none. Blank means no options.
            JObject? options = null;
            var optionsSaved = false;
            if (action == "approve")
            {
                try
                {
                    using var reader = new StreamReader(Request.Body);
                    var raw = await reader.ReadToEndAsync();
                    if (!string.IsNullOrWhiteSpace(raw)) options = JObject.Parse(raw);
                }
                catch (Exception ex) when (ex is Newtonsoft.Json.JsonException)
                {
                    return BadRequest(new { error = true, message = "Invalid request options." });
                }
                if (options != null && !RequestOptionsAreValid(options))
                    return BadRequest(new { error = true, message = "Invalid request options." });
            }

            if (options != null && options.HasValues)
            {
                // In another Seerr, saved since they were chosen, the request, the server and the person are all others.
                if (HasValue(options["seerr"]) && !ctx!.Seerr.Is(options["seerr"]!.ToString()))
                {
                    var (status, refused) = SeerrServices.NoFolder([], "The request was not approved.");
                    return StatusCode(status, refused);
                }

                var (current, readFailure) = await ctx!.Seerr.ReadAsync(requestId, ctx.SeerrUserId);
                if (current == null)
                    return SeerrFailed(readFailure!.BeforeAnyWrite());

                // Request as: only an administrator may hand a request to someone else.
                var requesterId = current["requestedBy"]?["id"]?.Value<int?>();
                var userId = options["userId"]?.Value<int?>() ?? requesterId;
                if (userId != requesterId && !IsAdminUser())
                    return StatusCode(403, new { error = true, message = "Only administrators can change who a request is for." });

                // Seerr's edit route requires mediaType (its API validator refuses the body without it) and applies
                // the edit only for "movie" or "tv": the request's own type. Its validator also refuses a null server,
                // profile, folder or language profile, which a request made without advanced options has: a field
                // with no value either way is left out, so Seerr keeps it as it is. (An empty list of tags is a value: with
                // it Seerr leaves out the tags its server gives by default.)
                var mediaType = string.Equals(current["type"]?.ToString(), "tv", StringComparison.OrdinalIgnoreCase) ? "tv" : "movie";
                if (options["rootFolder"]?.ToString() is { } number && SeerrServices.IsNumber(number))
                {
                    var server = HasValue(options["serverId"]) ? options["serverId"] : current["serverId"];
                    var folders = await ctx.Seerr.FoldersAsync(mediaType, server?.Value<int?>(), current["is4k"]?.Value<bool?>() ?? false, ctx.SeerrUserId);
                    var (status, refused) = SeerrServices.NoFolder(folders, "The request was not approved.");
                    if (folders?.FirstOrDefault(folder => folder.Number == number).Path is not { } path) return StatusCode(status, refused);
                    options["rootFolder"] = path;
                }

                var edit = new JObject { ["mediaType"] = mediaType, ["userId"] = userId };
                var fields = mediaType == "tv"
                    ? new[] { "serverId", "profileId", "rootFolder", "languageProfileId", "tags" }
                    : new[] { "serverId", "profileId", "rootFolder", "tags" };
                foreach (var field in fields)
                {
                    var value = HasValue(options[field]) ? options[field] : current[field];
                    if (HasValue(value)) edit[field] = value;
                }

                // Sonarr 3's language profile is a number of the request's own server, and the page does not ask for one. On another
                // server it is a different one or none. Left out it would stay, so Seerr is told 0: the default one of that server.
                if (HasValue(edit["languageProfileId"]) && !HasValue(options["languageProfileId"]) && HasValue(options["serverId"])
                    && options["serverId"]!.Value<int>() != current["serverId"]?.Value<int?>())
                    edit["languageProfileId"] = 0;
                if (mediaType == "tv")
                    edit["seasons"] = new JArray(((current["seasons"] as JArray) ?? new JArray()).Select(x => x["seasonNumber"]?.Value<int>() ?? 0));

                var editFailure = await ctx.Seerr.EditAsync(requestId, edit, ctx.SeerrUserId);
                if (editFailure != null)
                    return SeerrFailed(editFailure);
                optionsSaved = true;
            }

            var failure = await ctx!.Seerr.DecideAsync(requestId, action, ctx.SeerrUserId);
            if (failure != null)
                return SeerrFailed(failure, optionsSaved);

            return Ok(new { success = true });
        }

        /// <summary>
        /// Approve-with-options fields, each optional: whole numbers for the ids, a string folder, a list of whole-number
        /// tags. Anything else is refused before Seerr is asked, rather than failing halfway through the edit.
        /// </summary>
        private static bool RequestOptionsAreValid(JObject options)
        {
            static bool IsInt(JToken? t) => t == null || t.Type == JTokenType.Null || t.Type == JTokenType.Integer;
            var tags = options["tags"];
            return IsInt(options["serverId"]) && IsInt(options["profileId"]) && IsInt(options["languageProfileId"]) && IsInt(options["userId"])
                && (options["rootFolder"] == null || options["rootFolder"]!.Type is JTokenType.String or JTokenType.Null)
                && (tags == null || tags.Type == JTokenType.Null || (tags is JArray list && list.All(t => t.Type == JTokenType.Integer)));
        }

        private static bool HasValue(JToken? token) => token != null && token.Type != JTokenType.Null;

        /// <summary>
        /// A failed Seerr call of a request action: Seerr's own status for its own error, 502 when it did not answer or
        /// something else answered for it (a login page has status 200). A write also says whether Seerr may have
        /// applied it (docs/rewrite/seerr-proxy-outcomes.md).
        /// </summary>
        /// <param name="failure">The failed call.</param>
        /// <param name="optionsSaved">The request already has the options chosen for its approval; only the approval failed.</param>
        private ObjectResult SeerrFailed(SeerrRequestActions.Failure failure, bool optionsSaved = false)
        {
            var error = failure.Error;
            var changed = error.Code == SeerrErrorCode.DatabaseChanged;
            var status = changed ? 409 : error.Code is SeerrErrorCode.Unauthorized or SeerrErrorCode.Forbidden or SeerrErrorCode.UpstreamError ? error.HttpStatus : 502;
            var body = changed ? SeerrNumberSource.Changed(failure.Outcome) : error.ToProxyErrorResponse(IsAdminUser(), failure.Outcome);
            if (optionsSaved && failure.Outcome != SeerrRequestOutcome.Unknown)
                body = body with { Message = $"The options were saved, but the request was not approved: {body.Message}" };
            return StatusCode(status, body);
        }

        /// <summary>Refuses an action, or the read of its options, because Seerr is not set up.</summary>
        private ObjectResult SeerrNotConfigured(string message, SeerrRequestOutcome? outcome)
            => StatusCode(503, SeerrProxyErrorResponse.Create("not_configured", message, outcome));

        /// <summary>The Seerr calls of one action, whose time starts now.</summary>
        private SeerrRequestActions StartSeerrAction(Configuration.PluginConfiguration config)
        {
            var seerr = new SeerrRequestActions(_httpClientFactory, config, _logger, HttpContext.RequestAborted, database: Request.Headers[SeerrNumberSource.Header]);
            HttpContext.Response.RegisterForDispose(seerr);
            return seerr;
        }

        /// <param name="Seerr">The Seerr calls of the action.</param>
        /// <param name="SeerrUserId">The caller's Seerr account.</param>
        /// <param name="ReadsNames">Whether they read the names of servers and folders (<see cref="ArrServiceNames"/>).</param>
        private sealed record RequestManagerContext(SeerrRequestActions Seerr, int SeerrUserId, bool ReadsNames);

        /// <summary>The Seerr calls and linked account for a caller who may approve and edit requests, or the refusal to return.</summary>
        /// <param name="refused">What a refusal says about the write: not sent, or null for a read.</param>
        private async Task<(RequestManagerContext? Context, IActionResult? Denied)> ResolveRequestManagerAsync(SeerrRequestOutcome? refused)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !SeerrIsSetUp(config))
                return (null, SeerrNotConfigured("Seerr not configured.", refused));

            if (UserHelper.GetCurrentUserId(User) is not { } callerId)
                return (null, BadRequest(new { message = "Jellyfin User ID not found." }));

            var seerr = StartSeerrAction(config);
            var (jellyseerrUser, lookupFailed) = await seerr.FindAccountAsync(_seerrUserLookup, callerId.ToString());
            if (jellyseerrUser == null && lookupFailed)
                return (null, SeerrAccountUnavailable(seerr, refused));
            if (jellyseerrUser == null)
                return (null, NotFound(new { message = "Current user is not linked to a Seerr account." }));

            var administrator = IsAdminUser();
            if (!CanApproveRequests(administrator, jellyseerrUser))
                return (null, StatusCode(403, new { error = true, message = "You do not have permission to approve or decline requests." }));

            if (!seerr.HasAddress)
                return (null, SeerrNotConfigured("No valid Seerr URL configured.", refused));

            return (new RequestManagerContext(seerr, jellyseerrUser.Id, ArrServiceNames.ToldTo(administrator, _requestUsers.Get(callerId))), null);
        }

        /// <summary>
        /// Deletes a Seerr request from the Requests page. The requester may remove their own
        /// request in any status; Jellyfin admins and Seerr managers may remove anyone's. Only the
        /// request record is deleted, never the media.
        /// </summary>
        /// <remarks>
        /// Seerr itself only lets a non-manager delete their own request while it is pending, so
        /// ownership is checked here and the delete is sent with the API key alone.
        /// </remarks>
        [HttpDelete("arr/requests/{requestId}")]
        [Authorize]
        public async Task<IActionResult> RemoveRequest([FromRoute] int requestId)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !SeerrIsSetUp(config))
                return SeerrNotConfigured("Seerr not configured.", SeerrRequestOutcome.NotSent);

            var jellyfinUserId = UserHelper.GetCurrentUserId(User)?.ToString();
            if (string.IsNullOrEmpty(jellyfinUserId))
                return BadRequest(new { message = "Jellyfin User ID not found." });

            var seerr = StartSeerrAction(config);
            var (jellyseerrUser, lookupFailed) = await seerr.FindAccountAsync(_seerrUserLookup, jellyfinUserId);
            if (jellyseerrUser == null && lookupFailed)
                return SeerrAccountUnavailable(seerr, SeerrRequestOutcome.NotSent);
            if (jellyseerrUser == null)
                return NotFound(new { message = "Current user is not linked to a Seerr account." });

            if (!seerr.HasAddress)
                return SeerrNotConfigured("No valid Seerr URL configured.", SeerrRequestOutcome.NotSent);

            var isManager = CanApproveRequests(IsAdminUser(), jellyseerrUser);

            // Read the request first to learn who made it.
            var (request, readFailure) = await seerr.ReadAsync(requestId, asUser: null);
            if (readFailure?.Error is { Code: SeerrErrorCode.UpstreamError, HttpStatus: 404 })
            {
                // Already gone: the outcome a manager asked for. Anyone else gets the same
                // answer as for another user's request, so request ids cannot be probed.
                if (isManager)
                {
                    // What JE keeps can still show it, and nobody says of which title it was.
                    ForgetRequests();
                    ForgetTitle(null);
                }

                return isManager
                    ? Ok(new { success = true })
                    : StatusCode(403, new { error = true, message = "You can only remove your own requests." });
            }

            if (request == null)
                return SeerrFailed(readFailure!.BeforeAnyWrite());

            var requesterId = request["requestedBy"]?["id"]?.Value<int?>();
            var isOwner = requesterId.HasValue && requesterId.Value == jellyseerrUser.Id;
            if (!isManager && !isOwner)
                return StatusCode(403, new { error = true, message = "You can only remove your own requests." });

            // No X-Api-User: the plugin made the ownership check, and Seerr's own rule would
            // refuse an owner's approved request.
            var failure = await seerr.DeleteAsync(requestId);
            if (failure != null)
                return SeerrFailed(failure);

            _logger.Info($"[Request-Removal] Request {requestId} removed by {_userDisplayResolver.ResolveUserDisplay(jellyfinUserId)} ({(isOwner ? "owner" : "manager")})");
            return Ok(new { success = true });
        }

        /// <summary>
        /// The country whose release dates the user sees, in the same order as their streaming providers (and
        /// releaseRegion in the item details' release dates): their Seerr streaming region when the admin follows it,
        /// else the country they picked in Elsewhere, else the admin's DEFAULT_REGION (upstream e550fe19).
        /// </summary>
        private async Task<string> ResolveReleaseRegionAsync(Configuration.PluginConfiguration config, HttpClient httpClient, string jellyfinUserId, JellyseerrUser seerrUser, bool last)
        {
            if (config.ElsewhereUseSeerrRegion && config.JellyseerrEnabled)
            {
                var (seerrRegion, _) = await Shared.Seerr.SeerrStreamingRegion.ReadAsync(config, httpClient, seerrUser, () => _seerrUserLookup.FindJellyseerrUser(jellyfinUserId, config), last, _logger, HttpContext.RequestAborted).ConfigureAwait(false);
                if (seerrRegion != null)
                {
                    return seerrRegion;
                }
            }

            var picked = _userConfigurationManager.GetUserConfiguration<Configuration.ElsewhereSettings>(jellyfinUserId, "elsewhere.json")
                .Region?.Trim().ToUpperInvariant();
            return Shared.Tmdb.WatchProvidersBatch.IsValidRegion(picked) ? picked! : Shared.Tmdb.WatchProvidersBatch.DefaultRegion(config.DEFAULT_REGION);
        }

        /// <summary>
        /// When each series' next episode airs (UTC) by TVDB id, from the enabled Sonarr instances, the earliest where
        /// several have it. TMDB gives only a calendar day, which for a US evening show is the day before the one it can be
        /// watched on further east. A series Sonarr cannot answer for (not added, nothing monitored still to air, instance
        /// down) is left out, so its TMDB date stays (upstream e550fe19).
        /// </summary>
        private async Task<Dictionary<int, DateTime>> GetSonarrNextAiringAsync(Configuration.PluginConfiguration config, bool last, CancellationToken ct)
        {
            var answers = await Task.WhenAll(config.GetEnabledSonarrInstances().Select(instance => SonarrNextAiring.GetAsync(_arrInstanceClient, instance, last, ct))).ConfigureAwait(false);
            return answers.SelectMany(airTimes => airTimes)
                .GroupBy(series => series.Key)
                .ToDictionary(group => group.Key, group => group.Min(series => series.Value));
        }

        /// <summary>
        /// The earliest digital (type 4) release date, as "yyyy-MM-dd", of the first country that has one:
        /// <paramref name="region"/>, then US, then the others in TMDB's order. Same order as the item details page.
        /// </summary>
        private static string? PickDigitalReleaseDate(System.Text.Json.JsonElement results, string region) => PickReleaseDate(results, region, elsewhere: true, 4);

        /// <summary>
        /// The day the film came to the cinemas (types 2 and 3) in <paramref name="region"/>, else in the US. Its very first
        /// release can be long before that: a festival, or another country.
        /// </summary>
        private static string? PickCinemaDate(System.Text.Json.JsonElement results, string region) => PickReleaseDate(results, region, elsewhere: false, 2, 3);

        private static string? PickReleaseDate(System.Text.Json.JsonElement results, string region, bool elsewhere, params int[] types)
        {
            int Rank(System.Text.Json.JsonElement country)
            {
                var iso = country.TryGetProperty("iso_3166_1", out var code) ? code.GetString() : null;
                return iso == region ? 0 : iso == "US" ? 1 : 2;
            }

            // OrderBy is stable, so the other countries keep TMDB's order.
            return results.EnumerateArray().Where(country => elsewhere || Rank(country) < 2).OrderBy(Rank)
                .Select(country => EarliestReleaseDate(new[] { country }, types))
                .FirstOrDefault(date => date != null);
        }

        /// <summary>The first day, as "yyyy-MM-dd", with a release of one of these types in any of these countries.</summary>
        private static string? EarliestReleaseDate(IEnumerable<System.Text.Json.JsonElement> countries, params int[] types)
        {
            var earliest = countries
                .SelectMany(country => country.TryGetProperty("release_dates", out var dates) ? dates.EnumerateArray().AsEnumerable() : Array.Empty<System.Text.Json.JsonElement>())
                .Where(r => r.TryGetProperty("type", out var type) && types.Contains(type.GetInt32()))
                .Select(r => r.TryGetProperty("release_date", out var date) ? date.GetString() : null)
                .Where(date => !string.IsNullOrEmpty(date))
                .Min(StringComparer.Ordinal);
            return earliest?.Length > 10 ? earliest.Substring(0, 10) : earliest;
        }

        private async Task<TmdbEnrichmentResult> EnrichWithTmdbData(HttpClient client, int tmdbId, string type, string region, string jellyseerrUrl, string apiKey, long generation, bool last)
        {
            // A movie's digital date depends on the region, so the region is part of its key.
            var cacheKey = type == "movie" ? $"movie:{tmdbId}:{region}" : $"tv:{tmdbId}";
            var cacheTtl = GetTmdbEnrichmentCacheTtl();
            var cacheEnabled = !(JellyfinEnhanced.Instance?.Configuration?.JellyseerrDisableCache ?? false);

            if (cacheEnabled)
            {
                lock (_tmdbEnrichmentCacheLock)
                {
                    if (_tmdbEnrichmentCache.TryGetValue(cacheKey, out var cached) &&
                        (last || DateTime.UtcNow - cached.CachedAt < cacheTtl))
                    {
                        return cached.Data;
                    }
                }
            }

            async Task<TmdbEnrichmentResult> FetchEnrichmentAsync()
            {
                try
                {
                    var endpoint = type == "movie" ? "movie" : "tv";
                    var enrichUri = $"{jellyseerrUrl}/api/v1/{endpoint}/{tmdbId}";
                    using var enrichRequest = Shared.Seerr.SeerrHttpHelper.BuildRequest(
                        HttpMethod.Get, enrichUri, apiKey);
                    // At most SeerrDetailGate.SendsPerUrl at once per Seerr URL, across loads. A send that queued
                    // past the point that Seerr stopped answering falls back like a failed lookup.
                    var gate = SeerrDetailGate.For(jellyseerrUrl);
                    if (!await gate.EnterAsync(client.Timeout).ConfigureAwait(false))
                    {
                        return new TmdbEnrichmentResult();
                    }

                    string? content;
                    Shared.Seerr.SeerrError? enrichError;
                    var sentAt = gate.Now;
                    try
                    {
                        using var response = await client.SendAsync(enrichRequest);
                        gate.Answered();
                        (content, enrichError) = await Shared.Seerr.SeerrHttpHelper.ReadResponseAsync(response, enrichUri);
                    }
                    catch (OperationCanceledException)
                    {
                        // No token is passed, so this is the client timeout.
                        gate.TimedOut(sentAt);
                        throw;
                    }
                    finally
                    {
                        gate.Slots.Release();
                    }

                    if (enrichError != null || content == null)
                    {
                        return new TmdbEnrichmentResult();
                    }

                    var data = System.Text.Json.JsonSerializer.Deserialize<System.Text.Json.JsonElement>(content);

                    string? title = null;
                    int? year = null;
                    string? posterUrl = null;
                    string? digitalReleaseDate = null;
                    string? theatricalReleaseDate = null;
                    string? homeReleaseDate = null;
                    string? initialAirDate = null;
                    string? nextAirDate = null;

                    if (type == "movie")
                    {
                        if (data.TryGetProperty("title", out var titleProp))
                            title = titleProp.GetString();
                        if (data.TryGetProperty("releaseDate", out var rd) && !string.IsNullOrEmpty(rd.GetString()) && rd.GetString()!.Length >= 4)
                        {
                            year = int.TryParse(rd.GetString()!.Substring(0, 4), out var y) ? y : null;
                            theatricalReleaseDate = rd.GetString();
                        }

                        if (data.TryGetProperty("releases", out var releases) && releases.TryGetProperty("results", out var results))
                        {
                            digitalReleaseDate = PickDigitalReleaseDate(results, region);
                            theatricalReleaseDate = PickCinemaDate(results, region) ?? theatricalReleaseDate;
                            homeReleaseDate = EarliestReleaseDate(results.EnumerateArray(), 4, 5, 6);
                        }
                    }
                    else
                    {
                        if (data.TryGetProperty("name", out var nameProp))
                            title = nameProp.GetString();

                        if (data.TryGetProperty("firstAirDate", out var fad) && !string.IsNullOrEmpty(fad.GetString()))
                        {
                            initialAirDate = fad.GetString();
                            if (initialAirDate != null && initialAirDate.Length >= 4)
                                year = int.TryParse(initialAirDate.Substring(0, 4), out var y) ? y : null;
                        }

                        if (data.TryGetProperty("nextEpisodeToAir", out var nextEp) && nextEp.ValueKind != System.Text.Json.JsonValueKind.Null)
                        {
                            if (nextEp.TryGetProperty("airDate", out var airDateProp))
                            {
                                nextAirDate = airDateProp.GetString();
                            }
                        }
                    }

                    if (data.TryGetProperty("posterPath", out var poster) && poster.ValueKind != System.Text.Json.JsonValueKind.Null)
                    {
                        posterUrl = $"https://image.tmdb.org/t/p/w300{poster.GetString()}";
                    }

                    return new TmdbEnrichmentResult
                    {
                        Title = title,
                        Year = year,
                        PosterUrl = posterUrl,
                        DigitalReleaseDate = digitalReleaseDate,
                        TheatricalReleaseDate = theatricalReleaseDate,
                        HomeReleaseDate = homeReleaseDate,
                        InitialAirDate = initialAirDate,
                        NextAirDate = nextAirDate
                    };
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[Requests] Failed to enrich request with TMDB data: {ex.Message}");
                    return new TmdbEnrichmentResult();
                }
            }

            TmdbEnrichmentResult result;
            if (cacheEnabled)
            {
                // A lookup from before a configuration save may ask the old Seerr: a later load does not join it, and
                // its answer is not kept.
                var flightKey = $"{generation}:{cacheKey}";
                var fetchTask = _tmdbEnrichmentInFlight.GetOrAdd(flightKey, _ => FetchEnrichmentAsync());
                try
                {
                    result = await fetchTask;
                }
                finally
                {
                    _tmdbEnrichmentInFlight.TryRemove(flightKey, out _);
                }

                // don't cache empty enrichment
                // results from upstream failures. Otherwise a Cloudflare-blip
                // pollutes the cache with null titles/posters for the full TTL
                // (default 10 min) — even after Seerr recovers and the user
                // refreshes the requests page, posters stay missing.
                bool isEmpty = result == null
                    || (string.IsNullOrEmpty(result.Title)
                        && result.Year == null
                        && string.IsNullOrEmpty(result.PosterUrl));
                if (!isEmpty)
                {
                    CacheTmdbEnrichment(cacheKey, result!, generation);
                }
            }
            else
            {
                result = await FetchEnrichmentAsync();
            }

            return result ?? new TmdbEnrichmentResult();
        }

        private static string GetMediaStatus(int? requestStatus, int? mediaStatus, bool hasActiveDownload = false)
        {
            // MediaStatus: 1 = Unknown, 2 = Pending, 3 = Processing, 4 = Partially Available, 5 = Available, 6 = Blocklisted, 7 = Deleted
            // MediaRequestStatus: 1 = Pending, 2 = Approved, 3 = Declined, 4 = Failed, 5 = Completed

            // Check media status first (higher priority)
            if (mediaStatus == 7) return "Deleted";
            if (mediaStatus == 6) return "Blocklisted";
            if (mediaStatus == 5) return "Available";
            if (mediaStatus == 4) return "Partially Available";
            // MediaStatus.PROCESSING (3): only show "Processing" when Radarr/Sonarr is actively downloading.
            // Without active download data the request is approved-but-queued — Seerr labels that "Requested".
            if (mediaStatus == 3) return hasActiveDownload ? "Processing" : "Approved";
            if (mediaStatus == 2) return "Pending";

            // Fall back to request status
            if (requestStatus == 5) return "Completed";
            if (requestStatus == 4) return "Failed";
            if (requestStatus == 3) return "Declined";
            if (requestStatus == 2) return "Approved";
            if (requestStatus == 1) return "Pending";

            // Default fallback
            return "Unknown";
        }
    }
}
