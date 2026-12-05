using System;
using System.Collections.Concurrent;
using System.Threading;
using MediaBrowser.Controller.Library;

namespace Jellyfin.Plugin.JellyfinEnhanced.Services
{
    /// <summary>
    /// Users that exist, kept across requests on Jellyfin 12 for callers that need only a user's
    /// identity. Spoiler Guard's image filter looked the viewer up on every guarded image (a database
    /// read), only to hand the user to <c>IUserDataManager.GetUserData</c>, which reads just the user's
    /// <c>Id</c>. That never changes for a user. On Jellyfin 10.11 nothing is kept: every call reads the
    /// user manager, exactly as the callers did before.
    ///
    /// Never use it where the user's policy matters (administrator, library access, parental limits,
    /// <c>GetEpisodes(user)</c>, hidden or disabled flags): those must read the user on each request.
    ///
    /// Only users that were found are kept, so a missing user is always read again. Deleting a user
    /// clears the cache (<c>UserIdentityCacheInvalidator</c>), and a generation counter stops a lookup
    /// that raced the deletion from storing the deleted user. The TTL only bounds anything the event
    /// could miss.
    /// </summary>
    public sealed class UserIdentityCache
    {
        private readonly IUserManager _userManager;
#if JF12
        private const int MaxEntries = 1024;
        private static readonly TimeSpan Ttl = TimeSpan.FromMinutes(5);

        private readonly ConcurrentDictionary<Guid, (JUser User, DateTime CachedAt, long Generation)> _entries = new();
        private long _generation;
#endif

        /// <summary>Initializes a new instance of the <see cref="UserIdentityCache"/> class.</summary>
        /// <param name="userManager">The host's user manager.</param>
        public UserIdentityCache(IUserManager userManager)
        {
            _userManager = userManager;
        }

        /// <summary>
        /// The user with this id, or null when there is none. Throws whatever
        /// <see cref="IUserManager.GetUserById"/> throws (for example on an empty id), storing nothing.
        /// </summary>
        /// <param name="userId">The Jellyfin user id.</param>
        /// <returns>The user, or null.</returns>
        public JUser? Get(Guid userId)
        {
#if JF12
            var generation = Interlocked.Read(ref _generation);
            var now = DateTime.UtcNow;
            if (_entries.TryGetValue(userId, out var cached)
                && cached.Generation == generation
                && now - cached.CachedAt < Ttl)
            {
                return cached.User;
            }

            var user = _userManager.GetUserById(userId);
            if (user == null)
            {
                _entries.TryRemove(userId, out _);
                return null;
            }

            // Only store what was read under the current generation: a deletion that
            // invalidated the cache while we were reading may postdate this user.
            if (Interlocked.Read(ref _generation) == generation)
            {
                if (_entries.Count >= MaxEntries) _entries.Clear();
                _entries[userId] = (user, now, generation);
            }

            return user;
#else
            return _userManager.GetUserById(userId);
#endif
        }

        /// <summary>Drops every cached user (a user was deleted).</summary>
        public void Invalidate()
        {
#if JF12
            Interlocked.Increment(ref _generation);
            _entries.Clear();
#endif
        }
    }
}
