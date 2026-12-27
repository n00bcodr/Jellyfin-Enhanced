using System;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    /// <summary>
    /// The Radarr server, quality profile and folder an administrator chose for automatic film requests, as the settings had
    /// them before a save. They are numbers and names that stand for something else in every Seerr, so the settings keep which
    /// one they were chosen in (<see cref="PluginConfiguration.AutoMovieRequestCustomSeerr"/>), and no other is sent them.
    /// </summary>
    internal sealed class AutoMovieChoice
    {
        private static readonly (int Server, int Profile, string Folder) None = (-1, 0, string.Empty);

        private readonly (int Server, int Profile, string Folder) _chosen;
        private readonly string _noted;
        private readonly string _seerr;

        /// <summary>Reads the choice and the Seerr set now. A save can change the settings in place, so this comes before it.</summary>
        /// <param name="stored">The settings.</param>
        internal AutoMovieChoice(PluginConfiguration stored)
        {
            _chosen = In(stored);
            _noted = stored.AutoMovieRequestCustomSeerr ?? string.Empty;
            _seerr = MarkOf(stored.JellyseerrApiKey);
        }

        /// <summary>
        /// Which Seerr an API key is of, without telling the key; empty without one. Seerr makes the key at random for each
        /// installation and keeps it in the same file as its Radarr servers: another one has another, and the same one keeps it
        /// when it moves to another address, gets one more or starts with a new database.
        /// </summary>
        /// <param name="apiKey">Seerr's API key.</param>
        internal static string MarkOf(string? apiKey) => string.IsNullOrWhiteSpace(apiKey)
            ? string.Empty
            : Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(apiKey.Trim()), "automatic film requests"u8), 0, 8);

        /// <summary>Whether there is a choice, and it was made in another Seerr than the one set now.</summary>
        /// <param name="config">The settings.</param>
        internal static bool IsOfAnotherSeerr(PluginConfiguration config)
            => In(config) != None && !string.IsNullOrEmpty(config.AutoMovieRequestCustomSeerr) && config.AutoMovieRequestCustomSeerr != MarkOf(config.JellyseerrApiKey);

        /// <summary>
        /// Seerr's list of its Radarr servers, each with the mark of the Seerr it is of. The settings page stores that with
        /// what is chosen from the list: the settings it read can be of a former one.
        /// </summary>
        /// <param name="servers">Seerr's answer.</param>
        /// <param name="apiKey">The API key it was asked with.</param>
        internal static string Marked(string servers, string apiKey)
        {
            try
            {
                if (JsonNode.Parse(servers) is not JsonArray list) return servers;
                foreach (var server in list.OfType<JsonObject>()) server["seerrMark"] = MarkOf(apiKey);
                return list.ToJsonString();
            }
            catch (Exception ex) when (ex is JsonException or ArgumentException)
            {
                return servers; // Not JSON, or a property given twice.
            }
        }

        /// <summary>
        /// Notes in the settings about to be stored which Seerr their choice was made in. The settings page says it with each
        /// choice, because it may still show the lists of a former one. For a save that does not say it, a choice that comes
        /// together with another Seerr is of that one, and any other stays with the Seerr it was of. A cleared choice leaves
        /// the note, for when it is undone.
        /// </summary>
        /// <param name="next">The settings about to be stored.</param>
        internal void Keep(PluginConfiguration next)
        {
            var said = next.AutoMovieRequestCustomSeerr ?? string.Empty;
            if (said.Length > 0 && said != _noted) return;
            var now = MarkOf(next.JellyseerrApiKey);
            var chosen = In(next);
            var isNew = chosen != _chosen && now != _seerr;
            next.AutoMovieRequestCustomSeerr = chosen == None ? _noted
                : _noted.Length > 0 && !isNew ? _noted
                : isNew || _seerr.Length == 0 ? now : _seerr;
        }

        private static (int Server, int Profile, string Folder) In(PluginConfiguration config) => (
            Math.Max(config.AutoMovieRequestCustomServerId, None.Server),
            Math.Max(config.AutoMovieRequestCustomProfileId, None.Profile),
            config.AutoMovieRequestCustomRootFolder ?? None.Folder);
    }
}
