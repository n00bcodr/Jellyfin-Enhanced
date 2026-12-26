using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    /// <summary>
    /// The entries behind one film's guard. A film with several versions has one for each, so the guard stands when
    /// Jellyfin removes the version it was switched on from; they come and go together, and count as one film.
    /// </summary>
    internal static class MovieGuardEntries
    {
        /// <summary>Whether any of the film's versions has an entry.</summary>
        public static bool HasAny(UserSpoilerBlur state, IReadOnlyList<Guid> versions)
            => versions.Any(version => state.Movies.ContainsKey(version.ToString("N")));

        /// <summary>Adds an entry for each version that has none; an existing one keeps its name and date.</summary>
        /// <returns>How many were added.</returns>
        public static int Add(UserSpoilerBlur state, IReadOnlyList<Guid> versions, string? name, string? enabledAt = null)
        {
            var added = 0;
            enabledAt ??= DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture);
            foreach (var key in versions.Select(version => version.ToString("N")))
            {
                if (state.Movies.TryAdd(key, new SpoilerBlurMovieEntry { MovieId = key, MovieName = name ?? string.Empty, EnabledAt = enabledAt })) added++;
            }

            return added;
        }

        /// <summary>
        /// Removes the entry of every version, and of a version whose file has gone: were it to return, its entry would switch
        /// the guard on again. Such a one was stored together with an entry removed here, so it has the same name and time.
        /// </summary>
        /// <param name="state">The user's guards.</param>
        /// <param name="versions">The film's versions in the library.</param>
        /// <param name="exists">Whether the library still has a movie; true when that is unknown.</param>
        /// <returns>The keys that had one.</returns>
        public static List<string> Remove(UserSpoilerBlur state, IReadOnlyList<Guid> versions, Func<Guid, bool> exists)
        {
            var removed = new List<string>();
            var stored = new HashSet<(string Name, string EnabledAt)>();
            foreach (var key in versions.Select(version => version.ToString("N")))
            {
                if (!state.Movies.Remove(key, out var entry)) continue;
                removed.Add(key);
                if (!string.IsNullOrEmpty(entry?.MovieName) && !string.IsNullOrEmpty(entry.EnabledAt)) stored.Add((entry.MovieName, entry.EnabledAt));
            }

            if (stored.Count == 0) return removed;
            foreach (var (key, entry) in state.Movies.ToList())
            {
                if (entry == null || !stored.Contains((entry.MovieName, entry.EnabledAt)) || !Guid.TryParse(key, out var id) || exists(id)) continue;
                state.Movies.Remove(key);
                removed.Add(key);
            }

            return removed;
        }
    }
}
