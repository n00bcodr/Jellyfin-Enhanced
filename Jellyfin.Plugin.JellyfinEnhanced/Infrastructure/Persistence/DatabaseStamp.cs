using System;
using System.Data.Common;
using System.Globalization;
using Jellyfin.Database.Implementations;
using Microsoft.EntityFrameworkCore;

namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Persistence
{
    /// <summary>
    /// Whether anything at all was written to Jellyfin's database since an earlier moment. The database is asked itself:
    /// SQLite counts for each open connection the changes others have committed (<c>PRAGMA data_version</c>), whoever made
    /// them, Jellyfin, a plugin or another program. Two equal moments mean that nothing changed between them, so what was
    /// read after the first is what would be read after the second. The question costs about 5 microseconds; reading one
    /// user costs 5 to 15 milliseconds.
    /// <para>
    /// Take the moment before reading what is to be kept, never after: a change in between then counts as one since.
    /// </para>
    /// </summary>
    public sealed class DatabaseStamp : IDisposable
    {
        private const string Sqlite = "Microsoft.EntityFrameworkCore.Sqlite";

        private readonly IDbContextFactory<JellyfinDbContext> _databases;
        private readonly object _gate = new();

        // One connection of its own, open for good: the count belongs to the connection. It never writes and never keeps a
        // read open, so it holds up neither a write nor the clean-up of the write-ahead log.
        private JellyfinDbContext? _database;
        private DbCommand? _question;
        private long _connection;
        private bool _off;

        /// <summary>Initializes a new instance of the <see cref="DatabaseStamp"/> class.</summary>
        /// <param name="databases">Jellyfin's database.</param>
        public DatabaseStamp(IDbContextFactory<JellyfinDbContext> databases)
        {
            _databases = databases;
        }

        /// <summary>A state of the database. Only good for comparing it with another one.</summary>
        /// <param name="Connection">Which connection counted; the counts of two connections have nothing to do with each other.</param>
        /// <param name="Changes">Its count.</param>
        public readonly record struct Moment(long Connection, long Changes);

        /// <summary>The state of the database now, or null when it cannot say (then nothing kept may be used).</summary>
        /// <returns>The moment, or null.</returns>
        public Moment? Now()
        {
            lock (_gate)
            {
                if (_off) return null;
                try
                {
                    if (_question == null && !Open()) return null;
                    return new Moment(_connection, Convert.ToInt64(_question!.ExecuteScalar(), CultureInfo.InvariantCulture));
                }
                catch (Exception)
                {
                    // Whoever asked reads the database now and meets the reason there. The next question opens it anew.
                    Close();
                    return null;
                }
            }
        }

        /// <inheritdoc />
        public void Dispose()
        {
            lock (_gate)
            {
                _off = true;
                Close();
            }
        }

        private bool Open()
        {
            _connection++;
            _database = _databases.CreateDbContext();
            if (_database.Database.ProviderName != Sqlite)
            {
                _off = true;
                Close();
                return false;
            }

            _database.Database.OpenConnection();
            _question = _database.Database.GetDbConnection().CreateCommand();
            _question.CommandText = "PRAGMA data_version";
            _question.CommandTimeout = 1;
            _question.Prepare();
            return true;
        }

        private void Close()
        {
            _question?.Dispose();
            _question = null;
            _database?.Dispose();
            _database = null;
        }
    }
}
