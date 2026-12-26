using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Serialization;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using Xunit;
using JE.Tests.Features.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// The per-user access sets that filter the tag cache (TagCacheService.ResolveUserAccess): what a set holds,
/// which request may use which set, one query for the requests that miss together, the digest an expired
/// set with the same ids keeps, and the access set /bootstrap prepares for a returning tag-cache reader.
/// </summary>
[Collection("Plugin singleton")]
public class TagCacheAccessSetTests
{
    private static readonly Guid First = Guid.NewGuid(), Second = Guid.NewGuid();

    private static TagCacheService Create(JE.Tests.ApiPluginFixture f, Mock<ILibraryManager> library, Dictionary<string, TagCacheEntry>? items = null)
    {
        f.Plugin.Configuration.TagCacheServerMode = true;
        Directory.CreateDirectory(f.Core.ConfigRoot);
        items ??= new() { [First.ToString("N")] = Movie(100, "First secret"), [Second.ToString("N")] = Movie(200, "Second secret") };
        File.WriteAllText(Path.Combine(f.Core.ConfigRoot, "tag-cache.json"), JsonSerializer.Serialize(new { SchemaVersion = TagCacheService.CurrentCacheSchemaVersion, Version = 7, LastModified = 200, LastReconciledUtcTicks = new DateTime(2026, 1, 1).Ticks, Items = items }));
        var cache = new TagCacheService(library.Object, f.Core.Paths.Object, Mock.Of<ILocalizationManager>(), f.Core.Logger, new MatroskaLanguageCache(f.Core.Paths.Object, f.Core.Logger));
        cache.LoadFromDisk();
        return cache;
    }

    private static TagCacheEntry Movie(long updated, string genre) => new() { Type = "Movie", Genres = [genre], LastUpdated = updated };

    private static User NewUser(string name) => new(name, "default", "default") { Id = Guid.NewGuid() };

    /// <summary>An administrator's policy save of <paramref name="user"/>: a parental rating limit, and with it a new RowVersion.</summary>
    private static User SavePolicy(User user)
    {
        user.MaxParentalRatingScore = 10;
        user.OnSavingChanges();
        return user;
    }

    /// <summary>
    /// A fresh copy of <paramref name="user"/>'s record after Jellyfin's activity save (SessionManager.LogSessionActivity,
    /// at most once a minute per user) or a sign-in: those columns and the RowVersion moved, every other column is as it was.
    /// </summary>
    private static User ActivitySaved(User user)
    {
        var copy = new User(user.Username, user.AuthenticationProviderId, user.PasswordResetProviderId)
        {
            Id = user.Id,
            MaxParentalRatingScore = user.MaxParentalRatingScore,
            LastActivityDate = DateTime.UtcNow,
            LastLoginDate = DateTime.UtcNow,
            InvalidLoginAttemptCount = 0,
        };
        foreach (var permission in user.Permissions.Reverse()) copy.Permissions.Add(new Permission(permission.Kind, permission.Value));
        foreach (var preference in user.Preferences.Reverse()) copy.Preferences.Add(new Preference(preference.Kind, preference.Value));
        for (var i = 0; i <= user.RowVersion; i++) copy.OnSavingChanges();
        return copy;
    }

    /// <summary>Runs <paramref name="body"/> on its own thread, so a test can block it inside the access query.</summary>
    private static Task<T> OnThread<T>(Func<T> body) => Until.OnThread(body, out _);

    /// <summary>Starts <paramref name="body"/> on its own thread and returns once it waits there for another request's query.</summary>
    private static Task<T> OnThreadThatWaits<T>(Func<T> body)
    {
        var running = Until.OnThread(body, out var thread);
        Until.BlockedOrEnded(thread);
        Assert.False(running.IsCompleted, "the request waits");
        return running;
    }

    [Fact]
    public void ASetHoldsExactlyTheQueriedIdsWhetherOrNotTheCacheHasAnEntryForThem()
    {
        // Entries name ids the cache has no entry for (a newest episode in an excluded library or a virtual
        // one, a status source episode): the user's access to them decides what the entry shows.
        using var f = new JE.Tests.ApiPluginFixture();
        var series = Guid.NewGuid(); var uncachedSeen = Guid.NewGuid(); var uncachedHidden = Guid.NewGuid();
        var seriesKey = series.ToString("N");
        var alice = NewUser("alice"); var bob = NewUser("bob");
        var library = new Mock<ILibraryManager>();
        library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => q.User == alice ? [series, uncachedSeen, First] : [series]);
        using var cache = Create(f, library, new()
        {
            [seriesKey] = new()
            {
                Type = "Series", DateCreated = 100, LastUpdated = 100, LatestEpisodeAdded = 500, LatestEpisodeId = uncachedSeen.ToString("N"),
                EpisodeIndex = new() { Season = 1, Episode = 2 }, StatusEpisodeIds = [uncachedSeen.ToString("N"), uncachedHidden.ToString("N")],
            },
            [First.ToString("N")] = Movie(100, "First secret"),
            [Second.ToString("N")] = Movie(200, "Second secret"),
        });

