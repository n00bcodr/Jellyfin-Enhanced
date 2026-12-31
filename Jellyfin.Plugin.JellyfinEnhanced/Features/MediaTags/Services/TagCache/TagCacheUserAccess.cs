using System.Collections.Concurrent;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using MediaBrowser.Controller.Entities;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// Each user's access set (the keys Jellyfin lets the user see), cached for a short time, and the access revision
    /// a client compares it by, with the consistent view of a cache generation both are read against.
    /// </summary>
    public partial class TagCacheService
    {
        // User access cache: avoids expensive GetItemIds query on every request
        private readonly ConcurrentDictionary<string, UserAccess> _userAccessCache = new();
        private static readonly TimeSpan UserAccessCacheTtl = TimeSpan.FromSeconds(60);

        /// <summary>How long a computed access set is served (<see cref="UserAccessCacheTtl"/>; tests shorten it).</summary>
        internal TimeSpan AccessSetTtl { get; set; } = UserAccessCacheTtl;

        /// <summary>
        /// How old a set nobody asked for again may get before another user's drops it. Longer than
        /// <see cref="AccessSetTtl"/>: an expired set still lends its digest to its user's next one (see QueryUserAccess).
        /// </summary>
        internal TimeSpan AccessSetIdleLimit { get; set; } = TimeSpan.FromMinutes(10);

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

            /// <summary>The items Jellyfin lists for the user.</summary>
            public HashSet<string> Ids { get; }

            /// <summary>The further versions of those that the user may open too, or null: Jellyfin shows them behind their title, not on their own.</summary>
            public HashSet<string>? Versions { get; init; }

            /// <summary>Everything the user may open, for the facts of an entry.</summary>
            public ItemAccess Opens => ItemAccess.With(Ids, Versions);

            public DateTime CachedAt { get; }
            public long Generation { get; }

            /// <summary>
            /// The <see cref="AccessFingerprint"/> of the user record the query ran with. Every save of a user
            /// moves its <c>RowVersion</c>: a policy save, and also the activity save Jellyfin makes at most once
            /// a minute per user. So a set is served to a request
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

            /// <summary>The signs on all films worked out with this set (see SignsFor); read and set under a lock on it.</summary>
            public FilmSigns? Signs;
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
        // Bumped by InvalidateUserAccess. Each cached access set records the
        // generation it was computed under and is only used while that is still
        // current, so a set computed before a bump (user policy or library
        // changed meanwhile) can serve its own request but never a later one —
        // even if it lands in the dictionary after the clear.
        private long _userAccessGeneration;

        /// <summary>
        /// Drop every cached per-user access set, so the next request filters
        /// with the user's current access. Called when a user's policy changes
        /// (a save this never hears of is covered by the user-record version each
        /// set keeps, see UserAccess.UserVersion)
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
            var opens = access.Opens;
            foreach (var kvp in generation.Cache)
            {
                if (!opens.Contains(kvp.Key))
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
        /// Run the user's access query and cache its set (see <see cref="ResolveUserAccess"/>, the only caller),
        /// without the collections that are hidden from them (<see cref="VisibleItems.Hides"/>).
        /// When the user's previous set (expired, or from an older generation) holds exactly the same ids and
        /// has a digest for the current cache state, that set and digest are kept: the digest depends only on
        /// which cache keys the set excludes, so the next delta needs no walk of the cache to know it.
        /// </summary>
        private UserAccess QueryUserAccess(JUser user, string userKey, long accessGeneration, string fingerprint)
        {
            var accessibleIds = _libraryManager.GetItemIds(AccessQuery(user));
            var further = new List<(string Id, string Title)>();
            var ids = AccessSet(accessibleIds, _cache, further);
            // The query lists every collection once the user sees one of them; each says itself whether it shows. The index knows
            // most ids: when every one of them is a title, there is no collection to ask.
            var known = _cache;
            if (!VisibleItems.SeesEverything(_libraryManager, user)
                && ids.Any(id => !known.TryGetValue(id, out var entry) || entry.Type == nameof(BaseItemKind.BoxSet))
                && _libraryManager.GetItemList(new InternalItemsQuery { IncludeItemTypes = [BaseItemKind.BoxSet], Recursive = true, DtoOptions = LibraryReads.StoredColumns }) is { Count: > 0 } collections)
            {
                ids.ExceptWith(collections.Where(collection => ids.Contains(collection.Id.ToString("N")) && VisibleItems.Hides(collection, user)).Select(collection => collection.Id.ToString("N")));
            }

            var versions = further.Count == 0 ? null : further.Where(version => ids.Contains(version.Title)).Select(version => version.Id).ToHashSet(StringComparer.Ordinal);
            if (versions != null) ids.ExceptWith(versions);
            var access = new UserAccess(ids, DateTime.UtcNow, accessGeneration, user.RowVersion, fingerprint) { Versions = versions };
            if (_userAccessCache.TryGetValue(userKey, out var previous)
                && previous.Digest is { } digest
                && digest.Epoch == Interlocked.Read(ref _mutationEpoch)
                && previous.Ids.Count == ids.Count
                && ids.SetEquals(previous.Ids)
                && (versions ?? []).SetEquals(previous.Versions ?? []))
            {
                access = new UserAccess(previous.Ids, access.CachedAt, accessGeneration, access.UserVersion, fingerprint) { Versions = versions, Digest = digest };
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
                    foreach (var other in _userAccessCache)
                    {
                        if (other.Key != userKey && access.CachedAt - other.Value.CachedAt >= AccessSetIdleLimit) _userAccessCache.TryRemove(other);
                    }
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
        /// <param name="further">Takes those the index knows as a further version of a title, with that title.</param>
        /// <returns>The set of the ids' N-format strings.</returns>
        internal static HashSet<string> AccessSet(IReadOnlyList<Guid> ids, ConcurrentDictionary<string, TagCacheEntry> cache, List<(string Id, string Title)>? further = null)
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
                var known = keys.TryGetValue(text, out var key, out var entry) && text.SequenceEqual(key.AsSpan());
                set.Add(known ? key! : new string(text));
                if (known && entry!.VersionOf is { } title) further?.Add((key!, title));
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
        /// other column, such as a policy save. Every value is length-prefixed, so no value can run into the next.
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
            Add(user.Username); // NormalizedUsername is derived from it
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
    }
}
