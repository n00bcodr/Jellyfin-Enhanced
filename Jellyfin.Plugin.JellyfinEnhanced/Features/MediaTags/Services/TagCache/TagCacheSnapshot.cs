using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Serialization;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Hosting;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// The snapshot on disk: loading it at startup, and the debounced saves after changes.
    /// </summary>
    public partial class TagCacheService
    {
        private readonly object _saveLock = new();
        private Timer? _debounceSaveTimer;
        private volatile bool _dirty;
        private long _firstDirtyTicks; // 0 = nothing dirty since the last disk save
        private long _lastDirtyTicks;  // time of the most recent unsaved change (trailing debounce)

        // Disk-save cadence: a save runs 30s after the last applied change, but under
        // sustained change (a metadata refresh where values really do change on every
        // item) the trailing debounce would keep pushing the save out — so cap the
        // deferral at 5 minutes from the first unsaved change. A save writes the
        // changed entries only, until they are too many (see TagCacheJournal.cs).
        private static readonly TimeSpan SaveDebounce = TimeSpan.FromSeconds(30);
        private static readonly TimeSpan SaveMaxWait = TimeSpan.FromMinutes(5);

        // While Jellyfin's library scan runs, new and changed items keep arriving
        // for as long as it lasts (hours for a big import) with gaps long enough
        // for the 30s debounce to fire, and a big import soon makes them whole
        // saves (hundreds of MB on large libraries): stretch both to 10 minutes, so a scan
        // costs one write per 10 minutes — the most a crash can lose — plus one
        // shortly after it ends. An armed save re-checks the scan state every
        // ScanSavePoll (OnSaveTimer), so the end of a scan is noticed within that
        // interval rather than up to ten minutes later.
        private static readonly TimeSpan ScanSaveDebounce = TimeSpan.FromMinutes(10);
        private static readonly TimeSpan ScanSaveMaxWait = TimeSpan.FromMinutes(10);
        private static readonly TimeSpan ScanSavePoll = TimeSpan.FromSeconds(30);

        // On-disk serialization: nulls omitted. Every nullable property of the
        // persisted types (TagCacheDiskFormat, TagCacheEntry, TagStreamData,
        // TagMediaStream, TagMediaSource) reads back as null whether it was absent
        // or an explicit null, and the non-nullable ones (SchemaVersion, Version,
        // LastModified, LastReconciledUtcTicks, LastUpdated, Items) are never
        // null, so LoadFromDisk (default options) is unaffected and the file is
        // roughly a third smaller. One shared instance: System.Text.Json caches
        // its type metadata per options object.
        // Entries leave out StatusEpisodeIds: every episode of a season holds its
        // season's whole contributor list, so writing it with each entry costs
        // (episodes in the season)² ids per season, about a fifth of the file on a
        // real TV library and tens of MB for a 1,000-episode season. The snapshot
        // stores each distinct list once instead (TagCacheDiskFormat.StatusLists,
        // see ShareStatusLists and RestoreStatusLists).
        private static readonly JsonSerializerOptions DiskJsonOptions = new()
        {
            WriteIndented = false,
            DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
            TypeInfoResolver = System.Text.Json.Serialization.Metadata.JsonTypeInfoResolver.WithAddedModifier(
                new System.Text.Json.Serialization.Metadata.DefaultJsonTypeInfoResolver(),
                static typeInfo =>
                {
                    if (typeInfo.Type != typeof(TagCacheEntry)) return;
                    foreach (var property in typeInfo.Properties)
                    {
                        if (property.AttributeProvider is System.Reflection.PropertyInfo clrProperty
                            && clrProperty.Name == nameof(TagCacheEntry.StatusEpisodeIds))
                        {
                            property.ShouldSerialize = static (_, _) => false;
                        }
                    }

                    SavedStreamData.KeepAsText(typeInfo);
                }),
        };

        private string CacheFilePath =>
            Path.Combine(_applicationPaths.PluginsPath, "configurations", "Jellyfin.Plugin.JellyfinEnhanced", "tag-cache.json");

        /// <summary>
        /// Load the cache from disk (startup, or the re-enable transition).
        /// Runs under _rebuildLock so the publish can't interleave with a
        /// build's swap or a disable's release, and re-checks the setting under
        /// the lock so a load racing a disable can't resurrect the cache the
        /// disable just released.
        /// </summary>
        /// <param name="settingsJustRead">Everybody's settings were read a moment ago, or did not answer: do not ask again who shows logos.</param>
        public void LoadFromDisk(bool settingsJustRead = false)
        {
            _rebuildLock.Wait();
            try
            {
                if (ShouldAbortCacheWork) return;
                LoadFromDiskCore(settingsJustRead);
            }
            finally
            {
                _rebuildLock.Release();
            }
        }

        /// <summary>
        /// Load the cache from disk only when no cache is published yet (startup, so a manual re-run
        /// of the startup task keeps a live cache and its unsaved changes, and does not overwrite a
        /// build that finishes before this call takes the lock).
        /// </summary>
        /// <param name="settingsJustRead">Everybody's settings were read a moment ago, or did not answer: do not ask again who shows logos.</param>
        internal void LoadFromDiskIfUnloaded(bool settingsJustRead = false)
        {
            if (!_cacheReleased || ShouldAbortCacheWork) return;
            _rebuildLock.Wait();
            try
            {
                if (!_cacheReleased || ShouldAbortCacheWork) return;
                LoadFromDiskCore(settingsJustRead);
            }
            finally
            {
                _rebuildLock.Release();
            }
        }

        /// <summary>
        /// Give the entries of a cache about to be published (a snapshot just read, a full build's new dictionary)
        /// one instance of each repeated string (see <see cref="TagCacheStringCanonicalizer"/>). Values stay equal,
        /// so every response, snapshot and ETag is unchanged. Throws only to cancel: any other failure leaves some
        /// references replaced and the rest as they were, all equal, and the publish goes ahead. Not used by the
        /// flush, reconcile or on-demand paths, which change entries in the live cache.
        /// </summary>
        /// <param name="items">The unpublished entries.</param>
        /// <param name="pass">"loaded" or "built", for the log.</param>
        /// <param name="cancellationToken">The build's token (none for a load).</param>
        /// <exception cref="OperationCanceledException">The build was cancelled during the pass.</exception>
        private void ShareRepeatedStrings(IReadOnlyCollection<KeyValuePair<string, TagCacheEntry>> items, string pass, CancellationToken cancellationToken)
        {
            try
            {
                var sw = System.Diagnostics.Stopwatch.StartNew();
                var distinct = TagCacheStringCanonicalizer.Canonicalize(items, cancellationToken);
                _logger.Debug($"[TagCache] Shared repeated strings of {items.Count} {pass} entries ({distinct} distinct strings) in {sw.ElapsedMilliseconds} ms");
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                // A cancelled build publishes nothing, as when it is cancelled between pages.
                throw;
            }
            catch (Exception ex)
            {
                _logger.Warning($"[TagCache] Could not share repeated strings of the {pass} cache: {ex.Message}");
            }
        }

        /// <summary>What the files hold, ready to publish: its entries, their schema, and the length of the journal when it can go on.</summary>
        private sealed record SavedCache(TagCacheDiskFormat Data, ConcurrentDictionary<string, TagCacheEntry> Entries, int EntrySchema, long? JournalBytes);

        /// <summary>Read the snapshot and the saves after it. Asks nothing but the files, so it can run before the library is there.</summary>
        /// <param name="path">The snapshot.</param>
        /// <returns>Null when it holds no entries that can be shown. Throws for a damaged file.</returns>
        private SavedCache? ReadSavedCache(string path)
        {
            var data = ReadSnapshot(path, OnSavedTracksDamaged);
            if (data?.Items == null) return null;
            // Discard a cache written by an older schema (e.g. predating
            // SeriesId) rather than serving entries the strip paths can't
            // process. Starting empty is safe — the refresh task rebuilds it.
            // One whose entries only lack something harmless is shown until then
            // (OldestServableSchemaVersion). Both layouts load (see SnapshotSchemaVersion).
            var entrySchema = data.SchemaVersion >= SnapshotLayout ? data.SchemaVersion - SnapshotLayout : data.SchemaVersion;
            if (entrySchema is < OldestServableSchemaVersion or > CurrentCacheSchemaVersion)
            {
                _logger.Info($"[TagCache] On-disk cache schema v{data.SchemaVersion} != current v{CurrentCacheSchemaVersion}; discarding {data.Items.Count} entries and rebuilding on next scan.");
                return null;
            }

            // Entries without their contributor lists would skip the per-user
            // Status filter, so a snapshot that can't restore them is discarded.
            // Restored before the strings are shared, so the lists a snapshot
            // stores once (StatusLists) hold the entry keys' strings too.
            var lists = new Dictionary<string[], string[]>(new StatusSourceComparer());
            if (!RestoreStatusLists(data, lists))
            {
                _logger.Warning($"[TagCache] On-disk cache is missing contributor lists its entries name; discarding {data.Items.Count} entries and rebuilding on next scan.");
                return null;
            }

            var journalBytes = ReplayChanges(data, lists);
            // JSON gives every value its own string: share them while nothing else holds the entries.
            ShareRepeatedStrings(data.Items, "loaded", CancellationToken.None);
            return new SavedCache(data, new ConcurrentDictionary<string, TagCacheEntry>(data.Items), entrySchema, journalBytes);
        }

        private readonly TaskCompletionSource<bool> _startupLoad = new(TaskCreationOptions.RunContinuationsAsynchronously);

        /// <summary>Done once the server's start has loaded what was saved: true when there are entries to ask for.</summary>
        internal Task<bool> StartupLoad => _startupLoad.Task;

        /// <summary>The start's part is over, however it went.</summary>
        internal void EndStartupLoad() => _startupLoad.TrySetResult(Count > 0);

        // The files being read before the load that publishes them (see ReadAhead): taken by the first load, and dropped
        // when a build writes newer ones first or the cache is switched off.
        private Task<SavedCache?>? _readAhead;

        /// <summary>
        /// Jellyfin is starting: read the files now, so StartupService, which runs a few seconds later, finds them ready.
        /// Only when an administrator default shows tags: whether a user's own settings do is not known yet, and with
        /// neither the cache is not loaded at all (see TagCacheIdle.cs).
        /// </summary>
        internal void ReadAhead()
        {
            var path = CacheFilePath;
            if (_cacheReleased && ServerModeEnabled && AdminReadsCache(JellyfinEnhanced.Instance?.Configuration) && File.Exists(path)) _readAhead = OwnThread.Run(() => ReadSavedCache(path));
        }

        private void LoadFromDiskCore(bool settingsJustRead)
        {
            NoteLogoBaseline(readAgain: !settingsJustRead);
            var path = CacheFilePath;
            if (!File.Exists(path))
            {
                _logger.Info("[TagCache] No cache file found, starting empty");
                return;
            }

            try
            {
                var saved = Interlocked.Exchange(ref _readAhead, null) is { } read ? read.GetAwaiter().GetResult() : ReadSavedCache(path);
                if (saved != null)
                {
                    var (data, loaded, entrySchema, journalBytes) = saved;
                    // Re-gate right before publishing: deserializing a large
                    // snapshot takes long enough for the admin to flip the
                    // setting off mid-load, and publishing then would park the
                    // full cache in memory while the mode is off.
                    if (ShouldAbortCacheWork)
                    {
                        _logger.Info("[TagCache] Disk load aborted (setting disabled or server shutting down); discarding.");
                        return;
                    }

                    var loadedMaxLastUpdated = MaxLastUpdated(loaded);

                    // Same _saveLock discipline as the build publish: flag, swap
                    // and version/timestamp change together or not at all from a
                    // saver's or snapshot-reader's view.
                    lock (_saveLock)
                    {
                        lock (_publishLock)
                        {
                            _cacheReleased = false;
                            _cache = loaded;
                            _entrySchema = entrySchema;
                            _unsavedKeys.Clear();
                            NoteSnapshotOnDisk(loaded, journalBytes == null ? null : data.SnapshotId, journalBytes ?? 0);
                            _customTagsFingerprint = data.CustomTagsFingerprint ?? string.Empty;
                            // Which collections its matches came from is not in the snapshot.
                            _collectionMatchesUnreconciled = true;
                            Interlocked.Exchange(ref _version, data.Version);
                            Interlocked.Exchange(ref _lastModified, Math.Max(data.LastModified, loadedMaxLastUpdated));
                            Interlocked.Exchange(ref _maxLastUpdated, loadedMaxLastUpdated);
                            ClearTombstones();
                            foreach (var (key, stamp) in data.Tombstones ?? new Dictionary<string, long>())
                            {
                                _tombstones[key] = stamp;
                                RaiseMax(ref _maxTombstone, stamp);
                                RaiseMax(ref _lastStamp, stamp);
                            }
                            // Past every stamp loaded or issued so far; raising the last stamp to it keeps every
                            // later stamp above it even if the clock goes back (see _facetFloor).
                            var facetFloor = Math.Max(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                                Math.Max(Math.Max(Interlocked.Read(ref _lastStamp), Interlocked.Read(ref _maxLastUpdated)),
                                    Math.Max(Interlocked.Read(ref _lastModified), Interlocked.Read(ref _maxTombstone))) + 1);
                            RaiseMax(ref _lastStamp, facetFloor);
                            Interlocked.Exchange(ref _facetFloor, facetFloor);
                            Interlocked.Increment(ref _mutationEpoch);
                            ClearSerializedItems();
                        }
                    }
                    var reconciledTicks = data.LastReconciledUtcTicks;
                    if (reconciledTicks <= 0 && data.Items.Count > 0)
                    {
                        reconciledTicks = File.GetLastWriteTimeUtc(path).Ticks;
                        _logger.Info($"[TagCache] On-disk cache has no reconciliation marker; using cache file timestamp {new DateTime(reconciledTicks, DateTimeKind.Utc):O}");
                    }
                    Interlocked.Exchange(ref _lastReconciledUtcTicks, reconciledTicks);
                    // Schema 12 snapshots predating the boundary field remain compatible.
                    // Seed their boundaries from the already cached episode air dates.
                    var episodesBySeries = loaded.Values.Where(e => e.Type == "Episode" && e.SeriesId != null)
                        .ToLookup(e => e.SeriesId);
                    foreach (var (key, container) in loaded)
                    {
                        if (container.Type != "Series" && container.Type != "Season") continue;
                        if (container.NextEpisodePremiere != null) continue;
                        container.NextEpisodePremiere = episodesBySeries[container.Type == "Series" ? key : container.SeriesId]
                            .Where(e => (container.Type == "Series" ? e.SeasonNumber > 0 : e.SeasonNumber == container.SeasonNumber)
                                && e.PremiereDate > (container.LatestEpisodeAired ?? 0))
                            .Select(e => e.PremiereDate).Min();
                    }
                    LoadCollectionMembers(data.DatedCollectionMembers, data.CollectionMemberChanges);
                    PublishAwards();
                    RefreshDueStatusContainers();
                    // A snapshot written under other Custom tag rules is re-matched in the background.
                    QueueCustomTagRefreshIfStale();
                    // A Leaving answer published just before a crash may be newer than this snapshot.
                    ReconcileLeaving();
                    // Awards already on but never fetched (enabled before this was automatic): fetch in the background.
                    QueueAwardsFirstRefresh();
                    _logger.Info($"[TagCache] Loaded {_cache.Count} entries from disk (v{data.Version}, schema v{data.SchemaVersion})");
                }
            }
            catch (Exception ex)
            {
                _logger.Warning($"[TagCache] Failed to load cache from disk: {ex.Message}");
            }
        }

        /// <summary>Find only containers whose next relevant air date has passed.</summary>
        private Guid[] DueStatusContainers() => _cache
            .Where(pair => pair.Value.NextEpisodePremiere is { } boundary && boundary <= DateTimeOffset.UtcNow.ToUnixTimeMilliseconds())
            .Select(pair => Guid.Parse(pair.Key)).ToArray();

        /// <summary>
        /// How many due series and seasons a load refreshes itself, each with its own reads of the library. More, as after a
        /// library scan that was cut short, are left to the next reconcile, and the saved entries show until then.
        /// </summary>
        internal const int DueContainersInLoad = 50;

        /// <summary>Whether more series and seasons are due than a load refreshes (see <see cref="DueContainersInLoad"/>).</summary>
        internal bool HasManyDueContainers => DueStatusContainers().Length > DueContainersInLoad;

        /// <summary>
        /// Refresh elapsed boundaries on snapshot load under the rebuild lock, with the scores and logos already
        /// cached. Ones due for a fetch come with the next flush, which asks the network before it takes the lock.
        /// </summary>
        private void RefreshDueStatusContainers()
        {
            var due = DueStatusContainers();
            if (due.Length is 0 or > DueContainersInLoad) return;
            if (HasRebuildWarmDemand()) foreach (var id in due) EnqueueUpdate(id);
            using var writes = BeginInPlaceWrites();
            var memo = new EpisodeScanMemo { Pending = due.ToHashSet() };
            var changed = false;
            foreach (var id in due) changed |= RebuildEntry(id, memo);
            QueueCollectionsOfChangedMembers();
            if (!changed) return;
            // Changed entries reach clients as a delta (their LastUpdated); only removals and rebuild swaps change the version.
            // Access sets first, then the timestamp, as the change flush does (see the comment there).
            InvalidateUserAccess();
            TouchLastModified();
            ScheduleDebouncedSave();
        }

        /// <summary>
        /// Persist the cache to disk: what changed goes beside the snapshot (see TagCacheJournal.cs), and when that will
        /// not do the whole cache is written, using atomic write (temp file + rename).
        /// </summary>
        public void SaveToDisk()
        {
            lock (_saveLock)
            {
                // Released cache must never reach disk: a save timer that passed
                // its dirty/mode check just before the release would otherwise
                // block on this lock and then snapshot the swapped-in empty
                // dictionary, overwriting the good snapshot. The release itself
                // saves BEFORE setting _cacheReleased (under this same lock), and
                // re-enable clears the flag before anything new needs saving.
                if (_cacheReleased)
                {
                    return;
                }
                // Clear the dirty state BEFORE snapshotting, not after the write: a change
                // applied while serialization is in progress isn't in the snapshot, and
                // clearing afterwards would wipe its flag — the armed save timer would then
                // see _dirty == false and skip, leaving that change unpersisted until the
                // next event. Cleared first, a concurrent ScheduleDebouncedSave re-marks
                // dirty and its timer performs a follow-up save that includes the change.
                _dirty = false;
                var previousStamp = Interlocked.Exchange(ref _firstDirtyTicks, 0);

                try
                {
                    var dir = Path.GetDirectoryName(CacheFilePath);
                    if (dir != null) Directory.CreateDirectory(dir);

                    Interlocked.Exchange(ref _collectionMembersDirty, 0); // this save writes the member index as it stands now
                    if (TryAppendChanges()) return;
                    _collectionMembersUnsaved = false;
                    _unsavedKeys.Clear();
                    var data = SaveHeader();
                    var cache = _cache;
                    data.SnapshotId = Guid.NewGuid().ToString("N");
                    data.Items = new Dictionary<string, TagCacheEntry>(cache);
                    data.Tombstones = new Dictionary<string, long>(_tombstones, StringComparer.Ordinal);
                    data.DatedCollectionMembers = CollectionMembersToSave();
                    // The lists come from the same copy the entries are written from, so each
                    // entry is saved with the list it holds. Taken after that copy, which keeps
                    // the fields above (the Custom tag fingerprint first) read before the entries.
                    (data.StatusLists, data.StatusListRefs) = ShareStatusLists(data.Items);

                    // Serialize straight to the temp file: building the whole
                    // payload as one string first would transiently hold tens of
                    // MB of UTF-16 on large libraries (see LoadFromDisk).
                    var tempPath = CacheFilePath + ".tmp";
                    using (var stream = File.Create(tempPath))
                    {
                        JsonSerializer.Serialize(stream, data, DiskJsonOptions);
                    }

                    // Somebody met damaged tracks since the header was read: this file may say that their title has none, and nothing
                    // would be wrong with that at the next start. The one before still has the damage to find.
                    if (_entrySchema == DamagedSchema && data.SchemaVersion != DamagedSchema + SnapshotLayout)
                        throw new InvalidDataException("a title's tracks turned out to be damaged meanwhile; the file before stays until all were read again");

                    File.Move(tempPath, CacheFilePath, overwrite: true);
                    // Its lines name the snapshot just replaced, so they would not be read either way.
                    File.Delete(JournalPath);
                    NoteSnapshotOnDisk(cache, data.SnapshotId, 0);
                    _logger.Info($"[TagCache] Saved {data.Items.Count} entries to disk");
                }
                catch (Exception ex)
                {
                    // Failed write: restore the dirty state so Dispose's final
                    // `if (_dirty) SaveToDisk()` and the next debounce cycle retry it.
                    // Intentionally NOT re-arming the save timer here: with the cap
                    // window already elapsed the due time would be zero, and a
                    // persistent disk failure would spin fire-fail-rearm. The next
                    // library event, shutdown, or daily reconcile retries instead.
                    // Restore the ORIGINAL first-dirty stamp (not "now"): re-seeding
                    // with the current time would restart the SaveMaxWait cap window
                    // on every failed attempt and stretch the retry cadence. If a
                    // concurrent ScheduleDebouncedSave already stamped a newer window,
                    // keep that one — a slightly later cap is harmless.
                    _dirty = true;
                    _snapshotId = null; // part of a line may be written: the next save is a whole one
                    if (previousStamp != 0)
                    {
                        Interlocked.CompareExchange(ref _firstDirtyTicks, previousStamp, 0);
                    }

                    _logger.Error($"[TagCache] Failed to save cache to disk: {ex.Message}");
                }
            }
        }

        private void ScheduleDebouncedSave()
        {
            _dirty = true;
            var nowTicks = DateTime.UtcNow.Ticks;
            Interlocked.Exchange(ref _lastDirtyTicks, nowTicks);
            Interlocked.CompareExchange(ref _firstDirtyTicks, nowTicks, 0);
            // During/after shutdown, persist synchronously instead of arming a timer that a
            // torn-down service would never fire. This is what keeps a flush that finishes
            // AFTER Dispose's (bounded) wait from losing its applied changes — it saves them
            // now rather than relying on a debounce timer that will never run.
            if (_disposed)
            {
                if (ServerModeEnabled) SaveToDisk();
                return;
            }

            ArmSaveTimer(ComputeSaveDelay());
        }

        /// <summary>Jellyfin's library scan is running (see ScanSaveDebounce).</summary>
        private bool IsLibraryScanRunning => _libraryManager.IsScanRunning;

        /// <summary>
        /// Due time of the next save check. Trailing debounce with a hard cap
        /// (same math as the flush timer): normally 30s after the last change
        /// but never more than 5 minutes after the first unsaved one, so
        /// sustained real changes can't starve persistence NOR write every
        /// cycle; both stretched to 10 minutes while a library scan runs, and
        /// then no longer than ScanSavePoll so the scan's end is re-checked.
        /// The debounce is measured from the LAST change, so re-evaluating when
        /// the timer fires (OnSaveTimer) gives the same answer as arming it
        /// fresh would — the cadence outside scans is unchanged.
        /// </summary>
        private TimeSpan ComputeSaveDelay()
        {
            var now = DateTime.UtcNow;
            var scanning = IsLibraryScanRunning;
            var sinceLastChange = now - new DateTime(Interlocked.Read(ref _lastDirtyTicks), DateTimeKind.Utc);
            var remainingDebounce = (scanning ? ScanSaveDebounce : SaveDebounce) - sinceLastChange;
            if (remainingDebounce < TimeSpan.Zero) remainingDebounce = TimeSpan.Zero;

            var due = ComputeFlushDelay(Interlocked.Read(ref _firstDirtyTicks), now, remainingDebounce, scanning ? ScanSaveMaxWait : SaveMaxWait);
            return scanning && due > ScanSavePoll ? ScanSavePoll : due;
        }

        /// <summary>
        /// The save timer's callback: saves when the current debounce/cap pair
        /// says the time has come, otherwise re-arms for the remainder (a poll
        /// tick during a scan, or the trailing debounce after one ended).
        /// </summary>
        private void OnSaveTimer()
        {
            // The mode gate keeps a save armed before a disable from writing
            // the post-release (near-empty) cache over the good snapshot;
            // OnServerModeDisabled does its own explicit save-if-dirty first.
            if (!_dirty || !ServerModeEnabled) return;

            // A second of slack absorbs timer jitter so a save armed for its exact
            // due time doesn't re-arm for a few milliseconds instead of running.
            var due = ComputeSaveDelay();
            if (due > TimeSpan.FromSeconds(1))
            {
                ArmSaveTimer(due);
                return;
            }

            SaveToDisk();
        }

        /// <summary>
        /// Arm (or reset) the single save timer to fire <see cref="OnSaveTimer"/>
        /// once after <paramref name="due"/>.
        /// </summary>
        private void ArmSaveTimer(TimeSpan due)
        {
            // Reuse existing timer if possible, otherwise create a new one.
            // Change() resets the countdown without creating a new object.
            var existing = _debounceSaveTimer;
            if (existing != null)
            {
                try
                {
                    existing.Change(due, Timeout.InfiniteTimeSpan);
                    return;
                }
                catch (ObjectDisposedException) { }
            }
            var old = Interlocked.Exchange(ref _debounceSaveTimer, new Timer(_ => OnSaveTimer(), null, due, Timeout.InfiniteTimeSpan));
            old?.Dispose();

            // Same check-then-create/Dispose race guard as ArmFlushTimer: reclaim a timer
            // published concurrently with Dispose so none is left live after teardown, and
            // persist now since that reclaimed timer will never fire the save.
            if (_disposed)
            {
                var orphan = Interlocked.Exchange(ref _debounceSaveTimer, null);
                orphan?.Dispose();
                if (ServerModeEnabled) SaveToDisk();
            }
        }

        private class TagCacheDiskFormat
        {
            // On-disk entry schema. Absent (0) in caches written before this
            // field existed, so they read as != CurrentCacheSchemaVersion and
            // are discarded + rebuilt. Distinct from Version (content revision).
            public int SchemaVersion { get; set; }
            // Names this snapshot for the saves after it (see TagCacheJournal.cs), and in those the snapshot they
            // follow; absent in older snapshots, which the next save writes anew.
            public string? SnapshotId { get; set; }
            public long Version { get; set; }
            public long LastModified { get; set; }
            public long LastReconciledUtcTicks { get; set; }
            // The Custom tag rules (match fingerprint) the entries' CustomTags follow.
            public string? CustomTagsFingerprint { get; set; }
            public Dictionary<string, TagCacheEntry> Items { get; set; } = new();
            // Keys without an entry any more, in a save after a snapshot.
            public string[]? Removed { get; set; }
            // Snapshots at SnapshotSchemaVersion: each distinct StatusEpisodeIds list once (the
            // entries leave it out), and for every entry the index of its list, or NoStatusList.
            // Absent in older snapshots, whose entries hold their lists themselves.
            public string[][]? StatusLists { get; set; }
            public Dictionary<string, int>? StatusListRefs { get; set; }
            // Removed keys and their removal stamps (see _tombstones); absent in older snapshots.
            public Dictionary<string, long>? Tombstones { get; set; }
            // Each collection's members (see _collectionMembers); absent in older snapshots,
            // whose collections are rebuilt once after loading. Those may hold CollectionMembers instead, which
            // names movies and series only and is not read; a version that knows only that name finds no index
            // here and rebuilds its collections once in the same way.
            public Dictionary<string, string[]>? DatedCollectionMembers { get; set; }
            // Members whose collections were not rebuilt yet (see _collectionMemberChanges).
            public Dictionary<string, bool>? CollectionMemberChanges { get; set; }
        }
    }
}
