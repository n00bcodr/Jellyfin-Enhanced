using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using MediaBrowser.Common.Configuration;
using Newtonsoft.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Admin.Models;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Admin.Services
{
    /// <summary>
    /// Auto-detects newly added config-page settings by diffing the embedded
    /// configPage.html's control ids, plus the ids the Media Tags tab's
    /// section modules declare (js/enhanced/admintags/sections/*.js), against
    /// the last ACKNOWLEDGED baseline,
    /// powering the config page's "What's New" banner/badges with no
    /// per-release maintenance required.
    ///
    /// Runs on every startup (see StartupService.CheckForNewSettings). The
    /// baseline only advances on Dismiss() or first run, never on a plain
    /// startup, so settings from several undismissed versions in a row all
    /// stay reported until acknowledged.
    ///
    /// Two files live in the shared plugin config dir (same convention as
    /// UserConfigurationManager's reviews.json/activity.json):
    ///   - config-schema-snapshot.json: every setting id as of the last
    ///     acknowledgment. Only overwritten by Dismiss() or first run.
    ///   - whats-new.json: the current diff against that baseline, each id
    ///     tagged with the release that added it. Rewritten every startup;
    ///     deleted once there's nothing pending.
    ///
    /// Which release added a setting comes from the embedded
    /// whats-new-releases.json, not from the running version: a development
    /// build still has the last release's number, and an upgrade that skips
    /// releases brings the settings of several at once.
    /// </summary>
    /// <summary>Where a setting lives on the configuration page's Media Tags tab: one of its own tabs, and on Groups its group.</summary>
    /// <param name="Tab">The tab id (<c>&amp;tab=</c>).</param>
    /// <param name="Group">The group id (<c>&amp;group=</c>), or null.</param>
    public sealed record MediaTagsLocation(string Tab, string? Group);

    public class WhatsNewService
    {
        private const string EmbeddedConfigPageResource = "Jellyfin.Plugin.JellyfinEnhanced.Configuration.configPage.html";
        private const string EmbeddedSeedResource = "Jellyfin.Plugin.JellyfinEnhanced.Configuration.whats-new-seed.json";
        private const string EmbeddedReleasesResource = "Jellyfin.Plugin.JellyfinEnhanced.Configuration.whats-new-releases.json";

        // The Media Tags tab's section modules (the configuration page's #media-tags
        // tab builds its controls from them): embedded under this resource prefix.
        private const string MediaTagsSectionPrefix = "Jellyfin.Plugin.JellyfinEnhanced.js.enhanced.admintags.sections.";

        // A section module's one-line field declaration: { id: '<control id>', key: '<Property>', …
        private static readonly Regex SectionFieldIdRegex = new Regex(
            "^\\s*\\{ id: '(\\w+)', key: '\\w+'",
            RegexOptions.Multiline | RegexOptions.Compiled);

        // A section's tab, and its Groups-tab group: `tab: 'layout',` / `group: { id: 'quality', …`.
        private static readonly Regex SectionTabRegex = new Regex(
            "^\\s*tab: '(\\w+)'",
            RegexOptions.Multiline | RegexOptions.Compiled);

        private static readonly Regex SectionGroupRegex = new Regex(
            "^\\s*group: \\{\\s*id: '(\\w+)'",
            RegexOptions.Multiline | RegexOptions.Compiled);

        // `const NAME = [ … ];` before the sections, and a section's `fields: NAME`.
        private static readonly Regex SectionConstantRegex = new Regex(
            "const (\\w+) = \\[(.*?)\\n\\s*\\];",
            RegexOptions.Singleline | RegexOptions.Compiled);

        private static readonly Regex SectionFieldsConstantRegex = new Regex(
            "^\\s*fields: (\\w+),",
            RegexOptions.Multiline | RegexOptions.Compiled);

        /// <summary>The older Media Tags page's name (its <c>#/configurationpage?name=</c>, now forwarded to the Media Tags tab).</summary>
        public const string MediaTagsPageName = "JellyfinEnhancedMediaTags";

        // Matches id="..." anywhere inside an <input>/<select>/<textarea>/<button>
        // tag, regardless of attribute order -- [^>]* is a plain negated
        // character class, which already matches across newlines without
        // needing RegexOptions.Singleline. Buttons are included alongside
        // settings so a new one-time action (e.g. "Import from Seerr") is
        // flagged the same way a new config field would be.
        private static readonly Regex SettingIdRegex = new Regex(
            "<(?:input|select|textarea|button)\\b[^>]*\\bid=\"([^\"]+)\"",
            RegexOptions.IgnoreCase | RegexOptions.Compiled);

        // Fields rendered from jeAdmin.js's schema (id: '...') instead of configPage.html markup.
        private const string EmbeddedAdminSectionPrefix = "Jellyfin.Plugin.JellyfinEnhanced.Configuration.admin.";
        private static readonly Regex SchemaIdRegex = new Regex(
            @"\bid:\s*'([^']+)'(?=[^{}]*\btype:\s*'(?:toggle|text|password|number|textarea|select|position|button)')"
            + @"|\btype:\s*'(?:toggle|text|password|number|textarea|select|position|button)'[^{}]*?\bid:\s*'([^']+)'"
            + @"|\b(?:tog|sel|pos|T)\('([^']+)'",
            RegexOptions.Compiled);

        private readonly Logger _logger;
        private readonly string _configBaseDir;

        public WhatsNewService(IApplicationPaths appPaths, Logger logger)
        {
            _logger = logger;
            _configBaseDir = Path.Combine(appPaths.PluginsPath, "configurations", "Jellyfin.Plugin.JellyfinEnhanced");
            Directory.CreateDirectory(_configBaseDir);
        }

        private string SnapshotFilePath => Path.Combine(_configBaseDir, "config-schema-snapshot.json");
        private string WhatsNewFilePath => Path.Combine(_configBaseDir, "whats-new.json");

        /// <summary>
        /// Extracts the current set of setting ids and diffs against the last
        /// ACKNOWLEDGED baseline (not the last startup -- see class remarks).
        /// Safe, and intended, to call on every startup: it always rewrites
        /// whats-new.json to match current reality, and deletes it once
        /// there's nothing pending.
        /// </summary>
        public void CheckForNewSettings()
        {
            try
            {
                var currentVersion = JellyfinEnhanced.Instance?.Version?.ToString();
                if (string.IsNullOrEmpty(currentVersion))
                {
                    _logger.Warning("[WhatsNew] Plugin version unavailable; skipping new-settings check.");
                    return;
                }

                var currentIds = ExtractSettingIds();
                if (currentIds.Count == 0)
                {
                    _logger.Warning("[WhatsNew] No setting ids found in embedded configPage.html; skipping (likely a resource-read failure).");
                    return;
                }

                ConfigSchemaSnapshot? baseline = null;
                if (File.Exists(SnapshotFilePath))
                {
                    // A baseline that cannot be read right now is not a missing one: this throws, nothing is
                    // written, and the next start compares again.
                    baseline = ParseSnapshot(File.ReadAllText(SnapshotFilePath)) ?? ReplaceCorruptSnapshot(currentVersion, currentIds);
                }

                if (baseline == null)
                {
                    // First run: no baseline to diff against. A fresh install
                    // gets nothing flagged as new; an existing install
                    // upgrading into the first version with this feature
                    // falls back to the embedded seed baseline instead, so
                    // that release's own new settings still get reported.
                    // Distinguished by whether this server already has other
                    // plugin data on disk.
                    var looksLikeExistingInstall = Directory.Exists(_configBaseDir)
                        && Directory.EnumerateFileSystemEntries(_configBaseDir).Any();
                    baseline = (looksLikeExistingInstall ? ReadSeed() : null)
                        ?? new ConfigSchemaSnapshot { PluginVersion = currentVersion, SettingIds = currentIds };

                    WriteSnapshot(baseline);
                }

                var newIds = currentIds.Except(baseline.SettingIds, StringComparer.Ordinal).ToList();

                // Fully caught up: nothing to report.
                if (newIds.Count == 0 && baseline.PluginVersion == currentVersion)
                {
                    ClearWhatsNew();
                    return;
                }

                // Said when it changes, not at every start until somebody dismisses it.
                var known = GetState();
                if (known?.PluginVersion == currentVersion && newIds.ToHashSet(StringComparer.Ordinal).SetEquals(known.NewSettings.Keys))
                {
                    _logger.Debug($"[WhatsNew] {newIds.Count} new setting(s) still not dismissed.");
                }
                else if (newIds.Count > 0)
                {
                    _logger.Info($"[WhatsNew] {newIds.Count} new setting(s) since the list was last dismissed (in {baseline.PluginVersion}): {string.Join(", ", newIds)}");
                }
                else
                {
                    _logger.Info($"[WhatsNew] {currentVersion} has no new settings vs. last-acknowledged baseline {baseline.PluginVersion}.");
                }

                var newSettings = LabelWithRelease(newIds, GetReleases(), ReadSeed(), currentVersion);

                WriteWhatsNew(new WhatsNewState { PluginVersion = currentVersion, NewSettings = newSettings });
            }
            catch (Exception ex)
            {
                // Never let a what's-new detection bug block plugin startup.
                _logger.Error($"[WhatsNew] Check failed: {ex.Message}");
            }
        }

        /// <summary>
        /// Labels each setting id with the release that added it. An id no release has is unreleased (empty string)
        /// when the running version is a recorded release, since that release shipped without it. When the running
        /// version is not recorded either (a build whose version was raised by hand), it is that version's.
        /// </summary>
        /// <param name="ids">The setting ids to label.</param>
        /// <param name="releases">The recorded releases.</param>
        /// <param name="seed">The settings that predate the record, or null.</param>
        /// <param name="currentVersion">The running plugin version.</param>
        /// <returns>Setting id to release version.</returns>
        internal static Dictionary<string, string> LabelWithRelease(IEnumerable<string> ids, IReadOnlyList<WhatsNewRelease> releases, ConfigSchemaSnapshot? seed, string currentVersion)
        {
            var addedIn = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var id in seed?.SettingIds ?? new List<string>()) addedIn.TryAdd(id, seed!.PluginVersion);
            foreach (var release in releases)
            {
                foreach (var id in release.Settings) addedIn.TryAdd(id, release.Version);
            }

            var unrecorded = releases.Any(r => r.Version == currentVersion) ? string.Empty : currentVersion;
            return ids.ToDictionary(id => id, id => addedIn.GetValueOrDefault(id, unrecorded), StringComparer.Ordinal);
        }

        /// <summary>Every recorded release since the seed baseline, newest first; empty if the record cannot be read.</summary>
        /// <returns>The releases with the settings each one added.</returns>
        public IReadOnlyList<WhatsNewRelease> GetReleases()
        {
            return ReadEmbedded<List<WhatsNewRelease>>(EmbeddedReleasesResource) ?? new List<WhatsNewRelease>();
        }

        /// <summary>Current what's-new state, or null if there's nothing pending.</summary>
        public WhatsNewState? GetState()
        {
            try
            {
                if (!File.Exists(WhatsNewFilePath)) return null;
                var json = File.ReadAllText(WhatsNewFilePath);
                if (string.IsNullOrWhiteSpace(json)) return null;
                return JsonConvert.DeserializeObject<WhatsNewState>(json);
            }
            catch (Exception ex)
            {
                _logger.Error($"[WhatsNew] Failed to read whats-new.json: {ex.Message}");
                return null;
            }
        }

        /// <summary>
        /// Acknowledges everything currently pending: advances the baseline
        /// to the full current setting-id set (so future diffs start fresh
        /// from here) and clears whats-new.json.
        /// </summary>
        public void Dismiss()
        {
            try
            {
                var currentVersion = JellyfinEnhanced.Instance?.Version?.ToString();
                var currentIds = ExtractSettingIds();
                if (!string.IsNullOrEmpty(currentVersion) && currentIds.Count > 0)
                {
                    WriteSnapshot(new ConfigSchemaSnapshot { PluginVersion = currentVersion, SettingIds = currentIds });
                }
                ClearWhatsNew();
            }
            catch (Exception ex)
            {
                _logger.Error($"[WhatsNew] Failed to dismiss: {ex.Message}");
            }
        }

        private List<string> ExtractSettingIds()
        {
            var assembly = GetType().Assembly;
            using var stream = Infrastructure.Assets.PackedResources.Open(assembly, EmbeddedConfigPageResource);
            if (stream == null)
            {
                _logger.Warning($"[WhatsNew] Embedded resource not found: {EmbeddedConfigPageResource}");
                return new List<string>();
            }

            using var reader = new StreamReader(stream);
            var html = reader.ReadToEnd();

            // The Media Tags settings keep their old ids on the Media Tags tab,
            // declared in its section modules (the tab draws them when opened).
            var sectionIds = ReadSectionModules()
                .SelectMany(text => SectionFieldIdRegex.Matches(text).Select(m => m.Groups[1].Value))
                .ToList();

            // Distinct + ordered: the same id should never repeat within one
            // page, but dedupe defensively rather than let a duplicate skew
            // the diff.
            var schemaIds = new List<string>();
            foreach (var name in Infrastructure.Assets.PackedResources.Names(assembly)
                .Where(n => n.StartsWith(EmbeddedAdminSectionPrefix, StringComparison.Ordinal) && n.EndsWith(".js", StringComparison.Ordinal)))
            {
                using var schema = Infrastructure.Assets.PackedResources.Open(assembly, name);
                if (schema == null) continue;
                using var schemaReader = new StreamReader(schema);
                schemaIds.AddRange(SchemaIdRegex.Matches(schemaReader.ReadToEnd())
                    .Select(m => m.Groups[1].Success ? m.Groups[1].Value : (m.Groups[2].Success ? m.Groups[2].Value : m.Groups[3].Value)));
            }

            return SettingIdRegex.Matches(html)
                .Select(m => m.Groups[1].Value)
                .Concat(schemaIds)
                .Concat(sectionIds)
                .Distinct(StringComparer.Ordinal)
                .ToList();
        }

        /// <summary>
        /// Where each setting the Media Tags tab declares lives on that tab (its own tab, and its group on
        /// Groups), so What's New can open it there: the tab draws its controls only once it is opened.
        /// </summary>
        /// <returns>Setting id → location.</returns>
        public IReadOnlyDictionary<string, MediaTagsLocation> GetMediaTagsLocations()
        {
            var locations = new Dictionary<string, MediaTagsLocation>(StringComparer.Ordinal);
            foreach (var text in ReadSectionModules())
            {
                foreach (var (id, location) in ParseSectionModule(text))
                {
                    locations.TryAdd(id, location);
                }
            }

            return locations;
        }

        /// <summary>
        /// The settings one section module declares, with their tab and group: each
        /// <c>registerSection({ … })</c> names its tab (and, on the Groups tab, its group) before its fields.
        /// </summary>
        /// <param name="text">The module's source.</param>
        /// <returns>Setting id → location, in declaration order.</returns>
        public static IEnumerable<KeyValuePair<string, MediaTagsLocation>> ParseSectionModule(string text)
        {
            var parts = text.Split("registerSection(");
            // Fields declared in a constant before the sections (`const FAMILY_FIELDS = [ … ];`) belong to the
            // section whose `fields:` names it; any other declared before the sections, to the first section.
            var constants = SectionConstantRegex.Matches(parts[0]).ToDictionary(
                m => m.Groups[1].Value,
                m => SectionFieldIdRegex.Matches(m.Groups[2].Value).Select(f => f.Groups[1].Value).ToList(),
                StringComparer.Ordinal);
            var located = new HashSet<string>(StringComparer.Ordinal);
            MediaTagsLocation? first = null;
            foreach (var section in parts.Skip(1))
            {
                var tab = SectionTabRegex.Match(section);
                if (!tab.Success) continue;
                var group = SectionGroupRegex.Match(section);
                var location = new MediaTagsLocation(tab.Groups[1].Value, group.Success ? group.Groups[1].Value : null);
                first ??= location;
                var named = SectionFieldsConstantRegex.Match(section);
                var ids = SectionFieldIdRegex.Matches(section).Select(m => m.Groups[1].Value)
                    .Concat(named.Success && constants.TryGetValue(named.Groups[1].Value, out var shared) ? shared : Enumerable.Empty<string>());
                foreach (var id in ids)
                {
                    if (located.Add(id)) yield return new KeyValuePair<string, MediaTagsLocation>(id, location);
                }
            }

            if (first == null) yield break;
            foreach (Match field in SectionFieldIdRegex.Matches(parts[0]))
            {
                if (located.Add(field.Groups[1].Value)) yield return new KeyValuePair<string, MediaTagsLocation>(field.Groups[1].Value, first);
            }
        }

        // The Media Tags section modules' sources, in resource-name order.
        private IEnumerable<string> ReadSectionModules()
        {
            var assembly = GetType().Assembly;
            foreach (var name in Infrastructure.Assets.PackedResources.Names(assembly)
                .Where(n => n.StartsWith(MediaTagsSectionPrefix, StringComparison.Ordinal) && n.EndsWith(".js", StringComparison.Ordinal))
                .OrderBy(n => n, StringComparer.Ordinal))
            {
                using var stream = Infrastructure.Assets.PackedResources.Open(assembly, name);
                if (stream == null) continue;
                using var reader = new StreamReader(stream);
                yield return reader.ReadToEnd();
            }
        }

        /// <summary>The setting ids from the last real release before this feature existed. See CheckForNewSettings for when this is used.</summary>
        private ConfigSchemaSnapshot? ReadSeed() => ReadEmbedded<ConfigSchemaSnapshot>(EmbeddedSeedResource);

        private T? ReadEmbedded<T>(string resource)
            where T : class
        {
            try
            {
                using var stream = Infrastructure.Assets.PackedResources.Open(GetType().Assembly, resource);
                if (stream == null)
                {
                    _logger.Warning($"[WhatsNew] Embedded resource not found: {resource}");
                    return null;
                }

                using var reader = new StreamReader(stream);
                return JsonConvert.DeserializeObject<T>(reader.ReadToEnd());
            }
            catch (Exception ex)
            {
                _logger.Error($"[WhatsNew] Failed to read {resource}: {ex.Message}");
                return null;
            }
        }

        private static ConfigSchemaSnapshot? ParseSnapshot(string json)
        {
            try
            {
                return JsonConvert.DeserializeObject<ConfigSchemaSnapshot>(json) is { SettingIds: not null } snapshot ? snapshot : null;
            }
            catch (JsonException)
            {
                return null;
            }
        }

        /// <summary>
        /// Sets a damaged baseline aside and starts a new one that knows every current setting except those still
        /// pending in whats-new.json: what the administrator has not acknowledged stays new, and nothing else becomes new.
        /// </summary>
        private ConfigSchemaSnapshot ReplaceCorruptSnapshot(string currentVersion, List<string> currentIds)
        {
            var aside = SnapshotFilePath + ".corrupt-" + DateTime.UtcNow.ToString("yyyyMMddHHmmss", System.Globalization.CultureInfo.InvariantCulture);
            if (File.Exists(aside)) aside += "-" + Guid.NewGuid().ToString("N")[..8];
            File.Move(SnapshotFilePath, aside);
            _logger.Warning($"[WhatsNew] config-schema-snapshot.json is damaged; it was moved to {aside} and a new baseline is made.");

            var pending = GetState();
            var baseline = new ConfigSchemaSnapshot
            {
                PluginVersion = pending?.PluginVersion ?? currentVersion,
                SettingIds = currentIds.Where(id => pending?.NewSettings?.ContainsKey(id) != true).ToList(),
            };
            WriteSnapshot(baseline);
            return baseline;
        }

        private void WriteSnapshot(ConfigSchemaSnapshot snapshot)
        {
            try
            {
                // A temporary file moved into place: an interrupted write leaves the previous file whole.
                UserConfigurationManager.WriteUserDocument(SnapshotFilePath, Encoding.UTF8.GetBytes(JsonConvert.SerializeObject(snapshot, Formatting.Indented)));
            }
            catch (Exception ex)
            {
                _logger.Error($"[WhatsNew] Failed to write config-schema-snapshot.json: {ex.Message}");
            }
        }

        private void WriteWhatsNew(WhatsNewState state)
        {
            try
            {
                // A temporary file moved into place: an interrupted write leaves the previous file whole.
                UserConfigurationManager.WriteUserDocument(WhatsNewFilePath, Encoding.UTF8.GetBytes(JsonConvert.SerializeObject(state, Formatting.Indented)));
            }
            catch (Exception ex)
            {
                _logger.Error($"[WhatsNew] Failed to write whats-new.json: {ex.Message}");
            }
        }

        private void ClearWhatsNew()
        {
            try
            {
                if (File.Exists(WhatsNewFilePath))
                {
                    File.Delete(WhatsNewFilePath);
                }
            }
            catch (Exception ex)
            {
                _logger.Error($"[WhatsNew] Failed to clear whats-new.json: {ex.Message}");
            }
        }
    }
}
