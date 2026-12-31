using System.Diagnostics.CodeAnalysis;
using System.Globalization;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Tmdb
{
    /// <summary>
    /// The one rule for a TMDB id that comes as text: from a library item's provider ids, which anyone can edit, from a
    /// list or from a route.
    /// </summary>
    public static class TmdbId
    {
        /// <summary>
        /// Whether the text is a TMDB id as TMDB writes it: a positive number in ASCII digits, without a sign, a space or
        /// a leading zero, that fits the 32 bits TMDB's ids have.
        /// </summary>
        public static bool IsUsable([NotNullWhen(true)] string? id)
            => int.TryParse(id, NumberStyles.None, CultureInfo.InvariantCulture, out var number) && number > 0 && id[0] != '0'
                // The parser lets null characters follow the number.
                && id[^1] != '\0';
    }
}
