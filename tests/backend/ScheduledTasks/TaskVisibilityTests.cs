using System.Reflection;
using System.Runtime.CompilerServices;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks;
using MediaBrowser.Model.Tasks;

namespace JE.Tests;

[Collection("Plugin singleton")]
public class TaskVisibilityTests
{
    private static readonly (Type Task, Action<PluginConfiguration, bool> Set)[] FeatureTasks =
    [
        (typeof(ArrTagsSyncTask), (c, on) => c.ArrTagsSyncEnabled = on),
        (typeof(AudioLanguageTagsSyncTask), (c, on) => c.AudioLanguageTagSyncEnabled = on),
        (typeof(JellyfinToSeerrWatchlistSyncTask), (c, on) => { c.JellyseerrEnabled = on; c.SyncJellyfinWatchlistToSeerr = on; }),
        (typeof(WatchlistRemovalSyncTask), (c, on) => { c.JellyseerrEnabled = on; c.SyncJellyfinWatchlistToSeerr = on; c.WatchlistRemovalSync = "jellyfin"; }),
        (typeof(AutoRequestRemovalTask), (c, on) => { c.JellyseerrEnabled = on; c.AutoRequestRemovalEnabled = on; }),
        (typeof(JellyseerrWatchlistSyncTask), (c, on) => { c.JellyseerrEnabled = on; c.SyncJellyseerrWatchlist = on; }),
        (typeof(JellyseerrUserImportTask), (c, on) => { c.JellyseerrEnabled = on; c.JellyseerrAutoImportUsers = on; }),
        (typeof(MdblistRatingsFetchTask), (c, on) => { c.MdblistRatingsEnabled = on; c.MdblistRatingsFetchEnabled = on; }),
        (typeof(MdblistRatingsSyncTask), (c, on) => { c.MdblistRatingsEnabled = on; c.MdblistRatingsAutoSyncEnabled = on; }),
        (typeof(ContentWarningsFetchTask), (c, on) => c.DoesTheDogDieEnabled = on),
        (typeof(RefreshAwardTagsTask), (c, on) => c.AwardsTagsEnabled = on),
        (typeof(RefreshLeavingSoonTagsTask), (c, on) => c.LeavingSoonCollections = on ? "Leaving Soon" : string.Empty),
        (typeof(BuildTagCacheTask), (c, on) => c.TagCacheServerMode = on),
        (typeof(SpoilerApplyExistingTitlesTask), (c, on) => c.SpoilerBlurEnabled = on),
        (typeof(AnalyticsReportTask), (c, on) => c.AnalyticsEnabled = on),
    ];

    public static IEnumerable<object[]> Cases() => FeatureTasks.Select(t => new object[] { t.Task });

    // What stands in for them has Spoiler Guard on, for the titles somebody has on their list already.
    [Theory]
    [MemberData(nameof(Cases))]
    public void NoFeatureTaskRunsWhileTheSettingsCannotBeRead(Type taskType)
    {
        using var f = new ApiPluginFixture();
        f.SettingsCannotBeRead();
        Assert.False(((IConfigurableScheduledTask)RuntimeHelpers.GetUninitializedObject(taskType)).IsEnabled);
    }

    [Theory]
    [MemberData(nameof(Cases))]
    public void FeatureTaskIsHiddenUntilItsFeatureIsOnAndFollowsTheSetting(Type taskType)
    {
        using var f = new ApiPluginFixture();
        var set = FeatureTasks.Single(t => t.Task == taskType).Set;
        var task = (IConfigurableScheduledTask)RuntimeHelpers.GetUninitializedObject(taskType);

        // IsEnabled follows the feature too, so Jellyfin skips the triggers
        // (no empty run in the log) while it is off.
        set(f.Plugin.Configuration, false);
        Assert.True(task.IsHidden);
        Assert.False(task.IsEnabled);
        set(f.Plugin.Configuration, true);
        Assert.False(task.IsHidden);
        Assert.True(task.IsEnabled);
        set(f.Plugin.Configuration, false);
        Assert.True(task.IsHidden);
        Assert.False(task.IsEnabled);
        Assert.True(task.IsLogged);
    }

    [Fact]
    public void EveryTaskEitherFollowsAFeatureOrIsListedAsAlwaysVisible()
    {
        var alwaysVisible = new[] { typeof(ClearTranslationCacheTask), typeof(RefreshCdnAssetsTask) };
        var tasks = typeof(BuildTagCacheTask).Assembly.GetTypes()
            .Where(t => typeof(IScheduledTask).IsAssignableFrom(t) && t is { IsClass: true, IsAbstract: false } && t.Namespace == typeof(BuildTagCacheTask).Namespace);
        foreach (var task in tasks)
        {
            var known = FeatureTasks.Any(t => t.Task == task) || alwaysVisible.Contains(task);
            Assert.True(known, $"{task.Name} must hide with its feature or be listed as always visible");
        }
    }
}
