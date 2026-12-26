using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Text.Json;
using Jellyfin.Extensions.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Settings
{
    /// <summary>
    /// What <c>POST admin/settings</c> accepts from the configuration page: which settings it may write, and what each
    /// value must be. A full save corrects an odd value quietly; here the page shows the administrator what was
    /// saved, so a value the save would replace is refused instead.
    /// </summary>
    public static class ConfigurationPageFields
    {
        // Written by the server for itself; a settings page has no business changing them.
        private static readonly string[] ServerOwned =
        {
            nameof(PluginConfiguration.AnalyticsInstallId),
            nameof(PluginConfiguration.AnalyticsInstallSecret),
            nameof(PluginConfiguration.AnalyticsForbiddenSinceLastSuccess),
            nameof(PluginConfiguration.CustomTagRuleKey),
        };

        // Lists stored as JSON text whose entries carry the API key of each instance.
        private static readonly string[] KeyedInstances =
        {
            nameof(PluginConfiguration.SonarrInstances),
            nameof(PluginConfiguration.RadarrInstances),
        };

        // The limits of the page's number boxes. The Media Tags fields have their own contract (MediaTagsPageFields).
        private static readonly Dictionary<string, (int Min, int Max)> Ranges = new(StringComparer.Ordinal)
        {
            [nameof(PluginConfiguration.ToastDuration)] = (0, int.MaxValue),
            [nameof(PluginConfiguration.HelpPanelAutocloseDelay)] = (0, int.MaxValue),
            [nameof(PluginConfiguration.MaintenanceModeDurationMinutes)] = (0, 525600),
            [nameof(PluginConfiguration.AnalyticsReportIntervalDays)] = (7, 30),
            [nameof(PluginConfiguration.MdblistFetchReserve)] = (1, 100000),
            [nameof(PluginConfiguration.SpoilerBlurIntensity)] = (5, 100),
            [nameof(PluginConfiguration.LeavingSoonRefreshHours)] = (1, 168),
            [nameof(PluginConfiguration.DownloadsPollIntervalSeconds)] = (30, 300),
            [nameof(PluginConfiguration.ArrBridgeStableSeconds)] = (0, 60),
            [nameof(PluginConfiguration.ArrBridgeMetadataWaitMinutes)] = (1, 120),
            [nameof(PluginConfiguration.AutoSeasonRequestThresholdValue)] = (1, 20),
            [nameof(PluginConfiguration.AutoMovieRequestMinutesWatched)] = (1, 180),
            [nameof(PluginConfiguration.SeerrScanDebounceSeconds)] = (5, 3600),
            [nameof(PluginConfiguration.WatchlistMemoryRetentionDays)] = (1, 3650),
            [nameof(PluginConfiguration.JellyseerrResponseCacheTtlMinutes)] = (1, int.MaxValue),
            [nameof(PluginConfiguration.JellyseerrUserIdCacheTtlMinutes)] = (1, int.MaxValue),
        };

        /// <summary>Gets every setting the configuration page may save one at a time.</summary>
        public static IReadOnlySet<string> Allowed { get; } = typeof(PluginConfiguration)
            .GetProperties(BindingFlags.Public | BindingFlags.Instance)
            .Where(p => p.DeclaringType == typeof(PluginConfiguration) && p.GetSetMethod() != null && p.GetIndexParameters().Length == 0)
            .Select(p => p.Name)
            .Where(n => !ServerOwned.Contains(n) && !n.StartsWith("AnalyticsLast", StringComparison.Ordinal))
            .ToHashSet(StringComparer.Ordinal);

        /// <summary>Whether a setting's value is a credential, or a list that carries one: it is never sent back.</summary>
        /// <param name="field">The field name.</param>
        /// <returns>True for a credential.</returns>
        public static bool HoldsSecret(string field) => MediaTagsPortable.IsSecret(field) || KeyedInstances.Contains(field);

        /// <summary>Reads one setting's value and checks it: its type, its range, and the contract of a field that has one.</summary>
        /// <param name="property">The PluginConfiguration property (one of <see cref="Allowed"/>).</param>
        /// <param name="value">The value as JSON.</param>
        /// <param name="normalized">The value to store.</param>
        /// <param name="error">Why the value was refused; null when it is not the property's type.</param>
        /// <returns>True when the value is accepted.</returns>
        public static bool TryRead(PropertyInfo property, JsonElement value, out object? normalized, out string? error)
        {
            if (MediaTagsPageFields.Allowed.Contains(property.Name)) return PluginConfigurationPatch.TryRead(property, value, out normalized, out error);

            normalized = null;
            error = null;
            object? read;
            try
            {
                read = value.Deserialize(property.PropertyType, JsonDefaults.Options);
            }
            catch (Exception ex) when (ex is JsonException or NotSupportedException or ArgumentException or InvalidOperationException)
            {
                return false;
            }

            // The readers of a text or a list count on there being one.
            if (read == null && new NullabilityInfoContext().Create(property).WriteState != NullabilityState.Nullable) return false;
            if (read is IEnumerable<object?> entries && entries.Contains(null)) return false;

            if (read is int number && Ranges.TryGetValue(property.Name, out var range) && (number < range.Min || number > range.Max))
            {
                error = range.Max == int.MaxValue ? $"must be at least {range.Min}" : $"must be between {range.Min} and {range.Max}";
                return false;
            }

            if (property.Name == nameof(PluginConfiguration.JellyseerrAllowedTagExclusionPatterns)
                && new SeerrAllowedTagExclusions((string?)read).Error is string pattern)
            {
                error = pattern.TrimEnd('.');
                return false;
            }

            normalized = read;
            return true;
        }

        /// <summary>
        /// Checks the settings whose value is only right beside others (the removal tools: at most one is on, and their
        /// addresses, keys and header name), which a full save would put back or correct after the fact.
        /// </summary>
        /// <param name="next">The configuration about to be stored; its removal tool settings are trimmed.</param>
        /// <param name="current">The stored configuration.</param>
        /// <param name="changed">The settings the request names.</param>
        /// <returns>Why the change is refused (never with a value), or null.</returns>
        public static string? Refuse(PluginConfiguration next, PluginConfiguration current, IEnumerable<string> changed)
        {
            if (!changed.Any(n => n.StartsWith("Reclaimerr", StringComparison.Ordinal) || n.StartsWith("LeavingSoon", StringComparison.Ordinal))) return null;
            var problems = LeavingSoonSources.NormalizeSource(next, current);
            return problems.Count == 0 ? null : string.Join(". ", problems) + ".";
        }
    }
}
