using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Tmdb;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks
{
    /// <summary>
    /// Looks up the content warnings of new titles before anybody opens them, because DoesTheDogDie takes seconds to answer.
    /// Only of new ones: its terms allow a cache for speed, but no systematic download of its data, and the month's
    /// requests are few. For the same reason half of them stay for the people who browse.
    /// </summary>
    public class ContentWarningsFetchTask : IScheduledTask, IConfigurableScheduledTask
    {
        private static readonly TimeSpan NewFor = TimeSpan.FromDays(30);

        // A free key has 30 requests a minute and a title takes two: at most 20 a minute here, and the rest for the pages.
        private static readonly TimeSpan Pace = TimeSpan.FromSeconds(6);

        // DoesTheDogDie asks for a minute's pause when a minute's requests are used up. Much more means the month's are.
        private static readonly TimeSpan LongestPause = TimeSpan.FromMinutes(5);

        // So many titles in a row without an answer: the service is away, or does not take the key.
        private const int FailuresInARow = 3;
        private const string NoAnswer = "DoesTheDogDie gives no usable answer";

        private readonly ILibraryManager _libraryManager;
        private readonly DoesTheDogDieService _doesTheDogDie;
        private readonly Logger _logger;

        public ContentWarningsFetchTask(ILibraryManager libraryManager, DoesTheDogDieService doesTheDogDie, Logger logger)
        {
            _libraryManager = libraryManager;
            _doesTheDogDie = doesTheDogDie;
            _logger = logger;
        }

        public string Name => "Fetch Content Warnings from DoesTheDogDie";

        public string Key => "JellyfinEnhancedContentWarningsFetch";

        public string Description =>
            "Looks up the DoesTheDogDie content warnings of new titles, so that they are there when somebody opens the page for the first time.\n\n" +
            "• Movies and shows added in the last 30 days, the newest first. Titles whose warnings are already known cost nothing.\n" +
            "• Works slowly on purpose (about 10 titles a minute at most) and stops when half of this month's DoesTheDogDie requests are left, so that people browsing always have some.\n" +
            "• Add a trigger below to run it regularly, for example every night.";

        public string Category => "Jellyfin Enhanced";

        internal static bool IsFeatureEnabled([NotNullWhen(true)] Configuration.PluginConfiguration? config) => config is { DoesTheDogDieEnabled: true };

        public bool IsHidden => !IsFeatureEnabled(JellyfinEnhanced.Instance?.Configuration);

        public bool IsEnabled => !IsHidden;

        public bool IsLogged => true;

        public IEnumerable<TaskTriggerInfo> GetDefaultTriggers() => [];

        private static bool CanRun() => JellyfinEnhanced.Instance?.Configuration is var config && IsFeatureEnabled(config) && !string.IsNullOrWhiteSpace(config.DoesTheDogDieApiKey);

        public async Task ExecuteAsync(IProgress<double> progress, CancellationToken cancellationToken)
        {
            if (!CanRun())
            {
                _logger.Info("[DoesTheDogDie] Fetch Content Warnings has nothing to do: content warnings are off, or there is no API key.");
                progress.Report(100);
                return;
            }

            var titles = NewTitles(cancellationToken);
            _logger.Info($"[DoesTheDogDie] Fetch Content Warnings: {titles.Count} title(s) of the last {NewFor.TotalDays:0} days to look up");
            var (next, lookedUp, failed, failedInARow, askAgain) = (0, 0, 0, 0, true);
            string? stopped = null;
            while (stopped == null && next < titles.Count)
            {
                cancellationToken.ThrowIfCancellationRequested();
                // Switched off, the task is hidden in the dashboard, and nobody could stop it there.
                if (!CanRun())
                {
                    stopped = "content warnings were switched off, or the API key is gone";
                    continue;
                }

                var usage = _doesTheDogDie.GetUsage();
                if (usage.PausedUntilUnixMs is { } until)
                {
                    var pause = DateTimeOffset.FromUnixTimeMilliseconds(until) - _doesTheDogDie.Clock.GetUtcNow();
                    if (pause > LongestPause) stopped = "DoesTheDogDie takes no more requests for now";
                    // To the end of its last millisecond. It can be over since it was read, and a negative wait has no end.
                    else await Task.Delay(TimeSpan.FromMilliseconds(Math.Max(pause.TotalMilliseconds, 0) + 1), _doesTheDogDie.Clock, cancellationToken).ConfigureAwait(false);
                    continue;
                }

                // Said with every answer, so not known before the first one after a restart or at the start of a month.
                if (usage is { RemainingMonth: { } remaining, LimitMonth: { } limit } ? remaining <= limit / 2 : next > 0)
                {
                    stopped = usage.RemainingMonth is { } left ? $"{left} of the month's {usage.LimitMonth} requests are left, the rest is for people browsing"
                        : failed > 0 ? NoAnswer : "DoesTheDogDie does not say how many requests are left this month";
                    continue;
                }

                var outcome = await _doesTheDogDie.FetchAheadAsync(titles[next].MediaType, titles[next].TmdbId, cancellationToken).ConfigureAwait(false);
                if (outcome != DoesTheDogDieService.AheadOutcome.NoAnswer)
                {
                    failedInARow = 0;
                    if (outcome == DoesTheDogDieService.AheadOutcome.LookedUp) lookedUp++;
                }
                else if (askAgain && _doesTheDogDie.GetUsage().PausedUntilUnixMs != null)
                {
                    // Its requests of this minute were used up, which says nothing about the title: once more after the pause.
                    askAgain = false;
                    continue;
                }
                else
                {
                    failed++;
                    if (++failedInARow == FailuresInARow) stopped = NoAnswer;
                }

                askAgain = true;
                progress.Report(100.0 * ++next / titles.Count);
                if (next < titles.Count) await Task.Delay(Pace, _doesTheDogDie.Clock, cancellationToken).ConfigureAwait(false);
            }

            _logger.Info($"[DoesTheDogDie] Fetch Content Warnings: looked up {lookedUp} of {titles.Count} title(s)"
                + (failed > 0 ? $", {failed} without a usable answer" : string.Empty) + (stopped != null ? $". Stopped: {stopped}. The next run goes on." : "."));
            progress.Report(100);

            // Shown as failed in Scheduled Tasks, after everything that did come in was kept.
            if (failed > 0)
                throw new InvalidOperationException("DoesTheDogDie gave no usable answer for some titles: what came in is kept, and the rest is looked up at the next run. The Jellyfin Enhanced log says why.");
        }

        // The newest first: when the requests run out, those are the ones people are about to open.
        private List<(string MediaType, string TmdbId)> NewTitles(CancellationToken cancellationToken)
        {
            var since = _doesTheDogDie.Clock.GetUtcNow().UtcDateTime - NewFor;
            var ids = _libraryManager.GetItemIds(new InternalItemsQuery
            {
                IncludeItemTypes = [BaseItemKind.Movie, BaseItemKind.Series],
                MinDateCreated = since,
                IsVirtualItem = false,
                Recursive = true,
            });
            return [.. _libraryManager.ReadInPages(ids, cancellationToken)
                .Where(item => item.DateCreated >= since)
                .OrderByDescending(item => item.DateCreated)
                .Select(item => (MediaType: item is Series ? "tv" : "movie", TmdbId: item.GetProviderId(MetadataProvider.Tmdb)!))
                .Where(title => TmdbId.IsUsable(title.TmdbId) && _doesTheDogDie.IsDue(title.MediaType, title.TmdbId))
                .Distinct()];
        }
    }
}
