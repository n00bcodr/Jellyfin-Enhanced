using Jellyfin.Data;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Analytics;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Moq;
using Movie = JE.Tests.Features.MediaTags.TagCacheSubtitleLanguagesTests.Movie;
using static JE.Tests.Features.SpoilerGuard.PrivacySpoilerCollectionScopeTests;

namespace JE.Tests.Features.SpoilerGuard;

/// <summary>
/// The guards nobody switches on by hand, for a film with several versions: armed once when it is added or by "apply to
/// existing titles", promoted from a Seerr request, and completed when another version of a guarded film turns up.
/// </summary>
[Collection("Plugin singleton")]
public class PrivacyMovieVersionAutoEnableTests
{
    private static readonly Guid Films = Guid.NewGuid();
    private static readonly Guid Uhd = Guid.NewGuid();

    /// <summary>A server with its libraries, one user who sees all of them and one who sees only <see cref="Uhd"/>.</summary>
    private sealed class Server : IDisposable
    {
        private readonly ApiPluginFixture _plugin = new();
        private readonly Mock<IUserManager> _users = new();
        private readonly SpoilerUserResolver _resolver;

        public Server()
        {
            Config.SpoilerBlurEnabled = true;
            Config.SpoilerAutoEnableOnLibraryAdd = true;
            Everything.SetPermission(PermissionKind.EnableAllFolders, true);
            UhdOnly.SetPermission(PermissionKind.EnableAllFolders, false);
            UhdOnly.SetPreference(PreferenceKind.EnabledFolders, [Uhd]);
            _users.Setup(u => u.GetUsersIds()).Returns([Everything.Id, UhdOnly.Id]);
            _users.Setup(u => u.GetUserById(It.IsAny<Guid>())).Returns((Guid id) => id == Everything.Id ? Everything : id == UhdOnly.Id ? UhdOnly : null);
            _resolver = new SpoilerUserResolver(_plugin.Core.Manager, Library.Library.Object, _plugin.Core.Logger, null!);
        }

        public PluginConfiguration Config => _plugin.Plugin.Configuration;

        public CollectionLibrary Library { get; } = new();

        public User Everything { get; } = new("everything", "default", "default") { Id = Guid.NewGuid() };

        public User UhdOnly { get; } = new("uhd", "default", "default") { Id = Guid.NewGuid() };

        public Movie Add(Guid library, Movie? versionOf = null)
        {
            var movie = versionOf == null ? Library.AddMovie() : Library.AddVersion(versionOf, merged: Library.Folders[versionOf.Id] != library);
            Library.Folders[movie.Id] = library;
            return movie;
        }

        /// <summary>Jellyfin reports these as added, and the batch that follows is written.</summary>
        public Task Added(params Movie[] movies) => Reported(library =>
        {
            foreach (var movie in movies) library.Raise(l => l.ItemAdded += null, library.Object, new ItemChangeEventArgs { Item = movie });
        });

        public async Task Reported(Action<Mock<ILibraryManager>> events)
        {
            using var enabler = PrivacyAutoEnableTests.Build<SpoilerLibraryAddAutoEnabler>(Library.Library.Object, new UserTable(Everything, UhdOnly), _plugin.Core.Manager, _plugin.Core.Logger, _resolver);
            await enabler.StartAsync(CancellationToken.None);
            events(Library.Library);
            await enabler.StopAsync(CancellationToken.None);
        }

        public SpoilerExistingTitlesApplier.Summary ApplyToExisting()
            => PrivacyAutoEnableTests.Build<SpoilerExistingTitlesApplier>(Library.Library.Object, new UserTable(Everything, UhdOnly), _plugin.Core.Manager, _plugin.Core.Logger, _resolver,
                SeriesProgressFake.Service(Library.Library.Object, _users.Object, Mock.Of<IUserDataManager>(), _plugin.Core.Logger))
                .Run(new SpoilerExistingTitlesApplier.Options(), null, CancellationToken.None);

        /// <summary>Adds <paramref name="movie"/> for a user whose Seerr request for it was guarded.</summary>
        public async Task Promote(User user, Movie movie, string tmdb)
        {
            movie.ProviderIds["Tmdb"] = tmdb;
            Save(user, new UserSpoilerBlur { PendingTmdb = new() { ["movie:" + tmdb] = new() { TmdbId = tmdb, MediaType = "movie" } } });
            var promoter = PrivacyAutoEnableTests.Build<SpoilerSeerrPendingPromoter>(Library.Library.Object, _users.Object, _plugin.Core.Manager, _plugin.Core.Paths.Object, _plugin.Core.Logger, _resolver);
            promoter.SweepSettleDelay = TimeSpan.Zero;
            await promoter.StartAsync(CancellationToken.None);
            Library.Library.Raise(l => l.ItemUpdated += null, Library.Library.Object, new ItemChangeEventArgs { Item = movie });
            await promoter.WaitForSweepsAsync().WaitAsync(Until.Hang);
            await promoter.StopAsync(CancellationToken.None);
        }

