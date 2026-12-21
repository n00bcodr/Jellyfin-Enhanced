using System.Runtime.CompilerServices;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks;
using MediaBrowser.Model.Tasks;
using Moq;

namespace JE.Tests;

[Collection("Plugin singleton")]
public class FeatureTaskTriggersTests
{
    [Fact]
    public void TriggersAreReloadedOnlyWhenTheFeatureTurnsOn()
    {
        using var f = new ApiPluginFixture();
        var task = (IScheduledTask)RuntimeHelpers.GetUninitializedObject(typeof(RefreshAwardTagsTask));
        var worker = new Mock<IScheduledTaskWorker>();
        worker.SetupGet(w => w.ScheduledTask).Returns(task);
        var manager = new Mock<ITaskManager>();
        manager.SetupGet(m => m.ScheduledTasks).Returns(new[] { worker.Object });

        f.Plugin.UpdateConfiguration(new PluginConfiguration { AwardsTagsEnabled = false });
        FeatureTaskTriggers.Attach(manager.Object, f.Plugin);

        f.Plugin.UpdateConfiguration(new PluginConfiguration { AwardsTagsEnabled = false });
        worker.Verify(w => w.ReloadTriggerEvents(), Times.Never);

        f.Plugin.UpdateConfiguration(new PluginConfiguration { AwardsTagsEnabled = true });
        worker.Verify(w => w.ReloadTriggerEvents(), Times.Once);

        f.Plugin.UpdateConfiguration(new PluginConfiguration { AwardsTagsEnabled = true });
        worker.Verify(w => w.ReloadTriggerEvents(), Times.Once);

        f.Plugin.UpdateConfiguration(new PluginConfiguration { AwardsTagsEnabled = false });
        f.Plugin.UpdateConfiguration(new PluginConfiguration { AwardsTagsEnabled = true });
        worker.Verify(w => w.ReloadTriggerEvents(), Times.Exactly(2));

        // A failing reload must not fail the config save.
        worker.Setup(w => w.ReloadTriggerEvents()).Throws(new InvalidOperationException("boom"));
        f.Plugin.UpdateConfiguration(new PluginConfiguration { AwardsTagsEnabled = false });
        f.Plugin.UpdateConfiguration(new PluginConfiguration { AwardsTagsEnabled = true });
        Assert.True(f.Plugin.Configuration.AwardsTagsEnabled);
        worker.Verify(w => w.ReloadTriggerEvents(), Times.Exactly(3));
    }
}
