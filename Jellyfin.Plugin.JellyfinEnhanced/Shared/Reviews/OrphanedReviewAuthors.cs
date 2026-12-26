using System;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Reviews
{
    /// <summary>
    /// Review authors who no longer exist and are already in the log. Every page load of every non-admin meets their
    /// reviews again, and each log line is a file write, so each author is reported once until the server restarts.
    /// </summary>
    internal static class OrphanedReviewAuthors
    {
        private static readonly BoundedMap<string, bool> _reported = new(4096, comparer: StringComparer.OrdinalIgnoreCase);

        /// <summary>True the first time <paramref name="userId"/> is seen.</summary>
        public static bool FirstReport(string? userId) => _reported.TryAdd(userId ?? string.Empty, true);
    }
}
