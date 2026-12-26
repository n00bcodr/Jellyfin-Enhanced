using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PublicApi
{
    /// <summary>
    /// The Media Tags feature's surface for other features (artifacts/restructure-plan/backend.md §7.7). Another
    /// feature may reference this namespace and nothing else in Features.MediaTags (FeatureBoundaryTests). Forwarding
    /// only: each member calls the existing implementation, with no logic of its own.
    /// </summary>
    public static class MediaTagsApi
    {
        /// <summary>Forwards to <see cref="TagCacheService.Instance"/> for the members other features call.</summary>
        public static class TagCache
        {
            /// <summary><c>TagCacheService.Instance?.OnLogoSettingsChanged()</c>.</summary>
            public static void OnLogoSettingsChanged() => TagCacheService.Instance?.OnLogoSettingsChanged();

            /// <summary><c>TagCacheService.Instance?.OnRatingSourceSettingsChanged()</c>.</summary>
            public static void OnRatingSourceSettingsChanged() => TagCacheService.Instance?.OnRatingSourceSettingsChanged();

            /// <summary><c>TagCacheService.Instance?.RefreshRatingSourceAvailability()</c>.</summary>
            public static void RefreshRatingSourceAvailability() => TagCacheService.Instance?.RefreshRatingSourceAvailability();

            /// <summary><c>TagCacheService.Instance?.PublishSourceRatings(tmdbId)</c>.</summary>
            public static void PublishSourceRatings(string tmdbId) => TagCacheService.Instance?.PublishSourceRatings(tmdbId);

            /// <summary><c>TagCacheService.Instance?.WarmUserAccess(userId, lookupUser)</c>; the warm runs in the background.</summary>
            public static void WarmUserAccess(System.Guid userId, System.Func<JUser?> lookupUser) => TagCacheService.Instance?.WarmUserAccess(userId, lookupUser);

            /// <summary><c>TagCacheService.Instance?.StartupLoad</c>: done once the start has loaded the index; true when it has entries.</summary>
            public static System.Threading.Tasks.Task<bool> StartupLoad => TagCacheService.Instance?.StartupLoad ?? System.Threading.Tasks.Task.FromResult(false);

            /// <summary><c>TagCacheService.AccessFingerprint(user)</c>: the same text for the same rights, also after a restart.</summary>
            public static string AccessFingerprint(JUser user) => TagCacheService.AccessFingerprint(user);

            /// <summary><c>TagCacheService.Instance?.GetAudioLanguages(item, user, mayShow)</c>.</summary>
            public static System.Collections.Generic.IReadOnlyDictionary<string, string[]>? AudioLanguages(MediaBrowser.Controller.Entities.BaseItem item, JUser user, System.Func<MediaBrowser.Controller.Entities.BaseItem, bool> mayShow)
                => TagCacheService.Instance?.GetAudioLanguages(item, user, mayShow);
        }

        /// <summary>Forwards to the static <see cref="PosterTags.NativeClientPolicy"/> members other features read.</summary>
        public static class NativeClients
        {
            /// <summary><c>NativeClientPolicy.BuiltInWebClients</c> (the same list instance).</summary>
            public static System.Collections.Generic.IReadOnlyList<string> BuiltInWebClients => PosterTags.NativeClientPolicy.BuiltInWebClients;
        }
    }
}
