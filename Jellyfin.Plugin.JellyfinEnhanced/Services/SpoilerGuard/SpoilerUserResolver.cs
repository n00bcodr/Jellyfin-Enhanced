using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Helpers;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;

namespace Jellyfin.Plugin.JellyfinEnhanced.Services
{
    // Shared spoiler-state-load helper used by both SpoilerBlurImageFilter
    // and SpoilerFieldStripFilter, plus thin delegation into the plugin-wide
    // RequestIdentityService (Services/Identity) — the "who is making this
    // request?" ladder (ClaimsPrincipal → tag marker → cookie → session-by-IP)
    // lives THERE so every feature resolves identity through one documented,
    // choke point; this class owns only what is spoiler-specific
    // (per-user spoilerblur.json state, collection scope, corruption log).
    //
    // Shares a single HttpContext.Items cache key so a request that triggers
    // BOTH filters (e.g. an /Items batch that ALSO loads images) performs ONE
    // file-read for the per-user spoiler state, not two.
    public sealed class SpoilerUserResolver : IDisposable
    {
        public const string ContextKeyUserState = "__JE_SpoilerBlur_UserState_Shared";

        private static readonly TimeSpan PerKeyWarnInterval = TimeSpan.FromHours(1);
        private static readonly ConcurrentDictionary<string, DateTime> _warnedAt = new();

        // F7: cross-request in-memory cache of each user's spoiler state, keyed
        // by userId (N-format). An anonymous image burst on a shared IP probes
        // every candidate's state on every image request; without this each
        // probe re-reads + re-parses spoilerblur.json from disk. Invalidated by
        // every controller/pending/promoter write path via InvalidateUser, and
        // per-request the HttpContext.Items layer still short-circuits repeats.
        private static readonly TimeSpan UserStateCacheTtl = TimeSpan.FromSeconds(30);
        private static readonly ConcurrentDictionary<string, (UserSpoilerBlur State, DateTime CachedAt)> _userStateCache
            = new(StringComparer.OrdinalIgnoreCase);

        // Counts InvalidateUser calls, so a state read from disk just before a write is not kept after it.
        private static long _userStateInvalidations;

        // F6: memoized result of the O(opted-collections × members) collection
        // walk in FindOptedInCollectionForMovie (runs 2-3× per movie image/DTO).
        // Keyed by (movieId + the SORTED set of opted collection GUIDs), because
        // the result is a pure function of those two inputs plus user-independent
        // library structure — so a collection opt-in/out changes the key set
        // automatically (self-invalidating) and two users with the same set share
        // safely. Short TTL bounds staleness from library edits.
        private static readonly TimeSpan CollectionScopeCacheTtl = TimeSpan.FromSeconds(30);
        private static readonly ConcurrentDictionary<string, (Guid? CollectionId, DateTime CachedAt)> _collectionScopeCache
            = new(StringComparer.Ordinal);

        // When the memo was last swept for expired entries, on the monotonic clock
        // (Environment.TickCount64, ms) read when the sweep claims its interval, so
        // neither a lookup that finishes after a newer one swept nor a wall clock
        // that moves back can move it backward. A tag-cache walk inserts one entry
        // per movie, so sweeping on every insert once over 1024 entries enumerated
        // the whole memo per insert (quadratic per walk); expiry is checked on every
        // read anyway, the sweep only bounds memory. Sweeping at most this often
        // keeps an entry resident for at most TTL + interval.
        private const long CollectionScopeSweepIntervalMs = 5000;
        private static long _collectionScopeSweptAtMs = -CollectionScopeSweepIntervalMs;

        /// <summary>
        /// Drops the cross-request caches for a user so the next request re-reads
        /// spoilerblur.json from disk. MUST be called immediately after any write
        /// to that user's spoiler state (add/remove/promote), or the image filter
        /// would serve stale (possibly UN-blurred) bytes for up to the cache TTL.
        /// </summary>
        public static void InvalidateUser(string userIdN)
        {
            if (string.IsNullOrEmpty(userIdN)) return;
            var key = userIdN.Replace("-", "").ToLowerInvariant();
            Interlocked.Increment(ref _userStateInvalidations);
            _userStateCache.TryRemove(key, out _);
            // The collection-scope memo is self-invalidating (its key includes
            // the collection set), so no per-user sweep is required there.
        }

