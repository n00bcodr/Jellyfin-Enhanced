using Jellyfin.Data;
using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Enums;
using Microsoft.EntityFrameworkCore;

namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity
{
    /// <summary>
    /// What a list of people needs to know of one of them. Asked of the database, for all of them at once: a user Jellyfin's
    /// user manager is asked for comes with all permissions and preferences, some 300 rows each, over a second for 200 users.
    /// </summary>
    /// <param name="Name">The user name.</param>
    /// <param name="HasImage">Whether the user has a profile image.</param>
    /// <param name="IsHidden">Whether the user is left out of the login screen.</param>
    /// <param name="IsDisabled">Whether the account is disabled.</param>
    internal sealed record UserRow(string Name, bool HasImage, bool IsHidden, bool IsDisabled)
    {
        /// <summary>The row of a user that is loaded already.</summary>
        /// <param name="user">The user.</param>
        /// <returns>The row.</returns>
        public static UserRow Of(JUser user) => new(user.Username, user.ProfileImage != null, user.HasPermission(PermissionKind.IsHidden), user.HasPermission(PermissionKind.IsDisabled));

        /// <summary>The rows of these users as they are now; a deleted user has none.</summary>
        /// <param name="databases">Jellyfin's database.</param>
        /// <param name="ids">The ids of the users.</param>
        /// <returns>The rows by user id.</returns>
        public static Dictionary<Guid, UserRow> Read(IDbContextFactory<JellyfinDbContext> databases, IEnumerable<Guid> ids)
        {
            var asked = ids.Distinct().ToArray();
            if (asked.Length == 0) return [];
            using var db = databases.CreateDbContext();
            return db.Users.Where(user => asked.Contains(user.Id))
                .Select(user => new
                {
                    user.Id,
                    user.Username,
                    HasImage = user.ProfileImage != null,
                    IsHidden = user.Permissions.Any(p => p.Kind == PermissionKind.IsHidden && p.Value),
                    IsDisabled = user.Permissions.Any(p => p.Kind == PermissionKind.IsDisabled && p.Value),
                })
                .ToDictionary(user => user.Id, user => new UserRow(user.Username, user.HasImage, user.IsHidden, user.IsDisabled));
        }
    }
}
