using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net.Http;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// What an administrator needs to see about Reclaimerr beside the Leaving soon list, read through its token API and cached for a
    /// few seconds: the titles whose deletion is <b>on hold</b> (a cleanup candidate held by a protection, a pending request, a
    /// schedule or missing rule data, and a scheduled deletion that is blocked or failed, which stays until someone reschedules or
    /// cancels it) and what was <b>removed lately</b> (Reclaimerr's own <c>candidate.deleted</c> and <c>candidate.moved</c> events).
    /// Read only: nothing here changes anything in Reclaimerr.
    /// </summary>
    public sealed class ReclaimerrOverview
    {
        /// <summary>How long an answer is reused, so a page polled by several administrators asks Reclaimerr once.</summary>
        private static readonly TimeSpan CacheTtl = TimeSpan.FromSeconds(20);

        /// <summary>How far back "removed lately" reads, and the most entries it gives.</summary>
        private const int RemovedDays = 30;
        private const int RemovedMax = 50;

        /// <summary>Most event pages read per type (200 events each); a window with more is read only as far as this.</summary>
        private const int EventPages = 25;

        /// <summary>Most pages read of a held list (200 each).</summary>
        private const int HeldPages = 10;

        private static readonly string[] RemovedTypes = { "candidate.deleted", "candidate.moved" };

        private readonly IHttpClientFactory _http;
        private readonly Logger _logger;
        private readonly object _sync = new();
        private (string Key, DateTimeOffset At, IReadOnlyList<HeldEntry> Items)? _held;
        private (string Key, DateTimeOffset At, IReadOnlyList<RemovedEntry> Items)? _removed;
        private long _generation;

        internal TimeSpan Timeout { get; set; } = TimeSpan.FromSeconds(30);

        /// <summary>The clock (tests move it).</summary>
        internal Func<DateTimeOffset> Now { get; set; } = () => DateTimeOffset.UtcNow;

        public ReclaimerrOverview(IHttpClientFactory http, Logger logger)
        {
            _http = http;
            _logger = logger;
        }

        /// <summary>One reason a deletion is held: Reclaimerr's code, and the season or episode it names when it is about one.</summary>
        public sealed record HoldReason(
            [property: JsonPropertyName("code")] string Code,
            [property: JsonPropertyName("seasonNumber")] int? SeasonNumber,
            [property: JsonPropertyName("episodeNumber")] int? EpisodeNumber);

        /// <summary>
        /// A deletion on hold. <see cref="Kind"/> is <c>candidate</c> (a cleanup timer held by <see cref="Reasons"/>) or <c>schedule</c>
        /// (a scheduled deletion that is <c>blocked</c> or <c>failed</c>, with Reclaimerr's own <see cref="Error"/> when it gave one).
        /// <see cref="ItemIds"/> are the Jellyfin ids Reclaimerr lists for it (a candidate has none); the controller keeps the first this server has.
        /// </summary>
        public sealed record HeldEntry(
            [property: JsonPropertyName("kind")] string Kind,
            [property: JsonPropertyName("id")] int Id,
            [property: JsonPropertyName("title")] string Title,
            [property: JsonPropertyName("year")] int? Year,
            [property: JsonPropertyName("mediaType")] string MediaType,
            [property: JsonPropertyName("scope")] string? Scope,
            [property: JsonPropertyName("seasonNumber")] int? SeasonNumber,
            [property: JsonPropertyName("episodeNumber")] int? EpisodeNumber,
            [property: JsonPropertyName("state")] string State,
            [property: JsonPropertyName("reasons")] IReadOnlyList<HoldReason> Reasons,
            [property: JsonPropertyName("error")] string? Error,
            [property: JsonPropertyName("size")] long? Size,
            [property: JsonPropertyName("at")] string? At,
            [property: JsonIgnore] IReadOnlyList<Guid> ItemIds,
            [property: JsonPropertyName("itemId")] string? ItemId = null);

        /// <summary>
        /// A title Reclaimerr removed (<c>deleted</c>) or moved (<c>moved</c>), newest first. Reclaimerr's file events carry only the title,
        /// type and season or episode: no size, and always the system as the actor (whoever started it), so neither is shown.
        /// </summary>
        public sealed record RemovedEntry(
            [property: JsonPropertyName("id")] string Id,
            [property: JsonPropertyName("action")] string Action,
            [property: JsonPropertyName("at")] string At,
            [property: JsonPropertyName("title")] string Title,
            [property: JsonPropertyName("mediaType")] string? MediaType,
            [property: JsonPropertyName("seasonNumber")] int? SeasonNumber,
            [property: JsonPropertyName("episodeNumber")] int? EpisodeNumber,
            [property: JsonIgnore] long? TmdbId = null,
            [property: JsonPropertyName("version")] bool VersionOnly = false);

        /// <summary>
        /// The deletions on hold: held cleanup candidates (<c>candidates:read</c>) and blocked or failed scheduled deletions
        /// (<c>scheduled_deletions:read</c>), candidates first. A list the token may not read is skipped with its reason in
        /// <paramref name="problems"/>, so one missing scope does not hide the other.
        /// </summary>
        public async Task<IReadOnlyList<HeldEntry>> HeldAsync(PluginConfiguration config, List<string> problems, CancellationToken token)
        {
            var key = ReclaimerrApi.SourceId(config);
            long generation;
            lock (_sync)
            {
                if (_held is { } kept && kept.Key == key && Now() - kept.At < CacheTtl) return kept.Items;
                generation = _generation;
            }

            var all = new List<HeldEntry>();
            var complete = true;
            try
            {
                var (rows, done) = await ReclaimerrApi.ListPagesAsync(_http, config, "/api/v1/candidates?auto_delete_state=blocked", HeldPages, Timeout, null, token).ConfigureAwait(false);
                all.AddRange(ParseHeldCandidates(rows));
                complete &= done;
            }
            catch (Exception ex) when (ex is not OperationCanceledException || !token.IsCancellationRequested)
            {
                complete = false;
                problems.Add("Held cleanup candidates could not be read: " + Describe(ex));
            }

            try
            {
                var (rows, done) = await ReclaimerrApi.ListPagesAsync(_http, config, "/api/v1/scheduled-deletions", HeldPages, Timeout, null, token).ConfigureAwait(false);
                all.AddRange(ParseHeldSchedules(rows));
                complete &= done;
            }
            catch (Exception ex) when (ex is not OperationCanceledException || !token.IsCancellationRequested)
            {
                complete = false;
                problems.Add("Blocked scheduled deletions could not be read: " + Describe(ex));
            }

            // A partial answer is shown but not kept, so the next look asks again.
            if (complete) lock (_sync) { if (generation == _generation) _held = (key, Now(), all); }
            return all;
        }

        /// <summary>
        /// Titles Reclaimerr removed or moved in the last <see cref="RemovedDays"/> days, newest first (at most <see cref="RemovedMax"/>),
        /// from its event feed (<c>events:read</c>). The feed is oldest first, so it is read to its end through the cursor.
        /// </summary>
        public async Task<IReadOnlyList<RemovedEntry>> RemovedAsync(PluginConfiguration config, CancellationToken token)
        {
            var key = ReclaimerrApi.SourceId(config);
            long generation;
            lock (_sync)
            {
                if (_removed is { } kept && kept.Key == key && Now() - kept.At < CacheTtl) return kept.Items;
                generation = _generation;
            }

            await ReclaimerrApi.EnsureSupportedAsync(_http, config, Timeout, null, token).ConfigureAwait(false);
            var since = Now().AddDays(-RemovedDays).ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);
            var found = new List<RemovedEntry>();
            foreach (var type in RemovedTypes)
            {
                string? cursor = null;
                for (var page = 0; page < EventPages; page++)
                {
                    var path = "/api/v1/events?limit=200&event_type=" + Uri.EscapeDataString(type) + "&occurred_after=" + Uri.EscapeDataString(since)
                        + (cursor == null ? string.Empty : "&cursor=" + Uri.EscapeDataString(cursor));
                    using var doc = await ReclaimerrApi.TokenAsync(_http, config, HttpMethod.Get, path, null, Timeout, null, token).ConfigureAwait(false);
                    var root = doc.RootElement;
                    if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("items", out var items) || items.ValueKind != JsonValueKind.Array) throw new FormatException("Not a Reclaimerr event list.");
                    found.AddRange(ParseRemoved(items.EnumerateArray()));
                    var more = root.TryGetProperty("has_more", out var hm) && hm.ValueKind == JsonValueKind.True;
                    var next = root.TryGetProperty("next_cursor", out var nc) && nc.ValueKind == JsonValueKind.String ? nc.GetString() : null;
                    if (!more || string.IsNullOrEmpty(next)) break;
                    cursor = next;
                    if (page == EventPages - 1) _logger.Warning($"[Reclaimerr] More than {EventPages * 200} '{type}' events in {RemovedDays} days; the newest are not listed.");
                }
            }

            var result = Distinct(found).Take(RemovedMax).ToList();
            // Not kept when an action asked for a fresh read while this one ran: it may be older than what that one will read.
            lock (_sync) { if (generation == _generation) _removed = (key, Now(), result); }
            return result;
        }

        /// <summary>Forget what was read (after an action that changes the lists); a read that was already running is not kept.</summary>
        public void Forget()
        {
            lock (_sync)
            {
                _generation++;
                _held = null;
                _removed = null;
            }
        }

        /// <summary>
        /// Newest first, with one entry for what Reclaimerr reports once per file: a title kept in two copies, or with several versions,
        /// sends an event for each path within moments of each other.
        /// </summary>
        internal static IEnumerable<RemovedEntry> Distinct(IEnumerable<RemovedEntry> entries)
        {
            var kept = new List<(RemovedEntry Entry, DateTimeOffset At)>();
            foreach (var e in entries.OrderByDescending(x => x.At, StringComparer.Ordinal))
            {
                if (!DateTimeOffset.TryParse(e.At, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var at)) { kept.Add((e, DateTimeOffset.MinValue)); continue; }
                if (kept.Any(k => k.At != DateTimeOffset.MinValue && k.Entry.Action == e.Action && k.Entry.Title == e.Title && k.Entry.TmdbId == e.TmdbId && k.Entry.MediaType == e.MediaType
                    && k.Entry.SeasonNumber == e.SeasonNumber && k.Entry.EpisodeNumber == e.EpisodeNumber && Math.Abs((k.At - at).TotalMinutes) <= 10)) continue;
                kept.Add((e, at));
            }

            return kept.Select(k => k.Entry);
        }

        private static string Describe(Exception ex) => MaintainerrHttp.Describe(ex);

        /// <summary>
        /// Held cleanup candidates from <c>GET /api/v1/candidates?auto_delete_state=blocked</c>. A row that is not blocked or has no
        /// title is skipped; each blocker keeps its code (an unknown one is shown generically) and the season or episode it names.
        /// </summary>
        internal static IReadOnlyList<HeldEntry> ParseHeldCandidates(IEnumerable<JsonElement> rows)
        {
            var list = new List<HeldEntry>();
            foreach (var e in rows)
            {
                if (e.ValueKind != JsonValueKind.Object) continue;
                if (Str(e, "auto_delete_state") != "blocked") continue;
                var title = Str(e, "title");
                if (string.IsNullOrWhiteSpace(title) || Num(e, "id") is not { } id) continue;
                var reasons = new List<HoldReason>();
                if (e.TryGetProperty("auto_delete_blockers", out var blockers) && blockers.ValueKind == JsonValueKind.Array)
                {
                    foreach (var b in blockers.EnumerateArray())
                    {
                        if (b.ValueKind == JsonValueKind.Object && Str(b, "code") is { Length: > 0 } code) reasons.Add(new HoldReason(Clip(code, 64), Num(b, "season_number"), Num(b, "episode_number")));
                    }
                }

                list.Add(new HeldEntry("candidate", id, Clip(title, 200), Num(e, "year"), Str(e, "media_type") ?? "movie", Str(e, "scope"), Num(e, "season_number"), Num(e, "episode_number"),
                    "blocked", reasons, null, Long(e, "size_bytes"), Str(e, "auto_delete_eligible_at"), Array.Empty<Guid>()));
            }

            return list;
        }

        /// <summary>
        /// Blocked and failed scheduled deletions from <c>GET /api/v1/scheduled-deletions</c>: the saved target, Reclaimerr's
        /// <c>last_error</c> and the Jellyfin ids it lists. Scheduled, running and finished ones are not held.
        /// </summary>
        internal static IReadOnlyList<HeldEntry> ParseHeldSchedules(IEnumerable<JsonElement> rows)
        {
            var list = new List<HeldEntry>();
            foreach (var e in rows)
            {
                if (e.ValueKind != JsonValueKind.Object) continue;
                var state = Str(e, "state");
                if (state is not ("blocked" or "failed")) continue;
                if (Num(e, "id") is not { } id || !e.TryGetProperty("target", out var target) || target.ValueKind != JsonValueKind.Object) continue;
                var title = Str(target, "title");
                if (string.IsNullOrWhiteSpace(title)) continue;
                var ids = target.TryGetProperty("media_server_items", out var items) ? ReclaimerrApi.JellyfinIds(items, "source_item_id") : new List<Guid>();
                var error = Str(e, "last_error");
                list.Add(new HeldEntry("schedule", id, Clip(title, 200), Num(target, "year"), Str(target, "media_type") ?? "movie", Str(target, "scope"), Num(target, "season_number"), Num(target, "episode_number"),
                    state, Array.Empty<HoldReason>(), string.IsNullOrWhiteSpace(error) ? null : Clip(error, 300), Long(target, "estimated_space_bytes"), Str(e, "scheduled_at"), ids));
            }

            return list;
        }

        /// <summary>
        /// Removed or moved titles from event rows. The title, type and numbers are read from the event's payload (and its
        /// <c>candidate</c> block, where Reclaimerr repeats them); a row with no title or no time is skipped.
        /// </summary>
        internal static IReadOnlyList<RemovedEntry> ParseRemoved(IEnumerable<JsonElement> rows)
        {
            var list = new List<RemovedEntry>();
            foreach (var e in rows)
            {
                if (e.ValueKind != JsonValueKind.Object) continue;
                var type = Str(e, "type");
                if (type is not ("candidate.deleted" or "candidate.moved")) continue;
                var at = Str(e, "occurred_at");
                if (string.IsNullOrWhiteSpace(at) || !e.TryGetProperty("payload", out var payload) || payload.ValueKind != JsonValueKind.Object) continue;
                var inner = payload.TryGetProperty("candidate", out var c) && c.ValueKind == JsonValueKind.Object ? c : payload;
                var title = Str(payload, "title") ?? Str(inner, "title");
                if (string.IsNullOrWhiteSpace(title)) continue;
                list.Add(new RemovedEntry(Str(e, "id") ?? at, type == "candidate.moved" ? "moved" : "deleted", at, Clip(title, 200), Str(payload, "media_type") ?? Str(inner, "media_type"),
                    Num(payload, "season_number") ?? Num(inner, "season_number"), Num(payload, "episode_number") ?? Num(inner, "episode_number"),
                    Long(payload, "tmdb_id") ?? Long(inner, "tmdb_id"), (Long(payload, "movie_version_id") ?? Long(inner, "movie_version_id")) != null));
            }

            return list;
        }

        private static string? Str(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

        private static int? Num(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out var n) && n >= 0 ? n : null;

        private static long? Long(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt64(out var n) && n >= 0 ? n : null;

        private static string Clip(string text, int max) => text.Length <= max ? text : text[..max];
    }
}
