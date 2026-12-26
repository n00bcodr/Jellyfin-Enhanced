using System.Data;
using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Enums;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity
{
    /// <summary>
    /// Every user of the server, asked of the database. <c>IUserManager.GetUsers()</c> reads each permission of a user once
    /// for every preference of theirs, over 300 rows a user: more than two seconds for 200 users.
    /// </summary>
    internal static class AllUsers
    {
        /// <summary>
        /// The users as <c>GetUsers()</c> gives them, with permissions, preferences and access schedules but without the
        /// profile image: one read for each of these lists, some 40 rows a user.
        /// </summary>
        /// <param name="databases">Jellyfin's database.</param>
        /// <returns>The users by id.</returns>
        public static List<JUser> Read(IDbContextFactory<JellyfinDbContext> databases)
        {
            using var db = databases.CreateDbContext();
            // All reads see one moment: limits of before and after an administrator's save must not mix. SQLite takes no
            // lock for this level, and writes go on meanwhile.
            using var moment = db.Database.IsRelational() ? db.Database.BeginTransaction(IsolationLevel.ReadUncommitted) : null;
            return InOneMoment(moment, () => db.Users
                .Include(user => user.Permissions)
                .Include(user => user.Preferences)
                .Include(user => user.AccessSchedules)
                .OrderBy(user => user.Id)
                .AsSplitQuery()
                .AsNoTracking()
                .ToList());
        }

        /// <summary>
        /// Reads, and ends the transaction however that went. Disposing it is not enough: with its lock mode "Pessimistic"
        /// Jellyfin locks the whole database when a transaction begins, and only a commit or a rollback gives it back.
        /// </summary>
        internal static T InOneMoment<T>(IDbContextTransaction? moment, Func<T> read)
        {
            T answer;
            try
            {
                answer = read();
            }
            catch
            {
                moment?.Rollback();
                throw;
            }

            moment?.Commit();
            return answer;
        }

        /// <summary>The names alone, and who administers the server.</summary>
        /// <param name="databases">Jellyfin's database.</param>
        /// <returns>The users by id.</returns>
        public static List<(Guid Id, string Username, bool IsAdministrator)> ReadNames(IDbContextFactory<JellyfinDbContext> databases)
        {
            using var db = databases.CreateDbContext();
            return db.Users
                .OrderBy(user => user.Id)
                .Select(user => new { user.Id, user.Username, IsAdministrator = user.Permissions.Any(p => p.Kind == PermissionKind.IsAdministrator && p.Value) })
                .AsEnumerable()
                .Select(user => (user.Id, user.Username, user.IsAdministrator))
                .ToList();
        }
    }
}
