using System;
using System.Collections.Generic;
using System.Linq;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using MediaBrowser.Model.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Tasks
{
    /// <summary>
    /// Re-arms a Jellyfin Enhanced task's triggers when its feature is switched on.
    /// A task reports <c>IsEnabled = false</c> while its feature is off, so Jellyfin
    /// skips its triggers instead of running and logging a run that does nothing.
    /// Jellyfin's triggers are one-shot timers that only restart after a run, so a
    /// trigger skipped while the feature was off stays idle until the next server
    /// restart. This reloads the triggers of every task that went from off to on.
    /// A task that <see cref="IRunsAfterSave"/> also runs once when a save changed the settings it uses.
    /// It is not a task itself; the startup task attaches it.
    /// </summary>
    internal static class FeatureTaskTriggers
    {
        private const string Category = "Jellyfin Enhanced";
        private static readonly object Gate = new();
        private static ITaskManager? _taskManager;
        private static Logger? _logger;
        private static Dictionary<string, (bool Enabled, string? Uses)> _seen = new(StringComparer.Ordinal);

        public static void Attach(ITaskManager taskManager, JellyfinEnhanced plugin, Logger? logger = null)
        {
            lock (Gate)
            {
                if (ReferenceEquals(_taskManager, taskManager)) return;
                _taskManager = taskManager;
                _logger = logger;
                _seen = Snapshot(taskManager).ToDictionary(t => t.Key, t => (t.Enabled, t.Uses), StringComparer.Ordinal);
            }

            plugin.ConfigurationChanged += (_, _) => Rearm();
        }

        // Runs inside the config save, after the new settings are stored. It must not
        // throw: that would fail the save request and skip the rest of the save's side effects.
        private static void Rearm()
        {
            try
            {
                lock (Gate)
                {
                    if (_taskManager == null) return;
                    foreach (var (key, enabled, uses, worker) in Snapshot(_taskManager))
                    {
                        var before = _seen.GetValueOrDefault(key);
                        _seen[key] = (enabled, uses);
                        if (enabled && !before.Enabled)
                            Try(worker.ReloadTriggerEvents, $"restart the schedule of '{worker.Name}'");
                        if (uses != before.Uses)
                            Try(() => RunAgain(_taskManager, worker, uses != null), $"run '{worker.Name}' with the new settings");
                    }
                }
            }
            catch (Exception ex)
            {
                _logger?.Warning($"[Tasks] Could not check which task schedules to restart: {ex.Message}");
            }
        }

        // A run under way has read the settings from before the save: it ends, and Jellyfin starts the queued one after it.
        private static void RunAgain(ITaskManager taskManager, IScheduledTaskWorker worker, bool enabled)
        {
            if (worker.State == TaskState.Running) taskManager.Cancel(worker);
            if (enabled) taskManager.QueueScheduledTask(worker.ScheduledTask, new TaskOptions());
        }

        private static void Try(Action action, string what)
        {
            try
            {
                action();
            }
            catch (Exception ex)
            {
                _logger?.Warning($"[Tasks] Could not {what}: {ex.Message}");
            }
        }

        private static IEnumerable<(string Key, bool Enabled, string? Uses, IScheduledTaskWorker Worker)> Snapshot(ITaskManager taskManager)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            return taskManager.ScheduledTasks
                .Where(w => w.ScheduledTask is IConfigurableScheduledTask && w.ScheduledTask.Category == Category)
                .Select(w => (w.ScheduledTask.Key, ((IConfigurableScheduledTask)w.ScheduledTask).IsEnabled,
                    config == null ? null : (w.ScheduledTask as IRunsAfterSave)?.Uses(config), w))
                .ToList();
        }
    }
}
