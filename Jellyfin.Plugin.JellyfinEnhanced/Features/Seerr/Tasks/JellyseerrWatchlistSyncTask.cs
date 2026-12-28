using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.Linq;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Extensions;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;

namespace Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks
{
    // Scheduled task that syncs Jellyseerr watchlist items to Jellyfin watchlist.
    public partial class JellyseerrWatchlistSyncTask : IScheduledTask, IConfigurableScheduledTask
    {
        private readonly ILibraryManager _libraryManager;
        private readonly IUserManager _userManager;
        private readonly IUserDataManager _userDataManager;
        private readonly IDbContextFactory<JellyfinDbContext> _databases;
        private readonly IHttpClientFactory _httpClientFactory;
        private readonly Configuration.UserConfigurationManager _userConfigurationManager;
        private readonly Logger _logger;

        public JellyseerrWatchlistSyncTask(
            ILibraryManager libraryManager,
            IUserManager userManager,
            IUserDataManager userDataManager,
            IDbContextFactory<JellyfinDbContext> databases,
            IHttpClientFactory httpClientFactory,
            Configuration.UserConfigurationManager userConfigurationManager,
            Logger logger)
        {
            _libraryManager = libraryManager;
            _userManager = userManager;
            _userDataManager = userDataManager;
            _databases = databases;
            _httpClientFactory = httpClientFactory;
            _userConfigurationManager = userConfigurationManager;
            _logger = logger;
        }

        public string Name => "Sync Watchlist from Seerr to Jellyfin";

        public string Key => "JellyfinEnhancedJellyseerrWatchlistSync";

        public string Description => "Syncs items from each user's Jellyseerr watchlist to their Jellyfin watchlist.\n\nConfigure the task triggers to run this task periodically for automatic syncing.";

        public string Category => "Jellyfin Enhanced";

        internal static bool IsFeatureEnabled([NotNullWhen(true)] Configuration.PluginConfiguration? config) => config != null && config.SyncJellyseerrWatchlist && config.JellyseerrEnabled;

        public bool IsHidden => !IsFeatureEnabled(JellyfinEnhanced.Instance?.Configuration);

        public bool IsEnabled => !IsHidden;

        public bool IsLogged => true;

        public IEnumerable<TaskTriggerInfo> GetDefaultTriggers()
        {
            return new[]
            {
                new TaskTriggerInfo
                {
                    Type = TaskTriggerInfoType.DailyTrigger,
                    TimeOfDayTicks = TimeSpan.FromHours(3).Ticks
                }
            };
        }

        public async Task ExecuteAsync(IProgress<double> progress, CancellationToken cancellationToken)
        {
            var summary = await RunAsync(progress, cancellationToken).ConfigureAwait(false);
            if (summary == null) return;
            if (summary.SeerrUnreachable) throw new SeerrTaskException("Seerr's user list could not be read, so nothing was synced.");
            SeerrTaskException.ThrowIfUsersFailed(summary.FailedUsers);
        }

        /// <summary>
        /// Totals of one sync pass, reported by the manual sync route. SeerrUnreachable
        /// is set when no configured Jellyseerr URL returned its user list, so nothing ran.
        /// </summary>
        internal sealed record SyncSummary(int ItemsProcessed, int ItemsAdded, int FailedUsers, bool SeerrUnreachable = false);

        /// <summary>
        /// One sync pass over every user, honouring the same settings whoever starts it:
        /// JellyseerrImportBlockedUsers, PreventWatchlistReAddition and
        /// AddRequestedMediaToWatchlist. The scheduled run and the admin
        /// POST jellyseerr/sync-watchlist route both use it, so a manual sync cannot
        /// bypass them.
        /// </summary>
        /// <returns>
        /// The pass totals, or null when sync is disabled or Seerr is not configured. When no
        /// configured URL returns the Seerr user list, the totals are zero and SeerrUnreachable is set.
        /// </returns>
        internal async Task<SyncSummary?> RunAsync(IProgress<double>? progress, CancellationToken cancellationToken)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;

