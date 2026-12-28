using System.Collections;
using System.Reflection;
using Jellyfin.Data;
using Jellyfin.Data.Events;
using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Persistence;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Moq;

namespace JE.Tests.Core;

/// <summary>
/// The memory in front of Jellyfin's user manager decides who may do and see what in every request to JE, so it may never be
/// behind the database, and nobody else on the server gets an answer from it. Everything here runs on SQLite itself, with the
/// changes made on another connection as Jellyfin does, and inside a request to JE unless a test says otherwise.
/// </summary>
public sealed class RememberedUsersTests : IDisposable
{
    // The user with the picture, the permissions, the preferences and the allowed hours.
    private const int StatementsForOneUser = 4;

    private const string ToJe = "/JellyfinEnhanced/bootstrap";
    private const string ToJellyfin = "/Users/Me";

    private static readonly Lazy<(byte[] Bytes, Guid AdaId)> Seeded = new(() =>
    {
        using var database = new SqliteDatabase();
        var ada = database.Add("ada").Id;
        database.Add("bob");
        return (database.Snapshot(), ada);
    });

    private readonly SqliteDatabase _database;
    private readonly Mock<IUserManager> _jellyfin;
    private readonly Server _server;
    private readonly DatabaseStamp _stamp;
    private readonly IUserManager _users;
    private readonly Guid _id;

    public RememberedUsersTests()
    {
        var (bytes, adaId) = Seeded.Value;
        _database = new SqliteDatabase(bytes);
        _jellyfin = _database.Jellyfin();
        _server = new Server(_jellyfin, _database);
        (_stamp, _users) = (_server.Stamp, _server.Users);
        _id = adaId;
        _server.Begin(ToJe);
    }

    public void Dispose()
    {
        _server.Dispose();
        _database.Dispose();
    }

    /// <summary>
    /// As much of a server as this needs: Jellyfin's registrations, JE's after them, and requests whose context ASP.NET makes
    /// and ends. The address below which Jellyfin answers is taken off as Jellyfin does it (Startup.Configure).
    /// </summary>
    private sealed class Server : IDisposable
    {
        private readonly ServiceProvider _services;
        private readonly IHttpContextFactory _contexts;

        public Server(Mock<IUserManager> jellyfin, IDbContextFactory<JellyfinDbContext> databases, IHttpContextAccessor? requests = null)
        {
            var services = new ServiceCollection();
            if (requests != null) services.AddSingleton(requests);
            services.AddOptions().AddHttpContextAccessor().AddSingleton(databases).AddSingleton(jellyfin).AddSingleton<IUserManager, OwnManager>();
            RememberedUsers.AddTo(services);
            _services = services.BuildServiceProvider(new ServiceProviderOptions { ValidateOnBuild = true, ValidateScopes = true });
            _contexts = new DefaultHttpContextFactory(_services);
            Users = _services.GetRequiredService<IUserManager>();
            Stamp = _services.GetRequiredService<DatabaseStamp>();
        }

        public IUserManager Users { get; }

        public DatabaseStamp Stamp { get; }

        public OwnManager Own => _services.GetRequiredService<OwnManager>();

        public IEnumerable<IUserManager> Managers => _services.GetServices<IUserManager>();

        public HttpContext Begin(string path)
        {
            var features = new FeatureCollection();
            features.Set<IHttpRequestFeature>(new HttpRequestFeature { Method = "GET", Path = path });
            features.Set<IHttpResponseFeature>(new HttpResponseFeature());
            return _contexts.Create(features);
        }

        public void End(HttpContext request)
        {
            _contexts.Dispose(request);
            ((DefaultHttpContext)request).Uninitialize(); // the web server's own factory does both in one
        }

        /// <summary>One request from its beginning to its end.</summary>
        public void Request(string path, Action<IUserManager> work, string below = "")
        {
            var app = new ApplicationBuilder(_services);
            app.Map(below, jellyfin => jellyfin.Run(_ => { work(Users); return Task.CompletedTask; }));
            var request = Begin(path);
            try { Assert.True(app.Build()(request).IsCompletedSuccessfully); }
            finally { End(request); }
        }

        public void Dispose() => _services.Dispose();
    }

