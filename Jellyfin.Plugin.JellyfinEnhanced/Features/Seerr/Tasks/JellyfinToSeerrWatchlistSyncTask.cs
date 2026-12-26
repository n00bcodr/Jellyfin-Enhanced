using Jellyfin.Database.Implementations;
using Microsoft.EntityFrameworkCore;
using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.Linq;
using System.Net.Http;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Extensions;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Tasks;
using Microsoft.Extensions.Logging;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;

namespace Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks
{
    // Scheduled task that syncs Jellyfin watchlist items to Jellyseerr watchlist.
    public class JellyfinToSeerrWatchlistSyncTask : IScheduledTask, IConfigurableScheduledTask
    {
        private readonly ILibraryManager _libraryManager;
        private readonly IUserManager _userManager;
        private readonly IUserDataManager _userDataManager;
        private readonly IDbContextFactory<JellyfinDbContext> _databases;
        private readonly IHttpClientFactory _httpClientFactory;
        private readonly Configuration.UserConfigurationManager _userConfigurationManager;
        private readonly Logger _logger;

        public JellyfinToSeerrWatchlistSyncTask(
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

        public string Name => "Sync Watchlist from Jellyfin to Seerr";

        public string Key => "JellyfinEnhancedJellyfinToSeerrWatchlistSync";

        public string Description => "Syncs items from each user's Jellyfin watchlist to their Seerr watchlist.\n\nConfigure the task triggers to run this task periodically for automatic syncing.";

        public string Category => "Jellyfin Enhanced";

        internal static bool IsFeatureEnabled([NotNullWhen(true)] Configuration.PluginConfiguration? config) => config != null && config.SyncJellyfinWatchlistToSeerr && config.JellyseerrEnabled;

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
                    TimeOfDayTicks = TimeSpan.FromHours(3).Ticks + TimeSpan.FromMinutes(30).Ticks
                }
            };
        }

        public async Task ExecuteAsync(IProgress<double> progress, CancellationToken cancellationToken)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;

            if (!IsFeatureEnabled(config))
            {
                _logger.Info("[Jellyfin→Seerr Watchlist Sync] Sync is disabled in plugin configuration.");
                progress?.Report(100);
                return;
            }

            if (string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
            {
                _logger.Warning("[Jellyfin→Seerr Watchlist Sync] Jellyseerr URL or API key not configured.");
                progress?.Report(100);
                return;
            }

            _logger.Info("[Jellyfin→Seerr Watchlist Sync] Starting sync task...");
            progress?.Report(0);

            var urls = Shared.Seerr.SeerrAddresses.Parse(config.JellyseerrUrls, Shared.Seerr.SeerrAddressSeparators.Lines);

            if (urls.Length == 0)
            {
                _logger.Warning("[Jellyfin→Seerr Watchlist Sync] No valid Jellyseerr URL found.");
                progress?.Report(100);
                return;
            }

            var httpClient = Shared.Seerr.SeerrHttpHelper.CreateClient(_httpClientFactory);

            // The first address whose user list loads serves the whole run.
            var jellyseerrUrl = string.Empty;
            Dictionary<string, Shared.Seerr.SeerrLinkedUsers.Account>? jellyseerrUserMap = null;
            foreach (var url in urls)
            {
                jellyseerrUrl = url;
                jellyseerrUserMap = await GetJellyseerrUserMap(httpClient, url, config.JellyseerrApiKey, cancellationToken);
                if (jellyseerrUserMap != null) break;
            }

            if (jellyseerrUserMap == null)
            {
                _logger.Warning("[Jellyfin→Seerr Watchlist Sync] Unable to load the Seerr user list; nothing synced.");
                throw new SeerrTaskException("Seerr's user list could not be read, so nothing was synced.");
            }

            var blockedIds = Shared.Seerr.JellyseerrUserImportHelper
                .GetBlockedUserIds(config.JellyseerrImportBlockedUsers);
            var allUsers = _userManager.GetUsers().ToList();
            var jellyfinUsers = allUsers
                .Where(u => !blockedIds.Contains(u.Id.ToString().Replace("-", ""), StringComparer.OrdinalIgnoreCase))
                .ToList();

            var skippedBlocked = allUsers.Count - jellyfinUsers.Count;
            if (skippedBlocked > 0)
                _logger.Info($"[Jellyfin→Seerr Watchlist Sync] Skipping {skippedBlocked} blocked user(s)");

            _logger.Info($"[Jellyfin→Seerr Watchlist Sync] Found {jellyfinUsers.Count} Jellyfin users");

            // Every linked user's Jellyfin watchlist, from one read of the movies and series with TMDB IDs
            var watchlists = Features.Seerr.Services.LibraryWatchlists.Read(
                _libraryManager,
                _userDataManager,
                _databases,
                jellyfinUsers.Where(user => jellyseerrUserMap.ContainsKey(NormalizeUserId(user.Id.ToString()))),
                (user, ex) => _logger.Error($"[Jellyfin→Seerr Watchlist Sync] Could not read the Jellyfin watchlist of {user.Username}: {ex.Message}"),
                cancellationToken);

            var totalUsers = jellyfinUsers.Count;
            var processedUsers = 0;
            var totalItemsAdded = 0;
            var failedUsers = 0;

            foreach (var jellyfinUser in jellyfinUsers)
            {
                cancellationToken.ThrowIfCancellationRequested();

                try
                {
                    _logger.Info($"=================================================================================================================================");
                    _logger.Info($"[Jellyfin→Seerr Watchlist Sync] Processing user: {jellyfinUser.Username}");

                    var normalizedUserId = NormalizeUserId(jellyfinUser.Id.ToString());
                    if (!jellyseerrUserMap.TryGetValue(normalizedUserId, out var account))
                    {
                        _logger.Warning($"[Jellyfin→Seerr Watchlist Sync] No Seerr account linked for user: {jellyfinUser.Username}");
                        processedUsers++;
                        continue;
                    }

                    var jellyseerrUserId = account.Id;

                    // This user's Jellyfin watchlist items (Likes == true)
                    if (watchlists.Of(jellyfinUser) is not { } jellyfinWatchlist)
                    {
                        failedUsers++;
                        processedUsers++;
                        continue;
                    }

                    _logger.Info($"[Jellyfin→Seerr Watchlist Sync] User {jellyfinUser.Username}: {jellyfinWatchlist.Count} items in Jellyfin watchlist");

                    if (jellyfinWatchlist.Count == 0)
                    {
                        processedUsers++;
                        continue;
                    }

                    // Get this user's current Seerr watchlist to avoid duplicates
                    Task<HashSet<string>?> OnSeerrsList() => Features.Seerr.Services.SeerrWatchlistReader.ReadKeysAsync(
                        httpClient, jellyseerrUrl, jellyseerrUserId, config.JellyseerrApiKey,
                        m => _logger.Warning($"[Jellyfin→Seerr Watchlist Sync] {m}"), cancellationToken);
                    var seerrWatchlistKeys = await OnSeerrsList();
                    if (seerrWatchlistKeys == null)
                    {
                        _logger.Warning($"[Jellyfin→Seerr Watchlist Sync] Could not read the Seerr watchlist for {jellyfinUser.Username}; skipping this user.");
                        failedUsers++;
                        processedUsers++;
                        continue;
                    }

                    // When Seerr removals are followed, an item that was on both lists and is now
                    // missing from Seerr was removed there on purpose: don't push it back.
                    HashSet<string>? removedInSeerr = null;
                    if (Features.Seerr.Services.WatchlistSyncPlanner.IsActive(config)
                        && Features.Seerr.Services.WatchlistSyncPlanner.HonoursSeerrRemovals(Features.Seerr.Services.WatchlistSyncPlanner.ParseMode(config.WatchlistRemovalSync)))
                    {
                        removedInSeerr = new HashSet<string>(
                            Features.Seerr.Services.WatchlistSyncPlanner.SyncedBefore(_userConfigurationManager.GetWatchlistSyncState(jellyfinUser.Id), config, account)
                                .Where(k => !seerrWatchlistKeys.Contains(k)),
                            StringComparer.OrdinalIgnoreCase);
                    }

                    var itemsAdded = 0;
                    var itemsAlreadyPresent = 0;
                    var itemsSkipped = 0;
                    var unanswered = false;
                    // Seerr says "conflict" for what is on the list already, but also for a fault of its database.
                    var unsure = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

                    foreach (var item in jellyfinWatchlist)
                    {
                        cancellationToken.ThrowIfCancellationRequested();

                        var key = item.Key;

                        if (seerrWatchlistKeys.Contains(key))
                        {
                            itemsAlreadyPresent++;
                            continue;
                        }

                        if (removedInSeerr != null && removedInSeerr.Contains(key))
                        {
                            itemsSkipped++;
                            continue;
                        }

                        var result = await AddToSeerrWatchlist(
                            httpClient, jellyseerrUrl, jellyseerrUserId, config.JellyseerrApiKey,
                            item.TmdbId, item.MediaType, item.Name, cancellationToken);

                        if (result == 1)
                        {
                            itemsAdded++;
                            totalItemsAdded++;
                            seerrWatchlistKeys.Add(key);
                            _logger.Info($"[Jellyfin→Seerr Watchlist Sync] ✓ Added to Seerr watchlist: {item.Name} for user {jellyfinUser.Username}");
                        }
                        else if (result == 0)
                        {
                            itemsAlreadyPresent++;
                            seerrWatchlistKeys.Add(key);
                            unsure.Add(key);
                        }
                        else
                        {
                            itemsSkipped++;
                            unanswered |= result == -2;
                        }
                    }

                    if (unsure.Count > 0)
                    {
                        // Up to version 3.1 Seerr has each number once on a list, for a film or a series, and refuses the other for good.
                        var now = await OnSeerrsList();
                        bool IsThere(string kind, int tmdbId) => now?.Contains(Features.Seerr.Services.WatchlistSyncPlanner.Key(kind, tmdbId)) == true;
                        var missing = jellyfinWatchlist.Count(item => unsure.Contains(item.Key) && !IsThere("movie", item.TmdbId) && !IsThere("tv", item.TmdbId));
                        if (missing > 0)
                        {
                            _logger.Warning($"[Jellyfin→Seerr Watchlist Sync] Seerr said \"conflict\" for {missing} title(s) of {jellyfinUser.Username}, and they are not on its watchlist: it may not be able to write to its database.");
                            unanswered = true;
                        }
                    }

                    NoteOnBothLists(config, jellyfinUser.Id, account, jellyfinWatchlist.Select(item => item.Key).Where(key => seerrWatchlistKeys.Contains(key) && !unsure.Contains(key)));
                    _logger.Info($"[Jellyfin→Seerr Watchlist Sync] User {jellyfinUser.Username}: Added {itemsAdded}, already present {itemsAlreadyPresent}, skipped {itemsSkipped}");
                    if (unanswered) failedUsers++;
                }
                catch (Exception ex) when (!cancellationToken.IsCancellationRequested)
                {
                    _logger.Error($"[Jellyfin→Seerr Watchlist Sync] Error processing user {jellyfinUser.Username}: {ex.Message}");
                    failedUsers++;
                }

                processedUsers++;
                progress?.Report((double)processedUsers / totalUsers * 100);
            }

            _logger.Info($"=================================================================================================================================");
            _logger.Info($"[Jellyfin→Seerr Watchlist Sync] Completed. Added {totalItemsAdded} total items across {processedUsers} users");
            progress?.Report(100);
            SeerrTaskException.ThrowIfUsersFailed(failedUsers);
        }

        // The removal sync notes this too, but only from the first address. While that is down, a title that came to Seerr
        // through another one and was then taken off here would look new to the sync from Seerr, and be put back.
        private void NoteOnBothLists(PluginConfiguration config, Guid userId, Shared.Seerr.SeerrLinkedUsers.Account account, IEnumerable<string> onBoth)
        {
            if (!WatchlistSyncPlanner.IsActive(config)) return;
            var known = WatchlistSyncPlanner.SyncedBefore(_userConfigurationManager.GetWatchlistSyncState(userId), config, account).ToHashSet(StringComparer.OrdinalIgnoreCase);
            var before = known.Count;
            known.UnionWith(onBoth);
            if (known.Count == before) return;
            _userConfigurationManager.SaveWatchlistSyncState(userId, WatchlistSyncPlanner.NoteOf(known, config, account));
        }

        private static string NormalizeUserId(string? userId)
            => string.IsNullOrEmpty(userId) ? string.Empty : userId.Replace("-", string.Empty);

        // Null when the user list could not be read to its end.
        private async Task<Dictionary<string, Shared.Seerr.SeerrLinkedUsers.Account>?> GetJellyseerrUserMap(HttpClient httpClient, string jellyseerrUrl, string apiKey, CancellationToken cancellationToken)
        {
            try
            {
                var (links, error) = await Shared.Seerr.SeerrLinkedUsers.ReadAllAsync(httpClient, jellyseerrUrl, apiKey, cancellationToken);
                if (error != null)
                {
                    _logger.Warning($"[Jellyfin→Seerr Watchlist Sync] Failed to get users: code={error.Code} status={error.HttpStatus} — {error.Message}");
                }

                return links;
            }
            catch (Exception ex) when (!cancellationToken.IsCancellationRequested)
            {
                _logger.Error($"[Jellyfin→Seerr Watchlist Sync] Error building user map: {ex.Message}");
                return null;
            }
        }

        // Returns: 1 = added, 0 = already present, -1 = Seerr does not take this title, which it says of some every night and
        // always with a 500 of its own, -2 = the title did not get that far: no answer, a proxy's, or nobody may add any.
        private async Task<int> AddToSeerrWatchlist(HttpClient httpClient, string jellyseerrUrl, string jellyseerrUserId, string apiKey, int tmdbId, string mediaType, string title, CancellationToken cancellationToken)
        {
            try
            {
                var requestUri = $"{jellyseerrUrl}/api/v1/watchlist";
                var body = JsonSerializer.Serialize(new { tmdbId, mediaType, title });
                using var request = Shared.Seerr.SeerrHttpHelper.BuildRequest(HttpMethod.Post, requestUri, apiKey, jellyseerrUserId, body);
                using var response = await httpClient.SendAsync(request, cancellationToken);
                var (json, error) = await Shared.Seerr.SeerrHttpHelper.ReadResponseAsync(response, requestUri, cancellationToken);
                // A proxy's own message comes as JSON and with status 200 too. Noted as on both lists, a title Seerr never got
                // would look taken off there, and the removal sync would take it off the Jellyfin watchlist.
                if (error == null && !IsEntryOf(json, tmdbId))
                {
                    error = Shared.Seerr.SeerrError.UnusableWriteAnswer((int)response.StatusCode, requestUri);
                }

                if (error != null)
                {
                    if (error.HttpStatus == 409)
                        return 0; // already in watchlist
                    _logger.Warning($"[Jellyfin→Seerr Watchlist Sync] Failed to add {title} (TMDB:{tmdbId}): {error.Code} {error.HttpStatus}");
                    return error is { Code: Shared.Seerr.SeerrErrorCode.UpstreamError, HttpStatus: 500 } ? -1 : -2;
                }

                return 1;
            }
            catch (Exception ex) when (!cancellationToken.IsCancellationRequested)
            {
                _logger.Error($"[Jellyfin→Seerr Watchlist Sync] Error adding {title} to Seerr watchlist: {ex.Message}");
                return -2;
            }
        }

        // Seerr answers with the entry it made.
        private static bool IsEntryOf(string? json, int tmdbId)
        {
            if (!Shared.Seerr.SeerrRequestOutcomes.IsUsableWriteResponse(json ?? string.Empty)) return false;
            using var entry = JsonDocument.Parse(json!);
            return entry.RootElement.ValueKind == JsonValueKind.Object
                && entry.RootElement.TryGetProperty("tmdbId", out var id) && id.ValueKind == JsonValueKind.Number
                && id.TryGetInt32(out var added) && added == tmdbId;
        }
    }
}