        // Internal helpers over the F7 cross-request state cache, mirroring
        // HiddenContentResponseFilter's pattern for future focused tests.
        internal static void SeedUserStateCacheForTest(string userIdN)
        {
            if (!string.IsNullOrEmpty(userIdN))
                _userStateCache[userIdN] = (new UserSpoilerBlur(), DateTime.UtcNow);
        }

        internal static bool IsUserStateCachedForTest(string userIdN)
            => !string.IsNullOrEmpty(userIdN) && _userStateCache.ContainsKey(userIdN);

        // Test helpers over the collection-scope memo and its sweep schedule.
        internal static void SeedCollectionScopeCacheForTest(string key, Guid? collectionId, DateTime cachedAt)
            => _collectionScopeCache[key] = (collectionId, cachedAt);

        internal static bool IsCollectionScopeCachedForTest(string key) => _collectionScopeCache.ContainsKey(key);

        internal static DateTime? CollectionScopeCachedAtForTest(string key)
            => _collectionScopeCache.TryGetValue(key, out var entry) ? entry.CachedAt : null;

        // Sets when the memo was last swept, given as a UTC time (mapped onto the sweep's monotonic clock).
        internal static void SetCollectionScopeSweptAtForTest(DateTime sweptAt)
            => Interlocked.Exchange(ref _collectionScopeSweptAtMs,
                Environment.TickCount64 - (long)(DateTime.UtcNow - sweptAt).TotalMilliseconds);

        private readonly UserConfigurationManager _userConfigManager;
        private readonly ILibraryManager _libraryManager;
        private readonly RequestIdentityService _identity;
        private readonly Logger _logger;

        // Moves whenever Jellyfin reports a change that can alter which movies an
        // opted collection holds: a collection added, updated (its linked children)
        // or removed, or a movie added or removed (linked children can resolve by
        // path). A MovieScopeBatch notes it before its first read and reads again
        // once it has moved, and an answer it gives after a move is not memoised,
        // so an edit during a request is seen like the per-movie walk sees it.
        private long _membershipRevision;

        public SpoilerUserResolver(
            UserConfigurationManager userConfigManager,
            ILibraryManager libraryManager,
            Logger logger,
            RequestIdentityService identity)
        {
            _userConfigManager = userConfigManager;
            _libraryManager = libraryManager;
            _identity = identity;
            _logger = logger;

            _libraryManager.ItemAdded += OnItemAddedOrRemoved;
            _libraryManager.ItemUpdated += OnItemUpdated;
            _libraryManager.ItemRemoved += OnItemAddedOrRemoved;
        }

        /// <summary>Stops listening for library changes.</summary>
        public void Dispose()
        {
            _libraryManager.ItemAdded -= OnItemAddedOrRemoved;
            _libraryManager.ItemUpdated -= OnItemUpdated;
            _libraryManager.ItemRemoved -= OnItemAddedOrRemoved;
        }

        // Library events fire synchronously on the scan thread: O(1) here.
        private void OnItemAddedOrRemoved(object? sender, ItemChangeEventArgs e)
        {
            if (e?.Item is BoxSet or Movie) Interlocked.Increment(ref _membershipRevision);
        }

        // Only a collection's own update changes its linked children; movies are
        // updated in bulk by scans and metadata refreshes without changing them.
        private void OnItemUpdated(object? sender, ItemChangeEventArgs e)
        {
            if (e?.Item is BoxSet) Interlocked.Increment(ref _membershipRevision);
        }

