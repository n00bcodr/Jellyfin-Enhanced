using System.Globalization;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services.Acquire;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services;

/// <summary>One arr queue row reduced to routing identity and progress.</summary>
internal sealed record ArrProgressRow(long Id, int ArrId, int ProviderId, string? TitlePath,
    int? Season, int? Episode, int? EpisodeEnd, int? EpisodeTvdbId, string? Mode, double? Pct, bool ImportDue)
{
    internal string? DownloadId { get; init; }
    internal int? ArrEpisodeId { get; init; }
    internal bool ImportBlocked { get; init; }
    internal bool Queued { get; init; }
    internal bool Live { get; init; }
    internal (string? Status, string? State, string? TrackedStatus) TransferState { get; init; }
}

/// <summary>Rows keyed by destination and provider identity, plus a short record of disappeared rows.</summary>
internal sealed record ArrProgressQueue(string InstanceKey, bool Movie, ArrProgressRow[] Rows,
    (ArrProgressRow Row, DateTimeOffset Until)[] Recent)
{
    internal bool HasLiveRows { get; } = Rows.Any(row => row.Live);

    /// <summary>Provider-indexed current rows.</summary>
    internal ILookup<int, ArrProgressRow> ByTitle { get; } = Rows.Where(row => row.Mode != null).ToLookup(row => row.ProviderId);

    /// <summary>Provider-indexed recently removed rows.</summary>
    internal ILookup<int, (ArrProgressRow Row, DateTimeOffset Until)> RecentByTitle { get; } = Recent.ToLookup(entry => entry.Row.ProviderId);
}

/// <summary>An immutable queue view for one request.</summary>
internal sealed record ArrProgressQueueView(ArrProgressQueue[] Queues, string Revision);

/// <summary>Publishes complete instance reads and tracks progress consumer interest.</summary>
public sealed class ArrQueueSnapshot
{
    private readonly object _gate = new();
    private readonly Dictionary<string, ArrProgressQueue> _queues = new(StringComparer.Ordinal);
    private long _generation = -1;
    private long _interestTicks;
    private long _writeTicks;
    private string _queueRevision = string.Empty;

    /// <summary>Records a progress or revision read.</summary>
    internal void MarkInterest(DateTimeOffset now) => Interlocked.Exchange(ref _interestTicks, now.UtcTicks);

    /// <summary>Records a successful or uncertain JE write that could have started a download.</summary>
    internal void Wake(DateTimeOffset now) => Interlocked.Exchange(ref _writeTicks, now.UtcTicks);

    /// <summary>The last write that should expedite watcher reads.</summary>
    internal long WriteTicks => Interlocked.Read(ref _writeTicks);

    /// <summary>Whether a progress route has been read in the last two minutes.</summary>
    internal bool HasInterest(DateTimeOffset now) =>
        now.UtcTicks - Interlocked.Read(ref _interestTicks) < TimeSpan.FromMinutes(2).Ticks;

    /// <summary>Whether a JE write started the fast queue window.</summary>
    internal static bool HasRecentWrite(DateTimeOffset now, long writeTicks) =>
        now.UtcTicks - writeTicks < TimeSpan.FromSeconds(60).Ticks;

    /// <summary>Publishes one destination’s current visible rows.</summary>
    internal void Publish(long generation, ArrProgressDestination destination, ArrProgressRow[] rows, DateTimeOffset now)
    {
        lock (_gate)
        {
            if (generation != ArrInstanceConfiguration.Generation) return;
            Reset(generation);
            var ids = rows.Select(row => row.Id).ToHashSet();
            var recent = _queues.TryGetValue(destination.Key, out var old)
                ? old.Recent.Where(entry => entry.Until > now && !ids.Contains(entry.Row.Id))
                    .Concat(old.Rows.Where(row => row.Mode != null && !ids.Contains(row.Id))
                        .Select(row => (row, now.AddMinutes(2)))).ToArray()
                : [];
            _queues[destination.Key] = new ArrProgressQueue(destination.Key, destination.Movie, rows, recent);
            UpdateRevision();
        }
    }

    /// <summary>Reads the current generation and combines queue and hold revisions without any I/O.</summary>
    internal ArrProgressQueueView Read(long generation, BridgeImportReadiness readiness, bool arrival,
        PluginConfiguration? config = null)
    {
        lock (_gate)
        {
            ArrProgressQueue[] queues = [];
            if (_generation == generation)
                queues = _queues.Values.ToArray();
            else if (generation > _generation && config != null)
            {
                // Until the watcher observes the save, keep rows for destinations still enabled.
                queues = ArrProgressConfiguration.Destinations(config)
                    .Select(destination => _queues.GetValueOrDefault(destination.Key)).OfType<ArrProgressQueue>().ToArray();
            }
            var revision = ArrInstanceConfiguration.Hash(FormattableString.Invariant(
                $"{generation}:{_queueRevision}:{(arrival ? readiness.Revision : 0)}"));
            return new(queues, revision);
        }
    }

    /// <summary>Moves to a settings generation, retaining snapshots for unchanged destinations.</summary>
    internal void Reset(long generation, IReadOnlySet<string>? retained = null)
    {
        lock (_gate)
        {
            if (_generation == generation) return;
            if (retained == null) _queues.Clear();
            else
                foreach (var key in _queues.Keys.Where(key => !retained.Contains(key)).ToArray())
                    _queues.Remove(key);
            UpdateRevision();
            _generation = generation;
        }
    }

    private void UpdateRevision()
    {
        var parts = _queues.Values.OrderBy(queue => queue.InstanceKey, StringComparer.Ordinal)
            .SelectMany(queue => queue.Rows.OrderBy(row => row.Id).Select(row => string.Create(CultureInfo.InvariantCulture,
                $"{queue.InstanceKey}:{row.Id}:{row.ProviderId}:{row.TitlePath}:{row.Season}:{row.Episode}:{row.EpisodeEnd}:{row.EpisodeTvdbId}:{row.Mode}:{row.Pct}:{row.Live}:{row.ImportDue}:{row.Queued}")));
        _queueRevision = ArrInstanceConfiguration.Hash(string.Join('\n', parts));
    }
}
