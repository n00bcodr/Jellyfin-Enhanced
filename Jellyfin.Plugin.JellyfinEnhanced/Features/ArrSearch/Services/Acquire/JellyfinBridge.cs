using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Models;
using Microsoft.Extensions.Hosting;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.ArrSearch.Services.Acquire;

/// <summary>One history-confirmed import, without upstream display data or credentials.</summary>
internal sealed record ArrImport(
    string InstanceKey, bool Movie, long HistoryId, string ImportedPath, string? TitlePath,
    int ProviderId, int? Season, int? Episode, int? EpisodeEnd = null,
    DateTimeOffset? ImportedAt = null);

/// <summary>Picks up stable imports by refreshing just their known item or the affected folder paths.</summary>
internal sealed class JellyfinBridge(
    IJellyfinLibraryAccess library, BridgeImportReadiness readiness, Logger logger, TimeProvider? clock = null) : BackgroundService
{
    private const int Capacity = 500;
    private static readonly TimeSpan FileVisibilityGrace = TimeSpan.FromMinutes(2);
    private static readonly TimeSpan OldImport = TimeSpan.FromMinutes(30);
    private static readonly TimeSpan ValidationBudget = TimeSpan.FromMinutes(2);

    /// <summary>When an item is read again whose first tries did not end well, counted from the end of those. After the last one Jellyfin's next scan does it.</summary>
    private static readonly TimeSpan[] LateReads = [TimeSpan.FromMinutes(1), TimeSpan.FromMinutes(5), TimeSpan.FromMinutes(30)];
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;
    private readonly object _gate = new();
    private readonly Dictionary<(string Instance, string Path), PendingImport> _pending = new();
    private readonly Dictionary<string, Pickup> _active = new(StringComparer.Ordinal);
    private readonly Dictionary<string, LateRead> _late = new(StringComparer.Ordinal);
    private Dictionary<string, ArrPathMapping[]> _mappings = new(StringComparer.Ordinal);
    private readonly Dictionary<Guid, (int Attempts, DateTimeOffset RetryAt)> _validationBackoff = new();
    private long _activeGeneration = -1;
    private Func<PluginConfiguration?> _configuration = () => JellyfinEnhanced.Instance?.Configuration;

    /// <summary>Supplies the current config to an isolated bridge in tests.</summary>
    internal void UseConfiguration(Func<PluginConfiguration?> configuration) => _configuration = configuration;

    /// <summary>Accepts an import unless the bridge's bounded intake is full or the destination is stale.</summary>
    internal bool Enqueue(ArrImport import, long generation)
    {
        lock (_gate)
        {
            if (!Current(generation)) return false;
            var key = (import.InstanceKey, BridgePaths.PathKey(import.ImportedPath));
            if (_pending.TryGetValue(key, out var queued))
            {
                if (queued.Import.HistoryId < import.HistoryId) _pending[key] = new(import);
                return true;
            }

            if (_pending.Count >= Capacity) return false;
            _pending.Add(key, new(import));
            return true;
        }
    }

    /// <summary>Runs pickup once every two seconds, with serial folder validation.</summary>
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(2));
        do
        {
            try
            {
                await TickAsync(_clock.GetUtcNow(), stoppingToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                logger.Warning($"[Arr Arrival] Pickup failed ({ex.GetType().Name}).");
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken).ConfigureAwait(false));
    }

    /// <summary>Plans pending work against current mappings and advances pickup and readiness.</summary>
    internal async Task TickAsync(DateTimeOffset now, CancellationToken ct)
    {
        var tickStarted = _clock.GetTimestamp();
        var config = _configuration();
        var generation = ArrProgressConfiguration.Gates(config).Arrival
            ? ArrInstanceConfiguration.Capture(config!).Generation : -1;
        if (_activeGeneration != generation)
        {
            var mappings = generation < 0 ? new Dictionary<string, ArrPathMapping[]>(StringComparer.Ordinal)
                : ArrProgressConfiguration.Destinations(config!).ToDictionary(destination => destination.Key,
                    destination => ArrPathMapping.Parse(destination.Instance.PathMappings), StringComparer.Ordinal);
            lock (_gate)
            {
                if (generation < 0) _pending.Clear();
                foreach (var (file, pickup) in _active.ToArray())
                {
                    var instance = pickup.Import.InstanceKey;
                    var enabled = mappings.TryGetValue(instance, out var current);
                    if (enabled && _mappings.TryGetValue(instance, out var previous) && previous.SequenceEqual(current!))
                        continue;

                    readiness.Drop(pickup.File, pickup.Generation);
                    _active.Remove(file);
                    if (!enabled) continue;
                    var key = (instance, BridgePaths.PathKey(pickup.Import.ImportedPath));
                    if (!_pending.TryGetValue(key, out var newer) || newer.Import.HistoryId < pickup.Import.HistoryId)
                        _pending[key] = new(pickup.Import);
                }
                foreach (var (file, late) in _late.ToArray())
                {
                    if (!mappings.ContainsKey(late.Job.Import.InstanceKey)) _late.Remove(file);
                }
                _mappings = mappings;
                _activeGeneration = generation;
            }
        }

        if (generation < 0) return;
        lock (_gate)
        {
            if (_pending.Count == 0 && _active.Count == 0)
            {
                _validationBackoff.Clear();
                if (_late.Count == 0) return;
            }
        }
        if (library.LibraryScanRunning) return;
        var stable = TimeSpan.FromSeconds(Math.Clamp(config!.ArrBridgeStableSeconds, 0, 60));
        var maxWait = TimeSpan.FromMinutes(Math.Clamp(config.ArrBridgeMetadataWaitMinutes, 1, 120));
        readiness.MaxHold = maxWait + TimeSpan.FromMinutes(5);
        var imports = new List<PendingImport>();
        lock (_gate)
        {
            imports.AddRange(_pending.Values.OrderBy(pending => pending.Import.HistoryId).Take(Capacity - _active.Count));
        }

        if (imports.Count > 0)
        {
            var roots = library.Libraries();
            foreach (var pending in imports)
            {
                if (!Current(generation)) return;
                var import = pending.Import;
                if (_mappings.TryGetValue(import.InstanceKey, out var mappings) && !TryPlan(pending, mappings, roots, now))
                    continue;
                lock (_gate)
                {
                    var key = (import.InstanceKey, BridgePaths.PathKey(import.ImportedPath));
                    if (_pending.TryGetValue(key, out var queued) && queued == pending)
                        _pending.Remove(key);
                }
            }
        }

        // Look at each affected folder once per level, even when several files belong to a new season.
        var refreshes = new List<(Pickup Job, RefreshPlan Plan)>();
        var twins = new List<(Guid Series, Guid Item)>();
        foreach (var pickup in _active.Values.ToArray())
        {
            if (!Current(generation)) return;
            if (now - pickup.Began >= maxWait)
            {
                logger.Warning($"[Arr Arrival] Timed out reading the import at {pickup.File}.");
                Finish(pickup, pickup.MediaRead ? "metadata pending" : null, release: pickup.MediaRead, now);
                continue;
            }

            var stamp = library.FileStamp(pickup.File);
            if (stamp != pickup.Stamp)
            {
                pickup.Stamp = stamp;
                pickup.StableSince = now;
                pickup.ProbeAttempts = 0;
                pickup.LateReadsBegan = false;
                pickup.MediaRead = false;
            }

            if (stamp == null)
            {
                pickup.MissingSince ??= now;
                if (now - pickup.MissingSince >= FileVisibilityGrace)
                {
                    logger.Info($"[Arr Arrival] Import at {pickup.File} is no longer visible. Leaving it to Jellyfin's scan.");
                    Finish(pickup, null, release: false, now);
                }
                continue;
            }

            pickup.MissingSince = null;
            if (now - pickup.StableSince < stable) continue;
            if (library.FindByPath(pickup.File) is { } item)
            {
                FollowItem(pickup, item, stamp.Value, now, twins);
                continue;
            }

            var plan = BridgePaths.Plan(pickup.File, pickup.Roots, library.FindByPath);
            if (plan.Outcome == RefreshOutcome.Refresh && plan.RefreshPaths.Count > 0)
                refreshes.Add((pickup, plan));
            else if (plan.Outcome != RefreshOutcome.Present)
            {
                logger.Info($"[Arr Arrival] Leaving import at {pickup.File} to Jellyfin's scan (no folder JE can refresh: {plan.Outcome}).");
                Finish(pickup, null, release: false, now);
            }
        }

        // One physical series at a time: a failure is logged and the other series' twins are still removed.
        foreach (var series in twins.GroupBy(twin => twin.Series))
        {
            if (!Current(generation)) break;
            try
            {
                library.RemoveMissingTwins(series.Select(twin => twin.Item).ToArray());
            }
            catch (Exception ex)
            {
                logger.Warning($"[Arr Arrival] Removing missing episodes the import fills failed ({ex.GetType().Name}).");
            }
        }

        var folders = refreshes.ToLookup(entry => entry.Plan.AncestorId!.Value);
        foreach (var idle in _validationBackoff.Keys.Where(id => !folders.Contains(id)).ToArray())
            _validationBackoff.Remove(idle);

        foreach (var group in folders)
        {
            if (!Current(generation)) return;
            if (library.LibraryScanRunning) break;
            var retry = _validationBackoff.GetValueOrDefault(group.Key);
            if (retry.RetryAt > now + _clock.GetElapsedTime(tickStarted)) continue;
            var paths = group.SelectMany(entry => entry.Plan.RefreshPaths).Concat(NewSiblings(group.First().Plan))
                .Distinct(StringComparer.Ordinal).ToArray();
            foreach (var (job, _) in group)
            {
                // At every read: a new season takes two, and as long as Jellyfin has no item for the file, it wrote no NFO file either.
                job.NfoTitle = library.FindNfoTitle(job.File, job.Import.Movie);
                job.Validated = true;
            }

            using var budget = new CancellationTokenSource(ValidationBudget, _clock);
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct, budget.Token);
            try
            {
                try
                {
                    await library.RefreshFolderAsync(group.Key, paths, timeout.Token).ConfigureAwait(false);
                }
                finally
                {
                    library.InvalidatePathLookup(group.Key);
                }
                if (group.All(entry => BridgePaths.Plan(entry.Job.File, entry.Job.Roots, library.FindByPath).AncestorId != group.Key))
                {
                    _validationBackoff.Remove(group.Key);
                    continue;
                }
            }
            catch (Exception ex) when (!ct.IsCancellationRequested)
            {
                logger.Warning($"[Arr Arrival] Folder validation failed ({ex.GetType().Name}).");
            }

            // Hold the folder's backoff across new imports that need the same validation.
            var delay = TimeSpan.FromSeconds(15 << retry.Attempts);
            var completed = now + _clock.GetElapsedTime(tickStarted);
            _validationBackoff[group.Key] = (Math.Min(retry.Attempts + 1, 2), completed + (delay < maxWait ? delay : maxWait));
        }

        if (!library.LibraryScanRunning) ReadLate(now);
    }

    /// <summary>
    /// The folder's other new video files (at most 200). Jellyfin's validation creates every new child it finds there,
    /// but reads metadata only for the refresh paths: a file whose import is not read yet would be added without it.
    /// </summary>
    private IEnumerable<string> NewSiblings(RefreshPlan plan)
    {
        if (plan.Ancestor == null) return [];
        return library.MediaFiles(plan.Ancestor).Select(BridgePaths.Norm)
            .Where(path => library.FindByPath(path) == null).Take(200).ToList();
    }

    private bool Current(long generation)
        => generation == ArrInstanceConfiguration.Generation
            && _configuration() is { ArrSearchEnabled: true, ArrArrivalEnabled: true };

    // False leaves the import in the bounded intake for another visibility check.
    private bool TryPlan(PendingImport pending, ArrPathMapping[] mappings, IReadOnlyList<JfLibraryRoot> roots, DateTimeOffset now)
    {
        var import = pending.Import;
        if (!BridgePaths.IsAbsoluteSafe(import.ImportedPath))
        {
            logger.Info("[Arr Arrival] Leaving an import with an invalid path to Jellyfin's scan.");
            return true;
        }

        var file = BridgePaths.InLibraryCase(BridgePaths.Map(import.ImportedPath, mappings).Path, roots);
        var title = import.TitlePath is { } path ? BridgePaths.Map(path, mappings).Path : null;
        var (_, location) = BridgePaths.LibraryOf(file, roots);
        if (!BridgePaths.IsAbsoluteSafe(file) || location == null)
        {
            logger.Info($"[Arr Arrival] Leaving import at {file} to Jellyfin's scan (unmapped path or unknown title).");
            return true;
        }

        var key = BridgePaths.PathKey(file);
        if (_active.TryGetValue(key, out var previous) && previous.Import.InstanceKey == import.InstanceKey
            && previous.Import.HistoryId >= import.HistoryId) return true;
        if (library.FileStamp(file) is not { } stamp)
        {
            pending.FirstMissingAt ??= now;
            if (now - pending.FirstMissingAt < FileVisibilityGrace) return false;
            // After a start the last imports are read again, and a file replaced meanwhile is rightly gone.
            if (import.ImportedAt is { } imported && pending.FirstMissingAt - imported > OldImport)
                logger.Debug($"[Arr Arrival] The file of an earlier import is no longer there: {file}");
            else
                logger.Info($"[Arr Arrival] Import at {file} did not become visible. Leaving it to Jellyfin's scan.");
            return true;
        }
        var item = library.FindByPath(file);
        if (item?.Kind != (import.Movie ? "movie" : "episode")) item = null;
        var seriesId = Guid.Empty;
        if (item == null && !KnownTitle())
        {
            logger.Info($"[Arr Arrival] Leaving import at {file} to Jellyfin's scan (unknown title).");
            return true;
        }

        // Hold only an import JE will refresh: never a TV root, and no library root other than a movie library's
        // (a known movie in a mixed library, for example).
        if (item == null && BridgePaths.Plan(file, roots, library.FindByPath) is { Outcome: not (RefreshOutcome.Refresh or RefreshOutcome.Present) } plan)
        {
            logger.Info($"[Arr Arrival] Leaving import at {file} to Jellyfin's scan (no folder JE can refresh: {plan.Outcome}).");
            return true;
        }

        var job = new Pickup(import, file, roots, now, item != null) { Stamp = stamp };
        _active[key] = job;
        // A new file adds an episode unless it replaces playable ones (an upgrade Sonarr renamed). A movie is only
        // picked up beside a known copy, so it is never a new title.
        var newFile = !job.Existing && !import.Movie && !(import.Season is int season && import.Episode is int episode
            && library.HasPlayableEpisodes(seriesId, season, episode, Math.Max(episode, import.EpisodeEnd ?? episode)));
        readiness.Begin(file, job.Generation, import.ProviderId > 0 ? ProviderKey(import) : null, import.Season, import.Episode, import.EpisodeEnd, newFile);
        if (item != null) readiness.Attach(file, job.Generation, item.Id);
        return true;

        bool KnownTitle()
        {
            if (!import.Movie)
            {
                // A physical series ancestor is sufficient, including newly created season folders.
                for (var parent = BridgePaths.Parent(file); parent != null && BridgePaths.IsUnder(parent, location!);
                     parent = BridgePaths.Parent(parent))
                {
                    if (library.FindByPath(parent) is { Kind: "series" } series)
                    {
                        seriesId = series.Id;
                        return true;
                    }
                }
                return false;
            }

            if (import.ProviderId <= 0) return false;
            var folder = title != null && BridgePaths.IsUnder(file, title) ? title : BridgePaths.Parent(file);
            return folder != null && library.TitlePaths(true, import.ProviderId).Any(copy => BridgePaths.IsUnder(copy, folder));
        }
    }

    private void FollowItem(Pickup job, JfPathItem item, (long Size, DateTime ModifiedUtc) stamp,
        DateTimeOffset now, List<(Guid Series, Guid Item)> twins)
    {
        if (item.Kind != (job.Import.Movie ? "movie" : "episode")) return;
        readiness.Attach(job.File, job.Generation, item.Id);
        var facts = library.ReadFacts(item.Id);
        var created = !job.Existing && job.Validated;
        var judged = facts == null ? null : BridgeHydration.Judge(facts);
        var refreshed = job.ProbeAttempts > 0 && facts?.LastRefreshed >= job.ProbeAt;
        // Jellyfin dates an item once a read of it ended without a failure. One it never read to the end can look complete with a
        // comment and a picture from inside the video. It is as new as one JE added, whoever did: the read of another file in
        // the folder, or a scan.
        var unread = facts is { LastRefreshed: null };
        var isNew = created || unread;
        var currentMedia = facts is { Probed: true } && facts.Stamp == stamp && (isNew || refreshed);
        var needsRead = !currentMedia || (isNew && judged is { Skeletal: true });
        var firstRead = job.ProbeAttempts == 0 && (!created || judged is { Complete: false } || unread);
        var retry = job.ProbeAttempts is > 0 and < 3 && needsRead
            && now.UtcDateTime - job.ProbeAt >= TimeSpan.FromSeconds(job.ProbeAttempts == 1 ? 30 : 90);
        if (firstRead || retry)
        {
            if (isNew) ReadWhole(job, item.Id, late: false);
            else library.QueueFileRefresh(item.Id);
            job.ProbeAttempts++;
            job.ProbeAt = now.UtcDateTime;
            return;
        }

        if (!currentMedia || facts == null) return;
        job.MediaRead = true;

        if (facts.Kind == "episode")
        {
            if (facts.Season == null || facts.Episode == null || facts.SeriesId == Guid.Empty || facts.SeasonId == Guid.Empty)
                return;
            if (!job.TwinsChecked)
            {
                twins.Add((facts.SeriesId, item.Id));
                job.TwinsChecked = true;
            }
        }

        if (unread && now.UtcDateTime - job.ProbeAt < TimeSpan.FromSeconds(30)) return;
        if (job.ProbeAttempts == 3 || !needsRead) ReadLaterIfUnread(job, item.Id, facts, now);
        if (!isNew || judged is { Complete: true } || (judged is { OnlySoftMissing: true } && refreshed))
            Finish(job, null, release: true, now);
        else if (job.ProbeAttempts == 3 && refreshed)
            Finish(job, judged?.Describe(), release: true, now);
    }

    private void Finish(Pickup job, string? missing, bool release, DateTimeOffset now)
    {
        if (release) readiness.Release(job.File, job.Generation, missing);
        else readiness.Drop(job.File, job.Generation);
        var key = BridgePaths.PathKey(job.File);
        _active.Remove(key);
        if (library.FindByPath(job.File) is { } item) ReadLaterIfUnread(job, item.Id, library.ReadFacts(item.Id), now);
    }

    private void ReadLaterIfUnread(Pickup job, Guid item, JfItemFacts? facts, DateTimeOffset now)
    {
        // Once for each import: after the last of these reads, or a title given by hand, it may still be held back.
        if (facts is not { LastRefreshed: null } || job.Stamp == null || job.LateReadsBegan) return;
        job.LateReadsBegan = true;
        var key = BridgePaths.PathKey(job.File);
        if (_late.Count < Capacity || _late.ContainsKey(key)) _late[key] = new(job, item, facts.Texts, now);
    }

    // Of an item JE did not add nobody knows what its NFO files said before Jellyfin read it.
    private void ReadWhole(Pickup job, Guid item, bool late) => library.QueueHydration(item, job.Validated ? job.NfoTitle : null, late);

    /// <summary>
    /// Items that go by the name of their file, because a provider is away for longer than the first tries take: Jellyfin
    /// reads them again a few times, each when nothing else waits in its line. So at most the one read that is under way lies
    /// between what was looked at here and the read, and no second read of the same item waits behind the first.
    /// </summary>
    private void ReadLate(DateTimeOffset now)
    {
        foreach (var (key, late) in _late.ToArray())
        {
            if (now - late.Since < LateReads[late.Reads]) continue;
            if (library.ReadsWaiting) return;
            // A time that passed during a scan, or behind other reads, is not made up for.
            do late.Reads++; while (late.Reads < LateReads.Length && now - late.Since >= LateReads[late.Reads]);
            if (late.Reads == LateReads.Length) _late.Remove(key);
            try
            {
                // Read to the end since, gone, another file (with an import of its own), or somebody gave it a title: nothing left to do.
                if (_active.GetValueOrDefault(key, late.Job) == late.Job && library.FileStamp(late.Job.File) == late.Job.Stamp
                    && library.ReadFacts(late.Item) is { LastRefreshed: null } facts && facts.Texts == late.Texts)
                    ReadWhole(late.Job, late.Item, late: true);
                else _late.Remove(key);
            }
            catch (Exception ex)
            {
                logger.Warning($"[Arr Arrival] Reading {late.Job.File} again failed ({ex.GetType().Name}).");
            }
        }
    }

    /// <summary>The title portion of the frozen key, shared by holds and detail responses.</summary>
    internal static string ProviderKey(ArrImport import) => import.Movie
        ? FormattableString.Invariant($"movie:tmdb:{import.ProviderId}")
        : FormattableString.Invariant($"tv:tvdb:{import.ProviderId}");

    private sealed class PendingImport(ArrImport import)
    {
        public ArrImport Import { get; } = import;
        public DateTimeOffset? FirstMissingAt { get; set; }
    }

    private sealed class LateRead(Pickup job, Guid item, int texts, DateTimeOffset since)
    {
        public Pickup Job { get; } = job;
        public Guid Item { get; } = item;
        public int Texts { get; } = texts;
        public DateTimeOffset Since { get; } = since;
        public int Reads { get; set; }
    }

    private sealed class Pickup(ArrImport import, string file, IReadOnlyList<JfLibraryRoot> roots, DateTimeOffset began, bool existing)
    {
        public ArrImport Import { get; } = import;
        public string File { get; } = file;
        public string Generation { get; } = FormattableString.Invariant($"{import.InstanceKey}:{import.HistoryId}");
        public IReadOnlyList<JfLibraryRoot> Roots { get; } = roots;
        public DateTimeOffset Began { get; } = began;
        public bool Existing { get; } = existing;
        public (long Size, DateTime ModifiedUtc)? Stamp { get; set; }
        public DateTimeOffset StableSince { get; set; } = began;
        public DateTimeOffset? MissingSince { get; set; }
        public bool Validated { get; set; }
        /// <summary>The late reads were planned: they are not planned a second time for the same file.</summary>
        public bool LateReadsBegan { get; set; }
        /// <summary>What the NFO files said before JE had Jellyfin read the folder.</summary>
        public JfNfoTitle NfoTitle { get; set; }
        public bool MediaRead { get; set; }
        public int ProbeAttempts { get; set; }
        public DateTime ProbeAt { get; set; }
        public bool TwinsChecked { get; set; }
    }
}
