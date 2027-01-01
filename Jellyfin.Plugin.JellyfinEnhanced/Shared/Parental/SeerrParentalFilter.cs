using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Data;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Enums;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Globalization;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental
{
    /// <summary>
    /// Enforces each Jellyfin user's parental-rating limit on the Seerr surfaces
    /// the plugin proxies (issue #581). Seerr/TMDB list responses carry no
    /// certification, so for a *restricted* user (MaxParentalRating set, or
    /// "block unrated" enabled) every movie/series row is resolved to a parental
    /// score and TMDB's adult mark — TMDB's own title with its certifications when a
    /// TMDB key is configured, otherwise Seerr's full detail — through a user-neutral
    /// cache (default 24 h), and rows above the limit are removed, as is every adult
    /// title, rated or not. Detail
    /// endpoints answer 403 for blocked titles and request POSTs are refused, so
    /// a restricted user can't reach a hidden title through a direct link.
    ///
    /// Users without a limit pay nothing: the filter returns before any lookup.
    /// Unresolvable titles fail closed for restricted users (hidden), because
    /// exposure is the failure mode that matters here.
    ///
    /// Rating semantics mirror Jellyfin's own <c>BaseItem.IsParentalAllowed</c>
    /// (see <see cref="ParentalRatingDecision"/>); certifications are picked as Jellyfin's
    /// TMDB providers pick them (<see cref="SeerrCertificationExtractor"/>).
    /// Design adapted from Jellyfin-Canopy's SeerrParentalFilter (GPL-3.0), rating branch only.
    /// </summary>
    public sealed partial class SeerrParentalFilter
    {
        /// <summary>Outcome of <see cref="ApplyAsync"/>.</summary>
        /// <param name="Block">True when the whole response must be refused (blocked detail / sub-resource).</param>
        /// <param name="Body">The (possibly filtered) JSON body to return when not blocked.</param>
        /// <param name="RetryLater">True when a paged feed could not be verified within the budget: the body is the safe partial page, but the caller should answer 504 so the client re-fetches once the pending lookups (which keep running) have landed in the cache.</param>
        public readonly record struct Result(bool Block, string Body, bool RetryLater = false);

        // TMDB's title lookups answer in ~0.4-1.3 s from a cold
        // connection; 16 in flight keeps a two-feed page (40 titles) under ~2 s
        // and stays well under TMDB's ~50 req/s.
        private const int MaxConcurrentFetches = 16;
        // Re-serialised (filtered) bodies keep '<', '>' and '&' literal, as Seerr's
        // own JSON does; the default encoder would escape them to \uXXXX. Safe for
        // application/json, and it keeps filtered and unfiltered bodies alike.
        private static readonly JsonSerializerOptions RelaxedJson = new() { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
        private const int MaxCacheEntries = 20000;
        private static readonly TimeSpan OverallBudget = TimeSpan.FromSeconds(12);
        private static readonly TimeSpan PerFetchTimeout = TimeSpan.FromSeconds(8);

        // How long the first of TMDB and Seerr has the lookup to itself, and how long Seerr goes first once TMDB used
        // that up, so a page of titles does not wait for it once each.
        private static readonly TimeSpan HeadStart = TimeSpan.FromSeconds(3);
        private static readonly TimeSpan TmdbPause = TimeSpan.FromMinutes(1);
        private long _tmdbPausedUntilTicks;

        /// <summary>The clock a title lookup's time limits run on (tests have their own).</summary>
        internal TimeProvider Clock { get; init; } = TimeProvider.System;

        // A title whose certification could not be fetched stays "unverified"
        // (hidden for restricted users) for this long before being retried, so a
        // TMDB hiccup or a deleted title doesn't trigger a refetch on every list.
        private static readonly TimeSpan NegativeCacheTtl = TimeSpan.FromMinutes(5);

        private readonly IHttpClientFactory _httpClientFactory;
        private readonly IUserManager _userManager;
        private readonly ILocalizationManager _localization;
        private readonly IServerConfigurationManager _serverConfig;
        private readonly Logger _logger;
        private volatile SeerrAllowedTagExclusions _tagExclusions = new(null);
        private long _nextExclusionWarning;

        // One outbound fan-out limit for list responses across the whole server,
        // not per response: a handful of restricted users opening big lists must
        // not multiply it. Single-title checks (a detail page, a request POST) are
        // one coalesced lookup each and bypass it.
        private readonly SemaphoreSlim _throttle = new(MaxConcurrentFetches);

        /// <summary>
        /// A title's parental signature: its rating score, TMDB's adult mark and, when
        /// fetched from a body that carries them, its cleaned TMDB keyword and genre names.
        /// Keywords/Genres null = tag data not fetched (rating-only lookup). Adult null =
        /// a series whose body does not carry the mark (<see cref="StatesAdult"/>).
        /// </summary>
        private sealed record Signature(int? Score, int? SubScore, bool? Adult, string[]? Keywords, string[]? Genres);

        // Resolved signature per "{mediaType}:{tmdbId}:{region}" — user-neutral.
        // Unresolved = the fetch failed (negative entry, short TTL); Sig with a null
        // Score and Unresolved false = fetched fine but the title is unrated.
        private readonly ConcurrentDictionary<string, (Signature? Sig, bool Unresolved, DateTime CachedAt)> _certCache = new(StringComparer.Ordinal);

        // Titles whose *tag* upgrade recently failed while a good rating-only entry
        // exists: tag-rule callers get "unverified" (hidden) without re-fetching
        // until NegativeCacheTtl passes; rating-only callers are unaffected.
        private readonly ConcurrentDictionary<string, DateTime> _tagFetchFailedAt = new(StringComparer.Ordinal);

        // Series whose adult mark TMDB did not give a moment ago, and the key it was asked with: they are shown as without a
        // TMDB key, and it is not asked again until NegativeCacheTtl passes or another key is saved.
        private readonly ConcurrentDictionary<string, (DateTime At, string TmdbKey)> _markMissing = new(StringComparer.Ordinal);

        // Coalesces concurrent fetches of the same title (tag-bearing and
        // rating-only fetches coalesce separately: a rating-only fetch in flight
        // cannot satisfy a caller with tag rules).
        private readonly ConcurrentDictionary<string, Lazy<Task<Signature?>>> _inFlight = new(StringComparer.Ordinal);

        /// <summary>Creates the filter; registered as a singleton so its caches and fetch pool are shared.</summary>
        public SeerrParentalFilter(
            IHttpClientFactory httpClientFactory,
            IUserManager userManager,
            ILocalizationManager localization,
            IServerConfigurationManager serverConfig,
            Logger logger)
        {
            _httpClientFactory = httpClientFactory;
            _userManager = userManager;
            _localization = localization;
            _serverConfig = serverConfig;
            _logger = logger;
        }

        // ── Policy ───────────────────────────────────────────────────────────

        /// <summary>A user's effective parental limit (rating limit + cleaned tag rules).</summary>
        public readonly record struct Policy(
            int? MaxScore,
            int? MaxSubScore,
            bool BlockUnratedMovies,
            bool BlockUnratedSeries,
            HashSet<string> BlockedTags,
            HashSet<string> AllowedTags)
        {
            /// <summary>True when the user has any Blocked or Allowed Tags (keyword lookups are then needed).</summary>
            public bool HasTagRules => (BlockedTags?.Count ?? 0) > 0 || (AllowedTags?.Count ?? 0) > 0;

            /// <summary>True when anything at all may be hidden from this user.</summary>
            public bool IsRestricted => MaxScore.HasValue || BlockUnratedMovies || BlockUnratedSeries || HasTagRules;

            /// <summary>Whether unrated titles of the given kind ("movie" / "tv") are hidden.</summary>
            public bool BlocksUnrated(string mediaType) => mediaType == "tv" ? BlockUnratedSeries : BlockUnratedMovies;
        }

        // Always on (there is no admin toggle): a user's Jellyfin parental controls
        // are the policy, and the filter does nothing for users without any. Not
        // tied to JellyseerrEnabled: the TMDB passthrough is reachable without
        // Seerr and must be gated by the same policy.
        private static bool IsEnabled() => JellyfinEnhanced.Instance?.Configuration != null;

        /// <summary>
        /// Resolves the caller's parental policy. Returns false when the feature is
        /// off, the user is unknown, or the user has no limit — i.e. nothing to filter.
        /// </summary>
        /// <param name="jellyfinUserId">The calling Jellyfin user.</param>
        /// <param name="policy">The caller's limit, when restricted.</param>
        /// <param name="userLookup">
        /// Reads the user; the caller's per-request lookup (<see cref="UserLookupMemo.Get"/>) so a
        /// request that checks many titles reads the user once. Null reads it from the user manager.
        /// Must never answer from a cache that outlives the request: the policy is read per request.
        /// </param>
        /// <returns>True when the caller has a limit to apply.</returns>
        public bool TryGetRestrictedPolicy(string? jellyfinUserId, out Policy policy, Func<Guid, JUser?>? userLookup = null)
        {
            policy = default;
            if (!IsEnabled() || string.IsNullOrEmpty(jellyfinUserId) || !Guid.TryParse(jellyfinUserId, out var userGuid))
            {
                return false;
            }

            var user = userLookup != null ? userLookup(userGuid) : _userManager.GetUserById(userGuid);
            if (user == null)
            {
                return false;
            }

            // Same source Jellyfin's own gate reads (BaseItem.GetBlockUnratedValue);
            // no DTO materialisation on the hot path.
            var blocked = user.GetPreferenceValues<UnratedItem>(PreferenceKind.BlockUnratedItems);
            var blockMovies = blocked.Contains(UnratedItem.Movie);
            var blockSeries = blocked.Contains(UnratedItem.Series);

            // Tag branch of the native parental controls, compared the way core
            // compares tags (raw values, case-insensitive ordinal).
            var blockedTags = ParentalTagDecision.ToTagSet(user.GetPreference(PreferenceKind.BlockedTags));
            var allowedTags = ParentalTagDecision.ToTagSet(user.GetPreference(PreferenceKind.AllowedTags));
            if (allowedTags.Count > 0)
            {
                allowedTags = FilterAllowedTags(allowedTags);
            }

            policy = new Policy(user.MaxParentalRatingScore, user.MaxParentalRatingSubScore, blockMovies, blockSeries, blockedTags, allowedTags);
            return policy.IsRestricted;
        }

        private HashSet<string> FilterAllowedTags(HashSet<string> allowedTags)
        {
            // Cache only the parsed patterns. Each caller uses its own snapshot and tag set.
            var source = JellyfinEnhanced.Instance?.Configuration.JellyseerrAllowedTagExclusionPatterns;
            var exclusions = _tagExclusions;
            if (exclusions.Source != source)
            {
                exclusions = new SeerrAllowedTagExclusions(source);
                _tagExclusions = exclusions;
            }

            var remaining = exclusions.Filter(allowedTags, out var error);
            if (error != null)
            {
                var now = Environment.TickCount64;
                var next = Interlocked.Read(ref _nextExclusionWarning);
                if (now >= next && Interlocked.CompareExchange(ref _nextExclusionWarning, now + 60000, next) == next)
                {
                    _logger.Warning($"[SeerrParentalFilter] {error} Using all Jellyfin allowed tags for Seerr.");
                }
            }

            return remaining;
        }

        private string Region()
        {
            var code = _serverConfig.Configuration.MetadataCountryCode;
            return string.IsNullOrWhiteSpace(code) ? "US" : code.Trim().ToUpperInvariant();
        }

        // Certifications almost never change: a resolved rating is kept a day.
        private static TimeSpan CacheTtl() => TimeSpan.FromHours(24);

        // ── Public entry points ──────────────────────────────────────────────

        /// <summary>
        /// Applies the caller's parental limit to a proxied Seerr response body.
        /// </summary>
        /// <param name="json">Upstream JSON body.</param>
        /// <param name="apiPath">Seerr API path (e.g. "/api/v1/search?query=x&amp;page=1").</param>
        /// <param name="jellyfinUserId">The calling Jellyfin user.</param>
        /// <param name="requestAborted">Stops the lookups when the caller has gone away.</param>
        /// <param name="userLookup">The caller's per-request user lookup (see <see cref="TryGetRestrictedPolicy"/>); null reads from the user manager.</param>
        /// <returns>Whether the response must be refused, the (filtered) body, and whether the client should re-fetch it.</returns>
        public async Task<Result> ApplyAsync(string json, string apiPath, string? jellyfinUserId, CancellationToken requestAborted = default, Func<Guid, JUser?>? userLookup = null)
        {
            if (string.IsNullOrEmpty(json))
            {
                return new Result(false, json);
            }

            // Classify first: paths that carry no titles cost nobody a policy lookup.
            var plan = ClassifyPath(apiPath);
            if (plan.Category == Category.None || !TryGetRestrictedPolicy(jellyfinUserId, out var policy, userLookup))
            {
                return new Result(false, json);
            }

            try
            {
                switch (plan.Category)
                {
                    case Category.List:
                        // Similar / recommendations of a blocked title expose nothing of it.
                        if (plan.ParentId > 0 && plan.MediaType != null
                            && await IsTitleBlockedAsync(plan.MediaType, plan.ParentId, policy, requestAborted).ConfigureAwait(false))
                        {
                            return new Result(true, json);
                        }

                        var (filtered, retryLater) = await FilterListAsync(json, plan, policy, requestAborted).ConfigureAwait(false);
                        return new Result(false, filtered, retryLater);

                    case Category.Detail:
                        return new Result(await IsDetailBodyBlockedAsync(json, plan.MediaType!, policy, requestAborted).ConfigureAwait(false), json);

                    case Category.Person:
                        return new Result(JsonNode.Parse(json) is not JsonObject person || IsAdult(person), json);

                    case Category.SubResource:
                        return new Result(await IsTitleBlockedAsync(plan.MediaType!, plan.ParentId, policy, requestAborted).ConfigureAwait(false), json);

                    case Category.NestedDetail:
                        // e.g. /api/v1/issue/{id}: the title sits under `media`.
                        return new Result(await IsNestedMediaBlockedAsync(json, policy, requestAborted).ConfigureAwait(false), json);

                    default:
                        return new Result(false, json);
                }
            }
            catch (OperationCanceledException) when (requestAborted.IsCancellationRequested)
            {
                throw; // the browser went away; nothing to answer
            }
            catch (Exception ex)
            {
                // Never fail open on an unexpected error for a restricted user.
                _logger.Warning($"[SeerrParentalFilter] Parental filter failed for {Seerr.SeerrHttpHelper.WithoutQuery(apiPath)}: {ex.Message}");
                return new Result(true, json);
            }
        }

        // ── Decisions ────────────────────────────────────────────────────────

        private bool IsAllowed(Signature? resolved, string mediaType, Policy policy)
        {
            // Could not verify -> fail closed. Adult titles are never shown under a limit, rated or not.
            if (resolved == null || resolved.Adult == true)
            {
                return false;
            }

            var ratingAllowed = ParentalRatingDecision.IsAllowed(
                resolved.Score,
                resolved.SubScore,
                policy.BlocksUnrated(mediaType),
                policy.MaxScore,
                policy.MaxSubScore);
            if (!ratingAllowed)
            {
                return false;
            }

            if (!policy.HasTagRules)
            {
                return true;
            }

            // Tag branch. A missing tag set under active tag rules means the title
            // could not be verified -> fail closed, like the rating path.
            if (resolved.Keywords == null || resolved.Genres == null)
            {
                return false;
            }

            return ParentalTagDecision.IsAllowed(resolved.Keywords, resolved.Genres, policy.BlockedTags, policy.AllowedTags);
        }

        private async Task<bool> IsDetailBodyBlockedAsync(string json, string mediaType, Policy policy, CancellationToken requestAborted)
        {
            JsonElement detail;
            try
            {
                using var doc = JsonDocument.Parse(json);
                detail = doc.RootElement.Clone();
            }
            catch (JsonException)
            {
                return true;
            }

            if (detail.ValueKind != JsonValueKind.Object)
            {
                return true;
            }

            if (!StatesAdult(detail, mediaType))
            {
                return true;
            }

            // The detail body already carries the certification: score it directly
            // and seed the cache so list rows for this title need no fetch.
            var region = Region();
            // Seerr detail bodies carry certification AND (normally) keywords/genres;
            // without a keyword container the tags stay unknown rather than empty.
            var resolved = SignatureFromDetail(detail, mediaType, region, includeTags: SeerrTagSignatureExtractor.HasKeywordData(detail));
            if (detail.TryGetProperty("id", out var idEl) && idEl.ValueKind == JsonValueKind.Number && idEl.TryGetInt32(out var tmdbId))
            {
                var key = CacheKey(mediaType, tmdbId, region);
                resolved = StoreSignature(key, resolved, DateTime.UtcNow, CacheTtl());
                if (resolved.Adult == null && IsAllowed(resolved, mediaType, policy) && MarkIsDue(key))
                {
                    resolved = await AddAdultMarkAsync(key, tmdbId, resolved, requestAborted).ConfigureAwait(false);
                }
            }

            return !IsAllowed(resolved, mediaType, policy);
        }

        private async Task<bool> IsNestedMediaBlockedAsync(string json, Policy policy, CancellationToken requestAborted)
        {
            try
            {
                using var doc = JsonDocument.Parse(json);
                if (doc.RootElement.ValueKind != JsonValueKind.Object
                    || !doc.RootElement.TryGetProperty("media", out var media)
                    || media.ValueKind != JsonValueKind.Object)
                {
                    return false; // no title in the body -> nothing to leak
                }

                var mediaType = NormalizeMediaType(media.TryGetProperty("mediaType", out var mt) && mt.ValueKind == JsonValueKind.String ? mt.GetString() : null);
                if (mediaType == null || !media.TryGetProperty("tmdbId", out var idEl) || idEl.ValueKind != JsonValueKind.Number || !idEl.TryGetInt32(out var tmdbId))
                {
                    return true; // a title we cannot identify cannot be verified
                }

                return await IsTitleBlockedAsync(mediaType, tmdbId, policy, requestAborted).ConfigureAwait(false);
            }
            catch (JsonException)
            {
                return true;
            }
        }
    }
}