        // Returns the id of an opted-in collection (BoxSet) that contains the
        // given movie, or null. Shared by the image filter, field-strip filter
        // and controller so the "is this movie in spoiler scope via a collection"
        // rule (and the collection-art lookup) can't drift between them.
        // A caller resolving many movies for one state in one request passes a
        // MovieScopeBatch, so each opted collection is read at most once per
        // request instead of once per movie (same answers, same memo entries).
        public Guid? FindOptedInCollectionForMovie(UserSpoilerBlur userState, Guid movieId, MovieScopeBatch? batch = null)
            => FindOptedInCollectionForMovie(userState, movieId, batch, out _);

        // As above, for callers that can't treat a failed walk as "not in a collection".
        private Guid? FindOptedInCollectionForMovie(UserSpoilerBlur userState, Guid movieId, MovieScopeBatch? batch, out bool failed)
        {
            failed = false;
            if (movieId == Guid.Empty || userState.Collections.Count == 0) return null;
            // A batch describes one state instance; any other state takes the plain path.
            if (batch != null && !ReferenceEquals(batch.State, userState)) batch = null;

            // F6 memo. The static cache serves BOTH within-request repeats (the
            // 2-3 calls per movie hit the same entry) AND repeats across the
            // page/session, so a separate HttpContext.Items layer would be
            // redundant.
            var cacheKey = batch != null ? batch.CollectionScopeKey(movieId) : BuildCollectionScopeKey(userState, movieId);
            var now = DateTime.UtcNow;
            if (cacheKey != null
                && _collectionScopeCache.TryGetValue(cacheKey, out var hit)
                && (now - hit.CachedAt) < CollectionScopeCacheTtl)
            {
                return hit.CollectionId;
            }

            Guid? result;
            var cachedAt = now;
            var memoise = true;
            if (batch != null && TryFindInBatch(batch, movieId, now, out result))
            {
                // Answered from collections this request read, the oldest at ReadSince.
                cachedAt = batch.ReadSince;
                // A collection may have changed since those reads: answer, but don't
                // store an answer the next lookup could no longer give.
                if (Interlocked.Read(ref _membershipRevision) != batch.Revision) memoise = false;
            }
            else
            {
                result = WalkOptedCollections(userState, movieId, out failed);
                if (failed) return null; // don't cache a transient failure
            }

            if (cacheKey != null && memoise)
            {
                _collectionScopeCache[cacheKey] = (result, cachedAt);
                SweepExpiredCollectionScopes();
            }
            return result;
        }

        // The per-movie walk: the first opted collection, in the state's key
        // order, whose linked children include the movie. Sets failed (and
        // warns, rate-limited) when the walk throws.
        private Guid? WalkOptedCollections(UserSpoilerBlur userState, Guid movieId, out bool failed)
        {
            failed = false;
            Guid? result = null;
            try
            {
                foreach (var collKeyN in userState.Collections.Keys)
                {
                    if (!Guid.TryParse(collKeyN, out var collGuid)) continue;
                    if (_libraryManager.GetItemById(collGuid) is not BoxSet bs) continue;
                    foreach (var child in bs.GetLinkedChildren())
                    {
                        if (child != null && child.Id == movieId) { result = collGuid; break; }
                    }
                    if (result.HasValue) break;
                }
            }
            catch (Exception ex)
            {
                WarnRateLimited(
                    "movie-in-collection:" + ex.GetType().FullName,
                    $"Spoiler Guard: movie-in-collection linked-children walk failed for {movieId}: {ex.Message}");
                failed = true;
                return null;
            }
            return result;
        }