        public long ReportedGuards()
        {
            var host = new Mock<IServerApplicationHost>();
            using var counters = new UsageEventCounterService(_plugin.Core.Paths.Object, _plugin.Core.Logger);
            using var transport = new IntegrationTransport((_, _) => throw new InvalidOperationException("a preview sends nothing"));
            var service = PrivacyAutoEnableTests.Build<AnalyticsReportingService>(transport, _plugin.Core.Paths.Object, host.Object, counters, _plugin.Core.Manager, _plugin.Core.Logger, _users.Object, _resolver);
            return service.BuildPayload(Config, false, true, false).Events!.Single(e => e.Key == "total.spoiler_blur_items").Count;
        }

        public void Save(User user, UserSpoilerBlur state) => _plugin.Core.Manager.SaveUserConfiguration(user.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);

        public UserSpoilerBlur State(User user) => _plugin.Core.Manager.GetUserConfiguration<UserSpoilerBlur>(user.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName) ?? new();

        public string[] Guarded(User user) => State(user).Movies.Keys.Order().ToArray();

        public UserSpoilerBlur Sent(User user) => SpoilerTitleVisibility.WithoutHiddenTitles(Library.Library.Object, () => user, State(user));

        public void Dispose()
        {
            _resolver.Dispose();
            foreach (var user in new[] { Everything, UhdOnly }) SpoilerUserResolver.InvalidateUser(user.Id.ToString("N"));
            Library.Dispose();
            _plugin.Dispose();
        }
    }

    private static string[] Keys(params Movie[] movies) => movies.Select(m => m.Id.ToString("N")).Order().ToArray();

