using System;
using System.Collections.Generic;
using System.IO;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Model.Tasks;
using Microsoft.Extensions.Logging;
using Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Activity.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Admin.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Hosting;

namespace Jellyfin.Plugin.JellyfinEnhanced.Services
{
    public class StartupService : IScheduledTask
    {
        private readonly Logger _logger;
        private readonly IApplicationPaths _applicationPaths;
        private readonly AutoSeasonRequestMonitor _autoSeasonRequestMonitor;
        private readonly AutoMovieRequestMonitor _autoMovieRequestMonitor;
        private readonly WatchlistMonitor _watchlistMonitor;
        private readonly TagCacheService _tagCacheService;
        private readonly TagCacheMonitor _tagCacheMonitor;
        private readonly SeerrScanTriggerService _seerrScanTriggerService;
        private readonly ActivityFavoriteMonitor _activityFavoriteMonitor;
        private readonly WhatsNewService _whatsNewService;
        private readonly ITaskManager _taskManager;
        private readonly AnalyticsReportingService _analyticsReportingService;
        private readonly HostCompatibilityService _hostCompatibility;
        private readonly Configuration.UserConfigurationManager _userConfigurationManager;

        public string Name => "Jellyfin Enhanced Startup";
        public string Key => "JellyfinEnhancedStartup";
        public string Description => "Initializes Jellyfin Enhanced background services and performs necessary cleanups. The client script is injected at request time by the injection middleware.";
        public string Category => "Jellyfin Enhanced";

        public StartupService(Logger logger, IApplicationPaths applicationPaths, AutoSeasonRequestMonitor autoSeasonRequestMonitor, AutoMovieRequestMonitor autoMovieRequestMonitor, WatchlistMonitor watchlistMonitor, TagCacheService tagCacheService, TagCacheMonitor tagCacheMonitor, SeerrScanTriggerService seerrScanTriggerService, ActivityFavoriteMonitor activityFavoriteMonitor, WhatsNewService whatsNewService, ITaskManager taskManager, AnalyticsReportingService analyticsReportingService, HostCompatibilityService hostCompatibility, Configuration.UserConfigurationManager userConfigurationManager)
        {
            _logger = logger;
            _applicationPaths = applicationPaths;
            _autoSeasonRequestMonitor = autoSeasonRequestMonitor;
            _autoMovieRequestMonitor = autoMovieRequestMonitor;
            _watchlistMonitor = watchlistMonitor;
            _tagCacheService = tagCacheService;
            _tagCacheMonitor = tagCacheMonitor;
            _seerrScanTriggerService = seerrScanTriggerService;
            // Constructor-injected purely to force DI to construct it here: it
            // self-subscribes to IUserDataManager.UserDataSaved in its own
            // constructor (same pattern as SpoilerNextUnwatchedService), so
            // nothing else needs to call a method on it -- it just needs to exist.
            _activityFavoriteMonitor = activityFavoriteMonitor;
            _whatsNewService = whatsNewService;
            _taskManager = taskManager;
            _analyticsReportingService = analyticsReportingService;
            _hostCompatibility = hostCompatibility;
            _userConfigurationManager = userConfigurationManager;
        }

