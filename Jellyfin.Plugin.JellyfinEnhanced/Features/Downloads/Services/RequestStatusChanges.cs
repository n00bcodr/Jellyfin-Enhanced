using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.HiddenContent;
using Newtonsoft.Json.Linq;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Downloads.Services
{
    /// <summary>
    /// Works out which of a user's own Seerr requests were approved, declined or became available since
    /// they last opened the Requests page (#1182). It compares each request's status with the one seen
    /// then, because Seerr's updatedAt also moves when a request is only edited.
    /// </summary>
    internal static class RequestStatusChanges
    {
        public const string FileName = "requests-seen.json";

        /// <summary>How many of the user's most recently changed requests are looked at.</summary>
        public const int WindowSize = 100;

        private const string Pending = "pending";
        private const string Approved = "approved";
        private const string Declined = "declined";
        private const string Available = "available";
        private const string Other = "other";

        /// <summary>One request as the badge sees it.</summary>
        /// <param name="Id">Seerr request id.</param>
        /// <param name="State">The status the badge compares.</param>
        /// <param name="UpdatedAt">When Seerr last changed the request.</param>
        /// <param name="ModifiedBy">Seerr id of whoever last acted on it; the requester's own id when it was auto-approved.</param>
        /// <param name="Type">Seerr request media type ("movie" or "tv").</param>
        /// <param name="TmdbId">TMDB id of the requested title, for Hidden Content filtering.</param>
        /// <param name="LibraryItemId">Visible Jellyfin library item id for this copy (HD or 4K), null when absent or hidden.</param>
        public sealed record Entry(
            int Id,
            string State,
            DateTime? UpdatedAt,
            int? ModifiedBy,
            string? Type = null,
            int? TmdbId = null,
            string? LibraryItemId = null);

        /// <summary>Reads the rows of a Seerr request list.</summary>
        /// <param name="results">The <c>results</c> array.</param>
        /// <returns>One entry per row that has an id.</returns>
        public static List<Entry> Read(JArray? results)
        {
            var entries = new List<Entry>();
            foreach (var row in results?.OfType<JObject>() ?? Enumerable.Empty<JObject>())
            {
                if (row["id"]?.Value<int?>() is not int id) continue;
                var media = row["media"] as JObject;
                var is4k = row["is4k"]?.Value<bool?>() ?? false;
                var itemField = is4k ? "jellyfinMediaId4k" : "jellyfinMediaId";
                var libraryItemId = media?[itemField + "Hidden"] == null ? media?[itemField]?.Value<string>() : null;
                var type = row["type"]?.Value<string>();
                entries.Add(new Entry(
                    id,
                    StateOf(type, row["status"]?.Value<int?>(), media?[is4k ? "status4k" : "status"]?.Value<int?>()),
                    row["updatedAt"]?.Value<DateTime?>()?.ToUniversalTime(),
                    (row["modifiedBy"] as JObject)?["id"]?.Value<int?>(),
                    type,
                    media?["tmdbId"]?.Value<int?>(),
                    libraryItemId));
            }

            return entries;
        }

        /// <summary>
        /// The status of one request. A failed one (Seerr could not reach Radarr or Sonarr) was still approved.
        /// A show's own availability says nothing about the seasons asked for, so only a completed request counts there.
        /// </summary>
        private static string StateOf(string? type, int? requestStatus, int? mediaStatus)
        {
            // Request: 1 pending, 2 approved, 3 declined, 4 failed, 5 completed. Media: 5 available, 7 deleted.
            if (requestStatus == 1) return Pending;
            if (requestStatus == 3) return Declined;
            if (requestStatus == 5)
            {
                // Seerr also completes a request when its media is deleted, and leaves it completed while a newer
                // request for the same title is under way: only media that is there (4 partly, for a show) counts.
                return mediaStatus == 5 || (mediaStatus == 4 && type == "tv") ? Available : Other;
            }

            if (mediaStatus == 7) return Other;
            if (mediaStatus == 5 && type != "tv") return Available;
            return requestStatus is 2 or 4 ? Approved : Other;
        }

        /// <summary>Counts the requests whose status changed since <paramref name="seen"/>.</summary>
        /// <param name="entries">The user's requests now.</param>
        /// <param name="seen">What they saw last time.</param>
        /// <returns>The number for the badge.</returns>
        public static int Count(IEnumerable<Entry> entries, RequestsSeen seen) => entries.Count(entry => IsNews(entry, seen));

        private static bool IsNews(Entry entry, RequestsSeen seen)
        {
            if (entry.State is not (Approved or Declined or Available)) return false;

            // Their own doing: auto-approved, or a manager deciding on their own request.
            if (entry.State != Available && entry.ModifiedBy == seen.SeerrUserId) return false;

            if (seen.States != null && seen.States.TryGetValue(Key(entry), out var before))
            {
                return entry.State switch
                {
                    // Going back to approved (a file was removed) is not an approval.
                    Approved => before is Pending or Declined,
                    // Fulfilled once, deleted, and back through a newer request: that one is counted instead.
                    Available => before is not (Available or Other),
                    _ => before != entry.State,
                };
            }

            // Not in the last snapshot: made since, or older than the window it covered and changed since.
            // SeenUpTo is Seerr's own time, so the two servers' clocks need not agree.
            if (seen.SeenUpTo is DateTime upTo && !(entry.UpdatedAt >= upTo)) return false;
            return entry.State != Approved || entry.ModifiedBy != null;
        }

        /// <summary>Records the current statuses as seen.</summary>
        /// <param name="seen">The stored document to update.</param>
        /// <param name="seerrUserId">The Seerr user the requests belong to.</param>
        /// <param name="seerrSource">The Seerr server identity (address and key digest).</param>
        /// <param name="database">The mark of the database they are from, or null when nobody said.</param>
        /// <param name="entries">The user's requests now.</param>
        /// <returns>1 when the document changed, else 0 (the caller then skips the write).</returns>
        public static int MarkSeen(RequestsSeen seen, int seerrUserId, string seerrSource, string? database, IReadOnlyCollection<Entry> entries)
        {
            var states = new Dictionary<string, string>();
            foreach (var entry in entries) states[Key(entry)] = entry.State;
            var upTo = entries.Max(entry => entry.UpdatedAt) ?? seen.SeenUpTo;

            if (seen.SeerrUserId == seerrUserId
                && string.Equals(seen.Seerr, seerrSource, StringComparison.Ordinal)
                && (database == null || string.Equals(seen.Database, database, StringComparison.Ordinal))
                && seen.SeenUpTo == upTo
                && seen.States != null
                && seen.States.Count == states.Count
                && states.All(pair => seen.States.TryGetValue(pair.Key, out var state) && state == pair.Value))
            {
                return 0;
            }

            seen.SeerrUserId = seerrUserId;
            seen.Seerr = seerrSource;
            seen.Database = database;
            seen.SeenUpTo = upTo;
            seen.States = states;
            return 1;
        }

        /// <summary>
        /// Goes on in this database. What was seen in another one is of other requests: it is put by, for when that database is back
        /// (somebody puts back a backup), and taken out again then. In a database that is not known, what changed after everything seen
        /// is news; without a request seen there is nothing to tell that by, and it begins as on the first day.
        /// </summary>
        /// <param name="seen">What they saw last time; afterwards what they saw in this database.</param>
        /// <param name="seerrUserId">The Seerr user the requests belong to here.</param>
        /// <param name="database">The mark of the database that answers now, or null when nobody said: then nothing changes.</param>
        /// <returns>Whether the document changed.</returns>
        public static bool GoOnIn(ref RequestsSeen seen, int seerrUserId, string? database)
        {
            if (database == null || string.Equals(seen.Database, database, StringComparison.Ordinal)) return false;
            if (seen.Database != null)
            {
                var (left, before) = (seen, seen.Former);
                seen = before != null && string.Equals(before.Database, database, StringComparison.Ordinal) ? before : new RequestsSeen
                {
                    SeerrUserId = left.SeenUpTo == null ? 0 : seerrUserId,
                    Seerr = left.Seerr,
                    // Later than the newest request seen: that one can be here too, in an older copy.
                    SeenUpTo = left.SeenUpTo?.AddTicks(1),
                };
                // Only the last one is kept.
                left.Former = null;
                seen.Former = left;
            }

            seen.Database = database;
            return true;
        }

        private static string Key(Entry entry) => entry.Id.ToString(CultureInfo.InvariantCulture);

        /// <summary>
        /// Mirrors the Requests page's Hidden Content filtering (<c>filterRequestItems</c> in
        /// <c>client/src/features/hidden-content/hidden-content-data.ts</c>): global hides matched by TMDB id + kind
        /// or by visible Jellyfin item id are left out while Hidden Content and its Requests filter are on.
        /// </summary>
        internal sealed class HiddenFilter
        {
            private readonly HashSet<string> _itemIds;
            private readonly HashSet<(string Kind, string TmdbId)> _tmdbTitles;

            private HiddenFilter(HashSet<string> itemIds, HashSet<(string Kind, string TmdbId)> tmdbTitles)
            {
                _itemIds = itemIds;
                _tmdbTitles = tmdbTitles;
            }

            public bool HasHiddenIds => _itemIds.Count > 0;

            public static HiddenFilter? Build(UserHiddenContent? doc, PluginConfiguration config)
            {
                if (!config.HiddenContentEnabled || doc?.Items == null || doc.Items.Count == 0)
                    return null;

                var settings = doc.Settings ?? HiddenContentDefaults.BuildHcDefaultSettings(config);
                if (!settings.Enabled || !settings.FilterRequests)
                    return null;

                var itemIds = new HashSet<string>(StringComparer.Ordinal);
                var tmdbTitles = new HashSet<(string Kind, string TmdbId)>();

                foreach (var entry in doc.Items.Values)
                {
                    if (entry == null) continue;
                    var scope = string.IsNullOrEmpty(entry.HideScope) ? "global" : entry.HideScope;
                    if (!string.Equals(scope, "global", StringComparison.OrdinalIgnoreCase)) continue;

                    if (!string.IsNullOrWhiteSpace(entry.ItemId))
                        itemIds.Add(NormalizeId(entry.ItemId));

                    if (!string.IsNullOrWhiteSpace(entry.TmdbId))
                    {
                        var tmdb = entry.TmdbId.Trim();
                        foreach (var kind in TmdbKinds(entry.Type))
                            tmdbTitles.Add((kind, tmdb));
                    }
                }

                return itemIds.Count == 0 && tmdbTitles.Count == 0 ? null : new HiddenFilter(itemIds, tmdbTitles);
            }

            public IEnumerable<Entry> KeepVisible(IEnumerable<Entry> entries)
                => entries.Where(entry => !IsHidden(entry));

            private bool IsHidden(Entry entry)
            {
                if (entry.TmdbId is int tmdb && tmdb > 0)
                {
                    var key = tmdb.ToString(CultureInfo.InvariantCulture);
                    foreach (var kind in TmdbKinds(entry.Type))
                    {
                        if (_tmdbTitles.Contains((kind, key))) return true;
                    }
                }

                return !string.IsNullOrWhiteSpace(entry.LibraryItemId)
                    && _itemIds.Contains(NormalizeId(entry.LibraryItemId));
            }

            private static string NormalizeId(string id) => id.Replace("-", string.Empty, StringComparison.Ordinal).ToLowerInvariant();

            private static readonly string[] MovieOnly = ["movie"];
            private static readonly string[] TvOnly = ["tv"];
            private static readonly string[] Both = ["movie", "tv"];

            private static string[] TmdbKinds(string? type)
            {
                return (type ?? string.Empty).ToLowerInvariant() switch
                {
                    "movie" or "collection" => MovieOnly,
                    "series" or "tv" => TvOnly,
                    "episode" or "season" or "person" => [],
                    _ => Both,
                };
            }
        }
    }
}
