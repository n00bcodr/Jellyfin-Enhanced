using System.Diagnostics;
using System.Globalization;
using System.Text.Json.Nodes;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Models;
using Microsoft.Extensions.Caching.Memory;
using static Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services.ArrSearchMapping;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services;

internal sealed class ArrManageQueue(ArrHttp http)
{
    private const int MaxRows = 500;
    private const int RadarrPageSize = 200;
    /// <summary>Caps upstream records per instance before item and episode filtering.</summary>
    private const int MaxReadRows = 1000;
    private readonly MemoryCache _cache = new(new MemoryCacheOptions { SizeLimit = 64 });
    private long _queueGeneration;

    public void Invalidate() => Interlocked.Increment(ref _queueGeneration);

    public async Task<ArrItemStatusDto> GetAsync(
        ArrResolvedItem item, List<ArrInstanceMatch> matches, long generation, CancellationToken ct)
    {
        var queueGeneration = Interlocked.Read(ref _queueGeneration);
        var snapshots = await Task.WhenAll(matches.Select(match =>
            FetchAsync(item.Service, match, generation, queueGeneration, ct))).ConfigureAwait(false);
        var result = new ArrItemStatusDto();
        var truncated = false;
        for (var index = 0; index < snapshots.Length; index++)
        {
            var (rows, error) = snapshots[index];
            var match = matches[index];
            // An incomplete read keeps any earlier pages and marks this destination as partial.
            if (error != null)
                result.Errors.Add(ArrInstanceConfiguration.Error(match.Instance.Name, error,
                    ArrInstanceConfiguration.Revision(item.Service, match.Instance)));
            foreach (var row in rows.Where(row => Includes(item, match, row)))
            {
                if (result.Items.Count == MaxRows)
                {
                    truncated = true;
                    break;
                }
                result.Items.Add(row.Dto);
            }
        }

        if (truncated)
            result.Errors.Add(ArrInstanceConfiguration.Error(item.ServiceLabel, "status response is limited to 500 rows"));
        result.IsComplete = result.Errors.Count == 0;
        return result;
    }

    private async Task<QueueSnapshot> FetchAsync(
        string service, ArrInstanceMatch match, long generation, long queueGeneration, CancellationToken ct)
    {
        var key = (generation, queueGeneration, service, match.Instance.Name, match.ArrId);
        if (_cache.TryGetValue<QueueSnapshot>(key, out var cached) && cached != null)
            return cached;

        var radarr = service == "radarr";
        var filter = radarr
            ? $"movieIds={match.ArrId}&includeMovie=false&pageSize={RadarrPageSize}"
            : $"seriesIds={match.ArrId}&includeEpisode=true&pageSize={MaxReadRows}";
        // Both queue APIs support addition time. The default time-left sort can reorder rows as they progress.
        var path = $"/api/v3/queue?{filter}&sortKey=added&sortDirection=ascending";
        var revision = ArrInstanceConfiguration.Revision(service, match.Instance);
        var rows = new List<QueueRow>();
        var start = Stopwatch.GetTimestamp();
        var read = 0;
        long total = 0;
        string? error = null;
        for (var page = 1; ; page++)
        {
            ct.ThrowIfCancellationRequested();
            var remaining = ArrHttp.LookupTimeout - Stopwatch.GetElapsedTime(start);
            if (remaining <= TimeSpan.Zero)
            {
                error = "queue read exceeded the time budget";
                break;
            }

            var (node, pageError) = await http.SendAsync(match.Instance, HttpMethod.Get, $"{path}&page={page}", null,
                remaining, ct, generation: generation).ConfigureAwait(false);
            var envelope = node as JsonObject;
            var records = envelope?["records"] as JsonArray;
            var reportedTotal = LongN(envelope?["totalRecords"]);
            if (pageError != null || records == null || (IntN(envelope?["page"]) is int actualPage && actualPage != page)
                || (records.Count == 0 && (reportedTotal ?? total) > read))
            {
                var reason = pageError ?? "invalid response";
                error = page == 1 ? reason : $"queue page {page}: {reason}";
                break;
            }

            var take = Math.Min(records.Count, MaxReadRows - read);
            rows.AddRange(records.Take(take).OfType<JsonObject>()
                .Where(row => Int(row[radarr ? "movieId" : "seriesId"]) == match.ArrId)
                .Select(row => Map(row, service, match.Instance.Name, revision)));
            total = Math.Max(reportedTotal ?? total, read + records.Count);
            read += take;
            if (read >= total)
                break;
            if (read == MaxReadRows)
            {
                error = $"the queue lists {total} rows; only the first {read} were read";
                break;
            }
        }

        var snapshot = new QueueSnapshot(rows.ToArray(), error);
        if (generation == ArrInstanceConfiguration.Generation && queueGeneration == Interlocked.Read(ref _queueGeneration))
            _cache.Set(key, snapshot, new MemoryCacheEntryOptions { Size = 1, AbsoluteExpirationRelativeToNow = TimeSpan.FromSeconds(5) });
        return snapshot;
    }

