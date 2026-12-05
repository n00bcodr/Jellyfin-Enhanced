using System.Globalization;
using System.Text.Json.Nodes;
using Jellyfin.Plugin.JellyfinEnhanced.Model.Arr;
using Microsoft.Extensions.Caching.Memory;
using static Jellyfin.Plugin.JellyfinEnhanced.Services.ArrSearch.ArrSearchMapping;

namespace Jellyfin.Plugin.JellyfinEnhanced.Services.ArrSearch;

internal sealed class ArrManageQueue(ArrHttp http)
{
    private const int MaxRows = 500;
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
            if (error != null)
            {
                result.Errors.Add(ArrInstanceConfiguration.Error(match.Instance.Name, error));
                continue;
            }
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
        var path = radarr
            ? $"/api/v3/queue?movieIds={match.ArrId}&includeMovie=false&pageSize=200"
            : $"/api/v3/queue?seriesIds={match.ArrId}&includeEpisode=true&pageSize=1000";
        var (node, error) = await http.SendAsync(match.Instance, HttpMethod.Get, path, null, ArrHttp.LookupTimeout, ct,
            generation: generation).ConfigureAwait(false);
        var records = (node as JsonObject)?["records"];
        if (records is not JsonArray && error == null)
            error = "invalid response";

        var rows = Objects(records)
            .Where(row => Int(row[radarr ? "movieId" : "seriesId"]) == match.ArrId)
            .Take(1000)
            .Select(row => Map(row, service, match.Instance.Name))
            .ToArray();
        var snapshot = new QueueSnapshot(rows, error);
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

    private static QueueRow Map(JsonObject row, string service, string instance)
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
            Service = service,
            GroupKey = string.IsNullOrWhiteSpace(downloadId) ? null
                : ArrInstanceConfiguration.Hash($"{instance.Length}:{instance}{downloadId}")[..16],
            Status = Normalize(Str(row["status"]), Str(row["trackedDownloadState"]), Str(row["trackedDownloadStatus"])),
            Progress = progress,
            TimeRemaining = TimeSpan.TryParse(time, CultureInfo.InvariantCulture, out var duration) && duration >= TimeSpan.Zero
                ? time : null,
            TotalSize = size,
            SizeRemaining = sizeLeft,
            SeasonNumber = service == "sonarr" ? IntN(episode?["seasonNumber"] ?? row["seasonNumber"]) : null,
            EpisodeNumber = service == "sonarr" ? IntN(episode?["episodeNumber"] ?? row["episodeNumber"]) : null
        };

        return new(IntN(row["episodeId"] ?? episode?["id"]), IntN(episode?["tvdbId"]), dto);
    }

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
        if (status == "downloadclientunavailable")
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

    private static string? Canonical(string? value) => value?.Trim().Replace("_", "").Replace("-", "").ToLowerInvariant();

    private sealed record QueueSnapshot(QueueRow[] Rows, string? Error);
    private sealed record QueueRow(int? EpisodeId, int? TvdbId, ArrItemQueueRowDto Dto);
}
