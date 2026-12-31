using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    /// <summary>
    /// Process-wide Seerr caches (restructure S2.0b, moved verbatim from JellyfinEnhancedController, backend.md §6 R3).
    /// The *arr queue/history caches live here too because <see cref="ClearAllSeerrCachesOnConfigChange"/> clears them.
    /// </summary>
    internal static class SeerrCaches
    {
        // Server-side cache for proxied avatar images to avoid re-fetching from
        // upstream Seerr on every request. Entries expire after 1 hour.
        internal static readonly ConcurrentDictionary<string, (byte[] Content, string ContentType, string ETag, DateTime CachedAt)> _avatarCache = new();
        internal static readonly TimeSpan _avatarCacheDuration = TimeSpan.FromHours(1);
        // Bounds: one avatar Seerr sends, and the whole cache (past them the oldest entries go first).
        // Seerr answers the same avatar under many spellings of its path, so entries are not bounded by users.
        internal const int MaxAvatarBytes = 10 * 1024 * 1024;
        internal const int MaxAvatarCacheEntries = 500;
        internal const long MaxAvatarCacheBytes = 64L * 1024 * 1024;

        // Cache for Seerr user ID lookups (UserCacheKey -> SeerrUserId)
        internal static readonly Dictionary<string, (string JellyseerrUserId, DateTime CachedAt)> _userIdCache = new();
        internal static readonly object _userIdCacheLock = new();

        // Cache for Seerr user lookups (UserCacheKey -> full Seerr user payload, null = negative cache: Seerr's
        // user list was read and the user is not in it)
        internal static readonly Dictionary<string, (JellyseerrUser? User, DateTime CachedAt)> _userCache = new();
        internal static readonly object _userCacheLock = new();

        /// <summary>
        /// A Jellyfin user's key in the two caches above, for the Seerr these settings lead to. Numbers of Seerr accounts start
        /// at one everywhere, and a save puts the new settings in place some time before it clears the caches.
        /// </summary>
        internal static string UserCacheKey(string jellyfinUserId, Configuration.PluginConfiguration? config)
            => $"{jellyfinUserId}|{config?.JellyseerrApiKey}|{config?.JellyseerrUrls}";

        // Bumped by ClearUserCaches (a config save or a user import). A lookup after a clear never
        // shares a download with one from before it, and a lookup that started before a clear does
        // not write its answer into the user caches, which may come from the old Seerr server.
        // Downloads' shared request lists are keyed by it too.
        private static long _userCacheGeneration;

        internal static long UserCacheGeneration => Interlocked.Read(ref _userCacheGeneration);

        // Cache for Seerr proxy responses (discovery/search/detail endpoints): expires
        // in write order and holds at most SeerrResponseCache.DefaultMaxBytes.
        // Settable so tests can give it their own clock and budget.
        internal static SeerrResponseCache SeerrResponses { get; set; } = new();

        // Throttle for manual user import
        internal static DateTime _lastManualImport = DateTime.MinValue;
        internal static bool _manualImportRunning;
        internal static readonly object _importThrottleLock = new();

        // cache the result of /api/v1/status probes so a Seerr outage
        // doesn't cause every failed proxy call to issue a fresh status check.
        // Negative-cached for 30s; positive results expire on the same TTL.
        internal static (bool Active, DateTime CachedAt)? _seerrStatusCache;
        internal static readonly object _seerrStatusCacheLock = new();
        internal static readonly TimeSpan _seerrStatusCacheTtl = TimeSpan.FromSeconds(30);

        /// <summary>
        /// The answer <see cref="SeerrReachableAsync"/> would give right now if it
        /// can be given from the probe cache alone; null when a probe would be needed.
        /// </summary>
        internal static bool? TryGetCachedSeerrReachability()
        {
            lock (_seerrStatusCacheLock)
            {
                if (_seerrStatusCache.HasValue
                    && DateTime.UtcNow - _seerrStatusCache.Value.CachedAt < _seerrStatusCacheTtl)
                {
                    return _seerrStatusCache.Value.Active;
                }
            }

            return null;
        }

        private static (Task<bool> Answer, long Generation)? _seerrStatusProbe;

        /// <summary>
        /// Whether Seerr can be reached: the kept answer, else that of one probe for everybody who asks meanwhile (all open
        /// pages do after a save). A probe from before the settings changed is about the former Seerr: whoever asks after
        /// the save does not wait for it, and its answer is not kept.
        /// </summary>
        /// <param name="probe">Asks Seerr. It outlives its caller and reads the configuration itself.</param>
        /// <returns>True when Seerr answered.</returns>
        internal static Task<bool> SeerrReachableAsync(Func<Task<bool>> probe)
        {
            lock (_seerrStatusCacheLock)
            {
                if (TryGetCachedSeerrReachability() is { } known) return Task.FromResult(known);
                // Read before the probe reads the configuration: a save replaces it first, then clears the caches.
                var generation = UserCacheGeneration;
                if (_seerrStatusProbe is { } running && running.Generation == generation && !running.Answer.IsCompleted) return running.Answer;
                // On a thread of its own: this is under the lock.
                var answer = Task.Run(async () =>
                {
                    var active = await probe().ConfigureAwait(false);
                    lock (_seerrStatusCacheLock)
                    {
                        if (UserCacheGeneration == generation) _seerrStatusCache = (active, DateTime.UtcNow);
                    }

                    return active;
                });
                _seerrStatusProbe = (answer, generation);
                return answer;
            }
        }

        /// <summary>
        /// Names the Seerr an answer is from, for what is kept by address and key: another address or key is another Seerr,
        /// or another account's view of it. A hash, so that no key is kept a second time.
        /// </summary>
        /// <param name="address">The address, or all of them.</param>
        /// <param name="apiKey">The API key.</param>
        /// <returns>Equal for the same address and key only.</returns>
        internal static string SourceOf(string? address, string? apiKey) => Convert.ToHexString(
            System.Security.Cryptography.SHA256.HashData(System.Text.Json.JsonSerializer.SerializeToUtf8Bytes(new[] { address, apiKey })));

        // Cache for request-page TMDB enrichments (movie/tv detail lookups via Jellyseerr)
        internal static readonly Dictionary<string, (TmdbEnrichmentResult Data, DateTime CachedAt)> _tmdbEnrichmentCache = new();
        internal static readonly object _tmdbEnrichmentCacheLock = new();
        internal static readonly ConcurrentDictionary<string, Task<TmdbEnrichmentResult>> _tmdbEnrichmentInFlight = new();
        private static long _tmdbEnrichmentGeneration;

        // Raised when the enrichment cache is cleared: a lookup from before that is neither stored nor joined after it.
        internal static long TmdbEnrichmentGeneration => Interlocked.Read(ref _tmdbEnrichmentGeneration);

        internal const int MaxTmdbEnrichmentEntries = 500;

        /// <summary>
        /// Keeps a title's enrichment. The cache holds at most <see cref="MaxTmdbEnrichmentEntries"/> titles, the oldest go
        /// first. One whose time is over stays until then: an older list that a page shows as it opens is drawn with it.
        /// An answer from before the cache was last cleared is dropped.
        /// </summary>
        /// <param name="key">The title's cache key.</param>
        /// <param name="data">Its enrichment.</param>
        /// <param name="generation">The <see cref="TmdbEnrichmentGeneration"/> the lookup started in.</param>
        internal static void CacheTmdbEnrichment(string key, TmdbEnrichmentResult data, long generation)
        {
            lock (_tmdbEnrichmentCacheLock)
            {
                if (generation != TmdbEnrichmentGeneration) return;

                _tmdbEnrichmentCache[key] = (data, DateTime.UtcNow);
                if (_tmdbEnrichmentCache.Count > MaxTmdbEnrichmentEntries)
                {
                    _tmdbEnrichmentCache.Remove(_tmdbEnrichmentCache.MinBy(entry => entry.Value.CachedAt).Key);
                }
            }
        }

        internal static TimeSpan GetResponseCacheTtl()
        {
            var minutes = JellyfinEnhanced.Instance?.Configuration?.JellyseerrResponseCacheTtlMinutes ?? 10;
            return TimeSpan.FromMinutes(Math.Max(1, minutes));
        }

        internal static TimeSpan GetUserIdCacheTtl()
        {
            var minutes = JellyfinEnhanced.Instance?.Configuration?.JellyseerrUserIdCacheTtlMinutes ?? 30;
            return TimeSpan.FromMinutes(Math.Max(1, minutes));
        }

        internal static TimeSpan GetTmdbEnrichmentCacheTtl()
        {
            var minutes = JellyfinEnhanced.Instance?.Configuration?.JellyseerrResponseCacheTtlMinutes ?? 10;
            return TimeSpan.FromMinutes(Math.Max(1, minutes));
        }

        internal sealed class TmdbEnrichmentResult
        {
            public string? Title { get; init; }
            public int? Year { get; init; }
            public string? PosterUrl { get; init; }
            public string? DigitalReleaseDate { get; init; }
            public string? TheatricalReleaseDate { get; init; }

            /// <summary>The first day the film could be had at home (digital, on disc or on TV) in any country.</summary>
            public string? HomeReleaseDate { get; init; }

            public string? InitialAirDate { get; init; }
            public string? NextAirDate { get; init; }
        }

        /// <summary>
        /// Puts a lookup's answer in the user cache, unless the user caches were cleared since the
        /// lookup started (<paramref name="generation"/>): the answer may come from the Seerr
        /// server or API key a config save just replaced.
        /// </summary>
        /// <param name="key">The Jellyfin user, as <see cref="UserCacheKey"/>.</param>
        /// <param name="user">The Seerr user, or null for a negative entry.</param>
        /// <param name="generation">The user-cache generation the lookup started in.</param>
        internal static void CacheJellyseerrUser(string key, JellyseerrUser? user, long generation)
        {
            lock (_userCacheLock)
            {
                // ClearUserCaches bumps the generation before it empties this cache, so an
                // answer checked here either lands before that clear or is dropped.
                if (UserCacheGeneration == generation)
                {
                    _userCache[key] = (user, DateTime.UtcNow);
                }
            }
        }

        /// <summary>Forgets a user whose Jellyfin account was deleted.</summary>
        /// <param name="userId">The user.</param>
        internal static void ForgetUser(Guid userId)
        {
            var id = userId.ToString("N");
            // The account comes first in UserCacheKey.
            bool Theirs(string key) => string.Equals(key.Split('|')[0].Replace("-", string.Empty, StringComparison.Ordinal), id, StringComparison.OrdinalIgnoreCase);
            lock (_userCacheLock)
            {
                foreach (var key in _userCache.Keys.Where(Theirs).ToList()) _userCache.Remove(key);
            }

            lock (_userIdCacheLock)
            {
                foreach (var key in _userIdCache.Keys.Where(Theirs).ToList()) _userIdCache.Remove(key);
            }
        }

        internal static void ClearUserCaches()
        {
            // First, so a lookup from before the clear can no longer write into the caches
            // emptied below, and a lookup from now on downloads afresh instead of joining an
            // earlier download.
            Interlocked.Increment(ref _userCacheGeneration);

            lock (_userCacheLock)
            {
                _userCache.Clear();
            }

            lock (_userIdCacheLock)
            {
                _userIdCache.Clear();
            }

            // A changed Seerr address or key must not go on answering with the former server's count.
            ForgetRequests();
            SeerrStreamingRegion.Forget();
            SeerrMainSettings.Forget();
        }

        /// <summary>
        /// Forgets what Seerr said about its requests, and what it is still being asked: the settings were saved, or JE sent
        /// Seerr something that made, decided or removed a request. Whatever Seerr answered to it: a write whose outcome is
        /// unknown may have changed them too.
        /// </summary>
        internal static void ForgetRequests()
        {
            SeerrPendingRequestCount.Forget();
            SeerrRequestLists.Forget();
            SeerrQuotas.Forget();
        }

        /// <summary>
        /// Forgets the kept answers that show whether a title is requested: somebody, or JE itself, made, decided or removed a
        /// request for it. A list without the title says nothing about it and stays: everybody's pages would wait for Seerr
        /// after each request of anybody.
        /// </summary>
        /// <param name="title">The title, or null when it is not known: then every answer that can show a request goes.</param>
        internal static void ForgetTitle((string Type, int TmdbId)? title)
        {
            // The key of an answer is `{userId}:{apiPath}`. The title's own answers are `/api/v1/movie/12` and all below it
            // (`/similar`, `/recommendations`, `/season/1`).
            var own = title is { } t ? FormattableString.Invariant($":/api/v1/{t.Type}/{t.TmdbId}") : null;
            var number = title?.TmdbId.ToString(CultureInfo.InvariantCulture);
            bool IsOfTitle(string k) => own == null
                ? k.Contains(":/api/v1/movie/", StringComparison.Ordinal) || k.Contains(":/api/v1/tv/", StringComparison.Ordinal)
                : k.EndsWith(own, StringComparison.Ordinal) || k.Contains(own + "/", StringComparison.Ordinal);
            // Search, discover, collection, person and related-title answers carry the same mediaInfo for the title (for every
            // user), so a cached copy would redraw the card with its old state. The genre sliders carry no request state.
            SeerrResponses.RemoveWhere(k =>
                IsOfTitle(k)
                || k.Contains(":/api/v1/search", StringComparison.Ordinal)
                || (k.Contains(":/api/v1/discover/", StringComparison.Ordinal) && !k.Contains("/genreslider", StringComparison.Ordinal))
                || k.Contains(":/api/v1/collection/", StringComparison.Ordinal)
                || k.Contains(":/api/v1/person/", StringComparison.Ordinal)
                || k.Contains("/similar", StringComparison.Ordinal)
                || k.Contains("/recommendations", StringComparison.Ordinal),
                stays: (k, json) => number != null && !IsOfTitle(k) && !MayName(json, number));
        }

        /// <summary>The title of a request, as JE sends it to Seerr (`mediaType`, `mediaId`) or as Seerr tells it (`media`).</summary>
        /// <param name="request">The JSON of the request.</param>
        /// <returns>Null when it names none.</returns>
        internal static (string Type, int TmdbId)? TitleOf(string? request)
        {
            try
            {
                using var document = JsonDocument.Parse(request ?? "{}");
                var title = document.RootElement.TryGetProperty("media", out var media) ? media : document.RootElement;
                if (!title.TryGetProperty("mediaId", out var number) && !title.TryGetProperty("tmdbId", out number)) return null;
                return title.TryGetProperty("mediaType", out var type) && type.GetString() is "movie" or "tv" ? (type.GetString()!, number.GetInt32()) : null;
            }
            catch (Exception ex) when (ex is JsonException or InvalidOperationException or FormatException)
            {
                return null;
            }
        }

        /// <summary>Whether a number stands anywhere in an answer, so also where it is not the title's id: that costs one read.</summary>
        private static bool MayName(string json, string number)
        {
            for (var at = json.IndexOf(number, StringComparison.Ordinal); at >= 0; at = json.IndexOf(number, at + 1, StringComparison.Ordinal))
            {
                var end = at + number.Length;
                if ((at == 0 || !char.IsAsciiDigit(json[at - 1])) && (end == json.Length || !char.IsAsciiDigit(json[end]))) return true;
            }

            return false;
        }

        public static void ClearAllSeerrCachesOnConfigChange()
        {
            ClearUserCaches();
            SeerrDatabases.Forget();
            SeerrResponses.Clear();
            lock (_tmdbEnrichmentCacheLock)
            {
                Interlocked.Increment(ref _tmdbEnrichmentGeneration);
                _tmdbEnrichmentCache.Clear();
            }
            // Avatar cache may reference the OLD Seerr URL — clear it too.
            _avatarCache.Clear();
            // also flush the cached status probe so admins see fresh
            // reachability immediately after fixing config.
            lock (_seerrStatusCacheLock) { _seerrStatusCache = null; }
            // Arr instance URLs/keys may have just changed too.
            Shared.Arr.ArrReads.Clear();
            Shared.Arr.SonarrNextAiring.Clear();
            Infrastructure.Http.SilentServiceHandler.Forget();
            // And a failure with the new settings is news.
            Shared.Host.OutageLog.Clear();
        }

        /// <summary>
        /// Forgets the download queue, and a read of it already waiting on the arrs. Arr Search also calls it when a
        /// search, grab or add may have queued a download.
        /// </summary>
        internal static void InvalidateArrQueueCache() => Shared.Arr.ArrReads.Queue.Clear();

        /// <summary>
        /// Forgets the calendar's releases and the next air times: Arr Search added a title or changed what is monitored,
        /// which both depend on.
        /// </summary>
        internal static void InvalidateArrReleases()
        {
            Shared.Arr.ArrReads.ReleasesChanged();
            Shared.Arr.SonarrNextAiring.Clear();
        }
    }
}
