using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;

namespace Jellyfin.Plugin.JellyfinEnhanced.Configuration
{
    /// <summary>
    /// How award images are drawn: each award's size, how several share a poster and which award comes first. Shared by the
    /// admin page's field check, the public configuration and native posters (web: layout/large-awards.ts).
    /// </summary>
    public static class AwardImageSettings
    {
        /// <summary>Every award image large, one above the other from the corner.</summary>
        public const string Stack = "stack";

        /// <summary>Every award image large, side by side from the corner.</summary>
        public const string Row = "row";

        /// <summary>Only the first award with an image large; the others keep their text tags.</summary>
        public const string Single = "single";

        /// <summary>The smallest and largest image size, in percent of the card's shorter side. An award without a size stays as tall as the tags.</summary>
        public const int MinSize = 10;

        public const int MaxSize = 50;

        public static readonly IReadOnlyList<string> Arrangements = new[] { Stack, Row, Single };

        /// <summary>Every award, in the order a poster shows them until the administrator picks another.</summary>
        public static readonly IReadOnlyList<string> DefaultOrder = new[] { "oscar", "emmy", "imdbTop250", "letterboxdTop250", "certifiedFresh" };

        /// <summary>The longest sizes document the admin page may save.</summary>
        public const int MaxSizesLength = 512;

        /// <summary>
        /// The sizes a stored document ({"oscar":40,"imdbTop250":20}) gives, limited to the known awards and the range,
        /// without the awards that stay as tall as the tags. An unreadable document gives none.
        /// </summary>
        public static IReadOnlyDictionary<string, int> ParseSizes(string? json)
        {
            var sizes = new Dictionary<string, int>(StringComparer.Ordinal);
            if (string.IsNullOrWhiteSpace(json)) return sizes;
            try
            {
                using var doc = JsonDocument.Parse(json);
                if (doc.RootElement.ValueKind != JsonValueKind.Object) return sizes;
                foreach (var id in DefaultOrder)
                {
                    if (doc.RootElement.TryGetProperty(id, out var value) && value.ValueKind == JsonValueKind.Number && value.TryGetInt32(out var size) && size > 0)
                        sizes[id] = Math.Clamp(size, MinSize, MaxSize);
                }
            }
            catch (JsonException)
            {
                // Edited by hand: every award stays as tall as the tags.
            }

            return sizes;
        }

        /// <summary>The document in one spelling, or null when no award has a size.</summary>
        public static string? NormalizeSizes(string? json)
        {
            var sizes = ParseSizes(json);
            return sizes.Count == 0 ? null : JsonSerializer.Serialize(sizes);
        }

        /// <summary>Whether a document from the admin page holds only known awards, each 0 or within the range.</summary>
        public static bool TryValidateSizes(string? json, out string? error)
        {
            error = null;
            if (string.IsNullOrWhiteSpace(json)) return true;
            try
            {
                using var doc = JsonDocument.Parse(json);
                if (doc.RootElement.ValueKind == JsonValueKind.Object && doc.RootElement.EnumerateObject().All(p => DefaultOrder.Contains(p.Name)
                    && p.Value.ValueKind == JsonValueKind.Number && p.Value.TryGetInt32(out var size) && (size == 0 || size is >= MinSize and <= MaxSize))) return true;
            }
            catch (JsonException)
            {
                // Reported below.
            }

            error = $"must give awards of {string.Join(", ", DefaultOrder)} a size of 0 or between {MinSize} and {MaxSize}";
            return false;
        }

        /// <summary>The known arrangement a value spells, or <see cref="Stack"/>.</summary>
        public static string NormalizeArrangement(string? value)
            => Arrangements.FirstOrDefault(a => string.Equals(a, value?.Trim(), StringComparison.OrdinalIgnoreCase)) ?? Stack;

        /// <summary>Every award once: the known ones in the chosen order, then the rest in <see cref="DefaultOrder"/>.</summary>
        public static string[] NormalizeOrder(IEnumerable<string?>? order)
            => (order ?? Array.Empty<string?>()).Where(id => id != null && DefaultOrder.Contains(id)).Select(id => id!)
                .Concat(DefaultOrder).Distinct(StringComparer.Ordinal).ToArray();
    }
}
