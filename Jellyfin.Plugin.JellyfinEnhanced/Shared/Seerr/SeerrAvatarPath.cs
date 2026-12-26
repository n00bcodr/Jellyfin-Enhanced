using System;
using System.Linq;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    /// <summary>
    /// Which pictures of Seerr users the plugin shows: Seerr's own picture paths, fetched through <c>proxy/avatar</c>.
    /// One on another host would tell that host who looks at the page. The browser has the same rule
    /// (<c>avatarSource</c> in client/src/features/shared/url-domain.ts).
    /// </summary>
    internal static class SeerrAvatarPath
    {
        private static readonly string[] Prefixes = ["/avatar/", "/avatarproxy/", "/api/v1/avatar/"];

        /// <summary>The path to ask Seerr for, without query and fragment.</summary>
        /// <param name="avatar">The user's <c>avatar</c> as Seerr gives it.</param>
        /// <returns>The path, or null when it is not one of Seerr's picture paths or could lead to another one.</returns>
        internal static string? Of(string? avatar)
        {
            if (string.IsNullOrEmpty(avatar)) return null;
            var end = avatar.IndexOfAny(['?', '#']);
            var path = end < 0 ? avatar : avatar[..end];
            if (!Prefixes.Any(prefix => path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))) return null;

            // Checked as the last server in the chain may read it: .NET itself turns %2e%2e into "..". What is still
            // encoded after one decoding is encoded twice, and an encoded slash moves the borders between the parts.
            var decoded = Uri.UnescapeDataString(path);
            return decoded.Contains("..", StringComparison.Ordinal)
                || decoded.Contains("://", StringComparison.Ordinal)
                || decoded.IndexOfAny(['\\', '@', '%']) >= 0
                || decoded.Any(char.IsControl)
                || decoded.Count(c => c == '/') != path.Count(c => c == '/')
                    ? null
                    : path;
        }
    }
}
