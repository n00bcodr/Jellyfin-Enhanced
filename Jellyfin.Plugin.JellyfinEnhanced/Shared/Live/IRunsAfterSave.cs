using System;
using System.Security.Cryptography;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Live
{
    /// <summary>
    /// A task whose last result is out of date once its settings change. The plugin runs it once
    /// after a save that changed what <see cref="Uses"/> gives, and after no other.
    /// </summary>
    internal interface IRunsAfterSave
    {
        /// <summary>The settings a run would use.</summary>
        /// <param name="config">The configuration.</param>
        /// <returns>Equal for two configurations a run does the same for (see <see cref="Settings"/>); null while the feature is off.</returns>
        string? Uses(PluginConfiguration config);

        /// <summary>A hash of settings: they may hold API keys, so the values themselves are never kept.</summary>
        /// <param name="values">The settings.</param>
        /// <returns>The hash.</returns>
        static string Settings(params object?[] values) => Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(values)));
    }
}
