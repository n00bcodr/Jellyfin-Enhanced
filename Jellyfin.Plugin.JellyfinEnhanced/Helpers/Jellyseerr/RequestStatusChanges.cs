using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Newtonsoft.Json.Linq;

namespace Jellyfin.Plugin.JellyfinEnhanced.Helpers.Jellyseerr
{
    /// <summary>
    /// Works out which of a user's own Seerr requests were approved, declined or became available since
    /// they last opened the Requests page (#1182). It compares each request's status with the one seen
    /// then, because Seerr's updatedAt also moves when a request is only edited.
    /// </summary>
    public static class RequestStatusChanges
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
        public sealed record Entry(int Id, string State, DateTime? UpdatedAt, int? ModifiedBy);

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
                entries.Add(new Entry(
                    id,
                    StateOf(row["type"]?.Value<string>(), row["status"]?.Value<int?>(), media?[is4k ? "status4k" : "status"]?.Value<int?>()),
                    row["updatedAt"]?.Value<DateTime?>()?.ToUniversalTime(),
                    (row["modifiedBy"] as JObject)?["id"]?.Value<int?>()));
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

            if (seen.States.TryGetValue(Key(entry), out var before))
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
        /// <param name="entries">The user's requests now.</param>
        /// <returns>1 when the document changed, else 0 (the caller then skips the write).</returns>
        public static int MarkSeen(RequestsSeen seen, int seerrUserId, IReadOnlyCollection<Entry> entries)
        {
            var states = new Dictionary<string, string>();
            foreach (var entry in entries) states[Key(entry)] = entry.State;
            var upTo = entries.Max(entry => entry.UpdatedAt);

            if (seen.SeerrUserId == seerrUserId && seen.SeenUpTo == upTo && seen.States.Count == states.Count
                && states.All(pair => seen.States.TryGetValue(pair.Key, out var state) && state == pair.Value))
            {
                return 0;
            }

            seen.SeerrUserId = seerrUserId;
            seen.SeenUpTo = upTo;
            seen.States = states;
            return 1;
        }

        private static string Key(Entry entry) => entry.Id.ToString(CultureInfo.InvariantCulture);
    }
}
