using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json.Nodes;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Models;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services.Acquire;
using Microsoft.Extensions.Hosting;
using static Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services.ArrSearchMapping;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services;

/// <summary>Polls enabled destinations and admits history-confirmed imports to the targeted bridge.</summary>
internal sealed class ArrArrivalService(ArrHttp http, ArrQueueSnapshot snapshot, JellyfinBridge bridge, Logger logger)
    : BackgroundService
{
    private const int MaxRows = 1000;
    private const int TitleCacheLimit = 2048;
    private const int ConcurrentTitleLookups = 8;
    private const int HistoryPageSize = 200;
    private const int HistoryPagesPerTick = 4;
    private static readonly TimeSpan StallAfter = TimeSpan.FromMinutes(10);
    private static readonly TimeSpan TitleLifetime = TimeSpan.FromMinutes(10);
    private static readonly TimeSpan[] EpisodeRetries = [TimeSpan.FromMinutes(1), TimeSpan.FromMinutes(5)];
    private readonly Dictionary<string, DestinationState> _state = new(StringComparer.Ordinal);
    private readonly Dictionary<string, Task> _reads = new(StringComparer.Ordinal);
    private long _generation = -1;
    private bool _arrival;

    /// <summary>Measures how long the reads take (tests have their own).</summary>
    internal TimeProvider Clock { get; init; } = TimeProvider.System;

    /// <summary>Runs the watcher on a one-second tick while enabled to honor odd-second cadences.</summary>
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(2));
        try
        {
            do
            {
                try
                {
                    var enabled = await TickAsync(JellyfinEnhanced.Instance?.Configuration, DateTimeOffset.UtcNow,
                        stoppingToken, waitForReads: false).ConfigureAwait(false);
                    var period = TimeSpan.FromSeconds(enabled ? 1 : 2);
                    if (timer.Period != period) timer.Period = period;
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    logger.Warning($"[Arr Arrival] Watcher failed ({ex.GetType().Name}).");
                }
            }
            while (await timer.WaitForNextTickAsync(stoppingToken).ConfigureAwait(false));
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
        }
        finally
        {
            await Task.WhenAll(_reads.Values).ConfigureAwait(false);
        }
    }

    /// <summary>Schedules due destination reads. Tests can await their completion explicitly.</summary>
    internal async Task<bool> TickAsync(PluginConfiguration? config, DateTimeOffset now, CancellationToken ct,
        bool waitForReads = true)
    {
        foreach (var key in _reads.Where(pair => pair.Value.IsCompleted).Select(pair => pair.Key).ToArray())
            _reads.Remove(key);
        var (ring, arrival) = ArrProgressConfiguration.Gates(config);
        var generation = config == null ? -1 : ArrInstanceConfiguration.Capture(config).Generation;
        var destinations = config == null ? [] : ArrProgressConfiguration.Destinations(config).ToArray();
        if (_generation != generation)
        {
            if ((!ring && !arrival) || (arrival && !_arrival)) _state.Clear();
            var retained = destinations.Select(destination => destination.Key).ToHashSet(StringComparer.Ordinal);
            foreach (var key in _state.Keys.Where(key => !retained.Contains(key)).ToArray())
                _state.Remove(key);
            foreach (var destination in destinations)
            {
                if (!_state.TryGetValue(destination.Key, out var state)) continue;
                var mappings = ArrPathMapping.Parse(destination.Instance.PathMappings);
                if (!state.Mappings.SequenceEqual(mappings))
                    _state.Remove(destination.Key);
            }

            _generation = generation;
            _arrival = arrival;
            if (ring || arrival) snapshot.Reset(generation, retained);
            else snapshot.Reset(-1);
        }
        if (!ring && !arrival) return false;

        var poll = ArrProgressConfiguration.PollSeconds(config!);
        foreach (var destination in destinations)
        {
            if (!_state.TryGetValue(destination.Key, out var state))
                _state[destination.Key] = state = new DestinationState(destination.Instance.ApiKey, ArrPathMapping.Parse(destination.Instance.PathMappings));
            if (!_reads.ContainsKey(destination.Key))
                _reads[destination.Key] = RunDestinationAsync(destination, state, generation, arrival, poll, now, ct);
        }

        if (waitForReads) await Task.WhenAll(_reads.Values).ConfigureAwait(false);
        return true;
    }

    private async Task RunDestinationAsync(ArrProgressDestination destination, DestinationState state, long generation,
        bool arrival, int poll, DateTimeOffset now, CancellationToken ct)
    {
        try
        {
            await ReadDestinationAsync(destination, state, generation, arrival, poll, now, ct).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
        }
        catch (Exception ex)
        {
            logger.Warning($"[Arr Arrival] Watcher failed ({ex.GetType().Name}).");
        }
    }

    private async Task ReadDestinationAsync(ArrProgressDestination destination, DestinationState state, long generation,
        bool arrival, int poll, DateTimeOffset now, CancellationToken ct)
    {
        if (state.ApiKey != destination.Instance.ApiKey)
        {
            state.ApiKey = destination.Instance.ApiKey;
            state.QueueBackoff = new();
            state.HistoryBackoff = new();
            state.QueueAt = state.HistoryAt = DateTimeOffset.MinValue;
        }

        var write = snapshot.WriteTicks;
        var wake = state.WriteTicks < write;
        state.WriteTicks = write;
        if (now >= state.NextStallAt) PublishQueue(destination, state, generation, now);
        var watching = snapshot.HasInterest(now);
        var hasLiveRows = state.VisibleRows.Any(row => row.Live);
        var queueCadence = watching && hasLiveRows ? ArrProgressConfiguration.LivePollSeconds(poll)
            : watching || hasLiveRows ? poll : 300;
        var queueSeconds = ArrQueueSnapshot.HasRecentWrite(now, write) ? 3 : queueCadence;
        // A queue read begun before an admission cannot publish afterward.
        var publish = false;
        if (state.QueueBackoff.Due(now, wake || now >= state.QueueAt.AddSeconds(queueSeconds)))
        {
            var started = Clock.GetTimestamp();
            var result = await ReadQueueAsync(destination, state, generation, now, watching, ct).ConfigureAwait(false);
            if (generation != ArrInstanceConfiguration.Generation) return;
            state.QueueAt = now;
            state.QueueBackoff.Record(result.HasValue, now + Clock.GetElapsedTime(started), queueCadence);
            if (result is { } read)
            {
                var ids = read.Rows.Select(row => row.Id).ToHashSet();
                foreach (var gone in state.Rows.Where(row => !ids.Contains(row.Id)))
                {
                    if (arrival && !IsHidden(state, gone))
                        state.Disappeared[gone.Id] = (gone, now.AddMinutes(2));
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

                UpdateRows(state, read.Rows, now);
                publish = true;
            }
        }

        foreach (var (id, hidden) in state.HiddenDownloads.ToArray())
        {
            if (hidden.RemoveAll(entry => entry.Until <= now) > 0) publish = true;
            if (hidden.Count == 0) state.HiddenDownloads.Remove(id);
        }

        if (publish)
        {
            var importWasDue = state.VisibleRows.Any(row => row.ImportDue);
            PublishQueue(destination, state, generation, now);
            if (!importWasDue && state.VisibleRows.Any(row => row.ImportDue))
                state.HistoryAt = DateTimeOffset.MinValue;
        }

        if (!arrival)
        {
            state.Disappeared.Clear();
            return;
        }
        if (generation != ArrInstanceConfiguration.Generation) return;
        foreach (var expired in state.Disappeared.Where(pair => pair.Value.Until <= now).ToArray())
            state.Disappeared.Remove(expired.Key);
        var historySeconds = state.History != null || state.Refused || state.Disappeared.Count > 0
            || state.VisibleRows.Any(row => row.ImportDue) ? 5
            : state.VisibleRows.Any(row => row.Live) ? 15 : 300;
        if (state.HistoryBackoff.Due(now, wake || now >= state.HistoryAt.AddSeconds(historySeconds)))
        {
            var started = Clock.GetTimestamp();
            var success = await ReadHistoryAsync(destination, state, generation, now, ct).ConfigureAwait(false);
            if (generation != ArrInstanceConfiguration.Generation) return;
            state.HistoryAt = now;
            state.HistoryBackoff.Record(success, now + Clock.GetElapsedTime(started), historySeconds);
        }
    }

    private static void UpdateRows(DestinationState state, ArrProgressRow[] rows, DateTimeOffset now)
    {
        var previous = state.Rows.ToDictionary(row => row.Id);
        var timing = new Dictionary<long, RowTiming>(rows.Length);
        foreach (var row in rows)
        {
            if (!previous.TryGetValue(row.Id, out var old) || row.ArrId != old.ArrId
                || !string.Equals(row.DownloadId, old.DownloadId, StringComparison.OrdinalIgnoreCase))
                timing[row.Id] = new(now, false);
            else if (row.Mode != old.Mode || row.Pct != old.Pct || row.TransferState != old.TransferState)
                timing[row.Id] = new(now, row.Mode != null && (row.Mode != old.Mode || row.Pct != old.Pct));
            else
                timing[row.Id] = state.Timing[row.Id] with { DisplayChanged = false };
        }

        state.Rows = rows;
        state.Timing = timing;
    }

    private void PublishQueue(ArrProgressDestination destination, DestinationState state, long generation, DateTimeOffset now)
    {
        var visible = new List<ArrProgressRow>();
        state.NextStallAt = DateTimeOffset.MaxValue;
        foreach (var row in state.Rows)
        {
            if (IsHidden(state, row)) continue;
            var timing = state.Timing[row.Id];
            var stallAt = timing.ChangedAt + StallAfter;
            var live = stallAt > now && (row.Live || timing.DisplayChanged);
            if (live && stallAt < state.NextStallAt) state.NextStallAt = stallAt;
            visible.Add(row with { Live = live, ImportDue = live && row.ImportDue });
        }

        state.VisibleRows = visible.ToArray();
        snapshot.Publish(generation, destination, state.VisibleRows, now);
    }

    private static bool IsHidden(DestinationState state, ArrProgressRow row) =>
        row.DownloadId != null && state.HiddenDownloads.TryGetValue(row.DownloadId, out var imports)
            && imports.Any(entry => ImportedRow(entry.Import, row));

    private static bool ImportedRow(HistoryImport import, ArrProgressRow row)
    {
        if (import.Import.Movie) return true;
        if (import.ArrId != row.ArrId) return false;
        if (row.Episode is int first && row.EpisodeEnd is int last && last > first)
        {
            // A range stays visible until all its episodes are covered by this import.
            var next = (long)first;
            foreach (var episode in import.Episodes.Where(episode => episode.Season == row.Season && episode.Start.HasValue)
                .OrderBy(episode => episode.Start))
            {
                if (episode.Start!.Value > next) return false;
                next = Math.Max(next, (long)(episode.End ?? episode.Start.Value) + 1);
                if (next > last) return true;
            }
            return false;
        }

        return import.Episodes.Any(episode => (episode.TvdbId is > 0 && episode.TvdbId == row.EpisodeTvdbId)
            || (row.Season.HasValue && row.Season == episode.Season && row.Episode is int number
                && episode.Start is int start && number >= start && number <= (episode.End ?? start)));
    }

    private async Task<(ArrProgressRow[] Rows, bool Complete)?> ReadQueueAsync(ArrProgressDestination destination, DestinationState state,
        long generation, DateTimeOffset now, bool watching, CancellationToken ct)
    {
        var include = destination.Movie ? "includeMovie=false&pageSize=200"
            : "includeSeries=false&includeEpisode=true&pageSize=1000";
        var start = Clock.GetTimestamp();
        var records = new List<JsonObject>();
        var truncated = false;
        long reportedTotal = 0;
        for (var page = 1; ; page++)
        {
            var remaining = ArrHttp.LookupTimeout - Clock.GetElapsedTime(start);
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

        var ids = new HashSet<long>();
        var titles = new Dictionary<int, List<(long Id, JsonObject Record)>>();
        foreach (var record in records)
        {
            var arrId = Int(record[destination.Movie ? "movieId" : "seriesId"]);
            if (LongN(record["id"]) is not long id || id <= 0 || arrId <= 0 || !ids.Add(id)) return null;
            if (!titles.TryGetValue(arrId, out var entries)) titles[arrId] = entries = [];
            entries.Add((id, record));
        }

        // Publish the current capped window even when its membership changes. Keep the titles of refused imports,
        // which history reads still need.
        if (!truncated)
            foreach (var id in state.Titles.Keys.Where(id => !titles.ContainsKey(id) && !state.RefusedTitles.Contains(id)).ToArray())
                state.Titles.Remove(id);

        var lookups = titles.Keys.Where(id => !state.Titles.TryGetValue(id, out var title) || (watching && title.Expires <= now)).ToHashSet();
        var resolved = new ConcurrentDictionary<int, (JsonNode? Node, string? Error)>();
        var options = new ParallelOptions { MaxDegreeOfParallelism = ConcurrentTitleLookups, CancellationToken = ct };
        if (lookups.Count > 0)
        {
            await Parallel.ForEachAsync(lookups, options, async (id, token) =>
            {
                var remaining = ArrHttp.LookupTimeout - Clock.GetElapsedTime(start);
                if (remaining > TimeSpan.Zero)
                {
                    resolved[id] = await http.SendAsync(destination.Instance, HttpMethod.Get,
                        $"/api/v3/{(destination.Movie ? "movie" : "series")}/{id}", null,
                        remaining, token, generation: generation).ConfigureAwait(false);
                }
            }).ConfigureAwait(false);
        }

        var rows = new List<ArrProgressRow>(records.Count);
        var previous = state.Rows.ToDictionary(row => row.Id);
        foreach (var (arrId, entries) in titles)
        {
            if (lookups.Contains(arrId))
            {
                var result = resolved.GetValueOrDefault(arrId);
                if (result.Error == "HTTP 404")
                {
                    state.Titles.Remove(arrId);
                    continue;
                }

                if (result.Error != null || result.Node is not JsonObject entity)
                {
                    foreach (var (id, _) in entries)
                        if (previous.TryGetValue(id, out var old) && old.ArrId == arrId) rows.Add(old);
                    continue;
                }

                state.Titles[arrId] = new(Int(entity[destination.Movie ? "tmdbId" : "tvdbId"]), Str(entity["path"]), now + TitleLifetime);
            }

            var title = state.Titles[arrId];
            var titlePath = title.Path is { } path && BridgePaths.IsAbsoluteSafe(path) ? BridgePaths.Map(path, state.Mappings).Path : null;
            foreach (var (id, record) in entries)
                rows.Add(MapQueueRow(record, id, arrId, title.Provider, titlePath));
        }

        if (state.Titles.Count > TitleCacheLimit)
        {
            foreach (var id in state.Titles.Keys.Where(id => !titles.ContainsKey(id))
                .Take(state.Titles.Count - TitleCacheLimit).ToArray())
                state.Titles.Remove(id);
        }

        return (rows.ToArray(), !truncated);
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
        var tracked = ArrManageQueue.Canonical(trackedStatus);
        var importBlocked = raw == "importblocked" || rawStatus == "importblocked"
            || (rawStatus == "completed" && tracked == "warning") || (rawStatus == "warning" && left == 0);
        bool Says(string value) => rawStatus == value || raw == value;
        // A warning outranks the transfer's own state; a row that is only waiting says why it waits.
        string? mode = normalized == "failed" ? null
            : normalized == "importblocked" ? "warning"
            : Says("importpending") || Says("importing") ? "almost"
            : Says("downloadclientunavailable") ? "unavailable"
            : Says("paused") ? "paused"
            : Says("delay") || Says("fallback") ? "delayed"
            : Says("queued") ? "busy"
            : normalized is "importpending" or "importing" ? "almost"
            : normalized == "downloading" && pct.HasValue ? "pct" : "busy";
        var blocked = tracked is "warning" or "error" || raw is "importblocked" or "failed" or "failedpending"
            or "paused" or "queued" or "delay" or "warning" or "downloadclientunavailable"
            || rawStatus is "importblocked" or "failed" or "failedpending"
                or "paused" or "queued" or "delay" or "warning" or "error" or "downloadclientunavailable";
        var importing = !blocked && normalized is "importpending" or "importing";
        var downloading = !blocked && mode == "pct";
        var episode = row["episode"] as JsonObject;
        return new(id, arrId, provider, path, IntN(episode?["seasonNumber"] ?? row["seasonNumber"]),
            IntN(episode?["episodeNumber"] ?? row["episodeNumber"]), IntN(episode?["episodeNumberEnd"] ?? row["episodeNumberEnd"]),
            IntN(episode?["tvdbId"]), mode, mode == "pct" ? pct : null, importing || (downloading && left == 0))
        {
            DownloadId = Str(row["downloadId"]),
            ArrEpisodeId = IntN(episode?["id"] ?? row["episodeId"]),
            ImportBlocked = importBlocked,
            Queued = mode == "busy" && Says("queued"),
            Live = downloading || importing,
            TransferState = (rawStatus, raw, tracked),
        };
    }

    private async Task<bool> ReadHistoryAsync(ArrProgressDestination destination, DestinationState state, long generation,
        DateTimeOffset now, CancellationToken ct)
    {
        if (state.History is { Incremental: true } pending)
            return await CompleteIncrementalHistoryAsync(destination, state, generation, now, pending, ct).ConfigureAwait(false);

        if (state.History == null && state.Watermark is { } watermark)
        {
            var include = destination.Movie ? "includeMovie=false" : "includeSeries=false&includeEpisode=false";
            var since = watermark.AddSeconds(-1);
            var date = Uri.EscapeDataString(since.UtcDateTime.ToString("O", CultureInfo.InvariantCulture));
            var result = await http.SendAsync(destination.Instance, HttpMethod.Get,
                $"/api/v3/history/since?date={date}&{include}", null, ArrHttp.LookupTimeout, ct,
                generation: generation).ConfigureAwait(false);
            if (generation != ArrInstanceConfiguration.Generation) return false;
            if (result.Error is "response too large" or "HTTP 502")
            {
                // A large catch-up window may exceed the proxy or transport response limit.
                return await ReadHistoryPagesAsync(destination, state, generation, now, ct).ConfigureAwait(false);
            }
            if (result.Error != null || result.Node is not JsonArray records) return false;

            var scan = new HistoryRead(since, state.ReplayStart) { Incremental = true };
            foreach (var record in records)
            {
                if (record is not JsonObject row || !TryHistoryDate(row, out var at)) return false;
                if (at < since || at < scan.ReplayStart) continue;
                if (scan.Newest == null || at > scan.Newest) scan.Newest = at;
                if (ParseImport(destination, row, at) is { } entry) scan.Imports.Add(entry);
            }

            // Retain older siblings of a newly reported multi-episode file for merging, but
            // avoid resolving identities again for paths whose records were already admitted.
            var newPaths = scan.Imports.Where(entry => !state.Seen.TryGetValue(ImportPath(entry), out var seen)
                    || entry.Import.HistoryId > seen.Import.HistoryId)
                .Select(ImportPath).ToHashSet(StringComparer.Ordinal);
            if (newPaths.Count == 0)
            {
                scan.Imports.Clear();
                AdmitHistory(destination, state, generation, now, scan);
                return true;
            }
            scan.Imports.RemoveAll(entry => !newPaths.Contains(ImportPath(entry)));
            state.History = scan;
            return await CompleteIncrementalHistoryAsync(destination, state, generation, now, scan, ct).ConfigureAwait(false);
        }

        return await ReadHistoryPagesAsync(destination, state, generation, now, ct).ConfigureAwait(false);
    }

    private async Task<bool> CompleteIncrementalHistoryAsync(ArrProgressDestination destination, DestinationState state,
        long generation, DateTimeOffset now, HistoryRead scan, CancellationToken ct)
    {
        var started = Clock.GetTimestamp();
        var cachedEpisodes = state.Rows.Where(row => row.ArrEpisodeId is > 0 && row.Season.HasValue && row.Episode.HasValue)
            .GroupBy(row => row.ArrEpisodeId!.Value).ToDictionary(group => group.Key, group => group.First());
        var newestRecords = scan.Imports.Where(entry => entry.EpisodeId is > 0).GroupBy(entry => entry.EpisodeId!.Value)
            .ToDictionary(group => group.Key, group => group.Max(entry => entry.Import.HistoryId));
        for (; scan.NextImport < scan.Imports.Count; scan.NextImport++)
        {
            var entry = scan.Imports[scan.NextImport];
            var import = entry.Import;
            if ((import.TitlePath == null || import.ProviderId <= 0) && entry.ArrId > 0)
            {
                if (!state.Titles.TryGetValue(entry.ArrId, out var title) || title.Expires <= now)
                {
                    var result = await GetIdentityAsync(destination.Movie ? "movie" : "series", entry.ArrId).ConfigureAwait(false);
                    if (result.Error != null && result.Error != "HTTP 404") return false;
                    if (result.Error == "HTTP 404")
                    {
                        state.Titles.Remove(entry.ArrId);
                        title = null;
                    }
                    else
                    {
                        if (result.Node is not JsonObject entity) return false;
                        title = new(Int(entity[destination.Movie ? "tmdbId" : "tvdbId"]), Str(entity["path"]), now + TitleLifetime);
                        if (state.Titles.Count < TitleCacheLimit || state.Titles.ContainsKey(entry.ArrId))
                            state.Titles[entry.ArrId] = title;
                    }
                }
                if (title != null) import = import with { TitlePath = title.Path, ProviderId = title.Provider };
            }

            if (entry.EpisodeId is > 0 && (import.Season == null || import.Episode == null))
            {
                var episodeId = entry.EpisodeId.Value;
                var record = newestRecords[episodeId];
                if (!scan.Episodes.TryGetValue(episodeId, out var episode))
                {
                    if (cachedEpisodes.TryGetValue(episodeId, out var queued))
                        episode = new(queued.Season, queued.Episode, queued.EpisodeEnd, queued.EpisodeTvdbId);
                    else if (state.Episodes.TryGetValue(episodeId, out var known) && known.Reusable(record, now))
                        episode = known.Episode;
                    else
                    {
                        var result = await GetIdentityAsync("episode", episodeId).ConfigureAwait(false);
                        if (result.Error != null && result.Error != "HTTP 404") return false;
                        episode = EpisodeNumbers(result.Node as JsonObject);
                        // A refused import is read again every few seconds: remember its episode until it is admitted.
                        var attempts = known != null && known.HistoryId == record ? known.Attempts + 1 : 1;
                        state.Episodes[episodeId] = new(episode, record, attempts,
                            attempts <= EpisodeRetries.Length ? now + EpisodeRetries[attempts - 1] : DateTimeOffset.MaxValue);
                    }
                    scan.Episodes[episodeId] = episode;
                }
                import = import with { Season = episode.Season, Episode = episode.Start, EpisodeEnd = episode.End };
                entry = entry with { Episodes = [episode] };
            }

            scan.Imports[scan.NextImport] = entry with { Import = import };
        }

        if (generation != ArrInstanceConfiguration.Generation) return false;
        state.History = null;
        AdmitHistory(destination, state, generation, now, scan);
        return true;

        async Task<(JsonNode? Node, string? Error)> GetIdentityAsync(string resource, int id)
        {
            var remaining = ArrHttp.LookupTimeout - Clock.GetElapsedTime(started);
            if (remaining <= TimeSpan.Zero) return (null, "timeout");
            var result = await http.SendAsync(destination.Instance, HttpMethod.Get, $"/api/v3/{resource}/{id}", null,
                remaining, ct, generation: generation).ConfigureAwait(false);
            return generation == ArrInstanceConfiguration.Generation ? result : (null, ArrInstanceConfiguration.ConfigurationChanged);
        }
    }

    private async Task<bool> ReadHistoryPagesAsync(ArrProgressDestination destination, DestinationState state, long generation,
        DateTimeOffset now, CancellationToken ct)
    {
        // Read date-sorted pages until the replay bound or overlap is reached. Resume across ticks.
        var scan = state.History ?? new HistoryRead(state.Watermark?.AddSeconds(-1), state.ReplayStart);
        var include = destination.Movie ? "includeMovie=true" : "includeSeries=true&includeEpisode=true";
        var started = Clock.GetTimestamp();
        for (var count = 0; count < HistoryPagesPerTick; count++)
        {
            var remaining = ArrHttp.LookupTimeout - Clock.GetElapsedTime(started);
            if (remaining <= TimeSpan.Zero) return false;
            var result = await http.SendAsync(destination.Instance, HttpMethod.Get,
                $"/api/v3/history?{include}&sortKey=date&sortDirection=descending&pageSize={HistoryPageSize}&page={scan.Page}",
                null, remaining, ct, generation: generation).ConfigureAwait(false);
            if (result.Error != null || generation != ArrInstanceConfiguration.Generation
                || result.Node is not JsonObject envelope || envelope["records"] is not JsonArray records
                || IntN(envelope["page"]) != scan.Page || LongN(envelope["totalRecords"]) is not long total
                || total < 0 || records.Count > HistoryPageSize
                || (records.Count < HistoryPageSize && total > (scan.Page - 1L) * HistoryPageSize + records.Count))
                return false;

            var imports = new List<HistoryImport>();
            var reachedWatermark = false;
            var newest = scan.Newest;
            var replayStart = scan.ReplayStart;
            foreach (var record in records)
            {
                if (record is not JsonObject row || !TryHistoryDate(row, out var date)) return false;
                newest = newest is { } previous && previous > date ? previous : date;
                // The first date of a descending scan anchors replay to the destination's clock.
                replayStart ??= date.AddMinutes(-30);
                if (date < scan.Since || date < replayStart)
                {
                    reachedWatermark = true;
                    break;
                }

                if (ParseImport(destination, row, date) is { } entry) imports.Add(entry);
            }

            scan.Newest = newest;
            scan.ReplayStart = replayStart;
            scan.Imports.AddRange(imports);
            if (reachedWatermark || (long)scan.Page * HistoryPageSize >= total)
            {
                state.History = null;
                AdmitHistory(destination, state, generation, now, scan);
                return true;
            }

            scan.Page++;
            state.History = scan;
        }
        return true;
    }

    private void AdmitHistory(ArrProgressDestination destination, DestinationState state, long generation,
        DateTimeOffset now, HistoryRead scan)
    {
        var history = scan.Imports.GroupBy(ImportPath, StringComparer.Ordinal)
            .Select(MergeFileHistory)
            .OrderBy(entry => entry.Import.HistoryId);
        DateTimeOffset? refused = null;
        var refusedPaths = new HashSet<string>(StringComparer.Ordinal);
        state.RefusedTitles.Clear();
        var publish = false;
        foreach (var entry in history)
        {
            var id = entry.Import.HistoryId;
            var key = ImportPath(entry);
            if (state.Seen.TryGetValue(key, out var admitted) && admitted.Import.HistoryId >= id) continue;
            if (!bridge.Enqueue(entry.Import, generation))
            {
                refused = refused == null || entry.Date < refused ? entry.Date : refused;
                refusedPaths.Add(key);
                if (entry.ArrId > 0) state.RefusedTitles.Add(entry.ArrId);
                continue;
            }

            state.QueueAt = DateTimeOffset.MinValue;
            if (entry.DownloadId is { Length: > 0 } downloadId)
            {
                if (!state.HiddenDownloads.TryGetValue(downloadId, out var hidden))
                    state.HiddenDownloads[downloadId] = hidden = [];
                if (destination.Movie) hidden.Clear();
                hidden.Add(new(entry, destination.Movie ? now.AddMinutes(2) : null));
                publish |= state.VisibleRows.Any(row => string.Equals(row.DownloadId, downloadId, StringComparison.OrdinalIgnoreCase)
                    && ImportedRow(entry, row));
            }

            state.Seen[key] = entry;
            foreach (var (rowId, gone) in state.Disappeared.ToArray())
                if (gone.Row.ArrId == entry.ArrId && ImportedRow(entry, gone.Row)
                    && (entry.DownloadId == null || gone.Row.DownloadId == null
                        || string.Equals(entry.DownloadId, gone.Row.DownloadId, StringComparison.OrdinalIgnoreCase)))
                    state.Disappeared.Remove(rowId);
        }

        // A truncated queue can't confirm departures. Bound retained imports, evicting the oldest first.
        var overflow = scan.Imports.Count > 0 ? state.HiddenDownloads.Values.Sum(entries => entries.Count) - MaxRows : 0;
        if (overflow > 0)
        {
            foreach (var (id, entry) in state.HiddenDownloads.SelectMany(pair => pair.Value.Select(entry => (pair.Key, entry)))
                .OrderBy(pair => pair.entry.Import.Date).ThenBy(pair => pair.entry.Import.Import.HistoryId).Take(overflow).ToArray())
            {
                var hidden = state.HiddenDownloads[id];
                hidden.Remove(entry);
                if (hidden.Count == 0) state.HiddenDownloads.Remove(id);
            }
            publish = true;
        }
        if (publish) PublishQueue(destination, state, generation, now);
        state.Refused = refused.HasValue;
        // Episode identities are kept only for imports that are still waiting for the bridge.
        if (state.Episodes.Count > 0)
        {
            var waiting = scan.Imports.Where(entry => entry.EpisodeId is > 0 && refusedPaths.Contains(ImportPath(entry)))
                .Select(entry => entry.EpisodeId!.Value).ToHashSet();
            foreach (var episodeId in state.Episodes.Keys.Where(episodeId => !waiting.Contains(episodeId)).ToArray())
                state.Episodes.Remove(episodeId);
        }
        if (scan.Newest is not { } newest) return;
        state.ReplayStart = scan.ReplayStart;
        if (state.Watermark is { } previous && previous > newest) newest = previous;
        state.Watermark = refused is { } oldest && oldest < newest ? oldest : newest;
        foreach (var past in state.Seen.Where(pair => pair.Value.Date < state.Watermark.Value.AddSeconds(-1)).ToArray())
            state.Seen.Remove(past.Key);
    }

    private static HistoryImport MergeFileHistory(IGrouping<string, HistoryImport> group)
    {
        var latest = group.MaxBy(entry => entry.Import.HistoryId)!;
        var episodes = group.Where(entry => entry.ArrId == latest.ArrId
                && (latest.FileId != null ? entry.FileId == latest.FileId : entry.Date == latest.Date)
                && string.Equals(entry.DownloadId, latest.DownloadId, StringComparison.OrdinalIgnoreCase))
            .SelectMany(entry => entry.Episodes).Distinct().ToArray();
        var numbered = episodes.Where(episode => episode.Season == latest.Import.Season && episode.Start.HasValue).ToArray();
        return latest with
        {
            Episodes = episodes,
            Import = numbered.Length > 0 ? latest.Import with
            {
                Episode = numbered.Min(episode => episode.Start),
                EpisodeEnd = numbered.Max(episode => episode.End ?? episode.Start),
            } : latest.Import,
        };
    }

    private static HistoryImport? ParseImport(ArrProgressDestination destination, JsonObject record, DateTimeOffset date)
    {
        var data = record["data"] as JsonObject;
        if (Str(record["eventType"])?.EndsWith("Imported", StringComparison.OrdinalIgnoreCase) != true
            || Str(data?["importedPath"]) is not { Length: > 0 } path
            || LongN(record["id"]) is not long id || id <= 0)
            return null;

        var title = record[destination.Movie ? "movie" : "series"] as JsonObject;
        var episode = record["episode"] as JsonObject;
        var number = new ImportedEpisode(IntN(episode?["seasonNumber"] ?? record["seasonNumber"]),
            IntN(episode?["episodeNumber"] ?? record["episodeNumber"]),
            IntN(episode?["episodeNumberEnd"] ?? record["episodeNumberEnd"]), IntN(episode?["tvdbId"]));
        var import = new ArrImport(destination.Key, destination.Movie, id, path, Str(title?["path"]),
            Int(title?[destination.Movie ? "tmdbId" : "tvdbId"]), number.Season, number.Start, number.End, date);
        return new(import, date, Int(record[destination.Movie ? "movieId" : "seriesId"]), Str(record["downloadId"]),
            Str(data?["fileId"]), destination.Movie ? null : IntN(record["episodeId"] ?? episode?["id"]),
            destination.Movie ? [] : [number]);
    }

    private static bool TryHistoryDate(JsonObject row, out DateTimeOffset date) =>
        DateTimeOffset.TryParse(Str(row["date"]), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out date);

    private static string ImportPath(HistoryImport entry) => BridgePaths.PathKey(entry.Import.ImportedPath);

    private static ImportedEpisode EpisodeNumbers(JsonObject? episode) =>
        new(IntN(episode?["seasonNumber"]), IntN(episode?["episodeNumber"]), IntN(episode?["episodeNumberEnd"]), IntN(episode?["tvdbId"]));

    private sealed record HistoryImport(ArrImport Import, DateTimeOffset Date, int ArrId, string? DownloadId,
        string? FileId, int? EpisodeId, ImportedEpisode[] Episodes);
    private sealed record ImportedEpisode(int? Season, int? Start, int? End, int? TvdbId);
    private sealed record HiddenImport(HistoryImport Import, DateTimeOffset? Until);
    private sealed record TitleIdentity(int Provider, string? Path, DateTimeOffset Expires);

    /// <summary>A looked-up episode identity. An unresolved one is fetched again after a minute, after five more, and then
    /// only for a newer history record.</summary>
    private sealed record EpisodeLookup(ImportedEpisode Episode, long HistoryId, int Attempts, DateTimeOffset RetryAt)
    {
        public bool Reusable(long historyId, DateTimeOffset now) =>
            (Episode.Season.HasValue && Episode.Start.HasValue) || (historyId == HistoryId && now < RetryAt);
    }
    private readonly record struct RowTiming(DateTimeOffset ChangedAt, bool DisplayChanged);

    private sealed class HistoryRead(DateTimeOffset? since, DateTimeOffset? replayStart)
    {
        public DateTimeOffset? Since { get; } = since;
        public DateTimeOffset? ReplayStart { get; set; } = replayStart;
        public DateTimeOffset? Newest { get; set; }
        public int Page { get; set; } = 1;
        public bool Incremental { get; init; }
        public int NextImport { get; set; }
        public Dictionary<int, ImportedEpisode> Episodes { get; } = [];
        public List<HistoryImport> Imports { get; } = [];
    }

    private sealed class PollBackoff
    {
        private int _failures;
        private DateTimeOffset _retryAt;

        public bool Due(DateTimeOffset now, bool ordinarilyDue) =>
            _failures == 0 ? ordinarilyDue : now >= _retryAt;

        public void Record(bool success, DateTimeOffset completed, int cadence)
        {
            if (success)
            {
                _failures = 0;
                return;
            }

            _failures = Math.Min(_failures + 1, 4);
            _retryAt = completed.AddSeconds(_failures switch
            {
                1 => 5,
                2 => 15,
                3 => 60,
                _ => cadence,
            });
        }
    }

    private sealed class DestinationState(string apiKey, ArrPathMapping[] mappings)
    {
        public string ApiKey { get; set; } = apiKey;
        public ArrPathMapping[] Mappings { get; } = mappings;
        public DateTimeOffset? ReplayStart { get; set; }
        public DateTimeOffset? Watermark { get; set; }
        public HistoryRead? History { get; set; }
        public DateTimeOffset QueueAt { get; set; } = DateTimeOffset.MinValue;
        public DateTimeOffset HistoryAt { get; set; } = DateTimeOffset.MinValue;
        public PollBackoff QueueBackoff { get; set; } = new();
        public PollBackoff HistoryBackoff { get; set; } = new();
        public long WriteTicks { get; set; }
        public bool Refused { get; set; }
        public DateTimeOffset NextStallAt { get; set; } = DateTimeOffset.MaxValue;
        public ArrProgressRow[] Rows { get; set; } = [];
        public ArrProgressRow[] VisibleRows { get; set; } = [];
        public Dictionary<long, RowTiming> Timing { get; set; } = new();
        public Dictionary<string, List<HiddenImport>> HiddenDownloads { get; } = new(StringComparer.OrdinalIgnoreCase);
        public Dictionary<long, (ArrProgressRow Row, DateTimeOffset Until)> Disappeared { get; } = new();
        public Dictionary<int, TitleIdentity> Titles { get; } = new();
        public HashSet<int> RefusedTitles { get; } = [];
        public Dictionary<int, EpisodeLookup> Episodes { get; } = new();
        public Dictionary<string, HistoryImport> Seen { get; } = new(StringComparer.Ordinal);
    }
}
