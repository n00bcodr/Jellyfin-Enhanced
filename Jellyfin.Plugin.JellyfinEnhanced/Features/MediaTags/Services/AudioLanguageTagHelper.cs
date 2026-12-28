using System;
using System.Collections.Frozen;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.PosterTags.Resolution;
using MediaBrowser.Model.Globalization;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// Maps stream language codes to audio-language tag names and computes tag changes.
    /// Used by <c>AudioLanguageTagsSyncTask</c>, <c>TagCacheService</c> and the <c>audio-language-tags</c> endpoint.
    /// </summary>
    internal static class AudioLanguageTagHelper
    {
        // What may stand in the brackets of a tag JE wrote. Scripts: those that languages are written in more than one of. Regions: by the
        // names this system gives them, the numbers of the two that locales use, and Turkey, which was renamed since the first tags.
        private static readonly FrozenSet<string> Scripts = "Simplified Traditional Adlm Arab Beng Cyrl Deva Guru Hang Hani Hebr Jpan Kore Latn Mong Mtei Olck Telu Tfng Vaii"
            .Split(' ').ToFrozenSet(StringComparer.Ordinal);

        private static readonly FrozenSet<string> Regions = LanguageFlagRules.ValidRegions.Append("xk").Select(GetRegionName)
            .Concat(["Latin America", "001", "150", "Turkey"]).ToFrozenSet(StringComparer.Ordinal);

        /// <summary>
        /// Tag names without the prefix: <c>Base</c> ("English") and, when the code has a
        /// region or script, <c>Variant</c> ("English (United States)").
        /// </summary>
        public static (string Base, string? Variant) GetTagNames(string code, ILocalizationManager localization)
        {
            var parts = code.Trim().ToLowerInvariant().Replace('_', '-').Split('-', StringSplitOptions.RemoveEmptyEntries);
            var baseCode = parts.Length > 0 ? parts[0] : code;

            var baseName = FindLanguage(baseCode, localization)?.DisplayName;
            baseName = string.IsNullOrWhiteSpace(baseName) ? baseCode.ToUpperInvariant() : baseName.Trim();

            string? script = null;
            string? region = null;
            for (var i = 1; i < parts.Length; i++)
            {
                var part = parts[i];
                // Single-letter subtag: extension or private-use section
                if (part.Length == 1) break;
                if (region == null && part.Length == 2 && IsLetters(part))
                {
                    region = part == "uk" ? "gb" : part;
                }
                else if (region == null && part.Length == 3 && IsDigits(part))
                {
                    region = part;
                }
                else if (script == null && part.Length == 4 && IsLetters(part))
                {
                    script = part;
                }
            }

            var qualifiers = new List<string>();
            if (script != null)
            {
                qualifiers.Add(script switch
                {
                    "hans" => "Simplified",
                    "hant" => "Traditional",
                    _ => char.ToUpperInvariant(script[0]) + script[1..]
                });
            }

            if (region != null)
            {
                qualifiers.Add(GetRegionName(region));
            }

            return qualifiers.Count == 0
                ? (baseName, null)
                : (baseName, $"{baseName} ({string.Join(", ", qualifiers)})");
        }

        /// <summary>The configured tag prefix, falling back to the default when blank.</summary>
        public static string GetPrefix(Configuration.PluginConfiguration config) =>
            string.IsNullOrWhiteSpace(config.AudioLanguageTagPrefix) ? "JE Language: " : config.AudioLanguageTagPrefix;

        /// <summary>
        /// The tag list after adding missing audio-language tags and removing those JE wrote
        /// for languages the item no longer has. Null when nothing changes.
        /// </summary>
        public static string[]? BuildUpdatedTags(
            IEnumerable<string>? currentTags,
            IEnumerable<string>? languageCodes,
            string prefix,
            ILocalizationManager localization,
            Dictionary<string, (string Base, string? Variant)>? nameCache = null)
        {
            var desired = new List<string>();
            var codes = languageCodes?.ToArray() ?? Array.Empty<string>();
            foreach (var code in codes)
            {
                (string Base, string? Variant) names;
                if (nameCache == null || !nameCache.TryGetValue(code, out names))
                {
                    names = GetTagNames(code, localization);
                    if (nameCache != null) nameCache[code] = names;
                }

                foreach (var name in new[] { names.Base, names.Variant })
                {
                    if (name == null) continue;
                    var tag = prefix + name;
                    if (!desired.Contains(tag, StringComparer.OrdinalIgnoreCase))
                    {
                        desired.Add(tag);
                    }
                }
            }

            var existing = new List<string>(currentTags ?? Array.Empty<string>());
            var stale = existing
                .Where(t => t.StartsWith(prefix, StringComparison.Ordinal)
                    && !desired.Contains(t, StringComparer.OrdinalIgnoreCase)
                    && IsOwnName(t[prefix.Length..], codes, localization))
                .ToList();
            var missing = desired
                .Where(t => !existing.Contains(t, StringComparer.OrdinalIgnoreCase))
                .ToList();

            if (stale.Count == 0 && missing.Count == 0) return null;

            existing.RemoveAll(t => stale.Contains(t));
            existing.AddRange(missing);
            return existing.ToArray();
        }

        /// <summary>
        /// Whether what follows the prefix is a name <see cref="GetTagNames"/> gives, or gave on an earlier Jellyfin. Any other tag with
        /// the prefix is somebody's own ("Audio: Commentary"), and so is one it is not sure of: taken away, it would be gone for good.
        /// </summary>
        private static bool IsOwnName(string name, string[] codes, ILocalizationManager localization)
        {
            if (localization.GetCultures().Any(language => IsNameOf(language.DisplayName?.Trim(), name))) return true;

            // A language Jellyfin has no name for is its code in capitals. Before Jellyfin 12 that was every one without a two-letter code.
            // Many of those codes are words and abbreviations as well (PAL, NEW), so only the item's own languages count, those JE has a
            // flag for, and what JE once took for a language.
            var end = name.IndexOf(" (", StringComparison.Ordinal);
            var written = end < 0 ? name : name[..end];
            if (written.Length != 3 || !written.All(char.IsAsciiLetterUpper) || !IsNameOf(written, name)) return false;
            var code = written.ToLowerInvariant();
            if (!string.IsNullOrEmpty(FindLanguage(code, localization)?.TwoLetterISOLanguageName)) return false;
            return code is "mul" or "mis" || (code[0] == 'q' && code[1] <= 't')
                || LanguageFlagRules.ResolveFlag(code, string.Empty) != null
                || codes.Any(own => own.Trim().Split('-', '_')[0].Equals(code, StringComparison.OrdinalIgnoreCase));
        }

        /// <summary>Whether a name is this language's, alone or with a script, a region or both in brackets.</summary>
        private static bool IsNameOf(string? language, string name)
        {
            if (string.IsNullOrEmpty(language) || !name.StartsWith(language, StringComparison.Ordinal)) return false;
            if (name.Length == language.Length) return true;
            var rest = name[language.Length..];
            if (!rest.StartsWith(" (", StringComparison.Ordinal) || !rest.EndsWith(')')) return false;
            rest = rest[2..^1];
            var comma = rest.IndexOf(", ", StringComparison.Ordinal);
            return comma < 0 ? Scripts.Contains(rest) || Regions.Contains(rest) : Scripts.Contains(rest[..comma]) && Regions.Contains(rest[(comma + 2)..]);
        }

        private static CultureDto? FindLanguage(string code, ILocalizationManager localization)
        {
            try
            {
                return localization.FindLanguageInfo(code);
            }
            catch
            {
                return null; // an unknown code is its own name
            }
        }

        private static string GetRegionName(string region)
        {
            if (region == "419") return "Latin America";
            if (IsDigits(region)) return region;
            try
            {
                return new RegionInfo(region.ToUpperInvariant()).EnglishName;
            }
            catch (ArgumentException)
            {
                return region.ToUpperInvariant();
            }
        }

        private static bool IsLetters(string s)
        {
            foreach (var c in s) if (c < 'a' || c > 'z') return false;
            return true;
        }

        private static bool IsDigits(string s)
        {
            foreach (var c in s) if (c < '0' || c > '9') return false;
            return true;
        }
    }
}
