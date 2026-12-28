using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Entities;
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
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Extensions;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks
{
    // Scheduled task that mirrors watchlist removals between Jellyfin and Seerr.
    // See WatchlistSyncPlanner for how a removal is told apart from a pending addition.
    public class WatchlistRemovalSyncTask : IScheduledTask, IConfigurableScheduledTask
    {
        private const string Tag = "[Watchlist Removal Sync]";

        private readonly ILibraryManager _libraryManager;
        private readonly IUserManager _userManager;
        private readonly IUserDataManager _userDataManager;
        private readonly IDbContextFactory<JellyfinDbContext> _databases;
        private readonly IHttpClientFactory _httpClientFactory;
        private readonly UserConfigurationManager _userConfigurationManager;
        private readonly Logger _logger;

        public WatchlistRemovalSyncTask(
            ILibraryManager libraryManager,
            IUserManager userManager,
            IUserDataManager userDataManager,
            IDbContextFactory<JellyfinDbContext> databases,
            IHttpClientFactory httpClientFactory,
            UserConfigurationManager userConfigurationManager,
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

        public string Name => "Sync Watchlist Removals between Jellyfin and Seerr";

        public string Key => "JellyfinEnhancedWatchlistRemovalSync";

        public string Description => "Mirrors watchlist removals between Jellyfin and Seerr, in the direction chosen in the plugin settings (Seerr > Watchlist > Removals).\n\nOnly items that were on both watchlists are ever removed. Run it after the two watchlist add syncs.";

        public string Category => "Jellyfin Enhanced";

        internal static bool IsFeatureEnabled([NotNullWhen(true)] PluginConfiguration? config) => WatchlistSyncPlanner.IsActive(config);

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
                    TimeOfDayTicks = TimeSpan.FromHours(4).Ticks
                }
            };
        }

        public async Task ExecuteAsync(IProgress<double> progress, CancellationToken cancellationToken)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;

            if (!IsFeatureEnabled(config))
            {
                _logger.Info($"{Tag} Removal sync is disabled in plugin configuration.");
                progress?.Report(100);
                return;
            }

            if (string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
            {
                _logger.Warning($"{Tag} Seerr URL or API key not configured.");
                progress?.Report(100);
                return;
            }

            var mode = WatchlistSyncPlanner.ParseMode(config.WatchlistRemovalSync);
            var seerrUrl = SeerrAddresses.Parse(config.JellyseerrUrls, SeerrAddressSeparators.Lines).FirstOrDefault();
            if (seerrUrl == null)
            {
                _logger.Warning($"{Tag} No valid Seerr URL found.");
                progress?.Report(100);
                return;
            }

            _logger.Info($"{Tag} Starting (removals followed from: {mode})...");
            progress?.Report(0);

            var httpClient = SeerrHttpHelper.CreateClient(_httpClientFactory);
            var seerrUserMap = await GetSeerrUserMap(httpClient, seerrUrl, config.JellyseerrApiKey, cancellationToken);
            if (seerrUserMap == null)
            {
                _logger.Warning($"{Tag} Unable to load the Seerr user list; nothing removed.");
                throw new SeerrTaskException("Seerr's user list could not be read, so nothing was removed.");
            }

            var blockedIds = JellyseerrUserImportHelper.GetBlockedUserIds(config.JellyseerrImportBlockedUsers);
            var users = _userManager.GetUsers()
                .Where(u => !blockedIds.Contains(u.Id.ToString().Replace("-", ""), StringComparer.OrdinalIgnoreCase))
                .ToList();
            foreach (var user in users.Where(user => !seerrUserMap.ContainsKey(user.Id.ToString().Replace("-", "")))) EndNotesOfAnyAccount(user, config);

            if (seerrUserMap.Count == 0)
            {
                _logger.Warning($"{Tag} No Seerr user is linked to a Jellyfin user; nothing removed.");
                progress?.Report(100);
                return;
            }

            var watchlists = LibraryWatchlists.Read(
                _libraryManager,
                _userDataManager,
                _databases,
                users.Where(user => seerrUserMap.ContainsKey(user.Id.ToString().Replace("-", ""))),
                (user, ex) => _logger.Error($"{Tag} Could not read the Jellyfin watchlist of {user.Username}: {ex.Message}"),
                cancellationToken);

            // A movie with several versions is several library items sharing one TMDB id, and a
            // like can sit on any of them, so every item per key is kept.
            var byKey = watchlists.Titles.ToLookup(title => title.Key, StringComparer.OrdinalIgnoreCase);
            var inLibrary = new HashSet<string>(byKey.Select(versions => versions.Key), StringComparer.OrdinalIgnoreCase);

            var processed = 0;
            var removedFromSeerr = 0;
            var removedFromJellyfin = 0;
            var failedUsers = 0;

            foreach (var user in users)
            {
                cancellationToken.ThrowIfCancellationRequested();
                try
                {
                    if (!seerrUserMap.TryGetValue(user.Id.ToString().Replace("-", ""), out var account))
                    {
                        continue;
                    }

                    // Unread is not empty: that would look like "everything was removed".
                    if (watchlists.Of(user) is not { } liked)
                    {
                        failedUsers++;
                        continue;
                    }

                    var seerrUserId = account.Id;
                    var isShort = false;
                    Task<HashSet<string>?> OnSeerrsList() => SeerrWatchlistReader.ReadKeysAsync(httpClient, seerrUrl, seerrUserId, config.JellyseerrApiKey, m => _logger.Warning($"{Tag} {m}"), cancellationToken, (listed, titles) =>
                    {
                        // Not a failed run: it can stay so for good, and trying again does not help.
                        isShort = true;
                        _logger.Warning($"{Tag} Seerr says that the watchlist of {user.Username} has {titles} titles and lists {listed}. A title that is missing there may not have been removed, so no removal is copied for this user in this run. Seerr does not list what is on a Plex watchlist without a TMDB id: as long as such a title is on it, this stays so.");
                    });
                    var seerrList = await OnSeerrsList();
                    if (isShort) continue;
                    if (seerrList == null)
                    {
                        // An unreadable list must never look like "everything was removed".
                        _logger.Warning($"{Tag} Could not read the Seerr watchlist for {user.Username}; skipping this user.");
                        failedUsers++;
                        continue;
                    }

                    var jellyfinList = new HashSet<string>(liked.Select(title => title.Key), StringComparer.OrdinalIgnoreCase);

                    var before = WatchlistSyncPlanner.SyncedBefore(_userConfigurationManager.GetWatchlistSyncState(user.Id), config, account);
                    var plan = WatchlistSyncPlanner.Compute(before, jellyfinList, seerrList, inLibrary, mode);

                    // A title can come to Seerr, or move to a page already read, while its list is read. So it is only taken off
                    // here, or forgotten when it is off this list too, when a second look does not find it either.
                    if (before.Any(key => !plan.NextSynced.Contains(key) && !plan.RemoveFromSeerr.Contains(key)))
                    {
                        var again = await OnSeerrsList();
                        if (isShort) continue;
                        if (again == null)
                        {
                            _logger.Warning($"{Tag} Could not read the Seerr watchlist for {user.Username} a second time; skipping this user.");
                            failedUsers++;
                            continue;
                        }

                        seerrList.UnionWith(again);
                        plan = WatchlistSyncPlanner.Compute(before, jellyfinList, seerrList, inLibrary, mode);
                    }

                    var next = plan.NextSynced;
                    var refused = false;
                    foreach (var key in plan.RemoveFromSeerr)
                    {
                        cancellationToken.ThrowIfCancellationRequested();
                        if (!IsTakenOff(user, byKey[key].Select(title => title.Id).ToList())) { next.Add(key); continue; }
                        var (mediaType, tmdbId) = SplitKey(key);
                        if (await RemoveFromSeerr(httpClient, seerrUrl, seerrUserId, config.JellyseerrApiKey, mediaType, tmdbId, user.Username, cancellationToken))
                        {
                            removedFromSeerr++;
                            _logger.Info($"{Tag} Removed from Seerr watchlist: {key} for {user.Username}");
                        }
                        else
                        {
                            next.Add(key); // retry next run
                            refused = true;
                        }
                    }

                    foreach (var key in plan.RemoveFromJellyfin)
                    {
                        var versions = byKey[key].ToList();
                        if (versions.Count == 0) { next.Add(key); continue; }
                        var outcomes = new HashSet<MarkOutcome>();
                        foreach (var (id, data) in _userDataManager.StatesToSave(_libraryManager, user, versions.Select(title => title.Id)))
                        {
                            if (data.Likes != true || _libraryManager.FindItem(id) is not { } version) continue;
                            // One that was deleted and is back waits until Jellyfin has given back what they had of it.
                            outcomes.Add(_databases.HasItsOwn(user.Id, version, DateTime.UtcNow) ? _userDataManager.SaveLikes(_libraryManager, user, version, data, null, _logger) : MarkOutcome.LeftOut);
                        }

                        if (outcomes.Contains(MarkOutcome.LeftOut)) { next.Add(key); continue; } // retry next run
                        if (outcomes.Contains(MarkOutcome.ChosenOtherwise)) continue;
                        removedFromJellyfin++;
                        _logger.Info($"{Tag} Removed from Jellyfin watchlist: {versions[0].Name} for {user.Username}");
                    }

                    // The sync to Seerr may still run, and have noted more titles meanwhile.
                    next.UnionWith(WatchlistSyncPlanner.SyncedBefore(_userConfigurationManager.GetWatchlistSyncState(user.Id), config, account).Except(before, StringComparer.OrdinalIgnoreCase));
                    _userConfigurationManager.SaveWatchlistSyncState(user.Id, WatchlistSyncPlanner.NoteOf(next, config, account));
                    if (refused) failedUsers++;
                }
                catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
                {
                    throw;
                }
                catch (Exception ex)
                {
                    _logger.Error($"{Tag} Error processing user {user.Username}: {ex.Message}");
                    failedUsers++;
                }

                processed++;
                progress?.Report((double)processed / Math.Max(users.Count, 1) * 100);
            }

            _logger.Info($"{Tag} Completed. Removed {removedFromSeerr} from Seerr and {removedFromJellyfin} from Jellyfin across {processed} users");
            progress?.Report(100);
            SeerrTaskException.ThrowIfUsersFailed(failedUsers);
        }

        // Notes of a released version name no account and count for any. Somebody without one gets a new one, with an empty list.
        private void EndNotesOfAnyAccount(User user, PluginConfiguration config)
        {
            try
            {
                var state = _userConfigurationManager.GetWatchlistSyncState(user.Id);
                if (state.Seerr != null || state.Synced.Count == 0) return;
                state.Seerr = WatchlistSyncPlanner.SeerrOf(config, string.Empty);
                _userConfigurationManager.SaveWatchlistSyncState(user.Id, state);
            }
            catch (Exception ex)
            {
                _logger.Warning($"{Tag} Could not look at what was synced for {user.Username}: {ex.Message}");
            }
        }

        // Whether the person took a title off that is not on their list here. One that was deleted and is back is on nobody's list until
        // Jellyfin has given back what they had of it, and what Jellyfin remembers can be from before that: so the database says it.
        private bool IsTakenOff(User user, List<Guid> versions)
            => versions.All(id => _libraryManager.FindItem(id) is { } version && _databases.HasItsOwn(user.Id, version, DateTime.UtcNow))
                && _userDataManager.StatesToSave(_libraryManager, user, versions).Values.All(state => state.Likes != true);

        private static (string MediaType, int TmdbId) SplitKey(string key)
        {
            var i = key.IndexOf(':');
            return (key[..i], int.Parse(key[(i + 1)..]));
        }

        private async Task<Dictionary<string, SeerrLinkedUsers.Account>?> GetSeerrUserMap(HttpClient httpClient, string seerrUrl, string apiKey, CancellationToken cancellationToken)
        {
            try
            {
                var (links, error) = await SeerrLinkedUsers.ReadAllAsync(httpClient, seerrUrl, apiKey, cancellationToken);
                if (error != null)
                {
                    _logger.Warning($"{Tag} Failed to get Seerr users: code={error.Code} status={error.HttpStatus} — {error.Message}");
                }

                return links;
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                _logger.Error($"{Tag} Error building Seerr user map: {ex.Message}");
                return null;
            }
        }

        private async Task<bool> RemoveFromSeerr(HttpClient httpClient, string seerrUrl, string seerrUserId, string apiKey, string mediaType, int tmdbId, string username, CancellationToken cancellationToken)
        {
            try
            {
                // Seerr answers 400 without mediaType since 3.2, and to a parameter it does not know before that. The number
                // alone is enough there: a list has it once, for a film or for a series.
                var uri = $"{seerrUrl}/api/v1/watchlist/{tmdbId}";
                using var request = SeerrHttpHelper.BuildRequest(HttpMethod.Delete, $"{uri}?mediaType={Uri.EscapeDataString(mediaType)}", apiKey, seerrUserId);
                using var first = await httpClient.SendAsync(request, cancellationToken);
                using var older = await KnowsNoMediaType(first, cancellationToken) ? SeerrHttpHelper.BuildRequest(HttpMethod.Delete, uri, apiKey, seerrUserId) : null;
                using var second = older == null ? null : await httpClient.SendAsync(older, cancellationToken);
                var response = second ?? first;
                if (SeerrHttpHelper.IsDeleted(response)) return true;
                _logger.Warning($"{Tag} Failed to remove TMDB:{tmdbId} from Seerr for {username}: HTTP {(int)response.StatusCode} {response.Content.Headers.ContentType?.MediaType}");
                return false;
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                _logger.Error($"{Tag} Error removing TMDB:{tmdbId} from Seerr for {username}: {ex.Message}");
                return false;
            }
        }

        private static async Task<bool> KnowsNoMediaType(HttpResponseMessage response, CancellationToken cancellationToken)
            => response.StatusCode == System.Net.HttpStatusCode.BadRequest && SeerrHttpHelper.IsJsonContentType(response)
                && SeerrHttpHelper.ExtractSeerrMessage(await response.Content.ReadAsStringAsync(cancellationToken))?.Contains("Unknown query parameter", StringComparison.Ordinal) == true;
    }
}
