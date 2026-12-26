using System;
using System.Collections.Generic;
using System.Linq;

namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity
{
    /// <summary>
    /// Reads a setting that names Jellyfin users: their ids separated by commas or line breaks, with or without
    /// dashes, in any case.
    /// </summary>
    public static class UserIdList
    {
        private static readonly char[] Separators = [',', '\r', '\n'];

        /// <summary>The ids a list names, without dashes (the "N" format); compared ignoring case.</summary>
        /// <param name="list">The stored setting.</param>
        /// <returns>The ids; empty for an empty setting.</returns>
        public static HashSet<string> Parse(string? list)
            => (list ?? string.Empty)
                .Split(Separators, StringSplitOptions.RemoveEmptyEntries)
                .Select(id => id.Trim().Replace("-", string.Empty, StringComparison.Ordinal))
                .Where(id => id.Length > 0)
                .ToHashSet(StringComparer.OrdinalIgnoreCase);

        /// <summary>Whether a list names a user. The empty id (an API key, or nobody) is never named.</summary>
        /// <param name="list">The stored setting.</param>
        /// <param name="userId">The user.</param>
        /// <returns>True when the user is on the list.</returns>
        public static bool Contains(string? list, Guid userId)
            => userId != Guid.Empty && Parse(list).Contains(userId.ToString("N"));
    }
}
