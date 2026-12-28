using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>Reading Maintainerr's and Reclaimerr's JSON answers, which may hold anything another program wrote.</summary>
    internal static class RemovalToolJson
    {
        /// <summary>A whole number property, or null when it is absent, not a number or out of range (never throws, as <c>TryGetInt32</c> does on a string).</summary>
        internal static int? Int(JsonElement obj, string name)
            => obj.ValueKind == JsonValueKind.Object && obj.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number && value.TryGetInt32(out var number) ? number : null;

        /// <summary>A text property, or null when it is absent or something else.</summary>
        internal static string? Text(JsonElement obj, string name)
            => obj.ValueKind == JsonValueKind.Object && obj.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
    }

    /// <summary>
    /// An answer of the removal tool that is not JSON, or not the kind of answer asked for: a proxy's login page, or
    /// another program at the address. Says which tool was asked (see <see cref="MaintainerrHttp.Describe"/>).
    /// </summary>
    internal sealed class NotToolAnswerException : JsonException
    {
        public NotToolAnswerException(PluginConfiguration config, JsonException? inner = null)
            : base("Not an answer of the removal tool", inner)
        {
            FromReclaimerr = LeavingSoonSources.UsesReclaimerr(config);
        }

        /// <summary>Whether Reclaimerr was asked (else Maintainerr).</summary>
        public bool FromReclaimerr { get; }
    }
}
