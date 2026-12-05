using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Threading;
using MediaBrowser.Controller.Library;

namespace Jellyfin.Plugin.JellyfinEnhanced.Services
{
    /// <summary>
    /// <see cref="IUserManager.GetUserById"/> answered at most once per user for the lifetime of one
    /// request or one filter invocation. Each call reads the database on Jellyfin 10.11 and 12, and a
    /// single request used to repeat it: once per Seerr title in a batch, once per item a filter falls
    /// back on, once for the admin check and again for the parental check.
    ///
    /// Only ever held by something that lives for one request (a controller instance, one filter
    /// invocation, one Spoiler Guard scope), never by a singleton, so every request still reads the
    /// user's current policy. The parallel lookups of a batch request share one read: callers that
    /// arrive while it runs wait for it and get its answer. A read that throws stores nothing: the
    /// callers waiting on it see the same exception, and the next call reads again. A user that does
    /// not exist is remembered as null for the rest of the request.
    /// </summary>
    public sealed class UserLookupMemo
    {
        private readonly IUserManager _userManager;
        private readonly ConcurrentDictionary<Guid, Lazy<JUser?>> _users = new();

        /// <summary>Initializes a new instance of the <see cref="UserLookupMemo"/> class.</summary>
        /// <param name="userManager">The host's user manager.</param>
        public UserLookupMemo(IUserManager userManager)
        {
            _userManager = userManager;
        }

        /// <summary>
        /// The user with this id, or null when there is none; read once, then remembered.
        /// Throws whatever <see cref="IUserManager.GetUserById"/> throws (for example on an empty id).
        /// </summary>
        /// <param name="userId">The Jellyfin user id.</param>
        /// <returns>The user, or null.</returns>
        public JUser? Get(Guid userId)
        {
            // GetOrAdd may build a spare Lazy when two callers race, but every caller gets the one that
            // was stored, so only that one runs the read.
            var lookup = _users.GetOrAdd(
                userId,
                id => new Lazy<JUser?>(() => _userManager.GetUserById(id), LazyThreadSafetyMode.ExecutionAndPublication));
            try
            {
                return lookup.Value;
            }
            catch
            {
                // Lazy keeps the exception: drop this attempt (and only this one) so the next call
                // reads again, as an uncached lookup would.
                _users.TryRemove(new KeyValuePair<Guid, Lazy<JUser?>>(userId, lookup));
                throw;
            }
        }
    }
}
