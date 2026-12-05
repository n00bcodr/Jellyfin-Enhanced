using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Model;
using Jellyfin.Plugin.JellyfinEnhanced.Helpers;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Globalization;
using MediaBrowser.Model.Querying;

namespace Jellyfin.Plugin.JellyfinEnhanced.Services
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

        // Memo for LanguageIdentity: a library uses a few dozen distinct codes,
        // and the culture lookup behind it is a linear scan.
        private readonly ConcurrentDictionary<string, string> _languageIdentities = new(StringComparer.Ordinal);
        private volatile ConcurrentDictionary<string, TagCacheEntry> _cache = new();
        private readonly object _saveLock = new();

        /// <summary>
        /// What one episode contributes to its parents' Series/Season entries:
        /// its audio languages (null when it has no audio/video streams, so it
        /// can't be a tag source) and, when its own entry was built in the same
        /// pass, that entry's stream data. Kept per episode id for the length of
        /// one full build, reconcile or incremental batch (see
        /// <see cref="BuildEntryForItem"/>), so an episode's streams are read once
        /// however many of its parents are rebuilt alongside it.
        /// <see cref="Placement"/> is what the full build needs to file the
        /// episode under its containers without re-querying them; set whenever
        /// the episode's own entry was built in the pass (or the full build
        /// hydrated it for its containers).
        /// <see cref="Subtitles"/> is the episode's subtitle languages (empty,
        /// never null, for an episode without usable streams: it adds nothing
        /// to the union).
        /// </summary>
        private readonly record struct EpisodeScan(string[]? Languages, TagStreamData? StreamData, EpisodePlacement? Placement = null, MediaNamingTags? NamingTags = null, string[]? Subtitles = null);

        /// <summary>
        /// The fields of an episode its parents' entries read: where it sits in
        /// the tree (<see cref="ParentId"/>, <see cref="SeasonId"/> — together
        /// they decide which containers it belongs to, see
        /// <see cref="BuildContainerEpisodeIndex"/>), whether it is a special
        /// (<see cref="ParentIndexNumber"/>), the genres a container without its
        /// own falls back to, when it was added (<see cref="DateCreated"/>, for the
        /// container's LatestEpisodeAdded), and its scan sort key (<see cref="SortDate"/>,
        /// <see cref="SortName"/>, only compared to break ties). All are stored
        /// columns of the episode's row, so they are what the container's own
        /// episode query would have hydrated.
        /// </summary>
        private readonly record struct EpisodePlacement(
            Guid ParentId,
            Guid SeasonId,
            int? ParentIndexNumber,
            string[] Genres,
            DateTime? SortDate,
            int? SortYear,
            string? SortName,
            DateTime DateCreated,
            DateTime? PremiereDate = null,
            int? IndexNumber = null,
            int? IndexNumberEnd = null)
        {
            public static EpisodePlacement Of(MediaBrowser.Controller.Entities.TV.Episode episode)
            {
                // Jellyfin's PremiereDate sort key: the premiere date, else
                // January 1st of the production year. A year that has no such
                // date is kept as itself so it only ties with the same year.
                var year = episode.PremiereDate == null ? episode.ProductionYear : null;
                var sortDate = episode.PremiereDate
                    ?? (year is >= 1 and <= 9999 ? DateTime.MinValue.AddYears(year.Value - 1) : null);
                return new(
                    episode.ParentId,
                    episode.SeasonId,
                    episode.ParentIndexNumber,
                    episode.Genres,
                    sortDate,
                    sortDate == null ? year : null,
                    episode.SortName,
                    episode.DateCreated,
                    episode.PremiereDate,
                    episode.IndexNumber,
                    episode.IndexNumberEnd);
            }

            /// <summary>Whether the scan's ORDER BY ranks the two equal.</summary>
            public bool SortsEqualTo(in EpisodePlacement other) =>
                SortDate == other.SortDate
                && SortYear == other.SortYear
                && string.Equals(SortName, other.SortName, StringComparison.Ordinal);
        }

        /// <summary>
        /// Per-pass <see cref="EpisodeScan"/> memo, keyed by episode id.
        /// Concurrent because the full build fills it from parallel workers.
        /// <see cref="Pending"/> is set by the incremental passes (flush batch,
        /// reconcile) to the ids being rebuilt in that pass: every other episode
        /// already has a current entry in the live cache, so a container scan
        /// takes its languages from there instead of re-reading its streams (a
        /// 400-episode series touched by one episode change would otherwise open
        /// 400 files). Null for the full build, whose live cache is the previous
        /// generation. <see cref="ContainerIndex"/> is set by the full build only,
        /// between its episode and container passes (see
        /// <see cref="BuildFullCacheBody"/>); while it is set, container scans
        /// read their episodes from it instead of querying the library (all but
        /// its <see cref="ContainerEpisodeIndex.PagedScan"/> containers).
        /// </summary>
        private sealed class EpisodeScanMemo : ConcurrentDictionary<Guid, EpisodeScan>
        {
            public IReadOnlySet<Guid>? Pending { get; init; }

            public ContainerEpisodeIndex? ContainerIndex { get; set; }

            /// <summary>Library id per series id (see <see cref="ItemLibraryResolver"/>), shared by a show's seasons and episodes.</summary>
            public ConcurrentDictionary<Guid, string?> LibraryBySeries { get; } = new();
            public Dictionary<Guid, StatusSiblingFacts> StatusSiblings { get; } = new();
        }

        /// <summary>One season scan, sorted contributor list and boundary reused by every sibling.</summary>
        private sealed record StatusSiblingFacts(MediaBrowser.Controller.Entities.TV.Episode[] Episodes, string[] Sources, int Last);

        /// <summary>Value comparer used only while saving and restoring shared immutable contributor arrays (see <see cref="ShareStatusLists"/>).</summary>
        private sealed class StatusSourceComparer : IEqualityComparer<string[]>
        {
            public bool Equals(string[]? a, string[]? b) => ReferenceEquals(a, b)
                || (a != null && b != null && a.SequenceEqual(b, StringComparer.Ordinal));

            public int GetHashCode(string[] values)
            {
                var hash = new HashCode();
                foreach (var value in values) hash.Add(value, StringComparer.Ordinal);
                return hash.ToHashCode();
            }
        }

        /// <summary>
        /// The full build's answer to every container's episode query, computed
        /// once from one library-wide ordered episode list: for each Series/
        /// Season id, its non-virtual episodes in scan order
        /// (<see cref="Members"/>), plus the few episodes that had no entry of
        /// their own in the episode pass (<see cref="Late"/>, e.g. added after
        /// its id query), hydrated here so a container can read them the way its
        /// scan would have. <see cref="PagedScan"/> lists the containers whose
        /// scan order the list can't reproduce (sort-key ties across one of the
        /// scan's page boundaries); they run their own scan instead. Read-only
        /// once built, so parallel container builds share it without locking.
        /// </summary>
        private sealed class ContainerEpisodeIndex
        {
            public ContainerEpisodeIndex(
                Dictionary<Guid, List<Guid>> members,
                Dictionary<Guid, MediaBrowser.Controller.Entities.TV.Episode> late,
                HashSet<Guid> pagedScan)
            {
                Members = members;
                Late = late;
                PagedScan = pagedScan;
            }

            public Dictionary<Guid, List<Guid>> Members { get; }

            public Dictionary<Guid, MediaBrowser.Controller.Entities.TV.Episode> Late { get; }

            public HashSet<Guid> PagedScan { get; }
        }

        /// <summary>
        /// A container's representative episode, as its entry needs it: genres
        /// for the fallback and the stream data its quality tags come from —
        /// shared from the episode's own entry when this pass built it,
        /// otherwise read from <see cref="Item"/>.
        /// </summary>
        private sealed record RepresentativeEpisode(string[] Genres, TagStreamData? StreamData, BaseItem? Item, MediaNamingTags? NamingTags);

        // Workers per page in the full build. Every item's entry is independent
        // of the others' (episodes only feed containers, which run in a later
        // pass), and the per-item work is Jellyfin read paths (stream rows,
        // alternate versions, parent lookups) plus a stat of the media file
        // (its Matroska header is only read when MatroskaLanguageCache has no
        // answer for its size and modification time), so a few workers overlap
        // the database and file latency. Kept small so a build never crowds out
        // request handling.
        private static readonly int BuildParallelism = Math.Clamp(Environment.ProcessorCount, 1, 4);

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
        private long _lastReconciledUtcTicks;

        // Keys of Movie and Series entries whose language facts changed (false), or which
        // were removed (true), since the collections linking to them were last queued (see
        // QueueCollectionsOfChangedMembers). A BoxSet's languages are its members'
        // (GetCollectionLanguages), and Jellyfin raises no event for the BoxSet when
        // only a member's file changes.
        private readonly ConcurrentDictionary<string, bool> _collectionMemberChanges = new(StringComparer.Ordinal);

        // Keys stored with no entry before them since the last RestampEntriesCountingNewEntries, which
        // restamps the entries already counting them (see there).
        private readonly ConcurrentDictionary<string, byte> _firstStored = new(StringComparer.Ordinal);

        // The Movie and Series members each collection's languages were last built from
        // (GetCollectionLanguages), by collection key, saved with the snapshot. Matching a
        // member change against it needs no collection lookup, and still finds a member
        // Jellyfin has already unlinked: Jellyfin 12 deletes a removed item's link rows, so
        // a collection reloaded afterwards no longer names it.
        private readonly ConcurrentDictionary<string, Guid[]> _collectionMembers = new(StringComparer.Ordinal);
        // 1 when _collectionMembers changed since the last save: a flush whose collections
        // rebuilt to the same languages still has to save what they are built from.
        private int _collectionMembersDirty;
        // Per collection, the language fingerprints of the members without an entry of their own
        // (in an excluded library) it was built from: their re-saves are frequent, and only a
        // change from what a collection was built with counts. Kept per collection, so a member
        // shared by several collections is compared with what each of them read.
        private readonly ConcurrentDictionary<string, IReadOnlyDictionary<Guid, string>> _collectionEntrylessLanguages = new(StringComparer.Ordinal);
        // The reverse of _collectionMembers: member id → keys of the collections built from it.
        // Written only through SetCollectionMembers/ForgetCollection, under _collectionIndexLock.
        // Values are replaced, never changed in place, so readers outside the lock see a whole array.
        private readonly ConcurrentDictionary<Guid, string[]> _memberCollections = new();
        private readonly object _collectionIndexLock = new();
        // Collections not built since a snapshot without CollectionMembers was loaded. Until
        // they are, the snapshot is saved without the index, so a restart repeats the repair.
        private readonly ConcurrentDictionary<string, byte> _collectionsAwaitingBuild = new(StringComparer.Ordinal);
        // While a full build runs its collection pass, the series entries it has just built.
        private volatile ConcurrentDictionary<string, TagCacheEntry>? _buildingCache;
        private Timer? _debounceSaveTimer;
        private volatile bool _dirty;
        private long _firstDirtyTicks; // 0 = nothing dirty since the last disk save
        private long _lastDirtyTicks;  // time of the most recent unsaved change (trailing debounce)

        // Newest LastUpdated any entry of the published cache can carry. Raised
        // BEFORE an entry is stored (RebuildEntry) and set with every publish, so
        // a delta request whose cursor is at or past it knows — without walking
        // the cache — that no entry would pass the LastUpdated filter. Only ever
        // too high (removals don't lower it), which merely costs the walk.
        private long _maxLastUpdated;

        // Keys removed in place and the stamp of each removal (see TryRemoveEntry):
        // a delta names the keys removed after its cursor, so a removal reaches
        // browsers without a full reload. Persisted with the snapshot, cleared by
        // every dictionary swap (the version changes then anyway) and bounded by
        // MaxTombstones, past which one version change makes clients reload.
        private readonly ConcurrentDictionary<string, long> _tombstones = new(StringComparer.Ordinal);
        // Newest removal stamp, for the delta short-circuit (see _maxLastUpdated).
        private long _maxTombstone;
        internal const int MaxTombstones = 20000;

        // Number of passes currently mutating the published dictionary in place
        // (a flush batch, the reconcile's rebuild/sweep). Writers bracket their
        // mutations AND the version/timestamp bump that follows them with an
        // InPlaceWriteScope (see BeginInPlaceWrites).
        private int _inPlaceWriters;

        // Mutation epoch: bumped after EVERY change to the cache contents — each
        // in-place entry store or removal (StoreEntry/TryRemoveEntry), every
        // dictionary swap (publish, load, release; inside _publishLock), and once
        // more when an in-place write scope that saw any change exits, however it
        // exits (exception and cancellation included). The shared per-state
        // results below (access digests, serialized items) are keyed by it and
        // only computed, used or stored when a reader saw no writer active and
        // the same epoch before AND after its work (see IsUnchangedSince): the
        // version/timestamp pair alone does not pin the contents, since in-place
        // writes land before (or, on an aborted pass, without) the timestamp bump.
        private long _mutationEpoch;

        // Advanced whenever an in-place write adds a key to the published dictionary or removes one (a value
        // replaced under an existing key leaves it alone): with the dictionary reference it pins the key set the
        // paged full load's sorted index was read from (see SortedKeys). A swap publishes a new dictionary.
        private long _keySetEpoch;

        /// <summary>The published dictionary's keys, ordinally sorted, for the key set they were read from.</summary>
        private sealed record SortedKeySnapshot(ConcurrentDictionary<string, TagCacheEntry> Cache, long KeySet, string[] Keys);

        // The last sorted key index (see SortedKeys): shared by every page of every full load until a key is
        // added or removed or the dictionary is swapped, so a page no longer scans and sorts the library.
        private volatile SortedKeySnapshot? _sortedKeys;

        // How many sorted key indexes were built (tests; diagnostics).
        private long _sortedKeyBuilds;

        // Disk-save cadence: a save runs 30s after the last applied change, but under
        // sustained change (a metadata refresh where values really do change on every
        // item) the trailing debounce would keep pushing the save out — so cap the
        // deferral at 5 minutes from the first unsaved change. Worst case is one
        // full-cache write per 5 minutes instead of one per flush cycle (~30s).
        private static readonly TimeSpan SaveDebounce = TimeSpan.FromSeconds(30);
        private static readonly TimeSpan SaveMaxWait = TimeSpan.FromMinutes(5);

        // While Jellyfin's library scan runs, new and changed items keep arriving
        // for as long as it lasts (hours for a big import) with gaps long enough
        // for the 30s debounce to fire, and every save rewrites the whole file
        // (tens of MB on large libraries): stretch both to 10 minutes, so a scan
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
                }),
        };

        // Incremental cache maintenance. Library-scan events are recorded here (O(1),
        // no DB/probe work) and drained by a debounced background worker so scans are
        // never blocked and repeated hits on the same id coalesce to one rebuild.
        private readonly TagCachePendingChanges _pending = new();
        private Timer? _flushTimer;
        private long _firstPendingTicks; // 0 = nothing pending since last flush
        private int _flushing;           // 0/1 non-reentrancy guard for the worker
        private volatile bool _disposed; // set in Dispose; stops timer resurrection after teardown
        private static readonly TimeSpan FlushDebounce = TimeSpan.FromSeconds(3);
        private static readonly TimeSpan FlushMaxWait = TimeSpan.FromSeconds(30);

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
        // A schema mismatch discards the stale cache so it can be rebuilt.
        internal const int CurrentCacheSchemaVersion = 53;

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
        internal const int SnapshotSchemaVersion = CurrentCacheSchemaVersion + 1000;

        // A StatusListRefs value for an entry without a contributor list (see ShareStatusLists).
        private const int NoStatusList = -1;

        // Page size for hydrating library items during full builds and
        // reconciliation. Fetching the whole library with one GetItemList call
        // materializes every BaseItem (full metadata, people, streams) at once,
        // which on very large libraries (tens of thousands of items) can exceed
        // the server's memory and OOM-kill Jellyfin. Fetching ids first and then
        // hydrating in fixed-size pages bounds peak memory to one page of items
        // regardless of library size. The resulting TagCacheEntry objects are
        // small (a few hundred bytes) so the cache itself stays cheap.
        private const int HydrationPageSize = 500;

        // What HydrateInPages loads per item: the stored columns (genres,
        // ratings, name, path, series/season ids and numbers, the version and
        // linked-children data GetMediaSources reads) plus provider ids for the
        // TMDB ids. The default options would also join every image row and
        // every user's user-data row, which no entry reads; the hydrated items
        // are never saved back. A fresh instance per query: Jellyfin may adjust
        // a query's options.
        private static DtoOptions HydrationOptions => new(false)
        {
            Fields = new[] { ItemFields.ProviderIds },
            EnableImages = false,
            EnableUserData = false
        };

        // User access cache: avoids expensive GetItemIds query on every request
        private readonly ConcurrentDictionary<string, UserAccess> _userAccessCache = new();
        private static readonly TimeSpan UserAccessCacheTtl = TimeSpan.FromSeconds(60);

        /// <summary>How long a computed access set is served (<see cref="UserAccessCacheTtl"/>; tests shorten it).</summary>
        internal TimeSpan AccessSetTtl { get; set; } = UserAccessCacheTtl;

        // The access queries running now, by user key, the access generation they were started under and the
        // access fingerprint of the user record they query with (see ResolveUserAccess, AccessFingerprint): a
        // request that misses while one for the same user, generation and access columns runs waits for its
        // answer instead of sending the same query again.
        private readonly ConcurrentDictionary<(string User, long Generation, string Access), AccessFlight> _accessFlights = new();

        /// <summary>
        /// One running access query. Its leader runs the query on its own thread and completes it with the
        /// result, or with null when the query failed: a failure reaches only the leader's caller, and each
        /// waiter then runs a query of its own, all of them at once, as every request did before queries
        /// were shared.
        /// </summary>
        private sealed class AccessFlight
        {
            private readonly TaskCompletionSource<UserAccess?> _done = new(TaskCreationOptions.RunContinuationsAsynchronously);

            /// <summary>Hand the leader's result (null after a failure) to every waiter.</summary>
            public void Complete(UserAccess? access) => _done.TrySetResult(access);

            /// <summary>Block until the leader completes; its set, or null when its query failed.</summary>
            public UserAccess? Wait() => _done.Task.GetAwaiter().GetResult();
        }

        // Users who have read their own tag cache (GET tag-cache) since startup: 1 while they have read it since
        // /bootstrap last warmed their access set (see WarmUserAccess), 0 after a warm no read has followed yet,
        // so a user who stopped reading it costs at most one warm. One small entry per user; lost on restart.
        private readonly ConcurrentDictionary<Guid, int> _tagCacheReaders = new();

        // The bootstrap warms running now, by user: a second page load meanwhile starts no other.
        private readonly ConcurrentDictionary<Guid, Task> _accessWarms = new();

        // How many walks of the cache computed an access digest (tests; diagnostics).
        private long _accessDigestWalks;

        /// <summary>
        /// One user's cached access set (see <see cref="_userAccessCache"/>) and,
        /// once a request has walked the cache with it, the excluded-key digest
        /// that walk produced for the cache generation it saw.
        /// </summary>
        private sealed class UserAccess
        {
            // The newest RowVersion this set is known to serve: the record its query ran with, or a later save
            // of it that left every fingerprinted column as it was. A copy of that version is served without
            // computing its fingerprint.
            private volatile uint _userVersion;

            public UserAccess(HashSet<string> ids, DateTime cachedAt, long generation, uint userVersion, string userFingerprint)
            {
                Ids = ids;
                CachedAt = cachedAt;
                Generation = generation;
                _userVersion = userVersion;
                UserFingerprint = userFingerprint;
            }

            public HashSet<string> Ids { get; }
            public DateTime CachedAt { get; }
            public long Generation { get; }

            /// <summary>
            /// The <see cref="AccessFingerprint"/> of the user record the query ran with. Every save of a user
            /// moves its <c>RowVersion</c>: a policy save, which Jellyfin 10.11 publishes no event for, and also
            /// the activity save Jellyfin makes at most once a minute per user. So a set is served to a request
            /// whose copy of the user has the same access columns, whatever its version (see <see cref="Serves"/>).
            /// </summary>
            public string UserFingerprint { get; }

            /// <summary>The newest <c>RowVersion</c> of the user record this set is known to serve.</summary>
            public uint UserVersion => _userVersion;

            /// <summary>
            /// Whether this set is the access query's answer for <paramref name="user"/>'s copy of the record:
            /// the same version, or one with the same <see cref="UserFingerprint"/>.
            /// </summary>
            /// <param name="user">The request's copy of the user.</param>
            /// <param name="fingerprint">That copy's <see cref="AccessFingerprint"/>, when the caller has it.</param>
            public bool Serves(JUser user, string? fingerprint)
            {
                var version = user.RowVersion;
                var known = _userVersion;
                if (version == known) return true;
                if (!string.Equals(UserFingerprint, fingerprint ?? AccessFingerprint(user), StringComparison.Ordinal)) return false;
                // A newer save that left the access columns alone (Jellyfin's activity save): its copies take the
                // fast path from now on. An older copy a caller kept compares its fingerprint each time.
                if ((int)(version - known) > 0) _userVersion = version;
                return true;
            }

            /// <summary>
            /// Memo of the <c>accessRevision</c> this set yields for one cache
            /// state (see <see cref="AccessDigest"/>): the digest covers only
            /// which KEYS the set excludes, so for an unchanged state it is the
            /// same on every request and a delta that has nothing newer than its
            /// cursor can answer without the walk (see GetCacheForUser).
            /// </summary>
            public volatile AccessDigest? Digest;
        }

        /// <summary>
        /// The excluded-key digest of one access set over the cache state of
        /// one <see cref="_mutationEpoch"/>, recorded only by a walk that saw
        /// that state unchanged throughout (see <see cref="IsUnchangedSince"/>).
        /// </summary>
        private sealed record AccessDigest(long Epoch, string Revision);

        /// <summary>
        /// A snapshot reader's view of the published generation: the dictionary
        /// with the version/timestamp published alongside it, the newest
        /// LastUpdated it can hold (<see cref="_maxLastUpdated"/>) and the
        /// mutation epoch, all taken under <see cref="_publishLock"/>.
        /// <see cref="Quiescent"/> is whether no in-place writer was active
        /// and the epoch did not move while it was taken (see
        /// CaptureGeneration and IsUnchangedSince). <see cref="FacetFloor"/> is
        /// the <see cref="_facetFloor"/> the dictionary was published under.
        /// </summary>
        private readonly record struct CacheGeneration(ConcurrentDictionary<string, TagCacheEntry> Cache, long Version, long Timestamp, long MaxLastUpdated, long Epoch, bool Quiescent, long FacetFloor);

        /// <summary>
        /// Identifies the content of a shareable serialized <c>items</c> object:
        /// the generation (version/timestamp) and mutation epoch of the cache
        /// state it was serialized from, the access digest of the entries
        /// that state's filter excluded, and the form it was written in (default
        /// or lean, see TagCacheLeanWire). Only for responses without a Spoiler
        /// Guard strip (strip state "none"), the only ones that are shared.
        /// Issued by the service only for a walk that saw its state unchanged
        /// throughout (see GetShareableCacheForUser), so callers can't forge one.
        /// </summary>
        public sealed class SerializedItemsKey
        {
            internal SerializedItemsKey(long version, long timestamp, long epoch, string accessRevision, bool lean)
            {
                Version = version;
                Timestamp = timestamp;
                Epoch = epoch;
                AccessRevision = accessRevision;
                Lean = lean;
            }

            public long Version { get; }
            public long Timestamp { get; }
            public long Epoch { get; }
            public string AccessRevision { get; }

            /// <summary>Gets a value indicating whether the bytes are the lean form (TagCacheLeanWire), not the default one.</summary>
            public bool Lean { get; }

            internal bool Matches(long version, long timestamp, long epoch, string accessRevision, bool lean) =>
                Version == version && Timestamp == timestamp && Epoch == epoch && Lean == lean
                && string.Equals(AccessRevision, accessRevision, StringComparison.Ordinal);
        }

        // Serialized `items` of whole-cache responses (GetTagCache), keyed by
        // SerializedItemsKey: a user without a Spoiler Guard strip gets exactly
        // the state's entries their access set admits, so every such request —
        // and every user with the same access, which for unrestricted users is
        // all of them — can send the same bytes instead of re-serializing tens
        // of MB (and the ETag is a hash of the bytes sent, so it is shared too).
        // Bounded by count and total size, least recently used first; dropped
        // whenever the dictionary is swapped (publish, load, release) and
        // superseded by any newer epoch.
        private sealed class SerializedItems
        {
            public SerializedItems(SerializedItemsKey key, byte[] json, int count)
            {
                Key = key;
                Json = json;
                Count = count;
                LastUsedTicks = DateTime.UtcNow.Ticks;
            }

            public SerializedItemsKey Key { get; }
            public byte[] Json { get; }
            public int Count { get; }
            public long LastUsedTicks { get; set; }
        }

        private readonly List<SerializedItems> _serializedItems = new();
        private readonly object _serializedItemsLock = new();
        private const int SerializedItemsMaxEntries = 4;
        private const long SerializedItemsMaxBytes = 64L * 1024 * 1024;
        // Bumped by InvalidateUserAccess. Each cached access set records the
        // generation it was computed under and is only used while that is still
        // current, so a set computed before a bump (user policy or library
        // changed meanwhile) can serve its own request but never a later one —
        // even if it lands in the dictionary after the clear.
        private long _userAccessGeneration;

        /// <summary>
        /// Drop every cached per-user access set, so the next request filters
        /// with the user's current access. Called when a user's policy changes
        /// (Jellyfin 12 publishes a policy save; 10.11 does not, and the user-record
        /// version each set keeps covers that, see UserAccess.UserVersion)
        /// and when library changes are applied to the cache: tag-cache deltas
        /// are filtered by this set and clients keep their copy across page
        /// loads, so a stale set would either skip a newly added item for good
        /// (its update is behind the cursor by the time the set refreshes) or
        /// hide an access change from the filterRevision.
        /// </summary>
        public void InvalidateUserAccess()
        {
            Interlocked.Increment(ref _userAccessGeneration);
            _userAccessCache.Clear();
        }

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

        public TagCacheService(ILibraryManager libraryManager, IApplicationPaths applicationPaths, ILocalizationManager localizationManager, Logger logger, MatroskaLanguageCache languageCache, MdblistService? mdblistService = null, AwardTagsService? awardTagsService = null, TagLogoService? logoService = null, StatusTagsScenesService? scenesService = null, LeavingSoonService? leavingSoonService = null)
        {
            _libraryManager = libraryManager;
            _applicationPaths = applicationPaths;
            _localization = localizationManager;
            _logger = logger;
            _languageCache = languageCache;
            _mdblistService = mdblistService;
            _awardTagsService = awardTagsService;
            _logoService = logoService;
            _scenesService = scenesService;
            _leavingSoonService = leavingSoonService;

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

        // Serializes server-mode transitions (and orders them after one another)
        // off the config-save thread. ContinueWith chaining keeps strict FIFO
        // order for rapid toggles; each queued transition re-reads the CURRENT
        // setting when it runs, so intermediate flips converge on the final state
        // instead of racing each other's release/reload work.
        private Task _transitionQueue = Task.CompletedTask;
        private readonly object _transitionQueueLock = new();

        public long Version => Interlocked.Read(ref _version);
        public long LastModified => Interlocked.Read(ref _lastModified);
        public int Count => _cache.Count;

        private string CacheFilePath =>
            Path.Combine(_applicationPaths.PluginsPath, "configurations", "Jellyfin.Plugin.JellyfinEnhanced", "tag-cache.json");

        /// <summary>
        /// Build the complete tag cache for all library items.
        /// Called by the scheduled task on startup and periodically.
        /// </summary>
        public void BuildFullCache(IProgress<double>? progress, CancellationToken cancellationToken)
        {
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

        private void BuildFullCacheCore(IProgress<double>? progress, CancellationToken cancellationToken, DateTime reconciliationStartedUtc, bool deferLookups = false, bool inPlace = false)
        {
            Interlocked.Increment(ref _fullBuildsRunning);
            try
            {
                BuildFullCacheBody(progress, cancellationToken, reconciliationStartedUtc, deferLookups, inPlace);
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
        /// <param name="deferLookups">Build from what the MDBList, TMDB logo and scene stores already hold
        /// and leave their lookups to the caller (the wake from idle, without a usable snapshot or in place
        /// of a large catch-up; see <see cref="ReconcileCacheCore"/>).</param>
        /// <param name="inPlace">Publish into the loaded cache and keep its generation (the wake's large
        /// catch-up, see <see cref="PublishBuildInPlace"/>) instead of swapping in a new one.</param>
        private void BuildFullCacheBody(IProgress<double>? progress, CancellationToken cancellationToken, DateTime reconciliationStartedUtc, bool deferLookups, bool inPlace)
        {
            if (!deferLookups) WarmSourceRatings(cancellationToken);
            NoteLogoBaseline();
            if (!deferLookups)
            {
                WarmLogos(cancellationToken);
                WarmScenes(cancellationToken);
            }

            var customTagsFingerprint = PrepareCustomTagsForBuild();
            _logger.Info("[TagCache] Starting full cache build...");
            var sw = System.Diagnostics.Stopwatch.StartNew();
            var languageCacheAtStart = LanguageCacheCounters();

            // Ids only — a Guid list is tiny even for huge libraries. The heavy
            // BaseItem hydration happens page by page below so the build never
            // holds more than HydrationPageSize full items at a time.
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
            // Collections after everything else: their languages include their series
            // members', read from this build, and a member changed after its own entry
            // was built then differs from it, so its next rebuild queues the collection.
            var collectionIds = TaggableTypes.Contains(BaseItemKind.BoxSet)
                ? _libraryManager.GetItemIds(new InternalItemsQuery
                {
                    IncludeItemTypes = new[] { BaseItemKind.BoxSet },
                    TopParentIds = IncludedLibraryIds(),
                    IsVirtualItem = false,
                    Recursive = true
                })
                : new List<Guid>();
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
            // BuildEntryForItem never throws (it logs and returns null), and a
            // cancellation surfaces from Parallel.For as the same
            // OperationCanceledException the sequential loop threw. Returns
            // false when the build has to stop (setting disabled / shutdown).
            bool BuildPass(IReadOnlyList<Guid> ids)
            {
                foreach (var page in HydrateInPages(ids, cancellationToken))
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
                        if (entries[i] is { } entry)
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
            foreach (var season in episodeScans.Where(pair => pair.Value.Placement is { SeasonId: var seasonId } && seasonId != Guid.Empty)
                .GroupBy(pair => pair.Value.Placement!.Value.SeasonId))
            {
                var last = season.Max(pair => pair.Value.Placement!.Value.IndexNumberEnd ?? pair.Value.Placement!.Value.IndexNumber ?? -1);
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
            try
            {
                if (!BuildPass(collectionIds))
                {
                    _logger.Info("[TagCache] Full build aborted (setting disabled or server shutting down); nothing published.");
                    return;
                }
            }
            finally
            {
                _buildingCache = null;
            }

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

            if (inPlace && !_cacheReleased)
            {
                // The wake's large catch-up: what changed reaches browsers as the delta it replaces would send.
                PublishBuildInPlace(newCache, customTagsFingerprint);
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
                        _customTagsFingerprint = customTagsFingerprint;
                        _collectionMatchesUnreconciled = false;
                        Interlocked.Increment(ref _version);
                        Interlocked.Exchange(ref _lastModified, Math.Max(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), newMaxLastUpdated));
                        Interlocked.Exchange(ref _maxLastUpdated, newMaxLastUpdated);
                        ClearTombstones();
                        Interlocked.Increment(ref _mutationEpoch);
                        ClearSerializedItems();
                    }
                }
            }

            Interlocked.Exchange(ref _lastReconciledUtcTicks, reconciliationStartedUtc.Ticks);
            // Collections this build no longer has (deleted while nothing listened), in the
            // member index and in the one-time repair still waiting for them. Collections the
            // build kept stay waiting until one of their builds records them.
            foreach (var collectionKey in _collectionMembers.Keys)
            {
                if (!newCache.TryGetValue(collectionKey, out var kept) || kept.Type != nameof(BaseItemKind.BoxSet)) ForgetCollection(collectionKey);
            }

            foreach (var collectionKey in _collectionsAwaitingBuild.Keys)
            {
                if ((!newCache.TryGetValue(collectionKey, out var kept) || kept.Type != nameof(BaseItemKind.BoxSet))
                    && _collectionsAwaitingBuild.TryRemove(collectionKey, out _) && _collectionsAwaitingBuild.IsEmpty)
                {
                    Interlocked.Exchange(ref _collectionMembersDirty, 1);
                }
            }

            // Invalidate user access cache since items may have changed
            InvalidateUserAccess();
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

        /// <summary>
        /// Reconcile the persisted tag cache with Jellyfin's saved-item timestamps.
        /// Rebuilds only items saved since the previous successful run, then sweeps
        /// cached IDs that no longer exist in the live library.
        /// </summary>
        public void ReconcileCache(IProgress<double>? progress, CancellationToken cancellationToken)
        {
            _rebuildLock.Wait(cancellationToken);
            try
            {
                ReconcileCacheCore(progress, cancellationToken);
            }
            finally
            {
                _rebuildLock.Release();
            }
        }

        /// <summary>
        /// The upstream lookups a reconcile starts with (MDBList scores, TMDB logos and scenes for every
        /// due title), each followed by the republish of that facet on every entry from what is stored
        /// (rebuild lock held). Each republish publishes its own delta and schedules a save.
        /// </summary>
        private void WarmAndRefreshLookups(CancellationToken cancellationToken)
        {
            WarmSourceRatings(cancellationToken);
            RefreshSourceRatings();
            WarmLogos(cancellationToken);
            WarmScenes(cancellationToken);
            RefreshLogos();
            RefreshScenes();
        }

        /// <summary>The body of <see cref="ReconcileCache"/> (rebuild lock held).</summary>
        /// <param name="progress">Task progress, if any.</param>
        /// <param name="cancellationToken">Stops the pass.</param>
        /// <param name="deferLookups">Skip the upstream lookups here, in the delta reconcile and in the
        /// full build that replaces it without a usable snapshot: the caller queues them once the
        /// catch-up is done, outside the rebuild lock (the wake from idle, so its first reader, library
        /// changes and configuration saves do not wait on TMDB or MDBList).</param>
        /// <param name="fromIdle">The wake from idle's catch-up (see <see cref="CatchUpAfterIdle"/>): with many items
        /// saved since the snapshot's marker it runs the full build instead and publishes it in place, keeping the
        /// snapshot's generation (see <see cref="WakeBuildsInFull"/> and <see cref="PublishBuildInPlace"/>), and a
        /// pass that found nothing saved and changed nothing leaves the snapshot on disk as it is.</param>
        private void ReconcileCacheCore(IProgress<double>? progress, CancellationToken cancellationToken, bool deferLookups = false, bool fromIdle = false)
        {
            var reconciliationStartedUtc = DateTime.UtcNow;
            var previousTicks = Interlocked.Read(ref _lastReconciledUtcTicks);

            // _cacheReleased also forces the full path: after a release, "has a
            // few entries" (e.g. from any stray incremental work) must not be
            // mistaken for a complete cache — a delta reconcile of it would serve
            // a near-empty library as if whole.
            if (_cacheReleased || _cache.IsEmpty)
            {
                _logger.Info("[TagCache] Cache is empty; running full build");
                BuildFullCacheCore(progress, cancellationToken, reconciliationStartedUtc, deferLookups);
                return;
            }

            if (previousTicks <= 0)
            {
                previousTicks = reconciliationStartedUtc.Ticks;
                Interlocked.Exchange(ref _lastReconciledUtcTicks, previousTicks);
                _logger.Info("[TagCache] No previous reconciliation marker; seeding marker and running delta reconciliation");
            }

            if (!deferLookups) WarmAndRefreshLookups(cancellationToken);
            var changedSinceUtc = new DateTime(previousTicks, DateTimeKind.Utc).Subtract(TimeSpan.FromMinutes(2));
            _logger.Info($"[TagCache] Reconciling changes since {changedSinceUtc:O}");
            var languageCacheAtStart = LanguageCacheCounters();

            // Same paged hydration as the full build: after a sweeping change
            // (e.g. a full metadata refresh) this delta can cover most of the
            // library, so materializing it with one GetItemList call has the
            // same OOM potential as the unpaged full build.
            var changedIds = _libraryManager.GetItemIds(new InternalItemsQuery
            {
                IncludeItemTypes = TaggableTypes.ToArray(),
                TopParentIds = IncludedLibraryIds(),
                IsVirtualItem = false,
                Recursive = true,
                MinDateLastSaved = changedSinceUtc
            });

            // A wake from a snapshot far behind the library (it grew while the cache was idle, or a large scan
            // ran since the last reconcile) runs the full build's paged, parallel pass instead of rebuilding the
            // saved items one at a time (see WakeBuildsInFull). Each saved item is at least one entry to rebuild,
            // so their count alone can already settle it, before they are read.
            if (fromIdle && WakeBuildsInFull(changedIds.Count, 0))
            {
                _logger.Info($"[TagCache] {changedIds.Count} items saved since then, of {_cache.Count} cached entries; running a full build instead");
                BuildFullCacheCore(progress, cancellationToken, reconciliationStartedUtc, deferLookups, inPlace: true);
                return;
            }

            // Series/Season go after everything else and share one per-episode
            // memo with it (see BuildFullCacheCore): after a sweeping change this
            // reads each episode's streams once instead of up to three times.
            var itemsToRebuild = new HashSet<Guid>();
            var containersToRebuild = new HashSet<Guid>();
            foreach (var page in HydrateInPages(changedIds, cancellationToken))
            {
                // Same mid-run gate as the full build: stop when the admin turns
                // the cache off instead of finishing expensive work they opted out of.
                if (ShouldAbortCacheWork)
                {
                    _logger.Info("[TagCache] Reconciliation aborted (setting disabled or server shutting down).");
                    return;
                }

                foreach (var item in page)
                {
                    cancellationToken.ThrowIfCancellationRequested();

                    (IsContainerKind(item.GetBaseItemKind()) ? containersToRebuild : itemsToRebuild).Add(item.Id);

                    if (item is MediaBrowser.Controller.Entities.TV.Episode episode)
                    {
                        if (episode.SeriesId != Guid.Empty)
                        {
                            containersToRebuild.Add(episode.SeriesId);
                        }

                        if (episode.SeasonId != Guid.Empty)
                        {
                            containersToRebuild.Add(episode.SeasonId);
                        }
                    }
                }
            }

            // Air dates advance independently of Jellyfin's saved-item timestamps.
            foreach (var id in DueStatusContainers()) containersToRebuild.Add(id);

            // Then with the series and seasons the saved items bring along, now that they are read (nothing has
            // been changed yet).
            if (fromIdle && WakeBuildsInFull(itemsToRebuild.Count, containersToRebuild.Count))
            {
                _logger.Info($"[TagCache] {itemsToRebuild.Count} items and {containersToRebuild.Count} series and seasons to rebuild of {_cache.Count} cached entries; running a full build instead");
                BuildFullCacheCore(progress, cancellationToken, reconciliationStartedUtc, deferLookups, inPlace: true);
                return;
            }

            var idsToRebuild = itemsToRebuild.Concat(containersToRebuild).ToList();
            var episodeScans = new EpisodeScanMemo { Pending = idsToRebuild.ToHashSet() };
            // Everything from here mutates the published dictionary in place
            // (rebuilds, the sweep, the version/timestamp bump), so the shared
            // per-generation results stay off until this method returns.
            using var inPlaceWrites = BeginInPlaceWrites();
            var changed = false;
            var rebuilt = 0;
            foreach (var id in idsToRebuild)
            {
                cancellationToken.ThrowIfCancellationRequested();

                // After a sweeping change (full metadata refresh) this loop can
                // cover most of the library, so it needs the same mid-run abort
                // as the hydration pages — otherwise a disable mid-reconcile
                // keeps doing per-item probe work the admin just opted out of.
                if (ShouldAbortCacheWork)
                {
                    _logger.Info("[TagCache] Reconciliation aborted (setting disabled or server shutting down).");
                    return;
                }

                changed |= RebuildEntry(id, episodeScans);
                rebuilt++;
                progress?.Report(idsToRebuild.Count == 0 ? 50 : (double)rebuilt / idsToRebuild.Count * 80);
            }

            // Collection membership changes the monitor did not see (Custom tags).
            changed |= ReconcileCustomTags(cancellationToken);

            var currentIds = _libraryManager.GetItemIds(new InternalItemsQuery
            {
                IncludeItemTypes = TaggableTypes.ToArray(),
                TopParentIds = IncludedLibraryIds(),
                IsVirtualItem = false,
                Recursive = true
            });

            var liveKeys = currentIds
                .Select(id => id.ToString("N").ToLowerInvariant())
                .ToHashSet(StringComparer.Ordinal);

            // Collect the keys to sweep WITHOUT mutating the cache: entry updates
            // above are idempotent and safe to abort mid-way (the marker didn't
            // advance, so the next run redoes them), but removals are not — a
            // removed entry takes its stored SeriesId with it, so an abort after
            // partial removals could persist a cache whose deleted entries can
            // never get their parent repair, with no version bump to make
            // delta-polling clients drop them.
            var keysToSweep = new List<string>();
            foreach (var cachedKey in _cache.Keys)
            {
                cancellationToken.ThrowIfCancellationRequested();

                if (!liveKeys.Contains(cachedKey))
                {
                    keysToSweep.Add(cachedKey);
                }
            }

            // Single commit gate. Everything after it — removals, parent Series/
            // Season repairs, version bump, marker advance, disk save — runs as
            // one unit with no further abort points, so the swept state is only
            // ever observed (and persisted) complete. A disable landing during
            // the commit waits on _rebuildLock for the bounded remainder.
            if (ShouldAbortCacheWork)
            {
                _logger.Info("[TagCache] Reconciliation aborted before commit (setting disabled or server shutting down); nothing saved.");
                return;
            }

            // Parents of swept entries. Removals that happened while the monitor
            // wasn't listening (server-mode-off window, plugin stopped) never
            // enqueued their parent Series rebuild, so a Series entry can keep
            // serving first-episode data derived from a deleted item. The swept
            // entry's stored SeriesId lets the sweep queue that repair here.
            var parentSeriesToRebuild = new HashSet<Guid>();
            foreach (var key in keysToSweep)
            {
                if (TryRemoveEntry(key, out var removedEntry))
                {
                    changed = true;
                    if (removedEntry?.SeriesId != null && Guid.TryParse(removedEntry.SeriesId, out var seriesId))
                    {
                        parentSeriesToRebuild.Add(seriesId);
                    }
                }
            }

            // Log-and-continue on every repair step, never throw: the removals
            // above are already applied, so an exception escaping this loop would
            // skip the version bump and save below — delta-polling clients would
            // then keep the removed (phantom) entries until some unrelated change
            // bumps the version. Failed steps are requeued by their own id via
            // the incremental pipeline (EnqueueUpdate is O(1) and never throws;
            // the flush retries once this lock frees), so a transient failure
            // doesn't strand a parent entry either.
            foreach (var seriesId in parentSeriesToRebuild)
            {
                try
                {
                    changed |= RebuildEntry(seriesId, episodeScans);
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[TagCache] Failed to repair series entry {seriesId}: {ex.Message}");
                    EnqueueUpdate(seriesId);
                }

                // The removed entry only records its SeriesId, so the deleted
                // item's former Season can't be identified directly — but Season
                // entries also derive first-episode data, so rebuild all of the
                // affected series' seasons (a handful of items) rather than leave
                // one serving streams from a deleted file indefinitely.
                IReadOnlyList<BaseItem> seasons;
                try
                {
                    seasons = GetSeasonsOfSeries(seriesId);
                }
                catch (Exception ex)
                {
                    // Season ids are unknowable without this query, so they can't
                    // be requeued individually — the one residual staleness gap.
                    _logger.Warning($"[TagCache] Failed to get seasons for series {seriesId}: {ex.Message}");
                    continue;
                }

                foreach (var season in seasons)
                {
                    try
                    {
                        changed |= RebuildEntry(season.Id, episodeScans);
                    }
                    catch (Exception ex)
                    {
                        _logger.Warning($"[TagCache] Failed to repair season entry {season.Id}: {ex.Message}");
                        EnqueueUpdate(season.Id);
                    }
                }
            }

            // Entries counting an item stored here for the first time ride along with it (as in the change flush).
            changed |= RestampEntriesCountingNewEntries();
            if (changed)
            {
                // Access sets first, then the timestamp, as the change flush does (see the comment there).
                InvalidateUserAccess();
                // Under both locks so a snapshot read pairs the bumped version
                // with the swept cache state (see the build-publish comment).
                lock (_saveLock)
                {
                    lock (_publishLock)
                    {
                        // Swept keys and rebuilt entries both reach clients as a delta (removed ids, LastUpdated).
                        TouchLastModified();
                    }
                }
            }

            Interlocked.Exchange(ref _lastReconciledUtcTicks, reconciliationStartedUtc.Ticks);
            progress?.Report(100);
            LogLanguageCacheUse(languageCacheAtStart);
            // A wake that found no item saved since the marker and changed nothing leaves the snapshot as it is: it
            // holds these entries already, and the next reconcile, starting from its older marker, reads the same
            // items it would from this pass's (none was saved in between). Anything unsaved, or an earlier save that
            // failed, still saves.
            if (!fromIdle || changed || changedIds.Count > 0 || _dirty || Volatile.Read(ref _collectionMembersDirty) != 0) SaveToDisk();
            // A collection's own save time does not move when only a member changes: queue
            // the collections of the members rebuilt, swept or repaired above. Members with no
            // entry of their own (in an excluded library) are not among the items read above:
            // check each against what its collections were built from, which also catches one
            // deleted or changed while nothing was listening.
            var entryless = _collectionMembers.Values.SelectMany(members => members)
                .Where(member => !_cache.ContainsKey(member.ToString("N").ToLowerInvariant()))
                .ToHashSet();
            foreach (var member in entryless)
            {
                try
                {
                    if (_libraryManager.GetItemById<BaseItem>(member) is { } item) RecordEntrylessMember(item);
                    else _collectionMemberChanges[member.ToString("N").ToLowerInvariant()] = true;
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[TagCache] Failed to check collection member {member}: {ex.Message}");
                    _collectionMemberChanges.TryAdd(member.ToString("N").ToLowerInvariant(), false);
                }
            }

            QueueCollectionsOfChangedMembers();

            _logger.Info($"[TagCache] Reconciliation complete: {changedIds.Count} changed items, {idsToRebuild.Count} entries checked");
        }

        /// <summary>
        /// Queue an item to be (re)built in the cache. Called by TagCacheMonitor on
        /// ItemAdded/ItemUpdated. This only records the id and arms a debounced
        /// background flush — it performs NO database query and NO media probe, so it
        /// is safe to call on Jellyfin's synchronous library-scan thread. The heavy
        /// BuildEntryForItem work happens off-thread in <see cref="FlushPending"/>,
        /// and a burst of events for the same id collapses to a single rebuild.
        /// </summary>
        public void EnqueueUpdate(Guid itemId)
        {
            if (itemId == Guid.Empty) return;
            _pending.Record(itemId, removed: false); // O(1) record-and-defer, safe on the scan thread
            ScheduleFlush();
        }

        /// <summary>
        /// Queue an item to be removed from the cache. Called by TagCacheMonitor on
        /// ItemRemoved. Like <see cref="EnqueueUpdate"/>, this does no work on the
        /// caller's thread beyond recording the id.
        /// </summary>
        public void EnqueueRemoval(Guid itemId)
        {
            if (itemId == Guid.Empty) return;
            _pending.Record(itemId, removed: true);
            ScheduleFlush();
        }

        /// <summary>
        /// Stamp the first-pending time (if unset) and arm the debounced background flush.
        /// </summary>
        private void ScheduleFlush()
        {
            Interlocked.CompareExchange(ref _firstPendingTicks, DateTime.UtcNow.Ticks, 0);
            ArmFlushTimer(ComputeFlushDelay());
        }

        /// <summary>
        /// Arm (or reset) the single flush timer to fire once after <paramref name="due"/>.
        /// </summary>
        private void ArmFlushTimer(TimeSpan due)
        {
            // Never resurrect a timer after Dispose: a concurrent FlushPending's finally
            // re-arm (or a late library event) could otherwise create a live Timer after
            // Dispose already nulled/disposed it, leaking a callback into a torn-down service.
            if (_disposed) return;

            var existing = _flushTimer;
            if (existing != null)
            {
                try
                {
                    existing.Change(due, Timeout.InfiniteTimeSpan);
                    return;
                }
                catch (ObjectDisposedException) { }
            }

            var old = Interlocked.Exchange(ref _flushTimer, new Timer(_ => FlushPending(), null, due, Timeout.InfiniteTimeSpan));
            old?.Dispose();

            // Close the check-then-create race with Dispose: if Dispose set _disposed after we
            // passed the guard above but our timer was already published, reclaim and dispose it
            // so we never leave a live callback on a torn-down service.
            if (_disposed)
            {
                var orphan = Interlocked.Exchange(ref _flushTimer, null);
                orphan?.Dispose();
            }
        }

        private TimeSpan ComputeFlushDelay() =>
            ComputeFlushDelay(Interlocked.Read(ref _firstPendingTicks), DateTime.UtcNow, FlushDebounce, FlushMaxWait);

        /// <summary>
        /// Debounced due-time with a hard cap: normally <paramref name="debounce"/> after the last
        /// change, but never later than <paramref name="maxWait"/> after the first pending change,
        /// so a continuous scan that keeps resetting the debounce still flushes periodically. Pure
        /// (clock passed in) so the cap math is unit-testable without wall-clock waits.
        /// </summary>
        internal static TimeSpan ComputeFlushDelay(long firstPendingTicks, DateTime nowUtc, TimeSpan debounce, TimeSpan maxWait)
        {
            if (firstPendingTicks == 0) return debounce;

            var elapsed = nowUtc - new DateTime(firstPendingTicks, DateTimeKind.Utc);
            var remainingCap = maxWait - elapsed;
            if (remainingCap <= TimeSpan.Zero) return TimeSpan.Zero;
            return remainingCap < debounce ? remainingCap : debounce;
        }

        /// <summary>
        /// Drain the pending set and apply each change on a background thread. Never
        /// runs on the scan thread. Non-reentrant: an overlapping timer tick re-arms
        /// instead of running a second concurrent flush.
        /// </summary>
        private void FlushPending()
        {
            // Non-reentrant: if a flush already owns the batch, retry after the debounce.
            // (Retry via ArmFlushTimer, NOT ScheduleFlush: once the first pending change is older
            // than FlushMaxWait, ScheduleFlush would compute a zero delay and busy-spin the timer
            // until the running flush exits.)
            if (Interlocked.Exchange(ref _flushing, 1) == 1)
            {
                ArmFlushTimer(FlushDebounce);
                return;
            }

            var retryLater = false;
            try
            {
                // A full build/reconcile (or a server-mode transition) owns the
                // cache: applying the batch now would write into a dictionary
                // about to be swapped away — after having been drained from
                // _pending. Defer instead; the queued ids apply to the NEW cache
                // once the lock is free. (Wait(0): never block the timer thread
                // for the duration of a large-library build.)
                // Warm the queued items' MDBList scores and logos once for the whole
                // batch BEFORE taking the rebuild lock: network waits never hold it.
                // (Skipped while a build owns the lock: the batch is deferred anyway.)
                var warmed = new HashSet<Guid>();
                var warmDemand = HasRebuildWarmDemand();
                if (warmDemand && ServerModeEnabled && !_idle && !_cacheReleased && _rebuildLock.CurrentCount > 0)
                {
                    warmed.UnionWith(_pending.Updates());
                    WarmForRebuild(warmed);
                }

                if (!_rebuildLock.Wait(0))
                {
                    // Restart the cap clock while deferring: the cap exists to stop
                    // a busy scan from starving flushes, but flushes CANNOT run
                    // while a rebuild owns the lock — leaving the stamp past the
                    // cap would make every library event fire a zero-delay timer
                    // tick for the whole build.
                    Interlocked.Exchange(ref _firstPendingTicks, DateTime.UtcNow.Ticks);
                    retryLater = true;
                    return;
                }

                try
                {
                    // Mode check UNDER the lock (transitions also hold it), so the
                    // observation can't race a concurrent release: applying a batch
                    // into a released cache would repopulate memory the admin just
                    // freed and mark it dirty for persistence. Discarding is safe —
                    // the re-enable transition reconciles by item save timestamps,
                    // which covers every id dropped here. Idle is the same: the
                    // wake reconciles by save timestamps too.
                    if (!ServerModeEnabled || _idle)
                    {
                        Interlocked.Exchange(ref _firstPendingTicks, 0);
                        KeepCollectionRebuilds(_pending.Drain());
                        return;
                    }

                    // Mode is ON but the cache is still the released placeholder:
                    // an enable catch-up is queued or between its load/reconcile
                    // steps. Applying now would seed a near-empty cache that the
                    // reconcile would then mistake for a live one. Keep the ids
                    // pending instead — they apply after the catch-up publishes.
                    if (_cacheReleased)
                    {
                        Interlocked.Exchange(ref _firstPendingTicks, DateTime.UtcNow.Ticks);
                        retryLater = true;
                        return;
                    }

                    Interlocked.Exchange(ref _firstPendingTicks, 0);
                    var batch = _pending.Drain();
                    if (warmDemand)
                    {
                        // Updates recorded since the warm above are not warmed here, under
                        // the lock: they go back to the queue for the next flush, which
                        // warms them outside it. Removals and warmed updates apply now.
                        var late = batch.Where(change => !change.Removed && !warmed.Contains(change.Id)).ToArray();
                        if (late.Length > 0)
                        {
                            // Record only where nothing newer arrived meanwhile (last write wins).
                            foreach (var change in late) _pending.Requeue(change.Id);
                            Interlocked.CompareExchange(ref _firstPendingTicks, DateTime.UtcNow.Ticks, 0);
                            batch = batch.Where(change => change.Removed || warmed.Contains(change.Id)).ToArray();
                        }
                    }

                    using (BeginInPlaceWrites())
                    {
                        var customTagsBefore = CaptureCustomTagsBefore(batch);
                        var changed = ApplyBatch(batch, RebuildWithBatchMemo(batch), RemoveEntry);
                        changed |= ApplyCustomTagFollowUps(batch, customTagsBefore);
                        changed |= RestampEntriesCountingNewEntries();
                        QueueCollectionsOfChangedMembers();
                        // Any library change may alter who can see an item (added,
                        // removed, moved, re-rated, re-tagged) even when its tag entry
                        // is unchanged: access sets computed before it are stale. Before
                        // TouchLastModified (as the daily reconcile and the due-status refresh
                        // also order it): a delta served under a stale set then returns a
                        // cursor older than this batch's stamps, so the next delta re-sends
                        // them under a fresh set and an access reconcile need not fall back
                        // to a full load (GetReconcileForUser).
                        InvalidateUserAccess();
                        if (changed)
                        {
                            TouchLastModified();
                            ScheduleDebouncedSave();
                        }
                        else if (Interlocked.Exchange(ref _collectionMembersDirty, 0) == 1)
                        {
                            // Only what the collections are built from changed: no delta, but save it.
                            ScheduleDebouncedSave();
                        }
                    }
                }
                finally
                {
                    _rebuildLock.Release();
                }
            }
            finally
            {
                Interlocked.Exchange(ref _flushing, 0);
                if (retryLater)
                {
                    // Fixed debounce, NOT ScheduleFlush: the cap window has often
                    // already elapsed here, and a zero-delay reschedule would
                    // busy-spin the timer for the whole build.
                    ArmFlushTimer(FlushDebounce);
                }
                else if (!_pending.IsEmpty)
                {
                    // Ids recorded while we were draining/applying: run again (cap-aware).
                    ScheduleFlush();
                }
            }
        }

        /// <summary>
        /// Apply a drained batch: removals -> <paramref name="remove"/>, updates -> <paramref name="rebuild"/>.
        /// A failing entry is logged and skipped, never aborting the rest of the batch. Returns true if any
        /// change modified the cache. The host lookups live behind the delegates so the dispatch, resilience
        /// and change-aggregation can be unit-tested without a live library.
        /// </summary>
        internal bool ApplyBatch(IReadOnlyList<(Guid Id, bool Removed)> batch, Func<Guid, bool> rebuild, Func<Guid, bool> remove)
        {
            var changed = false;
            foreach (var (id, removed) in batch)
            {
                try
                {
                    changed |= removed ? remove(id) : rebuild(id);
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[TagCache] Failed to apply pending change for {id}: {ex.Message}");
                }
            }

            return changed;
        }

        /// <summary>
        /// Rebuild callback for one drained batch. An episode change queues the
        /// episode, its Season and its Series together, so one memo per batch
        /// lets the second container reuse the episode streams the first read,
        /// and episodes outside the batch come from their live cache entries.
        /// </summary>
        private Func<Guid, bool> RebuildWithBatchMemo(IReadOnlyList<(Guid Id, bool Removed)> batch)
        {
            var episodeScans = new EpisodeScanMemo { Pending = batch.Select(change => change.Id).ToHashSet() };
            return id => RebuildEntry(id, episodeScans);
        }

        /// <summary>
        /// Library ids to scan: every library except TagCacheExcludedLibraryIds.
        /// Empty array (no exclusions configured) means no restriction.
        /// </summary>
        private Guid[] IncludedLibraryIds()
        {
            var excluded = ExcludedLibraryIds();
            if (excluded.Count == 0) return Array.Empty<Guid>();
            var included = _libraryManager.GetVirtualFolders()
                .Select(f => Guid.TryParse(f.ItemId, out var g) ? g : Guid.Empty)
                .Where(g => g != Guid.Empty && !excluded.Contains(g))
                .ToArray();
            // Everything excluded: a sentinel id matches nothing (an empty array would match all).
            return included.Length > 0 ? included : new[] { Guid.NewGuid() };
        }

        private static HashSet<Guid> ExcludedLibraryIds()
        {
            var cfg = JellyfinEnhanced.Instance?.Configuration;
            var set = new HashSet<Guid>();
            if (cfg?.TagCacheExcludeLibraries != true || string.IsNullOrWhiteSpace(cfg.TagCacheExcludedLibraryIds)) return set;
            var raw = cfg.TagCacheExcludedLibraryIds;
            foreach (var part in raw.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                if (Guid.TryParse(part, out var id)) set.Add(id);
            }
            return set;
        }

        private bool IsInExcludedLibrary(BaseItem item)
        {
            var excluded = ExcludedLibraryIds();
            if (excluded.Count == 0) return false;
            return _libraryManager.GetCollectionFolders(item).Any(f => excluded.Contains(f.Id));
        }

        /// <summary>
        /// Resolve an id to its live library item and (re)build its cache entry.
        /// Returns true if the cache was modified. Runs on the flush worker only.
        /// Network warms are the caller's, once per batch.
        /// <paramref name="episodeScans"/> is the caller's per-episode memo (see
        /// <see cref="BuildEntryForItem"/>), shared across one batch/reconcile.
        /// </summary>
        private bool RebuildEntry(Guid id, EpisodeScanMemo episodeScans)
        {
            var item = _libraryManager.GetItemById<BaseItem>(id);
            if (item == null) return false; // gone before we processed it; ItemRemoved cleans up

            var kind = item.GetBaseItemKind();
            if (!TaggableTypes.Contains(kind)) return false;
            // Through RemoveEntry: it advances the mutation epoch (shared response bytes)
            // and the version, the only way clients holding the entry learn it is gone.
            if (IsInExcludedLibrary(item))
            {
                // No entry of its own, but its collections still take its languages
                // (GetCollectionLanguages reads every member): record a real change only.
                if (kind is BaseItemKind.Movie or BaseItemKind.Series) RecordEntrylessMember(item);
                // Drops an entry it had before the exclusion; the item itself still exists, so
                // this is not the deleted-member path of RemoveEntry.
                return TryRemoveEntry(id.ToString("N").ToLowerInvariant(), out _);
            }

            // A season is queued alongside every episode add/update/removal. Repair
            // every cached sibling, including ones not otherwise in this batch.
            var siblingsChanged = item is MediaBrowser.Controller.Entities.TV.Season season
                && RefreshStatusSiblings(season.Id, episodeScans);
            // MDBList scores and logos were warmed for the whole batch by the caller
            // (WarmForRebuild, or the full build/reconcile warms before their loops).
            QueueScenesRefresh(new[] { item });
            var entry = BuildEntryForItem(item, episodeScans);
            if (entry == null) return siblingsChanged;

            // Before the no-op guard: tags can be missing while the entry is unchanged
            SyncAudioLanguageTags(item, kind, entry);

            var key = id.ToString("N").ToLowerInvariant();

            // No-op guard: Jellyfin raises ItemUpdated for every item a nightly
            // library scan (or chapter/trickplay task) re-saves, whether or not any
            // tag-relevant data changed. Reporting those rebuilds as changes made
            // every scan re-serialize the entire cache to disk every ~30s for the
            // scan's duration. Keeping the existing entry also preserves its
            // LastUpdated stamp, so delta requests (?since=) correctly skip it.
            if (_cache.TryGetValue(key, out var existing) && TagCacheEntry.ContentEquals(existing, entry))
            {
                return siblingsChanged;
            }

            // Raised before the store so no reader can see the entry under a
            // lower maximum (see _maxLastUpdated).
            RaiseMaxLastUpdated(entry.LastUpdated);
            StoreEntry(key, entry);
            // A series-only edit (scores, age rating) reaches the seasons and episodes that inherit it.
            if (kind == BaseItemKind.Series && existing != null && InheritedFactsChanged(existing, entry)) PatchInheritedFacts(item, existing.Genres, CancellationToken.None);
            return true;
        }

        /// <summary>
        /// Store an entry into the published dictionary in place and advance the
        /// mutation epoch (see <see cref="_mutationEpoch"/>). Every in-place
        /// store goes through here, inside an <see cref="InPlaceWriteScope"/>.
        /// </summary>
        private void StoreEntry(string key, TagCacheEntry entry)
        {
            // AddOrUpdate tells a new key from a replaced value, even when a removal races the store.
            var added = false;
            TagCacheEntry? previous = null;
            // The content stamp is set before the entry is published (a retried delegate sets it again for the
            // entry it actually replaces); a new key's content dates from the entry itself.
            _cache.AddOrUpdate(key, _ =>
            {
                added = true;
                previous = null;
                if (entry.ContentStamp != 0) entry.ContentStamp = 0;
                return entry;
            }, (_, old) =>
            {
                previous = old;
                entry.ContentStamp = ContentStampAfter(old, entry);
                return entry;
            });
            if (added)
            {
                Interlocked.Increment(ref _keySetEpoch);
                _firstStored.TryAdd(key, 0);
            }

            Interlocked.Increment(ref _mutationEpoch);
            // Its collections read its languages and its added date (their "Just Added").
            if (IsCollectionMemberType(entry.Type) && (previous == null || !SameLanguageFacts(previous, entry) || previous.DateCreated != entry.DateCreated)) _collectionMemberChanges.TryAdd(key, false);
        }

        /// <summary>
        /// Give a new stamp to every entry that counts a key stored for the first time since the last call (as its
        /// <see cref="TagCacheEntry.LatestEpisodeId"/>, or in its <see cref="TagCacheEntry.StatusEpisodeIds"/> or
        /// <see cref="TagCacheEntry.QualityEpisodeIds"/>), unless it is already stamped after the delta cursor.
        /// Access to an id without an entry is in no filter revision, so a user can gain such an id with no
        /// reconcile, and their copy of an entry counting it keeps the projection made while it was hidden. A
        /// rebuild with the same content keeps its stamp (the no-op guard in <see cref="RebuildEntry"/>), and the
        /// entry may not be rebuilt at all, so without this the delta that carries the id's first entry would not
        /// carry the entries counting it (see <see cref="GetReconcileForUser"/>). Called by the passes that can
        /// store new keys, before they drop the access sets and move the timestamp.
        /// </summary>
        /// <returns>Whether any entry was restamped.</returns>
        internal bool RestampEntriesCountingNewEntries()
        {
            if (_firstStored.IsEmpty) return false;
            var added = new HashSet<string>(StringComparer.Ordinal);
            foreach (var key in _firstStored.Keys)
            {
                if (_firstStored.TryRemove(key, out _)) added.Add(key);
            }

            // An entry stamped after the cursor reaches every client with its next delta anyway (this pass's own
            // rebuilds, typically: a new episode usually changes its season and series).
            var cursor = Interlocked.Read(ref _lastModified);
            // Source lists are shared (one StatusEpisodeIds array per season), so each distinct list is checked once.
            var counted = new Dictionary<string[], bool>();
            bool CountsAdded(string[]? ids)
            {
                if (ids == null) return false;
                if (!counted.TryGetValue(ids, out var hit))
                {
                    hit = Array.Exists(ids, added.Contains);
                    counted[ids] = hit;
                }

                return hit;
            }

            var restamp = new List<KeyValuePair<string, TagCacheEntry>>();
            foreach (var kvp in _cache)
            {
                var entry = kvp.Value;
                if (entry.LastUpdated > cursor) continue;
                if ((entry.LatestEpisodeId != null && added.Contains(entry.LatestEpisodeId)) || CountsAdded(entry.StatusEpisodeIds) || CountsAdded(entry.QualityEpisodeIds)) restamp.Add(kvp);
            }

            if (restamp.Count == 0) return false;
            using var writes = BeginInPlaceWrites();
            foreach (var (key, entry) in restamp)
            {
                var copy = entry.Clone();
                copy.LastUpdated = NextStamp();
                RaiseMaxLastUpdated(copy.LastUpdated);
                StoreEntry(key, copy);
            }

            return true;
        }

        /// <summary>
        /// Remove an entry from the published dictionary in place, advancing the
        /// mutation epoch when one was removed. Every in-place removal goes
        /// through here, inside an <see cref="InPlaceWriteScope"/>.
        /// </summary>
        private bool TryRemoveEntry(string key, out TagCacheEntry? removed)
        {
            if (!_cache.TryRemove(key, out removed)) return false;
            Interlocked.Increment(ref _keySetEpoch);
            RecordTombstone(key);
            Interlocked.Increment(ref _mutationEpoch);
            if (IsCollectionMemberType(removed?.Type)) _collectionMemberChanges[key] = true;
            else if (removed?.Type == nameof(BaseItemKind.BoxSet))
            {
                ForgetCollection(key);
                _collectionsAwaitingBuild.TryRemove(key, out _);
            }
            return true;
        }

        /// <summary>Whether entries of this type feed a BoxSet's language union (see <see cref="GetCollectionLanguages"/>).</summary>
        /// <param name="type">A cache entry's Type.</param>
        private static bool IsCollectionMemberType(string? type) =>
            type == nameof(BaseItemKind.Movie) || type == nameof(BaseItemKind.Series);

        /// <summary>Whether two entries carry the same facts a collection's language union reads.</summary>
        private static bool SameLanguageFacts(TagCacheEntry a, TagCacheEntry b) =>
            SameStrings(a.AudioLanguages, b.AudioLanguages)
            && SameStrings(a.SubtitleLanguages, b.SubtitleLanguages)
            && SameStrings(a.SdhSubtitleLanguages, b.SdhSubtitleLanguages);

        /// <summary>Ordinal sequence equality, a missing array counting as empty.</summary>
        private static bool SameStrings(string[]? a, string[]? b) =>
            ReferenceEquals(a, b) || (a ?? Array.Empty<string>()).SequenceEqual(b ?? Array.Empty<string>(), StringComparer.Ordinal);

        /// <summary>Ids of the BoxSets in the cache (collections in excluded libraries have no entry).</summary>
        private List<Guid> CachedCollectionIds()
        {
            var ids = new List<Guid>();
            foreach (var (key, entry) in _cache)
            {
                if (entry.Type == nameof(BaseItemKind.BoxSet) && Guid.TryParse(key, out var id)) ids.Add(id);
            }

            return ids;
        }

        /// <summary>
        /// Queue the cached collections built from a Movie or Series recorded in
        /// <see cref="_collectionMemberChanges"/>, so a collection's language union follows
        /// a member's file change or removal. Called after a batch has been applied, so the
        /// queued collections rebuild from their members' new entries in the next flush.
        /// </summary>
        private void QueueCollectionsOfChangedMembers()
        {
            foreach (var collectionId in TakeCollectionsOfChangedMembers() ?? new List<Guid>()) EnqueueUpdate(collectionId);
        }

        /// <summary>
        /// Drain <see cref="_collectionMemberChanges"/> and return the cached collections built
        /// from one of those members (see <see cref="_collectionMembers"/>), or null when none
        /// was recorded. A collection that can't be checked counts as one of them.
        /// </summary>
        private List<Guid>? TakeCollectionsOfChangedMembers()
        {
            if (_collectionMemberChanges.IsEmpty) return null;
            var members = new HashSet<Guid>();
            var anyRemoved = false;
            foreach (var key in _collectionMemberChanges.Keys)
            {
                // Removed one by one: a member recorded meanwhile stays for the next call.
                if (!_collectionMemberChanges.TryRemove(key, out var removed) || !Guid.TryParse(key, out var id)) continue;
                members.Add(id);
                anyRemoved |= removed;
            }

            if (members.Count == 0) return null;
            var found = new List<Guid>();
            foreach (var member in members)
            {
                if (!_memberCollections.TryGetValue(member, out var collections)) continue;
                foreach (var collectionKey in collections)
                {
                    if (_cache.TryGetValue(collectionKey, out var entry) && entry.Type == nameof(BaseItemKind.BoxSet)
                        && Guid.TryParse(collectionKey, out var collectionId) && !found.Contains(collectionId))
                    {
                        found.Add(collectionId);
                    }
                }
            }

            foreach (var collectionId in CachedCollectionIds())
            {
                if (_collectionMembers.ContainsKey(collectionId.ToString("N"))) continue;

                // Not built since its members were recorded: check its links.
                try
                {
                    if (_libraryManager.GetItemById<BaseItem>(collectionId) is Folder folder && LinksAny(folder, members, anyRemoved)) found.Add(collectionId);
                }
                catch (Exception ex)
                {
                    _logger.Warning($"[TagCache] Failed to check collection {collectionId} for changed members: {ex.Message}");
                    found.Add(collectionId);
                }
            }

            return found;
        }

        /// <summary>
        /// Whether a collection may link to any of <paramref name="members"/>. A link naming a
        /// member's id matches, including one whose item has been deleted. A link without an id
        /// is either by path, resolved here, or one Jellyfin could not resolve (it clears the id
        /// of a link whose item is gone), which may be a removed member when
        /// <paramref name="anyRemoved"/> is set.
        /// </summary>
        private static bool LinksAny(Folder folder, HashSet<Guid> members, bool anyRemoved)
        {
            var unresolved = false;
            foreach (var link in folder.LinkedChildren ?? Array.Empty<LinkedChild>())
            {
                if (link == null) continue;
                if (link.ItemId is { } id && id != Guid.Empty)
                {
                    if (members.Contains(id)) return true;
                }
                else
                {
                    unresolved = true;
                }
            }

            if (!unresolved) return false;
            return anyRemoved || folder.GetLinkedChildren().Any(child => child != null && members.Contains(child.Id));
        }

        /// <summary>
        /// Stamp the removal of <paramref name="key"/> for deltas (see <see cref="_tombstones"/>). Past
        /// <see cref="MaxTombstones"/> the log is dropped and the version changes, so every client reloads
        /// once instead of a delta silently missing a removal.
        /// </summary>
        private void RecordTombstone(string key)
        {
            var stamp = NextStamp();
            _tombstones[key] = stamp;
            RaiseMax(ref _maxTombstone, stamp);
            if (_tombstones.Count <= MaxTombstones) return;
            lock (_saveLock)
            {
                lock (_publishLock)
                {
                    if (_tombstones.Count <= MaxTombstones) return;
                    _tombstones.Clear();
                    Interlocked.Increment(ref _version);
                }
            }
        }

        /// <summary>Forget every removal and first store: the version changes with this swap, so clients reload anyway.</summary>
        private void ClearTombstones()
        {
            _tombstones.Clear();
            Interlocked.Exchange(ref _maxTombstone, 0);
            _firstStored.Clear();
        }

        /// <summary>
        /// Advance the delta cursor after a pass that changed or removed entries: the wall clock, or the newest removal
        /// or entry stamp when that is later, so a client at the returned cursor is not sent the same removals or entries
        /// again. Stamps handed out faster than one a millisecond run ahead of the clock (see <see cref="NextStamp"/>);
        /// the build publish and the disk load cover them the same way. The passes that call this hold _rebuildLock
        /// (all but the shutdown flush), so no other pass has raised the newest stamp for an entry it has not stored yet.
        /// </summary>
        internal void TouchLastModified() => Interlocked.Exchange(ref _lastModified, Math.Max(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            Math.Max(Interlocked.Read(ref _maxTombstone), Interlocked.Read(ref _maxLastUpdated))));

        /// <summary>
        /// Keys removed after <paramref name="since"/>, except those stored again since their removal
        /// (an item that left and came back is an update, not a removal).
        /// </summary>
        private string[] RemovedSince(long since, ConcurrentDictionary<string, TagCacheEntry> cache)
        {
            if (Interlocked.Read(ref _maxTombstone) <= since) return Array.Empty<string>();
            List<string>? removed = null;
            foreach (var (key, stamp) in _tombstones)
            {
                if (stamp <= since) continue;
                if (cache.TryGetValue(key, out var current) && current.LastUpdated >= stamp) continue;
                (removed ??= new List<string>()).Add(key);
            }
            return removed?.ToArray() ?? Array.Empty<string>();
        }

        /// <summary>Lock-free max update.</summary>
        private static void RaiseMax(ref long field, long value)
        {
            var current = Interlocked.Read(ref field);
            while (value > current)
            {
                var seen = Interlocked.CompareExchange(ref field, value, current);
                if (seen == current) return;
                current = seen;
            }
        }

        // The last LastUpdated stamp handed out (see NextStamp).
        private long _lastStamp;

        // Facet patches (see TagCacheFacetPatch): every stamp this process issues after the last disk load is
        // above it, and every version loaded or issued before that load is below it. A loaded entry's content
        // stamp vouches for exactly its own version (a version newer than the snapshot may have been lost with
        // an unsaved change), so a browser's copy of it qualifies as a patch base only at that exact stamp or at
        // a stamp from this process. Set by each load, under _publishLock (see CaptureGeneration).
        private long _facetFloor;

        /// <summary>
        /// An entry's effective <see cref="TagCacheEntry.ContentStamp"/>: since when every field but its facets
        /// has been what it is (its own <see cref="TagCacheEntry.LastUpdated"/> when nothing older is known).
        /// </summary>
        internal static long EffectiveContentStamp(TagCacheEntry entry) => entry.ContentStamp != 0 ? entry.ContentStamp : entry.LastUpdated;

        /// <summary>
        /// The <see cref="TagCacheEntry.ContentStamp"/> for <paramref name="entry"/> replacing
        /// <paramref name="old"/> under the same key: the old entry's when only facets changed, else 0 (its own stamp).
        /// </summary>
        private static long ContentStampAfter(TagCacheEntry old, TagCacheEntry entry)
        {
            if (ReferenceEquals(old, entry)) return entry.ContentStamp;
            var kept = EffectiveContentStamp(old);
            return kept <= entry.LastUpdated && TagCacheEntry.NonFacetEquals(old, entry) ? kept : 0;
        }

        /// <summary>
        /// A LastUpdated stamp later than every stamp already handed out or published and than the delta cursor: the
        /// wall-clock millisecond, or one past the newest when that is not later. Delta reads return entries strictly
        /// after the client's cursor, so two publications in the same millisecond must not share a stamp, and a stamp
        /// must not equal a cursor a pass set to the clock in the same millisecond (or one restored from disk while
        /// the clock is behind it), or the entry would never reach a browser holding that cursor.
        /// </summary>
        internal long NextStamp()
        {
            var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            while (true)
            {
                var last = Interlocked.Read(ref _lastStamp);
                var next = Math.Max(now, Math.Max(Math.Max(last, Interlocked.Read(ref _maxLastUpdated)), Interlocked.Read(ref _lastModified)) + 1);
                if (Interlocked.CompareExchange(ref _lastStamp, next, last) == last) return next;
            }
        }

        /// <summary>Lock-free max update of <see cref="_maxLastUpdated"/>.</summary>
        private void RaiseMaxLastUpdated(long lastUpdated)
        {
            var current = Interlocked.Read(ref _maxLastUpdated);
            while (lastUpdated > current)
            {
                var seen = Interlocked.CompareExchange(ref _maxLastUpdated, lastUpdated, current);
                if (seen == current) return;
                current = seen;
            }
        }

        private static long MaxLastUpdated(IEnumerable<KeyValuePair<string, TagCacheEntry>> entries)
        {
            long max = 0;
            foreach (var kvp in entries)
            {
                if (kvp.Value.LastUpdated > max) max = kvp.Value.LastUpdated;
            }

            return max;
        }

        /// <summary>
        /// Marks the start of a pass that mutates the published dictionary in
        /// place; dispose the returned scope when its mutations AND the
        /// version/timestamp bump that follows them are done (see
        /// <see cref="_inPlaceWriters"/>), on every exit path.
        /// </summary>
        private InPlaceWriteScope BeginInPlaceWrites()
        {
            Interlocked.Increment(ref _inPlaceWriters);
            return new InPlaceWriteScope(this, Interlocked.Read(ref _mutationEpoch));
        }

        /// <summary>
        /// One in-place write pass (see <see cref="BeginInPlaceWrites"/>). On
        /// dispose — normal exit, exception or cancellation alike — it advances
        /// the mutation epoch once more if the epoch moved while it was open
        /// (i.e. any entry was stored or removed: a change may have happened),
        /// BEFORE it stops counting as a writer, so a reader can never see the
        /// writer gone with the epoch it started from (see IsUnchangedSince).
        /// A pass that changed nothing leaves the epoch alone, so the shared
        /// per-state results stay usable across a flush of no-op re-saves.
        /// </summary>
        private sealed class InPlaceWriteScope : IDisposable
        {
            private readonly TagCacheService _owner;
            private readonly long _epochAtStart;
            private int _disposed;

            public InPlaceWriteScope(TagCacheService owner, long epochAtStart)
            {
                _owner = owner;
                _epochAtStart = epochAtStart;
            }

            public void Dispose()
            {
                if (Interlocked.Exchange(ref _disposed, 1) != 0) return;

                if (Interlocked.Read(ref _owner._mutationEpoch) != _epochAtStart)
                {
                    Interlocked.Increment(ref _owner._mutationEpoch);
                }

                Interlocked.Decrement(ref _owner._inPlaceWriters);
            }
        }

        /// <summary>
        /// Syncs a movie's or series' audio-language tags with its freshly built entry.
        /// Runs on the flush worker. The tag write raises ItemUpdated, which queues one
        /// more rebuild that makes no change.
        /// </summary>
        private void SyncAudioLanguageTags(BaseItem item, BaseItemKind kind, TagCacheEntry entry)
        {
            if (kind != BaseItemKind.Movie && kind != BaseItemKind.Series) return;

            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config == null || !config.AudioLanguageTagSyncEnabled) return;

            try
            {
                var updated = AudioLanguageTagHelper.BuildUpdatedTags(
                    item.Tags, entry.AudioLanguages, AudioLanguageTagHelper.GetPrefix(config), _localization);
                if (updated == null) return;

                item.Tags = updated;
                item.UpdateToRepositoryAsync(ItemUpdateType.MetadataEdit, CancellationToken.None).GetAwaiter().GetResult();
                _logger.Info($"[TagCache] Updated audio language tags for '{item.Name}'");
            }
            catch (Exception ex)
            {
                _logger.Warning($"[TagCache] Failed to update audio language tags for '{item.Name}': {ex.Message}");
            }
        }

        /// <summary>Store one entry in place, as the change flush does for a rebuilt item (tests).</summary>
        /// <param name="id">The item id.</param>
        /// <param name="entry">Its entry.</param>
        internal void PutEntry(Guid id, TagCacheEntry entry)
        {
            using var scope = BeginInPlaceWrites();
            RaiseMaxLastUpdated(entry.LastUpdated);
            StoreEntry(id.ToString("N").ToLowerInvariant(), entry);
        }

        /// <summary>How many sorted key indexes paged full loads have built (see <see cref="SortedKeys"/>).</summary>
        internal long SortedKeyBuilds => Interlocked.Read(ref _sortedKeyBuilds);

        /// <summary>
        /// <paramref name="cache"/>'s keys, ordinally sorted: the shared index while the key set it was read from
        /// is still the published one, else a fresh read (kept for the next request when no key was added or
        /// removed while it was read). A key added after the index was read makes the next request read it again;
        /// one removed meanwhile is simply not found when its page reads it.
        /// </summary>
        private string[] SortedKeys(ConcurrentDictionary<string, TagCacheEntry> cache)
        {
            var keySet = Interlocked.Read(ref _keySetEpoch);
            var shared = _sortedKeys;
            if (shared != null && ReferenceEquals(shared.Cache, cache) && shared.KeySet == keySet) return shared.Keys;
            var keys = cache.Keys.ToArray();
            Array.Sort(keys, StringComparer.Ordinal);
            Interlocked.Increment(ref _sortedKeyBuilds);
            if (Interlocked.Read(ref _keySetEpoch) == keySet && ReferenceEquals(_cache, cache)) _sortedKeys = new SortedKeySnapshot(cache, keySet, keys);
            return keys;
        }

        /// <summary>The index of the first key in <paramref name="keys"/> that sorts (ordinally) after <paramref name="after"/>.</summary>
        private static int FirstAfter(string[] keys, string? after)
        {
            if (after == null) return 0;
            int low = 0, high = keys.Length;
            while (low < high)
            {
                var mid = low + ((high - low) / 2);
                if (string.CompareOrdinal(keys[mid], after) <= 0) low = mid + 1; else high = mid;
            }

            return low;
        }

        internal bool RemoveEntry(Guid id)
        {
            var key = id.ToString("N").ToLowerInvariant();
            // The removal reaches clients as a delta (TryRemoveEntry stamps it); the version stays.
            if (TryRemoveEntry(key, out _)) return true;
            // No entry of its own (a member in an excluded library), but a collection is built from it.
            if (IsCollectionMember(id)) _collectionMemberChanges[key] = true;
            return false;
        }

        /// <summary>Whether a cached collection's languages were built from <paramref name="id"/>.</summary>
        private bool IsCollectionMember(Guid id) =>
            _memberCollections.TryGetValue(id, out var collections) && collections.Length > 0;

        /// <summary>
        /// Set what a collection was built from, keeping <see cref="_memberCollections"/> in step.
        /// Returns whether the members differ from those recorded before.
        /// </summary>
        private bool SetCollectionMembers(string collectionKey, Guid[] members)
        {
            lock (_collectionIndexLock)
            {
                var before = _collectionMembers.TryGetValue(collectionKey, out var previous) ? previous : null;
                if (before != null && before.SequenceEqual(members)) return false;
                foreach (var member in before ?? Array.Empty<Guid>())
                {
                    if (Array.IndexOf(members, member) < 0) UnlinkMember(member, collectionKey);
                }

                foreach (var member in members)
                {
                    var current = _memberCollections.TryGetValue(member, out var keys) ? keys : Array.Empty<string>();
                    if (Array.IndexOf(current, collectionKey) < 0) _memberCollections[member] = [.. current, collectionKey];
                }

                _collectionMembers[collectionKey] = members;
                return true;
            }
        }

        /// <summary>Remove one collection from a member's reverse-index entry. Under _collectionIndexLock.</summary>
        private void UnlinkMember(Guid member, string collectionKey)
        {
            if (!_memberCollections.TryGetValue(member, out var keys) || Array.IndexOf(keys, collectionKey) < 0) return;
            var rest = Array.FindAll(keys, key => key != collectionKey);
            if (rest.Length == 0) _memberCollections.TryRemove(member, out _);
            else _memberCollections[member] = rest;
        }

        /// <summary>Drop a collection from the member index (it was removed from the cache).</summary>
        private void ForgetCollection(string collectionKey)
        {
            lock (_collectionIndexLock)
            {
                if (_collectionMembers.TryRemove(collectionKey, out var members))
                {
                    foreach (var member in members) UnlinkMember(member, collectionKey);
                }

                _collectionEntrylessLanguages.TryRemove(collectionKey, out _);
            }
        }

        /// <summary>
        /// Queued work discarded while the cache is off: a queued collection rebuild has no
        /// save time of its own for the re-enable reconcile to find, so its members are
        /// recorded again (<see cref="_collectionMemberChanges"/> outlives the release, and
        /// the reconcile queues their collections).
        /// </summary>
        private void KeepCollectionRebuilds(IReadOnlyList<(Guid Id, bool Removed)> discarded)
        {
            foreach (var (id, removed) in discarded)
            {
                if (removed || !_collectionMembers.TryGetValue(id.ToString("N").ToLowerInvariant(), out var members)) continue;
                foreach (var member in members) _collectionMemberChanges.TryAdd(member.ToString("N").ToLowerInvariant(), false);
            }
        }

        /// <summary>
        /// Get cache entries filtered by a user's library access, together with
        /// the version and timestamp belonging to the SAME cache generation.
        /// User access IDs are cached for 60 seconds to avoid expensive DB queries.
        /// Optionally returns only entries modified after a given timestamp, plus
        /// any older entry <paramref name="alsoInclude"/> asks for (the controller
        /// uses it to carry the caller's Spoiler-Guarded entries with every delta,
        /// since what those serve depends on the user's played state, not on
        /// <see cref="TagCacheEntry.LastUpdated"/>). Both come from the one
        /// generation capture, so a delta never mixes two cache generations.
        /// The out values must come from the same _publishLock-guarded capture as
        /// the dictionary reference: pairing a freshly published cache with the
        /// previous generation's version/timestamp would let a client store a
        /// pre-first-publish timestamp of 0 (which disables its delta refresh)
        /// or a version the next poll can't detect a rebuild against.
        /// </summary>
        public Dictionary<string, TagCacheEntry> GetCacheForUser(JUser user, out long version, out long timestamp, long? since = null, Func<string, TagCacheEntry, bool>? alsoInclude = null)
            => GetCacheForUser(user, out version, out timestamp, out _, since, alsoInclude);

        /// <summary>
        /// As <see cref="GetCacheForUser(JUser, out long, out long, long?, Func{string, TagCacheEntry, bool}?)"/>,
        /// also returning <paramref name="accessRevision"/>: a fingerprint of the
        /// cache entries this user can NOT see, computed from the very access set
        /// used to filter the result. It changes whenever an entry stops being
        /// visible to the user (library access, parental limits or tags changed
        /// on the user or on the item), which a filtered delta cannot express,
        /// and not when visible items are added.
        /// </summary>
        public Dictionary<string, TagCacheEntry> GetCacheForUser(JUser user, out long version, out long timestamp, out string accessRevision, long? since = null, Func<string, TagCacheEntry, bool>? alsoInclude = null)
            => GetCacheForUserCore(user, out version, out timestamp, out accessRevision, out _, out _, since, alsoInclude);

        /// <summary>
        /// As <see cref="GetCacheForUser(JUser, out long, out long, out string, long?, Func{string, TagCacheEntry, bool}?)"/>,
        /// also returning, for a delta, the keys removed after <paramref name="since"/> (empty for a full load).
        /// They are ids only, sent to every user whatever their access: a removed item has no facts left to hide.
        /// </summary>
        public Dictionary<string, TagCacheEntry> GetCacheForUser(JUser user, out long version, out long timestamp, out string accessRevision, out string[] removed, long? since, Func<string, TagCacheEntry, bool>? alsoInclude)
            => GetCacheForUserCore(user, out version, out timestamp, out accessRevision, out _, out removed, since, alsoInclude);

        /// <summary>
        /// As <see cref="GetCacheForUser(JUser, out long, out long, out string, out string[], long?, Func{string, TagCacheEntry, bool}?)"/>,
        /// also naming in <paramref name="facetOnly"/> the returned delta entries a facet patch can carry
        /// (<see cref="FacetPatchable"/>, and not picked by <paramref name="alsoInclude"/>),
        /// with their effective content stamps and the generation's floor, from the same walk.
        /// </summary>
        public Dictionary<string, TagCacheEntry> GetCacheForUser(JUser user, out long version, out long timestamp, out string accessRevision, out string[] removed, long? since, Func<string, TagCacheEntry, bool>? alsoInclude, TagCacheFacetCandidates? facetOnly)
            => GetCacheForUserCore(user, out version, out timestamp, out accessRevision, out _, out removed, since, alsoInclude, facetOnly: facetOnly);

        /// <summary>
        /// A whole-cache <see cref="GetCacheForUser(JUser, out long, out long, out string, long?, Func{string, TagCacheEntry, bool}?)"/>
        /// (no delta, no riders) whose serialized form may be shared:
        /// <paramref name="shareKey"/> is set only when the walk saw one
        /// unchanged cache state from capture to finish (see
        /// <see cref="IsUnchangedSince"/>), and is what
        /// <see cref="StoreSerializedItems"/> files the bytes under. Null means
        /// the result is still right for this request but may mix two states,
        /// so it must not be shared.
        /// </summary>
        public Dictionary<string, TagCacheEntry> GetShareableCacheForUser(JUser user, out long version, out long timestamp, out string accessRevision, out SerializedItemsKey? shareKey)
            => GetShareableCacheForUser(user, false, out version, out timestamp, out accessRevision, out shareKey);

        /// <summary>
        /// <see cref="GetShareableCacheForUser(JUser, out long, out long, out string, out SerializedItemsKey?)"/>
        /// whose <paramref name="shareKey"/> files the bytes as the given form:
        /// the caller serializes the result as the lean form (TagCacheLeanWire)
        /// when <paramref name="lean"/> is set.
        /// </summary>
        public Dictionary<string, TagCacheEntry> GetShareableCacheForUser(JUser user, bool lean, out long version, out long timestamp, out string accessRevision, out SerializedItemsKey? shareKey)
            => GetCacheForUserCore(user, out version, out timestamp, out accessRevision, out shareKey, out _, null, null, lean);

        private Dictionary<string, TagCacheEntry> GetCacheForUserCore(JUser user, out long version, out long timestamp, out string accessRevision, out SerializedItemsKey? shareKey, out string[] removed, long? since, Func<string, TagCacheEntry, bool>? alsoInclude, bool lean = false, TagCacheFacetCandidates? facetOnly = null)
        {
            accessRevision = "none";
            shareKey = null;
            removed = Array.Empty<string>();
            var generation = CaptureGeneration(out var live);
            version = generation.Version;
            timestamp = generation.Timestamp;
            if (facetOnly != null) facetOnly.Floor = generation.FacetFloor;
            if (!live)
            {
                return new Dictionary<string, TagCacheEntry>();
            }

            var access = ResolveUserAccess(user);
            var accessibleSet = access.Ids;

            // A delta whose cursor is at or past the newest stamp in this
            // generation, with no guarded riders to pick out, would walk every
            // entry to return none of them; its accessRevision is the one the
            // last walk with this access set produced for this exact cache
            // state (the digest depends only on which keys the set excludes).
            // Every navigation sends such a delta, so this is the common case.
            if (since.HasValue && alsoInclude == null && since.Value >= generation.MaxLastUpdated
                && since.Value >= Interlocked.Read(ref _maxTombstone)
                && TryGetAccessDigest(access, generation, out var memoizedRevision))
            {
                accessRevision = memoizedRevision + CollectionAccessSuffix(accessibleSet) + LeavingAccessSuffix(accessibleSet);
                return new Dictionary<string, TagCacheEntry>();
            }

            var result = new Dictionary<string, TagCacheEntry>();
            // Order-independent digest of the excluded keys (sum of a stable
            // 64-bit hash per key, plus the count), so no sort or list is needed.
            ulong excludedSum = 0;
            var excludedCount = 0;
            Interlocked.Increment(ref _accessDigestWalks);
            foreach (var kvp in generation.Cache)
            {
                if (!accessibleSet.Contains(kvp.Key))
                {
                    excludedSum = unchecked(excludedSum + StableKeyHash(kvp.Key));
                    excludedCount++;
                    continue;
                }
                if (since.HasValue && kvp.Value.LastUpdated <= since.Value
                    && (alsoInclude == null || !alsoInclude(kvp.Key, kvp.Value)))
                {
                    continue;
                }

                result[kvp.Key] = ProjectForUser(kvp.Key, kvp.Value, accessibleSet, generation.Cache);
                if (facetOnly != null && since.HasValue && FacetPatchable(kvp.Value, since.Value)
                    && (alsoInclude == null || !alsoInclude(kvp.Key, kvp.Value)))
                {
                    facetOnly.ContentStamps[kvp.Key] = EffectiveContentStamp(kvp.Value);
                }
            }

            if (since.HasValue) removed = RemovedSince(since.Value, generation.Cache);
            var keyRevision = FormatAccessRevision(excludedCount, excludedSum);
            // The collection matches' access is part of the revision (not of the memo,
            // which covers the cache keys only).
            accessRevision = keyRevision + CollectionAccessSuffix(accessibleSet) + LeavingAccessSuffix(accessibleSet);
            // Only a walk that saw one unchanged state leaves results for other
            // requests: its digest as the memo and, for a whole-cache walk, its
            // result as shareable.
            if (StoreAccessDigest(access, generation, keyRevision) && !since.HasValue && alsoInclude == null)
            {
                shareKey = new SerializedItemsKey(generation.Version, generation.Timestamp, generation.Epoch, accessRevision, lean);
            }

            return result;
        }

        /// <summary>
        /// Whether what one user receives for <paramref name="entry"/> depends on their access set beyond the
        /// entry's own visibility: Series/Season facts drawn from episodes (quality and languages, the latest
        /// episode, the Status facts), an Episode's Status facts drawn from its season, a BoxSet's newest member,
        /// and matches made by a collection (Custom Tags, Leaving). Such an entry's projection changes with
        /// access while its LastUpdated stays; <see cref="GetReconcileForUser"/> decides which of them a delta
        /// answering a caller whose access revision differs must re-send.
        /// </summary>
        public static bool ProjectsAccess(TagCacheEntry entry)
            => entry.QualityEpisodeIds != null
                || entry.LatestEpisodeId != null
                || entry.StatusEpisodeIds != null
                || HasCollectionFacts(entry);

        /// <summary>Whether <paramref name="entry"/> carries a fact made by a collection (a collection Custom Tag or Leaving collections).</summary>
        private static bool HasCollectionFacts(TagCacheEntry entry)
            => entry.Leaving?.Collections != null
                || (entry.CustomTags is { } tags && Array.Exists(tags, Configuration.CustomTagRuleSet.IsCollectionId));

        /// <summary>
        /// Whether a delta since <paramref name="since"/> may carry <paramref name="entry"/> (the published entry)
        /// as a facet patch: it changed after the cursor, every field but its facets is as it was at the cursor,
        /// and what a user receives for the fields a patch does not carry is the entry's own value. Not a series'
        /// or season's quality (it reads the episodes' entries, which can change without restamping it), nor a
        /// collection-made Custom Tag (it reads collection membership): those go whole, freshly projected, as
        /// before. Its latest-episode and Status facts depend on whether their source episodes are visible, which
        /// the filter revision does not pin for a source without a cache entry, so the patch carries them as the
        /// user receives them now (<see cref="TagCacheFacetPatch"/>). The caller also leaves out Spoiler-Guarded
        /// entries.
        /// </summary>
        /// <param name="entry">The published entry.</param>
        /// <param name="since">The delta cursor.</param>
        internal static bool FacetPatchable(TagCacheEntry entry, long since)
            => entry.LastUpdated > since
                && EffectiveContentStamp(entry) <= since
                && entry.QualityEpisodeIds == null
                && !(entry.CustomTags is { } tags && Array.Exists(tags, Configuration.CustomTagRuleSet.IsCollectionId));

        /// <summary>
        /// The delta for a caller whose copy was made under another access revision (the tag-cache route's access
        /// reconcile): the entries a <paramref name="since"/> delta carries (changed after the cursor, or asked for
        /// by <paramref name="alsoInclude"/>: the caller's Spoiler-Guarded entries), plus every visible entry whose
        /// copy may be out of date, all from one generation capture and projected as a full load projects them.
        /// The copy was projected under an access set the server no longer knows (only its digest), so an entry
        /// whose facts depend on access (<see cref="ProjectsAccess"/>) is re-sent when:
        /// <list type="bullet">
        /// <item>it has a collection-made fact (the collections' access is in the revision only as a digest);</item>
        /// <item>a source it draws facts from (<see cref="TagCacheEntry.LatestEpisodeId"/>,
        /// <see cref="TagCacheEntry.StatusEpisodeIds"/>, <see cref="TagCacheEntry.QualityEpisodeIds"/>) is not visible
        /// to the user now or has no entry: its projection depends on this access set, or on access to an id the
        /// revision does not cover;</item>
        /// <item>a source it draws facts from is re-sent by this delta, and so on (the closure): a re-sent entry may be
        /// newly visible, which the client would otherwise see as an id missing from its copy.</item>
        /// </list>
        /// Any other visible entry draws facts only from visible, cached entries this delta does not carry, so its
        /// projection is the shared entry. A copy of it made while one of those sources was hidden and cached lacks
        /// that source, which <paramref name="visible"/> names. That is a grant of an existing, unchanged item: the
        /// client then asks again with <paramref name="everyProjected"/>, which carries every visible entry that
        /// depends on access (the rule every reconcile used before), so a granted episode, season, series or
        /// collection is still reconciled in place, and only a grant that leaves the copy short after that (a
        /// movie) needs a full load (tags/tag-pipeline.js). A copy made while a source was hidden and had no entry
        /// is covered by the writers: an entry counting an id that then gets its first entry is restamped with it
        /// (<see cref="RestampEntriesCountingNewEntries"/>), so the delta that carries the new entry carries the
        /// entries counting it too, whatever kind of delta that is; before that, a source without an entry never
        /// settles an entry. A delta served while a stale access set hid a source just stored returns a cursor older
        /// than its stamp, because the writers that apply library changes drop the access sets before they move the
        /// timestamp, so the next delta re-sends it with its dependants instead of the client loading in full (in the
        /// other order the copy still ends right, through that full load). Typically, when an item the user
        /// cannot see is added or removed, this is only what changed since the cursor; the old rule re-sent every
        /// series, season and numbered episode the user can see.
        /// </summary>
        /// <param name="user">The caller (or the user an administrator reads for).</param>
        /// <param name="since">The caller's cursor.</param>
        /// <param name="alsoInclude">Older entries to carry anyway (the guarded rider), or null.</param>
        /// <param name="everyProjected">Carry every visible entry whose facts depend on access (<see cref="ProjectsAccess"/>), not only those whose copy may be out of date: asked for by a client whose copy lacks a visible id.</param>
        /// <param name="version">The generation's version.</param>
        /// <param name="timestamp">The generation's timestamp.</param>
        /// <param name="accessRevision">The user's access revision for this generation, as <see cref="GetCacheForUser(JUser, out long, out long, out string, long?, Func{string, TagCacheEntry, bool}?)"/> computes it.</param>
        /// <param name="removed">The keys removed after <paramref name="since"/>.</param>
        /// <param name="visible">Every key the user can see in this generation, ordinally sorted, from the same access set as the entries and the revision (see <see cref="VisibleKeysOf"/>); null when the cache is not live.</param>
        /// <returns>The entries to send, projected for <paramref name="user"/>.</returns>
        public Dictionary<string, TagCacheEntry> GetReconcileForUser(JUser user, long since, Func<string, TagCacheEntry, bool>? alsoInclude, bool everyProjected, out long version, out long timestamp, out string accessRevision, out string[] removed, out string[]? visible)
        {
            accessRevision = "none";
            removed = Array.Empty<string>();
            visible = null;
            var generation = CaptureGeneration(out var live);
            version = generation.Version;
            timestamp = generation.Timestamp;
            if (!live)
            {
                return new Dictionary<string, TagCacheEntry>();
            }

            var access = ResolveUserAccess(user);
            var accessibleSet = access.Ids;
            var cache = generation.Cache;
            // A source settles an entry when the user can see it and it has an entry. Source lists are shared (one
            // StatusEpisodeIds array per season), so each distinct list is checked once.
            var settledLists = new Dictionary<string[], bool>();
            bool Settled(string id) => accessibleSet.Contains(id) && cache.ContainsKey(id);
            bool AllSettled(string[]? ids)
            {
                if (ids == null) return true;
                if (!settledLists.TryGetValue(ids, out var all))
                {
                    all = Array.TrueForAll(ids, Settled);
                    settledLists[ids] = all;
                }

                return all;
            }

            // One walk: the entries to send, and the visible entries with settled sources, which only the closure
            // below can add.
            var send = new List<KeyValuePair<string, TagCacheEntry>>();
            var linked = new List<KeyValuePair<string, TagCacheEntry>>();
            foreach (var kvp in cache)
            {
                if (!accessibleSet.Contains(kvp.Key)) continue;

                var entry = kvp.Value;
                var projects = ProjectsAccess(entry);
                if (entry.LastUpdated > since
                    || (alsoInclude != null && alsoInclude(kvp.Key, entry))
                    || (projects && (everyProjected
                        || HasCollectionFacts(entry)
                        || (entry.LatestEpisodeId != null && !Settled(entry.LatestEpisodeId))
                        || !AllSettled(entry.StatusEpisodeIds)
                        || !AllSettled(entry.QualityEpisodeIds))))
                {
                    send.Add(kvp);
                }
                else if (projects)
                {
                    linked.Add(kvp);
                }
            }

            // The closure, a layer at a time: an entry drawing facts from one added in the previous layer joins the
            // next (an episode's season siblings, its season and series, then a collection whose newest member is
            // that series).
            var frontier = new HashSet<string>(send.Select(kvp => kvp.Key), StringComparer.Ordinal);
            while (frontier.Count > 0 && linked.Count > 0)
            {
                var layer = frontier;
                var hitLists = new Dictionary<string[], bool>();
                bool AnyIn(string[]? ids)
                {
                    if (ids == null) return false;
                    if (!hitLists.TryGetValue(ids, out var hit))
                    {
                        hit = Array.Exists(ids, layer.Contains);
                        hitLists[ids] = hit;
                    }

                    return hit;
                }

                var next = new HashSet<string>(StringComparer.Ordinal);
                linked.RemoveAll(kvp =>
                {
                    var entry = kvp.Value;
                    if (!((entry.LatestEpisodeId != null && layer.Contains(entry.LatestEpisodeId)) || AnyIn(entry.StatusEpisodeIds) || AnyIn(entry.QualityEpisodeIds))) return false;
                    send.Add(kvp);
                    next.Add(kvp.Key);
                    return true;
                });
                frontier = next;
            }

            var result = new Dictionary<string, TagCacheEntry>(send.Count);
            foreach (var kvp in send)
            {
                result[kvp.Key] = ProjectForUser(kvp.Key, kvp.Value, accessibleSet, cache);
            }

            removed = RemovedSince(since, cache);
            // The excluded-key digest every other walk serves for this set and state (usually memoised by the
            // controller's first walk), so a reconcile never serves a revision a plain delta would not.
            accessRevision = ResolveAccessDigest(access, generation) + CollectionAccessSuffix(accessibleSet) + LeavingAccessSuffix(accessibleSet);
            // Under the same set: a set resolved again later (access changed meanwhile) could name an id this delta
            // was not chosen for, and the client would accept a copy no later reconcile repairs.
            visible = VisibleKeysOf(accessibleSet, cache);
            return result;
        }

        /// <summary>
        /// One entry as a user with <paramref name="accessibleSet"/> may see it (every per-user projection, in order).
        /// No projection changes Type or SeriesId: a paged full load reads its guarded keys from the stored entries
        /// (<see cref="GetAccessibleKeysWhere"/>).
        /// </summary>
        private TagCacheEntry ProjectForUser(string key, TagCacheEntry entry, HashSet<string> accessibleSet, IReadOnlyDictionary<string, TagCacheEntry> cache)
        {
            var visible = WithVisibleLeaving(WithVisibleCustomTags(entry, Guid.TryParse(key, out var itemId) ? itemId : Guid.Empty, accessibleSet), accessibleSet);
            return ApplySourceRatingAvailability(FilterQuality(WithoutHiddenLatestEpisode(visible, accessibleSet), accessibleSet, cache));
        }

        /// <summary>
        /// One page of a full load: the entries <paramref name="user"/> may see whose keys sort (ordinally) after
        /// <paramref name="after"/>, at most <paramref name="limit"/> of them, projected as in
        /// <see cref="GetCacheForUser(JUser, out long, out long, out string, long?, Func{string, TagCacheEntry, bool}?)"/>,
        /// with the version, timestamp and access revision of the same generation. <paramref name="next"/> is the
        /// last key of the page while more follow, else null. A client pages through one generation (same version
        /// and filter on every page) and then asks for a delta since the first page's timestamp, which carries any
        /// entry changed or removed while it paged; no single response holds the whole library.
        /// </summary>
        public Dictionary<string, TagCacheEntry> GetCachePageForUser(JUser user, string? after, int limit, out long version, out long timestamp, out string accessRevision, out string? next)
        {
            accessRevision = "none";
            next = null;
            var generation = CaptureGeneration(out var live);
            version = generation.Version;
            timestamp = generation.Timestamp;
            var result = new Dictionary<string, TagCacheEntry>();
            if (!live) return result;
            var access = ResolveUserAccess(user);
            var accessibleSet = access.Ids;
            // The shared sorted index (one read per key set, not one sort per page): the page starts after the
            // cursor and takes the next visible keys still in the cache.
            var keys = SortedKeys(generation.Cache);
            var take = Math.Max(limit, 1);
            var i = FirstAfter(keys, after);
            for (; i < keys.Length && result.Count < take; i++)
            {
                var key = keys[i];
                if (!accessibleSet.Contains(key) || !generation.Cache.TryGetValue(key, out var entry)) continue;
                result[key] = ProjectForUser(key, entry, accessibleSet, generation.Cache);
                next = key;
            }

            // The cursor is the page's last key, only while a visible key follows (it never names a key the user
            // cannot see).
            var more = false;
            for (; i < keys.Length && !more; i++) more = accessibleSet.Contains(keys[i]) && generation.Cache.ContainsKey(keys[i]);
            if (!more) next = null;
            // The excluded-key digest: memoized per access set and cache state, computed by a keys-only walk otherwise.
            accessRevision = ResolveAccessDigest(access, generation) + CollectionAccessSuffix(accessibleSet) + LeavingAccessSuffix(accessibleSet);
            return result;
        }

        /// <summary>
        /// Every key of <paramref name="cache"/> in <paramref name="accessible"/>, ordinally sorted: the <c>visible</c>
        /// list an access reconcile sends (<see cref="GetReconcileForUser"/>), so a copy whose only change is access
        /// can drop what the user can no longer see instead of downloading everything. It names only items the user
        /// can see.
        /// </summary>
        private string[] VisibleKeysOf(HashSet<string> accessible, ConcurrentDictionary<string, TagCacheEntry> cache)
        {
            // In the shared sorted index's order: no sort per request.
            var keys = new List<string>(Math.Min(accessible.Count, cache.Count));
            foreach (var key in SortedKeys(cache))
            {
                if (accessible.Contains(key) && cache.ContainsKey(key)) keys.Add(key);
            }

            return keys.ToArray();
        }

        /// <summary>
        /// The keys of every entry <paramref name="user"/> may see in the current generation whose stored entry
        /// <paramref name="predicate"/> accepts, unordered (ordinal set); empty when the cache is not live. The
        /// predicate sees the shared entry before any per-user projection (which never changes its Type or
        /// SeriesId), and nothing is projected, cloned or returned but the keys: a paged full load reads its
        /// Spoiler Guard fingerprint's guarded keys here instead of fetching and stripping every guarded entry
        /// on each page, and its page strip then treats those keys as guarded.
        /// </summary>
        /// <param name="user">The user whose access set filters the keys.</param>
        /// <param name="predicate">Which entries to name, given the key and the stored entry.</param>
        /// <returns>The matching keys.</returns>
        public HashSet<string> GetAccessibleKeysWhere(JUser user, Func<string, TagCacheEntry, bool> predicate)
        {
            var generation = CaptureGeneration(out var live);
            var keys = new HashSet<string>(StringComparer.Ordinal);
            if (!live) return keys;
            var accessibleSet = ResolveUserAccess(user).Ids;
            foreach (var kvp in generation.Cache)
            {
                if (accessibleSet.Contains(kvp.Key) && predicate(kvp.Key, kvp.Value)) keys.Add(kvp.Key);
            }

            return keys;
        }

        /// <summary>
        /// A Series/Season entry (or a BoxSet, whose "episode" is its newest
        /// member) as one user may see it: its LatestEpisodeAdded
        /// is built over every episode, so when the episode it came from is not
        /// in the user's access set the date is dropped (a clone, the shared
        /// entry is untouched) rather than recomputed from the episodes they can
        /// see. That episode's exclusion is already part of the accessRevision
        /// (its own entry is excluded), so a stored copy is replaced when it
        /// changes.
        /// </summary>
        private static TagCacheEntry WithoutHiddenLatestEpisode(TagCacheEntry entry, HashSet<string> accessibleSet)
        {
            var hideLatest = entry.LatestEpisodeId != null && !accessibleSet.Contains(entry.LatestEpisodeId);
            // The Status Tags schedule/milestone facts follow the same rule, as
            // one group: any of their source episodes hidden drops them all.
            var hideStatusFacts = entry.StatusEpisodeIds != null && !Array.TrueForAll(entry.StatusEpisodeIds, accessibleSet.Contains);
            if (!hideLatest && !hideStatusFacts) return entry;
            var filtered = entry.Clone();
            if (hideLatest)
            {
                filtered.LatestEpisodeAdded = null;
                filtered.LatestEpisodeId = null;
            }

            if (hideStatusFacts)
            {
                filtered.EpisodeIndex = null;
                filtered.LatestEpisodeAired = null;
                filtered.LatestEpisodeIndex = null;
                filtered.SeasonPremiere = null;
                filtered.SeasonAddedSpan = null;
                filtered.StatusEpisodeIds = null;
            }

            return filtered;
        }

        /// <summary>Native status uses exactly the web payload's per-user episode visibility policy.</summary>
        public TagCacheEntry FilterStatusForUser(TagCacheEntry entry, JUser user)
            => entry.LatestEpisodeId == null && entry.StatusEpisodeIds == null ? entry
                : WithoutHiddenLatestEpisode(entry, ResolveUserAccess(user).Ids);

        /// <summary>Apply episode visibility through the same access set used by filterRevision. Shared entries remain immutable.</summary>
        public TagCacheEntry FilterQualityForUser(TagCacheEntry entry, JUser user, BaseItem? container = null)
        {
            if (entry.QualityEpisodeIds == null) return entry;
            var access = ResolveUserAccess(user).Ids;
            return FilterQuality(entry, access, _cache, container, user);
        }

        private TagCacheEntry FilterQuality(TagCacheEntry entry, HashSet<string> access, IReadOnlyDictionary<string, TagCacheEntry> cache, BaseItem? container = null, JUser? user = null)
        {
            if (entry.QualityEpisodeIds is not { } ids || Array.TrueForAll(ids, access.Contains)) return entry;
            var filtered = entry.Clone();
            var visible = ids.Where(access.Contains).Where(cache.ContainsKey).Select(id => cache[id]).ToList();
            if (container != null && user != null && ids.Any(id => access.Contains(id) && !cache.ContainsKey(id)))
            {
                var scan = ScanContainerEpisodes(container, null, user);
                filtered.QualitySummary = scan.QualitySummary;
                filtered.AudioLanguages = scan.Languages;
                filtered.PartialAudioLanguages = scan.Partial;
                filtered.SubtitleLanguages = scan.Subtitles;
                filtered.SdhSubtitleLanguages = scan.SdhSubtitles;
                filtered.StreamData = scan.FirstEpisode?.StreamData;
                filtered.Source = scan.FirstEpisode?.NamingTags?.Source;
                filtered.Edition = scan.FirstEpisode?.NamingTags?.Edition;
            }
            else
            {
                filtered.QualitySummary = SeriesQualityAggregation.Build(visible.Select(episode => new SeriesQualityAggregation.Episode("", episode.PremiereDate, episode.StreamData, episode.Source, episode.Edition)).ToList());
                // Usable streams, as the full scan judges them: audio or video (an external subtitle alone describes nothing).
                static bool Usable(TagCacheEntry episode) => episode.StreamData?.Streams?.Any(stream => stream?.Type is "Video" or "Audio") == true;
                var representative = visible.FirstOrDefault(episode => Usable(episode) && (entry.Type == "Season" || episode.SeasonNumber != 0))
                    ?? visible.FirstOrDefault(Usable);
                filtered.StreamData = representative?.StreamData;
                filtered.SdhSubtitleLanguages = visible.SelectMany(e => e.SdhSubtitleLanguages ?? Array.Empty<string>()).Distinct(StringComparer.Ordinal).ToArray();
                // Languages from the visible episodes only, by the same union and partial rule as the full scan.
                var languages = new ContainerLanguages(entry.Type == "Season", LanguageIdentity);
                foreach (var episode in visible) languages.Add(episode.SeasonNumber, episode.AudioLanguages, episode.SubtitleLanguages);
                (filtered.AudioLanguages, filtered.PartialAudioLanguages, filtered.SubtitleLanguages) = languages.Result();
                filtered.Source = representative?.Source;
                filtered.Edition = representative?.Edition;
            }
            filtered.QualityEpisodeIds = ids.Where(access.Contains).ToArray();
            return filtered;
        }

        /// <summary>Batch path: reuse a live summary with user filtering, or build from one user-scoped episode walk.</summary>
        public TagQualitySummary? GetQualitySummaryForUser(BaseItem container, JUser user)
        {
            if (TryGetEntry(container.Id, out var entry) && entry.QualitySummary != null)
                return FilterQualityForUser(entry, user, container).QualitySummary;
            return ScanContainerEpisodes(container, null, user).QualitySummary;
        }

        private static string FormatAccessRevision(int excludedCount, ulong excludedSum) =>
            excludedCount == 0
                ? "all"
                : excludedCount.ToString(System.Globalization.CultureInfo.InvariantCulture) + ":" + excludedSum.ToString("x16", System.Globalization.CultureInfo.InvariantCulture);

        /// <summary>
        /// The accessRevision of <paramref name="access"/> for <paramref name="generation"/>:
        /// the memo if there is one, else the same excluded-key digest
        /// <see cref="GetCacheForUser"/> computes, from a keys-only walk (no
        /// result dictionary), memoized the same way. Callers that rely on it
        /// naming exactly the captured state check <see cref="IsUnchangedSince"/>
        /// afterwards.
        /// </summary>
        private string ResolveAccessDigest(UserAccess access, in CacheGeneration generation)
        {
            if (TryGetAccessDigest(access, generation, out var revision)) return revision;

            ulong excludedSum = 0;
            var excludedCount = 0;
            Interlocked.Increment(ref _accessDigestWalks);
            foreach (var kvp in generation.Cache)
            {
                if (!access.Ids.Contains(kvp.Key))
                {
                    excludedSum = unchecked(excludedSum + StableKeyHash(kvp.Key));
                    excludedCount++;
                }
            }

            revision = FormatAccessRevision(excludedCount, excludedSum);
            StoreAccessDigest(access, generation, revision);
            return revision;
        }

        /// <summary>
        /// The published generation as one consistent capture (see
        /// <see cref="CacheGeneration"/>). <paramref name="live"/> is false when
        /// the cache is not in service: a request that passed the controller's
        /// mode gate can still land here after a disable released the caches,
        /// and running the expensive per-user GetItemIds then would park a
        /// large accessible-id set in _userAccessCache for the whole off window
        /// (nothing evicts it while the endpoint 404s). Callers serve empty
        /// instead — the client falls back to batch mode, exactly as if it had
        /// hit the 404.
        /// </summary>
        private CacheGeneration CaptureGeneration(out bool live)
        {
            lock (_publishLock)
            {
                live = ServerModeEnabled && !_cacheReleased;
                // Epoch first, then the writer count, then the generation (see
                // IsUnchangedSince): read the other way round, a whole pass could
                // finish between the metadata reads and the epoch read, pairing
                // the old version/timestamp/max with the new epoch. Swaps can't
                // interleave (they hold _publishLock); in-place passes can, so
                // the epoch and writer count are re-read after the metadata and
                // a capture that saw anything move is not quiescent — it can
                // still be served, but never short-circuited or shared.
                var epoch = Interlocked.Read(ref _mutationEpoch);
                var quiescent = Interlocked.CompareExchange(ref _inPlaceWriters, 0, 0) == 0;
                var cache = _cache;
                var version = Interlocked.Read(ref _version);
                var timestamp = Interlocked.Read(ref _lastModified);
                var maxLastUpdated = Interlocked.Read(ref _maxLastUpdated);
                quiescent = quiescent
                    && Interlocked.CompareExchange(ref _inPlaceWriters, 0, 0) == 0
                    && Interlocked.Read(ref _mutationEpoch) == epoch;
                return new CacheGeneration(cache, version, timestamp, maxLastUpdated, epoch, quiescent, Interlocked.Read(ref _facetFloor));
            }
        }

        /// <summary>
        /// Whether everything a reader saw of the cache between
        /// <paramref name="generation"/>'s capture and now is exactly the state
        /// of its epoch: no in-place writer was active at the capture, none is
        /// active now, and the epoch has not moved. The capture reads the epoch,
        /// then the writer count, then the generation metadata; this check reads
        /// the writer count, then the epoch; every read is a full fence
        /// (Interlocked), so they all fall in one order with the writers' own
        /// Interlocked updates. Writers raise the max before a store, bump the
        /// epoch after each store/removal, bump version/timestamp only in a pass
        /// that stored or removed something, and bump the epoch once more when
        /// such a scope exits, before it leaves the count (see
        /// InPlaceWriteScope); every dictionary swap bumps it inside
        /// _publishLock, where the capture runs. So any write after the
        /// capture's epoch read fails the check: its writer is either counted
        /// at one of the two writer reads, or it entered and left between them
        /// — or before the first, after the epoch read — moving the epoch on
        /// its way out. Every write before that epoch read is visible to the
        /// metadata reads that follow it. Two readers that pass with the same
        /// epoch therefore saw the same contents and the same metadata.
        /// </summary>
        private bool IsUnchangedSince(in CacheGeneration generation) =>
            generation.Quiescent
            && Interlocked.CompareExchange(ref _inPlaceWriters, 0, 0) == 0
            && Interlocked.Read(ref _mutationEpoch) == generation.Epoch;

        /// <summary>
        /// The user's accessible-id set, from <see cref="_userAccessCache"/> while
        /// its entry is current (same access generation, within the TTL, a user
        /// record with the same access columns, see <see cref="AccessFingerprint"/>),
        /// else computed with one GetItemIds query and cached. Requests that miss
        /// together for the same user, under the same access generation and with
        /// the same access columns, share one query (see <see cref="_accessFlights"/>):
        /// each of them observed that generation and holds a record the query reads
        /// the same way, so the set is one it could have computed itself. When that
        /// query fails, each of them runs its own, unshared.
        /// </summary>
        /// <param name="user">The user, as the caller looked them up.</param>
        /// <param name="observedGeneration">The access generation the caller read before it looked the user up
        /// (the bootstrap warm); null reads it now, as every request did before queries were shared.</param>
        private UserAccess ResolveUserAccess(JUser user, long? observedGeneration = null)
        {
            var userKey = user.Id.ToString("N");
            // Computed only when the cached set is not for this exact version of the record.
            string? fingerprint = null;
            // Read once, before any wait: a request that waited on a shared query and then queries for itself
            // stores its set only while the generation it first observed is still current. A user record read
            // before an access change (a snapshot the change did not touch) then never lands in the cache under
            // the generation that change started, however long the wait.
            var accessGeneration = observedGeneration ?? Interlocked.Read(ref _userAccessGeneration);
            var sharedQueryFailed = false;
            while (true)
            {
                if (TryGetCurrentAccess(userKey, user, fingerprint, out var cached)) return cached;
                fingerprint ??= AccessFingerprint(user);

                // After a failed shared query, every waiter queries at once instead of lining up behind a new
                // leader: a query that keeps failing then fails them all in about one more query's time, not
                // one query's time for each request ahead of them.
                if (sharedQueryFailed) return QueryUserAccess(user, userKey, accessGeneration, fingerprint);

                var flightKey = (userKey, accessGeneration, fingerprint);
                var mine = new AccessFlight();
                var flight = _accessFlights.GetOrAdd(flightKey, mine);
                if (!ReferenceEquals(flight, mine))
                {
                    // The same query is running on another thread (registered by the thread running it,
                    // never by queued work): wait for its answer. A failed one is not shared: look once
                    // more, then run this request's own query.
                    if (flight.Wait() is { } shared) return shared;
                    sharedQueryFailed = true;
                    continue;
                }

                UserAccess? access = null;
                try
                {
                    // A query that finished between the check above and this flight already stored its set.
                    access = TryGetCurrentAccess(userKey, user, fingerprint, out var stored) ? stored : QueryUserAccess(user, userKey, accessGeneration, fingerprint);
                    return access;
                }
                finally
                {
                    // Removed before completing, so a waiter that looks again never finds this flight.
                    _accessFlights.TryRemove(new KeyValuePair<(string User, long Generation, string Access), AccessFlight>(flightKey, mine));
                    mine.Complete(access);
                }
            }
        }

        /// <summary>
        /// The user's cached access set while it is current: same access generation, within the TTL, and computed
        /// from a user record with the same access columns as <paramref name="user"/>'s copy (any record when null;
        /// see <see cref="UserAccess.Serves"/>).
        /// </summary>
        private bool TryGetCurrentAccess(string userKey, JUser? user, string? fingerprint, [System.Diagnostics.CodeAnalysis.NotNullWhen(true)] out UserAccess? access)
        {
            if (_userAccessCache.TryGetValue(userKey, out access)
                && access.Generation == Interlocked.Read(ref _userAccessGeneration)
                && DateTime.UtcNow - access.CachedAt < AccessSetTtl
                && (user == null || access.Serves(user, fingerprint)))
            {
                return true;
            }

            access = null;
            return false;
        }

        /// <summary>
        /// Run the user's access query and cache its set (see <see cref="ResolveUserAccess"/>, the only caller).
        /// When the user's previous set (expired, or from an older generation) holds exactly the same ids and
        /// has a digest for the current cache state, that set and digest are kept: the digest depends only on
        /// which cache keys the set excludes, so the next delta needs no walk of the cache to know it.
        /// </summary>
        private UserAccess QueryUserAccess(JUser user, string userKey, long accessGeneration, string fingerprint)
        {
            var accessibleIds = _libraryManager.GetItemIds(new InternalItemsQuery(user)
            {
                IncludeItemTypes = TaggableTypes.ToArray(),
                Recursive = true
            });
            var ids = AccessSet(accessibleIds, _cache);
            var access = new UserAccess(ids, DateTime.UtcNow, accessGeneration, user.RowVersion, fingerprint);
            if (_userAccessCache.TryGetValue(userKey, out var previous)
                && previous.Digest is { } digest
                && digest.Epoch == Interlocked.Read(ref _mutationEpoch)
                && previous.Ids.Count == ids.Count
                && ids.SetEquals(previous.Ids))
            {
                access = new UserAccess(previous.Ids, access.CachedAt, accessGeneration, access.UserVersion, fingerprint) { Digest = digest };
            }

            // Store under _publishLock with the released flag re-checked:
            // the live check in CaptureGeneration is check-then-act, and a
            // disable can complete while the GetItemIds query runs. The disable
            // clears _userAccessCache inside the same lock as it sets the flag,
            // so this store either lands before the clear (and is cleared) or
            // sees the flag and skips — it can never repopulate the access
            // cache for the off window.
            lock (_publishLock)
            {
                if (ServerModeEnabled && !_cacheReleased && Interlocked.Read(ref _userAccessGeneration) == accessGeneration)
                {
                    _userAccessCache[userKey] = access;
                }
            }

            return access;
        }

        /// <summary>
        /// The access set of <paramref name="ids"/>: each id in N format, sized for the query's answer up front,
        /// and for every id <paramref name="cache"/> has a key for, that key's own string, so a user's set adds
        /// no second copy of the library's keys. An id the cache lacks (an excluded library, a virtual item)
        /// gets a string of its own. Its members are exactly the ids, whatever the cache holds.
        /// </summary>
        /// <param name="ids">The ids the access query returned.</param>
        /// <param name="cache">The published dictionary whose key strings are reused.</param>
        /// <returns>The set of the ids' N-format strings.</returns>
        internal static HashSet<string> AccessSet(IReadOnlyList<Guid> ids, ConcurrentDictionary<string, TagCacheEntry> cache)
        {
            var set = new HashSet<string>(ids.Count);
            if (!cache.TryGetAlternateLookup<ReadOnlySpan<char>>(out var keys))
            {
                for (var i = 0; i < ids.Count; i++) set.Add(ids[i].ToString("N"));
                return set;
            }

            Span<char> text = stackalloc char[32];
            for (var i = 0; i < ids.Count; i++)
            {
                ids[i].TryFormat(text, out _, "N");
                set.Add(keys.TryGetValue(text, out var key, out _) && text.SequenceEqual(key.AsSpan()) ? key : new string(text));
            }

            return set;
        }

        /// <summary>
        /// The columns of <paramref name="user"/>'s record the access query can read, as one string: every column
        /// of the user except the ones Jellyfin writes when it records activity or a sign-in (<c>LastActivityDate</c>,
        /// <c>LastLoginDate</c>, <c>InvalidLoginAttemptCount</c>, <c>RowVersion</c>) and the password hash, which
        /// no access rule reads, then every permission and preference (kind and value) and access schedule, sorted.
        /// Copies with the same fingerprint get the same answer from the access query for one library state, so a
        /// set outlives Jellyfin's activity save (at most once a minute per user) but not a save that changes any
        /// other column, such as a policy save Jellyfin 10.11 publishes no event for. Every value is
        /// length-prefixed, so no value can run into the next.
        /// </summary>
        /// <param name="user">A copy of the user record.</param>
        /// <returns>The fingerprint.</returns>
        internal static string AccessFingerprint(JUser user)
        {
            var text = new System.Text.StringBuilder(512);
            var invariant = System.Globalization.CultureInfo.InvariantCulture;
            void Add(string? value)
            {
                if (value == null) text.Append('-');
                else text.Append(value.Length).Append(':').Append(value);
                text.Append(';');
            }

            void Flag(bool value) => text.Append(value ? "1;" : "0;");

            Add(user.Id.ToString("N"));
            Add(user.InternalId.ToString(invariant));
            Add(user.Username); // NormalizedUsername (Jellyfin 12 only) is derived from it
            Add(user.AuthenticationProviderId);
            Add(user.PasswordResetProviderId);
            Flag(user.MustUpdatePassword);
            Flag(user.EnableLocalPassword);
            Add(user.LoginAttemptsBeforeLockout?.ToString(invariant));
            Add(user.MaxActiveSessions.ToString(invariant));
            Add(user.MaxParentalRatingScore?.ToString(invariant));
            Add(user.MaxParentalRatingSubScore?.ToString(invariant));
            Add(user.RemoteClientBitrateLimit?.ToString(invariant));
            Add(user.SyncPlayAccess.ToString());
            Add(user.AudioLanguagePreference);
            Add(user.SubtitleLanguagePreference);
            Add(user.SubtitleMode.ToString());
            Flag(user.PlayDefaultAudioTrack);
            Flag(user.DisplayMissingEpisodes);
            Flag(user.DisplayCollectionsView);
            Flag(user.HidePlayedInLatest);
            Flag(user.RememberAudioSelections);
            Flag(user.RememberSubtitleSelections);
            Flag(user.EnableNextEpisodeAutoPlay);
            Flag(user.EnableAutoLogin);
            Flag(user.EnableUserPreferenceAccess);
            Add(user.CastReceiverId);

            Add(user.Permissions.Count.ToString(invariant));
            foreach (var permission in user.Permissions.OrderBy(p => p.Kind).ThenBy(p => p.Value))
            {
                Add(permission.Kind.ToString());
                Flag(permission.Value);
            }

            Add(user.Preferences.Count.ToString(invariant));
            foreach (var preference in user.Preferences.OrderBy(p => p.Kind).ThenBy(p => p.Value, StringComparer.Ordinal))
            {
                Add(preference.Kind.ToString());
                Add(preference.Value);
            }

            Add(user.AccessSchedules.Count.ToString(invariant));
            foreach (var schedule in user.AccessSchedules.OrderBy(a => a.DayOfWeek).ThenBy(a => a.StartHour).ThenBy(a => a.EndHour))
            {
                Add(schedule.DayOfWeek.ToString());
                Add(schedule.StartHour.ToString("R", invariant));
                Add(schedule.EndHour.ToString("R", invariant));
            }

            return text.ToString();
        }

        /// <summary>
        /// Record that <paramref name="userId"/> read their own tag cache (GET tag-cache), so their next page
        /// load's /bootstrap may warm their access set (see <see cref="WarmUserAccess"/>).
        /// </summary>
        /// <param name="userId">The reader, who is also the user whose cache was read.</param>
        public void NoteTagCacheReader(Guid userId) => _tagCacheReaders[userId] = 1;

        /// <summary>
        /// Called by /bootstrap, which a web page load sends before its tag pipeline asks for a tag-cache delta.
        /// When <paramref name="userId"/> has read their tag cache since the last warm and that delta would have
        /// to compute their access set, or its digest for the current cache state, both are computed now in the
        /// background, so the delta finds them ready or joins the query already running
        /// (see <see cref="ResolveUserAccess"/>). It computes exactly what the delta would, only earlier, and
        /// returns nothing; the access TTL, generation and user-record rules apply to it unchanged.
        /// </summary>
        /// <param name="userId">The token user of the bootstrap request.</param>
        /// <param name="lookupUser">Resolves that user (called on the background thread, only when warming).</param>
        /// <returns>The warm, or a completed task when none was started.</returns>
        public Task WarmUserAccess(Guid userId, Func<JUser?> lookupUser)
        {
            if (_disposed || !ServerModeEnabled || _cacheReleased) return Task.CompletedTask;
            if (!_tagCacheReaders.TryGetValue(userId, out var read) || read != 1) return Task.CompletedTask;
            if (HasWarmAccess(userId.ToString("N"))) return Task.CompletedTask;
            // The warm slot first: while a warm for this user runs, a read that came after it started leaves the
            // flag set for the next page load instead of being consumed by one that starts no warm.
            var done = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            if (!_accessWarms.TryAdd(userId, done.Task)) return Task.CompletedTask;
            // One warm per read: a user whose page loads no longer read the tag cache is warmed at most once more.
            if (!_tagCacheReaders.TryUpdate(userId, 0, 1))
            {
                _accessWarms.TryRemove(new KeyValuePair<Guid, Task>(userId, done.Task));
                done.TrySetResult();
                return Task.CompletedTask;
            }

            _ = Task.Run(() =>
            {
                try
                {
                    WarmUserAccessNow(userId, lookupUser);
                }
                catch (Exception ex)
                {
                    // The delta computes the set itself, as it would have without the warm.
                    _logger.Warning($"[TagCache] Could not prepare a user's access set ahead of their page load: {ex.Message}");
                }
                finally
                {
                    _accessWarms.TryRemove(new KeyValuePair<Guid, Task>(userId, done.Task));
                    done.TrySetResult();
                }
            });
            return done.Task;
        }

        /// <summary>The warm's work (see <see cref="WarmUserAccess"/>): the set through the shared query path, then its digest.</summary>
        private void WarmUserAccessNow(Guid userId, Func<JUser?> lookupUser)
        {
            if (_disposed) return;
            CaptureGeneration(out var live);
            if (!live) return;
            // Read before the lookup, and bound to it: a user record read before an access change (Jellyfin 12
            // publishes a policy save once it is saved) never lands in the cache under the generation that
            // change started. A change during the lookup leaves the set to the page's own request.
            var accessGeneration = Interlocked.Read(ref _userAccessGeneration);
            var user = lookupUser();
            if (user == null || user.Id != userId || Interlocked.Read(ref _userAccessGeneration) != accessGeneration) return;
            var access = ResolveUserAccess(user, accessGeneration);
            // As TryGetSerializedItems: captured after the query, and only a stable state gets a digest.
            var generation = CaptureGeneration(out live);
            if (!live || !generation.Quiescent) return;
            ResolveAccessDigest(access, generation);
        }

        /// <summary>
        /// Whether the user's cached access set is current and has a digest for the current cache state. The user
        /// is not looked up here, so a set from an older version of their record counts too. Their request uses it
        /// when that record has the same access columns (after Jellyfin's activity save), and otherwise computes
        /// its own, as it would have without the warm.
        /// </summary>
        private bool HasWarmAccess(string userKey)
            => TryGetCurrentAccess(userKey, null, null, out var access)
                && access.Digest is { } digest
                && digest.Epoch == Interlocked.Read(ref _mutationEpoch);

        /// <summary>Every bootstrap warm running now (tests wait on them).</summary>
        internal Task AccessWarmsIdle() => Task.WhenAll(_accessWarms.Values);

        /// <summary>How many walks of the cache computed an access digest (see <see cref="_accessDigestWalks"/>).</summary>
        internal long AccessDigestWalks => Interlocked.Read(ref _accessDigestWalks);

        /// <summary>
        /// The memoized accessRevision of <paramref name="access"/> for exactly
        /// the state <paramref name="generation"/> captured: a walk recorded one
        /// for its epoch and that state is still unchanged (see
        /// <see cref="IsUnchangedSince"/>).
        /// </summary>
        private bool TryGetAccessDigest(UserAccess access, in CacheGeneration generation, out string revision)
        {
            var digest = access.Digest;
            if (digest != null && digest.Epoch == generation.Epoch && IsUnchangedSince(generation))
            {
                revision = digest.Revision;
                return true;
            }

            revision = "none";
            return false;
        }

        /// <summary>
        /// Record the digest a walk over <paramref name="generation"/> produced,
        /// if the walk saw one unchanged state throughout (otherwise it may
        /// have seen a mix of two). Returns whether it did.
        /// </summary>
        private bool StoreAccessDigest(UserAccess access, in CacheGeneration generation, string revision)
        {
            if (!IsUnchangedSince(generation)) return false;
            access.Digest = new AccessDigest(generation.Epoch, revision);
            return true;
        }

        /// <summary>
        /// The shared serialized <c>items</c> of a whole-cache response for this
        /// user, when one exists for the current cache state and their access
        /// set (see <see cref="_serializedItems"/>). Only for requests whose
        /// items are exactly what <see cref="GetCacheForUser"/> returns for a
        /// full load — no delta, no Spoiler Guard strip. The out values mirror
        /// GetCacheForUser's. The access digest is computed here if this user
        /// has none for the state yet (a keys-only walk), so a copy another
        /// user with the same access made is found on this user's first
        /// request. A copy is only looked up when that digest provably names
        /// the captured state (see <see cref="IsUnchangedSince"/>): during a
        /// mutation a digest can describe the state after it while the version
        /// and timestamp still name the one before, and the bytes filed under
        /// those would hold entries this user can't see. On false,
        /// <paramref name="shareable"/> tells the caller whether the state was
        /// stable (a miss: serialize via <see cref="GetShareableCacheForUser"/>
        /// and <see cref="StoreSerializedItems"/>) or not (serialize this
        /// request on its own, nothing to share).
        /// </summary>
        public bool TryGetSerializedItems(JUser user, out long version, out long timestamp, out string accessRevision, out byte[] itemsJson, out int count, out bool shareable)
            => TryGetSerializedItems(user, false, out version, out timestamp, out accessRevision, out itemsJson, out count, out shareable);

        /// <summary>
        /// <see cref="TryGetSerializedItems(JUser, out long, out long, out string, out byte[], out int, out bool)"/>
        /// for the bytes of one form: the lean form (TagCacheLeanWire) when
        /// <paramref name="lean"/> is set, else the default one. The two are
        /// kept apart, so neither is ever answered with the other.
        /// </summary>
        public bool TryGetSerializedItems(JUser user, bool lean, out long version, out long timestamp, out string accessRevision, out byte[] itemsJson, out int count, out bool shareable)
        {
            itemsJson = Array.Empty<byte>();
            count = 0;
            accessRevision = "none";
            shareable = false;
            var generation = CaptureGeneration(out var live);
            version = generation.Version;
            timestamp = generation.Timestamp;
            if (!live) return false;

            var access = ResolveUserAccess(user);
            // Captured again after the access query (slow on a cold set), so a
            // flush during it doesn't spoil the check below.
            generation = CaptureGeneration(out live);
            version = generation.Version;
            timestamp = generation.Timestamp;
            if (!live || !generation.Quiescent) return false;

            accessRevision = ResolveAccessDigest(access, generation) + CollectionAccessSuffix(access.Ids) + LeavingAccessSuffix(access.Ids);
            if (!IsUnchangedSince(generation)) return false;

            shareable = true;
            lock (_serializedItemsLock)
            {
                foreach (var entry in _serializedItems)
                {
                    if (entry.Key.Matches(generation.Version, generation.Timestamp, generation.Epoch, accessRevision, lean))
                    {
                        entry.LastUsedTicks = DateTime.UtcNow.Ticks;
                        itemsJson = entry.Json;
                        count = entry.Count;
                        return true;
                    }
                }
            }

            return false;
        }

        /// <summary>
        /// Keep the serialized <c>items</c> of a whole-cache result
        /// (<see cref="GetShareableCacheForUser"/>) under its key, for the next
        /// request with the same state and access digest. Skipped when the
        /// state has moved on since: that key can never be matched again (the
        /// epoch only grows), and storing it would evict live copies.
        /// </summary>
        public void StoreSerializedItems(SerializedItemsKey key, byte[] itemsJson, int count)
        {
            lock (_serializedItemsLock)
            {
                // Checked under the list lock: a swap bumps the epoch before it
                // clears the list (ClearSerializedItems), so a copy of a released
                // or replaced dictionary is either refused here or cleared there.
                if (Interlocked.Read(ref _mutationEpoch) != key.Epoch) return;

                // Older states can never be served again; a same-key entry is
                // replaced (identical bytes, the newer copy just keeps the usage stamp).
                _serializedItems.RemoveAll(entry => entry.Key.Epoch != key.Epoch
                    || entry.Key.Matches(key.Version, key.Timestamp, key.Epoch, key.AccessRevision, key.Lean));
                _serializedItems.Add(new SerializedItems(key, itemsJson, count));

                // Bound by count and bytes, evicting the least recently used; the
                // entry just added is always kept.
                long totalBytes = 0;
                foreach (var entry in _serializedItems) totalBytes += entry.Json.LongLength;
                while (_serializedItems.Count > 1 && (_serializedItems.Count > SerializedItemsMaxEntries || totalBytes > SerializedItemsMaxBytes))
                {
                    var oldest = 0;
                    for (var i = 1; i < _serializedItems.Count - 1; i++)
                    {
                        if (_serializedItems[i].LastUsedTicks < _serializedItems[oldest].LastUsedTicks) oldest = i;
                    }

                    totalBytes -= _serializedItems[oldest].Json.LongLength;
                    _serializedItems.RemoveAt(oldest);
                }
            }
        }

        /// <summary>Drop every shared serialized copy; called under _publishLock wherever the dictionary is swapped.</summary>
        private void ClearSerializedItems()
        {
            lock (_serializedItemsLock)
            {
                _serializedItems.Clear();
            }
        }

        /// <summary>A hash of a cache key that is stable across processes (string.GetHashCode is randomized).</summary>
        private static ulong StableKeyHash(string key)
        {
            // FNV-1a, 64-bit.
            ulong hash = 14695981039346656037UL;
            foreach (var c in key)
            {
                hash = unchecked((hash ^ c) * 1099511628211UL);
            }

            return hash;
        }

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

        /// <summary>
        /// Queue a server-mode transition after the admin saved a config where
        /// the "Server-Side Tag Cache" setting flipped. Runs on a background
        /// continuation — the config save must never block behind cache work —
        /// and transitions are strictly serialized in save order, with each one
        /// re-reading the CURRENT setting when it actually runs. Rapid toggles
        /// therefore converge on the final state instead of an enable's snapshot
        /// reload racing a later disable's release (both hooks are idempotent).
        /// </summary>
        internal void QueueServerModeTransition()
        {
            lock (_transitionQueueLock)
            {
                _transitionQueue = _transitionQueue.ContinueWith(
                    _ => RunServerModeTransition(),
                    CancellationToken.None,
                    TaskContinuationOptions.None,
                    TaskScheduler.Default);
            }
        }

        private void RunServerModeTransition()
        {
            if (_disposed) return;

            try
            {
                if (ServerModeEnabled)
                {
                    // Subscribe the monitor FIRST so items changed during the
                    // (potentially long) catch-up queue as pending ids — the
                    // flush defers while the rebuild lock is held and applies
                    // them to the new cache after the swap.
                    TagCacheMonitor.Instance?.EnsureSubscribed();
                    // Nothing reads the cache: stay idle (see TagCacheIdle.cs);
                    // the first reader loads and catches up as this would.
                    if (StayIdleOnEnable())
                    {
                        _logger.Info("[TagCache] Server-Side Tag Cache enabled; idle until a tag type, native poster tags or the audio language sync is on.");
                        return;
                    }

                    OnServerModeEnabled();
                }
                else
                {
                    OnServerModeDisabled();
                }
            }
            catch (Exception ex)
            {
                _logger.Error($"[TagCache] Server-mode transition failed (tags fall back to batch mode until the next refresh): {ex.Message}");
            }
        }

        /// <summary>
        /// Transition to OFF. Persists any unsaved changes first — so the on-disk
        /// snapshot stays current for a later re-enable — then releases the
        /// in-memory cache and discards queued ids. Freeing memory on the running
        /// server is precisely why an admin disables this on a memory-constrained
        /// system, so "off" must mean the memory is actually returned, not just
        /// that the endpoint 404s. Runs under _rebuildLock: an in-flight
        /// build/reconcile sees the flipped setting at its next gate and aborts,
        /// this then waits for that abort, so no rebuild or flush can repopulate
        /// the released cache or overwrite the snapshot afterwards (their gates
        /// and the save timer all re-check the setting).
        /// </summary>
        internal void OnServerModeDisabled()
        {
            ReleaseCache();
            _logger.Info("[TagCache] Server-Side Tag Cache disabled; in-memory cache released (snapshot kept on disk for re-enable).");
        }

        /// <summary>
        /// The release shared by the switch going off and the cache going idle
        /// (see <see cref="OnServerModeDisabled"/>): save if dirty, then drop the
        /// in-memory cache, queued ids and per-user access sets, under the
        /// rebuild lock.
        /// </summary>
        private void ReleaseCache()
        {
            _rebuildLock.Wait();
            try
            {
                KeepCollectionRebuilds(_pending.Drain());
                Interlocked.Exchange(ref _firstPendingTicks, 0);

                // _saveLock makes save-then-release atomic against the debounce
                // save timer: a timer save either completes here first (and
                // snapshots the still-full cache) or runs after the release and
                // is rejected by SaveToDisk's _cacheReleased guard. (Monitor
                // locks are reentrant, so the nested SaveToDisk is fine.)
                lock (_saveLock)
                {
                    if (_dirty) SaveToDisk();

                    // The user-access clear sits INSIDE _publishLock so it is
                    // atomic with the flag: GetCacheForUser stores into
                    // _userAccessCache only under this lock with the flag
                    // re-checked, so no request can repopulate it post-release.
                    lock (_publishLock)
                    {
                        _cacheReleased = true;
                        _cache = new ConcurrentDictionary<string, TagCacheEntry>();
                        // The paged load's sorted key index holds the old dictionary: drop it
                        // too, or the released entries stay in memory.
                        _sortedKeys = null;
                        Interlocked.Exchange(ref _maxLastUpdated, 0);
                        ClearTombstones();
                        Interlocked.Increment(ref _mutationEpoch);
                        ClearSerializedItems();
                        InvalidateUserAccess();
                    }
                }
            }
            finally
            {
                _rebuildLock.Release();
            }
        }

        /// <summary>
        /// Transition to ON. Restores the last persisted snapshot for instant
        /// serving, then reconciles by item save timestamps (a full paged build
        /// if no usable snapshot exists), so changes made during the off window
        /// are caught up immediately instead of waiting for the daily task.
        /// Reloads on _cacheReleased as well as IsEmpty: a single incremental
        /// flush landing between release and re-enable would otherwise make the
        /// cache "non-empty" and skip the reload, serving a near-empty cache as
        /// if complete (the reload replaces such stray entries; the reconcile
        /// re-covers them via their save timestamps).
        /// </summary>
        internal void OnServerModeEnabled()
        {
            if (_cacheReleased || _cache.IsEmpty)
            {
                LoadFromDisk();
            }

            ReconcileCache(null, CancellationToken.None);
        }

        /// <summary>
        /// Load the cache from disk (startup, or the re-enable transition).
        /// Runs under _rebuildLock so the publish can't interleave with a
        /// build's swap or a disable's release, and re-checks the setting under
        /// the lock so a load racing a disable can't resurrect the cache the
        /// disable just released.
        /// </summary>
        public void LoadFromDisk()
        {
            _rebuildLock.Wait();
            try
            {
                if (ShouldAbortCacheWork) return;
                LoadFromDiskCore();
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

        private void LoadFromDiskCore()
        {
            NoteLogoBaseline();
            var path = CacheFilePath;
            if (!File.Exists(path))
            {
                _logger.Info("[TagCache] No cache file found, starting empty");
                return;
            }

            try
            {
                // Deserialize straight from the file stream: on very large
                // libraries the serialized cache is tens of MB, and reading it
                // into an intermediate string would transiently double the load
                // cost (UTF-16 string + object graph) for no benefit.
                TagCacheDiskFormat? data;
                using (var stream = File.OpenRead(path))
                {
                    data = JsonSerializer.Deserialize<TagCacheDiskFormat>(stream);
                }

                if (data?.Items != null)
                {
                    // Discard a cache written by an older schema (e.g. predating
                    // SeriesId) rather than serving entries the strip paths can't
                    // process. Starting empty is safe — the refresh task rebuilds it.
                    // Both layouts of the current entry schema load (see SnapshotSchemaVersion).
                    if (data.SchemaVersion != CurrentCacheSchemaVersion && data.SchemaVersion != SnapshotSchemaVersion)
                    {
                        _logger.Info($"[TagCache] On-disk cache schema v{data.SchemaVersion} != current v{CurrentCacheSchemaVersion}; discarding {data.Items.Count} entries and rebuilding on next scan.");
                        return;
                    }
                    // Entries without their contributor lists would skip the per-user
                    // Status filter, so a snapshot that can't restore them is discarded.
                    // Restored before the strings are shared, so the lists a snapshot
                    // stores once (StatusLists) hold the entry keys' strings too.
                    if (!RestoreStatusLists(data))
                    {
                        _logger.Warning($"[TagCache] On-disk cache is missing contributor lists its entries name; discarding {data.Items.Count} entries and rebuilding on next scan.");
                        return;
                    }

                    // JSON gives every value its own string: share them while nothing else holds the entries.
                    ShareRepeatedStrings(data.Items, "loaded", CancellationToken.None);
                    // Re-gate right before publishing: deserializing a large
                    // snapshot takes long enough for the admin to flip the
                    // setting off mid-load, and publishing then would park the
                    // full cache in memory while the mode is off.
                    if (ShouldAbortCacheWork)
                    {
                        _logger.Info("[TagCache] Disk load aborted (setting disabled or server shutting down); discarding.");
                        return;
                    }

                    var loaded = new ConcurrentDictionary<string, TagCacheEntry>(data.Items);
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
                    lock (_collectionIndexLock)
                    {
                        _collectionMembers.Clear();
                        _memberCollections.Clear();
                        _collectionEntrylessLanguages.Clear();
                    }

                    _collectionsAwaitingBuild.Clear();
                    if (data.CollectionMembers != null)
                    {
                        foreach (var (key, ids) in data.CollectionMembers)
                        {
                            SetCollectionMembers(key, (ids ?? Array.Empty<string>())
                                .Select(id => Guid.TryParse(id, out var member) ? member : Guid.Empty)
                                .Where(member => member != Guid.Empty).ToArray());
                        }
                    }
                    else
                    {
                        // Written before collections followed their members (or before that
                        // one-time repair finished): rebuild each once, which repairs any left
                        // stale and records what it is built from.
                        foreach (var collectionId in CachedCollectionIds())
                        {
                            _collectionsAwaitingBuild[collectionId.ToString("N")] = 0;
                            EnqueueUpdate(collectionId);
                        }
                    }

                    // Members recorded before the last shutdown whose collections were not rebuilt.
                    foreach (var (key, removed) in data.CollectionMemberChanges ?? new Dictionary<string, bool>())
                    {
                        if (removed) _collectionMemberChanges[key] = true;
                        else _collectionMemberChanges.TryAdd(key, false);
                    }

                    QueueCollectionsOfChangedMembers();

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

        /// <summary>
        /// The snapshot's contributor lists: each distinct <see cref="TagCacheEntry.StatusEpisodeIds"/>
        /// list of <paramref name="items"/> once (by content, in first-seen order), and for every entry
        /// the index of its list (an empty one included), or <see cref="NoStatusList"/> when it has none,
        /// so a ref missing from the file is told apart from an entry without a list. Each entry's list
        /// is read once, here, so the ref names the list that entry instance holds.
        /// </summary>
        private static (string[][] Lists, Dictionary<string, int> Refs) ShareStatusLists(Dictionary<string, TagCacheEntry> items)
        {
            var lists = new List<string[]>();
            var refs = new Dictionary<string, int>(StringComparer.Ordinal);
            // Episodes of a season share one instance in memory: look each instance up
            // once, and compare content only for an instance not seen yet (a season's
            // own list usually has the same episodes as its episodes' list).
            var byInstance = new Dictionary<string[], int>(ReferenceEqualityComparer.Instance);
            var byContent = new Dictionary<string[], int>(new StatusSourceComparer());
            foreach (var (key, entry) in items)
            {
                if (entry.StatusEpisodeIds is not { } list)
                {
                    refs[key] = NoStatusList;
                    continue;
                }
                if (!byInstance.TryGetValue(list, out var index))
                {
                    if (!byContent.TryGetValue(list, out index))
                    {
                        index = lists.Count;
                        lists.Add(list);
                        byContent.Add(list, index);
                    }
                    byInstance.Add(list, index);
                }
                refs[key] = index;
            }

            return (lists.ToArray(), refs);
        }

        /// <summary>
        /// Give the loaded entries their contributor lists, one shared instance per distinct
        /// content (as in memory, where sibling refreshes compare lists by instance): the lists
        /// inside the entries of a snapshot written before <see cref="SnapshotSchemaVersion"/>,
        /// or the snapshot's <c>StatusLists</c> through its <c>StatusListRefs</c>. False when a
        /// snapshot of that layout lacks either field, holds a null list, has a ref to a list or
        /// an entry it does not hold, or lacks the ref of one of its entries: its entries can't be
        /// trusted to have their lists (one without would skip the per-user Status filter).
        /// </summary>
        private static bool RestoreStatusLists(TagCacheDiskFormat data)
        {
            var shared = new Dictionary<string[], string[]>(new StatusSourceComparer());
            string[] Intern(string[] list)
            {
                if (shared.TryGetValue(list, out var known)) return known;
                shared.Add(list, list);
                return list;
            }

            // A snapshot with the lists inside its entries repeats each sibling's
            // array. Intern once while loading that payload, so later refreshes
            // compare one list per season.
            foreach (var entry in data.Items.Values)
            {
                if (entry.StatusEpisodeIds is { } sources) entry.StatusEpisodeIds = Intern(sources);
            }

            if (data.SchemaVersion != SnapshotSchemaVersion) return true;
            // Every entry has a ref (see ShareStatusLists): with each ref naming an entry,
            // equal counts mean none is missing.
            if (data.StatusLists is not { } lists || data.StatusListRefs is not { } refs || refs.Count != data.Items.Count) return false;
            var restored = new string[lists.Length][];
            for (var i = 0; i < lists.Length; i++)
            {
                if (lists[i] is not { } list) return false;
                restored[i] = Intern(list);
            }

            foreach (var (key, index) in refs)
            {
                if (index < NoStatusList || index >= restored.Length || !data.Items.TryGetValue(key, out var entry)) return false;
                entry.StatusEpisodeIds = index == NoStatusList ? null : restored[index];
            }

            return true;
        }

        /// <summary>Find only containers whose next relevant air date has passed.</summary>
        private Guid[] DueStatusContainers() => _cache
            .Where(pair => pair.Value.NextEpisodePremiere is { } boundary && boundary <= DateTimeOffset.UtcNow.ToUnixTimeMilliseconds())
            .Select(pair => Guid.Parse(pair.Key)).ToArray();

        /// <summary>Refresh elapsed boundaries on snapshot load under the rebuild lock.</summary>
        private void RefreshDueStatusContainers()
        {
            var due = DueStatusContainers();
            if (due.Length == 0) return;
            WarmForRebuild(due);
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
        /// Persist the cache to disk using atomic write (temp file + rename).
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

                    // This save writes the collection member index as it stands now.
                    Interlocked.Exchange(ref _collectionMembersDirty, 0);
                    var data = new TagCacheDiskFormat
                    {
                        SchemaVersion = SnapshotSchemaVersion,
                        Version = Interlocked.Read(ref _version),
                        LastModified = Interlocked.Read(ref _lastModified),
                        LastReconciledUtcTicks = Interlocked.Read(ref _lastReconciledUtcTicks),
                        CustomTagsFingerprint = _customTagsFingerprint,
                        Items = new Dictionary<string, TagCacheEntry>(_cache),
                        Tombstones = new Dictionary<string, long>(_tombstones, StringComparer.Ordinal),
                        // Left out until the one-time repair after an older snapshot has rebuilt
                        // every collection, so a restart before then repeats it.
                        CollectionMembers = !_collectionsAwaitingBuild.IsEmpty ? null : _collectionMembers
                            .Where(pair => _cache.TryGetValue(pair.Key, out var entry) && entry.Type == nameof(BaseItemKind.BoxSet))
                            .ToDictionary(pair => pair.Key, pair => pair.Value.Select(id => id.ToString("N")).ToArray(), StringComparer.Ordinal),
                        CollectionMemberChanges = _collectionMemberChanges.IsEmpty ? null : new Dictionary<string, bool>(_collectionMemberChanges, StringComparer.Ordinal)
                    };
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

                    File.Move(tempPath, CacheFilePath, overwrite: true);

                    _logger.Info($"[TagCache] Saved {_cache.Count} entries to disk");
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

        public void Dispose()
        {
            // Mark disposed first so any concurrent flush re-arm / late library event is a no-op
            // (ArmFlushTimer and ScheduleDebouncedSave both bail on _disposed) instead of
            // resurrecting a timer after teardown.
            _disposed = true;
            StopScenesRefresh();
            DisposeIdleTimer();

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
                            // Collections still to follow their members are saved with the
                            // snapshot (rebuilding them now could hold up shutdown) and queued
                            // after the next load.
                            _dirty = true;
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

        /// <summary>
        /// Build a TagCacheEntry for a single library item.
        /// For Series/Season, resolves first-episode data server-side and
        /// aggregates audio languages across all episodes.
        /// <paramref name="episodeScans"/> is an optional per-episode memo shared
        /// across one build/reconcile/batch: an episode's own entry records into
        /// it and a parent's scan reads from it (or records what it had to read),
        /// so every episode's streams are read once instead of once for the
        /// episode, once for its season and once for its series.
        /// </summary>
        private TagCacheEntry? BuildEntryForItem(BaseItem item, EpisodeScanMemo? episodeScans = null, bool recordCollection = true)
        {
            try
            {
                var kind = item.GetBaseItemKind();
                var isContainer = IsContainerKind(kind);

                // Capture parent series ID for Episodes/Seasons so the Spoiler
                // Guard filter can strip unwatched-episode entries without a
                // library lookup per entry on every GetTagCache request.
                string? seriesIdN = null;
                if (item is MediaBrowser.Controller.Entities.TV.Episode tcEp)
                {
                    if (tcEp.SeriesId != Guid.Empty) seriesIdN = tcEp.SeriesId.ToString("N");
                }
                else if (item is MediaBrowser.Controller.Entities.TV.Season tcSeason)
                {
                    if (tcSeason.SeriesId != Guid.Empty) seriesIdN = tcSeason.SeriesId.ToString("N");
                }

                var entry = new TagCacheEntry
                {
                    Type = kind.ToString(),
                    TmdbId = item.ProviderIds?.TryGetValue("Tmdb", out var tmdbId) == true ? tmdbId : null,
                    Genres = item.Genres,
                    CommunityRating = item.CommunityRating,
                    CriticRating = item.CriticRating,
                    OfficialRating = string.IsNullOrWhiteSpace(item.OfficialRating) ? null : item.OfficialRating,
                    DateCreated = ToUnixMilliseconds(item.DateCreated),
                    // Only the Status Tags badges read it (an Episode's for its own
                    // New Episode / premiere / finale badges).
                    PremiereDate = kind == BaseItemKind.Movie || kind == BaseItemKind.Series || kind == BaseItemKind.Episode ? ToUnixMilliseconds(item.PremiereDate) : null,
                    Status = item is MediaBrowser.Controller.Entities.TV.Series statusSeries ? statusSeries.Status?.ToString() : null,
                    LastUpdated = NextStamp(),
                    SeriesId = seriesIdN,
                };

                // Parent Series of a Season/Episode, looked up once per item
                // (both fallbacks below read it).
                var series = kind == BaseItemKind.Season || kind == BaseItemKind.Episode ? GetParentSeries(item) : null;
                entry.Ratings = GetSourceRatings(series ?? item);
                entry.Awards = GetAwards(item);
                entry.Scenes = GetScenes(item);
                entry.Logos = GetLogos(item, series);
                entry.LibraryId = ItemLibraryResolver.Resolve(_libraryManager, item, series, episodeScans?.LibraryBySeries);
                entry.CustomTags = CustomTagsFor(item, series);
                entry.Leaving = GetLeaving(item);

                if (isContainer)
                {
                    var (firstEp, languages, partialLanguages, latestEpisodeAdded, latestEpisodeId, statusFacts, qualitySummary, qualityIds, subtitleLanguages, sdhLanguages) = ScanContainerEpisodes(item, episodeScans);
                    entry.QualitySummary = qualitySummary;
                    entry.QualityEpisodeIds = qualityIds;
                    entry.LatestEpisodeAdded = latestEpisodeAdded;
                    entry.LatestEpisodeId = latestEpisodeAdded == null ? null : latestEpisodeId;
                    statusFacts?.ApplyTo(entry);
                    if (qualitySummary?.NextPremiere is { } next && (entry.NextEpisodePremiere == null || next < entry.NextEpisodePremiere)) entry.NextEpisodePremiere = next;
                    if (firstEp != null)
                    {
                        if (entry.Genres == null || entry.Genres.Length == 0)
                        {
                            entry.Genres = firstEp.Genres;
                        }

                        // Keep representative streams for the default quality policy;
                        // language tags cover every episode (see ScanContainerEpisodes).
                        // The episode's own entry built the identical stream data
                        // when it ran earlier in this pass; share it (never mutated).
                        if (firstEp.StreamData != null)
                        {
                            entry.StreamData = firstEp.StreamData;
                            entry.Source = firstEp.NamingTags?.Source;
                            entry.Edition = firstEp.NamingTags?.Edition;
                        }
                        else if (firstEp.Item != null)
                        {
                            var (streams, sources, _, namingTags, _) = ExtractMediaData(firstEp.Item);
                            entry.Source = namingTags.Source;
                            entry.Edition = namingTags.Edition;
                            entry.StreamData = BuildStreamData(firstEp.Item, streams, sources);
                        }

                        entry.AudioLanguages = languages;
                        entry.PartialAudioLanguages = partialLanguages;
                        entry.SubtitleLanguages = subtitleLanguages;
                        entry.SdhSubtitleLanguages = sdhLanguages;
                    }

                    if (kind == BaseItemKind.Season && series != null)
                    {
                        // A season without genres of its own shows its series' (its score has nothing to do with it).
                        if (entry.Genres == null || entry.Genres.Length == 0)
                        {
                            entry.Genres = series.Genres;
                        }

                        // Scores and age rating the season does not have come from the series.
                        InheritFromSeries(entry, kind, series);
                    }

                    // For Season: store parent series TMDB ID + season number for user review key
                    if (kind == BaseItemKind.Season && item is MediaBrowser.Controller.Entities.TV.Season season)
                    {
                        if (series?.ProviderIds?.TryGetValue("Tmdb", out var seriesTmdb) == true)
                            entry.SeriesTmdbId = seriesTmdb;
                        entry.SeasonNumber = season.IndexNumber;
                    }
                }
                else if (kind == BaseItemKind.BoxSet)
                {
                    // A BoxSet has no media streams of its own; derive its language
                    // tags from the union of its manually-linked movie and series members.
                    (entry.AudioLanguages, entry.SubtitleLanguages, entry.SdhSubtitleLanguages, var newestMember) = GetCollectionLanguages(item, recordCollection);
                    // "Just Added" on a collection follows its newest member, never its own DateCreated:
                    // Jellyfin's automatic TMDB collections can be created again by a library scan.
                    entry.LatestEpisodeAdded = newestMember?.Added;
                    entry.LatestEpisodeId = newestMember?.Id;
                }
                else
                {
                    // A pending episode may be scanned by its parent before its own
                    // rebuild runs. Reuse that fresh scan just as parent scans do.
                    var (streams, sources, languages, namingTags, subtitles) = kind == BaseItemKind.Episode
                        && episodeScans != null && episodeScans.TryGetValue(item.Id, out var scannedEpisode)
                        && scannedEpisode.StreamData is { } scannedStreams
                        ? (scannedStreams.Streams ?? new List<TagMediaStream>(), scannedStreams.Sources ?? new List<TagMediaSource>(), scannedEpisode.Languages ?? Array.Empty<string>(), scannedEpisode.NamingTags ?? new MediaNamingTags(null, null), scannedEpisode.Subtitles ?? Array.Empty<string>())
                        : ExtractMediaData(item);
                    entry.Source = namingTags.Source;
                    entry.Edition = namingTags.Edition;
                    entry.StreamData = BuildStreamData(item, streams, sources);
                    entry.AudioLanguages = languages;
                    entry.SubtitleLanguages = subtitles;
                    entry.SdhSubtitleLanguages = SubtitleAccessibility.Languages(streams);

                    if (kind == BaseItemKind.Episode && episodeScans != null && item is MediaBrowser.Controller.Entities.TV.Episode scanned)
                    {
                        // Same "has streams" rule as ExtractEpisodeLanguages: the
                        // stream list only ever holds audio/video streams.
                        episodeScans[item.Id] = new EpisodeScan(streams.Any(s => s.Type is "Video" or "Audio") ? languages : null, entry.StreamData, EpisodePlacement.Of(scanned), namingTags, subtitles);
                    }

                    // Scores and age rating the episode does not have come from the series.
                    if (kind == BaseItemKind.Episode) InheritFromSeries(entry, kind, series);

                    // For Episode: store parent series TMDB ID + season/episode numbers for user review key
                    if (kind == BaseItemKind.Episode && item is MediaBrowser.Controller.Entities.TV.Episode ep)
                    {
                        if (series?.ProviderIds?.TryGetValue("Tmdb", out var seriesTmdb) == true)
                            entry.SeriesTmdbId = seriesTmdb;
                        entry.SeasonNumber = ep.ParentIndexNumber;
                        entry.EpisodeNumber = ep.IndexNumber;
                        if (episodeScans != null && episodeScans.Pending == null)
                        {
                            // The full build already records every placement. Resolve
                            // season boundaries after that pass, without N queries.
                            entry.EpisodeIndex = ep.ParentIndexNumber is { } sn && ep.IndexNumber is { } en
                                ? new TagEpisodeIndex { Season = sn, Episode = en, EpisodeEnd = TagEpisodeIndex.EndOf(en, ep.IndexNumberEnd) } : null;
                        }
                        else
                        {
                            entry.EpisodeIndex = BuildStatusEpisodeIndex(ep, null, out var statusSources, episodeScans);
                            entry.StatusEpisodeIds = statusSources;
                        }
                    }
                }

                return entry;
            }
            catch (Exception ex)
            {
                _logger.Warning($"[TagCache] Failed to build entry for {item.Id}: {ex.Message}");
                return null;
            }
        }

        /// <summary>
        /// Resolve an episode's season boundary without loading streams. Source ids
        /// include every sibling: hiding even a middle episode suppresses this
        /// aggregate through the same access-revision path as container facts.
        /// </summary>
        internal TagEpisodeIndex? BuildStatusEpisodeIndex(MediaBrowser.Controller.Entities.TV.Episode episode, JUser? user, out string[]? sources)
            => BuildStatusEpisodeIndex(episode, user, out sources, null);

        private TagEpisodeIndex? BuildStatusEpisodeIndex(MediaBrowser.Controller.Entities.TV.Episode episode, JUser? user, out string[]? sources, EpisodeScanMemo? memo)
        {
            sources = null;
            if (episode.ParentIndexNumber is not { } season || episode.IndexNumber is not { } number) return null;
            var end = TagEpisodeIndex.EndOf(number, episode.IndexNumberEnd);
            if (episode.SeasonId == Guid.Empty) return new TagEpisodeIndex { Season = season, Episode = number, EpisodeEnd = end };
            var siblings = StatusSiblings(episode.SeasonId, user, memo);
            sources = siblings.Sources;
            return new TagEpisodeIndex { Season = season, Episode = number, EpisodeEnd = end,
                IsLast = siblings.Episodes.Length > 0 ? (end ?? number) == siblings.Last : null };
        }

        /// <summary>One shared sibling query per affected season and update pass.</summary>
        private StatusSiblingFacts StatusSiblings(Guid seasonId, JUser? user, EpisodeScanMemo? memo)
        {
            if (memo != null && memo.StatusSiblings.TryGetValue(seasonId, out var known)) return known;
            var siblings = _libraryManager.GetItemList(new InternalItemsQuery(user)
            {
                ParentId = seasonId, Recursive = true, IsVirtualItem = false,
                IncludeItemTypes = new[] { BaseItemKind.Episode },
                DtoOptions = new DtoOptions(false) { EnableImages = false, EnableUserData = false },
            }).OfType<MediaBrowser.Controller.Entities.TV.Episode>().ToArray();
            var sourceSet = siblings.Select(e => e.Id.ToString("N")).ToHashSet(StringComparer.Ordinal);
            string[]? sources = null;
            // Preserve the published canonical array for an unchanged set. This
            // keeps independently rebuilt episodes sharing their siblings' list.
            foreach (var episode in siblings)
            {
                if (!_cache.TryGetValue(episode.Id.ToString("N"), out var old) || old.StatusEpisodeIds == null) continue;
                if (old.StatusEpisodeIds.Length == sourceSet.Count && sourceSet.SetEquals(old.StatusEpisodeIds)) sources = old.StatusEpisodeIds;
                break;
            }
            // Unchanged sets need no sorting; changed sets are sorted once per pass.
            sources ??= sourceSet.Order(StringComparer.Ordinal).ToArray();
            var facts = new StatusSiblingFacts(siblings, sources, siblings.Select(e => e.IndexNumberEnd ?? e.IndexNumber ?? -1).DefaultIfEmpty(-1).Max());
            if (memo != null) memo.StatusSiblings[seasonId] = facts;
            return facts;
        }

        /// <summary>Refresh sibling indexes and access contributors without probing their streams.</summary>
        private bool RefreshStatusSiblings(Guid seasonId, EpisodeScanMemo memo)
        {
            var siblings = StatusSiblings(seasonId, null, memo);
            var sources = siblings.Sources;
            // Lists are shared at build/load time. Compare each distinct previous
            // list once, rather than walking N contributors for each of N entries.
            var sameContributors = new Dictionary<string[], bool>();
            var changed = false;
            foreach (var episode in siblings.Episodes)
            {
                var key = episode.Id.ToString("N");
                if (!_cache.TryGetValue(key, out var old)) continue;
                var index = episode.ParentIndexNumber is { } season && episode.IndexNumber is { } number
                    ? new TagEpisodeIndex { Season = season, Episode = number, EpisodeEnd = TagEpisodeIndex.EndOf(number, episode.IndexNumberEnd),
                        IsLast = (TagEpisodeIndex.EndOf(number, episode.IndexNumberEnd) ?? number) == siblings.Last } : null;
                var sameSources = false;
                if (old.StatusEpisodeIds is { } previous)
                {
                    if (!sameContributors.TryGetValue(previous, out sameSources))
                    {
                        sameSources = ReferenceEquals(previous, sources) || previous.SequenceEqual(sources, StringComparer.Ordinal);
                        sameContributors[previous] = sameSources;
                    }
                }
                if (old.EpisodeIndex == index && sameSources) continue;
                var entry = old.Clone();
                entry.EpisodeIndex = index;
                entry.StatusEpisodeIds = sources;
                entry.LastUpdated = NextStamp();
                RaiseMaxLastUpdated(entry.LastUpdated);
                StoreEntry(key, entry);
                changed = true;
            }
            return changed;
        }

        /// <summary>
        /// A Jellyfin date (stored as UTC) in Unix milliseconds, or null when unset.
        /// </summary>
        internal static long? ToUnixMilliseconds(DateTime? value)
        {
            if (value is not { } date || date == default) return null;
            return new DateTimeOffset(DateTime.SpecifyKind(date, DateTimeKind.Utc)).ToUnixTimeMilliseconds();
        }

        /// <summary>
        /// Stream data for an entry, from the given item's extracted streams/sources.
        /// ItemPath is only kept when it names a file none of the sources already
        /// name: qualitytags.js reads both into the same signal list, so a
        /// duplicate adds bytes (a file name per item, on every full download)
        /// and nothing else.
        /// </summary>
        private static TagStreamData BuildStreamData(BaseItem item, List<TagMediaStream> streams, List<TagMediaSource> sources)
        {
            var itemPath = string.IsNullOrEmpty(item.Path) ? null : MediaNamingTags.FileName(item.Path);
            if (itemPath != null && sources.Exists(source => string.Equals(source.Path, itemPath, StringComparison.Ordinal)))
            {
                itemPath = null;
            }

            return new TagStreamData
            {
                Streams = streams,
                DistinctQualities = PosterTags.Resolution.QualityTagRules.DetectDistinct(streams),
                Sources = sources,
                ItemName = item.Name,
                RunTimeTicks = item.RunTimeTicks,
                ItemPath = itemPath
            };
        }

        /// <summary>
        /// <see cref="TagMediaSource.Revision"/>: 12 hex characters of a SHA-256 over the version's identity and every
        /// stream fact a device profile condition (<c>ProfileConditionValue</c>), codec or container check, or the
        /// Dolby Vision range decision can read, so a replaced or re-encoded file changes it even with the same id,
        /// path, codec and size. It is a hash of Jellyfin's metadata, not of the file's bytes; stream titles and
        /// other display-only fields are left out.
        /// </summary>
        internal static string MediaRevision(MediaBrowser.Model.Dto.MediaSourceInfo source)
        {
            var text = new System.Text.StringBuilder();
            static string N(object? value) => value is IFormattable formattable ? formattable.ToString(null, System.Globalization.CultureInfo.InvariantCulture) : value?.ToString() ?? string.Empty;
            for (var i = 0; i < SourceReaders.Length; i++)
            {
                if (i > 0) text.Append('|');
                text.Append(N(SourceReaders[i](source)));
            }

            foreach (var s in source.MediaStreams ?? new List<MediaStream>())
            {
                text.Append('\n');
                for (var i = 0; i < StreamReaders.Length; i++)
                {
                    if (i > 0) text.Append('|');
                    text.Append(N(StreamReaders[i](s)));
                }
            }
            return Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(text.ToString())))[..12];
        }

        /// <summary>
        /// The version facts <see cref="MediaRevision"/> hashes, in order: every one a device profile, container or
        /// codec check can read. The web client fingerprints a card without a Revision from the same list
        /// (js/tags/tag-direct-play.js INPUTS); tests/fixtures/direct-play-inputs.json holds both sides to it.
        /// </summary>
        internal static readonly string[] DirectPlaySourceFields =
        [
            "Id", "Path", "Container", "Size", "Bitrate", "RunTimeTicks", "Video3DFormat", "Protocol", "Timestamp", "DefaultAudioStreamIndex",
        ];

        /// <summary>The stream facts <see cref="MediaRevision"/> hashes for each stream of a version, in order (see <see cref="DirectPlaySourceFields"/>).</summary>
        internal static readonly string[] DirectPlayStreamFields =
        [
            "Index", "Type", "Codec", "CodecTag", "Profile", "Level", "BitDepth", "BitRate", "Width", "Height", "IsInterlaced",
            "RealFrameRate", "AverageFrameRate", "Channels", "ChannelLayout", "SampleRate", "VideoRangeType", "ColorTransfer", "PixelFormat",
            "Language", "IsDefault", "IsForced", "IsExternal", "IsAnamorphic", "RefFrames", "PacketLength", "IsAVC", "Rotation", "NalLengthSize",
            "DvProfile", "DvLevel", "DvBlSignalCompatibilityId", "BlPresentFlag", "ElPresentFlag", "RpuPresentFlag", "Hdr10PlusPresentFlag",
            "ColorPrimaries", "ColorSpace", "ColorRange", "IsHearingImpaired", "Path",
        ];

        private static readonly Func<MediaBrowser.Model.Dto.MediaSourceInfo, object?>[] SourceReaders = Readers<MediaBrowser.Model.Dto.MediaSourceInfo>(DirectPlaySourceFields);
        private static readonly Func<MediaStream, object?>[] StreamReaders = Readers<MediaStream>(DirectPlayStreamFields);

        /// <summary>
        /// Compiled property readers for <paramref name="names"/> (boxed values). A property this Jellyfin version
        /// lacks reads as null, the same as an unset one.
        /// </summary>
        private static Func<T, object?>[] Readers<T>(string[] names) => names.Select(name =>
        {
            var property = typeof(T).GetProperty(name, System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Instance);
            if (property == null) return (Func<T, object?>)(_ => null);
            var target = System.Linq.Expressions.Expression.Parameter(typeof(T));
            var read = System.Linq.Expressions.Expression.Convert(System.Linq.Expressions.Expression.Property(target, property), typeof(object));
            return System.Linq.Expressions.Expression.Lambda<Func<T, object?>>(read, target).Compile();
        }).ToArray();

        private (List<TagMediaStream>, List<TagMediaSource>, string[], MediaNamingTags, string[]) ExtractMediaData(BaseItem item)
        {
            var streams = new List<TagMediaStream>();
            var sources = new List<TagMediaSource>();
            var languages = new HashSet<string>();
            var namingTags = MediaNamingTags.FromPath(item.Path, item.Name, item.OriginalTitle);
            var subtitles = new HashSet<string>();

            try
            {
                var mediaSources = item.GetMediaSources(false);
                namingTags = MediaNamingTags.Detect(item.Path, mediaSources, item.Name, item.OriginalTitle);
                foreach (var source in mediaSources)
                {
                    // A source's Name is normally its file name without the
                    // extension. qualitytags.js only ever reads Name and Path
                    // into the same word-boundary regex signals, so a Name the
                    // Path already contains is dropped; one that says more
                    // (a version label) is kept.
                    var sourceName = MediaNamingTags.FileName(source.Name);
                    if (!string.IsNullOrEmpty(source.Path)
                        && string.Equals(sourceName, Path.GetFileNameWithoutExtension(MediaNamingTags.FileName(source.Path)), StringComparison.Ordinal))
                    {
                        sourceName = null;
                    }

                    var versionNaming = MediaNamingTags.Detect(item.Path, new[] { source }, item.Name, item.OriginalTitle);
                    sources.Add(new TagMediaSource
                    {
                        Id = source.Id,
                        Source = versionNaming.Source,
                        Edition = versionNaming.Edition,
                        RunTimeTicks = source.RunTimeTicks,
                        Path = string.IsNullOrEmpty(source.Path) ? null : MediaNamingTags.FileName(source.Path),
                        Name = sourceName,
                        Is3D = source.Video3DFormat != null ? true : null,
                        Bitrate = source.Bitrate,
                        Revision = MediaRevision(source),
                    });

                    foreach (var resolved in MediaStreamLanguageResolver.Resolve(source, item.Path, _languageCache))
                    {
                        var s = resolved.Stream;
                        var effectiveLanguage = resolved.Language;

                        // Subtitle tracks only feed SubtitleLanguages: one entry per
                        // language however many SDH tracks carry it. A forced track
                        // (signs, foreign dialogue) is not a subtitle option for the title.
                        if (s.Type == MediaStreamType.Subtitle)
                        {
                            if (!s.IsForced && NormalizeAudioLanguage(effectiveLanguage) is { } subtitle) subtitles.Add(subtitle);
                        }

                        if (s.Type != MediaStreamType.Subtitle && s.Type != MediaStreamType.Video && s.Type != MediaStreamType.Audio)
                            continue;

                        // A forced track is kept out of the subtitle facts entirely, so it cannot
                        // mark a full subtitle of its language SDH either.
                        if (s.Type == MediaStreamType.Subtitle && s.IsForced) continue;

                        // Only a video stream's range is read (for the HDR /
                        // Dolby Vision tag); an audio stream's is always
                        // "Unknown", which the client treats like no value.
                        var videoRangeType = s.Type == MediaStreamType.Video ? s.VideoRangeType.ToString() : null;
                        if (string.Equals(videoRangeType, "Unknown", StringComparison.Ordinal))
                        {
                            videoRangeType = null;
                        }

                        streams.Add(new TagMediaStream
                        {
                            Type = s.Type.ToString(),
                            SourceId = source.Id,
                            Language = effectiveLanguage,
                            Codec = s.Codec,
                            CodecTag = s.CodecTag,
                            Profile = s.Profile,
                            Height = s.Height,
                            Width = s.Width,
                            AspectRatio = s.AspectRatio,
                            RealFrameRate = s.RealFrameRate,
                            AverageFrameRate = s.AverageFrameRate,
                            IsInterlaced = s.IsInterlaced,
                            IsHearingImpaired = s.IsHearingImpaired,
                            Title = s.Title,
                            Channels = s.Channels,
                            ChannelLayout = s.ChannelLayout,
                            VideoRangeType = videoRangeType,
                            VideoRange = s.Type == MediaStreamType.Video ? PosterTags.Resolution.QualityTagRules.CoarseRange(videoRangeType, s.VideoRange.ToString()) : null,
                            DisplayTitle = s.DisplayTitle
                        });

                        // A commentary or audio-description track is not a dub.
                        if (s.Type == MediaStreamType.Audio && !Helpers.TrackRoles.IsSecondaryAudio(s.Title, s.DisplayTitle)
                            && NormalizeAudioLanguage(effectiveLanguage) is { } lang)
                        {
                            languages.Add(lang);
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                _logger.Warning($"[TagCache] Failed to extract media data for {item.Id}: {ex.Message}");
            }

            return (streams, sources, languages.ToArray(), namingTags, subtitles.ToArray());
        }

        /// <summary>
        /// Lower-cases a stream language for the tag cache, or returns null when
        /// the track carries no usable language (see <see cref="NormalizeStreamLanguage"/>).
        /// </summary>
        private static string? NormalizeAudioLanguage(string? language) => NormalizeStreamLanguage(language);

        /// <summary>
        /// Lower-cases an audio or subtitle stream language as the tag cache and
        /// the tag-data batch store it, or returns null when the track carries no
        /// usable language: empty, "und" (undetermined), "root", "mul" (several
        /// languages), "mis" (uncoded) or ISO 639-2's local-use range "qaa"–"qtz"
        /// (DVB's "original version" track is "qaa"), with or without a region.
        /// </summary>
        internal static string? NormalizeStreamLanguage(string? language)
        {
            if (string.IsNullOrEmpty(language)) return null;
            var lang = language.ToLowerInvariant();
            var end = lang.IndexOfAny(['-', '_']);
            var code = end < 0 ? lang : lang[..end];
            return code is "und" or "root" or "mul" or "mis" || (code.Length == 3 && code[0] == 'q' && code[1] is >= 'a' and <= 't' && code[2] is >= 'a' and <= 'z') ? null : lang;
        }

        /// <summary>
        /// Audio languages of one episode, or null when it has no audio/video
        /// streams at all (unprobed file, disc stub), and its subtitle languages
        /// (empty in that case). Same normalization as
        /// <see cref="ExtractMediaData"/>, without building the stream/source
        /// lists the container scan doesn't need.
        /// </summary>
        private (string[]? Audio, string[] Subtitles) ExtractEpisodeLanguages(BaseItem item)
        {
            var hasStreams = false;
            var languages = new HashSet<string>();
            var subtitles = new HashSet<string>();
            foreach (var source in item.GetMediaSources(false))
            {
                foreach (var resolved in MediaStreamLanguageResolver.Resolve(source, item.Path, _languageCache))
                {
                    var type = resolved.Stream.Type;
                    if (type == MediaStreamType.Subtitle)
                    {
                        if (!resolved.Stream.IsForced && NormalizeAudioLanguage(resolved.Language) is { } subtitle) subtitles.Add(subtitle);
                        continue;
                    }

                    if (type != MediaStreamType.Video && type != MediaStreamType.Audio) continue;

                    hasStreams = true;
                    if (type == MediaStreamType.Audio && !Helpers.TrackRoles.IsSecondaryAudio(resolved.Stream.Title, resolved.Stream.DisplayTitle)
                        && NormalizeAudioLanguage(resolved.Language) is { } lang)
                    {
                        languages.Add(lang);
                    }
                }
            }

            return hasStreams ? (languages.ToArray(), subtitles.ToArray()) : (null, Array.Empty<string>());
        }

        /// <summary>
        /// A container's audio-language union, its partial languages and its subtitle union, from its episodes in walk
        /// order (<see cref="ScanContainerEpisodes"/> and the per-user filter of a restricted container both feed it, so a
        /// user's languages come only from the episodes that user can see).
        /// </summary>
        private sealed class ContainerLanguages
        {
            private readonly bool _isSeason;
            private readonly Func<string, string> _identity;
            // Union keeps insertion order (deterministic for a stable library), so
            // the order-sensitive ContentEquals compare stays no-op on re-saves.
            private readonly HashSet<string> _union = new();
            // Subtitle languages: a plain union over the episodes with streams
            // (same insertion-order rule), with no partial list.
            private readonly HashSet<string> _subtitles = new();
            // Distinct per-episode identity sets: a series has a handful of
            // track layouts however many episodes it has, so these stay tiny.
            private readonly Dictionary<string, string[]> _regularSets = new(StringComparer.Ordinal);
            private readonly Dictionary<string, string[]> _specialSets = new(StringComparer.Ordinal);

            public ContainerLanguages(bool isSeason, Func<string, string> identity)
            {
                _isSeason = isSeason;
                _identity = identity;
            }

            /// <summary>One episode's contribution, in walk order; the result is the "usable streams" answer the representative pick needs.</summary>
            public bool Add(int? parentIndexNumber, string[]? languages, string[]? subtitles)
            {
                if (languages == null) return false; // no streams: not a tag source
                if (subtitles != null) _subtitles.UnionWith(subtitles);
                if (languages.Length == 0) return true; // streams but untagged audio: neutral

                _union.UnionWith(languages);
                var identities = languages.Select(_identity).Distinct().OrderBy(id => id, StringComparer.Ordinal).ToArray();
                var isSpecial = parentIndexNumber == 0 && !_isSeason;
                (isSpecial ? _specialSets : _regularSets).TryAdd(string.Join('|', identities), identities);
                return true;
            }

            public (string[] Languages, string[]? Partial, string[] Subtitles) Result()
            {
                // Two regional variants are separate dubs only when some episode
                // carries both as separate tracks; otherwise they're one dub tagged
                // differently from one release to the next.
                var separateDubs = new HashSet<string>(StringComparer.Ordinal);
                foreach (var set in _regularSets.Values.Concat(_specialSets.Values))
                {
                    for (var i = 0; i < set.Length; i++)
                    {
                        for (var j = i + 1; j < set.Length; j++)
                        {
                            if (SubtagVariants(set[i], set[j])) separateDubs.Add(set[i] + "|" + set[j]);
                        }
                    }
                }

                var counted = _regularSets.Count > 0 ? _regularSets.Values : _specialSets.Values;
                var partial = _union
                    .Where(lang =>
                    {
                        var identity = _identity(lang);
                        return !counted.All(set => Covers(set, identity, separateDubs));
                    })
                    .ToArray();
                return (_union.ToArray(), partial.Length > 0 ? partial : null, _subtitles.ToArray());
            }
        }

        /// <summary>
        /// One pass over a Series/Season's episodes: picks the representative
        /// episode (same rule as <see cref="TagEpisodeSelector.GetFirstEpisode"/>)
        /// and aggregates audio languages across every episode with streams.
        /// Returns the union as <c>Languages</c> and, as <c>Partial</c>, the
        /// languages missing from at least one episode — so the card can show a
        /// dub that only covers part of the show differently from one that covers
        /// all of it (#557). <c>Partial</c> is null when every language is full.
        /// Specials don't count against a Series' full languages (an untranslated
        /// special shouldn't demote a complete dub) unless the container is the
        /// Specials season itself or the series has nothing but specials. Episodes
        /// whose audio has no language tag are neutral: an untagged track says
        /// nothing about which language it is, so it neither adds to the union nor
        /// marks every other language as partial.
        /// The "on every episode" test is <see cref="Covers"/> over
        /// <see cref="LanguageIdentity"/>, not raw-code equality: one season
        /// tagged "eng" and the next "en" (or "fr-FR" vs "fre") is still one
        /// complete English/French dub, while an "es-ES" track that sits next to
        /// "es-419" on some episodes stays partial even if "es-419" is on all.
        /// <paramref name="episodeScans"/> is the pass's per-episode memo (see
        /// <see cref="BuildEntryForItem"/>); episodes missing from it are taken
        /// from their live cache entry when the pass allows it (see
        /// <see cref="EpisodeScanMemo"/>) or read here, and recorded for the
        /// next container. In the full build the episodes come from the memo's
        /// <see cref="EpisodeScanMemo.ContainerIndex"/> rather than a query per
        /// container (except for its <see cref="ContainerEpisodeIndex.PagedScan"/>
        /// containers); both walks feed the same per-episode step in the same
        /// order, so they produce the same entry.
        /// </summary>
        private (RepresentativeEpisode? FirstEpisode, string[] Languages, string[]? Partial, long? LatestAdded, string? LatestEpisodeId, StatusTagsEpisodeFacts? StatusFacts, TagQualitySummary? QualitySummary, string[]? QualityIds, string[] Subtitles, string[] SdhSubtitles) ScanContainerEpisodes(
            BaseItem container,
            EpisodeScanMemo? episodeScans, JUser? user = null)
        {
            episodeScans ??= new EpisodeScanMemo();
            var qualityEpisodes = new List<SeriesQualityAggregation.Episode>();
            // Status Tags schedule/milestone facts over the same walk (newest
            // aired episode, season premiere, a season's added span).
            var statusFacts = new StatusTagsEpisodeFacts(
                container is MediaBrowser.Controller.Entities.TV.Season,
                (container as MediaBrowser.Controller.Entities.TV.Season)?.IndexNumber);

            // Newest DateCreated over every episode the walk visits (with or
            // without streams), for the Status Tags "New Episode" badge, and the
            // episode it came from (the per-user filter drops the date for a
            // user who can't see that episode, see GetCacheForUserCore).
            DateTime? latestAdded = null;
            Guid latestId = Guid.Empty;
            void NoteAdded(Guid id, DateTime dateCreated)
            {
                if (dateCreated != default && (latestAdded == null || dateCreated > latestAdded))
                {
                    latestAdded = dateCreated;
                    latestId = id;
                }
            }

            var containerIsSeason = container is MediaBrowser.Controller.Entities.TV.Season;
            var containerLanguages = new ContainerLanguages(containerIsSeason, LanguageIdentity);
            bool Accumulate(int? parentIndexNumber, string[]? languages, string[]? subtitles) => containerLanguages.Add(parentIndexNumber, languages, subtitles);

            try
            {
                RepresentativeEpisode? firstEp;
                if (episodeScans?.ContainerIndex is { } index && !index.PagedScan.Contains(container.Id))
                {
                    // Full build: the container's episodes come from the index, in
                    // the order its scan would have returned them, and every one of
                    // them already has its memo record (or is a Late episode, read
                    // here exactly as the scan's callback below would).
                    var members = index.Members.TryGetValue(container.Id, out var ids) ? ids : new List<Guid>();
                    var first = TagEpisodeSelector.SelectRepresentative(
                        members.Select(id => ReadIndexedEpisode(id, index, episodeScans)),
                        containerIsSeason,
                        episode => episode.ParentIndexNumber,
                        episode =>
                        {
                            qualityEpisodes.Add(new(episode.Id.ToString("N"), ToUnixMilliseconds(episode.PremiereDate), episode.StreamData, episode.NamingTags?.Source, episode.NamingTags?.Edition));
                            NoteAdded(episode.Id, episode.DateCreated);
                            statusFacts.Note(episode.Id, episode.DateCreated, episode.PremiereDate, episode.ParentIndexNumber, episode.IndexNumber, episode.IndexNumberEnd);
                            return Accumulate(episode.ParentIndexNumber, episode.Languages, episode.Subtitles);
                        });
                    firstEp = first == null ? null : new RepresentativeEpisode(first.Genres, first.StreamData, first.Item, first.NamingTags);
                }
                else
                {
                    var first = TagEpisodeSelector.ScanEpisodes(_libraryManager, container, user, episode =>
                    {
                        NoteAdded(episode.Id, episode.DateCreated);
                        statusFacts.Note(episode.Id, episode.DateCreated, episode.PremiereDate, episode.ParentIndexNumber, episode.IndexNumber, (episode as MediaBrowser.Controller.Entities.TV.Episode)?.IndexNumberEnd);
                        string[]? languages;
                        string[]? subtitles;
                        TagStreamData? qualityStreams;
                        MediaNamingTags? qualityNaming;
                        if (episodeScans != null && episodeScans.TryGetValue(episode.Id, out var scan))
                        {
                            languages = scan.Languages;
                            subtitles = scan.Subtitles;
                            qualityStreams = scan.StreamData;
                            qualityNaming = scan.NamingTags;
                        }
                        else if (episodeScans?.Pending != null
                            && !episodeScans.Pending.Contains(episode.Id)
                            && _cache.TryGetValue(episode.Id.ToString("N"), out var cached)
                            && string.Equals(cached.Type, "Episode", StringComparison.Ordinal))
                        {
                            // Same "has streams" rule as the episode's own build: its
                            // stream list only ever holds audio/video streams.
                            languages = cached.StreamData?.Streams?.Any(s => s.Type is "Video" or "Audio") == true ? cached.AudioLanguages ?? Array.Empty<string>() : null;
                            subtitles = cached.SubtitleLanguages;
                            qualityStreams = cached.StreamData;
                            qualityNaming = new(cached.Source, cached.Edition);
                            episodeScans[episode.Id] = new EpisodeScan(languages, cached.StreamData, NamingTags: new(cached.Source, cached.Edition), Subtitles: subtitles);
                        }
                        else
                        {
                            var (streams, sources, audioLanguages, namingTags, extractedSubtitles) = ExtractMediaData(episode);
                            languages = streams.Any(s => s.Type is "Video" or "Audio") ? audioLanguages : null;
                            subtitles = extractedSubtitles;
                            qualityStreams = BuildStreamData(episode, streams, sources);
                            qualityNaming = namingTags;
                            if (episodeScans != null) episodeScans[episode.Id] = new EpisodeScan(languages, qualityStreams, NamingTags: namingTags, Subtitles: subtitles);
                        }

                        qualityEpisodes.Add(new(episode.Id.ToString("N"), ToUnixMilliseconds(episode.PremiereDate), qualityStreams, qualityNaming?.Source, qualityNaming?.Edition));
                        return Accumulate(episode.ParentIndexNumber, languages, subtitles);
                    }, stopAtFirstRegular: false);

                    // Stream data the pass already built for this episode (its own
                    // entry, or the live cache entry recorded above), if any.
                    firstEp = first == null
                        ? null
                        : new RepresentativeEpisode(
                            first.Genres,
                            episodeScans != null && episodeScans.TryGetValue(first.Id, out var firstScan) ? firstScan.StreamData : null,
                            first,
                            episodeScans != null && episodeScans.TryGetValue(first.Id, out var namingScan) ? namingScan.NamingTags : null);
                }

                var (languagesUnion, partial, subtitleLanguages) = containerLanguages.Result();
                return (firstEp, languagesUnion, partial, ToUnixMilliseconds(latestAdded), latestAdded == null ? null : latestId.ToString("N"), statusFacts,
                    SeriesQualityAggregation.Build(qualityEpisodes), qualityEpisodes.Select(episode => episode.Id).ToArray(), subtitleLanguages,
                    qualityEpisodes.SelectMany(episode => SubtitleAccessibility.Languages(episode.Streams?.Streams)).Distinct(StringComparer.Ordinal).ToArray());
            }
            catch (Exception ex)
            {
                _logger.Warning($"[TagCache] Failed to scan episodes for {container.Id}: {ex.Message}");
                return (null, Array.Empty<string>(), null, null, null, null, null, null, Array.Empty<string>(), Array.Empty<string>());
            }
        }

        /// <summary>
        /// What a container's scan callback reads from one of its episodes, in
        /// the full build (see <see cref="ReadIndexedEpisode"/>).
        /// </summary>
        private sealed record IndexedEpisode(Guid Id, int? ParentIndexNumber, string[]? Languages, string[] Genres, TagStreamData? StreamData, BaseItem? Item, DateTime DateCreated, DateTime? PremiereDate, int? IndexNumber, MediaNamingTags? NamingTags, string[]? Subtitles, int? IndexNumberEnd = null);

        /// <summary>
        /// One indexed episode as the scan callback in
        /// <see cref="ScanContainerEpisodes"/> would see it: the memo record its
        /// own entry left, or — for a Late episode no earlier container has read
        /// yet — its audio languages read now and recorded for the next
        /// container, the same as the callback does for an episode it can't find
        /// in the memo (a read that throws fails this container's scan, as it
        /// did there). Safe to call from parallel container builds.
        /// </summary>
        private IndexedEpisode ReadIndexedEpisode(Guid id, ContainerEpisodeIndex index, EpisodeScanMemo episodeScans)
        {
            index.Late.TryGetValue(id, out var late);
            if (episodeScans.TryGetValue(id, out var scan) && scan.Placement is { } placement)
            {
                return new IndexedEpisode(id, placement.ParentIndexNumber, scan.Languages, placement.Genres, scan.StreamData, late, placement.DateCreated, placement.PremiereDate, placement.IndexNumber, scan.NamingTags, scan.Subtitles, placement.IndexNumberEnd);
            }

            // The index only lists episodes that have a placement or a Late item.
            var episode = late ?? throw new InvalidOperationException($"Episode {id} is missing from the container index");
            var (streams, sources, audioLanguages, namingTags, subtitles) = ExtractMediaData(episode);
            var languages = streams.Any(s => s.Type is "Video" or "Audio") ? audioLanguages : null;
            var streamData = BuildStreamData(episode, streams, sources);
            episodeScans[id] = new EpisodeScan(languages, streamData, EpisodePlacement.Of(episode), namingTags, subtitles);
            return new IndexedEpisode(id, episode.ParentIndexNumber, languages, episode.Genres, streamData, episode, episode.DateCreated, episode.PremiereDate, episode.IndexNumber, namingTags, subtitles, episode.IndexNumberEnd);
        }

        /// <summary>
        /// Files every non-virtual episode under the Series/Season entries the
        /// full build is about to create, in the order each container's own scan
        /// (<see cref="TagEpisodeSelector.ScanEpisodes"/>) returns them, with one
        /// ordered library-wide id query instead of a paged query per container.
        /// Each of those hydrated its episodes again and filtered on an ancestor
        /// id across the library's episode rows, so their total cost grew with
        /// containers x library episodes (most of a 58k-item build).
        /// <para>
        /// Membership is the scan's own: a recursive ParentId query on a Series
        /// or Season is rewritten by Jellyfin into an AncestorIds filter on that
        /// one id, and an episode's ancestor rows are written with the episode
        /// (<c>Episode.GetAncestorIds</c> at save time): every item up its
        /// ParentId chain, plus its <c>SeasonId</c> (the season it is filed
        /// under even when it sits directly in the series folder). Both are
        /// stored columns, read here from the episode pass's memo; the chain's
        /// folders are the containers themselves (their ParentId read from one
        /// light hydration) and, above or between them, a few library folders
        /// resolved through Jellyfin's item cache. Episodes with no memo record
        /// (no entry of their own this pass, e.g. added after the id query) are
        /// hydrated here and kept as <see cref="ContainerEpisodeIndex.Late"/>,
        /// standing in for the scan's own hydration of them.
        /// </para>
        /// </summary>
        private ContainerEpisodeIndex BuildContainerEpisodeIndex(IReadOnlyList<Guid> containerIds, EpisodeScanMemo episodeScans, CancellationToken cancellationToken)
        {
            // Same library filter as the build's id queries: episodes of an excluded
            // library belong to no container this build makes, and would otherwise all
            // be hydrated below as late episodes.
            var orderedIds = TagEpisodeSelector.GetOrderedEpisodeIds(_libraryManager, IncludedLibraryIds());

            var late = new Dictionary<Guid, MediaBrowser.Controller.Entities.TV.Episode>();
            var lateIds = orderedIds.Where(id => !(episodeScans.TryGetValue(id, out var scan) && scan.Placement != null)).ToList();
            foreach (var page in HydrateInPages(lateIds, cancellationToken))
            {
                foreach (var item in page)
                {
                    if (item is MediaBrowser.Controller.Entities.TV.Episode episode) late[episode.Id] = episode;
                }
            }

            var containerSet = containerIds.ToHashSet();
            var parentOf = new Dictionary<Guid, Guid>();
            foreach (var page in HydrateInPages(containerIds, cancellationToken))
            {
                foreach (var item in page) parentOf[item.Id] = item.ParentId;
            }

            // Containers on a folder's ParentId chain (the folder included),
            // nearest first; memoized per folder, so a season's episodes walk it once.
            var chains = new Dictionary<Guid, Guid[]>();
            Guid[] ContainersOnChain(Guid folderId)
            {
                var path = new List<Guid>();
                var tail = Array.Empty<Guid>();
                for (var id = folderId; id != Guid.Empty;)
                {
                    if (chains.TryGetValue(id, out var known))
                    {
                        tail = known;
                        break;
                    }

                    // Jellyfin's own walk (BaseItem.GetParents) has no guard; a
                    // cycle or absurd depth here just ends the chain.
                    if (path.Count >= 64 || path.Contains(id)) break;
                    path.Add(id);
                    id = ParentIdOf(id);
                }

                for (var i = path.Count - 1; i >= 0; i--)
                {
                    if (containerSet.Contains(path[i])) tail = tail.Prepend(path[i]).ToArray();
                    chains[path[i]] = tail;
                }

                return path.Count > 0 ? chains[folderId] : tail;
            }

            // Same lookup BaseItem.GetParent does; an unresolvable parent ends the chain there too.
            Guid ParentIdOf(Guid id)
            {
                if (!parentOf.TryGetValue(id, out var parentId))
                {
                    try
                    {
                        parentId = _libraryManager.GetItemById(id)?.ParentId ?? Guid.Empty;
                    }
                    catch (Exception ex)
                    {
                        _logger.Warning($"[TagCache] Failed to resolve folder {id} while grouping episodes: {ex.Message}");
                        parentId = Guid.Empty;
                    }

                    parentOf[id] = parentId;
                }

                return parentId;
            }

            var placed = new List<(Guid Id, EpisodePlacement Placement)>(orderedIds.Count);
            var placementOf = new Dictionary<Guid, EpisodePlacement>(orderedIds.Count);
            foreach (var id in orderedIds)
            {
                if (episodeScans.TryGetValue(id, out var scan) && scan.Placement is { } recorded)
                {
                    placed.Add((id, recorded));
                    placementOf[id] = recorded;
                }
                else if (late.TryGetValue(id, out var episode))
                {
                    var placement = EpisodePlacement.Of(episode);
                    placed.Add((id, placement));
                    placementOf[id] = placement;
                }

                // Otherwise gone since the id query (or not loadable): no scan would return it.
            }

            // Episodes the sort ranks equal (e.g. two versions of one episode,
            // stored as separate items) have no order of their own in the id
            // query. A container's scan loads its items with their provider
            // rows joined in (TagEpisodeSelector's scan options keep that join
            // for this reason), and Entity Framework orders
            // such a query by the item key after the requested keys, so within
            // its page the scan returned them by id (as stored: the GUID's
            // string form, which orders the same in either letter case). Do the
            // same here, so the representative and the language order match.
            // That only holds within one page: the page's LIMIT is applied
            // before the key ordering, so which of a tied run lands on each
            // side of a page boundary is up to the database (see PagedScan below).
            for (var start = 0; start < placed.Count;)
            {
                var end = start + 1;
                while (end < placed.Count && placed[end].Placement.SortsEqualTo(placed[start].Placement)) end++;
                if (end - start > 1)
                {
                    placed.Sort(start, end - start, Comparer<(Guid Id, EpisodePlacement Placement)>.Create(
                        (a, b) => string.CompareOrdinal(a.Id.ToString("D"), b.Id.ToString("D"))));
                }

                start = end;
            }

            var members = new Dictionary<Guid, List<Guid>>();
            void Add(Guid containerId, Guid episodeId)
            {
                if (!members.TryGetValue(containerId, out var list)) members[containerId] = list = new List<Guid>();
                list.Add(episodeId);
            }

            foreach (var (id, placement) in placed)
            {
                var chain = placement.ParentId == Guid.Empty ? Array.Empty<Guid>() : ContainersOnChain(placement.ParentId);
                foreach (var containerId in chain) Add(containerId, id);
                if (placement.SeasonId != Guid.Empty
                    && containerSet.Contains(placement.SeasonId)
                    && Array.IndexOf(chain, placement.SeasonId) < 0)
                {
                    Add(placement.SeasonId, id);
                }
            }

            // A tied run that starts on one page of a container's scan and ends
            // on the next can come back in either order across the boundary, so
            // its id order above isn't necessarily the scan's. Only those
            // containers (a run inside one page is fully on that page, so its
            // order there is the id order) are left to their own paged scan,
            // which gives them exactly the entry it always did. A tie needs the
            // same premiere date and sort name (which carries the season and
            // episode numbers), in practice several versions of one episode, and
            // must also cross a 50-episode boundary, so this is rare.
            var pagedScan = new HashSet<Guid>();
            foreach (var (containerId, list) in members)
            {
                for (var start = 0; start < list.Count;)
                {
                    var end = start + 1;
                    while (end < list.Count && placementOf[list[end]].SortsEqualTo(placementOf[list[start]])) end++;
                    if (start / TagEpisodeSelector.ScanPageSize != (end - 1) / TagEpisodeSelector.ScanPageSize)
                    {
                        pagedScan.Add(containerId);
                        break;
                    }

                    start = end;
                }
            }

            return new ContainerEpisodeIndex(members, late, pagedScan);
        }

        /// <summary>
        /// Whether an episode whose audio has the given (ordinal-sorted)
        /// <see cref="LanguageIdentity"/> set carries <paramref name="identity"/>:
        /// the same identity, or the same base language unless both sides name
        /// different region/script subtags that <paramref name="separateDubs"/>
        /// (sorted "a|b" pairs) proves are different dubs. A bare "fre" says
        /// nothing about the region, so it matches "fr-FR" and "fr-CA"; "es-419"
        /// on every episode doesn't complete an "es-ES" track that shares
        /// episodes with it.
        /// </summary>
        private static bool Covers(string[] episodeIdentities, string identity, HashSet<string> separateDubs)
        {
            foreach (var other in episodeIdentities)
            {
                if (string.Equals(other, identity, StringComparison.Ordinal)) return true;
                if (!string.Equals(BaseOf(other), BaseOf(identity), StringComparison.Ordinal)) continue;
                if (!SubtagVariants(other, identity)) return true; // one side is bare

                var pair = string.CompareOrdinal(other, identity) < 0 ? other + "|" + identity : identity + "|" + other;
                if (!separateDubs.Contains(pair)) return true;
            }

            return false;
        }

        /// <summary>
        /// Two different identities of the same base language that both carry a
        /// region/script subtag ("es-419" and "es-es").
        /// </summary>
        private static bool SubtagVariants(string a, string b)
        {
            return a.IndexOf('-') > 0
                && b.IndexOf('-') > 0
                && !string.Equals(a, b, StringComparison.Ordinal)
                && string.Equals(BaseOf(a), BaseOf(b), StringComparison.Ordinal);
        }

        /// <summary>
        /// Base language of a <see cref="LanguageIdentity"/> ("pt-br" → "pt").
        /// </summary>
        private static string BaseOf(string identity)
        {
            var dash = identity.IndexOf('-');
            return dash > 0 ? identity[..dash] : identity;
        }

        /// <summary>
        /// Canonical identity of a stream language code, for deciding whether two
        /// episodes carry "the same" dub. Files are tagged inconsistently — ISO
        /// 639-2 from Jellyfin's probe ("eng", "ger"/"deu") next to Matroska
        /// BCP-47 ("en", "de-DE") — so the base is mapped through Jellyfin's
        /// culture table to its two-letter code and any subtag is kept, lower-cased
        /// ("fre" → "fr", "fr-FR" → "fr-fr"). Unknown codes, and ones such as "zxx"
        /// with no two-letter form, stay as their lower-cased selves so they still
        /// compare consistently with themselves.
        /// </summary>
        private string LanguageIdentity(string code)
        {
            return _languageIdentities.GetOrAdd(code, static (raw, localization) =>
            {
                var lowered = raw.ToLowerInvariant();
                var dash = lowered.IndexOf('-');
                var baseCode = dash > 0 ? lowered[..dash] : lowered;
                var subtag = dash > 0 ? lowered[dash..] : string.Empty;
                try
                {
                    var twoLetter = localization.FindLanguageInfo(baseCode)?.TwoLetterISOLanguageName;
                    if (!string.IsNullOrEmpty(twoLetter))
                    {
                        // A few culture rows carry a region of their own ("pob" → "pt-br").
                        twoLetter = twoLetter.ToLowerInvariant();
                        return twoLetter.Contains('-', StringComparison.Ordinal) ? twoLetter : twoLetter + subtag;
                    }
                }
                catch
                {
                    // A lookup failure only costs canonicalization for this code.
                }

                return lowered;
            }, _localization);
        }

        /// <summary>
        /// Hydrate library items for the given ids in fixed-size pages
        /// (<see cref="HydrationPageSize"/>). Only one page of full BaseItems is
        /// referenced at a time, which keeps full builds and reconciliation
        /// memory-bounded on arbitrarily large libraries. An id that no longer
        /// resolves (deleted between the id query and its page) is simply absent
        /// from the returned page.
        /// Items are loaded with <see cref="HydrationOptions"/>: the stored
        /// columns plus provider ids, which is everything an entry reads.
        /// </summary>
        private IEnumerable<IReadOnlyList<BaseItem>> HydrateInPages(IReadOnlyList<Guid> ids, CancellationToken cancellationToken)
        {
            for (var offset = 0; offset < ids.Count; offset += HydrationPageSize)
            {
                cancellationToken.ThrowIfCancellationRequested();

                var count = Math.Min(HydrationPageSize, ids.Count - offset);
                var pageIds = new Guid[count];
                for (var i = 0; i < count; i++)
                {
                    pageIds[i] = ids[offset + i];
                }

                yield return _libraryManager.GetItemList(new InternalItemsQuery { ItemIds = pageIds, DtoOptions = HydrationOptions });
            }
        }

        /// <summary>
        /// All Season items of a series, for the reconcile sweep's parent repair.
        /// Query failures propagate — the caller logs them and requeues what it
        /// can, so swallowing here would silently disable that retry path.
        /// </summary>
        private IReadOnlyList<BaseItem> GetSeasonsOfSeries(Guid seriesId)
        {
            // IsVirtualItem must match the build/sweep queries: including a
            // virtual season here would add an entry the next sweep's live-id
            // set (virtual-excluded) doesn't contain, so it would be removed,
            // trigger this repair again, and churn the cache version forever.
            return _libraryManager.GetItemList(new InternalItemsQuery
            {
                ParentId = seriesId,
                IncludeItemTypes = new[] { BaseItemKind.Season },
                IsVirtualItem = false,
                Recursive = true
            });
        }

        /// <summary>
        /// Union of audio languages, and of subtitle languages, across a BoxSet's
        /// linked movie and series members.
        /// LinkedChildren is a manual join (not a parent pointer), so this is
        /// resolved live rather than tracked per member. Membership edits re-enqueue
        /// the BoxSet itself (see TagCacheMonitor); a member whose languages change or
        /// which is removed queues the collections built from it (see
        /// QueueCollectionsOfChangedMembers and <see cref="_collectionMembers"/>, which
        /// this records). <c>NewestMember</c> is the most recently added member of any kind the
        /// cache holds, outside the excluded libraries (its DateCreated in Unix ms and its key), or
        /// null. A movie or series whose added date changes queues the collection the same way.
        /// </summary>
        private (string[] Audio, string[] Subtitles, string[] SdhSubtitles, (long Added, string Id)? NewestMember) GetCollectionLanguages(BaseItem collection, bool record = true)
        {
            try
            {
                if (collection is not Folder folder) return (Array.Empty<string>(), Array.Empty<string>(), Array.Empty<string>(), null);

                var languages = new HashSet<string>();
                var subtitles = new HashSet<string>();
                var sdh = new HashSet<string>();
                var members = new List<Guid>();
                var entryless = new Dictionary<Guid, string>();
                (long Added, string Id)? newest = null;
                var linked = folder.GetLinkedChildren();
                // A folder-based box set holds its members as real children, not links.
                foreach (var member in linked.Concat(FolderChildren(folder)))
                {
                    if (IsDatedCollectionMember(member) && !IsInExcludedLibrary(member)
                        && ToUnixMilliseconds(member.DateCreated) is { } added && (newest == null || added > newest.Value.Added))
                    {
                        newest = (added, member.Id.ToString("N").ToLowerInvariant());
                    }
                }

                foreach (var member in linked)
                {
                    if (member.GetBaseItemKind() is not (BaseItemKind.Movie or BaseItemKind.Series)) continue;
                    members.Add(member.Id);
                    var (memberAudio, memberSubtitles, memberSdh, hasEntry) = MemberLanguages(member);
                    languages.UnionWith(memberAudio);
                    subtitles.UnionWith(memberSubtitles);
                    sdh.UnionWith(memberSdh);
                    if (!hasEntry) entryless[member.Id] = LanguageFingerprint(memberAudio, memberSubtitles, memberSdh);
                }

                // Only a build whose entry the cache stores records what it read: an on-demand
                // build (a native poster) racing a load or a rebuild must not stand for it.
                if (!record) return (languages.ToArray(), subtitles.ToArray(), sdh.ToArray(), newest);
                var collectionKey = collection.Id.ToString("N").ToLowerInvariant();
                _collectionEntrylessLanguages[collectionKey] = entryless;
                if (SetCollectionMembers(collectionKey, members.ToArray()))
                {
                    Interlocked.Exchange(ref _collectionMembersDirty, 1);
                }

                if (_collectionsAwaitingBuild.TryRemove(collectionKey, out _) && _collectionsAwaitingBuild.IsEmpty)
                {
                    // The last collection of the one-time repair: the index can be saved now.
                    Interlocked.Exchange(ref _collectionMembersDirty, 1);
                }

                return (languages.ToArray(), subtitles.ToArray(), sdh.ToArray(), newest);
            }
            catch (Exception ex)
            {
                _logger.Warning($"[TagCache] Failed to get collection languages for {collection.Id}: {ex.Message}");
                return (Array.Empty<string>(), Array.Empty<string>(), Array.Empty<string>(), null);
            }
        }

        /// <summary>
        /// Whether a collection member's added date can stand for the collection's "Just Added": a kind the
        /// cache holds, so it gets an entry of its own (built already or not; the per-user filter reads it
        /// later). Never another collection: its own date is reset when a tool creates it again.
        /// </summary>
        /// <param name="member">A linked or real child of a BoxSet.</param>
        internal static bool IsDatedCollectionMember(BaseItem member) =>
            member.GetBaseItemKind() is var kind && kind != BaseItemKind.BoxSet && TaggableTypes.Contains(kind);

        /// <summary>A folder's real (not linked) children, or none when they cannot be read.</summary>
        private IEnumerable<BaseItem> FolderChildren(Folder folder)
        {
            try
            {
                return folder.Children?.ToArray() ?? Array.Empty<BaseItem>();
            }
            catch (Exception ex)
            {
                _logger.Warning($"[TagCache] Failed to read the children of collection {folder.Id}: {ex.Message}");
                return Array.Empty<BaseItem>();
            }
        }

        /// <summary>
        /// The audio, subtitle and SDH languages one Movie or Series member adds to a
        /// collection: a movie's own streams; a series' cache entry (from the full build in
        /// progress, else the published cache), or its episodes' streams when it has none
        /// (a series in an excluded library, or not built yet). <c>HasEntry</c> is false
        /// when the member has no cache entry of its own.
        /// </summary>
        private (IEnumerable<string> Audio, IEnumerable<string> Subtitles, IEnumerable<string> Sdh, bool HasEntry) MemberLanguages(BaseItem member)
        {
            var key = member.Id.ToString("N").ToLowerInvariant();
            if (member.GetBaseItemKind() == BaseItemKind.Movie)
            {
                var (streams, _, audio, _, subtitles) = ExtractMediaData(member);
                return (audio, subtitles, SubtitleAccessibility.Languages(streams), (_buildingCache ?? _cache).ContainsKey(key));
            }

            if ((_buildingCache ?? _cache).TryGetValue(key, out var seriesEntry) && seriesEntry.AudioLanguages != null)
            {
                return (seriesEntry.AudioLanguages, seriesEntry.SubtitleLanguages ?? Array.Empty<string>(), seriesEntry.SdhSubtitleLanguages ?? Array.Empty<string>(), true);
            }

            var audioSet = new HashSet<string>();
            var subtitleSet = new HashSet<string>();
            var sdhSet = new HashSet<string>();
            var episodes = _libraryManager.GetItemList(new InternalItemsQuery
            {
                ParentId = member.Id,
                IncludeItemTypes = new[] { BaseItemKind.Episode },
                IsVirtualItem = false,
                Recursive = true
            });
            foreach (var episode in episodes)
            {
                var (episodeStreams, _, episodeLanguages, _, episodeSubtitles) = ExtractMediaData(episode);
                sdhSet.UnionWith(SubtitleAccessibility.Languages(episodeStreams));
                audioSet.UnionWith(episodeLanguages ?? Array.Empty<string>());
                subtitleSet.UnionWith(episodeSubtitles);
            }

            return (audioSet, subtitleSet, sdhSet, (_buildingCache ?? _cache).ContainsKey(key));
        }

        /// <summary>An order-independent key for a member's language facts.</summary>
        private static string LanguageFingerprint(IEnumerable<string> audio, IEnumerable<string> subtitles, IEnumerable<string> sdh) =>
            string.Join(",", audio.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal)) + "|"
            + string.Join(",", subtitles.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal)) + "|"
            + string.Join(",", sdh.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal));

        /// <summary>
        /// Record a collection member that has no entry of its own when its languages differ
        /// from those any of its collections was last built with (or that collection did not
        /// read it as entry-less). Only for an item some cached collection was built from;
        /// reads its streams.
        /// </summary>
        private void RecordEntrylessMember(BaseItem item)
        {
            if (!_memberCollections.TryGetValue(item.Id, out var collections) || collections.Length == 0) return;
            var (audio, subtitles, sdh, _) = MemberLanguages(item);
            var fingerprint = LanguageFingerprint(audio, subtitles, sdh);
            foreach (var collectionKey in collections)
            {
                if (!_collectionEntrylessLanguages.TryGetValue(collectionKey, out var builtWith)
                    || !builtWith.TryGetValue(item.Id, out var before) || before != fingerprint)
                {
                    _collectionMemberChanges.TryAdd(item.Id.ToString("N").ToLowerInvariant(), false);
                    return;
                }
            }
        }

        private BaseItem? GetParentSeries(BaseItem item)
        {
            try
            {
                Guid? seriesId = null;
                if (item is MediaBrowser.Controller.Entities.TV.Episode ep)
                    seriesId = ep.SeriesId;
                else if (item is MediaBrowser.Controller.Entities.TV.Season season)
                    seriesId = season.SeriesId;

                if (seriesId.HasValue && seriesId.Value != Guid.Empty)
                {
                    return _libraryManager.GetItemById<BaseItem>(seriesId.Value);
                }
            }
            catch (Exception ex)
            {
                _logger.Warning($"[TagCache] Failed to get parent series for {item.Id}: {ex.Message}");
            }
            return null;
        }

        private class TagCacheDiskFormat
        {
            // On-disk entry schema. Absent (0) in caches written before this
            // field existed, so they read as != CurrentCacheSchemaVersion and
            // are discarded + rebuilt. Distinct from Version (content revision).
            public int SchemaVersion { get; set; }
            public long Version { get; set; }
            public long LastModified { get; set; }
            public long LastReconciledUtcTicks { get; set; }
            // The Custom tag rules (match fingerprint) the entries' CustomTags follow.
            public string? CustomTagsFingerprint { get; set; }
            public Dictionary<string, TagCacheEntry> Items { get; set; } = new();
            // Snapshots at SnapshotSchemaVersion: each distinct StatusEpisodeIds list once (the
            // entries leave it out), and for every entry the index of its list, or NoStatusList.
            // Absent in older snapshots, whose entries hold their lists themselves.
            public string[][]? StatusLists { get; set; }
            public Dictionary<string, int>? StatusListRefs { get; set; }
            // Removed keys and their removal stamps (see _tombstones); absent in older snapshots.
            public Dictionary<string, long>? Tombstones { get; set; }
            // Each collection's members (see _collectionMembers); absent in older snapshots,
            // whose collections are rebuilt once after loading.
            public Dictionary<string, string[]>? CollectionMembers { get; set; }
            // Members whose collections were not rebuilt yet (see _collectionMemberChanges).
            public Dictionary<string, bool>? CollectionMemberChanges { get; set; }
        }
    }
}
