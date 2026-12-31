using System.Collections.Concurrent;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using MediaBrowser.Controller.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// The full build: every taggable item's entry computed from scratch and published as one new dictionary,
    /// on the scheduled task or an administrator's manual rebuild.
    /// </summary>
    public partial class TagCacheService
    {
        // Workers per page in the full build. Every item's entry is independent
        // of the others' (episodes only feed containers, which run in a later
        // pass), and the per-item work is Jellyfin read paths (stream rows,
        // alternate versions, parent lookups) plus a stat of the media file
        // (its Matroska header is only read when MatroskaLanguageCache has no
        // answer for its size and modification time), so a few workers overlap
        // the database and file latency. Kept small so a build never crowds out
        // request handling.
        private static readonly int BuildParallelism = Math.Clamp(Environment.ProcessorCount, 1, 4);
        private long _lastReconciledUtcTicks;

        /// <summary>
        /// Build the complete tag cache for all library items.
        /// Called by the scheduled task on startup and periodically.
        /// </summary>
        public void BuildFullCache(IProgress<double>? progress, CancellationToken cancellationToken)
        {
            WarmRemoteFacts(cancellationToken);
            _rebuildLock.Wait(cancellationToken);
            try
            {
                BuildFullCacheCore(progress, cancellationToken, DateTime.UtcNow);
            }
            finally
            {
                _rebuildLock.Release();
            }
        }

        // 0 = idle, 1 = a manual full rebuild is queued or running. Purely a
        // UI-facing guard so a second click gets an immediate "already running"
        // instead of silently queuing behind _rebuildLock; BuildFullCache itself
        // is already safe to call concurrently with anything else in this class.
        private int _manualRebuildInProgress;

        // Number of full builds currently running (BuildFullCacheCore, from any
        // caller: the scheduled task, a reconcile of an empty cache, a manual
        // rebuild), so a manual rebuild requested during one is answered
        // "already in progress" rather than queued to redo the same work.
        private int _fullBuildsRunning;

        /// <summary>
        /// Whether a full build (scheduled, reconcile of an empty cache or manual)
        /// is running or a manual rebuild is queued, for the admin page's cache summary.
        /// </summary>
        public bool IsRebuilding => Volatile.Read(ref _fullBuildsRunning) != 0 || Volatile.Read(ref _manualRebuildInProgress) != 0;

        // Set while a full build is under way, cleared when it publishes: a build that failed or was stopped leaves it set.
        private volatile bool _rebuildUnpublished;

        /// <summary>Whether the last full build ended without a new cache, for the admin page's cache summary.</summary>
        public bool LastRebuildFailed => _rebuildUnpublished && !IsRebuilding;

        /// <summary>
        /// Admin-triggered full rebuild (config page "Rebuild Server Tag Cache"
        /// button). Unlike <see cref="ReconcileCache"/>, this always recomputes
        /// every item regardless of Jellyfin's saved-item timestamps, which is
        /// the only way to pick up a tag-computation change (e.g. this plugin's
        /// own logic changing) for items nobody has actually edited. Runs on a
        /// background thread; returns immediately once started (queued behind
        /// whatever holds the cache — a flush, a reconcile, a server-mode
        /// transition). Returns false — the controller answers "already in
        /// progress" — only when a full build is already running or a manual
        /// one is already queued.
        /// </summary>
        public bool TryStartManualFullRebuild()
        {
            if (Volatile.Read(ref _fullBuildsRunning) != 0
                || Interlocked.CompareExchange(ref _manualRebuildInProgress, 1, 0) != 0)
            {
                return false;
            }

            _rebuildUnpublished = true;
            // While idle the rebuild itself brings the cache back (see TagCacheIdle.cs).
            _ = StartRebuildLeavingIdle(() => Task.Run(() =>
            {
                try
                {
                    BuildFullCache(null, CancellationToken.None);
                }
                catch (Exception ex)
                {
                    _logger.Error($"[TagCache] Manual full rebuild failed: {ex.Message}");
                }
                finally
                {
                    Interlocked.Exchange(ref _manualRebuildInProgress, 0);
                    // Nothing reads the cache: the grace period runs from the rebuild's end.
                    OnDemandChanged();
                }
            }));

            return true;
        }

        private void BuildFullCacheCore(IProgress<double>? progress, CancellationToken cancellationToken, DateTime reconciliationStartedUtc, bool inPlace = false)
        {
            Interlocked.Increment(ref _fullBuildsRunning);
            _rebuildUnpublished = true;
            try
            {
                BuildFullCacheBody(progress, cancellationToken, reconciliationStartedUtc, inPlace);
            }
            finally
            {
                Interlocked.Decrement(ref _fullBuildsRunning);
            }
        }

        /// <summary>The body of a full build (rebuild lock held).</summary>
        /// <param name="progress">Task progress, if any.</param>
        /// <param name="cancellationToken">Stops the build.</param>
        /// <param name="reconciliationStartedUtc">Recorded as the reconcile marker once published.</param>
        /// <param name="inPlace">Publish into the loaded cache and keep its generation (the wake's large
        /// catch-up, see <see cref="PublishBuildInPlace"/>) instead of swapping in a new one.</param>
        private void BuildFullCacheBody(IProgress<double>? progress, CancellationToken cancellationToken, DateTime reconciliationStartedUtc, bool inPlace)
        {
            NoteLogoBaseline(readAgain: true);
            PrepareCustomTagsForBuild();
            _logger.Info("[TagCache] Starting full cache build...");
            var sw = System.Diagnostics.Stopwatch.StartNew();
            var languageCacheAtStart = LanguageCacheCounters();

            // Ids only — a Guid list is tiny even for huge libraries. The heavy
            // BaseItem hydration happens page by page below so the build never
            // holds more than two pages of MediaPageSize full items at a time.
            // Series/Season last: by the time a container is built, every
            // episode's own entry has already recorded its languages, stream
            // data and placement in the memo below, so containers read no
            // streams and run no episode queries.
            var itemIds = _libraryManager.GetItemIds(new InternalItemsQuery
            {
                IncludeItemTypes = TaggableTypes.Where(kind => !IsContainerKind(kind) && kind != BaseItemKind.BoxSet).ToArray(),
                TopParentIds = IncludedLibraryIds(),
                IsVirtualItem = false,
                Recursive = true
            });
            var collectionIds = CollectionIdsForFullBuild(); // built last: they read this build's series entries
            var containerIds = _libraryManager.GetItemIds(new InternalItemsQuery
            {
                IncludeItemTypes = new[] { BaseItemKind.Series, BaseItemKind.Season },
                TopParentIds = IncludedLibraryIds(),
                IsVirtualItem = false,
                Recursive = true
            });
            var totalCount = itemIds.Count + containerIds.Count + collectionIds.Count;

            _logger.Info($"[TagCache] Found {totalCount} taggable items");

            var newCache = new ConcurrentDictionary<string, TagCacheEntry>();
            var processed = 0;
            var failed = new Dictionary<Guid, (Guid[] Containers, string[]? Files)>();

            // Lives for the whole build because Series/Season come last. Each
            // value only references arrays/objects the episode's cache entry
            // already holds, so the extra cost is one dictionary slot (~50 bytes)
            // per episode, dropped with this frame when the build ends.
            var episodeScans = new EpisodeScanMemo();
            var parallelOptions = new ParallelOptions
            {
                MaxDegreeOfParallelism = BuildParallelism,
                CancellationToken = cancellationToken
            };

            // Entries the build looks up are current; when it completes
            // (EndSweep below) the language cache drops the others whose file is
            // gone (renamed or deleted). Files the build skips (excluded
            // libraries, failed items) still exist and are kept. An aborted,
            // cancelled or failed build simply never ends the sweep.
            _languageCache.BeginSweep();

            // One pass over a list of ids: each page's entries are built in
            // parallel into a slot per item, then stored in page order, so the
            // dictionary is filled in the same order as a sequential build.
            // BuildEntryForItem never throws (it logs and returns null, and the
            // item keeps the entry it had), and a
            // cancellation surfaces from Parallel.For as the same
            // OperationCanceledException the sequential loop threw. Returns
            // false when the build has to stop (setting disabled / shutdown).
            bool BuildPass(IReadOnlyList<Guid> ids)
            {
                foreach (var page in HydrateWithMedia(ids, episodeScans, cancellationToken))
                {
                    // Stop promptly if the admin turned the cache off (or the server
                    // is shutting down) mid-build; the partial result is discarded,
                    // not published.
                    if (ShouldAbortCacheWork)
                    {
                        return false;
                    }

                    var entries = new TagCacheEntry?[page.Count];
                    Parallel.For(0, page.Count, parallelOptions, i => entries[i] = BuildEntryForItem(page[i], episodeScans));

                    for (var i = 0; i < page.Count; i++)
                    {
                        var unread = episodeScans.LanguagesUnread.GetValueOrDefault(page[i].Id);
                        if (entries[i] == null || unread != null) failed[page[i].Id] = (ContainersBuiltFrom(page[i]), entries[i] == null ? null : unread);
                        if ((entries[i] ?? KeepEntryOfFailedBuild(page[i])) is { } entry)
                        {
                            newCache[page[i].Id.ToString("N").ToLowerInvariant()] = entry;
                        }
                    }

                    // An item deleted between the id query and its page hydration just
                    // doesn't come back, so advance by the page's actual size.
                    processed += page.Count;
                    progress?.Report((double)processed / totalCount * 100);
                }

                return true;
            }

            if (!BuildPass(itemIds))
            {
                _logger.Info("[TagCache] Full build aborted (setting disabled or server shutting down); nothing published.");
                return;
            }

            // Every container's episodes, in scan order, from one ordered query
            // instead of one paged query per container (whose cost grew with the
            // whole library's episode count, see BuildContainerEpisodeIndex).
            if (containerIds.Count > 0)
            {
                var index = BuildContainerEpisodeIndex(containerIds, episodeScans, cancellationToken);
                episodeScans.ContainerIndex = index;
                _logger.Info($"[TagCache] Grouped episodes for {index.Members.Count} containers; {index.PagedScan.Count} with tied episodes across a scan page use their own episode scan");
            }

            // Reuse the episode pass to resolve each season's last episode. No
            // per-episode library queries or media reads on the full-build path.
            // An episode whose streams could not be read left no placement, but is
            // still one of its season's: the index hydrated it as a late one.
            var placements = episodeScans.Where(pair => pair.Value.Placement != null).ToDictionary(pair => pair.Key, pair => pair.Value.Placement!.Value);
            foreach (var (id, episode) in episodeScans.ContainerIndex?.Late ?? []) placements.TryAdd(id, EpisodePlacement.Of(episode));
            foreach (var season in placements.Where(pair => pair.Value.SeasonId != Guid.Empty).GroupBy(pair => pair.Value.SeasonId))
            {
                var last = season.Max(pair => TagEpisodeIndex.LastOf(pair.Value.IndexNumber, pair.Value.IndexNumberEnd));
                var sources = season.Select(pair => pair.Key.ToString("N")).Order(StringComparer.Ordinal).ToArray();
                foreach (var pair in season)
                {
                    if (newCache.TryGetValue(pair.Key.ToString("N"), out var entry) && entry.EpisodeIndex is { } index)
                    {
                        entry.EpisodeIndex = index with { IsLast = (index.EpisodeEnd ?? index.Episode) == last };
                        entry.StatusEpisodeIds = sources;
                    }
                }
            }

            if (!BuildPass(containerIds))
            {
                _logger.Info("[TagCache] Full build aborted (setting disabled or server shutting down); nothing published.");
                return;
            }

            _buildingCache = newCache;
            try { if (!BuildPass(collectionIds)) { _logger.Info("[TagCache] Full build aborted (setting disabled or server shutting down); nothing published."); return; } }
            finally { _buildingCache = null; }

            // Every hydrated stream brought its own copies of the same codecs, languages and titles: share them
            // before the new generation is published.
            ShareRepeatedStrings(newCache, "built", cancellationToken);

            // Final gate before publishing (the loop check can't run when the
            // setting flips after the last page). The swap below happens while
            // this thread holds _rebuildLock and OnServerModeDisabled also runs
            // under that lock, so a disable can't interleave with the publish —
            // it either aborts the build here or releases the published cache
            // afterwards.
            if (ShouldAbortCacheWork)
            {
                _logger.Info("[TagCache] Full build aborted (setting disabled or server shutting down); nothing published.");
                return;
            }

            // The pages check the token only before each page: a refresh cancelled after the last one (during the
            // pass above) publishes and saves nothing, like one cancelled mid-build.
            cancellationToken.ThrowIfCancellationRequested();

            // Rules that a save changed and whose own work had no turn yet, or could not read: this build matches them for it.
            var rulesWaited = _customTagsFingerprint == UnreadTags;
            if (inPlace && !_cacheReleased)
            {
                // The wake's large catch-up: what changed reaches browsers as the delta it replaces would send.
                PublishBuildInPlace(newCache);
            }
            else
            {
                // Atomic reference swap — readers see old or new cache, never partial.
                // Flag, swap AND version/timestamp under _saveLock: a stale-armed save
                // timer can't observe the cleared flag with the placeholder still in
                // _cache, and a snapshot read (GetCacheForUser) can't pair the new
                // dictionary with the previous generation's version/timestamp — a
                // request stamped with a pre-first-publish timestamp of 0 would
                // permanently disable that client's delta refresh.
                var newMaxLastUpdated = MaxLastUpdated(newCache);
                lock (_saveLock)
                {
                    lock (_publishLock)
                    {
                        _cacheReleased = false;
                        _cache = newCache;
                        _entrySchema = CurrentCacheSchemaVersion;
                        NoteCustomTagsPublished();
                        Interlocked.Increment(ref _version);
                        Interlocked.Exchange(ref _lastModified, Math.Max(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), newMaxLastUpdated));
                        Interlocked.Exchange(ref _maxLastUpdated, newMaxLastUpdated);
                        ClearTombstones();
                        Interlocked.Increment(ref _mutationEpoch);
                        ClearSerializedItems();
                    }
                }
            }

            _rebuildUnpublished = false;
            Interlocked.Exchange(ref _lastReconciledUtcTicks, reconciliationStartedUtc.Ticks);
            // A save that changed the rules while this ran.
            QueueCustomTagRefreshIfStale();
            ForgetCollectionsMissingFrom(newCache);
            ReplaceFailedBuilds(failed);
            // Invalidate user access cache since items may have changed
            InvalidateUserAccess();
            if (rulesWaited && _customTagsFingerprint != UnreadTags) LiveState.Current.EverybodyChanged();
            progress?.Report(100);

            _languageCache.EndSweep();

            sw.Stop();
            _logger.Info($"[TagCache] Full cache build complete: {_cache.Count} entries in {sw.Elapsed.TotalSeconds:F1}s");
            LogLanguageCacheUse(languageCacheAtStart);

            SaveToDisk();
        }

        private (long Reads, long Hits) LanguageCacheCounters() => (_languageCache.Reads, _languageCache.Hits);

        /// <summary>
        /// Logs how many Matroska headers a pass actually opened versus answered
        /// from <see cref="MatroskaLanguageCache"/>: the number that matters on
        /// network mounts. The counters are process-wide, so tag-data requests
        /// and flushes running alongside the pass are included.
        /// </summary>
        private void LogLanguageCacheUse((long Reads, long Hits) atStart)
        {
            _logger.Info($"[TagCache] Matroska headers: {_languageCache.Reads - atStart.Reads} read, {_languageCache.Hits - atStart.Hits} served from the language cache");
        }
    }
}
