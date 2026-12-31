using System.Collections.Generic;
using System.Linq;
using Jellyfin.Data;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr
{
    /// <summary>
    /// Who reads what an administrator has called the Sonarr and Radarr services. One is often named after who may see what
    /// it holds ("Radarr for adults"), and nothing in its answers says for certain whose library its folder is: every
    /// container has paths of its own, and a title in two services is found open for both. So only somebody from whom
    /// nothing is kept reads which of several services a row comes from. The others read "Sonarr" or "Radarr".
    /// </summary>
    internal static class ArrServiceNames
    {
        /// <summary>Whether this caller reads the names: an administrator, or an account from which Jellyfin keeps nothing.</summary>
        /// <param name="administrator">Whether the caller is an administrator (an API key is one, without a user).</param>
        /// <param name="user">The caller; null when the account cannot be read, which counts as limited.</param>
        internal static bool ToldTo(bool administrator, JUser? user) => administrator || user?.HasContentRestrictions() == false;

        /// <summary>The kinds with several services. One alone has nothing to be told apart from: its name stays for everybody.</summary>
        /// <param name="config">The services of now.</param>
        /// <param name="rows">The kind of service each row comes from ("Sonarr", "Radarr") and its place among its kind. Rows can
        /// be a minute old, and from a service that was removed since.</param>
        internal static HashSet<string> KindsWithSeveral(PluginConfiguration config, IEnumerable<(string Kind, int Position)> rows)
        {
            var kinds = rows.Where(row => row.Position > 0).Select(row => row.Kind).ToHashSet();
            if (config.GetEnabledSonarrInstances().Count > 1) kinds.Add(nameof(ArrType.Sonarr));
            if (config.GetEnabledRadarrInstances().Count > 1) kinds.Add(nameof(ArrType.Radarr));
            return kinds;
        }
    }
}