        // Answers from the collections the batch has read so far, reading further
        // opted collections, in the state's key order, only as far as this movie
        // needs, so a movie gets the per-movie walk's answer, and a request reads
        // each opted collection at most once and never further than one walk per
        // miss would. Reads older than the memo TTL, or from before a library
        // change that can move members (_membershipRevision), are dropped and
        // redone. False when a read throws (then and for every later miss), so the
        // per-movie walk reports and warns as before.
        private bool TryFindInBatch(MovieScopeBatch batch, Guid movieId, DateTime now, out Guid? result)
        {
            result = null;
            if (batch.Failed) return false;
            var revision = Interlocked.Read(ref _membershipRevision);
            if (batch.Keys != null
                && ((now - batch.ReadSince) >= CollectionScopeCacheTtl || batch.Revision != revision))
            {
                batch.Restart();
            }

            if (batch.TryFindRead(movieId, out result)) return true;

            var keys = batch.Keys;
            if (keys == null)
            {
                keys = batch.Keys = batch.State.Collections.Keys.ToArray();
                batch.ReadSince = now;
                batch.Revision = revision;
            }

            try
            {
                while (batch.KeysRead < keys.Length)
                {
                    var collKeyN = keys[batch.KeysRead];
                    var holds = Guid.TryParse(collKeyN, out var collGuid)
                        && _libraryManager.GetItemById(collGuid) is BoxSet bs
                        && batch.AddRead(collGuid, bs.GetLinkedChildren(), movieId);
                    batch.KeysRead++;
                    if (holds)
                    {
                        result = collGuid;
                        break;
                    }
                }
            }
            catch (Exception)
            {
                batch.Failed = true;
                return false;
            }
            batch.Found(movieId, result);
            return true;
        }

        // Drops expired memo entries once the memo holds over 1024, at most once
        // per sweep interval. Expiry is checked on every read, so this only bounds
        // memory; sweeping on every insert made a tag-cache walk (one insert per
        // movie) enumerate the whole memo per movie. Both clocks are read here,
        // not when the lookup started: the interval is claimed on the monotonic
        // clock, which only moves forward, so a lookup that finishes late never
        // reopens an interval a newer lookup already claimed.
        private static void SweepExpiredCollectionScopes()
        {
            var sweptAt = Interlocked.Read(ref _collectionScopeSweptAtMs);
            var nowMs = Environment.TickCount64;
            if (nowMs - sweptAt < CollectionScopeSweepIntervalMs) return;
            if (Interlocked.CompareExchange(ref _collectionScopeSweptAtMs, nowMs, sweptAt) != sweptAt) return;
            if (_collectionScopeCache.Count <= 1024) return;
            var now = DateTime.UtcNow;
            // Opportunistic eviction, mirroring the season-watched cache in
            // SpoilerBlurImageFilter: snapshot-free, only removes expired.
            foreach (var kvp in _collectionScopeCache)
            {
                if ((now - kvp.Value.CachedAt) >= CollectionScopeCacheTtl)
                    _collectionScopeCache.TryRemove(kvp.Key, out _);
            }
        }

        // Stable memo key for FindOptedInCollectionForMovie: movieId + the
        // SORTED opted-collection GUID set. Returns null (skip caching) when the
        // set is large enough that the key string would be unwieldy — such users
        // are vanishingly rare and simply pay the uncached walk.
        private static string? BuildCollectionScopeKey(UserSpoilerBlur userState, Guid movieId)
        {
            var suffix = CollectionScopeKeySuffix(userState);
            return suffix == null ? null : movieId.ToString("N") + suffix;
        }

        // The movie-independent tail of the memo key ("|" + the sorted opted
        // collection keys), or null when the set is not memoised.
        internal static string? CollectionScopeKeySuffix(UserSpoilerBlur userState)
        {
            var count = userState.Collections.Count;
            if (count == 0 || count > 64) return null;
            var keys = new string[count];
            userState.Collections.Keys.CopyTo(keys, 0);
            Array.Sort(keys, StringComparer.OrdinalIgnoreCase);
            return "|" + string.Join(",", keys);
        }

