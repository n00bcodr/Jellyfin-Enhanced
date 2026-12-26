using System;
using System.Threading.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    /// <summary>
    /// What a user has left of their Seerr quota, as it was answered to them. Working it out can take Seerr dozens of
    /// questions, and it is shown on every request dialog: it is kept for a minute, and forgotten with everything else about
    /// requests as soon as JE sends Seerr one.
    /// </summary>
    internal static class SeerrQuotas
    {
        /// <summary>How long a quota is given again: a request made in Seerr itself is missing from it for no longer.</summary>
        internal static readonly TimeSpan KeptFor = TimeSpan.FromMinutes(1);

        private static readonly Arr.SharedRead<string> Kept = new(512);

        /// <summary>Names the quota of one Jellyfin user with one Seerr account.</summary>
        internal static string KeyOf(Configuration.PluginConfiguration? config, string jellyfinUserId, string? seerrUserId)
            => $"{SeerrCaches.SourceOf(config?.JellyseerrUrls, config?.JellyseerrApiKey)}:{jellyfinUserId}:{seerrUserId}";

        /// <summary>The answer of the last minute, or null.</summary>
        internal static string? Last(string key) => Kept.Last(key, KeptFor);

        /// <summary>Works a quota out and keeps it, unless requests were forgotten meanwhile.</summary>
        /// <param name="key">Whose it is.</param>
        /// <param name="read">Works it out; null when Seerr did not say.</param>
        /// <returns>What <paramref name="read"/> gave.</returns>
        internal static Task<string?> ReadAsync(string key, Func<Task<string?>> read) => Kept.ReadAloneAsync(key, read);

        /// <summary>Forgets every quota.</summary>
        internal static void Forget() => Kept.Clear();
    }
}
