using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Threading;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;
using Newtonsoft.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Limits;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    // Shared spoiler-state-load helper used by both SpoilerBlurImageFilter
    // and SpoilerFieldStripFilter, plus thin delegation into the plugin-wide
    // RequestIdentityService (Infrastructure/Identity) — the "who is making this
    // request?" ladder (ClaimsPrincipal → tag marker → cookie → session-by-IP)
    // lives THERE so every feature resolves identity through one documented,
    // choke point; this class owns only what is spoiler-specific
    // (per-user spoilerblur.json state, collection scope, corruption log).
    //
    // Shares a single HttpContext.Items cache key so a request that triggers
    // BOTH filters (e.g. an /Items batch that ALSO loads images) performs ONE
    // file-read for the per-user spoiler state, not two.
    public sealed partial class SpoilerUserResolver : IDisposable
    {
        public const string ContextKeyUserState = "__JE_SpoilerBlur_UserState_Shared";

        private static readonly TimeSpan PerKeyWarnInterval = TimeSpan.FromHours(1);
        private static readonly BoundedMap<string, bool> _warned = new(256, PerKeyWarnInterval);

        // F7: cross-request in-memory cache of each user's spoiler state, keyed
        // by userId (N-format). An anonymous image burst on a shared IP probes
        // every candidate's state on every image request; without this each
        // probe re-reads + re-parses spoilerblur.json from disk. Dropped by every
        // save of the file (StateSaved), and
        // per-request the HttpContext.Items layer still short-circuits repeats.
        private static readonly TimeSpan UserStateCacheTtl = TimeSpan.FromSeconds(30);
        private static readonly ConcurrentDictionary<string, (UserSpoilerBlur State, DateTime CachedAt, long Generation)> _userStateCache
            = new(StringComparer.OrdinalIgnoreCase);

        // Moves with every change of the file. A read notes it before it opens the file, and what it found counts for
        // later requests only while it has not moved: a read that was under way when the user saved never puts the
        // state from before the save back.
        private static readonly ConcurrentDictionary<string, long> _userStateGeneration = new(StringComparer.OrdinalIgnoreCase);

        // Held while a user's file is read: the requests of a page arrive together, and wait for one read of it instead of
        // each parsing it after the other (thousands of entries where a whole library is guarded). A change of the file
        // takes the lock away: who comes after it does not wait for a read from before it.
        private static readonly ConcurrentDictionary<string, object> _userStateReads = new(StringComparer.OrdinalIgnoreCase);

        // The last state known of each user's file, read or saved, kept past the cache above: it stays in force while
        // the file cannot be read, so an unreadable file never reads as "nothing guarded". It counts only for the
        // generation it is from: one from before a change does not know what the change guarded.
        private static readonly ConcurrentDictionary<string, (UserSpoilerBlur State, long Generation)> _lastReadState = new(StringComparer.OrdinalIgnoreCase);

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

        // The memo's clock (tests have their own).
        internal static TimeProvider CollectionScopeClock { get; set; } = TimeProvider.System;
        private static DateTime CollectionScopeNow => CollectionScopeClock.GetUtcNow().UtcDateTime;
        private static long CollectionScopeNowMs => (long)CollectionScopeClock.GetElapsedTime(0).TotalMilliseconds;

        // When the memo was last swept for expired entries, on the monotonic clock
        // (CollectionScopeNowMs) read when the sweep claims its interval, so
        // neither a lookup that finishes after a newer one swept nor a wall clock
        // that moves back can move it backward. A tag-cache walk inserts one entry
        // per movie, so sweeping on every insert once over 1024 entries enumerated
        // the whole memo per insert (quadratic per walk); expiry is checked on every
        // read anyway, the sweep only bounds memory. Sweeping at most this often
        // keeps an entry resident for at most TTL + interval.
        private const long CollectionScopeSweepIntervalMs = 5000;
        private static long _collectionScopeSweptAtMs = -CollectionScopeSweepIntervalMs;

        /// <summary>
        /// Takes over a user's state as it was just written, so the next request reads it from disk and, when it
        /// cannot, answers with what was saved. <see cref="UserConfigurationManager"/> calls it for every save, under
        /// the file's lock, so nobody else has to.
        /// </summary>
        /// <param name="userId">The user.</param>
        /// <param name="written">The file's new content.</param>
        internal static void StateSaved(string userId, byte[] written)
        {
            if (string.IsNullOrEmpty(userId)) return;
            var key = UserKey(userId);
            var generation = MoveGeneration(key);
            try
            {
                // As the strict read would read it.
                var state = JsonConvert.DeserializeObject<UserSpoilerBlur>(
                    Encoding.UTF8.GetString(written),
                    new JsonSerializerSettings { NullValueHandling = NullValueHandling.Ignore });
                if (state != null) KeepLastState(key, state, generation);
            }
            catch (JsonException)
            {
                // Not a state: until the file reads, what the user guards is unknown.
            }
        }

        /// <summary>
        /// Forgets what is known of a user's state, for a file that changed in another way than by a save: until it is
        /// read, what the user guards is unknown.
        /// </summary>
        /// <param name="userIdN">The user.</param>
        public static void InvalidateUser(string userIdN)
        {
            if (!string.IsNullOrEmpty(userIdN)) MoveGeneration(UserKey(userIdN));
        }

        /// <summary>Forgets a user whose account was deleted.</summary>
        /// <param name="userId">The user.</param>
        internal static void ForgetUser(Guid userId)
        {
            var key = userId.ToString("N");
            _userStateCache.TryRemove(key, out _);
            _userStateReads.TryRemove(key, out _);
            _lastReadState.TryRemove(key, out _);
            _userStateGeneration.TryRemove(key, out _);
            ClearCorruption(key);
        }

        private static string UserKey(string userId) => userId.Replace("-", string.Empty, StringComparison.Ordinal).ToLowerInvariant();

        // The collection-scope memo needs no sweep: its key includes the collection set.
        private static long MoveGeneration(string key)
        {
            var generation = _userStateGeneration.AddOrUpdate(key, 1, static (_, generation) => generation + 1);
            _userStateCache.TryRemove(key, out _);
            _userStateReads.TryRemove(key, out _);
            return generation;
        }

        private static void KeepLastState(string key, UserSpoilerBlur state, long generation)
            => _lastReadState.AddOrUpdate(key, (state, generation), (_, last) => last.Generation > generation ? last : (state, generation));

        // As if the cached copy had run out.
        internal static void ExpireUserStateForTest(string userIdN) => _userStateCache.TryRemove(userIdN, out _);

        // Internal helpers over the F7 cross-request state cache, mirroring
        // HiddenContentResponseFilter's pattern for future focused tests.
        internal static void SeedUserStateCacheForTest(string userIdN)
        {
            if (!string.IsNullOrEmpty(userIdN))
                _userStateCache[userIdN] = (new UserSpoilerBlur(), DateTime.UtcNow, _userStateGeneration.GetValueOrDefault(userIdN));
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
                CollectionScopeNowMs - (long)(CollectionScopeNow - sweptAt).TotalMilliseconds);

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

        private readonly MovieVersionIndex _versions;

        /// <summary>The titles whose guard is still to come.</summary>
        internal ArrivingTitles Arriving { get; }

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
            _versions = new MovieVersionIndex(libraryManager, () => CollectionScopeClock, ex => WarnRateLimited(
                "movie-versions:" + ex.GetType().FullName,
                $"Could not read which movies have other versions; every movie counts as guarded for users who guard one until it reads. {ex.Message}"));
            Arriving = new ArrivingTitles(libraryManager, () => CollectionScopeClock, ex => WarnRateLimited(
                "arriving-titles:" + ex.GetType().FullName,
                $"Could not tell which titles are new, so those without a guard of their own count as guarded for users who are to get one for new titles. {ex.Message}"));
            // Jellyfin does not report the other versions of a new film.
            Arriving.Met += (item, _) => _versions.Note(item);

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
            _versions.Dispose();
            Arriving.Dispose();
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
        // given movie or another version of it, or null. Shared by the image filter, field-strip filter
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
            var result = FindCollectionHolding(userState, movieId, batch, out failed);
            if (result.HasValue || movieId == Guid.Empty || userState.Collections.Count == 0) return result;

            // Collections name a film's primary version only.
            if (!_versions.TryGetVersions(movieId, out var versions)) failed = true;
            foreach (var version in versions)
            {
                if (version == movieId) continue;
                result = FindCollectionHolding(userState, version, batch, out var versionFailed);
                if (result.HasValue) return result;
                failed |= versionFailed;
            }

            return null;
        }

        // The collection that names this very movie.
        private Guid? FindCollectionHolding(UserSpoilerBlur userState, Guid movieId, MovieScopeBatch? batch, out bool failed)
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
            var now = CollectionScopeNow;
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
                    if (_libraryManager.MemberIds(bs).Contains(movieId))
                    {
                        result = collGuid;
                        break;
                    }
                }
            }
            catch (Exception ex)
            {
                WarnRateLimited(
                    "movie-in-collection:" + ex.GetType().FullName,
                    $"Movie-in-collection linked-children walk failed for {movieId}: {ex.Message}");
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
                        && batch.AddRead(collGuid, _libraryManager.MemberIds(bs), movieId);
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
            var nowMs = CollectionScopeNowMs;
            if (nowMs - sweptAt < CollectionScopeSweepIntervalMs) return;
            if (Interlocked.CompareExchange(ref _collectionScopeSweptAtMs, nowMs, sweptAt) != sweptAt) return;
            if (_collectionScopeCache.Count <= 1024) return;
            var now = CollectionScopeNow;
            // Snapshot-free, only removes expired.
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

        // True when the movie, or another version of the same film, is opted in directly OR is a member of an
        // opted-in collection. The single source of truth for movie spoiler scope. A lookup that failed leaves
        // the answer unknown, and unknown is guarded.
        public bool IsMovieInSpoilerScope(UserSpoilerBlur userState, Guid movieId, MovieScopeBatch? batch = null)
            => !TryGetMovieScope(userState, movieId, batch, out var inScope) || inScope;

        /// <summary>
        /// Like <see cref="IsMovieInSpoilerScope"/>, but reports a failed lookup so the caller
        /// can tell "unknown" from "in scope".
        /// </summary>
        /// <param name="userState">The user's Spoiler Guard state.</param>
        /// <param name="movieId">The movie.</param>
        /// <param name="inScope">Whether the movie is in scope, when this returns true.</param>
        /// <returns>False when the lookup failed and the answer is unknown.</returns>
        public bool TryGetMovieScope(UserSpoilerBlur userState, Guid movieId, out bool inScope)
            => TryGetMovieScope(userState, movieId, null, out inScope);

        private bool TryGetMovieScope(UserSpoilerBlur userState, Guid movieId, MovieScopeBatch? batch, out bool inScope)
        {
            inScope = false;
            if (movieId == Guid.Empty) return true;
            var known = TryGetDirectMovieScope(userState, movieId, out inScope);
            if (inScope) return true;
            inScope = FindOptedInCollectionForMovie(userState, movieId, batch, out var failed).HasValue;
            return inScope || (known && !failed);
        }

        /// <summary>Whether the user guards the movie, or another version of the same film, by name rather than through a collection.</summary>
        /// <param name="userState">The user's Spoiler Guard state.</param>
        /// <param name="movieId">The movie.</param>
        /// <param name="inScope">Whether they do, when this returns true.</param>
        /// <returns>False when the film's versions could not be read and the answer is unknown.</returns>
        public bool TryGetDirectMovieScope(UserSpoilerBlur userState, Guid movieId, out bool inScope)
        {
            inScope = userState.Movies.ContainsKey(movieId.ToString("N")) || userState.Arriving?.Guards(movieId, series: false) == true;
            if (inScope || userState.Movies.Count == 0) return true;
            if (!_versions.TryGetVersions(movieId, out var versions)) return false;
            foreach (var version in versions)
            {
                if (!userState.Movies.ContainsKey(version.ToString("N"))) continue;
                inScope = true;
                break;
            }

            return true;
        }

        /// <summary>The versions of the film a movie belongs to, the primary first and the movie included.</summary>
        /// <param name="movieId">Any version of the film.</param>
        /// <param name="versions">Its versions; only the movie itself for a film with one.</param>
        /// <returns>False when they could not be read; <paramref name="versions"/> then holds only the movie.</returns>
        public bool TryGetMovieVersions(Guid movieId, out IReadOnlyList<Guid> versions)
        {
            var known = _versions.TryGetVersions(movieId, out versions);
            if (versions.Count == 0) versions = [movieId];
            return known;
        }

        /// <summary>Whether the library has an item, whoever may see it; true when it could not be asked.</summary>
        /// <param name="id">The item.</param>
        /// <returns>False only when it is known to be gone.</returns>
        public bool LibraryHasItem(Guid id)
        {
            if (id == Guid.Empty) return false;
            try
            {
                return _libraryManager.GetItemById(id) != null;
            }
            catch (Exception ex)
            {
                WarnRateLimited("library-has-item:" + ex.GetType().FullName, $"Could not tell whether item {id} is still in the library, so its entry stays. {ex.Message}");
                return true;
            }
        }

        /// <summary>
        /// The versions of a film to store entries for: those the user may see, the primary first. An entry names its
        /// title, so a version hidden from the user gets none.
        /// </summary>
        /// <param name="movieId">A version of the film that the user is known to see.</param>
        /// <param name="user">The user.</param>
        /// <returns>The versions, <paramref name="movieId"/> always among them.</returns>
        public IReadOnlyList<Guid> VisibleMovieVersions(Guid movieId, User user)
        {
            TryGetMovieVersions(movieId, out var versions);
            return versions.Where(version => version == movieId || Sees(version)).ToArray();

            bool Sees(Guid version)
            {
                try
                {
                    return _libraryManager.GetItemById<BaseItem>(version, user) != null;
                }
                catch (Exception ex)
                {
                    WarnRateLimited("movie-version-visible:" + ex.GetType().FullName, $"Could not tell whether {user.Id} may see version {version}, so its guard is stored under the film's other versions. {ex.Message}");
                    return false;
                }
            }
        }

        /// <summary>How many films the user guards by name: the entries of one film's versions count once.</summary>
        /// <param name="userState">The user's Spoiler Guard state.</param>
        /// <returns>The number of films.</returns>
        public int CountGuardedFilms(UserSpoilerBlur userState)
        {
            var films = new HashSet<Guid>();
            var unreadable = 0;
            foreach (var key in userState.Movies.Keys)
            {
                if (!Guid.TryParse(key, out var id)) unreadable++;
                else films.Add(TryGetMovieVersions(id, out var versions) ? versions[0] : id);
            }

            return films.Count + unreadable;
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

            var state = LoadUserState(userId);
            httpContext.Items[cacheKey] = state;
            return state;
        }

        /// <summary>The user's Spoiler Guard state, for work outside a request.</summary>
        /// <param name="userId">The user.</param>
        /// <returns>The state, read again after a save.</returns>
        public UserSpoilerBlur LoadUserState(Guid userId)
            => ForProtection(StoredState(userId));

        // Do not attach arriving titles to a paused view. The saved list stays available to the settings API.
        private static UserSpoilerBlur ForProtection(UserSpoilerBlur state)
            => state.Prefs?.Enabled == false ? new UserSpoilerBlur { Prefs = state.Prefs } : state;

        /// <summary>The saved state as it is, whether the account is paused or not.</summary>
        /// <param name="userId">The user.</param>
        /// <returns>The state, with the saved list a paused view leaves out.</returns>
        /// <remarks>For work that keeps the saved list up to date, such as moving a guard to a replacement file.</remarks>
        internal UserSpoilerBlur StoredState(Guid userId)
        {
            // 2. F7 cross-request cache — skips the disk read + parse when a
            //    recent copy exists. Dropped by every save.
            var userIdN = userId.ToString("N");
            if (RecentState(userIdN) is { } recent) return recent;
            lock (_userStateReads.GetOrAdd(userIdN, static _ => new object()))
            {
                return RecentState(userIdN) ?? ReadUserState(userId, userIdN);
            }
        }

        /// <summary>Lets a state that was read elsewhere answer for arriving titles too, as one read here does.</summary>
        /// <param name="state">The state.</param>
        /// <param name="userId">Whose it is.</param>
        /// <returns>The same state.</returns>
        internal UserSpoilerBlur WithArriving(UserSpoilerBlur state, Guid userId)
        {
            if (state.Prefs?.Enabled == false) return ForProtection(state);
            state.Arriving ??= new ArrivingTitles.Reader(Arriving, state, userId, 0, unknown: false);
            return state;
        }

        private static UserSpoilerBlur? RecentState(string userIdN)
            => _userStateCache.TryGetValue(userIdN, out var entry)
                && entry.Generation == _userStateGeneration.GetValueOrDefault(userIdN)
                && (DateTime.UtcNow - entry.CachedAt) < UserStateCacheTtl
                ? entry.State
                : null;

        private UserSpoilerBlur ReadUserState(Guid userId, string userIdN)
        {
            var now = DateTime.UtcNow;
            var generation = _userStateGeneration.GetValueOrDefault(userIdN);
            var decisions = Arriving.Decisions;

            // 3. Miss — read from disk. Missing is an empty state; a file that cannot be read (I/O error,
            //    damaged content) keeps the last state read or saved for this user and is left as it is, or, with
            //    none since the start or since the last change, guards every series and movie until it reads.
            UserSpoilerBlur state;
            var complete = true;
            try
            {
                state = _userConfigManager.ReadUserConfiguration<UserSpoilerBlur>(userIdN, SpoilerBlurImageFilter.SpoilerBlurFileName);
                state.Arriving = new ArrivingTitles.Reader(Arriving, state, userId, decisions, unknown: false);
                KeepLastState(userIdN, state, generation);
            }
            catch (Exception ex)
            {
                var known = _lastReadState.TryGetValue(userIdN, out var last) && last.Generation >= generation;
                WarnRateLimited(
                    "userstate-load:" + ex.GetType().FullName,
                    $"Resolver: could not read the state of {userId}; {(known ? "keeping the last state known" : "guarding every series and movie until it reads")}. {ex.Message}");
                state = known ? last.State : EverythingGuarded(out complete);
                // One that was saved, not read: when is not known, so it counts as older than every decision.
                state.Arriving ??= new ArrivingTitles.Reader(Arriving, state, userId, 0, unknown: !known);
            }

            // A library that could not be listed is asked again by the next request.
            if (complete) _userStateCache[userIdN] = (state, now, generation);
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

            return state;
        }

        // What a user could guard, all of it: the answer for a state that exists but is unknown, never
        // written anywhere. It lives in the cache above, so the file is tried again within its TTL. Not complete when
        // the library could not be listed.
        private UserSpoilerBlur EverythingGuarded(out bool complete)
        {
            complete = false;
            var state = new UserSpoilerBlur();
            IEnumerable<Guid> Ids(BaseItemKind kind) => _libraryManager.GetItemIds(new InternalItemsQuery
            {
                IncludeItemTypes = new[] { kind },
                IsVirtualItem = false,
                Recursive = true,
            });
            try
            {
                foreach (var id in Ids(BaseItemKind.Series)) state.Series[id.ToString("N")] = new SpoilerBlurSeriesEntry { SeriesId = id.ToString("N") };
                foreach (var id in Ids(BaseItemKind.Movie)) state.Movies[id.ToString("N")] = new SpoilerBlurMovieEntry { MovieId = id.ToString("N") };
                complete = true;
            }
            catch (Exception ex)
            {
                WarnRateLimited("userstate-everything:" + ex.GetType().FullName, $"Resolver: could not list the library to guard it. {ex.Message}");
            }

            return state;
        }

        public void WarnRateLimited(string key, string message)
        {
            if (_warned.TryAdd(key, true)) _logger.Warning($"[SpoilerGuard] {message}");
        }

        // The damaged spoilerblur.json files that were refused since the
        // start, one event per user, for GET spoiler-blur/health. Such a file
        // stays where it is, and until it is repaired or started anew
        // everything is guarded for that user.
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
}
