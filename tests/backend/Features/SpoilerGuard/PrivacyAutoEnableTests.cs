using Jellyfin.Data;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Events;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard;
using Microsoft.AspNetCore.Mvc;

namespace JE.Tests.Features.SpoilerGuard;

[Collection("Plugin singleton")]
public class PrivacyAutoEnableTests
{
    private static int _tmdbId = 1900000;

    /// <summary>A service from its only constructor and the arguments of the right types among <paramref name="services"/>.</summary>
    internal static T Build<T>(params object[] services)
    {
        var constructor = typeof(T).GetConstructors().Single();
        return (T)constructor.Invoke(constructor.GetParameters().Select(p => services.First(p.ParameterType.IsInstanceOfType)).ToArray());
    }

    // Only first play has a personal choice. The other automatic modes write to a paused account too, so what it guards is complete on resume.
    [Fact]
    public void BulkArmingAddsToThePausedListAndKeepsThePause()
    {
        using var f = new JE.Tests.CoreFixture(); var user = Guid.NewGuid().ToString("N");
        var candidate = new SpoilerAutoEnableArmer.Candidate { Id = Guid.NewGuid(), IdN = Guid.NewGuid().ToString("N"), IsSeries = true, Name = "New show" };
        f.Manager.SaveUserConfiguration(user, SpoilerBlurImageFilter.SpoilerBlurFileName, new UserSpoilerBlur { Prefs = new() { Enabled = false } });
        var result = SpoilerAutoEnableArmer.ArmForUser(f.Manager, user, [candidate], _ => SpoilerAutoEnableArmer.SkipReason.None, false, "new");
        Assert.Equal(1, result.Armed);
        var saved = f.Manager.GetUserConfiguration<UserSpoilerBlur>(user, SpoilerBlurImageFilter.SpoilerBlurFileName)!;
        Assert.Contains(candidate.IdN, saved.Series.Keys);
        Assert.False(saved.Prefs!.Enabled);
    }