    [Theory]
    [InlineData("/JellyfinEnhanced/bootstrap", "", true)]
    [InlineData("/jellyfinenhanced/Bootstrap", "", true)] // routes do not mind the case
    [InlineData("/media/JellyfinEnhanced/bootstrap", "/media", true)] // a server below an address of its own
    [InlineData("/Users/Me", "", false)]
    [InlineData("/media/Items", "/media", false)]
    [InlineData("/web/ConfigurationPages", "", false)]
    [InlineData("/JellyfinEnhancedToo/users", "", false)] // another plugin
    [InlineData("/Other/JellyfinEnhanced/users", "", false)]
    public void OnlyARequestToJeIsAnsweredFromMemory(string path, string below, bool remembered)
    {
        _server.Request(ToJe, users => { users.GetUserById(_id); users.GetUsers(); });
        var (own, everybody) = (new User("ada", "default", "default"), new[] { new User("bob", "default", "default") });
        _jellyfin.Setup(users => users.GetUserById(_id)).Returns(own);
        _jellyfin.Setup(users => users.GetUsers()).Returns(everybody);

        var answers = new List<string>();
        _server.Request(path, users => answers =
        [
            ReferenceEquals(own, users.GetUserById(_id)) ? "Jellyfin" : "memory",
            ReferenceEquals(everybody, users.GetUsers()) ? "Jellyfin" : "memory",
        ], below);

        // Who is not JE gets the very objects Jellyfin gives.
        Assert.Equal(remembered ? ["memory", "memory"] : ["Jellyfin", "Jellyfin"], answers);
    }

    [Fact]
    public async Task WorkInTheBackgroundIsAnsweredByJellyfin()
    {
        _server.Request(ToJe, users => users.GetUserById(_id));
        var own = new User("ada", "default", "default");
        _jellyfin.Setup(users => users.GetUserById(_id)).Returns(own);

        // What a request to JE leaves running is work in the background as soon as the request has ended.
        var ended = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        Task<User?>? left = null;
        _server.Request(ToJe, users => left = Task.Run(async () => { await ended.Task; return users.GetUserById(_id); }));
        ended.SetResult();
        Assert.Same(own, await left!);

        // And what no request began, such as a scheduled task.
        using (ExecutionContext.SuppressFlow()) left = Task.Run(() => _users.GetUserById(_id));
        Assert.Same(own, await left);
    }

    /// <summary>The request can end at any moment for work that runs beside it. That is Jellyfin's to answer, and no fault.</summary>
    [Fact]
    public void ARequestThatEndsWhileItIsLookedAtIsAnsweredByJellyfin()
    {
        var requests = new Mock<IHttpContextAccessor>();
        using var server = new Server(_jellyfin, _database, requests.Object);
        var request = server.Begin(ToJe);
        requests.SetupGet(accessor => accessor.HttpContext).Returns(request);
        server.Users.GetUserById(_id);
        var own = new User("ada", "default", "default");
        _jellyfin.Setup(users => users.GetUserById(_id)).Returns(own);

        server.End(request);

        Assert.Same(own, server.Users.GetUserById(_id));
    }

    private static readonly Dictionary<string, (Action<JellyfinDbContext, User> Change, Func<User?, bool> Counts)> Taken = new()
    {
        ["disabled"] = ((_, user) => user.SetPermission(PermissionKind.IsDisabled, true), user => user!.HasPermission(PermissionKind.IsDisabled)),
        ["no administrator any more"] = ((_, user) => user.SetPermission(PermissionKind.IsAdministrator, false), user => !user!.HasPermission(PermissionKind.IsAdministrator)),
        ["a library less"] = ((_, user) => { user.SetPermission(PermissionKind.EnableAllFolders, false); user.SetPreference(PreferenceKind.EnabledFolders, ["f137a2dd21bbc1b99aa5c0f6bf02a805"]); },
            user => !user!.HasPermission(PermissionKind.EnableAllFolders) && user.GetPreference(PreferenceKind.EnabledFolders) is ["f137a2dd21bbc1b99aa5c0f6bf02a805"]),
        ["another password"] = ((_, user) => user.Password = "$PBKDF2-SHA512$other", user => user!.Password == "$PBKDF2-SHA512$other"),
        ["deleted"] = ((db, user) => db.Users.Remove(user), user => user == null),
    };

    public static TheoryData<string> EverythingTaken() => [.. Taken.Keys];

