using System.Diagnostics;
using System.Globalization;
using System.Text.Json.Nodes;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Model.Arr;
using Jellyfin.Plugin.JellyfinEnhanced.Services.Acquire;
using Microsoft.Extensions.Hosting;
using static Jellyfin.Plugin.JellyfinEnhanced.Services.ArrSearch.ArrSearchMapping;

namespace Jellyfin.Plugin.JellyfinEnhanced.Services.ArrSearch;

/// <summary>Polls enabled destinations and admits history-confirmed imports to the targeted bridge.</summary>
internal sealed class ArrArrivalService(ArrHttp http, ArrQueueSnapshot snapshot, JellyfinBridge bridge, Logger logger)
    : BackgroundService
{
    private const int MaxRows = 1000;
    private const int TitleCacheLimit = 2048;
    private readonly Dictionary<string, DestinationState> _state = new(StringComparer.Ordinal);
    private long _generation = -1;

    /// <summary>Runs the watcher on a one-second tick while enabled to honor odd-second cadences.</summary>
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(2));
        do
        {
            try
            {
                var enabled = await TickAsync(JellyfinEnhanced.Instance?.Configuration, DateTimeOffset.UtcNow, stoppingToken).ConfigureAwait(false);
                var period = TimeSpan.FromSeconds(enabled ? 1 : 2);
                if (timer.Period != period) timer.Period = period;
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                logger.Warning($"[Arr Arrival] Watcher failed ({ex.GetType().Name}).");
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken).ConfigureAwait(false));
    }

    /// <summary>Reads due destinations in parallel. The hosted loop awaits each tick before starting another.</summary>
    internal async Task<bool> TickAsync(PluginConfiguration? config, DateTimeOffset now, CancellationToken ct)
    {
        var (ring, arrival) = ArrProgressConfiguration.Gates(config);
        if (!ring && !arrival)
        {
            _state.Clear();
            snapshot.Reset(-1);
            _generation = -1;
            return false;
        }

        var captured = ArrInstanceConfiguration.Capture(config!);
        if (_generation != captured.Generation)
        {
            _generation = captured.Generation;
            _state.Clear();
            snapshot.Reset(_generation);
        }

        var destinations = config!.GetEnabledSonarrInstances().Select(i => new ArrProgressDestination("sonarr", i))
            .Concat(config.GetEnabledRadarrInstances().Select(i => new ArrProgressDestination("radarr", i)))
            .DistinctBy(destination => destination.Key);
        var poll = ArrProgressConfiguration.PollSeconds(config!);
        var reads = new List<Task>();
        foreach (var destination in destinations)
        {
            if (!_state.TryGetValue(destination.Key, out var state))
                _state[destination.Key] = state = new DestinationState(now.AddMinutes(-30));
            reads.Add(ReadDestinationAsync(destination, state, captured.Generation, arrival, poll, now, ct));
        }

        await Task.WhenAll(reads).ConfigureAwait(false);
        return true;
    }

    private async Task ReadDestinationAsync(ArrProgressDestination destination, DestinationState state, long generation,
        bool arrival, int poll, DateTimeOffset now, CancellationToken ct)
    {
        var write = snapshot.WriteTicks;
        var wake = state.WriteTicks < write;
        state.WriteTicks = write;
        var watching = snapshot.HasInterest(now);
        var queueSeconds = ArrQueueSnapshot.HasRecentWrite(now, write) ? 3
            : watching && state.HasLiveRows ? ArrProgressConfiguration.LivePollSeconds(poll)
            : watching || state.Rows.Length > 0 ? poll : 300;
        // Queue publication precedes history admission for this destination. A read begun before
        // admission cannot publish afterward, and every subsequent read applies the suppression.
        var publish = false;
        if (wake || now >= state.QueueAt.AddSeconds(queueSeconds))
        {
            state.QueueAt = now;
            var result = await ReadQueueAsync(destination, state, generation, ct).ConfigureAwait(false);
            if (result is { } read && generation == ArrInstanceConfiguration.Generation)
            {
                var previous = state.Rows.ToDictionary(row => row.Id);
                var ids = read.Rows.Select(row => row.Id).ToHashSet();
                foreach (var gone in state.Rows.Where(row => !ids.Contains(row.Id)))
                {
                    if (gone.DownloadId == null || !state.HiddenDownloads.ContainsKey(gone.DownloadId))
                        state.Disappeared[gone.ArrId] = now.AddMinutes(2);
                    state.HistoryAt = DateTimeOffset.MinValue;
                }

                if (read.Complete && state.HiddenDownloads.Count > 0)
                {
                    var listed = read.Rows.Select(row => row.DownloadId).ToHashSet(StringComparer.OrdinalIgnoreCase);
                    foreach (var gone in state.HiddenDownloads.Keys.Where(id => !listed.Contains(id)).ToArray())
                    {
                        state.HiddenDownloads.Remove(gone);
                        state.HistoryAt = DateTimeOffset.MinValue;
                    }
                }

                if (read.Rows.Any(row => row.ImportDue) && !state.Rows.Any(row => row.ImportDue))
                    state.HistoryAt = DateTimeOffset.MinValue;
                state.Rows = read.Rows.Select(row => previous.TryGetValue(row.Id, out var old)
                    && (row.Mode != old.Mode || row.Pct != old.Pct) ? row with { Live = true } : row).ToArray();
                publish = true;
            }
        }

        foreach (var expired in state.HiddenDownloads.Where(pair => pair.Value <= now).ToArray())
        {
            state.HiddenDownloads.Remove(expired.Key);
            publish = true;
        }

        if (publish) PublishQueue(destination, state, generation, now);

        if (!arrival || generation != ArrInstanceConfiguration.Generation) return;
        foreach (var expired in state.Disappeared.Where(pair => pair.Value <= now).ToArray())
            state.Disappeared.Remove(expired.Key);
        var historySeconds = state.Refused || state.Disappeared.Count > 0 || state.Rows.Any(row => row.ImportDue) ? 5
            : state.Rows.Length > 0 ? 15 : 300;
        if (wake || now >= state.HistoryAt.AddSeconds(historySeconds))
        {
            state.HistoryAt = now;
            await ReadHistoryAsync(destination, state, generation, now, ct).ConfigureAwait(false);
        }
    }

    private void PublishQueue(ArrProgressDestination destination, DestinationState state, long generation, DateTimeOffset now)
    {
        var visible = state.Rows.Where(row => row.DownloadId == null || !state.HiddenDownloads.ContainsKey(row.DownloadId)).ToArray();
        state.HasLiveRows = visible.Any(row => row.Live);
        snapshot.Publish(generation, destination, visible, now);
    }

    private async Task<(ArrProgressRow[] Rows, bool Complete)?> ReadQueueAsync(ArrProgressDestination destination, DestinationState state,
        long generation, CancellationToken ct)
    {
        var include = destination.Movie ? "includeMovie=false&pageSize=200"
            : "includeSeries=false&includeEpisode=true&pageSize=1000";
        var start = Stopwatch.GetTimestamp();
        var records = new List<JsonObject>();
        var truncated = false;
        long reportedTotal = 0;
        for (var page = 1; ; page++)
        {
            var remaining = ArrHttp.LookupTimeout - Stopwatch.GetElapsedTime(start);
            if (remaining <= TimeSpan.Zero) return null;
            var result = await http.SendAsync(destination.Instance, HttpMethod.Get,
                $"/api/v3/queue?{include}&sortKey=added&sortDirection=ascending&page={page}", null, remaining, ct,
                generation: generation).ConfigureAwait(false);
            if (result.Error != null || result.Node is not JsonObject envelope || envelope["records"] is not JsonArray batch
                || (IntN(envelope["page"]) is int actual && actual != page)
                || batch.Any(row => row is not JsonObject)) return null;

            if (LongN(envelope["totalRecords"]) is not long total || total < 0) return null;
            reportedTotal = Math.Max(reportedTotal, total);
            if (batch.Count == 0 && reportedTotal > records.Count) return null;
            var take = Math.Min(batch.Count, MaxRows - records.Count);
            truncated = records.Count + batch.Count > MaxRows || reportedTotal > MaxRows;
            records.AddRange(batch.OfType<JsonObject>().Take(take));
            if (records.Count >= reportedTotal || records.Count == MaxRows) break;
        }

        var rows = new Dictionary<long, ArrProgressRow>();
        var mappings = ArrPathMapping.Parse(destination.Instance.PathMappings);
        foreach (var record in records)
        {
            var arrId = Int(record[destination.Movie ? "movieId" : "seriesId"]);
            if (LongN(record["id"]) is not long rowId || rowId <= 0 || arrId <= 0) return null;
            if (!state.Titles.TryGetValue(arrId, out var title))
            {
                var remaining = ArrHttp.LookupTimeout - Stopwatch.GetElapsedTime(start);
                if (remaining <= TimeSpan.Zero) return null;
                var result = await http.SendAsync(destination.Instance, HttpMethod.Get,
                    $"/api/v3/{(destination.Movie ? "movie" : "series")}/{arrId}", null, remaining, ct,
                    generation: generation).ConfigureAwait(false);
                if (result.Error != null || result.Node is not JsonObject entity) return null;
                title = (Int(entity[destination.Movie ? "tmdbId" : "tvdbId"]), Str(entity["path"]));
                if (state.Titles.Count == TitleCacheLimit) state.Titles.Remove(state.Titles.Keys.First());
                state.Titles[arrId] = title;
            }

            var titlePath = title.Path is { } path && BridgePaths.IsAbsoluteSafe(path) ? BridgePaths.Map(path, mappings).Path : null;
            rows[rowId] = MapQueueRow(record, rowId, arrId, title.Provider, titlePath);
        }

        if (records.Count != rows.Count) return null; // A queue changed under pagination.
        // An incomplete listing may update known rows but cannot evict one that was not read.
        if (truncated && state.Rows.Any(old => !rows.ContainsKey(old.Id))) return null;
        return (rows.Values.ToArray(), !truncated);
    }

    /// <summary>Classifies raw arr state without turning a warned download into an import hold.</summary>
    internal static ArrProgressRow MapQueueRow(JsonObject row, long id, int arrId, int provider, string? path)
    {
        var status = Str(row["status"]);
        var state = Str(row["trackedDownloadState"]);
        var trackedStatus = Str(row["trackedDownloadStatus"]);
        var normalized = ArrManageQueue.Normalize(status, state, trackedStatus);
        var raw = ArrManageQueue.Canonical(state);
        var rawStatus = ArrManageQueue.Canonical(status);
        var size = DblN(row["size"]);
        var left = DblN(row["sizeleft"] ?? row["sizeLeft"]);
        var pct = size is > 0 and < double.PositiveInfinity && left is >= 0 and < double.PositiveInfinity
            ? Math.Round(Math.Clamp((1 - left.Value / size.Value) * 100, 0, 100), 1) : (double?)null;
        string? mode = normalized == "failed" ? null
            : raw is "importpending" or "importing" or "importblocked" || rawStatus is "importpending" or "importing" or "importblocked" ? "almost"
            : normalized == "importblocked" ? "busy"
            : rawStatus is "queued" or "delay" or "paused" or "downloadclientunavailable"
                || raw is "queued" or "delay" or "paused" or "downloadclientunavailable" ? "busy"
            : normalized is "importpending" or "importing" ? "almost"
            : normalized == "downloading" && pct.HasValue ? "pct" : "busy";
        var episode = row["episode"] as JsonObject;
        return new(id, arrId, provider, path, IntN(episode?["seasonNumber"] ?? row["seasonNumber"]),
            IntN(episode?["episodeNumber"] ?? row["episodeNumber"]), IntN(episode?["episodeNumberEnd"] ?? row["episodeNumberEnd"]),
            IntN(episode?["tvdbId"]), mode, mode == "pct" ? pct : null, mode != null && (mode == "almost" || pct == 100))
        {
            DownloadId = Str(row["downloadId"]),
            Live = mode == "pct" || (mode == "almost" && rawStatus != "importblocked"
                && normalized is "importpending" or "importing"),
        };
    }

    private async Task ReadHistoryAsync(ArrProgressDestination destination, DestinationState state, long generation,
        DateTimeOffset now, CancellationToken ct)
    {
        var since = Uri.EscapeDataString(state.Watermark.AddSeconds(-1).ToString("o", CultureInfo.InvariantCulture));
        var include = destination.Movie ? "includeMovie=true" : "includeSeries=true&includeEpisode=true";
        var result = await http.SendAsync(destination.Instance, HttpMethod.Get,
            $"/api/v3/history/since?date={since}&{include}", null, ArrHttp.LookupTimeout, ct,
            generation: generation).ConfigureAwait(false);
        if (result.Error != null || result.Node is not JsonArray records || generation != ArrInstanceConfiguration.Generation)
            return;

        var history = records.OfType<JsonObject>().Select(row => ParseImport(destination, row))
            .OfType<HistoryImport>().Where(entry => entry.Date >= state.ReplayStart)
            .GroupBy(entry => BridgePaths.PathKey(entry.Import.ImportedPath))
            .Select(MergeFileHistory)
            .OrderBy(entry => entry.Import.HistoryId);
        DateTimeOffset? refused = null;
        foreach (var entry in history)
        {
            var id = entry.Import.HistoryId;
            var key = BridgePaths.PathKey(entry.Import.ImportedPath);
            if (state.Seen.TryGetValue(key, out var admitted) && admitted.Import.HistoryId >= id) continue;
            if (!bridge.Enqueue(entry.Import, generation))
            {
                refused = refused == null || entry.Date < refused ? entry.Date : refused;
                continue;
            }

            state.QueueAt = DateTimeOffset.MinValue;
            if (entry.DownloadId is { Length: > 0 } downloadId)
            {
                state.HiddenDownloads[downloadId] = now.AddMinutes(2);
                if (state.Rows.Any(row => string.Equals(row.DownloadId, downloadId, StringComparison.OrdinalIgnoreCase)))
                    PublishQueue(destination, state, generation, now);
            }

            state.Seen[key] = entry;
            state.Disappeared.Remove(entry.ArrId);
            if (entry.Date > state.NewestAdmitted) state.NewestAdmitted = entry.Date;
        }

        state.Refused = refused.HasValue;
        state.Watermark = refused is { } oldest && oldest < state.NewestAdmitted ? oldest : state.NewestAdmitted;
        foreach (var past in state.Seen.Where(pair => pair.Value.Date < state.Watermark.AddSeconds(-1)).ToArray())
            state.Seen.Remove(past.Key);
    }

    private static HistoryImport MergeFileHistory(IGrouping<string, HistoryImport> group)
    {
        var latest = group.MaxBy(entry => entry.Import.HistoryId)!;
        var episodes = group.Where(entry => entry.Date == latest.Date && entry.ArrId == latest.ArrId
                && entry.Import.Season == latest.Import.Season && entry.Import.Episode.HasValue)
            .Select(entry => entry.Import.Episode!.Value).ToArray();
        return episodes.Length > 0 ? latest with
        {
            Import = latest.Import with { Episode = episodes.Min(), EpisodeEnd = episodes.Max() },
        } : latest;
    }

    private static HistoryImport? ParseImport(ArrProgressDestination destination, JsonObject record)
    {
        if (Str(record["eventType"])?.EndsWith("Imported", StringComparison.OrdinalIgnoreCase) != true
            || Str((record["data"] as JsonObject)?["importedPath"]) is not { Length: > 0 } path
            || LongN(record["id"]) is not long id || id <= 0
            || !DateTimeOffset.TryParse(Str(record["date"]), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var date))
            return null;

        var title = record[destination.Movie ? "movie" : "series"] as JsonObject;
        var episode = record["episode"] as JsonObject;
        var import = new ArrImport(destination.Key, destination.Movie, id, path, Str(title?["path"]),
            Int(title?[destination.Movie ? "tmdbId" : "tvdbId"]), IntN(episode?["seasonNumber"]), IntN(episode?["episodeNumber"]));
        return new(import, date, Int(record[destination.Movie ? "movieId" : "seriesId"]), Str(record["downloadId"]));
    }

    private sealed record HistoryImport(ArrImport Import, DateTimeOffset Date, int ArrId, string? DownloadId);

    private sealed class DestinationState(DateTimeOffset replayStart)
    {
        public DateTimeOffset ReplayStart { get; } = replayStart;
        public DateTimeOffset Watermark { get; set; } = replayStart;
        public DateTimeOffset NewestAdmitted { get; set; } = replayStart;
        public DateTimeOffset QueueAt { get; set; } = DateTimeOffset.MinValue;
        public DateTimeOffset HistoryAt { get; set; } = DateTimeOffset.MinValue;
        public long WriteTicks { get; set; }
        public bool Refused { get; set; }
        public bool HasLiveRows { get; set; }
        public ArrProgressRow[] Rows { get; set; } = [];
        public Dictionary<string, DateTimeOffset> HiddenDownloads { get; } = new(StringComparer.OrdinalIgnoreCase);
        public Dictionary<int, DateTimeOffset> Disappeared { get; } = new();
        public Dictionary<int, (int Provider, string? Path)> Titles { get; } = new();
        public Dictionary<string, HistoryImport> Seen { get; } = new(StringComparer.Ordinal);
    }
}
