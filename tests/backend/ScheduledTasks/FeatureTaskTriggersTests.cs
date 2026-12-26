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

    // Jellyfin's task manager with one task: what was queued, and how often a run was stopped.
    private sealed class Tasks
    {
        public readonly Mock<IScheduledTaskWorker> Worker = new();
        public readonly Mock<ITaskManager> Manager = new();
        public int Queued;
        public int Stopped;

        public Tasks(Type type)
        {
            var task = (IScheduledTask)RuntimeHelpers.GetUninitializedObject(type);
            Worker.SetupGet(w => w.ScheduledTask).Returns(task);
            Worker.SetupGet(w => w.State).Returns(TaskState.Idle);
            Manager.SetupGet(m => m.ScheduledTasks).Returns(new[] { Worker.Object });
            Manager.Setup(m => m.QueueScheduledTask(task, It.IsAny<TaskOptions>())).Callback(() => Queued++);
            Manager.Setup(m => m.Cancel(Worker.Object)).Callback(() => Stopped++);
        }
    }

    // Saves one change after the other on top of what is stored, as the configuration page does.
    private static Action<Action<PluginConfiguration>> Saves(ApiPluginFixture f)
    {
        var changes = new List<Action<PluginConfiguration>>();
        return change =>
        {
            changes.Add(change);
            var config = new PluginConfiguration();
            changes.ForEach(apply => apply(config));
            f.Plugin.UpdateConfiguration(config);
        };
    }

    private const string OneArr = "[{\"Name\":\"Main\",\"Url\":\"http://127.0.0.1:7878\",\"ApiKey\":\"old-key\",\"Enabled\":true}]";

    [Fact]
    public void TheArrTagSyncRunsOnceAfterASaveThatChangedWhatItUses()
    {
        using var f = new ApiPluginFixture();
        var save = Saves(f);
        var tasks = new Tasks(typeof(ArrTagsSyncTask));
        save(config => config.RadarrInstances = OneArr);
        FeatureTaskTriggers.Attach(tasks.Manager.Object, f.Plugin);

        // Off: nothing it uses starts it.
        save(config => config.ArrTagsPrefix = "Arr: ");
        save(config => config.ArrTagsSyncFilter = "alice");
        Assert.Equal(0, tasks.Queued);

        save(config => config.ArrTagsSyncEnabled = true);
        Assert.Equal(1, tasks.Queued);

        var changes = new Action<PluginConfiguration>[]
        {
            config => config.ArrTagsPrefix = "Tag: ",
            config => config.ArrTagsSyncFilter = "alice, bob",
            config => config.ArrTagsClearOldTags = !config.ArrTagsClearOldTags,
            config => config.RadarrInstances = OneArr.Replace("old-key", "new-key", StringComparison.Ordinal),
            config => config.RadarrInstances = OneArr.Replace("7878", "7879", StringComparison.Ordinal),
            config => config.SonarrInstances = OneArr.Replace("7878", "8989", StringComparison.Ordinal),
        };
        for (var i = 0; i < changes.Length; i++)
        {
            save(changes[i]);
            Assert.Equal(2 + i, tasks.Queued);
        }

        // Any other save starts no work, also one that only renames the instance or stores the same again.
        var before = tasks.Queued;
        save(config => config.RadarrInstances = config.RadarrInstances.Replace("Main", "Films", StringComparison.Ordinal));
        save(config => config.ArrTagsShowAsLinks = !config.ArrTagsShowAsLinks);
        save(config => config.AwardsTagsEnabled = !config.AwardsTagsEnabled);
        save(_ => { });
        Assert.Equal(before, tasks.Queued);
        Assert.Equal(0, tasks.Stopped);
    }

    [Fact]
    public void TheAudioLanguageTagSyncRunsOnceAfterASaveThatChangedWhatItUses()
    {
        using var f = new ApiPluginFixture();
        var save = Saves(f);
        var tasks = new Tasks(typeof(AudioLanguageTagsSyncTask));
        save(_ => { });
        FeatureTaskTriggers.Attach(tasks.Manager.Object, f.Plugin);

        save(config => config.AudioLanguageTagPrefix = "Audio: ");
        Assert.Equal(0, tasks.Queued);
        save(config => config.AudioLanguageTagSyncEnabled = true);
        Assert.Equal(1, tasks.Queued);
        save(config => config.AudioLanguageTagPrefix = "Sound: ");
        Assert.Equal(2, tasks.Queued);
        save(config => config.AudioLanguageTagShowAsLinks = !config.AudioLanguageTagShowAsLinks);
        save(config => config.ArrTagsPrefix = "Arr: ");
        Assert.Equal(2, tasks.Queued);
    }

    [Fact]
    public void ARunWithTheOldSettingsEndsAndSwitchingTheSyncOffStopsIt()
    {
        using var f = new ApiPluginFixture();
        var save = Saves(f);
        var tasks = new Tasks(typeof(ArrTagsSyncTask));
        save(config => config.ArrTagsSyncEnabled = true);
        FeatureTaskTriggers.Attach(tasks.Manager.Object, f.Plugin);
        tasks.Worker.SetupGet(w => w.State).Returns(TaskState.Running);

        save(config => config.AwardsTagsEnabled = !config.AwardsTagsEnabled);
        Assert.Equal((0, 0), (tasks.Stopped, tasks.Queued));
        save(config => config.ArrTagsPrefix = "Tag: ");
        Assert.Equal((1, 1), (tasks.Stopped, tasks.Queued));
        save(config => config.ArrTagsSyncEnabled = false);
        Assert.Equal((2, 1), (tasks.Stopped, tasks.Queued));

        // A task manager that refuses must not fail the save.
        tasks.Manager.Setup(m => m.QueueScheduledTask(It.IsAny<IScheduledTask>(), It.IsAny<TaskOptions>())).Throws(new InvalidOperationException("boom"));
        save(config => config.ArrTagsSyncEnabled = true);
        Assert.True(f.Plugin.Configuration.ArrTagsSyncEnabled);
    }
}
