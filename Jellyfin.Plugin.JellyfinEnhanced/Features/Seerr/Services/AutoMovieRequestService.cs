using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using Jellyfin.Data.Enums;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Querying;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using static Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental.SeerrParentalFilter;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services
{
    public class AutoMovieRequestService
    {
        private readonly IHttpClientFactory _httpClientFactory;
        private readonly Logger _logger;
        private readonly IUserManager _userManager;
        private readonly Shared.Parental.SeerrParentalFilter _parentalFilter;

        private static readonly TimeSpan TmdbTimeout = TimeSpan.FromSeconds(15);

        // Track which movies have already been requested to avoid duplicates (with timestamps for expiry)
        private readonly Dictionary<string, Dictionary<string, DateTime>> _requestedMovies = new();
        private readonly object _movieCacheLock = new();
        private readonly AutoRequestSender _sender;

        // 4K flag per Radarr server id from Seerr's /service/radarr, cached briefly so custom-mode
        // requests don't re-read the server list every time. Keyed by the configured Seerr URLs and a
        // hash of the API key, so a credential change behind the same URL drops the cached list.
        private static readonly TimeSpan RadarrServerCacheTtl = TimeSpan.FromMinutes(5);
        private (string Urls, string ApiKeyHash, Dictionary<int, bool> Is4kById, DateTime CachedAt)? _radarrServerCache;
        private readonly object _radarrServerCacheLock = new();

        // The Seerr that was last said not to get the numbers of another one.
        private string? _toldOf;

        public AutoMovieRequestService(
            IHttpClientFactory httpClientFactory,
            Logger logger,
            IUserManager userManager,
            Shared.Parental.SeerrParentalFilter parentalFilter)
        {
            _httpClientFactory = httpClientFactory;
            _logger = logger;
            _userManager = userManager;
            _parentalFilter = parentalFilter;
            _sender = new AutoRequestSender(httpClientFactory, logger, "[Auto-Movie-Request]", config => config.AutoMovieRequestEnabled);
        }

        /// <summary>
        /// Checks a movie to determine if the next movie in collection should be requested.
        /// Event-driven entry point called when a user starts watching a movie.
        /// </summary>
        /// <param name="movieItem">The movie being watched.</param>
        /// <param name="userId">Who watches it.</param>
        /// <returns>False when TMDB or Seerr gave no answer to which movie is next, or to its age rating for a watcher with a limit: nothing was asked for, and it may be tried again.</returns>
        public async Task<bool> CheckMovieForCollectionRequestAsync(BaseItem movieItem, Guid userId)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.AutoMovieRequestEnabled || !config.JellyseerrEnabled)
            {
                return true;
            }

            if (string.IsNullOrEmpty(config.TMDB_API_KEY))
            {
                _logger.Warning("[Auto-Movie-Request] TMDB API key is not configured. Auto movie requests require TMDB API access.");
                return true;
            }

            var user = _userManager.GetUserById(userId);
            if (user == null)
            {
                return true;
            }

            if (Shared.Seerr.SeerrUserLookup.IsJellyseerrImportBlocked(user.Id.ToString("N"), config))
            {
                _logger.Debug($"[Auto-Movie-Request] {user.Username} is a blocked user; nothing is looked up or requested");
                return true;
            }

            // Ensure this is a movie
            var movie = movieItem as Movie;
            if (movie == null)
            {
                return true;
            }

            // Get TMDB ID
            var tmdbId = GetTmdbId(movie);
            if (string.IsNullOrEmpty(tmdbId))
            {
                _logger.Debug($"[Auto-Movie-Request] '{movie.Name}' has no TMDB ID");
                return true;
            }

            // Get collection info from TMDB
            var (collectionInfo, tmdbAnswered) = await GetTmdbCollectionIdAsync(tmdbId);
            if (collectionInfo == null)
            {
                // _logger.Debug($"[Auto-Movie-Request] '{movie.Name}' is not part of a TMDB collection");
                return tmdbAnswered;
            }

            _logger.Info($"[Auto-Movie-Request] '{movie.Name}' is part of {collectionInfo.Name} (TMDB collection {collectionInfo.Id})");

            // Get collection details from Jellyseerr
            var (nextMovieInfo, seerrAnswered) = await GetNextMovieInCollectionAsync(collectionInfo.Id, tmdbId);
            if (nextMovieInfo == null)
            {
                // _logger.Debug($"[Auto-Movie-Request] No next movie found or next movie is already available/requested");
                return seerrAnswered;
            }

            // The watcher's parental limit refuses this request as it refuses their manual one (fails closed).
            if (_parentalFilter.TryGetRestrictedPolicy(user.Id.ToString("N"), out var limit))
            {
                var check = await _parentalFilter.CheckTitleAsync("movie", nextMovieInfo.TmdbId, limit, default).ConfigureAwait(false);
                if (check != TitleCheck.Permitted)
                {
                    var why = check == TitleCheck.Blocked ? "outside their parental limit" : "whether it is within their parental limit could not be read";
                    _logger.Info($"[Auto-Movie-Request] Not requesting '{nextMovieInfo.Title}' (TMDB {nextMovieInfo.TmdbId}) for {user.Username}: {why}");
                    return check == TitleCheck.Blocked;
                }
            }

            // Check if we've already requested this movie (in-memory cache with 1-hour expiry)
            // Uses a sentinel pattern: write the entry before async work so concurrent
            // callers see it immediately, then remove on failure to allow retries.
            var requestKey = $"{user.Id}_{nextMovieInfo.TmdbId}";
            lock (_movieCacheLock)
            {
                // Clean up expired entries across all users
                foreach (var cachedUserId in _requestedMovies.Keys.ToList())
                {
                    var expired = _requestedMovies[cachedUserId]
                        .Where(kvp => (DateTime.Now - kvp.Value).TotalHours >= 1)
                        .Select(kvp => kvp.Key).ToList();
                    foreach (var key in expired) _requestedMovies[cachedUserId].Remove(key);
                    if (_requestedMovies[cachedUserId].Count == 0) _requestedMovies.Remove(cachedUserId);
                }

                if (!_requestedMovies.ContainsKey(user.Id.ToString()))
                {
                    _requestedMovies[user.Id.ToString()] = new Dictionary<string, DateTime>();
                }

                if (_requestedMovies[user.Id.ToString()].ContainsKey(requestKey))
                {
                    _logger.Debug($"[Auto-Movie-Request] Already requested '{nextMovieInfo.Title}' (cached)");
                    return true;
                }

                // Reserve the slot so concurrent callers see it immediately
                _requestedMovies[user.Id.ToString()][requestKey] = DateTime.Now;
            }

            // Resolve quality profile settings based on configuration mode
            // The settings of one moment: the numbers are not sent to another Seerr that is saved meanwhile.
            config = JellyfinEnhanced.Instance?.Configuration ?? config;
            var (qualitySettings, qualityAnswered) = await ResolveQualityProfileAsync(config, tmdbId);
            if (!qualityAnswered)
            {
                // Made now, the request would ask for the usual quality instead of the one that was chosen.
                lock (_movieCacheLock)
                {
                    if (_requestedMovies.ContainsKey(user.Id.ToString()))
                    {
                        _requestedMovies[user.Id.ToString()].Remove(requestKey);
                    }
                }
                _logger.Info($"[Auto-Movie-Request] Not requesting '{nextMovieInfo.Title}' (TMDB {nextMovieInfo.TmdbId}) yet: the quality to request it in could not be read from Seerr");
                return false;
            }

            // A 4K request is tracked in Seerr's status4k, not status, so the collection check above
            // can't see it. Treat a pending, processing or available 4K copy as already requested when
            // this request is 4K too, or for any request when the admin chose to skip those movies.
            if ((qualitySettings?.Is4k == true || config.AutoMovieRequestSkipIf4k) && nextMovieInfo.Status4k is 2 or 3 or 5)
            {
                lock (_movieCacheLock)
                {
                    if (_requestedMovies.ContainsKey(user.Id.ToString()))
                    {
                        _requestedMovies[user.Id.ToString()].Remove(requestKey);
                    }
                }
                _logger.Debug($"[Auto-Movie-Request] Next movie already available or requested in 4K (status4k: {nextMovieInfo.Status4k})");
                return true;
            }

            // Request the movie
            var result = await RequestMovie(config, nextMovieInfo.TmdbId, user.Id.ToString(), qualitySettings);

            if (result is AutoRequestResult.Requested or AutoRequestResult.NothingToRequest)
            {
                _logger.Info($"[Auto-Movie-Request] ✓ Requested '{nextMovieInfo.Title}' (TMDB {nextMovieInfo.TmdbId}) for {user.Username}");
            }
            else
            {
                // Remove sentinel so a future attempt can retry: it reads the title's status in Seerr first
                lock (_movieCacheLock)
                {
                    if (_requestedMovies.ContainsKey(user.Id.ToString()))
                    {
                        _requestedMovies[user.Id.ToString()].Remove(requestKey);
                    }
                }
                _logger.Warning(result == AutoRequestResult.Unknown
                    ? $"[Auto-Movie-Request] Seerr gave no clear answer to the request for '{nextMovieInfo.Title}' (TMDB {nextMovieInfo.TmdbId}) for {user.Username}; it may have been made"
                    : $"[Auto-Movie-Request] ✗ Failed to request '{nextMovieInfo.Title}' (TMDB {nextMovieInfo.TmdbId}) for {user.Username}");
            }

            return true;
        }

        // Whether an error status is an answer to the question. A server that is overloaded or broken has not answered.
        private static bool IsAnswer(int status) => status is >= 400 and < 500 and not 408 and not 429;

        private static bool IsNotDeclined(JsonElement request)
            => !(request.TryGetProperty("status", out var status) && status.ValueKind == JsonValueKind.Number
                && status.GetInt32() == RequestRemovalPlanner.RequestDeclined);

        // Seerr's status of one copy, null when it says none. A deleted movie (7) stays one until its new file is in the library, so one
        // that is downloading counts as processing (3), as on JE's request button.
        private static int? StatusOf(JsonElement mediaInfo, string status, string downloads)
        {
            if (!mediaInfo.TryGetProperty(status, out var value) || value.ValueKind != JsonValueKind.Number) return null;
            var number = value.GetInt32();
            return number == 7 && mediaInfo.TryGetProperty(downloads, out var list) && list.ValueKind == JsonValueKind.Array && list.GetArrayLength() > 0 ? 3 : number;
        }

        // Whether it is Seerr that refused. A sign-in in front of it, or another page at its address, has not answered for it.
        private static bool IsAnswer(Shared.Seerr.SeerrError error) => error.Code == Shared.Seerr.SeerrErrorCode.UpstreamError && IsAnswer(error.HttpStatus);

        // Collection info from TMDB
        private class CollectionInfo
        {
            public int Id { get; set; }
            public string Name { get; set; } = string.Empty;
        }

        // Movie info with title
        private class MovieInfo
        {
            public int TmdbId { get; set; }
            public string Title { get; set; } = string.Empty;
            public int? Status4k { get; set; }
        }

        // Quality profile settings for Jellyseerr requests
        private class QualityProfileSettings
        {
            public int? ServerId { get; set; }
            public int? ProfileId { get; set; }
            public string? RootFolder { get; set; }
            public bool Is4k { get; set; }
        }

        // Gets TMDB collection ID and name for a movie, and whether TMDB answered (a movie in no collection has none)
        private async Task<(CollectionInfo? Collection, bool Answered)> GetTmdbCollectionIdAsync(string tmdbId)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || string.IsNullOrEmpty(config.TMDB_API_KEY))
            {
                return (null, true);
            }

            try
            {
                using var httpClient = Shared.Arr.PublicServiceHttp.CreateClient(_httpClientFactory, TmdbTimeout);
                var requestUrl = $"https://api.themoviedb.org/3/movie/{tmdbId}?api_key={Uri.EscapeDataString(config.TMDB_API_KEY.Trim())}";

                using var response = await httpClient.GetAsync(requestUrl);
                if (!response.IsSuccessStatusCode)
                {
                    _logger.Debug($"[Auto-Movie-Request] TMDB returned {response.StatusCode} for movie {tmdbId}");
                    return (null, IsAnswer((int)response.StatusCode));
                }

                var content = await response.Content.ReadAsStringAsync();
                using (JsonDocument doc = JsonDocument.Parse(content))
                {
                    var root = doc.RootElement;
                    if (root.TryGetProperty("belongs_to_collection", out var collectionProp))
                    {
                        if (collectionProp.ValueKind != JsonValueKind.Null &&
                            collectionProp.TryGetProperty("id", out var idProp) &&
                            collectionProp.TryGetProperty("name", out var nameProp))
                        {
                            return (new CollectionInfo
                            {
                                Id = idProp.GetInt32(),
                                Name = nameProp.GetString() ?? "Unknown Collection"
                            }, true);
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                _logger.Warning($"[Auto-Movie-Request] Error querying TMDB: {ex.Message}");
                return (null, false);
            }

            return (null, true);
        }

        // Gets next movie in collection from Jellyseerr collection endpoint, and whether Seerr answered (there may be none to ask for)
        private async Task<(MovieInfo? Movie, bool Answered)> GetNextMovieInCollectionAsync(int collectionId, string currentTmdbId)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
            {
                return (null, true);
            }

            var answered = false;
            try
            {
                var urls = Shared.Seerr.SeerrAddresses.Parse(config.JellyseerrUrls, Shared.Seerr.SeerrAddressSeparators.LinesAndCommas);
                var httpClient = Shared.Seerr.SeerrHttpHelper.CreateClient(_httpClientFactory);

                foreach (var url in urls)
                {
                    var requestUrl = $"{url}/api/v1/collection/{collectionId}";

                    try
                    {
                        using var request = Shared.Seerr.SeerrHttpHelper.BuildRequest(
                            HttpMethod.Get, requestUrl, config.JellyseerrApiKey);
                        using var response = await httpClient.SendAsync(request);
                        var (content, error) = await Shared.Seerr.SeerrHttpHelper.ReadResponseAsync(response, requestUrl);
                        if (error != null)
                        {
                            _logger.Debug($"[Auto-Movie-Request] Jellyseerr collection fetch failed: code={error.Code} status={error.HttpStatus} cf-ray={error.CfRay}");
                            answered |= IsAnswer(error);
                            continue;
                        }

                        using (JsonDocument doc = JsonDocument.Parse(content!))
                        {
                            var root = doc.RootElement;

                            if (root.TryGetProperty("parts", out var partsArray))
                            {
                                int? currentIndex = null;
                                int? nextIndex = null;

                                // Find current movie and next movie
                                var parts = partsArray.EnumerateArray().ToList();
                                for (int i = 0; i < parts.Count; i++)
                                {
                                    var part = parts[i];
                                    if (part.TryGetProperty("id", out var idProp) && idProp.GetInt32().ToString() == currentTmdbId)
                                    {
                                        currentIndex = i;
                                        break;
                                    }
                                }

                                if (currentIndex.HasValue && currentIndex.Value < parts.Count - 1)
                                {
                                    nextIndex = currentIndex.Value + 1;
                                    var nextPart = parts[nextIndex.Value];

                                    // Check if next movie is available or already requested
                                    int? status4k = null;
                                    if (nextPart.TryGetProperty("mediaInfo", out var mediaInfo))
                                    {
                                        // The 4K copy's status; checked once the request's own quality is known
                                        status4k = StatusOf(mediaInfo, "status4k", "downloadStatus4k");
                                        var statusValue = StatusOf(mediaInfo, "status", "downloadStatus");
                                        // 5 = available, 2 = pending, 3 = processing
                                        if (statusValue is 5 or 2 or 3)
                                        {
                                            _logger.Debug($"[Auto-Movie-Request] Next movie already available or requested (status: {statusValue})");
                                            return (null, true);
                                        }
                                    }

                                    // Check release date if configured
                                    if (config.AutoMovieRequestCheckReleaseDate && nextPart.TryGetProperty("releaseDate", out var releaseDateProp))
                                    {
                                        var releaseDateStr = releaseDateProp.GetString();
                                        // Seerr sends ISO dates ("2001-01-01"); a culture-sensitive parse reads the year
                                        // in the server's calendar (Persian, Thai Buddhist) and misjudges the release.
                                        // A date-only value parses as the server's local midnight, so a title counts as
                                        // released from the start of its release day in the server's time zone.
                                        if (!string.IsNullOrEmpty(releaseDateStr) && DateTime.TryParse(releaseDateStr, System.Globalization.CultureInfo.InvariantCulture,
                                            System.Globalization.DateTimeStyles.None, out var releaseDate))
                                        {
                                            if (releaseDate > DateTime.Now)
                                            {
                                                _logger.Debug($"[Auto-Movie-Request] Next movie is not yet released (release date: {releaseDateStr}), skipping");
                                                return (null, true);
                                            }
                                        }
                                    }

                                    // Return next movie's TMDB ID and title
                                    if (nextPart.TryGetProperty("id", out var nextIdProp) &&
                                        nextPart.TryGetProperty("title", out var titleProp))
                                    {
                                        return (new MovieInfo
                                        {
                                            TmdbId = nextIdProp.GetInt32(),
                                            Title = titleProp.GetString() ?? "Unknown Title",
                                            Status4k = status4k
                                        }, true);
                                    }
                                }
                                else
                                {
                                    // _logger.Debug($"[Auto-Movie-Request] Current movie is the last in collection or not found");
                                    return (null, true);
                                }
                            }
                        }
                    }
                    catch (Exception ex)
                    {
                        _logger.Debug($"[Auto-Movie-Request] Error checking Jellyseerr at {url}: {ex.Message}");
                        continue;
                    }
                }
            }
            catch (Exception ex)
            {
                _logger.Warning($"[Auto-Movie-Request] Error querying Jellyseerr collection: {ex.Message}");
            }

            return (null, answered);
        }

        // Gets the quality profile of a movie from its existing Jellyseerr request, and whether Seerr answered (one nobody requested has none)
        private async Task<(QualityProfileSettings? Settings, bool Answered)> GetOriginalMovieQualityProfileAsync(PluginConfiguration config, string tmdbId)
        {
            if (string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
            {
                return (null, true);
            }

            var urls = Shared.Seerr.SeerrAddresses.Parse(config.JellyseerrUrls, Shared.Seerr.SeerrAddressSeparators.LinesAndCommas);
            var httpClient = Shared.Seerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
            var answered = false;

            foreach (var url in urls)
            {
                try
                {
                    var requestUrl = $"{url}/api/v1/movie/{tmdbId}";
                    using var request = Shared.Seerr.SeerrHttpHelper.BuildRequest(
                        HttpMethod.Get, requestUrl, config.JellyseerrApiKey);
                    using var response = await httpClient.SendAsync(request);
                    var (content, error) = await Shared.Seerr.SeerrHttpHelper.ReadDocumentAsync(response, requestUrl, "id");
                    if (error != null)
                    {
                        _logger.Debug($"[Auto-Movie-Request] Quality profile lookup for movie {tmdbId} failed: code={error.Code} status={error.HttpStatus} cf-ray={error.CfRay}");
                        answered |= IsAnswer(error);
                        continue;
                    }

                    using (JsonDocument doc = JsonDocument.Parse(content!))
                    {
                        var root = doc.RootElement;
                        if (root.TryGetProperty("mediaInfo", out var mediaInfo) &&
                            mediaInfo.TryGetProperty("requests", out var requests) &&
                            // A declined request stays in Seerr's list and says nothing about the film's quality.
                            requests.EnumerateArray().FirstOrDefault(IsNotDeclined) is { ValueKind: JsonValueKind.Object } firstRequest)
                        {
                            var settings = new QualityProfileSettings();

                            if (firstRequest.TryGetProperty("profileId", out var profileId) &&
                                profileId.ValueKind == JsonValueKind.Number)
                            {
                                settings.ProfileId = profileId.GetInt32();
                            }
                            if (firstRequest.TryGetProperty("serverId", out var serverId) &&
                                serverId.ValueKind == JsonValueKind.Number)
                            {
                                settings.ServerId = serverId.GetInt32();
                            }
                            if (firstRequest.TryGetProperty("rootFolder", out var rootFolder) &&
                                rootFolder.ValueKind == JsonValueKind.String)
                            {
                                settings.RootFolder = rootFolder.GetString();
                            }
                            if (firstRequest.TryGetProperty("is4k", out var is4k) &&
                                is4k.ValueKind == JsonValueKind.True)
                            {
                                settings.Is4k = true;
                            }

                            // (Seerr's plain 4K button chooses neither a server nor a profile.)
                            if (settings.ProfileId.HasValue || settings.ServerId.HasValue || settings.Is4k)
                            {
                                _logger.Debug($"[Auto-Movie-Request] Found quality profile for TMDB {tmdbId}: profileId={settings.ProfileId}, serverId={settings.ServerId}, rootFolder={settings.RootFolder}, is4k={settings.Is4k}");
                                return (settings, true);
                            }
                        }
                    }

                    _logger.Debug($"[Auto-Movie-Request] No request records found for TMDB {tmdbId} in Jellyseerr");
                    return (null, true);
                }
                catch (HttpRequestException ex)
                {
                    _logger.Debug($"[Auto-Movie-Request] Failed to connect to {url}: {ex.Message}");
                    continue;
                }
                catch (JsonException ex)
                {
                    _logger.Warning($"[Auto-Movie-Request] Invalid response from {url}: {ex.Message}");
                    continue;
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[Auto-Movie-Request] Unexpected error fetching quality profile from {url}: {ex.Message}");
                    continue;
                }
            }

            return (null, answered);
        }

        // Resolves quality profile settings based on configuration mode, and says whether what they depend on could be read
        private async Task<(QualityProfileSettings? Settings, bool Answered)> ResolveQualityProfileAsync(PluginConfiguration config, string watchedTmdbId)
        {
            var mode = config.AutoMovieRequestQualityMode ?? "default";

            if (mode == "original")
            {
                var (settings, answered) = await GetOriginalMovieQualityProfileAsync(config, watchedTmdbId);
                if (!answered) return (null, false);
                if (settings == null)
                {
                    _logger.Warning($"[Auto-Movie-Request] Could not determine quality profile for watched movie TMDB {watchedTmdbId}, falling back to default");
                    return (null, true);
                }

                if (settings.Is4k && config.AutoMovieRequestFallbackOn4k)
                {
                    _logger.Info($"[Auto-Movie-Request] Original movie used a 4K quality profile, falling back to default (AutoMovieRequestFallbackOn4k is enabled)");
                    return (null, true);
                }

                return (settings, true);
            }

            if (mode == "custom")
            {
                var settings = new QualityProfileSettings();
                if (config.AutoMovieRequestCustomServerId >= 0)
                {
                    settings.ServerId = config.AutoMovieRequestCustomServerId;
                }
                if (config.AutoMovieRequestCustomProfileId > 0)
                {
                    settings.ProfileId = config.AutoMovieRequestCustomProfileId;
                }
                if (!string.IsNullOrEmpty(config.AutoMovieRequestCustomRootFolder))
                {
                    settings.RootFolder = config.AutoMovieRequestCustomRootFolder;
                }

                // Only return if at least one value is set
                if (settings.ServerId.HasValue || settings.ProfileId.HasValue || !string.IsNullOrEmpty(settings.RootFolder))
                {
                    if (Shared.Seerr.AutoMovieChoice.IsOfAnotherSeerr(config))
                    {
                        var seerr = Shared.Seerr.AutoMovieChoice.MarkOf(config.JellyseerrApiKey);
                        if (System.Threading.Interlocked.Exchange(ref _toldOf, seerr) != seerr)
                            _logger.Warning("[Auto-Movie-Request] The Radarr server, quality profile and root folder were chosen with another API key of Seerr than the one set now, so they may belong to another Seerr: they are not sent, and Seerr's defaults are used. Choose them again in the settings of Jellyfin Enhanced, under Seerr > Auto Movie Requests.");
                        return (null, true);
                    }

                    // Seerr matches serverId against its 4K or non-4K server list depending on is4k,
                    // so a 4K server has to be requested as a 4K request.
                    if (settings.ServerId.HasValue)
                    {
                        if (await IsRadarrServer4kAsync(config, settings.ServerId.Value) is not { } is4k) return (null, false);
                        settings.Is4k = is4k;
                    }
                    return (settings, true);
                }

                _logger.Warning("[Auto-Movie-Request] Custom quality profile mode selected but no values configured, falling back to default");
                return (null, true);
            }

            // "default" mode or unrecognized - no quality profile settings
            if (mode != "default")
            {
                _logger.Warning($"[Auto-Movie-Request] Unrecognized quality mode '{mode}', treating as default");
            }
            return (null, true);
        }

        // Returns whether the given Radarr server is a 4K server in Seerr, null when the server list could not be read.
        // If the list doesn't contain the id, logs a warning and returns false (request sent without is4k).
        private async Task<bool?> IsRadarrServer4kAsync(PluginConfiguration config, int serverId)
        {
            if (string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
            {
                return false;
            }

            var apiKeyHash = HashApiKey(config.JellyseerrApiKey);
            Dictionary<int, bool>? is4kById = null;
            lock (_radarrServerCacheLock)
            {
                // (A server that a kept list does not have may be new in Seerr.)
                if (_radarrServerCache is { } cached && cached.Is4kById.ContainsKey(serverId) &&
                    cached.Urls == config.JellyseerrUrls &&
                    cached.ApiKeyHash == apiKeyHash &&
                    DateTime.UtcNow - cached.CachedAt < RadarrServerCacheTtl)
                {
                    is4kById = cached.Is4kById;
                }
            }

            if (is4kById == null)
            {
                var httpClient = Shared.Seerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
                var urls = Shared.Seerr.SeerrAddresses.Parse(config.JellyseerrUrls, Shared.Seerr.SeerrAddressSeparators.LinesAndCommas);
                for (var i = 0; i < urls.Length; i++)
                {
                    var url = urls[i];
                    try
                    {
                        var requestUrl = $"{url}/api/v1/service/radarr";
                        using var request = Shared.Seerr.SeerrHttpHelper.BuildRequest(
                            HttpMethod.Get, requestUrl, config.JellyseerrApiKey);
                        using var response = await httpClient.SendAsync(request);
                        var (content, error) = await Shared.Seerr.SeerrHttpHelper.ReadResponseAsync(response, requestUrl);
                        if (error != null)
                        {
                            _logger.Debug($"[Auto-Movie-Request] Radarr server list fetch from Seerr URL #{i + 1} failed: code={error.Code} status={error.HttpStatus} cf-ray={error.CfRay}");
                            continue;
                        }

                        using (JsonDocument doc = JsonDocument.Parse(content!))
                        {
                            if (doc.RootElement.ValueKind != JsonValueKind.Array)
                            {
                                _logger.Debug($"[Auto-Movie-Request] Unexpected Radarr server list from Seerr URL #{i + 1}");
                                continue;
                            }

                            var servers = new Dictionary<int, bool>();
                            foreach (var server in doc.RootElement.EnumerateArray())
                            {
                                if (server.TryGetProperty("id", out var id) && id.ValueKind == JsonValueKind.Number)
                                {
                                    servers[id.GetInt32()] = server.TryGetProperty("is4k", out var is4k) && is4k.ValueKind == JsonValueKind.True;
                                }
                            }
                            is4kById = servers;
                        }

                        lock (_radarrServerCacheLock)
                        {
                            _radarrServerCache = (config.JellyseerrUrls, apiKeyHash, is4kById, DateTime.UtcNow);
                        }
                        break;
                    }
                    catch (Exception ex)
                    {
                        // Exception messages can name the Seerr host and port without a scheme
                        // ("Connection refused (host:5055)"), so log the exception type and HTTP error only.
                        var detail = ex is HttpRequestException httpEx
                            ? $" error={httpEx.HttpRequestError}{(httpEx.StatusCode is { } status ? $" status={(int)status}" : string.Empty)}"
                            : string.Empty;
                        _logger.Debug($"[Auto-Movie-Request] Error reading Radarr server list from Seerr URL #{i + 1}: {ex.GetType().Name}{detail}");
                    }
                }
            }

            if (is4kById == null)
            {
                _logger.Warning($"[Auto-Movie-Request] Could not read the Radarr server list from Jellyseerr; whether custom server {serverId} is a 4K server is not known");
                return null;
            }

            if (!is4kById.TryGetValue(serverId, out var isServer4k))
            {
                _logger.Warning($"[Auto-Movie-Request] Custom Radarr server {serverId} was not found in Jellyseerr; requesting it as a non-4K request");
                return false;
            }

            return isServer4k;
        }

        // Short, non-reversible identity of the Seerr API key for cache keys; never log or store the key.
        private static string HashApiKey(string apiKey)
        {
            return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(apiKey)))[..16];
        }

        // Gets TMDB ID from movie metadata
        private string? GetTmdbId(Movie movie)
        {
            if (movie.ProviderIds.TryGetValue("Tmdb", out var tmdbId))
            {
                return tmdbId;
            }
            return null;
        }

        // Requests a movie from Jellyseerr
        private async Task<AutoRequestResult> RequestMovie(PluginConfiguration config, int tmdbId, string jellyfinUserId, QualityProfileSettings? qualitySettings)
        {
            if (string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
            {
                _logger.Warning("[Auto-Movie-Request] Jellyseerr configuration is missing");
                return AutoRequestResult.NotSent;
            }

            var requestBody = new Dictionary<string, object>
            {
                { "mediaType", "movie" },
                { "mediaId", tmdbId }
            };

            if (qualitySettings != null)
            {
                if (qualitySettings.ServerId.HasValue && qualitySettings.ServerId.Value >= 0)
                    requestBody["serverId"] = qualitySettings.ServerId.Value;
                if (qualitySettings.ProfileId.HasValue && qualitySettings.ProfileId.Value > 0)
                    requestBody["profileId"] = qualitySettings.ProfileId.Value;
                if (!string.IsNullOrEmpty(qualitySettings.RootFolder))
                    requestBody["rootFolder"] = qualitySettings.RootFolder;
                if (qualitySettings.Is4k)
                    requestBody["is4k"] = true;
            }

            return await _sender.SendAsync(jellyfinUserId, requestBody, config);
        }

        // Forgets what was requested, for tests.
        internal void ClearRequestCache()
        {
            lock (_movieCacheLock)
            {
                _requestedMovies.Clear();
            }
        }
    }
}
