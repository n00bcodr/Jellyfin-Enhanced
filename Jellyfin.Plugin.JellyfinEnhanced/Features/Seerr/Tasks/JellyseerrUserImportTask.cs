using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.Linq;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Extensions;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services;

namespace Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks
{
    public class JellyseerrUserImportTask : IScheduledTask, IConfigurableScheduledTask
    {
        private readonly IUserManager _userManager;
        private readonly IHttpClientFactory _httpClientFactory;
        private readonly Logger _logger;

        public JellyseerrUserImportTask(
            IUserManager userManager,
            IHttpClientFactory httpClientFactory,
            Logger logger)
        {
            _userManager = userManager;
            _httpClientFactory = httpClientFactory;
            _logger = logger;
        }

        public string Name => "Import Jellyfin Users to Seerr";

        public string Key => "JellyfinEnhancedJellyseerrUserImport";

        public string Description => "Imports all Jellyfin users into Seerr so they can use Seerr Search without needing to visit the Seerr UI.\n\nAlready imported users are automatically skipped. Configure the task triggers to run this task periodically.";

        public string Category => "Jellyfin Enhanced";

        internal static bool IsFeatureEnabled([NotNullWhen(true)] Configuration.PluginConfiguration? config) => config != null && config.JellyseerrAutoImportUsers && config.JellyseerrEnabled;

        public bool IsHidden => !IsFeatureEnabled(JellyfinEnhanced.Instance?.Configuration);

        public bool IsEnabled => !IsHidden;

        public bool IsLogged => true;

        public IEnumerable<TaskTriggerInfo> GetDefaultTriggers()
        {
            return new[]
            {
                new TaskTriggerInfo
                {
                    Type = TaskTriggerInfoType.IntervalTrigger,
                    IntervalTicks = TimeSpan.FromHours(6).Ticks
                }
            };
        }

        public async Task ExecuteAsync(IProgress<double> progress, CancellationToken cancellationToken)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;

            if (!IsFeatureEnabled(config))
            {
                _logger.Info("[Jellyseerr User Import] Auto-import is disabled in plugin configuration.");
                progress?.Report(100);
                return;
            }

            if (string.IsNullOrEmpty(config.JellyseerrUrls) || string.IsNullOrEmpty(config.JellyseerrApiKey))
            {
                _logger.Warning("[Jellyseerr User Import] Jellyseerr URL or API key not configured.");
                progress?.Report(100);
                return;
            }

            _logger.Info("[Jellyseerr User Import] Starting Jellyseerr user import task...");
            progress?.Report(0);

            var urls = SeerrAddresses.Parse(config.JellyseerrUrls, SeerrAddressSeparators.Lines);
            var jellyfinUsers = _userManager.GetUsers().ToList();
            var blockedIds = JellyseerrUserImportHelper.GetBlockedUserIds(config.JellyseerrImportBlockedUsers);
            var userIds = jellyfinUsers
                .Select(u => u.Id.ToString().Replace("-", ""))
                .Where(id => !blockedIds.Contains(id))
                .ToList();

            _logger.Info($"[Jellyseerr User Import] Found {jellyfinUsers.Count} Jellyfin users ({userIds.Count} after excluding {blockedIds.Count} blocked).");
            progress?.Report(25);

            cancellationToken.ThrowIfCancellationRequested();
            var importResult = await JellyseerrUserImportHelper.BulkImportAsync(
                userIds, urls, config.JellyseerrApiKey, _httpClientFactory, _logger, cancellationToken);

            if (importResult.Unanswered || importResult.Imported > 0)
            {
                // Only flush caches when at least one user was actually
                // imported (or may have been, without an answer), otherwise a 0-imported
                // partial-failure run wipes every healthy cache entry.
                SeerrCaches.ClearUserCaches();
            }

            if (importResult.Unanswered)
            {
                _logger.Warning("[Jellyseerr User Import] Seerr gave no clear answer; the import may still be running there.");
                // "Completed" in Scheduled Tasks would say that the users are there.
                throw new SeerrTaskException("Seerr did not say whether it imported the users. The import may still be running there.");
            }
            else if (importResult.Completed)
            {
                _logger.Info($"[Jellyseerr User Import] Completed. {importResult.Imported} new user(s) imported out of {userIds.Count} sent. Errors: {importResult.Errors.Count}");
            }
            else
            {
                _logger.Warning("[Jellyseerr User Import] Import failed on all configured Jellyseerr URLs.");
                throw new SeerrTaskException("No Seerr address took the users, so none was imported.");
            }

            progress?.Report(100);
        }
    }
}
