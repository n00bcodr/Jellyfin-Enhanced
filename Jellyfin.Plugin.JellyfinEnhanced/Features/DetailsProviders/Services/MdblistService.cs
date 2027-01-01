using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediaBrowser.Common.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PublicApi;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Mdblist;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Tmdb;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services
{
    /// <summary>
    /// Looks up ratings (TMDB score, Rotten Tomatoes critic/audience, IMDb,
    /// Trakt, Metacritic, etc.) for a title by TMDB id from the MDBList API,
    /// and caches the result to disk. The admin's MDBList API key never
    /// leaves the server; clients only ever see the parsed rating entries
    /// via JeDetailsProvidersController's mdblist-ratings endpoint.
    ///
    /// Persistence mirrors WikidataAwardsService: an in-memory dictionary is
    /// the source of truth, mutations are debounced to one atomic (temp file
    /// + rename) write instead of a write per lookup, populated lazily on
    /// request rather than built up-front for the whole library.
    /// </summary>
    public class MdblistService : IDisposable
    {
        private const string ApiBase = "https://api.mdblist.com";

        private static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(15);
        // GetMediaBatchAsync's request body/response can be much larger than
        // any other call this service makes, so it gets more room than the
        // default before treating a slow response as a failure.
        private static readonly TimeSpan BatchRequestTimeout = TimeSpan.FromSeconds(90);
        private const int BatchReplyBytes = 8 * Shared.Arr.PublicServiceHttp.MaxReplyBytes;
        // A "found" title's ratings drift slowly but rarely disappear, so
        // re-check occasionally rather than freezing at first-fetch accuracy.
        private static readonly TimeSpan PositiveTtl = TimeSpan.FromDays(7);
        private static readonly TimeSpan NegativeTtl = TimeSpan.FromDays(3);
        // For a CONFIRMED "no match" answer only. An unconfirmed (failed)
        // lookup retries much sooner. See MdblistCacheEntry.Confirmed.
        private static readonly TimeSpan RetryTtl = TimeSpan.FromHours(1);
        private const int CurrentSchemaVersion = 2;
        // Titles kept in memory and in mdblist-ratings.json. Well above a library's movies and series:
        // the library-wide fetch, the ratings sync and the rating tags all read this cache.
        internal const int MaxCacheEntries = 50000;

        private readonly IHttpClientFactory _httpClientFactory;
        private readonly IApplicationPaths _applicationPaths;
        private readonly Logger _logger;

        private readonly ConcurrentDictionary<string, MdblistCacheEntry> _cache = new();
        // One gate per title with a fetch in flight. Refs counts the callers that hold or wait
        // for the gate; it leaves the map only when the last one is done (under _inFlight's lock),
        // so a waiter and a new caller always share the same gate.
        private readonly Dictionary<string, TitleGate> _inFlight = new();

        private sealed class TitleGate
        {
            public readonly SemaphoreSlim Semaphore = new(1, 1);
            public int Refs;
        }
        private readonly CappedSave _save;

        // The titles whose own lookup failed, and when. They come last in the next row, so that one MDBList fails for every time
        // does not keep the ones behind it from their turn. Not forgotten by time: the task may run once a week only.
        private readonly BoundedMap<string, long> _failedAlone = new(MaxCacheEntries);

        // Live account/quota status from MDBList's own GET /user endpoint, the
        // authoritative source for remaining requests rather than a
        // locally-tracked counter that would drift after a plugin/server
        // restart. Refreshed on AccountStatusTtl; querying /user doesn't
        // itself count against the rate limit.
        private static readonly TimeSpan AccountStatusTtl = TimeSpan.FromMinutes(3);
        // Stop making real calls once this few (or fewer) remain, regardless
        // of any caller-supplied reserve, as a hard floor against ever
        // actually hitting 0 and getting 429s.
        public const int SafetyMargin = 5;
        private readonly object _accountStatusLock = new();
        private MdblistAccountStatus? _accountStatus;
        // Requests counted locally so far, and the /user queries started and
        // last published, all under _accountStatusLock. A /user answer is
        // reconciled against the requests spent since it was started, so a
        // slow response can't hand back quota that has already been used.
        private long _quotaSpent;
        private long _accountStatusQueries;
        private long _accountStatusPublishedQuery;

        /// <summary>
        /// Lookups that spend quota one account may start per <see cref="UserLookupWindow"/> through the
        /// item-details route. Every signed-in account may use it and the administrator's MDBList quota pays,
        /// so one caller cannot use up the day's quota; answers already cached cost nothing.
        /// </summary>
        public const int UserLookupsPerWindow = 100;

        /// <inheritdoc cref="UserLookupsPerWindow"/>
        public static readonly TimeSpan UserLookupWindow = TimeSpan.FromHours(24);

        private readonly UserLookupBudget _userLookups = new(UserLookupsPerWindow, UserLookupWindow);

        public MdblistService(IHttpClientFactory httpClientFactory, IApplicationPaths applicationPaths, Logger logger)
        {
            _httpClientFactory = httpClientFactory;
            _applicationPaths = applicationPaths;
            _logger = logger;
            _save = new CappedSave(SaveToDisk);
            // What is on disk was learned with this key: one saved before the first lookup is another one, too.
            _keyInUse = JellyfinEnhanced.Instance?.Configuration?.MdblistApiKey;
            LoadFromDisk();
        }

        private string CacheFilePath =>
            Path.Combine(_applicationPaths.PluginsPath, "configurations", "Jellyfin.Plugin.JellyfinEnhanced", "mdblist-ratings.json");

        private static string CacheKey(string mediaType, string tmdbId) => $"{mediaType}-{tmdbId}";

        /// <summary>
        /// Returns the cached ratings entry for this title, fetching from
        /// MDBList on a cache miss (or an expired entry). Concurrent callers
        /// for the SAME title share one in-flight fetch instead of firing
        /// duplicate MDBList requests.
        /// </summary>
        public async Task<MdblistCacheEntry> GetRatingsAsync(string mediaType, string tmdbId, CancellationToken cancellationToken)
        {
            var key = CacheKey(mediaType, tmdbId);

            if (_cache.TryGetValue(key, out var cached) && !IsExpired(cached))
            {
                return cached;
            }

            TitleGate gate;
            lock (_inFlight)
            {
                if (!_inFlight.TryGetValue(key, out var existing))
                {
                    existing = new TitleGate();
                    _inFlight[key] = existing;
                }
                gate = existing;
                gate.Refs++;
            }
            try
            {
                await gate.Semaphore.WaitAsync(cancellationToken).ConfigureAwait(false);
                try
                {
                    if (_cache.TryGetValue(key, out cached) && !IsExpired(cached))
                    {
                        return cached;
                    }

                    var before = cached;
                    var fetched = await FetchFromMdblistAsync(mediaType, tmdbId, cancellationToken).ConfigureAwait(false);
                    // A caller that gave up must not publish anything: the cache is
                    // shared with the tag-rating warmers and every other viewer.
                    cancellationToken.ThrowIfCancellationRequested();
                    // A batch may have brought the scores meanwhile: a failure does not take them away.
                    if (!_cache.TryGetValue(key, out cached) || fetched.Confirmed || IsExpired(cached) || FailedAtUnixMs(mediaType, tmdbId) != null)
                    {
                        _cache[key] = cached = KeepLastGood(cached, fetched);
                        ProviderCache.Trim(_cache, MaxCacheEntries, IsExpired, e => (e.Found, e.Confirmed, e.FetchedAtUnixMs));
                        _save.Schedule();
                    }

                    // Posters read the server tag cache's copy of these scores: publish a change now, not at its next reconcile.
                    // Also what a batch brought meanwhile, which publishes nothing itself.
                    if (TagSourceRatings.FromMdblist(before) != TagSourceRatings.FromMdblist(cached)) MediaTagsApi.TagCache.PublishSourceRatings(tmdbId);
                    return cached;
                }
                finally
                {
                    gate.Semaphore.Release();
                }
            }
            finally
            {
                lock (_inFlight)
                {
                    if (--gate.Refs == 0)
                    {
                        _inFlight.Remove(key);
                        gate.Semaphore.Dispose();
                    }
                }
            }
        }

        private bool IsExpired(MdblistCacheEntry entry)
        {
            if (entry.RetryAfterUnixMs is { } retryAfter)
            {
                return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() >= retryAfter || FailedWithAnotherKey(retryAfter - (long)RetryTtl.TotalMilliseconds);
            }
            var age = DateTimeOffset.UtcNow - DateTimeOffset.FromUnixTimeMilliseconds(entry.FetchedAtUnixMs);
            if (entry.Found) return age > PositiveTtl;
            return entry.Confirmed ? age > NegativeTtl : age > RetryTtl || FailedWithAnotherKey(entry.FetchedAtUnixMs);
        }

        // The key in use and since when, under _accountStatusLock.
        private string? _keyInUse;
        private long _keyInUseSinceUnixMs = long.MinValue;

        /// <summary>
        /// The key in use. What was learned with the one before says nothing about it, neither its account's quota nor a
        /// pause it was told to make, and a title that failed with that one is asked for again (<see cref="IsExpired"/>).
        /// </summary>
        private string? ApiKey()
        {
            var apiKey = JellyfinEnhanced.Instance?.Configuration?.MdblistApiKey;
            lock (_accountStatusLock)
            {
                if (apiKey == _keyInUse) return apiKey;
                if (_keyInUse != null)
                {
                    _keyInUseSinceUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    _accountStatus = null;
                    _statusFedByHeadersUnixMs = _pausedUntilUnixMs = 0;
                }
                _keyInUse = apiKey;
                return apiKey;
            }
        }

        private bool FailedWithAnotherKey(long failedAtUnixMs)
        {
            _ = ApiKey();
            lock (_accountStatusLock) return failedAtUnixMs < _keyInUseSinceUnixMs;
        }

        /// <summary>
        /// The entry to store after a lookup: the fresh answer, except that a failed lookup (not a
        /// confirmed answer) for a title that has ratings keeps those ratings and their age, and
        /// only schedules the next attempt (RetryTtl), so a provider outage never erases scores.
        /// </summary>
        internal static MdblistCacheEntry KeepLastGood(MdblistCacheEntry? previous, MdblistCacheEntry fresh)
        {
            if (fresh.Confirmed || previous is not { Found: true }) return fresh;
            return new MdblistCacheEntry
            {
                Found = true,
                Confirmed = previous.Confirmed,
                Ratings = previous.Ratings,
                Ids = previous.Ids,
                FetchedAtUnixMs = previous.FetchedAtUnixMs,
                RetryAfterUnixMs = fresh.FetchedAtUnixMs + (long)RetryTtl.TotalMilliseconds,
                BatchFailed = fresh.BatchFailed,
            };
        }

        /// <summary>Cache-only read, no network call: whatever's currently on disk/in
        /// memory for this title, or null if it's never been fetched at all. Used by
        /// MdblistRatingsSyncTask, which only ever writes Jellyfin's own
        /// CommunityRating/CriticRating from whatever MdblistRatingsFetchTask has
        /// already populated; it never calls MDBList itself.</summary>
        public MdblistCacheEntry? GetCachedEntry(string mediaType, string tmdbId) =>
            _cache.TryGetValue(CacheKey(mediaType, tmdbId), out var entry) ? entry : null;

        /// <summary>
        /// When this title's cached answer stops being current (Unix ms): its retry time after a failed
        /// refresh, else its fetch time plus the found, confirmed-missing or failure lifetime, the moment
        /// <see cref="NeedsFetch"/> turns true. Null when nothing is cached for it.
        /// </summary>
        public long? RefreshAtUnixMs(string mediaType, string tmdbId)
        {
            if (!_cache.TryGetValue(CacheKey(mediaType, tmdbId), out var entry)) return null;
            if (entry.RetryAfterUnixMs is { } retryAfter) return retryAfter;
            var ttl = entry.Found ? PositiveTtl : entry.Confirmed ? NegativeTtl : RetryTtl;
            return entry.FetchedAtUnixMs + (long)ttl.TotalMilliseconds;
        }

        /// <summary>Counts one quota-spending lookup for <paramref name="user"/>; false when its share for the
        /// current <see cref="UserLookupWindow"/> is used up.</summary>
        public bool TryUseUserLookup(string user) => _userLookups.TryUse(user, ApiKey(), DateTimeOffset.UtcNow);

        /// <summary>True when this title has no cached entry yet, or its cached entry
        /// is stale enough to be worth a real MDBList lookup (see IsExpired). Used by
        /// MdblistRatingsFetchTask to build its candidate list, purely about cache
        /// freshness rather than MdblistRatingsSyncTask's Jellyfin-field
        /// candidates, so a frequent re-run mostly costs nothing once the
        /// library's cache is warm.</summary>
        public bool NeedsFetch(string mediaType, string tmdbId)
        {
            var key = CacheKey(mediaType, tmdbId);
            return !_cache.TryGetValue(key, out var entry) || IsExpired(entry);
        }

        /// <summary>When the last lookup of this title failed (Unix ms); null when it did not, or there was none.</summary>
        internal long? FailedAtUnixMs(string mediaType, string tmdbId) => GetCachedEntry(mediaType, tmdbId) switch
        {
            { RetryAfterUnixMs: { } retryAfter } => retryAfter - (long)RetryTtl.TotalMilliseconds,
            { Found: false, Confirmed: false } entry => entry.FetchedAtUnixMs,
            _ => null,
        };

        /// <summary>TMDB's score, converted to Jellyfin's native 0-10 CommunityRating
        /// range, or null if MDBList has none. MDBList's own "tmdb" source is already
        /// normalized to the same ~0-100 scale as its other sources (a real TMDB
        /// vote_average of 5.8 comes back as value/score 58), so dividing by 10
        /// converts it back to what TMDB/OMDb providers themselves write into
        /// CommunityRating.</summary>
        public static double? GetCommunityRating(MdblistCacheEntry entry, string? source = null)
        {
            var score = GetSourceScore(entry, string.IsNullOrWhiteSpace(source) ? "tmdb" : source.Trim().ToLowerInvariant());
            return score.HasValue ? score.Value / 10.0 : (double?)null;
        }

        /// <summary>Critic score (0-100) from the given source (default RT), or null.</summary>
        public static double? GetCriticRating(MdblistCacheEntry entry, string? source = null) =>
            GetSourceScore(entry, string.IsNullOrWhiteSpace(source) ? "tomatoes" : source.Trim().ToLowerInvariant());

        private static double? GetSourceScore(MdblistCacheEntry entry, string source)
        {
            if (entry?.Ratings == null) return null;
            var match = entry.Ratings.FirstOrDefault(r => r.Source == source);
            // Prefer Score (what MDBList itself displays, already scaled to
            // the source's native range) and fall back to the raw Value.
            // Value is on the source's own scale (IMDb /10), so only tmdb/tomatoes may fall back to it.
            return source is "tmdb" or "tomatoes" ? match?.Score ?? match?.Value : match?.Score;
        }

        /// <summary>Cached remaining-quota count (no network call), or null if
        /// account status has never been successfully fetched yet. Callers that
        /// need a fresh read (e.g. a task about to start iterating the library)
        /// should call GetAccountStatusAsync first so this reflects current data.</summary>
        public int? RemainingQuota()
        {
            lock (_accountStatusLock)
            {
                return _accountStatus?.RateLimitRemaining;
            }
        }

        /// <summary>
        /// Fetches (or returns the cached, still-fresh) account status from
        /// MDBList's GET /user endpoint: plan, daily limit, remaining
        /// requests, and reset time. This call itself doesn't count against
        /// the rate limit, so it's safe to refresh liberally (e.g. every time
        /// the config page is opened). Returns null if no API key is
        /// available or the request fails.
        /// </summary>
        /// <param name="apiKeyOverride">Test an arbitrary (e.g. unsaved) key
        /// instead of the saved config's; always fetched fresh and never
        /// cached/stored, so it can't pollute the real quota tracking with a
        /// key that isn't actually the one in use.</param>
        public Task<MdblistAccountStatus?> GetAccountStatusAsync(CancellationToken cancellationToken, bool forceRefresh = false, string? apiKeyOverride = null) =>
            GetAccountStatusCoreAsync(cancellationToken, forceRefresh, apiKeyOverride, quotaGateHeld: false);

        /// <summary>GetAccountStatusAsync for callers that may already hold
        /// _backgroundQuotaGate (quotaGateHeld), which the publication of a
        /// fresh status otherwise takes so it can't land between a background
        /// batch's reserve check and its decrement.</summary>
        private async Task<MdblistAccountStatus?> GetAccountStatusCoreAsync(CancellationToken cancellationToken, bool forceRefresh, string? apiKeyOverride, bool quotaGateHeld)
        {
            var testingOverride = !string.IsNullOrWhiteSpace(apiKeyOverride);
            var apiKey = testingOverride ? apiKeyOverride : ApiKey();

            if (!forceRefresh && !testingOverride)
            {
                lock (_accountStatusLock)
                {
                    var nowUtc = DateTimeOffset.UtcNow;
                    if (_accountStatus != null &&
                        (nowUtc - DateTimeOffset.FromUnixTimeMilliseconds(_accountStatus.FetchedAtUnixMs) < AccountStatusTtl
                            // Kept current by response headers, until the daily reset passes.
                            || (nowUtc - DateTimeOffset.FromUnixTimeMilliseconds(_statusFedByHeadersUnixMs) < HeaderStatusTtl
                                && nowUtc.ToUnixTimeSeconds() < _accountStatus.RateLimitResetUnixSeconds)))
                    {
                        return _accountStatus;
                    }
                }
            }

            if (string.IsNullOrWhiteSpace(apiKey)) return null;

            long query, spentAtStart;
            lock (_accountStatusLock)
            {
                query = ++_accountStatusQueries;
                spentAtStart = _quotaSpent;
            }

            try
            {
                using var client = Shared.Arr.PublicServiceHttp.CreateClient(_httpClientFactory, RequestTimeout);

                var url = $"{ApiBase}/user?apikey={Uri.EscapeDataString(apiKey)}";
                using var response = await client.GetAsync(url, cancellationToken).ConfigureAwait(false);
                if (!response.IsSuccessStatusCode)
                {
                    _logger.Warning($"[MDBList] Account status query failed ({(int)response.StatusCode})");
                    return null;
                }

                await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);
                using var doc = await JsonDocument.ParseAsync(stream, cancellationToken: cancellationToken).ConfigureAwait(false);
                var root = doc.RootElement;

                // Taken as 0, a missing number would stop every lookup until the next status.
                if (GetNullableInt(root, "rate_limit_remaining") is not { } remaining)
                {
                    _logger.Warning("[MDBList] The account status does not say how many requests are left");
                    return null;
                }

                var status = new MdblistAccountStatus
                {
                    Plan = root.TryGetProperty("plan", out var planEl) && planEl.ValueKind == JsonValueKind.String ? (planEl.GetString() ?? string.Empty) : string.Empty,
                    IsSupporter = root.TryGetProperty("is_supporter", out var supEl) && supEl.ValueKind == JsonValueKind.True,
                    RateLimit = GetNullableInt(root, "rate_limit") ?? 0,
                    RateLimitRemaining = remaining,
                    RateLimitResetUnixSeconds = GetNullableLong(root, "rate_limit_reset") ?? 0,
                    FetchedAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                };

                if (testingOverride) return status;

                if (!quotaGateHeld) await _backgroundQuotaGate.WaitAsync(cancellationToken).ConfigureAwait(false);
                try
                {
                    lock (_accountStatusLock)
                    {
                        // Another key was saved meanwhile: this is not its account.
                        if (apiKey != _keyInUse) return status;
                        // A query older than the one already published is
                        // superseded; otherwise take off whatever was spent
                        // locally after it was sent, which its answer may not
                        // include yet.
                        if (query < _accountStatusPublishedQuery && _accountStatus != null) return _accountStatus;
                        status.RateLimitRemaining = (int)Math.Max(0, status.RateLimitRemaining - (_quotaSpent - spentAtStart));
                        _accountStatus = status;
                        _accountStatusPublishedQuery = query;
                        return status;
                    }
                }
                finally
                {
                    if (!quotaGateHeld) _backgroundQuotaGate.Release();
                }
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                _logger.Warning($"[MDBList] Failed to fetch account status: {ex.GetType().Name}");
                return null;
            }
        }

        private void RecordQuotaSpent(string apiKey)
        {
            lock (_accountStatusLock)
            {
                // Another key was saved meanwhile: its account has not paid for this.
                if (apiKey != _keyInUse) return;
                _quotaSpent++;
                if (_accountStatus != null)
                {
                    _accountStatus.RateLimitRemaining = Math.Max(0, _accountStatus.RateLimitRemaining - 1);
                }
            }
        }

        // Set after a 429: no request is sent before this instant (Retry-After).
        private long _pausedUntilUnixMs;
        // When the cached status was last refreshed from response headers.
        private long _statusFedByHeadersUnixMs;
        private static readonly TimeSpan HeaderStatusTtl = TimeSpan.FromMinutes(15);
        private static readonly TimeSpan DefaultRetryAfter = TimeSpan.FromSeconds(60);
        private static readonly TimeSpan MaxRetryAfter = TimeSpan.FromHours(6);

        /// <summary>Reads MDBList's own rate-limit answer off a response: the
        /// X-RateLimit-* headers replace the locally counted quota (so /user is
        /// polled far less), and a 429 pauses every call for Retry-After. Not when another
        /// key was saved since the request was sent.</summary>
        private void ObserveRateLimit(HttpResponseMessage response, string apiKey)
        {
            var headers = response.Headers;
            lock (_accountStatusLock)
            {
                if (apiKey != _keyInUse) return;
                if (_accountStatus != null)
                {
                    if (headers.TryGetValues("X-RateLimit-Remaining", out var rem) && int.TryParse(rem.FirstOrDefault(), out var remaining))
                    {
                        _accountStatus.RateLimitRemaining = Math.Max(0, remaining);
                        _statusFedByHeadersUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    }
                    if (headers.TryGetValues("X-RateLimit-Limit", out var lim) && int.TryParse(lim.FirstOrDefault(), out var limit)) _accountStatus.RateLimit = limit;
                    if (headers.TryGetValues("X-RateLimit-Reset", out var rst) && long.TryParse(rst.FirstOrDefault(), out var reset)) _accountStatus.RateLimitResetUnixSeconds = reset;
                }

                if (response.StatusCode == System.Net.HttpStatusCode.TooManyRequests)
                {
                    var wait = response.Headers.RetryAfter?.Delta
                        ?? (response.Headers.RetryAfter?.Date is { } at ? at - DateTimeOffset.UtcNow : DefaultRetryAfter);
                    if (wait < TimeSpan.FromSeconds(1)) wait = DefaultRetryAfter;
                    if (wait > MaxRetryAfter) wait = MaxRetryAfter;
                    _pausedUntilUnixMs = DateTimeOffset.UtcNow.Add(wait).ToUnixTimeMilliseconds();
                    _logger.Warning($"[MDBList] Rate limited (429), pausing requests for {(int)wait.TotalSeconds}s");
                }
            }
        }

        /// <summary>True while a 429's Retry-After has not elapsed yet.</summary>
        private bool IsPaused()
        {
            lock (_accountStatusLock) return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() < _pausedUntilUnixMs;
        }

        private async Task<MdblistCacheEntry> FetchFromMdblistAsync(string mediaType, string tmdbId, CancellationToken cancellationToken, bool quotaGateHeld = false)
        {
            var apiKey = ApiKey();
            var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            if (string.IsNullOrWhiteSpace(apiKey))
            {
                return new MdblistCacheEntry { Found = false, Confirmed = false, FetchedAtUnixMs = now };
            }

            // Fail OPEN if account status is unknown (e.g. the one /user probe
            // itself failed); a defensive check layered on top of the real
            // request, not a hard requirement to proceed.
            if (IsPaused())
            {
                return new MdblistCacheEntry { Found = false, Confirmed = false, FetchedAtUnixMs = now };
            }

            var status = await GetAccountStatusCoreAsync(cancellationToken, false, null, quotaGateHeld).ConfigureAwait(false);
            if (status != null && status.RateLimitRemaining <= SafetyMargin)
            {
                // Not a real "MDBList has no data" answer, so Confirmed=false
                // retries on the short RetryTtl instead of being trusted as a
                // negative result for NegativeTtl's much longer window.
                _logger.Warning($"[MDBList] Only {status.RateLimitRemaining} requests remaining today, skipping lookup for {mediaType}:{tmdbId}");
                return new MdblistCacheEntry { Found = false, Confirmed = false, FetchedAtUnixMs = now };
            }

            try
            {
                var mdblistType = mediaType == "tv" ? "show" : "movie";
                using var client = Shared.Arr.PublicServiceHttp.CreateClient(_httpClientFactory, RequestTimeout);

                var url = $"{ApiBase}/tmdb/{mdblistType}/{tmdbId}?apikey={Uri.EscapeDataString(apiKey)}";
                using var response = await client.GetAsync(url, cancellationToken).ConfigureAwait(false);

                // The request was made either way, so reflect that in the cached
                // status immediately: a burst of back-to-back calls within the
                // same AccountStatusTtl window should still throttle correctly
                // rather than all reading the same stale "remaining" value.
                RecordQuotaSpent(apiKey);
                ObserveRateLimit(response, apiKey);

                if (!response.IsSuccessStatusCode)
                {
                    if (response.StatusCode == System.Net.HttpStatusCode.NotFound
                        && IsErrorAnswer(await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false)))
                    {
                        return new MdblistCacheEntry { Found = false, Confirmed = true, FetchedAtUnixMs = now };
                    }

                    _logger.Warning($"[MDBList] Query failed ({(int)response.StatusCode}) for {mediaType}:{tmdbId}");
                    return new MdblistCacheEntry { Found = false, Confirmed = false, FetchedAtUnixMs = now };
                }

                await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);
                using var doc = await JsonDocument.ParseAsync(stream, cancellationToken: cancellationToken).ConfigureAwait(false);

                return ParseResponse(doc, now);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                // Network hiccup, timeout, malformed response: never let a
                // ratings lookup fail the item-details page. Cache as a
                // short-lived miss (RetryTtl, not NegativeTtl) so the same
                // title isn't retried on every view but isn't trusted as a
                // confirmed "no data" either.
                _logger.Warning($"[MDBList] Failed to fetch ratings for {mediaType}:{tmdbId}: {ex.GetType().Name}");
                return new MdblistCacheEntry { Found = false, Confirmed = false, FetchedAtUnixMs = now };
            }
        }

        /// <summary>
        /// Batch media lookup: one MDBList request resolves however many ids
        /// are passed in, by TMDB id, in the same shape ParseResponse parses
        /// for the single-item endpoint (every rating source, votes,
        /// per-source urls, and cross-provider ids). Reached only through
        /// GetMediaBatchWithinReserveAsync, which MdblistRatingsFetchRunner and
        /// the tag-rating warmers use to warm mdblist-ratings.json for both the
        /// item-details display and MdblistRatingsSyncTask's Jellyfin-field
        /// sync to read from.
        ///
        /// Returns a tmdbId to parsed entry map for whichever requested ids
        /// MDBList answered with scores (an absent id is not a "no match":
        /// LookUpWithinReserveAsync asks for it by itself). Returns null
        /// on failure (bad key, network error, quota exhausted, not a list).
        /// </summary>
        private async Task<Dictionary<string, MdblistCacheEntry>?> GetMediaBatchAsync(string mediaType, IReadOnlyList<string> tmdbIds, CancellationToken cancellationToken)
        {
            if (tmdbIds == null || tmdbIds.Count == 0) return new Dictionary<string, MdblistCacheEntry>();

            var apiKey = ApiKey();
            if (string.IsNullOrWhiteSpace(apiKey)) return null;

            if (IsPaused()) return null;

            var status = await GetAccountStatusCoreAsync(cancellationToken, false, null, quotaGateHeld: true).ConfigureAwait(false);
            if (status != null && status.RateLimitRemaining <= SafetyMargin)
            {
                _logger.Warning($"[MDBList] Only {status.RateLimitRemaining} requests remaining today, skipping media batch lookup for {mediaType} ({tmdbIds.Count} ids)");
                return null;
            }

            var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

            try
            {
                var mdblistType = mediaType == "tv" ? "show" : "movie";
                // A whole-library call can carry a large request body and take
                // longer for MDBList to resolve than a small chunk would, so
                // it gets more time than the 15s default used elsewhere, and its
                // answer more room.
                using var client = Shared.Arr.PublicServiceHttp.CreateClient(_httpClientFactory, BatchRequestTimeout, BatchReplyBytes);

                var url = $"{ApiBase}/tmdb/{mdblistType}/?apikey={Uri.EscapeDataString(apiKey)}";
                var payloadJson = JsonSerializer.Serialize(new { ids = tmdbIds.Select(id => int.Parse(id, NumberStyles.None, CultureInfo.InvariantCulture)) });
                using var payload = new StringContent(payloadJson, Encoding.UTF8, "application/json");
                using var response = await client.PostAsync(url, payload, cancellationToken).ConfigureAwait(false);

                // The request was made either way; see the matching comment in
                // FetchFromMdblistAsync for why this decrements immediately.
                RecordQuotaSpent(apiKey);
                ObserveRateLimit(response, apiKey);

                var responseBody = await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);

                if (!response.IsSuccessStatusCode)
                {
                    _logger.Warning($"[MDBList] Media batch query failed ({(int)response.StatusCode}) for {mediaType} ({tmdbIds.Count} ids).");
                    return null;
                }

                using var doc = JsonDocument.Parse(responseBody);
                var root = doc.RootElement;

                var result = new Dictionary<string, MdblistCacheEntry>();
                if (root.ValueKind == JsonValueKind.Array)
                {
                    foreach (var itemEl in root.EnumerateArray())
                    {
                        var entry = ParseMediaItem(itemEl, now);
                        // The array item's own top-level "id" is an internal
                        // MDBList id, not the tmdb id we requested by. Match
                        // results back to our request via Ids["tmdb"] instead.
                        // An item with no score (MDBList's batch can return
                        // "ratings": []) is left for the title's own lookup.
                        if (entry.Ids.TryGetValue("tmdb", out var tmdbIdStr) && !string.IsNullOrEmpty(tmdbIdStr)
                            && entry.Ratings.Any(r => r.Source != "master" && (r.Score ?? r.Value) != null))
                        {
                            result[tmdbIdStr] = entry;
                        }
                    }
                }
                else
                {
                    // An error body ({"error": ...}) answers for no title.
                    _logger.Warning($"[MDBList] Media batch response for {mediaType} wasn't a JSON array as expected.");
                    return null;
                }

                return result;
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                _logger.Warning($"[MDBList] Failed to fetch media batch for {mediaType} ({tmdbIds.Count} ids): {ex.GetType().Name}");
                return null;
            }
        }

        private readonly SemaphoreSlim _tagRatingsGate = new(1, 1);

        // One background batch at a time across the bulk runner and the
        // incremental warmers, held from the reserve check through the request
        // and its local quota decrement, so two callers can never both pass
        // the same "remaining > reserve" check. Every fresh /user status is
        // published under it too (GetAccountStatusCoreAsync).
        private readonly SemaphoreSlim _backgroundQuotaGate = new(1, 1);

        /// <summary>
        /// One batch of the bulk runner or a tag-rating warmer: checks the remaining quota against the caller's reserve
        /// (never below SafetyMargin) and sends under one shared gate. Unknown account status sends nothing. An id that
        /// is no TMDB id is left out, so it can't take the other titles of its batch along. The titles MDBList answered
        /// are in the cache at once; Results has no entry for the others, which <see cref="LookUpWithinReserveAsync"/> asks for.
        /// </summary>
        public async Task<MdblistReservedBatch> GetMediaBatchWithinReserveAsync(string mediaType, IReadOnlyList<string> tmdbIds, int reserve, CancellationToken cancellationToken)
        {
            tmdbIds = tmdbIds.Where(TmdbId.IsUsable).Distinct().ToList();
            if (tmdbIds.Count == 0) return new MdblistReservedBatch(MdblistReservedBatchStatus.Sent, RemainingQuota(), new Dictionary<string, MdblistCacheEntry>());
            await _backgroundQuotaGate.WaitAsync(cancellationToken).ConfigureAwait(false);
            try
            {
                if (await GetAccountStatusCoreAsync(cancellationToken, false, null, quotaGateHeld: true).ConfigureAwait(false) == null)
                {
                    return new MdblistReservedBatch(MdblistReservedBatchStatus.QuotaUnknown, null, null);
                }

                // Read under the status lock: the cached status is decremented in place after each request.
                var remaining = RemainingQuota();
                if (remaining == null) return new MdblistReservedBatch(MdblistReservedBatchStatus.QuotaUnknown, null, null);
                if (remaining.Value <= Math.Max(SafetyMargin, reserve))
                {
                    return new MdblistReservedBatch(MdblistReservedBatchStatus.ReserveReached, remaining, null);
                }

                var results = await GetMediaBatchAsync(mediaType, tmdbIds, cancellationToken).ConfigureAwait(false);
                if (results == null) return new MdblistReservedBatch(MdblistReservedBatchStatus.Failed, RemainingQuota(), null);
                MergeMediaBatchIntoCache(mediaType, tmdbIds.Where(results.ContainsKey).ToList(), results);
                return new MdblistReservedBatch(MdblistReservedBatchStatus.Sent, RemainingQuota(), results);
            }
            finally { _backgroundQuotaGate.Release(); }
        }

        /// <summary>
        /// A title the batch answer leaves out or returns without scores is not a "no match": each is asked for by itself
        /// (keyed by the request) within the same reserve, and its answer is in the cache at once. Past the reserve or
        /// after a failed lookup the rest are retried soon, keeping any last good scores. Each takes its own turn at the
        /// gate: a details page that wants to know how many requests are left is let in between two of them,
        /// after one lookup of each page that is at its own.
        /// </summary>
        /// <param name="titles">The titles one batch left out.</param>
        /// <param name="due">Whether a title still needs an answer; somebody else may have looked it up meanwhile.</param>
        /// <param name="reserve">The caller's reserve.</param>
        /// <param name="asked">When the batch was sent. A title that is not asked for counts from then: a key saved since asks for it anew.</param>
        /// <param name="cancellationToken">Ends the row.</param>
        /// <returns>How many got no answer, whether that was a failure and not the reserve, and whether MDBList did not say how many requests the key has left.</returns>
        internal async Task<(int Unanswered, bool Failed, bool QuotaUnknown)> LookUpWithinReserveAsync(IEnumerable<(string MediaType, string Id)> titles, Func<(string MediaType, string Id), bool> due, int reserve, long asked, CancellationToken cancellationToken)
        {
            var (unanswered, failed, failedElsewhere, quotaUnknown) = (0, false, false, false);
            foreach (var title in titles.OrderBy(title => _failedAlone.TryGetValue(CacheKey(title.MediaType, title.Id), out var at) ? at : 0))
            {
                await _backgroundQuotaGate.WaitAsync(cancellationToken).ConfigureAwait(false);
                try
                {
                    // Another key was saved a moment ago: how many requests that one has left is asked first.
                    if (!failed && RemainingQuota() == null) failed = quotaUnknown = await GetAccountStatusCoreAsync(cancellationToken, false, null, quotaGateHeld: true).ConfigureAwait(false) == null;
                    var quotaLeft = RemainingQuota() > Math.Max(SafetyMargin, reserve);
                    if (!due(title))
                    {
                        // Somebody else's lookup got no answer either: it is not due again for an hour.
                        if (FailedAtUnixMs(title.MediaType, title.Id) == null) continue;
                        unanswered++;
                        failedElsewhere |= quotaLeft;
                        continue;
                    }

                    var single = !failed && quotaLeft
                        ? await FetchFromMdblistAsync(title.MediaType, title.Id, cancellationToken, quotaGateHeld: true).ConfigureAwait(false)
                        : null;
                    if (single is { Confirmed: false })
                    {
                        failed = true;
                        _failedAlone[CacheKey(title.MediaType, title.Id)] = single.FetchedAtUnixMs;
                    }

                    single ??= new MdblistCacheEntry { Found = false, Confirmed = false, FetchedAtUnixMs = asked };
                    if (!single.Confirmed) unanswered++;
                    _cache[CacheKey(title.MediaType, title.Id)] = KeepLastGood(GetCachedEntry(title.MediaType, title.Id), single);
                    _save.Schedule();
                }
                finally { _backgroundQuotaGate.Release(); }
            }

            return (unanswered, failed || failedElsewhere, quotaUnknown);
        }

        /// <summary>
        /// Fetch a bounded Awards chart under the same reserve/status/spend gate as
        /// background rating batches. Null without a key and at the reserve; everything
        /// else that gives no chart throws, also an unknown quota, which sends nothing.
        /// Callers retain their last good snapshot and retry rather than confirming a
        /// missing chart.
        /// </summary>
        internal async Task<Dictionary<string, int>?> GetAwardListWithinReserveAsync(string id, int reserve, CancellationToken cancellationToken)
        {
            var apiKey = ApiKey();
            if (string.IsNullOrWhiteSpace(apiKey) || !AwardLists.IsListId(id)) return null;
            await _backgroundQuotaGate.WaitAsync(cancellationToken).ConfigureAwait(false);
            try
            {
                if (IsPaused()) throw new HttpRequestException("MDBList asked to wait");
                if (await GetAccountStatusCoreAsync(cancellationToken, false, null, quotaGateHeld: true).ConfigureAwait(false) == null
                    || RemainingQuota() is not { } remaining)
                    throw new HttpRequestException("MDBList's account status is unavailable");
                if (remaining <= Math.Max(SafetyMargin, reserve)) return null;

                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                timeout.CancelAfter(TimeSpan.FromSeconds(20));
                var uri = $"{ApiBase}/lists/{id}/items?apikey={Uri.EscapeDataString(apiKey)}&limit=250&sort=rank&order=asc";
                using var request = new HttpRequestMessage(HttpMethod.Get, uri);
                using var response = await Shared.Arr.PublicServiceHttp.CreateClient(_httpClientFactory, BatchRequestTimeout).SendAsync(request, timeout.Token).ConfigureAwait(false);
                RecordQuotaSpent(apiKey);
                ObserveRateLimit(response, apiKey);
                response.EnsureSuccessStatusCode();
                await using var stream = await response.Content.ReadAsStreamAsync(timeout.Token).ConfigureAwait(false);
                using var json = await JsonDocument.ParseAsync(stream, cancellationToken: timeout.Token).ConfigureAwait(false);
                return AwardLists.ParseList(json.RootElement);
            }
            finally { _backgroundQuotaGate.Release(); }
        }

        /// <summary>Bounded, serialized request-time enrichment, sharing the existing seven-day cache and the background quota reserve.</summary>
        /// <param name="titles">The titles.</param>
        /// <param name="cancellationToken">Ends the work.</param>
        /// <param name="reserve">How many requests to leave.</param>
        /// <param name="maxAge">From which age on scores that still count as current are asked for again.</param>
        /// <param name="batchesStored">Called when all batches are in the cache and single lookups still follow.</param>
        /// <returns>False when MDBList did not answer, now or for a batch of these titles that is not asked for again yet; true
        /// when it did, or was not to be asked. A single title that did not come in is no outage.</returns>
        public async Task<bool> WarmTagRatingsAsync(IEnumerable<(string MediaType, string Id)> titles, CancellationToken cancellationToken, int reserve = SafetyMargin, TimeSpan? maxAge = null, Action? batchesStored = null)
        {
            if (string.IsNullOrWhiteSpace(JellyfinEnhanced.Instance?.Configuration.MdblistApiKey)) return true;
            bool Due((string MediaType, string Id) t) => NeedsFetch(t.MediaType, t.Id)
                || (maxAge != null && GetCachedEntry(t.MediaType, t.Id) is { Found: true } entry
                    && DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - entry.FetchedAtUnixMs >= maxAge.Value.TotalMilliseconds
                    // Kept ratings after a failed refresh wait for their retry time.
                    && (entry.RetryAfterUnixMs is not { } retryAfter || DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() >= retryAfter));
            var usable = titles.Distinct().Where(t => TmdbId.IsUsable(t.Id)).ToArray();
            bool Answered() => !usable.Any(t => GetCachedEntry(t.MediaType, t.Id)?.BatchFailed == true && !Due(t));
            // Titles already fresh never queue behind another caller's fetch.
            var due = usable.Where(Due).ToArray();
            if (due.Length == 0) return Answered();
            // One entry for each batch: a lookup that fails ends those of its own batch only.
            var leftOut = new List<(string MediaType, string Id)[]>();
            // The titles another caller looks up one by one right now, and the end of its lookups.
            (string MediaType, string Id)[] underWay;
            Task[] others;
            var done = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            long asked;
            bool answered;
            await _tagRatingsGate.WaitAsync(cancellationToken).ConfigureAwait(false);
            try
            {
                // Not when a failure comes in: with a key saved in between it was the former one's.
                asked = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                // Checked again inside the gate: the caller ahead may have fetched them, or be at the lookups of some.
                var still = due.Where(Due).ToArray();
                underWay = still.Where(_lookedUpAlone.ContainsKey).ToArray();
                others = underWay.Select(title => _lookedUpAlone.GetValueOrDefault(title)).OfType<Task>().Distinct().ToArray();
                answered = await SendTagBatchesAsync(still.Except(underWay).ToArray(), leftOut, reserve, cancellationToken).ConfigureAwait(false);
                foreach (var title in leftOut.SelectMany(batch => batch)) _lookedUpAlone[title] = done.Task;
            }
            finally { _tagRatingsGate.Release(); }

            // Films and series have their batch before the first of these, and so has the next page of posters.
            try
            {
                if (underWay.Length > 0 || leftOut.Any(batch => batch.Length > 0)) batchesStored?.Invoke();
                foreach (var batch in leftOut)
                {
                    await LookUpWithinReserveAsync(batch, Due, reserve, asked, cancellationToken).ConfigureAwait(false);
                }
            }
            finally
            {
                foreach (var title in leftOut.SelectMany(batch => batch)) _lookedUpAlone.TryRemove(title, out _);
                done.SetResult();
            }

            // Each title is looked up by one caller, so that a failure ends no other's lookups. Only what that one did not get to,
            // because it was cancelled, is asked for here.
            await Task.WhenAll(others).WaitAsync(cancellationToken).ConfigureAwait(false);
            foreach (var type in underWay.GroupBy(title => title.MediaType))
            {
                await LookUpWithinReserveAsync(type, Due, reserve, asked, cancellationToken).ConfigureAwait(false);
            }

            return answered && Answered();
        }

        // The titles a batch left out, while WarmTagRatingsAsync looks them up one by one: they need no batch again. With the end
        // of the lookups of that call.
        private readonly ConcurrentDictionary<(string MediaType, string Id), Task> _lookedUpAlone = new();

        /// <summary>The batches of <see cref="WarmTagRatingsAsync"/>, one after the other.</summary>
        /// <param name="titles">The titles to ask for.</param>
        /// <param name="leftOut">Gets the titles each answer left out.</param>
        /// <param name="reserve">The caller's reserve.</param>
        /// <param name="cancellationToken">Ends the row.</param>
        /// <returns>False when MDBList did not answer; stopping at the reserve is no failure.</returns>
        private async Task<bool> SendTagBatchesAsync((string MediaType, string Id)[] titles, List<(string MediaType, string Id)[]> leftOut, int reserve, CancellationToken cancellationToken)
        {
            foreach (var group in titles.GroupBy(t => t.MediaType))
            {
                foreach (var chunk in group.Chunk(150))
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    var ids = chunk.Select(t => t.Id).ToArray();
                    // When it was asked, not when the failure came in: with a key saved in between it was the former one's.
                    var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    var batch = await GetMediaBatchWithinReserveAsync(group.Key, ids, reserve, cancellationToken).ConfigureAwait(false);
                    cancellationToken.ThrowIfCancellationRequested();
                    // Unknown quota stops background work, as the bulk runner does; titles stay NeedsFetch.
                    if (batch.Status is MdblistReservedBatchStatus.ReserveReached or MdblistReservedBatchStatus.QuotaUnknown)
                        return batch.Status == MdblistReservedBatchStatus.ReserveReached;
                    if (batch.Status == MdblistReservedBatchStatus.Failed)
                    {
                        // Match single-title failures: short retry TTL, never a confirmed negative.
                        // A title with good ratings keeps them until a refresh succeeds.
                        foreach (var id in ids)
                        {
                            var key = CacheKey(group.Key, id);
                            _cache[key] = KeepLastGood(GetCachedEntry(group.Key, id), new MdblistCacheEntry { Found = false, Confirmed = false, FetchedAtUnixMs = now, BatchFailed = true });
                        }
                        _save.Schedule();
                        return false;
                    }
                    leftOut.Add(chunk.Where(t => !batch.Results!.ContainsKey(t.Id)).ToArray());
                    await Task.Delay(TimeSpan.FromMilliseconds(250), cancellationToken).ConfigureAwait(false);
                }
            }

            return true;
        }

        /// <summary>
        /// Writes a round of GetMediaBatchAsync results into the same cache the
        /// item-details display proxy and Jellyfin-field sync both read from.
        /// This is a full overwrite, not a partial merge: every source/vote/url/
        /// id this endpoint provides for a title comes back in the one call, so
        /// there's nothing to preserve from a prior fetch. Ids this batch
        /// attempted but MDBList didn't match are written as a confirmed
        /// "not found" placeholder so they aren't immediately retried next run
        /// (same role NegativeTtl plays for the single-item path).
        /// </summary>
        public void MergeMediaBatchIntoCache(string mediaType, IReadOnlyList<string> attemptedTmdbIds, IReadOnlyDictionary<string, MdblistCacheEntry> results)
        {
            if (attemptedTmdbIds == null || attemptedTmdbIds.Count == 0) return;

            var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            foreach (var tmdbId in attemptedTmdbIds)
            {
                var key = CacheKey(mediaType, tmdbId);
                _cache[key] = results != null && results.TryGetValue(tmdbId, out var entry)
                    ? entry
                    : new MdblistCacheEntry { Found = false, Confirmed = true, FetchedAtUnixMs = now };
            }

            ProviderCache.Trim(_cache, MaxCacheEntries, IsExpired, e => (e.Found, e.Confirmed, e.FetchedAtUnixMs));
            _save.Schedule();
        }

        // Whether a 404 is MDBList's own word that it does not know the title, and no page of something in between.
        private static bool IsErrorAnswer(string body)
        {
            try
            {
                using var doc = JsonDocument.Parse(body);
                return doc.RootElement.ValueKind == JsonValueKind.Object
                    && (doc.RootElement.TryGetProperty("error", out _) || doc.RootElement.TryGetProperty("detail", out _));
            }
            catch (JsonException)
            {
                return false;
            }
        }

        private static MdblistCacheEntry ParseResponse(JsonDocument doc, long fetchedAtUnixMs)
        {
            var root = doc.RootElement;

            // MDBList returns {"response": false, "error": "..."} when there's no match for this id.
            if (root.TryGetProperty("response", out var respEl) && respEl.ValueKind == JsonValueKind.False)
            {
                return new MdblistCacheEntry { Found = false, Confirmed = true, FetchedAtUnixMs = fetchedAtUnixMs };
            }

            // An error body, or somebody else's JSON, says nothing about the title: ask again soon.
            if (!root.TryGetProperty("ratings", out var ratings) || ratings.ValueKind != JsonValueKind.Array)
            {
                return new MdblistCacheEntry { Found = false, Confirmed = false, FetchedAtUnixMs = fetchedAtUnixMs };
            }

            return ParseMediaItem(root, fetchedAtUnixMs);
        }

        /// <summary>
        /// Parses one media item object, the shape shared between the
        /// single-item endpoint's root response and each element of
        /// GetMediaBatchAsync's result array: ratings[] (value/score/votes/url
        /// per source), the top-level "score" (MDBList's own aggregate,
        /// synthesized as our "master" source since it's not itself a
        /// ratings[] entry), and the cross-provider ids object.
        /// </summary>
        private static MdblistCacheEntry ParseMediaItem(JsonElement item, long fetchedAtUnixMs)
        {
            var ratings = new List<MdblistRatingSource>();
            if (item.TryGetProperty("ratings", out var ratingsEl) && ratingsEl.ValueKind == JsonValueKind.Array)
            {
                foreach (var r in ratingsEl.EnumerateArray())
                {
                    if (!r.TryGetProperty("source", out var sourceEl) || sourceEl.ValueKind != JsonValueKind.String)
                    {
                        continue;
                    }
                    var source = sourceEl.GetString();
                    if (string.IsNullOrEmpty(source)) continue;

                    ratings.Add(new MdblistRatingSource
                    {
                        Source = source,
                        Value = GetNullableDouble(r, "value"),
                        Score = GetNullableDouble(r, "score"),
                        Votes = GetNullableInt(r, "votes"),
                        // "url" is a source-specific slug/path for most sources,
                        // but a bare integer for imdb, which isn't a usable link
                        // either way. imdb's own link is built from Ids["imdb"]
                        // instead (see mdblist-ratings.js's generateLink), so a
                        // non-string value here is simply skipped.
                        Url = r.TryGetProperty("url", out var urlEl) && urlEl.ValueKind == JsonValueKind.String ? urlEl.GetString() : null,
                        Fresh = GetNullableInt(r, "fresh"),
                        Certified = r.TryGetProperty("certified", out var certified)
                            ? certified.ValueKind == JsonValueKind.True || (certified.ValueKind == JsonValueKind.Number && certified.TryGetInt32(out var flag) && flag == 1)
                            : null,
                    });
                }
            }

            // MDBList's own aggregate ("master") score is not a member of the
            // ratings[] array; it's a top-level field on the response.
            // Synthesized here as a regular source entry so the rest of the
            // pipeline (display badges, MdblistRatingsSources filtering/
            // ordering) treats it identically to every other source.
            var masterScore = GetNullableDouble(item, "score");
            if (masterScore.HasValue)
            {
                ratings.Add(new MdblistRatingSource { Source = "master", Value = masterScore, Score = masterScore });
            }

            // Cross-provider IDs (imdb/tmdb/trakt/mal/...) so the display
            // module can link each badge to its own site (see MdblistCacheEntry.Ids).
            // Values can be a string (imdb's "tt1234567") or a number (tmdb/trakt/
            // mal) in MDBList's JSON; normalized to string either way.
            var ids = new Dictionary<string, string>();
            if (item.TryGetProperty("ids", out var idsEl) && idsEl.ValueKind == JsonValueKind.Object)
            {
                foreach (var prop in idsEl.EnumerateObject())
                {
                    if (prop.Value.ValueKind == JsonValueKind.String)
                    {
                        var s = prop.Value.GetString();
                        if (!string.IsNullOrEmpty(s)) ids[prop.Name] = s;
                    }
                    else if (prop.Value.ValueKind == JsonValueKind.Number)
                    {
                        ids[prop.Name] = prop.Value.GetRawText();
                    }
                }
            }

            return new MdblistCacheEntry
            {
                Found = true,
                Confirmed = true,
                Ratings = ratings,
                Ids = ids,
                FetchedAtUnixMs = fetchedAtUnixMs,
            };
        }

        private static double? GetNullableDouble(JsonElement el, string property)
        {
            if (!el.TryGetProperty(property, out var v) || v.ValueKind != JsonValueKind.Number) return null;
            return v.TryGetDouble(out var d) ? d : null;
        }

        private static int? GetNullableInt(JsonElement el, string property)
        {
            if (!el.TryGetProperty(property, out var v) || v.ValueKind != JsonValueKind.Number) return null;
            return v.TryGetInt32(out var i) ? i : null;
        }

        private static long? GetNullableLong(JsonElement el, string property)
        {
            if (!el.TryGetProperty(property, out var v) || v.ValueKind != JsonValueKind.Number) return null;
            return v.TryGetInt64(out var l) ? l : null;
        }

        private void LoadFromDisk()
        {
            var path = CacheFilePath;
            if (!File.Exists(path))
            {
                _logger.Info("[MDBList] No cache file found, starting empty");
                return;
            }

            try
            {
                using var stream = File.OpenRead(path);
                var data = JsonSerializer.Deserialize<MdblistCacheDiskFormat>(stream);
                if (data?.Items == null) return;

                if (data.SchemaVersion != CurrentSchemaVersion)
                {
                    _logger.Info($"[MDBList] On-disk cache schema v{data.SchemaVersion} != current v{CurrentSchemaVersion}; discarding {data.Items.Count} entries.");
                    return;
                }

                foreach (var kvp in data.Items)
                {
                    if (ProviderCache.IsUsable(kvp.Value?.FetchedAtUnixMs)) _cache[kvp.Key] = kvp.Value!;
                }
                _logger.Debug($"[MDBList] Loaded {_cache.Count} entries from disk");
            }
            catch (Exception ex)
            {
                _logger.Warning($"[MDBList] Failed to load cache from disk: {ex.GetType().Name}");
            }
        }

        private bool SaveToDisk()
        {
            try
            {
                var dir = Path.GetDirectoryName(CacheFilePath);
                if (dir != null) Directory.CreateDirectory(dir);

                var data = new MdblistCacheDiskFormat
                {
                    SchemaVersion = CurrentSchemaVersion,
                    Items = new Dictionary<string, MdblistCacheEntry>(_cache),
                };

                var tempPath = CacheFilePath + ".tmp";
                using (var stream = File.Create(tempPath))
                {
                    JsonSerializer.Serialize(stream, data, new JsonSerializerOptions { WriteIndented = false });
                }
                File.Move(tempPath, CacheFilePath, overwrite: true);

                _logger.Debug($"[MDBList] Saved {_cache.Count} entries to disk");
                return true;
            }
            catch (Exception ex)
            {
                _logger.Error($"[MDBList] Failed to save cache to disk: {ex.GetType().Name}");
                return false;
            }
        }

        public void Dispose()
        {
            _save.Dispose();
            lock (_inFlight)
            {
                foreach (var gate in _inFlight.Values) gate.Semaphore.Dispose();
            }
        }
    }
}
