using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Activity.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Activity.PublicApi
{
    /// <summary>
    /// The Activity feature's surface for other features. Another feature
    /// may reference this namespace and nothing else in Features.Activity (FeatureBoundaryTests). Forwarding only: each
    /// member calls the existing implementation, with no logic of its own.
    /// </summary>
    public static class ActivityApi
    {
        /// <summary>Forwards to <see cref="KeptActivity"/>.</summary>
        public static class Rows
        {
            /// <summary><c>new KeptActivity(userConfigurationManager, isWhat)</c>.</summary>
            internal static IKeptThings Kept(UserConfigurationManager userConfigurationManager, System.Func<System.Guid, System.Guid, TitleIs> isWhat)
                => new KeptActivity(userConfigurationManager, isWhat);
        }
    }
}
