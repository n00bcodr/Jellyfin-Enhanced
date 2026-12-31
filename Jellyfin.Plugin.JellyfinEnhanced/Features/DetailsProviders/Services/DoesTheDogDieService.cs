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
        /// topic list three), so one account can use at most about 600 of the free tier's 1,000 a month.
        /// </summary>
        public const int UserLookupsPerWindow = 50;

        /// <inheritdoc cref="UserLookupsPerWindow"/>
        public static readonly TimeSpan UserLookupWindow = TimeSpan.FromDays(7);

        // Stop looking up new titles when this few requests are left this month.
        private const int MonthlyReserve = 100;

        private static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(15);
        private static readonly TimeSpan PositiveTtl = TimeSpan.FromDays(30);
        private static readonly TimeSpan NegativeTtl = TimeSpan.FromDays(14);
        private static readonly TimeSpan RetryTtl = TimeSpan.FromHours(1);
        private static readonly TimeSpan CatalogTtl = TimeSpan.FromDays(30);
        private static readonly TimeSpan SaveDebounce = TimeSpan.FromSeconds(10);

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
        private readonly object _saveLock = new();
        private DddCatalog? _catalog;
        // When a topic list that could not be read may be asked for again, with the key that failed (under _catalogGate).
        private (string? ApiKey, DateTimeOffset RetryAt) _catalogFailure;
        private Timer? _saveTimer;
        private volatile bool _disposed;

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
            // The failures on disk are this key's: one saved before the first lookup is another one, too.
            _keyInUse = new KeyInUse(ApiKey, long.MinValue);
            LoadFromDisk();
        }

        private string CacheFilePath =>
            Path.Combine(_applicationPaths.PluginsPath, "configurations", "Jellyfin.Plugin.JellyfinEnhanced", "ddd-cache.json");

        private static string CacheKey(string mediaType, string tmdbId) => $"{mediaType}-{tmdbId}";

        /// <summary>Whether asking for this title would ask the outside service: no answer on record, or one that has run out.</summary>
        public bool NeedsFetch(string mediaType, string tmdbId) => !_cache.TryGetValue(CacheKey(mediaType, tmdbId), out var entry) || IsExpired(entry);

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

        // Whether a lookup for this account may start now. Counted against its share only when a request will be sent.
        private bool MayLookUp(string user) =>
            ApiKey is { } apiKey && CanCall(apiKey, useReserve: false) && _userLookups.TryUse(user, apiKey, Clock.GetUtcNow());

        /// <summary>
        /// Warnings for a title, from cache when possible. When no lookup may start (the month's requests or the share of
        /// <paramref name="user"/> are used up) the answer is the one on record, else "not known yet" (Confirmed false).
        /// </summary>
        /// <param name="user">The account that asks, only to count its lookups.</param>
        public async Task<DddCacheEntry> GetWarningsAsync(string mediaType, string tmdbId, string user, CancellationToken ct)
        {
            var key = CacheKey(mediaType, tmdbId);
            if (_cache.TryGetValue(key, out var cached) && !IsExpired(cached)) return cached;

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
                    if (_cache.TryGetValue(key, out cached) && !IsExpired(cached)) return cached;

                    if (!MayLookUp(user)) return cached ?? new DddCacheEntry { FetchedAtUnixMs = Clock.GetUtcNow().ToUnixTimeMilliseconds() };

                    var fetched = await FetchTitleAsync(mediaType, tmdbId, ct).ConfigureAwait(false);
                    // A failed refresh keeps the warnings on record.
                    if (!fetched.Confirmed && cached is { Found: true }) fetched = cached.KeptUntil(fetched.FetchedAtUnixMs + (long)RetryTtl.TotalMilliseconds);
                    _cache[key] = fetched;
                    ProviderCache.Trim(_cache, MaxCacheEntries, IsExpired, e => (e.Found, e.Confirmed, e.FetchedAtUnixMs));
                    ScheduleSave();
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
                    ScheduleSave();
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

        private async Task<DddCacheEntry> FetchTitleAsync(string mediaType, string tmdbId, CancellationToken ct)
        {
            var now = Clock.GetUtcNow().ToUnixTimeMilliseconds();
            var unconfirmed = new DddCacheEntry { Found = false, Confirmed = false, FetchedAtUnixMs = now };

            try
            {
                var search = await GetAsync($"/items?tmdb={Uri.EscapeDataString(tmdbId)}", ct).ConfigureAwait(false);
                if (search == null || search.Value.Status != HttpStatusCode.OK) return unconfirmed;

                using var searchDoc = JsonDocument.Parse(search.Value.Body);
                if (searchDoc.RootElement.ValueKind != JsonValueKind.Array) return unconfirmed;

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

                var detail = await GetAsync($"/items/{itemId}", ct).ConfigureAwait(false);
                if (detail == null || detail.Value.Status != HttpStatusCode.OK) return unconfirmed;

                using var detailDoc = JsonDocument.Parse(detail.Value.Body);
                var root = detailDoc.RootElement;
                var topics = new List<DddTopicStat>();
                if (root.TryGetProperty("topicItemStats", out var stats) && stats.ValueKind == JsonValueKind.Array)
                {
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
                }
                // Without its list the answer says nothing about the title: no reason to forget what is on record.
                else return unconfirmed;

                return new DddCacheEntry
                {
                    Found = true,
                    Confirmed = true,
                    ItemId = itemId,
                    Name = root.TryGetProperty("name", out var nameEl) ? nameEl.GetString() ?? string.Empty : string.Empty,
                    Topics = topics,
                    FetchedAtUnixMs = now,
                };
            }
            // A caller that gave up must not cache a failure for every other viewer.
            catch (Exception ex) when (!ct.IsCancellationRequested)
            {
                // Don't break the page over this; retry in an hour.
                _logger.Warning($"[DoesTheDogDie] Lookup failed for {mediaType}:{tmdbId}: {ex.Message}");
                return unconfirmed;
            }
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
                _logger.Info($"[DoesTheDogDie] Loaded {_cache.Count} entries from disk");
            }
            catch (Exception ex)
            {
                _logger.Warning($"[DoesTheDogDie] Failed to load cache from disk: {ex.Message}");
            }
        }

        private void SaveToDisk()
        {
            lock (_saveLock)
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
                }
                catch (Exception ex)
                {
                    _logger.Error($"[DoesTheDogDie] Failed to save cache to disk: {ex.Message}");
                }
            }
        }

        // Debounced so a burst of lookups writes once.
        private void ScheduleSave()
        {
            if (_disposed) { SaveToDisk(); return; }
            var timer = _saveTimer;
            if (timer != null)
            {
                try { timer.Change(SaveDebounce, Timeout.InfiniteTimeSpan); return; }
                catch (ObjectDisposedException) { }
            }
            _saveTimer = new Timer(_ => SaveToDisk(), null, SaveDebounce, Timeout.InfiniteTimeSpan);
        }

        public void Dispose()
        {
            if (_disposed) return;
            _disposed = true;
            _saveTimer?.Dispose();
            SaveToDisk();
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
