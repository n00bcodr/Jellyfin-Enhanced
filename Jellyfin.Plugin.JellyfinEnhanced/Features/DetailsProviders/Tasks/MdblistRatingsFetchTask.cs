using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.Threading;
using System.Threading.Tasks;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PublicApi;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks
{
    /// <summary>
    /// Keeps mdblist-ratings.json warm: batch-fetches MDBList data for any
    /// movie/series whose cached entry is missing or stale and saves it,
    /// without touching Jellyfin's own CommunityRating/CriticRating fields.
    /// See MdblistRatingsSyncTask for that half. Safe to schedule frequently,
    /// since an already-fresh title costs nothing on a re-run (see
    /// MdblistService.NeedsFetch).
    ///
    /// Stops for the day once the account's LIVE remaining MDBList quota
    /// (from MDBList's own GET /user endpoint) drops to MdblistFetchReserve,
    /// reserving the rest for live item-details page lookups.
    /// </summary>
    public class MdblistRatingsFetchTask : IScheduledTask, IConfigurableScheduledTask
    {
        private readonly ILibraryManager _libraryManager;
        private readonly MdblistService _mdblistService;
        private readonly Logger _logger;

        public MdblistRatingsFetchTask(
            ILibraryManager libraryManager,
            MdblistService mdblistService,
            Logger logger)
        {
            _libraryManager = libraryManager;
            _mdblistService = mdblistService;
            _logger = logger;
        }

        public string Name => "Fetch Ratings from MDBList";

        public string Key => "JellyfinEnhancedMdblistRatingsFetch";

        public string Description =>
            "Keeps MDBList ratings data fresh in the background for the item-details row and the sync task below.\n\n" +
            "• Looks up any movie/series whose cached MDBList data is missing or stale, and saves it; doesn't touch Jellyfin's own Community/Critic Rating fields.\n" +
            "• A found title stays cached for 7 days before being refetched (3 days for a confirmed \"no match\"); already-fresh titles are skipped entirely, so re-running this often, even daily, mostly costs nothing once the library's cache is warm.\n" +
            "• Stops once today's live remaining quota drops to the Fetch Task Reserve (config page), leaving that much for people browsing.\n" +
            "• Configure the trigger below to run this periodically so newly added items get picked up automatically.";

        public string Category => "Jellyfin Enhanced";

        internal static bool IsFeatureEnabled([NotNullWhen(true)] Configuration.PluginConfiguration? config) => config != null && config.MdblistRatingsEnabled && config.MdblistRatingsFetchEnabled;

        public bool IsHidden => !IsFeatureEnabled(JellyfinEnhanced.Instance?.Configuration);

        public bool IsEnabled => !IsHidden;

        public bool IsLogged => true;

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
                _logger.Info("[MDBList] Ratings Fetch is disabled in plugin configuration.");
                progress?.Report(100);
                return;
            }

            if (string.IsNullOrWhiteSpace(config.MdblistApiKey))
            {
                _logger.Warning("[MDBList] Ratings Fetch is enabled but no MDBList API key is configured.");
                progress?.Report(100);
                return;
            }

            var reserve = config.MdblistFetchReserve > 0 ? config.MdblistFetchReserve : 400;
            // The scores of the batches at once, those of the titles they left out after their lookups.
            var answered = await MdblistRatingsFetchRunner.RunAsync(
                _libraryManager, _mdblistService, _logger, reserve, progress, cancellationToken, Publish, askFailedAgain: true)
                .ConfigureAwait(false);
            Publish();

            // The tag cache copies the scores it finds in the MDBList cache when it is built or refreshed, so what this run
            // just saved would wait for the next rebuild. Publish it now, with no further MDBList calls.
            void Publish()
            {
                try { MediaTagsApi.TagCache.RefreshRatingSourceAvailability(); }
                catch (Exception ex) { _logger.Warning($"[MDBList] Ratings Fetch: could not publish the new scores to the tag cache: {ex.Message}"); }
            }

            // Shown as failed in Scheduled Tasks, after everything that did come in was saved and published.
            if (!answered)
                throw new InvalidOperationException("MDBList could not be read completely: the ratings already known were kept, and the rest is looked up at the next run. "
                    + "The Jellyfin Enhanced log says why.");
        }
    }
}
