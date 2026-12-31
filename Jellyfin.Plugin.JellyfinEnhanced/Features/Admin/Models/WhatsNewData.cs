using System.Collections.Generic;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Admin.Models
{
    /// <summary>
    /// Every setting control id as of the last acknowledged state (dismiss,
    /// or first run), plus the plugin version at that point. Diffed against
    /// the current set on every startup to auto-detect newly added settings.
    /// Persisted to config-schema-snapshot.json (see WhatsNewService).
    /// </summary>
    public class ConfigSchemaSnapshot
    {
        public string PluginVersion { get; set; } = string.Empty;
        public List<string> SettingIds { get; set; } = new();
    }

    /// <summary>
    /// The settings currently pending, each tagged with the release that
    /// added it. PluginVersion is the most recently observed
    /// running version, used for the release-notes link. Persisted to
    /// whats-new.json (see WhatsNewService); deleted once nothing is pending.
    /// </summary>
    public class WhatsNewState
    {
        public string PluginVersion { get; set; } = string.Empty;
        /// <summary>Setting id -> the release that added it, or an empty string when no release has it yet (a development build).</summary>
        public Dictionary<string, string> NewSettings { get; set; } = new();
    }

    /// <summary>
    /// One release and the settings it added. The embedded
    /// whats-new-releases.json is a list of these, newest first, written by
    /// scripts/update_whats_new_releases.py when a release is built.
    /// </summary>
    public class WhatsNewRelease
    {
        public string Version { get; set; } = string.Empty;
        /// <summary>Release date, yyyy-MM-dd.</summary>
        public string Date { get; set; } = string.Empty;
        public List<string> Settings { get; set; } = new();
    }
}
