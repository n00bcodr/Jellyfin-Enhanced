using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Persistence;
using MediaBrowser.Common.Configuration;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Catchup.Services
{
    /// <summary>One line of the Catch Up activity log (catchup-log.jsonl).</summary>
    public class CatchUpEvent
    {
        [JsonPropertyName("ts")] public string Ts { get; set; } = string.Empty;
        [JsonPropertyName("userId")] public string UserId { get; set; } = string.Empty;
        [JsonPropertyName("user")] public string User { get; set; } = string.Empty;
        /// <summary>Always "swipe".</summary>
        [JsonPropertyName("type")] public string Type { get; set; } = string.Empty;
        /// <summary>watched | dismiss | watchlist | open | undo (swipe events only).</summary>
        [JsonPropertyName("action")] public string? Action { get; set; }
        /// <summary>For action == "undo": the action that was reverted.</summary>
        [JsonPropertyName("undoOf")] public string? UndoOf { get; set; }
        [JsonPropertyName("itemId")] public string? ItemId { get; set; }
        /// <summary>Looked up from ItemId on the server.</summary>
        [JsonPropertyName("itemName")] public string? ItemName { get; set; }
        [JsonPropertyName("kind")] public string? Kind { get; set; }
        [JsonPropertyName("ok")] public bool? Ok { get; set; }
        /// <summary>Season numbers marked watched; a single "all" entry means the whole series.</summary>
        [JsonPropertyName("seasons")] public List<string>? Seasons { get; set; }
    }

    public class CatchUpUserSummary
    {
        [JsonPropertyName("user")] public string User { get; set; } = string.Empty;
        [JsonPropertyName("lastSeen")] public string? LastSeen { get; set; }
        [JsonPropertyName("watched")] public int Watched { get; set; }
        [JsonPropertyName("dismiss")] public int Dismiss { get; set; }
        [JsonPropertyName("watchlist")] public int Watchlist { get; set; }
    }

    public class CatchUpTopItem
    {
        [JsonPropertyName("itemId")] public string ItemId { get; set; } = string.Empty;
        [JsonPropertyName("name")] public string? Name { get; set; }
        [JsonPropertyName("kind")] public string? Kind { get; set; }
        [JsonPropertyName("count")] public int Count { get; set; }
        [JsonPropertyName("users")] public List<string> Users { get; set; } = new();
    }

    public class CatchUpSummary
    {
        [JsonPropertyName("users")] public List<CatchUpUserSummary> Users { get; set; } = new();
        [JsonPropertyName("topWatched")] public List<CatchUpTopItem> TopWatched { get; set; } = new();
        [JsonPropertyName("topDismissed")] public List<CatchUpTopItem> TopDismissed { get; set; } = new();
        [JsonPropertyName("topWatchlisted")] public List<CatchUpTopItem> TopWatchlisted { get; set; } = new();
    }

    /// <summary>
    /// Append-only JSONL log of who swiped what on the Catch Up page.
    /// Stored next to the plugin's other shared files. When the live file passes <see cref="MaxBytes"/>
    /// it moves to catchup-log.1.jsonl (replacing the older one), so history covers the last one to two files.
    /// </summary>
    public sealed class CatchUpLogService : IDisposable
    {
        private const long MaxBytes = 5 * 1024 * 1024;
        private static readonly string[] Actions = { "watched", "dismiss", "watchlist", "open", "undo" };

        private readonly string _livePath;
        private readonly string _rotatedPath;
        private readonly object _lock = new();
        private readonly Logger _logger;
        private long _fullAt = MaxBytes;

        public CatchUpLogService(IApplicationPaths appPaths, Logger logger)
            : this(appPaths, logger, TimeProvider.System) { }

        internal CatchUpLogService(IApplicationPaths appPaths, Logger logger, TimeProvider clock)
        {
            _forget = clock.CreateTimer(_ => _parsed = null, null, Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
            var dir = Path.Combine(appPaths.PluginsPath, "configurations", "Jellyfin.Plugin.JellyfinEnhanced");
            Directory.CreateDirectory(dir);
            _livePath = Path.Combine(dir, "catchup-log.jsonl");
            _rotatedPath = Path.Combine(dir, "catchup-log.1.jsonl");
            _logger = logger;
        }

        public static bool IsKnownAction(string? action) => action != null && Actions.Contains(action);

        public void Append(CatchUpEvent ev)
        {
            var line = JsonSerializer.Serialize(ev) + "\n";
            lock (_lock)
            {
                try
                {
                    MoveAsideWhenFull();
                    using var file = OwnerOnlyFile.Open(_livePath, FileMode.Append, FileShare.Read);
                    file.Write(Encoding.UTF8.GetBytes(line));
                }
                catch (Exception ex)
                {
                    _logger.Error($"[CatchUp] Failed to write catch up log: {ex.Message}");
                }
            }
        }

        /// <summary>
        /// The file is measured, also when a link leads to it, and renamed. A link stays: its file is copied into the older one
        /// and emptied, and so is one that was mounted into a container by itself, which cannot be renamed. The older one may be
        /// such a file too: it is written where it is. Of a log that may have grown for years, only the newest part is kept.
        /// When this fails, the log grows on, so no swipe is lost, and it is tried again when 0.5 MB more have come.
        /// </summary>
        private void MoveAsideWhenFull()
        {
            var length = 0L;
            try
            {
                using var live = OwnerOnlyFile.Open(_livePath, FileMode.OpenOrCreate, FileShare.Read | FileShare.Delete);
                length = live.Length;
                if (length <= MaxBytes) _fullAt = MaxBytes;
                if (length <= _fullAt) return;
                if (new FileInfo(_livePath).LinkTarget != null || !IsRenamed()) CopyAside(live);
            }
            catch (Exception ex)
            {
                _fullAt = Math.Max(MaxBytes, length + (MaxBytes / 10));
                _logger.Error($"[CatchUp] Failed to move the full catch up log aside: {ex.Message}");
            }
        }

        private void CopyAside(FileStream live)
        {
            var newest = new byte[Math.Min(live.Length, 2 * MaxBytes)];
            live.Position = live.Length - newest.Length;
            live.ReadExactly(newest);
            using var older = OwnerOnlyFile.Open(_rotatedPath, FileMode.Create);
            try
            {
                older.Write(newest);
                older.Flush(flushToDisk: true);
            }
            catch
            {
                // Half a copy would show its swipes twice and take the room of the next ones. What went wrong first is told.
                try { older.SetLength(0); }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or NotSupportedException) { }
                throw;
            }

            live.SetLength(0);
        }

        private bool IsRenamed()
        {
            try
            {
                File.Move(_livePath, _rotatedPath, overwrite: true);
                return true;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                return false;
            }
        }

        /// <summary>
        /// All events, oldest first (rotated file, then live file). Corrupt lines are skipped. The log can be 10 MB and an
        /// open activity panel asks every ten seconds, so what came out of each file is kept until the file changes or
        /// nobody has asked for <see cref="KeepFor"/>. Whoever swipes waits only while the files are read, not while they
        /// are parsed. Everybody gets the same list: read it, never change it.
        /// </summary>
        public IReadOnlyList<CatchUpEvent> ReadAll()
        {
            var known = _parsed;
            (string State, byte[]? Content) rotated, live;
            lock (_lock)
            {
                rotated = Look(_rotatedPath, known?.Rotated.State);
                live = Look(_livePath, known?.Live.State);
            }

            if (known == null || rotated.Content != null || live.Content != null)
            {
                var (older, newer) = (Parse(rotated, known?.Rotated), Parse(live, known?.Live));
                _parsed = known = new Parsed(older, newer, [.. older.Events, .. newer.Events]);
            }

            _forget.Change(KeepFor, Timeout.InfiniteTimeSpan);
            return known.All;
        }

        /// <summary>How long the parsed log is kept after somebody asked for it.</summary>
        internal static readonly TimeSpan KeepFor = TimeSpan.FromMinutes(1);

        /// <summary>
        /// What a file holds, or no content when it is as it was: every swipe makes it longer. Asked of the open file, which is
        /// the real one when a link leads to it. A file that could not be read is looked at again the next time.
        /// </summary>
        private (string State, byte[]? Content) Look(string path, string? known)
        {
            try
            {
                if (!File.Exists(path)) return ("none", known == "none" ? null : []);
                using var file = File.OpenRead(path);
                var state = file.Length + ":" + File.GetLastWriteTimeUtc(file.SafeFileHandle).Ticks;
                if (state == known) return (state, null);
                var content = new byte[file.Length];
                file.ReadExactly(content);
                return (state, content);
            }
            catch (Exception ex)
            {
                _logger.Error($"[CatchUp] Failed to read {Path.GetFileName(path)}: {ex.Message}");
                return ("unread", []);
            }
        }

        private static Part Parse((string State, byte[]? Content) file, Part? known)
        {
            if (file.Content == null) return known!;
            var events = new List<CatchUpEvent>();
            using var reader = new StreamReader(new MemoryStream(file.Content));
            while (reader.ReadLine() is { } line)
            {
                if (string.IsNullOrWhiteSpace(line)) continue;
                try
                {
                    var ev = JsonSerializer.Deserialize<CatchUpEvent>(line);
                    // After an edit by hand anything may be null or missing. A page shows no event without a time or a type.
                    if (ev is not { Type: not null, Ts: not null } || ReadTime(ev.Ts) is not { } time) continue;
                    ev.Ts = time;
                    ev.User ??= string.Empty;
                    ev.Seasons?.RemoveAll(season => season == null);
                    events.Add(ev);
                }
                catch (JsonException) { /* skip a broken line */ }
            }

            return new(file.State, events);
        }

        private const string TimeFormat = "yyyy-MM-dd'T'HH':'mm':'ss'Z'";

        /// <summary>
        /// The time as every browser reads it, or null. Earlier versions wrote it in the way of the browser's language: with
        /// another separator ("12.30.00" for Danish, Finnish or Indonesian), or in the calendar of Thailand, Iran or Saudi Arabia.
        /// </summary>
        private static string? ReadTime(string stored)
        {
            var (culture, utc) = (CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal);
            if (DateTime.TryParseExact(stored, TimeFormat, culture, utc, out var time) && time.Year is > 2000 and < 2400) return stored;
            if (WrittenTime.Match(stored) is not { Success: true } written) return DateTime.TryParse(stored, culture, utc, out time) ? time.ToString(TimeFormat, culture) : null;
            var n = written.Groups.Values.Skip(1).Select(group => int.Parse(group.Value, culture)).ToArray();
            System.Globalization.Calendar calendar = n[0] switch { > 2400 => new ThaiBuddhistCalendar(), < 1440 => new PersianCalendar(), < 1600 => new UmAlQuraCalendar(), _ => new GregorianCalendar() };
            try { return calendar.ToDateTime(n[0], n[1], n[2], n[3], n[4], n[5], 0).ToString(TimeFormat, culture); }
            catch (ArgumentOutOfRangeException) { return null; }
        }

        private static readonly Regex WrittenTime = new(@"^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2})[^0-9]+([0-9]{2})[^0-9]+([0-9]{2})Z\z", RegexOptions.CultureInvariant);

        private readonly ITimer _forget;
        private volatile Parsed? _parsed;

        private sealed record Part(string State, List<CatchUpEvent> Events);

        private sealed record Parsed(Part Rotated, Part Live, IReadOnlyList<CatchUpEvent> All);

        /// <inheritdoc />
        public void Dispose() => _forget.Dispose();

        /// <summary>What tells one person from another: their id, or the name where a line has none.</summary>
        internal static string PersonOf(CatchUpEvent e) => string.IsNullOrEmpty(e.UserId) ? e.User : e.UserId;

        /// <summary>The newest name of each person, by <see cref="PersonOf"/>. Events must be oldest first.</summary>
        internal static Dictionary<string, string> NewestNames(IReadOnlyList<CatchUpEvent> events)
        {
            var names = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (var e in events)
            {
                if (e.User.Length > 0) names[PersonOf(e)] = e.User;
            }

            return names;
        }

        /// <summary>
        /// Per-user totals (an undo cancels the earlier mark) and the most watched, dismissed and
        /// watchlisted titles. Events must be oldest first. A user is their id: one who was renamed stays
        /// one row, under the newest name.
        /// </summary>
        public static CatchUpSummary Summarize(IReadOnlyList<CatchUpEvent> events)
        {
            var perUser = new Dictionary<string, (CatchUpUserSummary Summary, Dictionary<string, Dictionary<string, (string? Name, string? Kind)>> Sets)>(StringComparer.OrdinalIgnoreCase);
            foreach (var e in events)
            {
                var key = PersonOf(e);
                if (!perUser.TryGetValue(key, out var u))
                {
                    u = (new CatchUpUserSummary(), new Dictionary<string, Dictionary<string, (string?, string?)>>
                    {
                        ["watched"] = new(), ["dismiss"] = new(), ["watchlist"] = new()
                    });
                    perUser[key] = u;
                }
                if (e.User.Length > 0) u.Summary.User = e.User;
                u.Summary.LastSeen = e.Ts;
                if (e.Type != "swipe" || e.Ok == false || string.IsNullOrEmpty(e.ItemId)) continue;

                if (e.Action != null && u.Sets.TryGetValue(e.Action, out var set))
                {
                    set[e.ItemId] = (e.ItemName, e.Kind);
                }
                else if (e.Action == "undo" && e.UndoOf != null && u.Sets.TryGetValue(e.UndoOf, out var undone))
                {
                    undone.Remove(e.ItemId);
                }
            }

            var summary = new CatchUpSummary();
            var tops = new Dictionary<string, Dictionary<string, CatchUpTopItem>>
            {
                ["watched"] = new(), ["dismiss"] = new(), ["watchlist"] = new()
            };
            foreach (var (sum, sets) in perUser.Values.OrderBy(u => u.Summary.User, StringComparer.OrdinalIgnoreCase))
            {
                sum.Watched = sets["watched"].Count;
                sum.Dismiss = sets["dismiss"].Count;
                sum.Watchlist = sets["watchlist"].Count;
                summary.Users.Add(sum);
                foreach (var (action, items) in sets)
                {
                    foreach (var (itemId, meta) in items)
                    {
                        if (!tops[action].TryGetValue(itemId, out var top))
                        {
                            top = new CatchUpTopItem { ItemId = itemId, Name = meta.Name, Kind = meta.Kind };
                            tops[action][itemId] = top;
                        }
                        top.Count++;
                        top.Users.Add(sum.User);
                    }
                }
            }

            List<CatchUpTopItem> Top(string action) => tops[action].Values
                .OrderByDescending(t => t.Count).ThenBy(t => t.Name, StringComparer.OrdinalIgnoreCase).Take(15).ToList();
            summary.TopWatched = Top("watched");
            summary.TopDismissed = Top("dismiss");
            summary.TopWatchlisted = Top("watchlist");
            return summary;
        }
    }
}
