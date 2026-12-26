using Jellyfin.Data;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Querying;
using Microsoft.AspNetCore.Mvc;
using Moq;
using static JE.Tests.Features.SpoilerGuard.PrivacySpoilerCollectionScopeTests;

namespace JE.Tests.Features.SpoilerGuard;

/// <summary>
/// A film with two versions (1080p and 4K) is two movies in Jellyfin 12, each with its own id, and only the primary is
/// in lists and collections. The Version select of the details page asks for the other one by its own id, so a guard on
/// either is a guard on both.
/// </summary>
[Collection("Plugin singleton")]
public class PrivacyMovieVersionTests
{
    private static async Task<bool[]> Stripped(CollectionLibrary library, UserSpoilerBlur state, params Movie[] movies)
    {
        var dtos = movies.Select(m => Dto(m)).ToArray();
        await StripFields(library, Guid.NewGuid(), state, new QueryResult<MediaBrowser.Model.Dto.BaseItemDto> { Items = dtos, TotalRecordCount = dtos.Length });
        return dtos.Select(d => d.Overview != "Secret plot").ToArray();
    }

    private static UserSpoilerBlur Guarding(params Movie[] movies)
    {
        var state = new UserSpoilerBlur();
        foreach (var movie in movies) state.Movies[movie.Id.ToString("N")] = new() { MovieId = movie.Id.ToString("N") };
        return state;
    }

    [Theory]
    [InlineData("primary", false)]
    [InlineData("primary", true)]
    [InlineData("version", false)] // stored from the other version's page before it stood for the whole film
    [InlineData("version", true)]
    [InlineData("collection", false)]
    [InlineData("collection", true)]
    public async Task AGuardOnAFilmCoversEveryVersionOfIt(string guardedBy, bool merged)
    {
        using var library = new CollectionLibrary();
        var (film, other) = (library.AddMovie(), library.AddMovie());
        var (uhd, extended) = (library.AddVersion(film, merged), library.AddVersion(film, merged));
        var otherUhd = library.AddVersion(other, merged);
        var state = guardedBy switch
        {
            "primary" => Guarding(film),
            "version" => Guarding(uhd),
            _ => Opt(library.AddBox(film)),
        };
        Assert.Equal((bool[])[true, true, true, false, false], await Stripped(library, state, film, uhd, extended, other, otherUhd));
        // The film alone in a response (its details page with that version picked) reads the same.
        Assert.Equal((bool[])[true], await Stripped(library, state, extended));
        Assert.Equal((bool[])[false], await Stripped(library, state, otherUhd));
    }

