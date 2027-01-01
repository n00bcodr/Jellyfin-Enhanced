using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediaBrowser.Common.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Models;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services
{
    /// <summary>
    /// DoesTheDogDie content-warning votes, cached to ddd-cache.json. The free tier is only
    /// 1,000 requests a month (some keys get more), so titles are cached for weeks and every call is gated by the
    /// API's rate-limit headers.
    /// </summary>
    public class DoesTheDogDieService : IDisposable
    {
        private const string ApiBase = "https://www.doesthedogdie.com/api/v3";
        // "Not found" shows from a version 1 cache are dropped on load, so they are looked up again.
        private const int CurrentSchemaVersion = 2;
        // Item types from GET /itemtypes.
        private static readonly (int Id, string Name) MovieItemType = (15, "Movie");
        private static readonly (int Id, string Name) TvItemType = (16, "TV Show");
        // Titles kept in memory and in ddd-cache.json.
        internal const int MaxCacheEntries = 10000;
        /// <summary>
        /// Lookups one account may start per <see cref="UserLookupWindow"/>. A lookup costs up to two requests (the
        /// topic list and a title whose saved item is gone three), so one account can use at most about 600 of the free
        /// tier's 1,000 a month.
        /// </summary>
        public const int UserLookupsPerWindow = 50;

        /// <inheritdoc cref="UserLookupsPerWindow"/>
        public static readonly TimeSpan UserLookupWindow = TimeSpan.FromDays(7);

        // Stop looking up new titles when this few requests are left this month.
        private const int MonthlyReserve = 100;

        private static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(15);
        private static readonly TimeSpan PositiveTtl = TimeSpan.FromDays(30);
        private static readonly TimeSpan NegativeTtl = TimeSpan.FromDays(14);
        private static readonly TimeSpan AheadTtl = TimeSpan.FromDays(1);
        private static readonly TimeSpan RetryTtl = TimeSpan.FromHours(1);
        private static readonly TimeSpan CatalogTtl = TimeSpan.FromDays(30);

        private readonly IHttpClientFactory _httpClientFactory;
        private readonly IApplicationPaths _applicationPaths;
        private readonly Logger _logger;

        private readonly ConcurrentDictionary<string, DddCacheEntry> _cache = new();
        // One gate per title with a fetch in flight. Refs counts the callers that hold or wait
        // for the gate; it leaves the map only when the last one is done (under _inFlight's lock),
        // so a waiter and a new caller always share the same gate (as MdblistService's).
        private readonly Dictionary<string, TitleGate> _inFlight = new();

        private sealed class TitleGate
        {
            public readonly SemaphoreSlim Semaphore = new(1, 1);
            public int Refs;
        }
        private readonly SemaphoreSlim _catalogGate = new(1, 1);
        private readonly CappedSave _save;
        private DddCatalog? _catalog;
        // When a topic list that could not be read may be asked for again, with the key that failed (under _catalogGate).
        private (string? ApiKey, DateTimeOffset RetryAt) _catalogFailure;

        private readonly UserLookupBudget _userLookups = new(UserLookupsPerWindow, UserLookupWindow);

        /// <summary>What the response headers last said, for the key they were about. The remaining number counts for the
        /// UTC month it was read in.</summary>
        private sealed record Allowance(string ApiKey, int Month, int? Remaining, int? Limit, DateTimeOffset PausedUntil);
        private readonly object _allowanceLock = new();
        private Allowance? _allowance;

        /// <summary>The time cache lifetimes, pauses and the monthly allowance are measured by; tests set their own.</summary>
        internal TimeProvider Clock { get; init; } = TimeProvider.System;

        public DoesTheDogDieService(IHttpClientFactory httpClientFactory, IApplicationPaths applicationPaths, Logger logger)
        {
            _httpClientFactory = httpClientFactory;
            _applicationPaths = applicationPaths;
            _logger = logger;
            _save = new CappedSave(SaveToDisk);
            // The failures on disk are this key's: one saved before the first lookup is another one, too.
            _keyInUse = new KeyInUse(ApiKey, long.MinValue);
            LoadFromDisk();
        }

        private string CacheFilePath =>
            Path.Combine(_applicationPaths.PluginsPath, "configurations", "Jellyfin.Plugin.JellyfinEnhanced", "ddd-cache.json");

        private static string CacheKey(string mediaType, string tmdbId) => $"{mediaType}-{tmdbId}";

        /// <summary>Whether asking for this title would ask the outside service: no answer on record, or one that has run out.</summary>
        public bool NeedsFetch(string mediaType, string tmdbId) => !_cache.TryGetValue(CacheKey(mediaType, tmdbId), out var entry) || HasRunOut(entry);

        /// <summary>What the scheduled task looks up: no answer on record, one that has expired, or a lookup that failed, however long ago.</summary>
        internal bool IsDue(string mediaType, string tmdbId) => !_cache.TryGetValue(CacheKey(mediaType, tmdbId), out var entry) || IsDue(entry);

        private bool IsDue(DddCacheEntry entry) => IsExpired(entry) || Failed(entry);

        // For whoever opens the title. A new one gets its votes over time, and without the task its first visitor would have asked.
        private bool HasRunOut(DddCacheEntry entry) => IsExpired(entry)
            || (entry.LookedUpAhead && !Failed(entry) && Clock.GetUtcNow() - DateTimeOffset.FromUnixTimeMilliseconds(entry.FetchedAtUnixMs) > AheadTtl);

        private static bool Failed(DddCacheEntry entry) => !entry.Confirmed || entry.RetryAfterUnixMs != null;

        private bool IsExpired(DddCacheEntry entry)
        {
            if (entry.RetryAfterUnixMs is { } retryAfter)
            {
                return Clock.GetUtcNow().ToUnixTimeMilliseconds() >= retryAfter || FailedWithAnotherKey(retryAfter - (long)RetryTtl.TotalMilliseconds);
            }
            var age = Clock.GetUtcNow() - DateTimeOffset.FromUnixTimeMilliseconds(entry.FetchedAtUnixMs);
            if (!entry.Confirmed) return age > RetryTtl || FailedWithAnotherKey(entry.FetchedAtUnixMs);
            return age > (entry.Found ? PositiveTtl : NegativeTtl);
        }

        // The key in use and since when. A failure from before that says nothing about it: a corrected key is asked with at once.
        private sealed record KeyInUse(string? ApiKey, long SinceUnixMs);
        private KeyInUse _keyInUse;
        private bool FailedWithAnotherKey(long failedAtUnixMs)
        {
            var (apiKey, inUse) = (ApiKey, _keyInUse);
            if (inUse.ApiKey != apiKey) _keyInUse = inUse = new KeyInUse(apiKey, Clock.GetUtcNow().ToUnixTimeMilliseconds());
            return failedAtUnixMs < inUse.SinceUnixMs;
        }

        // Whether a lookup for this account (null: the scheduled task) may start now. Counted against its share only when a request will be sent.
        private bool MayLookUp(string? user) =>
            ApiKey is { } apiKey && CanCall(apiKey, useReserve: false) && (user == null || _userLookups.TryUse(user, apiKey, Clock.GetUtcNow()));

        /// <summary>
        /// Warnings for a title, from cache when possible. Warnings past their time are answered at once and refreshed for
        /// the next one who asks. When no lookup may start (the month's requests or the share of <paramref name="user"/>
        /// are used up) the answer is the one on record, else "not known yet" (Confirmed false).
        /// </summary>
        /// <param name="mediaType">Movie or show.</param>
        /// <param name="tmdbId">Its TMDB id.</param>
        /// <param name="user">The account that asks, only to count its lookups.</param>
        /// <param name="ct">Ends the lookup.</param>
        /// <param name="picks">Reads the triggers this account picked; asked only about warnings past their time.</param>
        public async Task<DddCacheEntry> GetWarningsAsync(string mediaType, string tmdbId, string user, CancellationToken ct, Func<ICollection<int>>? picks = null)
        {
            var key = CacheKey(mediaType, tmdbId);
            if (_cache.TryGetValue(key, out var cached) && !HasRunOut(cached)) return cached;
            // A title that had nothing to tell this viewer may have by now: the page waits for that.
            if (cached is null || !TellsSomething(cached, picks?.Invoke())) return await LookUpAsync(key, mediaType, tmdbId, user, ct).ConfigureAwait(false);

            // Not with the caller's token: the refresh is for the next one, and goes on when this one leaves.
            bool underWay;
            lock (_inFlight) underWay = _inFlight.ContainsKey(key);
            if (!underWay) _ = LookUpAsync(key, mediaType, tmdbId, user, CancellationToken.None);
            return cached;
        }

        // As the page shows it (dddView): who picked triggers sees those, with a yes or a no; anybody else what most voters said yes to.
        private static bool TellsSomething(DddCacheEntry entry, ICollection<int>? picks) =>
            entry.Topics.Any(t => t.Yes + t.No >= 3 && (picks is { Count: > 0 } ? picks.Contains(t.Id) : t.Yes >= t.No));

        /// <summary>Looks up a title that <see cref="IsDue"/> before anybody opens it. It counts against no account's share.</summary>
        internal async Task<AheadOutcome> FetchAheadAsync(string mediaType, string tmdbId, CancellationToken ct)
        {
            var answer = await LookUpAsync(CacheKey(mediaType, tmdbId), mediaType, tmdbId, null, ct).ConfigureAwait(false);
            return !IsDue(mediaType, tmdbId) ? AheadOutcome.LookedUp : answer.NothingUsable ? AheadOutcome.NothingUsable : AheadOutcome.NoAnswer;
        }

        /// <summary>What came of <see cref="FetchAheadAsync"/>: an answer, one with nothing to use about this title, or none.</summary>
        internal enum AheadOutcome { LookedUp, NothingUsable, NoAnswer }

        private async Task<DddCacheEntry> LookUpAsync(string key, string mediaType, string tmdbId, string? user, CancellationToken ct)
        {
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
                await gate.Semaphore.WaitAsync(ct).ConfigureAwait(false);
                try
                {
                    if (_cache.TryGetValue(key, out var cached) && !(user == null ? IsDue(cached) : HasRunOut(cached))) return cached;

                    if (!MayLookUp(user)) return cached ?? new DddCacheEntry { FetchedAtUnixMs = Clock.GetUtcNow().ToUnixTimeMilliseconds() };

                    var fetched = await FetchTitleAsync(mediaType, tmdbId, cached?.ItemId ?? 0, ct).ConfigureAwait(false);
                    fetched.LookedUpAhead = user == null;
                    // A failed refresh keeps the warnings on record.
                    if (!fetched.Confirmed && cached is { Found: true }) fetched = cached.KeptUntil(fetched.FetchedAtUnixMs + (long)RetryTtl.TotalMilliseconds, fetched.NothingUsable);
                    // The page shows nothing for a failure on record. One of the task's stays off it: whoever opens the title asks, as without the task.
                    if (user == null && !fetched.Confirmed) return fetched;
                    _cache[key] = fetched;
                    ProviderCache.Trim(_cache, MaxCacheEntries, IsExpired, e => (e.Found, e.Confirmed, e.FetchedAtUnixMs));
                    _save.Schedule();
                    return fetched;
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

        /// <summary>Topic catalogue for the picker, refreshed monthly; the one on record when no lookup may start.</summary>
        /// <param name="user">The account that asks, only to count its lookups.</param>
        public async Task<DddCatalog?> GetCatalogAsync(string user, CancellationToken ct)
        {
            if (_catalog != null && !CatalogExpired(_catalog)) return _catalog;

            await _catalogGate.WaitAsync(ct).ConfigureAwait(false);
            try
            {
                if (_catalog != null && !CatalogExpired(_catalog)) return _catalog;
                if (_catalogFailure.ApiKey == ApiKey && Clock.GetUtcNow() < _catalogFailure.RetryAt) return _catalog;
                if (!MayLookUp(user)) return _catalog;

                var fresh = await FetchCatalogAsync(ct).ConfigureAwait(false);
                if (fresh != null)
                {
                    _catalog = fresh;
                    _save.Schedule();
                }
                else
                {
                    _catalogFailure = (ApiKey, Clock.GetUtcNow() + RetryTtl);
                }
                // Keep serving the old catalogue if the refresh failed.
                return _catalog;
            }
            finally
            {
                _catalogGate.Release();
            }
        }

        private bool CatalogExpired(DddCatalog c) =>
            Clock.GetUtcNow() - DateTimeOffset.FromUnixTimeMilliseconds(c.FetchedAtUnixMs) > CatalogTtl;

        // What is known about this key now: nothing after a change of key, and not how much is left after a change of month.
        private Allowance CurrentAllowance(string apiKey)
        {
            var now = Clock.GetUtcNow().UtcDateTime;
            var month = now.Year * 12 + now.Month;
            lock (_allowanceLock)
            {
                if (_allowance?.ApiKey != apiKey) return new Allowance(apiKey, month, null, null, DateTimeOffset.MinValue);
                return _allowance.Month == month ? _allowance : _allowance with { Month = month, Remaining = null };
            }
        }

        // False while paused or when the monthly budget is nearly gone.
        private bool CanCall(string apiKey, bool useReserve)
        {
            var allowance = CurrentAllowance(apiKey);
            if (Clock.GetUtcNow() < allowance.PausedUntil) return false;
            if (!useReserve && allowance.Remaining <= MonthlyReserve)
            {
                _logger.Warning($"[DoesTheDogDie] Only {allowance.Remaining} requests left this month, skipping lookups");
                return false;
            }
            return true;
        }

        /// <summary>The monthly request budget as last reported by the API. RemainingMonth is null until a request has been
        /// made since startup, a change of key or the start of the month.</summary>
        public DddUsage GetUsage()
        {
            var allowance = CurrentAllowance(ApiKey ?? string.Empty);
            return new DddUsage
            {
                RemainingMonth = allowance.Remaining,
                LimitMonth = allowance.Limit,
                PausedUntilUnixMs = Clock.GetUtcNow() < allowance.PausedUntil ? allowance.PausedUntil.ToUnixTimeMilliseconds() : null,
            };
        }

        private static string? ApiKey => JellyfinEnhanced.Instance?.Configuration?.DoesTheDogDieApiKey;

        /// <summary>Makes one small lookup (costs one request) so the response headers refresh the usage numbers. It may use
        /// the monthly reserve: otherwise a number that stopped the lookups could never be corrected.</summary>
        public async Task<DddUsage> RefreshUsageAsync(CancellationToken ct)
        {
            await GetAsync("/items?tmdb=603", ct, useReserve: true).ConfigureAwait(false);
            return GetUsage();
        }

        private async Task<(HttpStatusCode Status, string Body)?> GetAsync(string path, CancellationToken ct, bool useReserve = false)
        {
            var apiKey = ApiKey;
            if (string.IsNullOrWhiteSpace(apiKey) || !CanCall(apiKey, useReserve)) return null;

            using var client = Shared.Arr.PublicServiceHttp.CreateClient(_httpClientFactory, RequestTimeout);
            using var request = new HttpRequestMessage(HttpMethod.Get, ApiBase + path);
            request.Headers.Add("X-API-KEY", apiKey);
            using var response = await client.SendAsync(request, ct).ConfigureAwait(false);

            ReadAllowance(apiKey, response);
            // (A 429 has its line above.)
            if (!response.IsSuccessStatusCode && response.StatusCode != HttpStatusCode.TooManyRequests)
            {
                var key = response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden ? ": check the API key" : string.Empty;
                _logger.Warning($"[DoesTheDogDie] Answered {(int)response.StatusCode} to {path}{key}");
            }

            var body = await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
            return (response.StatusCode, body);
        }

        private void ReadAllowance(string apiKey, HttpResponseMessage response)
        {
            lock (_allowanceLock)
            {
                var allowance = CurrentAllowance(apiKey);
                if (response.Headers.TryGetValues("x-ratelimit-remaining-month", out var month) && int.TryParse(month.FirstOrDefault(), out var m))
                {
                    allowance = allowance with { Remaining = m };
                }
                if (response.Headers.TryGetValues("x-ratelimit-limit-month", out var limitMonth) && int.TryParse(limitMonth.FirstOrDefault(), out var l))
                {
                    allowance = allowance with { Limit = l };
                }
                if (response.Headers.TryGetValues("x-ratelimit-remaining-minute", out var minute) && int.TryParse(minute.FirstOrDefault(), out var n) && n <= 1)
                {
                    // Out of requests this minute, back off briefly.
                    allowance = allowance with { PausedUntil = Clock.GetUtcNow().AddSeconds(30) };
                }
                if (response.StatusCode == HttpStatusCode.TooManyRequests)
                {
                    var wait = response.Headers.RetryAfter?.Delta ?? TimeSpan.FromMinutes(1);
                    allowance = allowance with { PausedUntil = Clock.GetUtcNow() + wait };
                    _logger.Warning($"[DoesTheDogDie] Rate limited, pausing calls for {wait.TotalSeconds:0}s");
                }
                _allowance = allowance;
            }
        }

        /// <param name="mediaType">Movie or show.</param>
        /// <param name="tmdbId">Its TMDB id.</param>
        /// <param name="savedItemId">The item it was found as before, 0 for none.</param>
        /// <param name="ct">Ends the lookup.</param>
        private async Task<DddCacheEntry> FetchTitleAsync(string mediaType, string tmdbId, int savedItemId, CancellationToken ct)
        {
            var now = Clock.GetUtcNow().ToUnixTimeMilliseconds();
            var unconfirmed = new DddCacheEntry { Found = false, Confirmed = false, FetchedAtUnixMs = now };

            try
            {
                // The search takes seconds: only for a title that was not found before, or whose item is gone or another title's now.
                DddCacheEntry? saved = null;
                if (savedItemId > 0)
                {
                    (saved, var isItsItem) = await FetchItemAsync(savedItemId, tmdbId, now, ct).ConfigureAwait(false);
                    if (isItsItem) return saved ?? unconfirmed;
                }

                var search = await GetAsync($"/items?tmdb={Uri.EscapeDataString(tmdbId)}", ct).ConfigureAwait(false);
                if (search?.Status == HttpStatusCode.NotFound) return new DddCacheEntry { FetchedAtUnixMs = now, NothingUsable = true };
                if (search == null || search.Value.Status != HttpStatusCode.OK) return unconfirmed;

                using var searchDoc = JsonDocument.Parse(search.Value.Body);
                if (searchDoc.RootElement.ValueKind != JsonValueKind.Array)
                {
                    _logger.Warning($"[DoesTheDogDie] Answered the search for {mediaType}:{tmdbId} without a list");
                    return unconfirmed;
                }

                // One TMDB id can be both a movie and a show. Told by the name of the type where an answer has no id of it.
                var wantedType = mediaType == "tv" ? TvItemType : MovieItemType;
                var match = searchDoc.RootElement.EnumerateArray().FirstOrDefault(e =>
                    e.TryGetProperty("itemTypeId", out var id) && id.ValueKind == JsonValueKind.Number
                        ? id.TryGetInt32(out var typeId) && typeId == wantedType.Id
                        : e.TryGetProperty("itemTypeName", out var name) && name.ValueKind == JsonValueKind.String &&
                          string.Equals(name.GetString(), wantedType.Name, StringComparison.OrdinalIgnoreCase));

                if (match.ValueKind != JsonValueKind.Object || !match.TryGetProperty("id", out var idEl))
                {
                    return new DddCacheEntry { Found = false, Confirmed = true, FetchedAtUnixMs = now };
                }
                var itemId = idEl.GetInt32();
                return (itemId == savedItemId ? saved : (await FetchItemAsync(itemId, tmdbId, now, ct).ConfigureAwait(false)).Entry) ?? unconfirmed;
            }
            // A caller that gave up must not cache a failure for every other viewer.
            catch (Exception ex) when (!ct.IsCancellationRequested)
            {
                // Don't break the page over this; retry in an hour.
                _logger.Warning($"[DoesTheDogDie] Lookup failed for {mediaType}:{tmdbId}: {ex.Message}");
                return unconfirmed;
            }
        }

        // The votes for one item: null without an answer, NothingUsable with one that has no votes in it. IsItsItem is false when
        // the item is gone or says that it is another title's.
        private async Task<(DddCacheEntry? Entry, bool IsItsItem)> FetchItemAsync(int itemId, string tmdbId, long now, CancellationToken ct)
        {
            var detail = await GetAsync($"/items/{itemId}", ct).ConfigureAwait(false);
            var nothing = new DddCacheEntry { FetchedAtUnixMs = now, NothingUsable = true };
            if (detail?.Status is HttpStatusCode.NotFound or HttpStatusCode.Gone) return (nothing, false);
            if (detail == null || detail.Value.Status != HttpStatusCode.OK) return (null, true);

            using var detailDoc = JsonDocument.Parse(detail.Value.Body);
            var root = detailDoc.RootElement;
            var isItsItem = !root.TryGetProperty("tmdbId", out var tmdb) || tmdb.ToString() == tmdbId;
            // Without its list the answer says nothing about the title: no reason to forget what is on record.
            if (!root.TryGetProperty("topicItemStats", out var stats) || stats.ValueKind != JsonValueKind.Array) return (nothing, isItsItem);

            var topics = new List<DddTopicStat>();
            foreach (var s in stats.EnumerateArray())
            {
                var yes = s.TryGetProperty("yesSum", out var y) && y.TryGetInt32(out var yv) ? yv : 0;
                var no = s.TryGetProperty("noSum", out var nn) && nn.TryGetInt32(out var nv) ? nv : 0;
                if (yes + no == 0 || !s.TryGetProperty("topicId", out var tid)) continue;
                topics.Add(new DddTopicStat
                {
                    Id = tid.GetInt32(),
                    Name = s.TryGetProperty("topicName", out var tn) ? tn.GetString() ?? string.Empty : string.Empty,
                    Yes = yes,
                    No = no,
                });
            }

            return (new DddCacheEntry
            {
                Found = true,
                Confirmed = true,
                ItemId = itemId,
                Name = root.TryGetProperty("name", out var nameEl) ? nameEl.GetString() ?? string.Empty : string.Empty,
                Topics = topics,
                FetchedAtUnixMs = now,
            }, isItsItem);
        }

        private async Task<DddCatalog?> FetchCatalogAsync(CancellationToken ct)
        {
            try
            {
                var topics = await GetAsync("/topics", ct).ConfigureAwait(false);
                if (topics?.Status != HttpStatusCode.OK) return null;
                var cats = await GetAsync("/topiccategories", ct).ConfigureAwait(false);
                if (cats?.Status != HttpStatusCode.OK) return null;
                var supers = await GetAsync("/topicsupercategories", ct).ConfigureAwait(false);
                if (supers?.Status != HttpStatusCode.OK) return null;

                using var topicsDoc = JsonDocument.Parse(topics.Value.Body);
                using var catsDoc = JsonDocument.Parse(cats.Value.Body);
                using var supersDoc = JsonDocument.Parse(supers.Value.Body);

                var superNames = supersDoc.RootElement.EnumerateArray()
                    .ToDictionary(e => e.GetProperty("id").GetInt32(), e => e.GetProperty("shortName").GetString() ?? string.Empty);
                var categories = catsDoc.RootElement.EnumerateArray()
                    .ToDictionary(
                        e => e.GetProperty("id").GetInt32(),
                        e => (Name: e.GetProperty("name").GetString() ?? string.Empty,
                              Group: superNames.TryGetValue(e.GetProperty("topicSuperCategoryId").GetInt32(), out var g) ? g : string.Empty));

                var result = new DddCatalog { FetchedAtUnixMs = Clock.GetUtcNow().ToUnixTimeMilliseconds() };
                foreach (var t in topicsDoc.RootElement.EnumerateArray())
                {
                    var catId = t.TryGetProperty("topicCategoryId", out var c) && c.ValueKind == JsonValueKind.Number ? c.GetInt32() : -1;
                    categories.TryGetValue(catId, out var cat);
                    result.Topics.Add(new DddCatalogTopic
                    {
                        Id = t.GetProperty("id").GetInt32(),
                        Name = t.GetProperty("name").GetString() ?? string.Empty,
                        Category = cat.Name ?? string.Empty,
                        Group = cat.Group ?? string.Empty,
                    });
                }
                return result;
            }
            // A caller that gave up is no failure of the provider.
            catch (Exception ex) when (!ct.IsCancellationRequested)
            {
                _logger.Warning($"[DoesTheDogDie] Failed to fetch topic catalogue: {ex.Message}");
                return null;
            }
        }

        private void LoadFromDisk()
        {
            try
            {
                if (!File.Exists(CacheFilePath)) return;
                using var stream = File.OpenRead(CacheFilePath);
                var data = JsonSerializer.Deserialize<DddCacheDiskFormat>(stream);
                if (data == null || data.SchemaVersion is not (1 or CurrentSchemaVersion)) return;

                _catalog = data.Catalog;
                foreach (var kvp in data.Items.Where(kvp => ProviderCache.IsUsable(kvp.Value?.FetchedAtUnixMs)))
                {
                    if (data.SchemaVersion == 1 && !kvp.Value.Found && kvp.Key.StartsWith("tv-", StringComparison.Ordinal)) continue;
                    _cache[kvp.Key] = kvp.Value;
                }
                _logger.Debug($"[DoesTheDogDie] Loaded {_cache.Count} entries from disk");
            }
            catch (Exception ex)
            {
                _logger.Warning($"[DoesTheDogDie] Failed to load cache from disk: {ex.Message}");
            }
        }

        private bool SaveToDisk()
        {
            try
            {
                var dir = Path.GetDirectoryName(CacheFilePath);
                if (dir != null) Directory.CreateDirectory(dir);

                var data = new DddCacheDiskFormat
                {
                    SchemaVersion = CurrentSchemaVersion,
                    Catalog = _catalog,
                    Items = new Dictionary<string, DddCacheEntry>(_cache),
                };
                var tempPath = CacheFilePath + ".tmp";
                using (var stream = File.Create(tempPath))
                {
                    JsonSerializer.Serialize(stream, data);
                }
                File.Move(tempPath, CacheFilePath, overwrite: true);
                return true;
            }
            catch (Exception ex)
            {
                _logger.Error($"[DoesTheDogDie] Failed to save cache to disk: {ex.Message}");
                return false;
            }
        }

        public void Dispose()
        {
            _save.Dispose();
            _catalogGate.Dispose();
        }
    }

    /// <summary>Request budget reported by DoesTheDogDie's rate-limit headers.</summary>
    public class DddUsage
    {
        public int? RemainingMonth { get; set; }
        public int? LimitMonth { get; set; }
        public long? PausedUntilUnixMs { get; set; }
    }
}
