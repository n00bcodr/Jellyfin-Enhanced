using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Auth;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Querying;
using MediaBrowser.Model.Search;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.HiddenContent
{
    public sealed class HiddenContentResponseFilter : IAsyncActionFilter
    {
        private const string FileName = "hidden-content.json";
        private const string CacheKey = "__JE_HC_FILTER_CACHE";

        // Cross-request in-memory cache keyed by userId (N-format string).
        // Eliminates per-request disk reads for hidden-content.json.
        private static readonly BoundedMap<string, (HideContext Ctx, DateTime CachedAt, long Generation, bool Read)> _hcCache = new(4096, comparer: StringComparer.OrdinalIgnoreCase);
        // How often each user's entry was invalidated. An entry counts only under the generation it was read in,
        // so a read that overlaps a save cannot bring the list from before it back.
        private static readonly ConcurrentDictionary<string, long> _hcGenerations = new(StringComparer.OrdinalIgnoreCase);
        private static readonly TimeSpan _hcCacheTtl = TimeSpan.FromSeconds(30);

        /// <summary>
        /// Makes the next request of this user re-read hidden-content.json. Call this immediately after any write to
        /// it. The context stays, for when that read fails.
        /// </summary>
        public static void InvalidateUser(string userId)
        {
            if (string.IsNullOrEmpty(userId)) return;
            _hcGenerations.AddOrUpdate(userId, 1, static (_, generation) => generation + 1);
        }

        /// <summary>Forgets a user whose account was deleted.</summary>
        /// <param name="userId">The user.</param>
        internal static void ForgetUser(Guid userId)
        {
            _hcCache.Remove(userId.ToString("N"));
            _hcGenerations.TryRemove(userId.ToString("N"), out _);
            _warnedReadFailure.Remove(userId);
        }

        // Shared immutable surface sets. Kept as statics so neither route matching nor per-request
        // surface resolution allocates.
        private static readonly string[] ContinueWatchingSurface = { "continuewatching" };
        private static readonly string[] LibrarySurface = { "library" };
        private static readonly string[] NextUpSurface = { "nextup" };
        private static readonly string[] UpcomingSurface = { "upcoming" };
        private static readonly string[] RecommendationsSurface = { "recommendations" };
        private static readonly string[] SearchSurface = { "search" };
        private static readonly string[] DetailsSurface = { "details" };

        // A route whose Surfaces is null resolves its surface(s) per request - see ResolveSurfaces.
        private static readonly Dictionary<(string, string), (string[]? Surfaces, ResponseHandler Handler)> _routes
            = new(KeyComparer.Instance)
        {
            { ("Items", "GetResumeItems"),         (ContinueWatchingSurface, FilterQueryResult) },
            { ("Items", "GetResumeItemsLegacy"),   (ContinueWatchingSurface, FilterQueryResult) },
            { ("Items", "GetItems"),               (LibrarySurface,          FilterQueryResult) },
            { ("Items", "GetItemsByUserIdLegacy"), (LibrarySurface,          FilterQueryResult) },
            { ("UserLibrary", "GetLatestMedia"),       (LibrarySurface, FilterEnumerable) },
            { ("UserLibrary", "GetLatestMediaLegacy"), (LibrarySurface, FilterEnumerable) },
            { ("TvShows", "GetNextUp"),                (NextUpSurface,          FilterQueryResult) },
            { ("TvShows", "GetUpcomingEpisodes"),      (UpcomingSurface,        FilterQueryResult) },
            { ("Suggestions", "GetSuggestions"),       (RecommendationsSurface, FilterQueryResult) },
            { ("Suggestions", "GetSuggestionsLegacy"), (RecommendationsSurface, FilterQueryResult) },
            { ("Movies", "GetMovieRecommendations"),   (RecommendationsSurface, FilterRecommendationRows) },
            { ("Search", "GetSearchHints"),            (SearchSurface,          FilterSearchHints) },
            // "More like this" of every kind of title: one action behind several addresses.
            { ("Library", "GetSimilarItems"),          (DetailsSurface,         FilterQueryResult) },

            // Home Screen Sections (IAmParadox27/jellyfin-plugin-home-sections) builds the home rows from
            // its OWN endpoint instead of Jellyfin's native ones, so on an HSS home screen a "Remove from
            // Continue Watching" hide that /UserItems/Resume honours came straight back on the next refresh.
            // Its response is a plain BaseItemDtoQueryResult, so the native handler fits as-is. The surface
            // is not fixed per route (it depends on which section was asked for), so it is left null here
            // and resolved from the {sectionType} route value per request. Matching on controller/action
            // name alone means no compile-time or runtime dependency on the plugin: with HSS absent the
            // route simply never matches and nothing here runs.
            { ("HomeScreen", "GetSectionContent"),     (null, FilterQueryResult) },
        };

        /// <summary>
        /// Maps a Home Screen Sections section id (its `{sectionType}` route value) to the hide surface(s)
        /// that row represents. Only the rows that mirror a scoped JE surface are listed; every other
        /// section falls back to "library" (see <see cref="ResolveSurfaces"/>).
        /// </summary>
        /// <remarks>
        /// Deliberately not listed, and why the "library" fallback is the right answer for each:
        /// HSS's Upcoming rows are Sonarr/Radarr/Lidarr/Readarr calendar data as synthetic DTOs with a fresh
        /// Guid per item per request, and its Discover rows are Seerr results with no Jellyfin id at all, so
        /// no hide entry can ever match either of them whatever surface they are given. Its MyRequests row is
        /// different — it resolves each request to a real library item, so entries DO match there and the
        /// fallback means a global hide is honoured (gated by the Library filter toggle rather than the
        /// Requests one). Mapping that row to "requests" instead is arguable; it is left alone because the
        /// behaviour could not be verified against a live Seerr-backed install.
        /// </remarks>
        private static readonly Dictionary<string, string[]> _homeScreenSectionSurfaces
            = new(StringComparer.OrdinalIgnoreCase)
        {
            { "ContinueWatching", ContinueWatchingSurface },
            { "NextUp",           NextUpSurface },
            // One row rendering resume items and next-up items together. Both surfaces are in play, but they
            // are NOT applied to the whole list: each item is judged against the surface it is actually
            // appearing as (see FilterMixedHomeRow), so a Next-Up hide cannot suppress an episode that is
            // now in the row as a resume item, and vice versa.
            { "ContinueWatchingNextUp", new[] { "continuewatching", "nextup" } },
        };

        private delegate void ResponseHandler(ActionExecutedContext executed, HideContext hide, string surface, HiddenContentResponseFilter filter);

        // Re-warn at most once per hour so a real Jellyfin upgrade isn't permanently invisible after the first warn.
        private static readonly TimeSpan ShapeMismatchReWarnInterval = TimeSpan.FromHours(1);
        private static readonly BoundedMap<string, bool> _warnedShapeMismatch = new(64, ShapeMismatchReWarnInterval);
        private static readonly BoundedMap<Guid, bool> _warnedReadFailure = new(4096);

        private static void WarnShapeMismatchOnce(Logger logger, string surface, string handlerName, IActionResult? result)
        {
            if (!_warnedShapeMismatch.TryAdd(surface, true)) return;
            var actualType = result?.GetType().FullName ?? "(null)";
            logger.Warning($"[HiddenContent] {handlerName} for surface '{surface}' got an unexpected response shape ({actualType}); filter is no-op for this endpoint. Likely a Jellyfin upgrade changed the response type. Re-warns hourly.");
        }

        private readonly UserConfigurationManager _configManager;
        private readonly Logger _logger;
        private readonly ILibraryManager _library;

        public HiddenContentResponseFilter(UserConfigurationManager configManager, Logger logger, ILibraryManager library)
        {
            _configManager = configManager;
            _logger = logger;
            _library = library;
        }

        public async Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
        {
            if (!TryGetRoute(context, out var route))
            {
                await next().ConfigureAwait(false);
                return;
            }

            var hcEnabled = JellyfinEnhanced.Instance?.Configuration?.HiddenContentEnabled == true;
            var surfaces = ResolveSurfaces(context, route.Surfaces);

            // "Remove from Continue Watching" (RemovalIsOn, below) keeps the home-section Remove surfaces
            // (Continue Watching + Next Up) filtering on even when HC's master switch is off.
            var isRemoveSurface = false;
            foreach (var s in surfaces)
            {
                if (string.Equals(s, "continuewatching", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(s, "nextup", StringComparison.OrdinalIgnoreCase))
                {
                    isRemoveSurface = true;
                    break;
                }
            }
            if (!hcEnabled && !isRemoveSurface)
            {
                await next().ConfigureAwait(false);
                return;
            }

            var userId = UserHelper.GetCurrentUserId(context.HttpContext.User) ?? Guid.Empty;
            if (userId == Guid.Empty)
            {
                await next().ConfigureAwait(false);
                return;
            }

            var hide = LoadHideContext(context.HttpContext, userId);
            if (hide.IsEmpty || (!hcEnabled && !RemovalIsOn(_configManager, userId)))
            {
                await next().ConfigureAwait(false);
                return;
            }

            // Pure metadata-resolver Ids calls bypass — JE's batchCheckParentSeries cascade caches missing IDs as deleted forever.
            if (surfaces.Length == 1 && surfaces[0] == "library" && IsMetadataResolverIdsCall(context))
            {
                await next().ConfigureAwait(false);
                return;
            }

            var executed = await next().ConfigureAwait(false);

            // The action threw, so there is no response to filter and no shape to diagnose. Without this
            // the handler would read a null Result and log a shape-mismatch warning blaming a Jellyfin
            // upgrade — wrong, and it would burn that surface's hourly warn slot ahead of a genuine one.
            // Reachable through any endpoint that can fault, including plugin sections doing network I/O.
            if (executed.Exception is not null && !executed.ExceptionHandled)
            {
                return;
            }

            try
            {
                if (surfaces.Length > 1)
                {
                    FilterMixedHomeRow(executed, hide, this);
                }
                else
                {
                    route.Handler(executed, hide, surfaces[0], this);
                }
            }
            catch (Exception ex)
            {
                _logger.Error($"[HiddenContent] HC response filter handler failed for surface '{string.Join("+", surfaces)}' — entries will pass through unfiltered for this request: {ex.Message}");
            }
        }

        /// <summary>
        /// Filters a home row that renders resume items and next-up items in one list — Home Screen Sections'
        /// combined "Continue Watching / Next Up" section.
        /// </summary>
        /// <remarks>
        /// Each item is judged against the surface it is actually appearing as rather than against both
        /// scopes at once: only a resume item carries a playback position. Applying the union to the whole
        /// list would mean a Next-Up-scoped hide also suppressed that episode once the user had started
        /// watching it and it had become a Continue Watching entry — invisible on every other surface, since
        /// the native resume row and HSS's separate Continue Watching row would both still show it. This
        /// mirrors what the client-side row detector does per card, so the two halves agree.
        /// </remarks>
        private static void FilterMixedHomeRow(ActionExecutedContext executed, HideContext hide, HiddenContentResponseFilter filter)
        {
            if (executed.Result is not ObjectResult or || or.Value is not QueryResult<BaseItemDto> qr)
            {
                WarnShapeMismatchOnce(filter._logger, "continuewatching+nextup", nameof(FilterMixedHomeRow), executed.Result);
                return;
            }
            var items = qr.Items;
            if (items is null || items.Count == 0) return;

            var kept = new List<BaseItemDto>(items.Count);
            var dropped = 0;
            foreach (var item in items)
            {
                var surface = (item.UserData?.PlaybackPositionTicks ?? 0) > 0 ? "continuewatching" : "nextup";
                if (filter.IsHidden(item, hide, surface)) { dropped++; continue; }
                kept.Add(item);
            }
            if (dropped == 0) return;

            or.Value = new QueryResult<BaseItemDto>(
                qr.StartIndex,
                TotalAfter(qr.StartIndex, qr.TotalRecordCount, items.Count, dropped),
                kept);
        }

        /// <summary>
        /// Resolves the hide surface(s) a request should be filtered against.
        /// </summary>
        /// <param name="context">The executing action, for route values and query string.</param>
        /// <param name="routeSurfaces">The route's fixed surfaces, or null when they are request-dependent.</param>
        /// <returns>One or more surface names; never empty.</returns>
        private static string[] ResolveSurfaces(ActionExecutingContext context, string[]? routeSurfaces)
        {
            // Home Screen Sections: the row's surface is whichever section was requested.
            if (routeSurfaces is null)
            {
                var sectionType = context.RouteData?.Values is { } rv
                    && rv.TryGetValue("sectionType", out var rawSection)
                        ? rawSection as string
                        : null;

                // Unmapped, unknown and plugin-registered section types fall back to "library" — the same
                // treatment a native library list gets, so only a global hide reaches them (no scope is
                // ever stored as "library"). Conservative by design: a future HSS section keeps working
                // without a JE update, and a row-scoped hide can never over-hide somewhere it shouldn't.
                return !string.IsNullOrEmpty(sectionType)
                    && _homeScreenSectionSurfaces.TryGetValue(sectionType, out var sectionSurfaces)
                        ? sectionSurfaces
                        : LibrarySurface;
            }

            // /Items doubles as library list + search results — searchTerm wins, then fall back to library.
            if (routeSurfaces.Length == 1 && routeSurfaces[0] == "library" && HasSearchTerm(context))
            {
                return SearchSurface;
            }

            return routeSurfaces;
        }

        private static bool HasSearchTerm(ActionExecutingContext context)
        {
            var q = context.HttpContext?.Request?.Query;
            if (q == null) return false;
            return HasNonEmpty(q, "searchTerm") || HasNonEmpty(q, "SearchTerm");
        }

        private static bool HasNonEmpty(IQueryCollection q, string key)
            => q.TryGetValue(key, out var v) && !string.IsNullOrWhiteSpace(v.ToString());

        private static bool IsMetadataResolverIdsCall(ActionExecutingContext context)
        {
            var q = context.HttpContext?.Request?.Query;
            if (q == null) return false;
            if (!HasNonEmpty(q, "Ids") && !HasNonEmpty(q, "ids")) return false;
            if (IsRecursiveTrue(q, "Recursive") || IsRecursiveTrue(q, "recursive")) return false;
            if (HasNonEmpty(q, "ParentId") || HasNonEmpty(q, "parentId")) return false;
            return true;
        }

        private static bool IsRecursiveTrue(IQueryCollection q, string key)
            => q.TryGetValue(key, out var v) && string.Equals(v.ToString().Trim(), "true", StringComparison.OrdinalIgnoreCase);

        private static bool TryGetRoute(ActionExecutingContext context, out (string[]? Surfaces, ResponseHandler Handler) route)
        {
            route = default;
            var rv = context.RouteData?.Values;
            if (rv is null) return false;
            if (!rv.TryGetValue("controller", out var rawC) || rawC is not string controller) return false;
            if (!rv.TryGetValue("action", out var rawA) || rawA is not string action) return false;
            return _routes.TryGetValue((controller, action), out route);
        }

        /// <summary>
        /// Whether "Remove from Continue Watching" is on for this user. The administrator's switch is only the default of
        /// the one in the user's own settings. Those that cannot be read do not say it is off: what was removed stays away.
        /// </summary>
        internal static bool RemovalIsOn(UserConfigurationManager users, Guid userId)
        {
            if (JellyfinEnhanced.Instance?.Configuration?.RemoveContinueWatchingEnabled == true) return true;
            try { return users.ReadUserConfiguration<JellyfinEnhancedUserSettings>(userId.ToString("N"), "settings.json").RemoveContinueWatchingEnabled; }
            catch (Exception) { return true; }
        }

        private HideContext LoadHideContext(HttpContext httpContext, Guid userId)
        {
            // 1. Per-request cache, avoids repeated work within a single request (e.g. nested filter calls).
            if (httpContext.Items.TryGetValue(CacheKey, out var cached) && cached is HideContext hit)
            {
                return hit;
            }

            // 2. Cross-request in-memory cache, avoids disk reads on every Jellyfin API call.
            var userIdN = userId.ToString("N");
            var now = DateTime.UtcNow;
            var generation = _hcGenerations.GetValueOrDefault(userIdN);
            if (_hcCache.TryGetValue(userIdN, out var entry) && entry.Generation == generation && (now - entry.CachedAt) < _hcCacheTtl)
            {
                httpContext.Items[CacheKey] = entry.Ctx;
                return entry.Ctx;
            }

            // 3. Cache miss, read from disk.
            HideContext ctx;
            var read = true;
            try
            {
                ctx = HideContext.Build(_configManager.ReadUserConfiguration<UserHiddenContent>(userIdN, FileName));
                _warnedReadFailure.Remove(userId);
            }
            catch (Exception ex)
            {
                // Not reading the list does not mean nothing is hidden. What a damaged one still says counts; where some of
                // it is lost, or it cannot be opened, the list as last read, and only without one what is left.
                var left = UserConfigurationManager.IsDamage(ex) && _configManager.ReadDamaged(userIdN, FileName) is { } file
                    ? DamagedHiddenContent.Read(file, out read) : null;
                read &= left != null;
                var known = !read && entry.Read;
                ctx = known ? entry.Ctx : HideContext.Build(left);
                // Dedup once per user per process so a corrupt file doesn't spam Error on every matched request.
                if (_warnedReadFailure.TryAdd(userId, true))
                {
                    _logger.Error($"[HiddenContent] Failed to read hidden-content.json for user {userId} — {(known ? "the list as last read is used" : read ? "what can still be read of it is used" : left != null ? "what can still be read of it is used, other entries will pass through unfiltered" : "entries will pass through unfiltered")} until the file is repaired: {ex.Message}");
                }
                read |= known;
            }

            _hcCache[userIdN] = (ctx, now, generation, read);
            httpContext.Items[CacheKey] = ctx;
            return ctx;
        }

        /// <summary>
        /// The total to answer once <paramref name="dropped"/> of the <paramref name="returned"/> items are gone. Lower
        /// only when these were the whole result: clients page by the total, so one lowered by what this page lost
        /// would put the last items out of reach (and differ from page to page).
        /// </summary>
        private static int TotalAfter(int startIndex, int total, int returned, int dropped)
            => startIndex == 0 && total <= returned ? Math.Max(0, total - dropped) : total;

        private static void FilterQueryResult(ActionExecutedContext executed, HideContext hide, string surface, HiddenContentResponseFilter filter)
        {
            if (executed.Result is not ObjectResult or || or.Value is not QueryResult<BaseItemDto> qr)
            {
                WarnShapeMismatchOnce(filter._logger, surface, nameof(FilterQueryResult), executed.Result);
                return;
            }
            var items = qr.Items;
            if (items is null || items.Count == 0) return;

            var kept = new List<BaseItemDto>(items.Count);
            var dropped = 0;
            foreach (var item in items)
            {
                if (filter.IsHidden(item, hide, surface)) { dropped++; continue; }
                kept.Add(item);
            }
            if (dropped == 0) return;

            or.Value = new QueryResult<BaseItemDto>(
                qr.StartIndex,
                TotalAfter(qr.StartIndex, qr.TotalRecordCount, items.Count, dropped),
                kept);
        }

        private static void FilterEnumerable(ActionExecutedContext executed, HideContext hide, string surface, HiddenContentResponseFilter filter)
        {
            if (executed.Result is not ObjectResult or || or.Value is not IEnumerable<BaseItemDto> raw)
            {
                WarnShapeMismatchOnce(filter._logger, surface, nameof(FilterEnumerable), executed.Result);
                return;
            }

            var kept = new List<BaseItemDto>();
            var dropped = 0;
            foreach (var item in raw)
            {
                if (filter.IsHidden(item, hide, surface)) { dropped++; continue; }
                kept.Add(item);
            }
            if (dropped == 0) return;
            or.Value = kept;
        }

        // Movies > Suggestions: rows of films, most of them headed by the name of one ("Because you watched …").
        private static void FilterRecommendationRows(ActionExecutedContext executed, HideContext hide, string surface, HiddenContentResponseFilter filter)
        {
            if (executed.Result is not ObjectResult or || or.Value is not IEnumerable<RecommendationDto> raw)
            {
                WarnShapeMismatchOnce(filter._logger, surface, nameof(FilterRecommendationRows), executed.Result);
                return;
            }

            // Jellyfin makes the rows as they are read, so they are read once.
            var kept = new List<RecommendationDto>();
            foreach (var row in raw)
            {
                // Of a row about a film this is the film's id.
                if (IsHiddenById(row.CategoryId.ToString(), null, hide, surface)) continue;
                var films = (row.Items ?? []).Where(item => !filter.IsHidden(item, hide, surface)).ToArray();
                if (films.Length == 0) continue;
                kept.Add(new RecommendationDto
                {
                    Items = films, RecommendationType = row.RecommendationType, BaselineItemName = row.BaselineItemName, CategoryId = row.CategoryId,
                });
            }

            or.Value = kept;
        }

        // A SearchHint does not say of which show an episode or a season is; the library does.
        private static void FilterSearchHints(ActionExecutedContext executed, HideContext hide, string surface, HiddenContentResponseFilter filter)
        {
            if (executed.Result is not ObjectResult or || or.Value is not SearchHintResult sh)
            {
                WarnShapeMismatchOnce(filter._logger, surface, nameof(FilterSearchHints), executed.Result);
                return;
            }
            var hints = sh.SearchHints;
            if (hints is null || hints.Count == 0) return;

            var kept = new List<SearchHint>(hints.Count);
            var dropped = 0;
            foreach (var hint in hints)
            {
                if (IsHiddenById(hint.Id.ToString(), filter.SeriesOf(hint.Id, null, hint.Type, hide, surface)?.ToString(), hide, surface)) { dropped++; continue; }
                kept.Add(hint);
            }
            if (dropped == 0) return;
            or.Value = new SearchHintResult(kept, TotalAfter(0, sh.TotalRecordCount, hints.Count, dropped));
        }

        private bool IsHidden(BaseItemDto item, HideContext hide, string surface)
            => IsHiddenById(item.Id.ToString(), SeriesOf(item.Id, item.SeriesId, item.Type, hide, surface)?.ToString(), hide, surface);

        // Jellyfin lists a new episode or season for the seconds until it has read it in, and until then it does not say
        // of which show it is. Its folder does.
        private Guid? SeriesOf(Guid itemId, Guid? seriesId, BaseItemKind type, HideContext hide, string surface)
        {
            if (seriesId is { } named && named != Guid.Empty) return named;
            if (type is not (BaseItemKind.Episode or BaseItemKind.Season) || hide.SeriesIdScopes.Count == 0 || !ShouldFilterSurface(hide.Settings, surface)) return null;
            try
            {
                return _library.FindItem(itemId) is { } found ? LibrarySeriesResolver.FindSeries(found, _library)?.Id : null;
            }
            catch (Exception ex)
            {
                _logger.Warning($"[HiddenContent] The show of {itemId} could not be looked up: {ex.Message}");
                return null;
            }
        }

        private static bool IsHiddenById(string itemIdStr, string? seriesIdStr, HideContext hide, string surface)
        {
            var itemId = NormalizeId(itemIdStr);
            var seriesId = seriesIdStr is null ? null : NormalizeId(seriesIdStr);

            if (hide.ItemIdScopes.TryGetValue(itemId, out var scopes))
            {
                foreach (var s in scopes)
                {
                    if (ScopeAppliesToSurface(s, surface, hide.Settings)) return true;
                }
            }

            if (seriesId is not null && hide.SeriesIdScopes.TryGetValue(seriesId, out var sScopes))
            {
                foreach (var s in sScopes)
                {
                    if (ScopeAppliesToSurface(s, surface, hide.Settings)) return true;
                }
            }

            // Item is itself a Series row whose entry was keyed series-scope.
            if (hide.SeriesIdScopes.TryGetValue(itemId, out var selfSeriesScopes))
            {
                foreach (var s in selfSeriesScopes)
                {
                    if (ScopeAppliesToSurface(s, surface, hide.Settings)) return true;
                }
            }

            return false;
        }

        private static bool ScopeAppliesToSurface(string scope, string surface, HiddenContentSettings settings)
        {
            // Per-surface gate — toggling "Filter Continue Watching" off suppresses ALL CW filtering, including explicit-scope hides.
            if (!ShouldFilterSurface(settings, surface)) return false;

            if (string.Equals(scope, surface, StringComparison.OrdinalIgnoreCase)) return true;
            if (string.Equals(scope, "homesections", StringComparison.OrdinalIgnoreCase)
                && (string.Equals(surface, "nextup", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(surface, "continuewatching", StringComparison.OrdinalIgnoreCase)))
            {
                return true;
            }
            return string.Equals(scope, "global", StringComparison.OrdinalIgnoreCase);
        }

        private static bool ShouldFilterSurface(HiddenContentSettings s, string surface)
        {
            if (s == null || !s.Enabled) return false;
            return surface switch
            {
                "library" or "details" => s.FilterLibrary,
                "discovery" => s.FilterDiscovery,
                "search" => s.FilterSearch,
                "upcoming" => s.FilterUpcoming,
                "calendar" => s.FilterCalendar,
                "recommendations" => s.FilterRecommendations,
                "requests" => s.FilterRequests,
                "nextup" => s.FilterNextUp,
                "continuewatching" => s.FilterContinueWatching,
                _ => true,
            };
        }

        private static string NormalizeId(string id)
        {
            if (string.IsNullOrEmpty(id)) return string.Empty;
            if (Guid.TryParse(id, out var g) || Guid.TryParseExact(id, "N", out g))
            {
                return g.ToString();
            }
            return id.ToLowerInvariant();
        }

        private sealed class HideContext
        {
            public static readonly HideContext Empty = new HideContext();

            public Dictionary<string, HashSet<string>> ItemIdScopes { get; } = new(StringComparer.OrdinalIgnoreCase);
            public Dictionary<string, HashSet<string>> SeriesIdScopes { get; } = new(StringComparer.OrdinalIgnoreCase);
            public HiddenContentSettings Settings { get; private set; } = new HiddenContentSettings();

            public bool IsEmpty => ItemIdScopes.Count == 0 && SeriesIdScopes.Count == 0;

            /// <param name="data">The list; null when nothing is known of it.</param>
            public static HideContext Build(UserHiddenContent? data)
            {
                if (data?.Items == null || data.Items.Count == 0)
                {
                    return new HideContext { Settings = data?.Settings ?? new HiddenContentSettings() };
                }

                var ctx = new HideContext { Settings = data.Settings ?? new HiddenContentSettings() };
                if (!ctx.Settings.Enabled) return ctx;

                foreach (var entry in data.Items.Values)
                {
                    if (entry == null || string.IsNullOrWhiteSpace(entry.ItemId)) continue;
                    var id = NormalizeId(entry.ItemId);
                    var scope = string.IsNullOrEmpty(entry.HideScope) ? "global" : entry.HideScope.ToLowerInvariant();

                    AddScope(ctx.ItemIdScopes, id, scope);
                    // One that does not say what it is may be a series: what is left of a damaged list, and what the button of
                    // a library card stored until it said so.
                    if (string.IsNullOrEmpty(entry.Type) || string.Equals(entry.Type, "Series", StringComparison.OrdinalIgnoreCase))
                    {
                        AddScope(ctx.SeriesIdScopes, id, scope);
                    }
                }
                return ctx;
            }

            private static void AddScope(Dictionary<string, HashSet<string>> dict, string key, string scope)
            {
                if (!dict.TryGetValue(key, out var set))
                {
                    set = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                    dict[key] = set;
                }
                set.Add(scope);
            }
        }

        private sealed class KeyComparer : IEqualityComparer<(string, string)>
        {
            public static readonly KeyComparer Instance = new();
            public bool Equals((string, string) x, (string, string) y)
                => string.Equals(x.Item1, y.Item1, StringComparison.OrdinalIgnoreCase)
                && string.Equals(x.Item2, y.Item2, StringComparison.OrdinalIgnoreCase);
            public int GetHashCode((string, string) obj)
                => HashCode.Combine(
                    StringComparer.OrdinalIgnoreCase.GetHashCode(obj.Item1 ?? string.Empty),
                    StringComparer.OrdinalIgnoreCase.GetHashCode(obj.Item2 ?? string.Empty));
        }
    }
}