    /// <summary>The dashboard is Jellyfin's: it reads and writes past the memory, and JE's next request may not be behind it.</summary>
    [Theory]
    [MemberData(nameof(EverythingTaken))]
    public void WhatSomebodyMayNoLongerDoCountsForTheNextRequestToJe(string what)
    {
        var (change, counts) = Taken[what];
        _database.Write(db => SqliteDatabase.Tracked(db, _id).SetPermission(PermissionKind.IsAdministrator, true));
        _server.Request(ToJe, users => { Assert.False(counts(users.GetUserById(_id))); Assert.False(counts(users.GetUsers().FirstOrDefault(user => user.Id == _id))); });
        _jellyfin.Setup(users => users.UpdateUserAsync(It.IsAny<User>())).Callback(() => _database.Write(db => change(db, SqliteDatabase.Tracked(db, _id)))).Returns(Task.CompletedTask);

        _server.Request(ToJellyfin, users => Assert.True(users.UpdateUserAsync(users.GetUserById(_id)!).IsCompletedSuccessfully));

        _server.Request(ToJe, users => { Assert.True(counts(users.GetUserById(_id))); Assert.True(counts(users.GetUsers().FirstOrDefault(user => user.Id == _id))); });
    }

    private int ReadsOf(Action action)
    {
        var before = _database.Reads;
        action();
        return _database.Reads - before;
    }

    // Everything there is to see of a user, one line for each fact, whatever Jellyfin adds later.
    private static IEnumerable<string> Facts(object? of, string at = "")
    {
        if (of == null) return [at + " null"];
        if (of is string or ValueType) return [$"{at} {(of is DateTime time ? time.Ticks : of)}"];
        if (of is IEnumerable many) return many.Cast<object>().SelectMany(one => Facts(one, at + "[]")).Order(StringComparer.Ordinal).Prepend(at + " " + of.GetType().Name);
        return of.GetType().GetProperties(BindingFlags.Instance | BindingFlags.Public).Order(Comparer<PropertyInfo>.Create((a, b) => string.CompareOrdinal(a.Name, b.Name)))
            .SelectMany(property => Facts(property.GetValue(of), $"{at}.{property.Name}"));
    }

    private void SameAsJellyfin()
    {
        Assert.Equal(Facts(_jellyfin.Object.GetUserById(_id)), Facts(_users.GetUserById(_id)));
        Assert.Equal(_jellyfin.Object.GetUsers().SelectMany(user => Facts(user)), _users.GetUsers().SelectMany(user => Facts(user)));
    }

    private static readonly Dictionary<string, Action<JellyfinDbContext, User>> Changes = new()
    {
        ["renamed"] = (_, user) => { user.Username = "Grace"; user.NormalizedUsername = "GRACE"; },
        ["another password"] = (_, user) => user.Password = "$PBKDF2-SHA512$other",
        ["age limit set"] = (_, user) => { user.MaxParentalRatingScore = 12; user.MaxParentalRatingSubScore = 1; },
        ["locked after wrong passwords"] = (_, user) => { user.InvalidLoginAttemptCount = 5; user.SetPermission(PermissionKind.IsDisabled, true); },
        ["allowed hours"] = (_, user) => user.AccessSchedules.Add(new AccessSchedule(DynamicDayOfWeek.Weekday, 8, 18, user.Id)),
        ["profile picture"] = (_, user) => user.ProfileImage = new ImageInfo("/config/ada.png"),
        ["only the time of the last visit"] = (_, user) => user.LastActivityDate = new DateTime(2026, 12, 24, 1, 2, 3, DateTimeKind.Utc),
        ["a right that was never stored"] = (_, user) => user.Permissions.Remove(user.Permissions.First()),
    };

    public static TheoryData<string> EveryChange()
    {
        var names = new TheoryData<string>();
        foreach (var name in Changes.Keys) names.Add(name);
        foreach (var kind in Enum.GetValues<PermissionKind>()) names.Add("permission " + kind);
        foreach (var kind in Enum.GetValues<PreferenceKind>()) names.Add("preference " + kind);
        return names;
    }

    private static void Change(JellyfinDbContext db, User user, string what)
    {
        if (Changes.TryGetValue(what, out var change)) change(db, user);
        else if (what.StartsWith("permission ", StringComparison.Ordinal))
        {
            var kind = Enum.Parse<PermissionKind>(what["permission ".Length..]);
            user.SetPermission(kind, !user.HasPermission(kind));
        }
        else user.SetPreference(Enum.Parse<PreferenceKind>(what["preference ".Length..]), ["changed", Guid.NewGuid().ToString("N")]);
    }

