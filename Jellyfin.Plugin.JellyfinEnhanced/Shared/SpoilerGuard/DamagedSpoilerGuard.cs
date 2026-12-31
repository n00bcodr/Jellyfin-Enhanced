using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Newtonsoft.Json.Linq;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    /// <summary>
    /// What a damaged spoilerblur.json still guards, for its owner to go on with. Until they ask for that, everything is guarded
    /// (<see cref="SpoilerUserResolver"/>).
    /// </summary>
    internal static class DamagedSpoilerGuard
    {
        /// <param name="file">The damaged file.</param>
        /// <returns>Every title it still names; of the owner's wishes, the stricter one where it cannot be read.</returns>
        internal static UserSpoilerBlur Read(DamagedDocument file)
        {
            // A wish that cannot be read is none: what the administrator hides is hidden.
            var state = new UserSpoilerBlur { Prefs = file.Part<SpoilerBlurUserPrefs>("Prefs") };
            // Of this one alone "none" shows more, as the administrator's reveals count then.
            if (!file.IsWhole || file.Stated("Prefs", nameof(SpoilerBlurUserPrefs.UseAdvancedCategories)) is { Type: not JTokenType.Null }) state.Prefs.UseAdvancedCategories ??= false;

            file.Fill("Series", state.Series);
            file.Fill("Movies", state.Movies);
            file.Fill("Collections", state.Collections);
            file.Fill("PendingTmdb", state.PendingTmdb);
            foreach (var (key, entry) in state.Series) if (string.IsNullOrWhiteSpace(entry.SeriesId)) entry.SeriesId = key;
            foreach (var (key, entry) in state.Movies) if (string.IsNullOrWhiteSpace(entry.MovieId)) entry.MovieId = key;
            foreach (var (key, entry) in state.Collections) if (string.IsNullOrWhiteSpace(entry.CollectionId)) entry.CollectionId = key;
            return state;
        }
    }
}
