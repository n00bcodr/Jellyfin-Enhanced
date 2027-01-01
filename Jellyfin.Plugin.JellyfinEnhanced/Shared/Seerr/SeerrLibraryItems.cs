using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using MediaBrowser.Controller.Library;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr
{
    /// <summary>
    /// Seerr names a title's Jellyfin item to everyone, whichever libraries they have. An item the caller cannot open is
    /// marked, so no link leads to it; its id stays, because Seerr's status is read together with it.
    /// </summary>
    internal static class SeerrLibraryItems
    {
        private static readonly string[] IdFields = ["jellyfinMediaId", "jellyfinMediaId4k"];
        private static readonly Regex NamedItem = new("\"jellyfinMediaId(?:4k)?\"\\s*:\\s*\"([^\"]+)\"", RegexOptions.CultureInvariant);

        /// <summary>
        /// How long the items of one answer may keep it waiting when Jellyfin cannot look them up. With a locked database every
        /// question waits for a minute (Jellyfin's default) before it fails, and the browser gives up after 15 seconds.
        /// </summary>
        internal static readonly TimeSpan LongestWait = TimeSpan.FromSeconds(2);

        /// <summary>The clock (tests have their own).</summary>
        internal static TimeProvider Clock { get; set; } = TimeProvider.System;

        /// <summary>Adds <c>jellyfinMediaIdHidden</c> or <c>jellyfinMediaId4kHidden</c> beside each id the caller cannot open.</summary>
        /// <param name="json">Seerr's JSON answer.</param>
        /// <param name="library">
        /// Jellyfin's library. When it cannot say whether the caller may open an item (a locked database) the item stays as Seerr
        /// sent it: the mark only decides about a link, and Jellyfin checks the caller again when it is followed.
        /// </param>
        /// <param name="caller">Who the answer is for; nobody can open nothing.</param>
        /// <param name="logger">Told, once a minute, that items could not be looked up.</param>
        /// <returns>The answer, untouched when the caller can open every item in it.</returns>
        internal static string MarkHidden(string json, ILibraryManager library, User? caller, Logger logger)
        {
            var began = Clock.GetTimestamp();
            bool TimeIsUp() => Clock.GetElapsedTime(began) > LongestWait;
            void Unchecked(Exception ex)
            {
                if (OutageLog.IsNews("Library items of Seerr titles", ex.Message))
                    logger.Warning($"[Seerr] Jellyfin could not look up the item of a Seerr title, so its link is shown unchecked: {ex.Message}");
            }

            bool Opens(Guid itemId)
            {
                try
                {
                    return library.FindItem(itemId, caller!) != null;
                }
                catch (Exception ex)
                {
                    Unchecked(ex);
                    return true;
                }
            }

            var named = NamedItem.Matches(json).Select(match => match.Groups[1].Value).Distinct(StringComparer.Ordinal)
                .Select(text => (Text: text, IsId: Guid.TryParse(text, out var id), Id: id)).Where(item => item.IsId).ToList();
            if (named.Count == 0) return json;
            HashSet<Guid> open;
            try
            {
                open = caller == null ? [] : VisibleItems.Openable(library, caller, named.Select(item => item.Id));
            }
            catch (Exception ex)
            {
                // One of them may be the reason: each is asked about alone, for as long as there is time.
                if (TimeIsUp()) Unchecked(ex);
                open = named.Select(item => item.Id).Where(id => id != Guid.Empty && (TimeIsUp() || Opens(id))).ToHashSet();
            }

            var hidden = named.Where(item => !open.Contains(item.Id)).Select(item => item.Text).ToHashSet(StringComparer.Ordinal);
            if (hidden.Count == 0) return json;
            try
            {
                var root = JsonNode.Parse(json);
                Mark(root, hidden);
                return root?.ToJsonString() ?? json;
            }
            catch (Exception ex) when (ex is JsonException or ArgumentException or InvalidOperationException)
            {
                return json; // not JSON, cut short, or a property given twice: whoever reads it next decides
            }
        }

        private static void Mark(JsonNode? node, HashSet<string> hidden)
        {
            if (node is JsonArray list)
            {
                foreach (var entry in list) Mark(entry, hidden);
                return;
            }

            if (node is not JsonObject record) return;
            foreach (var (_, value) in record.ToList()) Mark(value, hidden);
            foreach (var field in IdFields)
            {
                if (record[field] is JsonValue value && value.TryGetValue(out string? id) && hidden.Contains(id)) record[field + "Hidden"] = true;
            }
        }
    }
}
