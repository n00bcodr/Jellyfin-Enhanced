using System.Collections.Concurrent;
using System.Data.Common;
using Jellyfin.Data;
using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Locking;
using MediaBrowser.Controller.Library;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;

namespace JE.Tests;

/// <summary>
/// Jellyfin's database as it is on a server: SQLite in a file of its own, a connection for each reader and writer. For what
/// depends on the database itself; a test that only needs rows takes <see cref="UserTable"/>.
/// </summary>
internal sealed class SqliteDatabase : IDbContextFactory<JellyfinDbContext>, IDisposable
{
    private sealed class PassthroughLocking : IEntityFrameworkCoreLockingBehavior
    {
        public void Initialise(DbContextOptionsBuilder optionsBuilder) { }
        public void OnSaveChanges(JellyfinDbContext context, Action saveChanges) => saveChanges();
        public Task OnSaveChangesAsync(JellyfinDbContext context, Func<Task> saveChanges) => Task.CompletedTask;
    }

    private static readonly ConcurrentDictionary<string, WeakReference<SqliteDatabase>> Active = new(StringComparer.Ordinal);
    private static readonly Counter SharedCounter = new();
    internal static readonly IEntityFrameworkCoreLockingBehavior SharedLocking = new PassthroughLocking();
    internal static readonly IJellyfinDatabaseProvider SharedProvider = Mock.Of<IJellyfinDatabaseProvider>();

    // Making the tables takes a quarter of a second: once for all tests.
    private static readonly Lazy<byte[]> Empty = new(() =>
    {
        using var made = new SqliteDatabase([]);
        using (var db = made.CreateDbContext())
        {
            db.Database.EnsureCreated();
            db.Database.ExecuteSqlRaw("PRAGMA journal_mode=WAL");
            db.Database.ExecuteSqlRaw("PRAGMA wal_checkpoint(TRUNCATE)");
        }

        return made.Snapshot();
    });

    private readonly string _file = Path.Combine(Path.GetTempPath(), $"je-sqlite-{Guid.NewGuid():N}.db");
    private readonly DbContextOptions<JellyfinDbContext> _options;
    private int _reads;

    public SqliteDatabase()
        : this(Empty.Value)
    {
    }

    internal SqliteDatabase(byte[] content)
    {
        File.WriteAllBytes(_file, content);
        Active[_file] = new WeakReference<SqliteDatabase>(this);
        // One shared interceptor instance lets EF Core reuse its internal service provider and compiled model across tests.
        _options = new DbContextOptionsBuilder<JellyfinDbContext>().UseSqlite(ConnectionString).AddInterceptors(SharedCounter).Options;
    }

    /// <summary>Checkpoints WAL into the main database file and returns its bytes for fast per-test copies.</summary>
    internal byte[] Snapshot()
    {
        using (var db = CreateDbContext()) db.Database.ExecuteSqlRaw("PRAGMA wal_checkpoint(TRUNCATE)");
        using (var connection = new SqliteConnection(ConnectionString)) SqliteConnection.ClearPool(connection);
        return File.ReadAllBytes(_file);
    }

    public string ConnectionString => $"Data Source={_file}";

    /// <summary>Statements that were sent through Jellyfin's database layer to read.</summary>
    public int Reads => Volatile.Read(ref _reads);

    /// <summary>Called before each such statement.</summary>
    public Action? Reading { get; set; }

    public JellyfinDbContext CreateDbContext() => new(_options, NullLogger<JellyfinDbContext>.Instance, SharedProvider, SharedLocking);

    /// <summary>Changes something the way Jellyfin does: with a context of its own.</summary>
    public void Write(Action<JellyfinDbContext> change)
    {
        using var db = CreateDbContext();
        change(db);
        db.SaveChanges();
    }

    /// <summary>A user as Jellyfin makes one.</summary>
    public User Add(string name)
    {
        var user = new User(name, "default", "default");
        user.AddDefaultPermissions();
        user.AddDefaultPreferences();
        Write(db => db.Users.Add(user));
        return user;
    }

    /// <summary>The user with everything of it, to be changed in this context.</summary>
    public static User Tracked(JellyfinDbContext db, Guid id)
        => db.Users.Include(u => u.Permissions).Include(u => u.Preferences).Include(u => u.AccessSchedules).Include(u => u.ProfileImage).Single(u => u.Id == id);

    /// <summary>Jellyfin's user manager as far as it reads: everything in one statement, each time (UserManager.UserQuery).</summary>
    public Mock<IUserManager> Jellyfin()
    {
        static IQueryable<User> Query(JellyfinDbContext db) => db.Users.AsSingleQuery().Include(u => u.Permissions).Include(u => u.Preferences).Include(u => u.AccessSchedules).Include(u => u.ProfileImage).AsNoTracking();
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(It.IsAny<Guid>())).Returns((Guid id) =>
        {
            if (id == Guid.Empty) throw new ArgumentException("Guid can't be empty", nameof(id));
            using var db = CreateDbContext();
            return Query(db).FirstOrDefault(u => u.Id == id);
        });
        users.Setup(u => u.GetUsers()).Returns(() =>
        {
            using var db = CreateDbContext();
            return Query(db).ToArray();
        });
        return users;
    }

    public void Dispose()
    {
        Active.TryRemove(_file, out _);
        using (var connection = new SqliteConnection(ConnectionString)) SqliteConnection.ClearPool(connection);
        foreach (var file in new[] { _file, _file + "-wal", _file + "-shm" }) File.Delete(file);
    }

    private sealed class Counter : DbCommandInterceptor
    {
        public override InterceptionResult<DbDataReader> ReaderExecuting(DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result)
        {
            if (command.Connection is SqliteConnection sqlite
                && Active.TryGetValue(sqlite.DataSource, out var reference)
                && reference.TryGetTarget(out var database))
            {
                Interlocked.Increment(ref database._reads);
                database.Reading?.Invoke();
            }

            return result;
        }

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
            => ValueTask.FromResult(ReaderExecuting(command, eventData, result));
    }
}