    private static bool Includes(ArrResolvedItem item, ArrInstanceMatch match, QueueRow row) => item.Kind switch
    {
        ArrMediaKind.Season => row.Dto.SeasonNumber == item.SeasonNumber,
        ArrMediaKind.Episode when row.EpisodeId > 0 => match.EpisodeIds.Contains(row.EpisodeId.Value),
        ArrMediaKind.Episode => (item.EpisodeTvdbId > 0 && row.TvdbId == item.EpisodeTvdbId)
            || item.IncludesEpisodeNumber(row.Dto.SeasonNumber, row.Dto.EpisodeNumber),
        _ => true
    };

    private static QueueRow Map(JsonObject row, string service, string instance, string revision)
    {
        var episode = row["episode"] as JsonObject;
        var size = ByteSize(row["size"]);
        var sizeLeft = ByteSize(row["sizeleft"] ?? row["sizeLeft"]);
        var progress = size > 0 && sizeLeft.HasValue
            ? Math.Round(Math.Clamp((1 - (double)sizeLeft.Value / size.Value) * 100, 0, 100), 1)
            : (double?)null;
        var time = Str(row["timeleft"] ?? row["timeLeft"]);
        var downloadId = Str(row["downloadId"]);

        var dto = new ArrItemQueueRowDto
        {
            InstanceName = instance,
            Revision = revision,
            Service = service,
            GroupKey = string.IsNullOrWhiteSpace(downloadId) ? null
                : ArrInstanceConfiguration.Hash($"{instance.Length}:{instance}{downloadId}")[..16],
            Status = Normalize(Str(row["status"]), Str(row["trackedDownloadState"]), Str(row["trackedDownloadStatus"])),
            Progress = progress,
            TimeRemaining = TimeSpan.TryParse(time, CultureInfo.InvariantCulture, out var duration) && duration >= TimeSpan.Zero
                ? time : null,
            TotalSize = size,
            SizeRemaining = sizeLeft,
            Quality = NonBlank(Str(((row["quality"] as JsonObject)?["quality"] as JsonObject)?["name"])),
            ReleaseTitle = NonBlank(Str(row["title"])),
            SeasonNumber = service == "sonarr" ? IntN(episode?["seasonNumber"] ?? row["seasonNumber"]) : null,
            EpisodeNumber = service == "sonarr" ? IntN(episode?["episodeNumber"] ?? row["episodeNumber"]) : null
        };

        return new(IntN(row["episodeId"] ?? episode?["id"]), IntN(episode?["tvdbId"]), dto);
    }

    private static string? NonBlank(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static long? ByteSize(JsonNode? node)
    {
        if (LongN(node) is long integer)
            return integer;
        var value = DblN(node);
        return value is >= 0 and < long.MaxValue ? (long)value.Value : null;
    }

    internal static string Normalize(string? status, string? state, string? trackedStatus)
    {
        status = Canonical(status);
        state = Canonical(state);
        trackedStatus = Canonical(trackedStatus);
        if (status == "failed" || state is "failed" or "failedpending")
            return "failed";
        if (state == "importblocked" || trackedStatus is "warning" or "error" || status is "warning" or "error")
            return "importblocked";
        if (status is "downloadclientunavailable" or "fallback")
            return status;
        if (state is "importpending" or "importing")
            return state;
        return status switch
        {
            "queued" or "downloading" or "paused" or "delay" => status,
            "completed" or "importpending" => "importpending",
            "importing" or "importblocked" => status,
            _ when state == "downloading" => "downloading",
            _ => "unknown"
        };
    }

    /// <summary>Normalizes raw arr state spelling without reclassifying it.</summary>
    internal static string? Canonical(string? value) => value?.Trim().Replace("_", "").Replace("-", "").ToLowerInvariant();

    /// <summary>One instance's queue rows and the reason a read was incomplete, if any.</summary>
    private sealed record QueueSnapshot(QueueRow[] Rows, string? Error);
    private sealed record QueueRow(int? EpisodeId, int? TvdbId, ArrItemQueueRowDto Dto);
}
