using System;
using System.Collections.Generic;
using System.Linq;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    // The rules every surface asks: which guarded title an item belongs to, and whether that title still hides it.
    // The field filter, the image filter, the tag stripper and the Seerr redactor each find the item, the user and
    // the watched mark their own way (a DTO's flag, a bulk query, a short cache), and each decides what it hides.
    // What counts as guarded, as always shown and as unknown is decided here. Unknown stays hidden.
    public sealed partial class SpoilerUserResolver
    {
        /// <summary>Whether nothing in the library can be guarded for the user, so nobody needs to look at its items.</summary>
        /// <param name="userState">The user's Spoiler Guard state.</param>
        /// <returns>True when there is no guard, and none that is still to come.</returns>
        public static bool GuardsNothing(UserSpoilerBlur userState)
            => userState.Series.Count == 0 && userState.Movies.Count == 0 && userState.Collections.Count == 0
                && userState.Arriving?.MayGuardAny != true;

        /// <summary>Whether any series can be guarded for the user, as in <see cref="GuardsNothing"/>.</summary>
        /// <param name="userState">The user's Spoiler Guard state.</param>
        /// <returns>False when none is.</returns>
        public static bool MayGuardSeries(UserSpoilerBlur userState)
            => userState.Series.Count > 0 || userState.Arriving?.MayGuard(series: true) == true;

        /// <summary>Whether the user guards the series itself, or it is so new that nobody can say yet (<see cref="ArrivingTitles"/>).</summary>
        /// <param name="userState">The user's Spoiler Guard state.</param>
        /// <param name="seriesId">The series.</param>
        /// <returns>True when it is guarded.</returns>
        public static bool GuardsSeries(UserSpoilerBlur userState, Guid seriesId)
            => userState.Series.ContainsKey(seriesId.ToString("N")) || userState.Arriving?.Guards(seriesId, series: true) == true;

        /// <summary><see cref="GuardsSeries(UserSpoilerBlur, Guid)"/>, for a caller that has the id as text.</summary>
        /// <param name="userState">The user's Spoiler Guard state.</param>
        /// <param name="seriesKey">The series, in N format.</param>
        /// <returns>True when it is guarded.</returns>
        public static bool GuardsSeries(UserSpoilerBlur userState, string seriesKey)
            => userState.Series.ContainsKey(seriesKey) || (userState.Arriving is { } arriving && arriving.MayGuard(series: true) && Guid.TryParse(seriesKey, out var id) && arriving.Guards(id, series: true));

        /// <summary>
        /// Whether a library item belongs to a title the user guards, watched or not: a series by itself, a season or an
        /// episode by its series, a movie by itself, its other versions or a collection. Nothing else does by itself: a
        /// further file and an extra answer as their title (<see cref="StackedParts.TitleOf"/>).
        /// </summary>
        /// <param name="userState">The user's Spoiler Guard state.</param>
        /// <param name="item">The item.</param>
        /// <param name="batch">The request's collection lookups, for a caller with many movies.</param>
        /// <returns>True when it is guarded, or when that could not be found out.</returns>
        public bool IsGuarded(UserSpoilerBlur userState, BaseItem item, MovieScopeBatch? batch = null) => item switch
        {
            Series => GuardsSeries(userState, item.Id),
            Season or Episode => GuardsSeriesOf(userState, item),
            Movie => IsMovieInSpoilerScope(userState, item.Id, batch),
            _ => false,
        };

        /// <summary>
        /// The series an item belongs to: the one it carries, else the nearest above it in the library. An extra never
        /// carries one, and Jellyfin lists a new episode or season for the seconds until it has read it in without one.
        /// </summary>
        /// <param name="item">The item.</param>
        /// <returns>The series' id; empty when there is none. A lookup that fails throws.</returns>
        public Guid SeriesOf(BaseItem item)
        {
            if (item is IHasSeries { SeriesId: var own } && own != Guid.Empty) return own;

            var parentId = item.ParentId;
            for (var hops = 0; parentId != Guid.Empty && hops < 4; hops++)
            {
                if (_libraryManager.GetItemById(parentId) is not { } above) break;
                if (above is Series) return above.Id;
                parentId = above.ParentId;
            }

            return Guid.Empty;
        }

        /// <summary>Whether the user guards the series of an episode or a season known by its id only (<see cref="SeriesOf"/>).</summary>
        /// <param name="userState">The user's Spoiler Guard state.</param>
        /// <param name="itemId">The episode or season.</param>
        /// <returns>True when it is guarded, or when that could not be found out.</returns>
        public bool GuardsSeriesOf(UserSpoilerBlur userState, Guid itemId)
            => MayGuardSeries(userState) && GuardedOrUnknown(itemId, () => _libraryManager.GetItemById(itemId) is { } item && GuardsSeries(userState, SeriesOf(item)));

        /// <summary><see cref="GuardsSeriesOf(UserSpoilerBlur, Guid)"/>, for a caller that goes on to ask about the series.</summary>
        /// <param name="userState">The user's Spoiler Guard state.</param>
        /// <param name="itemId">The episode or season.</param>
        /// <param name="seriesId">Its series; null when it has none or that could not be found out.</param>
        /// <returns>True when it is guarded, or when that could not be found out.</returns>
        public bool GuardsSeriesOf(UserSpoilerBlur userState, Guid itemId, out Guid? seriesId)
        {
            Guid? found = null;
            var guarded = MayGuardSeries(userState) && GuardedOrUnknown(itemId, () =>
            {
                if (_libraryManager.GetItemById(itemId) is not { } item || SeriesOf(item) is var series && series == Guid.Empty) return false;
                found = series;
                return GuardsSeries(userState, series);
            });
            seriesId = found;
            return guarded;
        }

        private bool GuardsSeriesOf(UserSpoilerBlur userState, BaseItem item)
            => MayGuardSeries(userState) && GuardedOrUnknown(item.Id, () => GuardsSeries(userState, SeriesOf(item)));

        private bool GuardedOrUnknown(Guid itemId, Func<bool> ask)
        {
            try
            {
                return ask();
            }
            catch (Exception ex)
            {
                WarnRateLimited("series-of:" + ex.GetType().FullName, $"Spoiler Guard: could not look up which series {itemId} belongs to, so it counts as guarded. {ex.Message}");
                return true;
            }
        }

        /// <summary>Whether a season of a guarded series shows without being started: season 1 and the specials are the way in.</summary>
        /// <param name="number">The season's number; one without a number could be any season, so it does not.</param>
        /// <returns>True when it always shows.</returns>
        public static bool SeasonAlwaysShows(int? number) => number <= 1;

        /// <summary>Whether something was watched, for a caller that hides what it cannot tell.</summary>
        /// <param name="surface">Who asks, for the log.</param>
        /// <param name="itemId">The item, for the log.</param>
        /// <param name="ask">The question.</param>
        /// <returns>The answer; false when asking failed.</returns>
        public bool KnownWatched(string surface, Guid itemId, Func<bool> ask)
        {
            try
            {
                return ask();
            }
            catch (Exception ex)
            {
                WarnRateLimited("watched:" + surface + ":" + ex.GetType().FullName, $"Spoiler Guard {surface}: could not tell whether {itemId} was watched, so it counts as unwatched. {ex.Message}");
                return false;
            }
        }

        /// <summary>
        /// Whether the user has watched the title. A film is watched in any of its versions: Jellyfin shares the mark
        /// only among those that exist when it is set, so a file added later has none of its own. Only versions Jellyfin
        /// shares the mark with count: taking it back on one takes it back on those, and hides the film again.
        /// </summary>
        /// <param name="userData">Jellyfin's watched state.</param>
        /// <param name="user">The user.</param>
        /// <param name="item">A film, one of its versions, or an episode.</param>
        /// <returns>True when they have. A lookup of the item's own mark that fails throws.</returns>
        public bool HasPlayed(IUserDataManager userData, User user, BaseItem item)
            => userData.GetUserData(user, item)?.Played == true || (item is Movie && HasPlayedAnotherVersion(userData, user, item.Id));

        /// <summary>Whether the user has watched another version of the film; false when that is unknown.</summary>
        /// <param name="userData">Jellyfin's watched state.</param>
        /// <param name="user">The user.</param>
        /// <param name="movieId">A version of the film.</param>
        /// <returns>True when they have.</returns>
        public bool HasPlayedAnotherVersion(IUserDataManager userData, User user, Guid movieId)
        {
            try
            {
                foreach (var version in _versions.SharingWatchedMark(movieId))
                {
                    if (_libraryManager.GetItemById(version) is { } other && userData.GetUserData(user, other)?.Played == true) return true;
                }
            }
            catch (Exception ex)
            {
                WarnRateLimited("movie-version-played:" + ex.GetType().FullName, $"Spoiler Guard: could not tell whether another version of movie {movieId} was watched, so it counts as unwatched. {ex.Message}");
            }

            return false;
        }

        /// <summary>The other versions whose watched mark counts for a movie too, as in <see cref="HasPlayed"/>.</summary>
        /// <param name="movieId">A version of the film.</param>
        /// <returns>Their ids; empty when there are none or they could not be read.</returns>
        public IReadOnlyList<Guid> VersionsSharingWatchedMark(Guid movieId) => _versions.SharingWatchedMark(movieId);
    }
}
