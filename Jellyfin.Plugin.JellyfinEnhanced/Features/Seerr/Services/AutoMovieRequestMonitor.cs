using System;
using System.Linq;
using System.Threading.Tasks;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Entities;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services
{
    // Monitors playback events to automatically request next movies in collections.
    public class AutoMovieRequestMonitor : IDisposable
    {
        private readonly ISessionManager _sessionManager;
        private readonly AutoMovieRequestService _autoMovieRequestService;
        private readonly Logger _logger;

        /// <summary>When a check TMDB or Seerr gave no answer to is made again, while the film plays. After the last one the hour counts.</summary>
        private static readonly TimeSpan[] AgainAfter = [TimeSpan.FromSeconds(30), TimeSpan.FromMinutes(2), TimeSpan.FromMinutes(10)];

        // Track which user+item combinations have already been checked to avoid duplicate checks: when, and how often in a row
        // that was without an answer (0 also while a check runs). Seen is the last report of the player: a film that plays for
        // longer than an hour was still started only once.
        private readonly Dictionary<string, (DateTimeOffset At, int Unanswered, DateTimeOffset Seen)> _checkedSessions = new();
        private readonly object _sessionLock = new();
        private readonly object _subscriptionLock = new();
        private bool _subscribed;

        /// <summary>The clock (tests have their own).</summary>
        internal TimeProvider Clock { get; init; } = TimeProvider.System;

        public AutoMovieRequestMonitor(
            ISessionManager sessionManager,
            AutoMovieRequestService autoMovieRequestService,
            Logger logger)
        {
            _sessionManager = sessionManager;
            _autoMovieRequestService = autoMovieRequestService;
            _logger = logger;
        }

        // Initialize and start monitoring playback events. Always subscribes, once: the handler
        // checks the settings per event, so switching the feature on or off in the admin page takes
        // effect without a restart (as SeerrScanTriggerService does).
        public void Initialize()
        {
            lock (_subscriptionLock)
            {
                if (_subscribed) return;
                // Playback progress events (to detect when user starts watching)
                _sessionManager.PlaybackProgress += OnPlaybackProgress;
                _subscribed = true;
            }

            _logger.Debug("[Auto-Movie-Request] Successfully subscribed to playback events");
        }

        // Handle playback progress events to detect when user starts watching a movie.
        private async void OnPlaybackProgress(object? sender, PlaybackProgressEventArgs e)
        {
            try
            {
                // Check if auto-movie-request is enabled
                var config = JellyfinEnhanced.Instance?.Configuration;
                if (config == null || !config.AutoMovieRequestEnabled || !config.JellyseerrEnabled)
                {
                    return;
                }

                // Only process movies
                if (e.Item?.GetBaseItemKind() != BaseItemKind.Movie)
                {
                    return;
                }

                // Check if conditions for triggering are met based on configuration
                if (e.PlaybackPositionTicks.HasValue && e.Item.RunTimeTicks.HasValue && e.Item.RunTimeTicks.Value > 0)
                {
                    var progressPercentage = (double)e.PlaybackPositionTicks.Value / e.Item.RunTimeTicks.Value;
                    var progressMinutes = TimeSpan.FromTicks(e.PlaybackPositionTicks.Value).TotalMinutes;

                    var triggerType = config.AutoMovieRequestTriggerType ?? "Both";
                    var minutesWatched = config.AutoMovieRequestMinutesWatched;

                    bool shouldTrigger = false;

                    if (triggerType == "OnStart")
                    {
                        // Trigger only on movie start (less than 5 minutes in and less than 5% progress)
                        shouldTrigger = (progressMinutes <= 5 && progressPercentage < 0.05);
                    }
                    else if (triggerType == "OnMinutesWatched")
                    {
                        // Trigger only when user has watched for configured minutes
                        shouldTrigger = (progressMinutes >= minutesWatched);
                    }
                    else if (triggerType == "Both")
                    {
                        // Trigger on either condition
                        shouldTrigger = (progressMinutes <= 5 && progressPercentage < 0.05) || (progressMinutes >= minutesWatched);
                    }

                    // Create a unique key using userId and item ID
                    if (e.Session?.UserId == null || e.Item?.Id == null)
                    {
                        return;
                    }

                    var sessionItemKey = $"{e.Session.UserId}_{e.Item.Id}";
                    int unanswered;

                    // Thread-safe dictionary access
                    lock (_sessionLock)
                    {
                        // Forget what has not played for an hour
                        var now = Clock.GetUtcNow();
                        foreach (var expired in _checkedSessions.Where(kvp => now - kvp.Value.Seen > TimeSpan.FromHours(1)).Select(kvp => kvp.Key).ToList())
                        {
                            _checkedSessions.Remove(expired);
                        }

                        // Skip if we've checked this user+item combination since it began to play, unless that is to be tried again:
                        // then the film was started, wherever it is by now.
                        if (_checkedSessions.TryGetValue(sessionItemKey, out var last))
                        {
                            _checkedSessions[sessionItemKey] = last with { Seen = now };
                            shouldTrigger = last.Unanswered > 0
                                && (last.Unanswered <= AgainAfter.Length ? now - last.At >= AgainAfter[last.Unanswered - 1] : now - last.At > TimeSpan.FromHours(1));
                        }

                        if (!shouldTrigger) return;
                        // After the hour the few tries begin anew.
                        unanswered = last.Unanswered > AgainAfter.Length ? 0 : last.Unanswered;

                        // Mark as checked with current timestamp
                        _checkedSessions[sessionItemKey] = (now, 0, now);
                    }

                    _logger.Info($"[Auto-Movie-Request] Movie '{e.Item.Name ?? "Unknown"}' started by {e.Session.UserName ?? "Unknown"}, checking for collection");

                    if (!await _autoMovieRequestService.CheckMovieForCollectionRequestAsync(e.Item, e.Session.UserId))
                    {
                        var ended = Clock.GetUtcNow();
                        lock (_sessionLock) _checkedSessions[sessionItemKey] = (ended, unanswered + 1, ended);
                        _logger.Warning($"[Auto-Movie-Request] No answer about the collection of '{e.Item.Name}'; "
                            + (unanswered < AgainAfter.Length ? $"asking again in {AgainAfter[unanswered].TotalSeconds:0} s if it still plays" : "not asking again for an hour"));
                    }
                }
            }
            catch (Exception ex)
            {
                _logger.Error($"[Auto-Movie-Request] Error in OnPlaybackProgress: {ex.Message}");
            }
        }

        // Cleanup when the plugin is disposed.
        public void Dispose()
        {
            _logger.Debug("[Auto-Movie-Request] Unsubscribing from playback events");

            lock (_subscriptionLock)
            {
                _sessionManager.PlaybackProgress -= OnPlaybackProgress;
                _subscribed = false;
            }

            GC.SuppressFinalize(this);
        }
    }
}
