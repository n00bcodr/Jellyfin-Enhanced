using Jellyfin.Plugin.JellyfinEnhanced.Features.Chrome.Services;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Chrome.PublicApi;

/// <summary>
/// The Chrome feature's surface for other features (artifacts/restructure-plan/backend.md §7.7). Another feature
/// may reference this namespace and nothing else in Features.Chrome (FeatureBoundaryTests). Forwarding only.
/// </summary>
public static class ChromeApi
{
    /// <summary>Whether Custom Image Assets can put another picture in the place of this file of jellyfin-web, uploaded yet or not.</summary>
    public static bool CanReplace(string path) => BrandingAssetStartupFilter.MatchBrandingAsset(path) != null;
}
