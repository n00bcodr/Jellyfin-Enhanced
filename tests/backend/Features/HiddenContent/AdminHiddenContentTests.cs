using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.HiddenContent;
using JE.Tests.Features.SpoilerGuard;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Mvc;
using Moq;
using Newtonsoft.Json.Linq;
using Xunit;

namespace JE.Tests.Features.HiddenContent;

/// <summary>An admin adding to another user's hidden content.</summary>
[Collection("Plugin singleton")]
public class AdminHiddenContentTests
{
    private const string File = "hidden-content.json";

    private static HiddenContentItem Title(string type, string itemId = "", string tmdbId = "", string scope = "global", string name = "Title") => new()
    { ItemId = itemId, TmdbId = tmdbId, Type = type, Name = name, HideScope = scope };

    /// <summary>The controller an administrator calls, and the ids of the other users.</summary>
    private static (JeHiddenContentController Controller, string[] Users) AsAdmin(JE.Tests.ApiPluginFixture f, params string[] names)
    {
        f.Plugin.Configuration.HiddenContentEnabled = f.Plugin.Configuration.HiddenContentAdmin = true;
        var people = names.Select(name => new User(name, "default", "default") { Id = Guid.NewGuid() }).ToArray();
        var users = new Mock<IUserManager>();
        foreach (var user in people) users.Setup(x => x.GetUserById(user.Id)).Returns(user);
        var controller = (JeHiddenContentController)JE.Tests.ApiAssetTests.Controller(typeof(JeHiddenContentController), f.Core, users.Object, new Mock<ILibraryManager>().Object, f.Core.Manager, new UserTable(people));
        controller.HttpContext.User = PrivacyPolicyTests.Principal(Guid.NewGuid(), true);
        return (controller, [.. people.Select(user => user.Id.ToString("N"))]);
    }

    /// <summary>Adds <paramref name="items"/> as an admin over what is stored: how many the answer counts, and the user's list afterwards.</summary>
    private static (int Added, Dictionary<string, HiddenContentItem> Items) Add(Dictionary<string, HiddenContentItem> stored, params HiddenContentItem[] items)
    {
        using var f = new JE.Tests.ApiPluginFixture();
        var (controller, users) = AsAdmin(f, "viewer"); var id = users[0];
        f.Core.Manager.SaveUserConfiguration(id, File, new UserHiddenContent { Items = stored });
        var answer = Assert.IsType<OkObjectResult>(controller.AdminHideForUser(id, [.. items]));
        return (JObject.FromObject(answer.Value!).Value<int>("added"), f.Core.Manager.GetUserConfiguration<UserHiddenContent>(id, File)!.Items);
    }

    [Fact]
    public void AShowIsHiddenBesideTheFilmWithTheSameTmdbNumber()
    {
        var (added, items) = Add(new() { ["tmdb-42"] = Title("Movie", tmdbId: "42", name: "Film") }, Title("Series", tmdbId: "42", name: "Show"));
        Assert.Equal(1, added);
        Assert.Equal(["Film", "Show"], items.Values.Select(x => x.Name).Order());
        Assert.Equal("Show", items["tmdb-tv-42"].Name);
    }

    // The card button stores a hide under the undashed id, Remove from Continue Watching under the dashed one.
    [Theory]
    [InlineData("N", "continuewatching")]
    [InlineData("D", "nextup")]
    [InlineData("D", "homesections")]
    public void AHideFromAHomeRowBecomesAHideEverywhere(string storedFormat, string scope)
    {
        var film = Guid.NewGuid(); var key = film.ToString(storedFormat);
        var stored = Title("Movie", key, "603", scope, "Their film"); stored.HiddenAt = "2026-01-02T03:04:05.0000000Z";
        var (added, items) = Add(new() { [key] = stored }, Title("Movie", film.ToString("N"), name: "Admin's film"));
        Assert.Equal(1, added);
        var entry = Assert.Single(items);
        Assert.Equal((key, "global", "Their film", "603", "2026-01-02T03:04:05.0000000Z"),
            (entry.Key, entry.Value.HideScope, entry.Value.Name, entry.Value.TmdbId, entry.Value.HiddenAt));
    }

    [Theory]
    [InlineData("global")]
    [InlineData("")]
    public void ATitleHiddenEverywhereIsNotAddedAgainUnderAnotherSpellingOfItsId(string scope)
    {
        var film = Guid.NewGuid(); var key = film.ToString("D");
        var (added, items) = Add(new() { [key] = Title("Movie", key, scope: scope, name: "Their film") }, Title("Movie", film.ToString("N"), name: "Admin's film"));
        Assert.Equal(0, added);
        Assert.Equal((key, "Their film"), (Assert.Single(items).Key, items[key].Name));
    }

