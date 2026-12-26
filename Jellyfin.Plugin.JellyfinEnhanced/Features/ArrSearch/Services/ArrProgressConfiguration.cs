using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Arr;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services;

/// <summary>The switches and destination identities shared by the progress and pickup services.</summary>
internal static class ArrProgressConfiguration
{
    /// <summary>The public feature gates. The instance settings themselves remain private.</summary>
    internal static (bool Ring, bool Arrival) Gates(PluginConfiguration? config)
    {
        if (config?.ArrSearchEnabled != true || (!config.ArrStatusArtworkProgressEnabled && !config.ArrArrivalEnabled))
            return (false, false);

        var enabled = config.GetEnabledSonarrInstances().Count > 0 || config.GetEnabledRadarrInstances().Count > 0;
        return (enabled && config.ArrStatusArtworkProgressEnabled, enabled && config.ArrArrivalEnabled);
    }

    /// <summary>Identifies a destination independently of credentials and its display name.</summary>
    internal static string Key(string service, ArrInstance instance) =>
        ArrInstanceConfiguration.Hash($"{service}\n{ArrInstanceConfiguration.Destination(instance.Url)}");

    internal static IEnumerable<ArrProgressDestination> Destinations(PluginConfiguration config) =>
        config.GetEnabledSonarrInstances().Select(instance => new ArrProgressDestination("sonarr", instance))
            .Concat(config.GetEnabledRadarrInstances().Select(instance => new ArrProgressDestination("radarr", instance)))
            .DistinctBy(destination => destination.Key);

    /// <summary>The configured active queue cadence, in seconds.</summary>
    internal static int PollSeconds(PluginConfiguration config) => Math.Clamp(config.DownloadsPollIntervalSeconds, 5, 300);

    /// <summary>The maximum interval while tracking live rows.</summary>
    internal static int LivePollSeconds(int poll) => Math.Min(poll, 5);
}

/// <summary>The enabled destination and the mappings captured for a watcher pass.</summary>
internal sealed record ArrProgressDestination(string Service, ArrInstance Instance)
{
    /// <summary>Stable identity within the same service and URL.</summary>
    public string Key => ArrProgressConfiguration.Key(Service, Instance);

    /// <summary>Whether this destination tracks movies.</summary>
    public bool Movie => Service == "radarr";
}
