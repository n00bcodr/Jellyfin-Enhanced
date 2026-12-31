using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Mvc;
using Moq;
using SeerrFixture = JE.Tests.Features.Seerr.ApiSeerrTests.SeerrFixture;

namespace JE.Tests.Features.Seerr;

/// <summary>
/// Seerr names a title's Jellyfin item to everybody. For a caller without that library, or when the item is gone, the
/// answer says so, and no page of JE links to it.
/// </summary>
[Collection("Plugin singleton")]
public class SeerrHiddenItemsTests
{
    private static readonly Guid Everyones = Guid.NewGuid();
    private static readonly Guid Private = Guid.NewGuid();

    /// <summary>The fixture's user has one library, the other user has both.</summary>
    private static SeerrFixture Seerr(string body, params Guid[] locked) => Seerr(body, new Mock<ILibraryManager>().ListsWhatItOpens(), locked);

    private static SeerrFixture Seerr(string body, Mock<ILibraryManager> library, params Guid[] locked)
    {
        IUserManager? users = null;
        var f = new SeerrFixture((_, u) => { users = u; return [library.Object]; }) { Reply = _ => IntegrationTransport.Response(body), Permissions = JellyseerrPermission.REQUEST | JellyseerrPermission.VIEW_ISSUES };
        foreach (var id in new[] { f.UserId, f.OtherUserId })
            Mock.Get(users!).Setup(u => u.GetUserById(id)).Returns(new User("user", "default", "default") { Id = id });
        library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<User?>()))
            .Returns((Guid id, User? user) => id == Everyones || (id == Private && user?.Id == f.OtherUserId) ? new Movie { Id = id } : null);
        // Jellyfin 12 refuses the empty id.
        library.Setup(l => l.GetItemById<BaseItem>(Guid.Empty, It.IsAny<User?>())).Throws(new ArgumentException("Guid can't be empty", "id"));
        library.Setup(l => l.GetItemById<BaseItem>(It.Is<Guid>(id => locked.Contains(id)), It.IsAny<User?>())).Throws(new InvalidOperationException("SQLite Error 5: 'database is locked'."));
        return f;
    }

    private static string Title(int id, Guid item, Guid item4k) => $"{{\"id\":{id},\"mediaType\":\"movie\",\"mediaInfo\":{{\"status\":5,\"jellyfinMediaId\":\"{item:N}\",\"jellyfinMediaId4k\":\"{item4k:N}\"}}}}";
    private static string Json(IActionResult result) => Assert.IsType<ContentResult>(result).Content!;
    private static (bool Item, bool Item4k) Hidden(JsonElement info) => (info.TryGetProperty("jellyfinMediaIdHidden", out var a) && a.GetBoolean(), info.TryGetProperty("jellyfinMediaId4kHidden", out var b) && b.GetBoolean());

    [Fact]
    public async Task ATitleSaysWhichOfItsItemsTheCallerCannotOpen()
    {
        var body = $"{{\"page\":1,\"results\":[{Title(1, Everyones, Private)},{Title(2, Private, Everyones)},{Title(3, Guid.Empty, Everyones)}]}}";
        using var f = Seerr(body);

        var results = JsonSerializer.Deserialize<JsonElement>(Json(await f.Controller.JellyseerrSearch("a"))).GetProperty("results");

        Assert.Equal([(false, true), (true, false), (true, false)], results.EnumerateArray().Select(title => Hidden(title.GetProperty("mediaInfo"))));
        // Seerr's status is read together with the id, so that stays.
        Assert.Equal(Private.ToString("N"), results[1].GetProperty("mediaInfo").GetProperty("jellyfinMediaId").GetString());
    }

    /// <summary>Jellyfin was asked for each item alone: for one it has not in memory it reads everything about it.</summary>
    [Fact]
    public async Task APageOfTitlesIsOneQuestionToTheLibrary()
    {
        var library = new Mock<ILibraryManager>().ListsWhatItOpens();
        using var f = Seerr($"{{\"page\":1,\"results\":[{string.Join(',', Enumerable.Range(1, 20).Select(id => Title(id, id % 2 == 0 ? Everyones : Private, Guid.NewGuid())))}]}}", library);
        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) => [.. query.ItemIds.Where(id => id == Everyones)]);
        library.Invocations.Clear();

        var results = JsonSerializer.Deserialize<JsonElement>(Json(await f.Controller.JellyseerrSearch("a"))).GetProperty("results");

        Assert.Equal(Enumerable.Range(1, 20).Select(id => (id % 2 != 0, true)), results.EnumerateArray().Select(title => Hidden(title.GetProperty("mediaInfo"))));
        library.Verify(l => l.GetItemIds(It.IsAny<InternalItemsQuery>()), Times.AtMost(2)); // the second is for what the rules alone hide
        library.Verify(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<User?>()), Times.Never);
    }

    [Fact]
    public async Task TheAnswerKeptForEveryoneIsMarkedForEachCallerAlone()
    {
        var body = Title(550, Private, Private);
        using var f = Seerr(body);

        var mine = Json(await f.Controller.GetMovie(550));
        var theirs = Json(await f.NewController(f.OtherUserId).GetMovie(550));
        var mineAgain = Json(await f.Controller.GetMovie(550));

        Assert.Equal((true, true), Hidden(JsonSerializer.Deserialize<JsonElement>(mine).GetProperty("mediaInfo")));
        Assert.Equal(body, theirs);
        Assert.Equal(mine, mineAgain);
    }

    [Fact]
    public async Task AnIssueSaysItToo()
    {
        using var f = Seerr($"{{\"results\":[{{\"id\":4,\"media\":{{\"jellyfinMediaId\":\"{Private:N}\"}}}}]}}");
        var issue = JsonSerializer.Deserialize<JsonElement>(Json(await f.Controller.GetJellyseerrIssues(null))).GetProperty("results")[0];
        Assert.True(Hidden(issue.GetProperty("media")).Item);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ARequestNamesOnlyAnItemTheCallerCanOpen(bool canOpen)
    {
        var item = canOpen ? Everyones : Private;
        using var f = Seerr("{}");
        var requests = $"{{\"pageInfo\":{{\"results\":1}},\"results\":[{{\"id\":5,\"type\":\"movie\",\"status\":5,\"media\":{{\"tmdbId\":603,\"status\":5,\"jellyfinMediaId\":\"{item:N}\"}},\"requestedBy\":{{\"id\":27}}}}]}}";
        f.Reply = request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/api/v1/request" ? requests : "{\"id\":603,\"title\":\"Film\"}");

        var answer = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await f.Downloads().GetRequests()).Value);

        var row = answer.GetProperty("requests")[0];
        Assert.Equal("Available", row.GetProperty("mediaStatus").GetString());
        Assert.Equal(canOpen ? item.ToString("N") : null, row.GetProperty("jellyfinMediaId").GetString());
    }

    /// <summary>
    /// A question to a locked database fails only after a minute (Jellyfin's default). The answer waited for the one about all items and then
    /// for each of them; what fails at once is still asked for one by one.
    /// </summary>
    [Theory]
    [InlineData(60, 0)]
    [InlineData(0, 1)]
    public async Task ALockedDatabaseIsNotWaitedForOnceForEveryTitle(int secondsForAll, int askedAlone)
    {
        var library = new Mock<ILibraryManager>().ListsWhatItOpens();
        var items = Enumerable.Range(1, 20).Select(_ => Guid.NewGuid()).ToArray();
        using var f = Seerr($"{{\"page\":1,\"results\":[{string.Join(',', items.Select((item, i) => Title(i + 1, item, item)))}]}}", library);
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        T Locked<T>(int seconds)
        {
            clock.Advance(TimeSpan.FromSeconds(seconds));
            throw new InvalidOperationException("SQLite Error 5: 'database is locked'.");
        }

        library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns(() => Locked<IReadOnlyList<Guid>>(secondsForAll));
        library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<User?>())).Returns(() => Locked<BaseItem?>(60));
        library.Invocations.Clear();
        SeerrLibraryItems.Clock = clock;
        try
        {
            var results = JsonSerializer.Deserialize<JsonElement>(Json(await f.Controller.JellyseerrSearch("a"))).GetProperty("results");

            Assert.All(results.EnumerateArray(), title => Assert.Equal((false, false), Hidden(title.GetProperty("mediaInfo"))));
            library.Verify(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<User?>()), Times.Exactly(askedAlone));
        }
        finally { SeerrLibraryItems.Clock = TimeProvider.System; }
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task AnItemThatCannotBeLookedUpStaysAsSeerrSentItAndTheAnswerIsNotLost(bool requestsPage)
    {
        var locked = new[] { Guid.NewGuid(), Guid.NewGuid() };
        using var f = Seerr("{}", locked);
        string[] warnings() => Directory.GetFiles(f.Plugin.Core.Root, "JellyfinEnhanced_*.log").SelectMany(File.ReadAllLines).Where(l => l.Contains("[WARN]") && l.Contains("database is locked")).ToArray();
        if (requestsPage)
        {
            string Row(int id, Guid item) => $"{{\"id\":{id},\"type\":\"movie\",\"status\":5,\"media\":{{\"tmdbId\":603,\"status\":5,\"jellyfinMediaId\":\"{item:N}\"}},\"requestedBy\":{{\"id\":27}}}}";
            var requests = $"{{\"pageInfo\":{{\"results\":3}},\"results\":[{Row(5, locked[0])},{Row(6, Private)},{Row(7, locked[1])}]}}";
            f.Reply = request => IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/api/v1/request" ? requests : "{\"id\":603,\"title\":\"Film\"}");
            var rows = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await f.Downloads().GetRequests()).Value).GetProperty("requests");
            Assert.Equal([locked[0].ToString("N"), null, locked[1].ToString("N")], rows.EnumerateArray().Select(row => row.GetProperty("jellyfinMediaId").GetString()));
        }
        else
        {
            f.Reply = _ => IntegrationTransport.Response($"{{\"page\":1,\"results\":[{Title(1, locked[0], Private)},{Title(2, Private, locked[1])}]}}");
            var results = JsonSerializer.Deserialize<JsonElement>(Json(await f.Controller.JellyseerrSearch("a"))).GetProperty("results");
            Assert.Equal([(false, true), (true, false)], results.EnumerateArray().Select(title => Hidden(title.GetProperty("mediaInfo"))));
        }
        Assert.Single(warnings());
    }
}
