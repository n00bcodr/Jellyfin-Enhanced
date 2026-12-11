using System;
using System.Collections.Generic;
using System.Linq;
using MediaBrowser.Model.Tasks;

namespace Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks
{
    /// <summary>
    /// Re-arms a Jellyfin Enhanced task's triggers when its feature is switched on.
    /// A task reports <c>IsEnabled = false</c> while its feature is off, so Jellyfin
    /// skips its triggers instead of running and logging a run that does nothing.
    /// Jellyfin's triggers are one-shot timers that only restart after a run, so a
    /// trigger skipped while the feature was off stays idle until the next server
    /// restart. This reloads the triggers of every task that went from off to on.
    /// </summary>
    internal static class FeatureTaskTriggers
    {
        private const string Category = "Jellyfin Enhanced";
        private static readonly object Gate = new();
        private static ITaskManager? _taskManager;
        private static Dictionary<string, bool> _enabled = new(StringComparer.Ordinal);

        public static void Attach(ITaskManager taskManager, JellyfinEnhanced plugin)
        {
            lock (Gate)
            {
                if (ReferenceEquals(_taskManager, taskManager)) return;
                _taskManager = taskManager;
                _enabled = Snapshot(taskManager).ToDictionary(t => t.Key, t => t.Enabled, StringComparer.Ordinal);
            }

            plugin.ConfigurationChanged += (_, _) => Rearm();
        }

        private static void Rearm()
        {
            lock (Gate)
            {
                if (_taskManager == null) return;
                foreach (var (key, enabled, worker) in Snapshot(_taskManager))
                {
                    var wasEnabled = _enabled.TryGetValue(key, out var previous) && previous;
                    _enabled[key] = enabled;
                    if (enabled && !wasEnabled) worker.ReloadTriggerEvents();
                }
            }
        }

        private static IEnumerable<(string Key, bool Enabled, IScheduledTaskWorker Worker)> Snapshot(ITaskManager taskManager)
            => taskManager.ScheduledTasks
                .Where(w => w.ScheduledTask is IConfigurableScheduledTask && w.ScheduledTask.Category == Category)
                .Select(w => (w.ScheduledTask.Key, ((IConfigurableScheduledTask)w.ScheduledTask).IsEnabled, w))
                .ToList();
    }
}
