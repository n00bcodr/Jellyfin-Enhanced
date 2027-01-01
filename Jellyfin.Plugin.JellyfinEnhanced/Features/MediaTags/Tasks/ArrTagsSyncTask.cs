using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.Linq;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Data.Enums;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks
{
    /// Scheduled task that syncs tags from Radarr and Sonarr to Jellyfin items. It also runs once after a save that changed what it uses.
    public class ArrTagsSyncTask : IScheduledTask, IConfigurableScheduledTask, IRunsAfterSave
    {
        private readonly ILibraryManager _libraryManager;
        private readonly IHttpClientFactory _httpClientFactory;
        private readonly Logger _logger;

        public ArrTagsSyncTask(
            ILibraryManager libraryManager,
            IHttpClientFactory httpClientFactory,
            Logger logger)
        {
            _libraryManager = libraryManager;
            _httpClientFactory = httpClientFactory;
            _logger = logger;
        }

        public string Name => "Sync Tags from *arr to Jellyfin";

        public string Key => "JellyfinEnhancedArrTagsSync";

        public string Description => "Fetches tags from Radarr and Sonarr and adds them to Jellyfin items as metadata tags. \n\n Configure the task triggers to run this task periodically for new items to be synced automatically.";

        public string Category => "Jellyfin Enhanced";

        internal static bool IsFeatureEnabled([NotNullWhen(true)] Configuration.PluginConfiguration? config) => config != null && config.ArrTagsSyncEnabled;

        public bool IsHidden => !IsFeatureEnabled(JellyfinEnhanced.Instance?.Configuration);

        public bool IsEnabled => !IsHidden;

        public bool IsLogged => true;

        string? IRunsAfterSave.Uses(Configuration.PluginConfiguration config) => !IsFeatureEnabled(config) ? null : IRunsAfterSave.Settings(
            PrefixOf(config), config.ArrTagsClearOldTags, config.ArrTagsSyncFilter,
            config.GetEnabledRadarrInstances().Select(instance => new { instance.Url, instance.ApiKey }), config.IsRadarrInstancesCorrupt(),
            config.GetEnabledSonarrInstances().Select(instance => new { instance.Url, instance.ApiKey }), config.IsSonarrInstancesCorrupt());

        // A blank prefix would match every tag in the clean-up of a run: use the server's default,
        // the one the details-page links fall back to.
        private static string PrefixOf(Configuration.PluginConfiguration config)
            => string.IsNullOrEmpty(config.ArrTagsPrefix) ? "JE Arr Tag: " : config.ArrTagsPrefix;

        public IEnumerable<TaskTriggerInfo> GetDefaultTriggers()
        {
            // No default triggers - run on demand only
            return Array.Empty<TaskTriggerInfo>();
        }

        public async Task ExecuteAsync(IProgress<double> progress, CancellationToken cancellationToken)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;

            if (!IsFeatureEnabled(config))
            {
                _logger.Info("[ArrTags] Arr Tags Sync is disabled in plugin configuration.");
                progress?.Report(100);
                return;
            }

            _logger.Info("[ArrTags] Starting Arr Tags Sync task...");
            progress?.Report(0);

            var radarrService = new RadarrService(_httpClientFactory, _logger);
            var sonarrService = new SonarrService(_httpClientFactory, _logger);

            var radarrTags = new Dictionary<int, List<string>>();
            var sonarrTags = new Dictionary<string, List<string>>();

            // An instance that could not be read is unknown, not "no tags": its service's tags are
            // then not cleared this run, so an outage cannot strip them from the library.
            var radarrFailed = config.IsRadarrInstancesCorrupt();
            var sonarrFailed = config.IsSonarrInstancesCorrupt();

            // Fetch tags from all configured Radarr instances
            if (radarrFailed)
            {
                _logger.Error("[ArrTags] RadarrInstances config is corrupt JSON — no Radarr tags will sync this run. "
                    + "Admin must open the Arr Links config page and reset the corrupt value.");
            }
            var radarrInstances = config.GetEnabledRadarrInstances();
            if (radarrInstances.Count > 0)
            {
                foreach (var instance in radarrInstances)
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    try
                    {
                        _logger.Info($"[ArrTags] Fetching tags from Radarr instance: {instance.Name}");
                        var instanceTags = await radarrService.GetMovieTagsByTmdbId(instance.Url, instance.ApiKey, cancellationToken);
                        if (instanceTags == null)
                        {
                            radarrFailed = true;
                            continue;
                        }
                        _logger.Info($"[ArrTags] Fetched {instanceTags.Count} movie tag mappings from {instance.Name}");
                        foreach (var kvp in instanceTags)
                        {
                            if (radarrTags.TryGetValue(kvp.Key, out var existing))
                            {
                                foreach (var tag in kvp.Value)
                                {
                                    if (!existing.Contains(tag, StringComparer.OrdinalIgnoreCase))
                                        existing.Add(tag);
                                }
                            }
                            else
                            {
                                radarrTags[kvp.Key] = new List<string>(kvp.Value);
                            }
                        }
                    }
                    catch (OperationCanceledException) { throw; }
                    catch (Exception ex)
                    {
                        radarrFailed = true;
                        _logger.Error($"[ArrTags] Failed to sync tags from Radarr instance {instance.Name}: {ex.Message}");
                    }
                }
            }
            else
            {
                var allRadarr = config.GetRadarrInstances();
                if (allRadarr.Count > 0)
                    _logger.Info($"[ArrTags] All {allRadarr.Count} Radarr instances are disabled — skipping Radarr sync");
                else
                    _logger.Info("[ArrTags] No Radarr instances configured, skipping Radarr sync");
            }

            if (radarrFailed)
                _logger.Warning("[ArrTags] Radarr could not be read: movie tags already on items are left as they are this run");

            progress?.Report(25);
            cancellationToken.ThrowIfCancellationRequested();

            // Fetch tags from all configured Sonarr instances
            if (sonarrFailed)
            {
                _logger.Error("[ArrTags] SonarrInstances config is corrupt JSON — no Sonarr tags will sync this run. "
                    + "Admin must open the Arr Links config page and reset the corrupt value.");
            }
            var sonarrInstances = config.GetEnabledSonarrInstances();
            if (sonarrInstances.Count > 0)
            {
                foreach (var instance in sonarrInstances)
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    try
                    {
                        _logger.Info($"[ArrTags] Fetching tags from Sonarr instance: {instance.Name}");
                        var instanceTags = await sonarrService.GetSeriesTagsByImdbId(instance.Url, instance.ApiKey, cancellationToken);
                        if (instanceTags == null)
                        {
                            sonarrFailed = true;
                            continue;
                        }
                        _logger.Info($"[ArrTags] Fetched {instanceTags.Count} series tag mappings from {instance.Name}");
                        foreach (var kvp in instanceTags)
                        {
                            if (sonarrTags.TryGetValue(kvp.Key, out var existing))
                            {
                                foreach (var tag in kvp.Value)
                                {
                                    if (!existing.Contains(tag, StringComparer.OrdinalIgnoreCase))
                                        existing.Add(tag);
                                }
                            }
                            else
                            {
                                sonarrTags[kvp.Key] = new List<string>(kvp.Value);
                            }
                        }
                    }
                    catch (OperationCanceledException) { throw; }
                    catch (Exception ex)
                    {
                        sonarrFailed = true;
                        _logger.Error($"[ArrTags] Failed to sync tags from Sonarr instance {instance.Name}: {ex.Message}");
                    }
                }
            }
            else
            {
                var allSonarr = config.GetSonarrInstances();
                if (allSonarr.Count > 0)
                    _logger.Info($"[ArrTags] All {allSonarr.Count} Sonarr instances are disabled — skipping Sonarr sync");
                else
                    _logger.Info("[ArrTags] No Sonarr instances configured, skipping Sonarr sync");
            }

            if (sonarrFailed)
                _logger.Warning("[ArrTags] Sonarr could not be read: series tags already on items are left as they are this run");

            progress?.Report(50);
            cancellationToken.ThrowIfCancellationRequested();

            // Get all movies and series from Jellyfin
            var allItems = _libraryManager.GetItemIds(new InternalItemsQuery
            {
                IncludeItemTypes = new[] { BaseItemKind.Movie, BaseItemKind.Series },
                IsVirtualItem = false,
                Recursive = true
            });

            _logger.Info($"[ArrTags] Found {allItems.Count} items in Jellyfin library");

            var updatedCount = 0;
            var totalItems = allItems.Count;
            var processedItems = 0;
            var updatedItemNames = new List<string>(); // Track updated items for batch logging

            string tagPrefix = PrefixOf(config);
            bool clearOldTags = config.ArrTagsClearOldTags;

            // Parse sync filter - if empty, sync all tags
            var syncFilterTags = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (!string.IsNullOrWhiteSpace(config.ArrTagsSyncFilter))
            {
                var filterParts = config.ArrTagsSyncFilter.Split(new[] { ',', ';' }, StringSplitOptions.RemoveEmptyEntries);
                foreach (var part in filterParts)
                {
                    syncFilterTags.Add(part.Trim());
                }
                _logger.Info($"[ArrTags] Filtering tags to sync: {string.Join(", ", syncFilterTags)}");
            }

            foreach (var item in _libraryManager.ReadInPages(allItems, cancellationToken))
            {
                cancellationToken.ThrowIfCancellationRequested();

                List<string>? tagsToAdd = null;

                // Check if it's a movie
                if (item is Movie movie)
                {
                    var tmdbId = movie.GetProviderId(MediaBrowser.Model.Entities.MetadataProvider.Tmdb);
                    if (!string.IsNullOrWhiteSpace(tmdbId) && int.TryParse(tmdbId, out var tmdbIdInt))
                    {
                        if (radarrTags.TryGetValue(tmdbIdInt, out var tags))
                        {
                            tagsToAdd = tags;
                        }
                    }
                }
                // Check if it's a series
                else if (item is Series series)
                {
                    var imdbId = series.GetProviderId(MediaBrowser.Model.Entities.MetadataProvider.Imdb);
                    if (!string.IsNullOrWhiteSpace(imdbId))
                    {
                        if (sonarrTags.TryGetValue(imdbId, out var tags))
                        {
                            tagsToAdd = tags;
                        }
                    }
                }

                var clear = clearOldTags && !(item is Movie ? radarrFailed : sonarrFailed);

                // The tags the title should have, or null when it has them already.
                string[]? Updated(string[]? current)
                {
                    var tags = (current ?? Array.Empty<string>())
                        .Where(t => !clear || !t.StartsWith(tagPrefix, StringComparison.OrdinalIgnoreCase))
                        .ToList();
                    foreach (var tag in tagsToAdd ?? new List<string>())
                    {
                        // Apply sync filter - skip tags not in filter (if filter is set)
                        if (syncFilterTags.Count > 0 && !syncFilterTags.Contains(tag))
                        {
                            continue;
                        }

                        var formattedTag = $"{tagPrefix}{tag}";

                        // Only add if not already present
                        if (!tags.Contains(formattedTag, StringComparer.OrdinalIgnoreCase))
                        {
                            tags.Add(formattedTag);
                        }
                    }

                    return tags.SequenceEqual(current ?? Array.Empty<string>(), StringComparer.Ordinal) ? null : tags.ToArray();
                }

                // A title to change is loaded whole, and as it is now, right before it is saved: what this loop reads has no
                // images or locked fields, and may be minutes old.
                if (Updated(item.Tags) != null && _libraryManager.FindItem(item.Id) is { } title && Updated(title.Tags) is { } updatedTags)
                {
                    title.Tags = updatedTags;
                    await title.UpdateToRepositoryAsync(ItemUpdateType.MetadataEdit, cancellationToken);
                    updatedCount++;
                    updatedItemNames.Add(item.Name);
                    
                    // Log in batches of 50 items to reduce log spam
                    if (updatedItemNames.Count >= 50)
                    {
                        _logger.Info($"[ArrTags] Updated tags for {updatedItemNames.Count} items: {string.Join(", ", updatedItemNames.Take(10))}...");
                        updatedItemNames.Clear();
                    }
                }

                processedItems++;
                var currentProgress = 50 + (int)((double)processedItems / totalItems * 50);
                progress?.Report(currentProgress);
            }

            // Log any remaining updated items
            if (updatedItemNames.Count > 0)
            {
                if (updatedItemNames.Count <= 10)
                {
                    _logger.Info($"[ArrTags] Updated tags for: {string.Join(", ", updatedItemNames)}");
                }
                else
                {
                    _logger.Info($"[ArrTags] Updated tags for {updatedItemNames.Count} items: {string.Join(", ", updatedItemNames.Take(10))}...");
                }
            }

            _logger.Info($"[ArrTags] Arr Tags Sync completed. Updated {updatedCount} items out of {totalItems}");
            progress?.Report(100);

            // The run kept the tags of a service it could not read. Show it as failed in Scheduled Tasks, so an
            // instance that stays down (or one retired but still enabled) is noticed rather than leaving its
            // service's tags uncleaned run after run with only a log line to say so.
            if (radarrFailed || sonarrFailed)
            {
                var unread = radarrFailed && sonarrFailed ? "Radarr and Sonarr" : radarrFailed ? "Radarr" : "Sonarr";
                throw new InvalidOperationException(
                    $"{unread} could not be read: the tags already on its items were kept and the other tags were synced. "
                    + "Check that every enabled instance answers, or disable an instance that is no longer used.");
            }
        }
    }
}
