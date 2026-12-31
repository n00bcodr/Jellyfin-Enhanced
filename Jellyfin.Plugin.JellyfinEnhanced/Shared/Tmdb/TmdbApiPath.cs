using System;
using System.Linq;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Tmdb
{
    /// <summary>
    /// The one rule for a TMDB v3 path that comes from a caller: segments of ASCII letters, digits, '_' and '-'.
    /// Anything else (a dot segment, an empty one, an encoded or literal '?', '#' or '\') could reach another API
    /// version, carry a query past the checks on the query, or be cached as something it is not.
    /// </summary>
    public static class TmdbApiPath
    {
        /// <summary>Whether a decoded path without leading slash (<c>movie/603/watch/providers</c>) is plain.</summary>
        public static bool IsPlain(string? apiPath)
            => !string.IsNullOrEmpty(apiPath) && apiPath.Split('/').All(IsPlainSegment);

        /// <summary>Whether one path segment is plain. An empty one is not.</summary>
        public static bool IsPlainSegment(string segment)
            => segment.Length > 0 && segment.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-');
    }
}