        /// <summary>
        /// The series an episode, season or extra belongs to. Jellyfin lists a new episode for a moment before it
        /// fills in its SeriesId, so an empty one is read from the folders above instead: without it a guarded
        /// show's new episode would pass as unguarded.
        /// </summary>
        /// <param name="library">The library.</param>
        /// <param name="item">The item, or null.</param>
        /// <returns>The series id, or <see cref="Guid.Empty"/> when the item is under no series.</returns>
        internal static Guid SeriesIdOf(ILibraryManager library, BaseItem? item)
        {
            // Four levels cover series / season / episode / extras folder; the bound also ends a broken parent loop.
            for (var hops = 0; item != null && hops <= 4; hops++)
            {
                switch (item)
                {
                    case Series series: return series.Id;
                    case Episode { SeriesId: var id } when id != Guid.Empty: return id;
                    case Season { SeriesId: var id } when id != Guid.Empty: return id;
                }

                if (item.ParentId == Guid.Empty) break;
                item = library.GetItemById(item.ParentId);
            }

            return Guid.Empty;
        }

        // True when the movie is opted in directly OR is a member of an opted-in
        // collection. The single source of truth for movie spoiler scope.
        public bool IsMovieInSpoilerScope(UserSpoilerBlur userState, Guid movieId, MovieScopeBatch? batch = null)
        {
            if (movieId == Guid.Empty) return false;
            return userState.Movies.ContainsKey(movieId.ToString("N"))
                || FindOptedInCollectionForMovie(userState, movieId, batch).HasValue;
        }

        /// <summary>
        /// Like <see cref="IsMovieInSpoilerScope"/>, but reports a failed collection lookup
        /// so the caller can keep its protection instead of reading it as out of scope.
        /// </summary>
        /// <param name="userState">The user's Spoiler Guard state.</param>
        /// <param name="movieId">The movie.</param>
        /// <param name="inScope">Whether the movie is in scope, when this returns true.</param>
        /// <returns>False when the lookup failed and the answer is unknown.</returns>
        public bool TryGetMovieScope(UserSpoilerBlur userState, Guid movieId, out bool inScope)
        {
            inScope = false;
            if (movieId == Guid.Empty) return true;
            if (userState.Movies.ContainsKey(movieId.ToString("N")))
            {
                inScope = true;
                return true;
            }

            inScope = FindOptedInCollectionForMovie(userState, movieId, null, out var failed).HasValue;
            return !failed;
        }

        // Resolves the requesting user's GUID via the plugin-wide identity
        // ladder (RequestIdentityService). Returns null when identity is
        // ambiguous (multiple shared-IP candidates) or absent — callers that
        // need a single identity (the field-strip filter) then pass through.
        // The image filter instead uses ResolveCandidateUserIds so it can
        // disambiguate by spoiler scope and fail CLOSED (protect) rather than
        // leak the original bytes.
        public Guid? ResolveUserId(Microsoft.AspNetCore.Http.HttpContext httpContext)
        {
            var candidates = ResolveCandidateUserIds(httpContext);
            // Exactly one candidate = unambiguous (authenticated, marker,
            // cookie, or a single session on the IP). Zero or many = no
            // single safe identity.
            return candidates.Count == 1 ? candidates[0] : (Guid?)null;
        }

        // Resolves the FULL set of plausible requesting users via the
        // identity ladder in RequestIdentityService (ClaimsPrincipal → ?tag=
        // identity marker → je-spoiler-uid cookie → session-by-IP). The image
        // filter walks these and protects the item if ANY candidate opted
        // into it — fail-closed, so an anonymous image request on a shared IP
        // can never leak an opted-in user's unwatched artwork.
        public IReadOnlyList<Guid> ResolveCandidateUserIds(Microsoft.AspNetCore.Http.HttpContext httpContext)
        {
            return _identity.Resolve(httpContext).Candidates;
        }


