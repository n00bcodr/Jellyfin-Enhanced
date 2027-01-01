using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using Microsoft.AspNetCore.Http;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    // Spoiler Guard for metadata JE shows from outside Jellyfin. More Info, the
    // Seerr cards, the release-date chips and the MDBList row render Seerr, TMDB
    // and MDBList data that SpoilerFieldStripFilter never sees, so this applies the
    // same per-user policy to those responses on the server. Every caller is then
    // protected without the client having to work out what is guarded, which it
    // can't: it has neither the TMDB id of a library item nor collection members.
    //
    // A title counts as protected on the same terms as StripItem: a Series on the
    // user's list, an unplayed Movie on it or in an opted-in collection, and
    // anything pending on PendingTmdb. Fields follow the same toggles, and started
    // seasons and played episodes stay visible, as they do on the item itself.
    //
    // Runs per request on top of the shared upstream caches, which is what lets
    // those caches stay shared between users. LoadRows does the same for the rows
    // JE builds itself from Seerr and the *arrs. Changing a rule in
    // SpoilerFieldStripFilter.ApplyStripping means changing it here too.
    public sealed class SpoilerSeerrRedactor
    {
        /// <summary>
        /// Sent on the requests that follow a details response marked protected. They carry
        /// only a TMDB id, which may be all the library lacks. The value lists the items those
        /// details named, or is "1". It needs no trust: it can only ever hide more, because an
        /// item that isn't one of the caller's guards is ignored and an exemption still needs
        /// the episode's or season's own id.
        /// </summary>
        public const string GuardedFollowUpHeader = "X-JE-Spoiler-Guarded";

        private static readonly TimeSpan IndexTtl = TimeSpan.FromSeconds(30);
        private static readonly Regex SeerrTitle = new(@"^/api/v1/(movie|tv)/(\d+)\z", RegexOptions.Compiled);
        private static readonly Regex SeerrSeason = new(@"^/api/v1/tv/(\d+)/season/(\d+)\z", RegexOptions.Compiled);
        private static readonly Regex SeerrRatings = new(@"^/api/v1/(?:(movie)/(\d+)/ratingscombined|(tv)/(\d+)/ratings)\z", RegexOptions.Compiled);
        private static readonly Regex SeerrSonarrLookup = new(@"^/api/v1/service/sonarr/lookup/(\d+)\z", RegexOptions.Compiled);
        private static readonly Regex SeerrCollection = new(@"^/api/v1/collection/\d+\z", RegexOptions.Compiled);
        private static readonly Regex SeerrPersonCredits = new(@"^/api/v1/person/\d+/combined_credits\z", RegexOptions.Compiled);
        private static readonly Regex TmdbTitle = new(@"^(movie|tv)/(\d+)\z", RegexOptions.Compiled);
        private static readonly Regex TmdbSeason = new(@"^tv/(\d+)/season/(\d+)\z", RegexOptions.Compiled);
        private static readonly Regex TmdbEpisode = new(@"^tv/(\d+)/season/(\d+)/episode/(\d+)\z", RegexOptions.Compiled);
        private static readonly Regex TmdbReleaseDates = new(@"^movie/(\d+)/release_dates\z", RegexOptions.Compiled);
        private static readonly Regex TmdbReviews = new(@"^(movie|tv)/(\d+)/reviews\z", RegexOptions.Compiled);

        private static readonly Dialect SeerrKeys = new(
            "voteAverage", "voteCount", "releaseDate", "firstAirDate", "lastAirDate", "lastEpisodeToAir",
            "nextEpisodeToAir", "posterPath", "backdropPath", "stillPath", "airDate", "relatedVideos",
            "seasonNumber", "episodeNumber", "guestStars", "mediaType", "knownFor");

        private static readonly Dialect TmdbKeys = new(
            "vote_average", "vote_count", "release_date", "first_air_date", "last_air_date", "last_episode_to_air",
            "next_episode_to_air", "poster_path", "backdrop_path", "still_path", "air_date", "videos",
            "season_number", "episode_number", "guest_stars", "media_type", "known_for");

        // The services a guarded title is known to by an id of theirs, and what marks such an id in a GuardIndex.
        private static readonly (string Provider, string Prefix)[] OutsideIds = [("tmdb", "tmdb:"), ("tvdb", "tvdb:"), ("imdb", "imdb:"), ("shoko series", "shoko:"), ("anilist", "anilist:")];

        // Keyed by user. An entry is only trusted for the state object it was built
        // from: a write drops that object from the resolver's cache, so a new one
        // rebuilds the index with no invalidation of its own. The TTL bounds staleness
        // from library edits, such as a guarded item gaining its TMDB id.
        private static readonly ConcurrentDictionary<string, (UserSpoilerBlur State, GuardIndex Index, DateTime BuiltAt)> _indexes
            = new(StringComparer.OrdinalIgnoreCase);

        private readonly SpoilerUserResolver _resolver;
        private readonly ILibraryManager _libraryManager;
        private readonly IUserManager _userManager;
        private readonly IUserDataManager _userDataManager;
        private readonly SpoilerNextUnwatchedService _nextUnwatched;

        public SpoilerSeerrRedactor(
            SpoilerUserResolver resolver,
            ILibraryManager libraryManager,
            IUserManager userManager,
            IUserDataManager userDataManager,
            SpoilerNextUnwatchedService nextUnwatched)
        {
            _resolver = resolver;
            _libraryManager = libraryManager;
            _userManager = userManager;
            _userDataManager = userDataManager;
            _nextUnwatched = nextUnwatched;
        }

        // Field names differ between Seerr (camelCase) and raw TMDB (snake_case).
        private sealed record Dialect(
            string VoteAverage,
            string VoteCount,
            string ReleaseDate,
            string FirstAirDate,
            string LastAirDate,
            string LastEpisode,
            string NextEpisode,
            string Poster,
            string Backdrop,
            string Still,
            string AirDate,
            string Videos,
            string SeasonNumber,
            string EpisodeNumber,
            string GuestStars,
            string MediaType,
            string KnownFor);

        private sealed record Policy(
            bool Overview,
            bool SeasonOverview,
            bool ReplaceTitle,
            bool Tags,
            bool Taglines,
            bool Ratings,
            bool Dates,
            bool Cast,
            bool CastAll,
            bool Poster,
            bool Backdrop,
            bool SeasonPoster,
            bool EpisodeStill,
            bool Reviews,
            string Placeholder)
        {
            // The title-bearing block in ApplyStripping runs on the same condition.
            public bool Auxiliary => ReplaceTitle;
        }

        // Tokens are "tmdb:{id}", "tvdb:{id}", "shoko:{id}" and "jf:{guid}", which covers
        // a title with no TMDB id through the ids Seerr or the *arrs report for it.
        internal sealed class GuardIndex
        {
            public Dictionary<string, List<Guid>> Series { get; } = new(StringComparer.OrdinalIgnoreCase);

            public Dictionary<string, List<GuardedMovie>> Movies { get; } = new(StringComparer.OrdinalIgnoreCase);

            // A failed lookup leaves that kind's guarded set unknown, which isn't a "no".
            public bool SeriesFailed { get; set; }

            public bool MoviesFailed { get; set; }
        }

        // One caller's progress through a guarded series, keyed by each episode's own ids.
        internal sealed class SeriesProgress
        {
            private readonly Dictionary<string, EpisodeProgress> _episodes = new(StringComparer.OrdinalIgnoreCase);

            // The seasons with a played episode, as "tmdb:{id}" and "tvdb:{id}".
            public HashSet<string> StartedSeasons { get; } = new(StringComparer.Ordinal);

            public void Add(EpisodeProgress episode, IEnumerable<string> outsideTokens)
            {
                _episodes["id:" + episode.Id.ToString("N")] = episode;
                foreach (var token in outsideTokens) _episodes[token] = episode;
            }

            public EpisodeProgress? Find(string? token)
                => token != null && _episodes.TryGetValue(token, out var episode) ? episode : null;
        }

        internal sealed record GuardedMovie(Guid Id, bool Direct);

        // Users reads the caller once for the whole scope (one response, or one set of
        // rows), however many guarded movies or series it checks, or once for the whole
        // request when the controller passes its own; never kept beyond the request.
        internal sealed record GuardScope(PluginConfiguration Config, UserSpoilerBlur State, GuardIndex Index, Guid UserId, bool GuardedFollowUp, List<Guid> FollowUpItems, UserLookupMemo Users)
        {
            /// <summary>How far the caller is in the series of this answer.</summary>
            internal SeriesPage Series { get; } = new();

            /// <summary>The episodes of the series whose parts were reviewed, by those series: a list of reviews can name many of one.</summary>
            internal ConcurrentDictionary<string, IReadOnlyList<EpisodeProgress>> Reviewed { get; } = new();
        }

        // Why a title is protected. Inherited means only through a collection, so
        // the guard can't be switched off from the title itself.
        private sealed record GuardMatch(IReadOnlyList<Guid> ItemIds, bool Inherited);

        /// <summary>What Spoiler Guard hides on a row JE builds for a protected title.</summary>
        /// <param name="HideOverview">Descriptions.</param>
        /// <param name="HideDates">Air and release dates.</param>
        /// <param name="HidePoster">The poster.</param>
        /// <param name="HideBackdrop">The backdrop.</param>
        public sealed record RowPolicy(bool HideOverview, bool HideDates, bool HidePoster, bool HideBackdrop);

        /// <summary>
        /// One caller's guards, for the rows JE assembles itself. Resolved up front so
        /// parallel row builders never touch the request, and applied after any cache
        /// shared between users. Loaded through <see cref="LoadRows"/>.
        /// </summary>
        public sealed class GuardedRows
        {
            private readonly SpoilerSeerrRedactor _owner;
            private readonly GuardScope _scope;
            private readonly ConcurrentDictionary<string, SeriesProgress> _progress = new();

            // Episodes looked up together, and whether the caller has watched each. One asked about and not found has no
            // episode.
            private readonly Dictionary<Guid, EpisodeProgress?> _listed = new();

            internal GuardedRows(SpoilerSeerrRedactor owner, GuardScope scope)
            {
                _owner = owner;
                _scope = scope;
            }

            /// <summary>Gets a value indicating whether a guarded film has no poster: what <see cref="RowPolicy.HidePoster"/> says of every one.</summary>
            public bool HideFilmPosters => BuildPolicy(_scope, false).Poster;

            /// <summary>The policy for a title's row, or null when it isn't protected.</summary>
            /// <param name="isSeries">True for a series.</param>
            /// <param name="tmdbId">The TMDB id, when known.</param>
            /// <param name="tvdbId">The TVDB id, when known.</param>
            /// <param name="jellyfinId">The Jellyfin id Seerr reports, when known.</param>
            /// <param name="jellyfinId4k">The Jellyfin id of the 4K copy, when known.</param>
            /// <returns>What to hide, or null.</returns>
            public RowPolicy? ForTitle(bool isSeries, string? tmdbId, string? tvdbId, string? jellyfinId, string? jellyfinId4k = null)
            {
                var tokens = RowTokens(tvdbId, null, jellyfinId);
                tokens.AddRange(RowTokens(null, null, jellyfinId4k));
                if (_owner.MatchTokens(_scope, isSeries, tmdbId, tokens) == null) return null;
                var policy = BuildPolicy(_scope, isSeries);
                return new RowPolicy(policy.Overview, policy.Dates, policy.Poster, policy.Backdrop);
            }

            /// <summary><see cref="ForTitle"/> for a film from Radarr: one guarded copy in the library is enough.</summary>
            /// <param name="film">The film, with its copies.</param>
            /// <returns>What to hide, or null.</returns>
            public RowPolicy? ForFilm(ArrItem film)
                => film.Copies.Select(copy => ForTitle(false, null, null, copy.ToString("N"))).FirstOrDefault(policy => policy != null)
                    ?? ForTitle(false, Number(film.TmdbId), null, null);

            /// <summary>Whether a review others wrote is hidden from this caller, as on the page of what it is about.</summary>
            /// <param name="isSeries">True for a series, a season or an episode.</param>
            /// <param name="reviewed">What it is about: "603", "1433", "1433:s2" or "1433:s2:e3".</param>
            /// <param name="itemId">The film or series in the library.</param>
            /// <returns>True when it must not be shown.</returns>
            public bool HidesReview(bool isSeries, string reviewed, Guid itemId) => _owner.HidesReviews(_scope, isSeries, reviewed, JellyfinToken(itemId));

            /// <summary>
            /// Whether an episode's title is hidden from this caller. A row that names a library episode and no series at all
            /// gets the series from the library: Jellyfin lists a new episode without one until it has read it in, and what
            /// was noted then (a session, a hidden entry) keeps it so.
            /// </summary>
            /// <param name="tmdbId">The series' TMDB id, when known.</param>
            /// <param name="tvdbId">The series' TVDB id, when known.</param>
            /// <param name="shokoSeriesId">The Shoko series id, when known.</param>
            /// <param name="itemEpisodeId">The episode's library item, when known.</param>
            /// <param name="episodeTvdbId">The episode's own TVDB id, when known.</param>
            /// <param name="seriesItemId">The series' library item, when known.</param>
            /// <returns>True when the title must not be shown.</returns>
            public bool HidesEpisodeTitle(string? tmdbId, string? tvdbId, string? shokoSeriesId, Guid? itemEpisodeId, string? episodeTvdbId, Guid? seriesItemId = null)
            {
                if (!BuildPolicy(_scope, true).ReplaceTitle) return false;
                if (itemEpisodeId is { } unplaced && (seriesItemId ?? Guid.Empty) == Guid.Empty
                    && string.IsNullOrEmpty(tmdbId) && string.IsNullOrEmpty(tvdbId) && string.IsNullOrEmpty(shokoSeriesId))
                {
                    if (!_owner._resolver.GuardsSeriesOf(_scope.State, unplaced, out seriesItemId)) return false;
                    if (seriesItemId == null) return true;
                }

                var match = _owner.MatchTokens(_scope, true, tmdbId, RowTokens(tvdbId, shokoSeriesId, seriesItemId?.ToString("N")));
                if (match == null) return false;

                if (itemEpisodeId is { } listed && string.IsNullOrEmpty(episodeTvdbId) && _listed.TryGetValue(listed, out var known))
                {
                    if (known == null || !match.ItemIds.Contains(known.SeriesId)) return true;
                    return !known.Played && !_owner.EpisodeReveal(_scope, known).Title;
                }

                return IsHidden(match, itemEpisodeId is { } item ? [item] : [], episodeTvdbId, reveal => reveal.Title);
            }

            /// <summary>
            /// Looks up the episodes of a list that is about to be named together, instead of every episode of each series
            /// in it. Changes no answer; one it could not look up stays hidden. Call it before the names are asked for.
            /// </summary>
            /// <param name="episodes">The listed episodes, each with its series.</param>
            /// <param name="videos">The listed videos, which may be further files of episodes.</param>
            public void LookUpTogether(IEnumerable<(Guid Episode, Guid Series)> episodes, IEnumerable<Guid> videos)
            {
                if (!BuildPolicy(_scope, true).ReplaceTitle) return;
                var asked = episodes.Concat(videos.Select(_owner.EpisodeOfPart).OfType<Episode>().Select(episode => (Episode: episode.Id, Series: episode.SeriesId)));
                var ids = new HashSet<Guid>();
                foreach (var row in asked)
                {
                    if (row.Episode != Guid.Empty && _owner.MatchTokens(_scope, true, null, [JellyfinToken(row.Series)]) is { ItemIds.Count: > 0 }) ids.Add(row.Episode);
                }

                if (ids.Count == 0) return;
                foreach (var id in ids) _listed[id] = null;
                var found = _owner.LoadEpisodes(_scope, ids);
                foreach (var episode in found) _listed[episode.Id] = episode;
                // Advanced mode asks how far the caller is in the series of each unwatched one: the first question reads all.
                foreach (var episode in found.Where(episode => !episode.Played)) _scope.Series.Add(episode.SeriesId);
            }

            /// <summary>
            /// What to call a video that is a further file of an episode whose title is hidden from this caller, or an extra of
            /// any title they guard and have not watched.
            /// </summary>
            /// <param name="itemId">The video's library item.</param>
            /// <returns>The name to show, or null when its own may be shown.</returns>
            public string? HiddenPartName(Guid itemId)
            {
                if (!BuildPolicy(_scope, true).ReplaceTitle) return null;
                try
                {
                    if (_owner._libraryManager.GetItemById(itemId) is not { } part) return null;
                    var title = StackedParts.TitleOf(_owner._libraryManager, part);
                    if (ReferenceEquals(title, part)) return null;
                    var hidden = StackedParts.IsExtra(part)
                        ? _owner._resolver.IsGuarded(_scope.State, title) && !(StackedParts.HasWatchedMark(title) && _owner.IsPlayed(_scope, title.Id))
                        : title is Episode episode && HidesEpisodeTitle(null, null, null, episode.Id, null, _owner._resolver.SeriesOf(episode));
                    return hidden ? StackedParts.NameOf(title, part) : null;
                }
                catch (Exception ex)
                {
                    _owner._resolver.WarnRateLimited(
                        "part-name:" + ex.GetType().FullName,
                        $"Could not look up which title video {itemId} belongs to, so its name is hidden: {ex.Message}");
                    return StackedParts.UnknownName;
                }
            }

            /// <summary>The version of a picture of a library item, another one while this caller guards the title it belongs to.</summary>
            /// <param name="itemId">The library item.</param>
            /// <param name="version">Jellyfin's version of the picture.</param>
            /// <returns>The version to name.</returns>
            public string PictureVersion(Guid itemId, string version)
            {
                try
                {
                    if (_owner._libraryManager.GetItemById(itemId) is not { } item
                        || !_owner._resolver.IsGuarded(_scope.State, StackedParts.TitleOf(_owner._libraryManager, item))) return version;
                }
                catch (Exception ex)
                {
                    _owner._resolver.WarnRateLimited(
                        "picture-version:" + ex.GetType().FullName,
                        $"Could not look up item {itemId}, so its picture counts as guarded: {ex.Message}");
                }

                return SpoilerFieldStripFilter.WithMark(version, SpoilerFieldStripFilter.PictureToken(itemId, _scope.Config, watched: false,
                    episodeThumbnailVisible: _scope.State.Prefs?.HideEpisodeThumbnails == false));
            }

            /// <summary>
            /// The title this caller sees for a library episode: its own, or, while it is hidden, the name
            /// Jellyfin's own item responses give it (empty when the episode has no numbers).
            /// </summary>
            /// <param name="episode">The episode.</param>
            /// <param name="series">Its series, when known.</param>
            /// <returns>The title to show.</returns>
            public string ShownEpisodeTitle(Episode episode, BaseItem? series)
            {
                var hidden = HidesEpisodeTitle(
                    series?.GetProviderId(MetadataProvider.Tmdb), series?.GetProviderId(MetadataProvider.Tvdb), series?.GetProviderId("Shoko Series"),
                    episode.Id, episode.GetProviderId(MetadataProvider.Tvdb), _owner._resolver.SeriesOf(episode));
                if (!hidden) return episode.Name;
                return episode.ParentIndexNumber is { } season && episode.IndexNumber is { } number ? $"Season {season}, Episode {number}" : string.Empty;
            }

            /// <summary>
            /// The name this caller sees for a library season: its own, or, while it is hidden, the one Jellyfin's own item
            /// responses give it. As there, season 1 and a season the caller has started keep theirs.
            /// </summary>
            /// <param name="season">The season.</param>
            /// <param name="series">Its series, when known.</param>
            /// <returns>The name to show.</returns>
            public string ShownSeasonName(Season season, BaseItem? series)
            {
                var policy = BuildPolicy(_scope, true);
                if (!policy.ReplaceTitle || SpoilerUserResolver.SeasonAlwaysShows(season.IndexNumber)) return season.Name;
                var tokens = RowTokens(series?.GetProviderId(MetadataProvider.Tvdb), series?.GetProviderId("Shoko Series"), _owner._resolver.SeriesOf(season).ToString("N"));
                if (_owner.MatchTokens(_scope, true, series?.GetProviderId(MetadataProvider.Tmdb), tokens) == null) return season.Name;
                var started = _owner._resolver.KnownWatched("season name", season.Id, () =>
                    _scope.Users.Get(_scope.UserId) is { } user && _owner._nextUnwatched.HasStartedSeason(user, season));
                return started ? season.Name : HiddenSeasonName(season.IndexNumber, policy);
            }

            /// <summary>
            /// What to call the seasons of a list that noted their names down earlier: for each whose name is hidden from this
            /// caller (as <see cref="ShownSeasonName"/> decides), its number, or nothing when it has none. One question for all
            /// that were not started; a season that is gone counts as one of them, and so does every one while Jellyfin cannot say.
            /// </summary>
            /// <param name="seasons">The listed seasons, each with its series and its number as noted.</param>
            /// <returns>The names to show; a season that is missing here keeps its own.</returns>
            public Dictionary<Guid, string> HiddenSeasonNames(IEnumerable<(Guid Season, Guid Series, int? Number)> seasons)
            {
                var names = new Dictionary<Guid, string>();
                if (!BuildPolicy(_scope, true).ReplaceTitle) return names;
                var hidden = seasons.Where(season => _owner.MatchTokens(_scope, true, null, [JellyfinToken(season.Series)]) != null).ToList();
                foreach (var (id, _, noted) in hidden)
                {
                    var number = noted;
                    // (A number of the library's goes before the noted one; without its answer the season is hidden.)
                    var shows = _owner._resolver.KnownWatched("season names", id, () =>
                    {
                        if (_owner._libraryManager.GetItemById(id) is Season season) number = season.IndexNumber;
                        return SpoilerUserResolver.SeasonAlwaysShows(number);
                    });
                    if (!shows) names[id] = number is { } known ? $"Season {known}" : string.Empty;
                }

                if (names.Count == 0) return names;
                _owner._resolver.KnownWatched("season names", hidden[0].Season, () =>
                {
                    if (_scope.Users.Get(_scope.UserId) is not { } user) return false;
                    var started = _owner._nextUnwatched.StartedSeasonsOf(user, hidden.Where(season => names.ContainsKey(season.Season)).Select(season => season.Series).Distinct().ToList());
                    foreach (var id in started.Values.SelectMany(ids => ids)) names.Remove(id);
                    return true;
                });
                return names;
            }

            /// <summary>Whether the title of an episode from Sonarr or Shoko is hidden from this caller.</summary>
            /// <param name="episode">The episode, with the copies of it and of its series in the library.</param>
            /// <returns>True when the title must not be shown.</returns>
            public bool HidesEpisodeTitle(ArrItem episode) => BuildPolicy(_scope, true).ReplaceTitle && IsHidden(episode, reveal => reveal.Title);

            /// <summary>Whether the description of an episode from Sonarr or Shoko is hidden from this caller.</summary>
            /// <param name="episode">The episode, as for <see cref="HidesEpisodeTitle(ArrItem)"/>.</param>
            /// <returns>True when the description must not be shown.</returns>
            public bool HidesEpisodeOverview(ArrItem episode) => BuildPolicy(_scope, true).SeasonOverview && IsHidden(episode, reveal => reveal.Overview);

            // One guarded copy is enough, whichever number the library knows it by.
            private bool IsHidden(ArrItem row, Func<SpoilerFieldStripFilter.CategoryReveal, bool> revealed)
            {
                var tokens = RowTokens(Number(row.TvdbId), Number(row.ShokoSeriesId), null);
                tokens.AddRange(row.Copies.Select(JellyfinToken));
                // The number can be on a part of the show: a season is a series of its own at Shoko, and a show the library
                // has no number of can have an episode with one.
                foreach (var part in row.ShokoSeriesId != null ? row.Copies.Concat(row.EpisodeCopies) : row.EpisodeCopies.Count > row.Copies.Count ? row.EpisodeCopies : [])
                {
                    var guarded = _owner._resolver.GuardsSeriesOf(_scope.State, part, out var series);
                    if (series is { } id) tokens.Add(JellyfinToken(id));
                    else if (guarded) return true;
                }

                return _owner.MatchTokens(_scope, true, Number(row.TmdbId), tokens) is { } match && IsHidden(match, row.EpisodeCopies, Number(row.EpisodeTvdbId), revealed);
            }

            private bool IsHidden(GuardMatch match, List<Guid> copies, string? episodeTvdbId, Func<SpoilerFieldStripFilter.CategoryReveal, bool> revealed)
            {
                var progress = _progress.GetOrAdd(string.Join(',', match.ItemIds), _ => _owner.LoadProgress(_scope, match.ItemIds));
                var found = copies.Select(id => "id:" + id.ToString("N")).Append("tvdb:" + episodeTvdbId).Select(progress.Find).OfType<EpisodeProgress>().ToList();

                // Nothing ties this row to a library episode, so nothing can exempt it. Of several copies a watched one counts.
                return found.Count == 0 || (!found.Exists(episode => episode.Played) && !revealed(_owner.EpisodeReveal(_scope, found[0])));
            }

            private static string? Number(int? id) => id?.ToString(System.Globalization.CultureInfo.InvariantCulture);

            private static List<string> RowTokens(string? tvdbId, string? shokoSeriesId, string? jellyfinId)
            {
                var tokens = new List<string>();
                if (!string.IsNullOrEmpty(tvdbId)) tokens.Add("tvdb:" + tvdbId);
                if (!string.IsNullOrEmpty(shokoSeriesId)) tokens.Add("shoko:" + shokoSeriesId);
                if (Guid.TryParse(jellyfinId, out var id)) tokens.Add(JellyfinToken(id));
                return tokens;
            }
        }

        /// <summary>
        /// Applies the caller's Spoiler Guard policy to a proxied Seerr GET body.
        /// </summary>
        /// <param name="json">The response body, after parental filtering.</param>
        /// <param name="apiPath">The Seerr path, with any query string.</param>
        /// <param name="jellyfinUserId">The authenticated caller.</param>
        /// <param name="httpContext">The current request.</param>
        /// <param name="users">The request's user lookups, so the caller is read once per request; null reads it once for this call.</param>
        /// <returns>The body to send, the same string when nothing applies.</returns>
        /// <exception cref="System.IO.InvalidDataException">The body could not be checked, so it must not be sent.</exception>
        public string RedactSeerr(string json, string apiPath, string? jellyfinUserId, HttpContext httpContext, UserLookupMemo? users = null)
        {
            var scope = LoadScope(jellyfinUserId, httpContext, users);
            if (scope == null || string.IsNullOrEmpty(json)) return json;

            var path = apiPath.Split('?', 2)[0];
            try
            {
                var root = JsonNode.Parse(json);
                return RedactSeerrRoot(root, path, scope) ? root!.ToJsonString() : json;
            }
            catch (JsonException) when (!LooksLikeJson(json))
            {
                // Not JSON, so nothing here can be rendered as a title.
                return json;
            }
            catch (Exception ex)
            {
                throw Unchecked("Seerr", path, ex);
            }
        }

        // JSON that cannot be read here (cut short, nested too deeply) may still be readable to whoever receives it.
        private static bool LooksLikeJson(string body)
            => body.AsSpan().TrimStart("\uFEFF \t\r\n") is ['{' or '[', ..];

        // A body that could not be checked may name anything, so the request fails instead of handing it out.
        private System.IO.InvalidDataException Unchecked(string source, string path, Exception ex)
        {
            _resolver.WarnRateLimited(
                $"{source}-redact:{ex.GetType().FullName}",
                $"Could not check the {source} answer for {path}, so it was not sent: {ex.GetType().Name}: {ex.Message}");
            return new System.IO.InvalidDataException($"Spoiler Guard could not check the {source} answer.", ex);
        }

        /// <summary>
        /// Applies the caller's Spoiler Guard policy to a raw TMDB passthrough body.
        /// </summary>
        /// <param name="json">The response body.</param>
        /// <param name="apiPath">The TMDB path, without a leading slash or query.</param>
        /// <param name="jellyfinUserId">The authenticated caller.</param>
        /// <param name="httpContext">The current request.</param>
        /// <param name="redacted">The body to send when this returns true.</param>
        /// <param name="users">The request's user lookups, so the caller is read once per request; null reads it once for this call.</param>
        /// <returns>True when the title is protected and the body was changed.</returns>
        /// <exception cref="System.IO.InvalidDataException">The body could not be checked, so it must not be sent.</exception>
        public bool TryRedactTmdb(string json, string apiPath, string? jellyfinUserId, HttpContext httpContext, out string redacted, UserLookupMemo? users = null)
        {
            redacted = json;
            var scope = LoadScope(jellyfinUserId, httpContext, users);
            if (scope == null || string.IsNullOrEmpty(json)) return false;

            var path = apiPath.TrimStart('/');
            try
            {
                if (JsonNode.Parse(json) is not JsonObject root) return false;
                if (!RedactTmdbRoot(root, path, scope)) return false;
                redacted = root.ToJsonString();
                return true;
            }
            catch (JsonException) when (!LooksLikeJson(json))
            {
                return false;
            }
            catch (Exception ex)
            {
                throw Unchecked("TMDB", path, ex);
            }
        }

        /// <summary>
        /// Whether the caller's Spoiler Guard policy hides this title's ratings.
        /// </summary>
        /// <param name="mediaType">"movie" or "tv".</param>
        /// <param name="tmdbId">The TMDB id.</param>
        /// <param name="jellyfinUserId">The authenticated caller.</param>
        /// <param name="httpContext">The current request.</param>
        /// <param name="users">The request's user lookups, so the caller is read once per request; null reads it once for this call.</param>
        /// <returns>True when ratings for the title must not be shown.</returns>
        public bool HidesRatings(string mediaType, string tmdbId, string? jellyfinUserId, HttpContext httpContext, UserLookupMemo? users = null)
        {
            var scope = LoadScope(jellyfinUserId, httpContext, users);
            if (scope == null) return false;
            var isSeries = mediaType == "tv";
            return BuildPolicy(scope, isSeries).Ratings && Match(scope, isSeries, tmdbId, null, null) != null;
        }

        /// <summary>
        /// Whether the caller's Spoiler Guard policy hides what others wrote about this title, or about a season or an episode.
        /// </summary>
        /// <param name="mediaType">"movie" or "tv".</param>
        /// <param name="reviewed">What the reviews are about: "603", "1433", "1433:s2" or "1433:s2:e3".</param>
        /// <param name="jellyfinUserId">The authenticated caller.</param>
        /// <param name="httpContext">The current request.</param>
        /// <param name="users">The request's user lookups, as for <see cref="HidesRatings"/>.</param>
        /// <returns>True when none of them may be sent.</returns>
        public bool HidesReviews(string mediaType, string reviewed, string? jellyfinUserId, HttpContext httpContext, UserLookupMemo? users = null)
            => LoadScope(jellyfinUserId, httpContext, users) is { } scope && HidesReviews(scope, mediaType == "tv", reviewed);

        /// <summary><see cref="HidesReviews(string, string, string?, HttpContext, UserLookupMemo?)"/> for the title AniList knows by this id.</summary>
        /// <param name="anilistId">The AniList id.</param>
        /// <param name="jellyfinUserId">The authenticated caller.</param>
        /// <param name="httpContext">The current request.</param>
        /// <param name="users">The request's user lookups.</param>
        /// <returns>True when no review of the title may be sent.</returns>
        public bool HidesAnilistReviews(int anilistId, string? jellyfinUserId, HttpContext httpContext, UserLookupMemo? users = null)
        {
            if (LoadScope(jellyfinUserId, httpContext, users) is not { } scope || !BuildPolicy(scope, true).Reviews) return false;
            var token = "anilist:" + anilistId.ToString(System.Globalization.CultureInfo.InvariantCulture);
            return MatchTokens(scope, true, null, [token]) != null || MatchTokens(scope, false, null, [token]) != null;
        }

        // Reviews open with the description of what they are about, once this caller has watched it: a film (MatchMovie), an
        // episode, and a season of which they watched an episode. Season 1 and the specials are no exception here, though their
        // descriptions always show: the way into a series is no reason to read how it goes on. Nobody is through with a series.
        private bool HidesReviews(GuardScope scope, bool isSeries, string reviewed, string? itemToken = null)
        {
            if (!BuildPolicy(scope, isSeries).Reviews) return false;
            var parts = reviewed.Split(':');
            var match = MatchTokens(scope, isSeries, parts[0], itemToken == null ? [] : [itemToken]);
            // (A follow-up to the details of a protected title is about that title, as in Match.)
            return match == null ? scope.GuardedFollowUp : parts.Length == 1 || !HasWatchedPart(scope, match.ItemIds, parts);
        }

        // A season or an episode that is in none of these series cannot have been watched, and what cannot be read counts as
        // unwatched. Of two library copies of an episode the watched one counts, as in LoadProgress. The guard is on one folder
        // of a series that Jellyfin shows from several, and the season can lie in another.
        private bool HasWatchedPart(GuardScope scope, IReadOnlyList<Guid> seriesIds, string[] parts)
            => seriesIds.Count > 0 && _resolver.KnownWatched("reviews", seriesIds[0], () =>
            {
                if (scope.Users.Get(scope.UserId) is not { } user) return false;
                var season = NumberOf(parts[1]);
                var episodes = scope.Reviewed.GetOrAdd(string.Join(',', seriesIds), _ => _nextUnwatched.Reader.ReadEpisodesOf(user, _nextUnwatched.WithOtherFolders(user, seriesIds))).Where(episode => season != null && episode.Season == season);
                if (parts.Length > 2) return NumberOf(parts[2]) is { } number && episodes.Any(episode => episode.Number == number && episode.Played);
                var started = _nextUnwatched.StartedSeasonsOf(user, seriesIds).Values.SelectMany(seasons => seasons).ToHashSet();
                return episodes.Any(episode => episode.SeasonId is { } id && started.Contains(id));
            });

        // "s2" and "e3".
        private static int? NumberOf(string part)
            => int.TryParse(part.AsSpan(1), System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var number) ? number : null;

        /// <summary>
        /// Loads the caller's guards for rows JE builds itself, which never pass through
        /// the proxies: the Requests page, Downloads and the calendar.
        /// </summary>
        /// <param name="jellyfinUserId">The authenticated caller.</param>
        /// <param name="httpContext">The current request.</param>
        /// <param name="users">The request's user lookups, so the caller is read once per request; null reads it once for this call.</param>
        /// <returns>The guards, or null when Spoiler Guard doesn't apply to this caller.</returns>
        public GuardedRows? LoadRows(string? jellyfinUserId, HttpContext httpContext, UserLookupMemo? users = null)
        {
            var scope = LoadScope(jellyfinUserId, httpContext, users);
            return scope == null ? null : new GuardedRows(this, scope);
        }

        /// <summary>
        /// <see cref="LoadRows"/> for the caller the request identity ladder resolves (the token's
        /// user on an authenticated request), as the field filter resolves it for Jellyfin's own
        /// responses: for a route that does not read the caller itself.
        /// </summary>
        /// <param name="httpContext">The current request.</param>
        /// <param name="users">The request's user lookups, as for <see cref="LoadRows"/>.</param>
        /// <returns>The guards, or null when Spoiler Guard doesn't apply to this caller.</returns>
        public GuardedRows? LoadRowsForRequest(HttpContext httpContext, UserLookupMemo? users = null)
            => LoadRows(_resolver.ResolveUserId(httpContext)?.ToString(), httpContext, users);

        /// <summary><see cref="SpoilerTagDataStripper.TagStripRevision"/> for a state the caller read, the same as tag-data gives this user.</summary>
        /// <param name="config">The settings.</param>
        /// <param name="state">The user's state.</param>
        /// <param name="userId">The user.</param>
        /// <returns>The revision.</returns>
        public string TagStripRevision(PluginConfiguration config, UserSpoilerBlur state, string? userId)
            => SpoilerTagDataStripper.TagStripRevision(SpoilerTagDataStripper.CreatePolicy(config, Guid.TryParse(userId, out var id) ? _resolver.WithArriving(state, id) : state));

        // Null when Spoiler Guard can't apply to this caller, the path nearly every
        // request takes: no body parsing and no library lookups.
        private GuardScope? LoadScope(string? jellyfinUserId, HttpContext httpContext, UserLookupMemo? users)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config?.SpoilerBlurEnabled != true) return null;
            if (!Guid.TryParse(jellyfinUserId, out var userId) || userId == Guid.Empty) return null;

            var state = _resolver.LoadUserState(httpContext, userId);
            if (SpoilerUserResolver.GuardsNothing(state) && state.PendingTmdb.Count == 0)
            {
                return null;
            }

            var followUp = httpContext.Request.Headers.TryGetValue(GuardedFollowUpHeader, out var named);
            return new GuardScope(config, state, GetIndex(userId, state), userId, followUp, ParseItems(named.ToString()), users ?? new UserLookupMemo(_userManager));
        }

        private static List<Guid> ParseItems(string header)
        {
            var items = new List<Guid>();
            foreach (var part in header.Split(','))
            {
                if (Guid.TryParse(part.Trim(), out var id)) items.Add(id);
            }

            return items;
        }

        private GuardIndex GetIndex(Guid userId, UserSpoilerBlur state)
        {
            var key = userId.ToString("N");
            var now = DateTime.UtcNow;
            if (_indexes.TryGetValue(key, out var entry)
                && ReferenceEquals(entry.State, state)
                && now - entry.BuiltAt < IndexTtl)
            {
                return entry.Index;
            }

            var index = BuildIndex(state);
            // A failed lookup is retried on the next request rather than kept.
            if (index.SeriesFailed || index.MoviesFailed)
            {
                _indexes.TryRemove(key, out _);
                return index;
            }

            _indexes[key] = (state, index, now);
            if (_indexes.Count > 512)
            {
                foreach (var kvp in _indexes)
                {
                    if (now - kvp.Value.BuiltAt >= IndexTtl) _indexes.TryRemove(kvp.Key, out _);
                }
            }

            return index;
        }

        private GuardIndex BuildIndex(UserSpoilerBlur state)
        {
            var index = new GuardIndex();
            var series = state.Series.Keys.Select(key => Guid.TryParse(key, out var id) ? id : Guid.Empty).Where(id => id != Guid.Empty).ToList();
            // Every version of every guarded film, and whether the film is guarded itself or only through a collection.
            var films = new Dictionary<Guid, bool>();
            foreach (var key in state.Movies.Keys)
            {
                if (Guid.TryParse(key, out var id)) AddFilm(index, films, id, true);
            }

            foreach (var key in state.Collections.Keys)
            {
                if (!Guid.TryParse(key, out var id)) continue;
                try
                {
                    if (_libraryManager.GetItemById(id) is not BoxSet collection) continue;
                    foreach (var movie in _libraryManager.ReadInPages(_libraryManager.MemberIds(collection)).OfType<Movie>()) AddFilm(index, films, movie.Id, false);
                }
                catch (Exception ex)
                {
                    index.MoviesFailed = true;
                    _resolver.WarnRateLimited(
                        "seerr-redact-collection:" + ex.GetType().FullName,
                        $"Collection lookup failed for {id}: {ex.Message}");
                }
            }

            // Asked for all of them together: a guarded library holds thousands.
            var outside = ProviderIds(index, series, films.Keys);
            foreach (var id in series)
            {
                AddToken(index.Series, JellyfinToken(id), id);
                foreach (var (provider, prefix) in OutsideIds)
                {
                    if (outside.TryGetValue(id, out var ids) && ids.TryGetValue(provider, out var value)) AddToken(index.Series, prefix + value, id);
                }
            }

            foreach (var (id, direct) in films)
            {
                AddMovieToken(index, JellyfinToken(id), id, direct);
                if (!outside.TryGetValue(id, out var ids)) continue;
                if (ids.TryGetValue("tmdb", out var tmdb)) AddMovieToken(index, "tmdb:" + tmdb, id, direct);
                if (ids.TryGetValue("imdb", out var imdb)) AddMovieToken(index, "imdb:" + imdb, id, direct);
                if (ids.TryGetValue("anilist", out var anilist)) AddMovieToken(index, "anilist:" + anilist, id, direct);
            }

            return index;
        }

        private IReadOnlyDictionary<Guid, IReadOnlyDictionary<string, string>> ProviderIds(GuardIndex index, List<Guid> series, ICollection<Guid> films)
        {
            if (series.Count + films.Count == 0) return new Dictionary<Guid, IReadOnlyDictionary<string, string>>();
            try
            {
                return _nextUnwatched.Reader.ReadProviderIds([.. series, .. films], [.. OutsideIds.Select(id => id.Provider)]);
            }
            catch (Exception ex)
            {
                index.SeriesFailed |= series.Count > 0;
                index.MoviesFailed |= films.Count > 0;
                _resolver.WarnRateLimited(
                    "seerr-redact-lookup:" + ex.GetType().FullName,
                    $"Could not look up the outside ids of {series.Count} guarded series and {films.Count} films: {ex.Message}");
                return new Dictionary<Guid, IReadOnlyDictionary<string, string>>();
            }
        }

        // A guard on one version of a film covers them all, as in IsMovieInSpoilerScope, and Seerr may know any of them.
        private void AddFilm(GuardIndex index, Dictionary<Guid, bool> films, Guid guarded, bool direct)
        {
            if (!_resolver.TryGetMovieVersions(guarded, out var versions)) index.MoviesFailed = true;
            foreach (var id in versions) films[id] = direct || films.GetValueOrDefault(id);
        }

        private static void AddMovieToken(GuardIndex index, string token, Guid id, bool direct)
        {
            if (!index.Movies.TryGetValue(token, out var movies))
            {
                movies = new List<GuardedMovie>();
                index.Movies[token] = movies;
            }

            var existing = movies.FindIndex(m => m.Id == id);
            if (existing < 0) movies.Add(new GuardedMovie(id, direct));
            else if (direct) movies[existing] = new GuardedMovie(id, true);
        }

        private static void AddToken(Dictionary<string, List<Guid>> tokens, string token, Guid id)
        {
            if (!tokens.TryGetValue(token, out var ids))
            {
                ids = new List<Guid>();
                tokens[token] = ids;
            }

            if (!ids.Contains(id)) ids.Add(id);
        }

        private static string JellyfinToken(Guid id) => "jf:" + id.ToString("N");

        // mediaInfo and externalIds carry the other ids Seerr knows for a title. A follow-up
        // carries only the TMDB id, so the verdict on its details comes with it, along with
        // the items that lead to the caller's progress: nothing here remembers an identity
        // between requests.
        private GuardMatch? Match(GuardScope scope, bool isSeries, string tmdbId, JsonObject? mediaInfo, string? tvdbId, string? imdbId = null)
        {
            var tokens = new List<string>();
            if (!string.IsNullOrEmpty(tvdbId)) tokens.Add("tvdb:" + tvdbId);
            if (!string.IsNullOrEmpty(imdbId)) tokens.Add("imdb:" + imdbId);
            if (mediaInfo != null)
            {
                var infoTvdb = Scalar(mediaInfo["tvdbId"]);
                if (infoTvdb != null) tokens.Add("tvdb:" + infoTvdb);
                foreach (var name in new[] { "jellyfinMediaId", "jellyfinMediaId4k" })
                {
                    if (Guid.TryParse(Scalar(mediaInfo[name]), out var jellyfinId)) tokens.Add(JellyfinToken(jellyfinId));
                }
            }

            var match = MatchTokens(scope, isSeries, tmdbId, tokens);
            if (!scope.GuardedFollowUp || mediaInfo != null || tvdbId != null) return match;

            var items = scope.FollowUpItems.FindAll(id => scope.Index.Series.ContainsKey(JellyfinToken(id)));
            foreach (var id in match?.ItemIds ?? Array.Empty<Guid>())
            {
                if (!items.Contains(id)) items.Add(id);
            }

            return new GuardMatch(items, match?.Inherited == true);
        }

        // Only evidence decides: a title nothing ties to a guarded item is open, however
        // little is known about it. A failed lookup is different, because then the answer
        // is unknown, so titles of that kind keep their protection until one succeeds.
        private GuardMatch? MatchTokens(GuardScope scope, bool isSeries, string? tmdbId, List<string> tokens)
        {
            var all = new List<string>(tokens);
            if (!string.IsNullOrEmpty(tmdbId)) all.Add("tmdb:" + tmdbId);
            var match = isSeries ? MatchSeries(scope, all) : MatchMovie(scope, all);
            if (match != null) return match;

            var key = (isSeries ? "tv:" : "movie:") + tmdbId;
            var pending = !string.IsNullOrEmpty(tmdbId) && (scope.State.PendingTmdb.ContainsKey(key) || scope.State.Arriving?.Guards(key) == true);
            var unknown = isSeries ? scope.Index.SeriesFailed : scope.Index.MoviesFailed;
            return pending || unknown || tokens.Exists(token => IsArriving(scope.State, token, isSeries)) ? new GuardMatch(Array.Empty<Guid>(), false) : null;
        }

        // A title in the library whose guard is still to come is in no index.
        private static bool IsArriving(UserSpoilerBlur state, string token, bool isSeries)
            => state.Arriving is { } arriving && token.StartsWith("jf:", StringComparison.Ordinal) && Guid.TryParse(token.AsSpan(3), out var id) && arriving.Guards(id, isSeries);

        private static GuardMatch? MatchSeries(GuardScope scope, List<string> tokens)
        {
            var ids = new List<Guid>();
            foreach (var token in tokens)
            {
                if (!scope.Index.Series.TryGetValue(token, out var matched)) continue;
                foreach (var id in matched)
                {
                    if (!ids.Contains(id)) ids.Add(id);
                }
            }

            return ids.Count > 0 ? new GuardMatch(ids, false) : null;
        }

        // A played movie has nothing left to spoil, as in StripItem's Movie arm.
        private GuardMatch? MatchMovie(GuardScope scope, List<string> tokens)
        {
            var ids = new List<Guid>();
            var direct = false;
            foreach (var token in tokens)
            {
                if (!scope.Index.Movies.TryGetValue(token, out var movies)) continue;
                foreach (var movie in movies)
                {
                    if (IsPlayed(scope, movie.Id)) continue;
                    if (!ids.Contains(movie.Id)) ids.Add(movie.Id);
                    direct |= movie.Direct;
                }
            }

            return ids.Count > 0 ? new GuardMatch(ids, !direct) : null;
        }

        private bool IsPlayed(GuardScope scope, Guid itemId)
            => _resolver.KnownWatched("Seerr redaction", itemId, () =>
                scope.Users.Get(scope.UserId) is { } user
                && _libraryManager.GetItemById(itemId) is { } item
                && _resolver.HasPlayed(_userDataManager, user, item));

        private Episode? EpisodeOfPart(Guid videoId)
        {
            try
            {
                return _libraryManager.GetItemById(videoId) is { } part ? StackedParts.TitleOf(_libraryManager, part) as Episode : null;
            }
            catch (Exception)
            {
                // Naming the part meets the same failure, reports it and hides the name.
                return null;
            }
        }

        // The given episodes the caller may see, and which of them they have watched; none after a failure, which leaves
        // them hidden.
        private IReadOnlyList<EpisodeProgress> LoadEpisodes(GuardScope scope, HashSet<Guid> ids)
        {
            try
            {
                return scope.Users.Get(scope.UserId) is { } user ? _nextUnwatched.Reader.ReadEpisodes(user, ids) : [];
            }
            catch (Exception ex)
            {
                _resolver.WarnRateLimited(
                    "listed-episodes:" + ex.GetType().FullName,
                    $"Could not look up the episodes of a list, so their names are hidden: {ex.Message}");
                return [];
            }
        }

        // The advanced-mode reveal for a library episode. Only an episode identified by
        // its own id gets here, so a shared number can't earn one.
        private SpoilerFieldStripFilter.CategoryReveal EpisodeReveal(GuardScope scope, EpisodeProgress episode)
            => SpoilerFieldStripFilter.RevealFor(
                _nextUnwatched.CategoryFor(scope.Config, scope.State, scope.UserId, episode.SeriesId, episode.Id, episode.Season, episode.Number, scope.Series),
                scope.Config);

        // The caller's library episodes and what they've played. Numbers aren't compared,
        // because the library and the outside source can order episodes differently: an
        // outside episode is matched by id or not at all. Empty after a failure, which
        // leaves everything stripped.
        private SeriesProgress LoadProgress(GuardScope scope, IReadOnlyList<Guid> seriesIds)
        {
            var progress = new SeriesProgress();
            if (seriesIds.Count == 0) return progress;
            try
            {
                var user = scope.Users.Get(scope.UserId);
                if (user == null) return progress;
                var episodes = _nextUnwatched.Reader.ReadEpisodesOf(user, seriesIds);
                var started = episodes.Where(episode => episode.Played).Select(episode => episode.SeasonId).OfType<Guid>().ToHashSet();
                var outside = _nextUnwatched.Reader.ReadProviderIds([.. episodes.Select(episode => episode.Id), .. started], ["tmdb", "tvdb"]);
                IEnumerable<string> Tokens(Guid id) => outside.TryGetValue(id, out var ids) ? ids.Select(pair => pair.Key + ":" + pair.Value) : [];
                // Of two episodes with one outside id the played one counts, so it is added last.
                foreach (var episode in episodes.OrderBy(episode => episode.Played)) progress.Add(episode, Tokens(episode.Id));
                foreach (var season in started) progress.StartedSeasons.UnionWith(Tokens(season));
            }
            catch (Exception ex)
            {
                _resolver.WarnRateLimited(
                    "seerr-redact-progress:" + ex.GetType().FullName,
                    $"Played-episode lookup failed: {ex.Message}");
                return new SeriesProgress();
            }

            return progress;
        }

        private static Policy BuildPolicy(GuardScope scope, bool isSeries)
        {
            var cfg = scope.Config;
            var prefs = scope.State.Prefs;
            var cast = SpoilerFieldStripFilter.ShouldStrip(cfg.SpoilerStripCast, prefs?.HideCast);
            return new Policy(
                Overview: SpoilerFieldStripFilter.ShouldStripOverview(isSeries, scope.State, cfg),
                SeasonOverview: SpoilerFieldStripFilter.ShouldStripOverview(false, scope.State, cfg),
                ReplaceTitle: SpoilerFieldStripFilter.ShouldStrip(cfg.SpoilerReplaceTitle, prefs?.ReplaceEpisodeTitles),
                Tags: SpoilerFieldStripFilter.ShouldStrip(cfg.SpoilerStripTags, prefs?.HideTags),
                Taglines: SpoilerFieldStripFilter.ShouldStrip(cfg.SpoilerStripTaglines, prefs?.HideTaglines),
                Ratings: SpoilerFieldStripFilter.ShouldStrip(cfg.SpoilerStripRatings, prefs?.HideRatings),
                Dates: SpoilerFieldStripFilter.ShouldStrip(cfg.SpoilerStripPremiereDate, prefs?.HideAirDate),
                Cast: cast,
                CastAll: cast && string.Equals(cfg.SpoilerStripCastMode, "All", StringComparison.OrdinalIgnoreCase),
                // Series art passes the image filter. Movie art follows these two settings.
                Poster: !isSeries && !cfg.SpoilerKeepMoviePosters,
                Backdrop: !isSeries && cfg.SpoilerBlurArtwork,
                SeasonPoster: SpoilerFieldStripFilter.ShouldStrip(!cfg.SpoilerKeepSeasonPosters, prefs?.HideSeasonPosters),
                EpisodeStill: SpoilerFieldStripFilter.ShouldStrip(!cfg.SpoilerKeepEpisodeThumbnails, prefs?.HideEpisodeThumbnails),
                Reviews: SpoilerFieldStripFilter.ShouldStrip(cfg.SpoilerStripReviews, prefs?.HideReviews),
                Placeholder: SpoilerFieldStripFilter.SanitizePlaceholder(cfg.SpoilerOverviewPlaceholder));
        }

        private bool RedactSeerrRoot(JsonNode? root, string path, GuardScope scope)
        {
            var title = SeerrTitle.Match(path);
            if (title.Success && root is JsonObject detail)
            {
                var isSeries = title.Groups[1].Value == "tv";
                var outside = detail["externalIds"] as JsonObject;
                var match = Match(scope, isSeries, title.Groups[2].Value, detail["mediaInfo"] as JsonObject, Scalar(outside?["tvdbId"]), Scalar(outside?["imdbId"]));
                if (match == null) return false;
                RedactDetail(scope, detail, BuildPolicy(scope, isSeries), SeerrKeys, isSeries, ProgressFor(scope, isSeries, match), match);
                if (isSeries) RedactDownloads(scope, detail["mediaInfo"] as JsonObject, match);
                return true;
            }

            var season = SeerrSeason.Match(path);
            if (season.Success && root is JsonObject seasonRoot)
            {
                var match = Match(scope, true, season.Groups[1].Value, null, null);
                if (match == null) return false;
                RedactSeasonDetail(scope, seasonRoot, BuildPolicy(scope, true), SeerrKeys, ParseNumber(season.Groups[2].Value), ProgressFor(scope, true, match));
                return true;
            }

            var ratings = SeerrRatings.Match(path);
            if (ratings.Success && root is JsonObject ratingsRoot)
            {
                var isSeries = ratings.Groups[3].Success;
                var id = isSeries ? ratings.Groups[4].Value : ratings.Groups[2].Value;
                if (!BuildPolicy(scope, isSeries).Ratings || Match(scope, isSeries, id, null, null) == null) return false;
                ratingsRoot.Clear();
                return true;
            }

            var lookup = SeerrSonarrLookup.Match(path);
            if (lookup.Success && root is JsonArray candidates)
            {
                var policy = BuildPolicy(scope, true);
                if (!policy.Overview || Match(scope, true, lookup.Groups[1].Value, null, null) == null) return false;
                foreach (var candidate in candidates)
                {
                    (candidate as JsonObject)?.Remove("overview");
                }

                return true;
            }

            if (root is not JsonObject list) return false;
            if (SeerrCollection.IsMatch(path)) return RedactList(list["parts"] as JsonArray, scope, false);
            if (SeerrPersonCredits.IsMatch(path))
            {
                // A person's cast rows name the part they played, which the discovery
                // role line shows ("as …"): a guarded title's goes, as on its details.
                var changed = RedactList(list["cast"] as JsonArray, scope, null, true);
                return RedactList(list["crew"] as JsonArray, scope, null) || changed;
            }

            // The title of a request or an issue comes as its media alone.
            var named = RedactMedia(scope, list["media"] as JsonObject);
            foreach (var row in (list["results"] as JsonArray ?? []).OfType<JsonObject>()) named |= RedactMedia(scope, row["media"] as JsonObject);
            return RedactList(list["results"] as JsonArray, scope, ListKind(path)) || named;
        }

        private bool RedactMedia(GuardScope scope, JsonObject? media)
            => media != null && Scalar(media["mediaType"]) == "tv" && Scalar(media["tmdbId"]) is { } tmdbId
                && Match(scope, true, tmdbId, media, null, Scalar(media["imdbId"])) is { } match
                && RedactDownloads(scope, media, match);

        // A release is named after what is in it, often with the episode's title, and Sonarr's own episode comes with it. One
        // of several episodes keeps its name once all of them are watched.
        private bool RedactDownloads(GuardScope scope, JsonObject? media, GuardMatch match)
        {
            var policy = BuildPolicy(scope, true);
            var downloads = new[] { "downloadStatus", "downloadStatus4k" }.SelectMany(name => media?[name] as JsonArray ?? []).OfType<JsonObject>().ToList();
            if (downloads.Count == 0 || !policy.ReplaceTitle) return false;
            var progress = LoadProgress(scope, match.ItemIds);
            bool Shows(JsonObject download) => progress.Find("tvdb:" + Scalar((download["episode"] as JsonObject)?["tvdbId"])) is { } episode
                && (episode.Played || EpisodeReveal(scope, episode).Title);
            foreach (var download in downloads.GroupBy(download => Scalar(download["title"])).Where(release => !release.All(Shows)).SelectMany(release => release).ToList())
            {
                download.Remove("title");
                if (download["episode"] is not JsonObject episode) continue;
                episode.Remove("title");
                episode.Remove("overview");
            }

            return true;
        }

        // Discover and similar responses can omit mediaType, but their path says.
        private static bool? ListKind(string path)
        {
            if (path.StartsWith("/api/v1/discover/movies", StringComparison.Ordinal)
                || path.StartsWith("/api/v1/movie/", StringComparison.Ordinal))
            {
                return false;
            }

            if (path.StartsWith("/api/v1/discover/tv", StringComparison.Ordinal)
                || path.StartsWith("/api/v1/tv/", StringComparison.Ordinal))
            {
                return true;
            }

            return null;
        }

        private bool RedactList(JsonArray? items, GuardScope scope, bool? listIsSeries, bool castCredits = false, Dialect? dialect = null)
        {
            if (items == null) return false;
            var keys = dialect ?? SeerrKeys;
            var changed = false;
            foreach (var node in items)
            {
                if (node is not JsonObject item) continue;
                var kind = Scalar(item[keys.MediaType]);
                // A person found by a search comes with the titles they are known for.
                if (item[keys.KnownFor] is JsonArray knownFor) changed |= RedactList(knownFor, scope, null, false, keys);
                bool isSeries;
                if (kind == "tv") isSeries = true;
                else if (kind == "movie") isSeries = false;
                else if (kind == null && listIsSeries.HasValue) isSeries = listIsSeries.Value;
                else continue;

                var tmdbId = Scalar(item["id"]);
                var media = item["mediaInfo"] as JsonObject;
                if (tmdbId == null || Match(scope, isSeries, tmdbId, media, null) is not { } match) continue;
                var policy = BuildPolicy(scope, isSeries);
                // Top Rated sorts on the client, where a missing score would sink the title.
                if (policy.Ratings && item[keys.VoteAverage] is { } score) item["jeSortRating"] = score.DeepClone();
                // So does Most votes, on the vote count.
                if (policy.Ratings && item[keys.VoteCount] is { } votes) item["jeSortVotes"] = votes.DeepClone();
                RedactTitleFields(item, policy, keys);
                if (isSeries) RedactDownloads(scope, media, match);
                if (castCredits && policy.Auxiliary) item.Remove("character");
                changed = true;
            }

            return changed;
        }

        private bool RedactTmdbRoot(JsonObject root, string path, GuardScope scope)
        {
            var title = TmdbTitle.Match(path);
            if (title.Success)
            {
                var isSeries = title.Groups[1].Value == "tv";
                // Asked for along with the title (append_to_response).
                var without = root.ContainsKey("reviews") && HidesReviews(scope, isSeries, title.Groups[2].Value) && root.Remove("reviews");
                var match = Match(scope, isSeries, title.Groups[2].Value, null, null);
                if (match == null) return without;
                RedactDetail(scope, root, BuildPolicy(scope, isSeries), TmdbKeys, isSeries, ProgressFor(scope, isSeries, match), match);
                return true;
            }

            var season = TmdbSeason.Match(path);
            if (season.Success)
            {
                var match = Match(scope, true, season.Groups[1].Value, null, null);
                if (match == null) return false;
                RedactSeasonDetail(scope, root, BuildPolicy(scope, true), TmdbKeys, ParseNumber(season.Groups[2].Value), ProgressFor(scope, true, match));
                return true;
            }

            var episode = TmdbEpisode.Match(path);
            if (episode.Success)
            {
                var match = Match(scope, true, episode.Groups[1].Value, null, null);
                if (match == null) return false;
                return RedactUnplayedEpisode(scope, root, BuildPolicy(scope, true), TmdbKeys, ProgressFor(scope, true, match));
            }

            var releases = TmdbReleaseDates.Match(path);
            if (releases.Success)
            {
                if (!BuildPolicy(scope, false).Dates || Match(scope, false, releases.Groups[1].Value, null, null) == null) return false;
                root["results"] = new JsonArray();
                return true;
            }

            var reviews = TmdbReviews.Match(path);
            if (reviews.Success)
            {
                if (!HidesReviews(scope, reviews.Groups[1].Value == "tv", reviews.Groups[2].Value)) return false;
                root["results"] = new JsonArray();
                return true;
            }

            return path == "search/person" && RedactList(root["results"] as JsonArray, scope, null, false, TmdbKeys);
        }

        // What a card shows: lists keep their dates, which only ever appear as a year
        // and which sorting reads, as ProductionYear stays on a stripped item.
        private static void RedactTitleFields(JsonObject title, Policy policy, Dialect keys)
        {
            if (policy.Overview && !string.IsNullOrEmpty(Scalar(title["overview"])))
            {
                title["overview"] = policy.Placeholder;
            }

            if (policy.Ratings)
            {
                title.Remove(keys.VoteAverage);
                title.Remove(keys.VoteCount);
            }

            if (policy.Poster) title.Remove(keys.Poster);
            if (policy.Backdrop) title.Remove(keys.Backdrop);
        }

        private SeriesProgress ProgressFor(GuardScope scope, bool isSeries, GuardMatch match)
            => isSeries ? LoadProgress(scope, match.ItemIds) : new SeriesProgress();

        // Applies a series' policy to one outside episode, identified by its own TMDB id,
        // unless that episode is one this caller has played.
        private bool RedactUnplayedEpisode(GuardScope scope, JsonObject episode, Policy policy, Dialect keys, SeriesProgress progress)
        {
            var id = Scalar(episode["id"]);
            var library = progress.Find(id == null ? null : "tmdb:" + id);
            if (library is { Played: true }) return false;
            var reveal = library == null ? SpoilerFieldStripFilter.CategoryReveal.None : EpisodeReveal(scope, library);
            RedactEpisode(episode, policy, keys, reveal);
            return true;
        }

        private void RedactDetail(
            GuardScope scope,
            JsonObject detail,
            Policy policy,
            Dialect keys,
            bool isSeries,
            SeriesProgress progress,
            GuardMatch match)
        {
            RedactTitleFields(detail, policy, keys);
            detail["jeSpoilerGuard"] = true;
            if (match.Inherited) detail["jeSpoilerGuardInherited"] = true;
            if (match.ItemIds.Count > 0)
            {
                // Follow-ups echo these, and the Seerr toggle switches the guard off through them.
                var items = new JsonArray();
                foreach (var id in match.ItemIds) items.Add(id.ToString("N"));
                detail["jeSpoilerGuardItems"] = items;
            }

            if (policy.Taglines) detail.Remove("tagline");
            if (policy.Tags) RedactKeywords(detail);

            if (policy.Auxiliary)
            {
                detail.Remove(keys.Videos);
            }

            // A date opt-out keeps these two, because the date chip reads them, without
            // their text. They are episodes, so episode policy applies, not the series'.
            foreach (var key in new[] { keys.LastEpisode, keys.NextEpisode })
            {
                if (detail[key] is not JsonObject episode) continue;
                if (RedactUnplayedEpisode(scope, episode, policy, keys, progress) && policy.Dates) detail.Remove(key);
            }

            if (policy.Dates) RedactDates(detail, keys, isSeries);
            RedactCredits(detail, policy);

            if (detail["seasons"] is JsonArray seasons)
            {
                foreach (var node in seasons)
                {
                    if (node is not JsonObject season) continue;
                    RedactSeasonDetail(scope, season, policy, keys, ParseNumber(Scalar(season[keys.SeasonNumber])), progress);
                }
            }
        }

        // Request override rules match on keywords, and they treat a missing list and
        // an empty one differently, so the client keeps them out of sight of anything
        // that renders. TMDB's shape has no such reader.
        private static void RedactKeywords(JsonObject detail)
        {
            if (detail["keywords"] is JsonArray keywords)
            {
                detail.Remove("keywords");
                detail["jeRuleKeywords"] = keywords;
            }
            else
            {
                detail.Remove("keywords");
            }
        }

        // The year stays visible, as ProductionYear does on a stripped item.
        private static void RemoveDateKeepingYear(JsonObject node, string key)
        {
            if (Scalar(node[key]) is { Length: >= 4 } date) node["jeYear"] = date.Substring(0, 4);
            node.Remove(key);
        }

        private static void RedactDates(JsonObject detail, Dialect keys, bool isSeries)
        {
            var date = Scalar(detail[isSeries ? keys.FirstAirDate : keys.ReleaseDate]);
            if (date is { Length: >= 4 }) detail["jeYear"] = date.Substring(0, 4);
            detail.Remove(keys.ReleaseDate);
            detail.Remove(keys.FirstAirDate);
            detail.Remove(keys.LastAirDate);

            // Certifications sit beside these dates and the age badge reads them.
            if (detail["releases"] is JsonObject releases && releases["results"] is JsonArray results)
            {
                foreach (var region in results)
                {
                    if ((region as JsonObject)?["release_dates"] is not JsonArray dates) continue;
                    foreach (var entry in dates)
                    {
                        (entry as JsonObject)?.Remove("release_date");
                    }
                }
            }
        }

        private static void RedactCredits(JsonObject detail, Policy policy)
        {
            if (policy.CastAll)
            {
                detail.Remove("createdBy");
                detail.Remove("created_by");
            }

            if (detail["credits"] is not JsonObject credits) return;
            if (policy.CastAll)
            {
                credits.Remove("cast");
                credits.Remove("crew");
                return;
            }

            if (policy.Auxiliary && credits["cast"] is JsonArray cast)
            {
                foreach (var person in cast)
                {
                    (person as JsonObject)?.Remove("character");
                }
            }
        }

        // Season 0 and season 1 stay as the way in, and so does a season this caller has
        // started, as in StripItem's Season arm. That's matched on the season's own ids,
        // because the same number can be a different season elsewhere. A season's own
        // response also has its TVDB id, which is all some libraries hold, so it can come
        // back whole when the list on the title's details can't say. A season without a readable number is
        // neither season 0 nor season 1.
        private static void RedactSeason(JsonObject season, Policy policy, Dialect keys, int? number, SeriesProgress progress)
        {
            if (SpoilerUserResolver.SeasonAlwaysShows(number)) return;
            if (!HasForeignIds(season))
            {
                if (Scalar(season["id"]) is { } id && progress.StartedSeasons.Contains("tmdb:" + id)) return;
                if (Scalar((season["externalIds"] as JsonObject)?["tvdbId"]) is { } tvdb && progress.StartedSeasons.Contains("tvdb:" + tvdb)) return;
            }

            if (policy.SeasonOverview) season.Remove("overview");
            if (policy.ReplaceTitle) season["name"] = HiddenSeasonName(number, policy);
            if (policy.Dates) RemoveDateKeepingYear(season, keys.AirDate);
            if (policy.SeasonPoster) season.Remove(keys.Poster);
        }

        private static string HiddenSeasonName(int? number, Policy policy) => number is { } n ? $"Season {n}" : policy.Placeholder;

        // Seerr's TVDB mode fills these fields differently: a season's id is a TVDB id or the
        // series', externalIds holds the series', and its episodes have TVDB ids, so none of
        // them can be read as that item's own id. It gives seasons a bare number or no name
        // at all, which is how to tell. They have only a date to keep, and the year stays.
        private static bool HasForeignIds(JsonObject season)
            => Scalar(season["name"]) is { } name && (name.Length == 0 || int.TryParse(name, out _));

        private void RedactSeasonDetail(GuardScope scope, JsonObject season, Policy policy, Dialect keys, int? number, SeriesProgress progress)
        {
            // Read first: this season's name is about to change.
            var episodeProgress = HasForeignIds(season) ? new SeriesProgress() : progress;
            RedactSeason(season, policy, keys, number, progress);
            if (season["episodes"] is not JsonArray episodes) return;
            foreach (var episode in episodes)
            {
                if (episode is JsonObject item) RedactUnplayedEpisode(scope, item, policy, keys, episodeProgress);
            }
        }

        private static void RedactEpisode(JsonObject episode, Policy policy, Dialect keys, SpoilerFieldStripFilter.CategoryReveal reveal)
        {
            if (policy.ReplaceTitle && !reveal.Title)
            {
                var number = Scalar(episode[keys.EpisodeNumber]);
                if (number != null) episode["name"] = $"Episode {number}";
                else episode.Remove("name");
            }

            if (policy.SeasonOverview && !reveal.Overview) episode.Remove("overview");
            if (policy.Dates) RemoveDateKeepingYear(episode, keys.AirDate);
            if (policy.Ratings && !reveal.Ratings)
            {
                episode.Remove(keys.VoteAverage);
                episode.Remove(keys.VoteCount);
            }

            // As in ApplyStripping: the cast setting decides who is listed, and title
            // protection only clears the names of the characters they play.
            var titleBearing = policy.ReplaceTitle && !reveal.Title;
            if (policy.Cast)
            {
                episode.Remove(keys.GuestStars);
            }
            else if (titleBearing && episode[keys.GuestStars] is JsonArray guests)
            {
                foreach (var guest in guests)
                {
                    (guest as JsonObject)?.Remove("character");
                }
            }

            if (policy.CastAll) episode.Remove("crew");
            if (policy.EpisodeStill) episode.Remove(keys.Still);
        }

        // Null for what is no number: none at all, one too large, or digits other than 0 to 9, which a path pattern lets through.
        private static int? ParseNumber(string? digits)
            => int.TryParse(digits, System.Globalization.CultureInfo.InvariantCulture, out var number) ? number : null;

        // Seerr sends ids as numbers in some shapes and strings in others.
        private static string? Scalar(JsonNode? node)
        {
            if (node is not JsonValue value) return null;
            if (value.TryGetValue<string>(out var text)) return text;
            return value.TryGetValue<long>(out var number)
                ? number.ToString(System.Globalization.CultureInfo.InvariantCulture)
                : null;
        }
    }
}
