using System;
using System.Collections.Generic;
using System.Linq;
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
    /// It is not a task itself; the startup task attaches it.
    /// </summary>
    internal static class FeatureTaskTriggers
    {
        private const string Category = "Jellyfin Enhanced";
        private static readonly object Gate = new();
        private static ITaskManager? _taskManager;
        private static Logger? _logger;
        private static Dictionary<string, bool> _enabled = new(StringComparer.Ordinal);

        public static void Attach(ITaskManager taskManager, JellyfinEnhanced plugin, Logger? logger = null)
        {
            lock (Gate)
            {
                if (ReferenceEquals(_taskManager, taskManager)) return;
                _taskManager = taskManager;
                _logger = logger;
                _enabled = Snapshot(taskManager).ToDictionary(t => t.Key, t => t.Enabled, StringComparer.Ordinal);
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
                    foreach (var (key, enabled, worker) in Snapshot(_taskManager))
                    {
                        var wasEnabled = _enabled.TryGetValue(key, out var previous) && previous;
                        _enabled[key] = enabled;
                        if (!enabled || wasEnabled) continue;
                        try
                        {
                            worker.ReloadTriggerEvents();
                        }
                        catch (Exception ex)
                        {
                            _logger?.Warning($"[Tasks] Could not restart the schedule of '{worker.Name}': {ex.Message}");
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                _logger?.Warning($"[Tasks] Could not check which task schedules to restart: {ex.Message}");
            }
        }

        private static IEnumerable<(string Key, bool Enabled, IScheduledTaskWorker Worker)> Snapshot(ITaskManager taskManager)
            => taskManager.ScheduledTasks
                .Where(w => w.ScheduledTask is IConfigurableScheduledTask && w.ScheduledTask.Category == Category)
                .Select(w => (w.ScheduledTask.Key, ((IConfigurableScheduledTask)w.ScheduledTask).IsEnabled, w))
                .ToList();
    }
}