        // Loads (and caches per-request, keyed by userId) the user's
        // UserSpoilerBlur state. Keying by userId lets the image filter probe
        // several shared-IP candidates in one request without the first one's
        // state masking the others; a request that triggers BOTH filters for
        // the SAME user still reads the file once (shared key).
        public UserSpoilerBlur LoadUserState(Microsoft.AspNetCore.Http.HttpContext httpContext, Guid userId)
        {
            var userIdN = userId.ToString("N");
            var cacheKey = ContextKeyUserState + ":" + userIdN;

            // 1. Per-request cache — also lets several shared-IP candidates in one
            //    request each read once without the first masking the others.
            if (httpContext.Items.TryGetValue(cacheKey, out var cached)
                && cached is UserSpoilerBlur hit)
            {
                return hit;
            }

            // Titles just added that the library-add batch has not written guards for yet. Read before the
            // state: the batch writes first and drops them after, so one of the two always has the guard.
            var arriving = SpoilerLibraryAddAutoEnabler.ArrivingTitles(_libraryManager);

            // 2. F7 cross-request cache — skips the disk read + parse when a
            //    recent copy exists. Invalidated by every write path.
            var now = DateTime.UtcNow;
            if (_userStateCache.TryGetValue(userIdN, out var entry)
                && (now - entry.CachedAt) < UserStateCacheTtl)
            {
                var known = SpoilerLibraryAddAutoEnabler.WithArriving(entry.State, arriving);
                httpContext.Items[cacheKey] = known;
                return known;
            }

            // 3. Miss — read from disk.
            var invalidations = Interlocked.Read(ref _userStateInvalidations);
            UserSpoilerBlur state;
            try
            {
                state = _userConfigManager.GetUserConfiguration<UserSpoilerBlur>(
                    userIdN,
                    SpoilerBlurImageFilter.SpoilerBlurFileName);
            }
            catch (Exception ex)
            {
                // GetUserConfiguration is the LENIENT path — it already
                // swallows IOException + JsonException + parse failures
                // internally and returns `new T()` (it logs at Error level
                // via the config manager's own _logger, so the corruption
                // fact is observable, just not under our namespace). This
                // outer catch-all only fires for exceptions that escape the
                // lenient path (e.g. ResolveUserFile throwing on a bad
                // userId). Rate-limited so a flood of bad requests doesn't
                // spam logs. Do NOT populate the cross-request cache with a
                // spurious empty on this rare escape — only the per-request
                // layer, so a retry re-reads.
                WarnRateLimited(
                    "userstate-load:" + ex.GetType().FullName,
                    $"Spoiler Guard resolver: failed to read user state for {userId} — passing through unblurred. {ex.Message}");
                state = SpoilerLibraryAddAutoEnabler.WithArriving(new UserSpoilerBlur(), arriving);
                httpContext.Items[cacheKey] = state;
                return state;
            }

            _userStateCache[userIdN] = (state, now);
            if (Interlocked.Read(ref _userStateInvalidations) != invalidations) _userStateCache.TryRemove(userIdN, out _);
            // Opportunistic prune so the cache can't grow unbounded across many
            // users over a long uptime (mirrors the IP-scan cache prune).
            if (_userStateCache.Count > 512)
            {
                foreach (var kvp in _userStateCache)
                {
                    if ((now - kvp.Value.CachedAt) >= UserStateCacheTtl)
                        _userStateCache.TryRemove(kvp.Key, out _);
                }
            }
            state = SpoilerLibraryAddAutoEnabler.WithArriving(state, arriving);
            httpContext.Items[cacheKey] = state;
            return state;
        }

        public void WarnRateLimited(string key, string message)
        {
            var now = DateTime.UtcNow;
            var stored = _warnedAt.AddOrUpdate(key, now,
                (_, last) => (now - last) >= PerKeyWarnInterval ? now : last);
            if (stored != now) return;
            _logger.Warning(message);
        }

        // Track per-user corruption events so the admin can surface a
        // banner in the JE management UI when any user's spoilerblur.json
        // was rolled into the .corrupt-backup file. The file-on-disk has
        // been rewritten with an empty state by UserConfigurationManager
        // (fail-open per SECURITY.md) so the user's image/strip pipeline
        // silently no-ops until they re-enable items. Surfacing this lets
        // the user know to retry.
        private static readonly ConcurrentDictionary<string, CorruptionEvent> _corruptionLog = new();

