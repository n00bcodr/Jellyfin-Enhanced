using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using Jellyfin.Plugin.JellyfinEnhanced.Transport;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services
{
    /// <summary>
    /// What somebody who is not signed in gets of the public configuration. The page on which one signs in needs little of
    /// it, and what else the server runs, its texts and its lists are nobody's business before that. A setting that is not
    /// named here stays in the server.
    /// </summary>
    internal static class SignedOutConfig
    {
        /// <summary>What the page draws: the maintenance notice and the image of who signs in. The splash screen is not among it: it reads its settings after the sign-in.</summary>
        internal static readonly IReadOnlyList<string> Drawn =
        [
            "MaintenanceModeEnabled", "MaintenanceModeMessage", "MaintenanceModeEndsAt", "EnableLoginImage",
        ];

        /// <summary>
        /// Which parts of JE's code this server's pages start with (client/src/bootstrap/loader/group-rules.ts): they are downloaded
        /// while the user types, so that the start after it is quick. Switches only. What only a details page or an administrator
        /// needs is not among them, as it is not downloaded then (tests/frontend/bootstrap/bootstrap-signed-out-config.test.mjs).
        /// </summary>
        internal static readonly IReadOnlyList<string> DownloadedAhead =
        [
            "QualityTagsEnabled", "GenreTagsEnabled", "RatingTagsEnabled", "AgeRatingTagsEnabled", "StatusTagsEnabled", "AwardsTagsEnabled",
            "CustomTagsEnabled", "LanguageTagsEnabled", "LogoTagsEnabled", "StatusTagsDirectPlay", "TagStyleWebActive",
            "MaintainerrActionsAvailable", "RemovalRequestsAvailable", "SpoilerBlurEnabled", "ShowPlaybackRatingBadge", "JellyseerrEnabled",
            "ThemeSelectorEnabled", "ActiveStreamsEnabled",
            "HiddenContentEnabled", "HiddenContentUseNativeTab", "HiddenContentUseCustomTabs", "HiddenContentUsePluginPages",
            "RecommendationsPageEnabled", "RecommendationsUseNativeTab", "RecommendationsUseCustomTabs",
            "DownloadsPageEnabled", "DownloadsUseNativeTab", "DownloadsUseCustomTabs", "DownloadsUsePluginPages", "DownloadsTabBadgeEnabled", "DownloadsStatusBadgeEnabled",
            "CalendarPageEnabled", "CalendarUseNativeTab", "CalendarUseCustomTabs", "CalendarUsePluginPages",
            "BookmarksEnabled", "BookmarksUseNativeTab", "BookmarksUseCustomTabs", "BookmarksUsePluginPages",
        ];

        private static readonly PropertyInfo[] Named = Drawn.Concat(DownloadedAhead)
            .Select(name => typeof(BootstrapPublicConfig).GetProperty(name) ?? throw new InvalidOperationException($"The public configuration has no {name}."))
            .ToArray();

        /// <summary>The part of <paramref name="config"/> for a visitor who is not signed in, by the same names.</summary>
        internal static Dictionary<string, object?> Of(BootstrapPublicConfig config) => Named.ToDictionary(property => property.Name, property => property.GetValue(config));
    }
}
