using System.Collections.Concurrent;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Persistence;
using MediaBrowser.Model.Globalization;
using Microsoft.EntityFrameworkCore;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// Manages a server-side pre-computed tag cache for all library items.
    /// The cache is stored in memory (ConcurrentDictionary) and persisted to disk as JSON.
    /// Clients fetch the full cache in one GET request instead of making per-page batch calls.
    /// </summary>
    public partial class TagCacheService : IDisposable
    {
        private readonly ILibraryManager _libraryManager;
        private readonly IApplicationPaths _applicationPaths;
        private readonly ILocalizationManager _localization;
        private readonly Logger _logger;
        private readonly MatroskaLanguageCache _languageCache;
        private readonly BulkMediaReader? _mediaReader;
        private readonly IDbContextFactory<JellyfinDbContext>? _database;
        private volatile ConcurrentDictionary<string, TagCacheEntry> _cache = new();

        // Guards the {_cacheReleased, _cache, _version, _lastModified} generation
        // as one unit for readers. Publish/release sites mutate all four inside
        // this lock (nested within _saveLock, always in that order), and snapshot
        // readers (GetCacheForUser) take ONLY this lock — its critical sections
        // are a handful of field accesses, so readers never stall behind a
        // multi-second SaveToDisk serialization the way they would on _saveLock.
        private readonly object _publishLock = new();
        private readonly SemaphoreSlim _rebuildLock = new(1, 1);
        private long _version;
        private long _lastModified;
        private volatile bool _disposed; // set in Dispose; stops timer resurrection after teardown

        // Bump whenever persisted cache data or its semantics change in a way
        // that makes entries created by an older build incorrect. v2 added
        // SeriesId for Spoiler Guard stripping. v3 preserves authoritative
        // Matroska LanguageBCP47/LanguageIETF audio languages instead of the
        // region-less values exposed by Jellyfin/FFmpeg.
        // v4 picks a real episode with streams as the Series/Season tag source, requires actual audio/video streams and searches beyond the first page.
        // v6 makes Series/Season AudioLanguages the union across all episodes and adds
        // PartialAudioLanguages for languages missing from some of them, and adds
        // OfficialRating (age rating) with the Series fallback for Seasons/Episodes.
        // (It skips v5 so caches written by builds carrying only one of the two are discarded too.)
        // v7 stops storing stream data the client derives from another field anyway
        // (see BuildStreamData / ExtractMediaData): a source Name that is just its
        // Path without the extension, an ItemPath equal to a source Path, and the
        // VideoRangeType of audio streams. Every client reads them with an empty
        // fallback, and the served payload shrinks by roughly a fifth.
        // v8 includes Series members in a BoxSet's language union (it was movies only), so
        // collection entries built before it are stale.
        // v9 stores each video stream's Width (cropped scope encodes were tagged by height alone)
        // and the SourceId of the version every stream belongs to (per-version quality badges).
        // v10 is the Media Tags redesign's cache: Status facts (dates, schedule, milestones, scenes, leaving),
        // source ratings, awards, logos, custom tag matches, library ids, subtitle languages, naming labels,
        // per-version quality facts and the series quality summaries.
        // v52 gives a BoxSet its newest member's added date (LatestEpisodeAdded / LatestEpisodeId) for "Just Added".
        // (It skips 11-51: development builds of the redesign wrote snapshots with those numbers.)
        // v53 stores each version's total bitrate (TagMediaSource.Bitrate) for the Bitrate quality chip.
        // v54 gives a collection kept as a folder the languages of its films, and a season whose last file names an end
        // below its own number the right finale. Jellyfin saves neither again by itself, so both need the build.
        // v55 gives a season without genres of its own its series' genres, not its first episode's.
        // v56 notes which further files the facts of a title were read from (OtherFileIds; a collection's also from which members
        // without an entry, and their episodes) and whether its genres are those of an episode (GenresFromEpisode): who may not
        // open those is told nothing of them.
        // A schema mismatch discards the stale cache so it can be rebuilt.
        internal const int CurrentCacheSchemaVersion = 56;

        // The snapshot's SchemaVersion now that it stores each distinct StatusEpisodeIds
        // list once (TagCacheDiskFormat.StatusLists) instead of inside every entry: the
        // entry schema plus 1000. The entries themselves (and the browsers' stored copies,
        // which follow CurrentCacheSchemaVersion) are unchanged. A build from before this
        // layout compares SchemaVersion with its own entry schema, so it discards such a
        // snapshot and rebuilds instead of loading its entries without their lists, which
        // would show users Status facts from episodes they cannot see. Derived, so a bump
        // of CurrentCacheSchemaVersion also discards snapshots of this layout. A snapshot
        // at CurrentCacheSchemaVersion itself (lists inside the entries, as written before)
        // still loads, so an upgrade needs no rebuild.
        internal const int SnapshotSchemaVersion = CurrentCacheSchemaVersion + SnapshotLayout;
        private const int SnapshotLayout = 1000;

        // The oldest entry schema whose entries may be shown until a full build has made them anew, so an update does
        // not take every tag away for as long as that lasts. Raise it to CurrentCacheSchemaVersion with every bump that
        // adds or changes a field deciding who may see what (Spoiler Guard, parental limits, Hidden Content, the
        // contributor lists of Status), or that makes old values wrong rather than missing.
        // v52 -> v53 only added the bitrate of a version; v54 adds missing languages and moves a finale badge; v55 names a
        // season's genres after its series. v56 adds the notes of whose files and genres the facts are: without them an entry tells everybody everything.
        internal const int OldestServableSchemaVersion = 56;

        /// <summary>The oldest entry schema this cache shows (<see cref="OldestServableSchemaVersion"/>; tests of an update that keeps showing them lower it).</summary>
        internal int OldestServable { get; set; } = OldestServableSchemaVersion;

        // The schema of entries whose file turned out damaged (OnSavedTracksDamaged): shown until the full build that follows,
        // and refused by a start that finds them saved before it ended.
        private const int DamagedSchema = OldestServableSchemaVersion - 1;

        // The schema of the published entries: older than CurrentCacheSchemaVersion between the load of such a snapshot
        // and the full build after it, and saved as what it is meanwhile.
        private int _entrySchema = CurrentCacheSchemaVersion;

        /// <summary>Whether the cache holds nothing yet, or entries of an earlier version: only a full build brings it up to date.</summary>
        internal bool NeedsFullBuild => _cacheReleased || _cache.IsEmpty || _entrySchema != CurrentCacheSchemaVersion;

        public static readonly HashSet<BaseItemKind> TaggableTypes = new()
        {
            BaseItemKind.Movie,
            BaseItemKind.Episode,
            BaseItemKind.Series,
            BaseItemKind.Season,
            BaseItemKind.BoxSet,
            BaseItemKind.Video,
        };

        /// <summary>
        /// Series and Season entries are derived from their episodes.
        /// </summary>
        private static bool IsContainerKind(BaseItemKind kind) => kind == BaseItemKind.Series || kind == BaseItemKind.Season;

        public TagCacheService(ILibraryManager libraryManager, IApplicationPaths applicationPaths, ILocalizationManager localizationManager, Logger logger, MatroskaLanguageCache languageCache, MdblistService? mdblistService = null, AwardTagsService? awardTagsService = null, TagLogoService? logoService = null, StatusTagsScenesService? scenesService = null, LeavingSoonService? leavingSoonService = null, IUserManager? userManager = null, IDbContextFactory<JellyfinDbContext>? database = null, IMediaStreamRepository? streams = null)
        {
            _libraryManager = libraryManager;
            _applicationPaths = applicationPaths;
            _localization = localizationManager;
            _languageIdentities = new LanguageIdentities(localizationManager);
            _logger = logger;
            _languageCache = languageCache;
            _mdblistService = mdblistService;
            _awardTagsService = awardTagsService;
            _logoService = logoService;
            _scenesService = scenesService;
            _leavingSoonService = leavingSoonService;
            _userManager = userManager;
            _database = database;
            _mediaReader = database != null && streams != null ? new BulkMediaReader(database, streams, libraryManager, logger) : null;

            // The service is a DI singleton; expose it so the plugin's
            // UpdateConfiguration override can reach the running instance when the
            // admin toggles the Server-Side Tag Cache setting (same pattern as
            // JellyfinEnhanced.Instance — the plugin class has no DI access).
            Instance = this;
        }

        /// <summary>
        /// The running singleton, for the config-save transition hook in
        /// <see cref="JellyfinEnhanced.UpdateConfiguration"/>. Null until DI
        /// constructs the service (and again after disposal).
        /// </summary>
        internal static TagCacheService? Instance { get; private set; }

        /// <summary>
        /// Live read of the admin "Server-Side Tag Cache" setting. Long-running
        /// builds re-check this at page boundaries so an admin turning the cache
        /// off (e.g. under memory pressure) actually stops the work instead of
        /// only preventing the next run.
        /// </summary>
        private static bool ServerModeEnabled => JellyfinEnhanced.Instance?.Configuration?.TagCacheServerMode == true;

        /// <summary>
        /// Shared abort condition for every expensive or state-publishing cache
        /// phase (build pages, reconcile rebuild/sweep loops, publishes, saves):
        /// stop when the admin turned the setting off, the cache went idle
        /// (nothing reads it, see TagCacheIdle.cs) OR the service is being
        /// torn down. Checked mid-run, not just at entry, so neither a disable
        /// nor a shutdown has to wait behind a large-library operation.
        /// </summary>
        private bool ShouldAbortCacheWork => _disposed || !ServerModeEnabled || _idle;

        // True whenever the in-memory cache is NOT a published complete state:
        // from construction until the first successful LoadFromDisk/full-build
        // publish, and again between OnServerModeDisabled releasing the cache and
        // the next publish. Distinguishes "empty/placeholder" from "has real
        // entries": an incremental flush landing while unpublished (e.g. after a
        // failed startup build, or in the release->re-enable window) would make
        // the cache non-empty with a stray entry, and gating full builds and
        // snapshot reloads on IsEmpty alone would then mistake that near-empty
        // cache for a complete one — delta-reconciling and even persisting it.
        // While true: flushes defer, SaveToDisk refuses, reconcile full-builds.
        private volatile bool _cacheReleased = true;

        public long Version => Interlocked.Read(ref _version);
        public long LastModified => Interlocked.Read(ref _lastModified);
        public int Count => _cache.Count;

        /// <summary>
        /// The live shared entry for one item (native poster tags). False when the
        /// server tag cache is off, not yet published or has no entry for the item.
        /// The entry is shared across users and must be treated as immutable
        /// (<see cref="TagCacheEntry.Clone"/> before changing it).
        /// </summary>
        public bool TryGetEntry(Guid itemId, out TagCacheEntry entry)
        {
            entry = null!;
            if (!ServerModeEnabled || _cacheReleased) return false;
            var cache = _cache; // one volatile read of the current generation
            if (!cache.TryGetValue(itemId.ToString("N"), out var found) || found == null) return false;
            entry = ApplySourceRatingAvailability(found);
            return true;
        }

        /// <summary>
        /// Builds the entry an item would have in the server tag cache, without
        /// touching the cache (native poster tags when the cache is off or has no
        /// entry yet). Same derivation as the cache, including the Series/Season
        /// episode scan, so it can be expensive for containers: callers memoize.
        /// Logos and MDBList scores are read from what is stored: a poster request
        /// never waits on TMDB or MDBList, and what is missing is warmed in the
        /// background for a later build (<see cref="QueueLogoWarm"/>,
        /// <see cref="QueueSourceRatingWarm"/>). Null for non-taggable items or
        /// when the build fails.
        /// </summary>
        public TagCacheEntry? BuildEntryOnDemand(BaseItem item)
        {
            if (item == null || !TaggableTypes.Contains(item.GetBaseItemKind())) return null;
            QueueSourceRatingWarm(new[] { item });
            QueueLogoWarm(new[] { item });
            // Nothing is stored, so nothing is recorded about what a collection was built from.
            return BuildEntryForItem(item, recordCollection: false);
        }

        public void Dispose()
        {
            // Mark disposed first so any concurrent flush re-arm / late library event is a no-op
            // (ArmFlushTimer and ScheduleDebouncedSave both bail on _disposed) instead of
            // resurrecting a timer after teardown.
            _disposed = true;
            StopScenesRefresh();
            DisposeIdleTimer();
            DisposeSerializedItems();
            DisposeFailedBuildsTimer();

            if (ReferenceEquals(Instance, this))
            {
                Instance = null;
            }

            var flush = Interlocked.Exchange(ref _flushTimer, null);
            flush?.Dispose(); // stops future callbacks; an in-flight one may still be applying

            // Take ownership of the flush guard before persisting. Timer.Dispose() does not wait
            // for a running callback, so without this Dispose could drain an already-emptied
            // _pending, skip the save, and lose the in-flight flush's applied batch (it only
            // schedules a debounced save that never fires during shutdown). Waiting for _flushing
            // to release means that flush has finished and set _dirty, so the save below catches it.
            var acquired = false;
            for (var i = 0; i < 500; i++) // ~5s cap, well under the shutdown grace period
            {
                if (Interlocked.CompareExchange(ref _flushing, 1, 0) == 0)
                {
                    acquired = true;
                    break;
                }

                Thread.Sleep(10);
            }

            // Apply anything still queued in the debounce window so a change made moments before
            // shutdown is persisted — matching the old synchronous handler, which applied to the
            // cache inline and let the trailing SaveToDisk() flush it. Without this, queued-but-
            // unflushed changes (and the fact that startup only rebuilds when the cache is empty)
            // would leave those items stale until the next event or the daily rebuild.
            try
            {
                // Only when the cache is actually in service: while the setting is
                // off (or the cache is an unpublished placeholder) the entries
                // would be applied into a dictionary whose save is refused anyway
                // — guaranteed-discarded per-item probe work that can only delay
                // shutdown. The dropped ids are re-covered by the next full build
                // or timestamp reconcile.
                if (ServerModeEnabled && !_cacheReleased)
                {
                    // No MDBList/logo warm here: a slow or unreachable upstream could hold
                    // shutdown past the grace period and lose the save below. Entries rebuild
                    // from the scores and logos already cached; the next flush or reconcile
                    // after startup refreshes them.
                    var batch = _pending.Drain();
                    using (BeginInPlaceWrites())
                    {
                        var applied = ApplyBatch(batch, RebuildWithBatchMemo(batch), RemoveEntry);
                        applied |= RestampEntriesCountingNewEntries();
                        if (applied)
                        {
                            TouchLastModified();
                            _dirty = true;
                        }
                        else if (Interlocked.Exchange(ref _collectionMembersDirty, 0) == 1 || !_collectionMemberChanges.IsEmpty)
                        {
                            _dirty = true; // collections still to follow their members are saved now and queued after the next load
                        }
                    }
                }
                else
                {
                    _pending.Drain();
                }
            }
            catch (Exception ex)
            {
                _logger.Warning($"[TagCache] Failed to flush pending changes on dispose: {ex.Message}");
            }
            finally
            {
                if (acquired) Interlocked.Exchange(ref _flushing, 0);
            }

            var timer = Interlocked.Exchange(ref _debounceSaveTimer, null);
            timer?.Dispose();
            if (_dirty && ServerModeEnabled) SaveToDisk();
        }
    }
}