    private static UserSpoilerBlur Guarding(params Movie[] movies)
        => new() { Movies = Keys(movies).ToDictionary(key => key, key => new SpoilerBlurMovieEntry { MovieId = key, MovieName = "By hand", EnabledAt = "before" }) };

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AFilmIsArmedOnceWithAnEntryForEachVersionTheUserSees(bool existing)
    {
        using var server = new Server();
        var film = server.Add(Films);
        var (second, uhd) = (server.Add(Films, film), server.Add(Uhd, film));
        if (existing)
        {
            var summary = server.ApplyToExisting();
            Assert.Equal((1, 2), (summary.MoviesInScope, summary.MoviesArmed));
            Assert.All(summary.PerUser, user => Assert.Equal((1, 1), (user.VisibleTitles, user.Movies)));
            Assert.Equal((0, 2), (server.ApplyToExisting().MoviesArmed, server.ApplyToExisting().AlreadyArmed));
        }
        else
        {
            await server.Added(film, second, uhd);
        }

        Assert.Equal(Keys(film, second, uhd), server.Guarded(server.Everything));
        Assert.Equal(Keys(uhd), server.Guarded(server.UhdOnly));
        // Two users guard one film each, and both are told of the entries they have.
        Assert.Equal(2, server.ReportedGuards());
        Assert.Equal(Keys(uhd), server.Sent(server.UhdOnly).Movies.Keys);
        server.Library.DeletePrimary(film, second, uhd);
        using var core = new CoreFixture();
        using var resolver = new SpoilerUserResolver(core.Manager, server.Library.Library.Object, core.Logger, null!);
        Assert.True(resolver.IsMovieInSpoilerScope(server.State(server.Everything), second.Id));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AVersionThatIsAllOfTheFilmInTheChosenLibraryIsArmed(bool existing)
    {
        using var server = new Server();
        server.Config.SpoilerAutoEnableLibraryIds = Uhd.ToString("N");
        var film = server.Add(Films);
        var uhd = server.Add(Uhd, film);
        if (existing) server.ApplyToExisting(); else await server.Added(film, uhd);
        // The user who sees every version gets the film's other entry with it.
        Assert.Equal(Keys(film, uhd), server.Guarded(server.Everything));
        Assert.Equal(Keys(uhd), server.Guarded(server.UhdOnly));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AVersionThatIsAllOfTheFilmAUserSeesIsArmedForThemAlone(bool existing)
    {
        using var server = new Server();
        var film = server.Add(Films);
        var uhd = server.Add(Uhd, film);
        // The film was there before, and the user who sees it has switched its guard off.
        if (existing) server.ApplyToExisting(); else await server.Added(uhd);
        Assert.Equal(existing ? Keys(film, uhd) : [], server.Guarded(server.Everything));
        Assert.Equal(Keys(uhd), server.Guarded(server.UhdOnly));
    }

    // As in Jellyfin: whoever has a list of blocked libraries sees every other one, whatever is chosen beside it.
    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public async Task AUserWithABlockedLibraryIsGuardedInEveryOther(bool existing, bool allFolders)
    {
        using var server = new Server();
        server.UhdOnly.SetPermission(PermissionKind.EnableAllFolders, allFolders);
        server.UhdOnly.SetPreference(PreferenceKind.BlockedMediaFolders, [Uhd]);
        var (film, uhd) = (server.Add(Films), server.Add(Uhd));
        if (existing) server.ApplyToExisting(); else await server.Added(film, uhd);
        Assert.Equal(Keys(film), server.Guarded(server.UhdOnly));
        Assert.Equal(Keys(film, uhd), server.Guarded(server.Everything));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ANewVersionOfAFilmTheUserSwitchedOffArmsNothing(bool becomesThePrimary)
    {
        using var server = new Server();
        var film = server.Add(Films);
        await server.Added(film);
        Assert.Equal(Keys(film), server.Guarded(server.Everything));
        server.Save(server.Everything, new UserSpoilerBlur());
        var file = server.Add(Films, becomesThePrimary ? null : film);
        if (becomesThePrimary) server.Library.Regroup(film, file);
        await server.Added(file);
        Assert.Empty(server.Guarded(server.Everything));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AVersionAddedToAGuardedFilmGetsItsEntryInTheBackground(bool merged)
    {
        // Also with automatic guarding off: the guard is the user's own.
        using var server = new Server();
        server.Config.SpoilerAutoEnableOnLibraryAdd = false;
        var (film, other) = (server.Add(Films), server.Add(Films));
        server.Save(server.Everything, Guarding(film));
        var (uhd, otherUhd) = (server.Add(Uhd, film), server.Add(Uhd, other));
        await server.Reported(library =>
        {
            foreach (var version in new[] { uhd, otherUhd })
            {
                if (merged) library.Raise(l => l.ItemUpdated += null, library.Object, new ItemChangeEventArgs { Item = version });
                else library.Raise(l => l.ItemAdded += null, library.Object, new ItemChangeEventArgs { Item = version });
            }

            // Nothing is written while Jellyfin reports.
            Assert.Equal(Keys(film), server.Guarded(server.Everything));
        });
        Assert.Equal(Keys(film, uhd), server.Guarded(server.Everything));
        Assert.Equal("before", server.State(server.Everything).Movies[film.Id.ToString("N")].EnabledAt);
        Assert.Empty(server.Guarded(server.UhdOnly));
    }

    // The versions of films were counted as titles: with as many as there are series, nobody's episodes were looked at.
    [Fact]
    public void AWatchedSeriesStaysUnguardedHoweverManyVersionsAFilmHas()
    {
        using var server = new Server();
        var film = server.Add(Films);
        var version = server.Add(Films, film);
        var show = new Series { Id = Guid.NewGuid(), Name = "Show" };
        var episode = new Episode { Id = Guid.NewGuid(), SeriesId = show.Id };
        server.Library.Library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
            q.IncludeItemTypes.Contains(BaseItemKind.Episode) ? [episode] : [show, film, version]);
        var seen = server.ApplyToExisting().PerUser.Single(user => user.UserId == server.Everything.Id.ToString("N"));
        Assert.Equal((2, 0, 1, 1), (seen.VisibleTitles, seen.Series, seen.Movies, seen.SkippedWatched));
    }

    [Theory]
    [InlineData(1)]
    [InlineData(5)]
    [InlineData(6)] // given up
    public async Task ABatchThatFailsForAUserIsTriedAgainForThatUser(int failures)
    {
        using var server = new Server();
        var film = server.Add(Uhd);
        server.Library.FailingUserQueries = failures;
        await server.Added(film);
        Assert.Equal(Keys(film), server.Guarded(server.Everything));
        Assert.Equal(failures < 6 ? Keys(film) : [], server.Guarded(server.UhdOnly));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task WithNothingToArmOnlyAUserWhoGuardsTheFilmIsAskedFor(bool guarded)
    {
        using var server = new Server();
        server.Config.SpoilerAutoEnableOnLibraryAdd = false;
        var film = server.Add(Uhd);
        if (guarded) server.Save(server.UhdOnly, Guarding(film));
        var version = server.Add(Uhd, film);
        await server.Reported(library => library.Raise(l => l.ItemUpdated += null, library.Object, new ItemChangeEventArgs { Item = version }));
        Assert.Equal(guarded ? Keys(film, version) : [], server.Guarded(server.UhdOnly));
        server.Library.Library.Verify(l => l.GetItemIds(It.Is<InternalItemsQuery>(q => q.User != null && q.User.Id == server.UhdOnly.Id)), guarded ? Times.AtLeastOnce : Times.Never);
    }

    [Fact]
    public async Task ASplitAndARefreshChangeNoGuard()
    {
        using var server = new Server();
        var film = server.Add(Films);
        var uhd = server.Add(Films, film);
        server.Save(server.Everything, Guarding(film));
        await server.Reported(_ => server.Library.Regroup(uhd, null));
        await server.Reported(_ => server.Library.Regroup(film, null));
        Assert.Equal(Keys(film), server.Guarded(server.Everything));
    }

    [Fact]
    public async Task ASeerrGuardIsPromotedToEveryVersionOfTheFilm()
    {
        using var server = new Server();
        var film = server.Add(Films);
        var uhd = server.Add(Uhd, film);
        await server.Promote(server.Everything, film, "1950001");
        Assert.Equal(Keys(film, uhd), server.Guarded(server.Everything));
        Assert.Empty(server.State(server.Everything).PendingTmdb);
    }
}
