using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    /// <summary>
    /// Episode category relative to the user's next-unwatched boundary of a
    /// guarded series. <see cref="Other"/> is the fail-closed default: any
    /// episode whose category cannot be established keeps the full strip.
    /// </summary>
    public enum SpoilerEpisodeCategory
    {
        /// <summary>Full strip — later seasons, skipped earlier seasons, specials, or unknown.</summary>
        Other = 0,

        /// <summary>The user's first unwatched regular episode in (season, episode) order.</summary>
        NextEpisode = 1,

        /// <summary>Another unwatched episode in the same season as the next episode.</summary>
        CurrentSeason = 2,
    }

    /// <summary>
    /// How far a user is in a series: the seasons they have started, whose names and posters show, and the first
    /// unwatched regular episode in (season, episode) order, which advanced mode shows more of. That order is simpler
    /// and more predictable for spoiler purposes than Jellyfin NextUp's rewatch-aware one, and stable for a user who
    /// watches in order.
    ///
    /// Every guarded card asks, so the answers are read for a whole page at once (<see cref="SeriesProgressReader"/>)
    /// and kept (<see cref="SeriesAnswers{T}"/>). A saved watched mark drops the user's answers for its series, a
    /// change to an episode, a season or the series itself drops everyone's, and an administrator changing what the user
    /// may see makes theirs unusable where that decides them. What is left to the time limit: the server's "specials within
    /// their seasons" setting, and another folder joining a series Jellyfin shows as one.
    /// </summary>
    public sealed class SpoilerNextUnwatchedService : IDisposable
    {
        /// <summary>The next-unwatched episode's identity and position.</summary>
        public readonly record struct NextUnwatchedBoundary(Guid EpisodeId, int SeasonNumber, int EpisodeNumber);

        private readonly SeriesAnswers<StartedSeasons> _started = new();
        private readonly SeriesAnswers<NextUnwatchedBoundary?> _next = new();

        // The other folders of a series that is spread over several: a mark in one can start a season of another.
        private readonly ConcurrentDictionary<Guid, IReadOnlyCollection<Guid>> _merged = new();

        private readonly ILibraryManager _libraryManager;
        private readonly IUserManager _userManager;
        private readonly IUserDataManager _userDataManager;
        private readonly Logger _logger;
        private readonly ISeriesProgressReader _reader;
        private int _computeFailureLogBudget = 5;

        /// <summary>The clock, for tests of the time limit.</summary>
        internal Func<long>? ClockTicksForTest { get; set; }

        public SpoilerNextUnwatchedService(
            ILibraryManager libraryManager,
            IUserManager userManager,
            IUserDataManager userDataManager,
            Logger logger,
            IDbContextFactory<JellyfinDbContext> databases,
            IItemQueryHelpers queries,
            IServerConfigurationManager configuration)
            : this(libraryManager, userManager, userDataManager, logger, new SeriesProgressReader(databases, queries, configuration))
        {
        }

        internal SpoilerNextUnwatchedService(ILibraryManager libraryManager, IUserManager userManager, IUserDataManager userDataManager, Logger logger, ISeriesProgressReader reader)
        {
            _libraryManager = libraryManager;
            _userManager = userManager;
            _userDataManager = userDataManager;
            _logger = logger;
            _reader = reader;
            _userDataManager.UserDataSaved += OnUserDataSaved;
            _libraryManager.ItemAdded += OnItemChanged;
            _libraryManager.ItemUpdated += OnItemChanged;
            _libraryManager.ItemRemoved += OnItemChanged;
        }

        // This singleton is subscribed to Jellyfin's events. Without an unsubscribe path,
        // hot-reload / plugin disable+re-enable leaks the handler delegates.
        private bool _disposed;

        public void Dispose()
        {
            if (_disposed) return;
            _disposed = true;
            try
            {
                _userDataManager.UserDataSaved -= OnUserDataSaved;
                _libraryManager.ItemAdded -= OnItemChanged;
                _libraryManager.ItemUpdated -= OnItemChanged;
                _libraryManager.ItemRemoved -= OnItemChanged;
            }
            catch (Exception ex)
            {
                _logger.Warning($"[SpoilerGuard] SpoilerNextUnwatchedService: unsubscribe on Dispose threw: {ex.Message}");
            }
        }

        private long Now => ClockTicksForTest?.Invoke() ?? DateTime.UtcNow.Ticks;

        /// <summary>
        /// The next episode for the user in each series. Null (every episode is <see cref="SpoilerEpisodeCategory.Other"/>,
        /// full strip) where there is no unwatched regular episode, and for all of them when they could not be read.
        /// </summary>
        /// <param name="userId">The user.</param>
        /// <param name="seriesIds">The series.</param>
        /// <returns>An answer for every series.</returns>
        public IReadOnlyDictionary<Guid, NextUnwatchedBoundary?> NextEpisodes(Guid userId, IReadOnlyCollection<Guid> seriesIds)
        {
            try
            {
                // As for the seasons: which episode is next depends on which ones the user may see.
                return _next.Get(userId, _reader.ReadLimits(userId) ?? string.Empty, seriesIds, Now, missing =>
                    (_userManager.GetUserById(userId) is { } user ? _reader.ReadNextEpisodes(user, missing) : new Dictionary<Guid, NextUnwatchedBoundary>())
                    .ToDictionary(series => series.Key, series => (NextUnwatchedBoundary?)series.Value));
            }
            catch (Exception ex)
            {
                // Bounded logging so a persistent library fault can't flood the log from a hot request path.
                if (_computeFailureLogBudget > 0)
                {
                    _computeFailureLogBudget--;
                    _logger.Warning($"[SpoilerGuard] Could not read the next episodes of {seriesIds.Count} series, so their unwatched episodes stay hidden: {ex.Message}");
                }

                return seriesIds.Distinct().ToDictionary(id => id, _ => (NextUnwatchedBoundary?)null);
            }
        }

        /// <summary>
        /// The seasons the user has watched an episode of, for each series: what shows a season's name, its poster and
        /// its images. Throws when Jellyfin cannot say.
        /// </summary>
        /// <param name="userId">The user, of whom only what limits their access is read when the answers are known.</param>
        /// <param name="seriesIds">The series.</param>
        /// <returns>The ids of the started seasons, for every series; nothing for a user who is gone.</returns>
        public IReadOnlyDictionary<Guid, IReadOnlySet<Guid>> StartedSeasonsOf(Guid userId, IReadOnlyCollection<Guid> seriesIds)
            => _reader.ReadLimits(userId) is { } limits
                ? SeasonsIn(ProgressIn(userId, limits, () => _userManager.GetUserById(userId), seriesIds))
                : new Dictionary<Guid, IReadOnlySet<Guid>>();

        /// <summary>As above, for a caller that has the user.</summary>
        /// <param name="user">The user, as read for this request.</param>
        /// <param name="seriesIds">The series.</param>
        /// <returns>The ids of the started seasons, for every series.</returns>
        public IReadOnlyDictionary<Guid, IReadOnlySet<Guid>> StartedSeasonsOf(User user, IReadOnlyCollection<Guid> seriesIds) => SeasonsIn(ProgressIn(user, seriesIds));

        /// <summary>The seasons of these series that show to the user: the started ones, season 1 and the specials. Throws when Jellyfin cannot say.</summary>
        /// <param name="user">The user, as read for this request.</param>
        /// <param name="seriesIds">The series.</param>
        /// <returns>The ids of the seasons.</returns>
        public IReadOnlySet<Guid> ShownSeasonsOf(User user, IReadOnlyCollection<Guid> seriesIds)
            => ProgressIn(user, seriesIds).Values.SelectMany(series => series?.Shown ?? new HashSet<Guid>()).ToHashSet();

        /// <summary>These series and the other folders of those that Jellyfin shows as one series. Throws when Jellyfin cannot say.</summary>
        /// <param name="user">The user, as read for this request.</param>
        /// <param name="seriesIds">The series.</param>
        /// <returns>The ids of the series.</returns>
        public IReadOnlyCollection<Guid> WithOtherFolders(User user, IReadOnlyCollection<Guid> seriesIds)
            => ProgressIn(user, seriesIds).Values.SelectMany(series => series?.Series ?? []).Concat(seriesIds).ToHashSet();

        /// <summary>What is read each time and not kept.</summary>
        internal ISeriesProgressReader Reader => _reader;

        private static Dictionary<Guid, IReadOnlySet<Guid>> SeasonsIn(Dictionary<Guid, StartedSeasons?> progress)
            => progress.ToDictionary(series => series.Key, series => series.Value?.Seasons ?? new HashSet<Guid>());

        private Dictionary<Guid, StartedSeasons?> ProgressIn(User user, IReadOnlyCollection<Guid> seriesIds) => ProgressIn(user.Id, SeriesProgressReader.LimitsOf(user), () => user, seriesIds);

        // The limits are read before the user: a change in between leaves the answers under limits nobody has any more.
        private Dictionary<Guid, StartedSeasons?> ProgressIn(Guid userId, string limits, Func<User?> user, IReadOnlyCollection<Guid> seriesIds)
            => _started.Get(userId, limits, seriesIds, Now, missing =>
            {
                if (user() is not { } viewer) return new Dictionary<Guid, StartedSeasons>();
                var read = _reader.ReadStartedSeasons(viewer, missing);
                foreach (var series in read.Values.Where(series => series.Series.Count > 1).SelectMany(series => series.Series, (series, id) => (Id: id, series.Series))) _merged[series.Id] = series.Series;
                return read;
            });

        /// <summary>As <see cref="StartedSeasonsOf"/>, for one season.</summary>
        /// <param name="user">The user, as read for this request.</param>
        /// <param name="season">The season.</param>
        /// <returns>True when the user has watched an episode of it.</returns>
        public bool HasStartedSeason(User user, Season season) => StartedSeasonsOf(user, [season.SeriesId])[season.SeriesId].Contains(season.Id);

        /// <summary>Whether advanced mode shows this user more of some unwatched episodes: the admin turned it on and the user did not opt out.</summary>
        internal static bool RevealsByCategory(PluginConfiguration cfg, UserSpoilerBlur userState)
            => cfg.SpoilerAdvancedMode && userState.Prefs?.UseAdvancedCategories != false;

        /// <summary>
        /// The category of an unwatched episode of a guarded series for this user: <see cref="SpoilerEpisodeCategory.Other"/>,
        /// the full strip, while advanced mode does not apply to them. The boundary is read only when it does.
        /// </summary>
        internal SpoilerEpisodeCategory CategoryFor(PluginConfiguration cfg, UserSpoilerBlur userState, Guid userId, Guid seriesId, Guid episodeId, int? seasonNumber, int? episodeNumber, SeriesPage? page = null)
            => RevealsByCategory(cfg, userState)
                ? Categorize((page ?? new SeriesPage()).NextOf(seriesId, ids => NextEpisodes(userId, ids)), episodeId, seasonNumber, episodeNumber)
                : SpoilerEpisodeCategory.Other;

        /// <summary>
        /// Pure categorization of an episode DTO against a boundary. Validation
        /// runs before any identity match: missing index numbers, season 0
        /// (specials), or a null boundary all resolve to
        /// <see cref="SpoilerEpisodeCategory.Other"/> (full strip) even when the
        /// DTO id equals the boundary episode — a DTO that cannot prove it is a
        /// well-formed regular episode never earns a reveal. NextEpisode is
        /// granted only by the authoritative episode id; a different episode
        /// that merely shares the boundary's season/episode numbers (duplicate
        /// numbering, alternate versions) gets at most the CurrentSeason mask.
        /// </summary>
        public static SpoilerEpisodeCategory Categorize(
            NextUnwatchedBoundary? boundary,
            Guid episodeId,
            int? parentIndexNumber,
            int? indexNumber)
        {
            if (boundary is not { } b) return SpoilerEpisodeCategory.Other;
            if (parentIndexNumber is not int season || season <= 0) return SpoilerEpisodeCategory.Other;
            if (indexNumber is not int) return SpoilerEpisodeCategory.Other;
            if (episodeId != Guid.Empty && episodeId == b.EpisodeId) return SpoilerEpisodeCategory.NextEpisode;
            return season == b.SeasonNumber
                ? SpoilerEpisodeCategory.CurrentSeason
                : SpoilerEpisodeCategory.Other;
        }

        // Fires on every user-data save (playback ticks included), on the thread that saves: only drops what is kept.
        private void OnUserDataSaved(object? sender, UserDataSaveEventArgs e)
        {
            if (e == null || e.UserId == Guid.Empty || SeriesOf(e.Item) is not { } seriesId) return;
            _next.Drop(e.UserId, seriesId);
            foreach (var id in _merged.GetValueOrDefault(seriesId) ?? [seriesId]) _started.Drop(e.UserId, id);
        }

        private void OnItemChanged(object? sender, ItemChangeEventArgs e)
        {
            if (SeriesOf(e?.Item) is not { } seriesId) return;
            _next.Drop(seriesId);
            foreach (var id in _merged.GetValueOrDefault(seriesId) ?? [seriesId]) _started.Drop(id);
        }

        private static Guid? SeriesOf(BaseItem? item) => item switch
        {
            Episode episode => episode.SeriesId,
            Season season => season.SeriesId,
            Series series => series.Id,
            _ => null,
        };
    }
}
