using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.PublicApi;

/// <summary>
/// The Arr Search feature's surface for other features (artifacts/restructure-plan/backend.md §7.7). Another feature
/// may reference this namespace and nothing else in Features.ArrSearch (FeatureBoundaryTests). Forwarding only.
/// </summary>
public static class ArrSearchApi
{
    /// <summary>
    /// Whether download progress on artwork and import pickup are on: the settings are on and at least one Sonarr or
    /// Radarr instance is enabled. Two booleans; no instance detail leaves the server through them.
    /// </summary>
    /// <param name="config">The plugin configuration, or null before it is loaded.</param>
    /// <returns>The artwork progress and import pickup gates.</returns>
    public static (bool Progress, bool Arrival) Gates(PluginConfiguration? config) => ArrProgressConfiguration.Gates(config);
}
