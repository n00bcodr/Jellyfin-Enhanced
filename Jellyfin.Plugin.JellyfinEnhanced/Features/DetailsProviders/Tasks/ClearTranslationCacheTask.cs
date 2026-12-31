using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using MediaBrowser.Model.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks
{
    /// Scheduled task that has every client fetch its cached translations again: an open page at once, any other as it is opened.
    public partial class ClearTranslationCacheTask : IScheduledTask
    {
        private readonly Logger _logger;

        public ClearTranslationCacheTask(Logger logger)
        {
            _logger = logger;
        }

        public string Name => "Refresh Translation Cache";

        public string Key => "JellyfinEnhancedClearTranslationCache";

        public string Description => "Has all clients fetch the translations again: open pages at once, others when they are opened. Runs on startup to ensure fresh translations after plugin updates.";

        public string Category => "Jellyfin Enhanced";

        public IEnumerable<TaskTriggerInfo> GetDefaultTriggers()
        {
            return new[]
            {
                new TaskTriggerInfo
                {
                    Type = TaskTriggerInfoType.StartupTrigger
                }
            };
        }

        public Task ExecuteAsync(IProgress<double> progress, CancellationToken cancellationToken)
        {
            var plugin = JellyfinEnhanced.Instance;
            if (plugin?.Configuration == null)
            {
                _logger.Warning("[Clear Translation Cache] Plugin configuration is not available.");
                progress?.Report(100);
                return Task.CompletedTask;
            }

            // Set and saved inside the configuration write lock, so a save or Media Tags patch swapping the
            // configuration at the same moment cannot put the previous signal back.
            var timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            var saved = plugin.UpdateConfiguration(
                config =>
                {
                    config.ClearTranslationCacheTimestamp = timestamp;
                    return config;
                },
                fullSave: false);

            if (saved) _logger.Info($"[Clear Translation Cache] Translation cache clear signal set at {new DateTimeOffset(DateTimeOffset.FromUnixTimeMilliseconds(timestamp).DateTime, TimeSpan.Zero):O}. Open pages fetch the translations again now, others when they are opened.");
            else _logger.Warning("[Clear Translation Cache] Pages fetch no translations again: the settings file cannot be read, so nothing is saved.");

            progress?.Report(100);
            return Task.CompletedTask;
        }
    }
}
