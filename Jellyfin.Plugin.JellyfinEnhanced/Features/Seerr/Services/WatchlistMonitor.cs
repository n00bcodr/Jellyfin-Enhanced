using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Text.Json;
using System.Threading.Tasks;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Extensions;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services
{
    // Monitors library additions to automatically add requested media to user watchlists.
    // Queries Jellyseerr API directly to check if added items were requested by users.
    public class WatchlistMonitor : IDisposable
    {
        private readonly ILibraryManager _libraryManager;
        private readonly IUserManager _userManager;
        private readonly IUserDataManager _userDataManager;
        private readonly IHttpClientFactory _httpClientFactory;
        private readonly UserConfigurationManager _userConfigurationManager;
        private readonly Logger _logger;
        private readonly Dictionary<string, (List<RequestItemWithUser> Items, DateTime CachedAt)> _requestsCache = new();
        private readonly object _requestsCacheLock = new();
        private readonly object _subscriptionLock = new();
        private bool _subscribed;
        private readonly ConcurrentDictionary<string, Task<List<RequestItemWithUser>?>> _requestsInFlight = new();
        // The newest requests of everybody count whenever Jellyfin saves the title. An older one counts only for a title that is
        // new and that Seerr does not have (StillWaits): else every edit of a film somebody asked for and watched years ago, and
        // every move of its folder, would put it on their watchlist again.
        private const int RecentRequests = 1000;
        // Seerr's own numbers for the state of a request and of a title.
        private const int SeerrRequestDeclined = 3, SeerrRequestCompleted = 5, SeerrPartlyAvailable = 4, SeerrAvailable = 5, SeerrDeleted = 7;
        // The titles Jellyfin added in the last day: what a title is, its age rating and its tags often come later. With the
        // accounts that asked for it long ago and may not see it yet: they get it as soon as they may, though Seerr has it by then.
        private readonly BoundedMap<Guid, ConcurrentDictionary<string, bool>> _arrived = new(20_000, TimeSpan.FromDays(1));

        public WatchlistMonitor(
            ILibraryManager libraryManager,
            IUserManager userManager,
            IUserDataManager userDataManager,
            IHttpClientFactory httpClientFactory,
            UserConfigurationManager userConfigurationManager,
            Logger logger)
        {
            _libraryManager = libraryManager;
            _userManager = userManager;
            _userDataManager = userDataManager;
            _httpClientFactory = httpClientFactory;
            _userConfigurationManager = userConfigurationManager;
            _logger = logger;
        }

        private static string NormalizeUserId(string? userId)
        {
            return string.IsNullOrEmpty(userId) ? string.Empty : userId.Replace("-", string.Empty);
        }

        private static TimeSpan GetRequestsCacheTtl()
        {
            return TimeSpan.FromSeconds(30);
        }

        // Initialize and start monitoring library events. Always subscribes, once: each event checks
        // the settings, so switching the feature on or off in the admin page takes effect without a
        // restart (as SeerrScanTriggerService does).
        public void Initialize()
        {
            lock (_subscriptionLock)
            {
                if (_subscribed) return;
                _libraryManager.ItemAdded += OnItemAdded;
                _libraryManager.ItemUpdated += OnItemUpdated;
                _subscribed = true;
            }
            _logger.Info("[Watchlist] Successfully subscribed to library ItemAdded and ItemUpdated events");
        }

        // Handle library item added events to check if they match pending watchlist items.
        private void OnItemAdded(object? sender, ItemChangeEventArgs e) => ScheduleWatchlistCheck(e, "ItemAdded");

        // Handle library item updated events (fires after metadata refresh) to check if they match pending watchlist items.
        private void OnItemUpdated(object? sender, ItemChangeEventArgs e) => ScheduleWatchlistCheck(e, "ItemUpdated");

        // ItemAdded/ItemUpdated fire synchronously on Jellyfin's library-scan thread. Do only
        // the cheap Movie/Series reject here, then run the Seerr request lookup + per-user watchlist
        // writes off-thread. (Awaiting ProcessItemForWatchlist is NOT enough: GetAllJellyseerrRequests
        // returns synchronously on a cache hit, so the continuation would run on the scan thread.)
        private void ScheduleWatchlistCheck(ItemChangeEventArgs e, string eventType)
        {
            var kind = e.Item?.GetBaseItemKind();
            if (kind != BaseItemKind.Movie && kind != BaseItemKind.Series) return;
            if (JellyfinEnhanced.Instance?.Configuration is not { AddRequestedMediaToWatchlist: true, JellyseerrEnabled: true }) return;
            _ = Task.Run(() => ProcessItemForWatchlist(e, eventType));
        }

        // Process an item from library events to check if it matches any Jellyseerr requests.
        private async Task ProcessItemForWatchlist(ItemChangeEventArgs e, string eventType)
        {
            try
            {
                // Only process movies and TV series - check this first to avoid spam
                var itemKind = e.Item?.GetBaseItemKind();
                if (itemKind != BaseItemKind.Movie && itemKind != BaseItemKind.Series)
                {
                    return;
                }

                // _logger.Info($"[Watchlist] {eventType} event triggered for: {e.Item?.Name ?? "Unknown"} (Type: {itemKind})");

                // Check if watchlist feature is enabled
                var config = JellyfinEnhanced.Instance?.Configuration;
                if (config == null)
                {
                    _logger.Warning("[Watchlist] Configuration is null");
                    return;
                }

                if (!config.AddRequestedMediaToWatchlist)
                {
                    _logger.Debug("[Watchlist] AddRequestedMediaToWatchlist is disabled");
                    return;
                }

                if (!config.JellyseerrEnabled)
                {
                    _logger.Debug("[Watchlist] JellyseerrEnabled is disabled");
                    return;
                }

                // One lock and one place: nearly every list stays empty, and the usual size is about 1 kB each on a computer with many cores.
                if (e.Item != null && eventType == "ItemAdded") _arrived[e.Item.Id] = new(1, 1, StringComparer.OrdinalIgnoreCase);

                // Check if item has TMDB ID
                if (e.Item?.ProviderIds == null)
                {
                    _logger.Debug($"[Watchlist] [{eventType}] Item has no ProviderIds yet: {e.Item?.Name}");
                    return;
                }

                if (!e.Item.ProviderIds.TryGetValue("Tmdb", out var tmdbIdString))
                {
                    _logger.Debug($"[Watchlist] [{eventType}] Item has no TMDB ID yet: {e.Item.Name}");
                    return;
                }

                if (!int.TryParse(tmdbIdString, out var tmdbId))
                {
                    _logger.Warning($"[Watchlist] Invalid TMDB ID format: {tmdbIdString}");
                    return;
                }

                var mediaType = itemKind == BaseItemKind.Movie ? "movie" : "tv";
                // _logger.Info($"[Watchlist] New {mediaType} added to library: '{e.Item.Name}' (TMDB: {tmdbId})");

                var urls = Shared.Seerr.SeerrAddresses.Parse(config.JellyseerrUrls, Shared.Seerr.SeerrAddressSeparators.LinesAndCommas);
                if (urls.Length == 0 || string.IsNullOrEmpty(config.JellyseerrApiKey))
                {
                    _logger.Warning("[Watchlist] Jellyseerr URL or API key not configured");
                    return;
                }

                var httpClient = Shared.Seerr.SeerrHttpHelper.CreateClient(_httpClientFactory);
                var all = _arrived.TryGetValue(e.Item.Id, out var notYet);

                // Everybody's requests, from the first address that gives them; one that just did is not made to wait for one that is down.
                var allRequests = urls.Select(url => KeptRequests(url, config.JellyseerrApiKey, all)).FirstOrDefault(kept => kept != null);
                foreach (var url in urls)
                {
                    if (allRequests != null) break;
                    allRequests = await GetAllJellyseerrRequests(httpClient, url, config.JellyseerrApiKey, all);
                }

                if (allRequests == null || allRequests.Count == 0)
                {
                    return;
                }

                // Find requests matching this TMDB ID and media type
                bool ForThis(RequestItemWithUser r) => r.TmdbId == tmdbId && r.MediaType == mediaType && !string.IsNullOrEmpty(r.RequestedByJellyfinUserId);

                // filter out users in the import
                // blocklist so a blocked user's existing requests don't keep
                // syncing to their Jellyfin watchlist (defeats admin intent).
                var blockedIds = Shared.Seerr.JellyseerrUserImportHelper
                    .GetBlockedUserIds(config.JellyseerrImportBlockedUsers);

                static HashSet<string> Accounts(IEnumerable<RequestItemWithUser> requests)
                    => requests.Select(request => NormalizeUserId(request.RequestedByJellyfinUserId)).ToHashSet(StringComparer.OrdinalIgnoreCase);
                var recent = Accounts(allRequests.Where(request => request.Recent).Where(ForThis));
                bool Counts(RequestItemWithUser old) => old.StillWaits || (!old.Declined && notYet?.ContainsKey(NormalizeUserId(old.RequestedByJellyfinUserId)) == true);
                var requesterIds = recent.Union(Accounts(allRequests.Where(request => !request.Recent).Where(ForThis).Where(Counts)), StringComparer.OrdinalIgnoreCase)
                    .Where(id => !string.IsNullOrEmpty(id))
                    .Where(id => !blockedIds.Contains(id))
                    .ToList();
                if (requesterIds.Count == 0) return;

                // Add to watchlist for each user who requested it (only log if actually added)
                var addedCount = 0;
                var addedUsers = new List<string>();

                foreach (var jellyfinUserId in requesterIds)
                {
                    // Only those who asked for it: Jellyfin reads every user with all permissions and preferences otherwise,
                    // seconds with some hundred accounts, for each requested title a scan adds or an administrator edits.
                    if (!Guid.TryParseExact(jellyfinUserId, "N", out var requester) || requester == Guid.Empty || _userManager.GetUserById(requester) is not { } user)
                    {
                        continue;
                    }

                    // A copy this user cannot open, say in a 4K library, is not theirs to watch: another copy, or the scheduled sync
                    // once it is shared with them, puts the title on their watchlist. So does the next save of this one, for an
                    // account that may not see a title before its age rating or its tags are known.
                    if (_libraryManager.GetItemById<BaseItem>(e.Item.Id, user) == null)
                    {
                        notYet?.TryAdd(jellyfinUserId, true);
                        continue;
                    }

                    notYet?.TryRemove(jellyfinUserId, out _);

                    // Check if prevention is enabled and item was already processed
                    if (config.PreventWatchlistReAddition)
                    {
                        ProcessedWatchlistItems processedItems;
                        try
                        {
                            processedItems = _userConfigurationManager.GetProcessedWatchlistItems(user.Id);
                        }
                        catch (Exception ex)
                        {
                            _logger.Warning($"[Watchlist] Not adding '{e.Item.Name}' for {user.Username}: what was added before could not be read: {ex.Message}");
                            continue;
                        }

                        if (processedItems.Items.Any(p => p.TmdbId == tmdbId && p.MediaType == mediaType))
                        {
                            continue; // Skip this user, item was already processed
                        }
                    }

                    try
                    {
                        // A film that was deleted and is back has its state from before again, which its new object may not know.
                        var userData = _userDataManager.StatesToSave(_libraryManager, user, e.Item.Id).GetValueOrDefault(e.Item.Id);
                        // Who asked for it long ago does not get it when they have seen it already.
                        if (userData is { Played: true } && !recent.Contains(jellyfinUserId)) continue;
                        if (userData != null && userData.Likes != true)
                        {
                            var outcome = _userDataManager.SaveLikes(_libraryManager, user, e.Item, userData, true, _logger);
                            if (outcome == MarkOutcome.LeftOut)
                            {
                                notYet?.TryAdd(jellyfinUserId, true); // they get it with the next save of the title
                                continue;
                            }

                            if (outcome == MarkOutcome.Saved)
                            {
                                addedCount++;
                                addedUsers.Add(user.Username);
                            }

                            // Mark as processed if prevention is enabled
                            if (config.PreventWatchlistReAddition)
                            {
                                _userConfigurationManager.MarkWatchlistItemProcessed(user.Id, tmdbId, mediaType, "monitor");
                            }
                        }
                        else if (userData != null && userData.Likes == true && config.PreventWatchlistReAddition)
                        {
                            // Item is already in watchlist, mark as processed if not already marked
                            _userConfigurationManager.MarkWatchlistItemProcessed(user.Id, tmdbId, mediaType, "existing");
                        }
                    }
                    catch (Exception ex)
                    {
                        // The others who asked for it get it all the same, and this one with the next save of the title.
                        notYet?.TryAdd(jellyfinUserId, true);
                        _logger.Error($"[Watchlist] '{e.Item.Name}' could not be added to the watchlist of {user.Username}. It is tried again when Jellyfin saves the title again: {ex.Message}");
                    }
                }

                // Only log if we actually added the item to at least one watchlist
                if (addedCount > 0)
                {
                    _logger.Info($"[Watchlist] ✓ Added '{e.Item.Name}' to watchlist for {string.Join(", ", addedUsers)}");
                }
            }
            catch (Exception ex)
            {
                _logger.Error($"[Watchlist] Error in ProcessItemForWatchlist: {ex.Message}\nStack trace: {ex.StackTrace}");
            }
        }

        private static string RequestsKey(string address, string apiKey, bool all) => Shared.Seerr.SeerrCaches.SourceOf(address, apiKey) + (all ? "|all" : string.Empty);

        // The requests an address gave a moment ago, or null.
        private List<RequestItemWithUser>? KeptRequests(string address, string apiKey, bool all)
        {
            var cacheTtl = GetRequestsCacheTtl();
            lock (_requestsCacheLock)
            {
                return _requestsCache.TryGetValue(RequestsKey(address, apiKey, all), out var cached) && DateTime.UtcNow - cached.CachedAt < cacheTtl
                    ? cached.Items : null;
            }
        }

        // Everybody's requests, newest first, for a title that arrives to the end of the list: it can come a year after it was requested.
        private async Task<List<RequestItemWithUser>?> GetAllJellyseerrRequests(HttpClient httpClient, string address, string apiKey, bool all)
        {
            var cacheKey = RequestsKey(address, apiKey, all);

            async Task<List<RequestItemWithUser>?> FetchAsync()
            {
                var items = new List<RequestItemWithUser>();
                var rows = 0;
                try
                {
                    await Shared.Seerr.SeerrRequestPages.ReadAsync(httpClient, address, apiKey, null, RecentRequests, all ? int.MaxValue : RecentRequests, row =>
                    {
                        // Seerr's rows count, also those of accounts that are not in Jellyfin.
                        var recent = rows++ < RecentRequests;
                        if (ParseRequestItemWithUser(row, recent) is { } parsed) items.Add(parsed);
                    }, default).ConfigureAwait(false);

                    return items;
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[Watchlist] Could not read all requests from {address}: {ex.Message}");
                    // One old page Seerr stumbles over must not cost what was asked for today.
                    return rows >= RecentRequests ? items : null;
                }
            }

            var fetchTask = _requestsInFlight.GetOrAdd(cacheKey, _ => FetchAsync());
            try
            {
                var items = await fetchTask;
                if (items != null)
                {
                    lock (_requestsCacheLock)
                    {
                        _requestsCache[cacheKey] = (items, DateTime.UtcNow);
                    }
                }
                return items;
            }
            finally
            {
                _requestsInFlight.TryRemove(cacheKey, out _);
            }
        }

        // Whether Seerr still waits for the title of this request, in both qualities. Jellyfin cannot tell a title that was moved,
        // renamed or added again from a new one; Seerr knows it. When Seerr finds a new title before Jellyfin has its details,
        // an old request does not count for it.
        private static bool StillWaits(JsonElement request)
        {
            static bool Had(int status) => status is SeerrPartlyAvailable or SeerrAvailable or SeerrDeleted;

            return Status(request, "status") is not (SeerrRequestDeclined or SeerrRequestCompleted)
                && request.TryGetProperty("media", out var media) && !Had(Status(media, "status")) && !Had(Status(media, "status4k"));
        }

        private static bool IsDeclined(JsonElement request) => Status(request, "status") == SeerrRequestDeclined;

        private static int Status(JsonElement of, string name) => of.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number ? value.GetInt32() : 0;

        // Parse a request item including the requesting user's Jellyfin ID
        private RequestItemWithUser? ParseRequestItemWithUser(JsonElement item, bool recent)
        {
            try
            {
                int? tmdbId = null;
                string? mediaType = null;
                string? requestedByJellyfinUserId = null;

                // Get media type from root
                if (item.TryGetProperty("type", out var typeElement))
                {
                    mediaType = typeElement.GetString() switch
                    {
                        "movie" => "movie",
                        "tv" => "tv",
                        _ => null
                    };
                }

                // Get TMDB ID from media.tmdbId
                if (item.TryGetProperty("media", out var mediaElement))
                {
                    if (mediaElement.TryGetProperty("tmdbId", out var tmdbElement) && tmdbElement.ValueKind == JsonValueKind.Number)
                    {
                        tmdbId = tmdbElement.GetInt32();
                    }
                }

                // Get requesting user's Jellyfin ID from requestedBy.jellyfinUserId
                if (item.TryGetProperty("requestedBy", out var requestedByElement))
                {
                    if (requestedByElement.TryGetProperty("jellyfinUserId", out var jellyfinUserIdElement))
                    {
                        requestedByJellyfinUserId = jellyfinUserIdElement.GetString();
                    }
                }

                if (tmdbId.HasValue && mediaType != null && !string.IsNullOrEmpty(requestedByJellyfinUserId))
                {
                    return new RequestItemWithUser
                    {
                        TmdbId = tmdbId.Value,
                        MediaType = mediaType,
                        RequestedByJellyfinUserId = requestedByJellyfinUserId,
                        Recent = recent,
                        Declined = IsDeclined(item),
                        StillWaits = StillWaits(item),
                    };
                }
            }
            catch (Exception ex)
            {
                _logger.Debug($"[Watchlist] Error parsing request item: {ex.Message}");
            }

            return null;
        }


        // Cleanup when the plugin is disposed.
        public void Dispose()
        {
            _logger.Info("[Watchlist] Unsubscribing from library events");
            lock (_subscriptionLock)
            {
                _libraryManager.ItemAdded -= OnItemAdded;
                _libraryManager.ItemUpdated -= OnItemUpdated;
                _subscribed = false;
            }
            GC.SuppressFinalize(this);
        }

        // Model for Jellyseerr request items with requesting user
        private class RequestItemWithUser
        {
            public int TmdbId { get; set; }
            public string MediaType { get; set; } = string.Empty;
            public string? RequestedByJellyfinUserId { get; set; }
            public bool Recent { get; set; }
            public bool Declined { get; set; }
            public bool StillWaits { get; set; }
        }
    }
}
