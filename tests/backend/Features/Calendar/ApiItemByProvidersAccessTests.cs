using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Calendar;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Moq;

namespace JE.Tests.Features.Calendar;

/// <summary>
/// items/by-providers names only items the caller may see: a title held only where the caller has no access
/// is answered exactly as one the server does not hold, as Jellyfin's own item routes do.
/// </summary>
public class ApiItemByProvidersAccessTests
{
    private static readonly Guid Hidden = Guid.NewGuid();
    private static readonly Guid OtherHidden = Guid.NewGuid();
    private static readonly Guid Shown = Guid.NewGuid();
    private static readonly Guid Series = Guid.NewGuid();

    /// <summary>The library's item database, counting how often it is opened.</summary>
    private sealed class Database : IDbContextFactory<JellyfinDbContext>
    {
        public IntegrationCalendarTests.CalendarDatabase Items { get; } = new();
        public int Reads { get; set; }
        public JellyfinDbContext CreateDbContext() { Reads++; return Items.CreateDbContext(); }
        public Task<JellyfinDbContext> CreateDbContextAsync(CancellationToken ct = default) => Task.FromResult(CreateDbContext());
    }

    // onCheck: called each time the lookup checks an item against the caller (Jellyfin's user item overload).
    private static JeCalendarController Calendar(CoreFixture core, User viewer, bool admin, Action? onCheck = null, Database? database = null, (Guid Id, string Number)? imdb = null)
    {
        var users = new Mock<IUserManager>();
        users.Setup(u => u.GetUserById(viewer.Id)).Returns(viewer);
        var library = new Mock<ILibraryManager>();
        // Tmdb 1 is held only in a library the caller cannot open; Tmdb 2 also has a copy the caller can see;
        // Tmdb 4 is stamped on 250 items the caller cannot see (an untyped lookup of an id on many episodes).
        database ??= new Database();
        using (var db = database.Items.CreateDbContext())
        {
            void Hold(Guid id, string tmdbId, Type? type = null)
            {
                if (db.BaseItems.Find(id) == null) db.BaseItems.Add(new BaseItemEntity { Id = id, Type = (type ?? typeof(Movie)).FullName! });
                db.BaseItemProviders.Add(new BaseItemProvider { Item = null!, ItemId = id, ProviderId = "Tmdb", ProviderValue = tmdbId });
            }

            Hold(Hidden, "1");
            Hold(OtherHidden, "2");
            Hold(Shown, "2");
            Hold(Series, "2", typeof(MediaBrowser.Controller.Entities.TV.Series));
            for (var i = 0; i < 250; i++) Hold(Guid.NewGuid(), "4");
            if (imdb is { } n) db.BaseItemProviders.Add(new BaseItemProvider { Item = null!, ItemId = n.Id, ProviderId = "Imdb", ProviderValue = n.Number });
            db.SaveChanges();
        }

        database.Reads = 0;
        library.Setup(m => m.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<User?>()))
            .Returns((Guid id, User? user) => { onCheck?.Invoke(); return user?.Id == viewer.Id && id == Shown ? new Movie { Id = id } : null; });
        var controller = (JeCalendarController)ApiAssetTests.Controller(typeof(JeCalendarController), core, users.Object, library.Object, database);
        controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([
            new Claim("Jellyfin-UserId", viewer.Id.ToString()), new Claim(ClaimTypes.Role, admin ? "Administrator" : "User")], "test"));
        return controller;
    }

    private static async Task<string> Lookup(JeCalendarController controller, string? tmdbId, string? types = "Movie")
    {
        var result = (await controller.GetItemIdByProviders(tmdbId == null ? [] : new Dictionary<string, string> { ["Tmdb"] = tmdbId }, types)).Result;
        var o = Assert.IsAssignableFrom<ObjectResult>(result);
        return $"{o.StatusCode} {JsonSerializer.Serialize(o.Value)}";
    }

    [Fact]
    public async Task ATitleTheCallerCannotSeeIsAnsweredAsOneTheServerDoesNotHold()
    {
        using var core = new CoreFixture();
        var viewer = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var controller = Calendar(core, viewer, admin: false);

        var missing = await Lookup(controller, "3");
        Assert.StartsWith("400 ", missing);
        Assert.Equal(missing, await Lookup(controller, "1"));
        // Where the caller can see one of the matches, that one is named.
        Assert.Equal($"200 \"{Shown}\"", await Lookup(controller, "2"));
    }

    [Fact]
    public async Task ALookupOfAnIdOnManyItemsChecksAtMostTheFirstHundred()
    {
        using var core = new CoreFixture();
        var viewer = new User("viewer", "default", "default") { Id = Guid.NewGuid() };
        var checks = 0;
        var controller = Calendar(core, viewer, admin: false, () => checks++);

        Assert.StartsWith("400 ", await Lookup(controller, "4"));
        Assert.Equal(100, checks);
    }

    [Fact]
    public async Task AnAdministratorGetsTheSameAnswerAsBefore()
    {
        using var core = new CoreFixture();
        var viewer = new User("admin", "default", "default") { Id = Guid.NewGuid() };
        var controller = Calendar(core, viewer, admin: true);

        Assert.Equal($"200 \"{Hidden}\"", await Lookup(controller, "1"));
        Assert.Equal($"200 \"{OtherHidden}\"", await Lookup(controller, "2"));
    }

    [Fact]
    public async Task OnlyTheAskedKindsAreNamed()
    {
        using var core = new CoreFixture();
        var controller = Calendar(core, new User("admin", "default", "default") { Id = Guid.NewGuid() }, admin: true);

        Assert.Equal($"200 \"{Series}\"", await Lookup(controller, "2", "Series"));
        Assert.StartsWith("400 ", await Lookup(controller, "2", "Episode"));
        Assert.StartsWith("200 ", await Lookup(controller, "2", types: null));
    }

    // `providers[Imdb]=` arrives as null: a program that has no such number asked with an empty one.
    [Fact]
    public async Task AnEmptyNumberIsOneNoTitleHas()
    {
        using var core = new CoreFixture();
        var controller = Calendar(core, new User("admin", "default", "default") { Id = Guid.NewGuid() }, admin: true);
        for (var i = 0; i < 2; i++)
        {
            Assert.IsType<BadRequestObjectResult>((await controller.GetItemIdByProviders(new Dictionary<string, string> { ["Imdb"] = null! }, "Movie")).Result);
            var named = await controller.GetItemIdByProviders(new Dictionary<string, string> { ["Imdb"] = null!, ["Tmdb"] = "1" }, "Movie");
            Assert.Equal(Hidden, Assert.IsType<OkObjectResult>(named.Result).Value);
        }
    }

    // The two numbers belong to two copies: the first one named decides, whichever was asked about before.
    [Theory]
    [InlineData("1")]
    [InlineData("2")]
    public async Task TheFirstNumberNamedDecidesWhateverWasAskedBefore(string before)
    {
        using var core = new CoreFixture();
        var controller = Calendar(core, new User("admin", "default", "default") { Id = Guid.NewGuid() }, admin: true, imdb: (Hidden, "tt1"));
        await Lookup(controller, before);
        var result = await controller.GetItemIdByProviders(new Dictionary<string, string> { ["Imdb"] = "tt1", ["Tmdb"] = "2" }, "Movie");
        Assert.Equal(Hidden, Assert.IsType<OkObjectResult>(result.Result).Value);
    }

    /// <summary>
    /// Jellyfin's own item query compared every provider id of the library with the asked ones, about a second on a large
    /// one, and did so even for a request that names no id. `types` alone binds into the ids as well.
    /// </summary>
    [Fact]
    public async Task ALookupIsOneReadOfTheIdIndexAndNoneWithoutAnId()
    {
        using var core = new CoreFixture();
        var database = new Database();
        var controller = Calendar(core, new User("viewer", "default", "default") { Id = Guid.NewGuid() }, admin: false, database: database);

        Assert.StartsWith("400 ", await Lookup(controller, null));
        var unnamed = await controller.GetItemIdByProviders(new Dictionary<string, string> { ["types"] = "Movie" }, "Movie");
        Assert.IsType<BadRequestObjectResult>(unnamed.Result);
        Assert.Equal(0, database.Reads);

        Assert.StartsWith("200 ", await Lookup(controller, "2"));
        Assert.Equal(1, database.Reads);
    }
}
