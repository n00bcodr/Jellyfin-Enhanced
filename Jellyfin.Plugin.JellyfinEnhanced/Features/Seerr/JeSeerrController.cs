using Microsoft.AspNetCore.Mvc;
using System.Text;
using System.Text.Json;
using Jellyfin.Database.Implementations;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Auth;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Http;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using static Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr.SeerrCaches;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Tmdb;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr
{
    [Route("JellyfinEnhanced")]
    [ApiController]
    public partial class JeSeerrController : JeControllerBase
    {
        private readonly IHttpClientFactory _httpClientFactory;
        private readonly SeerrParentalFilter _parentalFilter;
        private readonly Shared.SpoilerGuard.SpoilerSeerrRedactor _spoilerSeerrRedactor;
        private readonly IUserDataManager _userDataManager;
        private readonly ILibraryManager _libraryManager;
        private readonly TmdbResponseCache _tmdbResponseCache;
        private readonly IDbContextFactory<JellyfinDbContext> _dbContextFactory;
        private readonly UserDisplayResolver _userDisplayResolver;
        private readonly LibraryItemLookup _libraryItemLookup;
        private readonly SeerrUserLookup _seerrUserLookup;
        private readonly Shared.SpoilerGuard.SpoilerPendingService _spoilerPendingService;

        public JeSeerrController(
            IHttpClientFactory httpClientFactory,
            Logger logger,
            IUserManager userManager,
            IUserDataManager userDataManager,
            ILibraryManager libraryManager,
            UserConfigurationManager userConfigurationManager,
            SeerrParentalFilter parentalFilter,
            Shared.SpoilerGuard.SpoilerSeerrRedactor spoilerSeerrRedactor,
            Shared.SpoilerGuard.SpoilerUserResolver spoilerResolver,
            TmdbResponseCache tmdbResponseCache,
            IDbContextFactory<JellyfinDbContext> dbContextFactory)
            : base(userManager, logger, userConfigurationManager)
        {
            _httpClientFactory = httpClientFactory;
            _userDataManager = userDataManager;
            _libraryManager = libraryManager;
            _parentalFilter = parentalFilter;
            _spoilerSeerrRedactor = spoilerSeerrRedactor;
            _tmdbResponseCache = tmdbResponseCache;
            _dbContextFactory = dbContextFactory;
            _userDisplayResolver = new UserDisplayResolver(_requestUsers);
            _libraryItemLookup = new LibraryItemLookup(libraryManager, logger);
            _seerrUserLookup = new SeerrUserLookup(httpClientFactory, logger, _userDisplayResolver);
            _spoilerPendingService = new Shared.SpoilerGuard.SpoilerPendingService(userConfigurationManager, logger, _libraryItemLookup, spoilerResolver);
        }

        private Task<bool> IsSeerrReachableCached() => SeerrReachableAsync(ProbeJellyseerrStatusAsync);

        /// <summary>Adds the request's discover filters to a Seerr path (see <see cref="Services.DiscoverFilters"/>).</summary>
        private string AppendDiscoverFilters(string basePath)
        {
            return Services.DiscoverFilters.AppendToSeerrPath(basePath, ReadQueryValue);
        }

        /// <summary>The request's query value for <paramref name="name"/>, or null when it has none.</summary>
        private string? ReadQueryValue(string name)
        {
            return Request.Query.TryGetValue(name, out var value) ? value.ToString() : null;
        }

        private static bool IsCacheableApiPath(string apiPath, HttpMethod method)
        {
            if (method != HttpMethod.Get) return false;

            // /discover/watchlist is mutable per-user state. Caching
            // it for 10 min would mean: user adds movie → next watchlist GET
            // still returns the old payload until TTL expires. /api/v1/issue
            // is also mutable (status changes on assignment / resolution).
            // tightened to /api/v1/issue prefix to avoid
            // accidentally matching future endpoints with "issue" in the name.
            if (apiPath.Contains("/discover/watchlist", StringComparison.OrdinalIgnoreCase)) return false;
            if (apiPath.StartsWith("/api/v1/issue", StringComparison.OrdinalIgnoreCase)) return false;

            // include /search/keyword (typeahead spam) and item-detail
            // endpoints (movie/tv/season — fetched repeatedly by more-info-modal).
            return apiPath.Contains("/discover/") ||
                   apiPath.Contains("/genre") ||
                   apiPath.Contains("/similar") ||
                   apiPath.Contains("/recommendations") ||
                   apiPath.Contains("/person/") ||
                   apiPath.Contains("/collection/") ||
                   apiPath.Contains("/keyword") ||
                   apiPath.Contains("/search") ||
                   apiPath.StartsWith("/api/v1/movie/", StringComparison.OrdinalIgnoreCase) ||
                   apiPath.StartsWith("/api/v1/tv/", StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>
        /// Sent by a client that can show an answer from before the cache's TTL passed: it gets one at once, marked by
        /// status 203, asks again without this header and corrects what it shows.
        /// </summary>
        internal const string AcceptPastHeader = "X-JE-Accept-Past";

        // What a page opens with: the first page of a discover feed, the genre lists and the genre tiles. Later pages are read
        // while the reader scrolls and have to belong to the first page they follow. A page without a title, or no tile at
        // all, is worth asking for again.
        private static bool IsKeptPast(string apiPath, string json)
            => apiPath.StartsWith("/api/v1/genres/", StringComparison.OrdinalIgnoreCase)
                || (apiPath.StartsWith("/api/v1/discover/genreslider/", StringComparison.OrdinalIgnoreCase) && json.Contains('{', StringComparison.Ordinal))
                || (!json.Contains("\"results\":[]", StringComparison.Ordinal)
                    && apiPath.StartsWith("/api/v1/discover/", StringComparison.OrdinalIgnoreCase)
                    && (apiPath.Contains("?page=1&", StringComparison.Ordinal) || apiPath.EndsWith("?page=1", StringComparison.Ordinal)));

        // A list that is none, a page or a filmography without its list, a title without its number: a proxy's own message
        // ("Login required") comes as JSON and with status 200 too. Handed on, it would be read as "nothing there", and kept.
        private static bool IsUnreadable(string apiPath, string json)
        {
            var path = apiPath.Split('?')[0];
            bool Under(string start) => path.StartsWith("/api/v1/" + start, StringComparison.OrdinalIgnoreCase);
            bool Ends(string end) => path.EndsWith(end, StringComparison.OrdinalIgnoreCase);
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            JsonValueKind Kind(string name) => root.TryGetProperty(name, out var value) ? value.ValueKind : JsonValueKind.Undefined;
            if (Under("genres/") || Under("discover/genreslider/") || Under("languages") || Under("watchproviders/") || Under("overrideRule")
                || Under("service/sonarr/lookup/") || Under("settings/") || Ends("/service/sonarr") || Ends("/service/radarr"))
                return root.ValueKind != JsonValueKind.Array;
            if (root.ValueKind != JsonValueKind.Object) return true;
            if (Under("service/")) return Kind("server") != JsonValueKind.Object;
            if (Under("certifications/")) return Kind("certifications") != JsonValueKind.Object;
            if (Ends("/quota")) return Kind("movie") == JsonValueKind.Undefined && Kind("tv") == JsonValueKind.Undefined;
            if (Under("discover/") || Under("search") || Ends("/similar") || Ends("/recommendations") || Ends("/user") || Ends("/request") || Ends("/issue"))
                return Kind("results") is not (JsonValueKind.Array or JsonValueKind.Null);
            if (Ends("/combined_credits")) return Kind("cast") != JsonValueKind.Array && Kind("crew") != JsonValueKind.Array;
            if (Ends("/ratingscombined")) return Kind("rt") != JsonValueKind.Object && Kind("imdb") != JsonValueKind.Object;
            if (Ends("/ratings")) return Kind("title") != JsonValueKind.String && Kind("criticsScore") != JsonValueKind.Number;
            return Kind("id") != JsonValueKind.Number;
        }

        /// <summary>
        /// Reads the caller's Spoiler Guard state once, before a route sends several proxied reads at the same
        /// time. Each of them looks for it in HttpContext.Items and stores it there when it is missing, and that
        /// dictionary takes one writer at a time.
        /// </summary>
        /// <param name="callerId">The authenticated caller.</param>
        private void LoadGuardsBeforeParallelReads(string? callerId) => _ = _spoilerSeerrRedactor.LoadRows(callerId, HttpContext, _requestUsers);

        /// <summary>
        /// Runs the caller's parental-rating limit over a proxied Seerr body:
        /// list responses come back filtered, blocked detail/sub-resource
        /// responses become 403. Unrestricted users pass through untouched.
        /// </summary>
        /// <param name="database">The mark of the database it is from, for the numbers in it (<see cref="SeerrNumberSource"/>).</param>
        private async Task<IActionResult> ApplyParentalFilterAsync(string json, string apiPath, string jellyfinUserId, string apiKey = "", string? database = null)
        {
            try
            {
                var result = await _parentalFilter.ApplyAsync(json, apiPath, jellyfinUserId, HttpContext.RequestAborted, _requestUsers.Get);
                if (result.Block) return ParentalBlockedResult();
                if (result.RetryLater)
                {
                    // Titles on this page are still being verified (the lookups keep
                    // running server-side): a retryable status makes the client
                    // re-fetch the page instead of showing the unverified rows as gone.
                    Response.Headers["Retry-After"] = "2";
                    return StatusCode(504, new { error = true, code = "parental_pending", message = "Parental rating lookups for this page are still running; retry shortly." });
                }
                // After the parental filter, which reads what this removes, and on the way
                // out of the shared response cache, so one user's guards never reach another.
                var body = _spoilerSeerrRedactor.RedactSeerr(result.Body, apiPath, jellyfinUserId, HttpContext, _requestUsers);
                var servers = Shared.Seerr.SeerrServices.KindIn(apiPath);
                return SeerrAnswer(SeerrNumberSource.Mark(MarkHiddenItems(body, jellyfinUserId), apiPath, database, wanted: Request.Headers.ContainsKey(SeerrNumberSource.Header)), rules: string.Equals(apiPath, OverrideRules, StringComparison.OrdinalIgnoreCase),
                    unnamed: servers != null && !Shared.Arr.ArrServiceNames.ToldTo(false, Guid.TryParse(jellyfinUserId, out var id) ? _requestUsers.Get(id) : null) ? servers : null, apiKey: apiKey,
                    marked: string.Equals(apiPath, RadarrServers, StringComparison.OrdinalIgnoreCase));
            }
            catch (OperationCanceledException) when (HttpContext.RequestAborted.IsCancellationRequested)
            {
                return StatusCode(499); // browser went away (also reachable from the response-cache path)
            }
            catch (System.IO.InvalidDataException)
            {
                return UncheckableAnswer(); // the redactor has logged why
            }
        }

        // Per caller, so after the shared response cache like the two filters before it.
        private string MarkHiddenItems(string json, string jellyfinUserId)
            => Guid.TryParse(jellyfinUserId, out var userId) && _requestUsers.Get(userId) is { } user
                ? Shared.Seerr.SeerrLibraryItems.MarkHidden(json, _libraryManager, user, _logger)
                : json;

        private const string OverrideRules = "/api/v1/overrideRule";
        private const string RadarrServers = "/api/v1/service/radarr";

        /// <summary>
        /// Every successful Seerr answer leaves here. People's e-mail addresses are for Jellyfin administrators; an
        /// answer that cannot be checked for them is a failure for anyone else.
        /// </summary>
        /// <param name="json">The answer, with the other filters applied.</param>
        /// <param name="unreadable">For the answer to a write: what to report when it cannot be checked.</param>
        /// <param name="rules">Whether these are the override rules, which only Seerr administrators are given.</param>
        /// <param name="unnamed">What of Seerr's servers is listed here (<see cref="Shared.Seerr.SeerrServices.KindIn"/>) when this caller does not read their names.</param>
        /// <param name="apiKey">The API key of the Seerr those servers were read from.</param>
        /// <param name="marked">Whether an administrator's settings page chooses from this list, and stores which Seerr it was of.</param>
        private IActionResult SeerrAnswer(string json, Shared.Seerr.SeerrRequestOutcome? unreadable = null, bool rules = false, string? unnamed = null, string apiKey = "", bool marked = false)
        {
            if (IsAdminUser()) return Content(marked ? Shared.Seerr.AutoMovieChoice.Marked(json, apiKey) : json, "application/json");
            if ((unnamed == null || Shared.Seerr.SeerrServices.TryUnname(json, unnamed, apiKey, out json))
                && Shared.Seerr.SeerrPeople.TryRedact(json, out var redacted, rules)) return Content(redacted, "application/json");
            _logger.Warning("[Seerr] A Seerr answer could not be read, so it was not sent on: it may hold people's e-mail addresses, or names that are not for everybody.");
            return UncheckableAnswer(unreadable);
        }

        // Seerr answered, with something that is not sent on because what it holds could not be checked.
        private ObjectResult UncheckableAnswer(Shared.Seerr.SeerrRequestOutcome? outcome = null)
            => StatusCode(502, new Shared.Seerr.SeerrError { Code = Shared.Seerr.SeerrErrorCode.ParseError }.ToProxyErrorResponse(admin: false, outcome));

        /// <param name="body">The JSON body of a write that names one title.</param>
        /// <param name="idProperty">The body's property with the title's TMDB id.</param>
        /// <param name="jellyfinUserId">The calling Jellyfin user.</param>
        private async Task<bool> IsTitleBodyParentalBlockedAsync(string body, string idProperty, string jellyfinUserId)
        {
            // Unrestricted users: nothing to check, whatever the body looks like.
            if (!_parentalFilter.TryGetRestrictedPolicy(jellyfinUserId, out _, _requestUsers.Get)) return false;

            // Restricted users: a body we cannot identify as an allowed movie/tv
            // title is refused (fail closed), including string ids like "550".
            try
            {
                using var doc = JsonDocument.Parse(body);
                var rootEl = doc.RootElement;
                if (rootEl.ValueKind != JsonValueKind.Object || !rootEl.TryGetProperty(idProperty, out var idEl)) return true;
                int mediaId;
                if (idEl.ValueKind == JsonValueKind.Number)
                {
                    if (!idEl.TryGetInt32(out mediaId)) return true;
                }
                else if (idEl.ValueKind != JsonValueKind.String || !int.TryParse(idEl.GetString(), System.Globalization.NumberStyles.Integer, System.Globalization.CultureInfo.InvariantCulture, out mediaId))
                {
                    return true;
                }
                var mediaType = rootEl.TryGetProperty("mediaType", out var mtEl) && mtEl.ValueKind == JsonValueKind.String ? mtEl.GetString() : null;
                if (mediaType != "movie" && mediaType != "tv") return true;
                return mediaId <= 0 || await _parentalFilter.IsBlockedAsync(mediaType, mediaId, jellyfinUserId, default, _requestUsers.Get);
            }
            catch (JsonException)
            {
                return true;
            }
        }

        // Seerr permissions that allow choosing server, quality profile and root folder on a request (ADMIN implies all).
        private const JellyseerrPermission AdvancedRequestPermissions =
            JellyseerrPermission.ADMIN | JellyseerrPermission.REQUEST_ADVANCED | JellyseerrPermission.MANAGE_REQUESTS;

        private static readonly string[] AdvancedRequestFields = { "serverId", "profileId", "rootFolder", "languageProfileId", "tags" };

        /// <summary>
        /// Removes the advanced options (server, profile, root folder, language profile, tags) from a request body.
        /// Returns the body unchanged when it is not a JSON object.
        /// </summary>
        private static string StripAdvancedRequestOptions(string content)
        {
            try
            {
                if (System.Text.Json.Nodes.JsonNode.Parse(content) is not System.Text.Json.Nodes.JsonObject body)
                {
                    return content;
                }

                foreach (var field in AdvancedRequestFields)
                {
                    body.Remove(field);
                }

                return body.ToJsonString();
            }
            catch (JsonException)
            {
                return content;
            }
        }

        /// <summary>The settings, and how often the kept answers were cleared before they were read: a save replaces the settings first,
        /// then clears those.</summary>
        private static (long CacheClears, Configuration.PluginConfiguration? Config) SeerrSettings() => (SeerrResponses.Clears, JellyfinEnhanced.Instance?.Configuration);

        /// <summary>Stands in a path for the number of the caller's Seerr account, so that it is the one of the account that asks.</summary>
        private const string CallersNumber = "{caller}";

        /// <param name="callerResolved">Receives the caller's linked Seerr user once it is looked up, for an action that
        /// shapes the reply by it (the issue detail's canComment) without resolving the caller a second time.</param>
        /// <param name="settings">What <see cref="SeerrSettings"/> gave an action that has used it already; null: the present ones.</param>
        /// <param name="forWrite">A read that a write waits for: like that one it runs to its end when the browser goes away.</param>
        /// <param name="again">Whether this is the second try: the account of the first one was not good any more when Seerr was to be asked.</param>
        /// <param name="numbers">For what names something by a number of Seerr's, to change it: the database that number is from.</param>
        /// <param name="until">For a read that has less time than the browser gives it: ends it, and stands for the browser going away too.
        /// While the caller is looked up it throws <see cref="OperationCanceledException"/>.</param>
        private async Task<IActionResult> ProxyJellyseerrRequest(string apiPath, HttpMethod method, string? content = null, Action<JellyseerrUser?>? callerResolved = null,
            (long CacheClears, Configuration.PluginConfiguration? Config)? settings = null, bool forWrite = false, bool again = false, SeerrNumberSource? numbers = null, CancellationToken until = default)
        {
            var (askedPath, asked) = (apiPath, content);
            // Propagate client disconnects (superseded search queries, page
            // navigations) to the upstream Seerr/TMDB call so we stop doing
            // work nobody will read. Only GETs are cancellable: POSTs (requests,
            // issues) must run to completion even if the browser goes away.
            var ct = until.CanBeCanceled ? until : method == HttpMethod.Get && !forWrite ? HttpContext.RequestAborted : CancellationToken.None;

            // Writes are not idempotent: every failed write says whether it may have
            // been applied (docs/rewrite/seerr-proxy-outcomes.md), and once one has been
            // handed to the network it is never retried or failed over to another URL.
            var isWrite = method != HttpMethod.Get;
            Shared.Seerr.SeerrRequestOutcome? notSent = isWrite ? Shared.Seerr.SeerrRequestOutcome.NotSent : null;

            var (cacheClears, config) = settings ?? SeerrSettings();
            if (config == null || !config.JellyseerrEnabled || string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
            {
                _logger.Warning("[Seerr] Seerr integration is not configured or enabled.");
                return isWrite
                    ? StatusCode(503, Shared.Seerr.SeerrProxyErrorResponse.Create("not_configured", "Seerr integration is not configured or enabled.", notSent))
                    : StatusCode(503, "Seerr integration is not configured or enabled.");
            }

            // Resolve user ID from authenticated principal (not caller-controlled headers)
            var jellyfinUserId = UserHelper.GetCurrentUserId(User)?.ToString();
            if (string.IsNullOrEmpty(jellyfinUserId))
            {
                _logger.Warning("[Seerr] Could not resolve Jellyfin user ID from the authenticated principal.");
                return Forbid();
            }

            // resolve the Seerr user ONCE up-front and reuse for
            // both ID-extraction and the non-admin permission check below.
            // Previously made TWO calls (and TWO Seerr round-trips when
            // JellyseerrDisableCache=true), doubling load on debugging admins.
            // An answer that may be kept needs no Seerr: for that one the account is confirmed only when Seerr is asked after all.
            // For everything else before its rights refuse anything.
            var use = isWrite || forWrite ? SeerrAccountUse.Changed
                : IsCacheableApiPath(apiPath, method) && !again ? SeerrAccountUse.Kept : SeerrAccountUse.Asked;
            var databases = SeerrDatabases.Changes;
            var (seerrUser, lookupFailed) = await _seerrUserLookup.FindJellyseerrUser(jellyfinUserId, config, use: use).WaitAsync(until);
            // The settings were saved while the former Seerr was asked who this is. (Who brings settings stays with that Seerr.)
            if (!isWrite && settings == null && SeerrResponses.Clears != cacheClears) return await ProxyJellyseerrRequest(apiPath, method, content, callerResolved, until: until);
            callerResolved?.Invoke(seerrUser);
            var jellyseerrUserId = seerrUser?.Id.ToString();
            if (string.IsNullOrEmpty(jellyseerrUserId))
            {
                if (!lookupFailed)
                    LogNoSeerrAccount($"[Seerr] Could not find a Seerr user for Jellyfin user {_userDisplayResolver.ResolveUserDisplay(jellyfinUserId)}, so nothing is asked for them.", jellyfinUserId);
                // When the lookup finds nobody because every Seerr URL
                // is returning a Cloudflare/proxy HTML challenge, the generic
                // "user not linked" message misleads the admin. Do one quick
                // reachability probe so the frontend gets a structured reason
                // it can render in a banner, matching /jellyseerr/user-status.
                // The probe is cached so a Seerr outage doesn't fan out N
                // status probes from the negative-user-cache window.
                // Seerr's /status needs no API key, so it says nothing when the user list itself was refused or broke off.
                bool reachable = !lookupFailed && await IsSeerrReachableCached();

                if (!reachable)
                {
                    // Admins get a pointer to the JE log (which carries the
                    // full code=Cloudflare5xx status=. cf-ray=. line);
                    // non-admins get plain copy.
                    var unreachableMsg = IsAdminUser()
                        ? "Can't reach Seerr. Check the JE log for cf-ray / Content-Type / status details."
                        : "Can't reach Seerr right now. Please try again in a moment.";
                    return StatusCode(502, Shared.Seerr.SeerrProxyErrorResponse.Create("unreachable", unreachableMsg, notSent));
                }
                if (Shared.Seerr.SeerrUserLookup.IsJellyseerrImportBlocked(jellyfinUserId, config))
                {
                    return StatusCode(403, Shared.Seerr.SeerrProxyErrorResponse.Create("blocked", "Your administrator has disabled Seerr for your account.", notSent));
                }
                return NotFound(Shared.Seerr.SeerrProxyErrorResponse.Create("unlinked", "Current Jellyfin user is not linked to a Jellyseerr user.", notSent));
            }

            apiPath = apiPath.Replace(CallersNumber, jellyseerrUserId, StringComparison.Ordinal);

            // Whom a request is for is taken out of it: Seerr does not know the field, and only administrators can choose somebody.
            var meant = method == HttpMethod.Post && apiPath.StartsWith("/api/v1/request", StringComparison.OrdinalIgnoreCase) ? PersonMeant.In(content) : null;
            content = meant?.Request.ToJsonString() ?? content;

            // Enforce Seerr permissions for write operations and sensitive reads.
            // Jellyfin admins bypass all permission checks (they can do anything in Seerr).
            // For non-admins, validate before proxying so we return a clear 403 rather than
            // letting Seerr reject the request with a generic error.
            if (!IsAdminUser())
            {
                // reuse the Seerr user we already resolved at
                // line ~647 — no second lookup.
                if (seerrUser != null)
                {
                    var perms = seerrUser.Permissions;
                    bool isSeerrAdmin = JellyseerrPermissionHelper.HasPermission(perms, JellyseerrPermission.ADMIN);

                    if (!isSeerrAdmin)
                    {
                        // POST /api/v1/request — make a request
                        if (method == HttpMethod.Post && apiPath.StartsWith("/api/v1/request", StringComparison.OrdinalIgnoreCase))
                        {
                            if (!JellyseerrPermissionHelper.HasAnyPermission(perms,
                                JellyseerrPermission.REQUEST | JellyseerrPermission.REQUEST_MOVIE | JellyseerrPermission.REQUEST_TV))
                                return StatusCode(403, Shared.Seerr.SeerrProxyErrorResponse.Create("no_request_permission", "You do not have permission to make requests in Seerr.", notSent, error: false));

                            if (content != null && !JellyseerrPermissionHelper.HasAnyPermission(perms, AdvancedRequestPermissions))
                                content = StripAdvancedRequestOptions(content);
                        }

                        // POST /api/v1/issue — report an issue
                        if (method == HttpMethod.Post && apiPath.StartsWith("/api/v1/issue", StringComparison.OrdinalIgnoreCase))
                        {
                            if (!JellyseerrPermissionHelper.HasAnyPermission(perms,
                                JellyseerrPermission.CREATE_ISSUES | JellyseerrPermission.MANAGE_ISSUES))
                                return StatusCode(403, Shared.Seerr.SeerrProxyErrorResponse.Create("no_issue_permission", "You do not have permission to report issues in Seerr.", notSent, error: false));
                        }

                        // GET /api/v1/issue — view issues list (any of: ?query, exact, /id)
                        // The /api/v1/issue/{id} path was previously not gated by this
                        // check.— non-admin without VIEW_ISSUES could
                        // fetch any issue by id by guessing.
                        if (method == HttpMethod.Get && (apiPath.StartsWith("/api/v1/issue?", StringComparison.OrdinalIgnoreCase)
                            || apiPath.StartsWith("/api/v1/issue/", StringComparison.OrdinalIgnoreCase)
                            || string.Equals(apiPath, "/api/v1/issue", StringComparison.OrdinalIgnoreCase)))
                        {
                            if (!JellyseerrPermissionHelper.HasAnyPermission(perms,
                                JellyseerrPermission.VIEW_ISSUES | JellyseerrPermission.MANAGE_ISSUES))
                                return StatusCode(403, new { code = "no_issue_view_permission", message = "You do not have permission to view issues in Seerr." });
                        }

                        // GET /api/v1/service/sonarr|radarr, /api/v1/service/{type}/{id}:
                        // Seerr does not gate these behind REQUEST_ADVANCED, so require just
                        // the ability to request. /api/v1/overrideRule needs it too; Seerr
                        // itself lets only its admins read that one (answered below).
                        if (method == HttpMethod.Get && (
                            apiPath.StartsWith("/api/v1/service/", StringComparison.OrdinalIgnoreCase)
                            || apiPath.StartsWith("/api/v1/overrideRule", StringComparison.OrdinalIgnoreCase)))
                        {
                            if (!JellyseerrPermissionHelper.HasAnyPermission(perms,
                                JellyseerrPermission.REQUEST | JellyseerrPermission.REQUEST_MOVIE | JellyseerrPermission.REQUEST_TV
                                | JellyseerrPermission.REQUEST_ADVANCED | JellyseerrPermission.MANAGE_REQUESTS))
                                return StatusCode(403, new { code = "no_request_permission", message = "You do not have permission to make requests in Seerr." });
                        }
                    }
                }
            }
            else if (meant != null)
            {
                if (await FindPersonMeantAsync(meant, (cacheClears, config)) is { } refused) return refused;
                content = meant.Request.ToJsonString();
            }

            if (method == HttpMethod.Post && apiPath.StartsWith("/api/v1/request", StringComparison.OrdinalIgnoreCase))
            {
                (content, var elsewhere) = ChosenInThisSeerr(content, config);
                if (elsewhere != null) return elsewhere;
                (content, var noFolder) = await WithFolderPathAsync(content, config, jellyseerrUserId);
                if (noFolder != null) return noFolder;
            }

            // Only Seerr admins may read the override rules (Permission.ADMIN in Seerr 3.x and
            // Jellyseerr 2.x), and Seerr applies them itself when a request is created. The proxy
            // acts as the linked Seerr user, so anyone else has none to read here, not Seerr's 403.
            if (method == HttpMethod.Get && string.Equals(apiPath, OverrideRules, StringComparison.OrdinalIgnoreCase)
                && seerrUser != null && !JellyseerrPermissionHelper.HasPermission(seerrUser.Permissions, JellyseerrPermission.ADMIN))
            {
                return Content("[]", "application/json");
            }

            // The server-side response cache keeps every answer for the user it was given to. Seerr reads as
            // the linked account, so even TMDB metadata (genres, people, keywords) comes in that account's
            // display language, and titles carry its request and watchlist state.
            bool isCacheable = IsCacheableApiPath(apiPath, method) && !config.JellyseerrDisableCache;
            var cacheKey = $"{jellyfinUserId}:{apiPath}";
            // Parental ratings (#581): a restricted user may not request a title
            // above their limit, whichever surface the request came from, nor put it on their watchlist.
            var titleIdProperty = method != HttpMethod.Post ? null
                : apiPath.StartsWith("/api/v1/request", StringComparison.OrdinalIgnoreCase) ? "mediaId"
                : apiPath.StartsWith("/api/v1/watchlist", StringComparison.OrdinalIgnoreCase) ? "tmdbId"
                : null;
            if (titleIdProperty != null
                && content != null
                && await IsTitleBodyParentalBlockedAsync(content, titleIdProperty, jellyfinUserId))
            {
                return StatusCode(403, Shared.Seerr.SeerrProxyErrorResponse.Create("parental_block", "This title is above your parental rating limit.", notSent));
            }

            // Taken before the answer is: should another database be found in between, a change that names a number in it is refused, never sent.
            var database = SeerrDatabases.MarkOf(config.JellyseerrUrls, config.JellyseerrApiKey);
            if (isCacheable && SeerrResponses.TryGet(cacheKey, GetResponseCacheTtl, out var cachedContent))
            {
                return await ApplyParentalFilterAsync(cachedContent, apiPath, jellyfinUserId, database: database);
            }
            // The limit and the guards of now, as over any answer. One they cannot pass as it is waits for Seerr instead.
            if (isCacheable && Request.Headers.ContainsKey(AcceptPastHeader) && SeerrResponses.TryGetPast(cacheKey, out var pastContent))
            {
                if (await ApplyParentalFilterAsync(pastContent, apiPath, jellyfinUserId, database: database) is ContentResult past)
                {
                    past.StatusCode = StatusCodes.Status203NonAuthoritative;
                    return past;
                }
                Response.Headers.Remove("Retry-After");
            }

            // Seerr is asked in the caller's name from here on: with the number they have in the database that answers now.
            if ((use == SeerrAccountUse.Kept && !config.JellyseerrDisableCache
                    && !await SeerrDatabases.IsStillAsync(_httpClientFactory, config.JellyseerrUrls, config.JellyseerrApiKey, forWrite: false))
                || SeerrDatabases.Changes != databases)
            {
                return !again
                    ? await ProxyJellyseerrRequest(askedPath, method, asked, callerResolved, settings, forWrite, again: true, numbers, until)
                    : StatusCode(502, Shared.Seerr.SeerrProxyErrorResponse.Create("unreachable", "Can't reach Seerr right now. Please try again in a moment.", notSent));
            }
            // (With nothing kept nobody has asked yet which it is.)
            database = config.JellyseerrDisableCache && SeerrNumberSource.IsNumbered(apiPath)
                ? await SeerrDatabases.MarkAsync(_httpClientFactory, config.JellyseerrUrls, config.JellyseerrApiKey, forWrite: false)
                : SeerrDatabases.MarkOf(config.JellyseerrUrls, config.JellyseerrApiKey);
            if (numbers?.IsFormer == true) return SeerrHasChanged();

            // The same read by this user is on its way (another row, tab or device): its answer serves both.
            IDisposable? lead = null;
            if (isCacheable && SeerrResponses.JoinOrLead(cacheKey, cacheClears, out lead) is { } underway)
            {
                try
                {
                    await underway.WaitAsync(ct);
                }
                catch (OperationCanceledException)
                {
                    return StatusCode(499);
                }

                if (SeerrResponses.TryGet(cacheKey, GetResponseCacheTtl, out var shared))
                {
                    return await ApplyParentalFilterAsync(shared, apiPath, jellyfinUserId, database: database);
                }

                // The settings were saved, or the title requested, while this waited: what was read above is from before.
                if (SeerrResponses.Clears != cacheClears) return await ProxyJellyseerrRequest(apiPath, method, content, callerResolved);
            }

            using var leading = lead;
            // That read can have come to its end since the look above, and then nobody was left to wait for.
            if (lead != null && SeerrResponses.TryGet(cacheKey, GetResponseCacheTtl, out var justKept))
            {
                lead.Dispose();
                return await ApplyParentalFilterAsync(justKept, apiPath, jellyfinUserId, database: database);
            }

            var urls = Shared.Seerr.SeerrAddresses.Parse(config.JellyseerrUrls, Shared.Seerr.SeerrAddressSeparators.Lines);
            var httpClient = Shared.Seerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
            httpClient.Timeout = TimeSpan.FromSeconds(15);

            int lastStatusCode = 502;
            object lastErrorBody = new { error = true, code = "unreachable", message = "Can't reach Seerr right now. Please try again in a moment." };
            // Every write failure that falls through the loop was provably not sent:
            // anything sent returns from inside the loop.
            if (isWrite)
            {
                lastErrorBody = Shared.Seerr.SeerrProxyErrorResponse.Create("unreachable", "Can't reach Seerr right now. Please try again in a moment.", notSent);
            }

            // Set once a URL answered this read. The answer's status and text stay together: a later URL that
            // cannot be reached does not replace either.
            var readAnswered = false;
            foreach (var url in urls)
            {
                var requestUri = $"{url}{apiPath}";
                // High-frequency endpoints that don't need a per-call INFO line.
                // also covers /search/keyword (typeahead) and item-
                // detail endpoints (movie/tv/season) which more-info-modal hits
                // repeatedly.
                bool isQuietEndpoint = apiPath.Contains("/similar")
                    || apiPath.Contains("/recommendations")
                    || apiPath.Contains("/discover/")
                    || apiPath.Contains("/search")
                    || apiPath.Contains("/genre")
                    || apiPath.Contains("/keyword")
                    || apiPath.StartsWith("/api/v1/movie/", StringComparison.OrdinalIgnoreCase)
                    || apiPath.StartsWith("/api/v1/tv/", StringComparison.OrdinalIgnoreCase)
                    || apiPath.StartsWith("/api/v1/person/", StringComparison.OrdinalIgnoreCase);
                bool isIssuePolling = apiPath.Contains("/issue?");

                if (!isQuietEndpoint)
                {
                    var userDisplay = _userDisplayResolver.ResolveUserDisplay(jellyfinUserId);
                    if (isIssuePolling)
                        LogPollingRequest(userDisplay, requestUri, $"{jellyfinUserId}:{apiPath}");
                    else
                        _logger.Info($"[Seerr] Proxying Seerr request for user {userDisplay} to: {requestUri}");
                }

                // Set immediately before the write is handed to HttpClient. From then
                // on the write may reach Seerr, so it ends here whatever happens.
                var writeDispatched = false;
                try
                {
                    string? json = null;
                    Shared.Seerr.SeerrError? error = null;
                    var upstreamStatus = 0;
                    var repeated = false;
                    // Seerr answers 5xx when its own TMDB call fails, which happens in
                    // bursts (a cold page fires several TMDB calls at once) and clears
                    // within a second. Retry idempotent GETs a couple of times before
                    // reporting the failure, so a page's first load doesn't come up empty.
                    var attempts = method == HttpMethod.Get ? 3 : 1;
                    for (var attempt = 1; attempt <= attempts; attempt++)
                    {
                        using var request = Shared.Seerr.SeerrHttpHelper.BuildRequest(
                            method, requestUri, config.JellyseerrApiKey, jellyseerrUserId, content);
                        if (content != null && attempt == 1) _logger.Debug($"[Seerr] Request body: {content}");

                        writeDispatched = isWrite;
                        using var response = await httpClient.SendAsync(request, ct);
                        upstreamStatus = (int)response.StatusCode;
                        (json, error) = await Shared.Seerr.SeerrHttpHelper.ReadResponseAsync(response, requestUri, ct);
                        var transient = error != null && error.HttpStatus >= 500 && error.HttpStatus <= 599
                            && error.Code != Shared.Seerr.SeerrErrorCode.HtmlResponse
                            && error.Code != Shared.Seerr.SeerrErrorCode.Cloudflare5xx;
                        repeated = transient && attempt > 1;
                        if (!transient || attempt == attempts) break;
                        _logger.Debug($"[Seerr] Seerr returned {error!.HttpStatus} for {Shared.Seerr.SeerrHttpHelper.WithoutQuery(apiPath)}; retrying ({attempt}/{attempts - 1})");
                        await Task.Delay(TimeSpan.FromMilliseconds(400 * attempt), ct);
                    }

                    // A 2xx that is not a complete JSON document (truncated, empty or garbled), or not what Seerr answers to a
                    // write, cannot confirm it, so that is reported as unknown below. A read of it would show a title without its
                    // requests, or half a list, and be kept as that; so would a read of JSON that is something else than asked for.
                    if (error == null && json != null
                        && (isWrite ? !Shared.Seerr.SeerrRequestOutcomes.ConfirmsWrite(json, upstreamStatus)
                            : !Shared.Seerr.SeerrRequestOutcomes.IsUsableWriteResponse(json) || IsUnreadable(apiPath, json)))
                    {
                        error = isWrite
                            ? Shared.Seerr.SeerrError.UnusableWriteAnswer(upstreamStatus, requestUri)
                            : Shared.Seerr.SeerrError.UnusableReadAnswer(upstreamStatus, requestUri);
                        json = null;
                    }

                    if (error == null && json != null)
                    {
                        // Seerr answers 202 when a request had nothing left to create (every season
                        // already requested). That is not a success: no request exists afterwards.
                        if (method == HttpMethod.Post
                            && upstreamStatus == 202
                            && apiPath.StartsWith("/api/v1/request", StringComparison.OrdinalIgnoreCase))
                        {
                            return SeerrWriteFailure(409, Shared.Seerr.SeerrProxyErrorResponse.Create(
                                "nothing_to_request",
                                Shared.Seerr.SeerrError.SanitizeMessage(Shared.Seerr.SeerrHttpHelper.ExtractSeerrMessage(json) ?? "Everything you selected has already been requested."),
                                Shared.Seerr.SeerrRequestOutcome.Rejected), apiPath, content, url);
                        }

                        // Cache only verified-JSON 2xx responses. The Content-Type
                        // guard inside ReadResponseAsync prevents HTML challenge
                        // pages from being cached as JSON for 10 min.
                        if (isCacheable)
                        {
                            SeerrResponses.Set(cacheKey, json, GetResponseCacheTtl, cacheClears, IsKeptPast(apiPath, json));
                        }
                        // a successful POST /api/v1/request changes
                        // mediaInfo.requests on the corresponding /movie/{id}
                        // or /tv/{id} response. Evict cached detail entries
                        // for that media so the next modal open shows fresh
                        // state ("Pending" instead of "Request").
                        if (method == HttpMethod.Post
                            && apiPath.StartsWith("/api/v1/request", StringComparison.OrdinalIgnoreCase)
                            && content != null)
                        {
                            Shared.Seerr.SeerrCaches.ForgetTitle(Shared.Seerr.SeerrCaches.TitleOf(content));
                        }
                        return method == HttpMethod.Get
                            ? await ApplyParentalFilterAsync(json, apiPath, jellyfinUserId, config.JellyseerrApiKey, database)
                            : SeerrAnswer(json, Shared.Seerr.SeerrRequestOutcome.Unknown);
                    }

                    // Every row of every page meets the same outage, so it is said once a minute; a refusal of one path, and any
                    // write, is about what was asked.
                    if (isWrite || !IsOutage(error!) || OutageLog.IsNews("Seerr " + url, $"{error!.Code} {error.HttpStatus}"))
                        _logger.Warning($"[Seerr] Seerr request failed for user {_userDisplayResolver.ResolveUserDisplay(jellyfinUserId)} at {url}: code={error!.Code} status={error.HttpStatus} cf-ray={error.CfRay} — {error.Message}");

                    // Map structured error → HTTP status + structured envelope.
                    // The frontend can switch on `code` to display a meaningful
                    // banner instead of "discovery silently disappeared".
                    lastStatusCode = error.Code switch
                    {
                        Shared.Seerr.SeerrErrorCode.HtmlResponse => 502,
                        Shared.Seerr.SeerrErrorCode.UpstreamRedirect => 502,
                        Shared.Seerr.SeerrErrorCode.Cloudflare5xx => 502,
                        Shared.Seerr.SeerrErrorCode.ParseError => 502,
                        Shared.Seerr.SeerrErrorCode.Unauthorized => 401,
                        Shared.Seerr.SeerrErrorCode.Forbidden => 403,
                        _ => error.HttpStatus > 0 ? error.HttpStatus : 502,
                    };

                    if (isWrite)
                    {
                        // Seerr (or something in front of it) answered this write: report
                        // that answer; another URL would be a second, independent write.
                        var outcome = Shared.Seerr.SeerrRequestOutcomes.ForUpstreamError(error);
                        return SeerrWriteFailure(lastStatusCode, error.ToProxyErrorResponse(IsAdminUser(), outcome), apiPath, content, url);
                    }

                    // admins keep the upstream URL in the response;
                    // non-admins get a sanitised version that strips it.
                    var admin = IsAdminUser();
                    lastErrorBody = repeated
                        ? error.ToProxyErrorResponse(admin, null) with { Repeated = true }
                        : admin ? error.ToAdminResponseShape() : error.ToResponseShape();
                    readAnswered = true;
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested)
                {
                    // The browser aborted the request (superseded search, page
                    // navigation). Not an upstream failure: don't log as error,
                    // don't cache, don't fail over to the next Seerr URL.
                    // 499 = "client closed request"; nobody is listening anyway.
                    // A timeout-caused OperationCanceledException (ct not
                    // cancelled) falls through to the generic handler below.
                    return StatusCode(499);
                }
                catch (Exception ex)
                {
                    if (isWrite || OutageLog.IsNews("Seerr " + url, ex.Message))
                        _logger.Error($"[Seerr] Failed to connect to Seerr URL for user {_userDisplayResolver.ResolveUserDisplay(jellyfinUserId)}: {url}. Error: {ex.Message}");
                    var message = IsAdminUser()
                        ? $"Failed to reach {url}: {ex.Message}"
                        : "Can't reach Seerr right now. Please try again in a moment.";
                    if (!isWrite)
                    {
                        if (!readAnswered)
                        {
                            lastErrorBody = new { error = true, code = "unreachable", message };
                        }

                        continue;
                    }

                    // A refused connect or failed DNS lookup proves nothing reached this
                    // URL, so the next one may still be tried. Anything else (timeout,
                    // reset, a response cut short) may have been applied.
                    if (writeDispatched && !Shared.Seerr.SeerrRequestOutcomes.IsProvablyUnsent(ex))
                    {
                        return SeerrWriteFailure(502, Shared.Seerr.SeerrProxyErrorResponse.Create("unreachable", message, Shared.Seerr.SeerrRequestOutcome.Unknown), apiPath, content, url);
                    }

                    lastErrorBody = Shared.Seerr.SeerrProxyErrorResponse.Create("unreachable", message, notSent);
                }
            }

            return StatusCode(lastStatusCode, lastErrorBody);
        }

        // The service as a whole, not the title or list that was asked for.
        private static bool IsOutage(Shared.Seerr.SeerrError error)
            => error.HttpStatus is >= 500 or 401 or 429 || error.Code is Shared.Seerr.SeerrErrorCode.HtmlResponse or Shared.Seerr.SeerrErrorCode.UpstreamRedirect or Shared.Seerr.SeerrErrorCode.Cloudflare5xx or Shared.Seerr.SeerrErrorCode.ParseError;

        /// <summary>
        /// Ends a write that was handed to a Seerr URL without a usable success. Never
        /// retried or failed over: the body says whether it may have been applied.
        /// An unknown request outcome also evicts the title's cached details, so the
        /// browser's follow-up status read sees what Seerr actually holds.
        /// </summary>
        /// <param name="status">The proxy HTTP status.</param>
        /// <param name="body">The failure envelope, with its request outcome set.</param>
        /// <param name="apiPath">The Seerr API path written to.</param>
        /// <param name="content">The forwarded request body.</param>
        /// <param name="url">The configured Seerr base URL the write went to (log only).</param>
        /// <returns>The failure result.</returns>
        private ObjectResult SeerrWriteFailure(int status, Shared.Seerr.SeerrProxyErrorResponse body, string apiPath, string? content, string url)
        {
            var outcome = body.RequestOutcome ?? Shared.Seerr.SeerrRequestOutcome.Unknown;
            _logger.Warning($"[Seerr] Seerr write {apiPath} at {url} ended with outcome={outcome.ToWireValue()} status={status}; not retried on another URL.");
            if (outcome == Shared.Seerr.SeerrRequestOutcome.Unknown
                && apiPath.StartsWith("/api/v1/request", StringComparison.OrdinalIgnoreCase)
                && content != null)
            {
                Shared.Seerr.SeerrCaches.ForgetTitle(Shared.Seerr.SeerrCaches.TitleOf(content));
            }
            return StatusCode(status, body);
        }

        // Dedup tracker for high-frequency polling log lines.
        // Key = (userId, apiPath), Value = (last logged message, count since last log, last log time)
        private static readonly System.Collections.Concurrent.ConcurrentDictionary<string, (string LastMsg, int Count, DateTime LastLogged)>
            _pollLogDedup = new();
        private static readonly TimeSpan _pollLogInterval = TimeSpan.FromMinutes(5);

        /// <summary>
        /// Logs a high-frequency polling request, consolidating repeated identical calls into a
        /// single summary line every <see cref="_pollLogInterval"/> rather than one line per poll.
        /// </summary>
        private void LogPollingRequest(string userDisplay, string requestUri, string dedupKey)
        {
            var now = DateTime.UtcNow;

            // The key holds the user and the query: drop what nobody polls any more.
            if (_pollLogDedup.Count > 500)
            {
                foreach (var old in _pollLogDedup.Where(entry => now - entry.Value.LastLogged > 2 * _pollLogInterval)) _pollLogDedup.TryRemove(old);
            }

            _pollLogDedup.AddOrUpdate(
                dedupKey,
                _ =>
                {
                    // First occurrence — log immediately
                    _logger.Info($"[Seerr] Proxying Seerr request for user {userDisplay} to: {requestUri}");
                    return (requestUri, 0, now);
                },
                (_, existing) =>
                {
                    var newCount = existing.Count + 1;
                    if (now - existing.LastLogged >= _pollLogInterval)
                    {
                        // Enough time has passed — emit a consolidated summary
                        _logger.Info($"[Seerr] Proxying Seerr request for user {userDisplay} to: {requestUri} (repeated {newCount}x in last {_pollLogInterval.TotalMinutes:0}m)");
                        return (requestUri, 0, now);
                    }
                    // Still within the quiet window — suppress
                    return (existing.LastMsg, newCount, existing.LastLogged);
                });
        }
    }
}