        var forAlice = cache.GetCacheForUser(alice, out _, out _, out var aliceRevision);
        Assert.Equal(new[] { First.ToString("N"), seriesKey }.Order(), forAlice.Keys.Order());
        Assert.Equal(500, forAlice[seriesKey].LatestEpisodeAdded); // an uncached id she can see
        Assert.Null(forAlice[seriesKey].EpisodeIndex);             // one source she cannot see drops the status facts
        var forBob = cache.GetCacheForUser(bob, out _, out _, out var bobRevision);
        Assert.Equal(new[] { seriesKey }, forBob.Keys);
        Assert.Null(forBob[seriesKey].LatestEpisodeAdded);
        Assert.NotEqual(aliceRevision, bobRevision);
        // A delta answers with the same revision, from the same sets.
        Assert.Empty(cache.GetCacheForUser(alice, out _, out _, out var aliceDelta, since: 200));
        Assert.Equal(aliceRevision, aliceDelta);
    }

    [Fact]
    public void AnAccessSetHoldsTheCacheKeyStringsAndExactlyTheIds()
    {
        var cached = Guid.NewGuid(); var other = Guid.NewGuid(); var outside = Guid.NewGuid(); var upper = Guid.NewGuid();
        var cache = new ConcurrentDictionary<string, TagCacheEntry>();
        cache[new string(cached.ToString("N").ToCharArray())] = new();
        cache[other.ToString("N")] = new();
        // A key in another case is a different key: the set holds the id's own (lower-case) form, as before.
        cache[upper.ToString("N").ToUpperInvariant()] = new();
        var keys = cache.Keys.ToDictionary(key => key, StringComparer.Ordinal);

        var set = TagCacheService.AccessSet([cached, outside, cached, other, upper], cache);

        Assert.Equal(new[] { cached, other, outside, upper }.Select(id => id.ToString("N")).Order(StringComparer.Ordinal), set.Order(StringComparer.Ordinal));
        Assert.True(set.TryGetValue(cached.ToString("N"), out var stored)); Assert.Same(keys[cached.ToString("N")], stored);
        Assert.True(set.TryGetValue(other.ToString("N"), out stored)); Assert.Same(keys[other.ToString("N")], stored);
        Assert.Contains(outside.ToString("N"), set);
        Assert.DoesNotContain(upper.ToString("N").ToUpperInvariant(), set);
        Assert.Empty(TagCacheService.AccessSet([], cache));
    }

    [Fact]
    public async Task RequestsThatMissTogetherShareOneQuery()
    {
        using var f = new JE.Tests.ApiPluginFixture();
        var alice = NewUser("alice");
        var queries = 0; using var entered = new ManualResetEventSlim(); using var release = new ManualResetEventSlim();
        var library = new Mock<ILibraryManager>();
        library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery _) =>
        {
            Interlocked.Increment(ref queries); entered.Set();
            Assert.True(release.Wait(Until.Hang));
            return [First];
        });
        using var cache = Create(f, library);

        // Full loads and deltas alike: every one of them resolves the same user's set.
        (Dictionary<string, TagCacheEntry> Items, string Revision) Ask(bool delta)
        {
            string revision;
            var items = delta ? cache.GetCacheForUser(alice, out _, out _, out revision, since: 50) : cache.GetCacheForUser(alice, out _, out _, out revision);
            return (items, revision);
        }

        var leader = OnThread(() => Ask(false));
        Assert.True(entered.Wait(Until.Hang));
        var followers = Enumerable.Range(0, 7).Select(i => OnThreadThatWaits(() => Ask(i % 2 == 1))).ToArray();
        release.Set();
        var answers = await Task.WhenAll(followers.Prepend(leader));

        Assert.Equal(1, queries);
        Assert.All(answers, answer => Assert.Equal(new[] { First.ToString("N") }, answer.Items.Keys));
        Assert.Single(answers.Select(answer => answer.Revision).Distinct());
    }

    [Fact]
    public async Task UsersNeverShareAQueryOrASet()
    {
        using var f = new JE.Tests.ApiPluginFixture();
        var alice = NewUser("alice"); var bob = NewUser("bob");
        var queries = 0; using var bothIn = new CountdownEvent(2);
        var library = new Mock<ILibraryManager>();
        library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
        {
            Interlocked.Increment(ref queries); bothIn.Signal();
            Assert.True(bothIn.Wait(Until.Hang)); // both queries run at once
            return q.User == alice ? [First] : [Second];
        });
        using var cache = Create(f, library);

        var a = OnThread(() => cache.GetCacheForUser(alice, out _, out _));
        var b = OnThread(() => cache.GetCacheForUser(bob, out _, out _));
        Assert.Equal(new[] { First.ToString("N") }, (await a).Keys);
        Assert.Equal(new[] { Second.ToString("N") }, (await b).Keys);
        Assert.Equal(2, queries);
    }

    [Fact]
    public async Task ARequestAfterAnInvalidationNeverUsesTheSetComputedBeforeIt()
    {
        // A set computed before an access change serves its own request, never one that started after it.
        using var f = new JE.Tests.ApiPluginFixture();
        var alice = NewUser("alice");
        var queries = 0; Guid[] access = [First]; using var entered = new ManualResetEventSlim(); using var release = new ManualResetEventSlim();
        var library = new Mock<ILibraryManager>();
        library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery _) =>
        {
            var answer = access;
            if (Interlocked.Increment(ref queries) == 1) { entered.Set(); Assert.True(release.Wait(Until.Hang)); }
            return answer;
        });
        using var cache = Create(f, library);

        var before = OnThread(() => cache.GetCacheForUser(alice, out _, out _));
        Assert.True(entered.Wait(Until.Hang));
        access = [First, Second];
        cache.InvalidateUserAccess();
        var after = cache.GetCacheForUser(alice, out _, out _, out var afterRevision);
        Assert.Equal(2, after.Count); Assert.Equal("all", afterRevision);
        release.Set();
        Assert.Equal(new[] { First.ToString("N") }, (await before).Keys);
        // The later set is the one kept.
        Assert.Equal(2, cache.GetCacheForUser(alice, out _, out _).Count);
        Assert.Equal(2, queries);
    }

    [Fact]
    public async Task AFailedAccessQueryFailsOnlyTheRequestThatRanIt()
    {
        using var f = new JE.Tests.ApiPluginFixture();
        var alice = NewUser("alice");
        var queries = 0; using var entered = new ManualResetEventSlim(); using var release = new ManualResetEventSlim();
        var library = new Mock<ILibraryManager>();
        library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery _) =>
        {
            if (Interlocked.Increment(ref queries) == 1)
            {
                entered.Set(); Assert.True(release.Wait(Until.Hang));
                throw new InvalidOperationException("database busy");
            }

            return [First];
        });
        using var cache = Create(f, library);

        var failing = OnThread(() => cache.GetCacheForUser(alice, out _, out _));
        Assert.True(entered.Wait(Until.Hang));
        var waiting = OnThreadThatWaits(() => cache.GetCacheForUser(alice, out _, out _));
        release.Set();
        await Assert.ThrowsAsync<InvalidOperationException>(() => failing);
        Assert.Equal(new[] { First.ToString("N") }, (await waiting).Keys);
        Assert.Equal(2, queries);
    }

    [Fact]
    public async Task RequestsWaitingOnAQueryThatKeepsFailingRunTheirOwnQueriesAtOnce()
    {
        // A query that keeps failing (a busy database during a scan) must not make each waiting request also
        // wait out every failure ahead of it: they all query at once, so each fails in about one query's time.
        const int waiters = 4;
        using var f = new JE.Tests.ApiPluginFixture();
        var alice = NewUser("alice");
        var queries = 0; var together = 0; var alone = false;
        using var entered = new ManualResetEventSlim(); using var release = new ManualResetEventSlim(); using var allIn = new CountdownEvent(waiters);
        var library = new Mock<ILibraryManager>();
        library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery _) =>
        {
            if (Interlocked.Increment(ref queries) == 1)
            {
                entered.Set(); Assert.True(release.Wait(Until.Hang));
            }
            else
            {
                allIn.Signal();
                if (!Volatile.Read(ref alone) && allIn.Wait(Until.Hang)) Interlocked.Increment(ref together);
                else Volatile.Write(ref alone, true); // one hang is enough
            }

            throw new InvalidOperationException("database busy");
        });
        using var cache = Create(f, library);

        var leader = OnThread(() => cache.GetCacheForUser(alice, out _, out _));
        Assert.True(entered.Wait(Until.Hang));
        var waiting = Enumerable.Range(0, waiters).Select(i => OnThreadThatWaits(() => cache.GetCacheForUser(alice, out _, out _, since: i % 2 == 1 ? 50 : (long?)null))).ToArray();
        release.Set();

        foreach (var request in waiting.Prepend(leader)) await Assert.ThrowsAsync<InvalidOperationException>(() => request);
        Assert.Equal((1 + waiters, waiters), (queries, together));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ARequestThatQueriesAfterAFailedSharedQueryNeverLeavesItsOlderUserRecordsSetForLaterRequests(bool recordVersionMoves)
    {
        // Jellyfin 12: a request holds the user record it looked up when an administrator revokes access (the save
        // publishes UserUpdated). The shared query it waited on then fails, and it queries with that older record.
        // That answer is its own, as its own query's was before queries were shared; a request with the saved
        // record queries again. Without a saved change to the record, only the generation it first observed keeps it out.
        using var f = new JE.Tests.ApiPluginFixture();
        var before = NewUser("alice");
        var after = new User("alice", "default", "default") { Id = before.Id };
        if (recordVersionMoves) SavePolicy(after);
        var queries = 0; using var entered = new ManualResetEventSlim(); using var release = new ManualResetEventSlim();
        var library = new Mock<ILibraryManager>();
        library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
        {
            if (Interlocked.Increment(ref queries) == 1)
            {
                entered.Set(); Assert.True(release.Wait(Until.Hang));
                throw new InvalidOperationException("database busy");
            }

            return ReferenceEquals(q.User, before) ? [First, Second] : [First];
        });
        using var cache = Create(f, library);

        var failing = OnThread(() => cache.GetCacheForUser(before, out _, out _));
        Assert.True(entered.Wait(Until.Hang));
        var waiting = OnThreadThatWaits(() => cache.GetCacheForUser(before, out _, out _));
        cache.InvalidateUserAccess(); // the policy save's UserUpdated
        release.Set();
        await Assert.ThrowsAsync<InvalidOperationException>(() => failing);
        Assert.Equal(2, (await waiting).Count);

        Assert.Equal(new[] { First.ToString("N") }, cache.GetCacheForUser(after, out _, out _).Keys);
        Assert.Equal(3, queries);
    }

    [Fact]
    public async Task ARequestAfterAPolicySaveWithoutAnEventNeverJoinsAQueryStartedBeforeIt()
    {
        // A policy saved without a UserUpdated event this process sees; the save moves the user's RowVersion. Every
        // lookup returns its own copy of the record: copies of one saved version share a query, a newer one never
        // joins a query of an older one.
        using var f = new JE.Tests.ApiPluginFixture();
        var before = NewUser("alice");
        var copy = new User("alice", "default", "default") { Id = before.Id };
        var after = SavePolicy(new User("alice", "default", "default") { Id = before.Id });
        var queries = 0; using var entered = new ManualResetEventSlim(); using var release = new ManualResetEventSlim();
        var library = new Mock<ILibraryManager>();
        library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
        {
            if (Interlocked.Increment(ref queries) == 1) { entered.Set(); Assert.True(release.Wait(Until.Hang)); }
            return q.User!.RowVersion == before.RowVersion ? [First, Second] : [First];
        });
        using var cache = Create(f, library);

        var leader = OnThread(() => cache.GetCacheForUser(before, out _, out _));
        Assert.True(entered.Wait(Until.Hang));
        var sameRecord = OnThreadThatWaits(() => cache.GetCacheForUser(copy, out _, out _));
        var saved = await OnThread(() => cache.GetCacheForUser(after, out _, out _)).WaitAsync(Until.Hang);
        Assert.Equal(new[] { First.ToString("N") }, saved.Keys);
        release.Set();
        Assert.Equal(2, (await leader).Count);
        Assert.Equal(2, (await sameRecord).Count);
        Assert.Equal(2, queries);

        // Whichever of the two sets was stored last, a request with the saved record never gets the older one.
        Assert.Equal(new[] { First.ToString("N") }, cache.GetCacheForUser(after, out _, out _).Keys);
    }

    [Fact]
    public void AnExpiredSetWithTheSameIdsKeepsItsDigestUntilTheCacheChanges()
    {
        using var f = new JE.Tests.ApiPluginFixture();
        var alice = NewUser("alice");
        var queries = 0; Guid[] access = [First];
        var library = new Mock<ILibraryManager>();
        library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery _) => { Interlocked.Increment(ref queries); return access; });
        using var cache = Create(f, library);
        cache.AccessSetTtl = TimeSpan.Zero; // every request finds its set expired

        Assert.Empty(cache.GetCacheForUser(alice, out _, out _, out var revision, since: 200));
        var walks = cache.AccessDigestWalks;
        // Same ids, same cache state: the delta answers from the kept digest, without a walk.
        Assert.Empty(cache.GetCacheForUser(alice, out _, out _, out var again, since: 200));
        Assert.Equal((2, walks, revision), (queries, cache.AccessDigestWalks, again));

        // The cache changed: the digest named the old state, so the delta walks (and sends the new entry).
        cache.PutEntry(First, Movie(300, "First changed"));
        Assert.Equal(new[] { First.ToString("N") }, cache.GetCacheForUser(alice, out _, out _, out var changedState, since: 200).Keys);
        Assert.Equal(walks + 1, cache.AccessDigestWalks);
        Assert.Equal(revision, changedState);

        // Other ids: a new walk and a new revision.
        access = [First, Second];
        Assert.Single(cache.GetCacheForUser(alice, out _, out _, out var wider, since: 250));
        Assert.Equal(walks + 2, cache.AccessDigestWalks);
        Assert.Equal("all", wider); Assert.NotEqual(revision, wider);
    }

    /// <summary>A set names every item its user can see; a user who left stops costing that memory once somebody else asks.</summary>
    [Fact]
    public void ASetNobodyAsksForIsLetGoWhenAnotherUsersIsStored()
    {
        using var f = new JE.Tests.ApiPluginFixture();
        var alice = NewUser("alice"); var bob = NewUser("bob");
        var library = new Mock<ILibraryManager>();
        library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns([First]);
        using var cache = Create(f, library);
        var sets = (System.Collections.IDictionary)typeof(TagCacheService).GetField("_userAccessCache", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.GetValue(cache)!;

        cache.GetCacheForUser(alice, out _, out _);
        cache.GetCacheForUser(bob, out _, out _);
        Assert.Equal(2, sets.Count); // both in use
        cache.InvalidateUserAccess();

        cache.GetCacheForUser(alice, out _, out _);
        cache.AccessSetIdleLimit = TimeSpan.Zero; // Alice's is now older than any set may get unasked
        cache.GetCacheForUser(bob, out _, out _);
        Assert.Equal(new[] { bob.Id.ToString("N") }, sets.Keys.Cast<string>());
    }

    /// <summary>GET tag-cache and GET bootstrap over a real TagCacheService, with Alice and Bob as users.</summary>
    private sealed class Server : IDisposable
    {
        public readonly JE.Tests.ApiPluginFixture Fixture = new();
        public readonly User Alice = NewUser("alice"), Bob = NewUser("bob");
        public readonly Mock<ILibraryManager> Library = new();
        public readonly Mock<IUserManager> Users = new();
        public readonly TagCacheService Cache;
        /// <summary>The controller of the request in progress (a new one per request, see SignIn).</summary>
        public JePlatformController Controller { get; private set; }
        public int Queries;
        private readonly ServiceProvider _provider;
        private readonly MaintenanceModeService _maintenance;

        public Server()
        {
            Users.Setup(x => x.GetUserById(Alice.Id)).Returns(Alice);
            Users.Setup(x => x.GetUserById(Bob.Id)).Returns(Bob);
            Library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
            {
                Interlocked.Increment(ref Queries);
                return q.User == Alice ? [First] : [Second];
            });
            Fixture.Plugin.Configuration.SpoilerBlurEnabled = false;
            Fixture.Plugin.Configuration.ShowUserReviews = false;
            Cache = Create(Fixture, Library);
            var services = new ServiceCollection();
            services.AddLogging();
            services.AddControllers().AddJsonOptions(options =>
            {
                options.JsonSerializerOptions.PropertyNamingPolicy = null;
                options.JsonSerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull;
            });
            _provider = services.BuildServiceProvider();
            _maintenance = new MaintenanceModeService(Mock.Of<IUserManager>(), Mock.Of<MediaBrowser.Controller.Session.ISessionManager>(), Fixture.Core.Paths.Object, Fixture.Core.Logger);
            Controller = NewController();
        }

        // ASP.NET creates a controller for each request, and the controller reads each user once per request
        // (UserLookupMemo): every Read and Bootstrap is a request of its own, so it gets a new controller.
        private JePlatformController NewController() =>
            JE.Tests.ApiAssetTests.Controller(Fixture.Core, Users.Object, Cache, Library.Object, Mock.Of<IUserDataManager>(), Fixture.Core.Manager, _maintenance);

        private void SignIn(User caller, bool admin)
        {
            Controller = NewController();
            Controller.ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext { RequestServices = _provider, User = PrivacyPolicyTests.Principal(caller.Id, admin) }
            };
        }

        /// <summary>GET tag-cache as <paramref name="caller"/>; the response's filterRevision.</summary>
        public async Task<string> Read(User caller, Guid? route = null, long? since = null, string? known = null, bool admin = false)
        {
            SignIn(caller, admin);
            var http = Controller.HttpContext;
            http.Request.Method = "GET";
            using var stream = new MemoryStream();
            http.Response.Body = stream;
            var result = await ApiAssetTests.SiblingOf<JeMediaTagsController>(Controller).GetTagCache(route ?? caller.Id, since, known);
            await result.ExecuteResultAsync(new ActionContext(http, new RouteData(), new ActionDescriptor()));
            Assert.Equal(200, http.Response.StatusCode);
            using var json = JsonDocument.Parse(stream.ToArray());
            return json.RootElement.GetProperty("filterRevision").GetString()!;
        }

        /// <summary>GET bootstrap as <paramref name="caller"/>, then wait for any warm it started.</summary>
        public async Task Bootstrap(User caller)
        {
            StartBootstrap(caller);
            await Cache.AccessWarmsIdle();
        }

        /// <summary>GET bootstrap as <paramref name="caller"/>, without waiting for a warm it started.</summary>
        public void StartBootstrap(User caller)
        {
            SignIn(caller, false);
            Assert.IsType<JsonResult>(Controller.GetBootstrap());
        }

        public void Dispose()
        {
            Cache.Dispose();
            _provider.Dispose();
            Fixture.Dispose();
        }
    }

    [Fact]
    public async Task BootstrapPreparesTheAccessSetOfAReturningTagCacheReaderAheadOfTheirDelta()
    {
        using var server = new Server();
        var alice = server.Alice;
        var revision = await server.Read(alice);
        Assert.Equal(revision, await server.Read(alice, since: 200, known: revision));
        Assert.Equal(1, server.Queries);

        // A library change drops every set; the next page load's bootstrap computes hers before her delta asks.
        server.Cache.InvalidateUserAccess();
        await server.Bootstrap(alice);
        Assert.Equal(2, server.Queries);
        var walks = server.Cache.AccessDigestWalks;
        Assert.Equal(revision, await server.Read(alice, since: 200, known: revision));
        Assert.Equal((2, walks), (server.Queries, server.Cache.AccessDigestWalks));

        // Still current: nothing to prepare.
        await server.Bootstrap(alice);
        Assert.Equal(2, server.Queries);
    }

    [Fact]
    public async Task BootstrapWarmsOnlyUsersWhoReadTheirOwnTagCacheAndOnceForEachRead()
    {
        using var server = new Server();
        var (alice, bob) = (server.Alice, server.Bob);

        // Never read: nothing. An administrator reading Alice's cache does not make her a reader.
        await server.Bootstrap(alice);
        await server.Read(bob, route: alice.Id, admin: true);
        server.Cache.InvalidateUserAccess();
        var queries = server.Queries;
        await server.Bootstrap(alice);
        Assert.Equal(queries, server.Queries);

        // Her own read makes her one: one warm per read.
        var revision = await server.Read(alice);
        server.Cache.InvalidateUserAccess();
        await server.Bootstrap(alice);
        Assert.Equal(queries + 2, server.Queries);
        server.Cache.InvalidateUserAccess();
        await server.Bootstrap(alice);
        Assert.Equal(queries + 2, server.Queries);
        Assert.Equal(revision, await server.Read(alice, since: 200, known: revision));
        Assert.Equal(queries + 3, server.Queries);
        server.Cache.InvalidateUserAccess();
        await server.Bootstrap(alice);
        Assert.Equal(queries + 4, server.Queries);

        // With the server tag cache off, no warm.
        await server.Read(alice, since: 200, known: revision);
        server.Cache.InvalidateUserAccess();
        server.Fixture.Plugin.Configuration.TagCacheServerMode = false;
        await server.Bootstrap(alice);
        Assert.Equal(queries + 4, server.Queries);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ABootstrapWarmWhoseUserLookupCrossesAnAccessChangeLeavesNoSet(bool recordVersionMoves)
    {
        // Jellyfin 12: the warm reads her record just before an administrator revokes her access, and the save's
        // UserUpdated arrives while that lookup returns. Her next request, with the saved record, must not get a
        // set computed from the older one. (WarmUserAccess with the lookup /bootstrap hands it.)
        using var server = new Server();
        var before = server.Alice;
        var after = new User("alice", "default", "default") { Id = before.Id };
        if (recordVersionMoves) SavePolicy(after);
        server.Library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
        {
            Interlocked.Increment(ref server.Queries);
            return ReferenceEquals(q.User, before) ? [First, Second] : [First];
        });
        var revision = await server.Read(before);
        server.Cache.InvalidateUserAccess();

        await server.Cache.WarmUserAccess(before.Id, () =>
        {
            server.Cache.InvalidateUserAccess();
            return before;
        });

        server.Users.Setup(x => x.GetUserById(before.Id)).Returns(after);
        Assert.NotEqual(revision, await server.Read(after, since: 200, known: revision));
    }

    [Fact]
    public async Task ASetWarmedJustBeforeAPolicySaveWithoutAnEventIsNotUsedAfterIt()
    {
        // A policy saved without a UserUpdated event this process sees; the save moves the user's RowVersion.
        // Bootstrap warms her set with her record just before an administrator restricts her: her next request,
        // with the saved record, queries again. Another copy of that saved record then uses the new set.
        using var server = new Server();
        var before = server.Alice;
        User Saved() => SavePolicy(new User("alice", "default", "default") { Id = before.Id });
        server.Library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
        {
            Interlocked.Increment(ref server.Queries);
            return q.User!.RowVersion == before.RowVersion ? [First, Second] : [First];
        });
        var revision = await server.Read(before);
        server.Cache.InvalidateUserAccess();
        await server.Bootstrap(before);
        var queries = server.Queries;

        var after = Saved();
        server.Users.Setup(x => x.GetUserById(before.Id)).Returns(after);
        var restricted = await server.Read(after, since: 200, known: revision);
        Assert.NotEqual(revision, restricted);
        Assert.Equal(queries + 1, server.Queries);

        var again = Saved();
        server.Users.Setup(x => x.GetUserById(before.Id)).Returns(again);
        Assert.Equal(restricted, await server.Read(again, since: 200, known: restricted));
        Assert.Equal(queries + 1, server.Queries);
    }

    [Fact]
    public async Task ATagCacheReadWhileAWarmRunsStillEarnsTheNextWarm()
    {
        // Her page reads the tag cache while a warm for her is still running, and another page load's bootstrap
        // arrives then too: that bootstrap starts nothing and must leave her read counted for a later one.
        using var server = new Server();
        var alice = server.Alice;
        using var entered = new ManualResetEventSlim(); using var release = new ManualResetEventSlim(true);
        server.Library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery _) =>
        {
            Interlocked.Increment(ref server.Queries);
            if (!release.IsSet) { entered.Set(); Assert.True(release.Wait(Until.Hang)); }
            return [First];
        });
        await server.Read(alice);
        server.Cache.InvalidateUserAccess();

        release.Reset();
        server.StartBootstrap(alice);
        Assert.True(entered.Wait(Until.Hang));
        server.Cache.NoteTagCacheReader(alice.Id); // GET tag-cache notes her read before it resolves her set
        server.StartBootstrap(alice);
        release.Set();
        await server.Cache.AccessWarmsIdle();
        var queries = server.Queries;

        server.Cache.InvalidateUserAccess();
        await server.Bootstrap(alice);
        Assert.Equal(queries + 1, server.Queries);
    }

    [Fact]
    public void TheAccessFingerprintIgnoresOnlyTheColumnsJellyfinWritesForActivity()
    {
        User Record()
        {
            var user = new User("alice", "default", "default") { Id = First, MaxParentalRatingScore = 13 };
            user.Permissions.Add(new Permission(PermissionKind.EnableAllFolders, false));
            user.Permissions.Add(new Permission(PermissionKind.IsDisabled, false));
            user.Preferences.Add(new Preference(PreferenceKind.EnabledFolders, Second.ToString("N")));
            user.Preferences.Add(new Preference(PreferenceKind.BlockedTags, "gore"));
            return user;
        }

        var fingerprint = TagCacheService.AccessFingerprint(Record());

        // The activity save and a sign-in (LastActivityDate, LastLoginDate, InvalidLoginAttemptCount, RowVersion), loaded
        // with its permissions and preferences in another order.
        var active = ActivitySaved(Record());
        active.InvalidLoginAttemptCount = 2;
        Assert.NotEqual(Record().RowVersion, active.RowVersion);
        Assert.Equal(fingerprint, TagCacheService.AccessFingerprint(active));

        // Every change to what the access query reads, and to the other columns, is a different record.
        var changes = new Action<User>[]
        {
            u => u.MaxParentalRatingScore = 10,
            u => u.MaxParentalRatingScore = null,
            u => u.MaxParentalRatingSubScore = 1,
            u => u.Permissions.First(p => p.Kind == PermissionKind.EnableAllFolders).Value = true,
            u => u.Permissions.Add(new Permission(PermissionKind.IsAdministrator, false)),
            u => u.Preferences.First(p => p.Kind == PreferenceKind.EnabledFolders).Value = First.ToString("N"),
            u => u.Preferences.First(p => p.Kind == PreferenceKind.BlockedTags).Value = string.Empty,
            u => u.Preferences.Add(new Preference(PreferenceKind.AllowedTags, "gore")),
            u => u.AccessSchedules.Add(new AccessSchedule(DynamicDayOfWeek.Monday, 1, 2, u.Id)),
            u => u.DisplayMissingEpisodes = true,
            u => u.EnableUserPreferenceAccess = false,
        };
        foreach (var change in changes)
        {
            var changed = Record();
            change(changed);
            Assert.NotEqual(fingerprint, TagCacheService.AccessFingerprint(changed));
        }

        // A value cannot run into the next one.
        var left = Record(); left.AudioLanguagePreference = "en;"; left.SubtitleLanguagePreference = "de";
        var right = Record(); right.AudioLanguagePreference = "en"; right.SubtitleLanguagePreference = ";de";
        Assert.NotEqual(TagCacheService.AccessFingerprint(left), TagCacheService.AccessFingerprint(right));
    }

    [Fact]
    public async Task AnActivitySaveBetweenBootstrapAndTheDeltaKeepsTheWarmedSet()
    {
        // jellyfin-web's page load saves her LastActivityDate (Sessions/Capabilities/Full -> LogSessionActivity, once a
        // minute), which moves her RowVersion and nothing her access query reads. Her delta, with that saved record,
        // uses the set bootstrap prepared: no query and no walk, the same answer. So do later copies of either version.
        using var server = new Server();
        var alice = server.Alice;
        server.Library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
        {
            Interlocked.Increment(ref server.Queries);
            return q.User!.Id == alice.Id ? [First] : [Second];
        });
        var revision = await server.Read(alice);
        server.Cache.InvalidateUserAccess();
        await server.Bootstrap(alice);
        var (queries, walks) = (server.Queries, server.Cache.AccessDigestWalks);

        var active = ActivitySaved(alice);
        server.Users.Setup(x => x.GetUserById(alice.Id)).Returns(active);
        Assert.Equal(revision, await server.Read(active, since: 200, known: revision));
        Assert.Equal(revision, await server.Read(ActivitySaved(alice), since: 200, known: revision));
        Assert.Equal((queries, walks), (server.Queries, server.Cache.AccessDigestWalks));
        Assert.Equal(new[] { First.ToString("N") }, server.Cache.GetCacheForUser(alice, out _, out _).Keys);
        Assert.Equal(queries, server.Queries);

        // A policy save after it is a different record: her next request queries with it.
        server.Users.Setup(x => x.GetUserById(alice.Id)).Returns(SavePolicy(active));
        await server.Read(active, since: 200, known: revision);
        Assert.Equal(queries + 1, server.Queries);
    }

    [Fact]
    public async Task ADeltaWithTheActivitySavedRecordJoinsTheWarmThatQueriesWithTheRecordBeforeIt()
    {
        // Her set has expired. Bootstrap's warm looks her up before the page's activity save commits and queries with
        // that record; her delta looks her up after it. It waits for the warm's query instead of running another.
        using var server = new Server();
        var alice = server.Alice;
        using var entered = new ManualResetEventSlim(); using var release = new ManualResetEventSlim(true);
        server.Library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
        {
            Interlocked.Increment(ref server.Queries);
            if (!release.IsSet) { entered.Set(); Assert.True(release.Wait(Until.Hang)); }
            return q.User!.Id == alice.Id ? [First] : [Second];
        });
        var revision = await server.Read(alice);
        server.Cache.InvalidateUserAccess();
        var queries = server.Queries;

        release.Reset();
        server.StartBootstrap(alice);
        Assert.True(entered.Wait(Until.Hang));
        var active = ActivitySaved(alice);
        server.Users.Setup(x => x.GetUserById(alice.Id)).Returns(active);
        var delta = OnThreadThatWaits(() => server.Cache.GetCacheForUser(active, out _, out _, out var accessRevision, since: 200).Count == 0 ? accessRevision : null);
        release.Set();
        await server.Cache.AccessWarmsIdle();
        Assert.NotNull(await delta.WaitAsync(Until.Hang));
        Assert.Equal(queries + 1, server.Queries);
        Assert.Equal(revision, await server.Read(active, since: 200, known: revision));
        Assert.Equal(queries + 1, server.Queries);
    }
}