    // Seerr only knows the TMDB id; a hide everywhere of the library item already covers it there.
    [Fact]
    public void ASeerrTitleTheUserHidInTheLibraryIsNotAddedAgain()
    {
        var film = Guid.NewGuid().ToString("N");
        var stored = Title("Movie", film, "603");
        Assert.Equal(0, Add(new() { [film] = stored }, Title("Movie", tmdbId: "603")).Added);
        Assert.Equal(1, Add(new() { [film] = stored }, Title("Series", tmdbId: "603")).Added);
    }

    // The library is filtered by item id, so a title hidden only by its TMDB id is still visible there.
    [Fact]
    public void ALibraryTitleTheUserHidInSeerrIsAddedByItsItemId()
    {
        var film = Guid.NewGuid().ToString("N");
        var (added, items) = Add(new() { ["tmdb-603"] = Title("Movie", tmdbId: "603") }, Title("Movie", film, "603"));
        Assert.Equal(1, added);
        Assert.Contains(film, items.Keys);
    }

    [Fact]
    public void AnAddForAUserWithoutAListKeepsTheAdministratorsDefaults()
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentDefaultFilterSearch = true;
        var (controller, users) = AsAdmin(f, "viewer");
        Assert.IsType<OkObjectResult>(controller.AdminHideForUser(users[0], [Title("Movie", tmdbId: "603")]));
        var stored = f.Core.Manager.GetUserConfiguration<UserHiddenContent>(users[0], File);
        Assert.Single(stored.Items);
        Assert.True(stored.Settings.FilterSearch);
    }

    [Fact]
    public void AnAddTakesEffectForAUserWithoutAListAlsoWhenHiddenContentIsOffByDefault()
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentDefaultEnabled = false;
        var (controller, users) = AsAdmin(f, "no list", "switched off");
        f.Core.Manager.SaveUserConfiguration(users[1], File, new UserHiddenContent { Settings = new() { Enabled = false } });
        foreach (var user in users) Assert.IsType<OkObjectResult>(controller.AdminHideForUser(user, [Title("Movie", tmdbId: "603")]));
        Assert.Equal([true, false], users.Select(user => f.Core.Manager.GetUserConfiguration<UserHiddenContent>(user, File).Settings.Enabled));
    }

    // An empty list and one that cannot be read are different answers: the administrator would think nothing is hidden.
    [Fact]
    public void AListThatCannotBeReadIsNamedAsSuchAndLeftWhereItIs()
    {
        using var f = new JE.Tests.ApiPluginFixture();
        var (controller, users) = AsAdmin(f, "broken", "healthy", "nothing hidden");
        var path = Path.Combine(f.Core.ConfigRoot, users[0], File);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!); System.IO.File.WriteAllText(path, "{\"Items\":{\"kept\":");
        f.Core.Manager.SaveUserConfiguration(users[1], File, new UserHiddenContent { Items = new() { ["a"] = Title("Movie", "a") } });
        f.Core.Manager.SaveUserConfiguration(users[2], File, new UserHiddenContent());

        var listed = JObject.FromObject(Assert.IsType<OkObjectResult>(controller.GetHiddenContentUsers()).Value!)["users"]!;
        Assert.Equal([("broken", 0, true), ("healthy", 1, false)], listed.Select(x => (x.Value<string>("userName")!, x.Value<int>("count"), x.Value<bool>("unreadable"))));
        Assert.Equal(500, Assert.IsAssignableFrom<ObjectResult>(controller.GetUserHiddenContentForAdmin(users[0])).StatusCode);
        Assert.IsType<OkObjectResult>(controller.GetUserHiddenContentForAdmin(users[1]));
        Assert.Equal([path], Directory.GetFiles(Path.GetDirectoryName(path)!));
    }

    [Fact]
    [System.Runtime.Versioning.UnsupportedOSPlatform("windows")]
    public void AFolderThatCannotBeListedIsNotAServerWhereNobodyHidAnything()
    {
        using var f = new JE.Tests.ApiPluginFixture();
        var (controller, users) = AsAdmin(f, "viewer");
        f.Core.Manager.SaveUserConfiguration(users[0], File, new UserHiddenContent { Items = new() { ["a"] = Title("Movie", "a") } });
        using var closed = new ClosedFolder(f.Core.ConfigRoot);
        if (!ClosedFolder.OpensAnyway) Assert.Equal(500, Assert.IsAssignableFrom<ObjectResult>(controller.GetHiddenContentUsers()).StatusCode);
    }

    // "Let admins view and manage other users' hidden content" is one switch: the ordinary file routes follow it too.
    // While Hidden Content is off the page holds that switch, so what is stored in it opens nothing either.
    [Theory]
    [InlineData(true, true)]
    [InlineData(true, false)]
    [InlineData(false, true)]
    public void AnotherUsersListOpensOnlyWhileHiddenContentAndTheSwitchAreOn(bool enabled, bool admins)
    {
        var allowed = enabled && admins;
        using var f = new JE.Tests.ApiPluginFixture();
        var (controller, users) = AsAdmin(f, "viewer"); var other = users[0];
        f.Plugin.Configuration.HiddenContentEnabled = enabled;
        f.Plugin.Configuration.HiddenContentAdmin = admins;
        f.Core.Manager.SaveUserConfiguration(other, File, new UserHiddenContent { Items = new() { ["a"] = Title("Movie", "a", name: "Private title") } });

        IActionResult[] answers = [controller.GetUserHiddenContent(other), controller.GetHiddenContentUsers(), controller.GetUserHiddenContentForAdmin(other),
            controller.AdminHideForUser(other, [Title("Movie", "b")]), controller.AdminUnhideForUser(other, ["a"]), controller.SaveUserHiddenContent(other, new UserHiddenContent())];

        Assert.All(answers, answer => Assert.IsType(allowed ? typeof(OkObjectResult) : typeof(ForbidResult), answer));
        Assert.Equal(allowed ? 0 : 1, f.Core.Manager.GetUserConfiguration<UserHiddenContent>(other, File).Items.Count);
    }

    [Fact]
    public void AnAdministratorsOwnListStaysOpenWithTheSwitchOff()
    {
        using var f = new JE.Tests.ApiPluginFixture();
        var (controller, users) = AsAdmin(f, "admin"); var own = users[0];
        f.Plugin.Configuration.HiddenContentEnabled = f.Plugin.Configuration.HiddenContentAdmin = false;
        controller.HttpContext.User = PrivacyPolicyTests.Principal(Guid.ParseExact(own, "N"), true);

        Assert.IsType<OkObjectResult>(controller.SaveUserHiddenContent(own, new UserHiddenContent { Items = new() { ["a"] = Title("Movie", "a") } }));
        Assert.IsType<OkObjectResult>(controller.GetUserHiddenContent(own));
        Assert.Single(f.Core.Manager.GetUserConfiguration<UserHiddenContent>(own, File).Items);
    }

    // Jellyfin loads a user it is asked for with some 300 rows of permissions and preferences: 1.5 seconds for 200 users.
    [Fact]
    public void TheUsersWithHiddenContentAreNamedByOneRead()
    {
        using var f = new JE.Tests.ApiPluginFixture(); f.Plugin.Configuration.HiddenContentEnabled = f.Plugin.Configuration.HiddenContentAdmin = true;
        var people = Enumerable.Range(0, 30).Select(i => new User($"viewer {i:00}", "default", "default") { Id = Guid.NewGuid() }).ToArray();
        var table = new UserTable(people); var users = new Mock<IUserManager>();
        // One hid nothing, one is deleted, and one is the administrator who asks.
        var gone = Guid.NewGuid();
        foreach (var id in people.Skip(1).Select(user => user.Id).Append(gone)) f.Core.Manager.SaveUserConfiguration(id.ToString("N"), File, new UserHiddenContent { Items = new() { ["a"] = Title("Movie", "a") } });
        f.Core.Manager.SaveUserConfiguration(people[0].Id.ToString("N"), File, new UserHiddenContent());
        var controller = (JeHiddenContentController)JE.Tests.ApiAssetTests.Controller(typeof(JeHiddenContentController), f.Core, users.Object, new Mock<ILibraryManager>().Object, f.Core.Manager, table);
        controller.HttpContext.User = PrivacyPolicyTests.Principal(people[1].Id, true);

        var listed = JObject.FromObject(Assert.IsType<OkObjectResult>(controller.GetHiddenContentUsers()).Value!)["users"]!;

        Assert.Equal(people.Skip(2).Select(user => (user.Id.ToString("N"), user.Username)), listed.Select(x => (x.Value<string>("userId")!, x.Value<string>("userName")!)));
        Assert.Equal(1, table.Reads);
        users.Verify(x => x.GetUserById(It.IsAny<Guid>()), Times.Never);
    }
}