        public async Task ExecuteAsync(IProgress<double> progress, CancellationToken cancellationToken)
        {
            await OwnThread.Run(() =>
            {
                _logger.Info("Jellyfin Enhanced Startup Task run successfully.");
                var isStale = _hostCompatibility.IsStale;
                if (_hostCompatibility.IsHostUnsupported)
                {
                    // Loud on purpose: an unsupported server is a common cause of "random feature X throws" reports.
                    _logger.Error($"UNSUPPORTED JELLYFIN VERSION: {_hostCompatibility.GetCompatibilityMessage(isStale, includeReleasesLink: true)}");
                }
                else if (isStale)
                {
                    _logger.Warning($"STALE PLUGIN BUILD: {_hostCompatibility.GetCompatibilityMessage(isStale)}");
                }
                EnsureScriptInjected();
                // Restarts a feature task's schedule when its feature is switched on (only
                // attached here, so it needs this task's startup trigger).
                try
                {
                    if (JellyfinEnhanced.Instance is { } plugin) FeatureTaskTriggers.Attach(_taskManager, plugin, _logger);
                }
                catch (System.Exception ex)
                {
                    _logger.Warning($"[Tasks] Could not watch for features being switched on: {ex.Message}");
                }

                // Diffs the config page's settings against the previous startup's
                // snapshot to auto-detect new ones for the What's New banner.
                _whatsNewService.CheckForNewSettings();

                // Initialize auto season request monitoring
                _autoSeasonRequestMonitor.Initialize();

                // Initialize auto movie request monitoring
                _autoMovieRequestMonitor.Initialize();

                // Initialize watchlist monitoring
                _watchlistMonitor.Initialize();

                // Initialize on-demand Seerr recently-added scan trigger
                _seerrScanTriggerService.Initialize();

                // Track who can read the cache (any poster tag type on for the
                // admin or a user, native poster tags, the audio language sync),
                // with the switch on or off, so turning it on later knows too.
                try
                {
                    _tagCacheService.InitializeDemand(_userConfigurationManager);
                }
                catch (System.Exception ex)
                {
                    _logger.Error($"[TagCache] Could not read who shows poster tags (the cache stays in service): {ex.Message}");
                }

                // Another thread again: it asks every file of every person, and one on a network folder that is gone
                // may never answer.
                _ = OwnThread.Run(() =>
                {
                    try
                    {
                        _userConfigurationManager.KeepFilesFromOtherAccounts();
                    }
                    catch (System.Exception ex) when (ex is IOException or UnauthorizedAccessException)
                    {
                        _logger.Warning($"Could not look through the rights of the plugin's files: {ex.Message}");
                    }
                });

                // Load tag cache from disk. New/changed items are picked up by the
                // monitor via Jellyfin's library scan events (ItemAdded/ItemUpdated).
                // A full rebuild runs daily at 3 AM or can be triggered manually.
                // Wrapped in try/catch so a cache failure never prevents the rest of
                // the plugin from working (tags just fall back to batch mode).
                //
                // Honor the "Server-Side Tag Cache" admin setting here: when it is
                // disabled, the cache is fully out of service, so skip the load,
                // the monitor, and the initial full build — an admin who opted out
                // must not pay any cache cost at startup (historically the
                // unconditional build here OOM-killed large-library servers in a
                // startup crash loop; the build is paged now, but off means off).
                // Clients fall back to per-page batch tag requests while the
                // tag-cache endpoint returns 404 with the setting off.
                if (JellyfinEnhanced.Instance?.Configuration?.TagCacheServerMode != true)
                {
                    _logger.Info("[TagCache] Server-Side Tag Cache is disabled; skipping cache load and build (tags will use batch fallback).");
                }
                else
                {
                    try
                    {
                        // Nothing can read the cache: leave it idle (no load, no
                        // build, no maintenance) until something can; the monitor
                        // is subscribed anyway and ignores events while idle.
                        if (_tagCacheService.TryEnterIdleAtStartup())
                        {
                            _tagCacheMonitor.Initialize();
                        }
                        else
                        {
                            // Before the load, so an item changed meanwhile is queued: the cache
                            // applies nothing until a snapshot or a build is published.
                            _tagCacheMonitor.Initialize();
                            _tagCacheService.LoadFromDiskIfUnloaded(settingsJustRead: true);

                            // No cache on disk: queue the dedicated BuildTagCacheTask
                            // instead of building inline, so a slow build shows up
                            // under its own "Refresh Tag Cache" task, not this one.
                            // The same for one an earlier version wrote, shown until then.
                            if (_tagCacheService.NeedsFullBuild)
                            {
                                _logger.Info(_tagCacheService.Count == 0 ? "[TagCache] No cache on disk; queuing the tag cache build." : "[TagCache] The cache on disk is from an earlier version; queuing the tag cache build.");
                                _taskManager.QueueScheduledTask<BuildTagCacheTask>();
                            }
                        }
                    }
                    catch (System.Exception ex)
                    {
                        _logger.Error($"[TagCache] Failed to initialize tag cache (tags will use batch fallback): {ex.Message}");
                    }
                }

                _tagCacheService.EndStartupLoad();

                _logger.Info("Jellyfin Enhanced Startup Task completed successfully.");
            }, cancellationToken);

            // Fire-and-forget: sends now if a report is due, instead of waiting
            // for AnalyticsReportTask's daily trigger. No-ops safely otherwise. Not on
            // this thread: a report counts what is in the files of every person first.
            _ = Task.Run(() => _analyticsReportingService.ReportIfDueAsync(CancellationToken.None), CancellationToken.None);
        }

        // Request-time script injection.
        //
        // The client <script> tag is injected into web/index.html at request time by
        // ScriptInjectionStartupFilter (and branding by BrandingAssetStartupFilter), so
        // nothing is written to the web folder on startup. The legacy on-disk index.html
        // rewrite is kept only as an explicit fallback for admins who disable the middleware.
        private void EnsureScriptInjected()
        {
            var config = JellyfinEnhanced.Instance?.Configuration;

            if (config != null && config.DisableScriptInjectionMiddleware)
            {
                _logger.Info("Script injection middleware is disabled; using the legacy on-disk index.html fallback.");
                JellyfinEnhanced.Instance?.InjectScript();
                return;
            }

            _logger.Info("Client script will be injected at request time by the injection middleware.");
        }


        public IEnumerable<TaskTriggerInfo> GetDefaultTriggers()
        {
            yield return new TaskTriggerInfo()
            {
                Type = TaskTriggerInfoType.StartupTrigger
            };
        }
    }
}