using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services.Acquire;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Models;

/// <summary>A path prefix as seen by Jellyfin and by a Sonarr or Radarr instance.</summary>
public sealed record ArrPathMapping(string JellyfinPath, string ArrPath)
{
    /// <summary>Reads absolute, safe mapping pairs in the same order as URL mappings.</summary>
    internal static ArrPathMapping[] Parse(string? value) => (value ?? string.Empty).Split('\n')
        .Select(line => line.Split('|', StringSplitOptions.TrimEntries))
        .Where(pair => pair.Length == 2 && pair.All(BridgePaths.IsAbsoluteSafe))
        .Select(pair => new ArrPathMapping(pair[0], pair[1]))
        .ToArray();
}
