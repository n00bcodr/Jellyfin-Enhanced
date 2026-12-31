using System;
using System.Buffers;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    /// <summary>
    /// What someone who is not a Jellyfin administrator sees of the people in Seerr's answers (who requested a title, who
    /// reported an issue or commented on it). Seerr puts the whole account there: the e-mail address, the notification
    /// settings, rights, limits, the account's ids on other servers, and a display name that is the e-mail address when the
    /// account has no other name. Only who it is goes on, so what a later Seerr adds stays here too. Where a title is kept
    /// goes the same way: Seerr adds the addresses it reaches Sonarr, Radarr and Jellyfin at, and a request's folder and profile.
    /// </summary>
    internal static class SeerrPeople
    {
        private static readonly Regex EmailAddress = new(@"[^\s@]@[^\s@]", RegexOptions.CultureInvariant);
        private static readonly string[] NameFields = ["displayName", "username", "plexUsername", "jellyfinUsername"];

        // What no other record has: TMDB's creators and reviewers have names and numbers of their own.
        private static readonly string[] AccountFields = ["displayName", "plexUsername", "jellyfinUsername", "jellyfinUserId", "plexId", "userType"];

        // Who somebody is, as the pages show it.
        private static readonly HashSet<string> ShownFields = new(["id", "displayName", "username", "jellyfinUsername", "avatar"], StringComparer.Ordinal);

        // Of a title: its page in Sonarr or Radarr and in the media server. Of a request: the folder and the profile.
        private static readonly string[] ServerFields =
            ["serviceUrl", "serviceUrl4k", "mediaUrl", "mediaUrl4k", "iOSPlexUrl", "iOSPlexUrl4k", "rootFolder", "profileName"];

        // Most answers hold titles only and go out as they came: one look over the text finds out.
        private static readonly SearchValues<string> Telling = SearchValues.Create(
            ["@", "\\u0040", .. AccountFields.Concat(ServerFields).Append("avatar").Append("settings").Select(field => $"\"{field}\"")], StringComparison.Ordinal);

        /// <summary>Removes people's e-mail addresses and the servers' own addresses from an answer, at any depth.</summary>
        /// <param name="json">Seerr's JSON answer.</param>
        /// <param name="redacted">The answer to send, or an empty string when this returns false.</param>
        /// <param name="rules">The answer is Seerr's override rules: their folder is what the caller's own request is to use.</param>
        /// <returns>False when the answer cannot be read, so it must not be sent.</returns>
        internal static bool TryRedact(string json, out string redacted, bool rules = false)
        {
            redacted = json;
            if (!json.AsSpan().ContainsAny(Telling)) return true;
            try
            {
                var root = JsonNode.Parse(json);
                Redact(root, rules);
                redacted = root?.ToJsonString() ?? json;
                return true;
            }
            catch (Exception ex) when (ex is JsonException or ArgumentException or InvalidOperationException)
            {
                // Not JSON, cut short, or a property given twice.
                redacted = string.Empty;
                return false;
            }
        }

        /// <summary>The name to show for an account: Seerr's own choice, without e-mail addresses.</summary>
        /// <param name="names">The account's names, best first.</param>
        /// <returns>The first one that is a name, or null.</returns>
        internal static string? ShownName(params ReadOnlySpan<string?> names)
        {
            foreach (var name in names)
            {
                if (!string.IsNullOrWhiteSpace(name) && !EmailAddress.IsMatch(name)) return name;
            }

            return null;
        }

        private static void Redact(JsonNode? node, bool rules)
        {
            if (node is JsonArray list)
            {
                foreach (var entry in list) Redact(entry, rules);
                return;
            }

            if (node is not JsonObject record) return;

            record.Remove("email");
            foreach (var field in ServerFields)
            {
                if (!rules || field != "rootFolder") record.Remove(field);
            }

            // Where Seerr sends an account's messages: Discord, Telegram and Pushover ids and tokens.
            if (NameFields.Any(record.ContainsKey)) record.Remove("settings");
            if (AccountFields.Any(record.ContainsKey))
            {
                foreach (var (field, _) in record.ToList())
                {
                    if (!ShownFields.Contains(field)) record.Remove(field);
                }
            }

            var userName = ShownName(Text(record, "jellyfinUsername"));
            foreach (var field in NameFields)
            {
                if (Text(record, field) is { } name && ShownName(name) == null) record[field] = field == "displayName" ? userName : null;
            }

            // A picture on another host has the e-mail address in it as a hash (Gravatar).
            if (Text(record, "avatar") is { } avatar && SeerrAvatarPath.Of(avatar) == null) record["avatar"] = null;

            foreach (var (_, value) in record.ToList()) Redact(value, rules);
        }

        private static string? Text(JsonObject record, string field)
            => record[field] is JsonValue value && value.TryGetValue(out string? text) ? text : null;
    }
}