    [Fact]
    public void BulkArmingCountsSkipsPreservesExistingAndDryRunDoesNotPersist()
    {
        using var f = new JE.Tests.CoreFixture(); var user = Guid.NewGuid().ToString("N");
        var candidates = Enumerable.Range(0, 5).Select(i => new SpoilerAutoEnableArmer.Candidate { Id = Guid.NewGuid(), IdN = Guid.NewGuid().ToString("N"), IsSeries = i % 2 == 0, Name = "Title " + i }).ToArray();
        var state = new UserSpoilerBlur(); state.Series[candidates[0].IdN] = new() { EnabledAt = "original", SeriesName = "original name" };
        f.Manager.SaveUserConfiguration(user, SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        SpoilerAutoEnableArmer.SkipReason Skip(SpoilerAutoEnableArmer.Candidate c) => c == candidates[3] ? SpoilerAutoEnableArmer.SkipReason.Watched : c == candidates[4] ? SpoilerAutoEnableArmer.SkipReason.Started : SpoilerAutoEnableArmer.SkipReason.None;
        var preview = SpoilerAutoEnableArmer.ArmForUser(f.Manager, user, candidates, Skip, true, "new");
        Assert.Equal(2, preview.Armed); Assert.Equal(1, preview.AlreadyArmed); Assert.Equal(1, preview.SkippedWatched); Assert.Equal(1, preview.SkippedStarted);
        Assert.Single(f.Manager.GetUserConfiguration<UserSpoilerBlur>(user, SpoilerBlurImageFilter.SpoilerBlurFileName)!.Series);
        var applied = SpoilerAutoEnableArmer.ArmForUser(f.Manager, user, candidates, Skip, false, "new"); Assert.Equal(preview, applied);
        var saved = f.Manager.GetUserConfiguration<UserSpoilerBlur>(user, SpoilerBlurImageFilter.SpoilerBlurFileName)!;
        Assert.Equal("original", saved.Series[candidates[0].IdN].EnabledAt); Assert.Equal("original name", saved.Series[candidates[0].IdN].SeriesName);
        Assert.Equal(2, saved.Series.Count); Assert.Single(saved.Movies);
        Assert.Equal(0, SpoilerAutoEnableArmer.ArmForUser(f.Manager, user, candidates, Skip, false, "later").Armed);
    }

    [Fact]
    public void BulkCandidatesHonorTypeAndLibraryScopeAndRestrictedUsers()
    {
        var cfg = new PluginConfiguration { SpoilerAutoEnableSeries = false, SpoilerAutoEnableMovies = true };
        var library = new Mock<ILibraryManager>(); var movie = new Movie { Id = Guid.NewGuid(), Name = "Movie" }; var folder = Guid.NewGuid();
        using var core = new JE.Tests.CoreFixture(); using var resolver = new SpoilerUserResolver(core.Manager, library.Object, core.Logger, null!);
        library.Setup(x => x.GetCollectionFolders(movie)).Returns(new List<Folder> { new CollectionFolder { Id = folder } });
        Assert.Null(SpoilerAutoEnableArmer.TryBuildCandidate(library.Object, new Series(), cfg, null, false, resolver));
        Assert.Null(SpoilerAutoEnableArmer.TryBuildCandidate(library.Object, new Episode(), cfg, null, false, resolver));
        Assert.Null(SpoilerAutoEnableArmer.TryBuildCandidate(library.Object, movie, cfg, [Guid.NewGuid()], true, resolver));
        var candidate = SpoilerAutoEnableArmer.TryBuildCandidate(library.Object, movie, cfg, [folder], true, resolver)!;
        Assert.Equal(movie.Id, candidate.Id); Assert.Contains(folder, candidate.LibraryIds);
        var user = new User("test", "default", "default"); user.SetPermission(PermissionKind.EnableAllFolders, false);
        Assert.Empty(SpoilerAutoEnableArmer.VisibleTo(library.Object, user, [candidate]));
        user.SetPermission(PermissionKind.EnableAllFolders, true);
        Assert.Same(candidate, Assert.Single(SpoilerAutoEnableArmer.VisibleTo(library.Object, user, [candidate])));
    }

    [Theory]
    [InlineData(1, 1, false, true, true)]
    [InlineData(1, 1, true, true, false)]
    [InlineData(1, 2, false, true, false)]
    [InlineData(2, 1, false, true, false)]
    [InlineData(1, 1, false, false, false)]
    [InlineData(1, 1, false, false, true, true)]
    [InlineData(1, 1, false, true, false, false)]
    [InlineData(1, 1, false, true, false, true, false)]
    public async Task FirstPlayConsumerOnlyArmsUnseenS1E1(int season, int episodeNumber, bool previouslyWatched, bool enabled, bool expected, bool? firstPlay = null, bool? guard = null)
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.SpoilerBlurEnabled = true; f.Plugin.Configuration.SpoilerAutoEnableOnFirstPlay = enabled;
        var user = new User("test", "default", "default") { Id = Guid.NewGuid() }; var series = new Series { Id = Guid.NewGuid(), Name = "Series" };
        var episode = new Episode { Id = Guid.NewGuid(), SeriesId = series.Id, ParentIndexNumber = season, IndexNumber = episodeNumber };
        var library = new Mock<ILibraryManager>(); library.Setup(x => x.GetItemById(series.Id)).Returns(series);
        library.Setup(x => x.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) => {
            Assert.True(query.IsPlayed); Assert.Equal(series.Id, query.ParentId);
            return previouslyWatched ? new BaseItem[] { episode } : Array.Empty<BaseItem>(); });
        var users = new Mock<IUserManager>(); users.Setup(x => x.GetUserById(user.Id)).Returns(user);
        if (firstPlay.HasValue)
            f.Core.Manager.SaveUserConfiguration(user.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName,
                new UserSpoilerBlur { Prefs = new() { Enabled = guard, AutoEnableOnFirstPlay = firstPlay } });
        var consumer = new SpoilerAutoEnableOnFirstPlayConsumer(f.Core.Manager, library.Object, users.Object, SeriesProgressFake.Service(library.Object, users.Object, Mock.Of<IUserDataManager>(), f.Core.Logger), f.Core.Logger);
        var args = new PlaybackStartEventArgs { Item = episode, Session = new SessionInfo(Mock.Of<ISessionManager>(), NullLogger.Instance) { UserId = user.Id } };
        await consumer.OnEvent(args); await consumer.OnEvent(args);
        var saved = f.Core.Manager.GetUserConfiguration<UserSpoilerBlur>(user.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName);
        Assert.Equal(expected ? 1 : 0, saved?.Series.Count ?? 0);
        if (expected) Assert.Equal("Series", saved!.Series[series.Id.ToString("N")].SeriesName);
    }

    // Jellyfin's id query is the judge of what a user may see; here it hides the rated film from the limited child,
    // as a maximum parental rating does on a real server.
    private sealed record ParentalSetup(Mock<ILibraryManager> Library, Mock<IUserManager> Users, User Admin, User Child, Movie Family, Movie Rated)
    {
        public static ParentalSetup Create()
        {
            var family = new Movie { Id = Guid.NewGuid(), Name = "Family film" }; var rated = new Movie { Id = Guid.NewGuid(), Name = "Rated film" };
            var admin = new User("admin", "default", "default") { Id = Guid.NewGuid() }; var child = new User("child", "default", "default") { Id = Guid.NewGuid(), MaxParentalRatingScore = 10 };
            foreach (var user in new[] { admin, child }) user.SetPermission(PermissionKind.EnableAllFolders, true);
            var library = new Mock<ILibraryManager>();
            library.Setup(x => x.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => q.User == null ? new BaseItem[] { family, rated } : Array.Empty<BaseItem>());
            library.Setup(x => x.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => (BaseItem?)(id == family.Id ? family : id == rated.Id ? rated : null));
            library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
                q.IsPlayed != null || q.IsResumable != null ? Array.Empty<Guid>() : q.MaxParentalRating != null ? new[] { family.Id } : new[] { family.Id, rated.Id });
            var users = new Mock<IUserManager>();
            users.Setup(x => x.GetUserById(It.IsAny<Guid>())).Returns((Guid id) => id == admin.Id ? admin : id == child.Id ? child : null);
            return new ParentalSetup(library, users, admin, child, family, rated);
        }

        public string[] Keys(params Movie[] movies) => movies.Select(m => m.Id.ToString("N")).OrderBy(k => k).ToArray();
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task BulkAutoEnableNeverArmsATitleTheUsersParentalRatingHides(bool libraryAdd)
    {
        using var f = new JE.Tests.ApiPluginFixture(); var s = ParentalSetup.Create();
        f.Plugin.Configuration.SpoilerBlurEnabled = true; f.Plugin.Configuration.SpoilerAutoEnableOnLibraryAdd = true;
        using var resolver = new SpoilerUserResolver(f.Core.Manager, s.Library.Object, f.Core.Logger, null!);
        if (libraryAdd)
        {
            var enabler = Build<SpoilerLibraryAddAutoEnabler>(s.Library.Object, new UserTable(s.Admin, s.Child), f.Core.Manager, f.Core.Logger, resolver);
            await enabler.StartAsync(CancellationToken.None);
            foreach (var movie in new[] { s.Family, s.Rated }) s.Library.Raise(x => x.ItemAdded += null, s.Library.Object, new ItemChangeEventArgs { Item = movie });
            await enabler.StopAsync(CancellationToken.None); enabler.Dispose();
        }
        else Build<SpoilerExistingTitlesApplier>(s.Library.Object, new UserTable(s.Admin, s.Child), f.Core.Manager, f.Core.Logger, resolver, SeriesProgressFake.Service(s.Library.Object, s.Users.Object, Mock.Of<IUserDataManager>(), f.Core.Logger)).Run(new SpoilerExistingTitlesApplier.Options(), null, CancellationToken.None);
        UserSpoilerBlur Saved(User user) => f.Core.Manager.GetUserConfiguration<UserSpoilerBlur>(user.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName)!;
        Assert.Equal(s.Keys(s.Family, s.Rated), Saved(s.Admin).Movies.Keys.OrderBy(k => k).ToArray());
        Assert.Equal(s.Keys(s.Family), Saved(s.Child).Movies.Keys.OrderBy(k => k).ToArray());
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task BulkAutoEnableLeavesUnreadableSpoilerFileInPlaceAndSkipsThatUser(bool libraryAdd)
    {
        using var f = new JE.Tests.ApiPluginFixture(); var s = ParentalSetup.Create();
        f.Plugin.Configuration.SpoilerBlurEnabled = true; f.Plugin.Configuration.SpoilerAutoEnableOnLibraryAdd = true;
        var brokenKey = s.Child.Id.ToString("N");
        var brokenDir = Directory.CreateDirectory(Path.Combine(f.Core.ConfigRoot, brokenKey)).FullName;
        var brokenPath = Path.Combine(brokenDir, SpoilerBlurImageFilter.SpoilerBlurFileName);
        File.WriteAllText(brokenPath, "{broken");
        using var resolver = new SpoilerUserResolver(f.Core.Manager, s.Library.Object, f.Core.Logger, null!);
        if (libraryAdd)
        {
            var enabler = Build<SpoilerLibraryAddAutoEnabler>(s.Library.Object, new UserTable(s.Admin, s.Child), f.Core.Manager, f.Core.Logger, resolver);
            await enabler.StartAsync(CancellationToken.None);
            s.Library.Raise(x => x.ItemAdded += null, s.Library.Object, new ItemChangeEventArgs { Item = s.Family });
            await enabler.StopAsync(CancellationToken.None); enabler.Dispose();
            Assert.Contains($"SpoilerAutoEnableOnLibraryAdd: skipping user {brokenKey} due to corrupt spoilerblur.json", string.Concat(Directory.GetFiles(f.Core.Root, "*.log").Select(File.ReadAllText)), StringComparison.Ordinal);
        }
        else
        {
            var done = Build<SpoilerExistingTitlesApplier>(s.Library.Object, new UserTable(s.Admin, s.Child), f.Core.Manager, f.Core.Logger, resolver, SeriesProgressFake.Service(s.Library.Object, s.Users.Object, Mock.Of<IUserDataManager>(), f.Core.Logger)).Run(new SpoilerExistingTitlesApplier.Options(), null, CancellationToken.None);
            Assert.Equal((1, 1), (done.UsersAffected, done.UsersFailed));
            var skipped = done.PerUser.Single(u => u.UserId == brokenKey);
            Assert.True(skipped.Failed);
            Assert.Equal((0, 0), (skipped.Series, skipped.Movies));
        }

        Assert.Contains(s.Family.Id.ToString("N"), f.Core.Manager.GetUserConfiguration<UserSpoilerBlur>(s.Admin.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName)!.Movies.Keys);
        Assert.True(File.Exists(brokenPath));
        Assert.Equal("{broken", File.ReadAllText(brokenPath));
        Assert.Empty(Directory.GetFiles(brokenDir, "*.corrupt-*"));
    }

    // One count per started series and all played episodes loaded for each user kept a large library busy for many minutes.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void ApplyingToExistingTitlesCountsEpisodesOncePerUser(bool skipStarted)
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.SpoilerBlurEnabled = true;
        var users = Enumerable.Range(0, 2).Select(i => new User("user" + i, "default", "default") { Id = Guid.NewGuid() }).ToArray();
        foreach (var user in users) user.SetPermission(PermissionKind.EnableAllFolders, true);
        var series = Enumerable.Range(0, 30).Select(i => new Series { Id = Guid.NewGuid(), Name = "Series " + i }).ToArray();
        var episodes = series.SelectMany(s => Enumerable.Range(1, 2).Select(n => new Episode { Id = Guid.NewGuid(), SeriesId = s.Id, ParentIndexNumber = 1, IndexNumber = n })).ToArray();
        var library = new Mock<ILibraryManager>();
        library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
            q.IncludeItemTypes.Contains(Jellyfin.Data.Enums.BaseItemKind.Series) ? series
            // The first user has seen the first ten series, one episode of the next ten, and is in the middle of one of the 21st.
            : q.IsPlayed == true ? q.User?.Id == users[0].Id ? [.. episodes.Where((_, i) => i < 20 || (i < 40 && i % 2 == 0))] : []
            : q.IsResumable == true ? q.User?.Id == users[0].Id ? [episodes[40]] : []
            : episodes);
        var manager = Mock.Of<IUserManager>();
        using var resolver = new SpoilerUserResolver(f.Core.Manager, library.Object, f.Core.Logger, null!);
        var applier = Build<SpoilerExistingTitlesApplier>(library.Object, new UserTable(users), f.Core.Manager, f.Core.Logger, resolver, SeriesProgressFake.Service(library.Object, manager, Mock.Of<IUserDataManager>(), f.Core.Logger, out var progress));
        // Which types and libraries are to be guarded is unknown while the settings cannot be read: nothing is looked up or written.
        var settings = f.Plugin.Configuration;
        f.SettingsCannotBeRead();
        Assert.NotNull(applier.Run(new SpoilerExistingTitlesApplier.Options(), null, CancellationToken.None).Error);
        f.InForce(settings);
        var done = applier.Run(new SpoilerExistingTitlesApplier.Options { SkipStarted = skipStarted }, null, CancellationToken.None);
        var started = done.PerUser.FindIndex(u => u.UserId == users[0].Id.ToString("N"));
        Assert.Equal((skipStarted ? 9 : 20, 30), (done.PerUser[started].Series, done.PerUser[1 - started].Series));
        Assert.Equal((10, skipStarted ? 11 : 0), (done.SkippedWatched, done.SkippedStarted));
        Assert.Equal(started == 0 ? [users[0].Id, null, users[1].Id] : [users[1].Id, users[0].Id, null], progress.Counts);
        // The titles are read once, and only what is stored in columns: the rest of a title is a text to be taken apart for each.
        library.Verify(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.SkipDeserialization && !q.DtoOptions.EnableImages && !q.DtoOptions.EnableUserData)), Times.Once);
        library.Verify(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.IncludeItemTypes.Contains(Jellyfin.Data.Enums.BaseItemKind.Series))), Times.Once);
    }

    // Asked again for every user, about the whole library: half of the 18 seconds a preview took with 200 users.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void WhatUsersMaySeeIsAskedOnceForThoseWithTheSameRights(bool run)
    {
        using var f = new JE.Tests.ApiPluginFixture(); var s = ParentalSetup.Create(); f.Plugin.Configuration.SpoilerBlurEnabled = true;
        User Child(string name, int rating)
        {
            var user = new User(name, "default", "default") { Id = Guid.NewGuid(), MaxParentalRatingScore = rating };
            user.SetPermission(PermissionKind.EnableAllFolders, true);
            return user;
        }

        var kids = Enumerable.Range(0, 5).Select(i => Child("kid" + i, 10)).ToArray(); var teen = Child("teen", 14);
        s.Library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => q.IsPlayed != null || q.IsResumable != null ? [] : q.MaxParentalRating?.Score == 10 ? [s.Family.Id] : [s.Family.Id, s.Rated.Id]);
        using var resolver = new SpoilerUserResolver(f.Core.Manager, s.Library.Object, f.Core.Logger, null!);
        var table = new UserTable([s.Admin, .. kids, teen]);
        var applier = Build<SpoilerExistingTitlesApplier>(s.Library.Object, table, f.Core.Manager, f.Core.Logger, resolver, SeriesProgressFake.Service(s.Library.Object, s.Users.Object, Mock.Of<IUserDataManager>(), f.Core.Logger));
        var alone = Questions(() => Assert.Equal([s.Family.Id], SpoilerTitleVisibility.VisibleTitles(s.Library.Object, kids[0], [s.Family.Id, s.Rated.Id])!));

        SpoilerExistingTitlesApplier.Summary done = null!;
        var asked = Questions(() => done = run ? applier.Run(new(), null, CancellationToken.None) : applier.Preview(new(), CancellationToken.None));
        Assert.Equal(1, table.Reads);
        Assert.InRange(asked, 1, 2 * alone); // the kids together, and the teen
        foreach (var user in new[] { s.Admin, teen }.Concat(kids))
            Assert.Equal(kids.Contains(user) ? 1 : 2, done.PerUser.Single(u => u.UserId == user.Id.ToString("N")).Movies);

        int Questions(Action work)
        {
            s.Library.Invocations.Clear();
            work();
            return s.Library.Invocations.Count(call => call.Method.Name == nameof(ILibraryManager.GetItemIds) && call.Arguments[0] is InternalItemsQuery { IncludeItemTypes.Length: 2 });
        }
    }

    /// <summary>The rule for sharing an answer: whatever Jellyfin's rules look at tells users apart.</summary>
    [Fact]
    public void UsersShareAnAnswerOnlyWithTheSameLimits()
    {
        User Person(Action<User>? change = null)
        {
            var user = new User("person" + Guid.NewGuid(), "default", "default") { Id = Guid.NewGuid() };
            user.AddDefaultPermissions(); user.AddDefaultPreferences();
            change?.Invoke(user);
            return user;
        }

        var plain = SpoilerTitleVisibility.RightsOf(Person());
        Assert.Equal(plain, SpoilerTitleVisibility.RightsOf(Person()));
        Action<User>[] limits =
        [
            user => user.MaxParentalRatingScore = 10,
            user => user.MaxParentalRatingSubScore = 1,
            user => user.SetPermission(PermissionKind.EnableAllFolders, !user.HasPermission(PermissionKind.EnableAllFolders)),
            user => user.SetPreference(PreferenceKind.EnabledFolders, [Guid.NewGuid()]),
            user => user.SetPreference(PreferenceKind.BlockedMediaFolders, [Guid.NewGuid()]),
            user => user.SetPreference(PreferenceKind.BlockedTags, ["a"]),
            user => user.SetPreference(PreferenceKind.AllowedTags, ["a"]),
            user => user.SetPreference(PreferenceKind.BlockUnratedItems, ["Movie"]),
        ];
        Assert.Equal(limits.Length + 1, limits.Select(limit => SpoilerTitleVisibility.RightsOf(Person(limit))).Append(plain).Distinct().Count());
    }

    [Fact]
    public void AnEntryForATitleTheUserMayNotSeeIsNeverSentToThem()
    {
        using var f = new JE.Tests.ApiPluginFixture(); var s = ParentalSetup.Create(); f.Plugin.Configuration.SpoilerBlurEnabled = true;
        var childKey = s.Child.Id.ToString("N");
        var state = new UserSpoilerBlur();
        foreach (var movie in new[] { s.Family, s.Rated }) state.Movies[movie.Id.ToString("N")] = new() { MovieId = movie.Id.ToString("N"), MovieName = movie.Name };
        foreach (var user in new[] { s.Child, s.Admin }) f.Core.Manager.SaveUserConfiguration(user.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        JeSpoilerGuardController Guard(User caller)
        {
            var guard = (JeSpoilerGuardController)JE.Tests.ApiAssetTests.Controller(typeof(JeSpoilerGuardController), f.Core, s.Library.Object, s.Users.Object, f.Core.Manager);
            guard.HttpContext.User = PrivacyPolicyTests.Principal(caller.Id, caller == s.Admin); return guard;
        }
        string[] Sent(IActionResult result) => Assert.IsType<UserSpoilerBlur>(Assert.IsType<OkObjectResult>(result).Value).Movies.Keys.OrderBy(k => k).ToArray();
        Assert.Equal(s.Keys(s.Family), Sent(Guard(s.Child).GetSpoilerBlurSeries()));
        Assert.Equal(s.Keys(s.Family), Sent(Guard(s.Child).GetUserSpoilerBlur(childKey)));
        var maintenance = new Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance.MaintenanceModeService(s.Users.Object, Mock.Of<ISessionManager>(), f.Core.Paths.Object, f.Core.Logger);
        var platform = JE.Tests.ApiAssetTests.Controller(f.Core, maintenance, f.Core.Manager, s.Library.Object, s.Users.Object);
        platform.HttpContext.User = PrivacyPolicyTests.Principal(s.Child.Id);
        var bootstrap = Assert.IsType<Jellyfin.Plugin.JellyfinEnhanced.Transport.BootstrapResponse>(Assert.IsType<JsonResult>(platform.GetBootstrap()).Value);
        Assert.Equal(s.Keys(s.Family), bootstrap.Prefetched.SpoilerBlurSeries!.Movies.Keys.OrderBy(k => k).ToArray());
        // A user who may see every title still gets their whole list; and the stored file is unchanged.
        Assert.Equal(s.Keys(s.Family, s.Rated), Sent(Guard(s.Admin).GetSpoilerBlurSeries()));
        Assert.Equal(s.Keys(s.Family, s.Rated), f.Core.Manager.GetUserConfiguration<UserSpoilerBlur>(childKey, SpoilerBlurImageFilter.SpoilerBlurFileName)!.Movies.Keys.OrderBy(k => k).ToArray());
    }

    /// <summary>The raw document routes for <paramref name="setup"/>'s child, as the administrator repairs their file.</summary>
    private static JeSpoilerGuardController Repair(JE.Tests.ApiPluginFixture f, ParentalSetup setup)
    {
        var guard = (JeSpoilerGuardController)JE.Tests.ApiAssetTests.Controller(typeof(JeSpoilerGuardController), f.Core, setup.Library.Object, setup.Users.Object, f.Core.Manager);
        guard.HttpContext.User = PrivacyPolicyTests.Principal(setup.Admin.Id, admin: true); return guard;
    }

    [Fact]
    public void TheButtonForExistingTitlesSaysThatTheSettingsCannotBeRead()
    {
        using var f = new JE.Tests.ApiPluginFixture(); var guard = Repair(f, ParentalSetup.Create());
        f.SettingsCannotBeRead();
        foreach (var answer in new[] { guard.PreviewSpoilerApplyExisting(), guard.StartSpoilerApplyExisting() })
            Assert.Contains("nobody can tell what is set", Newtonsoft.Json.JsonConvert.SerializeObject(Assert.IsType<Microsoft.AspNetCore.Mvc.ConflictObjectResult>(answer).Value), StringComparison.Ordinal);
    }

    // The raw GET leaves out what the owner may not see, so a document read, changed and posted back does not name those
    // entries: the save keeps them, and they guard their title again once the owner may see it.
    [Fact]
    public void ARawDocumentReadAndPostedBackKeepsTheEntriesTheReadLeftOut()
    {
        using var f = new JE.Tests.ApiPluginFixture(); var s = ParentalSetup.Create(); f.Plugin.Configuration.SpoilerBlurEnabled = true;
        var key = s.Child.Id.ToString("N"); var hiddenSeries = Guid.NewGuid().ToString("N");
        var state = new UserSpoilerBlur();
        foreach (var movie in new[] { s.Family, s.Rated }) state.Movies[movie.Id.ToString("N")] = new() { MovieId = movie.Id.ToString("N"), MovieName = movie.Name };
        state.Series[hiddenSeries] = new() { SeriesId = hiddenSeries, SeriesName = "Hidden series" };
        f.Core.Manager.SaveUserConfiguration(key, SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        UserSpoilerBlur Stored() => f.Core.Manager.GetUserConfiguration<UserSpoilerBlur>(key, SpoilerBlurImageFilter.SpoilerBlurFileName)!;

        var read = Assert.IsType<UserSpoilerBlur>(Assert.IsType<OkObjectResult>(Repair(f, s).GetUserSpoilerBlur(key)).Value);
        Assert.Equal(s.Keys(s.Family), read.Movies.Keys.ToArray()); Assert.Empty(read.Series);
        Assert.IsType<OkObjectResult>(Repair(f, s).SaveUserSpoilerBlur(key, read));
        Assert.Equal(s.Keys(s.Family, s.Rated), Stored().Movies.Keys.OrderBy(k => k).ToArray());
        Assert.Equal("Rated film", Stored().Movies[s.Rated.Id.ToString("N")].MovieName);
        Assert.Equal("Hidden series", Stored().Series[hiddenSeries].SeriesName);

        // An entry the read did show and the post leaves out is removed, as before.
        Assert.IsType<OkObjectResult>(Repair(f, s).SaveUserSpoilerBlur(key, new UserSpoilerBlur()));
        Assert.Equal(s.Keys(s.Rated), Stored().Movies.Keys.ToArray());
    }

    // The 1,000-entry limit bounds what every request reads, so it counts the kept entries too: a post that would pass it
    // is refused, and nothing stored is lost.
    [Fact]
    public void KeptEntriesCountTowardsTheLimitOfARawPost()
    {
        using var f = new JE.Tests.ApiPluginFixture(); var s = ParentalSetup.Create(); f.Plugin.Configuration.SpoilerBlurEnabled = true;
        var key = s.Child.Id.ToString("N");
        static UserSpoilerBlur Films(int count) { var state = new UserSpoilerBlur(); for (var i = 0; i < count; i++) state.Movies[Guid.NewGuid().ToString("N")] = new(); return state; }
        // None of these is a film the child may see, so each post after the first keeps the ones before it.
        Assert.IsType<OkObjectResult>(Repair(f, s).SaveUserSpoilerBlur(key, Films(600)));
        Assert.Equal(413, Assert.IsType<ObjectResult>(Repair(f, s).SaveUserSpoilerBlur(key, Films(401))).StatusCode);
        Assert.Equal(600, f.Core.Manager.GetUserConfiguration<UserSpoilerBlur>(key, SpoilerBlurImageFilter.SpoilerBlurFileName)!.Movies.Count);
        Assert.IsType<OkObjectResult>(Repair(f, s).SaveUserSpoilerBlur(key, Films(400)));
        Assert.Equal(1000, f.Core.Manager.GetUserConfiguration<UserSpoilerBlur>(key, SpoilerBlurImageFilter.SpoilerBlurFileName)!.Movies.Count);
    }

    // Auto-enable adds titles without that limit, so a file can already hold more than a post may. It can still be repaired:
    // only a post that makes the list longer is refused.
    [Fact]
    public void AFileThatIsAlreadyOverTheLimitCanStillBeRepaired()
    {
        using var f = new JE.Tests.ApiPluginFixture(); var s = ParentalSetup.Create(); f.Plugin.Configuration.SpoilerBlurEnabled = true;
        var key = s.Child.Id.ToString("N");
        var state = new UserSpoilerBlur(); for (var i = 0; i < 1200; i++) state.Movies[Guid.NewGuid().ToString("N")] = new();
        state.Collections["old"] = new();
        f.Core.Manager.SaveUserConfiguration(key, SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        UserSpoilerBlur Stored() => f.Core.Manager.GetUserConfiguration<UserSpoilerBlur>(key, SpoilerBlurImageFilter.SpoilerBlurFileName)!;

        var read = Assert.IsType<UserSpoilerBlur>(Assert.IsType<OkObjectResult>(Repair(f, s).GetUserSpoilerBlur(key)).Value);
        Assert.Empty(read.Movies);
        read.Collections.Clear();
        Assert.IsType<OkObjectResult>(Repair(f, s).SaveUserSpoilerBlur(key, read));
        Assert.Equal((1200, 0), (Stored().Movies.Count, Stored().Collections.Count));

        read.Movies[Guid.NewGuid().ToString("N")] = new();
        Assert.Equal(413, Assert.IsType<ObjectResult>(Repair(f, s).SaveUserSpoilerBlur(key, read)).StatusCode);
        Assert.Equal(1200, Stored().Movies.Count);
    }

    // The same for a list its owner may see in full: the stored file, not the post alone, says what is too long.
    [Fact]
    public void AVisibleListThatIsAlreadyOverTheLimitCanBeSavedAsLongAsItDoesNotGrow()
    {
        using var f = new JE.Tests.ApiPluginFixture(); var s = ParentalSetup.Create(); f.Plugin.Configuration.SpoilerBlurEnabled = true;
        var key = s.Admin.Id.ToString("N");
        var state = new UserSpoilerBlur(); for (var i = 0; i < 1005; i++) state.Movies[Guid.NewGuid().ToString("N")] = new();
        f.Core.Manager.SaveUserConfiguration(key, SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        UserSpoilerBlur Stored() => f.Core.Manager.GetUserConfiguration<UserSpoilerBlur>(key, SpoilerBlurImageFilter.SpoilerBlurFileName)!;
        UserSpoilerBlur Read() => Assert.IsType<UserSpoilerBlur>(Assert.IsType<OkObjectResult>(Repair(f, s).GetUserSpoilerBlur(key)).Value);

        var read = Read();
        Assert.Equal(1005, read.Movies.Count);
        read.Prefs = new SpoilerBlurUserPrefs { HideTags = false };
        Assert.IsType<OkObjectResult>(Repair(f, s).SaveUserSpoilerBlur(key, read));
        Assert.False(Stored().Prefs!.HideTags);

        read.Movies[Guid.NewGuid().ToString("N")] = new();
        Assert.Equal(413, Assert.IsType<ObjectResult>(Repair(f, s).SaveUserSpoilerBlur(key, read)).StatusCode);
        Assert.Equal(1005, Stored().Movies.Count);

        read = Read();
        read.Movies.Remove(read.Movies.Keys.First());
        Assert.IsType<OkObjectResult>(Repair(f, s).SaveUserSpoilerBlur(key, read));
        Assert.Equal(1004, Stored().Movies.Count);
    }

    // The keys the saved document replaces are those in the file at that moment, not at some earlier one.
    [Fact]
    public async Task ARequestGuardedWhileADocumentWaitsToBeSavedIsNoLongerPendingOnceTheDocumentLeavesItOut()
    {
        await using var p = SetUpPending();
        var key = p.Alice.Id.ToString("N");
        var guard = (JeSpoilerGuardController)JE.Tests.ApiAssetTests.Controller(typeof(JeSpoilerGuardController), p.Fixture.Core, p.Library.Object, Mock.Of<IUserManager>(u => u.GetUserById(p.Alice.Id) == p.Alice), p.Fixture.Core.Manager);
        guard.HttpContext.User = PrivacyPolicyTests.Principal(p.Alice.Id);
        p.Fixture.Core.Manager.SaveUserConfiguration(key, SpoilerBlurImageFilter.SpoilerBlurFileName, new UserSpoilerBlur());
        Task<IActionResult> save;
        lock (p.Fixture.Core.Manager.GetUserFileLock(key, SpoilerBlurImageFilter.SpoilerBlurFileName))
        {
            save = Until.OnThread(() => guard.SaveUserSpoilerBlur(key, new UserSpoilerBlur()), out var saving);
            Until.BlockedOrEnded(saving);
            var added = new UserSpoilerBlur(); added.PendingTmdb[p.PendingKey] = new() { TmdbId = p.PendingKey[3..], MediaType = "tv" };
            p.Fixture.Core.Manager.SaveUserConfiguration(key, SpoilerBlurImageFilter.SpoilerBlurFileName, added);
            SpoilerSeerrPendingPromoter.RegisterPending(p.PendingKey, p.Alice.Id);
        }

        Assert.IsType<OkObjectResult>(await save.WaitAsync(Until.Hang));
        Assert.Empty(p.Saved(p.Alice).PendingTmdb);
        // Nothing is looked up for a user who no longer waits for the title.
        await p.Service.StartAsync(CancellationToken.None);
        p.Library.Raise(x => x.ItemUpdated += null, p.Library.Object, new ItemChangeEventArgs { Item = p.Series });
        await p.Service.WaitForSweepsAsync().WaitAsync(Until.Hang);
        p.Library.Verify(x => x.GetItemById<BaseItem>(p.Series.Id, p.Bob), Times.Once());
        p.Library.Verify(x => x.GetItemById<BaseItem>(p.Series.Id, p.Alice), Times.Never());
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void AListWithNoSeriesOrFilmAsksNoUserLookup(bool documentSaved)
    {
        // Every page load sends the caller's list in the bootstrap; with no series or film in it there is nothing
        // to hide, so Jellyfin's user database is not asked. (An admin's bootstrap reads the user otherwise only for
        // the digest of their rights, LiveState.Answers, once in ten minutes.)
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.SpoilerBlurEnabled = true;
        var caller = Guid.NewGuid();
        var state = new UserSpoilerBlur { Collections = new() { [new string('c', 32)] = new() { CollectionName = "Collection" } } };
        if (documentSaved) f.Core.Manager.SaveUserConfiguration(caller.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        // A returning user: Hidden Content's first-visit seeding (which logs the user's name) is done.
        f.Core.Manager.SaveUserConfiguration(caller.ToString("N"), "hidden-content.json", new UserHiddenContent());
        var users = new Mock<IUserManager>();
        var guard = (JeSpoilerGuardController)JE.Tests.ApiAssetTests.Controller(typeof(JeSpoilerGuardController), f.Core, Mock.Of<ILibraryManager>(), users.Object, f.Core.Manager);
        guard.HttpContext.User = PrivacyPolicyTests.Principal(caller, admin: true);
        Assert.Equal(documentSaved ? 1 : 0, Assert.IsType<UserSpoilerBlur>(Assert.IsType<OkObjectResult>(guard.GetSpoilerBlurSeries()).Value).Collections.Count);
        Assert.Equal(documentSaved ? 1 : 0, Assert.IsType<UserSpoilerBlur>(Assert.IsType<OkObjectResult>(guard.GetUserSpoilerBlur(caller.ToString("N"))).Value).Collections.Count);
        var maintenance = new Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance.MaintenanceModeService(Mock.Of<IUserManager>(), Mock.Of<ISessionManager>(), f.Core.Paths.Object, f.Core.Logger);
        var platform = JE.Tests.ApiAssetTests.Controller(f.Core, maintenance, f.Core.Manager, Mock.Of<ILibraryManager>(), users.Object);
        platform.HttpContext.User = PrivacyPolicyTests.Principal(caller, admin: true);
        Jellyfin.Plugin.JellyfinEnhanced.Shared.Live.LiveState.Current.Answers(caller.ToString("N"), () => "rights");
        var bootstrap = Assert.IsType<Jellyfin.Plugin.JellyfinEnhanced.Transport.BootstrapResponse>(Assert.IsType<JsonResult>(platform.GetBootstrap()).Value);
        Assert.Equal(documentSaved ? 1 : 0, bootstrap.Prefetched.SpoilerBlurSeries!.Collections.Count);
        users.Verify(x => x.GetUserById(It.IsAny<Guid>()), Times.Never());
    }

    private sealed record PendingSetup(JE.Tests.ApiPluginFixture Fixture, User Alice, User Bob, Series Series, string PendingKey, Mock<ILibraryManager> Library, SpoilerSeerrPendingPromoter Service) : IAsyncDisposable
    {
        public UserSpoilerBlur Saved(User user) => Fixture.Core.Manager.GetUserConfiguration<UserSpoilerBlur>(user.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName)!;
        public async ValueTask DisposeAsync()
        {
            // Bounded so a stuck sweep cannot hang the run. StopAsync swallows the host giving up,
            // so a sweep still running after it is caught by the zero-wait check instead.
            using var timeout = new CancellationTokenSource(Until.Hang);
            try
            {
                await Service.StopAsync(timeout.Token);
                await Service.WaitForSweepsAsync().WaitAsync(TimeSpan.Zero);
            }
            finally
            {
                SpoilerSeerrPendingPromoter.UnregisterPending(PendingKey, Alice.Id); SpoilerSeerrPendingPromoter.UnregisterPending(PendingKey, Bob.Id);
                Fixture.Dispose();
            }
        }
    }

    // Alice and Bob both have the series pending on disk; only Alice can see it.
    private static PendingSetup SetUpPending()
    {
        var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.SpoilerBlurEnabled = true;
        var alice = new User("alice", "default", "default") { Id = Guid.NewGuid() }; var bob = new User("bob", "default", "default") { Id = Guid.NewGuid() };
        var tmdb = Interlocked.Increment(ref _tmdbId).ToString(); var pendingKey = "tv:" + tmdb;
        var series = new Series { Id = Guid.NewGuid(), Name = "Acquired series", ProviderIds = new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase) { ["Tmdb"] = tmdb } };
        foreach (var user in new[] { alice, bob }) {
            var state = new UserSpoilerBlur(); state.PendingTmdb[pendingKey] = new() { TmdbId = tmdb, MediaType = "tv" };
            f.Core.Manager.SaveUserConfiguration(user.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);
        }
        var users = new Mock<IUserManager>(); users.Setup(x => x.GetUserById(alice.Id)).Returns(alice); users.Setup(x => x.GetUserById(bob.Id)).Returns(bob);
        var library = new Mock<ILibraryManager>(); library.Setup(x => x.GetItemById<BaseItem>(series.Id, alice)).Returns(series); library.Setup(x => x.GetItemById<BaseItem>(series.Id, bob)).Returns((BaseItem?)null);
        var service = Build<SpoilerSeerrPendingPromoter>(library.Object, users.Object, f.Core.Manager, f.Core.Paths.Object, f.Core.Logger, new SpoilerUserResolver(f.Core.Manager, library.Object, f.Core.Logger, null!));
        service.SweepSettleDelay = TimeSpan.Zero;
        return new PendingSetup(f, alice, bob, series, pendingKey, library, service);
    }

    [Fact]
    public async Task PendingPromoterRestoresFromDiskAndPromotesOnlyAccessibleUserOnLibraryEvent()
    {
        await using var p = SetUpPending();
        await p.Service.StartAsync(CancellationToken.None);
        p.Library.Raise(x => x.ItemUpdated += null, p.Library.Object, new ItemChangeEventArgs { Item = p.Series });
        // Every user of the sweep has been handled once it has finished.
        await p.Service.WaitForSweepsAsync().WaitAsync(Until.Hang);
        var savedAlice = p.Saved(p.Alice); var savedBob = p.Saved(p.Bob);
        Assert.Empty(savedAlice.PendingTmdb); Assert.Equal("Acquired series", savedAlice.Series[p.Series.Id.ToString("N")].SeriesName);
        Assert.Contains(p.PendingKey, savedBob.PendingTmdb.Keys); Assert.Empty(savedBob.Series);
    }

    [Fact]
    public async Task ATitleThatTurnsOutToBeAnotherOneLeavesTheRequestWaitingForTheRealOne()
    {
        await using var p = SetUpPending();
        // The scan took the file for the requested series; by the time the sweep reads it, a refresh has corrected it.
        var corrected = new Series { Id = Guid.NewGuid(), Name = "Another series", ProviderIds = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) { ["Tmdb"] = "another" } };
        var mistaken = new Series { Id = corrected.Id, Name = "Acquired series", ProviderIds = p.Series.ProviderIds };
        p.Library.Setup(x => x.GetItemById<BaseItem>(corrected.Id, p.Alice)).Returns(corrected);
        await p.Service.StartAsync(CancellationToken.None);
        p.Library.Raise(x => x.ItemUpdated += null, p.Library.Object, new ItemChangeEventArgs { Item = mistaken });
        await p.Service.WaitForSweepsAsync().WaitAsync(Until.Hang);
        p.Library.Verify(x => x.GetItemById<BaseItem>(corrected.Id, p.Alice), Times.Once());
        Assert.Contains(p.PendingKey, p.Saved(p.Alice).PendingTmdb.Keys);
        Assert.Empty(p.Saved(p.Alice).Series);

        p.Library.Raise(x => x.ItemUpdated += null, p.Library.Object, new ItemChangeEventArgs { Item = p.Series });
        await p.Service.WaitForSweepsAsync().WaitAsync(Until.Hang);
        Assert.Empty(p.Saved(p.Alice).PendingTmdb);
        Assert.Equal([p.Series.Id.ToString("N")], p.Saved(p.Alice).Series.Keys);
    }
    [Fact]
    public async Task PendingPromoterStopWaitsForARunningSweepAndCancelsSettlingOnes()
    {
        await using var p = SetUpPending();
        using var entered = new SemaphoreSlim(0); using var release = new SemaphoreSlim(0);
        p.Library.Setup(x => x.GetItemById<BaseItem>(p.Series.Id, p.Alice)).Returns(() => { entered.Release(); release.Wait(); return p.Series; });
        await p.Service.StartAsync(CancellationToken.None);
        p.Library.Raise(x => x.ItemUpdated += null, p.Library.Object, new ItemChangeEventArgs { Item = p.Series });
        Assert.True(await entered.WaitAsync(Until.Hang));
        var stop = p.Service.StopAsync(CancellationToken.None);
        try
        {
            // StopAsync came back because it waits for the sweep, which is held above.
            Assert.False(stop.IsCompleted);
        }
        finally
        {
            // Always unblock the sweep, even when the assertion fails.
            release.Release();
        }
        await stop.WaitAsync(Until.Hang);
        Assert.Empty(p.Saved(p.Alice).PendingTmdb);

        // A sweep still in its settle delay is dropped by StopAsync rather than run later.
        await using var q = SetUpPending();
        q.Service.SweepSettleDelay = TimeSpan.FromMinutes(5);
        await q.Service.StartAsync(CancellationToken.None);
        q.Library.Raise(x => x.ItemUpdated += null, q.Library.Object, new ItemChangeEventArgs { Item = q.Series });
        await q.Service.StopAsync(CancellationToken.None).WaitAsync(Until.Hang);
        await q.Service.WaitForSweepsAsync().WaitAsync(Until.Hang);
        Assert.Contains(q.PendingKey, q.Saved(q.Alice).PendingTmdb.Keys);
    }

    // One film in two libraries, each with its own viewers: both copies land in one scan.
    [Fact]
    public async Task EveryCopyOfATitleThatArrivesDuringASweepIsSweptOnce()
    {
        await using var p = SetUpPending();
        var copy = new Series { Id = Guid.NewGuid(), Name = "Acquired series", ProviderIds = p.Series.ProviderIds };
        p.Library.Setup(x => x.GetItemById<BaseItem>(copy.Id, p.Bob)).Returns(copy);
        using var entered = new SemaphoreSlim(0); using var release = new SemaphoreSlim(0);
        p.Library.Setup(x => x.GetItemById<BaseItem>(p.Series.Id, p.Alice)).Returns(() => { entered.Release(); release.Wait(); return p.Series; });
        await p.Service.StartAsync(CancellationToken.None);
        void Arrives(Series series) => p.Library.Raise(x => x.ItemUpdated += null, p.Library.Object, new ItemChangeEventArgs { Item = series });
        Arrives(p.Series);
        Assert.True(await entered.WaitAsync(Until.Hang));
        try
        {
            // An import refreshes the series once per episode.
            for (var i = 0; i < 20; i++) { Arrives(copy); Arrives(p.Series); }
        }
        finally
        {
            release.Release(100);
        }

        await p.Service.WaitForSweepsAsync().WaitAsync(Until.Hang);
        Assert.Equal([p.Series.Id.ToString("N")], p.Saved(p.Alice).Series.Keys);
        Assert.Equal([copy.Id.ToString("N")], p.Saved(p.Bob).Series.Keys);
        Assert.Empty(p.Saved(p.Bob).PendingTmdb);
        p.Library.Verify(x => x.GetItemById<BaseItem>(copy.Id, It.IsAny<User>()), Times.Once());
    }

    [Fact]
    public async Task ArrivalsWaitingForASweepAreLimited()
    {
        await using var p = SetUpPending();
        using var entered = new SemaphoreSlim(0); using var release = new SemaphoreSlim(0);
        p.Library.Setup(x => x.GetItemById<BaseItem>(p.Series.Id, p.Alice)).Returns(() => { entered.Release(); release.Wait(); return p.Series; });
        await p.Service.StartAsync(CancellationToken.None);
        p.Library.Raise(x => x.ItemUpdated += null, p.Library.Object, new ItemChangeEventArgs { Item = p.Series });
        Assert.True(await entered.WaitAsync(Until.Hang));
        var copies = Enumerable.Range(0, 500).Select(_ => new Series { Id = Guid.NewGuid(), Name = "Copy", ProviderIds = p.Series.ProviderIds }).ToArray();
        try
        {
            foreach (var copy in copies) p.Library.Raise(x => x.ItemUpdated += null, p.Library.Object, new ItemChangeEventArgs { Item = copy });
        }
        finally
        {
            release.Release();
        }

        await p.Service.WaitForSweepsAsync().WaitAsync(Until.Hang);
        var ids = copies.Select(c => c.Id).ToHashSet();
        Assert.InRange(p.Library.Invocations.Count(i => i.Method.Name == nameof(ILibraryManager.GetItemById) && i.Arguments[0] is Guid id && ids.Contains(id)), 1, 100);
    }
}