    [Theory]
    [MemberData(nameof(EveryChange))]
    public void AChangeCountsFromTheNextRequestOn(string what)
    {
        SameAsJellyfin();
        var before = Facts(_users.GetUserById(_id)).ToArray();

        _database.Write(db => Change(db, SqliteDatabase.Tracked(db, _id), what));

        Assert.NotEqual(before, Facts(_users.GetUserById(_id)));
        SameAsJellyfin();
    }

    [Fact]
    public void AnAccountMadeOrDeletedCountsFromTheNextRequestOn()
    {
        var known = _users.GetUsers().Select(user => user.Id).ToArray();
        var id = Guid.NewGuid();
        Assert.Null(_users.GetUserById(id));

        _database.Write(db => db.Users.Add(new User("eve", "default", "default") { Id = id }));
        Assert.Equal("eve", _users.GetUserById(id)!.Username);
        Assert.Equal([.. known, id], _users.GetUsers().Select(user => user.Id), new SameSet());

        _database.Write(db => db.Users.Remove(db.Users.Single(user => user.Id == id)));
        Assert.Null(_users.GetUserById(id));
        Assert.DoesNotContain(_users.GetUsers(), user => user.Id == id);
    }

    [Fact]
    public void AChangeThatJellyfinsDatabaseLayerDoesNotSeeCountsToo()
    {
        Assert.False(_users.GetUserById(_id)!.HasPermission(PermissionKind.IsAdministrator));

        // Another program, or a plugin with a connection of its own.
        using (var other = new SqliteConnection(_database.ConnectionString))
        {
            other.Open();
            using var command = other.CreateCommand();
            command.CommandText = "UPDATE Permissions SET Value = 1 WHERE Kind = 0";
            Assert.True(command.ExecuteNonQuery() > 0);
        }

        Assert.True(_users.GetUserById(_id)!.HasPermission(PermissionKind.IsAdministrator));
        Assert.All(_users.GetUsers(), user => Assert.True(user.HasPermission(PermissionKind.IsAdministrator)));
    }

    [Fact]
    public void WhileNothingIsWrittenTheDatabaseIsNotAsked()
    {
        Assert.NotNull(_users.GetUserById(_id));
        Assert.Equal(2, _users.GetUsers().Count());
        Assert.Equal(0, ReadsOf(() => { for (var i = 0; i < 100; i++) { Assert.NotNull(_users.GetUserById(_id)); Assert.Equal(2, _users.GetUsers().Count()); } }));
        _jellyfin.Verify(users => users.GetUserById(It.IsAny<Guid>()), Times.Never);
    }

    [Fact]
    public void WhoChangesTheUserTheyWereGivenChangesNobodyElses()
    {
        _database.Write(db => { var user = SqliteDatabase.Tracked(db, _id); user.ProfileImage = new ImageInfo("/config/ada.png"); user.AccessSchedules.Add(new AccessSchedule(DynamicDayOfWeek.Everyday, 8, 18, _id)); });
        var expected = Facts(_users.GetUserById(_id)).ToArray();

        foreach (var user in new[] { _users.GetUserById(_id)!, _users.GetUsers().Single(user => user.Id == _id) })
        {
            user.Username = "changed";
            user.MaxParentalRatingScore = 1;
            user.SetPermission(PermissionKind.IsAdministrator, true);
            user.SetPreference(PreferenceKind.BlockedTags, ["changed"]);
            user.AccessSchedules.Single().StartHour = 1;
            user.ProfileImage!.Path = "changed";
            user.Permissions.Clear();
            user.DisplayPreferences.Add(new DisplayPreferences(_id, Guid.NewGuid(), "changed"));
            user.ItemDisplayPreferences.Add(new ItemDisplayPreferences(_id, Guid.NewGuid(), "changed"));
        }

        Assert.Equal(expected, Facts(_users.GetUserById(_id)));
        Assert.Equal(expected, Facts(_users.GetUsers().Single(user => user.Id == _id)));
    }

    [Fact]
    public void AChangeBetweenTwoPartsOfAUserIsNeverHalfSeen()
    {
        _users.GetUserById(_id);
        var written = 0;
        _database.Write(db => SqliteDatabase.Tracked(db, _id).LastActivityDate = DateTime.UtcNow);
        _database.Reading = () =>
        {
            // The user's row is read, the rights are next: now both change together.
            if (Interlocked.Increment(ref written) != 2) return;
            _database.Reading = null;
            _database.Write(db => { var user = SqliteDatabase.Tracked(db, _id); user.MaxParentalRatingScore = 6; user.SetPermission(PermissionKind.EnableAllFolders, false); });
        };

        var seen = _users.GetUserById(_id)!;

        Assert.Equal((6, false), (seen.MaxParentalRatingScore, seen.HasPermission(PermissionKind.EnableAllFolders)));
        SameAsJellyfin();
    }