        public class CorruptionEvent
        {
            public string UserDisplay { get; set; } = string.Empty;
            public DateTime At { get; set; }
            public string Reason { get; set; } = string.Empty;
        }

        public static void RecordCorruption(string userKey, string userDisplay, string reason)
        {
            _corruptionLog[userKey] = new CorruptionEvent
            {
                UserDisplay = userDisplay,
                At = DateTime.UtcNow,
                Reason = reason,
            };
        }

        public static IReadOnlyDictionary<string, CorruptionEvent> GetCorruptionLog()
        {
            return _corruptionLog;
        }

        public static void ClearCorruption(string userKey)
        {
            _corruptionLog.TryRemove(userKey, out _);
        }
    }

    /// <summary>
    /// One request's movie collection-scope lookups for one Spoiler Guard state. A caller that resolves many
    /// movies for the same state in one response (a tag-cache walk, a tag-data batch, a DTO list) creates one
    /// and passes it to every lookup on <see cref="SpoilerUserResolver"/>. A memo miss reads the opted
    /// collections in the state's key order only as far as that movie needs, continuing where the previous
    /// miss stopped, and the first collection read that holds a movie answers it, which is what the per-movie
    /// walk answers. The first movie scans the collections it reads like that walk; a second movie indexes the
    /// members read so far. Reads are dropped once a TTL old or once the library reports a collection or
    /// movie change, and an answer given after such a change is not memoised. Lookups still read and write
    /// the shared memo first, so every filter keeps agreeing. Used by one request, one lookup at a time.
    /// </summary>
    public sealed class MovieScopeBatch
    {
        private const string ContextKey = "__JE_SpoilerBlur_MovieScope";

        // Collections read (in key order) before the members were indexed, with their linked children.
        private readonly List<(Guid Collection, IReadOnlyList<BaseItem> Children)> _unindexed = new();

        private bool _keySuffixReady;
        private string? _keySuffix;

        // The first movie looked up since the batch (re)started, and its answer once it has one.
        private Guid? _firstMovie;
        private bool _firstFound;
        private Guid? _firstAnswer;

        /// <summary>Creates a batch for <paramref name="state"/>; lookups with another state ignore it.</summary>
        /// <param name="state">The Spoiler Guard state this request resolves movies for.</param>
        public MovieScopeBatch(UserSpoilerBlur state)
        {
            State = state;
        }

        /// <summary>
        /// The request's batch for <paramref name="state"/>, shared by every response filter that resolves its
        /// movies (a native client's movie list goes through the field strip and the native poster stamper,
        /// which run one after the other), so past 64 opted collections, where nothing is memoised, the request
        /// still reads each collection at most once. A request for another state instance gets a new batch.
        /// </summary>
        /// <param name="httpContext">The request.</param>
        /// <param name="state">The state the request's filters loaded (one instance per user per request).</param>
        /// <returns>The shared batch.</returns>
        internal static MovieScopeBatch ForRequest(Microsoft.AspNetCore.Http.HttpContext httpContext, UserSpoilerBlur state)
        {
            if (httpContext.Items.TryGetValue(ContextKey, out var cached)
                && cached is MovieScopeBatch hit
                && ReferenceEquals(hit.State, state))
            {
                return hit;
            }

            var batch = new MovieScopeBatch(state);
            httpContext.Items[ContextKey] = batch;
            return batch;
        }

        /// <summary>Gets the state instance this batch describes.</summary>
        internal UserSpoilerBlur State { get; }

        /// <summary>Gets or sets the opted collection keys in the state's order, taken at the first read; null before it.</summary>
        internal string[]? Keys { get; set; }

        /// <summary>Gets or sets how many of <see cref="Keys"/> have been read, in order.</summary>
        internal int KeysRead { get; set; }

        /// <summary>
        /// Gets each member of the collections read so far, mapped to the first of them that holds it. Empty until a
        /// second movie misses: one movie's lookup scans the collections it reads like the per-movie walk.
        /// </summary>
        internal Dictionary<Guid, Guid> Members { get; } = new();

