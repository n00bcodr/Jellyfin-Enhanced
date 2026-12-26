using System.Text.Json;
using JE.Tests.Features.Calendar;
using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Tmdb;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Moq;

namespace JE.Tests.Features.Seerr;

/// <summary>
/// The routes that send several Seerr title calls at once. Each answer passes Spoiler Guard, which keeps the
/// caller's guards in HttpContext.Items, a plain dictionary: two calls filling it at the same time can corrupt it.
/// </summary>
[Collection("Plugin singleton")]
public class ApiSeerrBatchGuardTests
{
    [Theory]
    [InlineData("collections")]
    [InlineData("providers")]
    [InlineData("studio")]
    public async Task TheCallersGuardsAreLoadedBeforeTheTitlesAreReadInParallel(string route)
    {
        IUserManager? users = null;
        using var f = new ApiSeerrTests.SeerrFixture((fixture, u) =>
        {
            users = u;
            var core = fixture.Plugin.Core;
            // The studio route reads Seerr only for series the caller has.
            var library = Mock.Get(Mock.Of<ILibraryManager>(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<User>()) == new Series())).ListsWhatItOpens().Object;
            var data = Mock.Of<IUserDataManager>();
            var identities = new RequestIdentityService(Mock.Of<ISessionManager>(), u, new SpoilerIdentityService(u, core.Logger, core.Paths.Object), core.Logger);
            var redactor = new SpoilerSeerrRedactor(new SpoilerUserResolver(core.Manager, library, core.Logger, identities), library, u, data, SeriesProgressFake.Service(library, u, data, core.Logger));
            return [library, SeriesInLibrary("1", "2"), redactor, new TmdbResponseCache(new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response("{\"page\":1,\"results\":[{\"id\":1},{\"id\":2}]}"))), TimeProvider.System)];
        });
        var config = f.Plugin.Plugin.Configuration;
        config.SpoilerBlurEnabled = true;
        config.TMDB_API_KEY = route == "studio" ? "test-tmdb" : "";
        Mock.Get(users!).Setup(u => u.GetUserById(f.UserId)).Returns(new User("viewer", "default", "default") { Id = f.UserId });
        f.Plugin.Core.Manager.SaveUserConfiguration(f.UserId.ToString("N"), "spoilerblur.json", new UserSpoilerBlur { Movies = { [Guid.NewGuid().ToString("N")] = new() } });
        var loaded = new List<bool>();
        f.Reply = request =>
        {
            lock (loaded) loaded.Add(f.Controller.HttpContext.Items.Keys.Any(k => k.ToString()!.Contains(f.UserId.ToString("N"))));
            return IntegrationTransport.Response("{\"id\":1,\"title\":\"Film\"}");
        };

        var result = route switch
        {
            "collections" => await f.Controller.GetMovieCollectionsBatch("1,2"),
            "providers" => await f.Controller.GetWatchProvidersBatch("movie:1,movie:2", "US"),
            _ => await f.Controller.DiscoverTvByStudio(1),
        };

        Assert.IsType<ContentResult>(result);
        Assert.Equal(2, loaded.Count);
        Assert.All(loaded, Assert.True);
    }

    /// <summary>
    /// The collections of a row of results come in one answer, so every film that has to wait for a free place is a wait
    /// for all of them. Ten films are asked together; more than that at once Seerr never gets.
    /// </summary>
    [Fact]
    public async Task TheCollectionsOfTenFilmsAreOneWaitForSeerr()
    {
        using var f = new ApiSeerrTests.SeerrFixture();
        int open = 0, most = 0;
        var tenAsked = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        f.Hold = async request =>
        {
            if (!request.RequestUri!.AbsolutePath.StartsWith("/api/v1/movie/", StringComparison.Ordinal)) return;
            var now = Interlocked.Increment(ref open);
            lock (tenAsked) most = Math.Max(most, now);
            if (now == 10) tenAsked.TrySetResult();
            // (None is answered before ten are asked: with fewer at once this ends the test.)
            await tenAsked.Task.WaitAsync(Until.Hang);
            Interlocked.Decrement(ref open);
        };
        f.Reply = request => IntegrationTransport.Response(
            "{\"id\":1,\"collection\":{\"id\":7,\"name\":\"Of " + request.RequestUri!.Segments[^1] + "\"}}");

        var answer = Assert.IsType<ContentResult>(await f.Controller.GetMovieCollectionsBatch(string.Join(',', Enumerable.Range(1, 14))));

        using var body = JsonDocument.Parse(answer.Content!);
        Assert.Equal(Enumerable.Range(1, 14).Select(i => $"Of {i}"),
            body.RootElement.GetProperty("results").EnumerateObject().Select(film => film.Value.GetProperty("name").GetString()));
        Assert.Equal(10, most);
    }

    private static IntegrationCalendarTests.CalendarDatabase SeriesInLibrary(params string[] tmdbIds)
    {
        var database = new IntegrationCalendarTests.CalendarDatabase();
        using var db = database.CreateDbContext();
        foreach (var tmdbId in tmdbIds) Add(db, tmdbId, typeof(Series));
        db.SaveChanges();
        return database;
    }

    private static Guid Add(JellyfinDbContext db, string tmdbId, Type type)
    {
        var id = Guid.NewGuid();
        db.BaseItems.Add(new BaseItemEntity { Id = id, Type = type.FullName! });
        db.BaseItemProviders.Add(new BaseItemProvider { Item = null!, ItemId = id, ProviderId = "Tmdb", ProviderValue = tmdbId });
        return id;
    }

    /// <summary>
    /// A studio's series came with one library query per row. Now the library is read once for the page, and
    /// Jellyfin's access check runs for the rows that are there: a hidden copy and a film with the number stay out.
    /// </summary>
    [Fact]
    public async Task TheSeriesOfAStudioAreLookedUpInTheLibraryTogether()
    {
        var database = new IntegrationCalendarTests.CalendarDatabase();
        Guid shown, hidden, film;
        using (var db = database.CreateDbContext())
        {
            shown = Add(db, "3", typeof(Series));
            hidden = Add(db, "5", typeof(Series));
            film = Add(db, "7", typeof(MediaBrowser.Controller.Entities.Movies.Movie));
            db.SaveChanges();
        }
        var reads = 0;
        var factory = new Mock<IDbContextFactory<JellyfinDbContext>>();
        factory.Setup(x => x.CreateDbContextAsync(It.IsAny<CancellationToken>())).ReturnsAsync(() => { reads++; return database.CreateDbContext(); });
        var library = new Mock<ILibraryManager>().ListsWhatItOpens();
        library.Setup(l => l.GetItemById<BaseItem>(shown, It.IsAny<User>())).Returns(new Series { Id = shown });
        library.Setup(l => l.GetItemById<BaseItem>(film, It.IsAny<User>())).Returns(new MediaBrowser.Controller.Entities.Movies.Movie { Id = film });
        IUserManager? users = null;
        using var tmdb = new TmdbResponseCache(new IntegrationTransport((_, _) => Task.FromResult(IntegrationTransport.Response(
            JsonSerializer.Serialize(new { page = 1, results = Enumerable.Range(1, 20).Select(id => new { id, name = $"Show {id}" }) })))), TimeProvider.System);
        using var f = new ApiSeerrTests.SeerrFixture((_, u) => { users = u; return [library.Object, factory.Object, tmdb]; });
        f.Plugin.Plugin.Configuration.TMDB_API_KEY = "test-tmdb";
        Mock.Get(users!).Setup(u => u.GetUserById(f.UserId)).Returns(new User("viewer", "default", "default") { Id = f.UserId });

        var body = JsonDocument.Parse(Assert.IsType<ContentResult>(await f.Controller.DiscoverTvByStudio(1)).Content!).RootElement;

        var owned = body.GetProperty("results").EnumerateArray().Where(row => row.TryGetProperty("mediaInfo", out var info) && info.ValueKind == JsonValueKind.Object).ToList();
        Assert.Equal(3, Assert.Single(owned).GetProperty("id").GetInt32());
        Assert.Equal(shown.ToString("N"), owned[0].GetProperty("mediaInfo").GetProperty("jellyfinMediaId").GetString()!.Replace("-", ""));
        Assert.Equal(1, reads);
        library.Verify(l => l.GetItemList(It.IsAny<InternalItemsQuery>()), Times.Never);
        // The access check is one question about the series that are there, and a second for the copy no library shows; the
        // film and the other rows are not in it.
        library.Verify(l => l.GetItemIds(It.IsAny<InternalItemsQuery>()), Times.AtMost(2));
        library.Verify(l => l.GetItemIds(It.Is<InternalItemsQuery>(query => query.ItemIds.Except(new[] { shown, hidden }).Any())), Times.Never);
        library.Verify(l => l.GetItemById<BaseItem>(It.IsNotIn(shown, hidden), It.IsAny<User>()), Times.Never);
    }
}