    [Fact]
    public async Task RequestsAtTheSameTimeShareOneRead()
    {
        _users.GetUserById(_id);
        _database.Write(db => SqliteDatabase.Tracked(db, _id).MaxParentalRatingScore = 7);
        using var together = new Barrier(8);

        var before = _database.Reads;
        var seen = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => Task.Factory.StartNew(() => { together.SignalAndWait(Until.Hang); return _users.GetUserById(_id)!; }, TaskCreationOptions.LongRunning)));

        Assert.All(seen, user => Assert.Equal(7, user.MaxParentalRatingScore));
        Assert.Equal(8, seen.Distinct(ReferenceEqualityComparer.Instance).Count());
        Assert.Equal(StatementsForOneUser, _database.Reads - before);
    }

    [Fact]
    public void AReadThatFailsIsNotAnAnswer()
    {
        var broken = true;
        var databases = new Mock<IDbContextFactory<JellyfinDbContext>>();
        databases.Setup(d => d.CreateDbContext()).Returns(() => broken ? throw new InvalidOperationException("the disk is away") : _database.CreateDbContext());
        _jellyfin.Setup(users => users.GetUserById(_id)).Returns(() => broken ? throw new InvalidOperationException("the disk is away") : new User("ada", "default", "default"));
        using var server = new Server(_jellyfin, databases.Object);
        server.Begin(ToJe);
        var users = server.Users;

        Assert.Equal("the disk is away", Assert.Throws<InvalidOperationException>(() => users.GetUserById(_id)).Message);
        broken = false;
        Assert.Equal("ada", users.GetUserById(_id)!.Username);
    }

    [Fact]
    public void ADatabaseThatCannotSayWhetherItChangedIsAskedEachTime()
    {
        var table = new UserTable(new User("ada", "default", "default") { Id = _id });
        using var server = new Server(_jellyfin, table);
        server.Begin(ToJe);

        for (var i = 0; i < 3; i++) Assert.Equal("ada", server.Users.GetUserById(_id)!.Username);

        Assert.Null(server.Stamp.Now());
        _jellyfin.Verify(jellyfin => jellyfin.GetUserById(_id), Times.Exactly(3));
    }

    [Fact]
    public void TheCountStartsAnewWithItsConnection()
    {
        var first = _stamp.Now();
        Assert.Equal(first, _stamp.Now());

        // Its connection fails: what was kept until then may not be used any more, also when the new count is the same.
        ((System.Data.Common.DbCommand)typeof(DatabaseStamp).GetField("_question", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(_stamp)!).Connection!.Close();
        Assert.Null(_stamp.Now());
        Assert.NotNull(_stamp.Now());
        Assert.NotEqual(first, _stamp.Now());

        _stamp.Dispose();
        Assert.Null(_stamp.Now());
        Assert.Equal("ada", _users.GetUserById(_id)!.Username);
    }

    [Fact]
    public async Task EverythingElseReachesJellyfinAsItWasAsked()
    {
        Assert.Throws<ArgumentException>(() => _users.GetUserById(Guid.Empty));

        var user = _users.GetUserById(_id)!;
        _jellyfin.Setup(users => users.UpdateUserAsync(user)).ThrowsAsync(new InvalidOperationException("not saved"));
        Assert.Equal("not saved", (await Assert.ThrowsAsync<InvalidOperationException>(() => _users.UpdateUserAsync(user))).Message);
        _jellyfin.Setup(users => users.GetUserByName("nobody")).Throws(new ArgumentException("Invalid username"));
        Assert.Equal("Invalid username", Assert.Throws<ArgumentException>(() => _users.GetUserByName("nobody")).Message);

        User? told = null;
        void Told(object? sender, GenericEventArgs<User> change) => told = change.Argument;
        _users.OnUserUpdated += Told;
        _jellyfin.Raise(users => users.OnUserUpdated += null, _jellyfin.Object, new GenericEventArgs<User>(user));
        Assert.Same(user, told);
        _users.OnUserUpdated -= Told;
        _jellyfin.Raise(users => users.OnUserUpdated += null, _jellyfin.Object, new GenericEventArgs<User>(new User("later", "default", "default")));
        Assert.Same(user, told);
    }

    [Fact]
    public void ItStandsInFrontOfTheManagerJellyfinRegistered()
    {
        OwnManager own;
        using (var server = new Server(_jellyfin, _database))
        {
            own = server.Own;
            Assert.IsNotType<OwnManager>(server.Users);
            Assert.Same(server.Users, Assert.Single(server.Managers));
            Assert.Equal("ada", server.Users.GetFirstUser()!.Username);
            Assert.False(own.Disposed);
        }

        Assert.True(own.Disposed);
    }

    /// <summary>
    /// The setters a copy needs are private to Jellyfin. In a version without one of them every request would fail, so one
    /// copy is tried before JE puts itself in front, and Jellyfin reads its users itself when it cannot be made.
    /// </summary>
    [Fact]
    public void AVersionWhoseUsersCannotBeCopiedIsLeftToJellyfin()
    {
        Assert.False(UserCopy.Works(() => throw new MissingMethodException("set_Permissions")));
        Assert.True(UserCopy.IsWhole);
    }

    [Fact]
    public void WithoutAManagerItKnowsHowToMakeNothingIsPutInFront()
    {
        var none = new ServiceCollection();
        RememberedUsers.AddTo(none);
        Assert.Empty(none);

        var made = new ServiceCollection();
        made.AddSingleton(_jellyfin.Object);
        RememberedUsers.AddTo(made);
        Assert.Same(_jellyfin.Object, Assert.Single(made).ImplementationInstance);
    }

    private sealed class SameSet : IEqualityComparer<IEnumerable<Guid>>
    {
        public bool Equals(IEnumerable<Guid>? x, IEnumerable<Guid>? y) => x!.Order().SequenceEqual(y!.Order());

        public int GetHashCode(IEnumerable<Guid> obj) => 0;
    }

    // Jellyfin's user manager: a class of its own, because the server is told a class and not an object.
    private sealed class OwnManager(Mock<IUserManager> jellyfin) : IUserManager, IDisposable
    {
        public event EventHandler<GenericEventArgs<User>>? OnUserUpdated { add => jellyfin.Object.OnUserUpdated += value; remove => jellyfin.Object.OnUserUpdated -= value; }

        public bool Disposed { get; private set; }

        public void Dispose() => Disposed = true;

        public User? GetUserById(Guid id) => jellyfin.Object.GetUserById(id);

        public User? GetFirstUser() => new("ada", "default", "default");

        public IEnumerable<User> GetUsers() => jellyfin.Object.GetUsers();

        public IEnumerable<Guid> GetUsersIds() => throw new NotSupportedException();

        public Task InitializeAsync() => throw new NotSupportedException();

        public User? GetUserByName(string name) => jellyfin.Object.GetUserByName(name);

        public Task RenameUser(Guid userId, string oldName, string newName) => throw new NotSupportedException();

        public Task UpdateUserAsync(User user) => jellyfin.Object.UpdateUserAsync(user);

        public Task<User> CreateUserAsync(string name) => throw new NotSupportedException();

        public Task DeleteUserAsync(Guid userId) => throw new NotSupportedException();

        public Task ResetPassword(Guid userId) => throw new NotSupportedException();

        public Task ChangePassword(Guid userId, string newPassword) => throw new NotSupportedException();

        public MediaBrowser.Model.Dto.UserDto GetUserDto(User user, string? remoteEndPoint = null) => throw new NotSupportedException();

        public Task<User?> AuthenticateUser(string username, string password, string remoteEndPoint, bool isUserSession) => throw new NotSupportedException();

        public Task<MediaBrowser.Model.Users.ForgotPasswordResult> StartForgotPasswordProcess(string enteredUsername, bool isInNetwork) => throw new NotSupportedException();

        public Task<MediaBrowser.Model.Users.PinRedeemResult> RedeemPasswordResetPin(string pin) => throw new NotSupportedException();

        public MediaBrowser.Model.Dto.NameIdPair[] GetAuthenticationProviders() => throw new NotSupportedException();

        public MediaBrowser.Model.Dto.NameIdPair[] GetPasswordResetProviders() => throw new NotSupportedException();

        public Task UpdateConfigurationAsync(Guid userId, MediaBrowser.Model.Configuration.UserConfiguration config) => throw new NotSupportedException();

        public Task UpdatePolicyAsync(Guid userId, MediaBrowser.Model.Users.UserPolicy policy) => throw new NotSupportedException();

        public Task ClearProfileImageAsync(User user) => throw new NotSupportedException();
    }
}
