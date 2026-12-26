using System;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Library
{
    /// <summary>
    /// "Name (id)" for log lines, shared by every feature (restructure S2.0b, moved from JellyfinEnhancedController).
    /// Built per request over the controller's user lookups, so naming a user another check already read costs no read.
    /// </summary>
    public sealed class UserDisplayResolver
    {
        private readonly UserLookupMemo _users;
        private readonly System.Collections.Concurrent.ConcurrentDictionary<Guid, string> _names = new();

        public UserDisplayResolver(UserLookupMemo users)
        {
            _users = users;
        }

        /// <summary>Names a request has read already, so that naming these users costs no read either.</summary>
        internal void Know(System.Collections.Generic.IEnumerable<(Guid Id, string Name)> users)
        {
            foreach (var (id, name) in users) _names[id] = name;
        }

        public string ResolveUserDisplay(string userId)
        {
            try
            {
                // Accept both dashed and dashless GUIDs
                if (Guid.TryParse(userId, out var guid) ||
                    Guid.TryParseExact(userId, "N", out guid))
                {
                    if (_names.TryGetValue(guid, out var name)) return $"{name} ({userId})";
                    var user = _users.Get(guid);
                    if (user != null)
                        return FormatUserDisplay(user, userId);
                }
            }
            catch { /* non-fatal */ }
            return userId;
        }

        /// <summary>
        /// The log name for a user already read, in the same form as <see cref="ResolveUserDisplay"/>. Code that runs
        /// after the request (the auto-on-request task) names the user it just read with this.
        /// </summary>
        /// <param name="user">The user.</param>
        /// <param name="userId">The id to show, in the caller's format.</param>
        /// <returns>"Name (id)".</returns>
        public static string FormatUserDisplay(JUser user, string userId) => $"{user.Username} ({userId})";
    }
}
