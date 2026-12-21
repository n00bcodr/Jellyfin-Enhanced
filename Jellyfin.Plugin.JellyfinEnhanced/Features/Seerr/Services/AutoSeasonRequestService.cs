using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using Jellyfin.Data.Enums;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Querying;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services
{
    public class AutoSeasonRequestService
    {
        private readonly IHttpClientFactory _httpClientFactory;
        private readonly Logger _logger;
        private readonly IUserManager _userManager;
        private readonly IUserDataManager _userDataManager;
        private readonly ILibraryManager _libraryManager;
        private readonly Shared.Parental.SeerrParentalFilter _parentalFilter;

        // In-memory cache of recently requested seasons to avoid duplicates (keyed by tmdbId_seasonNumber, global across all users)
        private readonly Dictionary<string, DateTime> _requestedSeasons = new();
        private readonly object _requestCacheLock = new();
        private readonly Dictionary<string, (string JellyseerrUserId, DateTime CachedAt)> _jellyseerrUserIdCache = new();
        private readonly object _userIdCacheLock = new();
        private readonly Dictionary<string, (string Content, DateTime CachedAt)> _seriesDetailsCache = new();
        private readonly object _seriesDetailsCacheLock = new();
        private readonly ConcurrentDictionary<string, Task<string?>> _seriesDetailsInFlight = new();

        public AutoSeasonRequestService(
            IHttpClientFactory httpClientFactory,
            Logger logger,
            IUserManager userManager,
            IUserDataManager userDataManager,
            ILibraryManager libraryManager,
            Shared.Parental.SeerrParentalFilter parentalFilter)
        {
            _httpClientFactory = httpClientFactory;
            _logger = logger;
            _userManager = userManager;
            _userDataManager = userDataManager;
            _libraryManager = libraryManager;
            _parentalFilter = parentalFilter;
        }

        private static string[] GetConfiguredUrls(string? urls)
        {
            return (urls ?? string.Empty)
                .Split(new[] { '\r', '\n', ',' }, StringSplitOptions.RemoveEmptyEntries)
                .Select(url => url.Trim().TrimEnd('/'))
                .Where(url => !string.IsNullOrWhiteSpace(url))
                .ToArray();
        }

        private static string NormalizeUserId(string userId)
        {
            return userId.Replace("-", string.Empty).ToLowerInvariant();
        }

        private static TimeSpan GetJellyseerrUserIdCacheTtl()
        {
            var minutes = JellyfinEnhanced.Instance?.Configuration?.JellyseerrUserIdCacheTtlMinutes ?? 30;
            return TimeSpan.FromMinutes(Math.Max(1, minutes));
        }

        private static TimeSpan GetSeriesDetailsCacheTtl()
        {
            var minutes = JellyfinEnhanced.Instance?.Configuration?.JellyseerrResponseCacheTtlMinutes ?? 10;
            return TimeSpan.FromMinutes(Math.Max(1, minutes));
        }

        private async Task<string?> GetSeriesDetailsJsonAsync(string tmdbId)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
            {
                return null;
            }

            var cacheKey = tmdbId;
            var cacheTtl = GetSeriesDetailsCacheTtl();
            var cacheEnabled = !config.JellyseerrDisableCache;

            if (cacheEnabled)
            {
                lock (_seriesDetailsCacheLock)
                {
                    if (_seriesDetailsCache.TryGetValue(cacheKey, out var cached) &&
                        DateTime.UtcNow - cached.CachedAt < cacheTtl)
                    {
                        return cached.Content;
                    }
                }
            }

            async Task<string?> FetchAsync()
            {
                var urls = GetConfiguredUrls(config.JellyseerrUrls);
                var httpClient = Shared.Seerr.SeerrHttpHelper.CreateClient(_httpClientFactory);

                foreach (var url in urls)
                {
                    try
                    {
                        var requestUrl = $"{url}/api/v1/tv/{tmdbId}";
                        using var request = Shared.Seerr.SeerrHttpHelper.BuildRequest(
                            HttpMethod.Get, requestUrl, config.JellyseerrApiKey);
                        using var response = await httpClient.SendAsync(request);
                        var (content, error) = await Shared.Seerr.SeerrHttpHelper.ReadResponseAsync(response, requestUrl);
                        if (error != null)
                        {
                            _logger.Debug($"[Auto-Season-Request] Series details fetch for TMDB {tmdbId} failed: code={error.Code} status={error.HttpStatus} cf-ray={error.CfRay}");
                            continue;
                        }

                        return content;
                    }
                    catch (Exception ex)
                    {
                        _logger.Debug($"[Auto-Season-Request] Error checking Jellyseerr at {url}: {ex.Message}");
                    }
                }

                return null;
            }

            string? content;
            if (cacheEnabled)
            {
                var task = _seriesDetailsInFlight.GetOrAdd(cacheKey, _ => FetchAsync());
                try
                {
                    content = await task;
                }
                finally
                {
                    _seriesDetailsInFlight.TryRemove(cacheKey, out _);
                }

                if (!string.IsNullOrEmpty(content))
                {
                    lock (_seriesDetailsCacheLock)
                    {
                        _seriesDetailsCache[cacheKey] = (content, DateTime.UtcNow);
                    }
                }
            }
            else
            {
                content = await FetchAsync();
            }

            return content;
        }

        // Checks a completed episode to determine if next season should be requested.
        // Event-driven entry point called when a user finishes or starts watching an episode.
        public async Task CheckEpisodeCompletionAsync(BaseItem episodeItem, Guid userId)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.AutoSeasonRequestEnabled || !config.JellyseerrEnabled)
            {
                return;
            }

            var user = _userManager.GetUserById(userId);
            if (user == null)
            {
                return;
            }

            // Get the series this episode belongs to
            var episode = episodeItem as Episode;
            if (episode == null || episode.Series == null || !episode.ParentIndexNumber.HasValue || !episode.IndexNumber.HasValue)
            {
                return;
            }

            var series = episode.Series;
            var seasonNumber = episode.ParentIndexNumber.Value;
            var episodeNumber = episode.IndexNumber.Value;

            _logger.Info($"[Auto-Season-Request] Checking '{series.Name}' S{seasonNumber}E{episodeNumber}");

            // Check this specific season for auto-season-request, passing the current episode number
            await CheckSeasonForAutoRequest(series, seasonNumber, episodeNumber, user);
        }

        // Checks if a specific season needs its next season requested
        private async Task CheckSeasonForAutoRequest(Series series, int currentSeasonNumber, int currentEpisodeNumber, JUser user)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null)
            {
                return;
            }

            // Get TMDB ID first - we'll need it for Jellyseerr checks
            var tmdbId = GetTmdbId(series);
            if (string.IsNullOrEmpty(tmdbId))
            {
                _logger.Warning($"[Auto-Season-Request] Could not find TMDB ID for series '{series.Name}'");
                return;
            }

            // Get the total episode count for this season from TMDB/Jellyseerr
            var totalEpisodesInSeason = await GetTotalEpisodesInSeasonFromTmdb(tmdbId, currentSeasonNumber);
            if (totalEpisodesInSeason == null || totalEpisodesInSeason <= 0)
            {
                _logger.Warning($"[Auto-Season-Request] Could not determine total episodes for '{series.Name}' S{currentSeasonNumber} from TMDB");
                return;
            }

            // Calculate remaining episodes based on current episode position and TMDB total
            // If watching E8 out of 15 total episodes, remaining = 15 - 8 = 7 episodes left
            var remainingAfterCurrent = totalEpisodesInSeason.Value - currentEpisodeNumber;
            if (remainingAfterCurrent < 0) remainingAfterCurrent = 0;

            // Query episodes in Jellyfin for "require all watched" check if needed
            var availableEpisodesInJellyfin = 0;
            List<Episode> allEpisodes = new List<Episode>();

            if (config.AutoSeasonRequestRequireAllWatched)
            {
                var episodesQuery = new InternalItemsQuery(user)
                {
                    AncestorIds = new[] { series.Id },
                    IncludeItemTypes = new[] { BaseItemKind.Episode },
                    Recursive = true,
                    OrderBy = new[] { (ItemSortBy.ParentIndexNumber, JSortOrder.Ascending), (ItemSortBy.IndexNumber, JSortOrder.Ascending) }
                };

                allEpisodes = _libraryManager.GetItemsResult(episodesQuery).Items
                    .OfType<Episode>()
                    .Where(e => e.ParentIndexNumber == currentSeasonNumber)
                    .OrderBy(e => e.IndexNumber)
                    .ToList();

                availableEpisodesInJellyfin = allEpisodes.Count;
            }

            // Held to the 1..20 range the config page offers, so a hand-edited or API-set value cannot request too early or never.
            int threshold = Math.Clamp(config.AutoSeasonRequestThresholdValue, 1, 20);
            _logger.Info($"[Auto-Season-Request] Season {currentSeasonNumber}: E{currentEpisodeNumber}/{totalEpisodesInSeason} (TMDB total), {availableEpisodesInJellyfin} available in Jellyfin, {remainingAfterCurrent} episodes remaining after current (threshold: {threshold})");

            // Check if threshold is met
            bool thresholdMet = remainingAfterCurrent <= threshold;

            if (!thresholdMet)
            {
                _logger.Debug($"[Auto-Season-Request] Threshold not met for '{series.Name}' S{currentSeasonNumber}");
                return;
            }

            // If "Require All Episodes Watched" is enabled, verify all episodes before the threshold are watched
            bool shouldRequest = true;
            if (config.AutoSeasonRequestRequireAllWatched)
            {
                // Check that all episodes before the current one are marked as watched
                var episodesBeforeCurrent = allEpisodes.Where(e => e.IndexNumber.HasValue && e.IndexNumber.Value < currentEpisodeNumber).ToList();
                var unwatchedBeforeCurrent = episodesBeforeCurrent.Where(e =>
                {
                    var userData = _userDataManager.GetUserData(user, e);
                    return userData == null || !userData.Played;
                }).ToList();

                if (unwatchedBeforeCurrent.Any())
                {
                    shouldRequest = false;
                    var unwatchedEpisodeNumbers = string.Join(", ", unwatchedBeforeCurrent.Select(e => $"E{e.IndexNumber}"));
                    _logger.Debug($"[Auto-Season-Request] Threshold met but not all prior episodes watched for '{series.Name}' S{currentSeasonNumber}. Unwatched: {unwatchedEpisodeNumbers}");
                }
                else
                {
                    _logger.Info($"[Auto-Season-Request] Threshold met and all prior episodes watched for '{series.Name}' S{currentSeasonNumber} - requesting next season");
                }
            }

            if (!shouldRequest)
            {
                return;
            }

            // Threshold met - prepare to request next season
            var nextSeasonNumber = currentSeasonNumber + 1;

            // The watcher's parental limit refuses this request as it refuses their manual one (fails closed).
            if (int.TryParse(tmdbId, System.Globalization.NumberStyles.Integer, System.Globalization.CultureInfo.InvariantCulture, out var seriesTmdbId)
                && await _parentalFilter.IsBlockedAsync("tv", seriesTmdbId, user.Id.ToString("N")).ConfigureAwait(false))
            {
                _logger.Info($"[Auto-Season-Request] Not requesting '{series.Name}' S{nextSeasonNumber} for {user.Username}: outside their parental limit");
                return;
            }

            // Check in-memory cache first (fast path to avoid redundant API calls)
            // Uses a sentinel pattern: write the entry before async work so concurrent
            // callers see it immediately, then remove on failure to allow retries.
            var cacheKey = $"{tmdbId}_S{nextSeasonNumber}";
            lock (_requestCacheLock)
            {
                // Clean up expired entries
                var expiredKeys = _requestedSeasons.Where(kvp => (DateTime.Now - kvp.Value).TotalHours > 1)
                    .Select(kvp => kvp.Key).ToList();
                foreach (var key in expiredKeys) _requestedSeasons.Remove(key);

                if (_requestedSeasons.ContainsKey(cacheKey))
                {
                    _logger.Debug($"[Auto-Season-Request] Already requested S{nextSeasonNumber} for TMDB {tmdbId} (cached)");
                    return;
                }

                // Reserve the slot so concurrent callers see it immediately
                _requestedSeasons[cacheKey] = DateTime.Now;
            }

            // Get episode count for next season to verify it has started
            var nextSeasonEpisodeCount = await GetTotalEpisodesInSeasonFromTmdb(tmdbId, nextSeasonNumber);

            if (nextSeasonEpisodeCount == null || nextSeasonEpisodeCount <= 0)
            {
                _logger.Info($"[Auto-Season-Request] Season {nextSeasonNumber} has not started yet (0 episodes) - not requesting");
                // drop the sentinel so the next check actually
                // re-evaluates instead of being stuck for an hour even after
                // TMDB updates with the new season's data.
                lock (_requestCacheLock)
                {
                    _requestedSeasons.Remove(cacheKey);
                }
                return;
            }

            // Check Jellyseerr for season availability/status - always query to get latest status
            var jellyseerrStatus = await GetSeasonStatusFromJellyseerr(tmdbId, nextSeasonNumber);

            if (jellyseerrStatus == null)
            {
                _logger.Debug($"[Auto-Season-Request] Season {nextSeasonNumber} does not exist for '{series.Name}' (not available on TMDB)");
                lock (_requestCacheLock)
                {
                    _requestedSeasons.Remove(cacheKey);
                }
                return;
            }

            if (jellyseerrStatus.IsAvailable)
            {
                _logger.Debug($"[Auto-Season-Request] Season {nextSeasonNumber} already available on Jellyfin for '{series.Name}'");
                return;
            }

            if (jellyseerrStatus.IsRequested)
            {
                _logger.Debug($"[Auto-Season-Request] Season {nextSeasonNumber} already requested in Jellyseerr for '{series.Name}'");
                return;
            }

            // Season exists, not available, not requested - proceed with request
            var success = await RequestNextSeason(tmdbId, nextSeasonNumber, user.Id.ToString());

            if (success)
            {
                _logger.Info($"[Auto-Season-Request] ✓ Requested '{series.Name}' S{nextSeasonNumber} (TMDB: {tmdbId}) for {user.Username}");
            }
            else
            {
                // Remove sentinel so a future attempt can retry
                lock (_requestCacheLock)
                {
                    _requestedSeasons.Remove(cacheKey);
                }
                _logger.Warning($"[Auto-Season-Request] ✗ Failed to request '{series.Name}' S{nextSeasonNumber} for {user.Username}");
            }
        }

        // Gets the total number of episodes in a season from TMDB
        private async Task<int?> GetTotalEpisodesInSeasonFromTmdb(string tmdbId, int seasonNumber)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
            {
                return null;
            }

            try
            {
                var content = await GetSeriesDetailsJsonAsync(tmdbId);
                if (string.IsNullOrEmpty(content))
                {
                    return null;
                }

                using (JsonDocument doc = JsonDocument.Parse(content))
                {
                    var root = doc.RootElement;

                    if (root.TryGetProperty("numberOfSeasons", out var totalSeasonsProp))
                    {
                        var totalSeasons = totalSeasonsProp.GetInt32();
                        _logger.Info($"[Auto-Season-Request] TMDB reports {totalSeasons} total seasons for TMDB ID {tmdbId}");
                    }

                    if (root.TryGetProperty("seasons", out var seasonsArray))
                    {
                        foreach (var season in seasonsArray.EnumerateArray())
                        {
                            if (season.TryGetProperty("seasonNumber", out var seasonNumProp) &&
                                seasonNumProp.GetInt32() == seasonNumber &&
                                season.TryGetProperty("episodeCount", out var episodeCountProp))
                            {
                                var episodeCount = episodeCountProp.GetInt32();
                                _logger.Info($"[Auto-Season-Request] TMDB reports {episodeCount} episodes in season {seasonNumber}");
                                return episodeCount;
                            }
                        }
                    }
                }

                _logger.Info($"[Auto-Season-Request] Season {seasonNumber} not found in TMDB data (season does not exist on TMDB)");
                return null;
            }
            catch (Exception ex)
            {
                _logger.Warning($"[Auto-Season-Request] Error querying TMDB episode count: {ex.Message}");
            }

            return null;
        }

        // Jellyseerr season status
        private class SeasonStatus
        {
            public bool IsAvailable { get; set; }
            public bool IsRequested { get; set; }
        }

        // Gets season status from Jellyseerr - always fetches fresh to ensure accurate request/availability state
        private async Task<SeasonStatus?> GetSeasonStatusFromJellyseerr(string tmdbId, int seasonNumber)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
            {
                return null;
            }

            try
            {
                var urls = GetConfiguredUrls(config.JellyseerrUrls);
                var httpClient = Shared.Seerr.SeerrHttpHelper.CreateClient(_httpClientFactory);

                string? content = null;
                foreach (var url in urls)
                {
                    try
                    {
                        var requestUrl = $"{url}/api/v1/tv/{tmdbId}";
                        using var request = Shared.Seerr.SeerrHttpHelper.BuildRequest(
                            HttpMethod.Get, requestUrl, config.JellyseerrApiKey);
                        using var response = await httpClient.SendAsync(request);
                        var (body, error) = await Shared.Seerr.SeerrHttpHelper.ReadResponseAsync(response, requestUrl);
                        if (error != null)
                        {
                            _logger.Debug($"[Auto-Season-Request] Status check for TMDB {tmdbId} failed: code={error.Code} status={error.HttpStatus} cf-ray={error.CfRay}");
                            continue;
                        }

                        content = body;
                        break;
                    }
                    catch (Exception ex)
                    {
                        _logger.Debug($"[Auto-Season-Request] Error fetching season status from {url}: {ex.Message}");
                    }
                }

                if (string.IsNullOrEmpty(content))
                {
                    return null;
                }

                using (JsonDocument doc = JsonDocument.Parse(content))
                {
                    var root = doc.RootElement;

                    if (root.TryGetProperty("numberOfSeasons", out var totalSeasonsProp))
                    {
                        var totalSeasons = totalSeasonsProp.GetInt32();
                        _logger.Info($"[Auto-Season-Request] Jellyseerr reports {totalSeasons} total seasons for TMDB ID {tmdbId}");
                        if (seasonNumber > totalSeasons)
                        {
                            _logger.Info($"[Auto-Season-Request] Season {seasonNumber} does not exist on TMDB - show only has {totalSeasons} season(s)");
                            return null;
                        }
                    }

                    bool hasRequest = false;
                    if (root.TryGetProperty("mediaInfo", out var mediaInfoElement) &&
                        mediaInfoElement.TryGetProperty("requests", out var requestsArray))
                    {
                        _logger.Info($"[Auto-Season-Request] Jellyseerr reports {requestsArray.GetArrayLength()} request(s) for TMDB ID {tmdbId}");
                        foreach (var request in requestsArray.EnumerateArray())
                        {
                            if (request.TryGetProperty("seasons", out var requestSeasons))
                            {
                                foreach (var requestSeason in requestSeasons.EnumerateArray())
                                {
                                    if (requestSeason.TryGetProperty("seasonNumber", out var requestSeasonNum) &&
                                        requestSeasonNum.GetInt32() == seasonNumber)
                                    {
                                        hasRequest = true;
                                        _logger.Info($"[Auto-Season-Request] Found existing request for season {seasonNumber}");
                                        break;
                                    }
                                }
                                if (hasRequest) break;
                            }
                        }
                    }
                    else
                    {
                        _logger.Info($"[Auto-Season-Request] No mediaInfo or no requests found for TMDB ID {tmdbId}");
                    }

                    if (root.TryGetProperty("seasons", out var seasonsArray))
                    {
                        foreach (var season in seasonsArray.EnumerateArray())
                        {
                            if (season.TryGetProperty("seasonNumber", out var seasonNumProp) &&
                                seasonNumProp.GetInt32() == seasonNumber)
                            {
                                var status = new SeasonStatus();
                                if (season.TryGetProperty("status", out var statusProp))
                                {
                                    var statusValue = statusProp.GetInt32();
                                    status.IsAvailable = statusValue == 5;
                                    _logger.Info($"[Auto-Season-Request] Jellyseerr Season {seasonNumber} raw status code: {statusValue} (5 = available)");
                                }

                                status.IsRequested = hasRequest;

                                _logger.Info($"[Auto-Season-Request] Season {seasonNumber} final status from Jellyseerr: Available={status.IsAvailable}, Requested={status.IsRequested}");
                                return status;
                            }
                        }
                    }
                }

                _logger.Info($"[Auto-Season-Request] Season {seasonNumber} not found in Jellyseerr response");
                return null;
            }
            catch (Exception ex)
            {
                _logger.Warning($"[Auto-Season-Request] Error querying Jellyseerr: {ex.Message}");
            }

            return null;
        }

        // Calculates remaining unwatched episodes
        private int CalculateRemainingEpisodes(
            List<BaseItem> episodes,
            JUser user)
        {
            int remainingEpisodes = 0;

            foreach (var episode in episodes)
            {
                var userData = _userDataManager.GetUserData(user, episode);

                // If episode hasn't been watched (completed)
                if (userData == null || !userData.Played)
                {
                    remainingEpisodes++;
                }
            }

            return remainingEpisodes;
        }

        // Gets TMDB ID from series metadata
        private string? GetTmdbId(Series series)
        {
            if (series.ProviderIds.TryGetValue("Tmdb", out var tmdbId))
            {
                return tmdbId;
            }
            return null;
        }

        // Requests the next season from Jellyseerr
        private async Task<bool> RequestNextSeason(string tmdbId, int seasonNumber, string jellyfinUserId)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
            {
                _logger.Warning("[Auto-Season-Request] Jellyseerr configuration is missing");
                return false;
            }

            // Get Jellyseerr user ID
            var jellyseerrUserId = await GetJellyseerrUserId(jellyfinUserId);
            if (string.IsNullOrEmpty(jellyseerrUserId))
            {
                _logger.Warning($"[Auto-Season-Request] Could not find Jellyseerr user for Jellyfin user {jellyfinUserId}");
                return false;
            }

            var urls = GetConfiguredUrls(config.JellyseerrUrls);
            var httpClient = Shared.Seerr.SeerrHttpHelper.CreateClient(_httpClientFactory);

            foreach (var url in urls)
            {
                try
                {
                    var requestUri = $"{url.Trim().TrimEnd('/')}/api/v1/request";

                    var requestBody = new
                    {
                        mediaType = "tv",
                        mediaId = int.Parse(tmdbId),
                        seasons = new[] { seasonNumber }
                    };

                    var jsonContent = JsonSerializer.Serialize(requestBody);

                    using var request = Shared.Seerr.SeerrHttpHelper.BuildRequest(
                        HttpMethod.Post, requestUri, config.JellyseerrApiKey, jellyseerrUserId, jsonContent);
                    using var response = await httpClient.SendAsync(request);
                    var (_, error) = await Shared.Seerr.SeerrHttpHelper.ReadResponseAsync(response, requestUri);

                    if (error == null)
                    {
                        return true;
                    }
                    _logger.Warning($"[Auto-Season-Request] Jellyseerr request failed: code={error.Code} status={error.HttpStatus} cf-ray={error.CfRay} — {error.Message}");
                }
                catch (Exception ex)
                {
                    _logger.Error($"[Auto-Season-Request] Exception requesting season from Jellyseerr at {url}: {ex.Message}");
                }
            }

            return false;
        }

        // Gets the Jellyseerr user ID for a Jellyfin user
        private async Task<string?> GetJellyseerrUserId(string jellyfinUserId)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
            {
                return null;
            }

            var normalizedJellyfinUserId = NormalizeUserId(jellyfinUserId);

            lock (_userIdCacheLock)
            {
                if (_jellyseerrUserIdCache.TryGetValue(normalizedJellyfinUserId, out var cached) &&
                    DateTime.UtcNow - cached.CachedAt < GetJellyseerrUserIdCacheTtl())
                {
                    return cached.JellyseerrUserId;
                }
            }

            var urls = GetConfiguredUrls(config.JellyseerrUrls);
            var httpClient = Shared.Seerr.SeerrHttpHelper.CreateClient(_httpClientFactory);

            foreach (var url in urls)
            {
                try
                {
                    var requestUri = $"{url.Trim().TrimEnd('/')}/api/v1/user?take=1000";
                    using var request = Shared.Seerr.SeerrHttpHelper.BuildRequest(
                        HttpMethod.Get, requestUri, config.JellyseerrApiKey);
                    using var response = await httpClient.SendAsync(request);
                    var (content, error) = await Shared.Seerr.SeerrHttpHelper.ReadResponseAsync(response, requestUri);

                    if (error == null && content != null)
                    {
                        var usersResponse = JsonSerializer.Deserialize<JsonElement>(content);

                        if (usersResponse.TryGetProperty("results", out var usersArray))
                        {
                            foreach (var userElement in usersArray.EnumerateArray())
                            {
                                if (userElement.TryGetProperty("jellyfinUserId", out var jfUserId) &&
                                    userElement.TryGetProperty("id", out var id))
                                {
                                    var jellyseerrJfUserId = jfUserId.GetString();
                                    if (!string.IsNullOrEmpty(jellyseerrJfUserId))
                                    {
                                        // Normalize both IDs for comparison (remove dashes)
                                        var normalizedJellyseerrId = jellyseerrJfUserId.Replace("-", "").ToLowerInvariant();

                                        if (normalizedJellyseerrId == normalizedJellyfinUserId)
                                        {
                                            var jellyseerrUserId = id.GetInt32().ToString();
                                            lock (_userIdCacheLock)
                                            {
                                                _jellyseerrUserIdCache[normalizedJellyfinUserId] = (jellyseerrUserId, DateTime.UtcNow);
                                            }
                                            return jellyseerrUserId;
                                        }
                                    }
                                }
                            }
                            _logger.Warning($"[Auto-Season-Request] No Jellyseerr user found for Jellyfin user {jellyfinUserId}");
                        }
                    }
                    else if (error != null)
                    {
                        _logger.Warning($"[Auto-Season-Request] Failed to fetch users from Jellyseerr: code={error.Code} status={error.HttpStatus} cf-ray={error.CfRay} — {error.Message}");
                    }
                }
                catch (Exception ex)
                {
                    _logger.Error($"[Auto-Season-Request] Exception while trying to get Jellyseerr user ID from {url}: {ex.Message}");
                }
            }

            return null;
        }
    }
}
