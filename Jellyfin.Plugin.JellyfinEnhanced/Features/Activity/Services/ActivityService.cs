using System;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Activity.Services
{
    /// <summary>
    /// Business-logic layer for the Activity Feed's "recently watched" and
    /// "recently favorited" entries. The actual read/write/locking against
    /// the shared activity.json file lives in UserConfigurationManager,
    /// alongside the other shared plugin stores (reviews, etc.); this class
    /// just owns the activity-type constants and Guid<->string plumbing so
    /// callers (event consumers, the controller) don't duplicate either.
    /// Jellyfin waits for its event handlers, and a save waits for the disk, so
    /// the entries are recorded right after the event, one by one and in order.
    /// </summary>
    public class ActivityService : IDisposable
    {
        internal const string ActivityTypeWatched = "Watched";
        internal const string ActivityTypeFavorited = "Favorited";

        private readonly UserConfigurationManager _userConfigurationManager;
        private readonly Logger _logger;
        private readonly object _gate = new();
        private Task _recorded = Task.CompletedTask;

        public ActivityService(UserConfigurationManager userConfigurationManager, Logger logger)
        {
            _userConfigurationManager = userConfigurationManager;
            _logger = logger;
        }

        /// <summary>Everything handed in so far is recorded.</summary>
        internal Task Recorded
        {
            get { lock (_gate) return _recorded; }
        }

        /// <summary>A server that stops finishes what was handed in.</summary>
        public void Dispose()
        {
            if (!Recorded.Wait(TimeSpan.FromSeconds(5))) _logger.Warning("[ActivityFeed] The last activity was not recorded in time.");
            GC.SuppressFinalize(this);
        }

        private void Afterwards(Action record)
        {
            lock (_gate)
            {
                _recorded = _recorded.ContinueWith(
                    _ =>
                    {
                        try
                        {
                            record();
                        }
                        catch (Exception ex)
                        {
                            _logger.Warning($"[ActivityFeed] Failed to record activity: {ex.Message}");
                        }
                    },
                    System.Threading.CancellationToken.None,
                    TaskContinuationOptions.DenyChildAttach,
                    TaskScheduler.Default);
            }
        }

        /// <param name="completed">
        /// Whether this session played the item to completion. Threshold-gating
        /// (only calling this once a meaningful fraction has been watched) is
        /// the caller's job -- see ActivityPlaybackConsumer.
        /// </param>
        /// <param name="progress">Fraction (0.0-1.0) of runtime played this session.</param>
        public void RecordWatched(Guid userId, Guid itemId, bool completed, double progress)
        {
            if (userId == Guid.Empty || itemId == Guid.Empty) return;
            var now = DateTime.UtcNow.ToString("o");
            Afterwards(() => _userConfigurationManager.RecordActivity(
                userId.ToString("N"), itemId.ToString("N"), ActivityTypeWatched, now, completed, progress));
        }

        public void RecordFavorited(Guid userId, Guid itemId)
        {
            if (userId == Guid.Empty || itemId == Guid.Empty) return;
            var now = DateTime.UtcNow.ToString("o");
            Afterwards(() => _userConfigurationManager.RecordActivity(
                userId.ToString("N"), itemId.ToString("N"), ActivityTypeFavorited, now));
        }

        /// <summary>Removes a favorited entry (called on unfavorite) so the feed stops showing it.</summary>
        public void RemoveFavorited(Guid userId, Guid itemId)
        {
            if (userId == Guid.Empty || itemId == Guid.Empty) return;
            Afterwards(() => _userConfigurationManager.RemoveActivity(
                userId.ToString("N"), itemId.ToString("N"), ActivityTypeFavorited));
        }
    }
}