            if (!IsFeatureEnabled(config))
            {
                _logger.Info("[Seerr→Jellyfin Watchlist Sync] Sync is disabled in plugin configuration.");
                progress?.Report(100);
                return null;
            }

            if (string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
            {
                _logger.Warning("[Seerr→Jellyfin Watchlist Sync] Jellyseerr URL or API key not configured.");
                progress?.Report(100);
                return null;
            }

            _logger.Info("[Seerr→Jellyfin Watchlist Sync] Starting Jellyseerr watchlist sync task...");
            progress?.Report(0);

            var urls = Shared.Seerr.SeerrAddresses.Parse(config.JellyseerrUrls, Shared.Seerr.SeerrAddressSeparators.Lines);

            if (urls.Length == 0)
            {
                _logger.Warning("[Seerr→Jellyfin Watchlist Sync] No valid Jellyseerr URL found.");
                progress?.Report(100);
                return null;
            }

            var httpClient = Shared.Seerr.SeerrHttpHelper.CreateClient(_httpClientFactory);

            // Use the first configured URL that answers, as the Seerr proxy, the
            // auto-request services and the other Seerr tasks do (WatchlistRemovalSyncTask
            // stays with the first URL, which its stored state belongs to): the first one
            // whose user list loads serves the whole pass.
            string? jellyseerrUrl = null;
            Dictionary<string, Shared.Seerr.SeerrLinkedUsers.Account>? jellyseerrUserMap = null;
            foreach (var url in urls)
            {
                cancellationToken.ThrowIfCancellationRequested();
                jellyseerrUserMap = await GetJellyseerrUserMap(httpClient, url, config.JellyseerrApiKey, cancellationToken);
                if (jellyseerrUserMap != null)
                {
                    jellyseerrUrl = url;
                    break;
                }
            }

            if (jellyseerrUrl == null || jellyseerrUserMap == null)
            {
                _logger.Warning($"[Seerr→Jellyfin Watchlist Sync] Unable to load the Jellyseerr user list from any of {urls.Length} configured URL(s); nothing synced.");
                progress?.Report(100);
                return new SyncSummary(0, 0, 0, SeerrUnreachable: true);
            }

            // Get all Jellyfin users, then filter out the JellyseerrImportBlockedUsers
            // so blocked users don't get watchlist sync.
            var blockedIds = Shared.Seerr.JellyseerrUserImportHelper
                .GetBlockedUserIds(config.JellyseerrImportBlockedUsers);
            var allUsers = _userManager.GetUsers().ToList();
            var jellyfinUsers = allUsers
                .Where(u => !blockedIds.Contains(u.Id.ToString().Replace("-", ""), StringComparer.OrdinalIgnoreCase))
                .ToList();
            var skippedBlocked = allUsers.Count - jellyfinUsers.Count;
            if (skippedBlocked > 0)
            {
                _logger.Info($"[Seerr→Jellyfin Watchlist Sync] Skipping {skippedBlocked} blocked user(s) per JellyseerrImportBlockedUsers");
            }
            _logger.Info($"[Seerr→Jellyfin Watchlist Sync] Found {jellyfinUsers.Count} Jellyfin users (of {allUsers.Count} total)");

            var totalUsers = jellyfinUsers.Count;
            var processedUsers = 0;
            var totalItemsAdded = 0;
            var totalItemsProcessed = 0;
            var failedUsers = 0;
            // Library movies and series by TMDB id, each read once per pass, on first use.
            var libraryByTmdbId = new Dictionary<BaseItemKind, Dictionary<string, List<Guid>>>();

            foreach (var jellyfinUser in jellyfinUsers)
            {
                cancellationToken.ThrowIfCancellationRequested();

                try
                {
                    _logger.Info($"=================================================================================================================================");
                    _logger.Info($"=================================================================================================================================");

                    _logger.Info($"[Seerr→Jellyfin Watchlist Sync] Processing user: {jellyfinUser.Username}");

                    var normalizedUserId = NormalizeUserId(jellyfinUser.Id.ToString());
                    jellyseerrUserMap.TryGetValue(normalizedUserId, out var account);

                    // First of all: the clean-up below would set an unreadable file aside, as if there had been none.
                    var known = ReadKnownTitles(config, jellyfinUser.Id, account);

                    // Clean up old processed items if prevention is enabled
                    if (config.PreventWatchlistReAddition)
                    {
                        _userConfigurationManager.CleanupOldProcessedWatchlistItems(jellyfinUser.Id, config.WatchlistMemoryRetentionDays);
                    }

                    if (account == null)
                    {
                        _logger.Warning($"[Seerr→Jellyfin Watchlist Sync] No Jellyseerr account linked for user: {jellyfinUser.Username}");
                        processedUsers++;
                        continue;
                    }

                    var jellyseerrUserId = account.Id;

                    // Every page of the Seerr watchlist; null when a page could not be read, so the list is unknown.
                    var watchlistKeys = await SeerrWatchlistReader.ReadKeysAsync(httpClient, jellyseerrUrl, jellyseerrUserId, config.JellyseerrApiKey,
                        m => _logger.Warning($"[Seerr→Jellyfin Watchlist Sync] {m}"), cancellationToken);
                    if (watchlistKeys == null)
                    {
                        cancellationToken.ThrowIfCancellationRequested(); // a cancelled run, not an unreadable list
                        _logger.Warning($"[Seerr→Jellyfin Watchlist Sync] Could not read the Seerr watchlist of user {jellyfinUser.Username}; skipped until the next run");
                        failedUsers++;
                        processedUsers++;
                        continue;
                    }

                    var watchlistItems = watchlistKeys
                        .Select(key => new WatchlistItem { MediaType = key[..key.LastIndexOf(':')], TmdbId = int.Parse(key[(key.LastIndexOf(':') + 1)..], System.Globalization.CultureInfo.InvariantCulture) })
                        .ToList();

                    var failed = false;
                    var requestItems = new List<WatchlistItem>();
                    if (config.AddRequestedMediaToWatchlist)
                    {
                        var ownRequests = await GetJellyseerrRequests(httpClient, jellyseerrUrl, jellyseerrUserId, config.JellyseerrApiKey, cancellationToken);
                        if (ownRequests == null)
                        {
                            // The watchlist itself was read and goes on; the requests are taken up at the next run.
                            _logger.Warning($"[Seerr→Jellyfin Watchlist Sync] Could not read the Seerr requests of user {jellyfinUser.Username}; they are added at the next run");
                            failed = true;
                        }

                        requestItems = ownRequests ?? new List<WatchlistItem>();
                    }

                    // Log consolidated summary
                    var totalItems = watchlistItems.Count + requestItems.Count;
                    if (totalItems > 0)
                    {
                        var parts = new List<string>();
                        if (watchlistItems.Count > 0) parts.Add($"{watchlistItems.Count} watchlist items");
                        if (requestItems.Count > 0) parts.Add($"{requestItems.Count} requests");
                        _logger.Info($"[Seerr→Jellyfin Watchlist Sync] Found {string.Join(", ", parts)} for user: {jellyfinUser.Username}");
                    }
                    else
                    {
                        _logger.Info($"[Seerr→Jellyfin Watchlist Sync] No items found for user: {jellyfinUser.Username}");
                    }

                    var combinedItems = watchlistItems.Concat(requestItems).ToList();

                    // Process each item
                    var itemsAdded = 0;
                    var alreadyProcessedItems = new List<string>();
                    var alreadyInWatchlistItems = new List<string>();
                    var notInLibraryItems = new List<string>();
                    var processedKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                    foreach (var item in combinedItems)
                    {
                        cancellationToken.ThrowIfCancellationRequested();
                        totalItemsProcessed++;

                        var key = $"{item.MediaType}:{item.TmdbId}";
                        if (!processedKeys.Add(key))
                        {
                            continue;
                        }

                        var result = await ProcessWatchlistItem(jellyfinUser, item, known, libraryByTmdbId);
                        var itemInfo = $"TMDB: {item.TmdbId}";

                        switch (result)
                        {
                            case WatchlistItemResult.Added:
                                itemsAdded++;
                                totalItemsAdded++;
                                break;
                            case WatchlistItemResult.AlreadyProcessed:
                                alreadyProcessedItems.Add(itemInfo);
                                break;
                            case WatchlistItemResult.AlreadyInWatchlist:
                                alreadyInWatchlistItems.Add(itemInfo);
                                break;
                            case WatchlistItemResult.NotInLibrary:
                                notInLibraryItems.Add(itemInfo);
                                break;
                            case WatchlistItemResult.Failed:
                                failed = true;
                                break;
                        }
                    }

                    if (failed) failedUsers++;

                    // Log consolidated results
                    if (alreadyProcessedItems.Count > 0)
                    {
                        _logger.Debug($"[Seerr→Jellyfin Watchlist Sync] Items already processed for user {jellyfinUser.Username}: {string.Join(", ", alreadyProcessedItems)}");
                    }
                    if (alreadyInWatchlistItems.Count > 0)
                    {
                        _logger.Debug($"[Seerr→Jellyfin Watchlist Sync] Items already in watchlist for user {jellyfinUser.Username}: {string.Join(", ", alreadyInWatchlistItems)}");
                    }
                    if (notInLibraryItems.Count > 0)
                    {
                        _logger.Debug($"[Seerr→Jellyfin Watchlist Sync] Items not in library for user {jellyfinUser.Username} (will be auto-added by WatchlistMonitor): {string.Join(", ", notInLibraryItems)}");
                    }

                    _logger.Info($"[Seerr→Jellyfin Watchlist Sync] User {jellyfinUser.Username}: Added {itemsAdded} items to watchlist, {alreadyProcessedItems.Count} already processed, {alreadyInWatchlistItems.Count} already in watchlist, {notInLibraryItems.Count} not in library");
                }
                catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
                {
                    throw;
                }
                catch (Exception ex)
                {
                    _logger.Error($"[Seerr→Jellyfin Watchlist Sync] Error processing user {jellyfinUser.Username}: {ex.Message}");
                    failedUsers++;
                }

                processedUsers++;
                var currentProgress = (int)((double)processedUsers / totalUsers * 100);
                progress?.Report(currentProgress);
            }

            _logger.Info($"=================================================================================================================================");
            _logger.Info($"=================================================================================================================================");
            _logger.Info($"[Seerr→Jellyfin Watchlist Sync] Completed. Added {totalItemsAdded} total items across {processedUsers} users");
            progress?.Report(100);
            return new SyncSummary(totalItemsProcessed, totalItemsAdded, failedUsers);
        }

