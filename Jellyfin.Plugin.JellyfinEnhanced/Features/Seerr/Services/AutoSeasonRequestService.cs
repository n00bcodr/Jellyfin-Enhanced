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
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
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
        private readonly AutoRequestSender _sender;
        // Series details from Seerr, to count a season's episodes without asking again for every episode played:
        // the expired ones leave on the next read or write, and past the budget the oldest do.
        private const long MaxSeriesDetailsBytes = 8L * 1024 * 1024;
        private readonly Shared.Seerr.SeerrResponseCache _seriesDetails = new(MaxSeriesDetailsBytes);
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
            _sender = new AutoRequestSender(httpClientFactory, logger, "[Auto-Season-Request]", config => config.AutoSeasonRequestEnabled);
        }

        private async Task<string?> GetSeriesDetailsJsonAsync(string tmdbId)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
            {
                return null;
            }

            var cacheKey = $"{Shared.Seerr.SeerrCaches.SourceOf(config.JellyseerrUrls, config.JellyseerrApiKey)}:{tmdbId}";
            var cacheEnabled = !config.JellyseerrDisableCache;

            if (cacheEnabled && _seriesDetails.TryGet(cacheKey, Shared.Seerr.SeerrCaches.GetResponseCacheTtl, out var cached))
            {
                return cached;
            }

            string? content;
            if (cacheEnabled)
            {
                var task = _seriesDetailsInFlight.GetOrAdd(cacheKey, _ => FetchSeriesDetailsAsync(config, tmdbId));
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
                    _seriesDetails.Set(cacheKey, content, Shared.Seerr.SeerrCaches.GetResponseCacheTtl);
                }
            }
            else
            {
                content = await FetchSeriesDetailsAsync(config, tmdbId);
            }

            return content;
        }

        // The details of a show as Seerr gives them now, from the first address that has them. None when none does.
        private async Task<string?> FetchSeriesDetailsAsync(Configuration.PluginConfiguration config, string tmdbId)
        {
            var urls = Shared.Seerr.SeerrAddresses.Parse(config.JellyseerrUrls, Shared.Seerr.SeerrAddressSeparators.LinesAndCommas);
            var httpClient = Shared.Seerr.SeerrHttpHelper.CreateClient(_httpClientFactory);

            foreach (var url in urls)
            {
                try
                {
                    var requestUrl = $"{url}/api/v1/tv/{tmdbId}";
                    using var request = Shared.Seerr.SeerrHttpHelper.BuildRequest(
                        HttpMethod.Get, requestUrl, config.JellyseerrApiKey);
                    using var response = await httpClient.SendAsync(request);
                    var (content, error) = await Shared.Seerr.SeerrHttpHelper.ReadDocumentAsync(response, requestUrl, "id");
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

            if (Shared.Seerr.SeerrUserLookup.IsJellyseerrImportBlocked(user.Id.ToString("N"), config))
            {
                _logger.Debug($"[Auto-Season-Request] {user.Username} is a blocked user; nothing is looked up or requested");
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
            // The specials are no season that another one follows.
            if (seasonNumber <= 0) return;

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
                    OrderBy = new[] { (ItemSortBy.ParentIndexNumber, JSortOrder.Ascending), (ItemSortBy.IndexNumber, JSortOrder.Ascending) },
                    DtoOptions = LibraryReads.WithProviderIds,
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
                var states = _userDataManager.WatchStates(user, episodesBeforeCurrent);
                var unwatchedBeforeCurrent = episodesBeforeCurrent.Where(e =>
                {
                    var userData = states.GetValueOrDefault(e.Id);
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
            // The watcher's parental limit refuses this request as it refuses their manual one (fails closed).
            if (int.TryParse(tmdbId, System.Globalization.NumberStyles.Integer, System.Globalization.CultureInfo.InvariantCulture, out var seriesTmdbId)
                && await _parentalFilter.IsBlockedAsync("tv", seriesTmdbId, user.Id.ToString("N")).ConfigureAwait(false))
            {
                _logger.Info($"[Auto-Season-Request] Not requesting what follows '{series.Name}' S{currentSeasonNumber} for {user.Username}: outside their parental limit");
                return;
            }

            // Check in-memory cache first (fast path to avoid redundant API calls)
            // Uses a sentinel pattern: write the entry before async work so concurrent
            // callers see it immediately, then remove on failure to allow retries.
            var cacheKey = $"{tmdbId}_after_S{currentSeasonNumber}";
            lock (_requestCacheLock)
            {
                // Clean up expired entries
                var expiredKeys = _requestedSeasons.Where(kvp => (DateTime.Now - kvp.Value).TotalHours > 1)
                    .Select(kvp => kvp.Key).ToList();
                foreach (var key in expiredKeys) _requestedSeasons.Remove(key);

                if (_requestedSeasons.ContainsKey(cacheKey))
                {
                    _logger.Debug($"[Auto-Season-Request] Already requested what follows S{currentSeasonNumber} for TMDB {tmdbId} (cached)");
                    return;
                }

                // Reserve the slot so concurrent callers see it immediately
                _requestedSeasons[cacheKey] = DateTime.Now;
            }

            // The next season there is: seasons can carry years, and a year can be left out.
            var (nextSeasonNumber, nextSeasonEpisodeCount) = await GetNextSeasonFromTmdb(tmdbId, currentSeasonNumber);

            if (nextSeasonEpisodeCount <= 0)
            {
                _logger.Info($"[Auto-Season-Request] No season after {currentSeasonNumber} has started yet - not requesting");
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

            if (jellyseerrStatus.IsKnown)
            {
                _logger.Debug($"[Auto-Season-Request] Seerr already has season {nextSeasonNumber} of '{series.Name}' (pending, processing, available or blocklisted)");
                return;
            }

            if (jellyseerrStatus.IsRequested)
            {
                _logger.Debug($"[Auto-Season-Request] Season {nextSeasonNumber} already requested in Jellyseerr for '{series.Name}'");
                return;
            }

            // Season exists, not available, not requested - proceed with request
            var result = await RequestNextSeason(tmdbId, nextSeasonNumber, user.Id.ToString());

            if (result == AutoRequestResult.Requested)
            {
                _logger.Info($"[Auto-Season-Request] ✓ Requested '{series.Name}' S{nextSeasonNumber} (TMDB: {tmdbId}) for {user.Username}");
            }
            else if (result == AutoRequestResult.NothingToRequest)
            {
                _logger.Info($"[Auto-Season-Request] Seerr had nothing to request for '{series.Name}' S{nextSeasonNumber} (TMDB: {tmdbId}); it is already there or requested");
            }
            else
            {
                // Remove sentinel so a future attempt can retry: it reads the season's status in Seerr first
                lock (_requestCacheLock)
                {
                    _requestedSeasons.Remove(cacheKey);
                }
                _logger.Warning(result == AutoRequestResult.Unknown
                    ? $"[Auto-Season-Request] Seerr gave no clear answer to the request for '{series.Name}' S{nextSeasonNumber} for {user.Username}; it may have been made"
                    : $"[Auto-Season-Request] ✗ Failed to request '{series.Name}' S{nextSeasonNumber} for {user.Username}");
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

        // The first season after this one and its episodes; none of them when there is no such season, or nobody can say.
        private async Task<(int Number, int Episodes)> GetNextSeasonFromTmdb(string tmdbId, int seasonNumber)
        {
            try
            {
                var content = await GetSeriesDetailsJsonAsync(tmdbId);
                if (string.IsNullOrEmpty(content)) return default;
                using var doc = JsonDocument.Parse(content);
                return !doc.RootElement.TryGetProperty("seasons", out var seasons) ? default : seasons.EnumerateArray()
                    .Where(season => season.TryGetProperty("seasonNumber", out var number) && number.GetInt32() > seasonNumber)
                    .Select(season => (Number: season.GetProperty("seasonNumber").GetInt32(), Episodes: season.TryGetProperty("episodeCount", out var count) ? count.GetInt32() : 0))
                    .OrderBy(season => season.Number).FirstOrDefault();
            }
            catch (Exception ex)
            {
                _logger.Warning($"[Auto-Season-Request] Error reading the seasons of TMDB {tmdbId}: {ex.Message}");
                return default;
            }
        }

        // Jellyseerr season status
        private class SeasonStatus
        {
            public bool IsKnown { get; set; } // pending, processing, partly or fully available, or blocklisted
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
                var content = await FetchSeriesDetailsAsync(config, tmdbId);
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
                        // Says nothing about the numbers: a season can be called 2025. The list below knows which there are.
                        _logger.Info($"[Auto-Season-Request] Jellyseerr reports {totalSeasons} total seasons for TMDB ID {tmdbId}");
                    }

                    bool hasRequest = false;
                    if (root.TryGetProperty("mediaInfo", out var mediaInfoElement) &&
                        mediaInfoElement.ValueKind == JsonValueKind.Object &&
                        mediaInfoElement.TryGetProperty("requests", out var requestsArray))
                    {
                        _logger.Info($"[Auto-Season-Request] Jellyseerr reports {requestsArray.GetArrayLength()} request(s) for TMDB ID {tmdbId}");
                        long newest = 0;
                        foreach (var request in requestsArray.EnumerateArray())
                        {
                            // This service asks for the regular copy; a request for the 4K one is another request.
                            if (request.TryGetProperty("is4k", out var is4k) && is4k.ValueKind == JsonValueKind.True)
                            {
                                continue;
                            }

                            if (!request.TryGetProperty("seasons", out var requestSeasons)
                                || !requestSeasons.EnumerateArray().Any(season => season.TryGetProperty("seasonNumber", out var number) && number.GetInt32() == seasonNumber))
                            {
                                continue;
                            }

                            // The newest request for the season decides: the one with the highest id.
                            var requestId = request.TryGetProperty("id", out var id) && id.ValueKind == JsonValueKind.Number ? id.GetInt64() : 0;
                            if (requestId < newest)
                            {
                                continue;
                            }

                            newest = requestId;
                            // A finished request stays in the list and brings nothing any more: what became of its season is in the
                            // season's own state. (Seerr takes a new request then. A declined one still counts: somebody said no.)
                            hasRequest = !(request.TryGetProperty("status", out var requestStatus) && requestStatus.ValueKind == JsonValueKind.Number
                                && requestStatus.GetInt32() == RequestRemovalPlanner.RequestCompleted);
                        }

                        if (hasRequest)
                        {
                            _logger.Info($"[Auto-Season-Request] Found existing request for season {seasonNumber}");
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
                                var status = new SeasonStatus { IsKnown = IsSeasonKnown(mediaInfoElement, seasonNumber), IsRequested = hasRequest };

                                _logger.Info($"[Auto-Season-Request] Season {seasonNumber} final status from Jellyseerr: Known={status.IsKnown}, Requested={status.IsRequested}");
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

        // Gets TMDB ID from series metadata
        private string? GetTmdbId(Series series)
        {
            if (series.ProviderIds.TryGetValue("Tmdb", out var tmdbId))
            {
                return tmdbId;
            }
            return null;
        }

        // Whether Seerr has the season in its regular quality. The seasons of the answer itself are TMDB's and say
        // nothing about that; Seerr's own state is in mediaInfo, for the seasons it has dealt with.
        private static bool IsSeasonKnown(JsonElement mediaInfo, int seasonNumber)
        {
            const int Unknown = 1;
            const int Deleted = 7;
            if (mediaInfo.ValueKind != JsonValueKind.Object
                || !mediaInfo.TryGetProperty("seasons", out var seasons)
                || seasons.ValueKind != JsonValueKind.Array)
            {
                return false;
            }

            foreach (var season in seasons.EnumerateArray())
            {
                if (season.TryGetProperty("seasonNumber", out var number) && number.GetInt32() == seasonNumber)
                {
                    return season.TryGetProperty("status", out var status) && status.GetInt32() is not Unknown and var known
                        && (known != Deleted || IsDownloading(mediaInfo, seasonNumber));
                }
            }

            return false;
        }

        // A deleted season stays one in Seerr until its new files are in the library, also while they download.
        private static bool IsDownloading(JsonElement mediaInfo, int seasonNumber)
            => mediaInfo.TryGetProperty("downloadStatus", out var downloads) && downloads.ValueKind == JsonValueKind.Array
                && downloads.EnumerateArray().Any(download => download.TryGetProperty("episode", out var episode) && episode.ValueKind == JsonValueKind.Object
                    && episode.TryGetProperty("seasonNumber", out var season) && season.ValueKind == JsonValueKind.Number && season.GetInt32() == seasonNumber);

        // Requests the next season from Jellyseerr
        private async Task<AutoRequestResult> RequestNextSeason(string tmdbId, int seasonNumber, string jellyfinUserId)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
            {
                _logger.Warning("[Auto-Season-Request] Jellyseerr configuration is missing");
                return AutoRequestResult.NotSent;
            }

            if (!int.TryParse(tmdbId, out var mediaId))
            {
                _logger.Warning($"[Auto-Season-Request] '{tmdbId}' is not a TMDB ID");
                return AutoRequestResult.NotSent;
            }

            return await _sender.SendAsync(jellyfinUserId, new { mediaType = "tv", mediaId, seasons = new[] { seasonNumber } }, config);
        }
    }
}