    [Fact]
    public void VersionsAddedJoinedPromotedAndSplitLaterAreFollowed()
    {
        using var core = new CoreFixture();
        using var library = new CollectionLibrary();
        var (film, other) = (library.AddMovie(), library.AddMovie());
        library.AddVersion(other);
        using var resolver = new SpoilerUserResolver(core.Manager, library.Library.Object, core.Logger, null!);
        var state = Guarding(film);
        Assert.False(resolver.IsMovieInSpoilerScope(state, other.Id));

        // A 4K file appears beside the film.
        var uhd = library.AddVersion(film);
        library.Library.Raise(l => l.ItemAdded += null, library.Library.Object, new ItemChangeEventArgs { Item = uhd });
        Assert.True(resolver.IsMovieInSpoilerScope(state, uhd.Id));
        // A metadata refresh of the film itself says nothing about its versions.
        library.Regroup(film, null);
        Assert.True(resolver.IsMovieInSpoilerScope(state, uhd.Id));
        // A rescan makes the 4K file the primary one.
        library.Regroup(uhd, null);
        library.Regroup(film, uhd);
        Assert.True(resolver.IsMovieInSpoilerScope(state, uhd.Id));
        // Split again: two films, one guarded.
        library.Regroup(film, null);
        Assert.False(resolver.IsMovieInSpoilerScope(state, uhd.Id));
        Assert.True(resolver.IsMovieInSpoilerScope(state, film.Id));
        // Joined by hand, then removed.
        library.Regroup(uhd, film);
        Assert.True(resolver.IsMovieInSpoilerScope(state, uhd.Id));
        library.Library.Raise(l => l.ItemRemoved += null, library.Library.Object, new ItemChangeEventArgs { Item = uhd });
        Assert.False(resolver.IsMovieInSpoilerScope(state, uhd.Id));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task VersionsJoinedInTwoStepsAreOneFilm(bool guardedFromTheLast)
    {
        // Jellyfin joins film B to film A by naming A as B's primary; B's own second file goes on naming B.
        using var library = new CollectionLibrary();
        var (film, unrelated) = (library.AddMovie(), library.AddMovie());
        var joined = library.AddVersion(film, merged: true);
        var second = library.AddVersion(joined);
        Assert.Equal((bool[])[true, true, true, false], await Stripped(library, Guarding(guardedFromTheLast ? second : film), film, joined, second, unrelated));
    }

    [Fact]
    public void PrimaryLinksThatFormALoopEnd()
    {
        using var core = new CoreFixture();
        using var library = new CollectionLibrary();
        var (film, unrelated) = (library.AddMovie(), library.AddMovie());
        var (uhd, extended) = (library.AddVersion(film), library.AddVersion(film));
        using var resolver = new SpoilerUserResolver(core.Manager, library.Library.Object, core.Logger, null!);
        var state = Guarding(extended);
        Assert.True(resolver.IsMovieInSpoilerScope(state, film.Id));
        library.Regroup(film, uhd);
        foreach (var movie in new[] { film, uhd, extended }) Assert.True(resolver.IsMovieInSpoilerScope(state, movie.Id));
        Assert.False(resolver.IsMovieInSpoilerScope(state, unrelated.Id));
    }

    [Fact]
    public void VersionsThatCannotBeReadLeaveAFilmGuardedUntilTheyRead()
    {
        var clock = new VirtualClock(DateTimeOffset.UtcNow);
        SpoilerUserResolver.CollectionScopeClock = clock;
        try
        {
            using var core = new CoreFixture();
            using var library = new CollectionLibrary();
            var (film, other) = (library.AddMovie(), library.AddMovie());
            var uhd = library.AddVersion(film);
            library.VersionsUnreadable = true;
            using var resolver = new SpoilerUserResolver(core.Manager, library.Library.Object, core.Logger, null!);
            var state = Guarding(film);
            Assert.True(resolver.IsMovieInSpoilerScope(state, uhd.Id));
            Assert.False(resolver.TryGetMovieScope(state, uhd.Id, out _));
            Assert.True(resolver.TryGetMovieScope(state, film.Id, out var known) && known);
            // Someone who guards no film needs no answer.
            Assert.True(resolver.TryGetMovieScope(new UserSpoilerBlur(), uhd.Id, out var none) && !none);
            // A page of films asks once, not once per film.
            foreach (var _ in Enumerable.Range(0, 50)) resolver.IsMovieInSpoilerScope(state, other.Id);
            library.Library.Verify(l => l.GetItemIdsWithAlternateVersions(It.IsAny<IReadOnlyList<Guid>>()), Times.Once());

            library.VersionsUnreadable = false;
            clock.Advance(TimeSpan.FromSeconds(6));
            Assert.True(resolver.TryGetMovieScope(state, uhd.Id, out var inScope) && inScope);
            Assert.True(resolver.TryGetMovieScope(state, other.Id, out var otherInScope) && !otherInScope);
        }
        finally
        {
            SpoilerUserResolver.CollectionScopeClock = TimeProvider.System;
        }
    }

    [Fact]
    public void TheVersionsOfTheLibraryAreReadOnce()
    {
        using var core = new CoreFixture();
        using var library = new CollectionLibrary();
        var film = library.AddMovie();
        library.AddVersion(film);
        var others = library.AddMovies(200);
        using var resolver = new SpoilerUserResolver(core.Manager, library.Library.Object, core.Logger, null!);
        // A user with nothing to look up costs no read at all.
        foreach (var movie in others) Assert.False(resolver.IsMovieInSpoilerScope(new UserSpoilerBlur(), movie.Id));
        library.Library.Verify(l => l.GetItemIds(It.IsAny<InternalItemsQuery>()), Times.Never());
        foreach (var movie in others) Assert.False(resolver.IsMovieInSpoilerScope(Guarding(film), movie.Id));
        library.Library.Verify(l => l.GetItemIds(It.IsAny<InternalItemsQuery>()), Times.Once());
        library.Library.Verify(l => l.GetItemIdsWithAlternateVersions(It.IsAny<IReadOnlyList<Guid>>()), Times.Once());
        library.Library.Verify(l => l.GetLocalAlternateVersionIds(It.IsAny<Video>()), Times.Once());
    }

    /// <summary>The Spoiler Guard endpoints for one viewer who may see <paramref name="visible"/>.</summary>
    private sealed class Endpoints : IDisposable
    {
        private readonly ApiPluginFixture _plugin = new();
        private readonly User _viewer = new("viewer", "default", "default") { Id = Guid.NewGuid() };
        private readonly SpoilerUserResolver _resolver;
        private readonly JeSpoilerGuardController _controller;

        public Endpoints(CollectionLibrary library, params Movie[] visible)
        {
            _plugin.Plugin.Configuration.SpoilerBlurEnabled = true;
            _viewer.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllFolders, true);
            library.Library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<User>())).Returns((Guid id, User? _) => visible.FirstOrDefault(m => m.Id == id));
            var users = new Mock<IUserManager>();
            users.Setup(u => u.GetUserById(_viewer.Id)).Returns(_viewer);
            _resolver = new SpoilerUserResolver(_plugin.Core.Manager, library.Library.Object, _plugin.Core.Logger, null!);
            _controller = (JeSpoilerGuardController)ApiAssetTests.Controller(typeof(JeSpoilerGuardController), _plugin.Core,
                library.Library.Object, users.Object, _plugin.Core.Manager, _resolver,
                new Jellyfin.Plugin.JellyfinEnhanced.Shared.Library.UserDisplayResolver(new(users.Object)),
                new Jellyfin.Plugin.JellyfinEnhanced.Shared.Library.LibraryItemLookup(library.Library.Object, _plugin.Core.Logger));
            _controller.HttpContext.User = PrivacyPolicyTests.Principal(_viewer.Id);
        }

        /// <summary>Limits the viewer to some libraries from now on.</summary>
        public void Restrict(params Guid[] libraries)
        {
            _viewer.SetPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.EnableAllFolders, false);
            _viewer.SetPreference(Jellyfin.Database.Implementations.Enums.PreferenceKind.EnabledFolders, libraries);
        }

        /// <summary>The films the server names to the viewer.</summary>
        public string[] Listed => Assert.IsType<UserSpoilerBlur>(Assert.IsType<OkObjectResult>(_controller.GetSpoilerBlurSeries()).Value).Movies.Keys.Order().ToArray();

        public UserSpoilerBlur State => _plugin.Core.Manager.GetUserConfiguration<UserSpoilerBlur>(_viewer.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName)!;

        public string[] Guarded => State.Movies.Keys.Order().ToArray();

        public void Save(UserSpoilerBlur state) => _plugin.Core.Manager.SaveUserConfiguration(_viewer.Id.ToString("N"), SpoilerBlurImageFilter.SpoilerBlurFileName, state);

        public IActionResult Enable(Movie movie) => _controller.EnableSpoilerBlurForMovie(movie.Id.ToString("N"));

        public IActionResult Disable(Movie movie) => _controller.DisableSpoilerBlurForMovie(movie.Id.ToString("N"));

        /// <summary>The switch in the Seerr window, which knows a film by its TMDB id; Jellyfin answers it with <paramref name="found"/>.</summary>
        public IActionResult DisableFromSeerr(CollectionLibrary library, Movie? found)
        {
            Find(library, found);
            return _controller.DisableSpoilerBlurPending("movie", "603");
        }

        public IActionResult EnableFromSeerr(CollectionLibrary library, Movie found)
        {
            Find(library, found);
            return _controller.EnableSpoilerBlurPending("movie", "603");
        }

        private static void Find(CollectionLibrary library, Movie? found)
            => library.Library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.HasAnyProviderId != null && q.HasAnyProviderId.ContainsKey("Tmdb")))).Returns(found == null ? [] : [found]);

        public void Dispose()
        {
            _resolver.Dispose();
            SpoilerUserResolver.InvalidateUser(_viewer.Id.ToString("N"));
            _plugin.Dispose();
        }
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void AGuardedFilmHasAnEntryForEveryVersionAndSwitchingOffClearsThemAll(bool fromTheFilmsPage)
    {
        using var library = new CollectionLibrary();
        var film = library.AddMovie();
        var (uhd, extended) = (library.AddVersion(film), library.AddVersion(film));
        var unrelated = library.AddMovie();
        using var endpoints = new Endpoints(library, film, uhd, extended, unrelated);
        var enabled = System.Text.Json.JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(endpoints.Enable(fromTheFilmsPage ? film : uhd)).Value);
        Assert.Equal(film.Id.ToString("N"), enabled.GetProperty("movieId").GetString());
        Assert.Equal(Keys(film, uhd, extended), endpoints.Guarded);

        // Switched off from another version's page, with an entry an earlier version of the plugin stored for a third.
        endpoints.Save(Guarding(film, extended, unrelated));
        var disabled = System.Text.Json.JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(endpoints.Disable(uhd)).Value);
        Assert.True(disabled.GetProperty("removed").GetBoolean());
        // The browser forgets the same entries.
        Assert.Equal(Keys(film, extended), disabled.GetProperty("movieIds").EnumerateArray().Select(id => id.GetString()!).Order());
        Assert.Equal([unrelated.Id.ToString("N")], endpoints.Guarded);
    }

    [Fact]
    public void SwitchingOffInTheSeerrWindowClearsTheEntryOfAnyVersion()
    {
        using var library = new CollectionLibrary();
        var film = library.AddMovie();
        var uhd = library.AddVersion(film);
        using var endpoints = new Endpoints(library, film, uhd);
        endpoints.Save(Guarding(uhd));
        var disabled = System.Text.Json.JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(endpoints.DisableFromSeerr(library, film)).Value);
        Assert.True(disabled.GetProperty("removed").GetBoolean());
        Assert.Empty(endpoints.Guarded);
    }

    [Fact]
    public void AFilmWhosePrimaryVersionTheUserMayNotSeeIsStoredUnderTheVersionTheyOpened()
    {
        using var library = new CollectionLibrary();
        var film = library.AddMovie();
        var uhd = library.AddVersion(film, merged: true);
        using var endpoints = new Endpoints(library, uhd);
        Assert.IsType<OkObjectResult>(endpoints.Enable(uhd));
        Assert.Equal([uhd.Id.ToString("N")], endpoints.Guarded);
    }

    [Fact]
    public void SwitchingOffWhileTheVersionsAreUnreadableNeverClaimsToHaveWorked()
    {
        using var library = new CollectionLibrary();
        var film = library.AddMovie();
        var uhd = library.AddVersion(film);
        library.VersionsUnreadable = true;
        using var endpoints = new Endpoints(library, film, uhd);
        endpoints.Save(Guarding(film));
        Assert.Equal(503, Assert.IsType<ObjectResult>(endpoints.Disable(uhd)).StatusCode);
        Assert.Equal([film.Id.ToString("N")], endpoints.Guarded);
    }

    // Clearing the one entry that is known would leave the film guarded by its other version, and the page saying it is not.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void SwitchingOffWhileTheVersionsAreUnreadableChangesNothingAndWorksOnceTheyRead(bool fromSeerr)
    {
        var clock = new VirtualClock(DateTimeOffset.UtcNow);
        SpoilerUserResolver.CollectionScopeClock = clock;
        try
        {
            using var library = new CollectionLibrary();
            var film = library.AddMovie();
            var uhd = library.AddVersion(film);
            library.VersionsUnreadable = true;
            using var endpoints = new Endpoints(library, film, uhd);
            var state = Guarding(film, uhd);
            state.PendingTmdb["movie:603"] = new() { MediaType = "movie", TmdbId = "603" };
            endpoints.Save(state);
            IActionResult Off() => fromSeerr ? endpoints.DisableFromSeerr(library, film) : endpoints.Disable(film);
            Assert.Equal(503, Assert.IsType<ObjectResult>(Off()).StatusCode);
            Assert.Equal(Keys(film, uhd), endpoints.Guarded);
            Assert.Equal(["movie:603"], endpoints.State.PendingTmdb.Keys);

            library.VersionsUnreadable = false;
            clock.Advance(TimeSpan.FromSeconds(6));
            Assert.IsType<OkObjectResult>(Off());
            Assert.Empty(endpoints.Guarded);
        }
        finally
        {
            SpoilerUserResolver.CollectionScopeClock = TimeProvider.System;
        }
    }

    [Fact]
    public void ATitleStillToComeIsForgottenWhileTheVersionsAreUnreadable()
    {
        using var library = new CollectionLibrary();
        library.AddVersion(library.AddMovie());
        library.VersionsUnreadable = true;
        using var endpoints = new Endpoints(library);
        endpoints.Save(new UserSpoilerBlur { PendingTmdb = new() { ["movie:603"] = new() { MediaType = "movie", TmdbId = "603" } } });
        var answer = Json(endpoints.DisableFromSeerr(library, null));
        Assert.Equal("pending", answer.GetProperty("removedFrom").GetString());
        Assert.Empty(endpoints.State.PendingTmdb);
    }

    // Both copies were guarded before one library was closed to the user, whose list no longer names that copy.
    [Theory]
    [InlineData(false, false)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(true, true)]
    public void SwitchingOffClearsAVersionTheUserMayNotSeeWithoutNamingIt(bool fromSeerr, bool visibilityUnknown)
    {
        using var library = new CollectionLibrary();
        var film = library.AddMovie();
        var (second, hidden) = (library.AddVersion(film), library.AddVersion(film, merged: true));
        var (open, closed) = (Guid.NewGuid(), Guid.NewGuid());
        (library.Folders[film.Id], library.Folders[second.Id], library.Folders[hidden.Id]) = (open, open, closed);
        using var endpoints = new Endpoints(library, film, second);
        endpoints.Save(Guarding(film, second, hidden));
        endpoints.Restrict(open);
        Assert.Equal(Keys(film, second), endpoints.Listed);
        if (visibilityUnknown) library.FailingUserQueries = 1;
        var answer = Json(fromSeerr ? endpoints.DisableFromSeerr(library, film) : endpoints.Disable(film));
        Assert.True(answer.GetProperty("removed").GetBoolean());
        Assert.DoesNotContain(hidden.Id.ToString("N"), answer.GetRawText(), StringComparison.Ordinal);
        if (visibilityUnknown) Assert.False(answer.TryGetProperty("movieIds", out _));
        else Assert.Equal(Keys(film, second), answer.GetProperty("movieIds").EnumerateArray().Select(id => id.GetString()!).Order());
        Assert.Empty(endpoints.Guarded);
    }

    private static System.Text.Json.JsonElement Json(IActionResult answer)
        => System.Text.Json.JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(answer).Value);

    [Theory]
    [InlineData("film")]
    [InlineData("version")]
    [InlineData("seerr")]
    public async Task TheGuardStandsWhenThePrimaryFileIsDeleted(string switchedOnFrom)
    {
        // A quality upgrade: the 4K file is kept, the 1080p one, the film's primary version, goes.
        using var library = new CollectionLibrary();
        var film = library.AddMovie();
        var (uhd, extended) = (library.AddVersion(film), library.AddVersion(film));
        using var endpoints = new Endpoints(library, film, uhd, extended);
        Assert.IsType<OkObjectResult>(switchedOnFrom switch
        {
            "film" => endpoints.Enable(film),
            "version" => endpoints.Enable(uhd),
            _ => endpoints.EnableFromSeerr(library, film),
        });
        library.DeletePrimary(film, uhd, extended);
        Assert.Equal((bool[])[true, true], await Stripped(library, endpoints.State, uhd, extended));
    }

    [Fact]
    public void SwitchingOffAlsoForgetsTheVersionWhoseFileHasGone()
    {
        using var library = new CollectionLibrary();
        var film = library.AddMovie();
        var uhd = library.AddVersion(film);
        var (remake, gone) = (library.AddMovie(), Guid.NewGuid().ToString("N"));
        using var endpoints = new Endpoints(library, film, uhd, remake);
        Assert.IsType<OkObjectResult>(endpoints.Enable(film));
        var state = endpoints.State;
        var time = state.Movies[film.Id.ToString("N")].EnabledAt;
        // The same name: one that is still there, and one that was guarded at another time.
        state.Movies[remake.Id.ToString("N")] = new() { MovieId = remake.Id.ToString("N"), MovieName = "Movie", EnabledAt = time };
        state.Movies[gone] = new() { MovieId = gone, MovieName = "Movie", EnabledAt = "before" };
        endpoints.Save(state);
        library.DeletePrimary(film, uhd);
        var disabled = System.Text.Json.JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(endpoints.Disable(uhd)).Value);
        Assert.Equal(Keys(film, uhd), disabled.GetProperty("movieIds").EnumerateArray().Select(id => id.GetString()!).Order());
        Assert.Equal(new[] { gone, remake.Id.ToString("N") }.Order(), endpoints.Guarded);
    }

    // B2 names B, and B names A. Jellyfin passes B2's mark on to B, not to A, so A's says nothing once B2's is taken back.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AFilmJoinedInTwoStepsCountsOnlyTheMarksJellyfinShares(bool watchedAgain)
    {
        using var core = new CoreFixture();
        using var library = new CollectionLibrary();
        var film = library.AddMovie();
        var joined = library.AddVersion(film, merged: true);
        var second = library.AddVersion(joined);
        library.Played.Add(film.Id);
        if (watchedAgain) library.Played.Add(joined.Id);
        var (viewer, state) = (Guid.NewGuid(), Guarding(film));
        var page = Dto(second);
        await StripFields(library, viewer, state, page, "UserLibrary", "GetItem");
        Assert.Equal(watchedAgain, page.Overview == "Secret plot");
        using var resolver = new SpoilerUserResolver(core.Manager, library.Library.Object, core.Logger, null!);
        var stripper = SeriesProgressFake.Stripper(library.Library.Object, library.UserData().Object, resolver);
        var policy = SpoilerTagDataStripper.CreatePolicy(PrivacySpoilerTagScopeTests.StripTagsConfig(), state)!;
        var cache = new Dictionary<string, Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.TagCacheEntry> { [second.Id.ToString("N")] = new() { Type = "Movie", Genres = ["Secret"], LastUpdated = 100 } };
        stripper.StripTagCache(policy, PrivacySpoilerTagScopeTests.NewViewer(), cache);
        Assert.Equal(watchedAgain, cache.Values.Single().Genres is ["Secret"]);
    }

    private static string[] Keys(params Movie[] movies) => movies.Select(m => m.Id.ToString("N")).Order().ToArray();

    // Jellyfin shares the watched mark among the versions that exist when it is set: a 4K file added afterwards has none.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AFilmWatchedInOneVersionIsWatchedOnThePageOfALaterOne(bool watched)
    {
        using var library = new CollectionLibrary();
        var film = library.AddMovie();
        var uhd = library.AddVersion(film);
        if (watched) library.Played.Add(film.Id);
        var (viewer, state) = (Guid.NewGuid(), Guarding(film));
        var page = Dto(uhd);
        await StripFields(library, viewer, state, page, "UserLibrary", "GetItem");
        Assert.Equal(watched, page.Overview == "Secret plot");
        // A client that asks for no user data.
        var lite = Dto(uhd);
        lite.UserData = null;
        await StripFields(library, viewer, state, lite, "UserLibrary", "GetItem");
        Assert.Equal(watched, lite.Overview == "Secret plot");
        var hints = new MediaBrowser.Model.Search.SearchHintResult([new() { Id = uhd.Id, Type = Jellyfin.Data.Enums.BaseItemKind.Movie, Name = "Movie", MatchedTerm = "Secret" }], 1);
        await StripFields(library, viewer, state, hints, "Search", "GetSearchHints");
        Assert.Equal(watched, hints.SearchHints[0].MatchedTerm == "Secret");
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void TheTagsOfALaterVersionShowOnceTheFilmIsWatched(bool watched)
    {
        using var core = new CoreFixture();
        using var library = new CollectionLibrary();
        var film = library.AddMovie();
        var uhd = library.AddVersion(film);
        if (watched) library.Played.Add(film.Id);
        var viewer = PrivacySpoilerTagScopeTests.NewViewer();
        using var resolver = new SpoilerUserResolver(core.Manager, library.Library.Object, core.Logger, null!);
        var stripper = SeriesProgressFake.Stripper(library.Library.Object, library.UserData().Object, resolver);
        var policy = SpoilerTagDataStripper.CreatePolicy(PrivacySpoilerTagScopeTests.StripTagsConfig(), Guarding(film))!;
        Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.TagCacheEntry Entry() => new() { Type = "Movie", Genres = ["Secret"], LastUpdated = 100 };
        Assert.Equal(watched ? SpoilerTagDataStub.None : SpoilerTagDataStub.Movie, stripper.GetTagDataStub(policy, viewer, uhd));
        stripper.StripEntry(policy, viewer, uhd, Entry(), out var stripped);
        Assert.Equal(!watched, stripped);
        var cache = new Dictionary<string, Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags.TagCacheEntry> { [uhd.Id.ToString("N")] = Entry(), [film.Id.ToString("N")] = Entry() };
        stripper.StripTagCache(policy, viewer, cache);
        Assert.All(cache.Values, entry => Assert.Equal(watched, entry.Genres is ["Secret"]));
    }
}
