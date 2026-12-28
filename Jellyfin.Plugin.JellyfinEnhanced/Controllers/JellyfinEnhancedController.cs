using Microsoft.AspNetCore.Mvc;
using System;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Reflection;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;
using System.Collections.Generic;
using System.Collections.Concurrent;
using System.Security.Cryptography;
using Jellyfin.Data;
using Jellyfin.Data.Enums;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Querying;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.StaticFiles;
using Newtonsoft.Json.Linq;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Services.PosterTags;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Common.Net;
using MediaBrowser.Common.Plugins;
using Jellyfin.Plugin.JellyfinEnhanced.Helpers;
using Jellyfin.Plugin.JellyfinEnhanced.Model.Jellyseerr;
using Jellyfin.Plugin.JellyfinEnhanced.Helpers.Jellyseerr;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model;
using MediaBrowser.Controller.Persistence;
using Jellyfin.Plugin.JellyfinEnhanced.Model.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Extensions;
using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Enums;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace Jellyfin.Plugin.JellyfinEnhanced.Controllers
{
    [Route("JellyfinEnhanced")]
    [ApiController]
    public class JellyfinEnhancedController : ControllerBase
    {
        private readonly IHttpClientFactory _httpClientFactory;
        private readonly Logger _logger;
        private readonly IUserManager _userManager;
        // Users read during this request (ASP.NET creates a controller per
        // request): the admin, access and parental checks and the log names of
        // one request read each user once instead of once per check or per title.
        private readonly Services.UserLookupMemo _requestUsers;
        private readonly Services.SeerrParentalFilter _parentalFilter;
        private readonly Services.SpoilerSeerrRedactor _spoilerSeerrRedactor;
        private readonly IUserDataManager _userDataManager;
        private readonly ILibraryManager _libraryManager;
        private readonly IDtoService _dtoService;
        private readonly UserConfigurationManager _userConfigurationManager;
        private readonly IItemRepository _itemRepository;
        private readonly IDbContextFactory<JellyfinDbContext> _dbContextFactory;
        private readonly Services.TagCacheService _tagCacheService;
        private readonly MediaBrowser.Controller.Session.ISessionManager _sessionManager;
        private readonly Services.MaintenanceModeService _maintenanceModeService;
        private readonly Services.CdnAssetService _cdnAssetService;
        private readonly Services.SpoilerUserResolver _spoilerResolver;
        private readonly Services.SpoilerTagDataStripper _spoilerTagDataStripper;
        private readonly Services.WikidataAwardsService _wikidataAwardsService;
        private readonly Services.AnilistReviewsService _anilistReviewsService;
        private readonly Services.ReviewTranslationService _reviewTranslationService;
        private readonly Services.MdblistService _mdblistService;
        private readonly Services.DoesTheDogDieService _doesTheDogDieService;
        private readonly Services.WhatsNewService _whatsNewService;
        private readonly Services.UsageEventCounterService _usageEventCounterService;
        private readonly Services.AnalyticsReportingService _analyticsReportingService;
        private readonly Services.HostCompatibilityService _hostCompatibility;
        private readonly Services.TmdbResponseCache _tmdbResponseCache;
        private readonly Services.ItemStatsService _itemStats;
        private readonly IServerConfigurationManager _serverConfigurationManager;
        private readonly INetworkManager _networkManager;
        private readonly Services.SpoilerExistingTitlesApplier _spoilerExistingApplier;
        private readonly MediaBrowser.Model.Tasks.ITaskManager _taskManager;
        private readonly IPluginManager _pluginManager;
        private readonly Helpers.MatroskaLanguageCache _matroskaLanguageCache;

        // Server-side cache for proxied avatar images to avoid re-fetching from
        // upstream Seerr on every request. Entries expire after 1 hour.
        private static readonly ConcurrentDictionary<string, (byte[] Content, string ContentType, string ETag, DateTime CachedAt)> _avatarCache = new();
        private static readonly TimeSpan _avatarCacheDuration = TimeSpan.FromHours(1);

        // Cache for Seerr user ID lookups (JellyfinUserId -> SeerrUserId)
        private static readonly Dictionary<string, (string JellyseerrUserId, DateTime CachedAt)> _userIdCache = new();
        private static readonly object _userIdCacheLock = new();

        // Cache for Seerr user lookups (JellyfinUserId -> full Seerr user payload, null = negative cache)
        private static readonly Dictionary<string, (JellyseerrUser? User, DateTime CachedAt)> _userCache = new();
        private static readonly object _userCacheLock = new();

        // Seerr user-list downloads, keyed by generation, API-key hash and URL (GetSeerrUserList):
        // the one on its way and the one queued behind it. A lookup that misses the user cache
        // joins the queued download, which is sent only after every lookup in it started, so no
        // lookup reads a list Seerr answered before it asked (a permission or link changed in
        // Seerr shows exactly as soon as before). The entry goes once its downloads end, so no
        // answer is kept.
        private static readonly Dictionary<string, SeerrUserListFlights> _userListFlights = new(StringComparer.Ordinal);
        private static readonly object _userListFlightsLock = new();

        // Bumped by ClearUserCaches (a config save or a user import). A lookup after a clear never
        // shares a download with one from before it, and a lookup that started before a clear does
        // not write its answer into the user caches, which may come from the old Seerr server.
        private static long _userCacheGeneration;

        // How long a queued user-list download waits for the one ahead of it to end before it is
        // sent anyway, so a Seerr that does not answer delays a queued lookup by this much at most.
        private static readonly TimeSpan QueuedUserListMaxWait = TimeSpan.FromSeconds(1);

        // How long a user-list download waits, when none is on its way, before it is sent, so
        // lookups that miss the user cache together (one page load) share it.
        internal static TimeSpan UserListBatchWindow { get; set; } = TimeSpan.FromMilliseconds(25);

        // Cache for Seerr proxy responses (discovery/search/detail endpoints): expires
        // in write order and holds at most SeerrResponseCache.DefaultMaxBytes.
        // Settable so tests can give it their own clock and budget.
        internal static Helpers.Jellyseerr.SeerrResponseCache SeerrResponses { get; set; } = new();

        // Throttle for manual user import
        private static DateTime _lastManualImport = DateTime.MinValue;
        private static readonly object _importThrottleLock = new();

        // cache the result of /api/v1/status probes so a Seerr outage
        // doesn't cause every failed proxy call to issue a fresh status check.
        // Negative-cached for 30s; positive results expire on the same TTL.
        private static (bool Active, DateTime CachedAt)? _seerrStatusCache;
        private static readonly object _seerrStatusCacheLock = new();
        private static readonly TimeSpan _seerrStatusCacheTtl = TimeSpan.FromSeconds(30);

        private async Task<bool> IsSeerrReachableCached()
        {
            var cached = TryGetCachedSeerrReachability();
            if (cached.HasValue)
            {
                return cached.Value;
            }

            bool active = await ProbeJellyseerrStatusAsync();
            lock (_seerrStatusCacheLock)
            {
                _seerrStatusCache = (active, DateTime.UtcNow);
            }
            return active;
        }

        /// <summary>
        /// The answer <see cref="IsSeerrReachableCached"/> would give right now if it
        /// can be given from the probe cache alone; null when a probe would be needed.
        /// </summary>
        private static bool? TryGetCachedSeerrReachability()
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

        // Cache for request-page TMDB enrichments (movie/tv detail lookups via Jellyseerr)
        private static readonly Dictionary<string, (TmdbEnrichmentResult Data, DateTime CachedAt)> _tmdbEnrichmentCache = new();
        private static readonly object _tmdbEnrichmentCacheLock = new();
        private static readonly ConcurrentDictionary<string, Task<TmdbEnrichmentResult>> _tmdbEnrichmentInFlight = new();

        // Request-page detail sends in flight per Seerr URL, shared by every arr/requests load. A cold
        // detail makes Seerr call TMDB, and a Processing or Coming Soon load enriches a 500-request window.
        private const int SeerrDetailSendsPerUrl = 16;
        private static readonly ConcurrentDictionary<string, SeerrDetailGate> _seerrDetailGates = new(StringComparer.OrdinalIgnoreCase);

        // The detail sends to one Seerr URL: at most SeerrDetailSendsPerUrl at once, and whether that Seerr
        // is still answering them. Each send keeps its own client timeout from when it gets a slot; a send
        // that has to queue gives up only once that Seerr has stopped answering, so a slow Seerr still fills
        // every row and a stalled one still answers after one timeout.
        internal sealed class SeerrDetailGate
        {
            public readonly SemaphoreSlim Slots = new(SeerrDetailSendsPerUrl);
            private long _lastAnswerAt = long.MinValue;
            private long _lastStallAt = long.MinValue;

            // A detail send got an answer back (any status).
            public void Answered() => Interlocked.Exchange(ref _lastAnswerAt, Environment.TickCount64);

            // A detail send ran out its timeout. That is a stall only when nothing answered since it went
            // out; one slow title among answering ones is not.
            public void TimedOut(long sentAt)
            {
                if (Interlocked.Read(ref _lastAnswerAt) < sentAt)
                    Interlocked.Exchange(ref _lastStallAt, Environment.TickCount64);
            }

            // Takes a slot (true). A send that has to queue gives up (false) when, while it waits, a send
            // stalls or no send answers for one timeout.
            public async Task<bool> EnterAsync(TimeSpan timeout)
            {
                if (Slots.Wait(0)) return true;
                if (timeout <= TimeSpan.Zero)
                {
                    await Slots.WaitAsync().ConfigureAwait(false);
                    return true;
                }

                var queuedAt = Environment.TickCount64;
                var window = (long)timeout.TotalMilliseconds;
                while (true)
                {
                    var left = Math.Max(queuedAt, Interlocked.Read(ref _lastAnswerAt)) + window - Environment.TickCount64;
                    if (left <= 0) return false;
                    if (!await Slots.WaitAsync(TimeSpan.FromMilliseconds(left)).ConfigureAwait(false)) continue;
                    if (Interlocked.Read(ref _lastStallAt) <= Math.Max(queuedAt, Interlocked.Read(ref _lastAnswerAt))) return true;
                    Slots.Release();
                    return false;
                }
            }
        }

        private static TimeSpan GetResponseCacheTtl()
        {
            var minutes = JellyfinEnhanced.Instance?.Configuration?.JellyseerrResponseCacheTtlMinutes ?? 10;
            return TimeSpan.FromMinutes(Math.Max(1, minutes));
        }

        private static TimeSpan GetUserIdCacheTtl()
        {
            var minutes = JellyfinEnhanced.Instance?.Configuration?.JellyseerrUserIdCacheTtlMinutes ?? 30;
            return TimeSpan.FromMinutes(Math.Max(1, minutes));
        }

        private static TimeSpan GetTmdbEnrichmentCacheTtl()
        {
            var minutes = JellyfinEnhanced.Instance?.Configuration?.JellyseerrResponseCacheTtlMinutes ?? 10;
            return TimeSpan.FromMinutes(Math.Max(1, minutes));
        }

        private sealed class TmdbEnrichmentResult
        {
            public string? Title { get; init; }
            public int? Year { get; init; }
            public string? PosterUrl { get; init; }
            public string? DigitalReleaseDate { get; init; }
            public string? TheatricalReleaseDate { get; init; }
            public string? InitialAirDate { get; init; }
            public string? NextAirDate { get; init; }
        }

        private static readonly HashSet<string> BrandingFileNames = new(new[]
        {
            "icon-transparent.png",
            "banner-light.png",
            "banner-dark.png",
            "favicon.ico",
            "apple-touch-icon.png",
            ElsewhereBrandingIconFileName
        }, StringComparer.OrdinalIgnoreCase);

        /// <summary>
        /// Upload slot for the Elsewhere custom branding icon. Unlike the other slots it
        /// isn't swapped into a jellyfin-web asset; viewers load it from
        /// <c>/JellyfinEnhanced/ElsewhereBrandingIcon</c>. The name is fixed, but the
        /// bytes may be PNG, JPEG, GIF, WebP or SVG, so it's served by content.
        /// </summary>
        private const string ElsewhereBrandingIconFileName = "elsewhere-icon.png";

        private static readonly HashSet<string> ElsewhereIconContentTypes = new(new[]
        {
            "image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"
        }, StringComparer.OrdinalIgnoreCase);

        public JellyfinEnhancedController(
            IHttpClientFactory httpClientFactory,
            Logger logger,
            IUserManager userManager,
            IUserDataManager userDataManager,
            ILibraryManager libraryManager,
            IDtoService dtoService,
            UserConfigurationManager userConfigurationManager,
            IItemRepository itemRepository,
            IDbContextFactory<JellyfinDbContext> dbContextFactory,
            Services.TagCacheService tagCacheService,
            MediaBrowser.Controller.Session.ISessionManager sessionManager,
            Services.MaintenanceModeService maintenanceModeService,
            Services.CdnAssetService cdnAssetService,
            Services.SpoilerUserResolver spoilerResolver,
            Services.SpoilerTagDataStripper spoilerTagDataStripper,
            Services.WikidataAwardsService wikidataAwardsService,
            Services.AnilistReviewsService anilistReviewsService,
            Services.ReviewTranslationService reviewTranslationService,
            Services.MdblistService mdblistService,
            Services.DoesTheDogDieService doesTheDogDieService,
            Services.SeerrParentalFilter parentalFilter,
            Services.SpoilerSeerrRedactor spoilerSeerrRedactor,
            Services.WhatsNewService whatsNewService,
            Services.UsageEventCounterService usageEventCounterService,
            Services.AnalyticsReportingService analyticsReportingService,
            Services.HostCompatibilityService hostCompatibility,
            Services.TmdbResponseCache tmdbResponseCache,
            Services.ItemStatsService itemStats,
            IServerConfigurationManager serverConfigurationManager,
            INetworkManager networkManager,
            Services.SpoilerExistingTitlesApplier spoilerExistingApplier,
            MediaBrowser.Model.Tasks.ITaskManager taskManager,
            IPluginManager pluginManager,
            Helpers.MatroskaLanguageCache matroskaLanguageCache)
        {
            _httpClientFactory = httpClientFactory;
            _logger = logger;
            _userManager = userManager;
            _requestUsers = new Services.UserLookupMemo(userManager);
            _userDataManager = userDataManager;
            _libraryManager = libraryManager;
            _dtoService = dtoService;
            _userConfigurationManager = userConfigurationManager;
            _itemRepository = itemRepository;
            _dbContextFactory = dbContextFactory;
            _tagCacheService = tagCacheService;
            _sessionManager = sessionManager;
            _maintenanceModeService = maintenanceModeService;
            _cdnAssetService = cdnAssetService;
            _spoilerResolver = spoilerResolver;
            _spoilerTagDataStripper = spoilerTagDataStripper;
            _wikidataAwardsService = wikidataAwardsService;
            _anilistReviewsService = anilistReviewsService;
            _reviewTranslationService = reviewTranslationService;
            _mdblistService = mdblistService;
            _doesTheDogDieService = doesTheDogDieService;
            _parentalFilter = parentalFilter;
            _spoilerSeerrRedactor = spoilerSeerrRedactor;
            _whatsNewService = whatsNewService;
            _usageEventCounterService = usageEventCounterService;
            _analyticsReportingService = analyticsReportingService;
            _hostCompatibility = hostCompatibility;
            _tmdbResponseCache = tmdbResponseCache;
            _itemStats = itemStats;
            _serverConfigurationManager = serverConfigurationManager;
            _networkManager = networkManager;
            _spoilerExistingApplier = spoilerExistingApplier;
            _taskManager = taskManager;
            _pluginManager = pluginManager;
            _matroskaLanguageCache = matroskaLanguageCache;
        }

        /// <summary>
        /// Builds Jellyfin's own LAN URL from its detected internal bind interfaces
        /// (the same source Jellyfin itself uses for Server Discovery / PlayTo /
        /// LiveTV / SystemInfo) plus the configured internal port -- a genuinely
        /// server-known value, not a guess from whatever origin the admin's browser
        /// happens to be on right now.
        /// </summary>
        private string? GetJellyfinInternalUrl()
        {
            var address = _networkManager.GetInternalBindAddresses()
                .Select(d => d.Address)
                .FirstOrDefault(a => !System.Net.IPAddress.IsLoopback(a));
            if (address == null)
            {
                return null;
            }

            var networkConfig = _serverConfigurationManager.GetNetworkConfiguration();
            var scheme = networkConfig.EnableHttps ? "https" : "http";
            var port = networkConfig.EnableHttps ? networkConfig.InternalHttpsPort : networkConfig.InternalHttpPort;
            var host = address.AddressFamily == System.Net.Sockets.AddressFamily.InterNetworkV6
                ? $"[{address}]"
                : address.ToString();
            return $"{scheme}://{host}:{port}";
        }

        /// <summary>
        /// Reads Jellyfin's own "Published server URIs" (Dashboard → Networking →
        /// Advanced) for an "external" or "all" override -- the same mechanism
        /// Jellyfin itself uses to tell clients what URL to use from outside the
        /// LAN. When set, this is a far more reliable source for "Jellyfin's
        /// public URL" than guessing from the admin's current browser origin.
        /// </summary>
        private string? GetJellyfinExternalUrl()
        {
            var overrides = _serverConfigurationManager.GetNetworkConfiguration().PublishedServerUriBySubnet;
            if (overrides == null || overrides.Length == 0)
            {
                return null;
            }

            // "all" always wins in Jellyfin's own resolution (it clears every other
            // override once reached), so prefer it here too if both are present.
            string? externalMatch = null;
            foreach (var entry in overrides)
            {
                var parts = entry.Split('=', 2);
                if (parts.Length != 2)
                {
                    continue;
                }

                var key = parts[0].Trim();
                var url = parts[1].Trim();
                if (string.Equals(key, "all", StringComparison.OrdinalIgnoreCase))
                {
                    return url;
                }
                if (string.Equals(key, "external", StringComparison.OrdinalIgnoreCase))
                {
                    externalMatch = url;
                }
            }

            return externalMatch;
        }

        /// <summary>
        /// The Seerr user linked to a Jellyfin user, from the user cache or Seerr's user list
        /// (each configured URL in turn), importing the user when allowed.
        /// </summary>
        /// <param name="jellyfinUserId">The Jellyfin user id, with or without dashes.</param>
        /// <param name="bypassCache">Skip the user cache (and sharing a download with other lookups).</param>
        /// <param name="allowAutoImport">Whether a missing user may be imported into Seerr.</param>
        /// <param name="userLists">
        /// One Permission Audit run's user lists: a list read for an earlier user is matched
        /// again instead of downloading it once more. Null outside the audit.
        /// </param>
        private async Task<JellyseerrUser?> GetJellyseerrUser(string jellyfinUserId, bool bypassCache = false, bool allowAutoImport = true, Dictionary<string, SeerrUserList>? userLists = null)
        {
            // Read before the configuration: a save replaces it first, then clears the caches.
            var generation = Interlocked.Read(ref _userCacheGeneration);
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
            {
                _logger.Warning("Seerr configuration is missing. Cannot look up user ID.");
                return null;
            }

            // Skip blocked users entirely — no lookup, no import, no API calls
            if (IsJellyseerrImportBlocked(jellyfinUserId, config))
            {
                return null;
            }

            bool cacheEnabled = !config.JellyseerrDisableCache && !bypassCache;
            if (cacheEnabled)
            {
                lock (_userCacheLock)
                {
                    if (_userCache.TryGetValue(jellyfinUserId, out var cached))
                    {
                        // Negative entries use a much shorter TTL so transient
                        // failures don't poison discovery for 30 min after recovery.
                        var ttl = cached.User == null ? TimeSpan.FromSeconds(60) : GetUserIdCacheTtl();
                        if (DateTime.UtcNow - cached.CachedAt < ttl)
                        {
                            return cached.User;
                        }
                    }
                }
            }

            // _logger.Info($"Attempting to find Seerr user for Jellyfin User ID: {jellyfinUserId}");
            var urls = config.JellyseerrUrls.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
            var httpClient = Helpers.Jellyseerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
            httpClient.Timeout = TimeSpan.FromSeconds(15);

            foreach (var url in urls)
            {
                var trimmedUrl = url.Trim();
                var requestUri = $"{trimmedUrl.TrimEnd('/')}/api/v1/user?take=1000"; // Fetch all users to find a match
                try
                {
                    // Every caller logs and matches on its own, whether it downloaded the
                    // list itself or shares another lookup's download.
                    var userList = await GetSeerrUserList(httpClient, requestUri, config.JellyseerrApiKey, generation, cacheEnabled, userLists);
                    var error = userList.Error;

                    if (error != null)
                    {
                        // Distinct error logging by class lets admins triage
                        // (HTML response = reverse proxy, 401 = key wrong, etc.)
                        _logger.Warning($"Failed to fetch users from Seerr at {trimmedUrl}: code={error.Code} status={error.HttpStatus} cf-ray={error.CfRay} — {error.Message}");
                        continue;
                    }

                    if (userList.Users != null)
                    {
                        var users = userList.Users;
                        var normalizedJellyfinUserId = jellyfinUserId.Replace("-", "");
                        var user = users.FirstOrDefault(u => string.Equals(u.JellyfinUserId, normalizedJellyfinUserId, StringComparison.OrdinalIgnoreCase));
                        if (user != null)
                        {
                            if (cacheEnabled)
                            {
                                CacheJellyseerrUser(jellyfinUserId, user, generation);
                            }
                            return user;
                        }
                        _logger.Info($"No matching Jellyfin User ID found in the {users.Count} users from {trimmedUrl}");
                    }
                }
                catch (Exception ex)
                {
                    _logger.Error($"Exception while trying to get Seerr user ID from {trimmedUrl}: {ex.Message}");
                }
            }

            // User not found — attempt just-in-time import into Jellyseerr.
            // `allowAutoImport=false` is passed by read-only callers (e.g. the
            // Permission Audit endpoint, which advertises itself as a non-
            // mutating check). Without this guard, clicking "Run Audit" with
            // auto-import enabled would silently create Seerr users as a side
            // effect — including users an admin may have deliberately kept out
            // of Seerr (but not yet added to the blocklist).
            var importDefinite = false;
            if (allowAutoImport && config.JellyseerrAutoImportUsers)
            {
                _logger.Info($"User not found in Jellyseerr. Attempting just-in-time import for Jellyfin User ID {ResolveUserDisplay(jellyfinUserId)}...");
                var (importedUser, definite) = await TryAutoImportJellyseerrUser(jellyfinUserId, urls, httpClient);
                importDefinite = definite;
                if (importedUser != null)
                {
                    if (cacheEnabled)
                    {
                        CacheJellyseerrUser(jellyfinUserId, importedUser, generation);
                    }

                    return importedUser;
                }
            }

            // Only negative-cache when the import gave a definite "not importable" answer.
            // Transient failures (network errors, exceptions) should not be cached so the
            // next request can retry immediately.
            if (cacheEnabled && importDefinite)
            {
                CacheJellyseerrUser(jellyfinUserId, null, generation);
            }

            _logger.Warning($"Could not find or import a matching Seerr user for Jellyfin User ID {ResolveUserDisplay(jellyfinUserId)} after checking all URLs.");
            return null;
        }

        /// <summary>
        /// Puts a lookup's answer in the user cache, unless the user caches were cleared since the
        /// lookup started (<paramref name="generation"/>): the answer may come from the Seerr
        /// server or API key a config save just replaced.
        /// </summary>
        /// <param name="jellyfinUserId">The Jellyfin user id, as the lookup was given it.</param>
        /// <param name="user">The Seerr user, or null for a negative entry.</param>
        /// <param name="generation">The user-cache generation the lookup started in.</param>
        private static void CacheJellyseerrUser(string jellyfinUserId, JellyseerrUser? user, long generation)
        {
            lock (_userCacheLock)
            {
                // ClearUserCaches bumps the generation before it empties this cache, so an
                // answer checked here either lands before that clear or is dropped.
                if (Interlocked.Read(ref _userCacheGeneration) == generation)
                {
                    _userCache[jellyfinUserId] = (user, DateTime.UtcNow);
                }
            }
        }

        /// <summary>
        /// The body of Seerr's <c>GET /api/v1/user</c>, parsed in one pass. Only the user rows
        /// are read; a body without <c>results</c> leaves <see cref="Results"/> null.
        /// </summary>
        private sealed class SeerrUserListPage
        {
            private List<JellyseerrUser>? _results;

            /// <summary>The user rows; when <c>results</c> is given more than once, the last one.</summary>
            [JsonPropertyName("results")]
            public List<JellyseerrUser>? Results
            {
                get => _results;
                set
                {
                    _results = value;
                    ResultsRead++;
                }
            }

            /// <summary>How many times the body gave <c>results</c> (Seerr gives it once).</summary>
            [JsonIgnore]
            public int ResultsRead { get; private set; }
        }

        /// <summary>
        /// One download of a Seerr URL's user list: the users (null when the body had no
        /// <c>results</c>), or the error Seerr answered with.
        /// </summary>
        /// <param name="Users">The users, or null when the body had no <c>results</c>.</param>
        /// <param name="Error">The error Seerr answered with, or null.</param>
        /// <param name="Reusable">
        /// True only for Seerr's usual answer (a <c>results</c> array without empty rows), which
        /// a Permission Audit run may match again for later users.
        /// </param>
        private sealed record SeerrUserList(List<JellyseerrUser>? Users, SeerrError? Error, bool Reusable);

        /// <summary>
        /// The user-list downloads of one key (see <see cref="_userListFlights"/>), guarded by
        /// <see cref="_userListFlightsLock"/>.
        /// </summary>
        private sealed class SeerrUserListFlights
        {
            /// <summary>The download on its way. Nobody joins it any more: Seerr may already have read it.</summary>
            public Task<SeerrUserList>? Sent { get; set; }

            /// <summary>The download not sent yet, which lookups that start now share.</summary>
            public TaskCompletionSource<SeerrUserList>? Queued { get; set; }
        }

        /// <summary>
        /// Seerr's user list at <paramref name="requestUri"/>.
        /// With <paramref name="shareInFlight"/> (the user cache is on), lookups for the same URL
        /// and API key share a download that is not sent yet: with none on its way, it is sent
        /// after <see cref="UserListBatchWindow"/>; while one is on its way, the next is sent when
        /// that one ends (or after <see cref="QueuedUserListMaxWait"/> at most). A lookup never
        /// gets a list requested before it started, and nothing is kept once the download ends.
        /// With <paramref name="userLists"/> (one Permission Audit run), a usable list already
        /// read in that run is reused; a failed download or an unusual body is not kept, so the
        /// next user tries that URL again. Otherwise it downloads.
        /// </summary>
        /// <param name="httpClient">The lookup's Seerr client (15 s timeout).</param>
        /// <param name="requestUri">The user-list URL of one configured Seerr URL.</param>
        /// <param name="apiKey">The Seerr API key the request is sent with.</param>
        /// <param name="generation">The user-cache generation the lookup started in.</param>
        /// <param name="shareInFlight">Whether a download may be shared with other lookups.</param>
        /// <param name="userLists">The audit run's lists, or null.</param>
        /// <returns>The list, or the error Seerr answered with. Transport and parse failures throw.</returns>
        private static async Task<SeerrUserList> GetSeerrUserList(HttpClient httpClient, string requestUri, string apiKey, long generation, bool shareInFlight, Dictionary<string, SeerrUserList>? userLists)
        {
            if (userLists == null && !shareInFlight)
            {
                return await DownloadSeerrUserList(httpClient, requestUri, apiKey);
            }

            // Generation, then a short hash of the API key (never the key itself), then the URL.
            var key = $"{generation}|{Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(apiKey)))[..16]}|{requestUri}";
            if (userLists != null)
            {
                if (userLists.TryGetValue(key, out var read))
                {
                    return read;
                }

                var downloaded = await DownloadSeerrUserList(httpClient, requestUri, apiKey);
                if (downloaded.Reusable)
                {
                    userLists[key] = downloaded;
                }

                return downloaded;
            }

            SeerrUserListFlights flights;
            Task<SeerrUserList> answer;
            TaskCompletionSource<SeerrUserList>? mine = null;
            Task<SeerrUserList>? ahead = null;
            lock (_userListFlightsLock)
            {
                if (!_userListFlights.TryGetValue(key, out flights!))
                {
                    flights = new SeerrUserListFlights();
                    _userListFlights[key] = flights;
                }

                if (flights.Queued != null)
                {
                    // Not sent yet, so Seerr reads it after this lookup started.
                    answer = flights.Queued.Task;
                }
                else
                {
                    // A new download, which lookups that start before it is sent share. The one
                    // on its way, if any, may hold a list Seerr read before this lookup started.
                    mine = new TaskCompletionSource<SeerrUserList>(TaskCreationOptions.RunContinuationsAsynchronously);
                    answer = mine.Task;
                    ahead = flights.Sent;
                    flights.Queued = mine;
                }
            }

            if (mine != null)
            {
                // Lookups join until it is sent: when the download ahead ends (or after
                // QueuedUserListMaxWait), or with none ahead after the short batching window.
                await (ahead != null
                    ? Task.WhenAny(ahead, Task.Delay(QueuedUserListMaxWait))
                    : Task.Delay(UserListBatchWindow));
                lock (_userListFlightsLock)
                {
                    // From now on a lookup queues behind this download instead of joining it.
                    flights.Queued = null;
                    flights.Sent = answer;
                }

                SeerrUserList? list = null;
                Exception? failure = null;
                try
                {
                    list = await DownloadSeerrUserList(httpClient, requestUri, apiKey);
                }
                catch (Exception ex)
                {
                    failure = ex;
                }

                // Step aside before answering, so a lookup that starts now downloads afresh.
                lock (_userListFlightsLock)
                {
                    if (flights.Sent == answer)
                    {
                        flights.Sent = null;
                        if (flights.Queued == null)
                        {
                            _userListFlights.Remove(key);
                        }
                    }
                }

                if (failure != null)
                {
                    mine.SetException(failure);
                }
                else
                {
                    mine.SetResult(list!);
                }
            }

            // Every lookup in a download gets the same list, error or exception it ended with.
            return await answer;
        }

        /// <summary>
        /// One <c>GET /api/v1/user?take=1000</c> and one parse of its body. A body that is not
        /// Seerr's usual list is read again the way the lookup always read it, so it keeps the
        /// same users, or the same exception.
        /// </summary>
        /// <param name="httpClient">The lookup's Seerr client.</param>
        /// <param name="requestUri">The user-list URL.</param>
        /// <param name="apiKey">The Seerr API key.</param>
        /// <returns>The list, or the error Seerr answered with. Transport and parse failures throw.</returns>
        private static async Task<SeerrUserList> DownloadSeerrUserList(HttpClient httpClient, string requestUri, string apiKey)
        {
            using var request = Helpers.Jellyseerr.SeerrHttpHelper.BuildRequest(
                HttpMethod.Get, requestUri, apiKey);
            using var response = await httpClient.SendAsync(request);
            var (json, error) = await Helpers.Jellyseerr.SeerrHttpHelper.ReadResponseAsync(response, requestUri);
            if (error != null)
            {
                return new SeerrUserList(null, error, false);
            }

            SeerrUserListPage? page = null;
            try
            {
                page = JsonSerializer.Deserialize<SeerrUserListPage>(json!);
            }
            catch (JsonException)
            {
                // Not Seerr's usual list: read below.
            }

            if (page?.Results is { } results)
            {
                // The last results counts, as in the old read; a repeated one is never reused.
                return new SeerrUserList(results, null, page.ResultsRead == 1 && results.TrueForAll(u => u != null));
            }

            // Any other body (no results, a null or non-object body, or results that are null, a
            // string or given twice) gets the old two-step read, so it keeps its old users,
            // exception and log line.
            var usersResponse = JsonSerializer.Deserialize<JsonElement>(json!);
            if (!usersResponse.TryGetProperty("results", out var usersArray))
            {
                return new SeerrUserList(null, null, false);
            }

            var users = JsonSerializer.Deserialize<List<JellyseerrUser>>(usersArray.ToString());
            return new SeerrUserList(users ?? new List<JellyseerrUser>(), null, false);
        }

        private async Task<(JellyseerrUser? User, bool Definite)> TryAutoImportJellyseerrUser(string jellyfinUserId, string[] urls, HttpClient httpClient)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            var apiKey = config?.JellyseerrApiKey ?? string.Empty;

            // Jellyseerr requires dashless UUIDs — dashed format causes empty email and UNIQUE constraint errors
            var normalizedUserId = jellyfinUserId.Replace("-", "");

            // Track whether we got any HTTP response from Jellyseerr (vs network failures).
            // This determines whether a null result should be negative-cached or retried.
            var reachedJellyseerr = false;

            foreach (var url in urls)
            {
                try
                {
                    var importUri = $"{url.Trim().TrimEnd('/')}/api/v1/user/import-from-jellyfin";
                    var requestBody = JsonSerializer.Serialize(new { jellyfinUserIds = new[] { normalizedUserId } });

                    using var importRequest = Helpers.Jellyseerr.SeerrHttpHelper.BuildRequest(
                        HttpMethod.Post, importUri, apiKey, bodyJson: requestBody);
                    using var importResponse = await httpClient.SendAsync(importRequest);
                    reachedJellyseerr = true;
                    var (importJson, importError) = await Helpers.Jellyseerr.SeerrHttpHelper.ReadResponseAsync(importResponse, importUri);

                    if (importError != null)
                    {
                        // Email collision is a definite failure — a renamed/deleted Jellyfin user left
                        // an orphaned Jellyseerr account with the same email. Won't resolve on retry.
                        if (!string.IsNullOrEmpty(importError.Message)
                            && importError.Message.Contains("UNIQUE constraint failed: user.email", StringComparison.OrdinalIgnoreCase))
                        {
                            _logger.Warning($"Could not auto-import Jellyfin User ID {ResolveUserDisplay(jellyfinUserId)}: an existing Jellyseerr account has a conflicting email (possibly from a previous user that was renamed or deleted). Remove the conflicting user in Jellyseerr to resolve this.");
                            return (null, true);
                        }

                        _logger.Warning($"Failed to auto-import user to Jellyseerr at {url}: code={importError.Code} status={importError.HttpStatus} cf-ray={importError.CfRay} — {importError.Message}");
                        continue;
                    }

                    // The import endpoint returns an array of newly created users.
                    // Parse it directly to avoid a second API call.
                    var importedUsers = JsonSerializer.Deserialize<List<JellyseerrUser>>(importJson!);
                    var user = importedUsers?.FirstOrDefault(u => string.Equals(u.JellyfinUserId, normalizedUserId, StringComparison.OrdinalIgnoreCase));
                    if (user != null)
                    {
                        _logger.Info($"Auto-imported Seerr user ID {user.Id} for Jellyfin User {ResolveUserDisplay(jellyfinUserId)}");
                        return (user, true);
                    }

                    // Some Jellyseerr versions return an empty array even on success (user already existed
                    // but wasn't in the import response). Fall back to a full user list query to find them.
                    _logger.Info($"Import succeeded at {url.Trim()} but user not in response. Doing fresh lookup...");
                    var lookupUri = $"{url.Trim().TrimEnd('/')}/api/v1/user?take=1000";
                    using var lookupRequest = Helpers.Jellyseerr.SeerrHttpHelper.BuildRequest(
                        HttpMethod.Get, lookupUri, apiKey);
                    using var lookupResponse = await httpClient.SendAsync(lookupRequest);
                    var (lookupJson, lookupError) = await Helpers.Jellyseerr.SeerrHttpHelper.ReadResponseAsync(lookupResponse, lookupUri);
                    if (lookupError == null && lookupJson != null)
                    {
                        var lookupRoot = JsonSerializer.Deserialize<JsonElement>(lookupJson);
                        if (lookupRoot.TryGetProperty("results", out var usersArray))
                        {
                            var allUsers = JsonSerializer.Deserialize<List<JellyseerrUser>>(usersArray.ToString());
                            var found = allUsers?.FirstOrDefault(u => string.Equals(u.JellyfinUserId, normalizedUserId, StringComparison.OrdinalIgnoreCase));
                            if (found != null)
                            {
                                _logger.Info($"Found Seerr user ID {found.Id} for Jellyfin User {ResolveUserDisplay(jellyfinUserId)} via fresh lookup");
                                return (found, true);
                            }
                        }
                    }
                    else if (lookupError != null)
                    {
                        _logger.Debug($"Fresh lookup at {url.Trim()} failed: code={lookupError.Code} status={lookupError.HttpStatus} cf-ray={lookupError.CfRay}");
                    }

                    // Import succeeded and fresh lookup found nothing — user is genuinely not importable
                    return (null, true);
                }
                catch (HttpRequestException ex)
                {
                    // Network errors, timeouts, etc. are transient — try the next URL
                    _logger.Debug($"Connection error during auto-import for Jellyfin User {ResolveUserDisplay(jellyfinUserId)} at {url}: {ex.Message}");
                }
                catch (JsonException ex)
                {
                    // Invalid Jellyseerr response — log warning but try next URL
                    _logger.Warning($"Invalid response from Jellyseerr during auto-import for Jellyfin User {ResolveUserDisplay(jellyfinUserId)} at {url}: {ex.Message}");
                }
            }

            // Definite only if we actually got an HTTP response from at least one URL.
            // If all URLs failed with exceptions (network down), this is transient and should not be cached.
            return (null, reachedJellyseerr);
        }

        private static bool IsJellyseerrImportBlocked(string jellyfinUserId, Configuration.PluginConfiguration config)
        {
            var blockedIds = Helpers.Jellyseerr.JellyseerrUserImportHelper.GetBlockedUserIds(config.JellyseerrImportBlockedUsers);
            if (blockedIds.Count == 0)
            {
                return false;
            }

            var normalizedId = jellyfinUserId.Replace("-", "");
            return blockedIds.Contains(normalizedId);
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

            // A changed Seerr address or key must not keep answering with the old server's count.
            InvalidatePendingRequestCount();

            lock (_userIdCacheLock)
            {
                _userIdCache.Clear();
            }

            // Requests from here on start their own Downloads request-list fetch.
            Interlocked.Increment(ref _downloadsRequestsGeneration);
        }

        public static void ClearAllSeerrCachesOnConfigChange()
        {
            ClearUserCaches();
            SeerrResponses.Clear();
            lock (_tmdbEnrichmentCacheLock)
            {
                _tmdbEnrichmentCache.Clear();
            }
            // Avatar cache may reference the OLD Seerr URL — clear it too.
            _avatarCache.Clear();
            // also flush the cached status probe so admins see fresh
            // reachability immediately after fixing config.
            lock (_seerrStatusCacheLock) { _seerrStatusCache = null; }
            // Arr instance URLs/keys may have just changed too — drop the merged
            // queue/history caches rather than waiting out their TTL.
            InvalidateArrQueueCache();
            InvalidateArrHistoryCache();
            SonarrNextAiringCache.Clear();
        }

        internal static void InvalidateArrQueueCache()
        {
            lock (_arrQueueCacheLock)
            {
                _arrQueueGeneration++;
                _arrQueueCache = null;
            }
        }

        // The generation stops a history read already waiting on the arrs from
        // storing what it read after this cleared the cache.
        internal static void InvalidateArrHistoryCache()
        {
            lock (_arrHistoryCacheLock)
            {
                _arrHistoryGeneration++;
                _arrHistoryCache = null;
            }
        }

        /// <summary>
        /// The Seerr user id for a Jellyfin user when it is in the user-id cache
        /// (unexpired, cache not disabled), without contacting Seerr; null otherwise.
        /// </summary>
        private static string? TryGetCachedJellyseerrUserId(string jellyfinUserId)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config != null && config.JellyseerrDisableCache)
            {
                return null;
            }

            lock (_userIdCacheLock)
            {
                if (_userIdCache.TryGetValue(jellyfinUserId, out var cached) &&
                    DateTime.UtcNow - cached.CachedAt < GetUserIdCacheTtl())
                {
                    return cached.JellyseerrUserId;
                }
            }

            return null;
        }

        private async Task<string?> GetJellyseerrUserId(string jellyfinUserId)
        {
            // Read before the configuration, as in GetJellyseerrUser.
            var generation = Interlocked.Read(ref _userCacheGeneration);
            var config = JellyfinEnhanced.Instance?.Configuration;
            bool cacheEnabled = config == null || !config.JellyseerrDisableCache;

            // Check cache first (unless disabled)
            var cachedId = TryGetCachedJellyseerrUserId(jellyfinUserId);
            if (cachedId != null)
            {
                return cachedId;
            }

            var user = await GetJellyseerrUser(jellyfinUserId);
            var jellyseerrUserId = user?.Id.ToString();

            if (!string.IsNullOrEmpty(jellyseerrUserId) && cacheEnabled)
            {
                lock (_userIdCacheLock)
                {
                    // Not after a clear since this lookup started: the id may be the old Seerr's.
                    if (Interlocked.Read(ref _userCacheGeneration) == generation)
                    {
                        _userIdCache[jellyfinUserId] = (jellyseerrUserId, DateTime.UtcNow);
                    }
                }
            }

            return jellyseerrUserId;
        }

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

        private static bool IsPublicScopeApiPath(string apiPath)
        {
            // Genre slider, network/studio/keyword discovery — pure TMDB
            // metadata, identical across users.
            if (apiPath.Contains("/discover/genreslider/", StringComparison.OrdinalIgnoreCase)) return true;
            // Query-string-form discovery (the shape JE actually emits).
            // Discovery responses include media.requests/requestedBy etc.
            // BUT the proxy uses X-Api-User header to filter requestedBy
            // server-side, so the body is per-user — except for very simple
            // shapes (no requestedBy filter, no language). Keep these
            // per-user to be safe; only the truly content-only TMDB sliders
            // and direct genre/keyword/person lookups are shared.
            if (apiPath.StartsWith("/api/v1/genres/", StringComparison.OrdinalIgnoreCase)) return true;
            if (apiPath.StartsWith("/api/v1/person/", StringComparison.OrdinalIgnoreCase)) return true;
            if (apiPath.StartsWith("/api/v1/keyword", StringComparison.OrdinalIgnoreCase)) return true;
            // For discover/movies?genre=X and discover/tv?genre=X paths
            // (query-string discovery), the response includes mediaInfo
            // for items the user has watched. Keep per-user.
            // Per-user response includes mediaInfo.requestedBy filtered to
            // the calling user's perspective and 4K availability based on
            // user permission, so KEEP per-user for movie/{id}, tv/{id},
            // collection/{id}, similar/recommendations, search, and
            // /discover/* with any filter.
            return false;
        }

        private static void EvictMovieTvCacheForRequest(string body)
        {
            if (string.IsNullOrEmpty(body)) return;
            try
            {
                using var doc = JsonDocument.Parse(body);
                if (!doc.RootElement.TryGetProperty("mediaId", out var mediaIdEl)) return;
                if (!doc.RootElement.TryGetProperty("mediaType", out var mediaTypeEl)) return;
                var mediaId = mediaIdEl.GetInt32();
                var mediaType = mediaTypeEl.GetString();
                if (mediaType != "movie" && mediaType != "tv") return;
                // The cache key shape is `{userId}:{apiPath}`. We want to match
                // EITHER the bare detail (apiPath ends with `/api/v1/movie/12`)
                // OR a sub-path (apiPath starts with `/api/v1/movie/12/` —
                // for `/similar`, `/recommendations`, `/season/1`, etc).
                var bareSuffix = $":/api/v1/{mediaType}/{mediaId}";
                var subPathInfix = $":/api/v1/{mediaType}/{mediaId}/";
                // Search, discover and collection answers carry the same mediaInfo for the title, so a
                // cached copy would redraw the card as not requested right after the request.
                SeerrResponses.RemoveWhere(k =>
                    k.EndsWith(bareSuffix, StringComparison.Ordinal)
                    || k.Contains(subPathInfix, StringComparison.Ordinal)
                    || k.Contains(":/api/v1/search", StringComparison.Ordinal)
                    || (k.Contains(":/api/v1/discover/", StringComparison.Ordinal) && !k.Contains("/genreslider", StringComparison.Ordinal))
                    || k.Contains(":/api/v1/collection/", StringComparison.Ordinal)
                    || k.Contains(":/api/v1/person/", StringComparison.Ordinal)
                    || k.Contains("/similar", StringComparison.Ordinal)
                    || k.Contains("/recommendations", StringComparison.Ordinal));
            }
            catch { /* best-effort eviction */ }
        }

        private IActionResult ParentalBlockedResult()
        {
            return StatusCode(403, new
            {
                error = true,
                code = "parental_block",
                message = "This title is above your parental rating limit."
            });
        }

        /// <summary>
        /// Runs the caller's parental-rating limit over a proxied Seerr body:
        /// list responses come back filtered, blocked detail/sub-resource
        /// responses become 403. Unrestricted users pass through untouched.
        /// </summary>
        private async Task<IActionResult> ApplyParentalFilterAsync(string json, string apiPath, string jellyfinUserId)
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
                return Content(_spoilerSeerrRedactor.RedactSeerr(result.Body, apiPath, jellyfinUserId, HttpContext, _requestUsers), "application/json");
            }
            catch (OperationCanceledException) when (HttpContext.RequestAborted.IsCancellationRequested)
            {
                return StatusCode(499); // browser went away (also reachable from the response-cache path)
            }
        }

        private async Task<bool> IsRequestBodyParentalBlockedAsync(string body, string jellyfinUserId)
        {
            // Unrestricted users: nothing to check, whatever the body looks like.
            if (!_parentalFilter.TryGetRestrictedPolicy(jellyfinUserId, out _, _requestUsers.Get)) return false;

            // Restricted users: a body we cannot identify as an allowed movie/tv
            // title is refused (fail closed), including string ids like "550".
            try
            {
                using var doc = JsonDocument.Parse(body);
                var rootEl = doc.RootElement;
                if (rootEl.ValueKind != JsonValueKind.Object || !rootEl.TryGetProperty("mediaId", out var idEl)) return true;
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

        private async Task<IActionResult> ProxyJellyseerrRequest(string apiPath, HttpMethod method, string? content = null)
        {
            // Propagate client disconnects (superseded search queries, page
            // navigations) to the upstream Seerr/TMDB call so we stop doing
            // work nobody will read. Only GETs are cancellable: POSTs (requests,
            // issues) must run to completion even if the browser goes away.
            var ct = method == HttpMethod.Get ? HttpContext.RequestAborted : CancellationToken.None;

            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.JellyseerrEnabled || string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
            {
                _logger.Warning("Seerr integration is not configured or enabled.");
                return StatusCode(503, "Seerr integration is not configured or enabled.");
            }

            // Resolve user ID from authenticated principal (not caller-controlled headers)
            var jellyfinUserId = UserHelper.GetCurrentUserId(User)?.ToString();
            if (string.IsNullOrEmpty(jellyfinUserId))
            {
                _logger.Warning("Could not resolve Jellyfin user ID from the authenticated principal.");
                return Forbid();
            }

            // resolve the Seerr user ONCE up-front and reuse for
            // both ID-extraction and the non-admin permission check below.
            // Previously made TWO calls (and TWO Seerr round-trips when
            // JellyseerrDisableCache=true), doubling load on debugging admins.
            var seerrUser = await GetJellyseerrUser(jellyfinUserId);
            var jellyseerrUserId = seerrUser?.Id.ToString();
            if (string.IsNullOrEmpty(jellyseerrUserId))
            {
                _logger.Warning($"Could not find a Jellyseerr user for Jellyfin user {ResolveUserDisplay(jellyfinUserId)}. Aborting request.");
                // When GetJellyseerrUserId returns null because every Seerr URL
                // is returning a Cloudflare/proxy HTML challenge, the generic
                // "user not linked" message misleads the admin. Do one quick
                // reachability probe so the frontend gets a structured reason
                // it can render in a banner, matching /jellyseerr/user-status.
                // The probe is cached so a Seerr outage doesn't fan out N
                // status probes from the negative-user-cache window.
                bool reachable = await IsSeerrReachableCached();

                if (!reachable)
                {
                    // Admins get a pointer to the JE log (which carries the
                    // full code=Cloudflare5xx status=. cf-ray=. line);
                    // non-admins get plain copy.
                    var unreachableMsg = IsAdminUser()
                        ? "Can't reach Seerr. Check the JE log for cf-ray / Content-Type / status details."
                        : "Can't reach Seerr right now. Please try again in a moment.";
                    return StatusCode(502, new
                    {
                        error = true,
                        code = "unreachable",
                        message = unreachableMsg
                    });
                }
                if (IsJellyseerrImportBlocked(jellyfinUserId, JellyfinEnhanced.Instance?.Configuration ?? new Configuration.PluginConfiguration()))
                {
                    return StatusCode(403, new
                    {
                        error = true,
                        code = "blocked",
                        message = "Your administrator has disabled Seerr for your account."
                    });
                }
                return NotFound(new
                {
                    error = true,
                    code = "unlinked",
                    message = "Current Jellyfin user is not linked to a Jellyseerr user."
                });
            }

            // Enforce Seerr permissions for write operations and sensitive reads.
            // Jellyfin admins bypass all permission checks (they can do anything in Seerr).
            // For non-admins, validate before proxying so we return a clear 403 rather than
            // letting Seerr reject the request with a generic error.
            if (!IsAdminUser())
            {
                // reuse the Seerr user we already resolved at
                // line ~647 — no second GetJellyseerrUser call.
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
                                return StatusCode(403, new { code = "no_request_permission", message = "You do not have permission to make requests in Seerr." });

                            if (content != null && !JellyseerrPermissionHelper.HasAnyPermission(perms, AdvancedRequestPermissions))
                                content = StripAdvancedRequestOptions(content);
                        }

                        // POST /api/v1/issue — report an issue
                        if (method == HttpMethod.Post && apiPath.StartsWith("/api/v1/issue", StringComparison.OrdinalIgnoreCase))
                        {
                            if (!JellyseerrPermissionHelper.HasAnyPermission(perms,
                                JellyseerrPermission.CREATE_ISSUES | JellyseerrPermission.MANAGE_ISSUES))
                                return StatusCode(403, new { code = "no_issue_permission", message = "You do not have permission to report issues in Seerr." });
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

            // Only Seerr admins may read the override rules (Permission.ADMIN in Seerr 3.x and
            // Jellyseerr 2.x), and Seerr applies them itself when a request is created. The proxy
            // acts as the linked Seerr user, so anyone else has none to read here, not Seerr's 403.
            if (method == HttpMethod.Get
                && string.Equals(apiPath, "/api/v1/overrideRule", StringComparison.OrdinalIgnoreCase)
                && seerrUser != null
                && !JellyseerrPermissionHelper.HasPermission(seerrUser.Permissions, JellyseerrPermission.ADMIN))
            {
                return Content("[]", "application/json");
            }

            // Check server-side response cache for cacheable endpoints.
            // bifurcate cache key. Public discovery
            // endpoints return identical content for all users, so include the
            // user-id in the key only for endpoints whose response actually
            // varies per-user (mediaInfo.requests, watchlist, partial-requests
            // setting, requested-by-me filters, etc).
            bool isCacheable = IsCacheableApiPath(apiPath, method) && !config.JellyseerrDisableCache;
            bool isPublicScope = IsPublicScopeApiPath(apiPath);
            var cacheKey = isPublicScope
                ? $"public:{apiPath}"
                : $"{jellyfinUserId}:{apiPath}";
            // Parental ratings (#581): a restricted user may not request a title
            // above their limit, whichever surface the request came from.
            if (method == HttpMethod.Post
                && apiPath.StartsWith("/api/v1/request", StringComparison.OrdinalIgnoreCase)
                && content != null
                && await IsRequestBodyParentalBlockedAsync(content, jellyfinUserId))
            {
                return ParentalBlockedResult();
            }

            if (isCacheable && SeerrResponses.TryGet(cacheKey, GetResponseCacheTtl, out var cachedContent))
            {
                return await ApplyParentalFilterAsync(cachedContent, apiPath, jellyfinUserId);
            }

            var urls = config.JellyseerrUrls.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
            var httpClient = Helpers.Jellyseerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
            httpClient.Timeout = TimeSpan.FromSeconds(15);

            int lastStatusCode = 502;
            object lastErrorBody = new { error = true, code = "unreachable", message = "Can't reach Seerr right now. Please try again in a moment." };

            foreach (var url in urls)
            {
                var trimmedUrl = url.Trim();
                var requestUri = $"{trimmedUrl.TrimEnd('/')}{apiPath}";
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
                    var userDisplay = ResolveUserDisplay(jellyfinUserId);
                    if (isIssuePolling)
                        LogPollingRequest(userDisplay, requestUri, $"{jellyfinUserId}:{apiPath}");
                    else
                        _logger.Info($"Proxying Seerr request for user {userDisplay} to: {requestUri}");
                }

                try
                {
                    string? json = null;
                    Helpers.Jellyseerr.SeerrError? error = null;
                    var upstreamStatus = 0;
                    // Seerr answers 5xx when its own TMDB call fails, which happens in
                    // bursts (a cold page fires several TMDB calls at once) and clears
                    // within a second. Retry idempotent GETs a couple of times before
                    // reporting the failure, so a page's first load doesn't come up empty.
                    var attempts = method == HttpMethod.Get ? 3 : 1;
                    for (var attempt = 1; attempt <= attempts; attempt++)
                    {
                        using var request = Helpers.Jellyseerr.SeerrHttpHelper.BuildRequest(
                            method, requestUri, config.JellyseerrApiKey, jellyseerrUserId, content);
                        if (content != null && attempt == 1) _logger.Debug($"Request body: {content}");

                        using var response = await httpClient.SendAsync(request, ct);
                        (json, error) = await Helpers.Jellyseerr.SeerrHttpHelper.ReadResponseAsync(response, requestUri, ct);
                        upstreamStatus = (int)response.StatusCode;
                        var transient = error != null && error.HttpStatus >= 500 && error.HttpStatus <= 599
                            && error.Code != Helpers.Jellyseerr.SeerrErrorCode.HtmlResponse
                            && error.Code != Helpers.Jellyseerr.SeerrErrorCode.Cloudflare5xx;
                        if (!transient || attempt == attempts) break;
                        _logger.Debug($"Seerr returned {error!.HttpStatus} for {apiPath}; retrying ({attempt}/{attempts - 1})");
                        await Task.Delay(TimeSpan.FromMilliseconds(400 * attempt), ct);
                    }

                    if (error == null && json != null)
                    {
                        // Seerr answers 202 when a request had nothing left to create (every season
                        // already requested). That is not a success: no request exists afterwards.
                        if (method == HttpMethod.Post
                            && upstreamStatus == 202
                            && apiPath.StartsWith("/api/v1/request", StringComparison.OrdinalIgnoreCase))
                        {
                            return StatusCode(409, new
                            {
                                error = true,
                                code = "nothing_to_request",
                                message = Helpers.Jellyseerr.SeerrHttpHelper.ExtractSeerrMessage(json)
                                    ?? "Everything you selected has already been requested."
                            });
                        }

                        // Cache only verified-JSON 2xx responses. The Content-Type
                        // guard inside ReadResponseAsync prevents HTML challenge
                        // pages from being cached as JSON for 10 min.
                        if (isCacheable)
                        {
                            SeerrResponses.Set(cacheKey, json, GetResponseCacheTtl);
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
                            EvictMovieTvCacheForRequest(content);
                        }
                        return method == HttpMethod.Get
                            ? await ApplyParentalFilterAsync(json, apiPath, jellyfinUserId)
                            : Content(json, "application/json");
                    }

                    _logger.Warning($"Seerr request failed for user {ResolveUserDisplay(jellyfinUserId)} at {trimmedUrl}: code={error!.Code} status={error.HttpStatus} cf-ray={error.CfRay} — {error.Message}");

                    // Map structured error → HTTP status + structured envelope.
                    // The frontend can switch on `code` to display a meaningful
                    // banner instead of "discovery silently disappeared".
                    lastStatusCode = error.Code switch
                    {
                        Helpers.Jellyseerr.SeerrErrorCode.HtmlResponse => 502,
                        Helpers.Jellyseerr.SeerrErrorCode.UpstreamRedirect => 502,
                        Helpers.Jellyseerr.SeerrErrorCode.Cloudflare5xx => 502,
                        Helpers.Jellyseerr.SeerrErrorCode.Unauthorized => 401,
                        Helpers.Jellyseerr.SeerrErrorCode.Forbidden => 403,
                        _ => error.HttpStatus > 0 ? error.HttpStatus : 502,
                    };
                    // admins keep the upstream URL in the response;
                    // non-admins get a sanitised version that strips it.
                    lastErrorBody = IsAdminUser() ? error.ToAdminResponseShape() : error.ToResponseShape();

                    // A write that Seerr answered was seen by Seerr: trying another Seerr URL could
                    // only repeat it (and fail as a duplicate), so report this answer.
                    // Only Seerr's own JSON answers count: an HTML or redirect answer is a proxy in front of Seerr.
                    if (method != HttpMethod.Get
                        && error.Code is Helpers.Jellyseerr.SeerrErrorCode.Forbidden
                            or Helpers.Jellyseerr.SeerrErrorCode.Unauthorized
                            or Helpers.Jellyseerr.SeerrErrorCode.UpstreamError) break;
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
                    _logger.Error($"Failed to connect to Seerr URL for user {ResolveUserDisplay(jellyfinUserId)}: {trimmedUrl}. Error: {ex.Message}");
                    // A write that timed out may still have reached Seerr; only a failure to connect is safe to retry elsewhere.
                    var stopFailover = method != HttpMethod.Get
                        && !(ex is HttpRequestException { HttpRequestError: HttpRequestError.ConnectionError or HttpRequestError.NameResolutionError or HttpRequestError.SecureConnectionError });
                    if (IsAdminUser())
                    {
                        lastErrorBody = new { error = true, code = "unreachable", message = $"Failed to reach {trimmedUrl}: {ex.Message}" };
                    }
                    else
                    {
                        lastErrorBody = new { error = true, code = "unreachable", message = "Can't reach Seerr right now. Please try again in a moment." };
                    }
                    if (stopFailover) break;
                }
            }

            return StatusCode(lastStatusCode, lastErrorBody);
        }

        /// <summary>
        /// Whether Seerr is configured and reachable. Every details page and the
        /// search page ask this; the answer comes from the same 30-second probe
        /// cache the proxy uses, so it costs a Seerr round trip at most twice a
        /// minute rather than once per page.
        /// </summary>
        [HttpGet("jellyseerr/status")]
        [Authorize]
        public async Task<IActionResult> GetJellyseerrStatus()
        {
            return Ok(SeerrStatusResponse(await IsSeerrReachableCached()));
        }

        /// <summary>The <c>jellyseerr/status</c> response body.</summary>
        private static object SeerrStatusResponse(bool active) => new { active };

        private async Task<bool> ProbeJellyseerrStatusAsync()
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.JellyseerrEnabled || string.IsNullOrEmpty(config.JellyseerrApiKey) || string.IsNullOrEmpty(config.JellyseerrUrls))
            {
                return false;
            }

            var urls = config.JellyseerrUrls.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
            var httpClient = Helpers.Jellyseerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
            httpClient.Timeout = TimeSpan.FromSeconds(15);

            foreach (var url in urls)
            {
                var requestUri = $"{url.Trim().TrimEnd('/')}/api/v1/status";
                try
                {
                    using var request = Helpers.Jellyseerr.SeerrHttpHelper.BuildRequest(
                        HttpMethod.Get, requestUri, config.JellyseerrApiKey);
                    using var response = await httpClient.SendAsync(request);
                    var (_, error) = await Helpers.Jellyseerr.SeerrHttpHelper.ReadResponseAsync(response, requestUri);
                    if (error == null)
                    {
                        return true;
                    }
                    _logger.Warning($"Seerr status check failed at {url}: code={error.Code} status={error.HttpStatus} cf-ray={error.CfRay} — {error.Message}");
                }
                catch
                {
                    // Ignore and try next URL
                }
            }

            _logger.Warning("Could not establish a connection with any configured Seerr URL. Status is inactive.");
            return false;
        }

        /// <summary>
        /// Effective Tag Styles for the Jellyfin Web overlays (empty unless the target includes web). <paramref name="preset"/>
        /// is the caller's own preset, honoured only while the admin lets users pick one.
        /// </summary>
        /// <param name="preset">The user's preset id, or null for the admin's.</param>
        /// <returns>The web model of <see cref="TagStyleSet.ToWebModel"/>.</returns>
        [HttpGet("tag-styles")]
        [Authorize]
        public ActionResult GetTagStyles([FromQuery] string? preset = null)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null) return StatusCode(503);
            var set = config.TagStylesEnabled && config.TagStyleTarget is "web" or "both"
                ? TagStyleSet.Parse(config.TagStyleOverrides, config.TagStylePreset).ForUser(preset, config.TagStylesAllowUserPreset)
                : TagStyleSet.Empty;
            return new JsonResult(set.ToWebModel());
        }

        /// <summary>
        /// What the config page's style editor draws from: the shipped default colours, every group's labels and
        /// each preset's palette (resolved to concrete colours, with the WCAG contrast of text over background).
        /// </summary>
        /// <returns>The catalog.</returns>
        [HttpGet("tag-styles/catalog")]
        [Authorize]
        public ActionResult GetTagStyleCatalog()
        {
            // Shipped labels and palettes contain no user or administrator configuration.
            static object Web(TagColors c) => new { background = c.Background, border = c.Border, color = c.Text };
            var groups = TagStyleKeys.Groups.ToDictionary(
                g => g,
                g => TagStyleCatalog.Labels(g).Select(l => new { key = l.Key, name = l.Name }).ToList(),
                StringComparer.Ordinal);
            // Custom labels are the administrator's (the editor reads them from the rules table):
            // every custom chip takes the "custom:*" palette colours.
            var palettes = TagStyleKeys.Presets.ToDictionary(
                p => p,
                p => TagStyleKeys.Groups
                    .SelectMany(g => TagStyleCatalog.Labels(g).Select(l => (Key: g + ":" + l.Key, Colors: TagStylePalettes.Concrete(p, g, l.Key))))
                    .Append((Key: TagStyleKeys.Custom + ":" + TagStyleKeys.AnyLabel, Colors: TagStylePalettes.Concrete(p, TagStyleKeys.Custom, TagStyleKeys.AnyLabel)))
                    .ToDictionary(e => e.Key, e => Web(e.Colors), StringComparer.Ordinal),
                StringComparer.Ordinal);
            return new JsonResult(new
            {
                quality = TagStyleCatalog.Quality.Select(q => new { label = q.Label, background = q.Background, color = q.Text }),
                age = TagStyleCatalog.AgeGroups.Select(g => new { id = g.Id, background = g.Background, border = g.Border, color = g.Text, ratings = g.Ratings, sample = g.Sample }),
                presets = TagStyleKeys.Presets,
                groups,
                palettes,
                // The Poster preset's colours depend on each artwork: the editor's contrast badge shows the worst
                // case its normalisation band allows, and its preview the example artwork's colours (palettes.poster).
                poster = new { worstContrast = Math.Round(PosterColour.WorstCaseContrast, 2), example = Web(PosterColour.Example) },
                // The glyph each genre label's tile shows (Other: the default one).
                genreIcons = TagStyleCatalog.Labels(TagStyleKeys.Genre).ToDictionary(l => l.Key, l => TagStyleCatalog.GenreIcon(l.Key), StringComparer.Ordinal),
            });
        }

        [HttpGet("jellyseerr/validate")]
        [Authorize]
        public async Task<IActionResult> ValidateJellyseerr([FromQuery] string url, [FromHeader(Name = "X-Arr-ApiKey")] string apiKey)
        {
            if (!IsAdminUser())
            {
                return Forbid();
            }

            if (string.IsNullOrWhiteSpace(url) || string.IsNullOrWhiteSpace(apiKey))
                return BadRequest(new { ok = false, message = "Missing url or apiKey" });

            if (!IsAllowedUrl(url))
                return BadRequest(new { ok = false, message = "Invalid URL" });

            var http = Helpers.Jellyseerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
            http.Timeout = TimeSpan.FromSeconds(10);

            // Use the SeerrHttpHelper so the admin gets the same typed errors
            // (HtmlResponse / Cloudflare5xx / UpstreamRedirect / Unauthorized)
            // as runtime fetches — Round-3 found that the validate path
            // returned a generic "Status check failed" for HTML challenge
            // pages, which is the most-confusing first-setup error.
            var requestUri = $"{url.TrimEnd('/')}/api/v1/user";
            try
            {
                using var request = Helpers.Jellyseerr.SeerrHttpHelper.BuildRequest(
                    HttpMethod.Get, requestUri, apiKey);
                using var resp = await http.SendAsync(request);
                var (_, error) = await Helpers.Jellyseerr.SeerrHttpHelper.ReadResponseAsync(resp, requestUri);
                if (error == null) return Ok(new { ok = true });

                _logger.Warning($"Seerr validate failed for {url}: code={error.Code} status={error.HttpStatus} cf-ray={error.CfRay} — {error.Message}");
                int httpCode = error.Code switch
                {
                    Helpers.Jellyseerr.SeerrErrorCode.HtmlResponse => 502,
                    Helpers.Jellyseerr.SeerrErrorCode.UpstreamRedirect => 502,
                    Helpers.Jellyseerr.SeerrErrorCode.Cloudflare5xx => 502,
                    _ => error.HttpStatus > 0 ? error.HttpStatus : 502,
                };
                return StatusCode(httpCode, new
                {
                    ok = false,
                    code = error.Code.ToString(),
                    cfRay = error.CfRay,
                    message = error.Message
                });
            }
            catch (Exception ex)
            {
                _logger.Warning($"Seerr validate failed for {url}: {ex.Message}");
                return StatusCode(502, new
                {
                    ok = false,
                    code = "Unreachable",
                    message = $"Unable to reach Jellyseerr at {url}: {ex.Message}"
                });
            }
        }

        // Manually trigger Seerr's recently-added library scan against a single URL.
        // Used by the admin "Trigger scan now" button so the test runs against the
        // values currently in the form (which may not be saved yet), exactly like
        // the validate endpoint above.
        [HttpPost("jellyseerr/trigger-recently-added-scan")]
        [Authorize]
        public async Task<IActionResult> TriggerJellyseerrRecentlyAddedScan([FromQuery] string url, [FromHeader(Name = "X-Arr-ApiKey")] string apiKey)
        {
            if (!IsAdminUser())
            {
                return Forbid();
            }

            if (string.IsNullOrWhiteSpace(url) || string.IsNullOrWhiteSpace(apiKey))
                return BadRequest(new { ok = false, message = "Missing url or apiKey" });

            if (!IsAllowedUrl(url))
                return BadRequest(new { ok = false, message = "Invalid URL" });

            var http = Helpers.Jellyseerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
            http.Timeout = TimeSpan.FromSeconds(15);

            // route via SeerrHttpHelper so a Cloudflare/forward-auth
            // 200+HTML response no longer falsely reports `ok=true` to admins.
            var requestUri = $"{url.TrimEnd('/')}/api/v1/settings/jobs/jellyfin-recently-added-scan/run";
            try
            {
                using var request = Helpers.Jellyseerr.SeerrHttpHelper.BuildRequest(
                    HttpMethod.Post, requestUri, apiKey, bodyJson: "{}");
                using var resp = await http.SendAsync(request);
                var (_, error) = await Helpers.Jellyseerr.SeerrHttpHelper.ReadResponseAsync(resp, requestUri);
                if (error == null)
                {
                    _logger.Info($"[SeerrScan] Manually triggered Seerr recently-added scan via admin button — {url}");
                    return Ok(new { ok = true });
                }

                _logger.Warning($"[SeerrScan] Manual trigger failed for {url}: code={error.Code} status={error.HttpStatus} cf-ray={error.CfRay} — {error.Message}");
                int httpCode = error.Code switch
                {
                    Helpers.Jellyseerr.SeerrErrorCode.HtmlResponse => 502,
                    Helpers.Jellyseerr.SeerrErrorCode.UpstreamRedirect => 502,
                    Helpers.Jellyseerr.SeerrErrorCode.Cloudflare5xx => 502,
                    _ => error.HttpStatus > 0 ? error.HttpStatus : 502,
                };
                return StatusCode(httpCode, new
                {
                    ok = false,
                    code = error.Code.ToString(),
                    cfRay = error.CfRay,
                    message = error.Message
                });
            }
            catch (Exception ex)
            {
                _logger.Warning($"[SeerrScan] Manual trigger threw for {url}: {ex.Message}");
                return StatusCode(502, new
                {
                    ok = false,
                    code = "Unreachable",
                    message = $"Unable to reach Seerr: {ex.Message}"
                });
            }
        }

        [HttpGet("jellyseerr/user-status")]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Authorize]
        public async Task<IActionResult> GetJellyseerrUserStatus()
        {
            // report a typed `reason` so the frontend can display
            // a meaningful banner instead of silently hiding discovery sections.
            // Possible reasons: disabled, no_user, blocked, unlinked, unreachable.
            var config = JellyfinEnhanced.Instance?.Configuration;
            var jellyfinUserId = UserHelper.GetCurrentUserId(User)?.ToString();
            var withoutLookup = TryBuildSeerrUserStatusWithoutLookup(config, jellyfinUserId, IsAdminUser());
            if (withoutLookup != null)
            {
                return Ok(withoutLookup);
            }

            // Only reached with Seerr configured, a signed-in user that is not
            // blocked, and no cached Seerr user id (or, for a non-admin, no
            // cached Seerr user to read canRequestAdvanced from).
            // GetSeerrUserId uses the user ID cache (30-min TTL).
            // A successful user lookup implicitly proves Seerr is reachable.
            var jellyseerrUserId = await GetJellyseerrUserId(jellyfinUserId!);
            if (!string.IsNullOrEmpty(jellyseerrUserId))
            {
                var seerrUser = await GetJellyseerrUser(jellyfinUserId!);
                return Ok(LinkedSeerrUserStatus(jellyseerrUserId, CanRequestAdvanced(IsAdminUser(), seerrUser), seerrUser));
            }

            // User not found — could be server unreachable, HTML challenge from
            // proxy, or user genuinely not linked. Probe /status to distinguish
            // "unreachable" from "unlinked".
            var statusResult = await GetJellyseerrStatus() as OkObjectResult;
            bool active = false;
            if (statusResult?.Value is not null)
            {
                var json = System.Text.Json.JsonSerializer.Serialize(statusResult.Value);
                using var doc = JsonDocument.Parse(json);
                if (doc.RootElement.TryGetProperty("active", out var a))
                    active = a.GetBoolean();
            }
            return Ok(new
            {
                active,
                userFound = false,
                reason = active ? "unlinked" : "unreachable"
            });
        }

        /// <summary>
        /// The <c>jellyseerr/user-status</c> answer when it needs no Seerr round trip:
        /// Seerr not configured, no signed-in user, the user blocked from import, or
        /// the user's Seerr id already in the user-id cache (and, for a non-admin,
        /// their Seerr user in the user cache, for canRequestAdvanced). Null when
        /// the full lookup is required. Shared by the endpoint and the bootstrap payload so
        /// both return the same object.
        /// </summary>
        private static object? TryBuildSeerrUserStatusWithoutLookup(Configuration.PluginConfiguration? config, string? jellyfinUserId, bool isAdmin)
        {
            if (config == null || !config.JellyseerrEnabled ||
                string.IsNullOrEmpty(config.JellyseerrApiKey) ||
                string.IsNullOrEmpty(config.JellyseerrUrls))
            {
                return new { active = false, userFound = false, reason = "disabled" };
            }

            if (string.IsNullOrEmpty(jellyfinUserId))
            {
                return new { active = false, userFound = false, reason = "no_user" };
            }

            if (IsJellyseerrImportBlocked(jellyfinUserId, config))
            {
                return new { active = true, userFound = false, reason = "blocked" };
            }

            var cachedId = TryGetCachedJellyseerrUserId(jellyfinUserId);
            if (cachedId == null) return null;

            // canRequestAdvanced: an admin always may; anyone else needs their
            // Seerr user (permissions), which must already be in the user cache
            // for this answer to need no Seerr round trip.
            var haveUser = TryGetCachedJellyseerrUser(jellyfinUserId, out var seerrUser);
            if (isAdmin) return LinkedSeerrUserStatus(cachedId, true, haveUser ? seerrUser : null);
            return haveUser
                ? LinkedSeerrUserStatus(cachedId, CanRequestAdvanced(false, seerrUser), seerrUser)
                : null;
        }

        /// <summary>The <c>jellyseerr/user-status</c> answer for a linked user.</summary>
        private static object LinkedSeerrUserStatus(string jellyseerrUserId, bool canRequestAdvanced, JellyseerrUser? seerrUser)
            => new { active = true, userFound = true, jellyseerrUserId = jellyseerrUserId, reason = "linked", canRequestAdvanced, canSetRequestUser = CanSetRequestUser(seerrUser), autoApprove = AutoApproveFor(seerrUser) };

        /// <summary>
        /// Whether Seerr lets this user request on behalf of another one: it refuses any request that names a
        /// user unless the caller has both MANAGE_USERS and MANAGE_REQUESTS (administrators have everything).
        /// Null when the Seerr user is not known, so nothing is claimed.
        /// </summary>
        private static bool? CanSetRequestUser(JellyseerrUser? user)
        {
            if (user == null) return null;
            bool Has(JellyseerrPermission p) => JellyseerrPermissionHelper.HasPermission(user.Permissions, p);
            return Has(JellyseerrPermission.ADMIN) || (Has(JellyseerrPermission.MANAGE_USERS) && Has(JellyseerrPermission.MANAGE_REQUESTS));
        }

        /// <summary>
        /// Which of the user's requests Seerr approves without a manager, by the same permissions its request dialog reads
        /// (managers and administrators included). Null when the Seerr user is not known, so nothing is claimed.
        /// </summary>
        private static object? AutoApproveFor(JellyseerrUser? user)
        {
            if (user == null) return null;
            bool Has(JellyseerrPermission p) => JellyseerrPermissionHelper.HasAnyPermission(user.Permissions, JellyseerrPermission.ADMIN | JellyseerrPermission.MANAGE_REQUESTS | p);
            return new
            {
                movie = Has(JellyseerrPermission.AUTO_APPROVE | JellyseerrPermission.AUTO_APPROVE_MOVIE),
                tv = Has(JellyseerrPermission.AUTO_APPROVE | JellyseerrPermission.AUTO_APPROVE_TV),
                movie4k = Has(JellyseerrPermission.AUTO_APPROVE_4K | JellyseerrPermission.AUTO_APPROVE_4K_MOVIE),
                tv4k = Has(JellyseerrPermission.AUTO_APPROVE_4K | JellyseerrPermission.AUTO_APPROVE_4K_TV)
            };
        }

        /// <summary>
        /// Whether the request modals may offer the advanced options (server,
        /// quality profile, root folder): Jellyfin admins always, anyone else
        /// with an advanced-request permission in Seerr.
        /// </summary>
        private static bool CanRequestAdvanced(bool isAdmin, JellyseerrUser? seerrUser)
            => isAdmin
                || (seerrUser != null && JellyseerrPermissionHelper.HasAnyPermission(seerrUser.Permissions, AdvancedRequestPermissions));

        /// <summary>
        /// The Seerr user GetJellyseerrUser would answer from its cache (an
        /// unexpired entry, positive or negative, cache not disabled), without
        /// contacting Seerr; false when it would have to look the user up.
        /// </summary>
        private static bool TryGetCachedJellyseerrUser(string jellyfinUserId, out JellyseerrUser? user)
        {
            user = null;
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || config.JellyseerrDisableCache)
            {
                return false;
            }

            lock (_userCacheLock)
            {
                if (_userCache.TryGetValue(jellyfinUserId, out var cached))
                {
                    var ttl = cached.User == null ? TimeSpan.FromSeconds(60) : GetUserIdCacheTtl();
                    if (DateTime.UtcNow - cached.CachedAt < ttl)
                    {
                        user = cached.User;
                        return true;
                    }
                }
            }

            return false;
        }

        [HttpGet("jellyseerr/permission-audit")]
        [Authorize]
        public async Task<IActionResult> GetPermissionAudit()
        {
            if (!IsAdminUser()) return Forbid();

            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.JellyseerrEnabled ||
                string.IsNullOrEmpty(config.JellyseerrApiKey) ||
                string.IsNullOrEmpty(config.JellyseerrUrls))
                return StatusCode(503, "Seerr integration is not configured or enabled.");

            var jellyfinUsers = _userManager.GetUsers()
                .GroupBy(u => u.Id)
                .Select(g => g.First())
                .ToList();
            var results = new List<object>();
            // Each Seerr URL's user list is downloaded once for the whole audit, when the
            // first user not found at an earlier URL needs it; a failed download or an unusual
            // answer is tried again by the next user, as when every user downloaded the list.
            var userLists = new Dictionary<string, SeerrUserList>(StringComparer.Ordinal);

            foreach (var jfUser in jellyfinUsers)
            {
                var userId = jfUser.Id.ToString("N");
                // allowAutoImport: false — audit must be read-only and must not
                // create Seerr users as a side effect.
                var seerrUser = await GetJellyseerrUser(userId, bypassCache: true, allowAutoImport: false, userLists: userLists);

                if (seerrUser == null)
                {
                    // Null has 5 distinct causes: user genuinely unlinked, blocked
                    // by JE config, every Seerr URL HTTP-failed, every URL threw,
                    // or JSON shape mismatch. The UI renders them all as "Not
                    // linked", which misleads admins during transient Seerr
                    // outages. Leave a breadcrumb in the server log so the cause
                    // can be correlated with the preceding WARN/ERROR lines
                    // that GetJellyseerrUser already emits.
                    _logger.Info($"[audit] user {jfUser.Username} ({userId}): GetJellyseerrUser returned null — see preceding log lines for cause");
                    results.Add(new
                    {
                        jellyfinUsername = jfUser.Username,
                        jellyfinUserId   = userId,
                        linked           = false,
                        permissions      = (int?)null,
                        issues           = new[] { "Not linked to a Seerr account" }
                    });
                    continue;
                }

                var perms = seerrUser.Permissions;
                bool isAdmin = JellyseerrPermissionHelper.HasPermission(perms, JellyseerrPermission.ADMIN);

                // Admins inherit all permissions — nothing to flag
                if (isAdmin)
                {
                    results.Add(new
                    {
                        jellyfinUsername = jfUser.Username,
                        jellyfinUserId   = userId,
                        linked           = true,
                        permissions      = (int)perms,
                        issues           = Array.Empty<string>()
                    });
                    continue;
                }

                var issues = new List<string>();

                // Search & request
                if (!JellyseerrPermissionHelper.HasAnyPermission(perms,
                    JellyseerrPermission.REQUEST | JellyseerrPermission.REQUEST_MOVIE | JellyseerrPermission.REQUEST_TV))
                    issues.Add("Cannot make requests (missing REQUEST / REQUEST_MOVIE / REQUEST_TV)");

                // 4K movie requests (only relevant if plugin has 4K enabled)
                if (config.JellyseerrEnable4KRequests &&
                    !JellyseerrPermissionHelper.HasAnyPermission(perms,
                        JellyseerrPermission.REQUEST_4K | JellyseerrPermission.REQUEST_4K_MOVIE))
                    issues.Add("Cannot request 4K movies (missing REQUEST_4K / REQUEST_4K_MOVIE)");

                // 4K TV requests
                if (config.JellyseerrEnable4KTvRequests &&
                    !JellyseerrPermissionHelper.HasAnyPermission(perms,
                        JellyseerrPermission.REQUEST_4K | JellyseerrPermission.REQUEST_4K_TV))
                    issues.Add("Cannot request 4K TV (missing REQUEST_4K / REQUEST_4K_TV)");

                // Advanced request options — only relevant if user can already make requests
                if (config.JellyseerrShowAdvanced)
                {
                    bool canRequest = JellyseerrPermissionHelper.HasAnyPermission(perms,
                        JellyseerrPermission.REQUEST | JellyseerrPermission.REQUEST_MOVIE | JellyseerrPermission.REQUEST_TV);
                    if (canRequest && !JellyseerrPermissionHelper.HasPermission(perms, JellyseerrPermission.REQUEST_ADVANCED))
                        issues.Add("Advanced request options are hidden for this user (missing REQUEST_ADVANCED)");
                }

                // Requests page / view — without REQUEST_VIEW they only see their own requests
                if (config.DownloadsPageEnabled &&
                    !JellyseerrPermissionHelper.HasAnyPermission(perms,
                        JellyseerrPermission.REQUEST_VIEW | JellyseerrPermission.MANAGE_REQUESTS))
                    issues.Add("Can only see own requests on Requests page (missing REQUEST_VIEW / MANAGE_REQUESTS) (Can be ignored if on purpose)");

                // Report issues — MANAGE_ISSUES implies CREATE_ISSUES
                if (config.JellyseerrShowReportButton &&
                    !JellyseerrPermissionHelper.HasAnyPermission(perms,
                        JellyseerrPermission.CREATE_ISSUES | JellyseerrPermission.MANAGE_ISSUES))
                    issues.Add("Cannot report issues (missing CREATE_ISSUES or MANAGE_ISSUES)");

                // View issues indicator — MANAGE_ISSUES implies VIEW_ISSUES
                if (config.JellyseerrShowIssueIndicator &&
                    !JellyseerrPermissionHelper.HasAnyPermission(perms,
                        JellyseerrPermission.VIEW_ISSUES | JellyseerrPermission.MANAGE_ISSUES))
                    issues.Add("Cannot view issues from others or count indicator (missing VIEW_ISSUES or MANAGE_ISSUES)");


                results.Add(new
                {
                    jellyfinUsername = jfUser.Username,
                    jellyfinUserId   = userId,
                    linked           = true,
                    permissions      = (int)perms,
                    issues
                });
            }

            return Ok(results);
        }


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
            return ProxyJellyseerrRequest("/api/v1/service/radarr", HttpMethod.Get);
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
        [Authorize]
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

            var jellyseerrUrl = config.JellyseerrUrls
                .Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)
                .FirstOrDefault()?.Trim();
            if (string.IsNullOrEmpty(jellyseerrUrl))
            {
                return StatusCode(503, new { error = "No valid Seerr URL configured." });
            }

            var httpClient = Helpers.Jellyseerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
            var requestUri = $"{jellyseerrUrl.TrimEnd('/')}/api/v1/settings/{type}";
            using var request = Helpers.Jellyseerr.SeerrHttpHelper.BuildRequest(HttpMethod.Get, requestUri, config.JellyseerrApiKey);
            using var response = await httpClient.SendAsync(request);
            var (json, error) = await Helpers.Jellyseerr.SeerrHttpHelper.ReadResponseAsync(response, requestUri);

            if (error != null)
            {
                _logger.Warning($"[Seerr Arr Settings Import] Failed to fetch {type} settings from Seerr: code={error.Code} status={error.HttpStatus} cf-ray={error.CfRay} {error.Message}");
                // Seerr's /settings subrouter 403s a non-admin key, which is
                // by far the most common failure here, worth its own message
                // rather than the generic "could not reach Seerr" one.
                if (error.HttpStatus == 403)
                {
                    return StatusCode(403, new { error = "Seerr rejected this request. The configured Seerr API key needs Administrator permission to read Radarr/Sonarr settings." });
                }
                return StatusCode(error.HttpStatus > 0 ? error.HttpStatus : 502, error.ToResponseShape());
            }

            // Pass through Seerr's own array shape unmodified; the frontend
            // reads the fields it needs (name, hostname, port, apiKey,
            // useSsl, baseUrl, is4k) rather than us re-serializing here.
            return Content(json ?? "[]", "application/json");
        }

        /// <summary>
        /// Whether this build supports the running Jellyfin, and whether the plugin file was replaced.
        /// Exposes build/host compatibility for administrator diagnostics.
        /// </summary>
        [HttpGet("host-compat")]
        [Authorize]
        public ActionResult GetHostCompatibility()
        {
            if (!IsAdminUser())
            {
                return Forbid();
            }

            var isStale = _hostCompatibility.IsStale;
            return new JsonResult(new
            {
                builtFor = Services.HostCompatibilityService.BuiltFor,
                hostVersion = _hostCompatibility.HostVersionString,
                pluginVersion = JellyfinEnhanced.Instance?.Version.ToString(),
                unsupported = _hostCompatibility.IsHostUnsupported,
                stale = isStale,
                message = _hostCompatibility.GetCompatibilityMessage(isStale)
            });
        }

        // Admin-only. Backs the "Import from Seerr" picker's URL-mapping pre-fill --
        // both values come from Jellyfin's own server-side network detection rather
        // than guessing from the admin's current browser origin: external from
        // Dashboard -> Networking -> Advanced "Published server URIs" ("external"/
        // "all" override), internal from Jellyfin's own detected LAN bind address.
        // Either may be null if not configured/detectable; the frontend falls back
        // to an editable guess in that case.
        [HttpGet("jellyfin-urls")]
        [Authorize]
        public ActionResult GetJellyfinNetworkUrls()
        {
            if (!IsAdminUser())
            {
                return Forbid();
            }

            return new JsonResult(new { externalUrl = GetJellyfinExternalUrl(), internalUrl = GetJellyfinInternalUrl() });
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
                    var userId = UserHelper.GetCurrentUserId(User);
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
                _logger.Warning($"Spoiler Guard auto-on-request hook threw {ex.GetType().Name}: {ex.Message}");
            }

            return result;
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
                if (!Services.SpoilerAutoEnableFilter.AllowsType(JellyfinEnhanced.Instance?.Configuration, mediaType == "tv")) return;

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
                var summary = AddSpoilerBlurPendingInternal(userId, jUser, mediaType, canonicalTmdb, displayName: null);
                if (summary.WroteSomething)
                {
                    _logger.Info($"Spoiler Guard auto-on-request {summary.Promoted} for {mediaType}:{canonicalTmdb} by {FormatUserDisplay(jUser, userId.ToString("N"))}");
                }
            }
            catch (Exception ex)
            {
                _logger.Warning($"Spoiler Guard auto-on-request task threw {ex.GetType().Name}: {ex.Message}");
            }
        }

        [HttpGet("jellyseerr/request")]
        [Authorize]
        public Task<IActionResult> GetJellyseerrRequests([FromQuery] int take = 500, [FromQuery] int skip = 0, [FromQuery] string filter = "all")
        {
            // Escaped, so a filter value cannot add query parameters of its own to the Seerr call.
            return ProxyJellyseerrRequest($"/api/v1/request?take={take}&skip={skip}&filter={Uri.EscapeDataString(filter ?? string.Empty)}", HttpMethod.Get);
        }

        // Returns the user's Seerr quota with a nextResetAt added per side.
        [HttpGet("jellyseerr/quota")]
        [Authorize]
        public async Task<IActionResult> GetJellyseerrQuota()
        {
            var jellyfinUserId = UserHelper.GetCurrentUserId(User)?.ToString() ?? "";
            var seerrUserId = await GetJellyseerrUserId(jellyfinUserId);
            var quotaResult = await ProxyJellyseerrRequest($"/api/v1/user/{seerrUserId}/quota", HttpMethod.Get);

            // Reset-time enrichment is best-effort — fall back to the un-enriched
            // result on any failure (malformed body, Seerr admin shape, etc).
            if (quotaResult is ContentResult cr && cr.StatusCode is null or 200)
            {
                try
                {
                    var quota = JObject.Parse(cr.Content ?? "{}");
                    await EnrichQuotaWithResetAsync(quota, seerrUserId!, JellyfinEnhanced.Instance!.Configuration);
                    return Content(quota.ToString(Newtonsoft.Json.Formatting.None), "application/json");
                }
                catch (Exception ex)
                {
                    _logger.Warning($"Quota enrichment skipped ({ex.GetType().Name}): {ex.Message}");
                }
            }

            return quotaResult;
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

            var urls = config.JellyseerrUrls.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
            var httpClient = Helpers.Jellyseerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
            httpClient.Timeout = TimeSpan.FromSeconds(8);

            // Iterate URLs for multi-instance failover, matching ProxyJellyseerrRequest.
            foreach (var rawUrl in urls)
            {
                var trimmedUrl = rawUrl.Trim().TrimEnd('/');
                try
                {
                    // sortDirection=asc returns oldest first; take=20 gives a margin for declined.
                    var requestUri = $"{trimmedUrl}/api/v1/request" +
                                     $"?take=20&skip=0&sortDirection=asc&requestedBy={seerrUserId}&mediaType={mediaType}";

                    using var request = Helpers.Jellyseerr.SeerrHttpHelper.BuildRequest(
                        HttpMethod.Get, requestUri, config.JellyseerrApiKey, seerrUserId);
                    using var response = await httpClient.SendAsync(request);
                    var (content, error) = await Helpers.Jellyseerr.SeerrHttpHelper.ReadResponseAsync(response, requestUri);
                    if (error != null)
                    {
                        _logger.Debug($"ComputeNextResetAsync({mediaType}) on {trimmedUrl} failed: code={error.Code} status={error.HttpStatus} cf-ray={error.CfRay}");
                        continue;
                    }

                    using var doc = JsonDocument.Parse(content!);
                    if (!doc.RootElement.TryGetProperty("results", out var results) || results.ValueKind != JsonValueKind.Array)
                    {
                        continue;
                    }

                    // Quota excludes DECLINED (status==3), so we do too.
                    var windowStart = DateTime.UtcNow.AddDays(-days);
                    DateTime? oldestCreatedAt = null;
                    foreach (var req in results.EnumerateArray())
                    {
                        if (req.TryGetProperty("status", out var statusEl) &&
                            statusEl.ValueKind == JsonValueKind.Number &&
                            statusEl.GetInt32() == 3)
                        {
                            continue;
                        }

                        if (!req.TryGetProperty("createdAt", out var createdEl) ||
                            createdEl.ValueKind != JsonValueKind.String)
                        {
                            continue;
                        }

                        if (!DateTime.TryParse(createdEl.GetString(), System.Globalization.CultureInfo.InvariantCulture,
                            System.Globalization.DateTimeStyles.RoundtripKind, out var createdAt))
                        {
                            continue;
                        }

                        var createdAtUtc = createdAt.ToUniversalTime();
                        if (createdAtUtc < windowStart) continue;

                        if (oldestCreatedAt == null || createdAtUtc < oldestCreatedAt.Value)
                        {
                            oldestCreatedAt = createdAtUtc;
                        }
                    }

                    return oldestCreatedAt?.AddDays(days);
                }
                catch (Exception ex)
                {
                    _logger.Warning($"ComputeNextResetAsync({mediaType}) on {trimmedUrl} failed ({ex.GetType().Name}): {ex.Message}");
                }
            }

            return null;
        }

        /// <summary>
        /// The streaming region Seerr itself shows watch providers for: the caller's
        /// own Seerr "Streaming Region" when set, otherwise Seerr's global one, otherwise
        /// US (what Seerr itself falls back to). Null only when Seerr can't be read.
        /// Response: { "region": "IN" | null, "source": "user" | "seerr" | "default" | null }.
        /// </summary>
        [HttpGet("jellyseerr/streaming-region")]
        [Authorize]
        public async Task<IActionResult> GetSeerrStreamingRegion()
        {
            Response.Headers["Cache-Control"] = "no-store";
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.JellyseerrEnabled || string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
            {
                return StatusCode(503, "Seerr integration is not configured or enabled.");
            }

            var callerId = UserHelper.GetCurrentUserId(User)?.ToString();
            if (string.IsNullOrEmpty(callerId))
            {
                return Forbid();
            }

            var seerrUser = await GetJellyseerrUser(callerId);
            var aborted = HttpContext.RequestAborted;
            try
            {
                var httpClient = Helpers.Jellyseerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
                var (region, source) = await ReadSeerrStreamingRegionAsync(config, httpClient, seerrUser?.Id, aborted).ConfigureAwait(false);
                return Ok(new { region, source });
            }
            catch (OperationCanceledException) when (aborted.IsCancellationRequested)
            {
                return StatusCode(499);
            }
        }

        /// <summary>
        /// The user's Seerr "Streaming Region": their own, else Seerr's global one, else US (what Seerr
        /// itself falls back to). Both values are null when no configured Seerr URL can be read.
        /// </summary>
        private async Task<(string? Region, string? Source)> ReadSeerrStreamingRegionAsync(
            Configuration.PluginConfiguration config, HttpClient httpClient, int? seerrUserId, CancellationToken aborted)
        {
            // (reachable, region): region is null when Seerr answered but has none set.
            async Task<(bool Ok, string? Region)> ReadRegionAsync(string baseUrl, string path)
            {
                var requestUri = $"{baseUrl.TrimEnd('/')}{path}";
                using var request = Helpers.Jellyseerr.SeerrHttpHelper.BuildRequest(HttpMethod.Get, requestUri, config.JellyseerrApiKey);
                using var response = await httpClient.SendAsync(request, aborted).ConfigureAwait(false);
                var (body, error) = await Helpers.Jellyseerr.SeerrHttpHelper.ReadResponseAsync(response, requestUri);
                if (error != null || body == null)
                {
                    return (false, null);
                }

                using var doc = JsonDocument.Parse(body);
                if (doc.RootElement.ValueKind == JsonValueKind.Object
                    && doc.RootElement.TryGetProperty("streamingRegion", out var el) && el.ValueKind == JsonValueKind.String)
                {
                    var code = el.GetString()?.Trim().ToUpperInvariant();
                    return (true, Services.WatchProvidersBatch.IsValidRegion(code) ? code : null);
                }

                return (true, null);
            }

            foreach (var url in config.JellyseerrUrls.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries))
            {
                try
                {
                    var trimmed = url.Trim();
                    if (seerrUserId != null)
                    {
                        var own = await ReadRegionAsync(trimmed, $"/api/v1/user/{seerrUserId}/settings/main").ConfigureAwait(false);
                        if (own.Region != null)
                        {
                            return (own.Region, "user");
                        }
                    }

                    var global = await ReadRegionAsync(trimmed, "/api/v1/settings/main").ConfigureAwait(false);
                    if (!global.Ok)
                    {
                        continue;
                    }

                    // Seerr itself shows US when neither the user nor the server sets one.
                    return global.Region != null ? (global.Region, "seerr") : ("US", "default");
                }
                catch (Exception ex) when (!aborted.IsCancellationRequested)
                {
                    _logger.Warning($"Could not read the Seerr streaming region from a Seerr URL: {ex.Message}");
                }
            }

            return (null, null);
        }

        /// <summary>
        /// The country whose release dates the user sees, in the same order as their streaming providers
        /// (and releaseRegion in features-release-dates.js): their Seerr streaming region when the admin
        /// follows it, else the country they picked in Elsewhere, else the admin's DEFAULT_REGION.
        /// </summary>
        private async Task<string> ResolveReleaseRegionAsync(
            Configuration.PluginConfiguration config, HttpClient httpClient, string jellyfinUserId, int seerrUserId)
        {
            if (config.ElsewhereUseSeerrRegion && config.JellyseerrEnabled)
            {
                var (seerrRegion, _) = await ReadSeerrStreamingRegionAsync(config, httpClient, seerrUserId, HttpContext.RequestAborted).ConfigureAwait(false);
                if (seerrRegion != null)
                {
                    return seerrRegion;
                }
            }

            var picked = _userConfigurationManager.GetUserConfiguration<ElsewhereSettings>(jellyfinUserId, "elsewhere.json")
                .Region?.Trim().ToUpperInvariant();
            return Services.WatchProvidersBatch.IsValidRegion(picked) ? picked! : Services.WatchProvidersBatch.DefaultRegion(config.DEFAULT_REGION);
        }

        [HttpGet("jellyseerr/tv/{tmdbId}")]
        [Authorize]
        public Task<IActionResult> GetTvShow(int tmdbId)
        {
            return ProxyJellyseerrRequest($"/api/v1/tv/{tmdbId}", HttpMethod.Get);
        }

        [HttpGet("jellyseerr/tv/{tmdbId}/season/{seasonNumber}")]
        [Authorize]
        public Task<IActionResult> GetTvSeason(int tmdbId, int seasonNumber)
        {
            return ProxyJellyseerrRequest($"/api/v1/tv/{tmdbId}/season/{seasonNumber}", HttpMethod.Get);
        }

        [HttpGet("jellyseerr/movie/{tmdbId}")]
        [Authorize]
        public Task<IActionResult> GetMovie(int tmdbId)
        {
            return ProxyJellyseerrRequest($"/api/v1/movie/{tmdbId}", HttpMethod.Get);
        }

        /// <summary>
        /// Batched collection lookup for the Seerr search row: the collection each
        /// movie of one rendered batch of results belongs to, in one request
        /// instead of a proxied Seerr movie detail per movie plus a TMDB movie
        /// detail for each one Seerr names no collection for. Same sources, order
        /// and gating as those per-movie calls: the caller's Seerr movie detail
        /// through ProxyJellyseerrRequest (its response cache, Seerr user and
        /// permission checks, parental gate) first; TMDB's movie detail through
        /// TmdbResponseCache, with the passthrough's parental gate, only when
        /// Seerr's detail has no collection and a TMDB key is configured.
        /// ids: comma-separated TMDB movie ids (distinct, max 100).
        /// Response: { "results": { "603": { id, name, posterPath, backdropPath } | null } }
        /// where null means no collection; an id whose lookup failed or was
        /// refused to this caller is left out, so the client asks again later.
        /// </summary>
        [HttpGet("jellyseerr/movie-collections")]
        [Authorize]
        public async Task<IActionResult> GetMovieCollectionsBatch([FromQuery] string? ids)
        {
            // Per-user body (Seerr user, parental gating): never kept by the browser.
            Response.Headers["Cache-Control"] = "no-store";

            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.JellyseerrEnabled || string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
            {
                return StatusCode(503, "Seerr integration is not configured or enabled.");
            }

            if (!Services.MovieCollectionsBatch.TryParseIds(ids, out var requested, out var idsError))
            {
                return BadRequest(idsError);
            }

            var callerId = UserHelper.GetCurrentUserId(User)?.ToString();
            if (string.IsNullOrEmpty(callerId))
            {
                return Forbid();
            }

            var results = new ConcurrentDictionary<int, Services.MovieCollectionsBatch.Collection?>();

            // Resolve the caller's Seerr user once, so the per-movie proxy calls
            // below read it from the cache instead of all looking it up cold at
            // the same time. Without one (unlinked, blocked, Seerr unreachable)
            // every per-movie call fails, so every id stays unknown.
            if (await GetJellyseerrUser(callerId) == null)
            {
                return Content(Services.MovieCollectionsBatch.Serialize(requested, results), "application/json");
            }

            var tmdbKey = config.TMDB_API_KEY;
            // The client's TmdbEnabled flag (GetPublicConfig) gated the TMDB fallback.
            var tmdbEnabled = !string.IsNullOrWhiteSpace(tmdbKey);
            var aborted = HttpContext.RequestAborted;
            // As many Seerr detail calls at once as the client used to make; a cold
            // detail makes Seerr call TMDB, which answers bursts with 5xx.
            using var slots = new SemaphoreSlim(4);
            var failures = 0;
            string? lastError = null;

            async Task LoadAsync(int tmdbId)
            {
                await slots.WaitAsync(aborted).ConfigureAwait(false);
                try
                {
                    // Anything but a readable 200 (refused by the parental gate or
                    // Seerr permissions, upstream failure, cancelled) leaves the id
                    // unknown, as the failed call left it for the client.
                    var seerr = await ProxyJellyseerrRequest($"/api/v1/movie/{tmdbId}", HttpMethod.Get).ConfigureAwait(false);
                    if (seerr is not ContentResult { StatusCode: null or 200, Content: { } json }
                        || !Services.MovieCollectionsBatch.TryReadSeerrCollection(json, out var collection))
                    {
                        return;
                    }

                    if (collection != null || !tmdbEnabled)
                    {
                        results[tmdbId] = collection;
                        return;
                    }

                    // The passthrough's gate for "movie/{id}" (TmdbAccess.GateTitle).
                    if (await _parentalFilter.IsBlockedAsync("movie", tmdbId, callerId, aborted, _requestUsers.Get).ConfigureAwait(false))
                    {
                        return;
                    }

                    // Same cache entry (path, empty query, bundle) as the
                    // passthrough's GET tmdb/movie/{id}.
                    var response = await _tmdbResponseCache.GetAsync($"movie/{tmdbId}", string.Empty, tmdbKey, aborted, bundle: true).ConfigureAwait(false);
                    if (response.IsSuccess && Services.MovieCollectionsBatch.TryReadTmdbCollection(response.Content, out var tmdbCollection))
                    {
                        results[tmdbId] = tmdbCollection;
                    }
                }
                catch (OperationCanceledException) when (aborted.IsCancellationRequested)
                {
                    throw;
                }
                catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException or IOException or InvalidOperationException)
                {
                    // TMDB failures as GetWatchProvidersBatch sees them; logged once
                    // per batch below. Seerr failures are logged by the proxy.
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

            if (aborted.IsCancellationRequested)
            {
                return StatusCode(499); // the proxy calls answered 499 instead of throwing
            }

            if (failures > 0)
            {
                _logger.Warning($"Movie collections batch: {failures} of {requested.Count} TMDB lookups failed ({lastError}).");
            }

            return Content(Services.MovieCollectionsBatch.Serialize(requested, results), "application/json");
        }

        [HttpGet("jellyseerr/movie/{tmdbId}/similar")]
        [Authorize]
        public Task<IActionResult> GetSimilarMovies(int tmdbId, [FromQuery] int page = 1)
        {
            return ProxyJellyseerrRequest($"/api/v1/movie/{tmdbId}/similar?page={page}", HttpMethod.Get);
        }

        [HttpGet("jellyseerr/movie/{tmdbId}/recommendations")]
        [Authorize]
        public Task<IActionResult> GetRecommendedMovies(int tmdbId, [FromQuery] int page = 1)
        {
            return ProxyJellyseerrRequest($"/api/v1/movie/{tmdbId}/recommendations?page={page}", HttpMethod.Get);
        }

        [HttpGet("jellyseerr/movie/{tmdbId}/ratingscombined")]
        [Authorize]
        public Task<IActionResult> GetMovieRatingsCombined(int tmdbId)
        {
            return ProxyJellyseerrRequest($"/api/v1/movie/{tmdbId}/ratingscombined", HttpMethod.Get);
        }

        [HttpGet("jellyseerr/tv/{tmdbId}/similar")]
        [Authorize]
        public Task<IActionResult> GetSimilarTvShows(int tmdbId, [FromQuery] int page = 1)
        {
            return ProxyJellyseerrRequest($"/api/v1/tv/{tmdbId}/similar?page={page}", HttpMethod.Get);
        }

        [HttpGet("jellyseerr/tv/{tmdbId}/recommendations")]
        [Authorize]
        public Task<IActionResult> GetRecommendedTvShows(int tmdbId, [FromQuery] int page = 1)
        {
            return ProxyJellyseerrRequest($"/api/v1/tv/{tmdbId}/recommendations?page={page}", HttpMethod.Get);
        }

        [HttpGet("jellyseerr/tv/{tmdbId}/ratings")]
        [Authorize]
        public Task<IActionResult> GetTvRatingsCombined(int tmdbId)
        {
            return ProxyJellyseerrRequest($"/api/v1/tv/{tmdbId}/ratings", HttpMethod.Get);
        }

        [HttpGet("jellyseerr/discover/tv/network/{networkId}")]
        [Authorize]
        public Task<IActionResult> DiscoverTvByNetwork(int networkId, [FromQuery] int page = 1)
        {
            return ProxyJellyseerrRequest(AppendDiscoverFilters($"/api/v1/discover/tv?page={page}&network={networkId}"), HttpMethod.Get);
        }

        [HttpGet("jellyseerr/discover/movies/studio/{studioId}")]
        [Authorize]
        public Task<IActionResult> DiscoverMoviesByStudio(int studioId, [FromQuery] int page = 1)
        {
            return ProxyJellyseerrRequest(AppendDiscoverFilters($"/api/v1/discover/movies?page={page}&studio={studioId}"), HttpMethod.Get);
        }

        /// <summary>
        /// Series produced by a TMDB company (studio) — the TV half of a
        /// studio feed. Seerr's /discover/tv filters by network only, so this
        /// asks TMDB's discover/tv?with_companies directly (through the shared
        /// TMDB response cache) and answers in Seerr's discover shape; see
        /// TmdbCompanyTvDiscover for what the rows carry. Same per-user
        /// parental gate as the Seerr-proxied discover feeds.
        /// </summary>
        [HttpGet("jellyseerr/discover/tv/studio/{studioId}")]
        [Authorize]
        public async Task<IActionResult> DiscoverTvByStudio(int studioId, [FromQuery] int page = 1, [FromQuery] string? sortBy = null)
        {
            // Per-user body (library ids, parental filtering): never kept by the browser.
            Response.Headers["Cache-Control"] = "no-store";

            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.JellyseerrEnabled)
            {
                return StatusCode(503, "Seerr integration is not configured or enabled.");
            }
            if (string.IsNullOrEmpty(config.TMDB_API_KEY))
            {
                return StatusCode(503, "TMDB API key is not configured.");
            }
            if (studioId <= 0 || page < 1 || page > 500)
            {
                return BadRequest(new { error = true, code = "invalid_parameters", message = "studioId must be positive and page between 1 and 500." });
            }

            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null)
            {
                return Forbid();
            }

            var query = $"?with_companies={studioId}&page={page}";
            if (Services.TmdbCompanyTvDiscover.IsValidSort(sortBy))
            {
                query += $"&sort_by={sortBy}";
            }
            // The filters the Seerr-fed feeds take, under TMDB's names.
            query += Services.DiscoverFilters.ToTmdbTvQuery(ReadQueryValue);

            try
            {
                var response = await _tmdbResponseCache.GetAsync("discover/tv", query, config.TMDB_API_KEY, HttpContext.RequestAborted);
                if (!response.IsSuccess)
                {
                    _logger.Warning($"TMDB discover/tv for company {studioId} (page {page}) returned {response.StatusCode}.");
                    return StatusCode(502, new { error = true, code = "tmdb_error", message = "TMDB did not answer the series-by-studio lookup." });
                }

                // One indexed provider-id lookup per row, scoped to what this user
                // may see, so in-library series link into Jellyfin and honour the
                // exclude-library-items setting like the Seerr-fed cards do. Those
                // rows (usually few) take Seerr's own mediaInfo, the same detail
                // call the More Info modal makes, so a partly available series
                // keeps "Request missing" instead of reading as fully available.
                // Read through the request's lookups: those detail calls and the
                // parental filter below check the same caller.
                var jUser = _requestUsers.Get(userId.Value);
                var mediaInfo = new Dictionary<int, string>();
                if (jUser != null)
                {
                    var inLibrary = new List<(int TmdbId, Guid ItemId)>();
                    foreach (var tmdbId in Services.TmdbCompanyTvDiscover.ReadRowIds(response.Content))
                    {
                        var item = FindLibraryItemByTmdb(jUser, "tv", tmdbId.ToString(System.Globalization.CultureInfo.InvariantCulture));
                        if (item != null) inLibrary.Add((tmdbId, item.Id));
                    }
                    var seerrInfo = await Task.WhenAll(inLibrary.Select(row => GetSeerrTvMediaInfoAsync(row.TmdbId)));
                    for (var i = 0; i < inLibrary.Count; i++)
                    {
                        mediaInfo[inLibrary[i].TmdbId] = seerrInfo[i] ?? Services.TmdbCompanyTvDiscover.LibraryMediaInfo(inLibrary[i].ItemId);
                    }
                }
                var body = Services.TmdbCompanyTvDiscover.ToSeerrShape(response.Content, mediaInfo);

                return await ApplyParentalFilterAsync(body, $"/api/v1/discover/tv?studio={studioId}&page={page}", userId.Value.ToString());
            }
            catch (OperationCanceledException) when (HttpContext.RequestAborted.IsCancellationRequested)
            {
                return StatusCode(499);
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to fetch series for company {studioId} from TMDB. Error: {ex.Message}");
                return StatusCode(502, new { error = true, code = "tmdb_error", message = "Failed to connect to TMDB." });
            }
        }

        /// <summary>
        /// Seerr's mediaInfo for a series, read through the caller's proxied
        /// /api/v1/tv/{id} (same response cache and parental gate as the More
        /// Info modal). Null when Seerr has no record of it or does not answer.
        /// </summary>
        private async Task<string?> GetSeerrTvMediaInfoAsync(int tmdbId)
        {
            var result = await ProxyJellyseerrRequest($"/api/v1/tv/{tmdbId}", HttpMethod.Get);
            return result is ContentResult { StatusCode: null or 200, Content: { } json }
                ? Services.TmdbCompanyTvDiscover.ExtractMediaInfo(json)
                : null;
        }

        [HttpGet("jellyseerr/discover/trending")]
        [Authorize]
        public Task<IActionResult> DiscoverTrending([FromQuery] int page = 1)
        {
            return ProxyJellyseerrRequest(AppendDiscoverFilters($"/api/v1/discover/trending?page={page}"), HttpMethod.Get);
        }

        /// <summary>
        /// Trending ranks for the Status Tags poster badges:
        /// <c>{ source: "tmdb-day" | "seerr-week" | null, movies: { "&lt;tmdbId&gt;": rank }, series: { ... } }</c>.
        /// Any signed-in user: the list is public TMDB data shared server-wide (see
        /// <see cref="Services.StatusTagsTrendingService"/>), and the client only uses
        /// it to decorate items the user can already see. Empty while the admin has
        /// Status Tags or their trending badge switched off.
        /// </summary>
        [HttpGet("status-tags/trending")]
        [Authorize]
        [Produces("application/json")]
        public async Task<IActionResult> GetStatusTagsTrending([FromServices] Services.StatusTagsTrendingService trendingService)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            var snapshot = Services.StatusTagsTrendingService.Empty;
            if (config != null && config.StatusTagsEnabled && config.StatusTagsTrending)
            {
                try
                {
                    snapshot = await trendingService.GetAsync(config, HttpContext.RequestAborted).ConfigureAwait(false);
                }
                catch (OperationCanceledException) when (HttpContext.RequestAborted.IsCancellationRequested)
                {
                    return StatusCode(499); // browser went away
                }
            }

            Response.Headers["Cache-Control"] = "no-store";
            return Ok(new { source = snapshot.Source, movies = snapshot.Movies, series = snapshot.Series });
        }

        /// <summary>
        /// TMDB schedule facts for the Status Tags series badges, for up to
        /// <see cref="Services.StatusTagsSeriesService.MaxIds"/> Series item ids
        /// (comma-separated): <c>{ "&lt;itemId&gt;": { status, lastAired: { date,
        /// season, episode, type }, nextAired: { date, season, episode } } }</c>.
        /// Ids are resolved through the caller, so a series they cannot see (or
        /// one without a TMDB id) is simply left out, as are series TMDB has no
        /// answer for. Empty while the admin has Status Tags off or no TMDB key
        /// is set. The client asks only for series cards on screen (and the
        /// series of season/episode cards).
        /// </summary>
        [HttpGet("status-tags/series")]
        [Authorize]
        [Produces("application/json")]
        public async Task<IActionResult> GetStatusTagsSeries([FromQuery] string? ids, [FromServices] Services.StatusTagsSeriesService seriesService)
        {
            var requested = (ids ?? string.Empty).Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            if (requested.Length == 0)
            {
                return BadRequest(new { error = "ids required" });
            }

            if (requested.Length > Services.StatusTagsSeriesService.MaxIds)
            {
                return BadRequest(new { error = $"Maximum {Services.StatusTagsSeriesService.MaxIds} ids per request" });
            }

            var callerId = UserHelper.GetCurrentUserId(User);
            var user = callerId is { } id && id != Guid.Empty ? _userManager.GetUserById(id) : null;
            if (user == null)
            {
                return Forbid();
            }

            var config = JellyfinEnhanced.Instance?.Configuration;
            var payload = new Dictionary<string, object>(StringComparer.Ordinal);
            var retry = false;
            if (config != null && config.StatusTagsEnabled && !string.IsNullOrWhiteSpace(config.TMDB_API_KEY))
            {
                var tmdbIds = new Dictionary<string, string>(StringComparer.Ordinal);
                foreach (var raw in requested)
                {
                    if (!Guid.TryParse(raw, out var itemId) || itemId == Guid.Empty)
                    {
                        continue;
                    }

                    // Through the user: library access, parental rating and blocked tags apply.
                    if (_libraryManager.GetItemById<BaseItem>(itemId, user) is MediaBrowser.Controller.Entities.TV.Series series
                        && series.ProviderIds?.TryGetValue("Tmdb", out var tmdbId) == true
                        && long.TryParse(tmdbId, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var tmdbNumber)
                        && tmdbNumber > 0)
                    {
                        tmdbIds[itemId.ToString("N")] = tmdbNumber.ToString(System.Globalization.CultureInfo.InvariantCulture);
                    }
                }

                try
                {
                    var schedules = await seriesService.GetAsync(config.TMDB_API_KEY, tmdbIds, HttpContext.RequestAborted).ConfigureAwait(false);
                    foreach (var (key, schedule) in schedules)
                    {
                        if (schedule.Retry)
                        {
                            retry = true;
                            payload[key] = new { retry = true };
                            continue;
                        }
                        payload[key] = new
                        {
                            status = schedule.Status,
                            lastRegularAired = schedule.LastRegularAired == null ? null : new { date = schedule.LastRegularAired.Date, season = schedule.LastRegularAired.Season, episode = schedule.LastRegularAired.Episode, type = schedule.LastRegularAired.Type },
                            lastAired = schedule.LastAired == null ? null : new { date = schedule.LastAired.Date, season = schedule.LastAired.Season, episode = schedule.LastAired.Episode, type = schedule.LastAired.Type },
                            nextAired = schedule.NextAired == null ? null : new { date = schedule.NextAired.Date, season = schedule.NextAired.Season, episode = schedule.NextAired.Episode },
                            seasonEpisodes = schedule.SeasonEpisodes,
                        };
                    }
                }
                catch (OperationCanceledException) when (HttpContext.RequestAborted.IsCancellationRequested)
                {
                    return StatusCode(499); // browser went away
                }
            }

            Response.Headers["Cache-Control"] = retry ? "private, no-store" : "private, max-age=600";
            return Ok(payload);
        }

        [HttpGet("jellyseerr/discover/movies")]
        [Authorize]
        public Task<IActionResult> DiscoverMovies([FromQuery] int page = 1)
        {
            return ProxyJellyseerrRequest(AppendDiscoverFilters($"/api/v1/discover/movies?page={page}"), HttpMethod.Get);
        }

        [HttpGet("jellyseerr/discover/tv")]
        [Authorize]
        public Task<IActionResult> DiscoverTv([FromQuery] int page = 1)
        {
            return ProxyJellyseerrRequest(AppendDiscoverFilters($"/api/v1/discover/tv?page={page}"), HttpMethod.Get);
        }

        [HttpGet("jellyseerr/discover/movies/upcoming")]
        [Authorize]
        public Task<IActionResult> DiscoverUpcomingMovies([FromQuery] int page = 1)
        {
            return ProxyJellyseerrRequest(AppendDiscoverFilters($"/api/v1/discover/movies/upcoming?page={page}"), HttpMethod.Get);
        }

        [HttpGet("jellyseerr/discover/tv/upcoming")]
        [Authorize]
        public Task<IActionResult> DiscoverUpcomingTv([FromQuery] int page = 1)
        {
            return ProxyJellyseerrRequest(AppendDiscoverFilters($"/api/v1/discover/tv/upcoming?page={page}"), HttpMethod.Get);
        }

        /// <summary>
        /// The item behind <paramref name="id"/> when the caller may see it, as Jellyfin decides:
        /// a studio, genre or person for any signed-in caller (Jellyfin's own /Studios, /Genres and
        /// /Persons routes answer those to anyone), any other item only within the caller's library
        /// access and parental rules (Jellyfin's user item routes). Null otherwise, so a hidden item
        /// is answered exactly as a missing one. Administrators get any item, as before.
        /// </summary>
        private BaseItem? GetItemForCaller(Guid id)
        {
            var item = _libraryManager.GetItemById(id);
            if (item == null
                || item is MediaBrowser.Controller.Entities.Studio or MediaBrowser.Controller.Entities.Genre or MediaBrowser.Controller.Entities.Person
                || IsAdminUser())
            {
                return item;
            }

            var userId = UserHelper.GetCurrentUserId(User);
            var user = userId.HasValue ? _userManager.GetUserById(userId.Value) : null;
            return user == null ? null : _libraryManager.GetItemById<BaseItem>(id, user);
        }

        [HttpGet("studio/{studioId}")]
        [Authorize]
        public IActionResult GetStudioInfo(Guid studioId)
        {
            try
            {
                var studio = GetItemForCaller(studioId);
                if (studio == null)
                {
                    return NotFound(new { message = "Studio not found" });
                }

                // Get TMDB ID from provider IDs if available
                string? tmdbId = null;
                if (studio.ProviderIds != null && studio.ProviderIds.TryGetValue("Tmdb", out var id))
                {
                    tmdbId = id;
                }

                return Ok(new
                {
                    id = studio.Id,
                    name = studio.Name,
                    tmdbId = tmdbId,
                    type = studio.GetType().Name
                });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to get studio info for {studioId}: {ex.Message}");
                return StatusCode(500, new { message = "Failed to get studio info" });
            }
        }

        [HttpGet("boxset/{boxsetId}")]
        [Authorize]
        public IActionResult GetBoxSetInfo(Guid boxsetId)
        {
            try
            {
                var boxset = GetItemForCaller(boxsetId);
                if (boxset == null || boxset.GetType().Name != "BoxSet")
                {
                    return NotFound(new { message = "BoxSet not found" });
                }

                // Get TMDB collection ID from provider IDs
                string? tmdbId = null;
                if (boxset.ProviderIds != null && boxset.ProviderIds.TryGetValue("Tmdb", out var id))
                {
                    tmdbId = id;
                }

                return Ok(new
                {
                    id = boxset.Id,
                    name = boxset.Name,
                    tmdbId = tmdbId,
                    type = boxset.GetType().Name
                });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to get boxset info for {boxsetId}: {ex.Message}");
                return StatusCode(500, new { message = "Failed to get boxset info" });
            }
        }

        [HttpGet("person/{personId}")]
        [Authorize]
        public async Task<IActionResult> GetPersonInfo(Guid personId, [FromQuery] Guid? itemId = null)
        {
            try
            {
                // Any id is accepted, so a title the caller may not see must read as a missing one.
                var person = GetItemForCaller(personId);
                if (person == null)
                {
                    return NotFound(new { message = "Person not found" });
                }

                var itemPremiereDate = ResolveVisibleItemPremiereDate(itemId);
                return Ok(await BuildPersonInfoAsync(person, itemPremiereDate, HttpContext.RequestAborted));
            }
            catch (OperationCanceledException) when (HttpContext.RequestAborted.IsCancellationRequested)
            {
                return StatusCode(499); // browser went away
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to get person info for {personId}: {ex.Message}");
                return StatusCode(500, new { message = "Failed to get person info" });
            }
        }

        private const int MaxPeopleInfoBatchSize = 100;
        // Per request; TmdbResponseCache caps the upstream calls in flight
        // across all requests (and multiplexes them over one HTTP/2
        // connection), so a cast row resolves in about one TMDB round trip.
        private const int PeopleInfoTmdbConcurrency = 16;
        // One slow TMDB lookup must not hold a whole cast batch (or a single
        // person request) hostage: past this, fall back to Jellyfin-only data.
        private static readonly TimeSpan PersonTmdbTimeout = TimeSpan.FromSeconds(6);

        /// <summary>
        /// Batch form of <see cref="GetPersonInfo"/> for the People Tags cast
        /// row: one request for every cast card instead of one per actor.
        /// <c>ids</c> is a comma-separated list of person GUIDs (N or D format,
        /// malformed entries ignored, duplicates collapsed, at most
        /// <see cref="MaxPeopleInfoBatchSize"/> distinct ids). Returns
        /// <c>{ people: { "&lt;personId N&gt;": { ...same shape as person/{id}... } } }</c>;
        /// ids that are not Person entities are omitted.
        /// </summary>
        [HttpGet("people/info")]
        [Authorize]
        public async Task<IActionResult> GetPeopleInfo([FromQuery] string? ids, [FromQuery] Guid? itemId = null)
        {
            var personIds = new HashSet<Guid>();
            var parsedIds = (ids ?? string.Empty).Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Select(raw => Guid.TryParse(raw, out var parsed) ? parsed : Guid.Empty)
                .Where(parsed => parsed != Guid.Empty);
            foreach (var parsed in parsedIds)
            {
                personIds.Add(parsed);
                if (personIds.Count > MaxPeopleInfoBatchSize)
                {
                    return BadRequest(new { message = $"At most {MaxPeopleInfoBatchSize} person ids per request." });
                }
            }

            if (personIds.Count == 0)
            {
                return BadRequest(new { message = "No valid person ids supplied." });
            }

            var ct = HttpContext.RequestAborted;
            try
            {
                var people = _libraryManager.GetItemList(new InternalItemsQuery
                {
                    ItemIds = personIds.ToArray(),
                    IncludeItemTypes = new[] { BaseItemKind.Person }
                })
                    .OfType<MediaBrowser.Controller.Entities.Person>()
                    .GroupBy(p => p.Id)
                    .Select(g => g.First())
                    .ToList();

                // Resolved once for the whole batch rather than per person.
                var itemPremiereDate = ResolveVisibleItemPremiereDate(itemId);

                using var tmdbGate = new SemaphoreSlim(PeopleInfoTmdbConcurrency);
                var tasks = people.Select(async person =>
                {
                    await tmdbGate.WaitAsync(ct).ConfigureAwait(false);
                    try
                    {
                        return (Key: person.Id.ToString("N"), Info: await BuildPersonInfoAsync(person, itemPremiereDate, ct).ConfigureAwait(false));
                    }
                    finally
                    {
                        tmdbGate.Release();
                    }
                }).ToList();

                var results = await Task.WhenAll(tasks).ConfigureAwait(false);
                ct.ThrowIfCancellationRequested();

                var map = new Dictionary<string, object>(results.Length, StringComparer.OrdinalIgnoreCase);
                foreach (var (key, info) in results)
                {
                    map[key] = info;
                }

                return Ok(new { people = map });
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                return StatusCode(499); // browser went away (navigated off / superseded)
            }
            catch (Exception ex) when (ex is InvalidOperationException or IOException or System.Data.Common.DbException)
            {
                // What the library/database layer throws.
                _logger.Error($"Failed to get batch person info ({personIds.Count} ids): {ex.Message}");
                return StatusCode(500, new { message = "Failed to get person info" });
            }
        }

        /// <summary>
        /// PremiereDate of the item used for "age at release", honoured only
        /// when that item is visible to the calling user (library access and
        /// parental rules); otherwise null so no age-at-release is derived.
        /// </summary>
        private DateTime? ResolveVisibleItemPremiereDate(Guid? itemId)
        {
            if (!itemId.HasValue || itemId.Value == Guid.Empty)
            {
                return null;
            }

            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId.Value == Guid.Empty)
            {
                return null;
            }

            try
            {
                var user = _userManager.GetUserById(userId.Value);
                if (user == null)
                {
                    return null;
                }

                // The user overload returns null when the item is not visible
                // to this user.
                var item = _libraryManager.GetItemById<BaseItem>(itemId.Value, user);
                return item?.PremiereDate;
            }
            catch (Exception ex) when (ex is InvalidOperationException or IOException or System.Data.Common.DbException)
            {
                // What the library/database layer throws.
                _logger.Warning($"Could not resolve item {itemId.Value} for person ages: {ex.GetType().Name}: {ex.Message}");
                return null;
            }
        }

        /// <summary>
        /// Shared response object for person/{id} and people/info. The shape
        /// is part of the client contract (peopletags.js, person-discovery.js).
        /// </summary>
        private async Task<object> BuildPersonInfoAsync(BaseItem person, DateTime? itemPremiereDate, CancellationToken cancellationToken)
        {
            // Get TMDB ID from provider IDs if available
            string? tmdbId = null;
            if (person.ProviderIds != null && person.ProviderIds.TryGetValue("Tmdb", out var id))
            {
                tmdbId = id;
            }

            // Get person-specific data
            // Note: PremiereDate on Person items stores birth date, EndDate stores death date
            var birthDate = person.PremiereDate;
            var endDate = person.EndDate;
            var birthPlace = person.ProductionLocations?.FirstOrDefault() ?? null;

            // Try to enrich with TMDB data if available
            if (!string.IsNullOrEmpty(tmdbId) && int.TryParse(tmdbId, out var tmdbPersonId))
            {
                using var tmdbTimeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                tmdbTimeout.CancelAfter(PersonTmdbTimeout);
                try
                {
                    // _logger.Info($"Fetching TMDB data for person {person.Id} (TMDB ID: {tmdbPersonId})");
                    var tmdbPersonData = await GetTmdbPersonData(tmdbPersonId, tmdbTimeout.Token).ConfigureAwait(false);
                    if (tmdbPersonData != null)
                    {
                        // _logger.Info($"TMDB data received: BirthPlace={tmdbPersonData.BirthPlace}, BirthDate={tmdbPersonData.BirthDate}, DeathDate={tmdbPersonData.DeathDate}");

                        // Use TMDB death date if Jellyfin doesn't have it
                        if (!endDate.HasValue && tmdbPersonData.DeathDate.HasValue)
                        {
                            endDate = tmdbPersonData.DeathDate;
                        }

                        // Use TMDB birth date if Jellyfin doesn't have it
                        if (!birthDate.HasValue && tmdbPersonData.BirthDate.HasValue)
                        {
                            birthDate = tmdbPersonData.BirthDate;
                        }

                        // Always prefer TMDB birthplace
                        if (!string.IsNullOrEmpty(tmdbPersonData.BirthPlace))
                        {
                            birthPlace = tmdbPersonData.BirthPlace;
                            // _logger.Debug($"Using TMDB birthplace: {birthPlace}");
                        }
                    }
                    else
                    {
                        _logger.Warning($"No TMDB data returned for person {person.Id} (TMDB ID: {tmdbPersonId})");
                    }
                }
                catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested && tmdbTimeout.IsCancellationRequested)
                {
                    _logger.Warning($"TMDB lookup for person {person.Id} (TMDB ID: {tmdbPersonId}) exceeded {PersonTmdbTimeout.TotalSeconds:0}s; using Jellyfin data only");
                }
                catch (Exception ex) when (ex is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
                {
                    _logger.Warning($"Failed to enrich person {person.Id} with TMDB data: {ex.Message}");
                    // Continue with Jellyfin data only
                }
            }
            else
            {
                // _logger.Debug($"No TMDB ID available for person {person.Id}");
            }

            int? currentAge = null;
            int? ageAtItemRelease = null;
            int? ageAtDeath = null;
            bool isDeceased = endDate.HasValue && endDate.Value < DateTime.Now;

            // Calculate current age or age at death
            if (birthDate.HasValue)
            {
                if (isDeceased)
                {
                    // If deceased, calculate age at death
                    ageAtDeath = CalculateAge(birthDate.Value, endDate!.Value); // isDeceased implies a death date
                }
                else
                {
                    // If alive, calculate current age
                    currentAge = CalculateAge(birthDate.Value, DateTime.Now);
                }

                // Calculate age at item release if a visible item was provided
                if (itemPremiereDate.HasValue)
                {
                    ageAtItemRelease = CalculateAge(birthDate.Value, itemPremiereDate.Value);
                }
            }

            return new
            {
                id = person.Id,
                name = person.Name,
                tmdbId = tmdbId,
                type = person.GetType().Name,
                birthDate = birthDate?.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture),
                deathDate = endDate?.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture),
                birthPlace = birthPlace,
                isDeceased = isDeceased,
                currentAge = currentAge,
                ageAtDeath = ageAtDeath,
                ageAtItemRelease = ageAtItemRelease
            };
        }

        private async Task<TmdbPersonData?> GetTmdbPersonData(int tmdbPersonId, CancellationToken cancellationToken = default)
        {
            try
            {
                // Get TMDB API key from configuration
                var config = JellyfinEnhanced.Instance?.Configuration;
                if (config == null || string.IsNullOrEmpty(config.TMDB_API_KEY))
                {
                    _logger.Warning("TMDB API key not configured in plugin settings");
                    return null;
                }

                // _logger.Debug($"Fetching TMDB person data from: https://api.themoviedb.org/3/person/{tmdbPersonId}");
                var response = await _tmdbResponseCache.GetAsync($"person/{tmdbPersonId}", string.Empty, config.TMDB_API_KEY, cancellationToken);

                if (!response.IsSuccess)
                {
                    _logger.Warning($"TMDB API request failed with status {(System.Net.HttpStatusCode)response.StatusCode}");
                    return null;
                }

                var content = response.Content;
                var jsonElement = JsonSerializer.Deserialize<JsonElement>(content);

                DateTime? birthDate = null;
                DateTime? deathDate = null;
                string? birthPlace = null;

                // Parse birth date
                if (jsonElement.TryGetProperty("birthday", out var birthdayProp) &&
                    birthdayProp.ValueKind != JsonValueKind.Null &&
                    TryParseIso(birthdayProp.GetString()) is DateTime birth)
                {
                    birthDate = birth;
                }

                // Parse death date
                if (jsonElement.TryGetProperty("deathday", out var deathdayProp) &&
                    deathdayProp.ValueKind != JsonValueKind.Null &&
                    deathdayProp.GetString() is string deathStr &&
                    TryParseIso(deathStr) is DateTime death)
                {
                    deathDate = death;
                }

                // Parse birth place
                if (jsonElement.TryGetProperty("place_of_birth", out var placeProp) &&
                    placeProp.ValueKind != JsonValueKind.Null)
                {
                    birthPlace = placeProp.GetString();
                    if (!string.IsNullOrEmpty(birthPlace))
                    {
                        // _logger.Debug($"Parsed place_of_birth: {birthPlace}");
                    }
                }

                return new TmdbPersonData
                {
                    BirthDate = birthDate,
                    DeathDate = deathDate,
                    BirthPlace = birthPlace
                };
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                // Browser went away; the shared TMDB call still finishes and is cached.
                throw;
            }
            catch (Exception ex)
            {
                _logger.Warning($"Failed to get TMDB person data for ID {tmdbPersonId}: {ex.Message}");
                return null;
            }
        }

        private int CalculateAge(DateTime birthDate, DateTime referenceDate)
        {
            int age = referenceDate.Year - birthDate.Year;
            if (referenceDate < birthDate.AddYears(age))
            {
                age--;
            }
            return Math.Max(0, age);
        }

        [HttpGet("genre/{genreId}")]
        [Authorize]
        public IActionResult GetGenreInfo(Guid genreId)
        {
            try
            {
                var genre = GetItemForCaller(genreId);
                if (genre == null)
                {
                    return NotFound(new { message = "Genre not found" });
                }

                return Ok(new
                {
                    id = genre.Id,
                    name = genre.Name,
                    type = genre.GetType().Name
                });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to get genre info for {genreId}: {ex.Message}");
                return StatusCode(500, new { message = "Failed to get genre info" });
            }
        }

        [HttpGet("jellyseerr/person/{personId}")]
        [Authorize]
        public Task<IActionResult> GetJellyseerrPerson(int personId)
        {
            // TMDB person id 0 / negative produces a noisy 500 from
            // Seerr. Cheap to reject up-front so admins don't see "code=UpstreamError"
            // for what is really an invalid input.
            if (personId <= 0)
            {
                return Task.FromResult<IActionResult>(BadRequest(new
                {
                    error = true,
                    code = "invalid_person_id",
                    message = "TMDB person id must be positive."
                }));
            }
            return ProxyJellyseerrRequest($"/api/v1/person/{personId}", HttpMethod.Get);
        }

        [HttpGet("jellyseerr/person/{personId}/combined_credits")]
        [Authorize]
        public Task<IActionResult> GetJellyseerrPersonCredits(int personId)
        {
            if (personId <= 0)
            {
                return Task.FromResult<IActionResult>(BadRequest(new
                {
                    error = true,
                    code = "invalid_person_id",
                    message = "TMDB person id must be positive."
                }));
            }
            return ProxyJellyseerrRequest($"/api/v1/person/{personId}/combined_credits", HttpMethod.Get);
        }

        [HttpGet("jellyseerr/discover/tv/genre/{genreId}")]
        [Authorize]
        public Task<IActionResult> DiscoverTvByGenre(int genreId, [FromQuery] int page = 1)
        {
            return ProxyJellyseerrRequest(AppendDiscoverFilters($"/api/v1/discover/tv?page={page}&genre={genreId}"), HttpMethod.Get);
        }

        [HttpGet("jellyseerr/discover/movies/genre/{genreId}")]
        [Authorize]
        public Task<IActionResult> DiscoverMoviesByGenre(int genreId, [FromQuery] int page = 1)
        {
            return ProxyJellyseerrRequest(AppendDiscoverFilters($"/api/v1/discover/movies?page={page}&genre={genreId}"), HttpMethod.Get);
        }

        [HttpGet("jellyseerr/discover/tv/keyword/{keywordId}")]
        [Authorize]
        public Task<IActionResult> DiscoverTvByKeyword(int keywordId, [FromQuery] int page = 1)
        {
            return ProxyJellyseerrRequest(AppendDiscoverFilters($"/api/v1/discover/tv?page={page}&keywords={keywordId}"), HttpMethod.Get);
        }

        [HttpGet("jellyseerr/discover/movies/keyword/{keywordId}")]
        [Authorize]
        public Task<IActionResult> DiscoverMoviesByKeyword(int keywordId, [FromQuery] int page = 1)
        {
            return ProxyJellyseerrRequest(AppendDiscoverFilters($"/api/v1/discover/movies?page={page}&keywords={keywordId}"), HttpMethod.Get);
        }

        [HttpGet("tmdb/search/person")]
        [Authorize]
        public Task<IActionResult> SearchTmdbPerson([FromQuery] string query)
        {
            if (string.IsNullOrWhiteSpace(query))
            {
                return Task.FromResult<IActionResult>(BadRequest(new { message = "Query cannot be empty" }));
            }
            return ProxyJellyseerrRequest($"/api/v1/search?query={Uri.EscapeDataString(query)}&page=1", HttpMethod.Get);
        }

        [HttpGet("tmdb/search/keyword")]
        [Authorize]
        public Task<IActionResult> SearchTmdbKeyword([FromQuery] string query)
        {
            if (string.IsNullOrWhiteSpace(query))
            {
                return Task.FromResult<IActionResult>(BadRequest(new { message = "Query cannot be empty" }));
            }
            return ProxyJellyseerrRequest($"/api/v1/search/keyword?query={Uri.EscapeDataString(query)}", HttpMethod.Get);
        }

        [HttpGet("tmdb/genres/movie")]
        [Authorize]
        public Task<IActionResult> GetTmdbMovieGenres()
        {
            return ProxyJellyseerrRequest("/api/v1/genres/movie", HttpMethod.Get);
        }

        [HttpGet("tmdb/genres/tv")]
        [Authorize]
        public Task<IActionResult> GetTmdbTvGenres()
        {
            return ProxyJellyseerrRequest("/api/v1/genres/tv", HttpMethod.Get);
        }

        // The lists the discovery filters offer, from Seerr (which reads them from
        // TMDB). None of them carries a title.
        /// <summary>The languages the discovery filters offer (Seerr's <c>/api/v1/languages</c>).</summary>
        [HttpGet("jellyseerr/filters/languages")]
        [Authorize]
        public Task<IActionResult> GetSeerrFilterLanguages()
        {
            return ProxyJellyseerrRequest("/api/v1/languages", HttpMethod.Get);
        }

        /// <summary>The content ratings for movies or series (<paramref name="mediaType"/> is <c>movie</c> or <c>tv</c>).</summary>
        [HttpGet("jellyseerr/filters/certifications/{mediaType}")]
        [Authorize]
        public Task<IActionResult> GetSeerrFilterCertifications(string mediaType)
        {
            if (mediaType != "movie" && mediaType != "tv")
            {
                return Task.FromResult<IActionResult>(BadRequest(new { error = true, code = "invalid_media_type", message = "mediaType must be movie or tv." }));
            }
            return ProxyJellyseerrRequest($"/api/v1/certifications/{mediaType}", HttpMethod.Get);
        }

        /// <summary>
        /// The streaming services for movies or series in a region: <paramref name="watchRegion"/>,
        /// or the admin's DEFAULT_REGION when none is sent.
        /// </summary>
        [HttpGet("jellyseerr/filters/watchproviders/{mediaType}")]
        [Authorize]
        public Task<IActionResult> GetSeerrFilterWatchProviders(string mediaType, [FromQuery] string? watchRegion = null)
        {
            if (mediaType != "movie" && mediaType != "tv")
            {
                return Task.FromResult<IActionResult>(BadRequest(new { error = true, code = "invalid_media_type", message = "mediaType must be movie or tv." }));
            }
            var region = string.IsNullOrEmpty(watchRegion)
                ? Services.WatchProvidersBatch.DefaultRegion(JellyfinEnhanced.Instance?.Configuration?.DEFAULT_REGION)
                : watchRegion;
            if (!Services.WatchProvidersBatch.IsValidRegion(region))
            {
                return Task.FromResult<IActionResult>(BadRequest(new { error = true, code = "invalid_region", message = "watchRegion must be a two-letter region code." }));
            }
            return ProxyJellyseerrRequest($"/api/v1/watchproviders/{(mediaType == "movie" ? "movies" : "tv")}?watchRegion={region}", HttpMethod.Get);
        }

        [HttpGet("jellyseerr/discover/genreslider/movie")]
        [Authorize]
        public Task<IActionResult> GetMovieGenreSlider()
        {
            return ProxyJellyseerrRequest("/api/v1/discover/genreslider/movie", HttpMethod.Get);
        }

        [HttpGet("jellyseerr/discover/genreslider/tv")]
        [Authorize]
        public Task<IActionResult> GetTvGenreSlider()
        {
            return ProxyJellyseerrRequest("/api/v1/discover/genreslider/tv", HttpMethod.Get);
        }

        [HttpGet("jellyseerr/overrideRule")]
        [Authorize]
        public Task<IActionResult> GetOverrideRules()
        {
            return ProxyJellyseerrRequest("/api/v1/overrideRule", HttpMethod.Get);
        }

        [HttpGet("jellyseerr/collection/{collectionId}")]
        [Authorize]
        public Task<IActionResult> GetCollection(int collectionId)
        {
            return ProxyJellyseerrRequest($"/api/v1/collection/{collectionId}", HttpMethod.Get);
        }

        [HttpGet("jellyseerr/user")]
        [Authorize]
        public Task<IActionResult> GetJellyseerrUsers([FromQuery] int take = 1000)
        {
            // Admin-only: this proxies Seerr's full user list, which includes
            // every Seerr user's email, username, plexUsername, permissions,
            // and userType. Without this gate any authenticated Jellyfin user
            // could harvest the entire Seerr roster.
            if (!IsAdminUser())
            {
                return Task.FromResult<IActionResult>(Forbid());
            }
            return ProxyJellyseerrRequest($"/api/v1/user?take={take}", HttpMethod.Get);
        }

        [HttpPost("jellyseerr/request/tv/{tmdbId}/seasons")]
        [Authorize]
        public async Task<IActionResult> RequestTvSeasons(int tmdbId, [FromBody] JsonElement requestBody)
        {
            // enforce that the body's mediaType
            // is "tv" and the body's mediaId matches the route's tmdbId, so
            // logging/audit trails are consistent and a user with REQUEST_TV
            // (but not REQUEST_MOVIE) can't piggyback a movie request through
            // this route. Seerr would re-validate but JE's permission gate at
            // line ~620 only sees apiPath="/api/v1/request".
            if (tmdbId <= 0)
            {
                return BadRequest(new { error = true, code = "invalid_tmdb_id", message = "TMDB id must be positive." });
            }
            try
            {
                if (requestBody.TryGetProperty("mediaType", out var mtEl)
                    && mtEl.ValueKind == JsonValueKind.String
                    && !string.Equals(mtEl.GetString(), "tv", StringComparison.OrdinalIgnoreCase))
                {
                    return BadRequest(new { error = true, code = "media_type_mismatch", message = "Body mediaType must be 'tv' on the seasons route." });
                }
                if (requestBody.TryGetProperty("mediaId", out var midEl) && midEl.ValueKind == JsonValueKind.Number)
                {
                    if (!midEl.TryGetInt32(out var bodyMediaId) || bodyMediaId != tmdbId)
                    {
                        return BadRequest(new { error = true, code = "media_id_mismatch", message = "Body mediaId must match the {tmdbId} in the URL." });
                    }
                }
            }
            catch (InvalidOperationException)
            {
                // requestBody not a JSON object — let downstream Seerr return its own validation error.
            }
            return await ProxyJellyseerrRequest($"/api/v1/request", HttpMethod.Post, requestBody.ToString());
        }

        [HttpGet("jellyseerr/watchlist")]
        [Authorize]
        public Task<IActionResult> GetJellyseerrWatchlist([FromQuery] int page = 1)
        {
            // Bug discovered live in round-1 e2e: previous endpoint `/api/v1/user/watchlist`
            // returns 400 from Seerr (`request.params.userId should be number`) —
            // Seerr's user-watchlist endpoint expects the userId in the URL path.
            // The discover endpoint reads X-Api-User from the proxy header instead,
            // returning the same shape and matching how the rest of JE's discovery
            // calls work.
            if (page < 1) page = 1;
            return ProxyJellyseerrRequest($"/api/v1/discover/watchlist?page={page}", HttpMethod.Get);
        }

        // Puts one title on the calling user's Seerr watchlist. The browser calls it right after a
        // request when "Requested media goes on the requester's watchlist" is on. The Jellyfin
        // watchlist is filled later by WatchlistMonitor, when the title reaches the library.
        [HttpPost("jellyseerr/watchlist")]
        [Authorize]
        public Task<IActionResult> AddJellyseerrWatchlist([FromBody] JsonElement requestBody)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.JellyseerrEnabled || !config.AddRequestedMediaToWatchlist)
            {
                return Task.FromResult<IActionResult>(BadRequest(new { error = true, code = "watchlist_disabled", message = "Adding requested media to the watchlist is turned off." }));
            }

            var tmdbId = 0;
            string? mediaType = null;
            if (requestBody.ValueKind == JsonValueKind.Object)
            {
                if (requestBody.TryGetProperty("tmdbId", out var idElement) && idElement.ValueKind == JsonValueKind.Number) idElement.TryGetInt32(out tmdbId);
                if (requestBody.TryGetProperty("mediaType", out var typeElement) && typeElement.ValueKind == JsonValueKind.String) mediaType = typeElement.GetString();
            }

            if (tmdbId <= 0 || (mediaType != "movie" && mediaType != "tv"))
            {
                return Task.FromResult<IActionResult>(BadRequest(new { error = true, code = "invalid_watchlist_item", message = "tmdbId and a mediaType of 'movie' or 'tv' are required." }));
            }

            // Only the two validated fields are forwarded; Seerr answers 500 to an unknown mediaType.
            return ProxyJellyseerrRequest("/api/v1/watchlist", HttpMethod.Post, JsonSerializer.Serialize(new { tmdbId, mediaType }));
        }

        [HttpPost("jellyseerr/sync-watchlist")]
        [Authorize]
        public async Task<IActionResult> SyncJellyseerrWatchlist()
        {
            if (!IsAdminUser())
            {
                return Forbid();
            }

            try
            {
                var config = JellyfinEnhanced.Instance?.Configuration;
                if (config == null || !config.JellyseerrEnabled || !config.SyncJellyseerrWatchlist)
                {
                    return BadRequest(new { error = "Jellyseerr watchlist sync is not enabled" });
                }

                _logger.Info("[Manual Watchlist Sync] Starting manual Seerr watchlist sync...");

                // The scheduled task's own pass, so a manual sync honours the same
                // blocked users, re-addition prevention and requested-media settings.
                var summary = await new ScheduledTasks.JellyseerrWatchlistSyncTask(
                    _libraryManager, _userManager, _userDataManager, _httpClientFactory, _userConfigurationManager, _logger)
                    .RunAsync(null, CancellationToken.None);
                if (summary == null)
                {
                    return BadRequest(new { error = "Jellyseerr URL or API key is not configured" });
                }

                if (summary.SeerrUnreachable)
                {
                    return StatusCode(502, new { error = "Could not load the user list from any configured Jellyseerr URL." });
                }

                _logger.Info($"[Manual Watchlist Sync] Sync complete. Processed: {summary.ItemsProcessed}, Added: {summary.ItemsAdded}");

                return Ok(new
                {
                    success = true,
                    itemsProcessed = summary.ItemsProcessed,
                    itemsAdded = summary.ItemsAdded,
                    errors = summary.FailedUsers > 0
                        ? Enumerable.Repeat("Failed to sync watchlist for a user.", summary.FailedUsers).ToList()
                        : null
                });
            }
            catch (Exception ex)
            {
                _logger.Error($"[Manual Watchlist Sync] Fatal error: {ex}");
                return StatusCode(500, new { error = "An internal error occurred during watchlist sync." });
            }
        }

        [HttpPost("jellyseerr/import-users")]
        [Authorize]
        public async Task<IActionResult> ImportJellyseerrUsers()
        {
            if (!IsAdminUser())
            {
                return Forbid();
            }

            try
            {
                var config = JellyfinEnhanced.Instance?.Configuration;
                if (config == null || !config.JellyseerrEnabled)
                {
                    return BadRequest(new { error = "Jellyseerr integration is not enabled" });
                }

                if (string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
                {
                    return BadRequest(new { error = "Jellyseerr URL or API key not configured" });
                }

                // Claim the throttle slot atomically to prevent concurrent imports
                lock (_importThrottleLock)
                {
                    if ((DateTime.UtcNow - _lastManualImport).TotalSeconds < 30)
                    {
                        return StatusCode(429, new { error = "Import was run recently. Please wait before retrying." });
                    }

                    _lastManualImport = DateTime.UtcNow;
                }

                _logger.Info("[Manual User Import] Starting manual Jellyseerr user import...");

                var urls = config.JellyseerrUrls.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
                var blockedIds = Helpers.Jellyseerr.JellyseerrUserImportHelper.GetBlockedUserIds(config.JellyseerrImportBlockedUsers);
                var userIds = _userManager.GetUsers()
                    .Select(u => u.Id.ToString().Replace("-", ""))
                    .Where(id => !blockedIds.Contains(id))
                    .ToList();
                _logger.Info($"[Manual User Import] Importing {userIds.Count} Jellyfin users...");

                var importResult = await Helpers.Jellyseerr.JellyseerrUserImportHelper.BulkImportAsync(
                    userIds, urls, config.JellyseerrApiKey, _httpClientFactory, _logger);

                // only flush user caches when at least one user
                // was actually imported. Previously a 0-imported "success" (all
                // email-collisioned) would wipe every healthy cache entry,
                // forcing a stampede on next request.
                if (importResult.Reached && importResult.Imported > 0)
                {
                    ClearUserCaches();
                }

                // Reset the throttle slot when nothing was imported AND we got
                // any kind of error, so the admin can fix Seerr-side issues
                // and retry without waiting 30s.
                if (importResult.Imported == 0 && importResult.Errors.Count > 0)
                {
                    lock (_importThrottleLock)
                    {
                        _lastManualImport = DateTime.MinValue;
                    }
                }

                if (importResult.Reached)
                {
                    _logger.Info($"[Manual User Import] Completed. {importResult.Imported} new user(s) imported out of {userIds.Count} sent. Errors: {importResult.Errors.Count}");
                    return Ok(new
                    {
                        success = true,
                        usersImported = importResult.Imported,
                        totalUsers = userIds.Count,
                        errors = importResult.Errors,
                    });
                }
                else
                {
                    return StatusCode(502, new
                    {
                        error = "Import failed on all configured Jellyseerr URLs.",
                        errors = importResult.Errors,
                    });
                }
            }
            catch (HttpRequestException ex)
            {
                _logger.Error($"[Manual User Import] Connection error: {ex.Message}");
                return StatusCode(502, new { error = "Failed to connect to Jellyseerr. Check server logs for details." });
            }
            catch (JsonException ex)
            {
                _logger.Error($"[Manual User Import] Invalid Jellyseerr response: {ex.Message}");
                return StatusCode(502, new { error = "Invalid response from Jellyseerr. Check server logs for details." });
            }
        }

        private async Task<List<WatchlistItem>?> GetJellyseerrRequestsForUser(string userId)
        {
            try
            {
                var config = JellyfinEnhanced.Instance?.Configuration;
                if (config == null || string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
                {
                    return null;
                }

                var urls = config.JellyseerrUrls.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
                var httpClient = Helpers.Jellyseerr.SeerrHttpHelper.CreateClient(_httpClientFactory);

                foreach (var url in urls)
                {
                    var trimmedUrl = url.Trim();
                    try
                    {
                        var requestUri = $"{trimmedUrl.TrimEnd('/')}/api/v1/request?take=500&skip=0&sort=added";
                        using var request = Helpers.Jellyseerr.SeerrHttpHelper.BuildRequest(
                            HttpMethod.Get, requestUri, config.JellyseerrApiKey, userId);
                        using var response = await httpClient.SendAsync(request);
                        var (content, error) = await Helpers.Jellyseerr.SeerrHttpHelper.ReadResponseAsync(response, requestUri);
                        if (error != null)
                        {
                            _logger.Warning($"Failed to get requests from {trimmedUrl}: code={error.Code} status={error.HttpStatus} cf-ray={error.CfRay} — {error.Message}");
                            continue;
                        }

                        using var json = JsonDocument.Parse(content!);

                        if (!json.RootElement.TryGetProperty("results", out var results))
                        {
                            continue;
                        }

                        var items = new List<WatchlistItem>();

                        foreach (var item in results.EnumerateArray())
                        {
                            if (!BelongsToUser(item, userId))
                            {
                                continue;
                            }

                            var parsed = ParseRequestItem(item);
                            if (parsed != null)
                            {
                                items.Add(parsed);
                            }
                        }

                        return items;
                    }
                    catch (Exception ex)
                    {
                        _logger.Warning($"Failed to get requests from {trimmedUrl}: {ex.Message}");
                        continue;
                    }
                }
            }
            catch (Exception ex)
            {
                _logger.Error($"Error getting Seerr requests: {ex}");
            }

            return null;
        }

        private bool BelongsToUser(JsonElement requestElement, string jellyseerrUserId)
        {
            if (requestElement.TryGetProperty("requestedBy", out var requestedBy))
            {
                if (requestedBy.ValueKind == JsonValueKind.Number && requestedBy.TryGetInt32(out var idNumber))
                {
                    return string.Equals(idNumber.ToString(), jellyseerrUserId, StringComparison.OrdinalIgnoreCase);
                }

                if (requestedBy.ValueKind == JsonValueKind.String)
                {
                    var idStr = requestedBy.GetString();
                    if (!string.IsNullOrEmpty(idStr) && string.Equals(idStr, jellyseerrUserId, StringComparison.OrdinalIgnoreCase))
                    {
                        return true;
                    }
                }

                if (requestedBy.ValueKind == JsonValueKind.Object && requestedBy.TryGetProperty("id", out var idProp))
                {
                    if ((idProp.ValueKind == JsonValueKind.Number && idProp.TryGetInt32(out var objId) && string.Equals(objId.ToString(), jellyseerrUserId, StringComparison.OrdinalIgnoreCase)) ||
                        (idProp.ValueKind == JsonValueKind.String && string.Equals(idProp.GetString() ?? string.Empty, jellyseerrUserId, StringComparison.OrdinalIgnoreCase)))
                    {
                        return true;
                    }
                }
            }

            return false;
        }

        private WatchlistItem? ParseRequestItem(JsonElement requestElement)
        {
            int tmdbId = 0;
            string mediaType = "";

            if (requestElement.TryGetProperty("media", out var media))
            {
                if (media.TryGetProperty("tmdbId", out var tmdbProp))
                {
                    tmdbId = tmdbProp.GetInt32();
                }
                if (media.TryGetProperty("mediaType", out var mtProp) && mtProp.ValueKind == JsonValueKind.String)
                {
                    mediaType = mtProp.GetString() ?? "";
                }
            }

            if (tmdbId == 0 && requestElement.TryGetProperty("tmdbId", out var topTmdb))
            {
                tmdbId = topTmdb.GetInt32();
            }

            if (string.IsNullOrWhiteSpace(mediaType) && requestElement.TryGetProperty("mediaType", out var topMediaType) && topMediaType.ValueKind == JsonValueKind.String)
            {
                mediaType = topMediaType.GetString() ?? "";
            }

            if (tmdbId == 0 || string.IsNullOrWhiteSpace(mediaType))
            {
                return null;
            }

            return new WatchlistItem
            {
                TmdbId = tmdbId,
                MediaType = mediaType
            };
        }

        private class WatchlistItem
        {
            public int TmdbId { get; set; }
            public string MediaType { get; set; } = "movie";
        }

        [HttpGet("jellyseerr/settings/partial-requests")]
        [Authorize]
        public async Task<IActionResult> GetJellyseerrPartialRequestsSetting()
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.JellyseerrEnabled || string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
            {
                // previously returned 200+false, which made the
                // frontend silently flip the request modal to whole-season
                // mode. Returns 503 with structured `code` so the frontend
                // can keep its last-known state instead of regressing.
                _logger.Warning("Seerr integration is not configured or enabled.");
                return StatusCode(503, new { error = true, code = "disabled", message = "Seerr integration not configured." });
            }

            var urls = config.JellyseerrUrls.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
            var httpClient = Helpers.Jellyseerr.SeerrHttpHelper.CreateClient(_httpClientFactory);

            foreach (var url in urls)
            {
                var trimmedUrl = url.Trim();
                try
                {
                    var requestUri = $"{trimmedUrl.TrimEnd('/')}/api/v1/settings/main";
                    _logger.Info($"Fetching Seerr partial requests setting from: {requestUri}");

                    using var request = Helpers.Jellyseerr.SeerrHttpHelper.BuildRequest(
                        HttpMethod.Get, requestUri, config.JellyseerrApiKey);
                    using var response = await httpClient.SendAsync(request);
                    var (responseContent, error) = await Helpers.Jellyseerr.SeerrHttpHelper.ReadResponseAsync(response, requestUri);

                    if (error == null && responseContent != null)
                    {
                        using var settings = JsonDocument.Parse(responseContent);
                        var partialRequestsEnabled = false;
                        if (settings.RootElement.TryGetProperty("partialRequestsEnabled", out var prop))
                        {
                            partialRequestsEnabled = prop.GetBoolean();
                        }

                        var enableSpecialEpisodes = false;
                        if (settings.RootElement.TryGetProperty("enableSpecialEpisodes", out var specialProp))
                        {
                            enableSpecialEpisodes = specialProp.GetBoolean();
                        }

                        _logger.Info($"Seerr settings — partialRequests: {partialRequestsEnabled}, specialEpisodes: {enableSpecialEpisodes}");
                        return Ok(new { partialRequestsEnabled, enableSpecialEpisodes });
                    }

                    _logger.Warning($"Failed to fetch Seerr settings from {trimmedUrl}: code={error!.Code} status={error.HttpStatus} cf-ray={error.CfRay} — {error.Message}");
                }
                catch (Exception ex)
                {
                    _logger.Error($"Failed to connect to Seerr URL: {trimmedUrl}. Error: {ex.Message}");
                }
            }

            // don't silently default to false on outage — that
            // hides admin-configured "partial requests off" UX state. Return
            // 503 so the frontend can keep last-known state.
            _logger.Warning("Could not fetch Seerr settings from any URL — surfacing as 503 unreachable");
            return StatusCode(503, new
            {
                error = true,
                code = "unreachable",
                message = "Could not reach Seerr to read partial-requests setting."
            });
        }

        [HttpGet("tmdb/validate")]
        [Authorize]
        public async Task<IActionResult> ValidateTmdb([FromQuery] string apiKey)
        {
            // Admin-only: validates an arbitrary API key against TMDB. Any
            // authenticated user could otherwise use this as a free oracle
            // for testing leaked TMDB keys, matching the pattern in every
            // sibling validate endpoint (arr/validate/sonarr|radarr,
            // jellyseerr/validate).
            if (!IsAdminUser())
            {
                return Forbid();
            }

            if (string.IsNullOrWhiteSpace(apiKey))
            {
                return BadRequest(new { ok = false, message = "API key is missing" });
            }

            var httpClient = _httpClientFactory.CreateClient();
            try
            {
                var requestUri = $"https://api.themoviedb.org/3/configuration?api_key={Uri.EscapeDataString(apiKey)}";
                var response = await httpClient.GetAsync(requestUri);

                if (response.IsSuccessStatusCode)
                {
                    return Ok(new { ok = true });
                }

                if (response.StatusCode == System.Net.HttpStatusCode.Unauthorized)
                {
                    return Unauthorized(new { ok = false, message = "Invalid API Key." });
                }

                return StatusCode((int)response.StatusCode, new { ok = false, message = "Failed to connect to TMDB." });
            }
            catch (Exception ex)
            {
                _logger.Error($"Exception during TMDB API key validation: {ex.Message}");
                return StatusCode(500, new { ok = false, message = "Could not reach TMDB services." });
            }
        }

        [HttpGet("script")]
        public ActionResult GetMainScript() => GetScriptResource("js/plugin.js");
        [HttpGet("js/{**path}")]
        public ActionResult GetScript(string path) => GetScriptResource($"js/{path}");
        [HttpGet("Configuration/jeAdmin.css")]
        public ActionResult GetAdminStylesheet() => ServeConcatenated("jeAdmin.css", ".css", "text/css");

        [HttpGet("Configuration/jeAdmin.js")]
        public ActionResult GetAdminScript() => ServeConcatenated("jeAdmin.js", ".js", "application/javascript");

        /// <summary>
        /// The configuration page's own script: every Configuration/page/*.js in name order, inside one function so the
        /// files share a scope and add nothing to the window.
        /// </summary>
        [HttpGet("Configuration/page.js")]
        public ActionResult GetAdminPageScript() => ServeEmbedded(AdminResources("page.", ".js"), "application/javascript", "(() => {\n", "})();\n");

        private const string AdminResourcePrefix = "Jellyfin.Plugin.JellyfinEnhanced.Configuration.";

        private static IEnumerable<string> AdminResources(string folder, string ext)
            => Assembly.GetExecutingAssembly().GetManifestResourceNames()
                .Where(n => n.StartsWith(AdminResourcePrefix + folder, StringComparison.Ordinal) && n.EndsWith(ext, StringComparison.Ordinal))
                .OrderBy(n => n, StringComparer.Ordinal);

        // Engine file first, then every embedded Configuration/admin/*<ext> file (sorted), so adding a tab's sections or
        // styles never needs a route or csproj change.
        private ActionResult ServeConcatenated(string engineFile, string ext, string contentType)
            => ServeEmbedded(new[] { AdminResourcePrefix + engineFile }.Concat(AdminResources("admin.", ext)), contentType);

        private ActionResult ServeEmbedded(IEnumerable<string> names, string contentType, string before = "", string after = "")
        {
            var asm = Assembly.GetExecutingAssembly();
            var sb = new System.Text.StringBuilder(before);
            foreach (var name in names)
            {
                using var stream = asm.GetManifestResourceStream(name);
                if (stream == null) continue;
                using var reader = new StreamReader(stream);
                sb.Append(reader.ReadToEnd()).Append('\n');
            }

            sb.Append(after);
            var devMode = JellyfinEnhanced.Instance?.Configuration?.DevMode == true;
            Response.Headers["Cache-Control"] = devMode ? "no-store" : "public, max-age=31536000, immutable";
            return Content(sb.ToString(), contentType);
        }

        // [AllowAnonymous]: version is loaded by translations.js cache-buster pre-login.
        // Information disclosure of the plugin version is acceptable — Jellyfin core
        // exposes its own version pre-auth too. CVEs against JE are tracked publicly
        // so attackers do not need this endpoint to fingerprint a vulnerable version.
        [HttpGet("version")]
        public ActionResult GetVersion() => Content(JellyfinEnhanced.Instance?.Version.ToString() ?? "unknown");

        /// <summary>
        /// The ?v= value for assets served as immutable: the same key the injected script tag carries, read live so
        /// that a tab opened before an update can still ask for the new files. Anonymous like the tag itself.
        /// </summary>
        [HttpGet("cache-key")]
        public ActionResult GetCacheKey()
        {
            Response.Headers["Cache-Control"] = "no-store";
            return Content(JellyfinEnhanced.Instance?.ScriptCacheKey ?? "unknown");
        }

        [HttpGet("private-config")]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Authorize]
        public ActionResult GetPrivateConfig()
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
            {
                return StatusCode(503);
            }

            // Non-admin users receive an empty config object rather than a 403 so that the
            // client-side plugin initialises without error but never sees sensitive fields.
            if (!IsAdminUser())
            {
                return new JsonResult(new { });
            }

            return new JsonResult(BuildPrivateConfig(config));
        }

        /// <summary>
        /// The admin-only private config payload. Shared by /private-config and
        /// /bootstrap so the field list lives in one place; callers MUST gate on
        /// IsAdminUser() before calling this.
        /// </summary>
        private object BuildPrivateConfig(PluginConfiguration config)
        {
            // Check + log corruption so admins who never hit one of the action endpoints
            // still see a server-side error entry on private-config load.
            WarnIfArrInstancesCorrupt(config);

            return new
            {
                // For Arr Links (legacy single-instance fields, kept for backward compat)
                config.SonarrUrl,
                config.RadarrUrl,
                config.BazarrUrl,
                config.SonarrUrlMappings,
                config.RadarrUrlMappings,
                config.BazarrUrlMappings,

                // Shoko (single-instance, like Jellyseerr)
                config.ShokoUrl,
                config.ShokoUrlMappings,

                // Multi-instance Sonarr/Radarr (no API keys exposed). Enabled flag is exposed so
                // the config page can render a per-instance toggle and arr-links can filter
                // disabled instances from the dropdown without a round-trip.
                SonarrInstances = config.GetSonarrInstances().Select(i => new { i.Name, i.Url, i.UrlMappings, i.Enabled }),
                RadarrInstances = config.GetRadarrInstances().Select(i => new { i.Name, i.Url, i.UrlMappings, i.Enabled }),

                // Corruption flags so the frontend can surface a toast without waiting for an
                // action endpoint to round-trip a corruption error envelope.
                SonarrInstancesCorrupt = config.IsSonarrInstancesCorrupt(),
                RadarrInstancesCorrupt = config.IsRadarrInstancesCorrupt(),

                // What each Custom tag rule matches, by rule id (the chip tooltip's second line).
                CustomTagRuleSources = CustomTagRuleSourcesForAdmins(config),
            };
        }

        /// <summary>The Custom tag rules as every client may see them: id, label and icon, in table order.</summary>
        private static object[] CustomTagRulesForClients(PluginConfiguration config)
        {
            var matcher = CustomTagMatcher.For(config);
            return matcher.Rules.Select((rule, i) => (object)new { Id = matcher.Ids[i], rule.Label, rule.Icon }).ToArray();
        }

        /// <summary>The tag or collection each Custom tag rule matches, by id (admins only).</summary>
        private static object[] CustomTagRuleSourcesForAdmins(PluginConfiguration config)
        {
            var matcher = CustomTagMatcher.For(config);
            return matcher.Rules.Select((rule, i) => (object)new { Id = matcher.Ids[i], rule.Match, rule.Value }).ToArray();
        }

        /// <summary>The quality tag images for the web (label -> slug, version and size), or null when there are none.</summary>
        private static Dictionary<string, object>? PublicQualityTagImages()
        {
            var images = Services.PosterTags.QualityTagImageStore.Current;
            return images.Any
                ? images.All.ToDictionary(i => i.Label, i => (object)new { i.Slug, i.Version, i.Width, i.Height }, StringComparer.Ordinal)
                : null;
        }

        // [AllowAnonymous]: public-config is loaded by `loadLoginImageEarly` before
        // the user logs in, so we cannot gate the whole endpoint on [Authorize].
        // Instead, sensitive Seerr fields (BaseUrl, UrlMappings) are REDACTED for
        // unauthenticated callers — they only need login-screen toggles like
        // EnableLoginImage. Authenticated callers (any Jellyfin user) get the full
        // payload so client-side "Open in Seerr" deep links still work.
        [HttpGet("public-config")]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        public ActionResult GetPublicConfig()
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
            {
                return StatusCode(503);
            }

            return new JsonResult(BuildPublicConfig(config));
        }

        /// <summary>
        /// Publish item looks only for targets the caller can see. The library's
        /// user-aware lookup applies Jellyfin's library and parental access checks,
        /// including series targets whose scoped look is inherited by children.
        /// No shared response cache or ETag is used for this per-request projection.
        /// </summary>
        private List<TagLookItemOverride>? VisibleItemLooks(PluginConfiguration config)
        {
            if (User?.Identity?.IsAuthenticated != true) return null;
            var looks = TagLookValidation.NormalizeItemOverrides(config.TagLookItemOverrides);
            if (looks is null) return null;
            var id = UserHelper.GetCurrentUserId(User);
            var user = id.HasValue ? _userManager?.GetUserById(id.Value) : null;
            if (user is null || _libraryManager is null) return null;
            var visible = looks.Where(look => _libraryManager.GetItemById<BaseItem>(Guid.Parse(look.ItemId), user) is not null).ToList();
            return visible.Count == 0 ? null : visible;
        }

        /// <summary>
        /// The public config payload. Shared by /public-config and /bootstrap so the
        /// field list lives in one place. Redaction of the Seerr URLs is keyed on the
        /// CURRENT request's authentication state, exactly as /public-config does.
        /// </summary>
        private object BuildPublicConfig(PluginConfiguration config)
        {
            var (arrProgressActive, arrArrivalActive) = Services.ArrSearch.ArrProgressConfiguration.Gates(config);
            // Expose whether TMDB is configured as a boolean so all users
            // (including non-admin) can use TMDB-dependent features like
            // Reviews and Elsewhere without leaking the actual API key.
            var tmdbEnabled = !string.IsNullOrWhiteSpace(config.TMDB_API_KEY);

            // Same reasoning as tmdbEnabled above -- expose only whether an
            // MDBList key is configured, never the key itself.
            var mdblistEnabled = !string.IsNullOrWhiteSpace(config.MdblistApiKey);

            // Only authenticated callers see internal Seerr URLs — they're used by
            // client-side deep links and would otherwise leak network topology to
            // unauthenticated visitors hitting the login page.
            bool isAuthed = User?.Identity?.IsAuthenticated == true;

            // Maintenance banner state comes from the runtime state (in-memory), not just the
            // saved toggle: a scheduled window or a timed manual window is active without the
            // admin toggle being on, and carries its own message and end time for the countdown.
            var mmState = _maintenanceModeService.GetStatus();
            var mmActive = mmState.IsActive || config.MaintenanceModeEnabled;
            var mmMessage = mmState.IsActive && !string.IsNullOrWhiteSpace(mmState.Message)
                ? mmState.Message
                : config.MaintenanceModeMessage;

            string jellyseerrBaseUrl = string.Empty;
            string jellyseerrUrlMappings = string.Empty;
            if (isAuthed)
            {
                try
                {
                    if (!string.IsNullOrWhiteSpace(config.JellyseerrUrls))
                    {
                        jellyseerrBaseUrl = config.JellyseerrUrls
                            .Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)
                            .Select(u => u.Trim())
                            .FirstOrDefault() ?? string.Empty;
                    }
                }
                catch { /* ignore */ }
                jellyseerrUrlMappings = config.JellyseerrUrlMappings ?? string.Empty;
            }

            return new
            {
                // Jellyfin Enhanced Settings
                TmdbEnabled = tmdbEnabled,
                config.ToastDuration,
                config.HelpPanelAutocloseDelay,
                config.EnableCustomSplashScreen,
                config.SplashScreenImageUrl,

                // Jellyfin Elsewhere Settings
                config.ElsewhereEnabled,
                config.DEFAULT_REGION,
                config.DEFAULT_PROVIDERS,
                config.IGNORE_PROVIDERS,
                config.ElsewhereSeasonProviders,
                config.ElsewhereUseSeerrRegion,
                config.ElsewhereCustomBrandingText,
                config.ElsewhereCustomBrandingImageUrl,
                ElsewhereCustomBrandingIconVersion = GetElsewhereBrandingIconVersion(),
                config.ClearLocalStorageTimestamp,
                config.ClearTranslationCacheTimestamp,

                // Default User Settings
                config.AutoPauseEnabled,
                config.AutoResumeEnabled,
                config.AutoPipEnabled,
                config.AutoSkipIntro,
                config.AutoSkipOutro,
                config.AutoSkipRecap,
                config.AutoSkipPreview,
                config.AutoSkipCommercial,
                config.LongPress2xEnabled,
                config.SubtitleSyncButtonEnabled,
                config.PipButtonEnabled,
                config.JumpBackButtonEnabled,
                config.RandomButtonEnabled,
                config.RandomIncludeMovies,
                config.RandomIncludeShows,
                config.RandomUnwatchedOnly,
                config.RandomScopeCurrentContainer,
                config.ShowWatchProgress,
                config.WatchProgressDefaultMode,
                config.WatchProgressTimeFormat,
                config.ShowFileSizes,
                config.ShowItemBitrate,
                config.RemoveContinueWatchingEnabled,
                config.ShowAudioLanguages,
                config.Shortcuts,
                config.ShowReviews,
                config.ShowUserReviews,
                config.ReviewsExpandedByDefault,
                config.HideReviewsFromHiddenUsers,
                config.HideReviewsFromDisabledUsers,
                config.ShowAwards,
                config.ShowAnilistReviews,
                config.ReviewTranslationEnabled,
                ReviewTranslationServer = config.ReviewTranslationEnabled && !string.IsNullOrWhiteSpace(config.ReviewTranslationUrl),
                DoesTheDogDieEnabled = config.DoesTheDogDieEnabled && !string.IsNullOrWhiteSpace(config.DoesTheDogDieApiKey),
                MdblistEnabled = mdblistEnabled,
                config.MdblistRatingsEnabled,
                config.MdblistRatingsShowOnItemDetails,
                config.MdblistRatingsSources,
                config.MdblistRatingsShowPercentSymbol,
                config.MdblistRatingsScale,
                config.MdblistRatingsSourceScales,
                config.MdblistRatingsScaleOnPosters,
                config.ShowReleaseDates,
                config.ShowUserRatingOnPosters,
                config.ShowUserRatingDash,
                config.PauseScreenEnabled,
                config.PauseScreenDelaySeconds,
                config.ShowPlaybackRatingBadge,
                config.NativePosterTagsEnabled,
                TagStyleWebActive = config.TagStylesEnabled && config.TagStyleTarget is "web" or "both"
                    && (config.TagStylesAllowUserPreset || !TagStyleSet.Parse(config.TagStyleOverrides, config.TagStylePreset).IsEmpty),
                // Tag Styles: user presets
                TagStylesAllowUserPreset = config.TagStylesEnabled && config.TagStylesAllowUserPreset,
                TagStylePreset = TagStyleKeys.NormalizePreset(config.TagStylePreset),
                config.QualityTagsEnabled,
                config.ShowResolutionTag,
                config.ShowSourceTag,
                // Source and edition defaults.
                config.ShowEditionTag,
                config.ShowRuntimeTag,
                config.ShowVersionsTag,
                config.ShowBitrateTag,
                config.ShowAspectRatioTag,
                config.ShowFrameRateTag,
                config.EditionTagOrder,
                config.RuntimeTagOrder,
                config.VersionsTagOrder,
                config.BitrateTagOrder,
                config.AspectRatioTagOrder,
                config.FrameRateTagOrder,
                config.ShowLowQualitySourceTag,
                config.ShowDynamicRangeTag,
                config.ShowSpecialFormatTag,
                config.ShowVideoCodecTag,
                config.ShowAudioInfoTag,
                config.ResolutionTagOrder,
                config.SourceTagOrder,
                config.DynamicRangeTagOrder,
                config.SpecialFormatTagOrder,
                config.VideoCodecTagOrder,
                config.AudioInfoTagOrder,
                config.GenreTagsEnabled,
                config.LanguageTagsEnabled,
                config.RatingTagsEnabled,
                config.AgeRatingTagsEnabled,
                config.LogoTagsEnabled,
                config.StatusTagsEnabled,
                config.AwardsTagsEnabled,
                config.AwardsTagsPosition,
                config.AwardsTagsImdb,
                config.AwardsTagsCertifiedFresh,
                config.AwardsTagsOscar,
                config.AwardsTagsEmmy,
                config.AwardsTagsLetterboxd,
                config.CustomTagsEnabled,
                config.PeopleTagsEnabled,
                config.DisableAllShortcuts,
                config.DefaultSubtitleStyle,
                config.DefaultSubtitleSize,
                config.DefaultSubtitleFont,
                config.DefaultSubtitleTextEffect,
                config.DisableCustomSubtitleStyles,
                config.DefaultLanguage,
                // Overlay positions
                config.QualityTagsPosition,
                config.GenreTagsPosition,
                config.LanguageTagsPosition,
                config.LanguageTagsPriority,
                config.LanguageTagsPriorityStrict,
                config.LanguageTagsMergeRegions,
                config.QualityTagsPreferredAudioLanguage,
                SeriesQualityAggregation = Services.SeriesQualityAggregation.Normalize(config.SeriesQualityAggregation),
                config.QualityHideSdr,
                QualityMinimumResolution = QualityDisplayRules.Minimum(config.QualityMinimumResolution),
                QualityHdrDisplayMode = QualityDisplayRules.Mode(config.QualityHdrDisplayMode),
                QualityVideoCodecDisplayMode = QualityDisplayRules.Mode(config.QualityVideoCodecDisplayMode),
                QualityAudioDisplayMode = QualityDisplayRules.Mode(config.QualityAudioDisplayMode),
                config.QualityTagsAudioLanguageFromUser,
                config.RatingTagsPosition,
                config.RatingTagsOnMovies,
                config.RatingTagsOnSeries,
                config.RatingTagsOnSeasons,
                config.RatingTagsOnEpisodes,
                config.RatingTagsOnContinueWatching,
                config.RatingTagsOnNextUp,
                config.RatingTagsShowCommunity,
                config.RatingTagsShowCritic,
                // Multi-source rating defaults.
                RatingTagsSources = RatingSourceSettings.Defaults(config),
                RatingTagsMinScore = RatingSourceSettings.NormalizeMinimum(config.RatingTagsMinScore),
                config.RatingTagsColorByScore,
                // Language Tags display starting defaults (normalized)
                config.LanguageTagsShowAudio,
                config.LanguageTagsShowSubtitles,
                LanguageTagsStyle = LanguageTagDisplay.NormalizeStyle(config.LanguageTagsStyle),
                LanguageTagsCountBadge = LanguageTagDisplay.NormalizeCountBadge(config.LanguageTagsCountBadge),
                config.AgeRatingTagsPosition,
                // Logos group: its starting corner and the administrator's (read-only) choices.
                config.LogoTagsPosition,
                LogoTagsMovieMode = LogoTagRules.MovieMode(config.LogoTagsMovieMode),
                LogoTagsSeriesMode = LogoTagRules.SeriesMode(config.LogoTagsSeriesMode),
                LogoTagsMaxLogos = LogoTagRules.Max(config.LogoTagsMaxLogos),
                config.StatusTagsPosition,
                // Custom tag group: starting corner and rules.
                config.CustomTagsPosition,
                // Rule ids, labels and icons only: the tag or collection a rule matches is
                // admin-only (CustomTagRuleSources in the private config).
                CustomTagRules = CustomTagRulesForClients(config),
                config.StatusTagsJustAdded,
                config.StatusTagsNewRelease,
                config.StatusTagsTrending,
                config.StatusTagsSchedule,
                config.StatusTagsMilestones,
                config.StatusTagsSeriesStatus,
                config.StatusTagsScenes,
                // Leaving soon / direct-play families: starting values, and whether a
                // Leaving soon source is set (never its URL, key or collection names).
                config.StatusTagsLeaving,
                config.StatusTagsDirectPlay,
                LeavingSoonAvailable = Services.LeavingSoonService.Configured(config),
                // Whether administrators can mark, keep and postpone removals from the item menu (the actions
                // switch and a Maintainerr URL); the rows themselves are admin-only on the server.
                MaintainerrActionsAvailable = Services.MaintainerrActions.Enabled(config) || Services.ReclaimerrActions.Enabled(config),
                // Whether anyone signed in can ask for a removal (Reclaimerr, as their linked account through its trusted-proxy sign-in).
                RemovalRequestsAvailable = Services.ReclaimerrActions.RequestsEnabled(config),
                LeavingSoonProvider = Services.LeavingSoonService.UsesReclaimerr(config) ? "reclaimerr" : "maintainerr",
                config.StatusTagsOnCollections,
                config.StatusTagsJustAddedDays,
                config.StatusTagsNewReleaseDays,
                // Poster tag layout starting defaults (normalized; null = built-in)
                TagLayout = TagLayoutRules.NormalizeLayout(config.TagLayout),
                TagLayouts = TagLayoutRules.NormalizeProfiles(config.TagLayouts),
                TagGroupOrder = TagLayoutRules.NormalizeOrder(config.TagGroupOrder),
                TagGroupCaps = TagLayoutRules.NormalizeCaps(config.TagGroupCaps),
                TagGroupScopes = TagLayoutRules.NormalizeScopes(config.TagGroupScopes),
                // Hidden tags: Tag Styles labels whose chips never draw (normalized; null = none), and the
                // ratings on hidden age rating boards, which the web matches badges by
                TagHiddenValues = TagHiddenRules.Normalize(config.TagHiddenValues),
                TagHiddenAgeRatings = TagHiddenRules.HiddenAgeRatings(TagHiddenRules.Normalize(config.TagHiddenValues)),
                // Tag text: the chip text an administrator set instead of a tag's own (canonical JSON; null = none)
                TagTextOverrides = TagTextRules.Normalize(config.TagTextOverrides),
                // Quality tag images (#958): label -> the image the web shows instead of that chip's text (null = none)
                QualityTagImages = PublicQualityTagImages(),
                TagLabelDensity = TagLayoutRules.NormalizeDensity(config.TagLabelDensity),
                TagScale = TagLayoutRules.NormalizeScale(config.TagScale),
                TagGap = TagLayoutRules.NormalizeGap(config.TagGap),
                TagEdgeSpacing = TagLayoutRules.NormalizeEdgeSpacing(config.TagEdgeSpacing) ?? "default",
                // Tag look rules starting default (normalized; null = none)
                TagLookRules = TagLookValidation.NormalizeRules(config.TagLookRules),
                // Server-wide per-item looks (normalized; null = none): ids and looks only,
                // and only for signed-in callers (item ids are not for the login page).
                TagLookItemOverrides = VisibleItemLooks(config),
                // Per-shape tag looks starting default (normalized; null = none)
                TagShapeOverrides = TagShapeRules.NormalizeDefaults(config.TagShapeOverrides),
                config.ShowRatingInPlayer,

                config.TagsCacheTtlDays,
                config.DisableTagsOnSearchPage,
                config.TagsHideOnHover,
                config.TagCacheServerMode,
                config.EnableTagsLocalStorageFallback,

                // Seerr Search Settings
                config.JellyseerrEnabled,
                config.JellyseerrShowSearchResults,
                config.JellyseerrSearchExcludeLibraryItems,
                config.JellyseerrShowReportButton,
                config.JellyseerrShowIssueIndicator,
                config.JellyseerrEnable4KRequests,
                config.JellyseerrEnable4KTvRequests,
                config.ShowCollectionsInSearch,
                config.JellyseerrShowAdvanced,
                config.JellyseerrSingleSeasonRequestOnly,
                config.JellyseerrShowQuotaInfo,
                config.ShowElsewhereOnJellyseerr,
                config.JellyseerrUseMoreInfoModal,
                config.JellyseerrAvailablePosterLinksToJellyfin,
                config.AddRequestedMediaToWatchlist,
                config.SyncJellyseerrWatchlist,
                config.JellyseerrAutoImportUsers,
                config.JellyseerrShowSimilar,
                config.JellyseerrShowRecommended,
                config.JellyseerrShowRequestMoreOnSeries,
                config.JellyseerrShowNetworkDiscovery,
                config.JellyseerrFilterYear,
                config.JellyseerrFilterScore,
                config.JellyseerrFilterVotes,
                config.JellyseerrFilterRuntime,
                config.JellyseerrFilterGenres,
                config.JellyseerrFilterLanguage,
                config.JellyseerrFilterContentRating,
                config.JellyseerrFilterStreaming,
                config.JellyseerrFilterKeywords,
                config.JellyseerrFilterRole,
                config.JellyseerrShowGenreDiscovery,
                config.JellyseerrShowTagDiscovery,
                config.JellyseerrShowPersonDiscovery,
                config.JellyseerrShowCollectionDiscovery,
                config.JellyseerrShowDetailPageLink,
                config.JellyseerrShowDetailPageLinkAsText,
                config.JellyseerrExcludeLibraryItems,
                config.JellyseerrExcludeBlocklistedItems,
                config.JellyseerrDisableCache,
                JellyseerrBaseUrl = jellyseerrBaseUrl,
                JellyseerrUrlMappings = jellyseerrUrlMappings,

                // Bookmarks Settings
                config.BookmarksEnabled,
                config.BookmarksUsePluginPages,
                config.BookmarksUseCustomTabs,
                config.BookmarksUseNativeTab,

                // Arr Links Settings
                config.ArrLinksEnabled,
                config.ShowArrLinksAsText,
                config.ArrLinksShowStatusSingle,

                // Arr Search Settings
                config.ArrSearchEnabled,
                config.ArrSearchManageEnabled,
                ArrProgressActive = arrProgressActive,
                ArrArrivalActive = arrArrivalActive,

                // Arr Tags Sync Settings
                config.ArrTagsSyncEnabled,
                config.ArrTagsPrefix,
                config.ArrTagsShowAsLinks,
                config.ArrTagsLinksFilter,
                config.ArrTagsLinksHideFilter,

                // Audio Language Tags Sync Settings
                config.AudioLanguageTagSyncEnabled,
                config.AudioLanguageTagPrefix,
                config.AudioLanguageTagShowAsLinks,

                // Letterboxd Settings
                config.LetterboxdEnabled,
                config.ShowLetterboxdLinkAsText,
                // Metadata Icons (Druidblack)
                config.MetadataIconsEnabled,

                // Icon Settings
                config.UseIcons,
                config.IconStyle,

                // Extras Settings
                config.ColoredRatingsEnabled,
                config.ThemeSelectorEnabled,
                config.ColoredActivityIconsEnabled,
                config.PluginIconsEnabled,
                config.EnableLoginImage,
                config.ActiveStreamsEnabled,
                config.ActiveStreamsAllUsers,
                config.AnalyticsEnabled,
                config.AnalyticsShareUsageCounts,

                // Requests Page Settings
                config.DownloadsPageEnabled,
                config.DownloadsPageShowIssues,
                config.ShowDownloadsInRequests,
                config.DownloadsUsePluginPages,
                config.DownloadsUseCustomTabs,
                config.DownloadsUseNativeTab,
                config.DownloadsPagePollingEnabled,
                config.DownloadsPollIntervalSeconds,
                config.DownloadsFilterByUserRequests,
                config.DownloadsShowHistory,
                config.DownloadsHistoryAdminOnly,
                config.DownloadsTabBadgeEnabled,
                config.DownloadsTabBadgeAccent,
                config.DownloadsStatusBadgeEnabled,
                config.DownloadsStatusBadgeAccent,

                // Calendar Page Settings
                config.CalendarPageEnabled,
                config.CalendarUseCustomTabs,
                config.CalendarUsePluginPages,
                config.CalendarUseNativeTab,
                config.CalendarFirstDayOfWeek,
                config.CalendarTimeFormat,
                config.CalendarHighlightFavorites,
                config.CalendarHighlightWatchedSeries,
                config.CalendarFilterByLibraryAccess,
                config.CalendarShowOnlyRequested,
                config.CalendarForceOnlyRequested,
                ShokoConfigured = config.IsShokoConfigured(),

                // Recommendations Page Settings
                config.RecommendationsPageEnabled,
                config.RecommendationsUseCustomTabs,
                config.RecommendationsUseNativeTab,

                // Activity Feed Settings
                config.ActivityFeedEnabled,
                config.ActivityFeedUseCustomTabs,
                config.ActivityFeedUseNativeTab,
                config.ActivityFeedShowWatched,
                config.ActivityFeedShowFavorited,
                config.ActivityFeedShowReviewed,
                config.ActivityFeedShowActiveStreams,

                // Hidden Content Settings
                config.HiddenContentEnabled,
                config.HiddenContentUsePluginPages,
                config.HiddenContentUseCustomTabs,
                config.HiddenContentUseNativeTab,
                config.HiddenContentAdmin,

                // Catch Up Page Settings
                config.CatchUpEnabled,
                config.CatchUpUsePluginPages,
                config.CatchUpUseCustomTabs,
                config.CatchUpUseNativeTab,
                // Leaving soon page placement
                config.LeavingSoonPageEnabled,
                config.LeavingSoonPageUsePluginPages,
                config.LeavingSoonPageUseCustomTabs,
                config.LeavingSoonPageUseNativeTab,

                // Maintenance Mode
                MaintenanceModeEnabled = mmActive,
                MaintenanceModeMessage = mmMessage,
                // UTC ISO timestamp (or null when open-ended) so the banner can count down.
                MaintenanceModeEndsAt = mmState.IsActive ? mmState.EndsAt : null,
                config.MaintenanceModeAction,
                // Derived, never the raw value: the stored setting can be a
                // JSON array of real user GUIDs, and this endpoint is
                // anonymous (pre-login). No client script reads this field —
                // enforcement is server-side — so only the shape is exposed.
                MaintenanceModeAffectedUsers = PluginConfiguration.DeriveAffectedUsersShape(config.MaintenanceModeAffectedUsers),

                // Spoiler Guard — frontend uses these to decide whether the per-show toggle appears.
                config.SpoilerBlurEnabled,
                config.SpoilerBlurIntensity,
                config.SpoilerBlurStrictRefresh,
                // Strip-policy fields drive the per-user override UI — only
                // admin-enabled categories surface an opt-out toggle.
                SpoilerStripSeriesOverview = config.SpoilerStripSeriesOverview ?? config.SpoilerStripOverview,
                config.SpoilerStripOverview,
                config.SpoilerStripTags,
                config.SpoilerStripChapters,
                config.SpoilerStripTaglines,
                config.SpoilerStripRatings,
                config.SpoilerStripPremiereDate,
                config.SpoilerReplaceTitle,
                config.SpoilerStripCast,
                config.SpoilerStripReviews,
                // Gates the per-user "Seek previews" opt-out row.
                config.SpoilerBlurTrickplay,
                config.SpoilerKeepSeasonPosters,
                // Advanced category reveals: clients only need the master flag
                // (to gate the per-user opt-out row in the settings panel);
                // the six per-category strip toggles are server-only strip
                // policy and are deliberately not exposed.
                config.SpoilerAdvancedMode,
            };
        }

        /// <summary>
        /// One-request client bootstrap: everything plugin.js used to fetch in its
        /// first two stages (version, public config, admin-only private config,
        /// delivery-plugin presence, the five per-user documents) plus the ordered
        /// component-script list. Every part reuses the builder behind the
        /// corresponding standalone endpoint, so the shapes are identical and the
        /// existing endpoints stay as they are for the config page, other callers
        /// and clients that cached an older plugin.js.
        ///
        /// Security: [Authorize] (no anonymous variant — the login screen keeps
        /// using /public-config); the private config is included only when the
        /// caller passes the same IsAdminUser() gate as /private-config (null
        /// otherwise); the user documents are always those of the TOKEN's user —
        /// there is no userId parameter to point elsewhere.
        /// </summary>
        [HttpGet("bootstrap")]
        [Authorize]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        public ActionResult GetBootstrap()
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
            {
                return StatusCode(503);
            }

            var userId = UserHelper.GetCurrentUserId(User);
            if (!userId.HasValue)
            {
                return Forbid();
            }

            // UserConfigurationManager expects folder names in N format (without dashes),
            // matching AuthorizeUserConfigAccess.
            var authorizedUserId = userId.Value.ToString("N");

            // This page load's tag pipeline is about to ask for a tag-cache delta: if the caller reads the
            // tag cache and their access set has expired, start computing it now (in the background; the
            // response neither waits for it nor carries anything from it).
            if (config.TagCacheServerMode)
            {
                var tokenUserId = userId.Value;
                var users = _userManager;
                _tagCacheService?.WarmUserAccess(tokenUserId, () => users.GetUserById(tokenUserId));
            }

            IReadOnlyList<string>? componentScripts = null;
            try
            {
                componentScripts = Services.ClientScriptBundle.GetComponentScripts();
            }
            catch (Exception ex)
            {
                // The client falls back to fetching js/component-scripts.json itself.
                _logger.Error($"Bootstrap: could not read the component-script manifest: {ex.Message}");
            }

            System.Text.Json.JsonElement? componentGroups = null;
            try
            {
                componentGroups = Services.ClientScriptBundle.GetComponentGroupsDocument();
            }
            catch (Exception ex)
            {
                // The client then loads the whole manifest as one group.
                _logger.Error($"Bootstrap: could not read the component-group file: {ex.Message}");
            }

            var isAdmin = IsAdminUser();

            return new JsonResult(new
            {
                Version = JellyfinEnhanced.Instance?.Version.ToString() ?? "unknown",
                // Lets the client confirm the payload belongs to the user it expects
                // (a token swap during a user switch must never be applied silently).
                UserId = authorizedUserId,
                PublicConfig = BuildPublicConfig(config),
                PrivateConfig = isAdmin ? BuildPrivateConfig(config) : null,
                // Per-user answer the anonymous public config cannot carry: whether this
                // user may read active-streams/sessions (the allow list is never sent).
                ActiveStreamsAllowed = CanReadActiveSessions(config, isAdmin, userId.Value),
                // Same name checks the client used to run against GET /Plugins.
                HasCustomTabs = IsPluginInstalled("Custom Tabs"),
                HasPluginPages = IsPluginInstalled("Plugin Pages"),
                UserSettings = new
                {
                    Settings = TryLoadUserDocument("settings.json", authorizedUserId, () => LoadUserSettingsDocument(authorizedUserId)),
                    Shortcuts = TryLoadUserDocument("shortcuts.json", authorizedUserId, () => LoadSavedWholeDocument<UserShortcuts>(authorizedUserId, "shortcuts.json")),
                    Bookmark = TryLoadUserDocument("bookmark.json", authorizedUserId, () => _userConfigurationManager.GetUserConfiguration<UserBookmark>(authorizedUserId, "bookmark.json")),
                    Elsewhere = TryLoadUserDocument("elsewhere.json", authorizedUserId, () => _userConfigurationManager.GetUserConfiguration<ElsewhereSettings>(authorizedUserId, "elsewhere.json")),
                    HiddenContent = TryLoadUserDocument("hidden-content.json", authorizedUserId, () => LoadUserHiddenContentDocument(authorizedUserId)),
                },
                ComponentScripts = componentScripts,
                // The "groups" array of js/component-groups.json: which modules
                // load together and on demand. Null when the file is unusable.
                ComponentGroups = componentGroups,
                Prefetched = BuildBootstrapPrefetched(config, userId.Value, authorizedUserId, isAdmin),
            });
        }

        /// <summary>
        /// Small answers the component modules ask for on every page load, carried
        /// in the bootstrap so they cost no request of their own. Each value is the
        /// exact body of its standalone endpoint (which stays for every other
        /// caller) under the same gate, or null when that endpoint would be needed
        /// anyway: the feature is off, the caller may not read it, or answering
        /// would mean an upstream round trip (Seerr) or a failure the endpoint
        /// reports itself (a corrupt Spoiler Guard file). The client takes each
        /// value at most once and only shortly after the response, and otherwise
        /// asks the endpoint as before.
        ///   SpoilerBlurSeries    — GET spoiler-blur/series (the caller's own state)
        ///   SeerrUserStatus      — GET jellyseerr/user-status, when no Seerr lookup is needed
        ///   SeerrStatus          — GET jellyseerr/status, from the 30-second probe cache only
        ///   ActiveStreamSessions — GET active-streams/sessions, admins, ActiveStreamsAllUsers or TrustedUsers
        ///   TagStripRevision     — the StripRevision POST tag-data answers carry (no endpoint of its
        ///                          own), null when the Spoiler Guard state could not be read
        /// </summary>
        private object BuildBootstrapPrefetched(PluginConfiguration config, Guid userId, string authorizedUserId, bool isAdmin)
        {
            UserSpoilerBlur? spoilerBlurSeries = null;
            object? seerrUserStatus = null;
            object? seerrStatus = null;
            List<object>? activeStreamSessions = null;

            if (config.SpoilerBlurEnabled)
            {
                spoilerBlurSeries = TryReadSpoilerBlurStateForBootstrap(authorizedUserId);
            }

            // Lets the web batch fallback check what it kept from earlier pages before
            // its first request (tags/tag-pipeline.js); unknown when the state is unreadable.
            string? tagStripRevision = !Services.SpoilerTagDataStripper.IsConfigured(config)
                ? Services.SpoilerTagDataStripper.NoTagStrip
                : spoilerBlurSeries == null
                    ? null
                    : Services.SpoilerTagDataStripper.TagStripRevision(Services.SpoilerTagDataStripper.CreatePolicy(config, spoilerBlurSeries));

            if (config.JellyseerrEnabled)
            {
                // Same "D"-format id GetJellyseerrUserStatus reads from the token.
                seerrUserStatus = TryBuildSeerrUserStatusWithoutLookup(config, userId.ToString(), isAdmin);

                // Asked at startup by the issue reporter only.
                if (config.JellyseerrShowReportButton)
                {
                    var reachable = TryGetCachedSeerrReachability();
                    if (reachable.HasValue)
                    {
                        seerrStatus = SeerrStatusResponse(reachable.Value);
                    }
                }
            }

            if (CanReadActiveSessions(config, isAdmin, userId))
            {
                try
                {
                    activeStreamSessions = BuildActiveSessionList(isAdmin);
                }
                catch (Exception ex)
                {
                    _logger.Warning($"Bootstrap: could not list active sessions: {ex.Message}");
                }
            }

            return new
            {
                SpoilerBlurSeries = spoilerBlurSeries,
                SeerrUserStatus = seerrUserStatus,
                SeerrStatus = seerrStatus,
                ActiveStreamSessions = activeStreamSessions,
                TagStripRevision = tagStripRevision,
            };
        }

        /// <summary>
        /// Loads one per-user document for the bootstrap payload. A failure yields
        /// null (the client then applies the same defaults it uses when the
        /// standalone endpoint fails) instead of failing the whole bootstrap.
        /// </summary>
        private object? TryLoadUserDocument(string fileName, string authorizedUserId, Func<object> load)
        {
            try
            {
                return load();
            }
            catch (Exception ex)
            {
                _logger.Error($"Bootstrap: failed to load {fileName} for {ResolveUserDisplay(authorizedUserId)}: {ex.Message}");
                return null;
            }
        }

        /// <summary>
        /// Reads a per-user document the client saves whole (hidden-content.json, shortcuts.json).
        /// The lenient read answers an empty document for a file it cannot read, and the client's
        /// next save would then replace the stored list with that one change, so this read throws
        /// instead (the bootstrap answers null, the endpoint an error). A read error, such as a
        /// lock or a network share, leaves the file as it is. Content that does not parse is moved
        /// aside first, as the save path already does, so the next read starts from the defaults
        /// instead of failing on every page load.
        /// </summary>
        private T LoadSavedWholeDocument<T>(string authorizedUserId, string fileName) where T : new()
        {
            try
            {
                return _userConfigurationManager.GetUserConfigurationStrict<T>(authorizedUserId, fileName, quarantineCorrupt: false);
            }
            catch (Exception ex) when (ex is InvalidDataException || ex is Newtonsoft.Json.JsonException)
            {
                // Every writer of these files holds this lock, so a save cannot replace the file
                // between the read below and moving it aside.
                lock (_userConfigurationManager.GetUserFileLock(authorizedUserId, fileName))
                {
                    try
                    {
                        // Read again: a save may have replaced the file since the first read.
                        return _userConfigurationManager.GetUserConfigurationStrict<T>(authorizedUserId, fileName, quarantineCorrupt: false);
                    }
                    catch (Exception again) when (again is InvalidDataException || again is Newtonsoft.Json.JsonException)
                    {
                        _userConfigurationManager.QuarantineUserConfiguration(authorizedUserId, fileName);
                        throw;
                    }
                }
            }
        }

        /// <summary>
        /// Whether a plugin with exactly this name is loaded and running right now. A plugin
        /// that is disabled (after the restart that unloads it) or failed to load serves
        /// nothing, so the client must treat it as absent; one disabled, deleted or updated
        /// but not yet restarted is still loaded and serving, so it counts as present.
        /// </summary>
        private bool IsPluginInstalled(string name)
        {
            try
            {
                return _pluginManager.Plugins.Any(p => string.Equals(p.Name, name, StringComparison.Ordinal)
                    && p.Instance != null);
            }
            catch (Exception ex)
            {
                _logger.Warning($"Bootstrap: could not enumerate installed plugins: {ex.Message}");
                return false;
            }
        }

        /// <summary>
        /// The concatenated component scripts (see Services/ClientScriptBundle):
        /// the groups named by <paramref name="g"/> ("core,tags"), or the whole
        /// manifest without it. An unknown, repeated or malformed group list is 404.
        /// Same headers as GetScriptResource: immutable in production (the URL
        /// carries the cache key), no-store and rebuilt per request in dev mode.
        /// </summary>
        [HttpGet("bundle.js")]
        public ActionResult GetScriptBundle([FromQuery] string? g = null) => GetScriptBundleResource(map: false, g);

        [HttpGet("bundle.js.map")]
        public ActionResult GetScriptBundleMap([FromQuery] string? g = null) => GetScriptBundleResource(map: true, g);

        private ActionResult GetScriptBundleResource(bool map, string? groupList)
        {
            var plugin = JellyfinEnhanced.Instance;
            if (plugin == null)
            {
                return StatusCode(503);
            }

            var devMode = plugin.Configuration?.DevMode == true;
            byte[] script, sourceMap;
            try
            {
                if (groupList == null)
                {
                    (script, sourceMap) = Services.ClientScriptBundle.GetBundle(plugin.ScriptCacheKey, rebuild: devMode, _logger);
                }
                else
                {
                    var groups = Services.ClientScriptBundle.ParseGroupRequest(groupList);
                    if (groups == null)
                    {
                        return NotFound();
                    }

                    (script, sourceMap) = Services.ClientScriptBundle.GetGroupBundle(plugin.ScriptCacheKey, groups, rebuild: devMode, _logger);
                }
            }
            catch (Exception ex)
            {
                // The client falls back to loading the component scripts individually.
                _logger.Error($"Failed to build the component bundle: {ex.Message}");
                return StatusCode(500);
            }

            Response.Headers["Cache-Control"] = devMode ? "no-store" : "public, max-age=31536000, immutable";
            return map
                ? File(sourceMap, "application/json")
                : File(script, "application/javascript");
        }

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

            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || string.IsNullOrEmpty(config.TMDB_API_KEY))
            {
                return StatusCode(503, "TMDB API key is not configured.");
            }

            var tmdbCallerId = UserHelper.GetCurrentUserId(User)?.ToString();
            var queryString = HttpContext.Request.QueryString;
            if (_parentalFilter.TryGetRestrictedPolicy(tmdbCallerId, out _, _requestUsers.Get))
            {
                // Kestrel decodes %3F in the path, so a query (even a double-encoded
                // append_to_response) can arrive inside apiPath. Restricted users get
                // plain path characters only.
                if (apiPath.IndexOfAny(new[] { '?', '%', '&', '#', ';', '=', '\\' }) >= 0)
                {
                    return ParentalBlockedResult();
                }

                // The route captures only the path; the query matters too. Work on the
                // DECODED keys so percent-encoding (append%5Fto%5Fresponse) can't slip
                // a title list past the classifier, and forward only a small set of
                // harmless parameters, rebuilt from the decoded values.
                var allowedKeys = new[] { "language", "page", "region", "include_adult", "query" };
                var decodedQuery = string.Join("&", HttpContext.Request.Query
                    .Where(kv => allowedKeys.Contains(kv.Key, StringComparer.OrdinalIgnoreCase))
                    .Select(kv => $"{Uri.EscapeDataString(kv.Key)}={Uri.EscapeDataString(kv.Value.ToString())}"));
                if (HttpContext.Request.Query.Keys.Any(k => !allowedKeys.Contains(k, StringComparer.OrdinalIgnoreCase)))
                {
                    return ParentalBlockedResult();
                }
                switch (Services.SeerrParentalFilter.ClassifyTmdbPassthrough(apiPath + (decodedQuery.Length > 0 ? "?" + decodedQuery : string.Empty), out var gatedType, out var gatedId))
                {
                    case Services.SeerrParentalFilter.TmdbAccess.Deny:
                        return ParentalBlockedResult();
                    case Services.SeerrParentalFilter.TmdbAccess.GateTitle:
                        if (await _parentalFilter.IsBlockedAsync(gatedType, gatedId, tmdbCallerId, default, _requestUsers.Get))
                        {
                            return ParentalBlockedResult();
                        }
                        break;
                }
                queryString = decodedQuery.Length > 0 ? new QueryString("?" + decodedQuery) : QueryString.Empty;
            }

            try
            {
                // Gating above has already run for this caller; the server cache is
                // keyed on what goes upstream (see TmdbResponseCache for why that
                // is account-safe).
                // bundle: a cold title lookup (or one of its release dates /
                // watch providers / reviews) fetches the whole set in one
                // TMDB call, which the details page's sibling requests join.
                var response = await _tmdbResponseCache.GetAsync(apiPath, queryString.ToString(), config.TMDB_API_KEY, HttpContext.RequestAborted, bundle: true);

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
                    if (Services.TmdbResponseCache.IfNoneMatchMatches(Request.Headers["If-None-Match"], response.ETag))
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
            catch (Exception ex)
            {
                _logger.Error($"Failed to proxy TMDB request for '{apiPath}{queryString}'. Error: {ex}");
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

            if (!Services.WatchProvidersBatch.TryParseItems(items, out var requested, out var itemsError))
            {
                return BadRequest(itemsError);
            }

            var regionCode = string.IsNullOrEmpty(region) ? Services.WatchProvidersBatch.DefaultRegion(config.DEFAULT_REGION) : region;
            if (!Services.WatchProvidersBatch.IsValidRegion(regionCode))
            {
                return BadRequest("Invalid region.");
            }

            var apiKey = config.TMDB_API_KEY;
            var callerId = UserHelper.GetCurrentUserId(User)?.ToString();
            var restricted = _parentalFilter.TryGetRestrictedPolicy(callerId, out _, _requestUsers.Get);
            var aborted = HttpContext.RequestAborted;
            var results = new ConcurrentDictionary<string, List<Services.WatchProvidersBatch.Provider>?>(StringComparer.Ordinal);
            using var slots = new SemaphoreSlim(6);
            var failures = 0;
            string? lastError = null;

            async Task LoadAsync(Services.WatchProvidersBatch.Item item)
            {
                await slots.WaitAsync(aborted).ConfigureAwait(false);
                try
                {
                    // The same per-caller parental gating the passthrough applies to
                    // {type}/{id}/watch/providers; anything refused stays null.
                    if (restricted)
                    {
                        switch (Services.SeerrParentalFilter.ClassifyTmdbPassthrough(item.ApiPath, out var gatedType, out var gatedId))
                        {
                            case Services.SeerrParentalFilter.TmdbAccess.Deny:
                                return;
                            case Services.SeerrParentalFilter.TmdbAccess.GateTitle:
                                if (await _parentalFilter.IsBlockedAsync(gatedType, gatedId, callerId, aborted, _requestUsers.Get).ConfigureAwait(false))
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
                            results[item.Key] = Services.WatchProvidersBatch.ExtractSeerrFlatrate(seerrJson, regionCode);
                        }
                        return;
                    }

                    var response = await _tmdbResponseCache.GetAsync(item.ApiPath, string.Empty, apiKey, aborted).ConfigureAwait(false);
                    if (response.IsSuccess)
                    {
                        results[item.Key] = Services.WatchProvidersBatch.ExtractFlatrate(response.Content, regionCode);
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
                _logger.Warning($"Watch providers batch: {failures} of {requested.Count} lookups failed ({lastError}).");
            }

            var body = Services.WatchProvidersBatch.Serialize(regionCode, requested, results);
            var etag = Services.TmdbResponseCache.ComputeETag(body);
            // Same browser-cache policy as the passthrough: every reuse revalidates
            // here (so gating runs again) and costs a 304 when nothing changed.
            Response.Headers["Cache-Control"] = "private, no-cache";
            Response.Headers["Vary"] = "Authorization, X-Emby-Token, X-Jellyfin-User-Id";
            Response.Headers["ETag"] = etag;
            if (Services.TmdbResponseCache.IfNoneMatchMatches(Request.Headers["If-None-Match"], etag))
            {
                return StatusCode(StatusCodes.Status304NotModified);
            }
            return Content(body, "application/json");
        }

        /// <summary>
        /// Award wins/nominations for a title or a person, keyed by TMDB id.
        /// "movie"/"tv" return awards the title itself (or a cast/crew member,
        /// "for" that title) received; "person" returns that person's own
        /// full award history across their career. Backed by
        /// WikidataAwardsService's disk cache — Wikidata's public SPARQL endpoint
        /// needs no API key, so this is gated only on the ShowAwards toggle, not
        /// TMDB_API_KEY (that key is unrelated to this lookup).
        /// </summary>
        /// <summary>
        /// Bumps one feature-usage counter (e.g. "seerr.request_submitted") for the
        /// current analytics reporting period. No-ops silently (not an error)
        /// unless analytics AND the usage-counts category are both enabled, so a
        /// client that fires this unconditionally never needs to check config
        /// first. Any authenticated user can call this; it's a fire-and-forget
        /// counter bump, not a privileged action.
        /// </summary>
        [HttpPost("usage/track")]
        [Authorize]
        public IActionResult TrackUsage([FromBody] JsonElement requestBody)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.AnalyticsEnabled || !config.AnalyticsShareUsageCounts)
            {
                return Ok();
            }

            if (!requestBody.TryGetProperty("key", out var keyEl) || keyEl.ValueKind != JsonValueKind.String)
            {
                return BadRequest("Missing 'key'.");
            }

            var key = keyEl.GetString() ?? string.Empty;
            // IsKnownKey restricts this endpoint to the finite set of counters
            // the plugin actually emits: without it, any authenticated user
            // could mint unbounded distinct counter rows or forge "total.*"
            // snapshot keys alongside the real ones.
            if (!Services.UsageEventCounterService.IsValidKey(key))
            {
                return BadRequest("Invalid feature key.");
            }
            if (!Services.UsageEventCounterService.IsKnownKey(key))
            {
                // Loud on purpose: a well-formed-but-unlisted key is almost
                // always a new client counter shipped without the matching
                // KnownKeys entry — silently 400ing it would read as "nobody
                // uses this feature" on the dashboard forever. (key already
                // passed the charset check above, so it's safe to log.)
                _logger.Warning($"[Analytics] Rejected unknown usage key '{key}' — new counters must be added to UsageEventCounterService.KnownKeys in the same change that emits them.");
                return BadRequest("Unknown feature key.");
            }

            _usageEventCounterService.Increment(key);
            return Ok();
        }

        /// <summary>Names of the settings the usage report carries; the config page marks them with an icon.</summary>
        [HttpGet("usage/fields")]
        [Authorize]
        public IActionResult GetUsageReportedFields() =>
            IsAdminUser() ? new JsonResult(Services.AnalyticsReportingService.GetReportedSettingNames()) : Forbid();

        /// <summary>
        /// Returns the exact payload a report would send right now, using the
        /// CURRENTLY DISPLAYED checkbox states from the request body, not
        /// necessarily the saved config, so toggling a checkbox on the
        /// config page and clicking Preview updates immediately, without
        /// requiring Save first. Also returns when/what was last actually
        /// sent (that part always reflects the real saved state). Admin-only
        /// since it reflects the server's full config-flag snapshot.
        ///
        /// Deliberately does NOT call EnsureRegisteredAsync: registering
        /// mints a real row on the backend, and a preview click is not
        /// consent to opt in. If this install has never actually sent a real
        /// report, InstallId is shown as an unregistered placeholder rather
        /// than silently registering just to fill in the preview. Only a
        /// genuine send (config saved with analytics on, or the scheduled
        /// task) ever registers.
        /// </summary>
        [HttpPost("usage/preview")]
        [Authorize]
        public IActionResult PreviewUsageReport([FromBody] JsonElement requestBody)
        {
            if (!IsAdminUser())
            {
                return Forbid();
            }

            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
            {
                return StatusCode(503);
            }

            bool ReadBool(string name, bool fallback) =>
                requestBody.TryGetProperty(name, out var el) && el.ValueKind is JsonValueKind.True or JsonValueKind.False
                    ? el.GetBoolean()
                    : fallback;

            var shareFeatureFlags = ReadBool("shareFeatureFlags", config.AnalyticsShareFeatureFlags);
            var shareUsageCounts = ReadBool("shareUsageCounts", config.AnalyticsShareUsageCounts);
            var shareDataSizes = ReadBool("shareDataSizes", config.AnalyticsShareDataSizes);

            var payload = _analyticsReportingService.BuildPayload(config, shareFeatureFlags, shareUsageCounts, shareDataSizes);
            var displayInstallId = string.IsNullOrEmpty(payload.InstallId)
                ? "(not registered yet; assigned on first real send)"
                : payload.InstallId;

            return new JsonResult(new
            {
                Payload = new
                {
                    InstallId = displayInstallId,
                    payload.PluginVersion,
                    payload.JellyfinVersion,
                    payload.JellyfinTarget,
                    payload.Config,
                    payload.Settings,
                    payload.DataFileSizes,
                    payload.Period,
                    payload.Events,
                },
                LastReportedAt = config.AnalyticsLastReportedAt,
                LastPayloadJson = config.AnalyticsLastPayloadJson,
            });
        }

        /// <summary>
        /// Browser-cache policy for the awards and MDBList ratings responses: the
        /// same body for every user (no per-user gating beyond [Authorize]), backed
        /// by server caches that keep it for days, so a revisit or reload within
        /// half an hour reuses the browser's copy instead of asking again. Private
        /// and varied on the auth headers like the TMDB passthrough, so no shared
        /// cache keeps it and one account's copy is never reused by another.
        /// Set only for an answer the upstream actually gave (Confirmed): errors
        /// and failure placeholders, which the server retries within the hour,
        /// are never kept.
        /// </summary>
        private void SetExternalDataCacheHeaders()
        {
            Response.Headers["Cache-Control"] = "private, max-age=1800";
            Response.Headers["Vary"] = "Authorization, X-Emby-Token, X-Jellyfin-User-Id";
        }

        /// <summary>
        /// Returns the audio-language tag names (base and regional) for the given stream language codes.
        /// </summary>
        [HttpGet("audio-language-tags")]
        [Authorize]
        public ActionResult GetAudioLanguageTags([FromQuery] string codes)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.AudioLanguageTagSyncEnabled)
            {
                return Ok(new Dictionary<string, object>());
            }

            var prefix = string.IsNullOrWhiteSpace(config.AudioLanguageTagPrefix)
                ? "JE Language: "
                : config.AudioLanguageTagPrefix;
            var localization = Microsoft.Extensions.DependencyInjection.ServiceProviderServiceExtensions
                .GetRequiredService<MediaBrowser.Model.Globalization.ILocalizationManager>(HttpContext.RequestServices);

            var result = new Dictionary<string, object>();
            foreach (var code in (codes ?? string.Empty).Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Take(50))
            {
                if (code.Length > 16 || result.ContainsKey(code)) continue;
                var (baseName, variantName) = AudioLanguageTagHelper.GetTagNames(code, localization);
                result[code] = new
                {
                    baseTag = prefix + baseName,
                    variantTag = variantName == null ? null : prefix + variantName
                };
            }

            return Ok(result);
        }

        /// <summary>Top AniList reviews for an anime, by AniList id.</summary>
        [HttpGet("anilist/reviews")]
        [Authorize]
        public async Task<IActionResult> GetAnilistReviews([FromQuery] int anilistId, CancellationToken cancellationToken)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.ShowAnilistReviews)
            {
                return StatusCode(503, "AniList reviews are not enabled.");
            }

            if (anilistId <= 0)
            {
                return BadRequest("anilistId must be a positive integer.");
            }

            try
            {
                var result = await _anilistReviewsService.GetReviewsAsync(anilistId, cancellationToken).ConfigureAwait(false);
                SetExternalDataCacheHeaders();
                return Ok(result);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _logger.Error($"Failed to fetch AniList reviews. Error: {ex.Message}");
                return StatusCode(502, "Failed to fetch AniList reviews.");
            }
        }

        /// <summary>Languages English reviews can be translated into on the configured LibreTranslate instance.</summary>
        [HttpGet("translate/languages")]
        [Authorize]
        public async Task<IActionResult> GetTranslationLanguages(CancellationToken cancellationToken)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.ReviewTranslationEnabled || string.IsNullOrWhiteSpace(config.ReviewTranslationUrl))
            {
                return StatusCode(503, "Review translation is not enabled.");
            }

            var baseUrl = config.ReviewTranslationUrl.Trim().TrimEnd('/');
            if (!await Jellyfin.Plugin.JellyfinEnhanced.Helpers.ArrUrlGuard.IsAllowedUrlAsync(baseUrl, cancellationToken).ConfigureAwait(false))
            {
                return BadRequest("The translation URL is not allowed.");
            }

            try
            {
                return Ok(new { languages = await _reviewTranslationService.GetTargetLanguagesAsync(baseUrl, cancellationToken).ConfigureAwait(false) });
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _logger.Error($"Failed to read translation languages. Error: {ex.Message}");
                return StatusCode(502, "Failed to reach the translation service.");
            }
        }

        /// <summary>Translates English review text into the target language, live.</summary>
        [HttpPost("translate")]
        [Authorize]
        public async Task<IActionResult> TranslateReview([FromBody] TranslateRequest request, CancellationToken cancellationToken)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.ReviewTranslationEnabled || string.IsNullOrWhiteSpace(config.ReviewTranslationUrl))
            {
                return StatusCode(503, "Review translation is not enabled.");
            }

            if (string.IsNullOrWhiteSpace(request?.Text) || request.Text.Length > Services.ReviewTranslationService.MaxTextLength)
            {
                return BadRequest($"text must be between 1 and {Services.ReviewTranslationService.MaxTextLength} characters.");
            }

            if (string.IsNullOrWhiteSpace(request.Target) || !System.Text.RegularExpressions.Regex.IsMatch(request.Target, "^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$"))
            {
                return BadRequest("target must be a language code.");
            }

            var baseUrl = config.ReviewTranslationUrl.Trim().TrimEnd('/');
            if (!await Jellyfin.Plugin.JellyfinEnhanced.Helpers.ArrUrlGuard.IsAllowedUrlAsync(baseUrl, cancellationToken).ConfigureAwait(false))
            {
                return BadRequest("The translation URL is not allowed.");
            }

            try
            {
                var translated = await _reviewTranslationService.TranslateAsync(
                    baseUrl, config.ReviewTranslationApiKey ?? string.Empty, request.Text, request.Target, cancellationToken).ConfigureAwait(false);
                return Ok(new { text = translated });
            }
            catch (Services.TranslationLimitException ex)
            {
                // A rate limit is passed on as 429 (with the wait, when the service gave one) so the client
                // can say "try again later"; a refusal (403) stays a 502 with its own error code.
                var rateLimited = ex.StatusCode == System.Net.HttpStatusCode.TooManyRequests;
                int? retryAfterSeconds = ex.RetryAfter is { } wait ? (int)Math.Ceiling(wait.TotalSeconds) : null;
                if (rateLimited && retryAfterSeconds is { } seconds)
                {
                    Response.Headers["Retry-After"] = seconds.ToString(System.Globalization.CultureInfo.InvariantCulture);
                }

                _logger.Warning($"Translation service returned {(int)ex.StatusCode!} for a review. {ex.Message}");
                return StatusCode(rateLimited ? 429 : 502, new
                {
                    error = true,
                    code = rateLimited ? "translation_rate_limited" : "translation_refused",
                    message = ex.Message,
                    retryAfterSeconds = rateLimited ? retryAfterSeconds : null,
                });
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _logger.Error($"Failed to translate a review. Error: {ex.Message}");
                return StatusCode(502, "Failed to translate the review.");
            }
        }

        public class TranslateRequest
        {
            public string? Text { get; set; }

            public string? Target { get; set; }
        }

        [HttpGet("awards/{mediaType}/{tmdbId}")]
        [Authorize]
        public async Task<IActionResult> GetAwards(string mediaType, string tmdbId, CancellationToken cancellationToken)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.ShowAwards)
            {
                return StatusCode(503, "Awards feature is not enabled.");
            }

            if (mediaType != "movie" && mediaType != "tv" && mediaType != "person")
            {
                return BadRequest("mediaType must be 'movie', 'tv', or 'person'.");
            }

            if (string.IsNullOrWhiteSpace(tmdbId) || !tmdbId.All(char.IsDigit))
            {
                return BadRequest("tmdbId must be a positive integer.");
            }

            try
            {
                var result = await _wikidataAwardsService.GetAwardsAsync(mediaType, tmdbId, cancellationToken).ConfigureAwait(false);
                if (result.Confirmed)
                {
                    SetExternalDataCacheHeaders();
                }
                return Ok(result);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                return StatusCode(499); // browser went away; nothing was cached
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to fetch awards for {mediaType}:{tmdbId}. Error: {ex.Message}");
                return StatusCode(500, "Failed to fetch awards.");
            }
        }

        /// <summary>
        /// MDBList ratings (TMDB score, Rotten Tomatoes critic/audience, IMDb,
        /// Trakt, Metacritic, etc.) for a title, keyed by TMDB id. Backed by
        /// MdblistService's disk cache -- the admin's MDBList API key is used
        /// server-side only and never reaches the client.
        /// </summary>
        [HttpGet("mdblist-ratings/{mediaType}/{tmdbId}")]
        [Authorize]
        public async Task<IActionResult> GetMdblistRatings(string mediaType, string tmdbId, CancellationToken cancellationToken)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.MdblistRatingsEnabled)
            {
                return StatusCode(503, "MDBList ratings feature is not enabled.");
            }

            if (mediaType != "movie" && mediaType != "tv")
            {
                return BadRequest("mediaType must be 'movie' or 'tv'.");
            }

            if (string.IsNullOrWhiteSpace(tmdbId) || !tmdbId.All(char.IsDigit))
            {
                return BadRequest("tmdbId must be a positive integer.");
            }

            // Unconfirmed so neither the browser nor the client cache keeps this answer,
            // which only holds while the title is guarded.
            if (_spoilerSeerrRedactor.HidesRatings(mediaType, tmdbId, UserHelper.GetCurrentUserId(User)?.ToString(), HttpContext, _requestUsers))
            {
                return Ok(new { Found = false, Confirmed = false });
            }

            try
            {
                var result = await _mdblistService.GetRatingsAsync(mediaType, tmdbId, cancellationToken).ConfigureAwait(false);
                if (result.Confirmed)
                {
                    SetExternalDataCacheHeaders();
                }
                return Ok(result);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                return StatusCode(499); // browser went away; nothing was cached
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to fetch MDBList ratings for {mediaType}:{tmdbId}. Error: {ex.Message}");
                return StatusCode(500, "Failed to fetch MDBList ratings.");
            }
        }

        private bool DoesTheDogDieActive(out PluginConfiguration? config)
        {
            config = JellyfinEnhanced.Instance?.Configuration;
            return config != null && config.DoesTheDogDieEnabled && !string.IsNullOrWhiteSpace(config.DoesTheDogDieApiKey);
        }

        /// <summary>DoesTheDogDie content warnings for a title, by TMDB id.</summary>
        [HttpGet("ddd/{mediaType}/{tmdbId}")]
        [Authorize]
        public async Task<IActionResult> GetDoesTheDogDie(string mediaType, string tmdbId, CancellationToken cancellationToken)
        {
            if (!DoesTheDogDieActive(out _)) return StatusCode(503, "DoesTheDogDie is not enabled.");
            if (mediaType != "movie" && mediaType != "tv") return BadRequest("mediaType must be 'movie' or 'tv'.");
            if (string.IsNullOrWhiteSpace(tmdbId) || !tmdbId.All(char.IsDigit)) return BadRequest("tmdbId must be a positive integer.");

            try
            {
                var result = await _doesTheDogDieService.GetWarningsAsync(mediaType, tmdbId, cancellationToken).ConfigureAwait(false);
                if (result.Confirmed) SetExternalDataCacheHeaders();
                return Ok(result);
            }
            catch (OperationCanceledException)
            {
                return StatusCode(499);
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to fetch DoesTheDogDie data for {mediaType}:{tmdbId}. Error: {ex.Message}");
                return StatusCode(500, "Failed to fetch DoesTheDogDie data.");
            }
        }

        /// <summary>Monthly request budget for the config page's Service Status card. refresh=true spends one request to measure it.</summary>
        [HttpGet("ddd/usage")]
        [Authorize]
        public async Task<IActionResult> GetDoesTheDogDieUsage([FromQuery] bool refresh, CancellationToken cancellationToken)
        {
            if (!IsAdminUser()) return Forbid();
            if (string.IsNullOrWhiteSpace(JellyfinEnhanced.Instance?.Configuration?.DoesTheDogDieApiKey))
            {
                return StatusCode(503, "DoesTheDogDie API key is not configured.");
            }

            try
            {
                var usage = refresh
                    ? await _doesTheDogDieService.RefreshUsageAsync(cancellationToken).ConfigureAwait(false)
                    : _doesTheDogDieService.GetUsage();
                return Ok(usage);
            }
            catch (OperationCanceledException)
            {
                return StatusCode(499);
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to read DoesTheDogDie usage. Error: {ex.Message}");
                return StatusCode(502, "Could not reach DoesTheDogDie.");
            }
        }

        /// <summary>All DoesTheDogDie topics, for the trigger picker.</summary>
        [HttpGet("ddd/topics")]
        [Authorize]
        public async Task<IActionResult> GetDoesTheDogDieTopics(CancellationToken cancellationToken)
        {
            if (!DoesTheDogDieActive(out _)) return StatusCode(503, "DoesTheDogDie is not enabled.");

            try
            {
                var catalog = await _doesTheDogDieService.GetCatalogAsync(cancellationToken).ConfigureAwait(false);
                if (catalog == null) return StatusCode(502, "DoesTheDogDie topics are unavailable.");
                SetExternalDataCacheHeaders();
                return Ok(catalog);
            }
            catch (OperationCanceledException)
            {
                return StatusCode(499);
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to fetch DoesTheDogDie topics. Error: {ex.Message}");
                return StatusCode(500, "Failed to fetch DoesTheDogDie topics.");
            }
        }

        [HttpGet("user-settings/{userId}/ddd-triggers.json")]
        [Authorize]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        public IActionResult GetUserSettingsDdd(string userId)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null) return authorizationResult;

            return Ok(_userConfigurationManager.GetUserConfiguration<DddSettings>(authorizedUserId, "ddd-triggers.json"));
        }

        [HttpPost("user-settings/{userId}/ddd-triggers.json")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult SaveUserSettingsDdd(string userId, [FromBody] DddSettings userConfiguration)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null) return authorizationResult;

            try
            {
                _userConfigurationManager.SaveUserConfiguration(authorizedUserId, "ddd-triggers.json", userConfiguration);
                return Ok(new { success = true, file = "ddd-triggers.json" });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to save user DoesTheDogDie settings for {ResolveUserDisplay(authorizedUserId)}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to save user DoesTheDogDie settings." });
            }
        }

        /// <summary>
        /// Live MDBList account/quota status (plan, daily limit, remaining
        /// requests, reset time) from MDBList's own GET /user endpoint, for
        /// the config page to display. Admin-only since it reveals account
        /// details -- same reasoning as ValidateTmdb. Always force-refreshes
        /// rather than serving the cached value, since querying /user doesn't
        /// itself count against the quota it's reporting on.
        /// </summary>
        /// <param name="apiKey">Optional: test an arbitrary (e.g. not-yet-saved)
        /// key instead of the saved config's, matching ValidateTmdb's pattern
        /// so the config page's "Check Status" button works before saving.</param>
        [HttpGet("mdblist-ratings/account-status")]
        [Authorize]
        public async Task<IActionResult> GetMdblistAccountStatus([FromQuery] string? apiKey, CancellationToken cancellationToken)
        {
            if (!IsAdminUser()) return Forbid();

            var effectiveKey = !string.IsNullOrWhiteSpace(apiKey)
                ? apiKey
                : JellyfinEnhanced.Instance?.Configuration?.MdblistApiKey;
            if (string.IsNullOrWhiteSpace(effectiveKey))
            {
                return StatusCode(503, "MDBList API key is not configured.");
            }

            var status = await _mdblistService.GetAccountStatusAsync(cancellationToken, forceRefresh: true, apiKeyOverride: apiKey).ConfigureAwait(false);
            if (status == null)
            {
                return StatusCode(502, "Could not reach MDBList to check account status (key may be invalid).");
            }
            return Ok(status);
        }

        [HttpGet("locales")]
        [Authorize]
        [ResponseCache(Duration = 86400)]
        public ActionResult GetAvailableLocales()
        {
            var prefix = "Jellyfin.Plugin.JellyfinEnhanced.js.locales.";
            var suffix = ".json";
            var locales = Assembly.GetExecutingAssembly()
                .GetManifestResourceNames()
                .Where(n => n.StartsWith(prefix, StringComparison.Ordinal) && n.EndsWith(suffix, StringComparison.Ordinal))
                .Select(n => n.Substring(prefix.Length, n.Length - prefix.Length - suffix.Length))
                .Where(code => code != "en") // Exclude base English (en-GB and en-US are the usable variants)
                .OrderBy(code => code, StringComparer.OrdinalIgnoreCase)
                .ToArray();

            return Ok(locales);
        }

        /// <summary>
        /// A TMDB provider, network or company logo for the Logos tag group,
        /// from the server's disk cache (fetched from TMDB's image server once).
        /// <paramref name="size"/> is w45 or w92; <paramref name="file"/> a logo
        /// file name the server has seen in a provider or details lookup, so this
        /// is not an open TMDB image proxy and the browser never contacts TMDB.
        /// Anonymous like the CDN assets: &lt;img&gt; cannot carry a Jellyfin token,
        /// and these are public logos. 404 when not allowed or unavailable.
        /// </summary>
        [HttpGet("logo/{size}/{file}")]
        public async Task<IActionResult> GetLogoImage(string size, string file, [FromServices] Services.TagLogoService logos, CancellationToken cancellationToken)
        {
            if (!logos.IsAllowed(size, file)) return NotFound();
            var image = await logos.GetImageAsync(size, file, cancellationToken).ConfigureAwait(false);
            if (image == null) return NotFound();
            Response.Headers["Cache-Control"] = "public, max-age=604800";
            Response.Headers["ETag"] = image.ETag;
            Response.Headers["X-Content-Type-Options"] = "nosniff";
            if (Services.TmdbResponseCache.IfNoneMatchMatches(Request.Headers["If-None-Match"], image.ETag))
            {
                return StatusCode(StatusCodes.Status304NotModified);
            }

            return File(image.Bytes, image.ContentType);
        }

        /// <summary>
        /// Local CDN route. Serves a third-party static asset (icon, flag, theme
        /// sheet, remote locale, …) from the plugin's on-disk cache, fetching it from the
        /// fixed upstream CDN on a cache miss. This is the ONLY endpoint clients use for
        /// these assets — they never contact an external host directly.
        ///
        /// Anonymous by design: these are public assets loaded via &lt;img&gt;, CSS
        /// @import and &lt;link&gt;, none of which can carry a Jellyfin auth token, and no
        /// user data is exposed. The {source} is validated against a fixed allow-list and
        /// {path} is strictly sanitized in the service, so this cannot be used as an open
        /// proxy.
        /// </summary>
        [HttpGet("cdn/{source}/{**path}")]
        public async Task<IActionResult> GetCdnAsset(string source, string path, CancellationToken cancellationToken)
        {
            if (!_cdnAssetService.IsValidSource(source))
            {
                return NotFound();
            }

            var asset = await _cdnAssetService.GetAsync(source, path ?? string.Empty, forceRefresh: false, cancellationToken).ConfigureAwait(false);
            if (asset == null)
            {
                return NotFound();
            }

            // Long-lived immutable caching: after the first hit the browser serves these
            // from its own cache and rarely re-requests. Conditional requests get a 304.
            Response.Headers["Cache-Control"] = "public, max-age=86400";
            Response.Headers["ETag"] = asset.ETag;
            // Defence in depth for SVG served same-origin: forbid MIME sniffing and, for
            // SVG specifically, sandbox it so an embedded <script> can never execute if it
            // were opened directly.
            Response.Headers["X-Content-Type-Options"] = "nosniff";
            if (asset.ContentType.Equals("image/svg+xml", StringComparison.OrdinalIgnoreCase))
            {
                Response.Headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
            }

            if (Services.TmdbResponseCache.IfNoneMatchMatches(Request.Headers["If-None-Match"], asset.ETag))
            {
                return StatusCode(304);
            }

            return File(asset.Content, asset.ContentType);
        }

        // Material Symbols glyph fonts, bundled with the plugin instead of proxied
        // from Google Fonts (see #830). The -subset files hold only the icons the
        // client uses (scripts/material-symbols/subset.py) under JE-private family
        // names; the full fonts back the public family names for themes and custom
        // CSS that rely on JE providing them.
        private static readonly HashSet<string> BundledFontNames = new(StringComparer.OrdinalIgnoreCase)
        {
            "materialsymbolsrounded-subset.woff2",
            "materialsymbolsoutlined-subset.woff2",
            "materialsymbolsrounded.woff2",
            "materialsymbolsoutlined.woff2"
        };

        [HttpGet("fonts/{name}")]
        public IActionResult GetBundledFont(string name)
        {
            var sanitized = Path.GetFileName(name);
            if (!BundledFontNames.Contains(sanitized))
            {
                return NotFound();
            }

            var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream($"Jellyfin.Plugin.JellyfinEnhanced.js.fonts.{sanitized}");
            if (stream == null)
            {
                return NotFound();
            }

            Response.Headers["Cache-Control"] = "public, max-age=31536000, immutable";
            return File(stream, "font/woff2");
        }

        [HttpGet("locales/{lang}.json")]
        public ActionResult GetLocale(string lang)
        {
            var sanitizedLang = Path.GetFileName(lang); // Basic sanitization
            var resourcePath = $"Jellyfin.Plugin.JellyfinEnhanced.js.locales.{sanitizedLang}.json";
            var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(resourcePath);

            if (stream == null && sanitizedLang.Contains('-'))
            {
                // Fall back from regional variant (e.g. de-DE) to the base language (de).
                // Jellyfin reports BCP-47 codes like de-DE when the user picks "Auto" or a
                // regional locale, but the plugin only ships base-language files for most
                // languages. Without this fallback the user gets English instead of German.
                var baseLang = sanitizedLang.Split('-')[0];
                var fallbackPath = $"Jellyfin.Plugin.JellyfinEnhanced.js.locales.{baseLang}.json";
                stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(fallbackPath);
                if (stream != null)
                {
                    _logger.Info($"Locale file not found for {sanitizedLang}, falling back to base language {baseLang}");
                }
            }

            if (stream == null)
            {
                _logger.Warning($"Locale file not found for language: {sanitizedLang}");
                return NotFound();
            }

            return new FileStreamResult(stream, "application/json");
        }

        private ActionResult GetScriptResource(string resourcePath)
        {
            var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream($"Jellyfin.Plugin.JellyfinEnhanced.{resourcePath.Replace('/', '.')}");
            if (stream == null) return NotFound();

            // Pick a content type that matches the requested file. Defaults to JS for the
            // legacy /js/* callers; adds CSS so /css/* doesn't get served as application/javascript
            // (which breaks <link rel="stylesheet"> in strict-MIME browsers).
            string contentType = "application/javascript";
            if (resourcePath.EndsWith(".css", StringComparison.OrdinalIgnoreCase))
                contentType = "text/css";
            else if (resourcePath.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
                contentType = "application/json";
            else if (resourcePath.EndsWith(".html", StringComparison.OrdinalIgnoreCase))
                contentType = "text/html";

            // DevMode: no-cache so the browser always re-fetches after a server restart,
            // useful when iterating on JS without bumping the version number.
            // Production: the script URL includes ?v={version}-{dllTimestamp}, so the URL
            // changes on every build and immutable caching is safe.
            var devMode = JellyfinEnhanced.Instance?.Configuration?.DevMode == true;
            Response.Headers["Cache-Control"] = devMode ? "no-store" : "public, max-age=31536000, immutable";
            // Say it is UTF-8: these files carry characters such as "·" and "★", and a script or stylesheet
            // with no charset is decoded with the page's encoding, which has shown them as "Â·" and "â˜…".
            return new FileStreamResult(stream, contentType + "; charset=utf-8");
        }

        private IActionResult? AuthorizeUserConfigAccess(string requestedUserId, out string authorizedUserId)
        {
            authorizedUserId = string.Empty;

            if (string.IsNullOrWhiteSpace(requestedUserId))
            {
                return BadRequest(new { message = "userId is required." });
            }

            if (!Guid.TryParse(requestedUserId, out var parsedUserId) && !Guid.TryParseExact(requestedUserId, "N", out parsedUserId))
            {
                return BadRequest(new { message = "Invalid userId format." });
            }

            var effectiveUserId = UserHelper.GetUserId(User, parsedUserId);
            if (!effectiveUserId.HasValue)
            {
                return Forbid();
            }

            // UserConfigurationManager expects folder names in N format (without dashes).
            authorizedUserId = effectiveUserId.Value.ToString("N");
            return null;
        }

        private IActionResult? AuthorizeUserAccess(Guid requestedUserId, out JUser user)
        {
            user = null!;
            var effectiveUserId = UserHelper.GetUserId(User, requestedUserId);
            if (!effectiveUserId.HasValue)
            {
                return Forbid();
            }

            var resolvedUser = _requestUsers.Get(effectiveUserId.Value);
            if (resolvedUser is null)
            {
                return NotFound();
            }

            user = resolvedUser;
            return null;
        }

        // previously a single `User.IsInRole("Administrator")`
        // magic-string check. Cross-check against the IUserManager-resolved
        // Jellyfin user's actual `IsAdministrator` permission so a future
        // Jellyfin core role-name rename can't silently downgrade JE's
        // admin gates. Falls back to the role claim if the user lookup
        // fails (which would be a programmer error since `[Authorize]`
        // gates every admin endpoint).
        private bool IsAdminUser()
        {
            if (User.IsInRole("Administrator")) return true;
            try
            {
                var jfUserId = UserHelper.GetCurrentUserId(User);
                if (!jfUserId.HasValue) return false;
                var u = _requestUsers.Get(jfUserId.Value);
                return u != null && u.HasPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.IsAdministrator);
            }
            catch { return false; }
        }

        private bool IsAllowedUrl(string url)
        {
            var allowed = Jellyfin.Plugin.JellyfinEnhanced.Helpers.ArrUrlGuard.IsAllowedUrl(url);
            if (!allowed && !string.IsNullOrWhiteSpace(url))
            {
                // Log at Error so admins can diagnose "instance doesn't return data"
                // issues caused by a URL that hits the block list (e.g. metadata endpoints, loopback).
                _logger.Error($"IsAllowedUrl rejected outbound URL: {url}");
            }
            return allowed;
        }

        // Async variant used by request-path fan-out helpers so the DNS resolution inside the
        // shared guard doesn't block the request thread before the first await — otherwise N
        // instances serialize their DNS lookups in the Select() prelude (Codex pass-3 P2).
        private async Task<bool> IsAllowedUrlAsync(string url, CancellationToken ct)
        {
            var allowed = await Jellyfin.Plugin.JellyfinEnhanced.Helpers.ArrUrlGuard.IsAllowedUrlAsync(url, ct).ConfigureAwait(false);
            if (!allowed && !string.IsNullOrWhiteSpace(url))
            {
                _logger.Error($"IsAllowedUrl rejected outbound URL: {url}");
            }
            return allowed;
        }

        // Once-per-value dedup so corrupted instance config logs at Error on first hit and stops
        // spamming on subsequent reads. Keyed by the raw stored JSON so a corrupt→fix→corrupt
        // cycle gets a fresh log entry.
        private static readonly HashSet<string> _loggedCorruptArrConfig = new();
        private static readonly object _loggedCorruptArrConfigLock = new();

        private void WarnIfArrInstancesCorrupt(PluginConfiguration config)
        {
            if (config.IsSonarrInstancesCorrupt())
            {
                var key = "sonarr:" + (config.SonarrInstances ?? "");
                bool firstSeen;
                lock (_loggedCorruptArrConfigLock) firstSeen = _loggedCorruptArrConfig.Add(key);
                if (firstSeen)
                    _logger.Error("SonarrInstances config is corrupt JSON — instance list is effectively empty. "
                        + "Endpoints will return no Sonarr data until the admin opens the config page and resets it. "
                        + DescribeCorruptArrInstances(config.SonarrInstances));
            }
            if (config.IsRadarrInstancesCorrupt())
            {
                var key = "radarr:" + (config.RadarrInstances ?? "");
                bool firstSeen;
                lock (_loggedCorruptArrConfigLock) firstSeen = _loggedCorruptArrConfig.Add(key);
                if (firstSeen)
                    _logger.Error("RadarrInstances config is corrupt JSON — instance list is effectively empty. "
                        + "Endpoints will return no Radarr data until the admin opens the config page and resets it. "
                        + DescribeCorruptArrInstances(config.RadarrInstances));
            }
        }

        /// <summary>
        /// Describes a stored instance list that does not parse by its length and the position where
        /// parsing stops. The list holds each instance's URL and API key, so its text is never logged.
        /// </summary>
        private static string DescribeCorruptArrInstances(string? raw)
        {
            raw ??= "";
            try
            {
                JsonSerializer.Deserialize<List<ArrInstance>>(raw);
                return $"Stored value: {raw.Length} characters.";
            }
            catch (JsonException ex)
            {
                return $"Stored value: {raw.Length} characters, not valid JSON at line {(ex.LineNumber ?? 0) + 1}, byte {(ex.BytePositionInLine ?? 0) + 1}.";
            }
        }

        private bool TryResolveBrandingFilePath(string requestedFileName, out string normalizedFileName, out string filePath)
        {
            normalizedFileName = Path.GetFileName(requestedFileName ?? string.Empty);
            filePath = string.Empty;

            if (string.IsNullOrWhiteSpace(normalizedFileName) || !BrandingFileNames.Contains(normalizedFileName))
            {
                return false;
            }

            var brandingDir = JellyfinEnhanced.BrandingDirectory;
            if (string.IsNullOrWhiteSpace(brandingDir))
            {
                return false;
            }

            // The allowlist is case-insensitive, but the middleware and status endpoint
            // use fixed lowercase names. Normalize accepted aliases on case-sensitive hosts.
            normalizedFileName = normalizedFileName.ToLowerInvariant();
            var fullBrandingDir = Path.GetFullPath(brandingDir);
            var candidateFilePath = Path.GetFullPath(Path.Combine(fullBrandingDir, normalizedFileName));
            var candidateDirectory = Path.GetDirectoryName(candidateFilePath);

            if (!string.Equals(candidateDirectory, fullBrandingDir, StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            filePath = candidateFilePath;
            return true;
        }

        [HttpGet("user-settings/{userId}/settings.json")]
        [Authorize]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        public IActionResult GetUserSettingsSettings(string userId)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            return Ok(LoadUserSettingsDocument(authorizedUserId));
        }

        /// <summary>
        /// Loads (seeding defaults on first access) the user's settings.json document
        /// with the caller's IsAdmin flag applied. Shared by the settings.json
        /// endpoint and /bootstrap so both return exactly the same shape.
        /// </summary>
        private object LoadUserSettingsDocument(string authorizedUserId)
        {
            // Populate defaults from plugin configuration if missing
            if (!_userConfigurationManager.UserConfigurationExists(authorizedUserId, "settings.json"))
            {
                var defaultConfig = JellyfinEnhanced.Instance?.Configuration;
                if (defaultConfig != null)
                {
                    var defaultUserSettings = new JellyfinEnhancedUserSettings
                    {
                        AutoPauseEnabled = defaultConfig.AutoPauseEnabled,
                        AutoResumeEnabled = defaultConfig.AutoResumeEnabled,
                        AutoPipEnabled = defaultConfig.AutoPipEnabled,
                        LongPress2xEnabled = defaultConfig.LongPress2xEnabled,
                        SubtitleSyncButtonEnabled = defaultConfig.SubtitleSyncButtonEnabled,
                        PipButtonEnabled = defaultConfig.PipButtonEnabled,
                        JumpBackButtonEnabled = defaultConfig.JumpBackButtonEnabled,
                        PauseScreenEnabled = defaultConfig.PauseScreenEnabled,
                        PauseScreenDelaySeconds = defaultConfig.PauseScreenDelaySeconds,
                        AutoSkipIntro = defaultConfig.AutoSkipIntro,
                        AutoSkipOutro = defaultConfig.AutoSkipOutro,
                        AutoSkipRecap = defaultConfig.AutoSkipRecap,
                        AutoSkipPreview = defaultConfig.AutoSkipPreview,
                        AutoSkipCommercial = defaultConfig.AutoSkipCommercial,
                        DisableCustomSubtitleStyles = defaultConfig.DisableCustomSubtitleStyles,
                        SelectedStylePresetIndex = defaultConfig.DefaultSubtitleStyle,
                        SelectedFontSizePresetIndex = defaultConfig.DefaultSubtitleSize,
                        SelectedFontFamilyPresetIndex = defaultConfig.DefaultSubtitleFont,
                        SelectedTextEffectPresetIndex = defaultConfig.DefaultSubtitleTextEffect,
                        RandomButtonEnabled = defaultConfig.RandomButtonEnabled,
                        RandomUnwatchedOnly = defaultConfig.RandomUnwatchedOnly,
                        RandomIncludeMovies = defaultConfig.RandomIncludeMovies,
                        RandomIncludeShows = defaultConfig.RandomIncludeShows,
                        RandomScopeCurrentContainer = defaultConfig.RandomScopeCurrentContainer,
                        ShowWatchProgress = defaultConfig.ShowWatchProgress,
                        WatchProgressMode = string.IsNullOrWhiteSpace(defaultConfig.WatchProgressDefaultMode) ? "percentage" : defaultConfig.WatchProgressDefaultMode,
                        WatchProgressTimeFormat = string.IsNullOrWhiteSpace(defaultConfig.WatchProgressTimeFormat) ? "hours" : defaultConfig.WatchProgressTimeFormat,
                        ShowFileSizes = defaultConfig.ShowFileSizes,
                        ShowItemBitrate = defaultConfig.ShowItemBitrate,
                        ShowAudioLanguages = defaultConfig.ShowAudioLanguages,
                        UseNativePosterTags = null, // Not chosen yet: on while the administrator allows native poster tags.
                        QualityTagsEnabled = defaultConfig.QualityTagsEnabled,
                        ShowResolutionTag = defaultConfig.ShowResolutionTag,
                        ShowSourceTag = defaultConfig.ShowSourceTag,
                        // Source and edition defaults.
                        ShowEditionTag = defaultConfig.ShowEditionTag,
                        ShowRuntimeTag = defaultConfig.ShowRuntimeTag,
                        ShowVersionsTag = defaultConfig.ShowVersionsTag,
                        ShowBitrateTag = defaultConfig.ShowBitrateTag,
                        ShowAspectRatioTag = defaultConfig.ShowAspectRatioTag,
                        ShowFrameRateTag = defaultConfig.ShowFrameRateTag,
                        EditionTagOrder = defaultConfig.EditionTagOrder,
                        RuntimeTagOrder = defaultConfig.RuntimeTagOrder,
                        VersionsTagOrder = defaultConfig.VersionsTagOrder,
                        BitrateTagOrder = defaultConfig.BitrateTagOrder,
                        AspectRatioTagOrder = defaultConfig.AspectRatioTagOrder,
                        FrameRateTagOrder = defaultConfig.FrameRateTagOrder,
                        ShowLowQualitySourceTag = defaultConfig.ShowLowQualitySourceTag,
                        ShowDynamicRangeTag = defaultConfig.ShowDynamicRangeTag,
                        ShowSpecialFormatTag = defaultConfig.ShowSpecialFormatTag,
                        ShowVideoCodecTag = defaultConfig.ShowVideoCodecTag,
                        ShowAudioInfoTag = defaultConfig.ShowAudioInfoTag,
                        ResolutionTagOrder = defaultConfig.ResolutionTagOrder,
                        SourceTagOrder = defaultConfig.SourceTagOrder,
                        DynamicRangeTagOrder = defaultConfig.DynamicRangeTagOrder,
                        SpecialFormatTagOrder = defaultConfig.SpecialFormatTagOrder,
                        VideoCodecTagOrder = defaultConfig.VideoCodecTagOrder,
                        AudioInfoTagOrder = defaultConfig.AudioInfoTagOrder,
                        GenreTagsEnabled = defaultConfig.GenreTagsEnabled,
                        LanguageTagsEnabled = defaultConfig.LanguageTagsEnabled,
                        RatingTagsEnabled = defaultConfig.RatingTagsEnabled,
                        AgeRatingTagsEnabled = defaultConfig.AgeRatingTagsEnabled,
                        LogoTagsEnabled = defaultConfig.LogoTagsEnabled,
                        StatusTagsEnabled = defaultConfig.StatusTagsEnabled,
                        AwardsTagsEnabled = defaultConfig.AwardsTagsEnabled,
                        AwardsTagsPosition = defaultConfig.AwardsTagsPosition,
                        CustomTagsEnabled = defaultConfig.CustomTagsEnabled,
                        PeopleTagsEnabled = defaultConfig.PeopleTagsEnabled,
                        TagsHideOnHover = defaultConfig.TagsHideOnHover,
                        QualityTagsPosition = defaultConfig.QualityTagsPosition,
                        // Series/season quality aggregation default.
                        SeriesQualityAggregation = Services.SeriesQualityAggregation.Normalize(defaultConfig.SeriesQualityAggregation),
                        QualityHideSdr = defaultConfig.QualityHideSdr,
                        QualityMinimumResolution = QualityDisplayRules.Minimum(defaultConfig.QualityMinimumResolution),
                        QualityHdrDisplayMode = QualityDisplayRules.Mode(defaultConfig.QualityHdrDisplayMode),
                        QualityVideoCodecDisplayMode = QualityDisplayRules.Mode(defaultConfig.QualityVideoCodecDisplayMode),
                        QualityAudioDisplayMode = QualityDisplayRules.Mode(defaultConfig.QualityAudioDisplayMode),
                        GenreTagsPosition = defaultConfig.GenreTagsPosition,
                        LanguageTagsPosition = defaultConfig.LanguageTagsPosition,
                        RatingTagsPosition = defaultConfig.RatingTagsPosition,
                        RatingTagsOnMovies = true, // follows the administrator (TagLayoutRules.RatingScope)
                        RatingTagsOnSeries = true, // follows the administrator (TagLayoutRules.RatingScope)
                        RatingTagsOnSeasons = true, // follows the administrator (TagLayoutRules.RatingScope)
                        RatingTagsOnEpisodes = true, // follows the administrator (TagLayoutRules.RatingScope)
                        RatingTagsOnContinueWatching = true, // follows the administrator (TagLayoutRules.RatingScope)
                        RatingTagsOnNextUp = true, // follows the administrator (TagLayoutRules.RatingScope)
                        RatingTagsShowCommunity = defaultConfig.RatingTagsShowCommunity,
                        RatingTagsShowCritic = defaultConfig.RatingTagsShowCritic,
                        // Multi-source rating defaults (copy the ordered array).
                        RatingTagsSources = RatingSourceSettings.Defaults(defaultConfig).ToArray(),
                        RatingTagsMinScore = RatingSourceSettings.NormalizeMinimum(defaultConfig.RatingTagsMinScore),
                        RatingTagsColorByScore = defaultConfig.RatingTagsColorByScore,
                        AgeRatingTagsPosition = defaultConfig.AgeRatingTagsPosition,
                        LogoTagsPosition = defaultConfig.LogoTagsPosition,
                        StatusTagsPosition = defaultConfig.StatusTagsPosition,
                        CustomTagsPosition = defaultConfig.CustomTagsPosition,
                        StatusTagsJustAdded = defaultConfig.StatusTagsJustAdded,
                        StatusTagsNewRelease = defaultConfig.StatusTagsNewRelease,
                        StatusTagsTrending = defaultConfig.StatusTagsTrending,
                        // Tag Styles preset: null follows the admin's preset.
                        TagStylePreset = null,
                        StatusTagsSchedule = defaultConfig.StatusTagsSchedule,
                        StatusTagsMilestones = defaultConfig.StatusTagsMilestones,
                        StatusTagsSeriesStatus = defaultConfig.StatusTagsSeriesStatus,
                        StatusTagsScenes = defaultConfig.StatusTagsScenes,
                        StatusTagsLeaving = defaultConfig.StatusTagsLeaving,
                        StatusTagsDirectPlay = defaultConfig.StatusTagsDirectPlay,
                        ShowRatingInPlayer = defaultConfig.ShowRatingInPlayer,
                        RemoveContinueWatchingEnabled = defaultConfig.RemoveContinueWatchingEnabled,
                        ReviewsExpandedByDefault = defaultConfig.ReviewsExpandedByDefault,
                        DisplayLanguage = defaultConfig.DefaultLanguage,
                        CalendarDisplayMode = "list",
                        CalendarDefaultViewMode = "agenda",
                        LastOpenedTab = "shortcuts"
                    };
                    TagLayoutRules.ApplyDefaults(defaultUserSettings, defaultConfig);
                    TagLookValidation.ApplyDefaults(defaultUserSettings, defaultConfig);
                    LanguageTagDisplay.ApplyDefaults(defaultUserSettings, defaultConfig);
                    TagShapeRules.ApplyDefaults(defaultUserSettings, defaultConfig);

                    _userConfigurationManager.SaveUserConfiguration(authorizedUserId, "settings.json", defaultUserSettings);
                    _logger.Info($"Saved default settings.json for new user {ResolveUserDisplay(authorizedUserId)} from plugin configuration.");
                }
            }

            var userConfig = _userConfigurationManager.GetUserConfiguration<JellyfinEnhancedUserSettings>(authorizedUserId, "settings.json");

            // IsAdmin reflects the CALLER's admin status (not the target user's, in the
            // rare admin-viewing-another-user's-settings case allowed by
            // AuthorizeUserConfigAccess). Computed fresh on every request from the
            // authenticated principal, never persisted to the settings file. Single
            // source of truth for every admin-gated JS module (js/enhanced/helpers.js).
            var settingsNode = System.Text.Json.JsonSerializer.SerializeToNode(userConfig) as System.Text.Json.Nodes.JsonObject;
            if (settingsNode != null)
            {
                settingsNode["IsAdmin"] = IsAdminUser();
                return settingsNode;
            }

            return userConfig;
        }

        [HttpGet("user-settings/{userId}/shortcuts.json")]
        [Authorize]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        public IActionResult GetUserSettingsShortcuts(string userId)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            try
            {
                return Ok(LoadSavedWholeDocument<UserShortcuts>(authorizedUserId, "shortcuts.json"));
            }
            catch (Exception ex)
            {
                _logger.Warning($"shortcuts.json could not be read for {ResolveUserDisplay(authorizedUserId)}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Shortcuts could not be read. Please retry." });
            }
        }

        [HttpGet("user-settings/{userId}/elsewhere.json")]
        [Authorize]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        public IActionResult GetUserSettingsElsewhere(string userId)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            var userConfig = _userConfigurationManager.GetUserConfiguration<ElsewhereSettings>(authorizedUserId, "elsewhere.json");
            return Ok(userConfig);
        }

        [HttpPost("user-settings/{userId}/settings.json")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult SaveUserSettingsSettings(string userId, [FromBody] JellyfinEnhancedUserSettings userConfiguration)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            if (userConfiguration == null)
            {
                return BadRequest(new { success = false, message = "Missing settings document." });
            }

            // The same normalisation a settings import is checked with (MediaTagsPortable.PreviewUser).
            if (!MediaTagsPortable.TryNormalizeUser(userConfiguration, out var invalid))
            {
                return BadRequest(new { success = false, message = invalid });
            }

            try
            {
                // Diff against the existing config so the log shows what actually changed
                // (GetUserConfiguration returns a default document when none is stored, never null).
                var existing = _userConfigurationManager.GetUserConfiguration<JellyfinEnhancedUserSettings>(authorizedUserId, "settings.json");
                var changes = new System.Collections.Generic.List<string>();
                var isIdentical = false;
                {
                    var existingJson = System.Text.Json.JsonSerializer.Serialize(existing);
                    var newJson      = System.Text.Json.JsonSerializer.Serialize(userConfiguration);
                    isIdentical = existingJson == newJson;
                    if (!isIdentical)
                    {
                        var existingDoc = System.Text.Json.JsonDocument.Parse(existingJson).RootElement;
                        var newDoc      = System.Text.Json.JsonDocument.Parse(newJson).RootElement;
                        foreach (var prop in newDoc.EnumerateObject())
                        {
                            if (!existingDoc.TryGetProperty(prop.Name, out var oldVal) ||
                                oldVal.ToString() != prop.Value.ToString())
                            {
                                changes.Add($"{prop.Name}: {(existingDoc.TryGetProperty(prop.Name, out var ov) ? ov.ToString() : "—")} → {prop.Value}");
                            }
                        }
                    }
                }

                if (!isIdentical)
                {
                    _userConfigurationManager.SaveUserConfiguration(authorizedUserId, "settings.json", userConfiguration);
                    // Turning the Logos group on (or the last user off) changes whether cache entries carry logos.
                    if (existing.LogoTagsEnabled != userConfiguration.LogoTagsEnabled)
                        Services.TagCacheService.Instance?.OnLogoSettingsChanged();
                    // The first user naming an MDBList source starts enrichment at once (and the last stops it).
                    if (existing.RatingTagsEnabled != userConfiguration.RatingTagsEnabled
                        || !(existing.RatingTagsSources ?? Array.Empty<string>()).SequenceEqual(userConfiguration.RatingTagsSources ?? Array.Empty<string>()))
                        Services.TagCacheService.Instance?.OnRatingSourceSettingsChanged();

                    if (changes.Count > 0)
                        _logger.Info($"Saved user settings for {ResolveUserDisplay(authorizedUserId)}: {string.Join(", ", changes)}");
                }

                return Ok(new { success = true, file = "settings.json" });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to save user settings for user {ResolveUserDisplay(authorizedUserId)}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to save user settings." });
            }
        }

        /// <summary>
        /// The user's Media Tags settings as a portable document (<see cref="MediaTagsPortable.ExportUser"/>):
        /// <c>{"v":1,"kind":"je-media-tags-user","settings":{…}}</c>, the fields of <see cref="MediaTagsPortable.UserFields"/>.
        /// </summary>
        /// <param name="userId">The user (the caller, or any user for an administrator).</param>
        /// <returns>The document.</returns>
        [HttpGet("user-settings/{userId}/media-tags/export")]
        [Authorize]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Produces("application/json")]
        public IActionResult ExportUserMediaTags(string userId)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null) return authorizationResult;
            var settings = _userConfigurationManager.GetUserConfiguration<JellyfinEnhancedUserSettings>(authorizedUserId, "settings.json");
            return Ok(MediaTagsPortable.ExportUser(settings));
        }

        /// <summary>
        /// What importing a Media Tags document (a user export or a preset) would change, checked field by field with
        /// the settings save path's validators (<see cref="MediaTagsPortable.PreviewUser"/>). Nothing is saved: the
        /// client applies the changed fields through <c>POST user-settings/{userId}/settings.json</c>.
        /// </summary>
        /// <param name="userId">The user.</param>
        /// <param name="document">The document.</param>
        /// <returns>200 <c>{kind, v, name, description, imported, changes, skipped}</c>; 400 <c>{error}</c> for a document refused as a whole.</returns>
        [HttpPost("user-settings/{userId}/media-tags/preview")]
        [Authorize]
        [RequestSizeLimit(MediaTagsPortable.MaxDocumentBytes)]
        [Produces("application/json")]
        public IActionResult PreviewUserMediaTags(string userId, [FromBody] JsonElement document)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null) return authorizationResult;
            var current = _userConfigurationManager.GetUserConfiguration<JellyfinEnhancedUserSettings>(authorizedUserId, "settings.json");
            var preview = MediaTagsPortable.PreviewUser(document, current);
            return preview.Error != null ? BadRequest(new { error = preview.Error }) : Ok(PreviewBody(preview));
        }

        /// <summary>
        /// The presets a user can apply: the built-in ones, those the administrator offers and the user's own
        /// (<see cref="MediaTagsPortable.UserPresetsFile"/>, at most <see cref="MediaTagsPortable.MaxUserPresets"/>).
        /// </summary>
        /// <param name="userId">The user.</param>
        /// <returns><c>{max, builtIn, offered, mine}</c>, each a list of preset documents.</returns>
        [HttpGet("user-settings/{userId}/media-tags/presets")]
        [Authorize]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Produces("application/json")]
        public IActionResult GetMediaTagsPresets(string userId)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null) return authorizationResult;
            var store = _userConfigurationManager.GetUserConfiguration<MediaTagsPortable.UserPresetStore>(authorizedUserId, MediaTagsPortable.UserPresetsFile);
            return Ok(new
            {
                max = MediaTagsPortable.MaxUserPresets,
                builtIn = MediaTagsPortable.BuiltInPresets,
                offered = MediaTagsPortable.OfferedPresets(JellyfinEnhanced.Instance?.Configuration ?? new PluginConfiguration()),
                mine = (store.Presets ?? new List<MediaTagsPortable.StoredPreset>()).Select(MediaTagsPortable.ToDocument),
            });
        }

        /// <summary>
        /// Saves a preset to the user's own list: a preset document, or a user export with a <c>name</c>. Unknown and
        /// invalid settings are dropped and reported; the preset gets a new id.
        /// </summary>
        /// <param name="userId">The user.</param>
        /// <param name="document">The preset.</param>
        /// <returns>200 <c>{preset, skipped}</c>; 400 <c>{error}</c> (a document error, <c>name</c>, <c>description</c>, <c>empty</c>, or <c>full</c> with <c>max</c>).</returns>
        [HttpPost("user-settings/{userId}/media-tags/presets")]
        [Authorize]
        [RequestSizeLimit(MediaTagsPortable.MaxDocumentBytes)]
        [Produces("application/json")]
        public IActionResult SaveMediaTagsPreset(string userId, [FromBody] JsonElement document)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null) return authorizationResult;
            if (!MediaTagsPortable.TryReadPreset(document, null, out var preset, out var skipped, out var error))
            {
                return BadRequest(new { error });
            }

            var stored = new MediaTagsPortable.StoredPreset
            {
                Id = Guid.NewGuid().ToString("N")[..12],
                Name = (string?)preset["name"] ?? string.Empty,
                Description = (string?)preset["description"] ?? string.Empty,
                Settings = preset["settings"]!.ToJsonString(),
            };
            var full = false;
            try
            {
                _userConfigurationManager.RmwUserConfiguration<MediaTagsPortable.UserPresetStore>(authorizedUserId, MediaTagsPortable.UserPresetsFile, store =>
                {
                    store.Presets ??= new List<MediaTagsPortable.StoredPreset>();
                    if (store.Presets.Count >= MediaTagsPortable.MaxUserPresets)
                    {
                        full = true;
                        return 0;
                    }

                    store.Presets.Add(stored);
                    return 1;
                });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to save a Media Tags preset for {ResolveUserDisplay(authorizedUserId)}: {ex.Message}");
                return StatusCode(500, new { error = "save" });
            }

            if (full) return BadRequest(new { error = "full", max = MediaTagsPortable.MaxUserPresets });
            return Ok(new { preset = MediaTagsPortable.ToDocument(stored), skipped = SkipBody(skipped) });
        }

        /// <summary>Deletes one of the user's own presets.</summary>
        /// <param name="userId">The user.</param>
        /// <param name="presetId">The preset's id.</param>
        /// <returns>200, or 404 when the user has no such preset.</returns>
        [HttpDelete("user-settings/{userId}/media-tags/presets/{presetId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult DeleteMediaTagsPreset(string userId, string presetId)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null) return authorizationResult;
            int removed;
            try
            {
                removed = _userConfigurationManager.RmwUserConfiguration<MediaTagsPortable.UserPresetStore>(authorizedUserId, MediaTagsPortable.UserPresetsFile, store =>
                    store.Presets?.RemoveAll(p => string.Equals(p.Id, presetId, StringComparison.Ordinal)) ?? 0);
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to delete a Media Tags preset for {ResolveUserDisplay(authorizedUserId)}: {ex.Message}");
                return StatusCode(500, new { error = "save" });
            }

            return removed > 0 ? Ok(new { success = true }) : NotFound(new { error = "missing" });
        }

        /// <summary>
        /// A user's saved Seerr filter profiles (<see cref="DiscoveryFilterProfiles"/>), at most
        /// <see cref="DiscoveryFilterProfiles.MaxProfiles"/>.
        /// </summary>
        /// <param name="userId">The user.</param>
        /// <returns><c>{max, profiles}</c>, each profile <c>{id, name, filters}</c>, oldest first.</returns>
        [HttpGet("user-settings/{userId}/discovery-filter-profiles")]
        [Authorize]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Produces("application/json")]
        public IActionResult GetDiscoveryFilterProfiles(string userId)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null) return authorizationResult;
            var store = _userConfigurationManager.GetUserConfiguration<DiscoveryFilterProfiles.Store>(authorizedUserId, DiscoveryFilterProfiles.File);
            return Ok(new
            {
                max = DiscoveryFilterProfiles.MaxProfiles,
                profiles = (store.Profiles ?? new List<DiscoveryFilterProfiles.Profile>()).Select(DiscoveryFilterProfiles.ToDocument),
            });
        }

        /// <summary>
        /// Saves a filter profile <c>{name, filters}</c> to the user's own list. A profile of the same name (ignoring
        /// case) takes the new filters and keeps its id and place; otherwise it is added with a new id.
        /// </summary>
        /// <param name="userId">The user.</param>
        /// <param name="body">The profile.</param>
        /// <returns>200 <c>{profile}</c>; 400 <c>{error}</c> (<c>name</c>, <c>filters</c>, <c>empty</c>, or <c>full</c> with <c>max</c>).</returns>
        [HttpPost("user-settings/{userId}/discovery-filter-profiles")]
        [Authorize]
        [RequestSizeLimit(DiscoveryFilterProfiles.MaxRequestBytes)]
        [Produces("application/json")]
        public IActionResult SaveDiscoveryFilterProfile(string userId, [FromBody] JsonElement body)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null) return authorizationResult;
            if (!DiscoveryFilterProfiles.TryRead(body, out var name, out var filters, out var error))
            {
                return BadRequest(new { error });
            }

            DiscoveryFilterProfiles.Profile? saved = null;
            try
            {
                _userConfigurationManager.RmwUserConfiguration<DiscoveryFilterProfiles.Store>(authorizedUserId, DiscoveryFilterProfiles.File, store =>
                {
                    store.Profiles ??= new List<DiscoveryFilterProfiles.Profile>();
                    var same = store.Profiles.Find(p => string.Equals(p.Name, name, StringComparison.OrdinalIgnoreCase));
                    if (same != null)
                    {
                        same.Name = name;
                        same.Filters = filters;
                        saved = same;
                        return 1;
                    }

                    if (store.Profiles.Count >= DiscoveryFilterProfiles.MaxProfiles) return 0;
                    saved = new DiscoveryFilterProfiles.Profile { Id = Guid.NewGuid().ToString("N")[..12], Name = name, Filters = filters };
                    store.Profiles.Add(saved);
                    return 1;
                });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to save a Seerr filter profile for {ResolveUserDisplay(authorizedUserId)}: {ex.Message}");
                return StatusCode(500, new { error = "save" });
            }

            if (saved == null) return BadRequest(new { error = "full", max = DiscoveryFilterProfiles.MaxProfiles });
            return Ok(new { profile = DiscoveryFilterProfiles.ToDocument(saved) });
        }

        /// <summary>Deletes one of the user's own filter profiles.</summary>
        /// <param name="userId">The user.</param>
        /// <param name="profileId">The profile's id.</param>
        /// <returns>200, or 404 when the user has no such profile.</returns>
        [HttpDelete("user-settings/{userId}/discovery-filter-profiles/{profileId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult DeleteDiscoveryFilterProfile(string userId, string profileId)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null) return authorizationResult;
            int removed;
            try
            {
                removed = _userConfigurationManager.RmwUserConfiguration<DiscoveryFilterProfiles.Store>(authorizedUserId, DiscoveryFilterProfiles.File, store =>
                    store.Profiles?.RemoveAll(p => string.Equals(p.Id, profileId, StringComparison.Ordinal)) ?? 0);
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to delete a Seerr filter profile for {ResolveUserDisplay(authorizedUserId)}: {ex.Message}");
                return StatusCode(500, new { error = "save" });
            }

            return removed > 0 ? Ok(new { success = true }) : NotFound(new { error = "missing" });
        }

        /// <summary>An import preview as the endpoints answer it.</summary>
        private static object PreviewBody(MediaTagsPortable.Preview preview) => new
        {
            kind = preview.Kind,
            v = preview.V,
            name = preview.Name,
            description = preview.Description,
            imported = preview.Imported,
            changes = preview.Changes.Select(c => new { field = c.Field, from = c.From, to = c.To }),
            skipped = SkipBody(preview.Skipped),
        };

        /// <summary>Skipped fields as the endpoints answer them.</summary>
        private static object SkipBody(IEnumerable<MediaTagsPortable.Skip> skipped)
            => skipped.Select(s => new { field = s.Field, reason = s.Reason, detail = s.Detail }).ToList();

        [HttpPost("user-settings/{userId}/shortcuts.json")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult SaveUserSettingsShortcuts(string userId, [FromBody] UserShortcuts userConfiguration)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            try
            {
                // Under the file's lock, like every hidden-content.json writer: the read for the
                // bootstrap and the GET moves content that does not parse aside under it.
                lock (_userConfigurationManager.GetUserFileLock(authorizedUserId, "shortcuts.json"))
                {
                    _userConfigurationManager.SaveUserConfiguration(authorizedUserId, "shortcuts.json", userConfiguration);
                }
                _logger.Info($"Saved user shortcuts for {ResolveUserDisplay(authorizedUserId)} to shortcuts.json");
                return Ok(new { success = true, file = "shortcuts.json" });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to save user shortcuts for {ResolveUserDisplay(authorizedUserId)}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to save user shortcuts." });
            }
        }

        [HttpGet("user-settings/{userId}/bookmark.json")]
        [Authorize]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Produces("application/json")]
        public IActionResult GetUserBookmark(string userId)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            var userConfig = _userConfigurationManager.GetUserConfiguration<UserBookmark>(authorizedUserId, "bookmark.json");
            return Ok(userConfig);
        }

        [HttpPost("user-settings/{userId}/bookmark.json")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult SaveUserBookmark(string userId, [FromBody] UserBookmark userConfiguration)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            try
            {
                _userConfigurationManager.SaveUserConfiguration(authorizedUserId, "bookmark.json", userConfiguration);
                _logger.Info($"Saved enhanced bookmarks for {ResolveUserDisplay(authorizedUserId)} to bookmark.json");
                return Ok(new { success = true, file = "bookmark.json" });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to save enhanced bookmarks for {ResolveUserDisplay(authorizedUserId)}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to save enhanced bookmarks." });
            }
        }

        public sealed class AddBookmarkPayload
        {
            public string ItemId { get; set; } = string.Empty;
            public string TmdbId { get; set; } = string.Empty;
            public string TvdbId { get; set; } = string.Empty;
            public string MediaType { get; set; } = string.Empty;
            public string Name { get; set; } = string.Empty;
            public double Timestamp { get; set; }
            public string Label { get; set; } = string.Empty;
            public string SyncedFrom { get; set; } = string.Empty;
            public int? SeasonNumber { get; set; }
            public int? EpisodeNumber { get; set; }
        }

        [HttpPost("user-settings/{userId}/bookmark.json/add")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult AddUserBookmark(string userId, [FromBody] AddBookmarkPayload payload)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            if (payload == null || string.IsNullOrWhiteSpace(payload.ItemId))
            {
                return BadRequest(new { success = false, message = "ItemId is required." });
            }

            var now = DateTime.UtcNow.ToString("o");
            var bookmarkId = $"Bm_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}_{Guid.NewGuid().ToString("N").Substring(0, 9)}";

            try
            {
                _userConfigurationManager.RmwUserConfiguration<UserBookmark>(authorizedUserId, "bookmark.json", config =>
                {
                    config.Bookmarks[bookmarkId] = new BookmarkItem
                    {
                        ItemId = payload.ItemId,
                        TmdbId = payload.TmdbId ?? string.Empty,
                        TvdbId = payload.TvdbId ?? string.Empty,
                        MediaType = payload.MediaType ?? string.Empty,
                        Name = payload.Name ?? string.Empty,
                        Timestamp = payload.Timestamp,
                        Label = payload.Label ?? string.Empty,
                        CreatedAt = now,
                        UpdatedAt = now,
                        SyncedFrom = payload.SyncedFrom ?? string.Empty,
                        SeasonNumber = payload.SeasonNumber,
                        EpisodeNumber = payload.EpisodeNumber
                    };
                    return 1;
                });
                _logger.Info($"Added bookmark {bookmarkId} for {ResolveUserDisplay(authorizedUserId)}");
                return Ok(new { success = true, id = bookmarkId });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to add bookmark for {ResolveUserDisplay(authorizedUserId)}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to add bookmark." });
            }
        }

        [HttpDelete("user-settings/{userId}/bookmark.json/{bookmarkId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult RemoveUserBookmark(string userId, string bookmarkId)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            if (string.IsNullOrWhiteSpace(bookmarkId))
            {
                return BadRequest(new { success = false, message = "bookmarkId is required." });
            }

            try
            {
                var removed = false;
                _userConfigurationManager.RmwUserConfiguration<UserBookmark>(authorizedUserId, "bookmark.json", config =>
                {
                    removed = config.Bookmarks.Remove(bookmarkId);
                    return removed ? 1 : 0;
                });

                if (!removed)
                {
                    return NotFound(new { success = false, removed = false, message = "No matching bookmark to remove." });
                }

                _logger.Info($"Removed bookmark {bookmarkId} for {ResolveUserDisplay(authorizedUserId)}");
                return Ok(new { success = true, removed = true });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to remove bookmark {bookmarkId} for {ResolveUserDisplay(authorizedUserId)}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to remove bookmark." });
            }
        }

        [HttpPost("user-settings/{userId}/elsewhere.json")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult SaveUserSettingsElsewhere(string userId, [FromBody] ElsewhereSettings userConfiguration)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            try
            {
                _userConfigurationManager.SaveUserConfiguration(authorizedUserId, "elsewhere.json", userConfiguration);
                _logger.Info($"Saved user elsewhere settings for {ResolveUserDisplay(authorizedUserId)} to elsewhere.json");
                return Ok(new { success = true, file = "elsewhere.json" });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to save user elsewhere settings for {ResolveUserDisplay(authorizedUserId)}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to save user elsewhere settings." });
            }
        }

        [HttpGet("user-settings/{userId}/hidden-content.json")]
        [Authorize]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Produces("application/json")]
        public IActionResult GetUserHiddenContent(string userId)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            try
            {
                return Ok(LoadUserHiddenContentDocument(authorizedUserId));
            }
            catch (Exception ex)
            {
                _logger.Warning($"hidden-content.json could not be read for {ResolveUserDisplay(authorizedUserId)}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Hidden content could not be read. Please retry." });
            }
        }

        /// <summary>
        /// Loads (seeding defaults on first access) the user's hidden-content.json
        /// document. Shared by the hidden-content.json endpoint and /bootstrap.
        /// Throws when the stored list cannot be read (see <see cref="LoadSavedWholeDocument{T}"/>).
        /// </summary>
        private UserHiddenContent LoadUserHiddenContentDocument(string authorizedUserId)
        {
            // First-time init: seed Settings from admin defaults under RMW so a parallel CW hide can't clobber it.
            var defaultConfig = JellyfinEnhanced.Instance?.Configuration;
            if (defaultConfig != null
                && !_userConfigurationManager.UserConfigurationExists(authorizedUserId, "hidden-content.json"))
            {
                try
                {
                    _userConfigurationManager.RmwUserConfiguration<UserHiddenContent>(
                        authorizedUserId, "hidden-content.json", hc =>
                        {
                            // Re-check inside the lock: another writer may have created the file in the meantime.
                            if (hc.Items.Count > 0) return 0;
                            hc.Settings = BuildHcDefaultSettings(defaultConfig);
                            _logger.Info($"Seeded default hidden-content.json for new user {ResolveUserDisplay(authorizedUserId)} from plugin configuration.");
                            return 1;
                        });
                }
                catch (Exception ex)
                {
                    _logger.Warning($"Failed to seed hidden-content.json for {ResolveUserDisplay(authorizedUserId)}: {ex.Message}");
                }
            }

            return LoadSavedWholeDocument<UserHiddenContent>(authorizedUserId, "hidden-content.json");
        }

        private static HiddenContentSettings BuildHcDefaultSettings(PluginConfiguration src)
        {
            return new HiddenContentSettings
            {
                Enabled = src.HiddenContentDefaultEnabled,
                ShowHideButtons = src.HiddenContentDefaultShowHideButtons,
                ShowHideConfirmation = src.HiddenContentDefaultShowHideConfirmation,
                ShowButtonJellyseerr = src.HiddenContentDefaultShowButtonJellyseerr,
                ShowButtonLibrary = src.HiddenContentDefaultShowButtonLibrary,
                ShowButtonDetails = src.HiddenContentDefaultShowButtonDetails,
                ShowButtonCast = src.HiddenContentDefaultShowButtonCast,
                FilterLibrary = src.HiddenContentDefaultFilterLibrary,
                FilterDiscovery = src.HiddenContentDefaultFilterDiscovery,
                FilterSearch = src.HiddenContentDefaultFilterSearch,
                FilterCalendar = src.HiddenContentDefaultFilterCalendar,
                FilterUpcoming = src.HiddenContentDefaultFilterUpcoming,
                FilterRecommendations = src.HiddenContentDefaultFilterRecommendations,
                FilterRequests = src.HiddenContentDefaultFilterRequests,
                FilterNextUp = src.HiddenContentDefaultFilterNextUp,
                FilterContinueWatching = src.HiddenContentDefaultFilterContinueWatching,
                ExperimentalHideCollections = src.HiddenContentDefaultExperimentalHideCollections,
            };
        }

        [HttpPost("user-settings/{userId}/hidden-content.json")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult SaveUserHiddenContent(string userId, [FromBody] UserHiddenContent userConfiguration)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            if (userConfiguration == null)
            {
                return BadRequest(new { success = false, message = "Invalid hidden content payload." });
            }

            try
            {
                lock (_userConfigurationManager.GetUserFileLock(authorizedUserId, "hidden-content.json"))
                {
                    // Pre-write strict read so a corrupt existing file 503s + backs up instead of being overwritten.
                    try
                    {
                        _userConfigurationManager.GetUserConfigurationStrict<UserHiddenContent>(
                            authorizedUserId, "hidden-content.json");
                    }
                    catch (Exception strictEx) when (strictEx is InvalidDataException
                                                  || strictEx is Newtonsoft.Json.JsonException)
                    {
                        _logger.Warning($"hidden-content.json corrupt for {ResolveUserDisplay(authorizedUserId)} (backed up): {strictEx.Message}");
                        return StatusCode(503, new { success = false, message = "Hidden-content store is corrupt; backed up. Please retry." });
                    }
                    catch (IOException ioEx)
                    {
                        _logger.Warning($"hidden-content.json temporarily unreadable for {ResolveUserDisplay(authorizedUserId)}: {ioEx.Message}");
                        return StatusCode(500, new { success = false, message = "Hidden-content store is temporarily unavailable. Please retry." });
                    }

                    _userConfigurationManager.SaveUserConfiguration(authorizedUserId, "hidden-content.json", userConfiguration);
                }
                Services.HiddenContentResponseFilter.InvalidateUser(authorizedUserId);
                _logger.Info($"Saved hidden content for {ResolveUserDisplay(authorizedUserId)} to hidden-content.json");
                return Ok(new { success = true, file = "hidden-content.json" });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to save hidden content for {ResolveUserDisplay(authorizedUserId)}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to save hidden content." });
            }
        }

        // Self-or-admin accessor pair for spoilerblur.json, mirroring the other
        // per-user files — otherwise it would be the only per-user JE file an
        // administrator cannot inspect or repair remotely.
        [HttpGet("user-settings/{userId}/spoilerblur.json")]
        [Authorize]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Produces("application/json")]
        public IActionResult GetUserSpoilerBlur(string userId)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            // Lenient read on purpose: this is an inspection surface, so a corrupt
            // file should still return the (empty) default rather than 503 — the
            // user-facing spoiler-blur endpoints already handle strict reads,
            // backups and corruption reporting.
            var state = _userConfigurationManager.GetUserConfiguration<UserSpoilerBlur>(
                authorizedUserId, Services.SpoilerBlurImageFilter.SpoilerBlurFileName);
            return Ok(state);
        }

        // Hard cap per spoiler-list dict on the raw full-state save endpoint:
        // the image/field-strip filters iterate this file every request
        // (IsMovieInSpoilerScope does a library lookup per Collections key), so
        // an unbounded payload amplifies into millions of GetItemById calls per
        // library view. Mirrors the pending path's MaxPendingTmdbPerUser cap
        // this endpoint would otherwise bypass.
        private const int MaxSpoilerEntriesPerDict = 1000;

        [HttpPost("user-settings/{userId}/spoilerblur.json")]
        [Authorize]
        [Produces("application/json")]
        [Consumes("application/json")]
        // Cap the body: 4×1000 entries is a few hundred KB even with long names.
        // 2 MB leaves headroom while removing Kestrel's ~28 MB default as a DoS lever.
        [RequestSizeLimit(2 * 1024 * 1024)]
        public IActionResult SaveUserSpoilerBlur(string userId, [FromBody] UserSpoilerBlur userConfiguration)
        {
            var authorizationResult = AuthorizeUserConfigAccess(userId, out var authorizedUserId);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            if (userConfiguration == null)
            {
                return BadRequest(new { success = false, message = "Invalid Spoiler Guard payload." });
            }

            // Reject oversized payloads rather than silently truncating — dropping
            // entries would confuse a legitimate large list, and over-cap is buggy or hostile.
            if (userConfiguration.Series.Count > MaxSpoilerEntriesPerDict
                || userConfiguration.Movies.Count > MaxSpoilerEntriesPerDict
                || userConfiguration.Collections.Count > MaxSpoilerEntriesPerDict
                || userConfiguration.PendingTmdb.Count > MaxSpoilerEntriesPerDict)
            {
                _logger.Warning($"Rejecting oversized Spoiler Guard payload for {ResolveUserDisplay(authorizedUserId)} (series={userConfiguration.Series.Count}, movies={userConfiguration.Movies.Count}, collections={userConfiguration.Collections.Count}, pending={userConfiguration.PendingTmdb.Count}; cap {MaxSpoilerEntriesPerDict}).");
                return StatusCode(413, new { success = false, message = $"Spoiler Guard list exceeds the maximum of {MaxSpoilerEntriesPerDict} entries per category." });
            }

            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;
            // Snapshot pre-write pending keys to diff the promoter gate after save:
            // this endpoint is a pending writer too and must keep the gate in sync.
            HashSet<string> priorPending;
            try
            {
                var prior = _userConfigurationManager.GetUserConfiguration<UserSpoilerBlur>(authorizedUserId, fileName);
                priorPending = new HashSet<string>(prior.PendingTmdb.Keys, StringComparer.OrdinalIgnoreCase);
            }
            catch
            {
                priorPending = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            }

            try
            {
                lock (_userConfigurationManager.GetUserFileLock(authorizedUserId, fileName))
                {
                    // Pre-write strict read so a corrupt existing file 503s + backs up
                    // instead of being silently overwritten (same as hidden-content).
                    try
                    {
                        _userConfigurationManager.GetUserConfigurationStrict<UserSpoilerBlur>(
                            authorizedUserId, fileName);
                    }
                    catch (Exception strictEx) when (strictEx is InvalidDataException
                                                  || strictEx is Newtonsoft.Json.JsonException)
                    {
                        _logger.Warning($"{fileName} corrupt for {ResolveUserDisplay(authorizedUserId)} (backed up): {strictEx.Message}");
                        return StatusCode(503, new { success = false, message = "Spoiler Guard store is corrupt; backed up. Please retry." });
                    }
                    catch (IOException ioEx)
                    {
                        _logger.Warning($"{fileName} temporarily unreadable for {ResolveUserDisplay(authorizedUserId)}: {ioEx.Message}");
                        return StatusCode(500, new { success = false, message = "Spoiler Guard store is temporarily unavailable. Please retry." });
                    }

                    _userConfigurationManager.SaveUserConfiguration(authorizedUserId, fileName, userConfiguration);
                }

                // Reconcile the promoter's fast-path gate with the new PendingTmdb
                // set: register keys the payload added, unregister keys it removed.
                // Registration is idempotent, so re-registering survivors is harmless.
                if (Guid.TryParseExact(authorizedUserId, "N", out var gateUserId))
                {
                    foreach (var key in userConfiguration.PendingTmdb.Keys)
                    {
                        Services.SpoilerSeerrPendingPromoter.RegisterPending(key, gateUserId);
                    }
                    foreach (var stale in priorPending)
                    {
                        if (!userConfiguration.PendingTmdb.ContainsKey(stale))
                        {
                            Services.SpoilerSeerrPendingPromoter.UnregisterPending(stale, gateUserId);
                        }
                    }
                }

                _logger.Info($"Saved Spoiler Guard state for {ResolveUserDisplay(authorizedUserId)} to {fileName}");
                return Ok(new { success = true, file = fileName });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to save Spoiler Guard state for {ResolveUserDisplay(authorizedUserId)}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to save Spoiler Guard state." });
            }
        }

        // ─── Admin cross-user hidden-content visibility ───
        // Lets an admin see what other users have hidden, surfaced as a read-only user filter on
        // the Hidden Content page/tab. Both endpoints are admin-gated server-side via IsAdminUser()
        // and never mutate another user's data — the client `isAdmin` flag is a UX convenience only,
        // never the security boundary. See js/enhanced/hiddencontent/hidden-content-page-*.js for the consuming UI.

        /// <summary>
        /// Admin-only: lists users who have hidden at least one item, together with their
        /// hidden-item count, to populate the admin user-filter dropdown on the Hidden Content page.
        /// The calling admin is excluded because their own list is shown via the default view.
        /// </summary>
        /// <remarks>
        /// Cost: O(users-with-a-config-dir) — deserialises each such user's hidden-content.json to read
        /// its item count. The client caches the result, but it re-fetches after a cache invalidation.
        /// Fine for typical user counts; revisit (cache counts / pre-filter on file size) if it grows.
        /// </remarks>
        [HttpGet("admin/hidden-content-users")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult GetHiddenContentUsers()
        {
            if (!IsAdminUser())
                return Forbid();

            // Honour the admin config toggle: the whole cross-user feature can be disabled.
            if (JellyfinEnhanced.Instance?.Configuration?.HiddenContentAdmin != true)
                return Forbid();

            // The caller's own list is reachable through the default "My hidden content" option,
            // so omit them here to avoid a confusing duplicate entry.
            var currentUserIdN = UserHelper.GetCurrentUserId(User)?.ToString("N");

            // Enumerate only users that already have a config directory (GetAllUserIds), rather than
            // every Jellyfin user, so a pure read here never creates empty per-user folders as a side
            // effect. Anyone with hidden content necessarily already has a directory. This mirrors the
            // reset-all-users admin endpoint.
            var users = new List<(string UserId, string UserName, int Count)>();
            foreach (var userIdN in _userConfigurationManager.GetAllUserIds())
            {
                if (string.Equals(userIdN, currentUserIdN, StringComparison.OrdinalIgnoreCase))
                    continue;

                try
                {
                    // Skip stale directories left by deleted users — only surface current accounts.
                    if (!Guid.TryParseExact(userIdN, "N", out var userGuid))
                        continue;
                    var user = _userManager.GetUserById(userGuid);
                    if (user == null)
                        continue;

                    // GetUserConfiguration returns an empty default when the file is missing or
                    // unreadable, so a user who never hid anything simply reports a count of 0.
                    var cfg = _userConfigurationManager
                        .GetUserConfiguration<UserHiddenContent>(userIdN, "hidden-content.json");
                    var count = cfg?.Items?.Count ?? 0;
                    if (count == 0)
                        continue;

                    users.Add((userIdN, user.Username, count));
                }
                catch (Exception ex)
                {
                    // Per-user guard: one unreadable config must not break the whole list.
                    _logger.Warning($"Skipping user {ResolveUserDisplay(userIdN)} in hidden-content-users: {ex.Message}");
                }
            }

            var result = users
                .OrderBy(u => u.UserName, StringComparer.OrdinalIgnoreCase)
                .Select(u => new { userId = u.UserId, userName = u.UserName, count = u.Count })
                .ToList();

            return Ok(new { users = result });
        }

        /// <summary>
        /// Admin-only: returns a single user's hidden content (read-only) so an admin can review
        /// what that user has hidden. Validates the id format and never writes.
        /// </summary>
        [HttpGet("admin/hidden-content/{userId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult GetUserHiddenContentForAdmin(string userId)
        {
            if (!IsAdminUser())
                return Forbid();

            // Honour the admin config toggle.
            if (JellyfinEnhanced.Instance?.Configuration?.HiddenContentAdmin != true)
                return Forbid();

            // Match the AdminUpsertReview contract: expect a 32-char hex (N-format) id. This also
            // guards the filesystem path independently of GetUserConfigDir()'s canonicalization.
            if (string.IsNullOrWhiteSpace(userId) || !Guid.TryParseExact(userId, "N", out var userGuid) || userGuid == Guid.Empty)
                return BadRequest(new { success = false, message = "Invalid userId (expected 32-char hex)." });

            // Resolve the user before touching the config store: this returns a clean 404 for an
            // unknown id and avoids creating an empty per-user directory as a read side effect.
            var user = _userManager.GetUserById(userGuid);
            if (user == null)
                return NotFound(new { success = false, message = "User not found." });

            try
            {
                // Read-only: GetUserConfiguration yields an empty default for a missing/corrupt
                // file, so this never throws for a valid-but-empty user.
                var config = _userConfigurationManager
                    .GetUserConfiguration<UserHiddenContent>(userId, "hidden-content.json");

                return Ok(new { userId, userName = user.Username, hiddenContent = config });
            }
            catch (Exception ex)
            {
                _logger.Warning($"Admin hidden-content read failed for {ResolveUserDisplay(userId)}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to load hidden content." });
            }
        }

        /// <summary>
        /// Admin-only: unhides one or more items from another user's hidden content
        /// (admin editing). The body is a JSON array of item keys (keys of UserHiddenContent.Items).
        /// Read-modify-write under the per-user file lock so it can't clobber a concurrent change by
        /// the user themselves. Returns how many items were actually removed.
        /// </summary>
        [HttpPost("admin/hidden-content/{userId}/unhide")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult AdminUnhideForUser(string userId, [FromBody] List<string> keys)
        {
            if (!IsAdminUser())
                return Forbid();

            // Honour the admin config toggle: cross-user management can be disabled.
            if (JellyfinEnhanced.Instance?.Configuration?.HiddenContentAdmin != true)
                return Forbid();

            if (string.IsNullOrWhiteSpace(userId) || !Guid.TryParseExact(userId, "N", out var userGuid) || userGuid == Guid.Empty)
                return BadRequest(new { success = false, message = "Invalid userId (expected 32-char hex)." });

            var user = _userManager.GetUserById(userGuid);
            if (user == null)
                return NotFound(new { success = false, message = "User not found." });

            if (keys == null || keys.Count == 0)
                return BadRequest(new { success = false, message = "No item keys provided." });

            // Canonical N-format id for every store / log call, mirroring SaveUserHiddenContent.
            var userIdN = userGuid.ToString("N");

            try
            {
                var removed = 0;
                // RMW holds the per-user file lock, strict-reads (corruption → backup + throw), applies
                // the mutation, and persists only when it reports a change (returns > 0).
                _userConfigurationManager.RmwUserConfiguration<UserHiddenContent>(userIdN, "hidden-content.json", cfg =>
                {
                    var count = 0;
                    foreach (var key in keys)
                    {
                        // Keys are dictionary lookups (never used as filesystem paths); the length cap is
                        // light defence against pathological payloads.
                        if (!string.IsNullOrEmpty(key) && key.Length <= 256 && cfg.Items.Remove(key)) count++;
                    }
                    removed = count;
                    return count;
                });

                if (removed > 0)
                    Services.HiddenContentResponseFilter.InvalidateUser(userIdN);
                _logger.Info($"Admin unhid {removed} item(s) for {ResolveUserDisplay(userIdN)}.");
                return Ok(new { success = true, removed });
            }
            catch (Exception ex) when (ex is InvalidDataException || ex is Newtonsoft.Json.JsonException)
            {
                _logger.Warning($"hidden-content.json corrupt for {ResolveUserDisplay(userIdN)} during admin unhide (backed up): {ex.Message}");
                return StatusCode(503, new { success = false, message = "Hidden-content store is corrupt; backed up. Please retry." });
            }
            catch (IOException ioEx)
            {
                _logger.Warning($"hidden-content.json temporarily unreadable for {ResolveUserDisplay(userIdN)}: {ioEx.Message}");
                return StatusCode(500, new { success = false, message = "Hidden-content store is temporarily unavailable. Please retry." });
            }
            catch (Exception ex)
            {
                _logger.Error($"Admin unhide failed for {ResolveUserDisplay(userIdN)}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to update hidden content." });
            }
        }

        /// <summary>
        /// Admin-only: hides one or more items on behalf of another user (admin adding).
        /// The body is a list of hidden-content items (the same shape the client stores). Each is keyed
        /// by its item id (or tmdb-{id}) and RMW-merged into the user's hidden-content.json without
        /// overwriting an item the user already hid. Returns how many were newly added.
        /// </summary>
        [HttpPost("admin/hidden-content/{userId}/hide")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult AdminHideForUser(string userId, [FromBody] List<HiddenContentItem> items)
        {
            if (!IsAdminUser())
                return Forbid();

            // Adding is a management operation: gated by the admin config toggle.
            if (JellyfinEnhanced.Instance?.Configuration?.HiddenContentAdmin != true)
                return Forbid();

            if (string.IsNullOrWhiteSpace(userId) || !Guid.TryParseExact(userId, "N", out var userGuid) || userGuid == Guid.Empty)
                return BadRequest(new { success = false, message = "Invalid userId (expected 32-char hex)." });

            var user = _userManager.GetUserById(userGuid);
            if (user == null)
                return NotFound(new { success = false, message = "User not found." });

            if (items == null || items.Count == 0)
                return BadRequest(new { success = false, message = "No items provided." });
            if (items.Count > 200)
                return BadRequest(new { success = false, message = "Too many items (max 200)." });

            var userIdN = userGuid.ToString("N");

            // Trim any admin-supplied string to a sane maximum before it is written to another user's store.
            static string Clamp(string? s, int max) =>
                string.IsNullOrEmpty(s) ? string.Empty : (s.Length <= max ? s : s.Substring(0, max));

            try
            {
                var added = 0;
                _userConfigurationManager.RmwUserConfiguration<UserHiddenContent>(userIdN, "hidden-content.json", cfg =>
                {
                    var count = 0;
                    foreach (var it in items)
                    {
                        if (it == null) continue;
                        // Mirror the client's key scheme: item id, else tmdb-{id}.
                        var key = !string.IsNullOrEmpty(it.ItemId)
                            ? it.ItemId
                            : (!string.IsNullOrEmpty(it.TmdbId) ? $"tmdb-{it.TmdbId}" : null);
                        if (string.IsNullOrEmpty(key) || key.Length > 256) continue;
                        if (cfg.Items.ContainsKey(key)) continue; // never clobber the user's own hide
                        // Cross-user write path: bound the admin-supplied free-text fields and constrain
                        // HideScope to the known set, so a compromised admin token can't persist multi-MB
                        // strings or an unrecognised scope into another user's store.
                        it.Name = Clamp(it.Name, 512);
                        it.SeriesName = Clamp(it.SeriesName, 512);
                        it.PosterPath = Clamp(it.PosterPath, 512);
                        it.SeriesId = Clamp(it.SeriesId, 128);
                        it.Type = Clamp(it.Type, 64);
                        it.TmdbId = Clamp(it.TmdbId, 32);
                        it.HiddenAt = string.IsNullOrEmpty(it.HiddenAt) ? DateTime.UtcNow.ToString("o") : Clamp(it.HiddenAt, 64);
                        it.HideScope = it.HideScope is "global" or "continuewatching" or "nextup" or "homesections" ? it.HideScope : "global";
                        cfg.Items[key] = it;
                        count++;
                    }
                    added = count;
                    return count;
                });

                if (added > 0)
                    Services.HiddenContentResponseFilter.InvalidateUser(userIdN);
                _logger.Info($"Admin hid {added} item(s) for {ResolveUserDisplay(userIdN)}.");
                return Ok(new { success = true, added });
            }
            catch (Exception ex) when (ex is InvalidDataException || ex is Newtonsoft.Json.JsonException)
            {
                _logger.Warning($"hidden-content.json corrupt for {ResolveUserDisplay(userIdN)} during admin hide (backed up): {ex.Message}");
                return StatusCode(503, new { success = false, message = "Hidden-content store is corrupt; backed up. Please retry." });
            }
            catch (IOException ioEx)
            {
                _logger.Warning($"hidden-content.json temporarily unreadable for {ResolveUserDisplay(userIdN)}: {ioEx.Message}");
                return StatusCode(500, new { success = false, message = "Hidden-content store is temporarily unavailable. Please retry." });
            }
            catch (Exception ex)
            {
                _logger.Error($"Admin hide failed for {ResolveUserDisplay(userIdN)}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to update hidden content." });
            }
        }
        // ─── Spoiler Guard ─── Per-user list of series IDs the user has opted
        // into Spoiler Guard for. The image filter (Services/SpoilerBlurImageFilter.cs)
        // reads spoilerblur.json on every image request and blurs every UNWATCHED
        // episode of any series in that list. Watched episodes pass through unblurred.

        // Returns a snapshot of any spoilerblur.json corruption events
        // that have been logged this process-lifetime. Diagnostic endpoint:
        // there is no UI consumer yet — it exists so an admin (or a user,
        // for their own events) can check whether Spoiler Guard preferences
        // were reset after a corrupt-file backup, without shell access.
        // Per-user — each user only sees their OWN corruption events.
        // Admins see all users (so they can advise affected users).
        [HttpGet("spoiler-blur/health")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult GetSpoilerBlurHealth()
        {
            // Role-first admin check so Administrator API keys (role claim,
            // no user id) work — same pattern as IsAdminUser() everywhere else.
            var isAdmin = IsAdminUser();
            var userId = UserHelper.GetCurrentUserId(User);
            if (!isAdmin && (userId == null || userId == Guid.Empty)) return Forbid();
            var userKey = userId.HasValue && userId.Value != Guid.Empty
                ? userId.Value.ToString("N")
                : null; // admin API key: no user identity, sees all events

            var log = Services.SpoilerUserResolver.GetCorruptionLog();
            var events = new List<object>();
            foreach (var kvp in log)
            {
                if (!isAdmin && kvp.Key != userKey) continue; // non-admin: only own
                events.Add(new
                {
                    userId = kvp.Key,
                    userDisplay = kvp.Value.UserDisplay,
                    at = kvp.Value.At.ToString("o", System.Globalization.CultureInfo.InvariantCulture),
                    reason = kvp.Value.Reason,
                });
            }
            return Ok(new
            {
                healthy = events.Count == 0,
                corruptionEvents = events,
            });
        }

        // Admin acks any corruption event (clears the banner); users ack their own.
        [HttpDelete("spoiler-blur/health/{targetUserId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult AckSpoilerBlurCorruption(string targetUserId)
        {
            // Role-first admin check: Administrator API keys can ack any user's
            // events; non-admins need a user identity and ack only their own.
            var isAdmin = IsAdminUser();
            var userId = UserHelper.GetCurrentUserId(User);
            if (!isAdmin && (userId == null || userId == Guid.Empty)) return Forbid();
            var userKey = userId.HasValue && userId.Value != Guid.Empty
                ? userId.Value.ToString("N")
                : null;

            if (!Guid.TryParse(targetUserId, out var tGuid)
                && !Guid.TryParseExact(targetUserId, "N", out tGuid))
            {
                return BadRequest(new { success = false, message = "Invalid userId." });
            }
            var tKey = tGuid.ToString("N");
            if (!isAdmin && tKey != userKey) return Forbid();
            Services.SpoilerUserResolver.ClearCorruption(tKey);
            return Ok(new { success = true });
        }

        // ─── Spoiler Guard: apply auto-enable scope to existing titles ───
        // Admin-only. Library-add auto-enable never re-arms on rescans (so a
        // user's opt-out sticks); these routes back the config page's explicit
        // "Apply to existing titles now" action instead. Preview is a dry run
        // with the SAVED scope; start hands the options to the scheduled task
        // (so progress/cancel also show in Dashboard > Scheduled Tasks).

        private MediaBrowser.Model.Tasks.IScheduledTaskWorker? GetSpoilerApplyExistingWorker()
        {
            return _taskManager.ScheduledTasks.FirstOrDefault(w => w.ScheduledTask is ScheduledTasks.SpoilerApplyExistingTitlesTask);
        }

        [HttpGet("spoiler-blur/apply-existing/preview")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult PreviewSpoilerApplyExisting([FromQuery] bool skipStarted = false)
        {
            if (!IsAdminUser()) return Forbid();
            if (JellyfinEnhanced.Instance?.Configuration?.SpoilerBlurEnabled != true)
            {
                return Conflict(new { success = false, message = "Spoiler Guard is disabled." });
            }
            var worker = GetSpoilerApplyExistingWorker();
            if (worker != null && worker.State != MediaBrowser.Model.Tasks.TaskState.Idle)
            {
                return Conflict(new { success = false, message = "A run is already in progress." });
            }
            try
            {
                var summary = _spoilerExistingApplier.Preview(new Services.SpoilerExistingTitlesApplier.Options { SkipStarted = skipStarted }, HttpContext.RequestAborted);
                if (summary.Error != null) return StatusCode(500, new { success = false, message = summary.Error });
                return Ok(summary);
            }
            catch (OperationCanceledException) when (HttpContext.RequestAborted.IsCancellationRequested)
            {
                return StatusCode(499); // browser went away
            }
        }

        [HttpPost("spoiler-blur/apply-existing")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult StartSpoilerApplyExisting([FromQuery] bool skipStarted = false)
        {
            if (!IsAdminUser()) return Forbid();
            if (JellyfinEnhanced.Instance?.Configuration?.SpoilerBlurEnabled != true)
            {
                return Conflict(new { success = false, message = "Spoiler Guard is disabled." });
            }
            var worker = GetSpoilerApplyExistingWorker();
            if (worker == null) return StatusCode(503, new { success = false, message = "The scheduled task is not registered." });
            if (worker.State != MediaBrowser.Model.Tasks.TaskState.Idle)
            {
                return Conflict(new { success = false, message = "A run is already in progress." });
            }
            var completedRuns = _spoilerExistingApplier.CompletedRuns;
            var options = new Services.SpoilerExistingTitlesApplier.Options { SkipStarted = skipStarted };
            _spoilerExistingApplier.SetPendingOptions(options);
            // If a dashboard start wins the race between the state check and
            // here, the worker rejects this start inside its own Task: drop
            // these options then so a later dashboard run keeps the defaults
            // (they also expire after a minute as a backstop).
            var start = _taskManager.Execute(worker, new MediaBrowser.Model.Tasks.TaskOptions());
            start.ContinueWith(
                _ => _spoilerExistingApplier.ClearPendingOptions(options),
                CancellationToken.None,
                TaskContinuationOptions.OnlyOnFaulted,
                TaskScheduler.Default);
            _logger.Info($"SpoilerApplyExisting: run started from the config page by {ResolveUserDisplay(UserHelper.GetCurrentUserId(User)?.ToString("N") ?? string.Empty)} (skip started: {skipStarted})");
            return Accepted(new { success = true, taskId = worker.Id, completedRuns });
        }

        [HttpGet("spoiler-blur/apply-existing/status")]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Authorize]
        [Produces("application/json")]
        public IActionResult GetSpoilerApplyExistingStatus()
        {
            if (!IsAdminUser()) return Forbid();
            var worker = GetSpoilerApplyExistingWorker();
            return Ok(new
            {
                taskId = worker?.Id,
                state = worker?.State.ToString() ?? "Unavailable",
                progress = worker?.CurrentProgress,
                completedRuns = _spoilerExistingApplier.CompletedRuns,
                lastRun = _spoilerExistingApplier.LastRun,
            });
        }

        /// <summary>
        /// The caller's Spoiler Guard state exactly as GET spoiler-blur/series returns
        /// it on success, for the bootstrap payload. Null when the file cannot be read
        /// cleanly: the client then asks that endpoint, which quarantines and reports
        /// a corrupt file as before (this read never quarantines anything).
        /// </summary>
        private UserSpoilerBlur? TryReadSpoilerBlurStateForBootstrap(string userKey)
        {
            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;
            try
            {
                if (!_userConfigurationManager.UserConfigurationExists(userKey, fileName))
                {
                    return new UserSpoilerBlur();
                }

                return _userConfigurationManager.GetUserConfigurationStrict<UserSpoilerBlur>(
                    userKey, fileName, quarantineCorrupt: false);
            }
            catch (Exception)
            {
                // The strict reader logs read/parse failures; the endpoint reports them.
                return null;
            }
        }

        /// <summary>
        /// Whether the caller's Spoiler Guard covers a movie, directly or through a
        /// collection. Client state lists collection ids, not the movies inside them.
        /// </summary>
        /// <param name="movieId">The movie's Jellyfin id.</param>
        /// <returns><c>{inScope}</c>, for the caller's own state only.</returns>
        [HttpGet("spoiler-blur/movies/{movieId}/in-scope")]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Authorize]
        [Produces("application/json")]
        public IActionResult GetSpoilerMovieScope(string movieId)
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();
            if (!Guid.TryParse(movieId, out var id) || id == Guid.Empty)
            {
                return BadRequest(new { success = false, message = "Invalid movie id." });
            }

            var state = _spoilerResolver.LoadUserState(HttpContext, userId.Value);
            if (!_spoilerResolver.TryGetMovieScope(state, id, out var inScope))
            {
                // Unknown isn't "out of scope": the client keeps its protection on a failure.
                return StatusCode(503, new { success = false, message = "Could not resolve Spoiler Guard scope." });
            }

            return Ok(new { inScope });
        }

        [HttpGet("spoiler-blur/series")]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Authorize]
        [Produces("application/json")]
        public IActionResult GetSpoilerBlurSeries()
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();
            var userKey = userId.Value.ToString("N");
            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;

            // Distinguish "file missing" (empty + 200, normal first-time state)
            // from "corrupt/unreadable" (503 + backup-made hint). A lenient read
            // silently returns empty on parse error — the user would think their
            // spoiler list was wiped.
            if (!_userConfigurationManager.UserConfigurationExists(userKey, fileName))
            {
                return Ok(new UserSpoilerBlur());
            }
            try
            {
                var state = _userConfigurationManager.GetUserConfigurationStrict<UserSpoilerBlur>(
                    userKey, fileName);
                return Ok(state);
            }
            catch (InvalidDataException strictEx)
            {
                _logger.Warning($"spoilerblur.json corrupt for {ResolveUserDisplay(userKey)} (backed up): {strictEx.Message}");
                Services.SpoilerUserResolver.RecordCorruption(userKey, ResolveUserDisplay(userKey), strictEx.Message);
                return StatusCode(503, new { success = false, message = "Spoiler Guard data was corrupt and has been backed up. Your stored values have been reset to defaults — please reconfigure." });
            }
            catch (Newtonsoft.Json.JsonException strictEx)
            {
                _logger.Warning($"spoilerblur.json corrupt for {ResolveUserDisplay(userKey)} (backed up): {strictEx.Message}");
                Services.SpoilerUserResolver.RecordCorruption(userKey, ResolveUserDisplay(userKey), strictEx.Message);
                return StatusCode(503, new { success = false, message = "Spoiler Guard data was corrupt and has been backed up. Your stored values have been reset to defaults — please reconfigure." });
            }
        }

        // Per-user override toggles for the admin's strip categories. Nullable
        // bools where null means "inherit admin policy"; SkipDisableConfirm is a
        // permanent flag replacing the per-session "Don't ask for 15 minutes" snooze.
        [HttpGet("spoiler-blur/user-prefs")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult GetSpoilerBlurUserPrefs()
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();
            var userKey = userId.Value.ToString("N");
            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;

            if (!_userConfigurationManager.UserConfigurationExists(userKey, fileName))
            {
                return Ok(new SpoilerBlurUserPrefs());
            }
            try
            {
                var state = _userConfigurationManager.GetUserConfigurationStrict<UserSpoilerBlur>(
                    userKey, fileName);
                return Ok(state.Prefs ?? new SpoilerBlurUserPrefs());
            }
            catch (InvalidDataException strictEx)
            {
                _logger.Warning($"spoilerblur.json corrupt for {ResolveUserDisplay(userKey)} (backed up): {strictEx.Message}");
                Services.SpoilerUserResolver.RecordCorruption(userKey, ResolveUserDisplay(userKey), strictEx.Message);
                return StatusCode(503, new { success = false, message = "Spoiler Guard data was corrupt and has been backed up. Your stored values have been reset to defaults — please reconfigure." });
            }
            catch (Newtonsoft.Json.JsonException strictEx)
            {
                _logger.Warning($"spoilerblur.json corrupt for {ResolveUserDisplay(userKey)} (backed up): {strictEx.Message}");
                Services.SpoilerUserResolver.RecordCorruption(userKey, ResolveUserDisplay(userKey), strictEx.Message);
                return StatusCode(503, new { success = false, message = "Spoiler Guard data was corrupt and has been backed up. Your stored values have been reset to defaults — please reconfigure." });
            }
        }

        [HttpPost("spoiler-blur/user-prefs")]
        [Authorize]
        [Produces("application/json")]
        [Consumes("application/json")]
        [RequestSizeLimit(8 * 1024)]
        public IActionResult SetSpoilerBlurUserPrefs([FromBody] SpoilerBlurUserPrefs? body)
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();
            if (body == null) return BadRequest(new { success = false, message = "Missing body." });

            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;
            var userKey = userId.Value.ToString("N");

            try
            {
                _userConfigurationManager.RmwUserConfiguration<UserSpoilerBlur>(
                    userKey, fileName, state =>
                {
                    state.Prefs = new SpoilerBlurUserPrefs
                    {
                        HideSeriesDescriptions = body.HideSeriesDescriptions,
                        HideEpisodeDescriptions = body.HideEpisodeDescriptions,
                        HideTags = body.HideTags,
                        HideChapterNames = body.HideChapterNames,
                        HideTaglines = body.HideTaglines,
                        HideRatings = body.HideRatings,
                        HideAirDate = body.HideAirDate,
                        ReplaceEpisodeTitles = body.ReplaceEpisodeTitles,
                        HideCast = body.HideCast,
                        HideReviews = body.HideReviews,
                        HideTrickplay = body.HideTrickplay,
                        HideSeasonPosters = body.HideSeasonPosters,
                        UseAdvancedCategories = body.UseAdvancedCategories,
                        SkipDisableConfirm = body.SkipDisableConfirm,
                    };
                    return 1;
                });
                return Ok(new { success = true, prefs = body });
            }
            catch (InvalidDataException strictEx)
            {
                _logger.Warning($"spoilerblur.json corrupt for {ResolveUserDisplay(userKey)} (backed up): {strictEx.Message}");
                Services.SpoilerUserResolver.RecordCorruption(userKey, ResolveUserDisplay(userKey), strictEx.Message);
                return StatusCode(503, new { success = false, message = "Spoiler Guard data was corrupt and has been backed up. Your stored values have been reset to defaults — please reconfigure." });
            }
            catch (Newtonsoft.Json.JsonException strictEx)
            {
                _logger.Warning($"spoilerblur.json corrupt for {ResolveUserDisplay(userKey)} (backed up): {strictEx.Message}");
                Services.SpoilerUserResolver.RecordCorruption(userKey, ResolveUserDisplay(userKey), strictEx.Message);
                return StatusCode(503, new { success = false, message = "Spoiler Guard data was corrupt and has been backed up. Your stored values have been reset to defaults — please reconfigure." });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to save Spoiler Guard user prefs for {ResolveUserDisplay(userKey)}: {ex.GetType().Name}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to save user prefs." });
            }
        }

        [HttpPost("spoiler-blur/series/{seriesId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult EnableSpoilerBlurForSeries(string seriesId)
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();

            if (!Guid.TryParse(seriesId, out var seriesGuid)
                && !Guid.TryParseExact(seriesId, "N", out seriesGuid))
            {
                return BadRequest(new { success = false, message = "Invalid seriesId." });
            }

            // Confirm the item exists and is a series the user can access.
            // GetItemById returns null when filtered out by library access — 404
            // so we don't leak existence. Also treat any lookup throw as 404:
            // arbitrary GUIDs hitting a partially-stored row make Jellyfin's
            // deserializer throw ("Cannot deserialize unknown type").
            var jUser = _userManager.GetUserById(userId.Value);
            if (jUser == null) return Forbid();
            MediaBrowser.Controller.Entities.BaseItem? item = null;
            try
            {
                item = _libraryManager.GetItemById<MediaBrowser.Controller.Entities.BaseItem>(seriesGuid, jUser);
            }
            catch (Exception ex)
            {
                _logger.Warning($"GetItemById<BaseItem> threw for {seriesGuid}: {ex.GetType().Name}: {ex.Message}");
            }
            if (item is not MediaBrowser.Controller.Entities.TV.Series series)
            {
                return NotFound(new { success = false, message = "Series not found or not accessible." });
            }

            var key = seriesGuid.ToString("N");
            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;
            var userKey = userId.Value.ToString("N");

            try
            {
                // RmwUserConfiguration reads strict: it refuses corrupt JSON (backs up
                // to *.corrupt-<ts>) instead of returning empty + clobbering other opt-ins.
                _userConfigurationManager.RmwUserConfiguration<UserSpoilerBlur>(
                    userKey, fileName, state =>
                {
                    // Preserve original EnabledAt on re-toggle; refresh SeriesName
                    // opportunistically (covers renames). Return 0 (no-write) when
                    // truly unchanged so we don't burn a disk write on each re-toggle.
                    if (state.Series.TryGetValue(key, out var existing))
                    {
                        var newName = series.Name ?? existing.SeriesName;
                        if (string.Equals(existing.SeriesName, newName, StringComparison.Ordinal))
                        {
                            return 0;
                        }
                        existing.SeriesName = newName;
                        return 1;
                    }
                    state.Series[key] = new SpoilerBlurSeriesEntry
                    {
                        SeriesId = key,
                        SeriesName = series.Name ?? string.Empty,
                        EnabledAt = DateTime.UtcNow.ToString("o", System.Globalization.CultureInfo.InvariantCulture),
                    };
                    return 1;
                });
                _logger.Info($"Spoiler Guard enabled for series '{series.Name}' ({key}) by {ResolveUserDisplay(userKey)}");
                return Ok(new { success = true, seriesId = key, name = series.Name });
            }
            catch (InvalidDataException strictEx)
            {
                _logger.Warning($"spoilerblur.json corrupt for {ResolveUserDisplay(userKey)} (backed up): {strictEx.Message}");
                Services.SpoilerUserResolver.RecordCorruption(userKey, ResolveUserDisplay(userKey), strictEx.Message);
                return StatusCode(503, new { success = false, message = "Spoiler Guard data was corrupt and has been backed up. Your stored values have been reset to defaults — please reconfigure." });
            }
            catch (Newtonsoft.Json.JsonException strictEx)
            {
                _logger.Warning($"spoilerblur.json corrupt for {ResolveUserDisplay(userKey)} (backed up): {strictEx.Message}");
                Services.SpoilerUserResolver.RecordCorruption(userKey, ResolveUserDisplay(userKey), strictEx.Message);
                return StatusCode(503, new { success = false, message = "Spoiler Guard data was corrupt and has been backed up. Your stored values have been reset to defaults — please reconfigure." });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to enable spoiler blur for series {key}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to save spoiler blur state." });
            }
        }

        [HttpDelete("spoiler-blur/series/{seriesId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult DisableSpoilerBlurForSeries(string seriesId)
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();

            if (!Guid.TryParse(seriesId, out var seriesGuid)
                && !Guid.TryParseExact(seriesId, "N", out seriesGuid))
            {
                return BadRequest(new { success = false, message = "Invalid seriesId." });
            }

            var key = seriesGuid.ToString("N");
            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;
            var userKey = userId.Value.ToString("N");

            try
            {
                bool removed = false;
                _userConfigurationManager.RmwUserConfiguration<UserSpoilerBlur>(
                    userKey, fileName, state =>
                {
                    removed = state.Series.Remove(key);
                    return removed ? 1 : 0;
                });
                if (!removed)
                {
                    // Log so a client/server desync (two tabs, stale cache) is
                    // observable instead of silently returning success.
                    _logger.Info($"Spoiler Guard disable was a no-op for series {key} by {ResolveUserDisplay(userKey)} — series was not in the user's spoiler-blur list.");
                    return Ok(new { success = true, seriesId = key, removed = false });
                }
                _logger.Info($"Spoiler Guard disabled for series {key} by {ResolveUserDisplay(userKey)}");
                return Ok(new { success = true, seriesId = key, removed = true });
            }
            catch (InvalidDataException strictEx)
            {
                _logger.Warning($"spoilerblur.json corrupt for {ResolveUserDisplay(userKey)} (backed up): {strictEx.Message}");
                Services.SpoilerUserResolver.RecordCorruption(userKey, ResolveUserDisplay(userKey), strictEx.Message);
                return StatusCode(503, new { success = false, message = "Spoiler Guard data was corrupt and has been backed up. Your stored values have been reset to defaults — please reconfigure." });
            }
            catch (Newtonsoft.Json.JsonException strictEx)
            {
                _logger.Warning($"spoilerblur.json corrupt for {ResolveUserDisplay(userKey)} (backed up): {strictEx.Message}");
                Services.SpoilerUserResolver.RecordCorruption(userKey, ResolveUserDisplay(userKey), strictEx.Message);
                return StatusCode(503, new { success = false, message = "Spoiler Guard data was corrupt and has been backed up. Your stored values have been reset to defaults — please reconfigure." });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to disable spoiler blur for series {key}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to save spoiler blur state." });
            }
        }

        public class SpoilerBlurMovieRequest
        {
            public string? MovieName { get; set; }
        }

        // Per-movie Spoiler Guard opt-in — stored in the same spoilerblur.json
        // (UserSpoilerBlur.Movies dict). Blurs the movie's poster/backdrop and
        // field-strips its metadata until the user marks it Played.
        [HttpPost("spoiler-blur/movies/{movieId}")]
        [Authorize]
        [RequestSizeLimit(8 * 1024)]
        [Produces("application/json")]
        public IActionResult EnableSpoilerBlurForMovie(string movieId, [FromBody] SpoilerBlurMovieRequest? body = null)
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();

            if (!Guid.TryParse(movieId, out var movieGuid)
                && !Guid.TryParseExact(movieId, "N", out movieGuid))
            {
                return BadRequest(new { success = false, message = "Invalid movieId." });
            }

            // Same protection as the Series endpoint: bogus GUID can throw
            // InvalidOperationException from Jellyfin's deserializer.
            var jUser = _userManager.GetUserById(userId.Value);
            if (jUser == null) return Forbid();
            MediaBrowser.Controller.Entities.BaseItem? item = null;
            try
            {
                item = _libraryManager.GetItemById<MediaBrowser.Controller.Entities.BaseItem>(movieGuid, jUser);
            }
            catch (Exception ex)
            {
                _logger.Warning($"GetItemById<BaseItem> threw for {movieGuid}: {ex.GetType().Name}: {ex.Message}");
            }
            if (item is not MediaBrowser.Controller.Entities.Movies.Movie movie)
            {
                return NotFound(new { success = false, message = "Movie not found or not accessible." });
            }

            var key = movieGuid.ToString("N");
            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;
            var userKey = userId.Value.ToString("N");

            // Sanitize provided MovieName: strip HTML tags + angle brackets, cap
            // length. Do NOT strip apostrophes/quotes/backticks — titles legitimately
            // contain them (e.g. "Don't Look Up") and stripping mangles the display
            // value. Consumers render via textContent, so the <>/HTML strip is enough
            // defense-in-depth at the storage layer.
            string movieNameSanitized = (movie.Name ?? string.Empty);
            if (body?.MovieName is string clientName && !string.IsNullOrEmpty(clientName))
            {
                var cleaned = System.Text.RegularExpressions.Regex.Replace(clientName, "<[^>]+>", string.Empty);
                cleaned = cleaned.Replace("<", string.Empty).Replace(">", string.Empty);
                if (cleaned.Length > 200) cleaned = cleaned.Substring(0, 200);
                if (!string.IsNullOrWhiteSpace(cleaned)) movieNameSanitized = cleaned;
            }

            try
            {
                _userConfigurationManager.RmwUserConfiguration<UserSpoilerBlur>(
                    userKey, fileName, state =>
                {
                    if (state.Movies.TryGetValue(key, out var existing))
                    {
                        if (string.Equals(existing.MovieName, movieNameSanitized, StringComparison.Ordinal))
                        {
                            return 0;
                        }
                        existing.MovieName = movieNameSanitized;
                        return 1;
                    }
                    state.Movies[key] = new SpoilerBlurMovieEntry
                    {
                        MovieId = key,
                        MovieName = movieNameSanitized,
                        EnabledAt = DateTime.UtcNow.ToString("o", System.Globalization.CultureInfo.InvariantCulture),
                    };
                    return 1;
                });
                _logger.Info($"Spoiler Guard enabled for movie '{movie.Name}' ({key}) by {ResolveUserDisplay(userKey)}");
                return Ok(new { success = true, movieId = key, name = movie.Name });
            }
            catch (InvalidDataException strictEx)
            {
                _logger.Warning($"spoilerblur.json corrupt for {ResolveUserDisplay(userKey)} (backed up): {strictEx.Message}");
                Services.SpoilerUserResolver.RecordCorruption(userKey, ResolveUserDisplay(userKey), strictEx.Message);
                return StatusCode(503, new { success = false, message = "Spoiler Guard data was corrupt and has been backed up. Your stored values have been reset to defaults — please reconfigure." });
            }
            catch (Newtonsoft.Json.JsonException strictEx)
            {
                _logger.Warning($"spoilerblur.json corrupt for {ResolveUserDisplay(userKey)} (backed up): {strictEx.Message}");
                Services.SpoilerUserResolver.RecordCorruption(userKey, ResolveUserDisplay(userKey), strictEx.Message);
                return StatusCode(503, new { success = false, message = "Spoiler Guard data was corrupt and has been backed up. Your stored values have been reset to defaults — please reconfigure." });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to enable spoiler blur for movie {key}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to save spoiler blur state." });
            }
        }

        [HttpDelete("spoiler-blur/movies/{movieId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult DisableSpoilerBlurForMovie(string movieId)
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();

            if (!Guid.TryParse(movieId, out var movieGuid)
                && !Guid.TryParseExact(movieId, "N", out movieGuid))
            {
                return BadRequest(new { success = false, message = "Invalid movieId." });
            }

            var key = movieGuid.ToString("N");
            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;
            var userKey = userId.Value.ToString("N");

            try
            {
                bool removed = false;
                _userConfigurationManager.RmwUserConfiguration<UserSpoilerBlur>(
                    userKey, fileName, state =>
                {
                    removed = state.Movies.Remove(key);
                    return removed ? 1 : 0;
                });
                if (!removed)
                {
                    _logger.Info($"Spoiler Guard disable was a no-op for movie {key} by {ResolveUserDisplay(userKey)} — movie was not in the user's spoiler-blur list.");
                    return Ok(new { success = true, movieId = key, removed = false });
                }
                _logger.Info($"Spoiler Guard disabled for movie {key} by {ResolveUserDisplay(userKey)}");
                return Ok(new { success = true, movieId = key, removed = true });
            }
            catch (InvalidDataException strictEx)
            {
                _logger.Warning($"spoilerblur.json corrupt for {ResolveUserDisplay(userKey)} (backed up): {strictEx.Message}");
                Services.SpoilerUserResolver.RecordCorruption(userKey, ResolveUserDisplay(userKey), strictEx.Message);
                return StatusCode(503, new { success = false, message = "Spoiler Guard data was corrupt and has been backed up. Your stored values have been reset to defaults — please reconfigure." });
            }
            catch (Newtonsoft.Json.JsonException strictEx)
            {
                _logger.Warning($"spoilerblur.json corrupt for {ResolveUserDisplay(userKey)} (backed up): {strictEx.Message}");
                Services.SpoilerUserResolver.RecordCorruption(userKey, ResolveUserDisplay(userKey), strictEx.Message);
                return StatusCode(503, new { success = false, message = "Spoiler Guard data was corrupt and has been backed up. Your stored values have been reset to defaults — please reconfigure." });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to disable spoiler blur for movie {key}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to save spoiler blur state." });
            }
        }

        public class SpoilerBlurCollectionRequest
        {
            public string? CollectionName { get; set; }
        }

        // Per-collection Spoiler Guard opt-in. A collection (BoxSet) is a SHORTCUT:
        // toggling here protects every movie inside (each until watched), while the
        // collection's OWN art/DTO pass through clear — it's the entry point clicked.
        [HttpPost("spoiler-blur/collections/{collectionId}")]
        [Authorize]
        [RequestSizeLimit(8 * 1024)]
        [Produces("application/json")]
        public IActionResult EnableSpoilerBlurForCollection(string collectionId, [FromBody] SpoilerBlurCollectionRequest? body = null)
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();

            if (!Guid.TryParse(collectionId, out var collGuid)
                && !Guid.TryParseExact(collectionId, "N", out collGuid))
            {
                return BadRequest(new { success = false, message = "Invalid collectionId." });
            }

            var jUser = _userManager.GetUserById(userId.Value);
            if (jUser == null) return Forbid();
            MediaBrowser.Controller.Entities.BaseItem? item = null;
            try
            {
                item = _libraryManager.GetItemById<MediaBrowser.Controller.Entities.BaseItem>(collGuid, jUser);
            }
            catch (Exception ex)
            {
                _logger.Warning($"GetItemById<BaseItem> threw for {collGuid}: {ex.GetType().Name}: {ex.Message}");
            }
            if (item is not MediaBrowser.Controller.Entities.Movies.BoxSet boxSet)
            {
                return NotFound(new { success = false, message = "Collection not found or not accessible." });
            }

            var key = collGuid.ToString("N");
            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;
            var userKey = userId.Value.ToString("N");

            string collNameSanitized = (boxSet.Name ?? string.Empty);
            if (body?.CollectionName is string clientName && !string.IsNullOrEmpty(clientName))
            {
                var cleaned = System.Text.RegularExpressions.Regex.Replace(clientName, "<[^>]+>", string.Empty);
                cleaned = cleaned.Replace("<", string.Empty).Replace(">", string.Empty);
                if (cleaned.Length > 200) cleaned = cleaned.Substring(0, 200);
                if (!string.IsNullOrWhiteSpace(cleaned)) collNameSanitized = cleaned;
            }

            try
            {
                _userConfigurationManager.RmwUserConfiguration<UserSpoilerBlur>(
                    userKey, fileName, state =>
                {
                    if (state.Collections.TryGetValue(key, out var existing))
                    {
                        if (string.Equals(existing.CollectionName, collNameSanitized, StringComparison.Ordinal))
                        {
                            return 0;
                        }
                        existing.CollectionName = collNameSanitized;
                        return 1;
                    }
                    state.Collections[key] = new SpoilerBlurCollectionEntry
                    {
                        CollectionId = key,
                        CollectionName = collNameSanitized,
                        EnabledAt = DateTime.UtcNow.ToString("o", System.Globalization.CultureInfo.InvariantCulture),
                    };
                    return 1;
                });
                _logger.Info($"Spoiler Guard enabled for collection '{boxSet.Name}' ({key}) by {ResolveUserDisplay(userKey)}");
                return Ok(new { success = true, collectionId = key, name = boxSet.Name });
            }
            catch (InvalidDataException strictEx)
            {
                _logger.Warning($"spoilerblur.json corrupt for {ResolveUserDisplay(userKey)} (backed up): {strictEx.Message}");
                Services.SpoilerUserResolver.RecordCorruption(userKey, ResolveUserDisplay(userKey), strictEx.Message);
                return StatusCode(503, new { success = false, message = "Spoiler Guard data was corrupt and has been backed up. Your stored values have been reset to defaults — please reconfigure." });
            }
            catch (Newtonsoft.Json.JsonException strictEx)
            {
                _logger.Warning($"spoilerblur.json corrupt for {ResolveUserDisplay(userKey)} (backed up): {strictEx.Message}");
                Services.SpoilerUserResolver.RecordCorruption(userKey, ResolveUserDisplay(userKey), strictEx.Message);
                return StatusCode(503, new { success = false, message = "Spoiler Guard data was corrupt and has been backed up. Your stored values have been reset to defaults — please reconfigure." });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to enable spoiler blur for collection {key}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to save spoiler blur state." });
            }
        }

        [HttpDelete("spoiler-blur/collections/{collectionId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult DisableSpoilerBlurForCollection(string collectionId)
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();

            if (!Guid.TryParse(collectionId, out var collGuid)
                && !Guid.TryParseExact(collectionId, "N", out collGuid))
            {
                return BadRequest(new { success = false, message = "Invalid collectionId." });
            }

            var key = collGuid.ToString("N");
            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;
            var userKey = userId.Value.ToString("N");

            try
            {
                bool removed = false;
                _userConfigurationManager.RmwUserConfiguration<UserSpoilerBlur>(
                    userKey, fileName, state =>
                {
                    removed = state.Collections.Remove(key);
                    return removed ? 1 : 0;
                });
                if (!removed)
                {
                    _logger.Info($"Spoiler Guard disable was a no-op for collection {key} by {ResolveUserDisplay(userKey)} — collection was not in the user's spoiler-blur list.");
                    return Ok(new { success = true, collectionId = key, removed = false });
                }
                _logger.Info($"Spoiler Guard disabled for collection {key} by {ResolveUserDisplay(userKey)}");
                return Ok(new { success = true, collectionId = key, removed = true });
            }
            catch (InvalidDataException strictEx)
            {
                _logger.Warning($"spoilerblur.json corrupt for {ResolveUserDisplay(userKey)} (backed up): {strictEx.Message}");
                Services.SpoilerUserResolver.RecordCorruption(userKey, ResolveUserDisplay(userKey), strictEx.Message);
                return StatusCode(503, new { success = false, message = "Spoiler Guard data was corrupt and has been backed up. Your stored values have been reset to defaults — please reconfigure." });
            }
            catch (Newtonsoft.Json.JsonException strictEx)
            {
                _logger.Warning($"spoilerblur.json corrupt for {ResolveUserDisplay(userKey)} (backed up): {strictEx.Message}");
                Services.SpoilerUserResolver.RecordCorruption(userKey, ResolveUserDisplay(userKey), strictEx.Message);
                return StatusCode(503, new { success = false, message = "Spoiler Guard data was corrupt and has been backed up. Your stored values have been reset to defaults — please reconfigure." });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to disable spoiler blur for collection {key}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to save spoiler blur state." });
            }
        }

        // ─── Pre-acquisition pending Spoiler Guard (Seerr / not-yet-downloaded) ───
        // Registers Spoiler Guard intent for a TMDB id that may not yet be in the
        // library. Two sources: (a) the Seerr modal's manual "Enable spoiler" button
        // (allowed whenever SpoilerBlurEnabled, even when the Request button is
        // disabled), (b) auto on Seerr request (SpoilerAutoEnableOnSeerrRequest).
        // If the id resolves to an accessible library item we promote straight into
        // Series/Movies; otherwise we record into PendingTmdb and
        // SpoilerSeerrPendingPromoter promotes it on ItemAdded.
        [HttpPost("spoiler-blur/pending/{mediaType}/{tmdbId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult EnableSpoilerBlurPending(string mediaType, string tmdbId, [FromQuery] string? displayName = null)
        {
            var cfg = JellyfinEnhanced.Instance?.Configuration;
            if (cfg?.SpoilerBlurEnabled != true)
            {
                return StatusCode(503, new { success = false, message = "Spoiler Guard is disabled by the administrator." });
            }

            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();

            var normalizedType = (mediaType ?? string.Empty).ToLowerInvariant();
            if (normalizedType != "tv" && normalizedType != "movie")
            {
                return BadRequest(new { success = false, message = "mediaType must be 'tv' or 'movie'." });
            }
            // TMDB ids are positive integers; reject anything else so we don't
            // store junk keys that the promoter would never match.
            if (string.IsNullOrWhiteSpace(tmdbId)
                || !int.TryParse(tmdbId, System.Globalization.NumberStyles.Integer,
                                 System.Globalization.CultureInfo.InvariantCulture, out var tmdbInt)
                || tmdbInt <= 0)
            {
                return BadRequest(new { success = false, message = "Invalid tmdbId." });
            }
            var canonicalTmdb = tmdbInt.ToString(System.Globalization.CultureInfo.InvariantCulture);

            // Library lookup: if the TMDB id already resolves to a Series /
            // Movie the user can access, promote straight into the real
            // Series / Movies dict and skip pending. This handles the
            // "already in library" case (Seerr returns "already available"
            // or the user opens the modal for an existing title) cleanly.
            var jUser = _userManager.GetUserById(userId.Value);
            if (jUser == null) return Forbid();

            try
            {
                var summary = AddSpoilerBlurPendingInternal(userId.Value, jUser, normalizedType, canonicalTmdb, displayName);
                if (summary.Promoted == "cap-exceeded")
                {
                    return StatusCode(429, new
                    {
                        success = false,
                        code = "pending_cap_exceeded",
                        message = $"You already have the maximum of {MaxPendingTmdbPerUser} pending spoiler-blur entries. Remove some via the management UI before adding more."
                    });
                }
                return Ok(new { success = true, promoted = summary.Promoted, jellyfinId = summary.JellyfinId, name = summary.Name });
            }
            catch (InvalidDataException strictEx)
            {
                var ukey = userId.Value.ToString("N");
                _logger.Warning($"spoilerblur.json corrupt for {ResolveUserDisplay(ukey)} (backed up): {strictEx.Message}");
                Services.SpoilerUserResolver.RecordCorruption(ukey, ResolveUserDisplay(ukey), strictEx.Message);
                return StatusCode(503, new { success = false, message = "Spoiler Guard data was corrupt and has been backed up. Your stored values have been reset to defaults — please reconfigure." });
            }
            catch (Newtonsoft.Json.JsonException strictEx)
            {
                var ukey = userId.Value.ToString("N");
                _logger.Warning($"spoilerblur.json corrupt for {ResolveUserDisplay(ukey)} (backed up): {strictEx.Message}");
                Services.SpoilerUserResolver.RecordCorruption(ukey, ResolveUserDisplay(ukey), strictEx.Message);
                return StatusCode(503, new { success = false, message = "Spoiler Guard data was corrupt and has been backed up. Your stored values have been reset to defaults — please reconfigure." });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to record spoiler-blur pending {normalizedType}:{canonicalTmdb}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to save spoiler-blur pending state." });
            }
        }

        // Shared core for the manual modal-button POST and the auto-on-Seerr-request
        // hook: library lookup + RMW, returning a structured result both the HTTP
        // layer and the fire-and-forget log layer can reason about.
        private SpoilerBlurPendingResult AddSpoilerBlurPendingInternal(
            Guid userId,
            Jellyfin.Database.Implementations.Entities.User jUser,
            string mediaType,
            string canonicalTmdb,
            string? displayName)
        {
            var pendingKey = $"{mediaType}:{canonicalTmdb}";
            var userKey = userId.ToString("N");
            // Log attribution from the user this was handed, so the auto-on-request
            // task (which runs after the request) names the user it just read.
            var userDisplay = FormatUserDisplay(jUser, userKey);
            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;
            var existingItem = FindLibraryItemByTmdb(jUser, mediaType, canonicalTmdb);

            if (existingItem is MediaBrowser.Controller.Entities.TV.Series existingSeries)
            {
                var seriesKey = existingSeries.Id.ToString("N");
                var changed = _userConfigurationManager.RmwUserConfiguration<UserSpoilerBlur>(
                    userKey, fileName, state =>
                    {
                        var pendingRemoved = state.PendingTmdb.Remove(pendingKey);
                        if (state.Series.ContainsKey(seriesKey)) return pendingRemoved ? 1 : 0;
                        state.Series[seriesKey] = new SpoilerBlurSeriesEntry
                        {
                            SeriesId = seriesKey,
                            SeriesName = existingSeries.Name ?? string.Empty,
                            EnabledAt = DateTime.UtcNow.ToString("o", System.Globalization.CultureInfo.InvariantCulture),
                        };
                        return 1;
                    });
                // The pending row (if any) was just consumed — keep the
                // promoter's gate consistent so it stops sweeping this user.
                Services.SpoilerSeerrPendingPromoter.UnregisterPending(pendingKey, userId);
                _logger.Info($"Spoiler Guard pending resolved to existing series '{existingSeries.Name}' ({seriesKey}) for {userDisplay}");
                return new SpoilerBlurPendingResult("series", seriesKey, existingSeries.Name, changed > 0);
            }
            if (existingItem is MediaBrowser.Controller.Entities.Movies.Movie existingMovie)
            {
                var movieKey = existingMovie.Id.ToString("N");
                var changed = _userConfigurationManager.RmwUserConfiguration<UserSpoilerBlur>(
                    userKey, fileName, state =>
                    {
                        var pendingRemoved = state.PendingTmdb.Remove(pendingKey);
                        if (state.Movies.ContainsKey(movieKey)) return pendingRemoved ? 1 : 0;
                        state.Movies[movieKey] = new SpoilerBlurMovieEntry
                        {
                            MovieId = movieKey,
                            MovieName = existingMovie.Name ?? string.Empty,
                            EnabledAt = DateTime.UtcNow.ToString("o", System.Globalization.CultureInfo.InvariantCulture),
                        };
                        return 1;
                    });
                Services.SpoilerSeerrPendingPromoter.UnregisterPending(pendingKey, userId);
                _logger.Info($"Spoiler Guard pending resolved to existing movie '{existingMovie.Name}' ({movieKey}) for {userDisplay}");
                return new SpoilerBlurPendingResult("movie", movieKey, existingMovie.Name, changed > 0);
            }

            var sanitized = SanitizePendingDisplayName(displayName);
            var capExceeded = new[] { false };
            var pendingChanged = _userConfigurationManager.RmwUserConfiguration<UserSpoilerBlur>(
                userKey, fileName, state =>
                {
                    if (state.PendingTmdb.TryGetValue(pendingKey, out var existing))
                    {
                        if (string.Equals(existing.DisplayName, sanitized, StringComparison.Ordinal))
                        {
                            return 0;
                        }
                        existing.DisplayName = sanitized;
                        return 1;
                    }
                    if (state.PendingTmdb.Count >= MaxPendingTmdbPerUser)
                    {
                        capExceeded[0] = true;
                        return 0;
                    }
                    state.PendingTmdb[pendingKey] = new SpoilerBlurPendingEntry
                    {
                        MediaType = mediaType,
                        TmdbId = canonicalTmdb,
                        DisplayName = sanitized,
                        RequestedAt = DateTime.UtcNow.ToString("o", System.Globalization.CultureInfo.InvariantCulture),
                    };
                    return 1;
                });
            if (capExceeded[0])
            {
                _logger.Warning($"Spoiler Guard pending: cap of {MaxPendingTmdbPerUser} reached for {userDisplay} — rejecting new {pendingKey}");
                return new SpoilerBlurPendingResult("cap-exceeded", null, null, false);
            }
            // Prime the promoter's fast-path gate so the next ItemAdded
            // matching this TMDB id sweeps THIS user instead of bailing.
            Services.SpoilerSeerrPendingPromoter.RegisterPending(pendingKey, userId);
            _logger.Info($"Spoiler Guard pending recorded {pendingKey} for {userDisplay} (not yet in library)");

            // TOCTOU recovery: the scanner may have added the item between the
            // top-of-method lookup and this write — ItemAdded fired before our
            // pending row existed, so the promoter skipped this user. Re-check
            // once and promote inline if so.
            try
            {
                var raceItem = FindLibraryItemByTmdb(jUser, mediaType, canonicalTmdb);
                if (raceItem is MediaBrowser.Controller.Entities.TV.Series rs)
                {
                    return PromotePendingToSeries(userKey, userDisplay, fileName, rs, pendingKey);
                }
                if (raceItem is MediaBrowser.Controller.Entities.Movies.Movie rm)
                {
                    return PromotePendingToMovie(userKey, userDisplay, fileName, rm, pendingKey);
                }
            }
            catch (Exception ex)
            {
                _logger.Warning($"Spoiler Guard pending TOCTOU recheck threw {ex.GetType().Name}: {ex.Message}");
            }
            return new SpoilerBlurPendingResult("pending", null, null, pendingChanged > 0);
        }

        // TOCTOU recovery helper: a pending row was just written but a
        // matching library item is already present. Promote into Series.
        private SpoilerBlurPendingResult PromotePendingToSeries(
            string userKey, string userDisplay, string fileName,
            MediaBrowser.Controller.Entities.TV.Series series, string pendingKey)
        {
            var seriesKey = series.Id.ToString("N");
            _userConfigurationManager.RmwUserConfiguration<UserSpoilerBlur>(
                userKey, fileName, state =>
                {
                    var pendingRemoved = state.PendingTmdb.Remove(pendingKey);
                    if (state.Series.ContainsKey(seriesKey)) return pendingRemoved ? 1 : 0;
                    state.Series[seriesKey] = new SpoilerBlurSeriesEntry
                    {
                        SeriesId = seriesKey,
                        SeriesName = series.Name ?? string.Empty,
                        EnabledAt = DateTime.UtcNow.ToString("o", System.Globalization.CultureInfo.InvariantCulture),
                    };
                    return 1;
                });
            // Pending row consumed inline — release the promoter's gate for
            // this user (harmless no-op if it was never registered).
            if (Guid.TryParseExact(userKey, "N", out var promotedSeriesUserId))
            {
                Services.SpoilerSeerrPendingPromoter.UnregisterPending(pendingKey, promotedSeriesUserId);
            }
            _logger.Info($"Spoiler Guard pending TOCTOU-promoted to series '{series.Name}' ({seriesKey}) for {userDisplay}");
            return new SpoilerBlurPendingResult("series", seriesKey, series.Name, true);
        }

        private SpoilerBlurPendingResult PromotePendingToMovie(
            string userKey, string userDisplay, string fileName,
            MediaBrowser.Controller.Entities.Movies.Movie movie, string pendingKey)
        {
            var movieKey = movie.Id.ToString("N");
            _userConfigurationManager.RmwUserConfiguration<UserSpoilerBlur>(
                userKey, fileName, state =>
                {
                    var pendingRemoved = state.PendingTmdb.Remove(pendingKey);
                    if (state.Movies.ContainsKey(movieKey)) return pendingRemoved ? 1 : 0;
                    state.Movies[movieKey] = new SpoilerBlurMovieEntry
                    {
                        MovieId = movieKey,
                        MovieName = movie.Name ?? string.Empty,
                        EnabledAt = DateTime.UtcNow.ToString("o", System.Globalization.CultureInfo.InvariantCulture),
                    };
                    return 1;
                });
            if (Guid.TryParseExact(userKey, "N", out var promotedMovieUserId))
            {
                Services.SpoilerSeerrPendingPromoter.UnregisterPending(pendingKey, promotedMovieUserId);
            }
            _logger.Info($"Spoiler Guard pending TOCTOU-promoted to movie '{movie.Name}' ({movieKey}) for {userDisplay}");
            return new SpoilerBlurPendingResult("movie", movieKey, movie.Name, true);
        }

        private sealed record SpoilerBlurPendingResult(string Promoted, string? JellyfinId, string? Name, bool WroteSomething);

        [HttpDelete("spoiler-blur/pending/{mediaType}/{tmdbId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult DisableSpoilerBlurPending(string mediaType, string tmdbId)
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null || userId == Guid.Empty) return Forbid();

            var normalizedType = (mediaType ?? string.Empty).ToLowerInvariant();
            if (normalizedType != "tv" && normalizedType != "movie")
            {
                return BadRequest(new { success = false, message = "mediaType must be 'tv' or 'movie'." });
            }
            if (string.IsNullOrWhiteSpace(tmdbId)
                || !int.TryParse(tmdbId, System.Globalization.NumberStyles.Integer,
                                 System.Globalization.CultureInfo.InvariantCulture, out var tmdbInt)
                || tmdbInt <= 0)
            {
                return BadRequest(new { success = false, message = "Invalid tmdbId." });
            }
            var canonicalTmdb = tmdbInt.ToString(System.Globalization.CultureInfo.InvariantCulture);
            var pendingKey = $"{normalizedType}:{canonicalTmdb}";
            var userKey = userId.Value.ToString("N");
            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;

            // Mirror the POST abstraction: the modal's "Disable spoiler" click needn't
            // know whether the entry is pending or in Series/Movies. Resolve TMDB ->
            // Jellyfin id and remove from whichever side holds it. Pre-compute the id
            // outside the RMW so we don't capture mutated locals into the lambda.
            var jUser = _userManager.GetUserById(userId.Value);
            try
            {
                var existingItem = jUser != null
                    ? FindLibraryItemByTmdb(jUser, normalizedType, canonicalTmdb)
                    : null;
                var seriesKeyToRemove = (existingItem as MediaBrowser.Controller.Entities.TV.Series)?.Id.ToString("N");
                var movieKeyToRemove = (existingItem as MediaBrowser.Controller.Entities.Movies.Movie)?.Id.ToString("N");
                var resultBox = new[] { (Removed: false, From: "none", JellyfinId: (string?)null) };
                _userConfigurationManager.RmwUserConfiguration<UserSpoilerBlur>(
                    userKey, fileName, state =>
                    {
                        bool pendingRemoved = state.PendingTmdb.Remove(pendingKey);
                        bool seriesRemoved = seriesKeyToRemove != null && state.Series.Remove(seriesKeyToRemove);
                        bool movieRemoved = movieKeyToRemove != null && state.Movies.Remove(movieKeyToRemove);
                        if (seriesRemoved) resultBox[0] = (true, "series", seriesKeyToRemove);
                        else if (movieRemoved) resultBox[0] = (true, "movie", movieKeyToRemove);
                        else if (pendingRemoved) resultBox[0] = (true, "pending", null);
                        return resultBox[0].Removed ? 1 : 0;
                    });
                // Either way the key is no longer pending for this user — keep the
                // promoter's gate consistent so it stops sweeping this user.
                Services.SpoilerSeerrPendingPromoter.UnregisterPending(pendingKey, userId.Value);
                var (removedAnything, removedFrom, removedJellyfinId) = resultBox[0];
                if (!removedAnything)
                {
                    return Ok(new { success = true, removed = false, removedFrom = "none" });
                }
                _logger.Info($"Spoiler Guard pending DELETE removed {pendingKey} ({removedFrom}) for {ResolveUserDisplay(userKey)}");
                return Ok(new { success = true, removed = true, removedFrom, jellyfinId = removedJellyfinId });
            }
            catch (InvalidDataException strictEx)
            {
                _logger.Warning($"spoilerblur.json corrupt for {ResolveUserDisplay(userKey)} (backed up): {strictEx.Message}");
                Services.SpoilerUserResolver.RecordCorruption(userKey, ResolveUserDisplay(userKey), strictEx.Message);
                return StatusCode(503, new { success = false, message = "Spoiler Guard data was corrupt and has been backed up. Your stored values have been reset to defaults — please reconfigure." });
            }
            catch (Newtonsoft.Json.JsonException strictEx)
            {
                _logger.Warning($"spoilerblur.json corrupt for {ResolveUserDisplay(userKey)} (backed up): {strictEx.Message}");
                Services.SpoilerUserResolver.RecordCorruption(userKey, ResolveUserDisplay(userKey), strictEx.Message);
                return StatusCode(503, new { success = false, message = "Spoiler Guard data was corrupt and has been backed up. Your stored values have been reset to defaults — please reconfigure." });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to remove spoiler-blur pending {pendingKey}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to save spoiler-blur pending state." });
            }
        }

        // Returns the library item matching the TMDB id + media type, filtered by
        // the user's access (null when not found/accessible). Uses HasAnyProviderId
        // so the DB does the matching (indexed) rather than scanning client-side.
        private MediaBrowser.Controller.Entities.BaseItem? FindLibraryItemByTmdb(
            Jellyfin.Database.Implementations.Entities.User user,
            string mediaType,
            string tmdbId)
        {
            var kind = mediaType == "movie"
                ? Jellyfin.Data.Enums.BaseItemKind.Movie
                : Jellyfin.Data.Enums.BaseItemKind.Series;
            try
            {
                var query = new MediaBrowser.Controller.Entities.InternalItemsQuery(user)
                {
                    IncludeItemTypes = new[] { kind },
                    HasAnyProviderId = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
                    {
                        { "Tmdb", tmdbId },
                    },
                    Recursive = true,
                    Limit = 1,
                };
                var items = _libraryManager.GetItemList(query);
                if (items != null && items.Count > 0)
                {
                    return items[0];
                }
            }
            catch (Exception ex)
            {
                _logger.Warning($"FindLibraryItemByTmdb({mediaType}, {tmdbId}) threw {ex.GetType().Name}: {ex.Message}");
            }
            return null;
        }

        // Clamp + strip control / format chars so a poisoned modal
        // payload can't grow spoilerblur.json without bound or sneak null
        // bytes / bidi-override (U+202E) tricks through the JSON
        // serializer + management UI. Strips Unicode Cf (Format) and Cc
        // (Control) categories explicitly so RTL spoofing
        // (e.g. `‮gnP.exe`) is neutralized. Truncates surrogate-pair-
        // safe so we don't emit lone surrogates that round-trip as U+FFFD
        // through Newtonsoft.
        private static string SanitizePendingDisplayName(string? raw)
        {
            if (string.IsNullOrEmpty(raw)) return string.Empty;
            const int max = 200;
            int end = raw.Length > max ? max : raw.Length;
            if (end > 0 && end < raw.Length && char.IsHighSurrogate(raw[end - 1]))
            {
                end -= 1;
            }
            var s = raw.Substring(0, end);
            var buf = new System.Text.StringBuilder(s.Length);
            foreach (var c in s)
            {
                if (c == '\r' || c == '\n' || c == '\t') { buf.Append(' '); continue; }
                var cat = System.Globalization.CharUnicodeInfo.GetUnicodeCategory(c);
                if (cat == System.Globalization.UnicodeCategory.Control
                    || cat == System.Globalization.UnicodeCategory.Format)
                {
                    continue;
                }
                buf.Append(c);
            }
            return buf.ToString().Normalize(System.Text.NormalizationForm.FormC);
        }

        // Hard cap on PendingTmdb — defensive against an auth'd user spamming the
        // modal/Seerr hook to grow spoilerblur.json without bound. 500 is well above
        // any real watchlist. Reaching it rejects NEW inserts only; existing entries
        // still promote and DELETE still works, so users can prune to recover.
        private const int MaxPendingTmdbPerUser = 500;

        // ─── Remove from Continue Watching ─── HideScope=continuewatching in hidden-content.json; surfaced via HC's management page.

        // Picks the WIDER of two HC scopes; disjoint rank-2 scopes (continuewatching ⊕ nextup) compose to homesections.
        private static string? WiderScope(string? a, string? b)
        {
            if (string.IsNullOrEmpty(a)) return b;
            if (string.IsNullOrEmpty(b)) return a;
            var ra = ScopeRank(a);
            var rb = ScopeRank(b);
            if (ra == 2 && rb == 2 && !string.Equals(a, b, StringComparison.OrdinalIgnoreCase)) return "homesections";
            return ra >= rb ? a : b;
        }

        private static int ScopeRank(string scope)
        {
            if (string.Equals(scope, "global", StringComparison.OrdinalIgnoreCase)) return 4;
            if (string.Equals(scope, "homesections", StringComparison.OrdinalIgnoreCase)) return 3;
            if (string.Equals(scope, "nextup", StringComparison.OrdinalIgnoreCase)
                || string.Equals(scope, "continuewatching", StringComparison.OrdinalIgnoreCase)) return 2;
            return 1; // unknown / future
        }

        private static string? EarliestHiddenAt(string? a, string? b)
        {
            DateTime? da = TryParseIso(a);
            DateTime? db = TryParseIso(b);
            if (da == null) return b ?? a;
            if (db == null) return a;
            return da <= db ? a : b;
        }

        private static DateTime? TryParseIso(string? s)
        {
            if (string.IsNullOrWhiteSpace(s)) return null;
            return DateTime.TryParse(s, System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.RoundtripKind, out var dt) ? (DateTime?)dt : null;
        }

        // Widens an existing HC scope to also cover a new targetScope (continuewatching|nextup)
        // hide without ever narrowing the user's earlier intent. Mirrors the client-side
        // mergeCwScope in js/enhanced/hiddencontent/hidden-content-data.js: global/homesections stay; same scope stays; the
        // other home surface (or any unknown value) composes up to homesections.
        private static string MergeHomeScope(string existing, string targetScope)
        {
            if (string.IsNullOrEmpty(existing)) return targetScope;
            if (string.Equals(existing, "global", StringComparison.OrdinalIgnoreCase)) return "global";
            if (string.Equals(existing, "homesections", StringComparison.OrdinalIgnoreCase)) return "homesections";
            if (string.Equals(existing, targetScope, StringComparison.OrdinalIgnoreCase)) return targetScope;
            return "homesections";
        }

        [HttpPost("continue-watching/hide/{itemId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult HideFromContinueWatching(string itemId) => HideFromHomeSurface(itemId, "continuewatching");

        [HttpPost("next-up/hide/{itemId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult HideFromNextUp(string itemId) => HideFromHomeSurface(itemId, "nextup");

        // Shared implementation for "Remove from Continue Watching" / "Remove from Next Up".
        // Records a scoped HC entry (HideScope=continuewatching|nextup) under a server-side
        // read-modify-write so a concurrent hide can't clobber it. An existing entry's scope
        // is widened — never narrowed — via MergeHomeScope (e.g. continuewatching ⊕ nextup → homesections).
        private IActionResult HideFromHomeSurface(string itemId, string targetScope)
        {
            var userId = UserHelper.GetCurrentUserId(User) ?? Guid.Empty;
            if (userId == Guid.Empty) return Forbid();

            if (!Guid.TryParse(itemId, out var itemGuid) && !Guid.TryParseExact(itemId, "N", out itemGuid))
            {
                return BadRequest(new { success = false, message = "Invalid itemId." });
            }

            var user = _userManager.GetUserById(userId);
            if (user == null) return Forbid();

            var jfItem = _libraryManager.GetItemById<MediaBrowser.Controller.Entities.BaseItem>(itemGuid, user);
            if (jfItem == null)
            {
                return NotFound(new { success = false, message = "Item not found or not accessible." });
            }

            string? seriesId = null;
            string? seriesName = null;
            int? seasonNumber = null;
            int? episodeNumber = null;
            string typeName = jfItem.GetType().Name;

            if (jfItem is MediaBrowser.Controller.Entities.TV.Episode ep)
            {
                seriesId = ep.SeriesId == Guid.Empty ? null : ep.SeriesId.ToString();
                seriesName = ep.SeriesName;
                seasonNumber = ep.ParentIndexNumber;
                episodeNumber = ep.IndexNumber;
            }

            var entry = new HiddenContentItem
            {
                ItemId = itemGuid.ToString(),
                Name = jfItem.Name ?? string.Empty,
                Type = typeName,
                TmdbId = string.Empty,
                HiddenAt = DateTime.UtcNow.ToString("o", System.Globalization.CultureInfo.InvariantCulture),
                PosterPath = string.Empty,
                SeriesId = seriesId ?? string.Empty,
                SeriesName = seriesName ?? string.Empty,
                SeasonNumber = seasonNumber,
                EpisodeNumber = episodeNumber,
                HideScope = targetScope
            };

            var key = entry.ItemId;
            var authorizedUserId = userId.ToString("N");

            try
            {
                var keyN = itemGuid.ToString("N");
                // Seed Settings from admin defaults if this RMW creates the file (Remove-from-CW before any HC UI was opened).
                var preExistedHc = _userConfigurationManager.UserConfigurationExists(authorizedUserId, "hidden-content.json");
                var hcDefaults = JellyfinEnhanced.Instance?.Configuration;

                _userConfigurationManager.RmwUserConfiguration<UserHiddenContent>(
                    authorizedUserId, "hidden-content.json", h =>
                    {
                        if (!preExistedHc && hcDefaults != null && h.Items.Count == 0)
                        {
                            h.Settings = BuildHcDefaultSettings(hcDefaults);
                            // The user just performed a hide via the Remove feature, so filtering
                            // must be active for it to take effect — even if the admin's HC default
                            // is disabled. (Existing files keep whatever the user chose.)
                            h.Settings.Enabled = true;
                        }

                        // Merge with existing entries (under either hyphenated or N-format key) — pick the wider scope.
                        h.Items.TryGetValue(key, out var hyphenEntry);
                        h.Items.TryGetValue(keyN, out var nEntry);

                        var existingScope = WiderScope(
                            hyphenEntry?.HideScope,
                            nEntry?.HideScope);

                        if (!string.IsNullOrEmpty(existingScope))
                        {
                            entry.HideScope = MergeHomeScope(existingScope, targetScope);
                        }

                        // Preserve the earliest HiddenAt across both entries so re-affirming doesn't reset history.
                        var existingHiddenAt = EarliestHiddenAt(
                            hyphenEntry?.HiddenAt,
                            nEntry?.HiddenAt);
                        if (!string.IsNullOrEmpty(existingHiddenAt))
                        {
                            entry.HiddenAt = existingHiddenAt;
                        }

                        h.Items.Remove(keyN);
                        h.Items[key] = entry;
                        return 1;
                    });
                Services.HiddenContentResponseFilter.InvalidateUser(authorizedUserId);
                return Ok(new { success = true, key, entry });
            }
            catch (Exception ex) when (ex is InvalidDataException || ex is Newtonsoft.Json.JsonException)
            {
                return StatusCode(503, new { success = false, message = "Hidden-content store is corrupt; backed up. Please retry." });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to add {targetScope} hide for user {userId}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to hide item." });
            }
        }

        [HttpDelete("continue-watching/hide/{itemId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult UnhideFromContinueWatching(string itemId) => UnhideFromHomeSurface(itemId, "continuewatching");

        [HttpDelete("next-up/hide/{itemId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult UnhideFromNextUp(string itemId) => UnhideFromHomeSurface(itemId, "nextup");

        // Drops the scoped HC entry for {itemId} whose HideScope exactly matches targetScope
        // (mirror of the scoped POST). Wider composite scopes (e.g. homesections) are left
        // intact — narrowing them is handled by the Hidden Content management page.
        private IActionResult UnhideFromHomeSurface(string itemId, string targetScope)
        {
            var userId = UserHelper.GetCurrentUserId(User) ?? Guid.Empty;
            if (userId == Guid.Empty) return Forbid();

            if (!Guid.TryParse(itemId, out var itemGuid) && !Guid.TryParseExact(itemId, "N", out itemGuid))
            {
                return BadRequest(new { success = false, message = "Invalid itemId." });
            }

            var authorizedUserId = userId.ToString("N");
            var canonical = itemGuid.ToString();
            var canonicalN = itemGuid.ToString("N");

            try
            {
                var dropped = _userConfigurationManager.RmwUserConfiguration<UserHiddenContent>(
                    authorizedUserId, "hidden-content.json", h =>
                {
                    if (h?.Items == null || h.Items.Count == 0) return 0;
                    var dropKeys = new List<string>();
                    foreach (var kvp in h.Items)
                    {
                        var entry = kvp.Value;
                        if (entry == null) continue;
                        if (!string.Equals(entry.HideScope, targetScope, StringComparison.OrdinalIgnoreCase))
                            continue;
                        var entryId = entry.ItemId ?? string.Empty;
                        if (string.Equals(entryId, canonical, StringComparison.OrdinalIgnoreCase)
                            || string.Equals(entryId, canonicalN, StringComparison.OrdinalIgnoreCase))
                        {
                            dropKeys.Add(kvp.Key);
                        }
                    }
                    foreach (var k in dropKeys) h.Items.Remove(k);
                    return dropKeys.Count;
                });

                if (dropped == 0) return NotFound(new { success = false, message = "No matching hidden-content entry." });
                Services.HiddenContentResponseFilter.InvalidateUser(authorizedUserId);
                return Ok(new { success = true });
            }
            catch (Exception ex) when (ex is InvalidDataException || ex is Newtonsoft.Json.JsonException)
            {
                return StatusCode(503, new { success = false, message = "Hidden-content store is corrupt; backed up. Please retry." });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to remove {targetScope} hide for user {userId}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to unhide." });
            }
        }

        // ─── User Reviews (shared reviews.json at plugin config root) ────────────

        public sealed class ReviewPayload
        {
            public string Content { get; set; } = string.Empty;
            public double? Rating { get; set; }
        }

        /// <summary>Rating must be 0.5–5 in 0.5 increments (0.5, 3.5, 5, etc.).</summary>
        private static bool IsValidRating(double? rating) =>
            !rating.HasValue || (rating.Value >= 0.5 && rating.Value <= 5 && Math.Abs(rating.Value * 2 - Math.Round(rating.Value * 2)) < 0.0001);

        private static readonly System.Text.RegularExpressions.Regex _tmdbIdRegex =
            new System.Text.RegularExpressions.Regex(@"^\d+$", System.Text.RegularExpressions.RegexOptions.Compiled);

        // Extended key for season/episode reviews: {tmdbId}:s{n} or {tmdbId}:s{n}e{n}
        private static readonly System.Text.RegularExpressions.Regex _tmdbIdExtendedRegex =
            new System.Text.RegularExpressions.Regex(@"^\d+(:s\d+(:e\d+)?)?$", System.Text.RegularExpressions.RegexOptions.Compiled);

        private static bool IsValidTmdbKey(string tmdbId) =>
            !string.IsNullOrWhiteSpace(tmdbId) && _tmdbIdExtendedRegex.IsMatch(tmdbId);

        /// <summary>
        /// Per-request state for deciding which reviews a viewer may see.
        /// Shared by <see cref="GetItemReviews"/> and <see cref="GetReviewRatings"/>
        /// so the list and the poster rating chips can never disagree. Authors
        /// are resolved at most once per request.
        /// </summary>
        private sealed class ReviewVisibilityContext
        {
            public bool ViewerIsAdmin { get; init; }
            public string? ViewerUserIdN { get; init; }
            public bool HideHiddenAuthors { get; init; }
            public bool HideDisabledAuthors { get; init; }
            public Dictionary<Guid, Jellyfin.Database.Implementations.Entities.User?> Authors { get; } = new();
        }

        private ReviewVisibilityContext CreateReviewVisibilityContext(string endpoint, string target)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;

            // Resolve the current viewer's "N"-format user id so we can
            // always show their OWN review back to them, even when the
            // viewer themselves is hidden/disabled in Jellyfin and the
            // hide filters would otherwise drop their author record.
            // Without this, a hidden non-admin user posting a review would
            // immediately lose visibility of their own content (issue 546).
            var viewerUserIdN = UserHelper.GetCurrentUserId(User)?.ToString("N");
            if (string.IsNullOrEmpty(viewerUserIdN))
            {
                // Anomalous: [Authorize] passed but the Jellyfin-UserId
                // claim is missing or unparseable. The self-review bypass
                // below will silently no-op, so warn here to give a
                // diagnostic trail if a hidden user reports the symptom
                // again with no obvious cause.
                _logger.Warning($"{endpoint}: could not resolve viewer user id from claims on {target}; self-review bypass disabled.");
            }

            return new ReviewVisibilityContext
            {
                ViewerIsAdmin = IsAdminUser(),
                ViewerUserIdN = viewerUserIdN,
                HideHiddenAuthors = config?.HideReviewsFromHiddenUsers ?? true,
                HideDisabledAuthors = config?.HideReviewsFromDisabledUsers ?? true,
            };
        }

        /// <summary>
        /// Decides whether <paramref name="review"/> is visible to the viewer
        /// described by <paramref name="ctx"/> and resolves its author
        /// (null when the id is unparseable or the user no longer exists).
        /// May throw on a corrupt record or a failing user lookup — callers
        /// isolate each review so one bad record cannot fail the request.
        /// </summary>
        /// <summary>
        /// The Jellyfin user behind a review author id (null when the user no
        /// longer exists), through <see cref="Services.ReviewAuthorCache"/>, which the
        /// user update/delete events invalidate.
        /// </summary>
        private Jellyfin.Database.Implementations.Entities.User? ResolveReviewAuthor(Guid userGuid)
            => Services.ReviewAuthorCache.Resolve(userGuid, _userManager.GetUserById);

        private bool IsReviewVisibleToViewer(
            UserReview review,
            ReviewVisibilityContext ctx,
            string itemLabel,
            out Jellyfin.Database.Implementations.Entities.User? jellyfinUser)
        {
            // Rules live in ReviewVisibility (shared with native poster tags'
            // review chip); authors are resolved at most once per request.
            var visible = ReviewVisibility.IsVisible(
                review,
                ctx.ViewerIsAdmin,
                ctx.ViewerUserIdN,
                ctx.HideHiddenAuthors,
                ctx.HideDisabledAuthors,
                userGuid =>
                {
                    if (!ctx.Authors.TryGetValue(userGuid, out var author))
                    {
                        author = ResolveReviewAuthor(userGuid);
                        ctx.Authors[userGuid] = author;
                    }
                    return author;
                },
                out jellyfinUser,
                out var hiddenAsOrphan);
            if (hiddenAsOrphan)
            {
                _logger.Warning($"Hiding orphaned review for unknown userId={review.UserId} on {itemLabel} from non-admin viewer.");
            }
            return visible;
        }

        [HttpGet("reviews/{mediaType}/{tmdbId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult GetItemReviews(string mediaType, string tmdbId)
        {
            if (mediaType != "movie" && mediaType != "tv")
                return BadRequest(new { message = "MediaType must be 'movie' or 'tv'." });

            if (!IsValidTmdbKey(tmdbId))
                return BadRequest(new { message = "Invalid TmdbId." });

            var itemLabel = $"{mediaType}:{tmdbId}";
            var ctx = CreateReviewVisibilityContext(nameof(GetItemReviews), itemLabel);

            var suffix = $":{mediaType}:{tmdbId}";
            var store = _userConfigurationManager.GetAllReviews();
            var results = new List<object>();

            foreach (var kvp in store.Reviews)
            {
                if (!kvp.Key.EndsWith(suffix, StringComparison.Ordinal)) continue;

                // Per-review try/catch: if anything blows up while looking up
                // the author or evaluating their permissions, we skip just
                // this review with a warning. Without this, a single corrupt
                // or orphaned record would 500 the entire GetItemReviews call
                // and hide every other review on the item.
                try
                {
                    var review = kvp.Value;
                    if (!IsReviewVisibleToViewer(review, ctx, itemLabel, out var jellyfinUser)) continue;

                    results.Add(new
                    {
                        userId = review.UserId,
                        userName = jellyfinUser != null ? jellyfinUser.Username : review.UserId,
                        tmdbId = review.TmdbId,
                        mediaType = review.MediaType,
                        content = review.Content,
                        rating = review.Rating,
                        createdAt = review.CreatedAt,
                        updatedAt = review.UpdatedAt
                    });
                }
                catch (Exception ex)
                {
                    _logger.Warning($"Skipping review key={kvp.Key} due to filter error: {ex.Message}");
                }
            }

            return Ok(new { reviews = results });
        }

        /// <summary>Most distinct keys one <see cref="GetReviewRatings"/> call may ask for.</summary>
        private const int MaxReviewRatingKeys = 200;

        /// <summary>
        /// Average user rating for many items in one pass over the review
        /// store (the poster rating chips ask for a whole page at once instead
        /// of one <see cref="GetItemReviews"/> call per card).
        /// </summary>
        /// <param name="keys">Comma-separated "mediaType:tmdbKey" entries, e.g.
        /// "movie:603,tv:1399:s1". Malformed entries are ignored; at most
        /// <see cref="MaxReviewRatingKeys"/> distinct valid keys.</param>
        /// <returns>
        /// <c>{ "ratings": { "movie:603": { "average": 4.5, "count": 2 }, "tv:1399:s1": null } }</c>
        /// — one entry per valid requested key; null when no review visible to
        /// this viewer carries a rating. Computed from exactly the reviews
        /// <see cref="GetItemReviews"/> would return to the same viewer.
        /// </returns>
        [HttpGet("reviews/ratings")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult GetReviewRatings([FromQuery] string? keys)
        {
            // Insertion-ordered so the response lists keys in request order.
            var requested = new Dictionary<string, (double Sum, int Count)>(StringComparer.Ordinal);
            var order = new List<string>();
            foreach (var raw in (keys ?? string.Empty).Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                var sep = raw.IndexOf(':');
                if (sep <= 0) continue;
                var mediaType = raw.Substring(0, sep);
                if (mediaType != "movie" && mediaType != "tv") continue;
                if (!IsValidTmdbKey(raw.Substring(sep + 1))) continue;
                if (requested.ContainsKey(raw)) continue;
                if (requested.Count >= MaxReviewRatingKeys)
                    return BadRequest(new { message = $"At most {MaxReviewRatingKeys} keys per request." });
                requested[raw] = (0, 0);
                order.Add(raw);
            }

            if (requested.Count == 0)
                return BadRequest(new { message = "No valid keys. Expected comma-separated 'movie:<tmdbId>' or 'tv:<tmdbId>[:s<n>[:e<n>]]' entries." });

            var ctx = CreateReviewVisibilityContext(nameof(GetReviewRatings), $"{requested.Count} keys");
            foreach (var (key, sum, count) in AggregateVisibleReviewRatings(ctx, requested.ContainsKey))
            {
                requested[key] = (sum, count);
            }

            var ratings = new Dictionary<string, object?>(StringComparer.Ordinal);
            foreach (var key in order)
            {
                var (sum, count) = requested[key];
                ratings[key] = count == 0 ? null : new { average = sum / count, count };
            }

            return Ok(new { ratings });
        }

        /// <summary>
        /// One pass over the review store: the rating sum and count per
        /// "mediaType:tmdbKey" over the reviews visible to the viewer described
        /// by <paramref name="ctx"/>, for the keys <paramref name="wanted"/>
        /// accepts. Only keys with at least one counted rating are yielded.
        /// Shared by <see cref="GetReviewRatings"/> and the tag-cache payload so
        /// a poster chip shows the same average whichever way it was resolved.
        /// </summary>
        private IEnumerable<(string Key, double Sum, int Count)> AggregateVisibleReviewRatings(ReviewVisibilityContext ctx, Func<string, bool> wanted)
        {
            var store = _userConfigurationManager.GetAllReviews();
            var totals = new Dictionary<string, (double Sum, int Count)>(StringComparer.Ordinal);

            foreach (var kvp in store.Reviews)
            {
                // Store keys are "{userIdN}:{mediaType}:{tmdbKey}". A requested
                // key K matches exactly when the store key ends with ":" + K —
                // the same suffix test GetItemReviews applies — so probe the
                // tail after every ':' (a key holds at most a handful).
                var storeKey = kvp.Key;
                for (var i = storeKey.IndexOf(':'); i >= 0; i = storeKey.IndexOf(':', i + 1))
                {
                    var itemKey = storeKey.Substring(i + 1);
                    // A store key's item part always starts with its media type, so
                    // only a "movie:"/"tv:" tail can be an item key; the shorter tails
                    // ("1399:s1", "s1") are never one.
                    if (!itemKey.StartsWith("movie:", StringComparison.Ordinal) && !itemKey.StartsWith("tv:", StringComparison.Ordinal)) continue;
                    if (!wanted(itemKey)) continue;

                    // Same per-review isolation as GetItemReviews: a corrupt
                    // record or failing author lookup skips only this review.
                    var review = kvp.Value;
                    if (review == null)
                    {
                        _logger.Warning($"Skipping review key={storeKey}: empty record.");
                        continue;
                    }

                    try
                    {
                        if (!IsReviewVisibleToViewer(review, ctx, itemKey, out _)) continue;

                        // Mirror the client's historical `filter(r => r.rating)`: only
                        // a non-zero rating counts (NaN is excluded too).
                        var rating = review.Rating ?? 0;
                        if (double.IsNaN(rating) || Math.Abs(rating) <= 0) continue;

                        var acc = totals.TryGetValue(itemKey, out var existing) ? existing : (0d, 0);
                        totals[itemKey] = (acc.Item1 + rating, acc.Item2 + 1);
                    }
                    catch (Exception ex) when (ex is not OutOfMemoryException)
                    {
                        // Same per-review isolation as GetItemReviews: one unusable record
                        // (e.g. an author id the user manager rejects) skips only itself
                        // instead of failing every chip in the batch.
                        _logger.Warning($"Skipping review key={storeKey} due to filter error: {ex.Message}");
                    }
                }
            }

            foreach (var kvp in totals)
            {
                yield return (kvp.Key, kvp.Value.Sum, kvp.Value.Count);
            }
        }

        [HttpPost("reviews/{mediaType}/{tmdbId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult UpsertReview(string mediaType, string tmdbId, [FromBody] ReviewPayload payload)
        {
            if (mediaType != "movie" && mediaType != "tv")
                return BadRequest(new { success = false, message = "MediaType must be 'movie' or 'tv'." });

            if (!IsValidTmdbKey(tmdbId))
                return BadRequest(new { success = false, message = "Invalid TmdbId." });

            if (payload == null)
                return BadRequest(new { success = false, message = "Invalid review payload." });

            var normalizedContent = payload.Content?.Trim() ?? string.Empty;

            if (string.IsNullOrWhiteSpace(normalizedContent) && !payload.Rating.HasValue)
                return BadRequest(new { success = false, message = "A rating or review text is required." });

            if (normalizedContent.Length > 2000)
                return BadRequest(new { success = false, message = "Review content must not exceed 2000 characters." });

            if (!IsValidRating(payload.Rating))
                return BadRequest(new { success = false, message = "Rating must be between 0.5 and 5, in 0.5 increments." });

            var currentUserId = UserHelper.GetCurrentUserId(User);
            if (!currentUserId.HasValue || currentUserId.Value == Guid.Empty) return Forbid();
            var userIdN = currentUserId.Value.ToString("N");

            try
            {
                var now = DateTime.UtcNow.ToString("o");
                var previousRating = _userConfigurationManager.UpsertReview(
                    userIdN, mediaType, tmdbId, normalizedContent, payload.Rating, now);
                _logger.Info($"Saved review for {mediaType}:{tmdbId} by user {ResolveUserDisplay(userIdN)}.");
                MirrorReviewRatingToUserData(userIdN, mediaType, tmdbId, previousRating, payload.Rating);
                return Ok(new { success = true });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to save review for user {ResolveUserDisplay(userIdN)}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to save review." });
            }
        }

        [HttpPost("reviews/admin/{userIdN}/{mediaType}/{tmdbId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult AdminUpsertReview(string userIdN, string mediaType, string tmdbId, [FromBody] ReviewPayload payload)
        {
            if (!IsAdminUser())
                return Forbid();

            if (string.IsNullOrWhiteSpace(userIdN) || !Guid.TryParseExact(userIdN, "N", out _))
                return BadRequest(new { success = false, message = "Invalid userId (expected 32-char hex)." });

            if (mediaType != "movie" && mediaType != "tv")
                return BadRequest(new { success = false, message = "MediaType must be 'movie' or 'tv'." });

            if (!IsValidTmdbKey(tmdbId))
                return BadRequest(new { success = false, message = "Invalid TmdbId." });

            if (payload == null)
                return BadRequest(new { success = false, message = "Invalid review payload." });

            var normalizedContent = payload.Content?.Trim() ?? string.Empty;

            if (string.IsNullOrWhiteSpace(normalizedContent) && !payload.Rating.HasValue)
                return BadRequest(new { success = false, message = "A rating or review text is required." });

            if (normalizedContent.Length > 2000)
                return BadRequest(new { success = false, message = "Review content must not exceed 2000 characters." });

            if (!IsValidRating(payload.Rating))
                return BadRequest(new { success = false, message = "Rating must be between 0.5 and 5, in 0.5 increments." });

            try
            {
                var now = DateTime.UtcNow.ToString("o");
                var previousRating = _userConfigurationManager.UpsertReview(
                    userIdN, mediaType, tmdbId, normalizedContent, payload.Rating, now);
                _logger.Info($"Admin saved review for {mediaType}:{tmdbId} on behalf of {ResolveUserDisplay(userIdN)}.");
                MirrorReviewRatingToUserData(userIdN, mediaType, tmdbId, previousRating, payload.Rating);
                return Ok(new { success = true });
            }
            catch (Exception ex)
            {
                _logger.Error($"Admin failed to save review for user {ResolveUserDisplay(userIdN)}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to save review." });
            }
        }

        [HttpDelete("reviews/{mediaType}/{tmdbId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult DeleteReview(string mediaType, string tmdbId)
        {
            if (mediaType != "movie" && mediaType != "tv")
                return BadRequest(new { success = false, message = "MediaType must be 'movie' or 'tv'." });

            if (!IsValidTmdbKey(tmdbId))
                return BadRequest(new { success = false, message = "Invalid TmdbId." });

            var currentUserId = UserHelper.GetCurrentUserId(User);
            if (!currentUserId.HasValue || currentUserId.Value == Guid.Empty) return Forbid();
            var userIdN = currentUserId.Value.ToString("N");

            try
            {
                if (_userConfigurationManager.DeleteReview(userIdN, mediaType, tmdbId, out var removedRating))
                {
                    _logger.Info($"Deleted review for {mediaType}:{tmdbId} by user {ResolveUserDisplay(userIdN)}.");
                    MirrorReviewRatingToUserData(userIdN, mediaType, tmdbId, removedRating, null);
                }
                return Ok(new { success = true });
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to delete review for user {ResolveUserDisplay(userIdN)}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to delete review." });
            }
        }

        /// <summary>
        /// Optionally keeps Jellyfin's own per-user rating for the matching
        /// library item in step with a review's star rating, so tools that only
        /// read Jellyfin user data (scrobblers, Letterboxd/Trakt syncs, other
        /// clients) can see ratings given through the reviews UI. Gated by the
        /// MirrorReviewRatingsToJellyfin setting (off by default).
        ///
        /// previousRating is the review's rating before this change (null if it
        /// had none or is new) and newRating the rating after it (null when the
        /// review was deleted or saved without a rating).
        ///
        /// - newRating set: write it to Jellyfin (overwrites).
        /// - newRating null and previousRating set: clear the Jellyfin rating,
        ///   but only if it still equals what the review would have mirrored.
        ///   Jellyfin ratings carry no provenance, so a value that differs was
        ///   changed somewhere else (another client, a sync tool) and is left
        ///   alone.
        ///
        /// Only whole movies and series are touched (a season/episode key has
        /// no reliably TMDB-keyed library item). Scale: 1-5 stars in half steps
        /// become Jellyfin's 0-10 (x2), which is what Jellyfin's own clients
        /// and the ratings-based sync tools already expect.
        ///
        /// Never throws: the review change is already saved by the time this
        /// runs, and a mirror failure must not turn that into a 500.
        /// </summary>
        private void MirrorReviewRatingToUserData(string userIdN, string mediaType, string tmdbId, double? previousRating, double? newRating)
        {
            try
            {
                var config = JellyfinEnhanced.Instance?.Configuration;
                if (config == null || !config.MirrorReviewRatingsToJellyfin) return;
                if (!newRating.HasValue && !previousRating.HasValue) return;

                // Season/episode reviews carry a ":s{n}[:e{n}]" suffix; there is no
                // TMDB-keyed library item to attach those to, so leave them alone.
                if (tmdbId.Contains(':')) return;

                if (!Guid.TryParseExact(userIdN, "N", out var userGuid)) return;
                var user = _userManager.GetUserById(userGuid);
                if (user == null) return;

                var item = FindLibraryItemByTmdb(user, mediaType, tmdbId);
                if (item == null)
                {
                    _logger.Debug($"[ReviewRatingMirror] No library item for {mediaType}:{tmdbId}; nothing to mirror for {ResolveUserDisplay(userIdN)}.");
                    return;
                }

                var userData = _userDataManager.GetUserData(user, item);
                if (userData == null) return;

                if (newRating.HasValue)
                {
                    var jellyfinRating = Math.Round(newRating.Value * 2, 1);
                    if (userData.Rating.HasValue && Math.Abs(userData.Rating.Value - jellyfinRating) < 0.01) return;

                    userData.Rating = jellyfinRating;
                    _userDataManager.SaveUserData(user, item, userData, UserDataSaveReason.UpdateUserRating, default);
                    _logger.Info($"[ReviewRatingMirror] Set Jellyfin rating {jellyfinRating} on '{item.Name}' for {ResolveUserDisplay(userIdN)} from their review.");
                    return;
                }

                var mirroredRating = Math.Round(previousRating!.Value * 2, 1);
                if (!userData.Rating.HasValue) return;
                if (Math.Abs(userData.Rating.Value - mirroredRating) >= 0.01)
                {
                    _logger.Debug($"[ReviewRatingMirror] Jellyfin rating {userData.Rating.Value} on '{item.Name}' no longer matches the review's {mirroredRating}; leaving it for {ResolveUserDisplay(userIdN)}.");
                    return;
                }

                userData.Rating = null;
                _userDataManager.SaveUserData(user, item, userData, UserDataSaveReason.UpdateUserRating, default);
                _logger.Info($"[ReviewRatingMirror] Cleared Jellyfin rating {mirroredRating} on '{item.Name}' for {ResolveUserDisplay(userIdN)} after their review rating was removed.");
            }
            catch (Exception ex)
            {
                _logger.Warning($"[ReviewRatingMirror] Could not mirror rating for {mediaType}:{tmdbId}: {ex.Message}");
            }
        }

        /// <summary>
        /// Lists every review on the server for an Administrator caller, so a
        /// headless integration (a sync job, a scrobbler, a backup script) can
        /// consume reviews without knowing the store's on-disk layout or
        /// polling the per-item endpoint once per TMDB id. Ordered by
        /// updatedAt ascending so a client can page forward and keep the last
        /// updatedAt it saw as its next "since".
        /// </summary>
        /// <param name="since">Optional ISO 8601 timestamp; only reviews whose updatedAt is at or after it are returned. A review whose stored timestamp cannot be parsed is always returned rather than silently dropped.</param>
        /// <param name="userId">Optional author filter, 32-char hex (N) form.</param>
        /// <param name="limit">Page size, 1-1000, default 500.</param>
        /// <param name="offset">Number of matching reviews to skip, default 0.</param>
        [HttpGet("reviews/admin/all")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult AdminListReviews(
            [FromQuery] string? since = null,
            [FromQuery] string? userId = null,
            [FromQuery] int limit = 500,
            [FromQuery] int offset = 0)
        {
            if (!IsAdminUser())
                return Forbid();

            DateTimeOffset? sinceUtc = null;
            if (!string.IsNullOrWhiteSpace(since))
            {
                if (!DateTimeOffset.TryParse(since, System.Globalization.CultureInfo.InvariantCulture,
                        System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal,
                        out var parsedSince))
                    return BadRequest(new { success = false, message = "Invalid 'since' (expected ISO 8601)." });
                sinceUtc = parsedSince;
            }

            if (!string.IsNullOrWhiteSpace(userId) && !Guid.TryParseExact(userId, "N", out _))
                return BadRequest(new { success = false, message = "Invalid userId (expected 32-char hex)." });

            if (limit < 1 || limit > 1000)
                return BadRequest(new { success = false, message = "limit must be between 1 and 1000." });

            if (offset < 0)
                return BadRequest(new { success = false, message = "offset must be 0 or greater." });

            try
            {
                var store = _userConfigurationManager.GetAllReviews();

                var matching = new List<(DateTimeOffset? UpdatedAt, string Key, UserReview Review)>();
                foreach (var kvp in store.Reviews)
                {
                    var review = kvp.Value;
                    if (review == null) continue;

                    if (!string.IsNullOrWhiteSpace(userId)
                        && !string.Equals(review.UserId, userId, StringComparison.OrdinalIgnoreCase))
                        continue;

                    DateTimeOffset? updatedAt = null;
                    if (DateTimeOffset.TryParse(review.UpdatedAt, System.Globalization.CultureInfo.InvariantCulture,
                            System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal,
                            out var parsedUpdated))
                        updatedAt = parsedUpdated;

                    // Unparseable timestamps are kept so a corrupt field never hides a review.
                    if (sinceUtc.HasValue && updatedAt.HasValue && updatedAt.Value < sinceUtc.Value)
                        continue;

                    matching.Add((updatedAt, kvp.Key, review));
                }

                // Stable order: by updatedAt, then by key so ties never reshuffle between pages.
                matching.Sort((a, b) =>
                {
                    var byDate = Nullable.Compare(a.UpdatedAt, b.UpdatedAt);
                    return byDate != 0 ? byDate : string.CompareOrdinal(a.Key, b.Key);
                });

                var page = matching.Skip(offset).Take(limit).Select(m =>
                {
                    var review = m.Review;
                    string displayName = review.UserId;
                    if (Guid.TryParseExact(review.UserId, "N", out var authorGuid))
                    {
                        var author = _userManager.GetUserById(authorGuid);
                        if (author != null) displayName = author.Username;
                    }

                    return new
                    {
                        userId = review.UserId,
                        userName = displayName,
                        tmdbId = review.TmdbId,
                        mediaType = review.MediaType,
                        content = review.Content,
                        rating = review.Rating,
                        createdAt = review.CreatedAt,
                        updatedAt = review.UpdatedAt
                    };
                }).ToList();

                return Ok(new
                {
                    reviews = page,
                    total = matching.Count,
                    offset,
                    limit
                });
            }
            catch (Exception ex)
            {
                _logger.Error($"Admin failed to list reviews: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to list reviews." });
            }
        }

        [HttpDelete("reviews/admin/{userIdN}/{mediaType}/{tmdbId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult AdminDeleteReview(string userIdN, string mediaType, string tmdbId)
        {
            if (!IsAdminUser())
                return Forbid();

            if (mediaType != "movie" && mediaType != "tv")
                return BadRequest(new { success = false, message = "MediaType must be 'movie' or 'tv'." });

            if (!IsValidTmdbKey(tmdbId))
                return BadRequest(new { success = false, message = "Invalid TmdbId." });

            if (string.IsNullOrWhiteSpace(userIdN) || !Guid.TryParseExact(userIdN, "N", out _))
                return BadRequest(new { success = false, message = "Invalid userId (expected 32-char hex)." });

            try
            {
                var removed = _userConfigurationManager.DeleteReview(userIdN, mediaType, tmdbId, out var removedRating);
                if (removed)
                {
                    _logger.Info($"Admin deleted review for {mediaType}:{tmdbId} by user {ResolveUserDisplay(userIdN)}.");
                    MirrorReviewRatingToUserData(userIdN, mediaType, tmdbId, removedRating, null);
                    return Ok(new { success = true, removed = true });
                }
                // Fail explicitly: nothing to delete means the review was
                // already gone (race with a concurrent delete, wrong
                // userIdN, or a stale admin click). Returning 200 here
                // lets the frontend think it succeeded and refresh to a
                // list that looks the same as before.
                return NotFound(new { success = false, removed = false, message = "No matching review to delete." });
            }
            catch (Exception ex)
            {
                _logger.Error($"Admin failed to delete review for {mediaType}:{tmdbId} user {ResolveUserDisplay(userIdN)}: {ex.Message}");
                return StatusCode(500, new { success = false, message = "Failed to delete review." });
            }
        }

        [HttpPost("reset-all-users-settings")]
        [Authorize]
        public IActionResult ResetAllUsersSettings()
        {
            if (!IsAdminUser())
            {
                return Forbid();
            }

            var defaultConfig = JellyfinEnhanced.Instance?.Configuration;

            if (defaultConfig == null)
            {
                return StatusCode(500, new { success = false, message = "Default plugin configuration not found." });
            }

            var defaultUserSettings = new JellyfinEnhancedUserSettings
            {
                AutoPauseEnabled = defaultConfig.AutoPauseEnabled,
                AutoResumeEnabled = defaultConfig.AutoResumeEnabled,
                AutoPipEnabled = defaultConfig.AutoPipEnabled,
                LongPress2xEnabled = defaultConfig.LongPress2xEnabled,
                SubtitleSyncButtonEnabled = defaultConfig.SubtitleSyncButtonEnabled,
                PipButtonEnabled = defaultConfig.PipButtonEnabled,
                JumpBackButtonEnabled = defaultConfig.JumpBackButtonEnabled,
                PauseScreenEnabled = defaultConfig.PauseScreenEnabled,
                PauseScreenDelaySeconds = defaultConfig.PauseScreenDelaySeconds,
                AutoSkipIntro = defaultConfig.AutoSkipIntro,
                AutoSkipOutro = defaultConfig.AutoSkipOutro,
                AutoSkipRecap = defaultConfig.AutoSkipRecap,
                AutoSkipPreview = defaultConfig.AutoSkipPreview,
                AutoSkipCommercial = defaultConfig.AutoSkipCommercial,
                DisableCustomSubtitleStyles = defaultConfig.DisableCustomSubtitleStyles,
                SelectedStylePresetIndex = defaultConfig.DefaultSubtitleStyle,
                SelectedFontSizePresetIndex = defaultConfig.DefaultSubtitleSize,
                SelectedFontFamilyPresetIndex = defaultConfig.DefaultSubtitleFont,
                SelectedTextEffectPresetIndex = defaultConfig.DefaultSubtitleTextEffect,
                RandomButtonEnabled = defaultConfig.RandomButtonEnabled,
                RandomUnwatchedOnly = defaultConfig.RandomUnwatchedOnly,
                RandomIncludeMovies = defaultConfig.RandomIncludeMovies,
                RandomIncludeShows = defaultConfig.RandomIncludeShows,
                RandomScopeCurrentContainer = defaultConfig.RandomScopeCurrentContainer,
                ShowWatchProgress = defaultConfig.ShowWatchProgress,
                ShowFileSizes = defaultConfig.ShowFileSizes,
                ShowItemBitrate = defaultConfig.ShowItemBitrate,
                ShowAudioLanguages = defaultConfig.ShowAudioLanguages,
                UseNativePosterTags = null, // Back to not chosen: on while the administrator allows native poster tags.
                QualityTagsEnabled = defaultConfig.QualityTagsEnabled,
                ShowResolutionTag = defaultConfig.ShowResolutionTag,
                ShowSourceTag = defaultConfig.ShowSourceTag,
                // Source and edition defaults.
                ShowEditionTag = defaultConfig.ShowEditionTag,
                ShowRuntimeTag = defaultConfig.ShowRuntimeTag,
                ShowVersionsTag = defaultConfig.ShowVersionsTag,
                ShowBitrateTag = defaultConfig.ShowBitrateTag,
                ShowAspectRatioTag = defaultConfig.ShowAspectRatioTag,
                ShowFrameRateTag = defaultConfig.ShowFrameRateTag,
                EditionTagOrder = defaultConfig.EditionTagOrder,
                RuntimeTagOrder = defaultConfig.RuntimeTagOrder,
                VersionsTagOrder = defaultConfig.VersionsTagOrder,
                BitrateTagOrder = defaultConfig.BitrateTagOrder,
                AspectRatioTagOrder = defaultConfig.AspectRatioTagOrder,
                FrameRateTagOrder = defaultConfig.FrameRateTagOrder,
                ShowLowQualitySourceTag = defaultConfig.ShowLowQualitySourceTag,
                ShowDynamicRangeTag = defaultConfig.ShowDynamicRangeTag,
                ShowSpecialFormatTag = defaultConfig.ShowSpecialFormatTag,
                ShowVideoCodecTag = defaultConfig.ShowVideoCodecTag,
                ShowAudioInfoTag = defaultConfig.ShowAudioInfoTag,
                ResolutionTagOrder = defaultConfig.ResolutionTagOrder,
                SourceTagOrder = defaultConfig.SourceTagOrder,
                DynamicRangeTagOrder = defaultConfig.DynamicRangeTagOrder,
                SpecialFormatTagOrder = defaultConfig.SpecialFormatTagOrder,
                VideoCodecTagOrder = defaultConfig.VideoCodecTagOrder,
                AudioInfoTagOrder = defaultConfig.AudioInfoTagOrder,
                GenreTagsEnabled = defaultConfig.GenreTagsEnabled,
                LanguageTagsEnabled = defaultConfig.LanguageTagsEnabled,
                RatingTagsEnabled = defaultConfig.RatingTagsEnabled,
                AgeRatingTagsEnabled = defaultConfig.AgeRatingTagsEnabled,
                LogoTagsEnabled = defaultConfig.LogoTagsEnabled,
                StatusTagsEnabled = defaultConfig.StatusTagsEnabled,
                        AwardsTagsEnabled = defaultConfig.AwardsTagsEnabled,
                        AwardsTagsPosition = defaultConfig.AwardsTagsPosition,
                CustomTagsEnabled = defaultConfig.CustomTagsEnabled,
                PeopleTagsEnabled = defaultConfig.PeopleTagsEnabled,
                TagsHideOnHover = defaultConfig.TagsHideOnHover,
                QualityTagsPosition = defaultConfig.QualityTagsPosition,
                // Series/season quality aggregation default.
                SeriesQualityAggregation = Services.SeriesQualityAggregation.Normalize(defaultConfig.SeriesQualityAggregation),
                QualityHideSdr = defaultConfig.QualityHideSdr,
                QualityMinimumResolution = QualityDisplayRules.Minimum(defaultConfig.QualityMinimumResolution),
                QualityHdrDisplayMode = QualityDisplayRules.Mode(defaultConfig.QualityHdrDisplayMode),
                QualityVideoCodecDisplayMode = QualityDisplayRules.Mode(defaultConfig.QualityVideoCodecDisplayMode),
                QualityAudioDisplayMode = QualityDisplayRules.Mode(defaultConfig.QualityAudioDisplayMode),
                GenreTagsPosition = defaultConfig.GenreTagsPosition,
                LanguageTagsPosition = defaultConfig.LanguageTagsPosition,
                RatingTagsPosition = defaultConfig.RatingTagsPosition,
                RatingTagsOnMovies = true, // follows the administrator (TagLayoutRules.RatingScope)
                RatingTagsOnSeries = true, // follows the administrator (TagLayoutRules.RatingScope)
                RatingTagsOnSeasons = true, // follows the administrator (TagLayoutRules.RatingScope)
                RatingTagsOnEpisodes = true, // follows the administrator (TagLayoutRules.RatingScope)
                RatingTagsOnContinueWatching = true, // follows the administrator (TagLayoutRules.RatingScope)
                RatingTagsOnNextUp = true, // follows the administrator (TagLayoutRules.RatingScope)
                RatingTagsShowCommunity = defaultConfig.RatingTagsShowCommunity,
                RatingTagsShowCritic = defaultConfig.RatingTagsShowCritic,
                // Multi-source rating defaults (copy the ordered array).
                RatingTagsSources = RatingSourceSettings.Defaults(defaultConfig).ToArray(),
                RatingTagsMinScore = RatingSourceSettings.NormalizeMinimum(defaultConfig.RatingTagsMinScore),
                RatingTagsColorByScore = defaultConfig.RatingTagsColorByScore,
                AgeRatingTagsPosition = defaultConfig.AgeRatingTagsPosition,
                LogoTagsPosition = defaultConfig.LogoTagsPosition,
                StatusTagsPosition = defaultConfig.StatusTagsPosition,
                CustomTagsPosition = defaultConfig.CustomTagsPosition,
                StatusTagsJustAdded = defaultConfig.StatusTagsJustAdded,
                StatusTagsNewRelease = defaultConfig.StatusTagsNewRelease,
                StatusTagsTrending = defaultConfig.StatusTagsTrending,
                // Tag Styles preset: null follows the admin's preset.
                TagStylePreset = null,
                StatusTagsSchedule = defaultConfig.StatusTagsSchedule,
                StatusTagsMilestones = defaultConfig.StatusTagsMilestones,
                StatusTagsSeriesStatus = defaultConfig.StatusTagsSeriesStatus,
                StatusTagsScenes = defaultConfig.StatusTagsScenes,
                StatusTagsLeaving = defaultConfig.StatusTagsLeaving,
                StatusTagsDirectPlay = defaultConfig.StatusTagsDirectPlay,
                ShowRatingInPlayer = defaultConfig.ShowRatingInPlayer,
                RemoveContinueWatchingEnabled = defaultConfig.RemoveContinueWatchingEnabled,
                ReviewsExpandedByDefault = defaultConfig.ReviewsExpandedByDefault,
                DisplayLanguage = defaultConfig.DefaultLanguage,
                CalendarDisplayMode = "list",
                CalendarDefaultViewMode = "agenda",
                LastOpenedTab = "shortcuts"
            };
            TagLayoutRules.ApplyDefaults(defaultUserSettings, defaultConfig);
            TagLookValidation.ApplyDefaults(defaultUserSettings, defaultConfig);
            LanguageTagDisplay.ApplyDefaults(defaultUserSettings, defaultConfig);
            TagShapeRules.ApplyDefaults(defaultUserSettings, defaultConfig);

            var userCount = 0;
            var skippedSettings = new System.Collections.Generic.List<string>();
            var skippedHc = new System.Collections.Generic.List<string>();
            // Get all user IDs from the UserConfigurationManager's known users
            var userIds = _userConfigurationManager.GetAllUserIds();
            foreach (var userId in userIds)
            {
                try
                {
                    _userConfigurationManager.SaveUserConfiguration(userId, "settings.json", defaultUserSettings);
                    userCount++;
                }
                catch (Exception ex)
                {
                    _logger.Warning($"Skipping settings.json reset for {ResolveUserDisplay(userId)}: {ex.Message}");
                    skippedSettings.Add(userId);
                }

                // Push HC Settings only — user's Items dict is data, not a default. Per-user errors are skipped, not fatal.
                try
                {
                    _userConfigurationManager.RmwUserConfiguration<UserHiddenContent>(
                        userId, "hidden-content.json", hc =>
                        {
                            hc.Settings = BuildHcDefaultSettings(defaultConfig);
                            return 1;
                        });
                    Services.HiddenContentResponseFilter.InvalidateUser(userId);
                }
                catch (Exception ex) when (ex is InvalidDataException
                                        || ex is Newtonsoft.Json.JsonException
                                        || ex is IOException
                                        || ex is UnauthorizedAccessException)
                {
                    _logger.Warning($"Skipping HC settings reset for {ResolveUserDisplay(userId)}: {ex.Message}");
                    skippedHc.Add(userId);
                }

                // Spoiler Guard: reset only the settings-like override Prefs to
                // "inherit admin policy". The Series/Movies/Collections/PendingTmdb lists
                // are user DATA (like HC Items) and are deliberately preserved. Only touch
                // existing files — creating spoilerblur.json here would seed empty state everywhere.
                try
                {
                    if (_userConfigurationManager.UserConfigurationExists(
                            userId, Services.SpoilerBlurImageFilter.SpoilerBlurFileName))
                    {
                        _userConfigurationManager.RmwUserConfiguration<UserSpoilerBlur>(
                            userId, Services.SpoilerBlurImageFilter.SpoilerBlurFileName, sb =>
                            {
                                sb.Prefs = new SpoilerBlurUserPrefs();
                                return 1;
                            });
                    }
                }
                catch (Exception ex) when (ex is InvalidDataException
                                        || ex is Newtonsoft.Json.JsonException
                                        || ex is IOException
                                        || ex is UnauthorizedAccessException)
                {
                    _logger.Warning($"Skipping Spoiler Guard prefs reset for {ResolveUserDisplay(userId)}: {ex.Message}");
                }
            }

            // Every user took the admin's Logos switch and rating sources: re-check who shows them.
            Services.TagCacheService.Instance?.OnLogoSettingsChanged();
            Services.TagCacheService.Instance?.OnRatingSourceSettingsChanged();
            _logger.Info($"Reset settings for {userCount}/{userIds.Count()} users to plugin defaults. Skipped settings: {skippedSettings.Count}, skipped HC: {skippedHc.Count}.");
            return Ok(new
            {
                success = true,
                userCount,
                totalUsers = userIds.Count(),
                skippedSettingsUserIds = skippedSettings,
                skippedHcUserIds = skippedHc,
            });
        }

        /// <summary>Body of <see cref="ApplyUserSettings"/>: plugin configuration property names to push to every user.</summary>
        public class ApplyUserSettingsRequest
        {
            public List<string> Properties { get; set; } = new();
        }

        // Plugin setting name -> the differently named property on the user's settings, where the two are not identical.
        private static readonly Dictionary<string, string> UserSettingAliases = new(StringComparer.Ordinal)
        {
            ["DefaultSubtitleStyle"] = "SelectedStylePresetIndex",
            ["DefaultSubtitleSize"] = "SelectedFontSizePresetIndex",
            ["DefaultSubtitleFont"] = "SelectedFontFamilyPresetIndex",
            ["DefaultSubtitleTextEffect"] = "SelectedTextEffectPresetIndex",
            ["DefaultLanguage"] = "DisplayLanguage",
        };

        /// <summary>
        /// Copies only the named plugin settings into each user's existing personal settings, leaving every other personal
        /// preference alone (unlike reset-all-users-settings, which replaces the whole file). Users with no saved settings are
        /// skipped: they already follow the plugin defaults. Names that have no per-user counterpart, and Media Tags settings
        /// (<see cref="MediaTagsPageFields"/>, applied from the Media Tags tab), are returned as unsupported.
        /// </summary>
        [HttpPost("apply-user-settings")]
        [Authorize]
        public IActionResult ApplyUserSettings([FromBody] ApplyUserSettingsRequest request)
        {
            if (!IsAdminUser())
            {
                return Forbid();
            }

            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
            {
                return StatusCode(500, new { success = false, message = "Plugin configuration not found." });
            }

            var requested = (request?.Properties ?? new List<string>()).Where(p => !string.IsNullOrWhiteSpace(p)).Distinct(StringComparer.Ordinal).ToList();
            if (requested.Count == 0)
            {
                return BadRequest(new { success = false, message = "No settings given." });
            }

            const string hcPrefix = "HiddenContentDefault";
            var cfgProps = typeof(PluginConfiguration).GetProperties().ToDictionary(p => p.Name, StringComparer.Ordinal);
            var userProps = typeof(JellyfinEnhancedUserSettings).GetProperties().Where(p => p.CanWrite).ToDictionary(p => p.Name, StringComparer.Ordinal);
            var hcProps = typeof(HiddenContentSettings).GetProperties().Where(p => p.CanWrite).ToDictionary(p => p.Name, StringComparer.Ordinal);

            static bool SameType(PropertyInfo a, PropertyInfo b) =>
                (Nullable.GetUnderlyingType(a.PropertyType) ?? a.PropertyType) == (Nullable.GetUnderlyingType(b.PropertyType) ?? b.PropertyType);

            var settingsMap = new List<(PropertyInfo From, PropertyInfo To)>();
            var hcMap = new List<(PropertyInfo From, PropertyInfo To)>();
            var unsupported = new List<string>();
            foreach (var name in requested)
            {
                // Media Tags settings are owned by the Media Tags tab, which applies them to users through
                // reset-all-users-settings (normalized there); this page never sends them, so refuse them here too.
                if (!cfgProps.TryGetValue(name, out var from) || MediaTagsPageFields.Allowed.Contains(name))
                {
                    unsupported.Add(name);
                    continue;
                }

                if (name.StartsWith(hcPrefix, StringComparison.Ordinal) && hcProps.TryGetValue(name.Substring(hcPrefix.Length), out var hcTo) && SameType(from, hcTo))
                {
                    hcMap.Add((from, hcTo));
                    continue;
                }

                var userName = UserSettingAliases.TryGetValue(name, out var alias) ? alias : name;
                if (userProps.TryGetValue(userName, out var to) && SameType(from, to))
                {
                    settingsMap.Add((from, to));
                }
                else
                {
                    unsupported.Add(name);
                }
            }

            var updated = 0;
            var skipped = new List<string>();
            foreach (var userId in _userConfigurationManager.GetAllUserIds())
            {
                try
                {
                    var touched = false;
                    if (settingsMap.Count > 0 && _userConfigurationManager.UserConfigurationExists(userId, "settings.json"))
                    {
                        _userConfigurationManager.RmwUserConfiguration<JellyfinEnhancedUserSettings>(userId, "settings.json", s =>
                        {
                            foreach (var (from, to) in settingsMap)
                            {
                                to.SetValue(s, from.GetValue(config));
                            }

                            return 1;
                        });
                        touched = true;
                    }

                    if (hcMap.Count > 0 && _userConfigurationManager.UserConfigurationExists(userId, "hidden-content.json"))
                    {
                        _userConfigurationManager.RmwUserConfiguration<UserHiddenContent>(userId, "hidden-content.json", hc =>
                        {
                            hc.Settings ??= new HiddenContentSettings();
                            foreach (var (from, to) in hcMap)
                            {
                                to.SetValue(hc.Settings, from.GetValue(config));
                            }

                            return 1;
                        });
                        Services.HiddenContentResponseFilter.InvalidateUser(userId);
                        touched = true;
                    }

                    if (touched)
                    {
                        updated++;
                    }
                }
                catch (Exception ex) when (ex is InvalidDataException
                                        || ex is Newtonsoft.Json.JsonException
                                        || ex is IOException
                                        || ex is UnauthorizedAccessException)
                {
                    _logger.Warning($"Skipping selected settings apply for {ResolveUserDisplay(userId)}: {ex.Message}");
                    skipped.Add(userId);
                }
            }

            _logger.Info($"Applied {settingsMap.Count + hcMap.Count} setting(s) to {updated} user(s). Unsupported: {unsupported.Count}, skipped users: {skipped.Count}");
            return Ok(new
            {
                success = true,
                userCount = updated,
                applied = settingsMap.Count + hcMap.Count,
                unsupported,
                skippedUserIds = skipped,
            });
        }

        /// <summary>
        /// Admin-triggered full tag cache rebuild (config page button). Unlike the
        /// "Refresh Tag Cache" scheduled task, which only rebuilds items Jellyfin
        /// has re-saved since the last run, this always recomputes every item —
        /// the only way to pick up a tag-computation change (e.g. a plugin update)
        /// for items nobody has actually edited. Runs in the background; the
        /// existing cache keeps serving requests until the new one is ready and
        /// the on-disk file is atomically replaced.
        /// </summary>
        [HttpPost("tag-cache/rebuild")]
        [Authorize]
        public IActionResult RebuildTagCache()
        {
            if (!IsAdminUser()) return Forbid();

            if (JellyfinEnhanced.Instance?.Configuration?.TagCacheServerMode != true)
            {
                return BadRequest(new { success = false, message = "Server-Side Tag Cache is disabled." });
            }

            if (!_tagCacheService.TryStartManualFullRebuild())
            {
                return Conflict(new { success = false, message = "A tag cache rebuild is already in progress." });
            }

            return Ok(new { success = true, message = "Tag cache rebuild started in the background." });
        }

        /// <summary>
        /// Server tag cache state for the Media Tags admin page's Overview: whether
        /// the cache is on, how many items it holds, when it last changed (Unix ms,
        /// 0 = never) and whether a full build is running. Admin only.
        /// </summary>
        [HttpGet("tag-cache/summary")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult GetTagCacheSummary()
        {
            if (!IsAdminUser()) return Forbid();

            var enabled = JellyfinEnhanced.Instance?.Configuration?.TagCacheServerMode == true;
            return Ok(new
            {
                enabled,
                // On, but not loaded: nothing reads it (see TagCacheService.IsIdle).
                idle = enabled && _tagCacheService.IsIdle,
                entries = enabled ? _tagCacheService.Count : 0,
                lastModified = enabled ? _tagCacheService.LastModified : 0,
                rebuilding = enabled && _tagCacheService.IsRebuilding,
            });
        }

        /// <summary>
        /// The Leaving soon source state for the Media Tags tab (counts, times, last failure). Never the URL,
        /// key or names. Admin only.
        /// </summary>
        /// <param name="leavingSoon">The Leaving soon service.</param>
        /// <returns>The status.</returns>
        [HttpGet("admin/leaving-soon")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult GetLeavingSoonStatus([FromServices] Services.LeavingSoonService leavingSoon, [FromServices] Services.LeavingSoonHomeSection homeRow)
        {
            if (!IsAdminUser()) return Forbid();
            return Ok(leavingSoon.Status(JellyfinEnhanced.Instance?.Configuration, homeRow.Status));
        }

        /// <summary>Refresh the Leaving soon facts now (the Media Tags tab's Refresh), then answer the status. Admin only.</summary>
        /// <param name="leavingSoon">The Leaving soon service.</param>
        /// <param name="cancellationToken">The request's cancellation.</param>
        /// <returns>The status after the refresh.</returns>
        [HttpPost("admin/leaving-soon/refresh")]
        [Authorize]
        [Produces("application/json")]
        public async Task<IActionResult> RefreshLeavingSoon([FromServices] Services.LeavingSoonService leavingSoon, [FromServices] Services.LeavingSoonHomeSection homeRow, CancellationToken cancellationToken)
        {
            if (!IsAdminUser()) return Forbid();
            await _tagCacheService.RefreshLeavingAsync(force: true, cancellationToken).ConfigureAwait(false);
            return Ok(leavingSoon.Status(JellyfinEnhanced.Instance?.Configuration, homeRow.Status));
        }

        /// <summary>
        /// Saves a few plugin configuration fields on top of the configuration the server holds now (the Media Tags
        /// page saves field by field). It reads and writes inside the same critical section as every other save, so
        /// it never puts back an older value of a field it was not asked to change, even one another save (the main
        /// configuration page's) wrote while this request was waiting. Only the Media Tags tab's own fields
        /// (<see cref="MediaTagsPageFields"/>) are accepted; every other field stays with the main page's full save.
        /// A field listed in <c>Expected</c> with the value the caller read before editing it is refused with 409 and
        /// the server's value when that value has changed since; nothing is written then. Admin only.
        /// </summary>
        /// <param name="request">The changed fields and, per field, the value read before the edit.</param>
        /// <returns>
        /// 200 with the stored values, 400 for a field the page does not own or a value outside the field's contract
        /// (<see cref="MediaTagsPageFields.TryNormalize"/>), 409 with the conflicts. A body (the whole `Changes` and `Expected` document) over 8 MiB is refused while
        /// it is read, before the action runs (Jellyfin's exception middleware answers 500).
        /// </returns>
        [HttpPost("admin/configuration")]
        [Authorize]
        [RequestSizeLimit(PluginConfigurationPatch.MaxRequestBytes)]
        [Produces("application/json")]
        public IActionResult PatchConfiguration([FromBody] ConfigurationPatchRequest? request)
        {
            if (!IsAdminUser()) return Forbid();
            var plugin = JellyfinEnhanced.Instance;
            if (plugin == null) return StatusCode(503);
            if (request?.Changes == null || request.Changes.Count == 0) return BadRequest(new { error = "No changes." });

            var result = PluginConfigurationPatch.Apply(plugin, request.Changes, request.Expected, MediaTagsPageFields.Allowed);
            if (result.Error != null) return BadRequest(new { error = result.Error });
            if (result.Conflicts.Count > 0) return Conflict(new { conflicts = result.Conflicts });
            return Ok(new { values = result.Values });
        }

        /// <summary>
        /// Saves a few settings on top of the configuration the server holds now: the configuration page saves each
        /// change as it is made. Like <c>admin/configuration</c> (same lock, conflict check and side effects), but any
        /// setting the page owns (<see cref="PluginConfigurationPatch.PageFields"/>) is accepted. Admin only.
        /// </summary>
        /// <param name="request">The changed fields and, per field, the value read before the edit.</param>
        /// <returns>200 with the stored values, 400 for a refused field or value, 409 with the conflicts.</returns>
        [HttpPost("admin/settings")]
        [Authorize]
        [RequestSizeLimit(PluginConfigurationPatch.MaxRequestBytes)]
        [Produces("application/json")]
        public IActionResult PatchSettings([FromBody] ConfigurationPatchRequest? request)
        {
            if (!IsAdminUser()) return Forbid();
            var plugin = JellyfinEnhanced.Instance;
            if (plugin == null) return StatusCode(503);
            if (request?.Changes == null || request.Changes.Count == 0) return BadRequest(new { error = "No changes." });

            var result = PluginConfigurationPatch.Apply(plugin, request.Changes, request.Expected, PluginConfigurationPatch.PageFields);
            if (result.Error != null) return BadRequest(new { error = result.Error });
            if (result.Conflicts.Count > 0) return Conflict(new { conflicts = result.Conflicts });
            return Ok(new { values = result.Values });
        }

        /// <summary>
        /// The server-wide Media Tags settings as a portable document (<see cref="MediaTagsPortable.ExportAdmin"/>):
        /// every field the Media Tags tab writes except signals and secrets (API keys and the custom rule key are
        /// never part of it). Admin only.
        /// </summary>
        /// <returns>The document.</returns>
        [HttpGet("admin/media-tags/export")]
        [Authorize]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Produces("application/json")]
        public IActionResult ExportAdminMediaTags()
        {
            if (!IsAdminUser()) return Forbid();
            var plugin = JellyfinEnhanced.Instance;
            if (plugin == null) return StatusCode(503);
            return Ok(MediaTagsPortable.ExportAdmin(plugin.Configuration, MediaTagsPageFields.Allowed));
        }

        /// <summary>
        /// What importing a server-wide Media Tags document would change: each field read and checked as the field
        /// patch reads it; unknown, secret and invalid fields are reported and skipped. Nothing is written: the page
        /// applies the changes through <c>POST admin/configuration</c> with the values it read as expected. Admin only.
        /// </summary>
        /// <param name="document">The document.</param>
        /// <returns>200 <c>{kind, v, imported, changes, skipped}</c>; 400 <c>{error}</c> for a document refused as a whole.</returns>
        [HttpPost("admin/media-tags/preview")]
        [Authorize]
        [RequestSizeLimit(PluginConfigurationPatch.MaxRequestBytes)]
        [Produces("application/json")]
        public IActionResult PreviewAdminMediaTags([FromBody] JsonElement document)
        {
            if (!IsAdminUser()) return Forbid();
            var plugin = JellyfinEnhanced.Instance;
            if (plugin == null) return StatusCode(503);
            var preview = MediaTagsPortable.PreviewAdmin(document, plugin.Configuration, MediaTagsPageFields.Allowed);
            return preview.Error != null ? BadRequest(new { error = preview.Error }) : Ok(PreviewBody(preview));
        }

        /// <summary>The body of <see cref="PatchConfiguration"/>.</summary>
        public sealed class ConfigurationPatchRequest
        {
            /// <summary>Gets or sets the changed fields (PluginConfiguration property name → value).</summary>
            public Dictionary<string, JsonElement>? Changes { get; set; }

            /// <summary>Gets or sets, per changed field, the value read before it was edited.</summary>
            public Dictionary<string, JsonElement>? Expected { get; set; }
        }

        [HttpGet("tag-cache/{userId}")]
        [Authorize]
        [Produces("application/json")]
        public async Task<IActionResult> GetTagCache(Guid userId, [FromQuery] long? since = null, [FromQuery] string? known = null, [FromQuery] string? after = null, [FromQuery] int? limit = null, [FromQuery] bool lean = false, [FromQuery] int? facets = null, [FromQuery] bool projected = false, [FromQuery] string? knownStrip = null)
        {
            if (JellyfinEnhanced.Instance?.Configuration?.TagCacheServerMode != true)
            {
                return NotFound();
            }

            var authorizationResult = AuthorizeUserAccess(userId, out var user);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            // The caller's own page loads read the tag cache: their /bootstrap may prepare their access set.
            if (UserHelper.GetCurrentUserId(User) == user.Id)
            {
                _tagCacheService.NoteTagCacheReader(user.Id);
            }

            // An idle cache (nothing showed poster tags) comes back for this
            // reader: wait for its load and catch-up so this answer is complete.
            // Returns at once when the cache is live.
            await _tagCacheService.EnsureLiveForReadAsync(HttpContext?.RequestAborted ?? CancellationToken.None).ConfigureAwait(false);

            // Version/timestamp come from the same generation capture as the
            // cache contents (see GetCacheForUser): a cursor newer than the
            // returned items would let clients skip updates permanently, and a
            // mixed pre-publish stamp (timestamp 0) would disable their delta
            // refresh entirely.
            // Spoiler Guard tag-strip: when SpoilerBlur is on with any tag-relevant
            // strip toggle, walk the cache and zero out matching fields for unwatched
            // episodes whose parent series is in the spoiler list. Needed because the
            // JE tag-pipeline reads serverCache BEFORE GetTagData, so card overlays
            // would still leak despite the toggle. Mirrors the per-batch strip in GetTagData;
            // the logic lives in SpoilerTagDataStripper (shared with native poster tags).
            var spCfg = JellyfinEnhanced.Instance?.Configuration;
            // The user's effective Spoiler Guard strip policy, or null when nothing needs
            // stripping for them. Strict-read so corruption is observable (rate-limited
            // warn) rather than silently passing through. Resolved BEFORE the cache
            // read so a delta request can include the guarded entries (below).
            // Loaded for the resolved user, not the route value: an empty route id
            // resolves to the caller, whose own guard must still apply.
            var spPolicy = Services.SpoilerTagDataStripper.IsConfigured(spCfg)
                ? Services.SpoilerTagDataStripper.CreatePolicy(spCfg, LoadSpoilerStateForTagStrip(user.Id))
                : null;
            // Every walk below (riders and strips) checks every movie's collection
            // scope: one batch per request resolves the opted collections once.
            var movieScope = spPolicy != null ? new Services.MovieScopeBatch(spPolicy.State) : null;

            // A delta (?since=) only carries entries the library changed, but a
            // guarded entry is also rewritten by this user's PLAYED state: an
            // episode watched since their last load is no longer stripped, one
            // just added to their guard list now is. Clients keep the cache
            // across page loads (tag-cache-store.js), so every guarded entry
            // rides along with each delta: a guard list's worth of entries,
            // stripped below exactly like a full load, instead of the whole cache
            // (and left out of the body when the client already holds them
            // unchanged, see `stripState` below).
            Func<string, Jellyfin.Plugin.JellyfinEnhanced.Model.TagCacheEntry, bool>? guardedRider =
                since.HasValue && spPolicy != null
                    ? (key, e) => _spoilerTagDataStripper.GetGuardedKind(spPolicy.State, key, e, movieScope) != null
                    : null;
            // Fingerprint of how this user's entries are filtered and stripped:
            // which cache entries their access excludes (from the same access
            // set that filtered `items`, see GetCacheForUser) and, under Spoiler
            // Guard, the effective strip flags and the set of guarded entries. A
            // full load and a delta compute the same value (every guarded entry
            // rides on a delta), and it changes exactly when a delta could not
            // correct a stored copy: an entry no longer visible to the user, an
            // item leaving the guard set, or the strip policy changing, so the
            // client replaces its copy instead (tags/tag-pipeline.js).
            var stripFingerprint = "none";
            // Every id the user can see, from the access set an access reconcile chose its entries under (below);
            // sent only with a reconcile.
            string[]? reconcileVisible = null;

            // Server clock at capture (taken before reading the cache, so it never
            // post-dates the data): clients order stored snapshots by it. Unlike
            // the cache version, it keeps moving forward across a restart that
            // restores an older on-disk cache.
            var servedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

            // The body is serialized here, once, into the bytes that are sent AND
            // hashed for the ETag (see Respond below) — with the options MVC's
            // formatter would have applied to Ok(payload), so it is the same body.
            // `lean=true` (the web client) writes the entries without the stream
            // facts no web reader uses (Services/TagCacheLeanWire.cs); the body is
            // otherwise the same, and its ETag differs from the default form's.
            var jsonOptions = lean ? TagCacheLeanJsonOptions() : TagCacheJsonOptions();

            // A full load for a user without a Spoiler Guard strip is exactly the
            // generation's entries their access set admits, so its serialized
            // `items` is shared across requests and users with the same access
            // (every unrestricted user, typically): after a rebuild every client
            // downloads the whole cache, and re-serializing tens of MB per client
            // used to take seconds of CPU and hundreds of MB each. Those clients
            // arrive together, so the serialization runs one at a time and the
            // waiters find the first one's copy. While the cache is being
            // mutated nothing is shared (TryGetSerializedItems reports it not
            // shareable) and the request is serialized on its own below, like
            // the delta and strip paths.
            // A paged full load (`limit`, then `after` = the previous page's `next`): one bounded page of the
            // same generation. Its strip fingerprint covers every guarded entry, as a delta's does, so every
            // page and the catch-up delta carry the same filterRevision. The fingerprint depends only on which
            // entries are guarded (keys, Type and SeriesId, which no projection changes), so it is computed from
            // the guarded keys; only the page's own entries are stripped, and a movie those keys count as guarded
            // stays guarded there (its collection lookup is not repeated, so it cannot fail in between).
            if (!since.HasValue && limit is > 0)
            {
                var pageItems = _tagCacheService.GetCachePageForUser(user, string.IsNullOrEmpty(after) ? null : after, Math.Clamp(limit.Value, 100, 5000), out var pageVersion, out var pageTimestamp, out var pageAccess, out var next);
                if (spPolicy != null)
                {
                    var pageGuardedKeys = _tagCacheService.GetAccessibleKeysWhere(user, (key, e) => _spoilerTagDataStripper.GetGuardedKind(spPolicy.State, key, e, movieScope) != null);
                    stripFingerprint = Services.SpoilerTagDataStripper.TagCacheFingerprint(spPolicy, pageGuardedKeys);
                    _spoilerTagDataStripper.StripTagCache(spPolicy, user, pageItems, pageGuardedKeys, movieScope: movieScope);
                }

                return Respond(pageVersion, pageTimestamp, pageAccess, JsonSerializer.SerializeToUtf8Bytes(pageItems, jsonOptions), pageItems.Count, null, next);
            }

            if (!since.HasValue && spPolicy == null)
            {
                // The shared copy is kept per form (default or lean).
                if (_tagCacheService.TryGetSerializedItems(user, lean, out var sharedVersion, out var sharedTimestamp, out var sharedAccessRevision, out var sharedItemsJson, out var sharedCount, out var shareable))
                {
                    return Respond(sharedVersion, sharedTimestamp, sharedAccessRevision, sharedItemsJson, sharedCount);
                }

                if (shareable)
                {
                    _tagCacheSerializationGate.Wait();
                    try
                    {
                        if (!_tagCacheService.TryGetSerializedItems(user, lean, out sharedVersion, out sharedTimestamp, out sharedAccessRevision, out sharedItemsJson, out sharedCount, out _))
                        {
                            var sharedItems = _tagCacheService.GetShareableCacheForUser(user, lean, out sharedVersion, out sharedTimestamp, out sharedAccessRevision, out var shareKey);
                            sharedItemsJson = JsonSerializer.SerializeToUtf8Bytes(sharedItems, jsonOptions);
                            sharedCount = sharedItems.Count;
                            if (shareKey != null)
                            {
                                _tagCacheService.StoreSerializedItems(shareKey, sharedItemsJson, sharedCount);
                            }
                        }
                    }
                    finally
                    {
                        _tagCacheSerializationGate.Release();
                    }

                    return Respond(sharedVersion, sharedTimestamp, sharedAccessRevision, sharedItemsJson, sharedCount);
                }
            }

            // A delta caller that can apply facet patches (`facets=1`, with the filter its copy was made
            // under): the walk also names the entries whose only change since the cursor is their facets.
            var facetCandidates = since.HasValue && known != null && facets == 1 ? new Jellyfin.Plugin.JellyfinEnhanced.Model.TagCacheFacetCandidates() : null;
            var items = _tagCacheService.GetCacheForUser(user, out var cacheVersion, out var cacheTimestamp, out var accessRevision, out var removed, since, guardedRider, facetCandidates);

            // A delta under a strip: the guarded keys of `items` (every guarded entry rides along), for the
            // digest of what was sent for them (`stripState`, below).
            var guardedKeys = guardedRider != null ? new List<string>() : null;
            if (spPolicy != null)
            {
                stripFingerprint = _spoilerTagDataStripper.StripTagCache(spPolicy, user, items, guardedKeys, movieScope: movieScope);
            }

            byte[]? facetsJson = null;
            long facetFloor = 0;
            // A caller whose filter differs only in access reconciles its copy from this delta (`visible` drops
            // what it can no longer see). The entries it still sees whose projection may differ from its copy (a
            // series' facts from an episode it lost, a collection's Custom Tag or Leaving fact, anything drawn
            // from an entry this delta carries) kept their LastUpdated, so they ride along freshly projected
            // (see GetReconcileForUser). With `projected` (a client whose copy still lacked a visible id after the
            // first reconcile) every visible entry whose facts depend on access rides along. The walk runs again
            // only on that mismatch.
            var reconcile = since.HasValue && known != null && !string.Equals(known, FilterRevisionOf(accessRevision), StringComparison.Ordinal);
            if (reconcile)
            {
                items = _tagCacheService.GetReconcileForUser(user, since.GetValueOrDefault(), guardedRider, projected, out cacheVersion, out cacheTimestamp, out accessRevision, out removed, out reconcileVisible);
                if (spPolicy != null)
                {
                    guardedKeys?.Clear();
                    stripFingerprint = _spoilerTagDataStripper.StripTagCache(spPolicy, user, items, guardedKeys, movieScope: movieScope);
                }
            }
            else if (facetCandidates is { ContentStamps.Count: > 0 })
            {
                // The caller's copy is current under this filter: an entry whose only change since its cursor is
                // its facets goes as a patch of the five facets and its latest-episode and Status facts (as this
                // user receives them, never guarded), applied to the copy's entry. Everything else goes whole, as
                // before.
                var patches = new Dictionary<string, Jellyfin.Plugin.JellyfinEnhanced.Model.TagCacheFacetPatch>(facetCandidates.ContentStamps.Count, StringComparer.Ordinal);
                foreach (var (key, contentStamp) in facetCandidates.ContentStamps)
                {
                    if (items.Remove(key, out var entry)) patches[key] = Jellyfin.Plugin.JellyfinEnhanced.Model.TagCacheFacetPatch.From(entry, contentStamp);
                }

                if (patches.Count > 0)
                {
                    facetsJson = JsonSerializer.SerializeToUtf8Bytes(patches, jsonOptions);
                    facetFloor = facetCandidates.Floor;
                }
            }

            // `items` is final (post Spoiler Guard strip above); serialized once.
            if (guardedKeys != null)
            {
                // The riders' stripped bytes change with the user's played state, not with LastUpdated, so the
                // delta states their digest (`stripState`). A client that applied a delta with that digest holds
                // exactly those bytes; when it names the current one (`knownStrip`) on the plain path (its `known`
                // is the current filter: no reconcile, whose riders always go), the guarded entries not changed
                // since its cursor are left out. filterRevision still covers every guarded entry.
                // A guarded key the delta also names as removed (stored again under a stamp older than its removal)
                // is never left out: the client drops a removed id the items do not carry.
                var plain = known != null && !reconcile
                    && !Array.Exists(removed, key => guardedKeys.BinarySearch(key, StringComparer.Ordinal) >= 0);
                var deltaJson = Services.TagCacheResponseBody.SerializeDeltaItems(jsonOptions, items, guardedKeys, knownStrip, plain ? since : null, out var stripState, out var deltaCount);
                // Facet patches (never guarded) travel beside the items as on the unguarded path.
                return Respond(cacheVersion, cacheTimestamp, accessRevision, deltaJson, deltaCount, removed, facetsJson: facetsJson, facetFloor: facetFloor, stripState: stripState);
            }

            var itemsJson = JsonSerializer.SerializeToUtf8Bytes(items, jsonOptions);
            return Respond(cacheVersion, cacheTimestamp, accessRevision, itemsJson, items.Count, removed, facetsJson: facetsJson, facetFloor: facetFloor);

            string FilterRevisionOf(string access) => Convert.ToHexString(
                SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(access + "#" + stripFingerprint + "#ratings:" + Services.TagCacheService.SourceRatingsConfigured)), 0, 12);

            // The rest of the response — review ratings, filterRevision, body,
            // ETag/304 — for either source of `items`.
            IActionResult Respond(long version, long timestamp, string access, byte[] itemsBytes, int itemCount, string[]? removedIds = null, string? next = null, byte[]? facetsJson = null, long facetFloor = 0, string? stripState = null)
            {
                // The poster review chips resolve from this map instead of asking
                // /reviews/ratings for every page of cards: it holds the average for
                // every item that has a rated review visible to THIS viewer (same
                // reviews, same visibility rule and same rating filter as that
                // endpoint), keyed "mediaType:tmdbKey". A key that is absent has no
                // visible rated review. Sent with full loads and deltas alike, since
                // reviews change independently of the tag cache; null (omitted) when
                // the chips are switched off, which tells the client to skip them.
                Dictionary<string, object>? reviewRatings = null;
                if (JellyfinEnhanced.Instance?.Configuration is { ShowUserReviews: true, ShowUserRatingOnPosters: true })
                {
                    reviewRatings = new Dictionary<string, object>(StringComparer.Ordinal);
                    var ctx = CreateReviewVisibilityContext(nameof(GetTagCache), "review ratings");
                    foreach (var (key, sum, count) in AggregateVisibleReviewRatings(ctx, _ => true))
                    {
                        reviewRatings[key] = new { average = sum / count, count };
                    }
                }

                var filterRevision = FilterRevisionOf(access);
                // The same fingerprint without the access part: when only access changed (an item the user cannot
                // see was added, or one they could see was hidden), a delta can still correct a stored copy by
                // dropping what is no longer `visible`; any other change still needs a full download.
                var filterBase = Convert.ToHexString(
                    SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(stripFingerprint + "#ratings:" + Services.TagCacheService.SourceRatingsConfigured)), 0, 12);
                // From the reconcile's own access set: one resolved again here, after an access change during the
                // request, could name an id the entries were chosen without, and the client would keep a copy no
                // later reconcile repairs.
                var visible = since.HasValue && known != null && !string.Equals(known, filterRevision, StringComparison.Ordinal)
                    ? reconcileVisible
                    : null;

                // Body { version, timestamp, servedAt, filterRevision, [removed,] count, items,
                // reviewRatings }, assembled around the serialized items without
                // another serialization. The ETag is a hash of the FINAL response
                // body minus servedAt (see TagCacheResponseBody.ETag), not of
                // cacheVersion: two users at the same version can legitimately
                // receive different stripped bodies, and an ETag keyed on version
                // alone would let one user's stripped body satisfy another user's
                // conditional request.
                var body = Services.TagCacheResponseBody.Compose(
                    jsonOptions,
                    version,
                    timestamp,
                    servedAt,
                    filterRevision,
                    itemCount,
                    itemsBytes,
                    reviewRatings == null ? null : JsonSerializer.SerializeToUtf8Bytes(reviewRatings, jsonOptions),
                    removedIds,
                    filterBase,
                    visible,
                    next,
                    // Each form has its own validator, also where their bytes agree (an empty delta).
                    lean ? "lean" : null,
                    facetsJson,
                    facetFloor,
                    stripState);

                // no-cache (not no-store): the client may keep a copy to revalidate against,
                // but must always revalidate. Freshness is unchanged, this only avoids
                // re-sending an unchanged multi-MB body.
                Response.Headers["Cache-Control"] = "private, no-cache";
                Response.Headers["ETag"] = body.ETag;

                if (Services.TmdbResponseCache.IfNoneMatchMatches(Request.Headers["If-None-Match"], body.ETag))
                {
                    return StatusCode(304);
                }

                return body.ToActionResult();
            }
        }

        // The JsonSerializerOptions of the formatter MVC runs for an
        // application/json ObjectResult on this host. GetTagCache serializes its
        // own body (once, into the bytes it sends and hashes), so it has to use
        // exactly what Ok(payload) would have: resolved the way MVC's selector
        // does — the first registered JSON formatter that writes
        // application/json (Jellyfin registers its own PascalCase profile
        // formatter ahead of the default one) — and cached, since the formatter
        // list is fixed for the process. The one difference: a copy that leaves
        // out TagCacheEntry.LatestEpisodeId and StatusEpisodeIds, which only the
        // server's per-user filter reads (the disk snapshot keeps them).
        private static JsonSerializerOptions? _tagCacheJsonOptions;

        // One shareable full-load serialization at a time (see GetTagCache):
        // waiters re-check the shared copy once they get in, so a burst of
        // clients after a rebuild costs one serialization, not one each.
        private static readonly SemaphoreSlim _tagCacheSerializationGate = new(1, 1);

        private JsonSerializerOptions TagCacheJsonOptions()
        {
            var options = _tagCacheJsonOptions;
            if (options != null) return options;

            var formatters = HttpContext.RequestServices.GetRequiredService<IOptions<MvcOptions>>().Value.OutputFormatters;
            foreach (var formatter in formatters)
            {
                if (formatter is Microsoft.AspNetCore.Mvc.Formatters.SystemTextJsonOutputFormatter json
                    && json.SupportedMediaTypes.Any(type =>
                        Microsoft.Net.Http.Headers.MediaTypeHeaderValue.TryParse(type, out var parsed)
                        && parsed.MediaType.Equals("application/json", StringComparison.OrdinalIgnoreCase)))
                {
                    options = json.SerializerOptions;
                    break;
                }
            }

            options ??= HttpContext.RequestServices.GetRequiredService<IOptions<Microsoft.AspNetCore.Mvc.JsonOptions>>().Value.JsonSerializerOptions;
            options = new JsonSerializerOptions(options)
            {
                TypeInfoResolver = System.Text.Json.Serialization.Metadata.JsonTypeInfoResolver.WithAddedModifier(
                    options.TypeInfoResolver ?? new System.Text.Json.Serialization.Metadata.DefaultJsonTypeInfoResolver(),
                    static typeInfo =>
                    {
                        if (typeInfo.Type != typeof(Jellyfin.Plugin.JellyfinEnhanced.Model.TagCacheEntry)) return;
                        foreach (var property in typeInfo.Properties)
                        {
                            // By CLR name: the JSON name follows the host's naming policy.
                            if (property.AttributeProvider is System.Reflection.PropertyInfo clrProperty
                                && (clrProperty.Name == nameof(Jellyfin.Plugin.JellyfinEnhanced.Model.TagCacheEntry.LatestEpisodeId)
                                    || clrProperty.Name == nameof(Jellyfin.Plugin.JellyfinEnhanced.Model.TagCacheEntry.StatusEpisodeIds)
                                    || clrProperty.Name == nameof(Jellyfin.Plugin.JellyfinEnhanced.Model.TagCacheEntry.QualityEpisodeIds)
                                    || clrProperty.Name == nameof(Jellyfin.Plugin.JellyfinEnhanced.Model.TagCacheEntry.NextEpisodePremiere)))
                            {
                                property.ShouldSerialize = static (_, _) => false;
                            }
                        }
                    }),
            };
            _tagCacheJsonOptions = options;
            return options;
        }

        // TagCacheJsonOptions plus the lean projection (Services/TagCacheLeanWire.cs), built once.
        private static JsonSerializerOptions? _tagCacheLeanJsonOptions;

        private JsonSerializerOptions TagCacheLeanJsonOptions() =>
            _tagCacheLeanJsonOptions ??= Services.TagCacheLeanWire.Options(TagCacheJsonOptions());

        // ─── Activity Feed (recently watched / favorited / reviewed) ─────────────

        [HttpGet("activity")]
        [Authorize]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Produces("application/json")]
        public IActionResult GetActivityFeed([FromQuery] int limit = 50, CancellationToken cancellationToken = default)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config?.ActivityFeedEnabled != true) return NotFound();

            var viewerUserId = UserHelper.GetCurrentUserId(User);
            if (!viewerUserId.HasValue || viewerUserId.Value == Guid.Empty) return Forbid();
            var viewer = _userManager.GetUserById(viewerUserId.Value);
            if (viewer == null) return Forbid();

            cancellationToken.ThrowIfCancellationRequested();
            var activity = config.ActivityFeedShowWatched || config.ActivityFeedShowFavorited
                ? _userConfigurationManager.GetAllActivity().Entries.Values.AsEnumerable()
                : Enumerable.Empty<ActivityEntry>();
            cancellationToken.ThrowIfCancellationRequested();
            var reviews = config.ActivityFeedShowReviewed
                ? _userConfigurationManager.GetAllReviews().Reviews.Values.AsEnumerable()
                : Enumerable.Empty<UserReview>();

            var builder = new Services.ActivityFeedBuilder(_libraryManager, _userManager, _itemRepository, _logger);
            var items = builder.Build(activity, reviews, viewer, IsAdminUser(), config, limit, cancellationToken);
            return Ok(new { items });
        }

        [HttpGet("whats-new")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult GetWhatsNew()
        {
            if (!IsAdminUser()) return Forbid();

            var state = _whatsNewService.GetState();
            if (state == null)
            {
                return Ok(new { pluginVersion = default(string), newSettings = new Dictionary<string, string>(), releaseDates = new Dictionary<string, string>(), mediaTags = new Dictionary<string, object>() });
            }

            // New settings that live on the Media Tags tab: where on it, so the banner can open it there.
            var locations = _whatsNewService.GetMediaTagsLocations();
            var mediaTags = state.NewSettings.Keys
                .Where(locations.ContainsKey)
                .ToDictionary(id => id, id => (object)new { page = Services.WhatsNewService.MediaTagsPageName, tab = locations[id].Tab, group = locations[id].Group }, StringComparer.Ordinal);
            var releaseDates = _whatsNewService.GetReleases()
                .Where(r => state.NewSettings.ContainsValue(r.Version))
                .ToDictionary(r => r.Version, r => r.Date, StringComparer.Ordinal);
            return Ok(new { pluginVersion = state.PluginVersion, newSettings = state.NewSettings, releaseDates, mediaTags });
        }

        [HttpPost("whats-new/dismiss")]
        [Authorize]
        public IActionResult DismissWhatsNew()
        {
            if (!IsAdminUser()) return Forbid();

            _whatsNewService.Dismiss();
            return Ok();
        }

        [HttpPost("tag-data/{userId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult GetTagData(
            Guid userId,
            [FromBody] string[] ids,
            [FromQuery] string? mediaSourceId = null,
            [FromQuery] bool latestEpisode = false,
            [FromQuery] bool qualitySummary = true)
        {
            var authorizationResult = AuthorizeUserAccess(userId, out var user);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            if (ids == null || ids.Length == 0)
            {
                return BadRequest(new { error = "ids array required" });
            }

            if (ids.Length > 200)
            {
                return BadRequest(new { error = "Maximum 200 items per request" });
            }

            // A selected version must go through the same projection as the normal
            // tag-data path. Filtering here prevents details-page callers from
            // bypassing MediaStreamLanguageResolver and losing Matroska BCP-47
            // regions (for example en-US -> eng).
            //
            // Keeping this selection inside tag-data also means future callers do
            // not need a second language-resolution implementation.
            List<MediaSourceInfo> SelectTagDataMediaSources(
                IEnumerable<MediaSourceInfo> sources)
            {
                if (string.IsNullOrWhiteSpace(mediaSourceId))
                {
                    return sources.ToList();
                }

                return sources
                    .Where(source => string.Equals(
                        source.Id,
                        mediaSourceId,
                        StringComparison.OrdinalIgnoreCase))
                    .ToList();
            }

            // Subtitle languages for the Language Tags overlay, the way the server
            // tag cache stores them (TagCacheService.ExtractMediaData): lower-cased,
            // languageless codes ("und", "mul", "qaa"…) dropped, one per language however many SDH tracks carry
            // it, forced-only languages left out. Subtitle languages are Jellyfin's
            // own (the Matroska BCP-47 reader only aligns audio tracks).
            static string[] TagDataSubtitleLanguages(List<MediaSourceInfo> sources) => sources
                .SelectMany(source => (IEnumerable<MediaStream>?)source.MediaStreams ?? Array.Empty<MediaStream>())
                .Where(stream => stream.Type == MediaStreamType.Subtitle && !stream.IsForced)
                .Select(stream => Services.TagCacheService.NormalizeStreamLanguage(stream.Language))
                .OfType<string>()
                .Distinct(StringComparer.Ordinal)
                .ToArray();

            // Age rating for the Age Rating Tags overlay. Seasons/Episodes rarely
            // carry their own, so fall back to the Series — resolved here (not on
            // the client) so batch mode matches the server tag cache, which does
            // the same in TagCacheService.BuildEntryForItem. The series-level age
            // rating is never spoiler-stripped (it reveals nothing about the plot
            // and Jellyfin shows it in the series header), but an Episode/Season's
            // OWN rating can differ from the series (a TV-MA episode of a TV-14
            // show) and Jellyfin never displays it — so the Spoiler Guard stubs
            // below pass seriesOnly when ratings are stripped.
            // A batch is typically one series' worth of episodes, so the parent
            // lookup is memoized per request rather than repeated per item.
            var seriesRatingMemo = new Dictionary<Guid, string?>();
            // Library id for the tag look rules, as the server tag cache stores
            // it (Seasons/Episodes take their Series'), memoized per series.
            var seriesLibraryMemo = new Dictionary<Guid, string?>();
            string? TagDataLibraryId(BaseItem tagItem) => Services.ItemLibraryResolver.Resolve(_libraryManager, tagItem, null, seriesLibraryMemo);
            // Custom tag rule ids, as the server tag cache stores them, with collection
            // matches only for collections this user can access. The Spoiler Guard stubs
            // drop them with the genres (SpoilerStripTags): a tag or collection label can
            // be a plot fact.
            var customSeriesMemo = new Dictionary<Guid, BaseItem?>();
            string[]? TagDataCustomTags(BaseItem tagItem) => _tagCacheService.GetCustomTags(tagItem, user, customSeriesMemo);
            string? ResolveTagDataOfficialRating(BaseItem tagItem, bool seriesOnly = false)
            {
                if (!seriesOnly && !string.IsNullOrWhiteSpace(tagItem.OfficialRating))
                {
                    return tagItem.OfficialRating;
                }

                var parentSeriesId = tagItem switch
                {
                    MediaBrowser.Controller.Entities.TV.Episode e => e.SeriesId,
                    MediaBrowser.Controller.Entities.TV.Season s => s.SeriesId,
                    _ => Guid.Empty,
                };
                if (parentSeriesId == Guid.Empty)
                {
                    return null;
                }

                if (!seriesRatingMemo.TryGetValue(parentSeriesId, out var parentRating))
                {
                    parentRating = _libraryManager.GetItemById<BaseItem>(parentSeriesId)?.OfficialRating;
                    parentRating = string.IsNullOrWhiteSpace(parentRating) ? null : parentRating;
                    seriesRatingMemo[parentSeriesId] = parentRating;
                }

                return parentRating;
            }

            // Spoiler Guard short-circuit: when the master switch + any tag-relevant
            // strip toggle are on and the user has entries in their spoiler list, skip
            // tag data for unwatched episodes. Loaded once per request (not per item).
            // Title replacement / overview strip MUST also enter the stub path, else
            // the non-stub projection leaks raw item.Path / DisplayTitle / MediaSource
            // path+name despite SpoilerReplaceTitle — closing this per-batch endpoint too.
            // Per-category overrides apply on top of admin policy (same "opt-out wins"
            // contract as ShouldStrip); see SpoilerTagDataStripper.CreatePolicy.
            var spoilerCfg = JellyfinEnhanced.Instance?.Configuration;
            Services.SpoilerTagStripPolicy? spoilerPolicy = null;
            if (Services.SpoilerTagDataStripper.IsConfigured(spoilerCfg))
            {
                // The resolved user's state (see GetTagCache): an empty route id is the caller.
                spoilerPolicy = Services.SpoilerTagDataStripper.CreatePolicy(spoilerCfg, LoadSpoilerStateForTagStrip(user.Id));
            }
            var stripTagsEnabled = spoilerPolicy != null;
            // One collection-scope batch for every movie in this request.
            var spoilerMovieScope = spoilerPolicy != null ? new Services.MovieScopeBatch(spoilerPolicy.State) : null;
            var spStripGenres = spoilerPolicy?.StripGenres == true;
            var spStripRatings = spoilerPolicy?.StripRatings == true;
            var spReplaceTitle = spoilerPolicy?.ReplaceTitle == true;

            // Status Tags dates (Unix ms, like the server tag cache's entries; null
            // is omitted). The episode-derived facts (LatestEpisodeAdded and the
            // schedule/milestone facts) cost one episode query per Series/Season,
            // so they are only resolved when the client's Status Tags ask for them
            // (?latestEpisode=true), and through the user so only episodes they can
            // see count (the server cache gets the same rules from
            // StatusTagsEpisodeFacts and filters them per user instead).
            long? TagDataPremiereDate(BaseItem tagItem) =>
                tagItem is MediaBrowser.Controller.Entities.Movies.Movie
                    || tagItem is MediaBrowser.Controller.Entities.TV.Series
                    || tagItem is MediaBrowser.Controller.Entities.TV.Episode
                    ? Services.TagCacheService.ToUnixMilliseconds(tagItem.PremiereDate)
                    : null;
            string? TagDataSeriesStatus(BaseItem tagItem) =>
                tagItem is MediaBrowser.Controller.Entities.TV.Series statusSeries ? statusSeries.Status?.ToString() : null;
            // A few sorted, limited queries per container (never every episode),
            // once per container per request.
            var episodeFactsMemo = new Dictionary<Guid, (long? LatestAdded, Services.StatusTagsEpisodeFacts? Facts)>();
            var factsNow = DateTime.UtcNow;
            (long? LatestAdded, Services.StatusTagsEpisodeFacts? Facts) TagDataEpisodeFacts(BaseItem tagItem)
            {
                // A collection: its newest member this user can see ("Just Added" reads it instead of
                // the collection's own DateCreated, which a library scan can reset).
                if (latestEpisode && tagItem is MediaBrowser.Controller.Entities.Movies.BoxSet tagCollection)
                {
                    if (episodeFactsMemo.TryGetValue(tagItem.Id, out var collectionMemo)) return collectionMemo;
                    long? newestMember = null;
                    try
                    {
                        foreach (var member in ((Folder)tagCollection).GetChildren(user, true))
                        {
                            if (!Services.TagCacheService.IsDatedCollectionMember(member)) continue;
                            if (Services.TagCacheService.ToUnixMilliseconds(member.DateCreated) is { } added && (newestMember == null || added > newestMember)) newestMember = added;
                        }
                    }
                    catch (Exception ex)
                    {
                        // One unreadable collection must not fail the batch: it just shows no badge.
                        _logger.Warning($"[TagData] Failed to read the members of collection {tagItem.Id}: {ex.Message}");
                        newestMember = null;
                    }

                    return episodeFactsMemo[tagItem.Id] = (newestMember, null);
                }

                if (!latestEpisode || tagItem is not (MediaBrowser.Controller.Entities.TV.Series or MediaBrowser.Controller.Entities.TV.Season))
                {
                    return (null, null);
                }

                if (episodeFactsMemo.TryGetValue(tagItem.Id, out var memo)) return memo;
                return episodeFactsMemo[tagItem.Id] = Services.StatusTagsEpisodeLookup.Load(_libraryManager, tagItem, () => new InternalItemsQuery(user)
                {
                    ParentId = tagItem.Id,
                    IncludeItemTypes = new[] { BaseItemKind.Episode },
                    Recursive = true,
                    IsVirtualItem = false,
                    DtoOptions = new DtoOptions(false) { EnableImages = false, EnableUserData = false },
                }, factsNow);
            }

            // The Series/Movie stubs carry no provider ids, but a trending rank is
            // not a spoiler, so the Status Tags get the TMDB id on its own (the
            // server tag cache's strip keeps TmdbId the same way).
            string? TagDataTmdbId(BaseItem tagItem) =>
                tagItem.ProviderIds?.TryGetValue("Tmdb", out var tmdbId) == true && !string.IsNullOrEmpty(tmdbId) ? tmdbId : null;

            // Hydrate through the viewer before enrichment; denied ids never trigger upstream requests.
            var accessibleItems = ids.Where(id => Guid.TryParse(id?.Trim(), out _))
                .Select(id => _libraryManager.GetItemById<BaseItem>(Guid.Parse(id.Trim()), user))
                .Where(item => item != null).Select(item => item!).ToArray();
            _tagCacheService.WarmSourceRatingsForRequest(accessibleItems, HttpContext?.RequestAborted ?? CancellationToken.None);
            _tagCacheService.WarmLogosForItems(accessibleItems, HttpContext?.RequestAborted ?? CancellationToken.None);
            _tagCacheService.QueueScenesRefresh(accessibleItems);
            var results = new List<object>(accessibleItems.Length);

            // Process items sequentially (Jellyfin library manager is not fully thread-safe for GetMediaSources).
            foreach (var item in accessibleItems)
            {
                var kind = item.GetBaseItemKind();
                var isContainer = kind == BaseItemKind.Series || kind == BaseItemKind.Season;
                var spoilerStub = stripTagsEnabled
                    ? _spoilerTagDataStripper.GetTagDataStub(spoilerPolicy!, user, item, spoilerMovieScope)
                    : Services.SpoilerTagDataStub.None;

                // Spoiler Guard tag-strip: for an unwatched Episode of a guarded
                // series, return an Id+Type-only stub so the frontend tag renderers
                // draw nothing. The pipeline still treats the item as processed
                // (no retry loop) — it just produces zero overlays.
                if (spoilerStub == Services.SpoilerTagDataStub.Episode
                    && item is MediaBrowser.Controller.Entities.TV.Episode spEp)
                {
                    // When SpoilerReplaceTitle is on, the field-strip filter rewrites
                    // Name to "Season X, Episode Y"; the stub must agree — leaking the
                    // raw Name here would defeat the title toggle.
                    string? stubName = item.Name;
                    if (spReplaceTitle)
                    {
                        stubName = Services.SpoilerFieldStripFilter.HiddenEpisodeName(spoilerCfg!, spEp.ParentIndexNumber, spEp.IndexNumber);
                    }

                    // Compute MediaStreams when SpoilerStripTags is off so quality /
                    // language overlays still render under rating-only strip.
                    // MediaSources is intentionally LEFT NULL even then: it exposes
                    // filename + display name that commonly leak the raw episode title
                    // (e.g. "S05E14 - The Death of Optimus Prime.mkv"), defeating
                    // SpoilerReplaceTitle. Losing the IMAX/3D media-stub overlays on
                    // stripped episodes only is the correct trade-off.
                    List<object>? stubStreams = null;
                    List<object>? stubSources = null;
                    string[]? stubSubtitles = null;
                    if (!spStripGenres)
                    {
                        var stubMediaSources =
                            SelectTagDataMediaSources(spEp.GetMediaSources(false));
                        stubSubtitles = TagDataSubtitleLanguages(stubMediaSources);
                        stubStreams = stubMediaSources
                            .SelectMany(source => MediaStreamLanguageResolver.Resolve(source, spEp.Path, _matroskaLanguageCache).Select(r => (SourceId: source.Id, Resolved: r)))
                            .Where(resolved =>
                                resolved.Resolved.Stream.Type == MediaStreamType.Video
                                || resolved.Resolved.Stream.Type == MediaStreamType.Audio
                                || resolved.Resolved.Stream.Type == MediaStreamType.Subtitle)
                            .Select(resolved =>
                            {
                                var s = resolved.Resolved.Stream;
                                return (object)new
                                {
                                    Type = s.Type.ToString(),
                                    SourceId = resolved.SourceId,
                                    Language = resolved.Resolved.Language,
                                    Codec = s.Codec,
                                    CodecTag = s.CodecTag,
                                    Profile = s.Profile,
                                    Height = s.Height,
                                    Width = s.Width,
                                    AspectRatio = s.AspectRatio,
                                    RealFrameRate = s.RealFrameRate,
                                    AverageFrameRate = s.AverageFrameRate,
                                    IsInterlaced = s.IsInterlaced,
                                    IsHearingImpaired = SubtitleAccessibility.IsSdh(s.IsHearingImpaired, s.Title, s.DisplayTitle),
                                    Title = default(string?),
                                    Channels = s.Channels,
                                    ChannelLayout = s.ChannelLayout,
                                    VideoRangeType = s.VideoRangeType,
                                    VideoRange = s.Type == MediaStreamType.Video ? Services.PosterTags.Resolution.QualityTagRules.CoarseRange(s.VideoRangeType.ToString(), s.VideoRange.ToString()) : null,
                                    // DisplayTitle's GETTER prepends the raw Title field,
                                    // which on user-muxed mkvs (MakeMKV / Plex / Sonarr
                                    // renamers) commonly carries the episode name — under
                                    // SpoilerReplaceTitle that leaks via the stream projection.
                                    // Null it; qualitytags.js recomputes overlay text from
                                    // Codec / Height / VideoRangeType / Profile, not Title.
                                    DisplayTitle = default(string?),
                                };
                            })
                            .ToList();
                        // stubSources stays null — see comment above.
                    }

                    // Per-field strip: a field is preserved when its toggle is OFF,
                    // nulled when ON. SeriesId is nulled only when ratings are
                    // stripped (it controls the rating-fallback to the parent series).
                    results.Add(new
                    {
                        Id = item.Id,
                        Type = kind.ToString(),
                        Genres = spStripGenres ? Array.Empty<string>() : (spEp.Genres ?? Array.Empty<string>()),
                        CommunityRating = spStripRatings ? (float?)null : spEp.CommunityRating,
                        CriticRating = spStripRatings ? (float?)null : spEp.CriticRating,
                        Ratings = spStripRatings ? null : _tagCacheService.GetSourceRatings(spEp),
                        // Hide tags strips the Logos group like genres (shared/native strip too).
                        Logos = spStripGenres ? null : _tagCacheService.GetLogos(spEp),
                        OfficialRating = ResolveTagDataOfficialRating(spEp, seriesOnly: spStripRatings),
                        LibraryId = TagDataLibraryId(spEp),
                        CustomTags = spStripGenres ? null : TagDataCustomTags(spEp),
                        Leaving = spStripGenres ? null : _tagCacheService.GetLeavingForUser(spEp, user),
                        // Suppress the parent-series rating fallback only when the
                        // rating strip is requested; leaving SeriesId set under tag-only
                        // strip lets the rating overlay keep rendering.
                        SeriesId = spStripRatings ? (Guid?)null : spEp.SeriesId,
                        ProviderIds = default(IDictionary<string, string>),
                        Name = stubName,
                        RunTimeTicks = item.RunTimeTicks,
                        Path = default(string),
                        MediaStreams = stubStreams,
                        MediaSources = stubSources,
                        SubtitleLanguages = stubSubtitles,
                        FirstEpisode = (object?)null,
                        // Align with the field-strip filter (which empties Tags).
                        Tags = spStripGenres ? Array.Empty<string>() : (spEp.Tags ?? Array.Empty<string>()),
                        // When it was added is not a spoiler (Jellyfin lists it as Date Added).
                        DateCreated = Services.TagCacheService.ToUnixMilliseconds(spEp.DateCreated),
                    });
                    continue;
                }

                // Series-stub: for a Series the user has Spoiler Guard on, return the
                // strip stub. Covers home-rail cards bound to seriesId — e.g. NextUp /
                // Continue Watching with "Use episode images" OFF, where cards show the
                // series poster and the JE tag pipeline fetches series-level tag data.
                if (spoilerStub == Services.SpoilerTagDataStub.Series
                    && item is MediaBrowser.Controller.Entities.TV.Series spSeries)
                {
                    string? stubName = item.Name;
                    if (spReplaceTitle)
                    {
                        // Series titles are rarely spoilery; replace only under the
                        // explicit title-strip toggle, matching the field-strip filter.
                        stubName = string.IsNullOrWhiteSpace(spoilerCfg!.SpoilerOverviewPlaceholder)
                            ? "Spoiler Guard activated"
                            : spoilerCfg.SpoilerOverviewPlaceholder;
                    }
                    var seriesFacts = TagDataEpisodeFacts(spSeries);
                    results.Add(new
                    {
                        Id = item.Id,
                        Type = kind.ToString(),
                        Genres = spStripGenres ? Array.Empty<string>() : (spSeries.Genres ?? Array.Empty<string>()),
                        CommunityRating = spStripRatings ? (float?)null : spSeries.CommunityRating,
                        CriticRating = spStripRatings ? (float?)null : spSeries.CriticRating,
                        Ratings = spStripRatings ? null : _tagCacheService.GetSourceRatings(spSeries),
                        Awards = spStripRatings ? null : _tagCacheService.GetAwards(spSeries),
                        Logos = spStripGenres ? null : _tagCacheService.GetLogos(spSeries),
                        OfficialRating = ResolveTagDataOfficialRating(spSeries),
                        LibraryId = TagDataLibraryId(spSeries),
                        CustomTags = spStripGenres ? null : TagDataCustomTags(spSeries),
                        Leaving = spStripGenres ? null : _tagCacheService.GetLeavingForUser(spSeries, user),
                        SeriesId = default(Guid?),
                        ProviderIds = default(IDictionary<string, string>),
                        Name = stubName,
                        RunTimeTicks = item.RunTimeTicks,
                        Path = (string?)null,
                        MediaStreams = (List<object>?)null,
                        MediaSources = (List<object>?)null,
                        FirstEpisode = (object?)null,
                        Tags = spStripGenres ? Array.Empty<string>() : (spSeries.Tags ?? Array.Empty<string>()),
                        DateCreated = Services.TagCacheService.ToUnixMilliseconds(spSeries.DateCreated),
                        PremiereDate = TagDataPremiereDate(spSeries),
                        LatestEpisodeAdded = seriesFacts.LatestAdded,
                        // A new season or the show's status says nothing about the plot.
                        Status = TagDataSeriesStatus(spSeries),
                        LatestEpisodeAired = seriesFacts.Facts?.LatestAired,
                        LatestEpisodeIndex = seriesFacts.Facts?.LatestIndex,
                        SeasonPremiere = seriesFacts.Facts?.SeasonPremiere,
                        TmdbId = TagDataTmdbId(spSeries),
                    });
                    continue;
                }

                // Movie-stub: for an unwatched Movie in the user's spoiler scope,
                // return the same Id+Type stub so JE tag overlays don't render on the
                // blurred poster. Mirrors the Episode stub.
                if (spoilerStub == Services.SpoilerTagDataStub.Movie
                    && item is MediaBrowser.Controller.Entities.Movies.Movie spMovie)
                {
                    // Movie title is NOT rewritten under SpoilerReplaceTitle — it stays
                    // visible in overlays/tooltips (matching the field-strip movie carve-out).
                    string? stubName = item.Name;

                    List<object>? stubStreams = null;
                    string[]? stubSubtitles = null;
                    if (!spStripGenres)
                    {
                        var stubMs =
                            SelectTagDataMediaSources(spMovie.GetMediaSources(false));
                        stubSubtitles = TagDataSubtitleLanguages(stubMs);
                        stubStreams = stubMs
                            .SelectMany(source => MediaStreamLanguageResolver.Resolve(source, spMovie.Path, _matroskaLanguageCache).Select(r => (SourceId: source.Id, Resolved: r)))
                            .Where(resolved =>
                                resolved.Resolved.Stream.Type == MediaStreamType.Video
                                || resolved.Resolved.Stream.Type == MediaStreamType.Audio
                                || resolved.Resolved.Stream.Type == MediaStreamType.Subtitle)
                            .Select(resolved =>
                            {
                                var s = resolved.Resolved.Stream;
                                return (object)new
                                {
                                    Type = s.Type.ToString(),
                                    SourceId = resolved.SourceId,
                                    Language = resolved.Resolved.Language,
                                    Codec = s.Codec,
                                    CodecTag = s.CodecTag,
                                    Profile = s.Profile,
                                    Height = s.Height,
                                    Width = s.Width,
                                    AspectRatio = s.AspectRatio,
                                    RealFrameRate = s.RealFrameRate,
                                    AverageFrameRate = s.AverageFrameRate,
                                    IsInterlaced = s.IsInterlaced,
                                    IsHearingImpaired = SubtitleAccessibility.IsSdh(s.IsHearingImpaired, s.Title, s.DisplayTitle),
                                    Title = default(string?),
                                    Channels = s.Channels,
                                    ChannelLayout = s.ChannelLayout,
                                    VideoRangeType = s.VideoRangeType,
                                    VideoRange = s.Type == MediaStreamType.Video ? Services.PosterTags.Resolution.QualityTagRules.CoarseRange(s.VideoRangeType.ToString(), s.VideoRange.ToString()) : null,
                                    DisplayTitle = default(string?),
                                };
                            })
                            .ToList();
                    }

                    results.Add(new
                    {
                        Id = item.Id,
                        Type = kind.ToString(),
                        Genres = spStripGenres ? Array.Empty<string>() : (spMovie.Genres ?? Array.Empty<string>()),
                        CommunityRating = spStripRatings ? (float?)null : spMovie.CommunityRating,
                        CriticRating = spStripRatings ? (float?)null : spMovie.CriticRating,
                        Ratings = spStripRatings ? null : _tagCacheService.GetSourceRatings(spMovie),
                        Awards = spStripRatings ? null : _tagCacheService.GetAwards(spMovie),
                        Logos = spStripGenres ? null : _tagCacheService.GetLogos(spMovie),
                        Scenes = spStripGenres ? null : _tagCacheService.GetScenes(spMovie),
                        OfficialRating = ResolveTagDataOfficialRating(spMovie),
                        LibraryId = TagDataLibraryId(spMovie),
                        CustomTags = spStripGenres ? null : TagDataCustomTags(spMovie),
                        Leaving = spStripGenres ? null : _tagCacheService.GetLeavingForUser(spMovie, user),
                        SeriesId = default(Guid?),
                        ProviderIds = default(IDictionary<string, string>),
                        Name = stubName,
                        RunTimeTicks = item.RunTimeTicks,
                        Path = default(string),
                        MediaStreams = stubStreams,
                        MediaSources = default(List<object>),
                        SubtitleLanguages = stubSubtitles,
                        FirstEpisode = (object?)null,
                        Tags = spStripGenres ? Array.Empty<string>() : (spMovie.Tags ?? Array.Empty<string>()),
                        DateCreated = Services.TagCacheService.ToUnixMilliseconds(spMovie.DateCreated),
                        PremiereDate = TagDataPremiereDate(spMovie),
                        TmdbId = TagDataTmdbId(spMovie),
                    });
                    continue;
                }

                // BoxSet (Collection) DTOs pass through unstripped: the collection's own
                // art is the entry point the user just clicked (like Series), so blurring
                // it would spoil their own navigation. Movies inside opted-in collections
                // are already handled by the Movie-stub via IsMovieInSpoilerScope.

                // Season stub: for a Season of a guarded series with no watched episode
                // and not S0/S1, return an Id+Type stub so JE tag overlays don't render
                // on the blurred season poster. Mirrors the field-strip filter's Season
                // strip + the image filter's HasWatchedAnyEpisodeInSeason gate.
                if (spoilerStub == Services.SpoilerTagDataStub.Season
                    && item is MediaBrowser.Controller.Entities.TV.Season spSeason)
                {
                    string? stubName = item.Name;
                    if (spReplaceTitle)
                    {
                        stubName = Services.SpoilerFieldStripFilter.HiddenSeasonName(spoilerCfg!, spSeason.IndexNumber);
                    }
                    var seasonFacts = TagDataEpisodeFacts(spSeason);
                    results.Add(new
                    {
                        Id = item.Id,
                        Type = kind.ToString(),
                        Genres = spStripGenres ? Array.Empty<string>() : (spSeason.Genres ?? Array.Empty<string>()),
                        CommunityRating = spStripRatings ? (float?)null : spSeason.CommunityRating,
                        CriticRating = spStripRatings ? (float?)null : spSeason.CriticRating,
                        Ratings = spStripRatings ? null : _tagCacheService.GetSourceRatings(spSeason),
                        Logos = spStripGenres ? null : _tagCacheService.GetLogos(spSeason),
                        OfficialRating = ResolveTagDataOfficialRating(spSeason, seriesOnly: spStripRatings),
                        LibraryId = TagDataLibraryId(spSeason),
                        CustomTags = spStripGenres ? null : TagDataCustomTags(spSeason),
                        Leaving = spStripGenres ? null : _tagCacheService.GetLeavingForUser(spSeason, user),
                        SeriesId = spStripRatings ? (Guid?)null : spSeason.SeriesId,
                        ProviderIds = default(IDictionary<string, string>),
                        Name = stubName,
                        RunTimeTicks = item.RunTimeTicks,
                        Path = (string?)null,
                        MediaStreams = (List<object>?)null,
                        MediaSources = (List<object>?)null,
                        FirstEpisode = (object?)null,
                        Tags = spStripGenres ? Array.Empty<string>() : (spSeason.Tags ?? Array.Empty<string>()),
                        DateCreated = Services.TagCacheService.ToUnixMilliseconds(spSeason.DateCreated),
                        LatestEpisodeAdded = seasonFacts.LatestAdded,
                        // Only the added span: air dates and numbers are what the
                        // premiere/finale badges read (the cache strip drops them too).
                        SeasonAddedSpan = seasonFacts.Facts?.AddedSpan,
                    });
                    continue;
                }

                // OPT-3: Only get media sources/streams for playable items (Movies, Episodes)
                // Series and Season are containers with no media files — skip the expensive call
                List<object>? trimmedStreams = null;
                List<object>? trimmedSources = null;
                var namingTags = new Services.MediaNamingTags();
                string[]? subtitleLanguages = null;
                string[]? sdhSubtitleLanguages = null;
                if (!isContainer)
                {
                    var mediaSources =
                        SelectTagDataMediaSources(item.GetMediaSources(false));
                    namingTags = Services.MediaNamingTags.Detect(item.Path, mediaSources, item.Name, item.OriginalTitle);
                    subtitleLanguages = TagDataSubtitleLanguages(mediaSources);
                    sdhSubtitleLanguages = mediaSources.SelectMany(source => source.MediaStreams ?? new List<MediaStream>())
                        .Where(stream => stream.Type == MediaStreamType.Subtitle && !stream.IsForced && SubtitleAccessibility.IsSdh(stream.IsHearingImpaired, stream.Title, stream.DisplayTitle))
                        .Select(stream => Services.TagCacheService.NormalizeStreamLanguage(stream.Language)).OfType<string>().Distinct(StringComparer.Ordinal).ToArray();
                    // OPT-5: Only include fields tag renderers need from MediaStreams
                    trimmedStreams = mediaSources
                        .SelectMany(source => MediaStreamLanguageResolver.Resolve(source, item.Path, _matroskaLanguageCache).Select(r => (SourceId: source.Id, Resolved: r)))
                        .Where(resolved =>
                            resolved.Resolved.Stream.Type == MediaStreamType.Video
                            || resolved.Resolved.Stream.Type == MediaStreamType.Audio
                            || (resolved.Resolved.Stream.Type == MediaStreamType.Subtitle && !resolved.Resolved.Stream.IsForced))
                        .Select(resolved =>
                        {
                            var s = resolved.Resolved.Stream;
                            return (object)new
                            {
                                Type = s.Type.ToString(),
                                SourceId = resolved.SourceId,
                                Language = resolved.Resolved.Language,
                                Codec = s.Codec,
                                CodecTag = s.CodecTag,
                                Profile = s.Profile,
                                Height = s.Height,
                                Width = s.Width,
                                AspectRatio = s.AspectRatio,
                                RealFrameRate = s.RealFrameRate,
                                AverageFrameRate = s.AverageFrameRate,
                                IsInterlaced = s.IsInterlaced,
                                IsHearingImpaired = s.IsHearingImpaired,
                                Title = s.Title,
                                Channels = s.Channels,
                                ChannelLayout = s.ChannelLayout,
                                VideoRangeType = s.VideoRangeType,
                                    VideoRange = s.Type == MediaStreamType.Video ? Services.PosterTags.Resolution.QualityTagRules.CoarseRange(s.VideoRangeType.ToString(), s.VideoRange.ToString()) : null,
                                DisplayTitle = s.DisplayTitle,
                            };
                        })
                        .ToList();
                    // Include filenames only (not full paths) for IMAX/3D/media-stub detection.
                    // Full server paths are not exposed to avoid disclosing filesystem layout.
                    trimmedSources = mediaSources
                        .Select(s =>
                        {
                            var versionNaming = Services.MediaNamingTags.Detect(item.Path, new[] { s }, item.Name, item.OriginalTitle);
                            return (object)new
                            {
                                Id = s.Id,
                                Source = versionNaming.Source,
                                Edition = versionNaming.Edition,
                                RunTimeTicks = s.RunTimeTicks,
                                Path = Services.MediaNamingTags.FileName(s.Path),
                                Name = Services.MediaNamingTags.FileName(s.Name),
                                Is3D = s.Video3DFormat != null ? true : (bool?)null,
                                Bitrate = s.Bitrate,
                                Revision = Services.TagCacheService.MediaRevision(s),
                            };
                        })
                        .ToList();
                }

                // First episode lookup for Series/Season
                object? firstEpisodeData = null;
                if (isContainer)
                {
                    // Use the same stream-bearing episode as the server cache,
                    // retaining user access filters for this request-time lookup.
                    var epRef = TagEpisodeSelector.GetFirstEpisode(_libraryManager, item, user);
                    if (epRef != null)
                    {
                        // The frontend fetches this episode's region-aware stream
                        // projection from tag-data and shares it across renderers.
                        firstEpisodeData = new
                        {
                            Id = epRef.Id,
                            Type = epRef.GetBaseItemKind().ToString(),
                            Genres = epRef.Genres,
                            NeedsStreamFetch = true
                        };
                    }
                }

                var seriesId = (item is MediaBrowser.Controller.Entities.TV.Episode epItem) ? epItem.SeriesId
                             : (item is MediaBrowser.Controller.Entities.TV.Season sItem) ? sItem.SeriesId
                             : (Guid?)null;
                var episodeFacts = TagDataEpisodeFacts(item);

                results.Add(new
                {
                    Id = item.Id,
                    Type = kind.ToString(),
                    Genres = item.Genres,
                    CommunityRating = item.CommunityRating,
                    CriticRating = item.CriticRating,
                    Ratings = _tagCacheService.GetSourceRatings(item),
                    // Scores still on their way from MDBList: the browser re-asks soon instead of keeping this answer.
                    RatingsPending = _tagCacheService.SourceRatingsPending(item) ? true : (bool?)null,
                    // When these scores stop being current (Unix ms): a browser keeps this answer until then, not its own cache lifetime.
                    RatingsRefreshAt = _tagCacheService.SourceRatingsRefreshAt(item),
                    Awards = _tagCacheService.GetAwards(item),
                    Logos = _tagCacheService.GetLogos(item),
                    OfficialRating = ResolveTagDataOfficialRating(item),
                    LibraryId = TagDataLibraryId(item),
                    CustomTags = TagDataCustomTags(item),
                    Leaving = _tagCacheService.GetLeavingForUser(item, user),
                    SeriesId = seriesId,
                    ProviderIds = item.ProviderIds,
                    Name = item.Name,
                    RunTimeTicks = item.RunTimeTicks,
                    Path = Services.MediaNamingTags.FileName(item.Path),
                    Source = namingTags.Source,
                    Edition = namingTags.Edition,
                    MediaStreams = trimmedStreams,
                    MediaSources = trimmedSources,
                    SubtitleLanguages = subtitleLanguages,
                    SdhSubtitleLanguages = sdhSubtitleLanguages,
                    Scenes = _tagCacheService.GetScenes(item),
                    FirstEpisode = firstEpisodeData,
                    // Without a cache entry for the container (cache off, idle or excluded) this reads every
                    // episode's media; callers that never show it (the details page's audio languages) opt out.
                    QualitySummary = isContainer && qualitySummary ? _tagCacheService.GetQualitySummaryForUser(item, user) : null,
                    DateCreated = Services.TagCacheService.ToUnixMilliseconds(item.DateCreated),
                    PremiereDate = TagDataPremiereDate(item),
                    LatestEpisodeAdded = episodeFacts.LatestAdded,
                    Status = TagDataSeriesStatus(item),
                    LatestEpisodeAired = episodeFacts.Facts?.LatestAired,
                    LatestEpisodeIndex = episodeFacts.Facts?.LatestIndex,
                    SeasonPremiere = episodeFacts.Facts?.SeasonPremiere,
                    SeasonAddedSpan = episodeFacts.Facts?.AddedSpan,
                    EpisodeIndex = latestEpisode && item is MediaBrowser.Controller.Entities.TV.Episode statusEpisode
                        ? _tagCacheService.BuildStatusEpisodeIndex(statusEpisode, user, out _) : null,
                    // Episodes: their numbers, for the premiere/finale badges.
                    IndexNumber = item is MediaBrowser.Controller.Entities.TV.Episode numbered ? numbered.IndexNumber : null,
                    ParentIndexNumber = item is MediaBrowser.Controller.Entities.TV.Episode numberedIn ? numberedIn.ParentIndexNumber : null,
                });
            }

            // What Hide tags stripped from these answers ("none": nothing). The web batch
            // fallback stamps what it keeps with it (SpoilerTagDataStripper.TagStripRevision).
            return Ok(new { Items = results, StripRevision = Services.SpoilerTagDataStripper.TagStripRevision(spoilerPolicy) });
        }


        /// <summary>
        /// Size and watch progress of an item and everything playable under it,
        /// in one response (see <see cref="Services.ItemStatsService"/>). The
        /// details page reads both chips from this; the two single-value
        /// routes below stay for older clients and other callers.
        /// </summary>
        [HttpGet("item-stats/{userId}/{itemId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult GetItemStatsByItemId(Guid userId, Guid itemId, [FromQuery] string? mediaSourceId = null)
        {
            var authorizationResult = AuthorizeUserAccess(userId, out var user);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            var item = _libraryManager.GetItemById<BaseItem>(itemId, user);
            if (item is null)
            {
                return NotFound();
            }

            var stats = _itemStats.Compute(user, item, mediaSourceId);
            return Ok(new { success = true, size = stats.Size, progress = stats.Progress, totalPlaybackTicks = stats.TotalPlaybackTicks, totalRuntimeTicks = stats.TotalRuntimeTicks });
        }

        /// <summary>
        /// Admin-only support/testing view of Native Poster Tags: the tags <paramref name="userId"/> (default: the
        /// caller) would get on an item's poster in a native client, drawn with that user's settings and Spoiler
        /// Guard–stripped tag data. The artwork underneath is the unblurred original: Spoiler Guard's image
        /// blur / stock-card substitution is NOT applied here (native clients of a guarded item get it), which
        /// the X-JE-Poster-Tags-Artwork: original header states. Renders even when the user or the master switch
        /// has the feature off; the X-JE-Poster-Tags-* headers report that state. Never cached.
        /// </summary>
        /// <param name="itemId">Item whose image to draw on.</param>
        /// <param name="userId">User whose settings, library access and Spoiler Guard state apply.</param>
        /// <param name="width">Maximum image width in pixels (default 360, 32–2048).</param>
        /// <param name="height">Optional maximum image height in pixels (32–2048).</param>
        /// <param name="topRightOffset">Force the played/unplayed indicator offset; default as native clients get it (played, or unplayed items left).</param>
        /// <param name="imageType">The item's own image to draw on: Primary (default) or Thumb, which native clients also get tagged.</param>
        [HttpGet("native-poster-tags/preview/{itemId}")]
        [Authorize]
        public async Task<IActionResult> PreviewNativePosterTags(
            Guid itemId,
            [FromQuery] Guid? userId,
            [FromQuery] int? width,
            [FromQuery] int? height,
            [FromQuery] bool? topRightOffset,
            [FromServices] Services.PosterTags.PosterTagComposer composer,
            [FromServices] Services.PosterTags.PosterTagSettingsProvider posterTagSettings,
            [FromServices] MediaBrowser.Controller.Drawing.IImageProcessor imageProcessor,
            [FromQuery] string? imageType = null)
        {
            if (!IsAdminUser()) return Forbid();

            ImageType previewType;
            if (string.IsNullOrEmpty(imageType) || string.Equals(imageType, nameof(ImageType.Primary), StringComparison.OrdinalIgnoreCase))
                previewType = ImageType.Primary;
            else if (string.Equals(imageType, nameof(ImageType.Thumb), StringComparison.OrdinalIgnoreCase))
                previewType = ImageType.Thumb;
            else
                return BadRequest(new { message = "imageType must be Primary or Thumb." });

            var targetUserId = userId is { } requested && requested != Guid.Empty
                ? requested
                : UserHelper.GetCurrentUserId(User) ?? Guid.Empty;
            var user = targetUserId == Guid.Empty ? null : _userManager.GetUserById(targetUserId);
            if (user == null) return NotFound(new { message = "User not found." });

            // The target user's library access and parental rating apply.
            var item = _libraryManager.GetItemById<BaseItem>(itemId, user);
            if (item == null) return NotFound(new { message = "Item not found or not visible to this user." });
            if (!Services.TagCacheService.TaggableTypes.Contains(item.GetBaseItemKind()))
                return BadRequest(new { message = "Native poster tags only apply to movies, series, seasons, episodes, collections and videos." });

            var imageInfo = item.GetImageInfo(previewType, 0);
            if (imageInfo == null) return NotFound(new { message = $"Item has no {previewType} image." });
            if (!imageInfo.IsLocalFile) return BadRequest(new { message = $"Item's {previewType} image is not stored locally yet." });

            try
            {
                var (path, _, _) = await imageProcessor.ProcessImage(new MediaBrowser.Controller.Drawing.ImageProcessingOptions
                {
                    Item = item,
                    ItemId = item.Id,
                    Image = imageInfo,
                    ImageIndex = 0,
                    MaxWidth = Math.Clamp(width ?? 360, 32, 2048),
                    MaxHeight = height.HasValue ? Math.Clamp(height.Value, 32, 2048) : null,
                    Quality = 90,
                    SupportedOutputFormats = new[] { MediaBrowser.Model.Drawing.ImageFormat.Jpg },
                }).ConfigureAwait(false);

                // The item's own look (a lock, a server-wide item look, a matching rule), as native clients get it.
                var previewSeriesId = item switch
                {
                    MediaBrowser.Controller.Entities.TV.Episode episode => episode.SeriesId,
                    MediaBrowser.Controller.Entities.TV.Season season => season.SeriesId,
                    _ => Guid.Empty,
                };
                var previewSeriesIdN = previewSeriesId == Guid.Empty ? null : previewSeriesId.ToString("N");
                Services.PosterTags.PosterTagLookFacts? LookFacts() => _tagCacheService.TryGetEntry(item.Id, out var lookEntry)
                    ? Services.PosterTags.PosterTagLookFacts.FromEntry(lookEntry)
                    : Services.PosterTags.PosterTagLookFacts.FromItem(_libraryManager, item);
                var userPosterSettings = posterTagSettings.Get(user.Id);
                var settings = userPosterSettings.ForItem(item.Id, previewSeriesIdN, LookFacts);
                var lookSource = userPosterSettings.ResolveLook(item.Id.ToString("N"), previewSeriesIdN, LookFacts).Source;
                // Same rule the stamper applies to the card's own indicator
                // (NativePosterTagStamper.StampItem): played check or unplayed count.
                var offset = topRightOffset ?? (_userDataManager.GetUserDataDto(item, user) is { } userData
                    && (userData.Played || userData.UnplayedItemCount > 0));
                var original = await System.IO.File.ReadAllBytesAsync(path, HttpContext.RequestAborted).ConfigureAwait(false);
                var result = await composer.ComposeAsync(
                    HttpContext,
                    item,
                    user,
                    settings,
                    offset,
                    new Services.PosterTags.PosterTagBaseImage("image/jpeg", "preview", () => Task.FromResult(original)),
                    90,
                    useCache: false,
                    HttpContext.RequestAborted).ConfigureAwait(false);

                Response.Headers["Cache-Control"] = "no-store";
                Response.Headers["X-JE-Poster-Tags-Status"] = result.Status.ToString().ToLowerInvariant();
                Response.Headers["X-JE-Poster-Tags-Artwork"] = "original";
                Response.Headers["X-JE-Poster-Tags-Master-Enabled"] = (JellyfinEnhanced.Instance?.Configuration?.NativePosterTagsEnabled == true) ? "true" : "false";
                Response.Headers["X-JE-Poster-Tags-User-Enabled"] = settings.NativeEnabled ? "true" : "false";
                Response.Headers["X-JE-Poster-Tags-Any-Group"] = settings.AnyGroupEnabled ? "true" : "false";
                Response.Headers["X-JE-Poster-Tags-Settings-Digest"] = settings.Digest;
                Response.Headers["X-JE-Poster-Tags-Look"] = lookSource;
                Response.Headers["X-JE-Poster-Tags-Spoiler-Stripped"] = result.SpoilerStripped ? "true" : "false";
                return File(result.Bytes ?? original, "image/jpeg");
            }
            catch (Exception ex) when (!HttpContext.RequestAborted.IsCancellationRequested)
            {
                _logger.Warning($"Native poster tags preview failed for {itemId}: {ex.Message}");
                return StatusCode(500, new { message = "Preview failed: " + ex.Message });
            }
        }

        [HttpGet("file-size/{userId}/{itemId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult GetFileSizeByItemId(Guid userId, Guid itemId, [FromQuery] string? mediaSourceId = null)
        {
            var authorizationResult = AuthorizeUserAccess(userId, out var user);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            var item = _libraryManager.GetItemById<BaseItem>(itemId, user);
            if (item is null)
            {
                return NotFound();
            }

            var stats = _itemStats.Compute(user, item, mediaSourceId);
            return Ok(new { success = true, size = stats.Size });
        }

        [HttpGet("watch-progress/{userId}/{itemId}")]
        [Authorize]
        [Produces("application/json")]
        public IActionResult GetWatchProgressByItemId(Guid userId, Guid itemId)
        {
            var authorizationResult = AuthorizeUserAccess(userId, out var user);
            if (authorizationResult != null)
            {
                return authorizationResult;
            }

            var item = _libraryManager.GetItemById<BaseItem>(itemId, user);
            if (item is null)
            {
                return NotFound();
            }

            var stats = _itemStats.Compute(user, item, null);
            return Ok(new { success = true, progress = stats.Progress, totalPlaybackTicks = stats.TotalPlaybackTicks, totalRuntimeTicks = stats.TotalRuntimeTicks });
        }

        [HttpGet("jellyseerr/issue")]
        [Authorize]
        public Task<IActionResult> GetJellyseerrIssues(
            [FromQuery] int? mediaId,
            [FromQuery] int take = 20,
            [FromQuery] int skip = 0,
            [FromQuery] string? filter = "all",
            [FromQuery] string? sort = "added")
        {
            take = Math.Clamp(take, 1, 200);
            skip = Math.Max(0, skip);

            var queryParts = new List<string>
            {
                $"take={take}",
                $"skip={skip}"
            };

            if (mediaId.HasValue && mediaId.Value > 0)
            {
                queryParts.Add($"mediaId={mediaId.Value}");
            }

            if (!string.IsNullOrWhiteSpace(filter))
            {
                queryParts.Add($"filter={Uri.EscapeDataString(filter)}");
            }

            if (!string.IsNullOrWhiteSpace(sort))
            {
                queryParts.Add($"sort={Uri.EscapeDataString(sort)}");
            }

            var queryString = string.Join("&", queryParts);
            var apiPath = string.IsNullOrWhiteSpace(queryString) ? "/api/v1/issue" : $"/api/v1/issue?{queryString}";

            return ProxyJellyseerrRequest(apiPath, HttpMethod.Get);
        }

        [HttpGet("jellyseerr/issue/{id}")]
        [Authorize]
        public async Task<IActionResult> GetJellyseerrIssueById(int id)
        {
            // V8-style guard. Seerr returns 500 for /issue/0 or /issue/-1.
            if (id <= 0)
            {
                return BadRequest(new
                {
                    error = true,
                    code = "invalid_issue_id",
                    message = "Issue id must be positive."
                });
            }
            var result = await ProxyJellyseerrRequest($"/api/v1/issue/{id}", HttpMethod.Get);
            if (result is ContentResult { Content: { } json } content) content.Content = await MarkWhetherCallerCanComment(json);
            return result;
        }

        // Adds canComment to an issue by Seerr's own rule for comments and status changes, for the Seerr account the
        // change would be sent as, so the page offers those only where Seerr will accept them.
        private async Task<string> MarkWhetherCallerCanComment(string json)
        {
            var userId = UserHelper.GetCurrentUserId(User)?.ToString();
            var user = userId == null ? null : await GetJellyseerrUser(userId);
            try
            {
                // System.Text.Json nodes keep every other value (timestamps included) as Seerr wrote it.
                if (System.Text.Json.Nodes.JsonNode.Parse(json) is not System.Text.Json.Nodes.JsonObject issue) return json;
                bool Has(JellyseerrPermission permission) => user != null && JellyseerrPermissionHelper.HasAnyPermission(user.Permissions, permission);
                issue["canComment"] = Has(JellyseerrPermission.ADMIN | JellyseerrPermission.MANAGE_ISSUES)
                    || (Has(JellyseerrPermission.CREATE_ISSUES) && issue["createdBy"] is System.Text.Json.Nodes.JsonObject reporter
                        && reporter["id"] is System.Text.Json.Nodes.JsonValue reporterId && reporterId.TryGetValue(out int id) && id == user!.Id);
                return issue.ToJsonString();
            }
            catch (JsonException)
            {
                return json;
            }
        }

        [HttpPost("jellyseerr/issue")]
        [Authorize]
        public async Task<IActionResult> ReportJellyseerrIssue([FromBody] JsonElement issueBody)
        {
            return await ProxyJellyseerrRequest("/api/v1/issue", HttpMethod.Post, issueBody.ToString());
        }

        [HttpPost("jellyseerr/issue/{id}/comment")]
        [Authorize]
        public async Task<IActionResult> ReplyToJellyseerrIssue(int id, [FromBody] JsonElement commentBody)
        {
            var message = commentBody.ValueKind == JsonValueKind.Object
                && commentBody.TryGetProperty("message", out var text) && text.ValueKind == JsonValueKind.String
                ? text.GetString()?.Trim() : null;
            if (id <= 0 || string.IsNullOrEmpty(message))
            {
                return BadRequest(new { error = true, code = "invalid_issue_comment", message = "A positive issue id and a message are required." });
            }

            return await ChangeJellyseerrIssue(id, "comment", JsonSerializer.Serialize(new { message }));
        }

        [HttpPost("jellyseerr/issue/{id}/status")]
        [Authorize]
        public async Task<IActionResult> SetJellyseerrIssueStatus(int id, [FromBody] JsonElement statusBody)
        {
            // Closing and reopening is for administrators, although Seerr would also let the reporter.
            if (!IsAdminUser()) return Forbid();

            var status = statusBody.ValueKind == JsonValueKind.Object
                && statusBody.TryGetProperty("status", out var text) && text.ValueKind == JsonValueKind.String
                ? text.GetString() : null;
            // The value becomes part of the Seerr path, so only the two Seerr knows are accepted.
            if (id <= 0 || (status != "open" && status != "resolved"))
            {
                return BadRequest(new { error = true, code = "invalid_issue_status", message = "A positive issue id and a status of open or resolved are required." });
            }

            return await ChangeJellyseerrIssue(id, status, null);
        }

        private async Task<IActionResult> ChangeJellyseerrIssue(int id, string action, string? content)
        {
            // Only an issue the caller may read can be changed: this applies the viewing permission and the parental limit.
            var issue = await GetJellyseerrIssueById(id);
            if (issue is not ContentResult) return issue;

            // Seerr has the last word on who may (the reporter, or anyone who manages issues). Its reply carries the
            // whole issue, which has not passed the filters a read does, so only success goes back.
            var posted = await ProxyJellyseerrRequest($"/api/v1/issue/{id}/{action}", HttpMethod.Post, content);
            if (posted is ContentResult) return Ok(new { success = true });
            // Seerr answers 401 to someone who may not change this issue. The read above just worked, so neither
            // the plugin's key nor the caller's sign-in is at fault.
            return posted is ObjectResult { StatusCode: 401 }
                ? StatusCode(403, new { error = true, code = "no_issue_permission", message = "You do not have permission to change this issue in Seerr." })
                : posted;
        }

        [HttpPost("UploadBrandingImage")]
        [Authorize]
        public async Task<IActionResult> UploadBrandingImage()
        {
            if (!IsAdminUser())
            {
                return Forbid();
            }

            try
            {
                if (Request.Form.Files.Count == 0)
                    return BadRequest("No file uploaded");

                var uploadedFile = Request.Form.Files[0];

                // Get fileName from form data
                string? fileName = Request.Form["fileName"].FirstOrDefault();
                if (string.IsNullOrWhiteSpace(fileName))
                {
                    return BadRequest("fileName parameter is required in form data");
                }

                if (!TryResolveBrandingFilePath(fileName, out var normalizedFileName, out var filePath))
                {
                    return BadRequest($"fileName must be one of: {string.Join(", ", BrandingFileNames)}");
                }

                // Validate file type - accept only image files
                if (!uploadedFile.ContentType.StartsWith("image/", StringComparison.OrdinalIgnoreCase))
                    return BadRequest("Only image files are allowed");

                if (string.Equals(normalizedFileName, ElsewhereBrandingIconFileName, StringComparison.OrdinalIgnoreCase)
                    && !ElsewhereIconContentTypes.Contains(uploadedFile.ContentType))
                    return BadRequest("The Elsewhere icon must be a PNG, JPEG, GIF, WebP or SVG image");

                // The Elsewhere icon is served by its content, so only store bytes that
                // are recognisably one of those formats; anything else would be served
                // with the wrong type and never display.
                if (string.Equals(normalizedFileName, ElsewhereBrandingIconFileName, StringComparison.OrdinalIgnoreCase))
                {
                    string? sniffed;
                    using (var head = uploadedFile.OpenReadStream())
                    {
                        sniffed = SniffImageContentType(head);
                    }

                    if (sniffed == null)
                        return BadRequest("The Elsewhere icon file isn't a readable PNG, JPEG, GIF, WebP or SVG image (an SVG must be UTF-8 and have its <svg> tag in the first 64 KB)");
                }

                const long maxFileSize = 10 * 1024 * 1024; // 10MB
                if (uploadedFile.Length > maxFileSize)
                    return BadRequest($"File too large (max 10MB)");

                // Get branding directory from central location
                var brandingDir = JellyfinEnhanced.BrandingDirectory;
                if (string.IsNullOrWhiteSpace(brandingDir))
                    return StatusCode(500, "Could not determine branding directory");

                Directory.CreateDirectory(brandingDir);

                // Save file
                using (var stream = new FileStream(filePath, FileMode.Create, FileAccess.Write))
                {
                    await uploadedFile.CopyToAsync(stream);
                }

                _logger.Info($"Successfully uploaded branding image: {normalizedFileName} ({uploadedFile.Length} bytes) to {brandingDir}");
                return Ok("File uploaded successfully");
            }
            catch (UnauthorizedAccessException ex)
            {
                _logger.Error($"Permission denied when uploading branding image: {ex.Message}");
                return StatusCode(403, "Permission denied when uploading branding image.");
            }
            catch (Exception ex)
            {
                _logger.Error($"Error uploading branding image: {ex.Message}");
                return StatusCode(500, "An error occurred while uploading the branding image.");
            }
        }

        /// <summary>
        /// Which of the fixed branding slots have a custom image uploaded, in one request.
        /// </summary>
        [HttpGet("BrandingStatus")]
        [Authorize]
        public IActionResult GetBrandingStatus()
        {
            var brandingDir = JellyfinEnhanced.BrandingDirectory;
            var status = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
            foreach (var name in BrandingFileNames)
            {
                status[name] = !string.IsNullOrWhiteSpace(brandingDir)
                    && System.IO.File.Exists(Path.Combine(brandingDir, name));
            }

            return Ok(status);
        }

        [HttpGet("BrandingImage")]
        [Authorize]
        public IActionResult GetBrandingImage([FromQuery] string? fileName)
        {
            if (string.IsNullOrWhiteSpace(fileName))
            {
                return BadRequest("fileName query parameter is required");
            }

            if (!TryResolveBrandingFilePath(fileName, out _, out var filePath))
            {
                return BadRequest($"fileName must be one of: {string.Join(", ", BrandingFileNames)}");
            }

            if (!System.IO.File.Exists(filePath))
                return NotFound();

            string? contentType = null;
            if (filePath.EndsWith(ElsewhereBrandingIconFileName, StringComparison.OrdinalIgnoreCase))
            {
                if (!TrySniffImageFile(filePath, out contentType))
                {
                    return NotFound();
                }

                SetUploadedImageSandboxHeaders();
            }

            if (contentType == null && !new FileExtensionContentTypeProvider().TryGetContentType(filePath, out contentType))
            {
                contentType = "application/octet-stream";
            }

            return PhysicalFile(filePath, contentType);
        }

        /// <summary>
        /// The uploaded Elsewhere custom branding icon, for every viewer's
        /// <c>&lt;img&gt;</c>. Anonymous because an image tag can't send Jellyfin's
        /// auth header; it exposes nothing beyond what the stock branding images
        /// (served publicly by BrandingAssetStartupFilter) already do.
        /// </summary>
        [HttpGet("ElsewhereBrandingIcon")]
        [AllowAnonymous]
        public IActionResult GetElsewhereBrandingIcon()
        {
            if (!TryResolveBrandingFilePath(ElsewhereBrandingIconFileName, out _, out var filePath)
                || !System.IO.File.Exists(filePath)
                || !TrySniffImageFile(filePath, out var contentType))
            {
                return NotFound();
            }

            SetUploadedImageSandboxHeaders();
            // Clients add ?v=<upload time>, so a re-upload gets a new URL.
            Response.Headers["Cache-Control"] = "public, max-age=86400";
            return PhysicalFile(filePath, contentType ?? "image/png");
        }

        /// <summary>
        /// Headers for serving an admin-uploaded image that may be an SVG: it must never
        /// run script or load anything if its URL is opened directly.
        /// </summary>
        private void SetUploadedImageSandboxHeaders()
        {
            Response.Headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";
            Response.Headers["X-Content-Type-Options"] = "nosniff";
        }

        /// <summary>
        /// Sniffs a stored image's type. Returns false when the file vanished or can't be
        /// read (e.g. deleted mid-request); <paramref name="contentType"/> is null when
        /// the content isn't recognised.
        /// </summary>
        private static bool TrySniffImageFile(string filePath, out string? contentType)
        {
            contentType = null;
            try
            {
                using var stream = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
                contentType = SniffImageContentType(stream);
                return true;
            }
            catch (IOException)
            {
                return false;
            }
            catch (UnauthorizedAccessException)
            {
                return false;
            }
        }

        /// <summary>
        /// Changes whenever the Elsewhere branding icon is uploaded or deleted: the
        /// file's last-write ticks and size, or an empty string when no icon is uploaded.
        /// </summary>
        private static string GetElsewhereBrandingIconVersion()
        {
            try
            {
                var brandingDir = JellyfinEnhanced.BrandingDirectory;
                if (string.IsNullOrWhiteSpace(brandingDir))
                {
                    return string.Empty;
                }

                var info = new FileInfo(Path.Combine(brandingDir, ElsewhereBrandingIconFileName));
                // Size as well as time, so a replacement on a coarse-mtime filesystem
                // (or restored with its old mtime) still gets a new URL.
                return info.Exists && info.Length > 0
                    ? string.Create(System.Globalization.CultureInfo.InvariantCulture, $"{info.LastWriteTimeUtc.Ticks}-{info.Length}")
                    : string.Empty;
            }
            catch (Exception)
            {
                return string.Empty;
            }
        }

        /// <summary>
        /// Identifies an image by its first bytes (PNG, JPEG, GIF, WebP or UTF-8 SVG), so a
        /// file stored under a fixed name is served with its real type. Upload uses the
        /// same window, so every stored Elsewhere icon is recognised when served.
        /// Returns null when the content isn't recognised.
        /// </summary>
        private static string? SniffImageContentType(Stream stream)
        {
            // SVGs can open with an XML prolog, comments, metadata or a DOCTYPE before <svg.
            var head = new byte[64 * 1024];
            var read = 0;
            int n;
            while (read < head.Length && (n = stream.Read(head, read, head.Length - read)) > 0)
            {
                read += n;
            }

            if (read >= 8 && head[0] == 0x89 && head[1] == 0x50 && head[2] == 0x4E && head[3] == 0x47) return "image/png";
            if (read >= 3 && head[0] == 0xFF && head[1] == 0xD8 && head[2] == 0xFF) return "image/jpeg";
            if (read >= 6 && head[0] == 0x47 && head[1] == 0x49 && head[2] == 0x46 && head[3] == 0x38) return "image/gif";
            if (read >= 12 && head[0] == 0x52 && head[1] == 0x49 && head[2] == 0x46 && head[3] == 0x46
                && head[8] == 0x57 && head[9] == 0x45 && head[10] == 0x42 && head[11] == 0x50) return "image/webp";
            var text = Encoding.UTF8.GetString(head, 0, read);
            if (text.Contains("<svg", StringComparison.OrdinalIgnoreCase)) return "image/svg+xml";
            return null;
        }

        [HttpPost("DeleteBrandingImage")]
        [Authorize]
        public IActionResult DeleteBrandingImage()
        {
            if (!IsAdminUser())
            {
                return Forbid();
            }

            try
            {
                string? fileName = Request.Form["fileName"].FirstOrDefault();
                if (string.IsNullOrWhiteSpace(fileName))
                {
                    return BadRequest("fileName parameter is required in form data");
                }

                if (!TryResolveBrandingFilePath(fileName, out var normalizedFileName, out var filePath))
                {
                    return BadRequest($"fileName must be one of: {string.Join(", ", BrandingFileNames)}");
                }

                var brandingDir = JellyfinEnhanced.BrandingDirectory;
                if (string.IsNullOrWhiteSpace(brandingDir))
                    return StatusCode(500, "Could not determine branding directory");

                if (!System.IO.File.Exists(filePath))
                    return NotFound("File not found");

                System.IO.File.Delete(filePath);
                _logger.Info($"Deleted branding image: {normalizedFileName} from {brandingDir}");
                return Ok("File deleted successfully");
            }
            catch (UnauthorizedAccessException ex)
            {
                _logger.Error($"Permission denied when deleting branding image: {ex.Message}");
                return StatusCode(403, "Permission denied when deleting branding image.");
            }
            catch (Exception ex)
            {
                _logger.Error($"Error deleting branding image: {ex.Message}");
                return StatusCode(500, "An error occurred while deleting the branding image.");
            }
        }

        // ==================== Arr Links ====================

        [HttpGet("arr/validate/sonarr")]
        [Authorize]
        public async Task<IActionResult> ValidateSonarr([FromQuery] string url, [FromHeader(Name = "X-Arr-ApiKey")] string apiKey)
        {
            return await ValidateArrService("Sonarr", url, apiKey);
        }

        [HttpGet("arr/validate/radarr")]
        [Authorize]
        public async Task<IActionResult> ValidateRadarr([FromQuery] string url, [FromHeader(Name = "X-Arr-ApiKey")] string apiKey)
        {
            return await ValidateArrService("Radarr", url, apiKey);
        }

        private async Task<IActionResult> ValidateArrService(string serviceName, string url, string apiKey)
        {
            if (!IsAdminUser())
                return Forbid();

            if (string.IsNullOrWhiteSpace(url) || string.IsNullOrWhiteSpace(apiKey))
                return BadRequest(new { ok = false, message = $"Missing {serviceName} URL or API key" });

            if (!IsAllowedUrl(url))
                return BadRequest(new { ok = false, message = "Invalid URL" });

            var http = Helpers.Jellyseerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
            http.DefaultRequestHeaders.Clear();
            http.DefaultRequestHeaders.Add("X-Api-Key", apiKey);
            http.Timeout = TimeSpan.FromSeconds(10);

            try
            {
                using var resp = await http.GetAsync($"{url.TrimEnd('/')}/api/v3/system/status");
                if (resp.IsSuccessStatusCode)
                    return Ok(new { ok = true });

                if (resp.StatusCode == System.Net.HttpStatusCode.Unauthorized ||
                    resp.StatusCode == System.Net.HttpStatusCode.Forbidden)
                    return StatusCode(401, new { ok = false, message = $"API key is invalid or unauthorized for {serviceName}" });

                return StatusCode((int)resp.StatusCode, new { ok = false, message = $"{serviceName} returned an error (status {(int)resp.StatusCode})" });
            }
            catch (TaskCanceledException)
            {
                return StatusCode(504, new { ok = false, message = $"Connection to {serviceName} timed out. Check the URL is correct." });
            }
            catch (Exception ex)
            {
                _logger.Warning($"{serviceName} validate failed for {url}: {ex.Message}");
                return StatusCode(502, new { ok = false, message = $"Could not reach {serviceName}. Check the URL is correct and the server is running." });
            }
        }

        [HttpGet("arr/identify-url")]
        [Authorize]
        public async Task<IActionResult> IdentifyUrl([FromQuery] string url)
        {
            if (!IsAdminUser())
                return Forbid();

            if (string.IsNullOrWhiteSpace(url))
                return BadRequest(new { reachable = false, service = "unknown" });

            if (!IsAllowedUrl(url))
                return BadRequest(new { reachable = false, service = "unknown" });

            var http = Helpers.Jellyseerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
            http.Timeout = TimeSpan.FromSeconds(5);
            var cleanUrl = url.TrimEnd('/');

            // Try Sonarr/Radarr (/api/v3/system/status)
            try
            {
                using var resp = await http.GetAsync($"{cleanUrl}/api/v3/system/status");
                if (resp.IsSuccessStatusCode)
                {
                    var ct = resp.Content.Headers.ContentType?.MediaType ?? "";
                    if (ct.Contains("json"))
                    {
                        var json = await resp.Content.ReadAsStringAsync();
                        if (json.Contains("appName", StringComparison.Ordinal))
                        {
                            if (json.Contains("Sonarr", StringComparison.OrdinalIgnoreCase))
                                return Ok(new { reachable = true, service = "Sonarr" });
                            if (json.Contains("Radarr", StringComparison.OrdinalIgnoreCase))
                                return Ok(new { reachable = true, service = "Radarr" });
                        }
                    }
                }
                else if (resp.StatusCode == System.Net.HttpStatusCode.Unauthorized ||
                         resp.StatusCode == System.Net.HttpStatusCode.Forbidden)
                {
                    var contentType = resp.Content.Headers.ContentType?.MediaType ?? "";
                    if (contentType.Contains("json"))
                        return Ok(new { reachable = true, service = "arr" });
                }
            }
            catch (HttpRequestException) { /* continue to next service probe */ }
            catch (TaskCanceledException) { /* continue to next service probe */ }

            // Try Jellyfin (/System/Info/Public — public endpoint, returns JSON)
            try
            {
                using var resp = await http.GetAsync($"{cleanUrl}/System/Info/Public");
                if (resp.IsSuccessStatusCode)
                {
                    var ct = resp.Content.Headers.ContentType?.MediaType ?? "";
                    if (ct.Contains("json"))
                    {
                        var body = await resp.Content.ReadAsStringAsync();
                        if (body.Contains("ServerName", StringComparison.OrdinalIgnoreCase))
                            return Ok(new { reachable = true, service = "Jellyfin" });
                    }
                }
            }
            catch (HttpRequestException) { /* continue to next service probe */ }
            catch (TaskCanceledException) { /* continue to next service probe */ }

            // Try Jellyseerr (/api/v1/status — returns JSON)
            try
            {
                using var resp = await http.GetAsync($"{cleanUrl}/api/v1/status");
                if (resp.IsSuccessStatusCode)
                {
                    var ct = resp.Content.Headers.ContentType?.MediaType ?? "";
                    if (ct.Contains("json"))
                        return Ok(new { reachable = true, service = "Seerr" });
                }
            }
            catch (HttpRequestException) { /* continue to next service probe */ }
            catch (TaskCanceledException) { /* continue to next service probe */ }

            // Try generic reachability — also check HTML title for service name
            try
            {
                using var resp = await http.GetAsync(cleanUrl, HttpCompletionOption.ResponseHeadersRead);
                if (resp.IsSuccessStatusCode)
                {
                    // Only read first 64KB — title tag is near the top of the HTML
                    var buffer = new byte[65536];
                    using var stream = await resp.Content.ReadAsStreamAsync();
                    var bytesRead = await stream.ReadAsync(buffer, 0, buffer.Length);
                    var body = System.Text.Encoding.UTF8.GetString(buffer, 0, bytesRead);
                    // Check <title> tag for known service names (SPA root pages)
                    var titleMatch = System.Text.RegularExpressions.Regex.Match(
                        body, @"<title[^>]*>([^<]*)</title>", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
                    if (titleMatch.Success)
                    {
                        var title = titleMatch.Groups[1].Value;
                        if (title.Contains("Sonarr", StringComparison.OrdinalIgnoreCase))
                            return Ok(new { reachable = true, service = "Sonarr" });
                        if (title.Contains("Radarr", StringComparison.OrdinalIgnoreCase))
                            return Ok(new { reachable = true, service = "Radarr" });
                        if (title.Contains("Bazarr", StringComparison.OrdinalIgnoreCase))
                            return Ok(new { reachable = true, service = "Bazarr" });
                        if (title.Contains("Jellyseerr", StringComparison.OrdinalIgnoreCase)
                            || title.Contains("Overseerr", StringComparison.OrdinalIgnoreCase))
                            return Ok(new { reachable = true, service = "Seerr" });
                        if (title.Contains("Jellyfin", StringComparison.OrdinalIgnoreCase))
                            return Ok(new { reachable = true, service = "Jellyfin" });
                    }
                }
                return Ok(new { reachable = true, service = "unknown" });
            }
            catch (HttpRequestException)
            {
                return Ok(new { reachable = false, service = "unknown" });
            }
            catch (TaskCanceledException)
            {
                return Ok(new { reachable = false, service = "unknown" });
            }
        }

        [HttpGet("arr/series-slug")]
        [Authorize]
        public async Task<IActionResult> GetSeriesSlug([FromQuery] int tvdbId)
        {
            if (!IsAdminUser())
                return Forbid();

            if (tvdbId <= 0)
                return BadRequest(new { error = "tvdbId must be a positive integer" });

            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
                return StatusCode(500, new { error = "Plugin configuration not available" });

            WarnIfArrInstancesCorrupt(config);
            var instances = config.GetEnabledSonarrInstances();
            if (instances.Count == 0)
            {
                if (config.IsSonarrInstancesCorrupt())
                    return StatusCode(500, new { error = "Sonarr instance configuration is corrupt — see server logs" });
                return NotFound(new { error = "Sonarr is not configured" });
            }

            var outcome = await FetchSeriesInfoFromInstance(instances[0], tvdbId, HttpContext.RequestAborted);
            if (outcome.Error != null)
                return StatusCode(502, new { error = $"Sonarr fetch failed: {outcome.Error}" });
            if (outcome.Match == null)
                return NotFound(new { error = "Series not found in Sonarr" });

            // Legacy endpoint: extract titleSlug from the enriched response. Preserve the historical
            // contract — return 404 rather than 200+null if the upstream response lacks titleSlug.
            var titleSlug = (string?)((dynamic)outcome.Match).titleSlug;
            if (string.IsNullOrEmpty(titleSlug))
                return NotFound(new { error = "Series not found in Sonarr" });
            return Ok(new { titleSlug });
        }

        [HttpGet("arr/series-slugs")]
        [Authorize]
        public async Task<IActionResult> GetSeriesSlugs([FromQuery] int tvdbId)
        {
            if (!IsAdminUser())
                return Forbid();

            if (tvdbId <= 0)
                return BadRequest(new { error = "tvdbId must be a positive integer" });

            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
                return StatusCode(500, new { error = "Plugin configuration not available" });

            WarnIfArrInstancesCorrupt(config);
            var instances = config.GetEnabledSonarrInstances();
            if (instances.Count == 0)
                return Ok(BuildNoArrInstancesResult("Sonarr", config.IsSonarrInstancesCorrupt(), config.GetSonarrInstances().Count > 0));

            var ct = HttpContext.RequestAborted;
            var outcomes = await Task.WhenAll(instances.Select(i => FetchSeriesInfoFromInstance(i, tvdbId, ct)));
            return Ok(BuildArrLookupResult(instances, outcomes));
        }

        /// <summary>
        /// Response for <c>arr/series-slugs</c> / <c>arr/movie-instances</c> (and each entry of
        /// <c>arr/links</c>) when no instance of that kind is enabled. Distinguishes "config corrupt"
        /// and "admin disabled everything" from "never configured" so the frontend can toast the
        /// right message instead of silently showing no links.
        /// </summary>
        private static object BuildNoArrInstancesResult(string serviceName, bool corrupt, bool anyConfigured)
        {
            var errList = new List<object>();
            if (corrupt)
                errList.Add(new { instanceName = serviceName, reason = "config corrupt — see server logs" });
            else if (anyConfigured)
                errList.Add(new { instanceName = serviceName, reason = $"all {serviceName} instances are disabled" });
            return new { matches = Array.Empty<object>(), errors = errList };
        }

        /// <summary>
        /// Folds per-instance lookup outcomes (same order as <paramref name="instances"/>) into
        /// the <c>{ matches, errors }</c> shape shared by the single and batch arr link endpoints.
        /// </summary>
        private static object BuildArrLookupResult(IReadOnlyList<ArrInstance> instances, IReadOnlyList<ArrFetchOutcome> outcomes)
        {
            var matches = new List<object>();
            var errors = new List<object>();
            for (int i = 0; i < outcomes.Count; i++)
            {
                if (outcomes[i].Match != null) matches.Add(outcomes[i].Match!);
                if (outcomes[i].Error != null)
                    errors.Add(new { instanceName = instances[i].Name, reason = outcomes[i].Error });
            }

            return new { matches, errors };
        }

        // Batch arr link lookup limits. The Requests page shows 20 cards, so 100 leaves room for
        // other callers while bounding the upstream fan-out of a single request.
        private const int ArrLinksBatchMaxIds = 100;

        // Upstream calls in flight per Radarr/Sonarr instance, shared by every concurrent
        // arr/links request (the page sends a small visible-cards batch next to the rest).
        // 8 matches what the old per-card path reached: up to 8 browser requests through
        // JE's request pool, each querying every instance once. Lower values make a slow
        // instance (e.g. a 4K Radarr at ~1 s per lookup) take several rounds per page.
        private const int ArrLinksPerInstanceConcurrency = 8;

        // One gate per instance URL, process-wide, so parallel batches (two tabs, visible +
        // rest chunks) cannot multiply the load on an instance. Entries are tiny and keyed by
        // configured URLs, so the map stays as small as the instance list.
        private static readonly ConcurrentDictionary<string, SemaphoreSlim> _arrLinksInstanceGates =
            new(StringComparer.OrdinalIgnoreCase);

        /// <summary>
        /// Batch form of <c>arr/movie-instances</c> + <c>arr/series-slugs</c> for pages that
        /// show many items at once (the Requests page). Radarr/Sonarr v3 only filter
        /// <c>/movie</c> and <c>/series</c> by a single tmdbId/tvdbId (the unfiltered lists are
        /// whole-library dumps), so this still makes one upstream call per id and instance, but
        /// with bounded per-instance concurrency and a handful of browser requests per page.
        /// Each value is exactly what the matching single endpoint returns for that id.
        /// </summary>
        /// <param name="tmdbIds">Comma-separated positive TMDB movie ids (Radarr).</param>
        /// <param name="tvdbIds">Comma-separated positive TVDB series ids (Sonarr).</param>
        [HttpGet("arr/links")]
        [Authorize]
        public async Task<IActionResult> GetArrLinks([FromQuery] string? tmdbIds, [FromQuery] string? tvdbIds)
        {
            if (!IsAdminUser())
                return Forbid();

            var movieIds = ParsePositiveIdList(tmdbIds);
            var seriesIds = ParsePositiveIdList(tvdbIds);
            if (movieIds.Count + seriesIds.Count == 0)
                return BadRequest(new { error = "tmdbIds or tvdbIds must contain at least one positive integer" });
            if (movieIds.Count + seriesIds.Count > ArrLinksBatchMaxIds)
                return BadRequest(new { error = $"At most {ArrLinksBatchMaxIds} ids per request" });

            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
                return StatusCode(500, new { error = "Plugin configuration not available" });

            WarnIfArrInstancesCorrupt(config);
            var ct = HttpContext.RequestAborted;

            var moviesTask = LookupArrLinksBatchAsync(
                movieIds,
                movieIds.Count > 0 ? config.GetEnabledRadarrInstances() : new List<ArrInstance>(),
                () => BuildNoArrInstancesResult("Radarr", config.IsRadarrInstancesCorrupt(), config.GetRadarrInstances().Count > 0),
                FetchMovieInfoFromInstance,
                ct);
            var seriesTask = LookupArrLinksBatchAsync(
                seriesIds,
                seriesIds.Count > 0 ? config.GetEnabledSonarrInstances() : new List<ArrInstance>(),
                () => BuildNoArrInstancesResult("Sonarr", config.IsSonarrInstancesCorrupt(), config.GetSonarrInstances().Count > 0),
                FetchSeriesInfoFromInstance,
                ct);
            try
            {
                await Task.WhenAll(moviesTask, seriesTask).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (HttpContext.RequestAborted.IsCancellationRequested)
            {
                // Browser went away (navigated off, aborted a superseded lookup) -
                // expected under normal use, not a failure worth logging.
                return StatusCode(499);
            }

            return Ok(new { movies = await moviesTask.ConfigureAwait(false), series = await seriesTask.ConfigureAwait(false) });
        }

        /// <summary>
        /// Parses a comma-separated id list: positive ints only, malformed entries ignored,
        /// duplicates removed (first-seen order kept).
        /// </summary>
        private static List<int> ParsePositiveIdList(string? raw)
        {
            if (string.IsNullOrWhiteSpace(raw)) return new List<int>();
            var seen = new HashSet<int>();
            return raw.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Select(part => int.TryParse(part, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var id) ? id : 0)
                .Where(id => id > 0 && seen.Add(id))
                .ToList();
        }

        /// <summary>
        /// Looks every id up on every instance with at most
        /// <see cref="ArrLinksPerInstanceConcurrency"/> calls in flight per instance (across all
        /// batch requests), and returns id → <c>{ matches, errors }</c>. Once an instance times
        /// out, fails at the network level or rejects the API key, its remaining lookups in this
        /// batch report the same error instead of waiting out the timeout once per id. Per-id
        /// HTTP errors (e.g. a 500 for one movie) are not generalised. FetchAndMapAsync makes a
        /// single attempt (no retry/backoff), so a failing instance costs one call per id.
        /// </summary>
        private static async Task<Dictionary<string, object>> LookupArrLinksBatchAsync(
            IReadOnlyList<int> ids,
            IReadOnlyList<ArrInstance> instances,
            Func<object> noInstancesResult,
            Func<ArrInstance, int, CancellationToken, Task<ArrFetchOutcome>> fetch,
            CancellationToken ct)
        {
            var result = new Dictionary<string, object>(ids.Count);
            if (ids.Count == 0) return result;

            if (instances.Count == 0)
            {
                var empty = noInstancesResult();
                foreach (var id in ids)
                    result[id.ToString(System.Globalization.CultureInfo.InvariantCulture)] = empty;
                return result;
            }

            var gates = instances
                .Select(i => _arrLinksInstanceGates.GetOrAdd(i.Url.Trim().TrimEnd('/'), _ => new SemaphoreSlim(ArrLinksPerInstanceConcurrency)))
                .ToArray();
            // Per-instance sticky failure (null = healthy); written by whichever lookup hits it first.
            var failed = new string?[instances.Count];

            async Task<ArrFetchOutcome> LookupOne(int instanceIndex, int id)
            {
                var gate = gates[instanceIndex];
                await gate.WaitAsync(ct).ConfigureAwait(false);
                try
                {
                    var sticky = Volatile.Read(ref failed[instanceIndex]);
                    if (sticky != null)
                        return new ArrFetchOutcome { Error = sticky };

                    var outcome = await fetch(instances[instanceIndex], id, ct).ConfigureAwait(false);
                    if (outcome.Error != null && IsInstanceWideArrError(outcome.Error))
                        Volatile.Write(ref failed[instanceIndex], outcome.Error);
                    return outcome;
                }
                finally
                {
                    gate.Release();
                }
            }

            var perId = ids
                .Select(id => Task.WhenAll(Enumerable.Range(0, instances.Count).Select(i => LookupOne(i, id))))
                .ToArray();
            var outcomes = await Task.WhenAll(perId).ConfigureAwait(false);

            for (int n = 0; n < ids.Count; n++)
                result[ids[n].ToString(System.Globalization.CultureInfo.InvariantCulture)] = BuildArrLookupResult(instances, outcomes[n]);
            return result;
        }

        // Errors from FetchAndMapAsync that describe the instance rather than the id looked up.
        private static bool IsInstanceWideArrError(string error)
            => error == "timeout"
                || error == "network error"
                || error == "URL rejected by SSRF guard"
                || error.StartsWith("authentication failed", StringComparison.Ordinal);

        private struct ArrFetchOutcome
        {
            public object? Match;
            public string? Error;
        }

        private async Task<(T Result, string? Error)> FetchAndMapAsync<T>(
            ArrInstance instance,
            string endpointPath,
            Func<dynamic?, T> mapper,
            T emptyResult,
            TimeSpan timeout,
            string contextLabel,
            CancellationToken ct,
            string authHeaderName = "X-Api-Key",
            bool quietNotFound = false)
        {
            if (!await IsAllowedUrlAsync(instance.Url, ct).ConfigureAwait(false))
                return (emptyResult, "URL rejected by SSRF guard");

            try
            {
                var url = instance.Url.TrimEnd('/');
                // Arr (Sonarr/Radarr) instances are commonly fronted by reverse proxies that
                // 301/302 between http↔https or trailing-slash variants. Use the default
                // factory client so redirects are followed — the Seerr-specific named client
                // (SeerrHttpHelper.NamedClient, AllowAutoRedirect=false) is only appropriate
                // for Seerr where a 302 to a login URL is a security signal, not a normal
                // canonicalization.
                // DefaultRequestHeaders mutations remain thread-unsafe for pooled instances,
                // so the API key continues to be set per-request via HttpRequestMessage below.
                var client = _httpClientFactory.CreateClient();
                client.Timeout = timeout;

                var request = new HttpRequestMessage(HttpMethod.Get, $"{url}{endpointPath}");
                request.Headers.TryAddWithoutValidation(authHeaderName, instance.ApiKey);
                var response = await client.SendAsync(request, ct);

                if (response.StatusCode == System.Net.HttpStatusCode.Unauthorized
                    || response.StatusCode == System.Net.HttpStatusCode.Forbidden)
                {
                    // Before the FetchAndMapAsync consolidation this path only surfaced via the
                    // response envelope, so a bad API key would leave no server-side trail. Log
                    // at Error to keep diagnosability on par with the exception branches below.
                    _logger.Error($"Authentication failed for {contextLabel} from {instance.Name}: HTTP {(int)response.StatusCode}");
                    return (emptyResult, $"authentication failed ({(int)response.StatusCode})");
                }

                if (!response.IsSuccessStatusCode)
                {
                    // quietNotFound: the caller probes for a newer route and falls back on 404.
                    if (!quietNotFound || response.StatusCode != System.Net.HttpStatusCode.NotFound)
                        _logger.Error($"Upstream error fetching {contextLabel} from {instance.Name}: HTTP {(int)response.StatusCode}");
                    return (emptyResult, $"HTTP {(int)response.StatusCode}");
                }

                var json = await response.Content.ReadAsStringAsync(ct);
                var data = Newtonsoft.Json.JsonConvert.DeserializeObject<dynamic>(json);
                return (mapper(data), null);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
            catch (HttpRequestException ex)
            {
                _logger.Error($"Network error fetching {contextLabel} from {instance.Name}: {ex.Message}");
                return (emptyResult, "network error");
            }
            catch (TaskCanceledException ex)
            {
                _logger.Error($"Timeout fetching {contextLabel} from {instance.Name}: {ex.Message}");
                return (emptyResult, "timeout");
            }
            catch (Newtonsoft.Json.JsonException ex)
            {
                _logger.Error($"Invalid JSON from {contextLabel} {instance.Name}: {ex.Message}");
                return (emptyResult, "invalid response");
            }
            catch (Exception ex)
            {
                _logger.Error($"Unexpected error fetching {contextLabel} from {instance.Name}: {ex.Message}");
                return (emptyResult, "internal error");
            }
        }

        private static dynamic? SingleItemOrNull(dynamic? data)
        {
            if (data is Newtonsoft.Json.Linq.JArray arr)
                return arr.Count > 0 ? arr[0] : null;
            return data;
        }

        private async Task<ArrFetchOutcome> FetchSeriesInfoFromInstance(ArrInstance instance, int tvdbId, CancellationToken ct)
        {
            var (match, error) = await FetchAndMapAsync<object?>(
                instance,
                $"/api/v3/series?tvdbId={tvdbId}",
                data =>
                {
                    var item = SingleItemOrNull(data);
                    if (item == null) return null;
                    var titleSlug = (string?)item.titleSlug;
                    // Treat empty/missing titleSlug as "no match" rather than returning a record
                    // that would render a broken `/series/null` link on the frontend. The legacy
                    // single-instance endpoint already had this guard; preserve it here.
                    if (string.IsNullOrEmpty(titleSlug)) return null;
                    return new
                    {
                        instanceName = instance.Name,
                        instanceUrl = instance.Url,
                        titleSlug,
                        urlMappings = instance.UrlMappings,
                        episodeFileCount = (int?)item.statistics?.episodeFileCount ?? 0,
                        episodeCount = (int?)item.statistics?.episodeCount ?? 0,
                        percentOfEpisodes = (double?)item.statistics?.percentOfEpisodes ?? 0,
                        sizeOnDisk = (long?)item.statistics?.sizeOnDisk ?? 0,
                        rootFolderPath = GetRootFolderFromPath((string?)item.path)
                    };
                },
                emptyResult: null,
                timeout: TimeSpan.FromSeconds(10),
                contextLabel: $"Sonarr series (TVDB {tvdbId})",
                ct: ct).ConfigureAwait(false);
            return new ArrFetchOutcome { Match = match, Error = error };
        }

        [HttpGet("arr/movie-instances")]
        [Authorize]
        public async Task<IActionResult> GetMovieInstances([FromQuery] int tmdbId)
        {
            if (!IsAdminUser())
                return Forbid();

            if (tmdbId <= 0)
                return BadRequest(new { error = "tmdbId must be a positive integer" });

            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
                return StatusCode(500, new { error = "Plugin configuration not available" });

            WarnIfArrInstancesCorrupt(config);
            var instances = config.GetEnabledRadarrInstances();
            if (instances.Count == 0)
                return Ok(BuildNoArrInstancesResult("Radarr", config.IsRadarrInstancesCorrupt(), config.GetRadarrInstances().Count > 0));

            var ct = HttpContext.RequestAborted;
            var outcomes = await Task.WhenAll(instances.Select(i => FetchMovieInfoFromInstance(i, tmdbId, ct)));
            return Ok(BuildArrLookupResult(instances, outcomes));
        }

        private async Task<ArrFetchOutcome> FetchMovieInfoFromInstance(ArrInstance instance, int tmdbId, CancellationToken ct)
        {
            var (match, error) = await FetchAndMapAsync<object?>(
                instance,
                $"/api/v3/movie?tmdbId={tmdbId}",
                data =>
                {
                    var item = SingleItemOrNull(data);
                    if (item == null) return null;
                    return new
                    {
                        instanceName = instance.Name,
                        instanceUrl = instance.Url,
                        urlMappings = instance.UrlMappings,
                        hasFile = (bool?)item.hasFile ?? false,
                        sizeOnDisk = (long?)item.sizeOnDisk ?? 0,
                        rootFolderPath = GetRootFolderFromPath((string?)item.path)
                    };
                },
                emptyResult: null,
                timeout: TimeSpan.FromSeconds(10),
                contextLabel: $"Radarr movie (TMDB {tmdbId})",
                ct: ct).ConfigureAwait(false);
            return new ArrFetchOutcome { Match = match, Error = error };
        }

        // ==================== Active Streams ====================

        [HttpGet("active-streams/sessions")]
        [Authorize]
        public IActionResult GetActiveSessions()
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.ActiveStreamsEnabled)
                return StatusCode(503, "Active Streams is not enabled.");

            // Non-admins need ActiveStreamsAllUsers or a place on the allow list
            if (!CanReadActiveSessions(config, IsAdminUser(), UserHelper.GetCurrentUserId(User) ?? Guid.Empty))
                return Forbid();

            try
            {
                return Ok(BuildActiveSessionList(IsAdminUser()));
            }
            catch (Exception ex)
            {
                _logger.Error($"Failed to get active sessions: {ex.Message}");
                return StatusCode(500, "Failed to retrieve sessions.");
            }
        }

        /// <summary>
        /// Whether the caller may read the active-streams session list: the feature
        /// is on and the caller is an admin, ActiveStreamsAllUsers is set, or the caller
        /// is on TrustedUsers. The same gate GetActiveSessions applies,
        /// for the bootstrap payload.
        /// </summary>
        private static bool CanReadActiveSessions(Configuration.PluginConfiguration config, bool isAdmin, Guid userId)
            => config.ActiveStreamsEnabled
               && (isAdmin || config.ActiveStreamsAllUsers || config.IsTrustedUser(userId));

        /// <summary>
        /// The now-playing sessions as GET active-streams/sessions returns them
        /// (client IPs only for admins). Callers apply the access gate first.
        /// </summary>
        private List<object> BuildActiveSessionList(bool isAdmin)
        {
            var sessions = _sessionManager.Sessions
                .Where(s => s.NowPlayingItem != null)
                .Select(s => new
                {
                    UserId = s.UserId,
                    UserName = s.UserName,
                    UserHasPrimaryImage = s.UserPrimaryImageTag != null,
                    Client = s.Client,
                    DeviceName = s.DeviceName,
                    // IP only for admins
                    RemoteEndPoint = isAdmin ? s.RemoteEndPoint : null,
                    LastActivityDate = s.LastActivityDate,
                    NowPlayingItem = s.NowPlayingItem == null ? null : new
                    {
                        Id = s.NowPlayingItem.Id.ToString("N"),
                        Type = s.NowPlayingItem.Type.ToString(),
                        s.NowPlayingItem.Name,
                        s.NowPlayingItem.SeriesName,
                        s.NowPlayingItem.RunTimeTicks,
                        s.NowPlayingItem.ProductionYear,
                        ParentIndexNumber = s.NowPlayingItem.ParentIndexNumber,
                        IndexNumber = s.NowPlayingItem.IndexNumber,
                        ImageTags = s.NowPlayingItem.ImageTags != null
                            ? s.NowPlayingItem.ImageTags.ToDictionary(kv => kv.Key.ToString(), kv => kv.Value)
                            : null,
                        SeriesId = s.NowPlayingItem.SeriesId?.ToString("N"),
                        SeriesPrimaryImageTag = s.NowPlayingItem.SeriesPrimaryImageTag,
                        // Materialized here (not during serialization) so a failure
                    // surfaces to the caller's try/catch.
                    MediaStreams = s.NowPlayingItem.MediaStreams?.Select(ms => new
                        {
                            ms.Type,
                            ms.Codec,
                            ms.BitRate
                        }).ToList()
                    },
                    PlayState = s.PlayState == null ? null : new
                    {
                        s.PlayState.IsPaused,
                        s.PlayState.PositionTicks,
                        s.PlayState.PlayMethod
                    },
                    TranscodingInfo = s.TranscodingInfo == null ? null : new
                    {
                        s.TranscodingInfo.IsVideoDirect,
                        s.TranscodingInfo.VideoCodec,
                        s.TranscodingInfo.AudioCodec,
                        s.TranscodingInfo.Bitrate,
                        s.TranscodingInfo.TranscodeReasons,
                        s.TranscodingInfo.CompletionPercentage,
                        s.TranscodingInfo.Width,
                        s.TranscodingInfo.Height,
                        s.TranscodingInfo.Framerate
                    }
                });

            return sessions.ToList<object>();
        }

        [HttpPost("active-streams/broadcast")]
        [Authorize]
        public async Task<IActionResult> BroadcastMessage([FromBody] BroadcastMessageRequest request)
        {
            if (!IsAdminUser())
                return Forbid();

            if (request == null || string.IsNullOrWhiteSpace(request.Text))
                return BadRequest("Message text is required.");

            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.ActiveStreamsEnabled)
                return StatusCode(503, "Active Streams is not enabled.");

            var sent = 0;
            var skipped = 0;
            var errors = new List<string>();

            // Use the current session as the controlling session (admin's own session)
            var controllingSessionId = string.Empty;
            try
            {
                var adminSession = _sessionManager.Sessions
                    .FirstOrDefault(s => s.UserId == GetCurrentUserId());
                controllingSessionId = adminSession?.Id ?? string.Empty;
            }
            catch { /* non-fatal — empty string is accepted */ }

            var command = new MediaBrowser.Model.Session.MessageCommand
            {
                Header = request.Header,
                Text = request.Text,
                TimeoutMs = request.TimeoutMs
            };

            foreach (var session in _sessionManager.Sessions)
            {
                // Skip sessions with no real user
                if (string.IsNullOrWhiteSpace(session.UserName) ||
                    string.Equals(session.UserName, "Unknown", StringComparison.OrdinalIgnoreCase))
                {
                    skipped++;
                    continue;
                }

                try
                {
                    await _sessionManager.SendMessageCommand(
                        controllingSessionId,
                        session.Id,
                        command,
                        CancellationToken.None).ConfigureAwait(false);
                    sent++;
                }
                catch (Exception ex)
                {
                    _logger.Warning($"Broadcast: failed to send to session {session.Id} ({session.UserName}): {ex.Message}");
                    errors.Add($"{session.UserName}: {ex.Message}");
                    skipped++;
                }
            }

            return Ok(new { sent, skipped, errors });
        }

        private Guid GetCurrentUserId()
        {
            var claim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)
                     ?? User.FindFirst("sub")
                     ?? User.FindFirst("Sid");
            if (claim != null && Guid.TryParse(claim.Value, out var id))
                return id;
            return Guid.Empty;
        }

        private string ResolveUserDisplay(string userId)
        {
            try
            {
                // Accept both dashed and dashless GUIDs
                if (Guid.TryParse(userId, out var guid) ||
                    Guid.TryParseExact(userId, "N", out guid))
                {
                    var user = _requestUsers.Get(guid);
                    if (user != null)
                        return FormatUserDisplay(user, userId);
                }
            }
            catch { /* non-fatal */ }
            return userId;
        }

        // The log name for a user already read, in the same form as ResolveUserDisplay.
        // Code that runs after the request (the auto-on-request task) formats the user
        // it just read with this, not through the request's lookups.
        private static string FormatUserDisplay(Jellyfin.Database.Implementations.Entities.User user, string userId)
            => $"{user.Username} ({userId})";

        // Dedup tracker for high-frequency polling log lines.
        // Key = (userId, apiPath), Value = (last logged message, count since last log, last log time)
        private static readonly System.Collections.Concurrent.ConcurrentDictionary<string, (string LastMsg, int Count, DateTime LastLogged)>
            _pollLogDedup = new();
        private static readonly TimeSpan _pollLogInterval = TimeSpan.FromMinutes(5);

        // Tag-cache + tag-data both load the user's spoiler state. Strict-read so
        // corruption is detected (rate-limited warn), then fall back to null so the
        // strip silently no-ops rather than 503-ing the unrelated tag-cache request —
        // the user's own /spoiler-blur/series endpoint will 503 next call. See
        // IsMovieInSpoilerScope for scope semantics (direct or via opted-in BoxSet).

        private UserSpoilerBlur? LoadSpoilerStateForTagStrip(Guid userId)
        {
            // Titles just added count as guarded until their guards are written; read before the state, as
            // SpoilerUserResolver.LoadUserState does.
            var arriving = Services.SpoilerLibraryAddAutoEnabler.ArrivingTitles(_libraryManager);
            var state = ReadSpoilerStateForTagStrip(userId);
            return arriving.Count == 0 ? state : Services.SpoilerLibraryAddAutoEnabler.WithArriving(state ?? new UserSpoilerBlur(), arriving);
        }

        private UserSpoilerBlur? ReadSpoilerStateForTagStrip(Guid userId)
        {
            var userKey = userId.ToString("N");
            var fileName = Services.SpoilerBlurImageFilter.SpoilerBlurFileName;
            if (!_userConfigurationManager.UserConfigurationExists(userKey, fileName))
            {
                return null;
            }
            try
            {
                return _userConfigurationManager.GetUserConfigurationStrict<UserSpoilerBlur>(userKey, fileName);
            }
            catch (InvalidDataException ex)
            {
                _spoilerResolver.WarnRateLimited(
                    "tagstrip-corrupt:" + userKey,
                    $"Spoiler Guard tag-strip: spoilerblur.json corrupt for {ResolveUserDisplay(userKey)} (backed up): {ex.Message}");
                Services.SpoilerUserResolver.RecordCorruption(userKey, ResolveUserDisplay(userKey), ex.Message);
                return null;
            }
            catch (Newtonsoft.Json.JsonException ex)
            {
                _spoilerResolver.WarnRateLimited(
                    "tagstrip-corrupt:" + userKey,
                    $"Spoiler Guard tag-strip: spoilerblur.json corrupt for {ResolveUserDisplay(userKey)} (backed up): {ex.Message}");
                Services.SpoilerUserResolver.RecordCorruption(userKey, ResolveUserDisplay(userKey), ex.Message);
                return null;
            }
            catch (IOException ex)
            {
                _spoilerResolver.WarnRateLimited(
                    "tagstrip-io:" + ex.GetType().FullName,
                    $"Spoiler Guard tag-strip: IO error reading state for {ResolveUserDisplay(userKey)}: {ex.Message}");
                return null;
            }
            catch (Exception ex)
            {
                // The specific catches above handle InvalidData/Json/IOException.
                // Others (UnauthorizedAccess from a chmod-mangled config dir, Security,
                // PathTooLong, DirectoryNotFound) would otherwise escape and 500 the whole
                // tag-cache/tag-data request, breaking every client's tag rail on every poll.
                // Catch-all returns null (skip strip) with rate-limited warn so a real
                // failure mode stays observable without taking down the unrelated surface.
                _spoilerResolver.WarnRateLimited(
                    "tagstrip-unexpected:" + ex.GetType().FullName,
                    $"Spoiler Guard tag-strip: unexpected {ex.GetType().Name} reading state for {ResolveUserDisplay(userKey)}: {ex.Message}");
                return null;
            }
        }

        /// <summary>
        /// Logs a high-frequency polling request, consolidating repeated identical calls into a
        /// single summary line every <see cref="_pollLogInterval"/> rather than one line per poll.
        /// </summary>
        private void LogPollingRequest(string userDisplay, string requestUri, string dedupKey)
        {
            var now = DateTime.UtcNow;
            _pollLogDedup.AddOrUpdate(
                dedupKey,
                _ =>
                {
                    // First occurrence — log immediately
                    _logger.Info($"Proxying Seerr request for user {userDisplay} to: {requestUri}");
                    return (requestUri, 0, now);
                },
                (_, existing) =>
                {
                    var newCount = existing.Count + 1;
                    if (now - existing.LastLogged >= _pollLogInterval)
                    {
                        // Enough time has passed — emit a consolidated summary
                        _logger.Info($"Proxying Seerr request for user {userDisplay} to: {requestUri} (repeated {newCount}x in last {_pollLogInterval.TotalMinutes:0}m)");
                        return (requestUri, 0, now);
                    }
                    // Still within the quiet window — suppress
                    return (existing.LastMsg, newCount, existing.LastLogged);
                });
        }

        /// <summary>
        /// Non-admin users can only see downloads/history for items they requested via Seerr,
        /// unless the admin has disabled per-user filtering. Returns Blocked=true when the
        /// caller should be shown an empty result (no Seerr link, no linked account, or no
        /// requests to filter by) rather than the unfiltered arr queue/history.
        /// </summary>
        private async Task<(bool Blocked, HashSet<(int TmdbId, string MediaType)>? Allowed)> GetAllowedRequestsForCurrentUserAsync(PluginConfiguration config)
        {
            if (IsAdminUser() || !config.DownloadsFilterByUserRequests)
                return (false, null);

            if (!config.JellyseerrEnabled || string.IsNullOrWhiteSpace(config.JellyseerrUrls) || string.IsNullOrWhiteSpace(config.JellyseerrApiKey))
                return (true, null);

            var jellyfinUserId = UserHelper.GetCurrentUserId(User)?.ToString();
            if (string.IsNullOrEmpty(jellyfinUserId))
                return (true, null);

            var jellyseerrUserId = await GetJellyseerrUserId(jellyfinUserId);
            if (string.IsNullOrEmpty(jellyseerrUserId))
                return (true, null);

            var userRequests = await GetJellyseerrRequestsForDownloadsAsync(jellyfinUserId, jellyseerrUserId, config);
            if (userRequests == null || userRequests.Count == 0)
                return (true, null);

            return (false, new HashSet<(int, string)>(userRequests.Select(r => (r.TmdbId, r.MediaType))));
        }

        // Downloads request-list fetches still running, keyed by generation, Jellyfin user and Seerr
        // user. A poll sends queue and history together, so the second joins the first's fetch. An
        // entry lives only while its fetch runs; ClearUserCaches bumps the generation.
        private static readonly ConcurrentDictionary<string, Lazy<Task<List<WatchlistItem>?>>> _downloadsRequestsInFlight = new(StringComparer.Ordinal);
        private static long _downloadsRequestsGeneration;

        /// <summary>
        /// The Seerr requests that scope a non-admin's Downloads rows. A caller that arrives while a
        /// fetch for the same Jellyfin user, Seerr user and generation is still running shares it, so
        /// the queue and history requests of one poll cost one Seerr list query. A finished fetch is
        /// never reused, and with the Seerr cache disabled every caller fetches its own.
        /// </summary>
        /// <param name="jellyfinUserId">The calling Jellyfin user.</param>
        /// <param name="jellyseerrUserId">Their linked Seerr user id.</param>
        /// <param name="config">The plugin configuration for this request.</param>
        /// <returns>The user's own requests, or null when no Seerr URL gave a usable answer.</returns>
        private Task<List<WatchlistItem>?> GetJellyseerrRequestsForDownloadsAsync(string jellyfinUserId, string jellyseerrUserId, PluginConfiguration config)
        {
            if (config.JellyseerrDisableCache)
                return GetJellyseerrRequestsForUser(jellyseerrUserId);

            var generation = Interlocked.Read(ref _downloadsRequestsGeneration).ToString(System.Globalization.CultureInfo.InvariantCulture);
            var key = string.Concat(generation, ":", jellyfinUserId, ":", jellyseerrUserId);
            var mine = new Lazy<Task<List<WatchlistItem>?>>(() => GetJellyseerrRequestsForUser(jellyseerrUserId), LazyThreadSafetyMode.ExecutionAndPublication);
            var leader = _downloadsRequestsInFlight.GetOrAdd(key, mine);
            var task = leader.Value;
            if (ReferenceEquals(leader, mine))
            {
                _ = task.ContinueWith(
                    _ => _downloadsRequestsInFlight.TryRemove(new KeyValuePair<string, Lazy<Task<List<WatchlistItem>?>>>(key, mine)),
                    CancellationToken.None,
                    TaskContinuationOptions.ExecuteSynchronously,
                    TaskScheduler.Default);
            }
            else if (task.IsCompleted)
            {
                // Finished just before its entry was removed: this caller arrived after the fetch.
                return GetJellyseerrRequestsForUser(jellyseerrUserId);
            }

            return task;
        }

        // Merged, unfiltered (all-instances) results are cached process-wide for a short TTL
        // tied to the admin's own poll interval — per-user visibility (DownloadsFilterByUserRequests /
        // DownloadsHistoryAdminOnly) is always applied fresh, AFTER the cache read, so nothing
        // user-specific is ever stored in these caches.
        private static (List<object> Items, List<object> Errors, DateTime CachedAt)? _arrQueueCache;
        private static readonly object _arrQueueCacheLock = new();
        private static long _arrQueueGeneration;
        private static (List<dynamic> Items, DateTime CachedAt)? _arrHistoryCache;
        private static readonly object _arrHistoryCacheLock = new();
        private static long _arrHistoryGeneration;

        private static TimeSpan GetArrPollCacheTtl(PluginConfiguration config)
        {
            return TimeSpan.FromSeconds(Math.Clamp(config.DownloadsPollIntervalSeconds, 5, 300));
        }

        private static List<object> FilterQueueItemsByAllowedRequests(List<object> items, HashSet<(int TmdbId, string MediaType)>? allowedRequests)
        {
            if (allowedRequests == null) return items;
            var filtered = new List<object>();
            foreach (dynamic item in items)
            {
                string mediaType = item.source == nameof(ArrType.Sonarr) ? "tv" : "movie";
                int? tmdbId = item.tmdbId;
                if (tmdbId.HasValue && allowedRequests.Contains((tmdbId.Value, mediaType)))
                    filtered.Add(item);
            }
            return filtered;
        }

        private static List<dynamic> FilterHistoryItemsByAllowedRequests(List<dynamic> items, HashSet<(int TmdbId, string MediaType)>? allowedRequests)
        {
            if (allowedRequests == null) return items;
            var filtered = new List<dynamic>();
            foreach (var item in items)
            {
                string mediaType = item.source == nameof(ArrType.Sonarr) ? "tv" : "movie";
                int? tmdbId = item.tmdbId;
                if (tmdbId.HasValue && allowedRequests.Contains((tmdbId.Value, mediaType)))
                    filtered.Add(item);
            }
            return filtered;
        }

        [HttpGet("arr/queue")]
        [Authorize]
        public async Task<IActionResult> GetDownloadQueue()
        {
            // Configuration saves replace the configuration before invalidating this cache.
            long generation;
            lock (_arrQueueCacheLock)
                generation = _arrQueueGeneration;

            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
                return StatusCode(500, "Plugin configuration not available");

            var (blocked, allowedRequests) = await GetAllowedRequestsForCurrentUserAsync(config);
            if (blocked)
                return Ok(new { items = new List<object>(), errors = new List<object>() });

            WarnIfArrInstancesCorrupt(config);
            var sonarrInstances = config.GetEnabledSonarrInstances();
            var radarrInstances = config.GetEnabledRadarrInstances();

            var ttl = GetArrPollCacheTtl(config);
            List<object>? rawItems = null;
            List<object>? errors = null;
            lock (_arrQueueCacheLock)
            {
                if (_arrQueueCache.HasValue && DateTime.UtcNow - _arrQueueCache.Value.CachedAt < ttl)
                {
                    rawItems = _arrQueueCache.Value.Items;
                    errors = _arrQueueCache.Value.Errors;
                }
            }

            if (rawItems == null || errors == null)
            {
                var ct = HttpContext.RequestAborted;
                var sonarrTasks = sonarrInstances.Select(i => FetchSonarrQueue(i, ct)).ToList();
                var radarrTasks = radarrInstances.Select(i => FetchRadarrQueue(i, ct)).ToList();

                (List<object> Items, string? Error)[] sonarrResults;
                (List<object> Items, string? Error)[] radarrResults;
                try
                {
                    sonarrResults = await Task.WhenAll(sonarrTasks);
                    radarrResults = await Task.WhenAll(radarrTasks);
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested)
                {
                    return StatusCode(499); // browser went away; nothing was cached
                }

                rawItems = new List<object>();
                errors = new List<object>();
                if (config.IsSonarrInstancesCorrupt())
                    errors.Add(new { instanceName = "Sonarr", source = "Sonarr", reason = "config corrupt — see server logs" });
                else if (sonarrInstances.Count == 0 && config.GetSonarrInstances().Count > 0)
                    errors.Add(new { instanceName = "Sonarr", source = "Sonarr", reason = "all Sonarr instances are disabled" });
                if (config.IsRadarrInstancesCorrupt())
                    errors.Add(new { instanceName = "Radarr", source = "Radarr", reason = "config corrupt — see server logs" });
                else if (radarrInstances.Count == 0 && config.GetRadarrInstances().Count > 0)
                    errors.Add(new { instanceName = "Radarr", source = "Radarr", reason = "all Radarr instances are disabled" });
                for (int i = 0; i < sonarrResults.Length; i++)
                {
                    rawItems.AddRange(sonarrResults[i].Items);
                    if (sonarrResults[i].Error != null)
                        errors.Add(new { instanceName = sonarrInstances[i].Name, source = "Sonarr", reason = sonarrResults[i].Error });
                }
                for (int i = 0; i < radarrResults.Length; i++)
                {
                    rawItems.AddRange(radarrResults[i].Items);
                    if (radarrResults[i].Error != null)
                        errors.Add(new { instanceName = radarrInstances[i].Name, source = "Radarr", reason = radarrResults[i].Error });
                }

                lock (_arrQueueCacheLock)
                {
                    if (generation == _arrQueueGeneration)
                        _arrQueueCache = (rawItems, errors, DateTime.UtcNow);
                }
            }

            var items = RedactDownloadRows(FilterQueueItemsByAllowedRequests(rawItems, allowedRequests));
            return Ok(new { items, errors });
        }

        /// <summary>
        /// Applies the caller's Spoiler Guard to Downloads rows. These come from caches
        /// shared between users, so a changed row is a copy and the cached ones stay whole.
        /// </summary>
        /// <param name="rows">The rows for this response.</param>
        /// <returns>The rows to send.</returns>
        private List<object> RedactDownloadRows(IEnumerable<object> rows)
        {
            var result = new List<object>();
            var guards = _spoilerSeerrRedactor.LoadRows(UserHelper.GetCurrentUserId(User)?.ToString(), HttpContext, _requestUsers);
            foreach (var row in rows)
            {
                result.Add(guards == null ? row : RedactDownloadRow(row, guards));
            }

            return result;
        }

        private static object RedactDownloadRow(object row, Services.SpoilerSeerrRedactor.GuardedRows guards)
        {
            if (System.Text.Json.JsonSerializer.SerializeToNode(row, row.GetType()) is not System.Text.Json.Nodes.JsonObject copy)
            {
                return row;
            }

            var tmdbId = copy["tmdbId"]?.ToString();
            var changed = false;
            if (copy["source"]?.ToString() == nameof(ArrType.Radarr))
            {
                if (guards.ForTitle(false, tmdbId, null, null)?.HidePoster == true && copy["posterUrl"] != null)
                {
                    copy["posterUrl"] = null;
                    changed = true;
                }
            }
            else
            {
                // A season pack's row names no episode, so it has no " - title" to find.
                var subtitle = copy["subtitle"]?.ToString();
                var separator = subtitle?.IndexOf(" - ", StringComparison.Ordinal) ?? -1;
                if (separator > 0 && guards.HidesEpisodeTitle(tmdbId, copy["tvdbId"]?.ToString(), null, null, copy["episodeTvdbId"]?.ToString()))
                {
                    copy["subtitle"] = subtitle!.Substring(0, separator);
                    changed = true;
                }
            }

            return changed ? copy : row;
        }

        /// <summary>
        /// Applies the caller's Spoiler Guard to calendar events. Dates stay, because they
        /// are what a calendar is for, and most of these episodes have yet to air.
        /// </summary>
        /// <param name="events">The events built for this response.</param>
        private void RedactCalendarEvents(List<ArrItem> events)
        {
            var guards = _spoilerSeerrRedactor.LoadRows(UserHelper.GetCurrentUserId(User)?.ToString(), HttpContext, _requestUsers);
            if (guards == null) return;
            foreach (var calendarEvent in events)
            {
                var tmdbId = calendarEvent.TmdbId?.ToString(System.Globalization.CultureInfo.InvariantCulture);
                if (calendarEvent.Type == "Movie")
                {
                    var policy = guards.ForTitle(false, tmdbId, null, null);
                    if (policy == null) continue;
                    if (policy.HideOverview) calendarEvent.Overview = null;
                    if (policy.HidePoster) calendarEvent.PosterUrl = null;
                    if (policy.HideBackdrop) calendarEvent.BackdropUrl = null;
                    continue;
                }

                var tvdbId = calendarEvent.TvdbId?.ToString(System.Globalization.CultureInfo.InvariantCulture);
                var shokoId = calendarEvent.ShokoSeriesId?.ToString(System.Globalization.CultureInfo.InvariantCulture);
                var itemEpisodeId = calendarEvent.ItemEpisodeId;
                var episodeTvdbId = calendarEvent.EpisodeTvdbId?.ToString(System.Globalization.CultureInfo.InvariantCulture);
                if (guards.HidesEpisodeOverview(tmdbId, tvdbId, shokoId, itemEpisodeId, episodeTvdbId)) calendarEvent.Overview = null;
                if (!guards.HidesEpisodeTitle(tmdbId, tvdbId, shokoId, itemEpisodeId, episodeTvdbId)) continue;

                var suffix = " - " + calendarEvent.EpisodeTitle;
                if (calendarEvent.Subtitle?.EndsWith(suffix, StringComparison.Ordinal) == true)
                {
                    calendarEvent.Subtitle = calendarEvent.Subtitle.Substring(0, calendarEvent.Subtitle.Length - suffix.Length);
                }

                calendarEvent.EpisodeTitle = null;
            }
        }

        private static string? PosterFromImages(dynamic images)
        {
            if (images == null) return null;
            foreach (var img in images)
            {
                if ((string?)img.coverType == "poster")
                    return (string?)img.remoteUrl ?? (string?)img.url;
            }
            return null;
        }

        private Task<(List<object> Items, string? Error)> FetchSonarrQueue(ArrInstance instance, CancellationToken ct)
        {
            return FetchAndMapAsync<List<object>>(
                instance,
                "/api/v3/queue?includeEpisode=true&includeSeries=true&sortKey=timeleft&sortDirection=ascending&pageSize=1000",
                data =>
                {
                    var items = new List<object>();
                    if (data?.records == null) return items;
                    foreach (var record in data.records)
                    {
                        int? tmdbId = record.series?.tmdbId;

                        items.Add(new
                        {
                            id = (string?)record.id?.ToString(),
                            source = nameof(ArrType.Sonarr),
                            instanceName = instance.Name,
                            title = (string?)record.series?.title ?? "Unknown",
                            subtitle = $"S{record.episode?.seasonNumber:D2}E{record.episode?.episodeNumber:D2} - {record.episode?.title}",
                            tvdbId = (int?)record.series?.tvdbId,
                            episodeTvdbId = (int?)record.episode?.tvdbId,
                            seasonNumber = (int?)record.episode?.seasonNumber,
                            episodeNumber = (int?)record.episode?.episodeNumber,
                            status = ResolveQueueStatus((string?)record.status, (string?)record.trackedDownloadState, (string?)record.trackedDownloadStatus),
                            progress = CalculateProgress((double?)record.size, (double?)record.sizeleft),
                            totalSize = (long?)record.size,
                            sizeRemaining = (long?)record.sizeleft,
                            timeRemaining = (string?)record.timeleft,
                            posterUrl = PosterFromImages(record.series?.images),
                            tmdbId = tmdbId
                        });
                    }
                    return items;
                },
                emptyResult: new List<object>(),
                timeout: TimeSpan.FromSeconds(10),
                contextLabel: "Sonarr queue",
                ct: ct);
        }

        private Task<(List<object> Items, string? Error)> FetchRadarrQueue(ArrInstance instance, CancellationToken ct)
        {
            return FetchAndMapAsync<List<object>>(
                instance,
                "/api/v3/queue?includeMovie=true&pageSize=1000",
                data =>
                {
                    var items = new List<object>();
                    if (data?.records == null) return items;
                    foreach (var record in data.records)
                    {
                        int? tmdbId = record.movie?.tmdbId;

                        items.Add(new
                        {
                            id = (string?)record.id?.ToString(),
                            source = nameof(ArrType.Radarr),
                            instanceName = instance.Name,
                            title = (string?)record.movie?.title ?? "Unknown",
                            subtitle = (string?)record.movie?.year?.ToString(),
                            seasonNumber = (int?)null,
                            episodeNumber = (int?)null,
                            status = ResolveQueueStatus((string?)record.status, (string?)record.trackedDownloadState, (string?)record.trackedDownloadStatus),
                            progress = CalculateProgress((double?)record.size, (double?)record.sizeleft),
                            totalSize = (long?)record.size,
                            sizeRemaining = (long?)record.sizeleft,
                            timeRemaining = (string?)record.timeleft,
                            posterUrl = PosterFromImages(record.movie?.images),
                            tmdbId = tmdbId
                        });
                    }
                    return items;
                },
                emptyResult: new List<object>(),
                timeout: TimeSpan.FromSeconds(10),
                contextLabel: "Radarr queue",
                ct: ct);
        }

        private static double CalculateProgress(double? size, double? sizeleft)
        {
            if (size == null || size == 0) return 0;
            if (sizeleft == null) return 100;
            return Math.Round((1 - (sizeleft.Value / size.Value)) * 100, 1);
        }

        /// <summary>
        /// The Sonarr/Radarr queue "status" field (queued/downloading/paused/completed/...)
        /// only describes the transfer, not the import. Once the transfer finishes it sticks
        /// at "completed" even while Sonarr/Radarr is still importing (or stuck waiting for
        /// manual intervention). trackedDownloadState/trackedDownloadStatus carry that finer
        /// signal — this folds them in so the client sees "importing"/"warning"/"failed"
        /// instead of a frozen "completed".
        /// </summary>
        private static string ResolveQueueStatus(string? status, string? trackedDownloadState, string? trackedDownloadStatus)
        {
            // An explicit failure wins: Sonarr/Radarr mark a failed download "error" + failedPending/failed.
            var state = trackedDownloadState?.ToLowerInvariant();
            if (state is "failedpending" or "failed")
                return "failed";

            // "error" (Sonarr v4 / Radarr v5) and an import the arr has blocked both need the admin's attention;
            // left to the raw status they show as "Completed" although nothing was imported.
            if (string.Equals(trackedDownloadStatus, "warning", StringComparison.OrdinalIgnoreCase)
                || string.Equals(trackedDownloadStatus, "error", StringComparison.OrdinalIgnoreCase)
                || state == "importblocked")
                return "warning";

            if (state is "importpending" or "importing")
                return "importing";

            return status ?? "Unknown";
        }

        // History is intentionally a bounded window, not a full archive browser — pagination
        // is over this fixed-size merged/sorted pool, not the arr instances' entire history.
        private const int HistoryWindowSize = 200;

        [HttpGet("arr/history")]
        [Authorize]
        public async Task<IActionResult> GetDownloadHistory([FromQuery] int take = 20, [FromQuery] int skip = 0)
        {
            take = Math.Clamp(take, 1, 50);
            skip = Math.Max(0, skip);

            // Configuration saves replace the configuration before invalidating this cache.
            long generation;
            lock (_arrHistoryCacheLock)
                generation = _arrHistoryGeneration;

            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
                return StatusCode(500, "Plugin configuration not available");

            if (!config.DownloadsShowHistory)
                return Ok(new { items = new List<object>(), totalPages = 0, visible = false });

            if (config.DownloadsHistoryAdminOnly && !IsAdminUser()
                && !config.IsTrustedUser(UserHelper.GetCurrentUserId(User) ?? Guid.Empty))
                return Ok(new { items = new List<object>(), totalPages = 0, visible = false });

            var (blocked, allowedRequests) = await GetAllowedRequestsForCurrentUserAsync(config);
            if (blocked)
                return Ok(new { items = new List<object>(), totalPages = 0, visible = true });

            var sonarrInstances = config.GetEnabledSonarrInstances();
            var radarrInstances = config.GetEnabledRadarrInstances();

            var ttl = GetArrPollCacheTtl(config);
            List<dynamic>? rawItems = null;
            lock (_arrHistoryCacheLock)
            {
                if (_arrHistoryCache.HasValue && DateTime.UtcNow - _arrHistoryCache.Value.CachedAt < ttl)
                    rawItems = _arrHistoryCache.Value.Items;
            }

            if (rawItems == null)
            {
                var ct = HttpContext.RequestAborted;
                var sonarrTasks = sonarrInstances.Select(i => FetchSonarrHistory(i, ct)).ToList();
                var radarrTasks = radarrInstances.Select(i => FetchRadarrHistory(i, ct)).ToList();

                (List<dynamic> Items, string? Error)[] sonarrResults;
                (List<dynamic> Items, string? Error)[] radarrResults;
                try
                {
                    sonarrResults = await Task.WhenAll(sonarrTasks);
                    radarrResults = await Task.WhenAll(radarrTasks);
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested)
                {
                    return StatusCode(499); // browser went away; nothing was cached
                }

                var merged = new List<dynamic>();
                foreach (var result in sonarrResults) merged.AddRange(result.Items);
                foreach (var result in radarrResults) merged.AddRange(result.Items);

                rawItems = merged
                    .OrderByDescending(i => (DateTime?)i.date ?? DateTime.MinValue)
                    .Take(HistoryWindowSize)
                    .ToList();

                lock (_arrHistoryCacheLock)
                {
                    if (generation == _arrHistoryGeneration)
                        _arrHistoryCache = (rawItems, DateTime.UtcNow);
                }
            }

            var filtered = FilterHistoryItemsByAllowedRequests(rawItems, allowedRequests);
            var totalPages = filtered.Count == 0 ? 0 : (int)Math.Ceiling(filtered.Count / (double)take);
            var page = RedactDownloadRows(filtered.Skip(skip).Take(take));

            return Ok(new { items = page, totalPages, visible = true });
        }

        private Task<(List<dynamic> Items, string? Error)> FetchSonarrHistory(ArrInstance instance, CancellationToken ct)
        {
            return FetchAndMapAsync<List<dynamic>>(
                instance,
                $"/api/v3/history?pageSize={HistoryWindowSize}&sortKey=date&sortDirection=descending&includeSeries=true&includeEpisode=true",
                data =>
                {
                    var entries = new List<(string Title, int? Season, int? Episode, int? TvdbId, string? EpisodeTitle, int? EpisodeTvdbId, string EventType, DateTime? Date, string? DownloadId, string? Poster, int? TmdbId)>();
                    if (data?.records == null) return new List<dynamic>();
                    foreach (var record in data.records)
                    {
                        string? eventType = MapHistoryEventType((string?)record.eventType);
                        if (eventType == null) continue;

                        entries.Add((
                            (string?)record.series?.title ?? "Unknown",
                            (int?)record.episode?.seasonNumber,
                            (int?)record.episode?.episodeNumber,
                            (int?)record.series?.tvdbId,
                            (string?)record.episode?.title,
                            (int?)record.episode?.tvdbId,
                            eventType,
                            (DateTime?)record.date,
                            (string?)record.downloadId,
                            PosterFromImages(record.series?.images),
                            (int?)record.series?.tmdbId
                        ));
                    }

                    // Sonarr emits one history record per episode, even for a single season-pack
                    // grab — group them back into one card by the shared downloadId so a partial
                    // import (some episodes imported, some failed) reads as one event, not N.
                    var items = new List<dynamic>();
                    var groups = entries
                        .Select((e, idx) => new { Entry = e, Key = string.IsNullOrEmpty(e.DownloadId) ? $"__single_{idx}" : e.DownloadId! })
                        .GroupBy(x => x.Key, x => x.Entry);

                    foreach (var group in groups)
                    {
                        var groupEntries = group.ToList();
                        var first = groupEntries[0];

                        if (groupEntries.Count == 1)
                        {
                            items.Add(new
                            {
                                source = nameof(ArrType.Sonarr),
                                instanceName = instance.Name,
                                title = first.Title,
                                subtitle = $"S{first.Season:D2}E{first.Episode:D2} - {first.EpisodeTitle}",
                                tvdbId = first.TvdbId,
                                episodeTvdbId = first.EpisodeTvdbId,
                                seasonNumber = first.Season,
                                episodeNumber = first.Episode,
                                eventType = first.EventType,
                                date = first.Date,
                                posterUrl = first.Poster,
                                tmdbId = first.TmdbId
                            });
                            continue;
                        }

                        var importedCount = groupEntries.Count(e => e.EventType == "imported");
                        var failedCount = groupEntries.Count(e => e.EventType == "failed");
                        var episodeNumbers = groupEntries.Where(e => e.Episode.HasValue).Select(e => e.Episode!.Value).OrderBy(n => n).ToList();
                        var groupDate = groupEntries.Where(e => e.Date.HasValue).Select(e => e.Date!.Value).DefaultIfEmpty(DateTime.MinValue).Max();

                        items.Add(new
                        {
                            source = nameof(ArrType.Sonarr),
                            instanceName = instance.Name,
                            title = first.Title,
                            subtitle = episodeNumbers.Count > 0
                                ? $"S{first.Season:D2} · E{episodeNumbers[0]:D2}-E{episodeNumbers[^1]:D2}"
                                : $"S{first.Season:D2}",
                            eventType = importedCount > 0 && failedCount > 0 ? "partial" : (failedCount > 0 ? "failed" : "imported"),
                            date = (DateTime?)groupDate,
                            posterUrl = first.Poster,
                            tmdbId = first.TmdbId,
                            episodeCount = groupEntries.Count,
                            importedCount = importedCount,
                            failedCount = failedCount
                        });
                    }
                    return items;
                },
                emptyResult: new List<dynamic>(),
                timeout: TimeSpan.FromSeconds(10),
                contextLabel: "Sonarr history",
                ct: ct);
        }

        private Task<(List<dynamic> Items, string? Error)> FetchRadarrHistory(ArrInstance instance, CancellationToken ct)
        {
            return FetchAndMapAsync<List<dynamic>>(
                instance,
                $"/api/v3/history?pageSize={HistoryWindowSize}&sortKey=date&sortDirection=descending&includeMovie=true",
                data =>
                {
                    var items = new List<dynamic>();
                    if (data?.records == null) return items;
                    foreach (var record in data.records)
                    {
                        string? eventType = MapHistoryEventType((string?)record.eventType);
                        if (eventType == null) continue;

                        items.Add(new
                        {
                            source = nameof(ArrType.Radarr),
                            instanceName = instance.Name,
                            title = (string?)record.movie?.title ?? "Unknown",
                            subtitle = (string?)record.movie?.year?.ToString(),
                            eventType = eventType,
                            date = (DateTime?)record.date,
                            posterUrl = PosterFromImages(record.movie?.images),
                            tmdbId = (int?)record.movie?.tmdbId
                        });
                    }
                    return items;
                },
                emptyResult: new List<dynamic>(),
                timeout: TimeSpan.FromSeconds(10),
                contextLabel: "Radarr history",
                ct: ct);
        }

        /// <summary>
        /// Only the two terminal, user-relevant history events are surfaced — everything else
        /// (grabbed, renamed, deleted, ignored, ...) is noise for a "recently downloaded" list.
        /// </summary>
        private static string? MapHistoryEventType(string? eventType)
        {
            return eventType?.ToLowerInvariant() switch
            {
                "downloadfolderimported" => "imported",
                "downloadfailed" => "failed",
                _ => null,
            };
        }

        // Seerr's pending count is the same for everyone who may see it, so one short-lived copy
        // serves every approver's badge poll instead of one upstream call each.
        private static (int Count, DateTime At)? _pendingRequestCountCache;
        private static readonly object _pendingRequestCountLock = new();
        private static long _pendingRequestCountGeneration;

        /// <summary>Drops the kept pending count, so the next badge poll asks Seerr again.</summary>
        private static void InvalidatePendingRequestCount()
        {
            lock (_pendingRequestCountLock)
            {
                Interlocked.Increment(ref _pendingRequestCountGeneration);
                _pendingRequestCountCache = null;
            }
        }
        private static readonly TimeSpan _pendingRequestCountTtl = TimeSpan.FromSeconds(20);

        /// <summary>
        /// Number of requests waiting for approval, for the badge on the Requests tab (#1181).
        /// Only people who can approve (Jellyfin admins, Seerr Admin or Manage Requests) get a
        /// number; everyone else gets <c>canApprove: false</c> with 0, so the client stops asking.
        /// A Seerr that cannot be reached answers <c>count: null</c>, which the badge treats as
        /// "unknown" and leaves as it was.
        /// </summary>
        [HttpGet("arr/requests/pending-count")]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Authorize]
        public async Task<IActionResult> GetPendingRequestCount()
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
                return StatusCode(500, "Plugin configuration not available");

            if (!config.DownloadsPageEnabled || !config.DownloadsTabBadgeEnabled
                || string.IsNullOrWhiteSpace(config.JellyseerrUrls) || string.IsNullOrWhiteSpace(config.JellyseerrApiKey))
            {
                return Ok(new { canApprove = (bool?)false, count = 0 });
            }

            var jellyfinUserId = UserHelper.GetCurrentUserId(User)?.ToString();
            if (string.IsNullOrEmpty(jellyfinUserId))
                return BadRequest(new { message = "Jellyfin User ID was not provided in claims." });

            var jellyseerrUser = await GetJellyseerrUser(jellyfinUserId, allowAutoImport: false);
            // No Seerr user: not linked, or the lookup failed just now. Unknown, so the client may try again a few times.
            if (jellyseerrUser == null)
                return Ok(new { canApprove = (bool?)null, count = 0 });
            var canApprove = IsAdminUser() || JellyseerrPermissionHelper.HasAnyPermission(
                jellyseerrUser.Permissions,
                JellyseerrPermission.ADMIN | JellyseerrPermission.MANAGE_REQUESTS);
            // The number is Seerr's total. The Requests page shows a manager only what their view permission and
            // the Downloads filter allow, and drops what a rating limit hides: for those users the total would
            // not match the list and would reveal what the limit hides, so they get no badge.
            if (canApprove && !IsAdminUser())
            {
                var seesAll = !config.DownloadsFilterByUserRequests && JellyseerrPermissionHelper.HasAnyPermission(
                    jellyseerrUser.Permissions,
                    JellyseerrPermission.ADMIN | JellyseerrPermission.MANAGE_REQUESTS | JellyseerrPermission.REQUEST_VIEW);
                if (!seesAll || _parentalFilter.TryGetRestrictedPolicy(jellyfinUserId, out _, _requestUsers.Get))
                    canApprove = false;
            }
            if (!canApprove)
                return Ok(new { canApprove = (bool?)false, count = 0 });

            lock (_pendingRequestCountLock)
            {
                if (_pendingRequestCountCache is { } hit && DateTime.UtcNow - hit.At < _pendingRequestCountTtl)
                    return Ok(new { canApprove = (bool?)true, count = (int?)hit.Count });
            }

            // A config save during the call clears the cache: the old server's number must not be stored after it.
            var generation = Interlocked.Read(ref _pendingRequestCountGeneration);
            var client = Helpers.Jellyseerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
            client.Timeout = TimeSpan.FromSeconds(10);
            var urls = config.JellyseerrUrls.Split(new[] { '\r', '\n', ',' }, StringSplitOptions.RemoveEmptyEntries)
                .Select(u => u.Trim().TrimEnd('/'))
                .Where(u => !string.IsNullOrWhiteSpace(u));
            foreach (var url in urls)
            {
                var uri = $"{url}/api/v1/request/count";
                try
                {
                    using var request = Helpers.Jellyseerr.SeerrHttpHelper.BuildRequest(HttpMethod.Get, uri, config.JellyseerrApiKey);
                    using var response = await client.SendAsync(request, HttpContext.RequestAborted);
                    var (json, error) = await Helpers.Jellyseerr.SeerrHttpHelper.ReadResponseAsync(response, uri);
                    if (error != null || json == null)
                    {
                        _logger.Warning($"Seerr request count failed at {url}: status={error?.HttpStatus} - {error?.Message}");
                        continue;
                    }
                    var pending = JObject.Parse(json)["pending"]?.Value<int?>();
                    if (pending == null)
                        continue;
                    var count = Math.Max(0, pending.Value);
                    lock (_pendingRequestCountLock)
                    {
                        if (Interlocked.Read(ref _pendingRequestCountGeneration) == generation)
                            _pendingRequestCountCache = (count, DateTime.UtcNow);
                    }
                    return Ok(new { canApprove = (bool?)true, count = (int?)count });
                }
                catch (OperationCanceledException) when (HttpContext.RequestAborted.IsCancellationRequested)
                {
                    throw;
                }
                catch (Exception ex)
                {
                    _logger.Warning($"Seerr request count threw at {url}: {ex.Message}");
                }
            }

            return Ok(new { canApprove = (bool?)true, count = (int?)null });
        }

        /// <summary>
        /// How many of the caller's own requests were approved, declined or became available since they last
        /// opened the Requests page, for the badge on the Requests tab (#1182). The first call only records
        /// where things stand, so nobody starts with their whole history counted.
        /// <c>tracked</c> is false when the badge is off and null when no Seerr user was found; a Seerr that
        /// cannot be reached answers <c>count: null</c>, which the badge treats as "unknown".
        /// </summary>
        [HttpGet("arr/requests/status-changes")]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Authorize]
        public Task<IActionResult> GetRequestStatusChanges() => RequestStatusChangesAsync(markSeen: false);

        /// <summary>
        /// Records the caller's own requests as seen, which clears the badge. Sent while the Requests page is open.
        /// </summary>
        [HttpPost("arr/requests/status-changes/seen")]
        [Authorize]
        public Task<IActionResult> MarkRequestStatusChangesSeen() => RequestStatusChangesAsync(markSeen: true);

        private async Task<IActionResult> RequestStatusChangesAsync(bool markSeen)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
                return StatusCode(500, "Plugin configuration not available");

            if (!config.DownloadsPageEnabled || !config.DownloadsStatusBadgeEnabled
                || string.IsNullOrWhiteSpace(config.JellyseerrUrls) || string.IsNullOrWhiteSpace(config.JellyseerrApiKey))
            {
                return Ok(new { tracked = (bool?)false, count = (int?)0 });
            }

            var jellyfinUserId = UserHelper.GetCurrentUserId(User)?.ToString();
            if (string.IsNullOrEmpty(jellyfinUserId))
                return BadRequest(new { message = "Jellyfin User ID was not provided in claims." });

            var jellyseerrUser = await GetJellyseerrUser(jellyfinUserId, allowAutoImport: false);
            if (jellyseerrUser == null)
                return Ok(new { tracked = (bool?)null, count = (int?)0 });

            var unknown = Ok(new { tracked = (bool?)true, count = (int?)null });
            var json = await FetchOwnRequestsAsync(config, jellyseerrUser.Id);
            if (json == null) return unknown;

            try
            {
                // The Requests page drops what a rating limit hides, so the count must not include it.
                var parental = await _parentalFilter.ApplyAsync(json, "/api/v1/request", jellyfinUserId, HttpContext.RequestAborted, _requestUsers.Get);
                if (parental.Block) return unknown;

                // The snapshot holds every request, also those the limit (or a rating that could not be looked up
                // just now) hides: left out, they would count as new once they are listed again. Only the server reads it.
                var entries = RequestStatusChanges.Read(JObject.Parse(json)["results"] as JArray);
                var listed = RequestStatusChanges.Read(JObject.Parse(parental.Body!)["results"] as JArray);
                var count = 0;
                _userConfigurationManager.RmwUserConfiguration<RequestsSeen>(jellyfinUserId, RequestStatusChanges.FileName, seen =>
                {
                    // Also starts over when the account is linked to another Seerr user.
                    if (markSeen || seen.SeerrUserId != jellyseerrUser.Id)
                        return RequestStatusChanges.MarkSeen(seen, jellyseerrUser.Id, entries);
                    count = RequestStatusChanges.Count(listed, seen);
                    return 0;
                });
                return Ok(new { tracked = (bool?)true, count = (int?)count });
            }
            catch (OperationCanceledException) when (HttpContext.RequestAborted.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                _logger.Warning($"Could not work out the request status changes for {ResolveUserDisplay(jellyfinUserId)}: {ex.Message}");
                return unknown;
            }
        }

        /// <summary>The Seerr user's own requests, most recently changed first; null when no configured address answers.</summary>
        private async Task<string?> FetchOwnRequestsAsync(PluginConfiguration config, int seerrUserId)
        {
            var client = Helpers.Jellyseerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
            client.Timeout = TimeSpan.FromSeconds(10);
            var urls = config.JellyseerrUrls.Split(new[] { '\r', '\n', ',' }, StringSplitOptions.RemoveEmptyEntries)
                .Select(u => u.Trim().TrimEnd('/'))
                .Where(u => !string.IsNullOrWhiteSpace(u));
            foreach (var url in urls)
            {
                var uri = $"{url}/api/v1/request?take={RequestStatusChanges.WindowSize}&skip=0&sort=modified&requestedBy={seerrUserId}";
                try
                {
                    using var request = Helpers.Jellyseerr.SeerrHttpHelper.BuildRequest(HttpMethod.Get, uri, config.JellyseerrApiKey);
                    using var response = await client.SendAsync(request, HttpContext.RequestAborted);
                    var (json, error) = await Helpers.Jellyseerr.SeerrHttpHelper.ReadResponseAsync(response, uri);
                    if (error == null && json != null) return json;
                    _logger.Warning($"Seerr own requests fetch failed at {url}: status={error?.HttpStatus} - {error?.Message}");
                }
                catch (OperationCanceledException) when (HttpContext.RequestAborted.IsCancellationRequested)
                {
                    throw;
                }
                catch (Exception ex)
                {
                    _logger.Warning($"Seerr own requests fetch threw at {url}: {ex.Message}");
                }
            }

            return null;
        }

        [HttpGet("arr/requests")]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Authorize]
        public async Task<IActionResult> GetRequests([FromQuery] int take = 20, [FromQuery] int skip = 0, [FromQuery] string? filter = null, [FromQuery] bool userOnly = false, [FromQuery] string? fields = null)
        {
            take = Math.Clamp(take, 1, 200);
            skip = Math.Max(0, skip);

            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
                return StatusCode(500, "Plugin configuration not available");

            if (string.IsNullOrWhiteSpace(config.JellyseerrUrls) || string.IsNullOrWhiteSpace(config.JellyseerrApiKey))
            {
                return Ok(new { requests = new List<object>(), totalPages = 0, totalResults = 0 });
            }

            try
            {
                // iterate every configured Seerr URL, not
                // just the first one. Previously a downed primary URL produced
                // an immediate 502 even when a second URL would have answered.
                var allUrls = config.JellyseerrUrls.Split(new[] { '\r', '\n', ',' }, StringSplitOptions.RemoveEmptyEntries)
                    .Select(u => u.Trim().TrimEnd('/'))
                    .Where(u => !string.IsNullOrWhiteSpace(u))
                    .ToList();
                if (allUrls.Count == 0)
                {
                    return StatusCode(503, new { error = true, code = "disabled", message = "Seerr URL not configured." });
                }
                var client = Helpers.Jellyseerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
                client.Timeout = TimeSpan.FromSeconds(15);
                bool hasRequestViewPermission = false;

                var jellyfinUserId = UserHelper.GetCurrentUserId(User)?.ToString();

                if (string.IsNullOrEmpty(jellyfinUserId))
                {
                    _logger.Warning("Could not find Jellyfin User ID in claims.");
                    return BadRequest(new { message = "Jellyfin User ID was not provided in claims." });
                }

                var jellyseerrUser = await GetJellyseerrUser(jellyfinUserId);

                if (jellyseerrUser == null)
                {
                    _logger.Warning($"Could not find a Seerr user for Jellyfin user {ResolveUserDisplay(jellyfinUserId)}. Aborting request.");
                    return NotFound(new { message = "Current Jellyfin user is not linked to a Seerr user." });
                }

                // Check if user has permission to view all requests
                // Jellyfin admins can always view all requests regardless of Seerr permissions
                // When the admin enabled DownloadsFilterByUserRequests, non-admins only ever see their own requests
                hasRequestViewPermission = IsAdminUser() || (!config.DownloadsFilterByUserRequests && JellyseerrPermissionHelper.HasAnyPermission(
                    jellyseerrUser.Permissions,
                    JellyseerrPermission.ADMIN | JellyseerrPermission.MANAGE_REQUESTS | JellyseerrPermission.REQUEST_VIEW
                ));

                // Managers can approve, decline and remove anyone's request; everyone else may
                // only remove their own (see RemoveRequest).
                var canApproveRequests = IsAdminUser() || JellyseerrPermissionHelper.HasAnyPermission(
                    jellyseerrUser.Permissions,
                    JellyseerrPermission.ADMIN | JellyseerrPermission.MANAGE_REQUESTS
                );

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
                var filterParam = filter?.ToLower() switch
                {
                    "pending" => "&filter=pending",
                    "approved" => "&filter=approved",
                    "available" => "&filter=available",
                    "processing" => "&filter=processing",
                    "comingsoon" => "&filter=processing", // Fetch processing, then filter for future dates
                    _ => ""
                };

                // If user lacks permission or user-only is requested, filter to only their requests
                if (!hasRequestViewPermission || userOnly)
                {
                    filterParam += $"&requestedBy={jellyseerrUser.Id}";
                }

                // iterate URLs; only return 502 if ALL fail.
                // Per-URL try/catch so a DNS failure or timeout on URL #1 doesn't
                // escape and prevent URL #2 from being tried.
                string? json = null;
                string? jellyseerrUrl = null;     // url that responded (for downstream enrichment)
                Helpers.Jellyseerr.SeerrError? lastError = null;
                foreach (var candidateUrl in allUrls)
                {
                    var requestsUri = $"{candidateUrl}/api/v1/request?take={seerrTake}&skip={seerrSkip}{filterParam}";
                    try
                    {
                        using var requestsRequest = Helpers.Jellyseerr.SeerrHttpHelper.BuildRequest(
                            HttpMethod.Get, requestsUri, config.JellyseerrApiKey);
                        using var response = await client.SendAsync(requestsRequest);
                        var (urlJson, urlError) = await Helpers.Jellyseerr.SeerrHttpHelper.ReadResponseAsync(response, requestsUri);
                        if (urlError == null && urlJson != null)
                        {
                            json = urlJson;
                            jellyseerrUrl = candidateUrl;
                            break;
                        }
                        lastError = urlError;
                        _logger.Warning($"Seerr requests fetch failed at {candidateUrl}: code={urlError!.Code} status={urlError.HttpStatus} cf-ray={urlError.CfRay} — {urlError.Message}");
                    }
                    catch (Exception innerEx)
                    {
                        lastError = new Helpers.Jellyseerr.SeerrError
                        {
                            Code = Helpers.Jellyseerr.SeerrErrorCode.Unreachable,
                            HttpStatus = 0,
                            Url = candidateUrl,
                            Message = $"Failed to reach {candidateUrl}: {innerEx.Message}",
                            UserMessage = "Can't reach Seerr right now. Please try again in a moment."
                        };
                        _logger.Warning($"Seerr requests fetch threw at {candidateUrl}: {innerEx.Message}");
                    }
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
                    json = parental.Body;
                }

                if (json == null)
                {
                    var error = lastError!;
                    int httpCode = error.Code switch
                    {
                        Helpers.Jellyseerr.SeerrErrorCode.HtmlResponse => 502,
                        Helpers.Jellyseerr.SeerrErrorCode.UpstreamRedirect => 502,
                        Helpers.Jellyseerr.SeerrErrorCode.Cloudflare5xx => 502,
                        _ => error.HttpStatus > 0 ? error.HttpStatus : 502,
                    };
                    return StatusCode(httpCode, new
                    {
                        error = true,
                        code = error.Code.ToString(),
                        cfRay = error.CfRay,
                        message = IsAdminUser() ? error.Message : Helpers.Jellyseerr.SeerrError.SanitizeMessage(error.Message),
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
                    // Keys rows carry no dates, so they need neither the region nor the next air times.
                    var releaseRegion = keysOnly ? string.Empty : await ResolveReleaseRegionAsync(config, client, jellyfinUserId, jellyseerrUser.Id);
                    var sonarrNextAiring = !keysOnly && results.Any(r => r["type"]?.Value<string>() == "tv")
                        ? await GetSonarrNextAiringAsync(config, requestAborted)
                        : new Dictionary<int, DateTime>();
                    // Read when the first row needs an orphan check, once per load, so every row asks the
                    // same instances.
                    var sonarrScope = new Lazy<ArrScope?>(() => ArrScope.Of(config.GetEnabledSonarrInstances()));
                    var radarrScope = new Lazy<ArrScope?>(() => ArrScope.Of(config.GetEnabledRadarrInstances()));
                    var enrichmentTasks = results.Select(async req =>
                    {
                        var media = req["media"] as JObject;
                        var requestedBy = req["requestedBy"] as JObject;

                        int? reqStatus = req["status"]?.Value<int>();
                        // Seerr tracks the 4K copy in its own media fields; the plain ones describe the HD copy only,
                        // so a finished 4K request read from them has no availability and no library item.
                        var is4k = req["is4k"]?.Value<bool?>() ?? false;
                        int? mediaStatusVal = media?[is4k ? "status4k" : "status"]?.Value<int>();
                        string? libraryItemId = media?[is4k ? "jellyfinMediaId4k" : "jellyfinMediaId"]?.Value<string>();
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
                        string? initialAirDate = null;
                        string? nextAirDate = null;

                        // A full row reads the media object's own title, year and poster below only for what
                        // this lookup leaves out. Keys rows skip the lookup, so they read those fallbacks only
                        // where a full row always does (no lookup), never where a found title skips them.
                        var readsFallbacks = !keysOnly || !tmdbId.HasValue || string.IsNullOrEmpty(type);
                        if (!keysOnly && tmdbId.HasValue && !string.IsNullOrEmpty(type))
                        {
                            var enrichedData = await EnrichWithTmdbData(client, tmdbId.Value, type, releaseRegion, jellyseerrUrl!, config.JellyseerrApiKey);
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
                                title = "Unknown";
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
                        string? avatar = requestedBy?["avatar"]?.Value<string>();

                        // Proxy avatar through our backend to avoid CORS/mixed content issues
                        string? avatarUrl = null;
                        if (!string.IsNullOrEmpty(avatar))
                        {
                            avatarUrl = $"/JellyfinEnhanced/proxy/avatar?path={Uri.EscapeDataString(avatar)}";
                        }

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

                        var isOrphaned = !keysOnly
                            && IsOrphanedRequest(mediaStatus, createdAtStr, updatedAtStr)
                            && await IsMissingFromArrAsync(type, tmdbId, tvdbId, (type == "tv" ? sonarrScope : radarrScope).Value, requestAborted);

                        // Worked out before the dates go, as the Coming Soon filter reads it.
                        var isComingSoon = IsComingSoonRequest(mediaStatus, type, nextAirDate, digitalReleaseDate, theatricalReleaseDate);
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
                            requestedBy = displayName ?? username ?? "Unknown",
                            requestedByAvatar = avatarUrl,
                            createdAt = createdAtStr,
                            jellyfinMediaId = libraryItemId,
                            digitalReleaseDate = digitalReleaseDate,
                            theatricalReleaseDate = theatricalReleaseDate,
                            initialAirDate = initialAirDate,
                            nextAirDate = nextAirDate,
                            isComingSoon = isComingSoon,
                            isOrphaned = isOrphaned,
                            // Whether this caller may remove the request: managers always, others
                            // only their own. Only the flag is sent, never the requester's ids.
                            canRemove = canApproveRequests || requestedBy?["id"]?.Value<int?>() == jellyseerrUser.Id
                        };
                    }).ToList();

                    var enrichedRequests = await Task.WhenAll(enrichmentTasks);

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
                                if (r.type == "tv" && !string.IsNullOrEmpty(r.nextAirDate) && TryParseIso(r.nextAirDate) is DateTime airDate && airDate.Date > today)
                                {
                                    bestDate = airDate;
                                }
                                else
                                {
                                    // For movies, use digital or theatrical date
                                    if (!string.IsNullOrEmpty(r.digitalReleaseDate) && TryParseIso(r.digitalReleaseDate) is DateTime dd && dd.Date > today)
                                        bestDate = dd;
                                    if (!string.IsNullOrEmpty(r.theatricalReleaseDate) && TryParseIso(r.theatricalReleaseDate) is DateTime td && td.Date > today)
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
                var totalResults = splitsProcessing ? (splitTotal ?? 0) : (pageInfo?["results"]?.Value<int>() ?? 0);
                var totalPages = (int)Math.Ceiling((double)totalResults / take);

                return Ok(new
                {
                    requests = requests,
                    totalPages = totalPages,
                    totalResults = totalResults,
                    canApproveRequests = canApproveRequests
                });
            }
            catch (Exception ex)
            {
                // previously every error returned 200+empty,
                // making the requests page indistinguishable from "no requests".
                // Now we surface a structured 502 so the frontend can render a
                // banner (and the user knows to fix their config rather than
                // assume they have no requests).
                _logger.Warning($"Failed to fetch Seerr requests: {ex.Message}");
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

        /// <summary>
        /// When each series' next episode airs (UTC) by TVDB id, from the enabled Sonarr instances, the earliest
        /// where several have it. TMDB gives only a calendar day, which for a US evening show is the day before
        /// the one it can be watched on further east. A series Sonarr cannot answer for (not added, nothing
        /// monitored still to air, instance down) is left out, so its TMDB date stays.
        /// </summary>
        private async Task<Dictionary<int, DateTime>> GetSonarrNextAiringAsync(Configuration.PluginConfiguration config, CancellationToken ct)
        {
            var answers = await Task.WhenAll(config.GetEnabledSonarrInstances().Select(instance => GetInstanceNextAiringAsync(instance, ct))).ConfigureAwait(false);
            return answers.SelectMany(answer => answer)
                .GroupBy(series => series.TvdbId)
                .ToDictionary(group => group.Key, group => group.Min(series => series.At));
        }

        // Each instance's air times, by its fingerprint. Sonarr gives them only with its whole series list, so a
        // read is kept for five minutes; one that failed is not kept.
        private static readonly ConcurrentDictionary<string, (List<(int TvdbId, DateTime At)> Airing, DateTime Expires)> SonarrNextAiringCache = new();

        private async Task<List<(int TvdbId, DateTime At)>> GetInstanceNextAiringAsync(ArrInstance instance, CancellationToken ct)
        {
            var key = ArrInstancesFingerprint(new List<ArrInstance> { instance });
            if (SonarrNextAiringCache.TryGetValue(key, out var cached) && cached.Expires > DateTime.UtcNow) return cached.Airing;

            var (read, _) = await FetchAndMapAsync<List<(int TvdbId, DateTime At)>?>(
                instance,
                "/api/v3/series",
                data =>
                {
                    // Not a list: no answer, like a failed read.
                    if (data is not JArray list) return null;
                    var airing = new List<(int TvdbId, DateTime At)>();
                    foreach (var series in list)
                    {
                        var tvdbId = series["tvdbId"]?.Value<int?>();
                        var next = series["nextAiring"]?.Value<DateTime?>();
                        if (tvdbId > 0 && next != null) airing.Add((tvdbId.Value, next.Value.ToUniversalTime()));
                    }

                    return airing;
                },
                emptyResult: null,
                timeout: TimeSpan.FromSeconds(5),
                contextLabel: "Sonarr next air times",
                ct: ct).ConfigureAwait(false);
            if (read == null) return new List<(int TvdbId, DateTime At)>();

            SonarrNextAiringCache[key] = (read, DateTime.UtcNow.AddMinutes(5));
            return read;
        }

        private static readonly ConcurrentDictionary<string, (bool Missing, DateTime Expires)> OrphanCheckCache = new();

        // The lookup running for each orphan-check key. Rows and requests that ask about the same title
        // while it runs (a show's season requests, two Requests tabs, two users) wait for it instead of
        // asking every *arr instance again.
        private static readonly ConcurrentDictionary<string, OrphanLookup> OrphanCheckInFlight = new();

        // How long one shared orphan lookup may run: each instance call's 10 s HTTP timeout plus room for
        // the SSRF guard's DNS lookup, which runs before that timeout starts.
        private static readonly TimeSpan OrphanLookupDeadline = TimeSpan.FromSeconds(15);

        // One shared orphan lookup and the callers still waiting for it.
        private sealed class OrphanLookup
        {
            public int Waiters;
            public Lazy<Task<bool>> Run = null!;
        }

        // The enabled Sonarr or Radarr instances a load's orphan checks ask, with their fingerprint.
        private sealed record ArrScope(List<ArrInstance> Instances, string Fingerprint)
        {
            // Null when none is enabled.
            public static ArrScope? Of(List<ArrInstance> instances)
                => instances.Count == 0 ? null : new ArrScope(instances, ArrInstancesFingerprint(instances));
        }

        // True only when every enabled Radarr/Sonarr instance (scope: the type's, read once per load)
        // answered and none has the title.
        private async Task<bool> IsMissingFromArrAsync(string? type, int? tmdbId, int? tvdbId, ArrScope? scope, CancellationToken ct)
        {
            var isTv = type == "tv";
            var id = isTv ? tvdbId : tmdbId;
            if (!id.HasValue || id <= 0) return false;
            if (scope == null) return false;

            // Answers belong to the instances that gave them, so a lookup or answer from before a changed
            // instance list, URL or API key is never handed to a caller on the new one.
            var key = $"{(isTv ? "tv" : "movie")}:{id}@{scope.Fingerprint}";
            if (OrphanCheckCache.TryGetValue(key, out var cached) && cached.Expires > DateTime.UtcNow) return cached.Missing;

            // The shared lookup doesn't take this caller's token, so a caller that goes away can't fail it
            // for the others; each caller still stops waiting when its own request is aborted, and one that
            // has already gone starts nothing.
            ct.ThrowIfCancellationRequested();
            var candidate = new OrphanLookup();
            candidate.Run = new Lazy<Task<bool>>(() => LookUpOrphanAsync(key, isTv, id.Value, scope.Instances, candidate));
            var lookup = OrphanCheckInFlight.GetOrAdd(key, candidate);
            Interlocked.Increment(ref lookup.Waiters);
            try
            {
                return await lookup.Run.Value.WaitAsync(ct).ConfigureAwait(false);
            }
            finally
            {
                Interlocked.Decrement(ref lookup.Waiters);
            }
        }

        // Asks every instance once, within OrphanLookupDeadline, caches the answer for 5 minutes, then
        // leaves the in-flight map.
        private async Task<bool> LookUpOrphanAsync(string key, bool isTv, int id, List<ArrInstance> instances, OrphanLookup self)
        {
            try
            {
                // A lookup that finished between the caller's cache check and this one starting.
                if (OrphanCheckCache.TryGetValue(key, out var cached) && cached.Expires > DateTime.UtcNow) return cached.Missing;

                using var deadline = new CancellationTokenSource(OrphanLookupDeadline);
                async Task<ArrFetchOutcome> AskAsync(ArrInstance instance)
                {
                    try
                    {
                        // WaitAsync too: the SSRF guard's DNS lookup can't always be cancelled once it runs.
                        return await (isTv
                            ? FetchSeriesInfoFromInstance(instance, id, deadline.Token)
                            : FetchMovieInfoFromInstance(instance, id, deadline.Token)).WaitAsync(deadline.Token).ConfigureAwait(false);
                    }
                    catch (OperationCanceledException) when (deadline.IsCancellationRequested)
                    {
                        _logger.Error($"Timeout fetching {(isTv ? $"Sonarr series (TVDB {id})" : $"Radarr movie (TMDB {id})")} from {instance.Name}: no answer within {OrphanLookupDeadline.TotalSeconds:0} s");
                        return new ArrFetchOutcome { Error = "timeout" };
                    }
                }

                var outcomes = await Task.WhenAll(instances.Select(AskAsync)).ConfigureAwait(false);
                var missing = outcomes.All(o => o.Error == null && o.Match == null);
                // An instance that didn't answer leaves it unsettled. As when every caller ran its own
                // lookup, that is cached while a caller still waits for it, and dropped when they all left
                // (an aborted lookup used to cache nothing).
                if (missing || outcomes.Any(o => o.Match != null) || Volatile.Read(ref self.Waiters) > 0)
                    OrphanCheckCache[key] = (missing, DateTime.UtcNow.AddMinutes(5));
                return missing;
            }
            finally
            {
                OrphanCheckInFlight.TryRemove(new KeyValuePair<string, OrphanLookup>(key, self));
            }
        }

        // Identifies the instances an orphan answer came from: their URLs and API keys, hashed so the
        // keys are not kept in cache keys.
        private static string ArrInstancesFingerprint(List<ArrInstance> instances)
        {
            var joined = string.Join("\n", instances.Select(i => (i.Url ?? string.Empty).Trim().TrimEnd('/') + "\t" + i.ApiKey));
            return Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(joined)), 0, 8);
        }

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
        private static bool IsComingSoonRequest(string? status, string? type, string? nextAirDate, string? digitalReleaseDate, string? theatricalReleaseDate)
        {
            var today = DateTime.UtcNow.Date;
            static bool IsFuture(string? value, DateTime day) => TryParseIso(value) is DateTime date && date.Date > day;

            var normalized = (status ?? "").ToLower();
            if (type == "tv")
            {
                return IsFuture(nextAirDate, today)
                    && (normalized == "processing" || normalized == "approved" || normalized == "partially available");
            }

            if (normalized != "processing" && normalized != "approved") return false;
            if (IsFuture(digitalReleaseDate, today) || IsFuture(theatricalReleaseDate, today)) return true;
            // In cinemas already but no digital date yet: still coming soon until the digital release.
            return string.IsNullOrEmpty(digitalReleaseDate) && !string.IsNullOrEmpty(theatricalReleaseDate);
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
            var (ctx, denied) = await ResolveRequestManagerAsync();
            if (denied != null) return denied;

            var requestUri = $"{ctx!.Url}/api/v1/request/{requestId}";
            var client = Helpers.Jellyseerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
            using var httpRequest = Helpers.Jellyseerr.SeerrHttpHelper.BuildRequest(HttpMethod.Get, requestUri, ctx.ApiKey, ctx.SeerrUserId.ToString());
            using var response = await client.SendAsync(httpRequest);
            var (json, error) = await Helpers.Jellyseerr.SeerrHttpHelper.ReadResponseAsync(response, requestUri);
            if (error != null || json == null)
            {
                return StatusCode(error?.HttpStatus > 0 ? error.HttpStatus : 502,
                    error == null ? new { error = true, message = "Seerr returned no request." } : (IsAdminUser() ? error.ToAdminResponseShape() : error.ToResponseShape()));
            }

            var r = JObject.Parse(json);
            return Ok(new
            {
                id = requestId,
                type = r["type"]?.ToString(),
                is4k = r["is4k"]?.Value<bool?>() ?? false,
                status = r["status"]?.Value<int?>(),
                serverId = r["serverId"]?.Value<int?>(),
                profileId = r["profileId"]?.Value<int?>(),
                rootFolder = r["rootFolder"]?.ToString(),
                languageProfileId = r["languageProfileId"]?.Value<int?>(),
                tags = (r["tags"] as JArray)?.Select(t => t.Value<int>()).ToArray() ?? Array.Empty<int>(),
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

            var (ctx, denied) = await ResolveRequestManagerAsync();
            if (denied != null) return denied;

            var client = Helpers.Jellyseerr.SeerrHttpHelper.CreateClient(_httpClientFactory);

            // Approving with options: Seerr takes them through "edit request" (PUT), which replaces the server, profile,
            // folder and tags wholesale, so the current values are read first and only what was sent is changed.
            JObject? options = null;
            if (action == "approve" && (Request.ContentLength ?? 0) > 0)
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
            }

            if (options != null && options.HasValues)
            {
                var requestUri = $"{ctx!.Url}/api/v1/request/{requestId}";
                JObject current;
                using (var getRequest = Helpers.Jellyseerr.SeerrHttpHelper.BuildRequest(HttpMethod.Get, requestUri, ctx.ApiKey, ctx.SeerrUserId.ToString()))
                using (var getResponse = await client.SendAsync(getRequest))
                {
                    var (json, getError) = await Helpers.Jellyseerr.SeerrHttpHelper.ReadResponseAsync(getResponse, requestUri);
                    if (getError != null || json == null)
                    {
                        _logger.Warning($"Seerr read request {requestId} before approving failed: {getError?.Code} {getError?.HttpStatus}");
                        return StatusCode(getError?.HttpStatus > 0 ? getError.HttpStatus : 502,
                            getError == null ? new { error = true, message = "Seerr returned no request." } : (IsAdminUser() ? getError.ToAdminResponseShape() : getError.ToResponseShape()));
                    }
                    current = JObject.Parse(json);
                }

                // Request as: only an administrator may hand a request to someone else.
                var userId = options["userId"]?.Value<int?>() ?? current["requestedBy"]?["id"]?.Value<int?>();
                if (userId != current["requestedBy"]?["id"]?.Value<int?>() && !IsAdminUser())
                    return StatusCode(403, new { error = true, message = "Only administrators can change who a request is for." });

                var edit = new JObject
                {
                    ["mediaType"] = current["type"],
                    ["serverId"] = options["serverId"] ?? current["serverId"],
                    ["profileId"] = options["profileId"] ?? current["profileId"],
                    ["rootFolder"] = options["rootFolder"] ?? current["rootFolder"],
                    ["tags"] = options["tags"] as JArray ?? current["tags"] as JArray ?? new JArray(),
                    ["userId"] = userId
                };
                if (string.Equals(current["type"]?.ToString(), "tv", StringComparison.OrdinalIgnoreCase))
                {
                    edit["languageProfileId"] = options["languageProfileId"] ?? current["languageProfileId"];
                    edit["seasons"] = new JArray(((current["seasons"] as JArray) ?? new JArray()).Select(x => x["seasonNumber"]?.Value<int>() ?? 0));
                }
                // A request without overrides holds nulls, which Seerr's validator rejects: leave those out.
                foreach (var unset in edit.Properties().Where(p => p.Value.Type == JTokenType.Null).ToList())
                    unset.Remove();

                using var putRequest = Helpers.Jellyseerr.SeerrHttpHelper.BuildRequest(HttpMethod.Put, requestUri, ctx.ApiKey, ctx.SeerrUserId.ToString(), edit.ToString(Newtonsoft.Json.Formatting.None));
                using var putResponse = await client.SendAsync(putRequest);
                var (_, putError) = await Helpers.Jellyseerr.SeerrHttpHelper.ReadResponseAsync(putResponse, requestUri);
                if (putError != null)
                {
                    _logger.Warning($"Seerr edit request {requestId} before approving failed: {putError.Code} {putError.HttpStatus}");
                    return StatusCode(putError.HttpStatus > 0 ? putError.HttpStatus : 502,
                        IsAdminUser() ? putError.ToAdminResponseShape() : putError.ToResponseShape());
                }
            }

            var actionUri = $"{ctx!.Url}/api/v1/request/{requestId}/{action}";
            using var httpRequest = Helpers.Jellyseerr.SeerrHttpHelper.BuildRequest(
                HttpMethod.Post, actionUri, ctx.ApiKey, ctx.SeerrUserId.ToString());
            using var response = await client.SendAsync(httpRequest);
            var (_, error) = await Helpers.Jellyseerr.SeerrHttpHelper.ReadResponseAsync(response, actionUri);

            if (error != null)
            {
                _logger.Warning($"Seerr {action} request {requestId} failed: {error.Code} {error.HttpStatus}");
                return StatusCode(error.HttpStatus > 0 ? error.HttpStatus : 502,
                    IsAdminUser() ? error.ToAdminResponseShape() : error.ToResponseShape());
            }

            InvalidatePendingRequestCount();
            return Ok(new { success = true });
        }

        private sealed record RequestManagerContext(string Url, string ApiKey, int SeerrUserId);

        /// <summary>The Seerr address, API key and linked account for a caller who may approve and edit requests, or the refusal to return.</summary>
        private async Task<(RequestManagerContext? Context, IActionResult? Denied)> ResolveRequestManagerAsync()
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || string.IsNullOrWhiteSpace(config.JellyseerrUrls) || string.IsNullOrWhiteSpace(config.JellyseerrApiKey))
                return (null, StatusCode(503, new { error = true, message = "Seerr not configured." }));

            var jellyfinUserId = UserHelper.GetCurrentUserId(User)?.ToString();
            if (string.IsNullOrEmpty(jellyfinUserId))
                return (null, BadRequest(new { message = "Jellyfin User ID not found." }));

            var jellyseerrUser = await GetJellyseerrUser(jellyfinUserId);
            if (jellyseerrUser == null)
                return (null, NotFound(new { message = "Current user is not linked to a Seerr account." }));

            bool canApprove = IsAdminUser() || JellyseerrPermissionHelper.HasAnyPermission(
                jellyseerrUser.Permissions,
                JellyseerrPermission.ADMIN | JellyseerrPermission.MANAGE_REQUESTS
            );
            if (!canApprove)
                return (null, StatusCode(403, new { error = true, message = "You do not have permission to approve or decline requests." }));

            var jellyseerrUrl = config.JellyseerrUrls
                .Split(new[] { '\r', '\n', ',' }, StringSplitOptions.RemoveEmptyEntries)
                .Select(u => u.Trim().TrimEnd('/'))
                .FirstOrDefault(u => !string.IsNullOrWhiteSpace(u));
            if (string.IsNullOrEmpty(jellyseerrUrl))
                return (null, StatusCode(503, new { error = true, message = "No valid Seerr URL configured." }));

            return (new RequestManagerContext(jellyseerrUrl, config.JellyseerrApiKey, jellyseerrUser.Id), null);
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
            if (config == null || string.IsNullOrWhiteSpace(config.JellyseerrUrls) || string.IsNullOrWhiteSpace(config.JellyseerrApiKey))
                return StatusCode(503, new { error = true, message = "Seerr not configured." });

            var jellyfinUserId = UserHelper.GetCurrentUserId(User)?.ToString();
            if (string.IsNullOrEmpty(jellyfinUserId))
                return BadRequest(new { message = "Jellyfin User ID not found." });

            var jellyseerrUser = await GetJellyseerrUser(jellyfinUserId);
            if (jellyseerrUser == null)
                return NotFound(new { message = "Current user is not linked to a Seerr account." });

            var jellyseerrUrl = config.JellyseerrUrls
                .Split(new[] { '\r', '\n', ',' }, StringSplitOptions.RemoveEmptyEntries)
                .Select(u => u.Trim().TrimEnd('/'))
                .FirstOrDefault(u => !string.IsNullOrWhiteSpace(u));

            if (string.IsNullOrEmpty(jellyseerrUrl))
                return StatusCode(503, new { error = true, message = "No valid Seerr URL configured." });

            var requestUri = $"{jellyseerrUrl}/api/v1/request/{requestId}";
            var client = Helpers.Jellyseerr.SeerrHttpHelper.CreateClient(_httpClientFactory);

            var isManager = IsAdminUser() || JellyseerrPermissionHelper.HasAnyPermission(
                jellyseerrUser.Permissions,
                JellyseerrPermission.ADMIN | JellyseerrPermission.MANAGE_REQUESTS
            );

            // Read the request first to learn who made it.
            int? requesterId;
            using (var getRequest = Helpers.Jellyseerr.SeerrHttpHelper.BuildRequest(HttpMethod.Get, requestUri, config.JellyseerrApiKey))
            using (var getResponse = await client.SendAsync(getRequest))
            {
                if ((int)getResponse.StatusCode == 404)
                {
                    // Already gone: the outcome a manager asked for. Anyone else gets the same
                    // answer as for another user's request, so request ids cannot be probed.
                    return isManager
                        ? Ok(new { success = true })
                        : StatusCode(403, new { error = true, message = "You can only remove your own requests." });
                }

                var (json, getError) = await Helpers.Jellyseerr.SeerrHttpHelper.ReadResponseAsync(getResponse, requestUri);
                if (getError != null)
                {
                    _logger.Warning($"[Request-Removal] Reading request {requestId} failed: {getError.Code} {getError.HttpStatus}");
                    return StatusCode(getError.HttpStatus > 0 ? getError.HttpStatus : 502,
                        IsAdminUser() ? getError.ToAdminResponseShape() : getError.ToResponseShape());
                }

                requesterId = JObject.Parse(json!)["requestedBy"]?["id"]?.Value<int?>();
            }

            var isOwner = requesterId.HasValue && requesterId.Value == jellyseerrUser.Id;
            if (!isManager && !isOwner)
                return StatusCode(403, new { error = true, message = "You can only remove your own requests." });

            // No X-Api-User: the plugin made the ownership check, and Seerr's own rule would
            // refuse an owner's approved request.
            using var deleteRequest = Helpers.Jellyseerr.SeerrHttpHelper.BuildRequest(HttpMethod.Delete, requestUri, config.JellyseerrApiKey);
            using var deleteResponse = await client.SendAsync(deleteRequest);
            if (!deleteResponse.IsSuccessStatusCode && (int)deleteResponse.StatusCode != 404)
            {
                var (_, error) = await Helpers.Jellyseerr.SeerrHttpHelper.ReadResponseAsync(deleteResponse, requestUri);
                _logger.Warning($"[Request-Removal] Removing request {requestId} failed: {error?.Code} {(int)deleteResponse.StatusCode}");
                if (error == null) return StatusCode(502, new { error = true, message = "Seerr refused to remove the request." });
                return StatusCode(error.HttpStatus > 0 ? error.HttpStatus : 502,
                    IsAdminUser() ? error.ToAdminResponseShape() : error.ToResponseShape());
            }

            _logger.Info($"[Request-Removal] Request {requestId} removed by {ResolveUserDisplay(jellyfinUserId)} ({(isOwner ? "owner" : "manager")})");
            InvalidatePendingRequestCount();
            return Ok(new { success = true });
        }

        [HttpGet("arr/calendar")]
        [Authorize]
        public async Task<IActionResult> GetCalendarEvents()
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
                return StatusCode(500, "Plugin configuration not available");

            var events = new List<ArrItem>();

            var todayUtc = DateTime.UtcNow.Date;
            DateTime startDate = todayUtc;
            DateTime endDate = todayUtc.AddDays(90);

            if (Request.Query.TryGetValue("start", out var startValues))
            {
                // Invariant: under a culture with another calendar (th-TH is Buddhist) "2026-10-05"
                // would be read as a different year and the range would miss every event.
                if (DateTime.TryParse(startValues.ToString(), System.Globalization.CultureInfo.InvariantCulture,
                    System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal, out var parsedStart))
                {
                    startDate = parsedStart.Kind == DateTimeKind.Unspecified ? DateTime.SpecifyKind(parsedStart, DateTimeKind.Utc) : parsedStart.ToUniversalTime();
                }
            }

            if (Request.Query.TryGetValue("end", out var endValues))
            {
                if (DateTime.TryParse(endValues.ToString(), System.Globalization.CultureInfo.InvariantCulture,
                    System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal, out var parsedEnd))
                {
                    endDate = parsedEnd.Kind == DateTimeKind.Unspecified ? DateTime.SpecifyKind(parsedEnd, DateTimeKind.Utc) : parsedEnd.ToUniversalTime();
                }
            }

            if (endDate < startDate)
            {
                (startDate, endDate) = (endDate, startDate);
            }

            // cap the requested range to prevent an authed
            // user from passing start=1900..end=2099 and triggering 200 years
            // worth of arr-side calendar fetches + dedup loops.
            const int maxCalendarRangeDays = 365;
            var requestedRange = (endDate - startDate).TotalDays;
            if (requestedRange > maxCalendarRangeDays)
            {
                _logger.Info($"Calendar range capped from {(int)requestedRange} days to {maxCalendarRangeDays} days.");
                endDate = startDate.AddDays(maxCalendarRangeDays);
            }

            var startIso = startDate.ToUniversalTime().ToString("o");
            var endIso = endDate.ToUniversalTime().ToString("o");

            DateTime? ParseDate(object? value)
            {
                if (value == null)
                {
                    return null;
                }

                if (value is DateTime dateTimeValue)
                {
                    return dateTimeValue.Kind == DateTimeKind.Unspecified
                        ? DateTime.SpecifyKind(dateTimeValue, DateTimeKind.Utc)
                        : dateTimeValue;
                }

                var asString = Convert.ToString(value);
                if (string.IsNullOrWhiteSpace(asString))
                {
                    return null;
                }

                // Try parsing with invariant culture and assume UTC to avoid local timezone interpretation
                if (DateTime.TryParse(asString, System.Globalization.CultureInfo.InvariantCulture,
                    System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal,
                    out var parsed))
                {
                    return parsed;
                }

                // Fallback to regular parsing if above fails
                if (DateTime.TryParse(asString, out parsed))
                {
                    if (parsed.Kind == DateTimeKind.Unspecified)
                    {
                        parsed = DateTime.SpecifyKind(parsed, DateTimeKind.Utc);
                    }
                    return parsed;
                }

                return null;
            }

            void AddRelease(Dictionary<string, DateTime> releases, string type, object? value)
            {
                var parsed = ParseDate(value);
                if (!parsed.HasValue)
                {
                    return;
                }

                if (!releases.TryGetValue(type, out var existing) || parsed.Value < existing)
                {
                    releases[type] = parsed.Value;
                }
            }

            // Fetch calendar events from all configured instances in parallel
            WarnIfArrInstancesCorrupt(config);
            var sonarrInstances = config.GetEnabledSonarrInstances();
            var radarrInstances = config.GetEnabledRadarrInstances();
            var ct = HttpContext.RequestAborted;

            var sonarrTasks = sonarrInstances.Select(i => FetchSonarrCalendar(i, startIso, endIso, ParseDate, ct)).ToList();
            var radarrTasks = radarrInstances.Select(i => FetchRadarrCalendar(i, startIso, endIso, startDate, endDate, ParseDate, AddRelease, ct)).ToList();

            // Shoko is single-instance (flat ShokoUrl/ShokoApiKey fields, no JSON instance list),
            // so it fans out alongside sonarrTasks/radarrTasks as at most one extra task rather
            // than a per-instance collection. Partial config (only one of URL/key set) surfaces
            // an error without attempting a fetch; both empty means Shoko isn't in use at all —
            // same as zero Sonarr/Radarr instances — and produces no error.
            var shokoUrlSet = !string.IsNullOrWhiteSpace(config.ShokoUrl);
            var shokoKeySet = !string.IsNullOrWhiteSpace(config.ShokoApiKey);
            string? shokoConfigError = (shokoUrlSet != shokoKeySet)
                ? "Shoko URL and API key must both be set"
                : null;
            // Admin-configurable set of AniDB episode types shown on the calendar (Shoko settings).
            var shokoIncludedTypes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (config.ShokoShowEpisodes) shokoIncludedTypes.Add("Episode");
            if (config.ShokoShowSpecials) shokoIncludedTypes.Add("Special");
            if (config.ShokoShowCredits) shokoIncludedTypes.Add("Credits");
            if (config.ShokoShowTrailers) shokoIncludedTypes.Add("Trailer");
            if (config.ShokoShowParodies) shokoIncludedTypes.Add("Parody");
            if (config.ShokoShowOther) shokoIncludedTypes.Add("Other");

            Task<(List<ArrItem> Items, string? Error)>? shokoTask = config.IsShokoConfigured()
                ? FetchShokoCalendar(
                    new ArrInstance { Name = "Shoko", Url = config.ShokoUrl, ApiKey = config.ShokoApiKey, UrlMappings = config.ShokoUrlMappings ?? "" },
                    startDate, endDate, shokoIncludedTypes, ParseDate, ct)
                : null;

            var sonarrCalResults = await Task.WhenAll(sonarrTasks);
            var radarrCalResults = await Task.WhenAll(radarrTasks);
            var shokoCalResult = shokoTask != null ? await shokoTask : (Items: new List<ArrItem>(), Error: null);

            var errors = new List<object>();
            if (config.IsSonarrInstancesCorrupt())
                errors.Add(new { instanceName = "Sonarr", source = "Sonarr", reason = "config corrupt — see server logs" });
            else if (sonarrInstances.Count == 0 && config.GetSonarrInstances().Count > 0)
                errors.Add(new { instanceName = "Sonarr", source = "Sonarr", reason = "all Sonarr instances are disabled" });
            if (config.IsRadarrInstancesCorrupt())
                errors.Add(new { instanceName = "Radarr", source = "Radarr", reason = "config corrupt — see server logs" });
            else if (radarrInstances.Count == 0 && config.GetRadarrInstances().Count > 0)
                errors.Add(new { instanceName = "Radarr", source = "Radarr", reason = "all Radarr instances are disabled" });
            for (int i = 0; i < sonarrCalResults.Length; i++)
            {
                events.AddRange(sonarrCalResults[i].Items);
                if (sonarrCalResults[i].Error != null)
                    errors.Add(new { instanceName = sonarrInstances[i].Name, source = "Sonarr", reason = sonarrCalResults[i].Error });
            }
            for (int i = 0; i < radarrCalResults.Length; i++)
            {
                events.AddRange(radarrCalResults[i].Items);
                if (radarrCalResults[i].Error != null)
                    errors.Add(new { instanceName = radarrInstances[i].Name, source = "Radarr", reason = radarrCalResults[i].Error });
            }
            if (shokoConfigError != null)
                errors.Add(new { instanceName = "Shoko", source = "Shoko", reason = shokoConfigError });
            events.AddRange(shokoCalResult.Items);
            if (shokoCalResult.Error != null)
                errors.Add(new { instanceName = "Shoko", source = "Shoko", reason = shokoCalResult.Error });

            // Resolve ItemIds against Jellyfin's library BEFORE dedup so the dedup tie-breaker can
            // prefer candidates that the current user can actually access (H4). Without this, dedup
            // might pick an instance-B candidate with HasFile=true in a root folder the user can't
            // read, and then the subsequent access filter would hide the event entirely — even
            // though instance-A had the same episode in an accessible root folder.
            var providerKeys = events
                .SelectMany(ProviderHelper.GetAllProviders)
                .Distinct()
                .ToList();

            var itemMap = await _dbContextFactory.GetItemIdsByProvidersBatchAsync(providerKeys, _libraryManager);

            foreach (var evt in events)
            {
                evt.ItemId = ProviderHelper.GetBestItemId(ProviderHelper.GetProviders(evt), itemMap);
                evt.ItemEpisodeId = ProviderHelper.GetBestItemId(ProviderHelper.GetEpisodeProviders(evt), itemMap);
            }

            // Build access info now so the dedup step can consult it.
            HashSet<Guid>? accessibleIds = null;
            Dictionary<string, bool>? rootFolderAccessMap = null;
            if (config.CalendarFilterByLibraryAccess)
            {
                var calendarUserId = UserHelper.GetCurrentUserId(User);
                if (calendarUserId.HasValue)
                {
                    var calendarUserForFilter = _userManager.GetUserById(calendarUserId.Value);
                    if (calendarUserForFilter != null)
                    {
                        var uniqueItemIds = events
                            .Select(e => e.ItemId)
                            .Where(id => id.HasValue)
                            .Select(id => id!.Value)
                            .Distinct()
                            .ToList();

                        accessibleIds = new HashSet<Guid>();
                        foreach (var id in uniqueItemIds)
                        {
                            if (_libraryManager.GetItemById<BaseItem>(id, calendarUserForFilter) != null)
                                accessibleIds.Add(id);
                        }

                        rootFolderAccessMap = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
                        foreach (var evt in events.Where(e => e.ItemId.HasValue && !string.IsNullOrEmpty(e.RootFolderPath)))
                        {
                            var isAccessible = accessibleIds.Contains(evt.ItemId!.Value);
                            if (isAccessible || !rootFolderAccessMap.ContainsKey(evt.RootFolderPath!))
                                rootFolderAccessMap[evt.RootFolderPath!] = isAccessible;
                        }
                    }
                }
            }

            // Returns true when the filter is off, or when we have positive evidence the user can
            // access this event. "No information" defaults to true (same as the final filter).
            bool IsAccessible(ArrItem evt)
            {
                if (accessibleIds == null) return true;
                if (evt.ItemId.HasValue)
                    return accessibleIds.Contains(evt.ItemId.Value);
                if (!string.IsNullOrEmpty(evt.RootFolderPath)
                    && rootFolderAccessMap != null
                    && rootFolderAccessMap.TryGetValue(evt.RootFolderPath, out var a))
                    return a;
                return true;
            }

            // Deduplicate events across instances. Tie-break priority:
            //   1. Accessible to the current user (prevents H4 hide-accessible-event bug).
            //   2. HasFile=true (if one instance has the file downloaded, show that).
            // The losing candidate's InstanceName is preserved in AlsoInInstances so the UI
            // can show "also in: X, Y" context instead of silently erasing other instances.
            // normalize ReleaseDate to a calendar-day
            // bucket before using it in the dedup key. Different Sonarr/Radarr
            // versions emit different precision (`...000Z` vs `Z`, airDate vs
            // airDateUtc fallbacks with TZ drift); using the raw string fails
            // dedup and surfaces duplicate events on a per-instance basis.
            static string NormalizeDateForDedup(string? raw)
            {
                if (string.IsNullOrWhiteSpace(raw)) return string.Empty;
                if (DateTimeOffset.TryParse(raw, System.Globalization.CultureInfo.InvariantCulture,
                        System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal,
                        out var dto))
                {
                    return dto.UtcDateTime.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
                }
                // Fallback: strip everything after the first 10 chars when it
                // already looks like an ISO date prefix.
                return raw.Length >= 10 ? raw.Substring(0, 10) : raw;
            }

            var deduped = new Dictionary<string, ArrItem>();
            foreach (var evt in events)
            {
                string dedupeKey;
                var normalizedDate = NormalizeDateForDedup(evt.ReleaseDate);
                if (evt.Source == nameof(ArrType.Sonarr))
                {
                    var seriesKey = evt.TvdbId?.ToString() ?? $"title:{evt.Title}";
                    dedupeKey = $"sonarr|{seriesKey}|S{evt.SeasonNumber}E{evt.EpisodeNumber}|{normalizedDate}";
                }
                else if (evt.Source == nameof(ArrType.Shoko))
                {
                    // Never cross-matched against sonarr|/radarr| keys.
                    dedupeKey = $"shoko|{evt.ShokoSeriesId}|{evt.ShokoEpisodeId}|{normalizedDate}";
                }
                else
                {
                    var movieKey = evt.TmdbId?.ToString() ?? $"title:{evt.Title}";
                    dedupeKey = $"radarr|{movieKey}|{evt.ReleaseType}|{normalizedDate}";
                }

                if (!deduped.TryGetValue(dedupeKey, out var existing))
                {
                    deduped[dedupeKey] = evt;
                    continue;
                }

                var existingAccess = IsAccessible(existing);
                var newAccess = IsAccessible(evt);
                ArrItem winner, loser;
                if (newAccess && !existingAccess)
                {
                    winner = evt; loser = existing;
                }
                else if (newAccess == existingAccess && !existing.HasFile && evt.HasFile)
                {
                    winner = evt; loser = existing;
                }
                else
                {
                    winner = existing; loser = evt;
                }

                if (!ReferenceEquals(winner, existing))
                {
                    deduped[dedupeKey] = winner;
                }

                // Merge loser's instance name into winner's AlsoInInstances (dedup & skip self).
                if (!string.IsNullOrEmpty(loser.InstanceName)
                    && !string.Equals(loser.InstanceName, winner.InstanceName, StringComparison.Ordinal))
                {
                    winner.AlsoInInstances ??= new List<string>();
                    if (!winner.AlsoInInstances.Contains(loser.InstanceName))
                        winner.AlsoInInstances.Add(loser.InstanceName);
                }
                // Preserve loser's own AlsoInInstances entries too.
                if (loser.AlsoInInstances != null)
                {
                    winner.AlsoInInstances ??= new List<string>();
                    foreach (var name in loser.AlsoInInstances)
                    {
                        if (!string.Equals(name, winner.InstanceName, StringComparison.Ordinal)
                            && !winner.AlsoInInstances.Contains(name))
                            winner.AlsoInInstances.Add(name);
                    }
                }
            }
            events = deduped.Values.ToList();

            // Final safety-net access filter (defense in depth — dedup above already respects this,
            // but if the filter is on and a lone candidate is inaccessible, it must still be hidden).
            if (config.CalendarFilterByLibraryAccess && accessibleIds != null)
            {
                events = events.Where(e =>
                {
                    if (e.ItemId.HasValue)
                        return accessibleIds.Contains(e.ItemId.Value);
                    if (!string.IsNullOrEmpty(e.RootFolderPath)
                        && rootFolderAccessMap != null
                        && rootFolderAccessMap.TryGetValue(e.RootFolderPath, out var hasAccess))
                        return hasAccess;
                    return true;
                }).ToList();
            }

            RedactCalendarEvents(events);
            return Ok(new { events, errors });
        }

        private Task<(List<ArrItem> Items, string? Error)> FetchSonarrCalendar(
            ArrInstance instance, string startIso, string endIso,
            Func<object?, DateTime?> parseDate, CancellationToken ct)
        {
            return FetchAndMapAsync<List<ArrItem>>(
                instance,
                $"/api/v3/calendar?includeSeries=true&unmonitored=true&start={startIso}&end={endIso}",
                data =>
                {
                    var items = new List<ArrItem>();
                    if (data == null) return items;
                    foreach (var episode in data)
                    {
                        var airDate = parseDate((string?)episode.airDateUtc ?? (string?)episode.airDate);
                        if (!airDate.HasValue) continue;

                        string? seriesPosterUrl = null;
                        string? seriesBackdropUrl = null;
                        if (episode.series?.images != null)
                        {
                            foreach (var img in episode.series.images)
                            {
                                var coverType = (string?)img.coverType;
                                var imageUrl = (string?)img.remoteUrl ?? (string?)img.url;
                                if (string.IsNullOrWhiteSpace(imageUrl)) continue;
                                if (seriesBackdropUrl == null && (coverType == "fanart" || coverType == "banner"))
                                    seriesBackdropUrl = imageUrl;
                                else if (seriesPosterUrl == null && coverType == "poster")
                                    seriesPosterUrl = imageUrl;
                            }
                        }

                        var seasonNumber = (int?)episode.seasonNumber ?? 0;
                        var episodeNumber = (int?)episode.episodeNumber ?? 0;
                        var episodeTitle = (string?)episode.title ?? "Unknown Episode";

                        items.Add(new ArrItem
                        {
                            Id = (string?)episode.id?.ToString(),
                            Source = nameof(ArrType.Sonarr),
                            InstanceName = instance.Name,
                            Type = "Series",
                            Title = (string?)episode.series?.title ?? "Unknown Series",
                            Subtitle = $"S{seasonNumber:D2}E{episodeNumber:D2} - {episodeTitle}",
                            ReleaseDate = airDate.Value.ToUniversalTime().ToString("o"),
                            ReleaseType = "Episode",
                            HasFile = (bool?)episode.hasFile ?? false,
                            Monitored = (bool?)episode.monitored ?? false,
                            SeriesId = (int?)episode.seriesId,
                            SeasonNumber = seasonNumber,
                            EpisodeNumber = episodeNumber,
                            EpisodeTitle = episodeTitle,
                            FinaleType = (string?)episode.finaleType,
                            Overview = (string?)episode.overview,
                            TvdbId = (int?)episode.series?.tvdbId,
                            ImdbId = (string?)episode.series?.imdbId,
                            TmdbId = (int?)episode.series?.tmdbId,
                            PosterUrl = seriesPosterUrl,
                            BackdropUrl = seriesBackdropUrl,
                            EpisodeTvdbId = (int?)episode.tvdbId,
                            EpisodeImdbId = (string?)episode.imdbId,
                            RootFolderPath = GetRootFolderFromPath((string?)episode.series?.path)
                        });
                    }
                    return items;
                },
                emptyResult: new List<ArrItem>(),
                // aligned with Radarr (15s) — was 30s, which doubled
                // the worst-case calendar latency under one slow instance.
                timeout: TimeSpan.FromSeconds(15),
                contextLabel: "Sonarr calendar",
                ct: ct);
        }

        private Task<(List<ArrItem> Items, string? Error)> FetchRadarrCalendar(
            ArrInstance instance, string startIso, string endIso,
            DateTime startDate, DateTime endDate,
            Func<object?, DateTime?> parseDate,
            Action<Dictionary<string, DateTime>, string, object?> addRelease,
            CancellationToken ct)
        {
            // Radarr's release dates are calendar days at midnight UTC, while the start is the viewer's local midnight
            // (later that same day, west of UTC): take the whole first day. The page leaves out days it does not show.
            startDate = startDate.Date;
            startIso = startDate.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", System.Globalization.CultureInfo.InvariantCulture);

            return FetchAndMapAsync<List<ArrItem>>(
                instance,
                $"/api/v3/calendar?unmonitored=true&start={startIso}&end={endIso}",
                data =>
                {
                    var items = new List<ArrItem>();
                    if (data == null) return items;
                    foreach (var movie in data)
                    {
                        var releaseDates = new Dictionary<string, DateTime>(StringComparer.OrdinalIgnoreCase);

                        string? posterUrl = null;
                        string? backdropUrl = null;
                        if (movie.images != null)
                        {
                            foreach (var img in movie.images)
                            {
                                var coverType = (string?)img.coverType;
                                var imageUrl = (string?)img.remoteUrl ?? (string?)img.url;
                                if (string.IsNullOrWhiteSpace(imageUrl)) continue;
                                if (posterUrl == null && coverType == "poster") { posterUrl = imageUrl; continue; }
                                if (backdropUrl == null && (coverType == "fanart" || coverType == "backdrop"))
                                    backdropUrl = imageUrl;
                            }
                        }

                        addRelease(releaseDates, "CinemaRelease", (string?)movie.inCinemas);
                        addRelease(releaseDates, "PhysicalRelease", (string?)movie.physicalRelease);
                        addRelease(releaseDates, "DigitalRelease", (string?)movie.digitalRelease);

                        if (movie.releases != null)
                        {
                            foreach (var release in movie.releases)
                            {
                                var releaseDate = (object?)release.releaseDate ?? release.date;
                                var type = Convert.ToString(release.type)?.ToLowerInvariant();
                                var isPhysical = (bool?)release.isPhysical ?? false;
                                if (isPhysical) addRelease(releaseDates, "PhysicalRelease", releaseDate);
                                else if (type == "digital") addRelease(releaseDates, "DigitalRelease", releaseDate);
                                else if (type == "theatrical" || type == "cinema" || type == "theater")
                                    addRelease(releaseDates, "CinemaRelease", releaseDate);
                            }
                        }

                        if (releaseDates.Count == 0) continue;

                        var movieTitle = (string?)movie.title ?? (string?)movie.originalTitle ?? "Unknown";
                        string? movieYear = null;
                        var yearValue = (object?)movie.year;
                        if (yearValue != null) movieYear = Convert.ToString(yearValue);

                        foreach (var kvp in releaseDates)
                        {
                            var releaseUtc = kvp.Value.ToUniversalTime();
                            if (releaseUtc < startDate || releaseUtc > endDate) continue;
                            items.Add(new ArrItem
                            {
                                Id = $"{movie.id}-{kvp.Key}",
                                Source = nameof(ArrType.Radarr),
                                InstanceName = instance.Name,
                                Type = "Movie",
                                Title = movieTitle,
                                Subtitle = movieYear,
                                ReleaseDate = releaseUtc.ToString("o"),
                                ReleaseType = kvp.Key,
                                HasFile = (bool?)movie.hasFile ?? false,
                                Monitored = (bool?)movie.monitored ?? false,
                                PosterUrl = posterUrl,
                                BackdropUrl = backdropUrl,
                                TmdbId = (int?)movie.tmdbId,
                                ImdbId = (string?)movie.imdbId,
                                RootFolderPath = GetRootFolderFromPath((string?)movie.path)
                            });
                        }
                    }
                    return items;
                },
                emptyResult: new List<ArrItem>(),
                // aligned with Sonarr (15s) — was 10s, which timed
                // out busy Radarr instances behind slow proxies.
                timeout: TimeSpan.FromSeconds(15),
                contextLabel: "Radarr calendar",
                ct: ct);
        }

        // Shoko Server 6 replaced Dashboard/CalendarEpisodes with AiringSchedule/Calendar. Try the
        // new route first and fall back on 404, which is what Shoko 5 answers for it.
        private async Task<(List<ArrItem> Items, string? Error)> FetchShokoCalendar(
            ArrInstance instance, DateTime startDate, DateTime endDate,
            HashSet<string> includedTypes, Func<object?, DateTime?> parseDate, CancellationToken ct)
        {
            var culture = System.Globalization.CultureInfo.InvariantCulture;
            var startParam = startDate.ToString("yyyy-MM-dd", culture);
            var endParam = endDate.ToString("yyyy-MM-dd", culture);
            // The new route's "to" is exclusive, so ask for the day after the last one wanted.
            var toParam = endDate.Date.AddDays(1).ToString("yyyy-MM-dd", culture);

            var current = await FetchAndMapAsync<List<ArrItem>>(
                instance,
                $"/api/v3/AiringSchedule/Calendar?from={startParam}T00:00:00Z&to={toParam}T00:00:00Z"
                    + "&include=EpisodeTitle,Series&inCollection=True&includeRestricted=False"
                    + "&preferredOnly=true&everyChannel=false&episodeKind=Normal,Advance",
                data =>
                {
                    var items = new List<ArrItem>();
                    if (data == null) return items;
                    foreach (var day in data)
                    {
                        foreach (var episode in day.Episodes)
                        {
                            var entry = episode.Lead;
                            // MovedTo marks the slot a delayed episode left; it is listed again at its new slot.
                            if ((string?)entry.MovedTo != null) continue;

                            var airing = entry.Airing;
                            // A date-only entry belongs to its calendar day; a timed one carries the real slot.
                            object? airDate = (bool?)entry.IsAllDay == true
                                ? (string?)day.Date
                                : ((Newtonsoft.Json.Linq.JValue?)entry.Time)?.Value;

                            ArrItem? item = CreateShokoCalendarItem(
                                includedTypes, parseDate(airDate),
                                (string?)airing.Type,
                                (string?)airing.Series?.Title,
                                (string?)airing.EpisodeTitle,
                                (int?)airing.Number,
                                (int?)airing.IDs?.ShokoSeries,
                                (int?)airing.IDs?.ShokoEpisode,
                                ((int?)airing.VideoCount ?? 0) > 0);
                            if (item != null) items.Add(item);
                        }
                    }
                    return items;
                },
                emptyResult: new List<ArrItem>(),
                timeout: TimeSpan.FromSeconds(15),
                contextLabel: "Shoko calendar",
                ct: ct,
                authHeaderName: "apikey",
                quietNotFound: true);

            if (current.Error != "HTTP 404") return current;

            return await FetchAndMapAsync<List<ArrItem>>(
                instance,
                $"/api/v3/Dashboard/CalendarEpisodes?startDate={startParam}&endDate={endParam}&includeMissing=false&includeRestricted=false",
                data =>
                {
                    var items = new List<ArrItem>();
                    if (data == null) return items;
                    foreach (var episode in data)
                    {
                        ArrItem? item = CreateShokoCalendarItem(
                            includedTypes, parseDate((string?)episode.AirDate),
                            (string?)episode.Type,
                            (string?)episode.SeriesTitle,
                            (string?)episode.Title,
                            (int?)episode.Number,
                            (int?)episode.IDs?.ShokoSeries,
                            (int?)episode.IDs?.ShokoEpisode,
                            (int?)episode.IDs?.ShokoFile != null);
                        if (item != null) items.Add(item);
                    }
                    return items;
                },
                emptyResult: new List<ArrItem>(),
                timeout: TimeSpan.FromSeconds(15),
                contextLabel: "Shoko calendar",
                ct: ct,
                authHeaderName: "apikey");
        }

        private static ArrItem? CreateShokoCalendarItem(
            HashSet<string> includedTypes, DateTime? airDate, string? episodeType,
            string? seriesTitle, string? episodeTitle, int? number,
            int? shokoSeriesId, int? shokoEpisodeId, bool hasFile)
        {
            // Which AniDB episode types to show is admin-configurable (Shoko settings).
            if (episodeType == null || !includedTypes.Contains(episodeType) || !airDate.HasValue) return null;

            var title = episodeTitle ?? "Unknown Episode";
            var episodeNumber = number ?? 0;

            return new ArrItem
            {
                Id = shokoEpisodeId?.ToString() ?? $"shoko-{shokoSeriesId}-{episodeType}-{episodeNumber}",
                Source = nameof(ArrType.Shoko),
                InstanceName = "Shoko",
                Type = "Series",
                Title = seriesTitle ?? "Unknown Series",
                EpisodeTitle = title,
                Subtitle = $"{episodeType} {episodeNumber} - {title}",
                ReleaseDate = airDate.Value.ToUniversalTime().ToString("o"),
                ReleaseType = "Anime",
                HasFile = hasFile,
                Monitored = true,
                SeasonNumber = null,
                EpisodeNumber = episodeNumber,
                ShokoSeriesId = shokoSeriesId,
                ShokoEpisodeId = shokoEpisodeId,
                RootFolderPath = null
            };
        }

        private static string? GetRootFolderFromPath(string? path)
        {
            if (string.IsNullOrWhiteSpace(path))
                return null;

            var trimmed = path.TrimEnd('/');
            var lastSlash = trimmed.LastIndexOf('/');
            if (lastSlash <= 0)
                return trimmed;

            return trimmed.Substring(0, lastSlash);
        }

        [HttpPost("arr/calendar/user-data")]
        [Authorize]
        public IActionResult GetCalendarUserDataForEvents([FromBody] CalendarUserDataRequest request)
        {
            var userId = UserHelper.GetCurrentUserId(User);
            if (userId == null)
                return Unauthorized("User not found");

            var user = _userManager.GetUserById(userId.Value);
            if (user == null)
                return Unauthorized("User not found");

            var results = new List<object>();

            try
            {
                if (request?.Events == null || request.Events.Count == 0)
                    return Ok(new { results });

                var ids = request.Events
                    .SelectMany(e => new Guid?[] { e.ItemId, e.ItemEpisodeId })
                    .Where(id => id.HasValue)
                    .Select(id => id!.Value)
                    .Distinct()
                    .ToList();

                var itemsById = new Dictionary<Guid, BaseItem>();
                if (ids.Count > 0)
                {
                    var items = _libraryManager.GetItemList(new InternalItemsQuery
                    {
                        User = user,
                        ItemIds = ids.ToArray(),
                        Recursive = true
                    });

                    foreach (var item in items)
                    {
                        if (!itemsById.ContainsKey(item.Id))
                            itemsById[item.Id] = item;
                    }
                }

                // Process each event using pre-fetched items
                foreach (var evt in request.Events)
                {
                    bool isFavorite = false;
                    bool isWatched = false;

                    BaseItem? item = null;
                    BaseItem? episodeItem = null;

                    if (evt.ItemId.HasValue)
                        itemsById.TryGetValue(evt.ItemId.Value, out item);
                    if (evt.ItemEpisodeId.HasValue)
                        itemsById.TryGetValue(evt.ItemEpisodeId.Value, out episodeItem);

                    if (item != null)
                    {
                        var itemData = _userDataManager.GetUserData(user, item);
                        isFavorite = itemData?.Likes == true;

                        if (evt.Type == "Movie")
                        {
                            isWatched = itemData?.Played == true || (itemData?.PlaybackPositionTicks ?? 0) > 0;
                        }
                    }

                    if (evt.Type == "Series" && episodeItem != null)
                    {
                        var epData = _userDataManager.GetUserData(user, episodeItem);
                        isWatched = epData?.Played == true || (epData?.PlaybackPositionTicks ?? 0) > 0;
                    }

                    results.Add(new
                    {
                        id = evt.Id,
                        isFavorite,
                        isWatched
                    });
                }
            }
            catch (Exception ex)
            {
                _logger.Warning($"Failed to get calendar user data: {ex.Message}");
            }

            return Ok(new { results });
        }

        public class CalendarUserDataRequest
        {
            public List<CalendarEventInfo> Events { get; set; } = new();
        }

        public class CalendarEventInfo
        {
            public string? Id { get; set; }
            public string? Type { get; set; }
            public string? Title { get; set; }
            public Guid? ItemId { get; set; }
            public Guid? ItemEpisodeId { get; set; }
            public int? TvdbId { get; set; }
            public string? ImdbId { get; set; }
            public int? TmdbId { get; set; }
            public int? SeasonNumber { get; set; }
            public int? EpisodeNumber { get; set; }
        }

        private async Task<(string? Title, int? Year, string? PosterUrl, string? DigitalReleaseDate, string? TheatricalReleaseDate, string? InitialAirDate, string? NextAirDate)> EnrichWithTmdbData(HttpClient client, int tmdbId, string type, string region, string jellyseerrUrl, string apiKey)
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
                        DateTime.UtcNow - cached.CachedAt < cacheTtl)
                    {
                        var hit = cached.Data;
                        return (hit.Title, hit.Year, hit.PosterUrl, hit.DigitalReleaseDate, hit.TheatricalReleaseDate, hit.InitialAirDate, hit.NextAirDate);
                    }
                }
            }

            async Task<TmdbEnrichmentResult> FetchEnrichmentAsync()
            {
                try
                {
                    var endpoint = type == "movie" ? "movie" : "tv";
                    var enrichUri = $"{jellyseerrUrl}/api/v1/{endpoint}/{tmdbId}";
                    using var enrichRequest = Helpers.Jellyseerr.SeerrHttpHelper.BuildRequest(
                        HttpMethod.Get, enrichUri, apiKey);
                    // At most SeerrDetailSendsPerUrl at once per Seerr URL, across loads. A send that queued
                    // past the point that Seerr stopped answering falls back like a failed lookup.
                    var gate = _seerrDetailGates.GetOrAdd(jellyseerrUrl, _ => new SeerrDetailGate());
                    if (!await gate.EnterAsync(client.Timeout).ConfigureAwait(false))
                    {
                        return new TmdbEnrichmentResult();
                    }

                    string? content;
                    Helpers.Jellyseerr.SeerrError? enrichError;
                    var sentAt = Environment.TickCount64;
                    try
                    {
                        using var response = await client.SendAsync(enrichRequest);
                        gate.Answered();
                        (content, enrichError) = await Helpers.Jellyseerr.SeerrHttpHelper.ReadResponseAsync(response, enrichUri);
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
                        InitialAirDate = initialAirDate,
                        NextAirDate = nextAirDate
                    };
                }
                catch (Exception ex)
                {
                    _logger.Warning($"Failed to enrich request with TMDB data: {ex.Message}");
                    return new TmdbEnrichmentResult();
                }
            }

            TmdbEnrichmentResult result;
            if (cacheEnabled)
            {
                var fetchTask = _tmdbEnrichmentInFlight.GetOrAdd(cacheKey, _ => FetchEnrichmentAsync());
                try
                {
                    result = await fetchTask;
                }
                finally
                {
                    _tmdbEnrichmentInFlight.TryRemove(cacheKey, out _);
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
                    lock (_tmdbEnrichmentCacheLock)
                    {
                        _tmdbEnrichmentCache[cacheKey] = (result!, DateTime.UtcNow);

                        if (_tmdbEnrichmentCache.Count > 500 || _tmdbEnrichmentCache.Count % 100 == 0)
                        {
                            var staleKeys = _tmdbEnrichmentCache
                                .Where(kv => DateTime.UtcNow - kv.Value.CachedAt > cacheTtl)
                                .Select(kv => kv.Key)
                                .ToList();
                            foreach (var staleKey in staleKeys)
                            {
                                _tmdbEnrichmentCache.Remove(staleKey);
                            }
                        }
                    }
                }
            }
            else
            {
                result = await FetchEnrichmentAsync();
            }

            result ??= new TmdbEnrichmentResult();
            return (result.Title, result.Year, result.PosterUrl, result.DigitalReleaseDate, result.TheatricalReleaseDate, result.InitialAirDate, result.NextAirDate);
        }

        /// <summary>
        /// The earliest digital (type 4) release date, as "yyyy-MM-dd", of the first country that has one:
        /// <paramref name="region"/>, then US, then the others in TMDB's order. Same order as the item
        /// details page (getMovieReleaseInfo in features-release-dates.js).
        /// </summary>
        private static string? PickDigitalReleaseDate(System.Text.Json.JsonElement results, string region)
        {
            int Rank(System.Text.Json.JsonElement country)
            {
                var iso = country.TryGetProperty("iso_3166_1", out var code) ? code.GetString() : null;
                return iso == region ? 0 : iso == "US" ? 1 : 2;
            }

            // OrderBy is stable, so the other countries keep TMDB's order.
            foreach (var country in results.EnumerateArray().OrderBy(Rank))
            {
                if (!country.TryGetProperty("release_dates", out var releaseDates)) continue;

                var earliest = releaseDates.EnumerateArray()
                    .Where(r => r.TryGetProperty("type", out var type) && type.GetInt32() == 4)
                    .Select(r => r.TryGetProperty("release_date", out var date) ? date.GetString() : null)
                    .Where(date => !string.IsNullOrEmpty(date))
                    .Min(StringComparer.Ordinal);
                if (earliest != null) return earliest.Length >= 10 ? earliest.Substring(0, 10) : earliest;
            }

            return null;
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

        [HttpGet("proxy/avatar")]
        [Authorize]
        public async Task<IActionResult> ProxyAvatar([FromQuery] string path)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(path))
            {
                return NotFound();
            }

            var jellyseerrUrl = config.JellyseerrUrls
                .Split(new[] { '\r', '\n', ',' }, StringSplitOptions.RemoveEmptyEntries)[0]
                .Trim().TrimEnd('/');

            // Strip query string (?v=timestamp) and fragment — only the path is needed.
            var avatarPath = path.Trim();
            var q = avatarPath.IndexOf('?');
            if (q >= 0) avatarPath = avatarPath[..q];
            var f = avatarPath.IndexOf('#');
            if (f >= 0) avatarPath = avatarPath[..f];

            if (!avatarPath.StartsWith('/'))
                avatarPath = $"/{avatarPath}";

            // Block path traversal, scheme injection, and request smuggling.
            if (avatarPath.Contains("..") || avatarPath.Contains("://") || avatarPath.Contains("@")
                || avatarPath.Contains("\r") || avatarPath.Contains("\n")
                || avatarPath.Contains("%0d", StringComparison.OrdinalIgnoreCase)
                || avatarPath.Contains("%0a", StringComparison.OrdinalIgnoreCase)
                || avatarPath.Contains("%00"))
            {
                _logger.Warning("ProxyAvatar: unsafe characters in path blocked");
                return BadRequest("Invalid avatar path");
            }

            // SSRF guard: only allow known Jellyseerr avatar path prefixes.
            if (!avatarPath.StartsWith("/avatar/", StringComparison.OrdinalIgnoreCase)
                && !avatarPath.StartsWith("/avatarproxy/", StringComparison.OrdinalIgnoreCase)
                && !avatarPath.StartsWith("/api/v1/avatar/", StringComparison.OrdinalIgnoreCase))
            {
                _logger.Warning($"ProxyAvatar: path not in allowed list '{avatarPath}'");
                return BadRequest("Invalid avatar path");
            }

            try
            {
                // include the resolved Seerr URL in the cache key
                // so that switching to a different Seerr instance with the same
                // avatar path doesn't serve stale bytes from the old instance.
                var cacheKey = $"{jellyseerrUrl}|{avatarPath}";

                // Check server-side cache first to avoid hitting upstream Seerr
                // on every request. This is critical for large avatars (e.g., animated
                // GIFs) that would otherwise be re-downloaded on every conditional request.
                if (_avatarCache.TryGetValue(cacheKey, out var cached)
                    && DateTime.UtcNow - cached.CachedAt < _avatarCacheDuration)
                {
                    // Serve 304 if client already has this version
                    if (Services.TmdbResponseCache.IfNoneMatchMatches(Request.Headers["If-None-Match"], cached.ETag))
                    {
                        Response.Headers["Cache-Control"] = "public, max-age=3600";
                        Response.Headers["ETag"] = cached.ETag;
                        return StatusCode(304);
                    }

                    Response.Headers["Cache-Control"] = "public, max-age=3600";
                    Response.Headers["ETag"] = cached.ETag;
                    return File(cached.Content, cached.ContentType);
                }

                var client = Helpers.Jellyseerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
                client.Timeout = TimeSpan.FromSeconds(10);

                using var avatarRequest = new System.Net.Http.HttpRequestMessage(System.Net.Http.HttpMethod.Get, $"{jellyseerrUrl}{avatarPath}");
                // explicit User-Agent + Accept so Cloudflare's bot
                // mode doesn't return an HTML challenge page that we'd try to
                // serve as an image.
                avatarRequest.Headers.UserAgent.ParseAdd(Helpers.Jellyseerr.SeerrHttpHelper.UserAgent);
                avatarRequest.Headers.Accept.Add(new System.Net.Http.Headers.MediaTypeWithQualityHeaderValue("image/*"));
                var response = await client.SendAsync(avatarRequest);
                if (!response.IsSuccessStatusCode)
                {
                    return NotFound();
                }

                // Closed-set MIME whitelist. previously
                // accepted `image/svg+xml`, so a compromised Seerr could serve
                // an SVG with embedded `<script>` that we'd cache for 1 hour.
                // SVG is intentionally excluded — TMDB avatars are always
                // raster formats.
                var contentType = response.Content.Headers.ContentType?.MediaType ?? "image/jpeg";
                var allowedAvatarTypes = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
                {
                    "image/png", "image/jpeg", "image/jpg", "image/gif",
                    "image/webp", "image/avif", "image/bmp"
                };
                if (!allowedAvatarTypes.Contains(contentType))
                {
                    _logger.Debug($"ProxyAvatar rejected unsafe content-type: {contentType}");
                    return NotFound();
                }

                var content = await response.Content.ReadAsByteArrayAsync();

                // Compute ETag from content hash for conditional request support.
                var hash = SHA256.HashData(content);
                var etag = $"\"{Convert.ToHexString(hash)}\"";

                // Store in server-side cache and evict expired entries periodically
                _avatarCache[cacheKey] = (content, contentType, etag, DateTime.UtcNow);
                if (_avatarCache.Count > 50 || _avatarCache.Count % 10 == 0)
                {
                    foreach (var key in _avatarCache
                        .Where(kv => DateTime.UtcNow - kv.Value.CachedAt > _avatarCacheDuration)
                        .Select(kv => kv.Key)
                        .ToList())
                    {
                        _avatarCache.TryRemove(key, out _);
                    }
                }

                // Serve 304 if client already has this version
                if (Services.TmdbResponseCache.IfNoneMatchMatches(Request.Headers["If-None-Match"], etag))
                {
                    Response.Headers["Cache-Control"] = "public, max-age=3600";
                    Response.Headers["ETag"] = etag;
                    return StatusCode(304);
                }

                Response.Headers["Cache-Control"] = "public, max-age=3600";
                Response.Headers["ETag"] = etag;

                return File(content, contentType);
            }
            catch (Exception ex)
            {
                _logger.Warning($"ProxyAvatar exception: {ex.Message}");
                return NotFound();
            }
        }

        [Authorize]
        [HttpGet("items/by-providers")]
        public ActionResult<Guid?> GetItemIdByProviders(
            [FromQuery] Dictionary<string, string>? providers,
            [FromQuery] string? types = null)
        {
            List<BaseItemKind>? includeItemTypes = null;
            if (!string.IsNullOrWhiteSpace(types))
            {
                includeItemTypes = types
                    .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                    .Select(t => Enum.TryParse<BaseItemKind>(t, true, out var kind) ? kind : (BaseItemKind?)null)
                    .Where(k => k.HasValue)
                    .Select(k => k!.Value)
                    .ToList();
            }

            var itemIds = _itemRepository.GetItemIdsByProviders(providers, includeItemTypes);
            if (!IsAdminUser())
            {
                // Only a title the caller may see, as Jellyfin's own item routes decide, so one held
                // only in a library they cannot open reads as one the server does not hold.
                // Administrators get the same answer as before. The checks stop at the first visible match, and
                // at 100 matches: an untyped lookup of an id stamped on many episodes would otherwise load each.
                var userId = UserHelper.GetCurrentUserId(User);
                var user = userId.HasValue ? _userManager.GetUserById(userId.Value) : null;
                itemIds = itemIds.Take(100).Where(id => user != null && _libraryManager.GetItemById<BaseItem>(id, user) != null).Take(1).ToList();
            }

            if (itemIds.Count == 0)
                return BadRequest("No provider ids supplied or no items found");

            return Ok(itemIds.FirstOrDefault());
        }

        // ── Maintenance Mode ────────────────────────────────────────────────────

        [Authorize]
        [HttpGet("MaintenanceMode/Status")]
        public IActionResult GetMaintenanceStatus()
        {
            if (!IsAdminUser()) return Forbid();
            var state = _maintenanceModeService.GetStatus();
            return Ok(new
            {
                state.IsActive,
                state.Message,
                state.NotificationMessage,
                state.Action,
                state.Source,
                state.StartedAt,
                state.EndsAt,
                AccountDisabledCount = state.AccountDisabledUserIds.Count,
                RemoteDisabledCount  = state.RemoteDisabledUserIds.Count,
                // The daily window runs on the server's clock (often UTC in containers); the config
                // page shows this so admins set the window in the right time zone.
                ServerLocalTime = DateTime.Now.ToString("HH:mm", System.Globalization.CultureInfo.InvariantCulture),
                ServerUtcOffset = FormatUtcOffset(TimeZoneInfo.Local.GetUtcOffset(DateTime.Now))
            });
        }

        [Authorize]
        [HttpPost("MaintenanceMode/Enable")]
        public async Task<IActionResult> EnableMaintenanceMode([FromBody] MaintenanceModeRequest request)
        {
            if (!IsAdminUser()) return Forbid();
            await _maintenanceModeService.EnableAsync(
                request.Message ?? string.Empty,
                request.DurationMinutes,
                request.Action ?? "disable_accounts",
                request.AffectedUserIds,
                request.NotificationMessage).ConfigureAwait(false);
            return Ok(new { success = true });
        }

        /// <summary>"+08:00" / "-05:30" / "+00:00".</summary>
        private static string FormatUtcOffset(TimeSpan offset)
            => (offset < TimeSpan.Zero ? "-" : "+") + offset.Duration().ToString(@"hh\:mm", System.Globalization.CultureInfo.InvariantCulture);

        /// <param name="includeScheduled">
        /// Default true ends whatever window is active. The config page passes false while the daily
        /// schedule is on, so saving with the manual toggle off leaves a scheduled window running.
        /// </param>
        [Authorize]
        [HttpPost("MaintenanceMode/Disable")]
        public async Task<IActionResult> DisableMaintenanceMode([FromQuery] bool includeScheduled = true)
        {
            if (!IsAdminUser()) return Forbid();
            await _maintenanceModeService.DisableAsync(includeScheduled).ConfigureAwait(false);
            return Ok(new { success = true });
        }

        [Authorize]
        [HttpGet("MaintenanceMode/Users")]
        public IActionResult GetMaintenanceModeUsers()
        {
            if (!IsAdminUser()) return Forbid();
            var users = _userManager.GetUsers()
                .Where(u => !u.HasPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.IsAdministrator))
                // HasImage lets the page skip avatar requests that can only 404.
                .Select(u => new { Id = u.Id.ToString(), u.Username, HasImage = u.ProfileImage != null })
                .OrderBy(u => u.Username)
                .ToList();
            return Ok(users);
        }

        [Authorize]
        [HttpPost("MaintenanceMode/Broadcast")]
        public async Task<IActionResult> BroadcastMaintenanceMessage([FromBody] MaintenanceBroadcastRequest request)
        {
            if (!IsAdminUser()) return Forbid();
            if (request == null || string.IsNullOrWhiteSpace(request.Text))
                return BadRequest("Message text is required.");

            var controllingSessionId = string.Empty;
            try
            {
                var adminSession = _sessionManager.Sessions.FirstOrDefault(s => s.UserId == GetCurrentUserId());
                controllingSessionId = adminSession?.Id ?? string.Empty;
            }
            catch { /* non-fatal */ }

            var (sent, skipped, errors) = await _maintenanceModeService
                .BroadcastAsync(request.Header, request.Text, request.TimeoutMs, controllingSessionId)
                .ConfigureAwait(false);

            return Ok(new { sent, skipped, errors });
        }

        public class MaintenanceBroadcastRequest
        {
            public string? Header { get; set; }
            public string Text { get; set; } = string.Empty;
            public long TimeoutMs { get; set; } = 30000;
        }

        [Authorize]
        [HttpGet("{viewName}")]
        public ActionResult GetView([FromRoute] string viewName)
        {
            if (JellyfinEnhanced.Instance == null)
            {
                return BadRequest("No plugin instance found");
            }

            IEnumerable<PluginPageInfo> pages = JellyfinEnhanced.Instance.GetViews();

            if (pages == null)
            {
                return NotFound("Pages is null or empty");
            }

            PluginPageInfo? view = pages.FirstOrDefault(pageInfo => pageInfo?.Name == viewName, null);

            if (view == null)
            {
                return NotFound("No matching view found");
            }

            Stream? stream = JellyfinEnhanced.Instance.GetType().Assembly.GetManifestResourceStream(view.EmbeddedResourcePath);

            if (stream == null)
            {
                _logger.Warning($"Failed to get resource {view.EmbeddedResourcePath}");
                return NotFound();
            }

            return File(stream, MimeTypes.GetMimeType(view.EmbeddedResourcePath));
        }
    }
    public class TmdbPersonData
    {
        public DateTime? BirthDate { get; set; }
        public DateTime? DeathDate { get; set; }
        public string? BirthPlace { get; set; }
    }

    public class BroadcastMessageRequest
    {
        public string? Header { get; set; }

        public string Text { get; set; } = string.Empty;

        public long? TimeoutMs { get; set; }
    }

    public class MaintenanceModeRequest
    {
        public string? Message { get; set; }
        /// <summary>Popup text for active sessions; kept for the playback reminder. Falls back to Message.</summary>
        public string? NotificationMessage { get; set; }
        /// <summary>0 = until disabled; otherwise auto-disables after this many minutes.</summary>
        public int DurationMinutes { get; set; }
        /// <summary>"none" | "disable_accounts" | "disable_remote" | "both"</summary>
        public string Action { get; set; } = "disable_accounts";
        /// <summary>Specific user IDs to affect. Null or empty = all non-admin users.</summary>
        public List<string>? AffectedUserIds { get; set; }
    }
}
