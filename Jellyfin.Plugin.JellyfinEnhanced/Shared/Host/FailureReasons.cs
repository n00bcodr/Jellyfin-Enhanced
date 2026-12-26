using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Nodes;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Host
{
    /// <summary>
    /// Who is told why another program (Sonarr, Radarr, Shoko, Reclaimerr) failed: administrators, and everybody while Dev
    /// Mode is on. Anyone else gets a <c>code</c> the page has a sentence for. The server log has the reason in any case.
    /// What an administrator has called a service is not a reason: Dev Mode tells it nobody who may not read it elsewhere.
    /// </summary>
    internal static class FailureReasons
    {
        /// <summary>What stands in a list's <c>errors</c> for all its technical entries. It names no program and no reason.</summary>
        internal static object Untold { get; } = new
        {
            reason = "something could not be read; an administrator can see why",
            code = "sources_unavailable",
        };

        /// <summary>Whether this caller may read technical reasons.</summary>
        /// <param name="administrator">Whether the caller is an administrator.</param>
        /// <param name="config">The configuration, for Dev Mode.</param>
        internal static bool ShownTo(bool administrator, PluginConfiguration? config) => administrator || config?.DevMode == true;

        /// <summary>A list's <c>errors</c> as this caller may read them. The list given is everybody's and stays as it is.</summary>
        /// <param name="errors">One entry for each program that failed.</param>
        /// <param name="administrator">Whether the caller is an administrator.</param>
        /// <param name="readsNames">Whether the caller may read what the services are called (<see cref="Arr.ArrServiceNames"/>).</param>
        /// <param name="config">The configuration, for Dev Mode.</param>
        internal static IReadOnlyList<object> For(IReadOnlyList<object> errors, bool administrator, bool readsNames, PluginConfiguration? config)
        {
            if (errors.Count == 0) return errors;
            if (!ShownTo(administrator, config)) return [Untold];
            return readsNames ? errors : errors.Select(WithoutName).ToList();
        }

        // The kind ("Radarr") in the place of the name. The reasons are JE's own words and carry neither name nor address.
        private static object WithoutName(object error)
        {
            var copy = JsonSerializer.SerializeToNode(error, error.GetType())!.AsObject();
            copy["instanceName"] = copy["source"]?.DeepClone();
            return copy;
        }
    }
}