        /// <summary>Gets or sets when the first collection was read: the oldest library read an answer depends on.</summary>
        internal DateTime ReadSince { get; set; }

        /// <summary>Gets or sets the resolver's membership revision noted before the first read.</summary>
        internal long Revision { get; set; }

        /// <summary>Gets or sets whether a read threw, so every later miss walks per movie.</summary>
        internal bool Failed { get; set; }

        /// <summary>Forgets every collection read so far, so the next miss reads them again.</summary>
        internal void Restart()
        {
            Keys = null;
            KeysRead = 0;
            Members.Clear();
            _unindexed.Clear();
            _firstMovie = null;
            _firstFound = false;
            _firstAnswer = null;
        }

        /// <summary>
        /// Answers <paramref name="movieId"/> from the collections read so far, when one of them holds it or the movie was
        /// already answered. The first movie looked up is found by scanning the reads; the next one indexes them all.
        /// </summary>
        /// <param name="movieId">The movie.</param>
        /// <param name="collection">The first collection read that holds it, or null when it was answered as in none.</param>
        /// <returns>False when the collections read so far don't answer it.</returns>
        internal bool TryFindRead(Guid movieId, out Guid? collection)
        {
            collection = null;
            if (_firstMovie == movieId)
            {
                collection = _firstAnswer;
                return _firstFound;
            }
            if (_firstMovie != null && _unindexed.Count > 0)
            {
                // A second movie: index what was read so far, which costs less than reading it again.
                for (var i = 0; i < _unindexed.Count; i++) Index(_unindexed[i].Collection, _unindexed[i].Children);
                _unindexed.Clear();
            }
            _firstMovie ??= movieId;
            if (Members.TryGetValue(movieId, out var known))
            {
                collection = known;
                return true;
            }
            return false;
        }

        /// <summary>Records the next opted collection read, in key order.</summary>
        /// <param name="read">The collection.</param>
        /// <param name="children">Its linked children.</param>
        /// <param name="movieId">The movie being looked up.</param>
        /// <returns>Whether the collection holds the movie.</returns>
        internal bool AddRead(Guid read, IReadOnlyList<BaseItem> children, Guid movieId)
        {
            if (_firstMovie == movieId && Members.Count == 0)
            {
                // The first movie's lookup: keep the read, scan it only as far as the movie.
                _unindexed.Add((read, children));
                for (var i = 0; i < children.Count; i++)
                {
                    if (children[i] is { } child && child.Id == movieId) return true;
                }
                return false;
            }
            Index(read, children);
            return Members.TryGetValue(movieId, out var holder) && holder == read;
        }

        /// <summary>Records the answer of a lookup that read as far as it needed.</summary>
        /// <param name="movieId">The movie.</param>
        /// <param name="collection">The first opted collection that holds it, or null.</param>
        internal void Found(Guid movieId, Guid? collection)
        {
            if (_firstMovie != movieId) return;
            _firstFound = true;
            _firstAnswer = collection;
        }

        private void Index(Guid read, IReadOnlyList<BaseItem> children)
        {
            for (var i = 0; i < children.Count; i++)
            {
                if (children[i] is { } child) Members.TryAdd(child.Id, read);
            }
        }

        /// <summary>
        /// The shared memo key for <paramref name="movieId"/> under this state (the same string the resolver
        /// builds without a batch), with the movie-independent tail computed once; null when not memoised.
        /// </summary>
        /// <param name="movieId">The movie.</param>
        /// <returns>The memo key, or null.</returns>
        internal string? CollectionScopeKey(Guid movieId)
        {
            if (!_keySuffixReady)
            {
                _keySuffix = SpoilerUserResolver.CollectionScopeKeySuffix(State);
                _keySuffixReady = true;
            }
            return _keySuffix == null ? null : movieId.ToString("N") + _keySuffix;
        }
    }
}
