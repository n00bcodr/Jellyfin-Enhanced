using System.Collections.Concurrent;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services
{
    /// <summary>
    /// A page load's /bootstrap computing the caller's access set in the background, so the tag-cache delta that
    /// follows finds it ready.
    /// </summary>
    public partial class TagCacheService
    {
        // Users who have read their own tag cache (GET tag-cache) since startup: 1 while they have read it since
        // /bootstrap last warmed their access set (see WarmUserAccess), 0 after a warm no read has followed yet,
        // so a user who stopped reading it costs at most one warm. One small entry per user; lost on restart.
        private readonly ConcurrentDictionary<Guid, int> _tagCacheReaders = new();

        // The bootstrap warms running now, by user: a second page load meanwhile starts no other.
        private readonly ConcurrentDictionary<Guid, Task> _accessWarms = new();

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
    }
}