        private static string NormalizeUserId(string? userId)
        {
            return string.IsNullOrEmpty(userId) ? string.Empty : userId.Replace("-", string.Empty);
        }

        // Null when this URL did not return a complete user list, so the caller can try the next URL.
        private async Task<Dictionary<string, Shared.Seerr.SeerrLinkedUsers.Account>?> GetJellyseerrUserMap(HttpClient httpClient, string jellyseerrUrl, string apiKey, CancellationToken cancellationToken)
        {
            try
            {
                var (links, error) = await Shared.Seerr.SeerrLinkedUsers.ReadAllAsync(httpClient, jellyseerrUrl, apiKey, cancellationToken);
                if (error != null)
                {
                    _logger.Warning($"[Seerr→Jellyfin Watchlist Sync] Failed to get users from Jellyseerr at {jellyseerrUrl}: code={error.Code} status={error.HttpStatus} cf-ray={error.CfRay} — {error.Message}");
                }

                return links;
            }
            catch (Exception ex) when (!cancellationToken.IsCancellationRequested)
            {
                _logger.Error($"[Seerr→Jellyfin Watchlist Sync] Error getting Jellyseerr user map from {jellyseerrUrl}: {ex.Message}");
                return null;
            }
        }

        private async Task<List<WatchlistItem>?> GetJellyseerrRequests(HttpClient httpClient, string jellyseerrUrl, string jellyseerrUserId, string apiKey, CancellationToken cancellationToken)
        {
            try
            {
                // The newest only: an older title is put on the list when it arrives (WatchlistMonitor), not years after it was watched.
                var requestUri = $"{jellyseerrUrl}/api/v1/request?take=500&skip=0&sort=added&filter=all";
                using var request = Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr.SeerrHttpHelper.BuildRequest(
                    HttpMethod.Get, requestUri, apiKey, jellyseerrUserId);
                using var response = await httpClient.SendAsync(request, cancellationToken);
                var (content, error) = await Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr.SeerrHttpHelper.ReadResponseAsync(response, requestUri, cancellationToken);

                if (error != null)
                {
                    _logger.Debug($"[Seerr→Jellyfin Watchlist Sync] Requests fetch failed: code={error.Code} status={error.HttpStatus} cf-ray={error.CfRay} — {error.Message}");
                    return null;
                }

                var json = JsonSerializer.Deserialize<JsonElement>(content!);

                if (!json.TryGetProperty("results", out var resultsArray))
                {
                    _logger.Debug("[Seerr→Jellyfin Watchlist Sync] Requests response missing results array");
                    return null;
                }

                var items = new List<WatchlistItem>();
                foreach (var item in resultsArray.EnumerateArray())
                {
                    // Filter to the requesting user
                    if (!Shared.Seerr.SeerrOwnRequests.IsBy(item, jellyseerrUserId))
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
            catch (Exception ex) when (!cancellationToken.IsCancellationRequested)
            {
                _logger.Error($"[Seerr→Jellyfin Watchlist Sync] Error getting Jellyseerr requests: {ex.Message}");
            }

            return null;
        }

        private WatchlistItem? ParseRequestItem(JsonElement requestElement)
        {
            // Prefer media.tmdbId / media.mediaType, fallback to top-level tmdbId/mediaType
            int tmdbId = 0;
            string mediaType = "";
            string title = "";

            if (requestElement.TryGetProperty("media", out var media) && media.ValueKind == JsonValueKind.Object)
            {
                tmdbId = ReadTmdbId(media);
                if (media.TryGetProperty("mediaType", out var mtProp) && mtProp.ValueKind == JsonValueKind.String)
                {
                    mediaType = mtProp.GetString() ?? "";
                }
                if (media.TryGetProperty("title", out var titleProp) && titleProp.ValueKind == JsonValueKind.String)
                {
                    title = titleProp.GetString() ?? "";
                }
            }

            if (tmdbId == 0)
            {
                tmdbId = ReadTmdbId(requestElement);
            }

            if (string.IsNullOrWhiteSpace(mediaType) && requestElement.TryGetProperty("mediaType", out var topMediaType) && topMediaType.ValueKind == JsonValueKind.String)
            {
                mediaType = topMediaType.GetString() ?? "";
            }

            if (string.IsNullOrWhiteSpace(mediaType) && requestElement.TryGetProperty("type", out var typeProp) && typeProp.ValueKind == JsonValueKind.String)
            {
                mediaType = typeProp.GetString() ?? "";
            }

            if (string.IsNullOrWhiteSpace(title) && requestElement.TryGetProperty("title", out var topTitle) && topTitle.ValueKind == JsonValueKind.String)
            {
                title = topTitle.GetString() ?? "";
            }

            if (tmdbId == 0 || string.IsNullOrWhiteSpace(mediaType))
            {
                return null;
            }

            return new WatchlistItem
            {
                TmdbId = tmdbId,
                MediaType = mediaType,
                Title = title
            };
        }

        // 0 when there is none, or not as a whole number.
        private static int ReadTmdbId(JsonElement element)
            => element.TryGetProperty("tmdbId", out var id) && id.ValueKind == JsonValueKind.Number && id.TryGetInt32(out var tmdbId) ? tmdbId : 0;

        private enum WatchlistItemResult
        {
            Added,
            AlreadyInWatchlist,
            AlreadyProcessed,
            NotInLibrary,
            Skipped,
            Failed
        }

        /// <summary>What earlier passes left about one user, as "movie:603" style keys. Each is empty while its setting is off.</summary>
        /// <param name="Processed">Titles put on the watchlist before, which are not put there again.</param>
        /// <param name="Synced">Titles that were on both lists: one that is off the Jellyfin list now was taken off there.</param>
        private sealed record KnownTitles(HashSet<string> Processed, HashSet<string> Synced);

        // Throws when a file is there but cannot be read: nothing is added for this user then.
        private KnownTitles ReadKnownTitles(PluginConfiguration config, Guid userId, Shared.Seerr.SeerrLinkedUsers.Account? account)
        {
            IEnumerable<string> processed = config.PreventWatchlistReAddition
                ? _userConfigurationManager.GetProcessedWatchlistItems(userId).Items.Select(item => WatchlistSyncPlanner.Key(item.MediaType, item.TmdbId))
                : [];
            IEnumerable<string> synced = WatchlistSyncPlanner.IsActive(config) && WatchlistSyncPlanner.HonoursJellyfinRemovals(WatchlistSyncPlanner.ParseMode(config.WatchlistRemovalSync))
                ? WatchlistSyncPlanner.SyncedBefore(_userConfigurationManager.GetWatchlistSyncState(userId), config, account)
                : [];
            return new KnownTitles(processed.ToHashSet(StringComparer.OrdinalIgnoreCase), synced.ToHashSet(StringComparer.OrdinalIgnoreCase));
        }

        private Task<WatchlistItemResult> ProcessWatchlistItem(JUser user, WatchlistItem watchlistItem, KnownTitles known, Dictionary<BaseItemKind, Dictionary<string, List<Guid>>> libraryByTmdbId)
        {
            try
            {
                var config = JellyfinEnhanced.Instance?.Configuration;
                var key = WatchlistSyncPlanner.Key(watchlistItem.MediaType, watchlistItem.TmdbId);
                if (known.Processed.Contains(key))
                {
                    return Task.FromResult(WatchlistItemResult.AlreadyProcessed);
                }

                // Determine Jellyfin item type based on Jellyseerr media type
                var itemType = watchlistItem.MediaType == "movie" ? BaseItemKind.Movie : BaseItemKind.Series;

                // Find the title in the Jellyfin library by TMDB ID: every copy, since a user may see only some of them
                if (!libraryByTmdbId.TryGetValue(itemType, out var byTmdbId))
                {
                    byTmdbId = new Dictionary<string, List<Guid>>();
                    foreach (var i in _libraryManager.ReadInPages(_libraryManager.GetItemIds(new InternalItemsQuery
                    {
                        IncludeItemTypes = new[] { itemType },
                        HasTmdbId = true,
                        Recursive = true
                    })))
                    {
                        if (i.ProviderIds != null && i.ProviderIds.TryGetValue("Tmdb", out var tmdbId))
                        {
                            if (!byTmdbId.TryGetValue(tmdbId, out var sameTitle))
                            {
                                byTmdbId[tmdbId] = sameTitle = new List<Guid>();
                            }

                            sameTitle.Add(i.Id);
                        }
                    }

                    libraryByTmdbId[itemType] = byTmdbId;
                }

                // The objects Jellyfin keeps, so that what is saved below shows on their pages.
                var copies = byTmdbId.GetValueOrDefault(watchlistItem.TmdbId.ToString())?.Select(id => _libraryManager.FindItem(id)).OfType<BaseItem>().ToList();
                if (copies is not { Count: > 0 })
                {
                    // Item not in library yet - WatchlistMonitor will automatically add it when it arrives
                    return Task.FromResult(WatchlistItemResult.NotInLibrary);
                }

                // The copies this user can open. With none, the first copy is used, so the title is on the
                // watchlist the day it is shared with them, but it does not count as processed until then.
                var visible = copies.Where(copy => _libraryManager.GetItemById<BaseItem>(copy.Id, user) != null).ToList();
                var remember = config?.PreventWatchlistReAddition == true && visible.Count > 0;
                var candidates = visible.Count > 0 ? visible : copies;

                // A copy that is on the watchlist already stands for the title.
                var states = _userDataManager.StatesToSave(_libraryManager, user, copies.Select(copy => copy.Id));
                var listed = copies.Where(copy => states.GetValueOrDefault(copy.Id)?.Likes == true).ToList();
                var item = candidates.FirstOrDefault(listed.Contains) ?? candidates[0];
                if (!states.TryGetValue(item.Id, out var userData))
                {
                    _logger.Warning($"[Seerr→Jellyfin Watchlist Sync] User data is null for item {item.Name}; skipping.");
                    return Task.FromResult(WatchlistItemResult.Skipped);
                }

                // Check if already in watchlist
                if (userData.Likes == true)
                {
                    TakeHiddenCopiesOff(user, listed, visible, states);
                    // Mark as processed if prevention is enabled and not already marked
                    if (remember)
                    {
                        _userConfigurationManager.MarkWatchlistItemProcessed(user.Id, watchlistItem.TmdbId, watchlistItem.MediaType, "existing");
                    }

                    return Task.FromResult(WatchlistItemResult.AlreadyInWatchlist);
                }

                // When Jellyfin removals are followed, an item that was on both lists and is no
                // longer on the Jellyfin watchlist was removed (or watched) there on purpose. A copy the user
                // cannot see still being on it means that nobody removed the title.
                if (listed.Count == 0 && known.Synced.Contains(key))
                {
                    return Task.FromResult(WatchlistItemResult.AlreadyProcessed);
                }

                // It was deleted and is back, and Jellyfin has not given back yet what they had of it: the next run tries again.
                if (!_databases.HasItsOwn(user.Id, item, DateTime.UtcNow)) return Task.FromResult(WatchlistItemResult.Skipped);

                // Add to watchlist
                var outcome = userData.Rating == SavedMarks.NotLiked && _userConfigurationManager.HasGivenHalfAStar(user.Id, watchlistItem.MediaType, watchlistItem.TmdbId) ? MarkOutcome.ChosenOtherwise
                    : _userDataManager.SaveLikes(_libraryManager, user, item, userData, true, _logger);
                if (outcome == MarkOutcome.LeftOut) return Task.FromResult(WatchlistItemResult.Skipped); // the next run tries again
                TakeHiddenCopiesOff(user, listed, visible, states);

                // Mark as processed if prevention is enabled
                if (remember)
                {
                    _userConfigurationManager.MarkWatchlistItemProcessed(user.Id, watchlistItem.TmdbId, watchlistItem.MediaType, "sync");
                }

                if (outcome == MarkOutcome.ChosenOtherwise) return Task.FromResult(WatchlistItemResult.AlreadyProcessed);
                _logger.Info($"[Seerr→Jellyfin Watchlist Sync] ✓ Added to watchlist: {item.Name} for user {user.Username}");
                return Task.FromResult(WatchlistItemResult.Added);
            }
            catch (Exception ex)
            {
                _logger.Error($"[Seerr→Jellyfin Watchlist Sync] Error processing watchlist item: {ex.Message}");
                return Task.FromResult(WatchlistItemResult.Failed);
            }
        }

        // Once a copy the user can see stands for the title, the ones they cannot see leave their watchlist:
        // otherwise the title would seem to be on it still after the user removed the copy they see.
        private void TakeHiddenCopiesOff(JUser user, List<BaseItem> listed, List<BaseItem> visible, Dictionary<Guid, UserItemData> states)
        {
            if (visible.Count == 0) return;
            foreach (var hidden in listed.Except(visible).Where(copy => _databases.HasItsOwn(user.Id, copy, DateTime.UtcNow)))
            {
                _userDataManager.SaveLikes(_libraryManager, user, hidden, states[hidden.Id], null, _logger);
            }
        }

        private class WatchlistItem
        {
            public int TmdbId { get; set; }
            public string MediaType { get; set; } = "";
            public string Title { get; set; } = "";
        }
    }
}
