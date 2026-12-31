using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Threading;
using Jellyfin.Database.Implementations;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Persistence;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity
{
    /// <summary>
    /// Jellyfin's user manager with a memory for the requests to JE. Jellyfin reads the user two or three times for every
    /// request of somebody signed in, each time over 300 rows for some 40 facts (5 to 15 ms and half a megabyte). During a
    /// request to an address of JE this answers <see cref="IUserManager.GetUserById"/> and <see cref="IUserManager.GetUsers"/>
    /// from memory while nothing was written to the database since the user was read (<see cref="DatabaseStamp"/>). Rights and
    /// limits are therefore never older than what Jellyfin itself would read at that moment: there is no time after which
    /// something is forgotten and no event that could be missed. Every other call goes to Jellyfin unchanged.
    /// <para>
    /// Jellyfin has one user manager for everybody, and its own sign-in and rights checks, which run for a request to JE too,
    /// ask that one. So this has to stand in front of it, and looks at each call: whatever is not a request to JE (Jellyfin's
    /// own pages, the apps, other plugins, work in the background) gets Jellyfin's own answer, as if JE were not there.
    /// </para>
    /// <para>
    /// It is a proxy and not a class with Jellyfin's interface, because Jellyfin switches a plugin off as a whole when one
    /// of its classes lacks a method that a newer server added to the interface.
    /// </para>
    /// </summary>
    public class RememberedUsers : DispatchProxy
    {
        // More accounts than any server has: ids nobody has are remembered too.
        private const int MostUsers = 4096;

        // Every route of JE lies below it (JeControllerBase), and no route of anybody else.
        private const string OwnAddresses = "/JellyfinEnhanced/";

        private readonly ConcurrentDictionary<Guid, Known<JUser?>> _users = new();
        private Known<JUser[]>? _all;
        private IUserManager _jellyfin = null!;
        private IDbContextFactory<JellyfinDbContext> _databases = null!;
        private DatabaseStamp _stamp = null!;
        private IHttpContextAccessor _requests = null!;

        /// <summary>Puts the memory in front of the user manager Jellyfin has registered.</summary>
        /// <param name="services">The services of the server, Jellyfin's own already among them.</param>
        /// <returns>The same collection.</returns>
        public static IServiceCollection AddTo(IServiceCollection services)
        {
            var jellyfin = services.LastOrDefault(service => service.ServiceType == typeof(IUserManager));
            if (jellyfin is not { IsKeyedService: false, Lifetime: ServiceLifetime.Singleton, ImplementationType: { } type } || !UserCopy.IsWhole) return services;

            // Jellyfin's own under its own name, so that the server still makes it and disposes of it.
            services.TryAddSingleton(type);
            services.TryAddSingleton<DatabaseStamp>();
            services.AddHttpContextAccessor(); // Jellyfin does so as well; there is one either way
            services.Replace(ServiceDescriptor.Singleton(typeof(IUserManager), provider => InFrontOf(
                (IUserManager)provider.GetRequiredService(type),
                provider.GetRequiredService<IDbContextFactory<JellyfinDbContext>>(),
                provider.GetRequiredService<DatabaseStamp>(),
                provider.GetRequiredService<IHttpContextAccessor>())));
            return services;
        }

        /// <summary>A user manager that remembers what this one read.</summary>
        /// <param name="jellyfin">Jellyfin's user manager.</param>
        /// <param name="databases">Jellyfin's database.</param>
        /// <param name="stamp">Says whether the database changed.</param>
        /// <param name="requests">Says which request a call belongs to.</param>
        /// <returns>The user manager to use in its place.</returns>
        internal static IUserManager InFrontOf(IUserManager jellyfin, IDbContextFactory<JellyfinDbContext> databases, DatabaseStamp stamp, IHttpContextAccessor requests)
        {
            var proxy = Create<IUserManager, RememberedUsers>();
            var memory = (RememberedUsers)proxy;
            (memory._jellyfin, memory._databases, memory._stamp, memory._requests) = (jellyfin, databases, stamp, requests);
            return proxy;
        }

        /// <inheritdoc />
        protected override object? Invoke(MethodInfo? targetMethod, object?[]? args)
            => targetMethod!.Name switch
            {
                nameof(IUserManager.GetUserById) when args is [Guid id] && id != Guid.Empty && IsForJe() => UserById(id),
                nameof(IUserManager.GetUsers) when args is null or [] && IsForJe() => Everybody(),
                _ => targetMethod.Invoke(_jellyfin, BindingFlags.DoNotWrapExceptions, null, args, null),
            };

        /// <summary>Whether this call belongs to a request to JE that is still running.</summary>
        private bool IsForJe()
        {
            try
            {
                // The web server's own record of the request, below the address Jellyfin itself answers at. HttpRequest.Path
                // says the same, but writes into the request to do so, and work beside the request can ask here too.
                return _requests.HttpContext?.Features.Get<IHttpRequestFeature>()?.Path?.StartsWith(OwnAddresses, StringComparison.OrdinalIgnoreCase) == true; // (null once the web server has it ready for the next)
            }
            catch (ObjectDisposedException)
            {
                // It ended between the two questions.
                return false;
            }
        }

        private JUser? UserById(Guid id)
        {
            if (_stamp.Now() is not { } now) return _jellyfin.GetUserById(id);
            if (!_users.TryGetValue(id, out var known) || known.At != now)
            {
                if (_users.Count >= MostUsers) _users.Clear();
                var fresh = new Known<JUser?>(now, () => Read(now, users => users.FirstOrDefault(user => user.Id == id), () => _jellyfin.GetUserById(id)));
                known = _users.AddOrUpdate(id, fresh, (_, other) => other.At == now ? other : fresh);
            }

            try
            {
                return known.Value is { } user ? UserCopy.Of(user) : null;
            }
            catch
            {
                // A read that failed is not an answer: the next one asks again.
                _users.TryRemove(new KeyValuePair<Guid, Known<JUser?>>(id, known));
                throw;
            }
        }

        private JUser[] Everybody()
        {
            if (_stamp.Now() is not { } now) return _jellyfin.GetUsers().ToArray();
            var known = Volatile.Read(ref _all);
            if (known == null || known.At != now)
            {
                known = new Known<JUser[]>(now, () => Read(now, users => users.ToArray(), () => _jellyfin.GetUsers().ToArray()));
                Volatile.Write(ref _all, known);
            }

            try
            {
                return Array.ConvertAll(known.Value, UserCopy.Of);
            }
            catch
            {
                Interlocked.CompareExchange(ref _all, null, known);
                throw;
            }
        }

        // The parts of a user one after the other, some 40 rows in place of 300. Between two statements somebody may write:
        // then the parts can be of two moments, and Jellyfin's single statement is asked instead.
        private T Read<T>(DatabaseStamp.Moment now, Func<IQueryable<JUser>, T> ask, Func<T> askJellyfin)
        {
            try
            {
                using var database = _databases.CreateDbContext();
                var answer = ask(database.Users.AsNoTracking().AsSplitQuery()
                    .Include(user => user.Permissions).Include(user => user.Preferences).Include(user => user.AccessSchedules).Include(user => user.ProfileImage));
                if (_stamp.Now() == now) return answer;
            }
            catch (Exception)
            {
                // Jellyfin's own read says what is wrong.
            }

            return askJellyfin();
        }

        /// <summary>An answer and the state of the database before it was read. Whoever asks first reads, the others wait for it.</summary>
        private sealed class Known<T>(DatabaseStamp.Moment at, Func<T> read)
        {
            private readonly Lazy<T> _value = new(read);

            public DatabaseStamp.Moment At { get; } = at;

            public T Value => _value.Value;
        }
    }
}
